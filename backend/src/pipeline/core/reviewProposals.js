import crypto from "crypto";
import { ruleTreeSchema } from "../../engine/ruleSchema.js";
import { cycleDataHash, diffCycle, mergeRecordFields, recordDataHash } from "./changes.js";
import { selectCurrentCycle } from "./assemble.js";

export const STRUCTURAL_EXTRACTION_BLOCKERS = new Set([
	"page_structure_changed",
	"too_few_schemes",
	"academic_year_not_stated",
	"missing_title",
	"title_not_cited",
	"duplicate_key_conflict",
	"guideline_layout_review",
	"gazette_review_required",
	"gazette_partial_extraction",
	"scheme_details_missing",
]);

export const CORRECTION_REQUIRED_CODES = new Set([
	"eligibility_manual_review",
	"close_before_open",
	"date_outside_academic_year",
	"rule_not_cited",
	"cycle_not_cited",
	"cycle_without_academic_year",
	"missing_organization",
	"missing_source_url",
	"rule_tree_requires_review",
]);

const clone = (value) => (value == null ? value : JSON.parse(JSON.stringify(value)));

export function collectSnapshotIds(record) {
	if (!record || typeof record !== "object") return [];
	const ids = new Set();
	const add = (id) => {
		if (id != null && String(id).trim()) ids.add(String(id));
	};
	for (const ev of record.fieldEvidence || []) add(ev?.snapshotId);
	for (const q of record.provenanceQuotes || []) add(q?.snapshotId);
	for (const doc of record.requiredDocuments || []) add(doc?.evidence?.snapshotId);
	for (const rule of record.rules || []) add(rule?.evidenceSnapshotId);
	for (const ev of record.currentCycle?.evidence || []) add(ev?.snapshotId);
	for (const cycle of record.cycles || []) {
		for (const ev of cycle?.evidence || []) add(ev?.snapshotId);
	}
	return [...ids];
}

export function summarizeScholarshipState(record) {
	if (!record) return null;
	const safeCycle = record.currentCycle || (record.cycles?.length ? selectCurrentCycle(record.cycles) : null);
	return clone({
		id: record.id ? String(record.id) : record._id ? String(record._id) : null,
		schemeKey: record.schemeKey ?? null,
		title: record.title ?? null,
		officialTitle: record.officialTitle ?? null,
		organization: record.organization ?? null,
		sourceUrl: record.sourceUrl ?? null,
		sourceSite: record.sourceSite ?? null,
		sourceType: record.sourceType ?? null,
		primarySourceId: record.primarySourceId ?? null,
		authorityTier: record.authorityTier ?? null,
		applicationLink: record.applicationLink ?? null,
		officialLinks: record.officialLinks || {},
		category: record.category ?? null,
		level: record.level ?? null,
		tags: record.tags || [],
		state: record.state ?? null,
		description: record.description ?? null,
		summary: record.summary ?? null,
		amount: record.amount ?? null,
		eligibility: record.eligibility || {},
		eligibilityVersion: record.eligibilityVersion ? String(record.eligibilityVersion) : null,
		ruleTree: record.ruleTree ?? null,
		rules: record.rules || [],
		provenanceQuotes: record.provenanceQuotes || [],
		requiredDocuments: record.requiredDocuments || [],
		fieldEvidence: record.fieldEvidence || [],
		cycles: record.cycles || [],
		currentCycle: safeCycle,
		dataQuality: record.dataQuality || null,
		dataHash: record.dataHash ?? null,
		publicationState: record.publication?.state ?? null,
		status: record.status ?? null,
		stale: Boolean(record.stale),
		updatedAt: record.updatedAt ?? null,
	});
}

function stableHash(value) {
	const normalize = (v) => {
		if (v instanceof Date) return v.toISOString();
		if (Array.isArray(v)) return v.map(normalize);
		if (v && typeof v === "object") {
			return Object.fromEntries(Object.keys(v).sort().map((k) => [k, normalize(v[k])]));
		}
		return v ?? null;
	};
	return crypto.createHash("sha256").update(JSON.stringify(normalize(value))).digest("hex");
}

function newRecordInitialDeltas(record) {
	const deltas = [];
	const push = (field, value) => {
		if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) return;
		deltas.push({ field, oldValue: null, newValue: clone(value), scope: field.startsWith("eligibility") || field === "rules" || field === "ruleTree" ? "eligibility" : "record" });
	};
	push("title", record.title);
	push("organization", record.organization);
	push("amount", record.amount);
	push("level", record.level);
	push("state", record.state);
	push("eligibility.familyIncome", record.eligibility?.familyIncome);
	push("eligibility.gender", record.eligibility?.gender);
	push("eligibility.casteCategories", record.eligibility?.casteCategories);
	push("eligibility.minCGPA", record.eligibility?.minCGPA);
	push("rules", record.rules);
	push("ruleTree", record.ruleTree);
	push("closesAt", record.currentCycle?.closesAt);
	return deltas;
}

export function buildCycleDeltas(existingCycles = [], incomingCycles = []) {
	const deltas = [];
	for (const inc of incomingCycles || []) {
		const prev = (existingCycles || []).find(
			(c) => c.academicYear === inc.academicYear && c.applicationType === inc.applicationType,
		);
		if (!prev) {
			if (inc.opensAt || inc.closesAt) {
				deltas.push({
					field: "opensAt",
					oldValue: null,
					newValue: inc.opensAt || null,
					scope: "cycle",
					academicYear: inc.academicYear,
					applicationType: inc.applicationType,
					humanReadable: `New cycle AY ${inc.academicYear} (${inc.applicationType})`,
				});
				deltas.push({
					field: "closesAt",
					oldValue: null,
					newValue: inc.closesAt || null,
					scope: "cycle",
					academicYear: inc.academicYear,
					applicationType: inc.applicationType,
					humanReadable: `New cycle deadline AY ${inc.academicYear}`,
				});
			}
			continue;
		}
		const { deltas: cDeltas } = diffCycle(prev, inc);
		for (const d of cDeltas) {
			deltas.push({
				...d,
				scope: "cycle",
				academicYear: inc.academicYear,
				applicationType: inc.applicationType,
			});
		}
	}
	return deltas;
}

export function buildIssueProposal({
	existing = null,
	existingCycles = [],
	incoming,
	mergedRecord = null,
	recordDeltas = [],
	cycleDeltas = [],
	blockingPath = null,
	reconfirmedFields = new Set(),
}) {
	const baseline = summarizeScholarshipState(existing);
	let effectiveProposed = mergedRecord ? clone(mergedRecord) : null;
	let deltas = clone(recordDeltas);

	if (!effectiveProposed && incoming) {
		if (existing && !existing.adoptedFromLegacy) {
			const simulated = mergeRecordFields(existing, incoming, { reconfirmedFields });
			effectiveProposed = simulated.merged;
			deltas = simulated.deltas;
		} else {
			effectiveProposed = clone(incoming);
			deltas = newRecordInitialDeltas(incoming);
		}
	}

	if (effectiveProposed) {
		if (!effectiveProposed.currentCycle && incoming?.cycles?.length) {
			effectiveProposed.currentCycle = selectCurrentCycle(incoming.cycles);
		}
		if (effectiveProposed.ruleTree != null) {
			ruleTreeSchema.safeParse(effectiveProposed.ruleTree);
		}
		try {
			effectiveProposed.dataHash = recordDataHash(effectiveProposed);
		} catch {
			// Invalid rule trees may be caught during blocking validation; hash fallback below stays deterministic.
		}
	}

	const allCycleDeltas = cycleDeltas.length
		? clone(cycleDeltas)
		: buildCycleDeltas(existingCycles, incoming?.cycles || []);

	const combinedDeltas = [
		...(deltas || []).map((d) => ({
			...d,
			scope: d.field.startsWith("eligibility") || ["rules", "ruleTree", "level", "state"].includes(d.field)
				? "eligibility"
				: "record",
		})),
		...allCycleDeltas,
	];

	const proposedSummary = summarizeScholarshipState(effectiveProposed || incoming);
	if (proposedSummary && !proposedSummary.cycles?.length && incoming?.cycles?.length) {
		proposedSummary.cycles = clone(incoming.cycles);
	}
	const snapshotIds = [...new Set([
		...collectSnapshotIds(baseline),
		...collectSnapshotIds(proposedSummary),
		...collectSnapshotIds(incoming),
	])];

	const proposalHash = stableHash({
		schemeKey: proposedSummary?.schemeKey ?? baseline?.schemeKey ?? null,
		baselineDataHash: baseline?.dataHash ?? null,
		proposedDataHash: proposedSummary?.dataHash ?? null,
		proposedCyclesHash: (proposedSummary?.cycles || []).map((c) => cycleDataHash(c)),
		deltas: combinedDeltas,
		blockingPath,
	});

	return {
		blockingPath,
		proposalHash,
		mergedDataHash: mergedRecord?.dataHash ?? null,
		baseline,
		proposed: proposedSummary,
		deltas: combinedDeltas,
		snapshotIds,
	};
}

export function classifyIssueApproval(issue, scholarship = null) {
	if (!issue?.schemeKey || issue.issueScope === "page") {
		return {
			approvalEligible: false,
			requiresCorrection: false,
			reason: "Source/page-level extraction failures must be resolved by fixing the source adapter or re-running ingestion.",
		};
	}
	if (STRUCTURAL_EXTRACTION_BLOCKERS.has(issue.code)) {
		return {
			approvalEligible: false,
			requiresCorrection: false,
			reason: `Issue "${issue.code}" reflects a structural or document extraction failure and cannot be bypassed via direct approval. Re-run clean ingestion after fixing the source or extractor.`,
		};
	}
	if (!scholarship && !issue.proposal?.proposed) {
		return {
			approvalEligible: false,
			requiresCorrection: false,
			reason: "No stored or newly extracted scholarship payload is attached to this issue.",
		};
	}
	const requiresCorrection = CORRECTION_REQUIRED_CODES.has(issue.code) || issue.blockingPath === "merge_conflict";
	return {
		approvalEligible: true,
		requiresCorrection,
		reason: requiresCorrection
			? "This issue requires reviewing or correcting fields with supporting official-source evidence before publishing."
			: null,
	};
}
