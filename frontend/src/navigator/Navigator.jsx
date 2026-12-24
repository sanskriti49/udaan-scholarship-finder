import { useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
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

const STEPS = [
	["/navigator/ask", "01", "Ask a question"],
	["/navigator/investigation", "02", "Research"],
	["/navigator/plan", "03", "Your findings"],
];

export default function Navigator() {
	const { user } = useAuth();
	return (
		<NavigatorPages
			key={user?._id || user?.id || user?.email || "guest"}
			signedIn={Boolean(user)}
		/>
	);
}

const RESEARCH_PAGE = /^\/navigator\/(?:ask|investigation|plan)\/?$/;

/** Search is the front door. Question research is a separate workspace that only runs when opened. */
function NavigatorPages({ signedIn }) {
	const { pathname, search } = useLocation();
	const discovery = useDiscovery({ signedIn });
	// Older links and bookmarks opened a research run from the first page.
	if (/^\/navigator\/?$/.test(pathname) && new URLSearchParams(search).has("run"))
		return <Navigate to={`/navigator/investigation${search}`} replace />;
	return RESEARCH_PAGE.test(pathname) ? (
		<NavigatorWorkspace signedIn={signedIn} />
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
				<MessageCircleQuestion size={16} aria-hidden="true" /> Research a question
			</Link>
		</nav>
	);
}

/** Moves focus to the page heading and names the page, as each step is a new page to a screen reader. */
function usePageHeading(rootRef, title, pathname) {
	useEffect(() => {
		const previousTitle = document.title;
		document.title = `${title} · Navigator · Udaan`;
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

function NavigatorWorkspace({ signedIn }) {
	const rootRef = useRef(null),
		{ pathname, search } = useLocation();
	const runId = new URLSearchParams(search).get("run");
	const research = useNavigator({ signedIn, runId });
	const [draft, setDraft] = useState({
		goal: "",
		includeProfile: false,
		profile: {
			educationLevel: "",
			state: "",
			familyIncome: "",
			percentage: "",
		},
	});

	usePageHeading(
		rootRef,
		pathname.endsWith("/investigation") ? "Investigation" : pathname.endsWith("/plan") ? "Research plan" : "Your brief",
		pathname,
	);

	const query = research.run ? `?run=${research.run.runId}` : "";
	const common = { research, signedIn, query };
	const activeIndex = pathname.endsWith("/plan")
		? 2
		: pathname.endsWith("/investigation")
			? 1
			: 0;

	return (
		<main className={`nv-root ud-root nv-explorer nv-page-${activeIndex}`} id="navigator-main" ref={rootRef}>
			<PageStyles />
			<div className="nv-shell">
				<ModeSwitch research />
				<nav className="nv-page-nav nvd-stepper" aria-label="Navigator pages">
					{STEPS.map(([path, number, label], index) => (
						<NavLink
							key={path}
							to={`${path}${path === "/navigator/ask" ? "" : query}`}
							end
							className={({ isActive }) =>
								`nvd-step${isActive ? " active is-active" : ""}${(index === 0 && research.run || index === 1 && research.run?.plan) && index < activeIndex ? " is-done" : ""}`
							}
						>
							<span className="nvd-step-num">
									{(index === 0 && research.run || index === 1 && research.run?.plan) && index < activeIndex ? (
									<Check size={14} aria-hidden="true" />
								) : (
									number
								)}
							</span>
							<span className="nvd-step-label">{label}<small aria-hidden="true">{["Make it yours", "Follow the clues", "Your next move"][index]}</small></span>
						</NavLink>
					))}
				</nav>

				{research.available === false && (
					<div className="nv-connection-card" role="alert">
						<span className="nv-connection-orbit" aria-hidden="true" />
						<div>
							<strong>
								{["initializing", "offline"].includes(research.connectionState)
									? "Connecting to Udaan…"
									: "Research is unavailable"}
							</strong>
							<p>
								{research.error ||
									(research.connectionState === "initializing"
										? "Reconnecting to saved scholarships. You can write your question while we connect."
										: "The service is unavailable right now. Your saved questions have not been deleted.")}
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
									Refresh saved progress
								</button>
							)}
						</div>
					</div>
				)}

				<Routes>
					<Route
						path="ask"
						element={
							<ResearchDesk {...common} draft={draft} setDraft={setDraft} />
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
					<p>Your question and selected excerpts go to {providerLabel(research.run?.provider ?? research.provider)}. Notes are private to your account and expire after seven days. Confirm eligibility and dates with the scholarship provider.</p>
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
