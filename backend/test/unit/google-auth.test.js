import test from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import User from "../../src/models/User.js";
import {
	GoogleAuthError,
	verifyGoogleCredential,
	setGoogleTestConfig,
	googleLogin,
	linkGoogleAccount,
} from "../../src/controllers/authController.js";

const TEST_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";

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

function createMockJwtToken(email, sub, extra = {}) {
	// 3-part dummy token to trigger isJwt branch in verifyGoogleCredential
	return `header.${Buffer.from(JSON.stringify({ email, sub, ...extra })).toString("base64")}.signature`;
}

test("missing or empty credential returns 400 MISSING_CREDENTIAL", async () => {
	for (const bad of [null, undefined, "", 123]) {
		await assert.rejects(
			verifyGoogleCredential(bad),
			err => err instanceof GoogleAuthError && err.status === 400 && err.code === "MISSING_CREDENTIAL",
		);
	}

	const res = createMockResponse();
	await googleLogin({ body: {} }, res);
	assert.equal(res.code, 400);
	assert.equal(res.body.error.code, "MISSING_CREDENTIAL");
});

test("mock dev bypass behaves strictly according to environment", async t => {
	const prevEnv = process.env.NODE_ENV;
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.NODE_ENV = prevEnv;
		process.env.ENABLE_MOCK_AUTH = prevMock;
	});

	// In non-production with ENABLE_MOCK_AUTH="true"
	process.env.NODE_ENV = "test";
	process.env.ENABLE_MOCK_AUTH = "true";

	const res = await verifyGoogleCredential("dev-bypass");
	assert.equal(res.email, "demo.student@udaan.edu");
	assert.equal(res.name, "Demo Student");
	assert.equal(res.sub, "mock-google-id-demo");

	const custom = await verifyGoogleCredential("mock-id-12345");
	assert.equal(custom.sub, "12345");

	// In production, mock bypass must NOT work
	process.env.NODE_ENV = "production";
	await assert.rejects(
		verifyGoogleCredential("dev-bypass", { clientId: TEST_CLIENT_ID }),
	);
});

test("unconfigured GOOGLE_CLIENT_ID returns 503 AUTH_UNAVAILABLE", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	const prevAllow = process.env.ALLOW_MOCK_AUTH;
	const prevClientId = process.env.GOOGLE_CLIENT_ID;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		process.env.ALLOW_MOCK_AUTH = prevAllow;
		process.env.GOOGLE_CLIENT_ID = prevClientId;
		setGoogleTestConfig(null);
	});

	delete process.env.ENABLE_MOCK_AUTH;
	delete process.env.ALLOW_MOCK_AUTH;
	delete process.env.GOOGLE_CLIENT_ID;
	setGoogleTestConfig(null);

	await assert.rejects(
		verifyGoogleCredential("some.jwt.token", { clientId: "" }),
		err => err instanceof GoogleAuthError && err.status === 503 && err.code === "AUTH_UNAVAILABLE",
	);

	const res = createMockResponse();
	await googleLogin({ body: { credential: "some.jwt.token" } }, res);
	assert.equal(res.code, 503);
	assert.equal(res.body.error.code, "AUTH_UNAVAILABLE");
});

test("ID token verification enforces audience, signature, verified email, and outage handling", async t => {
	t.after(() => setGoogleTestConfig(null));

	// 1. Audience / signature rejection by OAuth2Client
	const mockClientReject = {
		verifyIdToken: async () => {
			throw new Error("Wrong recipient, payload audience != requiredAudience");
		},
	};
	await assert.rejects(
		verifyGoogleCredential("header.payload.signature", {
			clientId: TEST_CLIENT_ID,
			client: mockClientReject,
		}),
		err => err instanceof GoogleAuthError && err.status === 401 && err.code === "INVALID_CREDENTIAL",
	);

	// 2. Unverified email in ID token
	const mockClientUnverified = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "sub-123",
				email: "unverified@example.com",
				email_verified: false,
			}),
		}),
	};
	await assert.rejects(
		verifyGoogleCredential("header.payload.signature", {
			clientId: TEST_CLIENT_ID,
			client: mockClientUnverified,
		}),
		err => err instanceof GoogleAuthError && err.status === 401 && err.code === "UNVERIFIED_EMAIL",
	);

	// 3. Provider network timeout
	const mockClientTimeout = {
		verifyIdToken: async () => {
			const err = new Error("Connection timed out");
			err.code = "ETIMEDOUT";
			throw err;
		},
	};
	await assert.rejects(
		verifyGoogleCredential("header.payload.signature", {
			clientId: TEST_CLIENT_ID,
			client: mockClientTimeout,
		}),
		err => err instanceof GoogleAuthError && err.status === 503 && err.code === "AUTH_UNAVAILABLE",
	);

	// 4. Valid ID token with Workspace hd
	const mockClientValid = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "google-sub-valid",
				email: "Valid.Student@Example.COM",
				email_verified: true,
				name: "Valid Student",
				hd: "example.com",
			}),
		}),
	};
	const valid = await verifyGoogleCredential("header.payload.signature", {
		clientId: TEST_CLIENT_ID,
		client: mockClientValid,
	});
	assert.equal(valid.email, "valid.student@example.com");
	assert.equal(valid.sub, "google-sub-valid");
	assert.equal(valid.name, "Valid Student");
	assert.equal(valid.hd, "example.com");
});

test("access token verification validates Google azp/aud token semantics strictly", async t => {
	t.after(() => setGoogleTestConfig(null));

	// 1. Foreign azp (authorized presenter is another client)
	const fetchForeignAzp = async () => ({
		ok: true,
		json: async () => ({
			azp: "foreign-app.apps.googleusercontent.com",
			aud: TEST_CLIENT_ID,
			email: "victim@example.com",
			email_verified: "true",
			sub: "victim-sub",
		}),
	});
	await assert.rejects(
		verifyGoogleCredential("ya29.foreign-azp", {
			clientId: TEST_CLIENT_ID,
			fetchImpl: fetchForeignAzp,
		}),
		err => err instanceof GoogleAuthError && err.status === 401 && err.code === "INVALID_AUDIENCE",
	);

	// 2. Absent azp with mismatched aud
	const fetchNoAzpBadAud = async () => ({
		ok: true,
		json: async () => ({
			aud: "wrong-client-id.apps.googleusercontent.com",
			email: "victim@example.com",
			email_verified: "true",
			sub: "victim-sub",
		}),
	});
	await assert.rejects(
		verifyGoogleCredential("ya29.bad-aud", {
			clientId: TEST_CLIENT_ID,
			fetchImpl: fetchNoAzpBadAud,
		}),
		err => err instanceof GoogleAuthError && err.status === 401 && err.code === "INVALID_AUDIENCE",
	);

	// 3. Foreign Google client in aud
	const fetchForeignAud = async () => ({
		ok: true,
		json: async () => ({
			azp: TEST_CLIENT_ID,
			aud: "foreign-app.apps.googleusercontent.com",
			email: "victim@example.com",
			email_verified: "true",
			sub: "victim-sub",
		}),
	});
	await assert.rejects(
		verifyGoogleCredential("ya29.foreign-aud", {
			clientId: TEST_CLIENT_ID,
			fetchImpl: fetchForeignAud,
		}),
		err => err instanceof GoogleAuthError && err.status === 401 && err.code === "INVALID_AUDIENCE",
	);

	// 4. Unverified email
	const fetchUnverified = async () => ({
		ok: true,
		json: async () => ({
			azp: TEST_CLIENT_ID,
			aud: TEST_CLIENT_ID,
			email: "unverified@example.com",
			email_verified: "false",
			sub: "unverified-sub",
		}),
	});
	await assert.rejects(
		verifyGoogleCredential("ya29.unverified", {
			clientId: TEST_CLIENT_ID,
			fetchImpl: fetchUnverified,
		}),
		err => err instanceof GoogleAuthError && err.status === 401 && err.code === "UNVERIFIED_EMAIL",
	);

	// 5. Valid access token with azp matching and resource aud
	const fetchValidAccess = async url => {
		if (url.includes("tokeninfo")) {
			return {
				ok: true,
				json: async () => ({
					azp: TEST_CLIENT_ID,
					aud: "https://www.googleapis.com/auth/userinfo.profile",
					email: "ACCESS.STUDENT@EXAMPLE.COM",
					email_verified: "true",
					sub: "access-sub-456",
					hd: "example.com",
				}),
			};
		}
		if (url.includes("userinfo")) {
			return {
				ok: true,
				json: async () => ({
					name: "Access Student Display",
				}),
			};
		}
		throw new Error("Unexpected URL: " + url);
	};
	const valid = await verifyGoogleCredential("ya29.valid-access", {
		clientId: TEST_CLIENT_ID,
		fetchImpl: fetchValidAccess,
	});
	assert.equal(valid.email, "access.student@example.com");
	assert.equal(valid.sub, "access-sub-456");
	assert.equal(valid.name, "Access Student Display");
	assert.equal(valid.hd, "example.com");
});

test("googleLogin creates a new user when no account exists (real controller logic)", async t => {
	const prevSecret = process.env.JWT_SECRET;
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	process.env.JWT_SECRET = "test-jwt-secret-key-1234567890";
	t.after(() => {
		process.env.JWT_SECRET = prevSecret;
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "google-sub-new-101",
				email: "brandnew.student@udaan.edu",
				email_verified: true,
				name: "Brand New Student",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		return null; // neither email nor googleId exists
	});

	let createdPayload = null;
	t.mock.method(User, "create", async data => {
		createdPayload = {
			_id: "60c72b2f9b1d8b2bad000001",
			role: "student",
			...data,
		};
		return createdPayload;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("brandnew.student@udaan.edu", "google-sub-new-101") } }, res);

	assert.equal(res.code, 200);
	assert.equal(res.body.message, "Google login successful");
	assert.equal(createdPayload.email, "brandnew.student@udaan.edu");
	assert.equal(createdPayload.googleId, "google-sub-new-101");
	assert.equal(createdPayload.authProvider, "google");
	assert.ok(res.body.token);
	assert.equal(res.body.user.email, "brandnew.student@udaan.edu");
});

test("googleLogin logs in existing linked Google account without mutating", async t => {
	const prevSecret = process.env.JWT_SECRET;
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	process.env.JWT_SECRET = "test-jwt-secret-key-1234567890";
	t.after(() => {
		process.env.JWT_SECRET = prevSecret;
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const existingUser = {
		_id: "60c72b2f9b1d8b2bad000002",
		email: "already.linked@udaan.edu",
		name: "Already Linked",
		role: "student",
		googleId: "google-sub-linked-202",
		authProvider: "google",
		save: async () => {
			assert.fail("save() should not be called on existing linked login");
		},
	};

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "google-sub-linked-202",
				email: "already.linked@udaan.edu",
				email_verified: true,
				name: "Already Linked",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		if (query.email === "already.linked@udaan.edu") return existingUser;
		return null;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("already.linked@udaan.edu", "google-sub-linked-202") } }, res);

	assert.equal(res.code, 200);
	assert.equal(res.body.message, "Google login successful");
	assert.ok(res.body.token);
	assert.equal(res.body.user.id, existingUser._id);
});

test("googleLogin rejects existing local Gmail account with 409 ACCOUNT_LINKING_REQUIRED", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const localGmailUser = {
		_id: "60c72b2f9b1d8b2bad000003",
		email: "student@gmail.com",
		name: "Local Gmail Student",
		googleId: null, // local account without Google identity
		authProvider: "local",
		save: async () => assert.fail("Must not silently link local account"),
	};

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "google-sub-gmail-303",
				email: "student@gmail.com",
				email_verified: true,
				name: "Local Gmail Student",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		if (query.email === "student@gmail.com") return localGmailUser;
		return null;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("student@gmail.com", "google-sub-gmail-303") } }, res);

	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "ACCOUNT_LINKING_REQUIRED");
	assert.equal(res.body.error.email, "student@gmail.com");
	assert.equal(localGmailUser.googleId, null);
});

test("googleLogin rejects existing Workspace account with 409 ACCOUNT_LINKING_REQUIRED", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const workspaceUser = {
		_id: "60c72b2f9b1d8b2bad000004",
		email: "scholar@stanford.edu",
		name: "Stanford Scholar",
		googleId: null,
		authProvider: "local",
		save: async () => assert.fail("Must not silently link Workspace account"),
	};

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "google-sub-workspace-404",
				email: "scholar@stanford.edu",
				email_verified: true,
				name: "Stanford Scholar",
				hd: "stanford.edu",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		if (query.email === "scholar@stanford.edu") return workspaceUser;
		return null;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("scholar@stanford.edu", "google-sub-workspace-404") } }, res);

	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "ACCOUNT_LINKING_REQUIRED");
	assert.equal(res.body.error.email, "scholar@stanford.edu");
	assert.equal(workspaceUser.googleId, null);
});

test("googleLogin rejects existing third-party email account without hd with 409 ACCOUNT_LINKING_REQUIRED", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const thirdPartyUser = {
		_id: "60c72b2f9b1d8b2bad000005",
		email: "applicant@yahoo.com",
		name: "Yahoo Applicant",
		googleId: null,
		authProvider: "local",
		save: async () => assert.fail("Must not silently link third-party email account"),
	};

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "google-sub-yahoo-505",
				email: "applicant@yahoo.com",
				email_verified: true,
				name: "Yahoo Applicant",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		if (query.email === "applicant@yahoo.com") return thirdPartyUser;
		return null;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("applicant@yahoo.com", "google-sub-yahoo-505") } }, res);

	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "ACCOUNT_LINKING_REQUIRED");
	assert.equal(res.body.error.email, "applicant@yahoo.com");
	assert.equal(thirdPartyUser.googleId, null);
});

test("googleLogin rejects existing passwordless account with 409 ACCOUNT_LINKING_REQUIRED", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const passwordlessUser = {
		_id: "60c72b2f9b1d8b2bad000006",
		email: "otp.user@example.com",
		name: "OTP User",
		password: null,
		googleId: null,
		authProvider: "passwordless",
		save: async () => assert.fail("Must not silently link passwordless account"),
	};

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "google-sub-pwdless-606",
				email: "otp.user@example.com",
				email_verified: true,
				name: "OTP User",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		if (query.email === "otp.user@example.com") return passwordlessUser;
		return null;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("otp.user@example.com", "google-sub-pwdless-606") } }, res);

	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "ACCOUNT_LINKING_REQUIRED");
	assert.equal(res.body.error.email, "otp.user@example.com");
	assert.equal(passwordlessUser.googleId, null);
});

test("googleLogin rejects mismatched Google sub on already-linked account with 409 GOOGLE_ACCOUNT_MISMATCH", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const userWithOtherGoogle = {
		_id: "60c72b2f9b1d8b2bad000007",
		email: "user@example.com",
		googleId: "legitimate-sub-707",
		authProvider: "google",
	};

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "attacker-sub-999",
				email: "user@example.com",
				email_verified: true,
				name: "Attacker",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		if (query.email === "user@example.com") return userWithOtherGoogle;
		return null;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("user@example.com", "attacker-sub-999") } }, res);

	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "GOOGLE_ACCOUNT_MISMATCH");
});

test("googleLogin rejects when incoming Google sub is already associated with another user", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const otherUserWithSub = {
		_id: "60c72b2f9b1d8b2bad000008",
		email: "first-owner@example.com",
		googleId: "reused-sub-808",
	};

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "reused-sub-808",
				email: "second-owner@example.com",
				email_verified: true,
				name: "Second Owner",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async query => {
		if (query.email === "second-owner@example.com") return null;
		if (query.googleId === "reused-sub-808") return otherUserWithSub;
		return null;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("second-owner@example.com", "reused-sub-808") } }, res);

	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "GOOGLE_ACCOUNT_MISMATCH");
});

test("googleLogin handles duplicate key error (11000) gracefully as 409", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "race-sub-909",
				email: "race@example.com",
				email_verified: true,
				name: "Race",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	t.mock.method(User, "findOne", async () => null);

	t.mock.method(User, "create", async () => {
		const err = new Error("E11000 duplicate key error collection: test.users index: googleId_partial_unique dup key: { googleId: 'race-sub-909' }");
		err.code = 11000;
		err.keyPattern = { googleId: 1 };
		throw err;
	});

	const res = createMockResponse();
	await googleLogin({ body: { credential: createMockJwtToken("race@example.com", "race-sub-909") } }, res);

	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "GOOGLE_ACCOUNT_MISMATCH");
});

test("linkGoogleAccount enforces password check, email match, collision check, and saves identity", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	const hashedPassword = await bcrypt.hash("correct-pass123", 10);
	let saveCalled = false;
	const localUser = {
		_id: "60c72b2f9b1d8b2bad000010",
		name: "Local User",
		email: "link.me@example.com",
		role: "student",
		authProvider: "local",
		password: hashedPassword,
		googleId: null,
		save: async () => {
			saveCalled = true;
		},
	};

	t.mock.method(User, "findById", id => ({
		select: projection => (id === localUser._id ? localUser : null),
	}));

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "link-sub-1010",
				email: "link.me@example.com",
				email_verified: true,
				name: "Local User",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	// 1. Missing password on password account returns 400
	let res = createMockResponse();
	await linkGoogleAccount({
		user: { _id: localUser._id },
		body: { credential: createMockJwtToken("link.me@example.com", "link-sub-1010") },
	}, res);
	assert.equal(res.code, 400);
	assert.equal(res.body.error.code, "PASSWORD_REQUIRED");

	// 2. Wrong password returns 401
	res = createMockResponse();
	await linkGoogleAccount({
		user: { _id: localUser._id },
		body: {
			credential: createMockJwtToken("link.me@example.com", "link-sub-1010"),
			password: "wrong-password",
		},
	}, res);
	assert.equal(res.code, 401);
	assert.equal(res.body.error.code, "INVALID_CREDENTIAL");

	// 3. Email mismatch returns 409
	const mismatchClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "link-sub-1010",
				email: "different.email@example.com",
				email_verified: true,
			}),
		}),
	};
	setGoogleTestConfig({ client: mismatchClient, clientId: TEST_CLIENT_ID });
	res = createMockResponse();
	await linkGoogleAccount({
		user: { _id: localUser._id },
		body: {
			credential: createMockJwtToken("different.email@example.com", "link-sub-1010"),
			password: "correct-pass123",
		},
	}, res);
	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "EMAIL_MISMATCH");

	// 4. Google sub already linked to another account returns 409
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });
	t.mock.method(User, "findOne", async query => {
		if (query.googleId === "link-sub-1010") {
			return { _id: "60c72b2f9b1d8b2bad000099", email: "other@example.com" };
		}
		return null;
	});
	res = createMockResponse();
	await linkGoogleAccount({
		user: { _id: localUser._id },
		body: {
			credential: createMockJwtToken("link.me@example.com", "link-sub-1010"),
			password: "correct-pass123",
		},
	}, res);
	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "GOOGLE_ACCOUNT_MISMATCH");

	// 5. Successful link
	t.mock.method(User, "findOne", async () => null); // no collision
	res = createMockResponse();
	await linkGoogleAccount({
		user: { _id: localUser._id },
		body: {
			credential: createMockJwtToken("link.me@example.com", "link-sub-1010"),
			password: "correct-pass123",
		},
	}, res);
	assert.equal(res.code, 200);
	assert.equal(res.body.message, "Google account linked successfully.");
	assert.equal(localUser.googleId, "link-sub-1010");
	assert.equal(saveCalled, true);

	// 6. Already linked account returns 409 ALREADY_LINKED
	res = createMockResponse();
	await linkGoogleAccount({
		user: { _id: localUser._id },
		body: {
			credential: createMockJwtToken("link.me@example.com", "link-sub-1010"),
			password: "correct-pass123",
		},
	}, res);
	assert.equal(res.code, 409);
	assert.equal(res.body.error.code, "ALREADY_LINKED");
});

test("linkGoogleAccount allows passwordless account to link without password challenge", async t => {
	const prevMock = process.env.ENABLE_MOCK_AUTH;
	delete process.env.ENABLE_MOCK_AUTH;
	t.after(() => {
		process.env.ENABLE_MOCK_AUTH = prevMock;
		setGoogleTestConfig(null);
	});

	let saveCalled = false;
	const passwordlessUser = {
		_id: "60c72b2f9b1d8b2bad000011",
		name: "Passwordless User",
		email: "pwdless.link@example.com",
		role: "student",
		authProvider: "passwordless",
		password: null,
		googleId: null,
		save: async () => {
			saveCalled = true;
		},
	};

	t.mock.method(User, "findById", id => ({
		select: () => passwordlessUser,
	}));

	t.mock.method(User, "findOne", async () => null);

	const mockClient = {
		verifyIdToken: async () => ({
			getPayload: () => ({
				sub: "link-sub-pwdless",
				email: "pwdless.link@example.com",
				email_verified: true,
				name: "Passwordless User",
			}),
		}),
	};
	setGoogleTestConfig({ client: mockClient, clientId: TEST_CLIENT_ID });

	const res = createMockResponse();
	await linkGoogleAccount({
		user: { _id: passwordlessUser._id },
		body: {
			credential: createMockJwtToken("pwdless.link@example.com", "link-sub-pwdless"),
			// No password provided
		},
	}, res);

	assert.equal(res.code, 200);
	assert.equal(res.body.message, "Google account linked successfully.");
	assert.equal(passwordlessUser.googleId, "link-sub-pwdless");
	assert.equal(saveCalled, true);
});
