/**
 * Opens every official link once a day and notices the ones that no longer exist.
 * It only ever writes to its own `linkchecks` collection.
 */
import LinkCheck from '../models/LinkCheck.js';
import Scholarship from '../models/Scholarship.js';
import { PUBLISHED } from '../agents/discovery/catalogue.js';
import { FetchError, SafeFetcher, createNodeTransport } from '../pipeline/core/http.js';
import { readRefreshPolicy } from '../pipeline/refreshPolicy.js';
import { catalogueNamespace } from '../pipeline/lock.js';
import { withDistributedLock } from '../utils/distributedLock.js';
import { FOUND_BY_HAND, applyLinkChecks, linkKey } from './goneLinks.js';

const MINUTE = 60000, HOUR = 60 * MINUTE;
const CHECK_EVERY = 24 * HOUR, RETRY_UNSURE_AFTER = 6 * HOUR, CONFIRM_AFTER = 20 * HOUR;

export function linksOf(schemes) {
	const links = schemes.flatMap(({ officialLinks: links = {}, applicationLink, sourceUrl }) => [links?.applyUrl, applicationLink, links?.detailUrl, links?.guidelinesUrl, links?.listingUrl, sourceUrl]);
	return [...new Set(links.map(linkKey).filter(Boolean))];
}

/**
 * One "not found" can be a bad moment for the site, so a link counts as gone only when it is still
 * missing most of a day later. One good answer brings it back. An unclear answer changes nothing.
 */
export function nextState(previous, { result, detail = null }, at) {
	const base = { result, detail, checkedAt: at, missingSince: previous?.missingSince ?? null, gone: previous?.gone ?? false };
	if (result === 'ok') return { ...base, missingSince: null, gone: false };
	if (result === 'unsure') return base;
	const missingSince = base.missingSince ?? at;
	return { ...base, missingSince, gone: base.gone || at - new Date(missingSince) >= CONFIRM_AFTER };
}

export const isDue = (row, at) => !row || at - new Date(row.checkedAt) >= (row.result === 'unsure' ? RETRY_UNSURE_AFTER : CHECK_EVERY);

/** The page itself is not needed, so the answer is dropped once its status is known. robots.txt is still read in full. */
export function createStatusTransport(full = createNodeTransport(), request = fetch) {
	return async (url, options) => {
		if (new URL(url).pathname === '/robots.txt') return full(url, options);
		const response = await request(url, { method: 'GET', headers: options.headers, signal: options.signal, redirect: 'manual' });
		await response.body?.cancel().catch(() => {});
		return { status: response.status, headers: { get: name => response.headers.get(name) }, body: Buffer.alloc(0) };
	};
}

/** Follows redirects within the official sites these links already belong to, and nowhere else. */
export function createLinkOpener(urls, options = {}) {
	const allowedDomains = [...new Set(urls.map(url => new URL(url).hostname.replace(/^www\./, '')))];
	const fetcher = new SafeFetcher({ allowedDomains, transport: createStatusTransport(), retries: 0, timeoutMs: 20000, ...options });
	return async url => {
		try { return { result: 'ok', detail: String((await fetcher.fetch(url)).status) }; }
		catch (error) {
			if (!(error instanceof FetchError)) return { result: 'unsure', detail: 'ERROR' };
			return { result: [404, 410].includes(error.status) ? 'missing' : 'unsure', detail: String(error.status ?? error.code) };
		}
	};
}

export function createLinkChecker({
	env = process.env,
	loadLinks = async () => linksOf(await Scholarship.find(PUBLISHED).select('officialLinks applicationLink sourceUrl').lean()),
	loadChecks = () => LinkCheck.find({}).select('-_id url result missingSince gone checkedAt').lean(),
	saveCheck = row => LinkCheck.updateOne({ url: row.url }, { $set: row }, { upsert: true }),
	createOpener = createLinkOpener, onChange = async () => {},
	lock = task => withDistributedLock(`lock:links:${catalogueNamespace()}`, 1800, task),
	now = () => new Date(), timers = globalThis, workers = 4, logger = console,
} = {}) {
	const enabled = env.ENABLE_LINK_CHECK !== 'false' && readRefreshPolicy(env).enabled;
	let handles = [], stopped = false, running = null, last = null;

	async function check() {
		const [links, saved] = await Promise.all([loadLinks(), loadChecks()]);
		const rows = new Map(saved.map(row => [row.url, row])), byHand = new Set(FOUND_BY_HAND.urls);
		const due = links.filter(url => isDue(rows.get(url), now())), counts = { ok: 0, missing: 0, unsure: 0 };
		if (!due.length) {
			const latest = links.map(url => rows.get(url)?.checkedAt).filter(Boolean).reduce((a, b) => new Date(a) > new Date(b) ? a : b, null);
			last ??= { at: latest, checked: 0, ...counts, gone: links.filter(url => rows.get(url)?.gone).length };
			return { checked: 0, ...counts };
		}
		const open = createOpener(links), queue = [...due];
		await Promise.all(Array.from({ length: workers }, async () => {
			while (queue.length && !stopped) {
				const url = queue.shift(), outcome = await open(url);
				if (stopped) return;
				const previous = rows.get(url) ?? (byHand.has(url) ? { missingSince: FOUND_BY_HAND.since, gone: true } : null);
				const row = { url, ...nextState(previous, outcome, now()) };
				await saveCheck(row); rows.set(url, row); counts[outcome.result]++;
			}
		}));
		if (applyLinkChecks([...rows.values()])) await onChange();
		const gone = links.filter(url => rows.get(url)?.gone);
		last = { at: now(), checked: counts.ok + counts.missing + counts.unsure, ...counts, gone: gone.length };
		logger.log(`[Links] Checked ${last.checked}: ${counts.ok} open, ${counts.missing} not found, ${counts.unsure} unclear. ${gone.length} confirmed gone.`);
		return last;
	}
	/** Checks the links that are due. Never runs twice at once. */
	const run = () => running ??= lock(check).catch(error => { logger.warn('[Links] Check could not finish:', error.message); return null; }).finally(() => { running = null; });

	return {
		run,
		start() {
			if (!enabled || handles.length) return; stopped = false;
			handles = [timers.setTimeout(run, 2 * MINUTE), timers.setInterval(run, HOUR)];
			for (const handle of handles) handle.unref?.();
		},
		stop() { stopped = true; for (const handle of handles) { timers.clearTimeout(handle); timers.clearInterval(handle); } handles = []; },
		status: () => ({ active: handles.length > 0, running: Boolean(running), last }),
	};
}
