// Turns docs/06_design-tokens.json (DTCG) into the CSS variables the screens use. Only the semantic layer is emitted;
// primitives are reached through its aliases (CLAUDE.md: "値と言葉は1か所から引く").

type Group = { [key: string]: unknown };
type Token = { $value: unknown; $type?: string };

/** SVG filter parameters of the mark. They are SVG attributes, which CSS variables cannot set. */
export type MarkFilter = {
  frequency: number;
  frequencyLarge: number;
  octaves: number;
  seed: number;
  roughness: number;
  roughnessLarge: number;
};

/** The semantic spacing scale in px, for placements that JavaScript passes to Kobalte (gutter). Keys are the px value. */
export type Space = Readonly<Record<string, number>>;

export type TokenOutput = { css: string; markFilter: MarkFilter; space: Space; size: Space };

const isToken = (v: unknown): v is Token => typeof v === "object" && v !== null && "$value" in v;
const isGroup = (v: unknown): v is Group => typeof v === "object" && v !== null && !Array.isArray(v);
const aliasOf = (v: unknown) => (typeof v === "string" ? /^\{([^}]+)\}$/.exec(v)?.[1] : undefined);

/** Groups and tokens whose second path segment is a color mode. */
const modal = new Set(["color", "shadow"]);
const modes = ["light", "dark", "fixed"] as const;
type Mode = (typeof modes)[number];

const genericFamilies = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui"]);

class Resolver {
  private readonly root: Group;

  constructor(root: Group) {
    this.root = root;
  }

  /** The token at a dotted path, with the `$type` it inherits from its groups. */
  lookup(path: string): { token: Token; type: string | undefined } {
    let node: unknown = this.root;
    let type: string | undefined;
    for (const key of path.split(".")) {
      if (!isGroup(node)) break;
      if (typeof node.$type === "string") type = node.$type;
      node = node[key];
    }
    if (!isToken(node)) throw new Error(`design token not found: {${path}}`);
    return { token: node, type: node.$type ?? type };
  }

  /** Follows aliases to a raw value and its type. Real chains are a few links long; past 64 it is taken as a cycle. */
  value(raw: unknown, type: string | undefined, depth = 0): { value: unknown; type: string | undefined } {
    const alias = aliasOf(raw);
    if (alias === undefined) return { value: raw, type };
    if (depth > 64) throw new Error(`design token alias cycle at {${alias}}`);
    const target = this.lookup(alias);
    return this.value(target.token.$value, target.type ?? type, depth + 1);
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`design token color without a 6-digit hex: ${hex}`);
  return [Number.parseInt(m[1] ?? "", 16), Number.parseInt(m[2] ?? "", 16), Number.parseInt(m[3] ?? "", 16)];
}

function color(v: unknown): string {
  const c = v as { hex?: string; alpha?: number };
  if (typeof c.hex !== "string") throw new Error(`design token color without hex: ${JSON.stringify(v)}`);
  if (c.alpha === undefined || c.alpha === 1) return c.hex.toLowerCase();
  const [r, g, b] = hexToRgb(c.hex);
  return `rgb(${r} ${g} ${b} / ${c.alpha})`;
}

function dimension(v: unknown): string {
  const d = v as { value?: number; unit?: string };
  if (typeof d.value !== "number" || typeof d.unit !== "string") {
    throw new Error(`design token dimension without value and unit: ${JSON.stringify(v)}`);
  }
  // Always with the unit: a bare 0 is not a <time>, and calc(-1 * var(--x)) needs a length.
  return `${d.value}${d.unit}`;
}

function fontFamily(v: unknown): string {
  const names = Array.isArray(v) ? v : [v];
  return names.map((n) => (genericFamilies.has(String(n)) ? String(n) : `"${String(n)}"`)).join(", ");
}

function shadowLayer(r: Resolver, layer: unknown): string {
  const s = layer as Record<string, unknown>;
  const part = (k: string, type: string) => {
    const { value } = r.value(s[k], type);
    return type === "color" ? color(value) : dimension(value);
  };
  const spreadValue = s.spread === undefined ? 0 : (r.value(s.spread, "dimension").value as { value?: number }).value;
  // drop-shadow() takes no spread, so a zero spread is left out and the same value serves box-shadow and drop-shadow.
  const parts = [part("offsetX", "dimension"), part("offsetY", "dimension"), part("blur", "dimension")];
  if (spreadValue) parts.push(part("spread", "dimension"));
  parts.push(part("color", "color"));
  return `${s.inset === true ? "inset " : ""}${parts.join(" ")}`;
}

/** CSS text of one non-composite value. */
function format(r: Resolver, raw: unknown, type: string | undefined): string {
  const { value, type: t } = r.value(raw, type);
  switch (t) {
    case "color":
      return color(value);
    case "dimension":
    case "duration":
      return dimension(value);
    case "number":
    case "fontWeight":
      if (typeof value !== "number") throw new Error(`design token ${t} is not a number: ${JSON.stringify(value)}`);
      return String(value);
    case "fontFamily":
      return fontFamily(value);
    case "cubicBezier":
      if (!Array.isArray(value) || value.length !== 4) throw new Error(`bad cubicBezier: ${JSON.stringify(value)}`);
      return `cubic-bezier(${value.join(", ")})`;
    case "shadow":
      return (Array.isArray(value) ? value : [value]).map((layer) => shadowLayer(r, layer)).join(", ");
    default:
      throw new Error(`design token of unsupported type ${String(t)}: ${JSON.stringify(value)}`);
  }
}

type Declarations = Map<string, string>;

function typography(r: Resolver, name: string, raw: unknown, out: Declarations): void {
  const { value } = r.value(raw, "typography");
  const t = value as Record<string, unknown>;
  const part = (k: string, type: string) => format(r, t[k], type);
  const family = part("fontFamily", "fontFamily");
  const size = part("fontSize", "dimension");
  const weight = part("fontWeight", "fontWeight");
  const lineHeight = part("lineHeight", "number");
  out.set(`--wt-font-${name}`, `${weight} ${size}/${lineHeight} ${family}`);
  out.set(`--wt-font-${name}-family`, family);
  out.set(`--wt-font-${name}-size`, size);
  out.set(`--wt-font-${name}-weight`, weight);
  out.set(`--wt-font-${name}-line-height`, lineHeight);
  out.set(`--wt-font-${name}-letter-spacing`, part("letterSpacing", "dimension"));
}

function walk(
  node: Group,
  path: string[],
  type: string | undefined,
  visit: (path: string[], token: Token, type: string | undefined) => void,
): void {
  const groupType = typeof node.$type === "string" ? node.$type : type;
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith("$")) continue;
    if (isToken(child)) visit([...path, key], child, child.$type ?? groupType);
    else if (isGroup(child)) walk(child, [...path, key], groupType, visit);
  }
}

const block = (selector: string, decls: Declarations, scheme: string) =>
  `${selector} {\n  color-scheme: ${scheme};\n${[...decls].map(([k, v]) => `  ${k}: ${v};`).join("\n")}\n}`;

/** Converts the parsed token file. Light and fixed values apply by default; dark values follow the OS setting. */
export function convertTokens(tokens: unknown): TokenOutput {
  if (!isGroup(tokens) || !isGroup(tokens.semantic)) throw new Error("design tokens without a semantic layer");
  const r = new Resolver(tokens);
  const base: Declarations = new Map();
  const dark: Declarations = new Map();
  const seen: Record<Mode, Set<string>> = { light: new Set(), dark: new Set(), fixed: new Set() };

  walk(tokens.semantic, [], undefined, (path, token, type) => {
    const [group, ...rest] = path;
    if (group === undefined) return;
    if (group === "typography") {
      typography(r, rest.join("-"), token.$value, base);
      return;
    }
    if (modal.has(group)) {
      const [mode, ...name] = rest;
      if (!modes.includes(mode as Mode)) throw new Error(`semantic.${path.join(".")} has no light/dark/fixed mode`);
      const key = `--wt-${group}-${name.join("-")}`;
      seen[mode as Mode].add(key);
      (mode === "dark" ? dark : base).set(key, format(r, token.$value, type));
      return;
    }
    base.set(`--wt-${path.join("-")}`, format(r, token.$value, type));
  });

  for (const key of seen.light) if (!seen.dark.has(key)) throw new Error(`${key} has a light value but no dark one`);
  for (const key of seen.dark) if (!seen.light.has(key)) throw new Error(`${key} has a dark value but no light one`);
  for (const key of seen.fixed) {
    if (seen.light.has(key)) throw new Error(`${key} is both fixed and light/dark`);
  }

  const css = [
    block(":root, :host", base, "light"),
    `@media (prefers-color-scheme: dark) {\n${block(":root, :host", dark, "dark").replace(/^/gm, "  ")}\n}`,
  ].join("\n");

  const num = (path: string) => {
    const { token, type } = r.lookup(`semantic.mark.${path}`);
    const { value } = r.value(token.$value, type);
    if (typeof value !== "number") throw new Error(`semantic.mark.${path} is not a number`);
    return value;
  };
  const markFilter: MarkFilter = {
    frequency: num("turbulence-frequency"),
    frequencyLarge: num("turbulence-frequency-large"),
    octaves: num("turbulence-octaves"),
    seed: num("turbulence-seed"),
    roughness: num("roughness"),
    roughnessLarge: num("roughness-large"),
  };
  const space: Record<string, number> = {};
  const spaceGroup = tokens.semantic.space;
  if (isGroup(spaceGroup)) {
    for (const [key, token] of Object.entries(spaceGroup)) {
      if (!isToken(token)) continue;
      const { value } = r.value(token.$value, "dimension");
      const d = value as { value?: number; unit?: string };
      if (typeof d.value !== "number" || d.unit !== "px") throw new Error(`semantic.space.${key} is not in px`);
      space[key] = d.value;
    }
  }
  // Sizes for places computed in script (the pin's size for keeping pins inside the page). Only those in px: the
  // others (a share of the screen) have no use as a number.
  const size: Record<string, number> = {};
  const sizeGroup = tokens.semantic.size;
  if (isGroup(sizeGroup)) {
    for (const [key, token] of Object.entries(sizeGroup)) {
      if (!isToken(token)) continue;
      // The type may sit on the group rather than on each token.
      const { type } = r.lookup(`semantic.size.${key}`);
      if (type !== "dimension") continue;
      const d = r.value(token.$value, type).value as { value?: number; unit?: string };
      if (typeof d.value === "number" && d.unit === "px") size[key] = d.value;
    }
  }
  return { css, markFilter, space, size };
}
