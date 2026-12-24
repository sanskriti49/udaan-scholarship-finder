# Scholarship search

The search behind `/navigator`. It takes an applicant's details, checks them against every relevant scheme in the catalogue and returns structured results with evidence. It makes no language-model calls. Question research ([NAVIGATOR.md](NAVIGATOR.md)) is a separate graph at `/navigator/ask`.

## Graph

```text
understand → clarify → plan_search → retrieve × N → normalize → evaluate → rank
                                         ↑                          │
                                         └── widen (at most once) ──┘
```

| Node | What it does |
| --- | --- |
| `understand` | Merges the form with facts read from free text. The form wins, and any conflict is reported. |
| `clarify` | Interrupts once, only when neither education level nor home state is known. The question can be skipped. |
| `plan_search` | Builds separate lookups: home state, national, institutions, private and trusts, level, category, course, support and stated needs. |
| `retrieve` | One parallel branch per lookup, each with a timeout and one retry. A failed lookup becomes a warning. |
| `normalize` | Loads records and stored guidelines, derives criteria, then merges duplicates while keeping every source. |
| `evaluate` | Compares the applicant with each criterion: passed, failed or unknown. |
| `widen` | Runs broader lookups when fewer than five schemes fit. |
| `rank` | Orders by eligibility, fit, certainty, deadline, source and stated need. |

State is keyed by lookup, so a refined or resumed search reuses lookups that are unchanged and less than ten minutes old, and repeats only failed ones. Signed-in searches are checkpointed in `discovery_searches` for seven days (20 per account). Guest searches are not stored.

## Eligibility

- **Eligible**: the official conditions were read, a course level is stated, and every one is met.
- **Potentially eligible**: nothing conflicts, but something is unknown. Each unknown says whether the applicant or the provider is missing it.
- **Not eligible**: a stated condition conflicts with the applicant's details.

Missing information never causes a "not eligible". Limits keep their exact operator, so "below ₹2,00,000" and "up to ₹2,00,000" differ at exactly ₹2,00,000. Relaxations, preferences and alternatives joined by "or" are not treated as restrictions. The clause reader is `src/engine/eligibilityText.js`; ingestion uses the same reader.

## API

| Request | Purpose |
| --- | --- |
| `POST /api/navigator/discovery/searches` | Search as a guest or signed in: `{ applicant, goal?, skipClarification? }` |
| `GET /api/navigator/discovery/searches` | Your recent searches |
| `GET /api/navigator/discovery/searches/:id` | Open one |
| `POST /api/navigator/discovery/searches/:id/continue` | Answer, refine or resume |
| `DELETE /api/navigator/discovery/searches/:id` | Delete one |

Send `Accept: application/x-ndjson` to receive progress events followed by one `result` or `error` line. The input contract and every limit are in `src/agents/discovery/contracts.js`.

## Checks

```bash
npm test --prefix backend
npm run test:navigator:durable --prefix backend
```

`test/unit/discovery-catalogue-quality.test.js` fails if any of nine labelled applicants gets a wrong verdict on the frozen catalogue. To compare this graph with the question-research graph on the same applicants, point the comparison at a disposable MongoDB server. It creates and drops its own database.

```bash
MONGO_URI=mongodb://127.0.0.1:27017 npm run evaluate:discovery --prefix backend
```

The labels were written by hand before the reader was built, but the reader was then developed against this same catalogue. Treat the figures as a regression guard, not as accuracy on unseen schemes.
