import { ArrowUpRight, Bookmark, BookmarkCheck, ChevronDown, FileText, ShieldCheck, TriangleAlert } from "lucide-react";
import Dialog from "./Dialog";
import { CheckIcon, ConditionMeter, RENEWAL_NOTE, StatusBadge } from "./ResultCard";
import { LEVELS } from "./discoveryFields";
import { deadlineParts, hostOf, lapsedText, roundText, safeLink, scopeText, shortDate } from "./discoveryResults";

const levelLabel = (value) => LEVELS.find(([key]) => key === value)?.[1] ?? value;
const NOTE_GROUPS = [["condition", "Also required"], ["exclusion", "You can’t apply if"], ["relaxation", "Relaxations"]];
const MISSING = { applicant: "Add this to your details to confirm it.", provider: "Confirm this on the official page." };
const External = ({ href, children, className = "dsc-link" }) => <a className={className} href={href} target="_blank" rel="noreferrer">{children} <ArrowUpRight size={15} aria-hidden="true" /><span className="nvd-sr">(opens in a new tab)</span></a>;

const Fold = ({ title, count, open, children }) => <details className="dsc-fold" open={open}><summary><h3>{title}</h3>{count > 0 && <b>{count}</b>}<ChevronDown className="dsc-turn" size={18} aria-hidden="true" /></summary><div>{children}</div></details>;

function Quote({ evidence }) {
	if (!evidence) return null;
	const url = safeLink(evidence.url);
	return <details className="dsc-quote"><summary>See the official wording</summary><blockquote>{evidence.quote}</blockquote><p>{url ? <External href={url}>{hostOf(url)}{evidence.page ? `, page ${evidence.page}` : ""}</External> : "Source link not recorded"}{evidence.checkedAt && <span>Read {shortDate(evidence.checkedAt)}</span>}</p></details>;
}

export default function ResultDetails({ item, saved, saving, onSave, onClose }) {
	const { eligibility, source, deadline } = item, apply = safeLink(source.applyUrl), detail = safeLink(source.detailUrl), guidelines = safeLink(source.guidelinesUrl);
	const links = [[detail, "Scheme page"], [guidelines, "Guidelines"]].filter(([url], index, all) => url && url !== apply && all.findIndex(([other]) => other === url) === index);
	const order = { failed: 0, unknown: 1, passed: 2 }, checks = [...eligibility.checks].sort((a, b) => order[a.status] - order[b.status]);
	const due = deadlineParts(deadline), lapsed = lapsedText(item), read = safeLink(source.verification?.url);
	return (
		<Dialog title={item.title} onClose={onClose} footer={<>
			{apply ? <External className="dsc-go" href={apply}>{deadline.status === "closed" || item.cycle?.phase === "previous" ? "Check for the next round" : source.apply?.kind === "portal" ? "Open the official portal" : ["open", "closing_soon"].includes(deadline.status) ? "Apply on the official site" : "Go to the official site"}</External> : <p>No official link is recorded for this scheme.</p>}
			<button type="button" className="dsc-soft" onClick={onSave} disabled={saving} aria-pressed={saved}>{saved ? <BookmarkCheck size={17} aria-hidden="true" /> : <Bookmark size={17} aria-hidden="true" />} {saved ? "Saved" : "Save"}</button>
		</>}>
			<div className="dsc-card-top"><StatusBadge status={eligibility.status} />{lapsed && <span className="dsc-lapsed">{lapsed}</span>}</div>
			{item.englishSummary && <p className="dsc-english">{item.englishSummary}</p>}
			<p className="dsc-lead">{eligibility.summary}</p>
			<ConditionMeter item={item} />
			<dl className={`dsc-stub is-wide is-${lapsed ? "lapsed" : eligibility.status}`}>
				<div className="is-amount"><dt>Amount</dt><dd className={item.amount ? "dsc-amount" : "is-missing"}>{item.amount?.display ?? "Not stated in the listing"}{item.amount?.varies && <small>Depends on course or category</small>}{item.amount && <small>{item.amount.frequency ? `Paid: ${item.amount.frequency.toLowerCase()}` : "How often it is paid is not stated"}</small>}</dd></div>
				<div><dt>Deadline</dt><dd className={`is-${deadline.status}`}>{due.text}{due.left && <span className="dsc-left">{due.left}</span>}{deadline.renewalOnly && <small>This window is for renewals only</small>}</dd></div>
				{item.cycle && <div><dt>Academic session</dt><dd className={`is-round-${item.cycle.phase}`}>{roundText(item.cycle)}</dd></div>}
				<div><dt>Where</dt><dd>{scopeText(item)}</dd></div>
			</dl>
			{deadline.renewalOnly && <p className="dsc-notice is-warning"><TriangleAlert size={17} aria-hidden="true" /> {RENEWAL_NOTE}</p>}
			{deadline.reason && ["unknown", "closed"].includes(deadline.status) && <p className="dsc-notice">{deadline.reason}</p>}
			{(item.conflicts.length > 0 || deadline.conflict) && <div className="dsc-notice is-warning"><TriangleAlert size={17} aria-hidden="true" /><div><strong>Official sources disagree</strong>{item.conflicts.map((conflict) => <p key={conflict.field}>{conflict.label}: {conflict.values.map((entry) => (typeof entry === "string" ? entry : entry.value ?? entry.label ?? entry.requirement)).filter(Boolean).join(" or ")}. Confirm which applies.</p>)}{deadline.conflict && <p>The closing date differs between sources. Confirm it before you plan around it.</p>}</div></div>}
			<section><h3>How you compare</h3>
				<p className="dsc-fine">What needs your attention comes first.</p>
				{checks.length ? <ul className="dsc-checks">{checks.map((entry, index) => <li key={index} className={`is-${entry.status}`}><CheckIcon status={entry.status} /><div><strong>{entry.requirement}</strong><p>{entry.yours ? `Yours: ${entry.yours}. ` : ""}{entry.status === "unknown" ? entry.reason ?? MISSING[entry.missing] ?? "" : ""}</p><small>{entry.name}, from {entry.basisLabel.charAt(0).toLowerCase() + entry.basisLabel.slice(1)}</small><Quote evidence={entry.evidence === null ? null : item.evidence[entry.evidence]} /></div></li>)}</ul> : <p>Udaan has not been able to read any conditions for this scheme. Check them on the official page.</p>}
				{eligibility.coverage === "headline_only" && <p className="dsc-notice">Only the title and catalogue entry were available, so there are likely to be more conditions on the official page.</p>}
			</section>
			{NOTE_GROUPS.map(([kind, title]) => { const notes = eligibility.notes.filter((note) => note.kind === kind); return notes.length > 0 && <Fold key={kind} title={title} count={notes.length} open={kind === "exclusion"}><ul className="dsc-list">{notes.map((note, index) => <li key={index}>{note.text}</li>)}</ul></Fold>; })}
			{item.amount && item.amount.evidence !== null && <Fold title="About the amount"><Quote evidence={item.evidence[item.amount.evidence]} /></Fold>}
			{item.documents.length > 0 && <Fold title="Documents to prepare" count={item.documents.length}><ul className="dsc-list is-docs">{item.documents.map((entry) => <li key={entry.name}><FileText size={15} aria-hidden="true" /> {entry.name}</li>)}</ul>{item.documents.some((entry) => !entry.cited) && <p className="dsc-fine">Typical for this kind of scheme. The official page has the final list.</p>}</Fold>}
			<Fold title="About this scheme and its sources">
				<dl className="dsc-facts">
					<div><dt>Provider</dt><dd>{item.providerEnglish ?? item.provider}<small>{item.providerType}</small></dd></div>
					<div><dt>Study level</dt><dd>{item.levels?.map(levelLabel).join(", ") ?? "Not stated"}</dd></div>
				</dl>
				{(links.length > 0 || item.alternates.length > 0) && <ul className="dsc-sources">{links.map(([url, label]) => <li key={url}><External href={url}>{label}</External><span>{hostOf(url)}</span></li>)}{item.alternates.filter((other) => safeLink(other.url)).map((other) => <li key={other.id}><External href={safeLink(other.url)}>Also listed as {other.title}</External><span>{hostOf(other.url)}</span></li>)}</ul>}
			</Fold>
			<p className="dsc-verified"><ShieldCheck size={14} aria-hidden="true" /><span>{read ? <>Read from <a href={read} target="_blank" rel="noreferrer">{hostOf(read)}</a>. </> : null}Last checked: {shortDate(source.verifiedAt) ?? "not recorded"}.{source.stale && " Confirm on the official site before relying on it."}</span></p>
		</Dialog>
	);
}
