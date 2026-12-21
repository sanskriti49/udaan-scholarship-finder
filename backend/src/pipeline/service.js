import crypto from "crypto";
import { Pipeline } from "./pipeline.js";
import { MongoStore } from "./store/mongoStore.js";
import { enabledSources, getSource } from "./sources.js";
import { SafeFetcher, createRecordedTransport } from "./core/http.js";
import { loadRecordings } from "./recordings.js";
import { rootLogger } from "./core/logger.js";

/**
 * Production wiring: Mongo store, notification hook and cache invalidation.
 * Imports of notification/cache modules are lazy so tests and CLI dry runs do
 * not open Redis/BullMQ connections.
 */

const DEADLINE_CHANGES = new Set([
	"DEADLINE_EXTENSION",
	"DEADLINE_SHORTENED",
	"CYCLE_DATES_CHANGED",
	"STATUS_OPENED",
]);

async function notifyDeadlineChange({ record, changeType, summary, deltas }) {
	const isDeadlineField = deltas?.some((d) => d.field === "closesAt");
	const isStatusOpened = changeType === "STATUS_OPENED" || changeType === "CYCLE_REOPENED";
	if (!DEADLINE_CHANGES.has(changeType) || (!isDeadlineField && !isStatusOpened)) return;

	const closesDelta = deltas?.find((d) => d.field === "closesAt");
	const oldClosesAt = closesDelta?.oldValue || null;
	const newClosesAt = closesDelta?.newValue || record.currentCycle?.closesAt || record.deadline;

	try {
		// Event-driven BullMQ fan-out
		const { scheduleDeadlineChangeAlert } = await import("../queues/reminderQueue.js");
		const job = await scheduleDeadlineChangeAlert({
			scholarshipId: record.id || record._id,
			scholarshipTitle: record.title,
			changeType,
			summary,
			oldClosesAt,
			newClosesAt,
		});

		// Fail-open fallback: if Redis/BullMQ is offline, notify via service directly
		if (!job) {
			const { notificationService } = await import("../services/notificationService.js");
			await notificationService.onScholarshipIngested({ ...record, _id: record.id || record._id }, false, {
				hasChanges: true,
				changeType,
				summary: `Official application deadline changed. ${summary}`,
				deltas,
			});
		}
	} catch (err) {
		rootLogger.warn("deadline change notification dispatch failed", { error: err.message });
	}
}

export async function notifyDataChange(event) {
	if (event.changeType === "ELIGIBILITY_RULES_CHANGED") {
		const { relayEligibilityAlerts } = await import("../services/eligibilityAlertRelay.js");
		await relayEligibilityAlerts();
		return;
	}
	return notifyDeadlineChange(event);
}

export function createPipeline({ replay = false, notify = !replay, store = new MongoStore(), onReviewEvents = null } = {}) {
	let fetcherFactory;
	if (replay) {
		const { records } = loadRecordings();
		const transport = createRecordedTransport(records);
		fetcherFactory = (source) =>
			new SafeFetcher({ allowedDomains: source.allowedDomains, transport, minIntervalMs: 0 });
	}
	const reviewHandler = onReviewEvents || (notify ? async ({ batchId, events }) => {
		const { recordAdminReviewEvents } = await import("../services/adminReviewNotificationService.js");
		await recordAdminReviewEvents({ batchId, events, reason: "ingestion" });
	} : null);
	return new Pipeline({
		store,
		...(fetcherFactory ? { fetcherFactory } : {}),
		onDataChange: notify ? notifyDataChange : null,
		onReviewEvents: reviewHandler,
	});
}

export async function runPipeline({ sourceId, replay = false, notify = !replay, batchId = null, deferDigest = false } = {}) {
	const effectiveBatchId = batchId || crypto.randomUUID();
	const pipeline = createPipeline({ replay, notify });
	const sources = sourceId ? [getSource(sourceId)].filter(Boolean) : enabledSources();
	if (sourceId && sources.length === 0) throw new Error(`Unknown source '${sourceId}'`);
	const reports = await pipeline.runAll(sources, { batchId: effectiveBatchId });
	await pipeline.refreshStatuses();
	if (notify && !deferDigest) {
		try {
			const { dispatchAdminDigest } = await import("../services/adminReviewNotificationService.js");
			await dispatchAdminDigest({ batchId: effectiveBatchId });
		} catch (error) {
			rootLogger.warn("admin review digest dispatch failed", { error: error.message });
		}
	}
	try {
		const { clearScholarshipCache } = await import("../middlewares/cacheMiddleware.js");
		await clearScholarshipCache();
	} catch (error) {
		rootLogger.warn("cache invalidation failed", { error: error.message });
	}
	return reports;
}

export async function refreshStatuses() {
	const result = await createPipeline({ notify: false }).refreshStatuses();
	try {
		const { clearScholarshipCache } = await import("../middlewares/cacheMiddleware.js");
		await clearScholarshipCache();
	} catch (error) {
		rootLogger.warn("cache invalidation failed after refreshStatuses", { error: error.message });
	}
	return result;
}
