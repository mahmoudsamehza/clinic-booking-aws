// Seeds synthetic demo users into the DEPLOYED stack (Cognito + DynamoDB).
// Run from CloudShell or a machine with AWS credentials:
//   TABLE_NAME=... USER_POOL_ID=... USER_POOL_CLIENT_ID=... SEED_PASSWORD='...' npm run seed
// The password is supplied at run time and never committed.
import { auth } from '../src/auth/provider';
import { seedDemo } from './seed-data';

const password = process.env.SEED_PASSWORD;
for (const k of ['TABLE_NAME', 'USER_POOL_ID', 'USER_POOL_CLIENT_ID']) {
  if (!process.env[k]) { console.error(`Missing ${k}`); process.exit(1); }
}
if (!password) { console.error('Set SEED_PASSWORD (10+ chars, upper, lower, number, symbol)'); process.exit(1); }
console.log((await seedDemo(auth(), password)).join('\n'));
