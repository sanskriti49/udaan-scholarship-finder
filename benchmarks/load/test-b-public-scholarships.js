import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:5055';
const VUS = Number(__ENV.VUS || 5);
const DURATION = __ENV.DURATION || '20s';

const cacheHits = new Counter('udaan_cache_hit');
const cacheMisses = new Counter('udaan_cache_miss');
const cacheBypass = new Counter('udaan_cache_bypass');

export const options = {
  vus: VUS,
  duration: DURATION,
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.05', abortOnFail: true }],
    http_req_duration: [{ threshold: 'p(95)<1500', abortOnFail: true }],
  },
};

const ENDPOINTS = [
  { path: '/api/scholarships?page=1&limit=12', name: 'list' },
  { path: '/api/scholarships/featured', name: 'featured' },
  { path: '/api/scholarships?search=engineering&page=1&limit=12', name: 'search_engineering' },
  { path: '/api/scholarships/suggestions?q=merit', name: 'suggestions' },
];

export default function () {
  const target = ENDPOINTS[(__ITER + __VU) % ENDPOINTS.length];
  const res = http.get(`${BASE_URL}${target.path}`, {
    headers: { Accept: 'application/json' },
    tags: { endpoint: target.name },
  });

  const xCache = (res.headers['X-Cache'] || res.headers['x-cache'] || '').toUpperCase();
  if (xCache === 'HIT') cacheHits.add(1);
  else if (xCache === 'MISS') cacheMisses.add(1);
  else if (xCache === 'BYPASS') cacheBypass.add(1);

  check(res, {
    'status is 200': (r) => r.status === 200,
    'not rate limited (429)': (r) => r.status !== 429,
  });

  // Realistic think time between 0.8s and 1.5s
  sleep(0.8 + Math.random() * 0.7);
}
