import { test } from "node:test";
import assert from "node:assert/strict";
import { agreesWithOriginal, translateToEnglish, translationKey } from "../../src/catalogue/englishTitle.js";
import { assembleCatalogue, createCatalogueIndex } from "../../src/catalogue/catalogueIndex.js";
import { rankDiscovery } from "../../src/engine/discoveryRanking.js";

const now = new Date("2026-08-01T00:00:00Z");
let count = 0;
const scheme = (title, organization, extra = {}) => ({ _id: (++count).toString(16).padStart(24, "0"), title, organization, state: "All India", sourceType: "Government", rules: [], verified: true, authorityTier: 1,
	primarySourceId: "nsp", freshness: { lastVerifiedAt: "2026-07-31T00:00:00Z" }, officialLinks: { listingUrl: "https://scholarships.gov.in/All", detailUrl: "https://scholarships.gov.in/All" }, applicationLink: "https://scholarships.gov.in/ApplicationForm/", ...extra });
const mahadbt = (title, organization, page) => scheme(title, organization, { state: "Maharashtra", primarySourceId: "mahadbt", applicationLink: `https://mahadbt.maharashtra.gov.in/SchemeData?str=${page}`, officialLinks: { detailUrl: "https://mahadbt.maharashtra.gov.in/", guidelinesUrl: `https://mahadbt.maharashtra.gov.in/SchemeData?str=${page}` } });
const aicte = title => scheme(title, "All India Council for Technical Education", { primarySourceId: "aicte", applicationLink: "https://scholarships.gov.in/Students", officialLinks: { detailUrl: "https://www.aicte.gov.in/schemes" } });
const ssp = (title, organization) => scheme(title, organization, { state: "Karnataka", primarySourceId: "ssp", description: title, applicationLink: "https://ssp.karnataka.gov.in/Schemes.aspx", officialLinks: { detailUrl: "https://ssp.karnataka.gov.in/Schemes.aspx" } });
const ST_TITLE = "ಪರಿಶಿಷ್ಟ ಪಂಗಡದ ವಿದ್ಯಾರ್ಥಿಗಳಿಗೆ ಮೆಟ್ರಿಕ್ ನಂತರದ ವಿದ್ಯಾರ್ಥಿವೇತನ";
const items = [
	scheme("AICTE - Pragati Scholarship Scheme For Girl Students (Technical Degree)", "All India Council For Technical Education", { level: "UG" }),
	scheme("AICTE - Pragati Scholarship Scheme For Girl Students (Technical Diploma)", "All India Council For Technical Education", { level: "Diploma" }),
	aicte("PRAGATI SCHOLARSHIP"),
	mahadbt("Rajarshi Shahu Shikshan Shulkh Shishyavrutti Yojna(EBC)", "Directorate of Art", "1"),
	mahadbt("Rajarshi Shahu Shikshan Shulkh Shishyavrutti Yojna(EBC)", "Directorate of Technical Education", "2"),
	mahadbt("Payment of Tuition Fees to OBC Girls", "OBC Welfare Department", "3"),
	mahadbt("Tuition Fees to OBC Students", "OBC Welfare Department", "4"),
	mahadbt("Tuition Fees to SBC Students", "OBC Welfare Department", "5"),
	ssp(ST_TITLE, "ತಾಂತ್ರಿಕ ಶಿಕ್ಷಣ ಇಲಾಖೆ"),
	scheme("Post Matric Scholarship For Students With Disabilities", "Department of Empowerment"),
];
const english = new Map([[translationKey(ST_TITLE), "Post Matric Scholarship for Scheduled Tribe students"]]);
const view = assembleCatalogue(items, { english, now });
const titles = query => { const { scores } = view.search(query); return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => view.document(id).title); };

test("a wording that changes who can apply is rejected, and official terms are settled first", async () => {
	assert.equal(agreesWithOriginal(ST_TITLE, "Post Matric Scholarship for Scheduled Caste students"), false);
	assert.equal(agreesWithOriginal(ST_TITLE, "Post Matric Scholarship for Scheduled Tribe students"), true);
	assert.equal(agreesWithOriginal("2.5 ಲಕ್ಷಕ್ಕೂ ಕಡಿಮೆ", "above 2.5 lakh"), false);
	assert.equal(agreesWithOriginal("2.5 ಲಕ್ಷಕ್ಕೂ ಕಡಿಮೆ", "below 25 lakh"), false);
	const sent = [], wrong = async ({ text }) => { sent.push(text); return { translatedText: "Scholarship for Scheduled Caste students", provider: "test" }; };
	assert.equal(await translateToEnglish(ST_TITLE, wrong), null);
	assert.ok(sent[0].includes("Scheduled Tribe"));
});

test("listings of one scheme share one place and stay individually reachable", () => {
	assert.equal(view.size, 10); assert.equal(view.families, 6);
	const [degree, diploma, own, art, technical, girls, obc, sbc] = items.map(item => view.entry(item._id));
	assert.equal(degree.family, diploma.family); assert.deepEqual(degree.family.versions.map(item => item.label).sort(), ["Degree", "Diploma"]);
	assert.deepEqual(view.represents(own.record.id).sort(), [degree.record.id, diploma.record.id].sort());
	assert.equal(view.present(items[0]).listing.alsoListed[0].site, "AICTE");
	assert.equal(art.family, technical.family); assert.equal(art.family.by, "department");
	assert.equal(obc.family, sbc.family); assert.notEqual(obc.family, girls.family);
	assert.equal(view.present(items[0]).title, items[0].title);
	const { shared } = view.present(items[0]).listing.family, labels = view.present(items[0]).listing.conditions.map(item => item.label);
	assert.ok(shared.length > 0 && shared.every(label => labels.includes(label)));
	assert.ok(!shared.some(label => /undergraduate|diploma|degree/i.test(label)), "one version's level is not a rule for the whole scheme");
});

test("every entry says where it was read and never calls a listing page an application form", () => {
	for (const item of items) { const { source, action } = view.present(item).listing; assert.ok(source.url && source.site && source.checkedAt); assert.ok(action.url && action.label); }
	const karnataka = view.present(items[8]).listing, national = view.present(items[0]).listing;
	assert.equal(karnataka.action.kind, "portal"); assert.doesNotMatch(karnataka.action.label, /apply/i);
	assert.equal(national.action.label, "Apply on National Scholarship Portal"); assert.equal(national.action.find, items[0].title);
	assert.equal(karnataka.title, "Post Matric Scholarship for Scheduled Tribe students"); assert.equal(karnataka.translated, "machine"); assert.equal(karnataka.summary, null);
});

test("a link that no longer exists is replaced by the scheme's working page", () => {
	const gone = scheme("Sant Ravidas Scheme", "Labour Department", { applicationLink: "https://www.uplmis.in/Guest/frm_createlogin_forlabs.aspx", officialLinks: { detailUrl: "https://www.myscheme.gov.in/schemes/srspy", guidelinesUrl: "https://facilities.aicte-india.org/downloads/APF%20Scheme%20Guidlines.pdf" } });
	const { action, source } = assembleCatalogue([gone], { now }).present(gone).listing;
	assert.equal(action.url, "https://www.myscheme.gov.in/schemes/srspy"); assert.equal(action.kind, "portal"); assert.equal(source.rules, null);
	assert.equal(gone.applicationLink, "https://www.uplmis.in/Guest/frm_createlogin_forlabs.aspx");
});

test("search reads facts, tolerates typing mistakes and leaves out contradictions", () => {
	assert.equal(titles("ST karnataka")[0], ST_TITLE);
	assert.ok(!titles("obc maharashtra").some(title => /SBC|Karnataka/.test(title)));
	assert.ok(titles("pragti scholrship").every(title => /pragati/i.test(title)));
	assert.deepEqual(view.search("pragti").corrected, [{ from: "pragti", to: "pragati" }]);
	assert.ok(titles("disabled").every(title => /Disabilities/.test(title)));
	assert.ok(titles("girls").every(title => /girl|pragati/i.test(title)));
	assert.equal(titles("zzzz").length, 0);
	assert.ok(view.search("girls in Karnataka").understood.includes("Karnataka"));
});

test("ranking counts schemes, not listings, and the version that fits leads", () => {
	const all = rankDiscovery(items, { status: "all", limit: 4, now, catalogue: view });
	const separate = items.filter(item => view.represents(item._id)[0] === item._id).length;
	assert.equal(separate, 9); assert.ok(all.total < separate); assert.equal(all.totalPages, Math.ceil(all.total / 4));
	const diploma = rankDiscovery(items, { status: "all", limit: 20, now, catalogue: view, profile: { educationLevel: "Diploma", gender: "Female", state: "Uttar Pradesh" } });
	assert.equal(diploma.data.find(item => /Pragati/.test(item.title)).title, items[1].title);
	const st = diploma.data.find(item => item.title === ST_TITLE);
	assert.equal(st.discovery.status, "known_mismatch");
	assert.ok(rankDiscovery(items, { status: "all", limit: 20, now }).total === items.length);
});

test("the view is built once, survives failures and never writes to a scholarship", async () => {
	const saved = []; let loads = 0, changes = 0;
	const options = { catalogue: { snapshotVersions: async () => new Map(), snapshots: async () => [] }, loadLinkChecks: async () => [], loadEnglish: async () => new Map(saved.map(row => [row.key, row.english])), saveEnglish: async row => { saved.push(row); }, fingerprint: async () => "same",
		translate: async ({ text }) => ({ translatedText: /Scheduled Tribe/.test(text) ? "Post Matric Scholarship for Scheduled Tribe students" : "Department of Technical Education", provider: "test", sourceLanguage: "kn" }), onChange: () => { changes++; }, logger: { warn() {} }, now: () => now.getTime() };
	const before = JSON.stringify(items), index = createCatalogueIndex({ ...options, loadSchemes: async () => { loads++; return items; } });
	const [a, b] = await Promise.all([index.get(), index.get()]);
	assert.equal(a, b); assert.equal(loads, 1);
	await index.settled();
	assert.equal(saved.length, 2); assert.equal(changes, 1);
	assert.equal((await index.get()).entry(items[8]._id).translated, "machine");
	assert.equal(JSON.stringify(items), before);
	const broken = createCatalogueIndex({ ...options, loadSchemes: async () => { throw new Error("offline"); } });
	assert.equal(await broken.get(), null);
	assert.equal(await createCatalogueIndex({ ...options, loadSchemes: async () => [] }).get(), null);
});
