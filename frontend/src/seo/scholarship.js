import { conditionName, listingOf } from "../utils/listing.js";
import { formatFieldLabel, formatRuleRequirement } from "../utils/formatEvidence.js";
import { formatGrant } from "../utils/formatGrant.js";
import { deadlineInfo } from "../utils/scholarshipMeta.js";

/** Where a scholarship opens on Udaan. The readable name is used when there is one. */
export function scholarshipPath(scholarship) {
	const key = scholarship?.slug || scholarship?._id || scholarship?.id;
	return key ? `/scholarships/${encodeURIComponent(key)}` : "/scholarships";
}

const lower = (text) => text.charAt(0).toLowerCase() + text.slice(1);
/** The description a student reads. When the source gives none, the rules we read are used instead. */
export function aboutText(scholarship, listing = listingOf(scholarship)) {
	return (scholarship.listing ? listing.summary && (scholarship.description || listing.summary) : scholarship.description || scholarship.summary)
		|| (listing.conditions.length ? `We don’t have a full description yet. From what we read: ${listing.conditions.slice(0, 4).map((item) => lower(item.label)).join("; ")}.` : "We don’t have a description yet. Check the official website.");
}

/** Who can apply, as plain lines. A rule tree has its own view, so it is not flattened here. */
export function requirementLines(scholarship, listing = listingOf(scholarship)) {
	const rules = Array.isArray(scholarship.rules) ? scholarship.rules : [];
	if (rules.length) return rules.map((rule) => ({ name: formatFieldLabel(rule.field), text: formatRuleRequirement(rule) || "Check the official notice" }));
	return listing.conditions.map((item) => ({ name: conditionName(item), text: item.label, indicative: item.indicative }));
}

export function lastDate(scholarship) {
	const date = scholarship.deadline ? new Date(scholarship.deadline) : null;
	return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) : null;
}

const clip = (text, max) => {
	const clean = String(text || "").replace(/\s+/g, " ").trim();
	if (clean.length <= max) return clean;
	const cut = clean.slice(0, max - 1);
	return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max * 0.6)).replace(/[\s,;:.–-]+$/, "")}…`;
};

/** Title, description and structured data. Every value comes from the record: what we don't know is left out. */
export function scholarshipMeta(scholarship, { now = Date.now() } = {}) {
	const listing = listingOf(scholarship), grant = formatGrant(scholarship.amount), date = lastDate(scholarship);
	const closed = deadlineInfo(date ? scholarship.deadline : null, scholarship.status, now).tone === "closed";
	const facts = [
		listing.provider && `From ${listing.provider}.`,
		!grant.isUnpublished && !grant.isNarrative && `${grant.main}${grant.period ? ` ${grant.period.replace("/", "a ")}` : ""}.`,
		closed ? "Applications are closed for now." : date && `Last date: ${date}.`,
		requirementLines(scholarship, listing).length > 0 && "See who can apply, the papers you need and the official link.",
	].filter(Boolean).join(" ");
	const path = scholarshipPath(scholarship), title = clip(listing.title, 110);
	const value = scholarship.amount?.value;
	return {
		path,
		title: `${title} | Udaan`,
		description: clip(facts || aboutText(scholarship, listing), 170),
		noindex: Boolean(scholarship.withdrawn),
		type: "article",
		trail: [["Scholarships", "/scholarships"], [title, path]],
		about: {
			"@type": "MonetaryGrant",
			name: listing.title,
			...(listing.officialTitle ? { alternateName: listing.officialTitle } : {}),
			...(aboutText(scholarship, listing).startsWith("We don’t have") ? {} : { description: clip(aboutText(scholarship, listing), 400) }),
			...(listing.provider ? { funder: { "@type": "Organization", name: listing.provider } } : {}),
			...(Number.isFinite(value) && value > 0 && !(scholarship.amount.options?.length > 1) ? { amount: { "@type": "MonetaryAmount", currency: "INR", value } } : {}),
			...(listing.action?.url || listing.source?.url ? { sameAs: listing.action?.url || listing.source.url } : {}),
		},
	};
}
