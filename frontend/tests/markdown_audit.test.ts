import assert from "node:assert/strict";
import { describe, test } from "vitest";

import {
  escapeHtml,
  isSafeHttpUrl,
  renderSafeInlineMarkdownHtml,
  renderSafeMarkdownHtml,
} from "../src/markdown.ts";

describe("isSafeHttpUrl security validation", () => {
  test("accepts well-formed http and https URLs including ports, IPv6, parens, and path @", () => {
    const validUrls = [
      "https://example.com",
      "http://homeassistant.local:8123/lovelace",
      "  https://example.com/trimmed  ",
      "  HTTP://EXAMPLE.INVALID/Doc?a=1&b=2#top  ",
      "https://[::1]:8123/api/status",
      "https://example.com/users/foo@bar.com?email=a@b.de#@sec",
      "https://en.wikipedia.org/wiki/Vapor-pressure_deficit_(plant)",
    ];
    for (const url of validUrls) {
      assert.equal(isSafeHttpUrl(url), true, `Expected valid URL to pass: ${url}`);
    }
  });

  test("rejects dangerous schemes, mixed case, control chars, backslashes, credentials, and malformed URLs", () => {
    const unsafeUrls: Array<string | null | undefined> = [
      null,
      undefined,
      "",
      "   ",
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "  javascript:alert(1)",
      "vbscript:msgbox(1)",
      "VbScRiPt:msgbox(1)",
      "data:text/html,<script>alert(1)</script>",
      "DATA:text/html;base64,PHNjcmlwdD4=",
      "file:///etc/passwd",
      "ftp://example.com/file",
      "mailto:grow@example.com",
      "http:example.com",
      "//evil.com/phish",
      "///evil.com/phish",
      "/\\evil.com",
      "https:///evil.com",
      "https:////evil.com",
      "https://\\evil.com",
      "https://example.com\\@evil.com",
      "https://example.com\\path",
      "https://user:pass@evil.com",
      "https://trusted.com@evil.com",
      "https://@evil.com",
      "https://:pass@evil.com",
      "\thttps://example.com",
      "\nhttps://example.com",
      "https://example.com\r\n",
      "\0https://example.com",
      "https://example.com/\tfoo",
      "https://example.com/\nfoo",
      "https://example.com/\rfoo",
      "https://example.com/\0foo",
      "https://example.com/\u007f",
      "https://example.com/\u0085",
      "\u00a0https://example.com",
      "https://example.com/with space",
      'https://example.com/"quote',
      "https://example.com/'single",
      "https://example.com/<tag>",
      "https://example.com/`tick`",
      "https://",
      "https://.",
      "https://..",
      "https://:80",
      "https://?query",
      "https://#hash",
      "http://javascript:alert(1)",
      "https://example.com:99999",
      "https://example.com:abc",
      "https://[invalid",
    ];
    for (const url of unsafeUrls) {
      assert.equal(isSafeHttpUrl(url), false, `Expected unsafe URL to be rejected: ${String(url)}`);
    }
  });
});

describe("escapeHtml and renderSafeInlineMarkdownHtml", () => {
  test("escapes HTML metacharacters and handles nullish and numeric inputs", () => {
    assert.equal(escapeHtml(null), "");
    assert.equal(escapeHtml(undefined), "");
    assert.equal(escapeHtml(0), "0");
    assert.equal(escapeHtml(`& < > " '`), "&amp; &lt; &gt; &quot; &#39;");
  });

  test("normalizes CRLF/CR line breaks, formats inline spans, and blocks XSS", () => {
    assert.equal(renderSafeInlineMarkdownHtml(""), "");
    assert.equal(renderSafeInlineMarkdownHtml("  \r\n\t "), "");
    assert.equal(
      renderSafeInlineMarkdownHtml("Line **one**\r\nLine _two_\rLine `<img src=x>`"),
      "Line <strong>one</strong><br>Line <em>two</em><br>Line <code>&lt;img src=x&gt;</code>",
    );
  });
});

describe("Markdown link XSS protection and parenthesis/bracket handling", () => {
  test("rejects unsafe link schemes, credentials, backslashes, and entity smuggling", () => {
    const vectors = [
      "[js](javascript:alert(1))",
      "[js-mix](JaVaScRiPt:alert(1))",
      "[vbs](vbscript:msgbox(1))",
      "[data](data:text/html,<script>alert(1)</script>)",
      "[file](file:///etc/passwd)",
      "[proto-rel](//evil.com/path)",
      "[slash-bs](/\\evil.com)",
      "[triple](https:///evil.com)",
      "[bs-host](https://example.com\\path)",
      "[bs-at](https://example.com\\@evil.com)",
      "[creds](https://user:pass@evil.com)",
      "[bare-at](https://@evil.com)",
      "[bad-port](http://javascript:alert(1))",
      '[raw-quote](https://example.com/"onclick=alert(1))',
      '[esc-quote](https://example.com/\\"onclick=alert(1))',
      "[esc-js](javascript\\:alert(1))",
      "[esc-bs](https://example.com/\\\\@evil.com)",
      "[esc-lt](https://example.com/\\<script\\>)",
      "[esc-tick](https://example.com/\\`tick\\`)",
      "[code-in-url](https://example.com/`code`)",
      "[entity-js](&#106;avascript:alert(1))",
      "[img-xss](javascript:alert(1))",
    ];
    for (const md of vectors) {
      const html = renderSafeMarkdownHtml(md);
      assert.ok(
        !html.includes("<a "),
        `Unsafe link unexpectedly rendered as anchor: ${md} -> ${html}`,
      );
      assert.ok(!/javascript:|vbscript:|data:text|file:\/\//i.test(html), `Scheme leaked: ${html}`);
    }

    // Markdown image syntax never emits <img> tags
    const imgHtml = renderSafeMarkdownHtml("![tracker](https://example.com/pixel.png)");
    assert.ok(!imgHtml.includes("<img"));
    assert.ok(
      imgHtml.includes(
        '!<a href="https://example.com/pixel.png" target="_blank" rel="noopener noreferrer">tracker</a>',
      ),
    );
  });

  test("handles balanced/nested parentheses, unclosed parens/brackets, and literal HTML entities in URLs", () => {
    const wiki = renderSafeMarkdownHtml(
      "Read ([VPD](https://en.wikipedia.org/wiki/Vapor-pressure_deficit_(plant))) and [deep](https://example.com/a(b(c)d)e).",
    );
    assert.equal(
      wiki,
      '<p>Read (<a href="https://en.wikipedia.org/wiki/Vapor-pressure_deficit_%28plant%29" target="_blank" rel="noopener noreferrer">VPD</a>) and <a href="https://example.com/a%28b%28c%29d%29e" target="_blank" rel="noopener noreferrer">deep</a>.</p>',
    );

    // Literal `&quot;` inside a valid query string is not double-decoded into `"`
    const literalEntity = renderSafeMarkdownHtml("[q](https://example.com/?a=&quot;&b=1)");
    assert.equal(
      literalEntity,
      '<p><a href="https://example.com/?a=&amp;quot;&amp;b=1" target="_blank" rel="noopener noreferrer">q</a></p>',
    );

    // Unclosed paren, empty URL, empty label, stray `)`, nested `[`, and trailing `[` degrade safely
    assert.equal(
      renderSafeMarkdownHtml("[unclosed](https://example.com/a(b)"),
      "<p>[unclosed](https://example.com/a(b)</p>",
    );
    assert.equal(
      renderSafeMarkdownHtml("[empty]() and [](https://example.com)"),
      "<p>[empty]() and [](https://example.com)</p>",
    );
    assert.equal(
      renderSafeMarkdownHtml(") [tag] [outer [inner](https://example.com) trailing [unclosed"),
      '<p>) [tag] [outer <a href="https://example.com" target="_blank" rel="noopener noreferrer">inner</a> trailing [unclosed</p>',
    );
    assert.equal(
      renderSafeMarkdownHtml("[[inner](https://ok.example)](https://outer.example)"),
      '<p>[<a href="https://ok.example" target="_blank" rel="noopener noreferrer">inner</a>](https://outer.example)</p>',
    );
    assert.equal(renderSafeMarkdownHtml("plain ]( text )"), "<p>plain ]( text )</p>");
  });
});

describe("Rendering correctness: escapes, inline code, fences, emphasis, tables, and blocks", () => {
  test("supports backslash escapes without bypassing HTML escaping", () => {
    assert.equal(
      renderSafeMarkdownHtml(
        "\\*not italic\\* \\_not italic\\_ \\`not code\\` \\[not link](https://example.com) \\<script\\> \\\\`real` C:\\Users\\grow end\\",
      ),
      "<p>*not italic* _not italic_ `not code` [not link](https://example.com) &lt;script&gt; \\<code>real</code> C:\\Users\\grow end\\</p>",
    );
    assert.equal(
      renderSafeMarkdownHtml("[label with \\] bracket](https://example.com)"),
      '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer">label with ] bracket</a></p>',
    );
  });

  test("preserves markdown delimiters and HTML inside inline code and handles edge backticks", () => {
    assert.equal(
      renderSafeMarkdownHtml("`*bold* _italic_ [x](https://a.de) <img src=x>` and `foo\\`"),
      "<p><code>*bold* _italic_ [x](https://a.de) &lt;img src=x&gt;</code> and <code>foo\\</code></p>",
    );
    assert.equal(
      renderSafeMarkdownHtml("`` and `ok` and `unclosed"),
      "<p>`` and <code>ok</code> and `unclosed</p>",
    );
    assert.equal(
      renderSafeMarkdownHtml("``code with `tick` inside``"),
      "<p><code>code with `tick` inside</code></p>",
    );
    assert.equal(renderSafeMarkdownHtml("\\``foo"), "<p>``foo</p>");
    assert.equal(renderSafeMarkdownHtml("\\``ok`"), "<p>`<code>ok</code></p>");
  });

  test("renders nested emphasis cleanly without mangling snake_case or overlapping HTML tags", () => {
    assert.equal(
      renderSafeMarkdownHtml(
        "**bold _italic_** and **bold *star* end** and **bold *nested*** and ***both***",
      ),
      "<p><strong>bold <em>italic</em></strong> and <strong>bold <em>star</em> end</strong> and <strong>bold <em>nested</em></strong> and <strong><em>both</em></strong></p>",
    );
    assert.equal(
      renderSafeMarkdownHtml(
        "*italic **bold** text* and _under **bold** text_ and __double *star*__",
      ),
      "<p><em>italic <strong>bold</strong> text</em> and <em>under <strong>bold</strong> text</em> and <strong>double <em>star</em></strong></p>",
    );
    assert.equal(
      renderSafeMarkdownHtml("sensor.flower_status_vpd a__b__c 2 * 3 * 4 _single_"),
      "<p>sensor.flower_status_vpd a__b__c 2 * 3 * 4 <em>single</em></p>",
    );
    // Mismatched delimiters must never produce overlapping tags like <strong>...<em>...</strong></em>
    assert.equal(renderSafeMarkdownHtml("**a _b**_"), "<p><strong>a _b</strong>_</p>");
    assert.equal(renderSafeMarkdownHtml("_a **b_ c**"), "<p>_a <strong>b_ c</strong></p>");
    assert.equal(renderSafeMarkdownHtml("*a _b* c_"), "<p><em>a _b</em> c_</p>");
  });

  test("handles backtick and tilde fences, nested fences, malicious info strings, and inline triple backticks", () => {
    const nested = [
      '````markdown"><script>alert(1)</script>',
      "```js",
      "const x = 1;",
      "```not-a-close",
      "</code></pre><script>alert(2)</script>",
      "```",
      "````",
    ].join("\n");
    const nestedHtml = renderSafeMarkdownHtml(nested);
    assert.equal(
      nestedHtml,
      '<pre class="ai-md-code"><code>```js\nconst x = 1;\n```not-a-close\n&lt;/code&gt;&lt;/pre&gt;&lt;script&gt;alert(2)&lt;/script&gt;\n```</code></pre>',
    );

    const tildeFence = renderSafeMarkdownHtml("~~~yaml\nkey: <val>\n~~~");
    assert.equal(tildeFence, '<pre class="ai-md-code"><code>key: &lt;val&gt;</code></pre>');

    // Single-line triple backticks with backticks in info string stay inline, not a fenced block
    assert.equal(renderSafeMarkdownHtml("```inline```"), "<p><code>inline</code></p>");
  });

  test("handles headings, escaped pipes in tables, and paragraphs abutting every block type", () => {
    assert.equal(
      renderSafeMarkdownHtml("### C#\n## Title ##\n## ###\n####### Not a heading"),
      "<h4>C#</h4>\n<h3>Title</h3>\n<h3>###</h3>\n<p>####### Not a heading</p>",
    );

    // Table without outer pipes, with escaped `\|`, escaped trailing `\|`, and `\\|` delimiter
    const tableMd = ["Expr | Note", "--- | ---", "a \\| b | ok\\|", "C:\\\\ | done", "||"].join(
      "\r\n",
    );
    const tableHtml = renderSafeMarkdownHtml(tableMd);
    assert.ok(tableHtml.includes("<th>Expr</th><th>Note</th>"));
    assert.ok(tableHtml.includes("<td>a | b</td><td>ok|</td>"));
    assert.ok(tableHtml.includes("<td>C:\\</td><td>done</td>"));
    assert.ok(tableHtml.includes("<td></td><td></td>"));

    // Paragraphs immediately followed (no blank line) by every block starter terminate cleanly
    const abutted = [
      "para 1",
      "```",
      "code",
      "```",
      "para 2",
      "---",
      "para 3",
      "## Heading",
      "para 4",
      "A | B",
      "--- | ---",
      "1 | 2",
      "para 5",
      "> quote",
      "para 6",
      "- bullet",
      "para 7",
      "1. numbered",
    ].join("\n");
    const abuttedHtml = renderSafeMarkdownHtml(abutted);
    assert.ok(
      abuttedHtml.includes('<p>para 1</p>\n<pre class="ai-md-code"><code>code</code></pre>'),
    );
    assert.ok(abuttedHtml.includes("<p>para 2</p>\n<hr>"));
    assert.ok(abuttedHtml.includes("<p>para 3</p>\n<h3>Heading</h3>"));
    assert.ok(abuttedHtml.includes('<p>para 4</p>\n<div class="ai-md-table-wrap">'));
    assert.ok(abuttedHtml.includes("<p>para 5</p>\n<blockquote>quote</blockquote>"));
    assert.ok(abuttedHtml.includes("<p>para 6</p>\n<ul><li>bullet</li></ul>"));
    assert.ok(abuttedHtml.includes("<p>para 7</p>\n<ol><li>numbered</li></ol>"));
  });
});

describe("Linear-time ReDoS resilience on adversarial inputs", () => {
  test("processes large adversarial patterns in linear time without backtracking stalls", () => {
    const payloads: Array<[string, string]> = [
      ["stars", "*".repeat(40_000)],
      ["double-stars", "**a".repeat(20_000)],
      ["triple-stars", "***a".repeat(20_000)],
      ["quad-stars", "****a".repeat(20_000)],
      ["backticks", "`".repeat(40_000)],
      ["backtick-tail", `${"`".repeat(40_000)}a\``],
      ["open-brackets", "[".repeat(40_000)],
      ["brackets-with-close", `${"[".repeat(40_000)}](https://example.com)`],
      ["link-prefix-repeat", "[a](".repeat(20_000)],
      ["link-prefix-single-close", `${"[a](".repeat(20_000)})`],
      ["tildes", "~".repeat(40_000)],
      ["blockquotes", "> ".repeat(20_000)],
      ["heading-spaces", `# a${" ".repeat(40_000)}x`],
      ["heading-hashes", `# a${"#".repeat(40_000)}x`],
      ["heading-combo", `# a${" ".repeat(20_000)}${"#".repeat(20_000)}x`],
      ["underscores", "_".repeat(40_000)],
      ["underscore-spaces", `_a${" ".repeat(40_000)}_`],
      ["fences", "```\n".repeat(5_000)],
    ];

    for (const [label, input] of payloads) {
      const started = performance.now();
      const out = renderSafeMarkdownHtml(input);
      const elapsedMs = performance.now() - started;
      assert.ok(typeof out === "string");
      assert.ok(elapsedMs < 2500, `Potential ReDoS on ${label}: took ${elapsedMs.toFixed(1)} ms`);
    }
  });
});
