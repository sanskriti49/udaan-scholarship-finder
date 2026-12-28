const UNBACKED = 'We couldn’t back up part of the answer with the official text, so we left it out.';
const UNREADABLE = 'The AI sent back an answer we couldn’t use. What we’d already checked is saved.';
const PROVIDER = 'The AI service didn’t reply properly. What we’d already checked is saved.';
const REASONS = {
  TARGET_UNCONFIRMED: 'These are related schemes, not the one you asked about. Its rules may be different, so your question about it is still open.',
  INSUFFICIENT_EVIDENCE: 'The official text we have doesn’t say enough to answer this.',
  SOURCE_COVERAGE_GAP: 'We don’t have the right official text for this yet. That’s a gap on our side and doesn’t mean you’re not eligible.',
  EVIDENCE_GAPS: 'The official text we have doesn’t answer everything. Each scholarship below shows what’s still open.',
  MODEL_LIMIT: 'We reached the limit for one question before finishing.',
  NOT_REQUESTED: 'You chose to search without AI.',
  PROVIDER_QUOTA: 'The AI service reached its limit while writing this up. What we’d already checked is saved.',
  QUOTA_EXHAUSTED: 'Today’s limit was reached. What we’d already checked is saved.',
  CONTEXT_LIMIT: 'There was too much official text to go through in one answer. You can read the sources yourself below.',
  ANSWER_INTERRUPTED: 'We were interrupted while writing this up. What we’d already checked is below.',
  PARTIAL_VALIDATION: 'Some points couldn’t be backed up by the official text, so we left them out.',
  PROVIDER_TIMEOUT: 'The AI service took too long to reply. What we’d already checked is saved.',
  PROVIDER_UNAVAILABLE: 'We couldn’t reach the AI service. What we’d already checked is saved.',
  ...Object.fromEntries(['PROVIDER_AUTH', 'PROVIDER_REQUEST_REJECTED', 'PROVIDER_RESPONSE_INVALID', 'MODEL_PROTOCOL'].map(code => [code, PROVIDER])),
  ...Object.fromEntries(['MALFORMED_ANSWER', 'EMPTY_ANSWER', 'INVALID_ANSWER_SCHEMA'].map(code => [code, UNREADABLE])),
  ...Object.fromEntries(['QUOTE_BOUNDARY', 'QUOTE_NOT_FOUND', 'EVIDENCE_MISSING', 'EVIDENCE_MISMATCH', 'UNSUPPORTED_CONCLUSION', 'INVALID_ASSESSMENT_SCHEMA', 'UNKNOWN_SCHEME', 'UNKNOWN_REQUIREMENT', 'CONTRADICTORY_ASSESSMENTS', 'DEPENDENCY_UNRESOLVED', 'DEPENDENCY_INVALID', 'INVALID_EVIDENCE_ANSWER'].map(code => [code, UNBACKED])),
};

/** Why an answer is only partly complete. The exact check that failed stays under technical details. */
export function AnswerNotice({ answer }) {
  if (!answer) return null;
  const reasonText = REASONS[answer.reason];
  return <section className="nv-status-note" aria-label="About this answer">
    <strong>{answer.status === 'answered' ? 'We answered from official text' : answer.acceptedAssessments > 0 ? 'We answered part of your question' : 'The main question is still open'}</strong>
    <p>{reasonText ?? answer.message}</p>
    {answer.status === 'partial' && <p><a href="#nv-saved-findings">See what we did find</a></p>}
    {(answer.diagnostics?.length > 0 || answer.cacheHit) && <details><summary>Technical details</summary>{answer.cacheHit && <p>We reused an earlier answer to the same question. The sources haven’t changed since.</p>}<ul>{answer.diagnostics?.map((d, i) => <li key={i}><code>{d.code}</code>{d.requirementId ? ` · ${d.requirementId}` : ''}{d.index != null ? ` · point ${d.index + 1}` : ''}</li>)}</ul></details>}
  </section>;
}
