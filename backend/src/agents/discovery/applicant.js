/**
 * Builds the applicant a search runs for.
 *
 * Form fields are authoritative. An optional sentence in the applicant's own words is
 * read with fixed patterns, only fills gaps, and everything read from it is reported
 * back so it can be corrected. Nothing here calls a language model.
 */
import { benefitIn, categoriesIn, circumstance, circumstancesIn, communitiesIn, isDisability, LEVELS, statesIn, streamsIn } from '../../engine/eligibilityLexicon.js';
import { formatApplicantValue, FIELD_LABELS } from '../../engine/eligibilityAssessment.js';
import { applicantSchema } from './contracts.js';
import { canonicalState } from '../../engine/eligibilityLexicon.js';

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

/** Words that frame a request. Searching for them would bring back schemes that merely contain them. */
const REQUEST_WORD = /^(?:(?:st|nd|rd|th)-.*|.*-year|tech|fellowships?|earns?|earning|month|months?|female|male|girls?|boys?|wom[ae]n|scholars?|diploma|phd|daughters?|sons?|child|studies|class|scheduled|tribes?|castes?|general|lives?|foundations?|trusts?|below|above|under|less|than|prioriti[sz]\w*|prefer\w*|relevant|suitable|undergrad\w*|postgrad\w*|bachelor\w*|private|corporate|institution\w*|universit\w*|official|online|open|active|ongoing|latest|session|academic|annual\w*|yearly|monthly|household|parental|total|approx\w*|around|about|belonging|resident|domicile\w*|native|please|could|should|might|first|second|third|fourth|fifth|final|semester|qualif\w*|merit|result|results|details|including|specific\w*|especially|only|also|each|every|more|most|good|best|top|near|based|level|field|branch|stream|dates?|deadline|marks|percent\w*|scored)$/;

const UNITS = { crore: 1e7, crores: 1e7, cr: 1e7, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, lpa: 1e5, l: 1e5, thousand: 1e3, k: 1e3 };
function readIncome(text) {
	const match = text.match(/\b(?:income|earns?|earning)\b[^.;\d₹]{0,45}(?:₹|rs\.?|inr)?\s*([\d][\d,]*(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lpa|l|thousand|k)?\b([^.;]{0,24})/i);
	if (!match) return undefined;
	const value = Number(match[1].replaceAll(',', '')) * (UNITS[match[2]?.toLowerCase()] ?? 1);
	if (!Number.isFinite(value) || !match[2] && value > 0 && value < 1000) return undefined;
	const yearly = Math.round(/\b(?:per|a|\/)\s*month\b|\bmonthly\b/i.test(`${match[0]}`) ? value * 12 : value);
	// "Under 4.5 lakh" is a limit, not an income. It is only ever used as an assumption, and "above" says too little to use at all.
	const lead = match[0].slice(0, match[0].indexOf(match[1]));
	if (/\b(?:above|over|more\s+than|at\s+least|minimum|exceed\w*)\b/i.test(lead) && !/\bnot\b|n['’]t/i.test(lead)) return undefined;
	return /\b(?:under|below|less\s+than|lower\s+than)\b/i.test(lead) ? { atMost: Math.max(0, yearly - 1), said: yearly } : /\b(?:up\s*to|upto|within|maximum|max|not\s+(?:more\s+than|above|over|exceeding))\b/i.test(lead) ? { atMost: yearly, said: yearly } : yearly;
}

function levelIn(clauses) {
	const mentions = clauses.flatMap(clause => LEVEL_WORDS.filter(([, ...patterns]) => patterns.some(pattern => pattern.test(clause))).map(([level]) => ({ level, completed: COMPLETED.test(clause) })));
	const current = [...new Set((mentions.some(item => !item.completed) ? mentions.filter(item => !item.completed) : mentions).map(item => item.level))];
	return { level: current.length === 1 ? current[0] : undefined, ambiguous: current.length > 1 ? LEVELS.filter(level => current.includes(level)) : null };
}

const SENTENCE_END = /(?<!\b(?:B|M|Ph|Rs|St|Dr|No))\.(?=\s|$)/i;
/** What to show about each result. It describes the answer wanted, so none of its words are search terms or facts. */
const PRESENTED = /\b(?:amounts?|benefits?|eligib\w*|criteria|conditions?|deadlines?|last\s+dates?|links?|websites?|documents?|status|reasons?|why\s+i)\b/gi;
export function isPresentationRequest(sentence) {
	const named = new Set((String(sentence).match(PRESENTED) ?? []).map(word => word.toLowerCase())).size;
	return named > 0 && /^\W*(?:please\s+)?(?:for|with|against|along\s+with)\s+(?:each|every|all)\b/i.test(sentence)
		|| named > 1 && /\b(?:show|include|mention|list|give|tell|provide|share|display)\b/i.test(sentence) && !/\b(?:i\s+am|i'?m|my)\b/i.test(String(sentence).replace(/\bwhy\s+i['’]?\s*a?m?\b/gi, ' '));
}
export const sentencesOf = text => String(text ?? '').normalize('NFKC').split(/[\n!?;]/).flatMap(part => part.split(SENTENCE_END)).map(part => part.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** A request for schemes, as opposed to a statement about the person asking. */
const REQUEST = /^\W*(?:and\s+|also\s+|please\s+|kindly\s+|can\s+you\s+|could\s+you\s+|help\s+me\s+(?:to\s+)?)*(?:find|show|list|search|look|prioriti[sz]e|prefer|recommend|suggest|give|tell|get|include|which|what|any)\b/i;
const PERSONAL = /\b(?:i\s+am|i['’]?m|i\s+(?:study|live|belong|have|got|scored|come)|my|we\s+are)\b/i;

const PLACE_OF_STUDY = /\b(?:stud(?:y|ying|ies)|pursuing|enrolled|admitted|admission|college|university|institute|campus|b\.?\s?tech|degree|course)\b[^;]{0,60}?\b(?:in|at|from)\s+(?:a\s+|an\s+|the\s+)?(?:[\w&.-]+\s+){0,5}?$/i;
const HOME = /\b(?:domiciled?|residents?|resid(?:e|es|ing)|native|belong(?:s|ing)?\s+to|hail(?:s|ing)?\s+from|live|living|home\s*(?:town|state)?|come\s+from|(?:i\s+am|i['’]?m|student|girl|boy|woman|man|applicant|undergraduate|postgraduate|scholar)\s+(?:is\s+)?(?:from|of))\b[^.;]{0,30}$/i;
/** Where the applicant is from and where they study. "Studying in" a state is not a statement of domicile. */
function placesIn(clauses) {
	const home = new Set(), study = new Set(), other = new Set();
	for (const clause of clauses) for (const state of statesIn(clause)) {
		const at = clause.toLowerCase().indexOf(state.toLowerCase()), before = at < 0 ? '' : clause.slice(0, at);
		// The wording nearest the name decides, so "from Bihar, studying in Kerala" keeps the two apart.
		const nearest = before.split(/\b(?:and|but|while|who|now|currently)\b/i).at(-1);
		if (HOME.test(nearest)) home.add(state); else if (PLACE_OF_STUDY.test(nearest)) study.add(state);
		else if (HOME.test(before) && !PLACE_OF_STUDY.test(before)) home.add(state); else other.add(state);
	}
	return { home: [...home], study: [...study].filter(state => !home.has(state)), other: [...other].filter(state => !home.has(state) && !study.has(state)) };
}

const YEAR_NUMBERS = { first: 1, '1st': 1, i: 1, second: 2, '2nd': 2, ii: 2, third: 3, '3rd': 3, iii: 3, fourth: 4, '4th': 4, iv: 4, fifth: 5, '5th': 5, v: 5, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };
function studyYearIn(text) {
	const named = text.match(/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th)[\s-]+(?:years?|yr)\b(?!\s*(?:ago|old))/i)?.[1] ?? text.match(/\b(?:year|yr)\s*[-:]?\s*([1-5]|i{1,3}|iv|v)\b/i)?.[1];
	if (named) return YEAR_NUMBERS[named.toLowerCase()];
	const semester = text.match(/\b(\d{1,2}|first|second|third|fourth|fifth)(?:st|nd|rd|th)?[\s-]+sem(?:ester)?\b|\bsem(?:ester)?\s*[-:]?\s*(\d{1,2})\b/i);
	const count = semester ? Number(semester[1] ?? semester[2]) || YEAR_NUMBERS[semester[1]?.toLowerCase()] : 0;
	return count >= 1 && count <= 10 ? Math.ceil(count / 2) : undefined;
}

/** Reads applicant facts and preferences from free text. */
export function readGoal(goal) {
	const sentences = sentencesOf(goal), text = sentences.filter(sentence => !isPresentationRequest(sentence)).join('. ');
	if (!text) return { facts: {}, inferred: {}, ambiguous: [], needs: { benefit: null, providers: [], terms: [], openNow: false } };
	const clauses = sentences.filter(sentence => !isPresentationRequest(sentence)).flatMap(sentence => sentence.split(/,(?!\d)|\bbut\b/i)).map(part => part.trim()).filter(Boolean);
	// "Diploma student in Punjab, not SC": what follows the "not" is left out, and what comes before it still counts.
	const affirmed = clause => { const at = clause.search(NEGATED); return at < 0 ? clause : clause.slice(0, at).trim(); };
	const asserted = clauses.map(affirmed).filter(Boolean), own = asserted.join('. ');
	const facts = {}, inferred = {}, ambiguous = [];
	// "I am in Class 12. Find undergraduate scholarships" says who is asking in the first part only.
	const personal = asserted.filter(clause => PERSONAL.test(clause) || !REQUEST.test(clause)), mentioned = levelIn(personal);
	const { level, ambiguous: levels } = mentioned.level || mentioned.ambiguous ? mentioned : levelIn(asserted);
	if (level) facts.educationLevel = level; else if (levels) ambiguous.push({ field: 'educationLevel', values: levels });
	const only = (field, values) => { if (values.length === 1) [facts[field]] = values; else if (values.length > 1) ambiguous.push({ field, values }); };
	const places = placesIn(asserted);
	if (places.home.length) only('state', places.home);
	else if (places.study.length) { if (places.study.length === 1) inferred.state = places.study[0]; else ambiguous.push({ field: 'state', values: places.study }); }
	else only('state', places.other);
	if (places.study.length === 1) inferred.studyState = places.study[0];
	only('casteCategory', categoriesIn(own));
	only('stream', streamsIn(own.replace(/\bscholarships?\b/gi, ' ')));
	if (/\b(?:i\s+am|i['’]?m)\s+(?:a\s+)?(?:girl|wom[ae]n|female|lady)\b|\b(?:girl|wom[ae]n|female|lady)\s+(?:[\w.'-]+\s+){0,3}(?:student|studying|from|applicant|candidate|undergraduate|graduate|scholar)\b|\bmy\s+daughter\b/i.test(own)) facts.gender = 'Female';
	else if (/\b(?:i\s+am|i['’]?m)\s+(?:a\s+)?(?:boy|man|male)\b|\b(?:boy|male)\s+(?:[\w.'-]+\s+){0,3}(?:student|studying|from|applicant|candidate|undergraduate|graduate|scholar)\b|\bmy\s+son\b/i.test(own)) facts.gender = 'Male';
	if (isDisability(own) || /\bvisually\s+impaired\b|\bhearing\s+impaired\b|\bwheelchair\b/i.test(own)) facts.hasDisability = true;
	if (/\bminority\b|\bmuslim\b|\bchristian\b|\bsikh\b|\bbuddhist\b|\bjain\b|\bparsi\b/i.test(own)) facts.isMinority = true;
	const income = readIncome(clauses.join('. '));
	if (typeof income === 'number') facts.familyIncome = income; else if (income) { inferred.familyIncome = income.atMost; inferred.incomeSaid = income.said; }
	const percent = own.match(/\b(\d{2}(?:\.\d+)?)\s*(?:%|per\s?cent\b)/);
	if (percent) facts.percentage = Number(percent[1]);
	const cgpa = own.match(/\bcgpa\b[^\d]{0,12}(\d(?:\.\d+)?|10)\b|\b(\d(?:\.\d+)?)\s*cgpa\b/i);
	if (cgpa) facts.cgpa = Number(cgpa[1] ?? cgpa[2]);
	const age = own.match(/\b(\d{2})\s*(?:years?|yrs?)[\s-]*old\b|\baged?\s+(\d{2})\b/i);
	if (age) facts.age = Number(age[1] ?? age[2]);
	const number = studyYearIn(personal.join('. ') || own);
	if (number) facts.studyYear = number;
	const communities = communitiesIn(own), circumstances = circumstancesIn(own).filter(key => key !== 'national_exam' || /\b(?:qualified|cleared|passed|score)\b/i.test(own));
	if (communities.length) facts.communities = communities;
	if (circumstances.length) facts.circumstances = circumstances;

	const benefit = benefitIn(text);
	const wanted = sentencesOf(goal).filter(sentence => !isPresentationRequest(sentence)).map(affirmed).join('. ');
	const providers = [/\b(?:government|govt|central|state)\b[^.]*\b(?:scholarships?|schemes?|fellowships?|grants?)\b/i.test(wanted) ? 'government' : null,
		/\b(?:universit(?:y|ies)|institution(?:s|al)?|colleges?)\b(?:(?!\b(?:look|find|want|need|seek|for)\w*)[\w\s,&-]){0,30}\b(?:scholarships?|schemes?|fellowships?|grants?)\b/i.test(wanted) ? 'institution' : null,
		/\b(?:private|corporate|compan(?:y|ies)|CSR)\b/i.test(wanted) ? 'company' : null, /\b(?:private|foundations?|trusts?|NGOs?|charit\w+)\b/i.test(wanted) ? 'foundation' : null].filter(Boolean);
	const openNow = /\b(?:currently|presently|still|now)\s+(?:available|open|active|accepting|running)\b|\b(?:open|available|active|apply)\s+(?:right\s+)?now\b|\b(?:active|ongoing|live|latest|current)\s+(?:\w+\s+){0,2}(?:scholarships?|schemes?|opportunities|applications?)\b/i.test(text);
	const words = statesIn(text).reduce((rest, state) => rest.replaceAll(state.toLowerCase(), ' '), text.toLowerCase());
	const terms = [...new Set((words.match(/\p{L}[\p{L}\p{M}'-]{3,}/gu) ?? []).filter(word => !STOP.has(word) && !statesIn(word).length && !streamsIn(word).length && !REQUEST_WORD.test(word)))].slice(0, 8);
	return { facts, inferred, ambiguous, needs: { benefit: benefit === 'Scholarship' ? null : benefit, providers, terms, openNow } };
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const display = (field, value) => field === 'circumstances' ? value.map(key => circumstance(key)?.label ?? key).join(', ') : Array.isArray(value) ? value.join(', ') : formatApplicantValue(field, value);

const given = value => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length);
const PROFILE_STREAMS = { Technology: 'Engineering', Humanities: 'Arts' };
/** The answers a saved profile can lend to a search. One unusable value never discards the others. */
export function readProfile(record) {
	if (!record) return {};
	const stream = record.stream || record.courseStream;
	const source = { ...record, stream: PROFILE_STREAMS[stream] ?? stream, casteCategory: record.casteCategory || record.caste_category, familyIncome: record.familyIncome ?? record.income, state: canonicalState(record.state) };
	const profile = {};
	for (const field of ['educationLevel', 'stream', 'studyYear', 'state', 'gender', 'casteCategory', 'communities', 'familyIncome', 'percentage', 'cgpa', 'hasDisability', 'isMinority', 'circumstances']) {
		if (!given(source[field])) continue;
		const parsed = applicantSchema.shape[field].safeParse(source[field]);
		if (parsed.success && given(parsed.data)) profile[field] = parsed.data;
	}
	return profile;
}

/**
 * Settles who the search is for, strongest source first:
 *   1. a detail the applicant entered in the form;
 *   2. what they wrote, which also replaces a form value that is only their saved profile repeated;
 *   3. their saved profile;
 *   4. a reasonable reading of what they wrote, which is always reported as an assumption.
 * Every disagreement is reported with the value used and the one set aside.
 */
export function understandApplicant({ applicant: form = {}, goal, saved = null, useSavedProfile = true, profileUnavailable = false }) {
	const { facts, inferred, ambiguous, needs } = readGoal(goal), profile = saved ?? {};
	const applicant = Object.fromEntries(Object.entries(form).filter(([, value]) => given(value)));
	const readFromText = [], fromProfile = [], assumed = [], conflicts = [];
	const note = (list, field, value, extra = {}) => list.push({ field, label: FIELD_LABELS[field] ?? 'Community', value, display: display(field, value), ...extra });
	for (const [field, value] of Object.entries(facts)) {
		const entered = applicant[field], known = profile[field];
		if (field === 'communities' || field === 'circumstances') {
			const added = value.filter(item => !(entered ?? []).includes(item));
			if (added.length) { applicant[field] = [...(entered ?? []), ...added]; note(readFromText, field, added); }
		} else if (entered === undefined || !equal(entered, value) && equal(entered, known)) {
			applicant[field] = value;
			note(readFromText, field, value);
			const replaced = entered ?? (useSavedProfile ? known : undefined);
			if (replaced !== undefined && !equal(replaced, value)) conflicts.push({ field, label: FIELD_LABELS[field], source: 'text', used: display(field, value), mentioned: display(field, replaced) });
		} else if (!equal(entered, value)) conflicts.push({ field, label: FIELD_LABELS[field], source: 'form', used: display(field, entered), mentioned: display(field, value) });
	}
	if (useSavedProfile) for (const [field, value] of Object.entries(profile)) {
		if (applicant[field] !== undefined) continue;
		applicant[field] = value;
		note(fromProfile, field, value);
	}
	if (inferred.studyState && applicant.studyState === undefined) applicant.studyState = inferred.studyState;
	const reasons = {
		state: value => `You study in ${value}, so it was used as your home state. Change it if you are from another state.`,
		familyIncome: () => `You gave a limit of ${display('familyIncome', inferred.incomeSaid)}, so results assume an income just within it. Enter the exact amount for a surer answer.`,
	};
	for (const field of Object.keys(reasons)) if (inferred[field] !== undefined && applicant[field] === undefined) {
		applicant[field] = inferred[field];
		note(assumed, field, inferred[field], { reason: reasons[field](inferred[field]) });
	}
	return { applicant, needs, interpretation: { readFromText, fromProfile, assumed, conflicts, ...(profileUnavailable ? { profileUnavailable: true } : {}), ambiguous: ambiguous.filter(item => applicant[item.field] === undefined).map(item => ({ ...item, label: FIELD_LABELS[item.field] })) } };
}

/** A search without both of these returns most of the catalogue, so it is worth one question. */
export function clarificationFor({ applicant, interpretation }) {
	if (applicant.educationLevel || applicant.state) return null;
	return { fields: ['educationLevel', 'state'], message: 'Add your education level or home state so results can be matched to you.',
		ambiguous: interpretation.ambiguous.filter(item => ['educationLevel', 'state'].includes(item.field)) };
}
