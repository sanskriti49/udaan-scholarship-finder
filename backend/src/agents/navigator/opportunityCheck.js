/**
 * Checks one catalogue record against one applicant and today's date, using the same reading of
 * official wording as scholarship search. The rule engine only sees structured rules; many
 * records state who they are for in the title or the guideline alone.
 */
import { assessCycle } from '../../engine/academicCycle.js';
import { assessEligibility } from '../../engine/eligibilityAssessment.js';
import { deriveCriteria } from '../../engine/eligibilityCriteria.js';
import { applicationLink } from '../../engine/officialLink.js';
import { readProfile } from '../discovery/applicant.js';
import { dependsOn, selectResult } from '../discovery/ranking.js';
import { describeAmount } from '../discovery/records.js';

export const asksForState = plan => (plan?.requirements ?? []).some(item => item.field === 'state' && item.origin !== 'profile' && item.operator === 'include' && !['applicant_domicile', 'applicant_residence', 'applicant_schooling', 'applicant_current', 'funding_location', 'investigate'].includes(item.role));
/** Schemes are being chosen for this applicant, so one that cannot be used is left out rather than explained. */
export const isSelecting = plan => Boolean(plan?.seeking || plan?.open);

const HELD_BACK = {
	too_little_known: 'The official text Udaan has does not say who this scheme is for, so it was not put forward.',
};
/** `thorough` is false until the saved guideline has been looked for, because a bare title says too little to judge. */
export function checkOpportunity(scheme, profile, plan, { now = new Date(), snapshot = null, thorough = true } = {}) {
	const { studyState, age } = plan?.facts ?? {};
	const applicant = { ...readProfile(profile), ...(studyState ? { studyState } : {}), ...(age ? { age } : {}) };
	const derived = deriveCriteria(scheme, snapshot), assessment = assessEligibility(applicant, derived, scheme), cycle = assessCycle(scheme, now);
	const failed = assessment.checks.filter(item => item.status === 'failed' && !(item.field === 'state' && asksForState(plan)));
	const selecting = isSelecting(plan), currentOnly = plan?.seeking ? plan.currentOnly : Boolean(plan?.open);
	const { reason } = selectResult({ cycle: currentOnly ? cycle : { ...cycle, available: true, phase: 'open' } }, { ...assessment, status: failed.length ? 'ineligible' : assessment.status === 'ineligible' ? 'needs_info' : assessment.status }, { openNow: plan?.openNow });
	const heldBack = !selecting || !reason || reason === 'not_eligible' || reason === 'too_little_known' && !thorough ? null : HELD_BACK[reason] ?? cycle.notice;
	return { cycle, assessment, failed, selecting, heldBack, reserved: dependsOn(assessment, cycle).length > 0 };
}

/** What a saved answer may show: each condition and whether it is met, never the applicant's own values. */
export const publicCriteria = ({ assessment }) => assessment.checks.slice(0, 14).map(({ field, name, requirement, status, reason }) => ({ field, name, requirement: String(requirement).slice(0, 400), status, ...(status === 'unknown' && reason ? { reason: String(reason).slice(0, 300) } : {}) }));

/** A current scheme whose full conditions could not be read. It is worth a look, and says so. */
export function leadOf(scheme, check) {
	const { phase, session, currentSession, notice, renewalOnly } = check.cycle, amount = describeAmount(scheme);
	return { cycle: { phase, session, currentSession, notice, renewalOnly }, criteria: publicCriteria(check), applyLink: applicationLink(scheme), benefit: amount ? { text: amount.display, basis: amount.basis, frequency: amount.frequency ?? null } : null };
}
