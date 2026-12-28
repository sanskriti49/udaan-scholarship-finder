import mongoose from "mongoose";

/** What happened the last time an official link was opened. Kept apart from the scholarship, whose own links never change. */
const linkCheckSchema = new mongoose.Schema({
	url: { type: String, required: true, unique: true, maxlength: 2000 },
	/** ok: it opened. missing: the site said the page does not exist. unsure: anything else, such as a timeout or certificate error. */
	result: { type: String, enum: ["ok", "missing", "unsure"], required: true },
	detail: { type: String, default: null, maxlength: 60 },
	missingSince: { type: Date, default: null },
	gone: { type: Boolean, default: false, index: true },
	checkedAt: { type: Date, required: true },
}, { timestamps: true });

export default mongoose.models.LinkCheck || mongoose.model("LinkCheck", linkCheckSchema);
