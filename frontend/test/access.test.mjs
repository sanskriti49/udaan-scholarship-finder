import test from 'node:test';
import assert from 'node:assert/strict';
import { safeReturnPath, authDestination } from '../src/utils/authNavigation.js';
import { fulfillPendingBookmarkAndRedirect, getPendingBookmark, setPendingBookmark } from '../src/utils/bookmarkSync.js';

test('auth return paths stay local and avoid auth loops', () => {
  for (const path of ['https://example.com', '//example.com', '/\\example.com', '/login', '/signup?redirect=/saved', '/saved\n']) assert.equal(safeReturnPath(path), '/');
  assert.equal(safeReturnPath('/settings?tab=notifications#email'), '/settings?tab=notifications#email');
});
test('switching auth forms preserves query strings, percent signs and anchors', () => {
  const target = '/scholarships?search=100%25+funding%26books#catalog';
  const login = authDestination('/login', target);
  const redirect = new URL(login, 'https://udaan.local').searchParams.get('redirect');
  assert.equal(redirect, target);
  assert.equal(new URL(authDestination('/signup', redirect), 'https://udaan.local').searchParams.get('redirect'), target);
});
test('post-auth navigation decodes only once and tolerates literal percent signs', async () => {
  const target = '/scholarships?search=50%25+%26+STEM';
  globalThis.window = {location:{search:new URL(authDestination('/login', target),'https://udaan.local').search}};
  globalThis.sessionStorage = {getItem:()=>null};
  let destination;
  await fulfillPendingBookmarkAndRedirect(path=>{destination=path;});
  assert.equal(destination,target);
  delete globalThis.window; delete globalThis.sessionStorage;
});

test('failed pending saves keep the intent and expose a retry; only confirmed saves broadcast success', async t => {
  const values = new Map(), events = [], errors = [], successes = [], destinations = [];
  globalThis.window = { location: { search: '?redirect=%2Fscholarships' }, dispatchEvent: event => events.push(event.detail) };
  globalThis.sessionStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options.detail; } };
  t.after(() => { delete globalThis.window; delete globalThis.sessionStorage; delete globalThis.CustomEvent; });
  setPendingBookmark('scheme');
  let attempts = 0;
  const save = async id => { assert.equal(id, 'scheme'); if (++attempts === 1) throw new Error('Network unavailable'); return { success: true, bookmarked: true }; };
  const toast = { error: (...args) => errors.push(args), success: message => successes.push(message) };
  await fulfillPendingBookmarkAndRedirect(path => destinations.push(path), save, toast);
  assert.equal(getPendingBookmark(), 'scheme'); assert.equal(events.length, 0); assert.equal(successes.length, 0);
  assert.deepEqual(destinations, ['/scholarships']);
  await errors[0][1].action.onClick();
  assert.equal(getPendingBookmark(), null); assert.deepEqual(events, [{ scholarshipId: 'scheme', isBookmarked: true }]);
  assert.equal(successes.length, 1);
});

test('an unconfirmed save preserves the intent and a completed older save cannot clear a newer intent', async t => {
  const values = new Map();
  globalThis.window = { location: { search: '' }, dispatchEvent() {} };
  globalThis.sessionStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  t.after(() => { delete globalThis.window; delete globalThis.sessionStorage; });
  setPendingBookmark('first');
  await fulfillPendingBookmarkAndRedirect(() => {}, async () => ({ success: true, bookmarked: false }));
  assert.equal(getPendingBookmark(), 'first');
  await fulfillPendingBookmarkAndRedirect(() => {}, async () => { setPendingBookmark('second'); return { success: true, bookmarked: true }; });
  assert.equal(getPendingBookmark(), 'second');
});
