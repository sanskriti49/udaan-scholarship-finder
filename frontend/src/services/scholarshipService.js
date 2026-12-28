import api from "./api";
import { createTitleTranslator, withTranslationRetry } from "../utils/translator";

export const translateScholarshipTitle = createTitleTranslator(withTranslationRetry(async ({ scholarshipId, ...languages }, signal) => {
	const response = await api.post(`/scholarships/${encodeURIComponent(scholarshipId)}/translate`, languages, { signal, timeout: 12000 });
	if (!response.data?.success) throw new Error("Translation is unavailable. Please try again.");
	return response.data.data;
}));

export const getScholarships = async (params = {}, options = {}) => {
	const { personalized = false, ...requestOptions } = options;
	const response = personalized
		? await api.post("/scholarships/discover", {}, { ...requestOptions, params, readOnly: true })
		: await api.get("/scholarships", { ...requestOptions, params });
	return response.data;
};

export const getScholarshipById = async (id) => {
	const response = await api.get(`/scholarships/${id}`);
	return response.data;
};

export const evaluateProfile = async (profileData) => {
	const response = await api.post("/scholarships/evaluate", profileData);
	return response.data;
};

export const getScholarshipHistory = async (id, options = {}) => {
	const response = await api.get(`/scholarships/${encodeURIComponent(id)}/history`, options);
	return response.data;
};

export const getScholarshipEvidence = async (id, options = {}) => {
	const response = await api.get(`/scholarships/${encodeURIComponent(id)}/evidence`, options);
	return response.data;
};

export const replayScholarshipEligibility = async (id, payload, options = {}) => {
	const response = await api.post(`/scholarships/${encodeURIComponent(id)}/replay`, payload, options);
	return response.data;
};

export const getScholarshipSuggestions = async (q) => {
	if (!q || !q.trim()) return { success: true, count: 0, data: [] };
	const response = await api.get("/scholarships/suggestions", {
		params: { q: q.trim() },
	});
	return response.data;
};

export const getUserProfile = async () => {
	const response = await api.get("/user/profile");
	return response.data;
};

export const updateUserProfile = async (profileData) => {
	const response = await api.put("/user/profile", profileData);
	return response.data;
};

export const getBookmarks = async (options = {}) => {
	const response = await api.get("/bookmarks", options);
	return response.data;
};

export const toggleBookmark = async (scholarshipId) => {
	const response = await api.post(`/bookmarks/${scholarshipId}`);
	return response.data;
};

export const saveBookmark = async (scholarshipId) => {
	const response = await api.put(`/bookmarks/${encodeURIComponent(scholarshipId)}`);
	return response.data;
};

export const removeBookmark = async (scholarshipId) => {
	const response = await api.delete(`/bookmarks/${scholarshipId}`);
	return response.data;
};
