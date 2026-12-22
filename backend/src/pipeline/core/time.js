
const IST_OFFSET_MINUTES = 330;
const DATE_RE = /^(\d{2})[-/](\d{2})[-/](\d{4})$/;

function istToUtc(year, month, day, h, m, s, ms) {
	const utcMs = Date.UTC(year, month - 1, day, h, m, s, ms) - IST_OFFSET_MINUTES * 60 * 1000;
	return new Date(utcMs);
}

export function parseOfficialDate(raw, { endOfDay = false } = {}) {
	if (raw === null || raw === undefined) return null;
	const match = String(raw).trim().match(DATE_RE);
	if (!match) return null;
	const day = Number(match[1]);
	const month = Number(match[2]);
	const year = Number(match[3]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;

	const probe = new Date(Date.UTC(year, month - 1, day));
	if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
		return null;
	}
	return endOfDay ? istToUtc(year, month, day, 23, 59, 59, 999) : istToUtc(year, month, day, 0, 0, 0, 0);
}

export function normalizeAcademicYear(raw) {
	if (!raw) return null;
	const match = String(raw).match(/(20\d{2})\s*[-–—/]\s*(\d{4}|\d{2})(?!\d)/);
	if (!match) return null;
	const start = Number(match[1]);
	const endRaw = match[2];
	const end = endRaw.length === 4 ? Number(endRaw) : Math.floor(start / 100) * 100 + Number(endRaw);
	if (end !== start + 1) return null;
	return `${start}-${String(end).slice(-2)}`;
}

export function findStatedAcademicYear(text) {
	if (!text) return null;
	const match = String(text).match(/(?:Academic\s+Year|\bAY)\s*[:\-]?\s*(20\d{2}\s*[-–—]\s*\d{2,4})/i);
	return match ? normalizeAcademicYear(match[1]) : null;
}

export function academicYearStart(ay) {
	const normalized = normalizeAcademicYear(ay);
	return normalized ? Number(normalized.slice(0, 4)) : /^20\d{2}$/.test(String(ay)) ? Number(ay) : null;
}

export function isWithinAcademicYearWindow(date, ay) {
	const start = academicYearStart(ay);
	if (!start || !(date instanceof Date) || Number.isNaN(date.getTime())) return false;
	const windowStart = istToUtc(start, 1, 1, 0, 0, 0, 0);
	const windowEnd = istToUtc(start + (/^20\d{2}$/.test(String(ay)) ? 0 : 1), 12, 31, 23, 59, 59, 999);
	return date >= windowStart && date <= windowEnd;
}

export function formatIstDate(date) {
	if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
	const ist = new Date(date.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
	const dd = String(ist.getUTCDate()).padStart(2, "0");
	const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
	return `${dd}-${mm}-${ist.getUTCFullYear()}`;
}

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
