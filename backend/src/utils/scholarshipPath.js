/** Where a scholarship opens on Udaan. */
export function scholarshipPath(scholarship) {
	const key = scholarship?.slug || scholarship?._id || scholarship?.id;
	return key ? `/scholarships/${encodeURIComponent(String(key))}` : "/scholarships";
}
