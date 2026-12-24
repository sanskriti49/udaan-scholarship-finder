import { Check, CircleAlert } from "lucide-react";
import { STAGES } from "./discoveryResults";

export default function DiscoveryProgress({ progress, onCancel }) {
	const current = STAGES.findIndex(([stage]) => stage === progress.stage);
	const found = progress.lanes.reduce((most, lane) => most + (lane.found > 0 ? 1 : 0), 0);
	return (
		<section className="dsc-progress" aria-label="Search progress">
			<p className="nvd-sr" role="status">{STAGES[current][1]}, step {current + 1} of {STAGES.length}</p>
			<ol>{STAGES.map(([stage, label], index) => <li key={stage} className={index < current ? "is-done" : index === current ? "is-current" : ""} aria-current={index === current ? "step" : undefined}><span aria-hidden="true">{index < current ? <Check size={14} /> : index === current ? <i className="ud-spin" /> : index + 1}</span><strong>{label}</strong>{stage === "read" && index === current && progress.total > 0 && <small>{progress.done} of {progress.total}</small>}</li>)}</ol>
			{progress.lanes.length > 0 && <ul className="dsc-lanes" aria-label={`${found} searches found schemes`}>{progress.lanes.map((lane) => <li key={lane.id} className={lane.failed ? "is-failed" : ""}>{lane.failed && <CircleAlert size={14} aria-hidden="true" />}{lane.label} <b>{lane.failed ? "did not finish" : lane.found}</b></li>)}</ul>}
			{progress.widening && <p>Few schemes matched, so the search is being widened.</p>}
			<button type="button" className="dsc-text-button" onClick={onCancel}>Stop search</button>
		</section>
	);
}
