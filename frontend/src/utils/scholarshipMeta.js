import { formatFieldLabel, formatRuleRequirement } from "./formatEvidence.js";

export const DAY = 864e5;
const INDIA = "Asia/Kolkata";
const dayNumber = (value) => {
	const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: INDIA }).format(value).split("-").map(Number);
	return Date.UTC(year, month - 1, day) / DAY;
};
export const lakh = (n) => `₹${(n / 1e5).toFixed(n % 1e5 ? 1 : 0)}L`;

export function deadlineInfo(deadline, status, now = Date.now()) {
	if (status === "closed") return { tone: "closed", text: "Closed", days: null, pct: 100 };
	if (status === "unknown") return { tone: "quiet", text: "Check dates on official site", days: null, pct: 0 };
	if (!deadline)
		return {
			tone: "quiet",
			text: status === "upcoming" ? "Opening soon" : "No fixed last date",
			days: null,
			pct: 0,
		};
	// A last date runs to midnight in India, so days are counted on the Indian calendar.
	const closes = new Date(deadline), days = dayNumber(closes) - dayNumber(new Date(now));
	if (closes.getTime() < now) return { tone: "closed", text: "Closed", days, pct: 100 };
	const date = closes.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: INDIA });
	return {
		days,
		date,
		text: days === 0 ? "Closes today" : days === 1 ? "Closes tomorrow" : `${days} days left`,
		tone: days <= 7 ? "urgent" : days <= 21 ? "soon" : "calm",
		pct: Math.max(6, Math.min(100, 100 - (days / 60) * 100)),
	};
}

/** Students can’t apply yet, or we don’t know that they can. Saving it means being told when it opens. */
export const notOpenYet = (scholarship, now = Date.now()) => ["closed", "upcoming", "unknown"].includes(scholarship?.status) || deadlineInfo(scholarship?.deadline, scholarship?.status, now).tone === "closed";

export function whyItFits(s, max = 3) {
	const out = [];
	const add = (t) => t && out.length < max && !out.includes(t) && out.push(t);
	const rules = s.rules || [];

	for (const r of rules) {
		if (r.description && r.description.length < 70) {
			add(r.description);
		} else {
			const req = formatRuleRequirement(r);
			if (req) add(`${formatFieldLabel(r.field)}: ${req}`);
		}
	}

	const hasRule = (f) => rules.some((r) => r.field === f);
	const e = s.eligibility || {};
	if (e.familyIncome?.max && !hasRule("familyIncome") && !hasRule("familyIncomeMax")) {
		add(`Family income up to ${lakh(e.familyIncome.max)} a year`);
	}
	if (e.gender === "Female" && !hasRule("gender")) {
		add("Open to girls and women");
	}
	if (e.casteCategories?.length && !hasRule("casteCategory") && !hasRule("category")) {
		add(`For ${e.casteCategories.join(" / ")} students`);
	}
	if (e.minCGPA && !hasRule("minCGPA") && !hasRule("cgpa") && !hasRule("marks")) {
		add(`Minimum CGPA ${e.minCGPA}`);
	}
	if (e.disabilityRequired && !hasRule("hasDisability") && !hasRule("disability")) {
		add("For students with a disability certificate");
	}
	if (s.level && !hasRule("educationLevel") && !hasRule("level")) {
		add(`For ${s.level} students`);
	}
	return out;
}

