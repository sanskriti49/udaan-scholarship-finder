import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import * as fields from "../src/navigator/discovery/discoveryFields.js";
import { INDIAN_STATES, UNION_TERRITORIES } from "../src/utils/indianStates.js";

const keys = (choices) => choices.map(([key]) => key).sort();

test("the form offers exactly the choices the search accepts", { skip: !fs.existsSync(new URL("../../backend/node_modules/zod", import.meta.url)) }, async () => {
	const lexicon = await import("../../backend/src/engine/eligibilityLexicon.js");
	const contracts = await import("../../backend/src/agents/discovery/contracts.js");
	assert.deepEqual(keys(fields.LEVELS), [...lexicon.LEVELS].sort());
	assert.deepEqual(keys(fields.STREAMS), [...lexicon.STREAM_NAMES].sort());
	assert.deepEqual(keys(fields.CIRCUMSTANCES), lexicon.CIRCUMSTANCES.map((item) => item.key).sort());
	assert.deepEqual(keys(fields.CATEGORIES), [...contracts.CATEGORIES].sort());
	assert.deepEqual(keys(fields.COMMUNITIES), [...contracts.COMMUNITIES].sort());
	assert.deepEqual(keys(fields.GENDERS), [...contracts.GENDERS].sort());
	assert.deepEqual([...INDIAN_STATES, ...UNION_TERRITORIES].map((item) => item.value).sort(), [...lexicon.STATES].sort());
});

test("only given answers are sent, and zero is an answer", () => {
	assert.deepEqual(fields.toApplicant(fields.EMPTY_FORM), {});
	assert.deepEqual(fields.toApplicant({ ...fields.EMPTY_FORM, familyIncome: "0", percentage: "72.5", hasDisability: "no", circumstances: ["farmer"] }), { familyIncome: 0, percentage: 72.5, hasDisability: false, circumstances: ["farmer"] });
	assert.equal(fields.toApplicant({ ...fields.EMPTY_FORM, familyIncome: "₹2,50,000" }).familyIncome, 250000);
});

test("impossible numbers are explained before searching", () => {
	assert.deepEqual(fields.formErrors({ ...fields.EMPTY_FORM, familyIncome: "250000", percentage: "60" }), {});
	assert.deepEqual(Object.keys(fields.formErrors({ ...fields.EMPTY_FORM, familyIncome: "-1", percentage: "101", cgpa: "abc", age: "17.5" })).sort(), ["age", "cgpa", "familyIncome", "percentage"]);
});

test("a saved profile fills the form without inventing answers", () => {
	const form = fields.fromApplicant({ educationLevel: "UG", courseStream: "Technology", income: 0, caste_category: "OBC", hasDisability: null, state: "All India" }, (state) => state !== "All India");
	assert.deepEqual([form.stream, form.familyIncome, form.casteCategory, form.hasDisability, form.state], ["Engineering", "0", "OBC", "", ""]);
	assert.deepEqual(fields.toProfile({ ...form, age: "19" }), { educationLevel: "UG", stream: "Engineering", casteCategory: "OBC", familyIncome: 0 });
});
