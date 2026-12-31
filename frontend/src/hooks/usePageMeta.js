import { useEffect, useLayoutEffect } from "react";
import { headTags } from "../seo/head.js";
import { DEFAULT_SITE_URL } from "../seo/pages.js";

const SITE_URL = (import.meta.env.VITE_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, "");

function applyMeta(meta) {
	document.title = meta.title;
	document.head.querySelectorAll("[data-seo]").forEach((tag) => tag.remove());
	for (const [name, attributes, text] of headTags(meta, SITE_URL)) {
		const tag = document.createElement(name);
		for (const [key, value] of Object.entries(attributes)) tag.setAttribute(key, value);
		if (text) tag.textContent = text;
		tag.setAttribute("data-seo", "");
		document.head.append(tag);
	}
}

/** For a page that knows its own title once its content has loaded. */
export function usePageMeta(meta) {
	const key = meta ? JSON.stringify(meta) : null;
	useEffect(() => { if (key) applyMeta(JSON.parse(key)); }, [key]);
}

/** For the router. It runs before the page's own effects, so a page can still say something more exact. */
export function useRouteMeta(meta) {
	const key = meta ? JSON.stringify(meta) : null;
	useLayoutEffect(() => { if (key) applyMeta(JSON.parse(key)); }, [key]);
}
