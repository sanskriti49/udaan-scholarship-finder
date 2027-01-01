import mongoose from "mongoose";
import { KEEP_SECONDS } from "../config/retention.js";

const notificationSchema = new mongoose.Schema(
	{
		user: {
			type: mongoose.Schema.Types.ObjectId,
			ref: "User",
			required: true,
		},
		type: {
			type: String,
			enum: [
				"INSTANT_MATCH",
				"DEADLINE_7_DAYS",
				"DEADLINE_48_HOURS",
				"STATE_GRANT_UPDATE",
				"WEEKLY_DIGEST",
				"DEADLINE_CHANGED",
				"SCHOLARSHIP_OPENED",
				"ELIGIBILITY_CHANGED",
				"SYSTEM",
			],
			required: true,
			index: true,
		},
		title: {
			type: String,
			required: true,
			trim: true,
		},
		message: {
			type: String,
			required: true,
			trim: true,
		},
		priority: {
			type: String,
			enum: ["low", "medium", "high", "urgent"],
			default: "medium",
		},
		scholarship: {
			type: mongoose.Schema.Types.ObjectId,
			ref: "Scholarship",
			default: null,
			index: true,
		},
		scholarshipTitle: {
			type: String,
			default: null,
		},
		deadline: {
			type: Date,
			default: null,
		},
		amount: {
			type: Number,
			default: null,
		},
		amountPeriod: { type: String, default: null },
		evidence: {
			matchScore: { type: Number, min: 0, max: 100 },
			passedRulesSummary: [String],
			eligibilityReason: String,
			state: String,
			category: String,
		},
		data: {
			type: mongoose.Schema.Types.Mixed,
			default: null,
		},
		link: {
			type: String,
			default: "/scholarships",
		},
		isRead: {
			type: Boolean,
			default: false,
			index: true,
		},
		isDismissed: { type: Boolean, default: false },
		readAt: {
			type: Date,
			default: null,
		},
		dedupKey: {
			type: String,
			unique: true,
			sparse: true,
		},
		deliveryChannels: {
			inApp: {
				status: {
					type: String,
					enum: ["delivered", "read", "skipped"],
					default: "delivered",
				},
				deliveredAt: {
					type: Date,
					default: Date.now,
				},
			},
			email: {
				status: {
					type: String,
					enum: ["pending", "sent", "failed", "skipped"],
					default: "pending",
				},
				sentAt: Date,
				error: String,
				attempts: { type: Number, default: 0 },
				messageId: String,
			},
		},
	},
	{ timestamps: true },
);

notificationSchema.index({ user: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ user: 1, type: 1, createdAt: -1 });
notificationSchema.index({ "deliveryChannels.email.status": 1, createdAt: -1 });

notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS.notifications });

export default mongoose.models.Notification ||
	mongoose.model("Notification", notificationSchema);
