/**
 * Design-system, contrast, RTL, touch-target, motion, and responsive-geometry
 * tests for `frontend/src/cards/actuators/styles.ts`.
 */

import { describe, expect, it } from "vitest";

import { roleAccentColor } from "../src/cards/actuators/helpers.ts";
import { ACTUATORS_CARD_STYLES } from "../src/cards/actuators/styles.ts";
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

function extractBalancedBlock(cssText: string, headerRe: RegExp): { inner: string; rest: string } {
  const match = headerRe.exec(cssText);
  expect(match, `Missing block matching ${headerRe}`).not.toBeNull();
  const start = match!.index;
  const openBrace = start + match![0].length - 1;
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
  expect(closeBrace, `Unclosed block matching ${headerRe}`).toBeGreaterThan(openBrace);
  return {
    inner: cssText.slice(openBrace + 1, closeBrace),
    rest: cssText.slice(0, start) + cssText.slice(closeBrace + 1),
  };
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

function extractColorMixCalls(cssText: string): string[] {
  const calls: string[] = [];
  let idx = 0;
  while (true) {
    const pos = cssText.indexOf("color-mix(", idx);
    if (pos === -1) break;
    let depth = 0;
    let end = -1;
    for (let i = pos + "color-mix".length; i < cssText.length; i += 1) {
      if (cssText[i] === "(") depth += 1;
      else if (cssText[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    expect(end, `Unclosed color-mix() at offset ${pos}`).toBeGreaterThan(pos);
    calls.push(cssText.slice(pos, end + 1));
    idx = end + 1;
  }
  return calls;
}

function assertContrastAcrossThemes(
  label: string,
  fgExpr: string,
  bgLayers: readonly string[],
  minRatio: number,
  extraVars: Record<string, string> = {},
): void {
  const hostTokens = extractHostTokens();
  for (const theme of HA_THEMES) {
    const env = { ...theme.vars, ...hostTokens, ...extraVars };
    let bg: Rgb = theme.cardBg;
    for (const layer of bgLayers) {
      bg = compositeOver(evalCssColor(layer, env), bg);
    }
    const fg = compositeOver(evalCssColor(fgExpr, env), bg);
    expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(minRatio);
  }
}

describe("actuators/styles.ts structural, fallback, focus, and motion guards", () => {
  const cleanCss = stripCssComments(ACTUATORS_CARD_STYLES.cssText);

  it("keeps balanced braces/parentheses, zero :host-context(), and explicit fallbacks in every color-mix()", () => {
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
    expect(cleanCss).not.toMatch(/\boutline\s*:\s*none\b/i);
    expect(cleanCss).not.toMatch(/\boutline\s*:\s*2px\s+solid\s+var\(--kc-focus-ring\)/i);
    expect(cleanCss).not.toMatch(/\bbox-shadow\s*:[^;]*--kc-focus-ring/i);

    const mixCalls = extractColorMixCalls(cleanCss);
    expect(mixCalls.length).toBeGreaterThanOrEqual(10);
    for (const call of mixCalls) {
      expect(call.startsWith("color-mix(in srgb,") || call.startsWith("color-mix(\n")).toBe(true);
      // Every var(--name) inside color-mix() must carry an inline fallback so unthemed hosts never invalidate it.
      for (const vm of call.matchAll(/var\((--[a-z0-9-]+)\s*\)/gi)) {
        expect.fail(`color-mix() reference ${vm[0]} lacks an inline fallback in: ${call}`);
      }
    }
  });

  it("enforces the >= 12px text floor, optical pill padding-inline, and overflow: visible chrome", () => {
    for (const m of cleanCss.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/gi)) {
      expect(Number.parseFloat(m[1]), `font-size below 12px floor: ${m[0]}`).toBeGreaterThanOrEqual(
        12,
      );
    }

    const limitChip = getRuleBody(cleanCss, ".ac-limit-chip");
    expect(limitChip).toContain("padding-inline: 8px");
    expect(limitChip).not.toMatch(/(?<![a-z-])padding\s*:/);

    const settingsBtn = getRuleBody(cleanCss, ".ac-settings-btn");
    expect(settingsBtn).toContain("padding-inline: 12px");
    expect(settingsBtn).not.toMatch(/(?<![a-z-])padding\s*:/);

    const haCardRule = getRuleBody(cleanCss, "ha-card");
    expect(haCardRule).not.toMatch(/\boverflow\s*:\s*hidden\b/);

    // Compact no-header cards align symmetrically with status-card outer padding and 36px icon rhythm.
    const noHeaderCard = getRuleBody(cleanCss, "ha-card.no-header");
    expect(noHeaderCard).toContain("padding-block: 10px");
    expect(noHeaderCard).toContain("padding-inline: 10px 12px");

    const iconWrap = getRuleBody(cleanCss, ".ac-icon-wrap");
    expect(iconWrap).toContain("--kc-icon-circle-size: 36px");
    expect(iconWrap).toContain("--kc-icon-circle-icon: 20px");
  });

  it("guards every transition and animation with an exact selector match in prefers-reduced-motion", () => {
    const { inner: reducedInner, rest } = extractBalancedBlock(
      cleanCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/,
    );
    const reducedSelectors = new Set<string>();
    for (const rm of reducedInner.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of rm[1].split(",")) {
          reducedSelectors.add(s.trim().replace(/\s+/g, " "));
        }
      }
    }

    // Strip @keyframes and @container headers so we scan every rule body for transitions/animations.
    const withoutKeyframes = extractBalancedBlock(rest, /@keyframes\s+[a-z0-9_-]+\s*\{/).rest;
    const animatedSelectors = new Set<string>();
    for (const m of withoutKeyframes.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        animatedSelectors.add(sel);
        expect(
          reducedSelectors.has(sel),
          `Animated/transitioned selector "${sel}" missing from prefers-reduced-motion`,
        ).toBe(true);
      }
    }

    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });
});

describe("actuators/styles.ts WCAG 2.1 AA contrast in Light, HA Core Light, and Dark themes", () => {
  const cleanCss = stripCssComments(ACTUATORS_CARD_STYLES.cssText);

  it("clears >= 3.0:1 contrast on active .ac-icon-wrap across every actuator role color", () => {
    const iconRule = getRuleBody(
      cleanCss,
      ".ac-icon-wrap:not(.is-off):not(.is-paused):not(.is-fault)",
    );
    const fgExpr = getPropertyValue(iconRule, "color");
    const bgExpr = getPropertyValue(iconRule, "background");
    const roles = [
      "grow_light",
      "exhaust_fan",
      "humidifier",
      "heater",
      "cooler",
      "shading_cover",
      "unknown_role",
    ];
    for (const role of roles) {
      const accent = roleAccentColor(role);
      assertContrastAcrossThemes(`.ac-icon-wrap (${role}) on card`, fgExpr, [bgExpr], 3.0, {
        "--ac-icon-color": accent,
      });
      assertContrastAcrossThemes(
        `.ac-icon-wrap (${role}) on hover row`,
        fgExpr,
        ["var(--kc-hover-bg)", bgExpr],
        3.0,
        { "--ac-icon-color": accent },
      );
    }
  });

  it("clears >= 4.5:1 text and >= 3.0:1 icon contrast on hover, expanded, advisory, and target pills", () => {
    const identHoverName = getPropertyValue(
      getRuleBody(cleanCss, ".ac-ident:hover .ac-name"),
      "color",
    );
    const identHoverDrill = getPropertyValue(
      getRuleBody(cleanCss, ".ac-ident:hover .ac-drill-icon"),
      "color",
    );
    const nameBtnHover = getPropertyValue(
      getRuleBody(cleanCss, ".ac-name-btn:hover,\n  .ac-name-btn:hover .ac-name"),
      "color",
    );
    const nameBtnDrill = getPropertyValue(
      getRuleBody(cleanCss, ".ac-name-btn:hover .ac-drill-icon"),
      "color",
    );

    const faultRowBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row.is-fault"), "background");
    const excludedRowBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-row.is-excluded"),
      "background",
    );
    const holdRowBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row.is-hold"), "background");

    for (const [label, rowBg] of [
      ["hover row", "var(--kc-hover-bg)"],
      ["fault row", faultRowBg],
      ["excluded row", excludedRowBg],
      ["hold row", holdRowBg],
    ] as const) {
      assertContrastAcrossThemes(
        `.ac-ident:hover .ac-name on ${label}`,
        identHoverName,
        [rowBg],
        4.5,
      );
      assertContrastAcrossThemes(
        `.ac-ident:hover .ac-drill-icon on ${label}`,
        identHoverDrill,
        [rowBg],
        3.0,
      );
    }
    assertContrastAcrossThemes(
      ".ac-name-btn:hover text on hover row",
      nameBtnHover,
      ["var(--kc-hover-bg)"],
      4.5,
    );
    assertContrastAcrossThemes(
      ".ac-name-btn:hover .ac-drill-icon on hover row",
      nameBtnDrill,
      ["var(--kc-hover-bg)"],
      3.0,
    );

    const expandedBtn = getRuleBody(cleanCss, '.ac-icon-btn[aria-expanded="true"]');
    assertContrastAcrossThemes(
      '.ac-icon-btn[aria-expanded="true"] icon',
      getPropertyValue(expandedBtn, "color"),
      [getPropertyValue(expandedBtn, "background")],
      3.0,
    );
    expect(getPropertyValue(expandedBtn, "box-shadow")).toContain("var(--kc-primary-accent)");
    assertContrastAcrossThemes(
      '.ac-icon-btn[aria-expanded="true"] inset ring',
      "var(--kc-primary-accent)",
      [getPropertyValue(expandedBtn, "background")],
      3.0,
    );

    const advisoryBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-val-target.is-advisory"),
      "background",
    );
    const advisoryIcon = getPropertyValue(
      getRuleBody(cleanCss, ".ac-val-target.is-advisory .ac-target-icon"),
      "color",
    );
    assertContrastAcrossThemes(".ac-val-target.is-advisory icon", advisoryIcon, [advisoryBg], 3.0);

    const heldRule = getRuleBody(cleanCss, ".ac-val-target.is-held");
    const heldBg = getPropertyValue(heldRule, "background");
    assertContrastAcrossThemes(
      ".ac-val-target.is-held text",
      getPropertyValue(heldRule, "color"),
      [heldBg],
      4.5,
    );

    const prefixColor = getPropertyValue(getRuleBody(cleanCss, ".ac-target-prefix"), "color");
    const rampingBg = getPropertyValue(getRuleBody(cleanCss, ".ac-val-target"), "background");
    const faultPillBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-val-target.is-fault"),
      "background",
    );
    assertContrastAcrossThemes(".ac-target-prefix on ramping pill", prefixColor, [rampingBg], 4.5);
    assertContrastAcrossThemes(".ac-target-prefix on held pill", prefixColor, [heldBg], 4.5);
    assertContrastAcrossThemes(
      ".ac-target-prefix on fault pill over fault row",
      prefixColor,
      [faultRowBg, faultPillBg],
      4.5,
    );
  });

  it("clears >= 4.5:1 on muted labels/rows/menus and >= 3.0:1 on status dots, tonal tiles, and accent controls", () => {
    const tonalTileBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row"), "background");
    const tonalHoverBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row:hover"), "background");
    const faultRowBg = getPropertyValue(getRuleBody(cleanCss, ".ac-row.is-fault"), "background");
    const excludedRowBg = getPropertyValue(
      getRuleBody(cleanCss, ".ac-row.is-excluded"),
      "background",
    );
    const menuBg = getPropertyValue(getRuleBody(cleanCss, ".ac-menu"), "background");

    for (const sel of [".ac-sub", ".ac-reason-cell", ".ac-power-cell", ".ac-val-hint"]) {
      const color = getPropertyValue(getRuleBody(cleanCss, sel), "color");
      assertContrastAcrossThemes(`${sel} on tonal tile`, color, [tonalTileBg], 4.5);
      assertContrastAcrossThemes(`${sel} on tonal tile hover`, color, [tonalHoverBg], 4.5);
      assertContrastAcrossThemes(`${sel} on fault row`, color, [faultRowBg], 4.5);
    }

    const emptyPower = getRuleBody(cleanCss, ".ac-power-cell.is-empty");
    expect(emptyPower).toContain("display: none");
    expect(emptyPower).not.toMatch(/\bopacity\s*:/);

    const menuLabelColor = getPropertyValue(getRuleBody(cleanCss, ".ac-menu-label"), "color");
    assertContrastAcrossThemes(".ac-menu-label on .ac-menu", menuLabelColor, [menuBg], 4.5);

    const monitorName = getPropertyValue(
      getRuleBody(cleanCss, ".ac-sensor-row.is-monitor .ac-name"),
      "color",
    );
    assertContrastAcrossThemes(
      ".ac-sensor-row.is-monitor .ac-name on tonal hover",
      monitorName,
      [tonalHoverBg],
      4.5,
    );

    assertContrastAcrossThemes(
      ".ac-dot (off) on tonal tile",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot"), "background"),
      [tonalTileBg],
      3.0,
    );
    assertContrastAcrossThemes(
      ".ac-dot.is-on on tonal tile",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot.is-on"), "background"),
      [tonalTileBg],
      3.0,
    );
    assertContrastAcrossThemes(
      ".ac-dot.is-paused on excluded row",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot.is-paused"), "background"),
      [excludedRowBg],
      3.0,
    );
    assertContrastAcrossThemes(
      ".ac-dot.is-fault on fault row",
      getPropertyValue(getRuleBody(cleanCss, ".ac-dot.is-fault"), "background"),
      [faultRowBg],
      3.0,
    );

    const resumeAllHover = getRuleBody(cleanCss, ".ac-resume-all-btn:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-resume-all-btn:hover text",
      getPropertyValue(resumeAllHover, "color"),
      [getPropertyValue(resumeAllHover, "background")],
      4.5,
    );

    const resumeBtnRule = getRuleBody(cleanCss, ".ac-icon-btn.is-resume");
    expect(getPropertyValue(resumeBtnRule, "box-shadow")).toContain("var(--kc-warn-accent)");
    const resumeBtnHover = getRuleBody(cleanCss, ".ac-icon-btn.is-resume:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-icon-btn.is-resume:hover icon",
      "var(--kc-warn-accent)",
      [getPropertyValue(resumeBtnHover, "background")],
      3.0,
    );

    const menuBtnHover = getRuleBody(cleanCss, ".ac-menu-btn:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-menu-btn:hover text",
      getPropertyValue(menuBtnHover, "color"),
      [getPropertyValue(menuBtnHover, "background")],
      4.5,
    );

    const cancelBtnHover = getRuleBody(cleanCss, ".ac-menu-btn.is-cancel:hover:not(:disabled)");
    assertContrastAcrossThemes(
      ".ac-menu-btn.is-cancel:hover text",
      getPropertyValue(cancelBtnHover, "color"),
      [getPropertyValue(cancelBtnHover, "background")],
      4.5,
    );
  });
});

describe("actuators/styles.ts RTL, touch targets, and 360px/680px zero-overflow geometry", () => {
  const cleanCss = stripCssComments(ACTUATORS_CARD_STYLES.cssText);
  const { inner: desktopCss } = extractBalancedBlock(
    cleanCss,
    /@container\s+ac-card\s*\(\s*min-width:\s*680px\s*\)\s*\{/,
  );

  it("uses logical horizontal properties everywhere and mirrors .ac-arrow in RTL", () => {
    expect(cleanCss).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/(?<![a-z-])(?:left|right)\s*:/);
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    expect(cleanCss).toContain(".ac-arrow:dir(rtl)");
    expect(cleanCss).toContain(":host(:dir(rtl)) .ac-arrow");
    const rtlArrow = getRuleBody(cleanCss, ".ac-arrow:dir(rtl),\n  :host(:dir(rtl)) .ac-arrow");
    expect(rtlArrow).toContain("scale: -1 1");
  });

  it("enforces font: inherit, appearance: none, and >= 24px touch targets on native buttons", () => {
    const ident = getRuleBody(cleanCss, ".ac-ident");
    expect(ident).toContain("appearance: none");
    expect(ident).toContain("font: inherit");
    expect(Number.parseFloat(getPropertyValue(ident, "min-height"))).toBeGreaterThanOrEqual(24);

    const nameBtn = getRuleBody(cleanCss, ".ac-name-btn");
    expect(nameBtn).toContain("appearance: none");
    expect(nameBtn).toContain("font: inherit");
    expect(Number.parseFloat(getPropertyValue(nameBtn, "min-height"))).toBeGreaterThanOrEqual(24);
  });

  it("prevents narrow overflow, expands tonal tiles to 2 columns at >= 680px, and guards coarse & Forced Colors", () => {
    const statusPair = getRuleBody(cleanCss, ".ac-status-pair");
    expect(statusPair).toContain("flex-wrap: wrap");
    expect(statusPair).toContain("max-width: 100%");

    for (const sel of [".ac-safety-note", ".ac-group-title", ".ac-group-reason"]) {
      const body = getRuleBody(cleanCss, sel);
      expect(body).toContain("min-width: 0");
      expect(body).toContain("overflow-wrap: anywhere");
    }

    // Narrow default: single-column full-width tonal tiles; wide >= 680px: balanced 2-column grid.
    const listDefault = getRuleBody(cleanCss, ".ac-list");
    expect(listDefault).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(getPropertyValue(getRuleBody(cleanCss, ".ac-row"), "border")).toBe("none");
    expect(getPropertyValue(getRuleBody(cleanCss, ".ac-row"), "background")).toBe(
      "var(--kc-surface-tonal)",
    );

    const desktopGrid = getRuleBody(desktopCss, ".ac-list,\n    .ac-sensor-list");
    expect(desktopGrid).toContain("repeat(2, minmax(0, 1fr))");

    const loneItem = getRuleBody(
      desktopCss,
      ".ac-list:has(> :only-child),\n    .ac-sensor-list:has(> :only-child)",
    );
    expect(loneItem).toContain("minmax(0, 1fr)");

    const desktopGroup = getRuleBody(desktopCss, ".ac-group");
    expect(desktopGroup).toContain("grid-column: 1 / -1");

    const { inner: coarseCss } = extractBalancedBlock(
      cleanCss,
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/,
    );
    const coarseIconBtn = getRuleBody(coarseCss, ".ac-icon-btn");
    expect(Number.parseFloat(getPropertyValue(coarseIconBtn, "width"))).toBeGreaterThanOrEqual(44);
    expect(Number.parseFloat(getPropertyValue(coarseIconBtn, "height"))).toBeGreaterThanOrEqual(44);

    const { inner: forcedColorsCss } = extractBalancedBlock(
      cleanCss,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/,
    );
    expect(forcedColorsCss).toContain(".ac-row");
    expect(forcedColorsCss).toContain(".ac-sensor-row");
    expect(forcedColorsCss).toContain("border: 1px solid CanvasText");
    expect(forcedColorsCss).toContain("border: 1px solid ButtonBorder");
  });
});
