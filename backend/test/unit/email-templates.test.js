import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { amountText, renderEmail } from "../../src/services/emailTemplates.js";
import { emailService } from "../../src/services/emailService.js";

const now = new Date("2026-12-28T10:00:00Z"), options = { frontendUrl: "https://udaan.example", logoSrc: "cid:udaanLogo", now };
const deadline = "2026-12-31T18:29:59.999Z";
const TYPES = ["INSTANT_MATCH", "STATE_GRANT_UPDATE", "DEADLINE_7_DAYS", "DEADLINE_48_HOURS", "DEADLINE_CHANGED", "SCHOLARSHIP_OPENED", "WEEKLY_DIGEST", "ELIGIBILITY_CHANGED", "SYSTEM"];

test("every email has a plain version, escapes what it shows and attaches the pictures it uses", () => {
	const title = "<script>x</script> & Grant", data = { title, scholarshipTitle: title, message: title, deadline, evidence: { state: title, passedRulesSummary: [title] }, data: { topScholarships: [{ title, organization: title, deadline }], changes: [{ oldRequirement: title, newRequirement: title, profileValue: title }] } };
	for (const type of TYPES) {
		const { subject, html, text, images } = renderEmail(type, data, options);
		assert.ok(subject && text.includes("https://udaan.example/settings?tab=notifications"), type);
		assert.doesNotMatch(html, /<script|undefined|null|NaN/, type); assert.doesNotMatch(text, /undefined|null|NaN/, type);
		const attached = emailService.attachmentsFor(images);
		for (const [, cid] of html.matchAll(/cid:([\w-]+)/g)) { const file = attached.find(item => item.cid === cid); assert.ok(file && fs.existsSync(file.path), `${type} ${cid}`); }
	}
});

test("nothing is made up when a score, an amount or a date is missing", () => {
	const { subject, html } = renderEmail("INSTANT_MATCH", { scholarshipTitle: "Example Grant" }, options);
	assert.doesNotMatch(subject + html, /\d+% |Tuition and Grant|Closes/); assert.match(html, /Amount not published/);
	assert.equal(amountText(8000, "monthly"), "₹8,000 a month"); assert.equal(amountText(0), null); assert.equal(amountText(undefined), null);
	assert.equal(amountText("Up to 100% of fees"), "Up to 100% of fees");
});

test("time left is counted in Indian calendar days, not in the name of the alert", () => {
	const left = (type, at) => renderEmail(type, { scholarshipTitle: "Example Grant", deadline }, { ...options, now: new Date(at) }).subject;
	assert.equal(left("DEADLINE_7_DAYS", "2026-12-28T10:00:00Z"), "Closes in 3 days: Example Grant");
	assert.equal(left("DEADLINE_48_HOURS", "2026-12-29T19:00:00Z"), "Closes tomorrow: Example Grant");
	assert.equal(left("DEADLINE_48_HOURS", "2026-12-31T04:00:00Z"), "Closes today: Example Grant");
});

test("the weekly list opens each scheme, starts with the first to close and claims a fit only for a saved profile", () => {
	const topScholarships = [{ title: "Later & More", deadline: "2027-01-20T18:29:59Z" }, { title: "Sooner", deadline, amount: 50000, amountPeriod: "yearly" }];
	const { html, subject } = renderEmail("WEEKLY_DIGEST", { data: { topScholarships } }, options);
	assert.equal(subject, "2 scholarships to look at this week"); assert.ok(html.indexOf(">Sooner<") < html.indexOf(">Later &amp; More<"));
	assert.match(html, /search=Later%20%26%20More/); assert.match(html, /₹50,000 a year/); assert.match(html, /Your details fit/);
	assert.doesNotMatch(renderEmail("WEEKLY_DIGEST", { data: { topScholarships, personalized: false } }, options).html, /Your details fit/);
});

test("an opening names the last date, and several open in one message", () => {
	const single = renderEmail("SCHOLARSHIP_OPENED", { scholarshipTitle: "Example Grant", deadline, link: "/scholarships/example", data: { openings: ["a"], renewalOnly: true } }, options);
	assert.equal(single.subject, "Now open: Example Grant"); assert.match(single.text, /until 31 December 2026\. This is only for students renewing it\./); assert.match(single.html, /udaan\.example\/scholarships\/example/);
	const many = renderEmail("SCHOLARSHIP_OPENED", { link: "/saved", data: { openings: ["a", "b", "c"], topScholarships: [{ title: "A", deadline }, { title: "B", deadline }] } }, options);
	assert.equal(many.subject, "3 scholarships you saved are open"); assert.match(many.text, /Here are 2 of them/); assert.match(many.html, /udaan\.example\/saved/);
});
