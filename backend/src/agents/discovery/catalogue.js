/** Read-only catalogue access for discovery. Every query is bounded and only sees published schemes. */
import Scholarship from '../../models/Scholarship.js';
import SourceSnapshot from '../../models/SourceSnapshot.js';
import mongoose from 'mongoose';
import { STATES, statesForScope } from '../../engine/eligibilityLexicon.js';
import { LIMITS } from './contracts.js';

export const PUBLISHED = { 'publication.state': 'published', legacy: { $ne: true } };
const TEXT_FIELDS = ['title', 'officialTitle', 'organization', 'description', 'tags', 'category', 'fieldEvidence.quote'];
const HIDDEN = '-legacySnapshot -reviewLock -__v';
const objectIds = ids => ids.filter(id => mongoose.isValidObjectId(id)).map(id => new mongoose.Types.ObjectId(String(id)));

/** Which stored `state` values are open to an applicant. Read from the data, so new spellings and regions need no alias list. */
export function scopeValues(stored, applicantState) {
	const home = [], national = [], elsewhere = [], unrecognised = [];
	for (const value of stored) {
		const states = statesForScope(value);
		if (states === null) national.push(value);
		else if (applicantState && states.includes(applicantState)) home.push(value);
		else if (states.some(state => !STATES.includes(state))) unrecognised.push(value);
		else elsewhere.push(value);
	}
	return { home, national, elsewhere, unrecognised };
}

export function createDiscoveryCatalogue({ timeoutMs = LIMITS.laneTimeoutMs } = {}) {
	return {
		async scope(applicantState) {
			const counts = await Scholarship.aggregate([{ $match: PUBLISHED }, { $group: { _id: { $ifNull: ['$state', null] }, count: { $sum: 1 } } }]).option({ maxTimeMS: timeoutMs });
			const values = scopeValues(counts.map(item => item._id), applicantState), size = new Map(counts.map(item => [item._id, item.count]));
			const total = list => list.reduce((sum, value) => sum + size.get(value), 0);
			return { ...values, catalogueSize: total(counts.map(item => item._id)), otherStates: total(values.elsewhere) };
		},
		/** @returns ids ordered by how actionable they are, plus whether the limit was reached. */
		async search(lane, scope, limit = LIMITS.laneResults) {
			const match = { ...PUBLISHED };
			const allowed = { home: scope.home, national: scope.national, open: scope.hasState ? [...scope.home, ...scope.national] : null, loose: scope.hasState ? [...scope.home, ...scope.national, ...scope.unrecognised] : null, any: null }[lane.scope];
			if (allowed) match.state = { $in: allowed };
			if (lane.providers) match.sourceType = { $in: lane.providers };
			if (lane.pattern) match.$or = TEXT_FIELDS.map(field => ({ [field]: { $regex: lane.pattern, $options: 'i' } }));
			const rows = await Scholarship.aggregate([{ $match: match },
				{ $project: { order: { $switch: { branches: [{ case: { $in: ['$status', ['open', 'closing_soon']] }, then: 0 }, { case: { $eq: ['$status', 'closed'] }, then: 2 }], default: 1 } }, tier: { $ifNull: ['$authorityTier', 9] } } },
				{ $sort: { order: 1, tier: 1, _id: 1 } }, { $limit: limit + 1 }, { $project: { _id: 1 } }]).option({ maxTimeMS: timeoutMs });
			return { ids: rows.slice(0, limit).map(row => String(row._id)), truncated: rows.length > limit };
		},
		async load(ids) {
			return Scholarship.find({ ...PUBLISHED, _id: { $in: objectIds(ids) } }).select(HIDDEN).maxTimeMS(timeoutMs).lean();
		},
		/** Latest saved copy of each guideline, without its text. */
		async snapshotVersions(urls) {
			if (!urls.length) return new Map();
			const rows = await SourceSnapshot.aggregate([{ $match: { url: { $in: urls } } }, { $sort: { url: 1, lastSeenAt: -1 } }, { $group: { _id: '$url', id: { $first: '$_id' }, textHash: { $first: '$textHash' } } }]).option({ maxTimeMS: timeoutMs });
			return new Map(rows.map(row => [row._id, { id: String(row.id), textHash: row.textHash }]));
		},
		async snapshots(ids) {
			// The saved texts are large. Asking for a long list in parts takes about a third of the time.
			const parts = ids.length > 20 ? 4 : 1;
			const found = await Promise.all(Array.from({ length: parts }, (_, part) => SourceSnapshot.find({ _id: { $in: objectIds(ids.filter((_, at) => at % parts === part)) } }).select('-html').maxTimeMS(timeoutMs).lean()));
			return found.flat();
		},
	};
}
