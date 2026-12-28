/** Keeps what a visitor typed while they sign in. Read after sign-in, and only within half an hour. */
const KEY = "udaan_navigator_draft", LIFETIME = 30 * 60 * 1000;

export function saveGuestDraft(draft) {
	try { sessionStorage.setItem(KEY, JSON.stringify({ ...draft, savedAt: Date.now() })); } catch { /* The draft is a convenience only. */ }
}
export function readGuestDraft() {
	try {
		const draft = JSON.parse(sessionStorage.getItem(KEY));
		return draft && Date.now() - draft.savedAt < LIFETIME && typeof draft.goal === "string" ? draft : null;
	} catch { return null; }
}
export function clearGuestDraft() {
	try { sessionStorage.removeItem(KEY); } catch { /* Nothing was stored. */ }
}
