import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:5055';
const AUTH_TOKEN = __ENV.AUTH_TOKEN || '';
const VUS = Number(__ENV.VUS || 5);
const DURATION = __ENV.DURATION || '20s';

export const options = {
  vus: VUS,
  duration: DURATION,
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: true }],
    http_req_duration: [{ threshold: 'p(95)<1500', abortOnFail: true }],
  },
};

const ENDPOINTS = [
  { path: '/api/user/profile', name: 'profile' },
  { path: '/api/bookmarks', name: 'bookmarks' },
  { path: '/api/notifications/unread-count', name: 'unread_count' },
];

export default function () {
  if (!AUTH_TOKEN) {
    throw new Error('AUTH_TOKEN environment variable is required for Test C.');
  }

  const target = ENDPOINTS[(__ITER + __VU) % ENDPOINTS.length];
  const res = http.get(`${BASE_URL}${target.path}`, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${AUTH_TOKEN}`,
    },
    tags: { endpoint: target.name },
  });

  check(res, {
    'status is 200': (r) => r.status === 200,
    'not rate limited (429)': (r) => r.status !== 429,
  });

  sleep(0.8 + Math.random() * 0.7);
}
