import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
	ArrowRight,
	ArrowUpRight,
	BookOpen,
	Check,
	CircleHelp,
	Columns3,
	Download,
	SlidersHorizontal,
	X,
	Info,
	Search,
	ListChecks,
	LoaderCircle,
} from "lucide-react";
import {
	safeSourceUrl,
	FIELDS,
	candidateStatus,
	sourceCheckText,
} from "./contracts";
import { findingGroup, researchSummary } from "./researchSummary.js";
import { studentCondition, studentFindings } from "./studentFindings.js";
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
	CornerPeeker,
	PaperReader,
} from "../components/AnimatedIllustrations";

const PREVIEW_LIMIT = 3;

const groups = {
	all: "All",
	promising: "Supported",
	unconfirmed: "To check",
	excluded: "Excluded",
};
const groupLabel = {
	promising: "Some conditions fit",
	unconfirmed: "Still to check",
	concern: "Eligibility concern",
	excluded: "Does not fit",
};
const stateWord = {
	supported: "Fits",
	contradicted: "Conflicts",
	unknown: "To check",
};
const host = (url) => {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "source";
	}
};
const targetMessage = (status) =>
	({
		not_found:
			"We couldn’t confirm this named scheme in the saved catalogue. Its policy question remains open. Any related programmes below are separate options with their own conditions.",
		excluded:
			"A recorded eligibility requirement conflicts with your stated conditions.",
		needs_evidence:
			"A possible record was found, but its eligibility could not be investigated within this research. It is not a recommendation.",
	})[status] ??
	"The findings below cover this scheme. Supported conditions and open questions are shown separately; full eligibility is not confirmed.";

const splitCondition = (text) => {
	const value = String(text ?? "");
	const i = value.indexOf(": ");
	return i > 0 ? [value.slice(0, i), value.slice(i + 2)] : [null, value];
};

export default function ResearchPlan({ research, query }) {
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
		setDownloadNote("Putting your PDF notebook together…");
		try {
			await downloadResearchPdf(run, checked);
			setDownloadNote(
				"Your PDF is ready, with findings, open questions and clickable sources.",
			);
		} catch {
			setDownloadNote(
				"Your PDF could not be created. Please try saving it again. Your notes are still here.",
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
	const requirementName = (item) =>
		studentCondition(item, plan?.intent?.requirements);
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
	const sourceButton = (entry, proof, index = 0) => {
		const citation = entry.citations.find((c) => c.id === proof.evidenceId);
		return (
			citation && (
				<button
					type="button"
					className="rp-proof"
					key={proof.evidenceId + index}
					onClick={() => inspect(entry, citation, proof)}
				>
					<BookOpen size={13} /> Read source
					{citation.evidence.page ? ` (p. ${citation.evidence.page})` : ""}
				</button>
			)
		);
	};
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
		.slice(0, 3);
	const needsAttention = targets.filter(
		(target) => target.status !== "reviewed",
	).length;
	const hasPanel =
		targets.length > 0 || gaps.length > 0 || Boolean(plan?.answer);
	const notes = plan
		? [
				plan.preparation === "catalogue" &&
					plan.aiAssistance === "not_requested" &&
					"Catalogue notes prepared without AI assistance. Check the original sources before applying.",
				plan.preparation === "collected_evidence" &&
					"Research paused. These notes use collected evidence without another AI call. Some questions may still be unanswered.",
				plan.intent?.status === "unavailable" &&
					"Your question needs clarification. These results are not personalised yet.",
			].filter(Boolean)
		: [];
	const openConditions =
		summary?.entries.reduce(
			(total, entry) =>
				total +
				(entry.answer
					? entry.answer.conditions.filter((item) => item.status === "unknown")
							.length
					: entry.matching.unknownCount),
			0,
		) ?? 0;

	const asked = plan?.intent
		? plan.intent.requirements?.length
			? plan.intent.requirements.map((item) => ({
					key: item.id,
					text: studentCondition(item, plan.intent.requirements),
				}))
			: (plan.intent.constraints ?? []).map((text, i) => ({ key: i, text }))
		: [];

	return (
		<>
			<header className="rp-head">
				<div className="rp-head-text">
					<span className="nvd-kicker">
						<BookOpen size={14} aria-hidden="true" /> YOUR SCHOLARSHIP NOTEBOOK
					</span>
					<h1>Your findings</h1>
					{plan && (
						<div className="rp-question">
							<p>“{run.goal}”</p>
							<Link to="/navigator/ask" state={{ brief: run.goal }}>
								Edit question <ArrowUpRight size={14} />
							</Link>
						</div>
					)}
					{plan && (
						<nav
							className="rp-shortcuts"
							aria-label="Jump to findings sections"
						>
							<a href="#nv-saved-findings">
								<Search size={14} aria-hidden="true" /> Explore findings{" "}
								<ArrowRight size={13} aria-hidden="true" />
							</a>
							<a href="#research-next-steps">
								<ListChecks size={14} aria-hidden="true" /> Your next steps{" "}
								<ArrowRight size={13} aria-hidden="true" />
							</a>
						</nav>
					)}
				</div>
				<div className="rp-head-side">
					{plan && (
						<div className="rp-head-art" aria-hidden="true">
							{summary.counts.promising > 0 ? (
								<CheeringStudent size={92} />
							) : (
								<PaperReader size={108} />
							)}
						</div>
					)}
					{plan && (
						<button
							className="nv-button nv-button-paper"
							onClick={download}
							type="button"
							disabled={downloading}
							aria-busy={downloading}
							aria-label={downloading ? "Making your PDF…" : "Save notes"}
						>
							{downloading ? (
								<LoaderCircle size={16} className="nv-pdf-spinner" />
							) : (
								<Download size={16} />
							)}{" "}
							{downloading ? "Making your PDF…" : "Save notes"}
							{!downloading && (
								<span className="rp-pdf-tag" aria-hidden="true">
									PDF
								</span>
							)}
						</button>
					)}
				</div>
			</header>
			<p className="rp-save-note" role="status">
				{downloadNote}
			</p>
			{plan && (
				<section className="rp-ledger" aria-label="Research summary">
					<dl className="rp-metrics">
						<div>
							<dt>
								<BookOpen size={15} aria-hidden="true" /> Scholarships reviewed
							</dt>
							<dd>{summary.entries.length}</dd>
						</div>
						<div className="is-supported">
							<dt>
								<Check size={15} aria-hidden="true" /> Matching findings
							</dt>
							<dd>
								{summary.supportedFindingsCount ??
									summary.retainedCount ??
									summary.counts.promising}
							</dd>
						</div>
						<div className="is-unknown">
							<dt>
								<CircleHelp size={15} aria-hidden="true" /> Conditions to check
							</dt>
							<dd>{openConditions}</dd>
						</div>
					</dl>
					{plan.entries.length > 0 && (
						<div className="rp-balance">
							<div className="rp-spread" aria-hidden="true">
								{summary.counts.promising > 0 && (
									<i
										data-group="promising"
										style={{ flexGrow: summary.counts.promising }}
									/>
								)}
								{summary.counts.unconfirmed > 0 && (
									<i
										data-group="unconfirmed"
										style={{ flexGrow: summary.counts.unconfirmed }}
									/>
								)}
								{summary.counts.excluded + summary.counts.concern > 0 && (
									<i
										data-group="excluded"
										style={{
											flexGrow:
												summary.counts.excluded + summary.counts.concern,
										}}
									/>
								)}
							</div>
							<p className="rp-balance-key">
								{summary.counts.promising > 0 && (
									<span className="is-promising">
										{summary.counts.promising} supported
									</span>
								)}
								{summary.counts.unconfirmed > 0 && (
									<span className="is-unconfirmed">
										{summary.counts.unconfirmed} still to check
									</span>
								)}
								{summary.counts.excluded + summary.counts.concern > 0 && (
									<span className="is-excluded">
										{summary.counts.excluded + summary.counts.concern} excluded
									</span>
								)}
							</p>
						</div>
					)}
				</section>
			)}

			{!plan ? (
				<section
					className="nv-empty"
					aria-busy={research.loading}
					aria-label="Findings availability"
				>
					<BookOpen size={36} />
					<h2>
						{research.loading
							? "Opening your findings…"
							: "Your findings will appear here."}
					</h2>
					{!research.loading && <p>Ask a question to get started.</p>}
					{!research.loading && (
						<Link
							className="nv-button"
							to={run ? `/navigator/investigation${query}` : "/navigator/ask"}
						>
							{run ? "Open saved research" : "Ask a question"}{" "}
							<ArrowRight size={16} />
						</Link>
					)}
				</section>
			) : (
				<>
					{notes.length > 0 && (
						<div className="rp-notes" role="status">
							{notes.map((text) => (
								<p key={text}>{text}</p>
							))}
						</div>
					)}
					{plan.intent?.status === "needs_clarification" ? (
						<section
							className="rp-verdict is-ask"
							aria-label="Request interpretation"
						>
							<span className="rp-verdict-mark">
								<CircleHelp size={24} />
							</span>
							<div>
								<h2>One thing to clear up.</h2>
								<p>
									{plan.intent.ambiguities[0] ||
										"Which course or condition should we focus on?"}
								</p>
								<Link
									className="nv-text-link"
									to="/navigator/ask"
									state={{ brief: run.goal }}
								>
									Clarify your question <ArrowRight size={15} />
								</Link>
							</div>
						</section>
					) : (
						<section
							className={`rp-verdict ${summary.counts.promising ? "is-good" : "is-open"}`}
							aria-label="Your research takeaway"
						>
							<span className="rp-verdict-avatar" aria-hidden="true">
								{summary.counts.promising ? (
									<CheeringStudent size={66} />
								) : (
									<ConfusedDetective size={72} />
								)}
							</span>
							<div className="rp-verdict-copy">
								<h2>{summary.heading}</h2>
								<p>{summary.message}</p>
								{summary.nextField && (
									<div className="rp-verdict-next">
										<span>
											<strong>Still needed:</strong> {summary.nextField}
										</span>
										<Link
											className="rp-verdict-cta"
											to="/navigator/ask"
											state={{ brief: run.goal, focusDetails: true }}
										>
											Add a detail <ArrowRight size={14} />
										</Link>
									</div>
								)}
							</div>
						</section>
					)}
					{hasPanel && (
						<details
							className="rp-panel"
							id="research-open-questions"
							open={needsAttention > 0 && !onlyAlternatives}
						>
							<summary>
								Open questions and notes
								{needsAttention + gaps.length > 0 && (
									<span className="rp-count">
										{needsAttention + gaps.length}
									</span>
								)}
							</summary>
							<div className="rp-panel-body">
								{targets.length > 0 && (
									<section aria-label="The schemes you asked about">
										<h3>The schemes you asked about</h3>
										<ul>
											{targets.map((target) => {
												const restrictions = [
													...new Set(targetRestrictions(target)),
												];
												return (
													<li key={target.id}>
														<strong>{target.name}</strong>
														<p>{targetMessage(target.status)}</p>
														{restrictions.length > 0 && (
															<ul>
																{restrictions.map((reason, index) => (
																	<li key={index}>{reason}</li>
																))}
															</ul>
														)}
													</li>
												);
											})}
										</ul>
									</section>
								)}
								{gaps.length > 0 && (
									<section aria-label="What could not be established">
										<h3>What still needs an answer</h3>
										<ul>
											{gaps.map((gap) => (
												<li key={gap.schemeId || "catalogue"}>
													<strong>{gap.title}</strong>
													<p>{gap.message}</p>
													{gap.missingFields?.length > 0 && (
														<p>
															Still needed:{" "}
															{gap.missingFields
																.map((field) => FIELDS[field].label)
																.join(", ")}
														</p>
													)}
												</li>
											))}
										</ul>
										{plan.research.stopReason === "budget_exhausted" && (
											<p>
												This search reached its research allowance. The findings
												below are preserved; unexamined conditions remain open.
											</p>
										)}
									</section>
								)}
								{plan.answer && (
									<section aria-label="About these findings">
										<h3>
											{plan.answer.status === "partial"
												? "Why some questions are still open"
												: "About these findings"}
										</h3>
										<AnswerNotice answer={plan.answer} />
									</section>
								)}
							</div>
						</details>
					)}
					{plan.entries.length > 0 && (
						<>
							<div className="rp-section-heading">
								<h2>
									{onlyAlternatives
										? "Related scholarships to explore"
										: "Scholarships"}{" "}
									<span>{summary.entries.length}</span>
								</h2>
								<label className="rp-search">
									<Search size={16} aria-hidden="true" />
									<input
										type="search"
										aria-label="Search scholarship findings"
										placeholder="Search scholarships"
										value={search}
										onChange={(event) => setSearch(event.target.value)}
									/>
								</label>
							</div>
							<nav
								className="rp-filters"
								aria-label="Filter scholarship findings"
							>
								{Object.entries(groups).map(([key, label]) => {
									const count =
										key === "all"
											? summary.entries.length
											: key === "excluded"
												? summary.counts.excluded + summary.counts.concern
												: summary.counts[key];
									return (
										<button
											type="button"
											key={key}
											data-group={key}
											aria-pressed={filter === key}
											onClick={() => setFilter(key)}
										>
											{label}
											<span>{count}</span>
										</button>
									);
								})}
							</nav>

							{comparing && selected.length >= 2 && (
								<FindingsComparison
									entries={selected}
									requirements={plan.intent?.requirements ?? []}
									onInspect={inspect}
									panelRef={comparisonRef}
									onClose={() => {
										setComparing(false);
										compareButtonRef.current?.focus();
									}}
								/>
							)}

							<section
								id="nv-saved-findings"
								className="rp-list"
								aria-label="Scholarship findings"
							>
								{filtered.length === 0 && (
									<p className="rp-empty-filter">
										No options in this group. Try another filter.
									</p>
								)}
								{filtered.map((entry, idx) => {
									const group = findingGroup(entry),
										findings = studentFindings(
											entry,
											plan.intent?.requirements,
										),
										mismatch = candidateStatus(entry) === "excluded";
									const firstReason = entry.qualification?.reasons[0];
									const isSelected = selected.some(
										(item) => item.schemeId === entry.schemeId,
									);
									const preview =
										findings.visible?.slice(0, PREVIEW_LIMIT) ?? [];
									const hiddenCount =
										(findings.visible?.length ?? 0) - preview.length;
									return (
										<article
											key={entry.schemeId}
											className={`rp-card is-${group}`}
											data-finding-group={group}
										>
											<div className="rp-card-grid">
												<div className="rp-card-summary">
													<div className="rp-card-kicker">
														<span className="rp-index" aria-hidden="true">
															{String(idx + 1).padStart(2, "0")}
														</span>
														<span className="rp-tab">
															{group === "promising" ? (
																<Check size={13} />
															) : group === "excluded" ? (
																<X size={13} />
															) : (
																<CircleHelp size={13} />
															)}
															{groupLabel[group]}
														</span>
													</div>
													<header className="rp-card-head">
														<div>
															<h2>{entry.title}</h2>
															{entry.relationship === "alternative" && (
																<p className="rp-alternative">
																	Alternative programme · separate conditions
																	apply
																</p>
															)}
															{entry.organization && (
																<p className="rp-issuer">
																	{entry.organization}
																</p>
															)}
														</div>
													</header>

													{(entry.stale ||
														entry.sourceChecks?.some(
															(c) => c.status === "changed",
														)) && (
														<p className="rp-freshness">
															This guidance may have changed. Check the current
															official conditions.
														</p>
													)}

													{(entry.answer?.scopeNotice ||
														entry.answer?.conditions.some(
															(c) => c.basis === "source_interpretation",
														)) && (
														<p className="nv-caveat rp-scope">
															{entry.answer.scopeNotice ||
																"These findings interpret recorded guidance. Confirm current-year applicability and your full eligibility with the scholarship provider."}
														</p>
													)}

													{findings.unanswered.length > 0 && (
														<p className="rp-open">
															<CircleHelp size={15} />
															<span>
																Still open:{" "}
																{findings.unanswered
																	.slice(0, 2)
																	.map(requirementName)
																	.join(", ")}
																{findings.unanswered.length > 2
																	? ` and ${findings.unanswered.length - 2} more`
																	: ""}
															</span>
														</p>
													)}

													<div className="rp-card-actions">
														{!mismatch &&
															group !== "concern" &&
															safeSourceUrl(entry.applicationLink) && (
																<a
																	className="rp-provider"
																	href={safeSourceUrl(entry.applicationLink)}
																	target="_blank"
																	rel="noopener noreferrer"
																>
																	Official application page{" "}
																	<ArrowUpRight size={15} />
																</a>
															)}
														<button
															className="rp-compare"
															type="button"
															aria-label={`Compare ${entry.title}`}
															aria-pressed={isSelected}
															disabled={selected.length === 3 && !isSelected}
															title="Compare up to three options using saved findings"
															onClick={() => toggleComparison(entry.schemeId)}
														>
															{isSelected ? (
																<Check size={14} />
															) : (
																<Columns3 size={14} />
															)}
															{isSelected ? "Added" : "Compare"}
														</button>
													</div>
												</div>

												<div className="rp-card-evidence">
													<p className="rp-evidence-label">
														{mismatch
															? "Conflict found"
															: findings.hasFindings
																? `Evidence checked (${findings.visible.length})`
																: "Evidence status"}
													</p>
													{mismatch ? (
														<p className="rp-blocker">
															<X size={17} />
															{firstReason ||
																"A required condition does not match the information used for this search."}
														</p>
													) : findings.hasFindings ? (
														<div
															className="rp-findings"
															role="region"
															aria-label="Answers from source evidence"
														>
															{preview.map((item) => (
																<div
																	className={`rp-finding is-${item.status}`}
																	key={item.requirementId}
																>
																	<span
																		className="rp-finding-icon"
																		aria-hidden="true"
																	>
																		{item.status === "supported" ? (
																			<Check size={14} />
																		) : item.status === "contradicted" ? (
																			<X size={14} />
																		) : (
																			<CircleHelp size={14} />
																		)}
																	</span>
																	<div>
																		<p className="rp-finding-title">
																			<strong>{requirementName(item)}</strong>
																			<span>
																				{stateWord[item.status] ??
																					stateWord.unknown}
																			</span>
																		</p>
																		<p className="rp-finding-text">
																			{item.explanation}
																		</p>
																		{item.evidence.length > 0 && (
																			<div className="rp-proofs">
																				{item.evidence.map((proof, index) =>
																					sourceButton(entry, proof, index),
																				)}
																			</div>
																		)}
																	</div>
																</div>
															))}
															{hiddenCount > 0 && (
																<p className="rp-hidden-count">
																	+{hiddenCount} more{" "}
																	{hiddenCount === 1 ? "finding" : "findings"}{" "}
																	in the details below.
																</p>
															)}
														</div>
													) : (
														<div className="rp-unknown-box">
															<div
																className="rp-unknown-avatar"
																aria-hidden="true"
															>
																<CornerPeeker size={44} />
															</div>
															<div>
																<strong>
																	Still waiting on clear wording
																</strong>
																<p className="rp-unknown">
																	We still need evidence to check this option.
																	Open the saved passages below to read the
																	official text directly.
																</p>
															</div>
														</div>
													)}
												</div>
											</div>

											<details className="rp-more">
												<summary>
													All conditions & sources
													<span>
														{entry.citations.length}{" "}
														{entry.citations.length === 1
															? "passage"
															: "passages"}
													</span>
												</summary>
												<div className="rp-more-body">
													{entry.answer?.conditions?.length > 0 && (
														<section aria-label="All eligibility findings">
															<h3>Conditions we looked at</h3>
															<ul className="rp-conditions">
																{entry.answer.conditions.map((item) => (
																	<li key={item.requirementId}>
																		<p className="rp-finding-title">
																			<strong>{requirementName(item)}</strong>
																			<span className={`is-${item.status}`}>
																				{stateWord[item.status] ??
																					stateWord.unknown}
																			</span>
																		</p>
																		<p>
																			{item.evidence.length ||
																			item.status !== "unknown"
																				? item.explanation
																				: "The available sources do not establish this yet."}
																		</p>
																		{item.evidence.length > 0 && (
																			<div className="rp-proofs">
																				{item.evidence.map((proof, index) =>
																					sourceButton(entry, proof, index),
																				)}
																			</div>
																		)}
																	</li>
																))}
															</ul>
														</section>
													)}
													{!entry.answer && entry.qualification && (
														<section aria-label="Why this result">
															<h3>
																{mismatch
																	? "Why it does not fit"
																	: entry.qualification.status === "supported"
																		? "Conditions our records support"
																		: "What still needs checking"}
															</h3>
															<ul className="rp-plain">
																{(mismatch
																	? entry.qualification.reasons
																	: entry.qualification.status === "supported"
																		? entry.qualification.supported
																		: entry.qualification.unresolved
																).map((text, i) => (
																	<li key={i}>{text}</li>
																))}
															</ul>
														</section>
													)}
													{entry.citations.length > 0 && (
														<section aria-label="Sources">
															<h3>Sources</h3>
															<div className="rp-sources">
																{entry.citations.map((citation, i) => (
																	<button
																		className="rp-source"
																		type="button"
																		key={citation.id}
																		onClick={() => inspect(entry, citation)}
																	>
																		<BookOpen size={16} />
																		<span>
																			Source {i + 1}
																			<small>
																				{host(citation.evidence.url)}
																				{citation.evidence.locator
																					? `, ${citation.evidence.locator}`
																					: citation.evidence.page
																						? `, page ${citation.evidence.page}`
																						: ""}
																			</small>
																		</span>
																		<ArrowUpRight size={14} />
																	</button>
																))}
															</div>
														</section>
													)}
													<section aria-label="Dates and recorded checks">
														<h3>Dates and recorded checks</h3>
														<dl className="rp-facts">
															<div>
																<dt>Deadline</dt>
																<dd>
																	{entry.deadline
																		? new Date(
																				entry.deadline,
																			).toLocaleDateString("en-IN")
																		: "Not recorded"}
																</dd>
															</div>
															<div>
																<dt>Academic year</dt>
																<dd>{entry.academicYear || "Not recorded"}</dd>
															</div>
															<div>
																<dt>Rule checks</dt>
																<dd>
																	{entry.matching.passedCount} passed,{" "}
																	{entry.matching.failedCount} failed,{" "}
																	{entry.matching.unknownCount} unknown
																</dd>
															</div>
														</dl>
														{entry.statusReason && <p>{entry.statusReason}</p>}
														{entry.matching.missingFields.length > 0 && (
															<p>
																Missing details:{" "}
																{entry.matching.missingFields
																	.map((field) => FIELDS[field].label)
																	.join(", ")}
															</p>
														)}
														{entry.sourceChecks?.length ? (
															entry.sourceChecks.map((check) => (
																<p key={check.snapshotId}>
																	{sourceCheckText(check)} on{" "}
																	{new Date(check.checkedAt).toLocaleString(
																		"en-IN",
																	)}
																</p>
															))
														) : (
															<p>
																Official source checks were not performed by
																this investigation. These excerpts come from
																saved sources.
															</p>
														)}
													</section>
												</div>
											</details>
										</article>
									);
								})}
							</section>
						</>
					)}
					{selected.length > 0 && (
						<section className="rp-tray" aria-label="Comparison tray">
							<strong>
								<Columns3 size={18} /> {selected.length} of 3 selected
							</strong>
							<div className="rp-tray-items">
								{selected.map((entry) => (
									<button
										type="button"
										key={entry.schemeId}
										aria-label={`Remove ${entry.title} from comparison`}
										onClick={() => toggleComparison(entry.schemeId)}
									>
										<span>{entry.title}</span>
										<X size={13} />
									</button>
								))}
							</div>
							{selected.length === 1 && (
								<small>Choose one more to compare.</small>
							)}
							<button
								type="button"
								ref={compareButtonRef}
								className="rp-tray-go"
								disabled={selected.length < 2}
								onClick={openComparison}
							>
								Compare {selected.length}{" "}
								{selected.length === 1 ? "option" : "options"}{" "}
								<ArrowRight size={15} />
							</button>
						</section>
					)}
					<section
						className="rp-checklist"
						id="research-next-steps"
						aria-label="Optional application checklist"
					>
						<div className="rp-checklist-head">
							<h2 className="rp-sub">
								<ListChecks size={21} aria-hidden="true" /> Application
								checklist
							</h2>
							<span>
								{checked.length} of {tasks.length} done
							</span>
						</div>
						<div
							className="rp-progress"
							role="progressbar"
							aria-label="Checklist progress"
							aria-valuemin={0}
							aria-valuemax={tasks.length}
							aria-valuenow={checked.length}
						>
							<i
								style={{
									transform: `scaleX(${checked.length / tasks.length})`,
								}}
							/>
						</div>
						<ul className="rp-tasks">
							{tasks.map((task) => (
								<li key={task}>
									<label className="rp-task">
										<input
											type="checkbox"
											checked={checked.includes(task)}
											onChange={() =>
												setChecked((current) =>
													current.includes(task)
														? current.filter((t) => t !== task)
														: [...current, task],
												)
											}
										/>
										<span>{task}</span>
									</label>
								</li>
							))}
						</ul>
						<p className="rp-checklist-note">
							Personal reminders only. Ticking a box does not verify eligibility
							or submit an application.
						</p>
					</section>
					<section className="rp-refine">
						<div className="rp-refine-copy">
							<span className="rp-refine-art" aria-hidden="true">
								<CornerPeeker size={42} />
							</span>
							<p>
								<strong>Want to narrow it down?</strong> Add a detail and we’ll
								check again.
							</p>
						</div>
						<Link
							className="nv-button"
							to="/navigator/ask"
							state={{ brief: run.goal }}
						>
							Refine your question <ArrowRight size={16} />
						</Link>
					</section>
					<details className="rp-research">
						<summary>
							<span className="rp-research-icon" aria-hidden="true">
								<SlidersHorizontal size={16} />
							</span>
							<span className="rp-research-title">
								<strong>Research details</strong>
								<small>How your question was read and what was checked</small>
							</span>
						</summary>
						<div className="rp-research-body">
							<p className="rp-research-note">
								<Info size={16} />
								<span>
									These findings cover saved sources and recorded rules. The
									scholarship provider confirms final eligibility and current
									dates.
								</span>
							</p>

							<div className="rp-research-col">
								{plan.intent && (
									<section
										aria-label={
											plan.intent.status === "needs_clarification"
												? "How your question was read"
												: "Request interpretation"
										}
									>
										<h3 className="rp-sub">What you asked for</h3>
										{asked.length > 0 && (
											<ul className="rp-asked-list">
												{asked.map(({ key, text }) => {
													const [label, value] = splitCondition(text);
													return (
														<li key={key}>
															{label && <span>{label}</span>}
															<strong>{value}</strong>
														</li>
													);
												})}
											</ul>
										)}
										{plan.intent.unresolved.length > 0 && (
											<p className="rp-unresolved">
												<CircleHelp size={15} />
												<span>
													Still to check: {plan.intent.unresolved.join(", ")}.
													These conditions have not been resolved.
												</span>
											</p>
										)}
									</section>
								)}

								{plan.coverage && (
									<section aria-label="Retrieval coverage">
										<h3 className="rp-sub">What was checked</h3>
										<dl className="rp-stats">
											<div>
												<dt>examined</dt>
												<dd>{plan.coverage.reviewed.length}</dd>
											</div>
											<div>
												<dt>left for further research</dt>
												<dd>{plan.coverage.deferred.length}</dd>
											</div>
											<div>
												<dt>excluded by recorded conditions</dt>
												<dd>{plan.coverage.excluded.length}</dd>
											</div>
										</dl>
									</section>
								)}
							</div>

							<div className="rp-research-foot">
								<Link
									className="rp-history"
									to={`/navigator/investigation${query}`}
								>
									Open activity history <ArrowRight size={15} />
								</Link>
							</div>
						</div>
					</details>
				</>
			)}
			<SourceDrawer source={source} onClose={() => openSource(null)} />
		</>
	);
}
