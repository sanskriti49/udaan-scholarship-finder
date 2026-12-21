import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const BASE_URL = getArg("--base-url") || process.env.BASE_URL || "http://127.0.0.1:5055";
const BACKEND_PID = Number(getArg("--backend-pid") || process.env.BACKEND_PID || 0);
const OUTPUT_PATH =
	getArg("--output") ||
	path.join("benchmarks", "load", "results", `loadtest-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
const AUTH_TOKEN = process.env.AUTH_TOKEN || "";
const TEST_EMAIL = process.env.TEST_EMAIL || "";
const TEST_PASSWORD = process.env.TEST_PASSWORD || "";
const DURATION_MS = Number(getArg("--duration-ms") || 15000);
const MAX_VUS = Math.min(20, Number(getArg("--max-vus") || 20));
const SCENARIOS = (getArg("--scenarios") || "A,B,C,D")
	.split(",")
	.map((s) => s.trim().toUpperCase())
	.filter(Boolean);

function getArg(name) {
	const idx = process.argv.indexOf(name);
	if (idx === -1 || idx + 1 >= process.argv.length) return null;
	return process.argv[idx + 1];
}

function percentile(sorted, p) {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
	return Number(sorted[Math.max(0, idx)].toFixed(2));
}

function summarize(latencies) {
	const sorted = [...latencies].sort((a, b) => a - b);
	const sum = sorted.reduce((a, b) => a + b, 0);
	return {
		min: sorted.length ? Number(sorted[0].toFixed(2)) : 0,
		avg: sorted.length ? Number((sum / sorted.length).toFixed(2)) : 0,
		p50: percentile(sorted, 50),
		p95: percentile(sorted, 95),
		p99: percentile(sorted, 99),
		max: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
	};
}

function sampleBackendProcess(pid) {
	if (!pid) return null;
	try {
		const cmd = `Get-Process -Id ${pid} -ErrorAction Stop | Select-Object Id,CPU,WorkingSet64 | ConvertTo-Json -Compress`;
		const raw = execFileSync("powershell.exe", ["-NoProfile", "-Command", cmd], {
			encoding: "utf8",
			timeout: 5000,
		}).trim();
		const parsed = JSON.parse(raw);
		return {
			pid: parsed.Id,
			cpuSec: Number((parsed.CPU || 0).toFixed(3)),
			rssMB: Number(((parsed.WorkingSet64 || 0) / (1024 * 1024)).toFixed(2)),
			ts: Date.now(),
		};
	} catch {
		return null;
	}
}

async function timedFetch(url, options = {}) {
	const start = performance.now();
	try {
		const res = await fetch(url, {
			...options,
			signal: AbortSignal.timeout(10000),
		});
		const text = await res.text();
		const elapsedMs = performance.now() - start;
		const xCache = (res.headers.get("x-cache") || "NONE").toUpperCase();
		return { ok: res.ok, status: res.status, elapsedMs, xCache, bytes: Buffer.byteLength(text), body: text, error: null };
	} catch (err) {
		return {
			ok: false,
			status: 0,
			elapsedMs: performance.now() - start,
			xCache: "NONE",
			bytes: 0,
			body: "",
			error: err.message,
		};
	}
}

function sleep(ms) {
	return new Promise((r) => setTimeout(r, ms));
}

function newStats(label, vus) {
	return {
		label,
		vus,
		total: 0,
		ok: 0,
		failed: 0,
		statusCodes: {},
		cache: { HIT: 0, MISS: 0, BYPASS: 0, NONE: 0 },
		errors: [],
		latencies: [],
		bytes: 0,
	};
}

function recordResult(stats, r) {
	stats.total += 1;
	if (r.ok) stats.ok += 1;
	else stats.failed += 1;
	const code = String(r.status);
	stats.statusCodes[code] = (stats.statusCodes[code] || 0) + 1;
	if (stats.cache[r.xCache] !== undefined) stats.cache[r.xCache] += 1;
	else stats.cache.NONE += 1;
	stats.latencies.push(r.elapsedMs);
	stats.bytes += r.bytes;
	if (r.error && stats.errors.length < 10) stats.errors.push(r.error);
}

function finalizeStats(stats, durationMs, procStart, procEnd) {
	const lat = summarize(stats.latencies);
	const errorRate = stats.total > 0 ? Number(((stats.failed / stats.total) * 100).toFixed(2)) : 0;
	const rps = durationMs > 0 ? Number(((stats.total / durationMs) * 1000).toFixed(2)) : 0;
	let processMetrics = null;
	if (procStart && procEnd) {
		const wallSec = Math.max(0.001, (procEnd.ts - procStart.ts) / 1000);
		const cpuDeltaSec = Number((procEnd.cpuSec - procStart.cpuSec).toFixed(3));
		processMetrics = {
			cpuDeltaSec,
			avgCpuPercentOneCore: Number(((cpuDeltaSec / wallSec) * 100).toFixed(1)),
			rssStartMB: procStart.rssMB,
			rssEndMB: procEnd.rssMB,
		};
	}
	return {
		label: stats.label,
		vus: stats.vus,
		durationMs,
		total: stats.total,
		ok: stats.ok,
		failed: stats.failed,
		errorRatePct: errorRate,
		rps,
		latencyMs: lat,
		statusCodes: stats.statusCodes,
		cache: stats.cache,
		totalKB: Number((stats.bytes / 1024).toFixed(1)),
		errors: stats.errors,
		process: processMetrics,
	};
}

function shouldAbort(summary) {
	if (summary.statusCodes["429"]) return "unexpected 429 rate limit triggered";
	if (summary.errorRatePct >= 5) return `error rate ${summary.errorRatePct}% >= 5%`;
	if (summary.latencyMs.p95 > 1500) return `p95 latency ${summary.latencyMs.p95}ms > 1500ms`;
	return null;
}

async function runStage({ label, vus, durationMs, requestFn, thinkMinMs = 800, thinkMaxMs = 1500 }) {
	const stats = newStats(label, vus);
	const procStart = sampleBackendProcess(BACKEND_PID);
	const startTime = Date.now();
	const endTime = startTime + durationMs;
	let seq = 0;

	const workers = Array.from({ length: vus }, async (_, vuIdx) => {
		// Stagger initial start slightly to avoid artificial thundering herd on connect
		await sleep(vuIdx * 30);
		while (Date.now() < endTime) {
			const iter = seq++;
			const r = await requestFn(vuIdx, iter);
			recordResult(stats, r);
			const remaining = endTime - Date.now();
			if (remaining <= 0) break;
			const think = thinkMinMs + Math.random() * (thinkMaxMs - thinkMinMs);
			if (think < remaining) await sleep(think);
		}
	});

	await Promise.all(workers);
	const actualMs = Date.now() - startTime;
	const procEnd = sampleBackendProcess(BACKEND_PID);
	return finalizeStats(stats, actualMs, procStart, procEnd);
}

async function main() {
	console.log(`=== Udaan Controlled Load Test ===`);
	console.log(`Target: ${BASE_URL}`);
	console.log(`Backend PID: ${BACKEND_PID || "not provided"}`);
	console.log(`Scenarios: ${SCENARIOS.join(", ")} | Max VUs: ${MAX_VUS} | Stage duration: ${DURATION_MS}ms\n`);

	const report = {
		timestamp: new Date().toISOString(),
		baseUrl: BASE_URL,
		environment: {
			nodeVersion: process.version,
			platform: process.platform,
			arch: process.arch,
		},
		healthBefore: null,
		healthAfter: null,
		results: {
			testA_health: null,
			testB_cacheMissVsHit: null,
			testB_publicScholarships: [],
			testB_abortedReason: null,
			testC_authenticated: [],
			testC_abortedReason: null,
			testC_skippedReason: null,
			testD_loginSafe: null,
			testD_skippedReason: null,
		},
	};

	// Verify health before anything
	const pre = await timedFetch(`${BASE_URL}/api/health`, { headers: { Accept: "application/json" } });
	if (!pre.ok) {
		throw new Error(`Backend health check failed before test: HTTP ${pre.status} ${pre.error || pre.body}`);
	}
	report.healthBefore = JSON.parse(pre.body);
	console.log(
		`[Preflight] status=${report.healthBefore.status} | db=${report.healthBefore.services.database.status} | redis=${report.healthBefore.services.redis.status} | crawler=${report.healthBefore.services.crawlerScheduler.active} | notifScheduler=${report.healthBefore.services.notificationScheduler.active}`,
	);

	// Test A: Health & baseline (20 sequential requests, 1 VU, 200ms pause)
	if (SCENARIOS.includes("A")) {
		console.log(`\n--- Test A: Health Baseline (1 VU, 20 requests) ---`);
		const stats = newStats("testA_health", 1);
		const procStart = sampleBackendProcess(BACKEND_PID);
		const t0 = Date.now();
		for (let i = 0; i < 20; i++) {
			const r = await timedFetch(`${BASE_URL}/api/health`, { headers: { Accept: "application/json" } });
			recordResult(stats, r);
			await sleep(150);
		}
		const sum = finalizeStats(stats, Date.now() - t0, procStart, sampleBackendProcess(BACKEND_PID));
		report.results.testA_health = sum;
		console.log(
			`  total=${sum.total} ok=${sum.ok} rps=${sum.rps} avg=${sum.latencyMs.avg}ms p50=${sum.latencyMs.p50}ms p95=${sum.latencyMs.p95}ms p99=${sum.latencyMs.p99}ms err=${sum.errorRatePct}%`,
		);
	}

	// Test B: Public scholarship browsing
	if (SCENARIOS.includes("B")) {
		console.log(`\n--- Test B1: Redis Cache MISS vs HIT probe ---`);
		const cacheProbe = {
			endpoints: [],
		};
		const probePaths = [
			"/api/scholarships?page=1&limit=12",
			"/api/scholarships/featured",
			"/api/scholarships?search=engineering&page=1&limit=12",
			"/api/scholarships/suggestions?q=merit",
		];
		for (const p of probePaths) {
			const first = await timedFetch(`${BASE_URL}${p}`, { headers: { Accept: "application/json" } });
			const second = await timedFetch(`${BASE_URL}${p}`, { headers: { Accept: "application/json" } });
			const third = await timedFetch(`${BASE_URL}${p}`, { headers: { Accept: "application/json" } });
			cacheProbe.endpoints.push({
				path: p,
				req1: { status: first.status, xCache: first.xCache, ms: Number(first.elapsedMs.toFixed(2)), bytes: first.bytes },
				req2: { status: second.status, xCache: second.xCache, ms: Number(second.elapsedMs.toFixed(2)), bytes: second.bytes },
				req3: { status: third.status, xCache: third.xCache, ms: Number(third.elapsedMs.toFixed(2)), bytes: third.bytes },
			});
			console.log(
				`  ${p} -> 1st: ${first.status} ${first.xCache} ${first.elapsedMs.toFixed(1)}ms | 2nd: ${second.status} ${second.xCache} ${second.elapsedMs.toFixed(1)}ms | 3rd: ${third.status} ${third.xCache} ${third.elapsedMs.toFixed(1)}ms`,
			);
		}
		report.results.testB_cacheMissVsHit = cacheProbe;

		console.log(`\n--- Test B2: Public Scholarship Browsing (1 -> 5 -> 10 -> 15 -> 20 VUs) ---`);
		const levels = [1, 5, 10, 15, 20].filter((v) => v <= MAX_VUS);
		for (const vus of levels) {
			const sum = await runStage({
				label: `public_scholarships_${vus}vu`,
				vus,
				durationMs: DURATION_MS,
				requestFn: (vuIdx, iter) => {
					const target = probePaths[(vuIdx + iter) % probePaths.length];
					return timedFetch(`${BASE_URL}${target}`, { headers: { Accept: "application/json" } });
				},
				thinkMinMs: 800,
				thinkMaxMs: 1500,
			});
			report.results.testB_publicScholarships.push(sum);
			console.log(
				`  VUs=${vus}: total=${sum.total} ok=${sum.ok} fail=${sum.failed} rps=${sum.rps} avg=${sum.latencyMs.avg}ms p50=${sum.latencyMs.p50}ms p95=${sum.latencyMs.p95}ms p99=${sum.latencyMs.p99}ms cache=${JSON.stringify(sum.cache)} proc=${JSON.stringify(sum.process)}`,
			);
			const abort = shouldAbort(sum);
			if (abort) {
				report.results.testB_abortedReason = `Stopped after ${vus} VUs: ${abort}`;
				console.warn(`  [ABORT] ${report.results.testB_abortedReason}`);
				break;
			}
		}
	}

	// Test C: Authenticated read-only browsing
	if (SCENARIOS.includes("C")) {
		if (!AUTH_TOKEN) {
			report.results.testC_skippedReason = "No AUTH_TOKEN provided (no test account credentials available without modifying DB).";
			console.log(`\n--- Test C: SKIPPED (${report.results.testC_skippedReason}) ---`);
		} else {
			console.log(`\n--- Test C: Authenticated Read-Only Browsing (1 -> 5 -> 10 -> 15 -> 20 VUs) ---`);
			const authPaths = ["/api/user/profile", "/api/bookmarks", "/api/notifications/unread-count"];
			const levels = [1, 5, 10, 15, 20].filter((v) => v <= MAX_VUS);
			for (const vus of levels) {
				const sum = await runStage({
					label: `authenticated_readonly_${vus}vu`,
					vus,
					durationMs: DURATION_MS,
					requestFn: (vuIdx, iter) => {
						const target = authPaths[(vuIdx + iter) % authPaths.length];
						return timedFetch(`${BASE_URL}${target}`, {
							headers: {
								Accept: "application/json",
								Authorization: `Bearer ${AUTH_TOKEN}`,
							},
						});
					},
					thinkMinMs: 800,
					thinkMaxMs: 1500,
				});
				report.results.testC_authenticated.push(sum);
				console.log(
					`  VUs=${vus}: total=${sum.total} ok=${sum.ok} fail=${sum.failed} rps=${sum.rps} avg=${sum.latencyMs.avg}ms p50=${sum.latencyMs.p50}ms p95=${sum.latencyMs.p95}ms p99=${sum.latencyMs.p99}ms status=${JSON.stringify(sum.statusCodes)} proc=${JSON.stringify(sum.process)}`,
				);
				const abort = shouldAbort(sum);
				if (abort) {
					report.results.testC_abortedReason = `Stopped after ${vus} VUs: ${abort}`;
					console.warn(`  [ABORT] ${report.results.testC_abortedReason}`);
					break;
				}
			}
		}
	}

	// Test D: Safe Login Concurrency (hard cap: 5 total attempts!)
	if (SCENARIOS.includes("D")) {
		if (!TEST_EMAIL || !TEST_PASSWORD) {
			report.results.testD_skippedReason = "No TEST_EMAIL / TEST_PASSWORD provided for an existing test account (avoiding account creation/DB mutation).";
			console.log(`\n--- Test D: SKIPPED (${report.results.testD_skippedReason}) ---`);
		} else {
			console.log(`\n--- Test D: Safe Login Concurrency (5 simultaneous requests, hard cap 5 total) ---`);
			const stats = newStats("testD_login_5concurrent", 5);
			const procStart = sampleBackendProcess(BACKEND_PID);
			const t0 = Date.now();
			const payload = JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD });
			const results = await Promise.all(
				Array.from({ length: 5 }, () =>
					timedFetch(`${BASE_URL}/api/auth/login`, {
						method: "POST",
						headers: { "Content-Type": "application/json", Accept: "application/json" },
						body: payload,
					}),
				),
			);
			for (const r of results) recordResult(stats, r);
			const sum = finalizeStats(stats, Date.now() - t0, procStart, sampleBackendProcess(BACKEND_PID));
			report.results.testD_loginSafe = sum;
			console.log(
				`  total=${sum.total} ok=${sum.ok} fail=${sum.failed} rps=${sum.rps} avg=${sum.latencyMs.avg}ms p50=${sum.latencyMs.p50}ms p95=${sum.latencyMs.p95}ms p99=${sum.latencyMs.p99}ms status=${JSON.stringify(sum.statusCodes)}`,
			);
		}
	}

	const post = await timedFetch(`${BASE_URL}/api/health`, { headers: { Accept: "application/json" } });
	if (post.ok) report.healthAfter = JSON.parse(post.body);

	fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
	fs.writeFileSync(OUTPUT_PATH, JSON.stringify(report, null, 2));
	console.log(`\nSaved raw results to ${OUTPUT_PATH}`);
}

main().catch((err) => {
	console.error("[LoadTest ERROR]", err);
	process.exit(1);
});
