import { ArrowUpRight, Check, FileSearch, Route, Wallet } from "lucide-react";
import { PROMPTS } from "./contracts";

const starters = [
  { title: "Help with hostel costs", description: "Find support for the costs beyond tuition.", Icon: Wallet, tag: "THE MONEY QUESTION" },
  { title: "Understand the fine print", description: "Make sense of the rules before you apply.", Icon: FileSearch, tag: "LET’S CLEAR THINGS UP" },
  { title: "Build an application plan", description: "Work out your shortlist and what comes next.", Icon: Route, tag: "ONE STEP AT A TIME" },
];

// Choosing inspiration only edits the question; starting research is explicit.
export default function QuestionLaunchpad({ goal, onChoose }) {
  const selectedIndex = PROMPTS.findIndex(prompt => prompt.goal === goal);
  return <section className="nv-launchpad nvd-launchpad" aria-label="Choose a starting point">
    <div className="nvd-starters-heading"><span className="nvd-mini-label">A BLANK PAGE? WE GET IT.</span><h2>Borrow a little inspiration <span aria-hidden="true">↴</span></h2><p>Pick a question, then make it yours.</p></div>
      <div className="nvd-starter-grid">
        {starters.map(({ title, description, Icon, tag }, index) => {
          const selected = selectedIndex === index;
          return <button type="button" key={tag} className={`nvd-starter stop-${index}${selected ? " is-selected" : ""}`} aria-label={PROMPTS[index].label} aria-pressed={selected} onClick={() => onChoose(PROMPTS[index], index)}>
            <span className="nvd-starter-badge" aria-hidden="true"><Icon size={23} strokeWidth={1.7} /></span>
            <span className="nvd-stop-copy"><small>{tag}</small><strong>{title}</strong><span>{description}</span></span>
            <span className="nvd-starter-arrow" aria-hidden="true">{selected ? <Check size={19} /> : <ArrowUpRight size={19} />}</span>
          </button>;
        })}
      </div>
    <p className="nvd-starter-note"><Check size={14} aria-hidden="true" /> Choosing a starter won’t begin research.</p>
  </section>;
}
