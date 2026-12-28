import { findingGroup } from './researchSummary.js';

export const STAGES = [
  { key: 'search', label: 'Find schemes' }, { key: 'read', label: 'Read the rules' },
  { key: 'check', label: 'Check what fits' }, { key: 'notes', label: 'Write your answer' },
];
const TOOL_STAGE = { searchScholarships: 0, findGuidelinePassages: 1, checkOfficialSource: 1, retrieveOfficialGuideline: 1, evaluateMatches: 2, finishInvestigation: 3 };
export function stageOf(event) { return ['prepare_notes', 'answer_evidence'].includes(event?.action) ? 3 : TOOL_STAGE[event?.tool] ?? -1; }

const STEPS = {
  understand: { now: 'Understanding your question', done: 'Understood your question' },
  correct_intent: { now: 'Reading your question again', done: 'Read your question again' },
  research_decision: { now: 'Deciding what to check next', done: 'Decided what to check next' },
  find_alternatives: { now: 'Looking for similar scholarships', done: 'Looked for similar scholarships' },
  answer_evidence: { now: 'Writing your answer from the official text', done: 'Wrote your answer from the official text' },
  prepare_notes: { now: 'Putting together what we found', done: 'Put together what we found' },
  searchScholarships: { now: 'Looking for scholarships', done: 'Looked for scholarships' },
  findGuidelinePassages: { now: 'Reading the official rules', done: 'Read the official rules' },
  checkOfficialSource: { now: 'Checking the official page', done: 'Checked the official page' },
  retrieveOfficialGuideline: { now: 'Opening the official guideline', done: 'Opened the official guideline' },
  evaluateMatches: { now: 'Checking the rules against your details', done: 'Checked the rules against your details' },
  requestClarification: { now: 'Checking if we need anything from you', done: 'Asked you for a detail' },
  finishInvestigation: { now: 'Preparing your findings', done: 'Prepared your findings' },
};
/** Actions name what a step is for, so they win over the tool that carried it out. */
export const describeStep = event => STEPS[event?.action] ?? STEPS[event?.tool] ?? (event?.tool ? { now: 'Working on it', done: 'Finished a step' } : STEPS.understand);

/** One line per finished step, with repeats counted, and the step still running last. */
export function activityLog(events = [], working = false) {
  const log = [];
  events.forEach((event, index) => {
    if (event.type.endsWith('started')) {
      if (working && index === events.length - 1) log.push({ key: event.sequence, tone: 'live', text: describeStep(event).now, times: 1 });
      return;
    }
    const tone = event.type.endsWith('failed') ? 'failed' : event.type.endsWith('retrying') ? 'live' : 'done';
    const step = describeStep(event), previous = log.at(-1);
    const text = event.type === 'model_retrying' ? 'The connection dropped, so we tried again' : tone === 'failed' ? `Couldn’t finish: ${step.now.charAt(0).toLowerCase()}${step.now.slice(1)}` : step.done;
    if (previous && previous.text === text && previous.tone === tone) {
      previous.times += 1; previous.results += event.resultCount ?? 0;
    } else log.push({ key: event.sequence, tone, text, times: 1, results: event.resultCount ?? 0, tool: event.tool ?? null });
  });
  return log;
}

export function formatClock(value) {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
export function investigationActivity(run, busy = false) {
  const events = run?.events ?? [], last = events.at(-1);
  const working = !!run && (busy || run.status === 'running') && !['completed', 'cancelled', 'quota_exhausted', 'awaiting_input'].includes(run.status);
  const active = working && last?.type?.endsWith('started') ? last : null;
  const index = active ? stageOf(active) : -1;
  const reached = [...new Set(events.filter(event => event.type?.endsWith('completed')).map(stageOf).filter(value => value >= 0))];
  let mood = active?.type === 'model_started' ? 'planning' : index === 0 ? 'search' : index === 1 ? 'read' : index === 2 ? 'rules' : index === 3 ? 'read' : 'idle';
  if (run?.status === 'completed') mood = run.plan?.entries?.some(entry => findingGroup(entry) === 'promising'
    && (!run.plan.answer || run.plan.answer.status === 'answered')) ? 'done' : 'empty';
  else if (run?.status === 'queued') mood = 'planning';
  else if (run?.status === 'quota_exhausted') mood = 'quota';
  else if (run?.status === 'cancelled') mood = 'cancelled';
  else if (!working || ['partial', 'interrupted'].includes(run?.status)) mood = 'paused';
  const label = active ? describeStep(active).now
    : working ? last?.type === 'model_retrying' ? 'The connection dropped. Trying again' : 'Working out the next step'
      : run?.status === 'queued' ? 'Waiting for our turn to start' : null;
  const chips = [];
  if (run?.collectedPassageCount > 0) chips.push({ key: 'sources', label: `${run.collectedPassageCount} official ${run.collectedPassageCount === 1 ? 'extract' : 'extracts'} read` });
  return { mood, activeIndex: index, reached, label, working, chips };
}

