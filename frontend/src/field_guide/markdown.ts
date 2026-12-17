/**
 * Zero-dependency, strictly XSS-safe Markdown-to-HTML renderer for AI Grow Check.
 *
 * Security invariant: all untrusted text is HTML-escaped via ``esc()`` BEFORE any
 * inline formatting tags are introduced. Raw HTML tags in input are rendered as
 * harmless literal text, and only ``http://`` / ``https://`` URLs are allowed in
 * Markdown links.
 */

import { esc } from "./live.ts";

const SAFE_URL_RE = /^https?:\/\/[^\s<>"']+$/i;

function renderInline(raw: string): string {
  const escaped = esc(raw);
  const protectedTokens: string[] = [];
  const protect = (markup: string): string => {
    const idx = protectedTokens.length;
    protectedTokens.push(markup);
    return `\u0000TOK${idx}\u0000`;
  };

  // 1) Extract inline code spans first so markdown delimiters inside code stay literal.
  const withCodePlaceholders = escaped.replace(/`([^`\n]+)`/g, (_m: string, inner: string) =>
    protect(`<code>${inner}</code>`),
  );

  // 2) Safe Markdown links [label](https://...) — reject javascript:/data: schemes
  //    and placeholder-protect href attributes before bold/italic regexes run.
  let out = withCodePlaceholders.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_m: string, label: string, rawUrl: string) => {
      const unescapedUrl = rawUrl
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
      if (!SAFE_URL_RE.test(unescapedUrl)) {
        return label;
      }
      const safeHref = esc(unescapedUrl);
      const formattedLabel = label
        .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
        .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
      return protect(
        `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${formattedLabel}</a>`,
      );
    },
  );

  // 3) Strong (**text** or __text__) then emphasis (*text*).
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

  // 4) Restore protected code and link tokens (links may contain code placeholders).
  for (let pass = 0; pass < 2; pass += 1) {
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL sentinel for protected markdown placeholders
    out = out.replace(/\u0000TOK(\d+)\u0000/g, (_m: string, idxStr: string) => {
      const idx = Number(idxStr);
      return protectedTokens[idx] ?? "";
    });
  }
  return out;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

export function renderSafeMarkdownHtml(raw: string): string {
  const normalized = String(raw || "")
    .replace(/\r\n?/g, "\n")
    .trim();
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

    // Fenced code block
    if (/^```/.test(trimmed)) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(`<pre class="ai-md-code"><code>${esc(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push("<hr>");
      i += 1;
      continue;
    }

    // ATX headings (# .. ####) -> mapped to h3/h4 inside the card hierarchy
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const tag = level <= 2 ? "h3" : "h4";
      blocks.push(`<${tag}>${renderInline(headingMatch[2])}</${tag}>`);
      i += 1;
      continue;
    }

    // Pipe table (header + separator + 0..N rows)
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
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
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        `<blockquote>${quoteLines.map((q) => renderInline(q)).join("<br>")}</blockquote>`,
      );
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^[-*•]\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInline(lines[i].trim().replace(/^\d+[.)]\s+/, ""))}</li>`);
        i += 1;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Plain paragraph (collect consecutive non-block lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(lines[i].trim())
    ) {
      if (lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        break;
      }
      paraLines.push(renderInline(lines[i].trim()));
      i += 1;
    }
    if (paraLines.length) {
      blocks.push(`<p>${paraLines.join("<br>")}</p>`);
    }
  }

  return blocks.join("\n");
}
