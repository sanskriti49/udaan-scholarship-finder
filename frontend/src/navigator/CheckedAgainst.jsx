import { Link } from "react-router-dom";
import { Info, Plus } from "lucide-react";
import { DETAIL_FIELDS, detailLabel, detailText, ESSENTIALS, SOURCE_TEXT } from "./applicantDetails";

const list = (fields) => fields.map((field) => detailLabel(field).toLowerCase()).join(", ").replace(/, ([^,]*)$/, " and $1");
const CONFLICT = {
	question: "Your question says something different from your profile, so we went with your question for",
	entered: "You changed this for the question, so we didn’t use your saved",
	answered: "You gave a new answer along the way, so we didn’t use your saved",
};

/** What the answer was checked against, what we had to choose between, and what is still missing. */
export default function CheckedAgainst({ report, applicant, brief, helpful = [] }) {
	if (!report) return null;
	const used = DETAIL_FIELDS.filter((field) => report.sources[field]);
	const missing = [...new Set([...helpful, ...ESSENTIALS.filter((field) => (report.missing ?? []).includes(field))])].filter((field) => !report.sources[field]).slice(0, 4);
	const conflicts = Object.keys(CONFLICT).map((source) => [source, [...new Set(report.conflicts.filter((item) => item.used === source).map((item) => item.field))]]).filter(([, fields]) => fields.length);
	const add = (field) => ({ brief, focusDetails: true, ...(field ? { focusField: field } : {}) });
	return (
		<section className="nva-card nva-checked" aria-labelledby="nva-checked-title">
			<div className="nva-details-head">
				<h2 id="nva-checked-title">{used.length ? "Checked against your details" : "This is a general answer"}</h2>
				<Link className="nva-text" to="/navigator/ask" state={add()}>{used.length ? "Change details" : "Add your details"}</Link>
			</div>
			{used.length > 0 ? (
				<ul className="nva-used">
					{used.map((field) => {
						const source = report.sources[field], value = source === "question" ? "" : detailText(field, applicant.details);
						return <li key={field}><span>{detailLabel(field)}</span><strong>{value || SOURCE_TEXT[source]}</strong></li>;
					})}
				</ul>
			) : <p>We didn’t have any details to check against. Add yours and ask again to see what you qualify for.</p>}
			{(report.assumed ?? []).includes("state") && <p className="nva-note"><Info size={16} aria-hidden="true" /><span>You told us where you study, so we took that as your home state. If you’re from another state, <Link to="/navigator/ask" state={add("state")}>change it</Link> and ask again.</span></p>}
			{report.savedUnavailable && <p className="nva-note is-warning"><Info size={16} aria-hidden="true" /><span>We couldn’t open your saved profile this time, so some of your details may be missing here.</span></p>}
			{conflicts.map(([source, fields]) => <p className="nva-note" key={source}><Info size={16} aria-hidden="true" /><span>{CONFLICT[source]} {list(fields)}.</span></p>)}
			{(report.outdated ?? []).length > 0 && <p className="nva-note is-warning"><Info size={16} aria-hidden="true" /><span>You last updated your {list(report.outdated)} more than six months ago. If anything changed, <Link to="/navigator/ask" state={add()}>update your details</Link> and ask again.</span></p>}
			{(report.ignored ?? []).length > 0 && <p className="nva-note is-warning"><Info size={16} aria-hidden="true" /><span>We couldn’t read the {list(report.ignored)} saved in your profile, so we left it out. <Link to="/navigator/ask" state={add(report.ignored[0])}>Fix it</Link></span></p>}
			{used.length > 0 && missing.length > 0 && (
				<div className="nva-add">
					<p>These would make the answer more exact:</p>
					<div>{missing.map((field) => <Link key={field} to="/navigator/ask" state={add(field)}><Plus size={13} aria-hidden="true" /> {detailLabel(field)}</Link>)}</div>
				</div>
			)}
		</section>
	);
}
