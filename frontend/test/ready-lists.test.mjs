import test from "node:test";
import assert from "node:assert/strict";
import { READY, readyFile, readyList } from "../src/utils/readyLists.js";

const now = Date.parse("2030-01-10T00:00:00Z"), day = 864e5;
const answer = (body, type = "application/json", ok = true) => async () => ({ ok, headers: new Headers({ "content-type": type }), json: async () => body });
const saved = (data, savedAt = new Date(now - day).toISOString()) => ({ savedAt, result: { success: true, data, total: data.length } });
const first = { status: "active", sort: "relevance", page: 1, limit: 12 };

test("every saved list has its own plain file name", () => {
	const files = READY.map(readyFile);
	assert.equal(new Set(files).size, files.length);
	for (const file of files) assert.match(file, /^lists\/[a-z0-9_-]+\.json$/);
});

test("the page finds its list whatever order its filters are in, and asks for nothing when there is none", async () => {
	assert.equal(readyFile({ limit: 12, page: 1, search: undefined, sort: "relevance", status: "active" }), readyFile(first));
	assert.equal(readyFile({ ...first, page: 2 }), null);
	assert.equal(readyFile({ ...first, search: "hostel" }), null);
	await readyList({ ...first, page: 2 }, { fetchImpl: () => assert.fail("no file to ask for") });
});

test("a saved list leaves out what has closed since", async () => {
	const list = await readyList(first, { now, fetchImpl: answer(saved([{ slug: "past", deadline: "2030-01-09T00:00:00Z" }, { slug: "open", deadline: "2030-02-01T00:00:00Z" }, { slug: "no-date" }])) });
	assert.deepEqual(list.data.map((item) => item.slug), ["open", "no-date"]);
	assert.equal(list.savedAt, now - day);
});

test("anything that is not a fresh, real list is ignored", async () => {
	const one = [{ slug: "open" }];
	for (const fetchImpl of [answer("<html>", "text/html"), answer({}, "application/json", false), answer({}), answer(saved([])), answer(saved(one, "nonsense")), answer(saved(one, new Date(now - 31 * day).toISOString())), async () => { throw new Error("offline"); }])
		assert.equal(await readyList(first, { now, fetchImpl }), null);
});
