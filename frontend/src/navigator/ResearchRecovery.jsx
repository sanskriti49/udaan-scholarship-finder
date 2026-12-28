import { BookOpen, ArrowRight } from 'lucide-react';
import { PaperReader, BoardCurator } from '../components/AnimatedIllustrations';

export default function ResearchRecovery({ hasEvidence, count, disabled, onRecover }) {
  const Actor = hasEvidence ? PaperReader : BoardCurator;
  return <section className="nv-recovery-pocket" aria-label="Another way forward">
    <div className="nv-recovery-art" aria-hidden="true"><Actor size={115} /></div>
    <div><span className="nv-recovery-stamp">{hasEvidence ? 'Saved so far' : 'Without AI'}</span><h3>{hasEvidence ? 'See what we’ve found so far' : 'Search without AI instead'}</h3>
      <p>{hasEvidence ? `We’ve read ${count} official ${count === 1 ? 'extract' : 'extracts'}. See a partial answer now, with the open points marked.` : 'We’ll match scholarships using the conditions we have on record. Some parts of your question may stay unanswered.'}</p>
      <button type="button" className="nv-button" disabled={disabled} onClick={onRecover}><BookOpen size={16} />{hasEvidence ? 'Show me what you have' : 'Search without AI'}<ArrowRight size={16} /></button>
    </div>
  </section>;
}
