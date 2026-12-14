import solid from "@solidjs/vite-plugin";
import { wildThreadTokens } from "@wild-thread/tokens/vite";
import { defineConfig } from "vitest/config";

// UI, component and anchoring tests (ADR-012). Server tests run with bun test instead.
export default defineConfig({
  plugins: [solid(), wildThreadTokens()],
  // The browser builds of Solid, also for the libraries built on it. Left to Node, Kobalte and @solid-primitives
  // would load Solid's server build next to the browser one, and two Solids do not share reactivity.
  resolve: { conditions: ["browser", "development"] },
  test: {
    environment: "happy-dom",
    server: { deps: { inline: [/solid-js/, /@solidjs\/web/, /@kobalte/, /@solid-primitives/] } },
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
