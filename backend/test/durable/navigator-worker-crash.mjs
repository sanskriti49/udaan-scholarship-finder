import mongoose from 'mongoose';
import { createMongoRunStore } from '../../src/agents/navigator/mongoRunStore.js';
import { startNavigatorWorker } from '../../src/workers/navigatorWorker.js';

const { NAVIGATOR_TEST_MONGO: uri, NAVIGATOR_TEST_REDIS: redis, NAVIGATOR_TEST_DB: database } = process.env;
if (!process.send || !/^mongodb:\/\/127\.0\.0\.1:\d+\/\?directConnection=true$/.test(uri)
	|| !/^127\.0\.0\.1:\d+$/.test(redis) || !/^navigator_test_[a-f\d]{32}$/.test(database)) throw new Error('An isolated test database and Redis are required.');

const client = await new mongoose.mongo.MongoClient(uri).connect();
const store = createMongoRunStore({ db: client.db(database), leaseMs: 15000 });
await store.initialize();
startNavigatorWorker({
	store,
	connection: { host: '127.0.0.1', port: Number(redis.split(':')[1]), maxRetriesPerRequest: null },
	relayIntervalMs: 100,
	onError() {},
	service: {
		async process(runId, dispatchId) {
			const claim = await store.claimDispatch(runId, dispatchId);
			if (claim) {
				process.send(claim.lease);
				await new Promise(() => {});
			}
		},
	},
});
