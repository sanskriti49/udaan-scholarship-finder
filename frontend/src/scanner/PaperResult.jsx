import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Check, CircleAlert, Download, FolderCheck, PencilLine, Plus, TriangleAlert } from "lucide-react";
import { CheeringStudent, CoinHugger, ConfusedDetective } from "../components/AnimatedIllustrations";
import { schemas } from "./extract.js";
import { auditDateLabel, auditDateTrail } from "./auditPresentation.js";
import { Evidence } from "./PaperDetails.jsx";
import PaperNames from "./PaperNames.jsx";

const Source = ({ rule }) => <a href={rule.sourceUrl} target="_blank" rel="noopener noreferrer">Official rule: {rule.excerpt} <ArrowUpRight size={14} aria-hidden="true" /></a>;

export default function PaperResult({ type, scanner, report, headingRef, privateSet, savedId, onDeclare, onDownload, onAnother, handoff, scholarship }) {
	const { fields } = scanner, { problems, checks, fine, names, fy } = report;
	const name = fields.studentName?.ambiguous ? "" : fields.studentName?.value.trim();
	const dated = [...checks, ...fine].some((finding) => finding.id === "fy-issue");
	const trail = auditDateTrail(fields, fy, dated), hasDate = trail.some((point) => ["issue", "expiry"].includes(point.id));
	const filled = Object.entries(schemas[type].fields).filter(([key]) => fields[key].value.trim());
	return (
		<div className="scan-result">
			<header className={problems ? "scan-verdict is-review" : "scan-verdict"}>
				<div>
					<h2 id="results-title" ref={headingRef} tabIndex={-1}>{problems ? `${problems} ${problems === 1 ? "thing" : "things"} to check` : "Nothing looks wrong"}</h2>
					<p>We looked at the dates, the name and what’s filled in on your {schemas[type].label.replace(/^[A-Z](?![A-Z])/, (letter) => letter.toLowerCase())}. Only the scholarship office can accept a paper.</p>
					<div className="nva-editor-actions">
						<button type="button" className="nva-button is-small is-plain" onClick={scanner.review}><PencilLine size={16} aria-hidden="true" /> Change details</button>
						<button type="button" className="nva-button is-small is-plain" onClick={onDownload}><Download size={16} aria-hidden="true" /> Save these notes</button>
					</div>
				</div>
				<span aria-hidden="true">{problems ? <ConfusedDetective size={120} /> : <CheeringStudent size={120} />}</span>
			</header>

			{checks.length > 0 && <section aria-labelledby="checks-title">
				<h2 id="checks-title">Check these</h2>
				<ul className="scan-list">
					{checks.map((check) => (
						<li key={check.id} className={`is-${check.tone}`}>
							{check.tone === "attention" ? <CircleAlert size={20} aria-hidden="true" /> : <TriangleAlert size={20} aria-hidden="true" />}
							<div>
								<h3>{check.title}</h3>
								<p>{check.detail}</p>
								<p><strong>What to do:</strong> {check.next}</p>
								{check.rule && <Source rule={check.rule} />}
								<Evidence fields={check.fields.map((key) => fields[key])} />
							</div>
						</li>
					))}
				</ul>
			</section>}

			{(fine.length > 0 || hasDate) && <section aria-labelledby="fine-title">
				<h2 id="fine-title">{fine.length ? "Good to know" : "Dates on this paper"}</h2>
				{hasDate && trail.length > 1 && <ol className="scan-dates" aria-label="Dates in order">{trail.map((point) => <li key={point.id} className={`is-${point.id}`}><time dateTime={point.date}>{auditDateLabel(point.date)}</time><span>{point.label}</span></li>)}</ol>}
				{fine.length > 0 && <ul className="scan-list is-fine">{fine.map((item) => <li key={item.id}><Check size={20} aria-hidden="true" /><div><h3>{item.title}</h3><p>{item.detail}{item.next !== "Nothing to do." && ` ${item.next}`}</p>{item.rule && <Source rule={item.rule} />}</div></li>)}</ul>}
			</section>}

			<PaperNames {...privateSet} name={name} names={names} savedId={savedId} onDeclare={onDeclare} />

			<div className="nva-pair">
				{handoff && <section className="nva-card scan-handoff">
					<span aria-hidden="true"><CoinHugger size={64} /></span>
					<h2>Use this to find scholarships</h2>
					<p>We’ll fill in {handoff.label}: <strong>{handoff.value}</strong>. Nothing is sent until you press search.</p>
					<button type="button" className="nva-button is-small" onClick={handoff.go}>Find scholarships with this <ArrowRight size={16} aria-hidden="true" /></button>
				</section>}
				<section className="nva-card">
					<h2>Which scholarship is this for?</h2>
					<p>Each one has its own rules about papers. Pick yours to open them.</p>
					<div className="nva-field">
						<label htmlFor="scholarship-context">Scholarship</label>
						<select id="scholarship-context" value={scholarship.current?.id ?? ""} onChange={(event) => scholarship.choose(event.target.value)}>
							<option value="">Choose one</option>
							{scholarship.list.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
						</select>
						{scholarship.failed && <small>We couldn’t load the list just now. Everything else here still works.</small>}
					</div>
					{scholarship.current && (scholarship.current.url
						? <a className="nva-button is-small is-plain" href={scholarship.current.url} target="_blank" rel="noopener noreferrer">Read its official rules <ArrowUpRight size={16} aria-hidden="true" /></a>
						: <p>We don’t have an official link for this one yet.</p>)}
				</section>
			</div>

			<details className="nva-card nva-fold"><summary>Everything on this paper <span>{filled.length}</span></summary><dl className="nva-facts">{filled.map(([key, label]) => <div key={key}><dt>{label}</dt><dd dir="auto">{fields[key].value}</dd></div>)}</dl></details>

			<div className="nva-editor-actions scan-next">
				<button type="button" className="nva-button" onClick={onAnother}><Plus size={18} aria-hidden="true" /> Check another paper</button>
				<Link className="nva-button is-plain" to="/documents"><FolderCheck size={18} aria-hidden="true" /> See my papers checklist</Link>
			</div>
		</div>
	);
}
