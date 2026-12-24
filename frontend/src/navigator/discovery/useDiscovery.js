import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { discoveryService } from "../../services/discoveryService";
import { findDomicile } from "../../utils/indianStates";
import { EMPTY_FORM, fromApplicant, toApplicant } from "./discoveryFields";
import { advanceProgress, NO_FILTERS, NO_PROGRESS } from "./discoveryResults";

const isState = (value) => { const found = findDomicile(value); return Boolean(found) && found.type !== "national"; };
const START = { phase: "idle", search: null, progress: NO_PROGRESS, error: null };

/** One applicant's search: the form, the run in progress, its results and how they are being viewed. */
export default function useDiscovery({ signedIn }) {
	const [form, setForm] = useState(EMPTY_FORM), [goal, setGoal] = useState("");
	const [state, setState] = useState(START);
	const [filters, setFilters] = useState(NO_FILTERS), [view, setView] = useState("matches"), [sort, setSort] = useState("match");
	const request = useRef(null);
	useEffect(() => () => request.current?.abort(), []);

	const begin = useCallback((phase) => {
		request.current?.abort();
		const controller = new AbortController();
		request.current = controller;
		setState((current) => ({ ...current, phase, progress: NO_PROGRESS, error: null }));
		return controller;
	}, []);
	const accept = useCallback((search) => {
		setForm(fromApplicant(search.applicant, isState));
		setGoal(search.goal ?? "");
		setState({ phase: "done", search, progress: NO_PROGRESS, error: null });
	}, []);
	const settle = useCallback(async (controller, work) => {
		try {
			const search = await work();
			if (controller.signal.aborted) return null;
			accept(search);
			return search;
		} catch (error) {
			if (controller.signal.aborted) return null;
			setState((current) => ({ ...current, phase: "error", error: { message: error.message, field: error.field ?? null, code: error.code ?? null } }));
			return null;
		}
	}, [accept]);

	/** Refining a saved search keeps its link and reuses the lookups that have not changed. */
	const run = useCallback((nextForm, nextGoal, { skipClarification = false } = {}) => {
		const id = signedIn ? state.search?.id : null, controller = begin("running");
		const applicant = toApplicant(nextForm), text = nextGoal.trim();
		setForm(nextForm); setGoal(nextGoal);
		const options = { signal: controller.signal, onProgress: (event) => { if (!controller.signal.aborted) setState((current) => ({ ...current, progress: advanceProgress(current.progress, event) })); } };
		const input = { applicant, goal: text, ...(skipClarification ? { skipClarification: true } : {}) };
		return settle(controller, async () => {
			if (!id) return discoveryService.search(input, options);
			try { return await discoveryService.refine(id, input, options); }
			catch (error) { if (error.code !== "SEARCH_NOT_FOUND") throw error; return discoveryService.search(input, options); }
		});
	}, [begin, settle, signedIn, state.search?.id]);
	const open = useCallback((id) => {
		const controller = begin("loading");
		setState((current) => ({ ...current, search: null }));
		return settle(controller, () => discoveryService.get(id, controller.signal));
	}, [begin, settle]);
	const cancel = useCallback(() => { request.current?.abort(); setState((current) => ({ ...current, phase: current.search ? "done" : "idle", progress: NO_PROGRESS })); }, []);
	const startOver = useCallback(() => { request.current?.abort(); setState(START); setForm(EMPTY_FORM); setGoal(""); setFilters(NO_FILTERS); setView("matches"); setSort("match"); }, []);

	return useMemo(() => ({ ...state, form, setForm, goal, setGoal, filters, setFilters, view, setView, sort, setSort, run, open, cancel, startOver, signedIn }),
		[state, form, goal, filters, view, sort, run, open, cancel, startOver, signedIn]);
}
