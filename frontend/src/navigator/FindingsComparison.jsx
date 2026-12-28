import { Check, CircleHelp, Columns3, X, BookOpen } from 'lucide-react';
import { findingGroup } from './researchSummary.js';
import { studentCondition, studentFindings } from './studentFindings.js';
import { FIELDS } from './contracts';
import { deadlineFact } from './findingFacts.js';

const labels = { promising: 'Looks promising', unconfirmed: 'Needs checking', concern: 'May not fit', excluded: 'Doesn’t fit' };
const statuses = { supported: 'Fits', contradicted: 'Conflicts', unknown: 'To check' };

export default function FindingsComparison({ entries, requirements, onInspect, onClose, panelRef }) {
  const conditions = new Map();
  for (const entry of entries) {
    for (const condition of [...(entry.retrieval?.conditions ?? []), ...(entry.answer?.conditions ?? [])]) {
      const id = condition.requirementId ?? condition.id;
      if (id && !conditions.has(id)) conditions.set(id, studentCondition({ ...condition, requirementId: id }, requirements));
    }
  }
  return <section className="nv-comparison" ref={panelRef} tabIndex={-1} aria-label="Compare selected scholarships">
    <header><div><h2><Columns3 size={22} aria-hidden="true" /> Compare scholarships</h2></div><button type="button" className="nv-close-comparison" onClick={onClose} aria-label="Close comparison"><X size={23} /></button></header>
    {!conditions.size && <p className="nv-comparison-footnote">We haven’t checked individual conditions for these. Read the official text before you decide.</p>}
    <div className="nv-comparison-scroll" tabIndex={0} role="region" aria-label="Scholarship conditions comparison; scroll horizontally on small screens">
      <table><caption className="nv-sr">Fitting one condition doesn’t mean you’re eligible. “To check” means we don’t know yet.</caption><thead><tr><th scope="col">What matters</th>{entries.map(entry => <th scope="col" key={entry.schemeId}><span className={`nv-comparison-status is-${findingGroup(entry)}`}>{labels[findingGroup(entry)]}</span><span className="nv-comparison-title">{entry.title}</span>{(entry.stale || entry.sourceChecks?.some(check => check.status === 'changed')) && <small>The rules may have changed.</small>}</th>)}</tr></thead>
        <tbody>{[...conditions].map(([id, label]) => <tr key={id}><th scope="row">{label}</th>{entries.map(entry => {
          const finding = entry.answer?.conditions.find(item => item.requirementId === id);
          const condition = finding?.status === 'unknown' || studentFindings(entry).established.includes(finding) ? finding : undefined;
          const status = condition?.status ?? 'unknown';
          const Icon = status === 'supported' ? Check : status === 'contradicted' ? X : CircleHelp;
          return <td key={entry.schemeId} className={`nv-comparison-cell is-${status}`}><strong><Icon size={16} />{statuses[status]}</strong>
            {condition ? <details><summary>What we know</summary><p>{condition.explanation}</p>{condition.basis === 'recorded_check' && <small>From the rules we have on record.</small>}{condition.evidence.map((proof, index) => {
              const citation = entry.citations.find(item => item.id === proof.evidenceId);
              return citation && <button type="button" key={proof.evidenceId + index} className="nv-proof-button" onClick={() => onInspect(entry, citation)}><BookOpen size={13} />Read source</button>;
            })}</details> : <p>The text we read doesn’t say.</p>}
          </td>;
        })}</tr>)}
        <tr><th scope="row">You could get</th>{entries.map(entry => <td key={entry.schemeId}>{entry.benefit?.text ?? 'Not stated'}</td>)}</tr>
        <tr><th scope="row">Last date</th>{entries.map(entry => { const last = deadlineFact(entry); return <td key={entry.schemeId}>{last.text}<br /><small>{last.note}</small></td>; })}</tr>
        <tr><th scope="row">Official text</th>{entries.map(entry => <td key={entry.schemeId}>{entry.citations.map((citation,index)=><button type="button" key={citation.id} className="nv-proof-button" onClick={()=>onInspect(entry,citation)}><BookOpen size={13} />Read source {index+1}</button>)}</td>)}</tr>
        <tr><th scope="row">Before applying</th>{entries.map(entry => <td key={entry.schemeId}>{findingGroup(entry) === 'excluded' ? entry.qualification?.reasons[0] || 'One of its rules doesn’t match your details.' : findingGroup(entry) === 'concern' ? 'One of its rules may go against your details. Check that first.' : entry.matching.missingFields.length ? `We still need your: ${entry.matching.missingFields.map(field => FIELDS[field].label).join(', ')}.` : 'Check anything marked “To check”, and that applications are open.'}{entry.sourceChecks?.some(check => check.status === 'changed') && <p>The official page has changed, so read the current rules.</p>}</td>)}</tr>
        </tbody></table>
    </div>
  </section>;
}
