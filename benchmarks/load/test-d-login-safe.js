import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:5055';
const TEST_EMAIL = __ENV.TEST_EMAIL || '';
const TEST_PASSWORD = __ENV.TEST_PASSWORD || '';

// Hard safety cap: never exceed 5 total login attempts in this test
// (authLimiter allows 20 attempts per 15 minutes per IP).
export const options = {
  scenarios: {
    safe_login_burst: {
      executor: 'shared-iterations',
      vus: 5,
      iterations: 5,
      maxDuration: '30s',
    },
  },
  thresholds: {
    http_req_duration: [{ threshold: 'p(95)<1500', abortOnFail: true }],
  },
};

export default function () {
  if (!TEST_EMAIL || !TEST_PASSWORD) {
    throw new Error('TEST_EMAIL and TEST_PASSWORD environment variables are required for Test D.');
  }

  const payload = JSON.stringify({
    email: TEST_EMAIL,
    password: TEST_PASSWORD,
  });

  const res = http.post(`${BASE_URL}/api/auth/login`, payload, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    tags: { endpoint: 'login' },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'not rate limited (429)': (r) => r.status !== 429,
    'returns token': (r) => {
      try {
        return Boolean(JSON.parse(r.body)?.token);
      } catch {
        return false;
      }
    },
  });
}
