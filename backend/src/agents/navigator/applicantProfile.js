/**
 * Decides which facts about the applicant a research run uses, and why.
 *
 * Order of authority, strongest first:
 *   1. an answer given when the run paused to ask;
 *   2. what the question itself says ("I am in my second year of an M.Tech");
 *   3. the details submitted with the question;
 *   4. the profile saved on the account.
 *
 * Every disagreement is reported by field name. Values stay in the run's private profile and are
 * never copied into the public run, so callers show them from the applicant's own profile.
 */
import { evaluationProfileSchema } from '../../engine/ruleSchema.js';
import { normalizeProfile } from '../../engine/ruleEvaluator.js';
import { STREAM_NAMES, streamsIn } from '../../engine/eligibilityLexicon.js';
import { normalizeState } from '../../engine/stateVocabulary.js';
import { CLARIFICATION_FIELDS } from './contracts.js';
import { queryTerms } from './passages.js';
import { canonicalCategories, knownStates, providedApplicantFields, needsEligibilityClarification } from './retrievalCoverage.js';

export const OUTDATED_AFTER_DAYS = 180;
/** Income, marks and course change every year. Category, gender and home state rarely do. */
const PERISHABLE = ['educationLevel', 'stream', 'studyYear', 'familyIncome', 'cgpa', 'percentage'];
const MAX_CONDITIONS = 12;
const given = value => value !== undefined && value !== null && value !== '';
const text = value => String(value).normalize('NFKC').trim().toLowerCase();
const scalar = item => item.operator === 'include' && !Array.isArray(item.value) && item.value !== 'Any';

/** Compares two answers to one field, so that spelling differences are not reported as conflicts. */
export function sameAnswer(field, a, b) {
	if (!given(a) || !given(b)) return a === b;
	if (field === 'state') return normalizeState(a) === normalizeState(b);
	if (['familyIncome', 'cgpa', 'percentage', 'studyYear'].includes(field)) return Number(a) === Number(b);
	if (['hasDisability', 'isMinority'].includes(field)) return String(a) === String(b);
	return text(a) === text(b);
}

/** Above this, a yearly family income is a recording mistake: an earlier form joined both ends of a range into one number. */
const HIGHEST_INCOME = 1e10;
/** Reads the fields a run can use from a saved profile. One unusable value never discards the rest. */
export function readSavedProfile(record) {
	if (!record) return { profile: {}, ignored: [], savedAt: null };
	const source = { ...record, stream: record.stream || record.courseStream, casteCategory: record.casteCategory || record.caste_category, familyIncome: record.familyIncome ?? record.income };
	const profile = {}, ignored = [];
	for (const field of CLARIFICATION_FIELDS) {
		if (!given(source[field])) continue;
		const parsed = evaluationProfileSchema.shape[field].safeParse(source[field]);
		const value = parsed.success ? normalizeProfile({ [field]: parsed.data })[field] : null;
		const believable = field === 'state' ? knownStates.includes(normalizeState(value)) : field !== 'familyIncome' || value <= HIGHEST_INCOME;
		if (given(value) && believable) profile[field] = value; else ignored.push(field);
	}
	const savedAt = record.updatedAt && Number.isFinite(new Date(record.updatedAt).getTime()) ? new Date(record.updatedAt).toISOString() : null;
	return { profile, ignored, savedAt };
}

/** Combines the saved profile with the details sent alongside a question. */
export function resolveApplicant({ saved = null, submitted = {}, useSaved = true, now = new Date() } = {}) {
	const stored = readSavedProfile(saved), profile = {}, sources = {}, conflicts = [];
	for (const field of CLARIFICATION_FIELDS) {
		if (given(submitted[field])) {
			profile[field] = submitted[field];
			const known = given(stored.profile[field]);
			sources[field] = known && sameAnswer(field, submitted[field], stored.profile[field]) ? 'saved' : 'entered';
			if (known && sources[field] === 'entered') conflicts.push({ field, used: 'entered', over: 'saved' });
		} else if (useSaved && given(stored.profile[field])) {
			profile[field] = stored.profile[field];
			sources[field] = 'saved';
		}
	}
	const usesSaved = Object.values(sources).includes('saved');
	const old = usesSaved && stored.savedAt && now - new Date(stored.savedAt) > OUTDATED_AFTER_DAYS * 86400000;
	return { profile, summary: { sources, conflicts, ...(usesSaved && stored.savedAt ? { savedAt: stored.savedAt } : {}),
		outdated: old ? PERISHABLE.filter(field => sources[field] === 'saved') : [],
		...(useSaved && stored.ignored.length ? { ignored: stored.ignored.filter(field => !sources[field]) } : {}) } };
}

const QUESTION_FIELDS = { educationLevel: 'educationLevel', state: 'state', category: 'casteCategory', gender: 'gender', stream: 'stream', incomeCeiling: 'familyIncome', studyYear: 'studyYear' };
const fromProfile = item => item.origin === 'profile';
/** A course named in the question in free text, as the catalogue's own subject when it is recognisable. */
const subject = value => { const found = STREAM_NAMES.filter(name => name !== 'Other' && text(name) === text(value)); const named = found.length ? found : streamsIn(String(value)); return named.length === 1 ? named[0] : null; };

function questionFacts(plan, profile) {
	const facts = {}, requirements = (plan?.requirements ?? []).filter(item => !fromProfile(item) && scalar(item) && QUESTION_FIELDS[item.field]);
	for (const [name, field] of Object.entries(QUESTION_FIELDS)) {
		const own = requirements.filter(item => item.field === name);
		const stated = own.filter(item => item.role === (name === 'state' ? 'applicant_domicile' : 'applicant_current'));
		// Asking for undergraduate funding overrides an older saved level, unless the question explains both.
		const requested = ['educationLevel', 'stream'].includes(name) && given(profile[field])
			&& !(plan?.requirements ?? []).some(item => item.field === name && ['applicant_current', 'applicant_qualification'].includes(item.role))
			? own.filter(item => item.role === 'funding') : [];
		const values = [...new Set((stated.length ? stated : requested).map(item => name === 'stream' ? subject(item.value) : item.value).filter(given))];
		if (values.length !== 1 || (name === 'category' && !canonicalCategories.includes(values[0]))) continue;
		facts[field] = values[0];
	}
	return facts;
}

/** The profile used for matching once the question has been understood. */
export function effectiveApplicant(profile = {}, plan = null) {
	const facts = questionFacts(plan, profile), result = { ...profile }, stated = [], conflicts = [];
	for (const [field, value] of Object.entries(facts)) {
		if (field === 'stream' && given(profile.stream) && (sameAnswer(field, value, profile.stream) || subject(profile.stream) === value)) continue;
		if (given(profile[field]) && sameAnswer(field, value, profile[field])) continue;
		if (given(profile[field])) conflicts.push(field);
		result[field] = value; stated.push(field);
	}
	// What the applicant wrote fills anything still missing. It never overrules the profile or the interpreted question.
	for (const field of CLARIFICATION_FIELDS) if (!given(result[field]) && given(plan?.facts?.[field])) { result[field] = plan.facts[field]; stated.push(field); }
	return { profile: result, stated, conflicts };
}

const GENERIC = new Set(('about additional all any apply applying am available award awards best can check conditions could currently details eligible eligibility find for funding get give good grant grants have help i\'m im india indian look looking m match matches matching my now options programme programmes profile qualified qualify recommend right scheme schemes search show some suggest suitable support there they these want what which would you').split(' '));
/** True when the request is "what can I get?" and carries no subject of its own to search for. */
export function isOpenRequest(plan) {
	if (plan?.targets?.some(target => target.operator === 'include')) return false;
	const requirements = (plan?.requirements ?? []).filter(item => !fromProfile(item));
	return requirements.every(item => (item.field === 'question' || item.id === 't0') && queryTerms(item.text ?? item.value ?? '').every(term => GENERIC.has(term)));
}

/** The details that decide most awards, in the order worth asking. At most three are asked at once. */
export function missingEssentials(profile, plan) {
	const { profile: applicant } = effectiveApplicant(profile, plan);
	return ['educationLevel', 'state', 'casteCategory', 'familyIncome'].filter(field => !given(applicant[field])).slice(0, 3);
}

const CONDITIONS = [
	['educationLevel', 'educationLevel', 'applicant_current', 'Your education level'], ['state', 'state', 'applicant_domicile', 'Your home state'],
	['casteCategory', 'category', 'applicant_current', 'Your category'], ['familyIncome', 'incomeCeiling', 'applicant_current', 'Your family income'],
	['stream', 'stream', 'applicant_current', 'Your course'], ['gender', 'gender', 'applicant_current', 'Your gender'],
];

/**
 * Adds the applicant's details to the research plan as conditions, so that search, source reading,
 * rule checks and the final answer all test them exactly like a condition typed into the question.
 * Questions about policy alone ("which documents does renewal need?") are left as asked.
 */
export function withApplicant(plan, profile = {}) {
	if (!plan) return plan;
	const own = plan.requirements.filter(item => !fromProfile(item)), base = { ...plan, requirements: own };
	const open = isOpenRequest(base);
	if (!open && !base.seeking && !needsEligibilityClarification(base)) return base;
	const { profile: applicant } = effectiveApplicant(profile, base);
	const provided = new Set(providedApplicantFields(base)), used = new Set(own.map(item => item.id)), added = [];
	const free = Array.from({ length: MAX_CONDITIONS }, (_, index) => `c${index}`).filter(id => !used.has(id));
	for (const [field, name, role, label] of CONDITIONS) {
		if (!free.length) break;
		if (!given(applicant[field]) || provided.has(field)) continue;
		// The question already sets this condition in its own terms; a second copy could contradict it.
		if (own.some(item => item.field === name && (name !== 'state' || ['applicant_domicile', 'funding'].includes(item.role)))) continue;
		const value = field === 'familyIncome' ? Math.round(Number(applicant[field])) : String(applicant[field]);
		added.push({ id: free.shift(), field: name, role, operator: 'include', value, label, stage: 'rules', origin: 'profile' });
	}
	const asked = added.map(item => `${item.field} ${item.value}`);
	// "Scholarships I'm eligible for" is answered by checking the details themselves, not by a clause that says so.
	const requirements = [...(open && added.length ? [] : own), ...added];
	return { ...base, requirements, ...(open ? { open: true } : {}),
		queries: [...new Set(open ? [...asked, ...plan.queries ?? []] : [...plan.queries ?? [], ...asked])].slice(0, 24) };
}

/** Conditions as they appear in saved results: what was checked, without the applicant's answer. */
export const publicRequirement = item => { if (!fromProfile(item)) return item; const { value: ignored, ...rest } = item; return rest; };

export const hasApplicant = profile => CLARIFICATION_FIELDS.some(field => given(profile?.[field]));

const BAND = 50000;
const rupees = value => `INR ${Number(value).toLocaleString('en-IN')}`;
/** The provider only needs an approximate income. The exact figure is compared here, by the rule engine. */
const incomeBand = value => Number(value) <= 0 ? 'no income' : `between ${rupees((Math.ceil(Number(value) / BAND) - 1) * BAND)} and ${rupees(Math.ceil(Number(value) / BAND) * BAND)} a year`;

/** What the AI is told about the applicant. Only fields that were given, in a fixed order. */
export const applicantContext = profile => hasApplicant(profile)
	? Object.fromEntries(CLARIFICATION_FIELDS.filter(field => given(profile[field])).map(field => [field, field === 'familyIncome' ? incomeBand(profile[field]) : profile[field]])) : null;
/** A research condition as the AI sees it: no quotation bookkeeping, and no exact income from the profile. */
export const aiRequirement = ({ source: ignored, ...item }) => fromProfile(item) && item.field === 'incomeCeiling' ? { ...item, value: incomeBand(item.value) } : item;

/** Field-level account of which details shaped a finished run. */
export function applicantReport(summary, profile, plan) {
	const { profile: applicant, stated, conflicts } = effectiveApplicant(profile, plan);
	const fromQuestion = new Set([...stated, ...providedApplicantFields({ requirements: (plan?.requirements ?? []).filter(item => !fromProfile(item)) })]);
	const sources = {};
	for (const field of CLARIFICATION_FIELDS) {
		if (fromQuestion.has(field)) sources[field] = 'question';
		else if (given(applicant[field])) sources[field] = summary?.sources?.[field] ?? 'entered';
	}
	const assumed = (plan?.assumed ?? []).filter(field => stated.includes(field));
	return { sources, ...(assumed.length ? { assumed } : {}), conflicts: [...(summary?.conflicts ?? []).filter(item => sources[item.field] === item.used), ...conflicts.map(field => ({ field, used: 'question', over: summary?.sources?.[field] ?? 'entered' }))],
		...(summary?.savedAt ? { savedAt: summary.savedAt } : {}), outdated: (summary?.outdated ?? []).filter(field => sources[field] === 'saved'),
		...(summary?.ignored?.length ? { ignored: summary.ignored } : {}), ...(summary?.savedUnavailable ? { savedUnavailable: true } : {}),
		missing: CLARIFICATION_FIELDS.filter(field => !sources[field]) };
}
