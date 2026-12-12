import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// UI, component and anchoring tests (ADR-012). Server tests run with bun test instead.
export default defineConfig({
  plugins: [solid()],
  test: {
    environment: "happy-dom",
    // Pages under test link stylesheets that are never fetched; count them as loaded instead of logging errors.
    environmentOptions: { happyDOM: { settings: { handleDisabledFileLoadingAsSuccess: true } } },
    include: ["apps/admin/**/*.test.{ts,tsx}", "apps/extension/src/**/*.test.{ts,tsx}", "packages/**/*.test.{ts,tsx}"],
    passWithNoTests: true,
    // packages/anchoring carries a line coverage target of 90% (02-01, section 10); make test fails below it.
    coverage: {
      enabled: true,
      provider: "v8",
      include: ["packages/anchoring/src/**"],
      exclude: ["**/*.test.ts", "packages/anchoring/src/test-document.ts"],
      reporter: ["text"],
      reportsDirectory: "artifacts/coverage",
      thresholds: { lines: 90 },
    },
  },
});
