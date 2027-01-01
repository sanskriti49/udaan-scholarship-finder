import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "../hooks/useAuth";
import ConnectGoogle from "./ConnectGoogle";
import { useResendConfirmation } from "../hooks/useResendConfirmation";
import { changePassword, endOtherSessions, endSession, getSessions } from "../services/authService";

const when = (value) => new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function PasswordForm({ onDone }) {
	const { adopt } = useAuth();
	const [form, setForm] = useState({ current: "", next: "" });
	const [saving, setSaving] = useState(false);
	const [problem, setProblem] = useState(null);
	const submit = async (event) => {
		event.preventDefault();
		setSaving(true);
		setProblem(null);
		try {
			adopt(await changePassword(form.current, form.next));
			toast.success("Your password is changed. Every other device was signed out.");
			onDone();
		} catch (error) {
			const answer = error.response?.data;
			setProblem({ field: answer?.error?.field, text: answer?.message || "We couldn’t change your password. Please try again." });
			setSaving(false);
		}
	};
	const field = (name, label, extra) => (
		<label className="st-field">{label}
			<input type="password" required value={form[name]} onChange={(event) => setForm({ ...form, [name]: event.target.value })} aria-invalid={problem?.field === (name === "current" ? "currentPassword" : "newPassword") || undefined} {...extra} />
		</label>
	);
	return (
		<form className="st-password" onSubmit={submit}>
			{field("current", "Current password", { autoComplete: "current-password" })}
			{field("next", "New password, at least 8 characters", { autoComplete: "new-password", minLength: 8 })}
			{problem && <p role="alert" className="st-problem">{problem.text}</p>}
			<div className="st-actions">
				<button type="submit" className="nva-button is-small" disabled={saving}>{saving ? "Saving…" : "Save new password"}</button>
				<button type="button" className="nva-button is-small is-plain" onClick={onDone}>Cancel</button>
			</div>
		</form>
	);
}

function Devices({ reloadKey }) {
	const { adopt } = useAuth();
	const [sessions, setSessions] = useState(null);
	const [failed, setFailed] = useState(false);
	const [ending, setEnding] = useState(null);
	const load = useCallback(() => getSessions().then((answer) => { setSessions(Array.isArray(answer?.data) ? answer.data : []); setFailed(false); }).catch(() => setFailed(true)), []);
	useEffect(() => { load(); }, [load, reloadKey]);
	const end = async (id, work, message) => {
		setEnding(id);
		try { adopt(await work()); toast.success(message); await load(); }
		catch { toast.error("We couldn’t do that. Please try again."); }
		finally { setEnding(null); }
	};
	const others = sessions?.filter((session) => !session.current) ?? [];
	return (
		<section className="nva-card st-group" aria-labelledby="devices-title">
			<h2 id="devices-title">Where you’re signed in</h2>
			{failed ? <p>We couldn’t load this list. <button type="button" className="st-textbutton" onClick={load}>Try again</button></p>
				: !sessions ? <p role="status">Loading…</p>
				: sessions.length > 0 && (
					<ul className="st-devices">
						{sessions.map((session) => (
							<li key={session.id}>
								<span><strong>{session.device}</strong>{session.current ? "This device" : `Last used ${when(session.lastSeenAt)}`}</span>
								{!session.current && <button type="button" className="nva-button is-small is-plain" aria-label={`Sign out ${session.device}`} disabled={ending !== null} onClick={() => end(session.id, () => endSession(session.id), "Signed out on that device.")}>Sign out</button>}
							</li>
						))}
					</ul>
				)}
			{sessions && !failed && <>
				<p>{others.length ? "Don’t recognise one? Sign it out, then change your password." : "Used a shared or cyber café computer? You can sign out everywhere else from here."}</p>
				<button type="button" className="nva-button is-small is-plain st-next" disabled={ending !== null} onClick={() => end("others", endOtherSessions, "Signed out everywhere else.")}>Sign out everywhere else</button>
			</>}
		</section>
	);
}

export default function AccountAccess() {
	const { user } = useAuth();
	const { sending, resend } = useResendConfirmation();
	const [editing, setEditing] = useState(false);
	const [changes, setChanges] = useState(0);
	const google = user?.authProvider === "google";
	return (
		<>
			<section className="nva-card st-group">
				<h2>How you sign in</h2>
				<p><strong>{user.email}</strong></p>
				{user.emailVerified === false && (
					<p>This email isn’t confirmed yet, so we can’t send reminders to it.{" "}
						{user.canConfirmEmail && <button type="button" className="st-textbutton" onClick={resend} disabled={sending}>{sending ? "Sending…" : "Send me the link again"}</button>}</p>
				)}
				<p>{google ? "You sign in with Google, so there’s no Udaan password to manage." : user.googleLinked ? "You can sign in with your password or with Google." : "You sign in with your email and password."}</p>
				{!google && (editing ? <PasswordForm onDone={() => { setEditing(false); setChanges((n) => n + 1); }} />
					: <button type="button" className="nva-button is-small is-plain st-next" onClick={() => setEditing(true)}>Change password</button>)}
				{!google && !user.googleLinked && <ConnectGoogle />}
			</section>
			<Devices reloadKey={changes} />
		</>
	);
}
