import test, { after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequestMetrics } from "../../src/middlewares/requestMetrics.js";
import { JobMonitor } from "../../src/services/jobMonitor.js";
import { NotificationScheduler } from "../../src/jobs/notificationScheduler.js";
import { closeRedisClient } from "../../src/config/redis.js";
import { renewLock, withDistributedLock } from "../../src/utils/distributedLock.js";

after(closeRedisClient);

const store = (rows = []) => { const saved = new Map(rows.map((row) => [row._id, row])); return { saved, find: () => ({ lean: async () => [...saved.values()] }), updateOne: async ({ _id }, { $set }) => { saved.set(_id, { ...saved.get(_id), _id, ...$set }); } }; };

test("request counts keep the route pattern and never an id or a query", () => {
	let time = 0;
	const metrics = createRequestMetrics({ clock: () => time });
	const visit = (statusCode, took, req = {}) => { const res = Object.assign(new EventEmitter(), { statusCode }); time = 0; metrics.middleware({ method: "GET", originalUrl: "/api/bookmarks/secret-id?email=a@b.c", baseUrl: "/api/bookmarks", route: { path: "/:id" }, ...req }, res, () => {}); time = took; res.emit("finish"); };
	visit(200, 10); visit(404, 20); visit(500, 3000);
	const status = metrics.status();
	assert.deepEqual(status.answers, { ok: 1, refused: 1, failed: 1 });
	assert.deepEqual([status.medianMs, status.slow, status.recentFailures[0].where], [20, 1, "GET /api/bookmarks/:id"]);
	assert.doesNotMatch(JSON.stringify(status), /secret-id|a@b\.c/);
	for (let n = 0; n < 1500; n++) visit(500, 1);
	assert.equal(metrics.status().recentFailures.length, 20);
});

test("a job's last success survives a restart, and its error stays out of the public summary", async () => {
	const Model = store(), first = new JobMonitor({ Model });
	await first.track("deadline", async () => ({ sent: 2 }));
	await assert.rejects(first.track("deadline", async () => { throw new Error("mongodb://user:secret@host"); }));
	const woken = new JobMonitor({ Model });
	await woken.load();
	const summary = woken.summary(["deadline", "digest"]);
	assert.deepEqual([summary.failing, summary.allRanAt], [["deadline"], null]);
	assert.ok(woken.details().deadline.lastSuccessAt);
	assert.doesNotMatch(JSON.stringify(summary), /secret/);
	await woken.track("deadline", async () => null);
	assert.deepEqual(woken.summary(["deadline"]).failing, []);
	assert.ok(woken.summary(["deadline"]).allRanAt instanceof Date);
});

test("one alert job that fails does not stop the others", async (t) => {
	t.mock.method(console, "error", () => {});
	const ran = [], job = (name, broken) => ({ name, key: `test_${name}`, lock: 5, run: async () => { ran.push(name); if (broken) throw new Error("broken"); } });
	const scheduler = new NotificationScheduler({ monitor: new JobMonitor({ Model: store() }), jobs: [job("eligibility", true), job("deadline", true), job("digest")] });
	await scheduler.executeJobs();
	assert.deepEqual(ran, ["eligibility", "deadline", "digest"]);
	assert.deepEqual(scheduler.getStatus().failing, ["eligibility", "deadline"]);
});

test("a lock can be kept only by the job that holds it", async () => {
	await withDistributedLock("test:lock", 5, async () => {
		assert.equal(await renewLock("test:lock", "someone-else", 5), false);
		assert.equal((await withDistributedLock("test:lock", 5, async () => {})).skipped, true);
	});
});
