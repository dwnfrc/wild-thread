import { describe, expect, test } from "vitest";
import { type Known, route, safeNext } from "./routes";

const q = (text = "") => new URLSearchParams(text);
const shared = (role: "owner" | "member" | "guest" | null): Known => ({
  mode: "shared",
  needsSetup: false,
  user: role ? { role } : null,
});

describe("管理画面のルート（02-01 の4章）", () => {
  test("/ はコメント一覧へ。未ログインならログインへ。アカウントがなければはじめるへ", () => {
    expect(route("/", q(), shared("member"))).toEqual({ redirect: "/comments" });
    expect(route("/", q(), shared(null))).toEqual({ redirect: "/login" });
    expect(route("/", q(), { mode: "shared", needsSetup: true, user: null })).toEqual({ redirect: "/setup" });
    expect(route("/setup", q(), { mode: "shared", needsSetup: true, user: null })).toEqual({ screen: "setup" });
  });

  test("未ログインで開いた画面は、ログインのあとに戻れるよう next に覚える", () => {
    expect(route("/comments", q("status=resolved&page=/pricing"), shared(null))).toEqual({
      redirect: `/login?${new URLSearchParams({ next: "/comments?status=resolved&page=%2Fpricing" })}`,
    });
    expect(route("/settings", q(), shared(null))).toEqual({ redirect: "/login?next=%2Fsettings" });
  });

  test("メンバーとゲストが設定を開くと、コメント一覧を出す（design-spec 6.7）", () => {
    expect(route("/settings", q(), shared("member"))).toEqual({ redirect: "/comments" });
    expect(route("/settings", q(), shared("guest"))).toEqual({ redirect: "/comments" });
    expect(route("/settings", q(), shared("owner"))).toEqual({ screen: "settings" });
  });

  test("ログイン済みでログインを開くと、行き先へ。ページ上から来たときはログインの画面が戻し方を決める", () => {
    expect(route("/login", q("next=/settings"), shared("owner"))).toEqual({ redirect: "/settings" });
    expect(route("/login", q(), shared("owner"))).toEqual({ redirect: "/comments" });
    expect(route("/login", q("return=http://localhost:4320/"), shared("owner"))).toEqual({ screen: "login" });
    expect(route("/login", q(), shared(null))).toEqual({ screen: "login" });
    expect(route("/setup", q(), shared(null))).toEqual({ redirect: "/login" });
  });

  test("ローカル：ログインと参加はなく、コメント一覧へ。はじめたあとの /setup も同じ", () => {
    const local: Known = { mode: "local", needsSetup: false, user: { role: "owner" } };
    for (const path of ["/", "/login", "/invite/abc", "/setup"])
      expect(route(path, q(), local)).toEqual({ redirect: "/comments" });
    expect(route("/comments", q(), local)).toEqual({ screen: "comments" });
    expect(route("/comments", q(), { mode: "local", needsSetup: true, user: null })).toEqual({ redirect: "/setup" });
  });

  test("next は管理画面の中のパスだけ（ほかのサイトへは送らない）", () => {
    expect(safeNext("/comments?status=all")).toBe("/comments?status=all");
    for (const bad of [
      null,
      "",
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example",
      "comments",
      "/\t/evil.example",
      "/.//evil.example",
      "/%2e//evil.example",
      "/a/..//evil.example",
      "/./\\evil.example",
    ])
      expect(safeNext(bad)).toBeNull();
  });
});
