import { test, expect } from "@playwright/test";

const item = (title) => ({ _id: title, slug: title, title, organization: "Example Department", state: "All India", status: "open", rules: [], applicationLink: "https://example.gov.in/apply" });
const list = (title, extra = {}) => ({ success: true, data: [item(title)], count: 1, total: 1, totalPages: 1, ...extra });
const starting = { status: 503, headers: { "retry-after": "1" }, json: { success: false, error: { code: "DATABASE_INITIALIZING" } } };
const user = { _id: "u1", name: "Test Student", email: "student@example.test", role: "user" };

async function setup(page, answer, { signedIn = false } = {}) {
	const calls = [];
	if (signedIn) await page.addInitScript((value) => { localStorage.setItem("token", "synthetic-token"); localStorage.setItem("user", JSON.stringify(value)); }, user);
	await page.route("**/api/**", (route) => {
		const request = route.request(), path = new URL(request.url()).pathname;
		if (path.endsWith("/scholarships") || path.endsWith("/scholarships/discover")) { calls.push(request.method()); return answer(route, calls.length); }
		if (path.includes("/auth/")) return route.fulfill({ json: { success: true, user, data: user } });
		return route.fulfill({ json: { success: true, data: [], count: 0 } });
	});
	return calls;
}

for (const signedIn of [false, true]) test(`a slow start opens the list by itself for ${signedIn ? "a signed-in student" : "a guest"}`, async ({ page }, info) => {
	let ready = false;
	const calls = await setup(page, (route) => route.fulfill(ready ? { json: list("Example scholarship", { personalized: signedIn }) } : starting), { signedIn });
	await page.goto("/scholarships");
	await expect(page.getByRole("heading", { name: "Getting your scholarships ready" })).toBeVisible();
	await expect(page.locator(".waiting-student.is-waiting")).toBeVisible();
	await expect(page.getByText(/0\s*scholarships/)).toHaveCount(0);
	await expect(page.getByText(/don’t have your details yet/)).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("starting.png") });
	ready = true;
	await expect(page.getByRole("heading", { name: "Example scholarship" }).last()).toBeVisible();
	await expect(page.locator(".waiting-student")).toHaveCount(0);
	expect(new Set(calls)).toEqual(new Set([signedIn ? "POST" : "GET"]));
});

test("a return visit shows the last list at once and replaces it when the new one arrives", async ({ page }) => {
	let mode = "first", release;
	await setup(page, async (route) => { if (mode === "first") return route.fulfill({ json: list("Earlier scholarship") }); await new Promise((done) => { release = done; }); return route.fulfill({ json: list("Newer scholarship") }); });
	await page.goto("/scholarships");
	await expect(page.locator(".sd-paper-card").getByText("Earlier scholarship")).toBeVisible();
	mode = "later"; await page.reload();
	await expect(page.locator(".sd-paper-card").getByText("Earlier scholarship")).toBeVisible();
	await expect(page.getByText(/This is the list from a moment ago/)).toBeVisible();
	await expect.poll(() => typeof release).toBe("function"); release();
	await expect(page.locator(".sd-paper-card").getByText("Newer scholarship")).toBeVisible();
	await expect(page.getByText(/This is the list from/)).toHaveCount(0);
});

for (const width of [320, 1280]) test(`a real failure says so, invents no count and can be retried at ${width}px`, async ({ page }, info) => {
	let broken = true;
	await setup(page, (route) => route.fulfill(broken ? { status: 500, json: { success: false } } : { json: list("Example scholarship") }));
	await page.setViewportSize({ width, height: 900 }); await page.goto("/scholarships");
	await expect(page.getByRole("alert").getByRole("heading", { name: "We couldn’t load the scholarships just now." })).toBeVisible();
	await expect(page.locator(".waiting-student.is-worried")).toBeVisible();
	await expect(page.getByText(/0\s*scholarships/)).toHaveCount(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
	await page.locator(".udaan-status").scrollIntoViewIfNeeded(); await page.screenshot({ path: info.outputPath(`failed-${width}.png`) });
	broken = false; await page.getByRole("button", { name: "Try again" }).click();
	await expect(page.locator(".sd-paper-card").getByText("Example scholarship")).toBeVisible();
});
