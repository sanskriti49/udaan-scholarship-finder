/**
 * Builds one normalized set of eligibility criteria for a catalogue record.
 *
 * Sources, strongest first: reviewed rules and rule trees, the provider's own
 * eligibility wording, the official title, and catalogue scope. Every criterion keeps
 * where it came from. Disagreements are kept as disagreements.
 */
import { eligibilityRules } from './ruleEvaluator.js';
import {
	LEVELS, STATES, benefitIn, canonicalState, categoriesIn, circumstance, circumstancesIn, communitiesIn, isDisability, isMeritBased, isMinority, isWomenOnly,
	levelsInTitle, namedInstitution, statesForScope, statesIn, streamsIn, streamsInTitle,
} from './eligibilityLexicon.js';
import { eligibilitySections, incomeBounds, kannadaIncomeBounds, readClause, readClauses, splitClauses } from './eligibilityText.js';

/** Changes whenever derivation changes, so cached results cannot outlive the code that made them. */
export const CRITERIA_VERSION = 2;

const CONFIRMATIONS = {
	marks: 'Marks required for your course level',
	percentile: 'Board examination percentile',
	notified_institution: 'Study at an institution on the provider’s notified list',
	general_seat: 'Admission taken under the general category',
	conditions_unread: 'Full eligibility conditions',
	manual_review: 'Additional course, merit or application conditions',
};
/** Rules made by the retired wording extractor, which read any mention of a category as a restriction. */
const UNSAFE_RULE = /#ev_(?:caste|income|state|disability|gender)$/;
const compact = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const asList = value => Array.isArray(value) ? value : [value];

function evidenceFrom(reference, quote = reference?.quote) {
	const url = reference?.url ?? reference?.sourceUrl;
	if (!url || !quote) return null;
	return { quote: compact(quote).slice(0, 700), url, page: reference.page ?? null, section: reference.locator ?? reference.clause ?? null,
		checkedAt: reference.fetchedAt ?? reference.verifiedAt ?? null, snapshotId: reference.snapshotId ? String(reference.snapshotId) : null,
		authorityTier: reference.authorityTier ?? null };
}

/** Converts a stored rule to the criterion vocabulary; wildcards mean no restriction. */
function fromRule(rule, scheme) {
	const target = rule.targetValue;
	if (asList(target).some(value => typeof value === 'string' && /^(any|all|\*|all india)$/i.test(value.trim()))) return null;
	const citation = (scheme.provenanceQuotes ?? []).find(item => item.ruleId === rule.id);
	const base = { field: rule.field, operator: rule.operator, value: target, basis: 'recorded_rule', evidence: evidenceFrom(citation), ruleId: rule.id };
	if (rule.field === 'state') return { ...base, operator: 'IN', value: asList(target).flatMap(value => statesForScope(value) ?? []) };
	if (rule.field === 'casteCategory' || rule.field === 'educationLevel' || rule.field === 'stream') return { ...base, operator: 'IN', value: asList(target) };
	if (rule.field === 'hasDisability') return { ...base, operator: 'EQ', value: target === true || target === 'true' };
	return base;
}

function titleCriteria(scheme) {
	const title = compact(scheme.officialTitle || scheme.title), criteria = [], confirm = [];
	const reference = (scheme.fieldEvidence ?? []).find(item => item.field === 'title');
	const evidence = evidenceFrom(reference, title) ?? evidenceFrom({ url: scheme.sourceUrl || scheme.officialLinks?.detailUrl || scheme.officialLinks?.listingUrl, locator: 'Official scheme title' }, title);
	const add = (field, operator, value, extra) => criteria.push({ field, operator, value, basis: 'title', evidence, ...extra });
	// A listing entry that bundles several programmes does not restrict all of them by one mention.
	const programmes = title.split(/\s+\/\s+/).filter(part => part.length > 12);
	const everywhere = test => programmes.length < 3 ? test(title) : programmes.every(test);
	const alternativeAudience = /\b(?:and|or)\s+beneficiar|(?:&|\band)\s+others\b|\betc\b/i.test(title);

	const levels = levelsInTitle(title);
	if (levels.length) add('educationLevel', 'IN', levels);
	const categories = categoriesIn(title), communities = communitiesIn(title);
	if (categories.length || communities.length) add('casteCategory', 'IN', categories, { communities, ...(alternativeAudience ? { alternative: true } : {}) });
	if (everywhere(isWomenOnly)) add('gender', 'EQ', 'Female');
	if (everywhere(isDisability)) add('hasDisability', 'EQ', true);
	if (everywhere(isMinority)) add('isMinority', 'EQ', true);
	const states = statesIn(title), outside = /\bout\s*side\b/i.test(title);
	if (states.length && !outside) add('state', 'IN', states);
	if (outside && /\bstates?\b/i.test(title)) confirm.push({ kind: 'studies_outside_state', label: 'Studying outside your home state', basis: 'title', evidence });
	const streams = streamsInTitle(title);
	if (streams.length) add('stream', 'IN', streams);
	for (const bound of [...kannadaIncomeBounds(title), ...incomeBounds(title)]) add('familyIncome', bound.operator, bound.value);
	const circumstances = circumstancesIn(title);
	if (circumstances.length) confirm.push({ kind: 'circumstance', anyOf: circumstances, basis: 'title', evidence });
	const institution = namedInstitution(title);
	if (institution) confirm.push({ kind: 'institution', label: `Connection with ${institution}`, basis: 'title', evidence });
	return { criteria, confirm };
}

/** Who a short official description says the money goes to. Used only when no conditions are stored. */
function descriptionCriteria(scheme) {
	const reference = (scheme.fieldEvidence ?? []).find(item => item.field === 'description');
	const full = String(scheme.description || reference?.quote || '').normalize('NFKC').slice(0, 6000), text = compact(full).slice(0, 900), criteria = [], confirm = [];
	if (!text) return { criteria, confirm };
	const source = reference ?? { url: scheme.officialLinks?.detailUrl || scheme.sourceUrl || scheme.officialLinks?.listingUrl, locator: 'Official description' };
	const evidence = evidenceFrom(source, text);
	// Provider pages often state the conditions in the description itself, with table cells run together ("aggregateGross income").
	const clauses = splitClauses(full.replace(/(\p{Ll}|\))(?=\p{Lu}\p{Ll})/gu, '$1\n\n'));
	for (const clause of clauses) {
		const read = readClause(clause.quote);
		if (read.kind !== 'requirement') continue;
		for (const item of read.criteria) if (['familyIncome', 'studyYear', 'state'].includes(item.field)) criteria.push({ ...item, basis: 'description', evidence: evidenceFrom({ ...source, charStart: undefined }, clause.quote) });
	}
	// A course named once is the scheme's subject. A description that names other courses as well is a list, which only the full conditions can settle.
	const taught = full.match(/\b(?:education|degrees?|courses?|studies|programmes?)\s+in\s+([^.;:\n]{3,80})/i)?.[1];
	const streams = taught && !/\bany\b|\ball\b/i.test(taught) ? streamsIn(taught) : [];
	if (streams.length && streamsIn(full).every(name => streams.includes(name))) criteria.push({ field: 'stream', operator: 'IN', value: streams, basis: 'description', evidence });
	const recipients = text.match(/\b(?:awarded|given|provided|open|available|scholarships?|assistance|fellowships?)\s+(?:is\s+)?(?:to|for)\b([^.]{0,220})/i)?.[1] ?? '';
	const add = (field, value, operator = 'EQ') => criteria.push({ field, operator, value, basis: 'description', evidence });
	if (/^[^,;]{0,40}\b(?:girls?|wom[ae]n|females?)\b/i.test(recipients)) add('gender', 'Female');
	if (/^[^,;]{0,40}(?:(?:differently|specially)[\s-]*abled|disabilit)/i.test(recipients)) add('hasDisability', true);
	const levels = LEVELS.filter(level => ({ Diploma: /\bat\b[^.]*\bdiploma\b/i, UG: /\bat\b[^.]*\bdegree\b/i }[level])?.test(recipients));
	if (levels.length) add('educationLevel', levels, 'IN');
	const circumstances = circumstancesIn(recipients || text).filter(key => ['orphan_or_parent_loss', 'defence_family', 'national_exam', 'police_martyr', 'construction_worker'].includes(key));
	if (circumstances.length) confirm.push({ kind: 'circumstance', anyOf: circumstances, basis: 'description', evidence });
	return { criteria, confirm };
}

/** An administering department's usual audience. Only ever a prompt to check, never a contradiction. */
function organizationHints(scheme) {
	const name = compact(scheme.organization), hints = [];
	const reference = (scheme.fieldEvidence ?? []).find(item => item.field === 'organization');
	const evidence = evidenceFrom(reference, name);
	const categories = categoriesIn(name), communities = communitiesIn(name);
	if (categories.length || communities.length) hints.push({ field: 'casteCategory', operator: 'IN', value: categories, communities, basis: 'organization', indicative: true, evidence });
	if (isMinority(name)) hints.push({ field: 'isMinority', operator: 'EQ', value: true, basis: 'organization', indicative: true, evidence });
	if (isDisability(name)) hints.push({ field: 'hasDisability', operator: 'EQ', value: true, basis: 'organization', indicative: true, evidence });
	const streams = /\bmedical\b/i.test(name) ? ['Medical', 'Ayush', 'Pharmacy'] : /\bkrishi\b|\bagricultur/i.test(name) && /\bvidyapeeth\b|\buniversity\b/i.test(name) ? ['Agriculture'] : /ಆಯುಷ್|\bAYUSH\b/iu.test(name) ? ['Ayush'] : [];
	if (streams.length) hints.push({ field: 'stream', operator: 'IN', value: streams, basis: 'organization', indicative: true, evidence });
	const circumstances = circumstancesIn(name).filter(key => ['brahmin', 'arya_vysya', 'construction_worker', 'railway_family', 'sainik_school'].includes(key));
	return { hints, confirm: circumstances.length ? [{ kind: 'circumstance', anyOf: circumstances, basis: 'organization', evidence }] : [] };
}

/** myScheme splits a sentence into styled pieces, and its citation keeps the JSON between them. This joins the wording for reading and display. */
function readableJson(quote) {
	const source = `"${quote}"`, pieces = [];
	let previous = null;
	for (const match of source.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
		const isText = !previous || previous[1] === 'text' && /^\s*:\s*$/.test(source.slice(previous.index + previous[0].length, match.index));
		if (isText) { try { pieces.push(JSON.parse(match[0])); } catch { return quote; } }
		previous = match;
	}
	return pieces.join('') || quote;
}

/** The provider's eligibility wording, from stored citations or the stored guideline text. */
function eligibilityClauses(scheme, snapshot) {
	const cited = (scheme.fieldEvidence ?? []).filter(item => (item.field === 'eligibility' || item.field === 'eligibility.exclusions') && (compact(item.quote).length > 3 || /^or$/i.test(compact(item.quote))));
	if (cited.length) return readClauses(cited.map(item => ({ quote: item.sourceEncoding === 'json' ? readableJson(item.quote) : item.quote, reference: item, forcedKind: item.field === 'eligibility.exclusions' ? 'exclusion' : null })));
	if (!snapshot?.text) return [];
	return eligibilitySections(snapshot.text).flatMap(({ start, end }) => readClauses(splitClauses(snapshot.text.slice(start, end), start), snapshot.text))
		.map(item => ({ ...item, reference: { url: snapshot.finalUrl || snapshot.url, fetchedAt: snapshot.lastSeenAt || snapshot.fetchedAt, snapshotId: snapshot._id, authorityTier: snapshot.authorityTier,
			locator: 'Eligibility section', page: [...(snapshot.pages ?? [])].reverse().find(page => page.start <= item.start)?.page ?? null } }));
}

function textCriteria(clauses, { needsReview = false } = {}) {
	const criteria = [], confirm = [], notes = [], loosened = new Map(), circumstances = new Set();
	let circumstanceEvidence = null;
	const headings = clauses.filter(item => item.kind === 'level_heading');
	const scoped = headings.length > 1;
	if (scoped) criteria.push({ field: 'educationLevel', operator: 'IN', value: LEVELS.filter(level => headings.some(item => item.levels.includes(level))), basis: 'eligibility_text', evidence: evidenceFrom(headings[0].reference, headings.map(item => item.text).join(' ')) });
	// A document with separate award tracks (say, general and girls-only) restricts everyone only where all tracks agree.
	const tracks = new Set(clauses.map(item => item.track).filter(Boolean));
	const inEveryTrack = field => tracks.size < 2 || new Set(clauses.filter(item => item.track && item.read?.criteria.some(criterion => criterion.field === field)).map(item => item.track)).size === tracks.size;
	for (const item of clauses) {
		if (item.kind === 'level_heading') continue;
		const kind = item.forcedKind ?? item.kind, evidence = evidenceFrom(item.reference, item.quote);
		if (kind === 'exclusion' || kind === 'procedural') {
			if (item.text.length <= 320 && !/^!?\[|https?:|:$|^page\s+\d/i.test(item.text) && (kind === 'exclusion' || /\bmust\b|\bshould\b|\bmandatory\b|\bonly\b|\bmaximum\b|\bregular\b|\bfull[\s-]*time\b/i.test(item.text)))
				notes.push({ kind: kind === 'exclusion' ? 'exclusion' : 'condition', text: item.text.replace(/^(?:[-•*]|\(?\w{1,3}[.)])\s*/, ''), evidence });
			continue;
		}
		for (const field of item.read.loosens) if (!loosened.has(field)) loosened.set(field, evidence);
		if (kind === 'relaxation') { notes.push({ kind: 'relaxation', text: item.text.slice(0, 320), evidence }); continue; }
		for (const criterion of item.read.criteria) {
			if (criterion.field === 'educationLevel' && scoped) continue;
			criteria.push({ ...criterion, basis: 'eligibility_text', evidence, ...(item.scope ? { scope: item.scope } : {}), ...(item.alternative || needsReview || !inEveryTrack(criterion.field) ? { alternative: true } : {}) });
		}
		for (const key of item.read.circumstances ?? []) { circumstances.add(key); circumstanceEvidence ??= evidence; }
		for (const key of item.read.confirm) confirm.push({ kind: key, label: CONFIRMATIONS[key], basis: 'eligibility_text', evidence, ...(item.scope ? { scope: item.scope } : {}) });
		if (kind === 'unrecognised') confirm.push({ kind: 'condition', label: item.text.replace(/^(?:[-•*]|\(?\w{1,3}[.)])\s*/, '').slice(0, 220), basis: 'eligibility_text', evidence, ...(item.scope ? { scope: item.scope } : {}) });
	}
	if (circumstances.size) confirm.push({ kind: 'circumstance', anyOf: [...circumstances], basis: 'eligibility_text', evidence: circumstanceEvidence });
	return { criteria, confirm, notes, loosened };
}

const describeLevels = levels => {
	if (same(levels, ['Class 12', 'Diploma', 'UG', 'PG', 'PhD'])) return 'Post-matric study (Class 11 onwards)';
	if (same(levels, ['Diploma', 'UG', 'PG', 'PhD'])) return 'College, professional or higher study';
	return `Studying at ${levels.map(level => ({ 'Class 10': 'school level (up to Class 10)', 'Class 12': 'Class 11–12', UG: 'undergraduate level', PG: 'postgraduate level', PhD: 'doctoral or research level', Diploma: 'diploma level' }[level] ?? level)).join(', ').replace(/, ([^,]*)$/, ' or $1')}`;
};
const money = value => `₹${Number(value).toLocaleString('en-IN')}`;
const comparison = { LT: 'below', LTE: 'up to', GT: 'above', GTE: 'at least', EQ: 'exactly' };

export function describeCriterion({ field, operator, value, communities = [], exam, lateral }) {
	switch (field) {
		case 'familyIncome': return `Annual family income ${comparison[operator]} ${money(value)}`;
		case 'percentage': return `${operator === 'GT' ? 'More than' : operator === 'LTE' ? 'Up to' : operator === 'LT' ? 'Below' : 'At least'} ${value}% marks${exam ? ` in ${{ 'Class 10': 'Class 10', 'Class 12': 'Class 12', UG: 'graduation', PG: 'post-graduation' }[exam]}` : ''}`;
		case 'cgpa': return `CGPA ${comparison[operator]} ${value}`;
		case 'age': return `Age ${comparison[operator]} ${value} years`;
		case 'gender': return value === 'Female' ? 'For girls and women' : `For ${String(value).toLowerCase()} applicants`;
		case 'hasDisability': return value ? 'For students with a disability' : 'For students without a disability';
		case 'isMinority': return 'For students from minority communities';
		case 'casteCategory': return `For ${[...value, ...communities].join(', ')} ${value.length + communities.length > 1 ? 'categories' : 'category'}`;
		case 'educationLevel': return describeLevels(value);
		case 'studyYear': return lateral ? 'First year, or second year through lateral entry' : `Year ${value.join(' or ')} of the course`;
		case 'state': return value.length === 8 && value.includes('Assam') && value.includes('Tripura') ? 'Resident of a North Eastern state' : `Resident of ${value.join(' or ')}`;
		case 'stream': return `Course in ${value.join(', ').replace(/, ([^,]*)$/, ' or $1')}`;
		default: return `${field} ${operator} ${asList(value).join(', ')}`;
	}
}

const BOUND = new Set(['familyIncome', 'percentage', 'cgpa', 'age']);
const side = operator => operator === 'LT' || operator === 'LTE' ? 'upper' : operator === 'EQ' ? 'exact' : 'lower';

/** Combines criteria for one field without letting a weaker source silently override a stronger one. */
function consolidateField(field, items) {
	if (BOUND.has(field)) {
		const groups = new Map();
		for (const item of items) {
			const key = `${side(item.operator)}|${(item.scope ?? []).join()}`;
			groups.set(key, [...(groups.get(key) ?? []), item]);
		}
		const values = [...groups.values()].flatMap(group => {
			const distinct = [];
			for (const item of group) {
				const known = distinct.find(other => other.value === item.value && other.operator === item.operator);
				if (known) { if (known.exam !== item.exam) delete known.exam; known.evidence ??= item.evidence; } else distinct.push({ ...item });
			}
			if (distinct.length === 1) return distinct;
			// Same limit, once strict and once not: a reviewed rule decides, otherwise the wording is unclear only at the exact value.
			return [{ ...distinct[0], variants: distinct.map(({ operator, value, basis, evidence }) => ({ operator, value, basis, evidence })), conflict: true }];
		});
		// Several different age ranges mean the limit depends on the class, which is not one requirement.
		return field === 'age' && values.some(item => item.conflict) ? [{ ...values[0], variants: values.flatMap(item => item.variants ?? [item]), conflict: true, dependsOnLevel: true }] : values;
	}
	if (field === 'educationLevel') {
		const by = basis => items.filter(item => item.basis === basis);
		const union = list => LEVELS.filter(level => list.some(item => asList(item.value).includes(level)));
		const layers = [by('recorded_rule'), by('eligibility_text'), by('title'), by('description'), by('catalogue')].filter(list => list.length);
		let current = { ...layers[0][0], value: union(layers[0]) };
		for (const layer of layers.slice(1)) {
			const narrowed = current.value.filter(level => union(layer).includes(level));
			if (narrowed.length && narrowed.length < current.value.length) current = { ...current, value: narrowed, evidence: current.evidence ?? layer[0].evidence };
			current.evidence ??= layer[0].evidence;
		}
		return current.value.length ? [current] : [];
	}
	if (field === 'state' || field === 'casteCategory' || field === 'stream' || field === 'studyYear') {
		const strong = items.filter(item => !item.indicative);
		if (!strong.length) return items.slice(0, 1);
		const first = strong.find(item => item.evidence) ?? strong[0];
		const same = strong.filter(item => item.basis === first.basis);
		let value = [...new Set(same.flatMap(item => asList(item.value)))], possible;
		if (field === 'state') {
			// Wording that reaches past the scheme's own state (border villages, partner states) needs checking, not assuming.
			const scope = strong.find(item => item.basis === 'catalogue')?.value ?? [];
			const inside = value.filter(state => scope.includes(state));
			if (inside.length && inside.length < value.length) { possible = value.filter(state => !scope.includes(state)); value = inside; }
		}
		return [{ ...first, value, ...(possible ? { possible } : {}),
			...(field === 'casteCategory' ? { communities: [...new Set(strong.flatMap(item => item.communities ?? []))] } : {}),
			...(strong.every(item => item.alternative) || strong.some(item => item.basis === 'title' && item.alternative) ? { alternative: true } : { alternative: undefined }) }];
	}
	const strong = items.filter(item => !item.indicative).sort((a, b) => Number(a.alternative === true) - Number(b.alternative === true));
	return [strong.find(item => item.evidence) ?? strong[0] ?? items[0]];
}

/**
 * @returns {{version, criteria, confirm, notes, tree, coverage, benefit, merit}} where
 * `coverage` says how much of the provider's conditions were actually available:
 * 'conditions_read', 'recorded_rules' or 'headline_only'.
 */
export function deriveCriteria(scheme, snapshot = null) {
	const tree = scheme.ruleTree ?? null;
	const recorded = tree ? [] : eligibilityRules(scheme).filter(rule => !UNSAFE_RULE.test(rule.id)).map(rule => fromRule(rule, scheme)).filter(Boolean);
	const title = titleCriteria(scheme), organization = organizationHints(scheme);
	const clauses = eligibilityClauses(scheme, snapshot);
	const text = textCriteria(clauses, { needsReview: snapshot?.quality?.requiresManualReview === true && !(scheme.fieldEvidence ?? []).some(item => item.field === 'eligibility') });
	const description = clauses.length || tree || recorded.length ? { criteria: [], confirm: [] } : descriptionCriteria(scheme);
	const catalogue = [];
	const scope = statesForScope(scheme.state);
	const recognised = scope?.every(state => STATES.includes(state));
	if (recognised) catalogue.push({ field: 'state', operator: 'IN', value: scope, basis: 'catalogue', evidence: null });
	if (!tree && LEVELS.includes(scheme.level)) catalogue.push({ field: 'educationLevel', operator: 'IN', value: [scheme.level], basis: 'catalogue', evidence: null });

	// Titles restrict courses only when the conditions themselves do not name any.
	const all = [...recorded, ...text.criteria, ...title.criteria, ...description.criteria, ...organization.hints, ...catalogue];
	const criteria = [];
	for (const field of new Set(all.map(item => item.field))) criteria.push(...consolidateField(field, all.filter(item => item.field === field)));
	for (const item of criteria) {
		if (text.loosened.has(item.field) && !item.conflict) { item.relaxable = true; item.relaxation = text.loosened.get(item.field); }
		item.label = describeCriterion(item);
	}

	const confirm = [];
	for (const item of [...text.confirm, ...title.confirm, ...description.confirm, ...organization.confirm]) {
		if (item.kind === 'circumstance') {
			const known = confirm.find(other => other.kind === 'circumstance');
			if (known) { known.anyOf = [...new Set([...known.anyOf, ...item.anyOf])]; continue; }
			confirm.push({ ...item });
		} else if (!confirm.some(other => other.kind === item.kind && other.label === item.label)) confirm.push(item);
	}
	for (const item of confirm) if (item.kind === 'circumstance') item.label = item.anyOf.map(key => circumstance(key).label).join('; or ');
	const read = clauses.some(item => item.read?.criteria?.length || item.read?.circumstances);
	const coverage = tree || read ? 'conditions_read' : recorded.some(rule => rule.basis === 'recorded_rule' && rule.evidence && rule.evidence.section !== 'official scheme title') ? 'recorded_rules' : 'headline_only';
	if (scheme.dataQuality?.unknownFields?.includes('eligibility') && !read) confirm.push({ kind: 'manual_review', label: CONFIRMATIONS.manual_review, basis: 'catalogue', evidence: null });
	else if (coverage === 'headline_only') confirm.push({ kind: 'conditions_unread', label: CONFIRMATIONS.conditions_unread, basis: 'catalogue', evidence: null });
	if (scope && !recognised) confirm.push({ kind: 'region', label: `Region covered: ${scope.join(', ')}`, basis: 'catalogue', evidence: null });
	const label = `${scheme.title} ${scheme.officialTitle ?? ''}`;
	return { version: CRITERIA_VERSION, criteria, confirm: confirm.slice(0, 12), notes: text.notes.slice(0, 14), tree, coverage,
		benefit: benefitIn(label), merit: isMeritBased(label) || scheme.category === 'Merit based', state: scope?.length === 1 ? canonicalState(scheme.state) : null };
}
