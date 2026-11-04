# Fresh Gemini Navigator review — 1 November 2026

## Result and verification boundary

**Live result: PARTIAL; the main continuation claim fails claim-level evidence/scope review.** Gemini understood and wrote about all three requested topics. Exact quotations passed, deterministic personal matching remained unknown, and the run completed within budget. However, a retrieved promotion clause was omitted from the answer packet, two broad follow-up reads were avoidable with better question targets, and the main answer sounded like personal permission to continue receiving an award without establishing current applicability/full eligibility.

Two focused refinements address question-context/selection and answer support/presentation. They pass offline regressions. **No fresh live-model confirmation of the refinements is claimed: all three authorized requests were used by the original run.**

The live execution used the production Gemini adapter, durable Navigator service, LangGraph, MongoDB checkpoints and persistent quotas. The executor was reconstructed between 14 advancements. Search/snapshot repository data came exclusively from the approved frozen public-source corpus, as of **27 October 2026, 05:57:59.623 UTC**; its captured clock was retained for reproducibility. Neither a current catalogue query nor current portal availability was tested. HTTP ownership/cancellation tests and browser rendering were verified separately with scripted providers/recorded results, not a live browser-to-Gemini deployment.

## Actual question and answer

Question, exactly as authorized:

> I received the AICTE Pragati scholarship in my first year of B.Tech and have now been promoted to fourth year. Can I continue receiving the scholarship? What academic conditions must I satisfy, and what documents are needed for renewal?

The degree candidate's five Gemini explanations below are **verbatim historical output**, retained for review rather than endorsed as verified eligibility. The separate diploma candidate had no model assessments and remained unknown/stale. The system also showed the recorded UG check and its general full-eligibility limitation.

| Requirement | Actual Gemini explanation | Proof used |
| --- | --- | --- |
| Study year (`c2`) | You are currently in your fourth year of B.Tech, satisfying the study year condition. The scheme provides support for a maximum of 4 years for first-year admitted students. | Duration clause, PDF pages 2–3 |
| Renewal (`c3`) | Your application type is renewal, which is supported by the guidelines for continuing students. You must submit your renewal through the National Scholarship Portal. | Renewal clause, page 3 |
| Main continuation question (`q0`) | You can continue receiving the scholarship in your fourth year since first-year admitted students are eligible for a maximum of 4 years, provided you do not fail or drop out. | Duration only; dependency on `c2` only |
| Academic conditions (`q1`) | To continue receiving the scholarship, you must successfully get promoted to the next class and not fail or drop out in subsequent years. | Failure/dropout clause, page 4; the explicit promotion/forfeiture clause was not cited |
| Documents (`q2`) | For renewal, you need to submit a passing certificate or marksheet along with a letter from the Head of the Institution on the online portal. | Renewal clause, page 3; dependency on `c3` |

Source: the captured [AICTE technical-degree guideline](https://scholarships.gov.in/public/schemeGuidelines/AICTE/AICTE_2010_G.pdf), labelled **July 2020**. The source's first-year-entry duration, promotion/forfeiture and renewal-document requirements are recorded policy. This review did not establish their current-year applicability, an open renewal window, or the fictional student's full eligibility. No deadline was invented in the response.

## Requests, accounting and timing

[Exclusive task receipt](results/2026-11-01-gemini-agentic-receipt.json), [complete original observation](results/2026-11-01-gemini-agentic-observation.json), [one-shot runner](liveAgenticGemini.js).

- **Exactly 3 attempted Gemini requests**, all HTTP 200; **zero retries, fallbacks or other-provider requests**. Each transport attempt was written to the receipt before `fetch`. A fourth is refused; exclusive receipt creation prevents repeating the script. The previous task's receipt was not reused/reset.
- Configured model: **`gemini-3.5-flash-lite`**. Native existing transport, LOW thinking setting, no hidden thoughts retained.
- Limits: 3 model calls (task cap lowered from configured 6), 8 tools, 1 optional research decision, 5 candidate slots, 16,000 answer-context characters, 45-second provider timeout, 1,000 intent/decision output tokens and 3,000 answer output tokens. No limit was increased.

| Request | Mode | Reported input tokens | Reported output tokens | Adapter completion time |
| --- | --- | ---: | ---: | ---: |
| 1 | Fresh intent extraction | 896 | 505 | 2,558 ms |
| 2 | Research action selection | 2,155 | 83 | 1,700 ms |
| 3 | Fresh evidence answer | 3,707 | 1,116 | 4,056 ms |
| Total | | **6,758** | **1,704** | **8,314 ms** |

Total reported tokens: **8,462**. No monetary billing amount was supplied; no cost estimate is inferred.

Measured core execution: **12,688 ms**, including local setup, durable advancements, validation and receipt/trace I/O; browser/network-to-application latency is excluded. Scheduled tool event spans totalled **554 ms**, including event persistence. Remaining time is not separately attributed. Seven scheduled tools and four passage reads ran; source preflight and final proof revalidation are local operations within these stages, not extra model requests. The answer packet used **15,303 characters**. A single frozen-corpus/local-database run is not a production latency or throughput benchmark.

The hard-coded loopback database was `navigator_agentic_eval_20261101_24b789d0`. After execution, the synthetic run/checkpoints were removed and **three quota charges retained**; a readback confirmed zero remaining synthetic runs and quota usage 3. No production database URI or real student profile was used.

## Observable decision trace

These explanations are a review of visible requests, menu reasons, results and checkpoint state, **not inferred hidden model reasoning**. Each passage read returned four different evidence IDs; this was inefficient targeting/selection, not an exact duplicate-ID loop.

| Step | Visible outstanding need / action | Result and review |
| --- | --- | --- |
| Fresh intent | Model extracted the named Pragati target, current UG course, year 4, renewal and three separately anchored questions | Correct question decomposition. `q0` lacked renewal/year words itself; `q1` lacked the word renewal. The retrieval layer did not connect their validated context. No income/gender was invented. |
| `searchScholarships` (238 ms) | Locate named scheme and examine approved source coverage | Degree and diploma variants returned. Diploma ranked first because broad addressable-coverage counts preceded recorded compatibility. Diploma was not a proven eligibility exclusion: its education rule was absent. |
| Diploma `findGuidelinePassages` (49 ms) | Menu targeted unknown education/year/renewal/questions | Four excerpts, including diploma renewal/progression. Wrong-course/stale-variant noise for the stated B.Tech request; no diploma evidence was allowed to support degree claims. |
| Model research decision | Two available read actions; visible selection chose degree duration (`year semester admission duration 4`) | A relevant choice. Returned only action ID/query/focus, without a reasoning narrative. This consumed the optional decision slot. |
| Degree `findGuidelinePassages` (46 ms) | Duration and policy questions still open | Duration, renewal, general conditions and entry/income text located. The explicit promotion clause was not in this first four-passage selection. |
| Diploma follow-up read (51 ms) | Focus was the unlocated generic `q0`: “Can I continue receiving the scholarship?” | Four additional excerpts. Did not establish the actual B.Tech continuation question. |
| Degree follow-up read (75 ms) | Same generic `q0` remained lexically unlocated | Retrieved the explicit promotion/forfeiture clause, among other text. It was then **omitted from the four-passage degree answer packet**, despite being retained among the plan's five citations. |
| `evaluateMatches` (33 ms) | Run the shared evaluator on both candidates | Personal matching stayed unknown; missing private inputs were not filled from model text. Useful policy research was not blocked by an unrelated clarification. |
| `finishInvestigation` (62 ms) and answer | Revalidate hashes/revisions and synthesize within remaining allowance | Five assessments/five exact quotation proofs accepted, zero structural rejections. All three requested topics were written about, but exact text matching did not establish complete claim support or current personal permission. Stopping respected all limits. |

The degree promotion text was therefore a **selection/coverage loss**, not absent source material. The affirmative current/personal wording and insufficient own-citation coverage were **synthesis/validation limitations**. Keeping the diploma variant was an unresolved relevance issue rather than permission to manufacture a deterministic exclusion from its title.

## Dimension-by-dimension live review

| Dimension | Verdict | Concrete observation |
| --- | --- | --- |
| Intent correctness | PASS | Fresh model retained course/year/renewal and three exact-source-anchored questions; no historical intent injected. |
| Tool-selection relevance | PARTIAL | Relevant degree read chosen; diploma research and broad continuation probes added avoidable work. |
| Question coverage | PASS, bounded to topics | The actual prose discusses duration, promotion/failure/dropout and documents. This is not a full support/current-eligibility PASS. |
| Factual/claim-level correctness | **FAIL for the main conclusion** | “You can continue receiving” was not established as personal/current permission. Its own proof covers duration, not the quoted failure/dropout restriction or all remaining conditions. No new fabricated deadline was found. |
| Citation validity | PARTIAL | All five quotations match original source spans/hashes. Main-claim scope and explicit promotion attribution remain incomplete; valid text correspondence is not entailment. |
| Appropriate uncertainty | PARTIAL | Deterministic matching, document dates and general limitations stayed qualified, but the main model explanation omitted current-year/personal uncertainty. |
| Answer clarity | PARTIAL | Main explanations were short and understandable, but duplicated condition rows/stale diploma noise and late caveats diluted clarity. |
| Execution efficiency | PARTIAL | 12.7-second completion, 3/3 requests and 7/8 tools; four reads could be reduced through specific context-aware targets. |

## Focused fixes and offline before/after evidence

**1. Preserve context between independently extracted renewal questions.** `retrievalCoverage.js` now uses explicitly typed `applicant_current` renewal/year constraints to recognize the deictic continuation question and the separate academic question. It reuses the existing year and question IDs/anchors rather than creating another planner or more questions. Legacy/funding-only requests retain their earlier behavior, and distinct study-break/gap/mode questions stay on the general research path. Academic failure/dropout wording is indexed as progression alongside promotion/forfeiture.

With the unchanged live intent and source corpus, the correct degree promotion clause now reaches synthesis. Scheduled passage reads fall **4 → 2**, tools **7 → 5**, and the unchanged-response offline workflow requires **2 scripted model completions rather than the original 3 live requests**. This demonstrates menu/coverage behavior, not a newly measured real-provider saving. Both scheme variants remain; no unproved exclusion was introduced. Context falls **15,303 → 14,195 characters**, below the unchanged cap.

**2. Strengthen continuation support and put scope beside the answer.** A positive aggregate continuation assessment now needs quoted topic support for each linked material part; duration alone cannot close progression. Existing exact-source/hash/span/contradiction/dependency checks remain intact. Final-generation instructions require the used continuation conditions and current-year/personal uncertainty in that explanation. Main cards show a recorded-policy/current-year/full-eligibility notice, including for older stored interpretations. The direct question is ordered first even when unresolved. No model prose is rewritten to masquerade as fresh output.

[Unchanged-response offline replay](results/2026-11-01-offline-after-live-fixes.json): the original duration-only `q0` is withheld with `QUESTION_SCOPE_MISSING`. The frozen `q1` still cites an old general-terms passage that the improved packet no longer includes, so `EVIDENCE_MISSING` remains a correct rejection. **It is not repaired or rebound to a different quotation.** Three other assessments survive; the main answer stays unknown and names academic progression as unresolved. A separately controlled positive regression cites the original duration and promotion passages and passes, while personal matching remains unknown. This is a regression fixture, not a new Gemini answer.

Four real-browser checks at 390/1440 pixels verify the original live findings and unchanged replay render, scope is visible beside the main answer, unresolved continuation is prominent after validation, valid source links open the inspector, no extra inference POSTs occur and there is no horizontal overflow. Browser API responses are recorded fixtures.

## Regression results and preserved historical score

- Before: **263 Navigator tests passed**, plus the existing eight-case offline baseline.
- After: **267 Navigator tests passed**, including four new live-trace regressions. **17 focused checks passed** after the final context guard/quotation proof assertions. Existing expectations were not relaxed; a legacy funding-context regression caught an over-broad initial context inference and was fixed by requiring the explicit current-applicant role.
- **156 frontend tests**, **73 actual loopback MongoDB durability tests**, production build, frontend lint and **4 focused browser checks** passed. Mongo tests use synthetic transports, never another real provider request. Ownership, cancellation, quotas, clarification/resume and source-change controls remain tested.
- The historical usefulness score remains **5/8**, independently of this fresh live sample. [Baseline](results/2026-11-01-offline-baseline.json) and [after replay](results/2026-11-01-offline-after-refinement.json) retain the old responses/expectations. The three incomplete historical cases still concern thin admission explanation, the altered renewal quote/promotion-only year support, and unavailable part-time guidance. These were not rescored to inflate usefulness.
- No dependencies, eligibility evaluator, source hashes, ingestion/extraction, architecture, candidate limits, quotas or timeouts were replaced. `git diff --check` passed.

The previous receipt remains SHA-256 `654a274c5ade0bccd6d771520070674e0d16e11e1a282e0191b87fff892257fc`. The new exhausted receipt remains `ccbf83028103db775d99c066e7d86821122d0d52464ded3f858b02247b364739`. Neither budget was reset.

Reproduce offline from `backend/` with `npm run test:navigator`, `node --test test/unit/navigator-live-agentic-regression.test.js`, or the existing offline runner. The runner regenerates its old default observation file; this task copied dated artifacts and restored that older generated file. **Do not rerun the live one-shot script under this exhausted allowance.**

## Remaining work

Fresh Gemini confirmation of the new packet, stricter scope guard and instructions needs a separately authorized allowance. Course-aware prioritization/deferment of uncertain variants remains useful future work; this task did not turn metadata/title mismatch into a policy exclusion. Arbitrary explanation entailment is still a semantic limitation of structural citation validation. General/multilingual questions and mixed policy topics retain bounded existing research behavior. Current-year policy/window verification, deployed browser-to-provider behavior and production latency remain unestablished.
