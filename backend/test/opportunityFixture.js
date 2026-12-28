/** Shared pieces for the scholarship-selection regression tests. */
import { MemorySaver } from '@langchain/langgraph';
import { loadFrozenCatalogue } from '../evaluations/discoveryComparison.js';
import { createCatalogueGraph, initialCatalogueSession } from '../src/agents/navigator/catalogueWorkflow.js';
import { createDiscoveryService } from '../src/agents/discovery/service.js';
import { stateSpellings } from '../src/engine/eligibilityLexicon.js';
import { memoryCatalogue } from './discoveryFixture.js';

/** The question exactly as it was reported. */
export const REPORTED_PROMPT = 'I am a 2nd-year B.Tech student studying in Uttar Pradesh, with an annual family income of ₹3 lakh. Find currently available government, university, and private scholarships I may be eligible for. Prioritize undergraduate engineering scholarships. For each result, show the scholarship amount, eligibility criteria, deadline, why I qualify, and the official application link.';
/** A day inside the main application season, and one after most national windows had closed. */
export const IN_SEASON = new Date('2026-11-10T06:30:00Z'), LATE = new Date('2026-12-28T06:30:00Z');

let frozen;
export const catalogue = () => frozen ??= loadFrozenCatalogue();
export function find({ goal, applicant = {}, now = IN_SEASON, saved, body = {} }) {
	const { schemes, snapshots } = catalogue();
	const service = createDiscoveryService({ catalogue: memoryCatalogue(schemes, { snapshots }), clock: () => now, ...(saved === undefined ? {} : { loadProfile: async () => { if (saved instanceof Error) throw saved; return saved; } }) });
	return service.search({ ownerId: saved === undefined ? null : 'a'.repeat(24), body: { applicant, goal, ...body } });
}

/** The catalogue as the research repository returns it: open to the applicant's state or to all India, with undated and old notices first. */
const plain = item => ({ ...item, _id: String(item._id), fieldEvidence: (item.fieldEvidence ?? []).map(ref => ({ ...ref, snapshotId: String(ref.snapshotId) })) });
export function memoryRepository() {
	const { schemes, snapshots } = catalogue();
	return {
		async searchPublished({ applicant }) { const home = new Set(applicant?.state ? stateSpellings(applicant.state) : []); return schemes.filter(item => item.state === 'All India' || home.has(item.state)).sort((a, b) => Number(Boolean(a.currentCycle)) - Number(Boolean(b.currentCycle))).map(plain).slice(0, 48); },
		async getPublished(ids) { return schemes.filter(item => ids.includes(String(item._id))).map(plain); },
		async getSnapshots(ids) { return snapshots.filter(item => ids.includes(String(item._id))).map(item => ({ ...item, _id: String(item._id), id: String(item._id) })); },
	};
}

const from = (content, quote) => { if (!content.includes(quote)) throw new Error(`Not in the question: ${quote}`); return { messageIndex: 0, quote }; };
/**
 * An interpretation that is valid but unhelpful in the ways that caused the reported failure:
 * where the student studies is filed as schooling, and the facts to show are filed as policy questions.
 */
export function awkwardIntent(prompt = REPORTED_PROMPT) {
	const say = (field, role, value, quote) => ({ field, role, operator: 'include', value, source: from(prompt, quote) });
	return { objective: 'Find scholarships', searchQuery: 'undergraduate engineering scholarships', ambiguities: [],
		constraints: [say('studyYear', 'applicant_current', 2, '2nd-year'), say('educationLevel', 'applicant_current', 'UG', 'B.Tech student'), say('stream', 'funding', 'Engineering', 'undergraduate engineering scholarships'),
			say('state', 'applicant_schooling', 'Uttar Pradesh', 'studying in Uttar Pradesh'), say('incomeCeiling', 'applicant_current', 300000, 'annual family income of ₹3 lakh'),
			say('other', 'preference', 'government, university, and private scholarships', 'government, university, and private scholarships')],
		questions: [['What is the amount?', 'show the scholarship amount'], ['What are the eligibility criteria?', 'eligibility criteria'], ['What is the deadline?', 'deadline'], ['What is the application link?', 'the official application link']].map(([text, quote]) => ({ text, source: from(prompt, quote) })) };
}

/** Runs the question-research graph to the end with a scripted model. */
export async function ask({ goal = REPORTED_PROMPT, intent = awkwardIntent(), profile = {}, now = IN_SEASON, noAI = false, repository = memoryRepository() } = {}) {
	const run = { limits: { maxModelCalls: 6, maxToolCalls: 12 }, sourceCheckAttempts: 0, privateProfile: profile, usage: { modelCalls: 0, toolCalls: 0 }, events: [] };
	const store = { async readLease() { return structuredClone(run); }, async reserveModel() { run.usage.modelCalls++; }, async reserveTool() { run.usage.toolCalls++; }, async reserveSourceCheck() { throw new Error('offline'); },
		async appendEvent(lease, type, extra) { run.events.push({ type, ...extra }); }, async recordUsage() {}, async cooldown() {} };
	const provider = { name: 'scripted', model: 'scripted', async complete({ mode, messages }) {
		const reply = value => ({ intentFormat: 'json_schema', message: { content: JSON.stringify(value) } });
		if (mode === 'research_intent') return reply(intent);
		if (mode === 'research_decision') return reply({ actionId: JSON.parse(messages.at(-1).content).actions[0].id, query: '', focus: [] });
		return reply({ assessments: [] });
	} };
	const config = { configurable: { thread_id: 'selection' } };
	const graph = createCatalogueGraph({ store, provider, repository, sourceChecker: { canAcquire: () => false }, checkpointer: new MemorySaver(), lease: {}, signal: new AbortController().signal, allowances: {}, adaptive: !noAI, noAI, now: () => now, deadline: Date.now() + 120000, timeoutMs: 1000 });
	const { Command } = await import('@langchain/langgraph');
	let value = { session: initialCatalogueSession(goal) };
	for (let step = 0; step < 40; step++) {
		await graph.invoke(value, config);
		const { session } = (await graph.getState(config)).values;
		if (session.status === 'completed') return { plan: session.plan, session, run };
		value = session.status === 'awaiting_input' ? new Command({ resume: { skip: true, resolvedFields: [] } }) : null;
	}
	throw new Error('The run did not finish.');
}
