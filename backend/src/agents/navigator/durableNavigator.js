import { Command } from "@langchain/langgraph";
import { NavigatorError } from "./contracts.js";
import {
	startRunSchema,
	advanceRunSchema,
	prepareNotesSchema,
	ownerSchema,
	runIdSchema,
	parseContract,
	publicRun,
	expiredDispatch,
} from "./durableContracts.js";
import { NavigatorMongoCheckpointer } from "./mongoCheckpointer.js";
import { createResearchTools } from "./researchTools.js";
import {
	CATALOGUE_WORKFLOW,
	createCatalogueGraph,
	initialCatalogueSession,
	nextStageNeedsModel,
	sessionCoverage,
	sessionIntentReport,
} from "./catalogueWorkflow.js";
import { intentMessages, validateResearchIntent } from "./researchIntent.js";
import { ADAPTIVE_WORKFLOW } from "./adaptiveResearch.js";
import { MAX_ADVANCE_MS, mayRetryIntent } from "./executionBudgets.js";
const workflows = new Set([CATALOGUE_WORKFLOW, ADAPTIVE_WORKFLOW]);
const incompatible = () =>
	new NavigatorError(
		"CHECKPOINT_INCOMPATIBLE",
		"This saved investigation belongs to an older research workflow. Open collected notes if available, browse the catalogue, or start a new investigation.",
	);

/** Owner-scoped service. HTTP obtains owner IDs exclusively from authentication. */
export function createDurableNavigator({
	store,
	repository,
	provider,
	sourceChecker,
	config,
	maxAdvanceMs = 40000,
	env = process.env,
	background = false,
	step = false,
	now = () => new Date(),
} = {}) {
	if (!config?.enabled)
		throw new NavigatorError("NAVIGATOR_DISABLED", "Navigator is disabled.");
	if (
		!store?.readLease ||
		!repository?.getPublished ||
		typeof provider?.complete !== "function" ||
		!provider.name ||
		!provider.model ||
		typeof now !== "function"
	)
		throw new NavigatorError(
			"INVALID_CONFIGURATION",
			"Configure durable storage, research tools and a pinned provider.",
		);
	if (
		!Number.isInteger(maxAdvanceMs) ||
		maxAdvanceMs < 1 ||
		maxAdvanceMs > MAX_ADVANCE_MS ||
		maxAdvanceMs >= store.leaseMs * 0.8 ||
		(config.timeoutMs != null &&
			(!Number.isInteger(config.timeoutMs) ||
				config.timeoutMs < 1 ||
				maxAdvanceMs < config.timeoutMs + 10000))
	)
		throw new NavigatorError(
			"INVALID_CONFIGURATION",
			"Each advancement must outlast its provider window and finish before its execution lease expires.",
		);
	const { maxModelCalls, maxToolCalls, globalDailyLimit, userDailyLimit } =
		config;
	if (
		config.adaptiveResearch &&
		(!Number.isInteger(config.maxResearchDecisions ?? 1) ||
			(config.maxResearchDecisions ?? 1) < 0 ||
			(config.maxResearchDecisions ?? 1) > 2 ||
			!Number.isInteger(config.maxResearchCandidates ?? 5) ||
			(config.maxResearchCandidates ?? 5) < 1 ||
			(config.maxResearchCandidates ?? 5) > 5)
	)
		throw new NavigatorError(
			"INVALID_CONFIGURATION",
			"Configure bounded research decisions and candidates.",
		);
	if (
		!Number.isInteger(maxModelCalls) ||
		maxModelCalls < 1 ||
		maxModelCalls > 6 ||
		!Number.isInteger(maxToolCalls) ||
		maxToolCalls < 1 ||
		maxToolCalls > 12 ||
		!Number.isInteger(globalDailyLimit) ||
		globalDailyLimit < 1 ||
		globalDailyLimit > 10000 ||
		!Number.isInteger(userDailyLimit) ||
		userDailyLimit < 1 ||
		userDailyLimit > globalDailyLimit
	)
		throw new NavigatorError(
			"INVALID_CONFIGURATION",
			"Configure bounded per-run and daily allowances.",
		);
	// No accidental export of model inputs through ambient LangSmith configuration.
	if (
		[
			env.LANGSMITH_TRACING,
			env.LANGCHAIN_TRACING_V2,
			env.LANGCHAIN_TRACING,
		].some((value) => ["true", "1"].includes(String(value).toLowerCase()))
	)
		throw new NavigatorError(
			"TRACING_NOT_ALLOWED",
			"Disable ambient model tracing before using Navigator's private research context.",
		);
	const controllers = new Map();
	const allowances = { globalDailyLimit, userDailyLimit };
	const workflow = config.adaptiveResearch
		? ADAPTIVE_WORKFLOW
		: CATALOGUE_WORKFLOW;
	const identity = (ownerId, runId) => {
		parseContract(ownerSchema, ownerId);
		parseContract(runIdSchema, runId);
	};
	const service = {
		async list(ownerId) {
			parseContract(ownerSchema, ownerId);
			await store.recoverStaleRuns?.({ ownerId });
			return (await store.listOwned(ownerId)).map(publicRun);
		},
		async forget(ownerId, runId) {
			identity(ownerId, runId);
			await store.forget(ownerId, runId);
			controllers.get(runId)?.abort();
		},
		async start(ownerId, input) {
			parseContract(ownerSchema, ownerId);
			const request = parseContract(startRunSchema, input);
			await store.recoverStaleRuns?.({ ownerId });
			return publicRun(
				await store.create({
					...request,
					ownerId,
					provider: provider.name,
					model: provider.model,
					limits: {
						maxModelCalls:
							workflow === CATALOGUE_WORKFLOW
								? Math.min(3, maxModelCalls)
								: maxModelCalls,
						maxToolCalls,
					},
					workflow,
					background,
				}),
			);
		},
		async get(ownerId, runId) {
			identity(ownerId, runId);
			const run = await store.getPublic(ownerId, runId);
			// Old runs predate the count field. Read their actual checkpoint rather than guessing from events.
			if (
				run.collectedPassageCount == null &&
				run.checkpointVersion == null &&
				!["completed", "cancelled"].includes(run.status)
			) {
				const old = await store.getOwned(ownerId, runId, { checkpoints: 1 });
				const inspector = new NavigatorMongoCheckpointer({
					store,
					lease: { ownerId, runId },
				});
				try {
					const checkpoint =
						old.checkpoints?.[0] &&
						(await inspector.decode(old.checkpoints[0].checkpoint));
					run.collectedPassageCount =
						checkpoint?.channel_values?.session?.context?.passages?.length ?? 0;
				} catch {
					/* Incompatible checkpoints still have a readable run and catalogue fallback. */
				}
			}
			return publicRun(run);
		},
		async cancel(ownerId, runId) {
			identity(ownerId, runId);
			const run = await store.cancel(ownerId, runId);
			controllers.get(runId)?.abort();
			return publicRun(run);
		},
		async prepareNotes(ownerId, input, { signal } = {}) {
			return service.advance(
				ownerId,
				parseContract(prepareNotesSchema, input),
				{ signal, notesOnly: true },
			);
		},
		async researchCatalogue(ownerId, input, { signal } = {}) {
			return service.advance(
				ownerId,
				parseContract(prepareNotesSchema, input),
				{ signal, catalogueOnly: true },
			);
		},
		async advance(
			ownerId,
			input,
			{ signal, notesOnly = false, catalogueOnly = false } = {},
		) {
			parseContract(ownerSchema, ownerId);
			const request = parseContract(advanceRunSchema, input);
			const before = await store.getOwned(ownerId, request.runId, {
				checkpoints: 0,
				pendingCheckpointWrites: 0,
				plan: 0,
			});
			if (
				before.revision !== request.revision ||
				(before.dispatch?.id && !expiredDispatch(before)) ||
				(before.lease?.until && before.lease.until > before._serverNow)
			)
				throw new NavigatorError(
					"RUN_CONFLICT",
					"This investigation changed. Reload its current state.",
				);
			if (["completed", "cancelled"].includes(before.status))
				throw new NavigatorError(
					"RUN_FINISHED",
					"This investigation has already finished.",
				);
			if (
				!notesOnly &&
				!catalogueOnly &&
				!before.catalogueNoAI &&
				(before.provider !== provider.name || before.model !== provider.model)
			)
				throw new NavigatorError(
					"MODEL_CHANGED",
					"Resume with the provider and model pinned when this investigation was started.",
				);
			if (notesOnly) {
				// A failed zero-call action must not overwrite the existing quota/error state.
				const current =
					before.collectedPassageCount == null
						? await service.get(ownerId, before._id)
						: before;
				if (!current.collectedPassageCount)
					throw new NavigatorError(
						"NO_COLLECTED_EVIDENCE",
						"No source excerpts were collected yet. Open the scholarship catalogue, or continue AI research when allowance is available.",
					);
			}
			let resume = null;
			if (request.clarification) {
				const { skip, answers } = request.clarification;
				const fields = Object.keys(answers);
				if (
					before.status !== "awaiting_input" ||
					(skip && fields.length) ||
					(!skip && !fields.length) ||
					fields.some((field) => !before.clarification?.fields.includes(field))
				)
					throw new NavigatorError(
						"INVALID_CLARIFICATION",
						"Answer only the requested fields, or explicitly skip without answers.",
					);
				resume = { skip, answers };
			}
			if (!resume && before.status === "awaiting_input")
				throw new NavigatorError(
					"CLARIFICATION_REQUIRED",
					"Resume a clarification with answers or an explicit skip.",
				);
			if (signal?.aborted)
				throw new NavigatorError(
					"CANCELLED",
					"This advancement was cancelled before it started.",
				);
			const mode = notesOnly
				? "notes"
				: catalogueOnly
					? "catalogue"
					: "research";
			if (background)
				return publicRun(
					await store.schedule({ ownerId, ...request, resume, mode, before }),
				);
			const claim = await store.acquire({
				ownerId,
				runId: request.runId,
				revision: request.revision,
				resume,
			});
			return execute(claim, {
				mode,
				signal,
				retryIntent: mayRetryIntent(before.error?.code),
			});
		},
		async process(runId, dispatchId, { signal } = {}) {
			const claim = await store.claimDispatch(runId, dispatchId);
			if (!claim) return;
			return execute(claim, {
				mode: claim.run.dispatch.mode,
				signal,
				retryIntent:
					claim.run.dispatch.slices === 1 &&
					claim.run.dispatch.retryIntent === true,
			});
		},
	};
	async function execute(
		{ lease, run },
		{ mode, signal, retryIntent = false },
	) {
		const ownerId = run.ownerId,
			notesOnly = mode === "notes",
			catalogueOnly = mode === "catalogue" && !run.catalogueNoAI;
		const controller = new AbortController(),
			runSignal = signal
				? AbortSignal.any([signal, controller.signal])
				: controller.signal;
		controllers.set(run._id, controller);
		const saver = new NavigatorMongoCheckpointer({
			store,
			lease,
			signal: runSignal,
		});
		const deadline = Date.now() + maxAdvanceMs,
			timeoutMs = config.timeoutMs ?? 1000;
		const graphConfig = {
			configurable: { thread_id: run._id },
			durability: "exit",
			recursionLimit: 30,
			signal: runSignal,
			callbacks: [],
		};
		let timer, abort;
		const stop = new Promise((_, reject) => {
			timer = setTimeout(() => {
				controller.abort(
					new NavigatorError(
						"ADVANCE_TIMEOUT",
						"This advancement reached its time budget. Its saved progress can be resumed.",
					),
				);
			}, maxAdvanceMs);
			abort = () =>
				reject(
					controller.signal.reason instanceof NavigatorError
						? controller.signal.reason
						: new NavigatorError(
								"CANCELLED",
								"This advancement was interrupted.",
							),
				);
			runSignal.addEventListener("abort", abort, { once: true });
			if (runSignal.aborted) abort();
		});
		const checkLease = store.assertLease ?? store.readControl ?? store.readLease;
		let watch;
		const watchLease = async () => {
			try {
				await checkLease.call(store, lease);
			} catch (error) {
				if (error.code === "LEASE_LOST") controller.abort(error);
			}
			if (!runSignal.aborted) {
				watch = setTimeout(watchLease, 2500);
				watch.unref?.();
			}
		};
		watch = setTimeout(watchLease, 2500);
		watch.unref?.();
		const work = async () => {
			if (
				!notesOnly &&
				!catalogueOnly &&
				(!workflows.has(run.workflow) ||
					![null, undefined, 1].includes(run.checkpointVersion))
			)
				throw incompatible();
			if (
				!notesOnly &&
				!catalogueOnly &&
				!run.catalogueNoAI &&
				(run.provider !== provider.name || run.model !== provider.model)
			)
				throw new NavigatorError(
					"MODEL_CHANGED",
					"This investigation is pinned to a different provider or model. Open collected notes or start a new investigation.",
				);
			let cachedIntent = null;
			if (catalogueOnly) {
				// A catalogue restart can also recover an investigation whose checkpoint version is no longer supported.
				const saved = [null, undefined, 1].includes(run.checkpointVersion)
					? await saver.getTuple(graphConfig).catch((error) => {
							if (error instanceof NavigatorError) throw error;
							return null;
						})
					: null;
				const intent = saved?.checkpoint?.channel_values?.session?.intent;
				if (intent) {
					try {
						cachedIntent = validateResearchIntent(
							intent,
							intentMessages(run.goal, run.conversation),
						);
					} catch (error) {
						if (
							!(error instanceof NavigatorError) ||
							error.code !== "INVALID_RESEARCH_INTENT"
						)
							throw error;
					}
				}
				// Explicitly restart only the local read workflow, preserving private inputs and the AI ledger.
				await store.mutate(lease, () => ({
					workflow: CATALOGUE_WORKFLOW,
					catalogueNoAI: true,
					checkpointVersion: 1,
					collectedPassageCount: 0,
					checkpoints: [],
					pendingCheckpointWrites: [],
					pendingResume: null,
				}));
				saver.saved = { checkpoints: [], pendingCheckpointWrites: [] };
			}
			let previous;
			try {
				previous = await saver.getTuple(graphConfig);
			} catch (error) {
				if (error instanceof NavigatorError) throw error;
				throw incompatible();
			}
			if (notesOnly) {
				await store.assertLease(lease);
				const context = previous?.checkpoint?.channel_values?.session?.context;
				const savedSession = previous?.checkpoint?.channel_values?.session;
				const tools = createResearchTools({
					repository,
					profile: run.privateProfile,
					checkpoint: context,
					retrieval: savedSession?.retrieval,
					signal: runSignal,
					now,
				});
				const collected = new Map();
				for (const [, passage] of tools.exportState().passages) {
					if (!collected.has(passage.schemeId) && collected.size < 5)
						collected.set(passage.schemeId, []);
					const ids = collected.get(passage.schemeId);
					if (ids && ids.length < 5 && !ids.includes(passage.id))
						ids.push(passage.id);
				}
				if (!collected.size)
					throw new NavigatorError(
						"NO_COLLECTED_EVIDENCE",
						"No source excerpts are available to prepare notes.",
					);
				const plan = await tools.execute("finishInvestigation", {
					selections: [...collected].map(([schemeId, evidenceIds]) => ({
						schemeId,
						evidenceIds,
					})),
				});
				if (runSignal.aborted)
					throw new NavigatorError(
						"CANCELLED",
						"Preparing notes was interrupted.",
					);
				await store.appendEvent(lease, "tool_started", {
					tool: "finishInvestigation",
					action: "prepare_notes",
				});
				await store.appendEvent(lease, "tool_completed", {
					tool: "finishInvestigation",
					action: "prepare_notes",
				});
				if (runSignal.aborted)
					throw new NavigatorError(
						"CANCELLED",
						"Preparing notes was interrupted.",
					);
				return store.release(lease, {
					status: "completed",
					plan: {
						...plan,
						preparation: "collected_evidence",
						intent: sessionIntentReport(savedSession),
						...(sessionCoverage(savedSession)
							? { coverage: sessionCoverage(savedSession) }
							: {}),
						caveat: `These notes use up to five schemes with already collected excerpts, without another AI call. They are not a completed AI investigation or a relevance ranking. ${plan.caveat}`,
					},
				});
			}
			const graph = createCatalogueGraph({
				store,
				lease,
				provider,
				repository,
				sourceChecker,
				checkpointer: saver,
				signal: runSignal,
				allowances,
				deadline,
				timeoutMs,
				retryIntent,
				step,
				now,
				answerContextChars: config.answerContextChars ?? 28000,
				noAI: catalogueOnly || run.catalogueNoAI,
				adaptive:
					run.workflow === ADAPTIVE_WORKFLOW &&
					!catalogueOnly &&
					!run.catalogueNoAI,
				maxResearchDecisions: config.maxResearchDecisions ?? 1,
				maxResearchCandidates: config.maxResearchCandidates ?? 5,
			});
			const state = previous ? await graph.getState(graphConfig) : null;
			// A crash after accepting answers must retain the resume choice. If the
			// clarification already checkpointed, continue from its next node instead.
			const waiting = state?.tasks?.some((task) => task.interrupts?.length);
			let value =
				run.pendingResume && waiting && !catalogueOnly
					? new Command({ resume: run.pendingResume })
					: previous
						? null
						: {
								session: initialCatalogueSession(
									run.goal,
									run.conversation,
									cachedIntent,
								),
							};
			for (let stage = 0; stage < 32; stage++) {
				runSignal.throwIfAborted();
				await graph.invoke(value, graphConfig);
				value = null;
				const snapshot = await graph.getState(graphConfig);
				const session = snapshot.values.session;
				if (!session)
					throw new NavigatorError(
						"CHECKPOINT_INVALID",
						"The graph did not produce a valid research state.",
					);
				const questionPending =
					session.status === "awaiting_input" &&
					!snapshot.tasks?.some((task) => task.interrupts?.length);
				const status = questionPending ? "ready" : session.status;
				const next = snapshot.next?.[0];
				const needsModel =
					next && ["model", "decide", "decideModel", "answer"].includes(next)
						? nextStageNeedsModel(
								session,
								store.readControl ? await store.readControl(lease) : run,
								{
									noAI: catalogueOnly || run.catalogueNoAI,
									adaptive:
										run.workflow === ADAPTIVE_WORKFLOW &&
										!catalogueOnly &&
										!run.catalogueNoAI,
									maxResearchDecisions: config.maxResearchDecisions ?? 1,
									maxResearchCandidates: config.maxResearchCandidates ?? 5,
									next,
								},
							)
						: false;
				const nextWindow =
					next === "clarify" || next === "prepareClarification"
						? 1000
						: next === "externalTool"
							? 12000
							: needsModel
								? timeoutMs + 2000
								: 2500;
				if (status === "ready" && !next)
					throw new NavigatorError(
						"CHECKPOINT_INVALID",
						"Saved progress has no next research stage. Open collected notes or browse the catalogue.",
					);
				if (status !== "ready" || step || Date.now() + nextWindow >= deadline) {
					return store.release(lease, {
						status,
						plan: status === "completed" ? session.plan : null,
						clarification: questionPending ? null : session.clarification,
						continueDispatch: Boolean(run.dispatch && status === "ready"),
					});
				}
			}
			throw new NavigatorError(
				"EXECUTION_LIMIT",
				"Research paused at its stage limit. Saved progress can be resumed.",
			);
		};
		try {
			return publicRun(await Promise.race([work(), stop]));
		} catch (error) {
			controller.abort();
			const current = await store.getPublic(ownerId, run._id);
			if (current.status === "cancelled") return publicRun(current);
			if (current.lease?.token !== lease.token) {
				if (!current.lease) return publicRun(current);
				throw new NavigatorError(
					"LEASE_LOST",
					"Another execution now owns the investigation.",
				);
			}
			const known = error instanceof NavigatorError;
			const code = known ? error.code : "ADVANCE_UNAVAILABLE";
			if (run.dispatch && signal?.aborted)
				return publicRun(
					await store.release(lease, {
						status: "ready",
						continueDispatch: true,
					}),
				);
			const status = ["QUOTA_EXHAUSTED", "PROVIDER_QUOTA"].includes(code)
				? "quota_exhausted"
				: runSignal.aborted && ["CANCELLED", "ADVANCE_TIMEOUT"].includes(code)
					? "interrupted"
					: "partial";
			const message = known
				? error.message
				: "This advancement could not finish. Saved progress can be resumed.";
			const retryAfterSeconds = ["PROVIDER_QUOTA", "QUOTA_EXHAUSTED"].includes(
				code,
			)
				? (error.retryAfterSeconds ?? 60)
				: null;
			const retryAt =
				code === "PROVIDER_QUOTA"
					? await store.cooldown(provider.name, retryAfterSeconds)
					: retryAfterSeconds != null
						? new Date(Date.now() + retryAfterSeconds * 1000)
						: null;
			return publicRun(
				await store.release(lease, {
					status,
					error: {
						code,
						message,
						...(retryAt != null ? { retryAt: retryAt.toISOString() } : {}),
					},
				}),
			);
		} finally {
			clearTimeout(timer);
			clearTimeout(watch);
			runSignal.removeEventListener("abort", abort);
			if (controllers.get(run._id) === controller) controllers.delete(run._id);
			controller.abort();
		}
	}
	return service;
}
