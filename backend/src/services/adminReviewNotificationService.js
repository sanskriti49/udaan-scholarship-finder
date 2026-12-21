import crypto from "crypto";
import AdminReviewDigest from "../models/AdminReviewDigest.js";
import User from "../models/User.js";
import { ACTIONABLE_SEVERITIES, renderAdminDigestEmail } from "../pipeline/core/reviewNotifications.js";
import { rootLogger } from "../pipeline/core/logger.js";

const log = rootLogger.child({ component: "admin-review-notifications" });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
const DEFAULT_LEASE_MS = 2 * 60_000;

export async function resolveAdminRecipients({ UserModel = User, env = process.env } = {}) {
	const set = new Set();
	try {
		const admins = await UserModel.find({ role: "admin" }).select("email").lean();
		for (const admin of admins || []) {
			const email = String(admin?.email || "").trim().toLowerCase();
			if (EMAIL_RE.test(email)) set.add(email);
		}
	} catch (err) {
		log.warn("failed loading admin users for review digest", { error: err.message });
	}
	const fallback = String(env.ADMIN_REVIEW_EMAIL || "").split(",");
	for (const raw of fallback) {
		const email = raw.trim().toLowerCase();
		if (EMAIL_RE.test(email)) set.add(email);
	}
	return [...set];
}

export async function recordAdminReviewEvents({
	batchId,
	events = [],
	reason = "ingestion",
	suppressed = false,
	DigestModel = AdminReviewDigest,
} = {}) {
	if (!batchId || suppressed) return null;
	const actionable = events.filter(
		(e) => e && e.shouldNotify && ACTIONABLE_SEVERITIES.has(e.severity) && e.issueKey && e.fingerprint,
	);
	if (!actionable.length) return null;

	const existing = await DigestModel.findOne({ batchId }).lean();
	const seen = new Set((existing?.events || []).map((e) => e.dedupeKey));
	const newEvents = [];
	const sourceIds = new Set(existing?.sourceIds || []);

	for (const ev of actionable) {
		const dedupeKey = `${ev.issueKey}:${ev.fingerprint}`;
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);
		if (ev.sourceId) sourceIds.add(ev.sourceId);
		newEvents.push({
			dedupeKey,
			issueId: ev.issueId ? String(ev.issueId) : null,
			issueKey: ev.issueKey,
			sourceId: ev.sourceId || null,
			sourceName: ev.sourceName || ev.sourceId || null,
			schemeKey: ev.schemeKey || null,
			scholarshipTitle: ev.scholarshipTitle || null,
			code: ev.code,
			severity: ev.severity,
			eventType: ev.eventType || "created",
			message: ev.message || "",
			fingerprint: ev.fingerprint,
			seenAt: ev.seenAt ? new Date(ev.seenAt) : new Date(),
		});
	}

	if (!newEvents.length) return existing || null;

	const updated = await DigestModel.findOneAndUpdate(
		{ batchId },
		{
			$setOnInsert: {
				batchId,
				reason,
				status: "pending",
				attempts: 0,
				maxAttempts: 5,
				suppressed: false,
			},
			$push: { events: { $each: newEvents } },
			$addToSet: { sourceIds: { $each: [...sourceIds] } },
		},
		{ upsert: true, returnDocument: "after", lean: true },
	);
	return updated;
}

async function defaultMailer() {
	const { default: emailService } = await import("./emailService.js");
	return {
		isConfigured: Boolean(emailService.isConfigured && emailService.transporter),
		sendMail: (msg) => emailService.transporter.sendMail(msg),
	};
}

export async function dispatchAdminDigest({
	batchId,
	DigestModel = AdminReviewDigest,
	UserModel = User,
	sendMail = null,
	isSmtpConfigured = null,
	env = process.env,
	now = () => new Date(),
	leaseMs = DEFAULT_LEASE_MS,
} = {}) {
	if (!batchId) return { status: "skipped", reason: "missing_batch_id" };
	const at = now();
	const claimId = `digest:${crypto.randomUUID()}`;
	const claimExpiresAt = new Date(at.getTime() + leaseMs);

	// Atomic claim/lease so concurrent workers cannot dispatch the same digest simultaneously.
	const claimed = await DigestModel.findOneAndUpdate(
		{
			batchId,
			suppressed: { $ne: true },
			$or: [
				{ status: "pending" },
				{
					status: "failed",
					$expr: { $lt: ["$attempts", "$maxAttempts"] },
					$or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: at } }],
				},
				{ status: "sending", claimExpiresAt: { $lte: at } },
			],
		},
		{
			$set: { status: "sending", claimId, claimExpiresAt },
			$inc: { attempts: 1 },
		},
		{ returnDocument: "after", lean: true },
	);
	if (!claimed) {
		return { status: "skipped", reason: "already_claimed_or_sent" };
	}

	if (!claimed.events?.length) {
		await DigestModel.updateOne(
			{ batchId, claimId },
			{ $set: { status: "sent", sentAt: at, claimId: null, claimExpiresAt: null, lastError: null } },
		);
		return { status: "skipped", reason: "no_events" };
	}

	let mailerConfigured = isSmtpConfigured;
	let mailerSend = sendMail;
	if (mailerConfigured === null || mailerSend === null) {
		const loaded = await defaultMailer();
		if (mailerConfigured === null) mailerConfigured = loaded.isConfigured;
		if (mailerSend === null) mailerSend = loaded.sendMail;
	}

	if (!mailerConfigured) {
		await DigestModel.updateOne(
			{ batchId, claimId },
			{
				$set: {
					status: "skipped_no_smtp",
					claimId: null,
					claimExpiresAt: null,
					lastError: "SMTP is not configured.",
				},
			},
		);
		log.warn("admin review digest skipped because SMTP is not configured", { batchId, events: claimed.events.length });
		return { status: "skipped_no_smtp" };
	}

	const recipients = await resolveAdminRecipients({ UserModel, env });
	if (!recipients.length) {
		await DigestModel.updateOne(
			{ batchId, claimId },
			{
				$set: {
					status: "skipped_no_recipients",
					claimId: null,
					claimExpiresAt: null,
					lastError: "No admin recipients found.",
				},
			},
		);
		log.warn("admin review digest skipped because no admin recipients were found", { batchId });
		return { status: "skipped_no_recipients" };
	}

	const { subject, html, text } = renderAdminDigestEmail({
		digest: claimed,
		frontendUrl: env.FRONTEND_URL || "http://localhost:5173",
	});

	try {
		await mailerSend({
			from: env.SMTP_FROM || env.SMTP_USER || "no-reply@udaan.local",
			to: recipients.join(", "),
			subject,
			html,
			text,
		});
		await DigestModel.updateOne(
			{ batchId, claimId },
			{
				$set: {
					status: "sent",
					sentAt: now(),
					recipients,
					claimId: null,
					claimExpiresAt: null,
					nextRetryAt: null,
					lastError: null,
				},
			},
		);
		return { status: "sent", recipients, eventCount: claimed.events.length };
	} catch (err) {
		const delay = RETRY_DELAYS_MS[Math.min(Math.max((claimed.attempts || 1) - 1, 0), RETRY_DELAYS_MS.length - 1)];
		const nextRetryAt = new Date(now().getTime() + delay);
		await DigestModel.updateOne(
			{ batchId, claimId },
			{
				$set: {
					status: "failed",
					recipients,
					claimId: null,
					claimExpiresAt: null,
					nextRetryAt,
					lastError: String(err?.message || "SMTP send failed").slice(0, 500),
				},
			},
		);
		log.warn("admin review digest delivery failed; left retryable", { batchId, attempt: claimed.attempts, error: err?.message });
		return { status: "failed", error: err?.message || "SMTP send failed", nextRetryAt };
	}
}

export async function dispatchPendingAdminDigests({
	limit = 10,
	DigestModel = AdminReviewDigest,
	now = () => new Date(),
	...rest
} = {}) {
	const at = now();
	const due = await DigestModel.find({
		suppressed: { $ne: true },
		$or: [
			{ status: "pending" },
			{
				status: "failed",
				$expr: { $lt: ["$attempts", "$maxAttempts"] },
				$or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: at } }],
			},
			{ status: "sending", claimExpiresAt: { $lte: at } },
		],
	})
		.sort({ createdAt: 1 })
		.limit(limit)
		.select("batchId")
		.lean();

	const results = [];
	for (const item of due) {
		results.push({
			batchId: item.batchId,
			...(await dispatchAdminDigest({ batchId: item.batchId, DigestModel, now, ...rest })),
		});
	}
	return results;
}
