const HOUR = 36e5, DAY = 24 * HOUR;
const INDIA = "Asia/Kolkata";

const dayNumber = (value) => {
	const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: INDIA }).format(value).split("-").map(Number);
	return Date.UTC(year, month - 1, day) / DAY;
};

/** The last date as a student in India reads it, whatever time zone the server runs in. */
export function indianDate(value) {
	return new Date(value).toLocaleDateString("en-IN", { timeZone: INDIA, day: "numeric", month: "long", year: "numeric" });
}

/** The weekday in India: 0 is Sunday. */
export const indianWeekday = (value) => (dayNumber(value) + 4) % 7;

/** Says how long is really left, not which reminder happened to be sent. */
export function timeLeft(deadline, now = new Date()) {
	const days = dayNumber(new Date(deadline)) - dayNumber(now);
	if (days <= 0) return "Closes today";
	if (days === 1) return "Closes tomorrow";
	return `${days} days left`;
}

export const within48Hours = (deadline, now = new Date()) => new Date(deadline).getTime() - now.getTime() <= 48 * HOUR;
