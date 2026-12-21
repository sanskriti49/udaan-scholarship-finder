import { STATE_ALIASES } from "./stateVocabulary.js";

// Spelling aliases only. Subcategories such as OBC-NCL remain distinct because
// treating them as OBC in both directions would weaken recorded requirements.
const aliases = {
	casteCategory: {
		"scheduled caste": "sc", "scheduled castes": "sc",
		"scheduled tribe": "st", "scheduled tribes": "st",
		"other backward class": "obc", "other backward classes": "obc",
		"economically weaker section": "ews", "economically weaker sections": "ews",
		"unreserved": "general", "ur": "general",
	},
	educationLevel: {
		"undergraduate": "ug", "under graduate": "ug",
		"b.tech": "ug", "btech": "ug", "b.e.": "ug", "b.e": "ug",
		"bachelor of technology": "ug", "bachelor of engineering": "ug",
		"postgraduate": "pg", "post graduate": "pg", "ph.d.": "phd", "ph.d": "phd",
	},
	stream: {
		"b.tech": "engineering", "btech": "engineering",
		"b.e.": "engineering", "b.e": "engineering",
		"bachelor of technology": "engineering", "bachelor of engineering": "engineering",
		"engineering & technology": "engineering", "engineering and technology": "engineering",
		"technical degree": "engineering",
	},
};

export function normalizeCriterionValue(field, value) {
	const text = String(value).trim().toLowerCase().replace(/\s+/g, " ");
	const vocabulary = field === "state" ? STATE_ALIASES : aliases[field];
	return vocabulary && Object.hasOwn(vocabulary, text) ? vocabulary[text] : text;
}
