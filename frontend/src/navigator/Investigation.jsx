import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
	Activity,
	ArrowRight,
	ArrowUpRight,
	BookOpen,
	Check,
	Compass,
	Gauge,
	Play,
	Search,
	Square,
	Undo2,
} from "lucide-react";
import {
	SceneStage,
	StageRail,
	NowLine,
	CountdownRing,
	Meter,
} from "./InvestigationStage";
import { investigationActivity } from "./investigationActivity";
import HomeStateSelect from "./HomeStateSelect";
import ResearchRecovery from "./ResearchRecovery";
import InterpretationRecovery from "./InterpretationRecovery";
import useDialogFocus from "../hooks/useDialogFocus";
import useBodyScrollLock from "../hooks/useBodyScrollLock";
import {
	FIELDS,
	selectedProfile,
	researchQuotaNotice,
	researchRetryTime,
} from "./contracts";
import { authDestination } from "../utils/authNavigation";

const TOOL_LABELS = {
	searchScholarships: "Find scholarships",
	findGuidelinePassages: "Read scholarship guidelines",
	checkOfficialSource: "Check the official page",
	retrieveOfficialGuideline: "Open the official guideline",
	evaluateMatches: "Check eligibility conditions",
	requestClarification: "Ask about missing details",
	finishInvestigation: "Put findings together",
	unknown: "Unsupported tool request",
};
const STATES = {
	ready: "Progress saved",
	queued: "Queued for background research",
	running: "Research in progress",
	awaiting_input: "A quick check-in",
	completed: "Research notes ready",
	cancelled: "Investigation cancelled",
	partial: "Research needs attention",
	interrupted: "Progress saved after interruption",
	quota_exhausted: "Research allowance reached",
};

function eventTitle(event, workflow) {
	if (event.action === "find_alternatives") return "Explore related programmes";
	if (event.action === "correct_intent")
		return "Correct the question interpretation";
	if (event.action === "research_decision")
		return "Choose the next useful research step";
	if (event.action === "prepare_notes")
		return "Prepare notes from collected evidence";
	if (event.tool) return TOOL_LABELS[event.tool] || "Research tool";
	if (event.action === "answer_evidence") return "Explain the source evidence";
	if (event.type === "model_failed")
		return "Request interpretation unavailable";
	return workflow === "catalogue_v1"
		? "Understand your question"
		: "Choose the next research step";
}

function eventDetail(event) {
	if (event.type === "model_retrying")
		return "Retrying after a temporary connection issue";
	if (event.type.endsWith("started")) return "Started";
	if (event.type.endsWith("failed")) return "Could not complete";
	if (event.tool === "findGuidelinePassages" && event.resultCount != null)
		return `${event.resultCount} source excerpts`;
	return "Completed";
}

function eventStamp(event) {
	const raw = event.at ?? event.createdAt ?? event.timestamp ?? event.time;
	const date = raw ? new Date(raw) : null;
	if (!date || Number.isNaN(date.getTime())) return `#${event.sequence}`;
	return date.toLocaleTimeString("en-IN", {
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

function phaseFor({ run, activity, interpretationStopped }) {
	if (!run) return null;
	if (interpretationStopped) return { label: "Needs attention", tone: "alert" };
	if (run.status === "completed") return { label: "Complete", tone: "done" };
	if (run.status === "queued") return { label: "Queued", tone: "idle" };
	if (activity.working) {
		if (activity.mood === "rules")
			return { label: "Evaluating eligibility", tone: "live" };
		if (activity.mood === "planning")
			return { label: "Reading your question", tone: "live" };
		return { label: "Searching official sources", tone: "live" };
	}
	if (run.status === "awaiting_input")
		return { label: "Waiting for details", tone: "idle" };
	if (run.status === "cancelled") return { label: "Cancelled", tone: "idle" };
	if (run.status === "quota_exhausted")
		return { label: "Allowance reached", tone: "alert" };
	return { label: "Paused", tone: "idle" };
}

function Clarification({ run, research }) {
	const [answers, setAnswers] = useState({}),
		[error, setError] = useState("");
	const dialogRef = useDialogFocus(true);
	useBodyScrollLock(true);
	const submit = (event) => {
		event.preventDefault();
		try {
			const chosen = selectedProfile(answers, run.clarification.fields);
			if (!Object.keys(chosen).length) {
				setError("Provide a requested detail, or skip for now.");
				return;
			}
			research.drive(run, { skip: false, answers: chosen });
			setAnswers({});
			setError("");
		} catch (e) {
			setError(e.message);
		}
	};
	return (
		<div className="nvi-modal">
			<div
				className="nvi-modal-card"
				role="dialog"
				aria-modal="true"
				aria-labelledby="nvi-clarify-title"
				ref={dialogRef}
				tabIndex={-1}
			>
				<span className="nvi-clarify-icon" aria-hidden="true">
					<Compass size={25} />
				</span>
				<h2 id="nvi-clarify-title">A quick detail before we continue</h2>
				<form className="nv-clarification" autoComplete="off" onSubmit={submit}>
					<p className="nvi-clarify-help">
						Skip any you prefer to leave unknown. We’ll flag what still needs
						checking.
					</p>
					<div className="nv-field-grid">
						{run.clarification.fields.map((field) => {
							const definition = FIELDS[field],
								props = {
									id: `nv-answer-${field}`,
									value: answers[field] ?? "",
									onChange: (event) => {
										setAnswers((current) => ({
											...current,
											[field]: event.target.value,
										}));
										setError("");
									},
								};
							return (
								<label key={field} htmlFor={props.id}>
									{definition.label}
									{field === "state" ? (
										<HomeStateSelect {...props} />
									) : definition.options ? (
										<select {...props}>
											<option value="">Not provided</option>
											{definition.options.map((option) => {
												const [value, label] = Array.isArray(option)
													? option
													: [option, option];
												return (
													<option key={value} value={value}>
														{label}
													</option>
												);
											})}
										</select>
									) : (
										<input
											{...props}
											type={definition.max === undefined ? "text" : "number"}
											min={definition.max === undefined ? undefined : 0}
											max={definition.max}
											step="any"
											maxLength={200}
											placeholder="Optional"
										/>
									)}
								</label>
							);
						})}
					</div>
					{error && (
						<p className="nv-field-error" role="alert">
							{error}
						</p>
					)}
					<div className="nvi-modal-actions">
						<button
							className="nv-button"
							disabled={research.busy}
							type="submit"
						>
							Continue investigation <ArrowRight size={16} aria-hidden="true" />
						</button>
						<button
							className="nvi-skip"
							disabled={research.busy}
							type="button"
							aria-label="Skip for now"
							onClick={() => {
								setAnswers({});
								research.drive(run, { skip: true, answers: {} });
							}}
						>
							Skip
						</button>
					</div>
				</form>
			</div>
		</div>
	);
}

export default function Investigation({ research, signedIn, query }) {
	const { run, busy, loading } = research;
	const navigate = useNavigate();
	const feedRef = useRef(null);
	const recoveryRun = useRef(null);
	const [preparingNotes, setPreparingNotes] = useState(false);
	const [reviewing, setReviewing] = useState(false);
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	useEffect(() => {
		if (
			run?.runId &&
			run.runId === recoveryRun.current &&
			run.status === "completed"
		) {
			recoveryRun.current = null;
			navigate(`/navigator/plan?run=${run.runId}`);
		}
	}, [run?.runId, run?.status, navigate]);
	const eventCount = run?.events?.length ?? 0;
	useEffect(() => {
		const feed = feedRef.current;
		if (feed) feed.scrollTop = feed.scrollHeight;
	}, [eventCount]);
	const activity = investigationActivity(run, busy);
	const retryAt = ["cancelled", "completed"].includes(run?.status)
		? null
		: run?.error?.retryAt;
	const remaining = retryAt
		? Math.max(0, Math.ceil((Date.parse(retryAt) - now) / 1000))
		: 0;
	const quotaNotice = researchQuotaNotice(run),
		retryTime = researchRetryTime(retryAt);
	const interpretationStopped =
		["catalogue_v1", "adaptive_v2"].includes(run?.workflow) &&
		!run.catalogueNoAI &&
		!["completed", "cancelled"].includes(run.status) &&
		[
			"MODEL_PROTOCOL",
			"INVALID_RESEARCH_INTENT",
			"PROVIDER_RESPONSE_INVALID",
			"PROVIDER_AUTH",
			"PROVIDER_REQUEST_REJECTED",
		]
			.concat(
				run.usage.modelCalls >= run.limits.maxModelCalls
					? ["PROVIDER_TIMEOUT", "PROVIDER_UNAVAILABLE"]
					: [],
			)
			.includes(run.error?.code) &&
		run.usage.modelCalls > 0 &&
		run.usage.toolCalls === 0;
	const retryable =
		run &&
		!interpretationStopped &&
		![
			"MODEL_LIMIT",
			"TOOL_LIMIT",
			"CONTEXT_LIMIT",
			"MODEL_CHANGED",
			"CHECKPOINT_INCOMPATIBLE",
			"CHECKPOINT_INVALID",
		].includes(run.error?.code) &&
		!["queued", "running", "completed", "cancelled", "awaiting_input"].includes(
			run.status,
		);
	const canUseEvidence =
		run &&
		!busy &&
		["ready", "partial", "interrupted", "quota_exhausted"].includes(
			run.status,
		) &&
		run.collectedPassageCount > 0 &&
		!["SOURCE_CHANGED", "SCHEME_UNAVAILABLE", "CHECKPOINT_INVALID"].includes(
			run.error?.code,
		);
	const canResearchCatalogue =
		run &&
		!busy &&
		!canUseEvidence &&
		["ready", "partial", "interrupted", "quota_exhausted"].includes(run.status);
	const continuesWithAI =
		!["catalogue_v1", "adaptive_v2"].includes(run?.workflow) ||
		(!run.catalogueNoAI && run.usage.modelCalls < run.limits.maxModelCalls);
	const phase = phaseFor({ run, activity, interpretationStopped });
	async function reviewFailedQuestion() {
		if (reviewing || busy || !interpretationStopped) return;
		setReviewing(true);
		try {
			const brief = run.goal,
				cancelled = await research.cancel();
			if (cancelled?.status === "cancelled")
				navigate("/navigator/ask", { state: { brief } });
		} finally {
			setReviewing(false);
		}
	}
	async function finishCollectedEvidence() {
		setPreparingNotes(true);
		try {
			const next = await research.prepareNotes();
			if (next?.status === "queued") recoveryRun.current = next.runId;
			if (next?.plan) navigate(`/navigator/plan?run=${next.runId}`);
		} finally {
			setPreparingNotes(false);
		}
	}
	async function searchWithoutAI() {
		setPreparingNotes(true);
		try {
			const next = await research.researchCatalogue();
			if (next?.status === "queued") recoveryRun.current = next.runId;
			if (next?.plan) navigate(`/navigator/plan?run=${next.runId}`);
		} finally {
			setPreparingNotes(false);
		}
	}

	const headline =
		run?.status === "queued"
			? "Research is queued"
			: activity.working
				? activity.mood === "rules"
					? "Checking what fits"
					: activity.mood === "read"
						? "Reading the guidelines"
						: activity.mood === "planning"
							? "Understanding your question"
							: "Finding scholarships"
				: run?.status === "completed"
					? run.plan.answer?.status === "partial"
						? "Findings ready. A few checks remain."
						: run.plan.entries.length
							? "Your findings are ready"
							: "No supported matches yet"
					: run?.status === "cancelled"
						? "Research cancelled"
						: run?.status === "quota_exhausted"
							? "Research paused."
							: run?.status === "awaiting_input"
								? "Waiting for your details."
								: "Progress saved.";
	const summary = preparingNotes
		? "Preparing notes from the saved excerpts and recorded rules."
		: ["queued", "running"].includes(run?.status)
			? "You can leave this page and return to your saved investigation later."
			: activity.working
				? ""
				: run?.status === "completed"
					? run.plan.answer?.status === "partial"
						? "Open your findings to see what fits and what still needs checking."
						: run.plan.entries.length
							? "Review the supporting passages and unresolved conditions before applying."
							: "No sufficiently supported shortlist could be prepared from the recorded catalogue. That does not mean no scholarship exists."
					: run?.status === "cancelled"
						? "Research has stopped and its temporary eligibility inputs have been cleared."
						: quotaNotice && !canUseEvidence
							? "AI research paused before usable excerpts were saved. You can prepare catalogue notes without AI."
							: run?.error?.message || "";

	return (
		<>
			{run && (
			<header
				className={`nvi-mission${interpretationStopped ? " is-stopped" : ""}${phase?.tone === "live" ? " is-live" : ""}`}
			>
				<div className="nvi-mission-main">
					<Link
						className="nvi-back"
						to="/navigator/ask"
						aria-label="Your research desk"
					>
						<Undo2 size={16} aria-hidden="true" />
					</Link>
					<div className="nvi-mission-text">
						<h1>“{run.goal}”</h1>
						<div className="nvi-mission-meta">
							<span className={`nvi-phase is-${phase.tone}`}>
								<i aria-hidden="true" />
								{phase.label}
							</span>
							<span className="nv-state" role="status">
								<span
									className={`nv-state-dot ${busy || ["queued", "running"].includes(run.status) ? "" : "nv-dot-paused"}`}
								/>
								{preparingNotes
									? "Preparing collected evidence…"
									: busy
										? "Saving your request…"
										: interpretationStopped
											? "Question saved · research not started"
											: quotaNotice?.label || STATES[run.status]}
							</span>
						</div>
					</div>
				</div>
				<div className="nvi-controls">
					{!["completed", "cancelled"].includes(run.status) && (
						<button
							type="button"
							className="nvi-ghost is-danger"
							aria-label="Cancel research"
							onClick={research.cancel}
						>
							<Square size={12} aria-hidden="true" />
							Cancel
						</button>
					)}
				</div>
			</header>
			)}
			{!run ? (
				<div className="nv-empty">
					<SceneStage mood="empty" />
					<h2>
						{loading
							? "Opening your notes…"
							: signedIn
								? "Start with a question"
								: "Sign in to start research"}
					</h2>
					<Link
						className="nv-button"
						to={
							signedIn
								? "/navigator/ask"
								: authDestination("/login", "/navigator/ask")
						}
					>
						{signedIn ? "Open the research desk" : "Sign in to research"}
						<ArrowRight size={16} />
					</Link>
				</div>
			) : (
				<>
					<div className="nvi-cockpit">
						<section
							className={`nv-work-panel nvi-stage${activity.working ? " is-busy" : ""}`}
							aria-label="Investigation workspace"
						>
							<div className="nv-work-content">
								{!interpretationStopped && (
									<StageRail
										events={run.events}
										busy={busy}
										status={run.status}
									/>
								)}
								{interpretationStopped ? (
									<InterpretationRecovery
										code={run.error?.code}
										message={run.error?.message}
										reviewing={reviewing}
										disabled={busy || research.available === false}
										preparing={preparingNotes}
										onReview={reviewFailedQuestion}
										onBrowse={searchWithoutAI}
									/>
								) : (
									<div className="nv-status-view nvi-live">
										<div className="nvi-live-top">
											<SceneStage mood={activity.mood} chips={activity.chips}>
												{remaining > 0 && (
													<CountdownRing key={retryAt} remaining={remaining} />
												)}
											</SceneStage>
											<div className="nvi-live-copy">
												{activity.label && <NowLine label={activity.label} />}
												<h2>{headline}</h2>
												{summary && <p>{summary}</p>}
												{activity.working && activity.chips?.length > 0 && (
													<ul
														className="nvi-reading"
														aria-label="Currently reading"
													>
														{activity.chips.slice(0, 4).map((chip) => (
															<li key={chip.key}>
																<BookOpen size={13} aria-hidden="true" />
																{chip.label}
															</li>
														))}
													</ul>
												)}
											</div>
										</div>
										{quotaNotice && (
											<div className="nv-status-note" role="status">
												<strong>{quotaNotice.label}</strong>
												<p>{quotaNotice.message}</p>
												{retryTime && (
													<p>
														Retry after{" "}
														<time dateTime={retryAt}>{retryTime}</time>
													</p>
												)}
												<p>
													Your progress is saved. Continue when the allowance is
													available.
												</p>
												{retryTime && remaining <= 0 && (
													<p>
														The retry time has passed. You can choose to
														continue.
													</p>
												)}
											</div>
										)}
										{!quotaNotice && remaining > 0 && (
											<div className="nv-status-note" role="status">
												Retry after {retryTime}
											</div>
										)}
										<div className="nvi-actions">
											{run.status === "completed" && (
												<Link
													className="nv-button"
													to={`/navigator/plan${query}`}
												>
													View your findings <ArrowRight size={16} />
												</Link>
											)}
											{(canUseEvidence || canResearchCatalogue) && (
												<ResearchRecovery
													hasEvidence={canUseEvidence}
													count={run.collectedPassageCount}
													disabled={
														research.available === false ||
														preparingNotes ||
														reviewing
													}
													onRecover={
														canUseEvidence
															? finishCollectedEvidence
															: searchWithoutAI
													}
												/>
											)}
											{!busy && retryable && (
												<button
													className={
														canUseEvidence
															? "nv-button nv-button-paper"
															: "nv-button"
													}
													title={
														continuesWithAI
															? "Makes another AI request and uses your provider allowance."
															: "Continues catalogue research without another AI request."
													}
													type="button"
													disabled={
														(continuesWithAI && remaining > 0) ||
														research.available === false
													}
													onClick={() => research.drive(run)}
												>
													<Play size={16} />
													Continue research
												</button>
											)}
											{!busy &&
												["queued", "running", "interrupted"].includes(
													run.status,
												) && (
													<button
														className="nv-text-link"
														type="button"
														onClick={research.refresh}
													>
														Refresh saved progress
													</button>
												)}
											{!busy && run.status !== "completed" && (
												<Link className="nv-text-link" to="/scholarships">
													Explore the catalogue <ArrowUpRight size={15} />
												</Link>
											)}
										</div>
										<dl className="nvi-snapshot" aria-label="Research progress">
											<div>
												<dt>Actions finished</dt>
												<dd>
													{
														run.events.filter(
															(event) => event.type === "tool_completed",
														).length
													}
												</dd>
											</div>
											<div>
												<dt>Source excerpts</dt>
												<dd>
													{Math.max(
														run.collectedPassageCount ?? 0,
														new Set(
															run.plan?.entries.flatMap((entry) =>
																entry.citations.map((citation) => citation.id),
															) ?? [],
														).size,
													)}
												</dd>
											</div>
											<div>
												<dt>Eligibility checks</dt>
												<dd>
													{
														run.events.filter(
															(event) =>
																event.type === "tool_completed" &&
																event.tool === "evaluateMatches",
														).length
													}
												</dd>
											</div>
										</dl>
									</div>
								)}
							</div>
						</section>

						<aside className="nvi-side">
							<section className="nvi-audit" aria-label="Research activity">
								<div className="nvi-panel-head">
									<span>
										<Activity size={16} aria-hidden="true" /> Activity
									</span>
									<b>{run.events.length}</b>
								</div>
								<ol
									className="nvi-feed"
									ref={feedRef}
									tabIndex={0}
									aria-label="Activity feed"
								>
									{run.events.length ? (
										run.events.map((event) => {
											const tone = event.type.endsWith("completed")
												? "done"
												: event.type.endsWith("failed")
													? "failed"
													: "live";
											const isLive =
												tone === "live" &&
												activity.working &&
												event === run.events.at(-1) &&
												event.type.endsWith("started");
											return (
												<li
													key={event.sequence}
													className={`nvi-event is-${tone}${isLive ? " is-current" : ""}`}
												>
													<span className="nvi-event-icon" aria-hidden="true">
														{tone === "done" ? (
															<Check size={14} />
														) : event.tool ? (
															<BookOpen size={14} />
														) : (
															<Search size={14} />
														)}
													</span>
													<div>
														<div className="nvi-event-row">
															<span className="nvi-badge">
																{tone === "done"
																	? "Done"
																	: tone === "failed"
																		? "Failed"
																		: isLive
																			? "Running"
																			: "Started"}
															</span>
															<span className="nvi-event-time">
																{eventStamp(event)}
															</span>
														</div>
														<strong>{eventTitle(event, run.workflow)}</strong>
														<span
															className={`nvi-event-detail${event.resultCount != null ? " nv-result-count" : ""}`}
														>
															{eventDetail(event)}
														</span>
													</div>
												</li>
											);
										})
									) : (
										<li className="nvi-event is-idle">
											<span className="nvi-event-icon" aria-hidden="true">
												<Compass size={14} />
											</span>
											<div>
												<strong>Brief ready</strong>
												<span className="nvi-event-detail">
													Waiting for the first action
												</span>
											</div>
										</li>
									)}
								</ol>
							</section>

							<details
								className="nvi-resources"
								aria-label="Investigation usage"
							>
								<summary className="nvi-panel-head">
									<span>
										<Gauge size={16} aria-hidden="true" /> Research allowance
									</span>
								</summary>
								<div className="nvi-res">
									<span>
										<strong>
											{run.usage.modelCalls}/{run.limits.maxModelCalls}
										</strong>{" "}
										AI requests
									</span>
									<Meter
										value={run.usage.modelCalls}
										max={run.limits.maxModelCalls}
										label="Model call allowance used"
									/>
								</div>
								<div className="nvi-res">
									<span>
										<strong>
											{run.usage.toolCalls}/{run.limits.maxToolCalls}
										</strong>{" "}
										research actions
									</span>
									<Meter
										value={run.usage.toolCalls}
										max={run.limits.maxToolCalls}
										label="Tool call allowance used"
									/>
								</div>
								<div className="nvi-res-foot">
									<span>
										<strong>
											{run.usage.inputTokens + run.usage.outputTokens}
										</strong>{" "}
										reported tokens
										{run.usage.tokenUsageIncomplete ? " (incomplete)" : ""}
									</span>
									<span>
										Expires{" "}
										{new Date(run.expiresAt).toLocaleDateString("en-IN")}
									</span>
								</div>
							</details>
						</aside>
					</div>
					{run.status === "awaiting_input" &&
						!busy &&
						!interpretationStopped && (
							<Clarification
								key={`${run.runId}-${run.revision}`}
								run={run}
								research={research}
							/>
						)}
				</>
			)}
		</>
	);
}
