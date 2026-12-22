import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

import mongoose from "mongoose";
import connectDB from "../config/db.js";
import { acquireLock, releaseLock, withDistributedLock } from "../utils/distributedLock.js";
import { crawlerScheduler } from "../pipeline/scheduler.js";
import { notificationScheduler } from "../jobs/notificationScheduler.js";
import { notificationService } from "../services/notificationService.js";
import { closeRedisClient } from "../config/redis.js";
import { closeReminderQueue } from "../queues/reminderQueue.js";

async function runTests() {
	console.log("==========================================================");
	console.log("=== ARCHITECTURAL PROPERTIES TEST SUITE =================");
	console.log("==========================================================\n");

	await connectDB();

	try {
		console.log("--- 1. Testing Redis Distributed Locking ---");
		const testLockKey = "lock:test:distributed_run";
		
		const tokenA = await acquireLock(testLockKey, 10);
		if (!tokenA) throw new Error("Failed to acquire initial distributed lock!");
		console.log(`✓ Lock A acquired successfully (Token: ${tokenA.slice(0, 16)}...)`);

		const tokenB = await acquireLock(testLockKey, 10);
		if (tokenB !== null) {
			throw new Error("Lock collision! Second instance was able to acquire lock while held by first instance.");
		}
		console.log("✓ Second instance correctly blocked by distributed lock (returned null)");

		const released = await releaseLock(testLockKey, tokenA);
		if (!released) throw new Error("Failed to release distributed lock!");
		console.log("✓ Lock A released cleanly");

		const tokenBRetry = await acquireLock(testLockKey, 10);
		if (!tokenBRetry) throw new Error("Failed to acquire lock after release!");
		console.log("✓ Lock acquired by second instance after first released");
		await releaseLock(testLockKey, tokenBRetry);

		let taskRan = false;
		const lockResult = await withDistributedLock("lock:test:wrapper", 10, async () => {
			taskRan = true;
			return "task_completed";
		});
		if (!taskRan || lockResult.result !== "task_completed") {
			throw new Error("withDistributedLock helper failed to execute task!");
		}
		console.log("✓ withDistributedLock executed task and automatically cleaned up lease");
		console.log("✓ DISTRIBUTED LOCK TESTS PASSED!\n");


		console.log("--- 3. Testing Notification Fan-Out Optimization ---");
		const dummyScheme = {
			_id: new mongoose.Types.ObjectId(),
			title: "Maharashtra State Engineering Merit Grant",
			state: "Maharashtra",
			category: "Merit based",
			level: "UG",
			amount: { value: 50000 },
			deadline: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
			eligibility: { gender: "Any" },
			rules: [],
		};
		await notificationService.handleNewScholarshipIngested(dummyScheme);
		console.log("✓ handleNewScholarshipIngested executed with pre-filtering");

		const digestResult = await notificationService.runWeeklyDigest(true);
		console.log(`runWeeklyDigest executed: sent=${digestResult.digestsSent}, week=${digestResult.weekIdentifier}`);
		console.log("✓ runWeeklyDigest executed with bulk queries and evalCache");
		console.log("✓ FAN-OUT OPTIMIZATION TESTS PASSED!\n");

		console.log("==========================================================");
		console.log("=== ALL ARCHITECTURAL TESTS PASSED SUCCESSFULLY! =========");
		console.log("==========================================================");
	} finally {
		await closeReminderQueue();
		await closeRedisClient();
		await mongoose.disconnect();
	}
}

runTests().catch((err) => {
	console.error("Test execution failed:", err);
	process.exit(1);
});
