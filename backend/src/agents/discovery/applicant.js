/**
 * Builds the applicant a search runs for.
 *
 * Form fields are authoritative. An optional sentence in the applicant's own words is
 * read with fixed patterns, only fills gaps, and everything read from it is reported
 * back so it can be corrected. Nothing here calls a language model.
 */
import { benefitIn, categoriesIn, circumstance, circumstancesIn, communitiesIn, isDisability, LEVELS, statesIn, streamsIn } from '../../engine/eligibilityLexicon.js';
import { formatApplicantValue, FIELD_LABELS } from '../../engine/eligibilityAssessment.js';

const LEVEL_WORDS = [
	['PhD', /\bph\.?\s*d\b|\bdoctora(?:l|te)\b|\bresearch\s+scholar\b/i],
	['PG', /\bpost[\s-]*graduat\w*|\bmaster'?s\b|\bm\.?\s?tech\b|\bm\.?\s?sc\b|\bm\.?\s?com\b|\bMBA\b|\bMCA\b|\bLLM\b/i, /\bPG\b|\bM\.?A\b|\bM\.?E\b/],
	['UG', /\bunder[\s-]*graduat\w*|\bbachelor'?s?\b|\bb\.?\s?tech\b|\bb\.?\s?sc\b|\bb\.?\s?com\b|\bb\.?\s?ed\b|\bb\.?\s?pharm\w*|\bBCA\b|\bBBA\b|\bMBBS\b|\bBDS\b|\bLL\.?B\b|\bdegree\s+(?:course|student|college)\b/i, /\bUG\b|\bB\.?A\b|\bB\.?E\b/],
	['Diploma', /\bdiploma\b|\bpolytechnic\b/i],
	['Class 12', /\b(?:class|std|standard|grade)\s*(?:11|12|XI|XII)(?:th)?\b|\b1[12]th\b|\bintermediate\b|\bPUC\b|\bHSC\b/i],
	['Class 10', /\b(?:class|std|standard|grade)\s*(?:[1-9]|10|IX|X|VIII|VII|VI|IV|V|I{1,3})(?:th)?\b|\b(?:[4-9]|10)th\s+(?:class|std|standard|grade)\b|\bhigh\s+school\b/i],
];
const COMPLETED = /\b(?:completed|passed|finished|scored|obtained|secured|cleared|got)\b/i;
const NEGATED = /\bnot\b(?!\s+(?:more|above|over|exceeding|only))|n['’]t\b|\bwithout\b|\bexcept\b|\bexcluding\b|\bother\s+than\b|\bno\b(?!\.)/i;
const STOP = new Set(('a an and any are as at be belong belongs by can community category caste class college course currently degree each eligible family father mother parents parent find for from funding get give government grant grants have help i in income india indian is it lakh lakhs looking me my need of on or our per please rs rupees scholarship scholarships scheme schemes student students studying study support that the this to university want wanted we what which who with year years am im will would you show list available apply applying applicant applicants money financial assistance about aid best all some exist exists there').split(' '));

const UNITS = { crore: 1e7, crores: 1e7, cr: 1e7, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, lpa: 1e5, l: 1e5, thousand: 1e3, k: 1e3 };
function readIncome(text) {
	const match = text.match(/\b(?:income|earns?|earning)\b[^.;\d₹]{0,45}(?:₹|rs\.?|inr)?\s*([\d][\d,]*(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lpa|l|thousand|k)?\b([^.;]{0,24})/i);
	if (!match) return undefined;
	const value = Number(match[1].replaceAll(',', '')) * (UNITS[match[2]?.toLowerCase()] ?? 1);
	if (!Number.isFinite(value) || !match[2] && value > 0 && value < 1000) return undefined;
	return Math.round(/\b(?:per|a|\/)\s*month\b|\bmonthly\b/i.test(`${match[0]}`) ? value * 12 : value);
}

function levelIn(clauses) {
	const mentions = clauses.flatMap(clause => LEVEL_WORDS.filter(([, ...patterns]) => patterns.some(pattern => pattern.test(clause))).map(([level]) => ({ level, completed: COMPLETED.test(clause) })));
	const current = [...new Set((mentions.some(item => !item.completed) ? mentions.filter(item => !item.completed) : mentions).map(item => item.level))];
	return { level: current.length === 1 ? current[0] : undefined, ambiguous: current.length > 1 ? LEVELS.filter(level => current.includes(level)) : null };
}

/** Reads applicant facts and preferences from free text. */
export function readGoal(goal) {
	const text = String(goal ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
	if (!text) return { facts: {}, ambiguous: [], needs: { benefit: null, providers: [], terms: [] } };
	const clauses = text.split(/[;\n!?]|\.(?=\s|$)|,(?!\d)|\bbut\b/i).map(part => part.trim()).filter(Boolean);
	const asserted = clauses.filter(clause => !NEGATED.test(clause)), own = asserted.join('. ');
	const facts = {}, ambiguous = [];
	const { level, ambiguous: levels } = levelIn(asserted);
	if (level) facts.educationLevel = level; else if (levels) ambiguous.push({ field: 'educationLevel', values: levels });
	const only = (field, values) => { if (values.length === 1) [facts[field]] = values; else if (values.length > 1) ambiguous.push({ field, values }); };
	only('state', statesIn(own));
	only('casteCategory', categoriesIn(own));
	only('stream', streamsIn(own.replace(/\bscholarships?\b/gi, ' ')));
	if (/\b(?:i\s+am|i'?m)\s+a\s+(?:girl|wom[ae]n|female|lady)\b|\b(?:girl|wom[ae]n|female|lady)\s+(?:student|studying|from|applicant|candidate)\b|\bmy\s+daughter\b/i.test(own)) facts.gender = 'Female';
	else if (/\b(?:i\s+am|i'?m)\s+a\s+(?:boy|man|male)\b|\b(?:boy|male)\s+(?:student|studying|from|applicant|candidate)\b|\bmy\s+son\b/i.test(own)) facts.gender = 'Male';
	if (isDisability(own) || /\bvisually\s+impaired\b|\bhearing\s+impaired\b|\bwheelchair\b/i.test(own)) facts.hasDisability = true;
	if (/\bminority\b|\bmuslim\b|\bchristian\b|\bsikh\b|\bbuddhist\b|\bjain\b|\bparsi\b/i.test(own)) facts.isMinority = true;
	const income = readIncome(clauses.join('. '));
	if (income !== undefined) facts.familyIncome = income;
	const percent = own.match(/\b(\d{2}(?:\.\d+)?)\s*(?:%|per\s?cent\b)/);
	if (percent) facts.percentage = Number(percent[1]);
	const cgpa = own.match(/\bcgpa\b[^\d]{0,12}(\d(?:\.\d+)?|10)\b|\b(\d(?:\.\d+)?)\s*cgpa\b/i);
	if (cgpa) facts.cgpa = Number(cgpa[1] ?? cgpa[2]);
	const age = own.match(/\b(\d{2})\s*(?:years?|yrs?)[\s-]*old\b|\baged?\s+(\d{2})\b/i);
	if (age) facts.age = Number(age[1] ?? age[2]);
	const year = own.match(/\b(first|1st|second|2nd|third|3rd|fourth|4th|final|fifth|5th)[\s-]+year\b/i)?.[1].toLowerCase();
	const number = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, fifth: 5, '5th': 5 }[year];
	if (number) facts.studyYear = number;
	const communities = communitiesIn(own), circumstances = circumstancesIn(own).filter(key => key !== 'national_exam' || /\b(?:qualified|cleared|passed|score)\b/i.test(own));
	if (communities.length) facts.communities = communities;
	if (circumstances.length) facts.circumstances = circumstances;

	const benefit = benefitIn(text);
	const providers = [/\b(?:private|corporate|compan(?:y|ies)|CSR)\b/i.test(text) ? 'company' : null, /\b(?:foundations?|trusts?|NGOs?|charit\w+)\b/i.test(text) ? 'foundation' : null].filter(Boolean);
	const terms = [...new Set((text.toLowerCase().match(/\p{L}[\p{L}\p{M}'-]{3,}/gu) ?? []).filter(word => !STOP.has(word) && !statesIn(word).length && !streamsIn(word).length))].slice(0, 8);
	return { facts, ambiguous, needs: { benefit: benefit === 'Scholarship' ? null : benefit, providers, terms } };
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const display = (field, value) => field === 'circumstances' ? value.map(key => circumstance(key)?.label ?? key).join(', ') : Array.isArray(value) ? value.join(', ') : formatApplicantValue(field, value);

/** Merges form fields with what the applicant wrote. The form always wins and disagreements are reported. */
export function understandApplicant({ applicant: form = {}, goal }) {
	const { facts, ambiguous, needs } = readGoal(goal);
	const applicant = Object.fromEntries(Object.entries(form).filter(([, value]) => value !== undefined && value !== null && value !== ''));
	const readFromText = [], conflicts = [];
	for (const [field, value] of Object.entries(facts)) {
		if (field === 'communities' || field === 'circumstances') {
			const added = value.filter(item => !(applicant[field] ?? []).includes(item));
			if (added.length) { applicant[field] = [...(applicant[field] ?? []), ...added]; readFromText.push({ field, label: FIELD_LABELS[field] ?? 'Community', value: added, display: display(field, added) }); }
		} else if (applicant[field] === undefined) {
			applicant[field] = value;
			readFromText.push({ field, label: FIELD_LABELS[field], value, display: display(field, value) });
		} else if (!equal(applicant[field], value)) conflicts.push({ field, label: FIELD_LABELS[field], used: display(field, applicant[field]), mentioned: display(field, value) });
	}
	return { applicant, needs, interpretation: { readFromText, conflicts, ambiguous: ambiguous.filter(item => applicant[item.field] === undefined).map(item => ({ ...item, label: FIELD_LABELS[item.field] })) } };
}

/** A search without both of these returns most of the catalogue, so it is worth one question. */
export function clarificationFor({ applicant, interpretation }) {
	if (applicant.educationLevel || applicant.state) return null;
	return { fields: ['educationLevel', 'state'], message: 'Add your education level or home state so results can be matched to you.',
		ambiguous: interpretation.ambiguous.filter(item => ['educationLevel', 'state'].includes(item.field)) };
}
