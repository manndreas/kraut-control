/**
 * Design-system, accessibility, contrast, RTL, layout, and motion invariants
 * for `frontend/src/cards/journal/styles_base.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  JOURNAL_BASE_STYLES,
  JOURNAL_RESPONSIVE_STYLES,
} from "../src/cards/journal/styles_base.ts";
import { JOURNAL_PANELS_STYLES } from "../src/cards/journal/styles_panels.ts";
import { JOURNAL_TIMELINE_STYLES } from "../src/cards/journal/styles_timeline.ts";
import * as tokenExports from "../src/styles/tokens.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface HaThemePalette {
  name: string;
  vars: Record<string, string>;
  cardBg: Rgb;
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
];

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

function getPropertyValues(ruleBody: string, prop: string): string[] {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`, "gm");
  const values: string[] = [];
  for (const m of ruleBody.matchAll(re)) {
    values.push(m[1].trim().replace(/\s+/g, " "));
  }
  return values;
}

function getLastPropertyValue(ruleBody: string, prop: string): string {
  const vals = getPropertyValues(ruleBody, prop);
  expect(vals.length, `Missing property "${prop}" in rule`).toBeGreaterThan(0);
  return vals[vals.length - 1];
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

function resolveVarRefs(expr: string, env: Record<string, string>, depth = 0): string {
  expect(depth, `Cyclic CSS var() resolution in "${expr}"`).toBeLessThan(12);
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
    const inner = out.slice(idx + 4, end);
    const parts = splitTopLevelCommas(inner);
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

function extractHostTokens(): Record<string, string> {
  const hostBody = getRuleBody(tokenExports.KC_TOKENS.cssText, ":host");
  const out: Record<string, string> = {};
  for (const m of hostBody.matchAll(/(--kc-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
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
    expect(closeBrace, "Unclosed @-rule block").toBeGreaterThan(openBrace);
    remainder += cssText.slice(cursor, start);
    blocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { blocks, remainder };
}

describe("journal/styles_base.ts structural integrity & Web Component standards", () => {
  const sheets = [
    ["JOURNAL_BASE_STYLES", JOURNAL_BASE_STYLES],
    ["JOURNAL_RESPONSIVE_STYLES", JOURNAL_RESPONSIVE_STYLES],
  ] as const;

  it("keeps balanced braces/parentheses, valid color-mix(), and zero :host-context() usage", () => {
    for (const [name, sheet] of sheets) {
      const clean = stripCssComments(sheet.cssText);
      let braces = 0;
      let parens = 0;
      for (const ch of clean) {
        if (ch === "{") braces += 1;
        else if (ch === "}") braces -= 1;
        else if (ch === "(") parens += 1;
        else if (ch === ")") parens -= 1;
        expect(braces, `${name}: unmatched closing brace`).toBeGreaterThanOrEqual(0);
        expect(parens, `${name}: unmatched closing paren`).toBeGreaterThanOrEqual(0);
      }
      expect(braces, `${name}: unclosed brace`).toBe(0);
      expect(parens, `${name}: unclosed paren`).toBe(0);

      expect(clean, `${name}: must not use Chromium-only :host-context()`).not.toContain(
        ":host-context(",
      );
      expect(clean, `${name}: invalid outline shorthand around --kc-focus-ring`).not.toMatch(
        /outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring\)/,
      );
      expect(clean, `${name}: invalid box-shadow usage of --kc-focus-ring`).not.toMatch(
        /box-shadow\s*:\s*[^;]*var\(--kc-focus-ring\)/,
      );

      for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
        expect(m[1].trim().startsWith("in srgb,"), `${name}: invalid color-mix(${m[1]})`).toBe(
          true,
        );
      }
      for (const m of clean.matchAll(
        /color-mix\([^;{}]*var\((--(?:primary|secondary)-text-color)\)/g,
      )) {
        expect.fail(`${name}: ${m[1]} inside color-mix() lacks a fallback value`);
      }
    }
  });

  it("provides a non-color-mix parse-time pre-fallback before every direct color-mix() declaration", () => {
    const clean = stripCssComments(
      `${JOURNAL_BASE_STYLES.cssText}\n${JOURNAL_RESPONSIVE_STYLES.cssText}`,
    );
    for (const ruleMatch of clean.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const selector = ruleMatch[1].trim().replace(/\s+/g, " ");
      const decls = ruleMatch[2]
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const colon = d.indexOf(":");
          return colon === -1
            ? null
            : { prop: d.slice(0, colon).trim().toLowerCase(), val: d.slice(colon + 1).trim() };
        })
        .filter((d): d is { prop: string; val: string } => d !== null);

      for (let i = 0; i < decls.length; i += 1) {
        if (!decls[i].val.includes("color-mix(")) continue;
        const prop = decls[i].prop;
        const hasFallback = decls
          .slice(0, i)
          .some((prev) => prev.prop === prop && !prev.val.includes("color-mix("));
        expect(
          hasFallback,
          `${selector}: "${prop}: ${decls[i].val}" missing preceding non-color-mix fallback`,
        ).toBe(true);
      }
    }
  });

  it("keeps ha-card overflow visible, optical pill padding intact, and text font-size >= 12px", () => {
    const baseClean = stripCssComments(JOURNAL_BASE_STYLES.cssText);
    const respClean = stripCssComments(JOURNAL_RESPONSIVE_STYLES.cssText);
    const combined = `${baseClean}\n${respClean}`;

    const cardRule = getRuleBody(baseClean, "ha-card");
    expect(cardRule).not.toMatch(/\boverflow\s*:\s*hidden\b/);
    expect(cardRule).toContain("container-name: jr-card");

    // Shared .kc-btn-* and .kc-seg-btn rules must never override shared optical padding-block.
    const tonalRule = getRuleBody(baseClean, ".jr-toolbar-actions .kc-btn-tonal");
    expect(tonalRule).not.toMatch(/(?:^|;)\s*padding\s*:/m);
    expect(tonalRule).not.toMatch(/(?:^|;)\s*padding-block/m);
    expect(tonalRule).toContain("min-height: 40px");
    expect(tonalRule).not.toMatch(/(?:^|;)\s*height\s*:\s*40px/m);

    const jumpBtnRule = getRuleBody(baseClean, ".jr-jump-run-btn");
    expect(jumpBtnRule).toContain("padding-inline: 10px");
    expect(jumpBtnRule).not.toMatch(/(?:^|;)\s*padding\s*:/m);

    const segBtnResp = getRuleBody(respClean, ".jr-tabs .kc-seg-btn");
    expect(segBtnResp).toContain("padding-inline: 5px");
    expect(segBtnResp).not.toMatch(/(?:^|;)\s*padding\s*:/m);

    // Every explicit font-size declaration must stay >= 12px (custom --kc-tip-font-size excluded).
    for (const m of combined.matchAll(/(?<![a-z0-9-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      const pxMatch = /^([\d.]+)px$/.exec(val);
      if (pxMatch) {
        expect(
          Number.parseFloat(pxMatch[1]),
          `font-size below 12px: ${val}`,
        ).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it("references every defined .jr-* selector in sibling journal modules (zero dead rules)", () => {
    const journalDir = path.resolve(import.meta.dirname, "../src/cards/journal");
    const otherSrc = fs
      .readdirSync(journalDir)
      .filter((f) => f.endsWith(".ts") && f !== "styles_base.ts")
      .map((f) => fs.readFileSync(path.join(journalDir, f), "utf8"))
      .join("\n");

    const clean = stripCssComments(
      `${JOURNAL_BASE_STYLES.cssText}\n${JOURNAL_RESPONSIVE_STYLES.cssText}`,
    );
    const jrClasses = new Set<string>();
    for (const m of clean.matchAll(/\.(jr-[a-z0-9-]+)/g)) {
      jrClasses.add(m[1]);
    }
    expect(jrClasses.size).toBeGreaterThan(20);
    for (const cls of jrClasses) {
      expect(otherSrc.includes(cls), `Unused selector ".${cls}" in styles_base.ts`).toBe(true);
    }
  });
});

describe("journal/styles_base.ts WCAG 2.1 AA contrast across Light, Core Light, and Dark themes", () => {
  const hostTokens = extractHostTokens();
  const baseCss = JOURNAL_BASE_STYLES.cssText;

  it("avoids raw --warning-color, --disabled-text-color, and raw solid --primary-color strokes", () => {
    const clean = stripCssComments(
      `${JOURNAL_BASE_STYLES.cssText}\n${JOURNAL_RESPONSIVE_STYLES.cssText}`,
    );
    expect(clean).not.toContain("--warning-color");
    expect(clean).not.toContain("--disabled-text-color");

    // Raw --primary-color is only permitted inside translucent color-mix() tint fills.
    const withoutColorMix = clean.replace(/color-mix\([^;{}]+\)/g, "");
    expect(withoutColorMix).not.toContain("--primary-color");
    expect(withoutColorMix).not.toContain("#03a9f4");
  });

  it("clears >= 4.5:1 text contrast on inline genetics, efficiency, and run metadata", () => {
    const genExpr = getLastPropertyValue(getRuleBody(baseCss, ".jr-genetics-inline"), "color");
    const autoExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".jr-genetics-inline.is-auto"),
      "color",
    );
    const effExpr = getLastPropertyValue(getRuleBody(baseCss, ".jr-fact.is-efficiency"), "color");
    const idExpr = getLastPropertyValue(getRuleBody(baseCss, ".jr-run-identity"), "color");
    const factsExpr = getLastPropertyValue(getRuleBody(baseCss, ".jr-run-facts"), "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      for (const [label, expr] of [
        [".jr-genetics-inline", genExpr],
        [".jr-genetics-inline.is-auto", autoExpr],
        [".jr-fact.is-efficiency", effExpr],
        [".jr-run-identity", idExpr],
        [".jr-run-facts", factsExpr],
      ] as const) {
        const fg = compositeOver(evalCssColor(expr, env), theme.cardBg);
        expect(contrastRatio(fg, theme.cardBg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
  });

  it("clears >= 3.0:1 non-text contrast on active icon buttons, macro selection ring, and closing-notes accent", () => {
    const activeRule = getRuleBody(
      baseCss,
      ".jr-toolbar-actions .kc-icon-btn.is-active,\n  .jr-view-controls .kc-icon-btn.is-active,\n  .jr-meta-edit-btn.is-active",
    );
    const activeBorderExpr = getLastPropertyValue(activeRule, "box-shadow").replace(
      /^inset\s+0\s+0\s+0\s+[\d.]+px\s+/,
      "",
    );
    const activeBgExpr = getLastPropertyValue(activeRule, "background");
    const activeColorExpr = getLastPropertyValue(activeRule, "color");
    const activeFallbackBgExpr = getPropertyValues(activeRule, "background")[0];

    const notesRule = getRuleBody(baseCss, ".jr-run-notes");
    const notesBorderExpr = getLastPropertyValue(notesRule, "border-inline-start").replace(
      /^3px\s+solid\s+/,
      "",
    );
    const notesBgExpr = getLastPropertyValue(notesRule, "background");

    const selectedSegRule = getRuleBody(baseCss, ".jr-macro-seg.is-selected");
    const selectedShadow = getLastPropertyValue(selectedSegRule, "box-shadow");
    const ringMatch = /0 0 0 3\.5px\s+(var\([^)]+\))/.exec(selectedShadow);
    expect(ringMatch, ".jr-macro-seg.is-selected outer ring missing").not.toBeNull();
    const selectedRingExpr = ringMatch![1];

    const jumpIconExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".jr-jump-run-btn ha-icon"),
      "color",
    );
    const dotActiveExpr = getLastPropertyValue(
      getRuleBody(baseCss, ".jr-status-dot.is-active"),
      "background",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const activeBg = compositeOver(evalCssColor(activeBgExpr, env), theme.cardBg);
      const activeFallbackBg = compositeOver(evalCssColor(activeFallbackBgExpr, env), theme.cardBg);
      const activeBorder = compositeOver(evalCssColor(activeBorderExpr, env), theme.cardBg);
      const activeIcon = compositeOver(evalCssColor(activeColorExpr, env), activeBg);
      const activeIconFallback = compositeOver(
        evalCssColor(activeColorExpr, env),
        activeFallbackBg,
      );

      expect(
        contrastRatio(activeBorder, theme.cardBg),
        `${theme.name}: active icon-btn border vs card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(activeBorder, activeBg),
        `${theme.name}: active icon-btn border vs active bg`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(activeIcon, activeBg),
        `${theme.name}: active icon-btn icon vs active bg`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(activeIconFallback, activeFallbackBg),
        `${theme.name}: active icon-btn icon vs fallback bg`,
      ).toBeGreaterThanOrEqual(3.0);

      const notesBg = compositeOver(evalCssColor(notesBgExpr, env), theme.cardBg);
      const notesBorder = compositeOver(evalCssColor(notesBorderExpr, env), notesBg);
      expect(
        contrastRatio(notesBorder, notesBg),
        `${theme.name}: .jr-run-notes border-inline-start vs recessed bg`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(notesBorder, theme.cardBg),
        `${theme.name}: .jr-run-notes border-inline-start vs card bg`,
      ).toBeGreaterThanOrEqual(3.0);

      const segRing = compositeOver(evalCssColor(selectedRingExpr, env), theme.cardBg);
      expect(
        contrastRatio(segRing, theme.cardBg),
        `${theme.name}: .jr-macro-seg.is-selected halo ring`,
      ).toBeGreaterThanOrEqual(3.0);

      const jumpIcon = compositeOver(evalCssColor(jumpIconExpr, env), notesBg);
      expect(
        contrastRatio(jumpIcon, notesBg),
        `${theme.name}: .jr-jump-run-btn ha-icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const dotActive = compositeOver(evalCssColor(dotActiveExpr, env), theme.cardBg);
      expect(
        contrastRatio(dotActive, theme.cardBg),
        `${theme.name}: .jr-status-dot.is-active`,
      ).toBeGreaterThanOrEqual(3.0);
    }

    // Empty-block icon inherits .kc-empty-state ha-icon opacity: 0.85 (>= 4.5:1) instead of dimming to 0.65.
    const emptyIconRule = getRuleBody(baseCss, ".jr-empty-block > ha-icon");
    expect(emptyIconRule).not.toMatch(/\bopacity\s*:/);
  });
});

describe("journal/styles_base.ts focus rings, touch targets, RTL, 360px overflow, and motion", () => {
  const baseCss = JOURNAL_BASE_STYLES.cssText;
  const respCss = JOURNAL_RESPONSIVE_STYLES.cssText;

  it("resets native button defaults, expands touch targets, and guards Forced Colors Mode on .jr-macro-seg", () => {
    const segRule = getRuleBody(baseCss, ".jr-macro-seg");
    expect(segRule).toContain("appearance: none");
    expect(segRule).toContain("box-sizing: border-box");
    expect(segRule).toContain("font: inherit");
    expect(segRule).toContain("min-width: 0");
    expect(segRule).toContain("inset 0 0 0 1px color-mix(");

    const hitRule = getRuleBody(baseCss, ".jr-macro-seg::after");
    expect(hitRule).toContain("inset: -9px 0");

    const focusRule = getRuleBody(baseCss, ".jr-macro-seg:focus-visible");
    expect(focusRule).toContain("outline: var(--kc-focus-ring)");
    expect(focusRule).toContain("z-index: 2");

    const { blocks: forcedBlocks } = extractAtRuleBlocks(
      stripCssComments(baseCss),
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(forcedBlocks.length).toBeGreaterThanOrEqual(1);
    expect(forcedBlocks[0]).toContain(".jr-macro-seg");
    expect(forcedBlocks[0]).toContain("CanvasText");
    expect(forcedBlocks[0]).toContain(".jr-macro-seg.is-selected");
    expect(forcedBlocks[0]).toContain("Highlight");
  });

  it("uses RTL-safe logical inline properties with zero physical left/right declarations", () => {
    const clean = stripCssComments(`${baseCss}\n${respCss}`);
    expect(clean).not.toMatch(
      /\b(?:margin|padding|border)-(?:left|right)\b|\btext-align\s*:\s*(?:left|right)\b/,
    );
    expect(clean).toContain("margin-inline-start");
    expect(clean).toContain("padding-inline");
    expect(clean).toContain("border-inline-start");
  });

  it("enforces min-width: 0 and overflow-wrap guards for 360px zero-overflow", () => {
    expect(getRuleBody(baseCss, ".jr-toolbar-actions")).toContain("min-width: 0");
    expect(getRuleBody(baseCss, ".jr-toolbar-actions .kc-btn-tonal")).toContain("min-width: 0");
    expect(getRuleBody(baseCss, ".jr-toolbar-actions .kc-btn-tonal > span")).toContain(
      "text-overflow: ellipsis",
    );
    expect(getRuleBody(baseCss, ".jr-run-identity-row")).toContain("min-width: 0");
    expect(getRuleBody(baseCss, ".jr-status-inline")).toContain("overflow-wrap: anywhere");
    expect(getRuleBody(baseCss, ".jr-meta-inline")).toContain("min-width: 0");
    expect(getRuleBody(baseCss, ".jr-meta-inline")).toContain("overflow-wrap: anywhere");
    expect(getRuleBody(baseCss, ".jr-run-facts")).toContain("min-width: 0");
    expect(getRuleBody(baseCss, ".jr-fact")).toContain("overflow-wrap: anywhere");

    const notesRule = getRuleBody(baseCss, ".jr-run-notes");
    expect(notesRule).toContain("box-sizing: border-box");
    expect(notesRule).toContain("min-width: 0");
    expect(notesRule).toContain("overflow-wrap: anywhere");

    expect(getRuleBody(respCss, ".jr-new-entry-btn")).toContain("min-width: 0");
    expect(getRuleBody(respCss, ".jr-tabs .kc-seg-btn")).toContain("min-width: 0");
    expect(getRuleBody(respCss, ".jr-view-controls")).toContain("flex-wrap: wrap");
    expect(getRuleBody(respCss, ".jr-export-actions > .jr-zip-wrap")).toContain("min-width: 0");
  });

  it("matches every Journal transition, animation, and hover scale inside prefers-reduced-motion", () => {
    const allJournalCss = stripCssComments(
      [
        JOURNAL_BASE_STYLES.cssText,
        JOURNAL_PANELS_STYLES.cssText,
        JOURNAL_TIMELINE_STYLES.cssText,
        JOURNAL_RESPONSIVE_STYLES.cssText,
      ].join("\n"),
    );

    const { blocks: reducedBlocks, remainder } = extractAtRuleBlocks(
      allJournalCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(reducedBlocks.length).toBeGreaterThanOrEqual(1);

    const reducedTransitionSelectors = new Set<string>();
    const reducedAnimationSelectors = new Set<string>();
    const reducedTransformSelectors = new Set<string>();
    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        const sels = rm[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
        if (/\btransition\s*:\s*none\b/.test(rm[2])) {
          for (const s of sels) reducedTransitionSelectors.add(s);
        }
        if (/\banimation\s*:\s*none\b/.test(rm[2])) {
          for (const s of sels) reducedAnimationSelectors.add(s);
        }
        if (/\btransform\s*:\s*none\b/.test(rm[2])) {
          for (const s of sels) reducedTransformSelectors.add(s);
        }
      }
    }

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const sels = m[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
      if (/\btransition\s*:/.test(m[2])) {
        for (const sel of sels) {
          expect(
            reducedTransitionSelectors.has(sel),
            `Transitioned selector "${sel}" missing from prefers-reduced-motion`,
          ).toBe(true);
        }
      }
      if (/\banimation\s*:/.test(m[2])) {
        for (const sel of sels) {
          expect(
            reducedAnimationSelectors.has(sel),
            `Animated selector "${sel}" missing from prefers-reduced-motion`,
          ).toBe(true);
        }
      }
    }

    expect(reducedTransformSelectors.has(".jr-macro-seg:hover:not(.is-selected)")).toBe(true);
    expect(reducedTransformSelectors.has(".jr-photo-card:hover .jr-photo-img")).toBe(true);
  });
});
