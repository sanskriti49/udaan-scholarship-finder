/** Colours and type from the website, with fonts that every mail app has. */
export const STYLE = { ink: "#173f32", muted: "#526357", line: "#c2cdb5", sage: "#edf1e4", paper: "#fffdf5", yellow: "#ffdc68",
	serif: "Georgia, 'Times New Roman', serif", sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" };
export const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
