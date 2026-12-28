import { useEffect, useState } from "react";
import WaitingStudent from "./WaitingStudent";

/** Shown while the server wakes up. The page keeps trying by itself, so there is nothing to press. */
export function StartingUp({ what = "scholarships", patienceMs = 12000 }) {
	const [slow, setSlow] = useState(false);
	useEffect(() => { const timer = setTimeout(() => setSlow(true), patienceMs); return () => clearTimeout(timer); }, [patienceMs]);
	return (
		<div className="udaan-status" role="status">
			<WaitingStudent size={140} />
			<div>
				<h3>{slow ? "Still getting things ready" : `Getting your ${what} ready`}</h3>
				<p>{slow ? "This is taking longer than usual. We’re still trying, and your list will open here by itself." : "This usually takes a few seconds. Your list will open here by itself."}</p>
			</div>
		</div>
	);
}

/** Shown only after the page has stopped trying. */
export function CouldNotLoad({ title, children, onRetry }) {
	return (
		<div className="udaan-status" role="alert">
			<WaitingStudent size={132} mood="worried" />
			<div>
				<h3>{title}</h3>
				<p>{children}</p>
				<button type="button" onClick={onRetry}>Try again</button>
			</div>
		</div>
	);
}
