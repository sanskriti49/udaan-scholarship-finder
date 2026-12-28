import mongoose from "mongoose";

/**
 * English wording for official titles and departments that a portal publishes in another language.
 * Kept apart from the scholarship itself, which always keeps the official wording.
 */
const titleTranslationSchema = new mongoose.Schema({
	key: { type: String, required: true, unique: true },
	original: { type: String, required: true, maxlength: 1500 },
	english: { type: String, required: true, maxlength: 4000 },
	sourceLanguage: { type: String, default: null },
	provider: { type: String, required: true },
}, { timestamps: true });

export default mongoose.models.TitleTranslation || mongoose.model("TitleTranslation", titleTranslationSchema);
