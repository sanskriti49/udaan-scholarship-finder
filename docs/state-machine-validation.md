# State audit validation

9 November 2026. See [the inventory and findings](state-machine-audit.md).

| Check | Result | What it establishes |
| --- | --- | --- |
| Backend baseline `npm test` | 608 passed, 1 skipped, 0 failed | Pre-change unit/integration baseline. |
| Frontend baseline `npm test` | 158 passed, 0 failed | Pre-change functional baseline. |
| Backend final `npm test` | **637 passed, 1 skipped, 0 failed** (638 total) | Existing unit/integration suite plus auth, Google identity audience & collision guards, bookmarks, reminder boundaries, email configuration and digest isolation regressions. The local Mongo/optional Redis integration remains skipped. |
| Focused Google Auth unit tests | **16 passed, 0 failed**, 2.9 seconds | `cd backend && node --test test/unit/google-auth.test.js`. Exercises actual controller and linking logic with mocked provider responses (without `ENABLE_MOCK_AUTH` bypass) across Gmail, Workspace, third-party, passwordless, duplicate-key, and `azp`/`aud` scenarios. |
| Google Auth MongoDB concurrency | **6 passed, 0 failed**, 2.2 seconds | `cd backend && npm run test:auth:concurrency`. Executed against disposable MongoDB 7 container. Certifies partial unique index on `googleId`, multiple null co-existence, concurrent creation/linking check-then-save races, and migration 007 conflict detection. |
| Frontend final `npm test` | **166 passed, 0 failed** | Includes current-session 401 ownership, failed bookmark intent/retry, monotonic revision/event/lease-expiration snapshots and existing functional checks. |
| Frontend `npm run lint` | Passed, zero warnings allowed | Existing ESLint configuration across the frontend. |
| Frontend `npm run build` | Passed | Production build and self-hosted scanner asset preparation. Existing large-chunk/plugin-timing warnings remain; this is not a bundle-size certification. |
| Frontend `npx playwright test` | **155 passed, 1 skipped, 0 failed** (156 total), 9.3 minutes | Full fixture-backed browser suite, including real browser-local PDF/OCR, mobile/desktop journeys, account inbox replacement and bounded failed-progress observation. Live running-API test skipped because its opt-in URL was not configured. |
| Final focused browser rerun | **3 passed, 0 failed**, 51.3 seconds | After the final source correction: bookmark Undo using PUT when another action already restored it; account inbox replacement; progress-read failure/reconnect without research writes. The Undo scenario was added after the full-suite run. |
| Backend `npm run test:pipeline:browser` | **6 passed, 0 failed** | Real browser against synthetic local portals: acquisition/rendering/failure bounds, not live portal availability. |
| `git diff --check` | Passed | No whitespace errors in the diff. |
| Gazette `python -m pytest -q` | **Could not collect**: missing `pymupdf`, two collection errors | Host Python environment limitation: host Python 3.12 lacks `pymupdf` and `requirements-dev.txt` dependencies; Tesseract OCR is not on host PATH. Docker does not resolve the local host Python environment; reported independently. |
| Isolated Mongo durability `npm run test:navigator:durable` | **77 passed, 0 failed**, 103.6 seconds | Executed against disposable MongoDB 7 container (`mongo:7` on dynamic loopback port). Certifies real database CAS tokens, checkpoints, lease fencing/expiry, atomic reservations, restart/crash recovery, bounded control projections, and stale/duplicate write prevention. |
| Gazette HTTP contract `npm run test:gazette` | **3 passed, 0 failed**, 10.4 seconds | Real HTTP contract against running healthy `gazette-gazette` service (`http://127.0.0.1:8000`): verifies layout, scanned, and mixed PDF extraction, OCR geometry, and unreviewed fact isolation. |

The final snapshot utility additionally preserves the time-derived `running → interrupted` lease-expiration transition when revision is unchanged. A dedicated unit regression verifies that a late running snapshot cannot resurrect that lease and that a new revision can start execution again. After that small final correction, frontend unit/lint/build were rerun, followed by focused browser checks recorded below.

No live model request, production account/database mutation, actual SMTP delivery, live Google login, migration, dependency upgrade, deployment or multi-replica failure experiment was performed. Passing tests do not prove zero regressions. In particular, the remaining high-priority identity-linking and delivery-lease findings require their own implementation and validation.

Local detailed output is in ignored repository-root logs: `audit-backend-tests.log`, `audit-frontend-tests.log`, `audit-backend-final.log`, `audit-frontend-final.log`, `audit-lint.log`, `audit-build.log`, `audit-browser.log`, `audit-browser-focused.log`, `audit-pipeline-browser.log`, `audit-gazette.log`, `audit-durable.log` and `audit-gazette-contract.log`. These are local evidence, not CI or production run receipts.

## Resumed validation with Docker active

Validation previously blocked on the Docker Desktop daemon was resumed after verifying daemon health (`docker info`, Server version 29.9.2, desktop-linux context). Existing project and third-party containers were inspected to guarantee isolation; no production database or unrelated container state was modified or reset.

### 1. Isolated MongoDB Durability Suite

Command:
```bash
cd backend && npm run test:navigator:durable
```
Runner: `backend/test/runNavigatorDurableTests.mjs`
Target: Disposable Docker container `udaan-navigator-test-<UUID>` running `mongo:7`, bound exclusively to loopback (`127.0.0.1::<random_port>`). The container is automatically started, probed via `client.db("admin").command({ ping: 1 })`, used for the test run, and cleanly stopped/removed on completion.

Result: **77 passed, 0 failed, 0 skipped** (103.6 seconds).

#### Durability and consistency invariants verified:
- **Persistence across restarts & reconstructions**:
  - Pinned model and provider configurations persist across executor restarts (`test 4`).
  - Graph state and checkpoints buffer pending task writes before put, preserving first regular writes and rejecting mismatched scopes (`test 59`).
  - Checkpointed execution resumes cleanly across service reconstruction and finishes local tool execution without repeating model inference (`test 21`).
  - Related program scope survives persistent checkpoints without answering missing named targets (`test 1`).
- **Recovery behavior & failure handling**:
  - Provider timeouts (e.g. Gemini timeout at 8ms budget) preserve user goals, brief, stage diagnostics, and exact single charged attempt without repeating ambiguous requests (`test 3`).
  - Captured-source failures replay honestly through real Mongo discovery and independent answer recovery, withholding invalid explanations while retaining cited findings (`test 15`).
  - Explicit clarification skips retain unknown match states instead of hallucinating criteria answers (`test 63`).
  - Quota exhaustion blocks execution before inference, leaves the final allowance for synthesis, and resumes correctly after daily reset without refunding earlier calls (`tests 12, 20, 62`).
- **Concurrency, CAS, and lease fencing**:
  - Atomic official-source reservations reject stale leases and survive executor reconstruction (`test 37`).
  - Concurrent reservations cannot exceed lifetime model or tool budgets (`test 60`).
  - Checkpointed model results are not repeated if the subsequent control update fails (`test 61`).
  - Active run cancellation fences late tool/model results and prevents state overwrite (`tests 39, 58`).
  - Frequent execution checks omit large research payloads while retaining ownership, cancellation tokens, and lease fencing (`test 2`).
- **Stale state and data consistency**:
  - Source mutation during answer inference rejects explanation rather than reusing stale proof (`test 76`).
  - Freshness scheduling avoids duplicate tool invocations on identical source snapshots (`test 70`).
  - Partial source findings survive release crashes and API reads without leaking rejected claims or repeating inference (`test 77`).

### 2. Gazette Service Contract vs. Host Python Test Environment

- **Contract Integration (`npm run test:gazette`)**:
  - Command: `cd backend && npm run test:gazette`
  - Result: **3 passed, 0 failed** (10.4 seconds).
  - Verifies that Node.js interacts successfully with the healthy running Gazette Docker container (`gazette-gazette:latest` on `127.0.0.1:8000`), validating layout PDF, scanned PDF (with OCR), and mixed PDF document intelligence extraction, geometry, and unreviewed fact isolation.
- **Host Python Test Collection (`pytest -q` in `services/gazette`)**:
  - Command: `cd services/gazette && python -m pytest -q`
  - Result: **Could not collect (2 errors)**.
  - Root Cause: Missing dependencies (`pymupdf`, `pdfplumber`, `pytesseract`, `opencv-python-headless`) in the host Windows Python 3.12 environment (`C:\Program Files\Python312`), and absence of the system `tesseract` binary on the Windows PATH.
  - Isolation Note: The healthy Docker container provides the runtime service for the application pipeline, but host Python test execution remains uncollected until host-level virtualenv dependencies are provisioned. Docker does not resolve this host-level Python environment constraint.

### 3. Summary of Test Status

- **Passed**:
  - Backend unit and regression suite: **637 tests passed, 1 skipped, 0 failed** (638 total).
  - Google Auth unit test suite (`test/unit/google-auth.test.js`): **16 tests passed, 0 failed** (2.9s).
  - Google Auth isolated Mongo durability suite (`test/durable/google-auth-concurrency.test.mjs`): **6 tests passed, 0 failed** (2.2s).
  - Navigator isolated Mongo durability suite: 77 tests passed (`audit-durable.log`).
  - Backend pipeline browser tests: 6 tests passed (`audit-pipeline-browser.log`).
  - Gazette Node-to-service contract tests: 3 tests passed (`audit-gazette-contract.log`).
  - Frontend functional suite: 166 tests passed (`audit-frontend-final.log`).
  - Frontend Playwright browser suite: 155 passed, 1 skipped (live API opt-in) (`audit-browser.log`).
  - Frontend focused browser regressions: 3 tests passed (`audit-browser-focused.log`).
  - Frontend lint & production build: 0 errors / 0 warnings (`audit-lint.log`, `audit-build.log`).
  - Git whitespace checks: `git diff --check` passed.
- **Failed**:
  - None.
- **Skipped / Unverified**:
  - Host-level Gazette Python unit tests (`services/gazette/tests`): uncollected due to missing host Python dependencies (`pymupdf`, etc.) and system Tesseract on host.
  - Local Mongo discovery & Redis cache smoke (`backend/test/integration/discovery-local.test.js`): skipped by default (`DISCOVERY_LOCAL_SMOKE !== "1"`); left unverified to avoid colliding with unrelated local containers (e.g., Redis on port 6379).
  - Playwright live running-API test: skipped because live opt-in URL was unconfigured.
  - Production migrations, live Google OAuth, actual SMTP email delivery, and multi-replica cluster failure scenarios: not executed by design.

---

## 4. P01 Google Authentication & Account-Linking Hardening

Implementation and validation for P01 (Google identity verification, account linking, uniqueness, and concurrency).

### Scope and Invariants Implemented
1. **No Silent Account Linking**:
   - Accounts registered locally or without a prior Google identity (`!user.googleId`) are never automatically linked on Google sign-in.
   - When Google login is attempted with an existing account's email, the server halts and responds with `409 ACCOUNT_LINKING_REQUIRED` (`error.code: "ACCOUNT_LINKING_REQUIRED"`, `error.email: user.email`).
   - The user must authenticate to their existing Udaan account first, then explicitly link Google via `POST /api/auth/google/link`.
2. **Explicit Authenticated Linking Endpoint (`POST /api/auth/google/link`)**:
   - Protected endpoint requiring active JWT session (`req.user._id`).
   - For password-based accounts: requires `req.body.password` and verifies with `bcrypt.compare`. Returns `400 PASSWORD_REQUIRED` or `401 INVALID_CREDENTIAL` if invalid.
   - For passwordless accounts: allows linking without a password challenge.
   - Verifies the Google credential, validates that the verified Google email matches the account email (`409 EMAIL_MISMATCH`), checks for identity collisions, and attaches `user.googleId = sub`.
3. **Database-Level Identity Uniqueness**:
   - Defined partial unique MongoDB index `{ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $type: "string" } } }` on `User.js`.
   - Allows multiple local accounts with `googleId: null` or omitted to coexist.
   - Strict guarantee that no single Google `sub` can be claimed by multiple accounts.
   - Created migration `007-user-google-id-index.js`: aggregates non-null `googleId` duplicates before index creation and halts with a descriptive report if collisions exist; builds index cleanly when data is clean.
   - Controller handles Mongo duplicate-key error `11000` gracefully as a `409 GOOGLE_ACCOUNT_MISMATCH`.
4. **Strict Token Semantics (`verifyGoogleCredential`)**:
   - Access tokens validate Google tokeninfo semantics: `azp` must match `GOOGLE_CLIENT_ID`; if absent, `aud` must match `GOOGLE_CLIENT_ID`; foreign client IDs in `aud` are rejected (`401 INVALID_AUDIENCE`).
   - ID tokens validate signature, audience, and expiration via Google's `OAuth2Client.verifyIdToken`.
   - Verified email (`email_verified === true`) is strictly required (`401 UNVERIFIED_EMAIL`).
   - Network timeouts on Google endpoints use `AbortSignal.timeout` and return `503 AUTH_UNAVAILABLE` rather than ambiguous credential errors.
5. **Frontend User Guidance**:
   - `Login.jsx` and `SignUp.jsx` intercept `ACCOUNT_LINKING_REQUIRED`.
   - Pre-fills email field from error response and displays guidance: *"An account with this email already exists. Please sign in with your password to link your Google account."*
   - `SignUp.jsx` automatically redirects to `/login?email=...`.

### Validation Results

#### A. Focused Unit Suite (Mocked Google Responses, Real Controller Logic)
Command:
```bash
cd backend && node --test test/unit/google-auth.test.js
```
Result: **16 passed, 0 failed, 0 skipped** (2.9s).
- Tests run without `ENABLE_MOCK_AUTH` bypass; use `setGoogleTestConfig` to inject mock token verification into real controller flows.
- Scenarios validated:
  - Missing/empty credential (400 MISSING_CREDENTIAL)
  - Dev bypass environment gate (only active in non-prod with explicit env flag)
  - Unconfigured client ID (503 AUTH_UNAVAILABLE)
  - ID token verification (bad audience, unverified email, timeout, valid ID token with `hd`)
  - Access token semantics (foreign `azp`, absent `azp` with bad `aud`, foreign Google client in `aud`, unverified email, valid `azp` + resource `aud`)
  - New Google user creation (200, JWT returned)
  - Existing linked Google user login (200, JWT returned, no mutations)
  - Existing local Gmail account rejection (409 ACCOUNT_LINKING_REQUIRED)
  - Existing Workspace account rejection (409 ACCOUNT_LINKING_REQUIRED)
  - Existing third-party email account rejection (409 ACCOUNT_LINKING_REQUIRED)
  - Existing passwordless account rejection (409 ACCOUNT_LINKING_REQUIRED)
  - Mismatched Google `sub` on existing account (409 GOOGLE_ACCOUNT_MISMATCH)
  - Google `sub` already linked to another email (409 GOOGLE_ACCOUNT_MISMATCH)
  - Duplicate key error 11000 handling (409 GOOGLE_ACCOUNT_MISMATCH)
  - Explicit linking (`POST /api/auth/google/link`): password required, wrong password rejected, email mismatch rejected, collision rejected, successful linking, already linked rejection
  - Passwordless account explicit linking (succeeds without password prompt)

#### B. Durable Concurrency Suite (Real Disposable MongoDB 7 via Docker)
Command:
```bash
cd backend && npm run test:auth:concurrency
```
Runner: `backend/test/runGoogleAuthConcurrencyTest.mjs`
Target: Disposable Docker container `udaan-auth-test-<UUID>` running `mongo:7` on dynamic loopback port.
Result: **6 passed, 0 failed, 0 skipped** (2.2s).
- Tests run against live MongoDB engine with real index enforcement:
  - Index verification: confirms partial unique index `googleId_1` is active on collection with `{ googleId: { $type: "string" } }`.
  - Multiple null values: creates 3 accounts with `googleId: null` / omitted without collision.
  - Concurrent `googleLogin` race: dispatches parallel account creation requests with different emails attempting to claim the same Google `sub`. Exactly one succeeds (200) and the other fails with `409 GOOGLE_ACCOUNT_MISMATCH`. Exactly one record exists in MongoDB.
  - Concurrent `linkGoogleAccount` race: dispatches parallel link requests to two distinct user accounts for the same Google `sub`. Exactly one succeeds (200) and the other receives `409 GOOGLE_ACCOUNT_MISMATCH`. Only one user account acquires the Google identity.
  - Migration 007 verification: detects pre-existing duplicate non-null `googleId`s and aborts with a descriptive conflict report; builds index cleanly when duplicate is resolved.

