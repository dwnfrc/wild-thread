import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { reasonOf, useApiTestResources } from "../api-test-support";
import * as t from "../db/schema";

const { start } = useApiTestResources();

const releaseVersion = readFileSync(join(import.meta.dir, "..", "..", "..", "..", "release", "version"), "utf8").trim();

describe("site.check", () => {
  test("未認証で、動き方、プロジェクト名、サイトの URL、サーバーの版を返す", async () => {
    const api = start();
    expect(await api.client(null).site.check()).toEqual({
      server: "wild-thread",
      version: releaseVersion,
      mode: "shared",
      projectName: "サイトリニューアル",
      needsSetup: false,
      siteUrls: [
        "http://localhost:5173",
        "https://staging.example.com",
        "https://*-myteam.vercel.app",
        "http://localhost:4320",
      ],
    });
  });

  test("アカウントが1つもなければ needsSetup で、プロジェクト名は null", async () => {
    const api = start({ seeded: false });
    expect(await api.client(null).site.check()).toMatchObject({ needsSetup: true, projectName: null, siteUrls: [] });
  });
});

describe("project.get", () => {
  test("名前、サイトの URL、2本の招待リンク、削除されていないメンバーを返す", async () => {
    const api = start();
    const got = await api.client("kato").project.get();
    expect(got.name).toBe("サイトリニューアル");
    expect(got.urls.map((u) => u.url)).toEqual([
      "http://localhost:5173",
      "https://staging.example.com",
      "https://*-myteam.vercel.app",
      "http://localhost:4320",
    ]);
    const tokens = api.db.select().from(t.inviteLink).all();
    expect(got.invites).toEqual(
      (["member", "guest"] as const).map((role) => ({
        role,
        url: `http://localhost:4310/invite/${tokens.find((l) => l.role === role)?.token}`,
      })),
    );
    expect(got.members.map((m) => [m.name, m.email, m.role])).toEqual([
      ["加藤", "kato@example.com", "owner"],
      ["佐藤", "sato@example.com", "member"],
      ["田中", "tanaka@client.example.jp", "guest"],
    ]);

    await api.client("kato").project.removeMember({ userId: api.idOf("tanaka") });
    expect((await api.client("kato").project.get()).members.map((m) => m.name)).toEqual(["加藤", "佐藤"]);
  });

  test("生きている招待リンクがないロールには、作ってから返す", async () => {
    const api = start();
    api.db.update(t.inviteLink).set({ revokedAt: new Date() }).where(eq(t.inviteLink.role, "guest")).run();
    const got = await api.client("kato").project.get();
    const live = api.db
      .select()
      .from(t.inviteLink)
      .where(and(eq(t.inviteLink.role, "guest"), isNull(t.inviteLink.revokedAt)))
      .all();
    expect(live).toHaveLength(1);
    expect(got.invites[1]).toEqual({ role: "guest", url: `http://localhost:4310/invite/${live[0]?.token}` });
  });
});

describe("project.rename", () => {
  test("前後の空白を除いて保存する", async () => {
    const api = start();
    expect(await api.client("kato").project.rename({ name: "  サイト改修  " })).toEqual({ name: "サイト改修" });
    expect((await api.client(null).site.check()).projectName).toBe("サイト改修");
  });

  test("空、空白だけ、81文字以上は VALIDATION", async () => {
    const api = start();
    for (const name of ["", "   ", "あ".repeat(81)]) {
      expect(await reasonOf(api.client("kato").project.rename({ name }))).toBe("VALIDATION");
    }
  });
});

describe("project.addUrl と removeUrl", () => {
  test("パスとクエリを落としたオリジンで登録し、削除できる", async () => {
    const api = start();
    const added = await api.client("kato").project.addUrl({ url: "https://Preview.Example.com/pricing?x=1" });
    expect(added.url).toBe("https://preview.example.com");
    expect((await api.client(null).site.check()).siteUrls).toContain("https://preview.example.com");
    expect(await api.client("kato").project.removeUrl({ id: added.id })).toEqual({ ok: true });
    expect((await api.client(null).site.check()).siteUrls).not.toContain("https://preview.example.com");
  });

  test("形が違えば INVALID_URL、すでにあれば DUPLICATE_URL", async () => {
    const api = start();
    const owner = api.client("kato");
    for (const url of ["", "staging.example.com", "ftp://example.com", "https://a.*.example.com"]) {
      expect(await reasonOf(owner.project.addUrl({ url }))).toBe("INVALID_URL");
    }
    expect(await reasonOf(owner.project.addUrl({ url: "https://staging.example.com/pricing" }))).toBe("DUPLICATE_URL");
    expect(await reasonOf(owner.project.addUrl({ url: "x".repeat(2049) }))).toBe("VALIDATION");
  });

  test("removeUrl の ID が整数でなければ VALIDATION", async () => {
    const api = start();
    expect(await reasonOf(api.client("kato").project.removeUrl({ id: 0 }))).toBe("VALIDATION");
    expect(await reasonOf(api.client("kato").project.removeUrl({ id: 1.5 }))).toBe("VALIDATION");
  });
});

describe("project.reissueInvite", () => {
  test("そのロールの古いリンクを使えなくし、新しいリンクを返す", async () => {
    const api = start();
    const before = api.db.select().from(t.inviteLink).where(eq(t.inviteLink.role, "guest")).get();
    const reissued = await api.client("kato").project.reissueInvite({ role: "guest" });
    expect(reissued.role).toBe("guest");
    expect(reissued.url).toMatch(/^http:\/\/localhost:4310\/invite\/[A-Za-z0-9_-]{43}$/);
    expect(reissued.url).not.toContain(before?.token ?? "?");
    const old = api.db
      .select()
      .from(t.inviteLink)
      .where(eq(t.inviteLink.id, before?.id ?? -1))
      .get();
    expect(old?.revokedAt).toBeInstanceOf(Date);
    expect((await api.client("kato").project.get()).invites[1]?.url).toBe(reissued.url);
  });

  test("ロールがメンバーかゲストでなければ VALIDATION", async () => {
    const api = start();
    // @ts-expect-error The contract forbids the owner role; the server must also reject it.
    expect(await reasonOf(api.client("kato").project.reissueInvite({ role: "owner" }))).toBe("VALIDATION");
  });
});

describe("project.removeMember", () => {
  test("削除した日時を入れ、セッションとログインのコードを消し、コメントは残す", async () => {
    const api = start();
    const tanaka = api.idOf("tanaka");
    const later = new Date(Date.now() + 3_600_000);
    api.db.insert(t.session).values({ id: "s1", userId: tanaka, token: "tok", expiresAt: later }).run();
    api.db
      .insert(t.loginCode)
      .values({ codeHash: "h", userId: tanaka, returnOrigin: "http://x", expiresAt: later })
      .run();
    const comments = api.db.select().from(t.comment).where(eq(t.comment.userId, tanaka)).all().length;

    expect(await api.client("kato").project.removeMember({ userId: tanaka })).toEqual({ ok: true });
    expect(api.db.select().from(t.user).where(eq(t.user.id, tanaka)).get()?.removedAt).toBeInstanceOf(Date);
    expect(api.db.select().from(t.session).where(eq(t.session.userId, tanaka)).all()).toEqual([]);
    expect(api.db.select().from(t.loginCode).where(eq(t.loginCode.userId, tanaka)).all()).toEqual([]);
    expect(api.db.select().from(t.comment).where(eq(t.comment.userId, tanaka)).all()).toHaveLength(comments);

    // Removing again, or someone unknown, changes nothing.
    expect(await api.client("kato").project.removeMember({ userId: tanaka })).toEqual({ ok: true });
    expect(await api.client("kato").project.removeMember({ userId: "nobody" })).toEqual({ ok: true });
  });

  test("オーナーは CANNOT_REMOVE_OWNER、空の ID は VALIDATION", async () => {
    const api = start();
    expect(await reasonOf(api.client("kato").project.removeMember({ userId: api.idOf("kato") }))).toBe(
      "CANNOT_REMOVE_OWNER",
    );
    expect(await reasonOf(api.client("kato").project.removeMember({ userId: "" }))).toBe("VALIDATION");
  });
});
