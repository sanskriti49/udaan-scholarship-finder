import { test, expect } from "@playwright/test";

const manualEntry = (page) => page.getByRole("button", { name: "No file? Type the details yourself", exact: true });
const checkPaper = (page) => page.getByRole("button", { name: "Check this paper", exact: true });
const paperType = (page, name) => page.getByRole("radio", { name });

async function open(page) {
  await page.route("**/api/**", (route) => route.fulfill({ json: { success: true, data: [] } }));
  await page.goto("/scanner");
}
async function fitsEveryWidth(page) {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
}

test("mobile stages, explicit download and in-memory handoff", async ({ page }) => {
  const sent = [];
  page.on("request", (request) => { if (request.method() !== "GET") sent.push(request.url()); });
  await open(page);
  await expect(manualEntry(page)).toBeVisible();
  await fitsEveryWidth(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await manualEntry(page).click();
  await expect(checkPaper(page)).toBeDisabled();
  await page.getByLabel("Family income a year (₹)", { exact: true }).fill("180000");
  await page.getByLabel("Date of issue", { exact: true }).fill("2030-01-01");
  await checkPaper(page).click();
  await expect(page.getByRole("heading", { name: "The date of issue is in the future", exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/scanner-review-mobile.png", fullPage: true });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save these notes", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("udaan-document-review.txt");

  // Only the one detail named on the card is carried over, and only when the student asks.
  const handoff = page.locator(".scan-handoff");
  await expect(handoff).toContainText("your family income: ₹1,80,000 a year");
  await expect(handoff).toContainText("Nothing is sent until you press search.");
  await handoff.getByRole("button", { name: "Find scholarships with this", exact: true }).click();
  await page.waitForURL("**/navigator");
  await expect(page.getByText(/^Family income added from your income certificate\./)).toBeVisible();
  const income = page.getByLabel("Family income a year (₹)", { exact: true });
  await expect(income).toHaveValue("180000");
  expect(sent).toEqual([]);
  expect(JSON.stringify(await page.evaluate(() => history.state))).not.toContain("180000");
  await page.reload();
  await expect(income).toHaveValue("");
});

test("semester number has no guessed eligibility bridge and edits update the report", async ({ page }) => {
  await open(page);
  await paperType(page, /^Bonafide certificate/).check();
  await manualEntry(page).click();
  const study = page.getByLabel("Semester or year of study", { exact: true });
  await study.fill("3rd semester");
  await checkPaper(page).click();
  await expect(page.locator("#results-title")).toBeVisible();
  await expect(page.locator(".scan-handoff")).toHaveCount(0);
  await page.getByRole("button", { name: "Change details", exact: true }).click();
  await expect(study).toHaveValue("3rd semester");
  await study.fill("B.Tech, 3rd semester");
  await checkPaper(page).click();
  await expect(page.locator(".scan-handoff")).toContainText("your education level: Undergraduate");
  await fitsEveryWidth(page);
});

test("document checklist deep links preserve the selected document type", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: { data: [] } }));
  await page.goto("/scanner.html?type=caste&scholarship=synthetic");
  await expect(page).toHaveURL(/scanner\?type=caste&scholarship=synthetic/);
  await expect(paperType(page, /^Caste or category certificate/)).toBeChecked();
  await paperType(page, /^Bonafide certificate/).check();
  await expect(page).toHaveURL(/type=bonafide/);
  await expect(page).toHaveURL(/scholarship=synthetic/);
  await page.goto("/scanner?type=unknown");
  await expect(paperType(page, /^Income certificate/)).toBeChecked();
});
