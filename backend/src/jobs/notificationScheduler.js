import { notificationService } from "../services/notificationService.js";
import { withDistributedLock } from "../utils/distributedLock.js";
import { relayEligibilityAlerts } from "../services/eligibilityAlertRelay.js";

export class NotificationScheduler {
	constructor(options = {}) {
		this.intervalMs =
			options.intervalMs ||
			parseInt(process.env.NOTIFICATION_SCHEDULER_INTERVAL_MS, 10) ||
			30 * 60 * 1000;
		this.timer = null;
		this.active = false;
		this.lastDeadlineScan = null;
		this.lastWeeklyDigestRun = null;
		this.executionCount = 0;
	}

	start() {
		if (this.active) {
			console.log("[NotificationScheduler] Scheduler is already active.");
			return;
		}

		this.active = true;
		console.log(
			`[NotificationScheduler] Periodic notification scheduler started (Interval: ${
				this.intervalMs / 1000 / 60
			} minutes).`,
		);

		setTimeout(async () => {
			if (this.active) {
				await this.executeJobs("STARTUP_SCAN");
			}
		}, 10000);

		this.timer = setInterval(async () => {
			await this.executeJobs("PERIODIC_INTERVAL");
		}, this.intervalMs);
	}

	stop() {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		this.active = false;
		console.log("[NotificationScheduler] Periodic notification scheduler stopped.");
	}

	async executeJobs(triggerReason = "SCHEDULED") {
		this.executionCount++;
		console.log(`[NotificationScheduler] Executing scheduled jobs (${triggerReason})...`);
		try {
			await withDistributedLock("lock:notification:eligibility_relay", 300, () => relayEligibilityAlerts());
		} catch (error) {
			console.error("[NotificationScheduler] Eligibility relay error:", error.message);
		}

		try {
			await withDistributedLock("lock:notification:deadline_scan", 600, async () => {
				const deadlineResult = await notificationService.runDeadlineCheck();
				this.lastDeadlineScan = {
					timestamp: new Date(),
					result: deadlineResult,
				};
				return deadlineResult;
			});
		} catch (err) {
			console.error("[NotificationScheduler] Deadline check error:", err.message);
		}

		try {
			await withDistributedLock("lock:notification:new_matches", 600, () => notificationService.runNewMatchCheck());
		} catch (err) {
			console.error("[NotificationScheduler] New match check error:", err.message);
		}

		try {
			await withDistributedLock("lock:notification:weekly_digest", 1200, async () => {
				const digestResult = await notificationService.runWeeklyDigest();
				this.lastWeeklyDigestRun = {
					timestamp: new Date(),
					result: digestResult,
				};
				return digestResult;
			});
		} catch (err) {
			console.error("[NotificationScheduler] Weekly digest error:", err.message);
		}

		try {
			await withDistributedLock("lock:notification:email_retry", 600, () => notificationService.retryFailedEmails());
		} catch (err) {
			console.error("[NotificationScheduler] Email retry error:", err.message);
		}
	}

	async triggerJobManually(jobName = "all") {
		console.log(`[NotificationScheduler] Manual trigger requested for: '${jobName}'`);
		if (jobName === "eligibility" || jobName === "all") await relayEligibilityAlerts();
		if (jobName === "deadline" || jobName === "all") {
			await notificationService.runDeadlineCheck();
		}
		if (jobName === "matches" || jobName === "all") await notificationService.runNewMatchCheck();
		if (jobName === "digest" || jobName === "all") {
			await notificationService.runWeeklyDigest(true);
		}
	}

	getStatus() {
		return {
			active: this.active,
			intervalMinutes: this.intervalMs / 1000 / 60,
			executionCount: this.executionCount,
			lastDeadlineScan: this.lastDeadlineScan,
			lastWeeklyDigestRun: this.lastWeeklyDigestRun,
		};
	}
}

export const notificationScheduler = new NotificationScheduler();
export default notificationScheduler;
