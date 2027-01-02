import assert from "node:assert/strict";
import test from "node:test";
import { buildFiles, createReader, fillPage, readCatalogue } from "../scripts/prerender.mjs";
import { headTags } from "../src/seo/head.js";
import { PAGES, TOPICS, metaForPath, topicWorthIndexing } from "../src/seo/pages.js";
import { builtScholarship } from "../src/seo/saved.js";
import { scholarshipMeta, scholarshipPath } from "../src/seo/scholarship.js";
import { READY, readyFile } from "../src/utils/readyLists.js";
import { deadlineInfo } from "../src/utils/scholarshipMeta.js";
import { reloadAfterUpdate } from "../src/utils/updateReload.js";

const shell = '<html><head><title>Udaan</title></head><body><div id="root"></div></body></html>';
const site = "https://udaan.test";
const now = Date.parse("2030-01-10T06:00:00Z");
const scheme = { _id: "a".repeat(24), slug: "example-scheme", title: "Example Scheme", organization: "Example Department", amount: { value: 10000, period: "yearly" }, deadline: "2030-01-31T18:29:59.999Z", status: "open", description: "Money for fees.", applicationLink: "https://example.gov.in/apply", rules: [], requiredDocuments: [] };
const find = (tags, name, key, value) => tags.find(([tag, attributes]) => tag === name && attributes[key] === value);

test("every public page has its own title and a description that fits a search result", () => {
	const metas = [...Object.keys(PAGES), ...TOPICS.map((topic) => `/scholarships/for/${topic.slug}`)].map(metaForPath);
	assert.equal(new Set(metas.map((meta) => meta.title)).size, metas.length);
	assert.equal(new Set(metas.map((meta) => meta.path)).size, metas.length);
	for (const meta of metas) {
		assert.ok(!meta.noindex, meta.path);
		assert.ok(meta.description.length > 50 && meta.description.length <= 180, `${meta.path}: ${meta.description.length}`);
	}
});

test("personal, admin and unknown pages stay out of search, and old addresses point at the main one", () => {
	for (const path of ["/saved", "/settings", "/login", "/signup", "/admin/review/1", "/no-such-page", "/constructor"]) {
		const tags = headTags(metaForPath(path), site);
		assert.ok(find(tags, "meta", "name", "robots"), path);
		assert.equal(find(tags, "link", "rel", "canonical"), undefined, path);
	}
	assert.equal(metaForPath("/verify").path, "/trust-shield");
	assert.equal(metaForPath("/scholarships/").path, "/scholarships");
	assert.equal(metaForPath("/navigator/ask").path, "/navigator");
	assert.equal(metaForPath("/scholarships/example-scheme"), null);
});

test("a scholarship describes itself only with what is known", () => {
	const meta = scholarshipMeta(scheme, { now });
	assert.equal(meta.path, "/scholarships/example-scheme");
	assert.match(meta.description, /Example Department.*10,000.*31 January 2030/);
	assert.deepEqual(meta.about.amount, { "@type": "MonetaryAmount", currency: "INR", value: 10000 });
	const bare = scholarshipMeta({ slug: "bare", title: "Bare" }, { now });
	assert.doesNotMatch(JSON.stringify(bare), /undefined|null|NaN|Invalid|Last date/);
	assert.equal(bare.about.amount, undefined);
	assert.equal(bare.about.funder, undefined);
	assert.match(scholarshipMeta({ ...scheme, status: "closed" }, { now }).description, /closed/);
	assert.equal(scholarshipPath({ _id: "x1" }), "/scholarships/x1");
	assert.equal(scholarshipPath({}), "/scholarships");
});

test("text from a scholarship cannot break out of the page", () => {
	const nasty = { ...scheme, title: 'A "B" </title><script>alert(1)</script> $& $1', description: "</script><img src=x onerror=alert(1)>" };
	const page = buildFiles(shell, { siteUrl: site, scholarships: [nasty] }).get("scholarships/example-scheme/index.html");
	assert.doesNotMatch(page, /<script>alert|<img/);
	assert.match(page, /\$&amp; \$1/);
	const data = page.match(/id="udaan-scholarship">(.*?)<\/script>/s)[1];
	assert.equal(JSON.parse(data).scholarship.description, nasty.description);
	assert.doesNotThrow(() => JSON.parse(page.match(/ld\+json" data-seo>(.*?)<\/script>/s)[1]));
});

test("the build writes pages, a sitemap and a plain page for every other address", () => {
	const girls = TOPICS.find((topic) => topic.slug === "girls"), bihar = TOPICS.find((topic) => topic.slug === "bihar");
	const files = buildFiles(shell, { siteUrl: site, scholarships: [{ ...scheme, freshness: { lastChangedAt: "2030-01-02T00:00:00Z" } }], topics: new Map([["girls", [scheme]], ["bihar", [{ ...scheme, state: "All India" }]]]) });
	assert.match(files.get("index.html"), /rel="canonical" href="https:\/\/udaan\.test\/"/);
	assert.equal(files.get("app.html"), shell);
	assert.match(files.get("robots.txt"), /Sitemap: https:\/\/udaan\.test\/sitemap\.xml/);
	assert.match(files.get("sitemap.xml"), /example-scheme<\/loc><lastmod>2030-01-02<\/lastmod>/);
	assert.match(files.get("sitemap.xml"), /\/for\/girls</);
	assert.doesNotMatch(files.get("sitemap.xml"), /\/for\/bihar<|\/saved|\/login/);
	assert.match(files.get("scholarships/index.html"), /href="\/scholarships\/example-scheme"/);
	assert.equal(topicWorthIndexing(girls, []), false);
	assert.equal(topicWorthIndexing(bihar, [{ state: "Bihar" }]), true);
	assert.ok(fillPage(shell, { meta: metaForPath("/"), siteUrl: site }).includes('<div id="root"></div>'));
});

test("the build saves the lists that open while the server wakes", () => {
	const query = READY[0], files = buildFiles(shell, { siteUrl: site, lists: [[query, { success: true, data: [scheme], total: 1 }]], savedAt: "2030-01-01T00:00:00Z" });
	const saved = JSON.parse(files.get(readyFile(query)));
	assert.equal(saved.savedAt, "2030-01-01T00:00:00Z");
	assert.equal(saved.result.data[0].slug, "example-scheme");
	assert.doesNotMatch(files.get("sitemap.xml"), /lists\//);
});

test("the build waits for a sleeping server, then gives up within its time limit", async () => {
	let calls = 0, clock = 0;
	const timing = { now: () => clock, wait: async (ms) => { clock += ms; } };
	const page = (n) => ({ ok: true, json: async () => ({ data: [{ slug: `s${n}`, title: "x" }, { slug: "same", title: "x" }, { title: "no address" }], totalPages: 2 }) });
	const read = createReader("https://api.test/api", { ...timing, fetchImpl: async (url) => { calls++; if (calls < 3) return { ok: false, status: 503 }; return page(new URL(url).searchParams.get("page")); } });
	assert.deepEqual((await readCatalogue(read)).map((item) => item.slug), ["s1", "same", "s2"]);
	const asleep = createReader("https://api.test/api", { ...timing, budgetMs: 20000, fetchImpl: async () => { throw new Error("offline"); } });
	await assert.rejects(asleep({}), /offline/);
	calls = 0;
	const refused = createReader("https://api.test/api", { ...timing, fetchImpl: async () => { calls++; return { ok: false, status: 404 }; } });
	await assert.rejects(refused({}), /404/);
	assert.equal(calls, 1);
});

test("a built copy is used only for its own scholarship", () => {
	const root = (text) => ({ getElementById: () => text === null ? null : { textContent: text } });
	const copy = JSON.stringify({ savedAt: "2030-01-01", scholarship: scheme });
	assert.equal(builtScholarship("example-scheme", root(copy)).scholarship.title, "Example Scheme");
	assert.equal(builtScholarship("another", root(copy)), null);
	assert.equal(builtScholarship("example-scheme", root(null)), null);
	assert.equal(builtScholarship("example-scheme", root("{broken")), null);
});

test("the last day in India is today, not tomorrow", () => {
	const closes = "2030-01-31T18:29:59.999Z", at = (time) => deadlineInfo(closes, "open", Date.parse(time)).text;
	assert.match(at("2030-01-31T04:00:00Z"), /today/i);
	assert.match(at("2030-01-30T19:00:00Z"), /today/i);
	assert.match(at("2030-01-30T18:00:00Z"), /tomorrow/i);
	assert.match(deadlineInfo(closes, "open", Date.parse("2030-01-31T18:30:00Z")).tone, /closed/);
});

test("an old tab reloads once after a deploy and never loops", () => {
	let handler, reloads = 0, clock = 1000000;
	const store = new Map(), target = { addEventListener: (_, fn) => { handler = fn; }, location: { reload: () => reloads++ }, sessionStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } };
	reloadAfterUpdate(target, { now: () => clock });
	const event = { preventDefault() {} };
	handler(event); handler(event);
	assert.equal(reloads, 1);
	clock += 61000; handler(event);
	assert.equal(reloads, 2);
});
