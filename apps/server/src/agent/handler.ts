// /agent/*: how AI agents read the comments and reply, by plain HTTP and Markdown so that curl is enough (02-01,
// section 5). A key from the settings is the only credential: neither a cookie nor a person's token works here, and a
// key works nowhere else.
import { CommentBody, EntityId, Locale, PagePath, pagePathOf, StatusFilter } from "@wild-thread/contract";
import { eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import * as t from "../db/schema";
import { logRequest } from "../request-log";
import type { Authenticate, Services } from "../rpc/context";
import { apiError, toApiError } from "../rpc/errors";
import { replyInDb } from "../rpc/thread";
import { type CommentRow, findThread, findThreads, projectId, type ThreadWithComments, toThread } from "../rpc/threads";
import { readScreenshot } from "../screenshots";
import { type AgentCaller, agentOf, isLiveAgentKey } from "./keys";
import { type AgentThread, type AuthorKind, renderAgentComments, renderAgentThread } from "./markdown";

/** Room for the longest reply in any script, and little more. */
const maxReplyBytes = 64 * 1024;

const repliesPath = /^\/agent\/comments\/([^/]+)\/replies$/;
const screenshotFile = /^\/agent\/screenshots\/([^/]+)$/;

function parse<T extends z.ZodType>(schema: T, value: unknown, name: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw apiError("VALIDATION", `${name}: ${result.error.issues.map((issue) => issue.message).join("; ")}`);
}

/** The body as text whatever its Content-Type (curl --data-binary calls it a form), read no further than the limit. */
async function readText(request: Request): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read().catch(() => {
      throw apiError("VALIDATION", "body: cut off");
    });
    if (done) break;
    size += value.byteLength;
    if (size > maxReplyBytes) {
      await reader.cancel();
      throw apiError("FILE_TOO_LARGE", "the reply is too large");
    }
    chunks.push(value);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw apiError("VALIDATION", "body: not UTF-8 text");
  }
}

/** Text with one character for each of its bytes, for escapes that are not UTF-8, which old sites have. */
const bytesOf = (text: string) => Buffer.from(text).toString("latin1");
const unescaped = (bytes: string) =>
  bytes.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

/**
 * The page an agent names, as a path in a URL has it. A path added to the command as it is starts with "/"; one that
 * was escaped as a whole starts with "%2F" and is read once first. A query or a hash is no part of a page (ADR-021).
 */
function pageNamed(sent: string): string {
  const path = sent.startsWith("/") ? sent : Buffer.from(unescaped(sent), "latin1").toString();
  return pagePathOf(parse(PagePath, path, "page").replace(/[?#].*$/s, ""));
}

const keyInvalid = () => apiError("AGENT_KEY_INVALID", "send a key from the settings: Authorization: Bearer <key>");

export function createAgentHandler(services: Services, authenticate: Authenticate) {
  const { db, config, log, limits, now } = services;

  /** Reads the roles of the people who wrote the comments; a removed person's row stays, with the role it had. */
  function withKinds(found: ThreadWithComments[]): AgentThread[] {
    const userIds = [...new Set(found.flatMap(({ comments }) => comments.flatMap((c) => c.userId ?? [])))];
    const roles = new Map<string, AuthorKind>();
    for (let i = 0; i < userIds.length; i += 500) {
      const rows = db
        .select({ id: t.user.id, role: t.user.role })
        .from(t.user)
        .where(inArray(t.user.id, userIds.slice(i, i + 500)))
        .all();
      for (const { id, role } of rows) roles.set(id, role);
    }
    const kindOf = ({ agentKeyId, userId }: CommentRow): AuthorKind => {
      if (agentKeyId !== null) return "agent";
      return (userId === null ? undefined : roles.get(userId)) ?? "imported";
    };
    return found.map(({ row, comments }) => ({
      thread: toThread(row, comments),
      kinds: new Map(comments.map((c) => [c.id, kindOf(c)])),
    }));
  }

  /**
   * The stored paths of the page an agent names. Threads keep the escapes the page's own URL had, in either case and
   * of any character, so paths are compared without them. Some tools escape a path that has escapes and leave its "/"
   * (Python's quote), so the page is also looked for with one more round undone. That adds to the answer and never
   * replaces it: a guest could otherwise hide a page's comments with a thread on a path that looks like its name.
   */
  function storedPages(named: string): string[] {
    const stored = db
      .selectDistinct({ path: t.thread.pagePath })
      .from(t.thread)
      .where(eq(t.thread.projectId, projectId))
      .orderBy(t.thread.pagePath)
      .all()
      .map(({ path }) => path);
    const plain = (bytes: string) => pagePathOf(unescaped(bytes));
    const page = plain(bytesOf(named));
    return [...new Set([page, plain(page)])].flatMap((one) => stored.filter((path) => plain(bytesOf(path)) === one));
  }

  function listComments(query: URLSearchParams): string {
    const locale = parse(Locale, query.get("lang") ?? "en", "lang");
    const status = parse(StatusFilter, query.get("status") ?? "open", "status");
    const page = query.get("page");
    const named = page === null ? undefined : pageNamed(page);
    const pagePaths = named === undefined ? undefined : storedPages(named);
    const pagePath = pagePaths?.[0] ?? named;
    const project = db.select({ name: t.project.name }).from(t.project).where(eq(t.project.id, projectId)).get();
    if (!project) throw new Error("/agent/comments: the project row is missing");
    const threads = withKinds(findThreads(db, { status, pagePaths, order: "page" }));
    return renderAgentComments(threads, { projectName: project.name, status, pagePath }, locale);
  }

  async function reply(request: Request, id: string, query: URLSearchParams, agent: AgentCaller): Promise<string> {
    const at = now();
    // Counted apart from people's comments: the prefix keeps a key's ID from meeting a user's.
    if (!limits.comments.take(`agent:${agent.id}`, at.getTime())) {
      throw apiError("RATE_LIMITED", "too many replies; wait a minute");
    }
    const text = await readText(request);
    // The owner may have removed the key while a slow body came in.
    if (!isLiveAgentKey(db, agent.id)) throw keyInvalid();
    const locale = parse(Locale, query.get("lang") ?? "en", "lang");
    const threadId = parse(EntityId, id, "thread ID");
    const body = parse(CommentBody, text, "body");
    replyInDb(db, { threadId, body }, { userId: null, agentKeyId: agent.id, name: agent.name }, at);
    const after = findThread(db, threadId);
    const [thread] = after ? withKinds([after]) : [];
    if (!thread) throw new Error(`thread ${threadId} is gone right after a reply`);
    return renderAgentThread(thread, locale);
  }

  return async (request: Request): Promise<Response> => {
    const requestId = Bun.randomUUIDv7();
    const startedAt = performance.now();
    const { pathname: procedure, search } = new URL(request.url);
    // Values stay as they were sent: a path copied into the query brings its own escapes, and "+" is itself in it.
    const query = new URLSearchParams(search.replace(/[%+]/g, encodeURIComponent));
    const headers = new Headers({
      "X-Request-Id": requestId,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    let agent: AgentCaller | null = null;
    const answer = (status: number, body: string | Uint8Array, type: string) => {
      logRequest(log, { requestId, procedure, userId: null, agentKeyId: agent?.id ?? null, status, startedAt });
      headers.set("Content-Type", type);
      return new Response(body, { status, headers });
    };
    const markdown = "text/markdown; charset=utf-8";
    try {
      if (config.mode === "local") {
        // Throws NOT_SET_UP before the server is set up, which comes first as it does on /rpc.
        await authenticate(request);
        throw apiError("LOCAL_MODE", "agents read and write the files under .wild-thread/ on a local server");
      }
      agent = agentOf(db, request.headers.get("authorization"), now());
      if (!agent) throw keyInvalid();
      if (request.method === "GET" && procedure === "/agent/comments")
        return answer(200, listComments(query), markdown);
      const threadId = request.method === "POST" ? repliesPath.exec(procedure)?.[1] : undefined;
      if (threadId !== undefined) return answer(201, await reply(request, threadId, query, agent), markdown);
      const file = request.method === "GET" ? screenshotFile.exec(procedure)?.[1] : undefined;
      const image = file === undefined ? null : await readScreenshot(db, config.dataDir, file);
      return image ? answer(200, image, "image/webp") : answer(404, "Not Found", "text/plain; charset=utf-8");
    } catch (thrown) {
      const error = toApiError(thrown, requestId);
      const agentKeyId = agent?.id ?? null;
      logRequest(log, { requestId, procedure, userId: null, agentKeyId, status: error.status, startedAt, error });
      return Response.json(error.toJSON(), { status: error.status, headers });
    }
  };
}
