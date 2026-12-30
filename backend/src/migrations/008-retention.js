import AccountToken from "../models/AccountToken.js";
import AdminReviewDigest from "../models/AdminReviewDigest.js";
import CrawlRun from "../models/CrawlRun.js";
import EligibilityAlertDelivery from "../models/EligibilityAlertDelivery.js";
import Notification from "../models/Notification.js";
import NotificationLog from "../models/NotificationLog.js";
import Session from "../models/Session.js";

export const id = "008-retention";

/** MongoDB deletes expired rows by itself once these indexes exist. Scholarships, their versions and their evidence are not touched. */
export async function up({ db, log = console.log }) {
	const created = [];
	for (const { modelName, collection, schema } of [Session, AccountToken, Notification, NotificationLog, CrawlRun, AdminReviewDigest, EligibilityAlertDelivery]) {
		const target = db.collection(collection.collectionName);
		for (const [key, { expireAfterSeconds }] of schema.indexes()) {
			if (expireAfterSeconds === undefined) continue;
			await target.createIndex(key, { expireAfterSeconds });
			created.push(modelName);
		}
	}
	// The new index sorts both ways, so the older one only costs space.
	const logs = db.collection(NotificationLog.collection.collectionName);
	if ((await logs.indexes()).some((index) => index.name === "createdAt_-1")) await logs.dropIndex("createdAt_-1");
	log(`[${id}] old rows now expire in ${created.join(", ")}`);
	return { created };
}
