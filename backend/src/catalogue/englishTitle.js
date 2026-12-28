/**
 * English wording for titles that a portal publishes only in another language.
 *
 * Machine translation is used, and it is never trusted blindly: it has been seen turning
 * "Scheduled Tribe" into "Scheduled Caste", which would send a student to the wrong scheme.
 * A translation is shown only when it names the same groups, stages and numbers as the original.
 */
import { createHash } from 'node:crypto';
import { categoriesIn, communitiesIn, isDisability, isMinority, isWomenOnly } from '../engine/eligibilityLexicon.js';

export const GLOSSARY_VERSION = 1;
const compact = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();

/** True when a title uses a script other than Latin, even beside English words. */
export const needsEnglish = value => /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(String(value ?? ''));

/** Official terms with one settled English form. They are general portal vocabulary, not scheme names. */
const GLOSSARY = [
	[/ಪರಿಶಿಷ್ಟ\s*ಪಂಗಡ(?:ಗಳಿಗೆ|ಗಳ|ದ)?/gu, 'Scheduled Tribe'],
	[/ಪರಿಶಿಷ್ಟ\s*ಜಾತಿ(?:ಗಳ|ಯ)?/gu, 'Scheduled Caste'],
	[/ಶುಲ್ಕ\s*ಮರು\s*ಪಾವತಿ/gu, 'fee reimbursement'],
	[/ಆಡಳಿತ\s*ಕೋಟಾ/gu, 'management quota'],
	[/ಕೇಂದ್ರ\s*ಪುರಸ್ಕೃತ/gu, 'centrally sponsored'],
	[/ಯಶಸ್ವಿ/gu, 'YASASVI'],
	[/ಸಮನ್ವಯ\s*ಶಿಕ್ಷಣದಡಿ/gu, 'under inclusive education,'],
	[/ಮುಖ್ಯಮಂತ್ರಿ/gu, "Chief Minister\u2019s"],
	[/ಕೃಷಿ\s*ಕಾರ್ಮಿಕ/gu, "Agricultural Labourers\u2019"],
	[/ಮೀನುಗಾರರ/gu, "Fishers\u2019"],
	[/ನೇಕಾರ/gu, "Weavers\u2019"],
	[/ಸಾರಿಗೆ(?=\s*ವಿದ್ಯಾನಿಧಿ)/gu, "Transport Workers\u2019"],
	[/ರೈತ\s*ವಿದ್ಯಾನಿಧಿ/gu, 'Raitha (farmer) Vidya Nidhi'],
	[/ವಿದ್ಯಾನಿಧಿ/gu, 'Vidya Nidhi'],
	[/ಶಿಷ್ಯ\s*ವೇತನ/gu, 'Shishya Vetana scholarship'],
];
export const withSettledTerms = text => GLOSSARY.reduce((value, [pattern, english]) => value.replace(pattern, ` ${english} `), compact(text)).replace(/\s+/g, ' ').replace(/\s+([,.;)])/g, '$1').trim();

const PRE = /\bpre[\s-]*matric\b|ಮೆಟ್ರಿಕ್\s*ಪೂರ್ವ/iu, POST = /\bpost[\s-]*matric\b|ಮೆಟ್ರಿಕ್\s*ನಂತರ/iu;
const MORE = /ಹೆಚ್ಚು/u, LESS = /ಕಡಿಮೆ/u;
const same = (a, b) => a.length === b.length && a.every(value => b.includes(value));
const groups = text => { const found = categoriesIn(text); return !found.includes('OBC') && /\bbackward\s+class/i.test(text) ? [...found, 'OBC'] : found; };

/** Whether an English wording makes the same promises as the original. */
export function agreesWithOriginal(original, english) {
	const from = compact(original), to = compact(english);
	if (!to || needsEnglish(to)) return false;
	if (!same(groups(from), groups(to)) || !same(communitiesIn(from), communitiesIn(to))) return false;
	if ([isDisability, isMinority, isWomenOnly].some(test => test(from) !== test(to))) return false;
	if (PRE.test(from) !== PRE.test(to) || POST.test(from) !== POST.test(to)) return false;
	const numbers = from.match(/\d+(?:\.\d+)?/g) ?? [], given = to.match(/\d+(?:\.\d+)?/g) ?? [];
	if (!numbers.every(number => given.includes(number))) return false;
	if (/ಲಕ್ಷ/u.test(from) && (MORE.test(from) && !/\b(?:above|more|over|exceed\w*)\b/i.test(to) || LESS.test(from) && !/\b(?:below|less|under|up\s*to|within)\b/i.test(to))) return false;
	return true;
}

export const tidyTitle = value => {
	const text = compact(value).replace(/\s+([,.;:)])/g, '$1').replace(/(\S)\((?=[^)]{2,})/g, '$1 (').replace(/\s*[.;,]$/, '').replace(/\bscholarship scholarship\b/gi, 'scholarship');
	return text.charAt(0).toUpperCase() + text.slice(1);
};
export const translationKey = text => createHash('sha256').update(`en|${GLOSSARY_VERSION}|${compact(text)}`).digest('hex');

/** @returns a checked English wording, or null when none can be trusted. */
export async function translateToEnglish(text, translate) {
	const settled = withSettledTerms(text);
	for (const input of settled === compact(text) ? [settled] : [settled, compact(text)]) {
		if (!needsEnglish(input)) { const plain = tidyTitle(input); if (agreesWithOriginal(text, plain)) return { english: plain, provider: 'glossary', sourceLanguage: null }; continue; }
		const result = await translate({ text: input, targetLanguage: 'en', sourceLanguage: 'auto' });
		const english = tidyTitle(result.translatedText);
		if (agreesWithOriginal(text, english)) return { english, provider: result.provider, sourceLanguage: result.sourceLanguage };
	}
	return null;
}
