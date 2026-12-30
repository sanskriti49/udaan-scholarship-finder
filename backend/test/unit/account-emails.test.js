import test from "node:test";
import assert from "node:assert/strict";
import { emailService, parseSender } from "../../src/services/emailService.js";
import { passwordProblem } from "../../src/services/accountService.js";
import { renderEmail } from "../../src/services/emailTemplates.js";
import { frontendAddress, isProduction } from "../../src/config/environment.js";
import NotificationLog from "../../src/models/NotificationLog.js";
import { deviceName } from "../../src/services/sessionService.js";

const env = (t, values) => { for (const [key, value] of Object.entries(values)) { const before = process.env[key]; t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; }); if (value === undefined) delete process.env[key]; else process.env[key] = value; } };
const link = "/reset-password#token=secret-token-value";

test("on Render, email goes over HTTPS with the reset link in the message and nowhere else", async (t) => {
	env(t, { RENDER: "true", NODE_ENV: undefined, FRONTEND_URL: "https://udaan.example, https://other.example", BREVO_API_KEY: "key", EMAIL_FROM: "Udaan <hello@example.invalid>", EMAIL_LOGO_URL: undefined });
	const logs = t.mock.method(NotificationLog, "create", async () => {}), printed = ["log", "warn", "error"].map((name) => t.mock.method(console, name, () => {}));
	const calls = t.mock.method(globalThis, "fetch", async () => Response.json({ messageId: "m1" }, { status: 201 }));
	assert.deepEqual(await emailService.sendEmail({ to: "s@example.invalid", type: "PASSWORD_RESET", data: { name: "Asha Devi", link } }), { success: true, messageId: "m1" });
	const [url, { headers, body }] = calls.mock.calls[0].arguments, message = JSON.parse(body);
	assert.equal(url, "https://api.brevo.com/v3/smtp/email");
	assert.equal(headers["api-key"], "key");
	assert.deepEqual([message.sender, message.to], [{ name: "Udaan", email: "hello@example.invalid" }, [{ email: "s@example.invalid" }]]);
	assert.match(message.htmlContent, /https:\/\/udaan\.example\/reset-password#token=secret-token-value/);
	assert.match(message.htmlContent, /https:\/\/udaan\.example\/email\/reader\.png/);
	assert.doesNotMatch(message.htmlContent, /cid:/);
	assert.doesNotMatch(JSON.stringify([logs.mock.calls.map((call) => call.arguments), printed.map((item) => item.mock.calls.map((call) => call.arguments))]), /secret-token/);
});

test("a refused key is tried once, a busy service twice, and both are reported as failures", async (t) => {
	env(t, { BREVO_API_KEY: "key", EMAIL_FROM: "hello@example.invalid" });
	t.after(() => { emailService.unreachableUntil = 0; });
	t.mock.method(NotificationLog, "create", async () => {});
	for (const name of ["log", "warn", "error"]) t.mock.method(console, name, () => {});
	const input = { to: "s@example.invalid", type: "SYSTEM", data: { title: "T", message: "M" } };
	for (const [status, tries] of [[401, 1], [503, 2]]) {
		const calls = t.mock.method(globalThis, "fetch", async () => Response.json({ message: "no" }, { status }));
		assert.equal((await emailService.sendEmail(input)).success, false);
		assert.equal(calls.mock.callCount(), tries);
		assert.equal(emailService.accepts(), false, "a refused key stops further promises");
		calls.mock.restore();
	}
});

test("a mail server that cannot be reached is noticed, so nobody is told an email was sent", async (t) => {
	env(t, { RENDER: "true", BREVO_API_KEY: undefined, SMTP_HOST: undefined });
	const before = { isConfigured: emailService.isConfigured, transporter: emailService.transporter, unreachableUntil: emailService.unreachableUntil };
	t.after(() => Object.assign(emailService, before));
	for (const name of ["log", "warn", "error"]) t.mock.method(console, name, () => {});
	t.mock.method(NotificationLog, "create", async () => {});
	let blocked = true;
	Object.assign(emailService, { unreachableUntil: 0, isConfigured: true, transporter: { verify: async () => { throw Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }); }, sendMail: async () => { if (blocked) throw Object.assign(new Error("x"), { code: "ESOCKET" }); return { messageId: "m" }; } } });
	assert.equal(emailService.accepts(), true);
	await emailService.verifyConnection();
	assert.deepEqual([emailService.accepts(), emailService.status().reachable], [false, false]);
	blocked = false;
	await emailService.sendEmail({ to: "s@example.invalid", type: "SYSTEM", data: { title: "T", message: "M" } });
	assert.equal(emailService.accepts(), true);
});

test("account emails explain themselves and do not offer to switch alerts off", () => {
	for (const type of ["PASSWORD_RESET", "CONFIRM_EMAIL", "PASSWORD_CHANGED", "SIGN_IN_WITH_GOOGLE"]) {
		const { subject, html, text } = renderEmail(type, { name: '<img src=x onerror="1">', link }, { frontendUrl: "https://udaan.example", logoSrc: "logo" });
		assert.ok(subject && text.includes("https://udaan.example/reset-password#token="));
		assert.doesNotMatch(html, /Choose which emails|<img src=x/);
	}
	assert.match(renderEmail("SYSTEM", { title: "T", message: "M" }, { frontendUrl: "https://udaan.example", logoSrc: "logo" }).html, /Choose which emails/);
});

test("Render counts as production even when NODE_ENV was forgotten", (t) => {
	env(t, { FRONTEND_URL: undefined });
	assert.deepEqual([isProduction({}), isProduction({ RENDER: "true" }), isProduction({ NODE_ENV: "production" })], [false, true, true]);
	assert.equal(frontendAddress(), "http://localhost:5173");
});

test("passwords, senders and devices are read sensibly", () => {
	assert.equal(passwordProblem("a good long one"), null);
	for (const bad of [undefined, "short", "aaaaaaaaaa", "password123", "x1".repeat(40), "me@example.invalid"]) assert.ok(passwordProblem(bad, { email: "ME@example.invalid" }), String(bad));
	assert.deepEqual([parseSender('"Udaan" <a@b.c>'), parseSender("a@b.c")], [{ name: "Udaan", email: "a@b.c" }, { email: "a@b.c" }]);
	assert.deepEqual([deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18) Version/18 Mobile Safari/604"), deviceName("")], ["Safari on iPhone", "Unknown device"]);
});
