import { ArrowUpRight, Bookmark, BookmarkCheck, Building2, CalendarDays, Check, CircleCheck, CircleHelp, CircleX, IndianRupee, MapPin, X } from "lucide-react";
import { CHECK_TEXT, deadlineText, keyChecks, safeLink, scopeText, STATUS_LABELS } from "./discoveryResults";

const ICONS = { eligible: CircleCheck, needs_info: CircleHelp, ineligible: CircleX };
export function StatusBadge({ status }) {
	const Icon = ICONS[status];
	return <span className={`dsc-status is-${status}`}><Icon size={15} aria-hidden="true" /> {STATUS_LABELS[status]}</span>;
}

export function CheckIcon({ status }) {
	const Icon = { passed: Check, failed: X, unknown: CircleHelp }[status];
	return <span className={`dsc-mark is-${status}`}><Icon size={13} aria-hidden="true" /><span className="nvd-sr">{CHECK_TEXT[status]}: </span></span>;
}

export default function ResultCard({ item, saved, saving, onSave, compared, compareFull, onCompare, onOpen }) {
	const link = safeLink(item.source.applyUrl), closed = item.deadline.status === "closed", name = item.title;
	return (
		<article className={`dsc-card is-${item.eligibility.status}`} aria-labelledby={`dsc-title-${item.id}`}>
			<div className="dsc-card-main">
				<div className="dsc-card-top"><StatusBadge status={item.eligibility.status} />{item.benefit && <span className="dsc-tag">{item.benefit}</span>}</div>
				<h3 id={`dsc-title-${item.id}`}><button type="button" onClick={onOpen}>{name}</button></h3>
				{item.englishSummary && <p className="dsc-english">{item.englishSummary}</p>}
				<p className="dsc-provider"><Building2 size={15} aria-hidden="true" /><span>{item.providerEnglish ?? item.provider} · {item.providerType}</span></p>
				<p className="dsc-summary">{item.eligibility.summary}</p>
				{item.eligibility.checks.length > 0 && <ul className="dsc-reasons">{keyChecks(item).map((entry, index) => <li key={index}><CheckIcon status={entry.status} />{entry.requirement}</li>)}</ul>}
			</div>
			<div className="dsc-card-side">
				<dl>
					<div><dt><IndianRupee size={14} aria-hidden="true" /> Amount</dt><dd className={item.amount ? "dsc-amount" : "is-missing"}>{item.amount?.display ?? "Not stated"}</dd></div>
					<div><dt><CalendarDays size={14} aria-hidden="true" /> Deadline</dt><dd className={`is-${item.deadline.status}`}>{deadlineText(item.deadline)}</dd></div>
					<div><dt><MapPin size={14} aria-hidden="true" /> Where</dt><dd>{scopeText(item)}</dd></div>
				</dl>
				<div className="dsc-card-actions">
					<button type="button" className="nv-button dsc-primary" onClick={onOpen} aria-label={`View details of ${name}`}>View details</button>
					{link && <a className="nv-button nv-button-paper" href={link} target="_blank" rel="noreferrer" aria-label={`${closed ? "Official page" : "Official site"} for ${name}, opens in a new tab`}>{closed ? "Official page" : "Official site"} <ArrowUpRight size={16} aria-hidden="true" /></a>}
				</div>
				<div className="dsc-card-tools">
					<button type="button" onClick={onSave} disabled={saving} aria-pressed={saved} aria-label={`${saved ? "Remove from saved" : "Save"}: ${name}`}>{saved ? <BookmarkCheck size={16} aria-hidden="true" /> : <Bookmark size={16} aria-hidden="true" />} {saved ? "Saved" : "Save"}</button>
					<label className={!compared && compareFull ? "is-disabled" : ""}><input type="checkbox" checked={compared} disabled={!compared && compareFull} onChange={onCompare} aria-label={`Compare ${name}`} /> Compare</label>
				</div>
			</div>
		</article>
	);
}
