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
	await expect(page.locator(".home-student-says")).toHaveText("Wait… there’s a scholarship for that?");
	await expect(page.getByRole("heading", { name: "Tell us about you." })).toBeVisible();
	await page.getByLabel("Your level of study").selectOption("UG");
	await expect(page.locator(".home-student-says")).toHaveText("Wait… there’s one for undergrads?");
	await page.getByRole("button", { name: "Show scholarships for me" }).click();
	await expect(page).toHaveURL(/\/scholarships\?level=UG$/);
});

test("the paper also finds a scholarship by name", async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [], total: 0 } }));
	await page.goto("/");
	await page.getByRole("button", { name: "Scholarship name" }).click();
	await expect(page.locator(".home-student-says")).toHaveText("Umm… what was it called again?");
	await page.getByRole("searchbox", { name: "Scholarship name" }).fill("Pragati");
	await page.getByRole("button", { name: "Find it" }).click();
	await expect(page).toHaveURL(/\/scholarships\?search=Pragati$/);
});

for (const width of [320, 390, 700, 820, 1024, 1280, 1440]) test(`the student never covers the paper's search at ${width}px`, async ({ page }) => {
	await page.setViewportSize({ width, height: 900 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [], total: 0 } }));
	await page.goto("/");
	await page.getByLabel("Your level of study").selectOption("Class 12");
	await page.getByLabel("Your home state").selectOption({ label: "Arunachal Pradesh" });
	const { wide, covered } = await page.evaluate(() => {
		const box = (element) => element.getBoundingClientRect();
		const student = [".home-student-says", ".home-student svg"].map((name) => box(document.querySelector(name)));
		const controls = [...document.querySelectorAll(".home-paper :is(select, button)")];
		return { wide: document.documentElement.scrollWidth > innerWidth, covered: controls.filter((control) => student.some((one) => one.left + 14 < box(control).right && one.right > box(control).left && one.top + 14 < box(control).bottom && one.bottom > box(control).top)).map((control) => control.textContent.slice(0, 30)) };
	});
	expect(wide).toBe(false);
	expect(covered).toEqual([]);
});

test("the footer shows account links only to someone signed in", async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [], total: 0, unreadCount: 0 } }));
	await page.goto("/");
	const footer = page.getByRole("navigation", { name: "Footer navigation" });
	await expect(footer.getByRole("heading", { name: "Find funding" })).toBeVisible();
	await expect(footer.getByRole("heading", { name: "Your account" })).toHaveCount(0);
	await expect(footer.getByRole("link", { name: /Saved scholarships|Deadline reminders|Settings|Create account/ })).toHaveCount(0);
	await page.evaluate(() => { localStorage.setItem("token", "footer-test"); localStorage.setItem("user", JSON.stringify({ id: "footer-user", name: "Test student" })); });
	await page.reload();
	await expect(footer.getByRole("link", { name: "Saved scholarships" })).toHaveAttribute("href", "/saved");
});

test("the home page sections share one left edge", async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [item], total: 1 } }));
	for (const width of [390, 820, 1280, 1600]) {
		await page.setViewportSize({ width, height: 900 });
		await page.goto("/");
		await expect(page.getByRole("heading", { name: "From “ugh, PDFs” to applied." })).toBeVisible();
		const edges = await page.evaluate(() => [...document.querySelectorAll("main h1, main h2:not(#home-paper-title)")].map((heading) => Math.round(heading.getBoundingClientRect().left)));
		expect(new Set(edges).size, `${width}px: ${edges}`).toBe(1);
	}
});
