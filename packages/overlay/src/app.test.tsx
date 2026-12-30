import { ORPCError } from "@orpc/client";
import type { Thread, User } from "@wild-thread/contract";
import { deepActiveElement } from "@wild-thread/ui";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Api } from "./api";
import type { OverlayProps } from "./app";
import { choose, markOf, mountOverlay } from "./app.test-utils";
import { settle, thread } from "./test-utils";

const owner: User = { id: "u1", name: "加藤", email: "kato@example.com", role: "owner" };
const found = thread();
const lost: Thread = thread({
  id: "01a23ffe-e880-742e-b4a1-055b30c2237d",
  anchor: { version: 1, kind: "text", selector: "#gone", text: "年額なら2か月分お得", prefix: null, suffix: null },
});

let cleanup: (() => void) | undefined;
beforeEach(() => {
  document.body.innerHTML = '<main><a id="cta" href="#">申し込みはこちら</a></main>';
  history.replaceState(null, "", "/pricing");
});
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function fakeApi(
  over: {
    me?: () => Promise<{ user: User }>;
    reply?: () => Promise<unknown>;
    resolve?: () => Promise<unknown>;
    reopen?: () => Promise<unknown>;
    get?: () => Promise<{ thread: Thread }>;
  } = {},
) {
  const reportAnchors = vi.fn(async (_input: { results: { threadId: string; status: string }[] }) => ({
    ok: true as const,
  }));
  const api = {
    auth: { me: vi.fn(over.me ?? (async () => ({ user: owner }))) },
    thread: {
      listForPage: vi.fn(async () => ({ threads: [lost, found] })),
      reportAnchors,
      get: vi.fn(over.get ?? (async () => ({ thread: found }))),
      reply: vi.fn(over.reply ?? (async () => ({}))),
      resolve: vi.fn(over.resolve ?? (async () => ({ thread: { ...found, status: "resolved" } }))),
      reopen: vi.fn(over.reopen ?? (async () => ({ thread: found }))),
    },
  } as unknown as Api;
  return { api, reportAnchors };
}

function start({ api = fakeApi().api, ...props }: Partial<OverlayProps>) {
  const m = mountOverlay(api, props);
  cleanup = m.dispose;
  return m;
}

const markLabel = (root: ParentNode) => root.querySelector(".wt-mark-button")?.getAttribute("aria-label");

describe("ページ上の画面の状態（design-spec 6.1）", () => {
  test("未ログイン：印は「コメント」、ピンは出さず、サーバーに何も聞かない", async () => {
    const { api } = fakeApi();
    const { container } = start({ api, signedIn: () => false });
    await settle();
    expect(markLabel(container)).toBe("コメント");
    expect(container.querySelectorAll(".wt-pin")).toHaveLength(0);
    expect(api.auth.me).not.toHaveBeenCalled();
  });

  test("つながらない：印に「!」と、読み上げの名前", async () => {
    const { container } = start({ startOffline: true });
    await settle();
    expect(markLabel(container)).toBe("コメント サーバーに接続できません");
    expect(container.querySelector(".wt-alert-dot")).not.toBeNull();
  });

  test("読み込むと件数を出し、ピンを置き、見つかったかどうかをサーバーに記録する（6.6）", async () => {
    const { api, reportAnchors } = fakeApi();
    const { container } = start({ api });
    expect(container.querySelector(".wt-mark-button")?.getAttribute("aria-busy")).toBe("true");
    await vi.waitFor(() => expect(markLabel(container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    expect(container.querySelector(".wt-count-badge")?.textContent).toBe("2");
    expect(reportAnchors).toHaveBeenCalledWith({
      results: [
        { threadId: lost.id, status: "lost" },
        { threadId: found.id, status: "found" },
      ],
    });
    const pins = [...container.querySelectorAll(".wt-pin")];
    expect(pins.map((p) => p.getAttribute("aria-label"))).toEqual(["加藤のコメント"]);
  });

  test("トークンが使えない（削除された人など）なら、捨てて未ログインにする", async () => {
    const forgetToken = vi.fn();
    const { api } = fakeApi({
      me: async () => {
        throw new ORPCError("UNAUTHORIZED", { data: { reason: "ACCOUNT_REMOVED", requestId: "r" } });
      },
    });
    const { container } = start({ api, forgetToken });
    await vi.waitFor(() => expect(forgetToken).toHaveBeenCalled());
    await settle();
    expect(markLabel(container)).toBe("コメント");
  });

  test("リンクから来てトークンが使えなかったら、メニューのログインは、そのスレッドへ戻るように開く（02-01 の2章）", async () => {
    const { api } = fakeApi({
      me: async () => {
        throw new ORPCError("UNAUTHORIZED", { data: { reason: "NOT_SIGNED_IN", requestId: "r" } });
      },
    });
    const forgetToken = vi.fn();
    const login = vi.fn(async (_threadId: string | null) => "cancelled" as const);
    const m = start({ api, forgetToken, login, hash: { threadId: found.id, code: null } });
    await vi.waitFor(() => expect(forgetToken).toHaveBeenCalled());
    await settle();
    await choose(m, "ログイン");
    expect(login).toHaveBeenCalledWith(found.id);
  });

  test("リンクのスレッドがこのページの未解決のものなら、一覧のものを開き、二重に数えない（02-01 の2章、5）", async () => {
    const { api } = fakeApi();
    const m = start({ api, hash: { threadId: lost.id, code: null } });
    await vi.waitFor(() => expect(m.portal.querySelector(".wt-window")).not.toBeNull());
    await settle();
    expect(markLabel(m.container)).toBe("コメント 未解決2件");
  });

  test("起動のときにつながらなくても、再試行でサーバーが戻っていれば読み込む。ログインのコードは使い直さない", async () => {
    const { api } = fakeApi();
    const exchangeCode = vi.fn(async () => "ok" as const);
    const recheck = vi.fn(async () => "draw" as const);
    const m = start({
      api,
      startOffline: true,
      recheck,
      exchangeCode,
      hash: { threadId: null, code: "c" },
    });
    await settle();
    (m.container.querySelector(".wt-mark-button") as HTMLButtonElement).click();
    await settle();
    const retry = [...m.portal.querySelectorAll("button")].find((b) => b.textContent === "再試行");
    retry?.click();
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(exchangeCode).toHaveBeenCalledTimes(1);
  });

  test("ログインのコードを引き換えたあとで読み込みにつながらなくても、再試行でコードを使い直さない", async () => {
    let calls = 0;
    const { api } = fakeApi({
      me: async () => {
        calls += 1;
        if (calls === 1) throw new TypeError("Failed to fetch");
        return { user: owner };
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const exchangeCode = vi.fn(async () => "ok" as const);
    const m = start({ api, exchangeCode, hash: { threadId: null, code: "c" } });
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント サーバーに接続できません"));
    (m.container.querySelector(".wt-mark-button") as HTMLButtonElement).click();
    await settle();
    [...m.portal.querySelectorAll("button")].find((b) => b.textContent === "再試行")?.click();
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    expect(exchangeCode).toHaveBeenCalledTimes(1);
  });

  test("返信を送ったときにログインが切れていたら、ウィンドウと書いた文を残して失敗を知らせ、印は未ログインにする", async () => {
    const forgetToken = vi.fn();
    const login = vi.fn(async () => "cancelled" as const);
    const { api } = fakeApi({
      reply: async () => {
        throw new ORPCError("UNAUTHORIZED", { data: { reason: "NOT_SIGNED_IN", requestId: "r" } });
      },
    });
    const m = start({ api, forgetToken, login });
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    (m.container.querySelector(".wt-pin") as HTMLButtonElement).click();
    await settle();
    const field = m.portal.querySelector("textarea") as HTMLTextAreaElement;
    field.value = "内税です";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    field.form?.requestSubmit();
    await settle();
    expect(forgetToken).toHaveBeenCalled();
    expect(markLabel(m.container)).toBe("コメント");
    expect((m.portal.querySelector("textarea") as HTMLTextAreaElement).value).toBe("内税です");
    expect(m.portal.querySelector(".wt-window__error")?.textContent).toBe("返信できませんでした");

    // Closed with × while signed out: its pin is gone too, so focus goes to the mark, and ログイン no longer brings
    // the thread back (design-spec 6.2).
    (m.portal.querySelector(".wt-window__close") as HTMLButtonElement).click();
    await settle();
    expect(m.portal.querySelector("textarea")).toBeNull();
    expect(m.container.querySelector(".wt-pin")).toBeNull();
    await vi.waitFor(() => expect(deepActiveElement()).toBe(markOf(m)));
    await choose(m, "ログイン");
    expect(login).toHaveBeenCalledWith(null);
  });

  test("解決を押したときにログインが切れていたら、ウィンドウを残して知らせ、ログインから戻るとこのスレッドが開く（6.2）", async () => {
    const signedOut = new ORPCError("UNAUTHORIZED", { data: { reason: "NOT_SIGNED_IN", requestId: "r" } });
    let signedIn = true;
    const forgetToken = vi.fn(() => {
      signedIn = false;
    });
    // Whether the window was still open when ログイン was chosen: pressing the mark for its menu closes it.
    let windowAtLogin: Element | null | undefined;
    const login = vi.fn(async () => {
      windowAtLogin = m.portal.querySelector(".wt-window");
      signedIn = true;
      return "ok" as const;
    });
    const { api } = fakeApi({
      resolve: async () => {
        throw signedOut;
      },
    });
    const m = start({ api, signedIn: () => signedIn, forgetToken, login });
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    (m.container.querySelector(".wt-pin") as HTMLButtonElement).click();
    await settle();
    const resolve = [...m.portal.querySelectorAll("button")].find((b) => b.textContent === "解決");
    resolve?.click();
    await settle();
    expect(forgetToken).toHaveBeenCalled();
    expect(markLabel(m.container)).toBe("コメント");
    expect(m.portal.querySelector(".wt-window")).not.toBeNull();
    expect(m.portal.textContent).toContain("変更できませんでした");

    // The mark is pressed for the menu, which is a press outside the window: it closes, and the thread is kept. The
    // extension signs in without leaving the page; the page's script comes back with #wild-thread=<id>.
    const markButton = m.container.querySelector(".wt-mark-button") as HTMLButtonElement;
    markButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    await settle();
    expect(m.portal.querySelector(".wt-window")).toBeNull();
    await choose(m, "ログイン");
    expect(windowAtLogin).toBeNull();
    expect(login).toHaveBeenCalledWith(found.id);
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    await vi.waitFor(() => expect(m.portal.querySelector(".wt-window")?.textContent).toContain("ボタンの文言を"));
    expect(m.portal.textContent).not.toContain("変更できませんでした");
  });

  test("未解決に戻すときにログインが切れていても、ウィンドウを残して「変更できませんでした」", async () => {
    const resolved = thread({
      ...found,
      status: "resolved",
      resolvedBy: { id: "u1", name: "加藤" },
      resolvedAt: found.updatedAt,
    });
    const forgetToken = vi.fn();
    const { api } = fakeApi({
      get: async () => ({ thread: resolved }),
      reopen: async () => {
        throw new ORPCError("UNAUTHORIZED", { data: { reason: "NOT_SIGNED_IN", requestId: "r" } });
      },
    });
    (api.thread.listForPage as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ threads: [lost] });
    const m = start({ api, forgetToken, hash: { threadId: found.id, code: null } });
    await vi.waitFor(() => expect(m.portal.textContent).toContain("未解決に戻す"), { timeout: 4000 });
    [...m.portal.querySelectorAll("button")].find((b) => b.textContent === "未解決に戻す")?.click();
    await settle();
    expect(forgetToken).toHaveBeenCalled();
    expect(markLabel(m.container)).toBe("コメント");
    expect(m.portal.querySelector(".wt-window")).not.toBeNull();
    expect(m.portal.textContent).toContain("変更できませんでした");
  });

  test("ピンから開くと、ページを開いたときに読み込んだ内容をすぐ出し、裏で取り直す（6.2 読み込み中）", async () => {
    let answer: (value: { thread: Thread }) => void = () => {};
    const { api } = fakeApi({
      get: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    const m = start({ api });
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    (m.container.querySelector(".wt-pin") as HTMLButtonElement).click();
    await settle();
    expect(api.thread.get).toHaveBeenCalledWith({ id: found.id });
    const window = () => m.portal.querySelector(".wt-window");
    expect(window()?.textContent).toContain("ボタンの文言を");
    expect(window()?.getAttribute("aria-busy")).not.toBe("true");

    const later = {
      ...found,
      comments: [
        ...found.comments,
        {
          id: "01a23ffe-e880-742e-b4a1-055b30c2237e",
          authorName: "佐藤",
          authorId: "u2",
          body: "ほかの人の返信",
          createdAt: found.updatedAt,
        },
        {
          id: "01a23ffe-e880-742e-b4a1-055b30c2237f",
          authorName: "Claude Code",
          authorId: null,
          byAgent: true,
          body: "変更しました",
          createdAt: found.updatedAt,
        },
      ],
    };
    answer({ thread: later });
    await settle();
    expect(window()?.textContent).toContain("ほかの人の返信");
    // Only the agent's reply has the tag, between its name and the time (servers before 0.2.0 leave byAgent out).
    const tagged = [...m.portal.querySelectorAll(".wt-comment__meta")].filter((p) => p.querySelector(".wt-agent-tag"));
    expect(tagged.map((p) => [...p.children].map((el) => el.textContent).slice(0, 2))).toEqual([
      ["Claude Code", "AIAI エージェント"],
    ]);
  });

  test("拡張機能のログイン：ページを離れずにログインし、そのまま読み込み直す", async () => {
    let signedIn = false;
    const login = vi.fn(async () => {
      signedIn = true;
      return "ok" as const;
    });
    const { api } = fakeApi();
    const m = start({ api, signedIn: () => signedIn, login });
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント"));
    await choose(m, "ログイン");
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    expect(login).toHaveBeenCalledTimes(1);
    expect(location.pathname).toBe("/pricing");
  });

  test("拡張機能のログインでサーバーに届かなければ、つながらない表示にする", async () => {
    const { api } = fakeApi();
    const m = start({ api, signedIn: () => false, login: async () => "unreachable" as const });
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント"));
    await choose(m, "ログイン");
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント サーバーに接続できません"));
  });

  test("同じパスのまま描き直して箇所がページから外れたら、そのコメントだけ復元し直して記録する（6.6）", async () => {
    const { api, reportAnchors } = fakeApi();
    const m = start({ api });
    await vi.waitFor(() => expect(markLabel(m.container)).toBe("コメント 未解決2件"), { timeout: 4000 });
    reportAnchors.mockClear();
    // The page draws the same button again, as a new element.
    const main = document.querySelector("main") as HTMLElement;
    main.innerHTML = '<a id="cta" href="#">申し込みはこちら</a>';
    await vi.waitFor(() => expect(reportAnchors).toHaveBeenCalled(), { timeout: 4000 });
    expect(reportAnchors).toHaveBeenCalledWith({ results: [{ threadId: found.id, status: "found" }] });
    // Taken out for good: the comment joins those whose target is not found.
    reportAnchors.mockClear();
    main.innerHTML = "<p>別の中身</p>";
    await vi.waitFor(() => expect(reportAnchors).toHaveBeenCalled(), { timeout: 4000 });
    expect(reportAnchors).toHaveBeenCalledWith({ results: [{ threadId: found.id, status: "lost" }] });
  });

  test("サーバーにつながらなくなったら、つながらない状態にする", async () => {
    const { api } = fakeApi({
      me: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = start({ api });
    await vi.waitFor(() => expect(markLabel(container)).toBe("コメント サーバーに接続できません"));
  });
});
