import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// UI, component and anchoring tests (ADR-012). Server tests run with bun test instead.
export default defineConfig({
  plugins: [solid()],
  test: {
    environment: "happy-dom",
    include: ["apps/admin/**/*.test.{ts,tsx}", "apps/extension/src/**/*.test.{ts,tsx}", "packages/**/*.test.{ts,tsx}"],
    passWithNoTests: true,
  },
});
