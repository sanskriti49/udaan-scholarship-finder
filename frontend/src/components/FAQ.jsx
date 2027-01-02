import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { faqs } from "../utils/faqs";

function Question({ item, isOpen, onToggle }) {
	const id = useId();
	// Every answer opens with its short version, so that sentence stands out from the rest.
	const [, lead, rest] = item.answer.match(/^(.+?[.!?])\s+(.+)$/s) ?? [null, item.answer, ""];
	return (
		<li>
			<h3>
				<button id={`${id}-button`} type="button" aria-expanded={isOpen} aria-controls={`${id}-panel`} onClick={onToggle}>
					{item.question}
					<Plus size={22} strokeWidth={2} aria-hidden="true" />
				</button>
			</h3>
			<div id={`${id}-panel`} role="region" aria-labelledby={`${id}-button`} hidden={!isOpen} className="home-answer">
				<p><strong>{lead}</strong> {rest}</p>
				<Link to={item.path}>{item.linkLabel}</Link>
			</div>
		</li>
	);
}

export default function FAQ() {
	const [openId, setOpenId] = useState(faqs[0].id);
	return (
		<section className="home-faq" aria-labelledby="home-faq-title">
			<div className="home-wrap">
				<div className="home-faq-side">
					<h2 id="home-faq-title">Fair questions</h2>
					<p>Something else? <Link to="/support">Get help</Link> or <Link to="/how-to-apply">read how to apply</Link>.</p>
				</div>
				<ul>
					{faqs.map((item) => <Question key={item.id} item={item} isOpen={openId === item.id} onToggle={() => setOpenId(openId === item.id ? null : item.id)} />)}
				</ul>
			</div>
		</section>
	);
}
