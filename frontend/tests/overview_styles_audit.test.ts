/**
 * CSS design-system, accessibility, contrast, RTL, and reduced-motion invariants
 * for `frontend/src/cards/overview/styles.ts`.
 */

import { describe, expect, it } from "vitest";

import { KrautControlOverviewCard } from "../src/cards/overview/overview-card.ts";
import { OVERVIEW_CARD_STYLES } from "../src/cards/overview/styles.ts";
import { KC_STATUS_TONE_STYLES, KC_TOKENS } from "../src/styles/tokens.ts";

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

function stripCssComments(cssText: string): string {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, "");
}

function normalizeSelector(sel: string): string {
  return sel.trim().replace(/\s+/g, " ");
}

function getRuleBody(cssText: string, selector: string): string {
  const clean = stripCssComments(cssText);
  const target = normalizeSelector(selector);
  for (const m of clean.matchAll(/(?:^|[}\n])([^{}@]+)\{([^{}]*)\}/g)) {
    const rawSels = m[1].split(",").map(normalizeSelector);
    if (rawSels.includes(target) || normalizeSelector(m[1]) === target) {
      return m[2];
    }
  }
  expect.fail(`Missing CSS rule for selector "${selector}"`);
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

function extractCustomProps(ruleBody: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of ruleBody.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

function extractAtBlocks(
  cssText: string,
  headerRe: RegExp,
): { matchedBlocks: string[]; remainder: string } {
  const matchedBlocks: string[] = [];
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
    expect(closeBrace).toBeGreaterThan(openBrace);
    remainder += cssText.slice(cursor, start);
    matchedBlocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { matchedBlocks, remainder };
}

function buildThemeEnv(theme: ThemePalette): Record<string, string> {
  const kcTokens = extractCustomProps(getRuleBody(KC_TOKENS.cssText, ":host"));
  const ovTokens = extractCustomProps(getRuleBody(OVERVIEW_CARD_STYLES.cssText, "ha-card"));
  return { ...theme.vars, ...kcTokens, ...ovTokens };
}

describe("overview/styles.ts structural, typography, and modern Web Component guards", () => {
  const rawCss = OVERVIEW_CARD_STYLES.cssText;
  const cleanCss = stripCssComments(rawCss);

  it("loads KC_TOKENS first on KrautControlOverviewCard and keeps balanced valid syntax", () => {
    expect(Array.isArray(KrautControlOverviewCard.styles)).toBe(true);
    expect((KrautControlOverviewCard.styles as readonly unknown[])[0]).toBe(KC_TOKENS);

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

    for (const m of cleanCss.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,")).toBe(true);
    }
  });

  it("forbids :host-context(), invalid focus-ring shorthands, raw low-contrast accents, and nested 3px stripes", () => {
    expect(cleanCss).not.toContain(":host-context(");
    expect(cleanCss).not.toMatch(/outline\s*:\s*[^;]*\d+px[^;]*var\(--kc-focus-ring\)/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring\)/);
    expect(cleanCss).not.toMatch(/border-(?:inline-start|left)(?:-width)?\s*:\s*3px\b/);
    expect(cleanCss).not.toMatch(/var\(--disabled-text-color\b/);
    expect(cleanCss).not.toMatch(/var\(--secondary-text-color\b/);
    expect(cleanCss).not.toMatch(/(?:border-color|color)\s*:\s*var\(--primary-color\b/);
    expect(cleanCss).not.toMatch(/(?:border-color|color)\s*:\s*var\(--warning-color\b/);
  });

  it("provides fallbacks for every var() inside color-mix() so unthemed renders stay valid", () => {
    const colorMixRe = /color-mix\(/g;
    for (const m of cleanCss.matchAll(colorMixRe)) {
      const start = m.index ?? 0;
      let depth = 0;
      let end = -1;
      for (let i = start; i < cleanCss.length; i += 1) {
        if (cleanCss[i] === "(") depth += 1;
        else if (cleanCss[i] === ")") {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      expect(end).toBeGreaterThan(start);
      const expr = cleanCss.slice(start, end + 1);
      for (const vm of expr.matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/g)) {
        expect.fail(`Missing fallback for ${vm[1]} inside ${expr}`);
      }
    }
  });

  it("sets font: inherit and box-sizing: border-box on native <button> controls and enforces >= 12px text & >= 24px targets", () => {
    for (const sel of [
      ".ov-head-btn",
      ".ov-alert-main",
      ".ov-status-btn",
      ".ov-meta-btn",
      ".ov-camera-btn",
      ".ov-camera-unavail",
    ]) {
      const body = getRuleBody(rawCss, sel);
      expect(body, `${sel} must inherit font`).toMatch(/(?:^|;)\s*font\s*:\s*inherit\b/m);
      expect(body, `${sel} must use border-box`).toContain("box-sizing: border-box");
    }

    for (const [sel, minPx] of [
      [".ov-head-btn", 44],
      [".ov-alert-main", 32],
      [".ov-status-btn", 36],
      ["button.ov-chip", 28],
      [".ov-meta-btn", 28],
      [".ov-camera-unavail", 52],
    ] as const) {
      const val = getPropertyValue(getRuleBody(rawCss, sel), "min-height");
      const px = Number.parseFloat(val);
      expect(px, `${sel} min-height`).toBeGreaterThanOrEqual(minPx);
    }

    // Preserve optical pill padding on button.ov-chip (5px top / 3px bottom, logical padding-inline).
    const chipBtnBody = getRuleBody(rawCss, "button.ov-chip");
    expect(getPropertyValue(chipBtnBody, "padding-block")).toBe("5px 3px");
    expect(getPropertyValue(chipBtnBody, "padding-inline")).toBe("10px");

    // Enforce >= 12px font-size floor across every explicit font-size declaration.
    for (const m of cleanCss.matchAll(/font-size\s*:\s*([^;]+);/g)) {
      const v = m[1].trim();
      if (v.endsWith("px")) {
        expect(Number.parseFloat(v), `font-size: ${v}`).toBeGreaterThanOrEqual(12);
      } else if (v.endsWith("rem")) {
        expect(Number.parseFloat(v) * 16, `font-size: ${v}`).toBeGreaterThanOrEqual(12);
      } else {
        expect(v).toMatch(/^var\(--kc-(?:font-(?:xs|s|m|l|subhead)|card-title-size)/);
      }
    }
  });
});

describe("overview/styles.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed fallbacks", () => {
  const rawCss = OVERVIEW_CARD_STYLES.cssText;

  it("clears >= 3.0:1 for all semantic accents, mode icons, status circles, and hover borders", () => {
    const modeRules = [
      ".ov-mode-pill.mode-autopilot ha-icon",
      ".ov-mode-pill.mode-manual ha-icon",
      ".ov-mode-pill.mode-advisor ha-icon",
      ".ov-mode-pill.mode-standby ha-icon",
    ] as const;

    const statusIconBody = getRuleBody(rawCss, ".ov-status-icon");
    const statusIconColorExpr = getPropertyValue(statusIconBody, "color");
    const statusIconBgExpr = getPropertyValue(statusIconBody, "background");
    const statusTones = ["green", "blue", "orange", "red", "cyan"] as const;

    const camBtnHoverBorder = getPropertyValue(
      getRuleBody(rawCss, ".ov-camera-btn:hover:not(:disabled)"),
      "border-color",
    );
    const camUnavailHoverBorder = getPropertyValue(
      getRuleBody(rawCss, ".ov-camera-unavail:hover:not(:disabled)"),
      "border-color",
    );
    const moreHoverBorder = getPropertyValue(
      getRuleBody(rawCss, ".kc-chip.ov-alert-more:hover:not(:disabled)"),
      "border-color",
    );
    const kpiCeilBg = getPropertyValue(
      getRuleBody(rawCss, ".ov-kpi.is-above_ceiling"),
      "background",
    );
    const kpiCeilTargetColor = getPropertyValue(
      getRuleBody(rawCss, ".ov-kpi.is-above_ceiling .ov-kpi-target"),
      "color",
    );
    const lightDarkIconColor = getPropertyValue(
      getRuleBody(rawCss, ".ov-meta-light.is-dark ha-icon:not(.ov-drill-icon)"),
      "color",
    );
    const dryingHoldIconColor = getPropertyValue(
      getRuleBody(rawCss, ".ov-meta-drying.is-holding ha-icon:not(.ov-drill-icon)"),
      "color",
    );

    for (const theme of THEMES) {
      const env = buildThemeEnv(theme);
      const recessedBg = compositeOver(evalCssColor("var(--ov-surface-kpi)", env), theme.cardBg);

      for (const accentVar of [
        "--ov-accent-primary",
        "--ov-accent-ok",
        "--ov-accent-info",
        "--ov-accent-warn",
        "--ov-accent-error",
      ]) {
        const fg = compositeOver(evalCssColor(`var(${accentVar})`, env), recessedBg);
        expect(
          contrastRatio(fg, recessedBg),
          `${theme.name}: ${accentVar} on --ov-surface-kpi`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const modeSel of modeRules) {
        const colorExpr = getPropertyValue(getRuleBody(rawCss, modeSel), "color");
        const fg = compositeOver(evalCssColor(colorExpr, env), recessedBg);
        expect(contrastRatio(fg, recessedBg), `${theme.name}: ${modeSel}`).toBeGreaterThanOrEqual(
          3.0,
        );
      }

      for (const tone of statusTones) {
        const toneAccent = getPropertyValue(
          getRuleBody(KC_STATUS_TONE_STYLES.cssText, `ha-card.state-tone-${tone}`),
          "--kc-state-accent",
        );
        const toneEnv = { ...env, "--kc-state-accent": toneAccent };
        const circleBg = compositeOver(evalCssColor(statusIconBgExpr, toneEnv), theme.cardBg);
        const iconFg = compositeOver(evalCssColor(statusIconColorExpr, toneEnv), circleBg);
        expect(
          contrastRatio(iconFg, circleBg),
          `${theme.name}: state-tone-${tone} .ov-status-icon`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const [tone, overrideSel] of [
        ["amber", "ha-card.state-tone-amber .ov-status-icon"],
        ["grey", "ha-card.state-tone-grey .ov-status-icon"],
      ] as const) {
        const toneAccent = getPropertyValue(
          getRuleBody(KC_STATUS_TONE_STYLES.cssText, `ha-card.state-tone-${tone}`),
          "--kc-state-accent",
        );
        const toneEnv = { ...env, "--kc-state-accent": toneAccent };
        const circleBg = compositeOver(evalCssColor(statusIconBgExpr, toneEnv), theme.cardBg);
        const overrideColor = getPropertyValue(getRuleBody(rawCss, overrideSel), "color");
        const iconFg = compositeOver(evalCssColor(overrideColor, toneEnv), circleBg);
        expect(
          contrastRatio(iconFg, circleBg),
          `${theme.name}: ${overrideSel}`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      // Verify .ov-status-icon fallback when neither --kc-state-accent nor --kc-status-accent is set.
      const fallbackCircleBg = compositeOver(evalCssColor(statusIconBgExpr, env), theme.cardBg);
      const fallbackIconFg = compositeOver(
        evalCssColor(statusIconColorExpr, env),
        fallbackCircleBg,
      );
      expect(
        contrastRatio(fallbackIconFg, fallbackCircleBg),
        `${theme.name}: .ov-status-icon fallback`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [label, borderExpr] of [
        [".ov-camera-btn:hover border", camBtnHoverBorder],
        [".ov-camera-unavail:hover border", camUnavailHoverBorder],
      ] as const) {
        const borderRgb = compositeOver(evalCssColor(borderExpr, env), theme.cardBg);
        expect(
          contrastRatio(borderRgb, theme.cardBg),
          `${theme.name}: ${label}`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const sev of ["sev-error", "sev-warning", "sev-info"] as const) {
        const sevIconVar = getPropertyValue(
          getRuleBody(rawCss, `.ov-alert-wrap.${sev}`),
          "--kc-alert-icon-color",
        );
        const sevEnv = { ...env, "--kc-alert-icon-color": sevIconVar };
        const borderRgb = compositeOver(evalCssColor(moreHoverBorder, sevEnv), theme.cardBg);
        expect(
          contrastRatio(borderRgb, theme.cardBg),
          `${theme.name}: .kc-chip.ov-alert-more:hover (${sev})`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      // Hard-ceiling KPI target text clears >= 4.5:1 on its tinted tile.
      const ceilBg = compositeOver(evalCssColor(kpiCeilBg, env), theme.cardBg);
      const ceilFg = compositeOver(evalCssColor(kpiCeilTargetColor, env), ceilBg);
      expect(
        contrastRatio(ceilFg, ceilBg),
        `${theme.name}: .ov-kpi.is-above_ceiling .ov-kpi-target`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const [label, iconExpr] of [
        [".ov-meta-light.is-dark icon", lightDarkIconColor],
        [".ov-meta-drying.is-holding icon", dryingHoldIconColor],
      ] as const) {
        const iconRgb = compositeOver(evalCssColor(iconExpr, env), theme.cardBg);
        expect(
          contrastRatio(iconRgb, theme.cardBg),
          `${theme.name}: ${label}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("enforces Appendix A dark-stage scrim on camera overlays and preserves .kc-chip.ov-alert-more specificity", () => {
    for (const sel of [".ov-camera-pill", ".ov-camera-badge"]) {
      const body = getRuleBody(rawCss, sel);
      const bg = evalCssColor(getPropertyValue(body, "background"), {});
      const fg = evalCssColor(getPropertyValue(body, "color"), {});
      expect(bg[3], `${sel} scrim alpha`).toBeGreaterThanOrEqual(0.78);
      expect(bg[3], `${sel} scrim alpha`).toBeLessThanOrEqual(0.92);
      for (const stage of [[255, 255, 255] as Rgb, [0, 0, 0] as Rgb]) {
        const surface = compositeOver(bg, stage);
        const text = compositeOver(fg, surface);
        expect(
          contrastRatio(text, surface),
          `${sel} over rgb(${stage.join(",")})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }

    // .kc-chip.ov-alert-more matches .kc-chip.is-filter (0,2,0) so primary text color & weight win.
    const moreBody = getRuleBody(rawCss, ".kc-chip.ov-alert-more");
    expect(getPropertyValue(moreBody, "color")).toBe("var(--primary-text-color)");
    expect(getPropertyValue(moreBody, "font-weight")).toBe("600");

    // Do not downgrade resting affordance/drill opacity below tokens.ts's 0.85 contrast floor.
    expect(getRuleBody(rawCss, ".ov-alert-affordance")).not.toMatch(/\bopacity\s*:/);
    expect(getRuleBody(rawCss, ".ov-drill-icon")).not.toMatch(/\bopacity\s*:/);
  });
});

describe("overview/styles.ts RTL logical properties, reduced motion, and 360px layout guards", () => {
  const rawCss = OVERVIEW_CARD_STYLES.cssText;
  const cleanCss = stripCssComments(rawCss);

  it("uses logical directional properties and mirrors directional icons & hover nudge in RTL", () => {
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(cleanCss).not.toMatch(/\b(?:margin|padding)-(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/(?:^|;|\{)\s*(?:left|right)\s*:/m);

    expect(getPropertyValue(getRuleBody(rawCss, ".ov-camera-badge"), "inset-inline-end")).toBe(
      "8px",
    );
    expect(getPropertyValue(getRuleBody(rawCss, ".ov-camera-pill"), "inset-inline-start")).toBe(
      "8px",
    );
    expect(getPropertyValue(getRuleBody(rawCss, ".ov-meta-stability"), "margin-inline-start")).toBe(
      "auto",
    );
    expect(
      getPropertyValue(getRuleBody(rawCss, ".ov-status-btn .ov-drill-icon"), "margin-inline-start"),
    ).toBe("5px");

    // Mirror every directional chevron in RTL via independent `scale: -1 1`.
    for (const sel of [
      ':host(:dir(rtl)) .ov-alert-affordance[icon="mdi:chevron-right"]',
      ":host(:dir(rtl)) .ov-chevron:not(.is-more-info)",
      ':host(:dir(rtl)) .ov-camera-badge ha-icon[icon="mdi:chevron-right"]',
    ]) {
      expect(getPropertyValue(getRuleBody(rawCss, sel), "scale")).toBe("-1 1");
    }

    expect(
      getPropertyValue(
        getRuleBody(rawCss, ".ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info)"),
        "translate",
      ),
    ).toBe("2px 0");
    expect(
      getPropertyValue(
        getRuleBody(
          rawCss,
          ":host(:dir(rtl)) .ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info)",
        ),
        "translate",
      ),
    ).toBe("-2px 0");
  });

  it("matches every transition and hover transform/translate at equal specificity under prefers-reduced-motion", () => {
    const { matchedBlocks, remainder } = extractAtBlocks(
      cleanCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(matchedBlocks.length).toBe(1);

    const reducedTransitions = new Set<string>();
    const reducedTranslate = new Set<string>();
    const reducedTransform = new Set<string>();
    for (const rm of matchedBlocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const sels = rm[1].split(",").map(normalizeSelector);
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransitions.add(s);
      }
      if (/\btranslate\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTranslate.add(s);
      }
      if (/\btransform\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransform.add(s);
      }
    }

    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const sels = m[1].split(",").map(normalizeSelector);
      if (/\b(?:transition|animation)\s*:/.test(m[2])) {
        for (const s of sels) {
          expect(
            reducedTransitions.has(s),
            `Animated/transitioned selector "${s}" missing from prefers-reduced-motion`,
          ).toBe(true);
        }
      }
      if (/\btranslate\s*:/.test(m[2])) {
        for (const s of sels) {
          expect(
            reducedTranslate.has(s),
            `Translated selector "${s}" missing translate: none in prefers-reduced-motion`,
          ).toBe(true);
        }
      }
      if (/\btransform\s*:/.test(m[2]) && sels.some((s) => s.includes(":hover"))) {
        for (const s of sels) {
          expect(
            reducedTransform.has(s),
            `Hover-transformed selector "${s}" missing transform: none in prefers-reduced-motion`,
          ).toBe(true);
        }
      }
    }
  });

  it("prevents camera pill/badge collision and preserves 360px container & toned KPI hover contracts", () => {
    expect(
      getPropertyValue(
        getRuleBody(rawCss, ".ov-camera-btn:has(.ov-camera-badge) .ov-camera-pill"),
        "max-width",
      ),
    ).toBe("calc(100% - 48px)");
    const pillSpan = getRuleBody(rawCss, ".ov-camera-pill > span");
    expect(getPropertyValue(pillSpan, "text-overflow")).toBe("ellipsis");
    expect(getPropertyValue(pillSpan, "white-space")).toBe("nowrap");

    expect(getPropertyValue(getRuleBody(rawCss, ":host"), "container-type")).toBe("inline-size");
    expect(getPropertyValue(getRuleBody(rawCss, "ha-card"), "container-type")).toBe("normal");
    expect(cleanCss).toContain("@container (max-width: 420px)");
    expect(cleanCss).toContain("@container (max-width: 360px)");

    // Keep toned KPI selectors at (0,2,0) so they override neutral .kc-kpi-tile hover tint.
    for (const sel of [".ov-kpi.is-below", ".ov-kpi.is-above", ".ov-kpi.is-above_ceiling"]) {
      expect(getPropertyValue(getRuleBody(rawCss, sel), "background")).toContain("color-mix(");
    }
  });
});
