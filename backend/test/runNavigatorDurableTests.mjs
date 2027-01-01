import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

const name = `udaan-navigator-test-${randomUUID()}`;
const redis = `${name}-redis`;
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"] }).trim();
let started = false, redisStarted = false, client, child;
const interrupt = () => child?.kill("SIGINT");
process.once("SIGINT", interrupt); process.once("SIGTERM", interrupt);
try {
	docker("run", "--detach", "--rm", "--name", name, "--publish", "127.0.0.1::27017", "mongo:7", "--quiet", "--bind_ip_all");
	started = true;
	const address = docker("port", name, "27017/tcp");
	if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error("Test MongoDB must bind only to loopback.");
	const uri = `mongodb://${address}/?directConnection=true`;
	docker("run", "--detach", "--rm", "--name", redis, "--publish", "127.0.0.1::6379", "redis:7-alpine");
	redisStarted = true;
	const redisAddress = docker("port", redis, "6379/tcp");
	if (!/^127\.0\.0\.1:\d+$/.test(redisAddress)) throw new Error("Test Redis must bind only to loopback.");
	client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 1000, connectTimeoutMS: 1000 });
	for (let attempt = 0; ; attempt++) {
		try { await client.connect(); await client.db("admin").command({ ping: 1 }); break; }
		catch (error) { if (attempt >= 25) throw error; await new Promise(resolve => setTimeout(resolve, 300)); }
	}
	await client.close(); client = null;
	console.log("Navigator durability checks: isolated MongoDB 7 and Redis 7; scripted models; no application database or live provider.");
	child = spawn(process.execPath, ["--test", ...process.argv.slice(2), "test/durable/discovery-mongo.test.mjs", "test/durable/opportunity-mongo.test.mjs", "test/durable/navigator-durable.test.mjs", "test/durable/navigator-profile.test.mjs", "test/durable/navigator-semantic.test.mjs", "test/durable/navigator-retrieval-browser.test.mjs", "test/durable/accounts-mongo.test.mjs", "test/durable/alerts-mongo.test.mjs", "test/durable/openings-mongo.test.mjs"], {
		stdio: "inherit", env: { ...process.env, NAVIGATOR_TEST_MONGO: uri, NAVIGATOR_TEST_REDIS: redisAddress, LANGSMITH_TRACING: "false", LANGCHAIN_TRACING: "false", LANGCHAIN_TRACING_V2: "false" },
	});
	process.exitCode = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", code => resolve(code ?? 1)); });
} catch (error) {
	console.error(`Durability checks failed: ${error.message}. Docker with mongo:7 and redis:7-alpine is required.`);
	process.exitCode = 1;
} finally {
	await client?.close();
	if (started) {
		try { docker("stop", "--timeout", "3", name); }
		catch { console.error(`Could not stop owned test container ${name}.`); process.exitCode = 1; }
	}
	if (redisStarted) {
		try { docker("stop", "--timeout", "3", redis); }
		catch { console.error(`Could not stop owned test container ${redis}.`); process.exitCode = 1; }
	}
	process.removeListener("SIGINT", interrupt); process.removeListener("SIGTERM", interrupt);
}
