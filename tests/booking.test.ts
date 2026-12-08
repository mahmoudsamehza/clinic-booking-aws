import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { login, get, post, closeDb, userByEmail, nextWorkdaySlot, repo, localToUtc } from './helpers';

after(closeDb);

test('free slots are listed for a working day', async () => {
  const karim = await userByEmail('dr.karim@clinic.example');
  const { cookie } = await login('patient1@clinic.example');
  const { date } = nextWorkdaySlot();
  const html = await (await get(`/book?doctor=${karim.sub}&date=${date}`, cookie)).text();
  assert.match(html, /09:00/);
  assert.match(html, /14:30/);
  assert.ok(!html.includes('>15:00<'));
});

test('concurrent bookings of the same slot: exactly one wins', async () => {
  const karim = await userByEmail('dr.karim@clinic.example');
  const p1 = await userByEmail('patient1@clinic.example');
  const p2 = await userByEmail('patient2@clinic.example');
  const slot = nextWorkdaySlot('10:00');
  const end = new Date(new Date(slot.start).getTime() + 30 * 60000).toISOString();
  const attempts = await Promise.allSettled([p1, p2, p1, p2, p1].map((p) => repo.createAppointment({
    patientId: p.sub, patientName: p.name, doctorId: karim.sub, doctorName: karim.name, start: slot.start, end, reason: 'race',
  })));
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
  assert.ok(attempts.filter((a) => a.status === 'rejected').every((a: any) => a.reason instanceof repo.SlotTaken));
});

test('booking through the UI rejects a taken slot, past time and off-hours', async () => {
  const nour = await userByEmail('dr.nour@clinic.example');
  const a = await login('patient1@clinic.example');
  const b = await login('patient2@clinic.example');
  const slot = nextWorkdaySlot('09:30');
  assert.equal((await post('/appointments', { doctorId: nour.sub, start: slot.start, reason: 'Rash check' }, a.cookie)).status, 302);
  await post('/appointments', { doctorId: nour.sub, start: slot.start, reason: 'Rash check' }, b.cookie);
  const p2 = await userByEmail('patient2@clinic.example');
  assert.equal((await repo.patientAppointments(p2.sub)).filter((x) => x.start === slot.start).length, 0);

  const before = (await repo.patientAppointments(p2.sub)).length;
  const night = localToUtc(slot.date, '22:00').toISOString();
  await post('/appointments', { doctorId: nour.sub, start: night, reason: 'Night visit' }, b.cookie);
  await post('/appointments', { doctorId: nour.sub, start: '2020-01-05T08:00:00.000Z', reason: 'Old' }, b.cookie);
  const offGrid = localToUtc(slot.date, '10:10').toISOString();
  await post('/appointments', { doctorId: nour.sub, start: offGrid, reason: 'Odd time' }, b.cookie);
  assert.equal((await repo.patientAppointments(p2.sub)).length, before);
});

test('cancelling releases the slot for someone else', async () => {
  const salma = await userByEmail('dr.salma@clinic.example');
  const p1 = await userByEmail('patient1@clinic.example');
  const a = await login('patient1@clinic.example');
  const b = await login('patient2@clinic.example');
  const slot = nextWorkdaySlot('13:00');
  await post('/appointments', { doctorId: salma.sub, start: slot.start, reason: 'Follow up' }, a.cookie);
  const appt = (await repo.patientAppointments(p1.sub)).find((x) => x.start === slot.start)!;
  assert.equal((await post(`/appointments/${appt.id}/cancel`, {}, a.cookie)).status, 302);
  assert.equal((await repo.getAppointment(appt.id))!.status, 'cancelled');
  assert.equal((await post('/appointments', { doctorId: salma.sub, start: slot.start, reason: 'Take it' }, b.cookie)).status, 302);
  const p2 = await userByEmail('patient2@clinic.example');
  assert.ok((await repo.patientAppointments(p2.sub)).some((x) => x.start === slot.start && x.status === 'pending'));
});

test('doctor confirms, patient gets notified; invalid transitions refused', async () => {
  const salma = await userByEmail('dr.salma@clinic.example');
  const p3 = await userByEmail('patient3@clinic.example');
  const pat = await login('patient3@clinic.example');
  const doc = await login('dr.salma@clinic.example');
  const slot = nextWorkdaySlot('14:00');
  await post('/appointments', { doctorId: salma.sub, start: slot.start, reason: 'Vaccination' }, pat.cookie);
  const appt = (await repo.patientAppointments(p3.sub)).find((x) => x.start === slot.start)!;
  await post(`/appointments/${appt.id}/status`, { status: 'completed' }, doc.cookie);
  assert.equal((await repo.getAppointment(appt.id))!.status, 'pending');
  await post(`/appointments/${appt.id}/status`, { status: 'confirmed' }, doc.cookie);
  assert.equal((await repo.getAppointment(appt.id))!.status, 'confirmed');
  const notes = await repo.listNotifications(p3.sub);
  assert.ok(notes.some((n) => /confirmed/.test(n.message)));
  const karim = await login('dr.karim@clinic.example');
  assert.equal((await post(`/appointments/${appt.id}/status`, { status: 'completed' }, karim.cookie)).status, 403);
});

test('reminder job sends exactly one reminder per appointment', async () => {
  const { handler } = await import('../src/reminder');
  const karim = await userByEmail('dr.karim@clinic.example');
  const p1 = await userByEmail('patient1@clinic.example');
  const slot = nextWorkdaySlot('11:30');
  const end = new Date(new Date(slot.start).getTime() + 30 * 60000).toISOString();
  await repo.createAppointment({ patientId: p1.sub, patientName: p1.name, doctorId: karim.sub, doctorName: karim.name, start: slot.start, end, reason: 'r' });
  const runAt = new Date(slot.start).getTime() - 3 * 3600_000; // 3h before
  const first = await handler(runAt);
  const second = await handler(runAt);
  assert.ok(first.sent >= 1);
  assert.equal(second.sent, 0);
});

test('patient can export their data as a PDF', async () => {
  const a = await login('patient1@clinic.example');
  const res = await get('/privacy/export', a.cookie);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition') ?? '', /my-clinic-data\.pdf/);
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount() >= 1);
});
