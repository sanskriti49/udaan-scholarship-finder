// Offline, scripted product-path checks. No live provider or source requests.
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { runStudentCase } from './studentRunner.js';
import { loadStudentCorpus, PRAGATI, TOP_SC, policyFacts } from './studentQuestions.js';
import { researchFixture, FIXTURE_NOW } from '../test/navigatorHelpers.js';
import { makeEvidence } from '../src/pipeline/core/evidence.js';
import { studentFindings } from '../../frontend/src/navigator/studentFindings.js';

const config = { maxModelCalls: 2, maxToolCalls: 10, maxResearchDecisions: 0, maxResearchCandidates: 5, answerContextChars: 16000 };
const questionRow = text => ({ text, source: { messageIndex: 0, quote: text } });
const constraint = (field, value, quote, role = 'applicant_current', messageIndex = 0) => ({ field, value, role, operator: 'include', source: { messageIndex, quote } });
const intentFor = (question, constraints) => ({ objective: 'Check the requested recorded policy', searchQuery: '', constraints, questions: [questionRow(question)], ambiguities: [] });
const publicCorpus = id => { const corpus = loadStudentCorpus(); return { ...corpus, schemes: corpus.schemes.filter(s => s._id === id) }; };

export function agenticScenarios() {
  const renewalQuestion = 'I received Pragati from first year. Can I renew it in fourth year, what academic conditions apply, and which documents must I submit?';
  const modeQuestion = 'Does Pragati explicitly permit part-time B.Tech study, and what admission conditions are recorded?';
  const correction = 'Correction: I am SC, not OBC. Keep my earlier income and course. What admission conditions still need confirmation?';
  const prior = 'I am OBC, admitted to B.Tech, with annual family income of 500000 rupees. Check Top Class Education for SC Students.';
  const alternative = researchFixture({ linkedPdf: true });
  const route = 'Applicants must be enrolled in either UG or Diploma and annual family income must not exceed Rs 300000.';
  alternative.snapshot.text = `ELIGIBILITY\n${route}\n`;
  alternative.snapshot.pages = [{ page: 1, start: 0 }];
  alternative.snapshot.textHash = createHash('sha256').update(alternative.snapshot.text).digest('hex');
  alternative.scheme.fieldEvidence = [makeEvidence(alternative.snapshot, route, { field: 'eligibility' })];
  const leaf = (id, field, targetValue, operator = 'EQ') => ({ type: 'CONDITION', id, field, operator, targetValue });
  alternative.scheme.rules = [];
  alternative.scheme.ruleTree = { type: 'AND', children: [{ type: 'OR', children: [leaf('ug', 'educationLevel', 'UG'), leaf('diploma', 'educationLevel', 'Diploma')] }, leaf('income', 'familyIncome', 300000, 'LTE')] };
  const altQuestion = 'Does either UG or Diploma meet the course rule with annual family income of 200000 rupees?';
  const deadline = researchFixture({ linkedPdf: true });
  const date = 'The recorded application deadline is 1 November 2026.';
  deadline.snapshot.text = `APPLICATION DEADLINE\n${date}\n`;
  deadline.snapshot.pages = [{ page: 1, start: 0 }];
  deadline.snapshot.textHash = createHash('sha256').update(deadline.snapshot.text).digest('hex');
  deadline.scheme.fieldEvidence = [makeEvidence(deadline.snapshot, date, { field: 'currentCycle.closesAt' })];
  const deadlineQuestion = 'What application deadline is recorded?';
  return [
    { id: 'fresh-renewal-parts', question: renewalQuestion, corpus: publicCorpus(PRAGATI), intent: intentFor(renewalQuestion, [constraint('scheme', 'Pragati', 'Pragati', 'scholarship'), constraint('studyYear', 4, 'fourth year')]),
      replies: [
        { field: 'studyYear', quote: 'duration', explanation: 'The recorded policy allows up to four funded years for first-year entrants; this does not establish current-year eligibility.' },
        { id: 'q0', quotes: ['duration', 'renewal', 'progress'], explanation: 'Recorded policy permits up to four years for first-year entrants, subject to promotion. Renew through NSP with a passing certificate/marksheet and head-of-institution letter; confirm current instructions with the institution.' },
        { topic: 'duration', quote: 'duration', explanation: 'The recorded maximum is four years for first-year entrants; current applicability still needs confirmation.' },
        { topic: 'progression', quote: 'progress', explanation: 'Failure to progress to the next class or level forfeits the scholarship; confirm your promotion record with the institution.' },
        { topic: 'documents', quote: 'renewal', explanation: 'Submit the passing certificate/marksheet and head-of-institution letter through NSP; confirm the current renewal window.' },
      ] },
    { id: 'fresh-part-time-unknown', question: modeQuestion, corpus: publicCorpus(PRAGATI), intent: intentFor(modeQuestion, [constraint('scheme', 'Pragati', 'Pragati', 'scholarship')]),
      replies: [{ id: 'q0', quote: 'entry', status: 'unknown', explanation: 'The inspected guideline requires admission at an AICTE-approved institution but does not settle part-time mode. Ask AICTE or the institution to confirm mode eligibility before relying on this scheme.' }] },
    { id: 'fresh-alternative-routes', question: altQuestion, corpus: { version: 1, asOf: FIXTURE_NOW, schemes: [alternative.scheme], snapshots: [alternative.snapshot] },
      intent: intentFor(altQuestion, [constraint('educationLevel', ['UG', 'Diploma'], 'either UG or Diploma'), constraint('incomeCeiling', 200000, '200000 rupees')]), profile: { educationLevel: 'Diploma', familyIncome: 200000 },
      replies: [{ id: 'q0', literal: route, explanation: 'Either UG or Diploma satisfies the recorded course route, alongside the Rs 300000 income ceiling. Your stated Rs 200000 is below that ceiling; these checks do not certify full current eligibility.' }] },
    { id: 'fresh-deadline-only', question: deadlineQuestion, corpus: { version: 1, asOf: FIXTURE_NOW, schemes: [deadline.scheme], snapshots: [deadline.snapshot] }, intent: intentFor(deadlineQuestion, []),
      replies: [{ id: 'q0', literal: date, explanation: 'The recorded deadline is 1 November 2026. This saved date does not independently verify a current application window; check the official portal before applying.' }] },
    { id: 'fresh-profile-correction', question: correction, conversation: [{ role: 'user', content: prior }], corpus: publicCorpus(TOP_SC),
      intent: { ...intentFor(correction, [constraint('scheme', 'Top Class Education for SC Students', 'Top Class Education for SC Students', 'scholarship', 0), constraint('category', 'SC', 'I am SC', 'applicant_current', 1), constraint('educationLevel', 'UG', 'admitted to B.Tech', 'applicant_current', 0), constraint('incomeCeiling', 500000, '500000 rupees', 'applicant_current', 0)]), questions: [{ text: correction, source: { messageIndex: 1, quote: correction } }] },
      replies: [{ id: 'q0', quote: 'category', status: 'unknown', explanation: 'Using your SC correction, the recorded clause also requires full-time admission at a notified institution and income up to Rs 8 lakh. Your institution status remains unverified; check the notified-institution list with your college.' }] },
  ];
}

// Fixed scripted explanations test the packet, validator and presentation. This
// provider does not measure natural-language understanding or fresh LLM quality.
export function scenarioProvider(item, packets = []) {
  return { name: 'offline-scripted', model: 'agentic-coverage-fixture', async complete({ mode, messages }) {
    if (mode === 'research_intent') return { intentFormat: 'json_schema', message: { content: JSON.stringify(item.intent) } };
    if (mode !== 'evidence_answer') throw new Error('Unexpected model invocation');
    const packet = JSON.parse(messages.at(-1).content); packets.push(packet);
    const candidate = packet.candidates[0], assessments = [];
    for (const req of packet.requirements) {
      const reply = item.replies.find(r => r.id === req.id || r.field === req.field || (r.topic && r.topic === req.topic));
      if (!reply || !candidate) continue;
      const anchors = reply.literal ? [reply.literal] : (reply.quotes ?? [reply.quote]).map(key => policyFacts[key].quote);
      const evidence = anchors.map(anchor => {
        const passage = candidate.passages.find(p => p.quote.includes(anchor));
        // Use the complete original passage, never an evaluation-oracle quote
        // that was not actually supplied to synthesis.
        return passage ? { evidenceId: passage.id, quote: passage.quote, relation: 'supports' } : null;
      }).filter(Boolean);
      assessments.push({ schemeId: candidate.schemeId, requirementId: req.id, status: reply.status ?? (evidence.length === anchors.length ? 'supported' : 'unknown'),
        explanation: reply.explanation, evidence, dependsOn: [] });
    }
    return { message: { content: JSON.stringify({ assessments }) } };
  } };
}

export async function runAgenticScenarios() {
  const observations = [];
  for (const item of agenticScenarios()) {
    const packets = [];
    const result = await runStudentCase({ item, corpus: item.corpus, provider: scenarioProvider(item, packets), config, profile: item.profile });
    observations.push({ ...result, visible: result.plan?.entries.map(entry => studentFindings(entry, result.plan.intent.requirements).visible),
      packetRequirements: packets.at(-1)?.requirements, packetPassages: packets.at(-1)?.candidates.flatMap(c => c.passages) });
  }
  return observations;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const tag = process.argv[2];
  if (!['before', 'after'].includes(tag)) throw new Error('Specify before or after; offline only.');
  const observations = await runAgenticScenarios();
  await fs.writeFile(new URL(`./results/2026-10-31-agentic-${tag}.json`, import.meta.url), JSON.stringify({
    notice: 'Offline scripted behavior, not fresh model quality. Same fixtures and provider script before/after; no network, credentials, databases or model APIs.', observations,
  }, null, 2) + '\n', { flag: tag === 'before' ? 'wx' : 'w' });
  console.log(JSON.stringify(observations.map(r => ({ id: r.caseId, status: r.status, error: r.error, elapsedMs: r.elapsedMs, tools: r.plan?.research.actions,
    citations: r.plan?.answer, questions: r.packetRequirements?.filter(q => q.field === 'question') })), null, 2));
}
