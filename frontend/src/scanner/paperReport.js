import { schemas } from "./extract.js";
import { auditCertificate, auditNames } from "./documentAudit.js";
import { evaluate, verifiedRules } from "./rules.js";

/** What an office reads first. Everything else on a paper is worth having, but never reported as a gap. */
export const ESSENTIALS = {
	income: ["studentName", "annualIncome", "issueDate", "period"],
	bonafide: ["studentName", "institution", "study", "period", "issueDate"],
	caste: ["studentName", "casteCategory", "issueDate", "authority"],
	ews: ["studentName", "issueDate", "period"],
	identity: ["studentName"],
};

/** Essentials and anything read from the paper come first; the rest waits behind "add more". */
export function fieldGroups(type, fields) {
	const keys = Object.keys(schemas[type].fields), essential = ESSENTIALS[type];
	const shown = [...essential, ...keys.filter((key) => !essential.includes(key) && fields[key].evidence.length)];
	return { shown, more: keys.filter((key) => !shown.includes(key)) };
}

/** One list of things to check, in plain words, with each problem mentioned once. */
export function paperReport(type, fields, { documents = [], declaredName = "", savedId = null, scheme = null, rules = verifiedRules, today } = {}) {
	const labels = schemas[type].fields;
	const { fy, findings } = auditCertificate(type, fields, today);
	const { results } = evaluate(type, fields, scheme, rules, fy?.today);
	const checks = findings.filter((finding) => finding.tone !== "note"), fine = findings.filter((finding) => finding.tone === "note");
	const covered = new Set(checks.flatMap((finding) => finding.fields)), missing = [];
	for (const result of results) {
		const item = { id: result.id, title: result.label, detail: result.interpretation, next: result.next, fields: [result.field], ...(result.rule ? { rule: result.rule } : {}) };
		if (result.rule) (result.state === "Looks good" ? fine : checks).push({ ...item, tone: result.state === "Needs attention" ? "attention" : result.state === "Looks good" ? "note" : "review" });
		else if (covered.has(result.field)) continue;
		else if (fields[result.field]?.ambiguous) checks.push({ ...item, tone: "review" });
		else if (result.state === "Needs attention") checks.push({ ...item, tone: "attention" });
		else if (result.state === "Manual review required" && ESSENTIALS[type].includes(result.field)) missing.push(result.field);
	}
	if (missing.length) checks.push({
		id: "missing", tone: "review", title: missing.length === 1 ? "One detail is not filled in" : `${missing.length} details are not filled in`,
		detail: missing.map((key) => labels[key]).join(", "),
		next: "Look for these on your paper. If they really aren’t there, ask the office that issued it.", fields: missing,
	});
	const names = fields.studentName?.value?.trim() && !fields.studentName.ambiguous ? auditNames(fields.studentName, documents, declaredName, savedId) : [];
	checks.sort((a, b) => Number(b.tone === "attention") - Number(a.tone === "attention"));
	return { fy, checks, fine, names, problems: checks.length + names.filter((name) => name.kind !== "exact").length };
}
