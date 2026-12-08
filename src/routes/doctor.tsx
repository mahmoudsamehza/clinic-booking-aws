import { Hono } from 'hono';
import { z } from 'zod';
import {
  doctorAppointments, getAppointment, setAppointmentStatus, getAvailability, setAvailability, deleteAvailability,
  doctorPatients, getProfile, hasCareRelationship, patientRecords, addRecord, audit, updateProfileFields,
} from '../db/repo';
import { requirePermission, forbidden, flash, type AppEnv } from '../middleware/security';
import { formatLocal, WEEKDAYS, minutes } from '../lib/time';
import { notify } from '../lib/notify';
import { PageHead, Ticket, initials, dateParts } from '../views/layout';
import { render, form } from './render';

export const doctorRoutes = new Hono<AppEnv>();
// Cognito subs look like UUIDs but do not always follow RFC 4122 variant bits, so accept any GUID shape.
const uuid = z.guid();
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

export async function doctorDashboard(c: any) {
  const u = c.get('user')!;
  const from = new Date(Date.now() - 86400000).toISOString();
  const to = new Date(Date.now() + 30 * 86400000).toISOString();
  const appts = (await doctorAppointments(u.sub, from, to)).filter((a) => a.status !== 'cancelled');
  const pending = appts.filter((a) => a.status === 'pending').length;
  const byDay = new Map<string, typeof appts>();
  for (const a of appts.sort((x, y) => x.start.localeCompare(y.start))) {
    const p = dateParts(a.start);
    const key = `${p.weekday} ${p.day} ${p.month}`;
    byDay.set(key, [...(byDay.get(key) ?? []), a]);
  }
  return render(c, 'Schedule', (
    <>
      <PageHead title="Your schedule" sub={appts.length ? `${appts.length} appointment${appts.length > 1 ? 's' : ''} in the next 30 days${pending ? `, ${pending} waiting for you to confirm` : ''}.` : 'Nothing booked in the next 30 days.'}>
        <a class="btn btn-outline-primary" href="/availability">Edit hours</a>
      </PageHead>
      {appts.length ? [...byDay.entries()].map(([day, list]) => (
        <section class="mb-4">
          <h2 class="h5 mb-3">{day}</h2>
          {list.map((a) => (
            <Ticket start={a.start} end={a.end} title={a.patientName} who={a.reason} status={a.status}>
              <a class="btn btn-sm btn-outline-primary" href={`/patients/${a.patientId}`}>Records</a>
              {a.status === 'pending' ? <form method="post" action={`/appointments/${a.id}/status`}><input type="hidden" name="status" value="confirmed" /><button class="btn btn-sm btn-primary">Confirm</button></form> : null}
              {a.status === 'confirmed' ? <form method="post" action={`/appointments/${a.id}/status`}><input type="hidden" name="status" value="completed" /><button class="btn btn-sm btn-primary">Mark done</button></form> : null}
              {a.status === 'pending' || a.status === 'confirmed' ? <form method="post" action={`/appointments/${a.id}/cancel`}><button class="btn btn-sm btn-outline-danger">Cancel</button></form> : null}
            </Ticket>
          ))}
        </section>
      )) : <p class="empty">No appointments yet. Patients can book once your <a href="/availability">hours</a> are set.</p>}
    </>
  ));
}

doctorRoutes.post('/appointments/:id/status', requirePermission('appointments.manage_schedule'), async (c) => {
  const u = c.get('user')!;
  const id = uuid.safeParse(c.req.param('id'));
  const f = await form(c, z.object({ status: z.enum(['confirmed', 'completed']) }));
  const appt = id.success ? await getAppointment(id.data) : undefined;
  if (!appt || !f.ok) return c.notFound();
  if (appt.doctorId !== u.sub) return forbidden(c, 'appointment.status');
  const allowed = (appt.status === 'pending' && f.data.status === 'confirmed') || (appt.status === 'confirmed' && f.data.status === 'completed');
  if (!allowed) { flash(c, 'danger', `Cannot change ${appt.status} to ${f.data.status}.`); return c.redirect('/'); }
  await setAppointmentStatus(appt, f.data.status);
  await audit(u.sub, `appointment.${f.data.status}`, appt.id);
  if (f.data.status === 'confirmed') {
    await notify(appt.patientId, 'Appointment confirmed', `${u.profile.name} confirmed your appointment on ${formatLocal(appt.start)}.`);
  }
  flash(c, 'success', `Appointment ${f.data.status}.`);
  return c.redirect('/');
});

doctorRoutes.get('/availability', requirePermission('availability.manage_own'), async (c) => {
  const u = c.get('user')!;
  const avail = await getAvailability(u.sub);
  return render(c, 'Availability', (
    <>
      <PageHead title="Your hours" sub="Weekly hours patients can book, in clinic time (Cairo)." />
      <div class="panel mb-3">
      <table class="table table-sm w-auto">
        <thead><tr><th>Day</th><th>From</th><th>To</th><th></th></tr></thead>
        <tbody>
          {avail.map((a) => (
            <tr><td>{WEEKDAYS[a.weekday]}</td><td>{a.start}</td><td>{a.end}</td>
              <td><form method="post" action={`/availability/${a.weekday}/delete`}><button class="btn btn-sm btn-outline-danger">Remove</button></form></td></tr>
          ))}
        </tbody>
      </table>
      {avail.length ? null : <p class="muted mb-0">No hours set yet, so patients cannot book you.</p>}
      </div>
      <form method="post" action="/availability" class="row g-2 align-items-end panel mx-0">
        <div class="col-auto"><label class="form-label" for="weekday">Day</label>
          <select class="form-select" name="weekday" id="weekday">{WEEKDAYS.map((d, i) => <option value={String(i)}>{d}</option>)}</select></div>
        <div class="col-auto"><label class="form-label" for="start">From</label><input class="form-control" type="time" name="start" id="start" value="09:00" required /></div>
        <div class="col-auto"><label class="form-label" for="end">To</label><input class="form-control" type="time" name="end" id="end" value="13:00" required /></div>
        <div class="col-auto"><label class="form-label" for="slotMinutes">Slot (min)</label>
          <select class="form-select" name="slotMinutes" id="slotMinutes">{[15, 20, 30, 45, 60].map((m) => <option value={String(m)} selected={m === (u.profile.slotMinutes ?? 30)}>{m}</option>)}</select></div>
        <div class="col-auto"><button class="btn btn-primary">Save day</button></div>
      </form>
      <p class="small muted mt-2">Saving a day replaces that day's hours. Slot length applies to all days.</p>
    </>
  ));
});

doctorRoutes.post('/availability', requirePermission('availability.manage_own'), async (c) => {
  const u = c.get('user')!;
  const f = await form(c, z.object({
    weekday: z.coerce.number().int().min(0).max(6), start: hm, end: hm,
    slotMinutes: z.coerce.number().refine((m) => [15, 20, 30, 45, 60].includes(m)),
  }));
  if (!f.ok || minutes(f.data.end) - minutes(f.data.start) < f.data.slotMinutes) {
    flash(c, 'danger', f.ok ? 'End must be after start (at least one slot).' : f.error);
    return c.redirect('/availability');
  }
  await setAvailability({ doctorId: u.sub, weekday: f.data.weekday, start: f.data.start, end: f.data.end });
  if (f.data.slotMinutes !== u.profile.slotMinutes) await updateProfileFields(u.sub, { slotMinutes: f.data.slotMinutes });
  await audit(u.sub, 'availability.set', String(f.data.weekday));
  flash(c, 'success', 'Saved.');
  return c.redirect('/availability');
});

doctorRoutes.post('/availability/:day/delete', requirePermission('availability.manage_own'), async (c) => {
  const day = z.coerce.number().int().min(0).max(6).safeParse(c.req.param('day'));
  if (!day.success) return c.notFound();
  await deleteAvailability(c.get('user')!.sub, day.data);
  return c.redirect('/availability');
});

doctorRoutes.get('/patients', requirePermission('records.view_patients'), async (c) => {
  const ids = await doctorPatients(c.get('user')!.sub);
  const people = (await Promise.all(ids.map(getProfile))).filter(Boolean);
  return render(c, 'Patients', (
    <>
      <PageHead title="Your patients" sub="Patients who have booked with you. Every record view is logged." />
      {people.length ? (
        <div class="doctor-grid">
          {people.map((p) => (
            <a class="doctor" href={`/patients/${p!.sub}`}><span class="avatar">{initials(p!.name)}</span><span><b>{p!.name}</b><small>View records</small></span></a>
          ))}
        </div>
      ) : <p class="empty">No patients yet.</p>}
    </>
  ));
});

doctorRoutes.get('/patients/:id', requirePermission('records.view_patients'), async (c) => {
  const u = c.get('user')!;
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  if (!(await hasCareRelationship(u.sub, id.data))) return forbidden(c, 'records.view_patients');
  const [patient, recs] = await Promise.all([getProfile(id.data), patientRecords(id.data)]);
  if (!patient) return c.notFound();
  await audit(u.sub, 'records.view', patient.sub);
  return render(c, patient.name, (
    <>
      <PageHead title={patient.name} sub="Medical records. Use made-up data only." />
      <form method="post" action={`/patients/${patient.sub}/records`} class="panel mb-4 d-flex flex-column">
        <h2>Add a record</h2>
        <input class="form-control mb-2" name="diagnosis" placeholder="Diagnosis / title" maxlength={120} required />
        <textarea class="form-control mb-2" name="notes" rows={3} maxlength={2000} placeholder="Notes (synthetic data only)" required></textarea>
        <button class="btn btn-primary align-self-start">Save</button>
      </form>
      {recs.length ? recs.map((r) => (
        <article class="panel">
          <div class="muted small">{formatLocal(r.createdAt)}, {r.doctorName}</div>
          <h2 class="mt-1 mb-1">{r.diagnosis}</h2><div>{r.notes}</div>
        </article>
      )) : <p class="empty">No records yet.</p>}
    </>
  ));
});

doctorRoutes.post('/patients/:id/records', requirePermission('records.write'), async (c) => {
  const u = c.get('user')!;
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  if (!(await hasCareRelationship(u.sub, id.data))) return forbidden(c, 'records.write');
  const f = await form(c, z.object({ diagnosis: z.string().trim().min(2).max(120), notes: z.string().trim().min(2).max(2000) }));
  if (!f.ok) { flash(c, 'danger', f.error); return c.redirect(`/patients/${id.data}`); }
  const rec = await addRecord({ patientId: id.data, doctorId: u.sub, doctorName: u.profile.name, ...f.data });
  await audit(u.sub, 'records.create', id.data, rec.id);
  await notify(id.data, 'New medical record', `${u.profile.name} added a record to your file.`);
  flash(c, 'success', 'Record saved.');
  return c.redirect(`/patients/${id.data}`);
});
