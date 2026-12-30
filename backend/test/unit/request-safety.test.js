import test, { after } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import User from "../../src/models/User.js";
import UserProfile from "../../src/models/UserProfile.js";
import Bookmark from "../../src/models/Bookmark.js";
import { registerUser } from "../../src/controllers/authController.js";
import { updateUserProfile } from "../../src/controllers/profileController.js";
import { getBookmarks } from "../../src/controllers/bookmarkController.js";
import { getNotifications } from "../../src/controllers/notificationController.js";
import Notification from "../../src/models/Notification.js";
import { accountLimiter, apiLimiter, clientAddress, rateLimiter } from "../../src/middlewares/rateLimiterMiddleware.js";
import { protectScholarshipAlias, ALIASES } from "../../src/middlewares/scholarshipAliasProtection.js";
import { isObjectId } from "../../src/utils/objectId.js";
import { closeRedisClient } from "../../src/config/redis.js";

after(closeRedisClient);

const respond = () => {
	const res = { statusCode: 200, headers: {}, setHeader(name, value) { this.headers[name] = value; }, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
	return res;
};
const from = (headers = {}, rest = {}) => ({ headers, socket: { remoteAddress: "10.0.0.1" }, ...rest });
const env = (t, values) => {
	for (const [key, value] of Object.entries(values)) {
		const before = process.env[key];
		t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
		process.env[key] = value;
	}
};
async function send(limiter, req) {
	const res = respond();
	let passed = false;
	await limiter(req, res, () => { passed = true; });
	return { passed, res };
}

test("on Render a made-up forwarded address does not look like a new visitor", (t) => {
	env(t, { RENDER: "true" });
	assert.equal(clientAddress(from({ "x-forwarded-for": "1.1.1.1, 9.9.9.9", "cf-connecting-ip": "9.9.9.9" })), "9.9.9.9");
	assert.equal(clientAddress(from({ "x-forwarded-for": "::ffff:9.9.9.9" })), "9.9.9.9");
	assert.equal(clientAddress(from({})), "10.0.0.1");
});

test("addresses in one IPv6 network are counted together", () => {
	const read = (address) => clientAddress(from({ "x-forwarded-for": address }));
	assert.equal(read("2401:4900:1c2a:0001::5"), read("2401:4900:1c2a:1:ffff:1:2:3"));
	assert.notEqual(read("2401:4900:1c2a:2::5"), read("2401:4900:1c2a:1::5"));
});

test("password guessing is limited by account, whatever address it comes from", async () => {
	const attempt = (email, n) => send(accountLimiter, from({ "x-forwarded-for": `10.1.0.${n}` }, { body: { email } }));
	const results = [];
	for (let n = 0; n < 16; n++) results.push((await attempt(n % 2 ? "Student@Example.invalid" : "student@example.invalid", n)).passed);
	assert.deepEqual([results.slice(0, 15).every(Boolean), results[15]], [true, false]);
	assert.equal((await attempt("another@example.invalid", 1)).passed, true);
});

test("signed-in students behind one address each get their own allowance, and forged tokens do not", async (t) => {
	env(t, { JWT_SECRET: "test-secret-only" });
	const request = (token) => from({ "x-forwarded-for": "10.2.0.1", authorization: `Bearer ${token}` });
	const first = await send(apiLimiter, request(jwt.sign({ id: "a".repeat(24) }, "test-secret-only")));
	const second = await send(apiLimiter, request(jwt.sign({ id: "b".repeat(24) }, "test-secret-only")));
	assert.deepEqual([first.res.headers["X-RateLimit-Remaining"], second.res.headers["X-RateLimit-Remaining"]], [599, 599]);
	const forged = await send(apiLimiter, request(jwt.sign({ id: "c".repeat(24) }, "wrong")));
	const anonymous = await send(apiLimiter, request("nonsense"));
	assert.equal(forged.res.headers["X-RateLimit-Remaining"], 1499);
	assert.equal(anonymous.res.headers["X-RateLimit-Remaining"], 1498);
});

test("every address without /api shares the same limit", () => {
	const used = [];
	protectScholarshipAlias({ use: (...args) => used.push(args) });
	assert.deepEqual(used, [[ALIASES, apiLimiter]]);
	assert.ok(ALIASES.includes("/verify") && ALIASES.includes("/auth"));
});

test("an exhausted limit says when to come back", async () => {
	const limiter = rateLimiter({ max: 1, windowMs: 1000, keyPrefix: "once" });
	await send(limiter, from());
	const { passed, res } = await send(limiter, from());
	assert.deepEqual([passed, res.statusCode, res.headers["Retry-After"]], [false, 429, 1]);
});

test("two sign-ups at the same moment end in a clear answer, not a server error", async (t) => {
	t.mock.method(User, "findOne", async () => null);
	t.mock.method(User, "create", async () => { throw Object.assign(new Error("E11000 dup key email secret@example.invalid"), { code: 11000 }); });
	const res = respond();
	await registerUser({ body: { name: "A", email: "a@example.invalid", password: "scholar-2027" } }, res);
	assert.deepEqual([res.statusCode, res.body], [400, { message: "User already exists" }]);
	const empty = respond();
	await registerUser({}, empty);
	assert.equal(empty.statusCode, 400);
});

test("impossible profile values are refused with the fields that are wrong", async (t) => {
	t.mock.method(UserProfile, "findOneAndUpdate", async (filter, update) => {
		const error = new UserProfile({ ...update.$set, user: "a".repeat(24) }).validateSync();
		if (error) throw error;
		return update.$set;
	});
	const save = async (body) => { const res = respond(); await updateUserProfile({ user: { _id: "a".repeat(24) }, body }, res); return res; };
	const wrong = await save({ percentage: 140, income: -5 });
	assert.equal(wrong.statusCode, 400);
	assert.deepEqual(wrong.body.errors.map((item) => item.field).sort(), ["familyIncome", "income", "percentage"]);
	assert.ok(!JSON.stringify(wrong.body).includes("validation failed"));
	assert.equal((await save({ percentage: 91.5, income: 0, cgpa: 9 })).statusCode, 200);
});

test("the saved list shows today's status and says when a listing was withdrawn", async (t) => {
	const past = new Date(Date.now() - 864e5), started = new Date(Date.now() - 30 * 864e5);
	const rows = [
		{ createdAt: past, scholarship: { _id: "a".repeat(24), title: "Closed yesterday", status: "open", publication: { state: "published" }, currentCycle: { opensAt: started, closesAt: past } } },
		{ createdAt: past, scholarship: { _id: "b".repeat(24), title: "Withdrawn", status: "open", deadline: past, applicationLink: "https://example.invalid", publication: { state: "retired" } } },
		{ createdAt: past, scholarship: null },
	];
	t.mock.method(Bookmark, "find", () => ({ populate: () => ({ sort: () => ({ lean: async () => rows }) }) }));
	const res = respond();
	await getBookmarks({ user: { _id: "u" } }, res);
	assert.equal(res.statusCode, 200);
	assert.deepEqual(res.body.data.map((item) => [item.title, item.status, Boolean(item.withdrawn)]), [["Closed yesterday", "closed", false], ["Withdrawn", "unknown", true]]);
	assert.equal(res.body.data[1].applicationLink, null);
});

test("odd paging values cannot break the notification list or load everything", async (t) => {
	const seen = [];
	t.mock.method(Notification, "find", (filter) => ({ sort: () => ({ skip: (skip) => ({ limit: (limit) => ({ lean: async () => { seen.push({ skip, limit, type: filter.type }); return []; } }) }) }) }));
	t.mock.method(Notification, "countDocuments", async () => 0);
	for (const query of [{ page: "-4", limit: "100000" }, { page: "2", limit: "-1", type: { $ne: null } }]) await getNotifications({ user: { _id: "u" }, query }, respond());
	assert.deepEqual(seen, [{ skip: 0, limit: 50, type: undefined }, { skip: 1, limit: 1, type: undefined }]);
});

test("a twelve-letter slug is not mistaken for a database id", () => {
	assert.equal(isObjectId("scholarships"), false);
	assert.equal(isObjectId("a1B2".repeat(6)), true);
	assert.equal(isObjectId(["a".repeat(24)]), false);
});

