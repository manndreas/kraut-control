/**
 * Design-system, WCAG 2.1 AA contrast, specificity, RTL, container-query,
 * reduced-motion, and Forced Colors Mode regression tests for
 * `frontend/src/cards/field_guide/styles.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { KrautControlFieldGuideCard } from "../src/cards/field_guide/field-guide-card.ts";
import { FIELD_GUIDE_STYLES } from "../src/cards/field_guide/styles.ts";
import { FIELD_GUIDE_PRIMITIVE_STYLES } from "../src/cards/field_guide/styles_primitives.ts";
import {
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_EXTERNAL_LINK_STYLES,
  KC_MARKDOWN_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../src/styles/tokens.ts";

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

const FG_CSS = FIELD_GUIDE_STYLES.cssText;

function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function getRuleBody(cssText: string, selector: string): string {
  const clean = stripCssComments(cssText);
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`, "m");
  const match = re.exec(clean);
  expect(match, `Missing CSS rule for selector "${selector}"`).not.toBeNull();
  return match![1];
}

function getPropertyValue(ruleBody: string, prop: string): string {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`, "m");
  const match = re.exec(ruleBody);
  expect(match, `Missing property "${prop}" in rule`).not.toBeNull();
  return match![1].trim().replace(/\s+/g, " ");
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
    expect(
      resolved.length,
      `Unresolved CSS custom property "${varName}" in "${expr}"`,
    ).toBeGreaterThan(0);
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

function extractCombinedHostTokens(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const sheetText of [KC_TOKENS.cssText, FG_CSS]) {
    const hostBody = getRuleBody(sheetText, ":host");
    for (const m of hostBody.matchAll(/(--(?:kc|fg)-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      out[m[1]] = m[2].trim().replace(/\s+/g, " ");
    }
  }
  return out;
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

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("field_guide/styles.ts structural integrity, token fallbacks, and reduced-motion parity", () => {
  const clean = stripCssComments(FG_CSS);

  it("maintains balanced braces/parentheses and explicit concrete fallbacks on every color-mix() call", () => {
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

    const hostTokens = extractCombinedHostTokens();
    const mixes = extractBalancedCalls(clean, "color-mix");
    expect(mixes.length).toBeGreaterThanOrEqual(9);

    for (const rawMix of mixes) {
      const mix = rawMix.replace(/\s+/g, " ");
      expect(mix.startsWith("color-mix(in srgb,") || mix.startsWith("color-mix( in srgb,")).toBe(
        true,
      );
      // Every var() inside color-mix() must include an explicit fallback so unthemed rendering never drops colors.
      for (const varCall of extractBalancedCalls(mix, "var")) {
        const parts = splitTopLevelCommas(varCall.slice(4, -1));
        expect(
          parts.length,
          `${varCall} inside ${mix} is missing a fallback value`,
        ).toBeGreaterThanOrEqual(2);
      }
      // Must evaluate cleanly with zero HA theme variables present.
      const resolved = evalCssColor(mix, hostTokens);
      expect(resolved.every(Number.isFinite)).toBe(true);
    }
  });

  it("forbids :host-context(), invalid focus-ring shorthands, sub-12px fonts, and raw low-contrast HA tokens", () => {
    expect(clean).not.toContain(":host-context");
    expect(clean).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring/);
    expect(clean).not.toMatch(/box-shadow\s*:\s*[^;]*var\(--kc-focus-ring/);
    expect(clean).not.toContain("--disabled-text-color");

    for (const rawDecl of clean.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --secondary-text-color outside color-mix(): ${decl}`).not.toContain(
        "--secondary-text-color",
      );
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
      if (!decl.startsWith("--fg-badge-accent:")) {
        expect(decl, `Raw --warning-color outside color-mix(): ${decl}`).not.toContain(
          "--warning-color",
        );
      }
    }

    for (const m of clean.matchAll(/(?<![a-z0-9-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      const pxMatch = /^([\d.]+)px$/i.exec(val);
      if (pxMatch) expect(Number.parseFloat(pxMatch[1])).toBeGreaterThanOrEqual(12);
      const remMatch = /^([\d.]+)rem$/i.exec(val);
      if (remMatch) expect(Number.parseFloat(remMatch[1])).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("matches every transitioned selector 1:1 in @media (prefers-reduced-motion: reduce)", () => {
    const { blocks, remainder } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);

    const reducedSelectors = new Set<string>();
    for (const rm of blocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of rm[1].split(",")) {
          reducedSelectors.add(s.trim().replace(/\s+/g, " "));
        }
      }
    }

    const animatedSelectors = new Set<string>();
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        animatedSelectors.add(rawSel.trim().replace(/\s+/g, " "));
      }
    }

    expect(animatedSelectors.size).toBe(3);
    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });

  it("has zero dead fg-* classes, zero duplicate top-level selectors, and sits last in card static styles", () => {
    const fgDir = path.resolve(import.meta.dirname, "../src/cards/field_guide");
    const siblingSrc = listTsFiles(fgDir)
      .filter((f) => path.basename(f) !== "styles.ts")
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    for (const m of clean.matchAll(/\.(fg-[a-z0-9-]+)/g)) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(siblingSrc), `Dead CSS class .${cls} in field_guide/styles.ts`).toBe(true);
    }

    const topLevel = clean.replace(/@(?:container|media)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const seen = new Set<string>();
    for (const m of topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
    }

    // Verify cascade ordering on KrautControlFieldGuideCard.styles.
    const styles = KrautControlFieldGuideCard.styles;
    expect(Array.isArray(styles)).toBe(true);
    const list = styles as readonly unknown[];
    expect(list[0]).toBe(KC_TOKENS);
    expect(list.indexOf(KC_CARD_CHROME_STYLES)).toBeGreaterThan(0);
    expect(list.indexOf(KC_SELECT_STYLES)).toBeLessThan(list.indexOf(FIELD_GUIDE_STYLES));
    expect(list.indexOf(KC_CHIP_STYLES)).toBeLessThan(list.indexOf(FIELD_GUIDE_STYLES));
    expect(list.indexOf(KC_MARKDOWN_STYLES)).toBeLessThan(list.indexOf(FIELD_GUIDE_STYLES));
    expect(list.indexOf(FIELD_GUIDE_PRIMITIVE_STYLES)).toBeLessThan(
      list.indexOf(FIELD_GUIDE_STYLES),
    );
    expect(list[list.length - 1]).toBe(FIELD_GUIDE_STYLES);
  });
});

describe("field_guide/styles.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const hostTokens = extractCombinedHostTokens();

  it("clears WCAG 2.1 AA on all six :host --fg-* tokens across card and recessed surfaces", () => {
    const textTokens = ["--fg-link", "--fg-muted", "--fg-err-text"] as const;
    const iconTokens = ["--fg-accent", "--fg-info-accent", "--fg-ok-accent"] as const;

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);

      for (const tok of textTokens) {
        const fg = compositeOver(evalCssColor(`var(${tok})`, env), card);
        expect(contrastRatio(fg, card), `${theme.name}: ${tok} on card`).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(
          contrastRatio(fg, recessed),
          `${theme.name}: ${tok} on recessed`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const tok of iconTokens) {
        const fg = compositeOver(evalCssColor(`var(${tok})`, env), card);
        expect(contrastRatio(fg, card), `${theme.name}: ${tok} on card`).toBeGreaterThanOrEqual(
          3.0,
        );
        expect(
          contrastRatio(fg, recessed),
          `${theme.name}: ${tok} on recessed`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("clears >= 4.5:1 text and >= 3.0:1 UI/icon/border contrast on tab bar, scroll buttons, and growbox switcher", () => {
    const tabBase = getRuleBody(FG_CSS, ".tab-btn");
    const tabHover = getRuleBody(FG_CSS, '.tab-btn:hover:not(.active, [aria-selected="true"])');
    const tabActive = getRuleBody(FG_CSS, '.tab-btn.active,\n  .tab-btn[aria-selected="true"]');
    const tabActiveIcon = getRuleBody(
      FG_CSS,
      '.tab-btn.active ha-icon,\n  .tab-btn[aria-selected="true"] ha-icon',
    );
    const scrollBtn = getRuleBody(FG_CSS, ".fg-tab-scroll");
    const scrollHover = getRuleBody(FG_CSS, ".fg-tab-scroll:hover");
    const selectBorder = getPropertyValue(
      getRuleBody(FG_CSS, ".tent-select:hover:not(:disabled),\n  .tent-select:focus-visible"),
      "border-color",
    );

    const inactiveColor = getPropertyValue(tabBase, "color");
    const inactiveBgExpr = getPropertyValue(tabBase, "background");
    const hoverColor = getPropertyValue(tabHover, "color");
    const hoverBgExpr = getPropertyValue(tabHover, "background");
    const activeColor = getPropertyValue(tabActive, "color");
    const activeBgExpr = getPropertyValue(tabActive, "background");
    const activeRing = getPropertyValue(tabActive, "box-shadow").replace(
      /^inset\s+0\s+0\s+0\s+[\d.]+px\s+/,
      "",
    );
    const activeIconColor = getPropertyValue(tabActiveIcon, "color");
    const scrollRestColor = getPropertyValue(scrollBtn, "color");
    const scrollHoverColor = getPropertyValue(scrollHover, "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const inactiveBg = compositeOver(evalCssColor(inactiveBgExpr, env), card);
      const hoverBg = compositeOver(evalCssColor(hoverBgExpr, env), card);
      const activeBg = compositeOver(evalCssColor(activeBgExpr, env), card);

      expect(
        contrastRatio(compositeOver(evalCssColor(inactiveColor, env), inactiveBg), inactiveBg),
        `${theme.name}: inactive .tab-btn text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(hoverColor, env), hoverBg), hoverBg),
        `${theme.name}: hover .tab-btn text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(activeColor, env), activeBg), activeBg),
        `${theme.name}: active .tab-btn text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(activeRing, env), activeBg), activeBg),
        `${theme.name}: active .tab-btn ring vs active fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(activeIconColor, env), activeBg), activeBg),
        `${theme.name}: active .tab-btn icon`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(scrollRestColor, env), card), card),
        `${theme.name}: .fg-tab-scroll icon rest`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(scrollHoverColor, env), card), card),
        `${theme.name}: .fg-tab-scroll icon hover`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(selectBorder, env), card), card),
        `${theme.name}: .tent-select hover/focus border`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 4.5:1 text and >= 3.0:1 icon contrast on all .fg-tone-pill semantic badges", () => {
    const toneRules = ["badge-ok", "badge-info", "badge-warn", "badge-danger"] as const;

    const tintedRule = getRuleBody(
      FG_CSS,
      ".fg-tone-pill.badge-ok,\n  .fg-tone-pill.badge-info,\n  .fg-tone-pill.badge-warn,\n  .fg-tone-pill.badge-danger",
    );
    const tintedBgExpr = getPropertyValue(tintedRule, "background");
    const tintedTextExpr = getPropertyValue(tintedRule, "color");
    const tintedIconExpr = getPropertyValue(
      getRuleBody(
        FG_CSS,
        ".fg-tone-pill.badge-ok ha-icon,\n  .fg-tone-pill.badge-info ha-icon,\n  .fg-tone-pill.badge-warn ha-icon,\n  .fg-tone-pill.badge-danger ha-icon",
      ),
      "color",
    );

    const softRule = getRuleBody(FG_CSS, ".fg-tone-pill.badge-soft");
    const softBgExpr = getPropertyValue(softRule, "background");
    const softTextExpr = getPropertyValue(softRule, "color");
    const softIconExpr = getPropertyValue(
      getRuleBody(FG_CSS, ".fg-tone-pill.badge-soft ha-icon"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const baseEnv = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;

      for (const tone of toneRules) {
        const body = getRuleBody(FG_CSS, `.fg-tone-pill.${tone}`);
        const env = {
          ...baseEnv,
          "--fg-badge-accent": getPropertyValue(body, "--fg-badge-accent"),
          "--fg-badge-icon": getPropertyValue(body, "--fg-badge-icon"),
        };
        const bg = compositeOver(evalCssColor(tintedBgExpr, env), card);
        const text = compositeOver(evalCssColor(tintedTextExpr, env), bg);
        const icon = compositeOver(evalCssColor(tintedIconExpr, env), bg);

        expect(
          contrastRatio(text, bg),
          `${theme.name}: .fg-tone-pill.${tone} text`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(icon, bg),
          `${theme.name}: .fg-tone-pill.${tone} icon`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const softBg = compositeOver(evalCssColor(softBgExpr, baseEnv), card);
      const softText = compositeOver(evalCssColor(softTextExpr, baseEnv), softBg);
      const softIcon = compositeOver(evalCssColor(softIconExpr, baseEnv), softBg);
      expect(
        contrastRatio(softText, softBg),
        `${theme.name}: .fg-tone-pill.badge-soft text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(softIcon, softBg),
        `${theme.name}: .fg-tone-pill.badge-soft icon`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 4.5:1 text and >= 3.0:1 external icon contrast on tables and card footer", () => {
    const thColor = getPropertyValue(getRuleBody(FG_CSS, ":where(.table-wrap) th"), "color");
    const rowHoverBg = getPropertyValue(
      getRuleBody(FG_CSS, ":where(.table-wrap) tbody tr:hover"),
      "background",
    );
    const rowActiveBg = getPropertyValue(
      getRuleBody(FG_CSS, ":where(.table-wrap) tr.row-active"),
      "background",
    );
    const rowActiveHoverBg = getPropertyValue(
      getRuleBody(FG_CSS, ":where(.table-wrap) tbody tr.row-active:hover"),
      "background",
    );
    const footerColor = getPropertyValue(getRuleBody(FG_CSS, ".card-footer"), "color");
    const footerLinkColor = getPropertyValue(
      getRuleBody(FG_CSS, ".kc-ext-link.footer-link"),
      "color",
    );
    const footerLinkHover = getPropertyValue(
      getRuleBody(
        FG_CSS,
        ".kc-ext-link.footer-link:hover,\n  .kc-ext-link.footer-link:focus-visible",
      ),
      "color",
    );
    const extIconOpacity = Number.parseFloat(
      getPropertyValue(
        getRuleBody(KC_EXTERNAL_LINK_STYLES.cssText, ".kc-ext-link-icon"),
        "opacity",
      ),
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;

      expect(
        contrastRatio(compositeOver(evalCssColor(thColor, env), card), card),
        `${theme.name}: table th`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const [label, bgExpr] of [
        ["tbody tr:hover", rowHoverBg],
        ["tr.row-active", rowActiveBg],
        ["tbody tr.row-active:hover", rowActiveHoverBg],
      ] as const) {
        const bg = compositeOver(evalCssColor(bgExpr, env), card);
        const primary = compositeOver(evalCssColor("var(--primary-text-color, #212121)", env), bg);
        const muted = compositeOver(evalCssColor("var(--fg-muted)", env), bg);
        expect(
          contrastRatio(primary, bg),
          `${theme.name}: ${label} primary`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(muted, bg), `${theme.name}: ${label} muted`).toBeGreaterThanOrEqual(
          4.5,
        );
      }

      expect(
        contrastRatio(compositeOver(evalCssColor(footerColor, env), card), card),
        `${theme.name}: .card-footer text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(footerLinkColor, env), card), card),
        `${theme.name}: .footer-link rest`,
      ).toBeGreaterThanOrEqual(4.5);

      const rawLinkColor = evalCssColor(footerLinkColor, env);
      const extIconRest = compositeOver(
        [rawLinkColor[0], rawLinkColor[1], rawLinkColor[2], rawLinkColor[3] * extIconOpacity],
        card,
      );
      expect(
        contrastRatio(extIconRest, card),
        `${theme.name}: .footer-link .fg-ext-icon rest`,
      ).toBeGreaterThanOrEqual(3.0);

      expect(
        contrastRatio(compositeOver(evalCssColor(footerLinkHover, env), card), card),
        `${theme.name}: .footer-link:hover`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("field_guide/styles.ts container queries, specificity, RTL, touch targets, and Forced Colors", () => {
  const clean = stripCssComments(FG_CSS);

  it("keeps ha-card as inline-size container with zero dead self-queries inside @container blocks", () => {
    const chromeCard = getRuleBody(KC_CARD_CHROME_STYLES.cssText, "ha-card");
    expect(getPropertyValue(chromeCard, "container-type")).toBe("inline-size");
    expect(getPropertyValue(chromeCard, "overflow")).toBe("visible");

    const fgCard = getRuleBody(clean, "ha-card");
    expect(fgCard).not.toContain("container-type");
    expect(fgCard).not.toContain("overflow");

    const { blocks } = extractAtRuleBlocks(clean, /@container[^{]*\{/g);
    expect(blocks.length).toBe(2);
    for (const block of blocks) {
      expect(block).not.toMatch(/(?:^|[}\n])\s*ha-card\b/);
    }
    expect(getPropertyValue(getRuleBody(blocks[0], ".tent-select"), "width")).toBe("100%");
    expect(getPropertyValue(getRuleBody(blocks[1], ".tab-btn"), "padding-inline")).toBe("11px");
  });

  it("scopes data-table defaults via :where(.table-wrap) so .kc-md tables keep wrapping and tab modifiers win", () => {
    // No unscoped top-level table / th / td / tbody tr rules that would leak into .kc-md Markdown tables.
    const { remainder } = extractAtRuleBlocks(clean, /@(?:container|media)[^{]*\{/g);
    expect(remainder).not.toMatch(
      /(?:^|[}\n])\s*(?:table|th|td|tbody\s+tr|tr\.row-active)\s*[,{]/m,
    );

    const cellRule = getRuleBody(clean, ":where(.table-wrap) th,\n  :where(.table-wrap) td");
    expect(getPropertyValue(cellRule, "text-align")).toBe("start");
    expect(getPropertyValue(cellRule, "white-space")).toBe("nowrap");
    expect(getPropertyValue(cellRule, "border-block-end")).toBe("1px solid var(--kc-divider)");

    // Confirm KC_MARKDOWN_STYLES .kc-md td intentionally omits white-space so prose wraps cleanly.
    const mdTdRule = getRuleBody(KC_MARKDOWN_STYLES.cssText, ".kc-md td");
    expect(mdTdRule).not.toContain("white-space");
  });

  it("enforces logical RTL properties and anchors physical tab scroll chevrons cleanly in RTL", () => {
    expect(clean).not.toMatch(/\b(?:margin|padding|border)-(?:top|bottom|left|right)\s*:/);
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(clean).not.toMatch(/(?:^|;|\s)(?:top|bottom|left|right)\s*:/m);

    const rtlLeft = getRuleBody(
      clean,
      ".fg-tab-scroll.fg-scroll-strip-btn-left:dir(rtl),\n  :host(:dir(rtl)) .fg-tab-scroll.fg-scroll-strip-btn-left",
    );
    expect(getPropertyValue(rtlLeft, "justify-content")).toBe("flex-end");

    const rtlRight = getRuleBody(
      clean,
      ".fg-tab-scroll.fg-scroll-strip-btn-right:dir(rtl),\n  :host(:dir(rtl)) .fg-tab-scroll.fg-scroll-strip-btn-right",
    );
    expect(getPropertyValue(rtlRight, "justify-content")).toBe("flex-start");
  });

  it("protects touch targets, native button resets, symmetric pill padding, selectable tabpanel text, scroll padding, and 360px/zoom reflow", () => {
    const tabBar = getRuleBody(clean, ".tab-bar");
    expect(getPropertyValue(tabBar, "scroll-snap-type")).toBe("inline proximity");
    expect(getPropertyValue(tabBar, "scroll-padding-inline")).toBe("30px");

    const tabScroll = getRuleBody(clean, ".fg-tab-scroll");
    expect(Number.parseFloat(getPropertyValue(tabScroll, "width"))).toBeGreaterThanOrEqual(24);
    expect(getPropertyValue(tabScroll, "inset-block")).toBe("0");

    const tabBtn = getRuleBody(clean, ".tab-btn");
    expect(getPropertyValue(tabBtn, "appearance")).toBe("none");
    expect(getPropertyValue(tabBtn, "box-sizing")).toBe("border-box");
    expect(getPropertyValue(tabBtn, "margin")).toBe("0");
    expect(getPropertyValue(tabBtn, "font")).toBe("inherit");
    expect(Number.parseFloat(getPropertyValue(tabBtn, "min-height"))).toBeGreaterThanOrEqual(36);
    expect(getPropertyValue(tabBtn, "border-radius")).toContain("--kc-radius-pill");
    expect(getPropertyValue(tabBtn, "border")).toBe("none");
    expect(getPropertyValue(tabBtn, "user-select")).toBe("none");

    const tabpanel = getRuleBody(clean, ".fg-tabpanel");
    expect(getPropertyValue(tabpanel, "user-select")).toBe("text");

    const tabFocus = getRuleBody(clean, ".tab-btn:focus-visible");
    expect(getPropertyValue(tabFocus, "outline")).toBe("var(--kc-focus-ring)");
    expect(getPropertyValue(tabFocus, "outline-offset")).toBe("-2px");

    const badge = getRuleBody(clean, ".badge");
    expect(getPropertyValue(badge, "padding-block")).toBe("4px");
    expect(getPropertyValue(badge, "padding-inline")).toBe("10px");
    expect(getPropertyValue(badge, "max-width")).toBe("100%");

    const skelRow = getRuleBody(clean, ".fg-skeleton .kc-skel-row");
    expect(getPropertyValue(skelRow, "flex-wrap")).toBe("wrap");

    const tableWrap = getRuleBody(clean, ".table-wrap");
    expect(getPropertyValue(tableWrap, "overflow-x")).toBe("auto");
    expect(getPropertyValue(tableWrap, "max-width")).toBe("100%");
    expect(getPropertyValue(tableWrap, "user-select")).toBe("text");

    const footer = getRuleBody(clean, ".card-footer");
    expect(getPropertyValue(footer, "min-width")).toBe("0");
    expect(getPropertyValue(footer, "overflow-wrap")).toBe("anywhere");

    const footerLink = getRuleBody(clean, ".kc-ext-link.footer-link");
    expect(getPropertyValue(footerLink, "color")).toBe("var(--fg-muted)");
  });

  it("supports Forced Colors Mode with matching selector specificity for tabs, scroll buttons, skeletons, badges, and active rows", () => {
    const { blocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    const fc = blocks[0];

    const scrollFc = getRuleBody(fc, ".fg-tab-scroll");
    expect(getPropertyValue(scrollFc, "background")).toBe("Canvas");
    expect(getPropertyValue(scrollFc, "border")).toBe("1px solid ButtonBorder");
    expect(getPropertyValue(scrollFc, "color")).toBe("ButtonText");

    const activeTabFc = getRuleBody(fc, '.tab-btn.active,\n    .tab-btn[aria-selected="true"]');
    expect(getPropertyValue(activeTabFc, "background")).toBe("Highlight");
    expect(getPropertyValue(activeTabFc, "color")).toBe("HighlightText");
    expect(getPropertyValue(activeTabFc, "border-color")).toBe("Highlight");

    const activeIconFc = getRuleBody(
      fc,
      '.tab-btn.active ha-icon,\n    .tab-btn[aria-selected="true"] ha-icon',
    );
    expect(getPropertyValue(activeIconFc, "color")).toBe("HighlightText");

    const focusFc = getRuleBody(fc, ".tab-btn:focus-visible");
    expect(getPropertyValue(focusFc, "outline")).toBe("2px solid Highlight");
    expect(getPropertyValue(focusFc, "outline-offset")).toBe("-2px");

    const skelFc = getRuleBody(fc, ".kc-skeleton .kc-skel-box");
    expect(getPropertyValue(skelFc, "border")).toBe("1px solid CanvasText");

    const pillFc = getRuleBody(
      fc,
      ".fg-tone-pill:is(.badge-ok, .badge-info, .badge-warn, .badge-danger, .badge-soft)",
    );
    expect(getPropertyValue(pillFc, "border")).toBe("1px solid CanvasText");

    const activeRowFc = getRuleBody(fc, ":where(.table-wrap) tr.row-active");
    expect(getPropertyValue(activeRowFc, "outline")).toBe("2px solid Highlight");
    expect(getPropertyValue(activeRowFc, "outline-offset")).toBe("-2px");
  });
});
