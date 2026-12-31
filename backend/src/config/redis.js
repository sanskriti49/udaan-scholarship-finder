import dotenv from "dotenv";
dotenv.config();
import Redis from "ioredis";


let isAvailable = false;
let reconnectTimer = null;
// The client gives up quickly so requests never wait on a dead cache. It then tries again in the background.
const RECONNECT_AFTER_MS = 30000;
let clientInstance = null;

export function getRedisConfig() {
	if (process.env.REDIS_URL) {
		try {
			const parsed = new URL(process.env.REDIS_URL);
			return {
				host: parsed.hostname,
				port: parseInt(parsed.port, 10) || 6379,
				username: parsed.username
					? decodeURIComponent(parsed.username)
					: undefined,
				password: parsed.password
					? decodeURIComponent(parsed.password)
					: undefined,
				tls: parsed.protocol === "rediss:" ? {} : undefined,
			};
		} catch (err) {
			console.error("[Redis] Invalid REDIS_URL format:", err.message);
		}
	}

	return {
		host: process.env.REDIS_HOST || "127.0.0.1",
		port: parseInt(process.env.REDIS_PORT, 10) || 6379,
		password: process.env.REDIS_PASSWORD || undefined,
		username: process.env.REDIS_USERNAME || undefined,
		tls: process.env.REDIS_TLS === "true" ? {} : undefined,
	};
}
export const bullMqConnection = {
	...getRedisConfig(),
	maxRetriesPerRequest: null,
	enableReadyCheck: false,
	retryStrategy(times) {
		return Math.min(300 * (2 ** Math.min(times, 5)), 10000);
	},
};

export function getRedisClient() {
	if (clientInstance) {
		return clientInstance;
	}

	const rawConfig = getRedisConfig();
	const clientOptions = {
		retryStrategy(times) {
			if (times > 2) {
				return null;
			}
			return 300;
		},
		reconnectOnError(err) {
			const targetError = "READONLY";
			if (err.message.includes(targetError)) {
				return true;
			}
			return false;
		},
		connectTimeout: 5000,
		lazyConnect: true,
		maxRetriesPerRequest: 3,
	};

	if (typeof rawConfig === "string") {
		clientInstance = new Redis(rawConfig, clientOptions);
	} else {
		clientInstance = new Redis({
			...rawConfig,
			...clientOptions,
		});
	}

	clientInstance.on("connect", () => {
		isAvailable = true;
		console.log("[Redis] Client connected successfully.");
	});

	clientInstance.on("ready", () => {
		isAvailable = true;
		console.log("[Redis] Client ready for operations.");
	});

	clientInstance.on("error", (err) => {
		isAvailable = false;
		console.warn(
			`[Redis] Connection issue (${err.code || err.message}). Operating in fail-open fallback mode.`,
		);
	});

	clientInstance.on("close", () => {
		isAvailable = false;
	});

	const client = clientInstance;
	client.on("end", () => {
		isAvailable = false;
		if (clientInstance !== client || reconnectTimer) return;
		reconnectTimer = setTimeout(() => {
			reconnectTimer = null;
			if (clientInstance === client && client.status === "end") client.connect().catch(() => {});
		}, RECONNECT_AFTER_MS);
		// Waiting to reconnect must never keep a finished process alive.
		reconnectTimer.unref();
	});

	clientInstance.connect().catch(() => {
		isAvailable = false;
		console.warn(
			"[Redis] Initial connection unavailable. Cache layer operating in fail-open mode.",
		);
	});

	return clientInstance;
}

export function isRedisAvailable() {
	return (
		isAvailable && clientInstance !== null && clientInstance.status === "ready"
	);
}

export async function closeRedisClient() {
	const client = clientInstance;
	clearTimeout(reconnectTimer);
	reconnectTimer = null;
	if (client) {
		clientInstance = null;
		isAvailable = false;
		try {
			if (client.status === "ready") await client.quit();
			else client.disconnect();
			console.log("[Redis] Client closed gracefully.");
		} catch (err) {
			console.error("[Redis] Error during client shutdown:", err.message);
		}
	}
}

export const redisClient = getRedisClient();
export default redisClient;
