import assert from "node:assert/strict";
import test from "node:test";
import { advanceProgress, comparisonRows, deadlineText, facets, filterResults, NO_FILTERS, NO_PROGRESS, safeLink, sortResults, viewCounts } from "../src/navigator/discovery/discoveryResults.js";
import { createDiscoveryClient, readSearchStream } from "../src/services/discoveryClient.js";

const card = (id, extra = {}) => ({ id, title: id, englishSummary: null, provider: "Dept", providerEnglish: null, providerType: "Government", states: null, levels: null, benefit: null, description: null, amount: null, documents: [], alternates: [],
	source: { verifiedAt: null }, ...extra, deadline: { status: "unknown", label: "Dates not confirmed", closesAt: null, opensAt: null, daysLeft: null, text: null, ...extra.deadline }, eligibility: { status: "needs_info", checks: [], ...extra.eligibility } });
const ids = (items) => items.map((item) => item.id);

test("views separate confirmed, uncertain and unsuitable results", () => {
	const results = [card("a", { eligibility: { status: "eligible" } }), card("b"), card("c", { eligibility: { status: "ineligible" } })];
	assert.deepEqual(viewCounts(results, NO_FILTERS), { matches: 2, eligible: 1, needs_info: 1, past: 0, ineligible: 1 });
});

test("a filter keeps listings that do not state the value unless asked not to", () => {
	const results = [card("ug", { levels: ["UG"] }), card("pg", { levels: ["PG"] }), card("silent")];
	assert.deepEqual([ids(filterResults(results, { ...NO_FILTERS, level: "UG" }).shown), filterResults(results, { ...NO_FILTERS, level: "UG" }).unstated], [["ug", "silent"], 1]);
	assert.deepEqual(ids(filterResults(results, { ...NO_FILTERS, level: "UG", onlyStated: true }).shown), ["ug"]);
	const paid = [card("low", { amount: { yearly: 9999 } }), card("edge", { amount: { yearly: 10000 } }), card("silent")];
	assert.deepEqual(ids(filterResults(paid, { ...NO_FILTERS, amount: "10000", onlyStated: true }).shown), ["edge"]);
});

test("search, state, type and deadline filters combine", () => {
	const results = [card("Post-matric", { states: ["Assam"], deadline: { status: "open", daysLeft: 30 } }), card("Post-matric B", { deadline: { status: "closed" } }), card("Merit", { providerType: "Company", deadline: { status: "open", daysLeft: 31 } })];
	assert.deepEqual(ids(filterResults(results, { ...NO_FILTERS, query: "MATRIC post", hideClosed: true }).shown), ["Post-matric"]);
	assert.deepEqual(ids(filterResults(results, { ...NO_FILTERS, deadline: "month" }).shown), ["Post-matric"]);
	assert.deepEqual(ids(filterResults(results, { ...NO_FILTERS, state: "national", type: "Company" }).shown), ["Merit"]);
	assert.equal(facets(results).state.get("national"), 2);
});

test("unknown dates and amounts sort last and ties keep match order", () => {
	const results = [card("none"), card("late", { deadline: { status: "open", closesAt: "2027-02-01" }, amount: { yearly: 5 } }), card("closed", { deadline: { status: "closed", closesAt: "2026-01-01" } }), card("soon", { deadline: { status: "closing_soon", closesAt: "2027-01-02" }, amount: { yearly: 50 } }), card("none2")];
	assert.deepEqual(ids(sortResults(results, "deadline")), ["soon", "late", "none", "none2", "closed"]);
	assert.deepEqual(ids(sortResults(results, "amount")), ["soon", "late", "none", "closed", "none2"]);
	assert.deepEqual(ids(sortResults(results, "match")), ids(results));
});

test("comparison shows a condition when any scheme states it", () => {
	const rows = comparisonRows([card("a", { eligibility: { status: "eligible", checks: [{ field: "familyIncome", name: "Family income", requirement: "Up to ₹2,00,000", status: "passed" }] } }), card("b")]);
	assert.deepEqual(rows.find((row) => row.label === "Family income").cells, [[{ text: "Up to ₹2,00,000", status: "passed" }], [{ text: "No condition found" }]]);
	assert.equal(rows.find((row) => row.label === "Amount").cells[0][0].text, "Not stated in the listing");
});

test("deadlines and links are never dressed up", () => {
	assert.equal(deadlineText(card("a").deadline), "Dates not confirmed");
	assert.equal(deadlineText({ status: "open", daysLeft: 0, closesAt: "2026-12-22T18:29:59.000Z" }), "Closes 22 Dec 2026 (today)");
	assert.equal(safeLink("javascript:alert(1)"), null);
	assert.equal(safeLink("https://scholarships.gov.in/x"), "https://scholarships.gov.in/x");
});

test("progress only moves forward, except when the search widens", () => {
	let progress = [{ stage: "search", status: "started" }, { stage: "search", lane: "a", label: "A", found: 3 }, { stage: "read", status: "progress", done: 2, total: 5 }, { stage: "search", lane: "b", label: "B", found: 0, failed: true }].reduce(advanceProgress, NO_PROGRESS);
	assert.deepEqual([progress.stage, progress.lanes.map((lane) => lane.failed), progress.done, progress.total], ["read", [false, true], 2, 5]);
	progress = advanceProgress(progress, { stage: "search", status: "widening" });
	assert.deepEqual([progress.stage, progress.widening], ["search", true]);
	assert.equal(advanceProgress(progress, { stage: "surprise" }), progress);
});

const streamOf = (...chunks) => new ReadableStream({ start(controller) { const encoder = new TextEncoder(); chunks.forEach((chunk) => controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk)); controller.close(); } });

test("a stream split mid-line and mid-character is read whole", async () => {
	const bytes = new TextEncoder().encode('{"type":"result","search":{"status":"complete","results":[],"goal":"ಕನ್ನಡ"}}\n'), seen = [];
	const search = await readSearchStream(streamOf('{"type":"progress","sta', 'ge":"search"}\n', bytes.slice(0, 70), bytes.slice(70)), (event) => seen.push(event.stage));
	assert.deepEqual([seen, search.goal], [["search"], "ಕನ್ನಡ"]);
});

test("a stream that ends early or reports an error is never shown as a result", async () => {
	await assert.rejects(readSearchStream(streamOf('{"type":"progress","stage":"search"}\n')), /stopped before it finished/);
	await assert.rejects(readSearchStream(streamOf('{"type":"result","sear')), /stopped before it finished/);
	await assert.rejects(readSearchStream(streamOf('{"type":"error","error":{"code":"SEARCH_UNAVAILABLE","message":"Down"}}\n')), { code: "SEARCH_UNAVAILABLE", message: "Down" });
});

test("the client sends the token when there is one and explains failures", async () => {
	let sent;
	const client = (response, token = null) => createDiscoveryClient({ api: {}, baseUrl: () => "http://x/api", token: () => token, fetchImpl: async (url, options) => { sent = { url, options }; if (response instanceof Error) throw response; return response; } });
	await client(new Response('{"type":"result","search":{"status":"complete","results":[]}}'), "abc").refine("id 1", {});
	assert.deepEqual([sent.url, sent.options.headers.Authorization], ["http://x/api/navigator/discovery/searches/id%201/continue", "Bearer abc"]);
	await assert.rejects(client(new TypeError("fetch failed")).search({}), { code: "OFFLINE" });
	assert.equal(sent.options.headers.Authorization, undefined);
	await assert.rejects(client(new Response(JSON.stringify({ error: { code: "INVALID_SEARCH_INPUT", message: "Check age.", field: "age" } }), { status: 400 })).search({}), { field: "age", status: 400 });
	await assert.rejects(client(new Response("<html>", { status: 429 })).search({}), /Too many searches/);
});
