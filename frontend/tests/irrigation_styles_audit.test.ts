/**
 * Design-system, accessibility, contrast, RTL, and responsive layout invariant tests
 * for `frontend/src/cards/irrigation/styles.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { IRRIGATION_CARD_STYLES } from "../src/cards/irrigation/styles.ts";
import { KC_ALERT_STYLES, KC_TOKENS } from "../src/styles/tokens.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface HaThemePalette {
  name: string;
  vars: Record<string, string>;
  cardBg: Rgb;
}

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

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
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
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

function extractAtRuleBlock(cssText: string, headerPattern: RegExp): string {
  const clean = stripCssComments(cssText);
  const match = headerPattern.exec(clean);
  expect(match, `Missing at-rule matching ${headerPattern}`).not.toBeNull();
  const openBrace = (match!.index ?? 0) + match![0].length - 1;
  let depth = 0;
  for (let i = openBrace; i < clean.length; i += 1) {
    if (clean[i] === "{") depth += 1;
    else if (clean[i] === "}") {
      depth -= 1;
      if (depth === 0) return clean.slice(openBrace + 1, i);
    }
  }
  expect.fail(`Unclosed at-rule matching ${headerPattern}`);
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

const IRR_CSS = IRRIGATION_CARD_STYLES.cssText;

describe("irrigation/styles.ts structural, syntax, motion, and parity invariants", () => {
  it("keeps balanced braces/parens, valid color-mix(), no :host-context(), and valid focus outlines", () => {
    const clean = stripCssComments(IRR_CSS);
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
    expect(clean).not.toMatch(/\boutline\s*:\s*(?:none|0)\b/);
    expect(clean).not.toMatch(/\boutline\s*:\s*\d+px\s+solid\s+var\(--kc-focus-ring\)/);

    for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `invalid color-mix(${m[1]})`).toBe(true);
    }
  });

  it("declares fallbacks on every theme custom property inside color-mix()", () => {
    const clean = stripCssComments(IRR_CSS);
    for (const m of clean.matchAll(/color-mix\([^;{}]*var\((--[a-z0-9-]+)\)/g)) {
      expect.fail(`color-mix() reference var(${m[1]}) lacks a fallback value`);
    }
  });

  it("guards every CSS transition and animation with a selector-matched prefers-reduced-motion rule", () => {
    const clean = stripCssComments(IRR_CSS);
    const { reducedBlocks, remainder } = extractReducedMotionBlocks(clean);
    const reducedTransitionSelectors = new Set<string>();
    const reducedAnimationSelectors = new Set<string>();

    for (const inner of reducedBlocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        const sels = rm[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
        if (/\btransition\s*:\s*none\b/.test(rm[2])) {
          for (const s of sels) reducedTransitionSelectors.add(s);
        }
        if (/\banimation\s*:\s*none\b/.test(rm[2])) {
          for (const s of sels) reducedAnimationSelectors.add(s);
        }
      }
    }

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const sels = m[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
      if (/\btransition\s*:/.test(m[2])) {
        for (const sel of sels) {
          expect(
            reducedTransitionSelectors.has(sel),
            `Transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
      if (/\banimation\s*:/.test(m[2])) {
        for (const sel of sels) {
          expect(
            reducedAnimationSelectors.has(sel),
            `Animated selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
    }
  });

  it("contains zero dead .irr-* classes unreferenced by irrigation card templates", () => {
    const cardSrc = fs.readFileSync(
      path.join(REPO_ROOT, "frontend/src/cards/irrigation/irrigation-card.ts"),
      "utf8",
    );
    const zoneSrc = fs.readFileSync(
      path.join(REPO_ROOT, "frontend/src/cards/irrigation/render_zone.ts"),
      "utf8",
    );
    const templateSrc = `${cardSrc}\n${zoneSrc}`;
    const clean = stripCssComments(IRR_CSS);
    const cssClasses = new Set([...clean.matchAll(/\.(irr-[a-z0-9_-]+)/g)].map((m) => m[1]));
    expect(cssClasses.size).toBeGreaterThan(30);

    const dead = [...cssClasses].filter((cls) => !templateSrc.includes(cls));
    expect(dead).toEqual([]);
  });
});

describe("irrigation/styles.ts WCAG 2.1 AA contrast across HA Light, Core Light, and Dark", () => {
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 text contrast on hover, lockout hints, zone subtitles, advisor notes, and chips", () => {
    const vwcHoverColor = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-vwc-btn:hover:not(:disabled)"),
      "color",
    );
    const zoneSubColor = getPropertyValue(getRuleBody(IRR_CSS, ".irr-zone-sub"), "color");
    const lockoutHintColor = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-lockout-active-hint"),
      "color",
    );
    const alertErrBg = getPropertyValue(
      getRuleBody(KC_ALERT_STYLES.cssText, ".kc-alert.is-error"),
      "background",
    );
    const advBgExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-advisor-note"), "background");
    const advColorExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-advisor-note"), "color");
    const driftBgExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-chip.is-drift"), "background");
    const driftHoverBgExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-chip.is-drift:hover:not(:disabled)"),
      "background",
    );
    const driftArrowColorExpr = getPropertyValue(
      getRuleBody(
        IRR_CSS,
        ".irr-chip.is-drift ha-icon:first-child, .irr-chip.is-drift .irr-chip-arrow",
      ),
      "color",
    );
    const runningBgExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-water-btn.is-running"),
      "background",
    );
    const runningHoverBgExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-water-btn.is-running:hover:not(:disabled)"),
      "background",
    );
    const runningTextExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-water-btn.is-running"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const hoverBg = compositeOver(evalCssColor("var(--kc-hover-bg)", env), theme.cardBg);
      const errAlertBg = compositeOver(evalCssColor(alertErrBg, env), theme.cardBg);
      const advBg = compositeOver(evalCssColor(advBgExpr, env), theme.cardBg);
      const driftBg = compositeOver(evalCssColor(driftBgExpr, env), theme.cardBg);
      const driftHoverBg = compositeOver(evalCssColor(driftHoverBgExpr, env), theme.cardBg);
      const runBg = compositeOver(evalCssColor(runningBgExpr, env), theme.cardBg);
      const runHoverBg = compositeOver(evalCssColor(runningHoverBgExpr, env), theme.cardBg);

      expect(
        contrastRatio(compositeOver(evalCssColor(vwcHoverColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .irr-vwc-btn:hover text`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(zoneSubColor, env), hoverBg), hoverBg),
        `${theme.name}: .irr-zone-sub over --kc-hover-bg`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(lockoutHintColor, env), errAlertBg), errAlertBg),
        `${theme.name}: .irr-lockout-active-hint over .kc-alert.is-error`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(advColorExpr, env), advBg), advBg),
        `${theme.name}: .irr-advisor-note text`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(driftArrowColorExpr, env), driftBg), driftBg),
        `${theme.name}: .irr-chip.is-drift icon/arrow`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(
          compositeOver(evalCssColor(driftArrowColorExpr, env), driftHoverBg),
          driftHoverBg,
        ),
        `${theme.name}: .irr-chip.is-drift:hover icon/arrow`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(runningTextExpr, env), runBg), runBg),
        `${theme.name}: .irr-water-btn.is-running text`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(runningTextExpr, env), runHoverBg), runHoverBg),
        `${theme.name}: .irr-water-btn.is-running:hover text`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears >= 3.0:1 non-text contrast on drill icons, status badges, gauge needles, dots, and budget fills", () => {
    const drillRule = getRuleBody(
      IRR_CSS,
      `.irr-zone-ident:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-vwc-btn:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-budget-btn:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-chip:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon,
      .irr-water-btn.is-running:is(:hover, :focus-visible):not(:disabled) .irr-drill-icon`,
    );
    const drillColorExpr = getPropertyValue(drillRule, "color");
    expect(getPropertyValue(drillRule, "opacity")).toBe("1");

    const activeBadgeBg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-active"),
      "background",
    );
    const activeBadgeFg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-active"),
      "color",
    );
    const infoBadgeBg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-info"),
      "background",
    );
    const infoBadgeFg = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-status-badge.is-info"),
      "color",
    );

    const needleOkExpr = getPropertyValue(getRuleBody(IRR_CSS, ".irr-gauge-needle"), "background");
    const needleDryExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-needle.is-dry"),
      "background",
    );
    const needleWetExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-needle.is-wet"),
      "background",
    );
    const dryZoneExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-zone.is-dry"),
      "background",
    );
    const wetZoneExpr = getPropertyValue(
      getRuleBody(IRR_CSS, ".irr-gauge-zone.is-wet"),
      "background",
    );
    const gaugeHoverShadow = getPropertyValue(
      getRuleBody(IRR_CSS, "button.irr-gauge:hover .irr-gauge-track"),
      "box-shadow",
    );
    const gaugeHoverColorExpr = gaugeHoverShadow.replace(/^inset\s+0\s+0\s+0\s+1px\s+/, "");

    const dotSelectors = [
      ".irr-state-dot",
      ".irr-state-dot.is-ok",
      ".irr-state-dot.is-active",
      ".irr-state-dot.is-info",
      ".irr-state-dot.is-warn",
      ".irr-state-dot.is-error",
    ];
    const fillSelectors = [
      ".irr-budget-fill",
      ".irr-budget-fill.is-warn",
      ".irr-budget-fill.is-error",
    ];

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const hoverBg = compositeOver(evalCssColor("var(--kc-hover-bg)", env), theme.cardBg);
      const trackBg = compositeOver(evalCssColor("var(--kc-surface-subtle)", env), theme.cardBg);
      const barBg = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), theme.cardBg);
      const bandBg = compositeOver(
        evalCssColor("color-mix(in srgb, var(--success-color, #10b981) 36%, transparent)", env),
        trackBg,
      );
      const dryZoneBg = compositeOver(evalCssColor(dryZoneExpr, env), trackBg);
      const wetZoneBg = compositeOver(evalCssColor(wetZoneExpr, env), trackBg);

      expect(
        contrastRatio(compositeOver(evalCssColor(drillColorExpr, env), hoverBg), hoverBg),
        `${theme.name}: drill-icon hover over --kc-hover-bg`,
      ).toBeGreaterThanOrEqual(3.0);

      const actBg = compositeOver(evalCssColor(activeBadgeBg, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(activeBadgeFg, env), actBg), actBg),
        `${theme.name}: .irr-status-badge.is-active`,
      ).toBeGreaterThanOrEqual(3.0);

      const infBg = compositeOver(evalCssColor(infoBadgeBg, env), theme.cardBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(infoBadgeFg, env), infBg), infBg),
        `${theme.name}: .irr-status-badge.is-info`,
      ).toBeGreaterThanOrEqual(3.0);

      const nOk = compositeOver(evalCssColor(needleOkExpr, env), trackBg);
      expect(
        contrastRatio(nOk, trackBg),
        `${theme.name}: .irr-gauge-needle on track`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(nOk, bandBg),
        `${theme.name}: .irr-gauge-needle on band`,
      ).toBeGreaterThanOrEqual(3.0);

      const nDry = compositeOver(evalCssColor(needleDryExpr, env), trackBg);
      expect(
        contrastRatio(nDry, trackBg),
        `${theme.name}: .irr-gauge-needle.is-dry on track`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(nDry, dryZoneBg),
        `${theme.name}: .irr-gauge-needle.is-dry on dry zone`,
      ).toBeGreaterThanOrEqual(3.0);

      const nWet = compositeOver(evalCssColor(needleWetExpr, env), trackBg);
      expect(
        contrastRatio(nWet, trackBg),
        `${theme.name}: .irr-gauge-needle.is-wet on track`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(nWet, wetZoneBg),
        `${theme.name}: .irr-gauge-needle.is-wet on wet zone`,
      ).toBeGreaterThanOrEqual(3.0);

      expect(
        contrastRatio(compositeOver(evalCssColor(gaugeHoverColorExpr, env), trackBg), trackBg),
        `${theme.name}: button.irr-gauge:hover track ring`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const sel of dotSelectors) {
        const bgExpr = getPropertyValue(getRuleBody(IRR_CSS, sel), "background");
        expect(
          contrastRatio(compositeOver(evalCssColor(bgExpr, env), theme.cardBg), theme.cardBg),
          `${theme.name}: ${sel}`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const sel of fillSelectors) {
        const bgExpr = getPropertyValue(getRuleBody(IRR_CSS, sel), "background");
        expect(
          contrastRatio(compositeOver(evalCssColor(bgExpr, env), barBg), barBg),
          `${theme.name}: ${sel} on .irr-budget-bar`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("irrigation/styles.ts RTL, native controls, optical pills, touch targets, and responsive hygiene", () => {
  it("uses logical horizontal properties with zero physical left/right offsets or text-align", () => {
    const clean = stripCssComments(IRR_CSS);
    expect(clean).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    const zoneIdent = getRuleBody(IRR_CSS, ".irr-zone-ident");
    expect(zoneIdent).toContain("text-align: start");
    expect(zoneIdent).toContain("padding-inline: 0 4px");

    const vwcBtn = getRuleBody(IRR_CSS, ".irr-vwc-btn");
    expect(vwcBtn).toContain("padding-inline: 0 5px");

    const resetBtn = getRuleBody(IRR_CSS, ".irr-banner-reset");
    expect(resetBtn).toContain("margin-inline-start: auto");

    const narrowBlock = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*305px\s*\)\s*\{/,
    );
    expect(narrowBlock).toContain("margin-inline-start: auto");
  });

  it("resets typography and box metrics cleanly on every custom native button rule", () => {
    for (const sel of [".irr-zone-ident", ".irr-vwc-btn", ".irr-gauge", ".irr-budget-btn"]) {
      const body = getRuleBody(IRR_CSS, sel);
      expect(body, `${sel}: font: inherit`).toMatch(/\bfont\s*:\s*inherit\b/);
      expect(body, `${sel}: box-sizing: border-box`).toContain("box-sizing: border-box");
      expect(body, `${sel}: margin: 0`).toMatch(/\bmargin\s*:\s*0\b/);
    }
  });

  it("uses borderless tonal zone cards, lifted reservoir pills, hybrid advisor alerts, and optical padding-inline", () => {
    const zoneBody = getRuleBody(IRR_CSS, ".irr-zone");
    expect(zoneBody).toContain("border: none");
    expect(zoneBody).toContain("background: var(--kc-surface-tonal)");

    const advisorBody = getRuleBody(IRR_CSS, ".irr-advisor-note");
    expect(advisorBody).toContain("border: none");
    expect(advisorBody).toContain("border-inline-start: 3px solid var(--kc-info-accent)");
    expect(advisorBody).toContain("background: var(--kc-tint-info)");

    const chipBody = getRuleBody(IRR_CSS, ".irr-chip");
    expect(chipBody).toContain("padding-inline: 10px");
    expect(chipBody).toContain("background: var(--kc-surface-card)");
    expect(chipBody).not.toMatch(/\bpadding\s*:/);
    expect(chipBody).not.toContain("border-radius:");

    const waterBtnBody = getRuleBody(IRR_CSS, ".irr-water-btn");
    expect(waterBtnBody).toContain("padding-inline: 12px");
    expect(waterBtnBody).not.toMatch(/\bpadding\s*:/);

    const confirmBtnBody = getRuleBody(IRR_CSS, ".irr-confirm-actions .kc-btn-tonal");
    expect(confirmBtnBody).toContain("padding-inline: 12px");
    expect(confirmBtnBody).not.toMatch(/\bpadding\s*:/);
  });

  it("enforces >= 12px readable font floor and >= 24px touch targets on custom interactive controls", () => {
    const clean = stripCssComments(IRR_CSS);
    for (const m of clean.matchAll(/(?<!-)\bfont-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1]), `font-size below 12px: ${m[0]}`).toBeGreaterThanOrEqual(12);
    }

    const expectedMinHeights: ReadonlyArray<readonly [string, number]> = [
      [".irr-zone-ident", 40],
      [".irr-vwc-btn", 28],
      ["button.irr-gauge", 24],
      [".irr-budget-btn", 28],
      [".irr-chip", 28],
    ];
    for (const [sel, floor] of expectedMinHeights) {
      const val = getPropertyValue(getRuleBody(IRR_CSS, sel), "min-height");
      expect(Number.parseFloat(val), `${sel} min-height`).toBeGreaterThanOrEqual(floor);
    }
  });

  it("orders @container breakpoints descending, removes redundant rules, and guards Forced Colors Mode", () => {
    const clean = stripCssComments(IRR_CSS);
    const widths = [...clean.matchAll(/@container\s*\(\s*max-width\s*:\s*(\d+)px\s*\)/g)].map((m) =>
      Number.parseInt(m[1], 10),
    );
    expect(widths).toEqual([340, 320, 305]);

    const block340 = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*340px\s*\)\s*\{/,
    );
    expect(block340).not.toContain(".irr-zone-head");

    const block320 = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*320px\s*\)\s*\{/,
    );
    const stackedVwcHead = getRuleBody(block320, ".irr-vwc-head");
    expect(Number.parseFloat(getPropertyValue(stackedVwcHead, "gap"))).toBeGreaterThanOrEqual(6);
    expect(getRuleBody(block320, ".irr-state-label")).toContain("overflow-wrap: anywhere");

    const block305 = extractAtRuleBlock(
      IRR_CSS,
      /@container\s*\(\s*max-width\s*:\s*305px\s*\)\s*\{/,
    );
    expect(block305).not.toContain(".is-pulsing");
    expect(getRuleBody(block305, ".irr-zone-ident")).toContain("flex-basis:");

    const coarseBlock = extractAtRuleBlock(IRR_CSS, /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/);
    expect(coarseBlock).toContain(".irr-water-btn");
    expect(coarseBlock).toContain(".irr-banner-reset");
    expect(coarseBlock).toContain("min-height: 44px");

    const forcedColors = extractAtRuleBlock(
      IRR_CSS,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/,
    );
    expect(forcedColors).toContain(".irr-zone");
    expect(forcedColors).toContain(".irr-advisor-note");
    expect(forcedColors).toContain(".irr-status-badge.is-active");
    expect(forcedColors).toContain(".irr-budget-bar");
    expect(forcedColors).toContain(".irr-gauge-needle");
  });
});
