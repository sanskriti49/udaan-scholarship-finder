import mongoose from "mongoose";

/** How each background job last went. One row per job, so it never grows and it survives the server going to sleep. */
const jobRunSchema = new mongoose.Schema({
	_id: String,
	lastStartedAt: { type: Date, default: null },
	lastSuccessAt: { type: Date, default: null },
	lastFailureAt: { type: Date, default: null },
	lastError: { type: String, default: null, maxlength: 300 },
	durationMs: { type: Number, default: null },
	failuresInARow: { type: Number, default: 0 },
	result: { type: mongoose.Schema.Types.Mixed, default: null },
}, { minimize: false });

export default mongoose.models.JobRun || mongoose.model("JobRun", jobRunSchema);
