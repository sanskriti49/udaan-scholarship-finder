// One list of papers for the whole site: the Papers page and Resources show the same ticks.
const KEY = "udaan_doc_vault", OLD_KEY = "checkedDocs";
const OLD_NAMES = {
	"Aadhaar Card (Identity & DOB)": "aadhaar",
	"Income Certificate (Tehsildar/SDM)": "income_cert",
	"Caste / Category Certificate": "caste_cert",
	"Previous Year Academic Mark Sheets": "marksheet_prev",
	"College Bonafide Certificate": "bonafide_cert",
	"Bank Passbook (Aadhaar Seeded)": "bank_npci_dbt",
	"Passport Size Photographs": "photos",
	"Current Year College Fee Receipt": "fee_receipt",
};
const STATUSES = new Set(["pending", "in_progress", "ready"]);

function read(storage, key) {
	try { return JSON.parse(storage.getItem(key) || "null"); } catch { return null; }
}

/** Ticks made on Resources before the two lists were joined still count. */
export function loadPapers() {
	let storage;
	try { storage = globalThis.localStorage; } catch { return {}; }
	if (!storage) return {};
	const saved = read(storage, KEY), old = read(storage, OLD_KEY);
	const papers = saved && typeof saved === "object" && !Array.isArray(saved)
		? Object.fromEntries(Object.entries(saved).filter(([, status]) => STATUSES.has(status))) : {};
	for (const name of Array.isArray(old) ? old : []) {
		const id = OLD_NAMES[name];
		if (id && !papers[id]) papers[id] = "ready";
	}
	return papers;
}

export function savePapers(papers) {
	try {
		localStorage.setItem(KEY, JSON.stringify(papers));
		localStorage.removeItem(OLD_KEY);
	} catch { /* The list still works when the browser blocks storage. */ }
}
