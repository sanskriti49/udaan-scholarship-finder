import { queryTerms, normalizeRetrievalText, answerablePassage } from './passages.js';
import { evaluateResearchEligibility } from './researchEligibility.js';
import { normalizeState, STATE_ALIASES } from '../../engine/stateVocabulary.js';
import { asksForState } from './opportunityCheck.js';

export function ruleReasons(result) {
  return { supported: result.passedRules.map(rule => rule.required || rule.description).filter(Boolean).slice(0, 12),
    excluded: result.failedRules.map(rule => rule.required || rule.description).filter(Boolean).slice(0, 12),
    unresolved: result.unknownRules.map(rule => rule.required || rule.description).filter(Boolean).slice(0, 12) };
}

const KNOWN_REGIONS = new Set([...Object.keys(STATE_ALIASES), ...Object.values(STATE_ALIASES)]);

export function inferredScopeFromTitle(title) {
  const t = String(title ?? '');
  if (/\bpre[\s-]matric\b|\bclass\s*(?:1|2|3|4|5|6|7|8|9|10)\b|\bschool\s+students?\b/i.test(t)
    && !/\bpost[\s-]matric\b|\bcollege\b|\buniversity\b|\bunder\s*graduate\b/i.test(t)) return 'School';
  if (/\bpost[\s-]?doctoral\b|\bdoctoral\b|\b(?:jrf|srf|phd|ph\.d)\b/i.test(t)) return 'PhD';
  if (/\btechnical\s+diploma\b|\bpolytechnic\b|\biti\b|\bcraftsman\s+training\b|\bvocational\s+training\b/i.test(t)
    && !/\btechnical\s+degree\b|\bb\.?tech\b|\bdegree\b/i.test(t)) return 'Diploma';
  if (/\bpost[\s-]?graduate\b|\bnts-?pg\b|\bpg\s+scholarship\b|\bgate\s*\/\s*gpat\b|\bm\.?tech\b/i.test(t)
    && !/\bunder\s*graduate\b/i.test(t)) return 'PG';
  return null;
}

const LEVEL_BUCKET = value => {
  const v = String(value ?? '').trim().toLowerCase();
  if (['class 10', 'class 12', 'school'].includes(v)) return 'School';
  if (['diploma', 'iti', 'vocational'].includes(v)) return 'Diploma';
  if (['ug', 'undergraduate', 'b.tech', 'btech', 'b.e.', 'b.e'].includes(v)) return 'UG';
  if (['pg', 'postgraduate', 'm.tech', 'mtech'].includes(v)) return 'PG';
  if (['phd', 'doctoral', 'post-doctoral', 'postdoctoral'].includes(v)) return 'PhD';
  return null;
};

export function scopeCompatibility(scheme, profile = {}) {
  const applicantBucket = LEVEL_BUCKET(profile.educationLevel);
  const recordedLevel = LEVEL_BUCKET(scheme.level);
  const titleScope = recordedLevel ? null : inferredScopeFromTitle(scheme.title);
  const schemeBucket = recordedLevel ?? titleScope;

  let levelStatus = 'unknown';
  let levelReason = null;
  if (applicantBucket && schemeBucket) {
    if (applicantBucket === schemeBucket) {
      levelStatus = 'compatible';
    } else {
      levelStatus = 'incompatible';
      levelReason = `${recordedLevel ? 'Recorded' : 'Title indicates'} education level (${schemeBucket}) does not match applicant level (${applicantBucket}).`;
    }
  } else if (!schemeBucket) {
    levelReason = 'Scheme education level is not specified in recorded data.';
  }

  const applicantState = profile.state ? normalizeState(profile.state) : null;
  const schemeState = scheme.state ? normalizeState(scheme.state) : null;
  let regionStatus = 'unknown';
  let regionReason = null;
  if (!schemeState) {
    regionReason = 'Scheme geographic scope is not specified in recorded data.';
  } else if (schemeState === 'all india') {
    regionStatus = 'compatible';
  } else if (applicantState && KNOWN_REGIONS.has(schemeState)) {
    if (schemeState === applicantState) {
      regionStatus = 'compatible';
    } else {
      regionStatus = 'incompatible';
      regionReason = `Scheme is restricted to ${scheme.state}, which does not match applicant location (${profile.state}).`;
    }
  } else if (!applicantState && KNOWN_REGIONS.has(schemeState)) {
    regionReason = `Scheme is specific to ${scheme.state}; applicant domicile/state is not confirmed.`;
  }

  return {
    inScope: levelStatus !== 'incompatible' && regionStatus !== 'incompatible',
    levelStatus,
    levelReason,
    regionStatus,
    regionReason,
    schemeLevel: schemeBucket,
    levelSource: recordedLevel ? 'recorded' : titleScope ? 'title_guardrail' : 'missing',
  };
}

const ORG_STOP = new Set(['for', 'of', 'the', 'and', 'in']);
// Letters of every script count. Dropping non-Latin text would give every Kannada title the same key.
const words = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const normOrg = org => words(org).split(' ').filter(w => w && !ORG_STOP.has(w)).join(' ');

/** Who runs a scheme and which scheme it is, ignoring academic years and generic scholarship words. */
export function schemeIdentity(scheme) {
  const rawTitle = String(scheme.officialTitle || scheme.title || '').normalize('NFKC').toLowerCase();
  const level = LEVEL_BUCKET(scheme.level) ?? inferredScopeFromTitle(rawTitle) ?? (/technical\s+degree/i.test(rawTitle) ? 'UG' : /technical\s+diploma/i.test(rawTitle) ? 'Diploma' : 'any');
  const core = words(rawTitle
    .replace(/\b20\d{2}(?:\s*[-/]\s*\d{2,4})?\b/g, ' ')
    .replace(/\b(?:aicte|ugc|nsp|pm-usp|central|sector|scheme|scholarship|scholarships|for|girl|girls|students|student|technical|degree|diploma|specially|abled|the|of|and|in|to|merit|based|welfare)\b/g, ' '));
  return { provider: normOrg(scheme.organization || scheme.provider), core: core.length >= 4 ? core : words(rawTitle), level };
}

export function canonicalSchemeKey(scheme) {
  const { provider, core, level } = schemeIdentity(scheme);
  return `${provider}|${core}|${level}`;
}

/**
 * Portals list the same scheme more than once, and often only one listing carries dates. A listing
 * that says nothing about its session gives way to one that does, so a closed round cannot
 * reappear as "not dated yet".
 */
export function supersededListings(cards) {
  const dated = cards.filter(card => card.check && !['undated', 'previous'].includes(card.check.phase)).map(schemeIdentity);
  return new Set(cards.filter(card => ['undated', 'previous'].includes(card.check?.phase)).filter(card => {
    const own = schemeIdentity(card);
    return own.core && dated.some(other => other.provider === own.provider && other.core === own.core && (own.level === 'any' || own.level === other.level));
  }).map(card => card.schemeId));
}

export function deduplicateSchemes(cards) {
  const byKey = new Map();
  const score = card => (card.rulesCount ?? (card.qualification?.supported?.length || 0)) * 4
    + (card.level ? 3 : 0)
    + (card.evidenceCount ?? (card.research?.policyPassages || 0))
    + (card.authorityTier ? Math.max(0, 4 - card.authorityTier) : 0);

  for (const card of cards) {
    const key = canonicalSchemeKey(card);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...card, alternateSources: [...(card.alternateSources ?? [])] });
      continue;
    }
    const [winner, loser] = score(card) > score(existing) ? [card, existing] : [existing, card];
    const merged = {
      ...winner,
      alternateSources: [
        ...(winner.alternateSources ?? []),
        { schemeId: loser.schemeId, title: loser.title, organization: loser.organization, applicationLink: loser.applicationLink ?? null },
        ...(loser.alternateSources ?? []),
      ].filter((src, i, all) => all.findIndex(x => x.schemeId === src.schemeId) === i),
    };
    byKey.set(key, merged);
  }
  return [...byKey.values()];
}

/** A scheme region named in the question is a deliberate choice, so the applicant's home state never overrules it. Where they study or live is not such a choice. */

/** `check` is the reading of official wording and dates from `checkOpportunity`. */
export function qualifyCandidate(scheme, profile, coverage, citations = [], plan = null, check = null) {
  const result = evaluateResearchEligibility(profile, scheme), reasons = ruleReasons(result);
  const scope = scopeCompatibility(scheme, profile);
  const conditions = coverage?.conditions ?? [];
  const contradictions = conditions.filter(item => item.status === 'mismatch').map(item => item.explanation || item.label);
  const supported = [...conditions.filter(item => item.status === 'match').map(item => item.label), ...reasons.supported];
  const selecting = Boolean(check?.selecting);
  // When schemes are being chosen, the reading of official wording already covers the applicant's own details, so they are not listed a second time as open points.
  const settledElsewhere = new Set(selecting ? (plan?.requirements ?? []).filter(item => item.id !== 't0' && item.field !== 'question' && item.field !== 'other').map(item => item.id) : []);
  const unresolved = [...conditions.filter(item => item.status === 'unknown' && item.id !== 't0' && !settledElsewhere.has(item.id)).map(item => `Confirm: ${item.label}`), ...reasons.unresolved];
  if (!coverage || !conditions.some(item => item.id !== 't0')) unresolved.push('Confirm that this scholarship addresses your request.');
  if (conditions.some(item => item.id === 't0' && item.status === 'unknown')) unresolved.push('Confirm that the scheme covers the requested funding purpose or subject.');
  if (!citations.length) unresolved.push('Check the official guideline for supporting conditions.');
  else if (!citations.some(answerablePassage)) unresolved.push('The saved excerpts do not establish eligibility conditions. Check the official guideline.');
  if (scope.regionStatus === 'incompatible' && !asksForState(plan)) unresolved.unshift(`This scheme is recorded under ${scheme.state}, which is not your home state. Check whether applicants from other states are accepted.`);
  if (citations.some(item => item.extractionNeedsReview)) unresolved.push('The source text needs manual review.');
  const unmet = (check?.failed ?? []).map(item => `Official condition not met: ${item.requirement}`);
  const outdated = check?.heldBack ?? null;
  // Someone asking about one scheme by name still gets its answer, with the conflict spelled out.
  if (!selecting) unresolved.unshift(...unmet.map(text => text.replace('not met', 'you may not meet')));
  // Whatever was asked, an old edition is never shown without saying so.
  if (check && (selecting ? ['announced', 'undated'] : ['previous']).includes(check.cycle.phase)) unresolved.push(check.cycle.notice);
  if (check?.cycle.available && check.cycle.renewalOnly) unresolved.push('This round only accepts renewals, so you need to hold this scholarship already.');
  const scopeReasons = [scope.levelStatus === 'incompatible' ? scope.levelReason : null, outdated, ...(selecting ? unmet : [])].filter(Boolean);
  const excluded = result.status === 'failed' || contradictions.length > 0 || scopeReasons.length > 0;
  const applicantMissingFields = [...new Set(result.unknownRules.filter(rule => rule.field && rule.field !== 'eligibility' && profile[rule.field] == null).map(r => r.field))];
  const schemeRuleMissing = result.unknownRules.some(rule => rule.reason === 'criteria_not_recorded' || rule.field === 'eligibility') || scope.levelSource === 'missing';
  const hasUsableEvidence = citations.some(answerablePassage) || result.passedRules.length > 0 || result.failedRules.length > 0;
  const classification = excluded ? 'not_eligible'
    : !hasUsableEvidence ? 'insufficient_evidence'
      : applicantMissingFields.length > 0 || result.status !== 'passed' ? 'conditionally_eligible'
        : 'good_potential_match';
  return { status: excluded ? 'excluded' : unresolved.length || result.status !== 'passed' || selecting && coverage?.status !== 'match' ? 'needs_verification' : 'supported',
    ...(selecting && excluded ? { roundOnly: Boolean(outdated) && !unmet.length && scope.levelStatus !== 'incompatible' && result.status !== 'failed' && !contradictions.length } : {}),
    classification,
    scope,
    uncertaintyKind: excluded ? 'rule_contradicted' : applicantMissingFields.length > 0 ? 'applicant_info_missing' : schemeRuleMissing ? 'scheme_rule_missing' : null,
    applicantMissingFields,
    schemeRuleMissing,
    supported: [...new Set(supported)].slice(0, 24),
    unresolved: [...new Set(unresolved)].slice(0, 32),
    reasons: [...new Set([...scopeReasons, ...contradictions, ...(result.status === 'failed' ? reasons.excluded : [])])].slice(0, 24) };
}

export function candidateRelevance(scheme, plan) {
  const words = new Set(normalizeRetrievalText([scheme.title, ...(scheme.fieldEvidence ?? []).map(ref => ref.quote)].join(' ')).match(/[\p{L}\p{N}]+/gu) || []);
  return plan.discovery.map(queryTerms).filter(terms => terms.some(term => words.has(term))).length;
}

export function matchingProfile(profile, plan) {
  let result = profile;
  const requirements = plan?.requirements ?? [];
  const fundingObjective = requirements.some(item => item.id === 't0' || (item.role === 'funding' && item.operator === 'include'
    && ['educationLevel', 'stream', 'other'].includes(item.field)));
  const normalized = value => String(value).normalize('NFKC').trim().toLowerCase();
  for (const field of ['educationLevel', 'stream']) {
    const scoped = requirements.filter(item => item.field === field);
    const funding = scoped.filter(item => item.role === 'funding' && item.operator === 'include');
    const matchesInput = item => item.operator === 'include' && (Array.isArray(item.value) ? item.value : [item.value]).some(value => normalized(value) === normalized(profile[field]));
    const differentCourse = funding.length && !funding.some(matchesInput)
      && scoped.some(item => ['applicant_current', 'applicant_qualification'].includes(item.role));
    const priorOnly = !funding.length && fundingObjective
      && scoped.some(item => item.role === 'applicant_qualification' && matchesInput(item))
      && !scoped.some(item => item.role === 'applicant_current' && matchesInput(item));
    if (differentCourse || priorOnly) result = { ...result, [field]: null };
  }
  return result;
}

export function diversifyByProvider(cards) {
  const byOrg = new Map();
  for (const card of cards) {
    const key = String(card.organization || card.provider || card.schemeId).trim().toLowerCase();
    if (!byOrg.has(key)) byOrg.set(key, []);
    byOrg.get(key).push(card);
  }
  const queues = [...byOrg.values()];
  const result = [];
  for (let depth = 0; queues.some(queue => depth < queue.length); depth++) {
    for (const queue of queues) {
      if (depth < queue.length) result.push(queue[depth]);
    }
  }
  return result;
}

/** Conditions from the applicant's own details that a scheme's recorded rules already meet. */
const profileMatches = card => (card.retrieval?.conditions ?? []).filter(item => item.origin === 'profile' && item.status === 'match').length;
const outsideRegion = card => Number((card.retrieval?.conditions ?? []).some(item => item.origin === 'profile') && card.qualification.scope?.regionStatus === 'incompatible');

/** 1 when a scheme is kept for a group the applicant has not said they belong to. Such schemes are read after the ones already known to fit. */
const reservedFor = card => Number(Boolean(card.check?.reserved));
const ROUND_ORDER = { open: 0, upcoming: 1, announced: 2, undated: 3, closed: 4, previous: 5 };
const roundOrder = card => ROUND_ORDER[card.check?.phase] ?? 0;
export function prioritizeCandidates(cards) {
  return cards.filter(card => card.qualification.status !== 'excluded').sort((a, b) =>
    Number(a.research?.identityUnresolved ?? false) - Number(b.research?.identityUnresolved ?? false)
    ||
    reservedFor(a) - reservedFor(b)
    ||
    Number(b.research?.evidenceAvailable ?? false) - Number(a.research?.evidenceAvailable ?? false)
    || (b.check?.fit ?? 0) - (a.check?.fit ?? 0)
    || Number((b.research?.contextAffinity ?? 1) > 0) - Number((a.research?.contextAffinity ?? 1) > 0)
    || roundOrder(a) - roundOrder(b)
    || (b.research?.subjectMatches ?? b.research?.topicMatches ?? 0) - (a.research?.subjectMatches ?? a.research?.topicMatches ?? 0)
    || outsideRegion(a) - outsideRegion(b)
    || profileMatches(b) - profileMatches(a)
    || (b.research?.addressable.length ?? 0) - (a.research?.addressable.length ?? 0)
    || (b.research?.recordedMatches ?? 0) - (a.research?.recordedMatches ?? 0)
    || (b.research?.contextAffinity ?? 0) - (a.research?.contextAffinity ?? 0)
    || b.relevance - a.relevance || b.retrieval.conditions.filter(c => c.status === 'match').length - a.retrieval.conditions.filter(c => c.status === 'match').length);
}
