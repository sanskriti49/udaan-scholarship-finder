import { test, expect } from "@playwright/test";
import { evaluateEligibility } from "../../../backend/src/engine/ruleEvaluator.js";

const leaf = (id, field, operator, targetValue) => ({ type: "CONDITION", id, field, operator, targetValue });
const scholarship = {
	_id: "policy-fixture", title: "Synthetic course-specific scholarship", state: "All India", level: "UG", status: "open",
	sourceUrl: "https://example.gov.in/rules", requiredDocuments: [],
	ruleTree: { type: "OR", children: [
		{ type: "AND", children: [leaf("eng", "stream", "EQ", "Engineering"), leaf("eng_marks", "percentage", "GTE", 75)] },
		{ type: "AND", children: [leaf("arts", "stream", "EQ", "Humanities"), leaf("arts_marks", "percentage", "GTE", 65)] },
	] },
};

for (const width of [390, 1440]) test(`branch-aware eligibility and grouped rules work at ${width}px`, async ({ page }, testInfo) => {
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setViewportSize({ width, height: 950 });
	// The rules, and this student's result for them, come from the real evaluator.
	const evaluation = evaluateEligibility({ courseStream: "Humanities", percentage: 70, cgpa: null }, scholarship);
	expect(evaluation.status).toBe("passed");
	await page.route("**/api/**", async route => {
		const url = new URL(route.request().url());
		if (/\/(evidence|suggestions)$/.test(url.pathname)) return route.fulfill({ json: { success: true, data: [] } });
		return route.fulfill({ json: { success: true, data: [{ ...scholarship, evaluation }], count: 1, total: 1 } });
	});
	await page.goto("/scholarships");
	await page.getByRole("button", { name: scholarship.title, exact: true }).first().click();
	const dialog = page.getByRole("dialog");
	const tab = dialog.getByRole("tab", { name: "Eligibility", exact: true });
	await tab.click();
	await expect(tab).toHaveAttribute("aria-selected", "true");
	await expect(dialog.getByText("Your details fit the rules we have.", { exact: true })).toBeVisible();
	await expect(dialog.getByText("You need at least one of these", { exact: true })).toBeVisible();
	await expect(dialog.getByText("Fitting one of them fully is enough.", { exact: true })).toBeVisible();
	const branches = dialog.getByRole("region", { name: "You need all of these", exact: true });
	await expect(branches).toHaveCount(2);
	await expect(branches.nth(0)).toContainText("Academic Score: Minimum 75% marks");
	await expect(branches.nth(0).getByText("You don’t fit · Your answer: 70%", { exact: true })).toBeVisible();
	await expect(branches.nth(1)).toContainText("Academic Score: Minimum 65% marks");
	await expect(branches.nth(1).getByText("You fit · Your answer: 70%", { exact: true })).toBeVisible();
	await expect(dialog.locator("blockquote")).toHaveCount(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
	await dialog.getByText("Academic Score: Minimum 65% marks", { exact: true }).scrollIntoViewIfNeeded();
	await page.screenshot({ path: testInfo.outputPath(`policy-${width}.png`), fullPage: true });
	await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("the retired eligibility page leads to the scholarship search", async ({ page }) => {
	await page.route("**/api/**", route => route.fulfill({ json: { success: true, data: [] } }));
	await page.goto("/eligibility");
	await expect(page).toHaveURL(/\/navigator$/);
	await expect(page.getByRole("button", { name: "Find scholarships", exact: true })).toBeVisible();
});
