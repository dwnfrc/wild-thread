// The permission matrix of docs/02-01_system-design-doc.md, section 7: every procedure, every role.
import { describe, expect, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";
import {
  type ApiClient,
  demo,
  type Person,
  plainErrorOf,
  reasonOf,
  useApiTestResources,
  webp,
} from "../api-test-support";
import { issueLoginCode } from "../auth/login-codes";
import * as t from "../db/schema";
import type { Router } from "./router";

const { start } = useApiTestResources();

type Api = ReturnType<typeof start>;
type Call = (client: ApiClient, api: Api, person: Person | null) => Promise<unknown>;
/**
 * `allowed` lists who gets through; the rest get NOT_SIGNED_IN or ROLE_REQUIRED. `everyoneGets` is a reason every
 * caller gets whoever they are; `fresh` starts the server with no accounts.
 */
type Row = { call: Call; allowed: Who[]; everyoneGets?: string; fresh?: true };
type Who = "owner" | "member" | "guest" | "anonymous";

const personOf: Record<Who, Person | null> = { owner: "kato", member: "sato", guest: "tanaka", anonymous: null };
const everyone: Who[] = ["owner", "member", "guest", "anonymous"];
const signedIn: Who[] = ["owner", "member", "guest"];

const anchor = {
  version: 1,
  kind: "element",
  selector: "#cta-free",
  text: "無料で始める",
  prefix: null,
  suffix: null,
} as const;
const emptyImport = () =>
  new File([JSON.stringify({ format: "wild-thread/v1", threads: [] })], "import.json", { type: "application/json" });

const memberInvite = (api: Api) => {
  const row = api.db
    .select({ token: t.inviteLink.token })
    .from(t.inviteLink)
    .where(and(eq(t.inviteLink.role, "member"), isNull(t.inviteLink.revokedAt)))
    .get();
  if (!row) throw new Error("the demo data has no member invite");
  return row.token;
};

/** One valid call per procedure. The mapped type makes a procedure missing here a type error. */
const calls: { [N in keyof Router]: { [P in keyof Router[N]]: Row } } = {
  site: {
    check: { call: (c) => c.site.check(), allowed: everyone },
  },
  // The sign-up procedures do not look at who calls: "—" in the matrix.
  auth: {
    lookupInvite: { call: (c, api) => c.auth.lookupInvite({ token: memberInvite(api) }), allowed: everyone },
    // From the admin's origin, as the screens call them.
    join: {
      call: (_c, api, person) =>
        api.client(person, { Origin: api.config.publicOrigin }).auth.join({
          token: memberInvite(api),
          name: "新しい人",
          email: `join-${crypto.randomUUID()}@example.com`,
          password: "long-enough",
        }),
      allowed: everyone,
    },
    setup: {
      call: (_c, api, person) =>
        api
          .client(person, { Origin: api.config.publicOrigin })
          .auth.setup({ projectName: "新しい", name: "加藤", email: "owner@example.com", password: "long-enough" }),
      allowed: everyone,
      fresh: true,
    },
    me: { call: (c) => c.auth.me(), allowed: signedIn },
    // Cookie sessions only: a signed-in person calls from the admin here; bearer callers are refused further down.
    createLoginCode: {
      call: async (c, api, person) =>
        (person ? await api.cookieClient(person) : c).auth.createLoginCode({
          returnTo: "http://localhost:4320/pricing",
        }),
      allowed: signedIn,
    },
    // From the page the code was handed to, as the browser sends it; whoever the caller is otherwise.
    exchangeCode: {
      call: (_c, api, person) =>
        api
          .client(person, { Origin: "http://localhost:4320" })
          .auth.exchangeCode({ code: issueLoginCode(api.db, api.idOf("sato"), "http://localhost:4320", new Date()) }),
      allowed: everyone,
    },
    setupLocal: {
      call: (c) => c.auth.setupLocal({ projectName: "p", name: "n" }),
      allowed: [],
      everyoneGets: "LOCAL_MODE",
    },
  },
  project: {
    get: { call: (c) => c.project.get(), allowed: ["owner"] },
    rename: { call: (c) => c.project.rename({ name: "サイト改修" }), allowed: ["owner"] },
    addUrl: { call: (c) => c.project.addUrl({ url: "https://preview.example.com" }), allowed: ["owner"] },
    removeUrl: { call: (c) => c.project.removeUrl({ id: 1 }), allowed: ["owner"] },
    reissueInvite: { call: (c) => c.project.reissueInvite({ role: "guest" }), allowed: ["owner"] },
    removeMember: { call: (c, api) => c.project.removeMember({ userId: api.idOf("tanaka") }), allowed: ["owner"] },
    // Cookie sessions only, like createLoginCode.
    issueAgentKey: {
      call: async (c, api, person) =>
        (person ? await api.cookieClient(person) : c).project.issueAgentKey({ name: "Claude Code" }),
      allowed: ["owner"],
    },
    removeAgentKey: {
      call: async (c, api, person) => (person ? await api.cookieClient(person) : c).project.removeAgentKey({ id: 1 }),
      allowed: ["owner"],
    },
  },
  thread: {
    listForPage: { call: (c) => c.thread.listForPage({ pagePath: "/pricing" }), allowed: signedIn },
    list: { call: (c) => c.thread.list({ status: "all" }), allowed: signedIn },
    get: { call: (c, api) => c.thread.get({ id: api.threadOn(...demo.pricingButton) }), allowed: signedIn },
    create: {
      call: (c) =>
        c.thread.create({
          pagePath: "/",
          pageOrigin: "http://localhost:4320",
          anchor,
          pageVersion: null,
          body: "ボタンの色",
        }),
      allowed: signedIn,
    },
    // The writer rule is checked below; here each role uploads to a thread of their own.
    uploadScreenshot: {
      call: async (c) => {
        const { thread } = await c.thread.create({
          pagePath: "/",
          pageOrigin: "http://localhost:4320",
          anchor,
          pageVersion: null,
          body: "スクリーンショット付き",
        });
        return c.thread.uploadScreenshot({ threadId: thread.id, image: webp() });
      },
      allowed: signedIn,
    },
    reply: {
      call: (c, api) => c.thread.reply({ threadId: api.threadOn(...demo.pricingButton), body: "了解です" }),
      allowed: signedIn,
    },
    resolve: {
      call: (c, api) => c.thread.resolve({ threadId: api.threadOn(...demo.pricingButton) }),
      allowed: ["owner", "member"],
    },
    reopen: {
      call: (c, api) => c.thread.reopen({ threadId: api.threadOn(...demo.homeFeatures) }),
      allowed: ["owner", "member"],
    },
    delete: { call: (c, api) => c.thread.delete({ threadId: api.threadOn(...demo.homeHeading) }), allowed: ["owner"] },
    reportAnchors: {
      call: (c, api) =>
        c.thread.reportAnchors({ results: [{ threadId: api.threadOn(...demo.pricingTable), status: "found" }] }),
      allowed: signedIn,
    },
  },
  transfer: {
    exportMarkdown: {
      call: (c) => c.transfer.exportMarkdown({ status: "all", locale: "ja", timeZone: "Asia/Tokyo" }),
      allowed: ["owner"],
    },
    exportJson: { call: (c) => c.transfer.exportJson({ status: "all" }), allowed: ["owner"] },
    importJson: { call: (c) => c.transfer.importJson({ file: emptyImport() }), allowed: ["owner"] },
  },
};

describe("権限マトリクス（02-01 の7章）", () => {
  for (const [namespace, procedures] of Object.entries(calls)) {
    for (const [name, { call, allowed, everyoneGets, fresh }] of Object.entries(procedures as Record<string, Row>)) {
      for (const who of everyone) {
        const expected =
          everyoneGets ?? (allowed.includes(who) ? "通る" : who === "anonymous" ? "NOT_SIGNED_IN" : "ROLE_REQUIRED");
        test(`${namespace}.${name}：${who} は ${expected}`, async () => {
          const api = start(fresh ? { seeded: false } : {});
          const person = fresh ? null : personOf[who];
          const run = call(api.client(person), api, person);
          if (expected === "通る") await run;
          else expect(await reasonOf(run)).toBe(expected);
        });
      }
    }
  }

  test("auth.createLoginCode は cookie のセッションだけ。bearer のトークンでは NOT_SIGNED_IN", async () => {
    const api = start();
    const call = api.client("kato").auth.createLoginCode({ returnTo: "http://localhost:4320/pricing" });
    expect(await reasonOf(call)).toBe("NOT_SIGNED_IN");
  });

  test("エージェントのキーの発行と削除は cookie のセッションだけ。オーナーでも bearer のトークンでは NOT_SIGNED_IN", async () => {
    const api = start();
    const { agentKey } = await (await api.cookieClient("kato")).project.issueAgentKey({ name: "Claude Code" });
    const byToken = api.client("kato");
    expect(await reasonOf(byToken.project.issueAgentKey({ name: "別のキー" }))).toBe("NOT_SIGNED_IN");
    expect(await reasonOf(byToken.project.removeAgentKey({ id: agentKey.id }))).toBe("NOT_SIGNED_IN");
    expect((await byToken.project.get()).agentKeys).toEqual([agentKey]);
  });

  test("権限のない呼び出しは、入力の検証より先に弾く", async () => {
    const api = start();
    expect(await reasonOf(api.client(null).thread.get({ id: "not-a-uuid" }))).toBe("NOT_SIGNED_IN");
    expect(await reasonOf(api.client("tanaka").thread.resolve({ threadId: "not-a-uuid" }))).toBe("ROLE_REQUIRED");
  });

  test("thread.uploadScreenshot は、スレッドを書いた人だけ", async () => {
    const api = start();
    // The first comment of each is by kato, tanaka and sato in turn (design-spec 8).
    const byKato = api.threadOn(...demo.pricingButton);
    const byTanaka = api.threadOn(...demo.pricingTable);
    const bySato = api.threadOn(...demo.homeHeading);
    for (const [person, own, other] of [
      ["kato", byKato, byTanaka],
      ["sato", bySato, byKato],
      ["tanaka", byTanaka, bySato],
    ] as const) {
      const client = api.client(person);
      expect(await client.thread.uploadScreenshot({ threadId: own, image: webp() })).toEqual({ ok: true });
      expect(await reasonOf(client.thread.uploadScreenshot({ threadId: other, image: webp() }))).toBe("ROLE_REQUIRED");
    }
  });

  test("スクリーンショットの取得は、どのロールにも返し、未認証には返さない", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.pricingButton);
    await api.client("kato").thread.uploadScreenshot({ threadId, image: webp() });
    for (const person of ["kato", "sato", "tanaka"] as const) {
      expect((await api.request(`/screenshots/${threadId}.webp`, { as: person })).status).toBe(200);
    }
    const anonymous = await api.request(`/screenshots/${threadId}.webp`);
    expect(anonymous.status).toBe(401);
    expect((await plainErrorOf(anonymous)).data.reason).toBe("NOT_SIGNED_IN");
  });
});
