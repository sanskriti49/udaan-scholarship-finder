import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import User from "../../src/models/User.js";
import * as m007 from "../../src/migrations/007-user-google-id-index.js";
import {
	googleLogin,
	linkGoogleAccount,
	setGoogleTestConfig,
} from "../../src/controllers/authController.js";

const TEST_CLIENT_ID = "concurrency-test-client.apps.googleusercontent.com";

const createMockResponse = () => ({
	code: null,
	body: null,
	status(code) {
		this.code = code;
		return this;
	},
	json(body) {
		this.body = body;
		return this;
	},
});

function createMockJwtToken(email, sub) {
	return `header.${Buffer.from(JSON.stringify({ email, sub })).toString("base64")}.signature`;
}

test("Google Auth Concurrency and Durability Suite against Real MongoDB", async t => {
	const mongoUri = process.env.AUTH_TEST_MONGO;
	if (!mongoUri) {
		throw new Error("AUTH_TEST_MONGO environment variable is required.");
	}

	await mongoose.connect(mongoUri);
	process.env.JWT_SECRET = "test-jwt-secret-key-concurrency-1234567890";
	process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
	delete process.env.ENABLE_MOCK_AUTH;
	delete process.env.ALLOW_MOCK_AUTH;

	t.after(async () => {
		setGoogleTestConfig(null);
		await mongoose.disconnect();
	});

	await t.test("ensures indexes including partial unique index on googleId are created", async () => {
		await User.createIndexes();
		const indexes = await User.collection.indexes();
		const googleIdIndex = indexes.find(idx => idx.name === "googleId_1" || idx.key?.googleId);
		assert.ok(googleIdIndex, "googleId index must be registered");
		assert.equal(googleIdIndex.unique, true, "googleId index must be unique");
		assert.deepEqual(
			googleIdIndex.partialFilterExpression,
			{ googleId: { $type: "string" } },
			"partialFilterExpression must match string type",
		);
	});

	await t.test("allows multiple local accounts with null/absent googleId without conflict", async () => {
		const u1 = await User.create({
			name: "Local User 1",
			email: "local1@example.com",
			authProvider: "local",
			googleId: null,
		});
		const u2 = await User.create({
			name: "Local User 2",
			email: "local2@example.com",
			authProvider: "local",
			googleId: null,
		});
		const u3 = await User.create({
			name: "Local User 3",
			email: "local3@example.com",
			authProvider: "local",
		});

		assert.ok(u1._id);
		assert.ok(u2._id);
		assert.ok(u3._id);

		const count = await User.countDocuments({ email: { $in: ["local1@example.com", "local2@example.com", "local3@example.com"] } });
		assert.equal(count, 3);
	});

	await t.test("handles concurrent googleLogin account creation race for same googleId", async () => {
		const targetSub = "concurrent-sub-unique-101";

		// Configure mock Google client returning tokens for two different emails claiming the same sub
		const mockClient = {
			verifyIdToken: async ({ idToken }) => {
				const parts = idToken.split(".");
				const payload = JSON.parse(Buffer.from(parts[1], "base64").toString("utf8"));
				return {
					getPayload: () => ({
						sub: targetSub,
						email: payload.email,
						email_verified: true,
						name: payload.email.split("@")[0],
					}),
				};
			},
		};
		setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

		const resA = createMockResponse();
		const resB = createMockResponse();

		const reqA = { body: { credential: createMockJwtToken("concurrent.a@udaan.edu", targetSub) } };
		const reqB = { body: { credential: createMockJwtToken("concurrent.b@udaan.edu", targetSub) } };

		// Dispatch both requests concurrently to force a check-then-save race
		await Promise.all([googleLogin(reqA, resA), googleLogin(reqB, resB)]);

		const codes = [resA.code, resB.code].sort();
		assert.deepEqual(codes, [200, 409], "Exactly one concurrent request must succeed and one must return 409 conflict");

		const conflictRes = resA.code === 409 ? resA : resB;
		assert.equal(conflictRes.body.error?.code, "GOOGLE_ACCOUNT_MISMATCH");

		// Verify database state: exactly one user in MongoDB has this googleId
		const matchingUsers = await User.find({ googleId: targetSub });
		assert.equal(matchingUsers.length, 1, "Database must strictly contain exactly one user with targetSub");
	});

	await t.test("handles concurrent linkGoogleAccount race for same googleId to different accounts", async () => {
		const targetSub = "race-link-sub-202";
		const plainPassword = "password123!";

		const user1 = await User.create({
			name: "Link Candidate 1",
			email: "candidate1@example.com",
			authProvider: "local",
			password: plainPassword,
		});
		const user2 = await User.create({
			name: "Link Candidate 2",
			email: "candidate2@example.com",
			authProvider: "local",
			password: plainPassword,
		});

		const mockClient = {
			verifyIdToken: async ({ idToken }) => {
				const parts = idToken.split(".");
				const payload = JSON.parse(Buffer.from(parts[1], "base64").toString("utf8"));
				return {
					getPayload: () => ({
						sub: targetSub,
						email: payload.email,
						email_verified: true,
						name: payload.email.split("@")[0],
					}),
				};
			},
		};
		setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

		const res1 = createMockResponse();
		const res2 = createMockResponse();

		const req1 = {
			user: { _id: user1._id },
			body: {
				credential: createMockJwtToken(user1.email, targetSub),
				password: plainPassword,
			},
		};
		const req2 = {
			user: { _id: user2._id },
			body: {
				credential: createMockJwtToken(user2.email, targetSub),
				password: plainPassword,
			},
		};

		// Dispatch both link requests concurrently
		await Promise.all([linkGoogleAccount(req1, res1), linkGoogleAccount(req2, res2)]);

		const codes = [res1.code, res2.code].sort();
		assert.deepEqual(codes, [200, 409], "Exactly one link request must succeed, other must conflict");

		const conflictRes = res1.code === 409 ? res1 : res2;
		assert.equal(conflictRes.body.error?.code, "GOOGLE_ACCOUNT_MISMATCH");

		// Verify database state: only one user was linked to this googleId
		const linkedUsers = await User.find({ googleId: targetSub });
		assert.equal(linkedUsers.length, 1);
	});

	await t.test("migration 007 detects duplicate non-null googleId and aborts with conflict report", async () => {
		const testDb = mongoose.connection.useDb("migration_test_" + Date.now());
		const usersCol = testDb.collection("users");

		// Seed two users with identical non-null googleId
		await usersCol.insertMany([
			{ name: "User A", email: "a@dup.com", googleId: "duplicate-google-id-xyz" },
			{ name: "User B", email: "b@dup.com", googleId: "duplicate-google-id-xyz" },
		]);

		await assert.rejects(
			m007.up({ db: testDb, log: () => {} }),
			err => err.message.includes("Aborting index creation: duplicate non-null googleId values detected"),
		);

		// Clean up duplicate and verify migration succeeds
		await usersCol.deleteOne({ email: "b@dup.com" });
		const result = await m007.up({ db: testDb, log: () => {} });
		assert.equal(result.created, true);
		assert.equal(result.name, "googleId_partial_unique");

		const indexes = await usersCol.indexes();
		const idx = indexes.find(i => i.name === "googleId_partial_unique");
		assert.ok(idx);
		assert.equal(idx.unique, true);
	});
});
