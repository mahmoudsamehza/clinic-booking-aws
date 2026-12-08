// k6 load test: ramps 1 -> 25 -> 50 virtual users against the deployed URL.
//   k6 run -e BASE_URL=https://xxxx.lambda-url.eu-central-1.on.aws \
//          -e EMAIL=patient1@clinic.example -e PASSWORD='...' loadtest/k6-clinic.js
// Uses only synthetic seeded accounts. Mostly reads, so the free DynamoDB
// capacity (10 RCU) is the expected bottleneck, not Lambda.
import http from 'k6/http';
import { check, sleep, group } from 'k6';

const BASE = (__ENV.BASE_URL || '').replace(/\/$/, '');
const EMAIL = __ENV.EMAIL;
const PASSWORD = __ENV.PASSWORD;

export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: 1 },
        { duration: '1m', target: 25 },
        { duration: '1m', target: 50 },
        { duration: '1m', target: 50 },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:public}': ['p(95)<800'],
    'http_req_duration{kind:auth}': ['p(95)<1500'],
  },
};

export function setup() {
  if (!BASE || !EMAIL || !PASSWORD) throw new Error('Set BASE_URL, EMAIL and PASSWORD');
  const res = http.post(`${BASE}/login`, { email: EMAIL, password: PASSWORD }, {
    headers: { Origin: BASE }, redirects: 0,
  });
  const cookie = res.cookies.clinic_session?.[0]?.value;
  if (!cookie) throw new Error(`login failed: HTTP ${res.status}`);
  return { cookie };
}

export default function (data) {
  const jar = http.cookieJar();
  jar.set(BASE, 'clinic_session', data.cookie);

  group('public', () => {
    check(http.get(`${BASE}/health`, { tags: { kind: 'public' } }), { 'health 200': (r) => r.status === 200 });
    check(http.get(`${BASE}/login`, { tags: { kind: 'public' } }), { 'login page 200': (r) => r.status === 200 });
  });
  sleep(1 + Math.random() * 2);

  group('signed in', () => {
    check(http.get(`${BASE}/`, { tags: { kind: 'auth' } }), { 'dashboard 200': (r) => r.status === 200 });
    sleep(1 + Math.random() * 2);
    check(http.get(`${BASE}/book`, { tags: { kind: 'auth' } }), { 'book page 200': (r) => r.status === 200 });
  });
  sleep(2 + Math.random() * 2);
}
