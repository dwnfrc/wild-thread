import { ORPCError } from "@orpc/client";
import type { Role, Thread, ThreadSummary, User } from "@wild-thread/contract";
import { afterEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";
import type { Api } from "./api";
import { environmentKey } from "./environment";
import { mount, settle } from "./test-utils";

const at = (day: number, time = "10:20") => `2026-12-${String(day).padStart(2, "0")}T${time}:00+09:00`;
const comment = (id: string, name: string, body: string, day: number) => ({
  id,
  authorName: name,
  authorId: null,
  body,
  createdAt: at(day),
});

function thread(id: string, options: { status?: "open" | "resolved"; day: number; replies?: string[] }): Thread {
  const first = comment(`${id}-c0`, "加藤", `${id} の最初のコメント`, options.day);
  return {
    id,
    pagePath: "/pricing",
    anchor: { version: 1, kind: "element", selector: "main a", text: `${id} の箇所`, prefix: null, suffix: null },
    pageVersion: null,
    status: options.status ?? "open",
    anchorStatus: "found",
    hasScreenshot: false,
    resolvedBy: options.status === "resolved" ? { id: "u1", name: "加藤" } : null,
    resolvedAt: options.status === "resolved" ? at(options.day) : null,
    createdAt: at(options.day),
    updatedAt: at(options.day),
    comments: [
      first,
      ...(options.replies ?? []).map((body, i) => comment(`${id}-c${i + 1}`, "佐藤", body, options.day)),
    ],
  };
}

const summaryOf = (t: Thread): ThreadSummary => {
  const { comments, ...rest } = t;
  const [first] = comments;
  if (!first) throw new Error("no comments");
  return { ...rest, firstComment: first, replyCount: comments.length - 1 };
};

const unauthorized = () => new ORPCError("UNAUTHORIZED", { data: { reason: "NOT_SIGNED_IN", requestId: "r" } });
const failed = (reason: string) => new ORPCError("BAD_REQUEST", { data: { reason, requestId: "r" } });

/** A fake server holding three comments: two open, one resolved. */
function fakeApi(options: { role?: Role; mode?: "shared" | "local"; siteUrls?: string[] } = {}) {
  const store = [
    thread("t1", { day: 6, replies: ["「14日間無料で試す」でどうでしょう"] }),
    thread("t2", { day: 5 }),
    thread("t3", { day: 4, status: "resolved" }),
  ];
  const user: User = { id: "u1", name: "加藤", email: "kato@example.com", role: options.role ?? "owner" };
  const list = vi.fn(async (input: { status: "open" | "resolved" | "all"; pagePath?: string }) => {
    const shown = store.filter((t) => input.status === "all" || t.status === input.status);
    return {
      threads: shown.map(summaryOf),
      counts: {
        open: store.filter((t) => t.status === "open").length,
        resolved: store.filter((t) => t.status === "resolved").length,
      },
      pages: store.length > 0 ? ["/pricing"] : [],
    };
  });
  const setStatus = (status: "open" | "resolved") =>
    vi.fn(async ({ threadId }: { threadId: string }) => {
      const t = store.find((x) => x.id === threadId);
      if (!t) throw new Error("missing");
      t.status = status;
      return { thread: summaryOf(t) };
    });
  return {
    store,
    api: {
      site: {
        check: async () => ({
          server: "wild-thread" as const,
          version: "0.1.0",
          mode: options.mode ?? "shared",
          projectName: "サイトリニューアル",
          needsSetup: false,
          siteUrls: options.siteUrls ?? ["http://localhost:4320", "https://*-myteam.vercel.app"],
        }),
      },
      auth: {
        me: async () => ({ user }),
        createLoginCode: vi.fn(async ({ returnTo }: { returnTo: string }) => ({
          redirectTo: `${returnTo}&wild-thread-code=c0de`,
        })),
      },
      thread: {
        list,
        get: vi.fn(async ({ id }: { id: string }) => {
          const t = store.find((x) => x.id === id);
          if (!t) throw new ORPCError("NOT_FOUND", { data: { reason: "THREAD_DELETED", requestId: "r" } });
          return { thread: t };
        }),
        resolve: setStatus("resolved"),
        reopen: setStatus("open"),
        delete: vi.fn(async () => ({ ok: true as const })),
      },
      transfer: {
        importJson: vi.fn(async () => ({ added: 1, updated: 2 })),
        exportMarkdown: vi.fn(async () => ({ markdown: "## /pricing" })),
        exportJson: vi.fn(async () => ({ json: {} })),
      },
      project: { addUrl: vi.fn(async ({ url }: { url: string }) => ({ id: 9, url })) },
    },
  };
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function start(api: unknown, path = "/comments") {
  history.replaceState(null, "", path);
  // The router read the URL when it was first imported; a browser reloads it with every page, a test does not.
  window.dispatchEvent(new PopStateEvent("popstate"));
  const m = mount(() => <App api={api as Api} />);
  cleanup = m.dispose;
  await settle();
  return m.container;
}

const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const rows = (root: ParentNode) => [...root.querySelectorAll<HTMLAnchorElement>(".wt-row")];
const detailText = (root: ParentNode) => root.querySelector(".wt-detail")?.textContent ?? "";

describe("コメント一覧（design-spec 6.3）", () => {
  test("未解決を並べ、1件目を右に開く。件数は今の絞り込みのもの", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    expect(rows(root).map((r) => r.querySelector(".wt-row__text")?.textContent)).toEqual([
      "t1 の最初のコメント",
      "t2 の最初のコメント",
    ]);
    expect(rows(root)[0]?.getAttribute("aria-current")).toBe("true");
    expect(root.querySelector(".wt-admin__count")?.textContent).toBe("未解決 2件");
    expect(detailText(root)).toContain("「14日間無料で試す」でどうでしょう");
    expect(root.querySelector(".wt-row__foot")?.textContent).toContain("返信 1");
  });

  test("行を押すとその中身を開き、URL に残る", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    rows(root)[1]?.click();
    await settle();
    expect(new URLSearchParams(location.search).get("thread")).toBe("t2");
    expect(rows(root)[1]?.getAttribute("aria-current")).toBe("true");
    expect(detailText(root)).toContain("t2 の最初のコメント");
  });

  test("中身では、エージェントの返信の名前の次に「AI」を出す", async () => {
    const { api, store } = fakeApi();
    Object.assign(store[0]?.comments[1] ?? {}, { authorName: "Claude Code", byAgent: true });
    const root = await start(api);
    const metas = [...root.querySelectorAll(".wt-detail__meta")];
    expect(metas.map((p) => p.querySelector("b")?.textContent)).toEqual(["加藤", "Claude Code"]);
    expect(metas.map((p) => p.querySelector("b")?.nextElementSibling?.textContent)).toEqual([
      expect.stringContaining("12/06"),
      "AIAI エージェント",
    ]);
  });

  test("「すべて」のときは、未解決と解決済みの件数を並べる", async () => {
    const { api } = fakeApi();
    const root = await start(api, "/comments?status=all");
    expect(root.querySelector(".wt-admin__count")?.textContent).toBe("未解決 2件、解決済み 1件");
    expect(rows(root)).toHaveLength(3);
  });

  test("解決すると今の絞り込みから外れ、次の行が開く", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    button(root, "解決")?.click();
    await settle();
    expect(api.thread.resolve).toHaveBeenCalledWith({ threadId: "t1" });
    expect(rows(root)).toHaveLength(1);
    expect(new URLSearchParams(location.search).get("thread")).toBe("t2");
    expect(detailText(root)).toContain("t2 の最初のコメント");
  });

  test("解決できなかったら、状態をそのままにして「変更できませんでした」", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    api.thread.resolve = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    button(root, "解決")?.click();
    await settle();
    expect(root.querySelector(".wt-detail .wt-result")?.textContent).toBe("変更できませんでした");
    expect(rows(root)).toHaveLength(2);
    expect(button(root, "解決")).toBeDefined();
  });

  test("メンバーには、エクスポート、インポート、⋯、設定が出ない。ゲストには解決も出ない", async () => {
    const member = await start(fakeApi({ role: "member" }).api);
    expect(button(member, "エクスポート")).toBeUndefined();
    expect(button(member, "インポート")).toBeUndefined();
    expect(member.querySelector('[aria-label="このコメントの操作"]')).toBeNull();
    expect([...member.querySelectorAll(".wt-admin__nav a")].map((a) => a.textContent)).toEqual(["コメント"]);
    expect(button(member, "解決")).toBeDefined();
    cleanup?.();

    const guest = await start(fakeApi({ role: "guest" }).api);
    expect(button(guest, "解決")).toBeUndefined();
    expect(button(guest, "ページで開く")).toBeDefined();
  });

  test("オーナーにはすべて出る", async () => {
    const root = await start(fakeApi().api);
    expect(button(root, "エクスポート")).toBeDefined();
    expect(button(root, "インポート")).toBeDefined();
    expect(root.querySelector('[aria-label="このコメントの操作"]')).not.toBeNull();
    expect([...root.querySelectorAll(".wt-admin__nav a")].map((a) => a.textContent)).toEqual(["コメント", "設定"]);
  });
});

describe("空、エラー、ログイン切れ（design-spec 6.3、02-01 の8章）", () => {
  test("まだコメントがなければ印と「まだコメントはありません」", async () => {
    const { api, store } = fakeApi();
    store.splice(0);
    const root = await start(api);
    expect(root.querySelector(".wt-inbox__notice")?.textContent).toBe("まだコメントはありません");
    expect(root.querySelector(".wt-admin__count")).toBeNull();
  });

  test("読み込み中は、空のときと同じ面を中身なしで出し、aria-busy で伝える", async () => {
    const { api } = fakeApi();
    api.thread.list.mockImplementation(() => new Promise(() => {}));
    const root = await start(api);
    const notice = root.querySelector(".wt-inbox__notice");
    expect(notice?.getAttribute("aria-busy")).toBe("true");
    expect(notice?.textContent).toBe("");
    expect(rows(root)).toHaveLength(0);
  });

  test("絞り込みで0件なら「該当するコメントはありません」", async () => {
    const { api, store } = fakeApi();
    for (const t of store) t.status = "resolved";
    const root = await start(api);
    expect(root.querySelector(".wt-inbox__notice")?.textContent).toBe("該当するコメントはありません");
  });

  test("読み込めなければ「読み込めませんでした」と再試行", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    const real = api.thread.list.getMockImplementation();
    api.thread.list.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    expect(root.querySelector(".wt-inbox__notice")?.textContent).toContain("読み込めませんでした");
    if (real) api.thread.list.mockImplementation(real);
    button(root, "再試行")?.click();
    await settle();
    expect(rows(root)).toHaveLength(2);
  });

  test("ログインが切れていたら、ログインに送り、戻り先を覚える", async () => {
    const { api } = fakeApi();
    api.thread.list.mockImplementation(async () => {
      throw unauthorized();
    });
    const root = await start(api, "/comments?status=all");
    expect(location.pathname).toBe("/login");
    expect(new URLSearchParams(location.search).get("next")).toBe("/comments?status=all");
    expect(root.querySelector("h1")?.textContent).toBe("ログイン");
  });
});

describe("中身（design-spec 6.3）", () => {
  test("中身だけ読み込めなければ、その場所に「読み込めませんでした」と再試行。直れば中身の見出しにフォーカス", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    const real = api.thread.get.getMockImplementation();
    api.thread.get.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api);
    expect(rows(root)).toHaveLength(2);
    const notice = root.querySelector(".wt-inbox .wt-inbox__notice");
    expect(notice?.textContent).toContain("読み込めませんでした");
    if (real) api.thread.get.mockImplementation(real);
    const retry = button(root, "再試行");
    retry?.focus();
    retry?.click();
    await settle();
    expect(detailText(root)).toContain("「14日間無料で試す」でどうでしょう");
    expect(document.activeElement?.classList.contains("wt-detail__path")).toBe(true);
  });

  test("開いたコメントがほかの人に削除されていたら、一覧を取り直して次の行を開く", async () => {
    const { api, store } = fakeApi();
    const root = await start(api);
    store.splice(0, 1);
    rows(root)[1]?.click();
    await settle();
    // Open the deleted one again: the server answers THREAD_DELETED, and the list comes back without it.
    history.replaceState(null, "", "/comments?thread=t1");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await settle();
    expect(rows(root)).toHaveLength(1);
    expect(detailText(root)).toContain("t2 の最初のコメント");
  });
});

describe("インポート（design-spec 6.5）", () => {
  async function choose(root: ParentNode) {
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("no file input");
    const file = new File(['{"format":"wild-thread/v1","threads":[]}'], "x.json", { type: "application/json" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  }

  test("結果を「N件追加、N件更新しました」と出し、一覧を取り直す", async () => {
    const { api } = fakeApi();
    const root = await start(api);
    const before = api.thread.list.mock.calls.length;
    await choose(root);
    expect(root.querySelector(".wt-inbox__tools .wt-result")?.textContent).toBe("1件追加、2件更新しました");
    expect(api.thread.list.mock.calls.length).toBeGreaterThan(before);
  });

  test("インポートしている間は「インポート」を押せず、読み込み中と伝える", async () => {
    const { api } = fakeApi();
    let finish: (value: { added: number; updated: number }) => void = () => {};
    api.transfer.importJson.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const root = await start(api);
    await choose(root);
    expect(button(root, "インポート")?.getAttribute("aria-disabled")).toBe("true");
    expect(button(root, "インポート")?.getAttribute("aria-busy")).toBe("true");
    finish({ added: 0, updated: 1 });
    await settle();
    expect(button(root, "インポート")?.getAttribute("aria-disabled")).toBeNull();
    expect(root.querySelector(".wt-inbox__tools .wt-result")?.textContent).toBe("0件追加、1件更新しました");
  });

  test("ファイルが合わなければ「読み込めないファイルです」、ほかの失敗は「インポートできませんでした」", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    api.transfer.importJson.mockImplementationOnce(async () => {
      throw failed("INVALID_IMPORT_FILE");
    });
    const root = await start(api);
    await choose(root);
    expect(root.querySelector(".wt-inbox__tools .wt-result")?.textContent).toBe("読み込めないファイルです");
    api.transfer.importJson.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    await choose(root);
    expect(root.querySelector(".wt-inbox__tools .wt-result")?.textContent).toBe("インポートできませんでした");
  });
});

describe("ページで開く（02-01 の2章の5、ADR-020、ADR-024）", () => {
  function fakeTab() {
    const tab = { opener: {} as unknown, location: { href: "" } };
    const open = vi.fn((..._args: unknown[]) => tab);
    vi.stubGlobal("open", open);
    return { tab, open };
  }

  test("* なしで当てはまる環境では、ログインのコードを付けて開く。開いた先から管理画面には触れない", async () => {
    const { api } = fakeApi();
    const { tab, open } = fakeTab();
    const root = await start(api);
    button(root, "ページで開く")?.click();
    await settle();
    expect(api.auth.createLoginCode).toHaveBeenCalledWith({
      returnTo: "http://localhost:4320/pricing#wild-thread=t1",
    });
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe("http://localhost:4320/pricing#wild-thread=t1&wild-thread-code=c0de");
  });

  test("コードを作れなければ、コードを付けずに開く", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { api } = fakeApi();
    api.auth.createLoginCode.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { tab } = fakeTab();
    const root = await start(api);
    button(root, "ページで開く")?.click();
    await settle();
    expect(tab.location.href).toBe("http://localhost:4320/pricing#wild-thread=t1");
  });

  test("ローカルでは、コードを付けずにそのまま開く", async () => {
    const { api } = fakeApi({ mode: "local", siteUrls: ["http://localhost:5173"] });
    const { open } = fakeTab();
    const root = await start(api);
    button(root, "ページで開く")?.click();
    await settle();
    expect(api.auth.createLoginCode).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("http://localhost:5173/pricing#wild-thread=t1", "_blank", "noopener");
  });

  test("開く環境がなければ「開く環境がありません」と出し、ページで開くを押せない", async () => {
    const { api } = fakeApi({ siteUrls: ["https://*-myteam.vercel.app"] });
    const { open } = fakeTab();
    const root = await start(api);
    expect(root.querySelector(".wt-inbox__no-environment")?.textContent).toContain("開く環境がありません");
    expect(button(root, "ページで開く")?.getAttribute("aria-disabled")).toBe("true");
    button(root, "ページで開く")?.click();
    await settle();
    expect(open).not.toHaveBeenCalled();
  });

  test("* だけで当てはまるページから開いたら、そのオリジンをこのときだけの開く環境にし、コードを付けない", async () => {
    const { api } = fakeApi();
    const { open } = fakeTab();
    const root = await start(api, "/comments?page=%2Fpricing&from=https%3A%2F%2Fpr-128-myteam.vercel.app");
    expect(root.querySelector(".wt-select--field .wt-select__value")?.textContent).toBe("pr-128-myteam.vercel.app");
    button(root, "ページで開く")?.click();
    await settle();
    expect(api.auth.createLoginCode).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith("https://pr-128-myteam.vercel.app/pricing#wild-thread=t1", "_blank", "noopener");
    expect(localStorage.getItem(environmentKey)).toBeNull();
  });

  test("ローカルで、まだないその PC のページから開いたら、サイトの URL に加える", async () => {
    const { api } = fakeApi({ mode: "local", siteUrls: ["http://localhost:5173"] });
    const root = await start(api, "/comments?from=http%3A%2F%2Flocalhost%3A8080");
    expect(api.project.addUrl).toHaveBeenCalledWith({ url: "http://localhost:8080" });
    expect(root.querySelector(".wt-select--field .wt-select__value")?.textContent).toBe("localhost:8080");
  });
});

describe("スマートフォン（design-spec 6.3）", () => {
  const happyDom = () => (window as unknown as { happyDOM: { setViewport(size: { width: number }): void } }).happyDOM;
  const wide = window.innerWidth;
  afterEach(() => {
    happyDom().setViewport({ width: wide });
  });

  // Back to the list with the header's コメント is a page load, checked in e2e/comments.spec.ts.
  test("一覧だけを出し、行を押すと中身だけにする。開く環境、エクスポート、インポート、⋯は出さない", async () => {
    happyDom().setViewport({ width: 375 });
    const { api } = fakeApi();
    const root = await start(api);
    expect(rows(root)).toHaveLength(2);
    expect(root.querySelector(".wt-detail")).toBeNull();
    rows(root)[0]?.click();
    await settle();
    expect(rows(root)).toHaveLength(0);
    expect(detailText(root)).toContain("t1 の最初のコメント");
    expect(root.querySelector(".wt-select--field")).toBeNull();
    expect(button(root, "エクスポート")).toBeUndefined();
    expect(button(root, "インポート")).toBeUndefined();
    expect(root.querySelector('[aria-label="このコメントの操作"]')).toBeNull();
  });

  test("開く環境がなければ、「ページで開く」を押せなくし、そのそばに「開く環境がありません」", async () => {
    happyDom().setViewport({ width: 375 });
    const { api } = fakeApi({ siteUrls: ["https://*-myteam.vercel.app"] });
    const root = await start(api, "/comments?thread=t1");
    expect(rows(root)).toHaveLength(0);
    const open = button(root, "ページで開く");
    expect(open?.getAttribute("aria-disabled")).toBe("true");
    const note = root.querySelector(".wt-detail__no-environment");
    expect(note?.textContent).toBe("開く環境がありません");
    expect(open?.getAttribute("aria-describedby")).toBe(note?.id);
  });
});

describe("ログアウト（design-spec 6.7）", () => {
  test("ログアウトすると、ログイン画面に移る", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    const root = await start(fakeApi().api);
    button(root, "ログアウト")?.click();
    await settle();
    expect(location.pathname).toBe("/login");
    expect(root.querySelector("h1")?.textContent).toBe("ログイン");
  });
});
