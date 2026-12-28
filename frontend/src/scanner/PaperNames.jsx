import { Check, TriangleAlert, X } from "lucide-react";
import { MAX_COMPARISON_DOCUMENTS } from "./documentAudit.js";
import { markedNameParts } from "./auditPresentation.js";

export function KeptNames({ documents, declaredName, onForget, onClear }) {
	if (!documents.length && !declaredName) return null;
	return (
		<section className="nva-card scan-kept" aria-labelledby="kept-title">
			<div><h2 id="kept-title">Names we’re comparing</h2><button type="button" className="nva-text" onClick={onClear}>Forget all names</button></div>
			<ul>
				{declaredName && <li><span>Your form</span><strong>{declaredName}</strong></li>}
				{documents.map((item) => (
					<li key={item.id}><span>{item.label}</span><strong>{item.name}</strong><button type="button" onClick={() => onForget(item.id)} aria-label={`Forget ${item.name} from ${item.label}`}><X size={16} /></button></li>
				))}
			</ul>
			<p>Add your next paper and we’ll check the spelling matches. These names stay in this tab and are gone when you leave.</p>
		</section>
	);
}

const Name = ({ name, other, mark }) => <p dir="auto">{markedNameParts(name, other, mark).map((part, index) => part.changed ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>)}</p>;

export default function PaperNames({ name, names, documents, declaredName, savedId, onDeclare }) {
	const full = documents.length >= MAX_COMPARISON_DOCUMENTS && !documents.some((item) => item.id === savedId);
	return (
		<section className="nva-card scan-names" aria-labelledby="names-title">
			<div><h2 id="names-title">Is your name spelled the same everywhere?</h2><p>Your form and every paper should show the same name.</p></div>
			<div className="nva-field">
				<label htmlFor="form-name">Name you’ll write on your form</label>
				<input id="form-name" value={declaredName} onChange={(event) => onDeclare(event.target.value)} maxLength={200} autoComplete="off" spellCheck={false} placeholder="Your full name" />
				{name && declaredName !== name && <button type="button" className="nva-text" onClick={() => onDeclare(name)}>Use “{name}”</button>}
			</div>
			{!name && <p className="nva-note is-warning">We don’t have a name for this paper yet. Add it in the details to compare it.</p>}
			{names.length > 0 && <ul className="scan-compare">
				{names.map((result) => {
					const same = result.kind === "exact", mark = !["exact", "unknown"].includes(result.kind);
					return (
						<li key={result.id} className={same ? "is-fine" : "is-review"}>
							<h3>{same ? <Check size={16} aria-hidden="true" /> : <TriangleAlert size={16} aria-hidden="true" />} {result.title}</h3>
							<div><div><small>This paper</small><Name name={name} other={result.name} mark={mark} /></div><div><small>{result.id === "declared" ? "Your form" : result.label}</small><Name name={result.name} other={name} mark={mark} /></div></div>
							{!same && <p>{result.detail}</p>}
						</li>
					);
				})}
			</ul>}
			<p className="nva-fine">{full ? `We can compare ${MAX_COMPARISON_DOCUMENTS} papers at a time. Forget one to add this name.` : "Check another paper and we’ll compare it with this one too. Names stay in this tab and are gone when you leave."}</p>
		</section>
	);
}
