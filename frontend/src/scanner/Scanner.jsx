import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
	ArrowRight,
	ArrowUpRight,
	Check,
	Copy,
	Download,
	FileText,
	Info,
	LockKeyhole,
	RotateCcw,
	Upload,
} from "lucide-react";
import { schemas } from "./extract";
import { evaluate } from "./rules";
import { eligiblePrefill } from "./prefill";
import { loadScholarships } from "./scholarships";
import { useScanner } from "./useScanner";
import { readingLanguages } from "./text.js";
import { stageEligibilityDraft } from "../utils/eligibilityDraft";
import PreSubmissionAudit, { PrivateDocumentSet } from "./PreSubmissionAudit.jsx";
import { rememberName } from "./identitySession.js";
import { auditCertificate, auditNames } from "./documentAudit.js";
import "./scanner.css";
import {
	PaperReader,
	ConfusedDetective,
	CablesDoctor,
	CheeringStudent,
	CoinHugger,
	ShockedStudent,
	CornerPeeker,
	DoodleSparkle,
} from "../components/AnimatedIllustrations";

const origins = {
	ocr: "Read by OCR",
	pdf: "Read from PDF",
	manual: "Edited by you",
	missing: "Not detected",
};
export default function Scanner() {
	const [privateSet, setPrivateSet] = useState({ declaredName: "", documents: [] });
	const privateId = useRef(0);
	useEffect(() => {
		const clear = () => setPrivateSet({ declaredName: "", documents: [] });
		const onPageShow = () => clear();
		window.addEventListener("pagehide", clear);
		window.addEventListener("pageshow", onPageShow);
		window.addEventListener("popstate", clear);
		return () => {
			clear();
			window.removeEventListener("pagehide", clear);
			window.removeEventListener("pageshow", onPageShow);
			window.removeEventListener("popstate", clear);
		};
	}, []);
	const forgetAll = () => setPrivateSet({ declaredName: "", documents: [] });
	function keepName(type, field, existingId) {
		const id = existingId || `private-${++privateId.current}`;
		setPrivateSet(previous => ({ ...previous, documents: rememberName(previous.documents, { id, type, field }) }));
		return id;
	}
	const [params, setParams] = useSearchParams();
	const type = Object.hasOwn(schemas, params.get("type"))
		? params.get("type")
		: "income";
	function setType(value) {
		const next = new URLSearchParams(params);
		next.set("type", value);
		// Replace the keyed workflow before a newly chosen file can reach the old one.
		setParams(next, { flushSync: true });
	}
	const selected = params.get("scholarship") || "";
	const [schemes, setSchemes] = useState([]);
	const [metadataError, setMetadataError] = useState(false);
	useEffect(() => {
		const controller = new AbortController();
		loadScholarships(controller.signal, selected).then(
			(data) => {
				if (!controller.signal.aborted) {
					setSchemes(data);
					setMetadataError(false);
				}
			},
			() => {
				if (!controller.signal.aborted) setMetadataError(true);
			},
		);
		return () => controller.abort();
	}, [selected]);
	const scheme = schemes.find((item) => item.id === selected);
	return (
		<div className="scanner-shell">
			<main className="scanner-main">
				<header className="scanner-hero">
					<div>
						<p className="scanner-eyebrow">
							YOUR APPLICATION PAPERS, A LITTLE CLEARER
						</p>
						<h1>
							Read your document.
							<br />
							<em>Know your next step.</em>
						</h1>
						<p>
							Catch date concerns and name differences across your application
							papers, with private checks that run entirely on your device.
						</p>
						<a className="scanner-start-review" href="#document-workbench">Start document review <ArrowRight size={16} /></a>
					</div>
					<aside className="scanner-purpose">
						<FileText size={27} />
						<strong>What you’ll leave with</strong>
						<ul>
							<li>Editable details with source text</li>
							<li>Financial-year and name-consistency observations</li>
							<li>A summary you can download</li>
						</ul>
						<small>A review aid, not certificate verification.</small>
						<PaperReader size={112} className="scanner-context-art" />
					</aside>
				</header>
				<p className="scanner-privacy">
					<LockKeyhole size={19} />
					<span>
						Files are read on your device. No upload or account needed. Hindi and English
						PDF, PNG and JPG; up to 10 MB and 5 PDF pages.
					</span>
				</p>
				<section className="scanner-context" aria-labelledby="context-title">
					<div>
						<h2 id="context-title">Choose your document.</h2>
						<label htmlFor="document-type">Document type</label>
						<select
							id="document-type"
							value={type}
							onChange={(event) => setType(event.target.value)}
						>
							{Object.entries(schemas).map(([key, schema]) => (
								<option value={key} key={key}>
									{schema.label}
								</option>
							))}
						</select>
						<small>Changing type clears the current review.</small>
					</div>
					<details className="scanner-scheme-choice" open={Boolean(scheme)}>
						<summary>Have a scholarship in mind? (optional)</summary>
						<label htmlFor="scholarship-context">Scholarship context</label>
						<select
							id="scholarship-context"
							value={scheme ? selected : ""}
							onChange={(event) =>
								setParams((previous) => {
									const next = new URLSearchParams(previous);
									if (event.target.value)
										next.set("scholarship", event.target.value);
									else next.delete("scholarship");
									return next;
								})
							}
						>
							<option value="">Just review my document</option>
							{schemes.map((item) => (
								<option value={item.id} key={item.id}>
									{item.title}
								</option>
							))}
						</select>
						<small>
							{metadataError
								? "Scholarship list unavailable. Document review still works."
								: "This opens the right guidelines; it does not certify compliance."}
						</small>
						{scheme?.url && (
							<a href={scheme.url} target="_blank" rel="noopener noreferrer">
								Read scheme guidelines <ArrowUpRight size={14} />
							</a>
						)}
					</details>
				</section>
				<PrivateDocumentSet {...privateSet} onDeclare={declaredName => setPrivateSet(previous => ({ ...previous, declaredName }))} onForget={id => setPrivateSet(previous => ({ ...previous, documents: previous.documents.filter(doc => doc.id !== id) }))} onClear={forgetAll} />
				<Workflow key={type} type={type} scheme={scheme} privateSet={privateSet} onKeep={keepName} onClearPrivate={forgetAll} />
				<p className="scanner-disclaimer">
					<Info size={17} />
					OCR can miss text. A missing field does not mean a document is
					invalid. This tool cannot verify authenticity, signatures, seals or
					scholarship approval.
				</p>
			</main>
		</div>
	);
}
function Workflow({ type, scheme, privateSet, onKeep, onClearPrivate }) {
	const scanner = useScanner(type);
	const navigate = useNavigate();
	const [dragging, setDragging] = useState(false);
	const [approved, setApproved] = useState({});
	const [consent, setConsent] = useState(false);
	const [savedId, setSavedId] = useState(null);
	const [language, setLanguage] = useState("mixed");
	const [forceOCR, setForceOCR] = useState(false);
	const [activePage, setActivePage] = useState("all");
	const reviewHeading = useRef(null),
		resultHeading = useRef(null);
	const busy = scanner.stage === "processing";
	const reviewing = scanner.stage === "review";
	const report =
		scanner.stage === "results" ? evaluate(type, scanner.fields, scheme) : null;
	const prefill = eligiblePrefill(type, scanner.fields);
	const transferable = Object.entries(prefill);
	const labels = {
		familyIncome: "Annual family income",
		casteCategory: "Category",
		educationLevel: "Level of study",
	};
	const currentStep = report ? 3 : reviewing ? 2 : 1;
	const totalFields = Object.keys(schemas[type].fields).length;
	const recorded = Object.values(scanner.fields).filter(
		(field) => field.value.trim() && !field.ambiguous,
	).length;
	const selectedPage =
		activePage !== "all" && scanner.pages.some((p) => p.page === activePage)
			? activePage
			: "all";
	const visiblePages =
		selectedPage === "all"
			? scanner.pages
			: scanner.pages.filter((p) => p.page === selectedPage);
	useEffect(() => {
		if (scanner.stage === "review") reviewHeading.current?.focus();
		if (scanner.stage === "results") resultHeading.current?.focus();
	}, [scanner.stage]);
	const reset = () => {
		scanner.reset();
		onClearPrivate();
		setSavedId(null);
		setApproved({});
		setConsent(false);
		setActivePage("all");
	};
	const another = () => {
		scanner.reset();
		setApproved({});
		setConsent(false);
		setSavedId(null);
		setActivePage("all");
	};
	function transfer() {
		const selected = Object.fromEntries(
			transferable.filter(([key]) => approved[key]),
		);
		if (!consent || !Object.keys(selected).length) return;
		stageEligibilityDraft(selected, schemas[type].label);
		navigate("/eligibility");
	}
	function download() {
		const lines = [
			`Udaan document review: ${schemas[type].label}`,
			"Self-reviewed details; not certificate verification or an eligibility decision.",
			scheme
				? `Scholarship context: ${scheme.title}`
				: "No scholarship selected",
			"",
		];
		for (const [key, label] of Object.entries(schemas[type].fields))
			lines.push(
				`${label}: ${scanner.fields[key].value || "Not recorded"} (${origins[scanner.fields[key].source]})`,
			);
		for (const item of report.results)
			lines.push(`\n${item.label}: ${item.interpretation}\nNext: ${item.next}`);
		for (const item of auditCertificate(type, scanner.fields).findings) lines.push(`\nAdvisory: ${item.title}\n${item.detail}\nNext: ${item.next}`);
		for (const item of auditNames(scanner.fields.studentName, privateSet.documents, privateSet.declaredName, savedId)) lines.push(`\nName comparison (${item.label}): ${item.title}\n${item.detail}`);
		const url = URL.createObjectURL(
			new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
		);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = "udaan-document-review.txt";
		anchor.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	const important =
		report?.results
			.filter(
				(item) =>
					item.state === "Needs attention" ||
					(item.state === "Manual review required" && !item.optional),
			)
			.sort(
				(a, b) =>
					Number(b.state === "Needs attention") -
					Number(a.state === "Needs attention"),
			) || [];
	const other =
		report?.results.filter((item) => !important.includes(item)) || [];
	const auditor = <PreSubmissionAudit type={type} fields={scanner.fields} {...privateSet} savedId={savedId} onKeep={() => setSavedId(onKeep(type, scanner.fields.studentName, savedId))} onNext={another} renderEvidence={field => <Evidence field={field} />} />;
	function observation(item) {
		const value = scanner.fields[item.field];
		return (
			<article className="scanner-result" key={item.id}>
				<div>
					<h3>{item.label}</h3>
					<span>
						{!item.rule && item.optional && !value?.value
							? "Optional / not recorded"
							: item.state === "Not verified" && !item.rule
								? "Recorded"
								: item.state}
					</span>
				</div>
				{value?.value && <p className="scanner-value">{value.value}</p>}
				<p>{item.interpretation}</p>
				<p className="scanner-next">
					<strong>Next:</strong> {item.next}
				</p>
				{item.rule && (
					<a
						href={item.rule.sourceUrl}
						target="_blank"
						rel="noopener noreferrer"
					>
						Official source: {item.rule.excerpt}
					</a>
				)}
				{value && <Evidence field={value} />}
			</article>
		);
	}
	return (
		<>
			<nav className="scanner-steps" aria-label="Document check progress">
				{["Add a document", "Review details", "Next steps"].map(
					(label, index) => (
						<span
							key={label}
							aria-current={currentStep === index + 1 ? "step" : undefined}
						>
							<b>{index + 1}</b>
							{label}
							{currentStep === index + 1 && (
								<DoodleSparkle size={14} className="scanner-step-spark" />
							)}
						</span>
					),
				)}
			</nav>
			<section
				className="scanner-workspace"
				id="document-workbench"
				tabIndex={-1}
				aria-labelledby={
					report ? "results-title" : reviewing ? "review-title" : "input-title"
				}
			>
				{!busy && <CornerPeeker size={64} className="scanner-peeker" />}
				<div className="scanner-workspace-top">
					<span>{schemas[type].label}</span>
					<button type="button" onClick={reset} className="scanner-text-button">
						<RotateCcw size={14} /> Reset check
					</button>
				</div>
				{scanner.error && (
					<div role="alert" className="scanner-error scanner-error--art">
						<CablesDoctor size={64} />
						<p>{scanner.error}</p>
					</div>
				)}
				{!reviewing && !report && !busy && (
					<>
						<h2 id="input-title">Add a file, or enter what you can read.</h2>
						<div className="scanner-reading-options">
							<label htmlFor="reading-language">Document language</label>
							<select id="reading-language" value={language} onChange={event => setLanguage(event.target.value)}>
								{Object.entries(readingLanguages).map(([key, reading]) => <option key={key} value={key}>{reading.label}</option>)}
							</select>
							<label className="scanner-check">
								<input type="checkbox" checked={forceOCR} onChange={event => setForceOCR(event.target.checked)} />
								<span>Read PDF page images instead of embedded text</span>
							</label>
							<small>Use this if a PDF has missing or garbled text. Image files are always read with OCR.</small>
						</div>
						<div
							className={`scanner-drop ${dragging ? "is-dragging" : ""}`}
							onDragOver={(event) => {
								event.preventDefault();
								setDragging(true);
							}}
							onDragLeave={() => setDragging(false)}
							onDrop={(event) => {
								event.preventDefault();
								setDragging(false);
								if (event.dataTransfer.files.length === 1)
									void scanner.scan(event.dataTransfer.files[0], { language, forceOCR });
							}}
						>
							{dragging && (
								<ShockedStudent
									size={64}
									bubbleText="ooh, drop it!"
									className="scanner-drop-react"
								/>
							)}
							<Upload size={27} />
							<strong>Choose a clear copy of your certificate</strong>
							<p>
								Keep all edges visible. Avoid glare, shadows and cropped dates.
							</p>
							<input
								id="certificate"
								type="file"
								accept=".pdf,.png,.jpg,.jpeg"
								onChange={(event) => {
									const file = event.target.files?.[0];
									event.target.value = "";
									if (file) void scanner.scan(file, { language, forceOCR });
								}}
								aria-label="Choose certificate file"
							/>
							<small>PDF, PNG or JPG · up to 10 MB · 5 PDF pages</small>
						</div>
						<div className="scanner-manual">
							<span>
								Don’t have a readable file? You can still review its details.
							</span>
							<button
								type="button"
								onClick={scanner.manual}
								className="scanner-secondary"
							>
								Enter details manually <ArrowRight size={16} />
							</button>
						</div>
					</>
				)}
				{busy && (
					<div className="scanner-processing">
						<div className="scanner-reading" aria-hidden="true">
							<i />
							<i />
							<i />
							<i />
							<ConfusedDetective size={84} className="scanner-reading-kid" />
						</div>
						<h2>Reading your document…</h2>
						<p role="status">
							{scanner.status}
							{scanner.progress > 0 ? ` (${scanner.progress}%)` : ""}
						</p>
						<progress
							value={scanner.progress > 0 ? scanner.progress : undefined}
							max={100}
							aria-label="Processing document locally"
						/>
						<p>
							This scan loads {readingLanguages[scanner.lastOptions.language || language].label} OCR assets from Udaan. This can take
							longer on a phone.
						</p>
						<button type="button" onClick={reset} className="scanner-secondary">
							Cancel processing
						</button>
					</div>
				)}
				{reviewing && (
					<>
						<h2 id="review-title" ref={reviewHeading} tabIndex={-1}>
							Check the details we found.
						</h2>
						<p className="scanner-help">
							Compare each value with your original. Correct mistakes and leave
							unknown details blank. Dates use YYYY-MM-DD; income means annual
							family income.
						</p>
						{scanner.pages.some(page => page.needsReview) && <p role="status" className="scanner-reading-warning">Some text was difficult to read. Compare the detected text and page preview with your original before using the details.</p>}
						{scanner.pages.length > 0 && <details className="scanner-read-text" open>
							<summary>View all detected text ({scanner.pages.length} {scanner.pages.length === 1 ? "page" : "pages"})</summary>
							<div className="scanner-doc-toolbar">
								<p>Reading text and filling fields are separate steps. Compare the page image with the detected text, or copy any missed detail into the matching field below. This stays in this tab until you reset or leave.</p>
								{scanner.hasFile && (
									<div className="scanner-doc-actions">
										{scanner.pages.some((p) => p.method === "pdf") && (
											<button
												type="button"
												className="scanner-mini-btn"
												onClick={() => {
													setForceOCR(true);
													scanner.rescan({ language, forceOCR: true });
												}}
											>
												<RotateCcw size={13} /> Text incomplete? Re-read with OCR
											</button>
										)}
										{scanner.pages.some((p) => p.method === "ocr") && (
											<label className="scanner-inline-lang">
												<span>OCR language</span>
												<select
													value={language}
													aria-label="Re-scan document language"
													onChange={(event) => {
														const next = event.target.value;
														setLanguage(next);
														scanner.rescan({ language: next });
													}}
												>
													{Object.entries(readingLanguages).map(([key, reading]) => (
														<option key={key} value={key}>{reading.label}</option>
													))}
												</select>
											</label>
										)}
									</div>
								)}
								{scanner.pages.length > 1 && (
									<div className="scanner-page-tabs" role="group" aria-label="Filter scanned pages">
										<button
											type="button"
											className={`scanner-page-tab ${selectedPage === "all" ? "is-active" : ""}`}
											onClick={() => setActivePage("all")}
										>
											All pages ({scanner.pages.length})
										</button>
										{scanner.pages.map((p) => (
											<button
												type="button"
												key={p.page}
												className={`scanner-page-tab ${selectedPage === p.page ? "is-active" : ""}`}
												onClick={() => setActivePage(p.page)}
											>
												Page {p.page}
											</button>
										))}
									</div>
								)}
							</div>
							{visiblePages.map((page) => {
								const trimmed = page.text.trim();
								const linesCount = trimmed ? trimmed.split(/\r?\n/).filter(Boolean).length : 0;
								const wordsCount = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
								return (
									<section key={page.page} className="scanner-doc-page" aria-label={`Detected text on page ${page.page}`}>
										<div className="scanner-doc-page-header">
											<div>
												<h3>Page {page.page} · {origins[page.method]}</h3>
												<span className={`scanner-clarity-pill ${page.needsReview ? "is-warn" : "is-ok"}`}>
													{page.needsReview ? "Faint or uneven text" : "Readable text"}
												</span>
												<span className="scanner-doc-stats">
													{linesCount} {linesCount === 1 ? "line" : "lines"} · {wordsCount} {wordsCount === 1 ? "word" : "words"}
												</span>
											</div>
											{trimmed && <CopyTextButton text={trimmed} />}
										</div>
										{page.needsReview && <p className="scanner-reading-warning">Some text was difficult to read. Compare this page carefully with the original.</p>}
										<div className={`scanner-doc-page-body ${page.preview ? "has-preview" : ""}`}>
											{page.preview && <PagePreview preview={page.preview} pageNumber={page.page} />}
											<pre dir="auto">{trimmed || "No readable text on this page."}</pre>
										</div>
									</section>
								);
							})}
						</details>}
						<div className="scanner-extraction-summary" role="status">
							<strong>{recorded} of {totalFields} fields matched automatically</strong>
							<span>
								{recorded === 0
									? "Review the detected text above and fill in what you can read."
									: "Verify every auto-filled value against your original before continuing."}
							</span>
						</div>
						<form
							autoComplete="off"
							onSubmit={(event) => {
								event.preventDefault();
								scanner.validate();
							}}
						>
							<div className="scanner-fields-grid">
								{Object.entries(schemas[type].fields).map(([key, label]) => {
									const field = scanner.fields[key];
									return (
										<div className="scanner-field" key={key}>
											<div className="scanner-field-topline">
												<label htmlFor={`field-${key}`}>{label}</label>
												<span className="scanner-origin">
													{origins[field.source]}
												</span>
											</div>
											<input
												id={`field-${key}`}
												value={field.value}
												maxLength={400}
												autoComplete="off"
												spellCheck={false}
												aria-describedby={`help-${key}`}
												onChange={(event) =>
													scanner.edit(key, event.target.value)
												}
												placeholder={
													/Date$/.test(key)
														? "YYYY-MM-DD"
														: "Enter only if known"
												}
											/>
											<p id={`help-${key}`} className="scanner-field-help">
												{field.ambiguous
													? "Different values found. Please resolve this against the original."
													: field.source === "missing"
														? "Not detected; this does not make your paper invalid."
														: "Compare with the original document."}
											</p>
											<Evidence field={field} />
										</div>
									);
								})}
							</div>
							<div className="scanner-review-actions">
								<span>
									{recorded} details recorded. You can edit them later.
								</span>
								<button
									type="submit"
									disabled={!recorded}
									className="scanner-primary"
								>
									Review next steps <ArrowRight size={17} />
								</button>
							</div>
						</form>
						{auditor}
					</>
				)}
				{report && (
					<>
						<h2 id="results-title" ref={resultHeading} tabIndex={-1}>
							Here’s what to do next.
						</h2>
						<p className="scanner-help">
							{recorded} details recorded · {important.length} observations to
							review. These are reading and format checks, not a certificate
							pass or fail.
						</p>
						<div className="scanner-report-actions">
							<button
								type="button"
								className="scanner-secondary"
								onClick={scanner.review}
							>
								Edit details
							</button>
							<button
								type="button"
								className="scanner-secondary"
								onClick={download}
							>
								<Download size={16} /> Download review
							</button>
						</div>
						{auditor}
						<div className="scanner-results">
							{important.length ? (
								important.map(observation)
							) : (
								<div className="scanner-clear">
									<CheeringStudent size={76} className="scanner-pop" />
									<p className="scanner-clear-note">
										No date or format issues were found in the recorded values.
										Check the original and the scheme’s requirements before
										applying.
									</p>
								</div>
							)}
						</div>
						<details className="scanner-recorded">
							<summary>Recorded and optional details ({other.length})</summary>
							{other.map(observation)}
						</details>
						{scanner.pages.length > 0 && (
							<details className="scanner-read-text scanner-read-text--compact">
								<summary>Reference: scanned document text ({scanner.pages.length} {scanner.pages.length === 1 ? "page" : "pages"})</summary>
								{scanner.pages.map((page) => (
									<section key={page.page} className="scanner-doc-page" aria-label={`Reference text on page ${page.page}`}>
										<div className="scanner-doc-page-header">
											<div>
												<h3>Page {page.page} · {origins[page.method]}</h3>
											</div>
											{page.text.trim() && <CopyTextButton text={page.text.trim()} />}
										</div>
										<pre dir="auto">{page.text.trim() || "No readable text on this page."}</pre>
									</section>
								))}
							</details>
						)}
						<div className="scanner-notice">
							<strong>
								Scholarship-specific compliance:{" "}
								{report.schemeVerified
									? "See individual sourced checks"
									: "Not verified"}
							</strong>
							<p>
								Catalogue amounts, academic years and category labels alone do
								not establish certificate requirements.{" "}
								{scheme
									? `Use ${scheme.title}’s current guidelines to confirm what applies.`
									: "Choose a scholarship above to find its guidelines."}
							</p>
							{scheme?.url && (
								<a href={scheme.url} target="_blank" rel="noopener noreferrer">
									Read official guidelines <ArrowUpRight size={14} />
								</a>
							)}
						</div>
						{["income", "caste", "bonafide"].includes(type) && <section className="scanner-handoff">
							{prefill.familyIncome && (
								<CoinHugger size={64} className="scanner-handoff-art" />
							)}
							<h3>Use a reviewed detail to save retyping.</h3>
							{transferable.length ? (
								<>
									<p>
										Choose what to carry into the eligibility form. We’ll open
										the form for your review; no match runs automatically. Names
										and audit observations are never carried over.
									</p>
									{transferable.map(([key, value]) => (
										<label className="scanner-check" key={key}>
											<input
												type="checkbox"
												checked={Boolean(approved[key])}
												onChange={(event) =>
													setApproved({
														...approved,
														[key]: event.target.checked,
													})
												}
											/>
											<span>
												{labels[key]}:{" "}
												<strong>
													{key === "familyIncome"
														? `₹${value.toLocaleString("en-IN")}`
														: value}
												</strong>
											</span>
										</label>
									))}
									<label className="scanner-check scanner-consent">
										<input
											type="checkbox"
											checked={consent}
											onChange={(event) => setConsent(event.target.checked)}
										/>
										<span>
											I understand that these values are sent to Udaan when I
											submit the eligibility form. Signed-in submissions also
											update my eligibility profile.
										</span>
									</label>
									<button
										type="button"
										className="scanner-primary"
										disabled={
											!consent || !transferable.some(([key]) => approved[key])
										}
										onClick={transfer}
									>
										Continue to eligibility <ArrowRight size={16} />
									</button>
								</>
							) : (
								<p>
									No usable income, category or explicit study level is
									recorded. A semester number alone doesn’t identify your course
									level. You can enter these yourself in the{" "}
									<Link to="/eligibility">eligibility checker</Link>.
								</p>
							)}
							<Link className="scanner-checklist-link" to="/documents">
								Keep track of your remaining papers <ArrowUpRight size={14} />
							</Link>
						</section>}
					</>
				)}
			</section>
		</>
	);
}
function PagePreview({ preview, pageNumber }) {
	const canvasRef = useRef(null);
	const [expanded, setExpanded] = useState(false);
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !preview) return;
		canvas.width = preview.width;
		canvas.height = preview.height;
		const ctx = canvas.getContext("2d");
		ctx?.putImageData(preview, 0, 0);
		return () => {
			canvas.width = 0;
			canvas.height = 0;
		};
	}, [preview]);
	if (!preview) return null;
	return (
		<div className={`scanner-page-preview ${expanded ? "is-expanded" : ""}`}>
			<div className="scanner-page-preview-bar">
				<span>Page {pageNumber} preview</span>
				<button
					type="button"
					className="scanner-mini-btn"
					onClick={() => setExpanded((prev) => !prev)}
					aria-pressed={expanded}
				>
					{expanded ? "Fit" : "Zoom"}
				</button>
			</div>
			<div className="scanner-page-canvas-wrap">
				<canvas
					ref={canvasRef}
					aria-label={`Visual preview of page ${pageNumber}`}
				/>
			</div>
		</div>
	);
}
function CopyTextButton({ text }) {
	const [copied, setCopied] = useState(false);
	const timerRef = useRef(null);
	useEffect(() => () => clearTimeout(timerRef.current), []);
	async function handleCopy() {
		try {
			await navigator.clipboard?.writeText(text);
			setCopied(true);
			clearTimeout(timerRef.current);
			timerRef.current = setTimeout(() => setCopied(false), 1800);
		} catch {
			/* Clipboard access can be denied in restricted embeds. */
		}
	}
	return (
		<button type="button" className="scanner-mini-btn" onClick={handleCopy}>
			{copied ? <Check size={13} /> : <Copy size={13} />}
			{copied ? "Copied" : "Copy text"}
		</button>
	);
}
function Evidence({ field }) {
	if (!field.evidence.length)
		return (
			<p className="scanner-evidence-empty">
				{field.source === "manual"
					? "Entered by you; no source text was found."
					: "No source text found for this field."}
			</p>
		);
	return (
		<details className="scanner-evidence">
			<summary>
				View source evidence ({field.evidence.length})
				{field.source === "manual" ? " · before your edit" : ""}
			</summary>
			{field.evidence.map((item, index) => (
				<blockquote key={index}>
					<small>
						{item.method === "ocr" ? "OCR" : "PDF text"} · page {item.page}
					</small>
					<p>{item.text}</p>
				</blockquote>
			))}
		</details>
	);
}
