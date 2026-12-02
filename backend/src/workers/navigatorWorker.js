import { Queue, Worker } from "bullmq";

const QUEUE = "navigator-research";

/** Mongo owns the dispatch and its lease. Redis carries only opaque execution IDs. */
export function startNavigatorWorker({
	store,
	service,
	connection,
	relayIntervalMs = 2000,
	onError = () =>
		console.warn(
			"[Navigator] Background research will reconnect and recover saved work.",
		),
}) {
	const shutdown = new AbortController();
	let lastWarning = 0;
	const warn = () => {
		if (shutdown.signal.aborted || Date.now() - lastWarning < 30000) return;
		lastWarning = Date.now();
		onError();
	};
	const queue = new Queue(QUEUE, {
		connection: {
			...connection,
			enableOfflineQueue: false,
			maxRetriesPerRequest: 1,
			commandTimeout: 3000,
		},
	});
	const worker = new Worker(
		QUEUE,
		(job) =>
			service.process(job.data.runId, job.id, { signal: shutdown.signal }),
		{ connection, concurrency: 2, stalledInterval: 10000 },
	);
	queue.on("error", warn);
	worker.on("error", warn);
	worker.on("failed", warn);
	let timer, relay;
	const tick = () => {
		relay = (async () => {
			try {
				const pending = await store.pendingDispatches();
				if (pending.length && !shutdown.signal.aborted) {
					await queue.addBulk(
						pending.map(({ _id, dispatch }) => ({
							name: "research",
							data: { runId: _id },
							opts: {
								jobId: dispatch.id,
								removeOnComplete: true,
								removeOnFail: true,
							},
						})),
					);
				}
			} catch {
				warn();
			}
			if (!shutdown.signal.aborted) {
				timer = setTimeout(tick, relayIntervalMs);
				timer.unref();
			}
		})();
	};
	tick();
	return {
		async close() {
			shutdown.abort();
			clearTimeout(timer);
			await worker.close();
			await queue.close();
			await relay;
		},
	};
}
