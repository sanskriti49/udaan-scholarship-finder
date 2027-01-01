import { Bell, BellRing, CalendarClock, LoaderCircle, Mail, MapPin, RefreshCw, Send, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import "./alerts.css";

function Switch({ label, checked, onChange }) {
	return <button type="button" role="switch" aria-label={label} aria-checked={Boolean(checked)} onClick={() => onChange(!checked)} className="ap-switch"><span /></button>;
}

function Row({ icon: Icon, title, description, label = title, checked, onChange, children }) {
	return (
		<li className="ap-row">
			<Icon size={20} aria-hidden="true" />
			<div><h3>{title}</h3><p>{description}</p>{children && <div className="ap-extra">{children}</div>}</div>
			<Switch label={label} checked={checked} onChange={onChange} />
		</li>
	);
}

export default function AlertPreferences({ value, onChange, savedValue, loading, saving, testing, onSave, onTest, error, onRetry, email, state }) {
	const dirty = savedValue && JSON.stringify(value) !== JSON.stringify(savedValue);
	const update = (key, next) => onChange({ ...value, [key]: next });
	const channel = (key, next) => onChange({ ...value, channels: { ...value.channels, [key]: next } });
	if (loading) return <p className="nva-card st-wait" role="status"><LoaderCircle size={18} className="nva-spin" aria-hidden="true" /> Loading your alert settings…</p>;
	if (error) return (
		<section className="nva-card st-wait" role="alert">
			<p>We couldn’t load your alert settings.</p>
			<button type="button" className="nva-button is-small" onClick={onRetry}>Try again</button>
		</section>
	);
	return (
		<div className="st-stack alert-preferences">
			<fieldset disabled={saving || testing} className="st-stack">
				<legend className="nvd-sr ap-sr">Alert settings</legend>
				<section className="nva-card">
					<h2>What to tell you about</h2>
					<ul className="ap-list">
						<Row icon={BellRing} title="Saved scholarships opening" description="When you can apply for one you saved while it was closed." checked={value.openingAlerts} onChange={(next) => update("openingAlerts", next)} />
						<Row icon={CalendarClock} title="Deadlines coming up" description="For scholarships you’ve saved or that fit your details." checked={value.deadlineAlerts} onChange={(next) => update("deadlineAlerts", next)}>
							{value.deadlineAlerts && <>
								<label className="nva-check"><input type="checkbox" checked={value.deadline7Days} onChange={(event) => update("deadline7Days", event.target.checked)} /> 7 days before</label>
								<label className="nva-check"><input type="checkbox" checked={value.deadline48Hours} onChange={(event) => update("deadline48Hours", event.target.checked)} /> 48 hours before</label>
							</>}
						</Row>
						<Row icon={Sparkles} title="Scholarships that could fit" description="New or updated schemes that match your details." checked={value.instantMatch} onChange={(next) => update("instantMatch", next)}>
							{value.instantMatch && <div className="ap-range">
								<label htmlFor="alert-match-threshold">Only tell me about matches of <strong>{value.minMatchScore}%</strong> or more</label>
								<input id="alert-match-threshold" type="range" min="50" max="95" step="5" value={value.minMatchScore} onChange={(event) => update("minMatchScore", Number(event.target.value))} />
								<div aria-hidden="true"><span>More alerts</span><span>Closer matches</span></div>
							</div>}
						</Row>
						<Row icon={MapPin} title="New schemes in your state" description={state ? `State schemes for ${state}.` : <>We don’t know your home state yet. <Link to="/settings?tab=profile">Add it</Link></>} checked={value.newGrantsInState} onChange={(next) => update("newGrantsInState", next)} />
						<Row icon={RefreshCw} title="Eligibility changes that affect me" description="When the rules of a scholarship you’ve saved change in a way that matters for you. We show you the old rule and the new one." checked={value.eligibilityChanges} onChange={(next) => update("eligibilityChanges", next)} />
						<Row icon={Mail} title="Weekly round-up" description="One message every Monday with scholarships that match you." checked={value.weeklyDigest} onChange={(next) => update("weeklyDigest", next)}>
							{value.weeklyDigest && <div className="ap-zone">
								<label htmlFor="alert-timezone">Time zone</label>
								<select id="alert-timezone" value={value.timezone} onChange={(event) => update("timezone", event.target.value)}>
									<option value="Asia/Kolkata">India</option><option value="Asia/Dubai">Dubai</option><option value="Europe/London">London</option><option value="America/New_York">New York</option><option value="UTC">UTC</option>
								</select>
							</div>}
						</Row>
					</ul>
				</section>
				<section className="nva-card">
					<h2>Where to send it</h2>
					<ul className="ap-list">
						<Row icon={Bell} title="In Udaan" label="In-app alerts" description="Under the bell at the top of the page." checked={value.channels?.inApp} onChange={(next) => channel("inApp", next)} />
						<Row icon={Mail} title="By email" label="Email alerts" description={email || "Your account email"} checked={value.channels?.email} onChange={(next) => channel("email", next)} />
					</ul>
					{!value.channels?.inApp && !value.channels?.email && <p className="nva-note is-warning">Both are off, so you won’t get any alerts. Turn one on to hear from us.</p>}
				</section>
			</fieldset>
			<div className={`nva-card st-save${dirty ? " is-dirty" : ""}`}>
				<p role="status">{dirty ? <strong>You have unsaved changes.</strong> : <span>Your choices are saved.</span>}</p>
				<div className="nva-editor-actions">
					<button type="button" className="nva-button is-small is-plain" onClick={onTest} disabled={testing || saving || Boolean(dirty)}><Send size={15} aria-hidden="true" /> {testing ? "Sending…" : "Send a test alert"}</button>
					<button type="button" className="nva-button is-small" onClick={onSave} disabled={saving || testing || !dirty}>{saving ? "Saving…" : "Save alert settings"}</button>
				</div>
			</div>
		</div>
	);
}
