/**
 * What each page is called in search results and link previews.
 * The browser and the build script (scripts/prerender.mjs) both read this file, so keep it free of browser code.
 */
export const DEFAULT_SITE_URL = "https://udaan-scholarships.vercel.app";
const named = (title) => `${title} | Udaan`;

export const PAGES = {
	"/": {
		title: "Udaan: find scholarships in India that fit you",
		description: "Search scholarships for students in India, see who can apply, keep track of last dates and check if a scholarship message is a scam. Free to use.",
	},
	"/scholarships": {
		title: named("Scholarships in India: search and filter"),
		description: "Search scholarships from official government, college and foundation websites. Filter by state, class, course and category, and see the rules and last dates.",
	},
	"/navigator": {
		title: named("Find scholarships you can apply for"),
		description: "Tell Udaan your class, course, state and family income, and see which scholarships fit you, with the official rule behind each answer.",
	},
	"/trust-shield": {
		title: named("Is this scholarship real? Check a link or message"),
		description: "Paste a scholarship link or WhatsApp message to look for signs of a scam: registration fees, UPI requests, OTPs and copycat websites.",
	},
	"/scanner": {
		title: named("Check a certificate before you upload it"),
		description: "Check a photo or PDF of your income, caste or bonafide certificate for old dates, missing details and names that don’t match.",
	},
	"/documents": {
		title: named("Scholarship documents checklist"),
		description: "Keep track of the papers scholarships ask for: income certificate, caste certificate, mark sheets, Aadhaar and bank details.",
	},
	"/resources": {
		title: named("Scholarship guides, templates and official websites"),
		description: "Steps, letter templates and official scholarship websites for students in India.",
	},
	"/how-to-apply": {
		title: named("How to apply for a scholarship, step by step"),
		description: "Find a scholarship that fits, get your papers ready, apply on the official website and keep track of your application.",
	},
	"/application-guide": {
		title: named("How to write a scholarship statement"),
		description: "Help with writing a personal statement for a scholarship: what to say, what to leave out and how to check it.",
	},
	"/support": {
		title: named("Help and support"),
		description: "Answers to common questions about Udaan, and how to tell us about a wrong detail or a fake scholarship.",
	},
	"/privacy": {
		title: named("Your privacy"),
		description: "What Udaan keeps about you, what it doesn’t, how long it is kept, and how to download or delete it.",
	},
};

/** The same page under an older address. Search engines are pointed at the main one. */
const ALIASES = { "/verify": "/trust-shield", "/document-vault": "/documents", "/eligibility": "/navigator", "/scanner.html": "/scanner" };
const PRIVATE = {
	"/saved": "Saved scholarships", "/bookmarks": "Saved scholarships", "/settings": "Settings", "/login": "Log in", "/signup": "Sign up",
	"/forgot-password": "Forgot password", "/reset-password": "Set a new password", "/confirm-email": "Confirm your email", "/admin": "Admin",
};

/** Lists people search for. `query` is the filter the scholarship list already understands. */
export const TOPICS = [
	{ slug: "girls", name: "girls and women", query: { category: "Women" }, intro: "Scholarships for girls and women, at school, in college and after." },
	{ slug: "sc-st-obc", name: "SC, ST and OBC students", query: { category: "SC / ST / OBC" }, intro: "Most of these ask for a caste certificate from your state. Some have an income limit too." },
	{ slug: "minority", name: "minority students", query: { category: "Minority" }, intro: "For students from communities the government lists as minorities." },
	{ slug: "low-income", name: "students from low-income families", query: { category: "Need based" }, intro: "These look at family income. Keep a recent income certificate ready." },
	{ slug: "merit", name: "students with high marks", query: { category: "Merit based" }, intro: "These look at your marks or exam rank first." },
	{ slug: "science-engineering", name: "science and engineering students", query: { category: "STEM" }, intro: "For technical, science and engineering courses." },
	{ slug: "class-10", name: "Class 10 students", query: { level: "Class 10" }, intro: "For students in or just out of Class 10." },
	{ slug: "class-12", name: "Class 12 students", query: { level: "Class 12" }, intro: "For students in Class 11 and 12, or going on to college." },
	{ slug: "undergraduate", name: "undergraduate students", query: { level: "UG" }, intro: "For a first degree, such as BA, BSc, BCom, BTech or MBBS." },
	{ slug: "postgraduate", name: "postgraduate students", query: { level: "PG" }, intro: "For a master’s degree or a postgraduate course." },
	{ slug: "phd", name: "PhD students and researchers", query: { level: "PhD" }, intro: "Fellowships and grants for research." },
	...["Maharashtra", "Karnataka", "Uttar Pradesh", "West Bengal", "Bihar", "Tamil Nadu", "Delhi", "Kerala", "Rajasthan", "Madhya Pradesh", "Gujarat", "Telangana", "Andhra Pradesh", "Odisha", "Punjab", "Assam", "Jharkhand"].map((state) => ({
		slug: state.toLowerCase().replace(/ /g, "-"), name: `students in ${state}`, state, query: { state },
		intro: `State scholarships for ${state} first, then ones open to students from any state.`,
	})),
];
export const topicPath = (topic) => `/scholarships/for/${topic.slug}`;
export const topicMeta = (topic) => ({
	path: topicPath(topic),
	title: named(`Scholarships for ${topic.name}`),
	description: `${topic.intro} See who can apply, how much you get and the last date.`,
	trail: [["Scholarships", "/scholarships"], [`For ${topic.name}`, topicPath(topic)]],
});

/** A state list with nothing from that state only repeats the national ones, so it stays out of search results. */
export const topicWorthIndexing = (topic, items) => items.some((item) => !topic.state || item.state === topic.state);

export const isIndexed = (path) => Object.hasOwn(PAGES, path);

/** Null means the page describes itself once its content has loaded. */
export function metaForPath(pathname) {
	const clean = pathname.replace(/\/+$/, "") || "/", path = ALIASES[clean] ?? clean;
	if (isIndexed(path)) return { path, ...PAGES[path] };
	const topic = TOPICS.find((item) => topicPath(item) === path);
	if (topic) return topicMeta(topic);
	if (/^\/scholarships\/[^/]+$/.test(path)) return null;
	const section = `/${path.split("/")[1]}`;
	if (section === "/navigator") return { path: "/navigator", ...PAGES["/navigator"] };
	if (PRIVATE[section]) return { path, title: named(PRIVATE[section]), description: PAGES["/"].description, noindex: true };
	return { path, title: named("Page not found"), description: PAGES["/"].description, noindex: true };
}
