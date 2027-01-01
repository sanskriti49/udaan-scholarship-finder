import { test, expect } from "@playwright/test";

const scheme = {
	_id: "aaaaaaaaaaaaaaaaaaaaaaaa", slug: "example-scheme", title: "Example Scholarship", organization: "Example Education Department", description: "Money towards college fees.",
	category: "Women", state: "Bihar", level: "UG", status: "open", deadline: "2035-10-31T18:29:59.999Z", amount: { value: 10000, period: "yearly" },
	applicationLink: "https://example.gov.in/apply", sourceUrl: "https://example.gov.in/scheme",
	rules: [{ id: "income", field: "familyIncome", operator: "LTE", targetValue: 300000 }], requiredDocuments: [{ code: "INCOME_CERT", name: "Income certificate" }],
};
const other = { ...scheme, _id: "bbbbbbbbbbbbbbbbbbbbbbbb", slug: "other-scheme", title: "Other Scholarship" };

async function serve(page, { one = { json: { success: true, data: scheme } }, bookmarks = [], writes = [] } = {}) {
	await page.route("**/api/**", (route) => {
		const url = new URL(route.request().url()), method = route.request().method();
		if (method !== "GET") { writes.push(`${method} ${url.pathname}`); return route.fulfill({ json: { success: true, bookmarked: method === "PUT" } }); }
		if (url.pathname === "/api/scholarships/example-scheme") return route.fulfill(one);
		if (url.pathname === "/api/bookmarks") return route.fulfill({ json: { success: true, data: bookmarks } });
		if (url.pathname === "/api/scholarships") return route.fulfill({ json: { success: true, data: [scheme, other], total: 2, totalPages: 1 } });
		return route.fulfill({ json: { success: true, data: [], unreadCount: 0 } });
	});
}
const head = (page, selector, attribute = "content") => page.locator(`head ${selector}`).getAttribute(attribute);

test("a scholarship opens from its own address with everything needed to apply", async ({ page }) => {
	await serve(page);
	await page.goto("/scholarships/example-scheme");
	await expect(page.getByRole("heading", { level: 1, name: scheme.title })).toBeVisible();
	await expect(page.getByText("31 October 2035").first()).toBeVisible();
	await expect(page.getByText("Income certificate", { exact: true })).toBeVisible();
	await expect(page.getByRole("link", { name: /official site/i }).first()).toHaveAttribute("href", "https://example.gov.in/apply");
	await expect(page.getByRole("link", { name: /WhatsApp/ })).toHaveAttribute("href", /wa\.me\/\?text=.*scholarships%2Fexample-scheme/);
	await expect(page.getByRole("link", { name: "Other Scholarship" })).toHaveAttribute("href", "/scholarships/other-scheme");
	await expect(page).toHaveTitle("Example Scholarship | Udaan");
	expect(await head(page, 'link[rel="canonical"]', "href")).toBe("https://udaan-scholarships.vercel.app/scholarships/example-scheme");
	await expect(page.locator('head meta[name="description"]')).toHaveCount(1);
	await page.setViewportSize({ width: 360, height: 740 });
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("missing and withdrawn scholarships say so and stay out of search", async ({ page }) => {
	await serve(page, { one: { status: 404, json: { success: false } } });
	await page.goto("/scholarships/example-scheme");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("We can’t find that scholarship.");
	await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
	await page.unrouteAll();
	await serve(page, { one: { status: 410, json: { success: false } } });
	await page.reload();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("We took this one down.");
});

test("a signed-in student saves from the page, and a visitor is asked to log in", async ({ page }) => {
	const writes = [];
	await serve(page, { writes });
	await page.goto("/scholarships/example-scheme");
	await page.getByRole("button", { name: /save/i }).first().click();
	await expect(page.getByRole("dialog")).toBeVisible();
	expect(writes).toEqual([]);
	await page.evaluate(() => { localStorage.setItem("token", "synthetic"); localStorage.setItem("user", JSON.stringify({ _id: "u", name: "Test student" })); });
	await page.goto("/scholarships/example-scheme");
	await page.getByRole("button", { name: /save/i }).first().click();
	await expect.poll(() => writes).toEqual([`PUT /api/bookmarks/${scheme._id}`]);
});

test("cards link to the page, and lists for one group have their own title", async ({ page }) => {
	await serve(page);
	await page.goto("/scholarships/for/girls");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Scholarships for girls and women");
	await expect(page).toHaveTitle(/girls and women/);
	const details = page.getByRole("link", { name: "See details of Example Scholarship" });
	await expect(details).toHaveAttribute("href", "/scholarships/example-scheme");
	await details.click();
	await expect(page).toHaveURL(/\/scholarships\/example-scheme$/);
	await expect(page.getByRole("heading", { level: 1, name: scheme.title })).toBeVisible();
	await page.goto("/scholarships/for/nobody");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("We can’t find that page.");
});

for (const [status, deadline] of [["closed", "2026-01-31T18:29:59.999Z"], ["unknown", null], ["upcoming", "2035-10-31T18:29:59.999Z"]]) {
	test(`a student can ask to hear when a scholarship that is ${status} opens`, async ({ page }) => {
		const writes = [], item = { ...scheme, status, deadline };
		await page.setViewportSize({ width: 360, height: 740 });
		await serve(page, { writes, one: { json: { success: true, data: item } } });
		await page.goto("/scholarships/example-scheme");
		await page.getByRole("button", { name: "Tell me when it opens" }).click();
		await expect(page.getByRole("dialog")).toContainText("Sign in and we’ll tell you when it opens");
		expect(await page.locator("#auth-modal-title").evaluate((title) => getComputedStyle(title.parentElement).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
		await page.evaluate(() => { localStorage.setItem("token", "synthetic"); localStorage.setItem("user", JSON.stringify({ _id: "u", name: "Test student" })); });
		await page.goto("/scholarships/example-scheme");
		await page.getByRole("button", { name: "Tell me when it opens" }).click();
		await expect(page.getByRole("button", { name: "We’ll tell you when it opens" })).toHaveAttribute("aria-pressed", "true");
		await expect(page.getByRole("link", { name: "alert settings" })).toHaveAttribute("href", "/settings?tab=notifications");
		expect(writes).toEqual([`PUT /api/bookmarks/${scheme._id}`]);
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	});
}
