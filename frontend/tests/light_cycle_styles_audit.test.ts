/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/light_cycle/styles.ts`.
 *
 * Covers CSS syntax & custom-property fallbacks, Light/Dark/unthemed WCAG 2.1 AA
 * contrast for text, drill icons, sub-tracks, legend dots, and dual-halo timeline
 * cursors over light/ramp/dark bar segments, RTL logical spacing, 360px overflow
 * and touch-target guards, optical pill padding, focus-ring syntax, and
 * selector-matched `prefers-reduced-motion` coverage.
 */

import { describe, expect, it } from "vitest";

import { LIGHT_CYCLE_STYLES } from "../src/cards/light_cycle/styles.ts";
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

const BAR_TRACK_SEGMENTS: readonly { name: string; rgb: Rgb }[] = [
  { name: "dark period (#263159)", rgb: [38, 49, 89] },
  { name: "lit top (#fbbf24)", rgb: [251, 191, 36] },
  { name: "lit bottom (#f59e0b)", rgb: [245, 158, 11] },
  { name: "ramp midpoint (#ea580c)", rgb: [234, 88, 12] },
];

function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function getRuleBody(cssText: string, selector: string): string {
  const clean = stripCssComments(cssText);
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[{}])\\s*${escaped}\\s*\\{([^}]*)\\}`);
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

describe("light_cycle/styles.ts structural, syntax, and motion hygiene", () => {
  const cssText = LIGHT_CYCLE_STYLES.cssText;
  const clean = stripCssComments(cssText);

  it("keeps balanced braces/parentheses, valid color-mix(), and fallbacks on every text token inside color-mix()", () => {
    let braces = 0;
    let parens = 0;
    for (const ch of clean) {
      if (ch === "{") braces += 1;
      else if (ch === "}") braces -= 1;
      else if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      expect(braces, "unmatched closing brace").toBeGreaterThanOrEqual(0);
      expect(parens, "unmatched closing paren").toBeGreaterThanOrEqual(0);
    }
    expect(braces).toBe(0);
    expect(parens).toBe(0);

    for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `invalid color-mix(${m[1]})`).toBe(true);
    }

    // Every var(--primary-text-color) / var(--secondary-text-color) inside color-mix() must carry a fallback.
    for (const m of clean.matchAll(
      /color-mix\([^;{}]*var\((--(?:primary|secondary)-text-color)\)/g,
    )) {
      expect.fail(`${m[1]} inside color-mix() lacks a fallback value`);
    }
  });

  it("forbids raw low-contrast HA variables, :host-context(), invalid focus-ring shorthands, and sub-12px font-sizes", () => {
    expect(clean).not.toContain(":host-context(");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toMatch(/(?:color|background)\s*:\s*var\(--(?:primary|warning)-color\b/);
    expect(clean).not.toMatch(/outline\s*:\s*\d+px\s+\w+\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring\)/);

    const barFocus = getRuleBody(cssText, ".lc-bar-stage:focus-visible");
    expect(getPropertyValue(barFocus, "outline")).toBe("var(--kc-focus-ring)");

    // Ensure no prose/label font-size drops below 12px (only --kc-tip-font-size for tooltip `?` glyph is smaller).
    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      expect(Number.parseFloat(m[1]), `font-size below 12px: ${m[0]}`).toBeGreaterThanOrEqual(12);
    }
  });

  it("guards every CSS transition and animation with a selector-matched prefers-reduced-motion rule", () => {
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(clean);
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

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        expect(
          reducedSelectors.has(sel),
          `Animated/transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }
  });
});

describe("light_cycle/styles.ts WCAG 2.1 AA contrast across HA Light, Core Light, Dark, and unthemed", () => {
  const cssText = LIGHT_CYCLE_STYLES.cssText;
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 text contrast on dimmed live label, scrub tip, and chips across all HA themes", () => {
    const dimmedColor = getPropertyValue(getRuleBody(cssText, ".lc-now-lbl.is-dimmed"), "color");
    expect(getRuleBody(cssText, ".lc-now-lbl.is-dimmed")).not.toMatch(/\bopacity\s*:/);

    const scrubBgExpr = getPropertyValue(getRuleBody(cssText, ".lc-scrub-tip"), "background");
    expect(scrubBgExpr).toBe("var(--kc-surface-card)");

    const chipColor = getPropertyValue(getRuleBody(cssText, ".lc-chip"), "color");
    const lampOnHoverBg = getPropertyValue(
      getRuleBody(cssText, "button.lc-chip.is-lamp.is-on:hover:not(:disabled)"),
      "background",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const dimmedFg = compositeOver(evalCssColor(dimmedColor, env), theme.cardBg);
      expect(
        contrastRatio(dimmedFg, theme.cardBg),
        `${theme.name}: .lc-now-lbl.is-dimmed`,
      ).toBeGreaterThanOrEqual(4.5);

      const recessedBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], env),
        theme.cardBg,
      );
      const chipFg = compositeOver(evalCssColor(chipColor, env), recessedBg);
      expect(
        contrastRatio(chipFg, recessedBg),
        `${theme.name}: .lc-chip text on recessed surface`,
      ).toBeGreaterThanOrEqual(4.5);

      const hoveredOnBg = compositeOver(evalCssColor(lampOnHoverBg, env), theme.cardBg);
      const primaryText = compositeOver(
        evalCssColor("var(--primary-text-color)", env),
        hoveredOnBg,
      );
      expect(
        contrastRatio(primaryText, hoveredOnBg),
        `${theme.name}: hovered active lamp chip text`,
      ).toBeGreaterThanOrEqual(4.5);
    }

    // Unthemed fallback: scrub tip surface resolves to light #fff (not dark #1f242c) against dark ink.
    const unthemedScrubBg = compositeOver(evalCssColor(scrubBgExpr, hostTokens), [255, 255, 255]);
    expect(contrastRatio([33, 33, 33], unthemedScrubBg)).toBeGreaterThanOrEqual(4.5);
  });

  it("clears >= 3.0:1 contrast for resting and hover/focus drill icons across chips and legend buttons", () => {
    const chipDrillBody = getRuleBody(cssText, ".lc-chip ha-icon.kc-drill-icon");
    const chipDrillColor = getPropertyValue(chipDrillBody, "color");
    const chipDrillOpacity = Number.parseFloat(getPropertyValue(chipDrillBody, "opacity"));

    const chipHoverBody = getRuleBody(
      cssText,
      "button.lc-chip:hover:not(:disabled) ha-icon.kc-drill-icon,\n  button.lc-chip:focus-visible ha-icon.kc-drill-icon",
    );
    const chipHoverColor = getPropertyValue(chipHoverBody, "color");
    const chipHoverOpacity = Number.parseFloat(getPropertyValue(chipHoverBody, "opacity"));

    const legendDrillBody = getRuleBody(cssText, ".lc-legend-btn .kc-drill-icon");
    const legendDrillColor = getPropertyValue(legendDrillBody, "color");
    const legendDrillOpacity = Number.parseFloat(getPropertyValue(legendDrillBody, "opacity"));

    const legendHoverBody = getRuleBody(
      cssText,
      ".lc-legend-btn:hover:not(:disabled) .kc-drill-icon,\n  .lc-legend-btn:focus-visible .kc-drill-icon",
    );
    const legendHoverColor = getPropertyValue(legendHoverBody, "color");
    const legendHoverOpacity = Number.parseFloat(getPropertyValue(legendHoverBody, "opacity"));

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const recessedBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], env),
        theme.cardBg,
      );
      const hoverBg = compositeOver(evalCssColor(hostTokens["--kc-hover-bg"], env), theme.cardBg);
      const lampOnBg = compositeOver(
        evalCssColor("color-mix(in srgb, #f59e0b 12%, transparent)", env),
        theme.cardBg,
      );
      const lampErrBg = compositeOver(
        evalCssColor("color-mix(in srgb, var(--error-color, #e53935) 13%, transparent)", env),
        theme.cardBg,
      );

      for (const [label, bg] of [
        ["recessed", recessedBg],
        ["lamp.is-on", lampOnBg],
        ["lamp.is-error", lampErrBg],
      ] as const) {
        const rawRest = evalCssColor(chipDrillColor, env);
        const restRgb = compositeOver(
          [rawRest[0], rawRest[1], rawRest[2], rawRest[3] * chipDrillOpacity],
          bg,
        );
        expect(
          contrastRatio(restRgb, bg),
          `${theme.name}: resting chip drill icon on ${label}`,
        ).toBeGreaterThanOrEqual(3.0);

        const rawHover = evalCssColor(chipHoverColor, env);
        const hoverRgb = compositeOver(
          [rawHover[0], rawHover[1], rawHover[2], rawHover[3] * chipHoverOpacity],
          bg,
        );
        expect(
          contrastRatio(hoverRgb, bg),
          `${theme.name}: hover/focus chip drill icon on ${label}`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const rawLegendRest = evalCssColor(legendDrillColor, env);
      const legendRestRgb = compositeOver(
        [
          rawLegendRest[0],
          rawLegendRest[1],
          rawLegendRest[2],
          rawLegendRest[3] * legendDrillOpacity,
        ],
        theme.cardBg,
      );
      expect(
        contrastRatio(legendRestRgb, theme.cardBg),
        `${theme.name}: resting legend drill icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const rawLegendHover = evalCssColor(legendHoverColor, env);
      const legendHoverRgb = compositeOver(
        [
          rawLegendHover[0],
          rawLegendHover[1],
          rawLegendHover[2],
          rawLegendHover[3] * legendHoverOpacity,
        ],
        hoverBg,
      );
      expect(
        contrastRatio(legendHoverRgb, hoverBg),
        `${theme.name}: hover/focus legend drill icon`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 3.0:1 contrast on purge & quiet sub-tracks and legend dots across all HA themes", () => {
    const purgeSubExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-subseg.is-purge"),
      "background",
    );
    const activePurgeExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-subseg.is-purge.is-active"),
      "background",
    );
    const quietSubExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-subseg.is-quiet"),
      "background",
    );
    const litDotExpr = getPropertyValue(getRuleBody(cssText, ".lc-dot.is-lit"), "background");
    const purgeDotExpr = getPropertyValue(getRuleBody(cssText, ".lc-dot.is-purge"), "background");
    const quietDotExpr = getPropertyValue(getRuleBody(cssText, ".lc-dot.is-quiet"), "background");

    expect(quietDotExpr).toBe(quietSubExpr);
    expect(getRuleBody(cssText, ".lc-dot.is-ramp")).toContain("box-shadow: inset 0 0 0 1px");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const subtleBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-subtle"], env),
        theme.cardBg,
      );
      for (const [label, expr] of [
        [".lc-subseg.is-purge", purgeSubExpr],
        [".lc-subseg.is-purge.is-active", activePurgeExpr],
        [".lc-subseg.is-quiet", quietSubExpr],
      ] as const) {
        const segRgb = compositeOver(evalCssColor(expr, env), subtleBg);
        expect(
          contrastRatio(segRgb, subtleBg),
          `${theme.name}: ${label} on subtle sub-track`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const [label, expr] of [
        [".lc-dot.is-lit", litDotExpr],
        [".lc-dot.is-purge", purgeDotExpr],
        [".lc-dot.is-quiet", quietDotExpr],
      ] as const) {
        const dotRgb = compositeOver(evalCssColor(expr, env), theme.cardBg);
        expect(
          contrastRatio(dotRgb, theme.cardBg),
          `${theme.name}: ${label} on card surface`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("maintains symmetric 4px cursor halos and >= 3.0:1 visibility across dark, ramp, and lit bar tracks", () => {
    const sharedCursor = getRuleBody(cssText, ".lc-now-cursor,\n  .lc-scrub-cursor");
    expect(getPropertyValue(sharedCursor, "width")).toBe("4px");
    expect(sharedCursor).not.toMatch(/\bbox-shadow\s*:/);

    const haloExpr = getPropertyValue(sharedCursor, "background");
    const nowLineExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-now-cursor::after"),
      "background",
    );
    const nowCapExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-now-cursor::before"),
      "background",
    );
    const scrubLineExpr = getPropertyValue(
      getRuleBody(cssText, ".lc-scrub-cursor::after"),
      "background",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const haloRgb = compositeOver(evalCssColor(haloExpr, env), theme.cardBg);
      const nowLineRgb = compositeOver(evalCssColor(nowLineExpr, env), haloRgb);
      const nowCapRgb = compositeOver(evalCssColor(nowCapExpr, env), haloRgb);
      const scrubLineRgb = compositeOver(evalCssColor(scrubLineExpr, env), haloRgb);

      expect(
        contrastRatio(nowLineRgb, haloRgb),
        `${theme.name}: now cursor line vs halo`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(nowCapRgb, haloRgb),
        `${theme.name}: now cursor cap vs halo`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(scrubLineRgb, haloRgb),
        `${theme.name}: scrub cursor line vs halo`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const seg of BAR_TRACK_SEGMENTS) {
        const nowBest = Math.max(
          contrastRatio(haloRgb, seg.rgb),
          contrastRatio(nowLineRgb, seg.rgb),
        );
        expect(nowBest, `${theme.name}: now cursor + halo over ${seg.name}`).toBeGreaterThanOrEqual(
          4.5,
        );

        const scrubBest = Math.max(
          contrastRatio(haloRgb, seg.rgb),
          contrastRatio(scrubLineRgb, seg.rgb),
        );
        expect(
          scrubBest,
          `${theme.name}: scrub cursor + halo over ${seg.name}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("light_cycle/styles.ts RTL logical spacing, optical pill padding, touch targets, and 360px overflow guards", () => {
  const cssText = LIGHT_CYCLE_STYLES.cssText;

  it("uses logical inline margins/padding and text-align on chips and legend buttons for RTL parity", () => {
    const chipDrill = getRuleBody(cssText, ".lc-chip ha-icon.kc-drill-icon");
    expect(chipDrill).toContain("margin-inline-start: 1px");
    expect(chipDrill).not.toMatch(/\bmargin-left\s*:/);

    const legendBtn = getRuleBody(cssText, ".lc-legend-btn");
    expect(legendBtn).toContain("padding-block: 3px");
    expect(legendBtn).toContain("padding-inline: 6px");
    expect(legendBtn).toContain("margin-block: -3px");
    expect(legendBtn).toContain("margin-inline: -6px 0");
    expect(legendBtn).toContain("text-align: start");
    expect(legendBtn).toContain("font: inherit");
    expect(legendBtn).toContain("box-sizing: border-box");
    expect(legendBtn).not.toMatch(/\bmargin\s*:\s*-3px\s+0\s+-3px\s+-6px/);
  });

  it("preserves optical pill padding-inline on .lc-chip variants and enforces >= 24px touch targets", () => {
    const chip = getRuleBody(cssText, ".lc-chip");
    expect(chip).toContain("padding-inline: 10px");
    expect(chip).not.toMatch(/(?:^|;)\s*padding\s*:/);

    const compactChip = getRuleBody(cssText, ".lc-chip.is-compact");
    expect(compactChip).toContain("padding-inline: 8px");
    expect(compactChip).not.toMatch(/(?:^|;)\s*padding\s*:/);

    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(cssText, ".lc-legend-btn"), "min-height")),
    ).toBeGreaterThanOrEqual(24);
    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(cssText, ".lc-legend-item"), "min-height")),
    ).toBeGreaterThanOrEqual(24);
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(cssText, ".lc-shift-cancel-btn"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(24);
    expect(
      Number.parseFloat(getPropertyValue(getRuleBody(cssText, ".lc-svg-wrap"), "height")),
    ).toBeGreaterThanOrEqual(24);
    expect(getPropertyValue(getRuleBody(cssText, ".lc-bar-stage"), "touch-action")).toBe("pan-y");
  });

  it("guards narrow 360px wrapping on status, countdown, and legend items without redundant shift rules", () => {
    for (const sel of [".lc-phase-pill", ".lc-countdown", ".lc-legend-item", ".lc-legend-btn"]) {
      const body = getRuleBody(cssText, sel);
      expect(body, `${sel} missing min-width: 0`).toContain("min-width: 0");
      expect(body, `${sel} missing max-width: 100%`).toContain("max-width: 100%");
    }

    expect(cssText).toContain("@container (max-width: 460px)");
    expect(getRuleBody(cssText, ".lc-shift-banner")).not.toContain("justify-content:");
    expect(getRuleBody(cssText, ".lc-shift-body")).not.toContain("min-width:");
  });
});
