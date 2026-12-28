import { candidateStatus, FIELDS } from './contracts.js';

export function findingGroup(entry) {
  if (candidateStatus(entry) === 'excluded') return 'excluded';
  if (entry.answer?.concern || entry.answer?.conditions.some(item => item.status === 'contradicted')) return 'concern';
  if (entry.answer?.fundingRelevance === 'contradicted') return 'concern';
  if (entry.answer?.fundingRelevance === 'unknown') return 'unconfirmed';
  if (candidateStatus(entry) === 'supported') return 'promising';
  const supported = entry.answer?.conditions.some(item => item.status === 'supported'
    && (item.basis === 'recorded_check' || (item.basis === 'source_interpretation' && item.evidence.length > 0)));
  return supported ? 'promising' : 'unconfirmed';
}

export const FINDING_GROUPS = {
  promising: { label: 'Options with supporting findings', description: 'These have some support for your request. Check the remaining conditions before applying.' },
  unconfirmed: { label: 'Options still being investigated', description: 'The available information has not established a suitable match. These are possibilities to check, not recommendations.' },
  concern: { label: 'Options with an eligibility concern', description: 'A source suggests a condition may conflict with your request. These are kept separate from promising options.' },
  excluded: { label: 'Options that do not fit', description: 'A recorded requirement conflicts with the information used for this investigation.' },
};
const order = Object.keys(FINDING_GROUPS);
export const hasSourceFindings = entry => entry.answer?.conditions.some(item => item.basis === 'source_interpretation' && item.evidence.length > 0) ?? false;
export function researchSummary(plan) {
  const entries = [...plan.entries].sort((a, b) => order.indexOf(findingGroup(a)) - order.indexOf(findingGroup(b))
    || (findingGroup(a) === 'unconfirmed' ? Number(hasSourceFindings(b)) - Number(hasSourceFindings(a)) : 0));
  const counts = Object.fromEntries(order.map(group => [group, entries.filter(entry => findingGroup(entry) === group).length]));
  const retained = entries.flatMap(entry => entry.answer?.conditions ?? [])
    .filter(item => item.status !== 'unknown' && (item.basis === 'recorded_check' || item.evidence.length > 0));
  const supportedFindingsCount = entries.flatMap(entry => entry.answer?.conditions ?? [])
    .filter(item => item.status === 'supported' && (item.basis === 'recorded_check' || item.evidence.length > 0)).length;
  const schemesWithSupportCount = entries.filter(entry => findingGroup(entry) !== 'excluded'
    && (entry.answer?.conditions ?? []).some(item => item.status === 'supported'
      && (item.basis === 'recorded_check' || item.evidence.length > 0))).length;
  const relevant = entries.filter(entry => ['promising', 'unconfirmed'].includes(findingGroup(entry)));
  const missing = new Map();
  for (const entry of relevant) for (const field of entry.matching?.missingFields ?? []) {
    if (FIELDS[field] && !plan.providedFields?.includes(field)) missing.set(field, (missing.get(field) ?? 0) + 1);
  }
  const nextField = [...missing].sort((a, b) => b[1] - a[1])[0]?.[0];
  const useful = entries.some(hasSourceFindings);
  const alternatives = entries.length > 0 && entries.every(entry => entry.relationship === 'alternative');
  const n = counts.promising, open = counts.unconfirmed, leads = plan.leads?.length ?? 0;
  const personal = Object.keys(plan.applicant?.sources ?? {}).length > 0;
  const heading = plan.intent?.status === 'needs_clarification' ? 'We need one thing cleared up'
    : alternatives ? 'We couldn’t confirm that scheme, but here are similar ones'
      : n ? `${n} ${n === 1 ? 'scholarship looks' : 'scholarships look'} promising${personal ? ' for you' : ''}`
        : !entries.length && leads ? `${leads} current ${leads === 1 ? 'scheme' : 'schemes'} to check on the official site`
        : counts.concern || counts.excluded || useful ? 'Nothing clearly fits yet, but here’s why'
          : entries.length ? 'We found some possibilities to check' : 'We couldn’t find a match this time';
  const message = alternatives ? 'These are different schemes that match what you told us. Each one has its own conditions, so check those before applying.'
    : n ? `${n === 1 ? 'You match' : 'For each one, you match'} at least one official condition, and nothing we read rules you out.${open ? ` ${open} more ${open === 1 ? 'needs' : 'need'} checking.` : ''} The provider makes the final decision, so check the open points before you apply.`
      : counts.concern || counts.excluded || useful ? 'See below for what fits, what doesn’t and what still needs checking.'
        : !entries.length && leads ? 'Nothing rules you out so far, but the official text we have is too short to confirm that you qualify. Closed rounds and older editions are listed separately.'
        : entries.length ? 'They’re related to your question, but the official text doesn’t say enough to tell if you qualify.'
          : 'Nothing we have on record fits this question. That doesn’t mean there’s no scholarship for you.';
  return { entries, counts, heading, message, retainedCount: retained.length, supportedFindingsCount, schemesWithSupportCount, nextField: nextField ? FIELDS[nextField].label : null };
}
