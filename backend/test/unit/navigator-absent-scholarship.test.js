import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import { createCatalogueGraph, initialCatalogueSession } from "../../src/agents/navigator/catalogueWorkflow.js";
import { createMongoResearchRepository } from "../../src/agents/navigator/mongoRepository.js";
import { FIXTURE_NOW } from "../navigatorHelpers.js";
import { NavigatorError } from "../../src/agents/navigator/contracts.js";

function matchesFilter(doc, filter) {
	if (!filter || typeof filter !== "object") return true;
	for (const [k, cond] of Object.entries(filter)) {
		if (k === "$and") {
			if (!cond.every((sub) => matchesFilter(doc, sub))) return false;
			continue;
		}
		if (k === "$or") {
			if (!cond.some((sub) => matchesFilter(doc, sub))) return false;
			continue;
		}
		const val = k.split(".").reduce((acc, p) => (acc == null ? undefined : acc[p]), doc);
		if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof RegExp)) {
			if ("$ne" in cond && val === cond.$ne) return false;
			if ("$exists" in cond && ((val !== undefined) !== Boolean(cond.$exists))) return false;
			if ("$in" in cond) {
				const ok = Array.isArray(val) ? val.some((v) => cond.$in.includes(v)) : cond.$in.includes(val);
				if (!ok) return false;
			}
			if ("$nin" in cond) {
				const bad = Array.isArray(val) ? val.some((v) => cond.$nin.includes(v)) : cond.$nin.includes(val);
				if (bad) return false;
			}
			if ("$regex" in cond) {
				const re = new RegExp(cond.$regex, cond.$options || "");
				if (!re.test(String(val ?? ""))) return false;
			}
			continue;
		}
		if (val !== cond) return false;
	}
	return true;
}

function makeFakeScholarshipModel(docs) {
	const seenFilters = [];
	return {
		seenFilters,
		find(q) {
			seenFilters.push(q);
			return {
				select() { return this; },
				sort() { return this; },
				limit() { return this; },
				maxTimeMS() { return this; },
				lean: async () => docs.filter((d) => matchesFilter(d, q)).map((d) => structuredClone(d)),
			};
		},
		aggregate(pipeline) {
			const matchStage = pipeline.find((s) => "$match" in s)?.$match || {};
			seenFilters.push(matchStage);
			let rows = docs.filter((d) => matchesFilter(d, matchStage)).map((d) => structuredClone(d));
			const limitStage = pipeline.find((s) => "$limit" in s);
			if (limitStage) rows = rows.slice(0, limitStage.$limit);
			return { option: async () => rows };
		},
	};
}

function makeFakeSnapshotModel(snapshots) {
	return {
		find(q) {
			const ids = new Set((q?._id?.$in || []).map(String));
			return {
				select() { return this; },
				maxTimeMS() { return this; },
				lean: async () => snapshots.filter((s) => ids.has(String(s._id))).map((s) => structuredClone(s)),
			};
		},
		findOne() {
			return {
				sort() { return this; },
				maxTimeMS() { return this; },
				lean: async () => null,
			};
		},
	};
}

function createScriptedStore() {
	const run = {
		limits: { maxModelCalls: 3, maxToolCalls: 10 },
		sourceCheckAttempts: 0,
		privateProfile: {},
		usage: { modelCalls: 0, toolCalls: 0 },
		events: [],
	};
	return {
		run,
		store: {
			async readLease() { return structuredClone(run); },
			async reserveModel() {
				if (run.usage.modelCalls >= run.limits.maxModelCalls) throw new NavigatorError("MODEL_LIMIT", "Limit reached");
				run.usage.modelCalls++;
			},
			async reserveTool() {
				if (run.usage.toolCalls >= run.limits.maxToolCalls) throw new NavigatorError("TOOL_LIMIT", "Limit reached");
				run.usage.toolCalls++;
			},
			async reserveSourceCheck() {},
			async appendEvent(_lease, type, extra) { run.events.push({ type, ...extra }); },
			async recordUsage() {},
			async cooldown() {},
		},
	};
}

async function runGraphToEnd({ goal, repository, intentPayload, answerFn }) {
	const { store, run } = createScriptedStore();
	const calls = [];
	const provider = {
		name: "scripted",
		model: "scripted",
		calls,
		async complete({ mode, messages }) {
			calls.push(mode);
			if (mode === "research_intent") {
				return { intentFormat: "json_schema", message: { content: JSON.stringify(intentPayload) } };
			}
			if (mode === "research_decision") {
				const packet = JSON.parse(messages.at(-1).content);
				const act = packet.actions[0];
				return { message: { content: JSON.stringify({ actionId: act?.id ?? "stop", query: "", focus: [] }) } };
			}
			if (answerFn) return answerFn(JSON.parse(messages.at(-1).content));
			throw new Error("evidence_answer LLM should NOT have been called when no matching verified scholarship exists!");
		},
	};
	const checkpoint = new MemorySaver();
	const graphConfig = { configurable: { thread_id: "absent-scheme-audit" } };
	const build = () => createCatalogueGraph({
		store,
		provider,
		repository,
		sourceChecker: { canAcquire: () => false },
		checkpointer: checkpoint,
		lease: {},
		signal: new AbortController().signal,
		allowances: {},
		adaptive: true,
		now: () => FIXTURE_NOW,
	});

	let state;
	let graph = build();
	for (let i = 0; i < 30; i++) {
		await graph.invoke(i ? null : { session: initialCatalogueSession(goal) }, graphConfig);
		state = await graph.getState(graphConfig);
		if (state.values.session.status === "completed") break;
		graph = build();
	}
	return { session: state.values.session, run, calls };
}

test("absent scholarship query completes honestly without invoking evidence_answer LLM or fabricating details", async () => {
	const goal = "Tell me about the XYZ Scholarship";
	const docs = [
		{
			_id: "660000000000000000000001",
			title: "Different Verified Merit Scholarship",
			officialTitle: "Different Verified Merit Scholarship",
			publication: { state: "published" },
			legacy: false,
			authorityTier: 1,
		},
	];
	const fakeModel = makeFakeScholarshipModel(docs);
	const repo = createMongoResearchRepository({ ScholarshipModel: fakeModel, SnapshotModel: makeFakeSnapshotModel([]) });

	const { session, calls } = await runGraphToEnd({
		goal,
		repository: repo,
		intentPayload: {
			objective: "Find details for XYZ Scholarship",
			searchQuery: "XYZ Scholarship",
			ambiguities: [],
			questions: [],
			constraints: [
				{ field: "scheme", role: "investigate", operator: "include", value: "XYZ Scholarship", source: { messageIndex: 0, quote: "XYZ Scholarship" } },
			],
		},
	});

	assert.equal(session.status, "completed");
	assert.deepEqual(calls, ["research_intent"]);
	assert.equal(calls.includes("evidence_answer"), false, "LLM must not generate details when zero verified schemes exist");
	assert.equal(session.plan.entries.length, 0);
	assert.equal(session.plan.outcome, "insufficient_evidence");
	assert.equal(session.plan.targets[0].status, "not_found");
	assert.equal(session.plan.answer.reason, "SOURCE_COVERAGE_GAP");
	assert.match(session.plan.answer.message, /XYZ Scholarship.*not currently available in Udaan's verified catalogue/i);
	assert.match(session.plan.research.gaps[0].message, /does not mean that no scholarship exists/i);
});

test("needs_review, retired, and legacy schemes matching the requested name never leak to Navigator", async () => {
	const goal = "Tell me about the XYZ Scholarship";
	const docs = [
		{ _id: "660000000000000000000011", title: "XYZ Scholarship", publication: { state: "needs_review" }, legacy: false },
		{ _id: "660000000000000000000012", title: "XYZ Scholarship", publication: { state: "retired" }, legacy: false },
		{ _id: "660000000000000000000013", title: "XYZ Scholarship", publication: { state: "published" }, legacy: true },
	];
	const fakeModel = makeFakeScholarshipModel(docs);
	const repo = createMongoResearchRepository({ ScholarshipModel: fakeModel, SnapshotModel: makeFakeSnapshotModel([]) });

	const { session, calls } = await runGraphToEnd({
		goal,
		repository: repo,
		intentPayload: {
			objective: "Find details for XYZ Scholarship",
			searchQuery: "XYZ Scholarship",
			ambiguities: [],
			questions: [],
			constraints: [
				{ field: "scheme", role: "investigate", operator: "include", value: "XYZ Scholarship", source: { messageIndex: 0, quote: "XYZ Scholarship" } },
			],
		},
	});

	assert.equal(session.status, "completed");
	assert.deepEqual(calls, ["research_intent"]);
	assert.equal(session.plan.entries.length, 0);
	assert.equal(session.plan.targets[0].status, "not_found");
	assert.ok(
		fakeModel.seenFilters.every((f) => JSON.stringify(f).includes('"publication.state":"published"')),
		"Repository Mongo queries must filter strictly on published state",
	);
});

test("officialTitle alternative name resolves verified scholarship, while grounded absent query safely offers related alternatives", async () => {
	const snapId = "660000000000000000000099";
	const snapText = "XYZ Scholarship Official Rules\nOpen to all Undergraduate Engineering OBC students across India.";
	const snapHash = createHash("sha256").update(snapText).digest("hex");
	const altDocs = [
		{
			_id: "660000000000000000000021",
			title: "National Engineering OBC Support Programme",
			officialTitle: "Ministry Engineering OBC Programme",
			publication: { state: "published" },
			legacy: false,
			authorityTier: 1,
			level: "UG",
			state: "All India",
			eligibility: { casteCategories: ["OBC"], eligibleStreams: ["Engineering"] },
			rules: [{ id: "stream-rule", field: "stream", operator: "IN", targetValue: ["Engineering"] }],
			fieldEvidence: [{
				field: "eligibility",
				snapshotId: snapId,
				sourceId: "nsp_central_sector",
				url: "https://scholarships.gov.in/eng-obc.pdf",
				fetchedAt: FIXTURE_NOW,
				textHash: snapHash,
				contentSha256: snapHash,
				quote: "Open to all Undergraduate Engineering OBC students across India.",
				charStart: snapText.indexOf("Open to all"),
				charEnd: snapText.length,
			}],
		},
	];
	const fakeModel = makeFakeScholarshipModel(altDocs);
	const fakeSnaps = makeFakeSnapshotModel([{
		_id: snapId,
		sourceId: "nsp_central_sector",
		url: "https://scholarships.gov.in/eng-obc.pdf",
		kind: "pdf",
		fetchedAt: FIXTURE_NOW,
		textHash: snapHash,
		sha256: snapHash,
		text: snapText,
		pages: [{ page: 1, start: 0 }],
		authorityTier: 1,
	}]);
	const repo = createMongoResearchRepository({ ScholarshipModel: fakeModel, SnapshotModel: fakeSnaps });

	// Query mentions XYZ Scholarship + Engineering OBC -> XYZ remains not_found (TARGET_UNCONFIRMED), alternative appears separately!
	const { session } = await runGraphToEnd({
		goal: "Tell me about XYZ Scholarship for Engineering OBC students",
		repository: repo,
		intentPayload: {
			objective: "Research XYZ Scholarship or related Engineering OBC programmes",
			searchQuery: "XYZ Scholarship Engineering OBC",
			ambiguities: [],
			questions: [],
			constraints: [
				{ field: "scheme", role: "investigate", operator: "include", value: "XYZ Scholarship", source: { messageIndex: 0, quote: "XYZ Scholarship" } },
				{ field: "stream", role: "funding", operator: "include", value: "Engineering", source: { messageIndex: 0, quote: "Engineering" } },
				{ field: "category", role: "applicant_current", operator: "include", value: "OBC", source: { messageIndex: 0, quote: "OBC" } },
			],
		},
		answerFn: (context) => {
			const cand = context.candidates[0];
			const p = cand.passages[0];
			return {
				message: {
					content: JSON.stringify({
						assessments: [
							{
								schemeId: cand.schemeId,
								requirementId: cand.requirements[0].id,
								status: "supported",
								dependsOn: [],
								explanation: "This related government programme explicitly covers Undergraduate Engineering students.",
								evidence: [{ evidenceId: p.id, quote: p.quote, relation: "supports" }],
							},
						],
					}),
				},
			};
		},
	});

	assert.equal(session.status, "completed");
	assert.equal(session.plan.targets[0].status, "not_found");
	assert.equal(session.plan.answer.reason, "TARGET_UNCONFIRMED");
	assert.equal(session.plan.entries[0]?.relationship, "alternative");

	// Sub-scenario: same officialTitle alias resolves verified scheme directly!
	const aliasDocs = [
		{
			...altDocs[0],
			_id: "660000000000000000000022",
			title: "National Technical Merit Fund",
			officialTitle: "XYZ Scholarship",
		},
	];
	const aliasRepo = createMongoResearchRepository({ ScholarshipModel: makeFakeScholarshipModel(aliasDocs), SnapshotModel: fakeSnaps });
	const aliasRun = await runGraphToEnd({
		goal: "Tell me about the XYZ Scholarship",
		repository: aliasRepo,
		intentPayload: {
			objective: "Find XYZ Scholarship details",
			searchQuery: "XYZ Scholarship",
			ambiguities: [],
			questions: [{ text: "Does XYZ Scholarship cover Undergraduate Engineering?", source: { messageIndex: 0, quote: "Tell me about the XYZ Scholarship" } }],
			constraints: [
				{ field: "scheme", role: "investigate", operator: "include", value: "XYZ Scholarship", source: { messageIndex: 0, quote: "XYZ Scholarship" } },
			],
		},
		answerFn: (context) => {
			const cand = context.candidates[0];
			const p = cand.passages[0];
			return {
				message: {
					content: JSON.stringify({
						assessments: [
							{
								schemeId: cand.schemeId,
								requirementId: cand.requirements[0].id,
								status: "supported",
								dependsOn: [],
								explanation: "Recorded under officialTitle XYZ Scholarship; guideline covers Undergraduate Engineering OBC students.",
								evidence: [{ evidenceId: p.id, quote: p.quote, relation: "supports" }],
							},
						],
					}),
				},
			};
		},
	});
	assert.equal(aliasRun.session.status, "completed");
	assert.equal(aliasRun.session.plan.targets[0].status, "reviewed");
	assert.equal(aliasRun.session.plan.entries[0].schemeId, "660000000000000000000022");
});

test("MongoDB search error pauses cleanly as partial TOOL_UNAVAILABLE rather than claiming scheme is absent", async () => {
	const { store } = createScriptedStore();
	const graph = createCatalogueGraph({
		store,
		provider: {
			name: "scripted",
			model: "scripted",
			async complete() {
				return {
					intentFormat: "json_schema",
					message: {
						content: JSON.stringify({
							objective: "Find XYZ Scholarship",
							searchQuery: "XYZ Scholarship",
							ambiguities: [],
							questions: [],
							constraints: [{ field: "scheme", role: "investigate", operator: "include", value: "XYZ Scholarship", source: { messageIndex: 0, quote: "XYZ Scholarship" } }],
						}),
					},
				};
			},
		},
		repository: {
			async searchPublished() { throw new Error("Mongo primary topology timeout"); },
			async getPublished() { return []; },
			async getSnapshots() { return []; },
		},
		sourceChecker: { canAcquire: () => false },
		checkpointer: new MemorySaver(),
		lease: {},
		signal: new AbortController().signal,
		allowances: {},
		adaptive: true,
		now: () => FIXTURE_NOW,
	});

	const config = { configurable: { thread_id: "db-failure-audit" } };
	await graph.invoke({ session: initialCatalogueSession("Tell me about the XYZ Scholarship") }, config);
	await assert.rejects(
		() => graph.invoke(null, config),
		(err) => err.code === "TOOL_UNAVAILABLE",
	);
});
