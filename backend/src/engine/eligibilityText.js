/**
 * Reads eligibility wording clause by clause.
 *
 * A clause only becomes a requirement when its own wording makes it one. Relaxations,
 * reservations, preferences and "also eligible" notes never restrict anyone, and a
 * condition that cannot be interpreted is returned as something to confirm.
 */
import {
	categoriesIn, communitiesIn, circumstancesIn, isDisability, isMinority, isWomenOnly, levelsInClause, levelsInTitle, statesIn, streamsIn,
} from './eligibilityLexicon.js';

const LAKH = 100000;
const NUMBER = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const CURRENCY = String.raw`(?:rs\.?|₹|inr)`;
const MONEY = new RegExp(String.raw`(${CURRENCY}\s*(?:\/-)?\s*)?${NUMBER}\s*(?:\/-)?\s*(lakhs?|lacs?|crores?)?`, 'giu');

function moneyIn(text) {
	const values = [];
	for (const match of text.matchAll(MONEY)) {
		const base = Number(match[2].replace(/,/g, ''));
		if (!Number.isFinite(base)) continue;
		const unit = match[3]?.toLowerCase();
		if (!match[1] && !unit && base < 10000) continue;
		values.push({ value: Math.round(base * (unit?.startsWith('cr') ? 100 * LAKH : unit ? LAKH : 1)), index: match.index, end: match.index + match[0].length });
	}
	return values;
}

const OPERATORS = [
	['LTE', /\b(?:not|n't|never)\b[^.;₹\d]{0,24}\b(?:more|greater|higher|above|exceed\w*|beyond)\b(?:\s+than)?|\bless\s+than\s+(?:or\s+)?equal\s+to|\bup\s*to\b|\bupto\b|\bwithin\b|\bmaximum\b|≤|<=/i],
	['GTE', /\b(?:not|no)\s+less\s+than\b|\bat\s*least\b|\bminimum\b|≥|>=/i],
	['LT', /\bbelow\b|\b(?:less|lower|lesser)\s+than\b|\bunder\b|</i],
	['GT', /\babove\b|\b(?:more|greater|higher)\s+than\b|\bexceed\w*\b|>/i],
];
/** The comparison wording closest to a number decides its operator, never the whole text. */
function operatorNear(text, from, start, end) {
	const suffix = text.slice(end, end + 28);
	if (/^\s*(?:\/-)?\s*(?:per\s+annum|p\.?a\.?)?\s*(?:or|and|&)\s+(?:less|below)\b/i.test(suffix)) return 'LTE';
	if (/^\s*(?:marks?)?\s*(?:or|and|&)\s+(?:above|more)\b/i.test(suffix)) return 'GTE';
	const before = text.slice(from, start);
	let best = null;
	for (const [operator, pattern] of OPERATORS) {
		const found = [...before.matchAll(new RegExp(pattern.source, 'gi'))].at(-1);
		if (found && (!best || found.index + found[0].length > best.end)) best = { operator, end: found.index + found[0].length };
	}
	return best?.operator ?? null;
}

/** Income bounds stated in English text. */
export function incomeBounds(text) {
	const value = String(text ?? '').normalize('NFKC').replace(/\s+/g, ' ');
	const bounds = [];
	let from = 0;
	for (const money of moneyIn(value)) {
		const lead = value.slice(from, money.index);
		const mention = value.slice(0, money.index).search(/\bincome\b/i);
		const operator = operatorNear(value, from, money.index, money.end);
		// "… income less than 1,00,000: Rs. 3000 per year" is a benefit rate, not a second limit.
		const benefit = /:\s*(?:rs\.?|₹)?\s*$/i.test(lead) || /^\s*(?:\/-)?\s*per\s+month/i.test(value.slice(money.end));
		if (mention >= 0 && operator && !benefit && money.value >= 10000) bounds.push({ operator, value: money.value });
		from = money.end;
	}
	return bounds;
}

const KANNADA_NUMBERS = { 'ಒಂದು': 1, 'ಎರಡು': 2, 'ಮೂರು': 3, 'ನಾಲ್ಕು': 4, 'ಐದು': 5, 'ಆರು': 6, 'ಏಳು': 7, 'ಎಂಟು': 8, 'ಒಂಬತ್ತು': 9, 'ಹತ್ತು': 10 };
/** Income bounds written the way Karnataka's portal titles write them. */
export function kannadaIncomeBounds(text) {
	const bounds = [];
	const pattern = new RegExp(`(\\d+(?:\\.\\d+)?|${Object.keys(KANNADA_NUMBERS).join('|')})\\s*ಲಕ್ಷ(?:ಕ್ಕೂ|ಕ್ಕಿಂತ)\\s*(ಕಡಿಮೆ|ಹೆಚ್ಚು)`, 'gu');
	for (const match of String(text ?? '').normalize('NFC').matchAll(pattern)) {
		const amount = KANNADA_NUMBERS[match[1]] ?? Number(match[1]);
		bounds.push({ operator: match[2] === 'ಕಡಿಮೆ' ? 'LT' : 'GT', value: Math.round(amount * LAKH) });
	}
	return bounds;
}

const FAMILY_CIRCUMSTANCES = new Set(['construction_worker', 'beedi_cine_mine_worker', 'defence_family', 'police_martyr', 'railway_family', 'orphan_or_parent_loss', 'freedom_fighter', 'farm_labourer', 'farmer', 'weaver', 'transport_worker', 'fisher', 'sanitation_worker', 'hiv_leprosy', 'transgender']);

const RELAXED = /\brelax\w*|\badditional\b[^.]*%|\bpreference\b|\bpriority\b|\breserv(?:ed|ation)\b|\bearmarked\b|\balso\s+(?:be\s+)?eligible\b|\bconcession\s+of\b/i;
const EXCLUDED = /\b(?:should|must|shall|does)\s+not\s+(?!(?:be\s+)?(?:more|exceed|less|greater|above|higher|beyond|considered))\w|\bnot\s+(?:be\s+)?(?:eligible|entitled|applicable|allowed|qualify)\b|\bcan\s*not\b|\bcannot\b|\bineligible\b|\bwill\s+not\b|\bnot\s+(?:avail|receive)\w*|\bnot\s+be\s+(?:avail|receiv)\w*/i;
const RENEWAL = /\bfor\s+(?:the\s+)?(?:continuation|renewal)\b|\brenewal\s+of\b/i;
const OTHER_SCHEME = /\bsimilar\s+scheme|\b(?:shall\s+be|also)\s+eligible\s+for\s+the\s+post[\s-]*matric\b/i;
const REQUIREMENT = /\b(?:students?|candidates?|applicants?|beneficiar\w+|trainees?|scholars?|child|projects?)\b[^.]*\b(?:should|must|needs?\s+to|only|have\s+to)\b|\bonly\b[^.]*\b(?:students?|candidates?|applicants?)\b|\bneed\s+to\b|^\W*(?:\w{1,3}[.)]\s*)?only\b/i;
const PROCEDURAL = /\bpass\w*\s+(?:the\s+)?(?:SSC|matric|10th|class\s+X\b)(?!.*\b(?:from|only)\b)|\bcertificates?\b|\bdocuments?\b|\battend(?:ance|ed)\b|\brenew\w*|\bavail\w*|\bother\s+(?:scholarship|stipend)|\banother\b|\bbank\b|\baadhaa?r\b|\bportal\b|\bapplication\b|\binstal+ments?\b|\bsiblings?\b|\bchild(?:ren)?\b[^.]*\b(?:per|same|family|parents?)\b|\bchildren\s+of\s+the\s+applicant|\bchild\s+from\b|\bpromoted\b|\bfail(?:s|ed|ure)?\b|\bgap\b|\bcentrali[sz]ed\b|\bCAP\b|\bbonafide\b|\bnationality\b|\bindian\s+(?:citizen|national)|\bfull[\s-]*time\b|\bregular\b|\bcorrespondence\b|\bdistance\b|\bas\s+per\s+(?:the\s+)?GR\b|\bmerit\s+list\b|\binter-?se\b|\bslots?\b|\baptitude\b|\bnumber\s+of\s+(?:PG\s+)?scholarships?\b|\bamount\b|\brefund\b|\bprovid(?:ed|es)\b|\bcourses?\s+(?:approved|must be approved|by GR|from GR)\b|\bcourses?\s+are\s+allowed\b|\battempt\b|\bsemester\b|\bsuspended\b|\bduration\b|\bguidelines?\b|\bdisburse\w*|\bvide\b|\bpara\b/i;

const EXAMS = [
	['PG', /\bpost[\s-]*graduat/i], ['UG', /\bgraduat|\bbachelor|\bundergraduate\s+(?:CGPA|marks|degree)/i],
	['Class 12', /\b12(?:th)?\b|\bXII(?:th)?\b|\bHSC\b|\bintermediate\b|\bhigher\s+secondary\b/i],
	['Class 10', /\b10(?:th)?\b(?!\s*(?:months|%))|\bclass\s+X\b|\bSSC\b|\bmatric\b|\bmadhyamik\b|\bsecondary\s+school\b/i],
];

function marksIn(text) {
	if (/\battendance\b|\bdisabilit|\bdisabled\b/i.test(text)) return [];
	if (!/\bmarks?\b|\bper\s*cent\b|\bsecur\w*|\bscore\w*|\bexam\w*|\bstd\b|\bstandard\b|\bclass\b|\bpassed\b/i.test(text)) return [];
	const values = [];
	let from = 0;
	for (const match of text.matchAll(/(\d{2}(?:\.\d+)?)\s*(?:%|per\s*cent\b)/gi)) {
		values.push({ operator: { GT: 'GT' }[operatorNear(text, from, match.index, match.index + match[0].length)] ?? 'GTE', value: Number(match[1]) });
		from = match.index + match[0].length;
	}
	return values;
}

const YEAR = /\b(?:first|1st)[\s-]+year\b/i;
/** Wording that says the applicant must be in the first year now, rather than mentioning a first year in passing. */
const FIRST_YEAR_ONLY = /\bonly\s+to\s+(?:1st|first)|\b(?:admitted|enrol\w*|currently|studying|student\s+of|students?\s+in)\b[^.,]{0,40}\b(?:first|1st)[\s-]+year|\b(?:first|1st)[\s-]+year\s+(?:students?|PG|post|under|UG)/i;
const membership = /\bbelong\w*\b|\bcategory\s+shall\b|\bstudents?\s+from\b|\bopen\s+(?:only\s+)?(?:to|for)\b|\b(?:applicants?|candidates?)\s+must\s+be\s+from\b|\bonly\s+(?:for|to)\b|\bthose\b|\bexclusively\b/i;

/** The disability of a serving parent or spouse, not of the student. */
const DISABLED_IN_SERVICE = /\bdisabled\s+(?:in\s+(?:action|service)|while\s+on\s+duty)\b|\battributable\s+to\s+(?:military|service)\b/i;
/** Ends a list of courses without closing it, so the courses named are examples. */
const OPEN_COURSE_LIST = /\betc\b|\bany\s+discipline\b|\bany\s+stream\b|\bor\s+(?:other\s+)?higher\s+education\s+courses?\b/i;

/** Interprets one clause. `kind` tells the caller how to present the original wording. */
export function readClause(raw) {
	const text = String(raw ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
	const result = { kind: 'unrecognised', criteria: [], confirm: [], loosens: [] };
	if (/\bno\s+(?:family\s+)?income\s+(?:limit|criteria|ceiling|bar)|\bincome\s+limit\s+(?:is\s+)?not\s+applicable/i.test(text)) return { ...result, kind: 'requirement', loosens: ['familyIncome'] };
	if (OTHER_SCHEME.test(text) || RENEWAL.test(text)) return { ...result, kind: 'procedural' };
	if (/\bincome\b[^.]*\bshall\s+not\s+apply\b/i.test(text)) return { ...result, kind: 'relaxation', loosens: ['familyIncome'] };
	if (/\bbelow\s+\d{2}\s*%[^.]*\b(?:applicable|eligible|allowed)/i.test(text)) return { ...result, kind: 'relaxation', loosens: ['percentage'] };
	if (RELAXED.test(text)) return { ...result, kind: 'relaxation', loosens: /\brelax|\bconcession|\badditional\b/i.test(text) && /\bmarks\b|\d\s*%/i.test(text) ? ['percentage', 'cgpa'] : /\bincome\b/i.test(text) && /\brelax|\bexempt|\balso\b/i.test(text) ? ['familyIncome'] : [] };

	if (EXCLUDED.test(text)) return { ...result, kind: 'exclusion' };
	const add = (field, operator, value, extra) => result.criteria.push({ field, operator, value, ...extra });

	for (const bound of incomeBounds(text)) add('familyIncome', bound.operator, bound.value);
	const marks = marksIn(text);
	if (marks.length === 1) {
		// "The qualifying exam" differs by course when several are named, so none of them can be singled out.
		const exams = EXAMS.filter(([, pattern]) => pattern.test(text.replace(/\bpost[\s-]*matric\b/gi, ' ')));
		const exam = (exams.length > 1 || /\bmaster/i.test(text)) && /\bqualifying\s+exam|\bminimum\s+educational\s+qualification/i.test(text) ? null : exams[0]?.[0];
		add('percentage', marks[0].operator, marks[0].value, exam ? { exam } : {});
	} else if (marks.length > 1) result.confirm.push('marks');
	const cgpa = text.match(/(\d(?:\.\d+)?)\s*(?:or|and)\s+above\b[^.]*\bCGPA\b|\bCGPA\b[^.\d]*(\d(?:\.\d+)?)\b/i);
	if (cgpa && !/\bOR\b/.test(text)) add('cgpa', 'GTE', Number(cgpa[1] ?? cgpa[2]));
	else if (cgpa) result.confirm.push('marks');

	if (/\b(?:residents?|domicile|domiciled|native|residing)\b|\bbelongs?\s+to\b|\bsituated\s+within\b/i.test(text)) {
		const states = statesIn(text);
		if (states.length) add('state', 'IN', states);
	}
	const categories = categoriesIn(text), communities = communitiesIn(text);
	if (/\badmission\b[^.]*\bgeneral\s+category\b/i.test(text)) result.confirm.push('general_seat');
	else if ((categories.length || communities.length) && membership.test(text) && !/^for\b/i.test(text)) {
		// "… a Scheduled Caste, … or a traditional artisan" also admits people by occupation, whatever their category.
		add('casteCategory', 'IN', categories, { communities, ...(/,[^.]*\bor\s+(?:an?\s+)?(?:traditional\s+)?(?:artisans?|labou?rers?)\b/i.test(text) ? { alternative: true } : {}) });
	}
	if (isWomenOnly(text) && !/\bany\s+number\b|\bper\s+family\b|\bboys?\b|\bparents?\b|\bamount\b|(?:\brs\.?|₹)\s*\d/i.test(text) && /\bcandidates?\b|\bstudents?\b|\bonly\b|\bapplicants?\b/i.test(text)) add('gender', 'EQ', 'Female');
	if (isDisability(text) && !DISABLED_IN_SERVICE.test(text) && !/\bparents?\b|\babove\s+80\b/i.test(text)) {
		add('hasDisability', 'EQ', true);
		const percent = text.match(/not\s+less\s+than\s+(\d{2})\s*%/i);
		if (percent) result.minDisabilityPercent = Number(percent[1]);
	}
	if (isMinority(text) && membership.test(text)) add('isMinority', 'EQ', true);
	const levels = levelsInClause(text);
	if (levels.length) add('educationLevel', 'IN', levels);
	if (YEAR.test(text) && FIRST_YEAR_ONLY.test(text)) {
		add('studyYear', 'IN', /\bsecond\s+year\b[^.]*\blateral\b|\blateral\b/i.test(text) ? [1, 2] : [1], { lateral: /\blateral\b/i.test(text) });
	}
	const streams = streamsIn(text);
	if (streams.length > 1) {
		if (/\bonly\s+applicable\s+for\b|\bstudying\s+in\b|\btaken\s+admission\s+for\b|\bpursuing\b|\bprogram(?:me)?s?\s+viz\b/i.test(text) && !OPEN_COURSE_LIST.test(text)) add('stream', 'IN', streams);
	}
	const age = text.match(/\bbelow\s+(?:the\s+age\s+of\s+)?(\d{2})\s*years?\b/i), range = text.match(/\bage\b[^.\d]*(\d{1,2})\s*(?:to|-)\s*(\d{1,2})\s*years?/i);
	if (range) { add('age', 'GTE', Number(range[1])); add('age', 'LTE', Number(range[2])); }
	else if (age) add('age', 'LT', Number(age[1]));

	// Course and school types are too often mentioned in passing to restrict anyone here; titles decide those.
	const circumstances = circumstancesIn(text).filter(key => FAMILY_CIRCUMSTANCES.has(key) || (key === 'national_exam' && /\bvalid\b|\bscore\b|\bqualified\b/i.test(text)));
	if (circumstances.length) result.circumstances = circumstances;
	if (/\bnotified\s+institut/i.test(text)) result.confirm.push('notified_institution');
	if (/\bpercentile\b/i.test(text)) result.confirm.push('percentile');
	if (result.criteria.length || result.circumstances || result.confirm.length) result.kind = 'requirement';
	else if (PROCEDURAL.test(text) || !REQUIREMENT.test(text) || /\b(?:shall|will|would)\s+(?:be|continue|have)\b/i.test(text) || text.endsWith(':')) result.kind = 'procedural';
	return result;
}

const HEADING = /^[ \t]*(?:#{1,6}[ \t]*)?(?:\(?(?:\d{1,2}(?:\.\d{1,2})*|[ivx]{1,4}|[A-Z])[.)]?[ \t]+|\*{0,2})?(?:TERMS AND CONDITIONS:[ \t]*(?:\([ivx]+\)[ \t]*)?)?(?:[A-Z][\w-]*[ \t]+){0,3}?(?:ELIGIBILITY|Eligibility|eligibility)\b[^\n]{0,110}$/gmu;
const NEXT_HEADING = /^[ \t]*(?:(?:\d{1,2}(?:\.0)?|[A-Z])[.)]?[ \t]+[‘'“(]?(?![^\n]*ELIGIB)[A-Z][A-Z ’'&/-]{7,}|#{1,6}[ \t]+\S|(?:\(?(?:\d{1,2}(?:\.0)?|[ivx]{1,4})[.)]?[ \t]+)?(?:NUMBER OF|AMOUNT|SCHOLARSHIP AMOUNT|RATE|VALUE|SELECTION|DOCUMENTS?|RENEWAL|HOW TO|MODE OF|PROCEDURE|DURATION|BENEFITS?|TENURE|FINANCIAL|DISBURS\w*|MONITORING|Documents? Required|Renewal|Selection|How to|Amount of|Rate of|Value of|Number of|Quantum|Duration of|Procedure|Slots|Entitlements|Frequently)\b)/gmu;

/** Eligibility sections of a stored official document, with offsets into its text. */
export function eligibilitySections(text, { maxLength = 5000 } = {}) {
	const source = String(text ?? ''), sections = [];
	for (const match of source.matchAll(HEADING)) {
		if (/!\[|https?:|\bdetails\b/i.test(match[0])) continue;
		const start = match.index + match[0].length;
		NEXT_HEADING.lastIndex = start + 1;
		const next = NEXT_HEADING.exec(source);
		const end = Math.min(next?.index ?? source.length, start + maxLength);
		const body = source.slice(start, end);
		if (/\.{4,}|(?:^|\n)\s*\d+(?:\.\d+)*\s+[A-Z][^\n]{3,80}\s\d{1,3}\s*(?=\n)/.test(body.slice(0, 300)) || body.trim().length < 40) continue;
		if (sections.some(section => start < section.end)) continue;
		sections.push({ start, end, heading: match[0] });
	}
	// A real Markdown or numbered "Eligibility" heading outranks an incidental line that mentions it.
	const plain = ({ heading }) => /^[ \t]*(?:#{1,6}[ \t]*|\(?[\divx.]{1,5}[.)]?[ \t]+)?eligibility(?:[ \t]+(?:criteria|conditions?|for[ \t]+scholarship))?[ \t]*:?[ \t]*$/i.test(heading) ? 1 : 0;
	const weight = ({ start, end }) => (source.slice(start, end).match(/\bincome\b|\bdomicile\b|\bresident\b|\badmitted\b|\bpursuing\b|\bbelong|\bmarks\b|\bstudents?\b|\bcandidates?\b|\bapplicants?\b/gi) || []).length;
	return sections.sort((a, b) => plain(b) - plain(a) || weight(b) - weight(a) || a.start - b.start).slice(0, 1);
}

const BULLET = /\n\s*(?=(?:[-•*▪➢]|\(?(?:\d{1,2}|[ivx]{1,4}|[a-z])\s?[.)])\s*\S)|\n\s*\n/gu;
const SENTENCE = /(?<!\b(?:Rs|RS|No|Dr|Govt|viz|etc|Sr|Jr|St|equiv|i\.e|e\.g|B|M|Ph|D))[.;]\s+(?=[A-Z(“"])|\bAND\b(?=\s+\d?\)?\s*[A-Z\n])/gu;

/** Splits a section into clauses whose offsets still point into the original text. */
export function splitClauses(text, offset = 0) {
	const clauses = [];
	const push = (start, end) => {
		const raw = text.slice(start, end), lead = raw.length - raw.trimStart().length, quote = raw.trim();
		if (quote.length >= 8 && /\p{L}{3}/u.test(quote)) clauses.push({ quote, start: offset + start + lead, end: offset + start + lead + quote.length });
	};
	const cut = (pattern, start, end, next) => {
		let from = start;
		for (const match of text.slice(start, end).matchAll(pattern)) { next(from, start + match.index + 1); from = start + match.index + match[0].length; }
		next(from, end);
	};
	cut(BULLET, 0, text.length, (start, end) => cut(SENTENCE, start, end, push));
	return clauses;
}

/** Reads clauses in order, honouring "following are not eligible" lists, alternatives and level headings. */
export function readClauses(clauses, source = null) {
	const items = [];
	let excluding = false, scope = null, track = null, pendingOr = false;
	clauses.forEach((clause, index) => {
		const text = clause.quote.normalize('NFKC').replace(/\s+/g, ' ').trim();
		if (/^\W*or\W*$/i.test(text)) { pendingOr = true; return; }
		const heading = text.endsWith(':') && text.length < 60;
		if (/\bfollowing\b[^.]*\bnot\s+(?:be\s+)?eligible\b/i.test(text)) { excluding = true; items.push({ ...clause, text, read: readClause(text), kind: 'exclusion' }); return; }
		if (heading) {
			excluding = false;
			const levels = levelsInTitle(text);
			if (levels.length) { scope = levels; items.push({ ...clause, text, kind: 'level_heading', levels }); return; }
			if (/^courses?:$/i.test(text)) scope = null;
		}
		// "Component 2: Pre-Matric scholarship for children of …" names a separate award with its own audience.
		if (text.length < 160 && /^component\s+\d\s*:[^.]*\bscholarships?\s+for\b/i.test(text)) { track = text; items.push({ ...clause, text, kind: 'procedural', track }); return; }
		if (text.length < 70 && /\b(?:general|special|regular|merit)\s+scholarships?\b(?!\s+(?:is|are|will|shall))/i.test(text)) track = text;
		const read = readClause(text);
		const previous = clauses[index - 1];
		const gap = source && previous?.end != null ? source.slice(previous.end, clause.start) : '';
		const joined = pendingOr || /^\(?or\b/i.test(text) || /\bOR\W*$/.test(previous?.quote ?? '') || /\bOR\b/.test(gap);
		pendingOr = false;
		const item = { ...clause, text, read, kind: excluding ? 'exclusion' : read.kind, ...(scope ? { scope } : {}), ...(track ? { track } : {}) };
		if (excluding) item.read = { ...read, criteria: [], confirm: [], circumstances: undefined, loosens: [] };
		const earlier = items.at(-1)?.read?.criteria.find(criterion => criterion.field === 'studyYear');
		if (joined && earlier && /\bsecond\s+year\b[^.]*\blateral\b/i.test(text) && !read.criteria.length) {
			// "OR second year through lateral entry" widens the year already stated and nothing else.
			earlier.value = [1, 2]; earlier.lateral = true;
			item.kind = 'procedural';
		} else if (joined && items.length) { item.alternative = true; items.at(-1).alternative = true; }
		items.push(item);
	});
	// Level headings only scope what follows them when the document really is split by level.
	if (items.filter(item => item.kind === 'level_heading').length < 2) for (const item of items) delete item.scope;
	return items;
}
