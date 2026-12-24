import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scopeCompatibility,
  inferredScopeFromTitle,
  canonicalSchemeKey,
  deduplicateSchemes,
  qualifyCandidate,
} from '../../src/agents/navigator/candidateQualification.js';
import { extractRulesFromEvidence } from '../../src/pipeline/core/extract.js';

const upBtechFemale = {
  educationLevel: 'UG',
  stream: 'B.Tech',
  gender: 'Female',
  familyIncome: 300000,
  state: 'Uttar Pradesh',
};

test('out-of-scope education levels are excluded from UG primary shortlist with clear reasons', () => {
  const cases = [
    { title: 'General Pre Matric Scholarship-Uttar Pradesh', level: null, expected: 'School' },
    { title: 'AICTE POST-DOCTORAL FELLOWSHIP (PDF) 2024-25', level: null, expected: 'PhD' },
    { title: 'Stipend of Rs. 500 per month for trainees in Craftsman Training Scheme in Govt ITI', level: null, expected: 'Diploma' },
    { title: 'AICTE - Pragati Scholarship Scheme For Girl Students (Technical Diploma)', level: 'Diploma', expected: 'Diploma' },
  ];
  for (const c of cases) {
    const scope = scopeCompatibility({ title: c.title, level: c.level, state: 'All India' }, upBtechFemale);
    assert.equal(scope.inScope, false, `${c.title} must be out of scope`);
    assert.equal(scope.levelStatus, 'incompatible');
    assert.equal(scope.schemeLevel, c.expected);
    const q = qualifyCandidate({ title: c.title, level: c.level, state: 'All India', rules: [] }, upBtechFemale, { conditions: [] }, []);
    assert.equal(q.status, 'excluded');
    assert.equal(q.classification, 'not_eligible');
    assert.ok(q.reasons.some(r => r.includes(c.expected)));
  }
});

test('other-state schemes are excluded from UP applicant primary shortlist', () => {
  const wb = { title: 'Swami Vivekananda Merit-cum-Means Scholarship', level: 'UG', state: 'West Bengal', rules: [] };
  const scope = scopeCompatibility(wb, upBtechFemale);
  assert.equal(scope.inScope, false);
  assert.equal(scope.regionStatus, 'incompatible');
  assert.match(scope.regionReason, /West Bengal/);
  const up = { title: 'UP Post Matric Other than Inter', level: 'UG', state: 'UP', rules: [] };
  assert.equal(scopeCompatibility(up, upBtechFemale).inScope, true);
  const allIndia = { title: 'PM-USP CSSS', level: 'UG', state: 'All India', rules: [] };
  assert.equal(scopeCompatibility(allIndia, upBtechFemale).inScope, true);
});

test('missing level/region is never assumed compatible', () => {
  const blank = { title: 'Generic Financial Assistance Scheme', level: null, state: null, rules: [] };
  const scope = scopeCompatibility(blank, upBtechFemale);
  assert.equal(scope.levelStatus, 'unknown');
  assert.equal(scope.regionStatus, 'unknown');
  const q = qualifyCandidate(blank, upBtechFemale, { conditions: [] }, []);
  assert.equal(q.classification, 'insufficient_evidence');
  assert.equal(q.schemeRuleMissing, true);
});

test('cross-source deduplication merges Pragati Degree duplicate but keeps Diploma separate', () => {
  const nspDegree = {
    schemeId: 'nsp-deg',
    title: 'AICTE - Pragati Scholarship Scheme For Girl Students (Technical Degree)',
    organization: 'All India Council For Technical Education',
    level: 'UG',
    rulesCount: 3,
    evidenceCount: 10,
    authorityTier: 1,
    applicationLink: 'https://scholarships.gov.in/',
  };
  const aictePortal = {
    schemeId: 'aicte-portal',
    title: 'PRAGATI SCHOLARSHIP',
    organization: 'All India Council for Technical Education',
    level: 'UG',
    rulesCount: 0,
    evidenceCount: 2,
    authorityTier: 2,
    applicationLink: 'https://aicte.gov.in/',
  };
  const nspDiploma = {
    schemeId: 'nsp-dip',
    title: 'AICTE - Pragati Scholarship Scheme For Girl Students (Technical Diploma)',
    organization: 'All India Council For Technical Education',
    level: 'Diploma',
    rulesCount: 2,
    evidenceCount: 10,
    authorityTier: 1,
  };
  assert.equal(canonicalSchemeKey(nspDegree), canonicalSchemeKey(aictePortal));
  assert.notEqual(canonicalSchemeKey(nspDegree), canonicalSchemeKey(nspDiploma));
  const deduped = deduplicateSchemes([aictePortal, nspDegree, nspDiploma]);
  assert.equal(deduped.length, 2);
  const keptDegree = deduped.find(c => c.schemeId === 'nsp-deg');
  assert.ok(keptDegree, 'should prefer record with richer rules & authority tier');
  assert.equal(keptDegree.alternateSources.length, 1);
  assert.equal(keptDegree.alternateSources[0].schemeId, 'aicte-portal');
});

test('extractRulesFromEvidence extracts UP income, caste and domicile strictly from eligibility clauses', () => {
  const evidence = [
    { field: 'eligibility', quote: 'Native and under study in Uttar Pradesh.', url: 'https://www.myscheme.gov.in/schemes/mpss', snapshotId: 'snap1' },
    { field: 'eligibility', quote: 'The annual income of parents/guardian of the student is upto Rs. 2 Lakh.', url: 'https://www.myscheme.gov.in/schemes/mpss', snapshotId: 'snap1' },
    { field: 'eligibility', quote: 'Students from Other Backwards Classes study in all government-aided institutes.', url: 'https://www.myscheme.gov.in/schemes/mpss', snapshotId: 'snap1' },
    { field: 'title', quote: 'Post-matric Scholarship Scheme for Girl Students - UP', url: 'https://example.gov.in', snapshotId: 'snap2' },
  ];
  const { rules, provenanceQuotes } = extractRulesFromEvidence(evidence, 'up:mpss');
  const income = rules.find(r => r.field === 'familyIncome');
  const caste = rules.find(r => r.field === 'casteCategory');
  const state = rules.find(r => r.field === 'state');
  const gender = rules.find(r => r.field === 'gender');
  assert.equal(income?.targetValue, 200000);
  assert.equal(income?.operator, 'LTE');
  assert.deepEqual(caste?.targetValue, ['OBC']);
  assert.equal(state?.targetValue, 'UP');
  assert.equal(gender, undefined, 'must never extract rules from title');
  assert.equal(provenanceQuotes.length, rules.length);
  for (const q of provenanceQuotes) assert.ok(q.sourceUrl && q.quote);
});

test('extractRulesFromEvidence never turns a relaxation, a preference or an alternative into a restriction', () => {
  const fields = (...quotes) => extractRulesFromEvidence(quotes.map(quote => ({ field: 'eligibility', quote, url: 'https://example.gov.in' })), 'k').rules.map(rule => rule.field);
  assert.deepEqual(fields('Relaxation of 5% marks is given to SC and ST candidates.'), []);
  assert.deepEqual(fields('The applicant should belong to SC category.', 'OR', 'The applicant should belong to a family with income up to Rs. 1 lakh.'), []);
  assert.deepEqual(fields('Family income should not exceed Rs. 2 lakh.', 'Family income should not exceed Rs. 3 lakh.'), []);
  assert.equal(extractRulesFromEvidence([{ field: 'eligibility', quote: 'Family income should not exceed Rs. 2 lakh, certified by an officer not below the rank of Tehsildar.', url: 'https://example.gov.in' }], 'k').rules[0].operator, 'LTE');
});

test('inferredScopeFromTitle distinguishes school, diploma/ITI, PG and PhD cleanly', () => {
  assert.equal(inferredScopeFromTitle('Pre Matric Class 9-10'), 'School');
  assert.equal(inferredScopeFromTitle('AICTE Post-Doctoral Fellowship 2024-25'), 'PhD');
  assert.equal(inferredScopeFromTitle('Craftsman Training Scheme in Govt ITI'), 'Diploma');
  assert.equal(inferredScopeFromTitle('National Scholarship For Post Graduate Studies'), 'PG');
  assert.equal(inferredScopeFromTitle('PM-USP Central Sector Scheme'), null);
});
