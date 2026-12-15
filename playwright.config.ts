import { defineConfig, devices } from "@playwright/test";

// E2E runs in a container that shares the dev container's network and opens pages via localhost (docs/03_dev-setup.md, section 1).
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  // One sign-in per demo person for the whole run (e2e/sessions.ts).
  globalSetup: "./e2e/global-setup.ts",
  // The specs share the dev server's data: one at a time, so that comments a spec makes for a moment never show up in
  // another spec's lists and counts.
  workers: 1,
  reporter: [["list"]],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
