/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/field_guide/styles_primitives.ts`.
 *
 * Covers CSS syntax, custom-property & `color-mix()` progressive-enhancement
 * fallbacks, WCAG 2.1 AA contrast across HA Light, Core Light, Dark, and
 * unthemed palettes, specificity/cascade contracts with `KC_*` tokens and
 * lazy-loaded tab styles, RTL logical properties & physical scroll-arrow
 * alignment, `@container` ancestry, >= 24px / coarse touch targets, 360px
 * overflow & 200% text-zoom reflow, Forced Colors Mode, and Shadow-DOM-scoped
 * `prefers-reduced-motion: reduce`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { FIELD_GUIDE_PRIMITIVE_STYLES } from "../src/cards/field_guide/styles_primitives.ts";
import { CHAPTERS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_chapters.ts";
import { DIAGNOSTICS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_diagnostics.ts";
import { KC_CARD_CHROME_STYLES, KC_TOKENS } from "../src/styles/tokens.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface HaThemePalette {
  name: string;
  cardBg: Rgb;
  vars: Record<string, string>;
}

const HA_THEMES: readonly HaThemePalette[] = [
  {
    name: "HA Light (#f0f0f0)",
    cardBg: [255, 255, 255],
    vars: {
      "--ha-card-background": "#ffffff",
      "--card-background-color": "#ffffff",
      "--secondary-background-color": "#f0f0f0",
      "--primary-text-color": "#212121",
      "--secondary-text-color": "#727272",
      "--disabled-text-color": "#bdbdbd",
      "--divider-color": "rgba(0, 0, 0, 0.12)",
      "--primary-color": "#03a9f4",
      "--info-color": "#039be5",
      "--warning-color": "#ffa600",
      "--error-color": "#db4437",
      "--success-color": "#43a047",
    },
  },
  {
    name: "HA Core Light (#e5e5e5)",
    cardBg: [255, 255, 255],
    vars: {
      "--ha-card-background": "#ffffff",
      "--card-background-color": "#ffffff",
      "--secondary-background-color": "#e5e5e5",
      "--primary-text-color": "#212121",
      "--secondary-text-color": "#727272",
      "--disabled-text-color": "#bdbdbd",
      "--divider-color": "rgba(0, 0, 0, 0.12)",
      "--primary-color": "#03a9f4",
      "--info-color": "#039be5",
      "--warning-color": "#ffa600",
      "--error-color": "#db4437",
      "--success-color": "#43a047",
    },
  },
  {
    name: "HA Dark (#282828)",
    cardBg: [28, 28, 28],
    vars: {
      "--ha-card-background": "#1c1c1c",
      "--card-background-color": "#1c1c1c",
      "--secondary-background-color": "#282828",
      "--primary-text-color": "#e1e1e1",
      "--secondary-text-color": "#9b9b9b",
      "--disabled-text-color": "#6f6f6f",
      "--divider-color": "rgba(225, 225, 225, 0.14)",
      "--primary-color": "#03a9f4",
      "--info-color": "#039be5",
      "--warning-color": "#ffa600",
      "--error-color": "#db4437",
      "--success-color": "#43a047",
    },
  },
  {
    name: "Unthemed fallback",
    cardBg: [255, 255, 255],
    vars: {},
  },
];

const PRIMITIVES_CSS = FIELD_GUIDE_PRIMITIVE_STYLES.cssText;

function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function extractAtRuleBlocks(
  cssText: string,
  headerRe: RegExp,
): { blocks: string[]; remainder: string } {
  const blocks: string[] = [];
  let remainder = "";
  let cursor = 0;
  for (const match of cssText.matchAll(headerRe)) {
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

function getRuleBody(cssText: string, selector: string): string {
  const clean = stripCssComments(cssText);
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`, "m");
  const match = re.exec(clean);
  expect(match, `Missing CSS rule for selector "${selector}"`).not.toBeNull();
  return match![1];
}

function getPropertyValues(ruleBody: string, prop: string): string[] {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`, "gm");
  const values: string[] = [];
  for (const match of ruleBody.matchAll(re)) {
    values.push(match[1].trim().replace(/\s+/g, " "));
  }
  return values;
}

function getLastPropertyValue(ruleBody: string, prop: string): string {
  const vals = getPropertyValues(ruleBody, prop);
  expect(vals.length, `Missing property "${prop}" in rule`).toBeGreaterThan(0);
  return vals[vals.length - 1];
}

function splitTopLevelCommas(input: string): string[] {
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

function extractBalancedCalls(cssText: string, fnName: string): string[] {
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
    expect(end, `Unclosed ${fnName}() call`).toBeGreaterThan(idx);
    results.push(cssText.slice(idx, end + 1));
    cursor = end + 1;
  }
  return results;
}

function parseHex(hex: string): Rgba {
  const raw = hex.slice(1);
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
    1,
  ];
}

function resolveVarRefs(expr: string, env: Record<string, string>, depth = 0): string {
  expect(depth, `Cyclic CSS var() resolution in "${expr}"`).toBeLessThan(14);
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
    const resolved =
      varName in env
        ? resolveVarRefs(env[varName], env, depth + 1)
        : resolveVarRefs(fallback, env, depth + 1);
    expect(resolved.length, `Unresolved CSS custom property "${varName}"`).toBeGreaterThan(0);
    out = `${out.slice(0, idx)}${resolved}${out.slice(end + 1)}`;
  }
  return out.trim();
}

function evalCssColor(expr: string, env: Record<string, string>): Rgba {
  const resolved = resolveVarRefs(expr, env).trim();
  if (resolved === "transparent") return [0, 0, 0, 0];
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(resolved)) return parseHex(resolved);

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

function withOpacity(color: Rgba, opacity: number): Rgba {
  return [color[0], color[1], color[2], color[3] * opacity];
}

function compositeOver(fg: Rgba, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, fg[3]));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function relativeLuminance([r, g, b]: Rgb): number {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractKcHostTokens(): Record<string, string> {
  const hostBody = getRuleBody(KC_TOKENS.cssText, ":host");
  const out: Record<string, string> = {};
  for (const m of hostBody.matchAll(/(--kc-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("field_guide/styles_primitives.ts structural integrity, fallbacks & dead-code guards", () => {
  const clean = stripCssComments(PRIMITIVES_CSS);
  const kcTokens = extractKcHostTokens();

  it("maintains balanced braces/parentheses, zero :host-context(), valid focus rings, and >= 12px font floor", () => {
    let braces = 0;
    let parens = 0;
    for (const ch of clean) {
      if (ch === "{") braces += 1;
      else if (ch === "}") braces -= 1;
      else if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      expect(braces).toBeGreaterThanOrEqual(0);
      expect(parens).toBeGreaterThanOrEqual(0);
    }
    expect(braces).toBe(0);
    expect(parens).toBe(0);

    expect(clean).not.toContain(":host-context");
    expect(clean).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring/);
    expect(clean).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring/);
    expect(clean).not.toContain("--disabled-text-color");

    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1])).toBeGreaterThanOrEqual(12);
    }
  });

  it("never uses raw --primary-color or --warning-color outside color-mix() and gives every var() a fallback", () => {
    for (const rawDecl of clean.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
      expect(decl, `Raw --warning-color outside color-mix(): ${decl}`).not.toContain(
        "--warning-color",
      );
    }

    for (const varCall of extractBalancedCalls(clean, "var")) {
      const parts = splitTopLevelCommas(varCall.slice(4, -1));
      if (parts[0] === "--swatch") continue;
      expect(
        parts.length,
        `${varCall} is missing an unthemed fallback value`,
      ).toBeGreaterThanOrEqual(2);
    }
  });

  it("declares a progressive-enhancement fallback immediately before every color-mix() and resolves cleanly unthemed", () => {
    const mixes = extractBalancedCalls(clean, "color-mix");
    expect(mixes.length).toBeGreaterThanOrEqual(10);

    for (const rawMix of mixes) {
      const mix = rawMix.replace(/\s+/g, " ");
      expect(mix.startsWith("color-mix(in srgb,") || mix.startsWith("color-mix( in srgb,")).toBe(
        true,
      );
      const resolved = evalCssColor(mix, kcTokens);
      expect(resolved.every(Number.isFinite)).toBe(true);
    }

    // Parse every rule body and verify every color-mix() declaration is immediately preceded by
    // a non-color-mix fallback declaration for the same property.
    const { remainder: withoutAt } = extractAtRuleBlocks(clean, /@(?:media|container)[^{]*\{/g);
    const ruleRe = /([^{}]+)\{([^{}]+)\}/g;
    let checkedColorMixDecls = 0;
    for (const match of withoutAt.matchAll(ruleRe)) {
      const selector = match[1].trim().replace(/\s+/g, " ");
      const decls = match[2]
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const colon = d.indexOf(":");
          return {
            prop: d.slice(0, colon).trim(),
            val: d.slice(colon + 1).trim(),
          };
        });

      for (let i = 0; i < decls.length; i += 1) {
        if (!decls[i].val.includes("color-mix(")) continue;
        checkedColorMixDecls += 1;
        expect(
          i,
          `${selector} ${decls[i].prop}: color-mix() lacks preceding fallback`,
        ).toBeGreaterThan(0);
        expect(
          decls[i - 1].prop,
          `${selector} ${decls[i].prop}: immediately preceding declaration must target the same property`,
        ).toBe(decls[i].prop);
        expect(
          decls[i - 1].val.includes("color-mix("),
          `${selector} ${decls[i].prop}: fallback must not itself use color-mix()`,
        ).toBe(false);
      }
    }
    expect(checkedColorMixDecls).toBe(mixes.length);
  });

  it("contains zero dead CSS class selectors and zero duplicate top-level selectors", () => {
    const fgDir = path.resolve(import.meta.dirname, "../src/cards/field_guide");
    const siblingSrc = listTsFiles(fgDir)
      .filter((f) => path.basename(f) !== "styles_primitives.ts")
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    const definedClasses = new Set<string>();
    for (const m of clean.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
      definedClasses.add(m[1]);
    }
    expect(definedClasses.size).toBeGreaterThanOrEqual(30);

    for (const cls of definedClasses) {
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(
        re.test(siblingSrc),
        `Dead CSS class .${cls} in styles_primitives.ts is unreferenced in field_guide/`,
      ).toBe(true);
    }

    const { remainder: topLevel } = extractAtRuleBlocks(clean, /@(?:media|container)[^{]*\{/g);
    const seen = new Set<string>();
    for (const m of topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
    }
  });
});

describe("field_guide/styles_primitives.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const kcTokens = extractKcHostTokens();
  const clean = stripCssComments(PRIMITIVES_CSS);
  const { remainder: baseCss } = extractAtRuleBlocks(clean, /@(?:media|container)[^{]*\{/g);

  it("clears >= 4.5:1 on all text colors across card, recessed, hovered, and tinted live-chip surfaces", () => {
    const searchCountColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-search-count"),
      "color",
    );
    const extLinkColor = getLastPropertyValue(getRuleBody(baseCss, ".fg-ext-link"), "color");
    const chartTitleColor = getLastPropertyValue(
      getRuleBody(baseCss, ".calc-chart-title"),
      "color",
    );
    const chartValColor = getLastPropertyValue(getRuleBody(baseCss, ".calc-chart-val"), "color");
    const legendColor = getLastPropertyValue(getRuleBody(baseCss, ".chart-legend"), "color");
    const liveLabelColor = getLastPropertyValue(getRuleBody(baseCss, ".fg-live-label"), "color");
    const liveValColor = getLastPropertyValue(getRuleBody(baseCss, ".fg-live-val"), "color");
    const stripHeadColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-strip-head"),
      "color",
    );
    const disclosureTitleColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-disclosure-title"),
      "color",
    );

    const chipOkBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-ok"),
      "background",
    );
    const chipWarnBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-warn"),
      "background",
    );
    const chipDangerBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-danger"),
      "background",
    );
    const chipHoverBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-clickable:hover:not(:disabled)"),
      "background",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...kcTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const hoverRecessed = compositeOver(evalCssColor("var(--kc-hover-bg)", env), recessed);
      const chipOkBg = compositeOver(evalCssColor(chipOkBgExpr, env), card);
      const chipWarnBg = compositeOver(evalCssColor(chipWarnBgExpr, env), card);
      const chipDangerBg = compositeOver(evalCssColor(chipDangerBgExpr, env), card);
      const chipHoverBg = compositeOver(evalCssColor(chipHoverBgExpr, env), card);

      const textChecks: ReadonlyArray<[string, string, Rgb]> = [
        [".fg-search-count on card", searchCountColor, card],
        [".fg-search-count on recessed", searchCountColor, recessed],
        [".fg-ext-link on card", extLinkColor, card],
        [".fg-ext-link on recessed", extLinkColor, recessed],
        [".calc-chart-title on card", chartTitleColor, card],
        [".calc-chart-val on card", chartValColor, card],
        [".chart-legend on card", legendColor, card],
        [".fg-live-label on card", liveLabelColor, card],
        [".fg-live-label on recessed", liveLabelColor, recessed],
        [".fg-live-label on is-ok", liveLabelColor, chipOkBg],
        [".fg-live-label on is-warn", liveLabelColor, chipWarnBg],
        [".fg-live-label on is-danger", liveLabelColor, chipDangerBg],
        [".fg-live-label on hover", liveLabelColor, chipHoverBg],
        [".fg-live-val on is-ok", liveValColor, chipOkBg],
        [".fg-live-val on is-warn", liveValColor, chipWarnBg],
        [".fg-live-val on is-danger", liveValColor, chipDangerBg],
        [".fg-live-val on hover", liveValColor, chipHoverBg],
        [".fg-live-strip-head on recessed", stripHeadColor, recessed],
        [".fg-disclosure-title on recessed", disclosureTitleColor, recessed],
        [".fg-disclosure-title on hover recessed", disclosureTitleColor, hoverRecessed],
      ];

      for (const [label, fgExpr, bg] of textChecks) {
        const fg = compositeOver(evalCssColor(fgExpr, env), bg);
        expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears >= 3.0:1 on all icons, status dots, affordances, and interactive/semantic chip borders", () => {
    const searchIconColor = getLastPropertyValue(getRuleBody(baseCss, ".fg-search-icon"), "color");
    const searchClearColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-search-clear"),
      "color",
    );
    const searchClearHoverColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-search-clear:hover:not(:disabled)"),
      "color",
    );
    const stripBtnColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-scroll-strip-btn"),
      "color",
    );
    const stripBtnHoverColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-scroll-strip-btn:hover:not(:disabled)"),
      "color",
    );

    const extLinkColor = getLastPropertyValue(getRuleBody(baseCss, ".fg-ext-link"), "color");
    const extIconOpacity = Number.parseFloat(
      getLastPropertyValue(getRuleBody(baseCss, ".fg-ext-icon"), "opacity"),
    );
    expect(extIconOpacity).toBeGreaterThanOrEqual(0.8);

    const liveDotRule = getRuleBody(baseCss, ".fg-live-dot");
    expect(liveDotRule).not.toMatch(/\bopacity\s*:/);
    const liveDotBg = getLastPropertyValue(liveDotRule, "background");
    const liveDotOkBg = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-ok .fg-live-dot"),
      "background",
    );

    const statusOkColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-ok .fg-live-status-icon"),
      "color",
    );
    const statusWarnColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-warn .fg-live-status-icon"),
      "color",
    );
    const statusDangerColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-danger .fg-live-status-icon"),
      "color",
    );

    const liveExtRule = getRuleBody(baseCss, ".fg-live-ext");
    const liveExtColor = getLastPropertyValue(liveExtRule, "color");
    const liveExtOpacity = Number.parseFloat(getLastPropertyValue(liveExtRule, "opacity"));
    expect(liveExtOpacity).toBeGreaterThanOrEqual(0.8);
    const liveExtHoverColor = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-clickable:hover:not(:disabled) .fg-live-ext"),
      "color",
    );

    const clickableBorder = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-clickable"),
      "border-color",
    );
    const hoverBorder = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-clickable:hover:not(:disabled)"),
      "border-color",
    );
    const okBorder = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-ok"),
      "border-color",
    );
    const warnBorder = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-warn"),
      "border-color",
    );
    const dangerBorder = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-danger"),
      "border-color",
    );

    const chipOkBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-ok"),
      "background",
    );
    const chipWarnBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-warn"),
      "background",
    );
    const chipDangerBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-danger"),
      "background",
    );
    const chipHoverBgExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-chip.is-clickable:hover:not(:disabled)"),
      "background",
    );

    const stripHeadIcon = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-live-strip-head ha-icon"),
      "color",
    );
    const disclosureIcon = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-disclosure-icon"),
      "color",
    );
    const disclosureChevron = getLastPropertyValue(
      getRuleBody(baseCss, ".fg-disclosure-chevron"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...kcTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const inputBg = compositeOver(evalCssColor("var(--kc-surface-input)", env), card);
      const hoverInput = compositeOver(evalCssColor("var(--kc-hover-bg)", env), inputBg);
      const hoverRecessed = compositeOver(evalCssColor("var(--kc-hover-bg)", env), recessed);
      const rowActive = compositeOver(
        evalCssColor("color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent)", env),
        card,
      );

      const chipOkBg = compositeOver(evalCssColor(chipOkBgExpr, env), card);
      const chipWarnBg = compositeOver(evalCssColor(chipWarnBgExpr, env), card);
      const chipDangerBg = compositeOver(evalCssColor(chipDangerBgExpr, env), card);
      const chipHoverBg = compositeOver(evalCssColor(chipHoverBgExpr, env), card);

      const nonTextChecks: ReadonlyArray<[string, Rgba, Rgb]> = [
        [".fg-search-icon on inputBg", evalCssColor(searchIconColor, env), inputBg],
        [".fg-search-clear on inputBg", evalCssColor(searchClearColor, env), inputBg],
        [
          ".fg-search-clear:hover on hoverInput",
          evalCssColor(searchClearHoverColor, env),
          hoverInput,
        ],
        [".fg-scroll-strip-btn on card", evalCssColor(stripBtnColor, env), card],
        [".fg-scroll-strip-btn:hover on card", evalCssColor(stripBtnHoverColor, env), card],
        [
          ".fg-ext-icon on card",
          withOpacity(evalCssColor(extLinkColor, env), extIconOpacity),
          card,
        ],
        [
          ".fg-ext-icon on recessed",
          withOpacity(evalCssColor(extLinkColor, env), extIconOpacity),
          recessed,
        ],
        [
          ".fg-ext-icon inside footer-link on card",
          withOpacity(evalCssColor("var(--secondary-text-color, #727272)", env), extIconOpacity),
          card,
        ],
        [".fg-live-dot neutral on card", evalCssColor(liveDotBg, env), card],
        [".fg-live-dot neutral on recessed", evalCssColor(liveDotBg, env), recessed],
        [".fg-live-dot is-ok on is-ok bg", evalCssColor(liveDotOkBg, env), chipOkBg],
        [".fg-live-status-icon is-ok", evalCssColor(statusOkColor, env), chipOkBg],
        [".fg-live-status-icon is-warn", evalCssColor(statusWarnColor, env), chipWarnBg],
        [".fg-live-status-icon is-danger", evalCssColor(statusDangerColor, env), chipDangerBg],
        [
          ".fg-live-ext resting on is-danger bg",
          withOpacity(evalCssColor(liveExtColor, env), liveExtOpacity),
          chipDangerBg,
        ],
        [".fg-live-ext hover on hover bg", evalCssColor(liveExtHoverColor, env), chipHoverBg],
        [".fg-live-chip.is-clickable border on card", evalCssColor(clickableBorder, env), card],
        [
          ".fg-live-chip.is-clickable border on recessed",
          evalCssColor(clickableBorder, env),
          recessed,
        ],
        [
          ".fg-live-chip.is-clickable border on row-active",
          evalCssColor(clickableBorder, env),
          rowActive,
        ],
        [".fg-live-chip hover border on card", evalCssColor(hoverBorder, env), card],
        [".fg-live-chip hover border on recessed", evalCssColor(hoverBorder, env), recessed],
        [".fg-live-chip hover border on hover bg", evalCssColor(hoverBorder, env), chipHoverBg],
        [".fg-live-chip.is-ok border on card", evalCssColor(okBorder, env), card],
        [".fg-live-chip.is-ok border on recessed", evalCssColor(okBorder, env), recessed],
        [".fg-live-chip.is-ok border on is-ok bg", evalCssColor(okBorder, env), chipOkBg],
        [".fg-live-chip.is-warn border on card", evalCssColor(warnBorder, env), card],
        [".fg-live-chip.is-warn border on recessed", evalCssColor(warnBorder, env), recessed],
        [".fg-live-chip.is-warn border on is-warn bg", evalCssColor(warnBorder, env), chipWarnBg],
        [".fg-live-chip.is-danger border on card", evalCssColor(dangerBorder, env), card],
        [".fg-live-chip.is-danger border on recessed", evalCssColor(dangerBorder, env), recessed],
        [
          ".fg-live-chip.is-danger border on is-danger bg",
          evalCssColor(dangerBorder, env),
          chipDangerBg,
        ],
        [".fg-live-strip-head ha-icon on recessed", evalCssColor(stripHeadIcon, env), recessed],
        [".fg-disclosure-icon on recessed", evalCssColor(disclosureIcon, env), recessed],
        [".fg-disclosure-icon on hover recessed", evalCssColor(disclosureIcon, env), hoverRecessed],
        [".fg-disclosure-chevron on recessed", evalCssColor(disclosureChevron, env), recessed],
        [
          ".fg-disclosure-chevron on hover recessed",
          evalCssColor(disclosureChevron, env),
          hoverRecessed,
        ],
      ];

      for (const [label, fgRgba, bg] of nonTextChecks) {
        const fg = compositeOver(fgRgba, bg);
        expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("uses Light+Dark accessible progressive-enhancement fallback colors before color-mix()", () => {
    const borderFallbackRules: ReadonlyArray<[string, string]> = [
      [".fg-live-chip.is-clickable", "border-color"],
      [".fg-live-chip.is-ok", "border-color"],
      [".fg-live-chip.is-warn", "border-color"],
      [".fg-live-chip.is-danger", "border-color"],
      [".fg-live-chip.is-clickable:hover:not(:disabled)", "border-color"],
      [".fg-live-chip.is-ok .fg-live-dot", "background"],
      [".fg-live-chip.is-ok .fg-live-status-icon", "color"],
    ];

    for (const [selector, prop] of borderFallbackRules) {
      const vals = getPropertyValues(getRuleBody(baseCss, selector), prop);
      expect(vals.length, `${selector} ${prop} should have fallback + color-mix()`).toBe(2);
      const fallback = vals[0];
      expect(fallback).not.toContain("color-mix(");

      for (const theme of HA_THEMES) {
        const env = { ...theme.vars, ...kcTokens };
        const card = theme.cardBg;
        const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
        const fgCard = compositeOver(evalCssColor(fallback, env), card);
        const fgRecessed = compositeOver(evalCssColor(fallback, env), recessed);
        expect(
          contrastRatio(fgCard, card),
          `${theme.name}: ${selector} fallback on card`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(fgRecessed, recessed),
          `${theme.name}: ${selector} fallback on recessed`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("field_guide/styles_primitives.ts specificity, RTL, container queries, touch targets, Forced Colors & motion", () => {
  const clean = stripCssComments(PRIMITIVES_CSS);
  const { remainder: baseCss } = extractAtRuleBlocks(clean, /@(?:media|container)[^{]*\{/g);

  it("keeps mobile-only scroll-strip hiding at (0,1,0) via :where() so mobile tab buttons override it", () => {
    expect(baseCss).toContain(":where(.fg-scroll-strip-mobile-only) .fg-scroll-strip-btn");
    expect(baseCss).not.toMatch(
      /(?<!:where\()\.fg-scroll-strip-mobile-only\s+\.fg-scroll-strip-btn/,
    );

    // Verify downstream lazy tab sheets rely on single-class (0,1,0) display: inline-flex overrides.
    expect(DIAGNOSTICS_TAB_STYLES.cssText).toMatch(
      /\.diag-sym-scroll\s*\{[^}]*display:\s*inline-flex/,
    );
    expect(CHAPTERS_TAB_STYLES.cssText).toMatch(/\.hb-cat-scroll\s*\{[^}]*display:\s*inline-flex/);

    // Source order: base .fg-scroll-strip-btn precedes :where(.fg-scroll-strip-mobile-only) .fg-scroll-strip-btn.
    const baseIdx = baseCss.indexOf(".fg-scroll-strip-btn {");
    const hideIdx = baseCss.indexOf(":where(.fg-scroll-strip-mobile-only) .fg-scroll-strip-btn {");
    expect(baseIdx).toBeGreaterThan(-1);
    expect(hideIdx).toBeGreaterThan(baseIdx);
  });

  it("orders live-chip cascade cleanly and aligns polymorphic button metrics & status icons optically", () => {
    const clickableIdx = baseCss.indexOf(".fg-live-chip.is-clickable {");
    const okIdx = baseCss.indexOf(".fg-live-chip.is-ok {");
    const warnIdx = baseCss.indexOf(".fg-live-chip.is-warn {");
    const dangerIdx = baseCss.indexOf(".fg-live-chip.is-danger {");
    const hoverIdx = baseCss.indexOf(".fg-live-chip.is-clickable:hover:not(:disabled) {");

    expect(clickableIdx).toBeGreaterThan(-1);
    expect(okIdx).toBeGreaterThan(clickableIdx);
    expect(warnIdx).toBeGreaterThan(okIdx);
    expect(dangerIdx).toBeGreaterThan(warnIdx);
    expect(hoverIdx).toBeGreaterThan(dangerIdx);

    const chipBody = getRuleBody(baseCss, ".fg-live-chip");
    expect(getLastPropertyValue(chipBody, "margin")).toBe("0");
    expect(getLastPropertyValue(chipBody, "min-height")).toBe("30px");
    expect(getLastPropertyValue(chipBody, "padding")).toBe("5px 10px 3px");
    expect(getLastPropertyValue(chipBody, "text-align")).toBe("start");
    expect(chipBody).not.toMatch(/(?:^|;)\s*height\s*:/m);

    const compactBody = getRuleBody(baseCss, ".fg-live-chip-compact");
    expect(getLastPropertyValue(compactBody, "min-height")).toBe("24px");
    expect(getLastPropertyValue(compactBody, "padding")).toBe("3px 9px 1px");
    expect(compactBody).not.toMatch(/(?:^|;)\s*height\s*:/m);

    const statusIconBody = getRuleBody(baseCss, ".fg-live-status-icon");
    expect(getLastPropertyValue(statusIconBody, "display")).toBe("inline-flex");
    expect(getLastPropertyValue(statusIconBody, "transform")).toBe("translateY(-1px)");

    const extIconBody = getRuleBody(baseCss, ".fg-live-ext");
    expect(getLastPropertyValue(extIconBody, "display")).toBe("inline-flex");
    expect(getLastPropertyValue(extIconBody, "transform")).toBe("translateY(-1px)");

    // Scoped disclosure chevron selector prevents nested <details> cross-rotation.
    expect(baseCss).toContain(
      ".fg-disclosure[open] > .fg-disclosure-summary .fg-disclosure-chevron",
    );
  });

  it("uses RTL logical properties everywhere except intentional physical scroll-strip arrows and mirrors chevrons", () => {
    const searchIcon = getRuleBody(baseCss, ".fg-search-icon");
    expect(getLastPropertyValue(searchIcon, "inset-inline-start")).toBe("11px");
    expect(searchIcon).not.toMatch(/(?:^|;)\s*left\s*:/m);

    const searchInput = getRuleBody(baseCss, ".fg-search-input");
    expect(getLastPropertyValue(searchInput, "padding-inline")).toBe("36px 12px");
    expect(searchInput).not.toMatch(/padding-(?:left|right)/);

    const searchInputClear = getRuleBody(baseCss, ".fg-search-input.has-clear");
    expect(getLastPropertyValue(searchInputClear, "padding-inline-end")).toBe("36px");
    expect(searchInputClear).not.toMatch(/padding-right/);

    const searchClear = getRuleBody(baseCss, ".fg-search-clear");
    expect(getLastPropertyValue(searchClear, "inset-inline-end")).toBe("5px");
    expect(searchClear).not.toMatch(/(?:^|;)\s*right\s*:/m);

    // Physical scroll-strip buttons stay physically aligned (not flex-start/flex-end, which flip in RTL).
    const stripLeft = getRuleBody(baseCss, ".fg-scroll-strip-btn-left");
    expect(getLastPropertyValue(stripLeft, "left")).toBe("0");
    expect(getLastPropertyValue(stripLeft, "justify-content")).toBe("left");
    const stripRight = getRuleBody(baseCss, ".fg-scroll-strip-btn-right");
    expect(getLastPropertyValue(stripRight, "right")).toBe("0");
    expect(getLastPropertyValue(stripRight, "justify-content")).toBe("right");

    // Zero physical text-align: left/right anywhere.
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    // Dual :dir(rtl) + :host(:dir(rtl)) mirroring on internal link chevron.
    expect(baseCss).toContain('.fg-ext-icon[icon="mdi:chevron-right"]:dir(rtl)');
    expect(baseCss).toContain(':host(:dir(rtl)) .fg-ext-icon[icon="mdi:chevron-right"]');
  });

  it("queries ancestor ha-card container safely, enforces 360px/200% zoom reflow, and expands coarse touch targets", () => {
    // Ancestor container is ha-card in KC_CARD_CHROME_STYLES; styles_primitives.ts defines no self-queried container.
    expect(KC_CARD_CHROME_STYLES.cssText).toMatch(/ha-card\s*\{[^}]*container-type:\s*inline-size/);
    const { blocks: containerBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*680px\s*\)\s*\{/g,
    );
    expect(containerBlocks.length).toBe(1);
    expect(
      getLastPropertyValue(getRuleBody(containerBlocks[0], ".chart-legend"), "min-height"),
    ).toBe("46px");

    // 200% text-zoom reflow & 360px overflow safety.
    const searchInput = getRuleBody(baseCss, ".fg-search-input");
    expect(getLastPropertyValue(searchInput, "min-height")).toBe("40px");
    expect(getLastPropertyValue(searchInput, "height")).toBe("auto");

    const internalLink = getRuleBody(baseCss, ".fg-internal-link");
    expect(getLastPropertyValue(internalLink, "min-height")).toBe("24px");
    expect(getLastPropertyValue(internalLink, "max-width")).toBe("100%");
    expect(getLastPropertyValue(internalLink, "margin")).toBe("0");

    expect(getLastPropertyValue(getRuleBody(baseCss, ".calc-chart-head"), "flex-wrap")).toBe(
      "wrap",
    );
    expect(
      getLastPropertyValue(
        getRuleBody(baseCss, ".calc-night-chart-heads"),
        "grid-template-columns",
      ),
    ).toBe("repeat(2, minmax(0, 1fr))");
    expect(getLastPropertyValue(getRuleBody(baseCss, ".chart-box"), "min-width")).toBe("0");
    expect(getLastPropertyValue(getRuleBody(baseCss, ".fg-live-strip"), "min-width")).toBe("0");
    expect(getLastPropertyValue(getRuleBody(baseCss, ".fg-disclosure"), "min-width")).toBe("0");
    expect(getLastPropertyValue(getRuleBody(baseCss, ".fg-disclosure-title"), "min-width")).toBe(
      "0",
    );

    // Inset focus rings on clipped/overlay buttons & <summary>.
    for (const sel of [
      ".fg-search-clear:focus-visible",
      ".fg-scroll-strip-btn:focus-visible",
      ".fg-disclosure-summary:focus-visible",
    ]) {
      const rule = getRuleBody(baseCss, sel);
      expect(getLastPropertyValue(rule, "outline")).toContain("var(--kc-focus-ring");
      expect(getLastPropertyValue(rule, "outline-offset")).toBe("-2px");
    }

    // Coarse touch target expansion (>= 32px, >= 44px on summary).
    const { blocks: coarseBlocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g,
    );
    expect(coarseBlocks.length).toBe(1);
    const coarse = coarseBlocks[0];
    expect(
      Number.parseFloat(getLastPropertyValue(getRuleBody(coarse, ".fg-search-clear"), "width")),
    ).toBeGreaterThanOrEqual(32);
    expect(
      Number.parseFloat(getLastPropertyValue(getRuleBody(coarse, ".fg-scroll-strip-btn"), "width")),
    ).toBeGreaterThanOrEqual(32);
    expect(
      Number.parseFloat(
        getLastPropertyValue(getRuleBody(coarse, ".fg-internal-link"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(32);
    expect(
      Number.parseFloat(
        getLastPropertyValue(getRuleBody(coarse, ".fg-live-chip.is-clickable"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(36);
    expect(
      Number.parseFloat(
        getLastPropertyValue(
          getRuleBody(coarse, ".fg-live-chip-compact.is-clickable"),
          "min-height",
        ),
      ),
    ).toBeGreaterThanOrEqual(32);
    expect(
      Number.parseFloat(
        getLastPropertyValue(getRuleBody(coarse, ".fg-disclosure-summary"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(44);
  });

  it("supports Forced Colors Mode and preserves Shadow-DOM-scoped prefers-reduced-motion: reduce", () => {
    const { blocks: fcBlocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(fcBlocks.length).toBe(1);
    const fc = fcBlocks[0];
    expect(getLastPropertyValue(getRuleBody(fc, ".fg-scroll-strip-btn"), "background")).toBe(
      "Canvas",
    );
    expect(getLastPropertyValue(getRuleBody(fc, ".fg-scroll-strip-btn"), "border")).toContain(
      "ButtonBorder",
    );
    expect(getLastPropertyValue(getRuleBody(fc, ".fg-live-dot"), "border")).toContain("CanvasText");
    expect(
      getLastPropertyValue(getRuleBody(fc, ".fg-live-chip.is-ok .fg-live-dot"), "background"),
    ).toBe("Highlight");
    expect(getLastPropertyValue(getRuleBody(fc, ".chart-swatch"), "forced-color-adjust")).toBe(
      "none",
    );
    expect(
      getLastPropertyValue(getRuleBody(fc, ".fg-live-chip.is-clickable"), "border-color"),
    ).toBe("ButtonBorder");
    expect(
      getLastPropertyValue(getRuleBody(fc, ".fg-disclosure-summary:focus-visible"), "outline"),
    ).toContain("Highlight");

    // Solid chart swatches carry a contrast hairline while ring/outline/dashed variants are excluded.
    const swatchHairline = getRuleBody(
      baseCss,
      ".chart-swatch:not(.chart-swatch-ring, .chart-swatch-outline, .chart-swatch-dashed)",
    );
    expect(getPropertyValues(swatchHairline, "box-shadow").length).toBe(2);

    // Shadow-DOM-scoped reduced motion covers shell and all lazy-loaded tabs.
    const { blocks: rmBlocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(rmBlocks.length).toBe(1);
    expect(rmBlocks[0]).toContain("transition: none !important");
    expect(rmBlocks[0]).toContain("animation: none !important");
    expect(rmBlocks[0]).toContain("scroll-behavior: auto !important");
  });
});
