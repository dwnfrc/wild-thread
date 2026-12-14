import { type JSX, render } from "@solidjs/web";
import { dictionaries } from "@wild-thread/i18n";
import { WordsProvider } from "@wild-thread/ui";
import { flush } from "solid-js";

export function mount(ui: () => JSX.Element) {
  const container = document.createElement("div");
  document.body.append(container);
  const dispose = render(
    () => (
      <WordsProvider locale="ja" dictionaries={dictionaries}>
        {ui()}
      </WordsProvider>
    ),
    container,
  );
  flush();
  return {
    container,
    dispose() {
      dispose();
      container.remove();
    },
  };
}

/** Lets effects, onSettled and promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  flush();
}
