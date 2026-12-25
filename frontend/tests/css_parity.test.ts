/**
 * Static CSS-class parity guard across all Lit cards and shared components.
 *
 * Verifies that every `kc-*` design-system class and every card/component-prefixed
 * class referenced in `html` / `svg` templates is either defined in the component's
 * runtime Lit `static styles` (including lazy tab `TAB_STYLES`) or used strictly
 * as a DOM selector hook in that component's TypeScript code.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { CSSResultGroup } from "lit";
import { describe, expect, it } from "vitest";

import * as tokenStyles from "../src/styles/tokens.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_ROOT = path.join(REPO_ROOT, "frontend/src");
const CARDS_DIR = path.join(SRC_ROOT, "cards");
const COMPONENTS_DIR = path.join(SRC_ROOT, "components");

/** Prefixes that must always map to a loaded CSS selector (or explicit JS hook). */
const CHECKED_CLASS_PREFIX_RE =
  /^(?:kc|st|ac|cc|lc|pt|ir|cur|run|ov|cam|jr|fg|set|sh|nav|nv|ml|ai|calc|diag|pb|tt|tp|su|ch|tg)-/;

/**
 * Minimal allowlist of semantic SVG / DOM classes intentionally attached purely as
 * stable selector hooks for unit/browser tests (styling comes from sibling `kc-*`
 * classes or SVG attributes). Every entry is verified below to remain referenced
 * in both `frontend/src/` and `frontend/tests/`.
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
  "fg-tab-error",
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

/** Extract all CSS class selectors (`.foo-bar`) from raw CSS text. */
function extractCssClasses(cssText: string): Set<string> {
  const cleaned = cssText
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/url\((?:[^()]*|\([^()]*\))*\)/gi, " ")
    .replace(/"(?:\\.|[^"\\])*"/g, " ")
    .replace(/'(?:\\.|[^'\\])*'/g, " ");
  const out = new Set<string>();
  for (const m of cleaned.matchAll(/\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g)) {
    out.add(m[1]);
  }
  return out;
}

/** Recursively flatten Lit `CSSResultGroup` values (nested arrays / `CSSResult`) into raw CSS text. */
function flattenCssText(styles: CSSResultGroup | unknown): string {
  if (!styles) return "";
  if (Array.isArray(styles)) {
    return styles.map((s) => flattenCssText(s)).join("\n");
  }
  if (typeof styles === "object" && "cssText" in styles && typeof styles.cssText === "string") {
    return styles.cssText;
  }
  return "";
}

const loadedCssCache = new Map<string, Set<string>>();

/**
 * Evaluate a LitElement module at runtime to collect all CSS classes defined in its
 * `static styles` as well as any dynamically loaded `TAB_STYLES` from lazy tab imports.
 */
async function resolveElementLoadedCssClasses(elementFile: string): Promise<Set<string>> {
  const cached = loadedCssCache.get(elementFile);
  if (cached) return cached;

  const mod = (await import(pathToFileURL(elementFile).href)) as Record<string, unknown>;
  const cssParts: string[] = [];
  for (const exported of Object.values(mod)) {
    if (typeof exported === "function" && "styles" in exported) {
      cssParts.push(flattenCssText((exported as { styles?: CSSResultGroup }).styles));
    }
  }

  // Also inspect custom elements registered via `defineElementOnce(...)` (e.g. non-exported components)
  // and dynamic lazy tab loaders (`() => import("./tabs/foo.ts")`) exporting `TAB_STYLES`.
  const src = fs.readFileSync(elementFile, "utf8");
  for (const m of src.matchAll(
    /(?:defineElementOnce|customElements\.define)\(\s*["']([^"']+)["']/g,
  )) {
    const ctor = customElements.get(m[1]) as { styles?: CSSResultGroup } | undefined;
    if (ctor && "styles" in ctor) {
      cssParts.push(flattenCssText(ctor.styles));
    }
  }
  for (const m of src.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = m[1];
    if (!spec.startsWith(".")) continue;
    let resolved = path.resolve(path.dirname(elementFile), spec);
    if (!resolved.endsWith(".ts") && fs.existsSync(`${resolved}.ts`)) {
      resolved = `${resolved}.ts`;
    }
    if (!fs.existsSync(resolved)) continue;
    const tabMod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
    if ("TAB_STYLES" in tabMod) {
      cssParts.push(flattenCssText(tabMod.TAB_STYLES));
    }
  }

  const classes = extractCssClasses(cssParts.join("\n"));
  loadedCssCache.set(elementFile, classes);
  return classes;
}

/** Extract local `const foo = <rhs>;` declarations so `class=${foo}` bindings can be resolved. */
function extractLocalBindings(src: string): Map<string, string[]> {
  const bindings = new Map<string, string[]>();
  const declRe = /\bconst\s+([a-zA-Z_$][a-zA-Z0-9_$]*)(?:\s*:[^=]+)?\s*=\s*/g;
  for (const m of src.matchAll(declRe)) {
    const name = m[1];
    const start = (m.index ?? 0) + m[0].length;
    const end = walkCode(src, start, (_i, ch, d) => ch === ";" && isTopLevel(d));
    const rhs = src.slice(start, end).trim();
    if (!rhs) continue;
    const list = bindings.get(name) ?? [];
    list.push(rhs);
    bindings.set(name, list);
  }
  return bindings;
}

/**
 * Extract static string-literal class names from a single `${...}` expression
 * embedded inside a `class="..."` or unquoted `class=${...}` attribute (handling
 * ternaries, logical `&&`/`||`/`??`, template literals, local `const` bindings,
 * and parenthesized groups without pulling string literals from comparison conditions).
 */
function extractClassTokensFromExpr(
  rawExpr: string,
  localBindings?: ReadonlyMap<string, readonly string[]>,
  visitedBindings = new Set<string>(),
): string[] {
  const expr = rawExpr.trim();
  if (!expr) return [];

  // Strip balanced outer parentheses.
  if (expr.startsWith("(") && expr.endsWith(")")) {
    let wrapsAll = true;
    walkCode(expr, 0, (idx, ch, d) => {
      if (ch === ")" && d.paren === 1 && idx < expr.length - 1) {
        wrapsAll = false;
        return true;
      }
      return false;
    });
    if (wrapsAll) {
      return extractClassTokensFromExpr(expr.slice(1, -1), localBindings, visitedBindings);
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

  // Array literal joined into a class list: `["kc-input", cond ? "is-a" : ""].filter(Boolean).join(" ")`.
  if (expr.startsWith("[")) {
    let closeBracket = -1;
    walkCode(expr, 1, (idx, ch, d) => {
      if (ch === "]" && isTopLevel(d)) {
        closeBracket = idx;
        return true;
      }
      return false;
    });
    if (closeBracket !== -1) {
      const tail = expr.slice(closeBracket + 1).trim();
      if (/^(?:\s*\.filter\([^)]*\))?\s*\.join\(\s*["']\s+["']\s*\)$/.test(tail)) {
        const inner = expr.slice(1, closeBracket);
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
        return items.flatMap((item) =>
          extractClassTokensFromExpr(item, localBindings, visitedBindings),
        );
      }
    }
  }

  // Top-level ternary `cond ? a : b` — ignore `cond`, inspect `a` and `b`.
  let questionIdx = -1;
  let ternaryDepth = 0;
  let colonIdx = -1;
  walkCode(expr, 0, (idx, ch, d) => {
    if (!isTopLevel(d)) return;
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
    if (!isTopLevel(d) || idx >= expr.length - 1) return;
    const two = expr.slice(idx, idx + 2);
    if (two === "&&" || two === "||" || two === "??") {
      logicalOp = { op: two, idx };
      return true;
    }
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

  // Resolve local `const` bindings (e.g. `const cls = ...; html`<div class=${cls}>``).
  if (localBindings && /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(expr) && !visitedBindings.has(expr)) {
    const rhsList = localBindings.get(expr);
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
  const src = fs.readFileSync(filePath, "utf8");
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

/** Find all card directories under `frontend/src/cards/` and their main element file. */
function discoverCardTargets(): {
  name: string;
  elementFile: string;
  sourceFiles: string[];
}[] {
  const targets: { name: string; elementFile: string; sourceFiles: string[] }[] = [];
  for (const entry of fs.readdirSync(CARDS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(CARDS_DIR, entry.name);
    const files = listTsFiles(dir);
    const elementFile = files.find((f) => path.basename(f).endsWith("-card.ts"));
    if (!elementFile) continue;
    targets.push({ name: entry.name, elementFile, sourceFiles: files });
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
      const loadedCss = await resolveElementLoadedCssClasses(target.elementFile);
      expect(loadedCss.size).toBeGreaterThan(0);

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
        if (
          loadedCss.has(ref.className) ||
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

      expect(missing, `Undefined CSS classes in card "${target.name}"`).toEqual([]);
    });
  }

  it("shared Lit components and template helpers define CSS for all prefixed classes", async () => {
    const componentFiles = [
      ...listTsFiles(COMPONENTS_DIR),
      path.join(CARDS_DIR, "shared.ts"),
      path.join(SRC_ROOT, "shared/trichome.ts"),
    ];
    const allTokenCss = extractCssClasses(
      Object.values(tokenStyles)
        .map((v) => flattenCssText(v))
        .join("\n"),
    );

    const missing: string[] = [];
    for (const file of componentFiles) {
      const loaded = await resolveElementLoadedCssClasses(file);
      const availableCss = new Set<string>(loaded);

      if (loaded.size === 0) {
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
        const helperBase = path.basename(file, ".ts");
        for (const target of cardTargets) {
          const allCardSrc = target.sourceFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
          if (allCardSrc.includes(`components/${helperBase}`)) {
            for (const c of await resolveElementLoadedCssClasses(target.elementFile)) {
              availableCss.add(c);
            }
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
        missing.push(`${path.relative(REPO_ROOT, ref.file)}:.${ref.className}`);
      }
    }

    expect(missing).toEqual([]);
  });

  it("extracts class tokens from unquoted Lit bindings, template literals, glued prefixes, array joins, and local const bindings", () => {
    const sample = `
      const toneCls = isWarn ? " is-warn" : "";
      const chipCls = \`kc-chip st-status-pill\${toneCls} tone-\${kind}\`;
      const inputCls = ["kc-input", "fg-search-input", hasValue ? "has-clear" : ""]
        .filter(Boolean)
        .join(" ");
      const tpl = html\`
        <button class=\${cond ? "kc-btn-secondary" : "kc-btn-tonal"}></button>
        <span class=\${chipCls}></span>
        <input class=\${inputCls} />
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
    expect(classes).toContain("ov-kpi-main");
    expect(classes).not.toContain("tone-");
    expect(classes).not.toContain("kind-");
  });

  it("keeps DOM_TEST_HOOK_ALLOWLIST minimal and free of stale entries", () => {
    const testsDir = path.join(REPO_ROOT, "frontend/tests");
    const testFiles = listTsFiles(testsDir).filter(
      (f) => path.basename(f) !== "css_parity.test.ts",
    );
    const allTestsText = testFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
    const allSrcFiles = [...listTsFiles(CARDS_DIR), ...listTsFiles(COMPONENTS_DIR)];
    const allSrcText = allSrcFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");

    const stale: string[] = [];
    for (const cls of DOM_TEST_HOOK_ALLOWLIST) {
      if (!allSrcText.includes(cls) || !allTestsText.includes(cls)) {
        stale.push(cls);
      }
    }
    expect(stale, "Remove unused entries from DOM_TEST_HOOK_ALLOWLIST").toEqual([]);
  });

  it("every card rendering shared template helpers loads their exported stylesheets", () => {
    const pairs: { helperImport: string; requiredStyle: string }[] = [
      { helperImport: "renderStatusContextChips", requiredStyle: "KC_STATUS_CHIPS_STYLES" },
      { helperImport: "renderMediaLightbox", requiredStyle: "KC_MEDIA_LIGHTBOX_STYLES" },
      { helperImport: "renderHorizontalAxis", requiredStyle: "KC_X_AXIS_STYLES" },
      { helperImport: "renderBulletGauge", requiredStyle: "KC_BULLET_GAUGE_STYLES" },
      { helperImport: "renderTrichomeBar", requiredStyle: "KC_TRICHOME_STYLES" },
    ];
    const violations: string[] = [];
    for (const target of cardTargets) {
      const cardSrc = fs.readFileSync(target.elementFile, "utf8");
      const allSrc = target.sourceFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
      for (const { helperImport, requiredStyle } of pairs) {
        if (allSrc.includes(helperImport) && !cardSrc.includes(requiredStyle)) {
          violations.push(`${target.name}: uses ${helperImport} without loading ${requiredStyle}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
