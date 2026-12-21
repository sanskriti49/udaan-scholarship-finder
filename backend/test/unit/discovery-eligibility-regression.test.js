import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEligibility } from '../../src/engine/ruleEvaluator.js';
import { normalizeCriterionValue } from '../../src/engine/criterionVocabulary.js';
import { qualifyCandidate, prioritizeCandidates, diversifyByProvider } from '../../src/agents/navigator/candidateQualification.js';
import { levelFromTitle } from '../../src/pipeline/core/extract.js';
import { researchSummary } from '../../../frontend/src/navigator/researchSummary.js';

const pragatiDegree = {
  _id: 'a1',
  title: 'AICTE - Pragati Scholarship Scheme For Girl Students (Technical Degree)',
  organization: 'All India Council For Technical Education',
  level: 'UG',
  state: 'All India',
  eligibility: { gender: 'Female', familyIncome: { max: 800000, operator: 'LTE' } },
  rules: [
    { id: 'lvl', field: 'educationLevel', operator: 'EQ', targetValue: 'UG' },
    { id: 'gen', field: 'gender', operator: 'EQ', targetValue: 'Female' },
    { id: 'inc', field: 'familyIncome', operator: 'LTE', targetValue: 800000 },
  ],
};

const pragatiDiploma = {
  _id: 'a2',
  title: 'AICTE - Pragati Scholarship Scheme For Girl Students (Technical Diploma)',
  organization: 'All India Council For Technical Education',
  level: 'Diploma',
  state: 'All India',
  eligibility: { gender: 'Female', familyIncome: { max: 800000, operator: 'LTE' } },
  rules: [
    { id: 'lvl', field: 'educationLevel', operator: 'EQ', targetValue: 'Diploma' },
    { id: 'gen', field: 'gender', operator: 'EQ', targetValue: 'Female' },
    { id: 'inc', field: 'familyIncome', operator: 'LTE', targetValue: 800000 },
  ],
};

const sakshamDegree = {
  _id: 'a3',
  title: 'AICTE - Saksham Scholarship Scheme For Specially Abled Student (Technical Degree)',
  organization: 'All India Council For Technical Education',
  level: 'UG',
  state: 'All India',
  eligibility: { disabilityRequired: true, familyIncome: { max: 800000, operator: 'LTE' } },
  rules: [
    { id: 'lvl', field: 'educationLevel', operator: 'EQ', targetValue: 'UG' },
    { id: 'dis', field: 'hasDisability', operator: 'BOOLEAN_MATCH', targetValue: true },
    { id: 'inc', field: 'familyIncome', operator: 'LTE', targetValue: 800000 },
  ],
};

const scTopClass = {
  _id: 'c1',
  title: 'Central Sector Scholarship Of Top Class Education For SC Students',
  organization: 'Department of Social Justice & Empowerment',
  level: 'UG',
  state: 'All India',
  rules: [
    { id: 'lvl', field: 'educationLevel', operator: 'EQ', targetValue: 'UG' },
    { id: 'cat', field: 'casteCategory', operator: 'IN', targetValue: ['SC'] },
    { id: 'inc', field: 'familyIncome', operator: 'LTE', targetValue: 800000 },
  ],
};

const upDomicileScheme = {
  _id: 'u1',
  title: 'UP Post Matric Other than Inter',
  organization: 'Social Welfare Department, Government of Uttar Pradesh',
  level: 'UG',
  state: 'UP',
  rules: [
    { id: 'st', field: 'state', operator: 'EQ', targetValue: 'UP' },
    { id: 'inc', field: 'familyIncome', operator: 'LTE', targetValue: 250000 },
  ],
};

const meritMarksScheme = {
  _id: 'm1',
  title: 'Central Sector Scheme (CSSS)',
  organization: 'Department of Higher Education',
  level: 'UG',
  state: 'All India',
  rules: [
    { id: 'lvl', field: 'educationLevel', operator: 'EQ', targetValue: 'UG' },
    { id: 'inc', field: 'familyIncome', operator: 'LTE', targetValue: 450000 },
    { id: 'pct', field: 'percentage', operator: 'GTE', targetValue: 80 },
  ],
};

const baseProfile = {
  educationLevel: 'UG',
  stream: 'B.Tech',
  gender: 'Female',
  familyIncome: 300000,
  state: 'Uttar Pradesh',
};

test('1. Female B.Tech student in UP with 3L income matches Pragati Degree, not Diploma', () => {
  assert.equal(evaluateEligibility(baseProfile, pragatiDegree).status, 'passed');
  assert.equal(evaluateEligibility(baseProfile, pragatiDiploma).status, 'failed');
  const q = qualifyCandidate(pragatiDegree, baseProfile, { conditions: [{ id: 'c0', status: 'match', label: 'UG' }] }, []);
  assert.equal(q.classification, 'good_potential_match');
});

test('2. Male B.Tech student is excluded from female-only Pragati Degree', () => {
  const male = { ...baseProfile, gender: 'Male' };
  const res = evaluateEligibility(male, pragatiDegree);
  assert.equal(res.status, 'failed');
  const q = qualifyCandidate(pragatiDegree, male, { conditions: [] }, []);
  assert.equal(q.status, 'excluded');
  assert.equal(q.classification, 'not_eligible');
});

test('3. Female diploma student matches Pragati Diploma, not Pragati Degree', () => {
  const diploma = { ...baseProfile, educationLevel: 'Diploma', stream: 'Diploma in Engineering' };
  assert.equal(evaluateEligibility(diploma, pragatiDiploma).status, 'passed');
  assert.equal(evaluateEligibility(diploma, pragatiDegree).status, 'failed');
});

test('4. Income exceeding threshold is rejected, inclusive boundary passes', () => {
  const over = { ...baseProfile, familyIncome: 900000 };
  assert.equal(evaluateEligibility(over, pragatiDegree).status, 'failed');
  const exact = { ...baseProfile, familyIncome: 800000 };
  assert.equal(evaluateEligibility(exact, pragatiDegree).status, 'passed');
});

test('5 & 6. Unknown disability stays conditionally_eligible; explicit disability passes', () => {
  const unknown = evaluateEligibility(baseProfile, sakshamDegree);
  assert.equal(unknown.status, 'unknown');
  const qUnknown = qualifyCandidate(sakshamDegree, baseProfile, { conditions: [] }, []);
  assert.equal(qUnknown.classification, 'conditionally_eligible');

  const withDisability = evaluateEligibility({ ...baseProfile, hasDisability: true }, sakshamDegree);
  assert.equal(withDisability.status, 'passed');
  const withoutDisability = evaluateEligibility({ ...baseProfile, hasDisability: false }, sakshamDegree);
  assert.equal(withoutDisability.status, 'failed');
});

test('7. Unknown caste/category stays conditional and never auto-fails', () => {
  const res = evaluateEligibility(baseProfile, scTopClass);
  assert.equal(res.status, 'unknown');
  const q = qualifyCandidate(scTopClass, baseProfile, { conditions: [] }, []);
  assert.equal(q.status, 'needs_verification');
  assert.equal(q.classification, 'conditionally_eligible');
});

test('8. Criterion vocabulary normalizes B.Tech/B.E. without merging Diploma into UG', () => {
  for (const deg of ['B.Tech', 'btech', 'B.E.', 'Bachelor of Technology', 'Bachelor of Engineering']) {
    assert.equal(normalizeCriterionValue('educationLevel', deg), 'ug');
    assert.equal(normalizeCriterionValue('stream', deg), 'engineering');
  }
  assert.equal(normalizeCriterionValue('educationLevel', 'Diploma'), 'diploma');
  assert.equal(levelFromTitle('Reliance Foundation Undergraduate Scholarships'), 'UG');
  assert.equal(levelFromTitle('AICTE - Pragati Scholarship Scheme (Technical Diploma)'), 'Diploma');
});

test('9. Different state fails an explicit UP domicile rule', () => {
  const otherState = { ...baseProfile, state: 'Maharashtra', familyIncome: 200000 };
  assert.equal(evaluateEligibility(otherState, upDomicileScheme).status, 'failed');
  const upIncomeOk = { ...baseProfile, state: 'Uttar Pradesh', familyIncome: 200000 };
  assert.equal(evaluateEligibility(upIncomeOk, upDomicileScheme).status, 'passed');
});

test('10. Missing academic marks keeps candidate conditionally_eligible rather than failed', () => {
  const res = evaluateEligibility(baseProfile, meritMarksScheme);
  assert.equal(res.status, 'unknown');
  assert.ok(res.unknownRules.some(r => r.field === 'percentage'));
  const q = qualifyCandidate(meritMarksScheme, baseProfile, { conditions: [] }, []);
  assert.equal(q.classification, 'conditionally_eligible');
});

test('11. Provider diversification prevents one org from monopolizing top shortlist', () => {
  const mk = (id, org) => ({
    schemeId: id,
    organization: org,
    qualification: { status: 'needs_verification' },
    retrieval: { conditions: [{ id: 'c0', status: 'match' }] },
    research: { evidenceAvailable: true, contextAffinity: 1, subjectMatches: 1, addressable: ['c0'], recordedMatches: 1 },
    relevance: 1,
  });
  const ordered = diversifyByProvider(prioritizeCandidates([
    mk('a1', 'AICTE'), mk('a2', 'AICTE'), mk('a3', 'AICTE'), mk('a4', 'AICTE'),
    mk('d1', 'Department of Higher Education'),
    mk('u1', 'UP Social Welfare'),
    mk('r1', 'Reliance Foundation'),
  ]));
  const topFourOrgs = new Set(ordered.slice(0, 4).map(c => c.organization));
  assert.equal(topFourOrgs.size, 4);
  assert.equal(diversifyByProvider(ordered).length, 7);
});

test('12. Research summary counts supported findings consistently even when fundingRelevance is unknown', () => {
  const plan = {
    entries: [
      {
        schemeId: 's1',
        qualification: { status: 'needs_verification' },
        answer: {
          fundingRelevance: 'unknown',
          conditions: [
            { requirementId: 'c0', status: 'supported', basis: 'recorded_check', evidence: [] },
            { requirementId: 'c1', status: 'unknown', basis: 'unresolved', evidence: [] },
          ],
        },
      },
      {
        schemeId: 's2',
        qualification: { status: 'needs_verification' },
        answer: {
          fundingRelevance: 'unknown',
          conditions: [
            { requirementId: 'c0', status: 'supported', basis: 'source_interpretation', evidence: [{ evidenceId: 'ev1' }] },
            { requirementId: 'c1', status: 'unknown', basis: 'unresolved', evidence: [] },
          ],
        },
      },
    ],
  };
  const s = researchSummary(plan);
  assert.equal(s.counts.promising, 0); // conservative recommendation group unchanged
  assert.equal(s.supportedFindingsCount, 2); // matches the 2 green "Fits" pills!
  assert.equal(s.schemesWithSupportCount, 2);
  assert.equal(s.retainedCount, 2);
});
