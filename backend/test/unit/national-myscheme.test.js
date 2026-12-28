import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadFrozenCatalogue } from "../../evaluations/discoveryComparison.js";
import { assembleCatalogue } from "../../src/catalogue/catalogueIndex.js";
import { deriveCriteria } from "../../src/engine/eligibilityCriteria.js";
import { readClause } from "../../src/engine/eligibilityText.js";
import { Pipeline } from "../../src/pipeline/pipeline.js";
import { getSource } from "../../src/pipeline/sources.js";
import { MemoryStore } from "../../src/pipeline/store/memoryStore.js";

const quiet = { child() { return this; }, info() {}, warn() {}, error() {} };
const source = getSource("myscheme_national");
const slugOf = (url) => new URL(url).searchParams.get("slug");
const store = new MemoryStore();
const requested = [];
const pipeline = new Pipeline({ store, logger: quiet, fetcherFactory: () => ({ fetch: async (url) => {
	requested.push(url);
	return { url, finalUrl: url, status: 200, contentType: "application/json", fetchedAt: new Date("2026-12-28T06:00:00Z"),
		body: fs.readFileSync(new URL(`../fixtures/official-portals/myscheme-${slugOf(url)}.json`, import.meta.url)) };
} }) });
const run = await pipeline.runSource(source);
const published = (await store.listScholarships()).map((scheme, index) => ({ ...scheme, _id: `new-${index}` }));
const find = (text) => { const scheme = published.find((item) => item.title.includes(text)); assert.ok(scheme, text); return scheme; };
const required = (scheme, field) => deriveCriteria(scheme).criteria.find((item) => item.field === field && !item.alternative);
const stored = (scheme, field) => scheme.rules.find((rule) => rule.field === field)?.targetValue;

test("every hand-checked record publishes, with no invented dates", () => {
	assert.equal(run.status, "success");
	assert.equal(published.length, source.entries.length);
	assert.deepEqual(run.errors, []);
	for (const scheme of published) {
		assert.equal(scheme.status, "unknown", scheme.title);
		assert.ok(!scheme.currentCycle?.closesAt, scheme.title);
		assert.notEqual(scheme.organization, source.publisher, scheme.title);
	}
});

test("older linked PDFs are offered as links but never replace the checked facts", async () => {
	assert.deepEqual(requested.slice(0, source.entries.length), source.entries.map((entry) => entry.url));
	const scheme = find("Pre Matric Scholarship For Scheduled Tribe");
	assert.match(scheme.officialLinks.guidelinesUrl, /PRE_MATRIC_ST_.*\.pdf$/);
	assert.equal(required(scheme, "familyIncome").value, 250000);
	assert.equal(stored(scheme, "familyIncome"), 250000);
	const again = await pipeline.runSource(source);
	assert.equal(again.status, "success");
	assert.equal(again.counts.created, 0);
	assert.equal(again.counts.dataChanged, 0);
	assert.ok(requested.every((url) => slugOf(url)), "only the checked records are read");
});

test("a single-state scheme in a nationwide source stays in its state", () => {
	for (const [title, state] of [["Chief Minister Scholarship", "Gujarat"], ["Distance Education", "Kerala"], ["Divyangjan", "Chhattisgarh"], ["Combined Merit", "Assam"]]) {
		assert.equal(find(title).state, state);
		assert.deepEqual(required(find(title), "state").value, [state]);
	}
	assert.equal(find("Post-Matric Scholarship for SC").state, "All India");
});

test("a parent disabled in service does not make a scheme disability-only", () => {
	const scheme = find("Prime Minister's Scholarship");
	assert.equal(required(scheme, "hasDisability"), undefined);
	assert.equal(stored(scheme, "hasDisability"), undefined);
	assert.ok(deriveCriteria(scheme).confirm.some((item) => /defence personnel/i.test(item.label)));
	assert.equal(readClause("The applicant should be a differently abled student.").criteria[0].field, "hasDisability");
});

test("two components with different audiences restrict nobody by one component's rule", () => {
	const scheme = find("Scheduled Castes & Others");
	for (const field of ["casteCategory", "familyIncome"]) {
		assert.equal(required(scheme, field), undefined, field);
		assert.equal(stored(scheme, field), undefined, field);
	}
});

test("categories named only to rule them out are not admitted", () => {
	const category = required(find("Pre-Matric Scholarship for OBC"), "casteCategory");
	assert.deepEqual(category.value, ["OBC"]);
	assert.deepEqual(category.communities, ["EBC", "DNT"]);
});

test("an occupation named beside a category keeps the category from excluding people", () => {
	assert.equal(required(find("Scheduled Caste Etc."), "casteCategory"), undefined);
	assert.equal(stored(find("Scheduled Caste Etc."), "casteCategory"), undefined);
});

test("study levels include every level the official wording names", () => {
	const levels = (title) => required(find(title), "educationLevel").value;
	assert.deepEqual(levels("PM-YASASVI: Post-Matric"), ["Class 12", "Diploma", "UG", "PG", "PhD"]);
	for (const title of ["Scheduled Caste Etc.", "Scheduled Tribes (ST)", "Students With Disabilities"]) assert.deepEqual(levels(title), ["PG", "PhD"], title);
	assert.deepEqual(levels("Residential Education"), ["Class 10", "Class 12"]);
	assert.deepEqual(levels("Distance Education"), ["UG", "PG"]);
	assert.deepEqual(levels("Combined Merit"), ["UG", "PG"]);
});

test("course names are not read out of ordinary words or open lists", () => {
	assert.deepEqual(required(find("Combined Merit"), "stream").value, ["Arts", "Commerce", "Science"]);
	assert.equal(required(find("Chief Minister Scholarship"), "stream"), undefined);
});

test("the transgender scholarship says who it is for", () => {
	assert.ok(deriveCriteria(find("SMILE")).confirm.some((item) => /transgender/i.test(item.label)));
});

test("none of them folds into a scholarship Udaan already lists", () => {
	const { schemes, snapshots } = loadFrozenCatalogue(), pages = new Map(snapshots.map((item) => [item.url, item]));
	const now = new Date("2026-12-28T06:00:00Z");
	const before = assembleCatalogue(schemes, { snapshots: pages, now }), after = assembleCatalogue([...schemes, ...published], { snapshots: pages, now });
	assert.equal(after.families - before.families, published.length);
});
