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
	await expect(page.locator(".home-scene-bubble")).toHaveText("Wait…there’s a scholarshipfor that?");
	await expect(page.getByRole("heading", { name: "Tell us about you." })).toBeVisible();
	await page.getByLabel("Your level of study").selectOption("UG");
	await page.getByRole("button", { name: "Show scholarships for me" }).click();
	await expect(page).toHaveURL(/\/scholarships\?level=UG$/);
});
