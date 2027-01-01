import { lazy, Suspense } from "react";
import {
	createBrowserRouter,
	Link,
	Navigate,
	Outlet,
	RouterProvider,
	useLocation,
} from "react-router-dom";
import { Toaster } from "sonner";
import { AuthProvider } from "./context/AuthContext";
import Mainlayout from "./layouts/Mainlayout";
import HomePage from "./pages/HomePage";
import FullScreenLoader from "./components/FullScreenLoader";
import { useAuth } from "./hooks/useAuth";
import BrokenPage from "./pages/BrokenPage";
import { useRouteMeta } from "./hooks/usePageMeta";
import { metaForPath } from "./seo/pages.js";
import { safeReturnPath } from "./utils/authNavigation";

const Support = lazy(() => import("./pages/Support"));
const SignUp = lazy(() => import("./pages/SignUp"));
const Login = lazy(() => import("./pages/Login"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const ConfirmEmail = lazy(() => import("./pages/ConfirmEmail"));
const AdminStatus = lazy(() => import("./pages/AdminStatus"));
const Resources = lazy(() => import("./pages/Resources"));
const Scholarships = lazy(() => import("./pages/Scholarships"));
const ScholarshipPage = lazy(() => import("./pages/ScholarshipPage"));
const TopicPage = lazy(() => import("./pages/TopicPage"));
const Scanner = lazy(() => import("./scanner/Scanner"));
const Privacy = lazy(() => import("./pages/Privacy"));
const ApplicationGuide = lazy(() => import("./pages/ApplicationGuide"));
const HowToApply = lazy(() => import("./pages/HowToApply"));
const Settings = lazy(() => import("./pages/Settings"));
const TrustShield = lazy(() => import("./pages/TrustShield"));
const DocumentVault = lazy(() => import("./pages/DocumentVault"));
const SavedScholarships = lazy(() => import("./pages/SavedScholarships"));
const Navigator = lazy(() => import("./navigator/Navigator"));
const AdminReview = lazy(() => import("./pages/AdminReview"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));

const withSuspense = (Component) => (
	<Suspense fallback={<FullScreenLoader />}>
		<Component />
	</Suspense>
);

function RequireAuth({ children }) {
	const { user } = useAuth();
	const location = useLocation();
	if (user) return children;
	const back = encodeURIComponent(
		location.pathname + location.search + location.hash,
	);
	return <Navigate to={`/login?redirect=${back}`} replace />;
}

function RequireAdmin({ children }) {
	const { user } = useAuth();
	const location = useLocation();
	if (!user) {
		const back = encodeURIComponent(location.pathname + location.search + location.hash);
		return <Navigate to={`/login?redirect=${back}`} replace />;
	}
	if (user.role !== "admin") {
		return (
			<main className="min-h-[60vh] bg-[#fbfaf7] flex items-center justify-center px-4">
				<div className="max-w-md w-full bg-[#fffef9] border-[1.5px] border-[#022c22] rounded-md p-6 shadow-[4px_4px_0_#022c22]">
					<p className="text-xs font-extrabold uppercase tracking-widest text-[#991b1b] mb-2">403 · Restricted Access</p>
					<h1 className="text-xl font-bold text-[#022c22] mb-2">Administrator access required</h1>
					<p className="text-sm text-[#355246] mb-4">
						Ingestion review and publishing actions are limited to authorized Udaan administrators.
					</p>
					<Link to="/scholarships" className="inline-block bg-[#065f46] text-[#fffef9] font-bold text-sm px-4 py-2 rounded border border-[#022c22]">
						Back to Scholarships
					</Link>
				</div>
			</main>
		);
	}
	return children;
}

function GuestOnly({ children }) {
	const { user } = useAuth();
	const location = useLocation();
	if (!user) return children;
	const to = new URLSearchParams(location.search).get("redirect");
	return <Navigate to={safeReturnPath(to)} replace />;
}

function LegacyScannerRedirect() {
	const location = useLocation();
	return <Navigate to={`/scanner${location.search}${location.hash}`} replace />;
}

const withAuth = (Component) => (
	<RequireAuth>{withSuspense(Component)}</RequireAuth>
);

const withAdmin = (Component) => (
	<RequireAdmin>{withSuspense(Component)}</RequireAdmin>
);

/** Names every page for search engines, link previews and the browser tab. */
function Root() {
	useRouteMeta(metaForPath(useLocation().pathname));
	return <Outlet />;
}

const router = createBrowserRouter([{ element: <Root />, errorElement: <BrokenPage />, children: [
	{
		element: <Mainlayout />,
		children: [
			{ path: "/", element: <HomePage /> },
			{ path: "support", element: withSuspense(Support) },
			{ path: "eligibility", element: <Navigate to="/navigator" replace /> },
			{ path: "scholarships", element: withSuspense(Scholarships) },
			{ path: "scholarships/for/:topic", element: withSuspense(TopicPage) },
			{ path: "scholarships/:slug", element: withSuspense(ScholarshipPage) },
			{ path: "navigator/*", element: withSuspense(Navigator) },
			{ path: "scanner", element: withSuspense(Scanner) },
			{ path: "scanner.html", element: <LegacyScannerRedirect /> },
			{ path: "trust-shield", element: withSuspense(TrustShield) },
			{ path: "verify", element: withSuspense(TrustShield) },
			{ path: "documents", element: withSuspense(DocumentVault) },
			{ path: "document-vault", element: withSuspense(DocumentVault) },
			{ path: "saved", element: withAuth(SavedScholarships) },
			{ path: "bookmarks", element: withAuth(SavedScholarships) },
			{ path: "privacy", element: withSuspense(Privacy) },
			{ path: "resources", element: withSuspense(Resources) },
			{ path: "application-guide", element: withSuspense(ApplicationGuide) },
			{ path: "how-to-apply", element: withSuspense(HowToApply) },
			{ path: "settings", element: withAuth(Settings) },
			{ path: "admin/status", element: withAdmin(AdminStatus) },
			{ path: "admin/review", element: withAdmin(AdminReview) },
			{ path: "admin/review/:issueId", element: withAdmin(AdminReview) },
			{ path: "*", element: withSuspense(NotFoundPage) },
		],
	},
	{ path: "signup", element: <GuestOnly>{withSuspense(SignUp)}</GuestOnly> },
	{ path: "login", element: <GuestOnly>{withSuspense(Login)}</GuestOnly> },
	{ path: "forgot-password", element: withSuspense(ForgotPassword) },
	{ path: "reset-password", element: withSuspense(ResetPassword) },
	{ path: "confirm-email", element: withSuspense(ConfirmEmail) },
] }]);

export default function App() {
	return (
		<AuthProvider>
			<Toaster
				position="top-right"
				closeButton
				toastOptions={{
					className:
						"font-sans text-sm rounded-2xl shadow-[0_12px_32px_-6px_rgba(15,23,42,0.12),0_4px_12px_-2px_rgba(15,23,42,0.06)] border border-slate-200/80 backdrop-blur-md transition-all duration-200",
					classNames: {
						toast: "bg-white text-slate-800",
						title: "font-semibold text-slate-900 text-sm",
						description: "text-xs text-slate-500 mt-0.5 leading-relaxed",
						success: "!bg-emerald-50/95 !border-emerald-200/80 !text-emerald-950",
						error: "!bg-rose-50/95 !border-rose-200/80 !text-rose-950",
						warning: "!bg-amber-50/95 !border-amber-200/80 !text-amber-950",
						info: "!bg-sky-50/95 !border-sky-200/80 !text-sky-950",
						closeButton: "!bg-white/90 hover:!bg-white !text-slate-500 hover:!text-slate-800 !border-slate-200 shadow-2xs",
					},
				}}
			/>
			<RouterProvider router={router} />
		</AuthProvider>
	);
}
