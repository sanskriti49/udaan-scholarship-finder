import {
	Annotation,
	StateGraph,
	START,
	END,
	interrupt,
} from "@langchain/langgraph";
import { z } from "zod";
import { NavigatorError, CLARIFICATION_FIELDS } from "./contracts.js";
import { createResearchTools } from "./researchTools.js";
import {
	INTENT_PROMPT,
	INTENT_CORRECTION_PROMPT,
	intentMessages,
	parseResearchIntent,
	validateResearchIntent,
	compileResearchIntent,
	uninterpretedRequest,
	intentFailureMessage,
} from "./researchIntent.js";
import {
	answerContext,
	applyEvidenceAnswer,
	cachedAnswerResponse,
} from "./evidenceAnswer.js";
import { answerablePassage } from "./passages.js";
import {
	providedApplicantFields,
	needsEligibilityClarification,
} from "./retrievalCoverage.js";
import { relatedQuery } from "./relatedResearch.js";
import { balanceTargets } from "./researchTargets.js";
import {
	actionKey,
	initialResearch,
	observeResearch,
	researchActions,
	researchSelections,
	decisionMessages,
	parseDecision,
	researchReport,
	canPrepareFindings,
} from "./adaptiveResearch.js";
import { completeWithRetry, researchBudget } from "./executionBudgets.js";

export const CATALOGUE_WORKFLOW = "catalogue_v1";
const State = Annotation.Root({
	session: Annotation({ reducer: (_, update) => update, default: () => null }),
});
const recoverable = new Set([
	"PROVIDER_QUOTA",
	"QUOTA_EXHAUSTED",
	"MODEL_LIMIT",
	"MODEL_PROTOCOL",
	"INVALID_RESEARCH_INTENT",
	"INVALID_TOOL_ARGUMENTS",
	"PROVIDER_AUTH",
	"PROVIDER_REQUEST_REJECTED",
	"PROVIDER_TIMEOUT",
	"PROVIDER_UNAVAILABLE",
	"PROVIDER_RESPONSE_INVALID",
]);
const call = (name, args) => ({ name, args });

export const initialCatalogueSession = (
	goal,
	conversation = [],
	intent = null,
) => ({
	goal,
	conversation,
	intent,
	intentReport: null,
	context: { version: 1, evaluations: [], passages: [] },
	status: "ready",
	plan: null,
	clarification: null,
	pending: null,
	candidates: [],
	selections: [],
	cursor: 0,
	searches: 0,
	planner: "not_requested",
});

/** One extraction plus at most one checkpointed correction of a received invalid response. */
export function createCatalogueGraph({
	store,
	lease,
	provider,
	repository,
	sourceChecker,
	checkpointer,
	signal,
	allowances,
	noAI = false,
	adaptive = false,
	maxResearchDecisions = 1,
	maxResearchCandidates = 5,
	answerContextChars = 16000,
	deadline,
	timeoutMs,
	retryIntent = false,
	step = false,
	now = () => new Date(),
}) {
	const active = async () => {
		if (signal.aborted)
			throw new NavigatorError("CANCELLED", "This execution stopped.");
		return store.readControl
			? store.readControl(lease)
			: store.readLease(lease);
	};
	const event = (type, extra = {}) => {
		signal.throwIfAborted();
		return store.appendEvent(lease, type, extra);
	};
	const inference = (stage, input, keepRemaining = 0) =>
		completeWithRetry({
			provider,
			store,
			lease,
			allowances,
			stage,
			input,
			signal,
			deadline,
			timeoutMs,
			keepRemaining,
			onRetry: (error, delay) =>
				event("model_retrying", {
					action: stage.startsWith("research_decision")
						? "research_decision"
						: stage,
					code: error.code,
					delayMs: delay,
				}),
		});
	const budgetFor = (session, run) => {
		// A batch can replay from its checkpoint after reserving several local tools.
		// Plan against the current logical step. Mongo still enforces every actual reservation.
		const spent = Math.min(
			run.usage.toolCalls,
			run.usage.toolCalls -
				(run.toolReservations?.length ?? 0) +
				(session.toolStep ?? 0),
		);
		return {
			...run,
			usage: { ...run.usage, toolCalls: spent },
			limits: {
				...run.limits,
				maxToolCalls: session.budget?.maxToolCalls ?? run.limits.maxToolCalls,
			},
		};
	};
	const model = async ({ session }) => {
		const run = await active(),
			messages = intentMessages(session.goal, session.conversation ?? []);
		let interpreted = uninterpretedRequest(
				session.goal,
				noAI ? "NOT_REQUESTED" : "ATTEMPT_NOT_REPEATED",
				session.conversation,
			),
			intent = null,
			planner = "not_requested";
		// Only a completed, locally rejected response gets ONE correction. A
		// reserved/crashed correction is never repeated after reconstruction.
		const correcting =
			session.intentCorrection?.pending === true &&
			run.usage.modelCalls === session.intentCorrection.afterModelCalls;
		if (session.intent) {
			intent = validateResearchIntent(session.intent, messages);
			interpreted = compileResearchIntent(intent);
			planner = "search_planning";
		} else if (
			!noAI &&
			(run.usage.modelCalls === 0 ||
				correcting ||
				(retryIntent &&
					!session.intentCorrection?.pending &&
					run.usage.modelCalls < run.limits.maxModelCalls))
		) {
			let received = false;
			try {
				const correction = correcting
					? [
							{
								role: "system",
								content: `${INTENT_CORRECTION_PROMPT}\n${JSON.stringify(session.intentCorrection.diagnostics)}`,
							},
						]
					: [];
				const result = await inference(
					correcting ? "correct_intent" : "intent",
					{
						messages: [
							{ role: "system", content: INTENT_PROMPT },
							...correction,
							...messages,
						],
						mode: "research_intent",
					},
				);
				received = true;
				signal.throwIfAborted();
				await store.recordUsage(lease, result.usage ?? null);
				intent = parseResearchIntent(result, messages);
				interpreted = compileResearchIntent(intent);
				planner = "search_planning";
				await event(
					"model_completed",
					correcting ? { action: "correct_intent" } : {},
				);
			} catch (error) {
				if (!(error instanceof NavigatorError) || !recoverable.has(error.code))
					throw error;
				const current = await active();
				const correctionScheduled =
					received &&
					!correcting &&
					error.code === "INVALID_RESEARCH_INTENT" &&
					current.usage.modelCalls < current.limits.maxModelCalls;
				await event("model_failed", {
					...(correcting ? { action: "correct_intent" } : {}),
					...(correctionScheduled ? { correctionScheduled: true } : {}),
					code: error.code,
					...(error.intentDiagnostics
						? { validation: error.intentDiagnostics }
						: {}),
					...(error.providerDiagnostics
						? { provider: error.providerDiagnostics }
						: {}),
				});
				if (correctionScheduled) {
					// No invalid filters, claims or provider text enter the next stage.
					// interruptAfter(model) persists this state before another request.
					return {
						session: {
							...session,
							pending: null,
							intentCorrection: {
								pending: true,
								afterModelCalls: current.usage.modelCalls,
								diagnostics: error.intentDiagnostics ?? [],
							},
						},
					};
				}
				// An uninterpreted literal search cannot honor the request's exclusions
				// or audience. Stop; only the explicit catalogue action may bypass AI.
				const message =
					error.code === "INVALID_RESEARCH_INTENT"
						? intentFailureMessage(error)
						: [
									"MODEL_PROTOCOL",
									"INVALID_TOOL_ARGUMENTS",
									"PROVIDER_RESPONSE_INVALID",
							  ].includes(error.code)
							? "AI could not produce a usable interpretation."
							: error.message;
				const recovery =
					["PROVIDER_TIMEOUT", "PROVIDER_UNAVAILABLE"].includes(error.code) &&
					current.usage.modelCalls < current.limits.maxModelCalls
						? "Your question is saved. Continue to retry with the remaining allowance, or browse the catalogue without AI."
						: "You can explicitly browse the catalogue without AI, or review your question before retrying.";
				throw new NavigatorError(
					error.code,
					`${message} No catalogue search ran and your conditions have not been applied. ${recovery}`,
					error.retryAfterSeconds != null
						? { retryAfterSeconds: error.retryAfterSeconds }
						: {},
				);
			}
		} else if (!noAI)
			throw new NavigatorError(
				"INVALID_RESEARCH_INTENT",
				"The previous AI attempt did not produce a usable interpretation. Choose catalogue browsing without AI, or cancel and start a revised brief.",
			);
		const budget =
			adaptive && interpreted.retrieval
				? researchBudget(interpreted.retrieval, {
						maxToolCalls: run.limits.maxToolCalls,
						candidates: maxResearchCandidates,
						decisions: maxResearchDecisions,
						contextChars: answerContextChars,
					})
				: null;
		return {
			session: {
				...session,
				intentCorrection: null,
				planner,
				intent,
				intentReport: interpreted.report,
				retrieval: interpreted.retrieval ?? null,
				budget,
				pending:
					interpreted.report.status === "needs_clarification"
						? call("finishInvestigation", { selections: [] })
						: call("searchScholarships", interpreted.search),
			},
		};
	};
	const externalTool = (name) =>
		["retrieveOfficialGuideline", "checkOfficialSource"].includes(name);
	const tool = async ({ session }) => {
		const run = budgetFor(session, await active()),
			{ name, args } = session.pending;
		const operationId = actionKey(name, args, String(session.toolStep ?? 0));
		const interruptedAcquisition =
			externalTool(name) &&
			run.events.some(
				(event) =>
					event.type === "tool_started" &&
					event.tool === name &&
					(event.operationId === operationId ||
						(session.actionKey && event.actionId === session.actionKey)),
			);
		if (!noAI) {
			if (
				run.usage.toolCalls >= run.limits.maxToolCalls &&
				!run.toolReservations?.includes(operationId)
			)
				throw new NavigatorError(
					"TOOL_LIMIT",
					"The investigation reached its research budget.",
				);
			if (!interruptedAcquisition) await store.reserveTool(lease, operationId);
		}
		await event("tool_started", {
			tool: name,
			operationId,
			...(name === "searchScholarships" && args.scope === "alternatives"
				? { action: "find_alternatives" }
				: {}),
			...(adaptive && session.actionKey ? { actionId: session.actionKey } : {}),
		});
		const tools = createResearchTools({
			repository,
			profile: run.privateProfile,
			checkpoint: session.context,
			includeContext: true,
			retrieval: session.retrieval,
			signal,
			now,
			sourceChecker,
			reserveSourceCheck: () => store.reserveSourceCheck(lease),
		});
		let output;
		try {
			output = interruptedAcquisition
				? { kind: "tool_error", code: "SOURCE_ATTEMPT_INTERRUPTED" }
				: await tools.execute(name, args);
		} catch (error) {
			if (
				adaptive &&
				session.retrieval &&
				error instanceof NavigatorError &&
				[
					"SOURCE_CHECK_LIMIT",
					"SOURCE_CHECK_UNAVAILABLE",
					"SOURCE_TIMEOUT",
					"TOOL_UNAVAILABLE",
				].includes(error.code)
			)
				output = { kind: "tool_error", code: error.code };
			else {
				await event("tool_failed", { tool: name });
				if (error instanceof NavigatorError) throw error;
				throw new NavigatorError(
					"TOOL_UNAVAILABLE",
					"A catalogue tool could not finish. Saved progress can be refreshed.",
					{ cause: error },
				);
			}
		}
		await event(
			output.kind === "tool_error" ? "tool_failed" : "tool_completed",
			{
				tool: name,
				operationId,
				...(name === "searchScholarships" && args.scope === "alternatives"
					? { action: "find_alternatives" }
					: {}),
				...(name === "findGuidelinePassages" && output.passages
					? { resultCount: output.passages.length }
					: {}),
			},
		);
		const next = {
			...session,
			toolStep: (session.toolStep ?? 0) + 1,
			context: tools.exportState(),
			...(name === "searchScholarships" && args.scope === "alternatives"
				? { alternativesSearched: true }
				: {}),
		};
		if (name === "finishInvestigation")
			return {
				session: {
					...next,
					status: "ready",
					pending: null,
					plan: {
						...output,
						...(session.alternativesSearched
							? { alternativesSearched: true }
							: {}),
						preparation: "catalogue",
						aiAssistance: session.planner,
						intent: session.intentReport ?? null,
						...(adaptive && session.research
							? {
									research: researchReport(
										session,
										budgetFor(next, await active()),
									),
								}
							: {}),
						...(session.targetResults
							? {
									targets: session.targetResults.map((target) => ({
										...target,
										status: target.candidateIds.some((id) =>
											output.entries.some(
												(entry) =>
													entry.schemeId === id &&
													entry.relationship !== "alternative",
											),
										)
											? "reviewed"
											: target.status,
									})),
								}
							: {}),
						...(session.coverage ? { coverage: session.coverage } : {}),
					},
				},
			};
		if (adaptive && session.retrieval) {
			next.research = observeResearch(
				{ ...next, research: session.research ?? initialResearch() },
				name,
				args,
				output,
			);
			if (name === "searchScholarships" && output.kind === "search") {
				if (output.targets) next.targetResults = output.targets;
				next.coverage = {
					reviewed: next.research.cards
						.filter((card) =>
							next.context.passages.some(
								([, p]) => p.schemeId === card.schemeId,
							),
						)
						.map((card) => ({
							schemeId: card.schemeId,
							title: card.title,
							...card.retrieval,
							qualification: card.qualification,
							examined: true,
						})),
					deferred: next.research.cards
						.filter(
							(card) =>
								!next.context.passages.some(
									([, p]) => p.schemeId === card.schemeId,
								),
						)
						.map((card) => ({
							schemeId: card.schemeId,
							title: card.title,
							reason: card.research?.identityUnresolved
								? "scheme_identity_unconfirmed"
								: "research_pending",
						})),
					excluded: [
						...new Map(
							[
								...(session.coverage?.excluded ?? []),
								...output.excluded.map((card) => ({
									schemeId: card.schemeId,
									title: card.title,
									region: card.region,
									...card.retrieval,
									qualification: card.qualification,
									examined: false,
								})),
							].map((card) => [card.schemeId, card]),
						).values(),
					].slice(0, 8),
					discovery: output.discovery,
				};
			} else if (
				name === "findGuidelinePassages" &&
				output.kind === "passages"
			) {
				next.coverage = {
					...next.coverage,
					reviewed: next.research.cards
						.filter((card) =>
							next.context.passages.some(
								([, p]) => p.schemeId === card.schemeId,
							),
						)
						.map((card) => ({
							schemeId: card.schemeId,
							title: card.title,
							...card.retrieval,
							qualification: card.qualification,
							examined: true,
						})),
					deferred: next.coverage.deferred.filter(
						(card) =>
							!next.context.passages.some(
								([, p]) => p.schemeId === card.schemeId,
							),
					),
				};
			}
			next.selections = researchSelections(next);
			if (name === "requestClarification")
				return {
					session: { ...next, status: "awaiting_input", clarification: output },
				};
			if (name === "evaluateMatches") {
				const known = new Set(providedApplicantFields(next.retrieval)),
					fields = [
						...new Set(output.matches.flatMap((match) => match.missingFields)),
					]
						.filter((field) => !known.has(field))
						.slice(0, 1);
				const current = budgetFor(next, await active());
				return {
					session: {
						...next,
						pending:
							needsEligibilityClarification(next.retrieval) &&
							!next.research.clarified &&
							fields.length &&
							!canPrepareFindings(next) &&
							current.limits.maxToolCalls - current.usage.toolCalls >= 2
								? call("requestClarification", { fields })
								: call("finishInvestigation", { selections: next.selections }),
					},
				};
			}
			return { session: { ...next, pending: null } };
		}
		if (name === "evaluateMatches") {
			const provided = new Set(providedApplicantFields(session.retrieval));
			const fields = [
				...new Set(output.matches.flatMap((match) => match.missingFields)),
			]
				.filter((field) => !provided.has(field))
				.slice(0, 3);
			const current = budgetFor(next, await active());
			return {
				session: {
					...next,
					pending:
						needsEligibilityClarification(session.retrieval) &&
						fields.length &&
						(noAI || current.limits.maxToolCalls - current.usage.toolCalls >= 2)
							? call("requestClarification", { fields })
							: call("finishInvestigation", { selections: session.selections }),
				},
			};
		}
		if (name === "requestClarification")
			return {
				session: { ...next, status: "awaiting_input", clarification: output },
			};
		if (name === "searchScholarships") {
			next.searches++;
			// Empty results must not silently broaden or discard validated exclusions.
			// Leave room for finalization within the existing lifetime tool allowance.
			const current = budgetFor(next, await active());
			const available = current.limits.maxToolCalls - current.usage.toolCalls;
			// Preflight located useful policy locally, before allocating research
			// actions. Identity-only records cannot exhaust the research allowance.
			const researchable = output.schemes.filter(
				(scheme) =>
					!session.retrieval || scheme.research?.evidenceAvailable !== false,
			);
			const freshnessMatters =
				session.retrieval?.requirements.some((r) =>
					["academicYear", "applicationType"].includes(r.field),
				) || researchable[0]?.stale;
			const sourceAllowance =
				!noAI && sourceChecker && freshnessMatters && available >= 4 ? 1 : 0;
			const remaining = noAI
				? 4
				: Math.max(0, available - (available >= 4 ? 2 : 1) - sourceAllowance);
			next.candidates = balanceTargets(
				researchable,
				args.scope === "alternatives" ? [] : session.retrieval?.targets,
				Math.min(5, remaining),
			).map((scheme) => scheme.schemeId);
			next.cursor = 0;
			if (output.targets) next.targetResults = output.targets;
			next.candidateCards = output.schemes.map(({ schemeId, stale }) => ({
				schemeId,
				stale,
			}));
			if (session.retrieval)
				next.coverage = {
					reviewed: output.schemes
						.filter((scheme) => next.candidates.includes(scheme.schemeId))
						.map((scheme) => ({
							schemeId: scheme.schemeId,
							title: scheme.title,
							...scheme.retrieval,
							qualification: scheme.qualification,
							examined: false,
						})),
					discovery: output.discovery,
					deferred: output.schemes
						.filter((scheme) => !next.candidates.includes(scheme.schemeId))
						.map(({ schemeId, title, research }) => ({
							schemeId,
							title,
							reason: research?.identityUnresolved
								? "scheme_identity_unconfirmed"
								: research?.preflightComplete === false
									? "source_budget"
									: research?.evidenceAvailable === false
										? "policy_evidence_unavailable"
										: "research_budget",
						})),
					excluded: output.excluded.map((scheme) => ({
						schemeId: scheme.schemeId,
						title: scheme.title,
						region: scheme.region,
						...scheme.retrieval,
						qualification: scheme.qualification,
						examined: false,
					})),
				};
			if (
				!researchable.length &&
				!next.alternativesSearched &&
				relatedQuery(session.retrieval) &&
				available >= 3
			) {
				return {
					session: {
						...next,
						pending: call("searchScholarships", {
							scope: "alternatives",
							query: relatedQuery(session.retrieval),
						}),
					},
				};
			}
		} else if (name === "findGuidelinePassages") {
			next.cursor++;
			if (next.coverage)
				next.coverage = {
					...next.coverage,
					reviewed: next.coverage.reviewed.map((item) =>
						item.schemeId === output.schemeId
							? {
									...item,
									...output.retrieval,
									qualification: output.qualification,
									examined: true,
								}
							: item,
					),
				};
		}
		if (next.cursor < next.candidates.length)
			return {
				session: {
					...next,
					pending: call("findGuidelinePassages", {
						schemeId: next.candidates[next.cursor],
						query: (session.retrieval?.queries[0] || session.goal).slice(
							0,
							300,
						),
					}),
				},
			};
		const grouped = new Map();
		for (const [, passage] of next.context.passages) {
			if (!next.candidates.includes(passage.schemeId)) continue;
			if (
				session.retrieval &&
				(!answerablePassage(passage) ||
					next.coverage?.reviewed.some(
						(c) =>
							c.schemeId === passage.schemeId &&
							c.qualification?.status === "excluded",
					))
			)
				continue;
			if (!grouped.has(passage.schemeId)) grouped.set(passage.schemeId, []);
			grouped.get(passage.schemeId).push(passage.id);
		}
		const selections = [...grouped].map(([schemeId, evidenceIds]) => ({
			schemeId,
			evidenceIds: evidenceIds.slice(0, 5),
		}));
		const current = budgetFor(next, await active()),
			available = current.limits.maxToolCalls - current.usage.toolCalls;
		// Byte checks answer freshness only. They cannot supply missing policy or
		// turn a portal manual into eligibility evidence; no repeated failed fetches.
		const checked = new Set(
			(next.context.sourceChecks ?? []).map(([, record]) => record.schemeId),
		);
		const checkedSnapshots = new Set(
			(next.context.sourceChecks ?? []).map(
				([, record]) => record.check.snapshotId,
			),
		);
		if (name === "checkOfficialSource") {
			checked.add(args.schemeId);
			const snapshotId = next.context.passages.find(
				([id]) => id === args.evidenceId,
			)?.[1].evidence.snapshotId;
			if (snapshotId) checkedSnapshots.add(String(snapshotId));
		}
		const freshnessMatters = session.retrieval?.requirements.some((r) =>
			["academicYear", "applicationType"].includes(r.field),
		);
		const source =
			!noAI &&
			sourceChecker &&
			available >= 3 &&
			checked.size < 2 &&
			selections
				.map((selection) => ({
					...selection,
					evidenceId: selection.evidenceIds.find((id) =>
						next.context.passages.some(
							([key, passage]) =>
								key === id &&
								!checkedSnapshots.has(String(passage.evidence.snapshotId)),
						),
					),
				}))
				.find(
					(selection) =>
						selection.evidenceId &&
						!checked.has(selection.schemeId) &&
						(freshnessMatters ||
							next.candidateCards?.find(
								(card) => card.schemeId === selection.schemeId,
							)?.stale),
				);
		return {
			session: {
				...next,
				selections,
				pending: source
					? call("checkOfficialSource", {
							schemeId: source.schemeId,
							evidenceId: source.evidenceId,
						})
					: selections.length && (noAI || available >= 2)
						? call("evaluateMatches", {
								schemeIds: selections.map((selection) => selection.schemeId),
							})
						: call("finishInvestigation", { selections }),
			},
		};
	};
	const clarify = async ({ session }) => {
		const choice = interrupt({
			fields: session.clarification.fields,
			optional: true,
		});
		await active();
		const parsed = z
			.strictObject({
				skip: z.boolean(),
				resolvedFields: z.array(z.enum(CLARIFICATION_FIELDS)).max(3),
			})
			.safeParse(choice);
		if (!parsed.success)
			throw new NavigatorError(
				"INVALID_RUN_INPUT",
				"The clarification resume token is invalid.",
			);
		return {
			session: {
				...session,
				...(adaptive
					? { research: { ...session.research, clarified: true } }
					: {}),
				status: "ready",
				clarification: null,
				context: { ...session.context, evaluations: [] },
				pending: call("finishInvestigation", {
					selections: session.selections,
				}),
			},
		};
	};
	const decide = async ({ session }, localOnly = false) => {
		const run = budgetFor(session, await active()),
			research = { ...initialResearch(), ...session.research },
			next = { ...session, research };
		const finish = (reason) => {
			research.stopReason = reason;
			const selections = researchSelections(next);
			return {
				session: {
					...next,
					selections,
					pending: call(
						selections.length &&
							run.limits.maxToolCalls - run.usage.toolCalls >= 2
							? "evaluateMatches"
							: "finishInvestigation",
						selections.length &&
							run.limits.maxToolCalls - run.usage.toolCalls >= 2
							? { schemeIds: selections.map((s) => s.schemeId) }
							: { selections },
					),
				},
			};
		};
		const menu = researchActions(next, run, {
			maxCandidates: session.budget?.candidates ?? maxResearchCandidates,
		});
		if (!menu.length)
			return finish(
				run.limits.maxToolCalls - run.usage.toolCalls <= 1
					? "budget_exhausted"
					: "available_actions_exhausted",
			);
		let action = menu[0];
		// An interrupted charged decision is never regenerated. Reserve synthesis
		// allowance, and use deterministic actions when semantic guidance is unavailable.
		const semanticChoice =
			session.context.passages.some(([, passage]) =>
				answerablePassage(passage),
			) || menu.some((action) => action.tool === "searchScholarships");
		const stage = `research_decision_${research.decisions}`;
		const ambiguous =
			run.modelAttempts?.[stage] ||
			(!run.modelAttempts && run.usage.modelCalls !== 1 + research.decisions);
		if (
			semanticChoice &&
			menu.length > 1 &&
			!research.providerBlocked &&
			!research.plannerUnavailable &&
			research.decisions <
				(session.budget?.decisions ?? maxResearchDecisions) &&
			!ambiguous &&
			run.limits.maxModelCalls - run.usage.modelCalls > 1
		) {
			const messages = decisionMessages(next, menu, run);
			if (messages.length) {
				if (localOnly) return null;
				const initialCalls = run.usage.modelCalls;
				try {
					const result = await inference(
						stage,
						{ mode: "research_decision", messages },
						1,
					);
					research.decisions++;
					signal.throwIfAborted();
					await store.recordUsage(lease, result.usage ?? null);
					action = parseDecision(result, menu, session.retrieval.requirements);
					await event("model_completed", { action: "research_decision" });
				} catch (error) {
					const current = await active();
					if (
						!(error instanceof NavigatorError) ||
						(!recoverable.has(error.code) && error.code !== "RESEARCH_HEADROOM")
					)
						throw error;
					if (current.usage.modelCalls > initialCalls)
						research.decisions = session.research.decisions + 1;
					if (error.code === "RESEARCH_HEADROOM")
						research.plannerUnavailable = true;
					else
						await event("model_failed", {
							action: "research_decision",
							code: error.code,
							...(error.providerDiagnostics
								? { provider: error.providerDiagnostics }
								: {}),
						});
					if (
						[
							"PROVIDER_QUOTA",
							"QUOTA_EXHAUSTED",
							"PROVIDER_TIMEOUT",
							"PROVIDER_UNAVAILABLE",
						].includes(error.code)
					)
						research.providerBlocked = error.code;
					if (error.code === "PROVIDER_QUOTA")
						await store.cooldown(provider.name, error.retryAfterSeconds ?? 60);
				}
			}
		}
		if (!action) return finish("model_stopped");
		return {
			session: {
				...next,
				actionKey: action.id,
				actionGeneration: action.generation,
				pending: call(action.tool, action.args),
			},
		};
	};
	const answer = async ({ session }) => {
		const run = await active();
		// Revalidate every cited revision and snapshot immediately before inference.
		const tools = createResearchTools({
			repository,
			profile: run.privateProfile,
			checkpoint: session.context,
			retrieval: session.retrieval,
			signal,
			now,
		});
		const verified = await tools.execute("finishInvestigation", {
			selections: session.selections,
		});
		const plan = { ...session.plan, ...verified },
			packetFor = (plan) =>
				answerContext(session, plan, {
					maxCharacters: session.budget?.contextChars ?? answerContextChars,
					maxPassages: session.budget?.passages ?? 4,
				}),
			packet = packetFor(plan);
		const complete = (result) => ({
			session: { ...session, status: "completed", plan: result },
		});
		if (session.plan.answer?.fingerprint === packet.fingerprint)
			return complete(session.plan);
		if (session.research?.providerBlocked)
			return complete(
				applyEvidenceAnswer(
					plan,
					packet,
					null,
					session.research.providerBlocked,
				),
			);
		if (
			noAI ||
			!session.intent ||
			!packet.context.candidates.length ||
			!packet.context.requirements.length
		) {
			return complete(
				applyEvidenceAnswer(
					plan,
					packet,
					null,
					noAI
						? "NOT_REQUESTED"
						: packet.omittedCandidates
							? "CONTEXT_LIMIT"
							: plan.research?.gaps.some((gap) =>
										[
											"missing_source",
											"catalogue_coverage",
											"unreliable_extraction",
										].includes(gap.kind),
								  )
								? "SOURCE_COVERAGE_GAP"
								: "INSUFFICIENT_EVIDENCE",
				),
			);
		}
		if (
			plan.entries.every((candidate) =>
				candidate.retrieval?.conditions.every(
					(condition) => condition.status !== "unknown",
				),
			)
		) {
			return complete(
				applyEvidenceAnswer(plan, packet, null, "RECORDED_CHECKS"),
			);
		}
		const cached = await store.findCachedAnswer?.(lease, packet.fingerprint);
		if (cached) {
			const result = applyEvidenceAnswer(
				plan,
				packet,
				cachedAnswerResponse(cached),
			);
			if (result.answer.acceptedAssessments > 0)
				return complete({
					...result,
					answer: { ...result.answer, cacheHit: true },
				});
		}
		// An ambiguous charged attempt is not repeated after a process restart.
		if (run.usage.modelCalls >= run.limits.maxModelCalls)
			return complete(applyEvidenceAnswer(plan, packet, null, "MODEL_LIMIT"));
		if (
			run.modelAttempts?.answer_evidence ||
			run.events.some(
				(event) =>
					event.type === "model_started" && event.action === "answer_evidence",
			)
		)
			return complete(
				applyEvidenceAnswer(plan, packet, null, "ANSWER_INTERRUPTED"),
			);
		try {
			const result = await inference("answer_evidence", {
				mode: "evidence_answer",
				messages: packet.messages,
			});
			signal.throwIfAborted();
			await store.recordUsage(lease, result.usage ?? null);
			// Recheck after inference too: cached source interpretations never outlive their proofs.
			const refreshed = await tools.execute("finishInvestigation", {
				selections: session.selections,
			});
			const freshPlan = { ...plan, ...refreshed };
			if (packetFor(freshPlan).fingerprint !== packet.fingerprint)
				throw new NavigatorError(
					"SOURCE_CHANGED",
					"Source information changed while preparing the answer. Retrieve it again.",
				);
			const answered = applyEvidenceAnswer(freshPlan, packet, result);
			await event("model_completed", {
				action: "answer_evidence",
				validation: {
					accepted: answered.answer.acceptedAssessments,
					rejected: answered.answer.rejectedAssessments,
					codes: [...new Set(answered.answer.diagnostics.map((d) => d.code))],
				},
			});
			return complete(answered);
		} catch (error) {
			await active();
			if (
				!(error instanceof NavigatorError) ||
				(!recoverable.has(error.code) &&
					error.code !== "INVALID_EVIDENCE_ANSWER")
			)
				throw error;
			if (error.code === "PROVIDER_QUOTA")
				await store.cooldown(provider.name, error.retryAfterSeconds ?? 60);
			await event("model_failed", {
				action: "answer_evidence",
				code: error.code,
				...(error.providerDiagnostics
					? { provider: error.providerDiagnostics }
					: {}),
			});
			return complete(applyEvidenceAnswer(plan, packet, null, error.code));
		}
	};
	const toolBatch = async (state) => {
		let next = await tool(state);
		for (
			let count = 1;
			!step &&
			count < 3 &&
			!externalTool(state.session.pending.name) &&
			Date.now() < deadline - 3000;
			count++
		) {
			if (next.session.plan || next.session.status === "awaiting_input") break;
			if (adaptive && next.session.retrieval && !next.session.pending) {
				const local = await decide(next, true);
				if (!local || externalTool(local.session.pending.name)) break;
				next = local;
			}
			if (externalTool(next.session.pending.name)) break;
			state = next;
			next = await tool(state);
		}
		return next;
	};
	return new StateGraph(State)
		.addNode("model", model, { retryPolicy: { maxAttempts: 1 } })
		.addNode("tool", toolBatch, { retryPolicy: { maxAttempts: 1 } })
		.addNode("clarify", clarify, { retryPolicy: { maxAttempts: 1 } })
		.addNode("answer", answer, { retryPolicy: { maxAttempts: 1 } })
		.addNode("decide", (state) => decide(state), {
			retryPolicy: { maxAttempts: 1 },
		})
		.addEdge(START, "model")
		.addConditionalEdges("model", ({ session }) =>
			session.intentCorrection?.pending ? "model" : "tool",
		)
		.addConditionalEdges("tool", ({ session }) =>
			session.plan
				? "answer"
				: session.status === "awaiting_input"
					? "clarify"
					: adaptive && session.retrieval && !session.pending
						? "decide"
						: "tool",
		)
		.addEdge("clarify", adaptive ? "decide" : "tool")
		.addEdge("decide", "tool")
		.addEdge("answer", END)
		.compile({
			checkpointer,
			interruptAfter: ["model", "tool", "decide", "answer"],
		});
}
