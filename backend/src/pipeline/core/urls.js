
const PLACEHOLDER_PATHS = [
	/^\/null\/?$/i,
	/^\/undefined\/?$/i,
	/\/not_available\.pdf$/i,
	/\/api\/schemes\/?$/i,
	/^\/?$/,
];

export function cleanPortalUrl(raw) {
	if (!raw || typeof raw !== "string") return "";
	try {
		const parsed = new URL(raw);
		if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) return "";
		if (/^(?:www\.)?myscheme\.gov\.in$/i.test(parsed.hostname) && parsed.pathname === "/api/apisetu/schemes" && /^[a-z0-9-]+$/i.test(parsed.searchParams.get("slug") || "")) {
			parsed.pathname = `/schemes/${parsed.searchParams.get("slug")}`;
			parsed.search = "";
			return parsed.toString();
		}
		return parsed.toString();
	} catch {
		return "";
	}
}

export function hostMatches(hostname, allowedDomains = []) {
	const host = String(hostname || "").toLowerCase();
	return allowedDomains.some((domain) => {
		const d = domain.toLowerCase();
		return host === d || host.endsWith(`.${d}`);
	});
}

export function canonicalizeUrl(raw, base, { preserveHash = false } = {}) {
	if (!raw || typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed || /^(javascript|mailto|tel|data):/i.test(trimmed) || trimmed === "#") return null;
	try {
		const url = new URL(trimmed.replace(/ /g, "%20"), base);
		if (url.protocol !== "https:" && url.protocol !== "http:") return null;
		if (url.username || url.password) return null;
		if (!preserveHash) url.hash = "";
		return url.toString();
	} catch {
		return null;
	}
}

export function validateOfficialUrl(raw, allowedDomains, { base, allowRoot = false, preserveHash = false } = {}) {
	const url = canonicalizeUrl(raw, base, { preserveHash });
	if (!url) return { ok: false, reason: "unparseable_url" };
	const parsed = new URL(url);
	if (!hostMatches(parsed.hostname, allowedDomains)) {
		return { ok: false, reason: "domain_not_allowed", url };
	}
	const placeholders = allowRoot ? PLACEHOLDER_PATHS.slice(0, 4) : PLACEHOLDER_PATHS;
	if (placeholders.some((re) => re.test(parsed.pathname))) {
		return { ok: false, reason: "placeholder_url", url };
	}
	return { ok: true, url };
}
