/**
 * The official links that no longer exist, shared by everything that shows a link to a student.
 * The daily check keeps the list current. Stored scholarships keep the link they were saved with.
 */
export const linkKey = value => {
	try { const url = new URL(value); url.hash = ''; return ['http:', 'https:'].includes(url.protocol) ? url.href : null; } catch { return null; }
};

/** Answered "404 not found" when opened by hand on 28 December 2026. Used until the daily check has its own result. */
export const FOUND_BY_HAND = { since: new Date('2026-12-28T00:00:00Z'), urls: [
	'https://www.uplmis.in/Guest/frm_createlogin_forlabs.aspx',
	'https://facilities.aicte-india.org/downloads/APF%20Scheme%20Guidlines.pdf',
	'https://facilities.aicte-india.org/AICTE%20Saraswati%20Scholarship%20Scheme%20Guidelines_2024-Final.pdf',
	'https://facilities.aicte-india.org/AICTE%20YASHASVI%20Scheme%20Guidelines%20AICTE%20PORTAL_16012025Final.pdf',
].map(linkKey) };

let gone = new Set(FOUND_BY_HAND.urls), revision = 0;
export const isGone = url => gone.has(linkKey(url));
/** Changes whenever the list does, for caches that hold links. */
export const linkRevision = () => revision;

/** Takes saved check results. Returns whether the list changed. */
export function applyLinkChecks(rows) {
	const checked = new Map(rows.map(row => [row.url, row.gone === true]));
	const next = new Set([...FOUND_BY_HAND.urls.filter(url => !checked.has(url)), ...[...checked].filter(([, isGone]) => isGone).map(([url]) => url)]);
	const same = next.size === gone.size && [...next].every(url => gone.has(url));
	if (!same) { gone = next; revision++; }
	return !same;
}
