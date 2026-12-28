import assert from 'node:assert/strict';
import test from 'node:test';
import { assessCycle, currentSession, editionInTitle } from '../../src/engine/academicCycle.js';
import { applicationLink, isOfficialHost } from '../../src/engine/officialLink.js';

const at = value => new Date(value);
const listing = (title, currentCycle = null) => ({ title, currentCycle, freshness: { lastVerifiedAt: at('2026-11-01') } });
const window = (academicYear, opensAt, closesAt, extra = {}) => ({ academicYear, applicationType: 'fresh', opensAt: opensAt && at(opensAt), closesAt: closesAt && at(closesAt), ...extra });

test('the current session follows the clock in Indian time, whatever the year', () => {
	for (const [now, label] of [['2026-12-28T06:30:00Z', '2026-27'], ['2027-03-31T06:30:00Z', '2026-27'], ['2027-07-01T06:30:00Z', '2027-28'], ['2024-08-15T06:30:00Z', '2024-25'], ['2030-01-01T06:30:00Z', '2029-30'], ['2099-10-01T00:00:00Z', '2099-00']])
		assert.equal(currentSession(at(now)).label, label, now);
	// 31 May, 19:00 UTC is already 1 June in India.
	assert.equal(currentSession(at('2027-05-31T19:00:00Z')).label, '2027-28');
	assert.equal(currentSession(at('2027-05-31T18:00:00Z')).label, '2026-27');
});

test('a title names an edition only when its year dates the round', () => {
	const now = at('2026-12-28'), label = title => editionInTitle(title, now)?.label ?? null;
	assert.deepEqual(['Merit Scheme 2024', 'Fellowship 2024-25', 'Award 2025/26', 'Scholarship (2023–2026)', 'Grant 2024 and 2026-27'].map(label), ['2024', '2024-25', '2025-26', '2023-2026', '2026-27']);
	for (const title of ['State Scholarship Rules 2016', 'Viksit Bharat @ 2047 Fellowship', 'Trust Award (since 2008)', '₹2024 Book Grant', 'Post Matric Scholarship', null]) assert.equal(label(title), null, String(title));
});

test('each listing is placed in one round, and only usable rounds are available', () => {
	const now = at('2026-12-28T06:30:00Z'), phase = (...args) => { const { phase, available } = assessCycle(listing(...args), now); return [phase, available]; };
	assert.deepEqual(phase('Merit Award', window('2026-27', '2026-10-01', '2027-01-31')), ['open', true]);
	assert.deepEqual(phase('Merit Award', window('2026-27', '2027-01-10', '2027-01-31')), ['upcoming', true]);
	assert.deepEqual(phase('Merit Award', window('2026-27', null, null)), ['announced', true]);
	assert.deepEqual(phase('Merit Award'), ['undated', true]);
	assert.deepEqual(phase('Merit Award', window('2026-27', '2026-08-01', '2026-11-30')), ['closed', false]);
	assert.deepEqual(phase('Merit Award', window('2024-25', '2024-08-01', '2024-11-30')), ['previous', false]);
	assert.deepEqual(phase('Merit Award 2024'), ['previous', false]);
	// A single calendar year covers the session that starts in it.
	assert.deepEqual(phase('Merit Award 2026'), ['announced', true]);
	// The recorded window is better evidence than a year left behind in the title.
	assert.deepEqual(phase('Merit Award 2024', window('2026-27', '2026-10-01', '2027-01-31')), ['open', true]);
});

test('the same notice stops being current when the session moves on', () => {
	const scheme = listing('National Award 2026-27'), phaseOn = now => assessCycle(scheme, at(now)).phase;
	assert.deepEqual(['2026-12-28', '2027-05-20', '2027-06-20', '2029-01-01'].map(phaseOn), ['announced', 'announced', 'previous', 'previous']);
});

test('a missing notice is said plainly, and disputed dates are never called closed too early', () => {
	const now = at('2026-11-10T06:30:00Z');
	assert.equal(assessCycle(listing('Award 2024'), now).notice, 'No 2026-27 notification is on record. The latest edition Udaan has is 2024.');
	assert.match(assessCycle(listing('Award'), now).notice, /has not found a 2026-27 notification/);
	const disputed = window('2026-27', '2026-08-01', '2026-10-31', { hasConflict: true, latestPossibleClosesAt: at('2026-11-30') });
	assert.equal(assessCycle(listing('Award', disputed), now).phase, 'announced');
	assert.equal(assessCycle(listing('Award', disputed), at('2026-12-28')).phase, 'closed');
});

test('an institute sign-in or a listing page is never offered as the application link', () => {
	const link = (applyUrl, extra = {}) => applicationLink({ officialLinks: { applyUrl, listingUrl: 'https://portal.gov.in/schemes', ...extra } });
	assert.deepEqual([link('https://apply.portal.gov.in/student/login').kind, link('https://apply.portal.gov.in/student/login').url], ['apply', 'https://apply.portal.gov.in/student/login']);
	assert.deepEqual([link('https://award.portal.gov.in/institutes/login.php').kind, link('https://award.portal.gov.in/institutes/login.php').url], ['portal', 'https://portal.gov.in/schemes']);
	assert.equal(link('https://portal.gov.in/schemes/').kind, 'portal');
	assert.equal(link('https://portal.gov.in/notice.pdf').url, 'https://portal.gov.in/schemes');
	assert.equal(applicationLink({ officialLinks: { applyUrl: 'javascript:alert(1)' } }), null);
	assert.deepEqual(['https://scholarships.gov.in/x', 'https://gov.in.example.com/x', 'https://university.ac.in', 'https://blog.example.com'].map(isOfficialHost), [true, false, true, false]);
});
