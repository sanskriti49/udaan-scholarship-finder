import Notification from "../models/Notification.js";
import NotificationPreference from "../models/NotificationPreference.js";
import NotificationLog from "../models/NotificationLog.js";
import UserProfile from "../models/UserProfile.js";
import User from "../models/User.js";
import Scholarship from "../models/Scholarship.js";
import Bookmark from "../models/Bookmark.js";
import { evaluateEligibility } from "../engine/ruleEvaluator.js";
import { emailService } from "./emailService.js";
import EligibilityAlertDelivery from "../models/EligibilityAlertDelivery.js";
import { deliverEligibilityNotification } from "./eligibilityDelivery.js";
import { indianDate, indianWeekday, timeLeft } from "../utils/deadlineWording.js";
import { scholarshipPath } from "../utils/scholarshipPath.js";
import { canonicalState } from "../engine/eligibilityLexicon.js";
import { acceptsApplications, computeStatus } from "../pipeline/core/status.js";
import { eachLimited, inBatches } from "../utils/batches.js";

const HOUR = 36e5, DAY = 24 * HOUR;
const MAX_EMAIL_ATTEMPTS = 4;
// A crash can leave an email marked as pending. After this long nobody is still sending it.
const ABANDONED_AFTER = 15 * 60 * 1000;
const NEW_SCHEME_WINDOW = 3 * DAY;
const MAX_NEW_SCHEMES = 5;
/** Emails sent side by side. More would trip the limits of small mail plans. */
const SENDERS = 4;

const byUser = (rows) => rows.reduce((map, row) => map.set(String(row.user), [...(map.get(String(row.user)) ?? []), row]), new Map());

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
				openingAlerts: true,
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
			"openingAlerts",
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

	/** Choices for a whole batch in one query. A student who never opened the settings gets the defaults. */
	async preferencesFor(userIds) {
		const saved = await NotificationPreference.find({ user: { $in: userIds } }).lean();
		const byUser = new Map(saved.map((prefs) => [String(prefs.user), prefs]));
		await eachLimited(userIds.filter((id) => !byUser.has(String(id))), SENDERS, async (id) => { byUser.set(String(id), await this.getPreferences(id)); });
		return byUser;
	}

	/** Which of these alerts were already made, so a repeated check costs one query and not one failed write each. */
	async alreadyMade(keys) {
		if (!keys.length) return new Set();
		return new Set((await Notification.find({ dedupKey: { $in: keys } }).select("dedupKey").lean()).map((item) => item.dedupKey));
	}

	async createNotification(userId, payload, { prefs: known } = {}) {
		const prefs = known ?? await this.getPreferences(userId);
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
		// Choices saved before this alert existed have no value for it, and count as on.
		if (payload.type === "SCHOLARSHIP_OPENED" && prefs.openingAlerts === false) return null;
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
			const user = await User.findById(notification.user).select("email name emailVerified").lean();
			if (!user?.email) return false;
			// A mistyped address belongs to somebody else, so alerts wait until the student confirms it. The bell still shows them.
			if (user.emailVerified === false) {
				await Notification.updateOne({ _id: notification._id }, { $set: { "deliveryChannels.email.status": "skipped", "deliveryChannels.email.error": "Email address not confirmed" } });
				return false;
			}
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

		let alertsGenerated = 0;
		await inBatches(UserProfile, {}, async (profiles) => {
			const users = profiles.map((profile) => profile.user);
			const [earlier, choices] = await Promise.all([
				Notification.find({ user: { $in: users }, type: { $in: ["INSTANT_MATCH", "STATE_GRANT_UPDATE"] }, createdAt: { $gt: new Date(now.getTime() - 2 * NEW_SCHEME_WINDOW) } })
					.select("user createdAt data").lean(),
				this.preferencesFor(users),
			]);
			const told = new Map();
			for (const item of earlier) {
				const entry = told.get(String(item.user)) ?? { schemes: new Set(), last: 0 };
				(item.data?.schemes || []).forEach((id) => entry.schemes.add(String(id)));
				entry.last = Math.max(entry.last, new Date(item.createdAt).getTime());
				told.set(String(item.user), entry);
			}
			await eachLimited(profiles, SENDERS, async (profile) => {
				const known = told.get(String(profile.user)), prefs = choices.get(String(profile.user));
				if (known && now.getTime() - known.last < DAY) return;
				try {
					if (await this.tellAboutNewSchemes(profile, schemes, { prefs, known, now })) alertsGenerated++;
				} catch (error) {
					console.error(`[NotificationService] New match check failed for ${profile.user}:`, error.message);
				}
			});
		});
		return { newSchemes: schemes.length, alertsGenerated };
	}

	async tellAboutNewSchemes(profile, schemes, { prefs, known, now }) {
		if (!prefs.instantMatch && !prefs.newGrantsInState) return null;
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
		if (!fits.length) return null;
		fits.sort((a, b) => b.evaluation.readinessScore - a.evaluation.readinessScore || String(a.scheme.title).localeCompare(String(b.scheme.title)));
		const [first] = fits, one = fits.length === 1, names = fits.slice(0, MAX_NEW_SCHEMES).map(({ scheme }) => scheme.title);
		return this.createNotification(profile.user, {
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
		}, { prefs });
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

	/**
	 * Tells students when a scholarship they saved starts taking applications. It compares what is open now with
	 * who is still waiting, so an opening is caught however it came about and however late it was noticed.
	 */
	async runOpeningCheck(now = new Date()) {
		const schemes = await Scholarship.find({ "publication.state": "published", legacy: { $ne: true } })
			.select("title slug organization amount currentCycle freshness").lean();
		const open = new Map(schemes.filter((scheme) => acceptsApplications(scheme, now)).map((scheme) => [String(scheme._id), scheme]));
		const notOpen = schemes.filter((scheme) => !open.has(String(scheme._id))).map((scheme) => scheme._id);
		await Bookmark.updateMany({ scholarship: { $in: notOpen }, waiting: { $ne: true } }, { $set: { waiting: true } });
		const due = { scholarship: { $in: [...open.values()].map((scheme) => scheme._id) }, waiting: true };
		const students = open.size ? await Bookmark.distinct("user", due) : [];
		let alertsGenerated = 0;
		for (let start = 0; start < students.length; start += 200) {
			const saves = await Bookmark.find({ ...due, user: { $in: students.slice(start, start + 200) } }).lean();
			const waiting = byUser(saves), ids = [...waiting.keys()];
			const [earlier, choices] = await Promise.all([
				Notification.find({ user: { $in: ids }, type: { $in: ["SCHOLARSHIP_OPENED", "DEADLINE_CHANGED"] } }).select("user type scholarship deadline createdAt data").lean(),
				this.preferencesFor(ids),
			]);
			const told = byUser(earlier);
			await eachLimited(ids, SENDERS, async (user) => {
				try {
					const mine = waiting.get(user), found = mine.map((save) => open.get(String(save.scholarship)));
					if (await this.tellAboutOpenings(user, found, { prefs: choices.get(user), earlier: told.get(user) ?? [] })) alertsGenerated++;
					// Only after the alert is stored, so a crash means another try and never a missed opening.
					await Bookmark.updateMany({ _id: { $in: mine.map((save) => save._id) } }, { $set: { waiting: false } });
				} catch (error) {
					console.error(`[NotificationService] Opening alert failed for ${user}:`, error.message);
				}
			});
		}
		return { openSchemes: open.size, alertsGenerated };
	}

	/** One alert for everything that opened, however many: a whole portal often opens on the same day. */
	async tellAboutOpenings(user, schemes, { prefs, earlier }) {
		const keyOf = (scheme) => `${scheme._id}:${new Date(scheme.currentCycle.closesAt).toISOString().slice(0, 10)}`;
		const told = new Set(earlier.flatMap((item) => item.data?.openings ?? []));
		// Extending a closed scholarship opens it again, and the new last date was already sent.
		const extended = (scheme) => earlier.some((item) => item.type === "DEADLINE_CHANGED" && String(item.scholarship) === String(scheme._id)
			&& new Date(item.deadline).getTime() === new Date(scheme.currentCycle.closesAt).getTime() && item.createdAt >= scheme.currentCycle.opensAt);
		const fresh = schemes.filter((scheme) => !told.has(keyOf(scheme)) && !extended(scheme))
			.sort((a, b) => new Date(a.currentCycle.closesAt) - new Date(b.currentCycle.closesAt) || String(a._id).localeCompare(String(b._id)));
		if (!fresh.length) return null;
		const [first] = fresh, one = fresh.length === 1, openings = fresh.map(keyOf), names = fresh.slice(0, MAX_NEW_SCHEMES).map((scheme) => scheme.title);
		const renewal = first.currentCycle.applicationType === "renewal" ? "This is only for students renewing it. " : "";
		return this.createNotification(user, {
			type: "SCHOLARSHIP_OPENED",
			title: one ? `Now open: ${first.title}` : `${fresh.length} scholarships you saved are open`,
			message: one ? `${renewal}The official dates say you can apply until ${indianDate(first.currentCycle.closesAt)}.`
				: `${names.join("; ")}${fresh.length > names.length ? `; and ${fresh.length - names.length} more` : ""}.`,
			priority: "high",
			...(one ? { scholarship: first._id, scholarshipTitle: first.title, deadline: first.currentCycle.closesAt, amount: first.amount?.value, amountPeriod: first.amount?.period } : {}),
			data: {
				openings,
				...(one ? { renewalOnly: Boolean(renewal) } : { topScholarships: fresh.slice(0, MAX_NEW_SCHEMES).map((scheme) => ({
					id: scheme._id, slug: scheme.slug, title: scheme.title, organization: scheme.organization,
					amount: scheme.amount?.value, amountPeriod: scheme.amount?.period, deadline: scheme.currentCycle.closesAt,
				})) }),
			},
			link: one ? scholarshipPath(first) : "/saved",
			dedupKey: `opened:${user}:${openings[0]}`,
		}, { prefs });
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

		const closing = closingScholarships.map((scholarship) => {
			const hours = (new Date(scholarship.deadline).getTime() - now.getTime()) / HOUR;
			return { scholarship, type: hours <= 48 ? "DEADLINE_48_HOURS" : hours <= 180 ? "DEADLINE_7_DAYS" : null };
		}).filter((item) => item.type);

		let alertsGenerated = 0;
		const send = async (pairs) => {
			const keyed = pairs.map(({ user, item }) => ({ user, item, dedupKey: `${item.type.toLowerCase()}:${user}:${item.scholarship._id}:${new Date(item.scholarship.deadline).toISOString().slice(0, 10)}` }));
			const made = await this.alreadyMade(keyed.map((pair) => pair.dedupKey));
			const fresh = keyed.filter((pair) => !made.has(pair.dedupKey));
			if (!fresh.length) return;
			const choices = await this.preferencesFor([...new Set(fresh.map((pair) => pair.user))]);
			await eachLimited(fresh, SENDERS, async ({ user, item: { scholarship, type }, dedupKey }) => {
				try {
					const created = await this.createNotification(user, {
						type,
						title: `${timeLeft(scholarship.deadline, now)}: ${scholarship.title}`,
						message: `The last date to apply is ${indianDate(scholarship.deadline)}. You apply on the official website.`,
						priority: type === "DEADLINE_48_HOURS" ? "urgent" : "high",
						scholarship: scholarship._id,
						scholarshipTitle: scholarship.title,
						deadline: scholarship.deadline,
						amount: scholarship.amount?.value,
						amountPeriod: scholarship.amount?.period,
						evidence: {
							eligibilityReason: "You have bookmarked or matched the criteria for this scheme",
							state: scholarship.state,
							category: scholarship.category,
						},
						link: scholarshipPath(scholarship),
						dedupKey,
					}, { prefs: choices.get(user) });
					if (created) alertsGenerated++;
				} catch (error) {
					// One student's problem must not cost everyone after them their reminder.
					console.error(`[NotificationService] Deadline alert failed for ${user}:`, error.message);
				}
			});
		};
		// Saved schemes first, then everyone whose details fit. An alert made in the first pass is found and skipped in the second.
		const byId = new Map(closing.map((item) => [String(item.scholarship._id), item]));
		await inBatches(Bookmark, { scholarship: { $in: closing.map((item) => item.scholarship._id) } }, (bookmarks) =>
			send(bookmarks.map((bookmark) => ({ user: String(bookmark.user), item: byId.get(String(bookmark.scholarship)) }))));
		await inBatches(UserProfile, {}, (profiles) =>
			send(profiles.flatMap((profile) => closing.filter((item) => evaluateEligibility(profile, item.scholarship).isEligible).map((item) => ({ user: String(profile.user), item })))));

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
		if (!activeScholarships.length) return { digestsSent: 0, weekIdentifier };

		const pick = (scheme, readinessScore) => ({
			id: scheme._id, slug: scheme.slug, title: scheme.title, organization: scheme.organization,
			amount: scheme.amount?.value, amountPeriod: scheme.amount?.period, deadline: scheme.deadline, readinessScore,
		});
		const popular = activeScholarships.filter((scheme) => scheme.popular || scheme.verified).slice(0, 4).map((scheme) => pick(scheme, 75));
		const keyFor = (student) => `weekly_digest:${student._id}:${weekIdentifier}`;
		let digestsSent = 0;
		await inBatches(User, { role: "student" }, async (students) => {
			const made = await this.alreadyMade(students.map(keyFor)), waiting = students.filter((student) => !made.has(keyFor(student)));
			if (!waiting.length) return;
			const ids = waiting.map((student) => student._id);
			const [profiles, choices] = await Promise.all([UserProfile.find({ user: { $in: ids } }).lean(), this.preferencesFor(ids)]);
			const profileOf = new Map(profiles.map((profile) => [String(profile.user), profile]));
			await eachLimited(waiting, SENDERS, async (student) => {
				try {
					const prefs = choices.get(String(student._id)), profile = profileOf.get(String(student._id));
					if (!prefs.weeklyDigest) return;
					const topPicks = profile ? activeScholarships.map((scheme) => ({ scheme, result: evaluateEligibility(profile, scheme) }))
						.filter(({ result }) => result.isEligible).map(({ scheme, result }) => pick(scheme, result.readinessScore || 80))
						.sort((a, b) => b.readinessScore - a.readinessScore).slice(0, 4) : popular;
					if (!topPicks.length) return;
					const created = await this.createNotification(student._id, {
						type: "WEEKLY_DIGEST",
						title: "Your Monday Scholarship Digest",
						message: profile ? `${topPicks.length} open ${topPicks.length === 1 ? "scholarship fits" : "scholarships fit"} your details this week.` : `${topPicks.length} open ${topPicks.length === 1 ? "scholarship" : "scholarships"} to look at this week. Add your details and we’ll pick ones that fit you.`,
						priority: "low",
						data: { topScholarships: topPicks, personalized: Boolean(profile), week: weekIdentifier },
						link: "/scholarships",
						dedupKey: keyFor(student),
					}, { prefs });
					if (created) digestsSent++;
				} catch (error) {
					console.error(`[NotificationService] Digest error for user ${student._id}:`, error.message);
				}
			});
		}, { select: "_id" });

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
