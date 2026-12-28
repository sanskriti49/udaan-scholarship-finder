import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_DETAILS, asksEligibility, detailErrors, detailsFrom, missingDetails, profileUpdate, runProfile, runRequest, savedNote } from "../src/navigator/applicantDetails.js";
import { isHomeState } from "../src/utils/indianStates.js";

const saved = detailsFrom({ educationLevel: "UG", stream: "Engineering", state: "Karnataka", casteCategory: "SC", familyIncome: 180000, gender: "Female", percentage: 82 }, isHomeState);
const request = (patch = {}) => runRequest({ details: saved, saved, status: "ready", use: true, ...patch });

test("every saved detail is sent with a question, as the values the server understands", () => {
	const { profile, useSavedProfile } = request();
	assert.equal(useSavedProfile, true);
	assert.equal(profile.educationLevel, "UG"); assert.equal(profile.state, "Karnataka"); assert.equal(profile.casteCategory, "SC");
	assert.equal(profile.familyIncome, 180000); assert.equal(profile.percentage, 82); assert.equal(profile.gender, "Female");
});

test("an edit on the card replaces the saved answer, and zero income is an answer", () => {
	assert.equal(request({ details: { ...saved, state: "Kerala" } }).profile.state, "Kerala");
	assert.equal(request({ details: { ...saved, familyIncome: "0" } }).profile.familyIncome, 0);
});

test("a removed detail is not read back from the saved profile", () => {
	const result = request({ details: { ...saved, casteCategory: "" } });
	assert.equal(result.useSavedProfile, false); assert.equal(result.profile.casteCategory, undefined); assert.equal(result.profile.state, "Karnataka");
});

test("a profile that has not loaded is left for the server to read, never dropped", () => {
	assert.deepEqual(request({ details: EMPTY_DETAILS, saved: EMPTY_DETAILS, status: "loading" }), { profile: {}, useSavedProfile: true });
	assert.equal(request({ details: { ...EMPTY_DETAILS, state: "Goa" }, saved: EMPTY_DETAILS, status: "error" }).useSavedProfile, true);
});

test("switching details off sends none of them", () => assert.deepEqual(request({ use: false }), { profile: {}, useSavedProfile: false }));

test("saving clears only answers the student removed", () => {
	const update = profileUpdate({ ...saved, familyIncome: "", state: "Goa" }, saved);
	assert.equal(update.familyIncome, null); assert.equal(update.income, null); assert.equal(update.state, "Goa"); assert.ok(!("cgpa" in update));
	assert.deepEqual(profileUpdate(EMPTY_DETAILS), runProfile(EMPTY_DETAILS));
});

test("impossible values are explained, and gaps are listed", () => {
	assert.ok(detailErrors({ ...saved, percentage: "140" }).percentage); assert.deepEqual(detailErrors(saved), {});
	assert.deepEqual(missingDetails(saved).sort(), ["cgpa", "hasDisability", "isMinority", "studyYear"]);
});

test("old saved details are flagged, and eligibility questions are recognised", () => {
	const now = Date.parse("2026-12-01T00:00:00Z");
	assert.equal(savedNote("2026-11-20T00:00:00Z", now).old, false); assert.equal(savedNote("2026-01-20T00:00:00Z", now).old, true); assert.equal(savedNote(null).old, false);
	assert.ok(asksEligibility("Help me find scholarships I'm eligible for.")); assert.ok(!asksEligibility("When does NSP open?"));
});
