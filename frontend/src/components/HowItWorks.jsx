import { Link } from "react-router-dom";

const TURNS = [
	{ who: "You", does: "tell us your course, home state, category and family income.", note: "About a minute. Skip anything you don’t know. We never ask for your Aadhaar number." },
	{ who: "Udaan", does: "checks that against the rules on official scholarship pages.", note: "You see what matches, what doesn’t, and a link to where each rule comes from." },
	{ who: "You", does: "apply on the official website, with your papers ready.", note: "No agents and no fees." },
];

export default function HowItWorks() {
	return (
		<section className="home-how" aria-labelledby="home-how-title">
			<div className="home-wrap">
				<h2 id="home-how-title">Who does what</h2>
				<ol>
					{TURNS.map(({ who, does, note }) => (
						<li key={does}>
							<p className="home-how-does"><strong>{who}</strong> <span>{does}</span></p>
							<p className="home-how-note">{note}</p>
						</li>
					))}
				</ol>
				<Link className="home-button" to="/navigator">See what fits me</Link>
			</div>
		</section>
	);
}
