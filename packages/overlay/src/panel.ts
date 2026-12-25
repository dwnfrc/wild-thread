// The comment list on a page (design-spec 6.13): which rows it shows, in what order, and what stands in for them.
// app.tsx holds the state and calls the server; these decide.
import type { Thread, ThreadSummary } from "@wild-thread/contract";
import type { PanelFilter, PanelNotice } from "@wild-thread/ui";
import type { Position } from "./places";

export type PanelRowData = {
  id: string;
  status: "open" | "resolved";
  anchor: { kind: "element" | "text"; text: string };
  createdAt: string;
  updatedAt: string;
  firstComment: { body: string; authorName: string };
  replies: number;
  /** An open comment whose target is not found (its tag). */
  lost: boolean;
};

/** A row for an open thread (the page's own list, design-spec 6.13): `found` is what restoring it gave. */
export function openRow(thread: Thread, found: boolean): PanelRowData {
  const first = thread.comments[0];
  return {
    id: thread.id,
    status: "open",
    anchor: thread.anchor,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    firstComment: { body: first?.body ?? "", authorName: first?.authorName ?? "" },
    replies: thread.comments.length - 1,
    lost: !found,
  };
}

/** A row for a resolved thread (thread.list). Its place is restored only to order it, so it never carries a tag. */
export function resolvedRow(summary: ThreadSummary): PanelRowData {
  return {
    id: summary.id,
    status: "resolved",
    anchor: summary.anchor,
    createdAt: summary.createdAt,
    updatedAt: summary.updatedAt,
    firstComment: { body: summary.firstComment.body, authorName: summary.firstComment.authorName },
    replies: summary.replyCount,
    lost: false,
  };
}

export const inFilter = (status: "open" | "resolved", filter: PanelFilter) => filter === "all" || filter === status;

/**
 * The page's order (design-spec 6.13): by where the place begins, top first, then left; the same place in the order
 * the comments were made. Rows with no position (the target not found, or a resolved one that cannot be restored)
 * come last, the most recently updated first. A row not measured yet counts as one with no position.
 */
export function orderRows(
  rows: readonly PanelRowData[],
  positions: Readonly<Record<string, Position | null>>,
): PanelRowData[] {
  return [...rows].sort((a, b) => {
    const [p, q] = [positions[a.id] ?? null, positions[b.id] ?? null];
    if (p && q) return p.top - q.top || p.left - q.left || a.createdAt.localeCompare(b.createdAt);
    if (p) return -1;
    if (q) return 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

/**
 * The page's open threads and the resolved ones of thread.list, asked for one after the other: a thread someone
 * resolved or reopened in between is in both. The later update wins. The same update on both sides is a thread the
 * page still holds as open though the server has it resolved.
 */
export function reconcile(
  open: readonly Thread[],
  resolved: readonly ThreadSummary[],
): { open: Thread[]; resolved: ThreadSummary[] } {
  const openAt = new Map(open.map((t) => [t.id, t.updatedAt]));
  const nowResolved = resolved.filter((t) => t.updatedAt >= (openAt.get(t.id) ?? ""));
  const ids = new Set(nowResolved.map((t) => t.id));
  return { open: open.filter((t) => !ids.has(t.id)), resolved: nowResolved };
}

/** What stands in place of the rows (design-spec 6.13). `shown` is the rows the filter keeps. */
export function noticeOf(input: {
  loading: boolean;
  failed: boolean;
  open: number;
  resolved: number;
  shown: number;
}): PanelNotice {
  if (input.loading) return "loading";
  if (input.failed) return "error";
  if (input.open + input.resolved === 0) return "none";
  return input.shown === 0 ? "noMatch" : null;
}

/** The count beside the heading, as the admin's list says it; only once loaded and with something to count. */
export function countOf(
  words: {
    openCount: (n: number) => string;
    resolvedCount: (n: number) => string;
    allCount: (open: number, resolved: number) => string;
  },
  filter: PanelFilter,
  open: number,
  resolved: number,
): string | undefined {
  if (filter === "open") return open > 0 ? words.openCount(open) : undefined;
  if (filter === "resolved") return resolved > 0 ? words.resolvedCount(resolved) : undefined;
  return open + resolved > 0 ? words.allCount(open, resolved) : undefined;
}

/**
 * Where focus goes from a row when the list changes: it stays on the row while that is there; the row gone (resolved or
 * reopened out of the filter), to the one after it, else the one before it, else nowhere (null: the panel itself).
 * `before` and `after` are the shown rows' ids around the change.
 */
export function focusAfterLeaving(before: readonly string[], after: readonly string[], id: string): string | null {
  if (after.includes(id)) return id;
  const index = before.indexOf(id);
  if (index < 0) return null;
  const still = new Set(after);
  const next = before.slice(index + 1).find((other) => still.has(other));
  if (next) return next;
  return (
    before
      .slice(0, index)
      .reverse()
      .find((other) => still.has(other)) ?? null
  );
}

/** Lets the browser draw before the next piece of work: a frame, then a task. */
const yieldToPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/**
 * Runs `work` over `items` a chunk at a time, letting the browser draw before each (restoring is synchronous, ADR-010):
 * what asked for the work, a pressed filter, shows first. False when `current` turned false on the way: the rest was
 * left undone.
 */
export async function inChunks<T>(
  items: readonly T[],
  size: number,
  work: (chunk: T[]) => void,
  current: () => boolean,
  pause: () => Promise<void> = yieldToPaint,
): Promise<boolean> {
  for (let i = 0; i < items.length; i += size) {
    await pause();
    if (!current()) return false;
    work(items.slice(i, i + size));
  }
  return true;
}
