export async function advanceRunSlices({
	initial,
	clarification,
	advance,
	onSlice,
	isStale = () => false,
	maxSlices = 6,
}) {
	let current = initial;
	let payload = clarification;
	for (let slice = 0; slice < maxSlices; slice++) {
		const next = await advance(current, payload);
		if (isStale()) return { aborted: true, run: current };
		onSlice?.(next);
		if (next.status !== "ready" || next.revision <= current.revision) {
			return { aborted: false, run: next };
		}
		current = next;
		payload = undefined;
	}
	return { aborted: false, run: current };
}
