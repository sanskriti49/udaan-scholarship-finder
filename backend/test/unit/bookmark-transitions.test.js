import test from 'node:test';
import assert from 'node:assert/strict';
import Bookmark from '../../src/models/Bookmark.js';
import Scholarship from '../../src/models/Scholarship.js';
import { saveBookmark, toggleBookmark, removeBookmark } from '../../src/controllers/bookmarkController.js';

const scholarshipId = '012345678901234567890123';
const req = { params: { scholarshipId }, user: { _id: '012345678901234567890124' } };
const response = () => ({ code: null, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });

function harness(t) {
  let saved = null;
  t.mock.method(Scholarship, 'findById', () => ({ lean: async () => ({ _id: scholarshipId, title: 'Fixture', deadline: null }) }));
  t.mock.method(Bookmark, 'findOne', async () => saved);
  t.mock.method(Bookmark, 'create', async data => {
    if (saved) throw Object.assign(new Error('Duplicate'), { code: 11000 });
    saved = { _id: 'bookmark', ...data }; return saved;
  });
  t.mock.method(Bookmark, 'deleteOne', async () => { saved = null; });
  t.mock.method(Bookmark, 'findOneAndDelete', async () => { const previous = saved; saved = null; return previous; });
  return { get saved() { return saved; } };
}

test('desired-state save is repeatable and concurrent saves converge without removing the bookmark', async t => {
  const h = harness(t), replies = [response(), response()];
  await Promise.all(replies.map(res => saveBookmark(req, res)));
  assert.ok(h.saved);
  for (const res of replies) { assert.equal(res.body.bookmarked, true); assert.ok([200, 201].includes(res.code)); }
  const retry = response(); await saveBookmark(req, retry);
  assert.equal(retry.code, 200); assert.equal(retry.body.bookmarked, true); assert.ok(h.saved);
});

test('POST still toggles and DELETE stays repeatable; Undo can safely use desired-state save', async t => {
  const h = harness(t);
  for (const expected of [true, false]) {
    const res = response(); await toggleBookmark(req, res);
    assert.equal(res.body.bookmarked, expected); assert.equal(Boolean(h.saved), expected);
  }
  await saveBookmark(req, response());
  for (let i = 0; i < 2; i++) { const res = response(); await removeBookmark(req, res); assert.equal(res.body.bookmarked, false); }
  await saveBookmark(req, response()); await saveBookmark(req, response()); assert.ok(h.saved);
});

test('invalid IDs and missing schemes have no success transition', async t => {
  harness(t);
  const invalid = response(); await saveBookmark({ ...req, params: { scholarshipId: 'invalid' } }, invalid);
  assert.equal(invalid.code, 400);
  t.mock.method(Scholarship, 'findById', () => ({ lean: async () => null }));
  const missing = response(); await saveBookmark(req, missing); assert.equal(missing.code, 404);
});
