import mongoose from "mongoose";

const profileSchema = new mongoose.Schema(
	{
		user: {
			type: mongoose.Schema.Types.ObjectId,
			ref: "User",
			unique: true,
			required: true,
		},
		fullName: { type: String, maxlength: 120 },
		educationLevel: {
			type: String,
			enum: ["Class 10", "Class 12", "UG", "PG", "PhD", "Diploma"],
		},
		courseStream: {
			type: String,
			enum: [
				"Engineering",
				"Medical",
				"Arts",
				"Humanities",
				"Commerce",
				"Science",
				"Diploma",
				"Technology",
				"Other",
			],
		},
		stream: String,
		income: { type: Number, min: 0, max: 1e10 },
		familyIncome: { type: Number, min: 0, max: 1e10 },
		gender: { type: String, enum: ["Male", "Female", "Other"] },
		caste_category: {
			type: String,
			enum: ["General", "OBC", "SC", "ST", "EWS"],
		},
		casteCategory: String,
		state: String,
		cgpa: { type: Number, min: 0, max: 10 },
		percentage: { type: Number, min: 0, max: 100 },
		hasDisability: { type: Boolean, default: null },
		studyYear: { type: Number, min: 1, max: 7 },
		isMinority: { type: Boolean, default: null },
		communities: { type: [String], default: undefined },
		circumstances: { type: [String], default: undefined },
		documentsHeld: {
			type: [String],
			default: [],
		},
	},
	{ timestamps: true },
);

profileSchema.pre("save", function () {
	// An income of 0 is a real answer, so only a missing value is filled in.
	this.familyIncome ??= this.income;
	this.income ??= this.familyIncome;
	if (this.courseStream && !this.stream) this.stream = this.courseStream;
	if (this.caste_category && !this.casteCategory)
		this.casteCategory = this.caste_category;
});

export default mongoose.models.UserProfile ||
	mongoose.model("UserProfile", profileSchema);
