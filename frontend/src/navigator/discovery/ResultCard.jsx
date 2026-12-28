import { ArrowUpRight, Bookmark, BookmarkCheck, CalendarDays, CalendarRange, Check, ChevronDown, CircleCheck, CircleHelp, CircleX, IndianRupee, MapPin, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { applyText, CHECK_TEXT, checkGroups, checkTally, deadlineParts, hostOf, lapsedText, roundText, safeLink, scopeText, shortDate, STATUS_LABELS } from "./discoveryResults";

const ICONS = { eligible: CircleCheck, needs_info: CircleHelp, ineligible: CircleX };
export function StatusBadge({ status }) {
	const Icon = ICONS[status];
	return <span className={`dsc-status is-${status}`}><Icon size={15} aria-hidden="true" /> {STATUS_LABELS[status]}</span>;
}

export function CheckIcon({ status }) {
	const Icon = { passed: Check, failed: X, unknown: CircleHelp }[status];
	return <span className={`dsc-mark is-${status}`}><Icon size={13} aria-hidden="true" /><span className="nvd-sr">{CHECK_TEXT[status]}: </span></span>;
}

/** One pip for each condition read, with the same counts in words. */
export function ConditionMeter({ item }) {
	const { passed, unknown, failed } = checkTally(item), silent = item.eligibility.status === "ineligible" ? 0 : item.eligibility.notStated?.length ?? 0;
	const words = [passed && `${passed} met`, unknown && `${unknown} to confirm`, failed && `${failed} not met`, silent && `${silent} not stated`].filter(Boolean);
	if (!words.length) return null;
	return (
		<div className="dsc-meter">
			<span aria-hidden="true">{[["passed", passed], ["unknown", unknown], ["failed", failed], ["silent", silent]].flatMap(([status, count]) => Array.from({ length: count }, (_, index) => <i key={status + index} className={`is-${status}`} />))}</span>
			<p>{words.join(", ")}</p>
		</div>
	);
}

export const RENEWAL_NOTE = "This round is for renewals only, so you need to hold this scholarship already.";

export default function ResultCard({ item, saved, saving, onSave, compared, compareFull, onCompare, onOpen }) {
	const link = safeLink(item.source.applyUrl), name = item.title, phase = item.cycle?.phase, source = safeLink(item.source.verification?.url), silent = item.eligibility.notStated ?? [];
	const { status, summary } = item.eligibility, lapsed = lapsedText(item), deadline = deadlineParts(item.deadline), groups = checkGroups(item), quiet = status !== "ineligible" && silent.length > 0;
	return (
		<article className={`dsc-card is-${status}${lapsed ? " is-lapsed" : ""}`} aria-labelledby={`dsc-title-${item.id}`}>
			<div className="dsc-card-top">
				<StatusBadge status={status} />
				{lapsed && <span className="dsc-lapsed">{lapsed}</span>}
				<button type="button" className="dsc-save" onClick={onSave} disabled={saving} aria-pressed={saved} aria-label={`${saved ? "Remove from saved" : "Save"}: ${name}`} title={saved ? "Saved" : "Save"}>{saved ? <BookmarkCheck size={19} aria-hidden="true" /> : <Bookmark size={19} aria-hidden="true" />}</button>
			</div>
			<div className="dsc-card-name">
				<h3 id={`dsc-title-${item.id}`}><button type="button" onClick={onOpen}>{name}</button></h3>
				{item.englishSummary && <p className="dsc-english">{item.englishSummary}</p>}
				<p className="dsc-provider">{item.providerEnglish ?? item.provider} · {item.providerType}{item.benefit ? ` · ${item.benefit}` : ""}</p>
			</div>

			<dl className="dsc-stub">
				<div className="is-amount"><dt><IndianRupee size={13} aria-hidden="true" /> Amount</dt><dd className={item.amount ? "dsc-amount" : "is-missing"}>{item.amount?.display ?? "Not stated"}{item.amount?.frequency && !/ a (?:year|month)/.test(item.amount.display) && <small>{item.amount.frequency}</small>}</dd></div>
				<div><dt><CalendarDays size={13} aria-hidden="true" /> Deadline</dt><dd className={`is-${item.deadline.status}`}>{deadline.text}{deadline.left && <span className="dsc-left">{deadline.left}</span>}</dd></div>
				{item.cycle && <div><dt><CalendarRange size={13} aria-hidden="true" /> Session</dt><dd className={`is-round-${phase}`}>{roundText(item.cycle)}</dd></div>}
				<div><dt><MapPin size={13} aria-hidden="true" /> Where</dt><dd>{scopeText(item)}</dd></div>
			</dl>

			<div className="dsc-card-body">
				{phase && ["previous", "undated", "closed"].includes(phase) && <p className="dsc-round-note">{item.cycle.notice}</p>}
				{item.deadline.renewalOnly && <p className="dsc-round-note"><TriangleAlert size={16} aria-hidden="true" /> {RENEWAL_NOTE}</p>}
				<p className="dsc-summary">{summary}</p>
				<ConditionMeter item={item} />
				{(groups.length > 0 || quiet) && (
					<details className="dsc-why">
						<summary>See why, point by point <ChevronDown className="dsc-turn" size={16} aria-hidden="true" /></summary>
						{groups.map(([title, entries]) => <div className="dsc-reason-group" key={title}><h4>{title}</h4><ul className="dsc-reasons">{entries.map((entry, index) => <li key={index}><CheckIcon status={entry.status} /><span>{entry.requirement}{entry.status === "unknown" && entry.reason && <small>{entry.reason}</small>}</span></li>)}</ul></div>)}
						{quiet && <p className="dsc-silent">The listing doesn’t give the {silent.join(", ").replace(/, ([^,]*)$/, " or $1")}. Check these on the official page.</p>}
					</details>
				)}
			</div>

			<div className="dsc-card-foot">
				<div className="dsc-card-actions">
					<button type="button" className="dsc-go" onClick={onOpen} aria-label={`View details of ${name}`}>View details</button>
					{link && <a className="dsc-soft" href={link} target="_blank" rel="noreferrer" aria-label={`${applyText(item)} for ${name}, opens in a new tab`}>{applyText(item)} <ArrowUpRight size={16} aria-hidden="true" /></a>}
					<label className={`dsc-pick${!compared && compareFull ? " is-disabled" : ""}`}><input type="checkbox" checked={compared} disabled={!compared && compareFull} onChange={onCompare} aria-label={`Compare ${name}`} /> Compare</label>
				</div>
				{source && <p className="dsc-verified"><ShieldCheck size={14} aria-hidden="true" /><span>Read from <a href={source} target="_blank" rel="noreferrer">{hostOf(source)}</a>{item.source.verification.checkedAt ? ` on ${shortDate(item.source.verification.checkedAt)}` : ""}</span></p>}
			</div>
		</article>
	);
}
