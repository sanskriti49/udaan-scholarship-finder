# Navigator hybrid retrieval evaluation

## Protocol

The catalogue contains 39 actual scholarships from the committed official Navigator captures and the NSP ingestion replay. The evidence corpus contains 25 immutable snapshots. Recorded Navigator records keep their real IDs. Replay-only distractors use stable IDs based on the existing scheme key. Where a title occurs in both datasets, the Navigator record takes precedence. The eligibility and status check uses the fixed clock in the case file.

The [case file](retrieval-cases.json) was written from the source captures before the baseline ran. It includes 11 positively labelled discovery queries, two negatives and one ambiguous query without a single gold programme. Six separate queries have a gold clause substring tied to a real scholarship ID. The labelled IDs reflect specific examples of relevant schemes. Where another unjudged scheme is relevant, precision based on these labels understates the broader task.

All modes use the production Mongo repository and the same explicit plan constraints. The external model's intent decisions are held fixed. Vector-only means cosine ranking for topical queries and policy passages while retaining publication, metadata, exact-name and citation safeguards. Hybrid applies reciprocal rank fusion to discovery and allows one extra semantic passage under the existing evidence coverage rules. Ranking parameters were fixed before running the model on these cases. There is no tuning split because there was no parameter fit. Running this suite repeatedly after tuning to its misses would make it a development set.

Recall and precision are macro-averaged over the 11 positives. MRR is truncated at 10. The negatives are reported separately and the ambiguous candidate list is retained. Evidence hit rate measures the presence of the labelled clause in the four-passage packet. Citation integrity checks every quote against its source text hash and span. The end-to-end check uses real tools through matching and finishing on a recorded closed programme with an ineligible profile. It does not call Gemini or Groq, or measure open-ended answer quality.

Latency includes the repository call and semantic inference for discovery. Evidence latency also includes scholarship and snapshot reads, windowing and packet selection. Each variant warms on one pass and reports nearest-rank p50/p95 from the next three passes. Index timing is measured after cold model initialization and storage uses logical BSON bytes, separate from MongoDB's compression and cache.

## Baseline observations

- Named Bengali-region and technical-degree programme lookups both put the expected entity first.
- The women's engineering funding and SC income queries returned their labelled scholarships in eighth place. The ONGC OBC query missed the labelled scheme in the top ten.
- The bounded catalogue search returned candidates for the unrelated bicycle query. An absent explicitly named award correctly returned no matches.
- Three of six gold clauses appeared in the evidence packet. The evidence path already uses section roles, synonym matching, protected restrictions and bounded coverage, so meaningful gains require finding useful clauses beyond those mechanisms.

## Matched results

Windows x64, Node 22.22, loopback MongoDB Community 8.3, Intel i5-1135G7 CPU. The [raw report](results/2026-12-10-hybrid-retrieval.json) includes each labelled case, IDs, timings, citation checks and indexing counts.

| Measure | Existing lexical and structured | Vector only | Hybrid |
| --- | ---: | ---: | ---: |
| Recall@5 | 72.7% | 100% | 90.9% |
| Recall@10 | 90.9% | 100% | 100% |
| Precision@5 using labelled IDs | 14.5% | 20.0% | 18.2% |
| MRR@10 | 0.553 | 0.886 | 0.745 |
| Gold evidence clauses in packet | 3/6 | 3/6 | 4/6 |
| Exact citation checks passed | 24/24 | 10/10 | 24/24 |
| Negatives that returned candidates | 1/2 | 0/2 | 1/2 |
| Discovery p50/p95 | 11.6 / 17.4 ms | 24.7 / 47.1 ms | 25.1 / 37.3 ms |
| Evidence p50/p95 | 12.8 / 47.6 ms | 22.3 / 67.5 ms | 24.6 / 52.8 ms |

Cold initialization from the verified model cache took 2.19 seconds. Indexing took 25.68 seconds for 39 scholarships, encoded into 447,833 logical BSON bytes. The process RSS immediately after indexing was 654 MiB, including Node, the model and the benchmark. This is one resident-memory sample. There were no recorded semantic fallback events.

Hybrid moved technical-degree Pragati from eighth to fourth for women's engineering funding, and the Central Sector SC programme from eighth to third for the income query. It recovered the diploma award amount while retaining the hostel income clause that vector-only missed. The ONGC OBC scheme reached ninth in hybrid compared with second in vector-only, showing how votes from less specific lexical matches can pull a semantic hit down. Both lexical and hybrid modes returned unrelated candidates for the bicycle query. The Hindi diploma case already ranked first in the baseline.

Both existing and hybrid tools excluded the ineligible Pragati applicant, preserved the recorded closed status and accepted both selected citations. This is a single scripted end-to-end tool check. The benchmark does not establish model-generated answer quality, behaviour across Indian languages, production latency or full-catalogue recall. Keep the existing path as the default. The small corpus and measured memory footprint warrant opt-in use on a host with adequate headroom.

## Implementation map

| Area | Files |
| --- | --- |
| MongoDB vector persistence and background indexing | `src/agents/navigator/semanticIndex.js`, `semanticRuntime.js` |
| Embedding and rank fusion | `src/agents/navigator/semanticModel.js`, `semanticRanking.js`, `semantic-runtime/embed.js`, optional runtime manifest and lockfile |
| Existing Navigator integration | `src/agents/navigator/mongoRepository.js`, `passages.js`, `researchTools.js`, `runtime.js` |
| Setup and evaluation | `src/scripts/indexNavigatorEmbeddings.js`, `package.json`, `evaluations/retrievalBenchmark.js`, `evaluations/retrieval-cases.json`, the raw report |
| Regression coverage | `test/unit/navigator-semantic.test.js`, `test/durable/navigator-semantic.test.mjs`, `test/runNavigatorDurableTests.mjs` |
| Documentation | Repository `README.md`, `NAVIGATOR.md`, this report |

Paths in the table are relative to `backend/` unless indicated otherwise.
