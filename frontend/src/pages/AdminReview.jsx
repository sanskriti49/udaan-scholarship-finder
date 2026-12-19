import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { RefreshCw, Play, Inbox, AlertCircle } from "lucide-react";
import {
	getCrawlerStatus,
	getIngestionIssueDetail,
	listIngestionIssues,
	runIngestionPipeline,
} from "../services/adminReviewService.js";
import {
	formatIssueCode,
	formatIssueStatusBadge,
	formatPublicationBadge,
	formatTimestamp,
	ISSUE_STATUS_LABELS,
} from "../utils/adminReviewPresentation.js";
import AdminReviewDetail from "../components/AdminReviewDetail.jsx";
import "./adminReview.css";

const STATUS_TABS = [
	{ id: "open", label: "Open" },
	{ id: "acknowledged", label: "Under review" },
	{ id: "approved", label: "Approved" },
	{ id: "rejected", label: "Rejected" },
	{ id: "resolved", label: "Auto-resolved" },
	{ id: "all", label: "All" },
];

export default function AdminReview() {
	const { issueId } = useParams();
	const navigate = useNavigate();

	const [statusFilter, setStatusFilter] = useState("open");
	const [severityFilter, setSeverityFilter] = useState("");
	const [scopeFilter, setScopeFilter] = useState("");
	const [search, setSearch] = useState("");

	const [queueState, setQueueState] = useState({ key: null, items: [], counts: { open: 0, acknowledged: 0, approved: 0, rejected: 0, resolved: 0, total: 0 }, catalog: null, error: null });
	const [detailState, setDetailState] = useState({ id: null, data: null, error: null });
	const [reloadNonce, setReloadNonce] = useState(0);
	const [crawling, setCrawling] = useState(false);
	const [crawlNotice, setCrawlNotice] = useState(null);

	const queryKey = `${statusFilter}|${severityFilter}|${scopeFilter}|${search.trim()}|${reloadNonce}`;
	const loadingList = queueState.key !== queryKey;
	const queue = queueState.items;
	const counts = queueState.counts;
	const catalog = queueState.catalog;
	const listError = queueState.key === queryKey ? queueState.error : null;

	const detailKey = issueId ? `${issueId}|${reloadNonce}` : null;
	const loadingDetail = Boolean(detailKey) && detailState.id !== detailKey;
	const selectedDetail = detailKey && detailState.id === detailKey ? detailState.data : null;
	const detailError = detailKey && detailState.id === detailKey ? detailState.error : null;

	const loadQueue = useCallback(async (targetKey, { signal } = {}) => {
		try {
			const [issuesRes, statusRes] = await Promise.all([
				listIngestionIssues({
					status: statusFilter,
					...(severityFilter ? { severity: severityFilter } : {}),
					...(scopeFilter ? { scope: scopeFilter } : {}),
					...(search.trim() ? { search: search.trim() } : {}),
				}, { signal }),
				getCrawlerStatus({ signal }).catch(() => null),
			]);
			if (signal?.aborted) return;
			setQueueState((prev) => ({
				key: targetKey,
				items: issuesRes?.data || [],
				counts: issuesRes?.counts || prev.counts,
				catalog: statusRes?.catalog ?? prev.catalog,
				error: null,
			}));
		} catch (err) {
			if (!signal?.aborted) {
				setQueueState((prev) => ({
					...prev,
					key: targetKey,
					error: err.response?.data?.message || err.message || "Failed to load ingestion issues.",
				}));
			}
		}
	}, [statusFilter, severityFilter, scopeFilter, search]);

	const loadDetail = useCallback(async (id, targetDetailKey, { signal } = {}) => {
		if (!id) return;
		try {
			const res = await getIngestionIssueDetail(id, { signal });
			if (!signal?.aborted) {
				setDetailState({ id: targetDetailKey, data: res?.data || null, error: null });
			}
		} catch (err) {
			if (!signal?.aborted) {
				setDetailState({
					id: targetDetailKey,
					data: null,
					error: err.response?.data?.message || err.message || "Failed to load issue details.",
				});
			}
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		loadQueue(queryKey, { signal: controller.signal });
		return () => controller.abort();
	}, [loadQueue, queryKey]);

	useEffect(() => {
		if (!issueId || !detailKey) return undefined;
		const controller = new AbortController();
		loadDetail(issueId, detailKey, { signal: controller.signal });
		return () => controller.abort();
	}, [issueId, detailKey, loadDetail]);

	async function handleRunPipeline() {
		setCrawling(true);
		setCrawlNotice(null);
		try {
			const res = await runIngestionPipeline();
			const totalDiscovered = (res?.reports || []).reduce((acc, r) => acc + (r.counts?.discovered || 0), 0);
			setCrawlNotice({ type: "ok", text: `Ingestion finished across ${res?.reports?.length || 0} sources (${totalDiscovered} records inspected).` });
			setReloadNonce((n) => n + 1);
		} catch (err) {
			setCrawlNotice({ type: "error", text: err.response?.data?.message || err.message || "Crawler run failed." });
		} finally {
			setCrawling(false);
		}
	}

	async function handleRefreshAfterDecision() {
		setReloadNonce((n) => n + 1);
	}

	return (
		<main className="ar-page">
			<div className="ar-shell">
				<header className="ar-header">
					<div>
						<span className="ar-eyebrow">Admin Pipeline Operations</span>
						<h1 className="ar-title">Ingestion Review Workbench</h1>
						<p className="ar-subtitle">
							Inspect flagged scholarship extractions, compare changes against official SourceSnapshots, and validate or reject updates before publishing.
						</p>
					</div>
					<div className="ar-header-actions">
						<button type="button" className="ar-btn ar-btn--secondary" onClick={() => setReloadNonce((n) => n + 1)}>
							<RefreshCw size={15} /> Refresh queue
						</button>
						<button type="button" className="ar-btn ar-btn--primary" disabled={crawling} onClick={handleRunPipeline}>
							<Play size={15} /> {crawling ? "Running pipeline…" : "Run pipeline"}
						</button>
					</div>
				</header>

				{crawlNotice && (
					<div className={`ar-banner ${crawlNotice.type === "error" ? "ar-banner--danger" : "ar-banner--ok"}`} role="status">
						{crawlNotice.text}
					</div>
				)}

				<div className="ar-stats-strip">
					<div className="ar-stat-box">
						<span className="ar-stat-label">Open Issues</span>
						<span className="ar-stat-value">{counts.open ?? 0}</span>
					</div>
					<div className="ar-stat-box">
						<span className="ar-stat-label">Under Review</span>
						<span className="ar-stat-value">{counts.acknowledged ?? 0}</span>
					</div>
					<div className="ar-stat-box">
						<span className="ar-stat-label">Published Schemes</span>
						<span className="ar-stat-value">{catalog?.byPublication?.published ?? "—"}</span>
					</div>
					<div className="ar-stat-box">
						<span className="ar-stat-label">Needs-Review Schemes</span>
						<span className="ar-stat-value">{catalog?.byPublication?.needs_review ?? "—"}</span>
					</div>
				</div>

				<div className="ar-toolbar">
					<div className="ar-tabs" role="tablist" aria-label="Filter by issue status">
						{STATUS_TABS.map((tab) => (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={statusFilter === tab.id}
								className={`ar-tab ${statusFilter === tab.id ? "is-active" : ""}`}
								onClick={() => setStatusFilter(tab.id)}
							>
								{tab.label}
								<span className="ar-tab-count">{tab.id === "all" ? (counts.total ?? 0) : (counts[tab.id] ?? 0)}</span>
							</button>
						))}
					</div>

					<div className="ar-filters">
						<select
							aria-label="Filter severity"
							className="ar-select"
							value={severityFilter}
							onChange={(e) => setSeverityFilter(e.target.value)}
						>
							<option value="">All severities</option>
							<option value="blocking">Blocking</option>
							<option value="warning">Warning</option>
							<option value="info">Info</option>
						</select>
						<select
							aria-label="Filter scope"
							className="ar-select"
							value={scopeFilter}
							onChange={(e) => setScopeFilter(e.target.value)}
						>
							<option value="">All scopes</option>
							<option value="scholarship">Scholarship issues</option>
							<option value="page">Source / page failures</option>
						</select>
						<input
							type="search"
							aria-label="Search queue"
							className="ar-input"
							placeholder="Filter scheme, code, source…"
							value={search}
							onChange={(e) => setSearch(e.target.value)}
						/>
					</div>
				</div>

				{listError && (
					<div className="ar-banner ar-banner--danger" role="alert">
						<strong className="inline-flex items-center gap-1.5"><AlertCircle size={15} /> {listError}</strong>
					</div>
				)}

				{counts.publicationPending > 0 && (
					<div className="ar-banner ar-banner--warn" role="status">
						<strong>{counts.publicationPending} approved update{counts.publicationPending === 1 ? " is" : "s are"} pending publication</strong>{" "}
						and awaiting reconciliation recovery before becoming publicly visible.
					</div>
				)}

				<div className="ar-workspace">
					<section className="ar-queue-list" aria-label="Ingestion issue queue">
						{loadingList ? (
							<div className="ar-empty">Loading review queue…</div>
						) : queue.length === 0 ? (
							<div className="ar-empty">
								<Inbox size={26} className="mx-auto mb-2 opacity-60" />
								<strong>No {ISSUE_STATUS_LABELS[statusFilter]?.toLowerCase() || ""} issues</strong>
								<p className="text-xs mt-1">Adjust filters or switch status tabs above.</p>
							</div>
						) : (
							queue.map((item) => {
								const pub = formatPublicationBadge(item.issueScope, item.publicationState);
								const statusBadge = formatIssueStatusBadge(item);
								const selected = issueId === item.id;
								return (
									<button
										key={item.id}
										type="button"
										className={`ar-issue-card ${selected ? "is-selected" : ""}`}
										onClick={() => navigate(`/admin/review/${encodeURIComponent(item.id)}`)}
									>
										<div className="ar-issue-top">
											<div className="flex flex-wrap gap-1.5">
												<span className={`ar-pill ar-pill--${item.severity}`}>{item.severity}</span>
												<span className="ar-pill ar-pill--neutral">{formatIssueCode(item.code)}</span>
												{item.status === "approved" && item.review?.publicationPending && (
													<span className={`ar-pill ar-pill--${statusBadge.tone}`}>{statusBadge.label}</span>
												)}
											</div>
											<span className={`ar-pill ar-pill--${pub.tone}`}>{pub.label}</span>
										</div>
										<h3 className="ar-issue-title">
											{item.scholarshipTitle || `${item.sourceName} (source extraction)`}
										</h3>
										<p className="ar-issue-msg">{item.message}</p>
										<div className="ar-issue-meta">
											<span>Source: {item.sourceName}</span>
											<span>Detected: {formatTimestamp(item.firstSeenAt || item.lastSeenAt)}</span>
											{item.changedFieldsCount > 0 && <span>{item.changedFieldsCount} field changes</span>}
										</div>
									</button>
								);
							})
						)}
					</section>

					<section aria-live="polite">
						{!issueId ? (
							<div className="ar-empty">
								<strong>Select an issue from the queue</strong>
								<p className="text-xs mt-1">Compare stored vs. extracted values, verify snapshot quotations, and decide safely.</p>
							</div>
						) : loadingDetail ? (
							<div className="ar-detail-panel">Loading issue comparison &amp; snapshot proofs…</div>
						) : detailError ? (
							<div className="ar-detail-panel">
								<div className="ar-banner ar-banner--danger mb-0" role="alert">{detailError}</div>
							</div>
						) : selectedDetail ? (
							<AdminReviewDetail
								key={selectedDetail.issue.id}
								detail={selectedDetail}
								onActionCompleted={handleRefreshAfterDecision}
							/>
						) : null}
					</section>
				</div>
			</div>
		</main>
	);
}
