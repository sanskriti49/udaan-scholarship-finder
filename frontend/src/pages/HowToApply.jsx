import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { PageStyles, Stamp } from "../components/PageKit";
import StudentDoodles from "../components/StudentDoodles";

const focusRing = "focus:outline-none focus-visible:ring-4 focus-visible:ring-yellow-200";
const STEPS = [
  {
    id: "discovery", number: "01", title: "Find and shortlist scholarships", category: "Find",
    description: "Start with scholarships that fit you, then check the official rules before you spend time applying.",
    details: [
      "Add your details and we’ll show what fits. Or filter the full list by state and level of study.",
      "Read this year’s official notice. Check the last date, the amount, how to renew, and if you can take another scholarship too.",
      "Save three to five. Turn on reminders so you don’t miss a last date.",
    ],
    note: "You’re done when you have a few scholarships that fit you, with their last dates.",
    links: [{ to: "/navigator", label: "See what fits me" }, { to: "/scholarships", label: "Browse all scholarships" }],
  },
  {
    id: "documents", number: "02", title: "Get your papers ready", category: "Papers",
    description: "Follow the scholarship’s own list. Keep clear copies in one folder so they’re ready to upload.",
    details: [
      "Start government certificates early, as they can take weeks. Check which year and which office’s certificate is accepted.",
      "Collect your ID, mark sheets, fee receipt and bank details. Ask your college for a bonafide letter if it’s needed.",
      "Follow the website’s file type and size limits. Open every scan to check it’s clear and the right way up, and that your name is spelt the same on each.",
    ],
    note: "Your checklist is saved on this device, so you can come back to it.",
    links: [{ to: "/documents", label: "Open my papers checklist" }, { to: "/scanner", label: "Check a paper" }],
  },
  {
    id: "statement", number: "03", title: "Write a personal statement, if they ask", category: "Statement (optional)",
    description: "Only some scholarships ask for one. Answer their question, stay within the word limit, and be honest.",
    details: [
      "Say what you want to study and how the money would help.",
      "Give real examples: what you did and what came of it.",
      "Read it again, then ask someone you trust to read it too.",
    ],
    note: "Not asked for one? Skip this step.",
    links: [{ to: "/application-guide", label: "Help me write it" }],
  },
  {
    id: "submission", number: "04", title: "Check everything and send it", category: "Send",
    description: "Go through it once more on the official website. Leave a day or two in case an upload fails.",
    details: [
      "Check your name, date of birth, course and bank details against your papers.",
      "Open every file you uploaded. Is it the right one, and can you read it?",
      "Send it before the last date. Make sure it says submitted, not draft. Save the application number and receipt.",
      "Keep checking the website afterwards. Your college may need to approve it, or you may be asked to fix something.",
    ],
    note: "You’re done when you have the receipt. Sending it doesn’t mean you’ve been chosen yet.",
    links: [{ to: "/resources#portals", label: "Official websites" }, { to: "/saved", label: "My saved scholarships" }],
  },
];

export default function HowToApply() {
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(hash.slice(1));
      target?.scrollIntoView({ block: "start", behavior: "instant" });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash]);

  return (
    <div className="ud-root min-h-screen bg-[#E9F0EA] font-sans text-emerald-950">
      <PageStyles />
      <header className="mx-auto max-w-7xl px-5 pb-12 pt-12 sm:px-8 sm:pt-20">
        <Link to="/resources#roadmap" className={`inline-flex items-center gap-2 text-sm font-semibold underline decoration-yellow-300 decoration-2 underline-offset-4 ${focusRing}`}>
          <ArrowLeft size={16} /> Back to Resources
        </Link>
        <div className="mt-10 grid items-center gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-12">
          <div className="max-w-2xl">
            <h1 className="font-georgia text-4xl leading-[1.05] sm:text-6xl">How to apply for a scholarship</h1>
            <p className="mt-6 max-w-xl text-base leading-relaxed text-emerald-950/75">Four steps, from finding one to sending your application. Start at the top, or jump to the step you’re on.</p>
            <aside className="relative mt-8 max-w-lg border-l-4 border-yellow-400 pl-5">
              <Stamp tilt={-3} className="text-xs">Good to know</Stamp>
              <p className="mt-3 text-sm leading-relaxed text-emerald-950/75">Every scholarship has its own rules. If this guide and the official notice disagree, follow the notice.</p>
            </aside>
          </div>
          <StudentDoodles scene="journey" />
        </div>
        <nav aria-label="Application guide sections" className="mt-12 flex flex-wrap gap-x-7 gap-y-4 border-y-[1.5px] border-emerald-950 py-5">
          {STEPS.map((step) => <Link key={step.id} to={`#${step.id}`} className={`text-sm font-semibold underline decoration-yellow-300 decoration-2 underline-offset-4 ${focusRing}`}>{step.number} {step.category}</Link>)}
        </nav>
      </header>
      <main className="mx-auto max-w-7xl px-5 pb-20 sm:px-8">
        {STEPS.map((step) => (
          <section key={step.id} id={step.id} tabIndex={-1} aria-labelledby={`${step.id}-title`} className="grid scroll-mt-28 grid-cols-[3rem_minmax(0,1fr)] gap-x-4 border-b border-emerald-950/20 py-12 sm:grid-cols-[5rem_minmax(0,1fr)] lg:grid-cols-[7rem_minmax(0,5fr)_minmax(0,6fr)] lg:gap-x-8 lg:py-16">
            <span aria-hidden className="font-georgia text-5xl leading-none text-emerald-950/25 sm:text-7xl">{step.number}</span>
            <div>
              <h2 id={`${step.id}-title`} className="font-georgia text-3xl leading-snug sm:text-4xl">{step.title}</h2>
              <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-emerald-950/80">{step.description}</p>
            </div>
            <div className="col-start-2 pt-7 lg:col-start-3 lg:pt-0">
              <ul className="relative space-y-4 rounded-sm border-[1.5px] border-emerald-950 bg-white py-5 pl-12 pr-5 text-[15px] leading-7 shadow-[3px_3px_0_#022c22] before:absolute before:inset-y-0 before:left-8 before:w-px before:bg-rose-300" style={{ backgroundImage: "repeating-linear-gradient(to bottom, transparent 0, transparent 27px, rgba(2,44,34,0.08) 27px, rgba(2,44,34,0.08) 28px)" }}>
                {step.details.map((detail) => <li key={detail}>{detail}</li>)}
              </ul>
              <p className="mt-7 border-l-4 border-yellow-300 pl-4 text-sm leading-relaxed text-emerald-950/75">{step.note}</p>
              <div className="mt-6 flex flex-wrap gap-x-6 gap-y-3">
                {step.links.map((link) => <Link key={link.to} to={link.to} className={`inline-flex items-center gap-2 text-sm font-semibold underline decoration-yellow-300 decoration-2 underline-offset-4 hover:decoration-emerald-950 ${focusRing}`}>{link.label} <ArrowRight size={14} /></Link>)}
              </div>
            </div>
          </section>
        ))}
      </main>
      <footer className="bg-emerald-950 text-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-8 px-5 py-16 sm:px-8 md:flex-row md:items-center md:justify-between">
          <div className="max-w-xl">
            <h2 className="font-georgia text-4xl leading-[1.05]">Ready to start?</h2>
            <p className="mt-4 text-base leading-relaxed text-emerald-50/80">Add your details and see which scholarships fit you.</p>
          </div>
          <Link to="/navigator" className={`inline-flex items-center justify-center gap-2 self-start rounded-md bg-yellow-300 px-6 py-3 text-sm font-semibold text-emerald-950 hover:bg-yellow-200 ${focusRing}`}>See what fits me <ArrowRight size={16} /></Link>
        </div>
      </footer>
    </div>
  );
}
