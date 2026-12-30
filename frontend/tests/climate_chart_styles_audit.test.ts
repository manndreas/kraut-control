/**
 * Regression & design-system invariant tests for `frontend/src/cards/climate_chart/styles.ts`.
 *
 * Verifies CSS structural integrity, `color-mix()` fallback safety, WCAG 2.1 AA
 * contrast across HA Light, HA Core Light, HA Dark, and unthemed defaults, RTL
 * logical properties, native control `font: inherit`, optical pill padding,
 * `>= 24px` target floors, `>= 12px` readability floor, floating tooltip clamping,
 * 360px zero-overflow guards, and selector-matched `prefers-reduced-motion` rules.
 */

import { describe, expect, it } from "vitest";

import { METRIC_COLORS } from "../src/cards/climate_chart/series.ts";
import { CLIMATE_CHART_STYLES } from "../src/cards/climate_chart/styles.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";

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

function extractCustomProps(cssText: string, selector: string): Record<string, string> {
  const body = getRuleBody(cssText, selector);
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

function extractAtBlock(cssText: string, headerPattern: RegExp): string {
  const clean = stripCssComments(cssText);
  const match = headerPattern.exec(clean);
  expect(match, `Missing CSS block matching ${headerPattern}`).not.toBeNull();
  const openBrace = (match!.index ?? 0) + match![0].length - 1;
  let depth = 0;
  for (let i = openBrace; i < clean.length; i += 1) {
    if (clean[i] === "{") depth += 1;
    else if (clean[i] === "}") {
      depth -= 1;
      if (depth === 0) return clean.slice(openBrace + 1, i);
    }
  }
  throw new Error(`Unclosed CSS block for ${headerPattern}`);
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
    expect(closeBrace).toBeGreaterThan(openBrace);
    remainder += cssText.slice(cursor, start);
    reducedBlocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { reducedBlocks, remainder };
}

function extractBorderColorExpr(borderShorthand: string): string {
  const match = /^\S+\s+\S+\s+(.+)$/.exec(borderShorthand.trim());
  expect(match, `Cannot parse border shorthand "${borderShorthand}"`).not.toBeNull();
  return match![1].trim();
}

function extractInsetRingColorExpr(boxShadowVal: string): string {
  const match = /^inset\s+0\s+0\s+0\s+[\d.]+px\s+(.+)$/.exec(boxShadowVal.trim());
  expect(match, `Cannot parse inset box-shadow "${boxShadowVal}"`).not.toBeNull();
  return match![1].trim();
}

const cssText = CLIMATE_CHART_STYLES.cssText;
const cleanCss = stripCssComments(cssText);
const hostTokens = extractCustomProps(KC_TOKENS.cssText, ":host");
const cardTokens = extractCustomProps(cssText, "ha-card");

describe("climate_chart/styles.ts structural, color-mix, focus-ring, and motion hygiene", () => {
  it("keeps balanced braces/parentheses, valid color-mix() syntax, and zero :host-context()", () => {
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

    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }
  });

  it("provides explicit fallbacks on every var() reference inside color-mix()", () => {
    const colorMixCalls = cleanCss.match(/color-mix\([^;{}]+/g) ?? [];
    expect(colorMixCalls.length).toBeGreaterThanOrEqual(14);
    for (const call of colorMixCalls) {
      for (const m of call.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`${m[1]} inside ${call} lacks a fallback value`);
      }
    }
  });

  it("uses valid outline: var(--kc-focus-ring) shorthand and never nests it in border/box-shadow", () => {
    const plotFocus = getRuleBody(cssText, ".cc-plot-wrap:focus-visible");
    expect(getPropertyValue(plotFocus, "outline")).toBe("var(--kc-focus-ring)");
    expect(getPropertyValue(plotFocus, "outline-offset")).toBe("2px");
    expect(cleanCss).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring/);
  });

  it("guards every CSS transition and animation with selector-matched prefers-reduced-motion", () => {
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(cleanCss);
    expect(reducedBlocks.length).toBeGreaterThanOrEqual(1);

    const reducedSelectors = new Set<string>();
    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
          for (const sel of rm[1].split(",")) {
            reducedSelectors.add(sel.trim().replace(/\s+/g, " "));
          }
        }
      }
    }

    const animatedSelectors: string[] = [];
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        animatedSelectors.push(sel);
        expect(
          reducedSelectors.has(sel),
          `Animated/transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }
    expect(animatedSelectors).toEqual(["button.cc-phase-btn", ".cc-tab", ".cc-chart-shell"]);
  });
});

describe("climate_chart/styles.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  it("clears >= 3.0:1 on phase & diagnostic drill-down icons at rest and on hover/focus", () => {
    const phaseDrillRest = getRuleBody(cssText, "button.cc-phase-btn .kc-drill-icon");
    const phaseDrillHover = getRuleBody(
      cssText,
      "button.cc-phase-btn:hover:where(:not(:disabled)) .kc-drill-icon,\n  button.cc-phase-btn:focus-visible .kc-drill-icon",
    );
    const phaseHover = getRuleBody(cssText, "button.cc-phase-btn:hover:where(:not(:disabled))");
    const diagDrillRest = getRuleBody(cssText, ".cc-diag-chip .kc-drill-icon");

    const phaseRestColorExpr = getPropertyValue(phaseDrillRest, "color");
    const diagRestColorExpr = getPropertyValue(diagDrillRest, "color");
    const phaseHoverIconExpr = getPropertyValue(phaseDrillHover, "color");
    const phaseHoverBgExpr = getPropertyValue(phaseHover, "background");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens, ...cardTokens };
      const tonalBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-tonal"], env),
        theme.cardBg,
      );
      const hoverBg = compositeOver(evalCssColor(phaseHoverBgExpr, env), theme.cardBg);

      const phaseRestRgb = compositeOver(evalCssColor(phaseRestColorExpr, env), tonalBg);
      const diagRestRgb = compositeOver(evalCssColor(diagRestColorExpr, env), tonalBg);
      const phaseHoverIconRgb = compositeOver(evalCssColor(phaseHoverIconExpr, env), hoverBg);

      expect(
        contrastRatio(phaseRestRgb, tonalBg),
        `${theme.name}: phase drill icon at rest`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(diagRestRgb, tonalBg),
        `${theme.name}: diagnostic drill icon at rest`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(phaseHoverIconRgb, hoverBg),
        `${theme.name}: phase drill icon on hover/focus`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 3.0:1 on active tonal tab rings, icons, borderless plot lines, target/dark bands, sensors toggle, and unavailable status across all 3 metrics", () => {
    const plotSvgBody = getRuleBody(cssText, ".cc-plot-svg");
    expect(getPropertyValue(plotSvgBody, "background")).toBe("transparent");
    expect(getPropertyValue(plotSvgBody, "border")).toBe("none");

    const tabBaseBody = getRuleBody(cssText, ".cc-tab");
    expect(getPropertyValue(tabBaseBody, "border")).toBe("none");
    expect(getPropertyValue(tabBaseBody, "background")).toBe("var(--kc-surface-tonal)");

    const activeTabBody = getRuleBody(cssText, ".cc-tab.is-active");
    const activeTabRingExpr = extractInsetRingColorExpr(
      getPropertyValue(activeTabBody, "box-shadow"),
    );
    const activeTabBgExpr = getPropertyValue(activeTabBody, "background");
    const activeTabIconExpr = getPropertyValue(
      getRuleBody(cssText, ".cc-tab.is-active .cc-tab-icon"),
      "color",
    );
    const inactiveTabIconExpr = getPropertyValue(getRuleBody(cssText, ".cc-tab-icon"), "color");
    const unavailBody = getRuleBody(cssText, ".cc-status-ind.is-unavailable");
    const unavailColorExpr = getPropertyValue(unavailBody, "color");
    expect(unavailBody).not.toMatch(/\bopacity\s*:/);
    const lineStrokeExpr = getPropertyValue(getRuleBody(cssText, ".cc-line"), "stroke");
    const sensorsActiveRingExpr = extractInsetRingColorExpr(
      getPropertyValue(getRuleBody(cssText, ".cc-sensors-toggle.is-active"), "box-shadow"),
    );

    for (const theme of HA_THEMES) {
      const baseEnv = { ...theme.vars, ...hostTokens, ...cardTokens };
      const tonalBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-tonal"], baseEnv),
        theme.cardBg,
      );
      const targetBandBg = compositeOver(
        evalCssColor("var(--cc-target-band-fill)", baseEnv),
        theme.cardBg,
      );
      const darkBandBg = compositeOver(
        evalCssColor("var(--cc-dark-band-fill)", baseEnv),
        theme.cardBg,
      );
      const bandStrokeRgb = compositeOver(
        evalCssColor("var(--cc-target-band-stroke)", baseEnv),
        theme.cardBg,
      );

      expect(
        contrastRatio(bandStrokeRgb, theme.cardBg),
        `${theme.name}: target band boundary stroke on card`,
      ).toBeGreaterThanOrEqual(3.0);

      const inactiveIconRgb = compositeOver(evalCssColor(inactiveTabIconExpr, baseEnv), tonalBg);
      expect(
        contrastRatio(inactiveIconRgb, tonalBg),
        `${theme.name}: inactive tab icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const unavailTonalRgb = compositeOver(evalCssColor(unavailColorExpr, baseEnv), tonalBg);
      expect(
        contrastRatio(unavailTonalRgb, tonalBg),
        `${theme.name}: unavailable status icon on tonal tab`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [metric, accentHex] of Object.entries(METRIC_COLORS)) {
        const env = { ...baseEnv, "--cc-accent": accentHex };
        const activeBg = compositeOver(evalCssColor(activeTabBgExpr, env), theme.cardBg);
        const activeRing = compositeOver(evalCssColor(activeTabRingExpr, env), theme.cardBg);
        const activeIcon = compositeOver(evalCssColor(activeTabIconExpr, env), activeBg);
        const lineOnCard = compositeOver(evalCssColor(lineStrokeExpr, env), theme.cardBg);
        const lineOnBand = compositeOver(evalCssColor(lineStrokeExpr, env), targetBandBg);
        const lineOnDark = compositeOver(evalCssColor(lineStrokeExpr, env), darkBandBg);
        const sensorsRing = compositeOver(evalCssColor(sensorsActiveRingExpr, env), theme.cardBg);
        const unavailActiveRgb = compositeOver(evalCssColor(unavailColorExpr, env), activeBg);

        expect(
          contrastRatio(activeRing, theme.cardBg),
          `${theme.name} [${metric}]: active tab indicator ring`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(activeIcon, activeBg),
          `${theme.name} [${metric}]: active tab icon`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(lineOnCard, theme.cardBg),
          `${theme.name} [${metric}]: chart curve stroke on card`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(lineOnBand, targetBandBg),
          `${theme.name} [${metric}]: chart curve stroke on target band`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(lineOnDark, darkBandBg),
          `${theme.name} [${metric}]: chart curve stroke on dark phase band`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(sensorsRing, theme.cardBg),
          `${theme.name} [${metric}]: active sensors toggle ring`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(unavailActiveRgb, activeBg),
          `${theme.name} [${metric}]: unavailable status icon on active tab`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("clears >= 3.0:1 on bullet-gauge needles, ceiling tick, and all legend swatch borders", () => {
    const baseNeedleExpr = getPropertyValue(
      getRuleBody(cssText, ".cc-bullet-needle"),
      "background",
    );
    const ceilTickBody = getRuleBody(cssText, ".cc-bullet-ceil-tick");
    const ceilTickExpr = getPropertyValue(ceilTickBody, "background");
    expect(ceilTickBody).not.toMatch(/\bopacity\s*:/);

    const swatchBandBorder = extractBorderColorExpr(
      getPropertyValue(getRuleBody(cssText, ".cc-swatch.is-band"), "border"),
    );
    const swatchDarkBorder = extractBorderColorExpr(
      getPropertyValue(getRuleBody(cssText, ".cc-swatch.is-dark"), "border"),
    );
    const swatchMinMaxBorder = extractBorderColorExpr(
      getPropertyValue(getRuleBody(cssText, ".cc-swatch.is-minmax"), "border"),
    );
    const swatchSpreadBorder = extractBorderColorExpr(
      getPropertyValue(getRuleBody(cssText, ".cc-swatch.is-spread"), "border"),
    );

    for (const theme of HA_THEMES) {
      const baseEnv = { ...theme.vars, ...hostTokens, ...cardTokens };
      const subtleBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-subtle"], baseEnv),
        theme.cardBg,
      );

      const ceilRgb = compositeOver(evalCssColor(ceilTickExpr, baseEnv), subtleBg);
      expect(
        contrastRatio(ceilRgb, subtleBg),
        `${theme.name}: bullet ceiling tick on track`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [label, expr] of [
        ["in_range", "var(--cc-in-range-ink)"],
        ["below", "var(--cc-below-ink)"],
        ["above", "var(--kc-warn-accent)"],
      ] as const) {
        const needleRgb = compositeOver(evalCssColor(expr, baseEnv), subtleBg);
        expect(
          contrastRatio(needleRgb, subtleBg),
          `${theme.name}: bullet needle (${label}) on track`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const bandBorderRgb = compositeOver(evalCssColor(swatchBandBorder, baseEnv), theme.cardBg);
      const darkBorderRgb = compositeOver(evalCssColor(swatchDarkBorder, baseEnv), theme.cardBg);
      expect(
        contrastRatio(bandBorderRgb, theme.cardBg),
        `${theme.name}: target-band legend swatch border`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(darkBorderRgb, theme.cardBg),
        `${theme.name}: dark-period legend swatch border`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [metric, accentHex] of Object.entries(METRIC_COLORS)) {
        const env = { ...baseEnv, "--cc-accent": accentHex };
        const baseNeedleRgb = compositeOver(evalCssColor(baseNeedleExpr, env), subtleBg);
        const minMaxBorderRgb = compositeOver(evalCssColor(swatchMinMaxBorder, env), theme.cardBg);
        const spreadBorderRgb = compositeOver(evalCssColor(swatchSpreadBorder, env), theme.cardBg);

        expect(
          contrastRatio(baseNeedleRgb, subtleBg),
          `${theme.name} [${metric}]: base bullet needle on track`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(minMaxBorderRgb, theme.cardBg),
          `${theme.name} [${metric}]: min/max swatch border`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(spreadBorderRgb, theme.cardBg),
          `${theme.name} [${metric}]: spread swatch border`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("keeps .cc-tooltip background aligned with --kc-surface-card so unthemed fallback is never dark-on-dark", () => {
    const tooltipBody = getRuleBody(cssText, ".cc-tooltip");
    expect(getPropertyValue(tooltipBody, "background")).toBe("var(--kc-surface-card)");

    // Unthemed render: no HA theme vars present -> --kc-surface-card falls back to #fff with #212121 text
    const unthemedEnv = { ...hostTokens, ...cardTokens };
    const cardBg = compositeOver(
      evalCssColor("var(--kc-surface-card)", unthemedEnv),
      [255, 255, 255],
    );
    expect(cardBg).toEqual([255, 255, 255]);
    for (const [name, expr] of Object.entries(cardTokens)) {
      if (name.endsWith("-fill") || name === "--cc-grid-stroke") continue;
      const inkRgb = compositeOver(evalCssColor(expr, unthemedEnv), cardBg);
      expect(
        contrastRatio(inkRgb, cardBg),
        `Unthemed fallback contrast for ${name}`,
      ).toBeGreaterThanOrEqual(3.0);
    }

    // Forced Colors fallback covers borderless M3 tonal tabs, plot, dots, and legend chips
    const forcedBlock = extractAtBlock(
      cssText,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/,
    );
    expect(forcedBlock).toContain(".cc-tab");
    expect(forcedBlock).toContain(".cc-plot-svg");
    expect(forcedBlock).toContain(".cc-leg-item");
    expect(forcedBlock).toContain(".cc-dot-marker");
    expect(forcedBlock).not.toMatch(/\b(?:transition|animation)\s*:/);
  });
});

describe("climate_chart/styles.ts RTL, native controls, pill padding, targets, and 360px clamping", () => {
  it("uses logical directional properties with zero physical margin/padding/text-align leftovers", () => {
    expect(cleanCss).not.toMatch(/\b(?:margin|padding)-(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    expect(
      getPropertyValue(
        getRuleBody(cssText, "button.cc-phase-btn .kc-drill-icon"),
        "margin-inline-start",
      ),
    ).toBe("1px");
    expect(getPropertyValue(getRuleBody(cssText, ".cc-tab"), "text-align")).toBe("start");
    expect(getPropertyValue(getRuleBody(cssText, ".cc-controls"), "margin-inline-start")).toBe(
      "auto",
    );
    expect(getPropertyValue(getRuleBody(cssText, ".cc-y-tick"), "inset-inline-end")).toBe("0");
    expect(getRuleBody(cssText, ".cc-y-tick")).not.toMatch(/\bright\s*:/);
    expect(getPropertyValue(getRuleBody(cssText, ".cc-bullet-ceil-tick"), "transform")).toBe(
      "translateX(-50%)",
    );

    const stackBlock = extractAtBlock(cssText, /@container\s*\(\s*max-width\s*:\s*500px\s*\)\s*\{/);
    expect(getPropertyValue(getRuleBody(stackBlock, ".cc-controls"), "margin-inline-start")).toBe(
      "0",
    );
  });

  it("resets typography via font: inherit on native buttons and enforces >= 24px touch targets", () => {
    const phaseBtn = getRuleBody(cssText, "button.cc-phase-btn");
    expect(getPropertyValue(phaseBtn, "font")).toBe("inherit");
    expect(getPropertyValue(phaseBtn, "font-size")).toBe("var(--kc-font-xs)");
    expect(getPropertyValue(phaseBtn, "min-width")).toBe("24px");
    expect(getPropertyValue(phaseBtn, "min-height")).toBe("24px");

    const tab = getRuleBody(cssText, ".cc-tab");
    expect(getPropertyValue(tab, "font")).toBe("inherit");
    expect(getPropertyValue(tab, "box-sizing")).toBe("border-box");
    expect(getPropertyValue(tab, "margin")).toBe("0");
    expect(getPropertyValue(tab, "min-height")).toBe("24px");

    const rangeBtn = getRuleBody(cssText, ".cc-ranges .kc-seg-btn");
    expect(getPropertyValue(rangeBtn, "min-width")).toBe("24px");
    expect(getPropertyValue(rangeBtn, "min-height")).toBe("30px");
    expect(getPropertyValue(rangeBtn, "padding-block")).toBe("4px");
    expect(getPropertyValue(rangeBtn, "padding-inline")).toBe("9px");

    const sensorsBtn = getRuleBody(cssText, ".cc-sensors-toggle");
    expect(getPropertyValue(sensorsBtn, "min-width")).toBe("24px");
    expect(getPropertyValue(sensorsBtn, "min-height")).toBe("24px");
    expect(getPropertyValue(sensorsBtn, "padding-inline")).toBe("8px");
    expect(sensorsBtn).not.toMatch(/\bpadding\s*:/);

    const stratChip = getRuleBody(cssText, ".cc-strat-chip");
    expect(getPropertyValue(stratChip, "padding-inline")).toBe("8px 3px");
    expect(stratChip).not.toMatch(/\bpadding\s*:/);

    // Borderless tonal legend has no plot-to-legend hairline divider and retires tooltip offset hacks
    const legendBody = getRuleBody(cssText, ".cc-legend");
    expect(legendBody).not.toMatch(/\bborder-top\s*:/);
    expect(legendBody).not.toMatch(/\bpadding-top\s*:/);
    expect(cleanCss).not.toContain("--kc-tip-offset-y");
  });

  it("enforces the >= 12px readability floor and avoids sub-standard tooltip trigger overrides", () => {
    for (const m of cleanCss.matchAll(/(?<![a-z-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      expect(
        val.startsWith("var(--kc-font-xs") || val.startsWith("var(--kc-font-m"),
        `Unexpected font-size "${val}" below readability token floor`,
      ).toBe(true);
    }
    expect(cleanCss).not.toContain(".cc-strat-chip kc-tooltip");
    expect(cleanCss).not.toMatch(/--kc-tip-font-size\s*:\s*[0-9]px/);
  });

  it("clamps floating inspection tooltip with border-box sizing and protects 360px zero-overflow", () => {
    const tooltip = getRuleBody(cssText, ".cc-tooltip");
    expect(getPropertyValue(tooltip, "box-sizing")).toBe("border-box");
    expect(getPropertyValue(tooltip, "min-width")).toBe("min(138px, calc(100% - 16px))");
    expect(getPropertyValue(tooltip, "max-width")).toBe("min(204px, calc(100% - 16px))");
    expect(getPropertyValue(tooltip, "overflow-wrap")).toBe("anywhere");

    const tabs = getRuleBody(cssText, ".cc-tabs");
    expect(getPropertyValue(tabs, "grid-template-columns")).toBe(
      "repeat(auto-fit, minmax(min(76px, 100%), 1fr))",
    );

    const shell = getRuleBody(cssText, ".cc-chart-shell");
    expect(getPropertyValue(shell, "grid-template-columns")).toBe("max-content minmax(0, 1fr)");

    expect(getPropertyValue(getRuleBody(cssText, ".cc-plot-wrap"), "min-width")).toBe("0");
    expect(getPropertyValue(getRuleBody(cssText, ".cc-x-wrap"), "min-width")).toBe("0");

    const probeItem = getRuleBody(cssText, ".cc-probe-key-item");
    expect(getPropertyValue(probeItem, "max-width")).toBe("100%");
    expect(getPropertyValue(probeItem, "overflow-wrap")).toBe("anywhere");

    const compactBlock = extractAtBlock(
      cssText,
      /@container\s*\(\s*max-width\s*:\s*325px\s*\)\s*\{/,
    );
    expect(compactBlock).not.toContain(".cc-toolbar");
    expect(
      getPropertyValue(getRuleBody(compactBlock, ".cc-ranges .kc-seg-btn"), "padding-inline"),
    ).toBe("7px");
  });
});
