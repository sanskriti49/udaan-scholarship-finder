import mongoose from "mongoose";
import { KEEP_SECONDS } from "../config/retention.js";

const crawlRunSchema = new mongoose.Schema(
	{
		runId: { type: String, unique: true },
		sourceId: { type: String, index: true },
		startedAt: Date,
		finishedAt: Date,
		status: { type: String, enum: ["running", "success", "partial", "failed", "rejected"] },
		pageChanged: Boolean,
		fallbackUsed: Boolean,
		primaryErrors: [mongoose.Schema.Types.Mixed],
		pages: [mongoose.Schema.Types.Mixed],
		counts: mongoose.Schema.Types.Mixed,
		failures: [mongoose.Schema.Types.Mixed],
	},
	{ timestamps: true },
);
crawlRunSchema.index({ sourceId: 1, startedAt: -1 });
crawlRunSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS.crawlRuns });

export default mongoose.models.CrawlRun || mongoose.model("CrawlRun", crawlRunSchema);
