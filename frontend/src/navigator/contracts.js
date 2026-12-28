export const FIELDS = {
	educationLevel: { label: "Education level", options: ["Class 10", "Class 12", "Diploma", "UG", "PG", "PhD"] },
	state: { label: "Home state" }, familyIncome: { label: "Family income a year (₹)", max: Number.MAX_SAFE_INTEGER },
	percentage: { label: "Last exam marks (%)", max: 100 }, cgpa: { label: "CGPA", max: 10 },
	stream: { label: "Course" }, gender: { label: "Gender", options: ["Male", "Female", "Other"] },
	casteCategory: { label: "Category", options: ["General", "SC", "ST", "OBC", "EWS"] },
	hasDisability: { label: "Disability", options: [["true", "Yes"], ["false", "No"]] },
	studyYear: { label: "Year of study", max: 7 },
	isMinority: { label: "Minority community", options: [["true", "Yes"], ["false", "No"]] },
};
const FIELD_COUNT = Object.keys(FIELDS).length;
export const PROMPTS = [
	{ label: "What am I eligible for?", goal: "Help me find scholarships I'm eligible for." },
	{ label: "Help with hostel costs", goal: "Find scholarships that could help with tuition and hostel costs." },
	{ label: "What documents will I need?", goal: "Which documents do scholarships for students like me usually ask for?" },
	{ label: "Explain the conditions", goal: "Help me find scholarship guidelines and the conditions I should check." },
];
export const validRunId = id => typeof id === "string" && /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(id);
export function researchQuotaNotice(run) {
	if (run?.status !== "quota_exhausted") return null;
	if (run.error?.code === "QUOTA_EXHAUSTED") return {
		label: "Today’s limit has been reached",
		message: "Udaan can answer a limited number of questions each day, shared by everyone. Your progress is saved. Asking a new question won’t reset the limit.",
	};
	if (run.error?.code === "PROVIDER_QUOTA") return {
		label: "The AI service is busy",
		message: "It has reached its limit for now. Your progress is saved, so you can continue shortly.",
	};
	return null;
}
export function researchRetryTime(value) {
	return typeof value === "string" && Number.isFinite(Date.parse(value))
		? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata", timeZoneName: "short" }).format(new Date(value)) : null;
}
const integer = value => Number.isSafeInteger(value) && value >= 0;
const string = (value, max = 3000) => typeof value === "string" && value.length <= max;
const date = value => typeof value === "string" && Number.isFinite(Date.parse(value));
const nullableString = value => value == null || string(value);
const invalid = () => { throw new Error("The server returned an unsupported research result. Refresh to recover saved progress."); };
const validRetrieval = value => value && ['match', 'mismatch', 'unknown'].includes(value.status)
	&& Array.isArray(value.conditions) && value.conditions.length <= 19 && value.conditions.every(item => /^(c\d|c1[01]|q[0-5]|t0)$/.test(item.id)
		&& string(item.label, 1000) && (item.explanation == null || string(item.explanation, 2400)) && ['metadata', 'ranking', 'evidence', 'rules'].includes(item.stage) && ['match', 'mismatch', 'unknown'].includes(item.status)
		&& ['recorded_metadata', 'metadata_missing_or_conflicting', 'requires_evidence_review', 'recorded_rules'].includes(item.reason)
		&& Array.isArray(item.evidenceIds) && item.evidenceIds.length <= 5 && item.evidenceIds.every(id => /^ev_[a-f\d]{40}$/.test(id))
		&& (item.ruleRequirements == null || (Array.isArray(item.ruleRequirements) && item.ruleRequirements.length <= 3 && item.ruleRequirements.every(text => string(text, 1000))))
		&& (item.status === 'unknown' || ((item.stage === 'metadata' && item.reason === 'recorded_metadata') || (item.stage === 'rules' && item.reason === 'recorded_rules'))))
	&& new Set(value.conditions.map(item => item.id)).size === value.conditions.length
	&& value.status === (value.conditions.some(item => item.status === 'mismatch') ? 'mismatch' : !value.conditions.length || value.conditions.some(item => item.status === 'unknown') ? 'unknown' : 'match');
export const providerLabel = provider => ({ groq: 'Groq', gemini: 'Google Gemini' })[provider] ?? 'the configured AI service';
export const retrievalLabel = status => ({ match: 'Matches what you asked for', mismatch: 'Doesn’t match what you asked for', unknown: 'Some details still need checking' })[status];
export const qualificationLabel = status => ({ supported: 'Looks promising', needs_verification: 'Needs checking', excluded: 'Doesn’t fit' })[status];
export const candidateStatus = entry => entry.matching?.status === 'failed' ? 'excluded' : entry.qualification?.status ?? 'needs_verification';
const validQualification = value => value && ['supported', 'needs_verification', 'excluded'].includes(value.status)
    && ['supported', 'unresolved', 'reasons'].every(key => Array.isArray(value[key]) && value[key].length <= 32 && value[key].every(text => string(text, 3000)))
    && (value.status !== 'excluded' || value.reasons.length > 0)
    && (value.status !== 'supported' || (!value.unresolved.length && !value.reasons.length));
export function safeSourceUrl(value) {
	try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? url.href : null; } catch { return null; }
}

const SOURCE_REASONS = {
	same_bytes: "The official page hasn’t changed since we saved it.",
	different_bytes: "The official page has changed since we saved it. Check the conditions and dates there.",
	unregistered_source: "We couldn’t check this page again, as it isn’t one we can reload.",
	unsupported_snapshot: "We couldn’t check this page again, as it can’t be compared automatically.",
	blocked: "We couldn’t check this page again, as the website didn’t let us in.",
	timeout: "We couldn’t check this page again, as the website took too long.",
	fetch_failed: "We couldn’t check this page again, as the website didn’t send a readable page.",
};
export const sourceCheckText = check => check ? SOURCE_REASONS[check.reason] : "Not checked again for this question";
const fieldList = value => Array.isArray(value) && value.length <= FIELD_COUNT && value.every(field => Object.hasOwn(FIELDS, field));
const SOURCES = ['saved', 'entered', 'question', 'answered'];
/** Which of the applicant's details a run used, and where each came from. Never their values. */
const validApplicant = value => value && typeof value.sources === 'object' && value.sources !== null
	&& Object.entries(value.sources).every(([field, source]) => Object.hasOwn(FIELDS, field) && SOURCES.includes(source))
	&& Array.isArray(value.conflicts) && value.conflicts.length <= 2 * FIELD_COUNT && value.conflicts.every(item => Object.hasOwn(FIELDS, item.field) && SOURCES.includes(item.used) && SOURCES.includes(item.over))
	&& fieldList(value.assumed ?? []) && fieldList(value.outdated ?? []) && fieldList(value.missing ?? []) && fieldList(value.ignored ?? []) && (value.savedAt == null || date(value.savedAt));
const PHASES = ['open', 'upcoming', 'announced', 'undated', 'closed', 'previous'];
/** Which round a scheme is in, what it asks for and where to apply. Each part is optional, as older saved answers have none. */
const validCycle = cycle => cycle == null || (PHASES.includes(cycle.phase) && nullableString(cycle.session) && string(cycle.currentSession, 20) && string(cycle.notice, 1000));
const validCriteria = list => list == null || (Array.isArray(list) && list.length <= 14 && list.every(item => string(item.requirement, 400) && string(item.field, 40) && ['passed', 'failed', 'unknown'].includes(item.status) && nullableString(item.reason)));
const validLink = link => link == null || (string(link.url, 2048) && ['apply', 'portal'].includes(link.kind) && typeof link.official === 'boolean' && nullableString(link.host));
const validFacts = entry => validCycle(entry.cycle) && validCriteria(entry.criteria) && validLink(entry.applyLink) && (entry.benefit == null || (string(entry.benefit.text, 300) && nullableString(entry.benefit.basis) && nullableString(entry.benefit.frequency)))
	&& (entry.verifiedFrom == null || (nullableString(entry.verifiedFrom.url) && (entry.verifiedFrom.checkedAt == null || date(entry.verifiedFrom.checkedAt))));
const validSourceCheck = check => check && /^[a-f\d]{24}$/i.test(check.snapshotId) && safeSourceUrl(check.url) && date(check.checkedAt)
	&& Object.hasOwn(SOURCE_REASONS, check.reason) && check.status === (check.reason === "same_bytes" ? "unchanged" : check.reason === "different_bytes" ? "changed" : "unavailable");

export function selectedProfile(values, fields = Object.keys(FIELDS)) {
	const result = {};
	for (const key of fields) {
		if (!Object.hasOwn(FIELDS, key)) continue;
		const value = values[key];
		if (value == null || String(value).trim() === "") continue;
		if (FIELDS[key].max !== undefined) {
			const number = Number(value);
			if (!Number.isFinite(number) || number < 0 || number > FIELDS[key].max) throw new Error(`Review ${FIELDS[key].label.toLowerCase()}.`);
			result[key] = number;
		} else if (["hasDisability", "isMinority"].includes(key)) {
			if (![true, false, "true", "false"].includes(value)) throw new Error(`Review ${FIELDS[key].label.toLowerCase()}.`);
			result[key] = value === true || value === "true";
		} else {
			if (!string(value, 200)) throw new Error(`Review ${FIELDS[key].label.toLowerCase()}.`);
			result[key] = value.trim();
		}
	}
	return result;
}

export function parseRun(value) {
	const r = value;
	if (r?.provider != null && (!['groq', 'gemini'].includes(r.provider) || !string(r.model, 150) || !/^[a-zA-Z\d][a-zA-Z\d._/-]{0,149}$/.test(r.model))) invalid();
	if (!r || !validRunId(r.runId) || !integer(r.revision) || !["ready", "queued", "running", "awaiting_input", "completed", "cancelled", "partial", "interrupted", "quota_exhausted"].includes(r.status)
		|| !date(r.createdAt) || !date(r.expiresAt) || !string(r.goal, 1000) || !integer(r.limits?.maxModelCalls) || !integer(r.limits?.maxToolCalls)
		|| !["modelCalls", "toolCalls", "inputTokens", "outputTokens", "reportedModelCalls"].every(key => integer(r.usage?.[key])) || typeof r.usage.tokenUsageIncomplete !== "boolean"
		|| !Array.isArray(r.events) || r.events.length > 100 || r.events.some(e => !integer(e.sequence) || !["model_started", "model_completed", "model_failed", "model_retrying", "tool_started", "tool_completed", "tool_failed"].includes(e.type) || (e.tool != null && !string(e.tool, 80)) || (e.resultCount != null && !integer(e.resultCount)))) invalid();
	if (r.collectedPassageCount != null && (!integer(r.collectedPassageCount) || r.collectedPassageCount > 48)) invalid();
	if (r.workflow != null && !["legacy", "catalogue_v1", 'adaptive_v2'].includes(r.workflow)) invalid();
	if (r.catalogueNoAI != null && typeof r.catalogueNoAI !== "boolean") invalid();
	if (r.clarification != null && (r.clarification.kind !== "clarification" || !Array.isArray(r.clarification.fields) || !r.clarification.fields.length || r.clarification.fields.length > 3 || r.clarification.fields.some(field => !Object.hasOwn(FIELDS, field)))) invalid();
	if (r.error != null && (!string(r.error.code, 80) || !string(r.error.message) || (r.error.retryAt != null && !date(r.error.retryAt)))) invalid();
	if (r.applicant != null && !validApplicant(r.applicant)) invalid();
	if (r.plan != null) {
		const p = r.plan;
		if (p.alternativesSearched != null && typeof p.alternativesSearched !== 'boolean') invalid();
		if (Array.isArray(p.research?.gaps) && p.research.gaps.some(gap => gap.missingFields != null && (!Array.isArray(gap.missingFields) || gap.missingFields.length > FIELD_COUNT || gap.missingFields.some(field => !Object.hasOwn(FIELDS, field))))) invalid();
		if (p.research != null && (p.research.version !== 1 || !['source_coverage_gap', 'available_actions_exhausted', 'budget_exhausted', 'model_stopped'].includes(p.research.stopReason)
			|| !integer(p.research.decisions) || p.research.decisions > 2 || !Array.isArray(p.research.actions) || p.research.actions.length > 12 || p.research.actions.some(action => !string(action.tool, 80) || !string(action.status, 50) || (action.schemeId != null && !/^[a-f\d]{24}$/.test(action.schemeId)) || (action.resultCount != null && (!integer(action.resultCount) || action.resultCount > 4)))
			|| !Array.isArray(p.research.gaps) || p.research.gaps.length > 8 || p.research.gaps.some(gap => (gap.schemeId != null && !/^[a-f\d]{24}$/.test(gap.schemeId)) || !string(gap.title) || !string(gap.message) || typeof gap.attemptedOfficialSource !== 'boolean' || !['missing_source', 'incomplete_source', 'outdated_source', 'interpretation_needed', 'uncertain_identity', 'conflicting_source', 'unreliable_extraction', 'unexamined', 'catalogue_coverage', 'missing_student'].includes(gap.kind) || !Array.isArray(gap.requirementIds) || gap.requirementIds.length > 19 || gap.requirementIds.some(id => !/^(?:c\d|c1[01]|q[0-5]|t0)$/.test(id))))) invalid();
		if (p.providedFields != null && (!Array.isArray(p.providedFields) || p.providedFields.length > 12 || p.providedFields.some(field => !Object.hasOwn(FIELDS, field)))) invalid();
		if (p.targets != null && (!Array.isArray(p.targets) || p.targets.length > 12 || new Set(p.targets.map(target => target.id)).size !== p.targets.length || p.targets.some(target => !/^s(?:\d|1[01])$/.test(target.id) || !string(target.name, 200) || !target.name.trim() || !['not_found', 'excluded', 'reviewed', 'needs_evidence'].includes(target.status) || ['candidateIds', 'excludedIds'].some(key => !Array.isArray(target[key]) || target[key].length > 8 || target[key].some(id => !/^[a-f\d]{24}$/.test(id)))))) invalid();
		if (p.answer?.diagnostics?.some(d => d.fields != null && (!Array.isArray(d.fields) || d.fields.length > 9 || d.fields.some(field => !['schemeId', 'requirementId', 'status', 'explanation', 'evidence', 'evidenceId', 'quote', 'relation', 'dependsOn'].includes(field))))) invalid();
		if (p.answer?.inputCharacters != null && (!integer(p.answer.inputCharacters) || p.answer.inputCharacters > 32000)) invalid();
		if (p.answer?.truncation != null && (typeof p.answer.truncation !== 'object' || !integer(p.answer.truncation.trimmedPassages) || !integer(p.answer.truncation.trimmedEvaluations) || !integer(p.answer.truncation.omittedConditionsCount) || !integer(p.answer.truncation.omittedCandidates) || !Array.isArray(p.answer.truncation.truncatedSchemes) || p.answer.truncation.truncatedSchemes.length > 60 || p.answer.truncation.truncatedSchemes.some(id => !string(id, 64)))) invalid();
		if (p.answer != null && (![1, 2].includes(p.answer.version) || !['answered', 'partial'].includes(p.answer.status) || !nullableString(p.answer.reason) || !string(p.answer.message) || !/^[a-f\d]{64}$/.test(p.answer.fingerprint) || !integer(p.answer.assessedConditions) || p.answer.assessedConditions > 30 || (p.answer.cacheHit != null && typeof p.answer.cacheHit !== 'boolean'))) invalid();
		if (p.answer?.version === 2 && (!integer(p.answer.acceptedAssessments) || !integer(p.answer.rejectedAssessments) || p.answer.acceptedAssessments + p.answer.rejectedAssessments > 30 || typeof p.answer.recoverable !== 'boolean' || !Array.isArray(p.answer.diagnostics) || p.answer.diagnostics.length > 60 || p.answer.diagnostics.some(d => !/^[A-Z_]{3,60}$/.test(d.code) || (d.index != null && (!integer(d.index) || d.index > 29)) || (d.schemeId != null && !/^[a-f\d]{24}$/.test(d.schemeId)) || (d.requirementId != null && !/^(?:c\d|c1[01]|q[0-5]|t0)$/.test(d.requirementId))))) invalid();
		if (p.preparation != null && !["collected_evidence", "catalogue"].includes(p.preparation)) invalid();
		if (p.aiAssistance != null && !["search_planning", "unavailable", "not_requested"].includes(p.aiAssistance)) invalid();
		if (p.intent != null && (!["interpreted", "unavailable", "needs_clarification"].includes(p.intent.status) || !nullableString(p.intent.reason)
			|| ["constraints", "questions", "unresolved", "ambiguities"].some(key => !Array.isArray(p.intent[key]) || p.intent[key].length > 12 || p.intent[key].some(item => !string(item, 1000))))) invalid();
		if (p.intent?.requirements != null && (!Array.isArray(p.intent.requirements) || p.intent.requirements.length > 19 || p.intent.requirements.some(item => !string(item.id, 4) || !string(item.label, 1000) || !['metadata', 'ranking', 'evidence', 'rules'].includes(item.stage)))) invalid();
		if (p.coverage != null) {
			if (['reviewed', 'excluded', 'deferred'].some(key => !Array.isArray(p.coverage[key]) || p.coverage[key].length > 8 || p.coverage[key].some(item => !/^[a-f\d]{24}$/.test(item.schemeId) || !string(item.title)))) invalid();
			if ([...p.coverage.reviewed, ...p.coverage.excluded].some(entry => entry.region != null && !string(entry.region, 200))) invalid();
			if ([...p.coverage.reviewed, ...p.coverage.excluded].some(item => !validRetrieval(item) || typeof item.examined !== 'boolean') || p.coverage.excluded.some(item => item.status !== 'mismatch' && item.qualification?.status !== 'excluded')) invalid();
		}
		if (p.coverage && [...p.coverage.reviewed, ...p.coverage.excluded].some(item => item.qualification != null && !validQualification(item.qualification))) invalid();
		if (p.kind !== "plan" || !date(p.generatedAt) || !string(p.caveat) || !["review_required", "insufficient_evidence"].includes(p.outcome) || !Array.isArray(p.entries) || p.entries.length > 5) invalid();
		if (p.answer?.version === 2 && p.answer.status === 'answered'
			&& (!p.entries.length || p.answer.diagnostics.length || p.answer.rejectedAssessments
				|| p.entries.some(e => e.answer?.conditions?.some(c => c.status === 'unknown')))) invalid();
		if (p.leads != null && (!Array.isArray(p.leads) || p.leads.length > 4 || p.leads.some(lead => !/^[a-f\d]{24}$/.test(lead.schemeId) || !string(lead.title) || !nullableString(lead.organization) || !nullableString(lead.region) || (lead.deadline != null && !date(lead.deadline)) || !lead.cycle || !validFacts(lead)))) invalid();
		if (p.selection != null && typeof p.selection.currentOnly !== 'boolean') invalid();
		for (const e of p.entries) {
			if (!validFacts(e)) invalid();
			if (e.benefit != null && (!string(e.benefit.text, 300) || !nullableString(e.benefit.basis))) invalid();
			if (e.documents != null && (!Array.isArray(e.documents) || e.documents.length > 15 || e.documents.some(item => !string(item.name, 200) || typeof item.required !== 'boolean' || typeof item.cited !== 'boolean'))) invalid();
			if (!nullableString(e.guidelinesLink)) invalid();
			if (e.relationship != null && (e.relationship !== 'alternative' || !Array.isArray(e.alternativeFor) || !e.alternativeFor.length || e.alternativeFor.length > 12 || e.alternativeFor.some(id => !p.targets?.some(target => target.id === id)) || e.targetIds?.length)) invalid();
			if (e.alternativeFor != null && e.relationship !== 'alternative') invalid();
			if (e.region != null && !string(e.region, 200)) invalid();
			if (e.targetIds != null && (!Array.isArray(e.targetIds) || e.targetIds.length > 12 || e.targetIds.some(id => !p.targets?.some(target => target.id === id && target.candidateIds.includes(e.schemeId))))) invalid();
			if (e.answer?.fundingRelevance != null && !['supported', 'contradicted', 'unknown'].includes(e.answer.fundingRelevance)) invalid();
			if (e.answer?.conditions?.some(c => (c.validationCode != null && !/^[A-Z_]{3,60}$/.test(c.validationCode)) || (c.dependsOn != null && (!Array.isArray(c.dependsOn) || c.dependsOn.length > 19 || c.dependsOn.some(id => !e.retrieval?.conditions.some(r => r.id === id)))) || c.evidence?.some(proof => proof.span != null && (!integer(proof.span.charStart) || !integer(proof.span.charEnd) || !e.citations?.some(citation => citation.id === proof.evidenceId && proof.span.charStart >= citation.evidence.charStart && proof.span.charEnd <= citation.evidence.charEnd && citation.evidence.quote.slice(proof.span.charStart - citation.evidence.charStart, proof.span.charEnd - citation.evidence.charStart) === proof.quote))))) invalid();
			if (e.answer != null && (!p.answer || typeof e.answer.concern !== 'boolean' || !string(e.answer.limitation) || (e.answer.scopeNotice != null && !string(e.answer.scopeNotice, 300)) || !Array.isArray(e.answer.conditions) || e.answer.conditions.length > 19 || new Set(e.answer.conditions.map(c => c.requirementId)).size !== e.answer.conditions.length || e.answer.conditions.some(c =>
				!e.retrieval?.conditions.some(r => r.id === c.requirementId) || !string(c.label, 1000) || !['supported', 'contradicted', 'unknown'].includes(c.status) || !['recorded_check', 'source_interpretation', 'unresolved'].includes(c.basis) || !string(c.explanation, 1000)
				|| !Array.isArray(c.evidence) || c.evidence.length > 3 || c.evidence.some(proof => !['supports', 'contradicts'].includes(proof.relation) || !string(proof.quote, 1400) || !proof.quote.trim() || !e.citations?.some(citation => citation.id === proof.evidenceId && citation.evidence.quote.includes(proof.quote)))
				|| (c.basis === 'source_interpretation' && c.status !== 'unknown' && !c.evidence.length)))) invalid();
			if (e.qualification != null && (!validQualification(e.qualification) || (e.matching?.status === 'failed' && e.qualification.status !== 'excluded') || (e.qualification.status === 'supported' && (e.matching?.status !== 'passed' || e.retrieval?.status !== 'match')))) invalid();
			if (e.retrieval != null && (!validRetrieval(e.retrieval) || e.retrieval.status === 'mismatch' || e.retrieval.conditions.some(item => item.evidenceIds.some(id => !e.citations?.some(c => c.id === id))))) invalid();
			if (!/^[a-f\d]{24}$/.test(e.schemeId) || !string(e.title) || !nullableString(e.organization) || !nullableString(e.academicYear)
				|| !["open", "closing_soon", "upcoming", "closed", "unknown"].includes(e.status) || !string(e.statusReason) || typeof e.stale !== "boolean"
				|| (e.deadline != null && !date(e.deadline)) || (e.lastVerifiedAt != null && !date(e.lastVerifiedAt))
				|| !["passed", "failed", "unknown"].includes(e.matching?.status) || !["passedCount", "failedCount", "unknownCount"].every(key => integer(e.matching[key]))
				|| !Array.isArray(e.matching.missingFields) || e.matching.missingFields.some(f => !Object.hasOwn(FIELDS, f))
				|| !Array.isArray(e.nextSteps) || e.nextSteps.length > 10 || e.nextSteps.some(step => !string(step))
				|| !Array.isArray(e.citations) || !e.citations.length || e.citations.length > 5) invalid();
			if (e.sourceChecks != null && (!Array.isArray(e.sourceChecks) || e.sourceChecks.length > 12 || e.sourceChecks.some(check => !validSourceCheck(check)) || new Set(e.sourceChecks.map(check => check.snapshotId)).size !== e.sourceChecks.length)) invalid();
			for (const c of e.citations) {
				if (c.relevance != null && !["query_match", "scheme_context"].includes(c.relevance)) invalid();
				if (!/^ev_[a-f\d]{40}$/.test(c.id) || c.schemeId !== e.schemeId || !string(c.evidence?.quote, 2000) || !safeSourceUrl(c.evidence.url)
					|| !integer(c.evidence.charStart) || !integer(c.evidence.charEnd) || c.evidence.charEnd <= c.evidence.charStart
					|| (c.evidence.page != null && (!integer(c.evidence.page) || c.evidence.page < 1))) invalid();
			}
		}
	}
	if (r.status === "completed" && !r.plan) invalid();
	if (r.status === "awaiting_input" && !r.clarification) invalid();
	return { runId: r.runId, revision: r.revision, goal: r.goal, status: r.status, createdAt: r.createdAt, expiresAt: r.expiresAt,
		...(r.provider ? { provider: r.provider, model: r.model } : {}),
		limits: r.limits, usage: r.usage, events: r.events, clarification: r.clarification, plan: r.plan, error: r.error,
		collectedPassageCount: r.collectedPassageCount ?? 0, workflow: r.workflow ?? "legacy", applicant: r.applicant ?? r.plan?.applicant ?? null, catalogueNoAI: r.catalogueNoAI ?? false };
}

const STATUS_WORDS = { match: 'fits', supported: 'fits', mismatch: 'doesn’t fit', contradicted: 'doesn’t fit', unknown: 'to check' };
const TARGET_WORDS = { reviewed: 'we read its rules, see below', not_found: 'we don’t have this scheme on record', excluded: 'one of its rules doesn’t match what you told us', needs_evidence: 'we couldn’t check its rules this time' };
const dayText = value => new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** The whole answer as plain lines, which the PDF then lays out. */
export function planText(run) {
	const { plan } = run, intent = plan.intent, detailed = intent?.requirements?.length > 0;
	return ["UDAAN NAVIGATOR: YOUR ANSWER", `Question: ${run.goal}`, `Prepared: ${plan.generatedAt}`, plan.caveat,
		...(plan.answer ? [plan.answer.message] : []),
		...(plan.preparation === "collected_evidence" ? ["We stopped early, so this is a partial answer from what we’d already read. No more AI was used."] : []),
		...(plan.preparation === "catalogue" ? [plan.aiAssistance === "search_planning" ? "AI helped us understand your question. The results come from the rules we have on record." : "This was put together without AI, from the rules we have on record."] : []),
		"Everything here comes from official text we’ve saved. Check the official website for the current rules.",
		...(plan.research?.gaps.length || plan.research?.stopReason === 'budget_exhausted' ? ['What we couldn’t confirm', ...plan.research.gaps.map(gap => `${gap.title}: ${gap.message}`), ...(plan.research.stopReason === 'budget_exhausted' ? ['We reached the limit for one question, so some conditions weren’t checked.'] : [])] : []),
		...(intent ? [...(intent.status === 'unavailable' ? ['We weren’t sure what you meant, so these results aren’t matched to your question yet.'] : []),
			...(intent.requirements ?? []).map(item => `You asked about: ${item.label}`),
			...(detailed ? [] : intent.constraints.map(text => `You asked about: ${text}`)), ...intent.questions.map(text => `You wanted to know: ${text}`),
			...(detailed ? [] : intent.unresolved.map(text => `Still to check: ${text}`)), ...intent.ambiguities.map(text => `Please clear up: ${text}`)] : []),
		...(plan.targets ?? []).map(target => `Scheme you asked about: ${target.name} (${TARGET_WORDS[target.status]})`),
		...(plan.coverage ? ['What we checked',
			...[...plan.coverage.reviewed, ...plan.coverage.excluded].flatMap(item => [`${item.title}: ${item.qualification?.status === "excluded" ? qualificationLabel("excluded") : retrievalLabel(item.status)}`,
				...(item.qualification?.reasons ?? []).map(reason => `Doesn’t fit: ${reason}`), ...item.conditions.map(condition => `- ${condition.label}: ${STATUS_WORDS[condition.status]}`)]),
			...plan.coverage.deferred.map(item => `${item.title}: we didn’t get to this one`)] : []),
		...plan.entries.flatMap(entry => ["", entry.title, ...(entry.relationship === 'alternative' ? ["This is a different scheme from the one you asked about. It has its own conditions."] : []), qualificationLabel(candidateStatus(entry)),
			`You could get: ${entry.benefit?.text ?? "Not stated. Check the official page."}${entry.benefit?.frequency ? ` (paid: ${entry.benefit.frequency.toLowerCase()})` : ""}`, ...(entry.cycle ? [`This year’s round: ${entry.cycle.notice}`] : []), ...(entry.criteria?.length ? ["Eligibility conditions:", ...entry.criteria.map(item => `- ${item.requirement} (${{ passed: "you fit", failed: "you don’t fit", unknown: "to check" }[item.status]})`)] : []), `Last date to apply: ${entry.deadline ? dayText(entry.deadline) : "Not announced. Check the official page."}`, `Academic session: ${entry.cycle?.session ?? entry.academicYear ?? "Not recorded"}`,
			...(entry.qualification?.supported ?? []).map(text => `Fits: ${text}`), ...(entry.qualification?.unresolved ?? []).map(text => `Still to check: ${text}`), ...(entry.qualification?.reasons ?? []).map(text => `Doesn’t fit: ${text}`), entry.statusReason,
			...(entry.answer ? [entry.answer.limitation, ...entry.answer.conditions.flatMap(c => [`${c.label}: ${STATUS_WORDS[c.status]}. ${c.explanation}`, ...c.evidence.map(proof => `Quote: ${proof.quote}\nSource: ${entry.citations.find(c => c.id === proof.evidenceId).evidence.url}`)])] : []),
			...(entry.documents?.length ? [`Documents to keep ready: ${entry.documents.map(item => item.required ? item.name : `${item.name} (if it applies)`).join(', ')}`] : []),
			...(safeSourceUrl(entry.applicationLink) ? ["Where to apply:", `Source: ${safeSourceUrl(entry.applicationLink)}`] : []),
			...(entry.sourceChecks ?? []).map(check => `${sourceCheckText(check)} Checked on ${dayText(check.checkedAt)}: ${check.url}`),
			...entry.citations.map(c => `Source: ${c.evidence.url}${c.evidence.locator ? ` (${c.evidence.locator})` : c.evidence.page ? ` (page ${c.evidence.page})` : ""}\nQuote: ${c.evidence.quote}`),
			...entry.nextSteps.map(step => `- ${step}`), "Only the scholarship provider can confirm you’re eligible."]), ...(plan.leads?.length ? ["", "Also listed for this year", ...plan.leads.map(lead => `${lead.title}: ${lead.cycle.notice}${lead.applyLink ? ` Source: ${lead.applyLink.url}` : ""}`)] : []), ...(plan.entries.length ? [] : ["We couldn’t find a scholarship that clearly fits this question."]),
		...(plan.answer?.reason ? ['', 'Technical details', plan.answer.reason, ...(plan.answer.diagnostics ?? []).map(d => `${d.code}${d.requirementId ? ` (${d.requirementId})` : ''}`)] : [])].join("\n");
}
