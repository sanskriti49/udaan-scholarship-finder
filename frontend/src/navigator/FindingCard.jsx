import { ArrowUpRight, BookOpen, CalendarDays, CalendarRange, CalendarX2, Check, CircleHelp, FileText, IndianRupee, MapPin, ShieldCheck, X } from "lucide-react";
import { candidateStatus, FIELDS, safeSourceUrl, sourceCheckText } from "./contracts";
import { criteriaLists, deadlineFact, findingLists, linkText, officialLinks, plainRule, sessionFact, whereFact } from "./findingFacts";
import { findingGroup } from "./researchSummary";
import { studentCondition } from "./studentFindings";

const PREVIEW = 3;
const GROUPS = { promising: "Looks promising", unconfirmed: "Needs checking", concern: "May not fit", excluded: "Doesn’t fit" };
const STATES = { supported: "Fits", contradicted: "Conflicts", unknown: "To check" };
const host = (url) => {
	try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "source"; }
};
const sentence = (names) => names.map((name) => name.charAt(0).toLowerCase() + name.slice(1)).join(", ").replace(/, ([^,]*)$/, " and $1");

function Proofs({ entry, evidence, onInspect }) {
	return evidence.length > 0 && (
		<div className="rp-proofs">
			{evidence.map((proof, index) => {
				const citation = entry.citations.find((item) => item.id === proof.evidenceId);
				return citation && (
					<button type="button" className="rp-proof" key={proof.evidenceId + index} onClick={() => onInspect(entry, citation, proof)}>
						<BookOpen size={13} aria-hidden="true" /> Read source{citation.evidence.page ? ` (p. ${citation.evidence.page})` : ""}
					</button>
				);
			})}
		</div>
	);
}

function Points({ entry, items, status, onInspect }) {
	const Icon = { supported: Check, contradicted: X, unknown: CircleHelp }[status];
	return items.map((item) => (
		<li className={`rp-finding is-${status}`} key={item.key}>
			<span className="nva-mark" aria-hidden="true"><Icon size={13} strokeWidth={2.6} /></span>
			<div>
				<strong>{item.title}</strong><span className="nvd-sr"> ({STATES[status]})</span>
				{item.text && <p>{item.text}</p>}
				<Proofs entry={entry} evidence={item.evidence} onInspect={onInspect} />
			</div>
		</li>
	));
}

/** A round that has ended, or that has no notice for this session, says so beside the title whatever else fits. */
const lapsed = (entry) => (entry.cycle?.phase === "previous" ? "No current notice" : deadlineFact(entry).tone === "closed" || sessionFact(entry)?.tone === "closed" ? "Closed" : null);
const LapsedBadge = ({ entry }) => lapsed(entry) && <span className="nva-closed"><CalendarX2 size={14} aria-hidden="true" /> {lapsed(entry)}</span>;
const day = (value) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
/** Amount, session, last date and place: the same four facts for every scheme, whatever could be read about it. */
function Glance({ entry }) {
	const deadline = deadlineFact(entry), session = sessionFact(entry);
	return (
		<dl className="nva-glance">
			<div className="is-amount"><dt><IndianRupee size={14} aria-hidden="true" /> You could get</dt><dd>{entry.benefit?.text ?? "Not stated"}{entry.benefit ? entry.benefit.frequency && !/ a (?:year|month)/.test(entry.benefit.text) && <small>{entry.benefit.frequency}</small> : <small>Check the official page</small>}</dd></div>
			{session && <div><dt><CalendarRange size={14} aria-hidden="true" /> Session</dt><dd className={`is-${session.tone}`}>{session.text}{session.note && <small>{session.note}</small>}</dd></div>}
			<div><dt><CalendarDays size={14} aria-hidden="true" /> Last date</dt><dd className={`is-${deadline.tone}`}>{deadline.text}<small>{deadline.note}</small></dd></div>
			<div><dt><MapPin size={14} aria-hidden="true" /> Open to</dt><dd>{whereFact(entry)}</dd></div>
		</dl>
	);
}

/** A scheme listed for this session whose full conditions could not be read. It is offered as a lead, never as a match. */
export function LeadCard({ lead }) {
	const { fits, check } = criteriaLists(lead.criteria ?? []), { apply } = officialLinks(lead), name = `nva-lead-${lead.schemeId}`;
	return (
		<article className={`rp-card nva-card nva-finding nva-lead${lapsed(lead) ? " is-over" : ""}`} aria-labelledby={name}>
			<header>{lapsed(lead) && <div className="nva-badges"><LapsedBadge entry={lead} /></div>}<div><h3 id={name}>{lead.title}</h3>{lead.organization && <p>{lead.organization}</p>}</div></header>
			<Glance entry={lead} />
			{lead.cycle?.renewalOnly && <p className="nva-note is-warning">This round only accepts renewals, so you need to hold this scholarship already.</p>}
			<p className="nva-note">{fits.length > 0 ? `Fits so far: ${sentence(fits.map((item) => item.title))}. ` : ""}We couldn’t read its full conditions{check.length > 0 && check[0].title.length < 90 ? `, including: ${sentence(check.slice(0, 2).map((item) => item.title))}` : ""}. Check them on the official site before you apply.</p>
			{apply && <div className="nva-editor-actions"><a className="nva-button is-small is-plain" href={apply} target="_blank" rel="noopener noreferrer">{linkText(lead, false)} <ArrowUpRight size={15} aria-hidden="true" /></a></div>}
		</article>
	);
}

export default function FindingCard({ entry, requirements, selected, compareFull, onCompare, onInspect, choosing = false }) {
	const group = findingGroup(entry), mismatch = candidateStatus(entry) === "excluded", name = `nva-finding-${entry.schemeId}`;
	// When schemes are being chosen, the scheme's own conditions say why it fits. For a question about one scheme, the answers do.
	const lists = choosing && entry.criteria?.length ? criteriaLists(entry.criteria) : findingLists(entry, requirements), deadline = deadlineFact(entry), { apply, guide } = officialLinks(entry);
	const documents = entry.documents ?? [], blocked = mismatch || group === "concern";
	const shown = { concerns: lists.concerns, fits: lists.fits.slice(0, PREVIEW), check: lists.check.slice(0, lists.concerns.length || lists.fits.length ? 2 : PREVIEW) };
	const hidden = lists.fits.length + lists.check.length - shown.fits.length - shown.check.length;
	const changed = entry.stale || entry.sourceChecks?.some((check) => check.status === "changed");
	const empty = !lists.fits.length && !lists.check.length && !lists.concerns.length;
	return (
		<article className={`rp-card nva-card nva-finding is-${group}${lapsed(entry) ? " is-over" : ""}`} data-finding-group={group} aria-labelledby={name}>
			<header>
				<div className="nva-badges">
					<span className="rp-tab nva-tag">{group === "promising" ? <Check size={14} aria-hidden="true" /> : blocked ? <X size={14} aria-hidden="true" /> : <CircleHelp size={14} aria-hidden="true" />}{GROUPS[group]}</span>
					<LapsedBadge entry={entry} />
					<label className={`nva-compare${compareFull && !selected ? " is-disabled" : ""}`}>
						<input type="checkbox" checked={selected} disabled={compareFull && !selected} onChange={onCompare} aria-label={`Compare ${entry.title}`} /> Compare
					</label>
				</div>
				<div>
					<h2 id={name}>{entry.title}</h2>
					{entry.organization && <p>{entry.organization}</p>}
					{entry.relationship === "alternative" && <p className="rp-alternative">A different scheme from the one you asked about. It has its own conditions.</p>}
				</div>
			</header>

			<Glance entry={entry} />

			{["previous", "undated"].includes(entry.cycle?.phase) && <p className="nva-note is-warning">{entry.cycle.notice}</p>}
			{entry.cycle?.renewalOnly && <p className="nva-note is-warning">This round only accepts renewals, so you need to hold this scholarship already.</p>}

			{changed && <p className="rp-freshness nva-note is-warning">The official rules may have changed since we last read them. Check the official page first.</p>}

			{mismatch ? (
				<p className="rp-blocker nva-note is-bad"><X size={17} aria-hidden="true" /><span>{plainRule(entry.qualification?.reasons[0]) || "One of the required conditions doesn’t match your details."}</span></p>
			) : (
				<div className="rp-findings" role="region" aria-label="Answers from source evidence">
					{lists.concerns.length > 0 && <section><h3>What may rule you out</h3><ul><Points entry={entry} items={shown.concerns} status="contradicted" onInspect={onInspect} /></ul></section>}
					{shown.fits.length > 0 && <section><h3>{choosing ? "Why you may qualify" : "Why it fits"}</h3><ul><Points entry={entry} items={shown.fits} status="supported" onInspect={onInspect} /></ul></section>}
					{shown.check.length > 0 && <section><h3>Check before you apply</h3><ul><Points entry={entry} items={shown.check} status="unknown" onInspect={onInspect} /></ul></section>}
					{empty && <p className="rp-unknown">We found this scheme, but no clear rules to check against your details yet. Read the official text below before you decide.</p>}
					{lists.silent.length > 0 && <p className="nva-silent">The rules we read don’t mention {sentence(lists.silent)}.</p>}
				</div>
			)}

			{(apply || guide) && (
				<div className="nva-editor-actions">
					{!blocked && apply && <a className="rp-provider nva-button is-small" href={apply} target="_blank" rel="noopener noreferrer">{linkText(entry, deadline.tone === "closed" || entry.cycle?.phase === "previous")} <ArrowUpRight size={15} aria-hidden="true" /></a>}
					{guide && <a className="nva-text" href={guide} target="_blank" rel="noopener noreferrer">Read the official rules <ArrowUpRight size={14} aria-hidden="true" /></a>}
				</div>
			)}

			{entry.verifiedFrom?.url && safeSourceUrl(entry.verifiedFrom.url) && <p className="nva-verified"><ShieldCheck size={14} aria-hidden="true" /><span>Read from <a href={safeSourceUrl(entry.verifiedFrom.url)} target="_blank" rel="noopener noreferrer">{host(entry.verifiedFrom.url)}</a>{entry.verifiedFrom.checkedAt ? `, last checked ${day(entry.verifiedFrom.checkedAt)}` : ""}</span></p>}

			<div className="nva-folds">
				{documents.length > 0 && !blocked && (
					<details className="nva-fold">
						<summary>Documents to keep ready <span>{documents.length}</span></summary>
						<ul className="nva-docs">{documents.map((item) => <li key={item.name}><FileText size={15} aria-hidden="true" /> {item.name}{!item.required && <small>if it applies</small>}</li>)}</ul>
						{documents.some((item) => !item.cited) && <p>Usual for this kind of scheme. The official page has the final list.</p>}
					</details>
				)}
				<details className="rp-more nva-fold">
					<summary>All conditions and sources <span>{hidden > 0 ? `${hidden} more` : `${entry.citations.length} ${entry.citations.length === 1 ? "source" : "sources"}`}</span></summary>
					<div className="nva-fold-body">
						{entry.answer?.conditions?.length > 0 && (
							<section aria-label="All eligibility findings">
								<h3>Every condition we looked at</h3>
								<ul className="nva-conditions">
									{entry.answer.conditions.map((item) => (
										<li key={item.requirementId} className={`is-${item.status}`}>
											<strong>{studentCondition(item, requirements)}</strong><span>{STATES[item.status] ?? STATES.unknown}</span>
											<p>{item.evidence.length || item.status !== "unknown" ? item.explanation : "The official text we have doesn’t say."}</p>
											<Proofs entry={entry} evidence={item.evidence} onInspect={onInspect} />
										</li>
									))}
								</ul>
							</section>
						)}
						{!entry.answer && entry.qualification && (
							<section aria-label="Why this result">
								<h3>{mismatch ? "Why it doesn’t fit" : entry.qualification.status === "supported" ? "Conditions you meet" : "What still needs checking"}</h3>
								<ul className="nva-plain">{(mismatch ? entry.qualification.reasons : entry.qualification.status === "supported" ? entry.qualification.supported : entry.qualification.unresolved).map((text, index) => <li key={index}>{plainRule(text)}</li>)}</ul>
							</section>
						)}
						{entry.nextSteps.length > 0 && !blocked && <section><h3>What to do next</h3><ol className="nva-steps-list">{entry.nextSteps.map((step) => <li key={step}>{step}</li>)}</ol></section>}
						{entry.citations.length > 0 && (
							<section aria-label="Sources">
								<h3>Official text we read</h3>
								<div className="nva-sources">
									{entry.citations.map((citation, index) => (
										<button className="rp-source" type="button" key={citation.id} onClick={() => onInspect(entry, citation)}>
											<BookOpen size={16} aria-hidden="true" />
											<span>Source {index + 1}<small>{host(citation.evidence.url)}{citation.evidence.locator ? `, ${citation.evidence.locator}` : citation.evidence.page ? `, page ${citation.evidence.page}` : ""}</small></span>
										</button>
									))}
								</div>
							</section>
						)}
						<section aria-label="Dates and recorded checks">
							<h3>Dates and checks</h3>
							<dl className="rp-facts nva-facts">
								<div><dt>Academic year</dt><dd>{entry.academicYear || "Not recorded"}</dd></div>
								<div><dt>Recorded rules</dt><dd>{entry.matching.passedCount} passed, {entry.matching.failedCount} failed, {entry.matching.unknownCount} unknown</dd></div>
								{entry.matching.missingFields.length > 0 && <div><dt>We don’t have your</dt><dd>{entry.matching.missingFields.map((field) => FIELDS[field].label).join(", ")}</dd></div>}
							</dl>
							{entry.statusReason && <p>{entry.statusReason}</p>}
							{entry.sourceChecks?.length ? entry.sourceChecks.map((check) => <p key={check.snapshotId}>{sourceCheckText(check)} (Checked on {new Date(check.checkedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.)</p>)
								: <p>We used our saved copy of the official page and didn’t reload it for this question.</p>}
						</section>
					</div>
				</details>
			</div>
		</article>
	);
}
