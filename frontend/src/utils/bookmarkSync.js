/**
 * Utilities for cross-component bookmark state synchronization
 * and post-authentication intent fulfillment.
 */

import { safeReturnPath } from "./authNavigation.js";

const PENDING_BOOKMARK_KEY = "udaan_pending_bookmark";
const BOOKMARKS_CHANGED_EVENT = "udaan_bookmarks_changed";

export function getPendingBookmark() {
	try {
		return sessionStorage.getItem(PENDING_BOOKMARK_KEY) || null;
	} catch {
		return null;
	}
}

export function setPendingBookmark(scholarshipId) {
	try {
		if (scholarshipId) {
			sessionStorage.setItem(PENDING_BOOKMARK_KEY, String(scholarshipId));
		}
	} catch { /* Browser storage or custom events may be unavailable. */ }
}

export function clearPendingBookmark() {
	try {
		sessionStorage.removeItem(PENDING_BOOKMARK_KEY);
	} catch { /* Browser storage or custom events may be unavailable. */ }
}

/**
 * Broadcasts a bookmark change to all components and pages listening
 */
export function emitBookmarkChanged(scholarshipId, isBookmarked) {
	try {
		const event = new CustomEvent(BOOKMARKS_CHANGED_EVENT, {
			detail: {
				scholarshipId: String(scholarshipId),
				isBookmarked: Boolean(isBookmarked),
			},
		});
		window.dispatchEvent(event);
	} catch { /* Browser storage or custom events may be unavailable. */ }
}

/**
 * Subscribes a listener to global bookmark changes
 */
export function onBookmarkChanged(callback) {
	const handler = (event) => {
		if (event?.detail && typeof callback === "function") {
			callback(event.detail);
		}
	};
	window.addEventListener(BOOKMARKS_CHANGED_EVENT, handler);
	return () => window.removeEventListener(BOOKMARKS_CHANGED_EVENT, handler);
}

/**
 * Fulfills any pending bookmark intent queued before authentication
 * and redirects the user back to their original page context.
 */
export async function fulfillPendingBookmarkAndRedirect(navigate, saveBookmarkFn, toastFn) {
	const params = new URLSearchParams(window.location.search);
	const rawRedirect = params.get("redirect");
	const redirectUrl = safeReturnPath(rawRedirect);

	const pendingId = getPendingBookmark();
	if (pendingId && typeof saveBookmarkFn === "function") {
		try {
			const result = await saveBookmarkFn(pendingId);
			if (result?.success !== true || result.bookmarked !== true) throw new Error("Save not confirmed");
			if (getPendingBookmark() === pendingId) clearPendingBookmark();
			emitBookmarkChanged(pendingId, true);
			if (toastFn?.success) {
				toastFn.success("Scholarship saved to your bookmarks!");
			}
		} catch (err) {
			console.warn("[Bookmark] Could not auto-save pending scholarship:", err.message);
			toastFn?.error?.("You're signed in, but the scholarship could not be saved. Try saving it again.", {
				action: { label: "Retry save", onClick: () => fulfillPendingBookmarkAndRedirect(() => {}, saveBookmarkFn, toastFn) },
			});
		}
	}

	navigate(redirectUrl, { replace: true });
}
