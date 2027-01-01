import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";
import User from "../models/User.js";
import { isProduction } from "../config/environment.js";
import { passwordProblem, publicUser, sendEmailConfirmation } from "../services/accountService.js";
import { startSession } from "../services/sessionService.js";

const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const registerUser = async (req, res) => {
	try {
		const { name, email, password } = req.body ?? {};
		const rawName = String(name || "").trim();
		const rawEmail = String(email || "").trim().toLowerCase();
		const rawPassword = String(password || "");

		if (!rawName || !rawEmail || !rawPassword) {
			return res.status(400).json({ message: "All fields are required" });
		}
		if (!EMAIL_REGEX.test(rawEmail)) {
			return res.status(400).json({ message: "Please provide a valid email address" });
		}
		const problem = passwordProblem(rawPassword, { email: rawEmail });
		if (problem) return res.status(400).json({ message: problem });

		const existingUser = await User.findOne({ email: rawEmail });
		if (existingUser) {
			return res.status(400).json({ message: "User already exists" });
		}

		const user = await User.create({
			name: rawName,
			email: rawEmail,
			password: rawPassword,
			authProvider: "local",
			emailVerified: false,
		});
		// The account works straight away, so a slow mail server never holds up signing up.
		sendEmailConfirmation(user).catch((error) => console.error("[Auth] Confirmation email failed:", error.message));

		const token = await startSession(user._id, req);

		return res.status(201).json({
			message: "User registered successfully",
			token,
			user: publicUser(user),
		});
	} catch (err) {
		// Two sign-ups at the same moment both pass the check above. The database lets only one through.
		if (err.code === 11000) return res.status(400).json({ message: "User already exists" });
		console.error("[Auth] Sign-up failed:", err.message);
		return res.status(500).json({ message: "Something went wrong on our side. Please try again." });
	}
};

export const loginUser = async (req, res) => {
	try {
		const { email, password } = req.body ?? {};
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

		const isMatch = await bcrypt.compare(rawPassword, user.password);
		if (!isMatch) {
			return res.status(401).json({ message: "Invalid email or password" });
		}

		const token = await startSession(user._id, req);

		return res.status(200).json({
			message: "Login successful",
			token,
			user: publicUser(user),
		});
	} catch (err) {
		console.error("[Auth] Sign-in failed:", err.message);
		return res.status(500).json({ message: "Something went wrong on our side. Please try again." });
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
		!isProduction() &&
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

	if (tokenInfo.azp && tokenInfo.azp !== clientId) {
		throw new GoogleAuthError(
			"Google access token azp does not match application client ID.",
			401,
			"INVALID_AUDIENCE",
		);
	}

	if (!tokenInfo.azp && tokenInfo.aud !== clientId) {
		throw new GoogleAuthError(
			"Google access token audience does not match application client ID.",
			401,
			"INVALID_AUDIENCE",
		);
	}

	if (tokenInfo.aud && tokenInfo.aud.endsWith(".apps.googleusercontent.com") && tokenInfo.aud !== clientId) {
		throw new GoogleAuthError(
			"Google access token aud does not match application client ID.",
			401,
			"INVALID_AUDIENCE",
		);
	}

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
		const { credential } = req.body ?? {};

		const { email, sub, name } = await verifyGoogleCredential(credential);

		let user = await User.findOne({ email });

		if (!user) {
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
				emailVerified: true,
			});
		} else {
			if (user.googleId) {
				if (user.googleId !== sub) {
					return res.status(409).json({
						message: "This email is associated with a different Google account.",
						error: { code: "GOOGLE_ACCOUNT_MISMATCH" },
					});
				}
				// Google has already checked this address.
				if (user.emailVerified === false) {
					await User.updateOne({ _id: user._id }, { $set: { emailVerified: true } });
					user.emailVerified = true;
				}
			} else {
				return res.status(409).json({
					message:
						"You already have an account with this email. Sign in with your password, then connect Google in Settings.",
					error: {
						code: "ACCOUNT_LINKING_REQUIRED",
						email: user.email,
					},
				});
			}
		}

		const token = await startSession(user._id, req);

		return res.status(200).json({
			message: "Google login successful",
			token,
			user: publicUser(user),
		});
	} catch (error) {
		if (error instanceof GoogleAuthError) {
			return res.status(error.status).json({
				message: error.message,
				error: { code: error.code, message: error.message },
			});
		}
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

export const linkGoogleAccount = async (req, res) => {
	try {
		const { credential, password } = req.body ?? {};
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

		if (user.password) {
			if (!password || typeof password !== "string") {
				return res.status(400).json({
					message: "Current password is required to link a Google account.",
					error: { code: "PASSWORD_REQUIRED" },
				});
			}
			const isMatch = await bcrypt.compare(password, user.password);
			if (!isMatch) {
				// Not a 401: that would tell the browser the session is over and sign the student out.
				return res.status(400).json({
					message: "That isn’t your current password.",
					error: { code: "INVALID_CREDENTIAL", field: "password" },
				});
			}
		}

		const { email: googleEmail, sub } = await verifyGoogleCredential(credential);

		if (googleEmail.toLowerCase() !== user.email.toLowerCase()) {
			return res.status(409).json({
				message: "Google account email does not match your Udaan account email.",
				error: { code: "EMAIL_MISMATCH" },
			});
		}

		const existingBySub = await User.findOne({ googleId: sub });
		if (existingBySub && existingBySub._id.toString() !== user._id.toString()) {
			return res.status(409).json({
				message: "This Google identity is already linked to another Udaan account.",
				error: { code: "GOOGLE_ACCOUNT_MISMATCH" },
			});
		}

		user.googleId = sub;
		user.emailVerified = true;
		await user.save();

		return res.status(200).json({
			success: true,
			message: "Google account linked successfully.",
			user: publicUser(user),
		});
	} catch (error) {
		if (error instanceof GoogleAuthError) {
			return res.status(error.status === 401 ? 400 : error.status).json({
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
