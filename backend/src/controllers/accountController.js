import bcrypt from "bcryptjs";
import Session from "../models/Session.js";
import User from "../models/User.js";
import { confirmEmail, passwordProblem, publicUser, sendEmailConfirmation, sendPasswordChanged, sendPasswordReset, spendResetToken } from "../services/accountService.js";
import { deleteAccount } from "../services/accountDeletion.js";
import { emailService } from "../services/emailService.js";
import { endSessions, startSession } from "../services/sessionService.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NO_EMAIL = "We can’t send emails right now. If you signed up with Google, use that to sign in. Otherwise please try again later.";
const EXPIRED = { message: "This link has expired or was already used. Ask for a new one.", error: { code: "LINK_EXPIRED" } };
const later = (work, what) => work.catch((error) => console.error(`[Account] ${what} failed:`, error.message));

/** Lets a handler throw. The student gets a plain message and the log gets the reason. */
const handle = (work) => async (req, res) => {
	try { return await work(req, res); }
	catch (error) {
		console.error(`[Account] ${req.method} ${req.path} failed:`, error.message);
		return res.status(500).json({ message: "Something went wrong on our side. Please try again." });
	}
};

export const forgotPassword = handle(async (req, res) => {
	const email = String(req.body?.email || "").trim().toLowerCase();
	if (!EMAIL_REGEX.test(email)) return res.status(400).json({ message: "Please provide a valid email address" });
	if (!emailService.accepts()) return res.status(503).json({ message: NO_EMAIL, error: { code: "EMAIL_UNAVAILABLE" } });
	// Not awaited: waiting for the email would make known addresses answer more slowly than unknown ones.
	later(sendPasswordReset(email), "Password reset email");
	return res.json({ success: true, message: "If there’s an account for that address, we’ve sent it a link." });
});

export const resetPassword = handle(async (req, res) => {
	const { token, password } = req.body ?? {};
	const problem = passwordProblem(password);
	// Checked first, so a password that is refused does not use up the link.
	if (problem) return res.status(400).json({ message: problem });
	const user = await spendResetToken(token);
	if (!user) return res.status(400).json(EXPIRED);
	user.password = password;
	// Opening the link proves the address is theirs.
	user.emailVerified = true;
	await user.save();
	await endSessions(user._id);
	later(sendPasswordChanged(user), "Password change notice");
	return res.json({ success: true, token: await startSession(user._id, req), user: publicUser(user) });
});

export const changePassword = handle(async (req, res) => {
	const { currentPassword, newPassword } = req.body ?? {};
	const user = await User.findById(req.user._id).select("+password");
	if (!user?.password || user.authProvider === "google") return res.status(400).json({ message: "You sign in with Google, so there’s no Udaan password to change." });
	const problem = passwordProblem(newPassword, user);
	if (problem) return res.status(400).json({ message: problem, error: { field: "newPassword" } });
	// Not a 401: that would tell the browser the session is over and sign the student out.
	if (typeof currentPassword !== "string" || !await bcrypt.compare(currentPassword, user.password))
		return res.status(400).json({ message: "That isn’t your current password.", error: { field: "currentPassword" } });
	user.password = newPassword;
	await user.save();
	await endSessions(user._id);
	later(sendPasswordChanged(user), "Password change notice");
	return res.json({ success: true, token: await startSession(user._id, req), user: publicUser(user) });
});

export const resendConfirmation = handle(async (req, res) => {
	if (req.user.emailVerified !== false) return res.json({ success: true, alreadyConfirmed: true });
	if (!emailService.accepts()) return res.status(503).json({ message: "We can’t send emails right now. Please try again later.", error: { code: "EMAIL_UNAVAILABLE" } });
	const result = await sendEmailConfirmation(req.user);
	if (!result.success) return res.status(503).json({ message: "We couldn’t send that email. Please try again in a few minutes.", error: { code: "EMAIL_UNAVAILABLE" } });
	return res.json({ success: true });
});

export const confirmEmailAddress = handle(async (req, res) => {
	const user = await confirmEmail(req.body?.token);
	return user ? res.json({ success: true, email: user.email }) : res.status(400).json(EXPIRED);
});

export const getAccount = handle(async (req, res) => res.json({ success: true, user: publicUser(req.user) }));

export const listSessions = handle(async (req, res) => {
	const sessions = await Session.find({ user: req.user._id, expiresAt: { $gt: new Date() } }).sort({ lastSeenAt: -1 }).limit(50).lean();
	return res.json({ success: true, data: sessions.map(({ _id, device, createdAt, lastSeenAt }) => ({ id: _id, device, signedInAt: createdAt, lastSeenAt, current: _id === req.sessionId })) });
});

export const endSession = handle(async (req, res) => {
	await Session.deleteOne({ _id: String(req.params.id), user: req.user._id });
	return res.json({ success: true });
});

export const endOtherSessions = handle(async (req, res) => {
	// An older sign-in has no session to keep, so it is swapped for a new one in the same step.
	const ended = await endSessions(req.user._id, { except: req.sessionId });
	return res.json({ success: true, ended, ...(req.sessionId ? {} : { token: await startSession(req.user._id, req) }) });
});

/** Asks for the password, or for the email address from students who sign in with Google and have no password. */
export const closeAccount = handle(async (req, res) => {
	const { password, email } = req.body ?? {};
	const user = await User.findById(req.user._id).select("+password");
	// Review decisions are recorded against administrators, and the last one must not be able to lock everyone out.
	if (!user || user.role === "admin") return res.status(403).json({ message: "Administrator accounts can’t be deleted here." });
	// These are 400s, because a 401 would sign the student out.
	if (user.password && user.authProvider !== "google") {
		if (typeof password !== "string" || !await bcrypt.compare(password, user.password))
			return res.status(400).json({ message: "That isn’t your current password.", error: { field: "password" } });
	} else if (String(email ?? "").trim().toLowerCase() !== user.email)
		return res.status(400).json({ message: "That isn’t the email address of this account.", error: { field: "email" } });
	await deleteAccount(user);
	return res.json({ success: true });
});

export const logout = handle(async (req, res) => {
	if (req.sessionId) await Session.deleteOne({ _id: req.sessionId, user: req.user._id });
	else await User.updateOne({ _id: req.user._id }, { $set: { sessionsValidFrom: new Date() } });
	return res.json({ success: true });
});
