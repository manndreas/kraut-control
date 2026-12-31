/**
 * Regression & design-system invariant tests for `frontend/src/cards/settings/styles.ts`.
 *
 * Covers CSS syntax & custom-property fallback integrity, Light/Core-Light/Dark/unthemed
 * WCAG 2.1 AA contrast (switches, gutter bars, hint stripes, active borders, error text),
 * container-query nesting (`:host` -> `ha-card` + nested `kc-settings-detail`),
 * optical pill padding, native control typography resets, RTL mirroring, Forced Colors
 * Mode support, >= 24px touch targets, 360px overflow guards, and selector-matched
 * `prefers-reduced-motion: reduce` rules.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { SETTINGS_CARD_STYLES } from "../src/cards/settings/styles.ts";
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

const SETTINGS_CSS = SETTINGS_CARD_STYLES.map((sheet) => sheet.cssText).join("\n");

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

function extractCombinedHostTokens(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const sheetText of [KC_TOKENS.cssText, SETTINGS_CSS]) {
    const hostBody = getRuleBody(sheetText, ":host");
    for (const m of hostBody.matchAll(/(--(?:kc|sh)-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      out[m[1]] = m[2].trim().replace(/\s+/g, " ");
    }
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

describe("settings/styles.ts structural integrity, hygiene & motion", () => {
  const clean = stripCssComments(SETTINGS_CSS);

  it("keeps balanced braces/parentheses, valid color-mix(), and fallbacks on every text token inside color-mix()", () => {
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
      expect(m[1].trim().startsWith("in srgb,")).toBe(true);
    }

    const unbackedMix = clean.match(/color-mix\([^;{}]*var\(--(?:primary|secondary)-text-color\)/g);
    expect(unbackedMix).toBeNull();
  });

  it("forbids :host-context(), invalid focus-ring shorthands, sub-12px fonts, and unmixed low-contrast HA tokens", () => {
    expect(clean).not.toContain(":host-context");
    expect(clean).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/box-shadow\s*:\s*[^;]*var\(--kc-focus-ring\)/);

    // Every <summary> focus ring uses negative offset so it stays inside the summary border box.
    expect(
      getPropertyValue(getRuleBody(clean, ".sh-inactive-summary:focus-visible"), "outline"),
    ).toBe("var(--kc-focus-ring)");
    expect(
      getPropertyValue(getRuleBody(clean, ".sh-inactive-summary:focus-visible"), "outline-offset"),
    ).toBe("-2px");
    expect(
      getPropertyValue(getRuleBody(clean, ".sh-unconfigured-summary:focus-visible"), "outline"),
    ).toBe("var(--kc-focus-ring)");
    expect(
      getPropertyValue(
        getRuleBody(clean, ".sh-unconfigured-summary:focus-visible"),
        "outline-offset",
      ),
    ).toBe("-2px");

    // No raw --disabled-text-color or raw --secondary-text-color; raw primary/warning only inside color-mix().
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toContain("--secondary-text-color");
    for (const rawDecl of clean.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
      expect(decl, `Raw --warning-color outside color-mix(): ${decl}`).not.toContain(
        "--warning-color",
      );
    }

    // Readability floor: zero font-size declarations below 12px.
    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1])).toBeGreaterThanOrEqual(12);
    }
  });

  it("matches every transitioned selector 1:1 in @media (prefers-reduced-motion: reduce) with zero dead selectors", () => {
    const { blocks, remainder } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);

    const reducedSelectors = new Set<string>();
    for (const rm of blocks[0].matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
      if (/\b(?:transition|animation)\s*:\s*none\b/.test(rm[2])) {
        for (const s of rm[1].split(",")) {
          reducedSelectors.add(s.trim().replace(/\s+/g, " "));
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

    expect(animatedSelectors.size).toBeGreaterThan(0);
    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });

  it("has zero dead sh-* CSS classes and zero duplicate top-level selectors", () => {
    const settingsDir = path.resolve(import.meta.dirname, "../src/cards/settings");
    const siblingSrc = fs
      .readdirSync(settingsDir)
      .filter((f) => f.endsWith(".ts") && !f.startsWith("styles"))
      .map((f) => fs.readFileSync(path.join(settingsDir, f), "utf8"))
      .join("\n");

    for (const m of clean.matchAll(/\.(sh-[a-z0-9-]+)/g)) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(siblingSrc), `Dead CSS class .${cls} in settings/styles.ts`).toBe(true);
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

describe("settings/styles.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const hostTokens = extractCombinedHostTokens();

  it("clears >= 3.0:1 non-text contrast on custom role=switch OFF and ON states across surfaces", () => {
    const switchRule = getRuleBody(SETTINGS_CSS, ".sh-switch-btn");
    const switchOnRule = getRuleBody(SETTINGS_CSS, ".sh-switch-btn.is-on");
    const thumbRule = getRuleBody(SETTINGS_CSS, ".sh-switch-thumb");
    const thumbOnRule = getRuleBody(SETTINGS_CSS, ".sh-switch-btn.is-on .sh-switch-thumb");

    const offBorder = getPropertyValue(switchRule, "border").split("solid ")[1];
    const offTrackBg = getPropertyValue(switchRule, "background");
    const offThumbBg = getPropertyValue(thumbRule, "background");
    const onTrackBg = getPropertyValue(switchOnRule, "background");
    const onThumbBg = getPropertyValue(thumbOnRule, "background");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const highlighted = compositeOver(
        evalCssColor("color-mix(in srgb, var(--primary-color, #03a9f4) 11%, transparent)", env),
        card,
      );

      const offTrackRgb = compositeOver(evalCssColor(offTrackBg, env), card);
      const offBorderRgb = compositeOver(evalCssColor(offBorder, env), card);
      const offThumbRgb = compositeOver(evalCssColor(offThumbBg, env), offTrackRgb);
      const onTrackRgb = compositeOver(evalCssColor(onTrackBg, env), card);
      const onThumbRgb = compositeOver(evalCssColor(onThumbBg, env), onTrackRgb);

      expect(
        contrastRatio(offBorderRgb, card),
        `${theme.name}: switch OFF border on card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(offBorderRgb, recessed),
        `${theme.name}: switch OFF border on pair-slot`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(offThumbRgb, offTrackRgb),
        `${theme.name}: switch OFF thumb on track`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(onTrackRgb, card),
        `${theme.name}: switch ON track on card`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(onTrackRgb, recessed),
        `${theme.name}: switch ON track on pair-slot`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(onTrackRgb, highlighted),
        `${theme.name}: switch ON track on highlighted row`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(onThumbRgb, onTrackRgb),
        `${theme.name}: switch ON thumb on track`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 3.0:1 on changed dot, hint start stripes, active limits stripe, and active rail/button accent rings", () => {
    const changedDotBg = getPropertyValue(
      getRuleBody(SETTINGS_CSS, ".sh-changed-dot"),
      "background",
    );

    const warnHintRule = getRuleBody(SETTINGS_CSS, ".sh-hint.is-warn");
    const okHintRule = getRuleBody(SETTINGS_CSS, ".sh-hint.is-ok");
    const infoHintRule = getRuleBody(SETTINGS_CSS, ".sh-hint.is-info");

    const warnBorder = getPropertyValue(warnHintRule, "border-inline-start").split("solid ")[1];
    const okBorder = getPropertyValue(okHintRule, "border-inline-start").split("solid ")[1];
    const infoBorder = getPropertyValue(infoHintRule, "border-inline-start").split("solid ")[1];

    const limitsBannerBorder = getPropertyValue(
      getRuleBody(SETTINGS_CSS, ".kc-alert.sh-limits-banner"),
      "border-inline-start-color",
    );
    const expertActiveRing = getPropertyValue(
      getRuleBody(SETTINGS_CSS, ".kc-chip.sh-expert-toggle.is-active"),
      "box-shadow",
    ).split("1.5px ")[1];
    const linkActiveRing = getPropertyValue(
      getRuleBody(SETTINGS_CSS, ".kc-btn-secondary.sh-link-btn.is-active"),
      "box-shadow",
    ).split("1.5px ")[1];
    const railActiveRing = getPropertyValue(
      getRuleBody(SETTINGS_CSS, ".sh-rail-item.is-active"),
      "box-shadow",
    ).split("1.5px ")[1];
    const shiftActiveRing = getPropertyValue(
      getRuleBody(SETTINGS_CSS, ".sh-shift-toggle-btn.is-active"),
      "box-shadow",
    ).split("1.5px ")[1];

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;

      for (const [label, expr] of [
        ["changed-dot accent", changedDotBg],
        ["limits-banner start stripe", limitsBannerBorder],
        ["expert-toggle.is-active accent ring", expertActiveRing],
        ["link-btn.is-active accent ring", linkActiveRing],
        ["rail-item.is-active accent ring", railActiveRing],
        ["shift-toggle-btn.is-active accent ring", shiftActiveRing],
      ] as const) {
        const fg = compositeOver(evalCssColor(expr, env), card);
        expect(contrastRatio(fg, card), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }

      const warnBg = compositeOver(
        evalCssColor(getPropertyValue(warnHintRule, "background"), env),
        card,
      );
      const okBg = compositeOver(
        evalCssColor(getPropertyValue(okHintRule, "background"), env),
        card,
      );
      const infoBg = compositeOver(
        evalCssColor(getPropertyValue(infoHintRule, "background"), env),
        card,
      );

      expect(
        contrastRatio(compositeOver(evalCssColor(warnBorder, env), warnBg), warnBg),
        `${theme.name}: hint.is-warn stripe`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(okBorder, env), okBg), okBg),
        `${theme.name}: hint.is-ok stripe`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(compositeOver(evalCssColor(infoBorder, env), infoBg), infoBg),
        `${theme.name}: hint.is-info stripe`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("clears >= 4.5:1 text contrast on .sh-shift-error, .sh-diff-next, and muted text over recessed surfaces", () => {
    const shiftErrExpr = getPropertyValue(getRuleBody(SETTINGS_CSS, ".sh-shift-error"), "color");
    const diffNextExpr = getPropertyValue(getRuleBody(SETTINGS_CSS, ".sh-diff-next"), "color");
    const unconfSummaryExpr = getPropertyValue(
      getRuleBody(SETTINGS_CSS, ".sh-unconfigured-summary"),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const hoverBg = compositeOver(evalCssColor("var(--kc-hover-bg)", env), card);

      expect(
        contrastRatio(compositeOver(evalCssColor(shiftErrExpr, env), recessed), recessed),
        `${theme.name}: .sh-shift-error`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(diffNextExpr, env), recessed), recessed),
        `${theme.name}: .sh-diff-next`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(unconfSummaryExpr, env), hoverBg), hoverBg),
        `${theme.name}: .sh-unconfigured-summary`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("settings/styles.ts containers, RTL, optical pills, form controls, and Forced Colors", () => {
  const clean = stripCssComments(SETTINGS_CSS);

  it("defines kc-settings container on :host (not ha-card) and nested kc-settings-detail on split panes", () => {
    const hostRule = getRuleBody(clean, ":host");
    expect(getPropertyValue(hostRule, "container-type")).toBe("inline-size");
    expect(getPropertyValue(hostRule, "container-name")).toBe("kc-settings");

    const cardRule = getRuleBody(clean, "ha-card");
    expect(getPropertyValue(cardRule, "container-type")).toBe("normal");
    expect(getPropertyValue(cardRule, "overflow")).toBe("visible");

    const detailRule = getRuleBody(clean, ".sh-detail");
    expect(getPropertyValue(detailRule, "container-type")).toBe("inline-size");
    expect(getPropertyValue(detailRule, "container-name")).toBe("kc-settings-detail");

    const singleRule = getRuleBody(
      clean,
      ".sh-single-pane,\n  .sh-search-results,\n  .sh-detail-groups",
    );
    expect(getPropertyValue(singleRule, "container-type")).toBe("inline-size");
    expect(getPropertyValue(singleRule, "container-name")).toBe("kc-settings-detail");

    // Verify @container kc-settings queries ha-card padding (valid because container is :host).
    expect(clean).toMatch(
      /@container\s+kc-settings\s*\(\s*max-width:\s*739px\s*\)\s*\{\s*ha-card\s*\{\s*padding:\s*14px\s+16px;/,
    );
    expect(clean).toMatch(/@container\s+kc-settings-detail\s*\(\s*max-width:\s*560px\s*\)/);
  });

  it("uses symmetric pill padding-block (retiring legacy asymmetric hacks) and avoids rigid heights on pill buttons", () => {
    const linkBtn = getRuleBody(clean, ".sh-link-btn");
    expect(getPropertyValue(linkBtn, "min-height")).toBe("36px");
    expect(linkBtn).not.toMatch(/(?:^|;)\s*height\s*:/m);
    expect(getPropertyValue(linkBtn, "padding-block")).toBe("6px");
    expect(getPropertyValue(linkBtn, "padding-inline")).toBe("14px");
    expect(clean).not.toMatch(/\.sh-link-btn\s+ha-icon\s*\{[^}]*transform\s*:\s*none/);

    const compactLinkBtn = getRuleBody(
      clean,
      ".sh-group-head-right .sh-link-btn,\n  .sh-hardware-head .sh-link-btn,\n  .sh-unconfigured-item .sh-link-btn,\n  .sh-wiring-intro-row .sh-link-btn",
    );
    expect(getPropertyValue(compactLinkBtn, "min-height")).toBe("32px");
    expect(compactLinkBtn).not.toMatch(/(?:^|;)\s*height\s*:/m);
    expect(getPropertyValue(compactLinkBtn, "padding-block")).toBe("5px");
    expect(getPropertyValue(compactLinkBtn, "padding-inline")).toBe("10px");

    const expertBtn = getRuleBody(clean, ".kc-chip.sh-expert-toggle");
    expect(getPropertyValue(expertBtn, "min-height")).toBe("36px");
    expect(expertBtn).not.toMatch(/(?:^|;)\s*height\s*:/m);
    expect(getPropertyValue(expertBtn, "padding-block")).toBe("6px");
    expect(getPropertyValue(expertBtn, "padding-inline")).toBe("14px");

    const ctxNavBtn = getRuleBody(clean, ".sh-context-nav-btn");
    expect(getPropertyValue(ctxNavBtn, "min-height")).toBe("28px");
    expect(ctxNavBtn).not.toMatch(/(?:^|;)\s*height\s*:/m);
    expect(getPropertyValue(ctxNavBtn, "padding-block")).toBe("4px");
    expect(getPropertyValue(ctxNavBtn, "padding-inline")).toBe("10px");
  });

  it("applies font: inherit and clean resets on custom native controls, suppresses duplicate search cancel glyph, and fixes textarea height", () => {
    const clearBtn = getRuleBody(clean, ".sh-search-clear");
    expect(getPropertyValue(clearBtn, "font")).toBe("inherit");
    expect(getPropertyValue(clearBtn, "margin")).toBe("0");
    expect(getPropertyValue(clearBtn, "padding")).toBe("0");
    expect(Number.parseFloat(getPropertyValue(clearBtn, "width"))).toBeGreaterThanOrEqual(24);
    expect(Number.parseFloat(getPropertyValue(clearBtn, "height"))).toBeGreaterThanOrEqual(24);

    const railBtn = getRuleBody(clean, ".sh-rail-item,\n  .sh-rail-jump");
    expect(getPropertyValue(railBtn, "font")).toBe("inherit");
    expect(getPropertyValue(railBtn, "margin")).toBe("0");

    const stepBtn = getRuleBody(clean, ".sh-step-btn");
    expect(getPropertyValue(stepBtn, "font")).toBe("inherit");
    expect(getPropertyValue(stepBtn, "margin")).toBe("0");
    expect(getPropertyValue(stepBtn, "padding")).toBe("0");
    expect(Number.parseFloat(getPropertyValue(stepBtn, "width"))).toBeGreaterThanOrEqual(24);
    expect(Number.parseFloat(getPropertyValue(stepBtn, "height"))).toBeGreaterThanOrEqual(24);

    const switchBtn = getRuleBody(clean, ".sh-switch-btn");
    expect(getPropertyValue(switchBtn, "font")).toBe("inherit");
    expect(getPropertyValue(switchBtn, "margin")).toBe("0");
    expect(Number.parseFloat(getPropertyValue(switchBtn, "width"))).toBeGreaterThanOrEqual(24);
    expect(Number.parseFloat(getPropertyValue(switchBtn, "height"))).toBeGreaterThanOrEqual(24);

    const textarea = getRuleBody(clean, ".sh-import-textarea");
    expect(getPropertyValue(textarea, "height")).toBe("auto");
    expect(getPropertyValue(textarea, "font-size")).toBe("var(--kc-font-xs)");

    const cancelGlyph = getRuleBody(clean, ".sh-search-input::-webkit-search-cancel-button");
    expect(getPropertyValue(cancelGlyph, "appearance")).toBe("none");
  });

  it("enforces logical RTL properties, sticky rail header offset, bounded desktop row tracks, narrow side-by-side select, and Forced Colors Mode", () => {
    // No physical directional margin/padding/border/text-align properties.
    expect(clean).not.toMatch(/\b(?:margin|padding|border)-(?:left|right)\s*:/);
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    // Isolated stacking context on card and HA header-height-aware sticky rail.
    expect(getPropertyValue(getRuleBody(clean, "ha-card"), "isolation")).toBe("isolate");
    const rail = getRuleBody(clean, ".sh-rail");
    expect(getPropertyValue(rail, "top")).toBe("calc(var(--header-height, 56px) + 12px)");
    expect(getPropertyValue(rail, "background")).toBe("var(--kc-surface-tonal)");

    // Bounded desktop grid prevents long entity lists from squeezing label column.
    const rowRule = getRuleBody(clean, ".sh-row");
    expect(getPropertyValue(rowRule, "grid-template-columns")).toBe(
      "minmax(180px, 1fr) minmax(200px, min(48%, 360px))",
    );

    // Narrow detail pane keeps .sh-select side-by-side with trailing [↗] button (no width: 100%).
    const detailNarrow = extractAtRuleBlocks(
      clean,
      /@container\s+kc-settings-detail\s*\(\s*max-width:\s*560px\s*\)\s*\{/g,
    ).blocks[0];
    const narrowSelect = getRuleBody(detailNarrow, ".sh-select");
    expect(getPropertyValue(narrowSelect, "flex")).toBe("1 1 0");
    expect(getPropertyValue(narrowSelect, "min-width")).toBe("0");
    expect(getPropertyValue(narrowSelect, "width")).toBe("auto");

    // Complete RTL mirroring for select chevron, switch thumb, and details chevron.
    expect(clean).toContain(".sh-scope-select:dir(rtl),\n  :host(:dir(rtl)) .sh-scope-select");
    expect(clean).toContain(
      ".sh-switch-btn.is-on:dir(rtl) .sh-switch-thumb,\n  :host(:dir(rtl)) .sh-switch-btn.is-on .sh-switch-thumb",
    );
    expect(clean).toContain(
      ".sh-inactive-chevron:dir(rtl),\n  :host(:dir(rtl)) .sh-inactive-chevron",
    );
    expect(clean).toContain(
      ".sh-inactive-block[open]:dir(rtl) .sh-inactive-chevron,\n  :host(:dir(rtl)) .sh-inactive-block[open] .sh-inactive-chevron",
    );

    // 360px overflow truncation for long button labels inside .sh-link-btn.
    const linkSpan = getRuleBody(clean, ".sh-link-btn > span");
    expect(getPropertyValue(linkSpan, "overflow")).toBe("hidden");
    expect(getPropertyValue(linkSpan, "text-overflow")).toBe("ellipsis");

    // Forced Colors Mode keeps borderless tonal surfaces, switches, and placement dots visible.
    const { blocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    expect(blocks[0]).toContain(".sh-rail");
    expect(blocks[0]).toContain(".sh-wiring-disclosure");
    expect(blocks[0]).toContain(".sh-switch-thumb");
    expect(blocks[0]).toContain("HighlightText");
    expect(blocks[0]).toContain(".sh-changed-dot");
    expect(blocks[0]).toContain(".sh-placement-dot");
  });
});
