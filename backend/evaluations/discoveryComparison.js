/**
 * Compares the existing research graph with the discovery graph on the same
 * profiles, catalogue and clock, scored against hand-written labels.
 *
 *   MONGO_URI=mongodb://127.0.0.1:27017 node evaluations/discoveryComparison.js [--baseline-only] [--json=path]
 *
 * The harness creates and drops its own database. It never opens the application database.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { EJSON } from 'bson';
import { DISCOVERY_LABELS, DISCOVERY_PROFILES, labelVerdict } from './discoveryLabels.js';
import { runExistingGraph } from './discoveryBaseline.js';

const NOW = new Date('2026-11-10T06:30:00.000Z');
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, value] = arg.replace(/^--/, '').split('='); return [key, value ?? true]; }));

export function loadFrozenCatalogue() {
	return EJSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('./retrieval-catalogue-2026-12-11.json.gz', import.meta.url))).toString());
}

export function score(results, profile, indexById) {
	const verdicts = Object.values(DISCOVERY_LABELS).map(label => labelVerdict(label, profile));
	const fitting = verdicts.filter(verdict => verdict !== 'contradicted').length;
	const judged = results.flatMap(result => (result.ids ?? [result.id]).slice(0, 1).map(id => ({ ...result, verdict: verdicts[indexById.get(String(id))] })));
	const surfaced = judged.filter(item => item.status !== 'ineligible');
	const found = new Set(results.filter(result => result.status !== 'ineligible').flatMap(result => result.ids ?? [result.id]).map(id => indexById.get(String(id))).filter(index => verdicts[index] !== 'contradicted'));
	return {
		surfaced: surfaced.length,
		contradictedShown: surfaced.filter(item => item.verdict === 'contradicted').length,
		wronglyEligible: judged.filter(item => item.status === 'eligible' && item.verdict !== 'compatible').length,
		wronglyIneligible: judged.filter(item => item.status === 'ineligible' && item.verdict !== 'contradicted').length,
		eligible: judged.filter(item => item.status === 'eligible').length,
		top10Fitting: surfaced.slice(0, 10).filter(item => item.verdict !== 'contradicted').length,
		top10: Math.min(10, surfaced.length),
		fittingFound: found.size, fittingInCatalogue: fitting,
		withEvidence: surfaced.filter(item => item.evidence > 0).length,
	};
}

async function main() {
	const uri = process.env.MONGO_URI;
	if (!uri) throw new Error('Set MONGO_URI to a MongoDB server. The harness uses its own temporary database.');
	const dbName = `udaan_discovery_eval_${randomUUID().slice(0, 8)}`;
	await mongoose.connect(uri, { dbName });
	const report = { catalogue: 'retrieval-catalogue-2026-12-11', evaluatedAt: NOW.toISOString(), profiles: [] };
	try {
		const { schemes, snapshots } = loadFrozenCatalogue();
		await mongoose.connection.db.collection('scholarships').insertMany(schemes);
		await mongoose.connection.db.collection('sourcesnapshots').insertMany(snapshots);
		const indexById = new Map(schemes.map((scheme, index) => [String(scheme._id), index]));
		const discovery = args['baseline-only'] ? null : await import('./discoveryRunner.js');
		for (const { id, goal, profile } of DISCOVERY_PROFILES) {
			const row = { id };
			for (const [name, run] of [['before', runExistingGraph], ...(discovery ? [['after', discovery.runDiscoveryGraph]] : [])]) {
				const started = performance.now();
				const outcome = await run({ goal, profile, now: NOW });
				row[name] = { ...score(outcome.results, profile, indexById), status: outcome.status, modelCalls: outcome.usage?.modelCalls ?? 0, elapsedMs: Math.round(performance.now() - started),
					top: outcome.results.filter(item => item.status !== 'ineligible').slice(0, 5).map(item => ({ title: item.title, status: item.status })) };
				if (args.verbose) {
					const verdict = item => labelVerdict(DISCOVERY_LABELS[indexById.get(String(item.id))], profile);
					for (const item of outcome.results) if ((item.status === 'eligible' && verdict(item) !== 'compatible') || (item.status === 'ineligible') !== (verdict(item) === 'contradicted')) console.log(`  [${name}] ${id} #${indexById.get(String(item.id))} ${item.status} but label ${verdict(item)}: ${item.title.slice(0, 90)}`);
				}
			}
			report.profiles.push(row);
		}
		report.totals = Object.fromEntries(['before', 'after'].filter(name => report.profiles[0][name]).map(name => [name,
			Object.fromEntries(Object.keys(report.profiles[0][name]).filter(key => Number.isFinite(report.profiles[0][name][key])).map(key => [key, report.profiles.reduce((sum, row) => sum + row[name][key], 0)]))]));
		console.table(report.profiles.flatMap(row => ['before', 'after'].filter(name => row[name]).map(name => { const { top, status, ...numbers } = row[name]; return { profile: row.id, run: name, ...numbers }; })));
		console.log(JSON.stringify(report.totals, null, 2));
		if (typeof args.json === 'string') fs.writeFileSync(args.json, `${JSON.stringify(report, null, 2)}\n`);
	} finally {
		await mongoose.connection.db.dropDatabase();
		await mongoose.disconnect();
	}
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
