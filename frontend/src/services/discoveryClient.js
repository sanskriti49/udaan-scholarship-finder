/** Scholarship search client. Searches stream newline-delimited JSON so progress is real. */
export class DiscoveryRequestError extends Error {
	constructor(message, { code = "SEARCH_FAILED", field = null, status = null } = {}) { super(message); this.name = "DiscoveryRequestError"; Object.assign(this, { code, field, status }); }
}
const OFFLINE = "Udaan could not be reached. Check your connection and try again.";
const INCOMPLETE = "The search stopped before it finished. Try again.";
const isSearch = (value) => value && typeof value.status === "string" && (value.status === "needs_details" || ["running", "interrupted"].includes(value.status) || Array.isArray(value.results));

export async function readSearchStream(body, onProgress) {
	const reader = body.getReader(), decoder = new TextDecoder();
	let buffer = "", search = null;
	const handle = (line) => {
		if (!line.trim()) return;
		let event;
		try { event = JSON.parse(line); } catch { throw new DiscoveryRequestError(INCOMPLETE); }
		if (event.type === "progress") onProgress?.(event);
		else if (event.type === "error") throw new DiscoveryRequestError(event.error?.message ?? INCOMPLETE, event.error);
		else if (event.type === "result") search = event.search;
	};
	try {
		for (;;) {
			const { done, value } = await reader.read();
			buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
			const lines = buffer.split("\n");
			buffer = lines.pop();
			lines.forEach(handle);
			if (done) break;
		}
		handle(buffer);
	} finally { reader.releaseLock?.(); }
	if (!isSearch(search)) throw new DiscoveryRequestError(INCOMPLETE);
	return search;
}

export function createDiscoveryClient({ api, baseUrl, token, fetchImpl = (...args) => fetch(...args) }) {
	async function run(path, input, { signal, onProgress } = {}) {
		const auth = token();
		let response;
		try {
			response = await fetchImpl(`${baseUrl()}/navigator/discovery${path}`, { method: "POST", signal, credentials: "include", body: JSON.stringify(input),
				headers: { "Content-Type": "application/json", Accept: "application/x-ndjson", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) } });
		} catch (error) {
			if (signal?.aborted) throw error;
			throw new DiscoveryRequestError(OFFLINE, { code: "OFFLINE" });
		}
		if (!response.ok) {
			const data = await response.json().catch(() => null);
			throw new DiscoveryRequestError(data?.error?.message ?? data?.message ?? (response.status === 429 ? "Too many searches. Wait a few minutes and try again." : "The search could not be completed. Try again in a moment."), { ...data?.error, status: response.status });
		}
		try { return await readSearchStream(response.body, onProgress); }
		catch (error) {
			if (signal?.aborted || error instanceof DiscoveryRequestError) throw error;
			throw new DiscoveryRequestError(INCOMPLETE);
		}
	}
	const read = async (request) => {
		try { return (await request()).data; }
		catch (error) {
			if (error.code === "ERR_CANCELED") throw error;
			throw new DiscoveryRequestError(error.response?.data?.error?.message ?? (error.response ? "This search could not be opened." : OFFLINE), { ...error.response?.data?.error, status: error.response?.status ?? null });
		}
	};
	const at = (id) => `/navigator/discovery/searches/${encodeURIComponent(id)}`;
	return {
		search: (input, options) => run("/searches", input, options),
		refine: (id, input, options) => run(`/searches/${encodeURIComponent(id)}/continue`, input, options),
		list: async (signal) => { const data = await read(() => api.get("/navigator/discovery/searches", { signal, timeout: 8000 })); return Array.isArray(data?.searches) ? data.searches : []; },
		get: async (id, signal) => { const data = await read(() => api.get(at(id), { signal, timeout: 15000 })); if (!isSearch(data?.search)) throw new DiscoveryRequestError("This search could not be opened."); return data.search; },
		remove: (id) => read(() => api.delete(at(id))),
	};
}
