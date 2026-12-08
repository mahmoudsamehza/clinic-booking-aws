// Local development server: in-memory DynamoDB (dynalite) + local fake auth.
// Never used in AWS. Run: npm run dev  -> http://localhost:3000
import { randomBytes } from 'node:crypto';
process.env.AUTH_MODE = 'local';
process.env.SECURE_COOKIES = '0';
process.env.TABLE_NAME = 'clinic-local';
process.env.STATIC_DIR = 'node_modules/bootstrap/dist/css';
process.env.FONT_DIR = 'node_modules/@fontsource/atkinson-hyperlegible/files';

const { startLocalDb, createTable } = await import('./local-db');
await startLocalDb(8000);
await createTable('clinic-local');
const { serve } = await import('@hono/node-server');
const { app } = await import('../src/app');
const { auth } = await import('../src/auth/provider');
const { seedDemo } = await import('./seed-data');

const password = process.env.SEED_PASSWORD ?? `Dev-${randomBytes(4).toString('hex')}A1!`;
const users = await seedDemo(auth(), password);
console.log('Demo users:\n  ' + users.join('\n  ') + `\nPassword for all: ${password}`);
serve({ fetch: app.fetch, port: 3000 }, () => console.log('Clinic app on http://localhost:3000'));
