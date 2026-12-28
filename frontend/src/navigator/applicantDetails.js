/** The applicant details a question can use, and how they move between the page, the run and the saved profile. */
import { answered, EMPTY_FORM, FIELD_LABELS, describeField, formErrors, fromApplicant, toApplicant } from "./discovery/discoveryFields.js";

export const DETAIL_FIELDS = ["educationLevel", "stream", "studyYear", "state", "casteCategory", "familyIncome", "gender", "percentage", "cgpa", "hasDisability", "isMinority"];
/** The details most schemes decide on, in the order worth adding. */
export const ESSENTIALS = ["educationLevel", "state", "casteCategory", "familyIncome"];
export const OUTDATED_AFTER_DAYS = 180;
export const WHY = {
	educationLevel: "Every scheme is for a certain level of study.",
	stream: "Some schemes only cover certain courses.",
	studyYear: "Many schemes only take first-year students.",
	state: "State schemes are only for residents of that state.",
	casteCategory: "Some schemes are reserved for certain categories.",
	familyIncome: "Most schemes have a family income limit.",
	gender: "Some schemes are only for girls or women.",
	percentage: "Merit schemes ask for minimum marks.",
	cgpa: "Some colleges and schemes ask for a minimum CGPA.",
	hasDisability: "Some schemes are reserved for students with a disability.",
	isMinority: "Some schemes are only for minority communities.",
};
export const SOURCE_TEXT = { saved: "From your profile", entered: "Added for this question", answered: "You told us just now", question: "From your question" };

const pick = (value) => Object.fromEntries(DETAIL_FIELDS.map((field) => [field, value[field] ?? ""]));
export const EMPTY_DETAILS = Object.freeze(pick(EMPTY_FORM));
export const detailsFrom = (record, isState) => pick(fromApplicant(record, isState));
export const runProfile = (details) => toApplicant({ ...EMPTY_FORM, ...pick(details) });
export const detailErrors = (details) => formErrors({ ...EMPTY_FORM, ...pick(details) });
export const detailCount = (details) => answered({ ...EMPTY_FORM, ...pick(details) });
export const missingDetails = (details, fields = DETAIL_FIELDS) => fields.filter((field) => details[field] === "");
export function detailText(field, details) {
	const value = runProfile(details)[field];
	return value === undefined ? "" : describeField(field, value);
}
export const detailLabel = (field) => FIELD_LABELS[field];

const ALIASES = { stream: "courseStream", casteCategory: "caste_category", familyIncome: "income" };
/** Saving keeps every answer given, and clears only an answer the applicant removed from what was saved. */
export function profileUpdate(details, saved = EMPTY_DETAILS) {
	const update = runProfile(details);
	for (const field of DETAIL_FIELDS) if (details[field] === "" && saved[field] !== "") {
		update[field] = null;
		if (ALIASES[field]) update[ALIASES[field]] = null;
	}
	return update;
}

/** The card shows everything it knows, so what is sent is exactly what the applicant can see. */
export function runRequest({ details, saved, status, use }) {
	if (!use) return { profile: {}, useSavedProfile: false };
	const removed = DETAIL_FIELDS.some((field) => details[field] === "" && saved[field] !== "");
	// Until the profile has loaded, the server reads it, so nothing saved is lost to a slow connection.
	return { profile: runProfile(details), useSavedProfile: status !== "ready" || !removed };
}

export function savedNote(savedAt, now = Date.now()) {
	const time = Date.parse(savedAt ?? "");
	if (!Number.isFinite(time)) return { text: "Saved in your profile", old: false };
	const text = new Date(time).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
	return { text: `Saved in your profile, updated ${text}`, old: now - time > OUTDATED_AFTER_DAYS * 86400000 };
}

/** "What can I get?" questions depend entirely on the applicant's details. */
export const asksEligibility = (goal) => /\b(eligib\w*|qualif\w*|(?:can|should|could) i (?:get|apply)|suit(?:s|able)? (?:me|for me)|for (?:me|someone like me))\b/i.test(goal);
