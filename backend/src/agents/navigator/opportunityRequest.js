/**
 * What a "find me scholarships" question asks for, read from the applicant's own words.
 *
 * The language model interprets the question, but it may file "show the deadline" as a policy
 * question, leave out where someone studies, or miss "currently available". These readings do not
 * depend on it. They only fill gaps: a condition the model did establish is never replaced here.
 */
import { isPresentationRequest, readGoal, sentencesOf } from '../discovery/applicant.js';

const AID = String.raw`(?:scholarships|fellowships|bursaries|grants|schemes|stipends|funding|financial\s+(?:aid|help|assistance|support)|scholarship(?!\s+(?:guidelines?|rules?|documents?|conditions?|portal|amount|scheme\b)))`;
const PAPERWORK = String.raw`(?:guidelines?|documents?|rules?|conditions?|certificates?|papers|requirements?|renew\w*|difference|compare)`;
const SEEKS = [
	new RegExp(String.raw`\b(?:find|show|list|search|suggest|recommend|look(?:ing)?\s+for|get|need|want|give)\b(?:(?!\b${PAPERWORK}\b)[^.?!;]){0,160}?\b${AID}\b(?!\s+(?:guidelines?|rules?|conditions?|documents?))`, 'i'),
	new RegExp(String.raw`\b(?:which|what|any)\s+(?!${PAPERWORK}\b)(?:(?!\b${PAPERWORK}\b)[\w-]+\s+){0,6}${AID}\b`, 'i'),
	new RegExp(String.raw`^\W*(?:(?!${PAPERWORK}\b)[\w.-]+\s+){0,5}${AID}\s+(?:for|available|open|in|that|i)\b`, 'i'),
];
/** True when the message asks for schemes to apply to, rather than about the rules of one. */
const DECLINED = /\b(?:do\s+not|don['’]?t|never|stop)\s+(?:\w+\s+)?(?:show|find|list|search|suggest|recommend|give|include|want|need)\b/i;
export const isOpportunityRequest = text => sentencesOf(text).some(sentence => !DECLINED.test(sentence) && SEEKS.some(pattern => pattern.test(sentence)));

const PAST = /\b(?:closed|expired|previous|past|old(?:er)?|earlier|last)\s+(?:\w+\s+){0,2}(?:years?|rounds?|editions?|sessions?|cycles?|scholarships?|schemes?)\b/i;
const FRAMING = /^(?:(?:government|govt|central|state|private|corporate|universit(?:y|ies)|institution(?:al|s)?|college|ngo|trusts?|foundations?|csr|current(?:ly)?|available|open|active|official|application|links?|amounts?|deadlines?|scholarships?|schemes?|opportunities|and|or|only)[\s,&/-]*)+$/i;

/** Details stated in the conversation, with later messages correcting earlier ones. */
export function statedFacts(messages) {
	const facts = {}, inferred = {};
	for (const { content } of messages) {
		const read = readGoal(content);
		Object.assign(facts, read.facts);
		// Only places carry over. An income limit in the question is never turned into the applicant's income here.
		for (const field of ['state', 'studyState']) if (read.inferred[field] !== undefined) inferred[field] = read.inferred[field];
	}
	const assumed = facts.state === undefined && inferred.state !== undefined ? ['state'] : [];
	return { facts: { ...inferred, ...facts }, assumed };
}

const within = (item, messages) => {
	const message = messages[item.source?.messageIndex]?.content, quote = item.source?.quote;
	return Boolean(message && quote) && sentencesOf(message).some(sentence => isPresentationRequest(sentence) && sentence.includes(quote.replace(/\s+/g, ' ').replace(/[.?!;]+$/, '').trim()));
};

/**
 * Completes a research plan with what the applicant wrote. Plans about a named scheme, or about
 * policy alone, are returned unchanged.
 */
export function completeRequest(plan, messages) {
	if (!plan || plan.targets?.some(target => target.operator === 'include')) return plan;
	const latest = messages.at(-1)?.content ?? '';
	// "Show the amount and deadline for each result" is answered by every result, so it is not a rule to look for in each source.
	const shown = plan.requirements.filter(item => item.field === 'question' && within(item, messages) || item.field === 'other' && item.id !== 't0' && [].concat(item.value).every(value => FRAMING.test(String(value))));
	const kept = plan.requirements.filter(item => !shown.includes(item)), asksPolicy = kept.some(item => item.field === 'question');
	if (!isOpportunityRequest(latest) && (asksPolicy || !messages.some(message => isOpportunityRequest(message.content)))) return plan;
	const dropped = new Set(shown.flatMap(item => [item.id, item.text ?? '', ...[].concat(item.value ?? []), `${item.field} ${[].concat(item.value ?? []).join(' ')}`]));
	const { facts, assumed } = statedFacts(messages);
	const year = kept.find(item => item.field === 'academicYear' && item.operator === 'include');
	return { ...plan, requirements: kept.map(item => item.parts ? { ...item, parts: item.parts.filter(id => !dropped.has(id)) } : item),
		discovery: plan.discovery.filter(text => !dropped.has(text)), queries: plan.queries.filter(text => !dropped.has(text)),
		seeking: true, currentOnly: !PAST.test(latest) && !year, openNow: readGoal(latest).needs.openNow, facts, ...(assumed.length ? { assumed } : {}) };
}

/** A plan for the same request when no language model was used. */
export function planFromWords(goal, conversation = []) {
	const messages = [...conversation, { role: 'user', content: goal }];
	if (!isOpportunityRequest(goal)) return null;
	return completeRequest({ version: 1, requirements: [], discovery: readGoal(goal).needs.terms, queries: [goal.slice(0, 300)] }, messages);
}
