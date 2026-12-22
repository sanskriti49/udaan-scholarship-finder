import mongoose from "mongoose";

const scholarshipVersionSchema = new mongoose.Schema(
	{
		scholarship: { type: mongoose.Schema.Types.ObjectId, ref: "Scholarship", required: true, index: true },
		schemeKey: { type: String, index: true },
		sourceId: String,
		runId: String,
		academicYear: String,
		observedAt: { type: Date, default: Date.now, index: true },
		changeType: {
			type: String,
			enum: [
				"FIRST_OBSERVED",
				"NEW_CYCLE",
				"CYCLE_DATES_CHANGED",
				"DEADLINE_EXTENSION",
				"DEADLINE_SHORTENED",
				"INCOME_CEILING_CHANGE",
				"AWARD_UPDATE",
				"CRITERIA_MODIFIED",
				"LINK_UPDATED",
				"FIELD_UPDATED",
				"ELIGIBILITY_EXPANSION",
				"DOCUMENT_REQUIREMENT_ADDED",
			],
			required: true,
		},
		semanticCategory: {
			type: String,
			enum: ["RELAXATION", "RESTRICTION", "DATE_EXTENSION", "PROCEDURAL_UPDATE", "MIXED_CHANGE", null],
			default: null,
			index: true,
		},
		summary: { type: String, required: true },
		deltas: [
			{
				field: String,
				oldValue: mongoose.Schema.Types.Mixed,
				newValue: mongoose.Schema.Types.Mixed,
				humanReadable: String,
			},
		],
		evidence: [mongoose.Schema.Types.Mixed],
		sourceSnapshotUrl: String,
		contentHash: String,
		versionKey: { type: String, unique: true, sparse: true, immutable: true },
		publicationState: { type: String, enum: ["published", "staged"], default: "published", index: true },
		legacyUnverified: { type: Boolean, default: false, index: true },
	},
	{ timestamps: true },
);

scholarshipVersionSchema.index({ scholarship: 1, observedAt: -1 });

export default mongoose.models.ScholarshipVersion || mongoose.model("ScholarshipVersion", scholarshipVersionSchema);
