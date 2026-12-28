import test from "node:test";
import assert from "node:assert/strict";
import { recallList, rememberList } from "../src/utils/listMemory.js";

const result = (title, extra = {}) => ({ success: true, data: [{ _id: title, title }], total: 1, ...extra });
function storage(limit = Infinity) {
	const values = new Map();
	return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { if (value.length > limit) throw new Error("full"); values.set(key, value); } };
}

test("the last list for the same search comes back, for a day", () => {
	globalThis.localStorage = storage();
	rememberList({ page: 1, search: undefined, sort: "relevance" }, result("A"), 1000);
	assert.equal(recallList({ sort: "relevance", page: 1 }, 2000).data[0].title, "A"); assert.equal(recallList({ sort: "relevance", page: 1 }, 2000).savedAt, 1000);
	assert.equal(recallList({ sort: "relevance", page: 2 }, 2000), null);
	assert.equal(recallList({ sort: "relevance", page: 1 }, 1000 + 25 * 3600000), null);
	for (let page = 1; page <= 9; page++) rememberList({ page }, result("p" + page), 3000);
	assert.equal(recallList({ page: 1 }, 3000), null); assert.equal(recallList({ page: 9 }, 3000).data[0].title, "p9");
});

test("a list ordered by a student's own details is never written to the device", () => {
	const saved = globalThis.localStorage = storage();
	rememberList({ page: 1 }, result("private", { personalized: true })); rememberList({ page: 1 }, { success: true, data: [] }); rememberList({ page: 1 }, { success: false });
	assert.equal(saved.values.size, 0);
});

test("full, broken or missing storage only means there is no saved list", () => {
	globalThis.localStorage = storage(150);
	rememberList({ page: 1 }, result("one")); rememberList({ page: 2 }, result("two"));
	assert.equal(recallList({ page: 2 }).data[0].title, "two"); assert.equal(recallList({ page: 1 }), null);
	globalThis.localStorage = storage(); globalThis.localStorage.setItem("udaan-lists-v1", "{broken"); assert.equal(recallList({ page: 1 }), null);
	delete globalThis.localStorage; rememberList({ page: 1 }, result("x")); assert.equal(recallList({ page: 1 }), null);
});
