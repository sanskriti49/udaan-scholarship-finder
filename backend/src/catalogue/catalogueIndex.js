/**
 * The catalogue as a student should see it: one entry per scheme, in English, with its source.
 *
 * Built in memory from the published records and the official text saved for them. Nothing is
 * written back to a scholarship. If it cannot be built, callers carry on with the plain records.
 */
import Scholarship from '../models/Scholarship.js';
import TitleTranslation from '../models/TitleTranslation.js';
import { buildRecord } from '../agents/discovery/records.js';
import { createDiscoveryCatalogue, PUBLISHED } from '../agents/discovery/catalogue.js';
import { isOfficialHost } from '../engine/officialLink.js';
import { translatePublicTitle } from '../services/translationService.js';
import { needsEnglish, tidyTitle, translateToEnglish, translationKey } from './englishTitle.js';
import { familyTitle, groupSchemes } from './schemeFamilies.js';
import { applyLinkChecks, isGone, linkKey } from '../links/goneLinks.js';
import LinkCheck from '../models/LinkCheck.js';
import { createSearcher, prepareDocument } from './catalogueSearch.js';

const SITES = [
	['scholarships.gov.in', 'National Scholarship Portal'], ['mahadbt.maharashtra.gov.in', 'MahaDBT'], ['ssp.karnataka.gov.in', 'Karnataka SSP'], ['scholarship.up.gov.in', 'UP Scholarship Portal'],
	['myscheme.gov.in', 'myScheme'], ['pmsonline.bihar.gov.in', 'Bihar PMS Portal'], ['online-inspire.gov.in', 'INSPIRE Portal'], ['aicte.gov.in', 'AICTE'], ['aicte-india.org', 'AICTE'],
	['ongcscholar.org', 'ONGC Scholar'], ['reliancefoundation.org', 'Reliance Foundation'], ['licindia.in', 'LIC'],
];
const hostOf = url => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return null; } };
export function siteName(url) {
	const host = hostOf(url);
	return host ? SITES.find(([domain]) => host === domain || host.endsWith(`.${domain}`))?.[1] ?? host : null;
}
const pageOf = url => String(url ?? '').replace(/#:~:.*$/, '').replace(/[/#]+$/, '').toLowerCase();

/** The most useful official link, described as what it is. `find` is the name to look for when a site lists many schemes. */
function describeAction(record, shared) {
	const { apply } = record.source; if (!apply) return null;
	const site = siteName(apply.url), many = shared.get(pageOf(apply.url)) > 1, { detailUrl } = record.source;
	// On a page that lists every scheme, the saved link jumps to this scheme's own row.
	const url = apply.kind === 'portal' && many && detailUrl && pageOf(detailUrl) === pageOf(apply.url) ? detailUrl : apply.url;
	// The scheme's own page is gone, so all that can be offered is the site and the name to search for.
	if (apply.moved) return { url, kind: 'portal', site, official: apply.official, label: `Go to ${site}`, find: record.title, moved: true };
	return { url, kind: apply.kind, site, official: apply.official,
		label: apply.kind === 'apply' ? `Apply on ${site}` : many ? `Find it on ${site}` : 'Open official page', find: many ? record.title : null };
}
function describeSource(record) {
	const { detailUrl, guidelinesUrl, verification } = record.source, url = detailUrl ?? verification.url; if (!url) return null;
	const rules = guidelinesUrl && pageOf(guidelinesUrl) !== pageOf(url) ? { url: guidelinesUrl, pdf: /\.pdf(?:$|[?#])/i.test(guidelinesUrl), site: siteName(guidelinesUrl) } : null;
	return { url, site: siteName(url), official: isOfficialHost(url), checkedAt: verification.checkedAt, rules, ...(isGone(url) ? { gone: true } : {}) };
}

const value = (record, field) => record.criteria.criteria.find(item => item.field === field && !item.indicative)?.value ?? null;
/** The closest of the site's own categories, used only where a source gives none. */
function categoryOf(record) {
	if (value(record, 'gender') === 'Female') return 'Women';
	if (value(record, 'isMinority')) return 'Minority';
	const category = value(record, 'casteCategory');
	if (Array.isArray(category) && category.some(name => ['SC', 'ST', 'OBC'].includes(name))) return 'SC / ST / OBC';
	return record.merit ? 'Merit based' : value(record, 'familyIncome') !== null ? 'Need based' : null;
}
const STEM = ['Engineering', 'Science', 'Computer Applications', 'Medical', 'Pharmacy', 'Architecture', 'Agriculture'];
const CATEGORY_TESTS = {
	Women: record => value(record, 'gender') === 'Female', Minority: record => value(record, 'isMinority') === true, 'Merit based': record => record.merit === true,
	'SC / ST / OBC': record => (value(record, 'casteCategory') ?? []).some?.(name => ['SC', 'ST', 'OBC'].includes(name)) ?? false,
	'Need based': record => value(record, 'familyIncome') !== null, STEM: record => (value(record, 'stream') ?? []).some?.(name => STEM.includes(name)) ?? false,
};

function amountOf(record) {
	const { amount } = record; if (!amount) return null;
	const single = !amount.varies && amount.max;
	return { value: amount.max ?? null, currency: 'INR', period: single ? amount.period ?? undefined : undefined, ...(single && amount.months ? { months: amount.months } : {}), ...(single && amount.period ? {} : { displayString: amount.display }), readFrom: amount.basis };
}
const BOILERPLATE = /^Listed on\b/i;

/** Pure: turns records into the student's view. Exported for tests. */
export function assembleCatalogue(schemes, { snapshots = new Map(), english = new Map(), now = new Date() } = {}) {
	const documents = new Map(schemes.map(scheme => [String(scheme._id), scheme]));
	const inEnglish = text => needsEnglish(text) ? english.get(translationKey(text)) ?? null : null;
	const records = schemes.map(scheme => ({ ...buildRecord(scheme, snapshots.get(scheme.officialLinks?.guidelinesUrl) ?? null, now), sourceId: scheme.primarySourceId ?? null }));
	for (const record of records) record.providerName = inEnglish(record.provider) ?? record.providerEnglish ?? record.provider;
	const shared = new Map();
	for (const { source } of records) if (source.apply) { const page = pageOf(source.apply.url); shared.set(page, (shared.get(page) ?? 0) + 1); }

	const entries = new Map();
	const displayTitle = record => needsEnglish(record.title) ? inEnglish(record.title) ?? record.englishSummary ?? record.title : tidyTitle(record.title);
	for (const record of records) {
		const title = displayTitle(record), foreign = needsEnglish(record.title);
		const scheme = documents.get(record.id), about = String(scheme.summary || scheme.description || '').trim();
		entries.set(record.id, { record, title, provider: record.providerName, translated: foreign && title !== record.title ? inEnglish(record.title) ? 'machine' : 'summary' : null,
			action: describeAction(record, shared), source: describeSource(record), amount: scheme.amount ?? amountOf(record), category: scheme.category || categoryOf(record),
			summary: !about || BOILERPLATE.test(about) || needsEnglish(about) ? null : about });
	}

	const families = new Map();
	for (const group of groupSchemes(records)) {
		const lead = group.members[0].record, entry = entries.get(lead.id);
		const family = { key: group.key, by: group.by, title: group.members.length > 1 ? tidyTitle(familyTitle(entry.title, group.by)) : entry.title, versions: group.members.map(({ record, label }) => ({ id: record.id, label })), folded: new Map() };
		for (const { record, alsoListed } of group.members) {
			entries.get(record.id).family = family;
			entries.get(record.id).alsoListed = alsoListed.map(item => item.id);
			for (const item of alsoListed) { entries.get(item.id).family = family; family.folded.set(item.id, [...(family.folded.get(item.id) ?? []), record.id]); }
		}
		// Only what every version requires may be said about the scheme as a whole.
		const [first, ...others] = group.members.map(({ record }) => record.criteria.criteria.filter(item => !item.indicative).map(item => item.label));
		family.shared = first.filter(label => others.every(labels => labels.includes(label)));
		families.set(group.key, family);
	}

	const searchable = records.map(record => { const scheme = documents.get(record.id), entry = entries.get(record.id);
		return prepareDocument({ record, title: `${entry.title} ${entry.family.title}`, original: record.title, provider: entry.provider, providerOriginal: record.provider, tags: scheme.tags ?? [], category: entry.category, description: entry.summary ?? '' }); });
	const search = createSearcher(searchable);

	const version = id => { const { record, title, provider, amount, source } = entries.get(id); return { id, slug: record.slug, title, provider, status: record.deadline.status, closesAt: record.deadline.closesAt, amount: amount ?? null, site: source?.site ?? null }; };
	return {
		size: records.length, families: families.size,
		has: id => entries.has(String(id)),
		entry: id => entries.get(String(id)) ?? null,
		document: id => documents.get(String(id)) ?? null,
		familyKey: id => entries.get(String(id))?.family.key ?? null,
		/** An entry that only repeats another website's listing stands for the versions it repeats. */
		represents(id) { const folded = entries.get(String(id))?.family.folded.get(String(id)); return folded ?? [String(id)]; },
		search,
		/** Ids whose official text settles a filter either way. A record that says nothing appears in neither list. */
		levelMatches(level) { const known = records.filter(record => record.levels); return { yes: known.filter(record => record.levels.includes(level)).map(record => record.id), no: known.filter(record => !record.levels.includes(level)).map(record => record.id) }; },
		categoryMatches: category => CATEGORY_TESTS[category] ? records.filter(CATEGORY_TESTS[category]).map(record => record.id) : [],
		/** Adds the student's view to a stored scholarship. The official title and provider stay as they are. */
		present(scheme, { family: grouped = true } = {}) {
			const entry = entries.get(String(scheme._id ?? scheme.id)); if (!entry) return scheme;
			const { record, family } = entry, quotes = record.evidence;
			const condition = item => { const quote = Number.isInteger(item.evidence) ? quotes[item.evidence] : null; return { name: item.field ?? item.kind, label: item.label, ...(item.indicative ? { indicative: true } : {}), ...(quote ? { quote: quote.quote, url: isGone(quote.url) ? null : quote.url ?? null, page: quote.page ?? null } : {}) }; };
			return { ...scheme, amount: scheme.amount ?? entry.amount, category: scheme.category || entry.category, listing: {
				title: entry.title, provider: entry.provider, translated: entry.translated, summary: entry.summary, action: entry.action, source: entry.source,
				alsoListed: entry.alsoListed?.map(id => { const other = entries.get(id).source; return other && !other.gone ? { url: other.url, site: other.site, checkedAt: other.checkedAt } : null; }).filter(Boolean) ?? [],
				removed: [scheme.officialLinks?.guidelinesUrl, scheme.officialLinks?.detailUrl, scheme.officialLinks?.listingUrl, scheme.applicationLink, scheme.sourceUrl, ...quotes.map(item => item.url)].filter(isGone).map(linkKey).filter((url, at, all) => all.indexOf(url) === at),
				levels: record.levels, benefit: record.benefit, coverage: record.criteria.coverage, conditions: record.criteria.criteria.map(condition), confirm: record.criteria.confirm.map(condition),
				family: grouped && family.versions.length > 1 ? { title: family.title, by: family.by, shared: family.shared, versions: family.versions.map(({ id, label }) => ({ ...version(id), label })) } : null,
			} };
		},
		missingEnglish: () => [...new Set(records.flatMap(record => [record.title, record.provider]).filter(text => needsEnglish(text) && !english.has(translationKey(text))))],
	};
}

const stamp = (count, changed) => `${count}|${new Date(changed ?? 0).getTime()}`;
const printOf = schemes => stamp(schemes.length, schemes.reduce((latest, scheme) => Math.max(latest, new Date(scheme.updatedAt ?? 0).getTime()), 0));
const pause = () => new Promise(resolve => setImmediate(resolve));

export function createCatalogueIndex({
	catalogue = createDiscoveryCatalogue({ timeoutMs: 15000 }),
	loadSchemes = () => Scholarship.find(PUBLISHED).select('-legacySnapshot -reviewLock -__v').lean(),
	fingerprint = async () => { const [row] = await Scholarship.aggregate([{ $match: PUBLISHED }, { $group: { _id: null, count: { $sum: 1 }, changed: { $max: '$updatedAt' } } }]); return row ? stamp(row.count, row.changed) : null; },
	loadEnglish = async () => new Map((await TitleTranslation.find({}).select('key english').lean()).map(row => [row.key, row.english])),
	saveEnglish = row => TitleTranslation.updateOne({ key: row.key }, { $set: row }, { upsert: true }),
	loadLinkChecks = () => LinkCheck.find({}).select('-_id url gone').lean(),
	translate = translatePublicTitle, onChange = () => {}, checkEveryMs = 60000, rebuildAfterMs = 3600000, now = Date.now, logger = console,
} = {}) {
	let current = null, builtAt = 0, checkedAt = 0, print = null, building = null, filling = null;

	async function build(nextPrint) {
		const schemes = await loadSchemes(); if (!schemes?.length) return null;
		const urls = [...new Set(schemes.map(scheme => scheme.officialLinks?.guidelinesUrl).filter(Boolean))];
		const versions = await catalogue.snapshotVersions(urls); await pause();
		const nextPrintNow = nextPrint ?? printOf(schemes);
		const saved = await catalogue.snapshots([...versions.values()].map(item => item.id)), byId = new Map(saved.map(item => [String(item._id), item])); await pause();
		// Without saved checks the links stay as they are now.
		const [english, checks] = await Promise.all([loadEnglish().catch(() => new Map()), loadLinkChecks().catch(() => null)]);
		if (checks) applyLinkChecks(checks);
		const next = assembleCatalogue(schemes, { snapshots: new Map([...versions].map(([url, item]) => [url, byId.get(item.id)]).filter(([, item]) => item)), english, now: new Date(now()) });
		current = next; builtAt = checkedAt = now(); print = nextPrintNow;
		return next;
	}
	/** Finds English wording for titles that have none yet, a few at a time, then refreshes the view once. */
	function fillEnglish(index) {
		const missing = index.missingEnglish(); if (!missing.length || filling) return filling;
		filling = (async () => {
			let saved = 0, failures = 0;
			for (let at = 0; at < missing.length && failures < 4; at += 3) await Promise.all(missing.slice(at, at + 3).map(async original => {
				try { const found = await translateToEnglish(original, translate); if (found) { await saveEnglish({ key: translationKey(original), original, ...found }); saved++; } }
				catch { failures++; }
			}));
			if (saved) { await refresh(print); await onChange(); }
		})().catch(error => logger.warn('[Catalogue] English titles could not be completed:', error.message)).finally(() => { filling = null; });
		return filling;
	}
	const refresh = nextPrint => building ??= build(nextPrint).finally(() => { building = null; });

	async function check() {
		checkedAt = now();
		const nextPrint = await fingerprint();
		if (nextPrint !== print || now() - builtAt > rebuildAfterMs) { const index = await refresh(nextPrint); if (index) fillEnglish(index); }
	}
	return {
		/** The current view, or null when it cannot be built. A slightly old view is served while a new one is made. */
		async get() {
			try {
				if (current) { if (now() - checkedAt > checkEveryMs) check().catch(error => logger.warn('[Catalogue] Refresh failed:', error.message)); return current; }
				if (now() - checkedAt < 15000 && checkedAt && !building) return null;
				const index = await (building ?? refresh(null));
				if (!index) checkedAt = now();
				if (index) fillEnglish(index);
				return index;
			} catch (error) { checkedAt = now(); logger.warn('[Catalogue] Using plain records:', error.message); return null; }
		},
		/** Rebuilds now, for changes the records themselves do not show. */
		async rebuild() { await building; if (current) await refresh(print); },
		settled: async () => { await building; await filling; },
	};
}
