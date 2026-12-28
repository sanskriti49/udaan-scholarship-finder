/** Plain-language facts for one finding. Nothing here decides eligibility; it only words what the run recorded. */
import { safeSourceUrl } from './contracts.js';
import { studentCondition, studentFindings } from './studentFindings.js';

const DAY = 86400000;
const shortDate = value => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export function deadlineFact(entry, now = Date.now()) {
  if (!entry.deadline) return { text: entry.status === 'closed' ? 'Closed for now' : 'Not announced', note: 'Check the official page', tone: entry.status === 'closed' ? 'closed' : 'unknown' };
  // Sources can disagree about a date, so one that has passed is not proof that applications are closed.
  if (entry.status === 'unknown' && Date.parse(entry.deadline) < now) return { text: 'Not confirmed', note: 'Official sources disagree', tone: 'unknown' };
  const days = Math.ceil((Date.parse(entry.deadline) - now) / DAY), text = shortDate(entry.deadline);
  if (entry.status === 'closed' || days < 0) return { text: `Closed on ${text}`, note: 'Look out for the next round', tone: 'closed' };
  return { text, note: days === 0 ? 'Last day today' : days === 1 ? '1 day left' : `${days} days left`, tone: days <= 14 ? 'soon' : 'open' };
}

/** Recorded rules are written for matching. These wordings are for reading. */
export function plainRule(text) {
  return String(text ?? '').replace(/^Quota categories: (.+)$/, 'Only for $1 students')
    .replace(/^(.+) permanent domicile required$/, 'Only for residents of $1')
    .replace(/^Annual family income ≤ (.+)$/, 'Family income up to $1 a year')
    .replace(/^Annual family income < (.+)$/, 'Family income below $1 a year');
}

const national = region => !region || /^all india$/i.test(region);
const tidy = text => text.replace(/^Confirm: /, '');

/**
 * Sorts an entry's conditions by what the student should do about them.
 * A condition we added from the profile that no rule mentions is not a problem to solve, so it is kept apart.
 */
export function findingLists(entry, requirements = []) {
  const about = id => requirements.find(item => item.id === id);
  if (!entry.answer) {
    const { supported = [], unresolved = [] } = entry.qualification ?? {};
    const labels = new Set((entry.retrieval?.conditions ?? []).map(item => item.label));
    const rules = supported.filter(text => !labels.has(text));
    return { fits: (rules.length ? rules : supported).map(text => ({ key: text, title: plainRule(text), evidence: [] })),
      concerns: [], check: unresolved.filter(text => !/^Some requested conditions/.test(text)).map(text => ({ key: text, title: tidy(text), evidence: [] })), silent: [] };
  }
  const findings = studentFindings(entry, requirements);
  const item = condition => ({ key: condition.requirementId, title: studentCondition(condition, requirements), text: condition.explanation, evidence: condition.evidence, status: condition.status });
  const silent = findings.unanswered.filter(condition => about(condition.requirementId)?.origin === 'profile');
  return {
    fits: findings.established.filter(condition => condition.status === 'supported').map(item),
    concerns: findings.established.filter(condition => condition.status === 'contradicted').map(item),
    check: [...findings.explained, ...findings.unanswered.filter(condition => !silent.includes(condition))].map(item),
    silent: silent.filter(condition => !(about(condition.requirementId).field === 'state' && national(entry.region))).map(condition => studentCondition(condition, requirements)),
  };
}

/** Why a scheme was left out, in the applicant's terms. */
export function ruledOutReasons(entry, requirements = []) {
  const conditions = entry.conditions.filter(condition => condition.status === 'mismatch');
  const reasons = conditions.map(condition => ({ requirement: requirements.find(item => item.id === condition.id),
    title: studentCondition(condition, requirements), rule: condition.ruleRequirements?.length ? condition.ruleRequirements.map(plainRule).join('; ') : null }));
  const recorded = (entry.qualification?.reasons ?? []).map(plainRule);
  return reasons.some(reason => reason.rule) ? reasons.filter(reason => reason.rule) : recorded.length ? recorded.map(rule => ({ title: null, rule })) : reasons;
}

const session = label => String(label ?? '').replace('-', '–');
/** Which academic session this listing is for, and whether that round is confirmed. */
export function sessionFact(entry, now = Date.now()) {
  const cycle = entry.cycle;
  if (!cycle) return entry.academicYear ? { text: session(entry.academicYear), note: null, tone: 'open' } : null;
  const known = session(cycle.session), current = session(cycle.currentSession);
  // A saved answer can be opened after its last date has passed.
  const phase = cycle.phase === 'open' && deadlineFact(entry, now).tone === 'closed' ? 'closed' : cycle.phase;
  return { open: { text: known, note: 'Open now', tone: 'open' }, upcoming: { text: known, note: 'Opens soon', tone: 'open' }, announced: { text: known, note: 'Dates not confirmed', tone: 'unknown' },
    closed: { text: known, note: 'Closed', tone: 'closed' }, previous: { text: `Last listed for ${known}`, note: `No ${current} notice found`, tone: 'closed' }, undated: { text: 'Not confirmed', note: `No ${current} notice found`, tone: 'unknown' } }[phase];
}

/** The scheme's own conditions, sorted by what the student should do about them. */
export function criteriaLists(criteria) {
  const of = status => criteria.filter(item => item.status === status).map(item => ({ key: `${item.field}:${item.requirement}`, title: plainRule(item.requirement), text: item.reason ?? null, evidence: [] }));
  return { fits: of('passed'), concerns: of('failed'), check: of('unknown'), silent: [] };
}

/** Says what the student will find behind the official link. */
export const linkText = (entry, closed) => closed ? 'Check for the next round' : entry.applyLink?.kind === 'portal' ? 'Go to the official portal' : 'Go to official application page';

export const officialLinks = entry => {
  const apply = safeSourceUrl(entry.applicationLink ?? entry.applyLink?.url), guide = safeSourceUrl(entry.guidelinesLink);
  return { apply, guide: guide && guide !== apply ? guide : null };
};
export const whereFact = entry => national(entry.region) ? 'All of India' : entry.region;
