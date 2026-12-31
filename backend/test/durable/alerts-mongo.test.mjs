import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

const load = (name) => import(`../../src/models/${name}.js`).then((module) => module.default);
const [User, UserProfile, Scholarship, Bookmark, Notification, NotificationPreference, NotificationLog, CrawlRun, SourceSnapshot] = await Promise.all(["User", "UserProfile", "Scholarship", "Bookmark", "Notification", "NotificationPreference", "NotificationLog", "CrawlRun", "SourceSnapshot"].map(load));
const [{ NotificationService }, { emailService }, retention, { closeRedisClient }] = await Promise.all([
	import("../../src/services/notificationService.js"), import("../../src/services/emailService.js"), import("../../src/migrations/008-retention.js"), import("../../src/config/redis.js"),
]);

const STUDENTS = 450, now = new Date();
const service = new NotificationService();
let emails = [], users, scheme;
/** The largest number of rows any one read of a collection brought back. */
const largestRead = (t, Model) => {
	const seen = { most: 0 }, find = Model.find.bind(Model);
	t.mock.method(Model, "find", (...args) => { const query = find(...args), exec = query.exec.bind(query); query.exec = async (...rest) => { const rows = await exec(...rest); seen.most = Math.max(seen.most, rows.length); return rows; }; return query; });
	return seen;
};

before(async () => {
	await mongoose.connect(process.env.NAVIGATOR_TEST_MONGO, { dbName: "udaan_alerts_test" });
	await Notification.init();
	emailService.sendEmail = async (email) => { emails.push(email); return { success: true, messageId: "test" }; };
	users = await User.insertMany(Array.from({ length: STUDENTS }, (_, n) => ({ name: `S${n}`, email: `s${n}@example.invalid`, role: "student", authProvider: "google", ...(n === 0 ? { emailVerified: false } : {}) })));
	// Every third student earns too much.
	await UserProfile.insertMany(users.map((user, n) => ({ user: user._id, state: "Bihar", familyIncome: n % 3 === 2 ? 900000 : 100000 })));
	const row = { slug: "durable-scheme", schemeKey: "durable-scheme", title: "Durable Scheme", organization: "Test", state: "Bihar", deadline: new Date(now.getTime() + 5 * 864e5), status: "open", legacy: false, publication: { state: "published" }, rules: [{ id: "income", field: "familyIncome", operator: "LTE", targetValue: 250000 }], createdAt: now, updatedAt: now };
	const { insertedId } = await Scholarship.collection.insertOne(row);
	scheme = { ...row, _id: insertedId };
	// The last student saved it although their income is too high.
	await Bookmark.create({ user: users[STUDENTS - 1]._id, scholarship: scheme._id });
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); await closeRedisClient(); });

const eligible = STUDENTS - Math.floor(STUDENTS / 3);
test("everyone who fits hears about a new scheme once, a batch at a time", async (t) => {
	const profiles = largestRead(t, UserProfile), choices = largestRead(t, NotificationPreference);
	assert.equal((await service.runNewMatchCheck(now)).alertsGenerated, eligible);
	assert.ok(profiles.most <= 200 && choices.most <= 200, `read ${profiles.most} at once`);
	assert.equal((await service.runNewMatchCheck(now)).alertsGenerated, 0);
	assert.equal(await Notification.countDocuments({ type: "INSTANT_MATCH" }), eligible);
});

test("last-date reminders reach everyone who fits or saved it, and never repeat", async (t) => {
	const profiles = largestRead(t, UserProfile);
	assert.equal((await service.runDeadlineCheck(now)).alertsGenerated, eligible + 1);
	assert.ok(profiles.most <= 200);
	assert.equal((await service.runDeadlineCheck(now)).alertsGenerated, 0);
	assert.equal(new Set((await Notification.find({ type: "DEADLINE_7_DAYS" }).lean()).map((item) => String(item.user))).size, eligible + 1);
});

test("the weekly digest reads students in batches and respects their choice", async (t) => {
	await NotificationPreference.updateOne({ user: users[1]._id }, { $set: { weeklyDigest: false } }, { upsert: true });
	const students = largestRead(t, User);
	assert.equal((await service.runWeeklyDigest(true)).digestsSent, eligible - 1);
	assert.ok(students.most <= 200);
	assert.equal((await service.runWeeklyDigest(true)).digestsSent, 0);
});

test("an unconfirmed address gets the alert in Udaan but no email", async () => {
	for (let n = 0; n < 100 && emails.length < eligible; n++) await new Promise((done) => setTimeout(done, 20));
	assert.ok(emails.length > 0);
	assert.ok(!emails.some((email) => email.to === "s0@example.invalid"));
	assert.ok(await Notification.exists({ user: users[0]._id }));
});

test("old history gets an expiry, evidence does not, and running it twice is harmless", async () => {
	const { db } = mongoose.connection;
	await db.collection(NotificationLog.collection.collectionName).createIndex({ createdAt: -1 });
	for (let n = 0; n < 2; n++) await retention.up({ db, log: () => {} });
	const expiry = async (Model) => (await db.collection(Model.collection.collectionName).indexes()).filter((index) => index.expireAfterSeconds !== undefined).map((index) => index.expireAfterSeconds / 86400);
	assert.deepEqual([await expiry(Notification), await expiry(NotificationLog), await expiry(CrawlRun)], [[180], [90], [90]]);
	assert.ok(!(await db.collection(NotificationLog.collection.collectionName).indexes()).some((index) => index.name === "createdAt_-1"));
	await SourceSnapshot.createIndexes(); await Scholarship.createIndexes();
	assert.deepEqual([await expiry(SourceSnapshot), await expiry(Scholarship)], [[], []]);
});
