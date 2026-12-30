// Shared types of docs/02-01_system-design-doc.md, section 5. The tables in that section copy these schemas.
import { z } from "zod";
import {
  agentKeyNameMax,
  commentBodyMax,
  emailMax,
  passwordMax,
  passwordMin,
  personNameMax,
  projectNameMax,
  urlMax,
} from "./limits";

export const Role = z.enum(["owner", "member", "guest"]);
export type Role = z.infer<typeof Role>;

export const InviteRole = z.enum(["member", "guest"]);
export type InviteRole = z.infer<typeof InviteRole>;

export const ThreadStatus = z.enum(["open", "resolved"]);
export type ThreadStatus = z.infer<typeof ThreadStatus>;

export const AnchorStatus = z.enum(["unchecked", "found", "lost"]);
export type AnchorStatus = z.infer<typeof AnchorStatus>;

/** Thread and comment IDs. Any case is accepted and lowercased, since the IDs also name files (ADR-022, ADR-025). */
export const EntityId = z.uuid().toLowerCase();

const noControl = { pattern: /^[^\p{Cc}]*$/u, message: "must not contain control characters" };

/**
 * Path of a page (ADR-021). Starts with "/" but not "//", which a browser would read as another host; no "\" either,
 * which URLs read as "/" (URL.pathname never has one).
 */
export const PagePath = z
  .string()
  .max(urlMax)
  .regex(/^\/(?!\/)/, { error: 'must start with "/" and not "//"' })
  .regex(/^[^\\]*$/, { error: 'must not contain "\\"' })
  .regex(noControl.pattern, { error: noControl.message });

/** The instants the server can store and give back: in UTC, years 0000 to 9999 (what toISOString writes). */
const earliest = Date.parse("0000-01-01T00:00:00.000Z");
const latest = Date.parse("9999-12-31T23:59:59.999Z");

/**
 * ISO 8601 with Z or an offset. Local times without an offset are ambiguous across PCs (ADR-025). An offset can carry
 * a time past the years the regex allows ("9999-12-31T23:30:00-01:00" is in year 10000 in UTC); such a time would be
 * stored and then fail every response that returns it, so it is refused here.
 */
export const IsoDateTime = z.iso.datetime({ offset: true }).refine(
  (value) => {
    const at = Date.parse(value);
    return at >= earliest && at <= latest;
  },
  { error: "not a time between the years 0000 and 9999 in UTC" },
);

/**
 * What people write, without the marks that change the direction of text on a screen. With them, people could read
 * "from 980 to 9,800" where an AI agent, which gets the characters in their stored order, reads the opposite (ADR-026).
 * U+070F is no such mark by name, but it counts as a letter of a script written from the right and browsers draw nothing.
 */
const writtenText = z.string().overwrite((text) => text.replace(/[\p{Bidi_C}\u070f]/gu, ""));

export const CommentBody = writtenText.trim().min(1).max(commentBodyMax);
export const PersonName = writtenText.trim().min(1).max(personNameMax);
export const ProjectName = z.string().trim().min(1).max(projectNameMax);
export const AgentKeyName = writtenText.trim().min(1).max(agentKeyNameMax);
export const PageVersion = z.string().max(200).nullable();

/** Trimmed and lowercased before the check, as Better Auth stores and looks up addresses in lower case. */
export const Email = z.string().trim().toLowerCase().max(emailMax).pipe(z.email());

/** Not trimmed: spaces may be part of a password. The bounds are Better Auth's (02-01, section 5). */
export const Password = z.string().min(passwordMin).max(passwordMax);

/** An invite link's token: 32 random bytes in base64url (02-01, section 6). Longer input cannot be one. */
export const InviteToken = z.string().min(1).max(200);

/**
 * Where a comment points (ADR-010). Lengths count UTF-16 code units, as `String.prototype.slice` does: the element's
 * leading text is cut at 120, the context around a quote at 32.
 */
export const Anchor = z
  .object({
    version: z.literal(1),
    kind: z.enum(["element", "text"]),
    selector: z.string().min(1).max(2000).regex(noControl.pattern, { error: noControl.message }),
    text: z.string().max(5000),
    prefix: z.string().max(32).nullable(),
    suffix: z.string().max(32).nullable(),
  })
  .check((ctx) => {
    const a = ctx.value;
    if (a.kind === "element" && a.text.length > 120) {
      ctx.issues.push({ code: "custom", input: a.text, path: ["text"], message: "element text is cut at 120" });
    }
    if (a.kind === "text" && a.text.length === 0) {
      ctx.issues.push({ code: "custom", input: a.text, path: ["text"], message: "a text anchor needs its quote" });
    }
  });
export type Anchor = z.infer<typeof Anchor>;

export const Comment = z.object({
  id: EntityId,
  authorName: z.string(),
  /** Null for an agent's reply and for comments that came from an import or, in the local mode, from a file. */
  authorId: z.string().nullable(),
  /** An AI agent's reply. Left out by servers before 0.2.0, which have none: read that as false (ADR-019). */
  byAgent: z.boolean().optional(),
  body: z.string(),
  createdAt: IsoDateTime,
});
export type Comment = z.infer<typeof Comment>;

const threadFields = {
  id: EntityId,
  pagePath: PagePath,
  anchor: Anchor,
  pageVersion: PageVersion,
  status: ThreadStatus,
  anchorStatus: AnchorStatus,
  hasScreenshot: z.boolean(),
  /** The id is null in the local mode and after the resolver's account is gone (ADR-025). */
  resolvedBy: z.object({ id: z.string().nullable(), name: z.string() }).nullable(),
  resolvedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
};

export const Thread = z.object({
  ...threadFields,
  /** Oldest first, with the thread's first comment always at the head. */
  comments: z.array(Comment).min(1),
});
export type Thread = z.infer<typeof Thread>;

export const ThreadSummary = z.object({
  ...threadFields,
  firstComment: Comment,
  replyCount: z.int().nonnegative(),
});
export type ThreadSummary = z.infer<typeof ThreadSummary>;

export const User = z.object({ id: z.string(), name: z.string(), email: z.string(), role: Role });
export type User = z.infer<typeof User>;

/** A key for AI agents as the settings list it; the key itself is shown only once, by project.issueAgentKey. */
export const AgentKey = z.object({
  id: z.int().positive(),
  name: z.string(),
  createdAt: IsoDateTime,
  lastUsedAt: IsoDateTime.nullable(),
});
export type AgentKey = z.infer<typeof AgentKey>;

export const StatusFilter = z.enum(["open", "resolved", "all"]);
export type StatusFilter = z.infer<typeof StatusFilter>;

export const Locale = z.enum(["ja", "en"]);
export type Locale = z.infer<typeof Locale>;

export const TimeZone = z
  .string()
  .max(100)
  .refine(
    (name) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: name });
        return true;
      } catch {
        return false;
      }
    },
    { error: "unknown time zone" },
  );

export const exportFormat = "wild-thread/v1";

export const ExportFile = z.object({
  format: z.literal(exportFormat),
  exportedAt: IsoDateTime,
  project: z.object({ name: z.string() }),
  threads: z.array(
    z.object({
      id: EntityId,
      pagePath: PagePath,
      anchor: Anchor,
      pageVersion: PageVersion,
      status: ThreadStatus,
      /** Name of the person who resolved it. */
      resolvedBy: z.string().nullable(),
      resolvedAt: IsoDateTime.nullable(),
      createdAt: IsoDateTime,
      updatedAt: IsoDateTime,
      comments: z.array(z.object({ id: EntityId, authorName: z.string(), body: z.string(), createdAt: IsoDateTime })),
    }),
  ),
});
export type ExportFile = z.infer<typeof ExportFile>;

/**
 * What transfer.importJson reads. An ExportFile is one; the comment ID, time and name may be left out so that an AI
 * agent can append replies. Unknown fields are ignored. The import rules are design-spec 6.5.
 */
export const ImportFile = z.object({
  format: z.literal(exportFormat),
  threads: z.array(
    z.object({
      id: EntityId,
      pagePath: PagePath,
      anchor: Anchor,
      pageVersion: PageVersion.optional(),
      status: ThreadStatus,
      comments: z.array(
        z.object({
          id: EntityId.optional(),
          authorName: PersonName.optional(),
          body: CommentBody,
          createdAt: IsoDateTime.optional(),
        }),
      ),
    }),
  ),
});
export type ImportFile = z.infer<typeof ImportFile>;
