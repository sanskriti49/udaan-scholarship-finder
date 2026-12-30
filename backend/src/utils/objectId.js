/** Mongoose also accepts any 12-character string as an id, so a short slug would be looked up as the wrong thing. */
export const isObjectId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
