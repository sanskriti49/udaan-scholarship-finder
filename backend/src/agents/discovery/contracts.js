import { z } from 'zod';
import { CIRCUMSTANCES, LEVELS, STATES, STREAM_NAMES } from '../../engine/eligibilityLexicon.js';

export class DiscoveryError extends Error {
	constructor(code, message, details = {}) { super(message); this.name = 'DiscoveryError'; this.code = code; Object.assign(this, details); }
}

export const CATEGORIES = ['General', 'OBC', 'SC', 'ST', 'EWS'];
export const COMMUNITIES = ['VJNT', 'SBC', 'SEBC', 'EBC', 'DNT', 'Navbouddha'];
export const GENDERS = ['Female', 'Male', 'Other'];

/** Every bound on a search in one place. */
export const LIMITS = {
	laneResults: 150, pool: 400, laneAttempts: 2, laneTimeoutMs: 5000, retryDelayMs: 150, loadBatch: 40,
	fewResults: 5, results: 150, ineligibleResults: 40, laneReuseMs: 10 * 60 * 1000, goalChars: 1000, retentionDays: 7,
};

const optional = schema => schema.nullish().transform(value => value ?? undefined);
const unique = schema => z.array(schema).max(24).transform(values => [...new Set(values)]);
export const applicantSchema = z.strictObject({
	educationLevel: optional(z.enum(LEVELS)), stream: optional(z.enum(STREAM_NAMES)), studyYear: optional(z.number().int().min(1).max(7)),
	state: optional(z.enum(STATES)), studyState: optional(z.enum(STATES)), gender: optional(z.enum(GENDERS)), casteCategory: optional(z.enum(CATEGORIES)),
	communities: optional(unique(z.enum(COMMUNITIES))), communitiesComplete: optional(z.boolean()),
	familyIncome: optional(z.number().min(0).max(1e10)), percentage: optional(z.number().min(0).max(100)), cgpa: optional(z.number().min(0).max(10)), age: optional(z.number().int().min(3).max(100)),
	hasDisability: optional(z.boolean()), isMinority: optional(z.boolean()),
	circumstances: optional(unique(z.enum(CIRCUMSTANCES.map(item => item.key)))), circumstancesComplete: optional(z.boolean()),
});
const goalSchema = optional(z.string().trim().max(LIMITS.goalChars));

/** `useSavedProfile: false` means the form already shows the profile, so a blank there is deliberate. */
export const searchSchema = z.strictObject({ applicant: applicantSchema.default({}), goal: goalSchema, skipClarification: optional(z.boolean()), useSavedProfile: optional(z.boolean()) });
export const continueSchema = z.strictObject({ applicant: applicantSchema.optional(), goal: goalSchema, skipClarification: optional(z.boolean()), useSavedProfile: optional(z.boolean()) });
export const searchIdSchema = z.string().regex(/^[a-f\d-]{36}$/i);

export function parseInput(schema, value) {
	const result = schema.safeParse(value ?? {});
	if (result.success) return result.data;
	const issue = result.error.issues[0], field = issue.path.filter(part => typeof part === 'string').at(-1);
	throw new DiscoveryError('INVALID_SEARCH_INPUT', field ? `Check the value for ${field.replace(/([A-Z])/g, ' $1').toLowerCase()}.` : 'Check the search details and try again.', { field });
}
