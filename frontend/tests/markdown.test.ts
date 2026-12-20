import assert from "node:assert/strict";
import { test } from "vitest";

import { renderSafeMarkdownHtml } from "../src/cards/field_guide/markdown.ts";

test("renderSafeMarkdownHtml renders headings, lists, formatting, code, quotes, and tables", () => {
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
  assert.ok(html.includes("<h4>Climate Overview</h4>"));
  assert.ok(html.includes("<strong>Leaf VPD</strong>"));
  assert.ok(html.includes("<code>1.25 kPa</code>"));
  assert.ok(html.includes("<em>stable</em>"));
  assert.ok(html.includes("<code>a*b*c</code>"));
  assert.ok(html.includes("<ul><li><strong>Temp:</strong> 25.4 °C</li>"));
  assert.ok(html.includes("<ol><li>Check runoff EC</li><li>Inspect colas</li></ol>"));
  assert.ok(html.includes("<blockquote>Pre-Dark Purge keeps night RH below 55%.</blockquote>"));
  assert.ok(
    html.includes("<table><thead><tr><th>Metric</th><th>Live</th><th>Target</th></tr></thead>"),
  );
  assert.ok(html.includes("<td><strong>1.25</strong></td>"));
  assert.ok(
    html.includes(
      '<pre class="ai-md-code"><code>const x = a &lt; b &amp;&amp; c &gt; d;</code></pre>',
    ),
  );
  assert.ok(
    html.includes(
      '<a href="https://github.com/manndreas/kraut-control" target="_blank" rel="noopener noreferrer">KrautControl Docs</a>',
    ),
  );
  assert.ok(html.includes("<hr>"));
});

test("renderSafeMarkdownHtml neutralizes raw HTML and unsafe URL schemes against XSS", () => {
  const malicious = [
    '<script>alert("xss")</script>',
    '<img src=x onerror="alert(1)">',
    '<svg onload="alert(2)"></svg>',
    "[Click me](javascript:alert(3))",
    "[Data link](data:text/html,<script>alert(4)</script>)",
    "__bold__ with `<b>escaped</b>`",
  ].join("\n\n");

  const html = renderSafeMarkdownHtml(malicious);
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img "));
  assert.ok(!html.includes("<svg "));
  assert.ok(!html.includes("javascript:"));
  assert.ok(!html.includes("data:text/html"));
  assert.ok(html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(html.includes("Click me"));
  assert.ok(html.includes("<strong>bold</strong>"));
  assert.ok(html.includes("<code>&lt;b&gt;escaped&lt;/b&gt;</code>"));
  assert.equal(renderSafeMarkdownHtml("   "), "");
});

test("renderSafeMarkdownHtml preserves URLs containing __ and * inside href", () => {
  const md = "[API Docs](https://example.com/a__b__c/*star*/path?x=1&y=2)";
  const html = renderSafeMarkdownHtml(md);
  assert.ok(
    html.includes('href="https://example.com/a__b__c/*star*/path?x=1&amp;y=2"'),
    `Unexpected href in: ${html}`,
  );
  assert.ok(!html.includes("<strong>b</strong>"));
  assert.ok(!html.includes("<em>star</em>"));
});

test("renderSafeMarkdownHtml covers heading levels, inline formatting in links, unclosed fences, and edge tables", () => {
  const md = [
    "# Heading One",
    "## Heading Two ##",
    "#### Heading Four",
    "",
    "Link with [**bold** and __more__ and *italic* and `code`](http://example.com/a?x=1&y=2).",
    "Invalid URL [keep label](ftp://example.com/file) and [relative](/local/path).",
    "Literal sentinel \u0000TOK99\u0000 survives safely.",
    "",
    "***",
    "___",
    "",
    "* Star bullet",
    "• Dot bullet",
    "",
    "1) Paren item one",
    "2) Paren item two",
    "",
    ">Quote line 1",
    "> Quote line 2",
    "",
    "| Header A | Header B | Header C |",
    "| :--- | :---: | ---: |",
    "",
    "| Col 1 | Col 2 | Col 3 |",
    "| --- | --- | --- |",
    "| Only one |",
    "",
    "Paragraph line one",
    "Paragraph line two with a | pipe",
    "| A | B |",
    "| --- | --- |",
    "| 1 | 2 |",
    "",
    "Paragraph ending with pipe | at EOF",
  ].join("\r\n");

  const html = renderSafeMarkdownHtml(md);
  assert.ok(html.includes("<h3>Heading One</h3>"));
  assert.ok(html.includes("<h3>Heading Two</h3>"));
  assert.ok(html.includes("<h4>Heading Four</h4>"));
  assert.ok(
    html.includes(
      '<a href="http://example.com/a?x=1&amp;y=2" target="_blank" rel="noopener noreferrer"><strong>bold</strong> and <strong>more</strong> and <em>italic</em> and <code>code</code></a>',
    ),
  );
  assert.ok(html.includes("Invalid URL keep label and relative."));
  assert.ok(html.includes("<hr>"));
  assert.ok(html.includes("<ul><li>Star bullet</li><li>Dot bullet</li></ul>"));
  assert.ok(html.includes("<ol><li>Paren item one</li><li>Paren item two</li></ol>"));
  assert.ok(html.includes("<blockquote>Quote line 1<br>Quote line 2</blockquote>"));
  assert.ok(
    html.includes(
      "<table><thead><tr><th>Header A</th><th>Header B</th><th>Header C</th></tr></thead></table>",
    ),
  );
  assert.ok(html.includes("<tbody><tr><td>Only one</td><td></td><td></td></tr></tbody>"));
  assert.ok(html.includes("<p>Paragraph line one<br>Paragraph line two with a | pipe</p>"));
  assert.ok(
    html.includes(
      "<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>",
    ),
  );
  assert.ok(html.includes("<p>Paragraph ending with pipe | at EOF</p>"));

  const unclosedFence = renderSafeMarkdownHtml("```ts\nconst a = 1;");
  assert.equal(unclosedFence, '<pre class="ai-md-code"><code>const a = 1;</code></pre>');

  const singleColPipe = renderSafeMarkdownHtml("| OnlyOne |\n| --- |\n| val |");
  assert.ok(singleColPipe.startsWith("<p>"));

  assert.equal(renderSafeMarkdownHtml(""), "");
});

test("renderSafeMarkdownHtml blocks NUL-sentinel injection and backticks inside URLs (R14-01)", () => {
  const sentinelAttack =
    "[a](https://a.de/onclick=alert(1)//) [b](https://b.de/\u0000TOK0\u0000) [c](https://c.de/\u0000LNK0\u0000)";
  const html = renderSafeMarkdownHtml(sentinelAttack);
  assert.ok(!html.includes('onclick=alert(1)//"'), `Unexpected unescaped quote/attr in: ${html}`);
  // Every rendered <a> must have a well-formed href without nested <a tags
  const anchors = [...html.matchAll(/<a [^>]*>/g)].map((m) => m[0]);
  assert.equal(anchors.length, 3);
  for (const tag of anchors) {
    assert.ok(!tag.includes("<a ", 1), `Nested anchor inside tag: ${tag}`);
    assert.ok(!/\sonclick=/i.test(tag), `Executable attribute injected: ${tag}`);
  }

  // Backticks inside URL must not inject <code> inside href="..."
  const codeInUrl = renderSafeMarkdownHtml('[click](https://example.com/`" onclick="alert(1)`)');
  assert.ok(
    !codeInUrl.includes("<a "),
    `Unsafe link with code span should be rejected: ${codeInUrl}`,
  );
  assert.ok(codeInUrl.includes("click"));

  // Code span containing forged link sentinel stays literal
  const forgedInCode = renderSafeMarkdownHtml("[safe](https://example.com) `\u0000LNK0\u0000`");
  assert.ok(forgedInCode.includes("<code>LNK0</code>"), `Unexpected code output: ${forgedInCode}`);
});
