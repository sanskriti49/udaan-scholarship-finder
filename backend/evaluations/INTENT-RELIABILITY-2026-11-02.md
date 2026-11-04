# Navigator intent reliability, 2 November 2026

**Assessment: PASS for the reproduced interpretation/recovery regression; WARNING for fresh end-to-end answer quality.** Three new Gemini HTTP requests were authorized and all three were used. No fresh answer-generation request remains available. This is not production certification.

## Confirmed cause

The second fresh request reproduced a real failure, even though Gemini returned HTTP 200 and `STOP`. Its renewal constraint quoted:

> received... in my first year... promoted to fourth year. Can I continue receiving it?

That is a synthesized combination of separate parts of the student's question, not an original contiguous quotation. `INTENT_SOURCE_MISMATCH` correctly rejected it before any catalogue tool ran. More prompting alone had not prevented recurrence. The avoidable problem was treating a completed, recoverable extraction failure as the end of research.

The exact original failure pasted by the user remains unavailable: the configured application database returned `ECONNREFUSED`, and the UI does not retain rejected model text. The new live response demonstrates this failure mechanism; it does not prove the original attempt contained the identical error.

Code inspection and adapter reproductions also confirmed a wire/local contract mismatch: the deliberately shallow provider schema admitted a singleton scheme array or numeric string while the strict local contract required a scalar scheme and integer. These were separate confirmed format failures, not the cause of request #2.

## Small corrections

- Decode only lossless wire forms: a singleton scalar wrapper for scheme/numeric fields; a canonical, safe integer decimal string for numeric fields; one complete JSON document optionally enclosed in a JSON fence/BOM. No units, textual-number guessing, ambiguous alternatives, incomplete JSON repair or source rewriting.
- Keep the strict typed validator and original-source anchor checks after decoding. Changed words, numbers, exclusions and noncontiguous/elided quotes still fail.
- Allow one corrective extraction after a completed response fails local intent validation. It receives the unchanged original user messages and safe diagnostic codes, never the rejected provider text. The correction is validated again before tools execute.
- Persist the correction at the existing LangGraph checkpoint, using the existing model node. A later advancement reserves its call normally. Crashed/ambiguous attempts, transport errors and repeated invalid output do not trigger further automatic inference. Quotas and cancellation still fence it.
- Keep the ordinary three-call run limit. A correction uses the optional research-decision slot, leaving the final call for the evidence answer; it does not enlarge the allowance. Smaller configured limits remain binding.
- Label an active correction in investigation progress and history. Terminal failures retain the saved-question recovery flow; opening a saved run does not start inference.

There is no production branch, lookup, question string or scholarship-name match specific to the reported example. The generic prompt, decoder and correction mechanism apply to all intents. Existing deterministic eligibility, policy quotation/hash/offset validation, source-dependent answer checks and API response contracts remain in place. Event action/diagnostic metadata is additive. No dependencies, agents or services were added.

## Fresh requests and boundaries

Provider: configured `gemini-3.5-flash-lite`, existing native adapter, durable Navigator with real isolated local MongoDB checkpoints and quotas. Catalogue/source content came from the frozen evaluation corpus dated 27 October 2026. No live scholarship portals, production writes or credentials in artifacts.

| Request | Purpose | Result | Reported input/output tokens | HTTP elapsed |
| --- | --- | --- | --- | --- |
| 1 | Diagnose actual native intent output | Valid; deliberately stopped after extraction | 1017 / 525 | 34.047 s |
| 2 | Fresh verification | Rejected elided source quote; zero tools | 1017 / 532 | 23.607 s |
| 3 | Correct the reproduced failure | Valid exact anchors; all three questions retained | 1200 / 583 | 2.570 s |

Total: **3/3 attempted HTTP requests**, no transport retries/fallbacks, **3234 input + 1640 output = 4874 reported tokens**. Previous live receipts were preserved byte-for-byte.

For request #3, the evaluation replayed the captured failed response #2 without network, then made one fresh corrective request through the checkpointed graph. It did not inject a valid intent or scripted answer. Its synthetic run counted the replay conservatively as a model call; the receipt separately records only the three real HTTP attempts. The isolated database quota counted four reservations across all phases, including this offline replay reservation.

The corrected renewal source anchor was exactly:

> Can I continue receiving it?

The study-year anchor was exactly `promoted to fourth year`. Duration, academic progression and documents remained separate questions. The original abbreviated quotation still fails validation unchanged.

The repair trace was:

1. Replay failed extraction; save one correction checkpoint.
2. Fresh corrective extraction; validate exact original anchors.
3. `searchScholarships`.
4. `findGuidelinePassages` for the diploma guideline.
5. `findGuidelinePassages` for the degree guideline.
6. `evaluateMatches`.
7. `finishInvestigation`.

That phase completed in 7.121 seconds with five tool calls, two passage-read calls and eight returned passages. It made **no new evidence-answer request**: the remaining task allowance was exhausted, and the evaluation run's lower model ceiling correctly produced `MODEL_LIMIT`. Its visible answer status was:

> The source-based explanation is unfinished. Available recorded checks and official excerpts are preserved below.

Accepted/rejected answer assertions were both zero; no fresh answer assertions were generated. This is a successful live correction/source-research check, not a full live student-answer PASS. The previous 12.7-second/four-read run included answer generation and is not comparable to this partial phase. No performance improvement is inferred.

## Regression verification

- **322 Navigator unit tests passed**, including actual failed/corrected output replays, native adapter wire representations, strict negative anchors, unrelated compound questions, policy evidence and answer safeguards.
- A focused offline test reproduces the real failed response and then replays the actual fresh correction. With a separately labelled scripted answer, the normal three-call graph accepts four verified assessments, cites duration/progression/documents, keeps continuation and full matching unknown, and rejects no assertions. This proves the remaining answer slot and validation path, not Gemini prose quality.
- **76 real local MongoDB durability tests passed** in isolated synthetic databases. New cases reconstruct between correction checkpoints, preserve budget for a cited final answer, fence an interrupted charged correction, enforce daily quota before inference, and erase pending private state on cancellation. Providers are scripted; this is not production database verification.
- **157 frontend unit tests passed**; ESLint and production build passed.
- **75 browser tests passed** against the production frontend bundle with mocked APIs, covering mobile/desktop input, progress, correction, clarification, saved recovery, sources, citations, results, empty/loading states, quotas and cancellation. Reopening an active correction makes no inference POST.
- The unchanged eight-case offline replay produced observations identical to the prior refinement report. The bounded historical usefulness classification remains **5/8**; graph completion is not counted as useful completion. Thin historical admission explanation and the altered historical renewal quote remain replay-output failures; absent part-time guidance remains a recorded-evidence/product limitation. No historical outputs or scoring expectations were changed.
- `git diff --check` passed; previous receipts and historical fixture/scorer files were unchanged.

## Remaining limits

Fresh end-to-end Gemini answer generation after this correction remains unverified because the approved three-request allowance was consumed diagnosing and correcting extraction. Strict validation can still reject a second invalid extraction; that leaves explicit recovery rather than silently searching on altered conditions. More complex requests may lose the optional research-decision call when correction consumes it. No current-year policy applicability or portal window was verified, and model reliability across arbitrary natural language cannot be established from these three requests.

Artifacts: [receipt](results/2026-11-02-intent-reliability-receipt.json), [diagnosis](results/2026-11-02-intent-reliability-diagnose.json), [fresh failure](results/2026-11-02-intent-reliability-verify.json), [fresh corrective request and trace](results/2026-11-02-intent-reliability-repair.json), [unchanged eight-case replay](results/2026-11-02-offline-after-intent-correction.json).

Receipt SHA-256: `6950020D44413C65F82AA0A81BC8E53BFA81607F1AF425C72E5FEEF17A4086FD`.
