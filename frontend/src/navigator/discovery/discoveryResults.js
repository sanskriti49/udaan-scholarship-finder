/** Filtering, sorting and comparing search results. Pure functions, so every rule is testable. */
export const VIEWS = [
	["matches", "Worth checking"], ["eligible", "Eligible"], ["needs_info", "Potentially eligible"], ["past", "Closed or not confirmed"], ["ineligible", "Not eligible"],
];
export const STATUS_LABELS = { eligible: "Eligible", needs_info: "Potentially eligible", ineligible: "Not eligible" };
export const SORTS = [
	["match", "Best match"], ["deadline", "Closing soonest"], ["amount", "Highest amount"], ["checked", "Recently checked"], ["name", "Name"],
];
export const AMOUNTS = [["10000", "₹10,000 or more"], ["25000", "₹25,000 or more"], ["50000", "₹50,000 or more"], ["100000", "₹1 lakh or more"]];
export const DEADLINES = [["open", "Open now"], ["month", "Closes within 30 days"], ["upcoming", "Opens soon"], ["unknown", "Dates not confirmed"], ["closed", "Closed"]];
export const NO_FILTERS = Object.freeze({ query: "", level: "", state: "", type: "", amount: "", deadline: "", hideClosed: false, onlyStated: false });
export const COMPARE_LIMIT = 3;

const fold = (value) => String(value ?? "").normalize("NFKC").toLowerCase();
export const yearlyAmount = (item) => item.amount?.yearly ?? item.amount?.max ?? item.amount?.min ?? null;
const isOpen = (item) => ["open", "closing_soon"].includes(item.deadline.status);

/** `null` means the listing does not say; the caller decides whether to keep it. */
const TESTS = {
	level: (item, value) => (item.levels ? item.levels.includes(value) : null),
	state: (item, value) => (value === "national" ? !item.states : (item.states?.includes(value) ?? false)),
	type: (item, value) => item.providerType === value,
	amount: (item, value) => { const amount = yearlyAmount(item); return amount === null ? null : amount >= Number(value); },
	deadline: (item, value) => {
		if (value === "open") return isOpen(item);
		if (value === "month") return isOpen(item) && item.deadline.daysLeft !== null && item.deadline.daysLeft <= 30;
		return item.deadline.status === value;
	},
};
/** Searches saved before sessions were checked have no verdict on this, and are shown as they were. */
const putForward = (item) => item.recommended !== false;
const inView = (item, view) => {
	if (view === "ineligible") return item.eligibility.status === "ineligible";
	if (item.eligibility.status === "ineligible") return false;
	return view === "past" ? !putForward(item) : putForward(item) && (view === "matches" || item.eligibility.status === view);
};
/** Schemes that fit what the applicant said, and those kept for a group they have not said they belong to. */
export const splitByCertainty = (items) => ({ fits: items.filter((item) => !item.match?.dependsOn?.length), depends: items.filter((item) => item.match?.dependsOn?.length) });

export const sessionText = (label) => (label ? String(label).replace("-", "–") : null);
/** Which round a listing is for, in a few words. */
export function roundText(cycle) {
	if (!cycle) return null;
	const session = sessionText(cycle.session), current = sessionText(cycle.currentSession);
	return { open: `${session}, open now`, upcoming: `${session}, opening soon`, announced: `${session}, dates not confirmed`, closed: `${session}, closed`, previous: `No ${current} notice. Last listed for ${session}`, undated: `No ${current} notice found yet` }[cycle.phase];
}
/** The words on the button that leaves Udaan say what the student will find there. */
export function applyText(item) {
	const { apply } = item.source, phase = item.cycle?.phase;
	if (phase === "closed" || phase === "previous" || item.deadline.status === "closed") return "Official page";
	return apply?.kind === "portal" ? "Official portal" : phase === "open" ? "Apply" : "Official site";
}

export function matchesQuery(item, query) {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (!words.length) return true;
	const text = fold([item.title, item.englishSummary, item.provider, item.providerEnglish, item.providerType, item.benefit, item.description, ...(item.states ?? []), ...item.alternates.map((other) => other.title)].join(" "));
	return words.every((word) => text.includes(word));
}

/** Results for one view, and how many more were kept out only because the listing is silent. */
export function filterResults(results, filters, view = "matches") {
	const active = Object.keys(TESTS).filter((key) => filters[key]);
	const shown = [], unstated = [];
	for (const item of results) {
		if (!inView(item, view) || !matchesQuery(item, filters.query) || (filters.hideClosed && item.deadline.status === "closed")) continue;
		const outcomes = active.map((key) => TESTS[key](item, filters[key]));
		if (outcomes.includes(false)) continue;
		if (outcomes.includes(null)) unstated.push(item); else shown.push(item);
	}
	return { shown: filters.onlyStated ? shown : results.filter((item) => shown.includes(item) || unstated.includes(item)), unstated: unstated.length };
}

export const viewCounts = (results, filters) => Object.fromEntries(VIEWS.map(([view]) => [view, filterResults(results, filters, view).shown.length]));
export const activeFilters = (filters) => Object.keys(NO_FILTERS).filter((key) => key !== "query" && key !== "onlyStated" && Boolean(filters[key]));

/** Unknown dates and amounts always sort last, never as zero. */
export function sortResults(results, sort) {
	if (sort === "match") return results;
	const last = (value) => (value === null || value === undefined || Number.isNaN(value) ? Infinity : value);
	const time = (value) => (value ? new Date(value).getTime() : null);
	const keys = {
		deadline: (item) => (item.deadline.status === "closed" ? [2, 0] : isOpen(item) && item.deadline.closesAt ? [0, time(item.deadline.closesAt)] : [1, last(time(item.deadline.opensAt))]),
		amount: (item) => { const amount = yearlyAmount(item); return [0, amount === null ? Infinity : -amount]; },
		checked: (item) => { const checked = time(item.source.verifiedAt); return [0, checked === null ? Infinity : -checked]; },
	};
	if (sort === "name") return [...results].sort((a, b) => (a.englishSummary ?? a.title).localeCompare(b.englishSummary ?? b.title));
	const key = keys[sort];
	return key ? results.map((item, index) => [key(item), index, item]).sort(([a, i], [b, j]) => a[0] - b[0] || (a[1] === b[1] ? 0 : a[1] - b[1]) || i - j).map(([, , item]) => item) : results;
}

/** Filter choices that would return something, with their counts. */
export function facets(results) {
	const count = (values) => { const totals = new Map(); for (const value of values) totals.set(value, (totals.get(value) ?? 0) + 1); return totals; };
	return {
		level: count(results.flatMap((item) => item.levels ?? [])),
		state: count(results.flatMap((item) => (item.states?.length ? item.states : ["national"]))),
		type: count(results.map((item) => item.providerType)),
		deadline: new Map(DEADLINES.map(([value]) => [value, results.filter((item) => TESTS.deadline(item, value)).length])),
		amount: new Map(AMOUNTS.map(([value]) => [value, results.filter((item) => TESTS.amount(item, value) === true).length])),
	};
}

export const scopeText = (item) => (item.states?.length ? (item.states.length > 3 ? `${item.states.length} states` : item.states.join(", ")) : "All India or not stated");
const check = (item, field) => item.eligibility.checks.filter((entry) => entry.field === field).map((entry) => ({ text: entry.requirement, status: entry.status }));

/** Side-by-side rows. A condition appears when at least one scheme states it. */
export function comparisonRows(items, levelLabel = (value) => value) {
	const row = (label, read) => ({ label, cells: items.map(read) });
	const rows = [
		row("Eligibility", (item) => [{ text: STATUS_LABELS[item.eligibility.status], status: { eligible: "passed", ineligible: "failed" }[item.eligibility.status] ?? "unknown" }]),
		row("Amount", (item) => [{ text: item.amount?.display ?? "Not stated in the listing" }]),
		row("Session", (item) => [{ text: roundText(item.cycle) ?? "Not recorded" }]),
		row("Deadline", (item) => [{ text: deadlineText(item.deadline) }]),
		row("Provider", (item) => [{ text: `${item.providerEnglish ?? item.provider} (${item.providerType})` }]),
		row("Where", (item) => [{ text: scopeText(item) }]),
		row("Study level", (item) => [{ text: item.levels?.map(levelLabel).join(", ") ?? "Not stated" }]),
	];
	const fields = new Map(items.flatMap((item) => item.eligibility.checks.map((entry) => [entry.field, entry.name])));
	for (const [field, name] of fields) if (!["state", "educationLevel"].includes(field)) rows.push(row(name, (item) => { const found = check(item, field); return found.length ? found : [{ text: "No condition found" }]; }));
	rows.push(row("Documents", (item) => [{ text: item.documents.length ? item.documents.slice(0, 6).map((entry) => entry.name).join(", ") : "Not listed" }]));
	return rows;
}

/** The deadline as a date and, when it is near, how long is left. */
export function deadlineParts(deadline) {
	const { daysLeft } = deadline;
	if (daysLeft !== null && deadline.closesAt) return { text: `Closes ${shortDate(deadline.closesAt)}`, left: daysLeft > 60 ? null : daysLeft === 0 ? "today" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} left` };
	if (deadline.status === "closed" && deadline.closesAt) return { text: `Closed ${shortDate(deadline.closesAt)}`, left: null };
	if (deadline.status === "upcoming" && deadline.opensAt) return { text: `Opens ${shortDate(deadline.opensAt)}`, left: null };
	return { text: deadline.label, left: null };
}
export function deadlineText(deadline) {
	const { text, left } = deadlineParts(deadline);
	return left ? `${text} (${left})` : text;
}

/** A round that cannot be applied for, or that nobody has announced, is marked as such whatever the eligibility verdict. */
export function lapsedText(item) {
	const phase = item.cycle?.phase;
	if (phase === "previous" || phase === "undated") return "No current notice";
	return phase === "closed" || item.deadline.status === "closed" ? "Closed" : null;
}
/** How many conditions are met, open or not met. */
export function checkTally(item) {
	const count = (status) => item.eligibility.checks.filter((entry) => entry.status === status).length;
	return { passed: count("passed"), unknown: count("unknown"), failed: count("failed") };
}

/** The checks worth reading first, under the question each one answers. */
export function checkGroups(item, limit = 3) {
	const { status, checks } = item.eligibility, of = (value) => checks.filter((entry) => entry.status === value).slice(0, limit);
	return [
		...(status === "ineligible" ? [["Why it doesn’t fit", of("failed")]] : []),
		["Why you may qualify", status === "ineligible" ? [] : of("passed")],
		["Still to confirm", status === "ineligible" ? [] : of("unknown")],
	].filter(([, entries]) => entries.length);
}
export const CHECK_TEXT = { passed: "Met", failed: "Not met", unknown: "To confirm" };

export const safeLink = (value) => { try { const url = new URL(value); return ["https:", "http:"].includes(url.protocol) ? url.href : null; } catch { return null; } };
export const hostOf = (value) => { try { return new URL(value).hostname.replace(/^www\./, ""); } catch { return ""; } };
export const shortDate = (value) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null);

/** Folds stream events into what the progress view shows. */
export const STAGES = [["understand", "Reading your details"], ["search", "Searching the catalogue"], ["read", "Reading official conditions"], ["check", "Checking you against each one"], ["rank", "Ordering the results"]];
export const NO_PROGRESS = Object.freeze({ stage: "understand", lanes: [], done: 0, total: 0, widening: false });
export function advanceProgress(progress, event) {
	const index = (stage) => STAGES.findIndex(([key]) => key === stage);
	if (index(event.stage) < 0) return progress;
	const next = { ...progress, stage: event.status === "widening" || index(event.stage) > index(progress.stage) ? event.stage : progress.stage };
	if (event.status === "widening") next.widening = true;
	if (event.stage === "search" && event.lane) next.lanes = [...progress.lanes.filter((lane) => lane.id !== event.lane), { id: event.lane, label: event.label, found: event.found, failed: event.failed === true }];
	if (event.stage === "read" || event.stage === "check") Object.assign(next, { done: event.done ?? 0, total: event.total ?? progress.total });
	return next;
}
