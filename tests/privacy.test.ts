import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { login, get, post, closeDb, userByEmail, nextWorkdaySlot, repo } from './helpers';

after(closeDb);

test('patient deletion request shows up for the admin', async () => {
  const p = await login('patient1@clinic.example');
  assert.equal((await post('/privacy/delete-request', {}, p.cookie)).status, 302);
  const admin = await login('admin@clinic.example');
  const html = await (await get('/admin/privacy', admin.cookie)).text();
  assert.match(html, /Omar Test/);
  assert.match(html, /Delete account/);
  assert.match(html, /Review and delete/);
  const overview = await (await get('/', admin.cookie)).text();
  assert.match(overview, /1 account deletion request waiting/);
});

test('data export is recorded as completed, not left open', async () => {
  const p = await login('patient2@clinic.example');
  await get('/privacy/export', p.cookie);
  const p2 = await userByEmail('patient2@clinic.example');
  const reqs = (await repo.listDataSubjectRequests()).filter((r) => r.sub === p2.sub);
  assert.ok(reqs.length >= 1 && reqs.every((r) => r.kind === 'export' && r.status === 'completed'));
});

test('only admins can see privacy requests or delete users', async () => {
  const p = await login('patient2@clinic.example');
  const doc = await userByEmail('dr.nour@clinic.example');
  assert.equal((await get('/admin/privacy', p.cookie)).status, 403);
  assert.equal((await get(`/admin/users/${doc.sub}/delete`, p.cookie)).status, 403);
  assert.equal((await post(`/admin/users/${doc.sub}/delete`, { confirm: 'yes' }, p.cookie)).status, 403);
});

test('delete needs the confirmation box', async () => {
  const admin = await login('admin@clinic.example');
  const p3 = await userByEmail('patient3@clinic.example');
  await post(`/admin/users/${p3.sub}/delete`, {}, admin.cookie);
  assert.ok(await repo.getProfile(p3.sub));
});

test('admin cannot delete themselves', async () => {
  const admin = await login('admin@clinic.example');
  const me = await userByEmail('admin@clinic.example');
  await post(`/admin/users/${me.sub}/delete`, { confirm: 'yes' }, admin.cookie);
  assert.ok(await repo.getProfile(me.sub));
});

test('erasing a patient removes their data, frees the slot and closes the request', async () => {
  const karim = await userByEmail('dr.karim@clinic.example');
  const p1 = await userByEmail('patient1@clinic.example');
  const pat = await login('patient1@clinic.example');
  const slot = nextWorkdaySlot('10:30');
  await post('/appointments', { doctorId: karim.sub, start: slot.start, reason: 'Checkup' }, pat.cookie);
  const doc = await login('dr.karim@clinic.example');
  await post(`/patients/${p1.sub}/records`, { diagnosis: 'Flu', notes: 'Rest' }, doc.cookie);
  assert.equal((await repo.patientAppointments(p1.sub)).length, 1);

  const admin = await login('admin@clinic.example');
  assert.equal((await post(`/admin/users/${p1.sub}/delete`, { confirm: 'yes' }, admin.cookie)).status, 302);

  assert.equal(await repo.getProfile(p1.sub), undefined);
  assert.equal((await repo.patientAppointments(p1.sub)).length, 0);
  assert.equal((await repo.patientRecords(p1.sub)).length, 0);
  assert.equal(await repo.hasCareRelationship(karim.sub, p1.sub), false);
  assert.equal((await repo.lockedSlots(karim.sub, slot.start, slot.start)).size, 0);
  assert.equal((await get('/', pat.cookie)).status, 302); // session dead
  assert.equal((await login('patient1@clinic.example')).cookie, ''); // login gone
  const reqs = (await repo.listDataSubjectRequests()).filter((r) => r.sub === p1.sub);
  assert.ok(reqs.length && reqs.every((r) => r.status === 'completed'));
  assert.ok((await repo.listNotifications(karim.sub)).some((n) => /account was closed/.test(n.message)));
  const day = new Date().toISOString().slice(0, 10);
  assert.ok((await repo.auditForDay(day)).some((e) => e.action === 'user.erase' && e.target === p1.sub));
});

test('erasing a doctor cancels their bookings and removes them from booking', async () => {
  const nour = await userByEmail('dr.nour@clinic.example');
  const p2 = await userByEmail('patient2@clinic.example');
  const pat = await login('patient2@clinic.example');
  const slot = nextWorkdaySlot('11:00');
  await post('/appointments', { doctorId: nour.sub, start: slot.start, reason: 'Skin check' }, pat.cookie);
  const admin = await login('admin@clinic.example');
  assert.equal((await post(`/admin/users/${nour.sub}/delete`, { confirm: 'yes' }, admin.cookie)).status, 302);

  assert.equal(await repo.getProfile(nour.sub), undefined);
  assert.equal((await repo.getAvailability(nour.sub)).length, 0);
  const mine = (await repo.patientAppointments(p2.sub)).find((a) => a.start === slot.start)!;
  assert.equal(mine.status, 'cancelled');
  assert.ok((await repo.listNotifications(p2.sub)).some((n) => /account was closed/.test(n.message)));
  const html = await (await get('/book', pat.cookie)).text();
  assert.ok(!html.includes('Dr. Nour Hassan'));
});

test('Cognito-style ids (not RFC 4122) work on every id route', async () => {
  const z = (await import('zod')).z;
  const admin = await login('admin@clinic.example');
  const karim = await userByEmail('dr.karim@clinic.example');
  assert.equal(z.uuid().safeParse(karim.sub).success, false); // local ids mimic Cognito
  assert.equal((await get(`/admin/users/${karim.sub}/delete`, admin.cookie)).status, 200);
  const pat = await login('patient3@clinic.example');
  assert.match(await (await get(`/book?doctor=${karim.sub}`, pat.cookie)).text(), /Book with Dr\. Karim Adel|Dr\. Karim Adel has no free times/);
});
