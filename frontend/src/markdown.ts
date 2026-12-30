/**
 * Zero-dependency, strictly XSS-safe Markdown-to-HTML renderer shared by
 * AI Grow Check, Field Guide diagnostics, and the Grow Journal card.
 *
 * Security invariant: all untrusted text is HTML-escaped via `escapeHtml()`
 * BEFORE any inline formatting tags are introduced. Raw HTML tags in input are
 * rendered as harmless literal text, only well-formed `http://` / `https://`
 * URLs without credentials, backslashes, or control characters are allowed in
 * links, and every parser pass runs in guaranteed O(n) time against ReDoS.
 */

// Forbid ASCII/C1 control chars (incl. NUL, TAB, CR, LF) and any non-space Unicode whitespace
// before trimming so callers passing the raw URL into `href` never emit control characters.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly forbid ASCII/C1 control chars including NUL in URLs
const UNSAFE_URL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]|[^\S ]/;

// Strict http(s):// with a non-empty authority free of userinfo (`@`), backslashes, quotes,
// angle brackets, backticks, whitespace, leading dots, or extra slashes (`https:///evil.com`).
// Authority and path/query/hash classes are disjoint at `[/?#]`, keeping matching strictly O(n).
const SAFE_URL_RE = /^https?:\/\/[^/\s\\<>"'`@#?:.][^/\s\\<>"'`@#?]*(?:[/?#][^\s\\<>"'`]*)?$/i;

const ASCII_PUNCT_RE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;

const HTML_UNESCAPE_MAP: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

const HR_RE = /^([-*_])\1{2,}$/;
const BLOCKQUOTE_RE = /^>\s?/;
const UL_ITEM_RE = /^[-*•]\s+/;
const OL_ITEM_RE = /^\d+[.)]\s+/;
const MAX_TABLE_COLUMNS = 32;

/**
 * Return true only for well-formed `http://` or `https://` URLs with no
 * embedded credentials, backslashes, quotes, angle brackets, backticks,
 * control characters, or internal whitespace.
 */
export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (typeof url !== "string" || UNSAFE_URL_CHAR_RE.test(url)) {
    return false;
  }
  const trimmed = url.trim();
  if (!SAFE_URL_RE.test(trimmed)) {
    return false;
  }
  try {
    new URL(trimmed);
    return true;
  } catch {
    return false;
  }
}

export function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Single-pass inverse of `escapeHtml()` so literal `&quot;` in a URL query is not double-decoded.
function unescapeHtml(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => HTML_UNESCAPE_MAP[entity]);
}

function formatItalic(text: string): string {
  // Forbid crossing raw `<`/`>` tags created by the `*...*` pass so mismatched delimiters
  // like `*a _b* c_` can never produce overlapping HTML tags.
  return text
    .replace(/(^|[^*])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_([^_<>\s](?:[^_<>\n]*[^_<>\s])?)_(?!\w)/g, "$1<em>$2</em>");
}

function formatEmphasis(text: string): string {
  // Protect balanced `<strong>` spans (with inner italic already resolved) behind NUL sentinels
  // so outer italic can wrap `<strong>` cleanly while mismatched delimiters never overlap tags.
  const strongTokens: string[] = [];
  const protectStrong = (inner: string): string => {
    const idx = strongTokens.length;
    strongTokens.push(`<strong>${formatItalic(inner)}</strong>`);
    return `\u0000STR${idx}\u0000`;
  };

  let out = text
    .replace(/\*\*((?:[^*\n]|\*(?!\*)|\*(?=\*\*(?!\*)))+)\*\*/g, (_m: string, inner: string) =>
      protectStrong(inner),
    )
    .replace(
      /(^|[^\w])__([^_\s](?:[^_\n]*[^_\s])?)__(?!\w)/g,
      (_m: string, prefix: string, inner: string) => `${prefix}${protectStrong(inner)}`,
    );

  out = formatItalic(out);

  if (strongTokens.length > 0) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL sentinel for protected strong spans
    out = out.replace(/\u0000STR(\d+)\u0000/g, (_m: string, idxStr: string) => {
      return strongTokens[Number(idxStr)];
    });
  }
  return out;
}

/**
 * Replace `[label](url)` Markdown links in guaranteed O(n) time with balanced
 * parentheses inside URLs (e.g. Wikipedia links) and no quadratic backtracking
 * on unclosed `[` or `](` sequences.
 */
function replaceMarkdownLinks(
  text: string,
  renderLink: (label: string, rawUrl: string) => string,
): string {
  if (!text.includes("](")) {
    return text;
  }

  // Pre-match balanced `(` ... `)` pairs within each non-whitespace token in one O(n) pass.
  const closeParenFor = new Map<number, number>();
  const parenStack: number[] = [];
  for (let k = 0; k < text.length; k += 1) {
    const ch = text[k];
    if (ch === "(") {
      parenStack.push(k);
    } else if (ch === ")") {
      const openIdx = parenStack.pop();
      if (openIdx !== undefined) {
        closeParenFor.set(openIdx, k);
      }
    } else if (/\s/.test(ch)) {
      parenStack.length = 0;
    }
  }

  let result = "";
  let pos = 0;
  while (pos < text.length) {
    const openBracket = text.indexOf("[", pos);
    if (openBracket === -1) {
      result += text.slice(pos);
      break;
    }
    result += text.slice(pos, openBracket);
    let j = openBracket + 1;
    while (j < text.length && text[j] !== "[" && text[j] !== "]") {
      j += 1;
    }
    if (j >= text.length || text[j] === "[") {
      result += text.slice(openBracket, j);
      pos = j;
      continue;
    }
    const openParen = j + 1;
    const closeParen =
      j > openBracket + 1 && text[openParen] === "(" ? closeParenFor.get(openParen) : undefined;
    if (closeParen === undefined || closeParen === openParen + 1) {
      result += text.slice(openBracket, j + 1);
      pos = j + 1;
      continue;
    }
    const label = text.slice(openBracket + 1, j);
    const rawUrl = text.slice(openParen + 1, closeParen);
    result += renderLink(label, rawUrl);
    pos = closeParen + 1;
  }
  return result;
}

function indexBacktickRuns(clean: string): Map<number, number[]> | null {
  if (!clean.includes("`")) {
    return null;
  }
  const runsByLen = new Map<number, number[]>();
  let k = 0;
  while (k < clean.length) {
    if (clean[k] !== "`") {
      k += 1;
      continue;
    }
    const start = k;
    while (k < clean.length && clean[k] === "`") {
      k += 1;
    }
    const len = k - start;
    const list = runsByLen.get(len);
    if (list) {
      list.push(start);
    } else {
      runsByLen.set(len, [start]);
    }
  }
  return runsByLen;
}

function renderInline(raw: string): string {
  // Strip NUL bytes up front so untrusted input can never forge internal placeholder sentinels.
  const clean = raw.split("\u0000").join("");
  const inlineTokens: Array<{ markup: string; isEscape: boolean }> = [];
  const linkTokens: string[] = [];
  const protectInline = (markup: string, isEscape: boolean): string => {
    const idx = inlineTokens.length;
    inlineTokens.push({ markup, isEscape });
    return `\u0000TOK${idx}\u0000`;
  };
  const protectLink = (markup: string): string => {
    const idx = linkTokens.length;
    linkTokens.push(markup);
    return `\u0000LNK${idx}\u0000`;
  };

  // 1) Single-pass HTML-escape while extracting backslash-escaped punctuation and single- or
  //    multi-backtick code spans in O(n) via pre-indexed backtick runs.
  const backtickRuns = indexBacktickRuns(clean);
  const backtickCursor = new Map<number, number>();
  let tokenized = "";
  let chunkStart = 0;
  let idx = 0;
  while (idx < clean.length) {
    const ch = clean[idx];
    if (ch === "\\" && idx + 1 < clean.length && ASCII_PUNCT_RE.test(clean[idx + 1])) {
      tokenized += escapeHtml(clean.slice(chunkStart, idx));
      tokenized += protectInline(escapeHtml(clean[idx + 1]), true);
      idx += 2;
      chunkStart = idx;
      continue;
    }
    if (backtickRuns !== null && ch === "`") {
      let runEnd = idx;
      while (runEnd < clean.length && clean[runEnd] === "`") {
        runEnd += 1;
      }
      const runLen = runEnd - idx;
      const positions = backtickRuns.get(runLen);
      if (positions) {
        let cursor = backtickCursor.get(runLen) ?? 0;
        while (cursor < positions.length && positions[cursor] <= idx) {
          cursor += 1;
        }
        backtickCursor.set(runLen, cursor);
        if (cursor < positions.length) {
          const close = positions[cursor];
          tokenized += escapeHtml(clean.slice(chunkStart, idx));
          tokenized += protectInline(
            `<code>${escapeHtml(clean.slice(runEnd, close))}</code>`,
            false,
          );
          idx = close + runLen;
          chunkStart = idx;
          continue;
        }
      }
      idx = runEnd;
      continue;
    }
    idx += 1;
  }
  tokenized += escapeHtml(clean.slice(chunkStart));

  // 2) Safe Markdown links [label](https://...) — expand CommonMark backslash-escaped punctuation
  //    in URLs while keeping code-span sentinels intact so backtick code spans stay rejected.
  let out = replaceMarkdownLinks(tokenized, (label: string, rawUrl: string) => {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL sentinel for protected inline escape placeholders
    const expandedUrl = rawUrl.replace(/\u0000TOK(\d+)\u0000/g, (match: string, idxStr: string) => {
      const token = inlineTokens[Number(idxStr)];
      return token?.isEscape ? token.markup : match;
    });
    const unescapedUrl = unescapeHtml(expandedUrl);
    if (!isSafeHttpUrl(unescapedUrl)) {
      return label;
    }
    const safeHref = escapeHtml(unescapedUrl).replace(/\(/g, "%28").replace(/\)/g, "%29");
    return protectLink(
      `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${formatEmphasis(label)}</a>`,
    );
  });

  // 3) Strong (**text** / __text__) and emphasis (*text* / _text_), including nested combinations.
  out = formatEmphasis(out);

  // 4) Restore links before inline tokens so code spans and escaped chars inside link labels
  //    expand cleanly, while preventing recursive placeholder expansion.
  if (linkTokens.length > 0) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL sentinel for protected link placeholders
    out = out.replace(/\u0000LNK(\d+)\u0000/g, (_m: string, idxStr: string) => {
      return linkTokens[Number(idxStr)];
    });
  }
  if (inlineTokens.length > 0) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL sentinel for protected inline code/escape placeholders
    out = out.replace(/\u0000TOK(\d+)\u0000/g, (_m: string, idxStr: string) => {
      return inlineTokens[Number(idxStr)].markup;
    });
  }
  return out;
}

function parseFenceOpen(trimmed: string): { char: "`" | "~"; len: number } | null {
  const ch = trimmed[0];
  if (ch !== "`" && ch !== "~") return null;
  let len = 0;
  while (len < trimmed.length && trimmed[len] === ch) {
    len += 1;
  }
  if (len < 3) return null;
  // CommonMark: backtick fence info strings cannot contain backticks (keeps ```x``` inline).
  if (ch === "`" && trimmed.indexOf("`", len) !== -1) return null;
  return { char: ch, len };
}

function isFenceClose(trimmed: string, fenceChar: "`" | "~", minLen: number): boolean {
  if (trimmed.length < minLen) return false;
  for (let k = 0; k < trimmed.length; k += 1) {
    if (trimmed[k] !== fenceChar) return false;
  }
  return true;
}

function parseHeading(trimmed: string): { level: number; text: string } | null {
  const match = /^(#{1,6})\s+(.+)$/.exec(trimmed);
  if (!match) return null;
  let content = match[2];
  // Walk backwards in O(n) rather than regex `\s*#*$` (which backtracks quadratically on spaces/`#`).
  // Only strip closing `#` run when preceded by whitespace so titles like `C#` stay intact.
  let end = content.length;
  while (end > 0 && content[end - 1] === "#") {
    end -= 1;
  }
  if (end < content.length && end > 0 && /\s/.test(content[end - 1])) {
    content = content.slice(0, end).trimEnd();
  }
  return { level: match[1].length, text: content };
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  // Strip a trailing pipe delimiter only when it is not backslash-escaped (e.g. `a \|`).
  if (trimmed.endsWith("|")) {
    let slashes = 0;
    for (let k = trimmed.length - 2; k >= 0 && trimmed[k] === "\\"; k -= 1) {
      slashes += 1;
    }
    if (slashes % 2 === 0) {
      trimmed = trimmed.slice(0, -1);
    }
  }
  const cells: string[] = [];
  let start = 0;
  let backslashes = 0;
  for (let k = 0; k < trimmed.length; k += 1) {
    const ch = trimmed[k];
    if (ch === "\\") {
      backslashes += 1;
      continue;
    }
    if (ch === "|" && backslashes % 2 === 0) {
      cells.push(trimmed.slice(start, k).trim());
      start = k + 1;
    }
    backslashes = 0;
  }
  cells.push(trimmed.slice(start).trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return (
    cells.length >= 2 &&
    cells.length <= MAX_TABLE_COLUMNS &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell))
  );
}

function isTableStart(lines: readonly string[], idx: number): boolean {
  if (idx + 1 >= lines.length || !lines[idx].includes("|") || !lines[idx + 1].includes("-")) {
    return false;
  }
  const headerCols = splitTableRow(lines[idx]).length;
  return headerCols >= 2 && headerCols <= MAX_TABLE_COLUMNS && isTableSeparator(lines[idx + 1]);
}

function isBlockStart(lines: readonly string[], idx: number): boolean {
  const trimmed = lines[idx].trim();
  return (
    parseFenceOpen(trimmed) !== null ||
    HR_RE.test(trimmed) ||
    parseHeading(trimmed) !== null ||
    isTableStart(lines, idx) ||
    BLOCKQUOTE_RE.test(trimmed) ||
    UL_ITEM_RE.test(trimmed) ||
    OL_ITEM_RE.test(trimmed)
  );
}

function normalizeMarkdownInput(raw: string): string {
  return String(raw || "")
    .split("\u0000")
    .join("")
    .replace(/\r\n?/g, "\n")
    .trim();
}

export function renderSafeInlineMarkdownHtml(raw: string): string {
  const normalized = normalizeMarkdownInput(raw);
  if (!normalized) return "";
  return normalized
    .split("\n")
    .map((line) => renderInline(line))
    .join("<br>");
}

export function renderSafeMarkdownHtml(raw: string): string {
  const normalized = normalizeMarkdownInput(raw);
  if (!normalized) return "";

  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fence = parseFenceOpen(trimmed);
    if (fence) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !isFenceClose(lines[i].trim(), fence.char, fence.len)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(`<pre class="ai-md-code"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(trimmed)) {
      blocks.push("<hr>");
      i += 1;
      continue;
    }

    // ATX headings (# .. ######) -> clamped to h3/h4 to preserve card heading hierarchy
    const heading = parseHeading(trimmed);
    if (heading) {
      const tag = heading.level <= 2 ? "h3" : "h4";
      blocks.push(`<${tag}>${renderInline(heading.text)}</${tag}>`);
      i += 1;
      continue;
    }

    // Pipe table (header + separator + 0..N rows)
    if (isTableStart(lines, i)) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers
        .map((cell) => `<th>${renderInline(cell)}</th>`)
        .join("")}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows
            .map(
              (row) =>
                `<tr>${headers
                  .map((_, colIdx) => `<td>${renderInline(row[colIdx] ?? "")}</td>`)
                  .join("")}</tr>`,
            )
            .join("")}</tbody>`
        : "";
      blocks.push(`<div class="ai-md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_RE.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(BLOCKQUOTE_RE, ""));
        i += 1;
      }
      blocks.push(
        `<blockquote>${quoteLines.map((q) => renderInline(q)).join("<br>")}</blockquote>`,
      );
      continue;
    }

    // Unordered list
    if (UL_ITEM_RE.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && UL_ITEM_RE.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(UL_ITEM_RE, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (OL_ITEM_RE.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && OL_ITEM_RE.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(OL_ITEM_RE, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Plain paragraph: line `i` is guaranteed non-empty and not a block start, so always
    // consume it first (guaranteeing loop progress) and absorb consecutive plain lines.
    const paraLines: string[] = [renderInline(trimmed)];
    i += 1;
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines, i)) {
      paraLines.push(renderInline(lines[i].trim()));
      i += 1;
    }
    blocks.push(`<p>${paraLines.join("<br>")}</p>`);
  }

  return blocks.join("\n");
}
