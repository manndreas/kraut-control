/**
 * CSS contract, contrast, specificity, container-query, RTL, reflow, motion,
 * and Forced Colors Mode audit tests for
 * `frontend/src/cards/field_guide/tabs/styles_diagnostics.ts`.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { DIAGNOSTICS_TAB_STYLES } from "../src/cards/field_guide/tabs/styles_diagnostics.ts";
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

const DIAG_CSS = DIAGNOSTICS_TAB_STYLES.cssText;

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

function extractKcHostTokens(): Record<string, string> {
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

describe("field_guide/tabs/styles_diagnostics.ts structural, token, and motion invariants", () => {
  const clean = stripCssComments(DIAG_CSS);

  it("keeps balanced braces/parentheses, valid color-mix(), and explicit fallbacks on every color-mix() token", () => {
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

    const mixMatches = [...clean.matchAll(/color-mix\(([^;{}]+)/g)];
    expect(mixMatches.length).toBeGreaterThanOrEqual(5);
    for (const m of mixMatches) {
      expect(m[1].trim().startsWith("in srgb,"), `Invalid color-mix(${m[1]})`).toBe(true);
    }

    // Every HA text/semantic token used inside color-mix() must specify a fallback value.
    expect(
      clean.match(
        /color-mix\([^;{}]*var\(--(?:primary-text|secondary-text|primary|success|warning|error|info)-color\)/g,
      ),
    ).toBeNull();
  });

  it("forbids :host-context(), unbacked tokens, raw low-contrast HA variables, invalid focus-ring shorthands, and sub-12px fonts", () => {
    expect(clean).not.toContain(":host-context");
    expect(clean).not.toContain("--disabled-text-color");
    expect(clean).not.toContain("--secondary-text-color");
    // Rely on KC_TOKENS (--kc-text-muted, --kc-primary-icon, --kc-primary-text) which carry unthemed fallbacks.
    expect(clean).not.toMatch(/var\(--fg-(?:muted|accent|ok-accent|link)\b/);
    expect(clean).not.toMatch(/\boutline\s*:\s*[^;]*\bsolid\s+var\(--kc-focus-ring\)/);
    expect(clean).not.toMatch(/\bbox-shadow\s*:[^;]*var\(--kc-focus-ring\)/);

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

    for (const m of clean.matchAll(/(?<![a-z-])font-size\s*:\s*([\d.]+)px/g)) {
      expect(Number.parseFloat(m[1])).toBeGreaterThanOrEqual(12);
    }
  });

  it("has zero dead diag-* / SVG selectors, zero duplicate top-level selectors, and zero cross-tab bleed", () => {
    const fgDir = path.resolve(import.meta.dirname, "../src/cards/field_guide");
    const relatedSrc = [
      fs.readFileSync(path.join(fgDir, "tabs/diagnostics.ts"), "utf8"),
      fs.readFileSync(path.join(fgDir, "live.ts"), "utf8"),
      fs.readFileSync(path.join(fgDir, "svgs.ts"), "utf8"),
    ].join("\n");

    for (const m of clean.matchAll(/\.(diag-[a-z0-9-]+|symptom-svg[a-z0-9-]*|zone-svg)\b/g)) {
      const cls = m[1];
      const re = new RegExp(`(?<![a-zA-Z0-9_-])${cls}(?![a-zA-Z0-9_-])`);
      expect(re.test(relatedSrc), `Dead CSS class .${cls} in styles_diagnostics.ts`).toBe(true);
    }

    const topLevel = clean.replace(/@(?:container|media)[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const seen = new Set<string>();
    for (const m of topLevel.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim().replace(/\s+/g, " ");
      if (!sel) continue;
      expect(seen.has(sel), `Duplicate top-level selector "${sel}"`).toBe(false);
      seen.add(sel);

      // Because lazy tab stylesheets stay adopted on shadowRoot after switching tabs,
      // every selector must be scoped to a Diagnostics-owned class.
      for (const part of splitTopLevelCommas(sel)) {
        expect(
          /\.(?:diag-|symptom-svg)/.test(part),
          `Unscoped selector "${part}" could bleed into other Field Guide tabs`,
        ).toBe(true);
      }
    }

    // Also confirm selectors inside @container and @media blocks stay strictly scoped to Diagnostics.
    const nestedAtBlocks = [
      ...extractAtRuleBlocks(clean, /@container[^{]*\{/g).blocks,
      ...extractAtRuleBlocks(clean, /@media[^{]*\{/g).blocks,
    ];
    for (const block of nestedAtBlocks) {
      for (const m of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        for (const part of splitTopLevelCommas(m[1].trim().replace(/\s+/g, " "))) {
          expect(
            /\.(?:diag-|symptom-svg)/.test(part),
            `Unscoped nested selector "${part}" could bleed into other Field Guide tabs`,
          ).toBe(true);
        }
      }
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

    expect([...animatedSelectors].sort()).toEqual([".diag-search-hit", ".diag-sym-item"]);
    expect([...reducedSelectors].sort()).toEqual([...animatedSelectors].sort());
  });
});

describe("field_guide/tabs/styles_diagnostics.ts WCAG 2.1 AA contrast across Light, Core Light, Dark, and unthemed", () => {
  const kcTokens = extractKcHostTokens();
  const clean = stripCssComments(DIAG_CSS);
  const { blocks: mobileBlocks } = extractAtRuleBlocks(
    clean,
    /@container\s*\(\s*max-width\s*:\s*679px\s*\)\s*\{/g,
  );
  expect(mobileBlocks.length).toBe(1);
  const mobileCss = mobileBlocks[0];

  it("clears >= 4.5:1 text contrast on search autocomplete, step labels, detail prose, muted sections, code, links, and live chips", () => {
    const hitActiveBg = getPropertyValue(
      getRuleBody(clean, ".diag-search-hit:hover,\n  .diag-search-hit.is-active"),
      "background",
    );
    const hitMetaColor = getPropertyValue(getRuleBody(clean, ".diag-search-hit-meta"), "color");
    const searchEmptyColor = getPropertyValue(getRuleBody(clean, ".diag-search-empty"), "color");
    const stepLabelColor = getPropertyValue(getRuleBody(clean, ".diag-step-label"), "color");
    const counterColor = getPropertyValue(getRuleBody(clean, ".diag-sym-counter"), "color");
    const eyebrowColor = getPropertyValue(getRuleBody(clean, ".diag-detail .eyebrow"), "color");
    const mutedHeadColor = getPropertyValue(
      getRuleBody(
        clean,
        ".diag-section-head.diag-muted-head,\n  .diag-section-head.diag-muted-head ha-icon",
      ),
      "color",
    );
    const mutedTextColor = getPropertyValue(
      getRuleBody(clean, ".diag-body-text.diag-muted-text"),
      "color",
    );
    const noteRowColor = getPropertyValue(getRuleBody(clean, ".diag-note-row"), "color");
    const captionColor = getPropertyValue(getRuleBody(clean, ".symptom-svg-caption"), "color");
    const chapterLinkColor = getPropertyValue(
      getRuleBody(clean, ".fg-ext-link.diag-chapter-link"),
      "color",
    );
    const inlineLinkColor = getPropertyValue(
      getRuleBody(clean, ".diag-detail a:not(.diag-chapter-link)"),
      "color",
    );
    const codeBg = getPropertyValue(getRuleBody(clean, ".diag-detail code"), "background");
    const actionBoxBg = getPropertyValue(getRuleBody(clean, ".diag-action-box"), "background");
    const symActiveBg = getPropertyValue(
      getRuleBody(clean, '.diag-sym-item.active,\n  .diag-sym-item[aria-pressed="true"]'),
      "background",
    );
    const mobSymActiveBg = getPropertyValue(
      getRuleBody(mobileCss, '.diag-sym-item.active,\n    .diag-sym-item[aria-pressed="true"]'),
      "background",
    );
    const liveHeadColor = getPropertyValue(
      getRuleBody(clean, ".fg-live-strip-head.diag-live-head"),
      "color",
    );
    const liveLabelColor = getPropertyValue(
      getRuleBody(
        clean,
        ".diag-live-strip .fg-live-chip.diag-live-chip .fg-live-label,\n  .diag-live-strip .fg-live-chip.diag-live-chip .fg-live-ext",
      ),
      "color",
    );

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...kcTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const primaryText = compositeOver(
        evalCssColor("var(--primary-text-color, #212121)", env),
        card,
      );

      const hitBgRgb = compositeOver(evalCssColor(hitActiveBg, env), card);
      const actionBgRgb = compositeOver(evalCssColor(actionBoxBg, env), recessed);
      const symActRgb = compositeOver(evalCssColor(symActiveBg, env), card);
      const mobSymActRgb = compositeOver(evalCssColor(mobSymActiveBg, env), card);
      const codeBgRgb = compositeOver(evalCssColor(codeBg, env), recessed);

      // Card surface text
      for (const [label, expr] of [
        [".diag-step-label", stepLabelColor],
        [".diag-sym-counter", counterColor],
        [".diag-search-empty", searchEmptyColor],
        [".diag-search-hit-meta (rest)", hitMetaColor],
      ] as const) {
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), card), card),
          `${theme.name}: ${label} on card`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      // Hover/active search hit text
      expect(
        contrastRatio(primaryText, hitBgRgb),
        `${theme.name}: .diag-search-hit-label on active/hover`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(hitMetaColor, env), hitBgRgb), hitBgRgb),
        `${theme.name}: .diag-search-hit-meta on active/hover`,
      ).toBeGreaterThanOrEqual(4.5);

      // Active symptom card text (desktop + mobile)
      expect(
        contrastRatio(primaryText, symActRgb),
        `${theme.name}: .diag-sym-label on desktop active`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(primaryText, mobSymActRgb),
        `${theme.name}: .diag-sym-label on mobile active`,
      ).toBeGreaterThanOrEqual(4.5);

      // Detail recessed panel text & links
      for (const [label, expr] of [
        [".diag-detail .eyebrow", eyebrowColor],
        [".diag-muted-head", mutedHeadColor],
        [".diag-muted-text", mutedTextColor],
        [".diag-note-row", noteRowColor],
        [".symptom-svg-caption", captionColor],
        [".diag-chapter-link", chapterLinkColor],
        [".diag-detail a", inlineLinkColor],
        [".diag-live-head", liveHeadColor],
      ] as const) {
        expect(
          contrastRatio(compositeOver(evalCssColor(expr, env), recessed), recessed),
          `${theme.name}: ${label} on recessed detail`,
        ).toBeGreaterThanOrEqual(4.5);
      }

      // Action box body text & inline link, plus inline code on recessed detail
      expect(
        contrastRatio(primaryText, actionBgRgb),
        `${theme.name}: .diag-action-box body text`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(compositeOver(evalCssColor(inlineLinkColor, env), actionBgRgb), actionBgRgb),
        `${theme.name}: .diag-action-box inline link`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(primaryText, codeBgRgb),
        `${theme.name}: .diag-detail code text`,
      ).toBeGreaterThanOrEqual(4.5);

      // Live chip labels across ok, warn, and danger semantic chip tints
      for (const [tone, tintExpr] of [
        ["is-ok", "color-mix(in srgb, var(--success-color, #43a047) 12%, var(--kc-surface-card))"],
        [
          "is-warn",
          "color-mix(in srgb, var(--warning-color, #ffa600) 11%, var(--kc-surface-card))",
        ],
        [
          "is-danger",
          "color-mix(in srgb, var(--error-color, #db4437) 11%, var(--kc-surface-card))",
        ],
      ] as const) {
        const chipBg = compositeOver(evalCssColor(tintExpr, env), recessed);
        expect(
          contrastRatio(compositeOver(evalCssColor(liveLabelColor, env), chipBg), chipBg),
          `${theme.name}: .diag-live-chip .fg-live-label (${tone})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears >= 3.0:1 non-text contrast on active borders, action stripe, icons, scroll buttons, and focus rings", () => {
    const hitActiveBorder = getPropertyValue(
      getRuleBody(clean, ".diag-search-hit:hover,\n  .diag-search-hit.is-active"),
      "border-color",
    );
    const zoneActiveBorder = getPropertyValue(
      getRuleBody(
        clean,
        '.kc-seg-btn.diag-zone-btn.is-active,\n  .kc-seg-btn.diag-zone-btn[aria-pressed="true"]',
      ),
      "border-color",
    );
    const symActiveBorder = getPropertyValue(
      getRuleBody(clean, '.diag-sym-item.active,\n  .diag-sym-item[aria-pressed="true"]'),
      "border-color",
    );
    const mobSymActiveBorder = getPropertyValue(
      getRuleBody(mobileCss, '.diag-sym-item.active,\n    .diag-sym-item[aria-pressed="true"]'),
      "border-color",
    );
    const scrollBtnColor = getPropertyValue(
      getRuleBody(mobileCss, ".diag-sym-strip-wrap .fg-scroll-strip-btn.diag-sym-scroll"),
      "color",
    );
    const sectionIcon = getPropertyValue(getRuleBody(clean, ".diag-section-head ha-icon"), "color");
    const actionRule = getRuleBody(clean, ".diag-action-box");
    const actionStripe = getPropertyValue(actionRule, "border-inline-start").replace(
      /^3px solid\s+/,
      "",
    );
    const actionBg = getPropertyValue(actionRule, "background");
    const noteIcon = getPropertyValue(getRuleBody(clean, ".diag-note-row ha-icon"), "color");
    const aiBtnBorder = getPropertyValue(
      getRuleBody(clean, ".kc-btn-tonal.diag-ask-ai-btn"),
      "border-color",
    );
    const aiBtnHoverBorder = getPropertyValue(
      getRuleBody(clean, ".kc-btn-tonal.diag-ask-ai-btn:hover:where(:not(:disabled))"),
      "border-color",
    );
    const liveHeadIcon = getPropertyValue(
      getRuleBody(clean, ".fg-live-strip-head.diag-live-head ha-icon"),
      "color",
    );
    const liveChipHoverBorder = getPropertyValue(
      getRuleBody(clean, ".diag-live-strip .fg-live-chip.diag-live-chip.is-clickable:hover"),
      "border-color",
    );
    const focusRingColor = kcTokens["--kc-focus-ring"].replace(/^2px solid\s+/, "");

    for (const theme of HA_THEMES) {
      const env = { ...theme.vars, ...kcTokens };
      const card = theme.cardBg;
      const recessed = compositeOver(evalCssColor("var(--kc-surface-recessed)", env), card);
      const actionBgRgb = compositeOver(evalCssColor(actionBg, env), recessed);

      for (const [label, expr, surface] of [
        [".diag-search-hit active/hover border", hitActiveBorder, card],
        [".diag-zone-btn active border on recessed track", zoneActiveBorder, recessed],
        [".diag-zone-btn active border on card", zoneActiveBorder, card],
        [".diag-sym-item.active border (desktop)", symActiveBorder, card],
        [".diag-sym-item.active border (mobile)", mobSymActiveBorder, card],
        [".diag-sym-scroll chevron on card", scrollBtnColor, card],
        [".diag-section-head ha-icon on recessed", sectionIcon, recessed],
        [".diag-section-head ha-icon on action-box", sectionIcon, actionBgRgb],
        [".diag-action-box 3px start stripe on recessed", actionStripe, recessed],
        [".diag-action-box 3px start stripe on action-box", actionStripe, actionBgRgb],
        [".diag-note-row sprout icon on recessed", noteIcon, recessed],
        [".diag-ask-ai-btn resting border on recessed", aiBtnBorder, recessed],
        [".diag-ask-ai-btn hover border on recessed", aiBtnHoverBorder, recessed],
        [".diag-live-head icon on recessed", liveHeadIcon, recessed],
        [".diag-live-chip hover border on recessed", liveChipHoverBorder, recessed],
        ["focus ring on card", focusRingColor, card],
        ["focus ring on recessed", focusRingColor, recessed],
      ] as const) {
        const fg = compositeOver(evalCssColor(expr, env), surface);
        expect(contrastRatio(fg, surface), `${theme.name}: ${label}`).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});

describe("field_guide/tabs/styles_diagnostics.ts specificity, containers, RTL, reflow, touch targets, and Forced Colors", () => {
  const clean = stripCssComments(DIAG_CSS);

  it("overrides shared .kc-* and .fg-* rules with cascade-safe specificity", () => {
    // Segmented zone selector beats .kc-segmented (0,1,0) and .kc-seg-btn (0,1,0)/(0,2,0).
    expect(getPropertyValue(getRuleBody(clean, ".kc-segmented.diag-zone-seg"), "display")).toBe(
      "flex",
    );
    const zoneBtn = getRuleBody(clean, ".kc-seg-btn.diag-zone-btn");
    expect(getPropertyValue(zoneBtn, "min-height")).toBe("36px");
    expect(getPropertyValue(zoneBtn, "padding-block")).toBe("6px 4px");
    expect(getPropertyValue(zoneBtn, "padding-inline")).toBe("8px");

    // Mobile scroll strip button uses (0,3,0) to beat .fg-scroll-strip-mobile-only .fg-scroll-strip-btn (0,2,0).
    const { blocks: mobileBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*679px\s*\)\s*\{/g,
    );
    expect(mobileBlocks.length).toBe(1);
    const scrollRule = getRuleBody(
      mobileBlocks[0],
      ".diag-sym-strip-wrap .fg-scroll-strip-btn.diag-sym-scroll",
    );
    expect(getPropertyValue(scrollRule, "display")).toBe("inline-flex");
    expect(getPropertyValue(scrollRule, "justify-content")).toBe("center");
    expect(getPropertyValue(scrollRule, "padding")).toBe("0");

    // Tag badge lifts off recessed detail surface; muted heading overrides accent icon color.
    expect(getPropertyValue(getRuleBody(clean, ".kc-badge.diag-tag-badge"), "background")).toBe(
      "var(--kc-surface-card)",
    );
    expect(
      getPropertyValue(
        getRuleBody(
          clean,
          ".diag-section-head.diag-muted-head,\n  .diag-section-head.diag-muted-head ha-icon",
        ),
        "color",
      ),
    ).toBe("var(--kc-text-muted)");
  });

  it("uses a named inline-size container on .diag-detail and safe responsive tracks at 360px and 200% zoom", () => {
    const detailRule = getRuleBody(clean, ".diag-detail");
    expect(getPropertyValue(detailRule, "box-sizing")).toBe("border-box");
    expect(getPropertyValue(detailRule, "container-type")).toBe("inline-size");
    expect(getPropertyValue(detailRule, "container-name")).toBe("diag-detail");

    const { blocks: detailBlocks } = extractAtRuleBlocks(
      clean,
      /@container\s+diag-detail\s*\(\s*max-width\s*:\s*440px\s*\)\s*\{/g,
    );
    expect(detailBlocks.length).toBe(1);
    expect(getPropertyValue(getRuleBody(detailBlocks[0], ".diag-overview"), "flex-direction")).toBe(
      "column",
    );
    const stackedCard = getRuleBody(detailBlocks[0], ".symptom-svg-card");
    expect(getPropertyValue(stackedCard, "flex-wrap")).toBe("wrap");
    expect(getPropertyValue(stackedCard, "text-align")).toBe("start");
    expect(getPropertyValue(getRuleBody(detailBlocks[0], ".symptom-svg-caption"), "flex")).toBe(
      "1 1 120px",
    );

    // Autocomplete grid & narrow zone grid avoid fixed-minimum horizontal overflow.
    expect(
      getPropertyValue(getRuleBody(clean, ".diag-search-results"), "grid-template-columns"),
    ).toBe("repeat(auto-fill, minmax(min(220px, 100%), 1fr))");
    expect(
      getPropertyValue(getRuleBody(clean, ".diag-search-results"), "overscroll-behavior"),
    ).toBe("contain");

    const { blocks: zone560Blocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*560px\s*\)\s*\{/g,
    );
    expect(zone560Blocks.length).toBe(1);
    expect(
      getPropertyValue(
        getRuleBody(zone560Blocks[0], ".diag-zone-section"),
        "grid-template-columns",
      ),
    ).toBe("auto minmax(0, 1fr)");
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(zone560Blocks[0], ".kc-seg-btn.diag-zone-btn"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(36);

    const { blocks: mob679Blocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*679px\s*\)\s*\{/g,
    );
    expect(getPropertyValue(getRuleBody(mob679Blocks[0], ".diag-sym-item"), "width")).toBe(
      "min(100%, clamp(210px, 74cqi, 252px))",
    );

    // Outer ha-card container still governs .diag-detail padding at <= 520px.
    const { blocks: pad520Blocks } = extractAtRuleBlocks(
      clean,
      /@container\s*\(\s*max-width\s*:\s*520px\s*\)\s*\{/g,
    );
    expect(pad520Blocks.length).toBe(1);
    expect(getPropertyValue(getRuleBody(pad520Blocks[0], ".diag-detail"), "padding")).toBe("12px");

    // Prose, titles, checklist, and inline markdown wrap without blowing out 360px / 200% zoom containers.
    expect(
      getPropertyValue(getRuleBody(clean, ".diag-detail .result-title"), "overflow-wrap"),
    ).toBe("break-word");
    expect(getPropertyValue(getRuleBody(clean, ".diag-body-text"), "overflow-wrap")).toBe(
      "break-word",
    );
    expect(getPropertyValue(getRuleBody(clean, ".diag-check-list"), "overflow-wrap")).toBe(
      "break-word",
    );
    expect(getPropertyValue(getRuleBody(clean, ".diag-detail code"), "font-size")).toBe(
      "max(var(--kc-font-xs), 0.875em)",
    );
  });

  it("enforces RTL logical properties and mirrors directional chapter chevrons in RTL", () => {
    expect(clean).not.toMatch(
      /(?:^|[;{\s])(?:margin-left|margin-right|padding-left|padding-right|border-left|border-right|left|right)\s*:/,
    );
    expect(clean).not.toMatch(/\btext-align\s*:\s*(?:left|right)\b/);

    expect(getPropertyValue(getRuleBody(clean, ".diag-search-hit"), "text-align")).toBe("start");
    expect(getPropertyValue(getRuleBody(clean, ".diag-sym-item"), "text-align")).toBe("start");
    expect(getPropertyValue(getRuleBody(clean, ".diag-check-list"), "padding-inline-start")).toBe(
      "18px",
    );
    expect(getPropertyValue(getRuleBody(clean, ".diag-action-box"), "border-inline-start")).toBe(
      "3px solid var(--kc-primary-icon)",
    );
    expect(
      getPropertyValue(
        getRuleBody(clean, ".diag-live-strip .fg-live-chip.diag-live-chip"),
        "text-align",
      ),
    ).toBe("start");

    const rtlMirror = getRuleBody(
      clean,
      '.diag-chapter-link:dir(rtl) .fg-ext-icon[icon="mdi:chevron-right"],\n  :host(:dir(rtl)) .diag-chapter-link .fg-ext-icon[icon="mdi:chevron-right"]',
    );
    expect(getPropertyValue(rtlMirror, "scale")).toBe("-1 1");
  });

  it("applies clean native button resets, unclipped focus rings, >= 24px touch targets, and coarse-pointer sizing", () => {
    const searchHit = getRuleBody(clean, ".diag-search-hit");
    expect(getPropertyValue(searchHit, "appearance")).toBe("none");
    expect(getPropertyValue(searchHit, "font")).toBe("inherit");
    expect(getPropertyValue(searchHit, "margin")).toBe("0");
    expect(Number.parseFloat(getPropertyValue(searchHit, "min-height"))).toBeGreaterThanOrEqual(44);

    const symItem = getRuleBody(clean, ".diag-sym-item");
    expect(getPropertyValue(symItem, "appearance")).toBe("none");
    expect(getPropertyValue(symItem, "font")).toBe("inherit");
    expect(getPropertyValue(symItem, "margin")).toBe("0");
    expect(Number.parseFloat(getPropertyValue(symItem, "min-height"))).toBeGreaterThanOrEqual(44);

    const chapterLink = getRuleBody(clean, ".fg-ext-link.diag-chapter-link");
    expect(getPropertyValue(chapterLink, "display")).toBe("inline-block");
    expect(Number.parseFloat(getPropertyValue(chapterLink, "min-height"))).toBeGreaterThanOrEqual(
      24,
    );

    // Scrollable controls inset their focus rings so overflow containers never clip them.
    expect(getPropertyValue(getRuleBody(clean, ".diag-search-hit:focus-visible"), "outline")).toBe(
      "var(--kc-focus-ring)",
    );
    expect(
      getPropertyValue(getRuleBody(clean, ".diag-search-hit:focus-visible"), "outline-offset"),
    ).toBe("-2px");
    expect(getPropertyValue(getRuleBody(clean, ".diag-sym-item:focus-visible"), "outline")).toBe(
      "var(--kc-focus-ring)",
    );
    expect(
      getPropertyValue(getRuleBody(clean, ".diag-sym-item:focus-visible"), "outline-offset"),
    ).toBe("-2px");
    expect(
      getPropertyValue(getRuleBody(clean, ".kc-seg-btn.diag-zone-btn:focus-visible"), "z-index"),
    ).toBe("1");

    const { blocks: coarseBlocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/g,
    );
    expect(coarseBlocks.length).toBe(1);
    expect(
      Number.parseFloat(
        getPropertyValue(getRuleBody(coarseBlocks[0], ".kc-seg-btn.diag-zone-btn"), "min-height"),
      ),
    ).toBeGreaterThanOrEqual(40);
    expect(
      Number.parseFloat(
        getPropertyValue(
          getRuleBody(coarseBlocks[0], ".fg-ext-link.diag-chapter-link"),
          "min-height",
        ),
      ),
    ).toBeGreaterThanOrEqual(36);
    expect(
      Number.parseFloat(
        getPropertyValue(
          getRuleBody(
            coarseBlocks[0],
            ".diag-live-strip .fg-live-chip.diag-live-chip.is-clickable",
          ),
          "min-height",
        ),
      ),
    ).toBeGreaterThanOrEqual(36);
  });

  it("supports Forced Colors Mode across dropdowns, active triage selections, scroll buttons, action box, and live dots", () => {
    const { blocks } = extractAtRuleBlocks(
      clean,
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/g,
    );
    expect(blocks.length).toBe(1);
    const fc = blocks[0];

    expect(fc).toContain(".diag-search-results");
    expect(fc).toContain(".diag-search-empty");
    expect(fc).toContain(".diag-zone-svg-wrap");
    expect(fc).toContain("CanvasText");
    expect(fc).toContain(".diag-search-hit.is-active");
    expect(fc).toContain(".kc-seg-btn.diag-zone-btn.is-active");
    expect(fc).toContain('.kc-seg-btn.diag-zone-btn[aria-pressed="true"]');
    expect(fc).toContain(".diag-sym-item.active");
    expect(fc).toContain('.diag-sym-item[aria-pressed="true"]');
    expect(fc).toContain("Highlight");
    expect(fc).toContain("HighlightText");
    expect(fc).toContain(".diag-sym-item.active:focus-visible");
    expect(fc).toContain(".diag-sym-strip-wrap .fg-scroll-strip-btn.diag-sym-scroll");
    expect(fc).toContain("ButtonText");
    expect(fc).toContain(".diag-action-box");
    expect(fc).toContain("border-inline-start-color: Highlight");
    expect(fc).toContain(".diag-live-strip .fg-live-dot");
  });
});
