import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
	ArrowRight,
	ChevronRight,
	CircleHelp,
	Columns3,
	Download,
	LoaderCircle,
	Pencil,
	Search,
	X,
} from "lucide-react";
import { findingGroup, researchSummary } from "./researchSummary.js";
import { ruledOutReasons } from "./findingFacts.js";
import { studentCondition } from "./studentFindings.js";
import { FIELDS } from "./contracts";
import { detailText } from "./applicantDetails";
import AskedQuestion from "./AskedQuestion";
import CheckedAgainst from "./CheckedAgainst";
import FindingCard, { LeadCard } from "./FindingCard";
import SourceDrawer from "./SourceDrawer";
import { AnswerNotice } from "./EvidenceAnswer";
import FindingsComparison from "./FindingsComparison";
import {
	downloadResearchPdf,
	RESEARCH_NEXT_STEPS as tasks,
} from "./researchPdf";
import {
	CheeringStudent,
	ConfusedDetective,
	PaperReader,
} from "../components/AnimatedIllustrations";

const groups = {
	all: "All",
	promising: "Promising",
	unconfirmed: "Needs checking",
	excluded: "Doesn’t fit",
};
const FIELD_OF = { educationLevel: "educationLevel", state: "state", category: "casteCategory", gender: "gender", stream: "stream", incomeCeiling: "familyIncome" };
const targetMessage = (status) =>
	({
		not_found:
			"We don’t have this scheme on record, so we can’t answer for it. Any schemes below are different ones, with their own conditions.",
		excluded: "One of its conditions doesn’t match what you told us.",
		needs_evidence:
			"We found a possible record, but couldn’t check its conditions this time. Don’t count on it yet.",
	})[status] ??
	"See below for what fits and what still needs checking.";

export default function ResearchPlan({ research, query, applicant }) {
	const { run } = research,
		plan = run?.plan;
	const [source, openSource] = useState(null),
		[filter, setFilter] = useState("all"),
		[search, setSearch] = useState(""),
		[downloadNote, setDownloadNote] = useState("");
	const [checked, setChecked] = useState([]);
	const [downloading, setDownloading] = useState(false);
	const [comparisonIds, setComparisonIds] = useState([]),
		[comparing, setComparing] = useState(false);
	const comparisonRef = useRef(null),
		compareButtonRef = useRef(null);
	const summary = plan ? researchSummary(plan) : null;
	const onlyAlternatives =
		Boolean(plan?.entries.length) &&
		plan.entries.every((entry) => entry.relationship === "alternative");
	const selected = comparisonIds
		.map((id) => summary?.entries.find((entry) => entry.schemeId === id))
		.filter(Boolean);
	const toggleComparison = (id) =>
		setComparisonIds((current) => {
			const valid = current.filter((value) =>
				summary.entries.some((entry) => entry.schemeId === value),
			);
			return valid.includes(id)
				? valid.filter((value) => value !== id)
				: valid.length < 3
					? [...valid, id]
					: valid;
		});
	function openComparison() {
		setComparing(true);
		requestAnimationFrame(() => {
			comparisonRef.current?.focus({ preventScroll: true });
			comparisonRef.current?.scrollIntoView({
				behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
					? "auto"
					: "smooth",
				block: "start",
			});
		});
	}
	async function download() {
		if (downloading) return;
		setDownloading(true);
		setDownloadNote("Making your PDF…");
		try {
			await downloadResearchPdf(run, checked);
			setDownloadNote(
				"Your PDF is saved, with links to every source.",
			);
		} catch {
			setDownloadNote(
				"We couldn’t make the PDF. Please try again. Your answer is still here.",
			);
		} finally {
			setDownloading(false);
		}
	}
	function inspect(entry, citation, proof) {
		openSource({
			...citation,
			title: entry.title,
			highlightQuote: proof?.quote,
			sourceCheck: entry.sourceChecks?.find(
				(c) =>
					c.snapshotId === String(citation.evidence.snapshotId) &&
					c.url === citation.evidence.url,
			),
		});
	}
	const filtered =
		summary?.entries.filter(
			(entry) =>
				(filter === "all" ||
					(filter === "excluded"
						? ["excluded", "concern"].includes(findingGroup(entry))
						: findingGroup(entry) === filter)) &&
				`${entry.title} ${entry.organization || ""}`
					.toLocaleLowerCase()
					.includes(search.trim().toLocaleLowerCase()),
		) ?? [];
	const targetRestrictions = (target) =>
		target.status === "reviewed"
			? []
			: (plan.coverage?.excluded
					.filter((entry) => target.excludedIds.includes(entry.schemeId))
					.flatMap((entry) => {
						const conditions = entry.conditions.filter(
							(condition) =>
								condition.status === "mismatch" &&
								condition.ruleRequirements?.length,
						);
						const reasons = conditions.length
							? conditions.map(
									(condition) =>
										`${studentCondition(condition, plan.intent?.requirements)} conflicts with the requirement: ${condition.ruleRequirements.join("; ")}`,
								)
							: (entry.qualification?.reasons ?? []);
						return reasons.map(
							(reason) =>
								`${entry.title}${entry.region ? ` (${entry.region})` : ""}: ${reason}`,
						);
					}) ?? []);

	const targets = plan?.targets ?? [];
	const gaps = (plan?.research?.gaps ?? [])
		.filter((gap) => gap.kind !== "interpretation_needed")
		// Each card already lists its own open points, so this keeps to what the cards cannot say.
		.filter((gap) => gap.missingFields?.length || !plan.entries.some((entry) => entry.schemeId === gap.schemeId))
		.slice(0, 3);
	const needsAttention = targets.filter(
		(target) => target.status !== "reviewed",
	).length;
	const hasPanel =
		targets.length > 0 || gaps.length > 0 || Boolean(plan?.answer && plan.answer.status !== "answered");
	const notes = plan
		? [
				plan.preparation === "catalogue" &&
					plan.aiAssistance === "not_requested" &&
					"This was put together without AI, from the conditions we have on record. Some parts of your question may not be covered.",
				plan.preparation === "collected_evidence" &&
					"We stopped early, so this is a partial answer from what we’d already read.",
				plan.intent?.status === "unavailable" &&
					"We weren’t sure what you meant, so these results aren’t matched to your question yet.",
			].filter(Boolean)
		: [];
	const asked = plan?.intent
		? plan.intent.requirements?.length
			? plan.intent.requirements.filter((item) => item.origin !== "profile").map((item) => ({
					key: item.id,
					text: studentCondition(item, plan.intent.requirements),
				}))
			: (plan.intent.constraints ?? []).map((text, i) => ({ key: i, text }))
		: [];

	const requirements = plan?.intent?.requirements ?? [];
	const ruledOut = (plan?.coverage?.excluded ?? []).filter(
		(entry) => !plan.entries.some((other) => other.schemeId === entry.schemeId),
	);
	const report = plan ? run.applicant : null;
	const helpful = plan ? [...new Set(plan.entries.flatMap((entry) => entry.matching.missingFields))] : [];
	const yours = (requirement) => {
		const field = FIELD_OF[requirement?.field];
		return requirement?.origin === "profile" && field ? detailText(field, applicant.details) : "";
	};

	if (!plan) return (
		<div className="nva">
			<section className="nva-card nva-blank" aria-busy={research.loading} aria-label="Answer availability">
				<PaperReader size={120} />
				<h1>{research.loading ? "Opening your answer…" : run ? "Your answer isn’t ready yet" : "No answer open"}</h1>
				{!research.loading && <p>{run ? "You can see how it’s going, or pick up where it stopped." : "Ask a question and your answer will appear here."}</p>}
				{!research.loading && <Link className="nva-button" to={run ? `/navigator/investigation${query}` : "/navigator/ask"}>{run ? "See progress" : "Ask a question"} <ArrowRight size={16} aria-hidden="true" /></Link>}
			</section>
		</div>
	);

	const unclear = plan.intent?.status === "needs_clarification";
	const Art = summary.counts.promising ? CheeringStudent : unclear ? ConfusedDetective : PaperReader;
	return (
		<div className="nva nva-answer">
			<header className={`rp-head nva-hero${plan.entries.length ? " has-matches" : ""}`}>
				<div>
					<div className="nva-asked">
						<AskedQuestion text={`You asked: “${run.goal}”`} />
						<Link to="/navigator/ask" state={{ brief: run.goal }}><Pencil size={13} aria-hidden="true" /> Edit question</Link>
					</div>
					<section aria-label="Your answer in short">
						<h1>{summary.heading}</h1>
						<p>{unclear ? plan.intent.ambiguities[0] || "Which course or condition should we focus on?" : summary.message}</p>
					</section>
					<div className="nva-editor-actions">
						{unclear && <Link className="nva-button is-small" to="/navigator/ask" state={{ brief: run.goal }}>Clear it up <ArrowRight size={15} aria-hidden="true" /></Link>}
						<button className="nva-button is-small is-plain" onClick={download} type="button" disabled={downloading} aria-busy={downloading} aria-label={downloading ? "Making your PDF…" : "Save as PDF"}>
							{downloading ? <LoaderCircle size={16} className="nva-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />} {downloading ? "Making your PDF…" : "Save as PDF"}
						</button>
						<span className="rp-save-note" role="status">{downloadNote}</span>
					</div>
				</div>
				<div className="nva-hero-art" aria-hidden="true"><Art size={150} /></div>
			</header>

			{notes.length > 0 && <div className="rp-notes nva-note is-warning" role="status"><div>{notes.map((text) => <p key={text}>{text}</p>)}</div></div>}

			<CheckedAgainst report={report} applicant={applicant} brief={run.goal} helpful={helpful} />

			{hasPanel && (
				<details className="rp-panel nva-card nva-fold" id="research-open-questions" open={needsAttention > 0 && !onlyAlternatives}>
					<summary>What we couldn’t confirm {needsAttention + gaps.length > 0 && <span>{needsAttention + gaps.length}</span>}</summary>
					<div className="nva-fold-body">
						{targets.length > 0 && (
							<section aria-label="The schemes you asked about">
								<h3>The schemes you asked about</h3>
								<ul className="nva-plain">
									{targets.map((target) => {
										const restrictions = [...new Set(targetRestrictions(target))];
										return (
											<li key={target.id}>
												<strong>{target.name}</strong>
												<p>{targetMessage(target.status)}</p>
												{restrictions.length > 0 && <ul>{restrictions.map((reason, index) => <li key={index}>{reason}</li>)}</ul>}
											</li>
										);
									})}
								</ul>
							</section>
						)}
						{gaps.length > 0 && (
							<section aria-label="What could not be established">
								<h3>Still open</h3>
								<ul className="nva-plain">
									{gaps.map((gap) => (
										<li key={gap.schemeId || "catalogue"}>
											<strong>{gap.title}</strong>
											<p>{gap.message}</p>
											{gap.missingFields?.length > 0 && <p>We don’t have your: {gap.missingFields.map((field) => FIELDS[field].label).join(", ")}</p>}
										</li>
									))}
								</ul>
								{plan.research.stopReason === "budget_exhausted" && <p>We reached the limit for one question, so some conditions weren’t checked. Asking about one scheme by name usually gets further.</p>}
							</section>
						)}
						{plan.answer && (
							<section>
								<h3>{plan.answer.status === "partial" ? "Why some points are still open" : "About this answer"}</h3>
								<AnswerNotice answer={plan.answer} />
							</section>
						)}
					</div>
				</details>
			)}

			{plan.entries.length > 0 && (
				<section aria-labelledby="nva-list-title" className="nva-list">
					<div className="nva-list-head">
						<h2 id="nva-list-title">{onlyAlternatives ? "Similar scholarships to explore" : "Scholarships we checked"}</h2>
						{["promising", "unconfirmed", "concern", "excluded"].filter((key) => summary.counts[key] > 0).length > 1 && (
							<nav className="rp-filters nva-filters" aria-label="Filter scholarships">
								{Object.entries(groups).map(([key, label]) => {
									const count = key === "all" ? summary.entries.length : key === "excluded" ? summary.counts.excluded + summary.counts.concern : summary.counts[key];
									return (key === "all" || count > 0) && <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} <span>{count}</span></button>;
								})}
							</nav>
						)}
						{plan.entries.length > 3 && (
							<label className="rp-search nva-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Search these scholarships" placeholder="Search by name" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
						)}
					</div>
					{comparing && selected.length >= 2 && (
						<FindingsComparison entries={selected} requirements={requirements} onInspect={inspect} panelRef={comparisonRef}
							onClose={() => { setComparing(false); compareButtonRef.current?.focus(); }} />
					)}
					<p className="rp-scope nva-scope">We read these from official text, but only the scholarship provider can confirm you’re eligible this year.</p>
					<div id="nv-saved-findings" className="rp-list nva-cards" role="region" aria-label="Scholarship findings">
						{filtered.length === 0 && <p className="rp-empty-filter">Nothing here with that name or filter. <button type="button" className="nva-text" onClick={() => { setFilter("all"); setSearch(""); }}>Show all</button></p>}
						{filtered.map((entry) => {
							const isSelected = selected.some((item) => item.schemeId === entry.schemeId);
							return <FindingCard key={entry.schemeId} entry={entry} requirements={requirements} selected={isSelected} compareFull={selected.length === 3} onCompare={() => toggleComparison(entry.schemeId)} onInspect={inspect} choosing={Boolean(plan.selection)} />;
						})}
					</div>
				</section>
			)}

			{(plan.leads ?? []).length > 0 && (
				<section aria-labelledby="nva-leads-title" className="nva-list">
					<div className="nva-list-head"><h2 id="nva-leads-title">{plan.entries.length ? "Also listed for this year" : "Listed for this year"}</h2></div>
					<p className="rp-scope nva-scope">These are listed for this year and nothing rules you out so far, but the official text we have is too short to check you against.</p>
					<div className="rp-list nva-cards nva-leads">{plan.leads.map((lead) => <LeadCard key={lead.schemeId} lead={lead} />)}</div>
				</section>
			)}

			{plan.entries.length === 0 && (
				<section className="nva-card nva-tryagain" aria-labelledby="nva-try-title">
					<h2 id="nva-try-title">What you can try</h2>
					<ul>
						<li><Link to="/navigator"><strong>Check every scheme we hold</strong><span>Fill in your details once and see all the results.</span><ChevronRight size={18} aria-hidden="true" /></Link></li>
						<li><Link to="/navigator/ask" state={{ brief: run.goal }}><strong>Ask in a different way</strong><span>Add your course, your state, or what the money is for.</span><ChevronRight size={18} aria-hidden="true" /></Link></li>
						<li><Link to="/scholarships"><strong>Browse all scholarships</strong><span>Look through the full list with filters.</span><ChevronRight size={18} aria-hidden="true" /></Link></li>
					</ul>
				</section>
			)}

			{ruledOut.length > 0 && (
				<details className="nva-card nva-fold nva-ruled" open={plan.entries.length === 0}>
					<summary>{plan.selection ? "Left out, and why" : "Ruled out for you, and why"} <span>{ruledOut.length}</span></summary>
					<ul>
						{ruledOut.map((entry) => (
							<li key={entry.schemeId}>
								<X size={15} strokeWidth={2.6} aria-hidden="true" />
								<div>
									<strong>{entry.title}</strong>
									{ruledOutReasons(entry, requirements).map((reason, index) => {
										const own = yours(reason.requirement);
										return <p key={index}>{reason.rule ?? `Doesn’t match: ${reason.title}`}{own ? `. Yours: ${own}` : ""}</p>;
									})}
								</div>
							</li>
						))}
					</ul>
					<p>If one of your details is wrong, <Link to="/navigator/ask" state={{ brief: run.goal, focusDetails: true }}>change it</Link> and ask again.</p>
				</details>
			)}

			{selected.length > 0 && (
				<section className="rp-tray" aria-label="Comparison tray">
					<strong><Columns3 size={18} aria-hidden="true" /> {selected.length} of 3 chosen</strong>
					<div className="rp-tray-items">
						{selected.map((entry) => <button type="button" key={entry.schemeId} aria-label={`Remove ${entry.title} from comparison`} onClick={() => toggleComparison(entry.schemeId)}><span>{entry.title}</span><X size={13} aria-hidden="true" /></button>)}
					</div>
					{selected.length === 1 && <small>Choose one more to compare.</small>}
					<button type="button" ref={compareButtonRef} className="rp-tray-go" disabled={selected.length < 2} onClick={openComparison}>Compare {selected.length === 1 ? "" : `${selected.length} `}scholarships <ArrowRight size={15} aria-hidden="true" /></button>
				</section>
			)}

			<div className="nva-pair">
				{summary.counts.promising + summary.counts.unconfirmed > 0 && (
					<section className="nva-card nva-checklist" id="research-next-steps" aria-label="Before you apply">
						<h2>Before you apply <span>{checked.length} of {tasks.length} done</span></h2>
						<ul>
							{tasks.map((task) => (
								<li key={task}><label className="nva-check"><input type="checkbox" checked={checked.includes(task)} onChange={() => setChecked((current) => (current.includes(task) ? current.filter((item) => item !== task) : [...current, task]))} /><span>{task}</span></label></li>
							))}
						</ul>
						<p>A reminder for you, included in your PDF. Udaan doesn’t submit applications.</p>
					</section>
				)}
				<section className="nva-card nva-again" aria-labelledby="nva-again-title">
					<h2 id="nva-again-title">Not quite what you needed?</h2>
					<p>Change your question or details and we’ll check again. Your details stay filled in.</p>
					<div className="nva-editor-actions">
						<Link className="nva-button is-small" to="/navigator/ask" state={{ brief: run.goal }}>Refine this question</Link>
						<Link className="nva-text" to="/navigator/ask" state={{ brief: "" }}>Ask something new</Link>
					</div>
				</section>
			</div>

			<details className="rp-research nva-fold nva-tech">
				<summary>How we got this answer</summary>
				<div className="nva-fold-body">
					{plan.intent && (
						<section aria-label="How we read your question">
							<h3>How we read your question</h3>
							{asked.length > 0 ? <ul className="nva-plain">{asked.map(({ key, text }) => <li key={key}>{text}</li>)}</ul> : <p>{report && Object.keys(report.sources).length ? "A general question, so we went by your details." : "A general question, with no specific conditions."}</p>}
							{plan.intent.unresolved.length > 0 && <p className="rp-unresolved"><CircleHelp size={15} aria-hidden="true" /> We couldn’t settle: {plan.intent.unresolved.join(", ")}.</p>}
						</section>
					)}
					{plan.coverage && (
						<section aria-label="What we checked">
							<h3>What we checked</h3>
							<p>{plan.coverage.reviewed.length} {plan.coverage.reviewed.length === 1 ? "scheme" : "schemes"} looked at closely, {plan.coverage.excluded.length} ruled out{plan.coverage.deferred.length ? `, ${plan.coverage.deferred.length} not reached` : ""}.</p>
						</section>
					)}
					<p>Answers come from official text we’ve saved and the rules recorded from it. Only the scholarship provider can confirm you’re eligible and that dates are current.</p>
					<Link className="nva-text" to={`/navigator/investigation${query}`}>See each step we took</Link>
				</div>
			</details>
			<SourceDrawer source={source} onClose={() => openSource(null)} />
		</div>
	);
}
