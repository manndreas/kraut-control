/**
 * Regression & design-system invariant tests for `frontend/src/cards/field_guide/tabs/styles_targets.ts`.
 *
 * Covers CSS syntax & custom-property fallback integrity, WCAG 2.1 AA contrast
 * across HA Light, HA Core Light, HA Dark, and unthemed fallbacks (phase tables,
 * live chips, segmented toggles, SVG phase & VWC charts, VWC live dots, checklist,
 * and deviations callout), RTL logical properties & LTR chart coordinate locking,
 * `@container` breakpoint ordering, 360px mobile & 200% zoom reflow, >= 24px touch
 * targets, optical pill padding, Forced Colors Mode, and reduced-motion hygiene.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { FIELD_GUIDE_PRIMITIVE_STYLES } from "../src/cards/field_guide/styles_primitives.ts";
import { TARGETS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_targets.ts";
import { KC_CARD_CHROME_STYLES, KC_TOKENS } from "../src/styles/tokens.ts";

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
  {
    name: "Unthemed fallback",
    cardBg: [255, 255, 255],
    vars: {},
  },
];

const VWC_SERIES_COLORS: readonly { name: string; value: string }[] = [
  { name: "primary", value: "var(--primary-color, #03a9f4)" },
  { name: "purple", value: "#9c27b0" },
  { name: "pink", value: "#e91e63" },
  { name: "teal", value: "#009688" },
  { name: "deep-orange", value: "#ff5722" },
  { name: "indigo", value: "#3f51b5" },
];

const TARGETS_CSS = TARGETS_TAB_STYLES.cssText;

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

function extractAtRuleBlocks(
  cssText: string,
  headerRe: RegExp,
): { blocks: string[]; remainder: string } {
  const globalRe = headerRe.global ? headerRe : new RegExp(headerRe.source, `${headerRe.flags}g`);
  const blocks: string[] = [];
  let remainder = "";
  let cursor = 0;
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

function extractBorderColorExpr(borderShorthand: string): string {
  const match = /^\S+\s+\S+\s+(.+)$/.exec(borderShorthand.trim());
  expect(match, `Cannot parse border shorthand "${borderShorthand}"`).not.toBeNull();
  return match![1].trim();
}

const cleanCss = stripCssComments(TARGETS_CSS);
const hostTokens = extractCustomProps(KC_TOKENS.cssText, ":host");
const workspaceTokens = extractCustomProps(TARGETS_CSS, ".targets-workspace");
const combinedTokens = { ...hostTokens, ...workspaceTokens };

describe("field_guide/tabs/styles_targets.ts structural, fallback, and dead-class hygiene", () => {
  it("keeps balanced braces/parentheses, valid color-mix(in srgb, ...) syntax, and zero :host-context()", () => {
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
    expect(cleanCss).not.toContain(":host-context");
    expect(cleanCss).not.toContain("!important");

    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }
  });

  it("provides explicit fallbacks on every var() reference inside every color-mix() call", () => {
    const colorMixCalls = cleanCss.match(/color-mix\([^;{}]+/g) ?? [];
    expect(colorMixCalls.length).toBeGreaterThanOrEqual(4);
    for (const call of colorMixCalls) {
      for (const m of call.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`${m[1]} inside ${call} lacks a fallback value`);
      }
    }
  });

  it("avoids unmixed low-contrast HA tokens, unbacked --fg-muted/--fg-accent, sub-12px fonts, and malformed focus rings", () => {
    expect(cleanCss).not.toContain("--secondary-text-color");
    expect(cleanCss).not.toContain("--disabled-text-color");
    expect(cleanCss).not.toContain("--fg-muted");
    expect(cleanCss).not.toContain("--fg-accent");

    for (const rawDecl of cleanCss.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
      expect(decl, `Raw --warning-color outside color-mix(): ${decl}`).not.toContain(
        "--warning-color",
      );
    }

    for (const m of cleanCss.matchAll(/(?<![a-z-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      expect(
        val.startsWith("var(--kc-font-"),
        `Unexpected font-size "${val}" outside --kc-font-* scale`,
      ).toBe(true);
    }

    expect(cleanCss).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring/);
    const focusRule = getRuleBody(
      cleanCss,
      ".targets-chart-scroll:focus-visible,\n  .targets-table-wrap:focus-visible",
    );
    expect(getPropertyValue(focusRule, "outline")).toBe("var(--kc-focus-ring)");
    expect(getPropertyValue(focusRule, "outline-offset")).toBe("2px");
  });

  it("has zero duplicate top-level selectors and zero dead targets/vwc/phase-chart/deviation CSS classes", () => {
    const fgDir = path.resolve(import.meta.dirname, "../src/cards/field_guide");
    const targetSources = [
      path.join(fgDir, "tabs/targets.ts"),
      path.join(fgDir, "charts_targets.ts"),
      path.join(fgDir, "live.ts"),
      path.join(fgDir, "primitives.ts"),
    ]
      .map((p) => fs.readFileSync(p, "utf8"))
      .join("\n");

    for (const m of cleanCss.matchAll(
      /\.(targets-[a-z0-9-]+|target-[a-z0-9-]+|vwc-[a-z0-9-]+|phase-chart-[a-z0-9-]+|deviations?-[a-z0-9-]+)/g,
    )) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(targetSources), `Dead CSS class .${cls} in styles_targets.ts`).toBe(true);
    }

    const { remainder: withoutContainer } = extractAtRuleBlocks(cleanCss, /@container[^{]*\{/g);
    const { remainder: topLevel } = extractAtRuleBlocks(withoutContainer, /@media[^{]*\{/g);
    const seen = new Set<string>();
    for (const m of topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
    }
  });
});

describe("field_guide/tabs/styles_targets.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  it("clears >= 4.5:1 on muted and primary text across card, recessed, active rows, checklist, deviations, and SVG chart labels", () => {
    const thColor = getPropertyValue(getRuleBody(cleanCss, ".targets-table th"), "color");
    const subColor = getPropertyValue(getRuleBody(cleanCss, ".targets-val-sub"), "color");
    const akfColor = getPropertyValue(getRuleBody(cleanCss, ".targets-akf-note"), "color");
    const vwcTickColor = getPropertyValue(getRuleBody(cleanCss, ".vwc-tick"), "color");
    const svgMutedFill = getPropertyValue(
      getRuleBody(
        cleanCss,
        '.phase-chart-box .guide-svg-chart text[text-anchor="end"],\n  .phase-chart-box .guide-svg-chart text[font-weight="500"]',
      ),
      "fill",
    );
    const svgActiveFill = getPropertyValue(
      getRuleBody(cleanCss, '.phase-chart-box .guide-svg-chart text[font-weight="700"]'),
      "fill",
    );
    const activePillBg = getPropertyValue(
      getRuleBody(cleanCss, ".targets-active-pill"),
      "background",
    );
    const checkStepBg = getPropertyValue(
      getRuleBody(cleanCss, ".targets-check-step"),
      "background",
    );
    const checkActiveBg = getPropertyValue(
      getRuleBody(cleanCss, ".targets-checklist.is-active"),
      "background",
    );
    const devBoxBg = getPropertyValue(getRuleBody(cleanCss, ".deviations-box"), "background");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...combinedTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const rowActMobile = compositeOver(
        evalCssColor(
          "color-mix(in srgb, var(--primary-color, #03a9f4) 9%, var(--kc-surface-card, #fff))",
          env,
        ),
        card,
      );
      const rowActDesktopHover = compositeOver(
        evalCssColor("color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent)", env),
        card,
      );
      const chkBg = compositeOver(evalCssColor(checkActiveBg, env), card);
      const devBg = compositeOver(evalCssColor(devBoxBg, env), card);
      const pillBg = compositeOver(evalCssColor(activePillBg, env), card);
      const stepBg = compositeOver(evalCssColor(checkStepBg, env), card);

      const primaryInk = compositeOver(
        evalCssColor("var(--primary-text-color, #212121)", env),
        card,
      );

      for (const [label, colorExpr, bg] of [
        ["table th on card", thColor, card],
        ["val-sub on active row (mobile)", subColor, rowActMobile],
        ["val-sub on active row hover (desktop)", subColor, rowActDesktopHover],
        ["akf note on card", akfColor, card],
        ["vwc tick on card", vwcTickColor, card],
        ["muted text on recessed checklist", "var(--kc-text-muted)", recessed],
        ["muted text on active checklist", "var(--kc-text-muted)", chkBg],
        ["muted text on deviations box", "var(--kc-text-muted)", devBg],
        ["SVG muted ticks/labels on card", svgMutedFill, card],
        ["SVG active labels on card", svgActiveFill, card],
      ] as const) {
        const fg = compositeOver(evalCssColor(colorExpr, env), bg);
        expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(4.5);
      }

      for (const [label, bg] of [
        ["light pill on recessed", recessed],
        ["active pill", pillBg],
        ["checklist step badge", stepBg],
        ["deviations box", devBg],
      ] as const) {
        expect(
          contrastRatio(primaryInk, bg),
          `${theme.name}: primary text on ${label}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears >= 3.0:1 on section/warning/AKF/day-night icons, accent stripes, active inset rings, RH cap polyline, and VWC corridor strokes", () => {
    const extractRingColor = (body: string): string =>
      getPropertyValue(body, "box-shadow").replace(/^inset\s+0\s+0\s+0\s+[\d.]+px\s+/, "");

    const secIconColor = getPropertyValue(
      getRuleBody(cleanCss, ".targets-sec-head ha-icon"),
      "color",
    );
    const devIconColor = getPropertyValue(
      getRuleBody(cleanCss, ".targets-dev-head ha-icon"),
      "color",
    );
    const dayIconColor = getPropertyValue(
      getRuleBody(cleanCss, ".targets-temp-icon.is-day"),
      "color",
    );
    const nightIconColor = getPropertyValue(
      getRuleBody(cleanCss, ".targets-temp-icon.is-night"),
      "color",
    );
    const akfIconOpacity = Number.parseFloat(
      getPropertyValue(getRuleBody(cleanCss, ".targets-akf-note ha-icon"), "opacity"),
    );

    const activePillRing = extractRingColor(getRuleBody(cleanCss, ".targets-active-pill"));
    const checkRule = getRuleBody(cleanCss, ".targets-checklist.is-active");
    const checkStripeBorder = extractBorderColorExpr(
      getPropertyValue(checkRule, "border-inline-start"),
    );
    const checkActiveBg = getPropertyValue(checkRule, "background");
    const checkStepRing = extractRingColor(getRuleBody(cleanCss, ".targets-check-step"));

    const devRule = getRuleBody(cleanCss, ".deviations-box");
    const devStripeBorder = extractBorderColorExpr(
      getPropertyValue(devRule, "border-inline-start"),
    );
    const devBoxBg = getPropertyValue(devRule, "background");

    const rhCapStroke = getPropertyValue(
      getRuleBody(cleanCss, ".phase-chart-box .guide-svg-chart polyline"),
      "stroke",
    );
    const vegBarStroke = getPropertyValue(
      getRuleBody(cleanCss, ".vwc-track-svg rect:first-of-type"),
      "stroke",
    );
    const flowerBarStroke = getPropertyValue(
      getRuleBody(cleanCss, ".vwc-track-svg rect:last-of-type"),
      "stroke",
    );

    const mobile640 = extractAtRuleBlocks(
      cleanCss,
      /@container\s*\(\s*max-width:\s*640px\s*\)\s*\{/g,
    ).blocks[0];
    const mobileRowActiveRing = extractRingColor(
      getRuleBody(mobile640, ".targets-table tbody tr.row-active"),
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...combinedTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const rowAct = compositeOver(evalCssColor("var(--kc-active-fill)", env), card);
      const rowHover = compositeOver(
        evalCssColor("color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent)", env),
        card,
      );
      const chkBg = compositeOver(evalCssColor(checkActiveBg, env), card);
      const devBg = compositeOver(evalCssColor(devBoxBg, env), card);

      const mutedRgba = evalCssColor("var(--kc-text-muted)", env);
      const akfIconRgb = compositeOver(
        [mutedRgba[0], mutedRgba[1], mutedRgba[2], mutedRgba[3] * akfIconOpacity],
        card,
      );
      expect(
        contrastRatio(akfIconRgb, card),
        `${theme.name}: AKF info icon`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [label, expr, bg] of [
        ["section heading icon", secIconColor, card],
        ["deviations warning icon", devIconColor, devBg],
        ["day temperature sun icon on card", dayIconColor, card],
        ["day temperature sun icon on active row", dayIconColor, rowAct],
        ["night temperature moon icon on card", nightIconColor, card],
        ["night temperature moon icon on active row", nightIconColor, rowAct],
        ["active pill ring on card", activePillRing, card],
        ["active pill ring on row-active", activePillRing, rowAct],
        ["active pill ring on desktop row hover", activePillRing, rowHover],
        ["active checklist 3px stripe on card", checkStripeBorder, card],
        ["active checklist 3px stripe on tint", checkStripeBorder, chkBg],
        ["checklist step ring on recessed", checkStepRing, recessed],
        ["checklist step ring on active tint", checkStepRing, chkBg],
        ["deviations 3px stripe on card", devStripeBorder, card],
        ["deviations 3px stripe on tint", devStripeBorder, devBg],
        ["mobile active row inset ring", mobileRowActiveRing, card],
        ["phase chart RH max cap polyline", rhCapStroke, card],
        ["VWC veg corridor bar stroke", vegBarStroke, recessed],
        ["VWC flower corridor bar stroke", flowerBarStroke, recessed],
      ] as const) {
        const fg = compositeOver(evalCssColor(expr, env), bg);
        expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("clears >= 3.0:1 on .vwc-live-dot fill and outer halo across all 6 series colors and fallback in every theme", () => {
    const dotRule = getRuleBody(cleanCss, ".vwc-live-dot");
    const dotInkExpr = getPropertyValue(dotRule, "--vwc-dot-ink");
    expect(getPropertyValue(dotRule, "background")).toBe("var(--vwc-dot-ink)");
    expect(getPropertyValue(dotRule, "box-shadow")).toBe("0 0 0 1px var(--vwc-dot-ink)");

    for (const theme of HA_THEMES) {
      const baseEnv = { ...theme.vars, ...combinedTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", baseEnv), card);

      // Unset --dot-color fallback
      const fallbackDot = compositeOver(evalCssColor(dotInkExpr, baseEnv), card);
      expect(
        contrastRatio(fallbackDot, card),
        `${theme.name}: fallback dot vs card border`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(fallbackDot, recessed),
        `${theme.name}: fallback dot ring vs track`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const series of VWC_SERIES_COLORS) {
        const env = { ...baseEnv, "--dot-color": series.value };
        const dotRgb = compositeOver(evalCssColor(dotInkExpr, env), card);
        expect(
          contrastRatio(dotRgb, card),
          `${theme.name} [${series.name}]: dot fill vs card halo`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(dotRgb, recessed),
          `${theme.name} [${series.name}]: dot ring vs recessed track`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("field_guide/tabs/styles_targets.ts RTL, container queries, 360px/200% zoom, and touch targets", () => {
  it("uses logical directional properties everywhere and locks the LTR SVG track/axis coordinate space", () => {
    expect(cleanCss).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(cleanCss).not.toMatch(/(?:^|[;{\s])(?:left|right)\s*:/m);

    const tableCells = getRuleBody(cleanCss, ".targets-table th,\n  .targets-table td");
    expect(getPropertyValue(tableCells, "text-align")).toBe("start");
    expect(
      getPropertyValue(
        getRuleBody(cleanCss, ".targets-table th:first-child,\n  .targets-table td:first-child"),
        "padding-inline-start",
      ),
    ).toBe("6px");
    expect(
      getPropertyValue(
        getRuleBody(cleanCss, ".targets-table th:last-child,\n  .targets-table td:last-child"),
        "padding-inline-end",
      ),
    ).toBe("6px");

    expect(getPropertyValue(getRuleBody(cleanCss, ".vwc-row-label"), "text-align")).toBe("end");
    expect(getPropertyValue(getRuleBody(cleanCss, ".targets-live-chip"), "text-align")).toBe(
      "start",
    );
    expect(getPropertyValue(getRuleBody(cleanCss, ".targets-extra-item"), "text-align")).toBe(
      "start",
    );
    expect(getPropertyValue(getRuleBody(cleanCss, ".vwc-track-wrap"), "direction")).toBe("ltr");
    expect(getPropertyValue(getRuleBody(cleanCss, ".vwc-axis"), "direction")).toBe("ltr");

    const mobile640 = extractAtRuleBlocks(
      cleanCss,
      /@container\s*\(\s*max-width:\s*640px\s*\)\s*\{/g,
    ).blocks[0];
    expect(
      getPropertyValue(
        getRuleBody(mobile640, ".targets-phase-table td.targets-cell-light"),
        "inset-inline-end",
      ),
    ).toBe("4px");
    expect(
      getPropertyValue(
        getRuleBody(mobile640, ".targets-phase-table tbody tr.row-active td.targets-cell-light"),
        "inset-inline-end",
      ),
    ).toBe("10px");
    expect(
      getPropertyValue(
        getRuleBody(mobile640, ".targets-table td.targets-cell-metric::before"),
        "margin-inline-end",
      ),
    ).toBe("auto");

    const mobile520 = extractAtRuleBlocks(
      cleanCss,
      /@container\s*\(\s*max-width:\s*520px\s*\)\s*\{/g,
    ).blocks[0];
    expect(getPropertyValue(getRuleBody(mobile520, ".vwc-row-label"), "text-align")).toBe("start");
  });

  it("orders @container breakpoints strictly descending under ha-card inline-size containment", () => {
    expect(
      getPropertyValue(getRuleBody(KC_CARD_CHROME_STYLES.cssText, "ha-card"), "container-type"),
    ).toBe("inline-size");
    const widths = [...cleanCss.matchAll(/@container\s*\(\s*max-width:\s*(\d+)px\s*\)/g)].map((m) =>
      Number.parseInt(m[1], 10),
    );
    expect(widths).toEqual([640, 520, 340, 280]);
  });

  it("enforces >= 24px touch targets, optical pill padding, and 360px/200% zoom zero-overflow guards", () => {
    const segBtns = getRuleBody(
      cleanCss,
      ".targets-metric-seg .kc-seg-btn,\n  .targets-genetics-seg .kc-seg-btn",
    );
    expect(Number.parseFloat(getPropertyValue(segBtns, "min-width"))).toBeGreaterThanOrEqual(24);
    expect(Number.parseFloat(getPropertyValue(segBtns, "min-height"))).toBeGreaterThanOrEqual(24);

    const liveChip = getRuleBody(cleanCss, ".targets-live-chip");
    expect(Number.parseFloat(getPropertyValue(liveChip, "min-width"))).toBeGreaterThanOrEqual(24);
    expect(Number.parseFloat(getPropertyValue(liveChip, "min-height"))).toBeGreaterThanOrEqual(24);

    const checkSummary = getRuleBody(cleanCss, ".targets-check-summary");
    expect(Number.parseFloat(getPropertyValue(checkSummary, "min-height"))).toBeGreaterThanOrEqual(
      24,
    );

    // Symmetric Material 3 pill padding on .targets-light-pill, and .targets-active-pill defers padding to .kc-chip.
    const lightPill = getRuleBody(cleanCss, ".targets-light-pill");
    expect(getPropertyValue(lightPill, "padding-block")).toBe("3px");
    expect(getPropertyValue(lightPill, "padding-inline")).toBe("8px");
    expect(getRuleBody(cleanCss, ".targets-active-pill")).not.toMatch(/\bpadding/);
    expect(getPropertyValue(getRuleBody(cleanCss, ".targets-workspace"), "user-select")).toBe(
      "text",
    );

    // Relative zoom-safe sizing on VWC axis & checklist steps.
    const vwcAxis = getRuleBody(cleanCss, ".vwc-axis");
    expect(getPropertyValue(vwcAxis, "min-height")).toBe("1.35em");
    expect(vwcAxis).not.toMatch(/(?:^|;)\s*height\s*:/m);

    const checkStep = getRuleBody(cleanCss, ".targets-check-step");
    expect(getPropertyValue(checkStep, "min-width")).toBe("1.67em");
    expect(getPropertyValue(checkStep, "min-height")).toBe("1.67em");
    expect(checkStep).not.toMatch(/(?:^|;)\s*(?:width|height)\s*:/m);

    // Scroll containers guard against page scroll chaining and overflow.
    const chartScroll = getRuleBody(cleanCss, ".targets-chart-scroll");
    expect(getPropertyValue(chartScroll, "overflow-x")).toBe("auto");
    expect(getPropertyValue(chartScroll, "overscroll-behavior-x")).toBe("contain");
    expect(getPropertyValue(chartScroll, "max-width")).toBe("100%");

    const tableWrap = getRuleBody(cleanCss, ".targets-table-wrap");
    expect(getPropertyValue(tableWrap, "overscroll-behavior-x")).toBe("contain");
    expect(getPropertyValue(tableWrap, "max-width")).toBe("100%");

    // Mobile 640px: resets td:first-child/:last-child inline padding, scales name inset with em, and lets live pills wrap.
    const mobile640 = extractAtRuleBlocks(
      cleanCss,
      /@container\s*\(\s*max-width:\s*640px\s*\)\s*\{/g,
    ).blocks[0];
    expect(
      getPropertyValue(
        getRuleBody(mobile640, ".targets-table td:first-child,\n    .targets-table td:last-child"),
        "padding-inline",
      ),
    ).toBe("0");
    expect(
      getPropertyValue(
        getRuleBody(mobile640, ".targets-phase-table td.targets-cell-name"),
        "padding-inline-end",
      ),
    ).toBe("5.5em");
    const mobileLiveChip = getRuleBody(mobile640, ".targets-live-chip");
    expect(getPropertyValue(mobileLiveChip, "white-space")).toBe("normal");
    expect(getPropertyValue(mobileLiveChip, "flex-wrap")).toBe("wrap");
    expect(getPropertyValue(mobileLiveChip, "overflow-wrap")).toBe("anywhere");

    // Mobile 520px: VWC tracks use minmax(0, 1fr) and wrap row labels; phase chart scrolls at 500px min-width.
    const mobile520 = extractAtRuleBlocks(
      cleanCss,
      /@container\s*\(\s*max-width:\s*520px\s*\)\s*\{/g,
    ).blocks[0];
    expect(getPropertyValue(getRuleBody(mobile520, ".vwc-row"), "grid-template-columns")).toBe(
      "minmax(0, 1fr)",
    );
    expect(getPropertyValue(getRuleBody(mobile520, ".vwc-axis-row"), "grid-template-columns")).toBe(
      "minmax(0, 1fr)",
    );
    expect(getPropertyValue(getRuleBody(mobile520, ".vwc-row-label"), "flex-wrap")).toBe("wrap");
    expect(
      getPropertyValue(
        getRuleBody(mobile520, ".targets-chart-scroll .guide-svg-chart"),
        "min-width",
      ),
    ).toBe("500px");

    // 340px / 280px breakpoints prevent cramped 4-up metric buttons and 2-up German genetics labels at 360px & 200% zoom.
    const mobile340 = extractAtRuleBlocks(
      cleanCss,
      /@container\s*\(\s*max-width:\s*340px\s*\)\s*\{/g,
    ).blocks[0];
    expect(
      getPropertyValue(getRuleBody(mobile340, ".targets-metric-seg"), "grid-template-columns"),
    ).toBe("repeat(2, minmax(0, 1fr))");

    const mobile280 = extractAtRuleBlocks(
      cleanCss,
      /@container\s*\(\s*max-width:\s*280px\s*\)\s*\{/g,
    ).blocks[0];
    expect(
      getPropertyValue(getRuleBody(mobile280, ".targets-genetics-seg"), "grid-template-columns"),
    ).toBe("minmax(0, 1fr)");
  });
});

describe("field_guide/tabs/styles_targets.ts Forced Colors Mode and reduced-motion hygiene", () => {
  it("provides comprehensive system-color overrides in @media (forced-colors: active)", () => {
    const { blocks } = extractAtRuleBlocks(
      cleanCss,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    const fc = blocks[0];

    expect(fc).toContain(".targets-metric-seg .kc-seg-btn.is-active");
    expect(fc).toContain(".targets-genetics-seg .kc-seg-btn.is-active");
    expect(fc).toContain(".targets-chart-scroll:focus-visible");
    expect(fc).toContain(".targets-table-wrap:focus-visible");
    expect(fc).toContain(".targets-check-summary:focus-visible");
    expect(fc).toContain(".phase-chart-box .guide-svg-chart text");
    expect(fc).toContain(".phase-chart-box .guide-svg-chart polyline");
    expect(fc).toContain(".phase-chart-box .guide-svg-chart g rect");
    expect(fc).toContain(".targets-table tbody tr.row-active");
    expect(fc).toContain(".vwc-row.is-active");
    expect(fc).toContain(".vwc-track-wrap");
    expect(fc).toContain(".vwc-track-svg rect:first-of-type");
    expect(fc).toContain(".vwc-track-svg rect:last-of-type");
    expect(fc).toContain(".vwc-live-dot");
    expect(fc).toContain(".targets-checklist.is-active");
    expect(fc).toContain(".deviations-box");
    expect(fc).toContain("Highlight");
    expect(fc).toContain("CanvasText");
    expect(fc).toContain("Canvas");
    expect(fc).toContain("GrayText");
  });

  it("introduces zero unguarded transitions/animations and relies on Shadow-DOM reduced-motion from FIELD_GUIDE_PRIMITIVE_STYLES", () => {
    expect(cleanCss).not.toMatch(/\b(?:transition|animation)\s*:/);
    expect(cleanCss).not.toMatch(/\bscroll-behavior\s*:\s*smooth\b/);

    const primClean = stripCssComments(FIELD_GUIDE_PRIMITIVE_STYLES.cssText);
    const { blocks } = extractAtRuleBlocks(
      primClean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBeGreaterThanOrEqual(1);
    expect(blocks[0]).toContain("transition: none");
    expect(blocks[0]).toContain("animation: none");
    expect(blocks[0]).toContain("scroll-behavior: auto");
  });
});
