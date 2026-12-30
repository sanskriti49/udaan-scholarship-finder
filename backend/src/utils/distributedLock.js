import crypto from "crypto";
import { getRedisClient, isRedisAvailable } from "../config/redis.js";

const memoryLockStore = new Map();

setInterval(() => {
	const now = Date.now();
	for (const [key, lock] of memoryLockStore.entries()) {
		if (lock.expiresAt <= now) {
			memoryLockStore.delete(key);
		}
	}
}, 30 * 1000).unref();

const LUA_RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
`;

export async function acquireLock(lockKey, ttlSeconds = 300) {
	const token = crypto.randomBytes(16).toString("hex") + ":" + Date.now();

	if (isRedisAvailable()) {
		try {
			const redis = getRedisClient();
			const result = await redis.set(lockKey, token, "EX", ttlSeconds, "NX");
			if (result === "OK") {
				return token;
			}
			return null;
		} catch (err) {
			console.warn(`[DistributedLock] Redis lock error (${err.message}). Falling back to memory lock.`);
		}
	}

	const now = Date.now();
	const existing = memoryLockStore.get(lockKey);
	if (existing && existing.expiresAt > now) {
		return null;
	}

	memoryLockStore.set(lockKey, {
		token,
		expiresAt: now + ttlSeconds * 1000,
	});
	return token;
}

export async function releaseLock(lockKey, token) {
	if (!token) return false;

	if (isRedisAvailable()) {
		try {
			const redis = getRedisClient();
			const result = await redis.eval(LUA_RELEASE_SCRIPT, 1, lockKey, token);
			return result === 1;
		} catch (err) {
			console.warn(`[DistributedLock] Redis release error: ${err.message}`);
		}
	}

	const existing = memoryLockStore.get(lockKey);
	if (existing && existing.token === token) {
		memoryLockStore.delete(lockKey);
		return true;
	}
	return false;
}

const LUA_RENEW_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("expire", KEYS[1], ARGV[2])
else
    return 0
end
`;

/** Keeps a lock that is still ours. A long alert run could otherwise outlive it and be started a second time. */
export async function renewLock(lockKey, token, ttlSeconds) {
	const held = memoryLockStore.get(lockKey);
	if (held?.token === token) { held.expiresAt = Date.now() + ttlSeconds * 1000; return true; }
	if (!isRedisAvailable()) return false;
	try { return await getRedisClient().eval(LUA_RENEW_SCRIPT, 1, lockKey, token, ttlSeconds) === 1; }
	catch { return false; }
}

export async function withDistributedLock(lockKey, ttlSeconds, taskFn) {
	const token = await acquireLock(lockKey, ttlSeconds);
	if (!token) {
		console.log(`[DistributedLock] Lock '${lockKey}' is currently held by another worker instance. Skipping task.`);
		return { executed: false, skipped: true };
	}

	const renewal = setInterval(() => renewLock(lockKey, token, ttlSeconds), ttlSeconds * 1000 / 3);
	renewal.unref();
	try {
		const result = await taskFn();
		return { executed: true, result };
	} finally {
		clearInterval(renewal);
		await releaseLock(lockKey, token);
	}
}
