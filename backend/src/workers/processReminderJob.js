import { indianDate, timeLeft, within48Hours } from "../utils/deadlineWording.js";
import { scholarshipPath } from "../utils/scholarshipPath.js";

export async function processReminderJob(job, { Scholarship, Bookmark, notificationService, NotificationLog, clock = () => new Date() }) {
	const {
		userId,
		email,
		scholarshipId,
		scholarshipName,
		deadlineDate,
		reminderWindow,
	} = job.data;

	if (!["7_days", "48_hours"].includes(reminderWindow)) return { status: "SKIPPED", reason: "Invalid reminder window" };

	console.log(
		`[ReminderWorker] Processing reminder job ${job.id} for user ${userId} on '${scholarshipName}' (${reminderWindow}).`,
	);

	const scholarship = await Scholarship.findById(scholarshipId).lean();
	if (!scholarship) {
		console.warn(
			`[ReminderWorker] Scholarship ${scholarshipId} no longer exists. Skipping job ${job.id}.`,
		);
		return { status: "SKIPPED", reason: "Scholarship not found" };
	}

	if (scholarship.publication?.state !== "published" || !scholarship.deadline) {
		return { status: "SKIPPED", reason: "Scholarship is not published with an official deadline" };
	}

	const now = clock();
	const cutoff = new Date(scholarship.deadline).getTime();
	if (!Number.isFinite(cutoff)) return { status: "SKIPPED", reason: "Invalid current deadline" };
	if (cutoff <= now.getTime()) {
		console.warn(
			`[ReminderWorker] Scholarship '${scholarship.title}' has expired. Suppressing reminder.`,
		);
		return { status: "SKIPPED", reason: "Deadline expired" };
	}

	if (deadlineDate != null && new Date(deadlineDate).getTime() !== cutoff) {
		return { status: "SKIPPED", reason: "Scheduled deadline changed" };
	}
	const windowMs = (reminderWindow === "7_days" ? 7 * 24 : 48) * 60 * 60 * 1000;
	if (cutoff - now.getTime() > windowMs) return { status: "SKIPPED", reason: "Reminder window has not started" };

	const isStillBookmarked = await Bookmark.exists({
		user: userId,
		scholarship: scholarshipId,
	});
	if (!isStillBookmarked) {
		console.log(
			`[ReminderWorker] User ${userId} has unbookmarked scholarship ${scholarshipId}. Skipping reminder.`,
		);
		return { status: "SKIPPED", reason: "Scholarship no longer bookmarked" };
	}

	const prefs = await notificationService.getPreferences(userId);
	if (!prefs.deadlineAlerts) {
		console.log(
			`[ReminderWorker] User ${userId} has deadlineAlerts disabled. Skipping.`,
		);
		return { status: "SKIPPED", reason: "User preference disabled" };
	}

	if (reminderWindow === "7_days" && !prefs.deadline7Days) {
		return { status: "SKIPPED", reason: "7-day alerts disabled by user" };
	}
	if (reminderWindow === "48_hours" && !prefs.deadline48Hours) {
		return { status: "SKIPPED", reason: "48-hour alerts disabled by user" };
	}
	// Saving a scheme two days before it closes queues both reminders at once. One is enough.
	if (reminderWindow === "7_days" && prefs.deadline48Hours && within48Hours(cutoff, now)) {
		return { status: "SKIPPED", reason: "Covered by the 48-hour reminder" };
	}

	const alertType =
		reminderWindow === "48_hours" ? "DEADLINE_48_HOURS" : "DEADLINE_7_DAYS";
	const isUrgent = reminderWindow === "48_hours";
	const deadlineIsoDate = new Date(scholarship.deadline)
		.toISOString()
		.slice(0, 10);
	const dedupKey = `${alertType.toLowerCase()}:${userId}:${scholarshipId}:${deadlineIsoDate}`;

	const notification = await notificationService.createNotification(userId, {
		type: alertType,
		title: `${timeLeft(cutoff, now)}: ${scholarship.title}`,
		message: `The last date to apply is ${indianDate(cutoff)}. You apply on the official website.`,
		priority: isUrgent ? "urgent" : "high",
		scholarship: scholarship._id,
		scholarshipTitle: scholarship.title,
		deadline: scholarship.deadline,
		amount: scholarship.amount?.value,
		amountPeriod: scholarship.amount?.period,
		evidence: {
			eligibilityReason:
				"Scheduled deadline countdown for your saved or matched opportunity",
			state: scholarship.state,
			category: scholarship.category,
		},
		link: scholarshipPath(scholarship),
		dedupKey,
	});

	if (!notification) {
		console.log(
			`[ReminderWorker] Reminder already delivered for user ${userId} on ${scholarship.title} (${dedupKey}). Skipping cleanly.`,
		);
		return { status: "SKIPPED", reason: "Notification suppressed or already recorded" };
	}

	const emailSent = notification.deliveryChannels?.email?.status === "sent";

	await NotificationLog.create({
		notification: notification._id,
		user: userId,
		jobName: "BULLMQ_REMINDER_WORKER",
		channel: "job",
		status: "SUCCESS",
		recipient: email,
		subject: `Deadline reminder (${reminderWindow}): ${scholarship.title}`,
		metadata: {
			jobId: job.id,
			attemptsMade: job.attemptsMade,
			emailDispatched: emailSent,
		},
	});

	return {
		status: "COMPLETED",
		jobId: job.id,
		notificationId: notification._id,
		emailSent,
	};
}
