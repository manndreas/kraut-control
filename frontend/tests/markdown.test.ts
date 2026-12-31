import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { renderSafeInlineMarkdownHtml, renderSafeMarkdownHtml } from "../src/markdown.ts";

const ALLOWED_TAGS = new Set([
  "a",
  "blockquote",
  "br",
  "code",
  "div",
  "em",
  "h3",
  "h4",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
]);

// Parse rendered HTML into a real inert DOM tree so attribute breakouts or stray
// tags are caught even if a substring assertion would overlook them.
function assertSafeDom(html: string, expectedAnchorHrefs?: readonly string[]): void {
  const template = document.createElement("template");
  template.innerHTML = html;
  const actualHrefs: string[] = [];

  for (const el of template.content.querySelectorAll("*")) {
    const tag = el.tagName.toLowerCase();
    assert.ok(ALLOWED_TAGS.has(tag), `Disallowed element <${tag}> in rendered HTML: ${html}`);

    const attrNames = [...el.attributes].map((attr) => attr.name.toLowerCase()).sort();
    for (const name of attrNames) {
      assert.ok(!name.startsWith("on"), `Event handler attribute "${name}" on <${tag}>: ${html}`);
    }

    if (tag === "a") {
      assert.deepEqual(attrNames, ["href", "rel", "target"]);
      assert.equal(el.getAttribute("target"), "_blank");
      assert.equal(el.getAttribute("rel"), "noopener noreferrer");
      const href = el.getAttribute("href") ?? "";
      assert.match(href, /^https?:\/\//i, `Unsafe anchor href "${href}" in: ${html}`);
      actualHrefs.push(href);
    } else if (tag === "pre") {
      assert.deepEqual(attrNames, ["class"]);
      assert.equal(el.getAttribute("class"), "ai-md-code");
    } else if (tag === "div") {
      assert.deepEqual(attrNames, ["class"]);
      assert.equal(el.getAttribute("class"), "ai-md-table-wrap");
    } else {
      assert.deepEqual(attrNames, [], `Unexpected attributes on <${tag}>: ${attrNames.join(", ")}`);
    }
  }

  if (expectedAnchorHrefs !== undefined) {
    assert.deepEqual(actualHrefs, [...expectedAnchorHrefs]);
  }
}

describe("renderSafeMarkdownHtml block and inline rendering", () => {
  test("renders headings, lists, formatting, code, quotes, tables, links, and rules", () => {
    const md = [
      "### Climate Overview",
      "",
      "Live **Leaf VPD** is `1.25 kPa` with *stable* airflow and `a*b*c` inline code.",
      "",
      "- **Temp:** 25.4 °C",
      "- **RH:** 54.0%",
      "",
      "1. Check runoff EC",
      "2. Inspect colas",
      "",
      "> Pre-Dark Purge keeps night RH below 55%.",
      "",
      "| Metric | Live | Target |",
      "| --- | --- | --- |",
      "| VPD | **1.25** | 1.2–1.6 |",
      "",
      "```",
      "const x = a < b && c > d;",
      "```",
      "",
      "See [KrautControl Docs](https://github.com/manndreas/kraut-control).",
      "",
      "---",
    ].join("\n");

    const html = renderSafeMarkdownHtml(md);
    assert.equal(
      html,
      [
        "<h4>Climate Overview</h4>",
        "<p>Live <strong>Leaf VPD</strong> is <code>1.25 kPa</code> with <em>stable</em> airflow and <code>a*b*c</code> inline code.</p>",
        "<ul><li><strong>Temp:</strong> 25.4 °C</li><li><strong>RH:</strong> 54.0%</li></ul>",
        "<ol><li>Check runoff EC</li><li>Inspect colas</li></ol>",
        "<blockquote>Pre-Dark Purge keeps night RH below 55%.</blockquote>",
        '<div class="ai-md-table-wrap"><table><thead><tr><th>Metric</th><th>Live</th><th>Target</th></tr></thead><tbody><tr><td>VPD</td><td><strong>1.25</strong></td><td>1.2–1.6</td></tr></tbody></table></div>',
        '<pre class="ai-md-code"><code>const x = a &lt; b &amp;&amp; c &gt; d;</code></pre>',
        '<p>See <a href="https://github.com/manndreas/kraut-control" target="_blank" rel="noopener noreferrer">KrautControl Docs</a>.</p>',
        "<hr>",
      ].join("\n"),
    );
    assertSafeDom(html, ["https://github.com/manndreas/kraut-control"]);
  });

  test("returns empty string for empty, whitespace-only, and NUL-only inputs", () => {
    for (const empty of ["", "   ", "\r\n\t ", "\u0000\u0000", " \u0000 \n "]) {
      assert.equal(renderSafeMarkdownHtml(empty), "");
      assert.equal(renderSafeInlineMarkdownHtml(empty), "");
    }
  });

  test("clamps ATX heading levels 1-6 to h3/h4, strips closing hashes, and normalizes CRLF", () => {
    const md = [
      "# Heading One",
      "## Heading Two ##",
      "### Heading *Three*",
      "#### Heading Four",
      "##### Heading Five",
      "###### Heading Six ###",
    ].join("\r\n");

    assert.equal(
      renderSafeMarkdownHtml(md),
      [
        "<h3>Heading One</h3>",
        "<h3>Heading Two</h3>",
        "<h4>Heading <em>Three</em></h4>",
        "<h4>Heading Four</h4>",
        "<h4>Heading Five</h4>",
        "<h4>Heading Six</h4>",
      ].join("\n"),
    );
  });

  test("renders horizontal rules, list markers, blockquotes, and adjacent list transitions", () => {
    const md = [
      "***",
      "___",
      "---",
      "",
      "- Dash bullet",
      "* Star bullet",
      "• Dot bullet",
      "1) Paren item one",
      "2) Paren item two",
      "10. Multi-digit item",
      "",
      ">Quote line 1",
      "> Quote line 2",
    ].join("\r\n");

    assert.equal(
      renderSafeMarkdownHtml(md),
      [
        "<hr>",
        "<hr>",
        "<hr>",
        "<ul><li>Dash bullet</li><li>Star bullet</li><li>Dot bullet</li></ul>",
        "<ol><li>Paren item one</li><li>Paren item two</li><li>Multi-digit item</li></ol>",
        "<blockquote>Quote line 1<br>Quote line 2</blockquote>",
      ].join("\n"),
    );
  });

  test("handles header-only, short, and overwide tables plus pipe-in-paragraph fallbacks", () => {
    const md = [
      "| Header A | Header B | Header C |",
      "| :--- | :---: | ---: |",
      "",
      "| Col 1 | Col 2 | Col 3 |",
      "| ---- | --- | --- |",
      "| Only one |",
      "| One | Two | Three | Extra dropped |",
      "",
      "Paragraph line one",
      "Paragraph line two with a | pipe",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "Paragraph ending with pipe | at EOF",
    ].join("\r\n");

    assert.equal(
      renderSafeMarkdownHtml(md),
      [
        '<div class="ai-md-table-wrap"><table><thead><tr><th>Header A</th><th>Header B</th><th>Header C</th></tr></thead></table></div>',
        '<div class="ai-md-table-wrap"><table><thead><tr><th>Col 1</th><th>Col 2</th><th>Col 3</th></tr></thead><tbody><tr><td>Only one</td><td></td><td></td></tr><tr><td>One</td><td>Two</td><td>Three</td></tr></tbody></table></div>',
        "<p>Paragraph line one<br>Paragraph line two with a | pipe</p>",
        '<div class="ai-md-table-wrap"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>',
        "<p>Paragraph ending with pipe | at EOF</p>",
      ].join("\n"),
    );

    const singleColPipe = renderSafeMarkdownHtml("| OnlyOne |\n| --- |\n| val |");
    assert.equal(singleColPipe, "<p>| OnlyOne |<br>| --- |<br>| val |</p>");
  });

  test("handles unclosed, empty, indented, and longer-closing fenced code blocks", () => {
    assert.equal(
      renderSafeMarkdownHtml("```ts\nconst a = 1;"),
      '<pre class="ai-md-code"><code>const a = 1;</code></pre>',
    );
    assert.equal(renderSafeMarkdownHtml("```\n```"), '<pre class="ai-md-code"><code></code></pre>');
    assert.equal(
      renderSafeMarkdownHtml("```ts\n  const a = 1;\n    const b = 2;\n````"),
      '<pre class="ai-md-code"><code>  const a = 1;\n    const b = 2;</code></pre>',
    );
  });

  test("preserves emphasis markers in URLs and renders formatted inline labels", () => {
    const emphasisInUrl = renderSafeMarkdownHtml(
      "[API Docs](https://example.com/_seg_/a__b__c/*star*/**bold**/path?x=1&y=2)",
    );
    assert.equal(
      emphasisInUrl,
      '<p><a href="https://example.com/_seg_/a__b__c/*star*/**bold**/path?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">API Docs</a></p>',
    );
    assertSafeDom(emphasisInUrl, [
      "https://example.com/_seg_/a__b__c/*star*/**bold**/path?x=1&y=2",
    ]);

    const formattedLabel = renderSafeMarkdownHtml(
      "Link with [**bold** and __more__ and *italic* and `code`](http://example.com/a?x=1&y=2).",
    );
    assert.equal(
      formattedLabel,
      '<p>Link with <a href="http://example.com/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer"><strong>bold</strong> and <strong>more</strong> and <em>italic</em> and <code>code</code></a>.</p>',
    );
    assertSafeDom(formattedLabel, ["http://example.com/a?x=1&y=2"]);

    const rejectedLinks = renderSafeMarkdownHtml(
      "Invalid URL [**keep** label](ftp://example.com/file) and [`relative`](/local/path).",
    );
    assert.equal(
      rejectedLinks,
      "<p>Invalid URL <strong>keep</strong> label and <code>relative</code>.</p>",
    );
    assertSafeDom(rejectedLinks, []);
  });
});

describe("renderSafeMarkdownHtml XSS and sentinel hardening", () => {
  test("neutralizes raw HTML and unsafe URL schemes across paragraphs and block elements", () => {
    const malicious = [
      '<script>alert("xss")</script>',
      '<img src=x onerror="alert(1)">',
      '<svg onload="alert(2)"></svg>',
      "[Click me](javascript:alert(3))",
      "[Data link](data:text/html,<script>alert(4)</script>)",
      "__bold__ with `<b>escaped</b>`",
      "# <script>alert(5)</script> **Title**",
      "> <iframe src='https://evil.example'></iframe>",
      '- <svg onload="alert(6)">',
      "| <img src=x> | <script>y</script> |\n| --- | --- |\n| <a href=x> | 'quoted' |",
      "[<img src=x onerror=alert(7)> **safe**](https://example.com)",
      "[<svg onload=alert(8)> **blocked**](javascript:alert(9))",
    ].join("\n\n");

    const html = renderSafeMarkdownHtml(malicious);
    assert.equal(
      html,
      [
        "<p>&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;</p>",
        "<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>",
        "<p>&lt;svg onload=&quot;alert(2)&quot;&gt;&lt;/svg&gt;</p>",
        "<p>Click me</p>",
        "<p>Data link</p>",
        "<p><strong>bold</strong> with <code>&lt;b&gt;escaped&lt;/b&gt;</code></p>",
        "<h3>&lt;script&gt;alert(5)&lt;/script&gt; <strong>Title</strong></h3>",
        "<blockquote>&lt;iframe src=&#39;https://evil.example&#39;&gt;&lt;/iframe&gt;</blockquote>",
        "<ul><li>&lt;svg onload=&quot;alert(6)&quot;&gt;</li></ul>",
        '<div class="ai-md-table-wrap"><table><thead><tr><th>&lt;img src=x&gt;</th><th>&lt;script&gt;y&lt;/script&gt;</th></tr></thead><tbody><tr><td>&lt;a href=x&gt;</td><td>&#39;quoted&#39;</td></tr></tbody></table></div>',
        '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer">&lt;img src=x onerror=alert(7)&gt; <strong>safe</strong></a></p>',
        "<p>&lt;svg onload=alert(8)&gt; <strong>blocked</strong></p>",
      ].join("\n"),
    );
    assertSafeDom(html, ["https://example.com"]);
  });

  test("blocks NUL-sentinel forgery across TOK, LNK, and STR placeholders and rejects backticks in URLs", () => {
    const sentinelAttack =
      "[a](https://a.de/onclick=alert(1)//) [b](https://b.de/\u0000TOK0\u0000) [c](https://c.de/\u0000LNK0\u0000) [d](https://d.de/\u0000STR0\u0000)";
    const html = renderSafeMarkdownHtml(sentinelAttack);
    assert.equal(
      html,
      [
        '<p><a href="https://a.de/onclick=alert%281%29//" target="_blank" rel="noopener noreferrer">a</a>',
        '<a href="https://b.de/TOK0" target="_blank" rel="noopener noreferrer">b</a>',
        '<a href="https://c.de/LNK0" target="_blank" rel="noopener noreferrer">c</a>',
        '<a href="https://d.de/STR0" target="_blank" rel="noopener noreferrer">d</a></p>',
      ].join(" "),
    );
    assertSafeDom(html, [
      "https://a.de/onclick=alert%281%29//",
      "https://b.de/TOK0",
      "https://c.de/LNK0",
      "https://d.de/STR0",
    ]);

    // Backticks inside URLs must never inject <code> inside href="..."
    const attrBreakoutInUrl = renderSafeMarkdownHtml(
      '[click](https://example.com/`" onclick="alert(1)`)',
    );
    assert.equal(attrBreakoutInUrl, "<p>click</p>");
    assertSafeDom(attrBreakoutInUrl, []);

    const benignCodeInUrl = renderSafeMarkdownHtml("[click](https://example.com/`code`)");
    assert.equal(benignCodeInUrl, "<p>click</p>");
    assertSafeDom(benignCodeInUrl, []);

    // Forged TOK, LNK, and STR sentinels in plain text, inline code, and inline-only mode stay literal
    const forgedAll = renderSafeMarkdownHtml(
      "**bold** \u0000STR0\u0000 `code` \u0000TOK0\u0000 [safe](https://example.com) `\u0000LNK0\u0000` \u0000TOK99\u0000",
    );
    assert.equal(
      forgedAll,
      '<p><strong>bold</strong> STR0 <code>code</code> TOK0 <a href="https://example.com" target="_blank" rel="noopener noreferrer">safe</a> <code>LNK0</code> TOK99</p>',
    );
    assertSafeDom(forgedAll, ["https://example.com"]);

    assert.equal(
      renderSafeInlineMarkdownHtml("**bold** \u0000STR0\u0000 \u0000TOK0\u0000 \u0000LNK0\u0000"),
      "<strong>bold</strong> STR0 TOK0 LNK0",
    );
  });

  test("caps pipe-table column count to prevent quadratic DOM amplification DoS", () => {
    // Adversarial ~8 KB payload: 650-column header + 2-col separator + 2,000 tiny pipe rows.
    const adversarialHeader = `|${"a|".repeat(650)}`;
    const adversarialSep = "| --- | --- |";
    const adversarialRows = "|\n".repeat(2_000);
    const adversarialPayload = `${adversarialHeader}\n${adversarialSep}\n${adversarialRows}`;

    const started = performance.now();
    const adversarialHtml = renderSafeMarkdownHtml(adversarialPayload);
    const elapsedMs = performance.now() - started;

    assert.ok(elapsedMs < 2500, `Pipe-table DoS took too long: ${elapsedMs.toFixed(1)} ms`);
    assert.ok(
      adversarialHtml.length < 100_000,
      `Output grew non-linearly: ${adversarialHtml.length} chars`,
    );
    assert.ok(!adversarialHtml.includes("<table"));
    assert.ok(!adversarialHtml.includes("<td"));
    assert.ok(adversarialHtml.startsWith("<p>"));

    // Boundary: 32 columns is allowed as a table; 33 columns falls back to plain paragraph.
    const makeTable = (cols: number): string => {
      const hdr = `| ${Array.from({ length: cols }, (_, i) => `C${i}`).join(" | ")} |`;
      const sep = `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`;
      const row = `| ${Array.from({ length: cols }, (_, i) => `${i}`).join(" | ")} |`;
      return `${hdr}\n${sep}\n${row}`;
    };
    const ok32 = renderSafeMarkdownHtml(makeTable(32));
    assert.ok(ok32.includes("<table>"));
    assert.equal((ok32.match(/<td>/g) ?? []).length, 32);
    assertSafeDom(ok32, []);

    const over33 = renderSafeMarkdownHtml(makeTable(33));
    assert.ok(!over33.includes("<table"));
    assert.ok(!over33.includes("<td"));
    assert.ok(over33.startsWith("<p>"));
  });

  test("renders valid CommonMark backslash-escaped punctuation inside safe link URLs", () => {
    const md = [
      "Read [Guide](https://example.com/leaf\\_vpd)",
      "and [Wiki](https://en.wikipedia.org/wiki/Cannabis\\_\\(drug\\))",
      "and [Query](https://example.com/?a=1\\&b=2)",
      "and [Unbalanced](https://example.com/a\\)b).",
    ].join(" ");
    const html = renderSafeMarkdownHtml(md);
    assert.equal(
      html,
      [
        '<p>Read <a href="https://example.com/leaf_vpd" target="_blank" rel="noopener noreferrer">Guide</a>',
        'and <a href="https://en.wikipedia.org/wiki/Cannabis_%28drug%29" target="_blank" rel="noopener noreferrer">Wiki</a>',
        'and <a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Query</a>',
        'and <a href="https://example.com/a%29b" target="_blank" rel="noopener noreferrer">Unbalanced</a>.</p>',
      ].join(" "),
    );
    assertSafeDom(html, [
      "https://example.com/leaf_vpd",
      "https://en.wikipedia.org/wiki/Cannabis_%28drug%29",
      "https://example.com/?a=1&b=2",
      "https://example.com/a%29b",
    ]);
  });
});
