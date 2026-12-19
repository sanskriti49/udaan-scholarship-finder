import mongoose from "mongoose";

/**
 * Immutable text snapshot of an official document. Evidence quotes point into
 * `text` by character offset. A snapshot is reused (lastSeenAt bumped) when the
 * same URL returns identical text, so evidence offsets stay valid.
 */
const ALLOWED_REFRESH_FIELDS = new Set(["lastSeenAt", "fetchMethod", "etag", "lastModified", "updatedAt"]);

const sourceSnapshotSchema = new mongoose.Schema(
	{
		sourceId: { type: String, index: true, immutable: true },
		url: { type: String, required: true, immutable: true },
		finalUrl: { type: String, immutable: true },
		fetchedAt: { type: Date, immutable: true },
		firstSeenAt: { type: Date, immutable: true },
		lastSeenAt: Date,
		httpStatus: { type: Number, immutable: true },
		contentType: { type: String, immutable: true },
		fetchMethod: { type: String, enum: ["static", "dynamic"] },
		html: { type: String, immutable: true },
		htmlHash: { type: String, default: "", immutable: true },
		capturedSourceType: { type: String, immutable: true },
		kind: { type: String, enum: ["html", "pdf", "json", "text"], immutable: true },
		sha256: { type: String, immutable: true },
		textHash: { type: String, required: true, immutable: true },
		byteLength: { type: Number, immutable: true },
		etag: String,
		lastModified: String,
		text: { type: String, required: true, immutable: true },
		pages: { type: [{ _id: false, page: Number, start: Number }], immutable: true },
		quality: { type: mongoose.Schema.Types.Mixed, immutable: true },
		documentDate: { type: mongoose.Schema.Types.Mixed, immutable: true },
		documentExtractionId: { type: String, immutable: true },
		extractionMethod: { type: String, immutable: true },
		authorityTier: { type: Number, immutable: true },
	},
	{ timestamps: true },
);

sourceSnapshotSchema.index({ url: 1, textHash: 1, htmlHash: 1 }, { unique: true });
sourceSnapshotSchema.index({ url: 1, lastSeenAt: -1 });

function validateSnapshotUpdate(update, options) {
	if (!update || Array.isArray(update)) {
		throw new Error("SourceSnapshot documents are immutable and reject aggregation pipeline updates.");
	}
	const operators = Object.keys(update).filter((k) => k.startsWith("$"));
	for (const op of operators) {
		if (op === "$set") continue;
		if (op === "$setOnInsert") {
			const keys = update.$setOnInsert && typeof update.$setOnInsert === "object" ? Object.keys(update.$setOnInsert) : [];
			// Mongoose timestamps:true automatically injects $setOnInsert: { createdAt } on update queries.
			if (options?.upsert || (keys.length > 0 && keys.every((k) => k === "createdAt"))) continue;
		}
		throw new Error(`SourceSnapshot documents are immutable; operator "${op}" is not permitted.`);
	}
	const directUpdates = Object.keys(update).filter((k) => !k.startsWith("$"));
	for (const field of directUpdates) {
		if (!ALLOWED_REFRESH_FIELDS.has(field)) {
			throw new Error(`SourceSnapshot field "${field}" is immutable and cannot be modified.`);
		}
	}
	if (update.$set && typeof update.$set === "object") {
		for (const field of Object.keys(update.$set)) {
			if (!ALLOWED_REFRESH_FIELDS.has(field)) {
				throw new Error(`SourceSnapshot field "${field}" is immutable and cannot be updated.`);
			}
		}
	}
}

sourceSnapshotSchema.pre("save", function () {
	if (this.isNew) return;
	for (const path of this.modifiedPaths()) {
		if (!ALLOWED_REFRESH_FIELDS.has(path)) {
			throw new Error(`Existing SourceSnapshot field "${path}" is immutable and cannot be modified.`);
		}
	}
});

sourceSnapshotSchema.pre(["updateOne", "findOneAndUpdate"], function () {
	validateSnapshotUpdate(this.getUpdate(), this.getOptions());
});

sourceSnapshotSchema.pre("deleteOne", { document: true, query: true }, function () {
	throw new Error("SourceSnapshot documents are immutable and cannot be deleted.");
});

sourceSnapshotSchema.pre(
	["deleteMany", "findOneAndDelete", "findOneAndReplace", "replaceOne", "updateMany", "bulkWrite"],
	function () {
		throw new Error("SourceSnapshot documents are immutable and cannot be replaced, bulk-modified, or deleted.");
	},
);

export default mongoose.models.SourceSnapshot || mongoose.model("SourceSnapshot", sourceSnapshotSchema);
