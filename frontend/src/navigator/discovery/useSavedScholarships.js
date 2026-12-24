import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { getBookmarks, removeBookmark, saveBookmark } from "../../services/scholarshipService";
import { emitBookmarkChanged, onBookmarkChanged, setPendingBookmark } from "../../utils/bookmarkSync";

/** Saved scholarships, kept in step with the rest of the site. */
export default function useSavedScholarships(signedIn) {
	const [saved, setSaved] = useState(() => new Set()), [busy, setBusy] = useState(null), [prompt, setPrompt] = useState(null);
	const mark = useCallback((id, on) => setSaved((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; }), []);
	useEffect(() => onBookmarkChanged(({ scholarshipId, isBookmarked }) => mark(scholarshipId, isBookmarked)), [mark]);
	useEffect(() => {
		if (!signedIn) return;
		const controller = new AbortController();
		getBookmarks({ signal: controller.signal }).then((response) => { if (!controller.signal.aborted && Array.isArray(response?.data)) setSaved(new Set(response.data.map((item) => String(item._id ?? item.id)))); }).catch(() => {});
		return () => controller.abort();
	}, [signedIn]);
	const askToSignIn = useCallback((item) => { setPendingBookmark(item.id); setPrompt(item); }, []);
	const toggle = useCallback(async (item) => {
		if (!signedIn) { askToSignIn(item); return; }
		const wasSaved = saved.has(item.id);
		setBusy(item.id);
		try {
			await (wasSaved ? removeBookmark(item.id) : saveBookmark(item.id));
			emitBookmarkChanged(item.id, !wasSaved);
			toast.success(wasSaved ? "Removed from your saved scholarships." : "Saved to your scholarships.");
		} catch (error) {
			if (error.response?.status === 401) askToSignIn(item);
			else toast.error("Could not update your saved scholarships. Please try again.");
		} finally { setBusy(null); }
	}, [askToSignIn, saved, signedIn]);
	return { saved, busy, toggle, prompt, closePrompt: useCallback(() => setPrompt(null), []) };
}
