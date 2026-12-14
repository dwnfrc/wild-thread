import { ORPCError } from "@orpc/client";
import type { User } from "@wild-thread/contract";
import { afterEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";
import type { Api } from "./api";
import { mount, settle } from "./test-utils";

const site = {
  server: "wild-thread" as const,
  version: "0.1.0",
  mode: "shared" as const,
  projectName: "サイトリニューアル",
  needsSetup: false,
  siteUrls: ["http://localhost:4320"],
};
const owner: User = { id: "u1", name: "加藤", email: "kato@example.com", role: "owner" };

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function start(api: unknown, path: string) {
  history.replaceState(null, "", path);
  const m = mount(() => <App api={api as Api} />);
  cleanup = m.dispose;
  return m;
}

const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

describe("管理画面を開いたとき（design-spec 6.7）", () => {
  test("サーバーにつながらなければ、ログインと同じ形で知らせ、再試行で開き直す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let down = true;
    const api = {
      site: {
        check: vi.fn(async () => {
          if (down) throw new TypeError("Failed to fetch");
          return site;
        }),
      },
      auth: {
        me: vi.fn(async () => {
          throw new ORPCError("UNAUTHORIZED", { data: { reason: "NOT_SIGNED_IN", requestId: "r" } });
        }),
      },
    };
    const { container } = start(api, "/comments");
    await settle();
    expect(container.querySelector(".wt-auth")).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("サーバーに接続できません");
    down = false;
    button(container, "再試行")?.click();
    await settle();
    expect(location.pathname).toBe("/login");
    expect(container.querySelector("h1")?.textContent).toBe("ログイン");
  });

  test("ログアウトできなかったら、画面はそのままで、ヘッダーで知らせる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 500 })),
    );
    const api = { site: { check: async () => site }, auth: { me: async () => ({ user: owner }) } };
    const { container } = start(api, "/comments");
    await settle();
    button(container, "ログアウト")?.click();
    await settle();
    expect(location.pathname).toBe("/comments");
    expect(container.querySelector(".wt-admin__logout-error")?.textContent).toBe("ログアウトできませんでした");
  });
});
