import test from 'node:test';
import assert from 'node:assert/strict';
import { Command, MemorySaver } from '@langchain/langgraph';
import { createDiscoveryGraph, discoveryResponse, poolIds } from '../../src/agents/discovery/discoveryGraph.js';
import { createDiscoveryService } from '../../src/agents/discovery/service.js';
import { planSearch } from '../../src/agents/discovery/searchPlan.js';
import { createRecordCache } from '../../src/agents/discovery/records.js';
import { NOW, cycle, memoryCatalogue, scheme } from '../discoveryFixture.js';

const applicant = { educationLevel: 'UG', state: 'Karnataka', casteCategory: 'OBC', familyIncome: 200000, gender: 'Female', stream: 'Engineering' };
const undergraduate = 'Must be pursuing an undergraduate degree course.';
const income = 'Family income should not exceed Rs. 2,00,000 per annum.';
const search = (schemes, body, options) => {
	const catalogue = memoryCatalogue(schemes, options);
	return createDiscoveryService({ catalogue, clock: () => NOW, retryDelayMs: 1 }).search({ body }).then(result => ({ result, catalogue }));
};
const enough = () => Array.from({ length: 6 }, (_, index) => scheme({ title: `National Award ${index}`, eligibility: [undergraduate] }));
const statuses = result => Object.fromEntries(result.results.map(card => [card.title, card.eligibility.status]));

test('each applicant gets several distinct searches built from their own details', () => {
	const ids = profile => planSearch({ applicant: profile, needs: { terms: [] } }).lanes.map(lane => lane.id);
	assert.deepEqual(ids(applicant), ['home_state', 'national_government', 'institutions', 'private_and_trusts', 'level', 'category', 'course', 'support']);
	assert.deepEqual(ids({ educationLevel: 'PhD' }), ['national_government', 'all_government', 'institutions', 'private_and_trusts', 'level']);
	const lanes = planSearch({ applicant, needs: { terms: ['hostel'] } }).lanes;
	assert.equal(new Set(lanes.map(lane => lane.signature)).size, lanes.length);
});

test('verdicts, scope and evidence for a detailed profile', async () => {
	const { result } = await search([
		scheme({ title: 'Karnataka Degree Aid', state: 'Karnataka', eligibility: [undergraduate, income], currentCycle: cycle(-5, 30) }),
		scheme({ title: 'Karnataka SC Aid', state: 'Karnataka', eligibility: [undergraduate, 'The student should belong to SC category.'] }),
		scheme({ title: 'Bihar Degree Aid', state: 'Bihar', eligibility: [undergraduate] }),
		scheme({ title: 'Company Grant', sourceType: 'Corporate CSR', eligibility: [undergraduate, 'Family income must be less than Rs. 2,00,000.'] }),
		scheme({ title: 'Open Award' }),
	], { applicant });
	assert.deepEqual(statuses(result), { 'Karnataka Degree Aid': 'eligible', 'Open Award': 'needs_info', 'Karnataka SC Aid': 'ineligible', 'Company Grant': 'ineligible' });
	assert.equal(result.results[0].title, 'Karnataka Degree Aid');
	assert.equal(result.coverage.otherStates, 1, 'schemes for other states are counted, not shown');
	assert.equal(result.status, 'complete');
	const [first] = result.results;
	for (const check of first.eligibility.checks.filter(item => item.field !== 'state')) assert.match(first.evidence[check.evidence].url, /^https:\/\/provider\.gov\.in/);
	assert.deepEqual(first.match.reasons.map(item => item.field), ['state', 'educationLevel', 'familyIncome']);
});

test('open awards rank above closed ones even when the closed one is a confirmed match', async () => {
	const { result } = await search([
		scheme({ title: 'Expired Match', eligibility: [undergraduate, income], currentCycle: cycle(-60, -2) }),
		scheme({ title: 'Open Unconfirmed', eligibility: [undergraduate, 'The applicant must play chess at the national level.'], currentCycle: cycle(-5, 30) }),
		scheme({ title: 'Open Match', eligibility: [undergraduate, income], currentCycle: cycle(-5, 30) }), ...enough()], { applicant });
	const titles = result.results.map(card => card.title);
	assert.deepEqual([titles[0], titles[1]].sort(), ['Open Match', titles[1]].sort());
	assert.ok(titles.indexOf('Open Unconfirmed') < titles.indexOf('Expired Match'));
	assert.equal(result.results.find(card => card.title === 'Expired Match').deadline.status, 'closed');
});

test('one failing search is retried, reported and does not stop the others', async () => {
	const { result, catalogue } = await search([scheme({ title: 'State Aid', state: 'Karnataka', eligibility: [undergraduate] }), ...enough()], { applicant }, { fail: (operation, lane) => operation === 'search' && lane === 'institutions' });
	assert.equal(result.status, 'partial');
	assert.deepEqual(result.warnings.map(item => item.code), ['SEARCH_INCOMPLETE']);
	assert.match(result.warnings[0].message, /universities and institutions/);
	assert.equal(catalogue.calls.filter(call => call.detail === 'institutions').length, 2);
	assert.ok(result.results.length >= 7);
});

test('a temporary failure recovers within the retry limit without a warning', async () => {
	const { result } = await search(enough(), { applicant }, { fail: (operation, lane, calls) => operation === 'search' && calls.filter(call => call.detail === lane).length === 1 });
	assert.equal(result.status, 'complete');
	assert.equal(result.results.length, 6);
});

test('losing the guideline store keeps results and says conditions are less certain', async () => {
	const url = 'https://provider.gov.in/g.pdf';
	const { result } = await search([...enough(), scheme({ title: 'Guideline Award', officialLinks: { guidelinesUrl: url } })], { applicant }, { snapshots: [{ _id: 'b'.repeat(24), url, textHash: 'x', text: `Eligibility:\n1. ${undergraduate}\n` }], fail: operation => operation === 'snapshots' });
	assert.equal(result.status, 'partial');
	assert.equal(result.warnings[0].code, 'GUIDELINES_UNREAD');
	assert.equal(statuses(result)['Guideline Award'], 'needs_info');
});

test('a record that cannot be read is skipped and counted', async () => {
	const broken = scheme({ title: 'Broken' });
	Object.defineProperty(broken, 'currentCycle', { enumerable: true, value: { closesAt: { toString() { throw new Error('bad date'); }, valueOf() { throw new Error('bad date'); } } } });
	const catalogue = memoryCatalogue([broken, ...enough()]);
	catalogue.load = async ids => [broken, ...enough()].filter((_, index) => index < ids.length);
	const result = await createDiscoveryService({ catalogue, clock: () => NOW }).search({ body: { applicant } });
	assert.ok(result.results.length >= 5);
	assert.equal(result.warnings[0]?.code, 'RECORDS_UNREAD');
});

test('a full catalogue outage is an error, never an empty result', async () => {
	await assert.rejects(search(enough(), { applicant }, { fail: () => true }), { code: 'SEARCH_UNAVAILABLE' });
	await assert.rejects(search(enough(), { applicant }, { fail: operation => operation === 'search' }), { code: 'SEARCH_UNAVAILABLE' });
	await assert.rejects(search(enough(), { applicant }, { fail: operation => operation === 'load' }), { code: 'SEARCH_UNAVAILABLE' });
});

test('few results trigger one broader search that repeats nothing', async () => {
	const { result, catalogue } = await search([scheme({ title: 'Karnataka outreach award', state: 'Southern zone', eligibility: [undergraduate] })], { applicant });
	const lanes = catalogue.calls.filter(call => call.operation === 'search').map(call => call.detail);
	assert.equal(new Set(lanes).size, lanes.length);
	assert.ok(lanes.includes('state_named') && lanes.includes('broader'));
	assert.equal(result.results.length, 1);
	assert.notEqual(result.results[0].eligibility.status, 'eligible', 'an unrecognised region is not assumed to cover the applicant');
	const plenty = await search(enough(), { applicant });
	assert.ok(!plenty.catalogue.calls.some(call => call.detail === 'broader'));
});

test('no matching scheme is a complete, empty answer with what was searched', async () => {
	const { result } = await search([scheme({ title: 'Bihar Aid', state: 'Bihar' })], { applicant: { state: 'Goa', educationLevel: 'PhD' } });
	assert.equal(result.status, 'complete');
	assert.equal(result.counts.eligible + result.counts.needsInfo, 0);
	assert.ok(result.coverage.searches.length >= 5);
});

test('duplicate listings appear once with the other source attached', async () => {
	const organization = 'All India Council for Technical Education';
	const { result } = await search([...enough(), scheme({ title: 'Horizon Scholarship Scheme (Technical Degree)', organization, eligibility: [undergraduate] }), scheme({ title: 'HORIZON SCHOLARSHIP', organization })], { applicant });
	const found = result.results.filter(card => /horizon/i.test(card.title));
	assert.equal(found.length, 1);
	assert.equal(found[0].alternates.length, 1);
});

test('an incomplete profile returns useful results and names the details that would settle most of them', async () => {
	const { result } = await search([...Array.from({ length: 6 }, () => scheme({ eligibility: [undergraduate, income] })), scheme({ eligibility: [undergraduate, 'The student should belong to SC category.'] })], { applicant: { educationLevel: 'UG', state: 'Kerala' } });
	assert.equal(result.counts.ineligible, 0);
	assert.deepEqual(result.improve.fields.map(item => [item.field, item.count]), [['familyIncome', 6], ['casteCategory', 1]]);
});

test('clarification pauses the graph once, resumes from the checkpoint and can be skipped', async () => {
	const catalogue = memoryCatalogue(enough()), checkpointer = new MemorySaver(), config = { configurable: { thread_id: 'clarify' } };
	const graph = createDiscoveryGraph({ catalogue, checkpointer, clock: () => NOW });
	await graph.invoke({ input: { applicant: { gender: 'Female' } } }, config);
	const paused = await graph.getState(config);
	assert.deepEqual(paused.next, ['clarify']);
	assert.deepEqual(paused.tasks[0].interrupts[0].value.fields, ['educationLevel', 'state']);
	assert.equal(catalogue.calls.length, 0, 'nothing is searched before the answer');
	await graph.invoke(new Command({ resume: { applicant: { educationLevel: 'UG' } } }), config);
	const done = await graph.getState(config);
	assert.deepEqual(done.next, []);
	assert.equal(done.values.understanding.applicant.educationLevel, 'UG');
	assert.equal(done.values.understanding.applicant.gender, 'Female');
	const skipped = await search(enough(), { applicant: {}, skipClarification: true });
	assert.equal(skipped.result.counts.needsInfo + skipped.result.counts.eligible, 6);
	assert.equal((await search(enough(), { applicant: {} })).result.status, 'needs_details');
});

test('a run stopped part way resumes from its checkpoint without repeating finished searches', async () => {
	let broken = true;
	const catalogue = memoryCatalogue(enough(), { fail: operation => broken && operation === 'load' });
	const checkpointer = new MemorySaver(), config = { configurable: { thread_id: 'resume' } };
	const graph = createDiscoveryGraph({ catalogue, checkpointer, clock: () => NOW, retryDelayMs: 1 });
	await assert.rejects(graph.invoke({ input: { applicant } }, config), { code: 'SEARCH_UNAVAILABLE' });
	assert.deepEqual((await graph.getState(config)).next, ['normalize']);
	const before = catalogue.calls.filter(call => call.operation === 'search').length;
	broken = false;
	await graph.invoke(null, config);
	const { values } = await graph.getState(config);
	assert.equal(discoveryResponse(values, NOW).results.length, 6);
	assert.equal(catalogue.calls.filter(call => call.operation === 'search').length, before);
});

test('refining a finished search runs only the searches that changed', async () => {
	const catalogue = memoryCatalogue(enough()), config = { configurable: { thread_id: 'refine' } };
	const graph = createDiscoveryGraph({ catalogue, checkpointer: new MemorySaver(), clock: () => NOW });
	await graph.invoke({ input: { applicant: { educationLevel: 'UG', state: 'Karnataka' } } }, config);
	const count = catalogue.calls.filter(call => call.operation === 'search').length;
	await graph.invoke({ input: { applicant: { educationLevel: 'UG', state: 'Karnataka', casteCategory: 'SC', familyIncome: 100000 } } }, config);
	assert.deepEqual(catalogue.calls.filter(call => call.operation === 'search').slice(count).map(call => call.detail), ['category']);
	assert.equal((await graph.getState(config)).values.understanding.applicant.casteCategory, 'SC');
});

test('changing state never reuses the previous state’s search', async () => {
	const catalogue = memoryCatalogue([...enough(), scheme({ title: 'Kerala Aid', state: 'Kerala', eligibility: [undergraduate] }), scheme({ title: 'Goa Aid', state: 'Goa', eligibility: [undergraduate] })]), config = { configurable: { thread_id: 'move' } };
	const graph = createDiscoveryGraph({ catalogue, checkpointer: new MemorySaver(), clock: () => NOW });
	const titles = async state => { await graph.invoke({ input: { applicant: { educationLevel: 'UG', state } } }, config); return discoveryResponse((await graph.getState(config)).values, NOW).results.map(card => card.title); };
	assert.ok((await titles('Kerala')).includes('Kerala Aid'));
	const moved = await titles('Goa');
	assert.ok(moved.includes('Goa Aid') && !moved.includes('Kerala Aid'));
});

test('cancelling stops the run', async () => {
	const catalogue = memoryCatalogue(enough()), controller = new AbortController();
	const search = catalogue.search; catalogue.search = async (...args) => { controller.abort(); return search(...args); };
	await assert.rejects(createDiscoveryService({ catalogue, clock: () => NOW }).search({ body: { applicant }, signal: controller.signal }));
	assert.ok(!catalogue.calls.some(call => call.operation === 'load'));
});

test('unchanged schemes are read once and changed schemes are read again', async () => {
	const url = 'https://provider.gov.in/g.pdf', cache = createRecordCache();
	const document = scheme({ officialLinks: { guidelinesUrl: url } }), snapshot = { _id: 'c'.repeat(24), url, textHash: 'one', text: `Eligibility:\n1. ${undergraduate}\n2. ${income}\n` };
	const run = async () => { const catalogue = memoryCatalogue([document], { snapshots: [snapshot] }); await createDiscoveryService({ catalogue, cache, clock: () => NOW }).search({ body: { applicant } }); return catalogue.calls.filter(call => call.operation === 'snapshots').length; };
	assert.equal(await run(), 1);
	assert.equal(await run(), 0);
	snapshot.textHash = 'two';
	assert.equal(await run(), 1);
});

test('a broad search cannot crowd out a targeted one', () => {
	const lane = (ids) => ({ status: 'found', ids });
	const pool = poolIds([lane(Array.from({ length: 100 }, (_, i) => `a${i}`)), lane(['b1', 'b2']), { status: 'failed' }], 10);
	assert.equal(pool.length, 10);
	assert.ok(pool.includes('b1') && pool.includes('b2'));
});

test('progress is reported in order', async () => {
	const events = [];
	await createDiscoveryService({ catalogue: memoryCatalogue(enough()), clock: () => NOW }).search({ body: { applicant }, onEvent: event => events.push(event) });
	assert.deepEqual([...new Set(events.map(event => event.stage))], ['understand', 'search', 'read', 'check', 'rank']);
	assert.equal(events.filter(event => event.lane).length, 8);
});

test('without a home state, state schemes are kept as needing it instead of disappearing', async () => {
	const service = createDiscoveryService({ catalogue: memoryCatalogue([scheme({ title: 'State Merit Grant', state: 'Uttar Pradesh', eligibility: ['Must be pursuing an undergraduate degree course.'] })]), clock: () => NOW });
	const search = await service.search({ body: { applicant: { educationLevel: 'UG' } } });
	assert.equal(search.results[0]?.eligibility.status, 'needs_info');
	assert.deepEqual(search.improve.fields.map(item => item.field), ['state']);
});
