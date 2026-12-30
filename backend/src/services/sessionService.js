import crypto from "crypto";
import jwt from "jsonwebtoken";
import Session from "../models/Session.js";
import User from "../models/User.js";

export const SESSION_DAYS = 7;
const LIFETIME = SESSION_DAYS * 864e5, SEEN_EVERY = 36e5;

const match = (text, table, fallback) => table.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;
/** "Chrome on Android". Enough for a student to recognise a device, and nothing more is stored. */
export function deviceName(userAgent) {
	const text = String(userAgent || "");
	if (!text) return "Unknown device";
	const browser = match(text, [[/Edg/, "Edge"], [/OPR|Opera/, "Opera"], [/SamsungBrowser/, "Samsung Internet"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"]], "A browser");
	const system = match(text, [[/Android/, "Android"], [/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Windows/, "Windows"], [/Mac OS X|Macintosh/, "Mac"], [/CrOS/, "Chromebook"], [/Linux/, "Linux"]], null);
	return system ? `${browser} on ${system}` : browser;
}

/** Signs a student in on one device. */
export async function startSession(userId, req) {
	if (!process.env.JWT_SECRET) throw new Error("Authentication is not configured");
	const id = crypto.randomUUID();
	await Session.create({ _id: id, user: userId, device: deviceName(req?.headers?.["user-agent"]), expiresAt: new Date(Date.now() + LIFETIME) });
	return jwt.sign({ id: String(userId), sid: id }, process.env.JWT_SECRET, { expiresIn: `${SESSION_DAYS}d` });
}

/**
 * Whether a token that is correctly signed may still be used. Tokens made before sessions existed carry no
 * session, so they stay good until they expire or the student ends every session.
 */
export async function sessionIsOpen({ id, sid, iat }, user) {
	if (!sid) return !user.sessionsValidFrom || iat * 1000 >= new Date(user.sessionsValidFrom).getTime();
	const session = await Session.findOne({ _id: sid, user: id }).select("lastSeenAt expiresAt").lean();
	if (!session || new Date(session.expiresAt) <= new Date()) return false;
	if (Date.now() - new Date(session.lastSeenAt).getTime() > SEEN_EVERY) Session.updateOne({ _id: sid }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
	return true;
}

/** Ends every session of a student, or every one but the current device. */
export async function endSessions(userId, { except = null } = {}) {
	await User.updateOne({ _id: userId }, { $set: { sessionsValidFrom: new Date() } });
	const { deletedCount } = await Session.deleteMany({ user: userId, ...(except ? { _id: { $ne: except } } : {}) });
	return deletedCount;
}
