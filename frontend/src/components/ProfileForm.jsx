import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import { getUserProfile, updateUserProfile } from "../services/scholarshipService";
import { isHomeState } from "../utils/indianStates";
import { clearDraft, loadDraft } from "../utils/profileDraft";
import { DETAIL_FIELDS, detailErrors, detailsFrom, EMPTY_DETAILS, ESSENTIALS, missingDetails, profileUpdate, savedNote } from "../navigator/applicantDetails";
import { DetailField } from "../navigator/YourDetails";

const GROUPS = [
	["Your studies", ["educationLevel", "stream", "percentage", "cgpa"]],
	["About you", ["state", "familyIncome", "casteCategory", "gender", "hasDisability"]],
];

/** The saved profile, in the same words and choices the Navigator matches with. */
export default function ProfileForm({ user }) {
	const [name, setName] = useState(user.name ?? ""), [details, setDetails] = useState(EMPTY_DETAILS);
	const [saved, setSaved] = useState({ name: "", details: EMPTY_DETAILS, at: null });
	const [status, setStatus] = useState("loading"), [saving, setSaving] = useState(false), [errors, setErrors] = useState({}), [recovered, setRecovered] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const formRef = useRef(null);

	useEffect(() => {
		let live = true;
		getUserProfile().then((response) => {
			if (!live) return;
			const record = response?.data, stored = detailsFrom(record, isHomeState), draft = loadDraft(), old = detailsFrom(draft, isHomeState);
			const filled = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, stored[field] !== "" ? stored[field] : old[field]]));
			const savedName = record?.fullName ?? user.name ?? "";
			setSaved({ name: savedName, details: stored, at: record?.updatedAt ?? null });
			setName(savedName || draft.fullName || "");
			setDetails(filled);
			setRecovered(DETAIL_FIELDS.some((field) => filled[field] !== stored[field]));
			setStatus("ready");
		}).catch(() => live && setStatus("error"));
		return () => { live = false; };
	}, [attempt, user.name]);

	const dirty = name.trim() !== saved.name.trim() || DETAIL_FIELDS.some((field) => details[field] !== saved.details[field]);
	const missing = missingDetails(details, ESSENTIALS);
	const save = async (event) => {
		event.preventDefault();
		const problems = { ...detailErrors(details), ...(name.trim() ? {} : { name: "Enter your name." }) };
		setErrors(problems);
		const first = ["name", ...GROUPS.flatMap(([, fields]) => fields)].find((field) => problems[field]);
		if (first) {
			formRef.current?.querySelector(`#profile-${first}`)?.focus();
			return;
		}
		setSaving(true);
		try {
			const response = await updateUserProfile({ ...profileUpdate(details, saved.details), fullName: name.trim() });
			const stored = detailsFrom(response?.data ?? {}, isHomeState);
			setSaved({ name: name.trim(), details: stored, at: response?.data?.updatedAt ?? new Date().toISOString() });
			setDetails(stored);
			setRecovered(false);
			clearDraft();
			toast.success("Your details are saved.");
		} catch {
			toast.error("We couldn’t save your details. Please try again. Nothing you typed is lost.");
		} finally {
			setSaving(false);
		}
	};

	if (status === "loading") return <p className="nva-card st-wait" role="status"><LoaderCircle size={18} className="nva-spin" aria-hidden="true" /> Loading your details…</p>;
	if (status === "error") return (
		<section className="nva-card st-wait" role="alert">
			<p>We couldn’t load your details.</p>
			<button type="button" className="nva-button is-small" onClick={() => { setStatus("loading"); setAttempt((value) => value + 1); }}>Try again</button>
		</section>
	);
	return (
		<form ref={formRef} className="st-stack" noValidate onSubmit={save} aria-label="Your details">
			{recovered && <p className="nva-note is-warning">We filled in some answers you entered earlier but that weren’t saved. Check them, then save.</p>}
			<section className="nva-card st-group">
				<h2>Your account</h2>
				<div className="nva-editor-fields st-account">
					<div className="nva-field">
						<label htmlFor="profile-name">Full name</label>
						<input id="profile-name" value={name} autoComplete="name" aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? "profile-name-note" : undefined}
							onChange={(event) => { setName(event.target.value); setErrors((current) => ({ ...current, name: undefined })); }} />
						{errors.name && <small id="profile-name-note" className="is-error">{errors.name}</small>}
					</div>
					<div className="nva-field"><span className="st-label">Email</span><p className="st-fixed">{user.email}</p></div>
				</div>
			</section>
			{GROUPS.map(([title, fields]) => (
				<section className="nva-card st-group" key={title}>
					<h2>{title}</h2>
					<div className="nva-editor-fields">
						{fields.map((field) => (
							<DetailField key={field} prefix="profile" field={field} value={details[field]} error={errors[field]} why
								onChange={(value) => { setDetails((current) => ({ ...current, [field]: value })); setErrors((current) => ({ ...current, [field]: undefined })); }} />
						))}
					</div>
				</section>
			))}
			<div className={`nva-card st-save${dirty ? " is-dirty" : ""}`}>
				<p role="status">
					{dirty ? <strong>You have unsaved changes.</strong> : <><Check size={16} aria-hidden="true" /> <em>{saved.at ? savedNote(saved.at).text : "Nothing saved yet"}</em></>}
					{missing.length > 0 && <span>Add your {missing.map((field) => ({ educationLevel: "education level", state: "home state", casteCategory: "category", familyIncome: "family income" })[field]).join(", ").replace(/, ([^,]*)$/, " and $1")} for better matches. You can leave anything blank.</span>}
				</p>
				<button className="nva-button is-small" type="submit" disabled={saving || !dirty}>{saving && <LoaderCircle size={16} className="nva-spin" aria-hidden="true" />}{saving ? "Saving…" : "Save my details"}</button>
			</div>
			{!dirty && missing.length < ESSENTIALS.length && <Link className="nva-text st-next" to="/navigator">See what these details match <ArrowRight size={16} aria-hidden="true" /></Link>}
		</form>
	);
}
