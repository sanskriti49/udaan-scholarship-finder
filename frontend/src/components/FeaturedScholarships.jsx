import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getScholarships } from "../services/scholarshipService";
import { scholarshipPath } from "../seo/scholarship.js";
import { formatGrant } from "../utils/formatGrant";
import { recallList, rememberList } from "../utils/listMemory";
import { listingOf } from "../utils/listing";
import { deadlineInfo } from "../utils/scholarshipMeta";

const LENSES = [
	{ id: "deadline", label: "Closing soon", params: { sort: "deadline" } },
	{ id: "amount", label: "Biggest amounts", params: { sort: "amount_high" } },
	{ id: "updated", label: "Just updated", params: { sort: "newest", hasChanges: "true" } },
];
const SHOWN = 6;

function Row({ scholarship }) {
	const { cardTitle, provider } = listingOf(scholarship);
	const closes = deadlineInfo(scholarship.deadline, scholarship.status), grant = formatGrant(scholarship.amount);
	return (
		<li>
			<Link className="home-row" to={scholarshipPath(scholarship)}>
				<span className="home-row-date" data-tone={closes.tone}>
					{closes.date && <strong>{closes.date}</strong>}
					<span>{closes.text}</span>
				</span>
				<span className="home-row-name">
					<strong>{cardTitle}</strong>
					{provider && <span>{provider}</span>}
				</span>
				<span className="home-row-amount" data-plain={grant.isUnpublished || grant.isNarrative || undefined}>
					<strong>{grant.main}</strong>
					{grant.period && <span>{grant.period.replace("/", "a ")}</span>}
				</span>
			</Link>
		</li>
	);
}

export default function FeaturedScholarships() {
	const tabs = useRef([]);
	const [lens, setLens] = useState(LENSES[0]);
	const [{ loading, error, items }, setList] = useState({ loading: true, error: false, items: [] });

	useEffect(() => {
		const controller = new AbortController(), params = { ...lens.params, limit: SHOWN }, copy = recallList(params);
		// The last list shows at once on a return visit and is replaced when the new one arrives.
		const timer = copy ? setTimeout(() => setList({ loading: false, error: false, items: copy.data }), 0) : null;
		getScholarships(params, { signal: controller.signal, patienceMs: 90000 })
			.then((result) => {
				if (controller.signal.aborted) return;
				clearTimeout(timer);
				rememberList(params, result);
				setList({ loading: false, error: !result.success, items: result.data || [] });
			})
			.catch(() => !controller.signal.aborted && !copy && setList({ loading: false, error: true, items: [] }));
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [lens]);

	function pick(next) {
		if (next.id === lens.id) return;
		setList((list) => ({ ...list, loading: true }));
		setLens(next);
	}
	function step(event, index) {
		const move = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: LENSES.length - 1 }[event.key];
		if (move === undefined) return;
		event.preventDefault();
		const next = (move + LENSES.length) % LENSES.length;
		pick(LENSES[next]);
		tabs.current[next]?.focus();
	}

	return (
		<section className="home-open" aria-labelledby="home-open-title">
			<div className="home-wrap">
				<div className="home-open-head">
					<h2 id="home-open-title">Open right now</h2>
					<div role="tablist" aria-label="Which scholarships to show" className="home-tabs">
						{LENSES.map((item, index) => (
							<button
								key={item.id}
								ref={(element) => { tabs.current[index] = element; }}
								id={`home-tab-${item.id}`}
								type="button"
								role="tab"
								aria-selected={item.id === lens.id}
								aria-controls="home-open-list"
								tabIndex={item.id === lens.id ? 0 : -1}
								onClick={() => pick(item)}
								onKeyDown={(event) => step(event, index)}
							>
								{item.label}
							</button>
						))}
					</div>
				</div>

				<div id="home-open-list" role="tabpanel" aria-labelledby={`home-tab-${lens.id}`} aria-busy={loading}>
					{loading ? (
						<ul className="home-rows">
							{Array.from({ length: SHOWN }, (_, index) => <li key={index} className="home-row home-row-empty" aria-hidden="true"><i /><i /><i /></li>)}
						</ul>
					) : items.length ? (
						<ul className="home-rows">{items.slice(0, SHOWN).map((item) => <Row key={item._id || item.slug} scholarship={item} />)}</ul>
					) : (
						<p className="home-none">{error ? "We couldn’t load these just now. The full list may still open." : "Nothing here right now. Try the full list."}</p>
					)}
				</div>
				<Link className="home-more" to={`/scholarships?${new URLSearchParams(lens.params)}`}>See all {lens.label.toLowerCase()}</Link>
			</div>
		</section>
	);
}
