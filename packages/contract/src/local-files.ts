// The local mode's comment files (02-01, section 6, "ローカルのコメントのファイル"; ADR-025). A public format: AI agents
// read these files and add comment files. Within wild-thread/v1, fields are only ever added; readers ignore the ones
// they do not know (Zod drops them) and skip files of a format they do not know.
import { z } from "zod";
import { screenshotMaxBytes } from "./contract";
import { Anchor, CommentBody, EntityId, IsoDateTime, PagePath, PageVersion, PersonName, ProjectName } from "./schemas";

export const localFileFormat = "wild-thread/v1";

/** project.json, thread.json, comment and event files larger than this are not read. */
export const localJsonMaxBytes = 64 * 1024;

/** Screenshots larger than this are not read, the same limit as an upload. */
export const localScreenshotMaxBytes = screenshotMaxBytes;

/**
 * Folder and file names (without .json or .webp) are UUIDs in lower case, which is how the server writes them, so
 * that an ID always names one path.
 */
export const localFileId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A file being written: `.<name>.tmp` beside its target. Never read; removed at start-up. */
export const isLocalTempName = (name: string) => /^\..+\.tmp$/.test(name);

const format = z.literal(localFileFormat);

/** project.json. The project has no ID: one repository holds one project. */
export const ProjectFile = z.object({ format, name: ProjectName });
export type ProjectFile = z.infer<typeof ProjectFile>;

/** threads/<id>/thread.json. Its id is the folder's name. */
export const ThreadFile = z.object({
  format,
  id: EntityId,
  pagePath: PagePath,
  anchor: Anchor,
  pageVersion: PageVersion,
  firstCommentId: EntityId,
  createdAt: IsoDateTime,
});
export type ThreadFile = z.infer<typeof ThreadFile>;

/** threads/<thread id>/comments/<id>.json. */
export const CommentFile = z.object({
  format,
  id: EntityId,
  authorName: PersonName,
  body: CommentBody,
  createdAt: IsoDateTime,
});
export type CommentFile = z.infer<typeof CommentFile>;

/** threads/<thread id>/events/<id>.json: a thread was resolved or reopened. */
export const EventFile = z.object({
  format,
  id: EntityId,
  type: z.enum(["resolved", "reopened"]),
  byName: PersonName,
  at: IsoDateTime,
});
export type EventFile = z.infer<typeof EventFile>;
