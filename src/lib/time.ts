import { config } from '../config';

/** Parts of an instant as seen on the clinic's wall clock. */
export function localParts(d: Date, tz = config.clinicTimeZone) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
    weekday: weekdays.indexOf(p.weekday),
  };
}

/** Convert clinic wall-clock date+time (YYYY-MM-DD, HH:MM) to a UTC Date. */
export function localToUtc(date: string, time: string, tz = config.clinicTimeZone): Date {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // two passes handle DST boundaries
  let ts = guess;
  for (let i = 0; i < 2; i++) {
    const lp = localParts(new Date(ts), tz);
    const [ly, lm, ld] = lp.date.split('-').map(Number);
    const [lh, lmin] = lp.time.split(':').map(Number);
    const seen = Date.UTC(ly, lm - 1, ld, lh, lmin);
    ts += guess - seen;
  }
  return new Date(ts);
}

export function minutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

export function formatLocal(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: config.clinicTimeZone, dateStyle: 'medium', timeStyle: 'short',
  }).format(new Date(iso));
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
