/**
 * Regression & design-system invariant tests for
 * `frontend/src/cards/field_guide/tabs/styles_ai_check.ts`.
 *
 * Covers CSS syntax & `color-mix()` fallback integrity, Light/Core-Light/Dark/unthemed
 * WCAG 2.1 AA text & non-text contrast across chat bubbles, markdown, photo attachments,
 * camera-scope controls, context drawer, dark-period/privacy/error banners, prompt chips,
 * and disabled inputs, cascade specificity vs `.kc-*`, RTL logical properties & icon
 * mirroring, `>= 24px` touch targets, `360px` / 200% zoom reflow via `@container`,
 * `forced-colors: active`, and 1:1 `prefers-reduced-motion: reduce` guards.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { AI_CHECK_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_ai_check.ts";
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
  {
    name: "Unthemed fallback",
    cardBg: [255, 255, 255],
    checkGlyph: [255, 255, 255],
    vars: {},
  },
];

const AI_CSS = AI_CHECK_TAB_STYLES.cssText;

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
  for (const sheetText of [KC_TOKENS.cssText, AI_CSS]) {
    const hostBody = getRuleBody(sheetText, ":host");
    for (const m of hostBody.matchAll(/(--(?:kc|ai)-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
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

describe("field_guide/tabs/styles_ai_check.ts syntax, fallbacks, hygiene & motion", () => {
  const clean = stripCssComments(AI_CSS);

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
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }

    const unbackedMix = clean.match(/color-mix\([^;{}]*var\(--(?:primary|secondary)-text-color\)/g);
    expect(unbackedMix).toBeNull();
  });

  it("forbids :host-context(), invalid focus-ring shorthands, sub-12px fonts, and unmixed low-contrast HA tokens", () => {
    expect(clean).not.toContain(":host-context");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toContain("--secondary-text-color");
    expect(clean).not.toMatch(/outline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/box-shadow\s*:\s*[^;]*var\(--kc-focus-ring\)/);

    for (const rawDecl of clean.split(/[;{}]/)) {
      const decl = rawDecl.trim().replace(/\s+/g, " ");
      if (!decl || decl.includes("color-mix(")) continue;
      expect(decl, `Raw --primary-color outside color-mix(): ${decl}`).not.toContain(
        "--primary-color",
      );
      expect(decl, `Raw --success-color outside color-mix(): ${decl}`).not.toContain(
        "--success-color",
      );
      expect(decl, `Raw --warning-color outside color-mix(): ${decl}`).not.toContain(
        "--warning-color",
      );
    }

    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1])).toBeGreaterThanOrEqual(12);
    }
  });

  it("matches every transitioned or animated selector 1:1 in @media (prefers-reduced-motion: reduce) with zero dead selectors", () => {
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

    const { remainder: withoutKeyframes } = extractAtRuleBlocks(
      remainder,
      /@keyframes\s+[a-zA-Z0-9_-]+\s*\{/g,
    );
    const animatedSelectors = new Set<string>();
    for (const m of withoutKeyframes.matchAll(/([^{}@]+)\{([^{}]+)\}/g)) {
      if (!/\b(?:transition|animation)\s*:/.test(m[2])) continue;
      for (const rawSel of m[1].split(",")) {
        animatedSelectors.add(rawSel.trim().replace(/\s+/g, " "));
      }
    }

    expect(animatedSelectors.size).toBeGreaterThan(0);
    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
    expect(animatedSelectors.has(".ai-save-spin")).toBe(true);
    expect(animatedSelectors.has(".ai-loading-icon")).toBe(true);
    expect(animatedSelectors.has(".ai-tool-btn .ai-chevron")).toBe(true);
  });

  it("has zero dead ai-* classes and zero duplicate top-level selectors", () => {
    const aiCheckSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/cards/field_guide/tabs/ai_check.ts"),
      "utf8",
    );
    const markdownSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../src/markdown.ts"),
      "utf8",
    );
    const combinedSrc = `${aiCheckSrc}\n${markdownSrc}`;

    for (const m of clean.matchAll(/\.(ai-[a-z0-9-]+)/g)) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(combinedSrc), `Dead CSS class .${cls} in styles_ai_check.ts`).toBe(true);
    }

    const { remainder: noContainer } = extractAtRuleBlocks(clean, /@container[^{]*\{/g);
    const { remainder: noMedia } = extractAtRuleBlocks(noContainer, /@media[^{]*\{/g);
    const { remainder: topLevel } = extractAtRuleBlocks(noMedia, /@keyframes[^{]*\{/g);
    const seen = new Set<string>();
    for (const m of topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);
    }
  });
});

describe("field_guide/tabs/styles_ai_check.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const hostTokens = extractCombinedHostTokens();

  it("clears >= 4.5:1 text contrast on labels, links, privacy/dark-period hints, bubbles, pills, and markdown", () => {
    const contextLabelColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-context-label"), "color");
    const lastSavedColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-last-saved-bar"), "color");
    const linkColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-link-btn"), "color");
    const linkHoverBg = getPropertyValue(
      getRuleBody(AI_CSS, ".ai-link-btn:hover:not(:disabled)"),
      "background",
    );
    const resetColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-sources-reset"), "color");
    const roleColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-bubble-role"), "color");
    const timeColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-bubble-time"), "color");
    const saveHintColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-save-hint"), "color");
    const disabledCheckColor = getPropertyValue(
      getRuleBody(
        AI_CSS,
        ".ai-save-check.is-disabled,\n  .ai-save-check:has(input:disabled),\n  .ai-refresh-toggle:has(input:disabled),\n  .ai-source-option:has(input:disabled)",
      ),
      "color",
    );
    const privacyColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-privacy-note"), "color");
    const photoPrivacyColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-photo-privacy"), "color");
    const userBubbleBg = getPropertyValue(getRuleBody(AI_CSS, ".ai-bubble.is-user"), "background");
    const genPillBg = getPropertyValue(
      getRuleBody(AI_CSS, ".ai-general-pill,\n  .ai-gen-pill"),
      "background",
    );
    const mdBody = getRuleBody(AI_CSS, ".ai-md");
    const mdQuoteBg = getPropertyValue(mdBody, "--kc-md-quote-bg");
    const mdLink = getPropertyValue(mdBody, "--kc-md-link");

    // Disabled checkbox labels must mute via color, never via opacity (which would double-dim .ai-save-hint).
    const disabledCheckRule = getRuleBody(
      AI_CSS,
      ".ai-save-check.is-disabled,\n  .ai-save-check:has(input:disabled),\n  .ai-refresh-toggle:has(input:disabled),\n  .ai-source-option:has(input:disabled)",
    );
    expect(disabledCheckRule).not.toMatch(/\bopacity\s*:/);

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const hoverRec = compositeOver(evalCssColor(linkHoverBg, env), recessed);
      const userBg = compositeOver(evalCssColor(userBubbleBg, env), card);
      const genBg = compositeOver(evalCssColor(genPillBg, env), recessed);
      const quoteBg = compositeOver(evalCssColor(mdQuoteBg, env), recessed);
      const primaryText = compositeOver(
        evalCssColor("var(--primary-text-color, #212121)", env),
        card,
      );

      for (const [label, fgExpr, bg] of [
        [".ai-context-label on card", contextLabelColor, card],
        [".ai-last-saved-bar on recessed", lastSavedColor, recessed],
        [".ai-link-btn rest on recessed", linkColor, recessed],
        [".ai-link-btn hover on recessed", linkColor, hoverRec],
        [".ai-sources-reset rest on recessed", resetColor, recessed],
        [".ai-sources-reset hover on recessed", resetColor, hoverRec],
        [".ai-bubble-role on user bubble", roleColor, userBg],
        [".ai-bubble-time on user bubble", timeColor, userBg],
        [".ai-save-hint dark-period warning on recessed", saveHintColor, recessed],
        ["disabled .ai-save-check label on recessed", disabledCheckColor, recessed],
        [".ai-privacy-note on card", privacyColor, card],
        [".ai-photo-privacy on card", photoPrivacyColor, card],
        [".ai-md link on recessed bubble", mdLink, recessed],
        [".ai-md link on quote bg", mdLink, quoteBg],
        [".ai-md blockquote muted text on quote bg", "var(--kc-text-muted)", quoteBg],
      ] as const) {
        const fg = compositeOver(evalCssColor(fgExpr, env), bg);
        expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(4.5);
      }

      expect(
        contrastRatio(primaryText, userBg),
        `${theme.name}: .ai-user-text on user bubble`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(primaryText, genBg),
        `${theme.name}: .ai-general-pill/.ai-gen-pill text`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("clears >= 3.0:1 non-text contrast on icons, chips, active/open/hover/copied borders, dark-period badge, photo remove, and checkboxes", () => {
    const chipRule = getRuleBody(AI_CSS, ".kc-chip.is-filter.ai-chip");
    const chipRestBorder = getPropertyValue(chipRule, "border-color");
    const chipHoverBorder = getPropertyValue(
      getRuleBody(AI_CSS, ".kc-chip.is-filter.ai-chip:hover:where(:not(:disabled))"),
      "border-color",
    );
    const chipActiveRule = getRuleBody(
      AI_CSS,
      '.kc-chip.is-filter.ai-chip:is(.active, [aria-pressed="true"])',
    );
    const chipActiveBorder = getPropertyValue(chipActiveRule, "border-color");
    const chipActiveBg = getPropertyValue(chipActiveRule, "background");
    const toolOpenRule = getRuleBody(AI_CSS, ".kc-btn-secondary.ai-tool-btn.is-open");
    const toolOpenBorder = getPropertyValue(toolOpenRule, "border-color");
    const toolOpenBg = getPropertyValue(toolOpenRule, "background");
    const okChipRule = getRuleBody(AI_CSS, ".ai-meta-chip.is-ok");
    const okChipBg = getPropertyValue(okChipRule, "background");
    const okIcon = getPropertyValue(getRuleBody(AI_CSS, ".ai-meta-chip.is-ok ha-icon"), "color");
    const nightChipBg = getPropertyValue(
      getRuleBody(AI_CSS, ".ai-meta-chip.is-night"),
      "background",
    );
    const nightIcon = getPropertyValue(
      getRuleBody(AI_CSS, ".ai-meta-chip.is-night ha-icon"),
      "color",
    );
    const genPillBg = getPropertyValue(
      getRuleBody(AI_CSS, ".ai-general-pill,\n  .ai-gen-pill"),
      "background",
    );
    const genIcon = getPropertyValue(getRuleBody(AI_CSS, ".ai-general-pill ha-icon"), "color");
    const focusClearColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-focus-clear"), "color");
    const sourcesCloseColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-sources-close"), "color");
    const actionBtnColor = getPropertyValue(getRuleBody(AI_CSS, ".ai-result-action-btn"), "color");
    const actionHoverBorder = getPropertyValue(
      getRuleBody(AI_CSS, ".ai-result-action-btn:hover:where(:not(:disabled))"),
      "border-color",
    );
    const copiedRule = getRuleBody(AI_CSS, ".ai-result-action-btn.is-copied");
    const copiedBorder = getPropertyValue(copiedRule, "border-color");
    const copiedColor = getPropertyValue(copiedRule, "color");
    const photoRemoveRule = getRuleBody(AI_CSS, ".ai-photo-remove");
    const photoRemoveBg = getPropertyValue(photoRemoveRule, "background");
    const photoRemoveFg = getPropertyValue(photoRemoveRule, "color");
    const photoRemoveHoverBg = getPropertyValue(
      getRuleBody(AI_CSS, ".ai-photo-remove:hover:not(:disabled)"),
      "background",
    );
    const quoteAccent = getPropertyValue(getRuleBody(AI_CSS, ".ai-md"), "--kc-md-quote-accent");
    const quoteBgExpr = getPropertyValue(getRuleBody(AI_CSS, ".ai-md"), "--kc-md-quote-bg");

    const saveAccent = getPropertyValue(
      getRuleBody(AI_CSS, '.ai-save-check input[type="checkbox"]'),
      "accent-color",
    );
    const refreshAccent = getPropertyValue(
      getRuleBody(AI_CSS, '.ai-refresh-toggle input[type="checkbox"]'),
      "accent-color",
    );
    const sourceAccent = getPropertyValue(
      getRuleBody(AI_CSS, '.ai-source-option input[type="checkbox"]'),
      "accent-color",
    );
    expect(saveAccent).toBe("var(--kc-primary-icon)");
    expect(refreshAccent).toBe("var(--kc-primary-icon)");
    expect(sourceAccent).toBe("var(--kc-primary-icon)");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...hostTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const inputBg = compositeOver(evalCssColor("var(--kc-surface-input)", env), card);
      const chipActBg = compositeOver(evalCssColor(chipActiveBg, env), card);
      const toolBg = compositeOver(evalCssColor(toolOpenBg, env), card);
      const okBg = compositeOver(evalCssColor(okChipBg, env), recessed);
      const nightBg = compositeOver(evalCssColor(nightChipBg, env), recessed);
      const genBg = compositeOver(evalCssColor(genPillBg, env), recessed);
      const quoteBg = compositeOver(evalCssColor(quoteBgExpr, env), recessed);
      const hoverRec = compositeOver(evalCssColor("var(--kc-hover-bg)", env), recessed);
      const photoBg = compositeOver(evalCssColor(photoRemoveBg, env), card);
      const photoHoverBg = compositeOver(evalCssColor(photoRemoveHoverBg, env), card);

      for (const [label, fgExpr, bg] of [
        [".ai-chip resting border on card", chipRestBorder, card],
        [".ai-chip hover border on card", chipHoverBorder, card],
        [".ai-chip active border on card", chipActiveBorder, card],
        [".ai-chip active border vs active fill", chipActiveBorder, chipActBg],
        [".ai-tool-btn.is-open border on card", toolOpenBorder, card],
        [".ai-tool-btn.is-open border vs open fill", toolOpenBorder, toolBg],
        [".ai-meta-chip.is-ok icon", okIcon, okBg],
        [".ai-meta-chip.is-night dark-period icon", nightIcon, nightBg],
        [".ai-general-pill icon", genIcon, genBg],
        [".ai-focus-clear icon on input", focusClearColor, inputBg],
        [".ai-sources-close icon on recessed", sourcesCloseColor, recessed],
        [".ai-result-action-btn icon on card", actionBtnColor, card],
        [".ai-result-action-btn hover border on recessed", actionHoverBorder, recessed],
        [".ai-result-action-btn.is-copied border on recessed", copiedBorder, recessed],
        [".ai-result-action-btn.is-copied icon on card", copiedColor, card],
        [".ai-result-action-btn.is-copied icon on hover", copiedColor, hoverRec],
        [".ai-photo-remove icon on dark badge", photoRemoveFg, photoBg],
        [".ai-photo-remove icon on error hover", photoRemoveFg, photoHoverBg],
        [".ai-md blockquote accent on quote bg", quoteAccent, quoteBg],
        ["checkbox accent on recessed", saveAccent, recessed],
        ["checkbox accent on card", refreshAccent, card],
      ] as const) {
        const fg = compositeOver(evalCssColor(fgExpr, env), bg);
        expect(contrastRatio(fg, bg), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }

      const checkBg = compositeOver(evalCssColor(saveAccent, env), recessed);
      expect(
        contrastRatio(theme.checkGlyph, checkBg),
        `${theme.name}: checkbox checkmark glyph contrast`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });
});

describe("field_guide/tabs/styles_ai_check.ts specificity, RTL, touch targets, reflow & Forced Colors", () => {
  const clean = stripCssComments(AI_CSS);

  it("beats shared .kc-* rules for chips, readonly pill, open tool button, copied action button, and standalone general pill", () => {
    // .kc-chip.is-filter.ai-chip (0,3,0) beats .kc-chip.is-filter (0,2,0)
    const aiChip = getRuleBody(clean, ".kc-chip.is-filter.ai-chip");
    expect(getPropertyValue(aiChip, "min-height")).toBe("30px");
    expect(getPropertyValue(aiChip, "color")).toBe("var(--primary-text-color)");

    // Active chip appears AFTER hover with equal (0,4,0) specificity so hovering preserves active fill
    const hoverIdx = clean.indexOf(".kc-chip.is-filter.ai-chip:hover:where(:not(:disabled))");
    const activeIdx = clean.indexOf(
      '.kc-chip.is-filter.ai-chip:is(.active, [aria-pressed="true"])',
    );
    expect(hoverIdx).toBeGreaterThan(-1);
    expect(activeIdx).toBeGreaterThan(hoverIdx);

    // Disabled chip beats button.kc-chip:disabled (0,2,1)
    const disabledChip = getRuleBody(clean, ".kc-chip.is-filter.ai-chip:disabled");
    expect(getPropertyValue(disabledChip, "cursor")).toBe("not-allowed");

    // Readonly pill (0,3,0) beats .kc-chip.is-muted (0,2,0)
    expect(
      getPropertyValue(getRuleBody(clean, ".kc-chip.is-muted.ai-readonly-pill"), "font-weight"),
    ).toBe("600");

    // Copied action button (0,2,0) appears AFTER :hover:where(:not(:disabled)) (0,2,0)
    const actHoverIdx = clean.indexOf(".ai-result-action-btn:hover:where(:not(:disabled))");
    const actCopiedIdx = clean.indexOf(".ai-result-action-btn.is-copied");
    expect(actHoverIdx).toBeGreaterThan(-1);
    expect(actCopiedIdx).toBeGreaterThan(actHoverIdx);

    // Standalone .ai-general-pill renders a real pill and neutralizes inherited pre-wrap
    const generalPill = getRuleBody(clean, ".ai-general-pill");
    expect(getPropertyValue(generalPill, "display")).toBe("inline-flex");
    expect(getPropertyValue(generalPill, "border-radius")).toBe("var(--kc-radius-pill)");
    expect(getPropertyValue(generalPill, "border")).toContain("1px solid");
    expect(getPropertyValue(generalPill, "white-space")).toBe("normal");

    // .ai-md h3 stays at (0,1,1) so .kc-md > :first-child { margin-top: 0; } (0,2,0) keeps winning
    expect(getPropertyValue(getRuleBody(clean, ".ai-md h3"), "font-size")).toBe(
      "var(--kc-font-subhead)",
    );
    expect(clean).not.toMatch(/\.kc-md\.ai-md\s+h3/);
  });

  it("uses logical RTL properties exclusively and mirrors the directional send icon", () => {
    expect(clean).not.toMatch(
      /(?:^|[;{\s])(?:margin-left|margin-right|padding-left|padding-right|border-left|border-right|left|right)\s*:/,
    );
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    expect(getPropertyValue(getRuleBody(clean, ".ai-cancel-btn"), "margin-inline-start")).toBe(
      "auto",
    );
    expect(
      getPropertyValue(getRuleBody(clean, ".ai-focus-input.has-clear"), "padding-inline-end"),
    ).toBe("36px");
    expect(getPropertyValue(getRuleBody(clean, ".ai-focus-clear"), "inset-inline-end")).toBe("6px");
    expect(
      getPropertyValue(getRuleBody(clean, ".ai-tool-btn .ai-chevron"), "margin-inline-start"),
    ).toBe("-2px");
    expect(getPropertyValue(getRuleBody(clean, ".ai-photo-remove"), "inset-inline-end")).toBe(
      "2px",
    );

    const rtlSend = getRuleBody(
      clean,
      '.ai-followup-send ha-icon[icon="mdi:send"]:dir(rtl),\n  :host(:dir(rtl)) .ai-followup-send ha-icon[icon="mdi:send"]',
    );
    expect(getPropertyValue(rtlSend, "scale")).toBe("-1 1");
  });

  it("enforces >= 24px touch targets, native control resets, unclipped photo-remove focus ring, optical alignment, and file input hiding", () => {
    for (const [selector, prop] of [
      [".ai-hdr-btn", "min-height"],
      [".ai-link-btn", "min-height"],
      [".ai-cancel-btn", "min-height"],
      [".kc-chip.is-filter.ai-chip", "min-height"],
      [".ai-focus-clear", "width"],
      [".ai-focus-clear", "height"],
      [".ai-tool-btn", "min-height"],
      [".ai-sources-reset", "min-height"],
      [".ai-sources-close", "width"],
      [".ai-sources-close", "height"],
      [".ai-source-option", "min-height"],
      [".ai-photo-remove", "width"],
      [".ai-photo-remove", "height"],
      [".ai-result-action-btn", "width"],
      [".ai-result-action-btn", "height"],
      [".ai-save-check", "min-height"],
      [".ai-refresh-toggle", "min-height"],
      [".ai-followup-send", "min-height"],
    ] as const) {
      const val = Number.parseFloat(getPropertyValue(getRuleBody(clean, selector), prop));
      expect(val, `${selector} ${prop}`).toBeGreaterThanOrEqual(24);
    }

    for (const sel of [
      ".ai-link-btn",
      ".ai-focus-clear",
      ".ai-sources-reset",
      ".ai-sources-close",
      ".ai-photo-remove",
      ".ai-result-action-btn",
    ]) {
      const body = getRuleBody(clean, sel);
      expect(getPropertyValue(body, "appearance"), sel).toBe("none");
      expect(getPropertyValue(body, "box-sizing"), sel).toBe("border-box");
      expect(getPropertyValue(body, "font"), sel).toBe("inherit");
      expect(getPropertyValue(body, "margin"), sel).toBe("0");
    }

    // Focus ring on .ai-photo-remove stays inside .ai-photo-thumb's 2px inset with inner white ring
    const removeFocus = getRuleBody(clean, ".ai-photo-remove:focus-visible");
    expect(getPropertyValue(removeFocus, "outline")).toBe("var(--kc-focus-ring)");
    expect(getPropertyValue(removeFocus, "outline-offset")).toBe("0");
    expect(getPropertyValue(removeFocus, "box-shadow")).toContain("#fff");

    // Chevron rotation and spinner preserve -1px optical icon offset from .kc-btn-secondary/.kc-btn-tonal
    expect(
      getPropertyValue(getRuleBody(clean, ".ai-tool-btn.is-open .ai-chevron"), "transform"),
    ).toBe("translateY(-1px) rotate(180deg)");
    expect(clean).toMatch(/@keyframes\s+fg-spin[\s\S]*translateY\(-1px\)\s+rotate\(360deg\)/);

    // File input stays hidden from tab order; disabled checkbox labels & source hover respect input:disabled
    expect(getPropertyValue(getRuleBody(clean, ".ai-file-input"), "display")).toBe("none");
    expect(clean).toContain(".ai-source-option:hover:not(:has(input:disabled))");
    expect(clean).toContain(".ai-sources-close:disabled");
    expect(clean).toContain(".ai-sources-reset:disabled");
    expect(clean).toContain(".ai-link-btn:disabled");
    expect(clean).toContain(".ai-focus-clear:disabled");
  });

  it("guards 360px / 200% zoom reflow in base rules and @container (max-width: 520px), and supports Forced Colors Mode", () => {
    // Base wrapping & shrink guards
    expect(getPropertyValue(getRuleBody(clean, ".ai-bubble-head"), "flex-wrap")).toBe("wrap");
    expect(getPropertyValue(getRuleBody(clean, ".ai-loading-head"), "flex-wrap")).toBe("wrap");
    expect(getPropertyValue(getRuleBody(clean, ".ai-result-head"), "flex-wrap")).toBe("wrap");
    expect(getPropertyValue(getRuleBody(clean, ".ai-sources-drawer-head"), "flex-wrap")).toBe(
      "wrap",
    );
    const refreshToggle = getRuleBody(clean, ".ai-refresh-toggle");
    expect(refreshToggle).not.toMatch(/\bflex-shrink\s*:\s*0\b/);
    expect(getPropertyValue(refreshToggle, "overflow-wrap")).toBe("anywhere");
    expect(
      getPropertyValue(
        getRuleBody(clean, ".ai-md .ai-md-code,\n  .ai-md .ai-md-table-wrap"),
        "overscroll-behavior-x",
      ),
    ).toBe("contain");

    // @container (max-width: 520px) reflow guards
    const { blocks: containerBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*520px\s*\)\s*\{/g,
    );
    expect(containerBlocks.length).toBe(1);
    const cq = containerBlocks[0];
    expect(getPropertyValue(getRuleBody(cq, ".ai-sources-grid"), "grid-template-columns")).toBe(
      "minmax(0, 1fr)",
    );
    expect(getPropertyValue(getRuleBody(cq, ".ai-run-btn"), "min-width")).toBe("0");
    expect(getPropertyValue(getRuleBody(cq, ".ai-run-btn"), "width")).toBe("100%");
    expect(cq).toContain(".ai-result-box:not(.ai-thread)");

    // Forced Colors Mode preserves bubbles, active/open/copied states, photo remove, skeletons, inline code, and disabled states
    const { blocks: forcedBlocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(forcedBlocks.length).toBe(1);
    const fc = forcedBlocks[0];
    expect(fc).toContain(".ai-bubble.is-user");
    expect(fc).toContain(".ai-save-panel");
    expect(fc).toContain("HighlightText");
    expect(fc).toContain(".ai-result-action-btn.is-copied");
    expect(fc).toContain(".ai-photo-remove");
    expect(fc).toContain(".ai-loading-skel .kc-skel-box");
    expect(fc).toContain(".ai-md :not(pre) > code");
    expect(fc).toContain("GrayText");
  });
});
