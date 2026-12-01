import test from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { installAuthSession } from '../src/services/authSession.js';

function harness() {
  const values = new Map([['token', 'old-session'], ['user', 'student']]);
  const storage = { getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key) };
  const pending = [];
  const api = axios.create({ adapter: config => new Promise((resolve, reject) => pending.push({ config, resolve, reject })) });
  let changes = 0;
  installAuthSession(api, { storage, changed: () => changes++ });
  return { api, values, pending, get changes() { return changes; } };
}

test('late unauthorized responses cannot clear a newer session', async () => {
  const h = harness();
  const request = h.api.get('/private');
  await new Promise(resolve => setImmediate(resolve));
  const { config, reject } = h.pending[0];
  assert.equal(config.headers.Authorization, 'Bearer old-session');
  h.values.set('token', 'new-session');
  reject(new axios.AxiosError('Expired', 'ERR_BAD_REQUEST', config, null, { status: 401 }));
  await assert.rejects(request);
  assert.equal(h.values.get('token'), 'new-session');
  assert.equal(h.changes, 0);
});

test('only an unauthorized response for the current authenticated session expires it', async () => {
  for (const [token, status, expired] of [['current', 401, true], ['current', 503, false], [null, 401, false]]) {
    const h = harness();
    if (token) h.values.set('token', token); else h.values.delete('token');
    const request = h.api.get('/private', { headers: { Authorization: 'Bearer obsolete' } });
    await new Promise(resolve => setImmediate(resolve));
    const { config, reject } = h.pending[0];
    assert.equal(config.headers.Authorization, token ? `Bearer ${token}` : undefined);
    reject(new axios.AxiosError('Unavailable', 'ERR_BAD_RESPONSE', config, null, { status }));
    await assert.rejects(request);
    assert.equal(h.values.get('token'), expired || !token ? undefined : token);
    assert.equal(h.changes, expired ? 1 : 0);
  }
});
