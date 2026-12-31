import { redisClient, isRedisAvailable } from "../config/redis.js";
import { catalogueNamespace } from "../pipeline/lock.js";
import { canonicalizeCatalogueQuery, serializeQueryValue } from "../engine/catalogueQuery.js";

const CACHED_PARAMS = new Set(["search", "category", "level", "state", "sourceType", "minAmount", "maxAmount", "hasChanges", "status", "sort", "page", "limit", "q",
	"_", "t", "timestamp", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"]);
// Made-up or very long parameters would each store a copy of the same answer and fill the cache.
const worthCaching = (query = {}) => Object.entries(query).every(([key, value]) => CACHED_PARAMS.has(key) && String(value).length <= 300);

const building = new Map();
const BUILD_WAIT_MS = 4000;

/**
 * Cache Middleware for Express
 *
 * Implements a fail-open, deterministic response caching layer for high-read endpoints.
 *
 * @param {Object} [options]
 * @param {number} [options.ttl=300] - Cache time-to-live in seconds (default: 5 minutes / 300 seconds)
 * @param {string} [options.prefix="udaan:cache:scholarships"] - Key namespace prefix
 */
export function cacheMiddleware(options = {}) {
	const ttl = options.ttl || parseInt(process.env.CACHE_TTL_SECONDS, 10) || 300;

	return async (req, res, next) => {
		if (req.method !== "GET") {
			return next();
		}

		if (!isRedisAvailable() || !worthCaching(req.query)) {
			res.setHeader("X-Cache", "BYPASS");
			return next();
		}

		const prefix = options.prefix || `udaan:cache:scholarships:${catalogueNamespace()}`;
		const cacheKey = buildDeterministicCacheKey(prefix, req);

		try {
			let cachedPayload = await redisClient.get(cacheKey);
			// When a popular entry expires, one request rebuilds it and the others wait for that answer.
			if (!cachedPayload && building.has(cacheKey)) {
				await building.get(cacheKey);
				cachedPayload = await redisClient.get(cacheKey);
			}

			if (cachedPayload) {
				res.setHeader("X-Cache", "HIT");
				res.setHeader("Content-Type", "application/json");
				return res.send(cachedPayload);
			}

			res.setHeader("X-Cache", "MISS");
			let built = () => {};
			if (!building.has(cacheKey)) {
				let timer;
				building.set(cacheKey, new Promise((resolve) => {
					built = () => { clearTimeout(timer); building.delete(cacheKey); resolve(); };
					timer = setTimeout(built, BUILD_WAIT_MS);
					timer.unref();
				}));
			}
			let stored = null;
			res.once?.("close", () => Promise.resolve(stored).finally(built));
			const originalJson = res.json.bind(res);

			res.json = (body) => {
				if (res.statusCode === 200 && body && body.success !== false) {
					const isEmptyResult =
						body.count === 0 ||
						body.total === 0 ||
						(Array.isArray(body.data) && body.data.length === 0);

					const effectiveTtl = isEmptyResult ? Math.min(ttl, 60) : ttl;

					try {
						const serialized = JSON.stringify(body);
						stored = redisClient.set(cacheKey, serialized, "EX", effectiveTtl).catch((err) => {
							console.warn(`[Cache] Failed writing key '${cacheKey}':`, err.message);
						});
					} catch (serializeErr) {
						console.warn("[Cache] Serialization error on write:", serializeErr.message);
					}
				}
				return originalJson(body);
			};

			next();
		} catch (err) {
			console.warn("[Cache] Read failure, falling back to database:", err.message);
			res.setHeader("X-Cache", "BYPASS");
			next();
		}
	};
}

export function buildDeterministicCacheKey(prefix, req) {
	const rawPath = `${req.baseUrl || ""}${req.path || ""}`.replace(/\/+/g, "/");
	const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;

	const query = canonicalizeCatalogueQuery(req.query);
	delete query._;
	delete query.t;
	delete query.timestamp;
	delete query.utm_source;
	delete query.utm_medium;
	delete query.utm_campaign;
	delete query.utm_term;
	delete query.utm_content;
	delete query.fbclid;
	delete query.gclid;

	const queryKeys = Object.keys(query).sort();

	const queryString = queryKeys
		.map((key) => {
			const val = query[key];
			return `${encodeURIComponent(key)}=${encodeURIComponent(serializeQueryValue(val))}`;
		})
		.join("&");

	return queryString ? `${prefix}:v3:${path}?${queryString}` : `${prefix}:v3:${path}`;
}

/**
 * Invalidate cache matching a pattern safely using SCAN
 * Avoids blocking Redis server compared to synchronous KEYS command.
 *
 * @param {string} [pattern="udaan:cache:scholarships:*"]
 */
export async function clearScholarshipCache(pattern = `udaan:cache:scholarships:${catalogueNamespace()}:*`) {
	if (!isRedisAvailable()) {
		if (redisClient && (redisClient.status === "connecting" || redisClient.status === "connect")) {
			try {
				await new Promise((resolve) => {
					const timer = setTimeout(resolve, 2000);
					redisClient.once("ready", () => {
						clearTimeout(timer);
						resolve();
					});
					redisClient.once("error", () => {
						clearTimeout(timer);
						resolve();
					});
				});
			} catch (_) {}
		}
		if (!isRedisAvailable()) {
			return 0;
		}
	}

	try {
		let cursor = "0";
		let totalDeleted = 0;

		do {
			const [nextCursor, keys] = await redisClient.scan(
				cursor,
				"MATCH",
				pattern,
				"COUNT",
				100,
			);
			cursor = nextCursor;

			if (keys.length > 0) {
				const deleted = await redisClient.del(...keys);
				totalDeleted += deleted;
			}
		} while (cursor !== "0");

		if (totalDeleted > 0) {
			console.log(`[Cache] Cleared ${totalDeleted} keys matching '${pattern}'.`);
		}
		return totalDeleted;
	} catch (err) {
		console.warn(`[Cache] Error clearing keys with pattern '${pattern}':`, err.message);
		return 0;
	}
}

export default cacheMiddleware;
