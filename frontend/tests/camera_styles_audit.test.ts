/**
 * Regression & design-system invariant tests for `frontend/src/cards/camera/styles.ts`.
 *
 * Covers CSS syntax & `color-mix()` fallback integrity, Light/Dark WCAG 2.2 AA
 * contrast (including Material 3 tonal header Diagnostics pills, in-flow
 * confirmation banners, dark-stage scrim controls, hover borders, and starred
 * lightbox icons), RTL logical properties, native control resets, symmetric
 * pill padding, coarse pointer targets, Forced Colors fallbacks, 360px
 * overflow guards, and selector-matched `prefers-reduced-motion` rules.
 */

import { describe, expect, it } from "vitest";

import { KrautControlCameraCard } from "../src/cards/camera/camera-card.ts";
import { CAMERA_CARD_STYLES } from "../src/cards/camera/styles.ts";
import { KC_ALERT_STYLES, KC_CHIP_STYLES, KC_TOKENS } from "../src/styles/tokens.ts";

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

const DARK_STAGE_RGB: Rgb = [17, 22, 28];
const WHITE_FRAME_RGB: Rgb = [255, 255, 255];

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
  for (const match of ruleBody.matchAll(re)) {
    values.push(match[1].trim().replace(/\s+/g, " "));
  }
  expect(values.length, `Missing property "${prop}" in rule`).toBeGreaterThan(0);
  return values;
}

function getLastPropertyValue(ruleBody: string, prop: string): string {
  const values = getPropertyValues(ruleBody, prop);
  return values[values.length - 1];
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
  const out: Record<string, string> = {};
  for (const cssText of [KC_TOKENS.cssText, CAMERA_CARD_STYLES.cssText]) {
    const hostBody = getRuleBody(cssText, ":host");
    for (const m of hostBody.matchAll(/(--(?:kc|cam)-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      out[m[1]] = m[2].trim().replace(/\s+/g, " ");
    }
  }
  return out;
}

function extractMediaBlocks(
  cssText: string,
  mediaQueryRe: RegExp,
): {
  matchedBlocks: string[];
  remainder: string;
} {
  const matchedBlocks: string[] = [];
  let remainder = "";
  let cursor = 0;
  for (const match of cssText.matchAll(mediaQueryRe)) {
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
    expect(closeBrace, `Unclosed @media block for ${mediaQueryRe.source}`).toBeGreaterThan(
      openBrace,
    );
    remainder += cssText.slice(cursor, start);
    matchedBlocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { matchedBlocks, remainder };
}

describe("camera/styles.ts structural integrity, syntax, Forced Colors, and motion guards", () => {
  const cleanCss = stripCssComments(CAMERA_CARD_STYLES.cssText);

  it("keeps balanced braces/parentheses, valid color-mix() fallbacks, and zero :host-context() or invalid focus rings", () => {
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
    expect(cleanCss).not.toMatch(/outline\s*:[^;]*\b2px\s+solid\s+var\(--kc-focus-ring/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring/);

    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)/g)) {
      const expr = m[1].trim();
      expect(expr.startsWith("in srgb,"), `Invalid color-mix(${expr})`).toBe(true);
      for (const vm of expr.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`CSS custom property ${vm[1]} inside color-mix() lacks a fallback value`);
      }
    }
  });

  it("enforces the >= 12px typography floor on every font-size declaration", () => {
    for (const m of cleanCss.matchAll(/font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      expect(
        /^var\(--kc-(?:font-(?:xs|s|m|subhead|l)|card-title-size)\)$/.test(val),
        `Unexpected font-size "${val}" (must use >= 12px --kc-font-* token)`,
      ).toBe(true);
    }
  });

  it("guards every CSS transition and animation with a matching prefers-reduced-motion rule", () => {
    const { matchedBlocks: reducedBlocks, remainder } = extractMediaBlocks(
      cleanCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(reducedBlocks.length).toBeGreaterThanOrEqual(1);

    const reducedTransitions = new Set<string>();
    const reducedAnimations = new Set<string>();
    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        const body = rm[2];
        const selectors = rm[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
        if (/\btransition\s*:\s*none\b/.test(body)) {
          for (const sel of selectors) reducedTransitions.add(sel);
        }
        if (/\banimation\s*:\s*none\b/.test(body)) {
          for (const sel of selectors) reducedAnimations.add(sel);
        }
      }
    }

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const body = m[2];
      const selectors = m[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
      if (/\btransition\s*:/.test(body)) {
        for (const sel of selectors) {
          expect(
            reducedTransitions.has(sel),
            `Transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
      if (/\banimation\s*:/.test(body)) {
        for (const sel of selectors) {
          expect(
            reducedAnimations.has(sel),
            `Animated selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
    }
  });

  it("uses shared motion tokens, avoids legacy optical translateY hacks, and provides Forced Colors without motion", () => {
    const thumbBody = getRuleBody(cleanCss, ".cam-thumb-btn");
    expect(getLastPropertyValue(thumbBody, "transition")).toContain("var(--kc-dur-normal");

    expect(cleanCss).toMatch(
      /@keyframes\s+cam-spin\s*\{[\s\S]*rotate:\s*0deg;[\s\S]*rotate:\s*360deg;/,
    );
    expect(cleanCss).not.toContain("translateY(-1px)");
    expect(cleanCss).not.toContain(".cam-toast.is-ok .kc-alert-body ha-icon");

    // Forced Colors block provides borders for borderless M3 media surfaces and contains zero transitions/animations.
    const { matchedBlocks: forcedBlocks } = extractMediaBlocks(
      cleanCss,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(forcedBlocks.length).toBeGreaterThanOrEqual(1);
    const forcedCss = forcedBlocks.join("\n");
    expect(forcedCss).toContain("CanvasText");
    expect(forcedCss).toContain("ButtonBorder");
    expect(forcedCss).toContain("Highlight");
    expect(forcedCss).not.toMatch(/\b(?:transition|animation)\s*:/);
  });
});

describe("camera/styles.ts WCAG 2.2 AA contrast across HA themes and dark media stages", () => {
  const hostTokens = extractHostTokens();
  const camCss = stripCssComments(CAMERA_CARD_STYLES.cssText);
  const alertCss = stripCssComments(KC_ALERT_STYLES.cssText);
  const chipCss = stripCssComments(KC_CHIP_STYLES.cssText);

  it("keeps in-flow .cam-toast non-overlapping and AA-contrasted via Material 3 KC_ALERT_STYLES", () => {
    const baseToast = getRuleBody(camCss, ".cam-toast");
    // Must stay in normal flow above the stage (never pinned over bottom media controls).
    expect(baseToast).not.toMatch(/\bposition\s*:\s*absolute\b/);
    expect(baseToast).not.toMatch(/\bbottom\s*:/);

    const okIconExpr = getLastPropertyValue(
      getRuleBody(alertCss, ".kc-alert.is-ok .kc-alert-body ha-icon"),
      "color",
    );
    const errIconExpr = getLastPropertyValue(
      getRuleBody(alertCss, ".kc-alert.is-error .kc-alert-body ha-icon"),
      "color",
    );
    const linkColorExpr = getLastPropertyValue(getRuleBody(camCss, ".cam-toast-link"), "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      for (const variant of [
        { selector: ".kc-alert.is-ok", iconExpr: okIconExpr, checkLink: true },
        { selector: ".kc-alert.is-error", iconExpr: errIconExpr, checkLink: false },
      ]) {
        const body = getRuleBody(alertCss, variant.selector);
        const bgRgba = evalCssColor(getLastPropertyValue(body, "background"), env);
        expect(bgRgba[3], `${theme.name} ${variant.selector} alpha`).toBeCloseTo(1, 3);

        const renderedBg = compositeOver(bgRgba, theme.cardBg);
        const textRgb = compositeOver(evalCssColor("var(--primary-text-color)", env), renderedBg);
        const iconRgb = compositeOver(evalCssColor(variant.iconExpr, env), renderedBg);
        const dismissRgb = compositeOver(evalCssColor("var(--kc-subtle-muted)", env), renderedBg);

        expect(
          contrastRatio(textRgb, renderedBg),
          `${theme.name} ${variant.selector} text`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(iconRgb, renderedBg),
          `${theme.name} ${variant.selector} icon`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(dismissRgb, renderedBg),
          `${theme.name} ${variant.selector} dismiss`,
        ).toBeGreaterThanOrEqual(4.5);

        if (variant.checkLink) {
          const linkRgb = compositeOver(evalCssColor(linkColorExpr, env), renderedBg);
          expect(
            contrastRatio(linkRgb, renderedBg),
            `${theme.name} ${variant.selector} journal link`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("enforces high-contrast light-on-dark surfaces, borders, hover, and focus rings over dark stages", () => {
    for (const stageSel of [".cam-stage", ".cam-compare-pane"]) {
      const stageBody = getRuleBody(camCss, stageSel);
      expect(resolveVarRefs(getLastPropertyValue(stageBody, "background"), hostTokens)).toBe(
        "#11161c",
      );
      expect(getLastPropertyValue(stageBody, "color-scheme")).toBe("dark");
    }

    const comparePhBody = getRuleBody(camCss, ".cam-compare-pane .cam-thumb-placeholder");
    const comparePhRgb = compositeOver(
      evalCssColor(getLastPropertyValue(comparePhBody, "color"), hostTokens),
      DARK_STAGE_RGB,
    );
    expect(contrastRatio(comparePhRgb, DARK_STAGE_RGB)).toBeGreaterThanOrEqual(3.0);

    const darkControls = [
      {
        baseSel: ".cam-stage-wrap .cam-fullscreen-btn",
        hoverSel: ".cam-stage-wrap .cam-fullscreen-btn:hover:not(:disabled)",
        focusSel: ".cam-stage-wrap .cam-fullscreen-btn:focus-visible",
        borderProp: "border",
        bgSel: ".cam-stage-wrap .cam-fullscreen-btn",
      },
      {
        baseSel: ".cam-dark-optin-btn",
        hoverSel: ".cam-dark-optin-btn:hover:not(:disabled)",
        focusSel: ".cam-dark-optin-btn:focus-visible",
        borderProp: "border",
        bgSel: ".cam-dark-optin-btn",
      },
      {
        baseSel: "button.cam-overlay-pill",
        hoverSel: "button.cam-overlay-pill:hover:not(:disabled)",
        focusSel: "button.cam-overlay-pill:focus-visible",
        borderProp: "border",
        bgSel: ".cam-overlay-pill",
      },
    ];

    for (const ctrl of darkControls) {
      const baseBody = getRuleBody(camCss, ctrl.baseSel);
      const bgBody = getRuleBody(camCss, ctrl.bgSel);
      const hoverBody = getRuleBody(camCss, ctrl.hoverSel);
      const focusBody = getRuleBody(camCss, ctrl.focusSel);

      const bgExpr = getLastPropertyValue(bgBody, "background");
      const rawBorder = getLastPropertyValue(baseBody, ctrl.borderProp);
      const borderColorExpr = rawBorder.startsWith("1px solid ")
        ? rawBorder.slice("1px solid ".length)
        : rawBorder;

      const btnBgDark = compositeOver(evalCssColor(bgExpr, hostTokens), DARK_STAGE_RGB);
      const btnBgBright = compositeOver(evalCssColor(bgExpr, hostTokens), WHITE_FRAME_RGB);
      const borderOnDark = compositeOver(evalCssColor(borderColorExpr, hostTokens), btnBgDark);
      const fgRgb: Rgb = [255, 255, 255];

      expect(
        contrastRatio(borderOnDark, DARK_STAGE_RGB),
        `${ctrl.baseSel} resting border on #11161c`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(fgRgb, btnBgDark),
        `${ctrl.baseSel} text on dark stage`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(fgRgb, btnBgBright),
        `${ctrl.baseSel} text over bright frame`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(resolveVarRefs(getLastPropertyValue(hoverBody, "color"), hostTokens)).toBe("#fff");
      expect(resolveVarRefs(getLastPropertyValue(focusBody, "outline"), hostTokens)).toBe(
        "2px solid #fff",
      );
      expect(resolveVarRefs(getLastPropertyValue(focusBody, "box-shadow"), hostTokens)).toContain(
        "rgba(10, 14, 20, 0.9)",
      );
    }

    const climateBody = getRuleBody(camCss, ".cam-compare-climate");
    expect(climateBody).not.toMatch(/\bopacity\s*:/);
    const captionScrimOverWhite = compositeOver(
      evalCssColor("var(--kc-scrim-heavy)", hostTokens),
      WHITE_FRAME_RGB,
    );
    const climateText = compositeOver(
      evalCssColor(getLastPropertyValue(climateBody, "color"), hostTokens),
      captionScrimOverWhite,
    );
    expect(contrastRatio(climateText, captionScrimOverWhite)).toBeGreaterThanOrEqual(4.5);

    const dayBody = getRuleBody(camCss, ".cam-thumb-day");
    const dayBg = compositeOver(
      evalCssColor(getLastPropertyValue(dayBody, "background"), hostTokens),
      WHITE_FRAME_RGB,
    );
    expect(contrastRatio([255, 255, 255], dayBg)).toBeGreaterThanOrEqual(4.5);

    const starBody = getRuleBody(camCss, ".cam-thumb-star");
    const starBg = compositeOver(
      evalCssColor(getLastPropertyValue(starBody, "background"), hostTokens),
      WHITE_FRAME_RGB,
    );
    const starFg = compositeOver(
      evalCssColor(getLastPropertyValue(starBody, "color"), hostTokens),
      starBg,
    );
    expect(contrastRatio(starFg, starBg)).toBeGreaterThanOrEqual(3.0);
  });

  it("clears AA contrast on M3 header Diagnostics pill, thumbnail active/hover ring, and starred lightbox icon", () => {
    const diagHoverBg = getLastPropertyValue(
      getRuleBody(camCss, "button.cam-diag-link:hover:not(:disabled)"),
      "background",
    );
    const diagRestBg = getLastPropertyValue(getRuleBody(chipCss, ".kc-chip.is-ok"), "background");
    const diagDrillColor = getLastPropertyValue(
      getRuleBody(camCss, ".cam-diag-link .kc-drill-icon"),
      "color",
    );
    const thumbHoverBorder = getLastPropertyValue(
      getRuleBody(camCss, '.cam-thumb-btn:hover,\n  .cam-thumb-btn[aria-current="true"]'),
      "border-color",
    );
    const starColors = getPropertyValues(
      getRuleBody(camCss, ".cam-lb-star.is-starred ha-icon"),
      "color",
    );
    expect(starColors.length).toBe(2);
    expect(starColors[0]).not.toContain("color-mix(");
    expect(starColors[1]).toContain("color-mix(");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const tonalBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-tonal"], env),
        theme.cardBg,
      );

      for (const bgExpr of [diagRestBg, diagHoverBg]) {
        const pillBg = compositeOver(evalCssColor(bgExpr, env), theme.cardBg);
        const textRgb = compositeOver(evalCssColor("var(--primary-text-color)", env), pillBg);
        const iconRgb = compositeOver(evalCssColor(diagDrillColor, env), pillBg);
        expect(
          contrastRatio(textRgb, pillBg),
          `${theme.name} .cam-diag-link text`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(iconRgb, pillBg),
          `${theme.name} .cam-diag-link icon`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const borderRgb = compositeOver(evalCssColor(thumbHoverBorder, env), theme.cardBg);
      expect(contrastRatio(borderRgb, theme.cardBg)).toBeGreaterThanOrEqual(3.0);

      for (const starExpr of starColors) {
        const starRgb = compositeOver(evalCssColor(starExpr, env), tonalBg);
        expect(
          contrastRatio(starRgb, tonalBg),
          `${theme.name} .cam-lb-star.is-starred (${starExpr})`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("camera/styles.ts RTL logical properties, native control resets, symmetric pills, and 360px guards", () => {
  const camCss = stripCssComments(CAMERA_CARD_STYLES.cssText);

  it("uses logical directional properties exclusively and inherits RTL chevron mirroring", () => {
    expect(camCss).not.toMatch(
      /(?:^|[;{\s])(?:left|right|border-left|border-right|margin-left|margin-right|padding-left|padding-right)\s*:/m,
    );

    expect(
      getLastPropertyValue(getRuleBody(camCss, ".cam-overlay-top-right"), "inset-inline-end"),
    ).toBe("8px");
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-compare-caption"), "inset-inline")).toBe(
      "0",
    );
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-compare-caption"), "text-align")).toBe(
      "start",
    );
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-thumb-day"), "inset-inline-start")).toBe(
      "4px",
    );
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-thumb-star"), "inset-inline-end")).toBe(
      "3px",
    );

    const allCardCss = KrautControlCameraCard.styles.map((s) => s.cssText).join("\n");
    expect(allCardCss).toContain(':host(:dir(rtl)) .kc-drill-icon[icon="mdi:chevron-right"]');
    expect(allCardCss).toContain(":host(:dir(rtl)) .kc-lb-nav ha-icon");
  });

  it("resets UA typography on native button controls, enforces symmetric pill padding, and >= 24px / 40px coarse targets", () => {
    for (const sel of [".cam-toast-link", ".cam-thumb-btn"]) {
      const body = getRuleBody(camCss, sel);
      expect(getLastPropertyValue(body, "appearance"), `${sel} appearance`).toBe("none");
      expect(getLastPropertyValue(body, "box-sizing"), `${sel} box-sizing`).toBe("border-box");
      expect(getLastPropertyValue(body, "margin"), `${sel} margin`).toBe("0");
      expect(getLastPropertyValue(body, "font"), `${sel} font`).toBe("inherit");
    }

    const comparePaneBtn = getRuleBody(camCss, "button.cam-compare-pane");
    expect(getLastPropertyValue(comparePaneBtn, "appearance")).toBe("none");
    expect(getLastPropertyValue(comparePaneBtn, "font")).toBe("inherit");

    // Symmetric vertical pill padding across all card-local pill modifiers (zero +1px/-1px offset hacks).
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-diag-link"), "padding-block")).toBe(
      "4px",
    );
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-dark-badge"), "padding-block")).toBe(
      "4px",
    );
    expect(
      getLastPropertyValue(getRuleBody(camCss, "button.cam-overlay-pill"), "padding-block"),
    ).toBe("4px");
    expect(
      getLastPropertyValue(
        getRuleBody(camCss, ".cam-actions .kc-btn-tonal,\n  .cam-actions .kc-btn-secondary"),
        "padding-block",
      ),
    ).toBe("6px");

    // Touch target minimums >= 24px on all card-local interactive button controls.
    for (const [sel, minPx] of [
      [".cam-diag-link", 24],
      [".cam-stage-wrap .cam-fullscreen-btn", 24],
      ["button.cam-overlay-pill", 24],
      [".cam-actions .kc-btn-tonal,\n  .cam-actions .kc-btn-secondary", 24],
      [".cam-toast-link", 24],
    ] as const) {
      const h = Number.parseFloat(getLastPropertyValue(getRuleBody(camCss, sel), "min-height"));
      expect(h, `${sel} min-height`).toBeGreaterThanOrEqual(minPx);
    }

    // Coarse-pointer touch target floor >= 40px.
    const { matchedBlocks: coarseBlocks } = extractMediaBlocks(
      camCss,
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g,
    );
    expect(coarseBlocks.length).toBeGreaterThanOrEqual(1);
    expect(coarseBlocks.join("\n")).toContain("min-height: 40px");
  });

  it("enforces 360px zero-overflow and stage containment guards", () => {
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-meta-row"), "min-width")).toBe("0");
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-meta-info"), "overflow-wrap")).toBe(
      "anywhere",
    );
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-tab"), "min-width")).toBe("0");
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-tab-label"), "min-width")).toBe("0");
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-action-group"), "max-width")).toBe(
      "100%",
    );
    expect(
      getLastPropertyValue(getRuleBody(camCss, ".cam-action-group kc-tooltip"), "flex-shrink"),
    ).toBe("0");
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-overlay-top-right"), "max-width")).toBe(
      "calc(100% - 16px)",
    );
    expect(getLastPropertyValue(getRuleBody(camCss, ".cam-overlay-top-right"), "flex-wrap")).toBe(
      "wrap",
    );
  });
});
