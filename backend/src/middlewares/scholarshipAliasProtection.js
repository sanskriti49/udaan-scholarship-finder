import { apiLimiter } from "./rateLimiterMiddleware.js";

export function protectScholarshipAlias(app) {
	app.use("/scholarships", apiLimiter);
}
