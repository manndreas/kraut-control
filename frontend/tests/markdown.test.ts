import assert from "node:assert/strict";
import { test } from "vitest";

import { renderSafeMarkdownHtml } from "../src/field_guide/markdown.ts";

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
