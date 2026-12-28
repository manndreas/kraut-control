/**
 * Design-system, accessibility, contrast, RTL, container-query, reflow, motion,
 * and Forced Colors Mode invariants for `frontend/src/cards/field_guide/tabs/styles_calculators.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CALCULATORS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_calculators.ts";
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
  {
    name: "Unthemed fallback",
    cardBg: [255, 255, 255],
    vars: {},
  },
];

const CALC_CSS = CALCULATORS_TAB_STYLES.cssText;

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
  for (const m of ruleBody.matchAll(re)) {
    values.push(m[1].trim().replace(/\s+/g, " "));
  }
  return values;
}

function getLastPropertyValue(ruleBody: string, prop: string): string {
  const vals = getPropertyValues(ruleBody, prop);
  expect(vals.length, `Missing property "${prop}" in rule`).toBeGreaterThan(0);
  return vals[vals.length - 1];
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

function extractHostTokens(): Record<string, string> {
  const hostBody = getRuleBody(KC_TOKENS.cssText, ":host");
  const out: Record<string, string> = {};
  for (const m of hostBody.matchAll(/(--kc-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim().replace(/\s+/g, " ");
  }
  return out;
}

function extractAtRuleBlocks(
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

describe("field_guide/tabs/styles_calculators.ts structural integrity, fallbacks & hygiene", () => {
  const clean = stripCssComments(CALC_CSS);

  it("keeps balanced braces/parentheses, valid color-mix(), and preceding parse-time fallbacks", () => {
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

    for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }

    // Every HA text/theme variable referenced inside color-mix() must carry an explicit fallback.
    for (const m of clean.matchAll(
      /color-mix\([^;{}]*var\(\s*(--(?:primary|secondary)-text-color|--(?:primary|success|warning|error|info)-color)\s*\)/g,
    )) {
      expect.fail(`${m[1]} inside color-mix() lacks an unthemed fallback`);
    }

    // Every direct color-mix() declaration must have a preceding non-color-mix() fallback.
    for (const ruleMatch of clean.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      const selector = ruleMatch[1].trim().replace(/\s+/g, " ");
      const decls = ruleMatch[2]
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const colon = d.indexOf(":");
          return colon === -1
            ? null
            : { prop: d.slice(0, colon).trim().toLowerCase(), val: d.slice(colon + 1).trim() };
        })
        .filter((d): d is { prop: string; val: string } => d !== null);

      for (let i = 0; i < decls.length; i += 1) {
        if (!decls[i].val.includes("color-mix(")) continue;
        const prop = decls[i].prop;
        const hasFallback = decls
          .slice(0, i)
          .some((prev) => prev.prop === prop && !prev.val.includes("color-mix("));
        expect(
          hasFallback,
          `${selector}: "${prop}: ${decls[i].val}" missing preceding non-color-mix fallback`,
        ).toBe(true);
      }
    }
  });

  it("forbids :host-context(), invalid focus-ring shorthands, raw low-contrast tokens, and sub-12px fonts", () => {
    expect(clean).not.toContain(":host-context(");
    expect(clean).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/box-shadow\s*:[^;]*var\(--kc-focus-ring\)/);

    expect(clean).not.toContain("--secondary-text-color");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toContain("--warning-color");
    // Avoid unbacked shell --fg-* aliases inside this tab sheet so unthemed rendering stays valid.
    expect(clean).not.toMatch(/--fg-(?:link|accent|muted|ok-accent|info-accent)\b/);

    for (const rawDecl of clean.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
    }

    // Readability floor: zero font-size declarations below 12px and tooltip glyph >= 10px.
    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1])).toBeGreaterThanOrEqual(12);
    }
    const tipRule = getRuleBody(clean, ".calc-tip-label kc-tooltip");
    expect(
      Number.parseFloat(getLastPropertyValue(tipRule, "--kc-tip-size")),
    ).toBeGreaterThanOrEqual(15);
    expect(
      Number.parseFloat(getLastPropertyValue(tipRule, "--kc-tip-font-size")),
    ).toBeGreaterThanOrEqual(10);
  });

  it("never combines WebKit and Firefox vendor pseudo-elements in the same selector list", () => {
    for (const ruleMatch of clean.matchAll(/([^{}@]+)\{[^{}]*\}/g)) {
      const sel = ruleMatch[1].trim().replace(/\s+/g, " ");
      const hasWebkit = sel.includes("::-webkit-");
      const hasMoz = sel.includes("::-moz-");
      expect(
        hasWebkit && hasMoz,
        `Combined WebKit and Firefox vendor selector will be dropped by browsers: "${sel}"`,
      ).toBe(false);
    }
  });

  it("defines zero dead classes and zero duplicate top-level selectors", () => {
    const fgDir = path.resolve(import.meta.dirname, "../src/cards/field_guide");
    const relatedSrc = [
      path.join(fgDir, "tabs/calculators.ts"),
      path.join(fgDir, "charts_calculators.ts"),
      path.join(fgDir, "primitives.ts"),
    ]
      .map((f) => fs.readFileSync(f, "utf8"))
      .join("\n");

    const definedClasses = new Set<string>();
    for (const m of clean.matchAll(
      /\.(calc-[a-z0-9-]+|mix-[a-z0-9-]+|slider-[a-z0-9-]+|metric-[a-z0-9-]+|status-row)\b/g,
    )) {
      definedClasses.add(m[1]);
    }
    expect(definedClasses.size).toBeGreaterThan(25);
    for (const cls of definedClasses) {
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(relatedSrc), `Dead CSS class ".${cls}" in styles_calculators.ts`).toBe(true);
    }

    const topLevel = clean.replace(/@(?:container|media)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const seen = new Set<string>();
    for (const m of topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
    }
  });
});

describe("field_guide/tabs/styles_calculators.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const hostTokens = extractHostTokens();

  it("clears >= 4.5:1 text contrast on labels, links, metric readouts, and RO/Tap mix segments", () => {
    const basisEditRule = getRuleBody(CALC_CSS, ".calc-basis-edit");
    const basisEditColors = getPropertyValues(basisEditRule, "color");
    expect(basisEditColors.length).toBeGreaterThanOrEqual(2);

    const mixTapRule = getRuleBody(CALC_CSS, ".mix-seg-tap");
    const mixRoRule = getRuleBody(CALC_CSS, ".mix-seg-ro");
    const tapBgs = getPropertyValues(mixTapRule, "background");
    const roBgs = getPropertyValues(mixRoRule, "background");
    expect(tapBgs.length).toBeGreaterThanOrEqual(2);
    expect(roBgs.length).toBeGreaterThanOrEqual(2);

    const mutedSelectors = [
      ".calc-live-state",
      ".calc-mode-label",
      ".slider-label",
      ".mix-ratio-legend",
      ".calc-visual .calc-chart-title",
      ".calc-visual .chart-legend",
    ];
    const recessedMutedSelectors = [
      ".calc-basis-text",
      ".metric-label",
      ".metric-value small",
      ".metric-sub",
    ];

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const hoverOnRecessed = compositeOver(evalCssColor("var(--kc-hover-bg)", env), recessed);
      const primaryTileBg = compositeOver(
        evalCssColor(
          getLastPropertyValue(getRuleBody(CALC_CSS, ".metric-tile.is-primary"), "background"),
          env,
        ),
        card,
      );

      for (const sel of mutedSelectors) {
        const fg = compositeOver(
          evalCssColor(getLastPropertyValue(getRuleBody(CALC_CSS, sel), "color"), env),
          card,
        );
        expect(contrastRatio(fg, card), `${theme.name}: ${sel} on card`).toBeGreaterThanOrEqual(
          4.5,
        );
      }

      for (const sel of recessedMutedSelectors) {
        const expr = getLastPropertyValue(getRuleBody(CALC_CSS, sel), "color");
        const fgRec = compositeOver(evalCssColor(expr, env), recessed);
        const fgPri = compositeOver(evalCssColor(expr, env), primaryTileBg);
        expect(
          contrastRatio(fgRec, recessed),
          `${theme.name}: ${sel} on recessed`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fgPri, primaryTileBg),
          `${theme.name}: ${sel} on primary tile`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      for (const colorExpr of basisEditColors) {
        const fgRec = compositeOver(evalCssColor(colorExpr, env), recessed);
        const fgHover = compositeOver(evalCssColor(colorExpr, env), hoverOnRecessed);
        expect(
          contrastRatio(fgRec, recessed),
          `${theme.name}: .calc-basis-edit (${colorExpr}) on recessed`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(fgHover, hoverOnRecessed),
          `${theme.name}: .calc-basis-edit (${colorExpr}) on hover-recessed`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      const tapTextExpr = getLastPropertyValue(mixTapRule, "color");
      const roTextExpr = getLastPropertyValue(mixRoRule, "color");
      for (const bgExpr of tapBgs) {
        const bg = compositeOver(evalCssColor(bgExpr, env), card);
        const fg = compositeOver(evalCssColor(tapTextExpr, env), bg);
        expect(
          contrastRatio(fg, bg),
          `${theme.name}: .mix-seg-tap text on ${bgExpr}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const bgExpr of roBgs) {
        const bg = compositeOver(evalCssColor(bgExpr, env), card);
        const fg = compositeOver(evalCssColor(roTextExpr, env), bg);
        expect(
          contrastRatio(fg, bg),
          `${theme.name}: .mix-seg-ro text on ${bgExpr}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears >= 3.0:1 non-text contrast on range tracks, thumbs, focus rings, icons, live dots, and active borders", () => {
    const webkitTrackBgs = getPropertyValues(
      getRuleBody(CALC_CSS, ".calc-range::-webkit-slider-runnable-track"),
      "background",
    );
    const mozTrackBgs = getPropertyValues(
      getRuleBody(CALC_CSS, ".calc-range::-moz-range-track"),
      "background",
    );
    expect(webkitTrackBgs.length).toBeGreaterThanOrEqual(2);
    expect(mozTrackBgs).toEqual(webkitTrackBgs);

    const webkitThumbBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-range::-webkit-slider-thumb"),
      "background",
    );
    const mozThumbBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-range::-moz-range-thumb"),
      "background",
    );
    expect(mozThumbBg).toBe(webkitThumbBg);

    const syncedDotBgs = getPropertyValues(
      getRuleBody(CALC_CSS, ".calc-live-state.is-synced .calc-live-dot"),
      "background",
    );
    expect(syncedDotBgs.length).toBeGreaterThanOrEqual(2);
    const simDotBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-live-state.is-sim .calc-live-dot"),
      "background",
    );
    const defaultDotBg = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-live-dot"),
      "background",
    );

    const subnavRestIcon = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-subnav-btn ha-icon"),
      "color",
    );
    const subnavActiveIcon = getLastPropertyValue(
      getRuleBody(
        CALC_CSS,
        '.calc-subnav-btn.is-active ha-icon,\n  .calc-subnav-btn[aria-pressed="true"] ha-icon',
      ),
      "color",
    );
    const sectionIcon = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-section-head ha-icon"),
      "color",
    );
    const basisIcon = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".calc-basis-text ha-icon"),
      "color",
    );
    const primaryTileBorder = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".metric-tile.is-primary"),
      "border-color",
    );
    const presetBorder = getLastPropertyValue(
      getRuleBody(
        CALC_CSS,
        '.kc-chip.calc-preset-chip:hover:where(:not(:disabled)),\n  .kc-chip.is-filter.calc-preset-chip.is-active,\n  .kc-chip.is-filter.calc-preset-chip[aria-pressed="true"]',
      ),
      "border-color",
    );
    const resetHoverBorder = getLastPropertyValue(
      getRuleBody(CALC_CSS, ".kc-btn-secondary.calc-reset-btn:hover:where(:not(:disabled))"),
      "border-color",
    );

    const focusRing = hostTokens["--kc-focus-ring"].replace(/^2px\s+solid\s+/, "");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);

      for (const bgExpr of webkitTrackBgs) {
        const trackRgb = compositeOver(evalCssColor(bgExpr, env), card);
        expect(
          contrastRatio(trackRgb, card),
          `${theme.name}: range track (${bgExpr}) on card`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const dotExpr of syncedDotBgs) {
        const dotRgb = compositeOver(evalCssColor(dotExpr, env), card);
        expect(
          contrastRatio(dotRgb, card),
          `${theme.name}: synced live dot (${dotExpr})`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const [label, expr, surface] of [
        ["range thumb on card", webkitThumbBg, card],
        ["focus ring on card", focusRing, card],
        ["default live dot on card", defaultDotBg, card],
        ["sim live dot on card", simDotBg, card],
        ["subnav resting icon on recessed", subnavRestIcon, recessed],
        ["subnav active icon on card", subnavActiveIcon, card],
        ["section head icon on card", sectionIcon, card],
        ["basis banner icon on recessed", basisIcon, recessed],
        ["primary metric tile border on card", primaryTileBorder, card],
        ["preset chip active/hover border on card", presetBorder, card],
        ["reset button hover border on card", resetHoverBorder, card],
      ] as const) {
        const fg = compositeOver(evalCssColor(expr, env), surface);
        expect(contrastRatio(fg, surface), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("field_guide/tabs/styles_calculators.ts specificity, sliders, RTL, reflow, motion & Forced Colors", () => {
  const clean = stripCssComments(CALC_CSS);

  it("overrides .kc-* primitives cleanly and enforces >= 24px touch targets with optical pill padding", () => {
    const subnav = getRuleBody(clean, ".kc-segmented.calc-subnav");
    expect(getLastPropertyValue(subnav, "display")).toBe("grid");
    expect(getLastPropertyValue(subnav, "grid-template-columns")).toBe("repeat(4, minmax(0, 1fr))");

    const subnavBtn = getRuleBody(clean, ".calc-subnav-btn");
    expect(Number.parseFloat(getLastPropertyValue(subnavBtn, "min-height"))).toBeGreaterThanOrEqual(
      36,
    );
    expect(getLastPropertyValue(subnavBtn, "padding-block")).toBe("6px 4px");
    expect(getLastPropertyValue(subnavBtn, "white-space")).toBe("normal");
    expect(getLastPropertyValue(subnavBtn, "min-width")).toBe("0");

    // Zero-CLS live bar contract: bar min-height >= reset button min-height so sim toggle never shifts height.
    const liveBar = getRuleBody(clean, ".calc-live-bar");
    const resetBtn = getRuleBody(clean, ".calc-reset-btn");
    expect(getLastPropertyValue(liveBar, "min-height")).toBe("32px");
    expect(getLastPropertyValue(resetBtn, "min-height")).toBe("30px");
    expect(getLastPropertyValue(resetBtn, "padding-block")).toBe("5px 3px");

    const modeSegBtn = getRuleBody(clean, ".calc-mode-seg .kc-seg-btn");
    expect(Number.parseFloat(getLastPropertyValue(modeSegBtn, "min-width"))).toBeGreaterThanOrEqual(
      24,
    );
    expect(
      Number.parseFloat(getLastPropertyValue(modeSegBtn, "min-height")),
    ).toBeGreaterThanOrEqual(28);
    expect(getLastPropertyValue(modeSegBtn, "padding-block")).toBe("4px 2px");

    const basisEdit = getRuleBody(clean, ".calc-basis-edit");
    expect(getLastPropertyValue(basisEdit, "appearance")).toBe("none");
    expect(getLastPropertyValue(basisEdit, "font")).toBe("inherit");
    expect(Number.parseFloat(getLastPropertyValue(basisEdit, "min-width"))).toBeGreaterThanOrEqual(
      24,
    );
    expect(Number.parseFloat(getLastPropertyValue(basisEdit, "min-height"))).toBeGreaterThanOrEqual(
      28,
    );

    const presetChip = getRuleBody(clean, ".calc-preset-chip");
    expect(Number.parseFloat(getLastPropertyValue(presetChip, "min-width"))).toBeGreaterThanOrEqual(
      24,
    );
    expect(presetChip).not.toMatch(/(?:^|;)\s*padding\s*:/m);

    const statusPill = getRuleBody(clean, ".calc-status-pill");
    expect(getLastPropertyValue(statusPill, "padding-block")).toBe("6px 4px");
    expect(getLastPropertyValue(statusPill, "min-width")).toBe("0");
    expect(getLastPropertyValue(statusPill, "overflow-wrap")).toBe("anywhere");
  });

  it("styles native range sliders with shared geometry tokens, keyboard focus rings, and coarse-pointer sizing", () => {
    const range = getRuleBody(clean, ".calc-range");
    expect(getLastPropertyValue(range, "--calc-track-size")).toBe("6px");
    expect(getLastPropertyValue(range, "--calc-thumb-size")).toBe("18px");
    expect(getLastPropertyValue(range, "box-sizing")).toBe("border-box");
    expect(Number.parseFloat(getLastPropertyValue(range, "height"))).toBeGreaterThanOrEqual(28);
    expect(getLastPropertyValue(range, "touch-action")).toBe("pan-y");

    const rangeFocus = getRuleBody(clean, ".calc-range:focus-visible");
    expect(getLastPropertyValue(rangeFocus, "outline")).toBe("var(--kc-focus-ring)");
    expect(getLastPropertyValue(rangeFocus, "outline-offset")).toBe("2px");

    const webkitThumb = getRuleBody(clean, ".calc-range::-webkit-slider-thumb");
    const mozThumb = getRuleBody(clean, ".calc-range::-moz-range-thumb");
    expect(getLastPropertyValue(webkitThumb, "box-sizing")).toBe("border-box");
    expect(getLastPropertyValue(mozThumb, "box-sizing")).toBe("border-box");
    expect(getLastPropertyValue(webkitThumb, "margin-block-start")).toBe(
      "calc((var(--calc-track-size) - var(--calc-thumb-size)) / 2)",
    );

    expect(
      getPropertyValues(
        getRuleBody(clean, ".calc-range:focus-visible::-webkit-slider-thumb"),
        "box-shadow",
      ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      getPropertyValues(
        getRuleBody(clean, ".calc-range:focus-visible::-moz-range-thumb"),
        "box-shadow",
      ).length,
    ).toBeGreaterThanOrEqual(2);

    const { blocks: coarseBlocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g,
    );
    expect(coarseBlocks.length).toBe(1);
    const coarseRange = getRuleBody(coarseBlocks[0], ".calc-range");
    expect(getLastPropertyValue(coarseRange, "--calc-thumb-size")).toBe("22px");
    expect(Number.parseFloat(getLastPropertyValue(coarseRange, "height"))).toBeGreaterThanOrEqual(
      36,
    );
  });

  it("uses RTL logical properties, mirrors directional chevrons, and guards 360px / 200% zoom reflow", () => {
    expect(clean).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    const ecCol = getRuleBody(clean, ".calc-ec-mix-col");
    expect(getLastPropertyValue(ecCol, "border-inline-start")).toBe("1px solid var(--kc-divider)");
    expect(getLastPropertyValue(ecCol, "padding-inline-start")).toBe("20px");

    const basisEdit = getRuleBody(clean, ".calc-basis-edit");
    expect(getLastPropertyValue(basisEdit, "margin-inline")).toBe("0 -4px");
    expect(clean).toContain(
      '.calc-basis-edit ha-icon[icon="mdi:chevron-right"]:dir(rtl),\n  :host(:dir(rtl)) .calc-basis-edit ha-icon[icon="mdi:chevron-right"]',
    );

    // Tooltip clearance below inline <kc-tooltip> before the range hitbox.
    const tipRow = getRuleBody(clean, ".slider-row.has-tooltip");
    expect(
      Number.parseFloat(getLastPropertyValue(tipRow, "margin-block-end")),
    ).toBeGreaterThanOrEqual(7);
    expect(getLastPropertyValue(getRuleBody(clean, ".calc-tip-label"), "gap")).toBe("8px");

    // Mix bar uses min-height (not rigid height) so 200% text zoom never clips segment percentages.
    const mixBar = getRuleBody(clean, ".mix-ratio-bar");
    expect(getLastPropertyValue(mixBar, "min-height")).toBe("22px");
    expect(mixBar).not.toMatch(/(?:^|;)\s*height\s*:/m);

    // PPM grid reflows smoothly at 200% text zoom while holding 3 columns at 100% zoom.
    const ppmGrid = getRuleBody(clean, ".calc-ppm-grid");
    expect(getLastPropertyValue(ppmGrid, "grid-template-columns")).toBe(
      "repeat(auto-fit, minmax(min(5rem, 100%), 1fr))",
    );

    // Container breakpoints keep strict minmax(0, 1fr) track clamping.
    const { blocks: splitBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*680px\s*\)\s*\{/g,
    );
    expect(splitBlocks.length).toBe(1);
    expect(
      getLastPropertyValue(
        getRuleBody(splitBlocks[0], ".calc-split,\n    .calc-split-ec"),
        "grid-template-columns",
      ),
    ).toBe("minmax(0, 1fr)");
    const narrowEcCol = getRuleBody(splitBlocks[0], ".calc-ec-mix-col");
    expect(getLastPropertyValue(narrowEcCol, "border-inline-start")).toBe("none");
    expect(getLastPropertyValue(narrowEcCol, "border-block-start")).toBe(
      "1px solid var(--kc-divider)",
    );

    const { blocks: subnavBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*560px\s*\)\s*\{/g,
    );
    expect(subnavBlocks.length).toBe(1);
    expect(
      getLastPropertyValue(
        getRuleBody(subnavBlocks[0], ".kc-segmented.calc-subnav"),
        "grid-template-columns",
      ),
    ).toBe("repeat(2, minmax(0, 1fr))");

    const { blocks: tentBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*460px\s*\)\s*\{/g,
    );
    expect(tentBlocks.length).toBe(1);
    expect(getLastPropertyValue(getRuleBody(tentBlocks[0], ".calc-live-tent"), "display")).toBe(
      "none",
    );

    const { blocks: ppmBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*390px\s*\)\s*\{/g,
    );
    expect(ppmBlocks.length).toBe(1);
    expect(
      getLastPropertyValue(getRuleBody(ppmBlocks[0], ".calc-ppm-grid .metric-tile"), "padding"),
    ).toBe("8px");

    // Chart header wraps cleanly inside narrow columns.
    expect(
      getLastPropertyValue(getRuleBody(clean, ".calc-visual .calc-chart-head"), "flex-wrap"),
    ).toBe("wrap");
  });

  it("matches every transitioned selector 1:1 in prefers-reduced-motion and neutralizes thumb hover scaling", () => {
    const { blocks, remainder } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);

    const reducedTransitionSelectors = new Set<string>();
    const reducedTransformSelectors = new Set<string>();
    for (const rm of blocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      const sels = rm[1].split(",").map((s) => s.trim().replace(/\s+/g, " "));
      if (/\btransition\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransitionSelectors.add(s);
      }
      if (/\btransform\s*:\s*none\b/.test(rm[2])) {
        for (const s of sels) reducedTransformSelectors.add(s);
      }
    }

    const animatedSelectors = new Set<string>();
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        animatedSelectors.add(rawSel.trim().replace(/\s+/g, " "));
      }
    }

    expect(animatedSelectors.size).toBeGreaterThanOrEqual(6);
    expect([...reducedTransitionSelectors].sort()).toEqual([...animatedSelectors].sort());
    expect([...reducedTransformSelectors].sort()).toEqual([
      ".calc-range:active::-moz-range-thumb",
      ".calc-range:active::-webkit-slider-thumb",
      ".calc-range:hover::-moz-range-thumb",
      ".calc-range:hover::-webkit-slider-thumb",
    ]);
  });

  it("supports Forced Colors Mode for sliders, active controls, live dots, mix bar, primary tiles, and swatches", () => {
    const { blocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    const forced = blocks[0];

    expect(forced).toContain(".calc-live-dot");
    expect(forced).toContain("CanvasText");
    expect(forced).toContain(".calc-subnav-btn.is-active");
    expect(forced).toContain(".kc-chip.is-filter.calc-preset-chip.is-active");
    expect(forced).toContain("HighlightText");
    expect(forced).toContain(".calc-basis-edit");
    expect(forced).toContain(".calc-range::-webkit-slider-runnable-track");
    expect(forced).toContain(".calc-range::-webkit-slider-thumb");
    expect(forced).toContain(".calc-range::-moz-range-track");
    expect(forced).toContain(".calc-range::-moz-range-thumb");
    expect(forced).toContain(".mix-ratio-bar");
    expect(forced).toContain(".mix-seg-tap");
    expect(forced).toContain(".mix-seg-ro");
    expect(forced).toContain(".metric-tile.is-primary");
    expect(forced).toContain(".calc-status-pill");
    expect(forced).toContain("forced-color-adjust: none");
  });
});
