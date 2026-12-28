import test from "node:test";
import assert from "node:assert/strict";
import { loadPapers, savePapers } from "../src/utils/paperChecklist.js";
import { readDraft } from "../src/utils/profileDraft.js";
import { ESSENTIALS, fieldGroups, paperReport } from "../src/scanner/paperReport.js";
import { extract, schemas } from "../src/scanner/extract.js";

const today = "2026-10-22";
function store(initial = {}) {
	const data = new Map(Object.entries(initial));
	globalThis.localStorage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: (key) => data.delete(key) };
	return data;
}

test("both checklist pages share one list, and ticks from the old list are kept", (t) => {
	t.after(() => delete globalThis.localStorage);
	const data = store({ udaan_doc_vault: JSON.stringify({ aadhaar: "in_progress", photos: "nonsense" }), checkedDocs: JSON.stringify(["Aadhaar Card (Identity & DOB)", "Bank Passbook (Aadhaar Seeded)", "Unknown"]) });
	assert.deepEqual(loadPapers(), { aadhaar: "in_progress", bank_npci_dbt: "ready" });
	savePapers({ aadhaar: "ready" });
	assert.equal(data.has("checkedDocs"), false); assert.deepEqual(loadPapers(), { aadhaar: "ready" });
});

test("a blocked or damaged browser store never breaks the checklist", (t) => {
	t.after(() => delete globalThis.localStorage);
	store({ udaan_doc_vault: "{bad", checkedDocs: "7" }); assert.deepEqual(loadPapers(), {});
	globalThis.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
	assert.deepEqual(loadPapers(), {}); assert.doesNotThrow(() => savePapers({ aadhaar: "ready" }));
});

test("answers left in an old browser draft are read without guessing", () => {
	const draft = readDraft(JSON.stringify({ name: " Ravi ", educationLevel: "Undergraduate (B.Tech)", category: "SC (Scheduled Caste)", state: "All India", annualIncome: "Below 2 lakh", cgpa: "8.2", disability: "No" }));
	assert.deepEqual(draft, { fullName: "Ravi", educationLevel: "UG", casteCategory: "SC", hasDisability: false, cgpa: 8.2 });
	assert.deepEqual(readDraft("{bad"), {});
});

const read = (type, text) => extract(type, [{ page: 1, text, words: [], confidence: 95, source: "text" }]);

test("every paper asks first for what an office reads first, and hides the rest", () => {
	for (const type of Object.keys(schemas)) {
		const { shown, more } = fieldGroups(type, read(type, ""));
		assert.deepEqual(shown, ESSENTIALS[type]);
		assert.deepEqual([...shown, ...more].sort(), Object.keys(schemas[type].fields).sort());
	}
});

test("blank essentials are one item to fix, and each problem is listed once", () => {
	const report = paperReport("income", read("income", ""), { today });
	const missing = report.checks.filter((check) => check.id === "missing");
	assert.equal(missing.length, 1); assert.match(missing[0].title, /details are not filled in/);
	const fields = report.checks.flatMap((check) => check.fields);
	assert.equal(new Set(fields).size, fields.length, "a field must not be reported twice");
	assert.ok(report.checks.every((check) => check.title && check.next));
});
