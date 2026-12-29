import { type Anchor, localOriginOf } from "@wild-thread/contract";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import type { Config } from "../config";
import type { Db } from "../db/client";
import * as t from "../db/schema";
import { isWebp, removeScreenshot, saveScreenshot, screenshotPath } from "../screenshots";
import { anyRole, commentRateLimit, ownerOnly, ownerOrMember } from "./access";
import type { AuthUser } from "./context";
import { apiError } from "./errors";
import { impl } from "./impl";
import { findThread, findThreads, projectId, type ThreadWithComments, toComment, toSummary, toThread } from "./threads";

function mustFind(db: Db, id: string): ThreadWithComments {
  const found = findThread(db, id);
  if (!found) throw apiError("THREAD_DELETED", `thread ${id} does not exist`);
  return found;
}

function summaryOf(db: Db, id: string) {
  const { row, comments } = mustFind(db, id);
  return toSummary(row, comments);
}

/**
 * The local mode adds the page's origin to the site URLs, for opening pages from the comment list, when it is an
 * origin of this PC other than the server itself (ADR-024). The site URLs decide nothing else there.
 */
function registerLocalOrigin(db: Db, config: Config, pageOrigin: string, at: Date): void {
  if (config.mode !== "local") return;
  const origin = localOriginOf(pageOrigin);
  if (!origin || origin === config.publicOrigin) return;
  db.insert(t.projectUrl).values({ projectId, url: origin, createdAt: at }).onConflictDoNothing().run();
}

type CreateInput = { pagePath: string; anchor: Anchor; pageVersion: string | null; body: string };

/** The shared mode's thread.create: the thread and its first comment in one transaction. Returns the thread's ID. */
function createInDb(db: Db, input: CreateInput, user: AuthUser, at: Date): string {
  const id = Bun.randomUUIDv7("hex", at);
  const commentId = Bun.randomUUIDv7("hex", at);
  db.transaction((tx) => {
    tx.insert(t.thread)
      .values({
        id,
        projectId,
        pagePath: input.pagePath,
        anchorVersion: input.anchor.version,
        firstCommentId: commentId,
        anchorKind: input.anchor.kind,
        anchorSelector: input.anchor.selector,
        anchorText: input.anchor.text,
        anchorPrefix: input.anchor.prefix,
        anchorSuffix: input.anchor.suffix,
        pageVersion: input.pageVersion,
        status: "open",
        anchorStatus: "unchecked",
        createdBy: user.id,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    tx.insert(t.comment)
      .values({ id: commentId, threadId: id, userId: user.id, authorName: user.name, body: input.body, createdAt: at })
      .run();
  });
  return id;
}

/** Who a reply is from: a person, or an AI agent by its key (/agent/*). */
export type ReplyAuthor = { name: string } & (
  | { userId: string; agentKeyId: null }
  | { userId: null; agentKeyId: number }
);

/** The shared mode's thread.reply. Returns the comment's ID. */
export function replyInDb(
  db: Db,
  input: { threadId: string; body: string },
  { name, userId, agentKeyId }: ReplyAuthor,
  at: Date,
): string {
  const { row } = mustFind(db, input.threadId);
  const id = Bun.randomUUIDv7("hex", at);
  db.transaction((tx) => {
    tx.insert(t.comment)
      .values({ id, threadId: row.id, userId, agentKeyId, authorName: name, body: input.body, createdAt: at })
      .run();
    tx.update(t.thread).set({ updatedAt: at }).where(eq(t.thread.id, row.id)).run();
  });
  return id;
}

export const thread = {
  /** Open threads only: the page shows pins for those (design-spec 6.1). */
  listForPage: impl.thread.listForPage.use(anyRole).handler(({ input, context: { db } }) => ({
    threads: findThreads(db, { status: "open", pagePath: input.pagePath, order: "page" }).map(({ row, comments }) =>
      toThread(row, comments),
    ),
  })),

  list: impl.thread.list.use(anyRole).handler(({ input, context: { db } }) => {
    const threads = findThreads(db, { status: input.status, pagePath: input.pagePath, order: "updated" });
    const counted = findCounts(db, input.pagePath);
    const pages = db
      .selectDistinct({ pagePath: t.thread.pagePath })
      .from(t.thread)
      .where(eq(t.thread.projectId, projectId))
      .orderBy(t.thread.pagePath)
      .all()
      .map((row) => row.pagePath);
    return { threads: threads.map(({ row, comments }) => toSummary(row, comments)), counts: counted, pages };
  }),

  get: impl.thread.get.use(anyRole).handler(({ input, context: { db } }) => {
    const { row, comments } = mustFind(db, input.id);
    return { thread: toThread(row, comments) };
  }),

  /** The local mode writes the files and SQLite follows them (ADR-025); the shared mode writes SQLite. */
  create: impl.thread.create
    .use(anyRole)
    .use(commentRateLimit)
    .handler(async ({ input, context: { db, config, local, user, now } }) => {
      const at = now();
      const id = local
        ? await local.createThread({ ...input, authorName: user.name }, at)
        : createInDb(db, input, user, at);
      registerLocalOrigin(db, config, input.pageOrigin, at);
      const { row, comments } = mustFind(db, id);
      return { thread: toThread(row, comments) };
    }),

  /**
   * Only the person who wrote the thread's first comment may attach its screenshot (02-01, section 7). The local
   * mode does not check: rows there carry names only, and its one owner is every caller.
   */
  uploadScreenshot: impl.thread.uploadScreenshot
    .use(anyRole)
    .handler(async ({ input, context: { db, config, local, user, screenshotLock } }) => {
      // Under the lock, a delete of the thread cannot fall between the check and the write and leave the file behind.
      await screenshotLock.run(input.threadId, async () => {
        const { row } = mustFind(db, input.threadId);
        if (!local && row.createdBy !== user.id) {
          throw apiError("ROLE_REQUIRED", "only the thread's writer may attach its screenshot");
        }
        const bytes = new Uint8Array(await input.image.arrayBuffer());
        if (!isWebp(bytes)) throw apiError("VALIDATION", "image: not a WebP file");
        if (local) {
          await local.saveScreenshot(row.id, bytes);
          return;
        }
        await saveScreenshot(config.dataDir, row.id, bytes);
        db.update(t.thread)
          .set({ screenshotPath: screenshotPath(row.id) })
          .where(eq(t.thread.id, row.id))
          .run();
      });
      return { ok: true as const };
    }),

  /** Replying keeps the state; a resolved thread stays resolved (design-spec 2.1). */
  reply: impl.thread.reply
    .use(anyRole)
    .use(commentRateLimit)
    .handler(async ({ input, context: { db, local, user, now } }) => {
      const id = local
        ? await local.reply(input.threadId, user.name, input.body, now())
        : replyInDb(db, input, { userId: user.id, agentKeyId: null, name: user.name }, now());
      const after = mustFind(db, input.threadId);
      const comment = after.comments.find((c) => c.id === id);
      if (!comment) throw new Error(`reply ${id} was not stored`);
      return { comment: toComment(comment), thread: toSummary(after.row, after.comments) };
    }),

  /** Resolving a resolved thread changes nothing, so neither its resolver nor its update time moves. */
  resolve: impl.thread.resolve.use(ownerOrMember).handler(async ({ input, context: { db, local, user, now } }) => {
    if (local) {
      await local.setStatus(input.threadId, "resolved", user.name, now());
    } else {
      const at = now();
      db.update(t.thread)
        .set({ status: "resolved", resolvedBy: user.id, resolvedByName: user.name, resolvedAt: at, updatedAt: at })
        .where(and(eq(t.thread.id, input.threadId), eq(t.thread.status, "open")))
        .run();
    }
    return { thread: summaryOf(db, input.threadId) };
  }),

  reopen: impl.thread.reopen.use(ownerOrMember).handler(async ({ input, context: { db, local, user, now } }) => {
    if (local) {
      await local.setStatus(input.threadId, "open", user.name, now());
    } else {
      db.update(t.thread)
        .set({ status: "open", resolvedBy: null, resolvedByName: null, resolvedAt: null, updatedAt: now() })
        .where(and(eq(t.thread.id, input.threadId), eq(t.thread.status, "resolved")))
        .run();
    }
    return { thread: summaryOf(db, input.threadId) };
  }),

  /**
   * Removes the screenshot first: if that fails, nothing is deleted and the owner can retry, rather than the thread
   * going with its image left on disk. Deleting a thread that is gone already succeeds. The local mode removes the
   * thread's files in the order of ADR-025.
   */
  delete: impl.thread.delete
    .use(ownerOnly)
    .handler(async ({ input, context: { db, config, local, screenshotLock } }) => {
      await screenshotLock.run(input.threadId, async () => {
        if (local) {
          await local.deleteThread(input.threadId);
          return;
        }
        await removeScreenshot(config.dataDir, input.threadId);
        db.delete(t.thread).where(eq(t.thread.id, input.threadId)).run();
      });
      return { ok: true as const };
    }),

  /**
   * Records where anchors were found. Leaves updatedAt alone so that opening a page does not reorder the list
   * (02-01, section 5), and keeps lost_at at the first time a thread was lost, for the KPI (section 11).
   */
  reportAnchors: impl.thread.reportAnchors
    .use(anyRole)
    .handler(({ input, context: { db, log, now, requestId, user } }) => {
      const latest = new Map(input.results.map((r) => [r.threadId, r.status]));
      if (latest.size === 0) return { ok: true as const };
      const at = now();
      const rows = db
        .select({ id: t.thread.id, pagePath: t.thread.pagePath })
        .from(t.thread)
        .where(inArray(t.thread.id, [...latest.keys()]))
        .all();
      db.transaction((tx) => {
        // An ID with no thread (deleted meanwhile) matches no row, so the updates pass over it.
        for (const [id, status] of latest) {
          tx.update(t.thread).set({ anchorStatus: status, anchorCheckedAt: at }).where(eq(t.thread.id, id)).run();
          if (status === "lost") {
            tx.update(t.thread)
              .set({ lostAt: at })
              .where(and(eq(t.thread.id, id), isNull(t.thread.lostAt)))
              .run();
          }
        }
      });
      const pages = new Map<string, { found: number; lost: number }>();
      for (const { id, pagePath } of rows) {
        const tally = pages.get(pagePath) ?? { found: 0, lost: 0 };
        tally[latest.get(id) === "lost" ? "lost" : "found"] += 1;
        pages.set(pagePath, tally);
      }
      for (const [pagePath, tally] of pages) {
        log.info({ event: "anchors.reported", requestId, userId: user.id, pagePath, ...tally });
      }
      return { ok: true as const };
    }),
};

function findCounts(db: Db, pagePath: string | undefined): { open: number; resolved: number } {
  const where = [eq(t.thread.projectId, projectId)];
  if (pagePath !== undefined) where.push(eq(t.thread.pagePath, pagePath));
  const rows = db
    .select({ status: t.thread.status, n: count() })
    .from(t.thread)
    .where(and(...where))
    .groupBy(t.thread.status)
    .all();
  const of = (status: "open" | "resolved") => rows.find((r) => r.status === status)?.n ?? 0;
  return { open: of("open"), resolved: of("resolved") };
}
