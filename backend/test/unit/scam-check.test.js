import test from "node:test";
import assert from "node:assert/strict";
import { TrustVerificationService, schemeNamedIn } from "../../src/services/trustVerificationService.js";

const schemes = [
	{ _id: "1", slug: "post-matric", title: "Post Matric Scholarship for SC Students", organization: "Ministry of Social Justice", sourceUrl: "https://scholarships.gov.in/x" },
	{ _id: "2", slug: "tata-pankh", title: "Tata Capital Pankh Scholarship Programme", organization: "Tata Capital", sourceUrl: "https://www.tatacapital.com/pankh" },
];
const service = new TrustVerificationService({ loadSchemes: async () => schemes });
const check = (input) => service.analyzeLinkOrText(input);
const types = (result) => result.findings.map((finding) => finding.type);

test("asking for money is high risk even when the message names a scheme we list", async () => {
	for (const text of [
		"Scholarship selected. Pay ₹500 to abc@okicici",
		"Tata Capital Pankh Scholarship Programme: pay ₹ 499 registration fee today",
		"Post Matric Scholarship for SC Students. Pay rs. 500 now",
		"Your scholarship is ready. Send Rs 250/- to 98765@ptsbi",
		"छात्रवृत्ति के लिए पंजीकरण शुल्क 500 भेजें",
		"Apply at https://scholarships.gov.in and pay ₹ 500 processing fee",
		"PM Yojana selected you. Share the OTP to release your money",
	]) {
		const result = await check({ text });
		assert.equal(result.verdict, "HIGH_RISK_SUSPICIOUS", text);
		assert.ok(result.score < 40, text);
		assert.ok(result.findings.every((finding) => finding.type !== "DB_RECORD_MATCH" || finding.severity !== "positive"), text);
	}
});

test("an official link sent together with a fee request is still high risk", async () => {
	const result = await check({ url: "https://scholarships.gov.in", text: "pay ₹ 500 processing fee" });
	assert.equal(result.verdict, "HIGH_RISK_SUSPICIOUS");
});

test("official notices that warn about fees and OTPs are not called scams", async () => {
	for (const text of [
		"There is no application fee. Apply at https://scholarships.gov.in before 31 October.",
		"Never share your OTP with anyone. Apply on scholarships.gov.in",
		"You do not have to pay any registration fee for this scheme.",
		"Students get ₹25,000 a year. Family income up to Rs 2,50,000.",
	]) {
		const result = await check({ text });
		assert.notEqual(result.verdict, "HIGH_RISK_SUSPICIOUS", `${text} ${types(result)}`);
	}
});

test("addresses that imitate an official one are caught", async () => {
	for (const [url, type] of [
		["https://scholarships.gov.in.apply-now.com", "LOOKALIKE_ADDRESS"],
		["https://nsp-gov.in/login", "LOOKALIKE_ADDRESS"],
		["https://scholarships.gov.in@evil.example/apply", "HIDDEN_ADDRESS"],
		["http://103.21.4.7/nsp", "NUMERIC_ADDRESS"],
		["http://pm-scholarship-yojana2025.online/apply", "SUSPICIOUS_TLD"],
		["https://pm-yojana-form.blogspot.com", "FREE_HOSTING_SERVICE"],
	]) {
		const result = await check({ url });
		assert.equal(result.verdict, "HIGH_RISK_SUSPICIOUS", url);
		assert.ok(types(result).includes(type), `${url} ${types(result)}`);
	}
});

test("a link inside a message is checked too", async () => {
	const result = await check({ text: "Apply today for the PM scholarship: www.scholarships-gov.in/apply" });
	assert.equal(result.verdict, "HIGH_RISK_SUSPICIOUS");
	assert.ok(types(result).includes("LOOKALIKE_ADDRESS"));
	assert.equal(result.domain, "www.scholarships-gov.in");
});

test("a form or short link alone is a warning, not proof of a scam", async () => {
	for (const [url, type] of [["https://docs.google.com/forms/d/e/abc/viewform", "FREE_HOSTING_SERVICE"], ["https://forms.gle/abc", "FREE_HOSTING_SERVICE"], ["https://bit.ly/3xyz", "SHORT_LINK"]]) {
		const result = await check({ url });
		assert.equal(result.verdict, "UNVERIFIED_THIRD_PARTY", url);
		assert.ok(types(result).includes(type));
	}
	assert.ok(!types(await check({ url: "https://docs.google.com/document/d/1" })).includes("FREE_HOSTING_SERVICE"));
});

test("each kind of real website is described as what it is", async () => {
	for (const [url, verdict] of [
		["https://scholarships.gov.in", "VERIFIED_OFFICIAL"], ["scholarships.gov.in", "VERIFIED_OFFICIAL"],
		["https://www.iitb.ac.in", "VERIFIED_EDUCATION"], ["https://www.aicte-india.org/schemes", "VERIFIED_EDUCATION"],
		["https://www.tatatrusts.org", "VERIFIED_CSR"], ["https://tatacapital.com/other", "VERIFIED_CSR"],
		["https://some-blog.com/scholarship", "UNVERIFIED_THIRD_PARTY"],
	]) assert.equal((await check({ url })).verdict, verdict, url);
	const insecure = await check({ url: "http://scholarships.gov.in" });
	assert.equal(insecure.verdict, "VERIFIED_OFFICIAL");
	assert.ok(insecure.score < 98 && types(insecure).includes("INSECURE_PROTOCOL"));
});

test("one shared word never matches a scheme", () => {
	assert.equal(schemeNamedIn("Get a scholarship for students now", schemes), null);
	assert.equal(schemeNamedIn("Tata motors is hiring", schemes), null);
	assert.equal(schemeNamedIn("news about the tata capital pankh scholarship", schemes)?._id, "2");
	assert.equal(schemeNamedIn("post matric scholarship for sc students is open", schemes)?._id, "1");
});

test("unreadable input and a failed catalogue read still give a careful answer", async () => {
	const down = new TrustVerificationService({ loadSchemes: async () => { throw new Error("down"); } });
	assert.equal((await down.analyzeLinkOrText({ url: "https://" })).verdict, "UNVERIFIED_THIRD_PARTY");
	assert.equal((await down.analyzeLinkOrText({ url: "pay registration fee ₹500" })).verdict, "HIGH_RISK_SUSPICIOUS");
	const started = performance.now();
	await down.analyzeLinkOrText({ text: "a.".repeat(5000) });
	await down.analyzeLinkOrText({ text: "pay ".repeat(2500) });
	await down.analyzeLinkOrText({ text: "no application ".repeat(660) });
	await down.analyzeLinkOrText({ text: "a-".repeat(5000) + "@" });
	assert.ok(performance.now() - started < 1500, "long messages must stay fast");
});
