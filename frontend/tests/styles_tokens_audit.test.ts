/**
 * Regression & design-system invariant tests for `frontend/src/styles/tokens.ts`.
 *
 * Covers CSS syntax & custom-property integrity, Light/Dark WCAG 2.1 AA contrast
 * of focus rings, status accent strips, alert-row affordances, and alert variants,
 * RTL logical properties, 360px overflow/box-sizing guards, hover specificity,
 * minimum font-size floor, and selector-matched `prefers-reduced-motion` rules.
 */

import type { CSSResult } from "lit";
import { describe, expect, it } from "vitest";

import * as tokenExports from "../src/styles/tokens.ts";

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
  const hostBody = getRuleBody(tokenExports.KC_TOKENS.cssText, ":host");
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

describe("styles/tokens.ts structural integrity & syntax", () => {
  const styleEntries: [string, CSSResult][] = Object.entries(tokenExports);

  it("keeps balanced braces/parentheses and valid color-mix() syntax in every exported sheet", () => {
    expect(styleEntries.length).toBeGreaterThanOrEqual(18);
    for (const [name, sheet] of styleEntries) {
      const clean = stripCssComments(sheet.cssText);
      let braces = 0;
      let parens = 0;
      for (const ch of clean) {
        if (ch === "{") braces += 1;
        else if (ch === "}") braces -= 1;
        else if (ch === "(") parens += 1;
        else if (ch === ")") parens -= 1;
        expect(braces, `${name}: unmatched closing brace`).toBeGreaterThanOrEqual(0);
        expect(parens, `${name}: unmatched closing paren`).toBeGreaterThanOrEqual(0);
      }
      expect(braces, `${name}: unclosed brace`).toBe(0);
      expect(parens, `${name}: unclosed paren`).toBe(0);

      for (const m of clean.matchAll(/color-mix\(([^;{}]+)/g)) {
        expect(m[1].trim().startsWith("in srgb,"), `${name}: invalid color-mix(${m[1]})`).toBe(
          true,
        );
      }
    }
  });

  it("provides fallbacks on every color-mix() reference to --primary-text-color or --secondary-text-color", () => {
    for (const [name, sheet] of styleEntries) {
      const clean = stripCssComments(sheet.cssText);
      for (const m of clean.matchAll(
        /color-mix\([^;{}]*var\((--(?:primary|secondary)-text-color)\)/g,
      )) {
        expect.fail(`${name}: ${m[1]} inside color-mix() lacks a fallback value`);
      }
    }
  });

  it("guards every CSS transition and animation with a matching prefers-reduced-motion rule", () => {
    for (const [name, sheet] of styleEntries) {
      const clean = stripCssComments(sheet.cssText);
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
            `${name}: animated/transitioned selector "${sel}" missing from @media (prefers-reduced-motion: reduce)`,
          ).toBe(true);
        }
      }
    }
  });
});

describe("styles/tokens.ts WCAG 2.1 AA contrast across Light, HA Core Light, and Dark themes", () => {
  const hostTokens = extractHostTokens();

  it("clears >= 3.0:1 focus-ring contrast across card, subtle, and dark media surfaces", () => {
    const focusRing = hostTokens["--kc-focus-ring"];
    expect(focusRing).toBeDefined();
    expect(focusRing.startsWith("2px solid ")).toBe(true);
    const ringColorExpr = focusRing.slice("2px solid ".length);
    const darkStage: Rgb = [13, 17, 23];

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const ringRgb = compositeOver(evalCssColor(ringColorExpr, env), theme.cardBg);
      const subtleRgb = compositeOver(
        evalCssColor(hostTokens["--kc-surface-subtle"], env),
        theme.cardBg,
      );
      expect(
        contrastRatio(ringRgb, theme.cardBg),
        `${theme.name}: focus ring on card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(ringRgb, subtleRgb),
        `${theme.name}: focus ring on subtle surface`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(ringRgb, darkStage),
        `${theme.name}: focus ring on dark media stage`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 3.0:1 contrast on all 7 status accent strips and standby state-tone-grey icon circles", () => {
    const tones = ["green", "blue", "amber", "orange", "red", "cyan", "grey"] as const;
    const statusCss = tokenExports.KC_STATUS_TONE_STYLES.cssText;

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      for (const tone of tones) {
        const body = getRuleBody(statusCss, `ha-card.tone-${tone}`);
        const accentExpr = getPropertyValue(body, "--kc-status-accent");
        const barRgb = compositeOver(evalCssColor(accentExpr, env), theme.cardBg);
        expect(
          contrastRatio(barRgb, theme.cardBg),
          `${theme.name}: ha-card.tone-${tone} accent strip`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      // Verify state-tone-grey icon circle formula used by status-card (.st-icon-wrap: 72% mix over 16% tint)
      const stateGreyBody = getRuleBody(statusCss, "ha-card.state-tone-grey");
      const stateGreyExpr = getPropertyValue(stateGreyBody, "--kc-state-accent");
      const stateEnv = { ...env, "--kc-state-accent": stateGreyExpr };
      const circleBg = compositeOver(
        evalCssColor("color-mix(in srgb, var(--kc-state-accent) 16%, transparent)", stateEnv),
        theme.cardBg,
      );
      const iconFg = compositeOver(
        evalCssColor(
          "color-mix(in srgb, var(--kc-state-accent) 72%, var(--primary-text-color))",
          stateEnv,
        ),
        circleBg,
      );
      expect(
        contrastRatio(iconFg, circleBg),
        `${theme.name}: state-tone-grey icon contrast`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 3.0:1 contrast for .kc-alert-row-affordance across all alert severities", () => {
    const rowCss = tokenExports.KC_ALERT_ROW_STYLES.cssText;
    const affBody = getRuleBody(rowCss, ".kc-alert-row-affordance");
    const affColorExpr = getPropertyValue(affBody, "color");
    const affOpacity = Number.parseFloat(getPropertyValue(affBody, "opacity"));

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      for (const sev of ["sev-error", "sev-warning", "sev-info"] as const) {
        const sevBody = getRuleBody(rowCss, `.kc-alert-row.${sev}`);
        const sevColorExpr = getPropertyValue(sevBody, "--kc-alert-color");
        const rowEnv = { ...env, "--kc-alert-color": sevColorExpr };
        const rowBg = compositeOver(
          evalCssColor("color-mix(in srgb, var(--kc-alert-color) 11%, transparent)", rowEnv),
          theme.cardBg,
        );
        const rawIcon = evalCssColor(affColorExpr, rowEnv);
        const iconRgb = compositeOver(
          [rawIcon[0], rawIcon[1], rawIcon[2], rawIcon[3] * affOpacity],
          rowBg,
        );
        expect(
          contrastRatio(iconRgb, rowBg),
          `${theme.name}: .kc-alert-row.${sev} .kc-alert-row-affordance`,
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it("defines .kc-alert.is-ok with AA text (>= 4.5:1) and icon (>= 3.0:1) contrast", () => {
    const alertCss = tokenExports.KC_ALERT_STYLES.cssText;
    const okBody = getRuleBody(alertCss, ".kc-alert.is-ok");
    const okBgExpr = getPropertyValue(okBody, "background");
    const okTextExpr = getPropertyValue(okBody, "color");
    const okIconBody = getRuleBody(alertCss, ".kc-alert.is-ok .kc-alert-body ha-icon");
    const okIconExpr = getPropertyValue(okIconBody, "color");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const bg = compositeOver(evalCssColor(okBgExpr, env), theme.cardBg);
      const fg = compositeOver(evalCssColor(okTextExpr, env), bg);
      const icon = compositeOver(evalCssColor(okIconExpr, env), bg);
      expect(contrastRatio(fg, bg), `${theme.name}: .kc-alert.is-ok text`).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(icon, bg), `${theme.name}: .kc-alert.is-ok icon`).toBeGreaterThanOrEqual(
        3.0,
      );
    }

    expect(alertCss).toContain(".kc-alert:is(.is-error, .is-warn, .is-info, .is-ok)");
  });
});

describe("styles/tokens.ts RTL, 360px overflow, hover specificity, and readability guards", () => {
  it("uses logical directional properties in .kc-alert-dismiss, .kc-md blockquote, and .kc-drill-icon", () => {
    const alertDismiss = getRuleBody(tokenExports.KC_ALERT_STYLES.cssText, ".kc-alert-dismiss");
    expect(alertDismiss).toContain("margin-inline: 0 -4px");
    expect(alertDismiss).not.toMatch(/\bmargin\s*:\s*-4px\s+-4px\s+-4px\s+0/);

    const quote = getRuleBody(tokenExports.KC_MARKDOWN_STYLES.cssText, ".kc-md blockquote");
    expect(quote).toContain("border-start-end-radius: var(--kc-radius-s)");
    expect(quote).toContain("border-end-end-radius: var(--kc-radius-s)");
    expect(quote).not.toMatch(/\bborder-radius\s*:\s*0\s+/);

    const chromeCss = tokenExports.KC_CARD_CHROME_STYLES.cssText;
    expect(chromeCss).toContain('.kc-drill-icon[icon="mdi:chevron-right"]:dir(rtl)');
    expect(chromeCss).toContain(':host(:dir(rtl)) .kc-drill-icon[icon="mdi:chevron-right"]');
  });

  it("enforces box-sizing, flex/grid shrinking, and wrapping guards for 360px zero-overflow", () => {
    const alertRow = getRuleBody(tokenExports.KC_ALERT_ROW_STYLES.cssText, ".kc-alert-row");
    expect(alertRow).toContain("box-sizing: border-box");
    expect(alertRow).toContain("--kc-alert-color:");

    const alertBody = getRuleBody(tokenExports.KC_ALERT_STYLES.cssText, ".kc-alert-body");
    expect(alertBody).toContain("min-width: 0");
    expect(alertBody).toContain("overflow-wrap: anywhere");

    const alertBanner = getRuleBody(
      tokenExports.KC_ALERT_BANNER_STYLES.cssText,
      ".kc-alert-banner",
    );
    expect(alertBanner).toContain("box-sizing: border-box");
    expect(alertBanner).toContain("overflow-wrap: anywhere");

    const select = getRuleBody(tokenExports.KC_SELECT_STYLES.cssText, ".kc-select");
    expect(select).toContain("min-width: 0");
    expect(select).toContain("max-width: 100%");

    const input = getRuleBody(tokenExports.KC_INPUT_STYLES.cssText, ".kc-input,\n  .kc-textarea");
    expect(input).toContain("min-width: 0");
    expect(input).toContain("max-width: 100%");

    const confirmText = getRuleBody(tokenExports.KC_CONFIRM_BAR_STYLES.cssText, ".kc-confirm-text");
    expect(confirmText).toContain("overflow-wrap: anywhere");

    const confirmActions = getRuleBody(
      tokenExports.KC_CONFIRM_BAR_STYLES.cssText,
      ".kc-confirm-actions",
    );
    expect(confirmActions).toContain("flex-wrap: wrap");
    expect(confirmActions).toContain("max-width: 100%");
  });

  it("keeps button hover specificity at (0,2,0) via :where() and completes .kc-retry-btn states", () => {
    const btnCss = tokenExports.KC_BUTTON_STYLES.cssText;
    expect(btnCss).toContain(".kc-btn-tonal:hover:where(:not(:disabled))");
    expect(btnCss).toContain(".kc-btn-secondary:hover:where(:not(:disabled))");
    expect(btnCss).toContain(".kc-icon-btn:hover:where(:not(:disabled))");

    const chromeCss = tokenExports.KC_CARD_CHROME_STYLES.cssText;
    expect(chromeCss).toContain(".kc-retry-btn:hover:where(:not(:disabled))");
    expect(chromeCss).toContain(".kc-retry-btn:disabled");
    const retryIcon = getRuleBody(chromeCss, ".kc-retry-btn ha-icon");
    expect(retryIcon).toContain("display: inline-flex");
    expect(retryIcon).toContain("width: var(--mdc-icon-size, 14px)");
  });

  it("keeps markdown inline and fenced code at or above the 12px readability floor", () => {
    const mdCode = getRuleBody(tokenExports.KC_MARKDOWN_STYLES.cssText, ".kc-md code");
    expect(mdCode).toContain("font-size: max(var(--kc-font-xs), 0.875em)");

    const fencedCode = getRuleBody(
      tokenExports.KC_MARKDOWN_STYLES.cssText,
      ".kc-md .ai-md-code code",
    );
    expect(fencedCode).toContain("font-size: inherit");
  });
});
