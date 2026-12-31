/**
 * Shared CSS structural inspection, custom-property resolution, `color-mix()`
 * evaluation, and WCAG 2.1 contrast math for KrautControl style audit suites.
 */

import { expect } from "vitest";

import { KC_TOKENS } from "../../src/styles/tokens.ts";

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];
export type CssInput = string | { readonly cssText: string } | readonly CssInput[];

export interface HaThemePalette {
  readonly name: string;
  readonly cardBg: Rgb;
  readonly checkGlyph: Rgb;
  readonly primaryTextFallback: Rgb;
  readonly vars: Readonly<Record<string, string>>;
}

const HA_SHARED_SEMANTIC_VARS: Readonly<Record<string, string>> = {
  "--primary-color": "#03a9f4",
  "--info-color": "#039be5",
  "--warning-color": "#ffa600",
  "--error-color": "#db4437",
  "--success-color": "#43a047",
};

export const HA_LIGHT_THEME: HaThemePalette = {
  name: "HA Light (#f0f0f0)",
  cardBg: [255, 255, 255],
  checkGlyph: [255, 255, 255],
  primaryTextFallback: [33, 33, 33],
  vars: {
    "--ha-card-background": "#ffffff",
    "--card-background-color": "#ffffff",
    "--secondary-background-color": "#f0f0f0",
    "--primary-text-color": "#212121",
    "--secondary-text-color": "#727272",
    "--disabled-text-color": "#bdbdbd",
    "--divider-color": "rgba(0, 0, 0, 0.12)",
    ...HA_SHARED_SEMANTIC_VARS,
  },
};

export const HA_CORE_LIGHT_THEME: HaThemePalette = {
  name: "HA Core Light (#e5e5e5)",
  cardBg: [255, 255, 255],
  checkGlyph: [255, 255, 255],
  primaryTextFallback: [33, 33, 33],
  vars: {
    "--ha-card-background": "#ffffff",
    "--card-background-color": "#ffffff",
    "--secondary-background-color": "#e5e5e5",
    "--primary-text-color": "#212121",
    "--secondary-text-color": "#727272",
    "--disabled-text-color": "#bdbdbd",
    "--divider-color": "rgba(0, 0, 0, 0.12)",
    ...HA_SHARED_SEMANTIC_VARS,
  },
};

export const HA_DARK_THEME: HaThemePalette = {
  name: "HA Dark (#282828)",
  cardBg: [28, 28, 28],
  checkGlyph: [16, 16, 16],
  primaryTextFallback: [225, 225, 225],
  vars: {
    "--ha-card-background": "#1c1c1c",
    "--card-background-color": "#1c1c1c",
    "--secondary-background-color": "#282828",
    "--primary-text-color": "#e1e1e1",
    "--secondary-text-color": "#9b9b9b",
    "--disabled-text-color": "#6f6f6f",
    "--divider-color": "rgba(225, 225, 225, 0.14)",
    ...HA_SHARED_SEMANTIC_VARS,
  },
};

export const HA_UNTHEMED_FALLBACK_THEME: HaThemePalette = {
  name: "Unthemed fallback",
  cardBg: [255, 255, 255],
  checkGlyph: [255, 255, 255],
  primaryTextFallback: [33, 33, 33],
  vars: {},
};

/** Standard Home Assistant themes: Light (#f0f0f0), Core Light (#e5e5e5), and Dark (#282828). */
export const HA_THEMES: readonly HaThemePalette[] = [
  HA_LIGHT_THEME,
  HA_CORE_LIGHT_THEME,
  HA_DARK_THEME,
];

/** Standard Home Assistant themes plus an unthemed fallback (`vars: {}`) for var()-fallback audits. */
export const HA_THEMES_WITH_FALLBACK: readonly HaThemePalette[] = [
  HA_LIGHT_THEME,
  HA_CORE_LIGHT_THEME,
  HA_DARK_THEME,
  HA_UNTHEMED_FALLBACK_THEME,
];

/** Flatten a CSS string, `CSSResult`, or nested array of `CSSResult`s into a single CSS string. */
export function flattenCss(input: CssInput): string {
  if (typeof input === "string") return input;
  if (Array.isArray(input)) {
    return input.map((item) => flattenCss(item)).join("\n");
  }
  if (typeof input === "object" && input !== null && "cssText" in input) {
    return input.cssText;
  }
  return "";
}

/** Remove all CSS block comments (`/* ... *\/`). */
export function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Normalize whitespace in a CSS selector for exact comparison. */
export function normalizeSelector(selector: string): string {
  return selector.trim().replace(/\s+/g, " ");
}

/**
 * Extract the declaration body of the first rule matching `selector`.
 * Checks exact single-selector matches first, then falls back to comma-separated selector lists.
 */
export function getRuleBody(cssText: string, selector: string): string {
  const clean = stripCssComments(cssText);
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const exactRe = new RegExp(`(?:^|[{}])\\s*${escaped}\\s*\\{([^}]*)\\}`);
  const exact = exactRe.exec(clean);
  if (exact) {
    return exact[1];
  }
  const target = normalizeSelector(selector);
  for (const m of clean.matchAll(/(?<=^|[{}])([^{}@]+)\{([^{}]*)\}/g)) {
    const rawSels = m[1].split(",").map(normalizeSelector);
    if (rawSels.includes(target) || normalizeSelector(m[1]) === target) {
      return m[2];
    }
  }
  expect.fail(`Missing CSS rule for selector "${selector}"`);
}

/** Extract all declaration values for `prop` inside a rule body (empty array if absent). */
export function getPropertyValues(ruleBody: string, prop: string): string[] {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`, "gm");
  const values: string[] = [];
  for (const match of ruleBody.matchAll(re)) {
    values.push(match[1].trim().replace(/\s+/g, " "));
  }
  return values;
}

/** Extract the first declaration value for `prop` inside a rule body, asserting presence. */
export function getPropertyValue(ruleBody: string, prop: string): string {
  const values = getPropertyValues(ruleBody, prop);
  expect(values.length, `Missing property "${prop}" in rule`).toBeGreaterThan(0);
  return values[0];
}

/** Extract the last declaration value for `prop` inside a rule body (cascade winner), asserting presence. */
export function getLastPropertyValue(ruleBody: string, prop: string): string {
  const values = getPropertyValues(ruleBody, prop);
  expect(values.length, `Missing property "${prop}" in rule`).toBeGreaterThan(0);
  return values[values.length - 1];
}

/** Extract the color expression from a `<width> <style> <color>` border shorthand declaration. */
export function extractBorderColorExpr(borderShorthand: string): string {
  const match = /^\S+\s+\S+\s+(.+)$/.exec(borderShorthand.trim());
  expect(match, `Cannot parse border shorthand "${borderShorthand}"`).not.toBeNull();
  return match![1].trim();
}

function ensureGlobalFlag(re: RegExp): RegExp {
  return re.flags.includes("g")
    ? new RegExp(re.source, re.flags)
    : new RegExp(re.source, `${re.flags}g`);
}

/**
 * Extract all balanced at-rule blocks matching `headerRe` (whose match ends at `{`)
 * and return both their inner contents and the remaining CSS with those blocks removed.
 */
export function extractAtRuleBlocks(
  cssText: string,
  headerRe: RegExp,
): { blocks: string[]; remainder: string } {
  const blocks: string[] = [];
  let remainder = "";
  let cursor = 0;
  const globalRe = ensureGlobalFlag(headerRe);
  for (const match of cssText.matchAll(globalRe)) {
    const start = match.index ?? 0;
    const openBrace = start + match[0].length - 1;
    let depth = 0;
    let closeBrace = -1;
    for (let i = openBrace; i < cssText.length; i += 1) {
      if (cssText[i] === "{") depth += 1;
      else if (cssText[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          closeBrace = i;
          break;
        }
      }
    }
    expect(closeBrace, `Unclosed at-rule block starting at ${start}`).toBeGreaterThan(openBrace);
    remainder += cssText.slice(cursor, start);
    blocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { blocks, remainder };
}

/** Extract the inner body of the first balanced block matching `headerRe`, asserting presence. */
export function extractAtRuleBlock(cssText: string, headerRe: RegExp): string {
  const clean = stripCssComments(cssText);
  const nonGlobalRe = new RegExp(headerRe.source, headerRe.flags.replace("g", ""));
  const match = nonGlobalRe.exec(clean);
  expect(match, `Missing CSS at-rule matching ${headerRe}`).not.toBeNull();
  const openBrace = match!.index + match![0].length - 1;
  let depth = 0;
  for (let i = openBrace; i < clean.length; i += 1) {
    if (clean[i] === "{") depth += 1;
    else if (clean[i] === "}") {
      depth -= 1;
      if (depth === 0) return clean.slice(openBrace + 1, i);
    }
  }
  expect.fail(`Unclosed CSS block matching ${headerRe}`);
}

/** Extract the first balanced block matching `headerRe` along with the surrounding remainder. */
export function extractBalancedBlock(
  cssText: string,
  headerRe: RegExp,
): { inner: string; rest: string } {
  const nonGlobalRe = new RegExp(headerRe.source, headerRe.flags.replace("g", ""));
  const match = nonGlobalRe.exec(cssText);
  expect(match, `Missing block matching ${headerRe}`).not.toBeNull();
  const start = match!.index;
  const openBrace = start + match![0].length - 1;
  let depth = 0;
  let closeBrace = -1;
  for (let i = openBrace; i < cssText.length; i += 1) {
    if (cssText[i] === "{") depth += 1;
    else if (cssText[i] === "}") {
      depth -= 1;
      if (depth === 0) {
        closeBrace = i;
        break;
      }
    }
  }
  expect(closeBrace, `Unclosed block matching ${headerRe}`).toBeGreaterThan(openBrace);
  return {
    inner: cssText.slice(openBrace + 1, closeBrace),
    rest: cssText.slice(0, start) + cssText.slice(closeBrace + 1),
  };
}

/** Extract all `@media (prefers-reduced-motion: reduce)` blocks and the remaining CSS. */
export function extractReducedMotionBlocks(cssText: string): {
  reducedBlocks: string[];
  remainder: string;
} {
  const { blocks, remainder } = extractAtRuleBlocks(
    cssText,
    /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
  );
  return { reducedBlocks: blocks, remainder };
}

/** Extract all balanced CSS function invocations matching `${fnName}(...)`. */
export function extractBalancedCalls(cssText: string, fnName: string): string[] {
  const results: string[] = [];
  const token = `${fnName}(`;
  let cursor = 0;
  while (cursor < cssText.length) {
    const idx = cssText.indexOf(token, cursor);
    if (idx === -1) break;
    let depth = 0;
    let end = -1;
    for (let i = idx + fnName.length; i < cssText.length; i += 1) {
      if (cssText[i] === "(") depth += 1;
      else if (cssText[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    expect(end, `Unclosed ${fnName}() call at offset ${idx}`).toBeGreaterThan(idx);
    results.push(cssText.slice(idx, end + 1));
    cursor = end + 1;
  }
  return results;
}

/** Extract all balanced `color-mix(...)` calls after stripping CSS comments. */
export function extractColorMixCalls(cssText: string): string[] {
  return extractBalancedCalls(stripCssComments(cssText), "color-mix");
}

const DEFAULT_CUSTOM_PROP_RE = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;

/** Extract CSS custom property declarations from a rule body string. */
export function extractCustomPropsFromBody(
  ruleBody: string,
  tokenRe: RegExp = DEFAULT_CUSTOM_PROP_RE,
): Record<string, string> {
  const out: Record<string, string> = {};
  const globalRe = ensureGlobalFlag(tokenRe);
  for (const m of ruleBody.matchAll(globalRe)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

/** Extract CSS custom property declarations from `selector` in `cssText`. */
export function extractCustomProps(
  cssText: string,
  selector: string,
  tokenRe: RegExp = DEFAULT_CUSTOM_PROP_RE,
): Record<string, string> {
  return extractCustomPropsFromBody(getRuleBody(cssText, selector), tokenRe);
}

/** Extract all CSS custom property declarations anywhere in `cssText` (comments stripped). */
export function extractCssVarDefs(cssText: string): Record<string, string> {
  return extractCustomPropsFromBody(stripCssComments(cssText), DEFAULT_CUSTOM_PROP_RE);
}

/**
 * Extract `:host` custom property tokens from `KC_TOKENS`, optionally merged with
 * `:host` tokens from additional stylesheets (strings, `CSSResult`s, or nested arrays
 * such as `SETTINGS_CARD_STYLES`).
 */
export function extractHostTokens(
  extraSheets?: CssInput,
  tokenRe: RegExp = DEFAULT_CUSTOM_PROP_RE,
): Record<string, string> {
  const out = extractCustomProps(KC_TOKENS.cssText, ":host", tokenRe);
  if (extraSheets !== undefined) {
    const extraCss = stripCssComments(flattenCss(extraSheets));
    const globalRe = ensureGlobalFlag(tokenRe);
    let foundHost = false;
    for (const match of extraCss.matchAll(/(?:^|[}{\n])\s*:host\s*\{([^}]*)\}/gm)) {
      foundHost = true;
      for (const prop of match[1].matchAll(globalRe)) {
        out[prop[1]] = prop[2].trim().replace(/\s+/g, " ");
      }
    }
    expect(foundHost, "Missing :host rule in extra stylesheet(s)").toBe(true);
  }
  return out;
}

/** Parse `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa` into `[r, g, b, alpha]`. */
export function parseHex(hex: string): Rgba {
  const raw = hex.startsWith("#") ? hex.slice(1) : hex;
  if (raw.length === 3 || raw.length === 4) {
    const r = Number.parseInt(raw[0] + raw[0], 16);
    const g = Number.parseInt(raw[1] + raw[1], 16);
    const b = Number.parseInt(raw[2] + raw[2], 16);
    const a = raw.length === 4 ? Number.parseInt(raw[3] + raw[3], 16) / 255 : 1;
    return [r, g, b, a];
  }
  const r = Number.parseInt(raw.slice(0, 2), 16);
  const g = Number.parseInt(raw.slice(2, 4), 16);
  const b = Number.parseInt(raw.slice(4, 6), 16);
  const a = raw.length === 8 ? Number.parseInt(raw.slice(6, 8), 16) / 255 : 1;
  return [r, g, b, a];
}

/** Parse a `#rgb` or `#rrggbb` hex string into an opaque `[r, g, b]` tuple. */
export function parseHexRgb(hex: string): Rgb {
  const [r, g, b] = parseHex(hex);
  return [r, g, b];
}

/** Split a CSS argument list on commas outside nested parentheses. */
export function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts;
}

/** Recursively resolve `var(--token, fallback)` expressions against `env`. */
export function resolveVarRefs(
  expr: string,
  env: Readonly<Record<string, string>>,
  depth = 0,
  maxDepth = 16,
): string {
  expect(depth, `Cyclic CSS var() resolution in "${expr}"`).toBeLessThan(maxDepth);
  let out = expr;
  while (out.includes("var(")) {
    const idx = out.indexOf("var(");
    let paren = 0;
    let end = -1;
    for (let i = idx + 3; i < out.length; i += 1) {
      if (out[i] === "(") paren += 1;
      else if (out[i] === ")") {
        paren -= 1;
        if (paren === 0) {
          end = i;
          break;
        }
      }
    }
    expect(end, `Unclosed var() in "${expr}"`).toBeGreaterThan(idx);
    const parts = splitTopLevelCommas(out.slice(idx + 4, end));
    const varName = parts[0];
    const fallback = parts.slice(1).join(", ");
    const resolved = Object.hasOwn(env, varName)
      ? resolveVarRefs(env[varName], env, depth + 1, maxDepth)
      : resolveVarRefs(fallback, env, depth + 1, maxDepth);
    expect(
      resolved.length,
      `Unresolved CSS custom property "${varName}" in "${expr}"`,
    ).toBeGreaterThan(0);
    out = `${out.slice(0, idx)}${resolved}${out.slice(end + 1)}`;
  }
  return out.trim();
}

/**
 * Evaluate a CSS color expression (`transparent`, hex, `rgb()`/`rgba()`, or nested
 * `color-mix(in srgb, ...)`) after resolving `var()` references against `env`.
 */
export function evalCssColor(expr: string, env: Readonly<Record<string, string>>): Rgba {
  const resolved = resolveVarRefs(expr, env).trim();
  if (resolved === "transparent") return [0, 0, 0, 0];
  if (
    /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(resolved) ||
    /^#[0-9a-f]{4}([0-9a-f]{4})?$/i.test(resolved)
  ) {
    return parseHex(resolved);
  }

  const rgbaMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(resolved);
  if (rgbaMatch) {
    return [
      Number.parseFloat(rgbaMatch[1]),
      Number.parseFloat(rgbaMatch[2]),
      Number.parseFloat(rgbaMatch[3]),
      rgbaMatch[4] === undefined ? 1 : Number.parseFloat(rgbaMatch[4]),
    ];
  }

  if (resolved.startsWith("color-mix(") && resolved.endsWith(")")) {
    const args = splitTopLevelCommas(resolved.slice("color-mix(".length, -1));
    expect(args[0]).toBe("in srgb");
    expect(args.length).toBe(3);

    const parseMixArg = (raw: string): { color: Rgba; pct: number | null } => {
      const m = /^(.*?)\s+([\d.]+)%$/.exec(raw);
      if (m) return { color: evalCssColor(m[1], env), pct: Number.parseFloat(m[2]) / 100 };
      return { color: evalCssColor(raw, env), pct: null };
    };

    const a = parseMixArg(args[1]);
    const b = parseMixArg(args[2]);
    const p1 = a.pct ?? (b.pct !== null ? 1 - b.pct : 0.5);
    const p2 = b.pct ?? 1 - p1;
    const sum = p1 + p2;
    const w1 = p1 / sum;
    const w2 = p2 / sum;
    const alpha = a.color[3] * w1 + b.color[3] * w2;
    if (alpha <= 0) return [0, 0, 0, 0];
    return [
      (a.color[0] * a.color[3] * w1 + b.color[0] * b.color[3] * w2) / alpha,
      (a.color[1] * a.color[3] * w1 + b.color[1] * b.color[3] * w2) / alpha,
      (a.color[2] * a.color[3] * w1 + b.color[2] * b.color[3] * w2) / alpha,
      alpha,
    ];
  }

  throw new Error(`Unsupported CSS color expression: "${resolved}" (from "${expr}")`);
}

/** Scale an RGBA color's alpha channel by `opacity`. */
export function withOpacity(color: Rgba, opacity: number): Rgba {
  return [color[0], color[1], color[2], color[3] * opacity];
}

/** Alpha-composite `fg` (with optional extra `opacity`) over an opaque sRGB background `bg`. */
export function compositeOver(fg: Rgba, bg: Rgb, opacity = 1): Rgb {
  const a = Math.max(0, Math.min(1, fg[3] * opacity));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

/** Linearly mix two opaque sRGB colors with `pctA` (0..100) weight on `a`. */
export function mixRgb(a: Rgb, b: Rgb, pctA: number): Rgb {
  const p = pctA / 100;
  return [a[0] * p + b[0] * (1 - p), a[1] * p + b[1] * (1 - p), a[2] * p + b[2] * (1 - p)];
}

// Normative WCAG 2.1 / IEC 61966-2-1 sRGB linearization threshold.
const SRGB_LINEAR_THRESHOLD = 0.04045;

/** Compute WCAG 2.1 relative luminance for an opaque sRGB `[r, g, b]` tuple (0..255). */
export function relativeLuminance([r, g, b]: Rgb): number {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= SRGB_LINEAR_THRESHOLD ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** Compute the WCAG 2.1 contrast ratio (`1.0` to `21.0`) between two opaque sRGB colors. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
