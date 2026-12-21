import { queryTerms, normalizeRetrievalText, answerablePassage } from './passages.js';
import { evaluateResearchEligibility } from './researchEligibility.js';
import { normalizeState, STATE_ALIASES } from '../../engine/stateVocabulary.js';

// Expose requirements, not actual private values or the evaluator's internal trace.
export function ruleReasons(result) {
  return { supported: result.passedRules.map(rule => rule.required || rule.description).filter(Boolean).slice(0, 12),
    excluded: result.failedRules.map(rule => rule.required || rule.description).filter(Boolean).slice(0, 12),
    unresolved: result.unknownRules.map(rule => rule.required || rule.description).filter(Boolean).slice(0, 12) };
}

const KNOWN_REGIONS = new Set([...Object.keys(STATE_ALIASES), ...Object.values(STATE_ALIASES)]);

/** Detect clearly scoped education tiers from title text ONLY as an out-of-scope
 * guardrail (never as proof of positive eligibility). Returns null if ambiguous. */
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

/** Evaluate whether a scheme is compatible with the applicant's known education
 * level and geographic state. Distinguishes explicit mismatch from unknown data. */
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
const normOrg = org => String(org ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w && !ORG_STOP.has(w)).join(' ');

/** Canonical identity key that preserves degree vs diploma vs PG vs PhD variants. */
export function canonicalSchemeKey(scheme) {
  const org = normOrg(scheme.organization || scheme.provider);
  const rawTitle = String(scheme.officialTitle || scheme.title || '').normalize('NFKC').toLowerCase();
  const level = LEVEL_BUCKET(scheme.level) ?? inferredScopeFromTitle(rawTitle) ?? (/technical\s+degree/i.test(rawTitle) ? 'UG' : /technical\s+diploma/i.test(rawTitle) ? 'Diploma' : 'any');
  const core = rawTitle
    .replace(/\b20\d{2}(?:\s*[-/]\s*\d{2,4})?\b/g, ' ')
    .replace(/\b(?:aicte|ugc|nsp|pm-usp|central|sector|scheme|scholarship|scholarships|for|girl|girls|students|student|technical|degree|diploma|specially|abled|the|of|and|in|to|merit|based|welfare)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const isSpecific = core.length >= 4;
  return `${org}|${isSpecific ? core : rawTitle.replace(/[^a-z0-9]+/g, ' ').trim()}|${level}`;
}

/** Deduplicate cross-source variants of the SAME scheme (e.g., NSP vs AICTE
 * portal Pragati/Saksham/Swanath) while keeping Degree and Diploma strictly separate.
 * Retains alternate source references for provenance. */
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

export function qualifyCandidate(scheme, profile, coverage, citations = []) {
  const result = evaluateResearchEligibility(profile, scheme), reasons = ruleReasons(result);
  const scope = scopeCompatibility(scheme, profile);
  const conditions = coverage?.conditions ?? [];
  const contradictions = conditions.filter(item => item.status === 'mismatch').map(item => item.explanation || item.label);
  const supported = [...conditions.filter(item => item.status === 'match').map(item => item.label), ...reasons.supported];
  const unresolved = [...conditions.filter(item => item.status === 'unknown' && item.id !== 't0').map(item => `Confirm: ${item.label}`), ...reasons.unresolved];
  if (!coverage || !conditions.some(item => item.id !== 't0')) unresolved.push('Confirm that this scholarship addresses your request.');
  if (conditions.some(item => item.id === 't0' && item.status === 'unknown')) unresolved.push('Confirm that the scheme covers the requested funding purpose or subject.');
  if (!citations.length) unresolved.push('Check the official guideline for supporting conditions.');
  else if (!citations.some(answerablePassage)) unresolved.push('The saved excerpts do not establish eligibility conditions. Check the official guideline.');
  if (citations.some(item => item.extractionNeedsReview)) unresolved.push('The source text needs manual review.');
  const scopeReasons = [scope.levelStatus === 'incompatible' ? scope.levelReason : null, scope.regionStatus === 'incompatible' ? scope.regionReason : null].filter(Boolean);
  const excluded = result.status === 'failed' || contradictions.length > 0 || !scope.inScope;
  const applicantMissingFields = [...new Set(result.unknownRules.filter(rule => rule.field && rule.field !== 'eligibility' && profile[rule.field] == null).map(r => r.field))];
  const schemeRuleMissing = result.unknownRules.some(rule => rule.reason === 'criteria_not_recorded' || rule.field === 'eligibility') || scope.levelSource === 'missing';
  const hasUsableEvidence = citations.some(answerablePassage) || result.passedRules.length > 0 || result.failedRules.length > 0;
  const classification = excluded ? 'not_eligible'
    : !hasUsableEvidence ? 'insufficient_evidence'
      : applicantMissingFields.length > 0 || result.status !== 'passed' ? 'conditionally_eligible'
        : 'good_potential_match';
  return { status: excluded ? 'excluded' : unresolved.length || result.status !== 'passed' ? 'needs_verification' : 'supported',
    classification,
    scope,
    uncertaintyKind: excluded ? 'rule_contradicted' : applicantMissingFields.length > 0 ? 'applicant_info_missing' : schemeRuleMissing ? 'scheme_rule_missing' : null,
    applicantMissingFields,
    schemeRuleMissing,
    supported: [...new Set(supported)].slice(0, 24),
    unresolved: [...new Set(unresolved)].slice(0, 32),
    reasons: [...new Set([...scopeReasons, ...contradictions, ...(result.status === 'failed' ? reasons.excluded : [])])].slice(0, 24) };
}

// Lexicographic policy: no relevance score can revive a contradiction. Repository
// relevance order is the stable tie-breaker after independently supported conditions.
export function candidateRelevance(scheme, plan) {
  const words = new Set(normalizeRetrievalText([scheme.title, ...(scheme.fieldEvidence ?? []).map(ref => ref.quote)].join(' ')).match(/[\p{L}\p{N}]+/gu) || []);
  return plan.discovery.map(queryTerms).filter(terms => terms.some(term => words.has(term))).length;
}

export function matchingProfile(profile, plan) {
  // The legacy education rule has no distinction between enrollment and funded course.
  // In an explicitly cross-course request, keep that check unknown until the rule's
  // applicability is established; never rewrite the student's authorized profile.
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
    // A completed qualification cannot stand in for current admission when the
    // requested course's level/subject remains unestablished. Preserve a separate
    // explicit enrollment assertion and every independent authorized input.
    const priorOnly = !funding.length && fundingObjective
      && scoped.some(item => item.role === 'applicant_qualification' && matchesInput(item))
      && !scoped.some(item => item.role === 'applicant_current' && matchesInput(item));
    if (differentCourse || priorOnly) result = { ...result, [field]: null };
  }
  return result;
}

/** Interleave non-excluded candidates across distinct organizations so one
 * provider (e.g., AICTE) cannot monopolize the entire shortlist when other
 * equally researched providers exist. Never revives excluded candidates. */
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

export function prioritizeCandidates(cards) {
  const sorted = cards.filter(card => card.qualification.status !== 'excluded').sort((a, b) =>
    Number(a.research?.identityUnresolved ?? false) - Number(b.research?.identityUnresolved ?? false)
    ||
    // Lexicographic evidence opportunity, not a weighted eligibility score.
    // Inspect usable policy in the relevant geographic context, then the actual
    // funding subject. Incidental attribute matches cannot outweigh that subject.
    // Context only defers investigation: it never proves domicile or eligibility.
    Number(b.research?.evidenceAvailable ?? false) - Number(a.research?.evidenceAvailable ?? false)
    || Number((b.research?.contextAffinity ?? 1) > 0) - Number((a.research?.contextAffinity ?? 1) > 0)
    || (b.research?.subjectMatches ?? b.research?.topicMatches ?? 0) - (a.research?.subjectMatches ?? a.research?.topicMatches ?? 0)
    || (b.research?.addressable.length ?? 0) - (a.research?.addressable.length ?? 0)
    || (b.research?.recordedMatches ?? 0) - (a.research?.recordedMatches ?? 0)
    || (b.research?.contextAffinity ?? 0) - (a.research?.contextAffinity ?? 0)
    || b.relevance - a.relevance || b.retrieval.conditions.filter(c => c.status === 'match').length - a.retrieval.conditions.filter(c => c.status === 'match').length);
  // Keep evidence-bearing candidates ahead of non-evidence candidates, and
  // diversify across providers within each tier.
  const withEvidence = sorted.filter(c => c.research?.evidenceAvailable !== false);
  const withoutEvidence = sorted.filter(c => c.research?.evidenceAvailable === false);
  return [...diversifyByProvider(withEvidence), ...diversifyByProvider(withoutEvidence)];
}
