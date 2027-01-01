import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

process.env.REDIS_URL = `redis://${process.env.NAVIGATOR_TEST_REDIS}`;
const load = (name) => import(`../../src/models/${name}.js`).then((module) => module.default);
const [User, Scholarship, Bookmark, Notification, NotificationPreference] = await Promise.all(["User", "Scholarship", "Bookmark", "Notification", "NotificationPreference"].map(load));
const [{ NotificationService }, { emailService }, { saveBookmark }, { closeRedisClient }] = await Promise.all([
	import("../../src/services/notificationService.js"), import("../../src/services/emailService.js"), import("../../src/controllers/bookmarkController.js"), import("../../src/config/redis.js"),
]);
const { closeReminderQueue } = await import("../../src/queues/reminderQueue.js");
const DAY = 864e5, now = new Date(), service = new NotificationService(), at = (days) => new Date(now.getTime() + days * DAY);
let emails = [], students;

const scheme = async (name, cycle, extra = {}) => {
	const row = { slug: name, schemeKey: name, title: name, organization: "Test", legacy: false, publication: { state: "published" }, freshness: { lastVerifiedAt: now }, currentCycle: cycle, deadline: cycle?.closesAt, ...extra };
	return { ...row, _id: (await Scholarship.collection.insertOne(row)).insertedId };
};
const cycle = (opens, closes, extra = {}) => ({ academicYear: "2026-27", applicationType: "general", opensAt: at(opens), closesAt: at(closes), ...extra });
const reopen = (item, next) => Scholarship.collection.updateOne({ _id: item._id }, { $set: { currentCycle: next, deadline: next.closesAt } });
const save = async (user, item) => {
	const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
	await saveBookmark({ params: { scholarshipId: String(item._id) }, user }, res);
	assert.equal(res.code, 201);
};
const alerts = (user) => Notification.find({ user: user._id, type: "SCHOLARSHIP_OPENED" }).sort({ createdAt: 1, _id: 1 }).lean();

before(async () => {
	await mongoose.connect(process.env.NAVIGATOR_TEST_MONGO, { dbName: "udaan_openings_test" });
	await Promise.all([Notification.init(), Bookmark.init()]);
	emailService.sendEmail = async (email) => { emails.push(email); return { success: true, messageId: "test" }; };
	students = await User.insertMany(Array.from({ length: 12 }, (_, n) => ({ name: `S${n}`, email: `o${n}@example.invalid`, role: "student", authProvider: "google" })));
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); await closeReminderQueue(); await closeRedisClient(); });

test("a closed scholarship that opens again is told once, and again the next year", async () => {
	const [student] = students, item = await scheme("reopens", cycle(-90, -1));
	await save(student, item);
	await service.runOpeningCheck(now);
	assert.equal((await alerts(student)).length, 0);
	await reopen(item, cycle(-1, 40));
	assert.equal((await service.runOpeningCheck(now)).alertsGenerated, 1);
	assert.equal((await service.runOpeningCheck(now)).alertsGenerated, 0);
	const [alert] = await alerts(student);
	assert.equal(alert.title, "Now open: reopens"); assert.equal(alert.link, "/scholarships/reopens");
	assert.equal(emails.filter((email) => email.to === student.email).length, 1);
	await service.runOpeningCheck(at(60));
	await reopen(item, cycle(364, 400));
	assert.equal((await service.runOpeningCheck(at(370))).alertsGenerated, 1);
});

test("an opening date that arrives, and dates published for the first time, both count", async () => {
	const student = students[1], upcoming = await scheme("upcoming", cycle(5, 50)), undated = await scheme("undated", null);
	await save(student, upcoming); await save(student, undated);
	assert.equal((await service.runOpeningCheck(now)).alertsGenerated, 0);
	assert.equal((await service.runOpeningCheck(at(6))).alertsGenerated, 1);
	await reopen(undated, cycle(-2, 45));
	assert.equal((await service.runOpeningCheck(at(6))).alertsGenerated, 1);
});

test("saves made before this existed are caught, and a scholarship saved while open stays quiet", async () => {
	const [, , old, late] = students, item = await scheme("older-save", cycle(-90, -1)), open = await scheme("already-open", cycle(-5, 30));
	await Bookmark.collection.insertOne({ user: old._id, scholarship: item._id, createdAt: now });
	await save(late, open);
	await service.runOpeningCheck(now);
	await reopen(item, cycle(-1, 40));
	await service.runOpeningCheck(now);
	assert.equal((await alerts(old)).length, 1); assert.equal((await alerts(late)).length, 0);
});

test("several openings make one alert, and nothing is repeated if dates drop out and come back", async () => {
	const student = students[4], items = [];
	for (let n = 0; n < 7; n++) { items.push(await scheme(`portal-${n}`, cycle(-90, -1))); await save(student, items[n]); }
	for (const item of items) await reopen(item, cycle(-1, 40));
	emails = [];
	await service.runOpeningCheck(now);
	const [alert, ...rest] = await alerts(student);
	assert.equal(rest.length, 0); assert.equal(alert.title, "7 scholarships you saved are open"); assert.equal(alert.link, "/saved");
	assert.equal(alert.data.topScholarships.length, 5); assert.match(alert.message, /and 2 more/); assert.equal(emails.length, 1);
	await Scholarship.collection.updateOne({ _id: items[3]._id }, { $set: { currentCycle: null } });
	await service.runOpeningCheck(now);
	await reopen(items[3], cycle(-1, 40));
	assert.equal((await service.runOpeningCheck(now)).alertsGenerated, 0);
});

test("the student's choice is respected, and a failure is tried again", async (t) => {
	const [, , , , , off, unlucky] = students, item = await scheme("choices", cycle(-90, -1));
	await save(off, item); await save(unlucky, item);
	await NotificationPreference.updateOne({ user: off._id }, { $set: { openingAlerts: false } }, { upsert: true });
	await reopen(item, cycle(-1, 40));
	const failing = t.mock.method(service, "createNotification", async () => { throw new Error("database away"); });
	await service.runOpeningCheck(now);
	failing.mock.restore();
	await service.runOpeningCheck(now);
	assert.equal((await alerts(unlucky)).length, 1); assert.equal((await alerts(off)).length, 0);
});

test("an extension already announced is not announced twice, but an earlier date change does not hide the opening", async () => {
	const [, , , , , , , told, early] = students, extended = await scheme("extended", cycle(-90, -1)), dated = await scheme("dated", cycle(3, 50));
	await save(told, extended); await save(early, dated);
	const next = cycle(-90, 20);
	await reopen(extended, next);
	const change = (user, item, deadline) => Notification.create({ user: user._id, type: "DEADLINE_CHANGED", title: "x", message: "x", scholarship: item._id, deadline, dedupKey: `change:${user._id}` });
	await change(told, extended, next.closesAt); await change(early, dated, dated.currentCycle.closesAt);
	await service.runOpeningCheck(at(4));
	assert.equal((await alerts(told)).length, 0); assert.equal((await alerts(early)).length, 1);
});

test("renewals say so, and withdrawn schemes stay quiet", async () => {
	const student = students[9], renewal = await scheme("renewal", cycle(-90, -1)), gone = await scheme("gone", cycle(-90, -1));
	await save(student, renewal); await save(student, gone);
	await reopen(renewal, cycle(-1, 40, { applicationType: "renewal" })); await reopen(gone, cycle(-1, 40));
	await Scholarship.collection.updateOne({ _id: gone._id }, { $set: { "publication.state": "retired" } });
	await service.runOpeningCheck(now);
	const found = await alerts(student);
	assert.equal(found.length, 1); assert.match(found[0].message, /only for students renewing/);
});
