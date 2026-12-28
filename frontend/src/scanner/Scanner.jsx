import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Check, FileText, GraduationCap, IdCard, IndianRupee, LockKeyhole, PencilLine, RotateCcw, ScrollText, Upload, Wallet } from "lucide-react";
import { CablesDoctor, ConfusedDetective, PaperReader, ShockedStudent } from "../components/AnimatedIllustrations";
import { stageEligibilityDraft } from "../utils/eligibilityDraft";
import { schemas } from "./extract";
import { eligiblePrefill } from "./prefill";
import { loadScholarships } from "./scholarships";
import { rememberName } from "./identitySession.js";
import { paperReport } from "./paperReport.js";
import { readingLanguages } from "./text.js";
import { useScanner } from "./useScanner";
import PaperDetails from "./PaperDetails.jsx";
import { KeptNames } from "./PaperNames.jsx";
import PaperResult from "./PaperResult.jsx";
import "../navigator/navigator-assistant.css";
import "./scanner.css";

const PAPERS = {
	income: [IndianRupee, "Shows what your family earns"],
	caste: [ScrollText, "SC, ST or OBC, with non-creamy layer"],
	ews: [Wallet, "For the EWS quota"],
	bonafide: [GraduationCap, "Proof that you study there"],
	identity: [IdCard, "Checks the name only"],
};
const CARRIED = {
	familyIncome: ["your family income", (value) => `₹${value.toLocaleString("en-IN")} a year`],
	casteCategory: ["your category", String],
	educationLevel: ["your education level", (value) => ({ UG: "Undergraduate", PG: "Postgraduate" })[value] ?? value],
};
const STEPS = ["Add your paper", "Check the details", "See the result"];
const NO_NAMES = { declaredName: "", documents: [] };

export default function Scanner() {
	const [privateSet, setPrivateSet] = useState(NO_NAMES);
	const nextId = useRef(0);
	const forgetAll = () => setPrivateSet(NO_NAMES);
	useEffect(() => {
		// Names live in this tab only, and never outlast the visit.
		const events = ["pagehide", "pageshow", "popstate"], clear = () => setPrivateSet(NO_NAMES);
		events.forEach((event) => window.addEventListener(event, clear));
		return () => events.forEach((event) => window.removeEventListener(event, clear));
	}, []);
	const forget = (id) => setPrivateSet((current) => ({ ...current, documents: current.documents.filter((item) => item.id !== id) }));
	function keepName(type, field, existing) {
		const id = existing ?? `private-${++nextId.current}`;
		if (!field?.value.trim() || field.ambiguous) forget(id);
		else setPrivateSet((current) => ({ ...current, documents: rememberName(current.documents, { id, type, field }) }));
		return id;
	}

	const [params, setParams] = useSearchParams();
	const type = Object.hasOwn(schemas, params.get("type")) ? params.get("type") : "income";
	const selected = params.get("scholarship") || "";
	const change = (key, value, options) => {
		const next = new URLSearchParams(params);
		if (value) next.set(key, value); else next.delete(key);
		setParams(next, options);
	};
	const [schemes, setSchemes] = useState([]), [failed, setFailed] = useState(false);
	useEffect(() => {
		const controller = new AbortController();
		loadScholarships(controller.signal, selected).then(
			(data) => { if (!controller.signal.aborted) { setSchemes(data); setFailed(false); } },
			() => { if (!controller.signal.aborted) setFailed(true); },
		);
		return () => controller.abort();
	}, [selected]);
	const scholarship = { list: schemes, failed, current: schemes.find((item) => item.id === selected) ?? null, choose: (id) => change("scholarship", id, { replace: true }) };

	return (
		<div className="scan nva-kit">
			<main className="scan-wrap nva">
				<header className="nva-hero">
					<div>
						<h1>Check a paper before you send it</h1>
						<p>Add a photo or PDF of a certificate. We’ll read it and point out old dates, spelling differences and anything missing.</p>
						<p className="scan-private"><LockKeyhole size={17} aria-hidden="true" /> Your file is read on this device. It is never uploaded.</p>
					</div>
					<div className="nva-hero-art" aria-hidden="true"><PaperReader size={150} /></div>
				</header>
				{/* The paper's type keys the workflow, so a file can never land in the previous one. */}
				<Workflow key={type} type={type} onType={(value) => change("type", value, { flushSync: true, replace: true })} privateSet={privateSet} onKeep={keepName} onForget={forget} onForgetAll={forgetAll} onDeclare={(declaredName) => setPrivateSet((current) => ({ ...current, declaredName }))} scholarship={scholarship} />
				<p className="nva-fine scan-limits">Reading can go wrong, so always compare with your original. We can’t tell if a paper, signature or seal is genuine.</p>
			</main>
		</div>
	);
}

function Workflow({ type, onType, privateSet, onKeep, onForget, onForgetAll, onDeclare, scholarship }) {
	const scanner = useScanner(type), navigate = useNavigate();
	const [savedId, setSavedId] = useState(null), [language, setLanguage] = useState("mixed"), [asPicture, setAsPicture] = useState(false);
	const card = useRef(null), heading = useRef(null), { stage } = scanner;
	const step = stage === "results" ? 2 : stage === "review" ? 1 : 0;
	useEffect(() => {
		if (stage === "choose") return;
		heading.current?.focus({ preventScroll: true });
		card.current?.scrollIntoView({ block: "start" });
	}, [stage]);

	const another = () => { scanner.reset(); setSavedId(null); card.current?.scrollIntoView({ block: "start" }); };
	const startAgain = () => { onForgetAll(); another(); };
	const read = (file) => { if (file) void scanner.scan(file, { language, forceOCR: asPicture }); };
	const readAgain = (options) => {
		if (options.language) setLanguage(options.language);
		if (options.forceOCR) setAsPicture(true);
		scanner.rescan({ language, ...options });
	};
	const flow = { ...scanner, validate: () => { setSavedId(onKeep(type, scanner.fields.studentName, savedId)); scanner.validate(); } };
	const report = stage === "results" ? paperReport(type, scanner.fields, { ...privateSet, savedId, scheme: scholarship.current }) : null;
	const [carried] = Object.entries(eligiblePrefill(type, scanner.fields));
	const handoff = carried ? {
		label: CARRIED[carried[0]][0], value: CARRIED[carried[0]][1](carried[1]),
		go: () => { stageEligibilityDraft({ [carried[0]]: carried[1] }, schemas[type].label); navigate("/navigator"); },
	} : null;

	return (
		<>
			<section className="nva-card scan-card" ref={card} aria-label="Check a paper">
				<div className="scan-top">
					<ol className="nva-steps" aria-label="Steps">
						{STEPS.map((label, index) => <li key={label} className={index === step ? "is-now" : index < step ? "is-done" : undefined} aria-current={index === step ? "step" : undefined}><span aria-hidden="true">{index < step ? <Check size={14} /> : index + 1}</span><b>{label}</b></li>)}
					</ol>
					{step > 0 && <button type="button" className="nva-text" onClick={startAgain}><RotateCcw size={15} aria-hidden="true" /> Start again</button>}
				</div>
				{scanner.error && <div role="alert" className="scan-error"><CablesDoctor size={60} /><p>{scanner.error}</p></div>}
				{stage === "choose" && <AddPaper type={type} onType={onType} onFile={read} onManual={scanner.manual} language={language} onLanguage={setLanguage} asPicture={asPicture} onAsPicture={setAsPicture} />}
				{stage === "processing" && <div className="scan-reading">
					<ConfusedDetective size={120} aria-hidden="true" />
					<h2 ref={heading} tabIndex={-1}>Reading your paper…</h2>
					<p role="status">{scanner.status}</p>
					<progress value={scanner.progress || undefined} max={100} aria-label="Reading your paper" />
					<p>This can take a minute on a phone. Keep this page open.</p>
					<button type="button" className="nva-button is-plain is-small" onClick={another}>Stop</button>
				</div>}
				{stage === "review" && <PaperDetails type={type} scanner={flow} headingRef={heading} language={language} onReadAgain={readAgain} />}
				{report && <PaperResult type={type} scanner={flow} report={report} headingRef={heading} privateSet={privateSet} savedId={savedId} onDeclare={onDeclare} onDownload={() => saveNotes(type, scanner.fields, report, scholarship.current)} onAnother={another} handoff={handoff} scholarship={scholarship} />}
			</section>
			{stage === "choose" && <KeptNames {...privateSet} onForget={onForget} onClear={onForgetAll} />}
		</>
	);
}

function AddPaper({ type, onType, onFile, onManual, language, onLanguage, asPicture, onAsPicture }) {
	const [dragging, setDragging] = useState(false);
	return (
		<div className="scan-add">
			<fieldset className="scan-types">
				<legend>1. Which paper is it?</legend>
				{Object.entries(PAPERS).map(([key, [Icon, note]]) => (
					<label key={key}>
						<input type="radio" name="paper-type" value={key} checked={type === key} onChange={() => onType(key)} />
						<Icon size={22} aria-hidden="true" />
						<span><strong>{schemas[key].label}</strong><small>{note}</small></span>
					</label>
				))}
			</fieldset>
			<div className="scan-file">
				<h2>2. Add a photo or PDF</h2>
				<div
					className={`scan-drop${dragging ? " is-over" : ""}`}
					onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
					onDragLeave={() => setDragging(false)}
					onDrop={(event) => { event.preventDefault(); setDragging(false); if (event.dataTransfer.files.length === 1) onFile(event.dataTransfer.files[0]); }}
				>
					{dragging ? <ShockedStudent size={76} aria-hidden="true" /> : <FileText size={40} strokeWidth={1.5} aria-hidden="true" />}
					<input id="certificate" type="file" accept=".pdf,.png,.jpg,.jpeg" aria-describedby="file-limits" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; onFile(file); }} />
					<label htmlFor="certificate" className="nva-button"><Upload size={18} aria-hidden="true" /> Choose a file or photo</label>
					<p className="scan-drag">or drop it here</p>
					<p id="file-limits">PDF, PNG or JPG, up to 10 MB and 5 pages. Show the whole page, with no glare or shadow.</p>
				</div>
				<button type="button" className="nva-text" onClick={onManual}><PencilLine size={16} aria-hidden="true" /> No file? Type the details yourself</button>
				<details className="nva-fold">
					<summary>Reading options</summary>
					<div className="nva-fold-body">
						<div className="nva-field">
							<label htmlFor="reading-language">Language on the paper</label>
							<select id="reading-language" value={language} onChange={(event) => onLanguage(event.target.value)}>{Object.entries(readingLanguages).map(([key, reading]) => <option key={key} value={key}>{reading.label}</option>)}</select>
						</div>
						<label className="scan-tick"><input type="checkbox" checked={asPicture} onChange={(event) => onAsPicture(event.target.checked)} /><span>Read the PDF as a picture<small>Try this if a PDF comes out blank or garbled.</small></span></label>
					</div>
				</details>
			</div>
		</div>
	);
}

function saveNotes(type, fields, report, scheme) {
	const lines = [`Udaan: notes on your ${schemas[type].label}`, "These are things to check, not a decision about your paper.", ...(scheme ? [`For: ${scheme.title}`] : []), "", "WHAT THE PAPER SAYS"];
	for (const [key, label] of Object.entries(schemas[type].fields)) lines.push(`${label}: ${fields[key].value || "Not filled in"}`);
	lines.push("", "CHECK THESE", ...(report.checks.length ? report.checks.map((item) => `- ${item.title}: ${item.detail} ${item.next}`) : ["- Nothing looks wrong."]));
	if (report.fine.length) lines.push("", "GOOD TO KNOW", ...report.fine.map((item) => `- ${item.title}: ${item.detail}`));
	if (report.names.length) lines.push("", "YOUR NAME", ...report.names.map((item) => `- Compared with ${item.label}: ${item.title}. ${item.detail}`));
	const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = "udaan-document-review.txt";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
