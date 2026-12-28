import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
	BedDouble,
	BookOpen,
	Check,
	ChevronDown,
	FileCheck,
	GraduationCap,
	Laptop,
	Search,
	ShieldCheck,
	UserRound,
} from "lucide-react";
import { toast } from "sonner";
import HomeStateSelect from "../HomeStateSelect";
import {
	BoardCurator,
	CheeringStudent,
	CoinHugger,
	ConfusedDetective,
	CornerPeeker,
	PaperReader,
} from "../../components/AnimatedIllustrations";
import { PaperPlane, PlaneTrail } from "../FlightPath";
import { updateUserProfile } from "../../services/scholarshipService";
import {
	clearEligibilityDraft,
	readEligibilityDraft,
} from "../../utils/eligibilityDraft";
import { isHomeState } from "../../utils/indianStates";
import {
	answered,
	CATEGORIES,
	CIRCUMSTANCES,
	COMMUNITIES,
	describeField,
	FIELD_LABELS,
	formErrors,
	fromApplicant,
	GENDERS,
	LEVELS,
	STREAMS,
	toProfile,
	YEARS,
	YES_NO,
} from "./discoveryFields";
import "./DiscoveryForm.css";
import RecentSearches from "./RecentSearches";

const BASICS = [
	"educationLevel",
	"stream",
	"state",
	"casteCategory",
	"familyIncome",
	"percentage",
	"gender",
];
const MORE = ["studyYear", "cgpa", "age", "hasDisability", "isMinority"];
const GOALS = [
	["Tuition fees", GraduationCap],
	["Hostel fees", BedDouble],
	["Books and supplies", BookOpen],
	["A laptop", Laptop],
];
const cheer = (done) =>
	done === BASICS.length
		? "All set. Let’s see what fits."
		: done > 3
			? `Looking good, ${BASICS.length - done} to go`
			: done
				? "Good start. Add what you know."
				: "Start anywhere. It’s all optional.";
const hasMore = (f) =>
	MORE.some((field) => f[field] !== "") ||
	f.communities.length > 0 ||
	f.circumstances.length > 0;

function Field({ label, hint, error, id, children }) {
	const note = error || hint;
	return (
		<div className="dsx-field">
			<label htmlFor={id}>{label}</label>
			{children}
			{note && (
				<small id={`${id}-note`} className={error ? "dsx-error" : undefined}>
					{note}
				</small>
			)}
		</div>
	);
}

function Step({ number, art, title, note, children }) {
	return (
		<section className={`dsx-card dsx-step is-${number}`}>
			<header>
				<span className="dsx-num" aria-hidden="true">
					{number}
				</span>
				<div>
					<h2>{title}</h2>
					<p>{note}</p>
				</div>
				<span className="dsx-art" aria-hidden="true">
					{art}
				</span>
			</header>
			{children}
		</section>
	);
}

/** Fills in as the student answers, so the form gives something back. */
function Pass({ form, done, children }) {
	const full = done === BASICS.length;
	return (
		<div className={`dsx-pass${full ? " is-full" : ""}`}>
			<div className="dsx-pass-head" aria-hidden="true">
				<div>
					<strong>Your scholarship pass</strong>
					<span>It fills in as you go</span>
				</div>
				{full ? <CheeringStudent size={62} /> : <CornerPeeker size={62} />}
			</div>
			<dl>
				{BASICS.map((field) => (
					<div key={field} className={form[field] === "" ? "" : "is-in"}>
						<dt>
							<i aria-hidden="true">
								{form[field] !== "" && <Check size={11} strokeWidth={3.5} />}
							</i>
							{FIELD_LABELS[field]}
						</dt>
						<dd>
							{form[field] === "" ? (
								<span className="nvd-sr">Not added</span>
							) : field === "familyIncome" && !/^\d+$/.test(form[field]) ? (
								form[field]
							) : (
								describeField(field, form[field])
							)}
						</dd>
					</div>
				))}
			</dl>
			<div className="dsx-pass-foot">
				<div className="dsx-progress">
					<p>
						<strong>
							{full
								? "All basics added"
								: `${done} of ${BASICS.length} basics added`}
						</strong>
						<span>{cheer(done)}</span>
					</p>
					<div
						className="dsx-track"
						style={{ "--at": `${(done / BASICS.length) * 100}%` }}
					>
						<progress
							value={done}
							max={BASICS.length}
							aria-label="Basic details added"
						/>
						<PaperPlane size={24} />
					</div>
				</div>
				{children}
			</div>
		</div>
	);
}

export default function DiscoveryForm({ discovery }) {
	const navigate = useNavigate(),
		{ form, edit, loadProfile, clearForm, prefilled, goal, setGoal, signedIn } = discovery;
	const formRef = useRef(null);
	const [errors, setErrors] = useState({}),
		[keep, setKeep] = useState(false);
	const [opened, setMore] = useState(null), more = opened ?? hasMore(form);
	// A detail the student chose to bring over from a paper they just checked.
	const [paper] = useState(() => {
		const draft = readEligibilityDraft();
		if (!draft) return null;
		const values = Object.entries(fromApplicant(draft.prefill, isHomeState));
		return {
			label: draft.sourceDocLabel,
			form: Object.fromEntries(values.filter(([, value]) => value.length)),
		};
	});

	useEffect(() => {
		if (!paper) return;
		clearEligibilityDraft();
		for (const [field, value] of Object.entries(paper.form)) edit(field, value);
	}, [paper, edit]);

	useEffect(() => loadProfile(), [loadProfile]);

	const set = (field, value) => {
		edit(field, value);
		setErrors((current) => ({ ...current, [field]: undefined }));
	};
	const toggle = (field, value) =>
		set(
			field,
			form[field].includes(value)
				? form[field].filter((item) => item !== value)
				: [...form[field], value],
		);
	const props = (field) => ({
		id: `dsc-${field}`,
		value: form[field],
		onChange: (event) => set(field, event.target.value),
		"aria-invalid": errors[field] ? true : undefined,
		"aria-describedby": errors[field] ? `dsc-${field}-note` : undefined,
	});
	const select = (field, choices) => (
		<select {...props(field)}>
			<option value="">Choose one</option>
			{choices.map(([value, label]) => (
				<option key={value} value={value}>
					{label}
				</option>
			))}
		</select>
	);
	const number = (field, placeholder) => (
		<input
			{...props(field)}
			inputMode="decimal"
			autoComplete="off"
			placeholder={placeholder}
		/>
	);
	// Tap a selected pill again to clear it, since every answer is optional.
	const pills = (field, legend, choices) => (
		<fieldset className="dsx-pills">
			<legend>{legend}</legend>
			{choices.map(([value, label]) => (
				<button
					type="button"
					key={value}
					aria-pressed={form[field] === value}
					onClick={() => set(field, form[field] === value ? "" : value)}
				>
					{label}
				</button>
			))}
		</fieldset>
	);
	const checks = (field, legend, choices) => (
		<fieldset className="dsx-pills">
			<legend>{legend}</legend>
			{choices.map(([value, label]) => (
				<button
					type="button"
					key={value}
					aria-pressed={form[field].includes(value)}
					onClick={() => toggle(field, value)}
				>
					{label}
				</button>
			))}
		</fieldset>
	);
	const done = BASICS.filter((field) => form[field] !== "").length;
	const income = /^\d+$/.test(form.familyIncome)
		? `₹${Number(form.familyIncome).toLocaleString("en-IN")} a year`
		: "Total for the whole family";
	const problemCount = Object.values(errors).filter(Boolean).length;

	function submit(event) {
		event.preventDefault();
		const problems = formErrors(form);
		setErrors(problems);
		const first = Object.keys(problems)[0];
		if (first) {
			if (MORE.includes(first)) setMore(true);
			requestAnimationFrame(() =>
				formRef.current?.querySelector(`#dsc-${first}`)?.focus(),
			);
			return;
		}
		if (keep && signedIn)
			updateUserProfile(toProfile(form))
				.then(() => toast.success("Your profile was updated."))
				.catch(() =>
					toast.error(
						"Your search is running, but your profile could not be updated.",
					),
				);
		discovery.run(form, goal);
		navigate("/navigator/results");
	}

	return (
		<div className="dsx">
			<header className="dsx-hero">
				<div>
					<h1>
						Let’s find scholarships <em className="nv-swash">that fit you.</em>
					</h1>
					<p>
						Tell us a little about yourself. We’ll check the official rules and
						show you why each one fits, or doesn’t.
					</p>
					<ul>
						<li>No account needed</li>
						<li>Skip anything</li>
					</ul>
				</div>
				<div className="dsx-hero-art" aria-hidden="true">
					<PlaneTrail />
					<BoardCurator size={168} />
				</div>
			</header>

			<form
				ref={formRef}
				className="dsx-form"
				onSubmit={submit}
				noValidate
				aria-label="Your details"
			>
				<div className="dsx-steps">
					{paper && (
						<p className="dsx-banner" role="status">
							<FileCheck size={16} aria-hidden="true" />
							{Object.keys(paper.form)
								.map((field) => FIELD_LABELS[field])
								.join(", ")}{" "}
							added from your {paper.label.toLowerCase()}. Add the rest, then
							search.
						</p>
					)}
					{prefilled && (
						<p className="dsx-banner">
							<UserRound size={16} aria-hidden="true" /> Filled in from your
							saved profile.
							<button
								type="button"
								onClick={() => {
									setErrors({});
									clearForm();
								}}
							>
								Clear
							</button>
						</p>
					)}

					<section className="dsx-card dsx-step is-1">
						<header>
							<span className="dsx-num" aria-hidden="true">
								1
							</span>
							<div>
								<label className="dsx-title" htmlFor="dsc-goal">
									What do you need help with?
								</label>
								<p>Pick one, or tell us in your own words. Optional.</p>
							</div>
						</header>
						<div className="dsx-goals">
							{GOALS.map(([item, Icon]) => (
								<button
									type="button"
									key={item}
									aria-pressed={goal === item}
									onClick={() => setGoal(goal === item ? "" : item)}
								>
									<span aria-hidden="true">
										<Icon size={22} />
									</span>
									{item}
								</button>
							))}
						</div>
						<textarea
							id="dsc-goal"
							rows={goal.length > 90 ? 4 : 1}
							maxLength={1000}
							value={goal}
							onChange={(event) => setGoal(event.target.value)}
							placeholder="e.g. 2nd year of B.Tech, need help with hostel fees"
						/>
					</section>

					<Step
						number={2}
						art={<PaperReader size={72} />}
						title="Your studies"
						note="What you’re studying and where you’re from."
					>
						<div className="dsx-grid">
							<Field id="dsc-educationLevel" label="Education level">
								{select("educationLevel", LEVELS)}
							</Field>
							<Field id="dsc-stream" label="Course">
								{select("stream", STREAMS)}
							</Field>
							<Field id="dsc-state" label="Home state">
								<HomeStateSelect {...props("state")} placeholder="Choose one" />
							</Field>
							<Field
								id="dsc-percentage"
								label="Last exam marks (%)"
								error={errors.percentage}
							>
								{number("percentage", "e.g. 78")}
							</Field>
						</div>
					</Step>

					<Step
						number={3}
						art={<CoinHugger size={72} />}
						title="You and your family"
						note="Many schemes depend on income and category."
					>
						<div className="dsx-family">
							<Field
								id="dsc-familyIncome"
								label="Family income a year (₹)"
								hint={income}
								error={errors.familyIncome}
							>
								{number("familyIncome", "e.g. 250000")}
							</Field>
							{pills("casteCategory", "Category", CATEGORIES)}
							{pills("gender", "Gender", GENDERS)}
						</div>
					</Step>

					<details
						className="dsx-card dsx-more"
						open={more}
						onToggle={(event) => setMore(event.currentTarget.open)}
					>
						<summary>
							<span className="dsx-num" aria-hidden="true">
								+
							</span>
							<div>
								<strong>More about you</strong>
								<span>
									Some schemes are kept for particular groups. Add what applies.
								</span>
							</div>
							<ChevronDown size={20} aria-hidden="true" />
						</summary>
						<div className="dsx-more-body">
							<div className="dsx-grid is-three">
								<Field
									id="dsc-studyYear"
									label="Year of study"
									error={errors.studyYear}
								>
									{select("studyYear", YEARS)}
								</Field>
								<Field
									id="dsc-cgpa"
									label="CGPA (out of 10)"
									error={errors.cgpa}
								>
									{number("cgpa", "e.g. 7.8")}
								</Field>
								<Field id="dsc-age" label="Age" error={errors.age}>
									{number("age", "e.g. 19")}
								</Field>
							</div>
							<div className="dsx-family">
								{pills("hasDisability", "Do you have a disability?", YES_NO)}
								{pills("isMinority", "From a minority community?", YES_NO)}
							</div>
							{checks("communities", "Community, if any apply", COMMUNITIES)}
							{checks(
								"circumstances",
								"Anything else about you or your family",
								CIRCUMSTANCES,
							)}
							<label className="dsx-check">
								<input
									type="checkbox"
									checked={form.circumstancesComplete}
									onChange={(event) =>
										set("circumstancesComplete", event.target.checked)
									}
								/>
								<span>
									That’s everything that applies. Rule out schemes for other
									situations.
								</span>
							</label>
						</div>
					</details>
				</div>

				<Pass form={form} done={done}>
					{problemCount > 0 && (
						<p className="dsx-alert" role="alert">
							<ConfusedDetective size={44} />
							<span>
								Almost. Check the highlighted{" "}
								{problemCount === 1 ? "field" : "fields"} first.
							</span>
						</p>
					)}
					{signedIn && answered(form) > 0 && (
						<label className="dsx-check">
							<input
								type="checkbox"
								checked={keep}
								onChange={(event) => setKeep(event.target.checked)}
							/>
							<span>Save to my profile</span>
						</label>
					)}
					<button type="submit" className="dsc-go">
						<Search size={18} aria-hidden="true" /> Find scholarships
					</button>
				</Pass>
			</form>

			{signedIn && <RecentSearches />}

			<div className="dsx-after">
				<details className="dsx-legend">
					<summary>
						How we decide what fits <ChevronDown size={18} aria-hidden="true" />
					</summary>
					<dl>
						<div>
							<dt>
								<span className="dsc-status is-eligible">Eligible</span>
							</dt>
							<dd>You meet every condition we could read.</dd>
						</div>
						<div>
							<dt>
								<span className="dsc-status is-needs_info">
									Potentially eligible
								</span>
							</dt>
							<dd>Nothing rules you out, but something still needs checking.</dd>
						</div>
						<div>
							<dt>
								<span className="dsc-status is-ineligible">Not eligible</span>
							</dt>
							<dd>
								A stated condition conflicts with your details. We show which
								one.
							</dd>
						</div>
					</dl>
				</details>
				<p className="dsx-privacy">
					<ShieldCheck size={16} aria-hidden="true" />
					<span>
						Searches run on Udaan’s own servers without an AI provider.{" "}
						{signedIn
							? "They stay private to your account and expire after 7 days."
							: "Yours is not stored unless you sign in."}
					</span>
				</p>
			</div>
		</div>
	);
}
