import { cleanOfficialUrl } from "./formatEvidence.js";
import { formatFieldLabel } from "./formatEvidence.js";

const usable = link => { const url = cleanOfficialUrl(link?.url); return url ? { ...link, url } : null; };

/**
 * How a scholarship is shown to a student: its English name, where it was read and the right link.
 * Older responses have no `listing`, so every value falls back to the stored record.
 */
export function listingOf(scholarship) {
	const s = scholarship || {}, listing = s.listing || {};
	const fallback = usable({ url: s.applicationLink }) || usable({ url: s.sourceUrl });
	const family = listing.family?.versions?.length > 1 ? listing.family : null;
	const id = s._id || s.id;
	return {
		title: listing.title || s.title,
		cardTitle: family?.title || listing.title || s.title,
		officialTitle: listing.translated && s.title !== listing.title ? s.title : null,
		translated: listing.translated || null,
		provider: listing.provider || s.organization,
		summary: s.listing ? listing.summary : s.summary || s.description,
		action: usable(listing.action) || (fallback && !s.listing ? { url: fallback.url, kind: s.applicationLink ? "apply" : "portal", label: s.applicationLink ? "Apply on official site" : "Visit official site", find: null, site: null } : null),
		source: usable(listing.source),
		alsoListed: (listing.alsoListed || []).map(usable).filter(Boolean),
		conditions: (listing.conditions || []).filter(item => item.label),
		confirm: (listing.confirm || []).filter(item => item.label && !/^(?:full eligibility conditions|additional course, merit)/i.test(item.label)),
		coverage: listing.coverage || null,
		removed: listing.removed || [],
		levels: listing.levels || null,
		family: family && { ...family, versions: family.versions.map(version => ({ ...version, current: version.id === id })) },
	};
}

/** Whether the daily check found that this page no longer exists. */
export function wasRemoved(url, removed) {
	return Boolean(url) && removed?.includes(String(url).split("#")[0]) === true;
}

const SPLIT_BY = { level: "level", category: "category", course: "course", department: "department" };
/** "6 versions, one per department" */
export function versionsNote(family) {
	const by = SPLIT_BY[family?.by?.split("+")[0]];
	return family ? `${family.versions.length} versions${by ? `, one for each ${by}` : ""}` : null;
}

export function checkedOn(value) {
	const date = value ? new Date(value) : null;
	return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : null;
}

const NAMES = { circumstance: "Special condition", studies_outside_state: "Where you study", institution: "College", manual_review: "Other" };
export const conditionName = item => NAMES[item.name] || formatFieldLabel(item.name);
