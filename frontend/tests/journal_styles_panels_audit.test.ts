/**
 * Regression & design-system invariant tests for `frontend/src/cards/journal/styles_panels.ts`.
 *
 * Verifies CSS syntax & `color-mix()` fallbacks, Light/Dark WCAG 2.1 AA contrast across
 * composer/edit/export/trichome/AI/lightbox panel controls, cascade specificity against
 * shared `tokens.ts` and `styles_timeline.ts` rules, RTL logical properties, native control
 * typography, optical pill padding, touch targets, 360px overflow guards, and self-contained
 * `prefers-reduced-motion: reduce` overrides.
 */

import { describe, expect, it } from "vitest";

import { TAG_COLORS } from "../src/cards/journal/formatters.ts";
import { JOURNAL_PANELS_STYLES } from "../src/cards/journal/styles_panels.ts";
import { JOURNAL_TIMELINE_STYLES } from "../src/cards/journal/styles_timeline.ts";
import { KC_TOKENS } from "../src/styles/tokens.ts";

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

interface HaThemePalette {
  name: string;
  vars: Record<string, string>;
  cardBg: Rgb;
  checkGlyph: Rgb;
}

const HA_THEMES: readonly HaThemePalette[] = [
  {
    name: "HA Light (#f0f0f0)",
    cardBg: [255, 255, 255],
    checkGlyph: [255, 255, 255],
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
    checkGlyph: [255, 255, 255],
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
    checkGlyph: [16, 16, 16],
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

function extractMediaBlocks(
  cssText: string,
  mediaQueryRe: RegExp,
): { blocks: string[]; remainder: string } {
  const blocks: string[] = [];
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
    expect(closeBrace, "Unclosed @media block").toBeGreaterThan(openBrace);
    remainder += cssText.slice(cursor, start);
    blocks.push(cssText.slice(openBrace + 1, closeBrace));
    cursor = closeBrace + 1;
  }
  remainder += cssText.slice(cursor);
  return { blocks, remainder };
}

describe("journal/styles_panels.ts structural, RTL, and motion invariants", () => {
  const cleanCss = stripCssComments(JOURNAL_PANELS_STYLES.cssText);

  it("keeps balanced braces/parentheses, valid color-mix() fallbacks, and no forbidden patterns", () => {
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
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }
    for (const m of cleanCss.matchAll(
      /color-mix\([^;{}]*var\((--(?:primary|secondary)-text-color)\)/g,
    )) {
      expect.fail(`${m[1]} inside color-mix() lacks a fallback value`);
    }

    expect(cleanCss).not.toContain(":host-context");
    expect(cleanCss).not.toContain("--disabled-text-color");
    expect(cleanCss).not.toContain("--secondary-text-color");
    expect(cleanCss).not.toMatch(/\boutline\s*:\s*\d+px\s+solid\s+var\(--kc-focus-ring\)/);
    expect(cleanCss).not.toMatch(/\bbox-shadow\s*:[^;]*var\(--kc-focus-ring\)/);
  });

  it("uses logical horizontal properties without physical left/right offsets", () => {
    expect(cleanCss).not.toMatch(
      /(?:^|[;{\s])(?:margin-left|margin-right|padding-left|padding-right|border-left|border-right|left|right)\s*:/,
    );
    expect(cleanCss).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);
    expect(cleanCss).toContain("margin-inline-start: auto");
    expect(cleanCss).toContain("border-inline-start: 3px solid var(--kc-warn-accent)");
  });

  it("guards every CSS transition and animation with a selector-matched prefers-reduced-motion rule", () => {
    const { blocks, remainder } = extractMediaBlocks(
      cleanCss,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBeGreaterThanOrEqual(1);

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

    const animatedSelectors: string[] = [];
    for (const m of remainder.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        const sel = rawSel.trim().replace(/\s+/g, " ");
        animatedSelectors.push(sel);
        expect(
          reducedSelectors.has(sel),
          `Transitioned/animated selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
        ).toBe(true);
      }
    }
    expect(animatedSelectors).toContain(".jr-link-btn");
    expect(animatedSelectors).toContain(".kc-chip.jr-more-tags-btn");
  });
});

describe("journal/styles_panels.ts WCAG 2.1 AA contrast across Light, HA Core Light, and Dark themes", () => {
  const hostTokens = extractHostTokens();
  const cssText = JOURNAL_PANELS_STYLES.cssText;

  it("clears AA contrast on recessed panel close, link-button rest/hover, trichome, and AI provenance text", () => {
    const closeColor = getPropertyValue(getRuleBody(cssText, ".jr-panel-close"), "color");
    const linkRestColor = getPropertyValue(getRuleBody(cssText, ".jr-link-btn"), "color");
    const linkHoverColor = getPropertyValue(
      getRuleBody(cssText, ".jr-link-btn:hover:not(:disabled)"),
      "color",
    );
    const linkHoverBg = getPropertyValue(
      getRuleBody(cssText, ".jr-link-btn:hover:not(:disabled)"),
      "background",
    );
    const triErrColor = getPropertyValue(getRuleBody(cssText, ".jr-trichome-err"), "color");
    const triSummaryColor = getPropertyValue(getRuleBody(cssText, ".jr-trichome-summary"), "color");
    const aiProvColor = getPropertyValue(getRuleBody(cssText, ".jr-ai-provenance"), "color");
    const aiBadgeBg = getPropertyValue(getRuleBody(cssText, ".jr-ai-badge"), "background");
    const aiBadgeIcon = getPropertyValue(getRuleBody(cssText, ".jr-ai-badge ha-icon"), "color");
    const aiQuoteAccent = getPropertyValue(
      getRuleBody(JOURNAL_TIMELINE_STYLES.cssText, ".jr-item.is-ai-check .jr-item-content"),
      "--kc-md-quote-accent",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const recessedBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], env),
        theme.cardBg,
      );
      const highlightedBg = compositeOver(
        evalCssColor("color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent)", env),
        theme.cardBg,
      );
      const recessedHoverBg = compositeOver(evalCssColor(linkHoverBg, env), recessedBg);
      const highlightedHoverBg = compositeOver(evalCssColor(linkHoverBg, env), highlightedBg);

      expect(
        contrastRatio(compositeOver(evalCssColor(closeColor, env), recessedBg), recessedBg),
        `${theme.name}: .jr-panel-close on recessed panel`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(linkRestColor, env), recessedBg), recessedBg),
        `${theme.name}: .jr-link-btn at rest on recessed panel`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(
          compositeOver(evalCssColor(linkHoverColor, env), recessedHoverBg),
          recessedHoverBg,
        ),
        `${theme.name}: .jr-link-btn:hover on recessed panel`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(
          compositeOver(evalCssColor(linkHoverColor, env), highlightedHoverBg),
          highlightedHoverBg,
        ),
        `${theme.name}: .jr-link-btn:hover on highlighted timeline row`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(triErrColor, env), theme.cardBg), theme.cardBg),
        `${theme.name}: .jr-trichome-err on card`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(
          compositeOver(evalCssColor(triSummaryColor, env), highlightedBg),
          highlightedBg,
        ),
        `${theme.name}: .jr-trichome-summary on highlighted row`,
      ).toBeGreaterThanOrEqual(4.5);

      expect(
        contrastRatio(compositeOver(evalCssColor(aiProvColor, env), highlightedBg), highlightedBg),
        `${theme.name}: .jr-ai-provenance on highlighted row`,
      ).toBeGreaterThanOrEqual(4.5);

      const badgeBgRgb = compositeOver(evalCssColor(aiBadgeBg, env), theme.cardBg);
      const primaryTextRgb = compositeOver(
        evalCssColor("var(--primary-text-color)", env),
        badgeBgRgb,
      );
      expect(
        contrastRatio(primaryTextRgb, badgeBgRgb),
        `${theme.name}: .jr-ai-badge text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(aiBadgeIcon, env), badgeBgRgb), badgeBgRgb),
        `${theme.name}: .jr-ai-badge icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const quoteRgb = compositeOver(evalCssColor(aiQuoteAccent, env), recessedBg);
      expect(
        contrastRatio(quoteRgb, recessedBg),
        `${theme.name}: .jr-item.is-ai-check .jr-item-content blockquote accent on recessed surface`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears AA contrast across every preset TAG_COLOR on category pills, active toggles, guard note, checkbox, and lightbox actions", () => {
    const pillBase = getRuleBody(cssText, ".kc-chip.jr-cat-pill");
    const pillIcon = getPropertyValue(
      getRuleBody(cssText, ".kc-chip.jr-cat-pill ha-icon"),
      "color",
    );
    const stripInsetShadow = (val: string) => val.replace(/^inset\s+0\s+0\s+0\s+[\d.]+px\s+/, "");
    const pillHoverBorder = stripInsetShadow(
      getPropertyValue(
        getRuleBody(cssText, ".kc-chip.jr-cat-pill:hover:where(:not(:disabled):not(.is-selected))"),
        "box-shadow",
      ),
    );
    const pillSelBody = getRuleBody(cssText, ".kc-chip.is-filter.jr-cat-pill.is-selected");
    const pillSelBorder = stripInsetShadow(getPropertyValue(pillSelBody, "box-shadow"));
    const pillSelBg = getPropertyValue(pillSelBody, "background");
    const moreHoverBorder = getPropertyValue(
      getRuleBody(cssText, ".kc-chip.jr-more-tags-btn:hover:where(:not(:disabled))"),
      "border-color",
    );
    const optActiveBody = getRuleBody(cssText, ".jr-photo-opts .kc-btn-secondary.is-active");
    const optActiveBorder = stripInsetShadow(getPropertyValue(optActiveBody, "box-shadow"));
    const optActiveBg = getPropertyValue(optActiveBody, "background");
    const guardBody = getRuleBody(cssText, ".jr-guard-note");
    const guardBg = getPropertyValue(guardBody, "background");
    const guardStripe = getPropertyValue(guardBody, "border-inline-start").replace(
      /^3px solid\s+/,
      "",
    );
    const guardIcon = getPropertyValue(getRuleBody(cssText, ".jr-guard-note ha-icon"), "color");
    const checkboxAccent = getPropertyValue(
      getRuleBody(cssText, '.jr-export-toggle input[type="checkbox"]'),
      "accent-color",
    );
    const lbActiveBody = getRuleBody(cssText, ".kc-icon-btn.jr-lb-icon-btn.is-active");
    const lbActiveBorder = stripInsetShadow(getPropertyValue(lbActiveBody, "box-shadow"));
    const lbActiveBg = getPropertyValue(lbActiveBody, "background");
    const lbActiveColor = getPropertyValue(lbActiveBody, "color");
    const lbConfirmWarnBg = getPropertyValue(
      getRuleBody(cssText, ".jr-lightbox-confirm .kc-confirm-bar.is-warn.jr-confirm-bar"),
      "background",
    );

    const catColors = [...new Set([...Object.values(TAG_COLORS), ""])];

    for (const theme of HA_THEMES) {
      const baseEnv = { ...theme.vars, ...hostTokens };
      const recessedBg = compositeOver(
        evalCssColor(hostTokens["--kc-surface-recessed"], baseEnv),
        theme.cardBg,
      );

      expect(
        contrastRatio(
          compositeOver(evalCssColor(getPropertyValue(pillBase, "color"), baseEnv), theme.cardBg),
          theme.cardBg,
        ),
        `${theme.name}: .kc-chip.jr-cat-pill label`,
      ).toBeGreaterThanOrEqual(4.5);

      for (const catColor of catColors) {
        const env = catColor ? { ...baseEnv, "--cat-color": catColor } : baseEnv;
        const label = catColor || "fallback";
        const selBgRgb = compositeOver(evalCssColor(pillSelBg, env), recessedBg);
        expect(
          contrastRatio(compositeOver(evalCssColor(pillIcon, env), selBgRgb), selBgRgb),
          `${theme.name}: selected pill icon (${label})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositeOver(evalCssColor(pillSelBorder, env), recessedBg), recessedBg),
          `${theme.name}: selected pill border (${label})`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(compositeOver(evalCssColor(pillHoverBorder, env), recessedBg), recessedBg),
          `${theme.name}: hover pill border (${label})`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      expect(
        contrastRatio(
          compositeOver(evalCssColor(moreHoverBorder, baseEnv), recessedBg),
          recessedBg,
        ),
        `${theme.name}: .kc-chip.jr-more-tags-btn:hover border`,
      ).toBeGreaterThanOrEqual(3.0);

      const optBgRgb = compositeOver(evalCssColor(optActiveBg, baseEnv), recessedBg);
      expect(
        contrastRatio(
          compositeOver(evalCssColor(optActiveBorder, baseEnv), recessedBg),
          recessedBg,
        ),
        `${theme.name}: .jr-photo-opts active border`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(evalCssColor("var(--primary-text-color)", baseEnv), optBgRgb),
          optBgRgb,
        ),
        `${theme.name}: .jr-photo-opts active text`,
      ).toBeGreaterThanOrEqual(4.5);

      const guardBgRgb = compositeOver(evalCssColor(guardBg, baseEnv), recessedBg);
      expect(
        contrastRatio(compositeOver(evalCssColor(guardStripe, baseEnv), recessedBg), recessedBg),
        `${theme.name}: .jr-guard-note 3px start border`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(guardIcon, baseEnv), guardBgRgb), guardBgRgb),
        `${theme.name}: .jr-guard-note icon`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(
          compositeOver(evalCssColor("var(--primary-text-color)", baseEnv), guardBgRgb),
          guardBgRgb,
        ),
        `${theme.name}: .jr-guard-note text`,
      ).toBeGreaterThanOrEqual(4.5);

      const checkRgb = compositeOver(evalCssColor(checkboxAccent, baseEnv), recessedBg);
      expect(
        contrastRatio(checkRgb, recessedBg),
        `${theme.name}: checkbox accent against panel`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(theme.checkGlyph, checkRgb),
        `${theme.name}: checkbox checkmark glyph contrast`,
      ).toBeGreaterThanOrEqual(3.0);

      const lbActBgRgb = compositeOver(evalCssColor(lbActiveBg, baseEnv), theme.cardBg);
      expect(
        contrastRatio(
          compositeOver(evalCssColor(lbActiveBorder, baseEnv), theme.cardBg),
          theme.cardBg,
        ),
        `${theme.name}: .kc-icon-btn.jr-lb-icon-btn.is-active border`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(lbActiveColor, baseEnv), lbActBgRgb), lbActBgRgb),
        `${theme.name}: .kc-icon-btn.jr-lb-icon-btn.is-active icon`,
      ).toBeGreaterThanOrEqual(3.0);

      const warnBgRgb = compositeOver(evalCssColor(lbConfirmWarnBg, baseEnv), theme.cardBg);
      expect(
        contrastRatio(
          compositeOver(evalCssColor("var(--primary-text-color)", baseEnv), warnBgRgb),
          warnBgRgb,
        ),
        `${theme.name}: lightbox unlink warning confirm text`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("journal/styles_panels.ts cascade, typography, optical padding, touch target, and 360px layout guards", () => {
  const cssText = JOURNAL_PANELS_STYLES.cssText;

  it("sets font: inherit, symmetric padding, text-box trim, and icon alignment on .jr-link-btn without duplicating padding on .jr-content-toggle", () => {
    const linkBtn = getRuleBody(cssText, ".jr-link-btn");
    expect(linkBtn).toContain("font: inherit");
    expect(linkBtn).toContain("margin: 0");
    expect(linkBtn).toContain("padding: 4px 8px");
    expect(linkBtn).toContain("min-height: 28px");
    expect(linkBtn).toContain("text-align: start");

    const linkIcon = getRuleBody(cssText, ".jr-link-btn ha-icon");
    expect(linkIcon).toContain("display: inline-flex");
    expect(linkIcon).not.toContain("translateY");
    expect(cssText).toContain("text-box: trim-both cap alphabetic");

    const contentToggle = getRuleBody(JOURNAL_TIMELINE_STYLES.cssText, ".jr-content-toggle");
    expect(contentToggle).toContain("margin-inline-start: -8px");
    expect(contentToggle).not.toMatch(/\bpadding\s*:/);
  });

  it("preserves shared optical padding-block via padding-inline on .jr-lb-note-btn and .jr-export-actions without fixed height clipping", () => {
    const lbNoteBtn = getRuleBody(cssText, ".jr-lb-note-btn");
    expect(lbNoteBtn).toContain("min-height: 34px");
    expect(lbNoteBtn).toContain("padding-inline: 10px");
    expect(lbNoteBtn).not.toMatch(/(?:^|;)\s*padding\s*:/);

    const exportBtns = getRuleBody(
      cssText,
      ".jr-export-actions .kc-btn-tonal,\n  .jr-export-actions .kc-btn-secondary",
    );
    expect(exportBtns).toContain("min-height: 36px");
    expect(exportBtns).toContain("padding-inline: 13px");
    expect(exportBtns).not.toMatch(/(?:^|;)\s*height\s*:/);
  });

  it("keeps >= 24px touch targets and >= 12px monospace code floor", () => {
    const closeBtn = getRuleBody(cssText, ".jr-panel-close");
    expect(Number.parseInt(getPropertyValue(closeBtn, "width"), 10)).toBeGreaterThanOrEqual(24);
    expect(Number.parseInt(getPropertyValue(closeBtn, "height"), 10)).toBeGreaterThanOrEqual(24);

    const lbIconBtn = getRuleBody(cssText, ".jr-lb-icon-btn");
    expect(Number.parseInt(getPropertyValue(lbIconBtn, "width"), 10)).toBeGreaterThanOrEqual(24);
    expect(Number.parseInt(getPropertyValue(lbIconBtn, "height"), 10)).toBeGreaterThanOrEqual(24);

    const provSummary = getRuleBody(cssText, ".jr-ai-provenance summary");
    expect(Number.parseInt(getPropertyValue(provSummary, "min-height"), 10)).toBeGreaterThanOrEqual(
      24,
    );

    const provCode = getRuleBody(cssText, ".jr-ai-prov-list code");
    expect(provCode).toContain("font-size: inherit");
  });

  it("protects 360px layout across forms, trichome grid, AI provenance list, composer footer, and lightbox slots", () => {
    const panel = getRuleBody(cssText, ".jr-panel");
    expect(panel).toContain("box-sizing: border-box");
    expect(panel).toContain("min-width: 0");

    const formGrid = getRuleBody(cssText, ".jr-form-grid");
    expect(formGrid).toContain("grid-template-columns: minmax(0, 1fr)");

    const field = getRuleBody(cssText, ".jr-field");
    expect(field).toContain("min-width: 0");

    const formBtns = getRuleBody(cssText, ".jr-form-btns");
    expect(formBtns).toContain("flex-wrap: wrap");
    expect(formBtns).toContain("max-width: 100%");

    const triField = getRuleBody(cssText, ".jr-trichome-grid .jr-field");
    expect(triField).toContain("justify-content: flex-end");

    const provList = getRuleBody(cssText, ".jr-ai-prov-list");
    expect(provList).toContain("grid-template-columns: auto minmax(0, 1fr)");

    const lbConfirmReset = getRuleBody(
      cssText,
      ".jr-lightbox-confirm .kc-confirm-bar.jr-confirm-bar",
    );
    expect(lbConfirmReset).toContain("margin-top: 0");

    const captionInput = getRuleBody(cssText, ".jr-lb-caption-input");
    expect(captionInput).toContain("background-color: var(--kc-surface-card)");

    const { blocks } = extractMediaBlocks(
      stripCssComments(cssText),
      /@media\s*\(\s*max-width\s*:\s*520px\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    expect(blocks[0]).toContain(".jr-lightbox-top-slot");
    expect(blocks[0]).toContain(".jr-lightbox-confirm");
    expect(blocks[0]).toContain(".jr-lightbox-caption-bar");
  });
});
