import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, ChevronDown, CircleAlert, Columns3, Info, Pencil, RotateCcw, Search, SlidersHorizontal, Sparkles, UserRound, X } from "lucide-react";
import AuthPromptModal from "../../components/AuthPromptModal";
import { CablesDoctor, CheeringStudent, ConfusedDetective, CornerPeeker, PaperReader } from "../../components/AnimatedIllustrations";
import { authDestination } from "../../utils/authNavigation";
import HomeStateSelect from "../HomeStateSelect";
import CompareDialog from "./CompareDialog";
import DiscoveryProgress from "./DiscoveryProgress";
import ResultCard from "./ResultCard";
import ResultDetails from "./ResultDetails";
import useSavedScholarships from "./useSavedScholarships";
import { CATEGORIES, CIRCUMSTANCES, describeApplicant, FIELD_LABELS, formErrors, GENDERS, LEVELS, STREAMS, YEARS, YES_NO } from "./discoveryFields";
import { activeFilters, AMOUNTS, COMPARE_LIMIT, DEADLINES, facets, filterResults, NO_FILTERS, sessionText, SORTS, sortResults, splitByCertainty, viewCounts, VIEWS } from "./discoveryResults";

const PAGE = 12;
const CHOICES = { educationLevel: LEVELS, stream: STREAMS, gender: GENDERS, casteCategory: CATEGORIES, studyYear: YEARS, hasDisability: YES_NO, isMinority: YES_NO };

export default function DiscoveryResults({ discovery }) {
	const navigate = useNavigate(), [params, setParams] = useSearchParams(), linked = params.get("search");
	const { phase, search, progress, error, open, run, form, goal, signedIn } = discovery;
	const attempted = useRef(null);

	// Opening a link loads that search once; finishing a search puts its link in the address bar.
	useEffect(() => {
		if (phase === "running" || phase === "loading") return;
		if (linked && linked !== search?.id && attempted.current !== linked && signedIn) {
			// Deferred so an effect that is set up twice still loads the search once.
			const timer = setTimeout(() => { attempted.current = linked; open(linked); }, 0);
			return () => clearTimeout(timer);
		}
		if (search?.id && linked !== search.id && (!linked || attempted.current !== linked)) { attempted.current = search.id; setParams({ search: search.id }, { replace: true }); }
	}, [linked, open, phase, search, setParams, signedIn]);

	const running = phase === "running", results = search?.results;
	const opening = phase === "loading" || (phase === "idle" && !search && linked && signedIn);
	if (opening) return <div className="dsc-page"><h1 className="dsc-title">Opening your search…</h1><Skeletons /></div>;
	if (!search && phase === "idle") return (
		<div className="dsc-empty"><PaperReader size={120} /><h1>{linked && !signedIn ? "Sign in to open this search" : "No search yet"}</h1><p>{linked && !signedIn ? "Saved searches are private to the account that made them." : "Add a few details and Udaan will check every scheme it holds against them."}</p>
			{linked && !signedIn ? <Link className="dsc-go" to={authDestination("/login", `/navigator/results?search=${linked}`)}>Sign in</Link> : <Link className="dsc-go" to="/navigator">Add your details</Link>}</div>);

	return (
		<div className="dsc-page">
			<header className={`dsc-results-head${!running && results && search.counts.eligible + search.counts.needsInfo > 0 ? " has-matches" : ""}`}>
				<div className="dsc-results-title-row">
					{!running && results && search.counts.eligible + search.counts.needsInfo > 0 && <div className="dsc-result-avatar" aria-hidden="true"><CheeringStudent size={96} /></div>}
					<div>
						<h1 className="dsc-title">{running ? "Looking for your matches" : error && !results ? "The search didn’t finish" : results ? headline(search) : "One more detail"}</h1>
						{!running && results && search.session && sessionLine(search) && <p className="dsc-session">{sessionLine(search)}</p>}
						{search?.applicant && <ApplicantLine applicant={search.applicant} goal={search.goal} />}
					</div>
				</div>
				<div className="dsc-head-actions"><Link className="dsc-soft" to="/navigator"><Pencil size={16} aria-hidden="true" /> Edit details</Link>{!running && <button type="button" className="dsc-text-button" onClick={() => { discovery.startOver(); navigate("/navigator"); }}>Start over</button>}</div>
			</header>
			{running && <DiscoveryProgress progress={progress} onCancel={() => { discovery.cancel(); if (!search) navigate("/navigator"); }} />}
			{error && !running && <div className="dsc-notice is-error is-big" role="alert"><CablesDoctor size={84} /><div><strong>{error.message}</strong>{results && <p>Your earlier results are still below.</p>}<div className="dsc-inline-actions">{error.field ? <Link to="/navigator">Correct your details</Link> : linked && !search ? <button type="button" onClick={() => open(linked)}>Try again</button> : <button type="button" onClick={() => run(form, goal)}>Try again</button>}{!search && <Link to="/navigator">Back to your details</Link>}</div></div></div>}
			{running && !results && <Skeletons />}
			{!running && !results && search && (search.status === "needs_details" ? <Clarify search={search} discovery={discovery} /> : <Unfinished search={search} discovery={discovery} />)}
			{results && <ResultList discovery={discovery} busy={running} key={search.id ?? search.generatedAt} />}
		</div>
	);
}

const headline = ({ counts: { eligible, needsInfo, notCurrent = 0 }, session }) => {
	const total = eligible + needsInfo;
	if (total) return `${total} scheme${total === 1 ? "" : "s"} worth checking`;
	return notCurrent && session ? `Nothing confirmed for ${sessionText(session.current)} right now` : "No matching schemes yet";
};
const sessionLine = ({ counts, session }) => {
	const current = sessionText(session.current), total = counts.eligible + counts.needsInfo;
	if (!total) return counts.notCurrent ? `Schemes that fit you are closed, or have no ${current} notice yet. They are listed separately.` : null;
	return `For the ${current} session. ${session.confirmedOpen === 0 ? "None has a confirmed open window today, so check dates first." : session.confirmedOpen === total ? "All have an open application window." : `${session.confirmedOpen} ${session.confirmedOpen === 1 ? "has" : "have"} an open application window.`}`;
};
const ApplicantLine = ({ applicant, goal }) => {
	const details = describeApplicant(applicant);
	return <p className="dsc-applicant">{details.length ? details.map((item) => <span key={item.field} title={item.label}>{item.value}</span>) : <span>No personal details given</span>}{goal && <span className="is-goal">“{goal}”</span>}</p>;
};
const Skeletons = () => <div className="dsc-skeletons" aria-hidden="true">{[0, 1, 2, 3].map((item) => <div key={item}><i /><i /><b /><i /></div>)}</div>;

function Unfinished({ search, discovery }) {
	const running = search.status === "running", outdated = search.status === "outdated";
	const [title, text, action] = running ? ["This search is still running", "It may be open in another tab.", "Check again"]
		: outdated ? ["Some dates have passed since this search", "Run it again to see what is available today. Your details are kept.", "Search again"]
		: ["This search was interrupted", "What it had already found is kept.", "Finish the search"];
	return <div className="dsc-empty"><CablesDoctor size={110} /><h2>{title}</h2><p>{text}</p><button type="button" className="dsc-go" onClick={() => (running ? discovery.open(search.id) : discovery.run(discovery.form, discovery.goal))}><RotateCcw size={16} aria-hidden="true" /> {action}</button></div>;
}

function Clarify({ search, discovery }) {
	const [form, setForm] = useState(discovery.form), ready = form.educationLevel || form.state;
	const ambiguous = search.clarification?.ambiguous ?? [];
	return (
		<form className="dsc-clarify" onSubmit={(event) => { event.preventDefault(); if (ready) discovery.run(form, discovery.goal); }}>
			<div className="dsc-clarify-say"><span aria-hidden="true"><CornerPeeker size={56} /></span><p>{search.clarification?.message}</p></div>
			{ambiguous.map((item) => <p key={item.field} className="dsc-fine">Your note could mean more than one {item.label.toLowerCase()}{item.options?.length ? `: ${item.options.join(" or ")}` : ""}.</p>)}
			<div className="dsc-grid">
				<div className="dsc-field"><label htmlFor="dsc-ask-level">Education level</label><select id="dsc-ask-level" value={form.educationLevel} onChange={(event) => setForm({ ...form, educationLevel: event.target.value })}><option value="">Choose a level</option>{LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
				<div className="dsc-field"><label htmlFor="dsc-ask-state">Home state</label><HomeStateSelect id="dsc-ask-state" placeholder="Choose a state" value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value })} /></div>
			</div>
			<div className="dsc-inline-actions"><button type="submit" className="dsc-go" disabled={!ready}>Continue <ArrowRight size={17} aria-hidden="true" /></button><button type="button" className="dsc-text-button" onClick={() => discovery.run(form, discovery.goal, { skipClarification: true })}>Search without these</button></div>
		</form>
	);
}

const nudge = ([first], others) => (first ? `Your ${FIELD_LABELS[first.field].toLowerCase()} would help with ${first.count} scheme${first.count === 1 ? "" : "s"}` : `${others} situation${others === 1 ? "" : "s"} could open more schemes`);

/** What was understood from free text, and what one more answer would settle. */
function Improve({ search, discovery, busy }) {
	const { interpretation, improve } = search, [form, setForm] = useState(discovery.form), [problem, setProblem] = useState(null), [open, setOpen] = useState(false);
	const fields = improve.fields.filter((item) => FIELD_LABELS[item.field] && item.field !== "communities").slice(0, 3), circumstances = improve.circumstances.slice(0, 6), communities = improve.communities.slice(0, 6);
	const changed = JSON.stringify(form) !== JSON.stringify(discovery.form);
	const toggle = (field, key) => setForm({ ...form, [field]: form[field].includes(key) ? form[field].filter((item) => item !== key) : [...form[field], key] });
	const asks = fields.length + circumstances.length + communities.length > 0;
	const list = (items) => items.map((item) => `${item.label.toLowerCase()} ${item.display}`).join(", ");
	const { fromProfile = [], assumed = [], profileUnavailable } = interpretation;
	if (!asks && !interpretation.readFromText.length && !interpretation.conflicts.length && !fromProfile.length && !assumed.length && !profileUnavailable) return null;
	return (
		<section className="dsc-improve" aria-label="Improve these results">
			{interpretation.readFromText.length > 0 && <p><Info size={16} aria-hidden="true" /> Read from your note: {list(interpretation.readFromText)}. <Link to="/navigator">Correct this</Link></p>}
			{fromProfile.length > 0 && <p><UserRound size={16} aria-hidden="true" /> Added from your saved profile: {list(fromProfile)}. <Link to="/navigator">Change</Link></p>}
			{assumed.map((item) => <p key={`assumed-${item.field}`}><CircleAlert size={16} aria-hidden="true" /> {item.reason} <Link to="/navigator">Change</Link></p>)}
			{profileUnavailable && <p><CircleAlert size={16} aria-hidden="true" /> Your saved profile could not be opened this time, so only what you entered here was used.</p>}
			{interpretation.conflicts.map((item) => <p key={item.field}><CircleAlert size={16} aria-hidden="true" /> {item.source === "text" ? `Your note says ${item.label.toLowerCase()} ${item.used}, but your saved profile says ${item.mentioned}. Your note was used.` : `Your note mentions ${item.label.toLowerCase()} ${item.mentioned}, but the form says ${item.used}. The form was used.`}</p>)}
			{asks && <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}><summary><Sparkles size={18} aria-hidden="true" /><strong>Get clearer results</strong> <span>{nudge(fields, circumstances.length + communities.length)}</span><ChevronDown className="dsc-turn" size={18} aria-hidden="true" /></summary><form onSubmit={(event) => { event.preventDefault(); const errors = formErrors(form), first = Object.values(errors)[0]; setProblem(first ?? null); if (!first) discovery.run(form, discovery.goal); }}>
				{fields.length > 0 && <div className="dsc-improve-fields">{fields.map(({ field, count }) => <div className="dsc-field" key={field}><label htmlFor={`dsc-more-${field}`}>{FIELD_LABELS[field]} <span>{count} scheme{count === 1 ? "" : "s"}</span></label>
					{field === "state" ? <HomeStateSelect id={`dsc-more-${field}`} value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value })} /> : CHOICES[field] ? <select id={`dsc-more-${field}`} value={form[field]} onChange={(event) => setForm({ ...form, [field]: event.target.value })}><option value="">Not provided</option>{CHOICES[field].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
						: <input id={`dsc-more-${field}`} inputMode="decimal" autoComplete="off" value={form[field]} onChange={(event) => setForm({ ...form, [field]: event.target.value })} />}</div>)}</div>}
				{(circumstances.length > 0 || communities.length > 0) && <fieldset className="dsc-choices"><legend>Do any of these apply to you?</legend>
					{circumstances.map((item) => <label key={item.key}><input type="checkbox" checked={form.circumstances.includes(item.key)} onChange={() => toggle("circumstances", item.key)} /><span>{CIRCUMSTANCES.find(([key]) => key === item.key)?.[1] ?? item.label}</span></label>)}
					{communities.map((item) => <label key={item.key}><input type="checkbox" checked={form.communities.includes(item.key)} onChange={() => toggle("communities", item.key)} /><span>{item.label}</span></label>)}</fieldset>}
				{problem && <p className="dsc-field-error" role="alert">{problem}</p>}
				<button type="submit" className="dsc-soft" disabled={!changed || busy}>Update results</button>
			</form></details>}
		</section>
	);
}

function ResultList({ discovery, busy }) {
	const { search, filters, setFilters, view, setView, sort, setSort, signedIn } = discovery, { results } = search;
	const [limit, setLimit] = useState(PAGE), [openId, setOpenId] = useState(null), [compare, setCompare] = useState([]), [comparing, setComparing] = useState(false), [filtersOpen, setFiltersOpen] = useState(false);
	const bookmarks = useSavedScholarships(signedIn);
	const counts = useMemo(() => viewCounts(results, filters), [results, filters]);
	const { shown, unstated } = useMemo(() => filterResults(results, filters, view), [results, filters, view]);
	const sorted = useMemo(() => sortResults(shown, sort), [shown, sort]);
	// Other sort orders were asked for by the student, so they are never regrouped.
	const { fits, depends } = useMemo(() => (sort === "match" && ["matches", "needs_info"].includes(view) ? splitByCertainty(sorted) : { fits: sorted, depends: [] }), [sorted, sort, view]);
	const choices = useMemo(() => facets(results), [results]);
	const byId = useMemo(() => new Map(results.map((item) => [item.id, item])), [results]);
	const active = activeFilters(filters), home = search.applicant?.state, opened = openId ? byId.get(openId) : null, compared = compare.map((id) => byId.get(id)).filter(Boolean);
	const set = (change) => { setFilters((current) => ({ ...current, ...change })); setLimit(PAGE); };
	const toggleCompare = (id) => setCompare((current) => (current.includes(id) ? current.filter((item) => item !== id) : current.length < COMPARE_LIMIT ? [...current, id] : current));
	const option = (map, value, label) => (map.get(value) ? <option key={value} value={value}>{label} ({map.get(value)})</option> : null);
	const states = [...choices.state.keys()].filter((value) => value !== "national").sort((a, b) => (b === home) - (a === home) || a.localeCompare(b));
	const failed = search.coverage.searches.filter((lane) => lane.status === "failed");
	const renderCard = (item) => <li key={item.id}><ResultCard item={item} saved={bookmarks.saved.has(item.id)} saving={bookmarks.busy === item.id} onSave={() => bookmarks.toggle(item)} compared={compare.includes(item.id)} compareFull={compare.length >= COMPARE_LIMIT} onCompare={() => toggleCompare(item.id)} onOpen={() => setOpenId(item.id)} /></li>;
	const chip = { level: () => LEVELS.find(([key]) => key === filters.level)?.[1], state: () => (filters.state === "national" ? "All India or not stated" : filters.state), type: () => filters.type, amount: () => AMOUNTS.find(([key]) => key === filters.amount)?.[1], deadline: () => DEADLINES.find(([key]) => key === filters.deadline)?.[1], hideClosed: () => "Closed hidden" };

	return (
		<div className={busy ? "dsc-results is-busy" : "dsc-results"} aria-busy={busy}>
			{search.warnings.length > 0 && <div className="dsc-notice is-warning" role="status"><CircleAlert size={18} aria-hidden="true" /><div><strong>Some results may be missing</strong>{search.warnings.map((item) => <p key={item.code}>{item.message}</p>)}{failed.length > 0 && <button type="button" disabled={busy} onClick={() => discovery.run(discovery.form, discovery.goal)}>Retry the searches that failed</button>}</div></div>}
			<Improve search={search} discovery={discovery} busy={busy} />
			<div className="dsc-views" role="group" aria-label="Show results by eligibility">{VIEWS.map(([key, label]) => <button type="button" key={key} className={`is-${key}`} aria-pressed={view === key} onClick={() => { setView(key); setLimit(PAGE); }}><i aria-hidden="true" />{label} <b>{counts[key]}</b></button>)}</div>
			<div className="dsc-toolbar">
				<label className="dsc-search"><Search size={17} aria-hidden="true" /><span className="nvd-sr">Search these results</span><input type="search" value={filters.query} onChange={(event) => set({ query: event.target.value })} placeholder="Search these results" /></label>
				<button type="button" className="dsc-filter-toggle" aria-expanded={filtersOpen} aria-controls="dsc-filters" onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={16} aria-hidden="true" /> Filters{active.length > 0 && <b>{active.length}</b>}</button>
				<label className="dsc-sort">Sort by <select value={sort} onChange={(event) => setSort(event.target.value)}>{SORTS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
			</div>
			<div className={filtersOpen ? "dsc-filters is-open" : "dsc-filters"} id="dsc-filters">
				<label>Education level<select value={filters.level} onChange={(event) => set({ level: event.target.value })}><option value="">Any</option>{LEVELS.map(([value, label]) => option(choices.level, value, label))}</select></label>
				<label>State<select value={filters.state} onChange={(event) => set({ state: event.target.value })}><option value="">Any</option>{states.map((value) => option(choices.state, value, value))}{option(choices.state, "national", "All India or not stated")}</select></label>
				<label>Provider<select value={filters.type} onChange={(event) => set({ type: event.target.value })}><option value="">Any</option>{[...choices.type.keys()].sort().map((value) => option(choices.type, value, value))}</select></label>
				<label>Amount a year<select value={filters.amount} onChange={(event) => set({ amount: event.target.value })}><option value="">Any</option>{AMOUNTS.map(([value, label]) => option(choices.amount, value, label))}</select></label>
				<label>Deadline<select value={filters.deadline} onChange={(event) => set({ deadline: event.target.value })}><option value="">Any</option>{DEADLINES.map(([value, label]) => option(choices.deadline, value, label))}</select></label>
				<label className="dsc-check"><input type="checkbox" checked={filters.hideClosed} onChange={(event) => set({ hideClosed: event.target.checked })} /><span>Hide closed</span></label>
			</div>
			{(active.length > 0 || filters.query) && <div className="dsc-active">{active.map((key) => <button type="button" key={key} onClick={() => set({ [key]: NO_FILTERS[key] })} aria-label={`Remove filter: ${chip[key]()}`}>{chip[key]()} <X size={13} aria-hidden="true" /></button>)}
				{unstated > 0 && <label className="dsc-check"><input type="checkbox" checked={filters.onlyStated} onChange={(event) => set({ onlyStated: event.target.checked })} /><span>Leave out {unstated} that don’t state this</span></label>}<button type="button" className="dsc-text-button" onClick={() => set(NO_FILTERS)}>Clear all</button></div>}
			<p className="dsc-count" role="status">{busy ? "Updating results" : `${sorted.length} result${sorted.length === 1 ? "" : "s"}`}</p>
			{sorted.length > 0 ? <>
				{fits.length > 0 && <ul className="dsc-cards">{fits.slice(0, limit).map(renderCard)}</ul>}
				{fits.length > limit && <button type="button" className="dsc-soft dsc-show-more" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, fits.length - limit)} more</button>}
				{depends.length > 0 && <details className="dsc-depends" open={fits.length === 0 || undefined}><summary><i aria-hidden="true">?</i><span><strong>Only if one of these applies to you</strong> <small>{depends.length} more, each kept for a particular group</small></span><ChevronDown className="dsc-turn" size={20} aria-hidden="true" /></summary><ul className="dsc-cards">{depends.map(renderCard)}</ul></details>}
			</>
				: <Empty search={search} filtered={active.length > 0 || Boolean(filters.query)} view={view} counts={counts} onClear={() => set(NO_FILTERS)} onView={setView} />}
			<Coverage search={search} signedIn={signedIn} />
			{compared.length > 0 && <div className="dsc-tray" role="region" aria-label="Scholarships to compare"><Columns3 size={18} aria-hidden="true" /><p><strong>{compared.length} of {COMPARE_LIMIT} chosen</strong>{compared.length < 2 && <span>Choose one more to compare</span>}</p><button type="button" className="dsc-go" disabled={compared.length < 2} onClick={() => setComparing(true)}>Compare</button><button type="button" className="dsc-icon" onClick={() => setCompare([])} aria-label="Clear comparison"><X size={18} aria-hidden="true" /></button></div>}
			{comparing && compared.length > 0 && <CompareDialog items={compared} onClose={() => setComparing(false)} onOpen={(item) => { setComparing(false); setOpenId(item.id); }} onRemove={(id) => { if (compared.length <= 2) setComparing(false); toggleCompare(id); }} />}
			{opened && <ResultDetails item={opened} saved={bookmarks.saved.has(opened.id)} saving={bookmarks.busy === opened.id} onSave={() => bookmarks.toggle(opened)} onClose={() => setOpenId(null)} />}
			<AuthPromptModal appearance="paper" isOpen={Boolean(bookmarks.prompt)} onClose={bookmarks.closePrompt} scholarshipTitle={bookmarks.prompt?.title} scholarshipId={bookmarks.prompt?.id} />
		</div>
	);
}

function Empty({ search, filtered, view, counts, onClear, onView }) {
	if (filtered) return <div className="dsc-empty"><ConfusedDetective size={110} /><h2>No results match these filters</h2><p>Your search found {search.results.length} schemes before filtering.</p><button type="button" className="dsc-soft" onClick={onClear}>Clear filters</button></div>;
	if (view === "eligible" && counts.needs_info > 0) return <div className="dsc-empty"><PaperReader size={110} mood="unsure" /><h2>Nothing is fully confirmed yet</h2><p>Udaan only says “eligible” when it has read the conditions and you meet all of them. {counts.needs_info} schemes still have something to check.</p><button type="button" className="dsc-soft" onClick={() => onView("needs_info")}>See potentially eligible</button></div>;
	if (view === "past") return <div className="dsc-empty"><CornerPeeker size={110} /><h2>Nothing here</h2><p>No scheme that fits you was closed or missing a current notice.</p></div>;
	if (counts.past > 0) return <div className="dsc-empty"><PaperReader size={110} mood="unsure" /><h2>Nothing is confirmed for {sessionText(search.session?.current) ?? "this session"} yet</h2><p>{counts.past} {counts.past === 1 ? "scheme fits" : "schemes fit"} your details but {counts.past === 1 ? "is" : "are"} closed or {counts.past === 1 ? "has" : "have"} no current notice. Udaan doesn’t show {counts.past === 1 ? "it" : "them"} as available.</p><div className="dsc-inline-actions"><button type="button" className="dsc-soft" onClick={() => onView("past")}>See {counts.past === 1 ? "it" : "them"}</button></div></div>;
	if (view === "ineligible") return <div className="dsc-empty"><CornerPeeker size={110} /><h2>Nothing was ruled out</h2><p>None of the schemes checked conflict with your details.</p></div>;
	return <div className="dsc-empty"><ConfusedDetective size={120} /><h2>No matching schemes in the catalogue</h2><p>{search.counts.ineligible > 0 ? `${search.counts.ineligible} schemes were checked and ruled out. You can see why each one didn’t fit.` : "Udaan doesn’t hold a scheme for these details yet. This doesn’t mean none exists."}</p><div className="dsc-inline-actions">{search.counts.ineligible > 0 && <button type="button" className="dsc-soft" onClick={() => onView("ineligible")}>See why</button>}<Link className="dsc-soft" to="/scholarships">Browse the full catalogue</Link></div></div>;
}

function Coverage({ search, signedIn }) {
	const { coverage, hidden } = search;
	return (
		<details className="dsc-coverage"><summary>What was searched <ChevronDown className="dsc-turn" size={16} aria-hidden="true" /></summary>
			<p>{coverage.evaluated} of the {coverage.catalogueSize ?? "available"} schemes in Udaan’s catalogue were checked against your details.{coverage.otherStates > 0 && ` ${coverage.otherStates} belong to other states and were left out.`}{hidden.relevant > 0 && ` ${hidden.relevant} lower-ranked results are not shown.`}{hidden.ineligible > 0 && ` ${hidden.ineligible} more that don’t fit are not listed.`}</p>
			<ul>{coverage.searches.map((lane) => <li key={lane.id}>{lane.label}: {lane.status === "failed" ? "did not finish" : `${lane.count}${lane.truncated ? " or more" : ""} found`}</li>)}</ul>
			<p>The catalogue does not cover every scholarship in India. Confirm conditions and dates on the official site before you apply.{!signedIn && " Sign in before searching to keep your results for 7 days."}</p>
		</details>
	);
}
