import { ArrowRight, BookOpen, Check, MessageSquareText, Search } from 'lucide-react';
import { ConfusedDetective } from '../components/AnimatedIllustrations';

export default function InterpretationRecovery({ code, message, reviewing, disabled, preparing, onReview, onBrowse }) {
  const rejected = ['MODEL_PROTOCOL', 'INVALID_RESEARCH_INTENT', 'PROVIDER_RESPONSE_INVALID'].includes(code);
  return <section className="nv-reset" aria-labelledby="nv-reset-title">
    <div className="nv-reset-intro">
      <div>
        <span className="nv-eyebrow">Your question is saved</span>
        <h2 id="nv-reset-title">Let’s give that another try.</h2>
        <p>{rejected ? 'We couldn’t be sure we understood your question, so we haven’t started looking.' : 'The AI service couldn’t finish reading your question, so we haven’t started looking.'} You can try again with the same question.</p>
      </div>
      <div className="nv-reset-art" aria-hidden="true"><ConfusedDetective size={140} /></div>
    </div>
    <div className="nv-reset-checkpoint" aria-label="Saved progress">
      <span><Check size={16} /> Question saved</span>
      <span><Search size={16} /> Search not started</span>
    </div>
    <div className="nv-next-options">
      <section className="nv-next-option is-primary">
        <MessageSquareText size={23} aria-hidden="true" />
        <h3>Try your question again</h3>
        <p>We’ll take you back with your question filled in. Adding a course or state can help.</p>
        <button className="nv-button" type="button" disabled={reviewing || disabled || preparing} onClick={onReview}>
          {reviewing ? 'Opening your question…' : 'Go back and try again'} <ArrowRight size={16} />
        </button>
      </section>
      <section className="nv-next-option">
        <BookOpen size={23} aria-hidden="true" />
        <h3>Just show me scholarships</h3>
        <p>See scholarships that match your words, without AI. The conditions in your question won’t be checked.</p>
        <button className="nv-button nv-button-paper" type="button" disabled={disabled || reviewing || preparing} onClick={onBrowse}>
          {preparing ? 'Looking…' : 'Search without AI'} <ArrowRight size={16} />
        </button>
      </section>
    </div>
    <details className="nv-reset-details">
      <summary>Why did this happen?</summary>
      <p>{message}</p>
    </details>
  </section>;
}
