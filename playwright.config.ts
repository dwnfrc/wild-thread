import { defineConfig, devices } from "@playwright/test";

// E2E runs in a container that shares the dev container's network and opens pages via localhost (docs/03_dev-setup.md, section 1).
export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  reporter: [["list"]],
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
