const KEEP = 1000, SLOW_MS = 2000, RECENT = 20;

/** Counts answers since the server started. Holds no address, account, query or id. */
export function createRequestMetrics({ clock = () => performance.now(), now = () => new Date() } = {}) {
	const answers = { ok: 0, refused: 0, failed: 0 }, times = [], failures = [];
	let slow = 0, next = 0, crashes = 0;
	// The pattern the route was written with, such as "/api/bookmarks/:id", so no id is ever kept.
	const place = (req) => `${req.method} ${req.route ? `${req.baseUrl || ""}${req.route.path}` : "(no route)"}`;
	return {
		middleware(req, res, done) {
			const started = clock();
			res.once("finish", () => {
				const took = clock() - started, status = res.statusCode;
				answers[status >= 500 ? "failed" : status >= 400 ? "refused" : "ok"]++;
				// Streamed answers stay open on purpose, so they say nothing about speed.
				if (!String(res.getHeader?.("Content-Type") || "").includes("event-stream")) {
					times[next] = took; next = (next + 1) % KEEP;
					if (took > SLOW_MS) slow++;
				}
				if (status >= 500) { failures.unshift({ at: now(), where: place(req), status }); failures.length = Math.min(failures.length, RECENT); }
			});
			done();
		},
		crashed() { crashes++; },
		status() {
			const sorted = [...times].sort((a, b) => a - b), at = (share) => sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]) : null;
			return { answers: { ...answers }, medianMs: at(0.5), slowestFivePercentMs: at(0.95), slow, crashes, recentFailures: [...failures] };
		},
	};
}

export const requestMetrics = createRequestMetrics();
