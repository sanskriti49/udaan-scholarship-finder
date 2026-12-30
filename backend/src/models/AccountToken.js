import mongoose from "mongoose";

/** A link sent by email. Only a hash is kept, so a copy of the database cannot be used to take over an account. */
const accountTokenSchema = new mongoose.Schema({
	hash: { type: String, required: true, unique: true },
	user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
	purpose: { type: String, enum: ["reset", "verify"], required: true },
	email: { type: String, required: true },
	expiresAt: { type: Date, required: true },
}, { timestamps: true });
accountTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.AccountToken || mongoose.model("AccountToken", accountTokenSchema);
