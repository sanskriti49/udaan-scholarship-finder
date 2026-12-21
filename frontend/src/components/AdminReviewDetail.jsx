import { useMemo, useRef, useState } from "react";
import {
	AlertCircle,
	AlertTriangle,
	ArrowUpRight,
	CheckCircle2,
	ChevronRight,
	FileText,
	Loader2,
	PauseCircle,
	ShieldAlert,
	ShieldCheck,
	XCircle,
	Wrench,
} from "lucide-react";
import AdminCorrectionForm from "./AdminCorrectionForm.jsx";
import {
	BLOCKING_PATH_LABELS,
	buildDetailedComparison,
	buildJsonDiffLines,
	canonicalEqual,
	formatIssueCode,
	formatIssueStatusBadge,
	formatPublicationBadge,
	formatTimestamp,
	safeExternalUrl,
} from "../utils/adminReviewPresentation.js";
import {
	approveIngestionIssue,
	holdIngestionIssue,
	rejectIngestionIssue,
} from "../services/adminReviewService.js";

/* ---------- diff helpers ---------- */
const isObj = (v) =>
	v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
const isObjectArray = (v) => Array.isArray(v) && v.length > 0 && v.every(isObj);
const idOf = (it, i) =>
	it.code ?? it.id ?? it.key ?? it.field ?? it.name ?? it.title ?? `#${i}`;
const nameOf = (it) =>
	it.name ?? it.title ?? it.label ?? it.code ?? it.field ?? it.id ?? "Item";
const labelize = (k) =>
	String(k)
		.replace(/([A-Z])/g, " $1")
		.replace(/_/g, " ")
		.replace(/^./, (c) => c.toUpperCase());
function fmt(v) {
	if (v == null || v === "") return "Not recorded";
	if (typeof v === "boolean") return v ? "Yes" : "No";
	if (typeof v === "object") return JSON.stringify(v);
	return String(v);
}

function diffItems(oldArr = [], newArr = []) {
	const o = new Map(oldArr.map((it, i) => [String(idOf(it, i)), it]));
	const n = new Map(newArr.map((it, i) => [String(idOf(it, i)), it]));
	const out = { removed: [], added: [], changed: [], same: 0 };
	for (const [k, a] of o) {
		if (!n.has(k)) {
			out.removed.push(a);
			continue;
		}
		const b = n.get(k);
		if (canonicalEqual(a, b)) {
			out.same += 1;
			continue;
		}
		const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
			(key) => !canonicalEqual(a[key], b[key]),
		);
		out.changed.push({
			name: nameOf(b),
			fields: keys.map((key) => ({ key, from: a[key], to: b[key] })),
		});
	}
	for (const [k, b] of n) if (!o.has(k)) out.added.push(b);
	return out;
}

function ItemSummary({ item }) {
	const rest = Object.entries(item)
		.filter(([, v]) => v != null && v !== "" && typeof v !== "object")
		.map(([k, v]) => `${labelize(k)}: ${fmt(v)}`)
		.slice(0, 4)
		.join(", ");
	return (
		<li className="rv-item">
			<span className="rv-item-name">{nameOf(item)}</span>
			{rest && <span className="rv-item-sub">{rest}</span>}
		</li>
	);
}

function ArrayCol({ diff, side }) {
	const items = side === "old" ? diff.removed : diff.added;
	const empty = items.length === 0 && diff.changed.length === 0;
	return (
		<>
			{empty && <span className="rv-muted">No item changed on this side.</span>}
			<ul className="rv-items">
				{items.map((it, i) => (
					<ItemSummary key={`i${i}`} item={it} />
				))}
				{diff.changed.map((c, i) => (
					<li key={`c${i}`} className="rv-item">
						<span className="rv-item-name">{c.name}</span>
						{c.fields.map((f) => (
							<span key={f.key} className="rv-item-chg">
								{labelize(f.key)}: {fmt(side === "old" ? f.from : f.to)}
							</span>
						))}
					</li>
				))}
			</ul>
			{diff.same > 0 && (
				<span className="rv-hidden-n">
					{diff.same} unchanged item{diff.same === 1 ? "" : "s"} hidden
				</span>
			)}
		</>
	);
}

const CHANGE_TONE = {
	added: "published",
	removed: "rejected",
	modified: "warning",
};
const CHANGE_LABEL = {
	added: "Added",
	removed: "Removed",
	modified: "Changed",
};

function DiffRow({ row }) {
	const arrayDiff =
		(isObjectArray(row.rawOld) || isObjectArray(row.rawNew)) &&
		(row.rawOld == null || Array.isArray(row.rawOld)) &&
		(row.rawNew == null || Array.isArray(row.rawNew))
			? diffItems(row.rawOld || [], row.rawNew || [])
			: null;
	return (
		<div className={`rv-diff-row ${row.eligibility ? "is-rule" : ""}`}>
			<div className="rv-diff-h">
				<span
					className={`rv-pill rv-pill--${CHANGE_TONE[row.changeType] || "neutral"}`}
				>
					{CHANGE_LABEL[row.changeType] || "Changed"}
				</span>
				<span className="rv-diff-label">{row.label}</span>
				{row.eligibility && (
					<span className="rv-pill rv-pill--info">Eligibility</span>
				)}
			</div>
			<div className="rv-diff-cols">
				<div className="rv-old">
					<span className="rv-cap">Before</span>
					{arrayDiff ? (
						<ArrayCol diff={arrayDiff} side="old" />
					) : (
						<div className="rv-val">{row.oldDisplay}</div>
					)}
				</div>
				<div className="rv-new">
					<span className="rv-cap">After</span>
					{arrayDiff ? (
						<ArrayCol diff={arrayDiff} side="new" />
					) : (
						<div className="rv-val">{row.newDisplay}</div>
					)}
				</div>
			</div>
		</div>
	);
}

function JsonDiff({ baseline, proposed }) {
	const lines = useMemo(
		() => buildJsonDiffLines(baseline, proposed),
		[baseline, proposed],
	);
	const keep = new Set();
	lines.forEach((l, i) => {
		if (l.type !== "same") for (let d = -2; d <= 2; d += 1) keep.add(i + d);
	});
	if (keep.size === 0) return <p className="rv-muted">No differences.</p>;
	const out = [];
	let gap = false;
	lines.forEach((l, i) => {
		if (keep.has(i)) {
			gap = false;
			out.push(
				<div key={i} className={`rv-jl rv-jl--${l.type}`}>
					<span className="rv-jl-sign">
						{l.type === "added" ? "+" : l.type === "removed" ? "−" : ""}
					</span>
					{l.text}
				</div>,
			);
		} else if (!gap) {
			gap = true;
			out.push(
				<div key={`g${i}`} className="rv-jl rv-jl--gap">
					⋯
				</div>,
			);
		}
	});
	return <div className="rv-jsondiff">{out}</div>;
}

/* ---------- component ---------- */
export default function AdminReviewDetail({ detail, onActionCompleted }) {
	const {
		issue,
		source,
		crawlRun,
		scholarship,
		comparison,
		snapshots,
		evidenceChecks,
		versions,
		eligibilityVersions,
		approval,
		concurrency,
	} = detail;
	const [tab, setTab] = useState("changes");
	const [showEditor, setShowEditor] = useState(
		Boolean(approval?.requiresCorrection),
	);
	const [corrections, setCorrections] = useState(null);
	const [correctionError, setCorrectionError] = useState(null);
	const [reason, setReason] = useState("");
	const [submitting, setSubmitting] = useState(null);
	const [actionFeedback, setActionFeedback] = useState(null);
	const [snapshotDraft, setSnapshotDraft] = useState(null);
	const [rawOpen, setRawOpen] = useState(false);
	const requestIdsRef = useRef({});

	const pubBadge = formatPublicationBadge(
		issue.issueScope,
		scholarship?.publicationState ??
			(issue.issueScope === "scholarship"
				? comparison?.proposed?.publicationState
				: null),
	);
	const statusBadge = formatIssueStatusBadge(issue);
	const detailed = useMemo(
		() => buildDetailedComparison(comparison),
		[comparison],
	);
	const { summary } = detailed;
	const canAct = ["open", "acknowledged"].includes(issue.status);
	const unverified = (evidenceChecks || []).filter((ev) => !ev.verified).length;
	const historyCount =
		(versions?.length || 0) +
		(eligibilityVersions?.length || 0) +
		(issue.auditTrail?.length || 0);

	const tabs = [
		{ id: "changes", label: "Changes", n: summary.total },
		{
			id: "evidence",
			label: "Evidence",
			n: evidenceChecks?.length || 0,
			bad: unverified > 0,
		},
		{ id: "history", label: "History", n: historyCount },
	];

	function requestIdFor(actionKey) {
		if (!requestIdsRef.current[actionKey])
			requestIdsRef.current[actionKey] = crypto.randomUUID();
		return requestIdsRef.current[actionKey];
	}

	async function runAction(action) {
		setActionFeedback(null);
		if (action === "approve" && showEditor && correctionError) {
			setActionFeedback({
				type: "error",
				message: `Fix the correction first: ${correctionError}`,
			});
			setTab("changes");
			return;
		}
		if (["reject", "hold"].includes(action) && reason.trim().length < 5) {
			setActionFeedback({
				type: "error",
				message: "Add a short note (5+ characters) to explain your decision.",
			});
			return;
		}
		setSubmitting(action);
		try {
			const payloadBase = {
				requestId: requestIdFor(
					`${action}:${concurrency?.expectedProposalHash || "none"}`,
				),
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
			delete requestIdsRef.current[
				`${action}:${concurrency?.expectedProposalHash || "none"}`
			];
			const msg =
				action === "approve"
					? "Approved and published."
					: action === "reject"
						? "Rejected. The existing record is unchanged."
						: "Moved to under review. Nothing was published.";
			setActionFeedback({
				type: "success",
				message: result?.data?.idempotent
					? `${msg} (Duplicate submission ignored.)`
					: msg,
			});
			await onActionCompleted?.();
		} catch (err) {
			setActionFeedback({
				type: "error",
				message: err.response?.data?.message || err.message || "Action failed.",
			});
		} finally {
			setSubmitting(null);
		}
	}

	const officialLinks = [
		[
			"Listing",
			scholarship?.sourceUrl ||
				comparison?.proposed?.sourceUrl ||
				issue.details?.url,
		],
		[
			"Guidelines",
			scholarship?.officialLinks?.guidelinesUrl ||
				comparison?.proposed?.officialLinks?.guidelinesUrl,
		],
		[
			"Apply",
			scholarship?.applicationLink || comparison?.proposed?.applicationLink,
		],
		[
			"Details",
			scholarship?.officialLinks?.detailUrl ||
				comparison?.proposed?.officialLinks?.detailUrl,
		],
	].filter(([, url]) => Boolean(safeExternalUrl(url)));

	const title =
		scholarship?.title ||
		comparison?.proposed?.title ||
		(issue.issueScope === "page"
			? `${source?.name || issue.sourceId} extraction issue`
			: issue.schemeKey);
	const sourceName = source?.name || issue.sourceName;

	return (
		<article className="rv-panel" aria-label="Issue detail">
			<div className="rv-p-head">
				<div className="rv-tags">
					<span className={`rv-pill rv-pill--${issue.severity}`}>
						{issue.severity}
					</span>
					<span className={`rv-pill rv-pill--${statusBadge.tone}`}>
						{statusBadge.label}
					</span>
					<span className={`rv-pill rv-pill--${pubBadge.tone}`}>
						{pubBadge.label}
					</span>
					{issue.issueScope === "page" && (
						<span className="rv-pill rv-pill--page">Source issue</span>
					)}
				</div>
				<h2 className="rv-h2">{title}</h2>
				<p className="rv-p-sub">
					{formatIssueCode(issue.code)}
					{sourceName ? ` from ${sourceName}` : ""}
				</p>

				<div
					className="rv-note rv-note--info"
					style={{ marginTop: 14, marginBottom: 0 }}
				>
					<AlertCircle size={16} />
					<span>{issue.message}</span>
				</div>

				{issue.status === "approved" && issue.review?.publicationPending && (
					<div
						className="rv-note rv-note--warn"
						style={{ marginTop: 10, marginBottom: 0 }}
						role="status"
					>
						<AlertTriangle size={16} />
						<span>
							<b>Approved, not published yet.</b>{" "}
							{issue.review?.reconciliationError
								? `Last attempt failed: ${issue.review.reconciliationError}. Reload or run reconciliation to retry.`
								: "Version history is saved but the scholarship hasn't gone live."}
						</span>
					</div>
				)}
				{!approval?.approvalEligible && (
					<div
						className="rv-note rv-note--bad"
						style={{ marginTop: 10, marginBottom: 0 }}
						role="alert"
					>
						<ShieldAlert size={16} />
						<span>
							<b>Can't approve.</b>{" "}
							{approval?.reason ||
								"The source extraction failed and needs a parser fix first."}
						</span>
					</div>
				)}

				<details className="rv-tech">
					<summary>
						<ChevronRight size={14} /> Technical details
					</summary>
					<dl className="rv-tech-grid">
						<dt>Code</dt>
						<dd>
							<code className="rv-mono">{issue.code}</code>
						</dd>
						{issue.blockingPath && (
							<>
								<dt>Blocks</dt>
								<dd>
									{BLOCKING_PATH_LABELS[issue.blockingPath] ||
										issue.blockingPath}
								</dd>
							</>
						)}
						<dt>Seen</dt>
						<dd>
							{issue.occurrences || 1}x, last{" "}
							{formatTimestamp(issue.lastSeenAt)}
						</dd>
						{crawlRun && (
							<>
								<dt>Crawl run</dt>
								<dd>
									<code className="rv-mono">{crawlRun.runId}</code> (
									{crawlRun.status}), started{" "}
									{formatTimestamp(crawlRun.startedAt)}
									{crawlRun.failures?.length > 0 && (
										<div className="rv-fail">
											{crawlRun.failures
												.map((f) => `${f.code || "ERR"}: ${f.message}`)
												.join(" | ")}
										</div>
									)}
								</dd>
							</>
						)}
					</dl>
				</details>
			</div>

			<div className="rv-tabs" role="tablist" aria-label="Issue sections">
				{tabs.map((t) => (
					<button
						key={t.id}
						type="button"
						role="tab"
						aria-selected={tab === t.id}
						className={`rv-tab ${tab === t.id ? "is-on" : ""}`}
						onClick={() => setTab(t.id)}
					>
						{t.label}
						<span className={`rv-tab-n ${t.bad ? "is-bad" : ""}`}>{t.n}</span>
					</button>
				))}
			</div>

			<div className="rv-p-body" role="tabpanel">
				{tab === "changes" && (
					<>
						<section className="rv-sec">
							{summary.total > 0 ? (
								<>
									<div className="rv-sum">
										{summary.added > 0 && (
											<span className="rv-pill rv-pill--published">
												{summary.added} added
											</span>
										)}
										{summary.removed > 0 && (
											<span className="rv-pill rv-pill--rejected">
												{summary.removed} removed
											</span>
										)}
										{summary.modified > 0 && (
											<span className="rv-pill rv-pill--warning">
												{summary.modified} changed
											</span>
										)}
									</div>
									<div className="rv-diff">
										{detailed.policyRows.map((row) => (
											<DiffRow key={row.key} row={row} />
										))}
									</div>
								</>
							) : detailed.identical ? (
								<p className="rv-muted">
									The stored and extracted records are identical.
								</p>
							) : detailed.metadataOnly ? (
								<p className="rv-muted">
									Only system fields changed (timestamps, hashes). Nothing
									students would see.
								</p>
							) : (
								<p className="rv-muted">
									{issue.issueScope === "page"
										? "Extraction failed for the whole source, so there is no field comparison."
										: "No comparison data was attached. Check the Evidence tab before deciding."}
								</p>
							)}

							{detailed.metadataRows.length > 0 && (
								<details className="rv-raw">
									<summary>
										System fields ({detailed.metadataRows.length})
									</summary>
									<ul className="rv-meta-list">
										{detailed.metadataRows.map((r) => (
											<li key={r.key}>
												<span className="rv-mono rv-muted">{r.field}</span>
												<span>
													{r.oldDisplay} → {r.newDisplay}
												</span>
											</li>
										))}
									</ul>
								</details>
							)}

							{detailed.hasRecords && (
								<details
									className="rv-raw"
									onToggle={(e) => setRawOpen(e.currentTarget.open)}
								>
									<summary>Raw JSON diff</summary>
									{rawOpen && (
										<JsonDiff
											baseline={comparison?.baseline}
											proposed={comparison?.proposed}
										/>
									)}
								</details>
							)}
						</section>

						{showEditor && canAct && approval?.approvalEligible && (
							<section className="rv-sec">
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
							</section>
						)}
					</>
				)}

				{tab === "evidence" && (
					<>
						{officialLinks.length > 0 && (
							<section className="rv-sec">
								<div className="rv-links">
									{officialLinks.map(([label, rawUrl]) => (
										<a
											key={label}
											href={safeExternalUrl(rawUrl)}
											target="_blank"
											rel="noopener noreferrer"
											className="rv-btn rv-btn--soft rv-btn--sm"
										>
											{label} <ArrowUpRight size={13} />
										</a>
									))}
								</div>
							</section>
						)}

						<section className="rv-sec">
							<h3 className="rv-sec-t">Quotes from the source</h3>
							{evidenceChecks?.length > 0 ? (
								evidenceChecks.map((ev, i) => (
									<div
										key={i}
										className={`rv-quote ${ev.verified ? "" : "is-bad"}`}
									>
										<div className="rv-quote-top">
											<span>{ev.field || "Evidence"}</span>
											<span
												className={`rv-pill ${ev.verified ? "rv-pill--approved" : "rv-pill--rejected"}`}
											>
												{ev.verified ? (
													<>
														<ShieldCheck size={12} /> Found in source
													</>
												) : (
													<>
														<AlertTriangle size={12} />{" "}
														{ev.verifyReason || "Not found in source"}
													</>
												)}
											</span>
										</div>
										<blockquote>{ev.quote || "(Empty quote)"}</blockquote>
										<div className="rv-quote-src">
											{ev.origin}
											{ev.page ? `, page ${ev.page}` : ""}
										</div>
									</div>
								))
							) : (
								<p className="rv-muted">No quotes attached.</p>
							)}
						</section>

						{snapshots?.length > 0 && (
							<section className="rv-sec">
								<h3 className="rv-sec-t">
									<FileText size={15} /> Saved source pages ({snapshots.length})
								</h3>
								{snapshots.map((snap) => (
									<details key={snap.id} className="rv-snap">
										<summary>
											<span className="rv-pill">{snap.kind || "doc"}</span>
											<span
												className="rv-muted"
												style={{ wordBreak: "break-all" }}
											>
												{snap.url}
											</span>
											{snap.quality?.requiresManualReview && (
												<span className="rv-pill rv-pill--warning">
													Check manually
												</span>
											)}
										</summary>
										<p className="rv-mono rv-muted" style={{ marginTop: 8 }}>
											Fetched {formatTimestamp(snap.fetchedAt)}. SHA-256{" "}
											{snap.sha256 || "n/a"}
										</p>
										<pre className="rv-snap-pre">
											{snap.textPreview || "(Empty)"}
										</pre>
										{canAct &&
											approval?.approvalEligible &&
											snap.textPreview && (
												<button
													type="button"
													className="rv-btn rv-btn--soft rv-btn--sm"
													style={{ marginTop: 8 }}
													onClick={() => {
														setSnapshotDraft({
															snapshotId: snap.id,
															quote: snap.textPreview.slice(0, 260).trim(),
														});
														setShowEditor(true);
														setTab("changes");
													}}
												>
													Quote in a correction
												</button>
											)}
									</details>
								))}
							</section>
						)}
					</>
				)}

				{tab === "history" && (
					<>
						<section className="rv-sec">
							<div className="rv-two">
								<div>
									<h4 className="rv-sub">Scholarship versions</h4>
									{versions?.length ? (
										<ul className="rv-tl">
											{versions.slice(0, 5).map((v) => (
												<li key={v.id}>
													<div className="rv-tl-top">
														<b>{v.changeType}</b>
														<span className="rv-tl-time">
															{formatTimestamp(v.observedAt)}
														</span>
													</div>
													<div>{v.summary}</div>
												</li>
											))}
										</ul>
									) : (
										<p className="rv-muted">None yet.</p>
									)}
								</div>
								<div>
									<h4 className="rv-sub">Eligibility rule versions</h4>
									{eligibilityVersions?.length ? (
										<ul className="rv-tl">
											{eligibilityVersions.map((ev) => (
												<li key={ev.id}>
													<div className="rv-tl-top">
														<b>{ev.verified ? "Verified" : "Unverified"}</b>
														<span className="rv-tl-time">
															{formatTimestamp(ev.observedAt)}
														</span>
													</div>
													<div className="rv-mono rv-muted">
														{String(ev.contentHash || "").slice(0, 14)}…
													</div>
												</li>
											))}
										</ul>
									) : (
										<p className="rv-muted">None yet.</p>
									)}
								</div>
							</div>
						</section>

						<section className="rv-sec">
							<h3 className="rv-sec-t">Review activity</h3>
							{issue.auditTrail?.length > 0 ? (
								<ul className="rv-tl">
									{[...issue.auditTrail].reverse().map((entry, idx) => (
										<li key={idx}>
											<div className="rv-tl-top">
												<b>{entry.action}</b>
												<span className="rv-tl-time">
													{formatTimestamp(entry.at)}
												</span>
											</div>
											<div>{entry.reason}</div>
											<div className="rv-tl-by">
												{entry.actorName
													? `${entry.actorName}${entry.actorEmail ? ` (${entry.actorEmail})` : ""}`
													: "Automated pipeline"}
												{entry.scholarshipVersionId
													? `, version ${entry.scholarshipVersionId}`
													: ""}
											</div>
										</li>
									))}
								</ul>
							) : (
								<p className="rv-muted">No activity yet.</p>
							)}
						</section>
					</>
				)}
			</div>

			{canAct ? (
				<div className="rv-decide">
					<div className="rv-note-row">
						<textarea
							id="rv-reason"
							aria-label="Decision note"
							className="rv-note-in"
							value={reason}
							onChange={(e) => setReason(e.target.value)}
							placeholder="Add a note (needed to reject or hold)"
						/>
						{approval?.approvalEligible && (
							<button
								type="button"
								className="rv-btn rv-btn--ghost"
								onClick={() => {
									setShowEditor((p) => !p);
									setTab("changes");
								}}
							>
								<Wrench size={14} /> {showEditor ? "Hide edits" : "Edit"}
							</button>
						)}
					</div>

					{actionFeedback && (
						<div
							className={`rv-note ${actionFeedback.type === "error" ? "rv-note--bad" : "rv-note--ok"}`}
							role="status"
						>
							{actionFeedback.type === "error" ? (
								<AlertCircle size={16} />
							) : (
								<CheckCircle2 size={16} />
							)}
							<span>{actionFeedback.message}</span>
						</div>
					)}

					<div className="rv-actions">
						<button
							type="button"
							className="rv-btn rv-btn--primary"
							disabled={
								Boolean(submitting) ||
								!approval?.approvalEligible ||
								(approval?.requiresCorrection && !showEditor)
							}
							onClick={() => runAction("approve")}
						>
							{submitting === "approve" ? (
								<Loader2 size={15} className="rv-spin" />
							) : (
								<CheckCircle2 size={15} />
							)}
							{submitting === "approve"
								? "Publishing…"
								: showEditor && corrections
									? "Publish with edits"
									: "Approve"}
						</button>
						<button
							type="button"
							className="rv-btn rv-btn--soft"
							disabled={Boolean(submitting)}
							onClick={() => runAction("hold")}
						>
							{submitting === "hold" ? (
								<Loader2 size={15} className="rv-spin" />
							) : (
								<PauseCircle size={15} />
							)}
							{submitting === "hold" ? "Saving…" : "Hold"}
						</button>
						<span className="rv-grow" />
						<button
							type="button"
							className="rv-btn rv-btn--danger"
							disabled={Boolean(submitting)}
							onClick={() => runAction("reject")}
						>
							{submitting === "reject" ? (
								<Loader2 size={15} className="rv-spin" />
							) : (
								<XCircle size={15} />
							)}
							{submitting === "reject" ? "Rejecting…" : "Reject"}
						</button>
					</div>
				</div>
			) : (
				<div className="rv-closed">
					This issue is {statusBadge.label.toLowerCase()}. See History for what
					happened.
				</div>
			)}
		</article>
	);
}
