// oRPC contract of docs/02-01_system-design-doc.md, section 5. Within a major version, only add (ADR-019).
import { oc } from "@orpc/contract";
import { z } from "zod";
import { apiErrors } from "./errors";
import { importMaxBytes, reportAnchorsMax, screenshotMaxBytes, urlMax } from "./limits";
import {
  AgentKey,
  AgentKeyName,
  Anchor,
  CommentBody,
  Email,
  EntityId,
  ExportFile,
  InviteRole,
  InviteToken,
  IsoDateTime,
  Locale,
  PagePath,
  PageVersion,
  Password,
  PersonName,
  ProjectName,
  StatusFilter,
  Thread,
  Comment as ThreadComment,
  ThreadSummary,
  TimeZone,
  User,
} from "./schemas";

const base = oc.errors(apiErrors);
const Ok = z.object({ ok: z.literal(true) });
const SiteUrl = z.object({ id: z.int().positive(), url: z.string() });
const Invite = z.object({ role: InviteRole, url: z.string() });
const ListFilter = { status: StatusFilter, pagePath: PagePath.optional() };
const SignedUp = z.object({ user: User });

export const contract = {
  site: {
    check: base.output(
      z.object({
        server: z.literal("wild-thread"),
        version: z.string(),
        mode: z.enum(["shared", "local"]),
        projectName: z.string().nullable(),
        needsSetup: z.boolean(),
        siteUrls: z.array(z.string()),
      }),
    ),
  },
  auth: {
    lookupInvite: base
      .input(z.object({ token: InviteToken }))
      .output(z.object({ projectName: z.string(), role: InviteRole })),
    join: base
      .input(z.object({ token: InviteToken, name: PersonName, email: Email, password: Password }))
      .output(SignedUp),
    setup: base
      .input(z.object({ projectName: ProjectName, name: PersonName, email: Email, password: Password }))
      .output(SignedUp),
    me: base.output(SignedUp),
    /**
     * Called by the admin with its cookie session; returnTo is the page (or the extension's redirect URL) to go back
     * to. `confirmed`: the person saw where it goes, which a page matched only through "*" needs (ADR-020).
     */
    createLoginCode: base
      .input(z.object({ returnTo: z.url({ protocol: /^https?$/ }).max(urlMax), confirmed: z.boolean().optional() }))
      .output(z.object({ redirectTo: z.string() })),
    exchangeCode: base
      .input(z.object({ code: z.string().min(1).max(200) }))
      .output(z.object({ token: z.string(), expiresAt: IsoDateTime, user: User })),
    /** projectName is needed when the repository has no project yet (ADR-024, ADR-025). */
    setupLocal: base.input(z.object({ projectName: ProjectName.optional(), name: PersonName })).output(SignedUp),
  },
  project: {
    get: base.output(
      z.object({
        name: z.string(),
        urls: z.array(SiteUrl),
        invites: z.array(Invite),
        members: z.array(User),
        /** Newest first, without the removed ones. */
        agentKeys: z.array(AgentKey),
      }),
    ),
    rename: base.input(z.object({ name: ProjectName })).output(z.object({ name: z.string() })),
    /** The URL's form is checked by the server (INVALID_URL), not by the schema, so the screen gets one reason. */
    addUrl: base.input(z.object({ url: z.string().max(urlMax) })).output(SiteUrl),
    removeUrl: base.input(z.object({ id: z.int().positive() })).output(Ok),
    reissueInvite: base.input(z.object({ role: InviteRole })).output(Invite),
    removeMember: base.input(z.object({ userId: z.string().min(1).max(200) })).output(Ok),
    /** From the admin's cookie session, like createLoginCode. `key` is in no other answer. */
    issueAgentKey: base
      .input(z.object({ name: AgentKeyName }))
      .output(z.object({ agentKey: AgentKey, key: z.string() })),
    removeAgentKey: base.input(z.object({ id: z.int().positive() })).output(Ok),
  },
  thread: {
    listForPage: base.input(z.object({ pagePath: PagePath })).output(z.object({ threads: z.array(Thread) })),
    list: base.input(z.object(ListFilter)).output(
      z.object({
        threads: z.array(ThreadSummary),
        counts: z.object({ open: z.int().nonnegative(), resolved: z.int().nonnegative() }),
        pages: z.array(PagePath),
      }),
    ),
    get: base.input(z.object({ id: EntityId })).output(z.object({ thread: Thread })),
    create: base
      .input(
        z.object({
          pagePath: PagePath,
          /** Origin of the page commented on. Not stored; the local mode adds it to the site URLs (ADR-024). */
          pageOrigin: z.url({ protocol: /^https?$/ }).max(urlMax),
          anchor: Anchor,
          pageVersion: PageVersion,
          body: CommentBody,
        }),
      )
      .output(z.object({ thread: Thread })),
    uploadScreenshot: base
      .input(z.object({ threadId: EntityId, image: z.file().max(screenshotMaxBytes).mime("image/webp") }))
      .output(Ok),
    reply: base
      .input(z.object({ threadId: EntityId, body: CommentBody }))
      .output(z.object({ comment: ThreadComment, thread: ThreadSummary })),
    resolve: base.input(z.object({ threadId: EntityId })).output(z.object({ thread: ThreadSummary })),
    reopen: base.input(z.object({ threadId: EntityId })).output(z.object({ thread: ThreadSummary })),
    delete: base.input(z.object({ threadId: EntityId })).output(Ok),
    reportAnchors: base
      .input(
        z.object({
          results: z.array(z.object({ threadId: EntityId, status: z.enum(["found", "lost"]) })).max(reportAnchorsMax),
        }),
      )
      .output(Ok),
  },
  transfer: {
    exportMarkdown: base
      .input(
        z.object({
          ...ListFilter,
          locale: Locale,
          /** Time zone the comment times are written in, the one the owner's browser uses. */
          timeZone: TimeZone,
        }),
      )
      .output(z.object({ markdown: z.string() })),
    exportJson: base.input(z.object(ListFilter)).output(z.object({ json: ExportFile })),
    importJson: base
      .input(z.object({ file: z.file().max(importMaxBytes) }))
      .output(z.object({ added: z.int().nonnegative(), updated: z.int().nonnegative() })),
  },
};

export type Contract = typeof contract;
