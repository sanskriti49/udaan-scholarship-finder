import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ShockedStudent } from "../../components/AnimatedIllustrations";
import { discoveryService } from "../../services/discoveryService";
import { describeField } from "./discoveryFields";
import { shortDate } from "./discoveryResults";
import "./RecentSearches.css";

export default function RecentSearches() {
	const navigate = useNavigate();
	const [items, setItems] = useState([]);

	useEffect(() => {
		const controller = new AbortController();
		discoveryService
			.list(controller.signal)
			.then((found) => {
				if (!controller.signal.aborted) setItems(found);
			})
			.catch(() => {});
		return () => controller.abort();
	}, []);

	if (!items.length) return null;

	const remove = async (id) => {
		try {
			await discoveryService.remove(id);
			setItems((current) => current.filter((item) => item.id !== id));
		} catch (error) {
			toast.error(error.message);
		}
	};

	return (
		<section className="rs" aria-labelledby="rs-title">
			<header className="rs-head">
				<div>
					<h2 id="rs-title">Pick up where you left off</h2>
					<p>Your recent searches</p>
				</div>
				<span aria-hidden="true">
					<ShockedStudent size={76} bubbleText="back again?" />
				</span>
			</header>
			<ul className="rs-list">
				{items.slice(0, 4).map(({ id, summary, updatedAt }) => {
					const label = (field) =>
						summary?.[field] ? describeField(field, summary[field]) : "";
					const title =
						label("stream") ||
						summary?.goal ||
						label("educationLevel") ||
						"Search without details";
					const details = [label("educationLevel"), label("state")]
						.filter((text) => text && text !== title)
						.join(", ");
					const counts = summary?.counts;
					const total = counts ? counts.eligible + counts.needsInfo : null;
					return (
						<li key={id} className="rs-item">
							<div className="rs-count" aria-hidden="true">
								<strong>{total ?? "?"}</strong>
								<span>
									{total === null
										? "details"
										: total === 1
											? "match"
											: "matches"}
								</span>
							</div>
							<div className="rs-body">
								<button
									type="button"
									className="rs-open"
									onClick={() => navigate(`/navigator/results?search=${id}`)}
								>
									{title}
								</button>
								{details && <p>{details}</p>}
								<div className="rs-meta">
									{counts ? (
										<>
											<span className="rs-tag is-yes">
												{counts.eligible} eligible
											</span>
											<span className="rs-tag is-maybe">
												{counts.needsInfo} to check
											</span>
										</>
									) : (
										<span className="rs-tag is-maybe">Needs details</span>
									)}
									<time>{shortDate(updatedAt)}</time>
								</div>
							</div>
							<button
								type="button"
								className="rs-delete"
								aria-label={`Delete search: ${title}`}
								onClick={() => remove(id)}
							>
								<Trash2 size={16} aria-hidden="true" />
							</button>
							<ChevronRight className="rs-arrow" size={20} aria-hidden="true" />
						</li>
					);
				})}
			</ul>
		</section>
	);
}
