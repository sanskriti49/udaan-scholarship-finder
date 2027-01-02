/**
 * Keeps the last scholarship lists on this device so a return visit starts with something to read.
 * Only the public list is kept. Results ordered by a student's own details never come here.
 */
const KEY = "udaan-lists-v1", KEEP = 5, MAX_AGE = 24 * 60 * 60 * 1000;
export const nameOf = (params) => JSON.stringify(Object.entries(params).filter(([, value]) => value !== undefined && value !== "").sort(([a], [b]) => a.localeCompare(b)));
const store = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
function read() {
	try { const saved = JSON.parse(store()?.getItem(KEY) ?? "[]"); return Array.isArray(saved) ? saved.filter((item) => item && typeof item.name === "string" && Array.isArray(item.result?.data)) : []; }
	catch { return []; }
}

export function rememberList(params, result, now = Date.now()) {
	if (!result?.success || result.personalized || !result.data?.length) return;
	const name = nameOf(params), next = [{ name, savedAt: now, result }, ...read().filter((item) => item.name !== name)].slice(0, KEEP);
	// Storage can be full or switched off. Fewer lists, or none, is fine.
	for (let size = next.length; size > 0; size--) try { store()?.setItem(KEY, JSON.stringify(next.slice(0, size))); return; } catch { /* try with fewer */ }
}

/** The list last shown for the same search, or null. Older than a day is too old to show, because dates may have passed. */
export function recallList(params, now = Date.now()) {
	const item = read().find((saved) => saved.name === nameOf(params));
	return item && now - item.savedAt >= 0 && now - item.savedAt < MAX_AGE ? { ...item.result, savedAt: item.savedAt } : null;
}
