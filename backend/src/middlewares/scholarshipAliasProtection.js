import { apiLimiter } from "./rateLimiterMiddleware.js";

/** The older addresses without /api reach the same routes, so they share the same allowance. */
export const ALIASES = ["/auth", "/scholarships", "/notifications", "/verify", "/user/profile", "/bookmarks"];

export function protectScholarshipAlias(app) {
	app.use(ALIASES, apiLimiter);
}
