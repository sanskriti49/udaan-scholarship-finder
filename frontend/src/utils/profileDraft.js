/**
 * Earlier versions of the profile page kept unsaved answers in the browser, using labels the account could not store.
 * This reads such a draft once so nobody has to type their details again.
 */
const KEY = 'udaan_profile_draft';
const LEVELS = [[/phd|doctoral/i, 'PhD'], [/postgraduate/i, 'PG'], [/undergraduate/i, 'UG'], [/diploma|iti/i, 'Diploma'], [/11th|12/i, 'Class 12'], [/10/i, 'Class 10']];
const STREAMS = [[/engineering|technology/i, 'Engineering'], [/medic/i, 'Medical'], [/science/i, 'Science'], [/commerce/i, 'Commerce'], [/arts|humanities/i, 'Arts']];
const CATEGORIES = [[/\bEWS\b|economically weaker/i, 'EWS'], [/\bSC\b|scheduled caste/i, 'SC'], [/\bST\b|scheduled tribe/i, 'ST'], [/\bOBC\b/i, 'OBC'], [/general/i, 'General']];
const find = (list, value) => list.find(([pattern]) => pattern.test(value ?? ''))?.[1];

/** An old draft as profile fields. Bands and mixed units are left out because the exact figure is not known. */
export function readDraft(text) {
	let draft;
	try { draft = JSON.parse(text); } catch { return {}; }
	if (!draft || typeof draft !== 'object') return {};
	const marks = String(draft.cgpa ?? '').match(/\d+(\.\d+)?/)?.[0], number = Number(marks);
	const values = {
		fullName: typeof draft.name === 'string' ? draft.name.trim() : '',
		educationLevel: find(LEVELS, draft.educationLevel), stream: find(STREAMS, draft.stream),
		state: draft.state && draft.state !== 'All India' ? draft.state : '', casteCategory: find(CATEGORIES, draft.category),
		familyIncome: /^\d+$/.test(draft.annualIncome ?? '') ? draft.annualIncome : '',
		gender: ({ Female: 'Female', Male: 'Male', 'Non-Binary / Other': 'Other', Other: 'Other' })[draft.gender],
		hasDisability: /^yes/i.test(draft.disability ?? '') ? true : /^no$/i.test(draft.disability ?? '') ? false : undefined,
		...(marks ? number <= 10 ? { cgpa: number } : number <= 100 ? { percentage: number } : {} : {}),
	};
	return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== ''));
}
export const loadDraft = () => { try { return readDraft(localStorage.getItem(KEY)); } catch { return {}; } };
export const clearDraft = () => { try { localStorage.removeItem(KEY); } catch { /* Nothing was stored. */ } };
