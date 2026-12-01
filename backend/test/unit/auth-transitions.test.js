import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import User from '../../src/models/User.js';
import { protect, optionalAuth } from '../../src/middlewares/authMiddleware.js';

const id = '012345678901234567890123';
const secret = 'isolated-auth-transition-test';
function configure(t, value = secret) {
  const previous = process.env.JWT_SECRET;
  if (value == null) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = value;
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
}
function response() {
  return { code: null, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
}

test('authentication distinguishes invalid credentials, missing accounts and lookup outages', async t => {
  configure(t);
  for (const middleware of [protect, optionalAuth]) {
    const lookup = t.mock.method(User, 'findById', () => ({ select: async () => { throw new Error('Private database details'); } }));
    const res = response(); let next = 0;
    await middleware({ headers: { authorization: `Bearer ${jwt.sign({ id }, secret)}` } }, res, () => next++);
    assert.equal(res.code, 503);
    assert.equal(res.body.error.code, 'AUTH_UNAVAILABLE');
    assert.equal(JSON.stringify(res.body).includes('Private database'), false);
    assert.equal(next, 0);
    lookup.mock.restore();
  }
  const lookup = t.mock.method(User, 'findById', () => ({ select: async () => null }));
  const res = response();
  await protect({ headers: { authorization: `Bearer ${jwt.sign({ id }, secret)}` } }, res, () => assert.fail('Missing account'));
  assert.equal(res.code, 401);
  lookup.mock.restore();
});

test('valid sessions proceed, invalid optional credentials stay guests and invalid identities do not query', async t => {
  configure(t);
  const lookup = t.mock.method(User, 'findById', () => ({ select: async () => ({ _id: id }) }));
  const req = { headers: { authorization: `Bearer ${jwt.sign({ id }, secret)}` } };
  let next = 0;
  await protect(req, response(), () => next++);
  assert.equal(req.user._id, id); assert.equal(next, 1);
  for (const credential of ['invalid', jwt.sign({ id: 'invalid-id' }, secret), jwt.sign({ id }, secret, { expiresIn: -1 })]) {
    const req = { headers: { authorization: `Bearer ${credential}` } };
    const res = response();
    await protect(req, res, () => assert.fail('Invalid session'));
    assert.equal(res.code, 401);
    await optionalAuth(req, response(), () => next++);
  }
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(next, 4);
});

test('configuration failures do not expire valid sessions or execute optional-auth writes', async t => {
  configure(t, null);
  for (const middleware of [protect, optionalAuth]) {
    const res = response();
    await middleware({ headers: { authorization: 'Bearer credential' } }, res, () => assert.fail('Unavailable identity service'));
    assert.equal(res.code, 503);
  }
});
