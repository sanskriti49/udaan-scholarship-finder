import mongoose from "mongoose";

const digestEventSchema = new mongoose.Schema(
	{
		dedupeKey: { type: String, required: true },
		issueId: { type: String, default: null },
		issueKey: { type: String, required: true },
		sourceId: { type: String, default: null },
		sourceName: { type: String, default: null },
		schemeKey: { type: String, default: null },
		scholarshipTitle: { type: String, default: null },
		code: { type: String, required: true },
		severity: { type: String, enum: ["blocking", "warning"], required: true },
		eventType: { type: String, enum: ["created", "reopened", "proposal_changed"], required: true },
		message: { type: String, default: "" },
		fingerprint: { type: String, required: true },
		seenAt: { type: Date, default: Date.now },
	},
	{ _id: false },
);

/**
 * Persistent outbox for batched admin ingestion-review email digests.
 * Keyed by unique `batchId` so multi-source scheduled runs emit one digest
 * and concurrent workers cannot double-dispatch the same batch.
 */
const adminReviewDigestSchema = new mongoose.Schema(
	{
		batchId: { type: String, required: true, unique: true },
		reason: { type: String, default: "ingestion" },
		status: {
			type: String,
			enum: ["pending", "sending", "sent", "failed", "skipped_no_smtp", "skipped_no_recipients"],
			default: "pending",
			index: true,
		},
		events: { type: [digestEventSchema], default: [] },
		sourceIds: { type: [String], default: [] },
		recipients: { type: [String], default: [] },
		attempts: { type: Number, default: 0 },
		maxAttempts: { type: Number, default: 5 },
		lastError: { type: String, default: null },
		nextRetryAt: { type: Date, default: null, index: true },
		claimId: { type: String, default: null },
		claimExpiresAt: { type: Date, default: null },
		sentAt: { type: Date, default: null },
		suppressed: { type: Boolean, default: false },
	},
	{ timestamps: true },
);

adminReviewDigestSchema.index({ status: 1, nextRetryAt: 1, claimExpiresAt: 1 });

export default mongoose.models.AdminReviewDigest || mongoose.model("AdminReviewDigest", adminReviewDigestSchema);
