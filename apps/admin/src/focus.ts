/**
 * The screen changed under the button that had focus (再試行 that worked): focus goes to the new screen's heading,
 * which says what is there now. Runs after the change is on the screen; a focus the screen set itself is kept.
 */
export function focusHeading() {
  queueMicrotask(() => {
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    document.querySelector<HTMLElement>("h1[tabindex]")?.focus();
  });
}
