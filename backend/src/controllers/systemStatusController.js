import Notification from "../models/Notification.js";
import NotificationLog from "../models/NotificationLog.js";
import Session from "../models/Session.js";
import User from "../models/User.js";
import { isRedisAvailable } from "../config/redis.js";
import { notificationScheduler } from "../jobs/notificationScheduler.js";
import { requestMetrics } from "../middlewares/requestMetrics.js";
import { reminderQueue } from "../queues/reminderQueue.js";
import { emailService } from "../services/emailService.js";
import { jobMonitor } from "../services/jobMonitor.js";

const DAY = 864e5;
/** One part that cannot be read must not hide the rest, which is when this page is needed most. */
const read = (work) => Promise.race([Promise.resolve().then(work), new Promise((_, reject) => setTimeout(reject, 5000, new Error("too slow")).unref())]).catch(() => null);

export async function getSystemStatus(req, res) {
	const lastDay = { channel: "email", createdAt: { $gt: new Date(Date.now() - DAY) } };
	const [sent, failed, queue, students, unconfirmed, sessions, notifications, logs] = await Promise.all([
		read(() => NotificationLog.countDocuments({ ...lastDay, status: "SUCCESS" })),
		read(() => NotificationLog.countDocuments({ ...lastDay, status: "FAILED" })),
		read(() => isRedisAvailable() ? reminderQueue.getJobCounts("waiting", "active", "delayed", "failed") : null),
		read(() => User.estimatedDocumentCount()), read(() => User.countDocuments({ emailVerified: false })),
		read(() => Session.estimatedDocumentCount()), read(() => Notification.estimatedDocumentCount()), read(() => NotificationLog.estimatedDocumentCount()),
	]);
	res.set("Cache-Control", "no-store");
	res.json({ success: true, data: {
		checkedAt: new Date(),
		server: { upSeconds: Math.round(process.uptime()), revision: process.env.RENDER_GIT_COMMIT || null, memoryMb: Math.round(process.memoryUsage().rss / 1048576) },
		requests: requestMetrics.status(),
		alerts: { ...notificationScheduler.getStatus(), jobs: jobMonitor.details() },
		email: { ...emailService.status(), sentLastDay: sent, failedLastDay: failed },
		queue,
		stored: { accounts: students, unconfirmed, sessions, notifications, logs },
	} });
}
