/**
 * Decides what an official link is for, so a listing page or an institute login is never
 * presented as the place a student applies.
 */
import { SOURCE_REGISTRY } from '../pipeline/sources.js';
import { isGone } from '../links/goneLinks.js';

export const safeUrl = value => { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; } catch { return null; } };
const page = value => { const url = safeUrl(value); return url ? url.replace(/#:~:.*$/, '').replace(/[/#]+$/, '').toLowerCase() : null; };
const host = value => { try { return new URL(value).hostname.toLowerCase(); } catch { return null; } };

const REGISTERED = [...new Set(SOURCE_REGISTRY.flatMap(source => source.allowedDomains ?? []))];
const GOVERNMENT_OR_ACADEMIC = /(?:^|\.)(?:gov\.in|nic\.in|ac\.in|edu\.in|res\.in)$/;
export function isOfficialHost(value) {
	const name = host(value);
	return Boolean(name) && (GOVERNMENT_OR_ACADEMIC.test(name) || REGISTERED.some(domain => name === domain || name.endsWith(`.${domain}`)));
}

/** Sign-in pages for colleges and officers. A student who opens one cannot apply from it. */
const STAFF_PAGE = /\/(?:institut(?:e|es|ion|ions)|colleges?|admin(?:istrator)?|officers?|nodal|university|verif(?:y|ier|ication))(?:\/|$)/i;

/**
 * @returns the best link for a student, with `kind`:
 *   apply   a page of its own for applying or registering
 *   portal  the official portal or scheme page, where the application starts
 * A link the daily check found gone is passed over. When none is left, the site's own front page is
 * returned with `moved`, because the scheme has to be searched for there.
 */
export function applicationLink(scheme) {
	const links = scheme.officialLinks ?? {};
	const general = [links.detailUrl, scheme.sourceUrl, links.listingUrl, links.guidelinesUrl].map(safeUrl).filter(Boolean), known = new Set(general.map(page));
	const recorded = [links.applyUrl, scheme.applicationLink].map(safeUrl).filter(Boolean);
	const describe = (url, kind) => ({ url, kind, host: host(url), official: isOfficialHost(url) });
	const usable = url => { const { pathname } = new URL(url); return !STAFF_PAGE.test(pathname) && !/\.pdf$/i.test(pathname) && !isGone(url); };
	const own = recorded.find(url => !known.has(page(url)) && usable(url));
	if (own) return describe(own, 'apply');
	const fallback = recorded.find(usable) ?? general.find(usable) ?? general.find(url => !isGone(url));
	if (fallback) return describe(fallback, 'portal');
	const front = [...recorded, ...general].map(url => `${new URL(url).origin}/`).find(url => !isGone(url));
	return front ? { ...describe(front, 'portal'), moved: true } : null;
}

/** Where the recorded facts were read, and when. */
export function verificationSource(scheme) {
	const links = scheme.officialLinks ?? {};
	const urls = [links.guidelinesUrl, links.detailUrl, scheme.sourceUrl, links.listingUrl, ...(scheme.fieldEvidence ?? []).map(item => item.url)].map(safeUrl).filter(Boolean);
	const url = urls.find(url => !isGone(url)) ?? urls[0] ?? null;
	return { url, host: url ? host(url) : null, official: url ? isOfficialHost(url) : false, checkedAt: scheme.freshness?.lastVerifiedAt ? new Date(scheme.freshness.lastVerifiedAt).toISOString() : null };
}
