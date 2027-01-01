/**
 * How Udaan's emails look and what they say. Mail apps drop web fonts, SVG and most modern CSS,
 * so the layout is tables with inline styles, and the illustrations are attached PNGs.
 */
import { eligibilityEmailContent, eligibilityEmailText } from "./eligibilityEmail.js";
import { escape, STYLE } from "./emailStyle.js";

const ZONE = "Asia/Kolkata", DAY = 86400000;
const { ink, muted, line, sage, paper, yellow, serif, sans } = STYLE;
const PERIODS = { yearly: "a year", monthly: "a month", "one-time": "one time", total: "in total" };

const valid = value => value != null && Number.isFinite(new Date(value).getTime());
const dateText = (value, long = false) => valid(value) ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: long ? "long" : "short", ...(long ? { year: "numeric" } : {}), timeZone: ZONE }) : null;
const dayNumber = value => Math.round(Date.parse(new Date(value).toLocaleDateString("en-CA", { timeZone: ZONE })) / DAY);
const daysLeft = (deadline, now) => valid(deadline) ? dayNumber(deadline) - dayNumber(now) : null;
const closes = days => days === null || days < 0 ? null : days === 0 ? "Closes today" : days === 1 ? "Closes tomorrow" : `Closes in ${days} days`;

/** The amount as published. Returns null when there is none, so nothing is made up in its place. */
export function amountText(amount, period) {
	if (amount == null || amount === "") return null;
	const value = typeof amount === "number" ? amount : /^[\s₹,.\d]+$/.test(String(amount)) ? Number(String(amount).replace(/[^\d.]/g, "")) : NaN;
	if (!Number.isFinite(value)) return String(amount);
	return value > 0 ? `₹${value.toLocaleString("en-IN")}${PERIODS[period] ? ` ${PERIODS[period]}` : ""}` : null;
}

const paragraph = text => `<p style="margin:0 0 18px;font-family:${sans};font-size:16px;line-height:1.6;color:${ink};">${text}</p>`;
const button = (href, label) => `<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin:6px 0 4px;"><tr><td bgcolor="${yellow}" style="background-color:${yellow};border:2px solid ${ink};border-bottom-width:5px;border-radius:7px;"><a href="${escape(href)}" style="display:inline-block;padding:13px 24px;font-family:${sans};font-size:16px;line-height:1.3;font-weight:700;color:${ink};text-decoration:none;">${escape(label)}&nbsp;&nbsp;&#8594;</a></td></tr></table>`;
const pill = (text, urgent) => `<span style="display:inline-block;padding:4px 11px;border-radius:20px;font-family:${sans};font-size:13px;line-height:1.4;font-weight:700;${urgent ? "background-color:#ffe4e6;color:#9f1239;" : `background-color:${sage};color:${ink};`}">${escape(text)}</span>`;

/** One scholarship, laid out like a card on the website. */
function card({ title, provider, amount, deadline, href }, now) {
	const days = daysLeft(deadline, now), closing = closes(days);
	return `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border-collapse:separate;"><tr><td bgcolor="${paper}" style="background-color:${paper};border:1px solid #9db39f;border-bottom:4px solid #c3d1bf;border-radius:8px;padding:18px 20px;">
${closing ? `<div style="margin:0 0 10px;">${pill(closing, days <= 7)}<span style="font-family:${sans};font-size:14px;color:${muted};">&nbsp;&nbsp;${escape(dateText(deadline))}</span></div>` : ""}
<div style="font-family:${serif};font-size:20px;line-height:1.3;color:${ink};"><a href="${escape(href)}" style="color:${ink};text-decoration:none;">${escape(title)}</a></div>
${provider ? `<div style="margin-top:5px;font-family:${sans};font-size:14px;line-height:1.5;color:${muted};">${escape(provider)}</div>` : ""}
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin-top:14px;border-top:1px dashed ${line};"><tr>
<td style="padding-top:12px;font-family:${sans};font-size:16px;font-weight:700;color:${ink};">${amount ? escape(amount) : `<span style="font-weight:400;font-size:14px;color:${muted};">Amount not published</span>`}</td>
<td align="right" style="padding-top:12px;white-space:nowrap;"><a href="${escape(href)}" style="font-family:${sans};font-size:15px;font-weight:700;color:${ink};text-decoration:none;border-bottom:3px solid ${yellow};">See details</a></td>
</tr></table></td></tr></table>`;
}

function layout({ kicker, heading, image, preheader, body, frontendUrl, logoSrc, account = false }) {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escape(heading)}</title>
<style>
@media only screen and (max-width: 480px) {
	.u-outer { padding: 0 !important; }
	.u-pad { padding-left: 20px !important; padding-right: 20px !important; }
	.u-heading { font-size: 26px !important; }
	.u-art { width: 104px !important; }
	.u-art img { width: 104px !important; height: auto !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${sage};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${sage};">${escape(preheader)}</div>
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" bgcolor="${sage}" style="background-color:${sage};"><tr><td class="u-outer" align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left;">
<tr><td class="u-pad" bgcolor="#fbfaf4" style="background-color:#fbfaf4;padding:18px 32px;border-bottom:2px solid ${yellow};">
<a href="${escape(frontendUrl)}" style="text-decoration:none;"><table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>
<td valign="middle" style="padding-right:10px;"><img src="${escape(logoSrc)}" alt="" width="46" height="38" style="display:block;width:46px;height:38px;border:0;"></td>
<td valign="middle"><div style="font-family:${sans};font-size:23px;line-height:1.05;font-weight:700;letter-spacing:-0.5px;color:#081c10;">udaan</div><div style="margin-top:2px;font-family:${sans};font-size:12px;line-height:1.3;font-weight:600;color:#1f6b50;">Find your way forward</div></td>
</tr></table></a></td></tr>
<tr><td class="u-pad" bgcolor="#f8dc73" style="background-color:#f8dc73;padding:20px 32px 0;">
<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr>
<td valign="middle" style="padding:6px 14px 24px 0;"><div style="font-family:${sans};font-size:14px;line-height:1.4;font-weight:700;color:${ink};">${escape(kicker)}</div><h1 class="u-heading" style="margin:8px 0 0;font-family:${serif};font-size:33px;line-height:1.16;font-weight:400;letter-spacing:-0.6px;color:${ink};">${escape(heading)}</h1></td>
<td class="u-art" width="150" valign="bottom" align="right" style="width:150px;"><img src="cid:udaan-${image}" alt="" width="150" style="display:block;width:150px;height:auto;border:0;"></td>
</tr></table></td></tr>
<tr><td class="u-pad" bgcolor="#ffffff" style="background-color:#ffffff;padding:28px 32px 32px;">
${body}
</td></tr>
<tr><td class="u-pad" style="padding:20px 32px 26px;font-family:${sans};font-size:13px;line-height:1.6;color:${muted};">
${account ? "This email is about your Udaan account, so it comes even if your alerts are off." : `Udaan helps you find scholarships. You apply on the official website, and its rules have the final word.<br><a href="${escape(frontendUrl)}/settings?tab=notifications" style="color:${ink};font-weight:700;text-decoration:underline;">Choose which emails you get</a>`}
</td></tr>
</table></td></tr></table>
</body>
</html>`;
}

/** Returns the subject, both versions of the message, and the names of the pictures it uses. */
export function renderEmail(type, data = {}, { frontendUrl = "http://localhost:5173", logoSrc = `${frontendUrl}/logo.png`, now = new Date() } = {}) {
	const title = data.scholarshipTitle || data.title || "A scholarship", evidence = data.evidence ?? {};
	const at = path => /^\/(?!\/)/.test(path ?? "") ? `${frontendUrl}${path}` : `${frontendUrl}/scholarships`;
	const find = name => `${frontendUrl}/scholarships?search=${encodeURIComponent(name)}`;
	const open = item => item.slug ? `${frontendUrl}/scholarships/${encodeURIComponent(item.slug)}` : find(item.title);
	const byDeadline = items => [...items].sort((a, b) => (valid(a.deadline) ? new Date(a.deadline).getTime() : Infinity) - (valid(b.deadline) ? new Date(b.deadline).getTime() : Infinity));
	const cards = items => items.map(item => card({ title: item.title, provider: item.organization, amount: amountText(item.amount, item.amountPeriod), deadline: item.deadline, href: open(item) }, now)).join("");
	const rows = items => items.map(item => `- ${[item.title, amountText(item.amount, item.amountPeriod), closes(daysLeft(item.deadline, now))].filter(Boolean).join(" | ")}`);
	// Older alerts point at the whole list. When the scheme is known, open the list on it.
	const href = data.scholarshipTitle && (!data.link || data.link === "/scholarships") ? find(title) : at(data.link);
	const amount = amountText(data.amount, data.amountPeriod), days = daysLeft(data.deadline, now), closing = closes(days);
	const one = card({ title, amount, deadline: data.deadline, href }, now);
	const facts = [title, amount, closing && `${closing} (${dateText(data.deadline, true)})`].filter(Boolean);
	const aboutAccount = ({ subject, heading, note, label, after }) => {
		const link = `${frontendUrl}${data.link || "/login"}`, hello = data.name ? `Hi ${String(data.name).trim().split(/\s+/)[0].slice(0, 40)},` : "Hi,";
		return { subject, images: ["reader"],
			html: layout({ kicker: "Your Udaan account", heading, image: "reader", preheader: note, frontendUrl, logoSrc, account: true,
				body: `${paragraph(escape(hello))}${paragraph(escape(note))}${button(link, label)}<div style="height:18px;"></div>${paragraph(escape(after))}` }),
			text: [hello, "", note, "", link, "", after].join("\n") };
	};
	const finish = ({ subject, kicker, heading, image, preheader, body, lines, link = href }) => ({ subject, images: [image],
		html: layout({ kicker, heading, image, preheader, body, frontendUrl, logoSrc }),
		text: [heading, "", ...lines, "", link, "", "You apply on the official website, and its rules have the final word.", `Choose which emails you get: ${frontendUrl}/settings?tab=notifications`].join("\n") });

	switch (type) {
		case "INSTANT_MATCH": case "STATE_GRANT_UPDATE": {
			const several = Array.isArray(data.data?.topScholarships) ? byDeadline(data.data.topScholarships) : [];
			if (several.length > 1) {
				const total = Math.max(several.length, data.data.schemes?.length ?? 0), link = at(data.link), more = total - several.length;
				const note = `We just added these, and your details fit the rules we could read.${more ? ` Here are ${several.length} of them.` : ""}`;
				return finish({ subject: `${total} new scholarships could fit you`, kicker: "New scholarships for you", heading: "Wait… some of these could be yours.", image: "coin", preheader: several.slice(0, 2).map(item => item.title).join(", "), link,
					body: `${paragraph(escape(note))}${cards(several)}${button(link, "See the new ones")}`, lines: [note, "", ...rows(several)] });
			}
			const regional = type === "STATE_GRANT_UPDATE" && evidence.state, matched = (evidence.passedRulesSummary ?? []).filter(Boolean).slice(0, 4);
			const why = regional ? `This one is for students from ${regional}, and your details fit the rules we could read.` : "We just added this one, and your details fit the rules we could read.";
			return finish({ subject: regional ? `New for ${regional} students: ${title}` : `This one could be yours: ${title}`, kicker: regional ? `New for ${regional}` : "A new scholarship for you",
				heading: "Wait… this one could be yours.", image: "coin", preheader: [amount, closing].filter(Boolean).join(". ") || why,
				body: `${paragraph(escape(why))}${one}${matched.length ? `<div style="margin:22px 0 8px;font-family:${sans};font-size:16px;font-weight:700;color:${ink};">What matches you</div><table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">${matched.map(rule => `<tr><td valign="top" style="padding:3px 10px 3px 0;font-family:${sans};font-size:15px;font-weight:700;color:#1f7a55;">&#10003;</td><td style="padding:3px 0;font-family:${sans};font-size:15px;line-height:1.5;color:${ink};">${escape(rule)}</td></tr>`).join("")}</table>` : ""}${button(href, "See the details")}`,
				lines: [why, "", ...facts, ...(matched.length ? ["", "What matches you:", ...matched.map(rule => `- ${rule}`)] : [])] });
		}
		case "DEADLINE_7_DAYS": case "DEADLINE_48_HOURS": {
			const timing = closing ?? "Closing soon", date = dateText(data.deadline, true);
			const note = `${date ? `The last date is ${date}. ` : ""}Official websites can get slow near the end, so try not to leave it for the last evening.`;
			return finish({ subject: `${timing}: ${title}`, kicker: "A quick reminder", heading: days === 0 ? "Today’s the last day." : days === 1 ? "One more day to apply." : days > 1 ? `${days} days left to apply.` : "The last date is close.", image: "shocked", preheader: note,
				body: `${paragraph(escape(note))}${one}${paragraph("Before you start, keep your marksheet, income certificate and ID close by. The official page has the exact list.")}${button(href, "See the details")}`,
				lines: [note, "", ...facts] });
		}
		case "DEADLINE_CHANGED": {
			const date = dateText(data.deadline, true), note = `A scholarship you saved has a new last date${date ? `: ${date}` : ""}.`;
			return finish({ subject: `New last date${date ? ` (${dateText(data.deadline)})` : ""}: ${title}`, kicker: "From your saved list", heading: "The last date has changed.", image: "reader", preheader: note,
				body: `${paragraph(escape(note))}${one}${button(href, "See the details")}`, lines: [note, "", ...facts] });
		}
		case "SCHOLARSHIP_OPENED": {
			const several = Array.isArray(data.data?.topScholarships) ? byDeadline(data.data.topScholarships) : [];
			if (several.length > 1) {
				const total = Math.max(several.length, data.data.openings?.length ?? 0), link = at(data.link), more = total - several.length;
				const note = `You asked us to tell you when these open. Going by the official dates, you can apply now.${more ? ` Here are ${several.length} of them.` : ""}`;
				return finish({ subject: `${total} scholarships you saved are open`, kicker: "From your saved list", heading: "They’re open. Your turn.", image: "coin", preheader: several.slice(0, 2).map(item => item.title).join(", "), link,
					body: `${paragraph(escape(note))}${cards(several)}${button(link, "See your saved list")}`, lines: [note, "", ...rows(several)] });
			}
			const date = dateText(data.deadline, true), note = `You saved this one, and it’s open now.${date ? ` The official dates say you can apply until ${date}.` : ""}${data.data?.renewalOnly ? " This is only for students renewing it." : ""}`;
			return finish({ subject: `Now open: ${title}`, kicker: "From your saved list", heading: "It’s open. Your turn.", image: "coin", preheader: note,
				body: `${paragraph(escape(note))}${one}${paragraph("Before you start, keep your marksheet, income certificate and ID close by. The official page has the exact list.")}${button(href, "See the details")}`, lines: [note, "", ...facts] });
		}
		case "WEEKLY_DIGEST": {
			const items = Array.isArray(data.data?.topScholarships) ? data.data.topScholarships : [], personal = data.data?.personalized !== false, count = items.length;
			const noun = count === 1 ? "scholarship" : "scholarships", heading = `${count || "New"} ${noun} to look at this week.`;
			const note = personal ? "Your details fit the rules we could read for these. Start with the one that closes first." : "These are open now. Add your details on Udaan and we’ll pick ones that fit you.";
			const ordered = byDeadline(items);
			const link = `${frontendUrl}/scholarships`;
			return finish({ subject: count ? `${count} ${noun} to look at this week` : "Your weekly scholarships", kicker: "Your Monday list", heading, image: "board", preheader: ordered.slice(0, 2).map(item => item.title).join(", ") || note, link,
				body: `${paragraph(escape(note))}${cards(ordered)}${button(link, "See all scholarships")}`,
				lines: [note, "", ...rows(ordered)] });
		}
		case "ELIGIBILITY_CHANGED": {
			const link = `${frontendUrl}/navigator`;
			return finish({ subject: data.title || "A scholarship rule changed for you", kicker: "A rule changed", heading: "This may change things for you.", image: "reader", preheader: data.message || "A scholarship rule changed", link,
				body: `${eligibilityEmailContent(data)}${button(link, "Check your saved details")}`, lines: eligibilityEmailText(data) });
		}
		case "PASSWORD_RESET": return aboutAccount({ subject: "Set a new Udaan password", heading: "Let’s get you back in.", note: "You asked to set a new password for Udaan. This link works once, for one hour.", label: "Set a new password",
			after: "Didn’t ask for this? You can ignore this email. Your password stays the same." });
		case "CONFIRM_EMAIL": return aboutAccount({ subject: "Confirm your email for Udaan", heading: "Is this your email?", note: "Confirm it so we can write to you before a last date. This link works for 48 hours.", label: "Confirm my email",
			after: "Didn’t sign up for Udaan? You can ignore this email, and we won’t send you any alerts." });
		case "PASSWORD_CHANGED": return aboutAccount({ subject: "Your Udaan password was changed", heading: "Your password was changed.", note: "Your Udaan password has just been changed, and every other device was signed out.", label: "This wasn’t me",
			after: "If you did this, there’s nothing more to do. If you didn’t, use the button to set a new password now." });
		case "SIGN_IN_WITH_GOOGLE": return aboutAccount({ subject: "How to sign in to Udaan", heading: "You sign in with Google.", note: "You asked for a new Udaan password, but your account uses Google, so there’s no password to reset. Choose “Continue with Google” on the sign-in page.", label: "Go to sign in",
			after: "Didn’t ask for this? You can ignore this email." });
		default: {
			const heading = data.title || "An update from Udaan", link = at(data.link ?? "/");
			return finish({ subject: heading, kicker: "Hello from Udaan", heading, image: "cheering", preheader: data.message || heading, link, body: `${data.message ? paragraph(escape(data.message)) : ""}${button(link, "Open Udaan")}`, lines: [data.message].filter(Boolean) });
		}
	}
}
