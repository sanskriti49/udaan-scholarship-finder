import { isObjectId } from "../utils/objectId.js";
import Notification from "../models/Notification.js";
import { notificationService } from "../services/notificationService.js";
import { notificationScheduler } from "../jobs/notificationScheduler.js";

export const getNotifications = async (req, res) => {
	try {
		const page = Math.min(1000, Math.max(1, parseInt(req.query.page, 10) || 1));
		const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
		const skip = (page - 1) * limit;

		const filter = {
			user: req.user._id,
			isDismissed: { $ne: true },
			"deliveryChannels.inApp.status": { $ne: "skipped" },
		};
		if (req.query.unread === "true") {
			filter.isRead = false;
		}
		if (typeof req.query.type === "string" && req.query.type) {
			filter.type = req.query.type;
		}

		const [notifications, total, unreadCount] = await Promise.all([
			Notification.find(filter)
				.sort({ createdAt: -1 })
				.skip(skip)
				.limit(limit)
				.lean(),
			Notification.countDocuments(filter),
			Notification.countDocuments({
				user: req.user._id,
				isDismissed: { $ne: true },
				isRead: false,
				"deliveryChannels.inApp.status": { $ne: "skipped" },
			}),
		]);

		return res.status(200).json({
			success: true,
			notifications,
			total,
			unreadCount,
			page,
			totalPages: Math.ceil(total / limit),
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Failed fetching notifications",
		});
	}
};

export const getUnreadCount = async (req, res) => {
	try {
		const unreadCount = await Notification.countDocuments({
			user: req.user._id,
			isDismissed: { $ne: true },
			isRead: false,
			"deliveryChannels.inApp.status": { $ne: "skipped" },
		});

		return res.status(200).json({
			success: true,
			unreadCount,
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Failed fetching unread count",
		});
	}
};

export const markAsRead = async (req, res) => {
	try {
		const { id } = req.params;

		if (!id || !isObjectId(id)) {
			return res.status(400).json({
				success: false,
				message: "Invalid notification ID format",
			});
		}

		const notification = await Notification.findOneAndUpdate(
			{ _id: id, user: req.user._id },
			{ isRead: true, readAt: new Date() },
			{ new: true },
		);

		if (!notification) {
			return res.status(404).json({
				success: false,
				message: "Notification not found",
			});
		}

		return res.status(200).json({
			success: true,
			notification,
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Failed marking notification as read",
		});
	}
};

export const markAllAsRead = async (req, res) => {
	try {
		await Notification.updateMany(
			{ user: req.user._id, isRead: false },
			{ isRead: true, readAt: new Date() },
		);

		return res.status(200).json({
			success: true,
			message: "All notifications marked as read",
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Failed marking all notifications as read",
		});
	}
};

export const deleteNotification = async (req, res) => {
	try {
		const { id } = req.params;

		if (!id || !isObjectId(id)) {
			return res.status(400).json({
				success: false,
				message: "Invalid notification ID format",
			});
		}

		let deleted = await Notification.findOneAndUpdate({
			_id: id, user: req.user._id, type: "ELIGIBILITY_CHANGED",
		}, { $set: { isDismissed: true, isRead: true, readAt: new Date() } }, { new: true });
		if (!deleted) deleted = await Notification.findOneAndDelete({
			_id: id,
			user: req.user._id,
			type: { $ne: "ELIGIBILITY_CHANGED" },
		});

		if (!deleted) {
			return res.status(404).json({
				success: false,
				message: "Notification not found",
			});
		}

		return res.status(200).json({
			success: true,
			message: "Notification dismissed successfully",
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Failed deleting notification",
		});
	}
};

export const getPreferences = async (req, res) => {
	try {
		const preferences = await notificationService.getPreferences(req.user._id);
		return res.status(200).json({
			success: true,
			preferences,
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Failed fetching preferences",
		});
	}
};

export const updatePreferences = async (req, res) => {
	try {
		const updated = await notificationService.updatePreferences(
			req.user._id,
			req.body,
		);
		return res.status(200).json({
			success: true,
			preferences: updated,
			message: "Preferences updated successfully",
		});
	} catch (err) {
		if (["ValidationError", "CastError", "TypeError"].includes(err.name) || /must be true or false/.test(err.message)) {
			return res.status(400).json({ success: false, message: "One of these alert settings isn’t valid. Please check them and save again." });
		}
		return res.status(500).json({
			success: false,
			message: "Failed updating preferences",
		});
	}
};

export const sendTestNotification = async (req, res) => {
	try {
		const notification = await notificationService.sendTestNotification(
			req.user._id,
		);
		return res.status(200).json({
			success: true,
			notification,
			message: "Test notification sent successfully",
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Failed sending test notification",
		});
	}
};

export const triggerSchedulerJob = async (req, res) => {
	try {
		const { jobName } = req.body;
		await notificationScheduler.triggerJobManually(jobName || "all");
		return res.status(200).json({
			success: true,
			message: `Job '${jobName || "all"}' executed successfully`,
		});
	} catch (err) {
		return res.status(500).json({
			success: false,
			message: "Job trigger failed",
		});
	}
};
