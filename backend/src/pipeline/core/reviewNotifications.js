import crypto from "crypto";

export const ACTIONABLE_SEVERITIES = new Set(["blocking", "warning"]);

const IGNORED_FINGERPRINT_KEYS = new Set([
	"seenAt",
	"firstSeenAt",
	"lastSeenAt",
	"updatedAt",
	"createdAt",
	"statusComputedAt",
	"lastVerifiedAt",
	"lastSuccessfulCrawlAt",
	"lastChangedAt",
	"runId",
	"occurrences",
	"stale",
	"missingRunCount",
	"missingSince",
	"reviewClaim",
	"reviewFence",
	"reviewVersion",
	"reviewLock",
	"auditTrail",
]);

function normalizeForFingerprint(value) {
	if (value === undefined || value === null) return null;
	if (value instanceof Date) return value.toISOString();
	if (Array.isArray(value)) return value.map(normalizeForFingerprint);
	if (typeof value === "object") {
		const out = {};
		for (const key of Object.keys(value).sort()) {
			if (IGNORED_FINGERPRINT_KEYS.has(key)) continue;
			const v = value[key];
			if (v !== undefined) out[key] = normalizeForFingerprint(v);
		}
		return out;
	}
	return value;
}

/**
 * Computes a deterministic material fingerprint for an ingestion issue so
 * unchanged repeat crawls, timestamps, occurrence bumps, or reordered JSON
 * keys do not trigger duplicate admin emails.
 */
export function computeIssueNotificationFingerprint(issue = {}) {
	const proposal = issue.proposal || null;
	const semantic = {
		sourceId: issue.sourceId || null,
		schemeKey: issue.schemeKey || null,
		code: issue.code || null,
		severity: issue.severity || null,
		blockingPath: issue.blockingPath || null,
		proposalHash: proposal?.proposalHash ?? null,
		deltas: Array.isArray(proposal?.deltas)
			? proposal.deltas
				.map((d) => normalizeForFingerprint({
					field: d.field,
					oldValue: d.oldValue,
					newValue: d.newValue,
					academicYear: d.academicYear ?? null,
					applicationType: d.applicationType ?? null,
				}))
				.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
			: null,
		proposed: !proposal?.proposalHash && proposal?.proposed
			? normalizeForFingerprint(proposal.proposed)
			: null,
	};
	return crypto.createHash("sha256").update(JSON.stringify(normalizeForFingerprint(semantic))).digest("hex");
}

export function escapeHtml(value) {
	return String(value ?? "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

const EVENT_LABELS = {
	created: "New",
	reopened: "Reopened",
	proposal_changed: "Updated proposal",
};

function sanitizeBaseUrl(raw) {
	const base = String(raw || "http://localhost:5173").trim().replace(/\/+$/, "");
	return /^https?:\/\//i.test(base) ? base : "http://localhost:5173";
}

function shortText(value, max = 180) {
	const s = String(value || "").replace(/\s+/g, " ").trim();
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/**
 * Renders a compact, mobile-friendly, HTML-escaped email digest for admins.
 * Contains no student PII and no full scraped documents.
 */
export function renderAdminDigestEmail({ digest, frontendUrl = process.env.FRONTEND_URL } = {}) {
	const base = sanitizeBaseUrl(frontendUrl);
	const events = Array.isArray(digest?.events) ? digest.events : [];
	const blockingCount = events.filter((e) => e.severity === "blocking").length;
	const warningCount = events.filter((e) => e.severity === "warning").length;
	const sources = [...new Set(events.map((e) => e.sourceName || e.sourceId).filter(Boolean))];
	const dashboardUrl = `${base}/admin/review`;

	const parts = [];
	if (blockingCount > 0) parts.push(`${blockingCount} blocking`);
	if (warningCount > 0) parts.push(`${warningCount} warning${warningCount === 1 ? "" : "s"}`);
	const subject = `[Udaan Admin] Review needed: ${parts.join(", ") || `${events.length} issue(s)`}`;

	const rowsHtml = events.slice(0, 25).map((ev) => {
		const isBlocking = ev.severity === "blocking";
		const sevBg = isBlocking ? "#fee2e2" : "#fef3c7";
		const sevColor = isBlocking ? "#991b1b" : "#92400e";
		const title = ev.scholarshipTitle || ev.schemeKey || ev.sourceName || ev.code;
		const eventLabel = EVENT_LABELS[ev.eventType] || "Review";
		const link = ev.issueId ? `${base}/admin/review/${encodeURIComponent(String(ev.issueId))}` : dashboardUrl;
		const meta = [ev.sourceName || ev.sourceId, ev.code, eventLabel].filter(Boolean).join(" · ");
		return `
			<tr>
				<td style="padding:12px 14px;border-bottom:1px solid #e2e8f0;vertical-align:top;">
					<div style="margin-bottom:4px;">
						<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:${sevBg};color:${sevColor};text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(ev.severity)}</span>
						<span style="font-size:12px;color:#4b695c;margin-left:6px;">${escapeHtml(meta)}</span>
					</div>
					<div style="font-size:14px;font-weight:700;color:#022c22;margin-bottom:3px;">${escapeHtml(shortText(title, 120))}</div>
					${ev.message ? `<div style="font-size:13px;color:#355246;line-height:1.4;margin-bottom:6px;">${escapeHtml(shortText(ev.message, 200))}</div>` : ""}
					<a href="${escapeHtml(link)}" style="font-size:12px;font-weight:700;color:#065f46;text-decoration:none;">Inspect issue &rarr;</a>
				</td>
			</tr>
		`;
	}).join("");

	const moreNote = events.length > 25
		? `<p style="font-size:12px;color:#4b695c;margin:12px 0 0;">Showing 25 of ${events.length} items. Open the review dashboard to see all pending issues.</p>`
		: "";

	const html = `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width,initial-scale=1">
	<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#fbfaf7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#022c22;">
	<div style="max-width:600px;margin:24px auto;background:#ffffff;border:1px solid #cbd9d0;border-radius:10px;overflow:hidden;">
		<div style="padding:18px 20px;background:#022c22;color:#fffef9;">
			<div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#a7f3d0;margin-bottom:4px;">Udaan Ingestion Review</div>
			<h1 style="margin:0;font-size:18px;font-weight:700;">Scholarship updates require manual review</h1>
		</div>
		<div style="padding:18px 20px;">
			<p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#355246;">
				A recent ingestion batch detected <strong>${blockingCount}</strong> blocking issue${blockingCount === 1 ? "" : "s"} and <strong>${warningCount}</strong> warning${warningCount === 1 ? "" : "s"}${sources.length ? ` across <strong>${escapeHtml(sources.join(", "))}</strong>` : ""}.
				No conflicting or unverified data has been automatically published.
			</p>
			<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid #e2e8f0;border-radius:8px;border-collapse:separate;overflow:hidden;margin-bottom:16px;">
				${rowsHtml}
			</table>
			${moreNote}
			<div style="margin-top:16px;">
				<a href="${escapeHtml(dashboardUrl)}" style="display:inline-block;padding:10px 16px;background:#065f46;color:#fffef9;border-radius:6px;font-size:14px;font-weight:700;text-decoration:none;">Open Admin Review Dashboard</a>
			</div>
			<p style="margin:18px 0 0;font-size:11px;color:#6b7280;line-height:1.4;">
				Batch ID: ${escapeHtml(digest?.batchId || "n/a")}. This is an automated alert for Udaan administrators. All changes require explicit review and approval in the Admin Review Workbench.
			</p>
		</div>
	</div>
</body>
</html>`;

	const textLines = [
		subject,
		"",
		`Blocking issues: ${blockingCount}`,
		`Warnings: ${warningCount}`,
		...(sources.length ? [`Sources: ${sources.join(", ")}`] : []),
		"",
		...events.slice(0, 25).map((ev) => {
			const title = ev.scholarshipTitle || ev.schemeKey || ev.sourceName || ev.code;
			const link = ev.issueId ? `${base}/admin/review/${encodeURIComponent(String(ev.issueId))}` : dashboardUrl;
			return `- [${ev.severity.toUpperCase()} / ${EVENT_LABELS[ev.eventType] || "Review"}] ${title} (${ev.sourceName || ev.sourceId || "source"}): ${shortText(ev.message, 160)}\n  ${link}`;
		}),
		"",
		`Dashboard: ${dashboardUrl}`,
	];

	return { subject, html, text: textLines.join("\n") };
}
