import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";
import User from "../models/User.js";
import generateToken from "../utils/generateToken.js";

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const registerUser = async (req, res) => {
	try {
		const { name, email, password } = req.body;
		const rawName = String(name || "").trim();
		const rawEmail = String(email || "").trim().toLowerCase();
		const rawPassword = String(password || "");

		if (!rawName || !rawEmail || !rawPassword) {
			return res.status(400).json({ message: "All fields are required" });
		}
		if (!EMAIL_REGEX.test(rawEmail)) {
			return res.status(400).json({ message: "Please provide a valid email address" });
		}
		if (rawPassword.length < 6) {
			return res
				.status(400)
				.json({ message: "Password must be at least 6 characters" });
		}

		const existingUser = await User.findOne({ email: rawEmail });
		if (existingUser) {
			return res.status(400).json({ message: "User already exists" });
		}

		// userSchema.pre("save") safely hashes the password
		const user = await User.create({
			name: rawName,
			email: rawEmail,
			password: rawPassword,
			authProvider: "local",
		});

		const token = generateToken(user._id);

		return res.status(201).json({
			message: "User registered successfully",
			token,
			user: {
				id: user._id,
				name: user.name,
				email: user.email,
				role: user.role,
			},
		});
	} catch (err) {
		res.status(500).json({ message: "Server error", error: err.message });
	}
};

export const loginUser = async (req, res) => {
	try {
		const { email, password } = req.body;
		const rawEmail = String(email || "").trim().toLowerCase();
		const rawPassword = String(password || "");

		if (!rawEmail || !rawPassword) {
			return res
				.status(400)
				.json({ message: "Email and password are required" });
		}
		if (!EMAIL_REGEX.test(rawEmail)) {
			return res.status(400).json({ message: "Please provide a valid email address" });
		}

		const user = await User.findOne({ email: rawEmail }).select("+password");
		if (!user) {
			return res.status(401).json({ message: "Invalid email or password" });
		}

		if (!user.password || user.authProvider === "google") {
			return res.status(400).json({
				message: "This account uses Google login. Please continue with Google.",
			});
		}

		const isMatch = await bcrypt.compare(password, user.password);
		if (!isMatch) {
			return res.status(401).json({ message: "Invalid email or password" });
		}

		const token = generateToken(user._id);

		return res.status(200).json({
			message: "Login successful",
			token,
			user: {
				id: user._id,
				name: user.name,
				email: user.email,
				role: user.role,
			},
		});
	} catch (err) {
		return res
			.status(500)
			.json({ message: "Server error", error: err.message });
	}
};

let testGoogleConfig = null;
export function setGoogleTestConfig(config) {
	testGoogleConfig = config;
}

export class GoogleAuthError extends Error {
	constructor(message, status = 401, code = "INVALID_CREDENTIAL") {
		super(message);
		this.name = "GoogleAuthError";
		this.status = status;
		this.code = code;
	}
}

export async function verifyGoogleCredential(credential, options = {}) {
	const opts = { ...testGoogleConfig, ...options };

	if (!credential || typeof credential !== "string") {
		throw new GoogleAuthError("Google credential is required", 400, "MISSING_CREDENTIAL");
	}

	const isMockAllowed =
		process.env.NODE_ENV !== "production" &&
		(process.env.ENABLE_MOCK_AUTH === "true" || process.env.ALLOW_MOCK_AUTH === "true");

	if (
		isMockAllowed &&
		(credential === "dev-bypass" ||
			credential === "mock-token" ||
			credential.startsWith("mock-"))
	) {
		const sub = credential.startsWith("mock-id-")
			? credential.replace("mock-id-", "")
			: "mock-google-id-demo";
		return {
			email: "demo.student@udaan.edu",
			name: "Demo Student",
			sub,
			hd: "udaan.edu",
		};
	}

	const clientId = opts.clientId || process.env.GOOGLE_CLIENT_ID;
	if (!clientId) {
		throw new GoogleAuthError(
			"Google authentication is not configured on this server.",
			503,
			"AUTH_UNAVAILABLE",
		);
	}

	const oauthClient = opts.client || (opts.clientId ? new OAuth2Client(opts.clientId) : client);
	const fetchImpl = opts.fetchImpl || globalThis.fetch;
	const isJwt = credential.split(".").length === 3;

	if (isJwt) {
		let ticket;
		try {
			ticket = await oauthClient.verifyIdToken({
				idToken: credential,
				audience: clientId,
			});
		} catch (err) {
			const isNetwork =
				err.code === "ENOTFOUND" ||
				err.code === "ECONNREFUSED" ||
				err.code === "ETIMEDOUT" ||
				err.name === "AbortError" ||
				err.name === "FetchError";
			if (isNetwork) {
				throw new GoogleAuthError(
					"Google authentication service is currently unavailable. Please try again.",
					503,
					"AUTH_UNAVAILABLE",
				);
			}
			throw new GoogleAuthError(
				"Unable to verify Google credentials: " + (err.message || "Invalid ID token"),
				401,
				"INVALID_CREDENTIAL",
			);
		}

		const payload = ticket.getPayload();
		if (!payload || !payload.email) {
			throw new GoogleAuthError("Google ID token missing email address.", 401, "INVALID_CREDENTIAL");
		}
		if (payload.email_verified !== true) {
			throw new GoogleAuthError("Google account email address is not verified.", 401, "UNVERIFIED_EMAIL");
		}
		if (!payload.sub) {
			throw new GoogleAuthError("Google ID token missing subject identifier.", 401, "INVALID_CREDENTIAL");
		}

		return {
			email: payload.email.toLowerCase(),
			sub: payload.sub,
			name: payload.name || payload.given_name || payload.email.split("@")[0],
			hd: payload.hd || null,
		};
	}

	// OAuth2 access_token (from @react-oauth/google popup flow)
	let tokenInfo;
	try {
		const tokenInfoRes = await fetchImpl(
			`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(credential)}`,
			{ signal: AbortSignal.timeout(opts.timeoutMs || 10000) },
		);
		if (!tokenInfoRes.ok) {
			throw new GoogleAuthError("Invalid or expired Google access token.", 401, "INVALID_CREDENTIAL");
		}
		tokenInfo = await tokenInfoRes.json();
	} catch (err) {
		if (err instanceof GoogleAuthError) throw err;
		throw new GoogleAuthError(
			"Google authentication service is currently unavailable. Please try again.",
			503,
			"AUTH_UNAVAILABLE",
		);
	}

	// Google token semantics for access tokens:
	// - azp: Authorized Presenter - the OAuth client ID that requested the token.
	// - aud: Target audience (OAuth client or resource).
	// 1. If azp is provided, it must match our registered GOOGLE_CLIENT_ID.
	if (tokenInfo.azp && tokenInfo.azp !== clientId) {
		throw new GoogleAuthError(
			"Google access token azp does not match application client ID.",
			401,
			"INVALID_AUDIENCE",
		);
	}

	// 2. If azp is absent, aud MUST match clientId.
	if (!tokenInfo.azp && tokenInfo.aud !== clientId) {
		throw new GoogleAuthError(
			"Google access token audience does not match application client ID.",
			401,
			"INVALID_AUDIENCE",
		);
	}

	// 3. If aud is present and identifies a Google OAuth client, it cannot be a foreign client.
	if (tokenInfo.aud && tokenInfo.aud.endsWith(".apps.googleusercontent.com") && tokenInfo.aud !== clientId) {
		throw new GoogleAuthError(
			"Google access token aud does not match application client ID.",
			401,
			"INVALID_AUDIENCE",
		);
	}

	// 4. Ensure clientId is explicitly present in either azp or aud.
	if (tokenInfo.azp !== clientId && tokenInfo.aud !== clientId) {
		throw new GoogleAuthError(
			"Google token was not issued for this application.",
			401,
			"INVALID_AUDIENCE",
		);
	}

	const isEmailVerified =
		tokenInfo.email_verified === "true" ||
		tokenInfo.email_verified === true ||
		tokenInfo.verified_email === true ||
		tokenInfo.verified_email === "true";
	if (!isEmailVerified) {
		throw new GoogleAuthError(
			"Google account email address is not verified.",
			401,
			"UNVERIFIED_EMAIL",
		);
	}

	const sub = tokenInfo.sub || tokenInfo.user_id;
	if (!sub || !tokenInfo.email) {
		throw new GoogleAuthError("Google token missing email or subject.", 401, "INVALID_CREDENTIAL");
	}

	const email = tokenInfo.email.toLowerCase();
	let name = email.split("@")[0];
	try {
		const userinfoRes = await fetchImpl("https://www.googleapis.com/oauth2/v3/userinfo", {
			headers: { Authorization: `Bearer ${credential}` },
			signal: AbortSignal.timeout(opts.timeoutMs || 5000),
		});
		if (userinfoRes.ok) {
			const info = await userinfoRes.json();
			name = info.name || info.given_name || name;
		}
	} catch (_) {
		// Non-fatal: fallback to email prefix if UserInfo is unreachable
	}

	return {
		email,
		sub,
		name,
		hd: tokenInfo.hd || null,
	};
}

export const googleLogin = async (req, res) => {
	try {
		const { credential } = req.body;

		const { email, sub, name } = await verifyGoogleCredential(credential);

		let user = await User.findOne({ email });

		if (!user) {
			// Ensure Google sub is not already linked to an account with a different email
			const existingByGoogleId = await User.findOne({ googleId: sub });
			if (existingByGoogleId) {
				return res.status(409).json({
					message: "This Google account is already linked to another email address.",
					error: { code: "GOOGLE_ACCOUNT_MISMATCH" },
				});
			}

			user = await User.create({
				name,
				email,
				googleId: sub,
				authProvider: "google",
			});
		} else {
			// If account already has a linked Google identity, authenticate only if sub matches
			if (user.googleId) {
				if (user.googleId !== sub) {
					return res.status(409).json({
						message: "This email is associated with a different Google account.",
						error: { code: "GOOGLE_ACCOUNT_MISMATCH" },
					});
				}
			} else {
				// Account exists but has NO googleId (e.g. registered locally with password,
				// or passwordless). DO NOT silently link it!
				// Return a 409 challenge so the user must authenticate to their existing Udaan
				// account first and explicitly link Google.
				return res.status(409).json({
					message:
						"An account with this email already exists. Please sign in with your password to link your Google account.",
					error: {
						code: "ACCOUNT_LINKING_REQUIRED",
						email: user.email,
					},
				});
			}
		}

		const token = generateToken(user._id);

		return res.status(200).json({
			message: "Google login successful",
			token,
			user: {
				id: user._id,
				name: user.name,
				email: user.email,
				role: user.role,
			},
		});
	} catch (error) {
		if (error instanceof GoogleAuthError) {
			return res.status(error.status).json({
				message: error.message,
				error: { code: error.code, message: error.message },
			});
		}
		// Duplicate key error on googleId partial unique index
		if (error.code === 11000) {
			const isGoogleIdConflict = Boolean(error.keyPattern?.googleId || error.message?.includes("googleId"));
			return res.status(409).json({
				message: isGoogleIdConflict
					? "This Google identity is already linked to another account."
					: "An account with this email already exists.",
				error: { code: isGoogleIdConflict ? "GOOGLE_ACCOUNT_MISMATCH" : "ACCOUNT_EXISTS" },
			});
		}
		return res.status(503).json({
			message: "Sign-in could not be checked right now. Please try again.",
			error: { code: "AUTH_UNAVAILABLE", message: "Sign-in could not be checked right now. Please try again." },
		});
	}
};

/**
 * Explicit authenticated account linking:
 * Requires an existing authenticated session. For accounts with a password,
 * verifies the current password before attaching the Google identity.
 */
export const linkGoogleAccount = async (req, res) => {
	try {
		const { credential, password } = req.body;
		if (!credential) {
			return res.status(400).json({
				message: "Google credential is required",
				error: { code: "MISSING_CREDENTIAL" },
			});
		}

		const user = await User.findById(req.user._id).select("+password");
		if (!user) {
			return res.status(401).json({ message: "User not found" });
		}

		if (user.googleId) {
			return res.status(409).json({
				message: "This account is already linked to a Google identity.",
				error: { code: "ALREADY_LINKED" },
			});
		}

		// Require password verification if the user account has a password
		if (user.password) {
			if (!password) {
				return res.status(400).json({
					message: "Current password is required to link a Google account.",
					error: { code: "PASSWORD_REQUIRED" },
				});
			}
			const isMatch = await bcrypt.compare(password, user.password);
			if (!isMatch) {
				return res.status(401).json({
					message: "Invalid password.",
					error: { code: "INVALID_CREDENTIAL" },
				});
			}
		}

		// Verify Google credential (ID token or access token)
		const { email: googleEmail, sub } = await verifyGoogleCredential(credential);

		// Verified Google email must match the account email
		if (googleEmail.toLowerCase() !== user.email.toLowerCase()) {
			return res.status(409).json({
				message: "Google account email does not match your Udaan account email.",
				error: { code: "EMAIL_MISMATCH" },
			});
		}

		// Ensure Google sub is not already linked to another account
		const existingBySub = await User.findOne({ googleId: sub });
		if (existingBySub && existingBySub._id.toString() !== user._id.toString()) {
			return res.status(409).json({
				message: "This Google identity is already linked to another Udaan account.",
				error: { code: "GOOGLE_ACCOUNT_MISMATCH" },
			});
		}

		user.googleId = sub;
		await user.save();

		return res.status(200).json({
			success: true,
			message: "Google account linked successfully.",
			user: {
				id: user._id,
				name: user.name,
				email: user.email,
				role: user.role,
				authProvider: user.authProvider,
			},
		});
	} catch (error) {
		if (error instanceof GoogleAuthError) {
			return res.status(error.status).json({
				message: error.message,
				error: { code: error.code, message: error.message },
			});
		}
		if (error.code === 11000) {
			return res.status(409).json({
				message: "This Google identity is already linked to another account.",
				error: { code: "GOOGLE_ACCOUNT_MISMATCH" },
			});
		}
		return res.status(503).json({
			message: "Sign-in could not be checked right now. Please try again.",
			error: { code: "AUTH_UNAVAILABLE", message: "Sign-in could not be checked right now. Please try again." },
		});
	}
};
