/**
 * Shared vocabulary for reading who a scholarship is for, and who an applicant is.
 *
 * Everything here is a general term used by Indian scholarship portals in English
 * or Kannada (Karnataka's portal publishes titles only in Kannada). Nothing refers
 * to an individual scheme.
 */
import { STATE_ALIASES } from './stateVocabulary.js';

export const LEVELS = ['Class 10', 'Class 12', 'Diploma', 'UG', 'PG', 'PhD'];
const POST_MATRIC = ['Class 12', 'Diploma', 'UG', 'PG', 'PhD'];
const HIGHER = ['Diploma', 'UG', 'PG', 'PhD'];

const titleCase = value => value.replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(And|Of)\b/g, w => w.toLowerCase());
export const STATES = [...new Set(Object.values(STATE_ALIASES))].map(titleCase).sort();
export const REGIONS = {
	'North Eastern Region': ['Arunachal Pradesh', 'Assam', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Sikkim', 'Tripura'],
	'Jammu & Kashmir and Ladakh': ['Jammu and Kashmir', 'Ladakh'],
};
const REGION_PATTERNS = [
	[/\bNER\b|\bnorth[\s-]*east(?:ern)?\b/i, 'North Eastern Region'],
	[/\bjammu\s*(?:&|and|,)?\s*kashmir\s*(?:&|and|,)\s*ladakh\b|\bJ\s*&\s*K\s*(?:&|and|,)\s*ladakh\b/i, 'Jammu & Kashmir and Ladakh'],
];

/** Canonical state names mentioned in text; regions expand to their member states. */
export function statesIn(text) {
	const value = String(text ?? '').normalize('NFKC');
	const found = new Set();
	for (const [pattern, region] of REGION_PATTERNS) if (pattern.test(value)) for (const state of REGIONS[region]) found.add(state);
	const plain = value.toLowerCase().replace(/\bassam\s+rifles\b/g, ' ').replace(/&/g, ' and ').replace(/\s+/g, ' ');
	for (const state of STATES) if (new RegExp(`\\b${state.toLowerCase()}\\b`).test(plain)) found.add(state);
	if (/\borissa\b/.test(plain)) found.add('Odisha');
	if (/\bJ\s*&\s*K\b/.test(value)) found.add('Jammu and Kashmir');
	return [...found];
}

/** The region an official title limits a scheme to, as the catalogue records it. Null when the title names none. */
export function regionInTitle(title) {
	const text = String(title ?? '');
	if (/\bout\s*side\b/i.test(text)) return null;
	const states = statesIn(text);
	const region = Object.keys(REGIONS).find(name => REGIONS[name].length === states.length && REGIONS[name].every(state => states.includes(state)));
	return region ?? (states.length === 1 ? states[0] : null);
}

/** States covered by a catalogue `state` value. `null` means open to all India. */
export function statesForScope(value) {
	const text = String(value ?? '').trim();
	if (!text || /^(all india|national|any|all|pan[\s-]?india)$/i.test(text)) return null;
	const key = text.toLowerCase();
	if (Object.hasOwn(STATE_ALIASES, key)) return [titleCase(STATE_ALIASES[key])];
	const found = statesIn(text);
	return found.length ? found : [text];
}

/** Every stored `state` value that covers one state: its name, its codes and the regions it belongs to. */
export function stateSpellings(value) {
	const states = statesForScope(value) ?? [];
	const codes = Object.entries(STATE_ALIASES).filter(([, name]) => states.includes(titleCase(name))).flatMap(([alias]) => alias.length <= 3 ? [alias.toUpperCase()] : [titleCase(alias)]);
	return [...new Set([String(value).trim(), ...states, ...codes, ...Object.keys(REGIONS).filter(region => states.some(state => REGIONS[region].includes(state)))])];
}

export function canonicalState(value) {
	const scope = statesForScope(value);
	return scope?.length === 1 ? scope[0] : null;
}

const CATEGORY_PATTERNS = [
	['SC', /\b[Ss]cheduled?\s+[Cc]astes?\b|\bSCHEDULED?\s+CASTES?\b|(?<![BM]\.?\s?)\bS[Cc]s?\b|ಪರಿಶಿಷ್ಟ\s*ಜಾತಿ/u],
	['ST', /\bscheduled?\s+tribes?\b|\bST[s]?\b|\btribal\b|ಪರಿಶಿಷ್ಟ\s*ಪಂಗಡ/iu],
	['OBC', /\bother\s+backwards?\s+class(?:es)?\b|\bOBCs?\b|ಹಿಂದುಳಿದ\s*ವರ್ಗ/iu],
	['EWS', /\beconomically\s+weaker\s+sections?\b|\bEWS\b/i],
	['General', /\b(?:general|unreserved|open)\s+(?:category|caste)\b(?!\s*\(\s*economically)|\bgeneral\s+(?:pre|post)[\s-]*matric/i],
];
const COMMUNITY_PATTERNS = [
	['VJNT', /\bVJ\s*(?:&|\/)?\s*NT\b|\bvimukta\s+jati/i],
	['SBC', /\bSBC\b|\bspecial\s+backward\s+class/i],
	['SEBC', /\bSEBC\b|\bsocially\s+and\s+educationally\s+backward/i],
	['EBC', /\bEBCs?\b|\beconomically\s+backward\s+class/i],
	['DNT', /\bDNTs?\b|\bde-?notified|\b(?:semi-?)?nomadic\b|ಅಲೆಮಾರಿ/iu],
	['Navbouddha', /\bnav[\s-]?bou?ddha?\b|\bneo[\s-]?buddhist/i],
];
const listed = (patterns, text) => patterns.filter(([, pattern]) => pattern.test(text)).map(([value]) => value);
const withoutExceptions = text => String(text ?? '').normalize('NFKC')
	.replace(/\([^)]*(?:ಹೊರತುಪಡಿಸಿ|\bnot\s+covered\s+under\b|\bexcept(?:ing)?\b|\bexcluding\b|\bother than\b)[^)]*\)/giu, ' ')
	.replace(/\baffected\s+(?:due\s+to|by)\b[^.;]*?\breservation\b/gi, ' ');

/** Reservation categories named in text. The caller decides whether a mention is a restriction. */
export const categoriesIn = text => listed(CATEGORY_PATTERNS, withoutExceptions(text).replace(/\bcategory\s*-?\s*1\b/gi, ' '));
export const communitiesIn = text => listed(COMMUNITY_PATTERNS, withoutExceptions(text));

export const isWomenOnly = text => /\b(?:girls?|wom[ae]n|females?)\b|ವಿದ್ಯಾರ್ಥಿನಿ|ಹೆಣ್ಣು\s*ಮಕ್ಕಳ|ಮಹಿಳಾ/iu.test(text);
export const isDisability = text => /\b(?:specially|differently)[\s-]*abled\b|\bdisabilit(?:y|ies)\b|\bdivyang|\bPwDs?\b|\bdisabled\b|ವಿಕಲಚೇತನ/iu.test(text);
export const isMinority = text => /\bminorit(?:y|ies)\b|ಅಲ್ಪಸಂಖ್ಯಾತ/iu.test(text);

const NUMBER_RANGE = /(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:-|–|&|to|and|or|ಮತ್ತು|ರಿಂದ)\s*(\d{1,2})/u;
function schoolLevels(text) {
	const value = text.replace(/ರವರೆಗಿನ|ನೇ/gu, ' ');
	const near = value.match(new RegExp(`(?:class(?:es)?|std|standard|ತರಗತಿ)\\s*${NUMBER_RANGE.source}`, 'iu'))
		|| value.match(new RegExp(`${NUMBER_RANGE.source}\\s*(?:st|nd|rd|th)?\\s*(?:class|std|standard|ತರಗತಿ)`, 'iu'))
		|| value.match(/\b(11|12|10|9)\s*(?:th)?\s*(?:class|std|standard|ತರಗತಿ)/iu);
	if (!near) return [];
	const numbers = near.slice(1).filter(Boolean).map(Number).filter(number => number >= 1 && number <= 12);
	if (!numbers.length) return [];
	const levels = [];
	if (Math.min(...numbers) <= 10) levels.push('Class 10');
	if (Math.max(...numbers) >= 11) levels.push('Class 12');
	return levels;
}

/** Levels a scheme title says it is for. Empty means the title does not say. */
export function levelsInTitle(raw) {
	const text = String(raw ?? '').normalize('NFKC');
	if (/\bpre[\s-]*matric\b|ಮೆಟ್ರಿಕ್\s*ಪೂರ್ವ/iu.test(text)) return ['Class 10'];
	const school = schoolLevels(text);
	if (school.length) return school;
	const found = new Set();
	const add = (pattern, ...levels) => { if (pattern.test(text)) levels.forEach(level => found.add(level)); };
	add(/\bpost[\s-]*doctoral\b|\bdoctoral\b|\bph\.?\s*d\b|\bpi\s*h\s*d\b|ಪಿ\s*ಎಚ್\s*ಡಿ|\bJRF\b|\bSRF\b|\bresearch\s+(?:fellowships?|adhichatra|level)\b/iu, 'PhD');
	add(/\bpost[\s-]*graduates?\b|\bPG\b|\bPGS\b|\bGATE\b|\bGPAT\b|\bMBA\b|\bMCA\b|\bmaster'?s\b|ಉನ್ನತ\s*ಪದವಿ|ಸ್ನಾತಕೋತ್ತರ/iu, 'PG');
	add(/\bunder[\s-]*graduates?\b|\bundergrad\b|\bUG\b|\btechnical\s+degree\b|\bpursuing\s+degree\s*,|(?<!ಉನ್ನತ\s?)ಪದವಿ/iu, 'UG');
	add(/\bdiploma\b|\bpolytechnic\b|ಡಿಪ್ಲೋಮಾ/iu, 'Diploma');
	add(/\bjunior\s+(?:college|level)\b|\bintermediate\b|\bhigh(?:er)?\s+(?:school|secondary)\b/i, 'Class 12');
	if (found.size) return LEVELS.filter(level => found.has(level));
	if (/\bpost[\s-]*matric\b|ಮೆಟ್ರಿಕ್\s*ನಂತರ/iu.test(text)) return [...POST_MATRIC];
	if (/\b(?:in|of)\s+schools?\b/i.test(text)) return ['Class 10', 'Class 12'];
	if (/\bcollege\s+and\s+university\s+students\b/i.test(text)) return ['UG', 'PG'];
	if (/\bin\s+colleges?\b|\bhigher\b[\s\w]*\b(?:education|professional\s+courses?)\b|\bprofessional\s+courses?\b|ವೃತ್ತಿಪರ|ತಾಂತ್ರಿಕ\s*(?:ಮತ್ತು|,)[^|]*(?:ಕೋರ್ಸ್|ಶಿಕ್ಷಣ)/iu.test(text)) return [...HIGHER];
	return [];
}

const CURRENT_STUDY = /\b(?:admitted|admission|admit|pursu\w+|stud(?:y|ying)|enrol\w*|who are in|undergoing|accept(?:ed|ance))\b/i;
/** Levels an eligibility sentence says the applicant must currently be studying. */
export function levelsInClause(raw) {
	const text = String(raw ?? '').normalize('NFKC').replace(/\bin\s+other\s+words\b.*$|\band\s+not\b.*$/i, ' ');
	const found = new Set();
	if (/\bmust\s+be\s+a\s+graduate\b/i.test(text)) return ['PG'];
	if (/\bmust\s+be\s+(?:a\s+)?post[\s-]*graduate\b/i.test(text)) return ['PhD'];
	if (/\ball\s+recogni[sz]ed\s+post[\s-]*matric/i.test(text)) return [...POST_MATRIC];
	const study = text.replace(/\b(?:passed|passing|cleared|completed|acquired|awarded|obtained|secured?|after)\b[^,;.]*?(?=\band\b|\bwho\b|[,;.]|$)/gi, ' ');
	const classes = study.match(/\b(?:students?\s+of|studying\s+in|admission\s+in)\s+class(?:es)?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*(?:-|–|to|or|and|&)\s*(?:class\s+)?(\d{1,2})(?:st|nd|rd|th)?)?/i)?.slice(1).filter(Boolean).map(Number);
	if (classes?.every(number => number >= 1 && number <= 12)) return LEVELS.filter(level => level === 'Class 10' && classes.some(number => number <= 10) || level === 'Class 12' && classes.some(number => number > 10));
	if (!CURRENT_STUDY.test(study) && !/\bcan\s+apply\b/i.test(study)) return [];
	if (/\b11th?\b|\b12th\b|\bXI\b|\bintermediate\b|\b10\s*\+\s*2\b/i.test(study)) found.add('Class 12');
	if (/\bpost[\s-]*graduat\w*|\bPG\b|\bmaster(?:['’]?s)*\b/i.test(study)) found.add('PG');
	if (/\bunder[\s-]*graduat\w*|\bUG\b|(?<!post[\s-]?)\bgraduation\b|(?<!PG |doctoral |post graduation )\bdegree\s*(?:level|\/|,)|\bdegree\s+(?:courses?|programmes?)|\bdegrees\s*,|\bgeneral\s+degree\b|\bgraduate\s*,/i.test(study.replace(/\bpost[\s-]*graduat\w*(?:\s+degree)?|\bPG\s+degree/gi, ' '))) found.add('UG');
	if (/\bdiploma\b/i.test(study)) found.add('Diploma');
	if (/\bph\.?\s*d\b|\bdoctoral\b|\bjunior\s+research\s+fellowship\b/i.test(study)) found.add('PhD');
	if (!found.size && /\bpost[\s-]*matric\b/i.test(study)) return [...POST_MATRIC];
	return LEVELS.filter(level => found.has(level));
}

const STREAMS = [
	['Engineering', /\bengineering\b|\bb\.?\s?tech\b|\bm\.?\s?tech\b|\bb\.\s?e\b\.?(?!\s*ed)|\bbe\s*(?:\/|\(|,)\s*(?:b\.?\s?tech|hons)|\bm\.?e\.(?=\W|$)|\btechnology\b/i],
	['Medical', /\bmedic(?:al|ine)\b|\bMBBS\b|\bBDS\b|\bdental\b|\bnursing\b|ವೈದ್ಯಕೀಯ/iu],
	['Ayush', /\bAYUSH\b|\bBAMS\b|\bBHMS\b|\bBUMS\b|ಆಯು[ಷಶ]್/iu],
	['Agriculture', /\bagricultur\w*|\bICAR\b|\bveterinary\b|\bhorticulture\b/i],
	['Pharmacy', /\bpharma(?:cy)?\b/i],
	['Architecture', /\barchitecture\b/i],
	['Management', /\bBBA\b|\bBMS\b|\bMBA\b|\bmanagement\s+(?:course|studies|degree)/i],
	['Computer Applications', /\bBCA\b|\bMCA\b|\bcomputer\s+applications?\b/i],
	['Law', /\blaw\b|\bLL\.?B\b/i],
	['Design', /\bdesign\b(?!ated)/i],
	['Arts', /\b[Aa]rts\b|\bB\.?\s?A\b|\bM\.?\s?A\b|\b[Hh]umanities\b/],
	['Commerce', /\bcommerce\b|\bB\.?\s?com\b|\bM\.?\s?com\b/i],
	['Science', /\bB\.?\s?sc\b(?!\s*\.?\s*nursing)|\bM\.?\s?sc\b|\bscience\b(?!s?\s+and\s+tech)|\b(?:natural|basic|pure|physical|life)\s+(?:(?:and|&)\s+\w+\s+)?sciences\b|\bmathematics\b|\bphysics\b/i],
	['Education', /\bB\.?\s?ed\b|\bM\.?\s?ed\b/i],
];
export const STREAM_NAMES = [...STREAMS.map(([name]) => name), 'Other'];
export const TECHNICAL = ['Engineering', 'Pharmacy', 'Architecture', 'Management', 'Computer Applications', 'Design'];
const PROFESSIONAL = [...TECHNICAL, 'Medical', 'Ayush', 'Agriculture', 'Law'];

export const streamsIn = text => listed(STREAMS, String(text ?? '').normalize('NFKC'));

/** Courses a title restricts itself to; empty when it names none. */
export function streamsInTitle(raw) {
	const text = String(raw ?? '').normalize('NFKC');
	const named = streamsIn(text.replace(/\bacademic\s+skills\b/gi, ' ')).filter(name => !['Education', 'Law'].includes(name));
	if (/\btechnical\s+(?:degree|diploma)\b|ತಾಂತ್ರಿಕ(?=[^|]*ಕೋರ್ಸ್)/iu.test(text)) return [...new Set([...TECHNICAL, ...named])];
	if (named.length) return named;
	return /\bprofessional\s+courses?\b|ವೃತ್ತಿಪರ/iu.test(text) ? [...PROFESSIONAL] : [];
}

/** 'match' | 'mismatch' | 'unknown'. Broad or unlisted course names never contradict. */
export function compareStream(applicant, required) {
	const value = String(applicant ?? '').trim();
	if (!value) return 'unknown';
	const own = /^technology$/i.test(value) ? ['Engineering'] : /^humanities$/i.test(value) ? ['Arts'] : STREAM_NAMES.includes(value) ? [value] : streamsIn(value);
	if (!own.length || own.includes('Other')) return 'unknown';
	if (own.some(name => required.includes(name))) return 'match';
	// A commerce student may be on a management degree, so a professional-course rule needs confirmation.
	// The same goes for "professional courses", which providers define differently.
	return required.length >= PROFESSIONAL.length || own.includes('Commerce') && required.includes('Management') ? 'unknown' : 'mismatch';
}

/**
 * Family, occupation and situation conditions that a normal profile does not record.
 * `ask` is phrased for the applicant.
 */
export const CIRCUMSTANCES = [
	{ key: 'construction_worker', label: 'Child of a registered construction worker', pattern: /\bconstruction\s+workers?\b|ಕಟ್ಟಡ[^|]*ಕಾರ್ಮಿಕ/iu },
	{ key: 'beedi_cine_mine_worker', label: 'Child of a beedi, cine or mine worker', pattern: /\bbeedi\b|\bcine\b|\bIOMC\b|\bLSDM\b/i },
	{ key: 'defence_family', label: 'Family of defence personnel or ex-servicemen', pattern: /\bex-?\s?service\s?m[ae]n\b|\barmed\s+(?:police\s+)?forces\b|\bassam\s+rifles\b|\bdefence\s+personnel\b|ರಕ್ಷಣಾ\s*ಸಿಬ್ಬಂದಿ/iu },
	{ key: 'police_martyr', label: 'Child of police personnel killed on duty', pattern: /\bpolice\s+personnel\b[^.]*\bmartyr/i },
	{ key: 'railway_family', label: 'Family of railway personnel', pattern: /\brailways?\b/i },
	{ key: 'orphan_or_parent_loss', label: 'Orphan, or a parent has died or is critically ill', pattern: /\borphans?\b|\bparents?\b[^.]{0,30}\b(?:died|deceased)\b|\bcritical\s+life\s+threatening\b/i },
	{ key: 'freedom_fighter', label: 'Child of a freedom fighter', pattern: /\bfreedom\s+fighters?\b/i },
	{ key: 'farm_labourer', label: 'From an agricultural labourer family', pattern: /\b(?:agricultural|farm)\s+labou?rers?\b|ಕೃಷಿ\s*ಕಾರ್ಮಿಕ/iu },
	{ key: 'farmer', label: 'From a farmer family', pattern: /\bfarmers?\b|\bshetkari\b|ರೈತ/iu },
	{ key: 'weaver', label: 'From a weaver family', pattern: /\bweavers?\b|ನೇಕಾರ/iu },
	{ key: 'transport_worker', label: 'From a transport worker family', pattern: /\b(?:transport|taxi|auto)\s+(?:workers?|drivers?)\b|ಸಾರಿಗೆ\s*ವಿದ್ಯಾ/iu },
	{ key: 'fisher', label: 'From a fishing family', pattern: /\bfisher(?:men|man|folk)?\b|ಮೀನುಗಾರ/iu },
	{ key: 'sanitation_worker', label: 'Parent works in sanitation or an unsanitary occupation', pattern: /\bunclean\s+occupations?\b|\bsafai\b|\boccupations?\s+traditionally\s+considered\b|ಅನೈರ್ಮಲ್ಯ/iu },
	{ key: 'hiv_leprosy', label: 'Affected by HIV or leprosy (self or parent)', pattern: /\bHIV\b|\bleprosy\b/i },
	{ key: 'sainik_school', label: 'Student at a Sainik School', pattern: /\bsainik\s+schools?\b|ಸೈನಿಕ/iu },
	{ key: 'iti_trainee', label: 'ITI or vocational trainee', pattern: /\bITIs?\b|\bcraftsman\s+training\b|\bvocational\s+(?:training|education)\b/i },
	{ key: 'junior_technical_school', label: 'Student at a junior technical school', pattern: /\bJTS\b|ಕಿರಿಯ\s*ತಾಂತ್ರಿಕ\s*ಶಾಲೆ/iu },
	{ key: 'sanskrit_student', label: 'Studying Sanskrit', pattern: /\bsanskrit\b|ಸಂಸ್ಕೃತ/iu },
	{ key: 'national_exam', label: 'Qualified in GATE, GPAT or CEED', pattern: /\bGATE\b|\bGPAT\b|\bCEED\b/ },
	{ key: 'transgender', label: 'Transgender student with a transgender certificate', pattern: /\btransgender\b/i },
	{ key: 'inclusive_education', label: 'Child with special needs in inclusive school education', pattern: /ಸಮನ್ವಯ\s*ಶಿಕ್ಷಣ/u },
	{ key: 'arya_vysya', label: 'Member of the Arya Vysya community', pattern: /\barya\s+va?i?sh?ya\b|ಆರ್ಯ\s*ವೈಶ್ಯ/iu },
	{ key: 'brahmin', label: 'Member of the Brahmin community', pattern: /\bbrahmin\b|ಬ್ರಾಹ್ಮಣ/iu },
];
const CIRCUMSTANCE_BY_KEY = new Map(CIRCUMSTANCES.map(item => [item.key, item]));
export const circumstance = key => CIRCUMSTANCE_BY_KEY.get(key);
export function circumstancesIn(text) {
	const value = String(text ?? '').normalize('NFKC');
	const found = CIRCUMSTANCES.filter(item => item.pattern.test(value)).map(item => item.key);
	return found.includes('farm_labourer') && !/\bfarmers?\b|\bshetkari\b|ರೈತ/iu.test(value) ? found.filter(key => key !== 'farmer') : found;
}

/** A named institution whose students alone can apply, e.g. "... in Indian Statistical Institute". */
export function namedInstitution(title) {
	const text = String(title ?? '').normalize('NFKC');
	const match = text.match(/\b(?:[A-Z][\p{L}.]+\s+){1,4}(?:Institute|University|Vidyaniketan)\b(?!\s+(?:Students|and|of))/u);
	return match && !/^(?:Any|All|Government\s+University|Central|State)\b/.test(match[0]) ? match[0].replace(/^.*\b(?:In|At|The|For)\s+/i, '') : null;
}

/** English names for departments published only in Kannada, matched on the words that identify them. */
const DEPARTMENTS = [
	['Medical Education Department', /ವೈದ್ಯಕೀಯ\s*ಶಿಕ್ಷಣ/u], ['AYUSH Department', /ಆಯು[ಷಶ]್/u], ['Technical Education Department', /ತಾಂತ್ರಿಕ\s*ಶಿಕ್ಷಣ/u], ['Collegiate Education Department', /ಕಾಲೇಜು\s*ಶಿಕ್ಷಣ/u],
	['Backward Classes Welfare Department', /ಹಿಂದುಳಿದ\s*ವರ್ಗ/u], ['Scheduled Tribes Welfare Department', /ಪರಿಶಿಷ್ಟ\s*(?:ಪಂಗಡ|ವರ್ಗ)/u], ['Social Welfare Department', /ಸಮಾಜ\s*ಕಲ್ಯಾಣ/u], ['Minorities Welfare Department', /ಅಲ್ಪಸಂಖ್ಯಾತ/u],
	['Labour Department', /ಕಾರ್ಮಿಕ/u], ['Agriculture Department', /ಕೃಷಿ/u], ['School Education Department', /ಶಾಲಾ\s*ಶಿಕ್ಷಣ|ಸಾರ್ವಜನಿಕ\s*ಶಿಕ್ಷಣ/u], ['Disability Welfare Department', /ವಿಕಲಚೇತನ/u],
];
export const departmentInEnglish = name => listed(DEPARTMENTS, String(name ?? '').normalize('NFKC'))[0] ?? null;

const BENEFITS = [
	['Cash prize', /\bcash\s+(?:prize|award)\b|ನಗದು\s*ಬಹುಮಾನ/iu],
	['Fee reimbursement', /\bfee[\w\s&]*reimbursement\b|\breimbursement\s+of[\w\s]*fee|\bfreeship\b|ಶುಲ್ಕ\s*ಮರು\s*ಪಾವತಿ/iu],
	['Hostel or maintenance support', /\bhostel\b|\bmaintenance\s+allowance\b|\bvastigruh\b|\bvasatigruh\b|ಹಾಸ್ಟೆಲ್|ನಿರ್ವಹಣೆ\s*ಮೊತ್ತ/iu],
	['Fellowship', /\bfellowships?\b/i],
	['Stipend', /\bstipend\b|ಸ್ಟೇಫಂಡ್/iu],
	['Incentive', /\bincentive\b|ಪ್ರೋತ್ಸಾಹ\s*ಧನ/iu],
	['Coaching support', /\bcoaching\b/i],
	['Educational assistance', /\bfinancial\s+(?:assistance|support)\b|ಶೈಕ್ಷಣಿಕ\s*ನೆರವು|ವಿದ್ಯಾನಿಧಿ/iu],
	['Scholarship', /\bscholarships?\b|ವಿದ್ಯಾರ್ಥಿ\s*ವೇತನ|ಶಿಷ್ಯ\s*ವೇತನ|\bshishyavrutti\b/iu],
];
export const benefitIn = text => listed(BENEFITS, String(text ?? '').normalize('NFKC'))[0] ?? null;
export const isMeritBased = text => /\bmerit(?!-?\s*cum)|\bmeritorious\b|ಪ್ರತಿಭಾ|ಮೆರಿಟ್/iu.test(text);
