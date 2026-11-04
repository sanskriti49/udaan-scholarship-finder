# Navigator question coverage and tool use — 31 October 2026

## Confirmed causes and two targeted changes

The existing intent contract already accepts six independently anchored questions, and the shared deterministic evaluator already preserves AND/OR/NOT, exclusions, unknown inputs and alternative routes. Those components were retained. Inspection started with the historical student evaluation, answer-quality/evidence reports and the saved two-request Gemini observation; no provider calls were made.

**1. Compound renewal questions could be closed without independently accounting for progression.** The saved Gemini intent had one `q0` for continuation plus renewal documents, alongside study-year and application-type constraints. Its answer explained duration and documents but omitted the supplied promotion/forfeiture clause. The ledger had no separate progression condition. `passageTargets` credits any matching topic/term for a question, so a documents passage could also look like coverage for the whole question. Exact quotation validation establishes text correspondence, not completeness of the explanation.

`retrievalCoverage.js` now links identifiable compound renewal parts in the existing requirement ledger: the existing study-year requirement handles duration; independent question slots handle progression/forfeiture and explicitly requested documents. Original question IDs, text and source anchors remain unchanged. Separately extracted questions are not expanded again. Each new question retains its originating exact user-message anchor and remains a policy question, never an asserted student fact. Generic renewal questions and study-break questions are not narrowed to academic promotion. Different source anchors are not merged merely because they share a topic.

The three parts guide independent passage selection. A passing-certificate mention alone does not count as promotion/forfeiture coverage. Final validation requires the appropriate topic in an actual verified quotation before accepting a new part's positive/negative conclusion. This is a necessary scope check, **not an entailment verifier**. The existing exact-source, hash, offset, boundary, dependency, category, source-change and year-scope checks remain in force.

Synthesis instructions explicitly address each part without another decomposition call. A compound answer stays unknown if a part is omitted, unknown or incompatible; any valid partial explanation and citations survive. For example: `Full answer not established: academic progression/forfeiture; renewal documents.` This reaches the existing main student findings, rather than requiring a UI redesign. If six question slots are already occupied, overflow parts are named as unresolved on the original question, which still receives bounded research. No seventh question or silent truncation is introduced.

**Related tool-selection consequence:** the generic question probe spent a second passage read despite specific coverage. The previous fallback requested another read for every explicit question whenever no model-driven research decision had run. In the saved baseline, the renewal case already had all three needed clauses after its first read; the deadline case's second read returned zero passages. These were unnecessary for those bounded questions.

The probe now remains available for broad/lexical questions, while specific renewal-part and deadline targets use their own topics. A real missing progression target still produces a focused read; a generic application paragraph cannot count as a located deadline. Located text is still only an opportunity for interpretation: requirement status remains unknown until recorded checks or validated synthesis establish a finding. No additional semantic loop or model call was added. Source freshness/acquisition decisions, the two-read ceiling per document generation, candidate/source limits, reserved finalization allowance and timeouts are unchanged.

**2. A valid multi-turn correction answer could be rejected before display.** The fresh correction scenario exposed a pre-existing API mismatch: finalization can select five verified citations, and a condition can reference all five, but the frontend's retrieval-condition parser allowed only four IDs. The saved before trace reproduces the five-reference condition. The frontend limit now matches the existing five-citation plan limit. Every reference must still belong to that entry's selected citations; a sixth reference and an unbound ID remain rejected. This one-line contract repair changes no UI design or source-validation rules.

## Before/after behavior with identical offline fixtures

[Runner](agenticCoverage.js), [before observations](results/2026-10-31-agentic-before.json), [after observations](results/2026-10-31-agentic-after.json). The before artifact was captured before production edits. Both use the same five fictional requests, fixed intent/explanation scripts, source captures, profile inputs and budgets. The scripted provider responds only with quotations actually present in the synthesis packet. It is intentionally **not** a measurement of fresh model understanding or writing quality.

| Scenario | Addressed and unresolved conditions | Reads / total charged tools, before → after | Accepted/rejected assessments after | Reviewed bounded usefulness |
| --- | --- | --- | --- | --- |
| Fourth-year renewal | Four-year first-year-entry duration, promotion/forfeiture and NSP renewal documents have separate cited findings; personal/full current eligibility remains unverified | 2/5 → 1/4 | 4/0, six quotation proofs | Useful conditional policy explanation; no award/current-year assurance |
| Part-time B.Tech | Explains approved-institution admission, explicitly leaves part-time applicability unknown in the main explanation, asks AICTE/institution to confirm | 2/5 → 2/5 | 1/0 | Useful scoped uncertainty; no invented permission/prohibition |
| Alternative course routes plus income | Actual shared evaluator accepts Diploma through `(UG OR Diploma) AND income`; cited answer says “either”, and retains the income ceiling and full-eligibility limitation | 2/5 → 2/5 | 1/0 | Useful recorded-rule explanation; the broad-question probe remains bounded |
| Deadline only | Gives the explicitly sourced recorded date, distinguishes it from an independently verified current window, and directs the student to the portal; no income interruption | 2/5 → 1/4 | 1/0 | Useful for the recorded date only |
| Multi-turn category correction | Uses SC after OBC correction and retains earlier income/course; explains full-time/notified-institution conditions, leaves institution status unverified | 2/5 → 2/5 | 1/0 | Previously rejected by the frontend's four-ID bound; now renders a useful partial answer and specific next step; no private-profile mutation |

Each trace records executed tools/result counts, visible findings, original proof spans, validation diagnostics and usage. No unsupported delivered factual assertion was found on manual comparison of these **scripted** explanations with their source clauses. That is not a model error-rate estimate. Existing generic probes remain for the three broader questions; no claim is made that every remaining read is optimal.

The fresh renewal script already explained all three policy facts before the change. The improvement is independent accounting and enforcement, not a claimed improvement to that script's wording. An additional omission negative control supplies only duration plus documents: the previous two-condition ledger can mark it answered; with progression independently tracked, the same partial answer cannot close the main question. The test also deliberately cites a documents-only passage for progression and receives `QUESTION_SCOPE_MISSING`. An unchanged replay of the prior live response now shows the separately omitted progression question as unknown. Its old text/IDs are not rewritten to make it pass.

Example of the new concise, **scripted** main finding:

> Recorded policy permits up to four years for first-year entrants, subject to promotion. Renew through NSP with a passing certificate/marksheet and head-of-institution letter; confirm current instructions with the institution.

The separate progression finding explicitly says failure to progress forfeits the scholarship. Quotes remain in their source proofs. This example demonstrates packet/validation/presentation behavior, not a new Gemini response.

Across the five fixed runs, charged tools fell **25 → 23**, passage reads **10 → 8**, and model calls stayed **10 → 10** (two per request). In the renewal packet, the added independent ledger checks used 8,356 characters versus 7,732 before, below the unchanged 16,000-character cap. Each saved observation records `elapsedMs`. These are single memory-checkpoint, scripted-provider runs with variable local load; they do not establish a latency improvement, production throughput or live provider performance.

## Existing eight-case replay and negative controls

[New observation artifact](results/2026-10-31-offline-after-agentic.json). Historical model-response fixtures, prior reports/results, scorer expectations and the Gemini receipt were preserved. The conservative usefulness classification remains **5/8**:

| Previously incomplete case | Current cause |
| --- | --- |
| Correction, no admission, unknown income | Historical prose still does not fully explain approved-institution/entry requirements and unmet admission. Formatting-only quote recovery remains intact; this is not renewed evidence loss. |
| Fourth-year renewal | The frozen response still substitutes `atong` for `along` and cites promotion as year-duration support. `QUOTE_NOT_FOUND` and `YEAR_SCOPE_MISSING` remain correct rejections. Newly explicit progression/documents parts remain unresolved because that historical response never assesses them. All required clauses are present in the packet; no new generation occurred. |
| Part-time guidance | Historical prose remains thin on admission, while the actual inspected guideline does not establish mode permission. Both a frozen-answer limitation and a genuine evidence/interpretation gap remain; unknown is not eligibility. |

The exclusion, synthetic discovery, complete/missing-income and recorded-metadata deadline cases retain their prior bounded verdicts. In the old synthetic deadline case there is no verified date quotation, so question-level support remains unknown even though the metadata date is visible. The new deadline fixture separately tests an explicit source date. Neither case establishes a current application window.

## Validation and reproduction

- `npm run test:navigator`: **263 passed**, including seven new focused regressions (compound/split questions, scope, missing-part enforcement, six-slot overflow, targeted/avoided reads, five fresh scenarios, unchanged live-response replay).
- `npm test` in `frontend/`: **156 passed**; frontend lint passed. The new backend regressions also exercise the actual `studentFindings` formatter, visible unknown condition and frontend response parser on all five fresh plans, including five valid references, a rejected unbound ID and the retained upper bound.
- Actual local MongoDB durability suite: **73 passed**, including checkpoint reconstruction, HTTP ownership/privacy, quotas, source changes, clarification/resume, corrections and provider pinning. Models and source acquisition are scripted. The Docker daemon was unavailable; the suite instead used the already available loopback MongoDB with its existing unique per-test databases and cleanup. No application database URI or `.env` was read.
- `git diff --check`: passed. No frontend component, dependency, provider integration, database schema, shared eligibility evaluator or orchestration redesign was changed.

Run from `backend/`:

```powershell
node evaluations/agenticCoverage.js after
node --test test/unit/navigator-question-coverage.test.js
npm run test:navigator
node evaluations/offlineAnswerQuality.js
```

The existing offline runner regenerates its default output file; this task's run was copied to the dated new artifact and that older generated file restored. To run durability checks on an existing disposable-test-capable loopback server:

```powershell
$env:NAVIGATOR_TEST_MONGO='mongodb://127.0.0.1:27017/?directConnection=true'
node --test test/durable/navigator-durable.test.mjs
```

No live Gemini/Groq calls occurred. The prior exclusive Gemini receipt remains SHA-256 `654a274c5ade0bccd6d771520070674e0d16e11e1a282e0191b87fff892257fc`, with its original two attempts and timestamp intact.

## Remaining limits

The targeted renewal expansion is bounded English phrase recognition, not a general semantic decomposer. Mixed questions containing other material topics (such as income or deadlines) retain the original general-question path rather than being narrowed to renewal documents/progression. Other compound questions still depend on the existing intent extractor's six-question contract; requests beyond that capacity remain explicitly unresolved. Exact quotations and topic-scope checks cannot prove arbitrary explanation entailment. Broad questions can still take the existing second probe. No second generation/repair loop was added. Fresh live-model concision, completeness and action selection were not evaluated because no new provider requests were authorized. Real current-year policy/window verification and production latency remain unestablished.
