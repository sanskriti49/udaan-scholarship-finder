# Navigator retrieval stabilization

## Evaluation design

The [frozen public catalogue](retrieval-catalogue-2026-12-11.json.gz) contains all 167 published non-legacy records returned by a read-only Atlas export and all 61 snapshots directly referenced by those records. SHA-256 is `7cbf422e1b52369c7565b1d82d18bb501d70862e102e903c2acde31617175811`. The archive contains catalogue and source fields. The evaluator inserts it into a fresh loopback MongoDB database and removes that database at exit.

The [case file](retrieval-stability-cases.json) defines 24 tuning, 48 held-out comparison and 16 confirmation queries, plus nine clause checks. Labels were written from catalogue records and public evidence independently of retrieval ranks. Some queries have several known relevant records. The relevance labels are reviewer judgments on this snapshot, without a second annotator or proof that every relevant match was labelled. Three ambiguous queries were retained for inspection and excluded from scoring. Exact historical closures can still be relevant research results, and programme status and qualification are evaluated separately. The exact name of an absent historical cycle is a no-match case.

The existing December 10 benchmark, fixtures and result file were kept. Its 39-record, 11-positive label set used different cases. Score changes across those two datasets do not measure a regression. The original and revised strategies were compared again on identical December 11 cases. Controlled search plans hold model query interpretation fixed.

## Relevance and ranking

The previous fixed cosine floor was applied to the vector list only. The original RRF then returned lexical candidates even if the vector list was empty. The lexical candidate pool includes policy-link and audience preferences and can contain records with zero lexical topical matches. With equal weights and rank constant 20, an incidental result appearing in both lists can beat a highly relevant result found mainly by one retriever. The issue is visible for Karnataka fisherman-family assistance (vector rank 1, original RRF rank 15) and Karnataka post-secondary disability support (rank 1 versus 18). Lexical evidence sometimes helps substantially, for example the general Hindi postgraduate query (vector rank 38, lexical rank 1).

The tuning fit compared the top eligible cosine with the difference between the top and median cosine. It enumerated adjacent score midpoints, maximizing negative rejection with at most 10% false rejection on topical tuning positives. The absolute feature chose `0.8323697327465882`, rejected 10/10 topical tuning negatives and retained 11/11 positives. The contrast feature rejected 2/9 scored negatives and lost 1/11 positives. Exact names bypass calibration. The calibrated gate can abstain only on a complete, current scan. Missing models, timeouts, partial backfills and concurrent source changes fall back to the existing search. An empty result uses Navigator's existing insufficient-evidence workflow.

The ranker comparison tested vector order, original unweighted RRF, weighted RRF with a 0.35 lexical vote, lexical depths 12 and 48, and rank constants 5 and 20. The final opt-in uses calibrated vector ranking for general discovery and guarded semantic augmentation for policy retrieval. The weighted-depth-48 candidate selected on tuning did not retain its advantage on the 48 comparison queries. Because that comparison informed the choice, the additional confirmation queries are reported separately with the cutoff and deployed ranking locked.

| Strategy | Recall@5 | Precision@5 | MRR | No-match rejection | Positive queries rejected |
| --- | ---: | ---: | ---: | ---: | ---: |
| Existing lexical | 64.4% | 18.8% | .610 | 2/13 | 0/33 |
| Original vector, fixed floor | 82.8% | 25.5% | .817 | 8/13 | 0/33 |
| Original equal-weight RRF | 72.7% | 22.4% | .693 | 2/13 | 0/33 |
| Calibrated equal-weight RRF | 72.7% | 22.4% | .693 | 12/13 | 0/33 |
| Calibrated weighted RRF, depth 48, k=20 | 79.8% | 24.8% | .745 | 12/13 | 0/33 |
| Calibrated weighted RRF, depth 12, k=20 | 82.8% | 25.5% | .758 | 12/13 | 0/33 |
| Calibrated weighted RRF, depth 12, k=5 | 84.3% | 26.1% | .802 | 12/13 | 0/33 |
| Calibrated vector, opt-in | 82.8% | 25.5% | .817 | 12/13 | 0/33 |

The calibrated gate still accepted a near-domain request for a hostel allowance for study on Mars. Admission is query-level and does not establish that every returned candidate is relevant. False rejection below the cutoff and drift after catalogue or embedding changes remain important deployment risks.

| Locked confirmation, 10 positives and 6 negatives | Recall@5 | Precision@5 | MRR | No-match rejection | Positive queries rejected |
| --- | ---: | ---: | ---: | ---: | ---: |
| Existing lexical | 55.0% | 14.0% | .544 | 1/6 | 0/10 |
| Calibrated vector, opt-in | 90.0% | 22.0% | .842 | 5/6 | 0/10 |

The confirmation false positive was a request for a postgraduate space tourism programme in Antarctica. Human review or a stronger relevance test is still needed for these semantically plausible requests. The adopted settings are an opt-in experiment. Keep the existing default while testing on a larger independently reviewed set and measuring on the intended deployment.

## Resource and load checks

Windows x64, Node 22, CPU inference and local MongoDB. Fresh benchmark processes measured the lexical phase before warming the encoder. RSS includes the evaluator and database client. It is a stage sample rather than an operating-system peak. Latencies exclude the LLM and HTTP transport.

| Revised benchmark stage | Measurement |
| --- | ---: |
| Lexical-only RSS after warm reads | 117 MiB |
| RSS after model initialization | 430 MiB |
| RSS after indexing 167 schemes | 459 MiB |
| RSS after full query run | 502 MiB |
| First lexical query | 63 ms |
| Model initialization from cache | 2.45 s |
| Indexing time and logical storage | 146.7 s and 1.52 MB |
| Lexical warm discovery p50 / p95 | 29.4 / 76.9 ms |
| Revised warm discovery p50 / p95 | 83.5 / 111.7 ms |
| Eight simultaneous lexical requests, p95 | 128 ms |
| Eight distinct uncached opt-in requests, p95 / fallback count | 348 ms / 1 |
| Same eight requests, p95 / fallback count | 325 ms / 0 |

On the same corpus, the original runtime sampled 432 MiB after model warm-up, 662 MiB after indexing and 751 MiB after the query workload. Original model initialization took 3.26 seconds and indexing took 106.2 seconds. Warm p50/p95 was 107/155 ms. The eight-request burst had 709 ms p95 with three lexical fallbacks. The RSS gap appeared after indexing, consistent with retained native allocations. The opt-in runtime disables the arena and memory pattern cache, shares one encoder per process, and caps the inference queue. Simultaneous lookups with identical metadata filters share one MongoDB read and hydrate records independently. Cache hits reuse only short-lived local query embeddings. Cold and concurrent latencies vary with host load. An earlier run under simultaneous test workloads saw five uncached and two cached fallbacks before shared catalogue reads were added. These results do not establish hosted concurrency limits. [ONNX session options](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.SessionOptions.html)

## Evidence and conclusions

The lexical selector found 3/9 gold clauses on the full snapshot. Both the original and revised hybrid evidence selectors found the same 5/9, including the degree and diploma duration clauses. All 36 quotes in each mode passed exact verification. Token windows address the demonstrated tail-truncation problem. This small set did not show an additional clause-hit increase over the previous hybrid selector. Separate answer checks cover conflicting evidence, dropped exceptions, missing evidence, expiry and numeric boundaries. The structured income guard now rejects an interpretation that cites an unrelated award amount as the household-income ceiling. The deterministic inclusive ceiling passes at the exact amount and fails one rupee above it. These checks use controlled interpretations and do not assess the accuracy of a live Gemini or Groq answer.

E5 uses the documented query and passage prefixes, attention-mask-aware mean pooling and unit normalization. The model and tokenizer assets are revision- and checksum-pinned. The real ONNX verification retained the last exception in a long multi-window input, and the last window ranked above the first for its question. Padding invariance was checked by comparing the short query embedded alone and next to long passages. The original 512-token truncation still applies to individual model inputs. Passage indexing splits longer inputs into validated, overlapping token windows and takes the best window score per original passage. The document and 64-passage budgets can still limit coverage. [E5 model card](https://huggingface.co/intfloat/multilingual-e5-small)

## Browser and regression verification

The built React application was exercised in Chromium with the actual Navigator HTTP routes, MongoDB scholarship queries and checkpoints, and scripted embeddings and model responses. The test covers disabled and enabled retrieval, resuming from a saved clarification, encoder failure with lexical fallback, showing a replacement source quote after a source update, and an empty plan with guidance to refine the question. The lower-level Mongo test checks concurrent lookup and reindexing, stale snapshot exclusion and retirement. The existing native MongoDB durability suite passed 80 scenarios. Three Redis-dependent cases, including the original BullMQ browser test, were skipped because a running Docker/Redis service was unavailable.

The pre-merge review passed all 85 durability and integration tests with zero skips using isolated Docker MongoDB 7 and Redis 7 containers. The backend and frontend suites passed 646 and 166 tests respectively. The review also verified startup with the flag unset and set to `false`, while rejecting any attempt to resolve the optional encoder or open the embeddings collection. The original ranking modes and data are retained for benchmark reproduction. The runtime flag selects only the calibrated opt-in policy.

## Reproduction

```bash
cd backend
node evaluations/retrievalStability.js --confirm=true --output=evaluations/results/local-stability.json
node evaluations/retrievalStability.js --runtime=original --output=evaluations/results/local-original-runtime.json
node evaluations/verifyRetrievalEncoder.js
```

Requires prepared optional E5 assets and MongoDB on loopback port 27017. Use `--port=<port>` for a different local port. An export can be regenerated with `node --env-file=.env evaluations/freezeRetrievalCatalogue.js <new-file.json.gz>`. A new export is a different corpus and must be labelled and versioned before comparing scores. The [revised raw report](results/2026-12-11-retrieval-stability.json) includes the per-query candidate lists and [original runtime figures](results/2026-12-11-retrieval-original-runtime.json) are measured in a separate process.
