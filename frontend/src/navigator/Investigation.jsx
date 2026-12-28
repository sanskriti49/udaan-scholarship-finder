import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
	ArrowRight,
	BookOpen,
	Check,
	LoaderCircle,
	Play,
	Square,
	X,
} from "lucide-react";
import { toast } from "sonner";
import {
	SceneStage,
	StageRail,
	NowLine,
	CountdownRing,
	Meter,
} from "./InvestigationStage";
import { activityLog, investigationActivity } from "./investigationActivity";
import AskedQuestion from "./AskedQuestion";
import ResearchRecovery from "./ResearchRecovery";
import InterpretationRecovery from "./InterpretationRecovery";
import { DetailField } from "./YourDetails";
import { DETAIL_FIELDS, detailErrors, detailLabel, detailText, runProfile, SOURCE_TEXT } from "./applicantDetails";
import { CornerPeeker } from "../components/AnimatedIllustrations";
import { researchQuotaNotice, researchRetryTime } from "./contracts";
import { runErrorText } from "./navigatorErrors.js";
import { authDestination } from "../utils/authNavigation";

const STATES = {
	ready: "Saved. Not finished yet",
	queued: "In the queue",
	running: "In progress",
	awaiting_input: "Waiting for you",
	completed: "Answer ready",
	cancelled: "Stopped",
	partial: "Paused",
	interrupted: "Paused",
	quota_exhausted: "Paused",
};

function Clarification({ run, research, applicant, signedIn }) {
	const fields = run.clarification.fields;
	const [answers, setAnswers] = useState(() => Object.fromEntries(fields.map((field) => [field, applicant.details[field] ?? ""])));
	const [errors, setErrors] = useState({}), [message, setMessage] = useState(""), [keep, setKeep] = useState(true);
	const headingRef = useRef(null), formRef = useRef(null);
	useEffect(() => {
		headingRef.current?.focus({ preventScroll: true });
		headingRef.current?.scrollIntoView({ behavior: "auto", block: "center" });
	}, []);
	const submit = (event) => {
		event.preventDefault();
		const problems = detailErrors(answers), first = Object.keys(problems)[0], chosen = runProfile(answers);
		setErrors(problems);
		if (first) {
			formRef.current?.querySelector(`#nv-answer-${first}`)?.focus();
			return;
		}
		if (!Object.keys(chosen).length) {
			setMessage("Add at least one answer, or choose “Skip for now”.");
			return;
		}
		// Kept for the rest of this visit either way, so it is never asked for twice.
		applicant.update({ ...applicant.details, ...Object.fromEntries(fields.filter((field) => answers[field] !== "").map((field) => [field, answers[field]])) }, { keep: keep && signedIn })
			.then((saved) => { if (!saved) toast.error("We couldn’t save this to your profile, but we’re using it for this question."); });
		research.drive(run, { skip: false, answers: chosen });
	};
	return (
		<form className="nv-clarification nva-clarify" ref={formRef} onSubmit={submit} autoComplete="off" noValidate aria-labelledby="nva-clarify-title">
			<div className="nva-chat">
				<span className="nva-avatar" aria-hidden="true"><CornerPeeker size={44} /></span>
				<div className="nva-bubble">
					<h2 id="nva-clarify-title" ref={headingRef} tabIndex={-1}>{fields.length === 1 ? "One quick question" : "A few quick questions"}</h2>
					<p>This helps us tell you what you really qualify for. Skip anything you’d rather not share.</p>
				</div>
			</div>
			<div className="nva-editor-fields">
				{fields.map((field) => (
					<DetailField key={field} prefix="nv-answer" field={field} value={answers[field]} error={errors[field]} why
						onChange={(value) => { setAnswers((current) => ({ ...current, [field]: value })); setErrors((current) => ({ ...current, [field]: undefined })); setMessage(""); }} />
				))}
			</div>
			{message && <p className="nva-error" role="alert">{message}</p>}
			{signedIn && <label className="nva-check"><input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} /> Save to my profile, so I’m not asked again</label>}
			<div className="nva-editor-actions">
				<button className="nva-button" disabled={research.busy} type="submit">Continue <ArrowRight size={17} aria-hidden="true" /></button>
				<button className="nva-text" disabled={research.busy} type="button" onClick={() => research.drive(run, { skip: true, answers: {} })}>Skip for now</button>
			</div>
		</form>
	);
}

/** The details this question is using, and where each one came from. */
function DetailsInUse({ run, applicant }) {
	const used = run.applicant;
	if (!used) return null;
	const fields = DETAIL_FIELDS.filter((field) => used.sources[field]);
	return (
		<section className="nva-card nva-details" aria-labelledby="nva-used-title">
			<div className="nva-details-head"><h2 id="nva-used-title">Checking against</h2></div>
			{fields.length ? (
				<dl className="nva-facts">
					{fields.map((field) => <div key={field}><dt>{detailLabel(field)}</dt><dd>{(used.sources[field] !== "question" && detailText(field, applicant.details)) || SOURCE_TEXT[used.sources[field]]}</dd></div>)}
				</dl>
			) : <p>None of your details are being used, so the answer will be general.</p>}
		</section>
	);
}

export default function Investigation({ research, signedIn, query, applicant }) {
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
	const panelRef = useRef(null), wasAsking = useRef(false);
	const asksNow = run?.status === "awaiting_input" && !busy;
	useEffect(() => {
		// The form is taller than what replaces it, so bring the progress back into view.
		if (wasAsking.current && !asksNow) panelRef.current?.scrollIntoView({ behavior: "auto", block: "start" });
		wasAsking.current = asksNow;
	}, [asksNow]);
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
	const asking = run?.status === "awaiting_input" && !busy && !interpretationStopped;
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

	const answered = run?.plan?.entries.length > 0;
	const headline =
		run?.status === "queued" ? "You’re in the queue"
			: activity.working ? { rules: "Checking what fits you", read: "Reading the official rules", planning: "Understanding your question" }[activity.mood] ?? "Looking for scholarships"
				: run?.status === "completed" ? (run.plan.answer?.status === "partial" ? "Your answer is ready, with a few open points" : answered ? "Your answer is ready" : "We couldn’t find a good match yet")
					: run?.status === "cancelled" ? "Stopped"
						: run?.status === "quota_exhausted" ? "Taking a short break"
							: "Paused, with your progress saved";
	const summary = preparingNotes ? "Putting together what we’ve found so far."
		: ["queued", "running"].includes(run?.status) || activity.working ? "This can take a minute or two. You can leave this page and come back, it’s all saved."
			: run?.status === "completed" ? (run.plan.answer?.status === "partial" ? "See what fits and what still needs checking."
				: answered ? "See what fits, why, and what to do next." : "Nothing we’ve recorded clearly fits this question. That doesn’t mean no scholarship exists. Open your answer to see what you can try.")
				: run?.status === "cancelled" ? "We stopped looking and cleared the details you gave for this question."
					: quotaNotice && !canUseEvidence ? "We had to stop before reading any official rules. You can still see matching scholarships without AI."
						: runErrorText(run?.error);
	const status = preparingNotes ? "Putting your answer together…" : busy ? "Sending…" : interpretationStopped ? "Question saved. Not started yet" : quotaNotice?.label || STATES[run?.status];
	const live = busy || ["queued", "running"].includes(run?.status);
	const log = activityLog(run?.events, activity.working);

	if (!run) return (
		<div className="nva">
			<section className="nva-card nva-blank">
				<SceneStage mood="empty" />
				<h1>{loading ? "Opening your question…" : signedIn ? "No question open" : "Sign in to ask a question"}</h1>
				{!loading && <p>{signedIn ? "Ask something new, or pick one of your recent questions." : "Your questions and answers are private to your account."}</p>}
				{!loading && <Link className="nva-button" to={signedIn ? "/navigator/ask" : authDestination("/login", "/navigator/ask")}>{signedIn ? "Ask a question" : "Sign in"} <ArrowRight size={16} aria-hidden="true" /></Link>}
			</section>
		</div>
	);

	return (
		<div className="nva">
			<header className="nva-card nva-question">
				<div className="nva-question-main">
					<span className="nva-kicker">You asked</span>
					<AskedQuestion as="h1" text={run.goal} />
					<div className="nva-question-status">
						<span className={`nv-state${live ? " is-live" : ""}`} role="status">
							{live ? <LoaderCircle size={15} className="nva-spin" aria-hidden="true" /> : run.status === "completed" ? <Check size={15} aria-hidden="true" /> : null}
							{status}
						</span>
					</div>
				</div>
				{!["completed", "cancelled"].includes(run.status) && (
					<button type="button" className="nva-button is-small is-plain" aria-label="Stop looking" onClick={research.cancel}><Square size={12} aria-hidden="true" /> Stop</button>
				)}
			</header>

			<div className="nva-ask">
				<section ref={panelRef} className={`nva-card nv-work-panel nva-progress${activity.working ? " is-busy" : ""}`} aria-label="Progress">
					{!interpretationStopped && <StageRail events={run.events} busy={busy} status={run.status} />}
					{interpretationStopped ? (
						<InterpretationRecovery code={run.error?.code} message={runErrorText(run.error)} reviewing={reviewing} disabled={busy || research.available === false}
							preparing={preparingNotes} onReview={reviewFailedQuestion} onBrowse={searchWithoutAI} />
					) : asking ? (
						<Clarification key={`${run.runId}-${run.revision}`} run={run} research={research} applicant={applicant} signedIn={signedIn} />
					) : (
						<>
							<div className="nva-now">
								<SceneStage mood={activity.mood}>{remaining > 0 && <CountdownRing key={retryAt} remaining={remaining} />}</SceneStage>
								<div>
									{activity.label && <NowLine label={activity.label} />}
									<h2>{headline}</h2>
									{summary && <p>{summary}</p>}
									{run.collectedPassageCount > 0 && run.status !== "completed" && <p className="nva-tally"><BookOpen size={15} aria-hidden="true" /> {run.collectedPassageCount} official {run.collectedPassageCount === 1 ? "extract" : "extracts"} read so far</p>}
								</div>
							</div>
							{quotaNotice && (
								<div className="nv-status-note nva-note is-warning" role="status">
									<div>
										<strong>{quotaNotice.label}</strong>
										<p>{quotaNotice.message}</p>
										{retryTime && (remaining > 0 ? <p>You can continue after <time dateTime={retryAt}>{retryTime}</time>.</p> : <p>You can continue now.</p>)}
									</div>
								</div>
							)}
							{!quotaNotice && remaining > 0 && <p className="nv-status-note nva-note is-warning" role="status">You can try again after {retryTime}.</p>}
							{(canUseEvidence || canResearchCatalogue) && (
								<ResearchRecovery hasEvidence={canUseEvidence} count={run.collectedPassageCount} disabled={research.available === false || preparingNotes || reviewing}
									onRecover={canUseEvidence ? finishCollectedEvidence : searchWithoutAI} />
							)}
							<div className="nva-editor-actions">
								{run.status === "completed" && <Link className="nva-button" to={`/navigator/plan${query}`}>See your answer <ArrowRight size={17} aria-hidden="true" /></Link>}
								{!busy && retryable && (
									<button className={`nva-button${canUseEvidence ? " is-plain" : ""}`} type="button" disabled={(continuesWithAI && remaining > 0) || research.available === false} onClick={() => research.drive(run)}>
										<Play size={16} aria-hidden="true" /> Continue
									</button>
								)}
								{run.status === "cancelled" && <Link className="nva-button" to="/navigator/ask" state={{ brief: run.goal }}>Ask again <ArrowRight size={17} aria-hidden="true" /></Link>}
								{!busy && ["queued", "running", "interrupted"].includes(run.status) && <button className="nva-text" type="button" onClick={research.refresh}>Check for updates</button>}
								{!busy && run.status !== "completed" && <Link className="nva-text" to="/scholarships">Browse scholarships meanwhile</Link>}
							</div>
						</>
					)}
				</section>

				<aside className="nva-side">
					<section className="nva-card nva-log" aria-label="What we’ve done so far">
						<h2>What we’ve done so far</h2>
						<ol className="nvi-feed" ref={feedRef} tabIndex={0} aria-label="Steps">
							{log.length ? log.map((step) => (
								<li key={step.key} className={`is-${step.tone}`}>
									<span aria-hidden="true">{step.tone === "done" ? <Check size={13} strokeWidth={3} /> : step.tone === "failed" ? <X size={13} strokeWidth={3} /> : <LoaderCircle size={13} className="nva-spin" />}</span>
									<div>{step.text}{step.tool === "findGuidelinePassages" && step.tone === "done" ? <small>{step.results === 0 ? "Nothing new found" : `${step.results} ${step.results === 1 ? "extract" : "extracts"} found`}</small> : step.times > 1 && <small>{step.times} times</small>}</div>
								</li>
							)) : <li className="is-idle"><span aria-hidden="true" /><div>Getting ready…</div></li>}
						</ol>
					</section>
					<DetailsInUse run={run} applicant={applicant} />
					<details className="nva-tech">
						<summary>Technical details</summary>
						<div>
							<p><span>AI requests used</span><strong>{run.usage.modelCalls} of {run.limits.maxModelCalls}</strong></p>
							<Meter value={run.usage.modelCalls} max={run.limits.maxModelCalls} label="AI requests used" />
							<p><span>Lookups used</span><strong>{run.usage.toolCalls} of {run.limits.maxToolCalls}</strong></p>
							<Meter value={run.usage.toolCalls} max={run.limits.maxToolCalls} label="Lookups used" />
							<p><span>AI tokens{run.usage.tokenUsageIncomplete ? " (partly reported)" : ""}</span><strong>{(run.usage.inputTokens + run.usage.outputTokens).toLocaleString("en-IN")}</strong></p>
							<p><span>Deleted on</span><strong>{new Date(run.expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</strong></p>
						</div>
					</details>
				</aside>
			</div>
		</div>
	);
}
