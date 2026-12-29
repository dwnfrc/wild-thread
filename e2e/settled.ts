import type { Page } from "@playwright/test";

/**
 * Waits until the page has done what the last step set going. Kobalte finishes some of its work a frame or a timer of
 * 0 or 1 ms later: it takes a closed menu off the screen, starts to notice presses outside, moves the focus, and
 * closes the menu an item was chosen from. On a slow machine all of that comes late, and a test, which goes on faster
 * than a person can, would act in between. Each round is a frame and a timer; one may set the next going.
 */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    for (let round = 0; round < 3; round++) {
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 1)));
    }
  });
}
