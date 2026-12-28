import { useEffect, useRef, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import {
	ArrowUpRight,
	Check,
	Compass,
	BookOpen,
	AlertTriangle,
	MessageCircleQuestion,
	Search,
} from "lucide-react";
import { PageStyles } from "../components/PageKit";
import { useAuth } from "../hooks/useAuth";
import ResearchDesk from "./ResearchDesk";
import Investigation from "./Investigation";
import ResearchPlan from "./ResearchPlan";
import useNavigator from "./useNavigator";
import useApplicant from "./useApplicant";
import { clearGuestDraft, readGuestDraft } from "./guestDraft";
import useDiscovery from "./discovery/useDiscovery";
import DiscoveryForm from "./discovery/DiscoveryForm";
import DiscoveryResults from "./discovery/DiscoveryResults.jsx";
import { providerLabel } from "./contracts";
import "./navigator.css";
import "./navigator-refresh.css";
import "./navigator-experience.css";
import "./investigation-workspace.css";
import "./research-notebook.css";
import "./navigator-desk.css";
import "./discovery/discovery.css";
import "./navigator-assistant.css";
import "./navigator-ask.css";

const STEPS = [
	["/navigator/ask", "Ask"],
	["/navigator/investigation", "We check"],
	["/navigator/plan", "Your answer"],
];

export default function Navigator() {
	const { user } = useAuth();
	return (
		<NavigatorPages
			key={user?._id || user?.id || user?.email || "guest"}
			signedIn={Boolean(user)}
			name={user?.name?.trim().split(/\s+/)[0] ?? ""}
		/>
	);
}

const RESEARCH_PAGE = /^\/navigator\/(?:ask|investigation|plan)\/?$/;

/** Search is the front door. Question research is a separate workspace that only runs when opened. */
function NavigatorPages({ signedIn, name }) {
	const { pathname, search } = useLocation();
	const discovery = useDiscovery({ signedIn });
	// Older links and bookmarks opened a research run from the first page.
	if (/^\/navigator\/?$/.test(pathname) && new URLSearchParams(search).has("run"))
		return <Navigate to={`/navigator/investigation${search}`} replace />;
	return RESEARCH_PAGE.test(pathname) ? (
		<NavigatorWorkspace signedIn={signedIn} name={name} />
	) : (
		<DiscoveryPages discovery={discovery} />
	);
}

function ModeSwitch({ research = false }) {
	return (
		<nav className="nv-modes" aria-label="Navigator">
			<Link to="/navigator" aria-current={research ? undefined : "page"}>
				<Search size={16} aria-hidden="true" /> Find scholarships
			</Link>
			<Link to="/navigator/ask" aria-current={research ? "page" : undefined}>
				<MessageCircleQuestion size={16} aria-hidden="true" /> Ask a question
			</Link>
		</nav>
	);
}

/** Moves focus to the page heading and names the page, as each step is a new page to a screen reader. */
function usePageHeading(rootRef, title, pathname) {
	useEffect(() => {
		const previousTitle = document.title;
		document.title = `${title} · Navigator · Udaan`;
		// Each step is a new page, so it starts at the top like one.
		window.scrollTo(0, 0);
		const heading = rootRef.current?.querySelector("h1");
		if (heading) {
			heading.tabIndex = -1;
			heading.focus({ preventScroll: true });
		}
		return () => {
			document.title = previousTitle;
		};
	}, [pathname, rootRef, title]);
}

function DiscoveryPages({ discovery }) {
	const rootRef = useRef(null),
		{ pathname } = useLocation();
	const onResults = pathname.startsWith("/navigator/results");
	usePageHeading(rootRef, onResults ? "Your results" : "Find scholarships", pathname);
	return (
		<main className="nv-root ud-root nv-explorer dsc" id="navigator-main" ref={rootRef}>
			<PageStyles />
			<div className="nv-shell">
				<ModeSwitch />
				<Routes>
					<Route index element={<DiscoveryForm discovery={discovery} />} />
					<Route path="results" element={<DiscoveryResults discovery={discovery} />} />
					<Route path="*" element={<LostPage />} />
				</Routes>
			</div>
		</main>
	);
}

function LostPage() {
	return (
		<div className="nv-empty nv-not-found">
			<Compass size={40} className="nv-empty-icon" aria-hidden="true" />
			<h1>Let’s get you back on the map.</h1>
			<p>We couldn’t find this page. Search for scholarships, or ask a question about one.</p>
			<Link className="nv-button nv-button-paper" to="/navigator">
				Find scholarships <ArrowUpRight size={17} />
			</Link>
		</div>
	);
}

function NavigatorWorkspace({ signedIn, name }) {
	const rootRef = useRef(null),
		{ pathname, search } = useLocation();
	const runId = new URLSearchParams(search).get("run");
	const research = useNavigator({ signedIn, runId });
	const [guestDraft] = useState(() => (signedIn ? readGuestDraft() : null));
	const [draft, setDraft] = useState({ goal: guestDraft?.goal ?? "" });
	const applicant = useApplicant({ signedIn, initial: guestDraft?.details });
	useEffect(() => {
		if (signedIn) clearGuestDraft();
	}, [signedIn]);

	usePageHeading(
		rootRef,
		pathname.endsWith("/investigation") ? "Checking" : pathname.endsWith("/plan") ? "Your answer" : "Ask a question",
		pathname,
	);

	const query = research.run ? `?run=${research.run.runId}` : "";
	const common = { research, signedIn, query, applicant };
	const activeIndex = pathname.endsWith("/plan")
		? 2
		: pathname.endsWith("/investigation")
			? 1
			: 0;

	return (
		<main className={`nv-root ud-root nv-explorer nv-page-${activeIndex}`} id="navigator-main" ref={rootRef}>
			<PageStyles />
			<div className="nv-shell">
				<div className="nva-top">
					<ModeSwitch research />
					<nav className="nva-steps" aria-label="Your question, step by step">
						{STEPS.map(([path, label], index) => {
							const done = index < activeIndex, ready = index === 0 || (research.run && (index === 1 || research.run.plan));
							const inner = <><span aria-hidden="true">{done ? <Check size={13} strokeWidth={3} /> : index + 1}</span>{label}</>;
							const state = index === activeIndex ? "is-now" : done ? "is-done" : "";
							return ready
								? <Link key={path} to={`${path}${index ? query : ""}`} className={state} aria-current={index === activeIndex ? "step" : undefined}>{inner}</Link>
								: <span key={path} className={state} aria-current={index === activeIndex ? "step" : undefined}>{inner}</span>;
						})}
					</nav>
				</div>

				{research.available === false && (
					<div className="nv-connection-card" role="alert">
						<span className="nv-connection-orbit" aria-hidden="true" />
						<div>
							<strong>
								{["initializing", "offline"].includes(research.connectionState)
									? "Connecting to Udaan…"
									: "Questions are unavailable right now"}
							</strong>
							<p>
								{research.error ||
									(research.connectionState === "initializing"
										? "This takes a few seconds. You can write your question while we connect."
										: "Your saved questions are safe. You can still find scholarships without asking a question.")}
							</p>
						</div>
						<button
							type="button"
							className="nv-button nv-button-paper"
							onClick={research.checkAvailability}
						>
							Reconnect
						</button>
					</div>
				)}

				{research.error && research.available !== false && (
					<div className="nv-live-error" role="alert">
						<AlertTriangle
							size={18}
							className="nv-live-error-icon"
							aria-hidden="true"
						/>
						<div className="nv-live-error-content">
							<p>{research.error}</p>
							{research.run && (
								<button type="button" onClick={research.refresh}>
									Check again
								</button>
							)}
						</div>
					</div>
				)}

				<Routes>
					<Route
						path="ask"
						element={
							<ResearchDesk {...common} name={name} draft={draft} setDraft={setDraft} />
						}
					/>
					<Route path="investigation" element={<Investigation {...common} />} />
					<Route
						path="plan"
						element={
							<ResearchPlan key={research.run?.runId || "empty"} {...common} />
						}
					/>
				</Routes>

				<details className="nv-privacy-note">
					<summary>
						<BookOpen size={15} /> How answers & privacy work
					</summary>
					<p>Your question, the details you chose to use and short extracts from official pages go to {providerLabel(research.run?.provider ?? research.provider)} to prepare your answer. Your family income is sent only as a range. Your name, email and other account details are not sent.</p>
					<p>Answers are private to your account and deleted after seven days. Always confirm eligibility and dates with the scholarship provider.</p>
					{(research.run?.provider ?? research.provider) === "gemini" && (
						<p>
							Google’s free API tier can use submitted content to improve its
							products.{" "}
							<a
								href="https://ai.google.dev/gemini-api/terms"
								target="_blank"
								rel="noreferrer"
							>
								Google API data-use terms
							</a>
						</p>
					)}
				</details>

			</div>
		</main>
	);
}
