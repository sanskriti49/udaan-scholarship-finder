import { useEffect, useMemo, useRef, useState } from "react";
import {
	CheckCircle2,
	AlertTriangle,
	Plus,
	Trash2,
	FlaskConical,
	Wrench,
} from "lucide-react";
import {
	verifyIssueEvidence,
	previewAdminRuleTree,
} from "../services/adminReviewService.js";
import { buildCorrectionPayload } from "../utils/adminReviewPresentation.js";

const toDateInput = (value) => {
	if (!value) return "";
	const d = new Date(value);
	return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
};

export default function AdminCorrectionForm({
	issueId,
	sourceRecord,
	snapshots = [],
	initialQuoteDraft = null,
	onChangeCorrections,
}) {
	const initial = sourceRecord || {};
	const hasTree = initial.ruleTree != null;
	const [form, setForm] = useState(() => ({
		title: initial.title || "",
		organization: initial.organization || "",
		level: initial.level || "",
		state: initial.state || "All India",
		applicationLink: initial.applicationLink || "",
		guidelinesUrl: initial.officialLinks?.guidelinesUrl || "",
		amountValue:
			initial.amount?.value != null ? String(initial.amount.value) : "",
		amountPeriod: initial.amount?.period || "yearly",
		incomeMax:
			initial.eligibility?.familyIncome?.max != null
				? String(initial.eligibility.familyIncome.max)
				: "",
		incomeOperator: initial.eligibility?.familyIncome?.operator || "LTE",
		minCGPA:
			initial.eligibility?.minCGPA != null
				? String(initial.eligibility.minCGPA)
				: "",
		gender: initial.eligibility?.gender || "",
		casteCategories: Array.isArray(initial.eligibility?.casteCategories)
			? initial.eligibility.casteCategories.join(", ")
			: "",
		disabilityRequired: Boolean(initial.eligibility?.disabilityRequired),
		useRuleTreeEditor: hasTree,
		ruleTreeJson: hasTree ? JSON.stringify(initial.ruleTree, null, 2) : "",
		academicYear: initial.currentCycle?.academicYear || "",
		applicationType: initial.currentCycle?.applicationType || "general",
		opensAt: toDateInput(initial.currentCycle?.opensAt),
		closesAt: toDateInput(initial.currentCycle?.closesAt),
		evidenceBindings: [
			{
				field: "familyIncome",
				ruleId: hasTree ? "policy_tree" : "",
				snapshotId: initialQuoteDraft?.snapshotId || snapshots[0]?.id || "",
				quote: initialQuoteDraft?.quote || "",
				verifyStatus: null,
			},
		],
	}));
	const [treePreview, setTreePreview] = useState(null);
	const [touched, setTouched] = useState(Boolean(initialQuoteDraft));

	const { payload: derivedPayload, error: jsonError } = useMemo(() => {
		if (!touched) return { payload: null, error: null };
		try {
			return { payload: buildCorrectionPayload(form, hasTree), error: null };
		} catch (err) {
			return { payload: null, error: err.message };
		}
	}, [form, hasTree, touched]);

	const callbackRef = useRef(onChangeCorrections);
	useEffect(() => {
		callbackRef.current = onChangeCorrections;
	});

	useEffect(() => {
		if (!touched) return;
		callbackRef.current?.(derivedPayload, jsonError);
	}, [touched, derivedPayload, jsonError]);

	function updateForm(updater) {
		setTouched(true);
		setForm((prev) =>
			typeof updater === "function" ? updater(prev) : { ...prev, ...updater },
		);
	}

	function updateBinding(idx, patch) {
		updateForm((prev) => ({
			...prev,
			evidenceBindings: prev.evidenceBindings.map((item, i) =>
				i === idx ? { ...item, ...patch } : item,
			),
		}));
	}

	async function verifyBinding(index) {
		const row = form.evidenceBindings[index];
		if (!row.snapshotId || !row.quote.trim()) return;
		updateBinding(index, { verifyStatus: { loading: true } });
		try {
			const res = await verifyIssueEvidence(issueId, {
				snapshotId: row.snapshotId,
				quote: row.quote.trim(),
				field: row.field.trim() || "eligibility",
			});
			const ok = Boolean(res?.data?.valid);
			updateBinding(index, {
				verifyStatus: {
					valid: ok,
					reason: ok ? "Found in source" : "Quote not found word for word",
				},
			});
		} catch (err) {
			updateBinding(index, {
				verifyStatus: {
					valid: false,
					reason: err.response?.data?.message || "Verification failed",
				},
			});
		}
	}

	async function handleTestRuleTree() {
		setTreePreview({ loading: true });
		try {
			const parsed = JSON.parse(form.ruleTreeJson);
			const res = await previewAdminRuleTree({
				ruleTree: parsed,
				profile: {
					familyIncome: form.incomeMax ? Number(form.incomeMax) : 200000,
					educationLevel: form.level || "UG",
					cgpa: form.minCGPA ? Number(form.minCGPA) : 8.0,
					state: form.state || "All India",
				},
			});
			setTreePreview({ result: res.data });
		} catch (err) {
			setTreePreview({ error: err.response?.data?.message || err.message });
		}
	}

	return (
		<div className="rv-form">
			<h3 className="rv-sec-t">
				<Wrench size={15} /> Edit before publishing
			</h3>
			<p className="rv-muted" style={{ marginBottom: 14 }}>
				Every eligibility change needs a quote that appears word for word in a
				saved source page.
			</p>

			<div className="rv-form-grid">
				<div className="rv-fld">
					<label htmlFor="rv-title">Title</label>
					<input
						id="rv-title"
						className="rv-in"
						value={form.title}
						onChange={(e) => updateForm({ title: e.target.value })}
					/>
				</div>
				<div className="rv-fld">
					<label htmlFor="rv-org">Organization</label>
					<input
						id="rv-org"
						className="rv-in"
						value={form.organization}
						onChange={(e) => updateForm({ organization: e.target.value })}
					/>
				</div>
				<div className="rv-fld">
					<label htmlFor="rv-level">Course level</label>
					<select
						id="rv-level"
						className="rv-in"
						value={form.level}
						onChange={(e) => updateForm({ level: e.target.value })}
					>
						<option value="">Unchanged</option>
						{["Class 10", "Class 12", "Diploma", "UG", "PG", "PhD"].map(
							(lvl) => (
								<option key={lvl} value={lvl}>
									{lvl}
								</option>
							),
						)}
					</select>
				</div>
				<div className="rv-fld">
					<label htmlFor="rv-state">State or scope</label>
					<input
						id="rv-state"
						className="rv-in"
						value={form.state}
						onChange={(e) => updateForm({ state: e.target.value })}
					/>
				</div>
				<div className="rv-fld">
					<label htmlFor="rv-amount">Award amount (₹)</label>
					<input
						id="rv-amount"
						type="number"
						min="0"
						className="rv-in"
						value={form.amountValue}
						onChange={(e) => updateForm({ amountValue: e.target.value })}
					/>
				</div>
				<div className="rv-fld">
					<label htmlFor="rv-period">Paid</label>
					<select
						id="rv-period"
						className="rv-in"
						value={form.amountPeriod}
						onChange={(e) => updateForm({ amountPeriod: e.target.value })}
					>
						{["yearly", "monthly", "one-time", "total"].map((p) => (
							<option key={p} value={p}>
								{p}
							</option>
						))}
					</select>
				</div>
				<div className="rv-fld">
					<label htmlFor="rv-ay">Academic year</label>
					<input
						id="rv-ay"
						className="rv-in"
						placeholder="2026-27"
						value={form.academicYear}
						onChange={(e) => updateForm({ academicYear: e.target.value })}
					/>
				</div>
				<div className="rv-fld rv-fld--pair">
					<div className="rv-fld">
						<label htmlFor="rv-opens">Opens</label>
						<input
							id="rv-opens"
							type="date"
							className="rv-in"
							value={form.opensAt}
							onChange={(e) => updateForm({ opensAt: e.target.value })}
						/>
					</div>
					<div className="rv-fld">
						<label htmlFor="rv-closes">Closes</label>
						<input
							id="rv-closes"
							type="date"
							className="rv-in"
							value={form.closesAt}
							onChange={(e) => updateForm({ closesAt: e.target.value })}
						/>
					</div>
				</div>
			</div>

			<div className="rv-form-sec">
				<div className="rv-form-sec-h">
					<span>Eligibility</span>
					<label className="rv-check">
						<input
							type="checkbox"
							checked={form.useRuleTreeEditor}
							onChange={(e) =>
								updateForm({ useRuleTreeEditor: e.target.checked })
							}
						/>
						Edit rule tree JSON{hasTree ? " (this scheme uses one)" : ""}
					</label>
				</div>

				{form.useRuleTreeEditor ? (
					<div className="rv-fld">
						<div className="rv-fld-row">
							<label htmlFor="rv-tree">
								Rule tree. Set to null to use flat rules.
							</label>
							<button
								type="button"
								className="rv-btn rv-btn--soft rv-btn--sm"
								onClick={handleTestRuleTree}
							>
								<FlaskConical size={13} /> Test
							</button>
						</div>
						<textarea
							id="rv-tree"
							rows={7}
							className="rv-in rv-mono-in"
							value={form.ruleTreeJson}
							onChange={(e) => updateForm({ ruleTreeJson: e.target.value })}
						/>
						{jsonError && <p className="rv-err">{jsonError}</p>}
						{treePreview?.error && (
							<p className="rv-err">{treePreview.error}</p>
						)}
						{treePreview?.result && (
							<p className="rv-ok">
								Rule tree is valid. Sample result:{" "}
								<b>{treePreview.result.status}</b>
							</p>
						)}
					</div>
				) : (
					<div className="rv-form-grid">
						<div className="rv-fld">
							<label htmlFor="rv-inc">Family income limit (₹ per year)</label>
							<input
								id="rv-inc"
								type="number"
								min="0"
								className="rv-in"
								value={form.incomeMax}
								onChange={(e) => updateForm({ incomeMax: e.target.value })}
							/>
						</div>
						<div className="rv-fld">
							<label htmlFor="rv-op">Limit type</label>
							<select
								id="rv-op"
								className="rv-in"
								value={form.incomeOperator}
								onChange={(e) => updateForm({ incomeOperator: e.target.value })}
							>
								<option value="LTE">Up to</option>
								<option value="LT">Strictly below</option>
							</select>
						</div>
						<div className="rv-fld">
							<label htmlFor="rv-cgpa">Minimum CGPA</label>
							<input
								id="rv-cgpa"
								type="number"
								min="0"
								max="10"
								step="0.1"
								className="rv-in"
								value={form.minCGPA}
								onChange={(e) => updateForm({ minCGPA: e.target.value })}
							/>
						</div>
						<div className="rv-fld">
							<label htmlFor="rv-caste">Eligible categories</label>
							<input
								id="rv-caste"
								className="rv-in"
								placeholder="SC, ST, OBC"
								value={form.casteCategories}
								onChange={(e) =>
									updateForm({ casteCategories: e.target.value })
								}
							/>
						</div>
					</div>
				)}
			</div>

			<div className="rv-form-sec">
				<div className="rv-form-sec-h">
					<span>Source quotes</span>
					<button
						type="button"
						className="rv-btn rv-btn--soft rv-btn--sm"
						onClick={() =>
							updateForm((prev) => ({
								...prev,
								evidenceBindings: [
									...prev.evidenceBindings,
									{
										field: "familyIncome",
										ruleId: "",
										snapshotId: snapshots[0]?.id || "",
										quote: "",
										verifyStatus: null,
									},
								],
							}))
						}
					>
						<Plus size={13} /> Add quote
					</button>
				</div>

				{form.evidenceBindings.map((row, idx) => (
					<div key={idx} className="rv-cite">
						<div className="rv-form-grid rv-form-grid--3">
							<div className="rv-fld">
								<label htmlFor={`rv-cf-${idx}`}>Field</label>
								<input
									id={`rv-cf-${idx}`}
									className="rv-in"
									value={row.field}
									placeholder="familyIncome, title…"
									onChange={(e) =>
										updateBinding(idx, {
											field: e.target.value,
											verifyStatus: null,
										})
									}
								/>
							</div>
							<div className="rv-fld">
								<label htmlFor={`rv-cr-${idx}`}>Rule ID (optional)</label>
								<input
									id={`rv-cr-${idx}`}
									className="rv-in"
									value={row.ruleId}
									placeholder="policy_tree"
									onChange={(e) =>
										updateBinding(idx, { ruleId: e.target.value })
									}
								/>
							</div>
							<div className="rv-fld">
								<label htmlFor={`rv-cs-${idx}`}>Source page</label>
								<select
									id={`rv-cs-${idx}`}
									className="rv-in"
									value={row.snapshotId}
									onChange={(e) =>
										updateBinding(idx, {
											snapshotId: e.target.value,
											verifyStatus: null,
										})
									}
								>
									<option value="">Select…</option>
									{snapshots.map((s) => (
										<option key={s.id} value={s.id}>
											{(s.kind || "doc").toUpperCase()}: {s.url} (
											{s.id.slice(-6)})
										</option>
									))}
								</select>
							</div>
						</div>
						<div className="rv-fld" style={{ marginTop: 10 }}>
							<label htmlFor={`rv-cq-${idx}`}>Exact quote</label>
							<textarea
								id={`rv-cq-${idx}`}
								rows={2}
								className="rv-in"
								value={row.quote}
								placeholder="Paste the exact text from the source page"
								onChange={(e) =>
									updateBinding(idx, {
										quote: e.target.value,
										verifyStatus: null,
									})
								}
							/>
						</div>
						<div className="rv-cite-foot">
							<button
								type="button"
								className="rv-btn rv-btn--soft rv-btn--sm"
								onClick={() => verifyBinding(idx)}
							>
								Check quote
							</button>
							{row.verifyStatus?.loading && (
								<span className="rv-muted">Checking…</span>
							)}
							{row.verifyStatus?.valid === true && (
								<span className="rv-ok">
									<CheckCircle2 size={14} /> {row.verifyStatus.reason}
								</span>
							)}
							{row.verifyStatus?.valid === false && (
								<span className="rv-err">
									<AlertTriangle size={14} /> {row.verifyStatus.reason}
								</span>
							)}
							<span className="rv-grow" />
							{form.evidenceBindings.length > 1 && (
								<button
									type="button"
									className="rv-btn rv-btn--ghost rv-btn--sm"
									onClick={() =>
										updateForm((prev) => ({
											...prev,
											evidenceBindings: prev.evidenceBindings.filter(
												(_, i) => i !== idx,
											),
										}))
									}
								>
									<Trash2 size={13} /> Remove
								</button>
							)}
						</div>
					</div>
				))}
			</div>
		</div>
	);
}
