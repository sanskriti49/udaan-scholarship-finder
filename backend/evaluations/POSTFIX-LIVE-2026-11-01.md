# Navigator post-fix live validation — 1 November 2026

## Verdict

**PARTIAL overall.** The fresh Gemini answer independently covers duration, promotion/forfeiture and renewal documents with valid original-source quotations. It avoids the previous unconditional continuation assurance, preserves current-year/personal uncertainty, uses two passage reads and requests no clarification. It is still verbose, and a confirmed validator overcorrection initially discarded its useful uncertain continuation explanation. That small defect was corrected and checked against the **unchanged fresh response**, with no extra model generation or architectural work.

This was actual configured Gemini inference through the existing durable Navigator/LangGraph workflow, real loopback MongoDB checkpoints/quotas, and approved frozen official-source captures. No scripted/historical intent or response entered the live run. Repository data and the source clock remain frozen at 27 October 2026, matching the previous evaluation; this is not a current catalogue query, portal check, production deployment or verification of a current application window.

## Question and full Gemini-generated explanations

> I received the AICTE Pragati scholarship in my first year of B.Tech and have now been promoted to fourth year. Can I continue receiving the scholarship? What academic conditions must I satisfy, and what documents are needed for renewal?

All five model-generated explanations for the degree candidate are reproduced **verbatim**, including the redundant `Cite:` text. The original live validator delivered four of these; `q0` was withheld as described below. After the local dependency correction, the same five explanations survive revalidation. No answer wording was regenerated or shortened to improve its apparent score.

| Condition | Status | Complete Gemini explanation |
| --- | --- | --- |
| Study year/duration (`c2`) | Unknown | Your current study year is fourth year, but scholarship duration rules specify a maximum of 4 years for first-year admitted students or 3 years for lateral entry. You must check whether your admission category allows renewal into the fourth year. Cite: 4.0 AMOUNT OF SCHOLARSHIP: 1) Rs. 50,000/- per annum for every year of study i.e. maximum 4 years for first year admitted students and maximum 3 years for second year admitted students through lateral entry as lump sum amount towards payment of college fee, purchase of computer, stationeries, books, equipments, softwares etc. |
| Renewal route (`c3`) | Supported policy interpretation | Renewal applications are processed through the National Scholarship Portal. Cite: 10.0 RENEWALS: 1) The scholarship will be renewed for the next year of study on receipt of renewal through National Scholarship Portal by submitting passing certificate/ marksheet along with letter from the Head of the Institution on the online portal. |
| Continuation (`q0`) | Unknown | Continuation depends on your promotion to the fourth year and the applicable maximum duration limit, which remains uncertain for this current year. Cite: 2) Student failing to get promoted to the next class/ level would forfeit the scholarship. |
| Academic conditions (`q1`) | Supported policy interpretation | You must successfully get promoted to the next class or level to avoid forfeiting the scholarship. Cite: 2) Student failing to get promoted to the next class/ level would forfeit the scholarship. |
| Renewal documents (`q2`) | Supported policy interpretation | Renewal requires submitting a passing certificate or marksheet along with a letter from the Head of the Institution on the online portal. Cite: 10.0 RENEWALS: 1) The scholarship will be renewed for the next year of study on receipt of renewal through National Scholarship Portal by submitting passing certificate/ marksheet along with letter from the Head of the Institution on the online portal. |

The UI also displays the system notice, **“These findings interpret recorded guidance. Confirm current-year applicability and your full eligibility with the scholarship provider.”** Personal deterministic matching remains unknown, and qualification remains needs-verification. The recorded UG check is a separate system finding, not another Gemini explanation. The stale diploma candidate has no Gemini-generated findings and remains unknown.

In the original delivered live result, `q0` became the system fallback **“Full answer not established: funding duration.”** Its Gemini explanation above was not initially displayed. Revalidation now retains that exact explanation and its proof, with the same fallback sentence appended as a qualification rather than replacing it. Both `c2` and `q0` remain unknown.

Source: captured [AICTE technical-degree guideline](https://scholarships.gov.in/public/schemeGuidelines/AICTE/AICTE_2010_G.pdf), labelled **July 2020**. Duration uses the complete recorded page-2/page-3 continuation; renewal/documents and promotion/forfeiture use page 3. These are historical recorded provisions. No current-year eligibility, admission-route confirmation, open renewal window or actual award was established. No new deadline was invented.

## Quality assessment

| Dimension | Delivered live result | After local revalidation | Evidence and limitation |
| --- | --- | --- | --- |
| Factual correctness | PASS for recorded-policy facts | PASS for recorded-policy facts | Four-year/three-year routes, forfeiture and the NSP document requirements match their source. No unconditional eligibility promise or fabricated deadline. |
| Completeness across three subquestions | PARTIAL | PASS for recorded conditions | All topics were generated, but the continuation explanation was discarded live. The unchanged explanation now survives alongside duration, progression and documents. Full personal/current eligibility remains open. |
| Citation validity | PASS for text/provenance | PASS for text/provenance | All five proposed quotation proofs match immutable source text and original offsets. The live rejection was dependency logic, not a quotation failure. General semantic entailment is not guaranteed by exact matching. |
| Qualified continuation advice | PARTIAL | PASS, conditional | Gemini explicitly says continuation is uncertain for the current year. Initially that useful caution was replaced by a generic fallback; it is now retained without changing its unknown status. |
| Clarity and conciseness | PARTIAL | PARTIAL | `Cite:` paragraphs repeat quotations in the explanation. The admission-route question is more cautious than necessary given the student's first-year B.Tech wording. Neither issue justifies inventing profile facts or rewriting the frozen output. |
| Practical usefulness | PARTIAL | PASS as a bounded policy guide | A student can identify the duration routes, promotion requirement, required documents and NSP route, then confirm current applicability with the provider. It remains a policy guide, not an eligibility decision. |

The overconfidence and missing-promotion problems improved in this actual fresh sample. The overcorrection identified here was real and reproducible. A full quality PASS is withheld because the original delivered continuation answer was incomplete and the prose remains unnecessarily long.

## Receipt and efficiency

[New task receipt](results/2026-11-01-gemini-postfix-receipt.json), [complete original trace/response](results/2026-11-01-gemini-postfix-observation.json), [unchanged-response revalidation](results/2026-11-01-gemini-postfix-revalidated.json), [one-shot runner](livePostFixGemini.js).

- **2 of 3 authorized requests attempted**, both HTTP 200: fresh `research_intent`, then fresh `evidence_answer`. **No retries, fallback requests, other providers, portal access or extra clarification. One request was left unused.**
- Existing configured model: **`gemini-3.5-flash-lite`**. Original tool/token/time limits were retained; the per-task model cap was lowered to 3. Attempts were persisted before transport; exclusive receipt creation prevents repeating this runner.
- Reported usage: intent **896 input / 502 output**, answer **3,459 input / 1,343 output**; total **4,355 input + 1,845 output = 6,200 tokens**. No monetary billing amount was returned.
- Core elapsed time **30.934 seconds**. Model adapter spans were **13.637 s + 14.212 s = 27.849 s**. The measured scheduled tool-event spans totalled **447 ms** and included event persistence; other setup/checkpoint/validation/trace time was not separately profiled. Browser latency is excluded.
- **5 scheduled tools, 2 passage reads**, 4 passages returned per read, answer context **14,158 / 16,000 characters**. Original validation: **4 accepted assessments, 1 rejected** (`DEPENDENCY_UNRESOLVED`). After local revalidation: **5 accepted, 0 rejected**, with both uncertain conclusions still unknown.

| Metric | Previous live run | This fresh live run |
| --- | ---: | ---: |
| Gemini attempts | 3 | 2 |
| Scheduled tools | 7 | 5 |
| Passage reads | 4 | 2 |
| Total reported tokens | 8,462 | 6,200 |
| Core elapsed time | 12.688 s | 30.934 s |
| Model-adapter spans | 8.314 s | 27.849 s |

There was less scheduled research work, but this sample was **slower**, with substantially longer model-request spans. Two samples do not establish a reliable latency, cost or production performance improvement.

## Tool trace

1. **Fresh intent:** extracted current UG, fourth year, renewal and three distinct anchored questions. No historical intent or applicant income/gender was supplied.
2. **`searchScholarships`:** considered degree and diploma variants within the frozen named-scheme pool. The broad diploma variant remains a relevance limitation, not a proven policy exclusion.
3. **`findGuidelinePassages` — diploma:** one bounded read. Its stale/uncertain results never support degree claims.
4. **`findGuidelinePassages` — degree:** one bounded read; duration, explicit promotion/forfeiture and renewal-document clauses reach the answer packet. There is no second continuation probe. The remaining menu offered a sole useful read, so no optional model decision call was spent.
5. **`evaluateMatches`:** shared deterministic evaluator; private matching stays unknown. No unrelated income/gender clarification interrupts the policy answer.
6. **`finishInvestigation` and fresh answer:** source revisions, hashes, offsets and quotation boundaries are checked. All requested policy topics are explained. The run stops normally within the existing limits.

These descriptions come from visible menu/state/tool events, not hidden model reasoning. The production service was reconstructed between persisted advancements. The hard-coded loopback evaluation database was `navigator_postfix_eval_20261101`; readback confirms **zero remaining synthetic runs and two retained quota charges**. Production records and previous evaluation databases/receipts were not modified.

## Confirmed correction and regression tests

`answerValidation.js` applied the positive-claim dependency rule to every row, including an explicitly unknown conclusion. In this real response, duration `c2` was unknown but had a valid quotation; `q0` cautiously stated uncertainty and cited promotion, while depending on `c2` and supported progression `q1`. Requiring `c2` to be positively supported before preserving this uncertain explanation was unnecessary and removed useful guidance.

The small correction permits a **cited, explicitly unknown, non-conflicting explanation** to retain a **cited, accepted, non-conflicting unknown premise**. It does not allow unknown premises to support positive or negative conclusions. Missing, rejected, uncited, conflicting, duplicate and cyclic dependencies still fail. All exact-source, scope, span, contradiction and deterministic-eligibility checks remain in force. There are no prompt, retrieval, budget, framework or orchestration changes in this task.

The answer-cache fingerprint version was advanced so an older partial cache lacking the discarded explanation cannot mask this correction. A regression reconstructs the exact same live input packet and verifies that its old cache key is no longer reused.

The same fresh response was revalidated locally; no new wording was generated and no further live request was needed to test this deterministic correction. No separate fresh generation after the local change is claimed.

- Focused baseline: **11 passed**.
- Focused dependency/answer regressions: **18 passed**, including the actual live failure, cache invalidation, retained cautious explanation, original-source proofs, unchanged unknown eligibility, positive/negative claim rejection and invalid-premise controls.
- Full Navigator suite: **271 passed**.
- Local MongoDB durability suite: **73 passed**, using scripted transports. Ownership, cancellation, persistence and quota tests remain intact.
- Browser checks: **2 passed**, at 390 and 1440 pixels. The retained uncertainty, promotion and documents appear in the preview, duration is accessible in full findings, the original promotion source opens, no overflow/JS errors occur and no inference POST is made. Browser responses are recorded fixtures, not a live browser-to-provider deployment.
- `git diff --check` passed. Historical response fixtures, scoring expectations and prior receipts remain unchanged. The historical **5/8** offline score is a separate earlier evaluation and was not rescored to inflate this sample.

## Remaining limitations and stop point

The recorded policy explanation is useful and appropriately qualified after revalidation. Verbosity, duplicated quotation text, cautious admission-route phrasing and the extra uncertain diploma variant remain limitations. They do not justify further architecture work under this focused validation request. Current-year policy/window verification and production latency remain unestablished. Work stops after the one confirmed dependency correction and its tests.
