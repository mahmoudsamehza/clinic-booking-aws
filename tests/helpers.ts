// Shared test setup: in-memory DynamoDB (or DynamoDB Local in CI) + local auth.
process.env.NODE_ENV = 'test';
process.env.AUTH_MODE = 'local';
process.env.SECURE_COOKIES = '0';
process.env.STATIC_DIR = 'node_modules/bootstrap/dist/css';
process.env.FONT_DIR = 'node_modules/@fontsource/atkinson-hyperlegible/files';
process.env.TABLE_NAME = `clinic-test-${process.pid}`;

const { startLocalDb, createTable } = await import('../scripts/local-db');
const db = await startLocalDb(8100 + Math.floor(Math.random() * 800));
await createTable(process.env.TABLE_NAME!);

export const { app } = await import('../src/app');
export const repo = await import('../src/db/repo');
export const { auth } = await import('../src/auth/provider');
export const { localParts, localToUtc } = await import('../src/lib/time');
const { seedDemo } = await import('../scripts/seed-data');

export const PASSWORD = 'Test-Passw0rd!';
await seedDemo(auth(), PASSWORD);
export const closeDb = db.close;

const ORIGIN = 'http://localhost';

export async function login(email: string, password = PASSWORD) {
  const res = await app.request('/login', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: ORIGIN },
    body: new URLSearchParams({ email, password }),
  });
  const cookie = (res.headers.get('set-cookie') ?? '').match(/clinic_session=([^;]+)/)?.[1];
  return { res, cookie: cookie ? `clinic_session=${cookie}` : '' };
}

export function get(path: string, cookie = '') {
  return app.request(path, { headers: { Cookie: cookie } });
}

export function post(path: string, data: Record<string, string>, cookie = '', origin = ORIGIN) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, Origin: origin },
    body: new URLSearchParams(data),
  });
}

export async function userByEmail(email: string) {
  for (const role of ['patient', 'doctor', 'admin'] as const) {
    const u = (await repo.listByRole(role)).find((p) => p.email === email);
    if (u) return u;
  }
  throw new Error(`no user ${email}`);
}

/** Next clinic working day (Sun-Thu) at least 2 days ahead, at the given local time, as ISO. */
export function nextWorkdaySlot(time = '10:00', skip = 2) {
  for (let d = skip; d < skip + 7; d++) {
    const date = localParts(new Date(Date.now() + d * 86400000)).date;
    const iso = localToUtc(date, time);
    if (localParts(iso).weekday <= 4) return { date, start: iso.toISOString() };
  }
  throw new Error('no workday');
}
