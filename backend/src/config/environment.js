/** Render sets RENDER on every service, so a missing NODE_ENV there never switches on development shortcuts. */
export const isProduction = (env = process.env) => env.NODE_ENV === "production" || Boolean(env.RENDER);
/** FRONTEND_URL may list several allowed origins. Links go to the first one. */
export const frontendAddress = () => (process.env.FRONTEND_URL || (isProduction() ? "https://udaan-scholarships.vercel.app" : "http://localhost:5173")).split(",")[0].trim().replace(/\/+$/, "");
