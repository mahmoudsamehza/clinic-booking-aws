import { getAvailability, lockedSlots, getProfile } from '../db/repo';
import { localParts, localToUtc, minutes, hhmm } from './time';

export const DEFAULT_SLOT_MINUTES = 30;
export const MAX_DAYS_AHEAD = 60;

export interface Slot { start: string; end: string; label: string; free: boolean }

/** All slots for a doctor on a clinic-local date, marking which are free. */
export async function slotsForDay(doctorId: string, date: string, nowMs = Date.now()): Promise<Slot[]> {
  const doctor = await getProfile(doctorId);
  if (!doctor || doctor.role !== 'doctor' || doctor.disabled) return [];
  const step = doctor.slotMinutes ?? DEFAULT_SLOT_MINUTES;
  const noon = localToUtc(date, '12:00');
  const weekday = localParts(noon).weekday;
  const avail = (await getAvailability(doctorId)).filter((a) => a.weekday === weekday);
  if (!avail.length) return [];

  const dayStart = localToUtc(date, '00:00').toISOString();
  const dayEnd = localToUtc(date, '23:59').toISOString();
  const taken = await lockedSlots(doctorId, dayStart, dayEnd);

  const slots: Slot[] = [];
  for (const a of avail) {
    for (let m = minutes(a.start); m + step <= minutes(a.end); m += step) {
      const s = localToUtc(date, hhmm(m));
      if (s.getTime() <= nowMs) continue;
      const e = new Date(s.getTime() + step * 60000);
      const iso = s.toISOString();
      slots.push({ start: iso, end: e.toISOString(), label: hhmm(m), free: !taken.has(iso) });
    }
  }
  return slots;
}

/** Server-side check that a requested start is a real, bookable slot. */
export async function validateSlot(doctorId: string, startIso: string, nowMs = Date.now()) {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return { ok: false as const, error: 'Invalid time.' };
  if (start.getTime() <= nowMs) return { ok: false as const, error: 'That time is in the past.' };
  if (start.getTime() > nowMs + MAX_DAYS_AHEAD * 86400000) {
    return { ok: false as const, error: `You can book up to ${MAX_DAYS_AHEAD} days ahead.` };
  }
  const date = localParts(start).date;
  const slot = (await slotsForDay(doctorId, date, nowMs)).find((s) => s.start === start.toISOString());
  if (!slot) return { ok: false as const, error: 'That time is outside the doctor\'s hours.' };
  if (!slot.free) return { ok: false as const, error: 'That slot is already booked.' };
  return { ok: true as const, slot };
}
