import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Plus } from "lucide-react";
import { faqs } from "../utils/faqs";
import { AskingStudent } from "./AnimatedIllustrations";
import "./faq.css";

const TOPICS = [...new Set(faqs.map((item) => item.category))].map((name) => ({
	name,
	items: faqs.filter((item) => item.category === name),
}));

// Every answer opens with its short version, so that sentence is shown large and the rest below it.
function splitAnswer(answer) {
	const [, lead, rest] = answer.match(/^(.+?[.!?])\s+(.+)$/s) ?? [null, answer, ""];
	return { lead, rest };
}

function Question({ item, isOpen, onToggle }) {
	const id = useId();
	const { lead, rest } = splitAnswer(item.answer);
	return (
		<li className={`faq-item ${isOpen ? "is-open" : ""}`}>
			<h4>
				<button
					id={`${id}-button`}
					type="button"
					className="faq-question"
					aria-expanded={isOpen}
					aria-controls={`${id}-panel`}
					onClick={onToggle}
				>
					<span>{item.question}</span>
					<span className="faq-toggle" aria-hidden="true"><Plus size={16} strokeWidth={2.5} /></span>
				</button>
			</h4>
			<div id={`${id}-panel`} role="region" aria-labelledby={`${id}-button`} hidden={!isOpen} className="faq-answer">
				<p className="faq-lead">{lead}</p>
				{rest && <p className="faq-rest">{rest}</p>}
				<Link to={item.path} className="faq-link">
					{item.linkLabel} <ArrowRight size={16} aria-hidden="true" />
				</Link>
			</div>
		</li>
	);
}

export default function FAQ() {
	const [openId, setOpenId] = useState(faqs[0].id);

	return (
		<section aria-labelledby="faq-heading" className="faq">
			<div className="faq-inner">
				<div className="faq-side">
					<h2 id="faq-heading" className="font-serif">
						Good questions. <span className="ud-display">Straight answers.</span>
					</h2>
					<p className="faq-intro">What you can do here, and what our checks do and don’t tell you.</p>
					<div className="faq-help">
						<div>
							<h3>Still stuck?</h3>
							<Link to="/support" className="faq-link">Get help <ArrowRight size={16} aria-hidden="true" /></Link>
							<Link to="/how-to-apply" className="faq-link">Read how to apply <ArrowRight size={16} aria-hidden="true" /></Link>
						</div>
						<AskingStudent size={148} className="faq-student" />
					</div>
				</div>

				<div className="faq-topics">
					{TOPICS.map((topic) => (
						<div key={topic.name} className="faq-topic">
							<h3>{topic.name}</h3>
							<ul>
								{topic.items.map((item) => (
									<Question
										key={item.id}
										item={item}
										isOpen={openId === item.id}
										onToggle={() => setOpenId(openId === item.id ? null : item.id)}
									/>
								))}
							</ul>
						</div>
					))}
				</div>
			</div>
		</section>
	);
}
