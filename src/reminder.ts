import { listByRole, doctorAppointments, markReminderSent } from './db/repo';
import { notify } from './lib/notify';
import { formatLocal } from './lib/time';
import { log } from './lib/metrics';

/**
 * Runs every 15 minutes (EventBridge Scheduler). Sends one reminder for each
 * pending/confirmed appointment starting in the next 24 hours. No table scan:
 * it queries each doctor's appointments through GSI1.
 */
export async function handler(nowMs = Date.now()) {
  if (typeof nowMs !== 'number') nowMs = Date.now(); // scheduler passes an event object
  const from = new Date(nowMs).toISOString();
  const to = new Date(nowMs + 24 * 3600_000).toISOString();
  let sent = 0;
  for (const doctor of await listByRole('doctor')) {
    for (const a of await doctorAppointments(doctor.sub, from, to)) {
      if (a.reminderSent || (a.status !== 'pending' && a.status !== 'confirmed')) continue;
      if (await markReminderSent(a)) {
        await notify(a.patientId, 'Appointment reminder', `Reminder: you see ${a.doctorName} on ${formatLocal(a.start)}.`);
        sent++;
      }
    }
  }
  log('info', 'reminders', { sent });
  return { sent };
}
