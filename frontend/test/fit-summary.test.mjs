import test from "node:test";
import assert from "node:assert/strict";
import { fitHeading, missingDetails } from "../src/utils/fitSummary.js";

const line = (status, name = "level of study") => ({ status, name, label: name });

test("the heading never sounds surer than the conditions behind it", () => {
	assert.equal(fitHeading({ status: "potentially_eligible", checks: [line("met")] }), "Looks like a fit");
	assert.equal(fitHeading({ status: "potentially_eligible", checks: [line("met"), line("unlikely")] }), "Probably not for you");
	assert.equal(fitHeading({ status: "potentially_eligible", checks: [line("met"), line("unsure")] }), "You match 1 of 2 conditions we found");
	assert.equal(fitHeading({ status: "known_mismatch", checks: [line("unmet"), line("met")] }), "May not fit you");
	assert.equal(fitHeading({ status: "needs_verification", checks: [line("met"), line("ask"), line("unsure")] }), "You match 1 of 3 conditions we found");
	assert.equal(fitHeading({ status: "needs_verification", checks: [line("met")] }), "Matches what we could check");
	assert.equal(fitHeading({ status: "needs_verification", checks: [line("ask")] }), "What it asks for");
});

test("it asks only for details that could still change the answer", () => {
	assert.equal(missingDetails([line("ask", "gender"), line("ask", "disability"), line("ask", "course")]), "gender and disability status");
	assert.equal(missingDetails([line("unmet"), line("ask", "gender")]), null);
	assert.equal(missingDetails([line("unsure", null)]), null);
});
