import { ArrowUpRight, Check, FileSearch, Route, Wallet } from "lucide-react";
import { ConfusedDetective } from "../components/AnimatedIllustrations";
import { PROMPTS } from "./contracts";

const starters = [
  { title: "Help with hostel costs", Icon: Wallet, tag: "Funding", route: "M91 363 C55 258 378 335 338 138" },
  { title: "Understand the fine print", Icon: FileSearch, tag: "Conditions", route: "M91 363 C40 302 142 295 143 238" },
  { title: "Build an application plan", Icon: Route, tag: "Next steps", route: "M91 363 C123 426 267 461 329 381" },
];

// Choosing inspiration only edits the question; starting research is explicit.
export default function QuestionLaunchpad({ goal, onChoose }) {
  const selectedIndex = PROMPTS.findIndex(prompt => prompt.goal === goal);
  return <section className="nv-launchpad nvd-launchpad nvd-field-map" aria-label="Choose a starting point">
    <div className="nvd-starters-heading"><span className="nvd-mini-label">A LITTLE MAP FOR YOUR BIG PLANS</span><h2>Choose your starting point <span aria-hidden="true">↴</span></h2><p>Pick a path on the map, then make the question yours.</p></div>
    <div className="nvd-map-surface">
      <svg className="nvd-map-art" viewBox="0 0 480 500" fill="none" aria-hidden="true">
        <path d="m22 65 145-23 147 23 143-26 12 401-151 28-150-27-138 25Z" fill="#cbd5bc" opacity=".6" transform="translate(4 8)" />
        <path d="m22 65 145-23 147 23 143-26 12 401-151 28-150-27-138 25Z" fill="#fff2c8" stroke="#9aaa83" strokeWidth="1.5" />
        <path d="m167 42 147 23 4 403-150-27Z" fill="#f5e6b6" />
        <path d="m314 65 143-26 12 401-151 28Z" fill="#e3edcf" />
        <g stroke="#9cb58d" strokeWidth="1" opacity=".6">
          <path d="M30 135c52-60 112 31 148-1s94-36 137-8 89-5 144-33M27 152c58-64 118 34 158-2s90-33 132-3 91-4 142-35M30 171c58-62 121 30 157-2s91-35 127-7 95 1 147-32" />
          <path d="M41 407c41-31 67 12 101-5s79-39 116-11 78 10 110-1 67-4 94 13M40 425c46-34 70 9 108-6s76-34 110-8 77 12 111-2 66-2 94 14" />
          <path d="M228 200c25-29 72-32 90-3s-2 77-40 74-81-42-50-71Zm14 6c20-20 53-24 65-1s-5 54-32 52-55-33-33-51Z" />
          <path d="m167 42 1 399M314 65l4 403" strokeDasharray="3 5" />
        </g>
        <path d="M349 76c-7 49-69 75-38 126s111 42 106 123 19 101 46 111" stroke="#b1d3d5" strokeWidth="16" />
        <path d="M349 76c-7 49-69 75-38 126s111 42 106 123 19 101 46 111" stroke="#d4e9e5" strokeWidth="8" />
        {starters.map(({ route, tag }, index) => <path key={tag} d={route} className={`nvd-map-route${selectedIndex === index ? " is-selected" : ""}`} strokeWidth="2.5" strokeDasharray="5 8" strokeLinecap="round" />)}
        <g stroke="#24483d" strokeWidth="1.7" strokeLinejoin="round">
          <path d="m74 104 19-10 19 10-19 10Z" fill="#ffda6d" /><path d="M80 108v10q13 10 26 0v-10m6-4v17" />
          <path d="m374 246 8-15 8 15Zm0 10 8-16 8 16Zm25 7 8-15 8 15Zm0 10 8-16 8 16Z" fill="#b8ce98" /><path d="M382 256v9m25 8v8" />
          <path d="m207 346 6-10 5 10 11 2-8 8 2 11-10-5-10 5 2-11-8-8Z" fill="#f0a98e" />
          <circle cx="393" cy="94" r="19" fill="#fffdf7" /><path d="m393 79 5 15-5 15-5-15Z" fill="#ffda6d" /><path d="m393 94 5 0-5 15Z" fill="#24483d" />
          <circle cx="91" cy="363" r="10" fill="#ffda6d" /><circle cx="91" cy="363" r="3" fill="#24483d" />
        </g>
        <g stroke="#83957d" strokeLinecap="round"><path d="m49 215 3 5m5-8 2 4m190-108 4 4m-2-10 4 5m-70 299 4 4m-2-10 4 5" /></g>
      </svg>
      <span className="nvd-map-explorer" aria-hidden="true"><ConfusedDetective size={104} /></span>
      <div className="nvd-starter-grid">
        {starters.map(({ title, Icon, tag }, index) => {
          const selected = selectedIndex === index;
          return <button type="button" key={tag} className={`nvd-starter nvd-map-stop stop-${index}${selected ? " is-selected" : ""}`} aria-label={PROMPTS[index].label} aria-pressed={selected} onClick={() => onChoose(PROMPTS[index], index)}>
            <span className="nvd-starter-badge" aria-hidden="true"><Icon size={21} strokeWidth={1.7} /></span>
            <span className="nvd-stop-copy"><small>{tag}</small><strong>{title}</strong></span>
            <span className="nvd-starter-arrow" aria-hidden="true">{selected ? <Check size={19} /> : <ArrowUpRight size={19} />}</span>
          </button>;
        })}
      </div>
    </div>
    <p className="nvd-starter-note"><Check size={14} aria-hidden="true" /> Choosing a starter won’t begin research.</p>
  </section>;
}
