import { useCallback, useEffect, useRef, useState } from "react";
import { getUserProfile, updateUserProfile } from "../services/scholarshipService";
import { isHomeState } from "../utils/indianStates";
import { detailsFrom, EMPTY_DETAILS, profileUpdate, runRequest } from "./applicantDetails";

/**
 * The applicant's details for this visit. They start from the saved profile and stay in place while
 * a question is asked, researched and refined.
 */
export default function useApplicant({ signedIn, initial = null }) {
	const [details, setDetails] = useState(initial ?? EMPTY_DETAILS);
	const [saved, setSaved] = useState(EMPTY_DETAILS);
	const [savedAt, setSavedAt] = useState(null);
	const [status, setStatus] = useState(signedIn ? "loading" : "guest");
	const [use, setUse] = useState(true);
	const [saving, setSaving] = useState(false);
	const live = useRef(true), edits = useRef(initial ? Object.fromEntries(Object.entries(initial).filter(([, value]) => value !== "")) : {});

	const accept = useCallback((record) => {
		const stored = detailsFrom(record, isHomeState);
		setSaved(stored);
		setSavedAt(record?.updatedAt ?? null);
		// A profile that arrives late never overwrites something already entered.
		setDetails({ ...stored, ...edits.current });
		setStatus("ready");
	}, []);
	const load = useCallback(() => {
		if (!signedIn) return;
		getUserProfile()
			.then((response) => live.current && accept(response?.data))
			.catch(() => live.current && setStatus("error"));
	}, [accept, signedIn]);
	useEffect(() => {
		live.current = true;
		load();
		return () => { live.current = false; };
	}, [load]);

	/** Uses the details for this visit, and keeps them on the profile when asked to. */
	const update = async (next, { keep = false } = {}) => {
		edits.current = Object.fromEntries(Object.entries(next).filter(([field, value]) => value !== saved[field] || field in edits.current));
		setDetails(next);
		setUse(true);
		if (!keep || !signedIn) return true;
		setSaving(true);
		try {
			const response = await updateUserProfile(profileUpdate(next, saved));
			edits.current = {};
			if (live.current) accept(response?.data ?? { ...next, updatedAt: new Date().toISOString() });
			return true;
		} catch {
			return false;
		} finally {
			if (live.current) setSaving(false);
		}
	};

	return { details, saved, savedAt, status, use, setUse, saving, update,
		reload: () => { setStatus("loading"); load(); },
		request: () => runRequest({ details, saved, status, use }) };
}
