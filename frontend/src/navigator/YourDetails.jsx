import { useEffect, useRef, useState } from "react";
import { Check, Info, LoaderCircle, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import HomeStateSelect from "./HomeStateSelect";
import { CATEGORIES, GENDERS, LEVELS, STREAMS, YEARS, YES_NO } from "./discovery/discoveryFields";
import { DETAIL_FIELDS, detailCount, detailErrors, detailLabel, detailText, ESSENTIALS, missingDetails, savedNote, WHY } from "./applicantDetails";

const SELECTS = { educationLevel: LEVELS, stream: STREAMS, studyYear: YEARS };
const PILLS = { casteCategory: CATEGORIES, gender: GENDERS, hasDisability: YES_NO, isMinority: YES_NO };
const QUESTIONS = { hasDisability: "Do you have a disability?", isMinority: "From a minority community?" };
const NUMBERS = {
	familyIncome: { label: "Family income a year (₹)", placeholder: "e.g. 250000" },
	percentage: { label: "Last exam marks (%)", placeholder: "e.g. 78" },
	cgpa: { label: "CGPA (out of 10)", placeholder: "e.g. 7.8" },
};
/** Typed answers first, then the ones that take a single tap. */
const EDIT_ORDER = ["educationLevel", "stream", "studyYear", "state", "familyIncome", "percentage", "cgpa", "casteCategory", "gender", "hasDisability", "isMinority"];
const amountInWords = (value) => (/^\d+$/.test(value) ? `₹${Number(value).toLocaleString("en-IN")} a year, for the whole family` : "The total for your whole family");

/** One question about the applicant, used wherever a detail is added, edited or asked for. */
export function DetailField({ field, value, onChange, error, why = false, prefix = "nva" }) {
	const id = `${prefix}-${field}`;
	const note = error || (field === "familyIncome" && value ? amountInWords(value) : why ? WHY[field] : field === "familyIncome" ? amountInWords(value) : "");
	const describedBy = note ? `${id}-note` : undefined;
	const hint = note && <small id={describedBy} className={error ? "is-error" : undefined}>{note}</small>;
	if (PILLS[field]) return (
		<fieldset className="nva-pills" aria-describedby={describedBy}>
			<legend>{QUESTIONS[field] ?? detailLabel(field)}</legend>
			<div>
				{PILLS[field].map(([key, label]) => (
					<button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(value === key ? "" : key)}>{label}</button>
				))}
			</div>
			{hint}
		</fieldset>
	);
	const props = { id, value, onChange: (event) => onChange(event.target.value), "aria-invalid": error ? true : undefined, "aria-describedby": describedBy };
	return (
		<div className="nva-field">
			<label htmlFor={id}>{NUMBERS[field]?.label ?? detailLabel(field)}</label>
			{field === "state" ? <HomeStateSelect {...props} placeholder="Choose one" />
				: SELECTS[field] ? <select {...props}><option value="">Choose one</option>{SELECTS[field].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
					: <input {...props} inputMode="decimal" autoComplete="off" placeholder={NUMBERS[field].placeholder} />}
			{hint}
		</div>
	);
}

function DetailsEditor({ applicant, fields, signedIn, onClose }) {
	const [draft, setDraft] = useState(applicant.details), [errors, setErrors] = useState({});
	const formRef = useRef(null);
	useEffect(() => {
		formRef.current?.querySelector("select, input, button")?.focus({ preventScroll: true });
	}, []);
	const finish = async (keep) => {
		const problems = detailErrors(draft);
		setErrors(problems);
		const first = Object.keys(problems)[0];
		if (first) {
			formRef.current?.querySelector(`#nva-${first}`)?.focus();
			return;
		}
		const done = await applicant.update(draft, { keep });
		if (keep) {
			if (done) toast.success("Saved to your profile.");
			else toast.error("We couldn’t save to your profile. Your details will still be used for this question.");
		}
		onClose();
	};
	return (
		<form ref={formRef} className="nva-editor" noValidate autoComplete="off" aria-label="Edit your details"
			onSubmit={(event) => { event.preventDefault(); finish(signedIn); }}
			onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
			<div className="nva-editor-fields">
				{fields.map((field) => (
					<DetailField key={field} field={field} value={draft[field]} error={errors[field]} why={fields.length === 1}
						onChange={(value) => { setDraft((current) => ({ ...current, [field]: value })); setErrors((current) => ({ ...current, [field]: undefined })); }} />
				))}
			</div>
			<div className="nva-editor-actions">
				<button type="submit" className="nva-button is-small" disabled={applicant.saving}>
					{applicant.saving ? <LoaderCircle size={15} className="nva-spin" aria-hidden="true" /> : <Check size={15} aria-hidden="true" />}
					{applicant.saving ? "Saving…" : signedIn ? "Save to my profile" : "Use these details"}
				</button>
				{signedIn && <button type="button" className="nva-text" disabled={applicant.saving} onClick={() => finish(false)}>Use just this time</button>}
				<button type="button" className="nva-text" disabled={applicant.saving} onClick={onClose}>Cancel</button>
			</div>
		</form>
	);
}

/** Everything Navigator knows about the applicant, in one place: what it is, where it came from and how to change it. */
export default function YourDetails({ applicant, signedIn, editField = null }) {
	const { details, saved, savedAt, status, use, setUse } = applicant;
	// null shows the details; a list opens just those questions.
	const [editing, setEditing] = useState(editField ? (DETAIL_FIELDS.includes(editField) ? [editField] : EDIT_ORDER) : null);
	const [confirmed, setConfirmed] = useState(false);
	const editRef = useRef(null);
	const known = DETAIL_FIELDS.filter((field) => details[field] !== ""), missing = missingDetails(details);
	const note = savedNote(savedAt), fromProfile = detailCount(saved) > 0;
	const close = () => {
		setEditing(null);
		requestAnimationFrame(() => editRef.current?.focus({ preventScroll: true }));
	};
	const stillRight = async () => {
		if (await applicant.update(details, { keep: true })) setConfirmed(true);
		else toast.error("We couldn’t update your profile just now. Please try again.");
	};
	return (
		<section className={`nva-card nva-details${use ? "" : " is-off"}`} aria-labelledby="nva-details-title" id="your-details">
			<header className="nva-details-head">
				<div>
					<h2 id="nva-details-title">Your details</h2>
					<p>{status === "loading" ? "Getting your saved details…" : fromProfile ? note.text : "Used to check what you qualify for"}</p>
				</div>
				{!editing && status !== "loading" && known.length > 0 && (
					<button type="button" className="nva-text" ref={editRef} onClick={() => setEditing(EDIT_ORDER)} aria-label="Edit your details"><Pencil size={14} aria-hidden="true" /> Edit</button>
				)}
			</header>

			{status === "error" && !editing && (
				<p className="nva-note is-warning" role="status"><Info size={16} aria-hidden="true" /><span>We couldn’t open your saved details. We’ll try them again when you ask. <button type="button" onClick={applicant.reload}>Try now</button></span></p>
			)}
			{status === "loading" && !editing && <div className="nva-skeleton" aria-hidden="true"><i /><i /><i /></div>}

			{editing ? <DetailsEditor key={editing.join()} applicant={applicant} fields={editing} signedIn={signedIn} onClose={close} /> : status !== "loading" && (
				<>
					{known.length > 0 ? (
						<dl className="nva-facts">
							{known.map((field) => (
								<div key={field}>
									<dt>{detailLabel(field)}</dt>
									<dd>{detailText(field, details)}{signedIn && details[field] !== saved[field] && <small>This question only</small>}</dd>
								</div>
							))}
						</dl>
					) : (
						<div className="nva-empty">
							<p>Tell us a little about you and we can check what you actually qualify for.{signedIn ? " You only need to do this once." : ""}</p>
							<button type="button" className="nva-button is-small" ref={editRef} onClick={() => setEditing(EDIT_ORDER)}><Plus size={15} aria-hidden="true" /> Add your details</button>
						</div>
					)}
					{known.length > 0 && note.old && fromProfile && !confirmed && (
						<div className="nva-note is-warning">
							<Info size={16} aria-hidden="true" />
							<span>It’s been a while. Are your marks, income and course still right?{" "}
								<button type="button" disabled={applicant.saving} onClick={stillRight}>Yes, all correct</button>{" "}
								<button type="button" onClick={() => setEditing(EDIT_ORDER)}>Update them</button></span>
						</div>
					)}
					{known.length > 0 && missing.length > 0 && (
						<div className="nva-add">
							<p>{missing.some((field) => ESSENTIALS.includes(field)) ? "Most schemes also ask about:" : "Optional, for more exact results:"}</p>
							<div>{missing.map((field) => <button type="button" key={field} onClick={() => setEditing([field])}><Plus size={13} aria-hidden="true" /> {detailLabel(field)}</button>)}</div>
						</div>
					)}
					{known.length > 0 && (
						<label className="nva-switch">
							<input type="checkbox" role="switch" checked={use} onChange={(event) => setUse(event.target.checked)} />
							<span aria-hidden="true" />
							Use these details for my question
						</label>
					)}
				</>
			)}
		</section>
	);
}
