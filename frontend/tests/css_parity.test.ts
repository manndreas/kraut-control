/**
 * Static CSS-class parity guard across all Lit cards and shared components.
 *
 * Verifies that every `kc-*` design-system class and every card/component-prefixed
 * class referenced in `html` / `svg` templates is either defined in the component's
 * loaded stylesheets (`static override styles` + imported style modules) or used
 * strictly as a DOM selector hook in that component's TypeScript code.
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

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

/** Given index right after `{`, advance past matching `}` respecting strings, comments, templates. */
function skipBalancedBraces(src: string, start: number): number {
  let i = start;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      i = skipQuoted(src, i);
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(src, i);
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    i++;
  }
  return i;
}

/**
 * Extract every tagged template literal matching `tags` (e.g. `html`, `svg`, `css`),
 * including nested tagged templates inside `${...}` interpolations.
 */
function extractTaggedTemplates(src: string, tags: ReadonlySet<string>): TemplateChunk[] {
  const results: TemplateChunk[] = [];

  function scan(code: string): void {
    let i = 0;
    while (i < code.length) {
      const ch = code[i];
      if (ch === "/" && code[i + 1] === "/") {
        const nl = code.indexOf("\n", i + 2);
        i = nl === -1 ? code.length : nl + 1;
        continue;
      }
      if (ch === "/" && code[i + 1] === "*") {
        const end = code.indexOf("*/", i + 2);
        i = end === -1 ? code.length : end + 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        i = skipQuoted(code, i);
        continue;
      }
      if (/[a-zA-Z_$]/.test(ch)) {
        const start = i;
        while (i < code.length && /[a-zA-Z0-9_$]/.test(code[i])) i++;
        const ident = code.slice(start, i);
        if (tags.has(ident) && code[i] === "`") {
          const parsed = parseTemplateBody(code, i + 1);
          results.push(parsed.chunk);
          for (const expr of parsed.chunk.expressions) {
            scan(expr);
          }
          i = parsed.nextIdx;
          continue;
        }
        continue;
      }
      if (ch === "`") {
        // Untyped template literal — still scan its `${...}` expressions for nested `html` templates.
        const parsed = parseTemplateBody(code, i + 1);
        for (const expr of parsed.chunk.expressions) {
          scan(expr);
        }
        i = parsed.nextIdx;
        continue;
      }
      i++;
    }
  }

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
  const re = /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g;
  for (const m of cleaned.matchAll(re)) {
    out.add(m[1]);
  }
  return out;
}

/**
 * Extract static string-literal class names from a single `${...}` expression
 * embedded inside a `class="..."` attribute (handling ternaries, logical `&&`/`||`,
 * and parenthesized groups without pulling string literals from comparison conditions).
 */
function extractClassTokensFromExpr(rawExpr: string): string[] {
  const expr = rawExpr.trim();
  if (!expr) return [];

  // Strip balanced outer parentheses.
  if (expr.startsWith("(") && expr.endsWith(")")) {
    let depth = 0;
    let wrapsAll = true;
    for (let i = 0; i < expr.length; i++) {
      const ch = expr[i];
      if (ch === "'" || ch === '"') {
        i = skipQuoted(expr, i) - 1;
        continue;
      }
      if (ch === "(") depth++;
      else if (ch === ")") {
        depth--;
        if (depth === 0 && i < expr.length - 1) {
          wrapsAll = false;
          break;
        }
      }
    }
    if (wrapsAll) return extractClassTokensFromExpr(expr.slice(1, -1));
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

  // Top-level ternary `cond ? a : b` — ignore `cond`, inspect `a` and `b`.
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let questionIdx = -1;
  let ternaryDepth = 0;
  let colonIdx = -1;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(expr, i) - 1;
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(expr, i) - 1;
      continue;
    }
    if (ch === "(") depthParen++;
    else if (ch === ")") depthParen--;
    else if (ch === "[") depthBracket++;
    else if (ch === "]") depthBracket--;
    else if (ch === "{") depthBrace++;
    else if (ch === "}") depthBrace--;
    else if (depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      if (ch === "?" && expr[i + 1] !== "?" && expr[i + 1] !== ".") {
        if (questionIdx === -1) questionIdx = i;
        ternaryDepth++;
      } else if (ch === ":" && questionIdx !== -1) {
        ternaryDepth--;
        if (ternaryDepth === 0) {
          colonIdx = i;
          break;
        }
      }
    }
  }
  if (questionIdx !== -1 && colonIdx !== -1) {
    const consequent = expr.slice(questionIdx + 1, colonIdx);
    const alternate = expr.slice(colonIdx + 1);
    return [...extractClassTokensFromExpr(consequent), ...extractClassTokensFromExpr(alternate)];
  }

  // Top-level `&&` / `||` / `??`: inspect right-hand operand (and left for `||`/`??`).
  depthParen = 0;
  depthBracket = 0;
  depthBrace = 0;
  for (let i = 0; i < expr.length - 1; i++) {
    const ch = expr[i];
    if (ch === "'" || ch === '"') {
      i = skipQuoted(expr, i) - 1;
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(expr, i) - 1;
      continue;
    }
    if (ch === "(") depthParen++;
    else if (ch === ")") depthParen--;
    else if (ch === "[") depthBracket++;
    else if (ch === "]") depthBracket--;
    else if (ch === "{") depthBrace++;
    else if (ch === "}") depthBrace--;
    else if (depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      const two = expr.slice(i, i + 2);
      if (two === "&&") {
        return extractClassTokensFromExpr(expr.slice(i + 2));
      }
      if (two === "||" || two === "??") {
        return [
          ...extractClassTokensFromExpr(expr.slice(0, i)),
          ...extractClassTokensFromExpr(expr.slice(i + 2)),
        ];
      }
    }
  }

  // Pure dynamic expressions (identifiers, calls, template strings) are ignored.
  return [];
}

/** Extract static and ternary-literal class names from all `html`/`svg` templates in a file. */
function extractTemplateClassRefs(filePath: string): ParsedClassRef[] {
  const src = fs.readFileSync(filePath, "utf8");
  const templates = extractTaggedTemplates(src, new Set(["html", "svg"]));
  const refs: ParsedClassRef[] = [];
  const classAttrRe = /(?<![a-zA-Z0-9_-])class\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

  for (const tpl of templates) {
    for (const match of tpl.pattern.matchAll(classAttrRe)) {
      const attrVal = match[1] ?? match[2] ?? "";
      for (const rawTok of attrVal.split(/\s+/)) {
        if (!rawTok) continue;
        const singleExprMatch = /^\0EXPR_(\d+)\0$/.exec(rawTok);
        if (singleExprMatch) {
          const expr = tpl.expressions[Number(singleExprMatch[1])] ?? "";
          for (const cls of extractClassTokensFromExpr(expr)) {
            refs.push({ className: cls, file: filePath });
          }
          continue;
        }
        // Skip partial dynamic tokens like `tone-\0EXPR_0\0` or `kind-\0EXPR_1\0`.
        if (rawTok.includes("\0EXPR_")) continue;
        refs.push({ className: rawTok, file: filePath });
      }
    }
  }
  return refs;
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

interface ModuleExports {
  /** Map of exported symbol name -> CSS classes directly defined in that symbol's `css` template. */
  cssExports: Map<string, Set<string>>;
  /** Map of exported symbol name -> referenced identifiers in array exports (`[A, B]`). */
  arrayExports: Map<string, string[]>;
  /** Map of local imported identifier -> `{ sourcePath, exportedName }`. */
  imports: Map<string, { sourcePath: string; exportedName: string }>;
}

const moduleCache = new Map<string, ModuleExports>();

/** Parse imports, exported `css` constants, and exported style arrays from a `.ts` module. */
function parseStyleModule(filePath: string): ModuleExports {
  const cached = moduleCache.get(filePath);
  if (cached) return cached;

  const src = fs.readFileSync(filePath, "utf8");
  const cssExports = new Map<string, Set<string>>();
  const arrayExports = new Map<string, string[]>();
  const imports = new Map<string, { sourcePath: string; exportedName: string }>();

  // Parse `import { A, B as C } from "./path.ts";` and `export { A as B } from "./path.ts";`
  const importRe = /(?:import|export)\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']/g;
  for (const m of src.matchAll(importRe)) {
    const spec = m[2];
    if (!spec.startsWith(".")) continue;
    let resolved = path.resolve(path.dirname(filePath), spec);
    if (!resolved.endsWith(".ts") && fs.existsSync(`${resolved}.ts`)) {
      resolved = `${resolved}.ts`;
    }
    if (!fs.existsSync(resolved)) continue;
    for (const part of m[1].split(",")) {
      const cleaned = part.replace(/^\s*type\s+/, "").trim();
      if (!cleaned) continue;
      const asMatch = /^([a-zA-Z0-9_$]+)\s+as\s+([a-zA-Z0-9_$]+)$/.exec(cleaned);
      if (asMatch) {
        imports.set(asMatch[2], { sourcePath: resolved, exportedName: asMatch[1] });
      } else {
        imports.set(cleaned, { sourcePath: resolved, exportedName: cleaned });
      }
    }
  }

  // Parse `export const NAME = css\`...\`` (with optional type annotation).
  const cssExportRe = /(?:export\s+)?const\s+([A-Z0-9_]+)(?:\s*:[^=]+)?\s*=\s*css`/g;
  for (const m of src.matchAll(cssExportRe)) {
    const name = m[1];
    const bodyStart = (m.index ?? 0) + m[0].length;
    const endIdx = skipTemplateLiteral(src, bodyStart - 1);
    const cssBody = src.slice(bodyStart, endIdx - 1);
    cssExports.set(name, extractCssClasses(cssBody));
  }

  // Parse `export const NAME = [A, B, ...];`
  const arrExportRe = /(?:export\s+)?const\s+([A-Z0-9_]+)(?:\s*:[^=]+)?\s*=\s*\[([\s\S]*?)\];/g;
  for (const m of src.matchAll(arrExportRe)) {
    const name = m[1];
    const items = [...m[2].matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)].map((im) => im[1]);
    if (items.length > 0) arrayExports.set(name, items);
  }

  const parsed: ModuleExports = { cssExports, arrayExports, imports };
  moduleCache.set(filePath, parsed);
  return parsed;
}

/** Recursively resolve all CSS classes contributed by `symbol` in `filePath`. */
function resolveStyleSymbol(
  filePath: string,
  symbol: string,
  visited = new Set<string>(),
): Set<string> {
  const key = `${filePath}#${symbol}`;
  if (visited.has(key)) return new Set();
  visited.add(key);

  const mod = parseStyleModule(filePath);
  const out = new Set<string>();

  const direct = mod.cssExports.get(symbol);
  if (direct) {
    for (const c of direct) out.add(c);
  }

  const arr = mod.arrayExports.get(symbol);
  if (arr) {
    for (const item of arr) {
      for (const c of resolveStyleSymbol(filePath, item, visited)) out.add(c);
    }
  }

  const imp = mod.imports.get(symbol);
  if (imp) {
    for (const c of resolveStyleSymbol(imp.sourcePath, imp.exportedName, visited)) out.add(c);
  }

  return out;
}

/**
 * Extract all CSS classes loaded by a LitElement file via `static override styles = ...`,
 * following all imported style constants/arrays and any inline `css\`...\`` blocks.
 */
function resolveElementLoadedCssClasses(elementFile: string): Set<string> {
  const src = fs.readFileSync(elementFile, "utf8");
  const classes = new Set<string>();

  const stylesStartMatch = /static\s+override\s+styles\s*=\s*/.exec(src);
  if (!stylesStartMatch) return classes;

  const afterEq = stylesStartMatch.index + stylesStartMatch[0].length;
  let stylesExpr = "";
  if (src[afterEq] === "[") {
    let i = afterEq + 1;
    let depth = 1;
    while (i < src.length && depth > 0) {
      const ch = src[i];
      if (ch === "'" || ch === '"') {
        i = skipQuoted(src, i);
        continue;
      }
      if (ch === "`") {
        i = skipTemplateLiteral(src, i);
        continue;
      }
      if (ch === "[") depth++;
      else if (ch === "]") depth--;
      i++;
    }
    stylesExpr = src.slice(afterEq, i);
  } else if (src.slice(afterEq).startsWith("css`")) {
    const endIdx = skipTemplateLiteral(src, afterEq + 3);
    stylesExpr = src.slice(afterEq, endIdx);
  }

  // Inline `css\`...\`` inside `static override styles`.
  for (const tpl of extractTaggedTemplates(stylesExpr, new Set(["css"]))) {
    for (const c of extractCssClasses(tpl.pattern)) classes.add(c);
  }

  // Referenced style identifiers (uppercase constants like `KC_TOKENS`, `RUN_CARD_STYLES`).
  const withoutInlineCss = stylesExpr.replace(/css`[\s\S]*?`/g, " ");
  for (const m of withoutInlineCss.matchAll(/\b([A-Z][A-Z0-9_]+)\b/g)) {
    for (const c of resolveStyleSymbol(elementFile, m[1])) classes.add(c);
  }

  // Follow dynamic lazy tab loaders (`() => import("./tabs/foo.ts")`) whose modules
  // export `TAB_STYLES` adopted onto the host ShadowRoot at runtime.
  const dynamicImportRe = /import\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of src.matchAll(dynamicImportRe)) {
    const spec = m[1];
    if (!spec.startsWith(".")) continue;
    let resolved = path.resolve(path.dirname(elementFile), spec);
    if (!resolved.endsWith(".ts") && fs.existsSync(`${resolved}.ts`)) {
      resolved = `${resolved}.ts`;
    }
    if (!fs.existsSync(resolved)) continue;
    for (const c of resolveStyleSymbol(resolved, "TAB_STYLES")) classes.add(c);
  }

  return classes;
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
    it(`card "${target.name}" defines CSS (or JS hooks) for every prefixed template class`, () => {
      const loadedCss = resolveElementLoadedCssClasses(target.elementFile);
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

  it("shared Lit components under frontend/src/components/ define CSS for all prefixed classes", () => {
    const componentFiles = listTsFiles(COMPONENTS_DIR);
    const tokensFile = path.join(SRC_ROOT, "styles/tokens.ts");
    const tokensMod = parseStyleModule(tokensFile);
    const allTokenCss = new Set<string>();
    for (const set of tokensMod.cssExports.values()) {
      for (const c of set) allTokenCss.add(c);
    }

    const missing: string[] = [];
    for (const file of componentFiles) {
      const src = fs.readFileSync(file, "utf8");
      const hasStaticStyles = /static\s+override\s+styles\s*=/.test(src);
      const availableCss = new Set<string>();

      if (hasStaticStyles) {
        for (const c of resolveElementLoadedCssClasses(file)) availableCss.add(c);
      } else {
        // Template helper module (e.g. `status_chips.ts`, `media_lightbox.ts`) rendered inside host
        // cards that layer shared `tokens.ts` primitives and host-card styles alongside the helper's CSS.
        for (const c of allTokenCss) availableCss.add(c);
        for (const tpl of extractTaggedTemplates(src, new Set(["css"]))) {
          for (const c of extractCssClasses(tpl.pattern)) availableCss.add(c);
        }
        const helperBase = path.basename(file, ".ts");
        for (const target of cardTargets) {
          const allCardSrc = target.sourceFiles.map((f) => fs.readFileSync(f, "utf8")).join("\n");
          if (allCardSrc.includes(`components/${helperBase}`)) {
            for (const c of resolveElementLoadedCssClasses(target.elementFile)) {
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
