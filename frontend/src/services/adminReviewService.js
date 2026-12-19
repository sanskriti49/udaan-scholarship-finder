import api from "./api.js";

export async function getCrawlerStatus(options = {}) {
	const response = await api.get("/scholarships/crawler/status", options);
	return response.data;
}

export async function runIngestionPipeline(sourceId = null) {
	const response = await api.post("/scholarships/crawler/run", sourceId ? { sourceId } : {});
	return response.data;
}

export async function listIngestionIssues(params = {}, options = {}) {
	const response = await api.get("/scholarships/crawler/issues", { ...options, params });
	return response.data;
}

export async function getIngestionIssueDetail(issueId, options = {}) {
	const response = await api.get(`/scholarships/crawler/issues/${encodeURIComponent(issueId)}`, options);
	return response.data;
}

export async function approveIngestionIssue(issueId, payload) {
	const response = await api.post(`/scholarships/crawler/issues/${encodeURIComponent(issueId)}/approve`, payload);
	return response.data;
}

export async function rejectIngestionIssue(issueId, payload) {
	const response = await api.post(`/scholarships/crawler/issues/${encodeURIComponent(issueId)}/reject`, payload);
	return response.data;
}

export async function holdIngestionIssue(issueId, payload) {
	const response = await api.post(`/scholarships/crawler/issues/${encodeURIComponent(issueId)}/hold`, payload);
	return response.data;
}

export async function verifyIssueEvidence(issueId, payload) {
	const response = await api.post(`/scholarships/crawler/issues/${encodeURIComponent(issueId)}/verify-evidence`, payload);
	return response.data;
}

export async function previewAdminRuleTree(payload) {
	const response = await api.post("/scholarships/evaluate-tree", payload);
	return response.data;
}
