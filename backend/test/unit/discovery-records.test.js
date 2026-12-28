import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecord, describeAmount, describeDeadline, mergeDuplicates } from '../../src/agents/discovery/records.js';
import { canonicalSchemeKey } from '../../src/agents/navigator/candidateQualification.js';
import { NOW, cycle, scheme } from '../discoveryFixture.js';

const record = options => buildRecord(scheme(options), null, NOW);
const amount = (quote, rest) => describeAmount(scheme({ amount: quote, ...rest }));

test('award amounts come from official wording with their period, never from income limits', () => {
	assert.equal(amount('Rs. 50,000/- per annum for every year of study').display, '₹50,000 a year');
	assert.equal(amount('Rs.8,000/- per month for 10 months').display, '₹8,000 a month');
	assert.equal(amount('Rs.8,000/- per month for 10 months').yearly, 80000);
	assert.equal(amount('₹2 lakh one time').display, '₹2,00,000, one time');
	assert.equal(amount('For families with income up to Rs. 2,50,000 the full fee is paid'), null);
	assert.equal(describeAmount(scheme()), null, 'an unpublished amount stays unpublished');
	const mixed = amount('Rs. 500 per month and Rs. 10,000 per annum for books');
	assert.equal(mixed.varies, true);
	assert.match(mixed.display, /Several rates/);
});

test('a reviewed amount is preferred over wording', () => {
	const document = { ...scheme({ amount: 'Rs. 1,000 per month' }), amount: { value: 12000, period: 'yearly', displayString: '₹12,000 per year' } };
	assert.deepEqual([describeAmount(document).basis, describeAmount(document).yearly], ['recorded', 12000]);
});

test('deadline states are computed for now, including expired and older rounds', () => {
	const of = (currentCycle, title) => describeDeadline(scheme({ currentCycle, ...(title ? { title } : {}) }), NOW);
	assert.equal(of(cycle(-20, 30)).status, 'open');
	assert.equal(of(cycle(-20, 3)).status, 'closing_soon');
	assert.equal(of(cycle(-20, 3)).daysLeft, 3);
	assert.equal(of(cycle(-60, -1)).status, 'closed');
	assert.equal(of(cycle(5, 40)).status, 'upcoming');
	assert.equal(of(null).status, 'unknown');
	assert.equal(of(cycle(-20, 30, { applicationType: 'renewal' })).renewalOnly, true);
	assert.equal(of(null, 'Merit Award 2023-24').olderRound, '2023-24');
});

test('listings of one scheme merge and keep both sources, facts and disagreements', () => {
	const provider = 'All India Council for Technical Education';
	const full = record({ title: 'AICTE - Horizon Scholarship Scheme (Technical Degree)', organization: provider, eligibility: ['Family income should not exceed Rs. 8 lakh.'], currentCycle: cycle(-5, 20) });
	const bare = record({ title: 'HORIZON SCHOLARSHIP', organization: provider, amount: 'Rs. 50,000 per annum', eligibility: ['Family income should not exceed Rs. 6 lakh.'], currentCycle: cycle(-5, 25), authorityTier: 2 });
	const merged = mergeDuplicates([bare, full]);
	assert.equal(merged.length, 1);
	assert.equal(merged[0].id, full.id);
	assert.equal(merged[0].alternates[0].id, bare.id);
	assert.equal(merged[0].amount.display, '₹50,000 a year');
	assert.match(merged[0].evidence[merged[0].amount.evidence].quote, /50,000/);
	assert.deepEqual(merged[0].conflicts.map(item => item.field).sort(), ['deadline', 'familyIncome']);
});

test('separate schemes stay separate', () => {
	const provider = 'State Education Department';
	assert.equal(mergeDuplicates([record({ title: 'Horizon Scholarship (Technical Degree)', organization: provider }), record({ title: 'Horizon Scholarship (Technical Diploma)', organization: provider })]).length, 2);
	assert.equal(mergeDuplicates([record({ title: 'Hostel Allowance', organization: 'Directorate of Art' }), record({ title: 'Hostel Allowance', organization: 'Directorate of Medicine' })]).length, 2);
});

test('titles in other scripts keep distinct identities', () => {
	const organization = 'ಕಾಲೇಜು ಶಿಕ್ಷಣ ಇಲಾಖೆ', titles = ['ಸರ್ ಸಿ ವಿ ರಾಮನ್ ವಿದ್ಯಾರ್ಥಿವೇತನ', 'ಕಿತ್ತೂರು ರಾಣಿ ಚೆನ್ನಮ್ಮ ಪುರಸ್ಕಾರ', 'ಸಂಚಿ ಹೊನ್ನಮ್ಮ ವಿದ್ಯಾರ್ಥಿವೇತನ'];
	assert.equal(new Set(titles.map(title => canonicalSchemeKey({ title, organization }))).size, 3);
	assert.equal(mergeDuplicates(titles.map(title => record({ title, organization }))).length, 3);
});

test('a regional-language title gets an English line built only from recognised facts', () => {
	const kannada = record({ title: 'ಪರಿಶಿಷ್ಟ ಜಾತಿ ವಿದ್ಯಾರ್ಥಿಗಳಿಗೆ ಶುಲ್ಕ ಮರುಪಾವತಿ', organization: 'ಸಮಾಜ ಕಲ್ಯಾಣ ಇಲಾಖೆ', state: 'Karnataka' });
	assert.equal(kannada.englishSummary, 'Fee reimbursement: SC');
	assert.equal(kannada.providerEnglish, 'Social Welfare Department');
	assert.equal(record({ title: 'Plain English Award' }).englishSummary, null);
});
