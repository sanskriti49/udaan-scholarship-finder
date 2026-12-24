/** Runs the discovery graph for the comparison harness exactly as the API does for a signed-out applicant. */
import { createDiscoveryCatalogue } from '../src/agents/discovery/catalogue.js';
import { createDiscoveryGraph, discoveryResponse } from '../src/agents/discovery/discoveryGraph.js';

export async function runDiscoveryResponse({ profile, goal, now }) {
	const graph = createDiscoveryGraph({ catalogue: createDiscoveryCatalogue(), clock: () => now });
	return discoveryResponse(await graph.invoke({ input: { applicant: profile, goal, skipClarification: true } }), now);
}

export async function runDiscoveryGraph(input) {
	const response = await runDiscoveryResponse(input);
	return { status: response.status, usage: { modelCalls: 0 }, results: response.results.map(card => ({ ids: [card.id, ...card.alternates.map(item => item.id)], id: card.id, title: card.title,
		status: card.eligibility.status, evidence: card.eligibility.checks.filter(item => item.evidence !== null).length + (card.source.applyUrl ? 0 : -99) })) };
}
