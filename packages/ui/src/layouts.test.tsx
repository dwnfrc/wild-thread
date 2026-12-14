import { afterEach, describe, expect, test, vi } from "vitest";
import { AdminLayout, AdminTitle, AuthHeading, AuthLayout, PopupStatus } from "./layouts";
import { mount } from "./test-utils";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});
const use = (m: ReturnType<typeof mount>) => {
  cleanup = m.dispose;
  return m;
};

describe("AdminLayout (P3)", () => {
  const hrefs = { comments: "/comments", settings: "/settings" };

  test("the current screen is marked and underlined; the product name is not translated", () => {
    const logout = vi.fn();
    const { container } = use(
      mount(() => (
        <AdminLayout
          projectName="サイトリニューアル"
          current="settings"
          hrefs={hrefs}
          user={{ name: "加藤" }}
          onLogout={logout}
          width="narrow"
        >
          <AdminTitle title="設定" />
        </AdminLayout>
      )),
    );
    const links = [...container.querySelectorAll("nav a")];
    expect(links.map((a) => [a.textContent, a.getAttribute("aria-current")])).toEqual([
      ["コメント", null],
      ["設定", "page"],
    ]);
    expect(links[1]?.querySelector(".wt-underline")).not.toBeNull();
    expect(container.querySelector(".wt-admin__product")?.getAttribute("translate")).toBe("no");
    expect(container.querySelector("main")?.className).toBe("wt-admin__main wt-admin__main--narrow");
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "ログアウト");
    button?.click();
    expect(logout).toHaveBeenCalledOnce();
  });

  test("the local mode has no ログアウト (no onLogout); the name and initial stay", () => {
    const { container } = use(
      mount(() => <AdminLayout projectName="p" current="comments" hrefs={hrefs} user={{ name: "加藤" }} />),
    );
    expect(container.textContent).not.toContain("ログアウト");
    expect(container.querySelector(".wt-admin__name")?.textContent).toBe("加藤");
    expect(container.querySelector("main")?.className).toBe("wt-admin__main");
  });

  test("the title carries the count beside it", () => {
    const { container } = use(mount(() => <AdminTitle title="コメント" count="未解決 4件" />));
    expect(container.querySelector("h1")?.textContent).toBe("コメント");
    expect(container.querySelector(".wt-admin__count")?.textContent).toBe("未解決 4件");
  });
});

test("AuthLayout (P2): the product name, the large mark, and the heading with the project above it", () => {
  const { container } = use(
    mount(() => (
      <AuthLayout>
        <AuthHeading project="サイトリニューアル" title="ログイン" />
      </AuthLayout>
    )),
  );
  expect(container.querySelector(".wt-auth__product")?.textContent).toBe("wild-thread");
  expect(container.querySelector(".wt-auth__mark")?.getAttribute("aria-hidden")).toBe("true");
  expect(container.querySelector(".wt-auth__head small")?.textContent).toBe("サイトリニューアル");
  expect(container.querySelector(".wt-auth__head h1")?.textContent).toBe("ログイン");
});

test("PopupStatus (P4): 接続中 with the project, 確認中, and the error colour when offline", () => {
  const connected = use(mount(() => <PopupStatus state="connected" project="サイトリニューアル" />));
  expect(connected.container.querySelector('[role="status"]')?.textContent).toBe("接続中サイトリニューアル");
  expect(connected.container.querySelector(".wt-status-dot")).not.toBeNull();
  connected.dispose();
  const checking = use(mount(() => <PopupStatus state="checking" project="サイトリニューアル" />));
  expect(checking.container.textContent).toBe("確認中");
  checking.dispose();
  const offline = use(mount(() => <PopupStatus state="offline" />));
  expect(offline.container.querySelector(".wt-popup__status--offline")?.textContent).toBe("サーバーに接続できません");
});
