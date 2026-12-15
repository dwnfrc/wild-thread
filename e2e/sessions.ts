// Sign-ins for the E2E specs on the demo data: one per person for the whole run, made in e2e/global-setup.ts and saved
// as Playwright storage states. Sign-ins are ten a minute per address (02-01, section 7), and a run that signed in
// where each spec needs it went over that; only the tests about signing in type a password now.
import { existsSync } from "node:fs";
import { join } from "node:path";

export const people = {
  owner: "kato@example.com",
  member: "sato@example.com",
  guest: "tanaka@client.example.jp",
} as const;
export type Who = keyof typeof people;

const folder = join(process.cwd(), ".cache", "e2e-sessions");
export const sessionFile = (who: Who) => join(folder, `${who}.json`);

/**
 * `who`'s saved admin session, for `storageState`. Undefined where the run has none: the local mode, which has no
 * sign-in, and a server not set up yet.
 */
export function sessionOf(who: Who): string | undefined {
  const file = sessionFile(who);
  return existsSync(file) ? file : undefined;
}
