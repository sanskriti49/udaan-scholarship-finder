import { useRef, useState } from "react";
import {
	AlertTriangle,
	ArrowUpRight,
	CheckCircle2,
	Clock,
	FileText,
	History,
	PauseCircle,
	ShieldAlert,
	ShieldCheck,
	XCircle,
	Wrench,
} from "lucide-react";
import AdminCorrectionForm from "./AdminCorrectionForm.jsx";
import {
	BLOCKING_PATH_LABELS,
	buildComparisonRows,
	formatIssueCode,
	formatIssueStatusBadge,
	formatPublicationBadge,
	formatTimestamp,
	safeExternalUrl,
} from "../utils/adminReviewPresentation.js";
import { approveIngestionIssue, holdIngestionIssue, rejectIngestionIssue } from "../services/adminReviewService.js";

export default function AdminReviewDetail({ detail, onActionCompleted }) {
	const { issue, source, crawlRun, scholarship, comparison, snapshots, evidenceChecks, versions, eligibilityVersions, approval, concurrency } = detail;
	const [showEditor, setShowEditor] = useState(Boolean(approval?.requiresCorrection));
	const [corrections, setCorrections] = useState(null);
	const [correctionError, setCorrectionError] = useState(null);
	const [reason, setReason] = useState("");
	const [submitting, setSubmitting] = useState(null);
	const [actionFeedback, setActionFeedback] = useState(null);
	const [snapshotDraft, setSnapshotDraft] = useState(null);
	const requestIdsRef = useRef({});

	const pubBadge = formatPublicationBadge(issue.issueScope, scholarship?.publicationState ?? (issue.issueScope === "scholarship" ? comparison?.proposed?.publicationState : null));
	const statusBadge = formatIssueStatusBadge(issue);
	const diffRows = buildComparisonRows(comparison);
	const canAct = ["open", "acknowledged"].includes(issue.status);

	function requestIdFor(actionKey) {
		if (!requestIdsRef.current[actionKey]) {
			requestIdsRef.current[actionKey] = crypto.randomUUID();
		}
		return requestIdsRef.current[actionKey];
	}

	async function runAction(action) {
		setActionFeedback(null);
		if (action === "approve" && showEditor && correctionError) {
			setActionFeedback({ type: "error", message: `Fix invalid correction syntax first: ${correctionError}` });
			return;
		}
		if (["reject", "hold"].includes(action) && reason.trim().length < 5) {
			setActionFeedback({ type: "error", message: "Enter at least 5 characters explaining your decision." });
			return;
		}
		setSubmitting(action);
		try {
			const payloadBase = {
				requestId: requestIdFor(`${action}:${concurrency?.expectedProposalHash || "none"}`),
				concurrency,
				...(reason.trim() ? { reason: reason.trim() } : {}),
			};
			let result;
			if (action === "approve") {
				result = await approveIngestionIssue(issue.id, {
					...payloadBase,
					...(showEditor && corrections ? { corrections } : {}),
				});
			} else if (action === "reject") {
				result = await rejectIngestionIssue(issue.id, payloadBase);
			} else {
				result = await holdIngestionIssue(issue.id, payloadBase);
			}
			delete requestIdsRef.current[`${action}:${concurrency?.expectedProposalHash || "none"}`];
			const msg = action === "approve"
				? "Update validated, versioned, and published cleanly."
				: action === "reject"
					? "Proposal rejected; previously trusted scholarship record preserved."
					: "Issue marked under review without publishing uncertain data.";
			setActionFeedback({ type: "success", message: result?.data?.idempotent ? `${msg} (Duplicate submission ignored idempotently.)` : msg });
			await onActionCompleted?.();
		} catch (err) {
			const msg = err.response?.data?.message || err.message || "Action failed.";
			setActionFeedback({ type: "error", message: msg });
		} finally {
			setSubmitting(null);
		}
	}

	const officialLinks = [
		["Portal / Listing", scholarship?.sourceUrl || comparison?.proposed?.sourceUrl || issue.details?.url],
		["Official Guidelines", scholarship?.officialLinks?.guidelinesUrl || comparison?.proposed?.officialLinks?.guidelinesUrl],
		["Application Portal", scholarship?.applicationLink || comparison?.proposed?.applicationLink],
		["Detail Page", scholarship?.officialLinks?.detailUrl || comparison?.proposed?.officialLinks?.detailUrl],
	].filter(([, url]) => Boolean(safeExternalUrl(url)));

	return (
		<article className="ar-detail-panel" aria-label="Ingestion issue detail">
			<div className="flex flex-wrap items-start justify-between gap-3 mb-3">
				<div>
					<div className="flex flex-wrap items-center gap-2 mb-1.5">
						<span className={`ar-pill ar-pill--${issue.severity}`}>{issue.severity}</span>
						<span className={`ar-pill ar-pill--${statusBadge.tone}`}>
							{statusBadge.label}
						</span>
						<span className={`ar-pill ar-pill--${pubBadge.tone}`}>
							Publication: {pubBadge.label}
						</span>
						{issue.issueScope === "page" && <span className="ar-pill ar-pill--page">Source / Page Issue</span>}
					</div>
					<h2 className="ar-title" style={{ fontSize: "1.35rem" }}>
						{scholarship?.title || comparison?.proposed?.title || (issue.issueScope === "page" ? `${source?.name || issue.sourceId} — Extraction Issue` : issue.schemeKey)}
					</h2>
					<p className="text-xs text-[#4b695c] mt-1">
						Code: <code className="ar-mono">{issue.code}</code> ({formatIssueCode(issue.code)})
						{issue.blockingPath && ` · ${BLOCKING_PATH_LABELS[issue.blockingPath] || issue.blockingPath}`}
						{` · Seen ${issue.occurrences || 1}x (latest ${formatTimestamp(issue.lastSeenAt)})`}
					</p>
				</div>
			</div>

			<div className="ar-banner ar-banner--warn mb-3">
				<strong>Issue detail:</strong> {issue.message}
			</div>

			{issue.status === "approved" && issue.review?.publicationPending && (
				<div className="ar-banner ar-banner--warn mb-3" role="status">
					<strong>Approval staged — publication pending:</strong>{" "}
					{issue.review?.reconciliationError
						? `Last reconciliation attempt failed (${issue.review.reconciliationError}). Reload or run reconciliation to retry.`
						: "Version history is staged; final scholarship publication has not completed yet."}
				</div>
			)}

			{!approval?.approvalEligible && (
				<div className="ar-banner ar-banner--danger" role="alert">
					<strong className="inline-flex items-center gap-1.5"><ShieldAlert size={15} /> Direct Approval Disabled:</strong>{" "}
					{approval?.reason || "Source extraction failed or requires parser fixes before publishing."}
				</div>
			)}

			{crawlRun && (
				<div className="text-xs bg-[#f4f6f0] border border-[#cbd9d0] rounded p-2.5 mb-3">
					<strong>Crawl run <code className="ar-mono">{crawlRun.runId}</code>:</strong> status <strong>{crawlRun.status}</strong> · {formatTimestamp(crawlRun.startedAt)}
					{crawlRun.failures?.length > 0 && (
						<div className="text-red-800 mt-1">
							Failures: {crawlRun.failures.map((f) => `${f.code || "ERR"}: ${f.message}`).join(" | ")}
						</div>
					)}
				</div>
			)}

			<section className="ar-section">
				<h3 className="ar-section-title">What Changed — Side-by-Side Comparison</h3>
				{diffRows.length > 0 ? (
					<div className="ar-diff-grid">
						{diffRows.map((row) => (
							<div key={row.key} className={`ar-diff-row ${row.eligibility ? "is-eligibility" : ""}`}>
								<div className="ar-diff-head">
									<span>{row.label}</span>
									{row.eligibility && <span className="ar-pill ar-pill--published">Eligibility rule</span>}
								</div>
								<div className="ar-diff-cols">
									<div className="ar-diff-old">
										<span className="ar-diff-caption">Previously Stored</span>
										{row.oldDisplay}
									</div>
									<div className="ar-diff-new">
										<span className="ar-diff-caption">Newly Extracted</span>
										{row.newDisplay}
									</div>
								</div>
							</div>
						))}
					</div>
				) : (
					<p className="text-sm text-[#355246]">
						{issue.issueScope === "page"
							? "No single-scholarship diff is available because extraction failed at the source listing/document level."
							: "No field-level delta was attached to this issue. Inspect stored and snapshot data below before deciding."}
					</p>
				)}

				{(comparison?.baseline || comparison?.proposed) && (
					<details className="mt-3 text-xs">
						<summary className="cursor-pointer font-bold text-[#065f46]">Inspect full stored vs extracted payloads</summary>
						<div className="ar-diff-cols mt-2 border border-[#cbd9d0] rounded">
							<div className="ar-diff-old">
								<span className="ar-diff-caption">Stored baseline record</span>
								<pre className="ar-mono overflow-auto max-h-64">{JSON.stringify(comparison.baseline, null, 2)}</pre>
							</div>
							<div className="ar-diff-new">
								<span className="ar-diff-caption">Extracted proposal record</span>
								<pre className="ar-mono overflow-auto max-h-64">{JSON.stringify(comparison.proposed, null, 2)}</pre>
							</div>
						</div>
					</details>
				)}
			</section>

			<section className="ar-section">
				<h3 className="ar-section-title">Official Links & Supporting Evidence</h3>
				{officialLinks.length > 0 && (
					<div className="flex flex-wrap gap-2 mb-3">
						{officialLinks.map(([label, rawUrl]) => (
							<a
								key={label}
								href={safeExternalUrl(rawUrl)}
								target="_blank"
								rel="noopener noreferrer"
								className="ar-btn ar-btn--secondary text-xs py-1 px-2.5"
							>
								{label} <ArrowUpRight size={13} />
							</a>
						))}
					</div>
				)}

				{evidenceChecks?.length > 0 ? (
					evidenceChecks.map((ev, i) => (
						<div key={i} className="ar-quote-card">
							<div className="flex flex-wrap items-center justify-between gap-2 mb-1">
								<span className="text-xs font-bold uppercase tracking-wider text-[#022c22]">
									{ev.field || "evidence"} · {ev.origin}
								</span>
								<span className={`ar-pill ${ev.verified ? "ar-pill--approved" : "ar-pill--rejected"}`}>
									{ev.verified ? <><ShieldCheck size={12} /> Verified in snapshot</> : <><AlertTriangle size={12} /> {ev.verifyReason || "Unverified"}</>}
								</span>
							</div>
							<blockquote>{ev.quote || "(Empty quotation)"}</blockquote>
							<div className="text-xs text-[#4b695c]">
								Snapshot <code className="ar-mono">{ev.snapshotId || "none"}</code>{ev.page ? ` · Page ${ev.page}` : ""}
							</div>
						</div>
					))
				) : (
					<p className="text-xs text-[#4b695c]">No extracted field quotations attached.</p>
				)}

				{snapshots?.length > 0 && (
					<div className="mt-3">
						<h4 className="text-xs font-bold uppercase tracking-wider text-[#022c22] mb-1.5 flex items-center gap-1.5">
							<FileText size={14} /> Immutable Source Snapshots ({snapshots.length})
						</h4>
						{snapshots.map((snap) => (
							<details key={snap.id} className="mb-2 border border-[#cbd9d0] rounded bg-white p-2">
								<summary className="cursor-pointer text-xs font-semibold text-[#022c22]">
									[{snap.kind?.toUpperCase() || "DOC"}] {snap.url} · Fetched {formatTimestamp(snap.fetchedAt)}
									{snap.quality?.requiresManualReview && " · Manual review flagged"}
								</summary>
								<div className="text-xs text-[#4b695c] my-1.5 ar-mono">
									ID: {snap.id} · SHA-256: {snap.sha256 || "n/a"} · TextHash: {snap.textHash || "n/a"}
								</div>
								<pre className="ar-snapshot-pre">{snap.textPreview || "(Empty snapshot text)"}</pre>
								{canAct && approval?.approvalEligible && snap.textPreview && (
									<button
										type="button"
										className="ar-btn ar-btn--secondary text-xs py-1 px-2 mt-2"
										onClick={() => {
											setSnapshotDraft({ snapshotId: snap.id, quote: snap.textPreview.slice(0, 260).trim() });
											setShowEditor(true);
										}}
									>
										Use opening excerpt in Correction Editor
									</button>
								)}
							</details>
						))}
					</div>
				)}
			</section>

			{(versions?.length > 0 || eligibilityVersions?.length > 0) && (
				<section className="ar-section">
					<h3 className="ar-section-title"><History size={15} /> Version History</h3>
					<div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
						<div>
							<strong className="block mb-1 text-[#355246]">Scholarship Versions</strong>
							{versions.length ? (
								<ul className="ar-audit-list">
									{versions.slice(0, 5).map((v) => (
										<li key={v.id} className="ar-audit-item">
											<strong>{v.changeType}</strong> · {formatTimestamp(v.observedAt)}
											<div className="text-[#355246]">{v.summary}</div>
										</li>
									))}
								</ul>
							) : <p className="text-[#4b695c]">None recorded yet.</p>}
						</div>
						<div>
							<strong className="block mb-1 text-[#355246]">Eligibility Rule Versions</strong>
							{eligibilityVersions.length ? (
								<ul className="ar-audit-list">
									{eligibilityVersions.map((ev) => (
										<li key={ev.id} className="ar-audit-item">
											<strong>{ev.verified ? "Verified rules" : "Unverified"}</strong> · {formatTimestamp(ev.observedAt)}
											<div className="ar-mono text-[#4b695c]">Hash: {String(ev.contentHash || "").slice(0, 14)}…</div>
										</li>
									))}
								</ul>
							) : <p className="text-[#4b695c]">None recorded yet.</p>}
						</div>
					</div>
				</section>
			)}

			{canAct && (
				<section className="ar-section">
					<div className="flex flex-wrap items-center justify-between gap-2 mb-3">
						<h3 className="ar-section-title mb-0">Reviewer Decision</h3>
						{approval?.approvalEligible && (
							<button
								type="button"
								className="ar-btn ar-btn--secondary text-xs py-1 px-2.5"
								onClick={() => setShowEditor((prev) => !prev)}
							>
								<Wrench size={13} /> {showEditor ? "Hide correction editor" : "Edit & correct before publishing"}
							</button>
						)}
					</div>

					{showEditor && approval?.approvalEligible && (
						<AdminCorrectionForm
							key={`${issue.id}:${snapshotDraft?.snapshotId || ""}:${snapshotDraft?.quote || ""}`}
							issueId={issue.id}
							sourceRecord={comparison?.proposed || scholarship}
							snapshots={snapshots}
							initialQuoteDraft={snapshotDraft}
							onChangeCorrections={(payload, err) => {
								setCorrections(payload);
								setCorrectionError(err);
							}}
						/>
					)}

					<div className="ar-field mt-3">
						<label htmlFor="ar-review-reason">Review note / decision rationale (required to reject or keep under review)</label>
						<textarea
							id="ar-review-reason"
							rows={2}
							className="ar-textarea"
							value={reason}
							onChange={(e) => setReason(e.target.value)}
							placeholder="Document what was checked against the official snapshot…"
						/>
					</div>

					{actionFeedback && (
						<div className={`ar-banner mt-3 mb-0 ${actionFeedback.type === "error" ? "ar-banner--danger" : "ar-banner--ok"}`} role="status">
							{actionFeedback.message}
						</div>
					)}

					<div className="flex flex-wrap items-center gap-2.5 mt-3">
						<button
							type="button"
							className="ar-btn ar-btn--primary"
							disabled={Boolean(submitting) || !approval?.approvalEligible || (approval?.requiresCorrection && !showEditor)}
							onClick={() => runAction("approve")}
						>
							<CheckCircle2 size={15} />
							{submitting === "approve" ? "Validating & publishing…" : showEditor && corrections ? "Validate Corrections & Publish" : "Approve & Publish"}
						</button>
						<button
							type="button"
							className="ar-btn ar-btn--secondary"
							disabled={Boolean(submitting)}
							onClick={() => runAction("hold")}
						>
							<PauseCircle size={15} />
							{submitting === "hold" ? "Saving note…" : "Keep Under Review"}
						</button>
						<button
							type="button"
							className="ar-btn ar-btn--danger"
							disabled={Boolean(submitting)}
							onClick={() => runAction("reject")}
						>
							<XCircle size={15} />
							{submitting === "reject" ? "Rejecting…" : "Reject Proposal"}
						</button>
					</div>
				</section>
			)}

			<section className="ar-section">
				<h3 className="ar-section-title"><Clock size={15} /> Audit Trail</h3>
				{issue.auditTrail?.length > 0 ? (
					<ul className="ar-audit-list">
						{[...issue.auditTrail].reverse().map((entry, idx) => (
							<li key={idx} className="ar-audit-item">
								<div className="flex flex-wrap items-center justify-between gap-2">
									<strong>{entry.action}</strong>
									<span className="text-xs text-[#4b695c]">{formatTimestamp(entry.at)}</span>
								</div>
								<div className="text-[#1a2e22]">{entry.reason}</div>
								<div className="text-xs text-[#4b695c]">
									{entry.actorName ? `By ${entry.actorName}${entry.actorEmail ? ` (${entry.actorEmail})` : ""}` : "Automated pipeline"}
									{entry.scholarshipVersionId ? ` · Version ${entry.scholarshipVersionId}` : ""}
								</div>
							</li>
						))}
					</ul>
				) : (
					<p className="text-xs text-[#4b695c]">No administrator review actions recorded yet.</p>
				)}
			</section>
		</article>
	);
}
