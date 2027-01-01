import mongoose from "mongoose";
import AccountToken from "../models/AccountToken.js";
import Bookmark from "../models/Bookmark.js";
import EligibilityAlertDelivery from "../models/EligibilityAlertDelivery.js";
import Notification from "../models/Notification.js";
import NotificationLog from "../models/NotificationLog.js";
import NotificationPreference from "../models/NotificationPreference.js";
import Session from "../models/Session.js";
import User from "../models/User.js";
import UserProfile from "../models/UserProfile.js";

/**
 * Removes a student and everything saved about them. A new model that stores student data belongs in this list.
 * The account itself goes last: if a step fails, the student is still signed in and can try again.
 */
export async function deleteAccount(user, { db = mongoose.connection.db, cancelReminders = cancelQueuedReminders } = {}) {
	const mine = { user: user._id }, owner = { ownerId: String(user._id) };
	await Promise.all([
		UserProfile.deleteMany(mine),
		Bookmark.deleteMany(mine),
		NotificationPreference.deleteMany(mine),
		Notification.deleteMany(mine),
		EligibilityAlertDelivery.deleteMany(mine),
		// Some email records carry only the address.
		NotificationLog.deleteMany({ $or: [mine, { recipient: user.email }] }),
		// Research and saved searches use the database driver directly, so they have no model.
		db.collection("navigator_runs").deleteMany(owner),
		db.collection("discovery_searches").deleteMany(owner),
	]);
	// Not essential: a reminder that is left behind finds no saved scholarship and sends nothing.
	await cancelReminders(user._id).catch((error) => console.warn("[Account] Queued reminders could not be removed:", error.message));
	await AccountToken.deleteMany(mine);
	await User.deleteOne({ _id: user._id });
	await Session.deleteMany(mine);
}

async function cancelQueuedReminders(userId) {
	const { removeRemindersFor } = await import("../queues/reminderQueue.js");
	return removeRemindersFor(userId);
}
