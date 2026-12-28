/**
 * Scholarship discovery as a LangGraph workflow.
 *
 *   understand ─▶ clarify? ─▶ plan ─▶ retrieve ×N (parallel) ─▶ normalize ─▶ evaluate ─▶ widen? ─▶ rank ─▶ respond
 *
 * Every stage is deterministic and needs no language model, so a missing key, a spent quota
 * or a provider outage cannot stop discovery. Channels are separate so that parallel searches
 * can write at the same time and so a resumed or refined search keeps what already succeeded.
 */
import { Annotation, Command, END, START, Send, StateGraph, interrupt } from '@langchain/langgraph';
import { assessEligibility } from '../../engine/eligibilityAssessment.js';
import { clarificationFor, understandApplicant } from './applicant.js';
import { DiscoveryError, LIMITS } from './contracts.js';
import { presentResponse } from './presentation.js';
import { rankResults, scoreResult, selectResult } from './ranking.js';
import { buildRecord, createRecordCache, mergeDuplicates } from './records.js';
import { planSearch, widenSearch } from './searchPlan.js';

const last = fallback => Annotation({ reducer: (_, next) => next, default: () => fallback });
const DiscoveryState = Annotation.Root({
	input: last(null), understanding: last(null), clarified: last(false), scope: last(null), plan: last([]), widened: last(false),
	/** Keyed by query signature, so a search that already ran is never repeated. */
	lanes: Annotation({ reducer: (current, next) => ({ ...current, ...next }), default: () => ({}) }),
	records: last([]), assessments: last({}), ranking: last([]), evaluated: last(0),
	warnings: Annotation({ reducer: (current, next) => next === null ? [] : [...current, ...next.filter(item => !current.some(other => other.code === item.code))], default: () => [] }),
});

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const yieldToServer = () => new Promise(resolve => setImmediate(resolve));
const emit = (config, event) => config?.writer?.(event);
const withTimeout = (promise, ms) => { let timer; return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer)); };

/** Bounded retry for reads. The last failure is returned, not thrown, so one source cannot end the search. */
async function attempt(task, { attempts = LIMITS.laneAttempts, delay = LIMITS.retryDelayMs, timeout = LIMITS.laneTimeoutMs + 500, signal } = {}) {
	for (let tries = 1; ; tries++) {
		signal?.throwIfAborted();
		try { return { value: await withTimeout(task(), timeout), tries }; }
		catch (error) { if (tries >= attempts) return { error, tries }; await pause(delay * tries); }
	}
}

/** Takes from each lane in turn so that a broad lane cannot crowd out a targeted one. */
export function poolIds(lanes, limit = LIMITS.pool) {
	const queues = lanes.filter(lane => lane.status === 'found').map(lane => lane.ids), ids = new Set();
	for (let depth = 0; ids.size < limit && queues.some(queue => depth < queue.length); depth++) for (const queue of queues) if (depth < queue.length && ids.size < limit) ids.add(queue[depth]);
	return [...ids];
}

export function createDiscoveryGraph({ catalogue, clock = () => new Date(), cache = createRecordCache(), checkpointer, retryDelayMs = LIMITS.retryDelayMs } = {}) {
	const retry = config => ({ delay: retryDelayMs, signal: config?.signal });
	const activeLanes = state => state.plan.map(lane => state.lanes[lane.signature]).filter(Boolean);

	async function understand(state, config) {
		emit(config, { stage: 'understand', status: 'started' });
		const understanding = understandApplicant(state.input);
		emit(config, { stage: 'understand', status: 'done', read: understanding.interpretation.readFromText.length });
		return { understanding, warnings: null, widened: false, ranking: [] };
	}
	function afterUnderstanding(state) {
		return !state.clarified && !state.input.skipClarification && clarificationFor(state.understanding) ? 'clarify' : 'plan_search';
	}
	/** Pauses once. The answer may add details or say to search anyway; either way the run continues. */
	function clarify(state) {
		const answer = interrupt(clarificationFor(state.understanding)) ?? {};
		return new Command({ goto: 'understand', update: { clarified: true, input: { ...state.input, ...(answer.goal !== undefined ? { goal: answer.goal } : {}), applicant: { ...state.input.applicant, ...answer.applicant } } } });
	}

	async function planNode(state, config) {
		emit(config, { stage: 'search', status: 'started' });
		const { applicant } = state.understanding;
		const { value, error } = await attempt(() => catalogue.scope(applicant.state), retry(config));
		if (error) throw new DiscoveryError('SEARCH_UNAVAILABLE', 'The scholarship catalogue could not be reached. Try again in a moment.');
		const plan = planSearch(state.understanding).lanes;
		return { scope: { ...value, hasState: Boolean(applicant.state) }, plan };
	}
	function dispatch(state) {
		const now = clock().getTime();
		const pending = state.plan.filter(lane => { const known = state.lanes[lane.signature]; return !known || known.status === 'failed' && !state.widened || known.status === 'found' && now - known.at > LIMITS.laneReuseMs; });
		return pending.length ? pending.map(lane => new Send('retrieve', { lane, scope: state.scope })) : 'normalize';
	}
	async function retrieve({ lane, scope }, config) {
		const { value, error, tries } = await attempt(() => catalogue.search(lane, scope), retry(config));
		const result = error ? { id: lane.id, label: lane.label, status: 'failed', attempts: tries, at: clock().getTime() }
			: { id: lane.id, label: lane.label, status: 'found', ids: value.ids, count: value.ids.length, truncated: value.truncated, attempts: tries, at: clock().getTime() };
		emit(config, { stage: 'search', status: 'progress', lane: lane.id, label: lane.label, found: result.count ?? 0, failed: Boolean(error) });
		return { lanes: { [lane.signature]: result } };
	}

	async function normalize(state, config) {
		const lanes = activeLanes(state);
		if (lanes.length && lanes.every(lane => lane.status === 'failed')) throw new DiscoveryError('SEARCH_UNAVAILABLE', 'The scholarship catalogue could not be reached. Try again in a moment.');
		const ids = poolIds(lanes), now = clock(), warnings = [], records = [];
		if (lanes.some(lane => lane.status === 'failed')) warnings.push({ code: 'SEARCH_INCOMPLETE', message: `Some searches did not finish: ${lanes.filter(lane => lane.status === 'failed').map(lane => lane.label.toLowerCase()).join(', ')}. Results may be missing schemes.` });
		emit(config, { stage: 'read', status: 'started', total: ids.length });
		let unread = 0;
		for (let start = 0; start < ids.length; start += LIMITS.loadBatch) {
			config?.signal?.throwIfAborted();
			const batch = ids.slice(start, start + LIMITS.loadBatch), loaded = await attempt(() => catalogue.load(batch), retry(config));
			if (loaded.error) { unread += batch.length; continue; }
			const urls = [...new Set(loaded.value.map(scheme => scheme.officialLinks?.guidelinesUrl).filter(Boolean))];
			const versions = await attempt(() => catalogue.snapshotVersions(urls), retry(config));
			if (versions.error) warnings.push({ code: 'GUIDELINES_UNREAD', message: 'Some saved guideline documents could not be read, so more conditions than usual need checking.' });
			const versionOf = scheme => versions.value?.get(scheme.officialLinks?.guidelinesUrl);
			const pending = loaded.value.map(scheme => ({ scheme, version: versionOf(scheme) })).map(item => ({ ...item, key: cache.key(item.scheme, item.version, now) })).map(item => ({ ...item, cached: cache.get(item.key) }));
			const needed = [...new Set(pending.filter(item => !item.cached && item.version).map(item => item.version.id))];
			const texts = needed.length ? await attempt(() => catalogue.snapshots(needed), retry(config)) : { value: [] };
			if (texts.error) warnings.push({ code: 'GUIDELINES_UNREAD', message: 'Some saved guideline documents could not be read, so more conditions than usual need checking.' });
			const text = new Map((texts.value ?? []).map(item => [String(item._id), item]));
			for (const { scheme, version, key, cached } of pending) {
				try {
					const record = cached ?? buildRecord(scheme, version ? text.get(version.id) ?? null : null, now);
					if (!cached && !versions.error && !texts.error) cache.set(key, record);
					records.push(record);
				} catch { unread++; }
			}
			emit(config, { stage: 'read', status: 'progress', done: Math.min(start + LIMITS.loadBatch, ids.length), total: ids.length });
			await yieldToServer();
		}
		if (unread && !records.length) throw new DiscoveryError('SEARCH_UNAVAILABLE', 'The scholarship catalogue could not be reached. Try again in a moment.');
		if (unread) warnings.push({ code: 'RECORDS_UNREAD', message: `${unread} ${unread === 1 ? 'listing' : 'listings'} could not be read and ${unread === 1 ? 'is' : 'are'} not shown.` });
		return { records: mergeDuplicates(records), warnings };
	}

	function evaluate(state, config) {
		emit(config, { stage: 'check', status: 'started', total: state.records.length });
		const { applicant } = state.understanding;
		const assessments = Object.fromEntries(state.records.map(record => [record.id, assessEligibility(applicant, { ...record.criteria, tree: record.reviewed?.ruleTree ?? null }, record.reviewed ?? null)]));
		return { assessments, evaluated: state.records.length };
	}
	function afterEvaluation(state) {
		const suitable = state.records.filter(record => selectResult(record, state.assessments[record.id], state.understanding.needs).recommended).length;
		if (state.widened || suitable >= LIMITS.fewResults) return 'rank';
		return widenSearch(state.understanding).some(lane => !state.lanes[lane.signature]) ? 'widen' : 'rank';
	}
	/** Runs at most once per search and only adds queries that have not run. */
	function widen(state, config) {
		emit(config, { stage: 'search', status: 'widening' });
		return { widened: true, plan: [...state.plan, ...widenSearch(state.understanding).filter(lane => !state.lanes[lane.signature])] };
	}

	function rank(state, config) {
		emit(config, { stage: 'rank', status: 'started' });
		const { needs } = state.understanding;
		const ranked = rankResults(state.records.map(record => ({ record, ...scoreResult(record, state.assessments[record.id], needs) })));
		return { ranking: ranked.map(({ record, ...placing }) => ({ id: record.id, ...placing })) };
	}

	return new StateGraph(DiscoveryState)
		.addNode('understand', understand).addNode('clarify', clarify, { ends: ['understand'] }).addNode('plan_search', planNode).addNode('retrieve', retrieve)
		.addNode('normalize', normalize).addNode('evaluate', evaluate).addNode('widen', widen).addNode('rank', rank)
		.addEdge(START, 'understand').addConditionalEdges('understand', afterUnderstanding, ['clarify', 'plan_search'])
		.addConditionalEdges('plan_search', dispatch, ['retrieve', 'normalize']).addEdge('retrieve', 'normalize').addEdge('normalize', 'evaluate')
		.addConditionalEdges('evaluate', afterEvaluation, ['widen', 'rank']).addConditionalEdges('widen', dispatch, ['retrieve', 'normalize']).addEdge('rank', END)
		.compile({ checkpointer });
}

/** Assembles the public response from a finished state. Kept outside the graph so checkpoints stay small. */
export function discoveryResponse(state, now = new Date()) {
	const records = new Map(state.records.map(record => [record.id, record]));
	const entries = state.ranking.map(item => ({ ...item, record: records.get(item.id), assessment: state.assessments[item.id] }));
	const lanes = Object.fromEntries(state.plan.map(lane => [lane.signature, state.lanes[lane.signature]]).filter(([, value]) => value));
	return presentResponse({ applicant: state.understanding.applicant, interpretation: state.understanding.interpretation, scope: state.scope, lanes, entries, warnings: state.warnings, now, evaluated: state.evaluated });
}
