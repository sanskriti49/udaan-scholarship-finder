# Navigator generic intent and experience review, 2 November 2026

## Production diff audit

The earlier recovery patch included an extractor-prompt example copied from the reported question. That example is now removed. No added production branch matches AICTE Pragati, a scholarship ID, the reported question, its course/year wording, or another fixed question string. Example-specific text remains in regression fixtures and historical evaluation records.

The request-anchor validator operates on the referenced user message, character spans, whitespace, punctuation boundaries and intact numeric tokens. It contains no scholarship/topic keywords. Existing generic policy topics such as duration, renewal, documents and progression continue guiding evidence retrieval across schemes; unrecognized questions retain the general research path. These topic checks do not determine personal eligibility.

LangGraph execution, provider envelopes, API schemas, six-question/message-size limits, tool/model budgets, deterministic eligibility evaluation, source quotation validation, hashes, evidence offsets and privacy controls are unchanged by this refinement. No dependencies, services or provider calls were added.

## Generic correction

- Question labels may paraphrase or resolve references; their source anchors must trace to unchanged original user text. The prompt distinguishes these responsibilities without a worked scholarship/question example.
- Unique whitespace-equivalent anchors are restored to the exact original source slice.
- Question-only terminal punctuation repair accepts a unique original clause/line ending. It handles short questions, sentence marks, Unicode marks and line-separated questions, with no arbitrary minimum word count.
- Numeric-token boundaries are checked even for literal substring anchors. Grouped amounts, decimal values, year ranges, percentages and numeric fragments cannot be shortened merely because a comma or period resembles a clause boundary.
- Changed words, omitted negations/exclusions, internal punctuation changes, joined noncontiguous fragments, ambiguous recovered matches and wrong message ownership remain rejected. No fuzzy synonym matching or semantic source-quote repair is used.
- Invalid extraction still stops before catalogue research. Recovery preserves the question and requires an explicit new research action; catalogue browsing remains a separately explained choice.

Representative offline reproductions use fictional arts bursaries, research travel grants, hostel aid, equipment support and merit questions. A paraphrased label such as “What amount does the bursary provide?” can use the original anchor “how much support is available”. Replacing words inside that anchor fails. “Can I apply?” can recover a unique original “Can I apply;” clause. An anchor ending at “fees of 500” inside “fees of 500,000” now fails instead of treating the numeric comma as punctuation repair.

Tests also cover three independent subquestions, numbered lists, a 40-combination punctuation/line-ending matrix, ordered corrections, exact income, exclusions and partial profiles. Two unrelated compound requests execute the existing graph with scripted providers; all questions survive, research begins within the existing budgets, and missing policy proof produces no positive answer. These are offline execution/provenance tests, not fresh model-understanding measurements.

## Full experience review

| Area | Resulting behavior |
| --- | --- |
| Input | Editable starters and the compass remain; smaller mobile heading, preserved drafts, working composer focus and privacy/opt-in text. |
| Progress | Compact scene, recorded stages and activity history below the work panel; current activity announced politely to assistive technology. No invented completion percentage. |
| Loading | Saved findings say they are opening and do not imply an answer already exists or start inference. |
| Clarification | Consistent paper/green panel; optional unknowns and skip preserved. “Add a detail” focuses the context controls, with blank values and sharing still opt-in. |
| Results | Existing supported/unknown/restricted distinctions retained; all four filter choices visible in a two-column mobile layout. Unresolved conditions and current-year caveats remain visible. |
| Citations | The full recorded page range appears on source buttons and in the drawer. Original quotation text remains intact in the DOM while PDF line wrapping reflows for reading; keyboard focus, Escape and return focus remain functional. |
| Empty states | A page with no investigation offers a direct route to asking a question. A saved unfinished investigation links back to its own research. |
| Errors | Compact recoverable state, exact saved question, distinct retry/catalogue choices and expandable diagnostics. No silent validation bypass or automatic model retry. |
| Responsive/accessibility | Reviewed at 390px and 1440px, including reduced motion, overflow, focus, drawer size and touch controls. Static route-announcement headings no longer show a browser focus box; interactive focus indicators remain. |

## Validation and limits

The regression commands are `node --test test/unit/navigator-*.test.js`, the local MongoDB durability suite, frontend `npm test`, ESLint, a production Vite build, and `npx playwright test navigator.spec.mjs`.

- Navigator suite: **308 passed**, including **33 new generic-anchor tests**, the punctuation matrix and two unrelated graph journeys.
- Real local MongoDB: **73 passed** with isolated synthetic data/scripted providers. The final intent/semantic-discovery subset also passed **5/5** after numeric-boundary refinements.
- Frontend unit suite: **156 passed**.
- Browser suite: **73 passed** at mobile/desktop sizes. After the last clarification-field alignment and quote-reflow changes, the two full walkthroughs and two page-range checks passed again (**4/4**), with final screenshots inspected.
- ESLint: zero warnings/errors. Production build and `git diff --check` passed.
- Previous live receipt hashes, historical source fixtures and old scoring expectations remain unchanged.

There were zero live Gemini requests. Every previous live receipt remains unchanged. Any future live verification requires approval for each request, as requested by the user. No live scholarship portals or production writes were used.

Source anchoring proves text fidelity/ownership, not arbitrary semantic entailment. Fresh model behavior is unverified in this task. Ambiguous or untraceable extraction can still stop safely; no claim is made that every natural-language request will succeed. Existing bounds still apply, with invalid overflow rejected rather than silently discarded. Historical model responses, source fixtures and evaluation expectations were not rewritten.
