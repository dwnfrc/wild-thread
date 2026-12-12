import { afterAll, beforeAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { createApp } from "./app";
import { databasePath, type LogLevel } from "./config";
import { applyMigrations, type Db, openDatabase, repoMigrationsFolder } from "./db/client";
import { demoUsers } from "./db/demo-data";
import * as t from "./db/schema";
import { seedDemoData } from "./db/seed";
import type { Authenticate, AuthUser } from "./rpc/context";
import type { Router } from "./rpc/router";
import { memoryLogger, useTestResources } from "./test-support";

export type Person = "kato" | "sato" | "tanaka";
export type ApiClient = RouterClient<Router>;

/** Header the tests' authenticate reads, standing in for a session or token. */
const testUserHeader = "x-test-user";

/**
 * Call at the top level of a test file. Seeds the demo data (design-spec 8) once per file, since hashing three
 * passwords is slow, and gives each test its own copy.
 */
export function useApiTestResources() {
  const resources = useTestResources();
  let templateDir = "";
  let template: Db | undefined;

  beforeAll(async () => {
    templateDir = mkdtempSync(join(tmpdir(), "wild-thread-template-"));
    template = openDatabase(join(templateDir, "wild-thread.sqlite"));
    applyMigrations(template, repoMigrationsFolder);
    await seedDemoData(template, { mode: "shared", password: "pw-for-tests", hostSiteUrl: "http://localhost:4320" });
  });

  afterAll(() => {
    template?.$client.close();
    rmSync(templateDir, { recursive: true, force: true });
  });

  /** A server over a fresh copy of the demo data. `seeded: false` starts from an empty, migrated database. */
  function start(
    options: { now?: () => Date; seeded?: boolean; authenticate?: Authenticate; logLevel?: LogLevel } = {},
  ) {
    const config = resources.testConfig("shared");
    const path = databasePath(config);
    if (options.seeded !== false) {
      if (!template) throw new Error("the template database is not ready");
      template.$client.query("VACUUM INTO ?").run(path);
    }
    const db = resources.migratedDb(path);
    const { log, lines } = memoryLogger(options.logLevel);
    const userOf = (id: string): AuthUser | null => {
      const row = db.select().from(t.user).where(eq(t.user.id, id)).get();
      return row ? { id: row.id, name: row.name, email: row.email, role: row.role } : null;
    };
    const app = createApp({
      db,
      log,
      config,
      now: options.now,
      authenticate:
        options.authenticate ??
        (async (request) => {
          const id = request.headers.get(testUserHeader);
          return id ? userOf(id) : null;
        }),
    });

    const idOf = (person: Person): string => {
      const row = db.select({ id: t.user.id }).from(t.user).where(eq(t.user.email, demoUsers[person].email)).get();
      if (!row) throw new Error(`${person} is not in the database`);
      return row.id;
    };

    /** A typed client that goes through Elysia and oRPC as a browser would, signed in as `person` or no one. */
    const client = (person: Person | null, headers: Record<string, string> = {}): ApiClient =>
      createORPCClient(
        new RPCLink({
          url: "http://localhost:4310/rpc",
          headers: () => (person ? { ...headers, [testUserHeader]: idOf(person) } : headers),
          fetch: (request) => app.handle(request),
        }),
      );

    const request = (path: string, init: RequestInit & { as?: Person } = {}) => {
      const headers = new Headers(init.headers);
      if (init.as) headers.set(testUserHeader, idOf(init.as));
      return app.handle(new Request(`http://localhost:4310${path}`, { ...init, headers }));
    };

    const threadOn = (pagePath: string, body: string): string => {
      const row = db
        .select({ id: t.thread.id })
        .from(t.thread)
        .innerJoin(t.comment, eq(t.comment.id, t.thread.firstCommentId))
        .where(and(eq(t.thread.pagePath, pagePath), eq(t.comment.body, body)))
        .get();
      if (!row) throw new Error(`no thread on ${pagePath} starts with ${body}`);
      return row.id;
    };

    return { app, db, config, lines, client, request, idOf, threadOn };
  }

  return { start };
}

export type ErrorBody = {
  code: string;
  status: number;
  defined: boolean;
  message: string;
  data: { reason: string; requestId: string };
};

/** The error in a raw /rpc response; oRPC's RPC protocol wraps the body in `json`. */
export const rpcErrorOf = async (res: Response) => ((await res.json()) as { json: ErrorBody }).json;

/** The error of a raw /screenshots response, which is not wrapped. */
export const plainErrorOf = async (res: Response) => (await res.json()) as ErrorBody;

/** The rejection of a call, for asserting on its code and reason. */
export async function rejection(call: Promise<unknown>): Promise<ErrorBody> {
  try {
    await call;
  } catch (error) {
    return error as never;
  }
  throw new Error("the call succeeded");
}

export const reasonOf = async (call: Promise<unknown>) => (await rejection(call)).data.reason;

/** The demo threads (design-spec 8), by their first comment. */
export const demo = {
  pricingButton: ["/pricing", "ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。"],
  pricingTable: ["/pricing", "The yearly plan price looks wrong."],
  pricingDiscount: ["/pricing", "割引は2か月分ではなく1か月分です"],
  homeHeading: ["/", "見出しの上の余白が狭い"],
  homeFeatures: ["/", "4つでは？"],
  homeFooter: ["/", "リンク切れ"],
} as const;

/** A minimal WebP file: the RIFF header and the WEBP tag are what the server checks. */
export function webp(size = 32): File {
  const bytes = new Uint8Array(Math.max(size, 12));
  bytes.set(new TextEncoder().encode("RIFF"), 0);
  new DataView(bytes.buffer).setUint32(4, bytes.length - 8, true);
  bytes.set(new TextEncoder().encode("WEBP"), 8);
  return new File([bytes], "shot.webp", { type: "image/webp" });
}
