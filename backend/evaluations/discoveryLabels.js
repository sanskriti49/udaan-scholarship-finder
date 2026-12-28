/**
 * Hand-written labels for the frozen catalogue `retrieval-catalogue-2026-12-11.json.gz`.
 *
 * They record only what each scheme's stored official text says, read by a person
 * before the discovery criteria extractor existed. Keys are positions in the
 * frozen `schemes` array. These labels are used by the comparison harness only;
 * application code never imports them.
 *
 * st  domicile states       lv  levels currently being studied      cs  categories
 * csx community groups the applicant profile does not normally record
 * g   gender                dis disability required                 min minority community
 * inc [operator, rupees], optionally preceded by a strict lower bound
 * mk  minimum previous marks (%)          sm  courses named by the scheme
 * sp  a condition that no profile field can settle
 */
const POST = ['Class 12', 'Diploma', 'UG', 'PG', 'PhD'];
const COLLEGE = ['Diploma', 'UG', 'PG'];
const HIGHER = ['Diploma', 'UG', 'PG', 'PhD'];
const NER = ['Arunachal Pradesh', 'Assam', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Sikkim', 'Tripura'];
const JKL = ['Jammu and Kashmir', 'Ladakh'];
const L = 100000;
const UP = { st: ['Uttar Pradesh'] }, MH = { st: ['Maharashtra'] }, KA = { st: ['Karnataka'] };

export const DISCOVERY_LABELS = {
	0: { ...UP, lv: POST, cs: ['OBC'], inc: ['LTE', 2 * L] },
	1: { ...UP, lv: ['Class 10'], cs: ['General'], inc: ['LTE', 2.5 * L] },
	2: { ...UP, sp: 'child of a registered construction worker' },
	3: { lv: ['UG'], g: 'Female', inc: ['LTE', 8 * L] },
	4: { lv: ['Diploma'], g: 'Female', inc: ['LTE', 8 * L] },
	5: { lv: ['UG'], dis: true, inc: ['LTE', 8 * L] },
	6: { lv: ['Diploma'], dis: true, inc: ['LTE', 8 * L] },
	7: { lv: ['UG'], inc: ['LTE', 8 * L], sp: 'orphan / Covid / martyr / critically ill parent' },
	8: { st: NER, lv: ['UG'], inc: ['LT', 4.5 * L] },
	9: { lv: ['UG'], inc: ['LTE', 4.5 * L] },
	10: { cs: ['SC'], inc: ['LTE', 8 * L] },
	11: { sp: 'ward of martyred police personnel' },
	12: { sp: 'ward of CAPF / Assam Rifles personnel' },
	13: { st: JKL },
	14: { lv: ['Diploma'], inc: ['LTE', 8 * L], sp: 'orphan / Covid / martyr / critically ill parent' },
	15: { lv: ['PG'] },
	16: { lv: ['Class 10'], sp: 'ward of beedi / cine / mine worker' },
	17: { lv: POST, sp: 'ward of beedi / cine / mine worker' },
	18: { lv: ['Class 10', 'Class 12'], cs: ['OBC'], csx: ['EBC', 'DNT'], inc: ['LTE', 2.5 * L] },
	19: { lv: HIGHER, cs: ['OBC'], csx: ['EBC', 'DNT'], inc: ['LTE', 2.5 * L] },
	20: {},
	21: { sm: ['Statistics'], lv: ['UG', 'PG'], sp: 'studying at ISI Kolkata' },
	22: { sm: ['Agriculture'], lv: ['UG'] }, 23: { sm: ['Agriculture'], lv: ['PG'] }, 24: { sm: ['Agriculture'], lv: ['PG'] }, 25: { sm: ['Agriculture'], lv: ['PhD'] },
	26: { cs: ['SC', 'OBC'], inc: ['LTE', 8 * L], sp: 'or PM CARES beneficiary' },
	27: { lv: ['Class 10'], dis: true }, 28: { lv: POST, dis: true }, 29: { dis: true },
	30: {},
	31: { lv: HIGHER, cs: ['ST'], inc: ['LTE', 6 * L] },
	32: { st: NER, lv: HIGHER, inc: ['LTE', 8 * L] },
	33: { sp: 'ward of railway personnel' },
	34: { ...UP, lv: ['Class 10'] }, 35: { ...UP, lv: ['Class 12'] }, 36: { ...UP, lv: HIGHER }, 37: { ...UP, lv: POST },
	38: { ...MH, lv: POST, cs: ['SC'], inc: ['LTE', 2.5 * L] },
	39: { ...MH, lv: POST }, 40: { ...MH, lv: COLLEGE },
	41: { ...MH, lv: ['Class 12'], cs: ['SC'], mk: 75 },
	42: { ...MH, lv: POST, dis: true }, 43: { ...MH, cs: ['SC'] },
	44: { ...MH, lv: POST, cs: ['ST'] }, 45: { ...MH, cs: ['ST'] }, 46: { ...MH, cs: ['ST'] }, 47: { ...MH, cs: ['ST'] }, 48: { ...MH, cs: ['ST'] },
	49: { ...MH, inc: ['LTE', 8 * L] }, 50: { ...MH, lv: ['Class 12'] },
	51: { ...MH, sp: 'child of ex-serviceman' }, 52: { ...MH },
	53: { sm: ['Arts', 'Commerce', 'Science', 'Law'], ...MH, lv: ['UG'], mk: 60 }, 54: { sm: ['Science'], ...MH, lv: ['UG'], mk: 60 },
	55: { ...MH, mk: 60, sp: 'passed from a Government Vidyaniketan' },
	56: { ...MH, lv: ['PG'], sp: 'named colleges only' }, 57: { ...MH, lv: ['PhD'], mk: 60 },
	58: { ...MH, sp: 'child of freedom fighter' }, 59: { ...MH, lv: ['PhD'] }, 60: { ...MH }, 61: { ...MH },
	62: { ...MH, sp: 'EBC title' }, 63: { ...MH }, 64: { ...MH, lv: ['Class 12'] },
	65: { ...MH, mk: 50, sp: 'economically backward class' },
	66: { ...MH, lv: POST, csx: ['VJNT'], inc: ['LTE', 2.5 * L] }, 67: { ...MH, csx: ['VJNT'] },
	68: { sm: ['Engineering', 'Medical', 'Agriculture', 'Architecture'], ...MH, lv: HIGHER, csx: ['VJNT', 'SBC'], inc: ['LTE', 1 * L] },
	69: { ...MH, lv: ['Class 12'], csx: ['VJNT', 'SBC'] },
	70: { ...MH, lv: POST, cs: ['OBC'], inc: ['LTE', 2.5 * L] }, 71: { ...MH, lv: POST, csx: ['SBC'], inc: ['LTE', 2.5 * L] },
	72: { ...MH, cs: ['OBC'] }, 73: { ...MH, csx: ['SBC'] }, 74: { ...MH, cs: ['OBC'], csx: ['SEBC', 'VJNT', 'SBC'] },
	75: { ...MH, lv: HIGHER, cs: ['OBC'], g: 'Female', inc: ['LTE', 2.5 * L] },
	76: { ...MH, lv: HIGHER, cs: ['OBC'], g: 'Female' }, 77: { ...MH, sp: 'colleges under one directorate or university' }, 78: { sm: ['Medical'], ...MH, lv: ['UG'], inc: ['LTE', 8 * L] },
	79: { sm: ['Medical'], ...MH, sp: 'open category affected by SEBC/EWS reservation' }, 80: { ...MH, sp: 'colleges under one directorate or university', g: 'Female' },
	81: { ...MH, lv: ['UG', 'PG'], min: true, inc: ['LTE', 8 * L] }, 82: { ...MH, lv: COLLEGE, min: true, inc: ['LTE', 8 * L] },
	83: { ...MH, sp: 'colleges under one directorate or university', inc: ['LTE', 8 * L] }, 84: { ...MH, sp: 'colleges under one directorate or university' }, 85: { ...MH, sp: 'colleges under one directorate or university' }, 86: { ...MH, sp: 'colleges under one directorate or university' },
	87: { ...MH, sp: 'colleges under one directorate or university', lv: ['UG', 'PG'], inc: ['LTE', 8 * L] }, 88: { ...MH, sp: 'colleges under one directorate or university' },
	89: { ...MH, cs: ['EWS'], csx: ['SEBC'] }, 90: { ...MH, inc: ['LTE', 8 * L], sp: 'ITI trainee' },
	91: { ...KA, lv: POST, cs: ['SC'], inc: ['LT', 2.5 * L] }, 92: { ...KA, lv: COLLEGE, cs: ['SC'] },
	93: { ...KA, lv: COLLEGE, cs: ['SC'] }, 94: { ...KA, lv: ['PhD'], cs: ['SC'] },
	95: { ...KA, lv: COLLEGE, cs: ['SC'], inc: ['GT', 2.5 * L, 'LT', 10 * L] },
	96: { ...KA, lv: POST, cs: ['ST'], inc: ['LT', 2.5 * L] }, 97: { ...KA, lv: COLLEGE, cs: ['ST'] },
	98: { ...KA, lv: COLLEGE, cs: ['SC'] }, 99: { ...KA, cs: ['OBC'] }, 100: { ...KA, lv: POST },
	101: { ...KA, lv: POST, sp: 'nomadic / semi-nomadic community' }, 102: { ...KA, cs: ['OBC'] },
	103: { ...KA, min: true }, 104: { ...KA, min: true },
	105: { sm: ['Engineering', 'Technical'], ...KA, lv: POST, cs: ['ST'], inc: ['GT', 2.5 * L, 'LT', 10 * L] }, 106: { ...KA, sp: 'child of defence personnel' },
	107: { ...KA }, 108: { ...KA, sp: 'HIV / leprosy' }, 109: { sm: ['Medical'], ...KA, lv: POST, cs: ['ST'], inc: ['GT', 2.5 * L, 'LT', 10 * L] },
	110: { ...KA, lv: ['Diploma'], g: 'Female' }, 111: { sm: ['Ayush'], ...KA, lv: POST, cs: ['ST'], inc: ['GT', 2.5 * L, 'LT', 10 * L] },
	112: { sm: ['Ayush'], ...KA, lv: ['UG', 'PG'] }, 113: { ...KA }, 114: { ...KA, lv: POST, dis: true }, 115: { ...KA, lv: HIGHER, dis: true },
	116: { sm: ['Management', 'Computer Applications'], ...KA, lv: ['PG'], cs: ['ST'], inc: ['GT', 2.5 * L, 'LT', 10 * L] }, 117: { ...KA }, 118: { ...KA }, 119: { ...KA },
	120: { ...KA, sp: 'HIV / leprosy' }, 121: { ...KA, g: 'Female' }, 122: { ...KA, sp: 'child of construction worker' },
	123: { ...KA, sp: 'farmer family' }, 124: { ...KA, sp: 'agricultural labourer family' }, 125: { ...KA, sp: 'Arya Vaishya community' },
	126: { ...KA, sp: 'weaver family' }, 127: { ...KA, sp: 'transport worker family' }, 128: { ...KA, sp: 'fisher family' },
	129: { ...KA, lv: ['Class 12'], sp: 'Sainik school' }, 130: { ...KA, lv: ['Class 10'] },
	131: { ...KA, lv: ['Class 10'], sp: 'parent in unsanitary occupation' },
	132: { ...KA, lv: ['Class 10'], cs: ['SC'], inc: ['LT', 6 * L] }, 133: { ...KA, lv: ['Class 10'], cs: ['SC'], inc: ['LT', 2.5 * L] },
	134: { ...KA, lv: ['Class 10'], cs: ['ST'], inc: ['LT', 6 * L] }, 135: { ...KA, lv: ['Class 10'], cs: ['ST'], inc: ['LT', 2.5 * L] },
	136: { ...KA, lv: ['Class 10'], cs: ['OBC'], inc: ['LT', 2.5 * L] }, 137: { ...KA, lv: ['Class 10'], inc: ['LT', 2.5 * L], sp: 'nomadic Category-1' },
	138: { ...KA, lv: ['Class 10'], min: true, inc: ['LT', 1 * L] }, 139: { ...KA, sp: 'junior technical school' },
	140: { ...KA, lv: ['Class 10'], dis: true }, 141: { ...KA, lv: ['Class 10'], sp: 'child of construction worker' },
	142: { ...KA, lv: ['Class 10'], sp: 'Sainik school' }, 143: { ...KA, sp: 'several school programmes' }, 144: { ...KA, lv: ['Class 10'], sp: 'Sanskrit student' },
	145: { st: ['West Bengal'], lv: POST, inc: ['LTE', 2.5 * L] }, 146: { st: ['Bihar'], lv: POST, cs: ['OBC'], csx: ['EBC'] },
	147: { lv: HIGHER, sm: ['Science'] }, 148: { lv: ['UG', 'PG', 'PhD'] }, 149: { sm: ['Management', 'Computer Applications'], lv: ['UG'], g: 'Female', inc: ['LTE', 8 * L] }, 150: { lv: ['PhD'] },
	151: { sm: ['Engineering'], lv: ['Diploma', 'UG'], inc: ['LTE', 8 * L] }, 152: { sp: 'orphan / Covid / martyr / critically ill parent' },
	153: { sm: ['Engineering', 'Architecture', 'Pharmacy'], lv: ['PG'] }, 154: { lv: ['PhD'] }, 155: { st: JKL }, 156: { lv: ['Diploma', 'UG'], g: 'Female' }, 157: { lv: ['Diploma', 'UG'], dis: true },
	// Corrected from the full official descriptions; the first version of these four read only the titles.
	158: { cs: ['SC', 'ST'], inc: ['LT', 4.5 * L], sm: ['Engineering', 'Medical', 'Management', 'Science'] }, 159: { cs: ['OBC'], inc: ['LT', 2 * L], sm: ['Engineering', 'Medical', 'Management', 'Science'] },
	160: { cs: ['General'], inc: ['LT', 2 * L], sm: ['Engineering', 'Medical', 'Management', 'Science'] },
	161: { lv: ['UG'], inc: ['LT', 15 * L], mk: 60 }, 162: { lv: ['PG'] }, 163: { inc: ['LTE', 2.5 * L] }, 164: { sm: ['Engineering', 'Design'], lv: ['PG'] },
	165: { ...UP, lv: ['Class 10'], cs: ['OBC'], inc: ['LTE', 2 * L] }, 166: { ...UP, lv: ['Class 10'], cs: ['SC', 'ST'] },
};

const income = (value, [op, bound, op2, bound2]) => {
	const holds = { LT: value < bound, LTE: value <= bound, GT: value > bound, GTE: value >= bound }[op];
	return holds && (op2 == null || income(value, [op2, bound2]));
};

/** 'contradicted' | 'compatible' | 'uncertain' for one applicant and one label. */
export function labelVerdict(label, profile) {
	const has = value => value !== undefined && value !== null && value !== '';
	if (label.st && has(profile.state) && !label.st.includes(profile.state)) return 'contradicted';
	if (label.lv && has(profile.educationLevel) && !label.lv.includes(profile.educationLevel)) return 'contradicted';
	if (label.g && has(profile.gender) && label.g !== profile.gender) return 'contradicted';
	if (label.dis && profile.hasDisability === false) return 'contradicted';
	if (label.min && profile.isMinority === false) return 'contradicted';
	if (label.sm && has(profile.stream) && !label.sm.includes(profile.stream)) return 'contradicted';
	if (label.inc && has(profile.familyIncome) && !income(profile.familyIncome, label.inc)) return 'contradicted';
	if (label.mk && has(profile.percentage) && profile.percentage < label.mk) return 'contradicted';
	if (label.cs && !label.csx && has(profile.casteCategory) && !label.cs.includes(profile.casteCategory) && !label.sp) return 'contradicted';
	const unsettled = label.sp || label.csx
		|| (label.st && !has(profile.state)) || (label.lv && !has(profile.educationLevel)) || (label.g && !has(profile.gender))
		|| (label.dis && !has(profile.hasDisability)) || (label.min && !has(profile.isMinority)) || (label.inc && !has(profile.familyIncome))
		|| (label.sm && !has(profile.stream)) || (label.mk && !has(profile.percentage)) || (label.cs && !has(profile.casteCategory));
	return unsettled ? 'uncertain' : 'compatible';
}

/** Realistic applicants. None of them is tied to a particular expected scheme. */
export const DISCOVERY_PROFILES = [
	{ id: 'btech-woman-obc-karnataka', goal: 'I am a woman studying B.Tech in Karnataka. OBC, family income 2.4 lakh. Which scholarships can I apply for?',
		profile: { educationLevel: 'UG', stream: 'Engineering', state: 'Karnataka', gender: 'Female', casteCategory: 'OBC', familyIncome: 240000, percentage: 82, hasDisability: false, isMinority: false } },
	{ id: 'btech-man-sc-maharashtra-threshold', goal: 'B.Tech student from Maharashtra, SC category, family income exactly 2.5 lakh. What scholarships fit me?',
		profile: { educationLevel: 'UG', stream: 'Engineering', state: 'Maharashtra', gender: 'Male', casteCategory: 'SC', familyIncome: 250000, percentage: 71, hasDisability: false, isMinority: false } },
	{ id: 'general-ug-high-income-up', goal: 'I am a general category undergraduate from Uttar Pradesh with family income of 12 lakh. Any scholarships?',
		profile: { educationLevel: 'UG', state: 'Uttar Pradesh', gender: 'Male', casteCategory: 'General', familyIncome: 1200000, percentage: 88, hasDisability: false, isMinority: false } },
	{ id: 'class10-st-karnataka', goal: 'I study in class 9 in Karnataka and belong to a Scheduled Tribe. Family income is 1.8 lakh.',
		profile: { educationLevel: 'Class 10', state: 'Karnataka', gender: 'Female', casteCategory: 'ST', familyIncome: 180000, hasDisability: false, isMinority: false } },
	{ id: 'pg-assam-general', goal: 'MA student from Assam looking for postgraduate scholarships. Family income 4.5 lakh.',
		profile: { educationLevel: 'PG', stream: 'Arts', state: 'Assam', gender: 'Female', casteCategory: 'General', familyIncome: 450000, percentage: 66, hasDisability: false, isMinority: false } },
	{ id: 'diploma-disability-bihar', goal: 'Diploma student with a disability from Bihar, family income 6 lakh.',
		profile: { educationLevel: 'Diploma', stream: 'Engineering', state: 'Bihar', gender: 'Male', casteCategory: 'EWS', familyIncome: 600000, percentage: 58, hasDisability: true, isMinority: false } },
	{ id: 'phd-sc-karnataka', goal: 'PhD scholar, Scheduled Caste, from Karnataka. Which fellowships or stipends are available?',
		profile: { educationLevel: 'PhD', state: 'Karnataka', gender: 'Male', casteCategory: 'SC', familyIncome: 700000, hasDisability: false, isMinority: false } },
	{ id: 'minority-ug-maharashtra', goal: 'Minority community undergraduate in Maharashtra, income 5 lakh.',
		profile: { educationLevel: 'UG', state: 'Maharashtra', gender: 'Female', casteCategory: 'General', familyIncome: 500000, percentage: 74, hasDisability: false, isMinority: true } },
	{ id: 'incomplete-state-level-only', goal: 'I am an undergraduate from West Bengal. What scholarships exist?',
		profile: { educationLevel: 'UG', state: 'West Bengal' } },
];
