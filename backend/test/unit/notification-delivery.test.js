import test from "node:test";
import assert from "node:assert/strict";
import { NotificationService } from "../../src/services/notificationService.js";
import Notification from "../../src/models/Notification.js";
import NotificationPreference from "../../src/models/NotificationPreference.js";
import Scholarship from "../../src/models/Scholarship.js";
import User from "../../src/models/User.js";
import UserProfile from "../../src/models/UserProfile.js";
import { emailService } from "../../src/services/emailService.js";
import { renderEmail } from "../../src/services/emailTemplates.js";

const lean = (value) => ({ lean: async () => value });
const prefs = { instantMatch: true, newGrantsInState: true, minMatchScore: 70, channels: { inApp: true, email: true } };

test("a new student's preferences survive several first requests at once", async (t) => {
	let calls = 0;
	t.mock.method(NotificationPreference, "findOne", () => lean(null));
	t.mock.method(NotificationPreference, "findOneAndUpdate", (filter, update, options) => ({ lean: async () => {
		assert.equal(options.upsert, true);
		assert.ok(update.$setOnInsert && !update.$set, "existing choices must never be overwritten");
		if (++calls === 1) throw Object.assign(new Error("duplicate"), { code: 11000 });
		return { user: "u", instantMatch: true };
	} }));
	assert.deepEqual(await new NotificationService().getPreferences("u"), { user: "u", instantMatch: true });
	assert.equal(calls, 2);
});

test("an email that failed is claimed once and sent again", async (t) => {
	const now = new Date("2026-10-30T06:00:00Z"), service = new NotificationService(), sent = [], updates = [];
	const row = { _id: "n1", user: "u1", type: "DEADLINE_7_DAYS", title: "3 days left: Grant", deadline: "2026-11-02T18:29:59Z", updatedAt: now, deliveryChannels: { email: { status: "failed", attempts: 1 } } };
	const closed = { ...row, _id: "n2", deadline: "2026-10-29T18:29:59Z" };
	service.getPreferences = async () => prefs;
	t.mock.method(Notification, "find", (query) => {
		assert.deepEqual(query["deliveryChannels.email.attempts"], { $not: { $gte: 4 } });
		return { sort: () => ({ limit: () => lean([row, closed]) }) };
	});
	t.mock.method(Notification, "findOneAndUpdate", (filter) => lean(filter._id === "n1" ? row : null));
	t.mock.method(Notification, "updateOne", async (filter, change) => { updates.push([filter._id, change.$set["deliveryChannels.email.status"]]); });
	t.mock.method(Notification, "findByIdAndUpdate", async (id, change) => { updates.push([id, change.$set["deliveryChannels.email.status"], change.$inc["deliveryChannels.email.attempts"]]); });
	t.mock.method(User, "findById", () => ({ select: () => lean({ email: "student@example.invalid" }) }));
	t.mock.method(emailService, "sendEmail", async (message) => { sent.push(message); return { success: true, messageId: "m" }; });
	assert.deepEqual(await service.retryFailedEmails(now), { waiting: 2, sent: 1 });
	assert.equal(sent.length, 1);
	assert.deepEqual(updates, [["n1", "sent", 1], ["n2", "skipped"]]);
});

test("an email that throws is recorded as failed so it can be retried", async (t) => {
	const recorded = [];
	t.mock.method(User, "findById", () => ({ select: () => lean({ email: "student@example.invalid" }) }));
	t.mock.method(emailService, "sendEmail", async () => { throw new Error("mail server down"); });
	t.mock.method(Notification, "findByIdAndUpdate", async (id, change) => { recorded.push(change.$set["deliveryChannels.email.status"]); });
	assert.equal(await new NotificationService().sendNotificationEmail({ _id: "n", user: "u" }, { type: "SYSTEM" }), false);
	assert.deepEqual(recorded, ["failed"]);
});

const scheme = (id, state, extra = {}) => ({ _id: id, slug: `scheme-${id}`, title: `Scheme ${id}`, state: state ?? "All India", createdAt: new Date("2026-10-29T06:00:00Z"),
	rules: [{ id: "r", field: "familyIncome", operator: "LTE", targetValue: 250000 }, ...(state ? [{ id: "s", field: "state", operator: "EQ", targetValue: state }] : [])], ...extra });

function matches(t, { schemes, profiles, earlier = [], preferences = prefs }) {
	const service = new NotificationService(), created = [];
	t.mock.method(Scholarship, "find", () => lean(schemes));
	const page = { sort: () => page, limit: () => page, ...lean(profiles) };
	t.mock.method(UserProfile, "find", () => page);
	t.mock.method(NotificationPreference, "find", () => lean([]));
	t.mock.method(Notification, "find", () => ({ select: () => lean(earlier) }));
	service.getPreferences = async () => preferences;
	service.createNotification = async (user, payload) => { created.push({ user, ...payload }); return { _id: "x" }; };
	return { service, created };
}
const now = new Date("2026-10-30T06:00:00Z");

test("several new schemes reach a matching student as one alert", async (t) => {
	const { service, created } = matches(t, { schemes: [scheme("a"), scheme("b"), scheme("c", "Bihar")], profiles: [{ user: "fits", familyIncome: 100000, state: "Bihar" }, { user: "rich", familyIncome: 900000, state: "Bihar" }, { user: "empty" }] });
	assert.deepEqual(await service.runNewMatchCheck(now), { newSchemes: 3, alertsGenerated: 1 });
	assert.equal(created[0].user, "fits");
	assert.equal(created[0].title, "3 new scholarships could fit you");
	assert.deepEqual(created[0].data.schemes.sort(), ["a", "b", "c"]);
	const email = renderEmail("INSTANT_MATCH", created[0], { frontendUrl: "https://udaan.example", now });
	assert.equal(email.subject, "3 new scholarships could fit you");
	assert.match(email.html, /udaan\.example\/scholarships\/scheme-a/);
});

test("one new scheme links straight to its page and is never announced twice", async (t) => {
	const profiles = [{ user: "fits", familyIncome: 100000, state: "Bihar" }];
	const first = matches(t, { schemes: [scheme("a")], profiles });
	await first.service.runNewMatchCheck(now);
	assert.equal(first.created[0].title, "New for you: Scheme a");
	assert.equal(first.created[0].link, "/scholarships/scheme-a");
	t.mock.restoreAll();
	const told = matches(t, { schemes: [scheme("a")], profiles, earlier: [{ user: "fits", createdAt: new Date("2026-10-28T06:00:00Z"), data: { schemes: ["a"] } }] });
	await told.service.runNewMatchCheck(now);
	assert.equal(told.created.length, 0);
	t.mock.restoreAll();
	const today = matches(t, { schemes: [scheme("b")], profiles, earlier: [{ user: "fits", createdAt: new Date("2026-10-30T01:00:00Z"), data: { schemes: ["a"] } }] });
	await today.service.runNewMatchCheck(now);
	assert.equal(today.created.length, 0, "at most one alert a day");
});

test("switching off matches still allows state alerts, and the other way round", async (t) => {
	const profiles = [{ user: "fits", familyIncome: 100000, state: "Bihar" }], schemes = [scheme("a"), scheme("c", "Bihar")];
	const state = matches(t, { schemes, profiles, preferences: { ...prefs, instantMatch: false } });
	await state.service.runNewMatchCheck(now);
	assert.equal(state.created[0].type, "STATE_GRANT_UPDATE");
	assert.deepEqual(state.created[0].data.schemes, ["c"]);
	t.mock.restoreAll();
	const off = matches(t, { schemes, profiles, preferences: { ...prefs, instantMatch: false, newGrantsInState: false } });
	await off.service.runNewMatchCheck(now);
	assert.equal(off.created.length, 0);
});
