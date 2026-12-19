import test from "node:test";
import assert from "node:assert/strict";
import {
	buildComparisonRows,
	buildCorrectionPayload,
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
