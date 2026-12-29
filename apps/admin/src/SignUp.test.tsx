import { ORPCError } from "@orpc/client";
import type { User } from "@wild-thread/contract";
import { afterEach, describe, expect, test, vi } from "vitest";
import { App } from "./App";
import type { Api } from "./api";
import { mount, settle } from "./test-utils";

const failure = (code: string, reason: string) => new ORPCError(code, { data: { reason, requestId: "r" } });
const guest: User = { id: "u9", name: "田中", email: "tanaka@client.example.jp", role: "guest" };

/** A server before anyone began it (`needsSetup`), or one with an invite link for guests. */
function fakeApi(options: { mode?: "shared" | "local"; needsSetup?: boolean; projectName?: string | null } = {}) {
  let signedIn: User | null = null;
  let needsSetup = options.needsSetup ?? false;
  const api = {
    site: {
      check: vi.fn(async () => ({
        server: "wild-thread" as const,
        version: "0.1.0",
        mode: options.mode ?? "shared",
        projectName: needsSetup ? (options.projectName ?? null) : "サイトリニューアル",
        needsSetup,
        siteUrls: [],
      })),
    },
    auth: {
      me: vi.fn(async () => {
        if (!signedIn) throw failure("UNAUTHORIZED", "NOT_SIGNED_IN");
        return { user: signedIn };
      }),
      lookupInvite: vi.fn(async () => ({ projectName: "サイトリニューアル", role: "guest" as const })),
      join: vi.fn(async () => {
        signedIn = guest;
        return { user: guest };
      }),
      setup: vi.fn(async (input: { name: string; email: string }) => {
        needsSetup = false;
        signedIn = { id: "u1", name: input.name, email: input.email, role: "owner" };
        return { user: signedIn };
      }),
      setupLocal: vi.fn(async (input: { name: string }) => {
        needsSetup = false;
        signedIn = { id: "u1", name: input.name, email: "owner@local.invalid", role: "owner" };
        return { user: signedIn };
      }),
    },
    project: {
      get: async () => ({ name: "サイトリニューアル", urls: [], invites: [], members: [], agentKeys: [] }),
    },
    thread: { list: async () => ({ threads: [], counts: { open: 0, resolved: 0 }, pages: [] }) },
  };
  return api;
}

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

async function start(api: unknown, path: string) {
  history.replaceState(null, "", path);
  // The router read the URL when it was first imported; a browser reloads it with every page, a test does not.
  window.dispatchEvent(new PopStateEvent("popstate"));
  const m = mount(() => <App api={api as Api} />);
  cleanup = m.dispose;
  await settle();
  return m.container;
}

const field = (root: ParentNode, name: string) => root.querySelector<HTMLInputElement>(`input[name="${name}"]`);
async function fill(root: ParentNode, values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) {
    const el = field(root, name);
    if (!el) throw new Error(`no field ${name}`);
    el.value = value;
    el.dispatchEvent(new InputEvent("input", { bubbles: true }));
  }
  await settle();
}
async function submit(root: ParentNode) {
  root.querySelector<HTMLFormElement>("form")?.requestSubmit();
  await settle();
}
const errorOf = (root: ParentNode, name: string) =>
  field(root, name)?.closest(".wt-field")?.querySelector(".wt-field__error")?.textContent;

describe("参加（design-spec 6.8）", () => {
  test("プロジェクト名とロールを出し、作成したらコメント一覧へ", async () => {
    const api = fakeApi();
    const root = await start(api, "/invite/t0ken");
    expect(api.auth.lookupInvite).toHaveBeenCalledWith({ token: "t0ken" });
    expect(root.querySelector("h1")?.textContent).toBe("「サイトリニューアル」のレビューに招待されています");
    expect(root.querySelector(".wt-auth__head p")?.textContent).toBe("ゲストとして参加します");
    await fill(root, { name: "田中", email: "tanaka@client.example.jp", password: "password" });
    await submit(root);
    expect(api.auth.join).toHaveBeenCalledWith({
      token: "t0ken",
      name: "田中",
      email: "tanaka@client.example.jp",
      password: "password",
    });
    expect(location.pathname).toBe("/comments");
  });

  test("入力の誤りは欄の下に出し、送らない", async () => {
    const api = fakeApi();
    const root = await start(api, "/invite/t0ken");
    await fill(root, { name: " ", email: "tanaka@client", password: "pass" });
    await submit(root);
    expect(api.auth.join).not.toHaveBeenCalled();
    expect(errorOf(root, "name")).toBe("名前を入れてください");
    expect(errorOf(root, "email")).toBe("メールアドレスの形が正しくありません");
    expect(errorOf(root, "password")).toBe("パスワードは8文字以上にしてください");
  });

  test("使われているメールアドレスは欄の下に、回数の制限とつながらないときはボタンの上に出す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = fakeApi();
    api.auth.join.mockImplementationOnce(async () => {
      throw failure("CONFLICT", "EMAIL_TAKEN");
    });
    const root = await start(api, "/invite/t0ken");
    await fill(root, { name: "田中", email: "tanaka@client.example.jp", password: "password" });
    await submit(root);
    expect(errorOf(root, "email")).toBe("このメールアドレスはすでに使われています");
    api.auth.join.mockImplementationOnce(async () => {
      throw failure("TOO_MANY_REQUESTS", "RATE_LIMITED");
    });
    await submit(root);
    expect(root.querySelector(".wt-form-error")?.textContent).toBe("しばらく待ってからやり直してください");
    api.auth.join.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    await submit(root);
    expect(root.querySelector(".wt-form-error")?.textContent).toBe("サーバーに接続できません");
    expect(field(root, "email")?.value).toBe("tanaka@client.example.jp");
  });

  test("開いた時点で古い招待リンクなら、フォームを出さずに「この招待リンクは使えません」", async () => {
    const api = fakeApi();
    api.auth.lookupInvite.mockImplementationOnce(async () => {
      throw failure("NOT_FOUND", "INVITE_REVOKED");
    });
    const root = await start(api, "/invite/old");
    expect(root.querySelector("h1")?.textContent).toBe("この招待リンクは使えません");
    expect(root.querySelector("form")).toBeNull();
  });

  test("招待リンクを確かめられなければ「サーバーに接続できません」と再試行", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = fakeApi();
    api.auth.lookupInvite.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api, "/invite/t0ken");
    expect(root.querySelector(".wt-form-error")?.textContent).toBe("サーバーに接続できません");
    [...root.querySelectorAll("button")].find((b) => b.textContent === "再試行")?.click();
    await settle();
    expect(root.querySelector("h1")?.textContent).toBe("「サイトリニューアル」のレビューに招待されています");
  });
});

describe("参加：招待リンクの状態（design-spec 6.8）", () => {
  test("送る時点で古くなっていたら、入力を残してボタンの上に「この招待リンクは使えません」", async () => {
    const api = fakeApi();
    api.auth.join.mockImplementationOnce(async () => {
      throw failure("NOT_FOUND", "INVITE_REVOKED");
    });
    const root = await start(api, "/invite/t0ken");
    await fill(root, { name: "田中", email: "tanaka@client.example.jp", password: "password" });
    await submit(root);
    expect(root.querySelector(".wt-form-error")?.textContent).toBe("この招待リンクは使えません");
    expect(field(root, "name")?.value).toBe("田中");
  });

  test("形の崩れたリンクは、たずねずに「この招待リンクは使えません」", async () => {
    const api = fakeApi();
    const root = await start(api, "/invite/%E0%A4%A");
    expect(api.auth.lookupInvite).not.toHaveBeenCalled();
    expect(root.querySelector("h1")?.textContent).toBe("この招待リンクは使えません");
  });

  test("サーバーがリンクの形を断ったら（VALIDATION）、古いリンクと同じ", async () => {
    const api = fakeApi();
    api.auth.lookupInvite.mockImplementationOnce(async () => {
      throw failure("BAD_REQUEST", "VALIDATION");
    });
    const root = await start(api, `/invite/${"x".repeat(201)}`);
    expect(root.querySelector("h1")?.textContent).toBe("この招待リンクは使えません");
    expect(root.querySelector("button")).toBeNull();
  });

  test("管理画面全体の再試行で参加の画面が開いたら、招待リンクを確かめたあと見出しにフォーカス", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = fakeApi();
    const real = api.site.check.getMockImplementation();
    api.site.check.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api, "/invite/t0ken");
    const retry = [...root.querySelectorAll("button")].find((b) => b.textContent === "再試行");
    expect(retry).toBeDefined();
    if (real) api.site.check.mockImplementation(real);
    retry?.focus();
    retry?.click();
    await settle();
    expect(root.querySelector("form")).not.toBeNull();
    expect(document.activeElement).toBe(root.querySelector("h1"));
  });

  test("確かめるときに回数の制限に当たったら、文と再試行。通ったら見出しにフォーカス", async () => {
    const api = fakeApi();
    api.auth.lookupInvite.mockImplementationOnce(async () => {
      throw failure("TOO_MANY_REQUESTS", "RATE_LIMITED");
    });
    const root = await start(api, "/invite/t0ken");
    expect(root.querySelector(".wt-form-error")?.textContent).toBe("しばらく待ってからやり直してください");
    const retry = [...root.querySelectorAll("button")].find((b) => b.textContent === "再試行");
    retry?.focus();
    retry?.click();
    await settle();
    expect(root.querySelector("form")).not.toBeNull();
    expect(document.activeElement).toBe(root.querySelector("h1"));
  });

  test("再試行でもつながらなければ、同じ文をもう一度読み上げる", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = fakeApi();
    api.auth.lookupInvite.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    const root = await start(api, "/invite/t0ken");
    [...root.querySelectorAll("button")].find((b) => b.textContent === "再試行")?.click();
    await settle();
    expect(api.auth.lookupInvite).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[role="status"].wt-visually-hidden')?.textContent).toBe("サーバーに接続できません");
  });

  test("参加したら、戻るで参加のフォームに戻らない（履歴を置き換える）", async () => {
    const push = vi.spyOn(history, "pushState");
    const api = fakeApi();
    const root = await start(api, "/invite/t0ken");
    await fill(root, { name: "田中", email: "tanaka@client.example.jp", password: "password" });
    await submit(root);
    expect(location.pathname).toBe("/comments");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("はじめる（design-spec 6.8）", () => {
  test("共有：4つの欄で作り、設定へ進む", async () => {
    const api = fakeApi({ needsSetup: true });
    const root = await start(api, "/");
    expect(location.pathname).toBe("/setup");
    expect(root.querySelector("h1")?.textContent).toBe("wild-thread をはじめる");
    await fill(root, { projectName: "", name: "加藤", email: "kato@example.com", password: "password" });
    await submit(root);
    expect(errorOf(root, "projectName")).toBe("プロジェクト名を入れてください");
    expect(api.auth.setup).not.toHaveBeenCalled();
    await fill(root, { projectName: "サイトリニューアル" });
    await submit(root);
    expect(api.auth.setup).toHaveBeenCalledWith({
      projectName: "サイトリニューアル",
      name: "加藤",
      email: "kato@example.com",
      password: "password",
    });
    expect(location.pathname).toBe("/settings");
  });

  test("送るまでにほかの人がはじめていたら、はじめたあとと同じく開き直して、ログインへ進む", async () => {
    const api = fakeApi({ needsSetup: true });
    const root = await start(api, "/setup");
    // Someone else began the server after this screen asked: it now has an owner, and this browser is not signed in.
    api.auth.setup.mockImplementation(async () => {
      api.site.check.mockImplementation(async () => ({
        server: "wild-thread" as const,
        version: "0.1.0",
        mode: "shared",
        projectName: "先にはじめたプロジェクト",
        needsSetup: false,
        siteUrls: [],
      }));
      throw failure("CONFLICT", "ALREADY_SET_UP");
    });
    await fill(root, {
      projectName: "サイトリニューアル",
      name: "加藤",
      email: "kato@example.com",
      password: "password",
    });
    await submit(root);
    await vi.waitFor(() => expect(location.pathname).toBe("/login"));
    expect(root.querySelector("h1")?.textContent).toBe("ログイン");
    expect(root.textContent).not.toContain("サーバーに接続できません");
  });

  test("ローカル：プロジェクト名と名前だけで作り、コメント一覧へ進む", async () => {
    const api = fakeApi({ mode: "local", needsSetup: true });
    const root = await start(api, "/setup");
    expect(field(root, "email")).toBeNull();
    expect(field(root, "password")).toBeNull();
    await fill(root, { projectName: "サイトリニューアル", name: "加藤" });
    await submit(root);
    expect(api.auth.setupLocal).toHaveBeenCalledWith({ projectName: "サイトリニューアル", name: "加藤" });
    expect(location.pathname).toBe("/comments");
  });

  test("ローカルで、リポジトリにプロジェクトがすでにあれば、その名前を上に出して名前だけを聞く", async () => {
    const api = fakeApi({ mode: "local", needsSetup: true, projectName: "サイトリニューアル" });
    const root = await start(api, "/setup");
    expect(root.querySelector(".wt-auth__head small")?.textContent).toBe("サイトリニューアル");
    expect(field(root, "projectName")).toBeNull();
    await fill(root, { name: "佐藤" });
    await submit(root);
    expect(api.auth.setupLocal).toHaveBeenCalledWith({ name: "佐藤" });
  });

  test("送るまでにリポジトリのプロジェクトがなくなっていたら、プロジェクト名を聞き直す", async () => {
    const api = fakeApi({ mode: "local", needsSetup: true, projectName: "サイトリニューアル" });
    const root = await start(api, "/setup");
    // The project.json went away after the screen asked.
    api.site.check.mockImplementation(async () => ({
      server: "wild-thread" as const,
      version: "0.1.0",
      mode: "local" as const,
      projectName: null,
      needsSetup: true,
      siteUrls: [],
    }));
    api.auth.setupLocal.mockImplementationOnce(async () => {
      throw failure("BAD_REQUEST", "VALIDATION");
    });
    await fill(root, { name: "佐藤" });
    await submit(root);
    expect(location.pathname).toBe("/setup");
    expect(field(root, "name")?.value).toBe("佐藤");
    expect(errorOf(root, "projectName")).toBe("プロジェクト名を入れてください");
    expect(document.activeElement).toBe(field(root, "projectName"));
  });

  test("はじめたあと、つながらなくなっていたら「サーバーに接続できません」と再試行", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const api = fakeApi({ needsSetup: true });
    const root = await start(api, "/setup");
    await fill(root, {
      projectName: "サイトリニューアル",
      name: "加藤",
      email: "kato@example.com",
      password: "password",
    });
    api.site.check.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    await submit(root);
    expect(root.querySelector(".wt-form-error")?.textContent).toBe("サーバーに接続できません");
    expect(root.querySelector("form")).toBeNull();
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["再試行"]);
  });
});
