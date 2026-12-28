import { escape, STYLE } from "./emailStyle.js";

const { ink, muted, line, paper, sage, serif, sans } = STYLE;
const safeUrl = value => {
	try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? escape(url.href) : null; }
	catch { return null; }
};
const text = `font-family:${sans};font-size:15px;line-height:1.55;color:${ink};`;
const source = (evidence, label) => {
	const url = safeUrl(evidence?.url);
	return url && evidence?.quote ? `<div style="margin-top:14px;padding-left:12px;border-left:3px solid ${line};"><a href="${url}" style="${text}font-weight:700;">${label}</a><blockquote style="margin:4px 0 0;${text}color:${muted};">${escape(evidence.quote)}</blockquote></div>` : "";
};
const row = (name, value, strong) => `<tr><td valign="top" width="96" style="width:96px;padding:5px 10px 5px 0;${text}color:${muted};">${name}</td><td valign="top" style="padding:5px 0;${text}${strong ? "font-weight:700;" : ""}">${escape(value)}</td></tr>`;
const list = (heading, checks) => checks?.length ? `<h3 style="margin:22px 0 6px;font-family:${sans};font-size:16px;color:${ink};">${heading}</h3><ul style="margin:0;padding-left:20px;">${checks.map(check => `<li style="${text}">${escape(check.requirement || check.description)}</li>`).join("")}</ul>` : "";
const OUTCOME = { passed: "You now fit this rule", failed: "You no longer fit this rule", unknown: "We need more from you" };

export function eligibilityEmailContent(data) {
	const impact = data.data || {};
	return `<h2 style="margin:0 0 8px;font-family:${serif};font-size:21px;line-height:1.3;font-weight:400;color:${ink};">${escape(data.title)}</h2><p style="margin:0 0 18px;${text}font-size:16px;">${escape(data.message)}</p>${(impact.changes || []).map(change =>
		`<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:0 0 14px;border-collapse:separate;"><tr><td bgcolor="${paper}" style="background-color:${paper};border:1px solid #9db39f;border-bottom:4px solid #c3d1bf;border-radius:8px;padding:16px 20px;"><div style="margin-bottom:8px;"><span style="display:inline-block;padding:4px 11px;border-radius:20px;background-color:${sage};${text}font-size:13px;font-weight:700;">${OUTCOME[change.currentStatus] || "This rule changed"}</span></div><table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">${row("Before", change.oldRequirement)}${row("Now", change.newRequirement, true)}${row("Your answer", change.profileValue)}</table>${source(change.oldEvidence, "Earlier wording")}${source(change.newEvidence, "New wording")}</td></tr></table>`).join("")}${list("We still can’t tell", impact.remainingUnknown)}${list("Still doesn’t fit", impact.remainingFailed)}<p style="margin:20px 0 18px;${text}font-size:14px;color:${muted};">${escape(impact.caveat)}</p>`;
}

export function eligibilityEmailText(data) {
	const impact = data.data || {}, names = (heading, checks) => checks?.length ? ["", heading, ...checks.map(check => `- ${check.requirement || check.description}`)] : [];
	return [data.title, data.message, ...(impact.changes || []).flatMap(change => ["", `Before: ${change.oldRequirement}`, `Now: ${change.newRequirement}`, `Your answer: ${change.profileValue}`]),
		...names("We still can’t tell:", impact.remainingUnknown), ...names("Still doesn’t fit:", impact.remainingFailed), "", impact.caveat].filter(line => line != null);
}
