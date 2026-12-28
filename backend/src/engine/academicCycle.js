/**
 * Which academic session a listing belongs to, and whether it can be applied to now.
 *
 * The current session is always worked out from the clock. A listing's own session comes from
 * its recorded application window first, then from the year in its official title, because many
 * portals leave an old notice online ("... Scheme 2024") long after that round has ended.
 */
import { computeStatus } from '../pipeline/core/status.js';
import { academicYearStart } from '../pipeline/core/time.js';

/** Indian sessions begin in June or July, and that is when the new round of notices starts. */
const SESSION_START_MONTH = 6;
const IST_OFFSET_MS = 330 * 60 * 1000;

export const sessionLabel = start => `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
export function currentSession(now = new Date()) {
	const ist = new Date(now.getTime() + IST_OFFSET_MS);
	const start = ist.getUTCMonth() + 1 >= SESSION_START_MONTH ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
	return { start, label: sessionLabel(start) };
}

/** Years that date something other than an edition: "Rules 2016", "Vision 2047", "since 2008". */
const NOT_AN_EDITION = /(?:\b(?:vision|act|rules?|niyamawali|policy|since|estd?\.?|established|founded|mission)\b[\s,.(@-]*|@\s*)$/iu;

/** The latest session named in a title, or null. A multi-year range counts up to its last session. */
export function editionInTitle(text, now = new Date()) {
	const value = String(text ?? '').normalize('NFKC'), latest = currentSession(now).start + 2, found = [];
	for (const match of value.matchAll(/(?<![\d,.₹])(20\d{2})(?:\s*[-–—/]\s*(20\d{2}|\d{2})(?!\d))?(?![\d,])/gu)) {
		if (NOT_AN_EDITION.test(value.slice(0, match.index))) continue;
		const start = Number(match[1]), end = match[2] ? (match[2].length === 4 ? Number(match[2]) : Math.floor(start / 100) * 100 + Number(match[2])) : null;
		const session = end !== null && end > start ? end - 1 : start;
		if (session <= latest) found.push({ start: session, label: end !== null && end === start + 1 ? sessionLabel(start) : end !== null && end > start ? `${start}-${end}` : String(start) });
	}
	return found.sort((a, b) => b.start - a.start)[0] ?? null;
}

function recordedSession(scheme) {
	const cycle = scheme.currentCycle;
	if (!cycle) return null;
	const stated = academicYearStart(cycle.academicYear);
	if (stated) return { start: stated, label: String(cycle.academicYear) };
	const date = cycle.closesAt ?? cycle.opensAt, time = date ? new Date(date) : null;
	return time && Number.isFinite(time.getTime()) ? currentSession(time) : null;
}

export const AVAILABLE_PHASES = ['open', 'upcoming', 'announced', 'undated'];
/**
 * @returns phase:
 *   open       the recorded window is open now
 *   upcoming   the recorded window opens later
 *   announced  listed for the current session, but its dates are not confirmed
 *   undated    nothing says which session it belongs to
 *   closed     this session's window has ended
 *   previous   only an older edition is on record
 */
export function assessCycle(scheme, now = new Date()) {
	const current = currentSession(now), window = computeStatus(scheme, now);
	const recorded = recordedSession(scheme);
	const titled = [scheme.title, scheme.officialTitle].map(text => editionInTitle(text, now)).filter(Boolean).sort((a, b) => b.start - a.start)[0] ?? null;
	const session = recorded ?? titled;
	// Sources that disagree about a date leave it open, unless even the latest one has passed.
	const disputed = Boolean(scheme.currentCycle?.hasConflict || scheme.currentCycle?.conflicts?.length) && !scheme.currentCycle.latestPossibleClosesAt;
	const older = session !== null && session.start < current.start;
	const phase = ['open', 'closing_soon'].includes(window.status) ? 'open' : window.status === 'upcoming' ? 'upcoming'
		: older ? 'previous' : window.status === 'closed' && !disputed ? 'closed' : session ? 'announced' : 'undated';
	const notice = {
		open: window.reason, upcoming: window.reason, closed: window.reason,
		announced: scheme.currentCycle?.closesAt || scheme.currentCycle?.opensAt ? window.reason : `Listed for ${session?.label}, but the official page Udaan read does not give application dates.`,
		undated: `Udaan has not found a ${current.label} notification for this scheme. Confirm on the official page that it is open.`,
		previous: `No ${current.label} notification is on record. The latest edition Udaan has is ${session?.label}.`,
	}[phase];
	return { phase, available: AVAILABLE_PHASES.includes(phase), session: session?.label ?? null, currentSession: current.label,
		basis: recorded ? 'application_window' : titled ? 'official_title' : null, notice,
		renewalOnly: scheme.currentCycle?.applicationType === 'renewal' };
}
