/**
 * Zero-dependency, strictly XSS-safe Markdown-to-HTML renderer shared by
 * AI Grow Check and the Grow Journal card.
 *
 * Security invariant: all untrusted text is HTML-escaped via ``escapeHtml()``
 * BEFORE any inline formatting tags are introduced. Raw HTML tags in input are
 * rendered as harmless literal text, and only ``http://`` / ``https://`` URLs
 * are allowed in Markdown links.
 */

// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly forbid ASCII control chars including NUL in URLs
const SAFE_URL_RE = /^https?:\/\/[^\s<>"'\u0000-\u001f\u007f]+$/i;

/** Return true only for well-formed `http://` or `https://` URLs with no whitespace, quotes, or control chars. */
export function isSafeHttpUrl(url: string | null | undefined): boolean {
  return typeof url === "string" && SAFE_URL_RE.test(url.trim());
}

function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInline(raw: string): string {
  // Strip NUL bytes first so user/AI input can never forge internal placeholder sentinels.
  const escaped = escapeHtml(raw.split("\u0000").join(""));
  const codeTokens: string[] = [];
  const linkTokens: string[] = [];
  const protectCode = (markup: string): string => {
    const idx = codeTokens.length;
    codeTokens.push(markup);
    return `\u0000COD${idx}\u0000`;
  };
  const protectLink = (markup: string): string => {
    const idx = linkTokens.length;
    linkTokens.push(markup);
    return `\u0000LNK${idx}\u0000`;
  };

  // 1) Extract inline code spans first so markdown delimiters inside code stay literal.
  const withCodePlaceholders = escaped.replace(/`([^`\n]+)`/g, (_m: string, inner: string) =>
    protectCode(`<code>${inner}</code>`),
  );

  // 2) Safe Markdown links [label](https://...) — reject javascript:/data:/control-char schemes
  //    (including any URL containing code placeholders) and protect href before bold/italic.
  let out = withCodePlaceholders.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_m: string, label: string, rawUrl: string) => {
      // Input was pre-escaped; decode entities before URL validation so encoded quotes cannot
      // bypass SAFE_URL_RE, then re-escape for safe href attribute interpolation.
      const unescapedUrl = rawUrl
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">");
      if (!SAFE_URL_RE.test(unescapedUrl)) {
        return label;
      }
      const safeHref = escapeHtml(unescapedUrl);
      const formattedLabel = label
        .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
        .replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
        .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
      return protectLink(
        `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${formattedLabel}</a>`,
      );
    },
  );

  // 3) Strong (**text** or __text__) then emphasis (*text*).
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

  // 4) Restore links before code so inline code inside link labels expands, while preventing
  //    recursive placeholder expansion (code was extracted first and never contains LNK tokens).
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL sentinel for protected link placeholders
  out = out.replace(/\u0000LNK(\d+)\u0000/g, (_m: string, idxStr: string) => {
    const idx = Number(idxStr);
    return linkTokens[idx] ?? "";
  });
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL sentinel for protected code placeholders
  out = out.replace(/\u0000COD(\d+)\u0000/g, (_m: string, idxStr: string) => {
    const idx = Number(idxStr);
    return codeTokens[idx] ?? "";
  });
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

export function renderSafeInlineMarkdownHtml(raw: string): string {
  const normalized = String(raw || "")
    .split("\u0000")
    .join("")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!normalized) return "";
  return normalized
    .split("\n")
    .map((line) => renderInline(line))
    .join("<br>");
}

export function renderSafeMarkdownHtml(raw: string): string {
  const normalized = String(raw || "")
    .split("\u0000")
    .join("")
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
      blocks.push(`<pre class="ai-md-code"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push("<hr>");
      i += 1;
      continue;
    }

    // ATX headings (# .. ######) -> clamped to h3/h4 to preserve card heading hierarchy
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
