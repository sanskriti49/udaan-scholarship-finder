import test from "node:test";
import assert from "node:assert/strict";
import { deadlineFact, findingLists, plainRule, ruledOutReasons, sessionFact } from "../src/navigator/findingFacts.js";
import { activityLog } from "../src/navigator/investigationActivity.js";

const now = Date.parse("2026-12-24T06:00:00Z");
test("a last date is worded for a student and never invented", () => {
	assert.equal(deadlineFact({ status: "open" }, now).text, "Not announced");
	assert.deepEqual(deadlineFact({ status: "open", deadline: "2026-12-30T06:00:00Z" }, now), { text: "30 Dec 2026", note: "6 days left", tone: "soon" });
	assert.equal(deadlineFact({ status: "open", deadline: "2026-12-01T06:00:00Z" }, now).tone, "closed");
});

test("recorded rules read as plain sentences", () => {
	assert.equal(plainRule("Quota categories: SC"), "Only for SC students");
	assert.equal(plainRule("Annual family income ≤ ₹2,50,000"), "Family income up to ₹2,50,000 a year");
	assert.equal(plainRule("Something else"), "Something else");
});

const requirements = [{ id: "q0", field: "state", role: "applicant_domicile", value: "Karnataka", origin: "profile" }, { id: "c0", field: "stream", role: "funding", value: "engineering", origin: "question" }];
test("a profile detail no rule mentions is kept apart from things the student must check", () => {
	const conditions = requirements.map(({ id }) => ({ requirementId: id, status: "unknown", basis: "unresolved", evidence: [] }));
	const lists = findingLists({ region: "Karnataka", answer: { conditions } }, requirements);
	assert.equal(lists.check.length, 1); assert.equal(lists.check[0].key, "c0"); assert.deepEqual(lists.silent, ["Home state: Karnataka"]);
	assert.deepEqual(findingLists({ region: "All India", answer: { conditions } }, requirements).silent, [], "a national scheme needs no word about the home state");
});

test("a ruled out scheme says which rule ruled it out", () => {
	const [reason] = ruledOutReasons({ conditions: [{ id: "q0", status: "mismatch", ruleRequirements: ["Kerala permanent domicile required"] }] }, requirements);
	assert.equal(reason.rule, "Only for residents of Kerala");
});

test("repeated steps are one line with a count, and only the last can be live", () => {
	const event = (sequence, type, extra = {}) => ({ sequence, type, tool: "findGuidelinePassages", ...extra });
	const log = activityLog([event(1, "tool_started"), event(2, "tool_completed", { resultCount: 2 }), event(3, "tool_completed", { resultCount: 1 }), event(4, "tool_started")], true);
	assert.equal(log.length, 2); assert.equal(log[0].times, 2); assert.equal(log[0].results, 3); assert.equal(log[1].tone, "live");
});

test("a saved answer opened after the last date does not still say the round is open", () => {
	const entry = { status: "open", deadline: "2026-11-30T18:29:59.999Z", cycle: { phase: "open", session: "2026-27", currentSession: "2026-27" } };
	assert.equal(sessionFact(entry, Date.parse("2026-11-10T06:30:00Z")).note, "Open now");
	assert.equal(sessionFact(entry, Date.parse("2026-12-28T06:30:00Z")).note, "Closed");
});
