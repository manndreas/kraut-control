/**
 * Design-system, accessibility, contrast, RTL, and container-query regression
 * tests for `frontend/src/cards/status/styles.ts`.
 */

import { describe, expect, it } from "vitest";

import { KrautControlStatusCard } from "../src/cards/status/status-card.ts";
import { STATUS_CARD_STYLES } from "../src/cards/status/styles.ts";
import { KC_STATUS_TONE_STYLES, KC_TOKENS } from "../src/styles/tokens.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface ThemeFixture {
  name: string;
  cardBg: Rgb;
  vars: Record<string, string>;
}

const THEMES: readonly ThemeFixture[] = [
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
    name: "Unthemed fallback",
    cardBg: [255, 255, 255],
    vars: {},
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

function extractBalancedCalls(cssText: string, fnName: string): string[] {
  const results: string[] = [];
  const token = `${fnName}(`;
  let cursor = 0;
  while (cursor < cssText.length) {
    const idx = cssText.indexOf(token, cursor);
    if (idx === -1) break;
    let depth = 0;
    let end = -1;
    for (let i = idx + fnName.length; i < cssText.length; i += 1) {
      if (cssText[i] === "(") depth += 1;
      else if (cssText[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    expect(end, `Unclosed ${fnName}() call`).toBeGreaterThan(idx);
    results.push(cssText.slice(idx, end + 1));
    cursor = end + 1;
  }
  return results;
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
    const parts = splitTopLevelCommas(out.slice(idx + 4, end));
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

function extractHostTokens(): Record<string, string> {
  const hostBody = getRuleBody(KC_TOKENS.cssText, ":host");
  const out: Record<string, string> = {};
  for (const m of hostBody.matchAll(/(--kc-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

function extractAtBlocks(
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
    expect(closeBrace, `Unclosed at-rule block starting at ${start}`).toBeGreaterThan(openBrace);
    remainder += cssText.slice(cursor, start);
    blocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { blocks, remainder };
}

describe("status/styles.ts structural, Modern Web Guidance, and reduced-motion integrity", () => {
  const cleanCss = stripCssComments(STATUS_CARD_STYLES.cssText);

  it("maintains balanced braces/parentheses, zero :host-context(), and valid focus-ring usage", () => {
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
    expect(cleanCss).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring/);
    expect(cleanCss).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring/);
    // Material 3 redesign retires outer 3px ha-card::before stripes on status-card.
    expect(Array.isArray(KrautControlStatusCard.styles)).toBe(true);
    expect(KrautControlStatusCard.styles as readonly unknown[]).not.toContain(
      KC_STATUS_TONE_STYLES,
    );
    expect(cleanCss).not.toContain("ha-card::before");
    expect(cleanCss).toContain("@media (forced-colors: active)");
  });

  it("provides concrete fallbacks on every color-mix() call so unthemed rendering never drops colors", () => {
    const hostTokens = extractHostTokens();
    const mixes = extractBalancedCalls(cleanCss, "color-mix");
    expect(mixes.length).toBeGreaterThanOrEqual(8);

    for (const rawMix of mixes) {
      const mix = rawMix.replace(/\s+/g, " ");
      expect(mix.startsWith("color-mix( in srgb,") || mix.startsWith("color-mix(in srgb,")).toBe(
        true,
      );
      // Every color-mix() must resolve cleanly even when zero HA theme variables are defined.
      const resolved = evalCssColor(mix, hostTokens);
      expect(resolved.every(Number.isFinite)).toBe(true);
      // Every var() inside color-mix() must carry an explicit fallback value.
      for (const varCall of extractBalancedCalls(mix, "var")) {
        const parts = splitTopLevelCommas(varCall.slice(4, -1));
        expect(
          parts.length,
          `${varCall} inside ${mix} is missing a fallback value`,
        ).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("matches @media (prefers-reduced-motion: reduce) 1:1 with transitioned/animated selectors", () => {
    const { blocks, remainder } = extractAtBlocks(
      cleanCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);

    const reducedSelectors = new Set<string>();
    for (const inner of blocks) {
      for (const rm of inner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
        if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
          for (const s of rm[1].split(",")) {
            reducedSelectors.add(s.trim().replace(/\s+/g, " "));
          }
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

    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });
});

describe("status/styles.ts tile-adjacent geometry, container queries, typography, and RTL", () => {
  const rawCss = STATUS_CARD_STYLES.cssText;
  const cleanCss = stripCssComments(rawCss);

  it("defines container-type: inline-size on :host so @container (max-width: 400px) applies to ha-card", () => {
    const hostBody = getRuleBody(rawCss, ":host");
    expect(getPropertyValue(hostBody, "container-type")).toBe("inline-size");

    const cardBody = getRuleBody(rawCss, "ha-card");
    expect(getPropertyValue(cardBody, "container-type")).toBe("normal");
    expect(getPropertyValue(cardBody, "min-height")).toBe("56px");
    expect(getPropertyValue(cardBody, "padding-block")).toBe("10px");
    expect(getPropertyValue(cardBody, "padding-inline")).toBe("10px 12px");

    const emptyBody = getRuleBody(rawCss, ".kc-empty-state");
    expect(getPropertyValue(emptyBody, "min-height")).toBe("36px");

    const { blocks } = extractAtBlocks(
      cleanCss,
      /@container\s*\(\s*max-width\s*:\s*400px\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    const narrowCard = getRuleBody(blocks[0], "ha-card");
    expect(getPropertyValue(narrowCard, "padding-inline")).toBe("10px");
    const narrowMain = getRuleBody(blocks[0], ".st-main");
    expect(getPropertyValue(narrowMain, "gap")).toBe("6px");

    // Mobile-only live climate strip stays hidden by default and activates on stacked <= 640px viewports.
    expect(getPropertyValue(getRuleBody(rawCss, ".st-mobile-climate"), "display")).toBe("none");
    const { blocks: mobileClimateBlocks } = extractAtBlocks(
      cleanCss,
      /@media\s*\(\s*max-width\s*:\s*640px\s*\)\s*\{/g,
    );
    expect(mobileClimateBlocks.length).toBe(1);
    expect(
      getPropertyValue(getRuleBody(mobileClimateBlocks[0], ".st-mobile-climate"), "display"),
    ).toBe("grid");
  });

  it("sets font: inherit on native button controls, uses symmetric pill padding, and keeps >= 12px text", () => {
    for (const sel of [
      ".st-alert-item",
      ".st-primary-btn",
      ".st-climate-tile",
      ".st-lung-row",
      ".st-devices-nav-row",
    ]) {
      const body = getRuleBody(rawCss, sel);
      expect(getPropertyValue(body, "font"), `${sel}: missing font: inherit`).toBe("inherit");
      expect(getPropertyValue(body, "box-sizing"), `${sel}: missing border-box`).toBe("border-box");
    }

    const retryBtn = getRuleBody(rawCss, ".st-telemetry-error .kc-retry-btn");
    expect(getPropertyValue(retryBtn, "min-height")).toBe("28px");
    expect(getPropertyValue(retryBtn, "padding-block")).toBe("4px");
    expect(getPropertyValue(retryBtn, "padding-inline")).toBe("10px");
    expect(cleanCss).not.toMatch(/vertical-align\s*:\s*-1px/);
    expect(cleanCss).not.toMatch(/translateY\(\s*-1px\s*\)/);

    // Verify no text font-size rule drops below 12px (custom --kc-tip-font-size is an icon glyph).
    for (const m of cleanCss.matchAll(/(?<![a-z0-9-])font-size\s*:\s*([^;]+);/g)) {
      const val = m[1].trim();
      const pxMatch = /^([\d.]+)px$/i.exec(val);
      if (pxMatch) {
        expect(Number.parseFloat(pxMatch[1])).toBeGreaterThanOrEqual(12);
      }
      const remMatch = /^([\d.]+)rem$/i.exec(val);
      if (remMatch) {
        expect(Number.parseFloat(remMatch[1])).toBeGreaterThanOrEqual(0.75);
      }
    }
  });

  it("uses logical CSS properties exclusively, mirrors RTL chevrons, and avoids double 3px bars", () => {
    expect(cleanCss).not.toMatch(/\b(?:margin|padding|border)-(?:top|bottom|left|right)\s*:/);
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(cleanCss).toContain('.st-alert-affordance[icon="mdi:chevron-right"]:dir(rtl)');
    expect(cleanCss).toContain(':host(:dir(rtl)) .st-alert-affordance[icon="mdi:chevron-right"]');
    expect(cleanCss).toContain('.st-lung-chevron[icon="mdi:chevron-right"]:dir(rtl)');
    expect(cleanCss).toContain(':host(:dir(rtl)) .st-lung-chevron[icon="mdi:chevron-right"]');

    // Single 3px accent stripe hierarchy is enforced centrally by KC_ALERT_STYLES without unscoped overrides.
    expect(cleanCss).not.toMatch(/(?:^|[}\n])\s*\.kc-alert\.is-error\s*\{/);

    // Inline title-tail drill margin must stay scoped to .st-primary-btn so flex chips never double-gap.
    const baseDrill = getRuleBody(rawCss, ".st-drill-icon");
    expect(baseDrill).not.toContain("margin-inline-start");
    const titleDrill = getRuleBody(rawCss, ".st-primary-btn .st-drill-icon");
    expect(getPropertyValue(titleDrill, "margin-inline-start")).toBe("5px");
  });

  it("restores clickable calm metric-chip hover without clobbering warn/error states and guards 360px wrapping", () => {
    expect(cleanCss).toContain(
      "button.st-metric-chip:not(.is-warn, .is-error):hover:where(:not(:disabled))",
    );
    expect(cleanCss).toContain("button.st-metric-chip.is-warn:hover:where(:not(:disabled))");
    expect(cleanCss).toContain("button.st-metric-chip.is-error:hover:where(:not(:disabled))");

    expect(getPropertyValue(getRuleBody(rawCss, ".st-main"), "min-width")).toBe("0");
    expect(getPropertyValue(getRuleBody(rawCss, ".st-state-title"), "overflow-wrap")).toBe(
      "anywhere",
    );
    expect(getPropertyValue(getRuleBody(rawCss, ".st-reason"), "overflow-wrap")).toBe("anywhere");
    expect(getPropertyValue(getRuleBody(rawCss, ".st-lung-vals"), "overflow-wrap")).toBe(
      "anywhere",
    );
    expect(getPropertyValue(getRuleBody(rawCss, ".st-telemetry-error-msg"), "overflow-wrap")).toBe(
      "anywhere",
    );
    expect(getPropertyValue(getRuleBody(rawCss, ".st-lung-wrap"), "gap")).toBe("6px");
  });
});

describe("status/styles.ts WCAG 2.1 AA contrast across Light, HA Core Light, Dark, and unthemed", () => {
  const rawCss = STATUS_CARD_STYLES.cssText;
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 on .st-reason both at rest and over .st-primary-btn:hover", () => {
    const reasonColorExpr = getPropertyValue(getRuleBody(rawCss, ".st-reason"), "color");
    const hoverBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-primary-btn:hover:where(:not(:disabled))"),
      "background",
    );

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const hoverBg = compositeOver(evalCssColor(hoverBgExpr, env), theme.cardBg);
      const fgAtRest = compositeOver(evalCssColor(reasonColorExpr, env), theme.cardBg);
      const fgOnHover = compositeOver(evalCssColor(reasonColorExpr, env), hoverBg);

      expect(
        contrastRatio(fgAtRest, theme.cardBg),
        `${theme.name}: .st-reason at rest`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(fgOnHover, hoverBg),
        `${theme.name}: .st-reason on .st-primary-btn:hover`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears >= 3.0:1 on .st-icon-wrap across all 7 decoupled state tones at rest and inside tonal telemetry panel", () => {
    const tones = ["green", "blue", "amber", "orange", "red", "cyan", "grey"] as const;
    const iconWrapBody = getRuleBody(rawCss, ".st-icon-wrap");
    const baseIconColorExpr = getPropertyValue(iconWrapBody, "color");
    const iconBgExpr = getPropertyValue(iconWrapBody, "background");
    const greyTelemetryBgExpr = getPropertyValue(
      getRuleBody(rawCss, "ha-card.has-telemetry.state-tone-grey"),
      "--st-badge-bg",
    );

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const hoverBg = compositeOver(evalCssColor("var(--kc-state-hover)", env), theme.cardBg);
      const tonalBg = compositeOver(evalCssColor("var(--kc-surface-tonal)", env), theme.cardBg);

      for (const tone of tones) {
        const toneRule = getRuleBody(rawCss, `ha-card.state-tone-${tone}`);
        const toneEnv = {
          ...env,
          "--st-badge-bg": getPropertyValue(toneRule, "--st-badge-bg"),
          "--st-badge-fg": getPropertyValue(toneRule, "--st-badge-fg"),
        };

        for (const [surfaceName, baseBg, envOverride] of [
          ["rest", theme.cardBg, toneEnv],
          ["hover", hoverBg, toneEnv],
          [
            "telemetry-tonal",
            tonalBg,
            tone === "grey" ? { ...toneEnv, "--st-badge-bg": greyTelemetryBgExpr } : toneEnv,
          ],
        ] as const) {
          const circleBg = compositeOver(evalCssColor(iconBgExpr, envOverride), baseBg);
          const iconFg = compositeOver(evalCssColor(baseIconColorExpr, envOverride), circleBg);
          expect(
            contrastRatio(iconFg, circleBg),
            `${theme.name}: .st-icon-wrap state-tone-${tone} (${surfaceName})`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    }
  });

  it("clears >= 3.0:1 on .st-lung-chevron, .st-context-link-btn tonal fills, mobile climate strip, and devices nav footer", () => {
    const chevBody = getRuleBody(rawCss, ".st-lung-chevron");
    const chevColorExpr = getPropertyValue(chevBody, "color");
    const chevOpacity = Number.parseFloat(getPropertyValue(chevBody, "opacity"));
    const linkRestBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".kc-chip.st-context-link-btn"),
      "background",
    );
    const linkHoverBgExpr = getPropertyValue(
      getRuleBody(rawCss, "button.kc-chip.st-context-link-btn:hover:where(:not(:disabled))"),
      "background",
    );
    const linkIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".kc-chip.st-context-link-btn > ha-icon:not(.kc-drill-icon)"),
      "color",
    );
    const climateBgExpr = getPropertyValue(getRuleBody(rawCss, ".st-climate-tile"), "background");
    const devicesNavBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-devices-nav-row"),
      "background",
    );
    const devicesNavMetaExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-devices-nav-meta"),
      "color",
    );

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const tonalBg = compositeOver(evalCssColor("var(--kc-surface-tonal)", env), theme.cardBg);
      const tonalHoverBg = compositeOver(
        evalCssColor("var(--kc-surface-tonal-hover)", env),
        theme.cardBg,
      );
      const rawChev = evalCssColor(chevColorExpr, env);

      const chevRest = compositeOver(
        [rawChev[0], rawChev[1], rawChev[2], rawChev[3] * chevOpacity],
        tonalBg,
      );
      const chevHover = compositeOver(
        [rawChev[0], rawChev[1], rawChev[2], rawChev[3] * chevOpacity],
        tonalHoverBg,
      );
      expect(
        contrastRatio(chevRest, tonalBg),
        `${theme.name}: .st-lung-chevron rest`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(chevHover, tonalHoverBg),
        `${theme.name}: .st-lung-chevron hover`,
      ).toBeGreaterThanOrEqual(3.0);

      for (const [label, bgExpr] of [
        ["rest", linkRestBgExpr],
        ["hover", linkHoverBgExpr],
      ] as const) {
        const bg = compositeOver(evalCssColor(bgExpr, env), theme.cardBg);
        const iconFg = compositeOver(evalCssColor(linkIconExpr, env), bg);
        const textFg = compositeOver(evalCssColor("var(--primary-text-color, #212121)", env), bg);
        expect(
          contrastRatio(iconFg, bg),
          `${theme.name}: .st-context-link-btn ${label} icon`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(textFg, bg),
          `${theme.name}: .st-context-link-btn ${label} text`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      const climateBg = compositeOver(evalCssColor(climateBgExpr, env), theme.cardBg);
      const climateMuted = compositeOver(evalCssColor("var(--kc-subtle-muted)", env), climateBg);
      expect(
        contrastRatio(climateMuted, climateBg),
        `${theme.name}: .st-climate-lbl text`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const [kind, colorVar] of [
        ["vpd", "--kc-ok-accent"],
        ["temp", "--kc-warn-accent"],
        ["rh", "--kc-info-accent"],
      ] as const) {
        const iconFg = compositeOver(evalCssColor(`var(${colorVar})`, env), climateBg);
        expect(
          contrastRatio(iconFg, climateBg),
          `${theme.name}: .st-climate-tile.kind-${kind} icon`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      const navBg = compositeOver(evalCssColor(devicesNavBgExpr, env), theme.cardBg);
      const navMeta = compositeOver(evalCssColor(devicesNavMetaExpr, env), navBg);
      expect(
        contrastRatio(navMeta, navBg),
        `${theme.name}: .st-devices-nav-meta text`,
      ).toBeGreaterThanOrEqual(4.5);
      for (const [label, accent] of [
        ["primary", "--kc-primary-accent"],
        ["warn", "--kc-warn-accent"],
        ["error", "--kc-error-accent"],
      ] as const) {
        const iconFg = compositeOver(evalCssColor(`var(${accent})`, env), navBg);
        expect(
          contrastRatio(iconFg, navBg),
          `${theme.name}: .st-devices-nav-icon ${label}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("clears >= 3.0:1 icon and >= 4.5:1 text contrast on flat typographic actuator chips (rest & hover) and conflict strip", () => {
    const devicesBlockBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-devices-block"),
      "background",
    );
    const calmHoverBgExpr = getPropertyValue(
      getRuleBody(
        rawCss,
        "button.st-act-chip:not(.tone-warn, .tone-error):hover:where(:not(:disabled))",
      ),
      "background",
    );
    const activeLblExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-act-chip .st-act-lbl"),
      "color",
    );
    const idleLblExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-act-chip.tone-idle .st-act-lbl"),
      "color",
    );
    const infoLblExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-act-chip.tone-info .st-act-lbl"),
      "color",
    );
    const valExpr = getPropertyValue(getRuleBody(rawCss, ".st-act-val"), "color");
    const warnBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-act-chip.tone-warn"),
      "background",
    );
    const warnHoverBgExpr = getPropertyValue(
      getRuleBody(rawCss, "button.st-act-chip.tone-warn:hover:where(:not(:disabled))"),
      "background",
    );
    const warnIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-act-chip.tone-warn .st-act-status-icon"),
      "color",
    );
    const errorBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-act-chip.tone-error"),
      "background",
    );
    const errorHoverBgExpr = getPropertyValue(
      getRuleBody(rawCss, "button.st-act-chip.tone-error:hover:where(:not(:disabled))"),
      "background",
    );
    const errorIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-act-chip.tone-error .st-act-status-icon"),
      "color",
    );
    const conflictBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-conflict-strip"),
      "background",
    );
    const conflictIconExpr = getPropertyValue(getRuleBody(rawCss, ".st-conflict-icon"), "color");

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const textEnv = { "--primary-text-color": "#212121", ...env };
      const tonalBg = compositeOver(evalCssColor(devicesBlockBgExpr, env), theme.cardBg);
      const calmHoverBg = compositeOver(evalCssColor(calmHoverBgExpr, env), tonalBg);

      for (const [surfaceName, bg] of [
        ["card rest", theme.cardBg],
        ["embedded tonal rest", tonalBg],
        ["calm hover", calmHoverBg],
      ] as const) {
        const activeLbl = compositeOver(evalCssColor(activeLblExpr, textEnv), bg);
        const infoLbl = compositeOver(evalCssColor(infoLblExpr, env), bg);
        expect(
          contrastRatio(activeLbl, bg),
          `${theme.name}: actuator active label (${surfaceName})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(infoLbl, bg),
          `${theme.name}: actuator info label (${surfaceName})`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      for (const [surfaceName, bg] of [
        ["card rest", theme.cardBg],
        ["embedded tonal rest", tonalBg],
      ] as const) {
        const idleLbl = compositeOver(evalCssColor(idleLblExpr, env), bg);
        const valText = compositeOver(evalCssColor(valExpr, env), bg);
        expect(
          contrastRatio(idleLbl, bg),
          `${theme.name}: actuator idle label (${surfaceName})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(valText, bg),
          `${theme.name}: actuator value (${surfaceName})`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      for (const [toneName, restExpr, hoverExpr, iconExpr] of [
        ["warn", warnBgExpr, warnHoverBgExpr, warnIconExpr],
        ["error", errorBgExpr, errorHoverBgExpr, errorIconExpr],
      ] as const) {
        for (const [stateName, bgExpr] of [
          ["rest", restExpr],
          ["hover", hoverExpr],
        ] as const) {
          const bg = compositeOver(evalCssColor(bgExpr, env), tonalBg);
          const icon = compositeOver(evalCssColor(iconExpr, env), bg);
          const text = compositeOver(evalCssColor("var(--primary-text-color, #212121)", env), bg);
          expect(
            contrastRatio(icon, bg),
            `${theme.name}: actuator tone-${toneName} (${stateName}) status icon`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(text, bg),
            `${theme.name}: actuator tone-${toneName} (${stateName}) text`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }

      // Attached hero conflict strip on tonal hero surface
      const conflictBg = compositeOver(evalCssColor(conflictBgExpr, env), tonalBg);
      const conflictIcon = compositeOver(evalCssColor(conflictIconExpr, env), conflictBg);
      const conflictText = compositeOver(
        evalCssColor("var(--primary-text-color, #212121)", env),
        conflictBg,
      );
      expect(
        contrastRatio(conflictIcon, conflictBg),
        `${theme.name}: .st-conflict-strip icon`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(conflictText, conflictBg),
        `${theme.name}: .st-conflict-strip text`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears >= 4.5:1 text and >= 3.0:1 icon contrast on flat typographic metric chips (calm, warn, error)", () => {
    const calmHoverBgExpr = getPropertyValue(
      getRuleBody(
        rawCss,
        "button.st-metric-chip:not(.is-warn, .is-error):hover:where(:not(:disabled))",
      ),
      "background",
    );
    const okIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-metric-chip.is-ok > ha-icon:not(.kc-drill-icon)"),
      "color",
    );
    const infoIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-metric-chip.is-info > ha-icon:not(.kc-drill-icon)"),
      "color",
    );
    const quietIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-metric-chip.is-quiet > ha-icon:not(.kc-drill-icon)"),
      "color",
    );
    const warnBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-metric-chip.is-warn"),
      "background",
    );
    const warnHoverBgExpr = getPropertyValue(
      getRuleBody(rawCss, "button.st-metric-chip.is-warn:hover:where(:not(:disabled))"),
      "background",
    );
    const warnIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-metric-chip.is-warn > ha-icon:not(.kc-drill-icon)"),
      "color",
    );
    const errorBgExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-metric-chip.is-error"),
      "background",
    );
    const errorHoverBgExpr = getPropertyValue(
      getRuleBody(rawCss, "button.st-metric-chip.is-error:hover:where(:not(:disabled))"),
      "background",
    );
    const errorIconExpr = getPropertyValue(
      getRuleBody(rawCss, ".st-metric-chip.is-error > ha-icon:not(.kc-drill-icon)"),
      "color",
    );
    const lblColorExpr = getPropertyValue(getRuleBody(rawCss, ".st-metric-lbl"), "color");
    const valColorExpr = getPropertyValue(getRuleBody(rawCss, ".st-metric-val"), "color");

    for (const theme of THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const textEnv = { "--primary-text-color": "#212121", ...env };
      const calmHoverBg = compositeOver(evalCssColor(calmHoverBgExpr, env), theme.cardBg);
      for (const [surfaceName, bg] of [
        ["card rest", theme.cardBg],
        ["calm hover", calmHoverBg],
      ] as const) {
        for (const [name, expr] of [
          ["metric is-ok icon", okIconExpr],
          ["metric is-info icon", infoIconExpr],
          ["metric is-quiet icon", quietIconExpr],
        ] as const) {
          const fg = compositeOver(evalCssColor(expr, env), bg);
          expect(
            contrastRatio(fg, bg),
            `${theme.name}: ${name} (${surfaceName})`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        const lblFg = compositeOver(evalCssColor(lblColorExpr, env), bg);
        const valFg = compositeOver(evalCssColor(valColorExpr, textEnv), bg);
        expect(
          contrastRatio(lblFg, bg),
          `${theme.name}: .st-metric-lbl (${surfaceName})`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(valFg, bg),
          `${theme.name}: .st-metric-val (${surfaceName})`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      for (const [toneName, restExpr, hoverExpr, iconExpr] of [
        ["warn", warnBgExpr, warnHoverBgExpr, warnIconExpr],
        ["error", errorBgExpr, errorHoverBgExpr, errorIconExpr],
      ] as const) {
        for (const [stateName, bgExpr] of [
          ["rest", restExpr],
          ["hover", hoverExpr],
        ] as const) {
          const bg = compositeOver(evalCssColor(bgExpr, env), theme.cardBg);
          const icon = compositeOver(evalCssColor(iconExpr, env), bg);
          const text = compositeOver(evalCssColor("var(--primary-text-color, #212121)", env), bg);
          expect(
            contrastRatio(icon, bg),
            `${theme.name}: metric is-${toneName} (${stateName}) icon`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(text, bg),
            `${theme.name}: metric is-${toneName} (${stateName}) text`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
