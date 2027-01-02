import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import HomeStateSelect from "../navigator/HomeStateSelect";
import KiteSky from "./KiteSky";

// Worded to finish the sentence "I'm in …".
const LEVELS = [
	["Class 10", "Class 10"], ["Class 12", "Class 12"],
	["UG", "an undergraduate course"], ["PG", "a postgraduate course"], ["PhD", "a PhD"],
];

export default function Hero() {
	const navigate = useNavigate();
	const { user } = useAuth();
	const firstName = user?.name?.trim().split(/\s+/)[0];
	const knot = useRef(null);
	const [byName, setByName] = useState(false);
	const [level, setLevel] = useState("");
	const [state, setState] = useState("");
	const [search, setSearch] = useState("");

	function find(event) {
		event.preventDefault();
		const params = new URLSearchParams();
		if (byName) {
			if (search.trim()) params.set("search", search.trim());
		} else {
			if (level) params.set("level", level);
			if (state) params.set("state", state);
		}
		navigate(`/scholarships${params.size ? `?${params}` : ""}`);
	}

	return (
		<section className="home-hero" aria-labelledby="home-title">
			<KiteSky knotRef={knot} />
			<div className="home-wrap home-hero-inner">
				<div className="home-hero-words">
					{firstName && <p className="home-hello">Hi {firstName}, good to see you again.</p>}
					<h1 id="home-title"><span>Scholarships look </span><span>out of reach. </span><span>Here’s the string.</span></h1>
					<p className="home-intro">Udaan finds scholarships for students in India, reads the official rules, and tells you what to keep ready before the last date.</p>
				</div>

				<form className="home-finder" onSubmit={find} aria-label="Find scholarships">
					<div className="home-finder-row">
						{byName ? (
							<p className="home-sentence">
								<label htmlFor="home-search">I’m looking for</label>{" "}
								<input id="home-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pragati, Post-Matric…" aria-label="Scholarship name" autoFocus />
							</p>
						) : (
							<p className="home-sentence">
								I’m in{" "}
								<select aria-label="Your level of study" value={level} onChange={(event) => setLevel(event.target.value)}>
									<option value="">any class or course</option>
									{LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
								</select>{" "}
								and I’m from{" "}
								<HomeStateSelect aria-label="Your home state" value={state} onChange={(event) => setState(event.target.value)} placeholder="anywhere in India" />
							</p>
						)}
						<button type="submit" className="home-button home-find">
							<span ref={knot} className="home-knot" aria-hidden="true" />
							Find scholarships
						</button>
					</div>
					<p className="home-finder-more">
						<button type="button" onClick={() => setByName(!byName)}>{byName ? "Search by class and state" : "Search by name instead"}</button>
						<Link to="/navigator">Check which rules you meet</Link>
						<span>No account needed.</span>
					</p>
				</form>
			</div>
		</section>
	);
}
