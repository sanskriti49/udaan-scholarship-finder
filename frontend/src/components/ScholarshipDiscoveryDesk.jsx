import { useState } from "react";
import { ArrowUpRight, FolderOpen } from "lucide-react";
import { CornerPeeker } from "./AnimatedIllustrations";
import { GrantAmount } from "./ScholarshipKit";
import { listingOf } from "../utils/listing";
import { deadlineInfo } from "../utils/scholarshipMeta";

export default function ScholarshipDiscoveryDesk({ items, loading, error, onOpen }) {
	const [selectedId, setSelectedId] = useState(null);
	const previews = items.slice(0, 3);
	const selected = previews.find((s) => (s._id || s.id) === selectedId) || previews[0];
	const deadline = selected && deadlineInfo(selected.deadline, selected.status);

	return (
		<aside className="sd-desk" aria-label="Scholarship preview">
			<div className="sd-desk-label"><FolderOpen size={16} /> A quick look</div>
			<div className="sd-preview-sheet">
				<div className="pointer-events-none absolute -top-8 right-6 z-20" aria-hidden="true">
					<CornerPeeker size={64} />
				</div>
				<div className="flex items-center justify-between gap-3 border-b border-emerald-950/20 pb-4">
					<p className="text-sm font-semibold text-emerald-950/70">From this list</p>
				</div>
				{loading ? (
					<div className="space-y-4 py-8" role="status" aria-label="Loading scholarship preview">
						<div className="h-7 w-4/5 animate-pulse bg-emerald-950/10" />
						<div className="h-4 w-3/5 animate-pulse bg-emerald-950/10" />
						<div className="h-12 w-2/3 animate-pulse bg-emerald-950/10" />
					</div>
				) : selected && !error ? (
					<div className="sd-preview-body" aria-live="polite" aria-atomic="true">
						<p className="text-xs font-semibold text-emerald-950/60">{[selected.category || "Scholarship", selected.level].filter(Boolean).join(" · ")}</p>
						<h2 className="sd-preview-title mt-3 font-georgia text-2xl leading-tight">{listingOf(selected).cardTitle}</h2>
						<p className="sd-preview-organization mt-2 text-sm text-emerald-950/60">{listingOf(selected).provider}</p>
						<div className="sd-preview-award"><GrantAmount amount={selected.amount} showDetails /></div>
						<div className="mt-5 flex flex-wrap items-center justify-between gap-3">
							<span className={`text-sm font-bold ${deadline.tone === "urgent" ? "text-rose-700" : "text-emerald-800"}`}>{deadline.text}</span>
							<button type="button" onClick={() => onOpen(selected)} className="sd-text-link">See details <ArrowUpRight size={15} /></button>
						</div>
					</div>
				) : (
					<div className="py-8">
						<h2 className="font-georgia text-3xl">Nothing to show yet.</h2>
						<p className="mt-4 text-sm leading-relaxed text-emerald-950/65">{error ? "We couldn’t load the list. Try again below." : "Search or choose a filter and the first results will show here."}</p>
					</div>
				)}
				{!loading && !error && previews.length > 1 && (
					<div className="flex gap-2 border-t border-dashed border-emerald-950/25 pt-4" role="group" aria-label="Preview a scholarship">
						{previews.map((s, i) => (
							<button key={s._id || s.id} type="button" onClick={() => setSelectedId(s._id || s.id)} aria-label={`Preview ${listingOf(s).cardTitle}`} aria-pressed={selected === s} className={`sd-file-tab ${selected === s ? "sd-file-tab-active" : ""}`}>0{i + 1}</button>
						))}
						<span className="self-center pl-2 text-xs text-emerald-950/70">See another</span>
					</div>
				)}
			</div>
		</aside>
	);
}
