import { Hono } from 'hono';
import { z } from 'zod';
import {
  listByRole, getProfile, patientAppointments, createAppointment, getAppointment, setAppointmentStatus,
  patientRecords, audit, SlotTaken, addDataSubjectRequest, exportUserData, listNotifications,
} from '../db/repo';
import { requirePermission, forbidden, flash, type AppEnv } from '../middleware/security';
import { slotsForDay, validateSlot, MAX_DAYS_AHEAD } from '../lib/booking';
import { localParts, formatLocal } from '../lib/time';
import { metric } from '../lib/metrics';
import { notify } from '../lib/notify';
import { StatusBadge } from '../views/layout';
import { render, form } from './render';

export const patientRoutes = new Hono<AppEnv>();

// Cognito subs look like UUIDs but do not always follow RFC 4122 variant bits, so accept any GUID shape.
const uuid = z.guid();

export async function patientDashboard(c: any) {
  const u = c.get('user')!;
  const [appts, notes] = await Promise.all([patientAppointments(u.sub), listNotifications(u.sub, 5)]);
  const nowIso = new Date().toISOString();
  const upcoming = appts.filter((a) => a.start >= nowIso && (a.status === 'pending' || a.status === 'confirmed'))
    .sort((a, b) => a.start.localeCompare(b.start));
  const past = appts.filter((a) => !upcoming.includes(a));
  return render(c, 'Dashboard', (
    <>
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h1 class="h3 m-0">Hello, {u.profile.name}</h1>
        <a class="btn btn-primary" href="/book">Book an appointment</a>
      </div>
      <div class="row g-4">
        <div class="col-lg-8">
          <h2 class="h5">Upcoming appointments</h2>
          <ApptList appts={upcoming} cancellable />
          <h2 class="h5 mt-4">History</h2>
          <ApptList appts={past} />
        </div>
        <div class="col-lg-4">
          <h2 class="h5">Latest notifications</h2>
          <ul class="list-group">
            {notes.length ? notes.map((n) => <li class={`list-group-item small ${n.read ? '' : 'fw-bold'}`}>{n.message}</li>)
              : <li class="list-group-item text-muted">Nothing yet.</li>}
          </ul>
        </div>
      </div>
    </>
  ));
}

function ApptList({ appts, cancellable }: { appts: Awaited<ReturnType<typeof patientAppointments>>; cancellable?: boolean }) {
  if (!appts.length) return <p class="text-muted">None.</p>;
  return (
    <table class="table table-sm align-middle">
      <thead><tr><th>When</th><th>Doctor</th><th>Reason</th><th>Status</th><th></th></tr></thead>
      <tbody>
        {appts.map((a) => (
          <tr>
            <td>{formatLocal(a.start)}</td><td>{a.doctorName}</td><td>{a.reason}</td><td><StatusBadge status={a.status} /></td>
            <td>{cancellable ? (
              <form method="post" action={`/appointments/${a.id}/cancel`}>
                <button class="btn btn-sm btn-outline-danger" type="submit">Cancel</button>
              </form>
            ) : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

patientRoutes.get('/book', requirePermission('appointments.book'), async (c) => {
  const doctors = (await listByRole('doctor')).filter((d) => !d.disabled);
  const q = z.object({ doctor: uuid.optional(), date: z.iso.date().optional() }).safeParse(c.req.query());
  const doctorId = q.success ? q.data.doctor : undefined;
  const today = localParts(new Date()).date;
  const maxDate = localParts(new Date(Date.now() + MAX_DAYS_AHEAD * 86400000)).date;
  const date = q.success && q.data.date && q.data.date >= today && q.data.date <= maxDate ? q.data.date : today;
  const slots = doctorId ? await slotsForDay(doctorId, date) : [];
  const doctor = doctors.find((d) => d.sub === doctorId);
  return render(c, 'Book', (
    <>
      <h1 class="h3">Book an appointment</h1>
      <form method="get" action="/book" class="row g-2 align-items-end mb-4">
        <div class="col-md-5">
          <label class="form-label" for="doctor">Doctor</label>
          <select class="form-select" id="doctor" name="doctor" required>
            <option value="">Choose...</option>
            {doctors.map((d) => <option value={d.sub} selected={d.sub === doctorId}>{d.name} - {d.specialty ?? 'General'}</option>)}
          </select>
        </div>
        <div class="col-md-4">
          <label class="form-label" for="date">Date</label>
          <input class="form-control" type="date" id="date" name="date" value={date} min={today} max={maxDate} required />
        </div>
        <div class="col-md-3"><button class="btn btn-secondary w-100" type="submit">Show free slots</button></div>
      </form>
      {doctor ? (
        <>
          <h2 class="h5">{doctor.name}, {date}</h2>
          {slots.length === 0 ? <p class="text-muted">No slots that day. Try another date.</p> : (
            <form method="post" action="/appointments">
              <input type="hidden" name="doctorId" value={doctor.sub} />
              <div class="mb-3 d-flex flex-wrap gap-2">
                {slots.map((s) => (
                  <span>
                    <input type="radio" class="btn-check" name="start" id={`s${s.start}`} value={s.start} disabled={!s.free} required />
                    <label class={`btn btn-sm ${s.free ? 'btn-outline-primary' : 'btn-outline-secondary text-decoration-line-through'}`} for={`s${s.start}`}>{s.label}</label>
                  </span>
                ))}
              </div>
              <div class="mb-3 col-md-6">
                <label class="form-label" for="reason">Reason for visit</label>
                <input class="form-control" id="reason" name="reason" maxlength={200} required />
              </div>
              <button class="btn btn-primary" type="submit">Book</button>
            </form>
          )}
        </>
      ) : null}
    </>
  ));
});

patientRoutes.post('/appointments', requirePermission('appointments.book'), async (c) => {
  const u = c.get('user')!;
  const f = await form(c, z.object({ doctorId: uuid, start: z.iso.datetime(), reason: z.string().trim().min(3).max(200) }));
  if (!f.ok) { flash(c, 'danger', f.error); return c.redirect('/book'); }
  const back = `/book?doctor=${f.data.doctorId}&date=${localParts(new Date(f.data.start)).date}`;
  const v = await validateSlot(f.data.doctorId, f.data.start);
  if (!v.ok) { flash(c, 'danger', v.error); return c.redirect(back); }
  const doctor = (await getProfile(f.data.doctorId))!;
  try {
    const appt = await createAppointment({
      patientId: u.sub, patientName: u.profile.name, doctorId: doctor.sub, doctorName: doctor.name,
      start: v.slot.start, end: v.slot.end, reason: f.data.reason,
    });
    metric('BookingsCreated');
    await audit(u.sub, 'appointment.create', appt.id);
    await notify(u.sub, 'Appointment requested', `Your appointment with ${doctor.name} on ${formatLocal(appt.start)} is booked and waiting for confirmation.`);
    await notify(doctor.sub, 'New appointment', `New booking from ${u.profile.name} on ${formatLocal(appt.start)}.`);
    flash(c, 'success', `Booked with ${doctor.name} on ${formatLocal(appt.start)}.`);
    return c.redirect('/');
  } catch (err) {
    if (err instanceof SlotTaken) { flash(c, 'danger', err.message); return c.redirect(back); }
    throw err;
  }
});

patientRoutes.post('/appointments/:id/cancel', async (c) => {
  const u = c.get('user');
  if (!u) return c.redirect('/login');
  const id = uuid.safeParse(c.req.param('id'));
  const appt = id.success ? await getAppointment(id.data) : undefined;
  if (!appt) return c.notFound();
  const isOwner = u.role === 'patient' && appt.patientId === u.sub;
  const isDoctor = u.role === 'doctor' && appt.doctorId === u.sub;
  if (!isOwner && !isDoctor) return forbidden(c, 'appointment.cancel');
  if (appt.status !== 'pending' && appt.status !== 'confirmed') { flash(c, 'info', 'Already closed.'); return c.redirect('/'); }
  await setAppointmentStatus(appt, 'cancelled');
  await audit(u.sub, 'appointment.cancel', appt.id);
  const other = isOwner ? appt.doctorId : appt.patientId;
  await notify(other, 'Appointment cancelled', `The appointment on ${formatLocal(appt.start)} was cancelled by ${u.profile.name}.`);
  flash(c, 'success', 'Appointment cancelled.');
  return c.redirect('/');
});

patientRoutes.get('/records', requirePermission('records.view_own'), async (c) => {
  const u = c.get('user')!;
  const recs = await patientRecords(u.sub);
  await audit(u.sub, 'records.view', u.sub);
  return render(c, 'My records', (
    <>
      <h1 class="h3">My medical records</h1>
      {recs.length ? recs.map((r) => (
        <div class="card mb-2"><div class="card-body">
          <div class="small text-muted">{formatLocal(r.createdAt)}, {r.doctorName}</div>
          <div class="fw-bold">{r.diagnosis}</div><div>{r.notes}</div>
        </div></div>
      )) : <p class="text-muted">No records yet.</p>}
    </>
  ));
});

patientRoutes.get('/privacy', requirePermission('records.view_own'), (c) =>
  render(c, 'Privacy', (
    <>
      <h1 class="h3">Your data</h1>
      <p>Consent version {c.get('user')!.profile.consentVersion ?? 'n/a'} given on {c.get('user')!.profile.consentAt ? formatLocal(c.get('user')!.profile.consentAt!) : 'n/a'}. <a href="/privacy-notice">Read the notice</a>.</p>
      <div class="d-flex gap-2">
        <a class="btn btn-outline-primary" href="/privacy/export">Download my data (JSON)</a>
        <form method="post" action="/privacy/delete-request">
          <button class="btn btn-outline-danger" type="submit">Request deletion of my account</button>
        </form>
      </div>
    </>
  )),
);

patientRoutes.get('/privacy/export', requirePermission('records.view_own'), async (c) => {
  const u = c.get('user')!;
  const data = await exportUserData(u.sub);
  await addDataSubjectRequest(u.sub, 'export', 'self-service export');
  await audit(u.sub, 'privacy.export', u.sub);
  c.header('Content-Disposition', 'attachment; filename="my-clinic-data.json"');
  return c.json(data);
});

patientRoutes.post('/privacy/delete-request', requirePermission('records.view_own'), async (c) => {
  const u = c.get('user')!;
  await addDataSubjectRequest(u.sub, 'delete', 'requested by patient');
  await audit(u.sub, 'privacy.delete_request', u.sub);
  flash(c, 'success', 'Deletion request recorded. The clinic administrator will process it.');
  return c.redirect('/privacy');
});
