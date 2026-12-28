import mongoose from "mongoose";
import Bookmark from "../models/Bookmark.js";
import Scholarship from "../models/Scholarship.js";
import User from "../models/User.js";
import { getCatalogue } from "../catalogue/index.js";

export const getBookmarks = async (req, res) => {
	try {
		const bookmarks = await Bookmark.find({ user: req.user._id })
			.populate({
				path: "scholarship",
				select:
					"title organization deadline amount category level state slug trustScore hasChanges latestChangeSummary status statusReason sourceType applicationLink officialLinks requiredDocuments summary description verified popular fieldEvidence rules provenanceQuotes",
			})
			.sort({ createdAt: -1 })
			.lean();

		const catalogue = await getCatalogue();
		const scholarships = bookmarks
			.filter((b) => b.scholarship)
			.map((b) => ({
				...(catalogue ? catalogue.present(b.scholarship) : b.scholarship),
				isBookmarked: true,
				bookmarkedAt: b.createdAt,
			}));

		return res.status(200).json({
			success: true,
			count: scholarships.length,
			data: scholarships,
		});
	} catch (error) {
		console.error("[BookmarkController] Error fetching bookmarks:", error);
		return res.status(500).json({
			success: false,
			message: "Server error fetching bookmarks",
			error: error.message,
		});
	}
};

export const toggleBookmark = (req, res) => mutateBookmark(req, res, false);

export const saveBookmark = (req, res) => mutateBookmark(req, res, true);

async function mutateBookmark(req, res, saveOnly) {
	try {
		const { scholarshipId } = req.params;

		if (!scholarshipId || !mongoose.Types.ObjectId.isValid(scholarshipId)) {
			return res.status(400).json({
				success: false,
				message: "Invalid scholarship ID format",
			});
		}

		const scholarship = await Scholarship.findById(scholarshipId).lean();
		if (!scholarship) {
			return res.status(404).json({
				success: false,
				message: "Scholarship not found",
			});
		}

		const existing = await Bookmark.findOne({
			user: req.user._id,
			scholarship: scholarshipId,
		});

		if (existing && saveOnly) {
			return res.status(200).json({ success: true, bookmarked: true, message: "Scholarship already bookmarked" });
		}
		if (existing) {
			await Bookmark.deleteOne({ _id: existing._id });
			return res.status(200).json({
				success: true,
				bookmarked: false,
				message: "Scholarship removed from bookmarks",
			});
		}

		let bookmark;
		try {
			bookmark = await Bookmark.create({
				user: req.user._id,
				scholarship: scholarshipId,
			});
		} catch (createErr) {
			if (createErr.code === 11000) {
				return res.status(200).json({
					success: true,
					bookmarked: true,
					message: "Scholarship already bookmarked",
				});
			}
			throw createErr;
		}

		if (scholarship.deadline && new Date(scholarship.deadline).getTime() > Date.now()) {
			const { scheduleDeadlineReminder } = await import("../queues/reminderQueue.js");
			const user = await User.findById(req.user._id).select("email").lean();
			const email = user?.email;

			if (email) {
				await scheduleDeadlineReminder({
					userId: String(req.user._id),
					email,
					scholarshipId: String(scholarship._id),
					scholarshipName: scholarship.title,
					deadlineDate: scholarship.deadline,
					reminderWindow: "7_days",
				}).catch((err) =>
					console.warn("[Bookmark] BullMQ 7-day reminder enqueue warning:", err.message),
				);

				await scheduleDeadlineReminder({
					userId: String(req.user._id),
					email,
					scholarshipId: String(scholarship._id),
					scholarshipName: scholarship.title,
					deadlineDate: scholarship.deadline,
					reminderWindow: "48_hours",
				}).catch((err) =>
					console.warn("[Bookmark] BullMQ 48-hour reminder enqueue warning:", err.message),
				);
			}
		}

		return res.status(201).json({
			success: true,
			bookmarked: true,
			message: "Scholarship bookmarked",
			data: bookmark,
		});
	} catch (error) {
		console.error("[BookmarkController] Error toggling bookmark:", error);
		return res.status(500).json({
			success: false,
			message: "Server error modifying bookmark",
			error: error.message,
		});
	}
}

export const removeBookmark = async (req, res) => {
	try {
		const { scholarshipId } = req.params;

		if (!scholarshipId || !mongoose.Types.ObjectId.isValid(scholarshipId)) {
			return res.status(400).json({
				success: false,
				message: "Invalid scholarship ID format",
			});
		}

		await Bookmark.findOneAndDelete({
			user: req.user._id,
			scholarship: scholarshipId,
		});

		return res.status(200).json({
			success: true,
			bookmarked: false,
			message: "Scholarship bookmark removed",
		});
	} catch (error) {
		return res.status(500).json({
			success: false,
			message: "Server error removing bookmark",
			error: error.message,
		});
	}
};
