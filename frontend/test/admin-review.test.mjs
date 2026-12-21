import test from "node:test";
import assert from "node:assert/strict";
import {
	buildComparisonRows,
	buildCorrectionPayload,
	buildDetailedComparison,
	buildJsonDiffLines,
	canonicalEqual,
	computeStructuredDiff,
	formatIssueCode,
	formatIssueStatusBadge,
	formatPublicationBadge,
	formatTimestamp,
	isEligibilityDelta,
	safeExternalUrl,
} from "../src/utils/adminReviewPresentation.js";

test("formatPublicationBadge never implies page-level extraction failures are needs_review scholarships", () => {
	assert.deepEqual(formatPublicationBadge("page", null), { label: "Not linked to a scheme", tone: "neutral" });
	assert.deepEqual(formatPublicationBadge("page", "needs_review"), { label: "Not linked to a scheme", tone: "neutral" });
	assert.deepEqual(formatPublicationBadge("scholarship", "published"), { label: "Published", tone: "published" });
	assert.deepEqual(formatPublicationBadge("scholarship", "needs_review"), { label: "Needs review", tone: "warning" });
});

test("buildComparisonRows prioritizes eligibility deltas and renders readable income comparisons", () => {
	const rows = buildComparisonRows({
		deltas: [
			{ field: "applicationLink", oldValue: "https://old.gov.in", newValue: "https://new.gov.in" },
			{ field: "eligibility.familyIncome", oldValue: { max: 200000, operator: "LTE" }, newValue: { max: 300000, operator: "LTE" } },
		],
	});
	assert.equal(rows[0].field, "eligibility.familyIncome");
	assert.equal(rows[0].eligibility, true);
	assert.equal(rows[0].oldDisplay, "Up to ₹2,00,000 / year");
	assert.equal(rows[0].newDisplay, "Up to ₹3,00,000 / year");
	assert.equal(isEligibilityDelta(rows[1]), false);
});

test("buildCorrectionPayload formats scalar eligibility updates and evidence bindings cleanly", () => {
	const payload = buildCorrectionPayload({
		title: "Merit Scholarship",
		organization: "Ministry of Education",
		level: "UG",
		state: "All India",
		applicationLink: "https://scholarships.gov.in/apply",
		guidelinesUrl: "https://scholarships.gov.in/guide.pdf",
		amountValue: "25000",
		amountPeriod: "yearly",
		incomeMax: "300000",
		incomeOperator: "LTE",
		minCGPA: "",
		gender: "",
		casteCategories: "SC, OBC",
		disabilityRequired: false,
		useRuleTreeEditor: false,
		ruleTreeJson: "",
		academicYear: "2026-27",
		applicationType: "general",
		opensAt: "2026-06-01",
		closesAt: "2026-10-31",
		evidenceBindings: [
			{ field: "familyIncome", ruleId: "scheme#income", snapshotId: "507f1f77bcf86cd799439011", quote: "Income must not exceed Rs 300000." },
		],
	}, false);

	assert.equal(payload.eligibility.familyIncome.max, 300000);
	assert.deepEqual(payload.eligibility.casteCategories, ["SC", "OBC"]);
	assert.equal(payload.amount.value, 25000);
	assert.equal(payload.currentCycle.academicYear, "2026-27");
	assert.equal(payload.evidenceBindings.length, 1);
	assert.equal(safeExternalUrl("javascript:alert(1)"), null);
	assert.ok(formatIssueCode("rule_tree_requires_review").length > 5);
	assert.notEqual(formatTimestamp("2026-10-01T10:00:00.000Z"), "—");
	assert.deepEqual(formatIssueStatusBadge({ status: "approved", review: { publicationPending: true } }), {
		label: "Publication pending",
		tone: "warning",
	});
	assert.deepEqual(formatIssueStatusBadge({ status: "approved", review: { publicationPending: false } }), {
		label: "Approved & published",
		tone: "approved",
	});
	assert.deepEqual(formatIssueStatusBadge({ status: "open" }), { label: "Open", tone: "neutral" });
});

test("computeStructuredDiff detects nested additions, removals, modifications, and ignores reordered keys or empty semantics", () => {
	const baseline = {
		title: "Merit Scheme",
		dataHash: "abc123",
		updatedAt: "2026-10-01T00:00:00.000Z",
		stale: false,
		amount: { currency: "INR", value: 20000, period: "yearly" },
		eligibility: {
			familyIncome: { operator: "LTE", max: 200000 },
			casteCategories: ["SC", "OBC"],
			minCGPA: 7.5,
		},
		optionalNotes: null,
		emptyObj: {},
		emptyArr: [],
	};
	const proposed = {
		// Reordered keys + semantically identical empties must NOT show up as changes
		emptyArr: null,
		emptyObj: undefined,
		optionalNotes: "",
		title: "Merit Scheme",
		dataHash: "abc123",
		updatedAt: "2026-10-05T00:00:00.000Z",
		stale: true,
		amount: { period: "yearly", value: 25000, currency: "INR" },
		eligibility: {
			casteCategories: ["SC", "ST", "OBC"],
			familyIncome: { max: 300000, operator: "LTE" },
			disabilityRequired: true,
		},
	};

	assert.equal(canonicalEqual({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
	const { policyDeltas, metadataDeltas, summary } = computeStructuredDiff(baseline, proposed);
	const byField = Object.fromEntries(policyDeltas.map((d) => [d.field, d]));

	assert.equal(byField["amount.value"].changeType, "modified");
	assert.equal(byField["eligibility.familyIncome.max"].changeType, "modified");
	assert.equal(byField["eligibility.casteCategories"].changeType, "modified");
	assert.equal(byField["eligibility.disabilityRequired"].changeType, "added");
	assert.equal(byField["eligibility.minCGPA"].changeType, "removed");
	assert.equal(byField.optionalNotes, undefined);
	assert.equal(byField.emptyObj, undefined);
	assert.equal(byField.emptyArr, undefined);
	assert.equal(summary.added, 1);
	assert.equal(summary.removed, 1);
	assert.equal(summary.modified, 3);
	assert.equal(metadataDeltas.some((d) => d.field === "updatedAt"), true);
	assert.equal(metadataDeltas.some((d) => d.field === "stale"), true);
});

test("buildDetailedComparison handles metadata-only, identical, missing records, and authoritative backend deltas", () => {
	// Metadata-only change with matching dataHash
	const metaOnly = buildDetailedComparison({
		deltas: [],
		baseline: { title: "Scheme A", dataHash: "same-hash", stale: false, updatedAt: "2026-10-01T00:00:00.000Z" },
		proposed: { title: "Scheme A", dataHash: "same-hash", stale: true, updatedAt: "2026-10-02T00:00:00.000Z" },
	});
	assert.equal(metaOnly.source, "computed");
	assert.equal(metaOnly.metadataOnly, true);
	assert.equal(metaOnly.dataHashMatch, true);
	assert.equal(metaOnly.policyRows.length, 0);
	assert.equal(metaOnly.metadataRows.length, 2);

	// Identical records
	const same = buildDetailedComparison({
		baseline: { title: "Scheme A", amount: { value: 10000 } },
		proposed: { amount: { value: 10000 }, title: "Scheme A" },
	});
	assert.equal(same.identical, true);
	assert.equal(same.metadataOnly, false);

	// Source-level issue without comparison records
	const none = buildDetailedComparison({});
	assert.equal(none.source, "none");
	assert.equal(none.hasRecords, false);

	// Backend deltas remain authoritative when present
	const backend = buildDetailedComparison({
		deltas: [{ field: "amount", oldValue: { value: 10000 }, newValue: { value: 15000 } }],
		baseline: { title: "Old Title", amount: { value: 10000 } },
		proposed: { title: "New Title", amount: { value: 15000 } },
	});
	assert.equal(backend.source, "backend");
	assert.equal(backend.policyRows.length, 1);
	assert.equal(backend.policyRows[0].field, "amount");
});

test("buildJsonDiffLines ignores property reordering", () => {
	const lines = buildJsonDiffLines({ b: 2, a: 1 }, { a: 1, b: 2 });
	assert.equal(lines.some((l) => l.type !== "same"), false);

	const changed = buildJsonDiffLines({ a: 1, b: 2 }, { a: 1, b: 3 });
	assert.equal(changed.some((l) => l.type === "removed" && l.text.includes("2")), true);
	assert.equal(changed.some((l) => l.type === "added" && l.text.includes("3")), true);
});
