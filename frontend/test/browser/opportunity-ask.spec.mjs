/** "Ask a question" shows what the research graph returns for the reported question over the frozen catalogue. */
import { test, expect } from "@playwright/test";
import { ask, IN_SEASON, LATE, REPORTED_PROMPT } from "../../../backend/test/opportunityFixture.js";

const ID = "0e659cbf-582c-4545-b2a1-3649eb39dd26";
async function open(page, now) {
	const { plan } = await ask({ now }), errors = [];
	await page.clock.setFixedTime(now);
	const run = { runId: ID, goal: REPORTED_PROMPT, revision: 3, status: "completed", createdAt: now, expiresAt: new Date(now.getTime() + 7 * 864e5), limits: { maxModelCalls: 6, maxToolCalls: 12 },
		usage: { modelCalls: 2, toolCalls: 4, inputTokens: 0, outputTokens: 0, reportedModelCalls: 0, tokenUsageIncomplete: false }, events: [], clarification: null, plan, error: null };
	page.on("pageerror", (error) => errors.push(error.message));
	await page.addInitScript(() => { localStorage.setItem("token", "synthetic-browser-test-token"); localStorage.setItem("user", JSON.stringify({ _id: "3".repeat(24), name: "Ask test" })); });
	await page.route("**/api/**", (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path.endsWith("/navigator/status")) return route.fulfill({ json: { available: true, retentionDays: 7 } });
		if (path.endsWith("/navigator/runs")) return route.fulfill({ json: { runs: [run] } });
		if (path.endsWith(`/runs/${ID}`)) return route.fulfill({ json: { run } });
		return route.fulfill({ json: { success: true, data: [], notifications: [], bookmarks: [] } });
	});
	await page.goto(`/navigator/plan?run=${ID}`);
	return { plan, errors };
}

for (const [season, now] of [["in season", IN_SEASON], ["late in the year", LATE]]) for (const width of [390, 1440]) test(`the reported question shows current schemes with every fact asked for, ${season} at ${width}px`, async ({ page }) => {
	await page.setViewportSize({ width, height: 900 });
	const { plan, errors } = await open(page, now), cards = page.locator(".nva-finding:not(.nva-lead)");
	await expect(cards).toHaveCount(plan.entries.length); await expect(page.locator(".nva-lead")).toHaveCount(plan.leads.length);
	expect(plan.entries.length + plan.leads.length).toBeGreaterThan(0);
	for (const [index, entry] of plan.entries.entries()) {
		const card = cards.nth(index);
		for (const label of ["You could get", "Session", "Last date", "Open to"]) await expect(card.locator(".nva-glance")).toContainText(label);
		await expect(card.locator(".nva-glance")).toContainText(/2026[-–]27/);
		await expect(card.getByRole("heading", { name: /Why you may qualify|Check before you apply/ }).first()).toBeVisible();
		await expect(card.locator(".rp-provider")).toHaveAttribute("href", entry.applyLink.url);
		await expect(card.locator(".nva-verified")).toContainText("Read from");
	}
	const offered = (await page.locator(".nva-finding h2, .nva-finding h3[id]").allTextContents()).join(" | ");
	expect(offered).not.toMatch(/\b202[0-5]\b|jammu|kashmir|ladakh/i);
	const left = page.locator(".nva-ruled"); if (!await left.evaluate((element) => element.open)) await left.locator("summary").click();
	await expect(left).toContainText("Left out, and why"); await expect(left).toContainText("No 2026-27 notification is on record");
	const size = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); expect(size[0]).toBeLessThanOrEqual(size[1] + 1);
	expect(errors).toEqual([]);
});
