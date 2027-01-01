import { useState } from "react";
import {
	ArrowUpRight,
	Bell,
	BellRing,
	Bookmark,
	BookmarkCheck,
	Check,
	Landmark,
	Loader2,
} from "lucide-react";
import { CategoryCardHeader } from "./CategoryMotif";
import { formatGrant } from "../utils/formatGrant";
import { formatChangeNotice } from "../utils/formatEvidence";
import { checkedOn, listingOf, versionsNote } from "../utils/listing";
import { scholarshipPath } from "../seo/scholarship.js";
import { deadlineInfo, whyItFits } from "../utils/scholarshipMeta";
import AddToCalendarButton from "./AddToCalendarButton";
import FitChecklist from "./FitChecklist";
import ScholarshipTranslator from "./ScholarshipTranslator";

export const focusRing =
	"focus:outline-none focus-visible:ring-4 focus-visible:ring-yellow-200 focus-visible:ring-offset-0";

const METER_TONES = {
	urgent: { bar: "#e11d48", text: "text-rose-800" },
	soon: { bar: "#f59e0b", text: "text-amber-900" },
	calm: { bar: "#2d6a4f", text: "text-emerald-900" },
	quiet: { bar: "transparent", text: "text-emerald-950/60" },
	closed: { bar: "#9ca3af", text: "text-emerald-950/60" },
};

export function DeadlineMeter({ deadline, status, className = "" }) {
	const d = deadlineInfo(deadline, status);
	const t = METER_TONES[d.tone];
	return (
		<div className={className}>
			<div
				className={`flex items-baseline justify-between gap-2 text-xs font-bold ${t.text}`}
			>
				<span>{d.text}</span>
				{d.date && (
					<span className="font-semibold text-emerald-950/50">
						Closes {d.date}
					</span>
				)}
			</div>
			{d.tone !== "quiet" && (
				<div className="sk-meter mt-1.5" aria-hidden>
					<span style={{ width: `${d.pct}%`, background: t.bar }} />
				</div>
			)}
		</div>
	);
}

export function GrantAmount({ amount, size = "md", showDetails = false }) {
	const g = formatGrant(amount);
	if (g.isUnpublished)
		return (
			<p className="text-sm font-medium italic leading-snug text-emerald-950/60">
				{g.main}
			</p>
		);
	return (
		<div className="min-w-0">
		<p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1">
			<span
				className={`ud-display min-w-0 break-words font-extrabold leading-tight text-emerald-950 ${g.isNarrative ? "text-lg" : size === "lg" ? "text-3xl sm:text-4xl" : "text-2xl"}`}
			>
				{g.main}
			</span>
			{g.period && (
				<span className="text-xs font-semibold text-emerald-950/55">
					{g.period}
				</span>
			)}
		</p>
		{showDetails && g.details && <p className="mt-2 text-xs leading-relaxed text-emerald-950/65">{g.details}</p>}
		</div>
	);
}

const SPARKS = [
	"#facc15",
	"#2d6a4f",
	"#fb923c",
	"#52b788",
	"#facc15",
	"#022c22",
];

export function SaveButton({
	saved,
	saving,
	onToggle,
	variant = "icon",
	name = "",
	waiting = false,
}) {
	const [burst, setBurst] = useState(0);
	const click = (e) => {
		e.stopPropagation();
		if (saving) return;
		if (!saved) {
			const k = Date.now();
			setBurst(k);
			setTimeout(() => setBurst((b) => (b === k ? 0 : b)), 650);
		}
		onToggle?.();
	};
	const Icon = saving ? Loader2 : waiting && variant === "pill" ? (saved ? BellRing : Bell) : saved ? BookmarkCheck : Bookmark;
	const label = saved
		? `Remove ${name || "scholarship"} from saved`
		: `Save ${name || "this scholarship"}`;
	const pill = variant === "pill";
	return (
		<button
			type="button"
			onClick={click}
			aria-pressed={saved}
			aria-label={pill ? undefined : label}
			title={pill ? undefined : label}
			disabled={saving}
			data-burst={burst ? "1" : undefined}
			className={`sk-save relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border-[1.5px] font-bold transition-colors disabled:cursor-wait ${focusRing} ${
				pill ? "min-h-[44px] px-5 text-sm" : "h-10 w-10 sm:h-9 sm:w-9"
			} ${
				saved
					? "border-emerald-950 bg-yellow-200 text-emerald-950"
					: "border-emerald-950/25 bg-white text-emerald-950/70 hover:border-emerald-950 hover:text-emerald-950"
			}`}
		>
			<Icon
				size={pill ? 16 : 17}
				className={`sk-save-icon ${saving ? "animate-spin" : ""}`}
			/>
			{pill && <span>{waiting ? (saved ? "We’ll tell you when it opens" : "Tell me when it opens") : saved ? "Saved" : "Save"}</span>}
			{burst > 0 &&
				SPARKS.map((c, i) => (
					<span
						key={`${burst}-${i}`}
						aria-hidden
						className="sk-spark"
						style={{ "--c": c, "--a": `${i * 60 + 15}deg` }}
					/>
				))}
		</button>
	);
}

const CARD_VERSIONS = 5;
const versionsDiffer = (family) =>
	new Set(family.versions.map(({ amount, closesAt, status }) => JSON.stringify([amount?.value, amount?.displayString, closesAt, status]))).size > 1;

/** One scheme can be offered separately by department, category or level. Each version opens its own rules. */
export function VersionChips({ family, onSelect, limit = Infinity, onMore }) {
	const shown = family.versions.length > limit + 1 ? family.versions.slice(0, limit) : family.versions, hidden = family.versions.length - shown.length;
	const chip = `min-h-[32px] rounded-full border-[1.5px] px-3 text-left text-[13px] font-semibold leading-snug ${focusRing}`;
	return (
		<div role="group" aria-label={versionsNote(family)}>
			<p className="text-[13px] font-semibold text-emerald-950/70">{versionsNote(family)}. Pick yours:</p>
			<ul className="mt-1.5 flex flex-wrap gap-1.5">
				{shown.map((version) => (
					<li key={version.id}>
						<button
							type="button"
							onClick={() => onSelect(version.id)}
							className={`${chip} cursor-pointer border-emerald-950/25 bg-emerald-50 py-1 text-emerald-950 transition-colors hover:border-emerald-950 hover:bg-yellow-100`}
						>
							{version.label}
						</button>
					</li>
				))}
				{hidden > 0 && (
					<li>
						<button type="button" onClick={onMore} className={`${chip} cursor-pointer border-transparent py-1 text-emerald-800 underline underline-offset-4`}>
							{hidden} more
						</button>
					</li>
				)}
			</ul>
		</div>
	);
}

/** Where the details were read, and when they were last checked there. */
export function SourceLine({ source, alsoListed = [], className = "" }) {
	if (!source) return null;
	const checked = checkedOn(source.checkedAt);
	const link = `font-semibold text-emerald-900 underline decoration-emerald-950/30 underline-offset-[3px] hover:decoration-emerald-950 rounded-sm ${focusRing}`;
	return (
		<p className={`flex items-start gap-1.5 text-[13px] leading-relaxed text-emerald-950/70 ${className}`}>
			<Landmark size={14} aria-hidden="true" className="mt-[3px] shrink-0" />
			<span className="min-w-0">
				From {source.gone ? source.site : <a href={source.url} target="_blank" rel="noopener noreferrer" className={link}>{source.site}<span className="sr-only"> (opens in a new tab)</span></a>}
				{alsoListed.map((other) => (
					<span key={other.url}> and <a href={other.url} target="_blank" rel="noopener noreferrer" className={link}>{other.site}<span className="sr-only"> (opens in a new tab)</span></a></span>
				))}
				{checked && <>, {source.gone ? "read" : "checked"} {checked}</>}{source.gone && ". That page has since been removed."}
			</span>
		</p>
	);
}

export function ScholarshipCard({
	s,
	saved,
	saving,
	onSave,
	onOpen,
	onSelectVersion,
	index = 0,
	className = "",
}) {
	const listing = listingOf(s);
	const { summary, family, action } = listing;
	const fit = s.discovery?.personalized ? s.discovery : null;
	const recorded = fit || family ? [] : whyItFits(s);
	const why = fit || recorded.length ? recorded : family ? (family.shared || []).slice(0, 3) : listing.conditions.filter((item) => !item.indicative).slice(0, 3).map((item) => item.label);
	const change = s.latestChangeSummary
		? formatChangeNotice(s.latestChangeSummary)
		: null;
	const both = summary && why.length > 0;

	const whyList = (
		<div className={both ? "sk-why" : ""}>
			<p className="text-sm font-bold text-emerald-800">
				It could fit you if
			</p>
			<ul className="mt-1.5 space-y-1">
				{why.map((w) => (
					<li
						key={w}
						className="flex items-start gap-2 text-sm font-medium leading-snug"
					>
						<Check
							size={14}
							strokeWidth={3}
							className="mt-0.5 shrink-0 text-emerald-700"
						/>
						<span>{w}</span>
					</li>
				))}
			</ul>
		</div>
	);

	return (
		<article
			className={`sk-card sk-in group relative flex h-full flex-col overflow-hidden rounded-2xl border-[1.5px] border-emerald-950/20 bg-white shadow-[2px_2px_0_0_rgba(2,44,34,0.08)] ${className}`}
			style={{ "--d": `${Math.min(index, 8) * 45}ms` }}
		>
			<CategoryCardHeader
				category={s.category}
				sourceType={s.sourceType}
				hasChanges={s.hasChanges}
				rightSlot={
					onSave && (
						<SaveButton
							saved={saved}
							saving={saving}
							name={listing.cardTitle}
							onToggle={() => onSave(s._id || s.id, s)}
						/>
					)
				}
			/>
			<div className="flex flex-1 flex-col p-5">
				<h3>
					<button
						type="button"
						onClick={onOpen}
						className={`ud-display line-clamp-5 cursor-pointer rounded-sm text-left text-lg font-bold leading-tight text-emerald-950 decoration-yellow-300 decoration-2 underline-offset-4 group-hover:underline sm:text-xl ${focusRing}`}
					>
						{listing.cardTitle}
					</button>
				</h3>
				{listing.officialTitle && !family && (
					<p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-emerald-950/65" title={listing.officialTitle}>
						Official name: <span lang="und">{listing.officialTitle}</span>
					</p>
				)}
				<ScholarshipTranslator title={s.title} scholarshipId={s._id || s.id || s.slug} compact className="mt-1.5" />
				{listing.provider && (
					<p className="mt-1 line-clamp-1 text-sm font-medium text-emerald-950/65">
						{family && new Set(family.versions.map((version) => version.provider)).size > 1 ? s.state && s.state !== "All India" ? `${s.state}, several departments` : "Several departments" : listing.provider}
					</p>
				)}
				{family && onSelectVersion && (
					<div className="mt-3">
						<VersionChips family={family} onSelect={onSelectVersion} limit={CARD_VERSIONS} onMore={onOpen} />
					</div>
				)}

				<DeadlineMeter
					deadline={s.deadline}
					status={s.status}
					className="mt-4"
				/>
				{fit && <FitChecklist fit={fit} version={family?.versions.find((version) => version.current)?.label} onOpen={onOpen} className="mt-4" />}

				{(summary || why.length > 0) && (
					<div className="sk-reveal mt-4">
						{summary && (
							<p
								className={`${both ? "sk-sum" : ""} line-clamp-3 text-[15px] leading-relaxed text-emerald-950/75`}
							>
								{summary}
							</p>
						)}
						{why.length > 0 && whyList}
					</div>
				)}

				{s.withdrawn && (
					<p className="mt-3 border-l-2 border-rose-400 pl-3 text-sm leading-snug text-emerald-950/75">
						We took this one off Udaan because we couldn’t confirm it on an official website. Check with the provider before you apply.
					</p>
				)}
				{change && (
					<p className="mt-3 line-clamp-2 border-l-2 border-yellow-400 pl-3 text-sm leading-snug text-emerald-950/70">
						{change}
					</p>
				)}

				<div className="mt-auto pt-5">
					<div className="border-t-[1.5px] border-dashed border-emerald-950/20 pt-4">
						<div className="flex items-center justify-between gap-3">
							<GrantAmount amount={s.amount} />
							<AddToCalendarButton scholarship={s} variant="mini" />
						</div>
						{family && versionsDiffer(family) && (
							<p className="mt-1 text-[13px] text-emerald-950/70">Amount and date shown for {family.versions.find((version) => version.current)?.label || "one version"}. Others may differ.</p>
						)}
						<SourceLine source={listing.source} alsoListed={listing.alsoListed} className="mt-3" />
						<div className="mt-3 flex items-center justify-between gap-2">
							{/* A real address, so it can be opened in a new tab, shared, and found by search engines. */}
							<a
								href={scholarshipPath(s)}
								aria-label={`See details of ${listing.cardTitle}`}
								onClick={(event) => {
									if (!onOpen || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
									event.preventDefault();
									onOpen();
								}}
								className={`-ml-1 inline-flex min-h-[40px] items-center rounded-full px-1 text-sm font-bold underline decoration-yellow-300 decoration-2 underline-offset-4 hover:decoration-emerald-950 ${focusRing}`}
							>
								See details
							</a>
							{action && (
								<a
									href={action.url}
									title={action.find ? `Look for “${action.find}” there` : undefined}
									target="_blank"
									rel="noopener noreferrer"
									className={`group/apply inline-flex min-h-[40px] items-center gap-1 rounded-full border-[1.5px] border-emerald-950 bg-emerald-800 px-4 text-sm font-bold text-white shadow-[0_2px_0_#022c22] transition hover:bg-emerald-900 active:translate-y-[2px] active:shadow-none ${focusRing}`}
								>
									{action.kind === "apply" && s.status !== "closed" ? "Apply" : action.find && action.kind !== "apply" ? "Find it there" : "Official page"}
									<ArrowUpRight
										size={14}
										className="transition-transform group-hover/apply:-translate-y-0.5 group-hover/apply:translate-x-0.5"
									/>
									<span className="sr-only">(opens {action.site || "official site"} in a new tab)</span>
								</a>
							)}
						</div>
					</div>
				</div>
			</div>
		</article>
	);
}

export function CardSkeleton() {
	return (
		<div className="flex h-80 flex-col overflow-hidden rounded-2xl border-[1.5px] border-emerald-950/15 bg-white">
			<div className="h-12 animate-shimmer" />
			<div className="flex-1 space-y-3 p-5">
				<div className="h-6 w-3/4 rounded-lg bg-emerald-950/10 animate-shimmer" />
				<div className="h-3.5 w-1/2 rounded-md bg-emerald-950/10 animate-shimmer" />
				<div className="h-1.5 w-full rounded-full bg-emerald-950/10 animate-shimmer" />
				<div className="h-3.5 w-full rounded-md bg-emerald-950/10 animate-shimmer" />
				<div className="h-3.5 w-2/3 rounded-md bg-emerald-950/10 animate-shimmer" />
			</div>
		</div>
	);
}
