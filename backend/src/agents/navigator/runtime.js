import { readNavigatorConfig } from "./config.js";
import { createMongoRunStore } from "./mongoRunStore.js";
import { createMongoResearchRepository } from "./mongoRepository.js";
import { createResearchProvider } from "./provider.js";
import { createDurableNavigator } from "./durableNavigator.js";
import UserProfile from "../../models/UserProfile.js";
import { createOfficialSourceChecker } from "./officialSource.js";
import { researchExecutionBudgets } from './executionBudgets.js';

export async function initializeNavigator({ connection, env = process.env, fetchImpl, queueConnection }) {
	const config = readNavigatorConfig(env);
	if (!config.enabled) return null;
	const budgets = researchExecutionBudgets(config);
	const store = createMongoRunStore({ db: connection.db, leaseMs: budgets.leaseMs });
	await store.initialize();
	await store.recoverStaleRuns?.();
	let semantic;
	let repository;
	if (env.NAVIGATOR_HYBRID_RETRIEVAL === 'true') {
		const [{ startSemanticRetrieval }, { calibratedDiscovery, NAVIGATOR_DISCOVERY_POLICY }] = await Promise.all([
			import('./semanticRuntime.js'), import('./discoveryPolicy.js'),
		]);
		semantic = startSemanticRetrieval(connection.db);
		repository = createMongoResearchRepository({
			semantic: semantic.index, selectDiscovery: calibratedDiscovery(NAVIGATOR_DISCOVERY_POLICY),
		});
	} else repository = createMongoResearchRepository();
	const service = createDurableNavigator({ store, repository, provider: createResearchProvider({ ...config, fetchImpl }), sourceChecker: createOfficialSourceChecker(), config, maxAdvanceMs: budgets.maxAdvanceMs, env,
		loadProfile: ownerId => UserProfile.findOne({ user: ownerId }).maxTimeMS(3000).lean(),
		background: Boolean(queueConnection) });
	const worker = queueConnection ? (await import("../../workers/navigatorWorker.js")).startNavigatorWorker({ store, service, connection: queueConnection }) : null;
	const recoveryTimer = !queueConnection && store.recoverStaleRuns
		? setInterval(() => { store.recoverStaleRuns().catch(() => {}); }, Math.max(30000, budgets.leaseMs)).unref()
		: null;
	return { store, service, provider: config.provider, model: config.model, ready: () => connection.readyState === 1,
		async close() {
			if (recoveryTimer) clearInterval(recoveryTimer);
			await Promise.all([worker?.close(), semantic?.close()]);
		} };
}
