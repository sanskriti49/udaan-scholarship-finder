import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import StudentDoodles from "../components/StudentDoodles";
import "../navigator/navigator-assistant.css";
import "./application-guide.css";

const TIPS = [
	["Know who is reading", "Read about the people giving the scholarship and what they care about. Then show the part of your life that fits.", "“This scholarship supports ideas for villages, so I wrote about the solar pump I helped fix, not only my marks.”"],
	["Start with a real moment", "Open with something that happened to you. Skip “I am applying for this scholarship because…”.", "“The lights went out again the night before my board exam. That was when I started reading about batteries.”"],
	["Show it, don’t just say it", "Instead of “I am a leader”, describe what you did, for how long and what changed.", "“Every Saturday for two years I taught 15 younger students. Twelve of them passed their boards.”"],
	["Sound like yourself", "Write the way you would speak to a teacher you trust. Simple words are fine.", "“I want to finish my degree without my father taking another loan.”"],
];
const PARTS = [
	["Opening", "1 or 2 sentences", "Start with a moment or something you noticed.", "“When our village lost power during board exams, I built a small battery light for our study hall.”", "“I believe I am very hardworking and deserving.”"],
	["Your background", "1 or 2 paragraphs", "Where you come from, what was hard, and how you kept going.", "“My school had no computer lab, so I learned to code on the library’s one machine.”", "“I have liked engineering since childhood.”"],
	["What you have done", "2 or 3 paragraphs", "Two or three things you are proud of, with the result.", "“Four of us built a low-cost water tester. Three schools near us now use it.”", "“I took part in many competitions and got certificates.”"],
	["Why this scholarship", "1 or 2 paragraphs", "Connect your course to what they support.", "“You support first-generation women in science. I am the first in my family to reach college.”", "“This money will help me pay my fees.”"],
	["What comes next", "1 paragraph", "What you will do with the chance, for yourself and for others.", "“I will finish my degree and start free maths classes in my district.”", "“Thank you for considering my profile.”"],
];
const STAR = [["Situation", "What was going on?"], ["Task", "What did you need to do?"], ["Action", "What did you do?"], ["Result", "What changed?"]];
const REWRITES = [
	["Studies", "Good marks in college", "Kept an 8.9 CGPA over six semesters and wrote a paper for our college conference"],
	["Leading others", "Was active in a student club", "Ran a club of 35 students and organised six workshops"],
	["Helping your community", "Did social work", "Taught 60 older neighbours how to use online banking safely"],
	["Skills", "Know coding", "Built a website that helps people nearby find blood donors"],
];
const MISTAKES = [
	["Sending the same essay everywhere", "Change a few sentences each time so they speak to this scholarship."],
	["Ignoring the word limit or the file rules", "Check the limit before you write. Name your files clearly, like Asha_Statement.pdf."],
	["Not answering the question they asked", "Underline the key words in the question. Check each one is answered before you send it."],
	["Spelling mistakes, or claims your papers don’t support", "Read it aloud, then ask a teacher or friend to check it against your certificates."],
	["Listing activities with no result", "For each one, say what changed because of you."],
];
const FINAL = [
	"I read the official notice and I meet its conditions",
	"My income, caste or EWS certificate is recent enough for this scholarship",
	"My files are the type and size the portal asks for",
	"My statement answers the question and fits the word limit",
	"Someone else has read it",
	"My bank account is linked to Aadhaar for direct payments, if the scheme pays that way",
	"I saved my application number and receipt",
];
const CHAPTERS = [["overview", "Before you write"], ["structure", "What goes where"], ["achievements", "Writing about yourself"], ["common", "Mistakes to avoid"], ["final", "Before you send it"]];
const KEY = "completedGuideSections", CHECKS = "guideFinalChecks";
const load = (key) => {
	try { const saved = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(saved) ? saved : []; } catch { return []; }
};
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The guide still works without storage. */ } };
const toggled = (list, item) => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item]);

function Overview() {
	return <>
		<p>Many scholarships don’t ask for a statement. If yours does, it is your chance to tell them what your marks and papers can’t.</p>
		<div className="nva-pair">{TIPS.map(([title, text, example]) => <section key={title} className="guide-tip"><h3>{title}</h3><p>{text}</p><blockquote>{example}</blockquote></section>)}</div>
	</>;
}
function Structure() {
	return <>
		<p>Five short parts are enough. Use the question and word limit you were given to decide how long each one is.</p>
		<ol className="guide-parts">{PARTS.map(([title, length, text, good, weak], index) => (
			<li key={title}>
				<h3><span aria-hidden="true">{index + 1}</span>{title}<small>{length}</small></h3>
				<p>{text}</p>
				<Compare good={good} weak={weak} />
			</li>
		))}</ol>
	</>;
}
const Compare = ({ good, weak }) => <div className="guide-compare"><p className="is-good"><b><Check size={15} aria-hidden="true" /> Try</b>{good}</p><p><b><X size={15} aria-hidden="true" /> Instead of</b>{weak}</p></div>;
function Achievements() {
	return <>
		<p>For anything you are proud of, answer four questions. Only use numbers that are true.</p>
		<ol className="guide-star">{STAR.map(([title, text]) => <li key={title}><strong>{title}</strong><span>{text}</span></li>)}</ol>
		<ul className="guide-parts">{REWRITES.map(([title, weak, good]) => <li key={title}><h3>{title}</h3><Compare good={good} weak={weak} /></li>)}</ul>
	</>;
}
function Mistakes() {
	return <ul className="guide-parts">{MISTAKES.map(([title, fix]) => <li key={title}><h3>{title}</h3><p><strong>Do this:</strong> {fix}</p></li>)}</ul>;
}
function Final() {
	const [ticks, setTicks] = useState(() => load(CHECKS));
	return <>
		<p>Tick these off as you go. Your ticks are saved on this device.</p>
		<div className="guide-final">{FINAL.map((item) => (
			<label key={item}><input type="checkbox" checked={ticks.includes(item)} onChange={() => { const next = toggled(ticks, item); setTicks(next); save(CHECKS, next); }} /><span>{item}</span></label>
		))}</div>
		<div className="nva-editor-actions"><Link className="nva-button" to="/navigator">Find scholarships for me <ArrowRight size={18} aria-hidden="true" /></Link><Link className="nva-button is-plain" to="/scanner">Check a certificate</Link></div>
	</>;
}
const BODY = { overview: Overview, structure: Structure, achievements: Achievements, common: Mistakes, final: Final };

export default function ApplicationGuide() {
	const [active, setActive] = useState("overview"), [done, setDone] = useState(() => load(KEY));
	const heading = useRef(null), moved = useRef(false);
	const index = CHAPTERS.findIndex(([id]) => id === active), Body = BODY[active], read = done.includes(active);
	useEffect(() => {
		if (!moved.current) return;
		heading.current?.focus({ preventScroll: true });
		heading.current?.closest("article").scrollIntoView({ block: "start" });
	}, [active]);
	const open = (id) => { moved.current = true; setActive(id); };
	const mark = (id, next) => { setDone(next); save(KEY, next); return id; };
	const onNext = () => { mark(active, read ? done : [...done, active]); open(CHAPTERS[index + 1][0]); };

	return (
		<div className="guide nva-kit">
			<main className="guide-wrap nva">
				<header className="nva-hero">
					<div><h1>How to write your scholarship statement</h1><p>Five short chapters, with examples you can learn from. About 15 minutes, or jump to the part you need.</p></div>
					<div className="guide-art"><StudentDoodles scene="writing" /></div>
				</header>
				<div className="guide-layout">
					<nav className="nva-card" aria-label="Chapters">
						<p>{CHAPTERS.filter(([id]) => done.includes(id)).length} of {CHAPTERS.length} read</p>
						<ol>{CHAPTERS.map(([id, label], order) => (
							<li key={id}><button type="button" aria-current={id === active ? "true" : undefined} onClick={() => open(id)}><span aria-hidden="true">{done.includes(id) ? <Check size={14} /> : order + 1}</span>{label}{done.includes(id) && <i className="sr-only"> (read)</i>}</button></li>
						))}</ol>
					</nav>
					<article className="nva-card">
						<h2 ref={heading} tabIndex={-1}>{CHAPTERS[index][1]}</h2>
						<Body />
						<footer>
							{index > 0 ? <button type="button" className="nva-text" onClick={() => open(CHAPTERS[index - 1][0])}><ArrowLeft size={16} aria-hidden="true" /> Back</button> : <span />}
							{index < CHAPTERS.length - 1
								? <button type="button" className="nva-button is-small" onClick={onNext}>Next: {CHAPTERS[index + 1][1]} <ArrowRight size={16} aria-hidden="true" /></button>
								: <button type="button" className="nva-button is-small is-plain" aria-pressed={read} onClick={() => mark(active, toggled(done, active))}>{read ? <><Check size={16} aria-hidden="true" /> Guide finished</> : "I’ve finished this guide"}</button>}
						</footer>
					</article>
				</div>
			</main>
		</div>
	);
}
