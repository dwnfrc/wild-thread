import { createSignal, onSettled } from "solid-js";
import { logError } from "./api";

/** How long 「コピーしました」 stays (design-spec 6.10). */
const copiedFor = 3000;

/**
 * Copying one of several texts, told apart by `what`. `result(what)` is whether it was copied, undefined when there is
 * nothing to say. A failure stays, since the text is then to be copied by hand.
 */
export function createCopier<T extends string>(done: (what: T, ok: boolean) => void) {
  const [copied, setCopied] = createSignal<{ what: T; ok: boolean } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    clearTimeout(timer);
    setCopied(null);
  };
  onSettled(() => () => clearTimeout(timer));
  return {
    clear,
    result: (what: T): boolean | undefined => {
      const c = copied();
      return c?.what === what ? c.ok : undefined;
    },
    async copy(what: T, text: string): Promise<void> {
      clear();
      try {
        if (!navigator.clipboard) throw new Error("no clipboard");
        await navigator.clipboard.writeText(text);
      } catch (error) {
        logError(`could not copy (${what})`, error);
        setCopied({ what, ok: false });
        return done(what, false);
      }
      setCopied({ what, ok: true });
      timer = setTimeout(() => setCopied(null), copiedFor);
      done(what, true);
    },
  };
}
