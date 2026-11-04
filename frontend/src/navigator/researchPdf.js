import { planText, safeSourceUrl } from './contracts.js';
import { researchSummary } from './researchSummary.js';

const ink = '#193f34';
const muted = '#52665d';
const tones = ['#fff0bc', '#e9e3fb', '#dff1e6', '#fbe1e6'];
export const RESEARCH_NEXT_STEPS = [
  'Read the current official guideline',
  'Review unresolved eligibility conditions',
  'Confirm the current application window',
];
const doodle = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="90" viewBox="0 0 100 90"><path d="M21 21 71 13 82 70 32 78Z" fill="#e9e3fb" stroke="#193f34" stroke-width="2"/><path d="M17 15 68 15 68 71 17 71Z" fill="#fffdf5" stroke="#193f34" stroke-width="2"/><path d="M25 31h33M25 39h23M25 47h29" stroke="#a7b9a9" stroke-width="2"/><circle cx="35" cy="57" r="2" fill="#193f34"/><circle cx="50" cy="57" r="2" fill="#193f34"/><path d="M38 62q5 5 10 0M77 8v12M71 14h12" fill="none" stroke="#193f34" stroke-width="2" stroke-linecap="round"/><path d="m83 40 3 5 6 1-4 5 1 6-6-3-5 3 1-6-4-5 6-1Z" fill="#ffd966" stroke="#193f34" stroke-width="1.5"/></svg>`;

// Keep Hindi, rupees and source punctuation selectable, with locally hosted fonts.
// eslint-disable-next-line no-misleading-character-class -- Keep Devanagari combining marks with their base characters.
const rich = (value) => String(value ?? '').replace(/[\u2010-\u2015]/g, '-').split(/([\u0900-\u097f\ua8e0-\ua8ff]+(?:[\s\u0900-\u097f\ua8e0-\ua8ff]*[\u0900-\u097f\ua8e0-\ua8ff])?)/u)
  .filter(Boolean).map(text => ({ text, font: /[\u0900-\u097f]/u.test(text) ? 'Devanagari' : 'Noto' }));
const paragraph = (text, options = {}) => ({ text: rich(text), margin: [0, 0, 0, 8], ...options });
const heading = (text, options = {}) => paragraph(text, { fontSize: 18, bold: true, color: ink, margin: [0, 20, 0, 12], headlineLevel: 1, ...options });
const panel = (stack, color, { padding = [14, 12, 14, 10], ...options } = {}) => ({
  table: { widths: ['*'], body: [[{ stack, fillColor: color, margin: padding }]] },
  layout: 'noBorders', margin: [0, 4, 0, 14], ...options,
});

function noteLine(line) {
  if (line.startsWith('Source: ')) {
    const raw = line.slice(8), url = raw.match(/^https?:\/\/[^\s]+/)?.[0];
    return paragraph(raw, { fontSize: 9, color: '#365b85', link: safeSourceUrl(url), margin: [12, 0, 0, 10] });
  }
  if (line.startsWith('Quote: ')) return paragraph(`“${line.slice(7)}”`, { color: '#4c5d51', margin: [12, 3, 8, 10] });
  if (/^(Still to check:|Clarification needed:|Condition not resolved|Not suitable:)/.test(line)) {
    return panel([paragraph(line, { margin: 0 })], line.startsWith('Not suitable:') ? tones[3] : tones[0], { padding: [12, 7, 12, 5], margin: [0, 2, 0, 9] });
  }
  return paragraph(line, { fontSize: 10 });
}

export function researchNotesDocument(run, checked = []) {
  const summary = researchSummary(run.plan);
  const lines = planText(run).split('\n');
  const firstEntry = lines.indexOf('');
  const context = lines.slice(3, firstEntry < 0 ? lines.length : firstEntry).filter(Boolean);
  const details = firstEntry < 0 ? [] : lines.slice(firstEntry + 1);
  const titles = new Set(run.plan.entries.map(entry => entry.title));
  let section = 0;
  const date = new Date(run.plan.generatedAt);
  const prepared = Number.isNaN(date.getTime()) ? 'Date not recorded' : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const content = [
    { columns: [{ stack: [paragraph('UDAAN / NAVIGATOR', { fontSize: 10, bold: true, characterSpacing: 1.8 }), heading('A little research.\nA clearer next step.', { fontSize: 29, margin: [0, 8, 0, 8] }), paragraph(`YOUR RESEARCH NOTEBOOK  •  ${prepared}`, { fontSize: 9, color: muted })] }, { svg: doodle, width: 90 }], columnGap: 18 },
    panel([paragraph('THE QUESTION ON YOUR MIND', { fontSize: 9, bold: true, characterSpacing: 1 }), paragraph(run.goal, { fontSize: 13, margin: 0 })], tones[1]),
    heading(summary.heading, { fontSize: 18, margin: [0, 8, 0, 8] }),
    paragraph(summary.message),
    { columns: [
      panel([paragraph(String(summary.counts.promising), { fontSize: 22, bold: true }), paragraph('with supporting findings', { fontSize: 9, margin: 0 })], tones[2]),
      panel([paragraph(String(summary.counts.unconfirmed), { fontSize: 22, bold: true }), paragraph('still to check', { fontSize: 9, margin: 0 })], tones[0]),
      panel([paragraph(String(summary.counts.concern + summary.counts.excluded), { fontSize: 22, bold: true }), paragraph('concerns or exclusions', { fontSize: 9, margin: 0 })], tones[3]),
    ], columnGap: 10, margin: [0, 12, 0, 0] },
    ...(summary.nextField ? [paragraph(`A useful next detail: ${summary.nextField}. Missing information does not mean you fail a condition.`)] : []),
    heading('Before your next step'),
    paragraph('Check the current official guideline, unresolved conditions and application window. The scholarship provider confirms final eligibility.'),
    ...RESEARCH_NEXT_STEPS.map(task => paragraph(`${checked.includes(task) ? '[x]' : '[ ]'}  ${task}`, { margin: [0, 0, 0, 6] })),
    paragraph('Personal reminders only. Checked boxes do not verify eligibility or submit an application.', { fontSize: 9, color: muted, margin: [0, 8, 0, 0] }),
    heading('Research context', { pageBreak: 'before' }),
    ...context.map(noteLine),
    ...details.filter(Boolean).flatMap(line => {
      if (titles.has(line)) {
        section += 1;
        return [panel([paragraph(`SCHOLARSHIP NOTE ${String(section).padStart(2, '0')}`, { fontSize: 9, bold: true, characterSpacing: 1 }), heading(line, { margin: [0, 4, 0, 0] })], tones[(section - 1) % tones.length], { pageBreak: section > 1 ? 'before' : undefined, margin: [0, 18, 0, 14] })];
      }
      if (line === 'Technical validation details') return [heading(line)];
      return [noteLine(line)];
    }),
  ];
  return {
    info: { title: 'Your Udaan research notebook', author: 'Udaan Navigator', subject: run.goal },
    pageSize: 'A4', pageMargins: [44, 45, 44, 52],
    defaultStyle: { font: 'Noto', fontSize: 10.5, color: ink, lineHeight: 1.3 },
    background: (_page, size) => ({ canvas: [{ type: 'rect', x: 0, y: 0, w: size.width, h: 9, color: '#e9e3fb' }] }),
    footer: (page, total) => ({ columns: [paragraph('UDAAN NAVIGATOR  /  Keep curious. Keep going.', { fontSize: 8, color: muted }), paragraph(`${page} / ${total}`, { fontSize: 8, alignment: 'right', color: muted })], margin: [44, 15, 44, 0] }),
    pageBreakBefore: (node, container) => node.headlineLevel === 1 && container.getFollowingNodesOnPage().length === 0,
    content,
  };
}

export async function downloadResearchPdf(run, checked = []) {
  const { default: pdfMake } = await import('pdfmake/build/pdfmake.min.js');
  const asset = name => new URL(`${import.meta.env.BASE_URL}fonts/${name}.ttf`, window.location.origin).href;
  pdfMake.addFonts({
    Noto: { normal: asset('NotoSans-Regular'), bold: asset('NotoSans-Bold'), italics: asset('NotoSans-Regular'), bolditalics: asset('NotoSans-Bold') },
    Devanagari: { normal: asset('Hind-Regular'), bold: asset('Hind-Bold'), italics: asset('Hind-Regular'), bolditalics: asset('Hind-Bold') },
  });
  const blob = await pdfMake.createPdf(researchNotesDocument(run, checked)).getBlob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'udaan-research-notes.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
