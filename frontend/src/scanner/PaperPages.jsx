import { useEffect, useRef, useState } from "react";
import { Check, Copy, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { readingLanguages } from "./text.js";

/** The paper beside the form, so each detail can be checked against it. */
export default function PaperPages({ pages, hasFile, language, onReadAgain }) {
	const [open, setOpen] = useState(1);
	const page = pages.find((item) => item.page === open) ?? pages[0];
	const text = page.text.trim();
	return (
		<aside className="scan-paper" aria-label="Your paper">
			<div className="scan-paper-head">
				<h3>Your paper</h3>
				{pages.length > 1 && (
					<div className="scan-tabs" role="group" aria-label="Pages">
						{pages.map((item) => (
							<button type="button" key={item.page} aria-pressed={item.page === page.page} aria-label={`Page ${item.page}`} onClick={() => setOpen(item.page)}>{item.page}</button>
						))}
					</div>
				)}
			</div>
			{page.preview && <PagePreview key={page.page} preview={page.preview} number={page.page} />}
			<details className="nva-fold scan-text">
				<summary>All the text we read</summary>
				<div className="nva-fold-body">
					<pre dir="auto" tabIndex={0} aria-label={`Text on page ${page.page}`}>{text || "We couldn’t read any text on this page."}</pre>
					{text && <CopyText text={text} />}
				</div>
			</details>
			{hasFile && (
				<details className="nva-fold scan-again">
					<summary>Something missing or wrong?</summary>
					<div className="nva-fold-body">
						<p>You can correct any detail in the form. Or let us read the paper again:</p>
						<div className="nva-field">
							<label htmlFor="read-again-language">Language on the paper</label>
							<select id="read-again-language" value={language} onChange={(event) => onReadAgain({ language: event.target.value })}>
								{Object.entries(readingLanguages).map(([key, reading]) => <option key={key} value={key}>{reading.label}</option>)}
							</select>
						</div>
						{pages.some((item) => item.method === "pdf") && (
							<button type="button" className="nva-button is-plain is-small" onClick={() => onReadAgain({ forceOCR: true })}>
								<RotateCcw size={16} aria-hidden="true" /> Read the PDF as a picture
							</button>
						)}
					</div>
				</details>
			)}
		</aside>
	);
}

function PagePreview({ preview, number }) {
	const canvas = useRef(null), [large, setLarge] = useState(false);
	useEffect(() => {
		const target = canvas.current;
		target.width = preview.width;
		target.height = preview.height;
		target.getContext("2d")?.putImageData(preview, 0, 0);
		return () => { target.width = target.height = 0; };
	}, [preview]);
	return (
		<div className={`scan-preview${large ? " is-large" : ""}`}>
			<div tabIndex={large ? 0 : undefined}><canvas ref={canvas} role="img" aria-label={`Page ${number} of your paper`} /></div>
			<button type="button" onClick={() => setLarge(!large)} aria-pressed={large}>
				{large ? <ZoomOut size={16} aria-hidden="true" /> : <ZoomIn size={16} aria-hidden="true" />} {large ? "Fit" : "Zoom in"}
			</button>
		</div>
	);
}

function CopyText({ text }) {
	const [copied, setCopied] = useState(false), timer = useRef(null);
	useEffect(() => () => clearTimeout(timer.current), []);
	async function copy() {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
			clearTimeout(timer.current);
			timer.current = setTimeout(() => setCopied(false), 1800);
		} catch { /* The text can still be selected by hand. */ }
	}
	return <button type="button" className="nva-text" onClick={copy}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />} {copied ? "Copied" : "Copy the text"}</button>;
}
