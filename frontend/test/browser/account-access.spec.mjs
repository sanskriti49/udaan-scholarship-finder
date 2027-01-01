import { test, expect } from "@playwright/test";

const user = { id: "u", name: "Asha", email: "asha@example.invalid", role: "student", authProvider: "local", googleLinked: false, emailVerified: true, canConfirmEmail: false };
async function serve(page, answers = {}) {
	const calls = [];
	await page.route("**/api/**", (route) => {
		const request = route.request(), key = `${request.method()} ${new URL(request.url()).pathname.replace("/api", "")}`;
		calls.push({ key, body: request.postDataJSON?.() ?? null, token: request.headers().authorization });
		const answer = answers[key];
		return route.fulfill(typeof answer === "function" ? answer(calls.filter((call) => call.key === key).length) : answer ?? { json: { success: true, data: [], unreadCount: 0 } });
	});
	return calls;
}
const signIn = (page, details = user) => page.addInitScript((value) => { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", "1"); localStorage.setItem("token", "old-token"); localStorage.setItem("user", JSON.stringify(value)); } }, details);
const stored = (page) => page.evaluate(() => localStorage.getItem("token"));
const fits = async (page) => { await page.setViewportSize({ width: 360, height: 740 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); };

test("a student who forgot their password can ask for a link from the sign-in page", async ({ page }) => {
	const calls = await serve(page, { "POST /auth/forgot-password": (n) => n === 1 ? { status: 503, json: { message: "We can’t send emails right now." } } : { json: { success: true } } });
	await page.goto("/login");
	await page.locator("#login-email").fill(user.email);
	await page.getByRole("link", { name: "Forgot password?" }).click();
	await expect(page.getByLabel("Email address")).toHaveValue(user.email);
	await page.getByRole("button", { name: "Send me a link" }).click();
	await expect(page.getByRole("alert")).toHaveText("We can’t send emails right now.");
	await page.getByRole("button", { name: "Send me a link" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Check your email.");
	expect(calls.at(-1).body).toEqual({ email: user.email });
	await expect(page.locator('head meta[name="robots"]')).toHaveAttribute("content", "noindex");
	await fits(page);
});

test("the reset link sets a new password, signs in, and does not stay in the address bar", async ({ page }) => {
	const calls = await serve(page, { "POST /auth/reset-password": (n) => n === 1 ? { status: 400, json: { message: "That password is too easy to guess" } } : { json: { success: true, token: "new-token", user } } });
	await page.goto("/reset-password#token=abc");
	await expect(page).toHaveURL(/\/reset-password$/);
	await page.getByLabel("New password").fill("password1");
	await page.getByRole("button", { name: "Save new password" }).click();
	await expect(page.getByRole("alert")).toHaveText("That password is too easy to guess");
	await page.getByLabel("New password").fill("a much better one");
	await fits(page);
	await page.getByRole("button", { name: "Save new password" }).click();
	await expect(page).toHaveURL(/4173\/$/);
	expect(await stored(page)).toBe("new-token");
	expect(calls.filter((call) => call.key.includes("reset")).at(-1).body).toEqual({ token: "abc", password: "a much better one" });
});

test("a used, expired or empty reset link offers a new one", async ({ page }) => {
	await serve(page, { "POST /auth/reset-password": { status: 400, json: { message: "old", error: { code: "LINK_EXPIRED" } } } });
	await page.goto("/reset-password");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link doesn’t work any more.");
	await page.goto("/login");
	await page.goto("/reset-password#token=abc");
	await page.getByLabel("New password").fill("a much better one");
	await page.getByRole("button", { name: "Save new password" }).click();
	await page.getByRole("link", { name: "Send me a new link" }).click();
	await expect(page).toHaveURL(/\/forgot-password$/);
});

test("a new student is reminded to confirm their email until the link is opened", async ({ page }) => {
	const waiting = { ...user, emailVerified: false, canConfirmEmail: true };
	await signIn(page, waiting);
	let confirmed = false;
	const calls = await serve(page, { "GET /auth/me": () => ({ json: { success: true, user: confirmed ? user : waiting } }), "POST /auth/confirm-email": (n) => { if (n === 1) return { status: 503, json: {} }; confirmed = true; return { json: { success: true } }; } });
	await page.goto("/scholarships");
	const notice = page.getByRole("complementary", { name: "Confirm your email" });
	await expect(notice).toContainText(user.email);
	await notice.getByRole("button", { name: "Send it again" }).click();
	await expect.poll(() => calls.some((call) => call.key === "POST /auth/confirm-email/resend")).toBe(true);
	await fits(page);
	await page.goto("/confirm-email#token=abc");
	await page.getByRole("button", { name: "Try again" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your email is confirmed.");
	await expect(page).toHaveURL(/\/confirm-email$/);
	await page.getByRole("link", { name: "See scholarships" }).click();
	await expect(notice).toHaveCount(0);
});

test("settings changes the password and signs out other devices without ending this visit", async ({ page }) => {
	await signIn(page);
	let sessions = [{ id: "a", device: "Chrome on Android", lastSeenAt: "2026-12-30T06:00:00Z", current: true }, { id: "b", device: "Edge on Windows", lastSeenAt: "2026-12-29T06:00:00Z", current: false }];
	const calls = await serve(page, {
		"GET /auth/sessions": () => ({ json: { success: true, data: sessions } }),
		"DELETE /auth/sessions/b": () => { sessions = sessions.slice(0, 1); return { json: { success: true } }; },
		"POST /auth/password": (n) => n === 1 ? { status: 400, json: { message: "That isn’t your current password.", error: { field: "currentPassword" } } } : { json: { success: true, token: "new-token", user } },
	});
	await page.goto("/settings?tab=security");
	await page.getByRole("button", { name: "Sign out Edge on Windows" }).click();
	await expect(page.getByText("Edge on Windows")).toHaveCount(0);
	await page.getByRole("button", { name: "Change password" }).click();
	await page.getByLabel("Current password").fill("wrong");
	await page.getByLabel("New password, at least 8 characters").fill("a much better one");
	await page.getByRole("button", { name: "Save new password" }).click();
	await expect(page.getByRole("alert")).toHaveText("That isn’t your current password.");
	expect(await stored(page)).toBe("old-token");
	await fits(page);
	await page.getByLabel("Current password").fill("right");
	await page.getByRole("button", { name: "Save new password" }).click();
	await expect(page.getByRole("button", { name: "Change password" })).toBeVisible();
	expect(await stored(page)).toBe("new-token");
	await expect.poll(() => calls.filter((call) => call.key === "GET /auth/sessions").at(-1).token).toBe("Bearer new-token");
});

test("a student who uses Google is not offered a password, and logging out ends the session on the server", async ({ page }) => {
	await signIn(page, { ...user, authProvider: "google", googleLinked: true });
	const calls = await serve(page);
	await page.goto("/settings?tab=security");
	await expect(page.getByText("You sign in with Google")).toBeVisible();
	await expect(page.getByRole("button", { name: "Change password" })).toHaveCount(0);
	await page.getByRole("button", { name: /account|asha/i }).first().click();
	await page.locator(".site-nav-logout:visible").click();
	await expect.poll(() => calls.find((call) => call.key === "POST /auth/logout")?.token).toBe("Bearer old-token");
	expect(await stored(page)).toBe(null);
});

test("an administrator sees what needs attention", async ({ page }) => {
	await signIn(page, { ...user, role: "admin" });
	const never = { ok: 5, refused: 1, failed: 0 };
	await serve(page, { "GET /admin/status": { json: { success: true, data: { checkedAt: "2026-12-30T06:00:00Z", server: { upSeconds: 60 }, requests: { answers: never, medianMs: 12, slowestFivePercentMs: 90, recentFailures: [] }, alerts: { active: false, failing: ["deadline"], jobs: { deadline: { lastSuccessAt: null, lastError: "timed out" } } }, email: { configured: false, via: null, sentLastDay: 0, failedLastDay: null }, queue: null, stored: { accounts: 3 } } } } });
	await page.goto("/admin/status");
	await expect(page.getByText("Alerts are switched off on the server")).toBeVisible();
	await expect(page.getByText("Last-date reminders failed last time: timed out")).toBeVisible();
	await fits(page);
});

test("a student can delete their account from settings", async ({ page }) => {
	await signIn(page);
	const calls = await serve(page, { "DELETE /auth/me": (n) => n === 1 ? { status: 400, json: { message: "That isn’t your current password.", error: { field: "password" } } } : { json: { success: true } } });
	await page.goto("/settings?tab=security");
	await page.getByRole("button", { name: "Delete account" }).click();
	await page.getByLabel("Your password").fill("wrong");
	await page.getByRole("button", { name: "Delete my account for good" }).click();
	await expect(page.getByRole("alert")).toHaveText("That isn’t your current password.");
	expect(await stored(page)).toBe("old-token");
	await fits(page);
	await page.getByLabel("Your password").fill("right");
	await page.getByRole("button", { name: "Delete my account for good" }).click();
	await expect(page).toHaveURL(/4173\/$/);
	expect(await stored(page)).toBe(null);
	expect(calls.filter((call) => call.key === "DELETE /auth/me").at(-1).body).toEqual({ password: "right" });
	await page.setViewportSize({ width: 1280, height: 800 });
	await expect(page.getByRole("banner").getByRole("link", { name: /log in|sign in/i }).first()).toBeVisible();
	await expect(page).toHaveURL(/4173\/$/);
});

test("a student who uses Google types their email to delete their account", async ({ page }) => {
	await signIn(page, { ...user, authProvider: "google", googleLinked: true });
	const calls = await serve(page);
	await page.goto("/settings?tab=security");
	await page.getByRole("button", { name: "Delete account" }).click();
	await page.getByLabel(`Type ${user.email} to confirm`).fill(user.email);
	await page.getByRole("button", { name: "Delete my account for good" }).click();
	await expect.poll(() => calls.find((call) => call.key === "DELETE /auth/me")?.body).toEqual({ email: user.email });
});

test("the data download includes saved scholarships", async ({ page }) => {
	await signIn(page);
	await serve(page, { "GET /bookmarks": { json: { success: true, data: [{ _id: "s", title: "Merit Award", organization: "A Trust", deadline: null, bookmarkedAt: "2026-12-30T06:00:00Z" }] } }, "GET /user/profile": { json: { success: true, data: { state: "Bihar" } } }, "GET /notifications/preferences": { json: { success: true, preferences: {} } } });
	await page.goto("/settings?tab=security");
	const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download my data" }).click()]);
	const { readFile } = await import("node:fs/promises"), file = JSON.parse(await readFile(await download.path(), "utf8"));
	expect(file.savedScholarships).toEqual([{ title: "Merit Award", organization: "A Trust", deadline: null, savedOn: "2026-12-30T06:00:00Z" }]);
});

test("on its last day a saved scholarship says it closes today, and the day before it says tomorrow", async ({ page }) => {
	await signIn(page);
	await serve(page, { "GET /bookmarks": { json: { success: true, data: [{ _id: "012345678901234567890123", title: "Merit Award", organization: "A Trust", status: "closing_soon", deadline: "2027-01-31T18:29:59.999Z", applicationLink: "https://example.gov.in", rules: [], requiredDocuments: [], bookmarkedAt: "2026-12-30T06:00:00Z" }] } } });
	for (const [now, text] of [["2027-01-31T10:00:00+05:30", "Closes today"], ["2027-01-30T10:00:00+05:30", "Closes tomorrow"]]) {
		await page.clock.setFixedTime(new Date(now));
		await page.goto("/saved");
		await page.getByRole("button", { name: /Merit Award/ }).first().click();
		await expect(page.getByRole("dialog").getByText(text, { exact: true }).first()).toBeVisible();
	}
});

test("support shows one real address, and the privacy page can be found", async ({ page }) => {
	await serve(page);
	await page.goto("/support");
	const email = page.locator('main a[href^="mailto:"]').first(), address = (await email.textContent()).trim();
	expect(await email.getAttribute("href")).toBe(`mailto:${address}`);
	await expect(page.getByText(/udaan\.com|98765 43210|helpline/i)).toHaveCount(0);
	await page.getByRole("contentinfo").getByRole("link", { name: "Privacy" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your privacy");
	await expect(page.locator(`main a[href="mailto:${address}"]`)).toBeVisible();
	await fits(page);
});
