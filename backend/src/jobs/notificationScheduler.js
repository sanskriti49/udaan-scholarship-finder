import { notificationService } from "../services/notificationService.js";
import { withDistributedLock } from "../utils/distributedLock.js";
import { relayEligibilityAlerts } from "../services/eligibilityAlertRelay.js";
import { jobMonitor } from "../services/jobMonitor.js";

/** Every alert job, in the order it runs. `lock` seconds are renewed while a job is still working. */
const JOBS = [
	{ name: "eligibility", key: "eligibility_relay", lock: 300, run: () => relayEligibilityAlerts() },
	{ name: "openings", key: "opening_scan", lock: 600, run: () => notificationService.runOpeningCheck() },
	{ name: "deadline", key: "deadline_scan", lock: 600, run: () => notificationService.runDeadlineCheck() },
	{ name: "matches", key: "new_matches", lock: 600, run: () => notificationService.runNewMatchCheck() },
	{ name: "digest", key: "weekly_digest", lock: 1200, run: (force) => notificationService.runWeeklyDigest(force) },
	{ name: "email_retry", key: "email_retry", lock: 600, run: () => notificationService.retryFailedEmails() },
];

export class NotificationScheduler {
	constructor(options = {}) {
		this.intervalMs =
			options.intervalMs ||
			parseInt(process.env.NOTIFICATION_SCHEDULER_INTERVAL_MS, 10) ||
			30 * 60 * 1000;
		this.monitor = options.monitor || jobMonitor;
		this.jobs = options.jobs || JOBS;
		this.timer = null;
		this.active = false;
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
		}, 10000).unref();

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
		for (const job of this.jobs) {
			// One job that fails does not stop the ones after it.
			try { await withDistributedLock(`lock:notification:${job.key}`, job.lock, () => this.monitor.track(job.name, () => job.run(false))); }
			catch (error) { console.error(`[NotificationScheduler] ${job.name} job failed:`, error.message); }
		}
	}

	async triggerJobManually(jobName = "all") {
		console.log(`[NotificationScheduler] Manual trigger requested for: '${jobName}'`);
		for (const job of this.jobs) {
			if (jobName !== job.name && jobName !== "all") continue;
			await withDistributedLock(`lock:notification:${job.key}`, job.lock, () => this.monitor.track(job.name, () => job.run(true)));
		}
	}

	/** For the public health check. */
	getStatus() {
		return { active: this.active, everyMinutes: this.intervalMs / 60000, ...this.monitor.summary(this.jobs.map((job) => job.name)) };
	}
}

export const notificationScheduler = new NotificationScheduler();
export default notificationScheduler;
