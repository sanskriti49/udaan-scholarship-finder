import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

process.env.JWT_SECRET = "durable-accounts-secret-only";
process.env.REDIS_URL = `redis://${process.env.NAVIGATOR_TEST_REDIS}`;
const [{ default: authRoutes }, { default: User }, { default: Session }, { default: AccountToken }, { emailService }, { closeRedisClient, isRedisAvailable }] = await Promise.all([
	import("../../src/routes/authRoutes.js"), import("../../src/models/User.js"), import("../../src/models/Session.js"), import("../../src/models/AccountToken.js"),
	import("../../src/services/emailService.js"), import("../../src/config/redis.js"),
]);
const { closeReminderQueue } = await import("../../src/queues/reminderQueue.js");

let server, base, sent = [], visitor = 1;
const tokenIn = (email) => email.data.link.split("#token=")[1];
const lastEmail = async (type) => {
	for (let n = 0; n < 50; n++) { const found = sent.findLast((email) => email.type === type); if (found) return found; await new Promise((done) => setTimeout(done, 20)); }
	throw new Error(`No ${type} email`);
};
const call = async (method, path, { token, body, device = "Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile Safari/537.36" } = {}) => {
	const response = await fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json", "User-Agent": device, "X-Forwarded-For": `10.9.${visitor >> 8}.${visitor++ & 255}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
	return { status: response.status, body: await response.json() };
};
const join = async (email, password = "first-password-1") => (await call("POST", "/register", { body: { name: "Asha", email, password } })).body;

before(async () => {
	await mongoose.connect(process.env.NAVIGATOR_TEST_MONGO, { dbName: "udaan_accounts_test" });
	await Promise.all([User.init(), Session.init(), AccountToken.init()]);
	emailService.sendEmail = async (email) => { sent.push(email); return { success: true, messageId: "test" }; };
	const app = express().use(express.json()).use(authRoutes);
	server = await new Promise((done) => { const s = app.listen(0, "127.0.0.1", () => done(s)); });
	base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server?.closeAllConnections(); server?.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); await closeReminderQueue(); await closeRedisClient(); });

test("a forgotten password is replaced once, and every earlier sign-in stops working", async () => {
	const phone = await join("reset@example.invalid"), cafe = (await call("POST", "/login", { body: { email: "reset@example.invalid", password: "first-password-1" } })).body;
	assert.equal((await call("GET", "/me", { token: cafe.token })).status, 200);
	const unknown = await call("POST", "/forgot-password", { body: { email: "nobody@example.invalid" } });
	const known = await call("POST", "/forgot-password", { body: { email: "Reset@Example.invalid" } });
	assert.deepEqual([known.status, known.body], [unknown.status, unknown.body], "nobody can test who has an account");
	const token = tokenIn(await lastEmail("PASSWORD_RESET"));
	assert.equal(await AccountToken.countDocuments({ hash: token }), 0, "only a hash is stored");
	const weak = await call("POST", "/reset-password", { body: { token, password: "short" } });
	assert.equal(weak.status, 400);
	const both = await Promise.all([1, 2].map(() => call("POST", "/reset-password", { body: { token, password: "second-password-2" } })));
	assert.deepEqual(both.map((answer) => answer.status).sort(), [200, 400], "a refused password keeps the link, and the link works once");
	const fresh = both.find((answer) => answer.status === 200).body;
	for (const old of [phone, cafe]) { const answer = await call("GET", "/me", { token: old.token }); assert.deepEqual([answer.status, answer.body.error.code], [401, "SESSION_ENDED"]); }
	assert.equal((await call("GET", "/me", { token: fresh.token })).body.user.emailVerified, true);
	assert.notEqual((await call("POST", "/login", { body: { email: "reset@example.invalid", password: "first-password-1" } })).status, 200);
	assert.equal((await call("POST", "/login", { body: { email: "reset@example.invalid", password: "second-password-2" } })).status, 200);
	assert.equal((await lastEmail("PASSWORD_CHANGED")).to, "reset@example.invalid");
});

test("expired and made-up links are refused", async () => {
	await join("late@example.invalid");
	sent = [];
	await call("POST", "/forgot-password", { body: { email: "late@example.invalid" } });
	const token = tokenIn(await lastEmail("PASSWORD_RESET"));
	await AccountToken.updateMany({ purpose: "reset" }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
	for (const bad of [token, "x".repeat(43), "", null, { $ne: null }]) {
		assert.equal((await call("POST", "/reset-password", { body: { token: bad, password: "second-password-2" } })).body.error?.code, "LINK_EXPIRED");
		assert.equal((await call("POST", "/confirm-email", { body: { token: bad } })).body.error?.code, "LINK_EXPIRED");
	}
});

test("a new email is confirmed by its link, twice if a mail app opened it first", async () => {
	sent = [];
	const { token, user } = await join("confirm@example.invalid");
	assert.equal(user.emailVerified, false);
	const link = tokenIn(await lastEmail("CONFIRM_EMAIL"));
	assert.equal((await call("POST", "/reset-password", { body: { token: link, password: "second-password-2" } })).status, 400, "a confirmation link cannot change a password");
	for (let n = 0; n < 2; n++) assert.equal((await call("POST", "/confirm-email", { body: { token: link } })).status, 200);
	assert.equal((await call("GET", "/me", { token })).body.user.emailVerified, true);
	assert.equal((await call("POST", "/confirm-email/resend", { token })).body.alreadyConfirmed, true);
});

test("someone who signs in with Google is told so by email, and gets no reset link", async () => {
	sent = [];
	await User.create({ name: "G", email: "google@example.invalid", authProvider: "google", googleId: "sub-1" });
	assert.equal((await call("POST", "/forgot-password", { body: { email: "google@example.invalid" } })).status, 200);
	await lastEmail("SIGN_IN_WITH_GOOGLE");
	assert.ok(!sent.some((email) => email.type === "PASSWORD_RESET"));
});

test("one device, or all others, can be signed out", async () => {
	const email = "devices@example.invalid", first = await join(email);
	const signIn = async (device) => (await call("POST", "/login", { device, body: { email, password: "first-password-1" } })).body.token;
	const laptop = await signIn("Mozilla/5.0 (Windows NT 10.0) Firefox/140.0"), cafe = await signIn("Mozilla/5.0 (Windows NT 10.0) Chrome/140 Edg/140");
	const list = (await call("GET", "/sessions", { token: first.token })).body.data;
	assert.deepEqual(list.map((item) => item.device).sort(), ["Chrome on Android", "Edge on Windows", "Firefox on Windows"]);
	assert.deepEqual(list.filter((item) => item.current).map((item) => item.device), ["Chrome on Android"]);
	const stranger = await join("stranger@example.invalid"), target = list.find((item) => item.device.startsWith("Edge")).id;
	await call("DELETE", `/sessions/${target}`, { token: stranger.token });
	assert.equal((await call("GET", "/me", { token: cafe })).status, 200, "only your own devices");
	await call("DELETE", `/sessions/${target}`, { token: first.token });
	assert.equal((await call("GET", "/me", { token: cafe })).status, 401);
	assert.equal((await call("DELETE", "/sessions", { token: first.token })).body.ended, 1);
	assert.deepEqual([(await call("GET", "/me", { token: laptop })).status, (await call("GET", "/me", { token: first.token })).status], [401, 200]);
	await call("POST", "/logout", { token: first.token });
	assert.equal((await call("GET", "/me", { token: first.token })).status, 401);
});

test("sign-ins from before this change keep working until the student ends them", async () => {
	const { user } = await join("before@example.invalid"), old = jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: "7d" });
	assert.equal((await call("GET", "/me", { token: old })).status, 200);
	await new Promise((done) => setTimeout(done, 1100));
	const { body } = await call("DELETE", "/sessions", { token: old });
	assert.equal((await call("GET", "/me", { token: old })).status, 401);
	assert.equal((await call("GET", "/me", { token: body.token })).status, 200, "the student asking is not signed out");
});

test("changing a password needs the current one, and a wrong one does not sign you out", async () => {
	const { token } = await join("change@example.invalid");
	const wrong = await call("POST", "/password", { token, body: { currentPassword: "nope", newPassword: "second-password-2" } });
	assert.deepEqual([wrong.status, wrong.body.error.field], [400, "currentPassword"]);
	const right = await call("POST", "/password", { token, body: { currentPassword: "first-password-1", newPassword: "second-password-2" } });
	assert.equal(right.status, 200);
	assert.deepEqual([(await call("GET", "/me", { token })).status, (await call("GET", "/me", { token: right.body.token })).status], [401, 200]);
});

test("deleting an account removes everything saved about that student and nobody else", async () => {
	const names = ["Bookmark", "EligibilityAlertDelivery", "Notification", "NotificationLog", "NotificationPreference", "UserProfile"];
	const models = await Promise.all(names.map(async (name) => (await import(`../../src/models/${name}.js`)).default));
	// A model that gains a student reference has to be added to the deletion, or this fails.
	const { readdir } = await import("node:fs/promises"), folder = new URL("../../src/models/", import.meta.url);
	for (const file of await readdir(folder)) await import(new URL(file, folder));
	const holders = mongoose.modelNames().filter((name) => mongoose.model(name).schema.path("user")).sort();
	assert.deepEqual(holders, [...names, "AccountToken", "Session"].sort());

	const leaving = await join("leaving@example.invalid"), staying = await join("staying@example.invalid"), db = mongoose.connection.db;
	const { reminderQueue } = await import("../../src/queues/reminderQueue.js");
	for (let n = 0; n < 100 && !isRedisAvailable(); n++) await new Promise((done) => setTimeout(done, 50));
	assert.ok(isRedisAvailable(), "the reminder queue is part of this check");
	for (const { user } of [leaving, staying]) {
		const id = new mongoose.Types.ObjectId(user.id);
		// Written directly, because only who owns a row matters here.
		await Promise.all(models.map((model) => model.collection.insertOne({ user: id, scholarship: new mongoose.Types.ObjectId(), version: new mongoose.Types.ObjectId(), dedupKey: user.id })));
		await mongoose.model("NotificationLog").collection.insertOne({ recipient: user.email });
		for (const name of ["navigator_runs", "discovery_searches"]) await db.collection(name).insertOne({ _id: `${name}-${user.id}`, ownerId: user.id });
		await reminderQueue.add("sendDeadlineReminder", { userId: user.id, email: user.email }, { jobId: `test_${user.id}`, delay: 864e5 });
	}
	const left = async ({ user }) => {
		const id = new mongoose.Types.ObjectId(user.id), counts = {};
		for (const name of holders) counts[name] = await mongoose.model(name).collection.countDocuments({ $or: [{ user: id }, { recipient: user.email }] });
		for (const name of ["navigator_runs", "discovery_searches"]) counts[name] = await db.collection(name).countDocuments({ ownerId: user.id });
		counts.User = await User.countDocuments({ _id: id });
		counts.queued = (await reminderQueue.getJobs(["delayed"])).filter((job) => job.data.userId === user.id).length;
		return counts;
	};
	const before = await left(staying);
	assert.ok(Object.values(before).every((count) => count > 0), JSON.stringify(before));

	for (const body of [undefined, {}, { password: "wrong" }, { password: { $ne: null } }, { email: "leaving@example.invalid" }])
		assert.equal((await call("DELETE", "/me", { token: leaving.token, body })).status, 400);
	assert.equal((await call("GET", "/me", { token: leaving.token })).status, 200, "a wrong password does not sign the student out");
	assert.equal((await call("DELETE", "/me", { token: leaving.token, body: { password: "first-password-1" } })).status, 200);
	assert.ok(Object.values(await left(leaving)).every((count) => count === 0), JSON.stringify(await left(leaving)));
	assert.deepEqual(await left(staying), before);
	assert.equal((await call("GET", "/me", { token: leaving.token })).status, 401);
	assert.ok((await join("leaving@example.invalid")).token, "the address can be used again");
});

test("students who use Google confirm with their email, and administrators cannot delete themselves", async () => {
	const { startSession } = await import("../../src/services/sessionService.js");
	const google = await User.create({ name: "G", email: "google-leaving@example.invalid", authProvider: "google", googleId: "sub-leaving" });
	const token = await startSession(google._id);
	assert.equal((await call("DELETE", "/me", { token, body: { email: "other@example.invalid" } })).body.error.field, "email");
	assert.equal((await call("DELETE", "/me", { token, body: { email: " Google-Leaving@example.invalid " } })).status, 200);
	const admin = await join("admin@example.invalid");
	await User.updateOne({ _id: admin.user.id }, { $set: { role: "admin" } });
	assert.equal((await call("DELETE", "/me", { token: admin.token, body: { password: "first-password-1" } })).status, 403);
	assert.equal(await User.countDocuments({ _id: admin.user.id }), 1);
});
