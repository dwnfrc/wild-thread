import { afterEach, describe, expect, test, vi } from "vitest";
import { Dock, type DockProps } from "./dock";
import { key, mount, settle } from "./test-utils";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

const render = (props: Partial<DockProps>, locale: "ja" | "en" = "ja") => {
  const m = mount(() => <Dock state="idle" open={3} lost={1} {...props} />, locale);
  cleanup = m.dispose;
  const mark = m.container.querySelector<HTMLButtonElement>(".wt-mark-button");
  if (!mark) throw new Error("no mark");
  return { ...m, mark };
};

describe("Dock (design-spec 6.1)", () => {
  test("the mark carries the open count and its name says it", () => {
    const { container, mark } = render({});
    expect(container.querySelector(".wt-count-badge")?.textContent).toBe("3");
    expect(mark.getAttribute("aria-label")).toBe("コメント 未解決3件");
    expect(mark.getAttribute("aria-haspopup")).toBe("true");
  });

  test("no badge at 0 open", () => {
    const { container } = render({ open: 0 });
    expect(container.querySelector(".wt-count-badge")).toBeNull();
  });

  test("the menu: add, list (the panel on the page), and the not-found row with its count", async () => {
    const { portal } = render({ menuOpen: true });
    await settle();
    const items = [...portal.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent);
    expect(items).toEqual(["コメントを追加", "コメント一覧", "対象が見つからないコメント1件"]);
    // コメント一覧 opens the panel on the page (design-spec 6.13): nothing in the menu leads to a new tab.
    expect(portal.querySelector('[aria-label="新しいタブで開く"]')).toBeNull();
    // Rows are named by all their content, the count included.
    for (const item of portal.querySelectorAll('[role="menuitem"]'))
      expect(item.getAttribute("aria-labelledby")).toBeNull();
    expect(portal.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("wild-thread");
  });

  test("the not-found row only when there are such comments", async () => {
    const { portal } = render({ menuOpen: true, lost: 0 });
    await settle();
    expect(portal.querySelectorAll('[role="menuitem"]')).toHaveLength(2);
    expect(portal.querySelector('[role="separator"], hr')).toBeNull();
  });

  test("items call back", async () => {
    const onAddComment = vi.fn();
    const onOpenLost = vi.fn();
    const { portal } = render({ menuOpen: true, onAddComment, onOpenLost });
    await settle();
    // Kobalte selects on pointer up or a key, as a browser would; a synthetic click alone does not.
    const choose = async (item: HTMLElement | undefined) => {
      item?.focus();
      if (item) key(item, "Enter");
      await settle();
    };
    // menuOpen stays true here, so the menu is still there for the second choice.
    await choose(portal.querySelectorAll<HTMLElement>('[role="menuitem"]')[0]);
    await choose(portal.querySelectorAll<HTMLElement>('[role="menuitem"]')[2]);
    expect(onAddComment).toHaveBeenCalledOnce();
    expect(onOpenLost).toHaveBeenCalledOnce();
  });

  test("コメント一覧 calls back, and markRef receives the mark's button", async () => {
    const onOpenList = vi.fn();
    let received: HTMLButtonElement | undefined;
    const { portal, mark } = render({ menuOpen: true, onOpenList, markRef: (el) => (received = el) });
    expect(received).toBe(mark);
    await settle();
    const item = portal.querySelectorAll<HTMLElement>('[role="menuitem"]')[1];
    item?.focus();
    if (item) key(item, "Enter");
    await settle();
    expect(onOpenList).toHaveBeenCalledOnce();
  });

  test("signed out: no badge, and the menu holds only ログイン", async () => {
    const onLogin = vi.fn();
    const { container, portal, mark } = render({ state: "signed-out", menuOpen: true, onLogin });
    await settle();
    expect(container.querySelector(".wt-count-badge")).toBeNull();
    expect(mark.getAttribute("aria-label")).toBe("コメント");
    const items = portal.querySelectorAll<HTMLElement>('[role="menuitem"]');
    expect([...items].map((i) => i.textContent)).toEqual(["ログイン"]);
    items[0]?.focus();
    key(items[0] as HTMLElement, "Enter");
    await settle();
    expect(onLogin).toHaveBeenCalledOnce();
  });

  test("offline: a ! in place of the badge; the message names the box and describes 再試行, which gets focus (Kobalte #817)", async () => {
    const onRetry = vi.fn();
    const { container, portal, mark } = render({ state: "offline", menuOpen: true, onRetry });
    await settle();
    expect(container.querySelector(".wt-count-badge")).toBeNull();
    expect(container.querySelector(".wt-alert-dot")?.textContent).toBe("!");
    const box = portal.querySelector('[role="dialog"]');
    const message = box?.querySelector("p");
    expect(message?.textContent).toBe("サーバーに接続できません");
    expect(box?.getAttribute("aria-labelledby")).toBe(message?.id);
    const retry = box?.querySelector("button");
    expect(retry?.getAttribute("aria-describedby")).toBe(message?.id);
    expect(document.activeElement).toBe(retry);
    retry?.click();
    expect(onRetry).toHaveBeenCalledOnce();
    expect(mark.getAttribute("aria-label")).toBe("コメント サーバーに接続できません");
  });

  test("offline without menuOpen from outside: pressing the mark opens the box", async () => {
    const { portal, mark } = render({ state: "offline" });
    mark.click();
    await settle();
    expect(portal.querySelector('[role="dialog"]')?.textContent).toContain("サーバーに接続できません");
  });

  test("picking: the mark is a × named コメントをやめる, with the label beside it", () => {
    const onStopPicking = vi.fn();
    const { container, mark } = render({ state: "picking", onStopPicking });
    expect(mark.getAttribute("aria-label")).toBe("コメントをやめる");
    expect(container.querySelector(".wt-count-badge")).toBeNull();
    const pill = container.querySelector(".wt-mode");
    expect(pill?.textContent).toBe("コメントする場所をクリック");
    // Read with the × when it gets focus.
    expect(mark.getAttribute("aria-describedby")).toBe(pill?.id);
    mark.click();
    expect(onStopPicking).toHaveBeenCalledOnce();
  });

  test("touch says tap; English says it in English", () => {
    const touch = render({ state: "picking", touch: true });
    expect(touch.container.querySelector(".wt-mode")?.textContent).toBe("コメントする場所をタップ");
    touch.dispose();
    const en = render({}, "en");
    expect(en.mark.getAttribute("aria-label")).toBe("Comments, 3 open");
  });

  test("Esc closes the menu and focus goes back to the mark", async () => {
    const { portal, mark } = render({});
    mark.focus();
    key(mark, "Enter");
    await settle();
    expect(document.activeElement?.textContent).toBe("コメントを追加");
    key(document.activeElement as HTMLElement, "Escape");
    await vi.waitFor(() => expect(portal.querySelector('[role="menu"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(mark));
  });
});
