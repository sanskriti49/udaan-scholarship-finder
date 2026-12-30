import { Check, Copy, MessageCircle } from "lucide-react";
import { useCopy } from "../hooks/useCopy";
import { focusRing } from "./ScholarshipKit";

const button = `inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border-[1.5px] border-emerald-950/25 bg-white px-4 text-sm font-bold transition-colors hover:border-emerald-950 ${focusRing}`;

/** Most students pass scholarships on through WhatsApp, so that comes first. */
export default function ShareScholarship({ title, lastDate, url }) {
	const [copied, copy] = useCopy();
	const message = `${title}${lastDate ? `\nLast date: ${lastDate}` : ""}\nRules and official link: ${url}`;
	return (
		<div className="flex flex-wrap items-center gap-2">
			<a className={button} href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
				<MessageCircle size={16} aria-hidden="true" /> Send on WhatsApp<span className="sr-only"> (opens in a new tab)</span>
			</a>
			<button type="button" className={button} onClick={() => copy("link", url)}>
				{copied === "link" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied === "link" ? "Link copied" : "Copy link"}
			</button>
			<span className="sr-only" role="status">{copied === "link" ? "Link copied" : ""}</span>
		</div>
	);
}
