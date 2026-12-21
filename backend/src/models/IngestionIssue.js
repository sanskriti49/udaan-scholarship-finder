import mongoose from "mongoose";

const auditEntrySchema = new mongoose.Schema(
	{
		action: {
			type: String,
			enum: ["approved", "corrected", "rejected", "kept_under_review", "reopened", "auto_resolved"],
			required: true,
		},
		actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
		actorName: String,
		actorEmail: String,
		actorRole: String,
		reason: String,
		requestId: String,
		requestDigest: String,
		proposalHash: String,
		changesSummary: String,
		deltas: [mongoose.Schema.Types.Mixed],
		scholarshipVersionId: { type: mongoose.Schema.Types.ObjectId, ref: "ScholarshipVersion", default: null },
		eligibilityVersionId: { type: mongoose.Schema.Types.ObjectId, ref: "EligibilityRuleVersion", default: null },
		at: { type: Date, default: Date.now },
	},
	{ _id: false },
);

/** Review queue: validation problems, conflicts and suspicious data. */
const ingestionIssueSchema = new mongoose.Schema(
	{
		key: { type: String, unique: true, required: true },
		sourceId: { type: String, index: true },
		schemeKey: { type: String, default: null, index: true },
		issueScope: { type: String, enum: ["page", "scholarship"], default: "page" },
		blockingPath: {
			type: String,
			enum: [
				"page_extraction",
				"new_scholarship_blocked",
				"existing_rejected_before_merge",
				"merge_conflict",
				"warning_applied",
				"warning_retained",
				"disappeared",
				null,
			],
			default: null,
		},
		code: { type: String, required: true },
		severity: { type: String, enum: ["blocking", "warning", "info"], required: true },
		message: String,
		details: mongoose.Schema.Types.Mixed,
		proposal: mongoose.Schema.Types.Mixed,
		status: {
			type: String,
			enum: ["open", "resolved", "acknowledged", "approved", "rejected"],
			default: "open",
			index: true,
		},
		lastRejectedHash: { type: String, default: null },
		lastApprovedHash: { type: String, default: null },
		lastNotifiedFingerprint: { type: String, default: null },
		review: mongoose.Schema.Types.Mixed,
		reviewClaim: { type: mongoose.Schema.Types.Mixed, default: null },
		reviewFence: { type: Number, default: 0 },
		auditTrail: { type: [auditEntrySchema], default: [] },
		runId: String,
		firstSeenAt: Date,
		lastSeenAt: Date,
		resolvedAt: Date,
		occurrences: { type: Number, default: 1 },
	},
	{ timestamps: true },
);

ingestionIssueSchema.index({ sourceId: 1, schemeKey: 1, status: 1 });

export default mongoose.models.IngestionIssue || mongoose.model("IngestionIssue", ingestionIssueSchema);
