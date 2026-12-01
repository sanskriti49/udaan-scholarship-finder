//import dotenv from "dotenv";
import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import mongoose from "mongoose";
import connectDB, { databaseConnection, databaseGate } from "./src/config/db.js";
import { registerHealthRoutes } from './src/config/health.js';
import authRoutes from "./src/routes/authRoutes.js";
import scholarshipRoutes from "./src/routes/scholarshipRoutes.js";
import notificationRoutes from "./src/routes/notificationRoutes.js";
import verifyRoutes from "./src/routes/verifyRoutes.js";
import profileRoutes from "./src/routes/profileRoutes.js";
import bookmarkRoutes from "./src/routes/bookmarkRoutes.js";
import { apiLimiter } from "./src/middlewares/rateLimiterMiddleware.js";
import { protectScholarshipAlias } from "./src/middlewares/scholarshipAliasProtection.js";
import { crawlerScheduler } from "./src/pipeline/scheduler.js";
import { notificationScheduler } from "./src/jobs/notificationScheduler.js";
import {
	startReminderWorker,
	closeReminderWorker,
} from "./src/workers/reminderWorker.js";
import { closeReminderQueue } from "./src/queues/reminderQueue.js";
import { bullMqConnection, closeRedisClient, isRedisAvailable } from "./src/config/redis.js";
import { bootstrapDatabase } from "./src/utils/bootstrapDatabase.js";

import { browserHealth, checkBrowserHealth } from "./src/pipeline/core/browserHealth.js";
import { enabledSources } from "./src/pipeline/sources.js";
import SourceState from "./src/models/SourceState.js";
import Scholarship from "./src/models/Scholarship.js";
import { createNavigatorRouter } from "./src/agents/navigator/http.js";
import { initializeNavigator } from "./src/agents/navigator/runtime.js";
import { createNavigatorReadiness } from './src/agents/navigator/readiness.js';

const app = express();
checkBrowserHealth().catch(() => {});

// Parse and normalize allowed CORS origins
const configuredFrontends = (process.env.FRONTEND_URL || "")
	.split(",")
	.map((u) => u.trim().replace(/\/+$/, ""))
	.filter(Boolean);

const defaultAllowed = [
	"http://localhost:5173",
	"http://127.0.0.1:5173",
	"http://localhost:3000",
	"https://udaan-scholarships.vercel.app",
];

const allowedOrigins = Array.from(new Set([...configuredFrontends, ...defaultAllowed]));

const corsOptions = {
	origin: (origin, callback) => {
		// Allow requests with no origin (curl, mobile, server-to-server)
		if (!origin) {
			return callback(null, true);
		}

		const cleanOrigin = origin.replace(/\/+$/, "");

		// Check explicit whitelist
		if (allowedOrigins.includes(cleanOrigin)) {
			return callback(null, true);
		}

		// Allow all Vercel production and preview deployments
		if (/^https:\/\/.*\.vercel\.app$/.test(cleanOrigin)) {
			return callback(null, true);
		}

		// Allow Render services
		if (/^https:\/\/.*\.onrender\.com$/.test(cleanOrigin)) {
			return callback(null, true);
		}

		return callback(null, false);
	},
	credentials: true,
	methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
	allowedHeaders: [
		"Origin",
		"X-Requested-With",
		"Content-Type",
		"Accept",
		"Authorization",
		"X-Cache",
	],
	exposedHeaders: ["X-Cache", "Retry-After"],
};

// Security HTTP headers
app.use(
	helmet({
		crossOriginResourcePolicy: { policy: "cross-origin" },
	}),
);

// HTTP request logging
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));

app.use(cors(corsOptions));
const jsonParser = express.json();
app.use((req, res, next) => req.path.startsWith("/api/navigator") ? next() : jsonParser(req, res, next));

// Global API Rate Limiting
// Readiness probes bypass Redis-backed throttling and never start/retry work.
registerHealthRoutes(app, getHealthStatus);
app.use("/api", apiLimiter);
// Legacy scholarship aliases must share the same per-client API budget.
protectScholarshipAlias(app);

const navigatorReadiness = createNavigatorReadiness();
const startupController = new AbortController();
navigatorReadiness.initialize(async () => {
	await connectDB({ signal: startupController.signal });
	if (startupController.signal.aborted) return null;
	await bootstrapDatabase();
	startBackgroundJobs();
	return initializeNavigator({ connection: mongoose.connection, queueConnection: bullMqConnection });
}).then(() => {
	if (navigatorReadiness.status().state === 'failed') console.error("[Server] Database or research initialization is unavailable. Health endpoints remain available; check configuration and connectivity.");
});
app.use('/api', databaseGate());

// Canonical API Endpoints
app.use("/api/auth", authRoutes);
app.use("/api/scholarships", scholarshipRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/verify", verifyRoutes);
app.use("/api/user/profile", profileRoutes);
app.use("/api/bookmarks", bookmarkRoutes);
app.use("/api/navigator", createNavigatorRouter({ getRuntime: navigatorReadiness.getRuntime, getReadiness: navigatorReadiness.status }));

// Fallback Aliases (protects against clients calling without /api prefix)
app.use(['/auth', '/scholarships', '/notifications', '/verify', '/user/profile', '/bookmarks'], databaseGate());
app.use("/auth", authRoutes);
app.use("/scholarships", scholarshipRoutes);
app.use("/notifications", notificationRoutes);
app.use("/verify", verifyRoutes);
app.use("/user/profile", profileRoutes);
app.use("/bookmarks", bookmarkRoutes);

// Health and Readiness Check Endpoint
function getHealthStatus() {
	const mongoState = mongoose.connection.readyState;
	const mongoStatusMap = {
		0: "disconnected",
		1: "connected",
		2: "connecting",
		3: "disconnecting",
	};

	const isDbHealthy = mongoState === 1 && databaseConnection.status().state === 'ready';
	const isCacheHealthy = isRedisAvailable();

	return {
		status: isDbHealthy ? "healthy" : "degraded",
		revision: process.env.RENDER_GIT_COMMIT || null,
		ingestion: { sourceCount: enabledSources().length, browser: browserHealth },
		timestamp: new Date().toISOString(),
		uptime: Math.round(process.uptime()),
		environment: process.env.NODE_ENV || "development",
		services: {
			database: {
				status: mongoStatusMap[mongoState] || "unknown",
				healthy: isDbHealthy,
				startup: databaseConnection.status().state,
				attempt: databaseConnection.status().attempt,
				lastFailure: databaseConnection.status().lastFailure,
				nextRetryAt: databaseConnection.status().nextRetryAt,
			},
			redis: {
				status: isCacheHealthy ? "connected" : "fallback_mode",
				healthy: isCacheHealthy,
			},
			crawlerScheduler: {
				active: crawlerScheduler.active,
			},
			notificationScheduler: {
				active: notificationScheduler.active,
			},
		},
	};
}

// Public source availability, without admin controls or private user records.
app.get("/api/health/ingestion", async (req, res) => {
	try {
		const [states, counts] = await Promise.all([
			SourceState.find({}).select("sourceId lastStatus lastAttemptAt lastSuccessAt lastError fallbackUsed").lean(),
			Scholarship.aggregate([{ $match: { "publication.state": "published", legacy: { $ne: true } } },
				{ $group: { _id: "$primarySourceId", count: { $sum: 1 } } }]),
		]);
		const safeErrors = new Set(["NETWORK", "TIMEOUT", "HTTP_STATUS", "DYNAMIC_FAILED", "DYNAMIC_UNAVAILABLE", "ROBOTS_DISALLOWED", "DOMAIN_NOT_ALLOWED", "THIN_CONTENT"]);
		res.json({ success: true, revision: process.env.RENDER_GIT_COMMIT || null, checkedAt: new Date().toISOString(),
			sources: enabledSources().map((source) => {
				const state = states.find((s) => s.sourceId === source.id);
				const error = state?.lastError;
				return { id: source.id, name: source.name, published: counts.find((c) => c._id === source.id)?.count || 0,
					lastStatus: state?.lastStatus || "not_attempted", lastAttemptAt: state?.lastAttemptAt || null,
					lastSuccessAt: state?.lastSuccessAt || null,
					fallbackUsed: Boolean(state?.fallbackUsed),
					coverage: state?.fallbackUsed ? "Government myScheme subset; primary portal unavailable" : (source.authorityTier === 2 && source.entries.every((e) => e.adapter === "myScheme") ? "Government myScheme catalogue" : "Administering portal"),
					error: error ? { code: error.code, ...(safeErrors.has(error.code) ? { message: String(error.message || "").split("\n")[0].slice(0,180) } : {}) } : null };
			}) });
	} catch {
		res.status(503).json({ success: false, message: "Source health is temporarily unavailable." });
	}
});

app.get("/", (req, res) => {
	res.send("Backend running...");
});

// 404 Handler for undefined API routes
app.use((req, res, next) => {
	res.status(404).json({
		success: false,
		message: `Route not found: ${req.method} ${req.originalUrl}`,
	});
});

// Centralized JSON Error Handler Middleware
app.use((err, req, res, next) => {
	console.error("[ServerError]", err);

	// Handle malformed JSON body from express.json()
	if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
		return res.status(400).json({
			success: false,
			message: "Malformed JSON payload in request body",
		});
	}

	// Handle MongoDB CastError
	if (err.name === "CastError") {
		return res.status(400).json({
			success: false,
			message: `Invalid format for field '${err.path}'`,
		});
	}

	const statusCode = err.statusCode || err.status || 500;
	return res.status(statusCode).json({
		success: false,
		message: err.message || "Internal server error",
		...(process.env.NODE_ENV === "development" && { stack: err.stack }),
	});
});
const PORT = process.env.PORT || 5000;

function startBackgroundJobs() {
	crawlerScheduler.start();
	if (process.env.ENABLE_NOTIFICATION_SCHEDULER !== "false") notificationScheduler.start();
	if (process.env.ENABLE_BULLMQ_WORKER !== "false") startReminderWorker();
}

const server = app.listen(PORT, () => {
	console.log(`HTTP listening on port ${PORT}; database readiness is reported by /api/health.`);
});

/**
 * Graceful Shutdown for Process Termination (SIGTERM / SIGINT)
 */
const gracefulShutdown = async (signal) => {
	startupController.abort();
	console.log(`\n[Server] Received ${signal}. Commencing graceful shutdown...`);

	crawlerScheduler.stop();
	notificationScheduler.stop();

	server.close(async () => {
		console.log("[Server] HTTP server closed.");
		try {
			await Promise.all([closeReminderWorker(), navigatorReadiness.getRuntime()?.close()]);
			await closeReminderQueue();
			await closeRedisClient();
			await mongoose.disconnect();
			console.log(
				"[Server] Database and queue connections closed. Exiting process.",
			);
			process.exit(0);
		} catch (err) {
			console.error("[Server] Error during teardown:", err.message);
			process.exit(1);
		}
	});

	// Force exit after 10s timeout if graceful shutdown hangs
	setTimeout(() => {
		console.error("[Server] Forced shutdown due to timeout.");
		process.exit(1);
	}, 10000).unref();
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
