/**
 * Static & runtime CSS parity guards across all KrautControl Lit cards, shared
 * components, chrome helpers, and design-system token stylesheets.
 *
 * Verifies that:
 * - Every `kc-*` design-system class and every card/component-prefixed class referenced in
 *   `html` / `svg` templates is defined in the component's runtime Lit `static styles`
 *   (or that lazy tab's own `TAB_STYLES`, without cross-tab leakage) or used as a DOM hook.
 * - Every card `styles*.ts` module is wired into its card's runtime styles.
 * - Every Lit card and shared component loads `KC_TOKENS` first in runtime `static styles`,
 *   and every card calling `chrome.ts` or shared template helpers loads the matching
 *   `KC_*_STYLES` stylesheets in runtime `static styles`.
 * - Every fallback-free `var(--kc-*)` design token referenced in runtime CSS is defined.
 * - Every `color-mix(...)`, `--kc-focus-ring` / `:focus-visible`, `@media (prefers-reduced-motion: reduce)`,
 *   and `@keyframes` definition/reference stays valid and consistent across runtime stylesheets.
 * - `frontend/src/styles/tokens.ts` maintains its delimited `ADR-19` core Material 3 token block.
 * - `DOM_TEST_HOOK_ALLOWLIST` stays minimal, non-redundant, and referenced by tests.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { CSSResult, CSSResultGroup } from "lit";
import { describe, expect, it } from "vitest";

import * as chromeHelpers from "../src/cards/chrome.ts";
import * as sharedCardHelpers from "../src/cards/shared.ts";
import { BULLET_GAUGE_STYLES } from "../src/components/bullet_gauge.ts";
import { KC_MEDIA_LIGHTBOX_STYLES } from "../src/components/media_lightbox.ts";
import { KC_STATUS_CHIPS_STYLES } from "../src/components/status_chips.ts";
import { X_AXIS_STYLES } from "../src/components/x_axis.ts";
import { KC_FIRE_BANNER_STYLES } from "../src/shared/fire_shutdown_banner.ts";
import { KC_TRICHOME_STYLES } from "../src/shared/trichome.ts";
import * as tokenStyles from "../src/styles/tokens.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_ROOT = path.join(REPO_ROOT, "frontend/src");
const CARDS_DIR = path.join(SRC_ROOT, "cards");
const COMPONENTS_DIR = path.join(SRC_ROOT, "components");

/** Prefixes that must always map to a loaded CSS selector (or explicit JS hook). */
const CHECKED_CLASS_PREFIX_RE =
  /^(?:kc|st|ac|cc|lc|pt|irr|cur|run|ov|cam|jr|fg|sh|nav|ai|calc|diag|prio|kind|vwc|chapter|chart|glossary|metric|mix|tier|slider|symptom|tab|table|badge|deviation|deviations|phase|guide|card|imp|target|tent|zone)-/;

/**
 * Minimal allowlist of semantic SVG / DOM classes intentionally attached purely as
 * stable selector hooks for unit/browser tests (styling comes from sibling `kc-*`
 * classes or SVG attributes). Every entry is verified below to remain actively
 * required by a template (not already defined in CSS or JS hooks) and referenced
 * in `frontend/tests/`.
 */
const DOM_TEST_HOOK_ALLOWLIST = new Set<string>([
  "ac-capacity-wrap",
  "ac-status-chip",
  "cc-alert-banner",
  "cc-dark-band",
  "cc-hard-max-line",
  "cc-minmax-area",
  "cc-probe-line",
  "cc-range-btn",
  "cc-spread-band",
  "cc-target-band",
  "diag-sym-scroll-left",
  "diag-sym-scroll-right",
  "diag-tab",
  "fg-tab-scroll-left",
  "fg-tab-scroll-right",
  "fg-tab-skeleton",
  "jr-composer",
  "jr-confirm-actions",
  "jr-search-toggle",
  "lc-tent-badge",
  "ov-alert-overflow",
  "ov-kpi-ceil-max",
]);

interface TemplateChunk {
  /** Template text with `${...}` replaced by `\0EXPR_i\0` sentinels. */
  pattern: string;
  /** Raw source text of each top-level `${...}` expression in this template. */
  expressions: string[];
}

interface ParsedClassRef {
  className: string;
  file: string;
}

interface CodeDepth {
  paren: number;
  bracket: number;
  brace: number;
}

interface LoadedTabCss {
  sheets: readonly CSSResult[];
  cssText: string;
  classes: Set<string>;
}

interface LoadedElementCss {
  baseSheets: readonly CSSResult[];
  baseCssText: string;
  baseClasses: Set<string>;
  lazyTabCssByFile: Map<string, LoadedTabCss>;
  allClasses: Set<string>;
}

interface CssRule {
  readonly selector: string;
  readonly body: string;
  readonly order: number;
}

const COLOR_MIX_SPACE_RE =
  /^in\s+(?:srgb|srgb-linear|display-p3|a98-rgb|prophoto-rgb|rec2020|lab|oklab|xyz|xyz-d50|xyz-d65|(?:hsl|hwb|lch|oklch)(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?)$/i;

const CSS_CLASS_SELECTOR_RE = /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g;

const CSS_ANIMATION_KEYWORDS = new Set([
  "none",
  "initial",
  "inherit",
  "unset",
  "revert",
  "revert-layer",
  "linear",
  "ease",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "step-start",
  "step-end",
  "infinite",
  "normal",
  "reverse",
  "alternate",
  "alternate-reverse",
  "forwards",
  "backwards",
  "both",
  "running",
  "paused",
  "auto",
]);

interface LocalBindings {
  /** RHS expressions for `const` / `let` declarations keyed by variable name. */
  declarations: Map<string, string[]>;
  /** Argument expressions passed to `<name>.push(...)` keyed by variable name. */
  pushedItems: Map<string, string[]>;
}

interface CardTarget {
  name: string;
  dir: string;
  elementFile: string;
  sourceFiles: string[];
}

/** Recursively list all `.ts` files under `dir`. */
function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out.sort();
}

/** Skip a JS/TS single- or double-quoted string starting at `idx`; returns index after closing quote. */
function skipQuoted(src: string, idx: number): number {
  const quote = src[idx];
  let i = idx + 1;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i++;
  }
  return i;
}

/** Skip a JS/TS template literal starting at `` ` ``; returns index after closing `` ` ``. */
function skipTemplateLiteral(src: string, idx: number): number {
  let i = idx + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") return i + 1;
    if (ch === "$" && src[i + 1] === "{") {
      i = skipBalancedBraces(src, i + 2);
      continue;
    }
    i++;
  }
  return i;
}

/** Advance past a JS comment, quoted string, or template literal at `idx`, or return `-1`. */
function skipNonCode(src: string, idx: number, includeTemplates = true): number {
  const ch = src[idx];
  if (ch === "/" && src[idx + 1] === "/") {
    const nl = src.indexOf("\n", idx + 2);
    return nl === -1 ? src.length : nl + 1;
  }
  if (ch === "/" && src[idx + 1] === "*") {
    const end = src.indexOf("*/", idx + 2);
    return end === -1 ? src.length : end + 2;
  }
  if (ch === "'" || ch === '"') return skipQuoted(src, idx);
  if (includeTemplates && ch === "`") return skipTemplateLiteral(src, idx);
  return -1;
}

/** Strip JS/TS `//` and `/* ... *\/` comments while preserving string and template literals. */
function stripJsComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      if (nl === -1) break;
      out += "\n";
      i = nl + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      out += " ";
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const next = skipQuoted(src, i);
      out += src.slice(i, next);
      i = next;
      continue;
    }
    if (ch === "`") {
      const next = skipTemplateLiteral(src, i);
      out += src.slice(i, next);
      i = next;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Given index right after `{`, advance past matching `}` respecting strings, comments, templates. */
function skipBalancedBraces(src: string, start: number): number {
  let i = start;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const skipped = skipNonCode(src, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    if (src[i] === "{") depth++;
    else if (src[i] === "}") depth--;
    i++;
  }
  return i;
}

/** Walk `src` from `start`, skipping comments/strings/templates and tracking `()[]{}` nesting. */
function walkCode(
  src: string,
  start: number,
  visit: (idx: number, ch: string, depth: CodeDepth) => boolean | undefined,
): number {
  let i = start;
  const depth: CodeDepth = { paren: 0, bracket: 0, brace: 0 };
  while (i < src.length) {
    const skipped = skipNonCode(src, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    const ch = src[i];
    if (visit(i, ch, depth) === true) return i;
    if (ch === "(") depth.paren++;
    else if (ch === ")") depth.paren--;
    else if (ch === "[") depth.bracket++;
    else if (ch === "]") depth.bracket--;
    else if (ch === "{") depth.brace++;
    else if (ch === "}") depth.brace--;
    i++;
  }
  return i;
}

function isTopLevel(d: CodeDepth): boolean {
  return d.paren === 0 && d.bracket === 0 && d.brace === 0;
}

/** Split a top-level comma-separated argument or array-element list. */
function splitTopLevelCommas(inner: string): string[] {
  const items: string[] = [];
  let segStart = 0;
  walkCode(inner, 0, (idx, ch, d) => {
    if (ch === "," && isTopLevel(d)) {
      items.push(inner.slice(segStart, idx));
      segStart = idx + 1;
    }
    return false;
  });
  items.push(inner.slice(segStart));
  return items;
}

/**
 * Extract every tagged template literal matching `tags` (e.g. `html`, `svg`),
 * including nested tagged templates inside `${...}` interpolations.
 */
function extractTaggedTemplates(src: string, tags: ReadonlySet<string>): TemplateChunk[] {
  const results: TemplateChunk[] = [];

  function parseTemplateBody(
    code: string,
    start: number,
  ): { chunk: TemplateChunk; nextIdx: number } {
    let pattern = "";
    const expressions: string[] = [];
    let i = start;
    while (i < code.length) {
      const ch = code[i];
      if (ch === "\\") {
        pattern += code.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "`") {
        return { chunk: { pattern, expressions }, nextIdx: i + 1 };
      }
      if (ch === "$" && code[i + 1] === "{") {
        const exprStart = i + 2;
        const afterBrace = skipBalancedBraces(code, exprStart);
        const expr = code.slice(exprStart, afterBrace - 1);
        const idx = expressions.length;
        expressions.push(expr);
        pattern += `\0EXPR_${idx}\0`;
        i = afterBrace;
        continue;
      }
      pattern += ch;
      i++;
    }
    return { chunk: { pattern, expressions }, nextIdx: i };
  }

  function scan(code: string): void {
    let i = 0;
    while (i < code.length) {
      const skipped = skipNonCode(code, i, false);
      if (skipped !== -1) {
        i = skipped;
        continue;
      }
      const ch = code[i];
      if (/[a-zA-Z_$]/.test(ch)) {
        const start = i;
        while (i < code.length && /[a-zA-Z0-9_$]/.test(code[i])) i++;
        const ident = code.slice(start, i);
        if (tags.has(ident) && code[i] === "`") {
          const parsed = parseTemplateBody(code, i + 1);
          results.push(parsed.chunk);
          for (const expr of parsed.chunk.expressions) scan(expr);
          i = parsed.nextIdx;
          continue;
        }
        continue;
      }
      if (ch === "`") {
        // Untyped template literal — still scan its `${...}` expressions for nested `html` templates.
        const parsed = parseTemplateBody(code, i + 1);
        for (const expr of parsed.chunk.expressions) scan(expr);
        i = parsed.nextIdx;
        continue;
      }
      i++;
    }
  }

  scan(src);
  return results;
}

/** Replace `url(...)` functions in linear time without backtracking-prone nested regex quantifiers. */
function stripCssUrls(cssText: string): string {
  const lower = cssText.toLowerCase();
  let out = "";
  let pos = 0;
  while (pos < cssText.length) {
    const start = lower.indexOf("url(", pos);
    if (start === -1) {
      out += cssText.slice(pos);
      break;
    }
    out += cssText.slice(pos, start);
    let depth = 1;
    let i = start + 4;
    while (i < cssText.length && depth > 0) {
      const ch = cssText[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      i++;
    }
    if (depth === 0) {
      out += " ";
      pos = i;
    } else {
      out += cssText.slice(start);
      break;
    }
  }
  return out;
}

/** Strip comments, `url(...)`, and string literals from CSS text before token scanning. */
function cleanCssForScanning(cssText: string): string {
  return stripCssUrls(cssText.replace(/\/\*[\s\S]*?\*\//g, " "))
    .replace(/"(?:\\.|[^"\\])*"/g, " ")
    .replace(/'(?:\\.|[^'\\])*'/g, " ");
}

/** Extract all CSS class selectors (`.foo-bar`) from raw CSS text. */
function extractCssClasses(cssText: string): Set<string> {
  const cleaned = cleanCssForScanning(cssText);
  const out = new Set<string>();
  for (const m of cleaned.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
    out.add(m[1]);
  }
  return out;
}

/**
 * Extract defined `--kc-*` CSS custom properties and required (fallback-free) `var(--kc-*)`
 * references from raw CSS text. Optional override hooks with explicit fallbacks (e.g.
 * `var(--kc-stack-gap, 10px)`) are permitted, while nested fallback-free references such as
 * `var(--kc-font-s)` inside `var(--kc-md-font-size, var(--kc-font-s))` remain verified.
 */
function extractKcCustomProperties(cssText: string): {
  defined: Set<string>;
  requiredReferenced: Set<string>;
} {
  const cleaned = cleanCssForScanning(cssText);
  const defined = new Set<string>();
  const requiredReferenced = new Set<string>();
  for (const m of cleaned.matchAll(/(--kc-[a-z0-9-]+)\s*:/g)) {
    defined.add(m[1]);
  }
  for (const m of cleaned.matchAll(/var\(\s*(--kc-[a-z0-9-]+)\s*\)/g)) {
    requiredReferenced.add(m[1]);
  }
  return { defined, requiredReferenced };
}

function isCssResult(value: unknown): value is CSSResult {
  return (
    typeof value === "object" &&
    value !== null &&
    "cssText" in value &&
    typeof value.cssText === "string"
  );
}

/** Recursively flatten Lit `CSSResultGroup` values into an ordered array of `CSSResult` sheets. */
function flattenCssResults(styles: CSSResultGroup | unknown): CSSResult[] {
  if (!styles) return [];
  if (Array.isArray(styles)) {
    return styles.flatMap((entry) => flattenCssResults(entry));
  }
  return isCssResult(styles) ? [styles] : [];
}

/** Recursively flatten Lit `CSSResultGroup` values (nested arrays / `CSSResult`) into raw CSS text. */
function flattenCssText(styles: CSSResultGroup | unknown): string {
  return flattenCssResults(styles)
    .map((sheet) => sheet.cssText)
    .join("\n");
}

/** Split a CSS value or selector list on top-level commas, respecting `(...)` and `[...]`. */
function splitCssTopLevelCommas(src: string): string[] {
  const items: string[] = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "(") paren += 1;
    else if (ch === ")" && paren > 0) paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]" && bracket > 0) bracket -= 1;
    else if (ch === "," && paren === 0 && bracket === 0) {
      const part = src.slice(start, i).trim();
      if (part) items.push(part);
      start = i + 1;
    }
  }
  const tail = src.slice(start).trim();
  if (tail) items.push(tail);
  return items;
}

/** Partition CSS rules by `@media (prefers-reduced-motion: reduce)` and `@media (forced-colors: active)`. */
function parseCssRules(cssText: string): {
  readonly normalRules: readonly CssRule[];
  readonly reducedRules: readonly CssRule[];
  readonly forcedColorsRules: readonly CssRule[];
} {
  const normalRules: CssRule[] = [];
  const reducedRules: CssRule[] = [];
  const forcedColorsRules: CssRule[] = [];
  let ruleOrder = 0;

  const parseBlock = (block: string, inReducedMotion: boolean, inForcedColors: boolean): void => {
    let i = 0;
    let preludeStart = 0;
    while (i < block.length) {
      const ch = block[i];
      if (ch === ";") {
        preludeStart = i + 1;
        i += 1;
        continue;
      }
      if (ch === "{") {
        const prelude = block.slice(preludeStart, i).trim();
        let depth = 1;
        let j = i + 1;
        while (j < block.length && depth > 0) {
          if (block[j] === "{") depth += 1;
          else if (block[j] === "}") depth -= 1;
          j += 1;
        }
        const inner = block.slice(i + 1, j - 1);
        if (prelude.startsWith("@")) {
          if (!/^@keyframes\b/i.test(prelude)) {
            const isMedia = /^@media\b/i.test(prelude);
            const isReduced =
              inReducedMotion || (isMedia && /prefers-reduced-motion\s*:\s*reduce/i.test(prelude));
            const isForced =
              inForcedColors || (isMedia && /forced-colors\s*:\s*active/i.test(prelude));
            parseBlock(inner, isReduced, isForced);
          }
        } else if (prelude) {
          const rule: CssRule = { selector: prelude, body: inner, order: ruleOrder++ };
          if (inForcedColors) {
            forcedColorsRules.push(rule);
          }
          if (inReducedMotion) {
            reducedRules.push(rule);
          } else {
            normalRules.push(rule);
          }
        }
        preludeStart = j;
        i = j;
        continue;
      }
      i += 1;
    }
  };

  parseBlock(cleanCssForScanning(cssText), false, false);
  return { normalRules, reducedRules, forcedColorsRules };
}

/** Validate CSS `color-mix(<color-interpolation-method>, <color1>, <color2>)` syntax & arguments. */
function findColorMixViolations(cssText: string): string[] {
  const cleaned = cleanCssForScanning(cssText);
  const violations: string[] = [];
  for (const m of cleaned.matchAll(/color-mix\s*\(/gi)) {
    const start = (m.index ?? 0) + m[0].length;
    let i = start;
    let depth = 1;
    while (i < cleaned.length && depth > 0) {
      if (cleaned[i] === "(") depth += 1;
      else if (cleaned[i] === ")") depth -= 1;
      i += 1;
    }
    if (depth !== 0) {
      violations.push(`unbalanced color-mix(${cleaned.slice(start, start + 40).trim()}...)`);
      continue;
    }
    const inner = cleaned.slice(start, i - 1).trim();
    const parts = splitCssTopLevelCommas(inner);
    if (parts.length !== 3) {
      violations.push(
        `color-mix(${inner.slice(0, 56)}) must have 3 arguments (space, color1, color2); found ${parts.length}`,
      );
      continue;
    }
    if (!COLOR_MIX_SPACE_RE.test(parts[0])) {
      violations.push(`color-mix(${inner.slice(0, 56)}) has invalid color space "${parts[0]}"`);
      continue;
    }
    const parsedPcts: number[] = [];
    let argInvalid = false;
    for (const arg of [parts[1], parts[2]]) {
      const tokens = tokenizeCssValue(arg);
      if (tokens.length === 0 || tokens.length > 2) {
        violations.push(`color-mix(${inner.slice(0, 56)}) has malformed color argument "${arg}"`);
        argInvalid = true;
        break;
      }
      const nonPct = tokens.filter((tok) => !/^-?\d+(?:\.\d+)?%$/.test(tok));
      if (nonPct.length !== 1) {
        violations.push(`color-mix(${inner.slice(0, 56)}) missing valid color token in "${arg}"`);
        argInvalid = true;
        break;
      }
      for (const tok of tokens) {
        const pctMatch = /^(-?\d+(?:\.\d+)?)%$/.exec(tok);
        if (pctMatch) {
          const pct = Number(pctMatch[1]);
          if (pct < 0 || pct > 100) {
            violations.push(
              `color-mix(${inner.slice(0, 56)}) percentage out of [0%, 100%] in "${arg}"`,
            );
            argInvalid = true;
            break;
          }
          parsedPcts.push(pct);
        }
      }
      if (argInvalid) break;
    }
    if (!argInvalid && parsedPcts.length === 2 && parsedPcts[0] + parsedPcts[1] === 0) {
      violations.push(`color-mix(${inner.slice(0, 56)}) has both percentages summing to 0%`);
    }
  }
  return violations;
}

/** Validate `--kc-focus-ring` usage and ensure no bare `outline: none` lacks a visible replacement. */
function findFocusRingViolations(cssText: string): string[] {
  const cleaned = cleanCssForScanning(cssText);
  const violations: string[] = [];

  for (const m of cleaned.matchAll(
    /outline\s*:\s*[^;{}]*\b(?:\d+(?:\.\d+)?(?:px|rem|em)|solid|dashed|dotted)\b[^;{}]*var\(\s*--kc-focus-ring\s*(?:,|\))/gi,
  )) {
    violations.push(`redundant outline shorthand with --kc-focus-ring: ${m[0].trim()}`);
  }
  for (const m of cleaned.matchAll(
    /box-shadow\s*:\s*[^;{}]*var\(\s*--kc-focus-ring\s*(?:,|\))/gi,
  )) {
    violations.push(`invalid box-shadow using --kc-focus-ring: ${m[0].trim()}`);
  }

  const { normalRules, forcedColorsRules } = parseCssRules(cssText);
  for (const rule of normalRules) {
    const decls = rule.body
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d.length > 0);
    const suppressesOutline = decls.some((decl) =>
      /^(?:outline\s*:\s*(?:none|0(?:px|rem|em)?)|outline-style\s*:\s*none|outline-width\s*:\s*0(?:px|rem|em)?|outline-color\s*:\s*transparent)(?:\s*!important)?$/i.test(
        decl,
      ),
    );
    if (!suppressesOutline) continue;

    const hasVisibleBoxShadow = decls.some((decl) => {
      const m = /^box-shadow\s*:\s*(.+)$/is.exec(decl);
      return m !== null && !/^none\b/i.test(m[1].trim());
    });
    const hasVisibleBorder = decls.some((decl) => {
      const m = /^border(?:-(?:color|width|style))?\s*:\s*(.+)$/is.exec(decl);
      return m !== null && !/^(?:none|0(?:px)?)\b/i.test(m[1].trim());
    });

    for (const branch of splitCssTopLevelCommas(rule.selector)) {
      // Allowing `:not(:focus-visible)` suppresses only mouse/programmatic outlines while keeping keyboard rings.
      if (/:not\(\s*:focus-visible\s*\)/i.test(branch)) continue;
      if (!hasVisibleBoxShadow && !hasVisibleBorder) {
        violations.push(
          `bare outline suppression without visible replacement on "${branch.replace(/\s+/g, " ")}"`,
        );
        continue;
      }
      // Forced Colors strips box-shadow, so `:focus-visible` box-shadow replacements need a forced-colors outline/border fallback.
      if (hasVisibleBoxShadow && !hasVisibleBorder && /:focus-visible\b/i.test(branch)) {
        const classes = [...branch.matchAll(CSS_CLASS_SELECTOR_RE)].map((m) => m[1]);
        const hasForcedFallback = forcedColorsRules.some((fRule) => {
          const restoresVisible = /(?:^|;)\s*(?:outline|border)\s*:\s*(?!none\b|0\b)/i.test(
            fRule.body,
          );
          if (!restoresVisible) return false;
          return splitCssTopLevelCommas(fRule.selector).some((fBranch) => {
            if (!/:focus-visible\b/i.test(fBranch)) return false;
            if (classes.length === 0) {
              return fBranch.replace(/\s+/g, " ") === branch.replace(/\s+/g, " ");
            }
            const fClasses = new Set([...fBranch.matchAll(CSS_CLASS_SELECTOR_RE)].map((m) => m[1]));
            return classes.every((cls) => fClasses.has(cls));
          });
        });
        if (!hasForcedFallback) {
          violations.push(
            `outline:none + box-shadow on "${branch.replace(/\s+/g, " ")}" lacks @media (forced-colors: active) outline/border fallback`,
          );
        }
      }
    }
  }

  return violations;
}

/** Estimate CSS selector specificity `(ids, classes+attrs+pseudos, elements)` ignoring `:where(...)`. */
function selectorSpecificity(selector: string): readonly [number, number, number] {
  const withoutWhere = selector.replace(/:where\([^()]*\)/g, "");
  const ids = (withoutWhere.match(/#[a-zA-Z_-][a-zA-Z0-9_-]*/g) ?? []).length;
  const classes =
    (withoutWhere.match(CSS_CLASS_SELECTOR_RE) ?? []).length +
    (withoutWhere.match(/\[[^\]]+\]/g) ?? []).length +
    (withoutWhere.match(/(?<!:):[a-zA-Z-]+/g) ?? []).filter(
      (p) => !/^:(?:is|not|has|where|before|after)$/i.test(p),
    ).length;
  const stripped = withoutWhere.replace(
    /\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\[[^\]]+\]|::?[a-zA-Z-]+(?:\([^()]*\))?/g,
    " ",
  );
  const elements = (stripped.match(/\b[a-zA-Z][a-zA-Z0-9-]*\b/g) ?? []).length;
  return [ids, classes, elements];
}

function compareSpecificity(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

/** Verify every `transition` / `animation` rule has a matching `@media (prefers-reduced-motion: reduce)` override. */
function findUncoveredMotionRules(cssText: string): string[] {
  const { normalRules, reducedRules } = parseCssRules(cssText);
  const violations: string[] = [];

  const hasUniversalReset = (resetProp: "transition" | "animation"): boolean => {
    const universalRe = new RegExp(`(?:^|;)\\s*${resetProp}\\s*:\\s*none\\s*!important\\b`, "i");
    return reducedRules.some(
      (rRule) =>
        universalRe.test(rRule.body) &&
        splitCssTopLevelCommas(rRule.selector).some((branch) => branch === "*"),
    );
  };

  for (const rule of normalRules) {
    const decls = rule.body
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d.length > 0);
    for (const prop of ["transition", "animation", "animation-name"] as const) {
      const hasMotion = decls.some((decl) => {
        const match = new RegExp(`^${prop}\\s*:\\s*(.+)$`, "is").exec(decl);
        return match !== null && !/^none\b/i.test(match[1].trim());
      });
      if (!hasMotion) continue;

      const resetProp: "transition" | "animation" = prop === "animation-name" ? "animation" : prop;
      if (hasUniversalReset(resetProp)) continue;

      const resetRe = new RegExp(`(?:^|;)\\s*${resetProp}\\s*:\\s*none\\b`, "i");
      const importantResetRe = new RegExp(
        `(?:^|;)\\s*${resetProp}\\s*:\\s*none\\s*!important\\b`,
        "i",
      );
      for (const branch of splitCssTopLevelCommas(rule.selector)) {
        const classes = [...branch.matchAll(CSS_CLASS_SELECTOR_RE)].map((m) => m[1]);
        const normalizedBranch = branch.replace(/\s+/g, " ");
        const branchSpec = selectorSpecificity(normalizedBranch);
        const covered = reducedRules.some((rRule) => {
          if (!resetRe.test(rRule.body)) return false;
          const isImportant = importantResetRe.test(rRule.body);
          return splitCssTopLevelCommas(rRule.selector).some((rBranch) => {
            const normalizedRBranch = rBranch.replace(/\s+/g, " ");
            const matchesTarget =
              classes.length === 0
                ? normalizedRBranch === normalizedBranch
                : classes.every((cls) =>
                    new Set([...rBranch.matchAll(CSS_CLASS_SELECTOR_RE)].map((m) => m[1])).has(cls),
                  );
            if (!matchesTarget) return false;
            if (isImportant) return true;
            const cmp = compareSpecificity(selectorSpecificity(normalizedRBranch), branchSpec);
            return cmp > 0 || (cmp === 0 && rRule.order > rule.order);
          });
        });
        if (!covered) {
          violations.push(`${prop} on "${normalizedBranch}"`);
        }
      }
    }
  }
  return violations;
}

function tokenizeCssValue(raw: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i += 1;
    if (i >= raw.length) break;
    const start = i;
    let depth = 0;
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === "(") depth += 1;
      else if (ch === ")" && depth > 0) depth -= 1;
      else if (depth === 0 && /\s/.test(ch)) break;
      i += 1;
    }
    tokens.push(raw.slice(start, i));
  }
  return tokens;
}

function extractDefinedKeyframes(cssText: string): Set<string> {
  const cleaned = cleanCssForScanning(cssText);
  const defined = new Set<string>();
  for (const m of cleaned.matchAll(/@keyframes\s+([A-Za-z_-][A-Za-z0-9_-]*)\b/gi)) {
    defined.add(m[1]);
  }
  return defined;
}

function extractReferencedKeyframes(
  cssText: string,
): Array<{ readonly name: string; readonly selector: string }> {
  const { normalRules, reducedRules } = parseCssRules(cssText);
  const refs: Array<{ readonly name: string; readonly selector: string }> = [];
  const seen = new Set<string>();

  for (const rule of [...normalRules, ...reducedRules]) {
    const decls = rule.body
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d.length > 0);
    for (const decl of decls) {
      const match = /^(animation|animation-name)\s*:\s*(.+)$/is.exec(decl);
      if (!match) continue;
      const value = match[2].replace(/!important\s*$/i, "").trim();
      for (const layer of splitCssTopLevelCommas(value)) {
        for (const tok of tokenizeCssValue(layer)) {
          if (!/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(tok)) continue;
          if (CSS_ANIMATION_KEYWORDS.has(tok.toLowerCase())) continue;
          const key = `${tok}@${rule.selector}`;
          if (!seen.has(key)) {
            seen.add(key);
            refs.push({ name: tok, selector: rule.selector.replace(/\s+/g, " ") });
          }
        }
      }
    }
  }
  return refs;
}

function findUnresolvedKeyframes(cssText: string): string[] {
  const defined = extractDefinedKeyframes(cssText);
  const violations: string[] = [];
  for (const ref of extractReferencedKeyframes(cssText)) {
    if (!defined.has(ref.name)) {
      violations.push(
        `animation "${ref.name}" on "${ref.selector}" has no @keyframes in element styles`,
      );
    }
  }
  return violations;
}

function findDeadKeyframes(
  cssText: string,
  excludedNames: ReadonlySet<string> = new Set(),
): string[] {
  const defined = extractDefinedKeyframes(cssText);
  const referenced = new Set(extractReferencedKeyframes(cssText).map((r) => r.name));
  const dead: string[] = [];
  for (const name of defined) {
    if (!excludedNames.has(name) && !referenced.has(name)) {
      dead.push(name);
    }
  }
  return dead.sort();
}

const loadedCssCache = new Map<string, LoadedElementCss>();

/**
 * Evaluate a LitElement module at runtime to collect its eager `static styles` separately
 * from any dynamically loaded lazy tab `TAB_STYLES` (`() => import("./tabs/foo.ts")`).
 */
async function resolveElementLoadedCss(elementFile: string): Promise<LoadedElementCss> {
  const cached = loadedCssCache.get(elementFile);
  if (cached) return cached;

  const mod = (await import(pathToFileURL(elementFile).href)) as Record<string, unknown>;
  const seenCtors = new Set<unknown>();
  const baseSheets: CSSResult[] = [];
  for (const exported of Object.values(mod)) {
    if (typeof exported === "function" && "styles" in exported && !seenCtors.has(exported)) {
      seenCtors.add(exported);
      baseSheets.push(...flattenCssResults((exported as { styles?: CSSResultGroup }).styles));
    }
  }

  // Also inspect custom elements registered via `defineElementOnce(...)` (e.g. non-exported components)
  // and dynamic lazy tab loaders (`() => import("./tabs/foo.ts")`) exporting `TAB_STYLES`.
  const srcNoComments = stripJsComments(fs.readFileSync(elementFile, "utf8"));
  for (const m of srcNoComments.matchAll(
    /(?:defineElementOnce|customElements\.define)\(\s*["']([^"']+)["']/g,
  )) {
    const ctor = customElements.get(m[1]) as { styles?: CSSResultGroup } | undefined;
    if (ctor && "styles" in ctor && !seenCtors.has(ctor)) {
      seenCtors.add(ctor);
      baseSheets.push(...flattenCssResults(ctor.styles));
    }
  }

  const baseCssText = baseSheets.map((s) => s.cssText).join("\n");
  const baseClasses = extractCssClasses(baseCssText);
  const lazyTabCssByFile = new Map<string, LoadedTabCss>();
  const allClasses = new Set<string>(baseClasses);

  for (const m of srcNoComments.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = m[1];
    if (!spec.startsWith(".")) continue;
    let resolved = path.resolve(path.dirname(elementFile), spec);
    if (!resolved.endsWith(".ts") && fs.existsSync(`${resolved}.ts`)) {
      resolved = `${resolved}.ts`;
    }
    if (!fs.existsSync(resolved)) continue;
    const tabMod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
    if ("TAB_STYLES" in tabMod) {
      const tabSheets = flattenCssResults(tabMod.TAB_STYLES);
      const tabCssText = tabSheets.map((s) => s.cssText).join("\n");
      const tabClasses = extractCssClasses(tabCssText);
      lazyTabCssByFile.set(resolved, {
        sheets: tabSheets,
        cssText: tabCssText,
        classes: tabClasses,
      });
      for (const c of tabClasses) allClasses.add(c);
    }
  }

  const result: LoadedElementCss = {
    baseSheets,
    baseCssText,
    baseClasses,
    lazyTabCssByFile,
    allClasses,
  };
  loadedCssCache.set(elementFile, result);
  return result;
}

/** Resolve all relative `.ts` files statically imported or re-exported by `filePath`. */
function extractRelativeStaticImports(filePath: string): Set<string> {
  const src = stripJsComments(fs.readFileSync(filePath, "utf8"));
  const dir = path.dirname(filePath);
  const out = new Set<string>();
  const importRe = /(?:\b(?:import|export)\b[^"'`]*?\bfrom\s*|\bimport\s+)["'](\.[^"']+)["']/g;
  for (const m of src.matchAll(importRe)) {
    let resolved = path.resolve(dir, m[1]);
    if (!resolved.endsWith(".ts") && fs.existsSync(`${resolved}.ts`)) {
      resolved = `${resolved}.ts`;
    }
    if (fs.existsSync(resolved)) out.add(resolved);
  }
  return out;
}

/**
 * Compute per-file available CSS classes for a card so lazy tabs (`TAB_STYLES`) are
 * verified in isolation and eager card chrome cannot silently rely on lazy tab styles.
 */
function resolveCardFileCssScope(
  target: CardTarget,
  loaded: LoadedElementCss,
): Map<string, Set<string>> {
  const scopeByFile = new Map<string, Set<string>>();
  if (loaded.lazyTabCssByFile.size === 0) {
    for (const file of target.sourceFiles) {
      scopeByFile.set(file, loaded.baseClasses);
    }
    return scopeByFile;
  }

  const dirPrefix = `${target.dir}${path.sep}`;

  // Track which lazy tabs statically import each non-tab helper (e.g. `charts_targets.ts` -> `tabs/targets.ts`).
  const importingTabsByHelper = new Map<string, Set<string>>();
  const eagerImports = new Set<string>([target.elementFile]);
  const visitEager = (file: string): void => {
    for (const dep of extractRelativeStaticImports(file)) {
      if (loaded.lazyTabCssByFile.has(dep) || eagerImports.has(dep)) continue;
      if (dep.startsWith(dirPrefix)) {
        eagerImports.add(dep);
        visitEager(dep);
      }
    }
  };
  visitEager(target.elementFile);

  for (const tabFile of loaded.lazyTabCssByFile.keys()) {
    const visited = new Set<string>([tabFile]);
    const walkTab = (file: string): void => {
      for (const dep of extractRelativeStaticImports(file)) {
        if (visited.has(dep) || !dep.startsWith(dirPrefix)) continue;
        visited.add(dep);
        const set = importingTabsByHelper.get(dep) ?? new Set<string>();
        set.add(tabFile);
        importingTabsByHelper.set(dep, set);
        walkTab(dep);
      }
    };
    walkTab(tabFile);
  }

  for (const file of target.sourceFiles) {
    const ownTab = loaded.lazyTabCssByFile.get(file);
    if (ownTab) {
      scopeByFile.set(file, new Set([...loaded.baseClasses, ...ownTab.classes]));
      continue;
    }
    const importingTabs = importingTabsByHelper.get(file);
    if (!eagerImports.has(file) && importingTabs && importingTabs.size === 1) {
      const [onlyTab] = importingTabs;
      const tabCss = loaded.lazyTabCssByFile.get(onlyTab);
      scopeByFile.set(
        file,
        tabCss ? new Set([...loaded.baseClasses, ...tabCss.classes]) : loaded.baseClasses,
      );
      continue;
    }
    scopeByFile.set(file, loaded.baseClasses);
  }
  return scopeByFile;
}

/**
 * Extract local `const`/`let` bindings and `<ident>.push(...)` array mutations while
 * skipping comments/strings and handling function type annotations (`: () => void = ...`).
 */
function extractLocalBindings(src: string): LocalBindings {
  const declarations = new Map<string, string[]>();
  const pushedItems = new Map<string, string[]>();

  const code = stripJsComments(src);
  let i = 0;
  while (i < code.length) {
    const skipped = skipNonCode(code, i);
    if (skipped !== -1) {
      i = skipped;
      continue;
    }
    if (!/[a-zA-Z_$]/.test(code[i])) {
      i++;
      continue;
    }
    const identStart = i;
    while (i < code.length && /[a-zA-Z0-9_$]/.test(code[i])) i++;
    const ident = code.slice(identStart, i);

    if (
      (ident === "const" || ident === "let") &&
      (identStart === 0 || !/[a-zA-Z0-9_$.]/.test(code[identStart - 1]))
    ) {
      let cursor = i;
      while (cursor < code.length && /\s/.test(code[cursor])) cursor++;
      if (cursor < code.length && /[a-zA-Z_$]/.test(code[cursor])) {
        const nameStart = cursor;
        while (cursor < code.length && /[a-zA-Z0-9_$]/.test(code[cursor])) cursor++;
        const varName = code.slice(nameStart, cursor);
        while (cursor < code.length && /\s/.test(code[cursor])) cursor++;

        // Advance past optional TypeScript type annotation (`: Foo` or `: () => void`).
        if (code[cursor] === ":") {
          let angleDepth = 0;
          cursor = walkCode(code, cursor + 1, (idx, ch, d) => {
            if (isTopLevel(d)) {
              if (ch === "<") {
                angleDepth++;
                return false;
              }
              if (ch === ">" && angleDepth > 0 && code[idx - 1] !== "=") {
                angleDepth--;
                return false;
              }
              if (angleDepth === 0) {
                if (ch === ";" || ch === "\n") return true;
                if (ch === "=" && code[idx + 1] !== ">" && code[idx + 1] !== "=") return true;
              }
            }
            return false;
          });
        }

        if (code[cursor] === "=" && code[cursor + 1] !== "=" && code[cursor + 1] !== ">") {
          const rhsStart = cursor + 1;
          const rhsEnd = walkCode(code, rhsStart, (_idx, ch, d) => ch === ";" && isTopLevel(d));
          const rhs = code.slice(rhsStart, rhsEnd).trim();
          if (rhs) {
            const list = declarations.get(varName) ?? [];
            list.push(rhs);
            declarations.set(varName, list);
          }
        }
      }
      continue;
    }

    // Capture `<ident>.push(arg1, arg2)` mutations on local class arrays.
    let dotCursor = i;
    while (dotCursor < code.length && /\s/.test(code[dotCursor])) dotCursor++;
    if (code.slice(dotCursor, dotCursor + 5) === ".push") {
      let openParen = dotCursor + 5;
      while (openParen < code.length && /\s/.test(code[openParen])) openParen++;
      if (code[openParen] === "(") {
        let closeParen = -1;
        walkCode(code, openParen + 1, (idx, ch, d) => {
          if (ch === ")" && isTopLevel(d)) {
            closeParen = idx;
            return true;
          }
          return false;
        });
        if (closeParen !== -1) {
          const args = splitTopLevelCommas(code.slice(openParen + 1, closeParen))
            .map((a) => a.trim())
            .filter(Boolean);
          if (args.length > 0) {
            const list = pushedItems.get(ident) ?? [];
            list.push(...args);
            pushedItems.set(ident, list);
          }
        }
      }
    }
  }

  return { declarations, pushedItems };
}

/** Find matching closing delimiter index for an opening `[` or `(` at index `0` of `expr`. */
function findMatchingDelimiter(expr: string, openChar: "[" | "(", closeChar: "]" | ")"): number {
  if (!expr.startsWith(openChar)) return -1;
  let matchIdx = -1;
  walkCode(expr, 1, (idx, ch, d) => {
    if (ch === closeChar && isTopLevel(d)) {
      matchIdx = idx;
      return true;
    }
    return false;
  });
  return matchIdx;
}

/**
 * Extract static string-literal class names from a single `${...}` expression
 * embedded inside a `class="..."` or unquoted `class=${...}` attribute (handling
 * ternaries, logical `&&`/`||`/`??`, template literals, array joins, `_joinClasses(...)` /
 * `_joinClass(...)` helpers, local `const`/`let` bindings + `.push(...)`, and parenthesized
 * groups without pulling string literals from comparison conditions).
 */
function extractClassTokensFromExpr(
  rawExpr: string,
  localBindings?: LocalBindings,
  visitedBindings = new Set<string>(),
  allowRawArray = false,
): string[] {
  const expr = rawExpr.trim();
  if (!expr) return [];

  // Strip balanced outer parentheses.
  if (expr.startsWith("(") && expr.endsWith(")")) {
    if (findMatchingDelimiter(expr, "(", ")") === expr.length - 1) {
      return extractClassTokensFromExpr(
        expr.slice(1, -1),
        localBindings,
        visitedBindings,
        allowRawArray,
      );
    }
  }

  // Exact single/double-quoted string literal.
  if (
    (expr.startsWith('"') && expr.endsWith('"') && skipQuoted(expr, 0) === expr.length) ||
    (expr.startsWith("'") && expr.endsWith("'") && skipQuoted(expr, 0) === expr.length)
  ) {
    return expr
      .slice(1, -1)
      .split(/\s+/)
      .filter((tok) => tok.length > 0);
  }

  // Template literal expression: extract static class tokens and nested `${...}` expressions,
  // skipping partial dynamic prefixes/suffixes joined with `-` (e.g. `tone-${tone}`).
  if (expr.startsWith("`") && expr.endsWith("`") && skipTemplateLiteral(expr, 0) === expr.length) {
    const out: string[] = [];
    let i = 1;
    let staticSeg = "";
    let precededByExpr = false;
    const flushStatic = (followedByExpr: boolean): { endsWithPartial: boolean } => {
      const endsWithPartial = followedByExpr && /-$/.test(staticSeg);
      const parts = staticSeg.split(/\s+/).filter((tok) => tok.length > 0);
      parts.forEach((tok, idx) => {
        const isPartialPrefix = followedByExpr && idx === parts.length - 1 && tok.endsWith("-");
        const isPartialSuffix = precededByExpr && idx === 0 && tok.startsWith("-");
        if (!isPartialPrefix && !isPartialSuffix && /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(tok)) {
          out.push(tok);
        }
      });
      staticSeg = "";
      return { endsWithPartial };
    };
    while (i < expr.length - 1) {
      const ch = expr[i];
      if (ch === "\\") {
        staticSeg += expr.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "$" && expr[i + 1] === "{") {
        const { endsWithPartial } = flushStatic(true);
        const exprStart = i + 2;
        const afterBrace = skipBalancedBraces(expr, exprStart);
        const followedByDash = expr[afterBrace] === "-";
        if (!endsWithPartial && !followedByDash) {
          out.push(
            ...extractClassTokensFromExpr(
              expr.slice(exprStart, afterBrace - 1),
              localBindings,
              visitedBindings,
            ),
          );
        }
        precededByExpr = true;
        i = afterBrace;
        continue;
      }
      staticSeg += ch;
      i++;
    }
    flushStatic(false);
    return out;
  }

  // Array literal joined into a class list (or raw array when resolved from `<ident>.join(" ")`).
  if (expr.startsWith("[")) {
    const closeBracket = findMatchingDelimiter(expr, "[", "]");
    if (closeBracket !== -1) {
      const tail = expr.slice(closeBracket + 1).trim();
      const isJoined = /^(?:\s*\.filter\([^)]*\))?\s*\.join\(\s*["']\s+["']\s*\)$/.test(tail);
      if (isJoined || (allowRawArray && tail === "")) {
        return splitTopLevelCommas(expr.slice(1, closeBracket)).flatMap((item) =>
          extractClassTokensFromExpr(item, localBindings, visitedBindings),
        );
      }
    }
  }

  // Local array identifier joined into a class list: `rowClasses.join(" ")` / `rowClasses.filter(Boolean).join(" ")`.
  const identJoinMatch =
    /^([a-zA-Z_$][a-zA-Z0-9_$]*)(?:\s*\.filter\([^)]*\))?\s*\.join\(\s*["']\s+["']\s*\)$/.exec(
      expr,
    );
  if (identJoinMatch && localBindings) {
    const name = identJoinMatch[1];
    if (!visitedBindings.has(name)) {
      const nextVisited = new Set(visitedBindings);
      nextVisited.add(name);
      const fromDecl = (localBindings.declarations.get(name) ?? []).flatMap((rhs) =>
        extractClassTokensFromExpr(rhs, localBindings, nextVisited, true),
      );
      const fromPush = (localBindings.pushedItems.get(name) ?? []).flatMap((arg) =>
        extractClassTokensFromExpr(arg, localBindings, nextVisited),
      );
      return [...fromDecl, ...fromPush];
    }
  }

  // Known class-joining helper calls: `_joinClasses(...)` / `_joinClass(...)`.
  const joinHelperMatch = /^_?joinClass(?:es)?\s*\(/.exec(expr);
  if (joinHelperMatch) {
    const openIdx = joinHelperMatch[0].length - 1;
    const sub = expr.slice(openIdx);
    const closeRel = findMatchingDelimiter(sub, "(", ")");
    if (closeRel !== -1 && openIdx + closeRel === expr.length - 1) {
      return splitTopLevelCommas(sub.slice(1, closeRel)).flatMap((arg) =>
        extractClassTokensFromExpr(arg, localBindings, visitedBindings),
      );
    }
  }

  // Top-level ternary `cond ? a : b` — ignore `cond`, inspect `a` and `b`.
  let questionIdx = -1;
  let ternaryDepth = 0;
  let colonIdx = -1;
  walkCode(expr, 0, (idx, ch, d) => {
    if (!isTopLevel(d)) return false;
    if (ch === "?" && expr[idx + 1] !== "?" && expr[idx + 1] !== ".") {
      if (questionIdx === -1) questionIdx = idx;
      ternaryDepth++;
    } else if (ch === ":" && questionIdx !== -1) {
      ternaryDepth--;
      if (ternaryDepth === 0) {
        colonIdx = idx;
        return true;
      }
    }
    return false;
  });
  if (questionIdx !== -1 && colonIdx !== -1) {
    return [
      ...extractClassTokensFromExpr(
        expr.slice(questionIdx + 1, colonIdx),
        localBindings,
        visitedBindings,
      ),
      ...extractClassTokensFromExpr(expr.slice(colonIdx + 1), localBindings, visitedBindings),
    ];
  }

  // Top-level `&&` / `||` / `??`: inspect right-hand operand (and left for `||`/`??`).
  let logicalOp: { op: string; idx: number } | null = null;
  walkCode(expr, 0, (idx, _ch, d) => {
    if (!isTopLevel(d) || idx >= expr.length - 1) return false;
    const two = expr.slice(idx, idx + 2);
    if (two === "&&" || two === "||" || two === "??") {
      logicalOp = { op: two, idx };
      return true;
    }
    return false;
  });
  if (logicalOp !== null) {
    const { op, idx } = logicalOp as { op: string; idx: number };
    if (op === "&&") {
      return extractClassTokensFromExpr(expr.slice(idx + 2), localBindings, visitedBindings);
    }
    return [
      ...extractClassTokensFromExpr(expr.slice(0, idx), localBindings, visitedBindings),
      ...extractClassTokensFromExpr(expr.slice(idx + 2), localBindings, visitedBindings),
    ];
  }

  // Resolve local `const`/`let` bindings (e.g. `const cls = ...; html`<div class=${cls}>``).
  if (localBindings && /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(expr) && !visitedBindings.has(expr)) {
    const rhsList = localBindings.declarations.get(expr);
    if (rhsList) {
      const nextVisited = new Set(visitedBindings);
      nextVisited.add(expr);
      return rhsList.flatMap((rhs) => extractClassTokensFromExpr(rhs, localBindings, nextVisited));
    }
  }

  // Pure dynamic expressions (function calls, member lookups, etc.) are ignored.
  return [];
}

/** Extract static, dynamic-literal, and local-const class names from `html`/`svg` templates. */
function extractTemplateClassRefsFromSource(src: string, filePath: string): ParsedClassRef[] {
  const templates = extractTaggedTemplates(src, new Set(["html", "svg"]));
  const localBindings = extractLocalBindings(src);
  const refs: ParsedClassRef[] = [];
  const classAttrRe = /(?<![a-zA-Z0-9_-])class\s*=\s*(?:"([^"]*)"|'([^']*)'|(\0EXPR_\d+\0))/g;

  for (const tpl of templates) {
    for (const match of tpl.pattern.matchAll(classAttrRe)) {
      const attrVal = match[1] ?? match[2] ?? match[3] ?? "";
      for (const rawTok of attrVal.split(/\s+/)) {
        if (!rawTok) continue;
        const singleExprMatch = /^\0EXPR_(\d+)\0$/.exec(rawTok);
        if (singleExprMatch) {
          const expr = tpl.expressions[Number(singleExprMatch[1])] ?? "";
          for (const cls of extractClassTokensFromExpr(expr, localBindings)) {
            refs.push({ className: cls, file: filePath });
          }
          continue;
        }
        if (rawTok.includes("\0EXPR_")) {
          // Extract static class prefix glued before a leading-space expression (e.g. `kc-val-main${toneCls}`),
          // while skipping partial dynamic prefixes/suffixes joined with `-` (e.g. `tone-${tone}`).
          const parts = rawTok.split(/\0EXPR_(\d+)\0/);
          for (let idx = 0; idx < parts.length; idx++) {
            const part = parts[idx];
            if (!part) continue;
            if (idx % 2 === 1) {
              const prevPart = parts[idx - 1] ?? "";
              const nextPart = parts[idx + 1] ?? "";
              if (!prevPart.endsWith("-") && !nextPart.startsWith("-")) {
                const expr = tpl.expressions[Number(part)] ?? "";
                for (const cls of extractClassTokensFromExpr(expr, localBindings)) {
                  refs.push({ className: cls, file: filePath });
                }
              }
            } else if (
              !part.endsWith("-") &&
              !part.startsWith("-") &&
              /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(part)
            ) {
              refs.push({ className: part, file: filePath });
            }
          }
          continue;
        }
        refs.push({ className: rawTok, file: filePath });
      }
    }
  }
  return refs;
}

/** Extract static and dynamic-literal class names from all `html`/`svg` templates in a file. */
function extractTemplateClassRefs(filePath: string): ParsedClassRef[] {
  return extractTemplateClassRefsFromSource(fs.readFileSync(filePath, "utf8"), filePath);
}

/** Extract class names referenced as JS DOM query/classList hooks in a file. */
function extractJsClassHooks(filePath: string): Set<string> {
  const src = stripJsComments(fs.readFileSync(filePath, "utf8"));
  const hooks = new Set<string>();
  const selectorCallRe =
    /(?:querySelector(?:All)?|closest|matches)\s*(?:<[^>]*>)?\s*\(\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`)/g;
  for (const m of src.matchAll(selectorCallRe)) {
    const sel = (m[1] ?? m[2] ?? m[3] ?? "").replace(/\$\{[^}]*\}/g, " ");
    for (const cm of sel.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
      hooks.add(cm[1]);
    }
  }
  // Also recognize selector strings assigned to focus-restoration / DOM-hook fields
  // (e.g. `returnFallback: \`... .ac-resume-btn\`` or `selector = ".foo"`).
  const fallbackSelectorRe = /\[data-[a-z0-9-]+[^\]]*\]\s+\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g;
  for (const m of src.matchAll(fallbackSelectorRe)) {
    hooks.add(m[1]);
  }
  const classListRe = /classList\.(?:contains|add|remove|toggle)\s*\(\s*(?:"([^"]+)"|'([^']+)')/g;
  for (const m of src.matchAll(classListRe)) {
    const cls = m[1] ?? m[2] ?? "";
    if (cls) hooks.add(cls);
  }
  return hooks;
}

/** Extract `--kc-*` CSS custom properties assigned dynamically via `style.setProperty(...)`. */
function extractJsSetKcProperties(files: readonly string[]): Set<string> {
  const props = new Set<string>();
  for (const file of files) {
    const src = stripJsComments(fs.readFileSync(file, "utf8"));
    for (const m of src.matchAll(/setProperty\(\s*["'](--kc-[a-z0-9-]+)["']/g)) {
      props.add(m[1]);
    }
  }
  return props;
}

/** Find all card directories under `frontend/src/cards/` and their main element file. */
function discoverCardTargets(): CardTarget[] {
  const targets: CardTarget[] = [];
  for (const entry of fs.readdirSync(CARDS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(CARDS_DIR, entry.name);
    const files = listTsFiles(dir);
    const elementFile = files.find((f) => path.basename(f).endsWith("-card.ts"));
    if (!elementFile) continue;
    targets.push({ name: entry.name, dir, elementFile, sourceFiles: files });
  }
  return targets.sort((a, b) => a.name.localeCompare(b.name));
}

describe("Static CSS-class parity across cards and components", () => {
  const cardTargets = discoverCardTargets();

  it("discovers all 14 KrautControl card directories", () => {
    expect(cardTargets.map((t) => t.name)).toEqual([
      "actuators",
      "camera",
      "climate_chart",
      "curing",
      "field_guide",
      "irrigation",
      "journal",
      "light_cycle",
      "nav",
      "overview",
      "phase_tip",
      "run",
      "settings",
      "status",
    ]);
  });

  for (const target of cardTargets) {
    it(`card "${target.name}" defines CSS (or JS hooks) for every prefixed template class`, async () => {
      const loaded = await resolveElementLoadedCss(target.elementFile);
      expect(loaded.baseClasses.size).toBeGreaterThan(0);

      const scopeByFile = resolveCardFileCssScope(target, loaded);
      const jsHooks = new Set<string>();
      const templateRefs: ParsedClassRef[] = [];

      for (const file of target.sourceFiles) {
        for (const h of extractJsClassHooks(file)) jsHooks.add(h);
        templateRefs.push(...extractTemplateClassRefs(file));
      }

      const missing: string[] = [];
      const seen = new Set<string>();
      for (const ref of templateRefs) {
        if (!CHECKED_CLASS_PREFIX_RE.test(ref.className)) continue;
        const availableCss = scopeByFile.get(ref.file) ?? loaded.baseClasses;
        if (
          availableCss.has(ref.className) ||
          jsHooks.has(ref.className) ||
          DOM_TEST_HOOK_ALLOWLIST.has(ref.className)
        ) {
          continue;
        }
        const rel = path.relative(REPO_ROOT, ref.file);
        const key = `${rel}:.${ref.className}`;
        if (!seen.has(key)) {
          seen.add(key);
          missing.push(key);
        }
      }

      expect(missing, `Undefined or cross-tab-leaked CSS classes in card "${target.name}"`).toEqual(
        [],
      );
    });
  }

  it("every card styles*.ts module is wired into its card's runtime styles", async () => {
    const styleFileRe = /^styles(?:_[a-z0-9_]+)?\.ts$/;
    const violations: string[] = [];
    let styleModuleCount = 0;

    for (const target of cardTargets) {
      const loaded = await resolveElementLoadedCss(target.elementFile);
      const styleFiles = target.sourceFiles.filter((f) => styleFileRe.test(path.basename(f)));
      for (const styleFile of styleFiles) {
        styleModuleCount++;
        const rel = path.relative(REPO_ROOT, styleFile);
        const mod = (await import(pathToFileURL(styleFile).href)) as Record<string, unknown>;
        const rawCss = Object.values(mod)
          .map((v) => flattenCssText(v))
          .join("\n");
        const exportedClasses = extractCssClasses(rawCss);
        if (exportedClasses.size === 0) {
          violations.push(`${rel}: exports no CSS classes`);
          continue;
        }
        const missingFromRuntime = [...exportedClasses].filter((c) => !loaded.allClasses.has(c));
        if (missingFromRuntime.length > 0) {
          violations.push(
            `${rel}: ${missingFromRuntime.length} selector(s) not loaded by "${target.name}" (e.g. .${missingFromRuntime[0]})`,
          );
        }
      }
    }

    expect(styleModuleCount).toBeGreaterThanOrEqual(20);
    expect(violations, "Orphaned or unloaded card style modules detected").toEqual([]);
  });

  it("every fallback-free var(--kc-*) design token referenced in card and component CSS is defined", async () => {
    const violations: string[] = [];
    let checkedTokenCount = 0;

    for (const target of cardTargets) {
      const loaded = await resolveElementLoadedCss(target.elementFile);
      const jsProps = extractJsSetKcProperties(target.sourceFiles);
      const baseProps = extractKcCustomProperties(loaded.baseCssText);

      for (const tok of baseProps.requiredReferenced) {
        checkedTokenCount++;
        if (!baseProps.defined.has(tok) && !jsProps.has(tok)) {
          violations.push(`card "${target.name}" (base styles): undefined ${tok}`);
        }
      }
      for (const [tabFile, tabCss] of loaded.lazyTabCssByFile) {
        const tabProps = extractKcCustomProperties(tabCss.cssText);
        for (const tok of tabProps.requiredReferenced) {
          checkedTokenCount++;
          if (!baseProps.defined.has(tok) && !tabProps.defined.has(tok) && !jsProps.has(tok)) {
            violations.push(`${path.relative(REPO_ROOT, tabFile)}: undefined ${tok}`);
          }
        }
      }
    }

    for (const compFile of listTsFiles(COMPONENTS_DIR)) {
      const loaded = await resolveElementLoadedCss(compFile);
      if (!loaded.baseCssText) continue;
      const jsProps = extractJsSetKcProperties([compFile]);
      const compProps = extractKcCustomProperties(loaded.baseCssText);
      for (const tok of compProps.requiredReferenced) {
        checkedTokenCount++;
        if (!compProps.defined.has(tok) && !jsProps.has(tok)) {
          violations.push(`${path.relative(REPO_ROOT, compFile)}: undefined ${tok}`);
        }
      }
    }

    expect(checkedTokenCount).toBeGreaterThan(100);
    expect(violations, "Undefined --kc-* custom properties in runtime CSS").toEqual([]);
  });

  it("shared Lit components and template helpers define CSS for all prefixed classes", async () => {
    const componentFiles = [
      ...listTsFiles(COMPONENTS_DIR),
      path.join(CARDS_DIR, "shared.ts"),
      path.join(CARDS_DIR, "chrome.ts"),
      path.join(SRC_ROOT, "shared/fire_shutdown_banner.ts"),
      path.join(SRC_ROOT, "shared/trichome.ts"),
    ];
    const allTokenCss = extractCssClasses(
      Object.values(tokenStyles)
        .map((v) => flattenCssText(v))
        .join("\n"),
    );

    const cardImportedFiles = new Map<string, Set<string>>();
    for (const target of cardTargets) {
      const imports = new Set<string>();
      for (const f of target.sourceFiles) {
        for (const dep of extractRelativeStaticImports(f)) imports.add(dep);
      }
      cardImportedFiles.set(target.name, imports);
    }

    const missing: string[] = [];
    const seen = new Set<string>();
    for (const file of componentFiles) {
      const loaded = await resolveElementLoadedCss(file);
      const availableCss = new Set<string>(loaded.allClasses);

      if (loaded.baseClasses.size === 0) {
        // Template helper module (e.g. `status_chips.ts`, `media_lightbox.ts`) rendered inside host
        // cards that layer shared `tokens.ts` primitives and host-card styles alongside the helper's CSS.
        for (const c of allTokenCss) availableCss.add(c);
        const helperMod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
        for (const c of extractCssClasses(
          Object.values(helperMod)
            .map((v) => flattenCssText(v))
            .join("\n"),
        )) {
          availableCss.add(c);
        }
        for (const target of cardTargets) {
          if (cardImportedFiles.get(target.name)?.has(file)) {
            const hostLoaded = await resolveElementLoadedCss(target.elementFile);
            for (const c of hostLoaded.allClasses) availableCss.add(c);
          }
        }
      }

      const jsHooks = extractJsClassHooks(file);
      const refs = extractTemplateClassRefs(file);
      for (const ref of refs) {
        if (!CHECKED_CLASS_PREFIX_RE.test(ref.className)) continue;
        if (
          availableCss.has(ref.className) ||
          jsHooks.has(ref.className) ||
          DOM_TEST_HOOK_ALLOWLIST.has(ref.className)
        ) {
          continue;
        }
        const key = `${path.relative(REPO_ROOT, ref.file)}:.${ref.className}`;
        if (!seen.has(key)) {
          seen.add(key);
          missing.push(key);
        }
      }
    }

    expect(missing, "Undefined CSS classes in shared components or template helpers").toEqual([]);
  });

  it("extracts class tokens from unquoted bindings, template literals, _joinClasses, array joins, pushes, and local bindings", () => {
    const sample = `
      // Comment mentioning class="kc-fake-comment" and const fakeCls = "kc-fake-const";
      const onClick: () => void = () => {};
      const toneCls = isWarn ? " is-warn" : "";
      const chipCls = \`kc-chip st-status-pill\${toneCls} tone-\${kind}\`;
      const inputCls = ["kc-input", "fg-search-input", hasValue ? "has-clear" : ""]
        .filter(Boolean)
        .join(" ");
      const rowClasses = ["ac-row"];
      if (isFault) rowClasses.push("ac-row-fault");
      const joinedCls = _joinClasses("kc-icon-btn", active && "jr-toggle-icon", extra);
      const tpl = html\`
        <button class=\${cond ? "kc-btn-secondary" : "kc-btn-tonal"}></button>
        <span class=\${chipCls}></span>
        <input class=\${inputCls} />
        <div class="\${rowClasses.join(" ")}"></div>
        <button class=\${joinedCls}></button>
        <span class=\${_joinClass("kc-gauge-track", extra)}></span>
        <span class="ov-kpi-main\${toneCls} kind-\${kind}"></span>
      \`;
    `;
    const classes = extractTemplateClassRefsFromSource(sample, "virtual.ts").map(
      (r) => r.className,
    );
    expect(classes).toContain("kc-btn-secondary");
    expect(classes).toContain("kc-btn-tonal");
    expect(classes).toContain("kc-chip");
    expect(classes).toContain("st-status-pill");
    expect(classes).toContain("is-warn");
    expect(classes).toContain("kc-input");
    expect(classes).toContain("fg-search-input");
    expect(classes).toContain("has-clear");
    expect(classes).toContain("ac-row");
    expect(classes).toContain("ac-row-fault");
    expect(classes).toContain("kc-icon-btn");
    expect(classes).toContain("jr-toggle-icon");
    expect(classes).toContain("kc-gauge-track");
    expect(classes).toContain("ov-kpi-main");
    expect(classes).not.toContain("tone-");
    expect(classes).not.toContain("kind-");
    expect(classes).not.toContain("kc-fake-comment");
    expect(classes).not.toContain("kc-fake-const");

    const cssClasses = extractCssClasses(`
      /* .kc-commented-out { color: red; } */
      .kc-real:hover { opacity: 0.5; margin: .5em; background: url("img/foo.bar.png"); content: ".kc-quoted"; }
    `);
    expect(cssClasses.has("kc-real")).toBe(true);
    expect(cssClasses.has("kc-commented-out")).toBe(false);
    expect(cssClasses.has("kc-quoted")).toBe(false);
    expect(cssClasses.has("bar")).toBe(false);

    const tokenProps = extractKcCustomProperties(`
      /* var(--kc-commented) */
      :host { --kc-radius-m: 8px; --kc-font-s: 13px; }
      .a {
        border-radius: var(--kc-radius-m);
        gap: var(--kc-stack-gap, 10px);
        font-size: var(--kc-md-font-size, var(--kc-font-s));
      }
    `);
    expect(tokenProps.defined.has("--kc-radius-m")).toBe(true);
    expect(tokenProps.defined.has("--kc-font-s")).toBe(true);
    expect(tokenProps.requiredReferenced.has("--kc-radius-m")).toBe(true);
    expect(tokenProps.requiredReferenced.has("--kc-font-s")).toBe(true);
    expect(tokenProps.requiredReferenced.has("--kc-stack-gap")).toBe(false);
    expect(tokenProps.requiredReferenced.has("--kc-md-font-size")).toBe(false);
    expect(tokenProps.requiredReferenced.has("--kc-commented")).toBe(false);
  });

  it("keeps DOM_TEST_HOOK_ALLOWLIST minimal, non-redundant, and referenced in tests", async () => {
    const testsDir = path.join(REPO_ROOT, "frontend/tests");
    const testFiles = listTsFiles(testsDir).filter(
      (f) => path.basename(f) !== "css_parity.test.ts",
    );
    const allTestsText = testFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");

    // Collect only classes genuinely needed from the allowlist (present in a template with a
    // checked prefix, yet absent from that card/component's loaded CSS and JS hooks).
    const neededFromAllowlist = new Set<string>();
    for (const target of cardTargets) {
      const loaded = await resolveElementLoadedCss(target.elementFile);
      const scopeByFile = resolveCardFileCssScope(target, loaded);
      const jsHooks = new Set<string>();
      for (const f of target.sourceFiles) {
        for (const h of extractJsClassHooks(f)) jsHooks.add(h);
      }
      for (const f of target.sourceFiles) {
        const availableCss = scopeByFile.get(f) ?? loaded.baseClasses;
        for (const ref of extractTemplateClassRefs(f)) {
          if (!CHECKED_CLASS_PREFIX_RE.test(ref.className)) continue;
          if (!availableCss.has(ref.className) && !jsHooks.has(ref.className)) {
            neededFromAllowlist.add(ref.className);
          }
        }
      }
    }
    for (const compFile of [
      ...listTsFiles(COMPONENTS_DIR),
      path.join(CARDS_DIR, "shared.ts"),
      path.join(CARDS_DIR, "chrome.ts"),
      path.join(SRC_ROOT, "shared/fire_shutdown_banner.ts"),
      path.join(SRC_ROOT, "shared/trichome.ts"),
    ]) {
      const loaded = await resolveElementLoadedCss(compFile);
      if (loaded.baseClasses.size === 0) continue;
      const jsHooks = extractJsClassHooks(compFile);
      for (const ref of extractTemplateClassRefs(compFile)) {
        if (!CHECKED_CLASS_PREFIX_RE.test(ref.className)) continue;
        if (!loaded.allClasses.has(ref.className) && !jsHooks.has(ref.className)) {
          neededFromAllowlist.add(ref.className);
        }
      }
    }

    const issues: string[] = [];
    for (const cls of DOM_TEST_HOOK_ALLOWLIST) {
      if (!neededFromAllowlist.has(cls)) {
        issues.push(`${cls}: redundant (either unused in templates or already styled/JS-hooked)`);
      }
      if (!allTestsText.includes(cls)) {
        issues.push(`${cls}: not referenced in frontend/tests/`);
      }
    }
    expect(issues, "Clean up stale or redundant entries in DOM_TEST_HOOK_ALLOWLIST").toEqual([]);
  });

  it("every card rendering shared template helpers loads their required stylesheets at runtime", async () => {
    const pairs: {
      helper: string;
      requiredStyles: readonly { name: string; styles: CSSResultGroup }[];
    }[] = [
      {
        helper: "renderStatusContextChips",
        requiredStyles: [
          { name: "KC_STATUS_CHIPS_STYLES", styles: KC_STATUS_CHIPS_STYLES },
          { name: "KC_CHIP_STYLES", styles: tokenStyles.KC_CHIP_STYLES },
        ],
      },
      {
        helper: "renderMediaLightbox",
        requiredStyles: [
          { name: "KC_MEDIA_LIGHTBOX_STYLES", styles: KC_MEDIA_LIGHTBOX_STYLES },
          { name: "KC_BUTTON_STYLES", styles: tokenStyles.KC_BUTTON_STYLES },
        ],
      },
      {
        helper: "renderHorizontalAxis",
        requiredStyles: [{ name: "KC_X_AXIS_STYLES", styles: tokenStyles.KC_X_AXIS_STYLES }],
      },
      {
        helper: "renderBulletGauge",
        requiredStyles: [
          { name: "KC_BULLET_GAUGE_STYLES", styles: tokenStyles.KC_BULLET_GAUGE_STYLES },
        ],
      },
      {
        helper: "renderFireShutdownBanner",
        requiredStyles: [
          { name: "KC_FIRE_BANNER_STYLES", styles: KC_FIRE_BANNER_STYLES },
          { name: "KC_CONFIRM_BAR_STYLES", styles: tokenStyles.KC_CONFIRM_BAR_STYLES },
          { name: "KC_BUTTON_STYLES", styles: tokenStyles.KC_BUTTON_STYLES },
          { name: "KC_CHIP_STYLES", styles: tokenStyles.KC_CHIP_STYLES },
        ],
      },
      {
        helper: "renderTrichomeBar",
        requiredStyles: [{ name: "KC_TRICHOME_STYLES", styles: KC_TRICHOME_STYLES }],
      },
      {
        helper: "renderCardHeader",
        requiredStyles: [
          { name: "KC_CARD_CHROME_STYLES", styles: tokenStyles.KC_CARD_CHROME_STYLES },
        ],
      },
      {
        helper: "renderDismissibleAlert",
        requiredStyles: [{ name: "KC_ALERT_STYLES", styles: tokenStyles.KC_ALERT_STYLES }],
      },
      {
        helper: "renderCardErrorBox",
        requiredStyles: [
          { name: "KC_CARD_CHROME_STYLES", styles: tokenStyles.KC_CARD_CHROME_STYLES },
        ],
      },
      {
        helper: "renderCardEmptyState",
        requiredStyles: [
          { name: "KC_CARD_CHROME_STYLES", styles: tokenStyles.KC_CARD_CHROME_STYLES },
        ],
      },
      {
        helper: "renderSafeMarkdownHtml",
        requiredStyles: [{ name: "KC_MARKDOWN_STYLES", styles: tokenStyles.KC_MARKDOWN_STYLES }],
      },
      {
        helper: "renderSafeInlineMarkdownHtml",
        requiredStyles: [{ name: "KC_MARKDOWN_STYLES", styles: tokenStyles.KC_MARKDOWN_STYLES }],
      },
    ];

    const violations: string[] = [];
    for (const target of cardTargets) {
      const loaded = await resolveElementLoadedCss(target.elementFile);
      const allSrcNoComments = target.sourceFiles
        .map((f) => stripJsComments(fs.readFileSync(f, "utf8")))
        .join("\n");
      for (const { helper, requiredStyles } of pairs) {
        if (!new RegExp(`\\b${helper}\\b`).test(allSrcNoComments)) continue;
        for (const req of requiredStyles) {
          const reqClasses = extractCssClasses(flattenCssText(req.styles));
          expect(reqClasses.size, `${req.name} should define CSS classes`).toBeGreaterThan(0);
          const missing = [...reqClasses].filter((c) => !loaded.baseClasses.has(c));
          if (missing.length > 0) {
            violations.push(
              `${target.name}: uses ${helper} without loading ${req.name} (missing e.g. .${missing[0]})`,
            );
          }
        }
      }
    }
    expect(violations, "Cards missing required stylesheets for shared template helpers").toEqual(
      [],
    );
  });

  it("every Lit card and shared component loads KC_TOKENS first and matching chrome.ts KC_*_STYLES at runtime", async () => {
    const chromeHelperStyleMap: Readonly<Record<string, readonly [string, CSSResult]>> = {
      renderAlertRow: ["KC_ALERT_ROW_STYLES", tokenStyles.KC_ALERT_ROW_STYLES],
      renderCardChromeState: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderCardHeader: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderCardSkeleton: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderDismissibleErrorBox: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderEmptyState: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderEntityChip: ["KC_CHIP_STYLES", tokenStyles.KC_CHIP_STYLES],
      renderErrorBox: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderExternalLink: ["KC_EXTERNAL_LINK_STYLES", tokenStyles.KC_EXTERNAL_LINK_STYLES],
      renderLiveRegion: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderMenuPanel: ["KC_MENU_STYLES", tokenStyles.KC_MENU_STYLES],
      renderPostLoadErrorBanner: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
    };

    // Keep chromeHelperStyleMap in lockstep with every exported render* helper in chrome.ts.
    const exportedChromeRenderHelpers = Object.keys(chromeHelpers)
      .filter((k) => k.startsWith("render"))
      .sort();
    expect(Object.keys(chromeHelperStyleMap).sort()).toEqual(exportedChromeRenderHelpers);

    const cardHelperStyleMap: Readonly<Record<string, readonly [string, CSSResult]>> = {
      ...chromeHelperStyleMap,
      renderChromeCardHeader: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderDismissibleAlert: ["KC_ALERT_STYLES", tokenStyles.KC_ALERT_STYLES],
      renderCardErrorBox: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
      renderCardEmptyState: ["KC_CARD_CHROME_STYLES", tokenStyles.KC_CARD_CHROME_STYLES],
    };

    // Keep cardHelperStyleMap in lockstep with every exported render* helper in shared.ts too
    // (`shared.ts` re-exports `chrome.ts:renderCardHeader` as `renderChromeCardHeader`).
    const exportedSharedRenderHelpers = Object.keys(sharedCardHelpers)
      .filter((k) => k.startsWith("render"))
      .sort();
    expect(
      Object.keys(cardHelperStyleMap)
        .filter((k) => k !== "renderCardHeader")
        .sort(),
    ).toEqual(exportedSharedRenderHelpers);

    const violations: string[] = [];
    for (const target of cardTargets) {
      const loaded = await resolveElementLoadedCss(target.elementFile);
      if (loaded.baseSheets[0] !== tokenStyles.KC_TOKENS) {
        violations.push(`${target.name}: KC_TOKENS must be the first entry in static styles`);
      }
      const sheetSet = new Set(loaded.baseSheets);
      const allSrc = target.sourceFiles
        .map((f) => stripJsComments(fs.readFileSync(f, "utf8")))
        .join("\n");
      for (const [helper, [styleName, sheet]] of Object.entries(cardHelperStyleMap)) {
        if (!new RegExp(`\\b${helper}\\s*\\(`).test(allSrc)) continue;
        if (!sheetSet.has(sheet)) {
          violations.push(
            `${target.name}: calls ${helper}() without loading ${styleName} in runtime static styles`,
          );
        }
      }
    }

    let litComponentCount = 0;
    for (const compFile of listTsFiles(COMPONENTS_DIR)) {
      const loaded = await resolveElementLoadedCss(compFile);
      if (loaded.baseSheets.length === 0) continue;
      litComponentCount += 1;
      if (loaded.baseSheets[0] !== tokenStyles.KC_TOKENS) {
        violations.push(
          `${path.relative(REPO_ROOT, compFile)}: KC_TOKENS must be the first entry in static styles`,
        );
      }
    }
    expect(litComponentCount).toBeGreaterThanOrEqual(2);
    expect(violations).toEqual([]);
  });

  it("enforces color-mix(), --kc-focus-ring / :focus-visible, prefers-reduced-motion, and @keyframes parity across runtime stylesheets", async () => {
    const violations: string[] = [];
    const checkedSheets = new Map<CSSResult, string>();
    const tokenKeyframes = new Set<string>();
    const allReferencedKeyframes = new Set<string>();

    // Register every stylesheet exported from tokens.ts and shared helper modules.
    for (const [name, value] of Object.entries(tokenStyles)) {
      if (isCssResult(value)) {
        checkedSheets.set(value, `tokens.ts:${name}`);
        for (const kf of extractDefinedKeyframes(value.cssText)) {
          tokenKeyframes.add(kf);
        }
      }
    }
    for (const [label, sheet] of [
      ["bullet_gauge.ts:BULLET_GAUGE_STYLES", BULLET_GAUGE_STYLES],
      ["media_lightbox.ts:KC_MEDIA_LIGHTBOX_STYLES", KC_MEDIA_LIGHTBOX_STYLES],
      ["status_chips.ts:KC_STATUS_CHIPS_STYLES", KC_STATUS_CHIPS_STYLES],
      ["x_axis.ts:X_AXIS_STYLES", X_AXIS_STYLES],
      ["fire_shutdown_banner.ts:KC_FIRE_BANNER_STYLES", KC_FIRE_BANNER_STYLES],
      ["trichome.ts:KC_TRICHOME_STYLES", KC_TRICHOME_STYLES],
    ] as const) {
      checkedSheets.set(sheet, label);
    }

    // Verify KC_TOKENS itself defines --kc-focus-ring, :focus-visible, and its forced-colors fallback.
    expect(tokenStyles.KC_TOKENS.cssText).toMatch(/--kc-focus-ring\s*:/);
    expect(tokenStyles.KC_TOKENS.cssText).toMatch(/:focus-visible\s*\{[^}]*var\(--kc-focus-ring\)/);
    expect(tokenStyles.KC_TOKENS.cssText).toMatch(
      /@media\s*\(\s*forced-colors\s*:\s*active\s*\)[\s\S]*:focus-visible/,
    );

    // Check every card (base + lazy tabs) and Lit component as composed runtime stylesheets.
    for (const target of cardTargets) {
      const loaded = await resolveElementLoadedCss(target.elementFile);
      for (const sheet of loaded.baseSheets) {
        if (!checkedSheets.has(sheet)) checkedSheets.set(sheet, `card:${target.name}`);
      }
      for (const issue of findUnresolvedKeyframes(loaded.baseCssText)) {
        violations.push(`card:${target.name}: ${issue}`);
      }
      for (const issue of findFocusRingViolations(loaded.baseCssText)) {
        violations.push(`card:${target.name}: ${issue}`);
      }
      for (const issue of findUncoveredMotionRules(loaded.baseCssText)) {
        violations.push(
          `card:${target.name}: missing prefers-reduced-motion override for ${issue}`,
        );
      }
      for (const ref of extractReferencedKeyframes(loaded.baseCssText)) {
        allReferencedKeyframes.add(ref.name);
      }

      const cardCombinedCssParts = [loaded.baseCssText];
      for (const [tabFile, tabCss] of loaded.lazyTabCssByFile) {
        const relTab = path.relative(REPO_ROOT, tabFile);
        for (const sheet of tabCss.sheets) {
          if (!checkedSheets.has(sheet)) checkedSheets.set(sheet, relTab);
        }
        const combinedTabCss = `${loaded.baseCssText}\n${tabCss.cssText}`;
        cardCombinedCssParts.push(tabCss.cssText);
        for (const issue of findUnresolvedKeyframes(combinedTabCss)) {
          violations.push(`${relTab}: ${issue}`);
        }
        for (const issue of findFocusRingViolations(combinedTabCss)) {
          violations.push(`${relTab}: ${issue}`);
        }
        for (const issue of findUncoveredMotionRules(combinedTabCss)) {
          violations.push(`${relTab}: missing prefers-reduced-motion override for ${issue}`);
        }
        for (const ref of extractReferencedKeyframes(tabCss.cssText)) {
          allReferencedKeyframes.add(ref.name);
        }
      }

      for (const deadKf of findDeadKeyframes(cardCombinedCssParts.join("\n"), tokenKeyframes)) {
        violations.push(`card:${target.name}: dead @keyframes "${deadKf}" is never referenced`);
      }
    }

    for (const compFile of listTsFiles(COMPONENTS_DIR)) {
      const loaded = await resolveElementLoadedCss(compFile);
      if (loaded.baseSheets.length === 0) continue;
      const label = `component:${path.basename(compFile)}`;
      for (const sheet of loaded.baseSheets) {
        if (!checkedSheets.has(sheet)) checkedSheets.set(sheet, label);
      }
      for (const issue of findUnresolvedKeyframes(loaded.baseCssText)) {
        violations.push(`${label}: ${issue}`);
      }
      for (const issue of findFocusRingViolations(loaded.baseCssText)) {
        violations.push(`${label}: ${issue}`);
      }
      for (const issue of findUncoveredMotionRules(loaded.baseCssText)) {
        violations.push(`${label}: missing prefers-reduced-motion override for ${issue}`);
      }
      for (const ref of extractReferencedKeyframes(loaded.baseCssText)) {
        allReferencedKeyframes.add(ref.name);
      }
      for (const deadKf of findDeadKeyframes(loaded.baseCssText, tokenKeyframes)) {
        violations.push(`${label}: dead @keyframes "${deadKf}" is never referenced`);
      }
    }

    // Validate color-mix(), focus-ring, and self-contained reduced-motion on every collected sheet.
    // Cards (including split base+responsive sheets like journal and lazy tabs) and Lit components
    // are validated above on their composed runtime stylesheets; standalone shared sheets must also
    // be self-contained because cards cherry-pick individual sheets from tokens.ts and helpers.
    const standaloneSheetOwners = new Set<string>([
      "bullet_gauge.ts:BULLET_GAUGE_STYLES",
      "media_lightbox.ts:KC_MEDIA_LIGHTBOX_STYLES",
      "status_chips.ts:KC_STATUS_CHIPS_STYLES",
      "x_axis.ts:X_AXIS_STYLES",
      "fire_shutdown_banner.ts:KC_FIRE_BANNER_STYLES",
      "trichome.ts:KC_TRICHOME_STYLES",
    ]);
    for (const [sheet, owner] of checkedSheets) {
      for (const issue of findColorMixViolations(sheet.cssText)) {
        violations.push(`${owner}: ${issue}`);
      }
      for (const issue of findFocusRingViolations(sheet.cssText)) {
        violations.push(`${owner}: ${issue}`);
      }
      for (const ref of extractReferencedKeyframes(sheet.cssText)) {
        allReferencedKeyframes.add(ref.name);
      }
      if (owner.startsWith("tokens.ts:") || standaloneSheetOwners.has(owner)) {
        for (const issue of findUncoveredMotionRules(sheet.cssText)) {
          violations.push(`${owner}: missing prefers-reduced-motion override for ${issue}`);
        }
      }
    }

    // Every shared @keyframes declared in tokens.ts must be referenced somewhere in runtime CSS.
    for (const kf of [...tokenKeyframes].sort()) {
      if (!allReferencedKeyframes.has(kf)) {
        violations.push(`tokens.ts: dead @keyframes "${kf}" is never referenced`);
      }
    }
    expect(tokenKeyframes.size).toBeGreaterThanOrEqual(2);
    expect(allReferencedKeyframes.size).toBeGreaterThanOrEqual(tokenKeyframes.size);

    // Verify helper guards catch synthetic violations rather than passing vacuously.
    expect(
      findColorMixViolations(
        ".a { color: color-mix(var(--primary-color) 10%, transparent); } .b { color: color-mix(in srgb, red 150%, blue); } .c { color: color-mix(in srgb, red); } .d { color: color-mix(in srgb, red 0%, blue 0%); } .ok { color: color-mix(in oklch longer hue, var(--primary-color) 20%, transparent); }",
      ),
    ).toHaveLength(4);
    expect(
      findFocusRingViolations(
        ".a { outline: 2px solid var(--kc-focus-ring); } .b { box-shadow: 0 0 0 2px var(--kc-focus-ring); } .c:focus-visible { outline: none; } .d:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--kc-primary-accent); } .e:focus-visible { outline-color: transparent; } .ok:focus:not(:focus-visible) { outline: none; }",
      ),
    ).toHaveLength(5);
    expect(
      findFocusRingViolations(
        ".ok:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--kc-primary-accent); } @media (forced-colors: active) { .ok:focus-visible { outline: 2px solid Highlight; } }",
      ),
    ).toEqual([]);
    expect(
      findUncoveredMotionRules(
        `@media (prefers-reduced-motion: reduce) { .kc-z { transition: none; } }
.kc-z { transition: opacity 120ms ease; }
.kc-x {\n  transition:\n    opacity 120ms ease,\n    color 120ms ease;\n}\nbutton.kc-y { transition: opacity 120ms ease; }\n@media (prefers-reduced-motion: reduce) { .kc-y { transition: none; } }`,
      ),
    ).toEqual(['transition on ".kc-z"', 'transition on ".kc-x"', 'transition on "button.kc-y"']);
    expect(
      findUnresolvedKeyframes(`.kc-x {\n  animation:\n    missing-spin 1s linear infinite;\n}`),
    ).toHaveLength(1);
    expect(findDeadKeyframes(`@keyframes unused-pulse { to { opacity: 1; } }`)).toEqual([
      "unused-pulse",
    ]);

    expect(violations).toEqual([]);
  });

  it("maintains the delimited ADR-19 Material 3 core token block in frontend/src/styles/tokens_core.ts", () => {
    const tokensFile = path.join(SRC_ROOT, "styles/tokens_core.ts");
    const tokensSrc = fs.readFileSync(tokensFile, "utf8");
    const coreStartMarker =
      "/* === Shared Core Material 3 Design Tokens (ADR-19 prefix-normalized parity) === */";
    const domainStartMarker = "/* === KrautControl Domain-Specific Palettes === */";

    const coreStartIdx = tokensSrc.indexOf(coreStartMarker);
    const domainStartIdx = tokensSrc.indexOf(domainStartMarker);
    expect(coreStartIdx, "Missing ADR-19 core token block start marker").toBeGreaterThan(-1);
    expect(domainStartIdx, "Missing ADR-19 domain palette boundary marker").toBeGreaterThan(
      coreStartIdx,
    );

    const coreBlock = tokensSrc.slice(coreStartIdx + coreStartMarker.length, domainStartIdx);
    const domainBlock = tokensSrc.slice(domainStartIdx + domainStartMarker.length);
    const coreDefined = extractKcCustomProperties(coreBlock).defined;

    const requiredCoreTokens = [
      "--kc-font-xs",
      "--kc-font-s",
      "--kc-font-m",
      "--kc-font-subhead",
      "--kc-font-l",
      "--kc-font-kpi",
      "--kc-font-hero",
      "--kc-card-title-size",
      "--kc-lh-tight",
      "--kc-lh-normal",
      "--kc-space-1",
      "--kc-space-2",
      "--kc-space-3",
      "--kc-space-4",
      "--kc-space-5",
      "--kc-card-pad",
      "--kc-badge-size",
      "--kc-shadow-popover",
      "--kc-radius-s",
      "--kc-radius-m",
      "--kc-radius-l",
      "--kc-radius-card",
      "--kc-radius-pill",
      "--kc-divider",
      "--kc-border-strong",
      "--kc-control-border",
      "--kc-surface-card",
      "--kc-surface-tonal",
      "--kc-surface-tonal-hover",
      "--kc-surface-recessed",
      "--kc-state-hover",
      "--kc-state-pressed",
      "--kc-active-fill",
      "--kc-active-fill-hover",
      "--kc-warn-accent",
      "--kc-error-accent",
      "--kc-info-accent",
      "--kc-ok-accent",
      "--kc-primary-accent",
      "--kc-primary-ink",
      "--kc-focus-ring",
      "--kc-primary-fill",
      "--kc-subtle-muted",
      "--kc-tint-ok",
      "--kc-tint-info",
      "--kc-tint-warn",
      "--kc-tint-error",
      "--kc-dur-fast",
      "--kc-dur-normal",
      "--kc-dur-slow",
      "--kc-dur-enter",
      "--kc-ease-standard",
      "--kc-ease-out",
    ] as const;

    const missingCoreTokens = requiredCoreTokens.filter((tok) => !coreDefined.has(tok));
    expect(missingCoreTokens, "Missing required ADR-19 core M3 tokens in tokens.ts").toEqual([]);

    // Domain-specific placement palette tokens must remain strictly outside the shared core block.
    expect(coreDefined.has("--kc-placement-canopy")).toBe(false);
    expect(extractKcCustomProperties(domainBlock).defined.has("--kc-placement-canopy")).toBe(true);
  });
});
