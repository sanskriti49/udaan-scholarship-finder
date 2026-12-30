import crypto from "crypto";
import AccountToken from "../models/AccountToken.js";
import User from "../models/User.js";
import { emailService } from "./emailService.js";
import { frontendAddress, isProduction } from "../config/environment.js";

const RESET_FOR = 60 * 60 * 1000, VERIFY_FOR = 48 * 60 * 60 * 1000;
const hashOf = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const looksLikeToken = (token) => typeof token === "string" && /^[\w-]{43}$/.test(token);

/** What the browser may know about an account. */
export const publicUser = (user) => ({
	id: user._id, name: user.name, email: user.email, role: user.role, authProvider: user.authProvider || "local",
	googleLinked: Boolean(user.googleId),
	// Accounts made before confirmation existed have no value here and are left alone.
	emailVerified: user.emailVerified !== false,
	// Nobody is asked to open a link that this server has no way to send.
	canConfirmEmail: user.emailVerified === false && emailService.accepts(),
});

/** Returns what is wrong with a new password, or null. bcrypt ignores everything after 72 bytes, so longer ones are refused. */
export function passwordProblem(password, { email = "" } = {}) {
	if (typeof password !== "string" || password.length < 8) return "Password must be at least 8 characters";
	if (Buffer.byteLength(password) > 72) return "Password is too long. Please use a shorter one";
	if (/^(.)\1+$/.test(password) || /^(?:password|qwerty|12345678|iloveyou)\d*$/i.test(password) || email && password.toLowerCase() === String(email).toLowerCase()) return "That password is too easy to guess";
	return null;
}

async function issue(user, purpose, lifetime) {
	const token = crypto.randomBytes(32).toString("base64url");
	await AccountToken.create({ hash: hashOf(token), user: user._id, purpose, email: user.email, expiresAt: new Date(Date.now() + lifetime) });
	return token;
}

/** The token sits after "#", a part of the address that browsers never send to a server or to another website. */
const linkTo = (page, token) => `/${page}#token=${token}`;

async function send(user, type, link) {
	if (!isProduction() && !emailService.canSend()) console.log(`[Account] Email is not set up. ${type}: ${frontendAddress()}${link ?? ""}`);
	return emailService.sendEmail({ to: user.email, type, data: { name: user.name, link }, userId: user._id });
}

/** Does nothing for an unknown address. The caller answers the same either way, so nobody can test who has an account. */
export async function sendPasswordReset(email) {
	const user = await User.findOne({ email }).select("+password");
	if (!user) return;
	if (!user.password || user.authProvider === "google") return send(user, "SIGN_IN_WITH_GOOGLE", "/login");
	return send(user, "PASSWORD_RESET", linkTo("reset-password", await issue(user, "reset", RESET_FOR)));
}

export async function sendEmailConfirmation(user) {
	return send(user, "CONFIRM_EMAIL", linkTo("confirm-email", await issue(user, "verify", VERIFY_FOR)));
}

export const sendPasswordChanged = (user) => send(user, "PASSWORD_CHANGED", "/forgot-password");

/** Takes the token out of the database in one step, so a link works once even if it is opened twice at the same moment. */
export async function spendResetToken(token) {
	if (!looksLikeToken(token)) return null;
	const found = await AccountToken.findOneAndDelete({ hash: hashOf(token), purpose: "reset", expiresAt: { $gt: new Date() } }).lean();
	if (!found) return null;
	const user = await User.findOne({ _id: found.user, email: found.email }).select("+password");
	if (user) await AccountToken.deleteMany({ user: user._id, purpose: "reset" });
	return user;
}

/** Can be repeated until the link expires, because mail apps often open links before the student does. */
export async function confirmEmail(token) {
	if (!looksLikeToken(token)) return null;
	const found = await AccountToken.findOne({ hash: hashOf(token), purpose: "verify", expiresAt: { $gt: new Date() } }).lean();
	return found && User.findOneAndUpdate({ _id: found.user, email: found.email }, { $set: { emailVerified: true } }, { new: true });
}
