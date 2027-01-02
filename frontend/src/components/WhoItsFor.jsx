import { Link } from "react-router-dom";

const to = (category) => `/scholarships?category=${encodeURIComponent(category)}`;

/** The ways into the list, written as one sentence instead of a grid of tiles. */
export default function WhoItsFor() {
	return (
		<section className="home-who" aria-labelledby="home-who-title">
			<div className="home-wrap">
				<h2 id="home-who-title" className="sr-only">Scholarships by who they are for</h2>
				<p className="home-who-line">
					There are scholarships for <Link to={to("Women")}>girls and women</Link>, for <Link to={to("Need based")}>families on a low income</Link>, for <Link to={to("SC / ST / OBC")}>SC, ST and OBC students</Link>, for <Link to={to("Minority")}>minority communities</Link>, for <Link to={to("Merit based")}>good marks</Link>, and plenty <Link to={to("Government")}>from the government</Link>.
				</p>
				<p className="home-who-else">Not sure which one is you? <Link to="/navigator">Answer a few questions</Link> and we’ll work it out.</p>
			</div>
		</section>
	);
}
