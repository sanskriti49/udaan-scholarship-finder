import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { databaseGate } from '../../src/config/db.js';
import { createDiscoveryRouter } from '../../src/agents/discovery/http.js';
import { createDiscoveryService } from '../../src/agents/discovery/service.js';
import { DiscoveryError } from '../../src/agents/discovery/contracts.js';
import { NOW, memoryCatalogue, scheme } from '../discoveryFixture.js';

const pass = (req, res, next) => next();
async function serve(t, service, { user } = {}) {
	const app = express();
	const identify = (req, res, next) => { if (user) req.user = { _id: user }; next(); };
	app.use('/d', createDiscoveryRouter({ getService: () => service, limiter: pass, optional: identify, required: (req, res, next) => user ? identify(req, res, next) : res.status(401).json({ message: 'Not authorized, no token' }) }));
	const server = await new Promise(resolve => { const value = app.listen(0, '127.0.0.1', () => resolve(value)); });
	t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
	return (path, { body, ...options } = {}) => fetch(`http://127.0.0.1:${server.address().port}/d${path}`, { ...(body ? { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...options.headers } } : {}), ...(body ? {} : options) });
}
const real = options => createDiscoveryService({ catalogue: memoryCatalogue([scheme({ eligibility: ['Must be pursuing an undergraduate degree course.'] })], options), clock: () => NOW, retryDelayMs: 1 });

test('a signed-out applicant can search without a language model or an account', async t => {
	const request = await serve(t, real());
	const response = await request('/searches', { body: { applicant: { educationLevel: 'UG', state: 'Goa' } } });
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('cache-control'), 'no-store');
	const { search } = await response.json();
	assert.equal(search.id, null);
	assert.equal(search.counts.eligible, 1);
	assert.equal((await request('/searches')).status, 401);
});

test('streaming sends progress and then exactly one result', async t => {
	const request = await serve(t, real());
	const response = await request('/searches', { body: { applicant: { educationLevel: 'UG', state: 'Goa' } }, headers: { Accept: 'application/x-ndjson' } });
	assert.match(response.headers.get('content-type'), /x-ndjson/);
	const lines = (await response.text()).trim().split('\n').map(JSON.parse);
	assert.equal(lines.filter(line => line.type === 'result').length, 1);
	assert.equal(lines.at(-1).type, 'result');
	assert.ok(lines.slice(0, -1).every(line => line.type === 'progress') && lines.length > 5);
});

test('errors are specific, safe and end a started stream', async t => {
	const request = await serve(t, real({ fail: () => true }));
	const invalid = await request('/searches', { body: { applicant: { cgpa: 40 } } });
	assert.equal(invalid.status, 400);
	assert.deepEqual((await invalid.json()).error, { code: 'INVALID_SEARCH_INPUT', message: 'Check the value for cgpa.', field: 'cgpa' });
	assert.equal((await request('/searches', { body: '{broken' })).status, 400);
	const down = await request('/searches', { body: { applicant: { state: 'Goa' } } });
	assert.equal(down.status, 503);
	assert.equal((await down.json()).error.code, 'SEARCH_UNAVAILABLE');
	const stream = await request('/searches', { body: { applicant: { state: 'Goa' } }, headers: { Accept: 'application/x-ndjson' } });
	assert.equal(JSON.parse((await stream.text()).trim().split('\n').at(-1)).error.code, 'SEARCH_UNAVAILABLE');
});

test('internal failures never leak details and ownership comes from the session', async t => {
	const seen = [];
	const request = await serve(t, { get: async input => { seen.push(input); throw new DiscoveryError('SEARCH_NOT_FOUND', 'This saved search is no longer available.'); }, list: async () => { throw new Error('mongodb://secret'); } }, { user: 'owner-1' });
	const missing = await request('/searches/abc');
	assert.equal(missing.status, 404);
	assert.deepEqual(seen, [{ ownerId: 'owner-1', id: 'abc' }]);
	const original = console.error; console.error = () => {};
	try { const failed = await request('/searches'); assert.equal(failed.status, 500); assert.ok(!(await failed.text()).includes('secret')); } finally { console.error = original; }
});

test('a search during startup says Udaan is connecting, while research still reports its own readiness', async () => {
	const app = express(); app.use('/api', databaseGate({ ready: () => false, status: () => ({ state: 'connecting', retryable: true }) })); app.use((req, res) => res.json({ reached: true }));
	const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
	try {
		const base = `http://127.0.0.1:${server.address().port}/api/navigator`, search = await fetch(`${base}/discovery/searches`, { method: 'POST' });
		assert.equal(search.status, 503); assert.equal((await search.json()).error.code, 'DATABASE_INITIALIZING');
		assert.deepEqual(await (await fetch(`${base}/status`)).json(), { reached: true });
	} finally { server.close(); }
});
