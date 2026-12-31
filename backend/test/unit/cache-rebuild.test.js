import test, { after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import redisClient, { closeRedisClient } from "../../src/config/redis.js";
import { cacheMiddleware } from "../../src/middlewares/cacheMiddleware.js";

after(closeRedisClient);

class Response extends EventEmitter {
	statusCode = 200; headers = {};
	setHeader(name, value) { this.headers[name] = value; }
	json(body) { this.body = body; this.emit("close"); return this; }
	send(text) { this.body = JSON.parse(text); this.emit("close"); return this; }
}

test("a popular entry is rebuilt once while the other requests wait for it", async (t) => {
	const { default: redis } = await import("../../src/config/redis.js");
	const store = new Map();
	// The cache works only on a ready connection, so stand in for one.
	redis.emit("ready");
	Object.defineProperty(redis, "status", { value: "ready", configurable: true, writable: true });
	t.after(() => { redis.status = "end"; });
	t.mock.method(redisClient, "get", async (key) => store.get(key) ?? null);
	t.mock.method(redisClient, "set", async (key, value) => { store.set(key, value); });
	let builds = 0;
	const cached = cacheMiddleware({ ttl: 300 });
	const request = (query) => new Promise((resolve) => {
		const res = new Response();
		res.on("close", () => resolve(res));
		cached({ method: "GET", baseUrl: "/api/scholarships", path: "/", query }, res, () => { builds++; setTimeout(() => res.json({ success: true, data: [builds] }), 30); });
	});
	const answers = await Promise.all(Array.from({ length: 12 }, () => request({ level: "UG" })));
	assert.equal(builds, 1);
	assert.ok(answers.every((res) => res.body.data[0] === 1));
	assert.equal(answers.filter((res) => res.headers["X-Cache"] === "HIT").length, 11);

	builds = 0;
	const odd = await request({ level: "UG", nonsense: "1" });
	assert.equal(odd.headers["X-Cache"], "BYPASS");
	assert.equal(store.size, 1, "made-up parameters must not fill the cache");
});
