import Logo from "./Logo";

/** The quiet single-column page used for passwords and email links. */
export default function AuthPage({ title, children }) {
	return (
		<main className="min-h-screen bg-cream-canvas flex flex-col items-center px-5 py-10 sm:py-16">
			<div className="w-full max-w-md">
				<Logo size="md" tagline="find your scholarship" />
				<h1 className="font-georgia text-3xl sm:text-4xl leading-tight text-emerald-950 mt-8 mb-3">{title}</h1>
				<div className="space-y-4 text-base leading-relaxed text-emerald-950/90">{children}</div>
			</div>
		</main>
	);
}
