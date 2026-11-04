# Navigator interpretation recovery, 2 November 2026

The reported Pragati renewal question stopped before catalogue research. The screenshot's exact error message is emitted for `INTENT_SOURCE_MISMATCH`: an AI-authored request anchor did not match its referenced user message. This is an interpretation failure, not a scholarship eligibility finding.

The original failing model fragment is not retained in the screenshot or local runs. A read-only attempt to inspect the configured database returned `ECONNREFUSED`. Its exact substitution/formatting difference therefore remains unknown. No live Gemini requests were made; all previous evaluation receipts are unchanged.

## Reproduced problem and correction

With the reported question, a question label/anchor of `What academic conditions apply?` was rejected because the original contains `What academic conditions apply, and what documents do I need for renewal?`. A rewritten label and a verbatim anchor were insufficiently distinguished in the extractor instructions.

The prompt now distinguishes the two, explains compound clauses, and explicitly forbids expanding a pronoun such as `it` inside a source quote. Validation can recover a unique whitespace-equivalent original substring. For question anchors only, it can also remove an added terminal question mark when the unchanged words end at an original comma, semicolon, question mark or message ending. The stored anchor is always the exact original slice.

Changed words/numbers, omitted negation, internal punctuation changes, partial-word matches, truncation before additional clause text, ambiguous matches and incorrect message ownership still fail closed. For example, expanding `Can I continue receiving it?` to `Can I continue receiving the scholarship?` is rejected. Policy quotation validation, source hashes, spans, deterministic eligibility, request allowances and automatic-retry behavior are unchanged.

An offline graph replay uses the reported question and a deliberately scripted intent with the compound punctuation error, plus the unchanged previous answer response and frozen source corpus. All three renewal questions reach cited findings, with continuation and full eligibility still unknown. This proves execution/provenance behavior; it does not measure fresh Gemini comprehension or current policy applicability. Historical evaluation responses and scoring expectations were not edited.

## Interface

The interpretation-error state now shows a concise explanation, small existing illustration, saved-question status and two separate recovery choices. It explains that catalogue browsing will not check the question's conditions. The empty progress rail and duplicate generic recovery links are omitted in this state. Diagnostic wording remains behind a disclosure.

The investigation uses one main panel, with activity history below it and compact artwork in other research states. Review and retry preserves and focuses the exact question in the editor without calling AI. A cancelled investigation cannot display stale interpretation-retry controls.

## Verification

- Navigator unit suite: 275 passed, including four new interpretation/graph regressions.
- Frontend unit suite: 156 passed.
- Real local MongoDB durability suite: 73 passed, isolated synthetic databases and scripted providers.
- ESLint and production build passed.
- Browser suite: 63 passed, including mobile/desktop recovery, no implicit inference, cancellation, preserved editor content and focus, quotas, source drawers and other investigation states. Final desktop/mobile screenshots were inspected.

The full browser run exposed an older named-result test expecting a hidden-findings badge even though its fixture now has exactly three findings, all visible. Its assertion now checks all three visible findings, the important institution condition, and absence of the unnecessary badge; no product behavior or evaluation answers were changed for that test.

Fresh Gemini confirmation of this prompt revision remains unperformed. Genuinely rewritten or untraceable anchors can still stop safely and offer explicit recovery. Existing failed attempts are preserved; a new explicit research attempt is needed to exercise the revised extractor.

The follow-up [generic intent and experience review](NAVIGATOR-GENERIC-REVIEW-2026-11-02.md) removes the question-specific prompt example, broadens formatting coverage and regression scenarios, tightens numeric-token boundaries, and reviews the full Navigator flow.
