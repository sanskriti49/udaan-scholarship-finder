import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
	RefreshCw,
	Play,
	Inbox,
	AlertCircle,
	CheckCircle2,
	ArrowLeft,
	Loader2,
	Search,
	MousePointerClick,
} from "lucide-react";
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
	ISSUE_STATUS_LABELS,
} from "../utils/adminReviewPresentation.js";
import AdminReviewDetail from "../components/AdminReviewDetail.jsx";
import "./reviewWorkbench.css";

const STATUS_TABS = [
	{ id: "open", label: "Open" },
	{ id: "acknowledged", label: "Under review" },
	{ id: "approved", label: "Approved" },
	{ id: "rejected", label: "Rejected" },
	{ id: "resolved", label: "Auto-resolved" },
	{ id: "all", label: "All" },
];

function timeAgo(value) {
	if (!value) return "";
	const diff = Date.now() - new Date(value).getTime();
	if (Number.isNaN(diff)) return "";
	const mins = Math.round(diff / 60000);
	if (mins < 1) return "just now";
	if (mins < 60) return `${mins}m ago`;
	const hrs = Math.round(mins / 60);
	if (hrs < 24) return `${hrs}h ago`;
	const days = Math.round(hrs / 24);
	if (days < 30) return `${days}d ago`;
	return new Date(value).toLocaleDateString(undefined, {
		day: "numeric",
		month: "short",
	});
}

const ACRONYMS = new Set([
	"AICTE",
	"UGC",
	"CSIR",
	"NET",
	"JRF",
	"SRF",
	"DST",
	"DBT",
	"NSP",
	"APF",
	"PG",
	"UG",
	"SC",
	"ST",
	"OBC",
	"EWS",
	"PM",
	"BPL",
	"IIT",
	"NIT",
	"IIM",
	"AIIMS",
	"ICMR",
	"ICAR",
	"MHRD",
	"NTA",
	"GATE",
	"MBA",
	"MTech",
	"II",
	"III",
	"IV",
]);
const SMALL = new Set(["OF", "FOR", "THE", "AND", "IN", "TO", "ON", "A", "AN"]);

// Many source titles arrive in ALL CAPS. Show them in Title Case (display only).
function prettyTitle(title) {
	if (!title) return "";
	const letters = title.replace(/[^A-Za-z]/g, "");
	if (!letters || letters !== letters.toUpperCase()) return title;
	return title
		.split(/(\s+)/)
		.map((chunk, i) =>
			chunk
				.split("-")
				.map((w) => {
					if (!/[A-Za-z]/.test(w)) return w;
					const bare = w.replace(/[^A-Za-z]/g, "");
					if (ACRONYMS.has(bare)) return w;
					if (i > 0 && SMALL.has(bare)) return w.toLowerCase();
					return w.charAt(0) + w.slice(1).toLowerCase();
				})
				.join("-"),
		)
		.join("");
}

export default function AdminReview() {
	const { issueId } = useParams();
	const navigate = useNavigate();

	const [statusFilter, setStatusFilter] = useState("open");
	const [severityFilter, setSeverityFilter] = useState("");
	const [scopeFilter, setScopeFilter] = useState("");
	const [search, setSearch] = useState("");

	const [queueState, setQueueState] = useState({
		key: null,
		items: [],
		counts: {
			open: 0,
			acknowledged: 0,
			approved: 0,
			rejected: 0,
			resolved: 0,
			publicationPending: 0,
			total: 0,
		},
		catalog: null,
		error: null,
	});
	const [detailState, setDetailState] = useState({
		id: null,
		data: null,
		error: null,
	});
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
	const selectedDetail =
		detailKey && detailState.id === detailKey ? detailState.data : null;
	const detailError =
		detailKey && detailState.id === detailKey ? detailState.error : null;

	const loadQueue = useCallback(
		async (targetKey, { signal } = {}) => {
			try {
				const [issuesRes, statusRes] = await Promise.all([
					listIngestionIssues(
						{
							status: statusFilter,
							...(severityFilter ? { severity: severityFilter } : {}),
							...(scopeFilter ? { scope: scopeFilter } : {}),
							...(search.trim() ? { search: search.trim() } : {}),
						},
						{ signal },
					),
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
						error:
							err.response?.data?.message ||
							err.message ||
							"Failed to load ingestion issues.",
					}));
				}
			}
		},
		[statusFilter, severityFilter, scopeFilter, search],
	);

	const loadDetail = useCallback(
		async (id, targetDetailKey, { signal } = {}) => {
			if (!id) return;
			try {
				const res = await getIngestionIssueDetail(id, { signal });
				if (!signal?.aborted) {
					setDetailState({
						id: targetDetailKey,
						data: res?.data || null,
						error: null,
					});
				}
			} catch (err) {
				if (!signal?.aborted) {
					setDetailState({
						id: targetDetailKey,
						data: null,
						error:
							err.response?.data?.message ||
							err.message ||
							"Failed to load issue details.",
					});
				}
			}
		},
		[],
	);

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
			const totalDiscovered = (res?.reports || []).reduce(
				(acc, r) => acc + (r.counts?.discovered || 0),
				0,
			);
			setCrawlNotice({
				type: "ok",
				text: `Pipeline finished. ${totalDiscovered} records checked across ${res?.reports?.length || 0} sources.`,
			});
			setReloadNonce((n) => n + 1);
		} catch (err) {
			setCrawlNotice({
				type: "error",
				text:
					err.response?.data?.message || err.message || "Pipeline run failed.",
			});
		} finally {
			setCrawling(false);
		}
	}

	async function handleRefreshAfterDecision() {
		setReloadNonce((n) => n + 1);
	}

	return (
		<main className="rv">
			<div className="rv-wrap">
				<header className="rv-head">
					<div>
						<h1 className="rv-h1">Ingestion review</h1>
						<div className="rv-glance">
							<span className={counts.open > 0 ? "is-hot" : ""}>
								<b>{counts.open ?? 0}</b> open
							</span>
							<span>
								<b>{counts.acknowledged ?? 0}</b> under review
							</span>
							<span>
								<b>{catalog?.byPublication?.published ?? "–"}</b> published
							</span>
							<span>
								<b>{catalog?.byPublication?.needs_review ?? "–"}</b> need review
							</span>
						</div>
					</div>
					<div className="rv-head-actions">
						<button
							type="button"
							className="rv-btn rv-btn--soft"
							onClick={() => setReloadNonce((n) => n + 1)}
						>
							<RefreshCw size={15} /> Refresh
						</button>
						<button
							type="button"
							className="rv-btn rv-btn--primary"
							disabled={crawling}
							onClick={handleRunPipeline}
						>
							{crawling ? (
								<Loader2 size={15} className="rv-spin" />
							) : (
								<Play size={15} />
							)}
							{crawling ? "Running…" : "Run pipeline"}
						</button>
					</div>
				</header>

				{crawlNotice && (
					<div
						className={`rv-note ${crawlNotice.type === "error" ? "rv-note--bad" : "rv-note--ok"}`}
						role="status"
					>
						{crawlNotice.type === "error" ? (
							<AlertCircle size={16} />
						) : (
							<CheckCircle2 size={16} />
						)}
						<span>{crawlNotice.text}</span>
					</div>
				)}
				{counts.publicationPending > 0 && (
					<div className="rv-note rv-note--warn" role="status">
						<AlertCircle size={16} />
						<span>
							<b>{counts.publicationPending}</b> approved update
							{counts.publicationPending === 1 ? " is" : "s are"} waiting to
							publish.
						</span>
					</div>
				)}
				{listError && (
					<div className="rv-note rv-note--bad" role="alert">
						<AlertCircle size={16} />
						<span>{listError}</span>
					</div>
				)}

				<div className="rv-controls">
					<div className="rv-seg" role="tablist" aria-label="Filter by status">
						{STATUS_TABS.map((tab) => (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={statusFilter === tab.id}
								className={`rv-seg-btn ${statusFilter === tab.id ? "is-on" : ""}`}
								onClick={() => setStatusFilter(tab.id)}
							>
								{tab.label}
								<span className="rv-seg-n">
									{tab.id === "all"
										? (counts.total ?? 0)
										: (counts[tab.id] ?? 0)}
								</span>
							</button>
						))}
					</div>
					<div className="rv-filters">
						<select
							aria-label="Severity"
							className="rv-field"
							value={severityFilter}
							onChange={(e) => setSeverityFilter(e.target.value)}
						>
							<option value="">Any severity</option>
							<option value="blocking">Blocking</option>
							<option value="warning">Warning</option>
							<option value="info">Info</option>
						</select>
						<select
							aria-label="Scope"
							className="rv-field"
							value={scopeFilter}
							onChange={(e) => setScopeFilter(e.target.value)}
						>
							<option value="">All types</option>
							<option value="scholarship">Scholarships</option>
							<option value="page">Source failures</option>
						</select>
						<label className="rv-search">
							<Search size={15} />
							<input
								type="search"
								aria-label="Search the queue"
								className="rv-field"
								placeholder="Search"
								value={search}
								onChange={(e) => setSearch(e.target.value)}
							/>
						</label>
					</div>
				</div>

				<div className={`rv-grid ${issueId ? "has-sel" : ""}`}>
					<section className="rv-queue" aria-label="Issue queue">
						<div className="rv-queue-head">
							<b>{loadingList ? "…" : queue.length}</b> issue
							{queue.length === 1 ? "" : "s"}
						</div>
						{loadingList ? (
							<div className="rv-queue-pad">
								<div className="rv-skel" />
								<div className="rv-skel" />
								<div className="rv-skel" />
								<div className="rv-skel" />
							</div>
						) : queue.length === 0 ? (
							<div className="rv-queue-empty">
								<Inbox size={28} />
								<b>All clear</b>
								<span>
									No {ISSUE_STATUS_LABELS[statusFilter]?.toLowerCase() || ""}{" "}
									issues here.
								</span>
							</div>
						) : (
							queue.map((item) => {
								const pub = formatPublicationBadge(
									item.issueScope,
									item.publicationState,
								);
								const selected = issueId === item.id;
								const pendingPub =
									item.status === "approved" && item.review?.publicationPending;
								const statusBadge = pendingPub ? formatIssueStatusBadge(item) : null;
								const showPub =
									pub.label !== "Published" &&
									pub.label !== "Not linked to a scheme";
								return (
									<button
										key={item.id}
										type="button"
										aria-current={selected ? "true" : undefined}
										className={`rv-row ${selected ? "is-on" : ""}`}
										onClick={() =>
											navigate(`/admin/review/${encodeURIComponent(item.id)}`)
										}
									>
										<span className="rv-row-top">
											<span className="rv-row-title">
												{prettyTitle(item.scholarshipTitle || item.sourceName)}
											</span>
											<span className="rv-time">
												{timeAgo(item.lastSeenAt || item.firstSeenAt)}
											</span>
										</span>
										<span className="rv-row-meta">
											<span
												className={`rv-dot rv-dot--${item.severity}`}
												title={item.severity}
											/>
											<span className="rv-type">
												{formatIssueCode(item.code)}
											</span>
											{item.changedFieldsCount > 0 && (
												<span className="rv-pill">
													{item.changedFieldsCount} changes
												</span>
											)}
											{statusBadge && (
												<span className={`rv-pill rv-pill--${statusBadge.tone}`}>
													{statusBadge.label}
												</span>
											)}
											{showPub && (
												<span className={`rv-pill rv-pill--${pub.tone}`}>
													{pub.label}
												</span>
											)}
										</span>
									</button>
								);
							})
						)}
					</section>

					<section aria-live="polite">
						{!issueId ? (
							<div className="rv-empty">
								<MousePointerClick size={28} />
								<b>Pick an issue</b>
								<span>Choose one from the list to review it.</span>
							</div>
						) : (
							<>
								<button
									type="button"
									className="rv-btn rv-btn--ghost rv-btn--sm rv-back"
									onClick={() => navigate("/admin/review")}
								>
									<ArrowLeft size={14} /> Queue
								</button>
								{loadingDetail ? (
									<div className="rv-panel">
										<div className="rv-p-body">
											<div className="rv-skel" style={{ height: 220 }} />
										</div>
									</div>
								) : detailError ? (
									<div className="rv-note rv-note--bad" role="alert">
										<AlertCircle size={16} />
										<span>{detailError}</span>
									</div>
								) : selectedDetail ? (
									<AdminReviewDetail
										key={selectedDetail.issue.id}
										detail={selectedDetail}
										onActionCompleted={handleRefreshAfterDecision}
									/>
								) : null}
							</>
						)}
					</section>
				</div>
			</div>
		</main>
	);
}
