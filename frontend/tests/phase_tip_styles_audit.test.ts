/**
 * Design-system, accessibility, RTL, contrast, and motion regression tests for
 * `frontend/src/cards/phase_tip/styles.ts`.
 */

import { describe, expect, it } from "vitest";

import { PHASE_TIP_STYLES } from "../src/cards/phase_tip/styles.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface ThemePalette {
  name: string;
  vars: Record<string, string>;
  cardBg: Rgb;
}

const THEMES: readonly ThemePalette[] = [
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
    name: "HA Dark (--card-background-color only)",
    cardBg: [28, 28, 28],
    vars: {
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
    vars: {
      "--primary-text-color": "#212121",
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
  const hostBody = getRuleBody(KC_TOKENS.cssText, ":host");
  const out: Record<string, string> = {};
  for (const m of hostBody.matchAll(/(--kc-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

function extractReducedMotionBlocks(cssText: string): {
  reducedBlocks: string[];
  remainder: string;
} {
  const reducedBlocks: string[] = [];
  let remainder = "";
  const mediaRe = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g;
  let cursor = 0;
  for (const match of cssText.matchAll(mediaRe)) {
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
    expect(closeBrace, "Unclosed @media (prefers-reduced-motion: reduce) block").toBeGreaterThan(
      openBrace,
    );
    remainder += cssText.slice(cursor, start);
    reducedBlocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { reducedBlocks, remainder };
}

describe("phase_tip/styles.ts syntax, custom properties, and motion guards", () => {
  const cleanCss = stripCssComments(PHASE_TIP_STYLES.cssText);

  it("keeps balanced braces/parens, valid color-mix() syntax, and zero :host-context()", () => {
    let braces = 0;
    let parens = 0;
    for (const ch of cleanCss) {
      if (ch === "{") braces += 1;
      else if (ch === "}") braces -= 1;
      else if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      expect(braces).toBeGreaterThanOrEqual(0);
      expect(parens).toBeGreaterThanOrEqual(0);
    }
    expect(braces).toBe(0);
    expect(parens).toBe(0);
    expect(cleanCss).not.toContain(":host-context(");
    expect(cleanCss).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:\s*[^;]*var\(--kc-focus-ring/);

    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }
  });

  it("provides explicit fallbacks on every var() inside color-mix() and avoids raw low-contrast HA tokens", () => {
    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)\)/g)) {
      const expr = m[1];
      for (const v of expr.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`color-mix() reference var(${v[1]}) lacks a fallback value`);
      }
    }

    // Strip color-mix(...) expressions to verify no opaque foreground/border uses raw low-contrast HA vars.
    const outsideColorMix = cleanCss.replace(/color-mix\([^;{}]+\)/g, "");
    expect(outsideColorMix).not.toContain("--primary-color");
    expect(outsideColorMix).not.toContain("--warning-color");
    expect(outsideColorMix).not.toContain("--disabled-text-color");
    expect(outsideColorMix).not.toContain("--secondary-text-color");
  });

  it("guards every transition/animation with a selector-matched prefers-reduced-motion rule and avoids duplicate drill transitions", () => {
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(cleanCss);
    expect(reducedBlocks.length).toBeGreaterThan(0);

    const reducedSelectors = new Set<string>();
    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
          for (const s of rm[1].split(",")) {
            reducedSelectors.add(s.trim().replace(/\s+/g, " "));
          }
        }
      }
    }

    const transitioned: string[] = [];
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        transitioned.push(sel);
        expect(
          reducedSelectors.has(sel),
          `Transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }

    expect(transitioned).toEqual([".pt-phase-btn", ".pt-chapter-link", ".pt-chapter-tail ha-icon"]);
    // Resting .pt-phase-drill transition is inherited from .kc-drill-icon without duplication.
    expect(cleanCss).not.toMatch(/(?:^|[}\n])\s*\.pt-phase-drill\s*\{/);
  });

  it("keeps all font-size declarations at or above the 12px readability floor", () => {
    for (const m of cleanCss.matchAll(/font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      expect(
        val === "inherit" || /^var\(--kc-font-(?:xs|s|m|subhead|l)\b/.test(val),
        `Unexpected font-size "${val}"`,
      ).toBe(true);
    }
  });
});

describe("phase_tip/styles.ts WCAG 2.1 AA contrast across Light, Dark, and fallback themes", () => {
  const hostTokens = extractHostTokens();
  const cssText = PHASE_TIP_STYLES.cssText;

  it("clears >= 3.0:1 for all phase icons, badge icons, target icons, substrate icons, and 3px callout bars", () => {
    const phaseIconSelectors = [
      ".pt-phase-icon.is-veg",
      ".pt-phase-icon.is-flower",
      ".pt-phase-icon.is-post",
    ] as const;
    const targetIconSelectors = [
      ".pt-target-tile.is-temp .pt-target-head ha-icon",
      ".pt-target-tile.is-rh .pt-target-head ha-icon",
      ".pt-target-tile.is-vpd .pt-target-head ha-icon",
      ".pt-target-tile.is-dli .pt-target-head ha-icon",
    ] as const;

    const devBody = getRuleBody(cssText, ".pt-deviations");
    const devBarColor = getPropertyValue(devBody, "border-inline-start").replace(
      /^3px\s+solid\s+/,
      "",
    );
    const devBgExpr = getPropertyValue(devBody, "background");
    const devIconColor = getPropertyValue(getRuleBody(cssText, ".pt-dev-header ha-icon"), "color");

    const advBody = getRuleBody(cssText, ".pt-advance");
    const advBarColor = getPropertyValue(advBody, "border-inline-start").replace(
      /^3px\s+solid\s+/,
      "",
    );
    const advBgExpr = getPropertyValue(advBody, "background");
    const advIconColor = getPropertyValue(getRuleBody(cssText, ".pt-advance ha-icon"), "color");

    const recipeBgExpr = getPropertyValue(getRuleBody(cssText, ".pt-recipe-badge"), "background");
    const recipeIconColor = getPropertyValue(
      getRuleBody(cssText, ".pt-recipe-badge ha-icon"),
      "color",
    );
    const subIconColor = getPropertyValue(getRuleBody(cssText, ".pt-sub-head ha-icon"), "color");
    const guideIconColor = getPropertyValue(
      getRuleBody(cssText, ".pt-guide-btn ha-icon:first-child"),
      "color",
    );

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const recessed = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], env),
        theme.cardBg,
      );
      const hoverBg = compositeOver(evalCssColor(hostTokens["--kc-hover-bg"], env), theme.cardBg);

      for (const sel of phaseIconSelectors) {
        const expr = getPropertyValue(getRuleBody(cssText, sel), "color");
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), theme.cardBg), theme.cardBg),
          `${theme.name}: ${sel} on card`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), hoverBg), hoverBg),
          `${theme.name}: ${sel} on hover`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const recipeBg = compositeOver(evalCssColor(recipeBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(recipeIconColor, env), recipeBg), recipeBg),
        `${theme.name}: .pt-recipe-badge icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const devBg = compositeOver(evalCssColor(devBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(devBarColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-deviations 3px bar`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(devIconColor, env), devBg), devBg),
        `${theme.name}: .pt-dev-header icon`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const sel of targetIconSelectors) {
        const expr = getPropertyValue(getRuleBody(cssText, sel), "color");
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), recessed), recessed),
          `${theme.name}: ${sel} on recessed tile`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const advBg = compositeOver(evalCssColor(advBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(advBarColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-advance 3px bar`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(advIconColor, env), advBg), advBg),
        `${theme.name}: .pt-advance icon`,
      ).toBeGreaterThanOrEqual(3.0);

      expect(
        contrastRatio(compositeOver(evalCssColor(subIconColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-sub-head icon`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(guideIconColor, env), recessed), recessed),
        `${theme.name}: .pt-guide-btn icon on recessed button`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 4.5:1 for muted metadata, deviation values (incl. --card-background-color Dark fallback), and chapter link rest/hover states", () => {
    const devBgExpr = getPropertyValue(getRuleBody(cssText, ".pt-deviations"), "background");
    const devValBgExpr = getPropertyValue(getRuleBody(cssText, ".pt-dev-val"), "background");
    const devMetaColor = getPropertyValue(getRuleBody(cssText, ".pt-dev-meta"), "color");
    const targetHeadColor = getPropertyValue(getRuleBody(cssText, ".pt-target-head"), "color");
    const subTipColor = getPropertyValue(getRuleBody(cssText, ".pt-sub-tip"), "color");
    const linkRestColor = getPropertyValue(getRuleBody(cssText, ".pt-chapter-link"), "color");
    const linkHoverColor = getPropertyValue(
      getRuleBody(cssText, ".pt-chapter-link:hover"),
      "color",
    );
    const tailOpacity = Number.parseFloat(
      getPropertyValue(getRuleBody(cssText, ".pt-chapter-tail ha-icon"), "opacity"),
    );

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const primaryText = compositeOver(
        evalCssColor("var(--primary-text-color)", env),
        theme.cardBg,
      );
      const recessed = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], env),
        theme.cardBg,
      );
      const devBg = compositeOver(evalCssColor(devBgExpr, env), theme.cardBg);
      const devValBg = compositeOver(evalCssColor(devValBgExpr, env), devBg);

      expect(
        contrastRatio(primaryText, devValBg),
        `${theme.name}: .pt-dev-val text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(devMetaColor, env), devBg), devBg),
        `${theme.name}: .pt-dev-meta text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(targetHeadColor, env), recessed), recessed),
        `${theme.name}: .pt-target-head text on recessed`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(subTipColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .pt-sub-tip text`,
      ).toBeGreaterThanOrEqual(4.5);

      const restRgb = compositeOver(evalCssColor(linkRestColor, env), theme.cardBg);
      const hoverRgb = compositeOver(evalCssColor(linkHoverColor, env), theme.cardBg);
      const restRatio = contrastRatio(restRgb, theme.cardBg);
      const hoverRatio = contrastRatio(hoverRgb, theme.cardBg);
      expect(restRatio, `${theme.name}: .pt-chapter-link rest`).toBeGreaterThanOrEqual(4.5);
      expect(hoverRatio, `${theme.name}: .pt-chapter-link:hover`).toBeGreaterThanOrEqual(4.5);
      expect(hoverRatio, `${theme.name}: hover contrast should strengthen`).toBeGreaterThan(
        restRatio,
      );

      const tailRestRgb = compositeOver(
        [restRgb[0], restRgb[1], restRgb[2], tailOpacity],
        theme.cardBg,
      );
      expect(
        contrastRatio(tailRestRgb, theme.cardBg),
        `${theme.name}: .pt-chapter-tail icon at rest`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });
});

describe("phase_tip/styles.ts RTL, native controls, optical pills, touch targets, and 360px overflow guards", () => {
  const cleanCss = stripCssComments(PHASE_TIP_STYLES.cssText);

  it("uses RTL logical directional properties and mirrors all directional arrows/chevrons via :host(:dir(rtl))", () => {
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(cleanCss).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\b/);

    const phaseBtn = getRuleBody(cleanCss, ".pt-phase-btn");
    expect(phaseBtn).toContain("padding-inline: 6px 8px");
    expect(phaseBtn).toContain("margin-inline-start: -6px");
    expect(phaseBtn).toContain("text-align: start");

    expect(getRuleBody(cleanCss, ".pt-deviations")).toContain("border-inline-start: 3px solid");
    expect(getRuleBody(cleanCss, ".pt-advance")).toContain("border-inline-start: 3px solid");
    expect(getRuleBody(cleanCss, ".pt-sub-tip")).toContain("padding-inline-start: 22px");
    expect(getRuleBody(cleanCss, ".pt-chapter-tail ha-icon")).toContain("margin-inline-start: 4px");

    const rtlBody = getRuleBody(
      cleanCss,
      ':host(:dir(rtl)) .pt-guide-chev,\n  :host(:dir(rtl)) .pt-chapter-tail ha-icon[icon="mdi:chevron-right"],\n  :host(:dir(rtl)) .pt-advance ha-icon',
    );
    expect(rtlBody).toContain("scale: -1 1");
  });

  it("sets font: inherit, box-sizing, margin reset, and >= 24px touch floors on native button/link controls", () => {
    const phaseBtn = getRuleBody(cleanCss, ".pt-phase-btn");
    expect(phaseBtn).toContain("appearance: none");
    expect(phaseBtn).toContain("box-sizing: border-box");
    expect(phaseBtn).toContain("margin: 0");
    expect(phaseBtn).toContain("font: inherit");
    expect(phaseBtn).toContain("min-height: 32px");

    const chapterLink = getRuleBody(cleanCss, ".pt-chapter-link");
    expect(chapterLink).toContain("appearance: none");
    expect(chapterLink).toContain("box-sizing: border-box");
    expect(chapterLink).toContain("margin: 0");
    expect(chapterLink).toContain("font: inherit");
    expect(chapterLink).toContain("min-height: 24px");
    expect(chapterLink).toContain("border-radius: var(--kc-radius-s, 6px)");
  });

  it("preserves shared optical pill padding on .pt-recipe-badge, .pt-sub-vwc, and .pt-guide-btn", () => {
    expect(getRuleBody(cleanCss, ".pt-recipe-badge")).not.toMatch(/\bpadding\s*:/);
    expect(getRuleBody(cleanCss, ".pt-sub-vwc")).not.toMatch(/\bpadding\s*:/);
    expect(cleanCss).not.toMatch(/\.pt-guide-btn\s*\{[^}]*\bpadding\s*:/);
  });

  it("enforces min-width: 0, max-width: 100%, and overflow-wrap: anywhere for 360px zero-overflow", () => {
    for (const sel of [
      ".pt-phase-title",
      ".pt-recipe-badge span",
      ".pt-dev-header span",
      ".pt-dev-label",
      ".pt-dev-meta",
      ".pt-target-head span",
      ".pt-tip-body",
      ".pt-advance-body",
      ".pt-sub-name",
      ".pt-sub-tip",
      ".pt-guide-btn span",
      ".pt-chapter-link",
    ]) {
      const body = getRuleBody(cleanCss, sel);
      expect(body, `${sel} should shrink inside flex/grid`).toContain("min-width: 0");
      expect(body, `${sel} should wrap long tokens cleanly`).toContain("overflow-wrap: anywhere");
    }

    expect(getRuleBody(cleanCss, ".pt-phase-identity")).toContain("max-width: 100%");
    expect(getRuleBody(cleanCss, ".pt-phase-btn")).toContain("max-width: 100%");
    expect(getRuleBody(cleanCss, ".pt-dev-val")).toContain("overflow-wrap: anywhere");
    expect(cleanCss).toContain("@container (max-width: 560px)");
    expect(cleanCss).toContain("@container (max-width: 440px)");
  });
});
