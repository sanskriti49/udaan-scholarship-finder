import { test, expect } from "@playwright/test";

const version = (id, label) => ({ id, slug: id, label, title: `Example fee scheme (${label})`, provider: `Directorate of ${label}`, status: "unknown", closesAt: null, amount: null, site: "MahaDBT" });
const versions = [version("art", "Art"), version("law", "Law")];
const record = (id, label) => ({ _id: id, slug: id, title: `EXAMPLE FEE SCHEME(${label})`, organization: `Directorate of ${label}`, state: "Maharashtra", status: "unknown", level: "UG", rules: [{ id: "level", field: "educationLevel", operator: "EQ", targetValue: "UG" }], applicationLink: `https://example.gov.in/${id}`,
	listing: { title: `Example fee scheme (${label})`, provider: `Directorate of ${label}`, translated: null, summary: null, conditions: [{ name: "gender", label: "For girls and women", quote: "Only for girls", url: "https://example.gov.in/rules" }], confirm: [], alsoListed: [],
		action: { url: `https://example.gov.in/${id}`, kind: "portal", site: "MahaDBT", label: "Open official page", find: null }, source: { url: `https://example.gov.in/${id}`, site: "MahaDBT", checkedAt: "2026-12-01T06:00:00Z" },
		family: { title: "Example fee scheme", by: "department", shared: ["For girls and women"], versions } } });
const translated = { _id: "kn", slug: "kn", title: "ಶುಲ್ಕ ಮರುಪಾವತಿ", organization: "ಇಲಾಖೆ", state: "Karnataka", status: "unknown", rules: [], applicationLink: "https://portal.example.gov.in/list",
	listing: { title: "Fee reimbursement", provider: "Department of Education", translated: "machine", summary: null, conditions: [{ name: "income", label: "Annual family income up to ₹2,50,000" }], confirm: [], alsoListed: [], coverage: "headline_only",
		action: { url: "https://portal.example.gov.in/list", kind: "portal", site: "Karnataka SSP", label: "Find it on Karnataka SSP", find: "ಶುಲ್ಕ ಮರುಪಾವತಿ" }, source: { url: "https://portal.example.gov.in/list", site: "Karnataka SSP", checkedAt: "2026-12-01T06:00:00Z" }, family: null } };

async function start(page, width = 1280, records = [record("art", "Art"), translated]) {
	await page.setViewportSize({ width, height: 900 });
	await page.route("**/api/**", route => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/evidence")) return route.fulfill({ json: { success: true, data: records[0].provenanceQuotes ?? [] } });
		if (path.endsWith("/scholarships/law")) return route.fulfill({ json: { success: true, data: record("law", "Law") } });
		if (path.endsWith("/scholarships")) return route.fulfill({ json: { success: true, data: records, total: records.length, count: records.length, totalPages: 1, searchReading: { understood: ["Girls and women"], closest: true, corrected: [{ from: "girsl", to: "girls" }] } } });
		return route.fulfill({ json: { success: true, data: [] } });
	});
	await page.goto("/scholarships?search=girsl");
}

for (const width of [390, 1280]) test(`one scheme is one card, and each version opens its own details at ${width}px`, async ({ page }) => {
	await start(page, width);
	const card = page.locator(".sd-paper-card").first();
	await expect(card.getByRole("heading", { name: "Example fee scheme", exact: true })).toBeVisible();
	await expect(card.getByText("For girls and women")).toBeVisible();
	await expect(card.getByText(/For UG students/)).toHaveCount(0);
	await expect(card.getByRole("link", { name: /MahaDBT/ }).first()).toHaveAttribute("href", "https://example.gov.in/art");
	await expect(card.getByText(/checked 1 Dec 2026/)).toBeVisible();
	await card.getByRole("button", { name: "Law", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Example fee scheme (Law)" });
	await expect(dialog.getByRole("button", { name: "Law", exact: true })).toHaveAttribute("aria-pressed", "true");
	await expect(dialog.getByRole("link", { name: "Open official page" })).toHaveAttribute("href", "https://example.gov.in/law");
	await page.keyboard.press("Escape");
	await expect(card.getByRole("button", { name: "Law", exact: true })).toBeFocused();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a translated scheme keeps its official name and never pretends a list is an application form", async ({ page }) => {
	await start(page);
	const card = page.locator(".sd-paper-card").nth(1);
	await expect(card.getByText("ಶುಲ್ಕ ಮರುಪಾವತಿ")).toBeVisible();
	await expect(card.getByRole("link", { name: /^Apply/ })).toHaveCount(0);
	await card.getByRole("button", { name: "Fee reimbursement", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Fee reimbursement" });
	await expect(dialog.locator(".sch-find-name")).toHaveText("ಶುಲ್ಕ ಮರುಪಾವತಿ");
	await dialog.getByRole("tab", { name: "Eligibility" }).click();
	await expect(dialog.getByText("Annual family income up to ₹2,50,000")).toBeVisible();
	await expect(dialog.getByText(/gives only the scheme’s name/)).toBeVisible();
});

test("the page says how a search was read", async ({ page }) => {
	await start(page);
	await expect(page.getByText(/these are the closest/)).toBeVisible();
	await expect(page.getByText(/Searching for “girls” instead of “girsl”/)).toBeVisible();
	await expect(page.getByText(/We looked for: Girls and women/)).toBeVisible();
});

test("a page that no longer exists is not offered as a link anywhere", async ({ page }) => {
	const dead = "https://old.example.gov.in/scheme", { family, ...listing } = record("art", "Art").listing;
	await start(page, 1280, [{ ...record("art", "Art"), applicationLink: dead, officialLinks: { detailUrl: dead, guidelinesUrl: dead + "/rules.pdf" }, provenanceQuotes: [{ quote: "Only for girls", url: dead, verified: true }],
		listing: { ...listing, family: null, removed: [dead, dead + "/rules.pdf"], source: { url: dead, site: "Example site", checkedAt: "2026-12-01T06:00:00Z", rules: null, gone: true },
			action: { url: "https://old.example.gov.in/", kind: "portal", site: "Example site", label: "Go to Example site", find: "Example fee scheme", moved: true } } }]);
	const card = page.locator(".sd-paper-card").first();
	await expect(card.getByText(/That page has since been removed/)).toBeVisible();
	await card.getByRole("heading").getByRole("button").click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByText(/no longer on Example site/)).toBeVisible();
	await expect(dialog.getByRole("link", { name: "Go to Example site" })).toHaveAttribute("href", "https://old.example.gov.in/");
	await dialog.getByRole("tab", { name: "Eligibility" }).click();
	await dialog.getByText("Words from the official page").click();
	await expect(dialog.getByText("This page has since been removed")).toBeVisible();
	await expect(page.locator(`a[href^="${dead}"]`)).toHaveCount(0);
});
