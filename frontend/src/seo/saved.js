/** The copy of a scholarship stored inside its own page when the site was built, so it opens while the server wakes up. */
export function builtScholarship(slug, root = globalThis.document) {
	try {
		const data = JSON.parse(root?.getElementById("udaan-scholarship")?.textContent || "null");
		return data?.scholarship && [data.scholarship.slug, data.scholarship._id].includes(slug) ? data : null;
	} catch { return null; }
}
