import { Link } from "react-router-dom";
import { SUPPORT_EMAIL } from "../config/support";

const SECTIONS = [
	["What we keep", [
		"Your name, email address and how you sign in. Passwords are stored scrambled, so nobody can read them.",
		"The details you choose to save: class, course, marks, state, family income, category, gender, disability, minority status and similar answers.",
		"Scholarships you save, your alert settings, and the alerts and emails we send you.",
		"Searches and research questions you run while signed in.",
		"Which browsers and devices you’re signed in on, such as “Chrome on Android”.",
	]],
	["What we use it for", [
		"To show which scholarships fit you, and to remind you before a last date.",
		"To keep your account safe and stop misuse.",
		"We don’t sell your details or show adverts, and we don’t send your details to scholarship providers. You apply on their websites yourself.",
	]],
	["What we don’t keep", [
		"Certificates you check with “Check a paper” are read in your browser. They are never uploaded.",
		"Your papers checklist, and drafts you write in our guides, stay on your device.",
		"Messages you paste into “Is it real?” are checked on our server and not saved.",
		"If you use Udaan without an account, your answers are used to work out your results and are not saved to a profile.",
	]],
	["Who helps us run Udaan", [
		"Vercel, Render and our database and email services host the site, store the data above and deliver emails. They see what they need for that, including your IP address.",
		"Google, if you sign in with it. Cloudflare may check that you’re not a robot.",
		"If you ask a research question, an AI service reads your question and the official pages we found. Please leave names, phone numbers and ID numbers out of it.",
	]],
	["How long we keep it", [
		"Your account, saved details and saved scholarships: until you delete them.",
		"Searches and research: 7 days. Records of emails: 90 days. Alerts: 180 days.",
		"Copies our hosting services make as backups, and their technical logs, can last a little longer.",
	]],
];

export default function Privacy() {
	return (
		<main className="min-h-screen bg-[#f5f9f3] px-5 py-12 text-[#193d34] sm:py-16">
			<article className="mx-auto max-w-3xl leading-relaxed">
				<h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Your privacy</h1>
				<p className="mt-4 text-lg">What Udaan keeps about you, why, and how to remove it.</p>
				<p className="mt-2 text-sm text-[#526858]">Last changed: 1 January 2027</p>
				{SECTIONS.map(([title, items]) => (
					<section key={title} className="mt-10">
						<h2 className="text-2xl font-bold">{title}</h2>
						<ul className="mt-3 list-disc space-y-2 pl-5">{items.map((item) => <li key={item}>{item}</li>)}</ul>
					</section>
				))}
				<section className="mt-10">
					<h2 className="text-2xl font-bold">Your choices</h2>
					<ul className="mt-3 list-disc space-y-2 pl-5">
						<li>See, change or download your details, or delete your account, in <Link className="font-semibold underline" to="/settings?tab=security">Settings</Link>. Deleting removes everything listed under “What we keep” straight away.</li>
						<li>Choose which alerts and emails you get in <Link className="font-semibold underline" to="/settings?tab=notifications">alert settings</Link>.</li>
						<li>If you’re under 18, please ask a parent or guardian before you make an account or save your details.</li>
					</ul>
				</section>
				<section className="mt-10">
					<h2 className="text-2xl font-bold">Questions</h2>
					<p className="mt-3">Write to <a className="break-all font-semibold underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
				</section>
			</article>
		</main>
	);
}
