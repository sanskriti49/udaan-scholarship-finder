import { DAY_MS, HOUR_MS, formatIstDate } from "./time.js";

export function computeStatus(record, now = new Date(), { closingSoonDays = 7 } = {}) {
	const nowMs = now.getTime();
	const cycle = record?.currentCycle || null;
	const freshness = record?.freshness || {};
	const staleAfterMs = (freshness.staleAfterHours ?? 72) * HOUR_MS;
	const lastVerified = freshness.lastVerifiedAt ? new Date(freshness.lastVerifiedAt).getTime() : null;
	const stale = lastVerified === null || nowMs - lastVerified > staleAfterMs;

	const result = (status, reason) => ({
		status,
		reason,
		stale,
		lastVerifiedAt: freshness.lastVerifiedAt || null,
		computedAt: now,
	});

	if (!cycle) return result("unknown", "Udaan has no recorded application window for this scheme. Check the official portal for current dates.");

	const opensAt = cycle.opensAt ? new Date(cycle.opensAt).getTime() : null;
	const closesAt = cycle.closesAt ? new Date(cycle.closesAt).getTime() : null;
	const latestClose = cycle.latestPossibleClosesAt ? new Date(cycle.latestPossibleClosesAt).getTime() : null;
	const ay = cycle.academicYear ? ` for ${cycle.academicYear.includes("-") ? "AY " : ""}${cycle.academicYear}` : "";
	const renewal = cycle.applicationType === "renewal" ? " (renewal applications only)" : "";

	if (closesAt !== null && nowMs > closesAt) {
		if (latestClose !== null && nowMs <= latestClose) {
			return result(
				"unknown",
				`Official sources disagree on the closing date${ay}: ${formatIstDate(new Date(closesAt))} vs ${formatIstDate(new Date(latestClose))}. Check the portal.`,
			);
		}
		return result("closed", `Applications${ay}${renewal} closed on ${formatIstDate(new Date(closesAt))}.`);
	}
	if (opensAt !== null && nowMs < opensAt) {
		return result("upcoming", `Applications${ay}${renewal} open on ${formatIstDate(new Date(opensAt))}.`);
	}
	if (opensAt === null) {
		return result("unknown", "Udaan has no recorded official opening date. Check the provider's current instructions.");
	}
	if (closesAt === null) {
		return result("unknown", `Recorded opening date: ${formatIstDate(new Date(opensAt))}; Udaan has no recorded official closing date.`);
	}
	const remaining = closesAt - nowMs;
	if (remaining <= closingSoonDays * DAY_MS) {
		return result("closing_soon", `Applications${ay}${renewal} close on ${formatIstDate(new Date(closesAt))}.`);
	}
	return result("open", `Applications${ay}${renewal} are open until ${formatIstDate(new Date(closesAt))}.`);
}

/** Whether students can apply now, going by the recorded official dates. */
export const acceptsApplications = (record, now = new Date()) => ["open", "closing_soon"].includes(computeStatus(record, now).status);

export function sortDeadline(cycle) {
	return cycle?.closesAt ? new Date(cycle.closesAt) : null;
}
