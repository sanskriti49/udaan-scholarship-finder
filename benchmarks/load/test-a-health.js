import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:5055';

export const options = {
  vus: 1,
  iterations: 20,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

export default function () {
  const res = http.get(`${BASE_URL}/api/health`, {
    headers: { Accept: 'application/json' },
    tags: { endpoint: 'health' },
  });

  check(res, {
    'health status is 200': (r) => r.status === 200,
    'database is healthy': (r) => {
      try {
        return JSON.parse(r.body)?.services?.database?.healthy === true;
      } catch {
        return false;
      }
    },
  });

  sleep(0.25);
}
