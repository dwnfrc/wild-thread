// Reads threads with their comments and shapes them as the contract's Thread and ThreadSummary.
import type { Comment, StatusFilter, Thread, ThreadSummary } from "@wild-thread/contract";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import type { Config } from "../config";
import type { Db } from "../db/client";
import * as t from "../db/schema";

/** One server holds one project (02-01, section 6). */
export const projectId = 1;

/**
 * The account a row records as its author or resolver. The local mode records names only, its own included, so that
 * rows written here and rows read from other people's files look alike (ADR-025).
 */
export const actorId = (config: Pick<Config, "mode">, user: { id: string }) =>
  config.mode === "local" ? null : user.id;

export type ThreadRow = typeof t.thread.$inferSelect;
export type CommentRow = typeof t.comment.$inferSelect;

export function toComment(row: CommentRow): Comment {
  return {
    id: row.id,
    authorName: row.authorName,
    authorId: row.userId,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Every path that resolves a thread stores the name with it; a resolved row without one is broken data. */
function resolverName(row: ThreadRow): string {
  if (row.resolvedByName === null) throw new Error(`resolved thread ${row.id} has no resolver name`);
  return row.resolvedByName;
}

function threadFields(row: ThreadRow): Omit<Thread, "comments"> {
  const resolved = row.status === "resolved";
  return {
    id: row.id,
    pagePath: row.pagePath,
    anchor: {
      version: 1,
      kind: row.anchorKind,
      selector: row.anchorSelector,
      text: row.anchorText,
      prefix: row.anchorPrefix,
      suffix: row.anchorSuffix,
    },
    pageVersion: row.pageVersion,
    status: row.status,
    anchorStatus: row.anchorStatus,
    hasScreenshot: row.screenshotPath !== null && row.screenshotPath !== "",
    resolvedBy: resolved ? { id: row.resolvedBy, name: resolverName(row) } : null,
    resolvedAt: resolved && row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Oldest first, but the thread's first comment always leads: imported replies may carry earlier times. */
function orderComments(row: ThreadRow, comments: CommentRow[]): [CommentRow, ...CommentRow[]] {
  const first = comments.find((c) => c.id === row.firstCommentId);
  if (!first) throw new Error(`thread ${row.id} has lost its first comment ${row.firstCommentId}`);
  const rest = comments
    .filter((c) => c !== first)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [first, ...rest];
}

export function toThread(row: ThreadRow, comments: CommentRow[]): Thread {
  return { ...threadFields(row), comments: orderComments(row, comments).map(toComment) };
}

export function toSummary(row: ThreadRow, comments: CommentRow[]): ThreadSummary {
  const [first, ...replies] = orderComments(row, comments);
  return { ...threadFields(row), firstComment: toComment(first), replyCount: replies.length };
}

export type ThreadWithComments = { row: ThreadRow; comments: CommentRow[] };

export type ThreadQuery = {
  status?: StatusFilter;
  pagePath?: string;
  ids?: string[];
  order: "updated" | "page";
};

/**
 * Threads of the project with all their comments. "updated" is newest update first (the comment list); "page" is by
 * page path, then oldest first (exports, the page-side pins).
 */
export function findThreads(db: Db, query: ThreadQuery): ThreadWithComments[] {
  const where: SQL[] = [eq(t.thread.projectId, projectId)];
  if (query.status && query.status !== "all") where.push(eq(t.thread.status, query.status));
  if (query.pagePath !== undefined) where.push(eq(t.thread.pagePath, query.pagePath));
  if (query.ids) where.push(inArray(t.thread.id, query.ids));
  const order =
    query.order === "updated"
      ? [desc(t.thread.updatedAt), desc(t.thread.id)]
      : [asc(t.thread.pagePath), asc(t.thread.createdAt), asc(t.thread.id)];
  const rows = db
    .select()
    .from(t.thread)
    .where(and(...where))
    .orderBy(...order)
    .all();
  if (rows.length === 0) return [];
  const byThread = new Map<string, CommentRow[]>(rows.map((row) => [row.id, []]));
  // In chunks, to stay under SQLite's limit on bound parameters however many threads an import brought in.
  for (let i = 0; i < rows.length; i += 500) {
    const ids = rows.slice(i, i + 500).map((row) => row.id);
    for (const c of db.select().from(t.comment).where(inArray(t.comment.threadId, ids)).all()) {
      byThread.get(c.threadId)?.push(c);
    }
  }
  return rows.map((row) => ({ row, comments: byThread.get(row.id) ?? [] }));
}

export function findThread(db: Db, id: string): ThreadWithComments | null {
  return findThreads(db, { ids: [id], order: "page" })[0] ?? null;
}
