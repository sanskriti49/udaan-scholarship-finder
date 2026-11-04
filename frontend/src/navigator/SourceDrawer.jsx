import { useEffect } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, BookOpen, FileText, X } from "lucide-react";
import useDialogFocus from "../hooks/useDialogFocus";
import useBodyScrollLock from "../hooks/useBodyScrollLock";
import { safeSourceUrl, sourceCheckText } from "./contracts";
import { citationLink } from '../utils/sourceNavigation.js';

export default function SourceDrawer({ source, onClose }) {
	const open = Boolean(source),
		ref = useDialogFocus(open);
	useBodyScrollLock(open);
	useEffect(() => {
		if (!open) return;
		const onKey = (event) => {
			if (event.key === "Escape") {
				event.preventDefault();
				onClose();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open, onClose]);
	if (!open) return null;
	const evidence = source.evidence,
		url = safeSourceUrl(citationLink(evidence, { title: source.title }).href);
	const highlight = source.highlightQuote;
	const matchAt = highlight ? evidence.quote.indexOf(highlight) : -1;
	return createPortal(
		<div
			className="nv-drawer-backdrop"
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<section
				className="nv-source-drawer"
				ref={ref}
				role="dialog"
				aria-modal="true"
				aria-labelledby="nv-source-title"
				tabIndex={-1}
			>
				<div className="nv-drawer-top">
					<span>
						<BookOpen size={17} />
						Source citation
					</span>
					<button
						type="button"
						onClick={onClose}
						aria-label="Close source note"
					>
						<X size={21} />
					</button>
				</div>
				<div className="nv-drawer-body">
					<span className="nv-preview-pill">
						Official source excerpt
					</span>
					<h2 id="nv-source-title">{source.title}</h2>
					<p className="nv-source-meta">
						{evidence.locator || (evidence.page ? `Page ${evidence.page}` : "Page not recorded")} ·{" "}
						{url ? new URL(url).hostname : "Source link unavailable"}
					</p>
					<div className="nv-document-page">
						<div>
							<FileText size={18} />
							<span>{matchAt >= 0 ? "Matched clause" : "Source passage"}</span>
							<strong>{evidence.locator || (evidence.page ? `Page ${evidence.page}` : "Excerpt")}</strong>
						</div>
						<blockquote>“{matchAt >= 0 ? <>{evidence.quote.slice(0, matchAt)}<mark>{highlight}</mark>{evidence.quote.slice(matchAt + highlight.length)}</> : evidence.quote}”</blockquote>
					</div>
					<div className="nv-margin-note">
						<BookOpen size={22} />
						<p>
							{source.relevance === "scheme_context" && <strong>Supporting scheme context. This excerpt did not match your question directly. </strong>}
							Exact text from the saved document. Current-year applicability is unconfirmed.
							{source.extractionNeedsReview
								? " The source extraction also requires manual review."
								: ""}
						</p>
					</div>
					<dl className="nv-provenance">
						<div>
							<dt>Source captured</dt>
							<dd>
								{evidence.fetchedAt &&
								Number.isFinite(Date.parse(evidence.fetchedAt))
									? new Date(evidence.fetchedAt).toLocaleString("en-IN")
									: "Not recorded"}
							</dd>
						</div>
						<div>
							<dt>Document date</dt>
							<dd>{source.documentDate || "Not recorded"}</dd>
						</div>
						<div>
							<dt>Official source check</dt>
							<dd>
								{sourceCheckText(source.sourceCheck)}
								{source.sourceCheck && (
									<small>
										{" "}
										Attempt recorded{" "}
										{new Date(source.sourceCheck.checkedAt).toLocaleString(
											"en-IN",
										)}
									</small>
								)}
							</dd>
						</div>
						<div>
							<dt>Source scope</dt>
							<dd>
								{source.scope === "linked_guideline"
									? "Linked guideline document"
									: "Scheme-bound source excerpt"}
							</dd>
						</div>
					</dl>
					{url && (
						<a
							className="nv-button"
							href={url}
							target="_blank"
							rel="noopener noreferrer"
						>
							Open original source <ArrowUpRight size={16} />
						</a>
					)}
				</div>
			</section>
		</div>,
		document.body,
	);
}
