import { formatPolicyValue, policyDate, policyFieldLabel } from "./policyDiff.js";
import { cleanOfficialUrl } from "./formatEvidence.js";

export const ISSUE_CODE_LABELS = {
	rule_tree_requires_review: "Policy tree conflict",
	guideline_layout_review: "Guideline PDF needs layout review",
	gazette_review_required: "Gazette OCR / table review needed",
	gazette_partial_extraction: "Partial PDF extraction",
	page_structure_changed: "Source page layout changed",
	too_few_schemes: "Too few schemes extracted",
	academic_year_not_stated: "Academic year missing on portal",
	scheme_details_missing: "Portal detail section missing",
	duplicate_key_conflict: "Duplicate entry conflict",
	eligibility_manual_review: "Manual eligibility verification needed",
	close_before_open: "Closing date precedes opening date",
	date_outside_academic_year: "Date outside academic year window",
	rule_not_cited: "Eligibility rule missing source quote",
	cycle_not_cited: "Application cycle missing citation",
	cycle_without_academic_year: "Application cycle missing academic year",
	missing_title: "Scholarship title missing",
	title_not_cited: "Scholarship title missing citation",
	missing_organization: "Administering body missing",
	missing_source_url: "Official source URL missing",
	deadline_shortened: "Application deadline moved earlier",
	official_date_conflict: "Official portals disagree on dates",
	field_not_reconfirmed: "Field omitted in latest document",
	disappeared_from_source: "Scheme disappeared from source listing",
	shared_guideline_document: "Shared guideline PDF",
	guideline_fetch_failed: "Guideline PDF fetch unavailable",
};

export const BLOCKING_PATH_LABELS = {
	page_extraction: "Blocked at source / page extraction",
	new_scholarship_blocked: "New scheme quarantined (needs review)",
	existing_rejected_before_merge: "Update blocked before touching published scheme",
	merge_conflict: "Blocked during policy merge (needs review)",
	warning_applied: "Published update flagged for review",
	warning_retained: "Trusted value retained; warning logged",
	disappeared: "Missing from recent portal crawls",
};

export const ISSUE_STATUS_LABELS = {
	open: "Open",
	acknowledged: "Under review",
	approved: "Approved",
	rejected: "Rejected",
	resolved: "Auto-resolved",
};

export const PUBLICATION_STATE_LABELS = {
	published: "Published",
	needs_review: "Needs review",
	retired: "Retired",
};

export function formatIssueCode(code) {
	return ISSUE_CODE_LABELS[code] || String(code || "issue").replace(/_/g, " ");
}

export function formatPublicationBadge(issueScope, publicationState) {
	if (issueScope === "page" || !publicationState) {
		return { label: "Not linked to a scheme", tone: "neutral" };
	}
	if (publicationState === "published") return { label: "Published", tone: "published" };
	if (publicationState === "needs_review") return { label: "Needs review", tone: "warning" };
	return { label: PUBLICATION_STATE_LABELS[publicationState] || publicationState, tone: "neutral" };
}

export function formatIssueStatusBadge(issue) {
	if (issue?.status === "approved" && issue?.review?.publicationPending) {
		return { label: "Publication pending", tone: "warning" };
	}
	if (issue?.status === "approved") {
		return { label: "Approved & published", tone: "approved" };
	}
	return {
		label: ISSUE_STATUS_LABELS[issue?.status] || issue?.status || "Unknown",
		tone: issue?.status === "open" ? "neutral" : issue?.status || "neutral",
	};
}

export function isEligibilityDelta(delta) {
	const field = delta?.field || "";
	return delta?.scope === "eligibility"
		|| field.startsWith("eligibility.")
		|| ["rules", "ruleTree", "level", "state"].includes(field);
}

export function formatComparisonValue(field, value) {
	if (value == null || value === "") return "Not recorded";
	if (field === "eligibility.familyIncome") {
		if (typeof value === "object" && value.max != null) {
			const op = value.operator === "LT" ? "Below" : "Up to";
			return `${op} ₹${Number(value.max).toLocaleString("en-IN")} / year`;
		}
	}
	if (field === "rules" && Array.isArray(value)) {
		if (!value.length) return "None recorded";
		return value.map((r) => `${policyFieldLabel(r.field)}: ${formatPolicyValue(r, r.field)}`).join("\n");
	}
	return formatPolicyValue(value, field);
}

export function buildComparisonRows(comparison = {}) {
	const raw = Array.isArray(comparison.deltas) ? comparison.deltas : [];
	return raw.map((delta, index) => {
		const eligibility = isEligibilityDelta(delta);
		const label = delta.academicYear
			? `${policyFieldLabel(delta.field)} (AY ${delta.academicYear}${delta.applicationType ? ` · ${delta.applicationType}` : ""})`
			: policyFieldLabel(delta.field);
		return {
			key: `${delta.field}-${index}`,
			field: delta.field,
			label,
			eligibility,
			scope: delta.scope || (eligibility ? "eligibility" : "record"),
			oldDisplay: formatComparisonValue(delta.field, delta.oldValue),
			newDisplay: formatComparisonValue(delta.field, delta.newValue),
			rawOld: delta.oldValue,
			rawNew: delta.newValue,
		};
	}).sort((a, b) => Number(b.eligibility) - Number(a.eligibility));
}

export function safeExternalUrl(raw) {
	return cleanOfficialUrl(raw);
}

export function formatTimestamp(value) {
	if (!value) return "—";
	const d = new Date(value);
	if (Number.isNaN(d.getTime())) return "—";
	return d.toLocaleString("en-IN", {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		timeZone: "Asia/Kolkata",
	});
}

export function buildCorrectionPayload(form, hasExistingRuleTree) {
	const corrections = {};
	if (form.title.trim()) corrections.title = form.title.trim();
	if (form.organization.trim()) corrections.organization = form.organization.trim();
	if (form.level) corrections.level = form.level;
	if (form.state.trim()) corrections.state = form.state.trim();
	if (form.applicationLink.trim()) corrections.applicationLink = form.applicationLink.trim();
	if (form.guidelinesUrl.trim()) corrections.officialLinks = { guidelinesUrl: form.guidelinesUrl.trim() };

	if (form.amountValue !== "" && Number.isFinite(Number(form.amountValue))) {
		corrections.amount = {
			value: Number(form.amountValue),
			currency: "INR",
			period: form.amountPeriod || "yearly",
		};
	}

	if (form.useRuleTreeEditor) {
		if (form.ruleTreeJson.trim() === "" || form.ruleTreeJson.trim() === "null") {
			corrections.ruleTree = null;
		} else {
			corrections.ruleTree = JSON.parse(form.ruleTreeJson);
		}
	} else if (!hasExistingRuleTree) {
		const eligibility = {};
		if (form.incomeMax !== "" && Number.isFinite(Number(form.incomeMax))) {
			eligibility.familyIncome = {
				max: Number(form.incomeMax),
				operator: form.incomeOperator || "LTE",
			};
		}
		if (form.minCGPA !== "" && Number.isFinite(Number(form.minCGPA))) {
			eligibility.minCGPA = Number(form.minCGPA);
		}
		if (form.gender) eligibility.gender = form.gender;
		if (form.casteCategories.trim()) {
			eligibility.casteCategories = form.casteCategories.split(",").map((s) => s.trim()).filter(Boolean);
		}
		if (form.disabilityRequired) eligibility.disabilityRequired = true;
		if (Object.keys(eligibility).length) corrections.eligibility = eligibility;
	}

	if (form.academicYear.trim() && (form.opensAt || form.closesAt)) {
		corrections.currentCycle = {
			academicYear: form.academicYear.trim(),
			applicationType: form.applicationType || "general",
			opensAt: form.opensAt ? `${form.opensAt}T00:00:00.000Z` : null,
			closesAt: form.closesAt ? `${form.closesAt}T23:59:59.000Z` : null,
		};
	}

	const validBindings = form.evidenceBindings
		.filter((b) => b.snapshotId && b.quote.trim() && b.field.trim())
		.map((b) => ({
			field: b.field.trim(),
			...(b.ruleId.trim() ? { ruleId: b.ruleId.trim() } : {}),
			snapshotId: b.snapshotId,
			quote: b.quote.trim(),
		}));
	if (validBindings.length) corrections.evidenceBindings = validBindings;

	return corrections;
}

export { policyDate };
