/**
 * Search that understands who is asking, not only which words were typed.
 *
 * "btech girls karnataka" is read as three facts (undergraduate engineering, women, Karnataka) and
 * matched with the conditions read from each scheme's official text. Names and other words are
 * matched against the official title, its English wording and the provider, allowing small typing
 * mistakes. A scheme that contradicts a stated fact is left out. Nothing here calls a model, so the
 * same search always gives the same answer.
 */
import { categoriesIn, circumstance, circumstancesIn, communitiesIn, compareStream, isDisability, isMinority, isWomenOnly, statesIn, STATES, streamsIn } from '../engine/eligibilityLexicon.js';
import { STATE_ALIASES } from '../engine/stateVocabulary.js';
import { readGoal } from '../agents/discovery/applicant.js';

export const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase()
	.replace(/\b(pre|post)[\s-]+matric\b/g, '$1matric').replace(/\b(under|post)[\s-]+graduat(\w*)/g, '$1graduat$2').replace(/\bph\.?\s*d\b\.?/g, 'phd').replace(/\b([bm])\.?\s?(tech|sc|com|ed|pharma?)\b\.?/g, '$1$2')
	.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const stem = word => /^[a-z]{5,}$/.test(word) ? word.replace(/ies$/, 'y').replace(/(?<=[a-z]{3})(?:s|es)$/, '') : word;
const tokens = value => normalize(value).split(' ').filter(Boolean).map(stem);

const STOP = new Set('a an and any are at be by can financial for from get give have i in is it list me my need of on or our please program programme scholarship scheme yojana yojna show student studying study the their to want which who with find looking help money all available apply best top new latest per year annual family income lakh lakhs below under less than above upto up'.split(' ').map(stem));

const LEVEL_WORDS = [
	['PhD', 'PhD and research', /\bphd\b|\bdoctora(?:l|te)\b|\bresearch\s+scholars?\b/],
	['PG', 'Postgraduate', /\bpostgraduat\w*|\bmasters?\b|\bm(?:tech|sc|com|ed|pharm)\b|\bmba\b|\bmca\b|\bllm\b|\bpg\b|\bma\b/],
	['UG', 'Undergraduate', /\bundergraduat\w*|\bbachelors?\b|\bb(?:tech|sc|com|ed|pharm)\b|\bbca\b|\bbba\b|\bmbbs\b|\bbds\b|\bllb\b|\bug\b|\bba\b|\bdegree\b|\bcollege\b/],
	['Diploma', 'Diploma', /\bdiploma\b|\bpolytechnic\b/],
	['Class 12', 'Class 11–12', /\b(?:class|std|standard|grade)\s*(?:11|12|xi|xii)(?:th)?\b|\b1[12]th\b(?:\s+(?:class|std))?|\bintermediate\b|\bpuc\b|\bhsc\b/],
	['Class 10', 'School (up to Class 10)', /\b(?:class|std|standard|grade)\s*(?:[1-9]|10|ix|x|viii)(?:th)?\b|\b(?:[1-9]|10)th\b(?:\s+(?:class|std))?|\bschool\b/],
];
const BENEFITS = [
	['Hostel or maintenance support', 'Hostel or maintenance support', /\bhostel\b|\bmaintenance\b|\baccommodation\b/],
	['Fee reimbursement', 'Fee support', /\b(?:tuition|fees?)\b(?:\s+(?:reimbursement|refund|waiver|support))?|\breimbursement\b|\bfreeship\b/],
	['Fellowship', 'Fellowship', /\bfellowships?\b/], ['Stipend', 'Stipend', /\bstipend\b/], ['Coaching support', 'Coaching', /\bcoaching\b/], ['Cash prize', 'Cash prize', /\bcash\s+(?:prize|award)\b|\bprize\b/],
];
/** Two-letter state codes people type in lower case. Codes that are also English words are left out. */
const TYPED_CODES = new Set(['up', 'mp', 'ap', 'tn', 'wb', 'hp', 'mh', 'kl', 'rj', 'gj', 'hr', 'ts', 'tg', 'jk']);
const titled = value => value.replace(/\b[a-z]/g, letter => letter.toUpperCase()).replace(/\b(And|Of)\b/g, word => word.toLowerCase());

const rule = (record, field) => record.criteria.criteria.find(item => item.field === field);
const firm = (record, field) => { const item = rule(record, field); return item && !item.indicative ? item : null; };
const YES = 'matches', NO = 'contradicts', OPEN = 'silent';
const flag = (field, wanted) => record => { const item = firm(record, field); return item ? item.value === wanted ? YES : NO : OPEN; };

/** Reads a typed search into facts about the student and leftover words. */
export function readSearch(raw) {
	const spoken = String(raw ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 300);
	const text = normalize(spoken), concepts = [], used = [];
	const add = (kind, label, test, pattern) => { concepts.push({ kind, label, test }); if (pattern) used.push(pattern); };

	const level = LEVEL_WORDS.find(([, , pattern]) => pattern.test(text));
	if (level) add('level', level[1], record => record.levels ? record.levels.includes(level[0]) ? YES : NO : OPEN, level[2]);
	const streams = streamsIn(spoken.replace(/\bscholarships?\b/gi, ' '));
	if (streams.length) add('stream', streams.join(', '), record => {
		// A named course is studied after school, so a school-only scheme cannot be meant.
		if (record.levels?.every(name => name === 'Class 10')) return NO;
		const item = rule(record, 'stream'); if (!item) return OPEN;
		const results = streams.map(name => compareStream(name, item.value));
		return results.includes('match') ? YES : item.indicative || results.includes('unknown') ? OPEN : NO;
	}, /\b(?:engineering|technology|medical|medicine|nursing|dental|ayush|bams|bhms|agriculture|veterinary|pharmacy|architecture|management|computer\s+applications?|law|design|arts|humanities|commerce|science|mathematics|physics|btech|mtech|mbbs|bds|mba|mca|bca|bba|bsc|msc|bcom|mcom|llb|be|ba|ma)\b/g);

	const states = new Set(statesIn(spoken)), codes = spoken.match(/\b[A-Za-z]{2}\b/g) ?? [];
	for (const code of codes) if (TYPED_CODES.has(code.toLowerCase()) && !/^\s*(?:to|for|by)\b/i.test(spoken.slice(spoken.indexOf(code) + 2))) { const name = STATE_ALIASES[code.toLowerCase()]; if (name) states.add(titled(name)); }
	if (states.size) {
		const wanted = [...states];
		add('state', wanted.join(', '), record => record.states ? record.states.some(state => wanted.includes(state)) ? YES : NO : OPEN);
		used.push(new RegExp(`\\b(?:${[...STATES.map(normalize), ...TYPED_CODES, 'j k', 'north east(?:ern)?', 'ner', 'orissa'].join('|')})\\b`, 'g'));
	}
	const categories = [...new Set([...categoriesIn(spoken), ...(/\bsc\b/i.test(spoken) && !/\b[bm]\.?\s?sc\b/i.test(spoken) ? ['SC'] : []), ...(/\bgeneral\b/i.test(spoken) ? ['General'] : [])])], communities = communitiesIn(spoken);
	if (categories.length || communities.length) add('category', [...categories, ...communities].join(', '), record => {
		const item = firm(record, 'casteCategory'); if (!item) return OPEN;
		const covered = [...(Array.isArray(item.value) ? item.value : []), ...(item.communities ?? [])];
		return [...categories, ...communities].some(name => covered.includes(name)) ? YES : NO;
	}, /\b(?:scheduled?\s+(?:castes?|tribes?)|tribal|other\s+backwards?\s+class(?:es)?|backward\s+class(?:es)?|scs?|sts?|obcs?|ews|general|open|vj\s*nt|vjnt|sbc|sebc|ebc|dnt|nomadic|caste|category)\b/g);

	if (isWomenOnly(spoken) || /\b(?:ladies|daughters?)\b/i.test(spoken)) add('gender', 'Girls and women', flag('gender', 'Female'), /\b(?:girls?|wom[ae]n|females?|ladies|daughters?)\b/g);
	else if (/\b(?:boys?|males?|men)\b/i.test(spoken)) { concepts.push({ kind: 'gender', label: 'Open to boys', test: record => firm(record, 'gender')?.value === 'Female' ? NO : OPEN, quiet: true }); used.push(/\b(?:boys?|males?|men)\b/g); }
	if (isDisability(spoken) || /\b(?:handicapped|blind|deaf)\b/i.test(spoken)) add('disability', 'Students with a disability', flag('hasDisability', true), /\b(?:specially\s+abled|differently\s+abled|disabilit(?:y|ies)|divyang\w*|pwds?|disabled|handicapped|blind|deaf)\b/g);
	if (isMinority(spoken) || /\b(?:muslim|christian|sikh|buddhist|jain|parsi)\b/i.test(spoken)) add('minority', 'Minority communities', flag('isMinority', true), /\b(?:minorit(?:y|ies)|muslims?|christians?|sikhs?|buddhists?|jains?|parsis?)\b/g);

	const benefit = BENEFITS.find(([, , pattern]) => pattern.test(text));
	if (benefit) add('benefit', benefit[1], record => record.benefit === benefit[0] || benefit[2].test(record.searchText) ? YES : OPEN, benefit[2]);
	for (const key of circumstancesIn(spoken).slice(0, 2)) add('circumstance', circumstance(key).label, record => record.circumstances.includes(key) ? YES : OPEN, new RegExp(circumstance(key).pattern.source, 'giu'));
	if (/\bmerit\w*\b|\btoppers?\b/i.test(spoken)) add('merit', 'Merit based', record => record.merit || /\bmerit/.test(record.searchText) ? YES : OPEN, /\b(?:merit\w*|toppers?|based)\b/g);

	const goal = /\d/.test(spoken) ? readGoal(/\b(?:income|earn)/i.test(spoken) ? spoken : /\b(?:lakhs?|lacs?|lpa)\b/i.test(spoken) ? `family income ${spoken.match(/(?:below|under|less than|upto|up to|above|over)?\s*(?:₹|rs\.?)?\s*[\d.,]+\s*(?:lakhs?|lacs?|lpa)/i)?.[0] ?? ''}` : '') : null;
	const income = goal?.facts.familyIncome ?? goal?.inferred.familyIncome;
	if (Number.isFinite(income)) {
		add('income', `Family income ₹${income.toLocaleString('en-IN')} a year`, record => {
			const bounds = record.criteria.criteria.filter(item => item.field === 'familyIncome' && !item.indicative && !item.conflict); if (!bounds.length) return OPEN;
			return bounds.every(({ operator, value }) => ({ LT: income < value, LTE: income <= value, GT: income > value, GTE: income >= value }[operator] ?? true)) ? YES : NO;
		}, /\b[\d ]+(?:lakhs?|lacs?|lpa)?\b/g);
	}
	const rest = used.reduce((value, pattern) => value.replace(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`), ' '), text);
	const words = [...new Set(tokens(rest).filter(word => word.length > 1 && !STOP.has(word)))].slice(0, 12);
	return { text, concepts, words };
}

/** What a scheme is about. When a short search names one of these, silence is not a match. */
const ABOUT = new Set(['stream', 'category', 'gender', 'disability', 'minority', 'benefit', 'circumstance', 'merit']);
const WEIGHT = { state: 12, category: 12, gender: 14, disability: 14, minority: 14, circumstance: 14, benefit: 9, merit: 6, income: 5 };
/** Groups a scheme is limited to that the search did not mention. Such schemes come after ones open to more students. */
const RESTRICTED = [['category', record => firm(record, 'casteCategory')], ['disability', record => firm(record, 'hasDisability')], ['minority', record => firm(record, 'isMinority')], ['circumstance', record => record.circumstances.length]];

const FIELDS = [['title', 10], ['provider', 6], ['facts', 3], ['body', 1]];
export function prepareDocument({ record, title, original, provider, providerOriginal, tags = [], category = null, description = '' }) {
	const conditions = [...record.criteria.criteria, ...record.criteria.confirm].map(item => item.label).join(' ');
	const text = { title: `${title} ${original}`, provider: `${provider} ${providerOriginal}`, facts: `${tags.join(' ')} ${category ?? ''} ${record.benefit ?? ''} ${(record.states ?? []).join(' ')} ${conditions}`, body: description };
	return { ...record, circumstances: record.criteria.confirm.flatMap(item => item.anyOf ?? []), searchText: normalize(`${title} ${original} ${record.benefit ?? ''}`),
		names: [title, original].map(normalize), index: FIELDS.map(([field, weight]) => ({ weight, words: new Set(tokens(text[field])) })) };
}

function closeWord(word, vocabulary) {
	if (word.length < 5 || !/^[a-z]+$/.test(word)) return null;
	const limit = word.length >= 8 ? 2 : 1; let best = null, distance = limit + 1;
	for (const candidate of vocabulary) {
		if (candidate[0] !== word[0] || Math.abs(candidate.length - word.length) > limit || !/^[a-z]+$/.test(candidate)) continue;
		let row = Array.from({ length: candidate.length + 1 }, (_, i) => i);
		for (let i = 1; i <= word.length; i++) { const next = [i]; for (let j = 1; j <= candidate.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (word[i - 1] === candidate[j - 1] ? 0 : 1)); row = next; }
		if (row.at(-1) < distance) { distance = row.at(-1); best = candidate; }
	}
	return best;
}

export function createSearcher(documents) {
	const vocabulary = new Set(documents.flatMap(item => item.index.slice(0, 3).flatMap(field => [...field.words])));
	const weigh = (item, word) => { let best = 0; for (const { weight, words } of item.index) { if (words.has(word)) best = Math.max(best, weight); else if (word.length >= 3 && best < weight * 0.7) for (const own of words) if (own.startsWith(word)) { best = weight * 0.7; break; } } return best; };
	return raw => {
		const query = readSearch(raw), scores = new Map();
		const answer = (extra = {}) => ({ scores, understood: query.concepts.filter(item => !item.quiet).map(item => item.label), closest: false, corrected: [], ...extra });
		if (!query.text) return answer();
		// Choosing a suggestion types the whole name. That is a request for one scheme, not a description of a student.
		if (query.text.length >= 12) { for (const item of documents) if (item.names.some(name => name.includes(query.text))) scores.set(item.id, 100); if (scores.size) return { ...answer(), understood: [] }; }
		const corrected = [], words = query.words.map(word => {
			if (documents.some(item => weigh(item, word) > 0)) return word;
			const close = closeWord(word, vocabulary); if (close) corrected.push({ from: word, to: close }); return close ?? word;
		});
		const kinds = new Set(query.concepts.map(concept => concept.kind)), brief = query.concepts.length <= 2;
		const run = strict => {
			for (const item of documents) {
				const results = query.concepts.map(concept => concept.test(item)), met = results.filter(value => value === YES).length;
				if (results.includes(NO)) continue;
				const found = words.map(word => weigh(item, word)), hits = found.filter(Boolean).length;
				const active = query.concepts.filter(concept => !concept.quiet).length;
				const enough = strict ? hits === words.length && (active === 0 || met >= Math.max(1, Math.ceil(active / 2)) && (!brief || query.concepts.every((concept, at) => !ABOUT.has(concept.kind) || concept.quiet || results[at] === YES))) : met + hits > 0;
				if (enough) {
					const facts = query.concepts.reduce((sum, concept, at) => sum + (results[at] === YES ? WEIGHT[concept.kind] ?? (concept.kind === 'level' && item.levels.length > 3 ? 4 : 8) : 0), 0);
					const narrower = query.concepts.length ? RESTRICTED.filter(([kind, limited]) => !kinds.has(kind) && limited(item)).length * 5 : 0;
					scores.set(item.id, facts - narrower + found.reduce((sum, value) => sum + value, 0) + (words.length && item.searchText.includes(words.join(' ')) ? 12 : 0));
				}
			}
		};
		run(true);
		if (scores.size || !query.concepts.length && !words.length) return answer({ corrected });
		run(false);
		return answer({ corrected, closest: scores.size > 0 });
	};
}
