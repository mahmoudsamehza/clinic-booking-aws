import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { login, get, closeDb } from './helpers';
after(closeDb);
test('every page renders for its role', async () => {
  
  const pages: Record<string, string[]> = {
    'patient1@clinic.example': ['/', '/book', '/records', '/privacy', '/notifications', '/privacy-notice'],
    'dr.salma@clinic.example': ['/', '/availability', '/patients', '/notifications'],
    'admin@clinic.example': ['/', '/admin/users', '/admin/privacy', '/admin/audit', '/admin/monitoring', '/notifications'],
  };
  for (const [email, paths] of Object.entries(pages)) {
    const { cookie } = await login(email);
    for (const path of paths) { const r = await get(path, cookie); assert.equal(r.status, 200); }
  }
  assert.equal((await get('/nope')).status, 404);
});
