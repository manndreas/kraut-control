/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/field_guide/tabs/styles_setup.ts`.
 *
 * Covers CSS syntax & `color-mix()` fallback safety, Light/Core-Light/Dark/Unthemed
 * WCAG 2.1 AA contrast (T0–T4 tier dots & badges, callout stripes/icons, warmup
 * progress bar, capability matrix hover/bottleneck states, recommendation buttons,
 * and Settings Finder source chips), cascade specificity against `tokens.ts`,
 * logical RTL layout & directional icon mirroring, `@container` 640px/420px reflow,
 * touch targets, Forced Colors Mode, and 1:1 `prefers-reduced-motion: reduce` guards.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { SETUP_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_setup.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface HaThemePalette {
  name: string;
  vars: Record<string, string>;
  cardBg: Rgb;
  primaryTextFallback: Rgb;
}

const HA_THEMES: readonly HaThemePalette[] = [
  {
    name: "HA Light (#f0f0f0)",
    cardBg: [255, 255, 255],
    primaryTextFallback: [33, 33, 33],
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
    primaryTextFallback: [33, 33, 33],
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
    primaryTextFallback: [225, 225, 225],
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
    primaryTextFallback: [33, 33, 33],
    vars: {},
  },
];

const SETUP_CSS = SETUP_TAB_STYLES.cssText;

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
  expect(depth, `Cyclic CSS var() resolution in "${expr}"`).toBeLessThan(16);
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

function extractCustomProps(cssText: string, selector: string): Record<string, string> {
  const body = getRuleBody(cssText, selector);
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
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
    expect(closeBrace, `Unclosed at-rule block at index ${start}`).toBeGreaterThan(openBrace);
    remainder += cssText.slice(cursor, start);
    blocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { blocks, remainder };
}

function extractColorMixCalls(cssText: string): string[] {
  const calls: string[] = [];
  let idx = cssText.indexOf("color-mix(");
  while (idx !== -1) {
    let depth = 0;
    let end = -1;
    for (let i = idx + "color-mix".length; i < cssText.length; i += 1) {
      if (cssText[i] === "(") depth += 1;
      else if (cssText[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    expect(end, `Unclosed color-mix() at index ${idx}`).toBeGreaterThan(idx);
    calls.push(cssText.slice(idx, end + 1));
    idx = cssText.indexOf("color-mix(", end + 1);
  }
  return calls;
}

describe("field_guide/tabs/styles_setup.ts structural integrity, fallbacks, and hygiene", () => {
  const clean = stripCssComments(SETUP_CSS);

  it("keeps balanced braces/parentheses and explicit fallbacks on every text token inside color-mix()", () => {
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

    const mixCalls = extractColorMixCalls(clean);
    expect(mixCalls.length).toBeGreaterThan(15);
    for (const call of mixCalls) {
      const inner = call.slice("color-mix(".length, -1).trim();
      expect(inner.startsWith("in srgb,"), `Expected in srgb in ${call}`).toBe(true);
      for (const m of call.matchAll(/var\(\s*(--(?:primary|secondary)-text-color)\s*\)/g)) {
        expect.fail(`${m[1]} inside ${call} is missing a fallback value`);
      }
    }
  });

  it("forbids :host-context(), raw --disabled-text-color, direct --secondary-text-color text, sub-12px fonts, and invalid focus rings", () => {
    expect(clean).not.toContain(":host-context");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toMatch(/\boutline\s*:\s*(?:none|0)\b/i);
    expect(clean).not.toMatch(/\boutline\s*:[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/\bcolor\s*:\s*var\(--secondary-text-color/);

    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      const pxMatch = /^([\d.]+)px$/i.exec(val);
      if (pxMatch) {
        expect(Number.parseFloat(pxMatch[1]), `Sub-12px font-size: ${val}`).toBeGreaterThanOrEqual(
          12,
        );
      }
      const remMatch = /^([\d.]+)rem$/i.exec(val);
      if (remMatch) {
        expect(
          Number.parseFloat(remMatch[1]) * 16,
          `Sub-12px rem font-size: ${val}`,
        ).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it("has zero dead setup/tier/imp/src CSS classes and zero duplicate top-level selectors", () => {
    const setupTs = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/cards/field_guide/tabs/setup.ts"),
      "utf8",
    );

    for (const m of clean.matchAll(/\.((?:setup|tier|imp|badge-tier|src)-[a-z0-9-]+)/g)) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(setupTs), `Dead CSS class .${cls} in styles_setup.ts`).toBe(true);
    }

    const withoutAtRules = extractAtRuleBlocks(clean, /@(?:container|media)[^{]*\{/g).remainder;
    const seen = new Set<string>();
    for (const m of withoutAtRules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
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

    expect([...animatedSelectors].sort()).toEqual([".setup-progress-fill", ".setup-rec-item"]);
    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });
});

describe("field_guide/tabs/styles_setup.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and Unthemed", () => {
  const kcTokens = extractCustomProps(KC_TOKENS.cssText, ":host");
  const setupTokens = extractCustomProps(SETUP_CSS, ".setup-workspace");

  function themeEnv(theme: HaThemePalette, extra: Record<string, string> = {}) {
    return { ...theme.vars, ...kcTokens, ...setupTokens, ...extra };
  }

  function primaryTextRgb(theme: HaThemePalette, env: Record<string, string>, bg: Rgb): Rgb {
    if ("--primary-text-color" in theme.vars) {
      return compositeOver(evalCssColor("var(--primary-text-color)", env), bg);
    }
    return theme.primaryTextFallback;
  }

  it("clears >= 3.0:1 on T0–T4 tier dots and >= 4.5:1 on T0–T4 badge text (including .is-not-needed)", () => {
    const t0RingRule = getRuleBody(
      SETUP_CSS,
      ".setup-tier-badge.badge-tier-0 .setup-tier-dot,\n  .setup-stage-pill.badge-tier-0 .setup-tier-dot,\n  .setup-tier-dot.badge-tier-0",
    );
    expect(getPropertyValue(t0RingRule, "background")).toBe("transparent");
    const t0RingColor = getPropertyValue(t0RingRule, "border").split("solid ")[1];
    expect(t0RingRule).not.toContain("opacity");

    const notNeededRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-tier-badge.is-not-needed");
    expect(getPropertyValue(notNeededRule, "border-style")).toBe("dashed");
    expect(notNeededRule).not.toContain("opacity");

    const t0BadgeRule = getRuleBody(
      SETUP_CSS,
      ".setup-tier-badge.badge-tier-0,\n  .setup-stage-pill.badge-tier-0",
    );
    const t0BadgeBgExpr = getPropertyValue(t0BadgeRule, "background");
    const t0BadgeColorExpr = getPropertyValue(t0BadgeRule, "color");

    const tintedRule = getRuleBody(
      SETUP_CSS,
      ".setup-tier-badge.badge-tier-1,\n  .setup-tier-badge.badge-tier-2,\n  .setup-tier-badge.badge-tier-3,\n  .setup-tier-badge.badge-tier-4,\n  .setup-stage-pill.badge-tier-1,\n  .setup-stage-pill.badge-tier-2,\n  .setup-stage-pill.badge-tier-3,\n  .setup-stage-pill.badge-tier-4",
    );
    const tintedBgExpr = getPropertyValue(tintedRule, "background");

    const tierVars = [1, 2, 3, 4].map((n) => ({
      code: `T${n}`,
      vars: extractCustomProps(
        SETUP_CSS,
        `.setup-tier-badge.badge-tier-${n},\n  .setup-stage-pill.badge-tier-${n},\n  .setup-tier-dot.badge-tier-${n}`,
      ),
    }));

    for (const theme of HA_THEMES) {
      const baseEnv = themeEnv(theme);
      const card = theme.cardBg;
      const t0Bg = compositeOver(evalCssColor(t0BadgeBgExpr, baseEnv), card);

      expect(
        contrastRatio(compositeOver(evalCssColor(t0RingColor, baseEnv), card), card),
        `${theme.name}: T0 ring on card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(t0RingColor, baseEnv), t0Bg), t0Bg),
        `${theme.name}: T0 ring on recessed badge`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(t0BadgeColorExpr, baseEnv), t0Bg), t0Bg),
        `${theme.name}: T0 / not-needed badge text on recessed`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const tier of tierVars) {
        const env = themeEnv(theme, tier.vars);
        const badgeBg = compositeOver(evalCssColor(tintedBgExpr, env), card);
        const dotOnCard = compositeOver(evalCssColor("var(--tier-dot)", env), card);
        const dotOnBadge = compositeOver(evalCssColor("var(--tier-dot)", env), badgeBg);

        expect(
          contrastRatio(dotOnCard, card),
          `${theme.name}: ${tier.code} dot on card legend`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(dotOnBadge, badgeBg),
          `${theme.name}: ${tier.code} dot on badge`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(primaryTextRgb(theme, env, badgeBg), badgeBg),
          `${theme.name}: ${tier.code} badge label`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears AA contrast on callout start stripes, icons, highlighted recommendations, and warmup progress bar", () => {
    const calloutBase = getRuleBody(SETUP_CSS, ".setup-callout");
    const calloutBgExpr = getPropertyValue(calloutBase, "background");
    const calloutStripeExpr = getPropertyValue(calloutBase, "border-inline-start").split(
      "solid ",
    )[1];
    const recHiBgExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-rec-item.is-highlighted"),
      "background",
    );
    const recReasonColorExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-rec-reason"),
      "color",
    );
    const calloutNoteColorExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-callout-note"),
      "color",
    );

    const trackRule = getRuleBody(SETUP_CSS, ".setup-progress-track");
    const trackBgExpr = getPropertyValue(trackRule, "background");
    const trackBorderExpr = getPropertyValue(trackRule, "border").split("solid ")[1];
    const fillBgExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-progress-fill"),
      "background",
    );

    const variants = [
      { name: "warmup", vars: extractCustomProps(SETUP_CSS, ".setup-warmup-box") },
      { name: "danger", vars: extractCustomProps(SETUP_CSS, ".setup-rec-box.is-danger") },
      { name: "warn", vars: extractCustomProps(SETUP_CSS, ".setup-rec-box.is-warn") },
      { name: "info", vars: extractCustomProps(SETUP_CSS, ".setup-rec-box.is-info") },
      { name: "ok", vars: extractCustomProps(SETUP_CSS, ".setup-ok-box") },
    ];

    for (const theme of HA_THEMES) {
      const card = theme.cardBg;

      for (const variant of variants) {
        const env = themeEnv(theme, variant.vars);
        const calloutBg = compositeOver(evalCssColor(calloutBgExpr, env), card);
        const stripeRgb = compositeOver(evalCssColor(calloutStripeExpr, env), card);
        const iconRgb = compositeOver(evalCssColor("var(--callout-icon)", env), calloutBg);

        expect(
          contrastRatio(stripeRgb, card),
          `${theme.name}: ${variant.name} callout 3px start stripe`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(iconRgb, calloutBg),
          `${theme.name}: ${variant.name} callout icon`,
        ).toBeGreaterThanOrEqual(3.0);

        if (variant.name === "danger" || variant.name === "warn" || variant.name === "info") {
          const hiBg = compositeOver(evalCssColor(recHiBgExpr, env), calloutBg);
          expect(
            contrastRatio(compositeOver(evalCssColor(recReasonColorExpr, env), hiBg), hiBg),
            `${theme.name}: ${variant.name} highlighted rec reason`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        if (variant.name === "warmup") {
          expect(
            contrastRatio(
              compositeOver(evalCssColor(calloutNoteColorExpr, env), calloutBg),
              calloutBg,
            ),
            `${theme.name}: warmup note`,
          ).toBeGreaterThanOrEqual(4.5);

          const trackBg = compositeOver(evalCssColor(trackBgExpr, env), calloutBg);
          const trackBorder = compositeOver(evalCssColor(trackBorderExpr, env), calloutBg);
          const fillRgb = compositeOver(evalCssColor(fillBgExpr, env), trackBg);

          expect(
            contrastRatio(trackBorder, calloutBg),
            `${theme.name}: warmup progress track border`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(fillRgb, trackBg),
            `${theme.name}: warmup progress fill vs track`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(fillRgb, calloutBg),
            `${theme.name}: warmup progress fill vs callout`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    }
  });

  it("clears AA contrast on capability table muted text, importance icons, and warning/danger .setup-rec-link buttons", () => {
    const warnRowExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck"),
      "background",
    );
    const warnRowHoverExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck:hover"),
      "background",
    );
    const errRowExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck.is-danger"),
      "background",
    );
    const errRowHoverExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".setup-table tbody tr.setup-row-bottleneck.is-danger:hover"),
      "background",
    );

    const impCore = getPropertyValue(getRuleBody(SETUP_CSS, ".imp-core .imp-icon"), "color");
    const impHigh = getPropertyValue(getRuleBody(SETUP_CSS, ".imp-high .imp-icon"), "color");
    const impSit = getPropertyValue(getRuleBody(SETUP_CSS, ".imp-situational .imp-icon"), "color");
    const impOpt = getPropertyValue(
      getRuleBody(SETUP_CSS, ".imp-optional .imp-icon,\n  .imp-not-needed .imp-icon"),
      "color",
    );
    const rowOkIcon = getPropertyValue(getRuleBody(SETUP_CSS, ".setup-row-ok ha-icon"), "color");

    const recLinkRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link");
    const recLinkHoverRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link:hover:not(:disabled)");
    const recLinkIcon = getPropertyValue(
      getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link ha-icon"),
      "color",
    );
    const recDangerRule = getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link.is-danger");
    const recDangerHoverRule = getRuleBody(
      SETUP_CSS,
      ".kc-chip.setup-rec-link.is-danger:hover:not(:disabled)",
    );
    const recDangerIcon = getPropertyValue(
      getRuleBody(SETUP_CSS, ".kc-chip.setup-rec-link.is-danger ha-icon"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = themeEnv(theme);
      const card = theme.cardBg;
      const rowHover = compositeOver(
        evalCssColor("color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent)", env),
        card,
      );
      const warnRow = compositeOver(evalCssColor(warnRowExpr, env), card);
      const warnRowHover = compositeOver(evalCssColor(warnRowHoverExpr, env), card);
      const errRow = compositeOver(evalCssColor(errRowExpr, env), card);
      const errRowHover = compositeOver(evalCssColor(errRowHoverExpr, env), card);

      for (const [bgName, bg] of [
        ["card", card],
        ["row hover", rowHover],
        ["warn bottleneck hover", warnRowHover],
        ["danger bottleneck hover", errRowHover],
      ] as const) {
        expect(
          contrastRatio(compositeOver(evalCssColor("var(--setup-muted)", env), bg), bg),
          `${theme.name}: --setup-muted on ${bgName}`,
        ).toBeGreaterThanOrEqual(4.5);

        for (const [impName, impExpr] of [
          ["core", impCore],
          ["high", impHigh],
          ["situational", impSit],
          ["optional/not-needed", impOpt],
        ] as const) {
          expect(
            contrastRatio(compositeOver(evalCssColor(impExpr, env), bg), bg),
            `${theme.name}: imp-${impName} icon on ${bgName}`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }

      expect(
        contrastRatio(compositeOver(evalCssColor(rowOkIcon, env), rowHover), rowHover),
        `${theme.name}: .setup-row-ok icon on hover`,
      ).toBeGreaterThanOrEqual(3.0);

      // Warning .setup-rec-link rest & hover
      const recBg = compositeOver(
        evalCssColor(getPropertyValue(recLinkRule, "background"), env),
        card,
      );
      const recHoverBg = compositeOver(
        evalCssColor(getPropertyValue(recLinkHoverRule, "background"), env),
        card,
      );
      expect(
        contrastRatio(
          compositeOver(evalCssColor(getPropertyValue(recLinkRule, "border-color"), env), warnRow),
          warnRow,
        ),
        `${theme.name}: .setup-rec-link border on warn row`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(
            evalCssColor(getPropertyValue(recLinkHoverRule, "border-color"), env),
            warnRowHover,
          ),
          warnRowHover,
        ),
        `${theme.name}: .setup-rec-link:hover border on warn hover row`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(recLinkIcon, env), recHoverBg), recHoverBg),
        `${theme.name}: .setup-rec-link icon on hover fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(primaryTextRgb(theme, env, recBg), recBg),
        `${theme.name}: .setup-rec-link text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(primaryTextRgb(theme, env, recHoverBg), recHoverBg),
        `${theme.name}: .setup-rec-link:hover text`,
      ).toBeGreaterThanOrEqual(4.5);

      // Danger .setup-rec-link.is-danger rest & hover
      const dangerBg = compositeOver(
        evalCssColor(getPropertyValue(recDangerRule, "background"), env),
        card,
      );
      const dangerHoverBg = compositeOver(
        evalCssColor(getPropertyValue(recDangerHoverRule, "background"), env),
        card,
      );
      expect(
        contrastRatio(
          compositeOver(evalCssColor(getPropertyValue(recDangerRule, "border-color"), env), errRow),
          errRow,
        ),
        `${theme.name}: .setup-rec-link.is-danger border on danger row`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(
            evalCssColor(getPropertyValue(recDangerHoverRule, "border-color"), env),
            errRowHover,
          ),
          errRowHover,
        ),
        `${theme.name}: .setup-rec-link.is-danger:hover border on danger hover row`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(evalCssColor(recDangerIcon, env), dangerHoverBg),
          dangerHoverBg,
        ),
        `${theme.name}: .setup-rec-link.is-danger icon on hover fill`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(primaryTextRgb(theme, env, dangerBg), dangerBg),
        `${theme.name}: .setup-rec-link.is-danger text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(primaryTextRgb(theme, env, dangerHoverBg), dangerHoverBg),
        `${theme.name}: .setup-rec-link.is-danger:hover text`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears AA contrast across all 6 Settings Finder sources for active filter borders, icons, badges, and metadata", () => {
    const filterActiveRule = getRuleBody(
      SETUP_CSS,
      '.kc-chip.is-filter.setup-where-filter-chip.is-active,\n  .kc-chip.is-filter.setup-where-filter-chip[aria-pressed="true"]',
    );
    const filterActiveBorderExpr = getPropertyValue(filterActiveRule, "border-color");
    const filterActiveBgExpr = getPropertyValue(filterActiveRule, "background");
    const filterHoverRule = getRuleBody(
      SETUP_CSS,
      '.kc-chip.is-filter.setup-where-filter-chip:hover:not(.is-active):not([aria-pressed="true"])',
    );
    const filterHoverBorderExpr = getPropertyValue(filterHoverRule, "border-color");
    const sourceBaseBgExpr = getPropertyValue(
      getRuleBody(SETUP_CSS, ".kc-chip.setup-where-source"),
      "background",
    );

    const sources = [
      {
        name: "all",
        vars: extractCustomProps(SETUP_CSS, ".kc-chip.is-filter.setup-where-filter-chip"),
      },
      ...["hub", "live", "options", "reconfigure", "subentry", "dashboard"].map((src) => ({
        name: `src-${src}`,
        vars: extractCustomProps(
          SETUP_CSS,
          `.kc-chip.setup-where-source.src-${src},\n  .kc-chip.is-filter.setup-where-filter-chip.src-${src}`,
        ),
      })),
    ];

    for (const theme of HA_THEMES) {
      const card = theme.cardBg;
      const baseEnv = themeEnv(theme);
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", baseEnv), card);

      for (const src of sources) {
        const env = themeEnv(theme, src.vars);
        const activeBg = compositeOver(evalCssColor(filterActiveBgExpr, env), card);
        const sourceBg =
          src.name === "src-dashboard"
            ? recessed
            : compositeOver(evalCssColor(sourceBaseBgExpr, env), card);

        expect(
          contrastRatio(compositeOver(evalCssColor(filterActiveBorderExpr, env), card), card),
          `${theme.name}: filter chip active border (${src.name})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositeOver(evalCssColor(filterHoverBorderExpr, env), card), card),
          `${theme.name}: filter chip hover border (${src.name})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositeOver(evalCssColor("var(--src-icon)", env), activeBg), activeBg),
          `${theme.name}: filter chip active icon (${src.name})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositeOver(evalCssColor("var(--src-icon)", env), sourceBg), sourceBg),
          `${theme.name}: source badge icon (${src.name})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(primaryTextRgb(theme, env, activeBg), activeBg),
          `${theme.name}: filter chip active label (${src.name})`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      const whereBadgeColor = getPropertyValue(
        getRuleBody(SETUP_CSS, ".kc-chip.setup-where-badge"),
        "color",
      );
      expect(
        contrastRatio(compositeOver(evalCssColor(whereBadgeColor, baseEnv), card), card),
        `${theme.name}: .setup-where-badge text`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("field_guide/tabs/styles_setup.ts cascade specificity, RTL, responsive reflow, touch targets, and Forced Colors", () => {
  const clean = stripCssComments(SETUP_CSS);

  it("out-ranks shared .kc-chip.is-filter.is-active (0,3,0) in tokens.ts and scopes .kc-chip modifiers cleanly", () => {
    // Active filter chip rule uses 4 class/attr components so per-source accents beat tokens.ts (0,3,0).
    const activeChipRule = getRuleBody(
      clean,
      '.kc-chip.is-filter.setup-where-filter-chip.is-active,\n  .kc-chip.is-filter.setup-where-filter-chip[aria-pressed="true"]',
    );
    expect(getPropertyValue(activeChipRule, "border-color")).toBe("var(--src-icon)");
    expect(getPropertyValue(activeChipRule, "background")).toContain("var(--src-accent)");

    // Card chip modifiers attach to .kc-chip for predictable cascade over tokens.ts base chip rules.
    expect(getPropertyValue(getRuleBody(clean, ".kc-chip.setup-prio-badge"), "border-radius")).toBe(
      "var(--kc-radius-s)",
    );
    expect(getPropertyValue(getRuleBody(clean, ".kc-chip.setup-tier-badge"), "font-weight")).toBe(
      "500",
    );
    expect(getPropertyValue(getRuleBody(clean, ".kc-chip.setup-where-badge"), "min-width")).toBe(
      "22px",
    );

    // Optical Roboto pill padding (+1px top / -1px bottom) preserved on .setup-rec-link & filter chips.
    const recLink = getRuleBody(clean, ".kc-chip.setup-rec-link");
    expect(getPropertyValue(recLink, "padding-block")).toBe("4px 2px");
    expect(getPropertyValue(recLink, "padding-inline")).toBe("9px");
    const filterChip = getRuleBody(clean, ".kc-chip.is-filter.setup-where-filter-chip");
    expect(getPropertyValue(filterChip, "padding-inline")).toBe("10px");
    expect(filterChip).not.toMatch(/(?:^|;)\s*padding\s*:/);
  });

  it("uses 100% logical horizontal properties, resets inherited table text-align, and mirrors directional path icons in RTL", () => {
    expect(clean).not.toMatch(
      /(?:^|[;{\s])(?:margin-left|margin-right|padding-left|padding-right|border-left|border-right)\s*:/,
    );
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    // Override inherited `th, td { text-align: left; }` from field_guide/styles.ts.
    const tableCellRule = getRuleBody(clean, ".setup-table th,\n  .setup-table td");
    expect(getPropertyValue(tableCellRule, "text-align")).toBe("start");

    const calloutRule = getRuleBody(clean, ".setup-callout");
    expect(getPropertyValue(calloutRule, "border-inline-start")).toBe(
      "3px solid var(--callout-icon)",
    );

    const whereMetaRule = getRuleBody(clean, ".setup-where-meta");
    expect(getPropertyValue(whereMetaRule, "padding-inline-start")).toBe("19px");

    const rtlPathIcon = getRuleBody(
      clean,
      ".setup-where-path ha-icon:dir(rtl),\n  :host(:dir(rtl)) .setup-where-path ha-icon",
    );
    expect(getPropertyValue(rtlPathIcon, "scale")).toBe("-1 1");
  });

  it("fixes mobile @container (max-width: 640px) & (max-width: 420px) reflow without empty-row gaps or 220px flex-basis stretch", () => {
    const cq640 = extractAtRuleBlocks(clean, /@container\s*\(\s*max-width:\s*640px\s*\)\s*\{/g);
    expect(cq640.blocks.length).toBe(1);
    const b640 = cq640.blocks[0];

    // Adjacent bottleneck cards keep their bottom borders; only non-bottleneck predecessors hide theirs.
    expect(b640).toContain(
      ".setup-table tbody tr:not(.setup-row-bottleneck):has(+ tr.setup-row-bottleneck)",
    );
    expect(
      getPropertyValue(getRuleBody(b640, ".setup-table tbody tr"), "grid-template-columns"),
    ).toBe("minmax(0, auto) minmax(0, 1fr) minmax(0, auto)");
    expect(
      getPropertyValue(
        getRuleBody(b640, ".setup-table tbody tr.setup-row-bottleneck"),
        "border-inline-start",
      ),
    ).toBe("3px solid var(--setup-warn-accent)");
    expect(
      getPropertyValue(
        getRuleBody(b640, ".setup-table tbody tr.setup-row-bottleneck.is-danger"),
        "border-inline-start-color",
      ),
    ).toBe("var(--setup-err-accent)");
    expect(getPropertyValue(getRuleBody(b640, ".setup-detail-wrap"), "text-align")).toBe("end");
    expect(getPropertyValue(getRuleBody(b640, ".setup-where-meta"), "padding-inline-start")).toBe(
      "0",
    );
    expect(getPropertyValue(getRuleBody(b640, ".setup-where-examples"), "flex")).toBe("0 0 auto");
    expect(getPropertyValue(getRuleBody(b640, ".setup-where-effect"), "white-space")).toBe(
      "normal",
    );
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(b640, ".kc-chip.setup-rec-link"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(30);

    // 360px & 200% zoom reflow stacks detail row via auto-placement so empty cells add zero extra gap.
    const cq420 = extractAtRuleBlocks(clean, /@container\s*\(\s*max-width:\s*420px\s*\)\s*\{/g);
    expect(cq420.blocks.length).toBe(1);
    const b420 = cq420.blocks[0];
    expect(
      getPropertyValue(getRuleBody(b420, ".setup-table tbody tr"), "grid-template-columns"),
    ).toBe("minmax(0, 1fr) minmax(0, auto)");
    expect(
      getPropertyValue(getRuleBody(b420, ".setup-table td.setup-detail-cell"), "grid-column"),
    ).toBe("1 / -1");
    expect(getPropertyValue(getRuleBody(b420, ".setup-detail-wrap"), "text-align")).toBe("start");
    expect(b420).toContain("white-space: normal");

    // Intro row maintains spacing above the search bar.
    expect(getPropertyValue(getRuleBody(clean, ".setup-where-intro-row"), "margin-bottom")).toBe(
      "9px",
    );
  });

  it("enforces >= 24px touch targets with @media (pointer: coarse) boost and complete Forced Colors Mode rules", () => {
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(clean, ".kc-chip.setup-rec-link"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(26);
    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(clean, ".setup-ext-link"), "min-height")),
    ).toBeGreaterThanOrEqual(24);

    const coarse = extractAtRuleBlocks(clean, /@media\s*\(\s*pointer:\s*coarse\s*\)\s*\{/g);
    expect(coarse.blocks.length).toBe(1);
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(coarse.blocks[0], ".kc-chip.setup-rec-link"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(36);
    expect(
      Number.parseFloat(
        getPropertyValue(
          getRuleBody(coarse.blocks[0], ".kc-chip.is-filter.setup-where-filter-chip"),
          "min-height",
        ),
      ),
    ).toBeGreaterThanOrEqual(36);

    const fc = extractAtRuleBlocks(clean, /@media\s*\(\s*forced-colors:\s*active\s*\)\s*\{/g);
    expect(fc.blocks.length).toBe(1);
    const fcb = fc.blocks[0];
    expect(fcb).toContain(".setup-callout");
    expect(fcb).toContain(".setup-table tbody tr.setup-row-bottleneck.is-danger");
    expect(fcb).toContain(".setup-tier-dot");
    expect(fcb).toContain("border: 1.5px solid CanvasText");
    expect(fcb).toContain(".setup-progress-track");
    expect(fcb).toContain(".setup-progress-fill");
    expect(fcb).toContain("forced-color-adjust: none");
    expect(fcb).toContain(".setup-rec-item.is-highlighted");
    expect(fcb).toContain(".kc-chip.is-filter.setup-where-filter-chip.is-active");
    expect(fcb).toContain("outline: 2px solid Highlight");
  });
});
