/**
 * Writes a real HTML file for every public page, plus sitemap.xml and robots.txt, once Vite has built the app.
 * Search engines and WhatsApp previews read these files without running the app or waiting for the server to wake.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { loadEnv } from "vite";
import { headTags } from "../src/seo/head.js";
import { DEFAULT_SITE_URL, PAGES, TOPICS, metaForPath, topicMeta, topicPath, topicWorthIndexing } from "../src/seo/pages.js";
import { aboutText, lastDate, requirementLines, scholarshipMeta, scholarshipPath } from "../src/seo/scholarship.js";
import { documentItems } from "../src/utils/evidencePresentation.js";
import { formatGrant } from "../src/utils/formatGrant.js";
import { listingOf } from "../src/utils/listing.js";
import { READY, readyFile } from "../src/utils/readyLists.js";

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// "<" is written as an escape inside JSON, so text from a scholarship can never close the script tag.
const safeJson = (text) => text.replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const VOID = new Set(["meta", "link"]);

export function headHtml(meta, siteUrl) {
	return [`<title>${escapeHtml(meta.title)}</title>`, ...headTags(meta, siteUrl).map(([name, attributes, text]) => {
		const list = Object.entries(attributes).map(([key, value]) => ` ${key}="${escapeHtml(value)}"`).join("");
		return `<${name}${list} data-seo>${VOID.has(name) ? "" : `${safeJson(text ?? "")}</${name}>`}`;
	})].join("\n\t\t");
}

/** Function replacements, because a "$" in a scholarship's text means something to String.replace. */
export function fillPage(shell, { meta, siteUrl, body = "", data = null }) {
	const inside = data ? `<script type="application/json" id="udaan-scholarship">${safeJson(JSON.stringify(data))}</script>` : "";
	return shell
		.replace(/<title>[\s\S]*?<\/title>/, () => headHtml(meta, siteUrl))
		.replace('<div id="root"></div>', () => `<div id="root">${body}</div>${inside}`);
}

const main = (content) => `<main style="max-width:44rem;margin:0 auto;padding:2rem 1.25rem;line-height:1.6">${content}</main>`;
const link = (path, text) => `<a href="${escapeHtml(path)}">${escapeHtml(text)}</a>`;
const list = (items) => `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;
const summaryLine = (item) => `${link(scholarshipPath(item), listingOf(item).title)}${listingOf(item).provider ? ` (${escapeHtml(listingOf(item).provider)})` : ""}`;

export function scholarshipBody(scholarship) {
	const listing = listingOf(scholarship), grant = formatGrant(scholarship.amount), date = lastDate(scholarship);
	const rules = scholarship.ruleTree ? [] : requirementLines(scholarship, listing), papers = documentItems(scholarship);
	return main([
		`<p>${link("/scholarships", "Scholarships")}</p>`,
		`<h1>${escapeHtml(listing.title)}</h1>`,
		listing.provider && `<p>${escapeHtml(listing.provider)}</p>`,
		`<p>${grant.isUnpublished ? "" : `What you get: ${escapeHtml([grant.main, grant.period].filter(Boolean).join(" "))}<br>`}Last date: ${escapeHtml(date || "Not announced")}</p>`,
		`<h2>About this scholarship</h2><p>${escapeHtml(aboutText(scholarship, listing))}</p>`,
		rules.length > 0 && `<h2>Who can apply</h2>${list(rules.map((rule) => escapeHtml(`${rule.name}: ${rule.text}`)))}`,
		papers.length > 0 && `<h2>Papers you’ll need</h2>${list(papers.map((paper) => escapeHtml(paper.name)))}`,
		listing.action && `<p><a href="${escapeHtml(listing.action.url)}" rel="noopener">Official website</a></p>`,
	].filter(Boolean).join(""));
}

const listBody = (title, intro, items) => main(`<h1>${escapeHtml(title)}</h1><p>${escapeHtml(intro)}</p>${list(items.map(summaryLine))}`);

/** Only what the page shows. The rest of the record would make every file heavier for nothing. */
const FIELDS = ["_id", "slug", "title", "organization", "state", "level", "category", "description", "summary", "amount", "deadline", "status", "sourceUrl", "applicationLink", "rules", "ruleTree", "requiredDocuments", "listing"];
const pageCopy = (scholarship) => Object.fromEntries(FIELDS.filter((key) => scholarship[key] !== undefined).map((key) => [key, scholarship[key]]));

export function sitemapXml(entries, siteUrl) {
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.map(({ path, changed }) => {
		const date = changed ? new Date(changed) : null;
		return `\t<url><loc>${escapeHtml(siteUrl + path)}</loc>${date && !Number.isNaN(date.getTime()) ? `<lastmod>${date.toISOString().slice(0, 10)}</lastmod>` : ""}</url>`;
	}).join("\n")}\n</urlset>\n`;
}

/** A reader that waits for a sleeping server, within one time limit shared by the whole build. */
export function createReader(apiUrl, { fetchImpl = fetch, budgetMs = 180000, pauseMs = 5000, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
	const until = now() + budgetMs;
	return async (query) => {
		for (;;) {
			let problem;
			try {
				const response = await fetchImpl(`${apiUrl}/scholarships?${new URLSearchParams(query)}`, { signal: AbortSignal.timeout(30000) });
				if (response.ok) {
					const body = await response.json();
					if (Array.isArray(body?.data)) return body;
					throw new Error("the list had an unexpected shape");
				}
				problem = `HTTP ${response.status}`;
				if (response.status < 500 && response.status !== 429) throw Object.assign(new Error(problem), { final: true });
			} catch (error) {
				if (error.final) throw error;
				problem = error.message;
			}
			if (now() + pauseMs >= until) throw new Error(problem);
			await wait(pauseMs);
		}
	};
}

export async function readCatalogue(read) {
	const all = [];
	for (let page = 1; ; page++) {
		const body = await read({ status: "all", limit: "100", page: String(page) });
		all.push(...body.data);
		if (page >= (body.totalPages || 1) || !body.data.length) break;
	}
	return [...new Map(all.filter((item) => item.slug && item.title).map((item) => [item.slug, item])).values()];
}

/** `files` maps a path inside dist to its text. Nothing is written here, so it can be tested without a build. */
export function buildFiles(shell, { siteUrl = DEFAULT_SITE_URL, scholarships = [], topics = new Map(), lists = [], savedAt = new Date().toISOString() } = {}) {
	const files = new Map(), entries = [];
	const file = (path) => path === "/" ? "index.html" : `${path.slice(1)}/index.html`;
	const add = (path, options, changed) => { files.set(file(path), fillPage(shell, { siteUrl, ...options })); entries.push({ path, changed }); };

	for (const path of Object.keys(PAGES)) {
		const meta = metaForPath(path);
		add(path, { meta, body: path === "/scholarships" && scholarships.length ? listBody("Scholarships in India", PAGES[path].description, scholarships) : "" });
	}
	for (const topic of TOPICS) {
		const items = topics.get(topic.slug) ?? [], meta = topicMeta(topic);
		if (topicWorthIndexing(topic, items)) add(topicPath(topic), { meta, body: listBody(`Scholarships for ${topic.name}`, topic.intro, items) });
	}
	for (const scholarship of scholarships) {
		add(scholarshipPath(scholarship), { meta: scholarshipMeta(scholarship), body: scholarshipBody(scholarship), data: { savedAt, scholarship: pageCopy(scholarship) } }, scholarship.freshness?.lastChangedAt || scholarship.createdAt);
	}
	for (const [query, result] of lists) files.set(readyFile(query), JSON.stringify({ savedAt, result }));
	// Every other address opens this one. It names no canonical page, so it cannot pass itself off as the home page.
	files.set("app.html", shell);
	files.set("sitemap.xml", sitemapXml(entries, siteUrl));
	files.set("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${siteUrl}/sitemap.xml\n`);
	return files;
}

const apiAddress = (value) => {
	const clean = (value || "").trim().replace(/\/+$/, "");
	if (!/^https?:\/\//.test(clean) || /^https?:\/\/(?:localhost|127\.|\[::1\])/.test(clean) && !process.env.PRERENDER_LOCAL) return null;
	return clean.endsWith("/api") ? clean : `${clean}/api`;
};

export default function prerender() {
	let config;
	return {
		name: "udaan-prerender",
		apply: "build",
		configResolved(resolved) { config = resolved; },
		async closeBundle(error) {
			if (error) return;
			const out = resolve(config.root, config.build.outDir), env = loadEnv(config.mode, config.root, "VITE_");
			const siteUrl = (env.VITE_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, ""), api = apiAddress(env.VITE_API_URL);
			let shell = await readFile(join(out, "index.html"), "utf8");
			if (env.VITE_GOOGLE_SITE_VERIFICATION) shell = shell.replace("</head>", () => `\t<meta name="google-site-verification" content="${escapeHtml(env.VITE_GOOGLE_SITE_VERIFICATION)}" />\n\t</head>`);

			let scholarships = [];
			const topics = new Map(), lists = [];
			if (!api) config.logger.info("No public VITE_API_URL, so only the fixed pages were written.");
			else try {
				const read = createReader(api);
				scholarships = await readCatalogue(read);
				for (const topic of TOPICS) topics.set(topic.slug, (await read({ ...topic.query, status: "active", limit: "24" })).data.filter((item) => item.slug));
				// Four at a time, so a small server is not rushed.
				for (let at = 0; at < READY.length; at += 4) lists.push(...(await Promise.all(READY.slice(at, at + 4).map(async (query) => [query, await read(query)]))).filter(([, result]) => result.success && result.data.length));
			} catch (problem) {
				// The app still works without these files, so a sleeping server must not stop a deploy.
				config.logger.warn(`Scholarship pages were not all written: ${problem.message}. Deploy again once the server is awake.`);
			}
			const files = buildFiles(shell, { siteUrl, scholarships, topics, lists });
			for (const [name, text] of files) {
				const target = join(out, name);
				await mkdir(dirname(target), { recursive: true });
				await writeFile(target, text);
			}
			config.logger.info(`Wrote ${files.size} files for search engines, ${scholarships.length} of them scholarships and ${lists.length} ready lists.`);
		},
	};
}
