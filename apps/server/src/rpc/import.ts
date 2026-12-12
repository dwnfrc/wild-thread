// transfer.importJson's rules (design-spec 6.5): match threads by ID, never delete, add only unknown comments.
import { ImportFile } from "@wild-thread/contract";
import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import { apiError } from "./errors";
import { projectId } from "./threads";

/** Reads the uploaded file; anything that is not an ImportFile is INVALID_IMPORT_FILE. */
export async function readImportFile(file: File): Promise<ImportFile> {
  // Editors on Windows may save JSON with a byte order mark, which JSON.parse rejects.
  const text = (await file.text()).replace(/^\uFEFF/, "");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw apiError("INVALID_IMPORT_FILE", `not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = ImportFile.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const where = first ? `${first.path.join(".")}: ${first.message}` : "unknown";
    throw apiError("INVALID_IMPORT_FILE", `not a wild-thread/v1 import file (${where})`);
  }
  return parsed.data;
}

export type ImportResult = { added: number; updated: number };

export type FreshComment = { id: string; authorName: string; body: string; createdAt: Date };

/**
 * The comments of a file's thread that are new here, with an ID, a name and a time filled in. A comment whose ID is
 * in `known` (anywhere on the server, or earlier in the file) is already here; one without an ID is always new.
 * Adds the IDs it returns to `known`.
 */
export function freshComments(
  entry: ImportFile["threads"][number],
  known: Set<string>,
  ownerName: string,
  at: Date,
): FreshComment[] {
  const fresh: FreshComment[] = [];
  for (const c of entry.comments) {
    if (c.id && known.has(c.id)) continue;
    const id = c.id ?? Bun.randomUUIDv7("hex", at);
    known.add(id);
    fresh.push({
      id,
      authorName: c.authorName ?? ownerName,
      body: c.body,
      createdAt: c.createdAt ? new Date(c.createdAt) : at,
    });
  }
  return fresh;
}

/**
 * Applies a file in one transaction, so a failure leaves the server as it was (design-spec 6.3). `added` counts
 * threads created; `updated` counts existing threads whose state changed or that gained comments.
 */
export function importThreads(db: Db, file: ImportFile, owner: { id: string; name: string }, at: Date): ImportResult {
  const listed = file.threads.flatMap((thread) => thread.comments.flatMap((c) => (c.id ? [c.id] : [])));
  return db.transaction((tx) => {
    const known = new Set<string>();
    // In chunks, to stay under SQLite's limit on bound parameters for a 5MB file full of comments.
    for (let i = 0; i < listed.length; i += 500) {
      const rows = tx
        .select({ id: t.comment.id })
        .from(t.comment)
        .where(inArray(t.comment.id, listed.slice(i, i + 500)))
        .all();
      for (const row of rows) known.add(row.id);
    }
    const resolvedFields = (status: "open" | "resolved") =>
      status === "resolved"
        ? { resolvedBy: owner.id, resolvedByName: owner.name, resolvedAt: at }
        : { resolvedBy: null, resolvedByName: null, resolvedAt: null };

    // Sets, so that a thread listed twice in a file counts once, as added if this import created it.
    const added = new Set<string>();
    const updated = new Set<string>();
    for (const entry of file.threads) {
      const fresh = freshComments(entry, known, owner.name, at);
      const insertComments = (threadId: string) => {
        for (const c of fresh)
          tx.insert(t.comment)
            .values({ ...c, threadId, userId: null })
            .run();
      };

      const existing = tx.select({ status: t.thread.status }).from(t.thread).where(eq(t.thread.id, entry.id)).get();
      if (existing) {
        const statusChanged = existing.status !== entry.status;
        if (!statusChanged && fresh.length === 0) continue;
        insertComments(entry.id);
        tx.update(t.thread)
          .set({ ...(statusChanged ? { status: entry.status, ...resolvedFields(entry.status) } : {}), updatedAt: at })
          .where(eq(t.thread.id, entry.id))
          .run();
        if (!added.has(entry.id)) updated.add(entry.id);
        continue;
      }

      const [first] = fresh;
      if (!first) {
        throw apiError("INVALID_IMPORT_FILE", `thread ${entry.id} is new here but has no comment to create it with`);
      }
      tx.insert(t.thread)
        .values({
          id: entry.id,
          projectId,
          pagePath: entry.pagePath,
          anchorVersion: entry.anchor.version,
          firstCommentId: first.id,
          anchorKind: entry.anchor.kind,
          anchorSelector: entry.anchor.selector,
          anchorText: entry.anchor.text,
          anchorPrefix: entry.anchor.prefix,
          anchorSuffix: entry.anchor.suffix,
          pageVersion: entry.pageVersion ?? null,
          status: entry.status,
          ...resolvedFields(entry.status),
          anchorStatus: "unchecked",
          createdBy: null,
          createdAt: first.createdAt,
          updatedAt: at,
        })
        .run();
      insertComments(entry.id);
      added.add(entry.id);
    }
    return { added: added.size, updated: updated.size };
  });
}
