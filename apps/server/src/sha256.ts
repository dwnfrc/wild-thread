import { createHash } from "node:crypto";

/** For secrets of 32 random bytes, which need no slow hash: a copy of the database cannot be used in their place. */
export const sha256 = (secret: string) => createHash("sha256").update(secret).digest("hex");
