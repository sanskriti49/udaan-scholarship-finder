import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
	ArrowRight,
	ChevronDown,
	Search,
	ShieldCheck,
	Trash2,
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
	DoodleSparkle,
	PaperReader,
} from "../../components/AnimatedIllustrations";
import { discoveryService } from "../../services/discoveryService";
import {
	getUserProfile,
	updateUserProfile,
} from "../../services/scholarshipService";
import { findDomicile } from "../../utils/indianStates";
import {
	answered,
	CATEGORIES,
	CIRCUMSTANCES,
	COMMUNITIES,
	describeField,
	EMPTY_FORM,
	formErrors,
	fromApplicant,
	GENDERS,
	LEVELS,
	STREAMS,
	toProfile,
	YEARS,
	YES_NO,
} from "./discoveryFields";
import { shortDate } from "./discoveryResults";
import "./DiscoveryForm.css";
import RecentSearches from "./RecentSearches";

const isState = (value) => {
	const found = findDomicile(value);
	return Boolean(found) && found.type !== "national";
};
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
const GOALS = ["Hostel fees", "Tuition fees", "Books and supplies", "A laptop"];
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

function Section({ art, title, note, children }) {
	return (
		<section className="dsx-card">
			<div className="dsx-card-head">
				<span aria-hidden="true">{art}</span>
				<div>
					<h2>{title}</h2>
					<p>{note}</p>
				</div>
			</div>
			{children}
		</section>
	);
}

export default function DiscoveryForm({ discovery }) {
	const navigate = useNavigate(),
		{ form, setForm, goal, setGoal, signedIn } = discovery;
	const formRef = useRef(null),
		touched = useRef(answered(form) > 0);
	const [errors, setErrors] = useState({}),
		[keep, setKeep] = useState(false),
		[prefilled, setPrefilled] = useState(false);
	const [more, setMore] = useState(() => hasMore(form));

	useEffect(() => {
		if (!signedIn) return;
		let live = true;
		getUserProfile()
			.then((response) => {
				// A profile that arrives late never overwrites something already typed.
				if (!live || touched.current) return;
				const saved = fromApplicant(
					response?.data ?? response?.profile,
					isState,
				);
				if (!answered(saved)) return;
				setForm(saved);
				setPrefilled(true);
				setMore(hasMore(saved));
			})
			.catch(() => {});
		return () => {
			live = false;
		};
	}, [setForm, signedIn]);

	const set = (field, value) => {
		touched.current = true;
		setForm((current) => ({ ...current, [field]: value }));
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
						Find scholarships you can{" "}
						<span className="nv-highlight">actually apply for.</span>
					</h1>
					<p>
						Tell us about yourself once. Udaan checks the official conditions of
						every scheme it holds and shows why each one fits, or doesn’t.
					</p>
				</div>
				<div className="dsx-hero-art" aria-hidden="true">
					<DoodleSparkle size={28} />
					<BoardCurator size={170} />
				</div>
			</header>

			<div className="dsx-layout">
				<form
					ref={formRef}
					className="dsx-form"
					onSubmit={submit}
					noValidate
					aria-label="Your details"
				>
					{prefilled && (
						<p className="dsx-banner">
							<UserRound size={16} aria-hidden="true" /> Filled in from your
							saved profile.
							<button
								type="button"
								onClick={() => {
									touched.current = true;
									setPrefilled(false);
									setErrors({});
									setForm(EMPTY_FORM);
								}}
							>
								Clear
							</button>
						</p>
					)}

					<div className="dsx-pair">
						<Section
							art={<PaperReader size={64} />}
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
									<HomeStateSelect {...props("state")} />
								</Field>
								<Field
									id="dsc-percentage"
									label="Last exam marks (%)"
									error={errors.percentage}
								>
									{number("percentage", "e.g. 78")}
								</Field>
							</div>
						</Section>

						<Section
							art={<CoinHugger size={64} />}
							title="You and your family"
							note="Many schemes depend on income and category."
						>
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
						</Section>
					</div>

					<details
						className="dsx-card dsx-more"
						open={more}
						onToggle={(event) => setMore(event.currentTarget.open)}
					>
						<summary>
							<div>
								<strong>More about you</strong>
								<span>Optional. Unlocks targeted schemes.</span>
							</div>
							<ChevronDown size={20} aria-hidden="true" />
						</summary>
						<div className="dsx-grid">
							<Field
								id="dsc-studyYear"
								label="Year of study"
								error={errors.studyYear}
							>
								{select("studyYear", YEARS)}
							</Field>
							<Field id="dsc-cgpa" label="CGPA (out of 10)" error={errors.cgpa}>
								{number("cgpa", "e.g. 7.8")}
							</Field>
							<Field id="dsc-age" label="Age" error={errors.age}>
								{number("age", "e.g. 19")}
							</Field>
						</div>
						<div className="dsx-pair dsx-pair-plain">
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
					</details>

					<div className="dsx-card dsx-field">
						<label htmlFor="dsc-goal">
							What do you need help with? (optional)
						</label>
						<textarea
							id="dsc-goal"
							rows={2}
							maxLength={1000}
							value={goal}
							onChange={(event) => {
								touched.current = true;
								setGoal(event.target.value);
							}}
							placeholder="e.g. Hostel fees for my second year"
						/>
						{!goal && (
							<div className="dsx-suggest">
								{GOALS.map((item) => (
									<button
										type="button"
										key={item}
										onClick={() => {
											touched.current = true;
											setGoal(item);
										}}
									>
										{item}
									</button>
								))}
							</div>
						)}
					</div>

					<div className="dsx-bar">
						{problemCount > 0 && (
							<p className="dsx-alert" role="alert">
								<ConfusedDetective size={44} /> Check the highlighted{" "}
								{problemCount === 1 ? "field" : "fields"} above.
							</p>
						)}
						<div className="dsx-progress">
							{done === BASICS.length ? (
								<CheeringStudent size={48} />
							) : (
								<CornerPeeker size={48} />
							)}
							<div>
								<span>
									{done === BASICS.length
										? "All basics added"
										: `${done} of ${BASICS.length} basics added`}
								</span>
								<progress
									value={done}
									max={BASICS.length}
									aria-label="Basic details added"
								/>
							</div>
						</div>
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
						<button type="submit" className="nv-button dsc-primary">
							<Search size={18} aria-hidden="true" /> Find scholarships
						</button>
					</div>
				</form>

				<aside className="dsx-side">
					{signedIn && <RecentSearches />}
					<section
						className="dsx-card dsx-legend"
						aria-labelledby="dsx-legend-title"
					>
						<h2 id="dsx-legend-title">How results are sorted</h2>
						<dl>
							<div className="is-eligible-tile">
								<dt>
									<span className="dsc-status is-eligible">Eligible</span>
								</dt>
								<dd>You meet every condition we could read.</dd>
							</div>
							<div className="is-maybe-tile">
								<dt>
									<span className="dsc-status is-needs_info">
										Potentially eligible
									</span>
								</dt>
								<dd>
									Nothing rules you out, but something still needs checking.
								</dd>
							</div>
							<div className="is-no-tile">
								<dt>
									<span className="dsc-status is-ineligible">Not eligible</span>
								</dt>
								<dd>
									A stated condition conflicts with your details. We show which
									one.
								</dd>
							</div>
						</dl>
					</section>
					<p className="dsx-privacy">
						<ShieldCheck size={16} aria-hidden="true" />
						<span>
							Searches run on Udaan’s own servers without an AI provider.{" "}
							{signedIn
								? "They stay private to your account and expire after 7 days."
								: "Yours is not stored unless you sign in."}
						</span>
					</p>
				</aside>
			</div>
		</div>
	);
}
