/** Runs the discovery graph for one request and turns its outcome into the API contract. */
import { randomUUID } from 'node:crypto';
import { Command, MemorySaver } from '@langchain/langgraph';
import { NavigatorMongoCheckpointer } from '../navigator/mongoCheckpointer.js';
import { DiscoveryError, continueSchema, parseInput, searchSchema } from './contracts.js';
import { readProfile } from './applicant.js';
import { createDiscoveryGraph, discoveryResponse } from './discoveryGraph.js';
import { createRecordCache } from './records.js';

const summaryOf = (state, response) => ({ educationLevel: state.understanding?.applicant.educationLevel ?? null, state: state.understanding?.applicant.state ?? null, stream: state.understanding?.applicant.stream ?? null,
	goal: state.input?.goal?.slice(0, 120) ?? null, counts: response?.counts ?? null });

/** A saved record that no longer describes today: it predates session checks, or its last date has passed since. */
const outdated = (records, now) => Boolean(records?.some(({ cycle, deadline }) => !cycle || deadline?.daysLeft != null && new Date(deadline.closesAt) < now));

export function createDiscoveryService({ catalogue, store = null, clock = () => new Date(), cache = createRecordCache(), retryDelayMs, loadProfile = null }) {
	/** The saved profile is read here as well as in the browser, so a search sent before the form was filled in still uses it. */
	async function savedDetails(ownerId) {
		if (!ownerId || !loadProfile) return {};
		try { return { saved: readProfile(await loadProfile(ownerId)), profileUnavailable: false }; }
		catch (error) { console.warn('[Discovery] The saved profile could not be read:', error?.message); return { saved: null, profileUnavailable: true }; }
	}

	const graphFor = checkpointer => createDiscoveryGraph({ catalogue, clock, cache, checkpointer, retryDelayMs });
	const configFor = (threadId, options = {}) => ({ configurable: { thread_id: threadId, checkpoint_ns: '' }, recursionLimit: 40, ...options });

	async function run(graph, threadId, input, { signal, onEvent } = {}) {
		const config = configFor(threadId, { signal });
		for await (const event of await graph.stream(input, { ...config, streamMode: 'custom', durability: 'sync' })) onEvent?.(event);
		return present(graph, threadId);
	}
	async function present(graph, threadId) {
		const snapshot = await graph.getState(configFor(threadId));
		const question = snapshot.tasks?.flatMap(task => task.interrupts ?? [])[0]?.value;
		if (question) return { state: snapshot.values, outcome: { status: 'needs_details', clarification: question, applicant: snapshot.values.understanding.applicant, interpretation: snapshot.values.understanding.interpretation } };
		// Saved results that are out of date cannot be shown as current, so the search is offered again.
		if (snapshot.next?.length || !snapshot.values?.understanding || outdated(snapshot.values.records, clock())) return { state: snapshot.values, unfinished: true };
		return { state: snapshot.values, outcome: discoveryResponse(snapshot.values, clock()) };
	}
	async function unsaved(input, options) {
		const id = randomUUID();
		const { outcome } = await run(graphFor(new MemorySaver()), id, { input }, options);
		return { id: null, goal: input.goal ?? null, ...outcome };
	}
	async function saved(lease, input, options) {
		const graph = graphFor(new NavigatorMongoCheckpointer({ store, lease, signal: options.signal }));
		try {
			const { state, outcome } = await run(graph, lease.runId, input, options);
			await store.release(lease, { status: outcome.status === 'needs_details' ? 'waiting' : 'complete', summary: summaryOf(state, outcome) });
			return { id: lease.runId, goal: state.input?.goal ?? null, ...outcome };
		} catch (error) {
			await store.release(lease, { status: 'interrupted' }).catch(() => {});
			throw error;
		}
	}

	return {
		async search({ ownerId = null, body, ...options }) {
			const input = { ...parseInput(searchSchema, body), ...await savedDetails(ownerId) };
			if (!ownerId || !store) return unsaved(input, options);
			try { return await saved(await store.create(ownerId), { input }, options); }
			// A search too large to save is still worth showing.
			catch (error) { if (error?.code !== 'CHECKPOINT_LIMIT') throw error; console.warn('[Discovery] Search exceeded the saved size and was returned unsaved.'); return unsaved(input, options); }
		},
		/** Answers a pending question, refines a finished search, or resumes one that was cut off. */
		async continue({ ownerId, id, body, ...options }) {
			const change = parseInput(continueSchema, body);
			const { lease, status } = await store.acquire(ownerId, id);
			let input;
			try {
				const graph = graphFor(new NavigatorMongoCheckpointer({ store, lease }));
				const { state, outcome, unfinished } = await present(graph, lease.runId);
				const changed = change.applicant !== undefined || change.goal !== undefined, saved = changed ? await savedDetails(ownerId) : {};
				if (outcome?.status === 'needs_details') input = new Command({ resume: change });
				else if (unfinished && state?.input && !changed && !outdated(state.records, clock())) input = null;
				else if (state?.input) input = { input: { ...state.input, ...change, ...saved } };
				else if (changed) input = { input: { applicant: {}, ...change, ...saved } };
				else throw new DiscoveryError('SEARCH_NOT_FOUND', 'This search stopped before anything was saved. Start it again.');
			} catch (error) { await store.release(lease, { status }).catch(() => {}); throw error; }
			return saved(lease, input, options);
		},
		async get({ ownerId, id }) {
			const found = await store.status(ownerId, id);
			const { state, outcome } = await present(graphFor(new NavigatorMongoCheckpointer({ store, lease: { runId: found._id, ownerId } })), found._id);
			return { id: found._id, goal: state?.input?.goal ?? null, updatedAt: found.updatedAt, ...(outcome ?? { status: found.lease && found.lease.until > clock() ? 'running' : outdated(state?.records, clock()) ? 'outdated' : 'interrupted' }) };
		},
		list: ({ ownerId }) => store.list(ownerId),
		remove: ({ ownerId, id }) => store.remove(ownerId, id),
	};
}
