import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveCriteria } from '../../src/engine/eligibilityCriteria.js';
import { assessEligibility } from '../../src/engine/eligibilityAssessment.js';
import { pdfToText } from '../../src/pipeline/core/documents.js';
import { scheme } from '../discoveryFixture.js';

const derive = (eligibility, rest = {}) => deriveCriteria(scheme({ title: 'State Education Support', eligibility, ...rest }));
const only = (derived, field) => derived.criteria.filter(item => item.field === field);
const check = (derived, applicant) => assessEligibility(applicant, derived);
const verdict = (derived, applicant, field) => check(derived, applicant).checks.find(item => item.field === field)?.status;

test('income wording keeps its exact boundary', () => {
	for (const [line, operator, value, at] of [
		['Annual family income should not exceed Rs. 2.50 lakh.', 'LTE', 250000, 'passed'],
		['Family income must be less than Rs. 2,50,000 per annum.', 'LT', 250000, 'failed'],
		['Parental income should be below ₹4.5 lakh per annum.', 'LT', 450000, 'failed'],
		['Gross parental income up to Rs. 8 lakh per annum from all sources.', 'LTE', 800000, 'passed'],
	]) {
		const derived = derive([line]), [criterion] = only(derived, 'familyIncome');
		assert.deepEqual([criterion?.operator, criterion?.value], [operator, value], line);
		assert.equal(verdict(derived, { familyIncome: value }, 'familyIncome'), at, `${line} at the limit`);
		assert.equal(verdict(derived, { familyIncome: value + 1 }, 'familyIncome'), 'failed', `${line} above the limit`);
		assert.equal(verdict(derived, { familyIncome: value - 1 }, 'familyIncome'), 'passed', `${line} below the limit`);
		assert.equal(criterion.evidence.quote, line);
	}
});

test('an income of zero is a real answer, not a missing one', () => {
	assert.equal(verdict(derive(['Family income should not exceed Rs. 2 lakh.']), { familyIncome: 0 }, 'familyIncome'), 'passed');
});

test('minimum marks are inclusive unless the text says otherwise and belong to a named examination', () => {
	const atLeast = derive(['Students must have secured at least 60% marks in Class XII examination.']);
	assert.equal(verdict(atLeast, { educationLevel: 'UG', percentage: 60 }, 'percentage'), 'passed');
	assert.equal(verdict(atLeast, { educationLevel: 'UG', percentage: 59.9 }, 'percentage'), 'failed');
	assert.equal(verdict(atLeast, { educationLevel: 'PG', percentage: 40 }, 'percentage'), 'unknown', 'postgraduate marks are not Class 12 marks');
	const above = derive(['Students must have scored more than 60% marks in Class XII examination.']);
	assert.equal(verdict(above, { educationLevel: 'UG', percentage: 60 }, 'percentage'), 'failed');
});

test('a relaxation keeps a missed general limit open instead of rejecting', () => {
	const derived = derive(['Students must have secured at least 60% marks in Class XII.', 'Relaxation of 5% marks is given to SC and ST candidates.']);
	assert.equal(verdict(derived, { educationLevel: 'UG', percentage: 56, casteCategory: 'SC' }, 'percentage'), 'unknown');
	assert.deepEqual(only(derived, 'casteCategory'), [], 'a relaxation for a category does not restrict the scheme to it');
});

test('categories restrict only when the text restricts', () => {
	assert.deepEqual(only(derive(['The student should belong to Scheduled Caste category.']), 'casteCategory')[0].value, ['SC']);
	assert.deepEqual(only(derive(['Scholarships are open to all categories. Reservation for SC, ST and OBC will apply as per rules.']), 'casteCategory'), []);
});

test('alternative routes are never read as separate hard conditions', () => {
	const derived = derive(['The applicant should belong to SC category.', 'OR', 'The applicant should be a girl student.']);
	const result = check(derived, { casteCategory: 'General', gender: 'Female' });
	assert.notEqual(result.status, 'ineligible');
});

test('restrictions in titles apply, in English and in Kannada', () => {
	const from = title => deriveCriteria(scheme({ title, state: 'Karnataka' }));
	assert.deepEqual(only(from('Pre Matric Scholarship for SC Students'), 'educationLevel')[0].value, ['Class 10']);
	assert.equal(only(from('Merit Award for Girl Students'), 'gender')[0].value, 'Female');
	const kannada = from('ಪರಿಶಿಷ್ಟ ಜಾತಿ ವಿದ್ಯಾರ್ಥಿಗಳಿಗೆ ಮೆಟ್ರಿಕ್ ನಂತರದ ವಿದ್ಯಾರ್ಥಿವೇತನ');
	assert.deepEqual(only(kannada, 'casteCategory')[0].value, ['SC']);
	assert.ok(only(kannada, 'educationLevel')[0].value.includes('UG') && !only(kannada, 'educationLevel')[0].value.includes('Class 10'));
	assert.deepEqual(only(kannada, 'state')[0].value, ['Karnataka']);
});

test('missing applicant details and unread conditions never make anyone ineligible', () => {
	const derived = derive(['Family income should not exceed Rs. 2 lakh.', 'The student should belong to SC category.', 'Must be pursuing an undergraduate degree course.']);
	const result = check(derived, {});
	assert.equal(result.status, 'needs_info');
	assert.deepEqual(new Set(result.missingFromYou), new Set(['familyIncome', 'casteCategory', 'educationLevel']));
	const unread = check(deriveCriteria(scheme({ title: 'Annual Education Award' })), { educationLevel: 'UG', familyIncome: 1e7 });
	assert.equal(unread.status, 'needs_info');
	assert.equal(unread.coverage, 'headline_only');
});

test('eligible requires every condition met and a stated course level', () => {
	const applicant = { educationLevel: 'UG', familyIncome: 150000, casteCategory: 'SC' };
	assert.equal(check(derive(['Must be pursuing an undergraduate degree course.', 'Family income should not exceed Rs. 2 lakh.', 'The student should belong to SC category.']), applicant).status, 'eligible');
	assert.equal(check(derive(['Family income should not exceed Rs. 2 lakh.', 'The student should belong to SC category.']), applicant).status, 'needs_info');
	assert.equal(check(derive(['Must be pursuing an undergraduate degree course.', 'The applicant must play chess at the national level.']), applicant).status, 'needs_info', 'an unrecognised condition stays visible');
});

test('sources that disagree on a limit are reported, and only values both agree on are settled', () => {
	const derived = derive(['Family income should not exceed Rs. 2 lakh.', 'Parental income up to Rs. 3 lakh per annum is allowed.']);
	assert.equal(verdict(derived, { familyIncome: 150000 }, 'familyIncome'), 'passed');
	assert.equal(verdict(derived, { familyIncome: 250000 }, 'familyIncome'), 'unknown');
	assert.equal(verdict(derived, { familyIncome: 350000 }, 'familyIncome'), 'failed');
	const conflicting = check(derived, { familyIncome: 250000 }).checks.find(item => item.field === 'familyIncome');
	assert.equal(conflicting.conflict.length, 2);
});

test('a family circumstance is asked about, matched when given and ruled out only when the applicant says so', () => {
	const derived = derive(['The applicant must be the child of a registered construction worker.', 'Must be pursuing an undergraduate degree course.']);
	assert.equal(check(derived, { educationLevel: 'UG' }).status, 'needs_info');
	assert.equal(check(derived, { educationLevel: 'UG', circumstances: ['construction_worker'] }).status, 'eligible');
	assert.equal(check(derived, { educationLevel: 'UG', circumstances: [], circumstancesComplete: true }).status, 'ineligible');
});

test('regional and multi-state scopes follow the state list', () => {
	const region = deriveCriteria(scheme({ title: 'Special Scholarship for NER', state: 'North Eastern Region' }));
	assert.equal(verdict(region, { state: 'Assam' }, 'state'), 'passed');
	assert.equal(verdict(region, { state: 'Bihar' }, 'state'), 'failed');
});

test('legacy rules made from category mentions are ignored while reviewed rules are kept', () => {
	const rule = (id, field, operator, targetValue) => ({ id, field, operator, targetValue, isMandatory: true });
	const derived = deriveCriteria(scheme({ title: 'Education Award', rules: [rule('k#ev_caste', 'casteCategory', 'IN', ['SC']), rule('k#income', 'familyIncome', 'LTE', 300000)] }));
	assert.deepEqual(only(derived, 'casteCategory'), []);
	assert.equal(only(derived, 'familyIncome')[0].value, 300000);
});

function pdf(lines) {
	const stream = `BT /F1 11 Tf 50 760 Td 16 TL ${lines.map(line => `(${line.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
	const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
	let body = '%PDF-1.4\n'; const offsets = [];
	objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n`; });
	const start = body.length;
	return Buffer.from(`${body}xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`, 'latin1');
}

test('conditions are read from the text of a real PDF guideline and cite its page', async () => {
	const { text, pages } = await pdfToText(pdf(['Guidelines for Merit Assistance', 'Objective:', 'To support students.', 'Eligibility:', '1. The student must be pursuing an undergraduate degree course.', '2. Family income should not exceed Rs. 2,50,000 per annum.', 'Procedure:', 'Apply online.']));
	const url = 'https://provider.gov.in/guidelines.pdf';
	const derived = deriveCriteria(scheme({ title: 'Merit Assistance', officialLinks: { guidelinesUrl: url } }), { _id: 'a'.repeat(24), url, finalUrl: url, text, pages, lastSeenAt: new Date(), quality: {} });
	const [income] = only(derived, 'familyIncome');
	assert.equal(income.value, 250000);
	assert.equal(income.evidence.url, url);
	assert.equal(income.evidence.page, 1);
	assert.match(income.evidence.quote, /2,50,000/);
	assert.equal(check(derived, { educationLevel: 'UG', familyIncome: 250000 }).status, 'eligible');
});
