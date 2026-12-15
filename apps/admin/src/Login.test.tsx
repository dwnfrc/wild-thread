import { ORPCError } from "@orpc/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Api } from "./api";
import { Login, type LoginProps } from "./Login";
import { mount, settle } from "./test-utils";

const siteUrls = ["http://localhost:4320", "https://*-myteam.vercel.app"];
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});

type MakeCode = (input: { returnTo: string; confirmed?: boolean }) => Promise<{ redirectTo: string }>;
const makeCode: MakeCode = async ({ returnTo }) => ({ redirectTo: `${returnTo}#wild-thread-code=c` });
const refuse: MakeCode = async () => {
  throw new ORPCError("FORBIDDEN", { data: { reason: "ORIGIN_NOT_ALLOWED", requestId: "r" } });
};

function setup(props: Partial<LoginProps>, make: MakeCode = makeCode) {
  const createLoginCode = vi.fn(make);
  const api = { auth: { createLoginCode } } as unknown as Api;
  const leave = vi.fn();
  const go = vi.fn();
  const onSignedIn = vi.fn(async () => {});
  const m = mount(() => (
    <Login
      api={api}
      projectName="サイトリニューアル"
      siteUrls={siteUrls}
      signedIn={false}
      returnTo={null}
      next={null}
      onSignedIn={onSignedIn}
      go={go}
      leave={leave}
      {...props}
    />
  ));
  cleanup = m.dispose;
  return { ...m, createLoginCode, leave, go, onSignedIn };
}

const text = (el: Element) => el.textContent?.replace(/\s+/g, " ").trim() ?? "";

describe("ログイン（design-spec 6.7）", () => {
  test("見出しの上にプロジェクト名。ページ上から来たときは、ボタンの下に戻り先", async () => {
    const { container } = setup({ returnTo: "http://localhost:4320/pricing" });
    await settle();
    expect(container.querySelector(".wt-auth__head small")?.textContent).toBe("サイトリニューアル");
    expect(container.querySelector("h1")?.textContent).toBe("ログイン");
    const note = container.querySelector(".wt-auth__note");
    expect(note && text(note)).toBe("ログインすると http://localhost:4320 に戻ります");
    expect(note?.querySelector('[translate="no"]')?.textContent).toBe("http://localhost:4320");
    const submit = [...container.querySelectorAll("button")].find((b) => b.textContent === "ログイン");
    expect(submit?.getAttribute("aria-describedby")).toBe(note?.id);
  });

  test("拡張機能から来たときは「ログインすると拡張機能に戻ります」。ログイン済みなら、すぐコードを付けて戻す", async () => {
    const back = "https://ebdmeajbnfgkeclbobifipolnaficofo.chromiumapp.org/";
    const first = setup({ returnTo: back });
    await settle();
    const note = first.container.querySelector(".wt-auth__note");
    expect(note && text(note)).toBe("ログインすると拡張機能に戻ります");
    first.dispose();
    const signedIn = setup({ signedIn: true, returnTo: back });
    await settle();
    expect(signedIn.container.querySelector("form")).toBeNull();
    expect(signedIn.createLoginCode).toHaveBeenCalledWith({ returnTo: back, confirmed: false });
    expect(signedIn.leave).toHaveBeenCalledWith(`${back}#wild-thread-code=c`);
  });

  test("拡張機能に戻すコードを作れなかったときは、読めない戻り先のアドレスを出さない", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const back = "https://ebdmeajbnfgkeclbobifipolnaficofo.chromiumapp.org/";
    const { container } = setup({ signedIn: true, returnTo: back }, async () => {
      throw new TypeError("Failed to fetch");
    });
    await settle();
    expect(container.querySelector("h1")?.textContent).toBe("元のページに戻りますか");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("サーバーに接続できません");
    expect(container.querySelector(".wt-auth__origin")).toBeNull();
  });

  test("サイトの URL に当てはまらない戻り先は、戻り先として出さない", async () => {
    const { container } = setup({ returnTo: "https://evil.example/" });
    await settle();
    expect(container.querySelector(".wt-auth__note")).toBeNull();
  });

  test("ログインのあとで、誰かを聞けなかったら、つながらないと出してボタンを押せる状態に戻す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { container, go, onSignedIn } = setup({});
    onSignedIn.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    container.querySelector("form")?.requestSubmit();
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("サーバーに接続できません");
    expect(go).not.toHaveBeenCalled();
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "ログイン");
    expect(button?.getAttribute("aria-disabled")).toBeNull();
  });

  test("ログイン済みで、* なしで当てはまる戻り先には、画面を出さずにコードを付けて戻す", async () => {
    const { container, createLoginCode, leave } = setup({
      signedIn: true,
      returnTo: "http://localhost:4320/pricing",
    });
    await settle();
    expect(container.querySelector("form")).toBeNull();
    expect(createLoginCode).toHaveBeenCalledWith({ returnTo: "http://localhost:4320/pricing", confirmed: false });
    expect(leave).toHaveBeenCalledWith("http://localhost:4320/pricing#wild-thread-code=c");
  });

  test("ログイン済みで、* で当てはまる戻り先は、確かめてから戻す", async () => {
    const { container, createLoginCode, leave } = setup({
      signedIn: true,
      returnTo: "https://pr-128-myteam.vercel.app/",
    });
    await settle();
    expect(container.querySelector("h1")?.textContent).toBe("元のページに戻りますか");
    expect(container.querySelector(".wt-auth__origin")?.textContent).toBe("https://pr-128-myteam.vercel.app");
    expect(createLoginCode).not.toHaveBeenCalled();
    container.querySelector("form")?.requestSubmit();
    await settle();
    expect(createLoginCode).toHaveBeenCalledWith({ returnTo: "https://pr-128-myteam.vercel.app/", confirmed: true });
    expect(leave).toHaveBeenCalledWith("https://pr-128-myteam.vercel.app/#wild-thread-code=c");
  });

  test("戻すためのコードを作れなかったら、戻り先と「戻る」の上にエラーを出し、「戻る」でやり直す", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let down = true;
    const { container, leave } = setup({ signedIn: true, returnTo: "http://localhost:4320/pricing" }, async (input) => {
      if (down) throw new TypeError("Failed to fetch");
      return makeCode(input);
    });
    await settle();
    expect(container.querySelector("h1")?.textContent).toBe("元のページに戻りますか");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("サーバーに接続できません");
    down = false;
    container.querySelector("form")?.requestSubmit();
    await settle();
    expect(leave).toHaveBeenCalledWith("http://localhost:4320/pricing#wild-thread-code=c");
  });

  test("サイトの URL に当てはまらない戻り先なら、管理画面に進む", async () => {
    const { go, leave } = setup({ signedIn: true, returnTo: "https://evil.example/" }, refuse);
    await settle();
    expect(leave).not.toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith("/comments");
  });

  test.each([
    [401, { code: "INVALID_EMAIL_OR_PASSWORD" }, "メールアドレスかパスワードが違います"],
    [401, { code: "ACCOUNT_REMOVED" }, "このアカウントは使えません"],
    [429, { message: "Too many requests" }, "しばらく待ってからやり直してください"],
    [500, {}, "サーバーに接続できません"],
  ])("ログインに失敗したら（%i）、ボタンの上に理由を出し、入力を残す", async (status, body, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    );
    const { container, go } = setup({});
    const email = container.querySelector<HTMLInputElement>('input[name="email"]');
    if (!email) throw new Error("no email field");
    email.value = "kato@example.com";
    email.dispatchEvent(new Event("input", { bubbles: true }));
    container.querySelector("form")?.requestSubmit();
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(container.querySelector<HTMLInputElement>('input[name="email"]')?.value).toBe("kato@example.com");
    expect(go).not.toHaveBeenCalled();
  });

  test("ログインできたら、開こうとしていた管理画面へ。ページ上から来たときはコードを付けてすぐ戻す", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    const first = setup({ next: "/settings" });
    first.container.querySelector("form")?.requestSubmit();
    await settle();
    expect(first.onSignedIn).toHaveBeenCalled();
    expect(first.go).toHaveBeenCalledWith("/settings");
    cleanup?.();

    const second = setup({ returnTo: "https://pr-128-myteam.vercel.app/x" });
    second.container.querySelector("form")?.requestSubmit();
    await settle();
    expect(second.leave).toHaveBeenCalledWith("https://pr-128-myteam.vercel.app/x#wild-thread-code=c");
  });
});
