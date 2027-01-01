import { test, expect } from "@playwright/test";
test.setTimeout(30000);

const excerpt = "Annual family income must not exceed Rs. 300000.";
const scholarship = {
  _id: "smoke-scheme", slug: "smoke-scheme", title: "Example Scholarship", organization: "Example Education Department",
  description: "A synthetic scheme used only by automated tests.", sourceType: "Government", category: "Merit based",
  state: "All India", level: "UG", status: "open", deadline: "2030-10-31T18:29:59.999Z", amount: { value: 10000, period: "yearly" },
  sourceUrl: "https://example.gov.in/scholarships", applicationLink: "https://example.gov.in/apply",
  rules: [{ id: "income", field: "familyIncome", operator: "LTE", targetValue: 300000, description: "Generated income explanation" }],
  requiredDocuments: [{ code: "INCOME_CERT", name: "Income certificate", mandatory: true }],
};

for (const path of ['/scholarships', '/bookmarks']) test(`initial ${path} load recovers from database startup without refreshing`, async ({ page }) => {
  const attempted = new Map(), succeeded = new Set(), writes = [];
  let readyAt;
  if (path === '/bookmarks') await page.addInitScript(() => {
    localStorage.setItem('token', 'synthetic-startup-token');
    localStorage.setItem('user', JSON.stringify({ _id: 'startup-user', name: 'Test student' }));
  });
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() !== 'GET') { writes.push(request.method()); return route.fulfill({ json: { success: true } }); }
    readyAt ??= Date.now() + 1200;
    attempted.set(url.pathname, (attempted.get(url.pathname) || 0) + 1);
    if (Date.now() < readyAt) return route.fulfill({ status: 503, headers: { 'Retry-After': '1' },
      json: { success: false, error: { code: 'DATABASE_INITIALIZING', message: 'Udaan is connecting.' } } });
    succeeded.add(url.pathname);
    if (url.pathname.endsWith('/unread-count')) return route.fulfill({ json: { success: true, unreadCount: 0 } });
    return route.fulfill({ json: { success: true, data: [scholarship], count: 1, total: 1, recentUpdatesCount: 0 } });
  });
  await page.goto(path);
  await expect(page.getByText('The scholarship service did not respond.', { exact: true })).toHaveCount(0);
  await expect(page.getByText(scholarship.title, { exact: true }).first()).toBeVisible();
  if (path === '/bookmarks') {
    await expect.poll(() => succeeded.has('/api/bookmarks')).toBe(true);
    await expect.poll(() => succeeded.has('/api/notifications/unread-count')).toBe(true);
  }
  expect(attempted.get(`/api${path}`)).toBeGreaterThan(1);
  expect(writes).toEqual([]);
});

test('a long database startup keeps trying past 20 seconds and opens the list by itself', async ({ page }) => {
  let calls = 0, ready = false;
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.endsWith('/scholarships')) return route.fulfill({ json: { success: true, data: [] } });
    calls++;
    if (!ready) return route.fulfill({ status: 503, headers: { 'Retry-After': '1' },
      json: { success: false, error: { code: 'DATABASE_INITIALIZING' } } });
    return route.fulfill({ json: { success: true, data: [scholarship], count: 1, total: 1 } });
  });
  await page.goto('/scholarships');
  await expect(page.getByRole('heading', { name: 'Getting your scholarships ready' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Still getting things ready' })).toBeVisible({ timeout: 15000 });
  const started = Date.now();
  await expect.poll(() => Date.now() - started, { timeout: 12000 }).toBeGreaterThan(9000);
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
  ready = true;
  await expect(page.getByText(scholarship.title, { exact: true }).first()).toBeVisible({ timeout: 5000 });
  expect(calls).toBeLessThan(22);
});

test('a permanent database failure surfaces immediately without automatic read retries', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/**', async route => {
    if (!new URL(route.request().url()).pathname.endsWith('/scholarships')) return route.fulfill({ json: { success: true, data: [] } });
    calls++;
    return route.fulfill({ status: 503, json: { success: false, error: { code: 'DATABASE_UNAVAILABLE' } } });
  });
  await page.goto('/scholarships');
  await expect(page.getByRole('heading', { name: 'We couldn’t load the scholarships just now.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  expect(calls).toBe(1);
});

async function mockApi(page, evidence = [{ quote: excerpt, url: scholarship.sourceUrl, field: "familyIncome", verified: true }]) {
  const evaluations = [];
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname.endsWith("/evaluate")) {
      evaluations.push(request.postDataJSON());
      return route.fulfill({ json: { success: true, summary: { totalEvaluated: 0, eligibleCount: 0 }, data: { matched: [], ineligible: [], missingProfileData: [] } } });
    }
    if (url.pathname.endsWith("/evidence")) return route.fulfill({ json: { success: true, sourceUrl: scholarship.sourceUrl, data: evidence } });
    if (url.pathname.endsWith("/suggestions")) return route.fulfill({ json: { success: true, data: [] } });
    if (url.pathname.endsWith("/smoke-scheme")) return route.fulfill({ json: { success: true, data: scholarship } });
    return route.fulfill({ json: { success: true, data: [scholarship], count: 1, total: 1, recentUpdatesCount: 0 } });
  });
  return evaluations;
}

for (const width of [390, 1440]) {
  test(`homepage, scholarships, evidence, eligibility and scanner work at ${width}px`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 });
    await mockApi(page);
    await page.goto("/");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.getByRole("status", { name: "Loading page" })).toHaveCount(0);
    await page.locator('a[href="/scholarships"]').filter({ visible: true }).first().click();
    await expect(page.getByRole("heading", { name: /Let’s find a scholarship/ })).toBeVisible();
    await page.getByRole("button", { name: scholarship.title, exact: true }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Eligibility", exact: true }).click();
    await dialog.locator("summary").filter({ hasText: "Words from the official page" }).click();
    await expect(dialog.getByText(excerpt, { exact: true })).toBeVisible();
    await expect(dialog.getByText("Generated income explanation", { exact: true })).toHaveCount(0);
    await dialog.getByRole("tab", { name: "Documents", exact: true }).click();
    await expect(dialog.getByText("Often needed. Check the official list", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.goto("/eligibility");
    await expect(page).toHaveURL(/\/navigator$/);
    await expect(page.getByLabel("Education level")).toBeVisible();
    await page.goto("/scanner");
    await expect(page.getByRole("button", { name: "No file? Type the details yourself", exact: true })).toBeVisible();
    await expect(page.getByRole("status", { name: "Loading page" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test("empty source evidence never turns generated criteria into verified quotations", async ({ page }) => {
  await mockApi(page, []);
  await page.goto("/scholarships");
  await page.getByRole("button", { name: scholarship.title, exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Words from the official page", exact: true })).toHaveCount(0);
  await page.getByRole("dialog").getByRole("tab", { name: "Eligibility", exact: true }).click();
  await page.getByRole("dialog").locator("summary").filter({ hasText: "Words from the official page" }).click();
  await expect(page.getByRole("dialog").getByText(/We haven’t saved any wording for this one/)).toBeVisible();
  await expect(page.getByRole("dialog").locator("blockquote")).toHaveCount(0);
});

for (const width of [390, 1440]) test(`source navigation retains scheme identity and PDF pages at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const raw = "https://www.myscheme.gov.in/api/apisetu/schemes?slug=example-degree&lang=en";
  await mockApi(page, [
    { quote: "A catalogue quotation", url: raw, field: "title", verified: true },
    { quote: excerpt, url: "https://example.gov.in/guidelines.pdf?revision=2", page: 4, field: "familyIncome", verified: true },
    { quote: "Applications close in October", url: scholarship.sourceUrl, field: "cycle", verified: true },
  ]);
  await page.goto("/scholarships");
  await page.getByRole("button", { name: scholarship.title, exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "Eligibility", exact: true }).click();
  await dialog.locator("summary").filter({ hasText: "Words from the official page" }).click();
  await expect(dialog.getByRole("link", { name: "Scholarship page", exact: true })).toHaveAttribute("href", "https://www.myscheme.gov.in/schemes/example-degree");
  await expect(dialog.getByRole("link", { name: "Source data", exact: true })).toHaveAttribute("href", raw);
  await expect(dialog.getByRole("link", { name: "Open PDF · page 4", exact: true })).toHaveAttribute("href", "https://example.gov.in/guidelines.pdf?revision=2#page=4");
  await expect(dialog.getByRole("link", { name: "Open cited passage", exact: true })).toHaveAttribute("href", /#:~:text=Example%20Scholarship&text=Applications/);
  await dialog.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(dialog.getByRole("link", { name: "Find this scholarship", exact: true })).toHaveAttribute("href", /myscheme\.gov\.in\/schemes\/example-degree/);
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

test("details left blank stay unknown in the search request", async ({ page }) => {
  await mockApi(page);
  const searches = [];
  await page.route("**/api/navigator/discovery/searches", async route => {
    if (route.request().method() !== "POST") return route.fulfill({ json: { searches: [] } });
    searches.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, json: { error: { code: "TEST_STOP", message: "Stopped by the test." } } });
  });
  await page.goto("/eligibility");
  await page.getByLabel("Education level").selectOption("UG");
  await page.getByLabel("Course", { exact: true }).selectOption("Engineering");
  await page.getByRole("button", { name: "Female", exact: true }).click();
  await page.getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Find scholarships", exact: true }).click();
  await expect.poll(() => searches.length).toBeGreaterThan(0);
  // Income, CGPA and disability were never answered, so they are left out, not sent as 0 or "no".
  expect(searches[0].applicant).toEqual({ educationLevel: "UG", stream: "Engineering", gender: "Female", casteCategory: "General" });
});

test('bookmark Undo ensures saved state even when another action already restored it', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'undo-session');
    localStorage.setItem('user', JSON.stringify({ id: 'undo-user', name: 'Test student' }));
  });
  let saved = true;
  const methods = [];
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (path === '/api/bookmarks') return route.fulfill({ json: { success: true, data: saved ? [scholarship] : [] } });
    if (path === `/api/bookmarks/${scholarship._id}`) {
      methods.push(request.method());
      if (request.method() === 'DELETE') saved = false;
      if (request.method() === 'PUT') saved = true;
      if (request.method() === 'POST') saved = !saved;
      return route.fulfill({ json: { success: true, bookmarked: saved } });
    }
    return route.fulfill({ json: { success: true, unreadCount: 0, data: [] } });
  });
  await page.goto('/saved');
  await page.getByRole('button', { name: `Remove ${scholarship.title} from saved`, exact: true }).click();
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  saved = true;
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('Saved again.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `Remove ${scholarship.title} from saved`, exact: true })).toHaveCount(1);
  expect(saved).toBe(true); expect(methods).toEqual(['DELETE', 'PUT']);
});

test('switching signed-in accounts clears the previous inbox before the new account reads complete', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'first-session');
    localStorage.setItem('user', JSON.stringify({ id: 'first-user', name: 'First student' }));
  });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const first = route.request().headers().authorization === 'Bearer first-session';
    if (path.endsWith('/unread-count')) return route.fulfill({ json: { success: true, unreadCount: first ? 1 : 0 } });
    if (path.endsWith('/notifications')) return route.fulfill({ json: { success: true, unreadCount: first ? 1 : 0,
      notifications: first ? [{ _id: 'private-note', title: 'First account private update', message: 'Fixture only', type: 'SYSTEM', isRead: false }] : [] } });
    return route.fulfill({ json: { success: true, data: [], total: 0 } });
  });
  await page.goto('/scholarships');
  await page.getByRole('button', { name: /^View notifications/ }).click();
  await expect(page.getByText('First account private update', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem('token', 'second-session');
    localStorage.setItem('user', JSON.stringify({ id: 'second-user', name: 'Second student' }));
    window.dispatchEvent(new Event('auth-changed'));
  });
  await expect(page.getByRole('dialog', { name: /^Your updates/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^View notifications/ }).click();
  await expect(page.getByRole('heading', { name: 'No updates yet', exact: true })).toBeVisible();
  await expect(page.getByText('First account private update', { exact: true })).toHaveCount(0);
});

const impact = {
  changes: [{ ruleId: "income", previousStatus: "failed", currentStatus: "passed", oldRequirement: "Annual income ≤ ₹2,50,000", newRequirement: "Annual income ≤ ₹3,00,000", profileValue: "₹2,80,000",
    oldEvidence: { url: "https://example.gov.in/previous.pdf", quote: "Synthetic old ceiling: 250000." },
    newEvidence: { url: "https://example.gov.in/current.pdf", quote: "Synthetic new ceiling: 300000." } }],
  remainingUnknown: [{ ruleId: "manual", requirement: "Review additional official conditions" }], remainingFailed: [],
  caveat: "This checks recorded criteria against your saved profile. It does not confirm an award.",
};

async function mockAlerts(page) {
  let preferences = { instantMatch: true, deadlineAlerts: true, deadline7Days: true, deadline48Hours: true, newGrantsInState: true, weeklyDigest: true, channels: { inApp: true, email: false }, timezone: "Asia/Kolkata", minMatchScore: 70 };
  const saved = [];
  await page.addInitScript(() => {
    localStorage.setItem("token", "synthetic-test-token");
    localStorage.setItem("user", JSON.stringify({ _id: "synthetic-user", name: "Test student", email: "student@example.invalid" }));
  });
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/preferences")) {
      if (route.request().method() === "PUT") { preferences = route.request().postDataJSON(); saved.push(preferences); }
      return route.fulfill({ json: { success: true, preferences } });
    }
    if (url.pathname.endsWith("/unread-count")) return route.fulfill({ json: { success: true, unreadCount: 1 } });
    if (url.pathname.endsWith("/notifications")) return route.fulfill({ json: { success: true, unreadCount: 1, notifications: [{ _id: "synthetic-notification", type: "ELIGIBILITY_CHANGED", title: "A recorded criterion now passes", message: "Synthetic example only.", isRead: false, createdAt: "2026-10-13T00:00:00Z", data: impact }] } });
    return route.fulfill({ json: { success: true, data: [], profile: null } });
  });
  return saved;
}

for (const width of [390, 1440]) {
  test(`eligibility-change opt-in and evidence card work at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const saved = await mockAlerts(page);
    await page.goto("/settings?tab=notifications");
    const toggle = page.getByRole("switch", { name: "Eligibility changes that affect me", exact: true });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    const openings = page.getByRole("switch", { name: "Saved scholarships opening", exact: true });
    await expect(openings).toHaveAttribute("aria-checked", "true");
    await openings.click();
    await page.getByRole("button", { name: "Save alert settings", exact: true }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].openingAlerts).toBe(false);
    expect(saved[0].eligibilityChanges).toBe(true);
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: /View notifications/ }).filter({ visible: true }).first().click();
    const dialog = page.getByRole("dialog", { name: /Your updates/ });
    await dialog.getByText("See what changed for you", { exact: true }).click();
    await expect(dialog.getByText("₹2,80,000", { exact: true })).toBeVisible();
    await expect(dialog.getByText(impact.changes[0].oldRequirement, { exact: true })).toBeVisible();
    await expect(dialog.getByText(impact.changes[0].newRequirement, { exact: true })).toBeVisible();
    await expect(dialog.getByRole("link", { name: "New wording" })).toHaveAttribute("href", "https://example.gov.in/current.pdf");
    await expect(dialog.getByText("Review additional official conditions", { exact: true })).toBeVisible();
    await dialog.getByRole("link", { name: "Check your saved details" }).click();
    await expect(page).toHaveURL(/\/navigator$/);
    await expect(page.getByRole("dialog", { name: /Your updates/ })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
