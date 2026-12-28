import { test } from "node:test";
import assert from "node:assert/strict";
import { FOUND_BY_HAND, applyLinkChecks, isGone, linkRevision } from "../../src/links/goneLinks.js";
import { createLinkChecker, createLinkOpener, createStatusTransport, isDue, linksOf, nextState } from "../../src/links/linkChecker.js";
import { applicationLink, verificationSource } from "../../src/engine/officialLink.js";

const HOUR = 3600000, start = new Date("2026-12-28T06:00:00Z"), later = hours => new Date(start.getTime() + hours * HOUR);
const quiet = { log() {}, warn() {} };

test("a link is gone only when it is still missing most of a day later, and one good answer brings it back", () => {
	const first = nextState(null, { result: "missing", detail: "404" }, start);
	assert.equal(first.gone, false);
	assert.equal(nextState(first, { result: "missing" }, later(2)).gone, false);
	const second = nextState(first, { result: "missing" }, later(24)); assert.equal(second.gone, true);
	const unclear = nextState(second, { result: "unsure", detail: "TIMEOUT" }, later(48)); assert.equal(unclear.gone, true); assert.equal(+unclear.missingSince, +start);
	assert.equal(nextState(null, { result: "unsure" }, start).gone, false);
	const back = nextState(unclear, { result: "ok" }, later(72)); assert.equal(back.gone, false); assert.equal(back.missingSince, null);
});

test("links wait a day between checks, unclear ones a few hours", () => {
	assert.equal(isDue(undefined, start), true);
	assert.equal(isDue({ result: "ok", checkedAt: start }, later(23)), false); assert.equal(isDue({ result: "ok", checkedAt: start }, later(24)), true);
	assert.equal(isDue({ result: "unsure", checkedAt: start }, later(7)), true);
	assert.deepEqual(linksOf([{ applicationLink: "https://a.gov.in/x#tab", officialLinks: { detailUrl: "https://a.gov.in/x", guidelinesUrl: "" } }, { sourceUrl: "javascript:1" }]), ["https://a.gov.in/x"]);
});

test("only a clear not found counts, and redirects never leave the official sites", async () => {
	const replies = { "/ok": 200, "/gone": 404, "/removed": 410, "/blocked": 403, "/broken": 500 }, asked = [];
	const transport = async url => { asked.push(url); const { pathname } = new URL(url);
		if (pathname === "/tls") throw new Error("certificate"); const to = { "/away": "http://127.0.0.1/admin", "/moved": "https://sub.a.gov.in/gone" }[pathname];
		return { status: to ? 302 : replies[pathname] ?? 404, headers: { get: name => name === "location" ? to ?? null : null }, body: Buffer.alloc(0) }; };
	const open = createLinkOpener(["https://www.a.gov.in/ok"], { transport, minIntervalMs: 0 }), result = async path => (await open("https://www.a.gov.in" + path)).result;
	assert.equal(await result("/ok"), "ok");
	for (const path of ["/gone", "/removed", "/moved"]) assert.equal(await result(path), "missing", path);
	for (const path of ["/blocked", "/broken", "/tls", "/away"]) assert.equal(await result(path), "unsure", path);
	assert.ok(!asked.some(url => url.includes("127.0.0.1")));
});

test("pages are not downloaded, only their status is read", async () => {
	let cancelled = 0; const response = { status: 200, headers: new Headers(), body: { cancel: async () => { cancelled++; } } };
	const transport = createStatusTransport(async () => ({ status: 200, body: Buffer.from("User-agent: *") }), async () => response);
	assert.equal((await transport("https://a.gov.in/big.pdf", {})).body.length, 0); assert.equal(cancelled, 1);
	assert.equal((await transport("https://a.gov.in/robots.txt", {})).body.length, 13);
});

test("a run saves each result, updates the shared list once and survives a failure", async () => {
	const rows = new Map(), url = "https://a.gov.in/apply"; let at = start, result = "missing", changes = 0, opened = 0;
	const checker = createLinkChecker({ env: {}, logger: quiet, now: () => at, lock: async task => ({ result: await task() }), loadLinks: async () => [url], loadChecks: async () => [...rows.values()], saveCheck: async row => rows.set(row.url, row),
		createOpener: () => async () => { opened++; return { result }; }, onChange: async () => { changes++; } });
	try {
		await Promise.all([checker.run(), checker.run()]); assert.equal(opened, 1); assert.equal(isGone(url), false); assert.equal(changes, 0);
		await checker.run(); assert.equal(opened, 1, "a link checked recently is left alone");
		at = later(25); await checker.run(); assert.equal(isGone(url + "#form"), true); assert.equal(changes, 1); assert.equal(checker.status().last.gone, 1);
		at = later(50); result = "ok"; await checker.run(); assert.equal(isGone(url), false); assert.equal(changes, 2);
		assert.equal(await createLinkChecker({ env: {}, logger: quiet, lock: task => task(), loadLinks: async () => { throw new Error("offline"); }, loadChecks: async () => [] }).run(), null);
	} finally { applyLinkChecks([]); }
});

test("the check follows the crawler switch and its own", () => {
	const timers = { setTimeout: () => ({}), setInterval: () => ({}), clearTimeout() {}, clearInterval() {} };
	for (const [env, active] of [[{}, true], [{ ENABLE_LINK_CHECK: "false" }, false], [{ ENABLE_CRAWLER: "false" }, false]]) { const checker = createLinkChecker({ env, timers }); checker.start(); assert.equal(checker.status().active, active); checker.stop(); assert.equal(checker.status().active, false); }
});

test("every student-facing link passes over a page that is gone", () => {
	const apply = "https://portal.a.gov.in/apply", page = "https://portal.a.gov.in/scheme", rules = "https://portal.a.gov.in/rules.pdf", scheme = { applicationLink: apply, officialLinks: { applyUrl: apply, detailUrl: page, guidelinesUrl: rules } };
	const gone = (...urls) => applyLinkChecks(urls.map(url => ({ url, gone: true })));
	try {
		assert.equal(applicationLink(scheme).kind, "apply"); const before = linkRevision();
		gone(apply); assert.deepEqual([applicationLink(scheme).url, applicationLink(scheme).kind], [page, "portal"]); assert.notEqual(linkRevision(), before);
		gone(rules); assert.equal(verificationSource(scheme).url, page);
		gone(apply, page, rules); assert.equal(applicationLink(scheme).url, "https://portal.a.gov.in/"); assert.equal(applicationLink(scheme).moved, true);
		assert.equal(scheme.applicationLink, apply);
	} finally { applyLinkChecks([]); }
	assert.ok(FOUND_BY_HAND.urls.every(isGone));
	applyLinkChecks([{ url: FOUND_BY_HAND.urls[0], gone: false }]); assert.equal(isGone(FOUND_BY_HAND.urls[0]), false); applyLinkChecks([]);
});
