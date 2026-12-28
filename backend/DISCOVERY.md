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
| `understand` | Merges the form, facts read from free text and the saved profile, in that order of trust. Conflicts and assumptions are reported. |
| `clarify` | Interrupts once, only when neither education level nor home state is known. The question can be skipped. |
| `plan_search` | Builds separate lookups: home state, national, institutions, private and trusts, level, category, course, support and stated needs. |
| `retrieve` | One parallel branch per lookup, each with a timeout and one retry. A failed lookup becomes a warning. |
| `normalize` | Loads records and stored guidelines, derives criteria, then merges duplicates while keeping every source. |
| `evaluate` | Compares the applicant with each criterion: passed, failed or unknown. |
| `widen` | Runs broader lookups when fewer than five schemes fit. |
| `rank` | Decides which schemes are put forward, then orders them: direct fits first, then schemes that hang on an unstated group, then what was held back and why. |

State is keyed by lookup, so a refined or resumed search reuses lookups that are unchanged and less than ten minutes old, and repeats only failed ones. Signed-in searches are checkpointed in `discovery_searches` for seven days (20 per account). Guest searches are not stored.

## Eligibility

- **Eligible**: the official conditions were read, a course level is stated, and every one is met.
- **Potentially eligible**: nothing conflicts, but something is unknown. Each unknown says whether the applicant or the provider is missing it.
- **Not eligible**: a stated condition conflicts with the applicant's details.

Missing information never causes a "not eligible". Limits keep their exact operator, so "below ₹2,00,000" and "up to ₹2,00,000" differ at exactly ₹2,00,000. Relaxations, preferences and alternatives joined by "or" are not treated as restrictions. The clause reader is `src/engine/eligibilityText.js`; ingestion uses the same reader.

## Session, links and what is put forward

Shared by this search and by question research:

- `src/engine/academicCycle.js` works out the current session from the clock (sessions start in June, IST) and places each scheme: `open`, `upcoming`, `announced` (this session, dates unknown), `undated`, `closed` or `previous`. An edition named in a title counts as evidence of its session.
- `src/engine/officialLink.js` picks the application link. Institute and staff sign-ins and PDFs are never offered as one, and the page a record was read from is reported with its date.
- `selectResult` in `ranking.js` puts a scheme forward only when nothing rules the applicant out, it is available this session, and something beyond its name fits. Everything else carries a `heldBack` reason: `not_eligible`, `closed`, `older_edition`, `not_confirmed` or `too_little_known`.

A saved search whose last dates have passed is reported as `outdated` and run again instead of being shown.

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

`test/unit/opportunity-regression.test.js` replays a reported failure, and a range of other students, through both Navigator surfaces on the frozen catalogue. `test/durable/opportunity-mongo.test.mjs` repeats it against MongoDB.

`test/unit/discovery-catalogue-quality.test.js` fails if any of nine labelled applicants gets a wrong verdict on the frozen catalogue. To compare this graph with the question-research graph on the same applicants, point the comparison at a disposable MongoDB server. It creates and drops its own database.

```bash
MONGO_URI=mongodb://127.0.0.1:27017 npm run evaluate:discovery --prefix backend
```

The labels were written by hand before the reader was built, but the reader was then developed against this same catalogue. Treat the figures as a regression guard, not as accuracy on unseen schemes.

## Catalogue view

`src/catalogue` builds a read-only view of the published schemes in memory, used by the list, search, suggestions, featured and saved endpoints. It never edits a scholarship.

- **One scheme, one card.** `schemeFamilies.js` groups entries that differ only by department, category, level or course, and folds in another official site's listing of the same scheme. Every version keeps its own id, rules and link in `listing.family.versions`. Only conditions shared by every version appear in `family.shared`.
- **Source and link.** `listing.source` is where the details were read and when. `listing.action` is `apply` only for a real application page, otherwise `portal`. `find` carries the official name when a site lists many schemes on one page.
- **Search.** `catalogueSearch.js` reads a query as facts (level, course, category, gender, state, benefit), tolerates small typing mistakes and drops schemes that contradict it. It is rule based and makes no model call. The response's `searchReading` says how the query was read.
- **Freshness.** The view checks for changed records every minute and rebuilds hourly. If it cannot be built, the endpoints return the stored records as before.

## Dead link check

`src/links` opens every official link of the published schemes once a day, starting two minutes after the server does, with the crawler's own rules: robots.txt, a pause between requests to one site, and no redirects away from the official sites. Pages are not downloaded, only their status is read.

- A link is **gone** when it answers 404 or 410 on two checks at least 20 hours apart. One good answer brings it back. Timeouts, certificate errors, 403 and 5xx answers are unclear and change nothing. They are tried again after six hours.
- Results are kept in the `linkchecks` collection, so a restart does not start over. Scholarship records are never changed.
- `goneLinks.js` holds the current list. `applicationLink` and `verificationSource` pass over gone links, so the list, the details window and both Navigator modes use the next official page. If none is left, they offer the site's front page and the name to search for.
- A page that answers 200 but only says "not found" is not detected.
- `/api/health` shows the last run under `linkChecker`. `ENABLE_LINK_CHECK=false` turns it off, and so does `ENABLE_CRAWLER=false`.
