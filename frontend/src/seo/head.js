import { DEFAULT_SITE_URL } from "./pages.js";

const SITE = "Udaan";
/** One line of <head> each: a tag name, its attributes, and any text inside it. */
export function headTags(meta, siteUrl = DEFAULT_SITE_URL) {
	const at = (path) => `${siteUrl}${path === "/" ? "/" : path}`, url = at(meta.path), image = `${siteUrl}/og-image.png`;
	const tags = [
		["meta", { name: "description", content: meta.description }],
		["meta", { property: "og:site_name", content: SITE }],
		["meta", { property: "og:type", content: meta.type || "website" }],
		["meta", { property: "og:locale", content: "en_IN" }],
		["meta", { property: "og:title", content: meta.title }],
		["meta", { property: "og:description", content: meta.description }],
		["meta", { property: "og:image", content: image }],
		["meta", { property: "og:image:width", content: "1200" }],
		["meta", { property: "og:image:height", content: "630" }],
		["meta", { property: "og:image:alt", content: "Udaan. Find a scholarship that fits you." }],
		["meta", { name: "twitter:card", content: "summary_large_image" }],
	];
	if (meta.noindex) return [...tags, ["meta", { name: "robots", content: "noindex" }]];
	tags.push(["link", { rel: "canonical", href: url }], ["meta", { property: "og:url", content: url }]);
	const graph = [];
	if (meta.path === "/") graph.push(
		{ "@type": "WebSite", "@id": `${siteUrl}/#website`, name: SITE, alternateName: "Udaan Scholarships", url: `${siteUrl}/`, inLanguage: "en-IN" },
		{ "@type": "Organization", "@id": `${siteUrl}/#organization`, name: SITE, url: `${siteUrl}/`, logo: `${siteUrl}/logo.png` },
	);
	if (meta.trail) graph.push({ "@type": "BreadcrumbList", itemListElement: meta.trail.map(([name, path], index) => ({ "@type": "ListItem", position: index + 1, name, item: at(path) })) });
	if (meta.about) graph.push({ "@type": "WebPage", "@id": url, url, name: meta.title, inLanguage: "en-IN", isPartOf: { "@id": `${siteUrl}/#website` }, mainEntity: meta.about });
	if (graph.length) tags.push(["script", { type: "application/ld+json" }, JSON.stringify({ "@context": "https://schema.org", "@graph": graph })]);
	return tags;
}
