import { afterAll, beforeAll } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { createApp } from "./app";
import { sessionSeconds } from "./auth/better-auth";
import { newUserId } from "./auth/users";
import { type Config, databasePath, type LogLevel } from "./config";
import { applyMigrations, type Db, openDatabase, repoMigrationsFolder } from "./db/client";
import { demoUsers } from "./db/demo-data";
import * as t from "./db/schema";
import { seedDemoData } from "./db/seed";
import type { FileWriter } from "./local/files";
import { LocalSync } from "./local/sync";
import type { Authenticate } from "./rpc/context";
import type { Router } from "./rpc/router";
import { memoryLogger, testAuthSecret, useTestResources } from "./test-support";

export type Person = "kato" | "sato" | "tanaka";
export type ApiClient = RouterClient<Router>;

/** The demo users' password in the tests (SEED_PASSWORD). */
export const demoPassword = "pw-for-tests";

/** The admin's entry as the tests' admin build has it. */
export const testAdminHtml = "<!doctype html><title>wild-thread</title>";

/** A Better Auth session per demo user, in the template, so that every test can call with a real bearer token. */
function insertDemoSessions(db: Db): Record<Person, string> {
  const now = new Date();
  const tokens = {} as Record<Person, string>;
  for (const person of Object.keys(demoUsers) as Person[]) {
    const row = db.select({ id: t.user.id }).from(t.user).where(eq(t.user.email, demoUsers[person].email)).get();
    if (!row) throw new Error(`${person} is not in the template`);
    const token = randomBytes(24).toString("base64url");
    db.insert(t.session)
      .values({
        id: newUserId(),
        userId: row.id,
        token,
        expiresAt: new Date(now.getTime() + sessionSeconds.expiresIn * 1000),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    tokens[person] = token;
  }
  return tokens;
}

/**
 * Call at the top level of a test file. Seeds the demo data (design-spec 8) once per file, since hashing three
 * passwords is slow, and gives each test its own copy.
 */
export function useApiTestResources() {
  const resources = useTestResources();
  let templateDir = "";
  let template: Db | undefined;
  let tokens: Record<Person, string> | undefined;

  beforeAll(async () => {
    templateDir = mkdtempSync(join(tmpdir(), "wild-thread-template-"));
    template = openDatabase(join(templateDir, "wild-thread.sqlite"));
    applyMigrations(template, repoMigrationsFolder);
    await seedDemoData(template, { password: demoPassword, hostSiteUrl: "http://localhost:4320" });
    tokens = insertDemoSessions(template);
    const admin = join(templateDir, "admin");
    mkdirSync(join(admin, "assets"), { recursive: true });
    writeFileSync(join(admin, "index.html"), testAdminHtml);
    writeFileSync(join(admin, "assets", "index-abc123.js"), "console.log(1)");
  });

  afterAll(() => {
    template?.$client.close();
    rmSync(templateDir, { recursive: true, force: true });
  });

  /**
   * A server over a fresh copy of the demo data, signed in with real Better Auth sessions. `seeded: false` starts from
   * an empty, migrated database; the local mode always does, as it has no demo accounts to sign in with.
   */
  function start(
    options: {
      now?: () => Date;
      seeded?: boolean;
      authenticate?: Authenticate;
      logLevel?: LogLevel;
      mode?: Config["mode"];
      config?: Partial<Config>;
      /** The local mode's file writer, replaced to record or fail writes. */
      files?: FileWriter;
    } = {},
  ) {
    const mode = options.mode ?? "shared";
    const config = { ...resources.testConfig(mode), ...options.config };
    const path = databasePath(config);
    if (mode === "shared" && options.seeded !== false) {
      if (!template) throw new Error("the template database is not ready");
      template.$client.query("VACUUM INTO ?").run(path);
    }
    const db = resources.migratedDb(path);
    const { log, lines } = memoryLogger(options.logLevel);
    // Tests scan on demand (local.scan()) instead of every 3 seconds.
    const local =
      mode === "local"
        ? new LocalSync({ db, log, dataDir: config.dataDir, now: options.now, files: options.files })
        : null;
    const app = createApp({
      db,
      log,
      config,
      secret: mode === "shared" ? testAuthSecret : null,
      local,
      adminDir: join(templateDir, "admin"),
      overlayFile: join(templateDir, "overlay.js"),
      now: options.now,
      authenticate: options.authenticate,
    });

    const bearer = (person: Person | null): Record<string, string> => {
      if (!person || mode === "local") return {};
      if (!tokens) throw new Error("the template sessions are not ready");
      return { Authorization: `Bearer ${tokens[person]}` };
    };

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
          headers: () => ({ ...bearer(person), ...headers }),
          fetch: (request) => app.handle(request),
        }),
      );

    const request = (path: string, init: RequestInit & { as?: Person } = {}) => {
      const headers = new Headers(bearer(init.as ?? null));
      for (const [name, value] of new Headers(init.headers)) headers.set(name, value);
      return app.handle(new Request(`http://localhost:4310${path}`, { ...init, headers }));
    };

    /** Signs in through Better Auth's endpoint, as the admin does; returns the Cookie header to send back. */
    const signIn = async (email: string, password: string): Promise<string> => {
      const res = await app.handle(
        new Request("http://localhost:4310/api/auth/sign-in/email", {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: config.publicOrigin },
          body: JSON.stringify({ email, password }),
        }),
      );
      if (res.status !== 200) throw new Error(`sign-in failed with ${res.status}: ${await res.text()}`);
      return cookieHeaderOf(res);
    };

    /** A client on the admin's cookie session, sending the Origin a browser sends from the admin. */
    const cookieClient = async (person: Person): Promise<ApiClient> => {
      const cookie = await signIn(demoUsers[person].email, demoPassword);
      return client(null, { Cookie: cookie, Origin: config.publicOrigin });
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

    return { app, db, config, local, lines, client, request, idOf, threadOn, signIn, cookieClient };
  }

  return { start };
}

/** The Cookie header a browser would send back after this response's Set-Cookie. */
export function cookieHeaderOf(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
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
