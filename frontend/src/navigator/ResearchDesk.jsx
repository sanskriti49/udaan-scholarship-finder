import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import {
	ArrowRight,
	ArrowUpRight,
	BookOpen,
	Check,
	ClipboardCheck,
	Compass,
	GraduationCap,
	IndianRupee,
	MapPin,
	Percent,
	Plus,
	Trash2,
	ShieldCheck,
	X,
} from "lucide-react";
import QuestionLaunchpad from "./QuestionLaunchpad";
import HomeStateSelect from "./HomeStateSelect";
import { PROMPTS, providerLabel, selectedProfile } from "./contracts";
import { authDestination } from "../utils/authNavigation";

const EMPTY_PROFILE = {
	educationLevel: "",
	state: "",
	familyIncome: "",
	percentage: "",
};

const CHIPS = [
	{ key: "state", label: "Home state", Icon: MapPin },
	{ key: "educationLevel", label: "Education", Icon: GraduationCap },
	{ key: "familyIncome", label: "Family income", Icon: IndianRupee },
	{ key: "percentage", label: "Marks", Icon: Percent },
];

const EDUCATION = ["Class 10", "Class 12", "Diploma", "UG", "PG", "PhD"];
const educationLabel = (value) =>
	value === "UG" ? "Undergraduate" : value === "PG" ? "Postgraduate" : value;

const runState = (run) =>
	({
		completed: "Completed",
		queued: "Queued",
		running: "Active",
		awaiting_input: "Needs details",
		cancelled: "Cancelled",
		partial: "Paused",
		interrupted: "Paused",
		quota_exhausted: "Paused",
		ready: "Saved",
	})[run.status] || "Saved";

export default function ResearchDesk({ draft, setDraft, research, signedIn }) {
	const navigate = useNavigate();
	const location = useLocation();
	const [open, setOpen] = useState(() =>
		location.state?.focusDetails ? { state: true } : {},
	);
	const goalRef = useRef(null),
		detailsRef = useRef(null);

	useEffect(() => {
		let cancelled = false,
			frame;
		if (typeof location.state?.brief === "string")
			Promise.resolve().then(() => {
				if (cancelled) return;
				setDraft((current) => ({ ...current, goal: location.state.brief }));
				frame = requestAnimationFrame(() => {
					const target = location.state.focusDetails
						? detailsRef.current?.querySelector("select, input")
						: goalRef.current;
					target?.focus({ preventScroll: true });
					target?.scrollIntoView({ behavior: "auto", block: "center" });
				});
			});
		return () => {
			cancelled = true;
			cancelAnimationFrame(frame);
		};
	}, [location.key, location.state, setDraft]);

	const [goalError, setGoalError] = useState("");

	const focusQuestion = () => {
		goalRef.current?.focus({ preventScroll: true });
		goalRef.current?.scrollIntoView({
			behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
				? "auto"
				: "smooth",
			block: "center",
		});
	};
	const updateGoal = (goal) => {
		setGoalError("");
		setDraft((current) => ({ ...current, goal }));
	};
	const updateProfile = (key, value) =>
		setDraft((current) => {
			const profile = { ...current.profile, [key]: value };
			return {
				...current,
				profile,
				includeProfile: Object.values(profile).some((v) => v !== ""),
			};
		});
	const clearProfileField = (key) => {
		updateProfile(key, "");
		setOpen((current) => ({ ...current, [key]: false }));
	};
	const toggleChip = (key) =>
		setOpen((current) => ({ ...current, [key]: !current[key] }));

	const detailCount = Object.values(draft.profile).filter(
		(value) => value !== "",
	).length;
	const anyOpen = CHIPS.some(({ key }) => open[key]);

	async function begin(event) {
		event.preventDefault();
		if (!draft.goal.trim()) {
			setGoalError("Write a question, or choose a starter question.");
			goalRef.current?.focus();
			return;
		}
		try {
			const run = await research.start({
				goal: draft.goal.trim(),
				profile: draft.includeProfile ? selectedProfile(draft.profile) : {},
			});
			if (run) {
				setDraft((current) => ({
					...current,
					profile: { ...EMPTY_PROFILE },
					includeProfile: false,
				}));
				navigate(`/navigator/investigation?run=${run.runId}`);
				if (run.status === "ready") research.drive(run);
			}
		} catch (error) {
			setGoalError(error.message);
		}
	}

	const chipValue = (key) => {
		const value = draft.profile[key];
		if (value === "") return "";
		if (key === "educationLevel") return educationLabel(value);
		if (key === "familyIncome")
			return `₹${Number(value).toLocaleString("en-IN")}`;
		if (key === "percentage") return `${value}%`;
		return value;
	};

	const renderField = (key) => {
		switch (key) {
			case "educationLevel":
				return (
					<label key={key}>
						Education level
						<select
							value={draft.profile.educationLevel}
							onChange={(event) =>
								updateProfile("educationLevel", event.target.value)
							}
						>
							<option value="">Not provided</option>
							{EDUCATION.map((value) => (
								<option key={value} value={value}>
									{educationLabel(value)}
								</option>
							))}
						</select>
					</label>
				);
			case "state":
				return (
					<label key={key}>
						Domicile state
						<HomeStateSelect
							value={draft.profile.state}
							onChange={(event) => updateProfile("state", event.target.value)}
						/>
					</label>
				);
			case "familyIncome":
				return (
					<label key={key}>
						Annual family income (₹)
						<input
							type="number"
							min="0"
							max="999999999"
							step="1"
							value={draft.profile.familyIncome}
							onChange={(event) =>
								updateProfile("familyIncome", event.target.value)
							}
							placeholder="Optional"
						/>
					</label>
				);
			default:
				return (
					<label key={key}>
						Previous result (%)
						<input
							type="number"
							min="0"
							max="100"
							step="0.01"
							value={draft.profile.percentage}
							onChange={(event) =>
								updateProfile("percentage", event.target.value)
							}
							placeholder="Optional"
						/>
					</label>
				);
		}
	};

	return (
		<>
			<div className="nvd-expedition">
				<header className="nvd-head">
					<div className="nvd-hero-brand">
						<span className="nvd-kicker">
							<Compass size={16} aria-hidden="true" /> YOUR SCHOLARSHIP SIDEKICK
						</span>
						<h1>
							Big dreams.
							<br />
							<span className="nv-highlight">Let’s find the funding.</span>
						</h1>
						<p className="nvd-intro">
							Scholarship questions, tangled rules, where to start?
							<br className="nvd-desktop-break" /> Let’s work through it together,
							one source at a time.
						</p>
					</div>
				</header>
				<div className="nvd-expedition-brief">
					<form
						className="nvd-composer"
						onSubmit={begin}
						autoComplete="off"
						aria-labelledby="nvd-composer-label"
					>
						<span id="nvd-composer-label" className="nvd-sr">
							Research question
						</span>
						<div className={`nvd-prompt${goalError ? " is-invalid" : ""}`}>
							<div className="nvd-page-tab">
								<span aria-hidden="true">01</span> THE QUESTION PAGE{" "}
								<span className="nvd-tab-star" aria-hidden="true">
									✳
								</span>
							</div>
							<label htmlFor="nv-goal" className="nvd-prompt-label">
								<BookOpen size={17} aria-hidden="true" /> Your research question
							</label>
							<p className="nvd-question-help" id="nv-goal-help">
								Tell us what you need. Everyday words are perfect.
							</p>
							<label className="nvd-mobile-starters">
								Need an idea?
								<select
									value=""
									onChange={(event) => {
										const prompt = PROMPTS[Number(event.target.value)];
										if (prompt) {
											updateGoal(prompt.goal);
											focusQuestion();
										}
									}}
									aria-label="Choose an example question"
								>
									<option value="" disabled>
										Try a starter question ↗
									</option>
									{PROMPTS.map((prompt, index) => (
										<option key={prompt.label} value={index}>
											{prompt.label}
										</option>
									))}
								</select>
							</label>
							<textarea
								id="nv-goal"
								ref={goalRef}
								value={draft.goal}
								onChange={(event) => updateGoal(event.target.value)}
								maxLength={1000}
								required
								rows={3}
								placeholder="e.g. Which scholarships could help with my hostel costs?"
								aria-invalid={Boolean(goalError)}
								aria-describedby={
									goalError ? "nv-goal-help nv-goal-error" : "nv-goal-help"
								}
							/>

							<div
								className="nvd-chips"
								role="group"
								aria-label="Optional details"
							>
								<span className="nvd-optional">
									A little about you{" "}
									<small>Optional. Helps narrow things down.</small>
								</span>
								{CHIPS.map(({ key, label, Icon }) => {
									const value = chipValue(key);
									const filled = value !== "";
									return (
										<span
											key={key}
											className={`nvd-chip${filled ? " is-filled" : ""}${open[key] ? " is-open" : ""}`}
										>
											<button
												type="button"
												onClick={() => toggleChip(key)}
												aria-expanded={Boolean(open[key])}
												aria-controls="nv-profile-fields"
											>
												{filled ? (
													<Icon size={15} aria-hidden="true" />
												) : (
													<Plus size={15} aria-hidden="true" />
												)}
												<span>{label}</span>
												{filled && <b>{value}</b>}
											</button>
											{filled && (
												<button
													type="button"
													className="nvd-chip-clear"
													onClick={() => clearProfileField(key)}
													aria-label={`Clear ${label}`}
												>
													<X size={14} aria-hidden="true" />
												</button>
											)}
										</span>
									);
								})}
							</div>

							<div
								id="nv-profile-fields"
								className="nvd-fields"
								ref={detailsRef}
							>
								{anyOpen && (
									<div className="nvd-field-grid">
										{CHIPS.filter(({ key }) => open[key]).map(({ key }) =>
											renderField(key),
										)}
									</div>
								)}
								{detailCount > 0 && (
									<label className="nvd-use">
										<input
											type="checkbox"
											checked={draft.includeProfile}
											onChange={(event) =>
												setDraft((current) => ({
													...current,
													includeProfile: event.target.checked,
												}))
											}
										/>
										<span>Use these details</span>
									</label>
								)}
							</div>
							<div className="nvd-bar">
								<div className="nvd-bar-meta">
									<span className="nvd-count">{draft.goal.length}/1000</span>
									{signedIn && research.available === null && (
										<span className="nvd-status">Checking…</span>
									)}
									{signedIn && research.available === false && (
										<>
											<span className="nvd-status is-down">Unavailable</span>
											<button
												className="nvd-link-btn"
												type="button"
												onClick={research.checkAvailability}
											>
												Check availability again
											</button>
										</>
									)}
								</div>
								{signedIn ? (
									<button
										className="nv-button nvd-submit"
										type="submit"
										disabled={research.busy || research.available !== true}
									>
										{research.busy
											? "Opening your investigation…"
											: "Start research"}
										<ArrowRight size={18} aria-hidden="true" />
									</button>
								) : (
									<Link
										className="nv-button nvd-submit"
										to={authDestination("/login", "/navigator")}
									>
										Sign in to research{" "}
										<ArrowRight size={18} aria-hidden="true" />
									</Link>
								)}
							</div>
							<p className="nvd-data-note">
								<ShieldCheck size={14} aria-hidden="true" /> Your question goes
								to {providerLabel(research.provider)}; Udaan notes expire after
								7 days.
							</p>
						</div>
						{goalError && (
							<p
								className="nv-field-error nvd-error"
								role="alert"
								id="nv-goal-error"
							>
								{goalError}
							</p>
						)}
					</form>
				</div>

				<QuestionLaunchpad
					goal={draft.goal}
					onChoose={(prompt) => {
						updateGoal(prompt.goal);
						focusQuestion();
					}}
				/>
			</div>
			<aside className="nvd-tools" aria-label="Tools that do not need AI">
				<Link
					className="nvd-tool"
					to="/scholarships"
					target="_blank"
					rel="noopener noreferrer"
				>
					<BookOpen size={16} /> Explore the catalogue{" "}
					<ArrowUpRight size={14} />
				</Link>
				<Link
					className="nvd-tool"
					to="/eligibility"
					target="_blank"
					rel="noopener noreferrer"
				>
					<ClipboardCheck size={16} /> Check eligibility{" "}
					<ArrowUpRight size={14} />
				</Link>
				<Link className="nvd-tool" to="/how-to-apply">
					<Check size={16} /> Application guide <ArrowRight size={14} />
				</Link>
			</aside>

			{research.history.length > 0 && (
				<section
					className="nv-recent nvd-recent"
					aria-label="Your recent investigations"
				>
					<h2>
						Recent research <span>{research.history.length}</span>
					</h2>
					<div className="nvd-history-grid">
						{research.history.map((run) => {
							const state = runState(run);
							return (
								<article className="nvd-run" key={run.runId}>
									<div className="nvd-run-top">
										<span
											className={`nvd-pill is-${state.toLowerCase().replaceAll(" ", "-")}`}
										>
											<i aria-hidden="true" />
											{state}
										</span>
										<small>
											Expires{" "}
											{new Date(run.expiresAt).toLocaleDateString("en-IN")}
										</small>
									</div>
									<p className="nvd-run-goal">{run.goal}</p>
									<div className="nvd-run-actions">
										<Link
											className="nvd-resume"
											to={`/navigator/${run.plan ? "plan" : "investigation"}?run=${run.runId}`}
										>
											{run.plan ? "View findings" : "Resume"}
											<span className="nvd-sr">
												{" "}
												· Open notes for: {run.goal}
											</span>
											<ArrowRight size={15} aria-hidden="true" />
										</Link>
										<button
											type="button"
											className="nvd-icon-btn"
											disabled={research.busy}
											onClick={() => research.forget(run.runId)}
											aria-label={`Delete investigation: ${run.goal}`}
										>
											<Trash2 size={16} aria-hidden="true" />
										</button>
									</div>
								</article>
							);
						})}
					</div>
				</section>
			)}
			{research.history.length === 0 && (
				<section className="nvd-first-page" aria-label="How Navigator helps">
					<span className="nvd-first-page-icon" aria-hidden="true">
						<BookOpen size={25} />
					</span>
					<div>
						<h2>Your next chapter starts with a question.</h2>
						<p>
							We’ll gather source-backed findings, flag what still needs
							checking and help you work out your next steps.
						</p>
					</div>
					<span className="nvd-first-page-doodle" aria-hidden="true">
						↗
					</span>
				</section>
			)}
		</>
	);
}
