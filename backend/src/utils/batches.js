const pause = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Walks a whole collection a few hundred rows at a time, in _id order. Memory stays the same however many
 * students there are, and the pause between batches lets waiting web requests through.
 */
export async function inBatches(Model, filter, work, { size = 200, select = null } = {}) {
	let last = null, seen = 0;
	for (;;) {
		let query = Model.find(last ? { $and: [filter, { _id: { $gt: last } }] } : filter).sort({ _id: 1 }).limit(size);
		if (select) query = query.select(select);
		const rows = await query.lean();
		if (rows.length) await work(rows);
		seen += rows.length;
		if (rows.length < size) return seen;
		last = rows.at(-1)._id;
		await pause();
	}
}

/** Runs `work` for every item, at most `limit` at once. */
export async function eachLimited(items, limit, work) {
	let next = 0;
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) await work(items[next++]); }));
}
