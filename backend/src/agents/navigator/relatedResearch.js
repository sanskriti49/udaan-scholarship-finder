import { queryTerms, normalizeRetrievalText } from './passages.js';

// Titles guide discovery only. Eligibility still needs a policy clause: a
// minority-labelled programme does not itself establish the student's coverage.
const backgroundMention = (card, item) => {
  const words = new Set(normalizeRetrievalText(card.title ?? '').match(/[\p{L}\p{N}]+/gu) ?? []);
  return card.research?.textMatches?.includes(item.id)
    || queryTerms([].concat(item.value).join(' ')).some(term => words.has(term))
    || item.field === 'religion' && (words.has('minority') || words.has('minorities'));
};

/** Related discovery retains applicant facts, funding needs and all exclusions.
 * Questions/policy assumptions about a named award are not transferable evidence
 * requirements for another programme. Original requirement IDs remain stable. */
export function relatedRetrieval(plan) {
  if (!plan?.targets?.some(target => target.operator === 'include')) return null;
  const requirements = plan.requirements.filter(item => item.operator === 'exclude'
    || item.field !== 'question' && item.id !== 't0' && !['scholarship', 'investigate', 'preference'].includes(item.role));
  const topics = requirements.filter(item => item.operator === 'include' && ['stream', 'religion', 'category', 'other'].includes(item.field))
    .flatMap(item => Array.isArray(item.value) ? item.value : [item.value]).filter(value => typeof value === 'string');
  if (!requirements.length || !topics.length) return null;
  // Search vocabulary, not an assertion of minority status or eligibility.
  if (requirements.some(item => item.field === 'religion' && item.operator === 'include')) topics.push('religious minority community');
  return { ...plan, relatedDiscovery: true, requirements, targets: plan.targets.filter(target => target.operator === 'exclude'),
    discovery: [...new Set(topics)], queries: [...new Set([...topics, ...requirements.map(item => `${item.field} ${[].concat(item.value ?? []).join(' ')}`)])] };
}

/** Admit relevant policy for investigation, including community schemes whose
 * course coverage is still unknown. No textual mention establishes eligibility. */
export function relatedOpportunity(card, plan) {
  if (!card.research?.evidenceAvailable && !card.sourceRoles?.length) return false;
  const background = plan.requirements.filter(item => item.operator === 'include' && item.role === 'applicant_current'
    && ['religion', 'category'].includes(item.field));
  if (background.some(item => backgroundMention(card, item))) return true;
  const objectives = plan.requirements.filter(item => item.operator === 'include' && ['stream', 'other'].includes(item.field)
    && (!item.role || ['funding', 'applicant_current'].includes(item.role)));
  if (objectives.length) {
    const words = new Set(normalizeRetrievalText(`${card.title ?? ''} ${card.research?.policyPreview?.quote ?? ''}`).match(/[\p{L}\p{N}]+/gu) ?? []);
    return objectives.some(item => card.research?.textMatches?.includes(item.id)
      || queryTerms([].concat(item.value).join(' ')).some(term => words.has(term)));
  }
  return card.research?.evidenceAvailable && card.relevance > 0;
}

/** Prefer policy that mentions both the requested purpose and stated community.
 * These are retrieval hints only: a mention can be a restriction or exception,
 * so each retained condition still requires its own source-based assessment. */
export function rankRelatedCandidates(cards, plan) {
  const purpose = plan.requirements.filter(item => item.operator === 'include' && ['stream', 'other'].includes(item.field)
    && (!item.role || ['funding', 'applicant_current'].includes(item.role)));
  const background = plan.requirements.filter(item => item.operator === 'include' && item.role === 'applicant_current'
    && ['religion', 'category', 'gender'].includes(item.field));
  const mentions = (card, items) => items.filter(item => card.research?.textMatches?.includes(item.id)).length;
  const audience = card => background.filter(item => backgroundMention(card, item)).length;
  return cards.sort((a, b) => Number(b.research?.evidenceAvailable ?? false) - Number(a.research?.evidenceAvailable ?? false)
    || Number((b.research?.contextAffinity ?? 1) > 0) - Number((a.research?.contextAffinity ?? 1) > 0)
    || audience(b) - audience(a)
    || mentions(b, purpose) - mentions(a, purpose));
}

export function relatedQuery(plan) {
  return relatedRetrieval(plan)?.discovery.join(' ').slice(0, 300) ?? null;
}
