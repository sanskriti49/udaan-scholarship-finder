import { ArrowRight, BookOpen, Check, MessageSquareText, Search } from 'lucide-react';
import { ConfusedDetective } from '../components/AnimatedIllustrations';

export default function InterpretationRecovery({ code, message, reviewing, disabled, preparing, onReview, onBrowse }) {
  const rejected = ['MODEL_PROTOCOL', 'INVALID_RESEARCH_INTENT', 'PROVIDER_RESPONSE_INVALID'].includes(code);
  return <section className="nv-reset" aria-labelledby="nv-reset-title">
    <div className="nv-reset-intro">
      <div>
        <span className="nv-eyebrow">YOUR QUESTION IS SAFE</span>
        <h2 id="nv-reset-title">Let’s give that another try.</h2>
        <p>{rejected ? 'The AI’s interpretation didn’t pass our checks, so research hasn’t started.' : 'The AI service couldn’t finish reading your question, so research hasn’t started.'} You can retry with the same question.</p>
      </div>
      <div className="nv-reset-art" aria-hidden="true"><ConfusedDetective size={140} /></div>
    </div>
    <div className="nv-reset-checkpoint" aria-label="Saved progress">
      <span><Check size={16} /> Question saved</span>
      <span><Search size={16} /> Sources not searched</span>
    </div>
    <div className="nv-next-options">
      <section className="nv-next-option is-primary">
        <MessageSquareText size={23} aria-hidden="true" />
        <h3>Pick up your question</h3>
        <p>Open it in the editor, then press Start research. You don’t need to rewrite it.</p>
        <button className="nv-button" type="button" disabled={reviewing || disabled || preparing} onClick={onReview}>
          {reviewing ? 'Opening your question…' : 'Review and retry'} <ArrowRight size={16} />
        </button>
        <small>Opening the editor makes no AI request.</small>
      </section>
      <section className="nv-next-option">
        <BookOpen size={23} aria-hidden="true" />
        <h3>Explore the catalogue</h3>
        <p>Browse saved scholarships without AI. The conditions in your question won’t be checked.</p>
        <button className="nv-button nv-button-paper" type="button" disabled={disabled || reviewing || preparing} onClick={onBrowse}>
          {preparing ? 'Opening catalogue notes…' : 'Search catalogue without AI'} <ArrowRight size={16} />
        </button>
        <small>Uses catalogue information, not an AI answer.</small>
      </section>
    </div>
    <details className="nv-reset-details">
      <summary>Why did this pause?</summary>
      <p>{message}</p>
    </details>
  </section>;
}
