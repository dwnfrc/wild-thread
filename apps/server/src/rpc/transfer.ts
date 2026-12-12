import { type ExportFile, exportFormat } from "@wild-thread/contract";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import { ownerOnly } from "./access";
import { impl } from "./impl";
import { importThreads, readImportFile } from "./import";
import { renderMarkdown } from "./markdown";
import { findThreads, projectId, toThread } from "./threads";

/** Threads under the comment list's filter, grouped by page and oldest first, so that a reader can follow along. */
const exported = (db: Db, filter: { status: "open" | "resolved" | "all"; pagePath?: string }) =>
  findThreads(db, { ...filter, order: "page" }).map(({ row, comments }) => toThread(row, comments));

export const transfer = {
  exportMarkdown: impl.transfer.exportMarkdown.use(ownerOnly).handler(({ input, context: { db } }) => ({
    markdown: renderMarkdown(exported(db, input), input.locale, input.timeZone),
  })),

  exportJson: impl.transfer.exportJson.use(ownerOnly).handler(({ input, context: { db, now } }) => {
    const project = db.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, projectId)).get();
    if (!project) throw new Error("transfer.exportJson: the project row is missing");
    const json: ExportFile = {
      format: exportFormat,
      exportedAt: now().toISOString(),
      project: { name: project.name },
      threads: exported(db, input).map((thread) => ({
        id: thread.id,
        pagePath: thread.pagePath,
        anchor: thread.anchor,
        pageVersion: thread.pageVersion,
        status: thread.status,
        resolvedBy: thread.resolvedBy?.name ?? null,
        resolvedAt: thread.resolvedAt,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        comments: thread.comments.map(({ id, authorName, body, createdAt }) => ({ id, authorName, body, createdAt })),
      })),
    };
    return { json };
  }),

  /** The local mode writes the import as files, which every PC then reads (ADR-025). */
  importJson: impl.transfer.importJson.use(ownerOnly).handler(async ({ input, context: { db, local, user, now } }) => {
    const file = await readImportFile(input.file);
    if (local) return local.importFile(file, user.name, now());
    return importThreads(db, file, { id: user.id, name: user.name }, now());
  }),
};
