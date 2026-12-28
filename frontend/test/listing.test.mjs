import test from "node:test";
import assert from "node:assert/strict";
import { listingOf, versionsNote, checkedOn, wasRemoved } from "../src/utils/listing.js";

test("a response without a listing keeps the stored title, provider and link", () => {
	const view = listingOf({ _id: "a", title: "Scheme", organization: "Dept", applicationLink: "https://example.gov.in/apply", summary: "About" });
	assert.equal(view.cardTitle, "Scheme"); assert.equal(view.provider, "Dept"); assert.equal(view.summary, "About");
	assert.equal(view.action.url, "https://example.gov.in/apply"); assert.equal(view.source, null); assert.equal(view.family, null);
	assert.equal(listingOf({ title: "x", applicationLink: "javascript:alert(1)" }).action, null);
	assert.equal(listingOf(null).title, undefined);
});

test("a translated title keeps the official one beside it", () => {
	const view = listingOf({ title: "ಶುಲ್ಕ", listing: { title: "Fee reimbursement", translated: "machine", summary: null, action: { url: "javascript:1", label: "Open" }, source: { url: "https://ssp.example.gov.in/", site: "SSP" } } });
	assert.equal(view.title, "Fee reimbursement"); assert.equal(view.officialTitle, "ಶುಲ್ಕ"); assert.equal(view.source.site, "SSP"); assert.equal(view.action, null); assert.equal(view.summary, null);
});

test("versions of one scheme are named by how they differ", () => {
	const family = { title: "Scheme", by: "department", versions: [{ id: "a", label: "Art" }, { id: "b", label: "Law" }] };
	const view = listingOf({ _id: "b", title: "Scheme (Law)", listing: { title: "Scheme (Law)", family } });
	assert.equal(view.cardTitle, "Scheme"); assert.equal(view.title, "Scheme (Law)"); assert.deepEqual(view.family.versions.map(item => item.current), [false, true]);
	assert.equal(versionsNote(view.family), "2 versions, one for each department"); assert.equal(versionsNote({ by: null, versions: [1, 2, 3] }), "3 versions");
	assert.equal(listingOf({ listing: { family: { versions: [{ id: "a" }] } } }).family, null);
	assert.equal(checkedOn("not a date"), null);
});

test("a link the daily check found gone is never offered again", () => {
	const removed = ["https://example.gov.in/old.pdf"];
	assert.equal(wasRemoved("https://example.gov.in/old.pdf#page=2", removed), true); assert.equal(wasRemoved("https://example.gov.in/new.pdf", removed), false); assert.equal(wasRemoved(null, removed), false); assert.equal(wasRemoved("https://example.gov.in/old.pdf", undefined), false);
	assert.equal(listingOf({ applicationLink: "https://example.gov.in/dead", listing: { title: "Scheme", action: null } }).action, null);
});
