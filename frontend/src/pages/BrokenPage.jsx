import { focusRing } from "../components/ScholarshipKit";

/** Shown when a page fails to open, in place of a raw error message. */
export default function BrokenPage() {
	return (
		<main className="grid min-h-screen place-items-center bg-[#E9F0EA] px-5 py-16 text-emerald-950">
			<div className="max-w-xl" role="alert">
				<h1 className="font-bricolage-grotesque text-3xl font-medium leading-tight sm:text-4xl">This page didn’t open.</h1>
				<p className="mt-4 text-base leading-relaxed text-emerald-950/75">Udaan may have been updated while you had it open, or your connection dropped. Loading it again usually fixes this.</p>
				<div className="mt-8 flex flex-wrap gap-3">
					<button type="button" onClick={() => window.location.reload()} className={`min-h-[44px] cursor-pointer rounded-full bg-emerald-800 px-6 text-sm font-bold text-white hover:bg-emerald-900 ${focusRing}`}>Load it again</button>
					<a href="/scholarships" className={`inline-flex min-h-[44px] items-center rounded-full border-[1.5px] border-emerald-950 bg-white px-6 text-sm font-bold ${focusRing}`}>Browse scholarships</a>
				</div>
			</div>
		</main>
	);
}
