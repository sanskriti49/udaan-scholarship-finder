import mongoose from "mongoose";

/** One signed-in device. A sign-in token works only while its session is here, so deleting this row ends it at once. */
const sessionSchema = new mongoose.Schema({
	_id: { type: String, required: true },
	user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
	device: { type: String, default: "Unknown device", maxlength: 80 },
	lastSeenAt: { type: Date, default: Date.now },
	expiresAt: { type: Date, required: true },
}, { timestamps: true });
// MongoDB removes expired sessions by itself, even while this server sleeps.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.Session || mongoose.model("Session", sessionSchema);
