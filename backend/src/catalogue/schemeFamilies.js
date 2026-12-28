/**
 * Works out which catalogue entries are really one scheme.
 *
 * Two situations put the same scheme on several cards:
 *   - two official websites both list it ("also listed on");
 *   - one portal publishes a separate entry per department, category, course or level ("versions").
 * Entries are joined only when they cover the same place and are run by the same portal or body,
 * their names match once those labels are removed, and nothing in the names sets them apart.
 * Every entry keeps its own id, rules and links, so joining never hides or changes one.
 */
import { categoriesIn, communitiesIn, isDisability, isMinority, isWomenOnly } from '../engine/eligibilityLexicon.js';

const compact = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const plain = value => compact(value).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

const CATEGORY = String.raw`(?:SC\s*\/\s*ST|SCs?|STs?|OBCs?|SEBC|SBC|VJNT|DNT|EBC|EWS|general|open|scheduled\s+castes?|scheduled\s+tribes?|tribal)`;
const CATEGORIES = String.raw`${CATEGORY}(?:\s*(?:,|&|\/|and)\s*${CATEGORY})*`;
/** Wording that says which version of a scheme this is, by what sets the versions apart. Longest first. */
const VERSION_WORDS = {
	category: [
		/\s+for\s+(?:the\s+)?(?:OBC,\s*SEBC[\w,&\s]*department\s+students)\s*$/i,
		/\s+for\s+(?:the\s+)?students\s+belonging\s+to\s+.*\b(?:category|weaker\s+section)\b.*$/i,
		new RegExp(String.raw`\s+for\s+students\s+studying\s+in\s+11th[^()]*\b${CATEGORIES}\s+categor(?:y|ies)\s*$`, 'i'),
		new RegExp(String.raw`\b${CATEGORIES}\s+(?:categor(?:y|ies)\s+)?(?=students?\b|\d)`, 'gi'),
		new RegExp(String.raw`^${CATEGORIES}\s+(?=pre|post)`, 'i'),
		/ಪರಿಶಿಷ್ಟ\s*(?:ಜಾತಿ(?:ಗಳ|ಯ)?|ಪಂಗಡ(?:ಗಳ|ದ)?)/gu,
	],
	level: [
		/\(\s*(?:technical\s+)?(?:degree|diploma)\s*\)/gi, /\(\s*nts\s*-\s*(?:ug|pg)\s*\)/gi, /\s*-\s*(?:junior|senior)\s+level\s*$/i,
		/\s+(?:class\s+9\s*-\s*10|inter\s+class\s+11\s*-\s*12|other\s+than\s+inter|out\s*side\s+state)\s*$/i,
	],
	course: [/\s+pursuing\s+(?:technical|medical|ayush|MBA\s*\/\s*MCA)\s+courses\b/gi, /(?:ತಾಂತ್ರಿಕ|ವೈದ್ಯಕೀಯ|ಆಯುಷ್|MBA\s*\/\s*MCA)(?=\s*ಕೋರ್ಸ್\s*ಗಳಲ್ಲಿ)/gu],
	department: [/\(\s*(?:DTE|DHE|DOA|AGR|MAFSU|EBC)\s*\)/g],
};
/** Wording that only one of two listings of a scheme tends to carry. Ignored when names are compared. */
const OPTIONAL_WORDS = [/\s+for\s+gate\s*\/\s*gpat\s+qualified\s+students(?:\s*-\s*aicte)?\s*$/i, /\(\s*(?:government\s+of\s+india|freeship)\s*\)/gi, /\(\s*SSS[^)]*\)/gi, /\s*-?\s*uttar\s+pradesh\s*$/i, /^government\s+of\s+india\s+/i];
/** One name, several spellings or languages. */
const SPELLINGS = [
	[/\braj[ae]rshr?i\b/g, 'rajarshi'], [/\bpunjabrao\b/g, 'panjabrao'], [/\bdr\b/g, ' '],
	[/\bvastigruh\b|\bvasatigruh\b/g, 'hostel'], [/\bnirvah\s+bhatta\b|\bmaintenance\s+allowance\b/g, 'maintenance'],
	[/\bshikshan\s+shulkh\s+shishyavrutti\b|\bfee\s+reimbursement\b/g, 'fee support'],
	[/\bpost\s+graduate\b/g, 'pg'], [/\bfees\b/g, 'fee'], [/\bexaminations?\b/g, 'exam'], [/\bpost\s+matric\s+(?=tuition\s+fee)/g, ' '],
];
const FILLER = new Set('a an and by for of the to in with scholarship scholarships scheme schemes yojna yojana student students aicte pm usp union territories category categories 2023 2024 2025 2026 2027 23 24 25 26 27'.split(' '));

const strip = (title, patterns) => patterns.reduce((text, pattern) => text.replace(pattern, ' '), compact(title));
const withoutVersion = title => strip(title, [...OPTIONAL_WORDS, ...Object.values(VERSION_WORDS).flat()]);
const coreName = title => {
	const text = SPELLINGS.reduce((value, [pattern, name]) => value.replace(pattern, name), plain(withoutVersion(title)));
	const indic = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text);
	// Spacing inside Indic words varies between entries of the same portal.
	return indic ? text.replace(/\s+/g, '') : text.split(/\s+/).filter(word => word && !FILLER.has(word)).join(' ');
};

const NATIONAL_BODIES = [[/\baicte\b|all\s+india\s+council\s+for\s+technical\s+education/i, 'aicte']];
function scopeOf(record) {
	if (record.states?.length) return `state:${[...record.states].sort().join('+')}`;
	return NATIONAL_BODIES.find(([pattern]) => pattern.test(`${record.provider} ${/-\s*aicte\s*$/i.test(record.title) ? record.title : ''}`))?.[1] ?? plain(record.provider);
}
/** Differences that always mean a different scheme. */
const audience = title => [isWomenOnly(title) && 'women', isDisability(title) && 'disability', isMinority(title) && 'minority'].filter(Boolean).join('+');

export function familyKey(record) {
	const core = coreName(record.title);
	return core ? `${scopeOf(record)}|${core}|${audience(record.title)}` : `id:${record.id}`;
}

const criterion = (record, field) => record.criteria.criteria.find(item => item.field === field && !item.indicative);
const STREAM_LABEL = { Ayush: 'AYUSH' };
const DEPARTMENT_LABELS = [[/directorate\s+of\s+(.+)/i, '$1'], [/^MAFSU\b.*/i, 'Animal and fishery sciences (MAFSU)'], [/^Mahatma\s+Phule\s+Krishi.*/i, 'Agriculture (MPKV Rahuri)'], [/^department\s+of\s+(.+)/i, '$1'], [/^(.+?)\s+department$/i, '$1']];
const departmentLabel = name => { const rule = DEPARTMENT_LABELS.find(([pattern]) => pattern.test(name)); return rule ? name.replace(...rule) : name; };

function versionLabels(record) {
	const { title } = record;
	const level = /\bdegree\b/i.test(title) ? 'Degree' : /\bdiploma\b/i.test(title) ? 'Diploma' : /\bnts\s*-\s*ug\b/i.test(title) ? 'Undergraduate' : /\bnts\s*-\s*pg\b/i.test(title) ? 'Postgraduate'
		: /\bjunior\s+level\b/i.test(title) ? 'Junior level' : /\bsenior\s+level\b/i.test(title) ? 'Senior level' : /\binter\s+class\s+11/i.test(title) ? 'Class 11–12' : /\bother\s+than\s+inter\b/i.test(title) ? 'After Class 12' : /\bout\s*side\s+state\b/i.test(title) ? 'Studying outside the state' : null;
	const rule = criterion(record, 'casteCategory');
	const named = [...categoriesIn(title), ...communitiesIn(title)], recorded = rule ? [...(Array.isArray(rule.value) ? rule.value : []), ...(rule.communities ?? [])] : [];
	const category = (named.length ? named : recorded).join(', ') || null;
	const stream = criterion(record, 'stream')?.value ?? [];
	const course = stream.length > 3 ? 'Technical courses' : stream.length ? `${stream.map(name => STREAM_LABEL[name] ?? name).join(' / ')} courses` : null;
	// A national body is one department, however its name is spelled.
	return { level, category, course, department: scopeOf(record).startsWith('state:') ? departmentLabel(record.providerName ?? record.provider) : null };
}
/** Which official website an entry was read from. */
const site = record => { try { return new URL(record.source.detailUrl).hostname.replace(/^www\./, ''); } catch { return record.sourceId; } };
const DIMENSIONS = [['level'], ['category'], ['course'], ['department'], ['category', 'department'], ['course', 'department']];

const READ = { conditions_read: 2, recorded_rules: 1, headline_only: 0 };
export const richness = record => READ[record.criteria.coverage] * 20 + record.criteria.criteria.length * 2 + (record.amount ? 5 : 0) + ({ open: 14, closing_soon: 14, upcoming: 12, closed: 6 }[record.deadline.status] ?? 0) + Math.max(0, 5 - (record.source.tier ?? 5));
const byRichness = (a, b) => richness(b) - richness(a) || (a.id < b.id ? -1 : 1);

/**
 * A body's own page often uses only the scheme's proper name ("Pragati"), while the national portal
 * adds who it is for ("Pragati … For Girl Students"). The short entry joins the longer one when the
 * body is the same, the websites differ and exactly one longer name fits.
 */
function adoptShortNames(buckets) {
	for (const [key, bucket] of [...buckets]) {
		const [scope, core, who] = key.split('|');
		if (bucket.length > 1 || scope.startsWith('state:') || !core || who || core.includes(' ') || core.length < 6) continue;
		const longer = [...buckets].filter(([other, records]) => other !== key && other.startsWith(`${scope}|`) && other.split('|')[1].split(' ').includes(core) && records.every(record => site(record) !== site(bucket[0])));
		if (longer.length === 1) { longer[0][1].push(bucket[0]); buckets.delete(key); }
	}
}

/**
 * @returns [{ key, by, members: [{ record, label, alsoListed: [record] }] }]
 * `by` names what sets the versions apart; it is null for a scheme with a single version.
 */
export function groupSchemes(records) {
	const buckets = new Map();
	for (const record of records) { const key = familyKey(record); buckets.set(key, [...(buckets.get(key) ?? []), record]); }
	adoptShortNames(buckets);
	return [...buckets].flatMap(([key, bucket]) => {
		if (bucket.length === 1) return [{ key, by: null, members: [{ record: bucket[0], label: null, alsoListed: [] }] }];
		const labels = new Map(bucket.map(record => [record.id, versionLabels(record)]));
		const read = (record, dimension) => { const values = dimension.map(name => labels.get(record.id)[name]); return values.some(Boolean) ? values.filter(Boolean).join(' · ') : null; };
		const splits = dimension => { const values = bucket.map(record => read(record, dimension)), named = values.filter(Boolean); return (named.length > 1 || named.length === 1 && bucket.length === 2 && dimension[0] === 'category') && new Set(named.map(plain)).size === named.length && values.length - named.length <= 1 && named; };
		const dimension = DIMENSIONS.find(splits);
		const best = [...bucket].sort(byRichness);
		if (!dimension) {
			// Same name, same body, no label to tell them apart: one scheme listed on two websites.
			if (new Set(bucket.map(site)).size === bucket.length) return [{ key, by: null, members: [{ record: best[0], label: null, alsoListed: best.slice(1) }] }];
			return bucket.map(record => ({ key: `${key}|${record.id}`, by: null, members: [{ record, label: null, alsoListed: [] }] }));
		}
		const versions = best.filter(record => read(record, dimension)).map(record => ({ record, label: read(record, dimension), alsoListed: [] }));
		const general = bucket.find(record => !read(record, dimension));
		if (general) {
			const read = READ[general.criteria.coverage], other = categoriesIn(general.providerName ?? general.provider).join(', ') || labels.get(general.id).department;
			if (read > Math.max(...versions.map(item => READ[item.record.criteria.coverage]))) versions.unshift({ record: general, label: labels.get(general.id).category ?? 'General rules', alsoListed: [] });
			else if (!read || versions.every(item => site(item.record) !== site(general)) || !other) for (const version of versions) version.alsoListed.push(general);
			else versions.push({ record: general, label: other, alsoListed: [] });
		}
		return [{ key, by: dimension.join('+'), members: versions }];
	});
}

/** The scheme's name without the wording that names one version of it. */
export function familyTitle(title, by) {
	const text = strip(title, (by ?? '').split('+').flatMap(name => VERSION_WORDS[name] ?? [])).replace(/\s+/g, ' ').replace(/\s+([,.;:)])/g, '$1').replace(/\s*[-–,]\s*$/, '').trim();
	return text.length >= 8 ? text : compact(title);
}
