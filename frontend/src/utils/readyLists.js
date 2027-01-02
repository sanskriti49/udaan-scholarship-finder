/**
 * Lists saved with the site each time it is built, so they open at once even while the server is waking up.
 * The build script (scripts/prerender.mjs) and the browser both read this file, so keep it free of browser code.
 */
import { TOPICS } from "../seo/pages.js";
import { nameOf } from "./listMemory.js";

const page = (query) => ({ status: "active", sort: "relevance", page: 1, limit: 12, ...query });
export const READY = [
	page({}), page({ sort: "deadline" }), page({ sort: "amount_high" }), page({ sort: "newest" }), page({ sort: "newest", hasChanges: "true" }),
	page({ category: "Government" }), ...TOPICS.map((topic) => page(topic.query)),
	// The deck on the home page.
	{ sort: "deadline", limit: 10 }, { sort: "amount_high", limit: 10 }, { sort: "newest", hasChanges: "true", limit: 10 },
];
const TOO_OLD = 30 * 24 * 60 * 60 * 1000;

/** The file that holds a list, or null when that list is not one of those saved. */
export function readyFile(params) {
	const name = nameOf(params), index = READY.findIndex((query) => nameOf(query) === name);
	return index < 0 ? null : `lists/${Object.entries(READY[index]).filter(([key]) => !["page", "limit", "status"].includes(key)).map(([, value]) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-")).join("_")}_${READY[index].limit}.json`;
}

/** The saved list, without anything whose last date has passed since. Null when there is none, or it is too old to be useful. */
export async function readyList(params, { signal, now = Date.now(), fetchImpl = fetch } = {}) {
	const file = readyFile(params);
	if (!file) return null;
	try {
		const response = await fetchImpl(`/${file}`, { signal });
		// Any address without a file of its own answers with the app's page instead.
		if (!response.ok || !/json/.test(response.headers.get("content-type") ?? "")) return null;
		const { savedAt, result } = await response.json(), at = Date.parse(savedAt);
		if (!Array.isArray(result?.data) || !(now - at < TOO_OLD)) return null;
		const open = result.data.filter((item) => !item.deadline || Date.parse(item.deadline) >= now);
		return open.length ? { ...result, data: open, savedAt: at } : null;
	} catch { return null; }
}
