import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../services/api";
import "../navigator/navigator-assistant.css";
import "./settings.css";

const NAMES = { eligibility: "Rule-change alerts", deadline: "Last-date reminders", matches: "New-scholarship alerts", digest: "Monday digest", email_retry: "Failed-email retry" };
const when = (value) => value ? new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Never";
const count = (value) => value ?? "Not available";

/** What needs a person, in plain words. */
function problems({ alerts, email, requests, queue }) {
	return [
		!alerts.active && "Alerts are switched off on the server, so no reminders go out. Remove ENABLE_NOTIFICATION_SCHEDULER, or set it to true, in Render.",
		!email.configured && "Email isn’t set up, so students can’t reset a password and only see alerts inside Udaan.",
		email.configured && email.reachable === false && "The mail server can’t be reached or refused the login. Render’s free plan blocks SMTP, so add a BREVO_API_KEY or move to a paid plan.",
		...alerts.failing.map((job) => `${NAMES[job] ?? job} failed last time: ${alerts.jobs[job]?.lastError}`),
		queue?.failed > 0 && `Queued reminders that failed: ${queue.failed}.`,
		requests.answers.failed > 0 && `Failed requests since the server started: ${requests.answers.failed}.`,
	].filter(Boolean);
}

const Facts = ({ title, rows }) => (
	<section className="nva-card st-group"><h2>{title}</h2>
		<ul className="st-devices">{rows.map(([label, value]) => <li key={label}><span>{label}</span><strong className="text-right break-words">{value}</strong></li>)}</ul>
	</section>
);

export default function AdminStatus() {
	const [status, setStatus] = useState(null);
	const [failed, setFailed] = useState(false);
	const load = useCallback(() => api.get("/admin/status").then(({ data }) => { setStatus(data.data); setFailed(false); }).catch(() => setFailed(true)), []);
	useEffect(() => { load(); }, [load]);
	const found = status ? problems(status) : [];
	return (
		<div className="settings-page nva-kit"><div className="st-wrap nva">
			<header className="st-header"><h1>System status</h1><p>{status ? `Checked ${when(status.checkedAt)}. ` : ""}<Link className="st-textbutton" to="/admin/review">Review queue</Link></p></header>
			<div className="st-stack" style={{ marginTop: 20 }}>
				{failed && <section className="nva-card st-group" role="alert"><p>We couldn’t read the status.</p></section>}
				{!status && !failed && <p role="status">Loading…</p>}
				{status && <>
					<section className="nva-card st-group"><h2>{found.length ? "Needs attention" : "Everything looks fine"}</h2>
						{found.length > 0 && <ul className="list-disc pl-5 space-y-2">{found.map((text) => <li key={text}>{text}</li>)}</ul>}</section>
					<Facts title="Alert jobs" rows={Object.keys(NAMES).map((job) => [NAMES[job], `Last worked: ${when(status.alerts.jobs[job]?.lastSuccessAt)}`])} />
					<Facts title="Email" rows={[["Last sent", when(status.email.lastSentAt)], ["Sent in the last day", count(status.email.sentLastDay)], ["Failed in the last day", count(status.email.failedLastDay)]]} />
					<Facts title="Requests since the server started" rows={[["Started", when(new Date(new Date(status.checkedAt).getTime() - status.server.upSeconds * 1000))], ["Answered", status.requests.answers.ok], ["Refused", status.requests.answers.refused], ["Failed", status.requests.answers.failed], ["Typical time", status.requests.medianMs === null ? "None yet" : `${status.requests.medianMs} ms`], ["Slowest 5%", status.requests.slowestFivePercentMs === null ? "None yet" : `${status.requests.slowestFivePercentMs} ms or more`],
						...status.requests.recentFailures.slice(0, 5).map((item, index) => [`Failure ${index + 1}, ${when(item.at)}`, item.where])]} />
					<Facts title="Stored" rows={[["Accounts", count(status.stored.accounts)], ["Emails not confirmed", count(status.stored.unconfirmed)], ["Signed-in devices", count(status.stored.sessions)], ["Notifications", count(status.stored.notifications)], ["Log entries", count(status.stored.logs)]]} />
				</>}
				<button type="button" className="nva-button is-small st-next" onClick={load}>Check again</button>
			</div>
		</div></div>
	);
}
