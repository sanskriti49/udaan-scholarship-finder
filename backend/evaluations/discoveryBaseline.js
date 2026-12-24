/**
 * Runs the pre-existing adaptive research graph for a discovery profile.
 *
 * The language model is scripted with a complete, correct interpretation of the
 * applicant, so this measures the graph and retrieval, never a model mistake.
 */
import { MemorySaver } from '@langchain/langgraph';
import { createCatalogueGraph, initialCatalogueSession } from '../src/agents/navigator/catalogueWorkflow.js';
import { createMongoResearchRepository } from '../src/agents/navigator/mongoRepository.js';
import { NavigatorError } from '../src/agents/navigator/contracts.js';

export function idealIntent(goal, profile) {
	const source = { messageIndex: 0, quote: goal };
	const constraints = [];
	const add = (field, value, role = 'applicant_current') => {
		if (value !== undefined && value !== null && value !== '') constraints.push({ field, role, operator: 'include', value, source });
	};
	add('educationLevel', profile.educationLevel);
	add('gender', profile.gender);
	add('category', profile.casteCategory);
	add('stream', profile.stream);
	add('incomeCeiling', profile.familyIncome);
	add('state', profile.state, 'applicant_domicile');
	return { objective: 'Find scholarships this applicant can apply for', searchQuery: 'scholarship financial assistance', constraints, questions: [], ambiguities: [] };
}

export async function runExistingGraph({ goal, profile, now }) {
	const { isMinority, ...privateProfile } = profile;
	const run = { limits: { maxModelCalls: 6, maxToolCalls: 12 }, sourceCheckAttempts: 0, privateProfile, usage: { modelCalls: 0, toolCalls: 0 }, events: [] };
	const store = {
		async readLease() { return structuredClone(run); },
		async reserveModel() { if (run.usage.modelCalls >= run.limits.maxModelCalls) throw new NavigatorError('MODEL_LIMIT', 'limit'); run.usage.modelCalls++; },
		async reserveTool() { if (run.usage.toolCalls >= run.limits.maxToolCalls) throw new NavigatorError('TOOL_LIMIT', 'limit'); run.usage.toolCalls++; },
		async reserveSourceCheck() { throw new NavigatorError('SOURCE_CHECK_LIMIT', 'offline'); },
		async appendEvent(lease, type, extra) { run.events.push({ type, ...extra }); }, async recordUsage() {}, async cooldown() {},
	};
	const provider = { name: 'scripted', model: 'scripted', async complete({ mode, messages }) {
		if (mode === 'research_intent') return { intentFormat: 'json_schema', message: { content: JSON.stringify(idealIntent(goal, profile)) } };
		if (mode === 'research_decision') {
			const packet = JSON.parse(messages.at(-1).content);
			return { message: { content: JSON.stringify({ actionId: packet.actions?.[0]?.id ?? 'stop', query: '', focus: [] }) } };
		}
		return { message: { content: JSON.stringify({ assessments: [] }) } };
	} };
	const checkpointer = new MemorySaver(), config = { configurable: { thread_id: 'baseline' } };
	const graph = createCatalogueGraph({ store, provider, repository: createMongoResearchRepository(), sourceChecker: { canAcquire: () => false }, checkpointer,
		lease: {}, signal: new AbortController().signal, allowances: {}, adaptive: true, now: () => now });
	let session;
	for (let i = 0; i < 40; i++) {
		await graph.invoke(i ? null : { session: initialCatalogueSession(goal) }, config);
		session = (await graph.getState(config)).values.session;
		if (session.status === 'completed' || session.status === 'awaiting_input') break;
	}
	const statusOf = entry => entry.matching?.status === 'failed' || entry.qualification?.status === 'excluded' ? 'ineligible'
		: entry.matching?.status === 'passed' && entry.qualification?.status === 'supported' ? 'eligible' : 'needs_info';
	const entries = session.plan?.entries ?? [];
	return { status: session.status, clarification: session.clarification ?? null, usage: run.usage,
		results: entries.map(entry => ({ id: entry.schemeId, title: entry.title, status: statusOf(entry), evidence: entry.citations?.length ?? 0 })) };
}
