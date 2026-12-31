import UserProfile from "../models/UserProfile.js";

export const getUserProfile = async (req, res) => {
	try {
		if (!req.user) {
			return res.status(401).json({ success: false, message: "Not authorized" });
		}

		const profile = await UserProfile.findOne({ user: req.user._id }).lean();

		return res.status(200).json({
			success: true,
			data: profile || null,
		});
	} catch (error) {
		console.error("[ProfileController] Error fetching profile:", error);
		return res.status(500).json({
			success: false,
			message: "Server error fetching user profile",
		});
	}
};

export const updateUserProfile = async (req, res) => {
	try {
		if (!req.user) {
			return res.status(401).json({ success: false, message: "Not authorized" });
		}

		const allowedFields = [
			"fullName",
			"educationLevel",
			"courseStream",
			"stream",
			"income",
			"familyIncome",
			"gender",
			"caste_category",
			"casteCategory",
			"state",
			"cgpa",
			"percentage",
			"hasDisability",
			"studyYear",
			"isMinority",
			"communities",
			"circumstances",
			"documentsHeld",
		];

		const updatePayload = {};
		for (const key of allowedFields) {
			if (req.body?.[key] !== undefined) {
				updatePayload[key] = req.body[key];
			}
		}

		// Either spelling updates both, and an income of 0 is a real answer.
		if (updatePayload.familyIncome === undefined && updatePayload.income !== undefined) updatePayload.familyIncome = updatePayload.income;
		if (updatePayload.income === undefined && updatePayload.familyIncome !== undefined) updatePayload.income = updatePayload.familyIncome;
		if (updatePayload.courseStream && updatePayload.stream === undefined) {
			updatePayload.stream = updatePayload.courseStream;
		}
		// The older field accepts a shorter list, and a stale value there would contradict the new course.
		if (updatePayload.stream && updatePayload.courseStream === undefined) {
			updatePayload.courseStream = UserProfile.schema.path("courseStream").enumValues.includes(updatePayload.stream) ? updatePayload.stream : "Other";
		}
		if (updatePayload.casteCategory && updatePayload.caste_category === undefined) {
			updatePayload.caste_category = updatePayload.casteCategory;
		}
		if (updatePayload.caste_category && updatePayload.casteCategory === undefined) {
			updatePayload.casteCategory = updatePayload.caste_category;
		}

		const profile = await UserProfile.findOneAndUpdate(
			{ user: req.user._id },
			{
				$set: {
					...updatePayload,
					user: req.user._id,
				},
			},
			{ new: true, upsert: true, runValidators: true },
		);

		return res.status(200).json({
			success: true,
			message: "User profile updated successfully",
			data: profile,
		});
	} catch (error) {
		const wrong = error.name === "ValidationError" ? Object.values(error.errors) : error.name === "CastError" ? [error] : null;
		if (wrong) return res.status(400).json({
			success: false,
			message: "Some of these details don’t look right. Please check them and save again.",
			errors: wrong.map(({ path, kind }) => ({ field: path, reason: kind })),
		});
		console.error("[ProfileController] Error updating profile:", error);
		return res.status(500).json({
			success: false,
			message: "Server error updating user profile",
		});
	}
};
