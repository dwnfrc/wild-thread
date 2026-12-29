import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Button, IconButton } from "./button";
import { Chip } from "./chip";
import { ConfirmDialog } from "./dialog";
import { TextArea, TextField } from "./field";
import { MenuContent, MenuItem, MenuRoot, MenuTrigger } from "./menu";
import { AgentTag, CountBadge, createAnnouncer, Initial, LostTag } from "./misc";
import { key, mount, settle } from "./test-utils";
import { PageWindow, PlaceQuote, WindowHeader } from "./window";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});
const use = (m: ReturnType<typeof mount>) => {
  cleanup = m.dispose;
  return m;
};

describe("Button", () => {
  test("the kind and the place are classes; disabled is a real disabled button", () => {
    const { container } = use(
      mount(() => (
        <>
          <Button variant="primary" size="overlay" disabled>
            返信
          </Button>
          <IconButton label="閉じる" size="overlay">
            ×
          </IconButton>
        </>
      )),
    );
    const [button, icon] = container.querySelectorAll("button");
    expect(button?.className).toBe("wt-button wt-button--primary wt-button--overlay");
    expect(button?.disabled).toBe(true);
    expect(button?.type).toBe("button");
    expect(icon?.getAttribute("aria-label")).toBe("閉じる");
  });
});

describe("TextField", () => {
  test("an error marks the input invalid and is read with it", () => {
    const { container } = use(
      mount(() => (
        <TextField
          name="email"
          type="email"
          label="メールアドレス"
          defaultValue="tanaka@client"
          error="メールアドレスの形が正しくありません"
        />
      )),
    );
    const input = container.querySelector("input");
    expect(input?.getAttribute("aria-invalid")).toBe("true");
    expect(input?.getAttribute("spellcheck")).toBe("false");
    const label = container.querySelector("label");
    expect(label?.textContent).toBe("メールアドレス");
    expect(label?.getAttribute("for")).toBe(input?.id);
    const error = container.querySelector(".wt-field__error");
    expect(error?.textContent).toBe("メールアドレスの形が正しくありません");
    expect(input?.getAttribute("aria-describedby")).toContain(error?.id ?? "-");
  });

  test("without an error the input is valid", () => {
    const { container } = use(mount(() => <TextField name="email" label="メールアドレス" />));
    expect(container.querySelector("input")?.getAttribute("aria-invalid")).toBeNull();
    expect(container.querySelector(".wt-field__error")).toBeNull();
  });
});

describe("TextArea (design-spec 6.10)", () => {
  const setup = () => {
    const submit = vi.fn();
    const { container } = use(
      mount(() => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <TextArea name="body" label="返信" />
        </form>
      )),
    );
    const textarea = container.querySelector("textarea");
    if (!textarea) throw new Error("no textarea");
    return { submit, textarea };
  };

  test("Ctrl+Enter and ⌘+Enter submit the field's form", () => {
    const { submit, textarea } = setup();
    expect(key(textarea, "Enter", { ctrlKey: true }).defaultPrevented).toBe(true);
    key(textarea, "Enter", { metaKey: true });
    expect(submit).toHaveBeenCalledTimes(2);
  });

  test("Enter alone is a new line, and Enter while converting only confirms the conversion", () => {
    const { submit, textarea } = setup();
    expect(key(textarea, "Enter").defaultPrevented).toBe(false);
    key(textarea, "Enter", { ctrlKey: true, isComposing: true });
    expect(submit).not.toHaveBeenCalled();
    expect(textarea.getAttribute("aria-label")).toBe("返信");
  });
});

test("Chip reports pressed", () => {
  const { container } = use(
    mount(() => {
      const [pressed, setPressed] = createSignal(false);
      return (
        <Chip pressed={pressed()} onChange={setPressed}>
          未解決
        </Chip>
      );
    }),
  );
  const chip = container.querySelector("button");
  expect(chip?.getAttribute("aria-pressed")).toBe("false");
  chip?.click();
  flush();
  expect(chip?.getAttribute("aria-pressed")).toBe("true");
});

describe("Menu", () => {
  const setup = (onSelect = vi.fn()) => {
    const m = use(
      mount(() => (
        <MenuRoot>
          <MenuTrigger>エクスポート</MenuTrigger>
          <MenuContent size="admin">
            <MenuItem onSelect={onSelect}>Markdown をコピー</MenuItem>
            <MenuItem>JSON をダウンロード</MenuItem>
          </MenuContent>
        </MenuRoot>
      )),
    );
    const trigger = m.container.querySelector("button");
    if (!trigger) throw new Error("no trigger");
    return { ...m, trigger, onSelect };
  };

  test("opened from the keyboard, focus is on the first item, so Enter selects it (Kobalte #822)", async () => {
    const { portal, trigger, onSelect } = setup();
    trigger.focus();
    key(trigger, "Enter");
    await settle();
    const items = portal.querySelectorAll<HTMLElement>('[role="menuitem"]');
    expect(items).toHaveLength(2);
    expect(document.activeElement).toBe(items[0]);
    key(items[0] as HTMLElement, "Enter");
    await settle();
    expect(onSelect).toHaveBeenCalledOnce();
  });

  test("Esc closes it and focus goes back to the button (design-spec 6.10)", async () => {
    const { portal, trigger } = setup();
    trigger.focus();
    key(trigger, "Enter");
    await settle();
    key(document.activeElement as HTMLElement, "Escape");
    // Closing takes a few frames (Kobalte waits for exit animations).
    await vi.waitFor(() => expect(portal.querySelector('[role="menu"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  test("focus sent into a closing menu goes back where it came from; from one of its parts to another, it is let go", async () => {
    const { portal, trigger } = setup();
    trigger.focus();
    key(trigger, "Enter");
    await settle();
    const items = portal.querySelectorAll<HTMLElement>('[role="menuitem"]');
    expect(document.activeElement).toBe(items[0]);
    // What a menu carries until it is taken out.
    portal.querySelector('[role="menu"]')?.setAttribute("data-closed", "");
    items[1]?.focus();
    expect(portal.contains(document.activeElement)).toBe(false);
    trigger.focus();
    items[1]?.focus();
    expect(document.activeElement).toBe(trigger);
  });

  test("Enter and Space end at the item: the page does not scroll, and what gets the focus next is not pressed", async () => {
    const { portal, trigger, onSelect } = setup();
    trigger.focus();
    key(trigger, "Enter");
    await settle();
    for (const name of ["Enter", " "]) {
      const pressed = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
      portal.querySelector('[role="menuitem"]')?.dispatchEvent(pressed);
      expect(pressed.defaultPrevented).toBe(true);
    }
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  test("a tap ends in the menu: no click follows, which would land on what lay under the item", async () => {
    const { portal, trigger } = setup();
    trigger.focus();
    key(trigger, "Enter");
    await settle();
    const item = portal.querySelector('[role="menuitem"]');
    const lifted = new Event("touchend", { bubbles: true, cancelable: true });
    item?.dispatchEvent(lifted);
    expect(lifted.defaultPrevented).toBe(true);
  });

  test("arrow keys move between the items", async () => {
    const { portal, trigger } = setup();
    trigger.focus();
    key(trigger, "Enter");
    await settle();
    key(document.activeElement as HTMLElement, "ArrowDown");
    await settle();
    const items = portal.querySelectorAll<HTMLElement>('[role="menuitem"]');
    expect(document.activeElement).toBe(items[1]);
  });
});

describe("PageWindow (Kobalte #817)", () => {
  const setup = (initialFocus?: "window") => {
    const close = vi.fn();
    const [opener, toggle] = [document.createElement("button"), document.createElement("button")];
    document.body.append(opener, toggle);
    const [open, setOpen] = createSignal(false);
    const m = use(
      mount(() => (
        <PageWindow
          open={open()}
          onClose={() => {
            close();
            setOpen(false);
          }}
          anchor={opener}
          toggle={toggle}
          returnFocus={opener}
          labelledBy="q"
          initialFocus={initialFocus}
        >
          <WindowHeader onClose={() => setOpen(false)}>
            <PlaceQuote id="q" kind="text" text="年額なら2か月分お得" />
          </WindowHeader>
          <TextArea name="body" label="返信" />
        </PageWindow>
      )),
    );
    const done = m.dispose;
    cleanup = () => {
      done();
      opener.remove();
      toggle.remove();
    };
    return { ...m, opener, toggle, open: setOpen, close };
  };

  test("opening moves focus into the field; it is a dialog named by the quote", async () => {
    const { portal, opener, open } = setup();
    opener.focus();
    open(true);
    await settle();
    const dialog = portal.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-labelledby")).toBe("q");
    expect(portal.querySelector("#q")?.textContent).toBe("「年額なら2か月分お得」");
    expect(document.activeElement).toBe(portal.querySelector("textarea"));
  });

  test("on a touch screen, opening moves focus to the window itself: no keyboard comes up over what is read", async () => {
    const { portal, open } = setup("window");
    open(true);
    await settle();
    expect(document.activeElement).toBe(portal.querySelector('[role="dialog"]'));
  });

  test("Esc closes it and focus goes back to what opened it", async () => {
    const { portal, opener, open, close } = setup();
    opener.focus();
    open(true);
    await settle();
    key(portal.querySelector("textarea") as HTMLElement, "Escape");
    await vi.waitFor(() => expect(portal.querySelector('[role="dialog"]')).toBeNull());
    expect(close).toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  test("a press outside closes it; one on what it opened beside, or on its toggle, is theirs to act on", async () => {
    const { opener, toggle, open, close } = setup();
    open(true);
    await settle();
    const press = async (el: Element) => {
      el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      await settle();
    };
    await press(opener);
    await press(toggle);
    expect(close).not.toHaveBeenCalled();
    await press(document.body);
    expect(close).toHaveBeenCalledOnce();
  });

  test("Esc while an input method is converting does not close it: the text being written stays (design-spec 1.3)", async () => {
    const { portal, open, close } = setup();
    open(true);
    await settle();
    key(portal.querySelector("textarea") as HTMLElement, "Escape", { isComposing: true });
    await settle();
    expect(portal.querySelector('[role="dialog"]')).not.toBeNull();
    expect(close).not.toHaveBeenCalled();
  });

  test("the close button is named 閉じる", async () => {
    const { portal, open } = setup();
    open(true);
    await settle();
    expect(portal.querySelector(".wt-window__close")?.getAttribute("aria-label")).toBe("閉じる");
  });
});

describe("ConfirmDialog (Kobalte #768)", () => {
  test("focus is trapped inside, and goes back to what opened it on close", async () => {
    const confirm = vi.fn();
    const opener = document.createElement("button");
    document.body.append(opener);
    const [open, setOpen] = createSignal(false);
    const m = use(
      mount(() => (
        <ConfirmDialog
          open={open()}
          onOpenChange={setOpen}
          title="このコメントと返信を削除しますか？"
          description="削除すると元に戻せません。"
          cancelLabel="キャンセル"
          confirmLabel="削除"
          onConfirm={confirm}
          returnFocus={opener}
        />
      )),
    );
    const done = m.dispose;
    cleanup = () => {
      done();
      opener.remove();
    };
    opener.focus();
    setOpen(true);
    await settle();
    const dialog = m.portal.querySelector('[role="alertdialog"]');
    expect(dialog?.textContent).toContain("削除すると元に戻せません。");
    expect(dialog?.contains(document.activeElement)).toBe(true);
    const buttons = dialog?.querySelectorAll("button");
    expect(buttons?.[1]?.className).toContain("wt-button--danger");
    buttons?.[1]?.click();
    expect(confirm).toHaveBeenCalledOnce();
    buttons?.[0]?.click();
    await vi.waitFor(() => expect(m.portal.querySelector('[role="alertdialog"]')).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
  });
});

describe("ConfirmDialog while sending, and with an explicit focus target", () => {
  test("busy: neither button can be pressed; closing sends focus to returnFocus", async () => {
    const target = document.createElement("button");
    document.body.append(target);
    const [open, setOpen] = createSignal(true);
    const [busy, setBusy] = createSignal(true);
    const m = use(
      mount(() => (
        <ConfirmDialog
          open={open()}
          onOpenChange={setOpen}
          title="t"
          description="d"
          cancelLabel="キャンセル"
          confirmLabel="削除"
          onConfirm={() => {}}
          busy={busy()}
          returnFocus={target}
        />
      )),
    );
    const done = m.dispose;
    cleanup = () => {
      done();
      target.remove();
    };
    await settle();
    const buttons = [...(m.portal.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button') ?? [])];
    // Not pressable, but still focusable, so focus is not dropped to body while sending.
    expect(buttons.map((b) => [b.disabled, b.getAttribute("aria-disabled")])).toEqual([
      [false, "true"],
      [false, "true"],
    ]);
    buttons[0]?.click();
    flush();
    expect(m.portal.querySelector('[role="alertdialog"]')).not.toBeNull();
    setBusy(false);
    flush();
    expect(buttons.map((b) => b.getAttribute("aria-disabled"))).toEqual([null, null]);
    setOpen(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(target));
  });
});

describe("small parts", () => {
  test("LostTag says 対象が見つからない, and Target not found in English", () => {
    const ja = use(mount(() => <LostTag />));
    expect(ja.container.textContent).toBe("対象が見つからない");
    ja.dispose();
    const en = use(mount(() => <LostTag />, "en"));
    expect(en.container.textContent).toBe("Target not found");
  });

  test("Initial shows the first character, surrogate pairs included, hidden from screen readers", () => {
    const { container } = use(mount(() => <Initial name="𠮷田" size="overlay" />));
    const initial = container.querySelector(".wt-initial");
    expect(initial?.textContent).toBe("𠮷");
    expect(initial?.getAttribute("aria-hidden")).toBe("true");
  });

  test("CountBadge is hidden at 0", () => {
    const { container } = use(
      mount(() => (
        <>
          <CountBadge count={0} />
          <CountBadge count={3} />
        </>
      )),
    );
    expect([...container.querySelectorAll(".wt-count-badge")].map((b) => b.textContent)).toEqual(["3"]);
  });

  test("the announcer says the same thing twice", async () => {
    const announcer = createAnnouncer();
    const { container } = use(mount(() => <announcer.Region />));
    const region = container.querySelector('[role="status"]');
    expect(region?.getAttribute("aria-live")).toBe("polite");
    announcer.announce("返信しました");
    await settle();
    expect(region?.textContent).toBe("返信しました");
    announcer.announce("返信しました");
    flush();
    expect(region?.textContent).toBe("");
    await settle();
    expect(region?.textContent).toBe("返信しました");
  });
});

describe("AgentTag", () => {
  test("shows AI and is read as AI エージェント", () => {
    const { container } = use(mount(() => <AgentTag size="overlay" />));
    const [shown, read] = container.querySelectorAll(".wt-agent-tag > span");
    expect(shown?.textContent).toBe("AI");
    expect(shown?.getAttribute("aria-hidden")).toBe("true");
    expect(read?.textContent).toBe("AI エージェント");
    expect(read?.className).toBe("wt-visually-hidden");
  });
});
