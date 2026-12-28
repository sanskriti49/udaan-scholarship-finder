import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { parseDate, parseMoney, schemas } from "./extract.js";
import { auditDateLabel } from "./auditPresentation.js";
import { fieldGroups } from "./paperReport.js";
import PaperPages from "./PaperPages.jsx";

const HINTS = {
	annualIncome: "The whole family, for one year. Not one person or one month.",
	period: "For example 2024-25",
	validForYear: "Only if the paper says so",
	validity: "For example, valid for one year from issue",
	study: "For example, B.Tech, 3rd semester",
	aishe: "Your college’s code, if it is printed",
	nonCreamyLayer: "Only on OBC certificates",
	authority: "For example Tehsildar or Principal",
};

/** Says back what a date or an amount means, so a slip is easy to spot. */
function meaning(key, value) {
	if (/Date$/.test(key) && parseDate(value)) return auditDateLabel(value);
	const income = key === "annualIncome" ? parseMoney(value) : null;
	return income === null ? "" : `₹${income.toLocaleString("en-IN")} a year`;
}

/** What we read is stored in one standard form; show it the way it is written in India. */
function shown(key, { source, value }) {
	if (source === "manual" || !value) return value;
	if (/Date$/.test(key)) return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
	return key === "authority" ? value[0].toUpperCase() + value.slice(1) : value;
}

function Detail({ type, name, field, onEdit, read }) {
	const id = `field-${name}`, date = /Date$/.test(name);
	const state = field.ambiguous ? "Check this" : field.source === "manual" ? (field.value ? "Typed by you" : "") : field.value ? "Found" : read ? "Not found" : "";
	const note = field.ambiguous ? "We saw more than one answer. Type the right one." : meaning(name, field.value) || (field.value ? "" : HINTS[name]);
	return (
		<div className={`nva-field scan-field${field.ambiguous ? " is-unsure" : ""}`}>
			<div><label htmlFor={id}>{schemas[type].fields[name]}</label>{state && <span className={field.ambiguous ? "is-unsure" : field.value ? "is-found" : ""}>{state}</span>}</div>
			<input id={id} value={shown(name, field)} maxLength={400} autoComplete="off" spellCheck={false} inputMode={name === "annualIncome" ? "decimal" : undefined} placeholder={date ? "14/01/2025" : undefined} aria-describedby={note ? `${id}-note` : undefined} onChange={(event) => onEdit(name, event.target.value)} />
			{note && <small id={`${id}-note`}>{note}</small>}
			{(field.ambiguous || field.source === "manual") && <Evidence fields={[field]} label="What the paper says" />}
		</div>
	);
}

export function Evidence({ fields, label = "Where it says this" }) {
	const quotes = [...new Map(fields.flatMap((field) => field?.evidence ?? []).map((item) => [`${item.page}:${item.text}`, item])).values()];
	if (!quotes.length) return null;
	return (
		<details className="scan-evidence">
			<summary>{label}</summary>
			{quotes.map((item, index) => <blockquote key={index}><p dir="auto">{item.text}</p><small>Page {item.page}</small></blockquote>)}
		</details>
	);
}

export default function PaperDetails({ type, scanner, headingRef, language, onReadAgain }) {
	const { fields, pages } = scanner, read = pages.length > 0;
	// Fixed while editing, so a detail never jumps out from under the cursor.
	const [groups] = useState(() => fieldGroups(type, fields));
	const found = Object.values(fields).filter((field) => field.source !== "manual" && field.value).length;
	const filled = Object.values(fields).some((field) => field.value.trim());
	const list = (names) => <div className="scan-fields">{names.map((name) => <Detail key={name} type={type} name={name} field={fields[name]} onEdit={scanner.edit} read={read} />)}</div>;
	return (
		<div className={read ? "scan-check has-paper" : "scan-check"}>
			<form autoComplete="off" noValidate onSubmit={(event) => { event.preventDefault(); scanner.validate(); }}>
				<header>
					<h2 id="review-title" ref={headingRef} tabIndex={-1}>{read ? "Did we read it right?" : "Type what your paper says"}</h2>
					<p>{!read ? "Fill in what you can. Leave the rest blank." : found ? "Compare each detail with your paper and fix anything that’s wrong. Leave blank what isn’t there." : "We couldn’t pick out the details on our own. Type in what you can see on your paper."}</p>
				</header>
				{pages.some((page) => page.needsReview) && <p role="status" className="nva-note is-warning">Parts of this were hard to read, so check each detail carefully.</p>}
				{list(groups.shown)}
				{groups.more.length > 0 && <details className="nva-fold scan-more"><summary>Add anything else on the paper <span>{groups.more.length}</span></summary><div className="nva-fold-body">{list(groups.more)}</div></details>}
				<div className="nva-editor-actions">
					<button type="submit" className="nva-button" disabled={!filled} aria-describedby={filled ? undefined : "scan-need"}>Check this paper <ArrowRight size={18} aria-hidden="true" /></button>
					{!filled && <p id="scan-need">Fill in at least one detail first.</p>}
				</div>
			</form>
			{read && <PaperPages pages={pages} hasFile={scanner.hasFile} language={language} onReadAgain={onReadAgain} />}
		</div>
	);
}
