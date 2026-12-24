/**
 * Turns an applicant into several narrow catalogue searches ("lanes").
 *
 * Scope lanes walk everything open to the applicant's state or to all of India, split by
 * who runs it. Targeted lanes make sure schemes aimed at this applicant's level, category
 * or course are found even when a scope lane reaches its limit.
 */
import { createHash } from 'node:crypto';

const LEVEL_TERMS = {
	'Class 10': String.raw`pre[\s-]*matric|\b(?:class|std)\b|\bschool\b|ಮೆಟ್ರಿಕ್ ಪೂರ್ವ|ತರಗತಿ`,
	'Class 12': String.raw`post[\s-]*matric|\bclass\s*(?:11|12)|11th|12th|\bjunior\s+college|higher\s+secondary|ಮೆಟ್ರಿಕ್ ನಂತರ`,
	Diploma: String.raw`diploma|polytechnic|\biti\b|vocational|post[\s-]*matric|ಡಿಪ್ಲೊಮಾ|ಮೆಟ್ರಿಕ್ ನಂತರ`,
	UG: String.raw`under[\s-]*graduat|\bdegree\b|\bUG\b|college|graduation|post[\s-]*matric|higher\s+education|ಪದವಿ|ಮೆಟ್ರಿಕ್ ನಂತರ`,
	PG: String.raw`post[\s-]*graduat|\bPG\b|master|higher\s+education|post[\s-]*matric|ಸ್ನಾತಕೋತ್ತರ|ಮೆಟ್ರಿಕ್ ನಂತರ`,
	PhD: String.raw`\bph\.?\s?d\b|doctoral|research|fellowship|ಸಂಶೋಧನ`,
};
const CATEGORY_TERMS = {
	SC: String.raw`\bSC\b|scheduled?\s+caste|ಪರಿಶಿಷ್ಟ ಜಾತಿ`, ST: String.raw`\bST\b|scheduled?\s+tribe|tribal|ಪರಿಶಿಷ್ಟ ಪಂಗಡ`, OBC: String.raw`\bOBC\b|backward\s+class|ಹಿಂದುಳಿದ ವರ್ಗ`,
	EWS: String.raw`\bEWS\b|economically`, General: String.raw`\bgeneral\b|open\s+(?:category|merit)|economically`,
};
const COMMUNITY_TERMS = { VJNT: 'VJ\\s*NT|vimukta', SBC: '\\bSBC\\b|special backward', SEBC: '\\bSEBC\\b', EBC: '\\bEBC\\b|economically backward', DNT: '\\bDNT\\b|nomadic|denotified|ಅಲೆಮಾರಿ', Navbouddha: 'nav\\s?boud|neo[\\s-]?buddhist' };
const COURSE_TERMS = {
	Engineering: 'engineer|technical|technolog|b\\.?\\s?tech|professional|ತಾಂತ್ರಿಕ|ವೃತ್ತಿಪರ', Medical: 'medical|medicine|MBBS|dental|nursing|professional|ವೈದ್ಯಕೀಯ|ವೃತ್ತಿಪರ', Ayush: 'ayush|ayurved|ಆಯು', Agriculture: 'agricultur|veterinary|ICAR|krishi|ಕೃಷಿ', Pharmacy: 'pharma|technical|professional',
	Architecture: 'architect|technical|professional', Management: 'management|MBA|BBA|technical|professional', 'Computer Applications': 'BCA|MCA|computer|technical', Law: '\\blaw\\b|legal|LL\\.?B|professional|ಕಾನೂನು', Design: 'design|technical', Arts: '\\barts\\b|humanities', Commerce: 'commerce', Science: '\\bscience|mathematics|physics', Education: 'B\\.?\\s?Ed|teacher',
};
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const laneSignature = lane => createHash('sha256').update(JSON.stringify([lane.scope, ['home', 'open', 'loose'].includes(lane.scope) ? lane.applicantState ?? null : null, lane.providers ?? null, lane.pattern ?? null])).digest('hex').slice(0, 16);
const lane = (id, label, options = {}) => { const value = { id, label, scope: 'open', ...options }; return { ...value, signature: laneSignature(value) }; };

export function planSearch({ applicant, needs }) {
	const lanes = [], applicantState = applicant.state;
	if (applicantState) lanes.push(lane('home_state', `${applicantState} schemes`, { scope: 'home', applicantState }));
	lanes.push(lane('national_government', 'National government schemes', { scope: 'national', providers: ['Government'] }));
	// Without a home state, state schemes stay in as "needs your home state" rather than vanishing.
	if (!applicantState) lanes.push(lane('all_government', 'State and national government schemes', { scope: 'any', providers: ['Government'] }));
	lanes.push(lane('institutions', 'Universities and institutions', { applicantState, providers: ['Institution'] }));
	lanes.push(lane('private_and_trusts', 'Companies, foundations and trusts', { applicantState, providers: ['Corporate', 'Corporate CSR', 'NGO / Trust'] }));
	const targeted = (id, label, pattern) => { if (pattern) lanes.push(lane(id, label, { applicantState, pattern })); };
	targeted('level', 'Your education level', LEVEL_TERMS[applicant.educationLevel]);
	targeted('category', 'Your category', [CATEGORY_TERMS[applicant.casteCategory], ...(applicant.communities ?? []).map(name => COMMUNITY_TERMS[name])].filter(Boolean).join('|'));
	targeted('course', 'Your course', COURSE_TERMS[applicant.stream]);
	const support = [applicant.gender === 'Female' ? String.raw`\bgirls?\b|\bwom[ae]n\b|female|ವಿದ್ಯಾರ್ಥಿನಿ|ಮಹಿಳಾ` : null, applicant.hasDisability ? String.raw`disab|abled|divyang|\bpwd\b|ವಿಕಲಚೇತನ` : null, applicant.isMinority ? 'minorit|ಅಲ್ಪಸಂಖ್ಯಾತ' : null].filter(Boolean).join('|');
	targeted('support', 'Support for your circumstances', support);
	targeted('needs', 'What you asked for', (needs?.terms ?? []).map(escape).join('|'));
	return { applicantState: applicant.state ?? null, lanes };
}

/** One broader pass when the first finds little: names are searched for the state, and
 * schemes whose recorded region Udaan does not recognise are included for checking. */
export function widenSearch({ applicant }) {
	const lanes = [];
	if (applicant.state) lanes.push(lane('state_named', `Schemes that mention ${applicant.state}`, { scope: 'any', pattern: escape(applicant.state) }));
	const terms = [LEVEL_TERMS[applicant.educationLevel], CATEGORY_TERMS[applicant.casteCategory]].filter(Boolean).join('|');
	if (terms) lanes.push(lane('broader', 'A broader catalogue search', { scope: 'loose', applicantState: applicant.state, pattern: terms }));
	return lanes;
}
