/** Guards accuracy on the frozen catalogue. The labels were written by hand from the official text. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { DISCOVERY_PROFILES } from '../../evaluations/discoveryLabels.js';
import { loadFrozenCatalogue, score } from '../../evaluations/discoveryComparison.js';
import { createDiscoveryService } from '../../src/agents/discovery/service.js';
import { NOW, memoryCatalogue } from '../discoveryFixture.js';

test('nine labelled applicants get no wrong verdicts and nearly every fitting scheme', async () => {
	const { schemes, snapshots } = loadFrozenCatalogue(), indexById = new Map(schemes.map((scheme, index) => [String(scheme._id), index]));
	const service = createDiscoveryService({ catalogue: memoryCatalogue(schemes, { snapshots }), clock: () => NOW });
	const totals = { wronglyEligible: 0, wronglyIneligible: 0, fittingFound: 0, fittingInCatalogue: 0 };
	for (const { goal, profile } of DISCOVERY_PROFILES) {
		const search = await service.search({ body: { applicant: profile, goal } });
		const results = search.results.map(item => ({ id: item.id, ids: [item.id, ...item.alternates.map(other => other.id)], status: item.eligibility.status, evidence: item.evidence.length }));
		const measured = score(results, profile, indexById);
		for (const key of Object.keys(totals)) totals[key] += measured[key];
	}
	assert.deepEqual([totals.wronglyEligible, totals.wronglyIneligible], [0, 0]);
	assert.ok(totals.fittingFound / totals.fittingInCatalogue >= 0.95, JSON.stringify(totals));
});
