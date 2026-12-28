import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
	Printer,
	Lock,
	HelpCircle,
	Calendar,
	X,
	Check,
	ArrowUpRight,
	Wallet,
	Home,
	BadgeCheck,
	GraduationCap,
	FileText,
	Landmark,
	Receipt,
	IdCard,
	Camera,
	ScanLine,
} from "lucide-react";
import { toast } from "sonner";

import { PaperFolder } from "../components/DocumentVaultVisuals";
import { MotionStyles, Reveal, ProgressRing } from "../components/MotionKit";
import { Confetti, PageStyles, Stamp } from "../components/PageKit";
import { loadPapers, savePapers } from "../utils/paperChecklist";
import "./document-vault.css";

function getFY(date) {
	const y = date.getFullYear();
	const m = date.getMonth() + 1;
	const start = m >= 4 ? y : y - 1;
	return {
		start,
		label: `${start}-${String((start + 1) % 100).padStart(2, "0")}`,
	};
}

const NOW_FY = getFY(new Date());
const ACADEMIC_YEAR = `${NOW_FY.start}-${NOW_FY.start + 1}`;

const CATEGORIES = [
	{ id: "all", label: "All papers" },
	{ id: "central", label: "Central schemes (NSP)" },
	{ id: "state", label: "State schemes" },
	{ id: "reserved", label: "SC, ST, OBC or EWS" },
	{ id: "merit", label: "Merit or women in STEM" },
];

const DOCUMENT_REGISTRY = [
	{
		id: "aadhaar",
		name: "Aadhaar card",
		category: ["all", "central", "state", "reserved", "merit"],
		authority: "UIDAI (you can download e-Aadhaar)",
		validity: "Keep your name, date of birth and address up to date",
		pitfall:
			"Your name and date of birth should be spelled the same here as on your marksheets and bank account.",
	},
	{
		id: "income_cert",
		name: "Income certificate",
		category: ["all", "central", "state", "reserved", "merit"],
		authority: "Tehsildar, SDM or revenue office",
		validity: `Usually this financial year (issued on or after 1 April ${NOW_FY.start})`,
		pitfall:
			"Many portals ask for one issued this financial year. Check that the official seal, or the barcode if it has one, is clear in your copy.",
	},
	{
		id: "domicile_cert",
		name: "Domicile (residence) certificate",
		category: ["all", "state", "central"],
		authority: "Tehsildar, SDM or District Magistrate",
		validity: "Permanent, or as prescribed by the state",
		pitfall:
			"Make sure the address matches your Aadhaar. State schemes often ask for this paper.",
	},
	{
		id: "caste_cert",
		name: "Caste or category certificate",
		category: ["all", "reserved", "central", "state"],
		authority: "Tehsildar or Deputy Commissioner",
		validity:
			"SC and ST: usually for life. OBC non-creamy layer and EWS: usually this financial year",
		pitfall:
			"Central schemes usually want OBC certificates in the central non-creamy layer format. A state format may not be enough.",
	},
	{
		id: "bonafide_cert",
		name: "Bonafide certificate",
		category: ["all", "central", "state", "merit"],
		authority: "your school or college office",
		validity: `Current academic year (${ACADEMIC_YEAR})`,
		pitfall:
			"Ask for it on official letterhead, with a stamp, a signature and the college’s AISHE code if it has one.",
		hasGenerator: true,
	},
	{
		id: "marksheet_prev",
		name: "Last year’s marksheet",
		category: ["all", "central", "state", "merit"],
		authority: "your board or university",
		validity: "Most recent qualifying exam",
		pitfall:
			"A copy printed from the internet may need your principal’s signature. Check the lowest marks the scheme accepts.",
	},
	{
		id: "bank_npci_dbt",
		name: "Bank account linked to Aadhaar",
		category: ["all", "central", "state", "reserved", "merit"],
		authority: "your bank branch",
		validity: "Keep the account open all year",
		pitfall:
			"If your account isn’t linked for direct payments (called NPCI seeding), the money may not reach you, even after you are approved.",
		hasDbtGuide: true,
	},
	{
		id: "fee_receipt",
		name: "Fee receipt and admission letter",
		category: ["all", "state", "central"],
		authority: "your college accounts office",
		validity: `Current academic year (${ACADEMIC_YEAR})`,
		pitfall:
			"Schemes that pay back fees often need tuition, library and hostel charges shown separately, not just a total.",
	},
	{
		id: "photos",
		name: "Passport-size photo",
		category: ["all", "central", "state", "reserved", "merit"],
		authority: "any photo studio",
		validity: "Use a recent photo",
		pitfall:
			"Use a plain background with your face clearly visible, and check the portal’s file size limit.",
	},
];
const DOCUMENT_UI = {
	aadhaar: {
		icon: IdCard,
		risk: "Name differs from your other papers",
		validShort: "Keep your details up to date",
	},
	photos: {
		icon: Camera,
		risk: "Blurry, or the file is too big",
		validShort: "Use a recent one",
	},
	income_cert: {
		icon: Wallet,
		risk: "Issued in an earlier year",
		validShort: "Often needs to be from this financial year",
	},
	domicile_cert: {
		icon: Home,
		risk: "Address doesn’t match Aadhaar",
		validShort: "Usually stays valid",
	},
	caste_cert: {
		icon: BadgeCheck,
		risk: "State format for a central scheme",
		validShort: "How long it lasts depends on the category",
	},
	bonafide_cert: {
		icon: GraduationCap,
		risk: "No stamp or signature",
		validShort: "For this academic year",
	},
	marksheet_prev: {
		icon: FileText,
		risk: "Unsigned internet copy",
		validShort: "From your latest exam",
	},
	bank_npci_dbt: {
		icon: Landmark,
		risk: "Account not linked for payments",
		validShort: "Keep the account open all year",
	},
	fee_receipt: {
		icon: Receipt,
		risk: "Shows only a total",
		validShort: "For this academic year",
	},
};
/** Papers the checker can read, and the type it opens with. */
const CHECKABLE = {
	income_cert: "income",
	caste_cert: "caste",
	bonafide_cert: "bonafide",
	marksheet_prev: "identity",
};
const STATE_PORTALS = [
	{
		state: "Uttar Pradesh",
		portal: "e-District UP",
		url: "https://edistrict.up.gov.in",
	},
	{
		state: "Maharashtra",
		portal: "Aaple Sarkar MahaOnline",
		url: "https://aaplesarkar.mahaonline.gov.in",
	},
	{
		state: "Karnataka",
		portal: "Seva Sindhu",
		url: "https://sevasindhuservices.karnataka.gov.in",
	},
	{
		state: "Tamil Nadu",
		portal: "e-Sevai",
		url: "https://www.tnesevai.tn.gov.in",
	},
	{
		state: "Andhra Pradesh",
		portal: "MeeSeva AP",
		url: "https://meeseva.ap.gov.in",
	},
	{
		state: "Telangana",
		portal: "MeeSeva Telangana",
		url: "https://tg.meeseva.telangana.gov.in",
	},
	{
		state: "West Bengal",
		portal: "e-District West Bengal",
		url: "https://edistrict.wb.gov.in",
	},
	{
		state: "Delhi",
		portal: "e-District Delhi",
		url: "https://edistrict.delhigovt.nic.in",
	},
	{
		state: "Bihar",
		portal: "RTPS Bihar (Service Plus)",
		url: "https://serviceonline.bihar.gov.in",
	},
	{
		state: "Rajasthan",
		portal: "e-Mitra Rajasthan",
		url: "https://emitra.rajasthan.gov.in",
	},
];

const inputCls =
	"w-full rounded-lg border-[1.5px] border-emerald-950/40 bg-white px-3.5 py-2.5 text-[15px] text-emerald-950 placeholder:text-emerald-950/40 transition-colors hover:border-emerald-950 focus:border-emerald-950 focus:outline-none focus:ring-4 focus:ring-yellow-200";

function Chip({ active, onClick, children }) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-pressed={active}
			className={`sk-chip min-h-[44px] shrink-0 cursor-pointer whitespace-nowrap rounded-full border-[1.5px] px-4 text-sm font-semibold ${
				active
					? "border-emerald-950 bg-emerald-950 text-white"
					: "border-emerald-950/30 bg-white text-emerald-950 hover:border-emerald-950"
			}`}
		>
			{children}
		</button>
	);
}

function Field({ label, children }) {
	return (
		<label className="flex flex-col gap-1.5">
			<span className="text-sm font-bold text-emerald-950">{label}</span>
			{children}
		</label>
	);
}

const STATUSES = [
	["pending", "Need it"],
	["in_progress", "Getting it"],
	["ready", "Ready"],
];

function StatusPicker({ name, status, onChange }) {
	return (
		<div className="dv-status" role="group" aria-label={`${name}: how is it going?`}>
			{STATUSES.map(([id, label]) => (
				<button
					key={id}
					type="button"
					data-status={id}
					aria-pressed={status === id}
					onClick={() => onChange(id)}
				>
					{id === "ready" && status === id && (
						<Check size={14} strokeWidth={3.5} aria-hidden />
					)}
					{label}
				</button>
			))}
		</div>
	);
}

function ModalShell({ title, subtitle, onClose, children }) {
	const closeRef = useRef(null);
	const onCloseRef = useRef(onClose);
	useEffect(() => {
		const opener = document.activeElement;
		const onKey = (event) => event.key === "Escape" && onCloseRef.current();
		closeRef.current?.focus();
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("keydown", onKey);
			opener?.focus?.();
		};
	}, []);
	return (
		<div
			className="ud-fade-in fixed inset-0 z-50 flex items-center justify-center bg-emerald-950/45 p-4 backdrop-blur-[2px]"
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			aria-label={title}
		>
			<div
				onClick={(e) => e.stopPropagation()}
				className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border-[1.5px] border-emerald-950 bg-white text-emerald-950"
			>
				<div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b-[1.5px] border-emerald-950 bg-emerald-50 px-6 py-4">
					<div>
						<h3 className="ud-display text-xl font-bold leading-tight">
							{title}
						</h3>
						<p className="mt-0.5 text-sm text-emerald-950/65">{subtitle}</p>
					</div>
					<button
						ref={closeRef}
						type="button"
						onClick={onClose}
						aria-label="Close"
						className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-[1.5px] border-emerald-950 bg-white hover:bg-yellow-200"
					>
						<X size={17} />
					</button>
				</div>
				<div className="p-6">{children}</div>
			</div>
		</div>
	);
}

export default function DocumentVault() {
	const [activeCategory, setActiveCategory] = useState("all");
	const [burst, setBurst] = useState(0);
	const [docStatuses, setDocStatuses] = useState(loadPapers);

	const [incomeIssueDate, setIncomeIssueDate] = useState("");
	const [expiryAuditResult, setExpiryAuditResult] = useState(null);

	const [bonafideModalOpen, setBonafideModalOpen] = useState(false);
	const [bonafideForm, setBonafideForm] = useState({
		studentName: "",
		collegeName: "",
		courseBranch: "",
		rollNumber: "",
		academicYear: ACADEMIC_YEAR,
	});

	const [dbtModalOpen, setDbtModalOpen] = useState(false);

	const setDocStatus = (docId, nextStatus) => {
		const updated = { ...docStatuses, [docId]: nextStatus };
		setDocStatuses(updated);
		savePapers(updated);
		const allReady = DOCUMENT_REGISTRY.every((d) => updated[d.id] === "ready");
		if (allReady && nextStatus === "ready") setBurst((b) => b + 1); // confetti only when the whole list is done
	};

	const handleAuditIncomeDate = (e) => {
		e.preventDefault();
		if (!incomeIssueDate) {
			toast.error("Add the date printed on your certificate first.");
			return;
		}

		const issueDate = new Date(incomeIssueDate);
		if (isNaN(issueDate.getTime())) {
			toast.error("We can’t read that date. Try picking it again.");
			return;
		}

		const cert = getFY(issueDate);
		const current = getFY(new Date());
		const isCurrentFY = cert.start === current.start;
		const isPastFY = cert.start < current.start;

		setExpiryAuditResult({
			issueDate: incomeIssueDate,
			certFY: cert.label,
			currentFY: current.label,
			isCurrentFY,
			isPastFY,
			valid: isCurrentFY,
			remedy: isPastFY
				? `It was issued in ${cert.label}. Many schemes ask for one issued on or after 1 April ${current.start}. Check your scheme’s rules, and get a new one from your state portal if you need it.`
				: isCurrentFY
					? `It was issued this financial year (${current.label}). Check the scholarship’s own rules too.`
					: `This date is in ${cert.label}, which hasn’t started yet. Check the date on your paper.`,
		});
	};

	const filteredDocs =
		activeCategory === "all"
			? DOCUMENT_REGISTRY
			: DOCUMENT_REGISTRY.filter((d) => d.category.includes(activeCategory));

	const readyCount = filteredDocs.filter(
		(d) => docStatuses[d.id] === "ready",
	).length;
	const progressPercent =
		Math.round((readyCount / filteredDocs.length) * 100) || 0;

	return (
		<main className="ud-root min-h-screen bg-[#E9F0EA] pb-24 font-sans text-emerald-950">
			<Confetti burst={burst} />
			<PageStyles />
			<MotionStyles />

			<section className="mx-auto max-w-7xl px-5 pb-12 pt-12 sm:px-8 md:pb-16 md:pt-20">
				<div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-14">
					<div>
						<h1 className="font-bricolage-grotesque text-4xl font-medium leading-[1.05] sm:text-5xl md:text-6xl">
							Get your papers ready before you apply.
						</h1>
						<p className="mt-5 max-w-lg text-base leading-relaxed text-emerald-950/75 sm:text-lg">
							These are the papers most scholarships ask for. Mark what you
							have, and see where to get the rest.
						</p>
						<p className="mt-6 flex max-w-lg items-start gap-2.5 text-sm leading-relaxed text-emerald-950/75">
							<Lock size={17} className="mt-0.5 shrink-0" aria-hidden />
							Nothing is uploaded. Your marks are saved only in this browser,
							and no account is needed.
						</p>
					</div>

					<div className="relative flex justify-center">
						<div className="w-full max-w-sm rounded-2xl border-[1.5px] border-emerald-950 bg-white p-3 shadow-[4px_4px_0px_0px_rgba(2,44,34,1)]">
							<PaperFolder
								docs={DOCUMENT_REGISTRY}
								statuses={docStatuses}
								activeIds={filteredDocs.map((d) => d.id)}
							/>
						</div>
					</div>
				</div>
			</section>

			<section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8 md:pb-28">
				<div className="flex flex-wrap items-end justify-between gap-6">
					<div>
						<div className="flex items-center gap-3">
							<h2 className="ud-display text-4xl font-extrabold leading-[1.02] sm:text-5xl">
								Your checklist
							</h2>
							{progressPercent === 100 && (
								<Stamp slam tilt={-6}>
									All set
								</Stamp>
							)}
						</div>
						<p
							className="mt-3 max-w-xl text-base leading-relaxed text-emerald-950/75"
							aria-live="polite"
						>
							{progressPercent === 100
								? "Every paper here is ready. Check each scholarship’s own list before you apply."
								: readyCount === 0
									? "Start with the ones you already have at home."
									: `${filteredDocs.length - readyCount} more to go.`}
						</p>
					</div>

					<div className="flex items-center gap-4">
						<ProgressRing percent={progressPercent} />
						<span className="text-base font-bold">
							{readyCount} of {filteredDocs.length} ready
						</span>
					</div>
				</div>

				<div className="no-scrollbar -mx-5 mt-8 flex gap-2 overflow-x-auto px-5 py-1 sm:mx-0 sm:flex-wrap sm:px-0">
					<span className="sr-only">Show papers for</span>
					{CATEGORIES.map((cat) => (
						<Chip
							key={cat.id}
							active={activeCategory === cat.id}
							onClick={() => setActiveCategory(cat.id)}
						>
							{cat.label}
						</Chip>
					))}
				</div>

				<div className="mt-6 overflow-hidden rounded-2xl border-[1.5px] border-emerald-950 bg-white">
					<div className="divide-y-[1.5px] divide-dashed divide-emerald-950/25">
						{filteredDocs.map((doc, i) => {
							const status = docStatuses[doc.id] || "pending";
							const {
								icon: DocIcon,
								risk,
								validShort,
							} = DOCUMENT_UI[doc.id] ?? {
								icon: FileText,
								validShort: "Check scheme",
								risk: "Rules can differ",
							};
							return (
								<Reveal key={doc.id} delay={i * 60}>
									<div
										className={`border-l-[6px] px-5 py-5 transition-colors duration-300 sm:px-6 ${
											status === "ready"
												? "border-l-emerald-700 bg-emerald-50/70"
												: status === "in_progress"
													? "border-l-yellow-300"
													: "border-l-transparent"
										}`}
									>
										<div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-4 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center">
											{/* Document icon */}
											<span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-emerald-950 bg-yellow-200">
												<DocIcon size={20} />
											</span>

											{/* Document information */}
											<div className="min-w-0">
												<h3 className="text-lg font-bold leading-tight">
													{doc.name}
												</h3>

												<p className="mt-1 flex flex-col gap-x-5 text-sm leading-relaxed text-emerald-950/75 sm:flex-row sm:flex-wrap">
													<span>From: {doc.authority}</span>
													<span>{validShort}</span>
												</p>
											</div>

											{/* Status toggle */}
											<div className="col-span-2 md:col-span-1">
												<StatusPicker
													name={doc.name}
													status={status}
													onChange={(next) => setDocStatus(doc.id, next)}
												/>
											</div>
										</div>

										{/* Expandable rejection information */}
										<details className="mt-3 md:ml-16">
											<summary className="w-fit cursor-pointer py-1 text-sm font-bold underline decoration-yellow-300 decoration-2 underline-offset-4">
												Watch out: {risk.replace(/^[A-Z](?![A-Z])/, (letter) => letter.toLowerCase())}
											</summary>

											<p className="mt-2 max-w-prose text-[15px] leading-relaxed text-emerald-950/80">
												{doc.pitfall}
											</p>

											<p className="mt-2 text-sm text-emerald-950/65">
												<span className="font-bold text-emerald-950">
													{doc.validity}
												</span>
											</p>

											<div className="mt-3 flex flex-wrap gap-2">
												{CHECKABLE[doc.id] && (
													<Link
														to={`/scanner?type=${CHECKABLE[doc.id]}`}
														className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-emerald-950 bg-white px-4 py-2 text-sm font-bold hover:bg-emerald-50"
													>
														<ScanLine size={14} aria-hidden />
														Check my copy
													</Link>
												)}
												{doc.hasGenerator && (
													<button
														type="button"
														onClick={() => setBonafideModalOpen(true)}
														className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] border-emerald-950 bg-white px-4 py-2 text-sm font-bold hover:bg-emerald-50"
													>
														<Printer size={14} />
														Get a template
													</button>
												)}

												{doc.hasDbtGuide && (
													<button
														type="button"
														onClick={() => setDbtModalOpen(true)}
														className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] border-emerald-950 bg-white px-4 py-2 text-sm font-bold hover:bg-emerald-50"
													>
														<HelpCircle size={14} />
														How to link my account
													</button>
												)}
											</div>
										</details>
									</div>
								</Reveal>
							);
						})}
					</div>
				</div>
			</section>

			<section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8 md:pb-28">
				<h2 className="ud-display max-w-2xl text-4xl font-extrabold leading-[1.02] sm:text-5xl">
					Is your income certificate recent enough?
				</h2>
				<p className="mt-4 max-w-xl text-base leading-relaxed text-emerald-950/75">
					Many portals want one issued this financial year. Type the date
					printed on yours to check.
				</p>

				<div className="relative mt-10 grid overflow-hidden rounded-2xl border-[1.5px] border-emerald-950 bg-white lg:grid-cols-[minmax(0,1fr)_380px]">
					<form onSubmit={handleAuditIncomeDate} className="p-6 sm:p-8">
						<div className="mb-6 flex items-start gap-3.5">
							<span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-emerald-950 bg-yellow-200">
								<Calendar size={18} />
							</span>
							<div>
								<h3 className="ud-display text-2xl font-bold leading-tight">
									When was it issued?
								</h3>
								<p className="mt-1 text-sm leading-relaxed text-emerald-950/70">
									The financial year runs from 1 April to 31 March. This one is{" "}
									{NOW_FY.label}.
								</p>
							</div>
						</div>

						<div className="max-w-xs">
							<Field label="Date of issue">
								<input
									type="date"
									value={incomeIssueDate}
									onChange={(e) => setIncomeIssueDate(e.target.value)}
									className={inputCls}
								/>
							</Field>
						</div>

						<button
							type="submit"
							className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-full bg-emerald-800 px-6 py-3 text-sm font-bold text-white transition hover:bg-emerald-900 active:translate-y-px"
						>
							Check the date
						</button>
					</form>

					<aside className="relative flex flex-col justify-center border-t-[1.5px] border-dashed border-emerald-950 bg-emerald-50 p-6 sm:p-8 lg:border-l-[1.5px] lg:border-t-0">
						<span
							aria-hidden
							className="absolute -left-3 -top-3 h-6 w-6 rounded-full border-[1.5px] border-emerald-950 bg-[#E9F0EA]"
						/>
						<span
							aria-hidden
							className="absolute -top-3 right-[-12px] h-6 w-6 rounded-full border-[1.5px] border-emerald-950 bg-[#E9F0EA] lg:bottom-[-12px] lg:left-[-12px] lg:right-auto lg:top-auto"
						/>

						{expiryAuditResult ? (
							<div key={expiryAuditResult.issueDate} className="ud-fade-in">
								<Stamp
									slam
									tilt={expiryAuditResult.valid ? -5 : 4}
									className={`text-xl ${
										expiryAuditResult.valid
											? "bg-white/60"
											: "border-rose-700 bg-white/60 text-rose-700"
									}`}
								>
									{expiryAuditResult.valid ? "Recent" : expiryAuditResult.isPastFY ? "Older" : "Check date"}
								</Stamp>

								<p className="ud-display mt-5 text-2xl font-bold leading-tight">
									{expiryAuditResult.valid
										? "Issued this financial year."
										: expiryAuditResult.isPastFY
											? "You may need a new one."
											: "Check the date you entered."}
								</p>
								<p className="mt-3 text-[15px] leading-relaxed text-emerald-950/80">
									{expiryAuditResult.remedy}
								</p>
							</div>
						) : (
							<div>
								<p className="ud-display text-xl font-bold">
									Your answer will show here
								</p>
								<p className="mt-2 text-[15px] leading-relaxed text-emerald-950/70">
									Add the date and we’ll tell you if it is from this financial
									year, and what to do if it isn’t.
								</p>
							</div>
						)}
					</aside>
				</div>
			</section>

			<section className="mx-auto max-w-7xl px-5 sm:px-8">
				<div className="grid gap-10 lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-14">
					<div className="lg:sticky lg:top-24 lg:self-start">
						<h2 className="ud-display text-4xl font-extrabold leading-[1.02] sm:text-5xl">
							Where to get them
						</h2>
						<p className="mt-4 text-base leading-relaxed text-emerald-950/75">
							Apply for income, domicile and caste certificates on your state’s
							official portal. You don’t need an agent.
						</p>
					</div>

					<div className="overflow-hidden rounded-2xl border-[1.5px] border-emerald-950 bg-white">
						<div className="divide-y-[1.5px] divide-dashed divide-emerald-950/25">
							{STATE_PORTALS.map((sp, i) => (
								<Reveal key={sp.state} delay={i * 60}>
									<a
										href={sp.url}
										target="_blank"
										rel="noreferrer"
										className="group flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-emerald-50/70 sm:px-6"
									>
										<div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-6">
											<span className="w-36 shrink-0 text-sm font-bold text-emerald-950/60">
												{sp.state}
											</span>
											<span className="truncate text-[15px] font-bold">
												{sp.portal}
											</span>
										</div>
										<span className="inline-flex shrink-0 items-center gap-1 text-sm font-bold underline decoration-yellow-300 decoration-2 underline-offset-4 group-hover:decoration-emerald-950">
											Open
											<ArrowUpRight
												size={15}
												className="transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
											/>
										</span>
									</a>
								</Reveal>
							))}
						</div>
					</div>
				</div>
			</section>

			{bonafideModalOpen && (
				<ModalShell
					title="Bonafide certificate template"
					subtitle="Fill it in, print it, and take it to your college to sign and stamp."
					onClose={() => setBonafideModalOpen(false)}
				>
					<div className="space-y-4">
						<Field label="Student full name">
							<input
								type="text"
								placeholder="Priya Sharma"
								value={bonafideForm.studentName}
								onChange={(e) =>
									setBonafideForm({
										...bonafideForm,
										studentName: e.target.value,
									})
								}
								className={inputCls}
							/>
						</Field>
						<Field label="College / institute name">
							<input
								type="text"
								placeholder="Jadavpur University, Kolkata"
								value={bonafideForm.collegeName}
								onChange={(e) =>
									setBonafideForm({
										...bonafideForm,
										collegeName: e.target.value,
									})
								}
								className={inputCls}
							/>
						</Field>
						<div className="grid gap-4 sm:grid-cols-2">
							<Field label="Course & branch">
								<input
									type="text"
									placeholder="B.Tech Computer Science"
									value={bonafideForm.courseBranch}
									onChange={(e) =>
										setBonafideForm({
											...bonafideForm,
											courseBranch: e.target.value,
										})
									}
									className={inputCls}
								/>
							</Field>
							<Field label="Roll / enrollment no.">
								<input
									type="text"
									placeholder="2023-CS-042"
									value={bonafideForm.rollNumber}
									onChange={(e) =>
										setBonafideForm({
											...bonafideForm,
											rollNumber: e.target.value,
										})
									}
									className={inputCls}
								/>
							</Field>
						</div>
					</div>

					<div className="mt-6 rounded-md border-[1.5px] border-emerald-950/30 bg-[#FBFAF5] p-6 font-serif text-[13px] leading-relaxed text-emerald-950 shadow-[0_6px_0_-3px_rgba(2,44,34,0.12)]">
						<p className="border-b border-emerald-950/20 pb-2 text-center font-sans text-xs font-bold uppercase tracking-[0.2em]">
							To whomsoever it may concern
						</p>
						<p className="mt-4">
							This is to certify that{" "}
							<strong>{bonafideForm.studentName || "[Student Name]"}</strong>,
							Roll Number{" "}
							<strong>{bonafideForm.rollNumber || "[Roll Number]"}</strong>, is
							a bonafide student of{" "}
							<strong>{bonafideForm.collegeName || "[College Name]"}</strong>,
							studying in{" "}
							<strong>
								{bonafideForm.courseBranch || "[Course & Branch]"}
							</strong>{" "}
							during the academic year{" "}
							<strong>{bonafideForm.academicYear}</strong>.
						</p>
						<p className="mt-3">
							As per our institute records, the student's conduct is
							satisfactory. This certificate is issued on the student's request
							for official scholarship application verification.
						</p>
						<div className="mt-8 flex items-end justify-between font-sans text-xs text-emerald-950/70">
							<span>Date: {new Date().toLocaleDateString("en-IN")}</span>
							<span className="text-right">
								Signature & stamp of Principal / Registrar
							</span>
						</div>
					</div>

					<div className="mt-6 flex justify-end">
						<button
							type="button"
							onClick={() => window.print()}
							className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-emerald-800 px-6 py-3 text-sm font-bold text-white transition hover:bg-emerald-900 active:translate-y-px"
						>
							<Printer size={15} />
							Print this
						</button>
					</div>
				</ModalShell>
			)}

			{dbtModalOpen && (
				<ModalShell
					title="Link your bank account for payments"
					subtitle="Some schemes can only pay into an account linked to Aadhaar."
					onClose={() => setDbtModalOpen(false)}
				>
					<div className="-rotate-[0.5deg] rounded-md bg-yellow-200 p-4 shadow-[0_6px_0_-3px_rgba(2,44,34,0.15)]">
						<p className="text-sm leading-snug">
							<strong className="font-bold">This is not the same as KYC.</strong>{" "}
							Ask your bank for “NPCI seeding”, also called “Aadhaar seeding for
							DBT”. That is what lets the government pay you directly.
						</p>
					</div>

					<p className="ud-display mt-6 text-lg font-bold">
						Three ways to check it
					</p>
					<ol className="mt-3 space-y-4">
						{[
							<>
								<strong>UIDAI portal.</strong> Visit{" "}
								<a
									href="https://myaadhaar.uidai.gov.in"
									target="_blank"
									rel="noreferrer"
									className="font-bold underline decoration-yellow-300 decoration-2 underline-offset-4 hover:decoration-emerald-950"
								>
									myaadhaar.uidai.gov.in
								</a>{" "}
								and choose "Bank Seeding Status" with your Aadhaar OTP.
							</>,
							<>
								<strong>Your bank's app.</strong> Log in to mobile banking and
								search for "Aadhaar Seeding Status" or "DBT Services".
							</>,
							<>
								<strong>Visit the branch.</strong> If it isn't seeded, submit
								the NPCI Aadhaar Seeding Mandate Form at your home branch with
								an Aadhaar copy.
							</>,
						].map((step, i) => (
							<li key={i} className="flex items-start gap-3.5">
								<span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[1.5px] border-emerald-950 bg-emerald-50 text-sm font-bold">
									{i + 1}
								</span>
								<p className="pt-1 text-[15px] leading-relaxed text-emerald-950/85">
									{step}
								</p>
							</li>
						))}
					</ol>

					<div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t-[1.5px] border-dashed border-emerald-950/25 pt-5">
						<span className="text-sm text-emerald-950/65">
							UIDAI toll-free:{" "}
							<strong className="text-emerald-950">1947</strong>
						</span>
						<button
							type="button"
							onClick={() => setDbtModalOpen(false)}
							className="cursor-pointer rounded-full border-[1.5px] border-emerald-950 px-5 py-2.5 text-sm font-bold hover:bg-emerald-50"
						>
							Close
						</button>
					</div>
				</ModalShell>
			)}
		</main>
	);
}
