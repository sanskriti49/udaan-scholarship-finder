import Notification from "../models/Notification.js";
import NotificationPreference from "../models/NotificationPreference.js";
import NotificationLog from "../models/NotificationLog.js";
import UserProfile from "../models/UserProfile.js";
import User from "../models/User.js";
import Scholarship from "../models/Scholarship.js";
import Bookmark from "../models/Bookmark.js";
import { evaluateEligibility, normalizeProfile } from "../engine/ruleEvaluator.js";
import { emailService } from "./emailService.js";
import EligibilityAlertDelivery from "../models/EligibilityAlertDelivery.js";
import { deliverEligibilityNotification } from "./eligibilityDelivery.js";
import { indianDate, indianWeekday, timeLeft } from "../utils/deadlineWording.js";
import { scholarshipPath } from "../utils/scholarshipPath.js";
import { canonicalState } from "../engine/eligibilityLexicon.js";
import { computeStatus } from "../pipeline/core/status.js";

const HOUR = 36e5, DAY = 24 * HOUR;
const MAX_EMAIL_ATTEMPTS = 4;
// A crash can leave an email marked as pending. After this long nobody is still sending it.
const ABANDONED_AFTER = 15 * 60 * 1000;
const NEW_SCHEME_WINDOW = 3 * DAY;
const MAX_NEW_SCHEMES = 5;

class NotificationService {
	async getPreferences(userId) {
		const prefs = await NotificationPreference.findOne({ user: userId }).lean();
		if (prefs) return prefs;
		// A new student's first page asks for these several times at once, so creating them must be repeatable.
		const create = () => NotificationPreference.findOneAndUpdate(
			{ user: userId },
			{ $setOnInsert: {
				user: userId,
				instantMatch: true,
				eligibilityChanges: false,
				deadlineAlerts: true,
				deadline7Days: true,
				deadline48Hours: true,
				newGrantsInState: true,
				weeklyDigest: true,
				channels: { inApp: true, email: true },
				frequency: "instant",
				timezone: "Asia/Kolkata",
				minMatchScore: 70,
			} },
			{ new: true, upsert: true },
		).lean();
		return create().catch((error) => { if (error.code !== 11000) throw error; return create(); });
	}

	async updatePreferences(userId, updateData = {}) {
		if (updateData.eligibilityChanges !== undefined && typeof updateData.eligibilityChanges !== "boolean") {
			throw new Error("eligibilityChanges must be true or false");
		}
		const allowedFields = [
			"instantMatch",
			"eligibilityChanges",
			"deadlineAlerts",
			"deadline7Days",
			"deadline48Hours",
			"newGrantsInState",
			"weeklyDigest",
			"frequency",
			"timezone",
			"minMatchScore",
		];
		const sanitized = {};
		for (const key of allowedFields) {
			if (updateData[key] !== undefined) {
				sanitized[key] = updateData[key];
			}
		}

		if (updateData.channels && typeof updateData.channels === "object") {
			if (updateData.channels.inApp !== undefined) {
				sanitized["channels.inApp"] = Boolean(updateData.channels.inApp);
			}
			if (updateData.channels.email !== undefined) {
				sanitized["channels.email"] = Boolean(updateData.channels.email);
			}
		}

		return await NotificationPreference.findOneAndUpdate(
			{ user: userId },
			{ $set: sanitized },
			{ new: true, upsert: true, runValidators: true },
		);
	}

	async createNotification(userId, payload) {
		const prefs = await this.getPreferences(userId);
		if (payload.type === "ELIGIBILITY_CHANGED" && prefs.eligibilityChanges !== true) return null;

		if (payload.type === "INSTANT_MATCH" && !prefs.instantMatch) return null;
		if (
			payload.type === "DEADLINE_7_DAYS" &&
			(!prefs.deadlineAlerts || !prefs.deadline7Days)
		)
			return null;
		if (
			payload.type === "DEADLINE_48_HOURS" &&
			(!prefs.deadlineAlerts || !prefs.deadline48Hours)
		)
			return null;
		if (payload.type === "DEADLINE_CHANGED" && !prefs.deadlineAlerts) return null;
		if (payload.type === "STATE_GRANT_UPDATE" && !prefs.newGrantsInState)
			return null;
		if (payload.type === "WEEKLY_DIGEST" && !prefs.weeklyDigest) return null;

		if (prefs.channels?.inApp === false && prefs.channels?.email === false) {
			return null;
		}
		if (payload.type === "ELIGIBILITY_CHANGED") return deliverEligibilityNotification(userId, payload, prefs,
			{ Notification, EligibilityAlertDelivery, User, emailService });

		let notification;
		try {
			notification = await Notification.create({
				user: userId,
				...payload,
				deliveryChannels: {
					inApp: {
						status: prefs.channels?.inApp ? "delivered" : "skipped",
						deliveredAt: new Date(),
					},
					email: {
						status: prefs.channels?.email ? "pending" : "skipped",
					},
				},
			});
		} catch (err) {
			if (err.code === 11000) {
				return null;
			}
			throw err;
		}

		if (prefs.channels?.email) await this.sendNotificationEmail(notification, payload);

		return notification;
	}

	/** Sends one stored notification by email and records what happened, so a failure can be tried again. */
	async sendNotificationEmail(notification, payload) {
		let result;
		try {
			const user = await User.findById(notification.user).select("email name").lean();
			if (!user?.email) return false;
			result = await emailService.sendEmail({
				to: user.email,
				type: payload.type,
				data: payload,
				notificationId: notification._id,
				userId: notification.user,
			});
		} catch (error) {
			console.error(`[NotificationService] Email delivery failure for ${notification.user}:`, error.message);
			result = { success: false, error: error.message };
		}
		const status = result.success ? "sent" : "failed";
		try {
			await Notification.findByIdAndUpdate(notification._id, {
				$set: {
					"deliveryChannels.email.status": status,
					"deliveryChannels.email.sentAt": new Date(),
					"deliveryChannels.email.error": result.error || null,
					"deliveryChannels.email.messageId": result.messageId || null,
				},
				$inc: { "deliveryChannels.email.attempts": 1 },
			});
		} catch (error) {
			console.error(`[NotificationService] Could not record the email result for ${notification.user}:`, error.message);
		}
		if (notification.deliveryChannels?.email) notification.deliveryChannels.email.status = status;
		return result.success;
	}

	/**
	 * Tries unsent emails again. The notification row is what stops duplicates, so without this a
	 * reminder whose email failed once would never reach the student.
	 */
	async retryFailedEmails(now = new Date()) {
		const failed = { "deliveryChannels.email.status": "failed" };
		const abandoned = { "deliveryChannels.email.status": "pending", updatedAt: { $lt: new Date(now.getTime() - ABANDONED_AFTER) } };
		const due = {
			type: { $ne: "ELIGIBILITY_CHANGED" },
			createdAt: { $gt: new Date(now.getTime() - DAY) },
			"deliveryChannels.email.attempts": { $not: { $gte: MAX_EMAIL_ATTEMPTS } },
			$or: [failed, abandoned],
		};
		const waiting = await Notification.find(due).sort({ createdAt: 1 }).limit(50).lean();
		let sent = 0;
		for (const item of waiting) {
			const expired = item.type.startsWith("DEADLINE_") && item.type !== "DEADLINE_CHANGED" && item.deadline && new Date(item.deadline) <= now;
			const prefs = await this.getPreferences(item.user);
			if (expired || prefs.channels?.email === false) {
				await Notification.updateOne({ _id: item._id, ...due }, { $set: { "deliveryChannels.email.status": "skipped" } });
				continue;
			}
			// Claiming the row first means two servers never send the same email.
			const claimed = await Notification.findOneAndUpdate({ _id: item._id, updatedAt: item.updatedAt, ...due },
				{ $set: { "deliveryChannels.email.status": "pending" } }, { new: true }).lean();
			if (claimed && await this.sendNotificationEmail(claimed, claimed)) sent++;
		}
		return { waiting: waiting.length, sent };
	}

	async onScholarshipIngested(scholarship, isNew, diffResult) {
		try {
			// New schemes are gathered by runNewMatchCheck, so one crawl never sends a student several alerts.
			if (!isNew && diffResult?.hasChanges) await this.handleScholarshipChanged(scholarship, diffResult);
		} catch (err) {
			console.error("[NotificationService] Ingestion hook error:", err.message);
		}
	}

	/** Tells each student about newly listed schemes that fit them: at most one alert a day, however many arrived. */
	async runNewMatchCheck(now = new Date()) {
		const recent = await Scholarship.find({
			"publication.state": "published",
			legacy: { $ne: true },
			createdAt: { $gt: new Date(now.getTime() - NEW_SCHEME_WINDOW) },
		}).lean();
		const schemes = recent.filter((scheme) => computeStatus(scheme, now).status !== "closed");
		if (!schemes.length) return { newSchemes: 0, alertsGenerated: 0 };

		const [profiles, earlier] = await Promise.all([
			UserProfile.find({}).lean(),
			Notification.find({ type: { $in: ["INSTANT_MATCH", "STATE_GRANT_UPDATE"] }, createdAt: { $gt: new Date(now.getTime() - 2 * NEW_SCHEME_WINDOW) } })
				.select("user createdAt data").lean(),
		]);
		const told = new Map();
		for (const item of earlier) {
			const entry = told.get(String(item.user)) ?? { schemes: new Set(), last: 0 };
			(item.data?.schemes || []).forEach((id) => entry.schemes.add(String(id)));
			entry.last = Math.max(entry.last, new Date(item.createdAt).getTime());
			told.set(String(item.user), entry);
		}

		let alertsGenerated = 0;
		for (const profile of profiles) {
			const known = told.get(String(profile.user));
			if (known && now.getTime() - known.last < DAY) continue;
			try {
				const prefs = await this.getPreferences(profile.user);
				if (!prefs.instantMatch && !prefs.newGrantsInState) continue;
				const home = canonicalState(profile.state);
				const fits = [];
				for (const scheme of schemes) {
					if (known?.schemes.has(String(scheme._id))) continue;
					const evaluation = evaluateEligibility(profile, scheme);
					if (!evaluation.isEligible) continue;
					const inState = Boolean(home) && canonicalState(scheme.state) === home;
					const matches = prefs.instantMatch && evaluation.readinessScore >= (prefs.minMatchScore || 70);
					if (matches || (inState && prefs.newGrantsInState)) fits.push({ scheme, evaluation, matches });
				}
				if (!fits.length) continue;
				fits.sort((a, b) => b.evaluation.readinessScore - a.evaluation.readinessScore || String(a.scheme.title).localeCompare(String(b.scheme.title)));
				const [first] = fits, one = fits.length === 1, names = fits.slice(0, MAX_NEW_SCHEMES).map(({ scheme }) => scheme.title);
				const created = await this.createNotification(profile.user, {
					type: fits.some((item) => item.matches) ? "INSTANT_MATCH" : "STATE_GRANT_UPDATE",
					title: one ? `New for you: ${first.scheme.title}` : `${fits.length} new scholarships could fit you`,
					message: one ? "We just added this one, and your details fit the rules we have. Check the official website before you apply."
						: `${names.join("; ")}${fits.length > names.length ? `; and ${fits.length - names.length} more` : ""}.`,
					priority: "medium",
					...(one ? {
						scholarship: first.scheme._id,
						scholarshipTitle: first.scheme.title,
						deadline: first.scheme.deadline,
						amount: first.scheme.amount?.value,
						amountPeriod: first.scheme.amount?.period,
						evidence: {
							matchScore: first.evaluation.readinessScore,
							passedRulesSummary: first.evaluation.passedRules.map((rule) => rule.condition),
							eligibilityReason: "Your details fit the rules we have",
							state: first.scheme.state,
							category: first.scheme.category,
						},
					} : {}),
					data: {
						schemes: fits.map(({ scheme }) => String(scheme._id)),
						...(one ? {} : { topScholarships: fits.slice(0, MAX_NEW_SCHEMES).map(({ scheme }) => ({
							id: scheme._id, slug: scheme.slug, title: scheme.title, organization: scheme.organization,
							amount: scheme.amount?.value, amountPeriod: scheme.amount?.period, deadline: scheme.deadline,
						})) }),
					},
					link: one ? scholarshipPath(first.scheme) : "/scholarships?sort=newest",
					dedupKey: `new_match:${profile.user}:${fits.map(({ scheme }) => String(scheme._id)).sort()[0]}:${now.toISOString().slice(0, 10)}`,
				});
				if (created) alertsGenerated++;
			} catch (error) {
				console.error(`[NotificationService] New match check failed for ${profile.user}:`, error.message);
			}
		}
		return { newSchemes: schemes.length, alertsGenerated };
	}

	async handleScholarshipChanged(scholarship, diffResult) {
		if (!diffResult.summary?.toLowerCase().includes("deadline")) return;

		const bookmarks = await Bookmark.find({
			scholarship: scholarship._id,
		}).lean();
		if (!scholarship.deadline) return;
		const deadlineDateStr = new Date(scholarship.deadline)
			.toISOString()
			.slice(0, 10);
		const earlier = diffResult.changeType === "DEADLINE_SHORTENED", extended = diffResult.changeType === "DEADLINE_EXTENSION";

		await Promise.allSettled(
			bookmarks.map((bm) =>
				this.createNotification(bm.user, {
					type: "DEADLINE_CHANGED",
					title: `${extended ? "More time to apply" : earlier ? "Closes sooner than before" : "New last date"}: ${scholarship.title}`,
					message: `The official website now says the last date is ${indianDate(scholarship.deadline)}.`,
					priority: "medium",
					scholarship: scholarship._id,
					scholarshipTitle: scholarship.title,
					deadline: scholarship.deadline,
					amount: scholarship.amount?.value,
					amountPeriod: scholarship.amount?.period,
					link: scholarshipPath(scholarship),
					dedupKey: `deadline_change:${bm.user}:${scholarship._id}:${deadlineDateStr}`,
				}),
			),
		);
	}

	async runDeadlineCheck() {
		const now = new Date();
		console.log(
			`[NotificationService] Running deadline alert scan at: ${now.toISOString()}`,
		);

		const eightDaysFromNow = new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000);
		const closingScholarships = await Scholarship.find({
			"publication.state": "published",
			deadline: { $gt: now, $lte: eightDaysFromNow },
		}).lean();

		if (!closingScholarships.length) {
			console.log(
				`[NotificationService] No scholarships closing in the 8-day window.`,
			);
			return { activeScholarshipsChecked: 0, alertsGenerated: 0 };
		}

		const scholarshipIds = closingScholarships.map((s) => s._id);
		const [allBookmarks, allProfiles] = await Promise.all([
			Bookmark.find({ scholarship: { $in: scholarshipIds } }).lean(),
			UserProfile.find({}).lean(),
		]);

		let alertsGenerated = 0;

		for (const scholarship of closingScholarships) {
			const msUntilDeadline =
				new Date(scholarship.deadline).getTime() - now.getTime();
			const hoursUntilDeadline = msUntilDeadline / (1000 * 60 * 60);
			const daysUntilDeadline = hoursUntilDeadline / 24;

			const eligibleAlertTypes = [];
			if (hoursUntilDeadline <= 48) {
				eligibleAlertTypes.push("DEADLINE_48_HOURS");
			} else if (daysUntilDeadline <= 7.5) {
				eligibleAlertTypes.push("DEADLINE_7_DAYS");
			}

			if (!eligibleAlertTypes.length) continue;

			const deadlineIso = new Date(scholarship.deadline)
				.toISOString()
				.slice(0, 10);

			const targetUsers = new Set(
				allBookmarks
					.filter((b) => String(b.scholarship) === String(scholarship._id))
					.map((b) => String(b.user)),
			);

			for (const profile of allProfiles) {
				if (!targetUsers.has(String(profile.user))) {
					const evaluation = evaluateEligibility(profile, scholarship);
					if (evaluation.isEligible) {
						targetUsers.add(String(profile.user));
					}
				}
			}

			for (const alertType of eligibleAlertTypes) {
				const isUrgent = alertType === "DEADLINE_48_HOURS";

				for (const userId of targetUsers) {
					const dedupKey = `${alertType.toLowerCase()}:${userId}:${scholarship._id}:${deadlineIso}`;

					const notif = await this.createNotification(userId, {
						type: alertType,
						title: `${timeLeft(scholarship.deadline, now)}: ${scholarship.title}`,
						message: `The last date to apply is ${indianDate(scholarship.deadline)}. You apply on the official website.`,
						priority: isUrgent ? "urgent" : "high",
						scholarship: scholarship._id,
						scholarshipTitle: scholarship.title,
						deadline: scholarship.deadline,
						amount: scholarship.amount?.value,
						amountPeriod: scholarship.amount?.period,
						evidence: {
							eligibilityReason:
								"You have bookmarked or matched the criteria for this scheme",
							state: scholarship.state,
							category: scholarship.category,
						},
						link: scholarshipPath(scholarship),
						dedupKey,
					});

					if (notif) alertsGenerated++;
				}
			}
		}

		await NotificationLog.create({
			jobName: "DEADLINE_SCAN",
			channel: "job",
			status: "SUCCESS",
			metadata: {
				activeScholarshipsChecked: closingScholarships.length,
				alertsGenerated,
			},
		});

		console.log(
			`[NotificationService] Deadline scan completed. Generated ${alertsGenerated} alerts.`,
		);
		return {
			activeScholarshipsChecked: closingScholarships.length,
			alertsGenerated,
		};
	}

	async runWeeklyDigest(force = false) {
		const now = new Date();
		const dayOfWeek = indianWeekday(now);

		if (!force && dayOfWeek !== 1) {
			console.log(
				"[NotificationService] Weekly digest skipped: today is not Monday.",
			);
			return { skipped: true, reason: "Not Monday" };
		}

		const tempDate = new Date(
			now.getTime() + 5.5 * HOUR,
		);
		tempDate.setUTCHours(0, 0, 0, 0);
		tempDate.setUTCDate(
			tempDate.getUTCDate() + 4 - (tempDate.getUTCDay() || 7),
		);
		const yearStart = new Date(Date.UTC(tempDate.getUTCFullYear(), 0, 1));
		const weekNum = Math.ceil(((tempDate - yearStart) / 86400000 + 1) / 7);
		const weekIdentifier = `${tempDate.getUTCFullYear()}_W${weekNum}`;

		const activeScholarships = await Scholarship.find({
			"publication.state": "published",
			deadline: { $gt: now },
		}).lean();
		const students = await User.find({ role: "student" }).lean();
		if (!students.length || !activeScholarships.length) {
			return { digestsSent: 0, weekIdentifier };
		}

		const studentIds = students.map((s) => s._id);
		const [profilesList, prefsList] = await Promise.all([
			UserProfile.find({ user: { $in: studentIds } }).lean(),
			NotificationPreference.find({ user: { $in: studentIds } }).lean(),
		]);

		const profileMap = new Map(profilesList.map((p) => [String(p.user), p]));
		const prefsMap = new Map(prefsList.map((p) => [String(p.user), p]));

		const evalCache = new Map();
		let digestsSent = 0;

		const STUDENT_CHUNK = 50;
		for (let i = 0; i < students.length; i += STUDENT_CHUNK) {
			const chunk = students.slice(i, i + STUDENT_CHUNK);

			for (const student of chunk) {
				try {
					const prefs =
						prefsMap.get(String(student._id)) ||
						(await this.getPreferences(student._id));
					if (!prefs.weeklyDigest) continue;

					const dedupKey = `weekly_digest:${student._id}:${weekIdentifier}`;
					const profile = profileMap.get(String(student._id));

					const matched = [];
					for (const s of activeScholarships) {
						if (profile) {
							const cacheKey = JSON.stringify([String(s._id), normalizeProfile(profile)]);
							let evalResult = evalCache.get(cacheKey);
							if (!evalResult) {
								evalResult = evaluateEligibility(profile, s);
								evalCache.set(cacheKey, evalResult);
							}

							if (evalResult.isEligible) {
								matched.push({
									id: s._id,
									slug: s.slug,
									title: s.title,
									organization: s.organization,
									amount: s.amount?.value,
									amountPeriod: s.amount?.period,
									deadline: s.deadline,
									readinessScore: evalResult.readinessScore || 80,
								});
							}
						} else if (s.popular || s.verified) {
							matched.push({
								id: s._id,
								slug: s.slug,
								title: s.title,
								organization: s.organization,
								amount: s.amount?.value,
								amountPeriod: s.amount?.period,
								deadline: s.deadline,
								readinessScore: 75,
							});
						}
					}

					matched.sort((a, b) => b.readinessScore - a.readinessScore);
					const topPicks = matched.slice(0, 4);

					if (topPicks.length > 0) {
						const dispatched = await this.createNotification(student._id, {
							type: "WEEKLY_DIGEST",
							title: "Your Monday Scholarship Digest",
							message: `We found ${topPicks.length} active opportunities tailored to your profile this week.`,
							priority: "low",
							data: { topScholarships: topPicks, personalized: Boolean(profile), week: weekIdentifier },
							link: "/scholarships",
							dedupKey,
						});
						if (dispatched) digestsSent++;
					}
				} catch (err) {
					console.error(
						`[NotificationService] Digest error for user ${student._id}:`,
						err.message,
					);
				}
			}

			await new Promise((resolve) => setImmediate(resolve));
		}

		await NotificationLog.create({
			jobName: "WEEKLY_DIGEST",
			channel: "job",
			status: "SUCCESS",
			metadata: { weekIdentifier, digestsSent },
		});

		console.log(`[NotificationService] Weekly digest sent: ${digestsSent}`);
		return { digestsSent, weekIdentifier };
	}

	async sendTestNotification(userId) {
		return await this.createNotification(userId, {
			type: "SYSTEM",
			title: "Your Udaan alerts are working.",
			message: "This is only a test, so there’s nothing to do. We’ll write when a last date is close or something new fits you, based on the alerts you’ve turned on.",
			priority: "low",
			link: "/scholarships",
			dedupKey: `system:test:${userId}:${Date.now()}`,
		});
	}
}

export { NotificationService };
export const notificationService = new NotificationService();
export default notificationService;
