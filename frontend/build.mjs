#!/usr/bin/env node
/**
 * Deterministic esbuild code-splitting bundler for KrautControl's TypeScript + Lit frontend.
 *
 * Compiles `frontend/src/index.ts` into a tiny eager entry module at
 * `custom_components/kraut_control/frontend/bundle/kraut-control-strategy.js`
 * plus immutable, content-hashed lazy card chunks under `bundle/chunks/`.
 *
 * Supports `--check` to verify the on-disk bundle matches a fresh build byte-for-byte
 * without mutating `bundle/`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(import.meta.dirname, "..");
const entryPoint = path.join(repoRoot, "frontend/src/index.ts");
const outdir = path.join(repoRoot, "custom_components/kraut_control/frontend/bundle");
const manifestPath = path.join(repoRoot, "custom_components/kraut_control/manifest.json");
const entryBundleName = "kraut-control-strategy.js";
/** ECMAScript target passed to esbuild (aligned with `tsconfig.json`). */
export const ESBUILD_TARGET = Object.freeze(["es2023"]);
const _BUNDLE_DIR_MODE = 0o755;
const _BUNDLE_FILE_MODE = 0o644;

const _MARKUP_TAG_NAMES =
  "svg|div|g|defs|linearGradient|radialGradient|clipPath|path|rect|circle|ellipse|polygon|polyline|line|span";
const _PLAIN_MARKUP_START_RE = new RegExp(`^\\s*<(?:${_MARKUP_TAG_NAMES})\\b`);
const _PLAIN_MARKUP_HINT_RE = new RegExp(`\`\\s*<(?:${_MARKUP_TAG_NAMES})\\b`);

const _HTML_RAW_TEXT_TAGS = new Set(["textarea", "script", "style"]);
const _HTML_PRE_TAGS = new Set(["pre", "code", "text", "tspan"]);

const _REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "case",
  "default",
  "throw",
  "typeof",
  "void",
  "delete",
  "in",
  "of",
  "instanceof",
  "new",
  "await",
  "yield",
  "else",
  "do",
]);

function _createCssState() {
  return {
    /** @type {string | null} */
    quote: null,
    inUrl: false,
    inComment: false,
  };
}

function _createHtmlState() {
  return {
    preDepth: 0,
    /** @type {string | null} */
    rawTag: null,
    inComment: false,
    inTag: false,
    tagName: "",
    tagNameDone: false,
    isCloseTag: false,
    /** @type {string | null} */
    attrQuote: null,
    lastUnquotedChar: "",
    justClosedTag: false,
  };
}

/**
 * Minify a single static CSS segment while preserving quoted strings, `url(...)`,
 * CSS `calc()` spacing, empty custom properties (`--x: ;`), and descendant
 * pseudo-selectors (never strip space before `:`).
 */
function _minifyCssSegment(segment, cssState) {
  let out = "";
  let i = 0;
  const n = segment.length;
  let plain = "";

  const flushPlain = () => {
    if (!plain) return;
    // Collapse all whitespace runs first so the punctuation pass is strictly linear (no ReDoS).
    out += plain
      .replace(/\s+/g, " ")
      .replace(/ ?([{};]) ?/g, (match, punct, offset, str) => {
        // CSS Custom Properties require at least one whitespace token for empty values (`--x: ;`).
        if (
          (punct === ";" || punct === "}") &&
          match.startsWith(" ") &&
          offset > 0 &&
          str[offset - 1] === ":"
        ) {
          return ` ${punct}`;
        }
        return punct;
      })
      .replace(/;}/g, (match, offset, str) => {
        if (offset >= 2 && str[offset - 1] === " " && str[offset - 2] === ":") {
          return match;
        }
        return "}";
      });
    plain = "";
  };

  const scanCssQuoted = (quote) => {
    while (i < n) {
      const sc = segment[i];
      out += sc;
      if (sc === "\\" && i + 1 < n) {
        out += segment[i + 1];
        i += 2;
        continue;
      }
      i += 1;
      if (sc === quote) {
        cssState.quote = null;
        return;
      }
    }
  };

  const scanCssUrl = () => {
    while (i < n) {
      const uc = segment[i];
      if (uc === "\\" && i + 1 < n) {
        out += segment.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (uc === "'" || uc === '"') {
        cssState.quote = uc;
        out += uc;
        i += 1;
        scanCssQuoted(uc);
        continue;
      }
      out += uc;
      i += 1;
      if (uc === ")") {
        cssState.inUrl = false;
        return;
      }
    }
  };

  // Resume state carried across a `${...}` interpolation.
  if (cssState.inComment) {
    const end = segment.indexOf("*/", i);
    if (end === -1) return segment;
    out += segment.slice(i, end + 2);
    i = end + 2;
    cssState.inComment = false;
  }
  if (cssState.quote !== null) {
    scanCssQuoted(cssState.quote);
  }
  if (cssState.inUrl && cssState.quote === null) {
    scanCssUrl();
  }

  while (i < n) {
    const ch = segment[i];
    if (ch === "/" && segment[i + 1] === "*") {
      const end = segment.indexOf("*/", i + 2);
      if (end === -1) {
        // Unclosed comment may span a `${...}` expression; keep it verbatim to protect bindings.
        flushPlain();
        cssState.inComment = true;
        out += segment.slice(i);
        return out;
      }
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      flushPlain();
      cssState.quote = ch;
      out += ch;
      i += 1;
      scanCssQuoted(ch);
      continue;
    }
    if (
      (ch === "u" || ch === "U") &&
      /^url\(/i.test(segment.slice(i, i + 4)) &&
      (i === 0 || !/[A-Za-z0-9_-]/.test(segment[i - 1]))
    ) {
      flushPlain();
      out += segment.slice(i, i + 4);
      i += 4;
      cssState.inUrl = true;
      scanCssUrl();
      continue;
    }
    plain += ch;
    i += 1;
  }
  flushPlain();
  return out;
}

function _isTagStartAt(segment, idx) {
  const next = segment[idx + 1];
  if (!next) return false;
  if (/[A-Za-z]/.test(next)) return true;
  if (next === "/") {
    const afterSlash = segment[idx + 2];
    return Boolean(afterSlash && /[A-Za-z]/.test(afterSlash));
  }
  return false;
}

function _findRawTagCloseEnd(segment, startIdx, tagName) {
  const nameLen = tagName.length;
  let searchFrom = startIdx;
  while (searchFrom < segment.length) {
    const closeIdx = segment.indexOf("</", searchFrom);
    if (closeIdx === -1) return -1;
    const afterPrefix = closeIdx + 2 + nameLen;
    if (
      afterPrefix <= segment.length &&
      segment.slice(closeIdx + 2, afterPrefix).toLowerCase() === tagName
    ) {
      let k = afterPrefix;
      while (k < segment.length && /[ \t\r\n\f]/.test(segment[k])) k += 1;
      if (segment[k] === ">") {
        return k + 1;
      }
    }
    searchFrom = closeIdx + 2;
  }
  return -1;
}

/**
 * Conservatively minify an HTML/SVG template segment: strips complete HTML comments
 * and collapses inter-tag newlines outside `<pre>`, `<code>`, `<textarea>`, `<script>`,
 * `<style>`, `<text>`, `<tspan>`, and quoted attribute values.
 */
function _minifyHtmlSegment(segment, htmlState) {
  let out = "";
  let i = 0;
  const n = segment.length;
  let pendingWs = "";

  const flushPendingWs = (followedByTag) => {
    if (!pendingWs) return;
    if (htmlState.justClosedTag && followedByTag && pendingWs.includes("\n")) {
      pendingWs = "";
      return;
    }
    out += pendingWs.includes("\n") ? " " : pendingWs;
    pendingWs = "";
  };

  const enterTag = () => {
    htmlState.inTag = true;
    htmlState.isCloseTag = segment[i + 1] === "/";
    htmlState.tagName = "";
    htmlState.tagNameDone = false;
    htmlState.lastUnquotedChar = "";
    if (htmlState.isCloseTag) {
      out += "</";
      i += 2;
    } else {
      out += "<";
      i += 1;
    }
  };

  while (i < n) {
    if (htmlState.inComment) {
      const end = segment.indexOf("-->", i);
      if (end === -1) {
        out += segment.slice(i);
        return out;
      }
      out += segment.slice(i, end + 3);
      i = end + 3;
      htmlState.inComment = false;
      continue;
    }

    if (htmlState.rawTag !== null) {
      const closeEnd = _findRawTagCloseEnd(segment, i, htmlState.rawTag);
      if (closeEnd === -1) {
        out += segment.slice(i);
        return out;
      }
      out += segment.slice(i, closeEnd);
      i = closeEnd;
      htmlState.rawTag = null;
      htmlState.justClosedTag = htmlState.preDepth === 0;
      continue;
    }

    if (htmlState.inTag) {
      if (htmlState.attrQuote !== null) {
        const end = segment.indexOf(htmlState.attrQuote, i);
        if (end === -1) {
          out += segment.slice(i);
          return out;
        }
        out += segment.slice(i, end + 1);
        i = end + 1;
        htmlState.attrQuote = null;
        htmlState.lastUnquotedChar = "";
        continue;
      }

      const ch = segment[i];
      if (!htmlState.tagNameDone) {
        if (!/[\s/>]/.test(ch)) {
          htmlState.tagName += ch.toLowerCase();
          out += ch;
          htmlState.lastUnquotedChar = ch;
          i += 1;
          continue;
        }
        htmlState.tagNameDone = true;
      }

      if (ch === '"' || ch === "'") {
        htmlState.attrQuote = ch;
        out += ch;
        i += 1;
        continue;
      }

      if (ch === ">") {
        out += ">";
        i += 1;
        const selfClosing = htmlState.lastUnquotedChar === "/";
        const tag = htmlState.tagName;
        const isClose = htmlState.isCloseTag;
        htmlState.inTag = false;
        htmlState.tagName = "";
        htmlState.tagNameDone = false;
        htmlState.isCloseTag = false;
        htmlState.lastUnquotedChar = "";

        if (_HTML_RAW_TEXT_TAGS.has(tag) && !isClose && !selfClosing) {
          htmlState.rawTag = tag;
        } else if (_HTML_PRE_TAGS.has(tag)) {
          if (isClose) {
            htmlState.preDepth = Math.max(0, htmlState.preDepth - 1);
          } else if (!selfClosing) {
            htmlState.preDepth += 1;
          }
        }
        htmlState.justClosedTag = htmlState.preDepth === 0 && htmlState.rawTag === null;
        continue;
      }

      if (htmlState.preDepth === 0 && /\s/.test(ch)) {
        let wsEnd = i + 1;
        while (wsEnd < n && /\s/.test(segment[wsEnd])) wsEnd += 1;
        const ws = segment.slice(i, wsEnd);
        out += ws.includes("\n") ? " " : ws;
        htmlState.lastUnquotedChar = "";
        i = wsEnd;
        continue;
      }

      out += ch;
      htmlState.lastUnquotedChar = /\s/.test(ch) ? "" : ch;
      i += 1;
      continue;
    }

    if (htmlState.preDepth > 0) {
      if (segment.startsWith("<!--", i)) {
        const end = segment.indexOf("-->", i + 4);
        if (end === -1) {
          htmlState.inComment = true;
          out += segment.slice(i);
          return out;
        }
        out += segment.slice(i, end + 3);
        i = end + 3;
        continue;
      }
      if (segment[i] === "<" && _isTagStartAt(segment, i)) {
        enterTag();
        continue;
      }
      out += segment[i];
      i += 1;
      continue;
    }

    const ch = segment[i];
    if (/\s/.test(ch)) {
      let wsEnd = i + 1;
      while (wsEnd < n && /\s/.test(segment[wsEnd])) wsEnd += 1;
      pendingWs += segment.slice(i, wsEnd);
      i = wsEnd;
      continue;
    }

    if (ch === "<" && segment.startsWith("<!--", i)) {
      const end = segment.indexOf("-->", i + 4);
      if (end === -1) {
        // Unclosed comment may span a `${...}` binding; keep verbatim so Lit part order stays intact.
        flushPendingWs(true);
        htmlState.justClosedTag = false;
        htmlState.inComment = true;
        out += segment.slice(i);
        return out;
      }
      i = end + 3;
      continue;
    }

    if (ch === "<" && _isTagStartAt(segment, i)) {
      flushPendingWs(true);
      htmlState.justClosedTag = false;
      enterTag();
      continue;
    }

    flushPendingWs(false);
    htmlState.justClosedTag = false;
    out += ch;
    i += 1;
  }

  flushPendingWs(false);
  htmlState.justClosedTag = false;
  return out;
}

function _advanceHtmlStateForExpr(htmlState) {
  htmlState.justClosedTag = false;
  if (htmlState.inTag && htmlState.attrQuote === null) {
    htmlState.lastUnquotedChar = "";
    htmlState.tagNameDone = true;
  }
}

/**
 * Conservatively minify Lit `css\`...\``, `html\`...\``, and `svg\`...\`` tagged
 * template literals — plus multi-line plain SVG/HTML string templates — without
 * touching JS comments, string/regex literals, CSS `calc()` spacing, CSS strings,
 * empty CSS custom properties, or `<pre>`/`<code>`/`<textarea>`/`<script>`/`<style>`/
 * `<text>`/`<tspan>` content.
 */
export function minifyLitTemplates(source) {
  const n = source.length;
  let i = 0;

  const scanString = (quote) => {
    let buf = quote;
    i += 1;
    while (i < n) {
      const ch = source[i];
      buf += ch;
      if (ch === "\\" && i + 1 < n) {
        buf += source[i + 1];
        i += 2;
        continue;
      }
      i += 1;
      if (ch === quote) break;
    }
    return buf;
  };

  const scanRegex = () => {
    let buf = "/";
    i += 1;
    let inClass = false;
    let closed = false;
    while (i < n) {
      const ch = source[i];
      buf += ch;
      if (ch === "\\" && i + 1 < n) {
        buf += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      i += 1;
      if (ch === "/" && !inClass) {
        closed = true;
        break;
      }
      // Regexes cannot span line breaks; bail out to bound any regex-detection false positive.
      if (ch === "\n" || ch === "\r") break;
    }
    if (closed) {
      while (i < n && /[A-Za-z]/.test(source[i])) {
        buf += source[i];
        i += 1;
      }
    }
    return buf;
  };

  const scanTemplateParts = () => {
    /** @type {Array<{ type: "seg" | "expr", text: string }>} */
    const parts = [];
    let segment = "";
    let hasNewline = false;
    let closed = false;

    const pushSeg = () => {
      parts.push({ type: "seg", text: segment });
      if (segment.includes("\n")) hasNewline = true;
      segment = "";
    };

    while (i < n) {
      const ch = source[i];
      if (ch === "\\" && i + 1 < n) {
        segment += source.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "`") {
        pushSeg();
        i += 1;
        closed = true;
        break;
      }
      if (ch === "$" && source[i + 1] === "{") {
        pushSeg();
        i += 2;
        parts.push({ type: "expr", text: `\${${scanCode(true)}` });
        continue;
      }
      segment += ch;
      i += 1;
    }
    if (!closed && segment) {
      pushSeg();
    }
    return { parts, hasNewline, closed };
  };

  const scanPlainTemplate = (allowPlainMarkup) => {
    i += 1;
    const { parts, hasNewline, closed } = scanTemplateParts();
    const closingQuote = closed ? "`" : "";

    const firstSeg = parts[0]?.type === "seg" ? parts[0].text : "";
    const lastPart = parts[parts.length - 1];
    const lastSeg = lastPart?.type === "seg" ? lastPart.text : "";
    const isPlainMarkup =
      allowPlainMarkup &&
      closed &&
      hasNewline &&
      _PLAIN_MARKUP_START_RE.test(firstSeg) &&
      />\s*$/.test(lastSeg);

    if (!isPlainMarkup) {
      return `\`${parts.map((p) => p.text).join("")}${closingQuote}`;
    }

    const htmlState = _createHtmlState();
    let out = "`";
    for (let idx = 0; idx < parts.length; idx += 1) {
      const part = parts[idx];
      if (part.type === "expr") {
        _advanceHtmlStateForExpr(htmlState);
        out += part.text;
        continue;
      }
      let minSeg = _minifyHtmlSegment(part.text, htmlState);
      if (idx === 0) minSeg = minSeg.replace(/^\s+/, "");
      if (idx === parts.length - 1) minSeg = minSeg.replace(/\s+$/, "");
      out += minSeg;
    }
    return `${out}${closingQuote}`;
  };

  const scanLitTemplate = (tag) => {
    i += 1;
    const { parts, closed } = scanTemplateParts();
    const cssState = _createCssState();
    const htmlState = _createHtmlState();
    let buf = `${tag}\``;
    for (const part of parts) {
      if (part.type === "expr") {
        if (tag !== "css") _advanceHtmlStateForExpr(htmlState);
        buf += part.text;
      } else if (part.text) {
        buf +=
          tag === "css"
            ? _minifyCssSegment(part.text, cssState)
            : _minifyHtmlSegment(part.text, htmlState);
      }
    }
    return closed ? `${buf}\`` : buf;
  };

  const scanCode = (stopAtCloseBrace) => {
    let buf = "";
    let braceDepth = 0;
    let regexAllowed = true;
    let afterDot = false;

    while (i < n) {
      const ch = source[i];

      if (ch === "/" && source[i + 1] === "/") {
        const end = source.indexOf("\n", i + 2);
        if (end === -1) {
          buf += source.slice(i);
          i = n;
        } else {
          buf += source.slice(i, end + 1);
          i = end + 1;
        }
        continue;
      }

      if (ch === "/" && source[i + 1] === "*") {
        const end = source.indexOf("*/", i + 2);
        if (end === -1) {
          buf += source.slice(i);
          i = n;
        } else {
          buf += source.slice(i, end + 2);
          i = end + 2;
        }
        continue;
      }

      if (/\s/.test(ch)) {
        buf += ch;
        i += 1;
        continue;
      }

      if (ch === "'" || ch === '"') {
        buf += scanString(ch);
        regexAllowed = false;
        afterDot = false;
        continue;
      }

      if (ch === "/" && regexAllowed) {
        buf += scanRegex();
        regexAllowed = false;
        afterDot = false;
        continue;
      }

      if (ch === "#") {
        const start = i;
        i += 1;
        while (i < n && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
        buf += source.slice(start, i);
        regexAllowed = false;
        afterDot = false;
        continue;
      }

      if (/[A-Za-z_$]/.test(ch)) {
        const start = i;
        while (i < n && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
        const word = source.slice(start, i);
        const wasAfterDot = afterDot;
        afterDot = false;
        // Match bare `css\`` / `html\`` / `svg\`` tags only (ignore member access or prefixed ids).
        if (
          !wasAfterDot &&
          source[i] === "`" &&
          (word === "css" || word === "html" || word === "svg")
        ) {
          buf += scanLitTemplate(word);
          regexAllowed = false;
          continue;
        }
        buf += word;
        regexAllowed = !wasAfterDot && _REGEX_PRECEDING_KEYWORDS.has(word);
        continue;
      }

      if (ch === "`") {
        // Only untagged (plain) template literals may be treated as standalone markup strings.
        buf += scanPlainTemplate(regexAllowed);
        regexAllowed = false;
        afterDot = false;
        continue;
      }

      if (stopAtCloseBrace) {
        if (ch === "{") {
          braceDepth += 1;
        } else if (ch === "}") {
          if (braceDepth === 0) {
            buf += "}";
            i += 1;
            return buf;
          }
          braceDepth -= 1;
        }
      }

      if ((ch === "+" || ch === "-") && source[i + 1] === ch) {
        buf += ch + ch;
        i += 2;
        // Neither postfix nor prefix `++`/`--` may be followed by a regex literal.
        regexAllowed = false;
        afterDot = false;
        continue;
      }

      if (ch === "." && source[i + 1] === "." && source[i + 2] === ".") {
        buf += "...";
        i += 3;
        regexAllowed = true;
        afterDot = false;
        continue;
      }

      if (ch === ".") {
        buf += ch;
        i += 1;
        regexAllowed = false;
        afterDot = true;
        continue;
      }

      buf += ch;
      i += 1;
      afterDot = false;
      if (ch !== "!") {
        // Prefix `!` preserves `true`, postfix TS non-null `!` preserves `false`, and `!=` sets `true` on `=`.
        regexAllowed = "([{:;,=&|?+-*%^~<>/".includes(ch);
      }
    }
    return buf;
  };

  return scanCode(false);
}

const litTemplateMinifyPlugin = {
  name: "lit-template-minify",
  setup(pluginBuild) {
    pluginBuild.onLoad({ filter: /\.ts$/ }, async (args) => {
      const raw = await fs.promises.readFile(args.path, "utf8");
      if (
        !raw.includes("css`") &&
        !raw.includes("html`") &&
        !raw.includes("svg`") &&
        !_PLAIN_MARKUP_HINT_RE.test(raw)
      ) {
        return undefined;
      }
      return {
        contents: minifyLitTemplates(raw),
        loader: "ts",
      };
    });
  },
};

function _pathExistsNoFollow(targetPath) {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function _displayPath(targetPath) {
  const rel = path.relative(repoRoot, targetPath);
  if (!rel) return ".";
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    return rel.split(path.sep).join("/");
  }
  return targetPath;
}

function _collectEntriesRecursive(rootDir, prefix = "") {
  if (!fs.existsSync(rootDir)) {
    return { files: [], specials: [], dirs: [], emptyDirs: [] };
  }
  /** @type {string[]} */
  const files = [];
  /** @type {string[]} */
  const specials = [];
  /** @type {string[]} */
  const dirs = [];
  /** @type {string[]} */
  const emptyDirs = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(rootDir, entry.name);
    if (entry.isSymbolicLink()) {
      specials.push(rel);
    } else if (entry.isDirectory()) {
      dirs.push(rel);
      const nested = _collectEntriesRecursive(full, rel);
      files.push(...nested.files);
      specials.push(...nested.specials);
      dirs.push(...nested.dirs);
      if (
        nested.files.length === 0 &&
        nested.specials.length === 0 &&
        nested.emptyDirs.length === 0
      ) {
        emptyDirs.push(rel);
      } else {
        emptyDirs.push(...nested.emptyDirs);
      }
    } else if (entry.isFile()) {
      files.push(rel);
    } else {
      specials.push(rel);
    }
  }
  return {
    files: files.sort(),
    specials: specials.sort(),
    dirs: dirs.sort(),
    emptyDirs: emptyDirs.sort(),
  };
}

/** Compare two output directories by exact relative file set and byte-for-byte contents. */
export function compareDirectories(expectedDir, actualDir) {
  const expected = _collectEntriesRecursive(expectedDir);
  const actual = _collectEntriesRecursive(actualDir);
  const expectedFileSet = new Set(expected.files);
  const actualFileSet = new Set(actual.files);
  const actualSpecialSet = new Set(actual.specials);
  const expectedDirSet = new Set(expected.dirs);

  const missing = expected.files.filter((f) => !actualFileSet.has(f) && !actualSpecialSet.has(f));
  const extra = [
    ...actual.files.filter((f) => !expectedFileSet.has(f)),
    ...actual.specials.filter((s) => !expectedFileSet.has(s)),
    ...actual.emptyDirs.filter((d) => !expectedDirSet.has(d)).map((d) => `${d}/`),
  ].sort();
  /** @type {string[]} */
  const changed = [];

  for (const rel of expected.files) {
    if (actualSpecialSet.has(rel)) {
      // Symlinks or non-regular files at expected bundle paths are never valid bundle outputs.
      changed.push(rel);
      continue;
    }
    if (!actualFileSet.has(rel)) continue;
    const a = fs.readFileSync(path.join(expectedDir, rel));
    const b = fs.readFileSync(path.join(actualDir, rel));
    if (Buffer.compare(a, b) !== 0) {
      changed.push(rel);
    }
  }

  return {
    equal: missing.length === 0 && extra.length === 0 && changed.length === 0,
    expectedCount: expected.files.length,
    missing,
    extra,
    changed,
  };
}

function _normalizeBundlePermissions(rootDir) {
  // `mkdtempSync` creates 0700 dirs; normalize to 0755/0644 so non-owner HA containers and deploy scripts can read the bundle.
  if (process.platform === "win32") return;
  fs.chmodSync(rootDir, _BUNDLE_DIR_MODE);
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      _normalizeBundlePermissions(full);
    } else if (entry.isFile()) {
      fs.chmodSync(full, _BUNDLE_FILE_MODE);
    }
  }
}

function _swapDirectoryAtomically(stagedDir, targetDir) {
  const backupDir = path.join(
    path.dirname(targetDir),
    `.${path.basename(targetDir)}-old-${process.pid}-${crypto.randomBytes(6).toString("hex")}`,
  );
  const hadTarget = _pathExistsNoFollow(targetDir);
  if (hadTarget) {
    fs.renameSync(targetDir, backupDir);
  }
  try {
    fs.renameSync(stagedDir, targetDir);
  } catch (err) {
    if (hadTarget && !_pathExistsNoFollow(targetDir) && _pathExistsNoFollow(backupDir)) {
      try {
        fs.renameSync(backupDir, targetDir);
      } catch {
        // Keep the original swap error as the primary failure.
      }
    }
    throw err;
  }
  if (hadTarget) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
}

/** Parse CLI flags accepted by `frontend/build.mjs`. */
export function parseCliArgs(argv) {
  let check = false;
  let help = false;
  /** @type {string[]} */
  const unknownArgs = [];

  for (const arg of argv) {
    if (arg === "--check") {
      check = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      unknownArgs.push(arg);
    }
  }

  return { check, help, unknownArgs };
}

export async function runBuild({ check = false, targetOutdir = outdir } = {}) {
  const resolvedTargetOutdir = path.resolve(targetOutdir);
  const parentDir = path.dirname(resolvedTargetOutdir);
  if (resolvedTargetOutdir === parentDir) {
    throw new Error(`Refusing to use filesystem root as bundle outdir: ${resolvedTargetOutdir}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const buildVersion = typeof manifest?.version === "string" ? manifest.version.trim() : "";

  let stagedDir;
  if (check) {
    // Stage `--check` builds in system temp so verification never writes into the repository tree.
    stagedDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-bundle-check-"));
  } else {
    // Stage write builds next to the target so atomic rename stays on the same filesystem (no EXDEV).
    fs.mkdirSync(parentDir, { recursive: true });
    stagedDir = fs.mkdtempSync(
      path.join(parentDir, `.${path.basename(resolvedTargetOutdir)}-tmp-`),
    );
  }

  try {
    const result = await build({
      absWorkingDir: repoRoot,
      preserveSymlinks: true,
      entryPoints: { "kraut-control-strategy": entryPoint },
      outdir: stagedDir,
      bundle: true,
      splitting: true,
      chunkNames: "chunks/[name]-[hash]",
      format: "esm",
      platform: "browser",
      target: [...ESBUILD_TARGET],
      minify: true,
      legalComments: "none",
      metafile: true,
      define: {
        __KC_BUILD_VERSION__: JSON.stringify(buildVersion),
      },
      plugins: [litTemplateMinifyPlugin],
      banner: {
        js: "// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.",
      },
    });

    const displayTarget = _displayPath(resolvedTargetOutdir);
    if (check) {
      const diff = compareDirectories(stagedDir, resolvedTargetOutdir);
      if (!diff.equal) {
        const parts = [];
        if (diff.missing.length)
          parts.push(`missing (${diff.missing.length}): ${diff.missing.join(", ")}`);
        if (diff.extra.length) parts.push(`extra (${diff.extra.length}): ${diff.extra.join(", ")}`);
        if (diff.changed.length)
          parts.push(`changed (${diff.changed.length}): ${diff.changed.join(", ")}`);
        console.error(
          `ERROR: ${displayTarget} is out of sync with frontend/src/ — run \`npm run build\`.\n  ${parts.join("\n  ")}`,
        );
        return false;
      }
      console.log(`OK: ${displayTarget} is up to date (${diff.expectedCount} files)`);
      return true;
    }

    _normalizeBundlePermissions(stagedDir);
    _swapDirectoryAtomically(stagedDir, resolvedTargetOutdir);

    const outputs = Object.entries(result.metafile.outputs).sort((a, b) =>
      a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
    );
    let totalBytes = 0;
    let entryBytes = 0;
    for (const [relPath, meta] of outputs) {
      totalBytes += meta.bytes;
      if (path.basename(relPath) === entryBundleName) {
        entryBytes = meta.bytes;
      }
    }
    console.log(
      `Built ${outputs.length} ESM files in ${displayTarget} (entry: ${(entryBytes / 1024).toFixed(1)} KB, total: ${(totalBytes / 1024).toFixed(1)} KB)`,
    );
    return true;
  } finally {
    fs.rmSync(stagedDir, { recursive: true, force: true });
  }
}

function _isDirectExecution() {
  if (!process.argv[1]) return false;
  const resolved = path.resolve(process.argv[1]);
  let canonical = resolved;
  try {
    // Resolve symlinks (e.g. /tmp -> /private/tmp on macOS) to match Node's canonical import.meta.url.
    canonical = fs.realpathSync(resolved);
  } catch {
    // Fall back to lexical resolution when argv[1] does not refer to an on-disk path.
  }
  return import.meta.url === pathToFileURL(canonical).href;
}

// Only auto-run when invoked as CLI; unit tests import functions directly.
if (_isDirectExecution()) {
  const { check, help, unknownArgs } = parseCliArgs(process.argv.slice(2));
  if (unknownArgs.length > 0) {
    console.error(
      `ERROR: Unknown argument(s): ${unknownArgs.join(", ")}\nUsage: node frontend/build.mjs [--check] [--help]`,
    );
    process.exitCode = 2;
  } else if (help) {
    console.log("Usage: node frontend/build.mjs [--check] [--help]");
  } else {
    try {
      const ok = await runBuild({ check });
      if (!ok) {
        process.exitCode = 1;
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  }
}
