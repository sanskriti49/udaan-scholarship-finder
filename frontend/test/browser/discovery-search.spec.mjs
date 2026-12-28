/** Scholarship search in the browser, answered by the real search graph over an in-memory catalogue. */
import { test, expect } from "@playwright/test";
import { cycle, memoryCatalogue, NOW, scheme } from "../../../backend/test/discoveryFixture.js";
import { createDiscoveryService } from "../../../backend/src/agents/discovery/service.js";

const ID = "4cbad649-a47f-455f-bfb0-994c88c86c35";
const catalogue = () => [
	scheme({ id: "a".repeat(24), title: "State Merit Grant", state: "Uttar Pradesh", eligibility: ["Must be pursuing an undergraduate degree course.", "Annual family income should not exceed Rs. 2,00,000.", "Applicant must be a resident of Uttar Pradesh."], amount: "Rs. 20,000 per annum", currentCycle: cycle(-5, 20) }),
	scheme({ id: "b".repeat(24), title: "Girls Achiever Award", organization: "Asha Trust", sourceType: "NGO / Trust", eligibility: ["Only girl students can apply.", "Must be pursuing an undergraduate degree course."], amount: "Rs. 60,000 per annum", currentCycle: cycle(-5, 60) }),
	scheme({ id: "c".repeat(24), title: "Postgraduate Research Stipend", eligibility: ["Must be pursuing a postgraduate degree course."] }),
	scheme({ id: "d".repeat(24), title: "General Support Fund" }),
	scheme({ id: "e".repeat(24), title: "Past Undergraduate Award", eligibility: ["Must be pursuing an undergraduate degree course."], currentCycle: cycle(-90, -10) }),
	scheme({ id: "f".repeat(24), title: "Campus Bursary", eligibility: ["Must be pursuing an undergraduate degree course."], currentCycle: cycle(-5, 45) }),
	scheme({ id: "9".repeat(24), title: "Study Support Award", eligibility: ["Must be pursuing an undergraduate degree course."], currentCycle: cycle(-5, 50) }),
];
/** Schemes kept for a group the applicant has not mentioned sit in a closed section of their own. */
const openGroup = (page) => page.getByText("Only if one of these applies to you").click();

async function setup(page, { signedIn = false, schemes = catalogue(), fail, profile = null, delay = 0, before } = {}) {
	const requests = [], errors = [];
	let saved = null, failing = Boolean(fail), bookmarks = [];
	const service = createDiscoveryService({ catalogue: memoryCatalogue(schemes, { fail: (operation, detail) => failing && fail(operation, detail) }), clock: () => NOW, retryDelayMs: 1 });
	page.on("pageerror", (error) => errors.push(error.message));
	if (signedIn) await page.addInitScript(() => { localStorage.setItem("token", "synthetic-browser-test-token"); localStorage.setItem("user", JSON.stringify({ _id: "3".repeat(24), name: "Search test" })); });
	await page.route("**/api/**", async (route) => {
		const request = route.request(), path = new URL(request.url()).pathname.replace(/^.*\/api/, ""), method = request.method(), body = request.postDataJSON();
		requests.push({ path, method, body });
		if (path === "/user/profile") return route.fulfill({ json: { success: true, data: method === "PUT" ? body : profile } });
		if (path.startsWith("/bookmarks")) {
			const id = path.split("/")[2];
			if (method === "PUT") bookmarks.push({ _id: id }); if (method === "DELETE") bookmarks = bookmarks.filter((item) => item._id !== id);
			return route.fulfill({ json: { success: true, bookmarked: method === "PUT", data: bookmarks } });
		}
		if (!path.startsWith("/navigator/discovery")) return route.fulfill({ json: { success: true, data: [], notifications: [] } });
		if (method === "GET" && path.endsWith("/searches")) return route.fulfill({ json: { searches: saved ? [{ id: ID, status: "complete", updatedAt: NOW, summary: { ...saved.applicant, counts: saved.counts } }] : [] } });
		if (method === "GET") return saved ? route.fulfill({ json: { search: saved } }) : route.fulfill({ status: 404, json: { error: { code: "SEARCH_NOT_FOUND", message: "This search was not found. It may have expired." } } });
		if (method === "DELETE") { saved = null; return route.fulfill({ status: 204 }); }
		const answer = await before?.(route, requests); if (answer) return answer;
		if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
		const lines = [], search = await service.search({ body, onEvent: (event) => lines.push({ type: "progress", ...event }) });
		if (signedIn) { search.id = ID; saved = structuredClone(search); }
		return route.fulfill({ contentType: "application/x-ndjson", body: [...lines, { type: "result", search }].map((line) => JSON.stringify(line)).join("\n") }).catch(() => {});
	});
	return { requests, errors, recover: () => { failing = false; } };
}
const card = (page, title) => page.locator(".dsc-card").filter({ has: page.getByRole("heading", { name: title }) });
async function search(page, { income = "200000" } = {}) {
	await page.goto("/navigator");
	await page.getByLabel("Education level").selectOption("UG"); await page.getByLabel("Home state").selectOption("Uttar Pradesh"); await page.getByLabel(/^Family income/).fill(income);
	await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(page).toHaveURL(/\/navigator\/results/);
}
const noOverflow = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("a guest goes from details to results, evidence and the official site", async ({ page }) => {
	const { requests, errors } = await setup(page);
	await search(page);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("4 schemes worth checking"); await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
	expect(requests.find((item) => item.path === "/navigator/discovery/searches").body).toEqual({ applicant: { educationLevel: "UG", state: "Uttar Pradesh", familyIncome: 200000 }, goal: "" });
	const first = page.locator(".dsc-card").first();
	await expect(first).toContainText("State Merit Grant"); await expect(first).toContainText("You meet all 3 conditions"); await expect(first).toContainText("₹20,000"); await expect(first).toContainText("20 days left");
	await expect(page.locator(".dsc-session")).toContainText("2026–27 session"); await openGroup(page);
	await expect(card(page, "Girls Achiever Award")).toContainText("Potentially eligible"); await expect(card(page, "Girls Achiever Award")).toContainText("needs your gender");
	const opener = first.getByRole("button", { name: /^View details/ }); await opener.click();
	const dialog = page.getByRole("dialog", { name: "State Merit Grant" });
	await dialog.locator("li", { hasText: "Annual family income" }).getByText("See the official wording").click();
	await expect(dialog.locator("blockquote:visible")).toHaveText("Annual family income should not exceed Rs. 2,00,000.");
	await expect(dialog.getByRole("link", { name: /Apply on the official site/ })).toHaveAttribute("href", `https://provider.gov.in/${"a".repeat(24)}/apply`);
	await page.keyboard.press("Escape"); await expect(dialog).toBeHidden(); await expect(opener).toBeFocused();
	await page.getByRole("button", { name: /^Not eligible/ }).click(); await expect(page.locator(".dsc-card")).toHaveCount(1); await expect(page.locator(".dsc-card")).toContainText("do not match: education level");
	// A closed round, and a name with no conditions, are kept apart from what can be applied for.
	await page.getByRole("button", { name: /^Closed or not confirmed/ }).click(); await expect(page.locator(".dsc-card")).toHaveCount(2); await expect(card(page, "Past Undergraduate Award")).toContainText("2026–27, closed");
	expect(errors).toEqual([]);
});

test("one rupee over a limit changes the verdict and says why", async ({ page }) => {
	await setup(page); await search(page, { income: "200001" });
	await expect(page.locator(".dsc-card").first()).toBeVisible(); await expect(card(page, "State Merit Grant")).toHaveCount(0);
	await page.getByRole("button", { name: /^Not eligible/ }).click(); await expect(card(page, "State Merit Grant")).toContainText("do not match: family income");
});

test("results can be searched, filtered, sorted and compared", async ({ page }) => {
	await setup(page); await search(page); await expect(page.locator(".dsc-card")).toHaveCount(4);
	await page.getByLabel("Search these results").fill("asha"); await expect(page.locator(".dsc-card")).toHaveCount(1); await page.getByLabel("Search these results").fill("");
	await page.getByRole("button", { name: "Filters" }).click();
	await page.getByLabel("Amount a year").selectOption("50000"); await expect(page.locator(".dsc-card")).toHaveCount(3);
	await page.getByLabel(/Leave out 2 that don’t state this/).check(); await expect(page.locator(".dsc-card")).toHaveCount(1); await page.getByRole("button", { name: "Clear all" }).click();
	await page.getByLabel("Hide closed").check(); await expect(card(page, "Past Undergraduate Award")).toHaveCount(0); await page.getByRole("button", { name: "Remove filter: Closed hidden" }).click();
	await page.getByLabel("Provider").selectOption("Foundation or trust"); await page.getByLabel("Search these results").fill("nothing like this");
	await expect(page.getByRole("heading", { name: "No results match these filters" })).toBeVisible(); await page.getByRole("button", { name: "Clear filters" }).click();
	await page.getByLabel("Sort by").selectOption("amount"); await expect(page.locator(".dsc-card").first()).toContainText("Girls Achiever Award");
	await page.getByLabel("Compare State Merit Grant").check(); await expect(page.getByRole("button", { name: "Compare", exact: true })).toBeDisabled();
	await page.getByLabel("Compare Girls Achiever Award").check(); await page.getByRole("button", { name: "Compare", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Compare 2 scholarships" });
	await expect(dialog.getByRole("row", { name: /^Amount/ })).toContainText("₹60,000"); await expect(dialog.getByRole("row", { name: /^Gender/ })).toContainText("No condition found");
	await dialog.getByRole("button", { name: "Remove State Merit Grant from comparison" }).click(); await expect(dialog).toBeHidden();
});

test("answering a suggested question updates the results in place", async ({ page }) => {
	await setup(page); await search(page);
	await page.getByText("Get clearer results").click(); await page.getByLabel(/^Gender/).selectOption("Female"); await page.getByRole("button", { name: "Update results" }).click();
	await expect(card(page, "Girls Achiever Award").locator(".dsc-status")).toHaveText("Eligible"); await expect(page.locator(".dsc-applicant")).toContainText("Female");
});

test("free text is read back, and a conflict with the form is explained", async ({ page }) => {
	await setup(page); await page.goto("/navigator"); await page.getByLabel("Education level").selectOption("UG");
	await page.getByLabel(/What do you need help with/).fill("I am a PG student from Uttar Pradesh"); await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(page.getByText(/Read from your note: home state Uttar Pradesh/)).toBeVisible(); await expect(page.getByText(/but the form says/)).toBeVisible();
});

test("a search with nothing to match on asks once, and can be skipped", async ({ page }) => {
	const { requests } = await setup(page); await page.goto("/navigator"); await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("One more detail"); await expect(page.getByRole("button", { name: "Continue" })).toBeDisabled();
	await page.getByRole("button", { name: "Search without these" }).click(); await expect(page.locator(".dsc-card")).toHaveCount(5);
	expect(requests.filter((item) => item.path.endsWith("/searches") && item.method === "POST").at(-1).body.skipClarification).toBe(true);
	await page.getByRole("link", { name: "Edit details" }).click(); await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("One more detail");
	await page.getByLabel("Education level").selectOption("PG"); await page.getByRole("button", { name: "Continue" }).click(); await expect(card(page, "Postgraduate Research Stipend")).toBeVisible();
});

test("one failed search keeps the other results and can be retried", async ({ page }) => {
	const { recover } = await setup(page, { fail: (operation, detail) => operation === "search" && detail === "national_government" }); await search(page);
	await expect(page.getByText("Some results may be missing")).toBeVisible(); await expect(card(page, "State Merit Grant")).toBeVisible();
	recover(); await page.getByRole("button", { name: "Retry the searches that failed" }).click(); await expect(page.getByText("Some results may be missing")).toBeHidden();
});

test("failures explain themselves and keep what was entered", async ({ page }) => {
	let attempt = 0;
	await setup(page, { before: (route) => { attempt++; return attempt === 1 ? route.abort("connectionrefused").then(() => true) : attempt === 2 ? route.fulfill({ status: 503, json: { error: { code: "SEARCH_UNAVAILABLE", message: "The catalogue is not available right now." } } }).then(() => true) : null; } });
	await search(page); await expect(page.getByRole("alert")).toContainText("could not be reached");
	await page.getByRole("button", { name: "Try again" }).click(); await expect(page.getByRole("alert")).toContainText("not available right now");
	await page.getByRole("link", { name: "Edit details" }).click(); await expect(page.getByLabel(/^Family income/)).toHaveValue("200000");
	await page.getByRole("button", { name: "Find scholarships", exact: true }).click(); await expect(page.locator(".dsc-card")).toHaveCount(4);
});

test("impossible values are caught before searching", async ({ page }) => {
	const { requests } = await setup(page); await page.goto("/navigator"); await page.getByLabel(/^Last exam marks/).fill("140"); await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(page.getByText("Enter marks between 0 and 100.")).toBeVisible(); await expect(page.getByLabel(/^Last exam marks/)).toBeFocused();
	expect(requests.some((item) => item.path.startsWith("/navigator/discovery"))).toBe(false);
});

test("progress is shown and a search can be stopped", async ({ page }) => {
	await setup(page, { delay: 4000 }); await search(page);
	await expect(page.getByRole("region", { name: "Search progress" })).toContainText("Reading your details"); await page.getByRole("button", { name: "Stop search" }).click();
	await expect(page).toHaveURL(/\/navigator$/); await expect(page.getByLabel("Education level")).toHaveValue("UG");
});

test("an empty catalogue is not presented as proof that nothing exists", async ({ page }) => {
	await setup(page, { schemes: [] }); await search(page);
	await expect(page.getByRole("heading", { name: "No matching schemes in the catalogue" })).toBeVisible(); await expect(page.getByText("This doesn’t mean none exists.")).toBeVisible(); await expect(page.getByRole("link", { name: "Browse the full catalogue" })).toBeVisible();
});

test("a signed-in applicant starts from their profile and can return to a search", async ({ page }) => {
	const { requests, errors } = await setup(page, { signedIn: true, profile: { educationLevel: "UG", courseStream: "Engineering", state: "Uttar Pradesh", income: 0, hasDisability: null } });
	await page.goto("/navigator"); await expect(page.getByText("Filled in from your saved profile.")).toBeVisible(); await expect(page.getByLabel(/^Family income/)).toHaveValue("0");
	await page.getByRole("group", { name: "Gender" }).getByRole("button", { name: "Female" }).click(); await page.getByLabel("Save to my profile").check(); await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`search=${ID}`));
	expect(requests.find((item) => item.path === "/user/profile" && item.method === "PUT").body).toEqual({ educationLevel: "UG", stream: "Engineering", state: "Uttar Pradesh", gender: "Female", familyIncome: 0 });
	await page.getByRole("button", { name: "Save: State Merit Grant" }).click(); await expect(page.getByRole("button", { name: "Remove from saved: State Merit Grant" })).toBeVisible();
	await page.reload(); await expect(page.locator(".dsc-card").first()).toBeVisible(); await expect(page.getByRole("button", { name: "Remove from saved: State Merit Grant" })).toBeVisible();
	await page.getByRole("link", { name: "Edit details" }).click(); await page.getByLabel(/^Family income/).fill("900000"); await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(card(page, "State Merit Grant")).toHaveCount(0); expect(requests.some((item) => item.path === `/navigator/discovery/searches/${ID}/continue`)).toBe(true);
	await page.goto("/navigator"); await expect(page.getByRole("heading", { name: "Pick up where you left off" })).toBeVisible(); await page.getByRole("button", { name: /^Delete search/ }).click(); await expect(page.getByRole("heading", { name: "Pick up where you left off" })).toBeHidden();
	expect(errors).toEqual([]);
});

test("links to saved searches handle guests and expiry, and old research links still open", async ({ page }) => {
	await setup(page); await page.goto(`/navigator/results?search=${ID}`); await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in to open this search");
	await page.goto("/navigator/results"); await expect(page.getByRole("heading", { level: 1 })).toHaveText("No search yet");
	await page.goto(`/navigator?run=${ID}`); await expect(page).toHaveURL(new RegExp(`/navigator/investigation\\?run=${ID}`));
	await setup(page, { signedIn: true }); await page.goto(`/navigator/results?search=${ID}`); await expect(page.getByRole("alert")).toContainText("may have expired");
});

test("a guest who saves is asked to sign in without losing results", async ({ page }) => {
	await setup(page); await search(page); await page.getByRole("button", { name: "Save: State Merit Grant" }).click();
	await expect(page.getByRole("dialog")).toContainText("State Merit Grant"); await page.keyboard.press("Escape"); await expect(page.locator(".dsc-card")).toHaveCount(4);
});

for (const width of [320, 390, 768, 1280]) test(`the whole flow fits at ${width}px and works without a pointer`, async ({ page }) => {
	await page.setViewportSize({ width, height: 850 }); await setup(page); await page.goto("/navigator"); await noOverflow(page);
	await page.getByText("More about you").click(); await noOverflow(page); await page.getByRole("button", { name: "Farmer family" }).focus(); await page.keyboard.press("Space"); await expect(page.getByRole("button", { name: "Farmer family" })).toHaveAttribute("aria-pressed", "true");
	await search(page); await expect(page.locator(".dsc-card")).toHaveCount(4); await noOverflow(page);
	await page.getByRole("button", { name: "Filters" }).focus(); await page.keyboard.press("Enter");
	await expect(page.getByLabel("Deadline")).toBeVisible(); await noOverflow(page);
	await page.getByRole("button", { name: /^View details of State Merit Grant/ }).focus(); await page.keyboard.press("Enter"); await expect(page.getByRole("dialog")).toBeVisible();
	expect(await page.getByRole("dialog").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
});

const PROMPT = "I am a 2nd-year B.Tech student studying in Uttar Pradesh, with an annual family income of ₹3 lakh. Find currently available government, university, and private scholarships I may be eligible for. Prioritize undergraduate engineering scholarships. For each result, show the scholarship amount, eligibility criteria, deadline, why I qualify, and the official application link.";
const mixed = () => [
	scheme({ id: "a1".padEnd(24, "0"), title: "Technical Degree Scholarship", organization: "Technical Council", eligibility: ["Must be pursuing an undergraduate degree course.", "Annual family income should not exceed Rs. 8,00,000."], amount: "Rs. 50,000 per annum", currentCycle: cycle(-5, 20) }),
	scheme({ id: "a2".padEnd(24, "0"), title: "Engineering Excellence Scheme 2024", organization: "Technical Council", eligibility: ["Must be pursuing an undergraduate degree course."], amount: "Rs. 30,000 per annum" }),
	scheme({ id: "a3".padEnd(24, "0"), title: "Special Scholarship for the Students of Jammu & Kashmir and Ladakh", organization: "Technical Council" }),
	scheme({ id: "a4".padEnd(24, "0"), title: "Freshers Foundation Award", organization: "Asha Trust", sourceType: "NGO / Trust", eligibility: ["Students must be admitted to the first year of a degree course."], currentCycle: cycle(-5, 20) }),
];

test("the reported question shows current schemes with every fact, and never an old edition or another region's scheme", async ({ page }) => {
	const { errors } = await setup(page, { schemes: mixed() }); await page.goto("/navigator");
	await page.getByLabel(/What do you need help with/).fill(PROMPT); await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("1 scheme worth checking");
	const found = card(page, "Technical Degree Scholarship");
	for (const text of ["Technical Council", "₹50,000 a year", "2026–27, open now", "20 days left", "Why you may qualify", "Annual family income up to ₹8,00,000", "Read from provider.gov.in"]) await expect(found).toContainText(text);
	await expect(found.getByRole("link", { name: /^Apply for Technical Degree Scholarship/ })).toHaveAttribute("href", /provider\.gov\.in\/.*\/apply$/);
	for (const gone of ["Engineering Excellence Scheme 2024", "Jammu & Kashmir", "Freshers Foundation Award"]) await expect(page.locator(".dsc-card", { hasText: gone })).toHaveCount(0);
	await expect(page.getByText(/You study in Uttar Pradesh, so it was used as your home state/)).toBeVisible();
	await page.getByRole("button", { name: /^Closed or not confirmed/ }).click(); await expect(card(page, "Engineering Excellence Scheme 2024")).toContainText("No 2026-27 notification is on record. The latest edition Udaan has is 2024.");
	await page.getByRole("button", { name: /^Not eligible/ }).click(); await expect(page.locator(".dsc-card", { hasText: "Jammu & Kashmir" })).toContainText("Resident of Jammu and Kashmir or Ladakh"); await expect(card(page, "Freshers Foundation Award")).toContainText("Year 1 of the course");
	expect(errors).toEqual([]);
});

test("writing the question before the saved profile arrives keeps both", async ({ page }) => {
	const { requests } = await setup(page, { signedIn: true });
	let release; const held = new Promise((resolve) => { release = resolve; });
	await page.route("**/api/user/profile", async (route) => { await held; return route.fulfill({ json: { success: true, data: { educationLevel: "UG", courseStream: "Engineering", state: "Uttar Pradesh", caste_category: "OBC", income: 300000, gender: "Male" } } }); });
	await page.goto("/navigator"); await page.getByLabel(/What do you need help with/).fill("Help with tuition fees"); await page.getByLabel(/^Family income/).fill("150000");
	release(); await expect(page.getByText("Filled in from your saved profile.")).toBeVisible();
	await expect(page.getByLabel(/What do you need help with/)).toHaveValue("Help with tuition fees"); await expect(page.getByLabel(/^Family income/)).toHaveValue("150000"); await expect(page.getByLabel("Home state")).toHaveValue("Uttar Pradesh");
	await page.getByRole("button", { name: "Find scholarships", exact: true }).click(); await expect(page).toHaveURL(/results/);
	const sent = requests.find((item) => item.path.endsWith("/searches") && item.method === "POST").body;
	expect(sent.applicant).toMatchObject({ educationLevel: "UG", state: "Uttar Pradesh", casteCategory: "OBC", familyIncome: 150000 }); expect(sent.useSavedProfile).toBe(false);
});
