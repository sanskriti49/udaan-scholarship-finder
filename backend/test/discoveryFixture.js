import { DiscoveryError } from '../src/agents/discovery/contracts.js';
import { scopeValues } from '../src/agents/discovery/catalogue.js';

export const NOW = new Date('2026-11-10T06:30:00.000Z');
let serial = 0;
const day = offset => new Date(NOW.getTime() + offset * 864e5);
export const cycle = (from, to, extra = {}) => ({ academicYear: '2026-27', applicationType: 'fresh', opensAt: day(from), closesAt: day(to), ...extra });

/** A published catalogue document. `eligibility` lines become official eligibility evidence. */
export function scheme({ title = `Scheme ${serial + 1}`, eligibility = [], amount, id = String(++serial).padStart(24, '0'), url = `https://provider.gov.in/${id}`, ...rest } = {}) {
	const evidence = (field, quote) => ({ field, quote, url, fetchedAt: day(-1), locator: `${field} section`, authorityTier: 1 });
	return { _id: id, title, organization: `Department ${id}`, sourceType: 'Government', state: 'All India', authorityTier: 1, status: 'unknown', applicationLink: `${url}/apply`,
		fieldEvidence: [evidence('title', title), ...eligibility.map(line => evidence('eligibility', line)), ...(amount ? [evidence('amount', amount)] : [])],
		freshness: { lastVerifiedAt: day(-1), staleAfterHours: 72 }, dataQuality: { unknownFields: [] }, publication: { state: 'published' }, ...rest };
}

/** In-memory stand-in for the Mongo catalogue with the same contract and injectable failures. */
export function memoryCatalogue(schemes, { snapshots = [], fail = () => false } = {}) {
	const calls = [];
	const guard = (operation, detail) => { calls.push({ operation, detail }); if (fail(operation, detail, calls)) throw new Error(`simulated ${operation} failure`); };
	return {
		calls,
		async scope(state) {
			guard('scope', state);
			const values = scopeValues([...new Set(schemes.map(item => item.state ?? null))], state);
			return { ...values, catalogueSize: schemes.length, otherStates: schemes.filter(item => values.elsewhere.includes(item.state ?? null)).length };
		},
		async search(lane, scope, limit = 150) {
			guard('search', lane.id);
			const allowed = { home: scope.home, national: scope.national, open: scope.hasState ? [...scope.home, ...scope.national] : null, loose: scope.hasState ? [...scope.home, ...scope.national, ...scope.unrecognised] : null, any: null }[lane.scope];
			const pattern = lane.pattern ? new RegExp(lane.pattern, 'iu') : null;
			const text = item => [item.title, item.officialTitle, item.organization, item.description, ...(item.tags ?? []), item.category, ...(item.fieldEvidence ?? []).map(ref => ref.quote)].filter(Boolean).join('\n');
			const found = schemes.filter(item => (!allowed || allowed.includes(item.state ?? null)) && (!lane.providers || lane.providers.includes(item.sourceType)) && (!pattern || pattern.test(text(item))));
			return { ids: found.slice(0, limit).map(item => String(item._id)), truncated: found.length > limit };
		},
		async load(ids) { guard('load', ids.length); return structuredClone(schemes.filter(item => ids.includes(String(item._id))).map(item => ({ ...item, _id: String(item._id) }))); },
		async snapshotVersions(urls) { guard('snapshotVersions', urls.length); return new Map(snapshots.filter(item => urls.includes(item.url)).map(item => [item.url, { id: String(item._id), textHash: item.textHash }])); },
		async snapshots(ids) { guard('snapshots', ids.length); return structuredClone(snapshots.filter(item => ids.includes(String(item._id))).map(item => ({ ...item, _id: String(item._id) }))); },
	};
}
export { DiscoveryError };
