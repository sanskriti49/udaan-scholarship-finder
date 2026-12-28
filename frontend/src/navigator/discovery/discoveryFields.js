/**
 * The applicant form: its choices, its limits, and its conversion to and from the API.
 * `test/discovery-fields.test.mjs` checks these choices against the backend's own lists.
 */
export const LEVELS = [
	["Class 10", "Up to Class 10"], ["Class 12", "Class 11–12"], ["Diploma", "Diploma or ITI"],
	["UG", "Undergraduate"], ["PG", "Postgraduate"], ["PhD", "PhD or research"],
];
export const STREAMS = [
	["Engineering", "Engineering or technology"], ["Medical", "Medicine, dental or nursing"], ["Ayush", "Ayush"], ["Pharmacy", "Pharmacy"],
	["Architecture", "Architecture"], ["Design", "Design"], ["Computer Applications", "Computer applications"], ["Management", "Management"],
	["Agriculture", "Agriculture or veterinary"], ["Law", "Law"], ["Education", "Education or teaching"], ["Science", "Science"],
	["Commerce", "Commerce"], ["Arts", "Arts or humanities"], ["Other", "Another course"],
];
export const CATEGORIES = [["General", "General"], ["OBC", "OBC"], ["SC", "SC"], ["ST", "ST"], ["EWS", "EWS"]];
export const GENDERS = [["Female", "Female"], ["Male", "Male"], ["Other", "Other"]];
export const COMMUNITIES = [
	["VJNT", "VJNT"], ["SBC", "SBC"], ["SEBC", "SEBC"], ["EBC", "EBC"], ["DNT", "DNT"], ["Navbouddha", "Navbouddha"],
];
export const CIRCUMSTANCES = [
	["farmer", "Farmer family"], ["farm_labourer", "Farm labourer family"], ["construction_worker", "Parent is a registered construction worker"],
	["beedi_cine_mine_worker", "Parent is a beedi, cine or mine worker"], ["weaver", "Weaver family"], ["fisher", "Fishing family"],
	["transport_worker", "Transport worker family"], ["sanitation_worker", "Parent works in sanitation"], ["railway_family", "Railway personnel family"],
	["defence_family", "Defence or ex-service family"], ["police_martyr", "Parent in police, killed on duty"], ["freedom_fighter", "Child of a freedom fighter"],
	["orphan_or_parent_loss", "Orphan, or parent died or critically ill"], ["hiv_leprosy", "Affected by HIV or leprosy"], ["transgender", "Transgender, with a certificate"],
	["national_exam", "Qualified in GATE, GPAT or CEED"], ["iti_trainee", "ITI or vocational trainee"], ["sainik_school", "Sainik School student"],
	["junior_technical_school", "Junior technical school student"], ["sanskrit_student", "Studying Sanskrit"],
	["inclusive_education", "Special needs, in inclusive schooling"], ["arya_vysya", "Arya Vysya community"], ["brahmin", "Brahmin community"],
];
export const YES_NO = [["yes", "Yes"], ["no", "No"]];
export const YEARS = Array.from({ length: 7 }, (_, index) => [String(index + 1), `Year ${index + 1}`]);

export const EMPTY_FORM = Object.freeze({
	educationLevel: "", stream: "", studyYear: "", state: "", gender: "", casteCategory: "", familyIncome: "", percentage: "", cgpa: "", age: "",
	hasDisability: "", isMinority: "", communities: [], circumstances: [], circumstancesComplete: false,
});
export const FIELD_LABELS = {
	educationLevel: "Education level", stream: "Course", studyYear: "Year of study", state: "Home state", gender: "Gender", casteCategory: "Category",
	familyIncome: "Family income", percentage: "Last exam marks", cgpa: "CGPA", age: "Age", hasDisability: "Disability", isMinority: "Minority community",
	communities: "Community", circumstances: "Circumstances",
};
const NUMBERS = {
	familyIncome: { min: 0, max: 1e10, message: "Enter yearly income in rupees, such as 250000." },
	percentage: { min: 0, max: 100, message: "Enter marks between 0 and 100." },
	cgpa: { min: 0, max: 10, message: "Enter a CGPA between 0 and 10." },
	age: { min: 3, max: 100, whole: true, message: "Enter your age in years." },
	studyYear: { min: 1, max: 7, whole: true, message: "Choose your year of study." },
};
const CHOICES = { educationLevel: LEVELS, stream: STREAMS, gender: GENDERS, casteCategory: CATEGORIES, communities: COMMUNITIES, circumstances: CIRCUMSTANCES };
const allowed = (field, value) => CHOICES[field].some(([key]) => key === value);
const blank = (value) => value === undefined || value === null || String(value).trim() === "";
const readNumber = (value) => Number(String(value).replace(/[₹,\s]/g, ""));

/** Problems worth stopping for, keyed by field. Blank fields are always acceptable. */
export function formErrors(form) {
	const errors = {};
	for (const [field, rule] of Object.entries(NUMBERS)) {
		if (blank(form[field])) continue;
		const value = readNumber(form[field]);
		if (!Number.isFinite(value) || value < rule.min || value > rule.max || (rule.whole && !Number.isInteger(value))) errors[field] = rule.message;
	}
	return errors;
}

/** Only answers the applicant gave are sent, so a blank is never mistaken for a "no". */
export function toApplicant(form) {
	const applicant = {};
	for (const field of ["educationLevel", "stream", "state", "gender", "casteCategory"]) if (!blank(form[field])) applicant[field] = form[field];
	for (const field of Object.keys(NUMBERS)) if (!blank(form[field])) applicant[field] = readNumber(form[field]);
	for (const field of ["hasDisability", "isMinority"]) if (form[field] === "yes" || form[field] === "no") applicant[field] = form[field] === "yes";
	for (const field of ["communities", "circumstances"]) if (form[field]?.length) applicant[field] = [...form[field]];
	if (form.circumstancesComplete) applicant.circumstancesComplete = true;
	return applicant;
}

const yesNo = (value) => (value === true ? "yes" : value === false ? "no" : "");
const text = (value) => (blank(value) ? "" : String(value));
/** A stored number outside its possible range is a recording mistake, so it is left for the applicant to fill in. */
const stored = (field, value) => {
	const number = blank(value) ? NaN : readNumber(value);
	return number >= NUMBERS[field].min && number <= NUMBERS[field].max ? text(value) : "";
};

/** Accepts a search's applicant or a saved profile, including the profile's older field names. */
export function fromApplicant(source, isState = () => true) {
	const value = source ?? {};
	const level = value.educationLevel, category = value.casteCategory ?? value.caste_category;
	const rawStream = value.stream || value.courseStream;
	const stream = { Technology: "Engineering", Humanities: "Arts" }[rawStream] ?? rawStream;
	return {
		...EMPTY_FORM,
		educationLevel: allowed("educationLevel", level) ? level : "",
		stream: allowed("stream", stream) ? stream : "",
		state: value.state && isState(value.state) ? value.state : "",
		gender: allowed("gender", value.gender) ? value.gender : "",
		casteCategory: allowed("casteCategory", category) ? category : "",
		familyIncome: stored("familyIncome", value.familyIncome ?? value.income), percentage: stored("percentage", value.percentage), cgpa: stored("cgpa", value.cgpa), age: stored("age", value.age), studyYear: stored("studyYear", value.studyYear),
		hasDisability: yesNo(value.hasDisability), isMinority: yesNo(value.isMinority),
		communities: (value.communities ?? []).filter((item) => allowed("communities", item)),
		circumstances: (value.circumstances ?? []).filter((item) => allowed("circumstances", item)),
		circumstancesComplete: value.circumstancesComplete === true,
	};
}

/** Adds saved answers only where the form is blank and the student has not touched the field. */
export const fillFromProfile = (form, saved, edited = new Set()) => Object.fromEntries(Object.entries(form).map(([field, value]) => [field, edited.has(field) || (Array.isArray(value) ? value.length : value !== "" && value !== false) ? value : saved[field]]));

/** Fields a saved profile can hold. Blank answers are left out so saving never erases one. */
export function toProfile(form) {
	return Object.fromEntries(Object.entries(toApplicant(form)).filter(([field]) => !["age", "circumstancesComplete"].includes(field)));
}

const labelFor = (choices, value) => choices.find(([key]) => key === value)?.[1] ?? value;
export function describeField(field, value) {
	if (field === "familyIncome") return `₹${Number(value).toLocaleString("en-IN")} a year`;
	if (field === "percentage") return `${value}%`;
	if (field === "cgpa") return `CGPA ${value}`;
	if (field === "age") return `Age ${value}`;
	if (field === "studyYear") return `Year ${value}`;
	if (field === "hasDisability") return value ? "Has a disability" : "No disability";
	if (field === "isMinority") return value ? "Minority community" : "Not from a minority community";
	if (Array.isArray(value)) return value.map((item) => labelFor(CHOICES[field], item)).join(", ");
	return CHOICES[field] ? labelFor(CHOICES[field], value) : String(value);
}
export const describeApplicant = (applicant) =>
	Object.keys(FIELD_LABELS).filter((field) => applicant?.[field] !== undefined && !(Array.isArray(applicant[field]) && !applicant[field].length))
		.map((field) => ({ field, label: FIELD_LABELS[field], value: describeField(field, applicant[field]) }));
export const answered = (form) => Object.keys(toApplicant(form)).filter((field) => field !== "circumstancesComplete").length;
