import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, BadgeCheck, BedDouble, BookOpen, ChevronRight, CircleHelp, FileText, LoaderCircle, ShieldCheck, Trash2, UserRound } from "lucide-react";
import YourDetails from "./YourDetails";
import { AskingStudent, CheeringStudent, CornerPeeker, PaperReader } from "../components/AnimatedIllustrations";
import { asksEligibility, detailCount, ESSENTIALS, detailLabel, missingDetails } from "./applicantDetails";
import { PlaneTrail } from "./FlightPath";
import { PROMPTS, providerLabel } from "./contracts";
import { authDestination } from "../utils/authNavigation";
import { saveGuestDraft } from "./guestDraft";

const PROMPT_ICONS = [BadgeCheck, BedDouble, FileText, CircleHelp];
const MAX = 1000;
const RUN_STATES = {
	completed: ["Answer ready", "ready"], queued: ["In progress", "active"], running: ["In progress", "active"], awaiting_input: ["Needs a detail from you", "waiting"],
	cancelled: ["Stopped", "idle"], partial: ["Paused", "waiting"], interrupted: ["Paused", "waiting"], quota_exhausted: ["Paused", "waiting"], ready: ["Not finished", "waiting"],
};
const HOW = [
	[AskingStudent, "You ask", "In your own words. No special terms needed."],
	[PaperReader, "We read the rules", "We search official guidelines and check each condition against your details."],
	[CheeringStudent, "You see what fits", "What matches, what doesn’t and why, with links to the official source."],
];
const smooth = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
const greeting = ({ name, applicant, signedIn }) => {
	const hello = name ? `Hi ${name}!` : "Hi!", count = detailCount(applicant.details);
	if (applicant.status === "loading") return `${hello} What would you like to know?`;
	if (!applicant.use) return `${hello} We’ll answer in general, without using your details.`;
	if (count) return `${hello} Ask away. We’ll check answers against the ${count === 1 ? "detail" : `${count} details`} we have for you.`;
	return signedIn ? `${hello} Add a few details and we can check what you qualify for.` : `${hello} What would you like to know?`;
};

export default function ResearchDesk({ draft, setDraft, research, signedIn, applicant, name }) {
	const navigate = useNavigate(), location = useLocation();
	const goalRef = useRef(null), detailsRef = useRef(null);
	const [goalError, setGoalError] = useState("");
	const editField = location.state?.focusDetails ? (location.state.focusField ?? "all") : null;

	useEffect(() => {
		let cancelled = false, frame;
		if (typeof location.state?.brief === "string")
			Promise.resolve().then(() => {
				if (cancelled) return;
				setDraft((current) => ({ ...current, goal: location.state.brief }));
				frame = requestAnimationFrame(() => {
					const target = location.state.focusDetails ? detailsRef.current?.querySelector("form select, form input, form button") : goalRef.current;
					target?.focus({ preventScroll: true });
					target?.scrollIntoView({ behavior: "auto", block: "center" });
				});
			});
		return () => { cancelled = true; cancelAnimationFrame(frame); };
	}, [location.key, location.state, setDraft]);

	const updateGoal = (goal) => {
		setGoalError("");
		setDraft((current) => ({ ...current, goal }));
	};
	const choose = (goal) => {
		updateGoal(goal);
		goalRef.current?.focus({ preventScroll: true });
		goalRef.current?.scrollIntoView({ behavior: smooth(), block: "center" });
	};
	const showDetails = () => {
		detailsRef.current?.scrollIntoView({ behavior: smooth(), block: "center" });
		detailsRef.current?.querySelector("button, select, input")?.focus({ preventScroll: true });
	};

	async function begin(event) {
		event.preventDefault();
		if (!draft.goal.trim()) {
			setGoalError("Type a question, or tap one of the examples.");
			goalRef.current?.focus();
			return;
		}
		const run = await research.start({ goal: draft.goal.trim(), ...applicant.request() });
		if (run) {
			navigate(`/navigator/investigation?run=${run.runId}`);
			if (run.status === "ready") research.drive(run);
		}
	}

	const count = detailCount(applicant.details), missing = missingDetails(applicant.details, ESSENTIALS);
	const needsDetails = applicant.status !== "loading" && asksEligibility(draft.goal) && missing.length > 0;
	const used = applicant.status === "loading" ? "Getting your saved details…"
		: !applicant.use ? "Your details won’t be used."
			: count ? `Using ${count} of your details.` : "No details added yet.";

	return (
		<div className="nva">
			<header className="nva-hero">
				<div>
					<h1>Got a scholarship question? <em className="nv-swash">Just ask.</em></h1>
					<p>Use your own words. We’ll look it up in official guidelines and show you where each answer came from.</p>
				</div>
				<div className="nva-hero-art" aria-hidden="true"><PlaneTrail className="nva-trail" /><AskingStudent size={176} /></div>
			</header>

			<div className="nva-ask">
				<form className="nva-card nva-composer" onSubmit={begin} autoComplete="off" noValidate aria-label="Ask a question">
					<div className="nva-chat">
						<span className="nva-avatar" aria-hidden="true"><CornerPeeker size={44} /></span>
						<p className="nva-bubble">{greeting({ name, applicant, signedIn })}</p>
					</div>
					<label htmlFor="nv-goal">Your question</label>
					<textarea id="nv-goal" ref={goalRef} value={draft.goal} rows={3} maxLength={MAX} required
						onChange={(event) => updateGoal(event.target.value)}
						onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.currentTarget.form.requestSubmit(); }}
						placeholder="e.g. Can I get help with hostel fees if my family earns ₹3 lakh a year?"
						aria-invalid={goalError ? true : undefined} aria-describedby={goalError ? "nv-goal-error" : undefined} />
					{goalError && <p className="nva-error" role="alert" id="nv-goal-error">{goalError}</p>}
					{draft.goal.length > MAX - 150 && <p className="nva-count" role="status">{MAX - draft.goal.length} characters left</p>}

					<div className="nva-examples" role="group" aria-label="Example questions">
						<p>Not sure where to start? Try one of these:</p>
						<div>
							{PROMPTS.map((prompt, index) => {
								const Icon = PROMPT_ICONS[index];
								return <button type="button" key={prompt.label} aria-pressed={draft.goal === prompt.goal} onClick={() => choose(prompt.goal)}><span aria-hidden="true"><Icon size={18} /></span>{prompt.label}</button>;
							})}
						</div>
					</div>

					{needsDetails && applicant.use && (
						<p className="nva-note" role="status"><UserRound size={16} aria-hidden="true" /><span>To answer this well we need your {missing.map((field) => detailLabel(field).toLowerCase()).join(", ").replace(/, ([^,]*)$/, " and $1")}. <button type="button" onClick={showDetails}>Add {missing.length === 1 ? "it" : "them"} now</button>, or we’ll ask you on the way.</span></p>
					)}
					{applicant.status !== "loading" && asksEligibility(draft.goal) && !applicant.use && count > 0 && (
						<p className="nva-note is-warning" role="status"><UserRound size={16} aria-hidden="true" /><span>This question depends on your details. <button type="button" onClick={() => applicant.setUse(true)}>Use my details</button></span></p>
					)}

					<div className="nva-send">
						<p><UserRound size={15} aria-hidden="true" /> {used} <button type="button" onClick={showDetails}>{count ? "Check them" : "Add details"}</button></p>
						{signedIn ? (
							<button className="nva-button" type="submit" disabled={research.busy || research.available !== true}>
								{research.busy ? <LoaderCircle size={18} className="nva-spin" aria-hidden="true" /> : null}
								{research.busy ? "Sending…" : research.available === null ? "Connecting…" : "Find my answer"}
								{!research.busy && research.available && <ArrowRight size={18} aria-hidden="true" />}
							</button>
						) : (
							<Link className="nva-button" to={authDestination("/login", "/navigator/ask")} onClick={() => saveGuestDraft({ goal: draft.goal, details: applicant.details })}>Sign in to ask <ArrowRight size={18} aria-hidden="true" /></Link>
						)}
					</div>
					{!signedIn && <p className="nva-fine">Asking needs an account so your answers stay private to you. We’ll keep what you’ve typed. <Link to="/navigator">Find scholarships</Link> works without one.</p>}
					<p className="nva-fine"><ShieldCheck size={14} aria-hidden="true" /><span>{applicant.use && count ? "Your question and details go" : "Your question goes"} to {providerLabel(research.provider)} to find your answer.{applicant.use && applicant.details.familyIncome !== "" ? " Your income is sent only as a range." : ""} Answers are deleted after 7 days.</span></p>
				</form>

				<div ref={detailsRef} className="nva-side">
					<YourDetails key={`${location.key}-${editField ?? ""}`} applicant={applicant} signedIn={signedIn} editField={editField} />
				</div>
			</div>

			{research.history.length > 0 && (
				<section className="nva-recent" aria-labelledby="nva-recent-title">
					<h2 id="nva-recent-title">Your recent questions</h2>
					<ul>
						{research.history.map((run) => {
							const [state, tone] = RUN_STATES[run.status] ?? RUN_STATES.ready;
							return (
								<li key={run.runId}>
									<Link to={`/navigator/${run.plan ? "plan" : "investigation"}?run=${run.runId}`}>
										<strong>{run.goal}</strong>
										<span><i className={`is-${tone}`} aria-hidden="true" />{state} · kept until {new Date(run.expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
										<ChevronRight size={18} aria-hidden="true" />
									</Link>
									<button type="button" disabled={research.busy} onClick={() => research.forget(run.runId)} aria-label={`Delete question: ${run.goal}`} title="Delete"><Trash2 size={16} aria-hidden="true" /></button>
								</li>
							);
						})}
					</ul>
				</section>
			)}

			{research.history.length === 0 && (
				<section className="nva-how" aria-labelledby="nva-how-title">
					<h2 id="nva-how-title">How it works</h2>
					<ol>{HOW.map(([Art, title, text]) => <li key={title}><span aria-hidden="true"><Art size={64} /></span><div><strong>{title}</strong><p>{text}</p></div></li>)}</ol>
				</section>
			)}

			<nav className="nva-links" aria-label="Other ways to look">
				<Link to="/scholarships"><BookOpen size={16} aria-hidden="true" /> Browse all scholarships</Link>
				<Link to="/how-to-apply"><FileText size={16} aria-hidden="true" /> How to apply</Link>
			</nav>
		</div>
	);
}
