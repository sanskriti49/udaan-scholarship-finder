import { useEffect, useState } from "react";

/** Reads the one-time code from an emailed link, then takes it out of the address bar so it is not left in the history or in a screenshot. */
export function useLinkToken() {
	const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token"));
	useEffect(() => { if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search); }, []);
	return token;
}
