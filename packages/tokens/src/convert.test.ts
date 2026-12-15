import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { convertTokens } from "./convert";

// Tests run from the repository root (make test).
const tokenFile = JSON.parse(readFileSync(join(process.cwd(), "docs/06_design-tokens.json"), "utf8"));
const { css, markFilter, size } = convertTokens(tokenFile);
const [light = "", dark = ""] = css.split("@media (prefers-color-scheme: dark)");

describe("docs/06_design-tokens.json", () => {
  test("light and fixed values apply by default, dark ones under the OS setting", () => {
    expect(light).toContain("--wt-color-surface: #ffffff;");
    expect(light).toContain("--wt-color-ink: #24418a;");
    expect(light).toContain("color-scheme: light;");
    expect(dark).toContain("--wt-color-surface: #1d2025;");
    expect(dark).toContain("--wt-color-ink-ui: #9fb5ef;");
    expect(dark).toContain("color-scheme: dark;");
    // Fixed colors are the same in both modes, so they appear once.
    expect(dark).not.toContain("--wt-color-ink:");
  });

  test("composite values become CSS", () => {
    expect(light).toContain('--wt-font-overlay-ui: 400 13px/1.6 "wt-inter", "wt-noto-sans-jp", system-ui, sans-serif;');
    expect(light).toContain("--wt-font-admin-title-letter-spacing: -0.26px;");
    expect(light).toContain("--wt-font-overlay-ui-letter-spacing: 0px;");
    expect(light).toContain("--wt-shadow-pin: 0px 0px 0px 2px #ffffff, 0px 2px 6px rgb(16 22 34 / 0.35);");
    // No spread when it is zero, so drop-shadow() accepts the value.
    expect(light).toContain("--wt-shadow-mark: 0px 3px 6px rgb(16 22 34 / 0.35);");
    expect(light).toContain("--wt-motion-mark-hover-easing: cubic-bezier(0, 0, 0.58, 1);");
    expect(light).toContain("--wt-font-weight-medium: 500;");
  });

  test("only the semantic layer is emitted, with every alias resolved", () => {
    expect(css).not.toContain("primitive");
    expect(css).not.toMatch(/\{[a-z]/);
  });

  test("sizes in px are numbers for script; sizes in other units are left out", () => {
    expect(size.pin).toBe(26);
    expect(size["window-width"]).toBe(328);
    expect(size["sheet-max-height"]).toBeUndefined();
  });

  test("the mark's filter parameters are numbers for the SVG attributes", () => {
    expect(markFilter).toEqual({
      frequency: 1.1,
      frequencyLarge: 0.9,
      octaves: 2,
      seed: 7,
      roughness: 0.7,
      roughnessLarge: 0.22,
    });
  });
});

describe("mistakes in the token file stop the build", () => {
  const color = (hex: string) => ({ $value: { colorSpace: "srgb", components: [0, 0, 0], hex } });
  const base = (semantic: object) => ({
    primitive: { a: { $type: "color", $value: { colorSpace: "srgb", components: [0, 0, 0], hex: "#000000" } } },
    semantic: { mark: {}, ...semantic },
  });

  test("a light color without a dark one", () => {
    expect(() => convertTokens(base({ color: { $type: "color", light: { x: color("#ffffff") }, dark: {} } }))).toThrow(
      "--wt-color-x has a light value but no dark one",
    );
  });

  test("an alias to nothing", () => {
    expect(() => convertTokens(base({ size: { $type: "dimension", x: { $value: "{primitive.none}" } } }))).toThrow(
      "design token not found: {primitive.none}",
    );
  });

  test("an alias cycle", () => {
    const cyclic = base({
      size: { $type: "dimension", x: { $value: "{semantic.size.y}" }, y: { $value: "{semantic.size.x}" } },
    });
    expect(() => convertTokens(cyclic)).toThrow("alias cycle");
  });
});
