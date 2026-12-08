import { buildExportPdf } from '../lib/pdf';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  listByRole, getProfile, patientAppointments, createAppointment, getAppointment, setAppointmentStatus,
  patientRecords, audit, SlotTaken, addDataSubjectRequest, exportUserData, listNotifications,
} from '../db/repo';
import { requirePermission, forbidden, flash, type AppEnv } from '../middleware/security';
import { slotsForDay, validateSlot, MAX_DAYS_AHEAD } from '../lib/booking';
import { getAvailability } from '../db/repo';
import { localParts, formatLocal, localToUtc } from '../lib/time';
import { metric } from '../lib/metrics';
import { notify } from '../lib/notify';
import { PageHead, Ticket, StatusBadge, initials, dateParts } from '../views/layout';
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
  const [next, ...later] = upcoming;
  return render(c, 'My appointments', (
    <>
      <PageHead title={`Hello, ${u.profile.name.split(' ')[0]}`} sub={next ? 'Here is your next visit.' : 'You have no upcoming visits.'}>
        <a class="btn btn-primary" href="/book">Book an appointment</a>
      </PageHead>
      <div class="row g-4">
        <div class="col-lg-8">
          {next ? <ApptTicket a={next} /> : <p class="empty">No upcoming appointments. <a href="/book">Book one</a> in under a minute.</p>}
          {later.length ? <><h2 class="h5 mt-4 mb-3">Also coming up</h2>{later.map((a) => <ApptTicket a={a} />)}</> : null}
          {past.length ? (
            <section class="panel mt-4">
              <h2>History</h2>
              <ul class="rows">
                {past.map((a) => (
                  <li><span><b>{formatLocal(a.start)}</b> with {a.doctorName}<span class="muted d-block small">{a.reason}</span></span><StatusBadge status={a.status} /></li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        <div class="col-lg-4">
          <section class="panel">
            <h2>Latest updates</h2>
            {notes.length ? (
              <ul class="rows">{notes.map((n) => <li class="small">{n.read ? n.message : <b>{n.message}</b>}</li>)}</ul>
            ) : <p class="muted mb-0">Booking updates and reminders show up here.</p>}
            <a class="d-inline-block mt-2 small" href="/notifications">All notifications</a>
          </section>
        </div>
      </div>
    </>
  ));
}

function ApptTicket({ a }: { a: Awaited<ReturnType<typeof patientAppointments>>[number] }) {
  return (
    <Ticket start={a.start} end={a.end} title={a.doctorName} who={a.reason} status={a.status}>
      <form method="post" action={`/appointments/${a.id}/cancel`}>
        <button class="btn btn-sm btn-outline-danger" type="submit">Cancel</button>
      </form>
    </Ticket>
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
  // next 14 clinic days for the day strip
  const days = Array.from({ length: 14 }, (_, i) => localParts(new Date(Date.now() + i * 86400000)).date);
  const workDays = new Set(doctorId ? (await getAvailability(doctorId)).map((a) => a.weekday) : []);
  const morning = slots.filter((s) => s.label < '12:00');
  const afternoon = slots.filter((s) => s.label >= '12:00');
  const SlotGroup = ({ title, list }: { title: string; list: typeof slots }) => list.length ? (
    <div class="slot-group">
      <h3>{title}</h3>
      <div class="slots">
        {list.map((s) => (
          <span>
            <input type="radio" class="btn-check" name="start" id={`s${s.start}`} value={s.start} disabled={!s.free} required />
            <label class="btn btn-sm" for={`s${s.start}`} title={s.free ? 'Free' : 'Already booked'}>{s.label}</label>
          </span>
        ))}
      </div>
    </div>
  ) : null;
  return render(c, 'Book', (
    <>
      <PageHead title="Book an appointment" sub="Choose a doctor, then a day and a free time." />
      <section class="mb-4">
        <h2 class="h5 mb-3">Doctor</h2>
        {doctors.length ? (
          <div class="doctor-grid">
            {doctors.map((d) => (
              <a class="doctor" href={`/book?doctor=${d.sub}&date=${date}`} aria-current={d.sub === doctorId ? 'true' : undefined}>
                <span class="avatar">{initials(d.name)}</span>
                <span><b>{d.name}</b><small>{d.specialty ?? 'General practice'}</small></span>
              </a>
            ))}
          </div>
        ) : <p class="empty">No doctors are available yet.</p>}
      </section>
      {doctor ? (
        <section class="panel">
          <h2>Day</h2>
          <div class="days mb-2" role="list">
            {days.map((d) => {
              const p = dateParts(localToUtc(d, '12:00').toISOString());
              return (
                <a role="listitem" class={`day ${workDays.has(localParts(localToUtc(d, '12:00')).weekday) ? '' : 'is-off'}`} href={`/book?doctor=${doctor.sub}&date=${d}`} aria-current={d === date ? 'true' : undefined} title={workDays.has(localParts(localToUtc(d, '12:00')).weekday) ? undefined : 'Not working this day'}>
                  <small>{p.weekday.slice(0, 3)}</small><b>{p.day}</b><small>{p.month}</small>
                </a>
              );
            })}
          </div>
          <form method="get" action="/book" class="d-flex gap-2 align-items-center mb-2 small">
            <input type="hidden" name="doctor" value={doctor.sub} />
            <label for="date" class="muted">Or pick a date:</label>
            <input class="form-control form-control-sm w-auto" type="date" id="date" name="date" value={date} min={today} max={maxDate} />
            <button class="btn btn-sm btn-outline-primary" type="submit">Go</button>
          </form>
          {slots.length === 0 ? <p class="empty mt-3 mb-0">{doctor.name} has no free times on this day. Try another day.</p> : (
            <form method="post" action="/appointments">
              <input type="hidden" name="doctorId" value={doctor.sub} />
              <SlotGroup title="Morning" list={morning} />
              <SlotGroup title="Afternoon" list={afternoon} />
              <div class="mt-4 col-md-7">
                <label class="form-label" for="reason">Reason for visit</label>
                <input class="form-control" id="reason" name="reason" maxlength={200} required placeholder="For example: follow-up, rash, vaccination" />
              </div>
              <button class="btn btn-primary mt-3" type="submit">Book with {doctor.name}</button>
            </form>
          )}
        </section>
      ) : doctors.length ? <p class="muted">Select a doctor to see their free times.</p> : null}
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
      <PageHead title="My medical records" sub="Written by your doctors. Only you and doctors you have booked with can see them." />
      {recs.length ? recs.map((r) => (
        <article class="panel">
          <div class="muted small">{formatLocal(r.createdAt)}, {r.doctorName}</div>
          <h2 class="mt-1 mb-1">{r.diagnosis}</h2><div>{r.notes}</div>
        </article>
      )) : <p class="empty">No records yet. They appear here after a visit.</p>}
    </>
  ));
});

patientRoutes.get('/privacy', requirePermission('records.view_own'), (c) =>
  render(c, 'Privacy', (
    <>
      <PageHead title="Your data" sub="Download everything we hold about you, or ask us to delete your account." />
      <p>Consent version {c.get('user')!.profile.consentVersion ?? 'n/a'} given on {c.get('user')!.profile.consentAt ? formatLocal(c.get('user')!.profile.consentAt!) : 'n/a'}. <a href="/privacy-notice">Read the notice</a>.</p>
      <div class="d-flex flex-wrap gap-2 panel">
        <a class="btn btn-outline-primary" href="/privacy/export">Download my data (PDF)</a>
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
  const pdf = await buildExportPdf(data);
  return c.body(pdf as any, 200, {
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'attachment; filename="my-clinic-data.pdf"',
    'Cache-Control': 'no-store',
  });
});

patientRoutes.post('/privacy/delete-request', requirePermission('records.view_own'), async (c) => {
  const u = c.get('user')!;
  await addDataSubjectRequest(u.sub, 'delete', 'requested by patient');
  await audit(u.sub, 'privacy.delete_request', u.sub);
  flash(c, 'success', 'Deletion request recorded. The clinic administrator will process it.');
  return c.redirect('/privacy');
});
