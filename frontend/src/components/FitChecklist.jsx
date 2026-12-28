import { Link } from "react-router-dom";
import { Check, CircleHelp, X } from "lucide-react";
import { fitHeading, missingDetails } from "../utils/fitSummary";

const MARKS = {
	met: { Icon: Check, tone: "text-emerald-700", said: "Matches you: " },
	unmet: { Icon: X, tone: "text-rose-700", said: "Doesn’t match you: " },
	unlikely: { Icon: X, tone: "text-amber-700", said: "Probably doesn’t match you: " },
	ask: { Icon: CircleHelp, tone: "text-amber-700", said: "Not known yet: " },
	unsure: { Icon: CircleHelp, tone: "text-emerald-950/50", said: "Not known yet: " },
};
const SHOWN = 4;
const noteFor = (status, name) => ({
	unmet: name && `Your ${name} is different`,
	unlikely: name && `Your ${name} looks different`,
	ask: "Not in your details yet",
	unsure: "Check if this is true for you",
})[status] || null;

/** The scheme's own conditions, each compared with the student's saved details. Says nothing when there is nothing specific to say. */
export default function FitChecklist({ fit, version, onOpen, className = "" }) {
	const checks = fit.checks ?? [];
	if (!checks.length) return null;
	const missing = missingDetails(checks), hidden = checks.length - SHOWN;
	return (
		<div className={className}>
			<p className="text-sm font-bold text-emerald-900">{fitHeading(fit)}</p>
			{version && <p className="text-[13px] text-emerald-950/70">Checked for {version}.</p>}
			<ul className="mt-2 space-y-1.5">
				{checks.slice(0, SHOWN).map(({ label, name, status }) => {
					const { Icon, tone, said } = MARKS[status] ?? MARKS.unsure;
					return (
						<li key={label} className="flex items-start gap-2 text-sm font-medium leading-snug">
							<Icon size={15} strokeWidth={2.75} aria-hidden="true" className={`mt-0.5 shrink-0 ${tone}`} />
							<span className="min-w-0 break-words">
								<span className="sr-only">{said}</span>{label}
								{noteFor(status, name) && <span className="block text-[13px] font-normal text-emerald-950/70">{noteFor(status, name)}</span>}
							</span>
						</li>
					);
				})}
			</ul>
			{(hidden > 0 || missing) && (
				<p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-semibold">
					{missing && <Link to="/settings" className="rounded-sm text-emerald-900 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900">Add your {missing}</Link>}
					{hidden > 0 && <button type="button" onClick={onOpen} className="cursor-pointer rounded-sm text-emerald-900 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900">{hidden} more {hidden === 1 ? "condition" : "conditions"}</button>}
				</p>
			)}
		</div>
	);
}
