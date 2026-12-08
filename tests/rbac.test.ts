import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { login, get, post, closeDb, userByEmail, nextWorkdaySlot } from './helpers';

after(closeDb);

test('patient cannot open admin or doctor pages', async () => {
  const { cookie } = await login('patient1@clinic.example');
  for (const path of ['/admin/users', '/admin/audit', '/admin/monitoring', '/availability', '/patients']) {
    assert.equal((await get(path, cookie)).status, 403, path);
  }
});

test('doctor cannot open admin pages or book as patient', async () => {
  const { cookie } = await login('dr.salma@clinic.example');
  assert.equal((await get('/admin/users', cookie)).status, 403);
  assert.equal((await get('/book', cookie)).status, 403);
});

test('admin cannot read medical records', async () => {
  const { cookie } = await login('admin@clinic.example');
  const patient = await userByEmail('patient1@clinic.example');
  assert.equal((await get('/records', cookie)).status, 403);
  assert.equal((await get(`/patients/${patient.sub}`, cookie)).status, 403);
  assert.equal((await get('/admin/users', cookie)).status, 200);
});

test('doctor sees records only for their own patients', async () => {
  const patient = await userByEmail('patient2@clinic.example');
  const salma = await userByEmail('dr.salma@clinic.example');
  const p = await login('patient2@clinic.example');
  const slot = nextWorkdaySlot('11:00');
  const booked = await post('/appointments', { doctorId: salma.sub, start: slot.start, reason: 'Checkup' }, p.cookie);
  assert.equal(booked.status, 302);

  const salmaLogin = await login('dr.salma@clinic.example');
  assert.equal((await get(`/patients/${patient.sub}`, salmaLogin.cookie)).status, 200);
  const add = await post(`/patients/${patient.sub}/records`, { diagnosis: 'Common cold', notes: 'Rest and fluids' }, salmaLogin.cookie);
  assert.equal(add.status, 302);

  const karim = await login('dr.karim@clinic.example');
  assert.equal((await get(`/patients/${patient.sub}`, karim.cookie)).status, 403);
  assert.equal((await post(`/patients/${patient.sub}/records`, { diagnosis: 'x', notes: 'y' }, karim.cookie)).status, 403);

  const mine = await (await get('/records', p.cookie)).text();
  assert.match(mine, /Common cold/);
});

test('patient cannot cancel someone else\'s appointment', async () => {
  const salma = await userByEmail('dr.salma@clinic.example');
  const p1 = await login('patient1@clinic.example');
  const slot = nextWorkdaySlot('12:00');
  await post('/appointments', { doctorId: salma.sub, start: slot.start, reason: 'Back pain' }, p1.cookie);
  const { repo } = await import('./helpers');
  const appt = (await repo.patientAppointments(p1.cookie ? (await userByEmail('patient1@clinic.example')).sub : '')).find((a) => a.start === slot.start)!;
  const p2 = await login('patient2@clinic.example');
  assert.equal((await post(`/appointments/${appt.id}/cancel`, {}, p2.cookie)).status, 403);
});

test('disabling a user ends their session immediately', async () => {
  const admin = await login('admin@clinic.example');
  const target = await login('patient3@clinic.example');
  const p3 = await userByEmail('patient3@clinic.example');
  // patient3 may be locked by the auth test in another file; this file has its own db, so login works
  assert.equal((await get('/', target.cookie)).status, 200);
  assert.equal((await post(`/admin/users/${p3.sub}/disable`, {}, admin.cookie)).status, 302);
  assert.equal((await get('/', target.cookie)).status, 302);
  assert.equal((await login('patient3@clinic.example')).cookie, '');
});

test('role change logs the user out and grants the new role', async () => {
  const admin = await login('admin@clinic.example');
  const before = await login('patient2@clinic.example');
  const p2 = await userByEmail('patient2@clinic.example');
  await post(`/admin/users/${p2.sub}/role`, { role: 'doctor' }, admin.cookie);
  assert.equal((await get('/', before.cookie)).status, 302);
  const after = await login('patient2@clinic.example');
  assert.equal((await get('/availability', after.cookie)).status, 200);
});
