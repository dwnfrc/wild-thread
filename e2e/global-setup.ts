// Signs each demo person in once before the specs run (e2e/sessions.ts). Old sessions are removed first, so that a run
// on the local mode or on a server not set up yet finds none.
import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "@playwright/test";
import { people, sessionFile, type Who } from "./sessions";

const admin = `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`;
const hostSite = `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`;
const password = process.env.SEED_PASSWORD || "wild-thread-demo";

export default async function globalSetup(): Promise<void> {
  rmSync(dirname(sessionFile("owner")), { recursive: true, force: true });
  const res = await fetch(`${admin}/rpc/site/check`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: hostSite },
    body: JSON.stringify({ json: {} }),
  });
  const site = ((await res.json()) as { json: { mode: "shared" | "local"; needsSetup: boolean } }).json;
  if (site.mode !== "shared" || site.needsSetup) return;

  mkdirSync(dirname(sessionFile("owner")), { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const who of Object.keys(people) as Who[]) {
      const context = await browser.newContext({ locale: "ja-JP" });
      // Nothing may leave this PC: the demo's site URLs include real hosting domains.
      await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
      const page = await context.newPage();
      await page.goto(`${admin}/login`);
      await page.getByLabel("メールアドレス").fill(people[who]);
      await page.getByLabel("パスワード").fill(password);
      await page.getByRole("button", { name: "ログイン" }).click();
      await page.waitForURL(`${admin}/comments`);
      await context.storageState({ path: sessionFile(who) });
      await context.close();
    }
  } finally {
    await browser.close();
  }
}
