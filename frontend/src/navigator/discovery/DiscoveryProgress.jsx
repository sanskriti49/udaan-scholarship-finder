import { Check, CircleAlert } from "lucide-react";
import { BoardCurator, ConfusedDetective, PaperReader } from "../../components/AnimatedIllustrations";
import { PaperPlane } from "../FlightPath";
import { STAGES } from "./discoveryResults";

const CAST = { understand: PaperReader, search: ConfusedDetective, read: PaperReader, check: BoardCurator, rank: BoardCurator };

export default function DiscoveryProgress({ progress, onCancel }) {
	const current = STAGES.findIndex(([stage]) => stage === progress.stage), [key, label] = STAGES[current], Actor = CAST[key];
	const found = progress.lanes.reduce((most, lane) => most + (lane.found > 0 ? 1 : 0), 0);
	return (
		<section className="dsc-progress" aria-label="Search progress">
			<p className="nvd-sr" role="status">{label}, step {current + 1} of {STAGES.length}</p>
			<div className="dsc-progress-now">
				<span className="dsc-progress-art" aria-hidden="true"><Actor size={118} /></span>
				<div aria-hidden="true">
					<strong>{label}</strong>
					<p>{key === "read" && progress.total > 0 ? `${progress.done} of ${progress.total} read so far` : "Good things take a moment. We’re reading the rules so you don’t have to."}</p>
				</div>
			</div>
			<ol style={{ "--at": `${((current + 0.5) / STAGES.length) * 100}%` }}>
				{STAGES.map(([stage, text], index) => <li key={stage} className={index < current ? "is-done" : index === current ? "is-current" : ""} aria-current={index === current ? "step" : undefined}><span aria-hidden="true">{index < current && <Check size={13} strokeWidth={3} />}</span><strong>{text}</strong></li>)}
				<li className="dsc-plane" aria-hidden="true"><PaperPlane size={34} /></li>
			</ol>
			{progress.lanes.length > 0 && <ul className="dsc-lanes" aria-label={`${found} searches found schemes`}>{progress.lanes.map((lane) => <li key={lane.id} className={lane.failed ? "is-failed" : ""}>{lane.failed && <CircleAlert size={14} aria-hidden="true" />}{lane.label} <b>{lane.failed ? "did not finish" : lane.found}</b></li>)}</ul>}
			{progress.widening && <p>Few schemes matched, so the search is being widened.</p>}
			<button type="button" className="dsc-text-button" onClick={onCancel}>Stop search</button>
		</section>
	);
}
