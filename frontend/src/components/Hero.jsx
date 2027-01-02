import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Sparkles } from "lucide-react";
import { ShockedStudent } from "./AnimatedIllustrations";
import { useAuth } from "../hooks/useAuth";
import HomeStateSelect from "../navigator/HomeStateSelect";
import { formatDomicileLabel } from "../utils/indianStates";
import "./home-hero.css";

const LEVELS = [
  ["Class 10", "Class 10"], ["Class 12", "Class 12"],
  ["UG", "Undergraduate"], ["PG", "Postgraduate"], ["PhD", "PhD / research"],
];

const GROUPS = { UG: "undergrads", PG: "postgrads", PhD: "PhD students" };

/** The highlighter is about as long as the words it marks. */
const swipe = (words) => words ? { "data-filled": "", style: { "--letters": words.length } } : {};

/** What the student says back to whatever is on the paper. */
function reaction(mode, level, state) {
  if (mode === "name") return ["Umm…", "what was it called again?"];
  if (!level && !state) return ["Wait…", "there’s a scholarship for that?"];
  const group = GROUPS[level] ?? level.replace(" ", "\u00a0"), place = state && formatDomicileLabel(state);
  if (!group) return ["Wait…", `there are some in ${place}?`];
  return ["Wait…", `there’s one for ${group}${place ? ` in ${place}` : ""}?`];
}

export default function Hero() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const firstName = user?.name?.trim().split(/\s+/)[0];
  const [mode, setMode] = useState("studies");
  const [level, setLevel] = useState("");
  const [state, setState] = useState("");
  const [search, setSearch] = useState("");

  const [pause, surprise] = reaction(mode, level, state);

  function explore(event) {
    event.preventDefault();
    const params = new URLSearchParams();
    if (mode === "name") {
      if (search.trim()) params.set("search", search.trim());
    } else {
      if (level) params.set("level", level);
      if (state) params.set("state", state);
    }
    navigate(`/scholarships${params.size ? `?${params}` : ""}`);
  }

  return (
    <section className="home-hero" aria-labelledby="home-hero-title">
      <div className="home-hero-inner">
        <div className="home-hero-layout">
          <div className="home-hero-copy">
            {firstName && <p className="home-hero-hello">Welcome back, {firstName}</p>}
            <h1 id="home-hero-title">Got big plans?<br />Let’s find the<br /><em>funding.</em></h1>
            <p className="home-hero-intro">See which scholarships could be yours, what papers to keep ready, and how to apply before the last date sneaks up.</p>
            <div className="home-hero-actions">
              <Link className="home-hero-browse" to="/scholarships">Explore scholarships <ArrowUpRight size={20} aria-hidden="true" /></Link>
              <Link className="home-hero-guide" to="/navigator"><Sparkles size={18} aria-hidden="true" /> Ask Navigator what fits me</Link>
            </div>
          </div>
          <div className="home-hero-scene">
            <form className="home-paper" onSubmit={explore} aria-labelledby="home-paper-title">
              <span className="home-paper-tape" aria-hidden="true" />
              <h2 id="home-paper-title">{mode === "name" ? "Got one in mind?" : <>Tell us about <em>you.</em></>}</h2>
              <div className="home-paper-modes" role="group" aria-label="Find scholarships by">
                <button type="button" aria-pressed={mode === "studies"} onClick={() => setMode("studies")}>My studies</button>
                <button type="button" aria-pressed={mode === "name"} onClick={() => setMode("name")}>Scholarship name</button>
              </div>
              {mode === "studies" ? <>
                <label htmlFor="home-study-level">Your level of study</label>
                <span className="home-paper-line" {...swipe(LEVELS.find(([value]) => value === level)?.[1])}>
                  <select id="home-study-level" value={level} onChange={(event) => setLevel(event.target.value)}>
                    <option value="">Any level of study</option>
                    {LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </span>
                <label htmlFor="home-study-state">Your home state</label>
                <span className="home-paper-line" {...swipe(state && formatDomicileLabel(state))}>
                  <HomeStateSelect id="home-study-state" value={state} onChange={(event) => setState(event.target.value)} placeholder="All states" />
                </span>
              </> : <>
                <label htmlFor="home-scholarship-search">Scholarship name</label>
                <span className="home-paper-line" {...swipe(search.trim())}>
                  <input id="home-scholarship-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="e.g. Pragati" />
                </span>
              </>}
              <button type="submit" className="home-paper-submit">{mode === "name" ? "Find it" : "Show scholarships for me"} <ArrowRight size={19} aria-hidden="true" /></button>
              <p>No account needed.</p>
            </form>
            {/* A new answer gives him a new line, and a small jump. */}
            <div className="home-student" aria-hidden="true" key={surprise}>
              <p className="home-student-says">{pause} <strong>{surprise}</strong></p>
              <ShockedStudent showBubble={false} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
