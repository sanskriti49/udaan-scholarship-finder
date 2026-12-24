/**
 * Saves signed-in searches for a week so they can be reopened, refined or resumed after an
 * interruption. Every query is scoped to the owner, and a short lease stops two requests
 * from advancing the same search at once.
 */
import { randomUUID } from 'node:crypto';
import { DiscoveryError, LIMITS, parseInput, searchIdSchema } from './contracts.js';

const OPTIONS = { maxTimeMS: 4000 };
const KEEP_PER_OWNER = 20;
const missing = () => new DiscoveryError('SEARCH_NOT_FOUND', 'This saved search is no longer available.');
const busy = () => new DiscoveryError('SEARCH_BUSY', 'This search is already running. Wait a moment and try again.', { retryAfterSeconds: 2 });

export function createSearchStore({ db, leaseMs = 45000, retentionDays = LIMITS.retentionDays, clock = () => new Date() }) {
	const searches = db.collection('discovery_searches');
	const live = (ownerId, id) => ({ _id: parseInput(searchIdSchema, id), ownerId, expiresAt: { $gt: clock() } });
	const leased = lease => ({ _id: lease.runId, ownerId: lease.ownerId, 'lease.token': lease.token, 'lease.until': { $gt: clock() } });
	let ready;
	const store = {
		initialize: () => ready ??= Promise.all([
			searches.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'discovery_retention' }),
			searches.createIndex({ ownerId: 1, updatedAt: -1 }, { name: 'discovery_recent' }),
		]).catch(error => { ready = undefined; throw error; }),
		async create(ownerId) {
			await store.initialize();
			const now = clock(), id = randomUUID(), token = randomUUID();
			await searches.insertOne({ _id: id, ownerId, status: 'running', checkpoints: [], pendingCheckpointWrites: [], lease: { token, until: new Date(now.getTime() + leaseMs) }, createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + retentionDays * 864e5) });
			const old = await searches.find({ ownerId }, { projection: { _id: 1 }, ...OPTIONS }).sort({ updatedAt: -1 }).skip(KEEP_PER_OWNER).toArray();
			if (old.length) await searches.deleteMany({ ownerId, _id: { $in: old.map(item => item._id) } });
			return { runId: id, ownerId, token };
		},
		async acquire(ownerId, id) {
			const now = clock(), token = randomUUID();
			const found = await searches.findOneAndUpdate({ ...live(ownerId, id), $or: [{ lease: null }, { 'lease.until': { $lte: now } }] },
				{ $set: { lease: { token, until: new Date(now.getTime() + leaseMs) }, updatedAt: now } }, { ...OPTIONS, returnDocument: 'before', projection: { status: 1 }, includeResultMetadata: false });
			if (found) return { lease: { runId: found._id, ownerId, token }, status: found.status };
			throw await searches.findOne(live(ownerId, id), { projection: { _id: 1 }, ...OPTIONS }) ? busy() : missing();
		},
		async release(lease, patch) {
			await searches.updateOne({ _id: lease.runId, ownerId: lease.ownerId, 'lease.token': lease.token }, { $set: { ...patch, lease: null, updatedAt: clock() } });
		},
		async status(ownerId, id) {
			const found = await searches.findOne(live(ownerId, id), { projection: { status: 1, updatedAt: 1, lease: 1 }, ...OPTIONS });
			if (!found) throw missing();
			return found;
		},
		list: (ownerId) => searches.find({ ownerId, expiresAt: { $gt: clock() }, summary: { $ne: null } }, { projection: { summary: 1, status: 1, updatedAt: 1 }, ...OPTIONS }).sort({ updatedAt: -1 }).limit(KEEP_PER_OWNER)
			.map(({ _id, summary, status, updatedAt }) => ({ id: _id, summary, status, updatedAt })).toArray(),
		async remove(ownerId, id) { if (!(await searches.deleteOne(live(ownerId, id))).deletedCount) throw missing(); },

		// Checkpointer contract, shared with the research workflow's NavigatorMongoCheckpointer.
		async readCheckpoint(lease) {
			const found = await searches.findOne(lease.token ? leased(lease) : live(lease.ownerId, lease.runId), { projection: { checkpoints: 1, pendingCheckpointWrites: 1 }, ...OPTIONS });
			if (!found) throw lease.token ? busy() : missing();
			return found;
		},
		async writeCheckpoint(lease, parentId, record) {
			const written = await searches.updateOne({ ...leased(lease), ...(parentId ? { 'checkpoints.0.id': parentId } : { 'checkpoints.0': { $exists: false } }) },
				{ $set: { checkpoints: [record], pendingCheckpointWrites: [], 'lease.until': new Date(clock().getTime() + leaseMs), updatedAt: clock() } });
			if (!written.matchedCount) throw busy();
		},
		async mutate(lease, update) {
			const patch = update(await store.readCheckpoint(lease));
			if (!(await searches.updateOne(leased(lease), { $set: patch })).matchedCount) throw busy();
		},
	};
	return store;
}
