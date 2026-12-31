import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getBookmarks, removeBookmark, saveBookmark } from "../services/scholarshipService";
import { emitBookmarkChanged, onBookmarkChanged, setPendingBookmark } from "../utils/bookmarkSync";
import { useAuth } from "./useAuth";

/** Whether one scholarship is saved, and a way to change that. `needsLogin` is true after a visitor tries to save. */
export function useBookmark(id) {
	const { user } = useAuth();
	const [savedFor, setSavedFor] = useState(null), [saving, setSaving] = useState(false), [needsLogin, setNeedsLogin] = useState(false);
	const saved = Boolean(user && id) && savedFor === id;

	useEffect(() => {
		if (!user || !id) return;
		const controller = new AbortController();
		getBookmarks({ signal: controller.signal })
			.then((response) => { if (!controller.signal.aborted && response?.data?.some((item) => (item._id || item.id) === id)) setSavedFor(id); })
			.catch(() => {});
		return () => controller.abort();
	}, [user, id]);
	useEffect(() => onBookmarkChanged(({ scholarshipId, isBookmarked }) => { if (scholarshipId === id) setSavedFor(isBookmarked ? id : null); }), [id]);

	const askToLogIn = () => { setPendingBookmark(id); setNeedsLogin(true); };
	const toggle = async () => {
		if (!user) return askToLogIn();
		if (saving) return;
		setSaving(true);
		try {
			const response = await (saved ? removeBookmark(id) : saveBookmark(id));
			emitBookmarkChanged(id, response.bookmarked ?? !saved);
			toast.success(saved ? "Removed from saved." : "Saved.");
		} catch (error) {
			if (error.response?.status === 401) askToLogIn();
			else toast.error("We couldn’t save that. Please try again.");
		} finally { setSaving(false); }
	};
	return { saved, saving, toggle, needsLogin, closeLogin: () => setNeedsLogin(false) };
}
