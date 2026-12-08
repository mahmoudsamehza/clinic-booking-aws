import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { app, login, get, post, closeDb, repo } from './helpers';

after(closeDb);

test('health endpoint and security headers', async () => {
  const res = await app.request('/health');
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy') ?? '';
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
});

test('guests are redirected to login', async () => {
  const res = await get('/');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/login');
});

test('valid login sets an HttpOnly SameSite=Strict cookie', async () => {
  const { res, cookie } = await login('patient1@clinic.example');
  assert.equal(res.status, 302);
  assert.ok(cookie);
  const raw = res.headers.get('set-cookie')!;
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /SameSite=Strict/i);
  const home = await get('/', cookie);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Omar Test/);
});

test('wrong password is rejected and audited', async () => {
  const { res, cookie } = await login('patient1@clinic.example', 'Wrong-Passw0rd!');
  assert.equal(res.status, 400);
  assert.equal(cookie, '');
  const day = new Date().toISOString().slice(0, 10);
  assert.ok((await repo.auditForDay(day)).some((e) => e.action === 'auth.login_failed'));
});

test('account locks after 5 failed attempts', async () => {
  for (let i = 0; i < 5; i++) await login('patient3@clinic.example', 'Wrong-Passw0rd!');
  const { res } = await login('patient3@clinic.example');
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Too many failed attempts/);
});

test('tampered session cookie is ignored', async () => {
  const { cookie } = await login('patient2@clinic.example');
  const res = await get('/', cookie.slice(0, -3) + 'abc');
  assert.equal(res.status, 302);
});

test('registration validates input and records consent', async () => {
  const bad = await post('/register', { name: 'X', email: 'not-an-email', password: 'short', confirm: 'short' });
  assert.equal(bad.status, 400);

  const noConsent = await post('/register', { name: 'New Person', email: 'new@clinic.example', password: 'Good-Passw0rd!', confirm: 'Good-Passw0rd!' });
  assert.equal(noConsent.status, 400);

  const ok = await post('/register', { name: 'New Person', email: 'new@clinic.example', password: 'Good-Passw0rd!', confirm: 'Good-Passw0rd!', consent: 'yes' });
  assert.equal(ok.status, 302);
  const { cookie } = await login('new@clinic.example', 'Good-Passw0rd!');
  assert.ok(cookie);
  const p = (await repo.listByRole('patient')).find((u) => u.email === 'new@clinic.example')!;
  assert.equal(p.role, 'patient');
  assert.ok(p.consentAt);
});

test('registration cannot pick a role', async () => {
  await post('/register', { name: 'Sneaky', email: 'sneaky@clinic.example', password: 'Good-Passw0rd!', confirm: 'Good-Passw0rd!', consent: 'yes', role: 'admin' });
  const p = (await repo.listByRole('admin')).find((u) => u.email === 'sneaky@clinic.example');
  assert.equal(p, undefined);
});

test('cross-site form posts are blocked (CSRF)', async () => {
  const { cookie } = await login('patient1@clinic.example');
  const res = await post('/privacy/delete-request', {}, cookie, 'https://evil.example');
  assert.equal(res.status, 403);
});

test('XSS in user input is escaped', async () => {
  await post('/register', { name: '<script>alert(1)</script>', email: 'xss@clinic.example', password: 'Good-Passw0rd!', confirm: 'Good-Passw0rd!', consent: 'yes' });
  const { cookie } = await login('xss@clinic.example', 'Good-Passw0rd!');
  const html = await (await get('/', cookie)).text();
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});
