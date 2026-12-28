import { officialPortalAdapters } from "./adapters/officialPortals.js";
import { nspSchemeListAdapter } from "./adapters/nspSchemeList.js";
import { nspAnnouncementsAdapter } from "./adapters/nspAnnouncements.js";
import { guidelinePdfAdapter } from "./adapters/guidelinePdf.js";
import { jsonFeedAdapter } from "./adapters/jsonFeed.js";
import { mahadbtListingAdapter } from "./adapters/mahadbtListing.js";
import { mahadbtGuidelineAdapter } from "./adapters/mahadbtGuideline.js";

export const ADAPTERS = {
	...Object.fromEntries(officialPortalAdapters.map((a) => [a.id, a])),
	[nspSchemeListAdapter.id]: nspSchemeListAdapter,
	[nspAnnouncementsAdapter.id]: nspAnnouncementsAdapter,
	[guidelinePdfAdapter.id]: guidelinePdfAdapter,
	[jsonFeedAdapter.id]: jsonFeedAdapter,
	[mahadbtListingAdapter.id]: mahadbtListingAdapter,
	[mahadbtGuidelineAdapter.id]: mahadbtGuidelineAdapter,
};

const JSON_MAPPING_TEMPLATE = (namespace) => ({
	itemsPath: "schemes",
	namespace,
	fields: {
		title: "title",
		organization: "department",
		academicYear: "academicYear",
		opensAt: "opensAt",
		closesAt: "closesAt",
		guidelinesUrl: "guidelinesUrl",
		applyUrl: "applyUrl",
		category: "category",
		level: "level",
		state: "state",
		gender: "gender",
		tags: "tags",
		casteGroups: "casteGroups",
		familyIncomeMax: "familyIncomeMax",
		amountValue: "amountValue",
		amountPeriod: "amountPeriod",
		description: "description",
	},
});

const mySchemeEntries = (...slugs) => slugs.map((slug) => ({
	url: `https://www.myscheme.gov.in/api/apisetu/schemes?slug=${slug}&lang=en`,
	adapter: "myScheme", role: "listing", optional: true,
}));

export const SOURCE_REGISTRY = [
	{
		id: "nsp_central_sector",
		name: "National Scholarship Portal (Government of India)",
		publisher: "Ministry of Electronics & Information Technology / NIC",
		sourceType: "Government",
		authorityTier: 1,
		priority: 10,
		enabled: true,
		strategy: "auto",
		ingestionStatus: "ready",
		allowedDomains: ["scholarships.gov.in"],
		entries: [
			{ url: "https://scholarships.gov.in/All-Scholarships", adapter: "nspSchemeList", role: "listing", waitForSelector: ".accordion-body h6" },
			{ url: "https://scholarships.gov.in/", adapter: "nspAnnouncements", role: "announcements", optional: true },
		],
		followUps: { adapter: "guidelinePdf", maxPerRun: 40 },
		minExpectedSchemes: 10,
		cadenceHours: 24,
		staleAfterHours: 72,
		missingRunsBeforeReview: 3,
		rateLimit: { minIntervalMs: 2500 },
		legacyAliases: {
			"nsp-central-sector-scheme":
				"nsp:department-of-higher-education:pm-usp-central-sector-scheme-of-scholarship-for-college-and-university-students-csss",
			"aicte-pragati-girls-ug":
				"nsp:all-india-council-for-technical-education:aicte-pragati-scholarship-scheme-for-girl-students-technical-degree",
			"aicte-pragati-girls-diploma":
				"nsp:all-india-council-for-technical-education:aicte-pragati-scholarship-scheme-for-girl-students-technical-diploma",
			"aicte-saksham-pwd-ug":
				"nsp:all-india-council-for-technical-education:aicte-saksham-scholarship-scheme-for-specially-abled-student-technical-degree",
			"aicte-saksham-pwd-diploma":
				"nsp:all-india-council-for-technical-education:aicte-saksham-scholarship-scheme-for-specially-abled-student-technical-diploma",
			"aicte-swanath-ug":
				"nsp:all-india-council-for-technical-education:aicte-swanath-scholarship-scheme-technical-degree",
			"ugc-ishan-uday-ner": "nsp:ugc:ishan-uday-special-scholarship-scheme-for-ner",
			"top-class-education-sc":
				"nsp:department-of-social-justice-and-empowerment:central-sector-scholarship-of-top-class-education-for-sc-students",
		},
	},
	{
		id: "up_state_scholarship",
		name: "Uttar Pradesh Scholarship and Fee Reimbursement Online System",
		publisher: "Social Welfare / Backward Classes Welfare Department, Government of Uttar Pradesh",
		sourceType: "Government",
		authorityTier: 1,
		priority: 15,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "dynamic",
		state: "UP",
		allowedDomains: ["scholarship.up.gov.in", "up.gov.in", "myscheme.gov.in", "backwardwelfareup.gov.in", "upbocw.in", "uplmis.in"],
		fallbackEntries: mySchemeEntries("gpmsup", "obcpms", "pmcup", "mpss", "srspy"),
		http: { timeoutMs: 10000, retries: 1 },
		entries: [
			{ url: "https://scholarship.up.gov.in/", adapter: "upPortal", role: "listing", waitForSelector: "h5" },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("up-state"),
		minExpectedSchemes: 1,
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		id: "mahadbt_state_scholarship",
		name: "MahaDBT Aaple Sarkar State Scholarship Portal (Government of Maharashtra)",
		publisher: "Higher & Technical Education / Social Justice Department, Government of Maharashtra",
		sourceType: "Government",
		authorityTier: 1,
		priority: 20,
		enabled: true,
		strategy: "auto",
		ingestionStatus: "ready",
		state: "Maharashtra",
		allowedDomains: ["mahadbt.maharashtra.gov.in", "mahadbt2.maharashtra.gov.in", "maharashtra.gov.in"],
		entries: [
			{ url: "https://mahadbt.maharashtra.gov.in/", adapter: "mahadbtListing", role: "listing", waitForSelector: '.resp-tabs-container.hor_1 a[href*="/SchemeData/SchemeData?"]' },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("mahadbt-state"),
		minExpectedSchemes: 10,
		followUps: { adapter: "mahadbtGuideline", maxPerRun: 60 },
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		id: "karnataka_ssp_scholarship",
		name: "State Scholarship Portal (Government of Karnataka)",
		publisher: "Social Welfare / Backward Classes Welfare Department, Government of Karnataka",
		sourceType: "Government",
		authorityTier: 1,
		priority: 25,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "auto",
		allowNetworkRendering: true,
		state: "Karnataka",
		allowedDomains: ["ssp.karnataka.gov.in", "ssp.postmatric.karnataka.gov.in", "karnataka.gov.in", "kar.nic.in", "myscheme.gov.in"],
		fallbackEntries: mySchemeEntries("pdos", "vfas"),
		http: { timeoutMs: 10000, retries: 1 },
		entries: [
			{ url: "https://ssp.karnataka.gov.in/Schemes.aspx", adapter: "karnatakaPortal", role: "listing", waitForSelector: ".scheme-li[data-scheme-id]" },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("karnataka-ssp"),
		minExpectedSchemes: 10,
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		id: "wb_svmcm_scholarship",
		name: "SVMCM - Government myScheme catalogue (West Bengal)",
		publisher: "Department of Higher Education, Government of West Bengal",
		sourceType: "Government",
		authorityTier: 2,
		priority: 30,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "static",
		ingestionNote: "Official government catalogue fallback; the state portal is currently unreachable. Live application dates are not inferred.",
		state: "West Bengal",
		allowedDomains: ["svmcm.wbhed.gov.in", "wb.gov.in", "myscheme.gov.in"],
		entries: [
			{ url: "https://www.myscheme.gov.in/api/apisetu/schemes?slug=svmcms&lang=en", adapter: "myScheme", role: "listing" },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("wb-svmcm"),
		minExpectedSchemes: 1,
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		id: "bihar_pms_scholarship",
		name: "Bihar Post Matric Scholarship Portal (Government of Bihar)",
		publisher: "Education Department / BC & EBC Welfare, Government of Bihar",
		sourceType: "Government",
		authorityTier: 1,
		priority: 35,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "static",
		state: "Bihar",
		allowedDomains: ["pmsonline.bihar.gov.in", "pmsonline.bih.nic.in", "bihar.gov.in"],
		entries: [
			{ url: "https://pmsonline.bihar.gov.in/", adapter: "biharPortal", role: "listing" },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("bihar-pms"),
		minExpectedSchemes: 1,
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		id: "dst_inspire_scholarship",
		name: "Department of Science & Technology - INSPIRE (Government of India)",
		publisher: "Ministry of Science and Technology, Government of India",
		sourceType: "Government",
		authorityTier: 1,
		priority: 40,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "dynamic",
		state: "All India",
		allowedDomains: ["online-inspire.gov.in", "dst.gov.in"],
		entries: [
			{ url: "https://online-inspire.gov.in/Account/INSPIREProgramme", adapter: "inspirePortal", role: "listing" },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("dst-inspire"),
		minExpectedSchemes: 1,
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		id: "aicte_ugc_national",
		name: "AICTE Student Scholarships and Fellowships",
		publisher: "All India Council for Technical Education",
		sourceType: "Institution",
		authorityTier: 2,
		priority: 45,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "static",
		state: "All India",
		allowedDomains: ["aicte.gov.in", "aicte-india.org", "scholarships.gov.in", "ugc.gov.in", "ugc.ac.in", "myscheme.gov.in"],
		fallbackEntries: mySchemeEntries("pgssgategpatqsaicte"),
		http: { timeoutMs: 10000, retries: 1 },
		entries: [
			{ url: "https://www.aicte.gov.in/schemes/students-development-schemes", adapter: "aictePortal", role: "listing", waitForSelector: ".schemeListItem" },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("national-councils"),
		minExpectedSchemes: 5,
		followUps: { adapter: "guidelinePdf", maxPerRun: 10 },
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		// Hand-checked records only. myScheme keeps replaced, ended and mistyped entries, so new
		// slugs are added one by one. INGESTION.md lists what was left out and why.
		id: "myscheme_national",
		name: "Government myScheme catalogue",
		publisher: "Government of India",
		sourceType: "Government",
		authorityTier: 2,
		priority: 47,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "static",
		ingestionNote: "Selected schemes that no other source lists. myScheme gives no application dates, so none are shown.",
		allowedDomains: ["myscheme.gov.in", "gov.in", "nic.in"],
		entries: mySchemeEntries(
			"pmsfss", "pm-yasasvipmsobcebcdnts", "pmyasasvipmsobcebcdnts", "pmsssc", "pre-st",
			"smile-scholarship", "pmss", "nos-sc", "css-nos-st", "nos-swd", "shrestha-m1-ssbcprs", "ddsy", "asyadcf",
			"cmssg", "des-sdspdpgc", "dssmp", "cms-g",
		),
		// A linked PDF can be older than the record (ST pre-matric still gives a replaced income
		// limit), so PDFs stay as links to read and the checked record supplies the facts.
		followUps: { maxPerRun: 0 },
		minExpectedSchemes: 9,
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},
	{
		id: "premier_foundations_csr",
		name: "ONGC Foundation Scholarship Portal",
		publisher: "ONGC Foundation",
		sourceType: "Corporate CSR",
		authorityTier: 2,
		priority: 50,
		enabled: true,
		ingestionStatus: "ready",
		strategy: "dynamic",
		state: "All India",
		allowedDomains: ["ongcscholar.org"],
		entries: [
			{ url: "https://ongcscholar.org/#/fellowshipScheme", adapter: "ongcPortal", role: "listing", waitForSelector: "mat-panel-title" },
		],
		jsonMapping: JSON_MAPPING_TEMPLATE("premier-foundations"),
		minExpectedSchemes: 1,
		cadenceHours: 24,
		staleAfterHours: 72,
		rateLimit: { minIntervalMs: 2000 },
	},

	{
		id: "reliance_foundation", name: "Reliance Foundation Scholarships", publisher: "Reliance Foundation",
		sourceType: "Corporate CSR", authorityTier: 3, priority: 55, enabled: true, ingestionStatus: "ready", strategy: "dynamic",
		allowedDomains: ["scholarships.reliancefoundation.org", "scholarshipportal.reliancefoundation.org"],
		entries: [
			{url:"https://scholarships.reliancefoundation.org/UG_Scholarship",adapter:"reliancePortal",role:"listing",waitForSelector:"#eligibility-criteria"},
			{url:"https://scholarships.reliancefoundation.org/PG_Scholarship",adapter:"reliancePortal",role:"listing",waitForSelector:"#eligibility-criteria"},
		], minExpectedSchemes: 1, cadenceHours:24, staleAfterHours:72, rateLimit:{minIntervalMs:2000},
	},
	{
		id: "lic_golden_jubilee", name: "LIC Golden Jubilee Foundation", publisher: "Life Insurance Corporation of India",
		sourceType: "Corporate CSR", authorityTier:2, priority:60, enabled:true, ingestionStatus:"ready", strategy:"static",
		allowedDomains:["licindia.in"],
		entries:[{url:"https://web.licindia.in/golden-jubilee-foundation",adapter:"licPortal",role:"listing"}],
		followUps:{adapter:"guidelinePdf",maxPerRun:1}, minExpectedSchemes:1, cadenceHours:24, staleAfterHours:72, rateLimit:{minIntervalMs:2000},
	},
];

export function getSource(id) {
	return SOURCE_REGISTRY.find((s) => s.id === id) || null;
}

export function enabledSources() {
	return SOURCE_REGISTRY.filter((s) => s.enabled).sort((a, b) => a.priority - b.priority);
}
