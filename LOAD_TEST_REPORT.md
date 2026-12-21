# Udaan Scholarship Finder — Controlled Load Test Report

**Date:** 2026-12-21  
**Target:** Local Express backend (`http://127.0.0.1:5055`) connected to configured MongoDB Atlas & remote Redis  
**Host hardware:** Windows x64, 8 logical CPUs, 15.8 GB RAM, Node.js `v22.22.0`  
**Raw results:** [run-ab.json](benchmarks/load/results/run-ab.json)  
**Test scripts:** [benchmarks/load/](benchmarks/load/) (both k6 scripts and the Node.js runner used to execute them because `k6` was not installed on this machine)

---

## Safety & Test Environment Guardrails

- **No production traffic** was generated; the backend ran locally on port `5055`.
- **Background jobs disabled** via process environment overrides only (no code or `.env` edits): `ENABLE_CRAWLER=false`, `ENABLE_NOTIFICATION_SCHEDULER=false`, `ENABLE_BULLMQ_WORKER=false`, `PIPELINE_BOOTSTRAP=off`, `NAVIGATOR_ENABLED=false`.
- **No security, auth, or rate-limiting middleware was disabled or bypassed** (no `X-Forwarded-For` spoofing, no Redis key flushing).
- **Read-only requests only**; zero DB mutations, zero new accounts created, zero emails/crawls triggered.
- **Auto-abort guardrails** were active (abort on unexpected `429`, error rate ≥ 5%, or p95 > 1500 ms).
- **Note on scope:** Because the local backend connected to the configured remote MongoDB Atlas and remote Redis instances, latencies reflect local dev compute + **WAN RTT to Atlas/Redis**, not co-located Render instance performance.
- **Startup observations:**
  - Initial MongoDB Atlas SRV lookup hit a transient `dns` failure on attempt 1 and recovered on attempt 2 (500 ms backoff).
  - Migration warning logged on startup: `[Bootstrap] warning: Index already exists with a different name: googleId_1`.
  - Cold startup (importing Playwright/BullMQ/LangGraph/Mongoose + Atlas/Redis connect) took ~2 minutes on this Windows host.

---

## A. Benchmark Results

### Test A — Health & Baseline (`GET /api/health`, 1 VU, 20 requests, 150 ms pause)

Bypasses Redis, MongoDB, and rate limiting.

| VUs | Total | OK | Failed | Throughput (rps) | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Error % | CPU (1-core %) | RSS Start → End |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 20 | 20 | 0 | 5.99 | 7.86 | 6.23 | 13.81 | 16.48 | 0% | 1.0% | 178.7 → 179.0 MB |

### Test B1 — Redis Cache MISS vs HIT Probe (sequential, single client)

| Endpoint | Req 1 (Cold) | Req 2 (Warm) | Req 3 (Warm) | Payload Size |
|---|---:|---:|---:|---:|
| `GET /api/scholarships?page=1&limit=12` | `200 MISS` — **1274.15 ms** | `200 HIT` — **196.93 ms** | `200 HIT` — **128.34 ms** | 86,790 B (84.8 KB) |
| `GET /api/scholarships/featured` | `200 MISS` — **304.16 ms** | `200 HIT` — **69.02 ms** | `200 HIT` — **100.27 ms** | 44,205 B (43.2 KB) |
| `GET /api/scholarships?search=engineering&page=1&limit=12` | `200 MISS` — **307.96 ms** | `200 HIT` — **163.54 ms** | `200 HIT` — **152.40 ms** | 106,432 B (103.9 KB) |
| `GET /api/scholarships/suggestions?q=merit` | `200 MISS` — **120.21 ms** | `200 HIT` — **423.73 ms** | `200 HIT` — **72.31 ms** | 2,948 B (2.9 KB) |

*Note:* Even on `X-Cache: HIT`, latency is ~69–197 ms (with one 423.73 ms spike on `suggestions`) because both `apiLimiter` (Redis `multi().incr().ttl()`) and `cacheMiddleware` (Redis `get()`) make round-trips to the **remote Redis** instance over the network, and scholarship responses are ~43–104 KB uncompressed.

### Test B2 — Public Scholarship Browsing (1 → 5 → 10 → 15 VUs, 15 s/stage, 0.8–1.5 s think time)

| VUs | Total | OK (200) | Failed (429) | Throughput (rps) | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Error % | X-Cache | CPU (1-core %) | RSS Start → End |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|
| 1 | 15 | 15 | 0 | 0.99 | 140.47 | 154.28 | 218.83 | 218.83 | 0% | 15 HIT | 7.5% | 190.3 → 154.4 MB |
| 5 | 83 | 83 | 0 | 5.48 | 131.59 | 115.77 | 218.39 | 575.22 | 0% | 83 HIT | 8.6% | 154.4 → 165.3 MB |
| 10 | 147 | 147 | 0 | 9.60 | 126.76 | 105.22 | 281.61 | 344.62 | 0% | 147 HIT | 17.9% | 164.0 → 169.5 MB |
| 15 | 370 | 43 | 327 | 24.61 | 53.05 | 36.78 | 137.24 | 365.92 | **88.38%** | 43 HIT / 327 NONE | 13.4% | 169.5 → 175.0 MB |

**Test B2 stopped automatically after 15 VUs (before 20 VUs)** because the global `apiLimiter` (**300 requests / 15 min / IP**) was exhausted at the exact 300th cumulative request from `127.0.0.1`:
- Test B1 probe: 12 requests
- 1 VU: 15 requests (cumulative: 27)
- 5 VUs: 83 requests (cumulative: 110)
- 10 VUs: 147 requests (cumulative: 257)
- 15 VUs: **43 requests passed (cumulative: 300 exact)** → next **327 requests returned HTTP `429 Too Many Requests`** (`Retry-After: 810`, `X-RateLimit-Limit: 300`, `X-RateLimit-Remaining: 0`).
- Zero `500`/`503` errors, zero MongoDB/Redis disconnects, and CPU stayed ≤ 17.9% of a single core at 10 VUs.

### Test C — Authenticated Read-Only Browsing (`GET /api/user/profile`, `/api/bookmarks`, `/api/notifications/unread-count`)

**Status: Deferred (not executed against `/api/*`).**  
After Test B2 hit the legitimate 300 req/15 min `apiLimiter` window on `127.0.0.1` (`Retry-After: 810` seconds), all `/api/*` endpoints from this IP returned `429`. Per safety rules, rate limiting was **not** bypassed, spoofed, or flushed.  
*To run Test C once the window resets (after ~15 minutes):* pass a valid `AUTH_TOKEN` for the existing demo student account to `benchmarks/load/test-c-authenticated.js` or `run-node-loadtest.mjs --scenarios C`.

### Test D — Login Concurrency (`POST /api/auth/login`, hard cap 5 attempts)

**HTTP status: Deferred (not executed against `/api/auth/login`)** because `/api/auth/login` is mounted under `app.use("/api", apiLimiter)` (`server.js:110`), so it shares the exhausted `ratelimit:api:127.0.0.1` window (`Retry-After: 810` s). Also, the existing demo account's plaintext password is not stored in the repository.

### Standalone Password-Hashing CPU Micro-Benchmark (in-process, no HTTP/DB/Redis)

Because `POST /api/auth/login` was rate-limited, we measured the exact password comparison libraries present in `backend/package.json` at cost factor `10` (the cost factor used in `User.js:56`):

| Implementation | Status in Codebase | Single `compare()` | 5 Concurrent `compare()` Calls | Throughput on This Host |
|---|---|---:|---:|---:|
| `bcryptjs` (pure JS) | **Currently used** (`authController.js:1`, `User.js:2`) | **281.35 ms** | **1,446.43 ms** (serialized!) | **3.46 compares/sec** |
| `bcrypt` (native C++) | Installed in `package.json`, **unused** | **253.59 ms** | **495.07 ms** (libuv thread pool) | **10.10 compares/sec** (**2.9× faster**) |

*Important:* This micro-benchmark isolates password hashing CPU cost only. It does **not** include HTTP overhead, Redis rate-limit round-trips, or MongoDB `User.findOne()` latency.

---

## B. Scalability Assessment

1. **What concurrency was actually tested:**
   - Public, cache-warmed scholarship browsing at **1, 5, 10, and 15 VUs** from a single client IP (`127.0.0.1`).
   - Standalone `bcryptjs` vs native `bcrypt` comparison at concurrency 1 and 5.
2. **Which level performed reliably:**
   - **10 VUs** sustained **9.60 req/s** with **0% errors**, **p50 = 105.22 ms**, **p95 = 281.61 ms**, **p99 = 344.62 ms**, **17.9% of 1 CPU core**, and **~169 MB RSS**.
   - Node.js CPU and memory were **nowhere near exhausted** at 10 VUs.
3. **Where degradation/failure actually occurred:**
   - At **15 VUs**, **rate limiting** (`apiLimiter`: 300 req / 15 min / IP) became the first wall—returning **327/370 HTTP 429s (88.38%)** once cumulative requests hit 300.
4. **What the test represents (and does NOT represent):**
   - Represents **single-IP, cache-hit public browsing capacity** on local dev hardware with remote Atlas/Redis.
   - Does **not** represent multi-IP campus traffic, cache-miss MongoDB saturation, authenticated browsing under load, or end-to-end HTTP login capacity on Render Free/Starter compute.

---

## Bottlenecks: Observed vs. Inferred

### Actually Observed During Testing
1. **IP-based rate limiter is the first ceiling (`apiLimiter` 300/15m/IP):** Exhausted during a ~45-second browsing test with 10–15 VUs from one IP. On shared campus/hostel Wi-Fi, legitimate students share a single NAT IP and can lock each other out.
2. **Pure-JS `bcryptjs` serializes concurrent logins on the event loop:** 5 concurrent comparisons took **1,446 ms** (3.46/sec) vs **495 ms** (10.1/sec) with native `bcrypt`—even though native `bcrypt` is already installed in `backend/package.json`.
3. **Remote Redis latency adds ~69–197 ms per cache HIT** (plus ~30–37 ms per `429` rejection), because `apiLimiter` and `cacheMiddleware` each make sequential network calls to Redis.
4. **Large scholarship payloads (43–104 KB uncompressed JSON):** Increases serialization and transfer cost on every request; `GET /api/scholarships?page=1&limit=12` returned 86.8 KB.
5. **Startup migration index warning:** `007-user-google-id-index` logs `Index already exists with a different name: googleId_1` on boot.

### Potential Architectural Bottlenecks (Inferred from Code Inspection)
1. **Co-located background jobs (`server.js:254-258`):** Crawlers (Playwright/Cheerio), notification scheduler, and BullMQ worker share the API process/CPU in default single-process mode and would duplicate if multiple API replicas run.
2. **Legacy fallback routes bypass `apiLimiter` (`server.js:138-143`):** Only `/scholarships` uses `protectScholarshipAlias(app)`; `/auth`, `/notifications`, `/verify`, `/user/profile`, and `/bookmarks` aliases are not wrapped in `apiLimiter`.
3. **IP-only `authLimiter` (20 attempts / 15 min / IP):** Shared campus IPs will block logins during scholarship deadline spikes.
4. **No explicit MongoDB `maxPoolSize` tuning** in `backend/src/config/db.js:53`.
5. **Redis cache client stops retrying after 2 failures** (`backend/src/config/redis.js:76-82`), permanently putting caching and shared rate limiting into local fallback mode after a brief blip until restart.
6. **No `trust proxy` configuration** (`app.set('trust proxy', 1)`) in `server.js` (currently reads `x-forwarded-for` manually in `rateLimiterMiddleware.js:39`).
7. **Cold-start / Render Free sleep:** Free web services sleep after 15 min idle, delaying both API requests and background jobs.

---

## C. Interview-Ready Answer

> **"How many users can log in simultaneously in Udaan? Is it production-scale?"**
>
> "Udaan uses stateless JWT authentication, so there's no fixed session cap—the real limits are rate limiting, password-hashing CPU, and single-process contention.
>
> In a controlled local load test (8-core dev host, Node 22, remote MongoDB Atlas + Redis, background crawlers off), public cache-warmed scholarship browsing ran reliably at **10 virtual users (~9.6 req/s, 0% errors, p95 = 281.6 ms, p99 = 344.6 ms, ~18% of one CPU core, ~169 MB RAM)**. At **15 VUs**, our IP-based global rate limiter (`apiLimiter`: **300 requests per 15 minutes per IP**) became the first wall and rejected **327 of 370 requests with HTTP 429** at the exact 300th cumulative request.
>
> For simultaneous logins, the live `/api/auth/login` endpoint was blocked by that same 15-minute IP rate-limit window during our run (and enforces `authLimiter` of **20 attempts per 15 minutes per IP**). In a standalone in-process CPU micro-benchmark at cost factor 10, the pure-JS `bcryptjs` currently used in `authController.js` serialized 5 concurrent comparisons in **1,446 ms (~3.5/sec)**, whereas native `bcrypt`—already installed in `package.json`—completed 5 in **495 ms (~10.1/sec, ~2.9× faster)**.
>
> So Udaan is **early-stage production-ready** for moderate traffic, not yet high-scale multi-instance production-ready. My highest-ROI next steps would be: (1) switching `bcryptjs` → native `bcrypt`, (2) scoping rate limits by IP + email/user ID for shared campus Wi-Fi, (3) adding gzip/Brotli compression and leaner list projections, (4) fixing the Redis cache retry backoff and wrapping legacy alias routes in `apiLimiter`, and (5) separating crawlers/BullMQ workers from the API process before horizontal scaling."

---

## D. Reproducibility

### Option 1 — Run with Node.js (used for this report; no extra install required)

```powershell
# Terminal 1: Start backend safely without crawlers/workers
$env:ENABLE_CRAWLER="false"
$env:ENABLE_NOTIFICATION_SCHEDULER="false"
$env:ENABLE_BULLMQ_WORKER="false"
$env:PIPELINE_BOOTSTRAP="off"
$env:NAVIGATOR_ENABLED="false"
$env:PORT="5055"
cd backend
node server.js

# Terminal 2: Run Test A + Test B (replace <PID> with the backend node PID)
node benchmarks/load/run-node-loadtest.mjs --base-url http://127.0.0.1:5055 --backend-pid <PID> --scenarios A,B --duration-ms 15000 --max-vus 20

# Optional (once the 15-min apiLimiter window resets):
$env:AUTH_TOKEN="<valid-jwt-for-test-account>"
node benchmarks/load/run-node-loadtest.mjs --base-url http://127.0.0.1:5055 --backend-pid <PID> --scenarios C --duration-ms 15000 --max-vus 10
```

### Option 2 — Run with k6 (if installed)

```powershell
k6 run -e BASE_URL=http://127.0.0.1:5055 benchmarks/load/test-a-health.js
k6 run -e BASE_URL=http://127.0.0.1:5055 -e VUS=10 -e DURATION=20s benchmarks/load/test-b-public-scholarships.js
k6 run -e BASE_URL=http://127.0.0.1:5055 -e AUTH_TOKEN="<token>" -e VUS=5 -e DURATION=20s benchmarks/load/test-c-authenticated.js
k6 run -e BASE_URL=http://127.0.0.1:5055 -e TEST_EMAIL="<email>" -e TEST_PASSWORD="<password>" benchmarks/load/test-d-login-safe.js
```

*Note:* Test D is hard-capped at **5 total login attempts** to respect `authLimiter` (20 attempts / 15 min / IP).

### Recommended Prioritized Fixes (Not Applied Yet)

1. **Quick win (login concurrency):** Replace `import bcrypt from "bcryptjs"` with `import bcrypt from "bcrypt"` in `backend/src/controllers/authController.js` and `backend/src/models/User.js` (already installed in `package.json`).
2. **Security/consistency:** Apply `apiLimiter` to the legacy fallback aliases (`/auth`, `/notifications`, `/verify`, `/user/profile`, `/bookmarks`) in `backend/server.js`, or deprecate them.
3. **Campus Wi-Fi friendliness:** Key `authLimiter` by `ip + email` (or lower per-user threshold with higher per-IP ceiling) and consider higher/role-aware budgets for public read endpoints.
4. **Payload & latency:** Enable HTTP compression (`compression` middleware), trim list endpoint projections (`GET /api/scholarships`), and use co-located Redis/MongoDB in production to cut the 69–197 ms network RTT.
5. **Resilience:** Fix `redis.js` cache client retry strategy so it reconnects with backoff instead of permanently giving up after 2 attempts.
6. **Horizontal scaling:** Run BullMQ worker and crawler scheduler as dedicated processes separate from the Express API replicas, and tune `maxPoolSize` in `db.js`.
7. **Hygiene:** Reconcile migration `007-user-google-id-index` with the existing `googleId_1` index name.
