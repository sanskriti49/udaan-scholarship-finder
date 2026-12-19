import { useState } from "react";
import { CheckCircle2, AlertTriangle, Plus, Trash2, FlaskConical } from "lucide-react";
import { verifyIssueEvidence, previewAdminRuleTree } from "../services/adminReviewService.js";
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
		amountValue: initial.amount?.value != null ? String(initial.amount.value) : "",
		amountPeriod: initial.amount?.period || "yearly",
		incomeMax: initial.eligibility?.familyIncome?.max != null ? String(initial.eligibility.familyIncome.max) : "",
		incomeOperator: initial.eligibility?.familyIncome?.operator || "LTE",
		minCGPA: initial.eligibility?.minCGPA != null ? String(initial.eligibility.minCGPA) : "",
		gender: initial.eligibility?.gender || "",
		casteCategories: Array.isArray(initial.eligibility?.casteCategories) ? initial.eligibility.casteCategories.join(", ") : "",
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
	const [jsonError, setJsonError] = useState(null);
	const [treePreview, setTreePreview] = useState(null);

	function updateForm(updater) {
		setForm((prev) => {
			const next = typeof updater === "function" ? updater(prev) : { ...prev, ...updater };
			try {
				const payload = buildCorrectionPayload(next, hasTree);
				setJsonError(null);
				onChangeCorrections(payload, null);
			} catch (err) {
				setJsonError(err.message);
				onChangeCorrections(null, err.message);
			}
			return next;
		});
	}

	async function verifyBinding(index) {
		const row = form.evidenceBindings[index];
		if (!row.snapshotId || !row.quote.trim()) return;
		updateForm((prev) => ({
			...prev,
			evidenceBindings: prev.evidenceBindings.map((item, idx) =>
				idx === index ? { ...item, verifyStatus: { loading: true } } : item,
			),
		}));
		try {
			const res = await verifyIssueEvidence(issueId, {
				snapshotId: row.snapshotId,
				quote: row.quote.trim(),
				field: row.field.trim() || "eligibility",
			});
			const ok = Boolean(res?.data?.valid);
			updateForm((prev) => ({
				...prev,
				evidenceBindings: prev.evidenceBindings.map((item, idx) =>
					idx === index
						? { ...item, verifyStatus: { valid: ok, reason: ok ? "Verified in snapshot" : "Quote not found verbatim in snapshot" } }
						: item,
				),
			}));
		} catch (err) {
			updateForm((prev) => ({
				...prev,
				evidenceBindings: prev.evidenceBindings.map((item, idx) =>
					idx === index
						? { ...item, verifyStatus: { valid: false, reason: err.response?.data?.message || "Verification failed" } }
						: item,
				),
			}));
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
		<div className="ar-section" style={{ background: "#f4f6f0", padding: "14px", borderRadius: "6px", border: "1.5px solid #9ab4a6" }}>
			<h4 className="ar-section-title" style={{ marginBottom: "10px" }}>Correct Fields & Attach Official Evidence</h4>
			<p className="text-xs text-[#355246] mb-3">
				Corrections are validated strictly on the backend. Every eligibility change requires a verbatim quote verified against an immutable official SourceSnapshot.
			</p>

			<div className="ar-form-grid mb-3">
				<div className="ar-field">
					<label htmlFor="ar-title">Scholarship title</label>
					<input id="ar-title" className="ar-input" value={form.title} onChange={(e) => updateForm({ title: e.target.value })} />
				</div>
				<div className="ar-field">
					<label htmlFor="ar-org">Administering organization</label>
					<input id="ar-org" className="ar-input" value={form.organization} onChange={(e) => updateForm({ organization: e.target.value })} />
				</div>
				<div className="ar-field">
					<label htmlFor="ar-level">Course level</label>
					<select id="ar-level" className="ar-select" value={form.level} onChange={(e) => updateForm({ level: e.target.value })}>
						<option value="">Unchanged / unset</option>
						{["Class 10", "Class 12", "Diploma", "UG", "PG", "PhD"].map((lvl) => (
							<option key={lvl} value={lvl}>{lvl}</option>
						))}
					</select>
				</div>
				<div className="ar-field">
					<label htmlFor="ar-state">State / scope</label>
					<input id="ar-state" className="ar-input" value={form.state} onChange={(e) => updateForm({ state: e.target.value })} />
				</div>
				<div className="ar-field">
					<label htmlFor="ar-amount">Award amount (INR)</label>
					<input id="ar-amount" type="number" min="0" className="ar-input" value={form.amountValue} onChange={(e) => updateForm({ amountValue: e.target.value })} />
				</div>
				<div className="ar-field">
					<label htmlFor="ar-period">Award period</label>
					<select id="ar-period" className="ar-select" value={form.amountPeriod} onChange={(e) => updateForm({ amountPeriod: e.target.value })}>
						{["yearly", "monthly", "one-time", "total"].map((p) => (
							<option key={p} value={p}>{p}</option>
						))}
					</select>
				</div>
				<div className="ar-field">
					<label htmlFor="ar-ay">Cycle academic year</label>
					<input id="ar-ay" className="ar-input" placeholder="e.g. 2026-27" value={form.academicYear} onChange={(e) => updateForm({ academicYear: e.target.value })} />
				</div>
				<div className="ar-field">
					<label htmlFor="ar-closes">Application closing date</label>
					<input id="ar-closes" type="date" className="ar-input" value={form.closesAt} onChange={(e) => updateForm({ closesAt: e.target.value })} />
				</div>
			</div>

			<div className="mb-3">
				<label className="inline-flex items-center gap-2 text-xs font-bold text-[#022c22]">
					<input
						type="checkbox"
						checked={form.useRuleTreeEditor}
						onChange={(e) => updateForm({ useRuleTreeEditor: e.target.checked })}
					/>
					Edit structured Rule Tree JSON directly {hasTree ? "(required when scholarship already uses ruleTree)" : ""}
				</label>
			</div>

			{form.useRuleTreeEditor ? (
				<div className="ar-field mb-3">
					<div className="flex items-center justify-between mb-1">
						<label htmlFor="ar-ruletree">Policy ruleTree JSON (set to null to adopt flat rules)</label>
						<button type="button" className="ar-btn ar-btn--secondary text-xs py-1 px-2" onClick={handleTestRuleTree}>
							<FlaskConical size={13} /> Test ruleTree
						</button>
					</div>
					<textarea
						id="ar-ruletree"
						rows={6}
						className="ar-textarea ar-mono"
						value={form.ruleTreeJson}
						onChange={(e) => updateForm({ ruleTreeJson: e.target.value })}
					/>
					{jsonError && <p className="text-xs text-red-700 mt-1">{jsonError}</p>}
					{treePreview?.error && <p className="text-xs text-red-700 mt-1">{treePreview.error}</p>}
					{treePreview?.result && (
						<p className="text-xs text-[#065f46] mt-1">
							RuleTree schema valid · Sample evaluation status: <strong>{treePreview.result.status}</strong>
						</p>
					)}
				</div>
			) : (
				<div className="ar-form-grid mb-3">
					<div className="ar-field">
						<label htmlFor="ar-inc-max">Annual family income limit (₹)</label>
						<input id="ar-inc-max" type="number" min="0" className="ar-input" value={form.incomeMax} onChange={(e) => updateForm({ incomeMax: e.target.value })} />
					</div>
					<div className="ar-field">
						<label htmlFor="ar-inc-op">Income operator</label>
						<select id="ar-inc-op" className="ar-select" value={form.incomeOperator} onChange={(e) => updateForm({ incomeOperator: e.target.value })}>
							<option value="LTE">Up to (LTE)</option>
							<option value="LT">Strictly below (LT)</option>
						</select>
					</div>
					<div className="ar-field">
						<label htmlFor="ar-cgpa">Minimum CGPA</label>
						<input id="ar-cgpa" type="number" min="0" max="10" step="0.1" className="ar-input" value={form.minCGPA} onChange={(e) => updateForm({ minCGPA: e.target.value })} />
					</div>
					<div className="ar-field">
						<label htmlFor="ar-caste">Eligible categories (comma-separated)</label>
						<input id="ar-caste" className="ar-input" placeholder="e.g. SC, ST, OBC" value={form.casteCategories} onChange={(e) => updateForm({ casteCategories: e.target.value })} />
					</div>
				</div>
			)}

			<div className="mt-3 pt-3 border-t border-[#cbd9d0]">
				<div className="flex items-center justify-between mb-2">
					<strong className="text-xs uppercase tracking-wider text-[#022c22]">Supporting Official Evidence Citations</strong>
					<button
						type="button"
						className="ar-btn ar-btn--secondary text-xs py-1 px-2"
						onClick={() => updateForm((prev) => ({
							...prev,
							evidenceBindings: [...prev.evidenceBindings, { field: "familyIncome", ruleId: "", snapshotId: snapshots[0]?.id || "", quote: "", verifyStatus: null }],
						}))}
					>
						<Plus size={13} /> Add citation
					</button>
				</div>

				{form.evidenceBindings.map((row, idx) => (
					<div key={idx} className="bg-white border border-[#cbd9d0] rounded p-2.5 mb-2">
						<div className="ar-form-grid mb-2">
							<div className="ar-field">
								<label>Field</label>
								<input
									className="ar-input"
									value={row.field}
									placeholder="e.g. familyIncome, title, eligibility"
									onChange={(e) => updateForm((prev) => ({
										...prev,
										evidenceBindings: prev.evidenceBindings.map((item, i) => (i === idx ? { ...item, field: e.target.value, verifyStatus: null } : item)),
									}))}
								/>
							</div>
							<div className="ar-field">
								<label>Rule ID (optional, or policy_tree)</label>
								<input
									className="ar-input"
									value={row.ruleId}
									placeholder="e.g. scheme#income or policy_tree"
									onChange={(e) => updateForm((prev) => ({
										...prev,
										evidenceBindings: prev.evidenceBindings.map((item, i) => (i === idx ? { ...item, ruleId: e.target.value } : item)),
									}))}
								/>
							</div>
							<div className="ar-field">
								<label>Official SourceSnapshot</label>
								<select
									className="ar-select"
									value={row.snapshotId}
									onChange={(e) => updateForm((prev) => ({
										...prev,
										evidenceBindings: prev.evidenceBindings.map((item, i) => (i === idx ? { ...item, snapshotId: e.target.value, verifyStatus: null } : item)),
									}))}
								>
									<option value="">Select snapshot…</option>
									{snapshots.map((s) => (
										<option key={s.id} value={s.id}>
											{s.kind?.toUpperCase() || "DOC"} · {s.url} ({s.id.slice(-6)})
										</option>
									))}
								</select>
							</div>
						</div>
						<div className="ar-field mb-2">
							<label>Exact verbatim quotation from snapshot text</label>
							<textarea
								rows={2}
								className="ar-textarea"
								value={row.quote}
								placeholder="Copy exact substring from snapshot below…"
								onChange={(e) => updateForm((prev) => ({
									...prev,
									evidenceBindings: prev.evidenceBindings.map((item, i) => (i === idx ? { ...item, quote: e.target.value, verifyStatus: null } : item)),
								}))}
							/>
						</div>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<button type="button" className="ar-btn ar-btn--secondary text-xs py-1 px-2" onClick={() => verifyBinding(idx)}>
									Verify quote in snapshot
								</button>
								{row.verifyStatus?.valid === true && (
									<span className="text-xs font-bold text-[#065f46] inline-flex items-center gap-1">
										<CheckCircle2 size={13} /> {row.verifyStatus.reason}
									</span>
								)}
								{row.verifyStatus?.valid === false && (
									<span className="text-xs font-bold text-red-700 inline-flex items-center gap-1">
										<AlertTriangle size={13} /> {row.verifyStatus.reason}
									</span>
								)}
							</div>
							{form.evidenceBindings.length > 1 && (
								<button
									type="button"
									className="text-xs text-red-700 inline-flex items-center gap-1 hover:underline"
									onClick={() => updateForm((prev) => ({
										...prev,
										evidenceBindings: prev.evidenceBindings.filter((_, i) => i !== idx),
									}))}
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
