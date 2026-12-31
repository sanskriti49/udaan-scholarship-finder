import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PageStyles } from "../components/PageKit";
import { CardSkeleton, ScholarshipCard, focusRing } from "../components/ScholarshipKit";
import { CouldNotLoad, StartingUp } from "../components/StartupStatus";
import { usePageMeta } from "../hooks/usePageMeta";
import { TOPICS, topicMeta, topicPath, topicWorthIndexing } from "../seo/pages.js";
import { scholarshipPath } from "../seo/scholarship.js";
import { getScholarships } from "../services/scholarshipService";
import NotFoundPage from "./NotFoundPage";

const LIMIT = 24;
const filterLink = (topic) => `/scholarships?${new URLSearchParams(topic.query)}`;

/** A list for one group of students, such as girls or students in Bihar. */
export default function TopicPage() {
	const { topic: slug } = useParams(), topic = TOPICS.find((item) => item.slug === slug);
	return topic ? <TopicList key={slug} topic={topic} /> : <NotFoundPage />;
}

function TopicList({ topic }) {
	const navigate = useNavigate();
	const [state, setState] = useState({ items: null, total: 0, failed: false, waiting: false });
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		const controller = new AbortController();
		getScholarships({ ...topic.query, status: "active", limit: LIMIT }, { signal: controller.signal, patienceMs: 90000, onWaiting: () => { if (!controller.signal.aborted) setState((previous) => ({ ...previous, waiting: true })); } })
			.then((response) => {
				if (controller.signal.aborted) return;
				if (!Array.isArray(response?.data)) throw new Error("Unexpected response");
				const local = (item) => Number(Boolean(topic.state) && item.state === topic.state);
				setState({ items: [...response.data].sort((a, b) => local(b) - local(a)), total: response.total ?? response.data.length, failed: false, waiting: false });
			})
			.catch(() => { if (!controller.signal.aborted) setState({ items: null, total: 0, failed: true, waiting: false }); });
		return () => controller.abort();
	}, [topic, attempt]);
	const { items, total, failed, waiting } = state;
	usePageMeta(items ? { ...topicMeta(topic), noindex: !topicWorthIndexing(topic, items) } : null);

	return (
		<main className="ud-root min-h-screen bg-[#E9F0EA] px-5 pb-24 pt-10 font-sans text-emerald-950 sm:px-8">
			<PageStyles />
			<div className="mx-auto max-w-7xl">
				<Link to="/scholarships" className={`text-sm font-bold underline decoration-yellow-300 decoration-2 underline-offset-4 hover:decoration-emerald-950 ${focusRing}`}>All scholarships</Link>
				<h1 className="mt-5 max-w-3xl font-bricolage-grotesque text-4xl font-medium leading-[1.08] tracking-tight sm:text-5xl" style={{ textWrap: "balance" }}>Scholarships for {topic.name}</h1>
				<p className="mt-4 max-w-[58ch] text-base leading-relaxed text-emerald-950/75 sm:text-lg">{topic.intro}</p>
				<div className="mt-10">
					{failed ? <CouldNotLoad title="We couldn’t load these just now" onRetry={() => { setState({ items: null, total: 0, failed: false, waiting: false }); setAttempt((value) => value + 1); }}>Check your connection and try again.</CouldNotLoad>
						: waiting ? <StartingUp />
							: items?.length === 0 ? <p className="text-base">Nothing open for this group right now. <Link to="/scholarships" className="font-bold underline underline-offset-4">Look through all scholarships</Link>.</p>
								: <div className="grid gap-7 md:grid-cols-2 xl:grid-cols-3">{items ? items.map((item, index) => <ScholarshipCard key={item._id || item.slug} s={item} index={index} onOpen={() => navigate(scholarshipPath(item))} onSelectVersion={(id) => navigate(`/scholarships/${id}`)} />) : [0, 1, 2].map((key) => <CardSkeleton key={key} />)}</div>}
				</div>
				{total > LIMIT && <Link to={filterLink(topic)} className={`mt-10 inline-flex min-h-[44px] items-center rounded-full bg-emerald-800 px-6 text-sm font-bold text-white hover:bg-emerald-900 ${focusRing}`}>See all {total} and filter them</Link>}
				<TopicLinks current={topic.slug} />
			</div>
		</main>
	);
}

function TopicLinks({ current }) {
	return (
		<nav aria-labelledby="more-topics" className="mt-16 border-t-[1.5px] border-emerald-950/15 pt-8">
			<h2 id="more-topics" className="font-bricolage-grotesque text-2xl font-medium">More lists</h2>
			<ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2.5 text-sm">
				{TOPICS.filter((topic) => topic.slug !== current).map((topic) => <li key={topic.slug}><Link to={topicPath(topic)} className={`font-semibold underline decoration-emerald-950/30 underline-offset-4 hover:decoration-emerald-950 ${focusRing}`}>For {topic.name}</Link></li>)}
			</ul>
		</nav>
	);
}
