import type { Api } from "./api";
import { Overlay, type OverlayProps } from "./app";
import { mount, settle } from "./test-utils";

/**
 * A browser keeps a focus move between two elements of a shadow root inside the root (DOM: the event's path ends where
 * both ends are the same). happy-dom 21 tells the document too, where Kobalte takes it for a move out of a window.
 */
const { dispatchEvent } = HTMLElement.prototype;
HTMLElement.prototype.dispatchEvent = function (event) {
  const from = event instanceof FocusEvent && event.composed ? event.relatedTarget : null;
  const root = this.getRootNode();
  const inside = root instanceof ShadowRoot && from instanceof Node && from.getRootNode() === root;
  const { type, bubbles } = event;
  return dispatchEvent.call(this, inside ? new FocusEvent(type, { relatedTarget: from, bubbles }) : event);
};

/**
 * The whole overlay inside its shadow root, as on a page, for someone signed in to a shared server. `props` change
 * what a test is about.
 */
export function mountOverlay(api: Api, props: Partial<OverlayProps> = {}) {
  const host = document.createElement("wild-thread-root");
  const root = host.attachShadow({ mode: "open" });
  document.body.append(host);
  const m = mount(
    () => (
      <Overlay
        server="http://localhost:4310"
        mode="shared"
        api={api}
        host={host}
        signedIn={() => true}
        forgetToken={() => {}}
        exchangeCode={async () => "ok"}
        login={async () => "cancelled" as const}
        fetchScreenshot={async () => new Blob()}
        capture={async () => null}
        hash={null}
        startOffline={false}
        recheck={async () => "draw"}
        stop={() => {}}
        {...props}
      />
    ),
    root,
  );
  return {
    ...m,
    dispose() {
      m.dispose();
      host.remove();
    },
  };
}

export type Mounted = ReturnType<typeof mountOverlay>;

export const press = (el: Element | undefined | null, key: string) =>
  el?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true }));

export const markOf = (m: Mounted) => m.container.querySelector(".wt-mark-button") as HTMLButtonElement;

/** Opens the mark's menu with the keyboard (as Kobalte's menu takes it); what it returns chooses `label`. */
export async function menuFor(m: Mounted, label: string): Promise<() => void> {
  markOf(m).focus();
  press(markOf(m), "Enter");
  await settle();
  const item = [...m.portal.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === label);
  if (!item) throw new Error(`no menu item ${label}`);
  item.focus();
  return () => press(item, "Enter");
}

/** Opens the mark's menu and chooses `label`. */
export async function choose(m: Mounted, label: string) {
  (await menuFor(m, label))();
  await settle();
}
