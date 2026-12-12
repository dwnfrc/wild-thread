// Accounts the server creates itself: "参加", "はじめる" and the local owner (ADR-005, ADR-024).
import { generateRandomString } from "better-auth/crypto";

/** Same shape as the IDs Better Auth generates (ADR-022 keeps the library's IDs). */
export const newUserId = () => generateRandomString(32, "a-z", "A-Z", "0-9");

/** The local owner has no password and this address (docs/02-01_system-design-doc.md, section 6). */
export const localOwnerEmail = "owner@local.invalid";
