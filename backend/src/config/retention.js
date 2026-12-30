const DAY = 24 * 60 * 60;

/** Seconds that history is kept. MongoDB removes older rows itself, so this works even while the server sleeps. */
export const KEEP_SECONDS = {
	/** Longer than any alert can repeat: the row is also what stops the same reminder being sent twice. */
	notifications: 180 * DAY,
	/** Holds email addresses, so it goes sooner. */
	emailLog: 90 * DAY,
	crawlRuns: 90 * DAY,
	adminDigests: 180 * DAY,
	/** Outlives the alert it belongs to, so a late retry cannot send it again. */
	alertReceipts: 365 * DAY,
};
