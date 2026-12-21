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

export const SYSTEM_METADATA_FIELDS = new Set([
	"updatedAt",
	"createdAt",
	"stale",
	"status",
	"statusReason",
	"statusComputedAt",
	"dataHash",
	"reviewVersion",
	"reviewLock",
	"eligibilityVersion",
	"freshness",
	"publication",
	"publicationState",
	"verified",
	"lastSeenAt",
	"firstSeenAt",
	"lastChangedAt",
	"lastVerifiedAt",
	"lastSuccessfulCrawlAt",
	"missingRunCount",
	"missingSince",
	"legacy",
	"legacySnapshot",
	"adoptedFromLegacy",
	"id",
	"_id",
	"__v",
	"fieldEvidence",
	"provenanceQuotes",
	"sourceSnapshotUrl",
	"latestChangeSummary",
	"hasChanges",
]);

export function isSystemMetadataField(path = "") {
	const clean = String(path || "").trim();
	if (!clean) return false;
	const root = clean.split(".")[0].replace(/\[\d+\]$/, "");
	if (SYSTEM_METADATA_FIELDS.has(root)) return true;
	const leaf = clean.split(".").pop();
	return ["updatedAt", "createdAt", "dataHash", "lastSeenAt", "firstSeenAt", "lastVerifiedAt", "lastSuccessfulCrawlAt"].includes(leaf);
}

export function isSemanticallyEmpty(value) {
	if (value === undefined || value === null || value === "") return true;
	if (Array.isArray(value)) return value.length === 0;
	if (typeof value === "object" && !(value instanceof Date)) {
		return Object.keys(value).length === 0;
	}
	return false;
}

function normalizeComparable(value) {
	if (value instanceof Date) return value.toISOString();
	if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value)) {
		const d = new Date(value);
		if (!Number.isNaN(d.getTime())) return d.toISOString();
	}
	if (Array.isArray(value)) return value.map(normalizeComparable);
	if (value && typeof value === "object") {
		const out = {};
		for (const k of Object.keys(value).sort()) {
			const v = value[k];
			if (v !== undefined) out[k] = normalizeComparable(v);
		}
		return out;
	}
	return value;
}

export function canonicalEqual(a, b) {
	if (isSemanticallyEmpty(a) && isSemanticallyEmpty(b)) return true;
	if (a === b) return true;
	if (isSemanticallyEmpty(a) || isSemanticallyEmpty(b)) return false;
	return JSON.stringify(normalizeComparable(a)) === JSON.stringify(normalizeComparable(b));
}

export function classifyChangeType(oldValue, newValue) {
	const oldEmpty = isSemanticallyEmpty(oldValue);
	const newEmpty = isSemanticallyEmpty(newValue);
	if (oldEmpty && !newEmpty) return "added";
	if (!oldEmpty && newEmpty) return "removed";
	return "modified";
}

function formatRow(delta, index) {
	const field = delta.field || "";
	const eligibility = isEligibilityDelta(delta);
	const label = delta.academicYear
		? `${policyFieldLabel(field)} (AY ${delta.academicYear}${delta.applicationType ? ` · ${delta.applicationType}` : ""})`
		: policyFieldLabel(field);
	const changeType = delta.changeType || classifyChangeType(delta.oldValue, delta.newValue);
	return {
		key: `${field}-${index}`,
		field,
		label,
		eligibility,
		changeType,
		isMetadata: isSystemMetadataField(field),
		scope: delta.scope || (eligibility ? "eligibility" : "record"),
		oldDisplay: formatComparisonValue(field, delta.oldValue),
		newDisplay: formatComparisonValue(field, delta.newValue),
		rawOld: delta.oldValue,
		rawNew: delta.newValue,
	};
}

export function buildComparisonRows(comparison = {}) {
	const raw = Array.isArray(comparison.deltas) ? comparison.deltas : [];
	return raw
		.map((delta, index) => formatRow(delta, index))
		.sort((a, b) => Number(b.eligibility) - Number(a.eligibility));
}

function isPlainObject(value) {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date);
}

function collectRecursiveDeltas(oldObj, newObj, prefix = "", out = []) {
	if (canonicalEqual(oldObj, newObj)) return out;
	if (isPlainObject(oldObj) && isPlainObject(newObj)) {
		const keys = [...new Set([...Object.keys(oldObj), ...Object.keys(newObj)])].sort();
		for (const key of keys) {
			const path = prefix ? `${prefix}.${key}` : key;
			const oldVal = oldObj[key];
			const newVal = newObj[key];
			if (canonicalEqual(oldVal, newVal)) continue;
			if (isPlainObject(oldVal) && isPlainObject(newVal)) {
				collectRecursiveDeltas(oldVal, newVal, path, out);
			} else {
				out.push({
					field: path,
					oldValue: oldVal ?? null,
					newValue: newVal ?? null,
					changeType: classifyChangeType(oldVal, newVal),
				});
			}
		}
		return out;
	}
	if (prefix) {
		out.push({
			field: prefix,
			oldValue: oldObj ?? null,
			newValue: newObj ?? null,
			changeType: classifyChangeType(oldObj, newObj),
		});
	}
	return out;
}

export function computeStructuredDiff(baseline, proposed) {
	const allRaw = collectRecursiveDeltas(baseline || {}, proposed || {}, "", []);
	const formatted = allRaw.map((d, i) => formatRow(d, i));
	const policyDeltas = formatted
		.filter((r) => !r.isMetadata)
		.sort((a, b) => Number(b.eligibility) - Number(a.eligibility));
	const metadataDeltas = formatted.filter((r) => r.isMetadata);
	const summary = { added: 0, removed: 0, modified: 0, total: policyDeltas.length, metadataTotal: metadataDeltas.length };
	for (const r of policyDeltas) {
		summary[r.changeType] = (summary[r.changeType] || 0) + 1;
	}
	return { policyDeltas, metadataDeltas, summary };
}

export function buildDetailedComparison(comparison = {}) {
	const hasBackendDeltas = Array.isArray(comparison?.deltas) && comparison.deltas.length > 0;
	const hasBaseline = Boolean(comparison?.baseline && typeof comparison.baseline === "object");
	const hasProposed = Boolean(comparison?.proposed && typeof comparison.proposed === "object");
	const hasRecords = hasBaseline || hasProposed;
	const dataHashMatch = hasBaseline && hasProposed
		&& Boolean(comparison.baseline.dataHash)
		&& comparison.baseline.dataHash === comparison.proposed.dataHash;

	let source = "none";
	let policyRows = [];
	let metadataRows = [];

	if (hasBackendDeltas) {
		source = "backend";
		const rows = buildComparisonRows(comparison);
		policyRows = rows.filter((r) => !r.isMetadata);
		metadataRows = rows.filter((r) => r.isMetadata);
	} else if (hasBaseline && hasProposed) {
		source = "computed";
		const computed = computeStructuredDiff(comparison.baseline, comparison.proposed);
		policyRows = computed.policyDeltas;
		metadataRows = computed.metadataDeltas;
	}

	const summary = {
		added: 0,
		removed: 0,
		modified: 0,
		total: policyRows.length,
		metadataTotal: metadataRows.length,
	};
	for (const r of policyRows) {
		summary[r.changeType] = (summary[r.changeType] || 0) + 1;
	}

	return {
		source,
		policyRows,
		metadataRows,
		summary,
		hasRecords,
		dataHashMatch,
		metadataOnly: source !== "none" && policyRows.length === 0 && metadataRows.length > 0,
		identical: source !== "none" && policyRows.length === 0 && metadataRows.length === 0,
	};
}

export function buildJsonDiffLines(baseline, proposed, maxLines = 400) {
	const aText = JSON.stringify(normalizeComparable(baseline ?? null), null, 2) || "";
	const bText = JSON.stringify(normalizeComparable(proposed ?? null), null, 2) || "";
	const a = aText.split("\n");
	const b = bText.split("\n");
	if (a.length > maxLines || b.length > maxLines) {
		return [
			...a.map((text, idx) => ({ type: "removed", text, lineOld: idx + 1, lineNew: null })),
			...b.map((text, idx) => ({ type: "added", text, lineOld: null, lineNew: idx + 1 })),
		];
	}
	const n = a.length;
	const m = b.length;
	const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
		}
	}
	const lines = [];
	let i = 0;
	let j = 0;
	while (i < n && j < m) {
		if (a[i] === b[j]) {
			lines.push({ type: "same", text: a[i], lineOld: i + 1, lineNew: j + 1 });
			i += 1;
			j += 1;
		} else if (dp[i + 1][j] >= dp[i][j + 1]) {
			lines.push({ type: "removed", text: a[i], lineOld: i + 1, lineNew: null });
			i += 1;
		} else {
			lines.push({ type: "added", text: b[j], lineOld: null, lineNew: j + 1 });
			j += 1;
		}
	}
	while (i < n) {
		lines.push({ type: "removed", text: a[i], lineOld: i + 1, lineNew: null });
		i += 1;
	}
	while (j < m) {
		lines.push({ type: "added", text: b[j], lineOld: null, lineNew: j + 1 });
		j += 1;
	}
	return lines;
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
