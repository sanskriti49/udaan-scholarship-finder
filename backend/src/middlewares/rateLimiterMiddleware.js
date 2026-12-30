import crypto from "crypto";
import jwt from "jsonwebtoken";
import { getRedisClient, isRedisAvailable } from "../config/redis.js";

const memoryStore = new Map();

setInterval(() => {
	const now = Date.now();
	for (const [key, record] of memoryStore.entries()) {
		if (record.resetTime <= now) {
			memoryStore.delete(key);
		}
	}
}, 5 * 60 * 1000).unref();

/**
 * The address a request came from. Render sits behind Cloudflare, which overwrites cf-connecting-ip,
 * while anyone can put a made-up first entry in x-forwarded-for to look like a new visitor.
 */
export function clientAddress(req) {
	const trusted = process.env.RENDER ? req.headers["cf-connecting-ip"] : null;
	const address = String(trusted || req.headers["x-forwarded-for"]?.split(",")[0] || req.socket?.remoteAddress || "unknown-ip").trim().replace(/^::ffff:/i, "");
	// One IPv6 subscriber holds a whole /64 network, so single addresses are not counted apart.
	if (!address.includes(":")) return address;
	const [head, tail] = address.toLowerCase().split("::");
	const left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
	const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
	return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

/** The signed-in student, or null. The token is checked, so a made-up one cannot get its own allowance. */
export function signedInId(req) {
	const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
	if (!token || !process.env.JWT_SECRET) return null;
	try { const { id } = jwt.verify(token, process.env.JWT_SECRET); return typeof id === "string" ? id : null; }
	catch { return null; }
}

/**
 * Creates an Express rate-limiting middleware.
 * Uses Redis atomic INCR + EXPIRE if available, falling back to local memory.
 *
 * @param {Object} options
 * @param {number} options.windowMs - Time window in milliseconds (e.g. 15 * 60 * 1000)
 * @param {number} options.max - Max permitted requests within window
 * @param {string} options.keyPrefix - Prefix namespace for keys (e.g. 'auth', 'api')
 * @param {string} [options.message] - Custom rejection message
 * @param {(req: object) => string|null} [options.identify] - Who to count. Falls back to the address.
 * @param {(req: object) => number} [options.limitFor] - Allowance for this request. Falls back to max.
 */
export function rateLimiter({
	windowMs = 15 * 60 * 1000,
	max: defaultMax = 100,
	keyPrefix = "global",
	message = "Too many requests. Please try again later.",
	identify = clientAddress,
	limitFor = null,
} = {}) {
	const windowSeconds = Math.ceil(windowMs / 1000);

	return async (req, res, next) => {
		const key = `ratelimit:${keyPrefix}:${identify(req) || clientAddress(req)}`;
		const max = limitFor?.(req) ?? defaultMax;

		try {
			if (isRedisAvailable()) {
				const redis = getRedisClient();
				const multi = redis.multi();
				multi.incr(key);
				multi.ttl(key);
				const results = await multi.exec();

				const count = results[0][1];
				let ttl = results[1][1];

				if (count === 1 || ttl < 0) {
					await redis.expire(key, windowSeconds);
					ttl = windowSeconds;
				}

				res.setHeader("X-RateLimit-Limit", max);
				res.setHeader("X-RateLimit-Remaining", Math.max(0, max - count));
				res.setHeader("X-RateLimit-Reset", Math.ceil(Date.now() / 1000) + (ttl > 0 ? ttl : windowSeconds));

				if (count > max) {
					res.setHeader("Retry-After", ttl > 0 ? ttl : windowSeconds);
					return res.status(429).json({
						success: false,
						message,
						retryAfter: ttl > 0 ? ttl : windowSeconds,
					});
				}

				return next();
			}
		} catch (err) {
			console.warn(`[RateLimiter] Redis error (${err.message}). Falling back to memory store.`);
		}

		const now = Date.now();
		let record = memoryStore.get(key);

		if (!record || record.resetTime <= now) {
			record = { count: 1, resetTime: now + windowMs };
			memoryStore.set(key, record);
		} else {
			record.count += 1;
		}

		const remaining = Math.max(0, max - record.count);
		const ttlSeconds = Math.ceil((record.resetTime - now) / 1000);

		res.setHeader("X-RateLimit-Limit", max);
		res.setHeader("X-RateLimit-Remaining", remaining);
		res.setHeader("X-RateLimit-Reset", Math.ceil(record.resetTime / 1000));

		if (record.count > max) {
			res.setHeader("Retry-After", ttlSeconds);
			return res.status(429).json({
				success: false,
				message,
				retryAfter: ttlSeconds,
			});
		}

		next();
	};
}

// A college or a mobile network puts hundreds of students behind one address, so the address allowance
// is generous and guessing one person's password is limited by account instead.
export const authLimiter = rateLimiter({
	windowMs: 15 * 60 * 1000,
	max: 100,
	keyPrefix: "auth",
	message: "Too many sign-in attempts from this network. Please try again in 15 minutes.",
});

const accountKey = (req) => {
	const email = String(req.user?.email || req.body?.email || "").trim().toLowerCase();
	return email ? crypto.createHash("sha256").update(email).digest("hex").slice(0, 32) : null;
};

export const accountLimiter = rateLimiter({
	windowMs: 15 * 60 * 1000,
	max: 15,
	keyPrefix: "auth-account",
	message: "Too many sign-in attempts for this email. Please try again in 15 minutes.",
	identify: accountKey,
});

/** Stops anyone filling a student's inbox with reset links. */
export const accountEmailLimiter = rateLimiter({
	windowMs: 60 * 60 * 1000,
	max: 5,
	keyPrefix: "account-email",
	message: "We’ve sent a few emails to that address already. Check your spam folder, or try again in an hour.",
	identify: accountKey,
});

export const apiLimiter = rateLimiter({
	windowMs: 15 * 60 * 1000,
	keyPrefix: "api",
	message: "Request limit exceeded. Please slow down.",
	identify: (req) => { const id = signedInId(req); return id ? `user:${id}` : null; },
	limitFor: (req) => (signedInId(req) ? 600 : 1500),
});

export const testAlertLimiter = rateLimiter({
	windowMs: 60 * 60 * 1000,
	max: 5,
	keyPrefix: "test-alert",
	message: "You’ve sent a few test alerts already. Try again in an hour.",
	identify: (req) => req.user?._id && String(req.user._id),
});
