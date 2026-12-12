import { asc, count, eq } from "drizzle-orm";
import * as t from "../db/schema";
import { serverVersion } from "../version";
import { impl } from "./impl";
import { projectId } from "./threads";

export const site = {
  /** Before set-up, a local server shows the repository's project name, from project.json (ADR-025). */
  check: impl.site.check.handler(async ({ context: { db, config, local } }) => {
    const accounts = db.select({ n: count() }).from(t.user).get()?.n ?? 0;
    const project = db.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, projectId)).get();
    const urls = db.select({ url: t.projectUrl.url }).from(t.projectUrl).orderBy(asc(t.projectUrl.id)).all();
    const needsSetup = accounts === 0;
    return {
      server: "wild-thread" as const,
      version: serverVersion,
      mode: config.mode,
      projectName: needsSetup ? ((await local?.projectNameBeforeSetUp()) ?? null) : (project?.name ?? null),
      needsSetup,
      siteUrls: urls.map((row) => row.url),
    };
  }),
};
