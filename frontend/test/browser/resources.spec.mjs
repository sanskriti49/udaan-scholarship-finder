import { test, expect } from "@playwright/test";

const papers = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("udaan_doc_vault")));
test.beforeEach(async ({ page }) => {
	await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [], total: 0 } }));
});

test("clearing ticks keeps papers that are on their way, and can be undone", async ({ page }) => {
	await page.goto("/resources");
	await page.evaluate(() => localStorage.setItem("udaan_doc_vault", JSON.stringify({ aadhaar: "ready", photos: "ready", income_cert: "in_progress" })));
	await page.reload();
	await page.getByRole("button", { name: "Clear all ticks" }).click();
	await expect.poll(() => papers(page)).toEqual({ income_cert: "in_progress" });
	await page.getByRole("button", { name: "Undo" }).click();
	await expect.poll(() => papers(page)).toEqual({ aadhaar: "ready", photos: "ready", income_cert: "in_progress" });
});

test("every link to a section stops clear of the fixed header, and the sidebar sticks below it", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto("/resources");
	await expect(page.getByRole("main")).toBeVisible();
	const bottom = () => page.locator(".site-header").evaluate((header) => header.getBoundingClientRect().bottom);
	const nav = page.getByRole("navigation", { name: "On this page" });
	for (const [link, heading] of [["Four steps", /^Four steps from/], ["Papers checklist", "Papers checklist"], ["Official portals", "Official portals"], ["Templates", "Templates"]]) {
		await nav.getByRole("button", { name: link }).evaluate((button) => button.click());
		await expect.poll(async () => (await page.getByRole("heading", { name: heading }).boundingBox()).y - await bottom()).toBeGreaterThan(0);
	}
	await page.getByText("Fee receipt and admission letter").scrollIntoViewIfNeeded();
	await page.evaluate(() => { const list = document.querySelector("#checklist").getBoundingClientRect(); window.scrollBy(0, list.top + 200); });
	await expect.poll(async () => (await page.getByRole("heading", { name: "Papers checklist" }).boundingBox()).y - await bottom()).toBeGreaterThan(0);
});

for (const width of [320, 390, 820, 1440]) test(`Resources fits a ${width}px screen with targets big enough to tap`, async ({ page }) => {
	await page.setViewportSize({ width, height: 900 });
	await page.goto("/resources");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	const { wide, small } = await page.evaluate(() => ({
		wide: document.documentElement.scrollWidth > innerWidth,
		small: [...document.querySelectorAll("main button, main a")].filter((target) => !target.closest("p") && getComputedStyle(target).visibility === "visible" && target.getBoundingClientRect().height < 40).map((target) => target.textContent.trim()),
	}));
	expect(wide).toBe(false);
	expect(small).toEqual([]);
});
