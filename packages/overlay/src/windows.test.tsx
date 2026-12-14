import { afterEach, describe, expect, test, vi } from "vitest";
import { mount, thread } from "./test-utils";
import { ComposeForm, ThreadState, ThreadView, type ThreadViewProps } from "./windows";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});
const use = <T extends { dispose: () => void }>(m: T) => {
  cleanup = m.dispose;
  return m;
};

const button = (root: ParentNode, name: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

function view(props: Partial<ThreadViewProps> = {}) {
  return use(
    mount(() => (
      <ThreadView
        thread={thread()}
        lost={false}
        screenshot={null}
        canChangeStatus
        reply=""
        replying={false}
        replyFailed={false}
        changing={false}
        changeFailed={false}
        quoteId="q"
        onClose={() => {}}
        onReply={() => {}}
        onSubmitReply={() => {}}
        onResolve={() => {}}
        onReopen={() => {}}
        {...props}
      />
    )),
  );
}

describe("スレッド（design-spec 6.2）", () => {
  test("箇所、コメント（頭文字、名前、日時、本文の改行）、返信の入力欄、解決", () => {
    const { container } = view();
    expect(container.querySelector("#q")?.textContent).toBe("申し込みはこちら");
    expect(container.querySelector(".wt-comment__name")?.textContent).toBe("加藤");
    expect(container.querySelector(".wt-initial")?.textContent).toBe("加");
    expect(container.querySelector("time")?.getAttribute("datetime")).toMatch(/-12-06T01:20/);
    expect(container.querySelector(".wt-comment__body")?.textContent).toBe("ボタンの文言を\nもう少し具体的に");
    expect(container.querySelector("textarea")?.getAttribute("aria-label")).toBe("返信");
    expect(container.querySelector("textarea")?.getAttribute("maxlength")).toBe("5000");
    expect(button(container, "解決")).toBeDefined();
    expect(button(container, "返信")?.disabled).toBe(true);
  });

  test("本文があれば返信を押せる。送っている間は押せない。失敗は入力を残して知らせる", () => {
    const sending = view({ reply: "確認します", replying: true, replyFailed: true });
    expect(button(sending.container, "返信")?.disabled).toBe(false);
    expect(button(sending.container, "返信")?.getAttribute("aria-disabled")).toBe("true");
    expect(sending.container.querySelector(".wt-window__error")?.textContent).toBe("返信できませんでした");
  });

  test("ゲストには解決を出さない", () => {
    const { container } = view({ canChangeStatus: false });
    expect(button(container, "解決")).toBeUndefined();
  });

  test("解決済み：解決した人と日付、未解決に戻す", () => {
    const year = new Date().getFullYear();
    const { container } = view({
      thread: thread({
        status: "resolved",
        resolvedBy: { id: "u1", name: "加藤" },
        resolvedAt: `${year}-12-06T03:00:00Z`,
      }),
      changeFailed: true,
    });
    expect(container.querySelector(".wt-resolved-note")?.textContent).toBe("解決済み加藤が 12/06 に解決");
    expect(button(container, "未解決に戻す")).toBeDefined();
    expect(button(container, "解決")).toBeUndefined();
    expect(container.querySelector(".wt-window__error")?.textContent).toBe("変更できませんでした");
  });

  test("対象が見つからない：タグと、コメントしたときの画面（2倍の画像）。前へ／次へ は端で押せない", () => {
    const previous = vi.fn();
    const { container } = view({
      lost: true,
      screenshot: { src: "blob:x", width: 181, height: 68 },
      nav: { previous, next: null },
    });
    expect(container.querySelector(".wt-lost-tag")?.textContent).toBe("対象が見つからない");
    const img = container.querySelector("img");
    expect(img?.getAttribute("alt")).toBe("コメントしたときの画面");
    expect(img?.getAttribute("srcset")).toBe("blob:x 2x");
    expect([img?.getAttribute("width"), img?.getAttribute("height")]).toEqual(["181", "68"]);
    // aria-disabled, so that the pressed button keeps focus at the end of the list.
    expect(button(container, "次へ")?.getAttribute("aria-disabled")).toBe("true");
    button(container, "前へ")?.click();
    expect(previous).toHaveBeenCalled();
  });
});

describe("コメントの入力（design-spec 6.1）", () => {
  test("箇所、入力欄、キャンセルとコメント。空のあいだと送っている間はコメントを押せない", () => {
    const anchor = thread().anchor;
    const empty = use(
      mount(() => (
        <ComposeForm
          anchor={{ ...anchor, kind: "text", text: "年額なら1か月分お得" }}
          body=""
          sending={false}
          failed={false}
          quoteId="c"
          onBody={() => {}}
          onSubmit={() => {}}
          onCancel={() => {}}
        />
      )),
    );
    expect(empty.container.querySelector("#c")?.textContent).toBe("「年額なら1か月分お得」");
    expect(empty.container.querySelector("textarea")?.getAttribute("aria-label")).toBe("コメント");
    expect(button(empty.container, "コメント")?.disabled).toBe(true);
    cleanup?.();
    const failed = use(
      mount(() => (
        <ComposeForm
          anchor={anchor}
          body="税込か税抜きか"
          sending
          failed
          quoteId="c"
          onBody={() => {}}
          onSubmit={() => {}}
          onCancel={() => {}}
        />
      )),
    );
    expect(button(failed.container, "コメント")?.getAttribute("aria-disabled")).toBe("true");
    expect(failed.container.querySelector(".wt-window__error")?.textContent).toBe("コメントできませんでした");
  });
});

describe("状態だけのウィンドウ", () => {
  test("削除されていた", () => {
    const { container } = use(
      mount(() => <ThreadState kind="deleted" retrying={false} labelId="s" onClose={() => {}} onRetry={() => {}} />),
    );
    expect(container.querySelector("#s")?.textContent).toBe("このコメントは削除されました");
  });

  test("読み込めない：再試行。取り直している間は押せず、読み込み中と伝える", () => {
    const retry = vi.fn();
    const { container } = use(
      mount(() => <ThreadState kind="failed" retrying labelId="s" onClose={() => {}} onRetry={retry} />),
    );
    expect(container.querySelector("#s")?.textContent).toBe("読み込めませんでした");
    const again = button(container, "再試行");
    expect(again?.getAttribute("aria-busy")).toBe("true");
    expect(again?.getAttribute("aria-disabled")).toBe("true");
    again?.click();
    expect(retry).not.toHaveBeenCalled();
  });
});
