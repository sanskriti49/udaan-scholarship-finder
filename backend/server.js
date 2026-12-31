import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import mongoose from "mongoose";
import connectDB, { databaseConnection, databaseGate } from "./src/config/db.js";
import { registerHealthRoutes } from './src/config/health.js';
import authRoutes from "./src/routes/authRoutes.js";
import { getCatalogue } from "./src/catalogue/index.js";
import scholarshipRoutes from "./src/routes/scholarshipRoutes.js";
import notificationRoutes from "./src/routes/notificationRoutes.js";
import verifyRoutes from "./src/routes/verifyRoutes.js";
import profileRoutes from "./src/routes/profileRoutes.js";
import bookmarkRoutes from "./src/routes/bookmarkRoutes.js";
import adminRoutes from "./src/routes/adminRoutes.js";
import { isProduction } from "./src/config/environment.js";
import { requestMetrics } from "./src/middlewares/requestMetrics.js";
import { emailService } from "./src/services/emailService.js";
import { jobMonitor } from "./src/services/jobMonitor.js";
import { apiLimiter } from "./src/middlewares/rateLimiterMiddleware.js";
import { ALIASES, protectScholarshipAlias } from "./src/middlewares/scholarshipAliasProtection.js";
import { linkChecker } from "./src/links/index.js";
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
import { createDiscoveryRouter } from "./src/agents/discovery/http.js";
import { createNavigatorRouter } from "./src/agents/navigator/http.js";
import { initializeNavigator } from "./src/agents/navigator/runtime.js";
import { createNavigatorReadiness } from './src/agents/navigator/readiness.js';

const app = express();
checkBrowserHealth().catch(() => {});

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
		if (!origin) {
			return callback(null, true);
		}

		const cleanOrigin = origin.replace(/\/+$/, "");

		if (allowedOrigins.includes(cleanOrigin)) {
			return callback(null, true);
		}

		if (/^https:\/\/.*\.vercel\.app$/.test(cleanOrigin)) {
			return callback(null, true);
		}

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

app.use(
	helmet({
		crossOriginResourcePolicy: { policy: "cross-origin" },
	}),
);

app.use(morgan(isProduction() ? "combined" : "dev"));

app.use(cors(corsOptions));
const jsonParser = express.json();
app.use((req, res, next) => req.path.startsWith("/api/navigator") ? next() : jsonParser(req, res, next));

registerHealthRoutes(app, getHealthStatus);
// After the health check, which is asked for so often that it would hide everything else.
app.use(requestMetrics.middleware);
app.use("/api", apiLimiter);
protectScholarshipAlias(app);

const navigatorReadiness = createNavigatorReadiness();
const startupController = new AbortController();
navigatorReadiness.initialize(async () => {
	await connectDB({ signal: startupController.signal });
	if (startupController.signal.aborted) return null;
	// The scholarship list is what most visitors open first, so it is prepared before anything else.
	getCatalogue();
	await bootstrapDatabase();
	startBackgroundJobs();
	return initializeNavigator({ connection: mongoose.connection, queueConnection: bullMqConnection });
}).then(() => {
	if (navigatorReadiness.status().state === 'failed') console.error("[Server] Database or research initialization is unavailable. Health endpoints remain available; check configuration and connectivity.");
});
app.use('/api', databaseGate());

app.use("/api/auth", authRoutes);
app.use("/api/scholarships", scholarshipRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/verify", verifyRoutes);
app.use("/api/user/profile", profileRoutes);
app.use("/api/bookmarks", bookmarkRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/navigator/discovery", createDiscoveryRouter());
app.use("/api/navigator", createNavigatorRouter({ getRuntime: navigatorReadiness.getRuntime, getReadiness: navigatorReadiness.status }));

app.use(ALIASES, databaseGate());
app.use("/auth", authRoutes);
app.use("/scholarships", scholarshipRoutes);
app.use("/notifications", notificationRoutes);
app.use("/verify", verifyRoutes);
app.use("/user/profile", profileRoutes);
app.use("/bookmarks", bookmarkRoutes);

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
		environment: isProduction() ? "production" : process.env.NODE_ENV || "development",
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
			linkChecker: linkChecker.status(),
			notificationScheduler: notificationScheduler.getStatus(),
			email: emailService.status(),
		},
	};
}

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

app.use((req, res, next) => {
	res.status(404).json({
		success: false,
		message: `Route not found: ${req.method} ${req.originalUrl}`,
	});
});

app.use((err, req, res, next) => {
	console.error("[ServerError]", err);

	if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
		return res.status(400).json({
			success: false,
			message: "Malformed JSON payload in request body",
		});
	}

	if (err.name === "CastError") {
		return res.status(400).json({
			success: false,
			message: `Invalid format for field '${err.path}'`,
		});
	}

	const statusCode = err.statusCode || err.status || 500;
	return res.status(statusCode).json({
		success: false,
		// A server fault can carry database or file details. Only a client mistake is explained.
		message: statusCode < 500 ? err.message : "Something went wrong on our side. Please try again.",
		...(process.env.NODE_ENV === "development" && !isProduction() && { stack: err.stack }),
	});
});
const PORT = process.env.PORT || 5000;

function startBackgroundJobs() {
	crawlerScheduler.start();
	linkChecker.start();
	// Learns early whether the mail server can be reached, so nobody is promised an email that cannot be sent.
	if (!emailService.usesApi()) emailService.verifyConnection();
	jobMonitor.load().catch((error) => console.warn("[Jobs] Earlier runs could not be read:", error.message));
	if (process.env.ENABLE_NOTIFICATION_SCHEDULER !== "false") notificationScheduler.start();
	else console.warn("[NotificationScheduler] Off: ENABLE_NOTIFICATION_SCHEDULER is \"false\". No reminders, match alerts or digests will be sent.");
	if (process.env.ENABLE_BULLMQ_WORKER !== "false") startReminderWorker();
}

const server = app.listen(PORT, () => {
	console.log(`HTTP listening on port ${PORT}; database readiness is reported by /api/health.`);
});

const gracefulShutdown = async (signal) => {
	startupController.abort();
	console.log(`\n[Server] Received ${signal}. Commencing graceful shutdown...`);

	crawlerScheduler.stop();
	linkChecker.stop();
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
			process.exit();
		} catch (err) {
			console.error("[Server] Error during teardown:", err.message);
			process.exit(1);
		}
	});

	// A search that is still streaming would otherwise hold the server open until the forced exit.
	setTimeout(() => server.closeAllConnections(), 5000).unref();

	setTimeout(() => {
		console.error("[Server] Forced shutdown due to timeout.");
		process.exit(1);
	}, 10000).unref();
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));
// One forgotten promise should not end every student's request.
process.on("unhandledRejection", (reason) => {
	requestMetrics.crashed();
	console.error("[Server] A background task failed without being handled:", reason);
});
// After this the state cannot be trusted, so the server closes cleanly and Render starts a fresh one.
process.on("uncaughtException", (error) => {
	console.error("[Server] Unexpected error, restarting:", error);
	process.exitCode = 1;
	gracefulShutdown("uncaughtException");
});
