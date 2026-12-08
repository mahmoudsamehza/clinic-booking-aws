import { Hono } from 'hono';
import { z } from 'zod';
import {
  doctorAppointments, getAppointment, setAppointmentStatus, getAvailability, setAvailability, deleteAvailability,
  doctorPatients, getProfile, hasCareRelationship, patientRecords, addRecord, audit, updateProfileFields,
} from '../db/repo';
import { requirePermission, forbidden, flash, type AppEnv } from '../middleware/security';
import { formatLocal, WEEKDAYS, minutes } from '../lib/time';
import { notify } from '../lib/notify';
import { StatusBadge } from '../views/layout';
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
  return render(c, 'Schedule', (
    <>
      <h1 class="h3">Schedule, next 30 days</h1>
      {appts.length ? (
        <table class="table table-sm align-middle">
          <thead><tr><th>When</th><th>Patient</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {appts.map((a) => (
              <tr>
                <td>{formatLocal(a.start)}</td>
                <td><a href={`/patients/${a.patientId}`}>{a.patientName}</a></td>
                <td>{a.reason}</td><td><StatusBadge status={a.status} /></td>
                <td class="d-flex gap-1">
                  {a.status === 'pending' ? <form method="post" action={`/appointments/${a.id}/status`}><input type="hidden" name="status" value="confirmed" /><button class="btn btn-sm btn-success">Confirm</button></form> : null}
                  {a.status === 'confirmed' ? <form method="post" action={`/appointments/${a.id}/status`}><input type="hidden" name="status" value="completed" /><button class="btn btn-sm btn-info">Complete</button></form> : null}
                  {a.status === 'pending' || a.status === 'confirmed' ? <form method="post" action={`/appointments/${a.id}/cancel`}><button class="btn btn-sm btn-outline-danger">Cancel</button></form> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p class="text-muted">No appointments. Make sure your <a href="/availability">availability</a> is set.</p>}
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
      <h1 class="h3">Weekly availability</h1>
      <table class="table table-sm w-auto">
        <thead><tr><th>Day</th><th>From</th><th>To</th><th></th></tr></thead>
        <tbody>
          {avail.map((a) => (
            <tr><td>{WEEKDAYS[a.weekday]}</td><td>{a.start}</td><td>{a.end}</td>
              <td><form method="post" action={`/availability/${a.weekday}/delete`}><button class="btn btn-sm btn-outline-danger">Remove</button></form></td></tr>
          ))}
        </tbody>
      </table>
      <form method="post" action="/availability" class="row g-2 align-items-end">
        <div class="col-auto"><label class="form-label" for="weekday">Day</label>
          <select class="form-select" name="weekday" id="weekday">{WEEKDAYS.map((d, i) => <option value={String(i)}>{d}</option>)}</select></div>
        <div class="col-auto"><label class="form-label" for="start">From</label><input class="form-control" type="time" name="start" id="start" value="09:00" required /></div>
        <div class="col-auto"><label class="form-label" for="end">To</label><input class="form-control" type="time" name="end" id="end" value="13:00" required /></div>
        <div class="col-auto"><label class="form-label" for="slotMinutes">Slot (min)</label>
          <select class="form-select" name="slotMinutes" id="slotMinutes">{[15, 20, 30, 45, 60].map((m) => <option value={String(m)} selected={m === (u.profile.slotMinutes ?? 30)}>{m}</option>)}</select></div>
        <div class="col-auto"><button class="btn btn-primary">Save day</button></div>
      </form>
      <p class="small text-muted mt-2">Times are clinic time (Cairo). Saving a day replaces that day's hours. Slot length applies to all days.</p>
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
      <h1 class="h3">My patients</h1>
      <p class="text-muted small">Only patients who booked with you are listed. Access is logged.</p>
      <ul class="list-group">
        {people.length ? people.map((p) => <li class="list-group-item"><a href={`/patients/${p!.sub}`}>{p!.name}</a></li>)
          : <li class="list-group-item text-muted">None yet.</li>}
      </ul>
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
      <h1 class="h3">{patient.name}</h1>
      <form method="post" action={`/patients/${patient.sub}/records`} class="card card-body mb-4">
        <h2 class="h6">Add record</h2>
        <input class="form-control mb-2" name="diagnosis" placeholder="Diagnosis / title" maxlength={120} required />
        <textarea class="form-control mb-2" name="notes" rows={3} maxlength={2000} placeholder="Notes (synthetic data only)" required></textarea>
        <button class="btn btn-primary align-self-start">Save</button>
      </form>
      {recs.map((r) => (
        <div class="card mb-2"><div class="card-body">
          <div class="small text-muted">{formatLocal(r.createdAt)}, {r.doctorName}</div>
          <div class="fw-bold">{r.diagnosis}</div><div>{r.notes}</div>
        </div></div>
      ))}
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
