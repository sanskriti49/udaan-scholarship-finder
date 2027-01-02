import { test, expect } from "@playwright/test";

const item = { _id: "a", slug: "a", title: "Example scholarship", organization: "Example Department", state: "All India", status: "open", rules: [] };

for (const [tab, link, query] of [["Closing soon", "See all closing soon", { sort: "deadline" }], ["Biggest amounts", "See all biggest amounts", { sort: "amount_high" }], ["Just updated", "See all just updated", { sort: "newest", hasChanges: "true" }]]) test(`"${link}" opens the list in that order`, async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: /\/scholarships$/.test(new URL(route.request().url()).pathname) ? [item] : [], total: 1, count: 1, totalPages: 1 } }));
	await page.goto("/");
	await page.getByRole("tab", { name: tab }).click();
	await page.getByRole("link", { name: link }).click();
	await expect(page).toHaveURL(/\/scholarships\?/);
	expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(query);
	await expect(page.getByRole("combobox").filter({ hasText: "Closing soonest" })).toHaveValue(query.sort);
});

test("the home search asks about the student and carries the answers to the list", async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [], total: 0 } }));
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Scholarships look out of reach. Here’s the string.");
	await page.getByLabel("Your level of study").selectOption("UG");
	await page.getByLabel("Your home state").selectOption({ label: "Bihar" });
	await page.getByRole("button", { name: "Find scholarships" }).click();
	await expect(page).toHaveURL(/\/scholarships\?level=UG&state=[^&]+$/);
});

test("the home search also takes a scholarship name", async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [], total: 0 } }));
	await page.goto("/");
	await page.getByRole("button", { name: "Search by name instead" }).click();
	await expect(page.getByLabel("Scholarship name")).toBeFocused();
	await page.getByLabel("Scholarship name").fill("Pragati");
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/scholarships\?search=Pragati$/);
});

test("an open scholarship on the home page leads to its own page, and the tabs work from the keyboard", async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: /\/scholarships$/.test(new URL(route.request().url()).pathname) ? [item] : [], total: 1 } }));
	await page.goto("/");
	await expect(page.getByRole("link", { name: /Example scholarship/ })).toHaveAttribute("href", "/scholarships/a");
	await page.getByRole("tab", { name: "Closing soon" }).focus();
	await page.keyboard.press("ArrowRight");
	await expect(page.getByRole("tab", { name: "Biggest amounts" })).toBeFocused();
	await expect(page.getByRole("tab", { name: "Biggest amounts" })).toHaveAttribute("aria-selected", "true");
});

for (const width of [320, 390, 768, 1440]) test(`the home page fits a ${width}px screen, and its kite stays tied to the search button`, async ({ page }) => {
	await page.setViewportSize({ width, height: 900 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [item], total: 1 } }));
	await page.goto("/");
	await expect(page.getByRole("link", { name: /Example scholarship/ })).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await expect.poll(() => page.evaluate(() => {
		const sky = document.querySelector(".kite-sky").getBoundingClientRect(), knot = document.querySelector(".home-knot").getBoundingClientRect();
		const [x, y] = document.querySelector('[data-string="ours"]').getAttribute("d").split(" ").slice(-2).map(Number);
		return Math.hypot(sky.left + x - knot.left - knot.width / 2, sky.top + y - knot.top - knot.height / 2);
	})).toBeLessThan(2);
});
