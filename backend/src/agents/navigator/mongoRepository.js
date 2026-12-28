import { discoveryFilters } from "./retrievalCoverage.js";
import { queryTerms } from "./passages.js";
import { stateSpellings } from "../../engine/stateVocabulary.js";
import { currentSession } from "../../engine/academicCycle.js";
import Scholarship from "../../models/Scholarship.js";
import SourceSnapshot from "../../models/SourceSnapshot.js";
import { targetName, withinTargetScope } from './researchTargets.js';
import { reciprocalRankFusion } from './semanticRanking.js';
import { catalogueMaterial, EMBEDDING_FIELDS } from './semanticIndex.js';

const PUBLIC = { "publication.state": "published", legacy: { $ne: true } };
const SCHEME_FIELDS = "title officialTitle organization amount applicationLink officialLinks publication legacy level state eligibility ruleTree rules requiredDocuments currentCycle freshness fieldEvidence dataQuality dataHash provenanceQuotes description sourceType sourceUrl category authorityTier";
const SNAPSHOT_FIELDS = "sourceId url kind fetchedAt textHash sha256 text pages quality documentDate fetchMethod capturedSourceType authorityTier";
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const FILLERS = new Set("a an and are as at be been being by can could do does for from had has have help how i im in into is it its me my of on or our please scholarship scholarships search show some student students tell than that the their them there these they this those to us was we were what when eligible eligibility apply qualify get where which who will with would you your find finding looking want need s".split(" "));
const wordsOf = query => [...new Set(query.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [])].filter(word => !FILLERS.has(word)).slice(0, 12);
const wordPattern = words => `(?<![\\p{L}\\p{M}\\p{N}])(?:${words.map(escape).join("|")})(?![\\p{L}\\p{M}\\p{N}])`;
const projection = Object.fromEntries(SCHEME_FIELDS.split(" ").map(field => [field, 1]));

const hasDetails = applicant => ['educationLevel', 'state', 'gender', 'casteCategory', 'stream', 'familyIncome', 'hasDisability'].some(field => applicant?.[field] != null && applicant[field] !== '');
const SCHOOL = ['Class 10', 'Class 12'];

/**
 * Leaves out schemes recorded for another state or another level of study. Records that do not say
 * are kept, and a state or level named in the question always takes precedence.
 */
function applicantFilters(applicant, retrieval, asked) {
	if (!hasDetails(applicant)) return [];
	const named = field => (retrieval?.requirements ?? []).some(item => item.field === field && item.origin !== 'profile' && item.operator === 'include' && item.role !== 'applicant_domicile' && item.role !== 'applicant_current');
	const requirements = [];
	if (applicant.state && !asked.state && !asked.states && !named('state')) requirements.push({ field: 'state', value: [applicant.state, 'All India'] });
	if (applicant.educationLevel && !asked.level && !asked.levels && !named('educationLevel')) requirements.push({ field: 'educationLevel', value: SCHOOL.includes(applicant.educationLevel) ? SCHOOL : [applicant.educationLevel] });
	return discoveryFilters({ requirements: requirements.map(item => ({ ...item, operator: 'include', stage: 'metadata' })) });
}

/** Orders schemes by recorded fit. This only decides what is read first; the rule checks decide eligibility. */
function applicantScore(applicant) {
	if (!hasDetails(applicant)) return 0;
	const terms = [], score = (condition, points) => terms.push({ $cond: [condition, points, 0] });
	const list = field => ({ $cond: [{ $isArray: `$eligibility.${field}` }, `$eligibility.${field}`, []] });
	if (applicant.state) score({ $in: [{ $toLower: { $ifNull: ['$state', ''] } }, stateSpellings(applicant.state).map(value => value.toLowerCase())] }, 3);
	if (applicant.educationLevel) score({ $eq: ['$level', applicant.educationLevel] }, 2);
	if (applicant.casteCategory) {
		score({ $in: [applicant.casteCategory, list('casteCategories')] }, 3);
		score({ $and: [{ $gt: [{ $size: list('casteCategories') }, 0] }, { $not: [{ $in: [applicant.casteCategory, list('casteCategories')] }] }] }, -5);
	}
	if (applicant.gender) {
		score({ $eq: ['$eligibility.gender', applicant.gender] }, 2);
		score({ $and: [{ $in: ['$eligibility.gender', ['Male', 'Female']] }, { $ne: ['$eligibility.gender', applicant.gender] }] }, -5);
	}
	if (applicant.stream) score({ $in: [applicant.stream, list('eligibleStreams')] }, 2);
	if (applicant.familyIncome != null) {
		const max = { $isNumber: '$eligibility.familyIncome.max' };
		score({ $and: [max, { $gte: ['$eligibility.familyIncome.max', applicant.familyIncome] }] }, 1);
		score({ $and: [max, { $lt: ['$eligibility.familyIncome.max', applicant.familyIncome] }] }, -5);
	}
	if (applicant.hasDisability != null) score({ $eq: ['$eligibility.disabilityRequired', true] }, applicant.hasDisability ? 3 : -5);
	return { $add: [0, ...terms] };
}

/**
 * Puts schemes that can be applied for now ahead of closed rounds and old editions, so that a
 * large catalogue cannot fill the shortlist with notices nobody can use.
 */
function roundScore(now) {
	if (!now) return 0;
	const { start } = currentSession(now), passed = { $and: [{ $eq: [{ $type: '$currentCycle.closesAt' }, 'date'] }, { $lt: [{ $max: ['$currentCycle.closesAt', '$currentCycle.latestPossibleClosesAt'] }, now] }] };
	const labelled = { $convert: { input: { $substrCP: [{ $ifNull: ['$currentCycle.academicYear', ''] }, 0, 4] }, to: 'int', onError: null, onNull: null } };
	const names = { $concat: [{ $ifNull: ['$title', ''] }, ' ', { $ifNull: ['$officialTitle', ''] }] };
	const older = Array.from({ length: 12 }, (_, index) => start - 1 - index).join('|'), present = `${start}|${start + 1}`;
	return { $switch: { branches: [
		{ case: passed, then: -2 },
		{ case: { $and: [{ $ne: [labelled, null] }, { $gte: [labelled, start] }] }, then: 2 },
		{ case: { $and: [{ $ne: [labelled, null] }, { $lt: [labelled, start] }] }, then: -2 },
		{ case: { $and: [{ $regexMatch: { input: names, regex: `\\b(?:${older})\\b` } }, { $not: [{ $regexMatch: { input: names, regex: `\\b(?:${present})\\b` } }] }] }, then: -2 },
	], default: 0 } };
}

export function createMongoResearchRepository({ ScholarshipModel = Scholarship, SnapshotModel = SourceSnapshot, semantic = null, mode = 'hybrid', selectDiscovery = null } = {}) {
	const searchFields = semantic ? `${SCHEME_FIELDS} ${EMBEDDING_FIELDS}` : SCHEME_FIELDS;
	const searchProjection = Object.fromEntries(searchFields.split(' ').map(field => [field, 1]));
	async function searchTargets(retrieval, limit) {
		const targets = retrieval.targets.filter(target => target.operator === 'include');
		const perTarget = Math.max(1, Math.floor(limit / targets.length));
		const queues = await Promise.all(targets.map(async target => {
			const name = targetName(target.name);
			if (!name.core.length) return [];
			const matchesName = { $or: ['title', 'officialTitle'].map(field => ({ $and: name.core.map(word => ({ [field]: { $regex: wordPattern([word]), $options: 'i' } })) })) };
			const rows = await ScholarshipModel.aggregate([
				{ $match: { $and: [PUBLIC, matchesName] } },
				{ $set: { _targetAudience: name.audience.length ? { $cond: [{ $regexMatch: { input: { $concat: [{ $ifNull: ['$title', ''] }, ' ', { $ifNull: ['$officialTitle', ''] }] }, regex: wordPattern(name.audience), options: 'i' } }, 1, 0] } : 0 } },
				{ $sort: { _targetAudience: -1, authorityTier: 1, _id: 1 } }, { $limit: perTarget }, { $project: projection },
			]).option({ maxTimeMS: 3000 });
			return rows.filter(row => withinTargetScope(row, retrieval));
		}));
		const result = [], seen = new Set();
		for (let depth = 0; result.length < limit && queues.some(queue => depth < queue.length); depth++) for (const queue of queues) {
			const row = queue[depth], id = String(row?._id);
			if (row && !seen.has(id) && result.length < limit) { seen.add(id); result.push(row); }
		}
		return result;
	}
	return {
		...(semantic ? { rankPassages: semantic.rankPassages } : {}),
		async getRecentSnapshot(url, since) {
			return SnapshotModel.findOne({ url, fetchedAt: { $gte: since }, fetchMethod: 'static', capturedSourceType: null }).sort({ fetchedAt: -1 }).maxTimeMS(3000).lean();
		},
		async saveSnapshot(snapshot) {
			const { _id: ignoredId, id: ignoredAlias, ...capture } = snapshot;
			try { return await SnapshotModel.findOneAndUpdate({ url: snapshot.url, textHash: snapshot.textHash }, { $setOnInsert: { ...capture, firstSeenAt: snapshot.fetchedAt, lastSeenAt: snapshot.fetchedAt } }, { upsert: true, returnDocument: 'after', lean: true, maxTimeMS: 3000 }); }
			catch (error) { if (error.code !== 11000) throw error; return SnapshotModel.findOne({ url: snapshot.url, textHash: snapshot.textHash }).maxTimeMS(3000).lean(); }
		},
		async searchPublished({ query = "", level, state, incomeCeiling, levels, states, excludeLevels, excludeStates, limit = 8, retrieval = null, applicant = null, now = null }) {
			if (retrieval?.targets?.some(target => target.operator === 'include')) return searchTargets(retrieval, Math.max(1, Math.min(Number.isInteger(limit) ? limit : 8, 48)));
			const conditions = [PUBLIC];
			const words = retrieval ? [...new Set(retrieval.discovery.flatMap(queryTerms))] : wordsOf(query);
			if (level) conditions.push({ $or: [{ level }, { level: null }] });
			if (state) conditions.push({ state: { $in: [state, "All India", null] } });
			if (!retrieval && levels) conditions.push({ level: { $in: levels } });
			if (!retrieval && states) conditions.push({ state: { $in: states } });
			if (!retrieval && excludeLevels) conditions.push({ level: { $exists: true, $ne: null, $nin: excludeLevels } });
			if (!retrieval && excludeStates) conditions.push({ state: { $exists: true, $ne: null, $nin: excludeStates } });
			if (retrieval) conditions.push(...discoveryFilters(retrieval));
			conditions.push(...applicantFilters(applicant, retrieval, { level, state, levels, states }));
			const boundedLimit = Math.max(1, Math.min(Number.isInteger(limit) ? limit : 8, retrieval ? 48 : 8));
			const text = retrieval?.discovery.join(' ') || query;
			const semanticRanking = semantic && text.trim() && !retrieval?.open ? semantic.discovery({ conditions, text, scored: Boolean(selectDiscovery), inScope: row => withinTargetScope(row, retrieval) }) : null;
			const lexicalConditions = [...conditions];
			if (!retrieval && words.length) lexicalConditions.push({ $or: ["title", "organization", "description", "tags"].map(field => ({ [field]: { $regex: wordPattern(words), $options: "i" } })) });
			const groups = retrieval ? [...new Set(retrieval.discovery)].map(queryTerms).filter(terms => terms.length) : [];
            const countGroups = field => ({ $sum: groups.map(terms => ({ $cond: [{ $regexMatch: { input: field, regex: wordPattern(terms), options: 'i' } }, 1, 0] })) });
            const countMatches = field => ({ $sum: words.map(word => ({ $cond: [{ $regexMatch: { input: field, regex: wordPattern([word]), options: "i" } }, 1, 0] })) });
			const genders = retrieval?.requirements.filter(r => r.field === 'gender' && r.operator === 'include').flatMap(r => Array.isArray(r.value) ? r.value : [r.value]) ?? [];
			const fundedLevels = retrieval?.requirements.filter(r => r.field === 'educationLevel' && r.role === 'funding' && r.operator === 'include').flatMap(r => Array.isArray(r.value) ? r.value : [r.value]) ?? [];
			const pipeline = [
				{ $match: { $and: lexicalConditions } },
				{ $set: { _navigatorText: { $concat: [
					...["title", "organization", "description"].flatMap(field => [{ $ifNull: [`$${field}`, ""] }, " "]),
					{ $reduce: { input: { $ifNull: ["$fieldEvidence", []] }, initialValue: "", in: { $concat: ["$$value", " ", { $ifNull: ["$$this.quote", ""] }] } } },
					{ $reduce: { input: { $ifNull: ["$tags", []] }, initialValue: "", in: { $concat: ["$$value", " ", "$$this"] } } },
				] } } },
				{ $set: { _navigatorRequirements: groups.length ? countGroups("$_navigatorText") : 0, _navigatorCoverage: words.length ? countMatches("$_navigatorText") : 0, _navigatorTitleMatches: words.length ? countMatches({ $ifNull: ["$title", ""] }) : 0,
					_navigatorApplicant: applicantScore(applicant), _navigatorRound: roundScore(now),
					_navigatorKnownLevel: level ? { $cond: [{ $eq: ["$level", level] }, 1, 0] } : 0,
					_navigatorIncomeMatch: incomeCeiling ? { $cond: [{ $isNumber: "$eligibility.familyIncome.max" },
						{ $cond: [{ $eq: ["$eligibility.familyIncome.max", incomeCeiling] }, 3, { $cond: [{ $gte: ["$eligibility.familyIncome.max", incomeCeiling] }, 2, 1] }] }, 0] } : 0 } },
			];
			const topical = { ...(now ? { _navigatorRound: -1 } : {}), ...(retrieval?.open ? { _navigatorApplicant: -1 } : {}), _navigatorRequirements: -1, _navigatorCoverage: -1, _navigatorTitleMatches: -1, _navigatorApplicant: -1, _navigatorKnownLevel: -1, _navigatorIncomeMatch: -1, sortDeadline: 1, _id: 1 };
			if (retrieval) {
				pipeline.push({ $set: {
					_navigatorAudience: { $add: [{ $cond: [{ $in: ['$eligibility.gender', genders] }, 1, 0] }, { $cond: [{ $in: ['$level', fundedLevels] }, 1, 0] }, '$_navigatorApplicant'] },
					_navigatorPolicy: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$officialLinks.guidelinesUrl', ''] } }, 0] }, 1, 0] },
				} }, { $facet: {
					topical: [{ $sort: topical }, { $limit: Math.ceil(boundedLimit / 2) }],
					structured: [{ $sort: { ...(now ? { _navigatorRound: -1 } : {}), _navigatorAudience: -1, _navigatorPolicy: -1, ...topical } }, { $limit: Math.max(1, Math.floor(boundedLimit / 2)) }],
					// A few close matches from ended rounds, so the answer can say they are closed instead of leaving them out silently.
					...(now ? { ended: [{ $match: { _navigatorRound: { $lt: 0 } } }, { $sort: { _navigatorAudience: -1, ...topical } }, { $limit: 8 }] } : {}),
				} }, { $project: { pool: { $concatArrays: ['$topical', '$structured', ...(now ? ['$ended'] : [])] } } },
				{ $unwind: '$pool' }, { $replaceRoot: { newRoot: '$pool' } }, { $group: { _id: '$_id', candidate: { $first: '$$ROOT' } } },
				{ $replaceRoot: { newRoot: '$candidate' } }, { $sort: retrieval.relatedDiscovery ? { ...topical, _navigatorPolicy: -1 } : { ...(now ? { _navigatorRound: -1 } : {}), _navigatorAudience: -1, _navigatorPolicy: -1, ...topical } });
			} else pipeline.push({ $sort: topical });
			pipeline.push({ $limit: boundedLimit }, { $project: searchProjection });
			const lexical = () => !retrieval && !words.length && query.trim() ? []
				: !retrieval && !words.length && !level && !incomeCeiling && !hasDetails(applicant)
					? ScholarshipModel.find({ $and: conditions }).select(SCHEME_FIELDS).sort({ sortDeadline: 1, _id: 1 }).limit(boundedLimit).maxTimeMS(3000).lean()
					: ScholarshipModel.aggregate(pipeline).option({ maxTimeMS: 3000 });
			const usesLexical = selectDiscovery?.usesLexical !== false;
			const [rows, scan] = await Promise.all([usesLexical ? lexical() : [], semanticRanking]);
			const fallback = () => usesLexical ? rows : lexical();
			if (selectDiscovery && scan?.complete === false) semantic.reportFallback?.('discovery_partial_index');
			const rankedIds = selectDiscovery && scan != null
				? selectDiscovery(scan, rows.map(row => String(row._id)), boundedLimit)
				: scan;
			if (selectDiscovery && rankedIds?.length === 0) return [];
			if (rankedIds == null || (!rankedIds.length && mode !== 'vector')) return fallback();
			const byId = new Map(rows.map(row => [String(row._id), row]));
			const ObjectId = ScholarshipModel.base.Types.ObjectId;
			const proposed = rankedIds.slice(0, boundedLimit);
			const extra = proposed.map(item => item.id).filter(id => !byId.has(id));
			if (extra.length) {
				try {
					const matches = await ScholarshipModel.find({ $and: [...conditions, { _id: { $in: extra.map(id => new ObjectId(id)) } }] })
						.select(searchFields).maxTimeMS(500).lean();
					for (const row of matches) if (withinTargetScope(row, retrieval)) byId.set(String(row._id), row);
				} catch {
					semantic.reportFallback?.('discovery_hydration');
					return fallback();
				}
			}
			const ids = proposed.filter(({ id, hash }) => byId.has(id) && catalogueMaterial(byId.get(id)).hash === hash).map(item => item.id);
			const ranked = selectDiscovery || mode === 'vector' ? ids : reciprocalRankFusion([rows.map(row => String(row._id)), ids]);
			if (selectDiscovery && ids.length !== proposed.length) {
				semantic.reportFallback?.('discovery_changed');
				return fallback();
			}
			return ranked.map(id => byId.get(id)).filter(Boolean).slice(0, boundedLimit);
		},
		async getPublished(ids) {
			return ScholarshipModel.find({ ...PUBLIC, _id: { $in: ids.slice(0, 5) } }).select(SCHEME_FIELDS).maxTimeMS(3000).lean();
		},
		async getSnapshots(ids) {
			return SnapshotModel.find({ _id: { $in: ids.slice(0, 12) } }).select(SNAPSHOT_FIELDS).maxTimeMS(3000).lean();
		},
	};
}
