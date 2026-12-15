import { render } from "@solidjs/web";
import { dictionaries } from "@wild-thread/i18n";
import { WordsProvider } from "@wild-thread/ui";
import { flush } from "solid-js";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { Connection, Message, Send } from "./messages";
import { Popup } from "./popup";

const server = "http://localhost:4310";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function settle() {
  for (let i = 0; i < 4; i++) {
    flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  flush();
}

function fakeSend(connection: () => Promise<Connection>) {
  const asked: Message[] = [];
  const send = vi.fn(async (message: Message) => {
    asked.push(message);
    return connection();
  }) as unknown as Send;
  return { send, asked };
}

async function open(send: Send, saved: string | null = null) {
  const container = document.createElement("div");
  document.body.append(container);
  const dispose = render(
    () => (
      <WordsProvider locale="ja" dictionaries={dictionaries}>
        <Popup send={send} saved={saved} />
      </WordsProvider>
    ),
    container,
  );
  cleanup = () => {
    dispose();
    container.remove();
  };
  await settle();
  return container;
}

const field = (root: ParentNode) => root.querySelector<HTMLInputElement>('input[name="server-url"]');
const status = (root: ParentNode) => root.querySelector(".wt-popup__status");
async function save(root: ParentNode, value: string) {
  const input = field(root);
  if (!input) throw new Error("no field");
  input.value = value;
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  await settle();
  root.querySelector("form")?.requestSubmit();
  await settle();
}

const connected = (over: Partial<Extract<Connection, { state: "connected" }>> = {}): Connection => ({
  state: "connected",
  server,
  mode: "shared",
  siteUrls: [],
  projectName: "サイトリニューアル",
  needsSetup: false,
  ...over,
});

describe("拡張機能の設定（design-spec 6.9）", () => {
  test("サーバーの URL をまだ入れていなければ、入力欄と「保存」だけ", async () => {
    const root = await open(fakeSend(async () => ({ state: "none" })).send);
    expect(field(root)?.value).toBe("");
    expect(root.querySelector("button")?.textContent).toBe("保存");
    expect(status(root)).toBeNull();
  });

  test("保存すると確かめ、確かめている間は「確認中」、つながればプロジェクト名", async () => {
    let answer: (c: Connection) => void = () => {};
    const { send, asked } = fakeSend(() => new Promise<Connection>((resolve) => (answer = resolve)));
    const root = await open(send);
    await save(root, "http://localhost:4310/admin");
    expect(asked).toContainEqual({ kind: "connect", server });
    expect(field(root)?.value).toBe(server);
    expect(status(root)?.textContent).toBe("確認中");
    expect(status(root)?.getAttribute("role")).toBe("status");
    answer(connected());
    await settle();
    expect(status(root)?.textContent).toBe("接続中サイトリニューアル");
  });

  test("保存したサーバーがあれば、URL と「確認中」で開き、確かめ直す", async () => {
    let answer: (c: Connection) => void = () => {};
    const { send, asked } = fakeSend(() => new Promise<Connection>((resolve) => (answer = resolve)));
    const root = await open(send, server);
    expect(field(root)?.value).toBe(server);
    expect(status(root)?.textContent).toBe("確認中");
    expect(asked.map((m) => m.kind)).toEqual(["check"]);
    answer(connected());
    await settle();
    expect(status(root)?.querySelector("b")?.textContent).toBe("サイトリニューアル");
  });

  test("はじめる前のサーバーは「接続中」だけ", async () => {
    const root = await open(fakeSend(async () => connected({ needsSetup: true, projectName: null })).send, server);
    expect(status(root)?.textContent).toBe("接続中");
  });

  test("つながらない、断られた、background が答えないときは「サーバーに接続できません」", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const connection of [
      async (): Promise<Connection> => ({ state: "offline", server, remembered: null }),
      async (): Promise<Connection> => ({ state: "refused", server, localOnly: false }),
      async (): Promise<Connection> => {
        throw new Error("no answer");
      },
    ]) {
      const root = await open(fakeSend(connection).send, server);
      expect(status(root)?.textContent).toBe("サーバーに接続できません");
      expect(status(root)?.classList.contains("wt-popup__status--offline")).toBe(true);
      cleanup?.();
      cleanup = undefined;
    }
  });

  test("http(s) の URL として読めなければ、確かめずに欄の下に「URL の形が正しくありません」", async () => {
    const { send, asked } = fakeSend(async () => connected());
    const root = await open(send);
    for (const value of ["review.example.com", "", "ftp://example.com"]) {
      await save(root, value);
      expect(root.querySelector(".wt-field__error")?.textContent).toBe("URL の形が正しくありません");
      expect(field(root)?.getAttribute("aria-invalid")).toBe("true");
    }
    expect(asked.some((m) => m.kind === "connect")).toBe(false);
    expect(document.activeElement).toBe(field(root));
  });
});
