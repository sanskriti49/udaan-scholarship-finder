import { up as quarantine } from "./004-quarantine-unverified-samples.js";

export const id="005-quarantine-original-feed-paths";

export async function up(ctx) {return quarantine(ctx);}
