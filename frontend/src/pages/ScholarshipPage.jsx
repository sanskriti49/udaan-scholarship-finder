import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowUpRight, ChevronRight, FileText, MapPin } from "lucide-react";
import AddToCalendarButton from "../components/AddToCalendarButton";
import AuthPromptModal from "../components/AuthPromptModal";
import { PageStyles } from "../components/PageKit";
import PolicyRuleTree from "../components/PolicyRuleTree";
import { DeadlineMeter, GrantAmount, SaveButton, SourceLine, VersionChips, focusRing } from "../components/ScholarshipKit";
import ScholarshipTranslator from "../components/ScholarshipTranslator";
import ShareScholarship from "../components/ShareScholarship";
import { CouldNotLoad, StartingUp } from "../components/StartupStatus";
import { useBookmark } from "../hooks/useBookmark";
import { usePageMeta } from "../hooks/usePageMeta";
import { TOPICS, topicPath } from "../seo/pages.js";
import { builtScholarship } from "../seo/saved.js";
import { aboutText, lastDate, requirementLines, scholarshipMeta, scholarshipPath } from "../seo/scholarship.js";
import { getScholarshipById, getScholarships } from "../services/scholarshipService";
import { documentItems } from "../utils/evidencePresentation.js";
import { listingOf } from "../utils/listing.js";
import { deadlineInfo, notOpenYet } from "../utils/scholarshipMeta.js";

const PATIENCE_MS = 90000;
const textLink = `font-bold underline decoration-yellow-300 decoration-2 underline-offset-4 hover:decoration-emerald-950 rounded-sm ${focusRing}`;
const topicOf = (scholarship) => TOPICS.find((topic) => topic.query.category === scholarship.category) || TOPICS.find((topic) => topic.query.level === scholarship.level);

function Section({ title, note, children }) {
	return (
		<section className="border-t-[1.5px] border-emerald-950/15 pt-8">
			<h2 className="font-bricolage-grotesque text-2xl font-medium tracking-tight">{title}</h2>
			{note && <p className="mt-1.5 max-w-[62ch] text-sm leading-relaxed text-emerald-950/70">{note}</p>}
			<div className="mt-5">{children}</div>
		</section>
	);
}

function Message({ title, children }) {
	return (
		<main className="min-h-[60vh] bg-[#E9F0EA] px-5 py-16 text-emerald-950 sm:px-8">
			<div className="mx-auto max-w-2xl">
				<h1 className="font-bricolage-grotesque text-3xl font-medium leading-tight sm:text-4xl">{title}</h1>
				<p className="mt-4 text-base leading-relaxed text-emerald-950/75">{children}</p>
				<Link to="/scholarships" className={`mt-8 inline-flex min-h-[44px] items-center rounded-full bg-emerald-800 px-6 text-sm font-bold text-white hover:bg-emerald-900 ${focusRing}`}>Browse scholarships</Link>
			</div>
		</main>
	);
}

/** Moving to another scholarship starts a fresh page, so nothing from the last one is left behind. */
export default function ScholarshipPage() {
	const { slug } = useParams();
	return <Loader key={slug} slug={slug} />;
}

function Loader({ slug }) {
	const [built] = useState(() => builtScholarship(slug));
	const [state, setState] = useState({ scholarship: built?.scholarship ?? null, status: built ? "copy" : "loading" });
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		const controller = new AbortController();
		getScholarshipById(slug, { signal: controller.signal, patienceMs: PATIENCE_MS })
			.then((response) => {
				if (controller.signal.aborted) return;
				if (!response?.success || !response.data?.title) throw new Error("Unexpected response");
				setState({ scholarship: response.data, status: "live" });
			})
			.catch((error) => {
				if (controller.signal.aborted) return;
				const code = error.response?.status;
				if (code === 404) return setState({ scholarship: null, status: "missing" });
				if (code === 410) return setState({ scholarship: { ...error.response.data?.data, withdrawn: true }, status: "withdrawn" });
				setState((previous) => ({ ...previous, status: previous.scholarship ? "copy" : "failed" }));
			});
		return () => controller.abort();
	}, [slug, attempt]);

	const { scholarship, status } = state, gone = status === "missing" || status === "withdrawn";
	usePageMeta(gone ? { path: `/scholarships/${slug}`, title: `${status === "missing" ? "Scholarship not found" : "Scholarship withdrawn"} | Udaan`, description: "This scholarship isn’t listed on Udaan.", noindex: true }
		: scholarship ? scholarshipMeta(scholarship) : null);

	if (status === "missing") return <Message title="We can’t find that scholarship.">The link may be old or typed wrong. Search the list to see if it has a new page.</Message>;
	if (status === "withdrawn") return <Message title="We took this one down.">{scholarship.title ? `“${scholarship.title}” ` : "This scholarship "}was on Udaan, but we couldn’t confirm it on an official website. Check with the provider before you share any papers.</Message>;
	if (!scholarship) return (
		<main className="min-h-[60vh] bg-[#E9F0EA] px-5 py-16 sm:px-8">
			<div className="mx-auto max-w-3xl">{status === "failed"
				? <CouldNotLoad title="We couldn’t open this scholarship" onRetry={() => { setState({ scholarship: null, status: "loading" }); setAttempt((value) => value + 1); }}>Check your connection and try again.</CouldNotLoad>
				: <StartingUp what="scholarship" />}</div>
		</main>
	);
	return <Details scholarship={scholarship} copiedAt={status === "copy" ? built?.savedAt : null} />;
}

function Similar({ scholarship, topic }) {
	const [items, setItems] = useState([]);
	const own = scholarship._id || scholarship.id;
	useEffect(() => {
		if (!topic) return;
		const controller = new AbortController();
		getScholarships({ ...topic.query, status: "active", limit: 5 }, { signal: controller.signal })
			.then((response) => { if (!controller.signal.aborted && Array.isArray(response?.data)) setItems(response.data.filter((item) => (item._id || item.id) !== own).slice(0, 4)); })
			.catch(() => {});
		return () => controller.abort();
	}, [topic, own]);
	if (!topic) return null;
	return (
		<Section title="You could also look at">
			<ul className="divide-y divide-emerald-950/10">
				{items.map((item) => (
					<li key={item._id || item.id} className="py-3 first:pt-0">
						<Link to={scholarshipPath(item)} className={textLink}>{listingOf(item).cardTitle}</Link>
						<p className="mt-1 text-sm text-emerald-950/70">{[listingOf(item).provider, deadlineInfo(item.deadline, item.status).text].filter(Boolean).join(" · ")}</p>
					</li>
				))}
			</ul>
			<Link to={topicPath(topic)} className={`mt-4 inline-block text-sm ${textLink}`}>All scholarships for {topic.name}</Link>
		</Section>
	);
}

function Details({ scholarship, copiedAt }) {
	const navigate = useNavigate();
	const id = scholarship._id || scholarship.id;
	const bookmark = useBookmark(id);
	const listing = listingOf(scholarship), { action, family } = listing;
	const requirements = requirementLines(scholarship, listing), documents = documentItems(scholarship);
	const date = lastDate(scholarship), deadline = deadlineInfo(date ? scholarship.deadline : null, scholarship.status), closed = deadline.tone === "closed", waiting = notOpenYet(scholarship);
	const topic = topicOf(scholarship), url = `${window.location.origin}${scholarshipPath(scholarship)}`;

	return (
		<main className="ud-root min-h-screen bg-[#E9F0EA] pb-24 font-sans text-emerald-950">
			<PageStyles />
			<article className="mx-auto max-w-6xl px-5 pt-8 sm:px-8">
				<nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-sm text-emerald-950/70">
					<Link to="/scholarships" className={textLink}>Scholarships</Link>
					{topic && <><ChevronRight size={14} aria-hidden="true" /><Link to={topicPath(topic)} className={textLink}>For {topic.name}</Link></>}
				</nav>

				<header className="mt-6 max-w-4xl">
					<h1 className="break-words font-bricolage-grotesque text-3xl font-medium leading-[1.12] tracking-tight sm:text-5xl" style={{ textWrap: "balance" }}>{listing.title}</h1>
					{listing.officialTitle && <p className="mt-3 text-sm text-emerald-950/70">Official name: <span lang="und">{listing.officialTitle}</span></p>}
					<p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-base text-emerald-950/75">
						{listing.provider && <span>{listing.provider}</span>}
						{scholarship.state && <span className="inline-flex items-center gap-1"><MapPin size={15} aria-hidden="true" />{scholarship.state}</span>}
						{scholarship.level && <span>{scholarship.level}</span>}
					</p>
					<ScholarshipTranslator title={scholarship.title} scholarshipId={id || scholarship.slug} className="mt-3" />
				</header>

				{copiedAt && <p role="status" className="mt-6 border-l-2 border-yellow-400 pl-3 text-sm text-emerald-950/75">This is a copy from {new Date(copiedAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" })}. We’re checking for anything newer.</p>}

				<div className="mt-10 grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-14">
					<aside aria-label="Amount, last date and links" className="rounded-2xl border-[1.5px] border-emerald-950 bg-white p-6 lg:sticky lg:top-24 lg:order-2">
						<h2 className="text-sm font-bold text-emerald-950/70">What you get</h2>
						<div className="mt-1.5"><GrantAmount amount={scholarship.amount} size="lg" showDetails /></div>
						<div className="mt-5 border-t-[1.5px] border-dashed border-emerald-950/20 pt-5">
							<h2 className="text-sm font-bold text-emerald-950/70">Last date to apply</h2>
							<p className="mt-1 text-lg font-bold">{date || "Not announced"}</p>
							{(date || scholarship.status) && <DeadlineMeter deadline={date ? scholarship.deadline : null} status={scholarship.status} className="mt-2" />}
							{date && !closed && <div className="mt-3"><AddToCalendarButton scholarship={scholarship} variant="pill" /></div>}
						</div>
						<div className="mt-6 grid gap-3">
							{action && <a href={action.url} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-full border-[1.5px] border-emerald-950 bg-emerald-800 px-5 text-center text-sm font-bold text-white transition hover:bg-emerald-900 ${focusRing}`}>
								{closed ? "Visit official site" : action.label || "Visit official site"}<ArrowUpRight size={16} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
							</a>}
							{action?.find && <p className="text-sm leading-relaxed text-emerald-950/75">That website lists many schemes. Look for “{action.find}”.</p>}
							{id && <SaveButton variant="pill" waiting={waiting} name={listing.title} saved={bookmark.saved} saving={bookmark.saving} onToggle={bookmark.toggle} />}
							{id && waiting && <p className="text-sm leading-relaxed text-emerald-950/75">{bookmark.saved ? <>It’s in your saved list. Choose how we tell you in <Link to="/settings?tab=notifications" className={textLink}>alert settings</Link>.</> : "We’ll add it to your saved list and tell you when the official dates show it’s open."}</p>}
						</div>
						<p className="mt-4 text-[13px] leading-relaxed text-emerald-950/70">You apply on the official website, not on Udaan. Applying should never cost you a fee paid to a person.</p>
					</aside>

					<div className="min-w-0 space-y-10 lg:order-1">
						{family && <VersionChips family={family} onSelect={(version) => navigate(`/scholarships/${version}`)} />}
						<section>
							<h2 className="font-bricolage-grotesque text-2xl font-medium tracking-tight">About this scholarship</h2>
							<p className="mt-4 max-w-[68ch] whitespace-pre-line text-base leading-relaxed text-emerald-950/85">{aboutText(scholarship, listing)}</p>
						</section>

						<Section title="Who can apply" note="These are the rules we have. The official notice may have more.">
							{scholarship.ruleTree ? <PolicyRuleTree tree={scholarship.ruleTree} /> : requirements.length > 0 ? (
								<dl className="divide-y divide-emerald-950/10">
									{requirements.map((item, index) => (
										<div key={index} className="grid gap-x-6 gap-y-0.5 py-3 first:pt-0 sm:grid-cols-[11rem_1fr]">
											<dt className="text-sm text-emerald-950/70">{item.name}</dt>
											<dd className="text-base font-semibold leading-snug">{item.text}{item.indicative && <span className="block text-sm font-normal text-emerald-950/70">Suggested by who runs it, not stated as a rule</span>}</dd>
										</div>
									))}
								</dl>
							) : <p className="text-base text-emerald-950/75">We don’t have the rules for this one yet. Check the official website.</p>}
							{listing.confirm.length > 0 && <div className="mt-5"><h3 className="text-sm font-bold">Check these yourself</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed">{listing.confirm.map((item, index) => <li key={index}>{item.label}</li>)}</ul></div>}
							<Link to="/navigator" className={`mt-6 inline-block text-sm ${textLink}`}>See if I fit</Link>
						</Section>

						<Section title="Papers you’ll need" note={documents.length ? "We say which ones the official page asks for. The rest are often needed." : null}>
							{documents.length ? (
								<ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
									{documents.map((item, index) => (
										<li key={item.code || index} className="flex items-start gap-3">
											<FileText size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-emerald-800" />
											<div><p className="font-semibold leading-snug">{item.name}</p><p className="text-sm text-emerald-950/70">{item.sourceCited ? "On the official page" : "Often needed. Check the official list"}</p></div>
										</li>
									))}
								</ul>
							) : <p className="text-base text-emerald-950/75">We don’t have the list of papers for this one yet. Check the official website.</p>}
							<Link to={id ? `/scanner?scholarship=${encodeURIComponent(id)}` : "/scanner"} className={`mt-6 inline-block text-sm ${textLink}`}>Check one of my papers</Link>
						</Section>

						<Section title="Send this to a friend"><ShareScholarship title={listing.title} lastDate={closed ? null : date} url={url} /></Section>
						<Similar scholarship={scholarship} topic={topic} />
						{listing.source && <Section title="Where this comes from"><SourceLine source={listing.source} alsoListed={listing.alsoListed} /></Section>}
					</div>
				</div>
			</article>
			<AuthPromptModal waiting={waiting} isOpen={bookmark.needsLogin} onClose={bookmark.closeLogin} scholarshipTitle={listing.title} scholarshipId={id} />
		</main>
	);
}
