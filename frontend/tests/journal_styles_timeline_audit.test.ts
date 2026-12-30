/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/journal/styles_timeline.ts`.
 *
 * Verifies CSS syntax and `color-mix()` fallbacks, WCAG 2.1 AA contrast across
 * HA Light / Core Light / Dark themes, active camera-tab and confirm-bar parity,
 * RTL logical properties and chevron mirroring, optical pill `padding-inline`,
 * native `<button>` `font: inherit` resets, marker halos, `>= 24px` touch
 * targets, `360px` containment, and selector-matched reduced-motion rules.
 */

import { describe, expect, it } from "vitest";

import { TAG_COLORS } from "../src/cards/journal/formatters.ts";
import { JOURNAL_TIMELINE_STYLES } from "../src/cards/journal/styles_timeline.ts";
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

const TIMELINE_CSS = JOURNAL_TIMELINE_STYLES.cssText;
const TIMELINE_CLEAN = stripCssComments(TIMELINE_CSS);

describe("journal/styles_timeline.ts syntax, fallbacks, motion & typography floor", () => {
  it("has balanced braces/parens, valid color-mix(), no :host-context(), and no invalid focus-ring shorthands", () => {
    let braces = 0;
    let parens = 0;
    for (const ch of TIMELINE_CLEAN) {
      if (ch === "{") braces += 1;
      else if (ch === "}") braces -= 1;
      else if (ch === "(") parens += 1;
      else if (ch === ")") parens -= 1;
      expect(braces).toBeGreaterThanOrEqual(0);
      expect(parens).toBeGreaterThanOrEqual(0);
    }
    expect(braces).toBe(0);
    expect(parens).toBe(0);

    expect(TIMELINE_CLEAN).not.toContain(":host-context(");
    expect(TIMELINE_CLEAN).not.toMatch(
      /outline\s*:\s*[^;]*\b(?:solid|dashed|dotted)\s+var\(--kc-focus-ring/,
    );
    expect(TIMELINE_CLEAN).not.toMatch(/box-shadow\s*:\s*[^;]*var\(--kc-focus-ring/);

    for (const m of TIMELINE_CLEAN.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }
  });

  it("provides concrete fallbacks on every CSS variable inside color-mix()", () => {
    for (const m of TIMELINE_CLEAN.matchAll(
      /color-mix\([^;{}]*var\((--(?:primary|secondary)-text-color|--primary-color|--error-color|--kc-surface-card)\)/g,
    )) {
      expect.fail(`color-mix() reference to ${m[1]} lacks a fallback value`);
    }
  });

  it("enforces the >= 12px font-size floor across every font-size declaration", () => {
    const matches = [...TIMELINE_CLEAN.matchAll(/font-size\s*:\s*([^;]+);/g)];
    expect(matches.length).toBeGreaterThan(10);
    for (const m of matches) {
      const val = m[1].trim();
      if (val.startsWith("var(--kc-font-")) continue;
      const pxMatch = /^([\d.]+)px$/.exec(val);
      expect(pxMatch, `Unexpected font-size "${val}"`).not.toBeNull();
      expect(Number.parseFloat(pxMatch![1])).toBeGreaterThanOrEqual(12);
    }
  });

  it("guards every transition, animation, and hover scale transform with selector-matched prefers-reduced-motion rules", () => {
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(TIMELINE_CLEAN);
    expect(reducedBlocks.length).toBeGreaterThanOrEqual(1);

    const reducedTransitionSelectors = new Set<string>();
    const reducedTransformSelectors = new Set<string>();
    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
          for (const s of rm[1].split(",")) {
            reducedTransitionSelectors.add(s.trim().replace(/\s+/g, " "));
          }
        }
        if (/\btransform\s*:\s*none\b/.test(rm[2])) {
          for (const s of rm[1].split(",")) {
            reducedTransformSelectors.add(s.trim().replace(/\s+/g, " "));
          }
        }
      }
    }

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:/.test(m[2])) {
        for (const rawSel of m[1].split(",")) {
          const sel = rawSel.trim().replace(/\s+/g, " ");
          expect(
            reducedTransitionSelectors.has(sel),
            `Transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
    }

    expect(reducedTransformSelectors.has(".jr-photo-card:hover .jr-photo-img")).toBe(true);
  });
});

describe("journal/styles_timeline.ts WCAG 2.1 AA contrast across Light, Core Light, and Dark themes", () => {
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 text and >= 3.0:1 icon contrast on danger row-menu hover/focus-visible", () => {
    const dangerRule = getRuleBody(
      TIMELINE_CSS,
      ".jr-row-menu-item.is-danger:hover:not(:disabled),\n  .jr-row-menu-item.is-danger:focus-visible:not(:disabled)",
    );
    const dangerBgExpr = getPropertyValue(dangerRule, "background");
    const dangerTextExpr = getPropertyValue(dangerRule, "color");
    const dangerIconRule = getRuleBody(
      TIMELINE_CSS,
      ".jr-row-menu-item.is-danger:hover:not(:disabled) ha-icon,\n  .jr-row-menu-item.is-danger:focus-visible:not(:disabled) ha-icon",
    );
    const dangerIconExpr = getPropertyValue(dangerIconRule, "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const bg = compositeOver(evalCssColor(dangerBgExpr, env), theme.cardBg);
      const textRgb = compositeOver(evalCssColor(dangerTextExpr, env), bg);
      const iconRgb = compositeOver(evalCssColor(dangerIconExpr, env), bg);
      expect(
        contrastRatio(textRgb, bg),
        `${theme.name}: danger menu hover text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(iconRgb, bg),
        `${theme.name}: danger menu hover icon`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 4.5:1 text contrast for day summary climate, highlighted item metadata, and filter badge", () => {
    const daySummaryRule = getRuleBody(TIMELINE_CSS, ".jr-day-summary");
    const dayBgExpr = getPropertyValue(daySummaryRule, "background");
    const dayClimateColor = getPropertyValue(
      getRuleBody(TIMELINE_CSS, ".jr-day-climate-grid"),
      "color",
    );

    const highlightRule = getRuleBody(TIMELINE_CSS, ".jr-item.is-highlighted");
    const highlightBgExpr = getPropertyValue(highlightRule, "background");
    const whenColor = getPropertyValue(getRuleBody(TIMELINE_CSS, ".jr-item-when"), "color");
    const climateColor = getPropertyValue(getRuleBody(TIMELINE_CSS, ".jr-item-climate"), "color");

    const badgeRule = getRuleBody(TIMELINE_CSS, ".jr-filter-badge");
    const badgeBgExpr = getPropertyValue(badgeRule, "background");
    const badgeFgExpr = getPropertyValue(badgeRule, "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const dayBg = compositeOver(evalCssColor(dayBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(dayClimateColor, env), dayBg), dayBg),
        `${theme.name}: .jr-day-climate-grid`,
      ).toBeGreaterThanOrEqual(4.5);

      const hlBg = compositeOver(evalCssColor(highlightBgExpr, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(whenColor, env), hlBg), hlBg),
        `${theme.name}: .jr-item-when on highlighted item`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(climateColor, env), hlBg), hlBg),
        `${theme.name}: .jr-item-climate on highlighted item`,
      ).toBeGreaterThanOrEqual(4.5);

      const badgeBg = compositeOver(evalCssColor(badgeBgExpr, env), theme.cardBg);
      const badgeFg = compositeOver(evalCssColor(badgeFgExpr, env), badgeBg);
      expect(
        contrastRatio(badgeFg, badgeBg),
        `${theme.name}: .jr-filter-badge`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears >= 3.0:1 non-text contrast for 3px accent stripes, selected borders, menu trigger, calendar dots, and tag icons", () => {
    const dayStripe = getPropertyValue(
      getRuleBody(TIMELINE_CSS, ".jr-day-summary"),
      "border-inline-start",
    )
      .split(/\s+/)
      .slice(2)
      .join(" ");
    const hlRule = getRuleBody(TIMELINE_CSS, ".jr-item.is-highlighted");
    const hlBgExpr = getPropertyValue(hlRule, "background");
    const hlStripe = getPropertyValue(hlRule, "box-shadow").replace(/^inset\s+3px\s+0\s+0\s+/, "");
    const stripInsetRing = (val: string) => val.replace(/^inset\s+0\s+0\s+0\s+[\d.]+px\s+/, "");
    const calSelRule = getRuleBody(TIMELINE_CSS, ".jr-cal-cell.is-selected");
    const calSelBorder = stripInsetRing(getPropertyValue(calSelRule, "box-shadow"));
    const calSelBgExpr = getPropertyValue(calSelRule, "background");
    const pickerSelBorder = stripInsetRing(
      getPropertyValue(getRuleBody(TIMELINE_CSS, ".jr-picker-tile.is-selected"), "box-shadow"),
    );

    const menuBtnRule = getRuleBody(TIMELINE_CSS, ".jr-row-menu-btn");
    const menuBtnColor = getPropertyValue(menuBtnRule, "color");
    const menuBtnOpacity = Number.parseFloat(getPropertyValue(menuBtnRule, "opacity"));
    const excludedColor = getPropertyValue(
      getRuleBody(TIMELINE_CSS, ".jr-inline-excluded"),
      "color",
    );

    const miniDotExprs = ["is-photo", "is-note", "is-milestone"].map((cls) => ({
      cls,
      bg: getPropertyValue(getRuleBody(TIMELINE_CSS, `.jr-mini-dot.${cls}`), "background"),
    }));

    const itemIconRule = getRuleBody(TIMELINE_CSS, ".jr-item-icon");
    const itemIconBgExpr = getPropertyValue(itemIconRule, "background");
    const itemIconFgExpr = getPropertyValue(itemIconRule, "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const recessedBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], env),
        theme.cardBg,
      );
      const hlBg = compositeOver(evalCssColor(hlBgExpr, env), theme.cardBg);
      const calSelBg = compositeOver(evalCssColor(calSelBgExpr, env), theme.cardBg);

      expect(
        contrastRatio(compositeOver(evalCssColor(dayStripe, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .jr-day-summary 3px stripe`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(hlStripe, env), hlBg), hlBg),
        `${theme.name}: .jr-item.is-highlighted 3px stripe`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(calSelBorder, env), recessedBg), recessedBg),
        `${theme.name}: .jr-cal-cell.is-selected border`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(evalCssColor(pickerSelBorder, env), theme.cardBg),
          theme.cardBg,
        ),
        `${theme.name}: .jr-picker-tile.is-selected border`,
      ).toBeGreaterThanOrEqual(3.0);

      const rawMenu = evalCssColor(menuBtnColor, env);
      const menuOnRecessed = compositeOver(
        [rawMenu[0], rawMenu[1], rawMenu[2], rawMenu[3] * menuBtnOpacity],
        recessedBg,
      );
      expect(
        contrastRatio(menuOnRecessed, recessedBg),
        `${theme.name}: .jr-row-menu-btn on phase header`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(excludedColor, env), hlBg), hlBg),
        `${theme.name}: .jr-inline-excluded on highlighted row`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const dot of miniDotExprs) {
        const dotRgb = compositeOver(evalCssColor(dot.bg, env), theme.cardBg);
        expect(
          contrastRatio(dotRgb, calSelBg),
          `${theme.name}: .jr-mini-dot.${dot.cls} on selected calendar cell`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(dotRgb, recessedBg),
          `${theme.name}: .jr-mini-dot.${dot.cls} on legend`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const [tag, hexColor] of Object.entries(TAG_COLORS)) {
        const tagEnv = { ...env, "--item-accent": hexColor };
        const iconBg = compositeOver(evalCssColor(itemIconBgExpr, tagEnv), theme.cardBg);
        const iconFg = compositeOver(evalCssColor(itemIconFgExpr, tagEnv), iconBg);
        expect(
          contrastRatio(iconFg, iconBg),
          `${theme.name}: .jr-item-icon for tag "${tag}"`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("keeps photo overlay badges high-contrast over bright photos and framed with contrasting halos", () => {
    const badgeRule = getRuleBody(TIMELINE_CSS, ".jr-photo-badge");
    const scrimExpr = getPropertyValue(badgeRule, "background");
    expect(badgeRule).toContain("box-shadow: 0 0 0 1.5px");

    const starExpr = getPropertyValue(
      getRuleBody(TIMELINE_CSS, ".jr-photo-badge.is-star"),
      "color",
    );
    const exclExpr = getPropertyValue(
      getRuleBody(TIMELINE_CSS, ".jr-photo-badge.is-excluded"),
      "color",
    );

    const whitePhoto: Rgb = [255, 255, 255];
    const scrimOverWhite = compositeOver(evalCssColor(scrimExpr, {}), whitePhoto);
    expect(
      contrastRatio(compositeOver(evalCssColor(starExpr, {}), scrimOverWhite), scrimOverWhite),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(compositeOver(evalCssColor(exclExpr, {}), scrimOverWhite), scrimOverWhite),
    ).toBeGreaterThanOrEqual(4.5);

    const pickerCheckRule = getRuleBody(TIMELINE_CSS, ".jr-picker-check");
    expect(pickerCheckRule).toContain("box-shadow: 0 0 0 1.5px var(--kc-surface-card)");

    const activeDotRule = getRuleBody(TIMELINE_CSS, ".jr-active-dot");
    expect(activeDotRule).toContain("box-shadow: 0 0 0 1.5px var(--kc-surface-card)");
  });
});

describe("journal/styles_timeline.ts active states, RTL, optical padding, native controls & containment", () => {
  it("styles active multi-camera tabs and avoids clobbering .kc-confirm-bar.is-warn/.is-danger colors", () => {
    const camActive = getRuleBody(
      TIMELINE_CSS,
      '.jr-cam-tab.is-active,\n  .jr-cam-tab[aria-pressed="true"]',
    );
    expect(camActive).toContain("box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent)");
    expect(camActive).toContain("background: var(--kc-active-fill)");
    expect(camActive).toContain("color: var(--primary-text-color)");

    const camActiveIcon = getRuleBody(
      TIMELINE_CSS,
      '.jr-cam-tab.is-active ha-icon,\n  .jr-cam-tab[aria-pressed="true"] ha-icon',
    );
    expect(camActiveIcon).toContain("color: var(--kc-primary-accent)");

    const confirmBar = getRuleBody(TIMELINE_CSS, ".kc-confirm-bar.jr-confirm-bar");
    expect(confirmBar).not.toMatch(/\bbackground\s*:/);
    expect(confirmBar).not.toMatch(/\bborder-color\s*:/);
  });

  it("mirrors directional icons and highlight stripes in RTL and avoids physical left/right offsets", () => {
    expect(TIMELINE_CSS).toContain(".jr-cal-nav-btn ha-icon:dir(rtl)");
    expect(TIMELINE_CSS).toContain(":host(:dir(rtl)) .jr-cal-nav-btn ha-icon");
    expect(TIMELINE_CSS).toContain("scale: -1 1");

    expect(TIMELINE_CSS).toContain(".jr-item.is-highlighted:dir(rtl)");
    expect(TIMELINE_CSS).toContain(":host(:dir(rtl)) .jr-item.is-highlighted");
    expect(TIMELINE_CSS).toContain("box-shadow: inset -3px 0 0 var(--kc-primary-accent)");

    const itemContext = getRuleBody(TIMELINE_CSS, ".jr-item-context");
    expect(itemContext).toContain("display: flex");
    expect(itemContext).toContain("flex-wrap: wrap");
    expect(itemContext).toContain("min-width: 0");
    expect(getRuleBody(TIMELINE_CSS, ".jr-item-ts")).toContain("white-space: nowrap");

    expect(TIMELINE_CLEAN).not.toMatch(/(?:^|[;\s])(?:left|right)\s*:/m);
    expect(TIMELINE_CLEAN).not.toMatch(/text-align\s*:\s*(?:left|right)\b/);
    expect(TIMELINE_CLEAN).not.toMatch(/(?:margin|padding|border)-(?:left|right)\s*:/);
  });

  it("preserves shared optical pill padding-block via padding-inline overrides and centers .jr-picked-remove icons", () => {
    for (const sel of [
      ".jr-filter-btn",
      ".jr-filter-chip",
      ".jr-clear-chip",
      ".jr-cam-tab",
      ".jr-picked-chip",
    ]) {
      const body = getRuleBody(TIMELINE_CSS, sel);
      expect(body, `${sel} should override padding-inline`).toContain("padding-inline:");
      expect(body, `${sel} must not use shorthand padding:`).not.toMatch(/(?:^|;)\s*padding\s*:/m);
    }

    const pickedRemoveIcon = getRuleBody(TIMELINE_CSS, ".jr-picked-remove ha-icon");
    expect(pickedRemoveIcon).toContain("transform: none");
  });

  it("resets typography and box-sizing on native button controls and hides duplicate WebKit search cancel icons", () => {
    for (const sel of [
      ".jr-cal-cell",
      ".jr-photo-card",
      ".jr-row-menu-item",
      ".jr-inline-photo",
      ".jr-picked-remove",
      ".jr-picker-tile",
    ]) {
      const body = getRuleBody(TIMELINE_CSS, sel);
      expect(body, `${sel}: appearance: none`).toContain("appearance: none");
      expect(body, `${sel}: box-sizing: border-box`).toContain("box-sizing: border-box");
      expect(body, `${sel}: font: inherit`).toContain("font: inherit");
    }

    const cancelRule = getRuleBody(
      TIMELINE_CSS,
      ".jr-search-bar .kc-input::-webkit-search-cancel-button",
    );
    expect(cancelRule).toContain("appearance: none");
  });

  it("preserves selected/excluded states on hover, enforces >= 24px targets, and guards 360px overflow & focus rings", () => {
    expect(TIMELINE_CSS).toContain(".jr-cal-cell.has-activity:hover:not(.is-selected)");
    expect(TIMELINE_CSS).toContain(".jr-picker-tile:hover:not(:disabled):not(.is-selected)");
    expect(TIMELINE_CSS).toContain(
      ".jr-picked-remove.is-excluded,\n  .jr-picked-remove.is-excluded:hover",
    );

    const pickedRemove = getRuleBody(TIMELINE_CSS, ".jr-picked-remove");
    expect(pickedRemove).toContain("min-width: 24px");
    expect(pickedRemove).toContain("min-height: 24px");

    const pickerGrid = getRuleBody(TIMELINE_CSS, ".jr-photo-picker-grid");
    expect(pickerGrid).toContain("padding: 4px");

    const photoMeta = getRuleBody(TIMELINE_CSS, ".jr-photo-meta");
    expect(photoMeta).toContain("width: 100%");
    expect(photoMeta).toContain("min-width: 0");
    expect(photoMeta).toContain("box-sizing: border-box");

    const pickerCaption = getRuleBody(TIMELINE_CSS, ".jr-picker-caption");
    expect(pickerCaption).toContain("width: 100%");
    expect(pickerCaption).toContain("min-width: 0");

    const rowMenu = getRuleBody(TIMELINE_CSS, ".jr-row-menu");
    expect(rowMenu).toContain("box-sizing: border-box");

    for (const sel of [".jr-phase-head-info", ".jr-day-summary-title", ".jr-day-climate-grid"]) {
      const body = getRuleBody(TIMELINE_CSS, sel);
      expect(body, `${sel}: min-width: 0`).toContain("min-width: 0");
      expect(body, `${sel}: overflow-wrap: anywhere`).toContain("overflow-wrap: anywhere");
    }

    for (const sel of [".jr-view-controls", ".jr-pagination-actions", ".jr-picker-more"]) {
      const body = getRuleBody(TIMELINE_CSS, sel);
      expect(body, `${sel}: flex-wrap: wrap`).toContain("flex-wrap: wrap");
    }
  });
});
