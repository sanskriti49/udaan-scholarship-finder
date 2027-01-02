import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import StudentDoodles from "./StudentDoodles";
import "./home-notice.css";

const focusRing =
	"focus:outline-none focus-visible:ring-4 focus-visible:ring-yellow-200 focus-visible:ring-offset-0";

// What a notice tends to say, and what it comes down to. The wording on the left is made up.
const CLAUSES = [
	{
		notice: ["4.1  The applicant shall, prior to submission, furnish ", "particulars of course, State of domicile, category and annual family income", " in the form and manner as may be prescribed by the competent authority from time to time."],
		title: "Tell us about you",
		plain: "Your course, home state, category and family income. Skip anything you don’t know. We never ask for your Aadhaar number.",
	},
	{
		notice: ["4.2  Notwithstanding anything contained hereinabove, ", "eligibility shall be determined strictly as per the conditions laid down", " in these guidelines, read with such amendments as may be notified in this behalf."],
		title: "We check the rules",
		plain: "You see what matches, what doesn’t, and a link to where each rule comes from.",
	},
	{
		notice: ["4.3  Applications shall be ", "submitted only through the official portal, and no fee is payable", " to any person, agency or intermediary purporting to act on behalf of the Department."],
		title: "Apply on the official website",
		plain: "Go straight there with your papers ready. No agents and no fees.",
	},
];

/** The highlighter runs over each clause as it comes into view. */
function Clause({ notice: [before, marked, after], title, plain }) {
	const row = useRef(null);
	const [seen, setSeen] = useState(false);
	useEffect(() => {
		const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setSeen(true); watch.disconnect(); } }, { threshold: 0.45 });
		watch.observe(row.current);
		return () => watch.disconnect();
	}, []);
	return (
		<li ref={row} data-seen={seen || undefined}>
			<p className="notice-says" aria-hidden="true">{before}<mark>{marked}</mark>{after}</p>
			<div className="notice-means">
				<h3>{title}</h3>
				<p>{plain}</p>
			</div>
		</li>
	);
}

export default function HowItWorks() {
	return (
		<section
			aria-labelledby="how-heading"
			className="border-b-[1.5px] border-emerald-950/15 bg-white py-16 md:py-24"
		>
			<div className="mx-auto max-w-7xl px-5 sm:px-8">
				<div className="mb-12 grid items-center gap-6 lg:grid-cols-[1.2fr_1fr] lg:gap-16">
					<div className="max-w-2xl">
						<span className="text-sm font-bold text-emerald-950/60">
							How Udaan works
						</span>
						<h2
							id="how-heading"
							className="mt-1 font-serif text-3xl leading-tight text-emerald-950 sm:text-4xl md:text-5xl"
						>
							From “ugh, PDFs” to{" "}
							<span className="ud-display font-extrabold underline decoration-yellow-300 decoration-4 underline-offset-4">
								applied.
							</span>
						</h2>
						<p className="mt-3 text-base font-medium leading-relaxed text-emerald-950/70">
							We read the long notices and tell you what matters.
						</p>
					</div>
					<StudentDoodles
						scene="together"
						className="max-w-md"
					/>
				</div>

				<div className="notice">
					<span className="notice-tape" aria-hidden="true" />
					<div className="notice-top" aria-hidden="true"><span>What the notice says</span><span>What it means</span></div>
					<ol>{CLAUSES.map((clause) => <Clause key={clause.title} {...clause} />)}</ol>
				</div>

				<div className="mt-12 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
					<Link
						to="/navigator"
						className={`group inline-flex min-h-[44px] items-center gap-2 rounded-full border-[1.5px] border-emerald-950 bg-emerald-800 px-6 py-2.5 text-sm font-bold text-white shadow-[3px_3px_0px_0px_rgba(2,44,34,1)] transition hover:-translate-y-0.5 hover:bg-emerald-900 active:translate-y-0 ${focusRing}`}
					>
						<span>See what fits me</span>
						<ArrowRight
							size={16}
							className="transition-transform group-hover:translate-x-1"
						/>
					</Link>
					<span className="text-sm font-medium text-emerald-950/60">
						Takes about a minute.
					</span>
				</div>
			</div>
		</section>
	);
}
