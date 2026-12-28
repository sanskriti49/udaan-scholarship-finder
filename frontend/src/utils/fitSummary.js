/** One line that sums up a scheme's conditions for this student. It counts only conditions Udaan could read. */
export function fitHeading({ status, checks = [] }) {
	const met = checks.filter((item) => item.status === "met").length;
	if (status === "known_mismatch") return "May not fit you";
	if (checks.some((item) => item.status === "unlikely")) return "Probably not for you";
	if (status === "potentially_eligible" && met === checks.length) return "Looks like a fit";
	if (!met) return "What it asks for";
	return met === checks.length ? "Matches what we could check" : `You match ${met} of ${checks.length} conditions we found`;
}

/** The saved details that would settle more conditions, as words for a link, or null. */
export function missingDetails(checks = []) {
	if (checks.some((item) => item.status === "unmet")) return null;
	const names = [...new Set(checks.filter((item) => item.status === "ask" && item.name).map((item) => item.name))].slice(0, 2);
	return names.length ? names.map((name) => (name === "disability" ? "disability status" : name)).join(" and ") : null;
}
