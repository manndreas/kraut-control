import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";

import { compareDirectories, minifyLitTemplates, runBuild } from "../build.mjs";

async function withTempDir<T>(prefix: string, fn: (tmpRoot: string) => T | Promise<T>): Promise<T> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(tmpRoot);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

test("minifyLitTemplates skips JS comments, strings, and prefixed tags while minifying css templates", () => {
  const src = [
    "// Do not touch css`body { color: red; }` or html`<div>  a  </div>` or svg`<g>  x  </g>`",
    "/* Block comment with html`<span>  b  </span>` */",
    'const s1 = "css` .a { color: red; } `";',
    "const s2 = 'html`<div>\\n  hi\\n</div>`';",
    'const s3 = "escaped-backslash\\\\";',
    "const custom = mycss`\n  .keep { color: red; }\n`;",
    "const tpl = css`\n  .a :hover {\n    width: calc(100% - 8px);\n  }\n`;",
  ].join("\n");

  const expected = [
    "// Do not touch css`body { color: red; }` or html`<div>  a  </div>` or svg`<g>  x  </g>`",
    "/* Block comment with html`<span>  b  </span>` */",
    'const s1 = "css` .a { color: red; } `";',
    "const s2 = 'html`<div>\\n  hi\\n</div>`';",
    'const s3 = "escaped-backslash\\\\";',
    "const custom = mycss`\n  .keep { color: red; }\n`;",
    "const tpl = css` .a :hover{width: calc(100% - 8px)}`;",
  ].join("\n");

  assert.equal(minifyLitTemplates(src), expected);
});

test("minifyLitTemplates recursively minifies nested html templates with braces, escapes, comments, and regex", () => {
  const src = `
const view = html\`
  <div class="outer">
    \${
      // don't break on apostrophe or } in comment
      cond
        ? html\`
            <span class="inner-\${\`foo-\${bar}\`}">
              \${(() => { const cfg = { ok: true }; return cfg.ok ? val.replace(/[}'"\`]/g, "") : ""; })()}
            </span>
          \`
        : nothing
    }
    <code>\\\`lit\\\` and \\\${raw}</code>
  </div>
\`;
const list = [...items, /[/\`]/g];
// unterminated trailing line comment without newline`;

  const out = minifyLitTemplates(src);
  assert.ok(out.includes('html` <div class="outer"> ${'));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal TS template syntax in minified source
  assert.ok(out.includes('html` <span class="inner-${`foo-${bar}`}"> ${'));
  assert.ok(
    out.includes(
      '(() => { const cfg = { ok: true }; return cfg.ok ? val.replace(/[}\'"`]/g, "") : ""; })()',
    ),
  );
  assert.ok(out.includes("} </span> `"));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal escaped interpolation in minified source
  assert.ok(out.includes("<code>\\`lit\\` and \\${raw}</code></div> `"));
  assert.equal(out.includes("            <span"), false);
  assert.ok(out.includes("const list = [...items, /[/`]/g];"));
  assert.ok(out.endsWith("// unterminated trailing line comment without newline"));
});

test("minifyLitTemplates preserves CSS quoted strings, escapes, url(...) payloads, and multi-interpolation comments", () => {
  const src = `
const styles = css\`
  /* strip this comment */
  /* keep multi \${a} middle \${b} end */
  .sel::before {
    content: "/* keep */ ; { }";
    --escaped-dq: "a \\" ; { } b";
    --escaped-sq: 'it\\'s { here }';
    --escaped-slash: "trail\\\\";
    background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E");
    mask-image: url(https://example.com/\${asset} ; v=1);
    --custom-fn: my-url( a ; b );
    margin: calc(100% - 4px);
  }
\`;
`;

  const expected = [
    "\nconst styles = css` /* keep multi ",
    `\${a} middle \${b} end */ .sel::before{`,
    'content: "/* keep */ ; { }";',
    '--escaped-dq: "a \\" ; { } b";',
    "--escaped-sq: 'it\\'s { here }';",
    '--escaped-slash: "trail\\\\";',
    'background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E");',
    `mask-image: url(https://example.com/\${asset} ; v=1);`,
    "--custom-fn: my-url( a;b );",
    "margin: calc(100% - 4px)}`;\n",
  ].join("");

  assert.equal(minifyLitTemplates(src), expected);
});

test("minifyLitTemplates handles HTML raw tags, nested/self-closing preformatted tags, and comparison text", () => {
  const src = `
const markup = html\`
  <div
    class="box"
    title='keep
  single-quoted'
  >
    <!-- strip developer HTML comment -->
    <!-- multi \${a} mid \${b} end -->
    <pre><!-- keep pre comment -->
line 1
  <code>  nested  </code>
  line 2</pre>
    <pre><!-- pre \${id} -->
  raw</pre>
    <pre />
    <textarea />
    <textarea>keep
  \${body}
  indent</TEXTAREA  >
    <style>
      .raw {
        color: red;
      }
    </STYLE >
    </pre>
    <span>1 < 2 && </ 1></span>
  </div>
\`;
`;

  const out = minifyLitTemplates(src);
  assert.equal(out.includes("strip developer HTML comment"), false);
  assert.ok(out.includes(`<div class="box" title='keep\n  single-quoted' >`));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal TS template syntax in minified source
  assert.ok(out.includes("<!-- multi ${a} mid ${b} end -->"));
  assert.ok(
    out.includes(
      "<pre><!-- keep pre comment -->\nline 1\n  <code>  nested  </code>\n  line 2</pre>",
    ),
  );
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal TS template syntax in minified source
  assert.ok(out.includes("<pre><!-- pre ${id} -->\n  raw</pre><pre /><textarea />"));
  assert.ok(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal TS template syntax in minified source
    out.includes("<textarea>keep\n  ${body}\n  indent</TEXTAREA  ><style>\n      .raw {\n"),
  );
  assert.ok(out.includes("</STYLE ></pre><span>1 < 2 && </ 1></span></div>"));
});

test("minifyLitTemplates minifies svg templates and plain markup templates while skipping non-markup strings", () => {
  const src = `
const litSvg = svg\`
  <!-- axis group -->
  <g class="axis">
    <line x1="0" y1="0" x2="10" y2="10" />
    <text />
    <text x="5" y="10">  Keep  <tspan dx="2">  spaced  </tspan></text>
  </g>
\`;
const plainSvg = \`
  <svg viewBox="0 0 \${w} \${h}">
    <!-- static diagram comment -->
    <rect x="0" y="0" width="100" height="50" />
    <text x="50" y="25">60×  zoom</text>
  </svg>
\`;
const singleLineSvg = \`<svg>  <rect />  </svg>\`;
const trailingTextDiv = \`
  <div>
    not ending in tag
\`;
const nonAllowlistedTag = \`
  <p>
    <span>keep</span>
  </p>
\`;
const nonMarkup = \`
  plain multi-line
  text without tags
\`;
`;

  const out = minifyLitTemplates(src);
  assert.equal(out.includes("axis group"), false);
  assert.equal(out.includes("static diagram comment"), false);
  assert.ok(
    out.includes(
      '<g class="axis"><line x1="0" y1="0" x2="10" y2="10" /><text /><text x="5" y="10">  Keep  <tspan dx="2">  spaced  </tspan></text></g>',
    ),
  );
  assert.ok(
    out.includes(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal TS template syntax in minified source
      '`<svg viewBox="0 0 ${w} ${h}"><rect x="0" y="0" width="100" height="50" /><text x="50" y="25">60×  zoom</text></svg>`',
    ),
  );
  assert.ok(out.includes("const singleLineSvg = `<svg>  <rect />  </svg>`;"));
  assert.ok(out.includes("  <div>\n    not ending in tag"));
  assert.ok(out.includes("  <p>\n    <span>keep</span>\n  </p>"));
  assert.ok(out.includes("  plain multi-line\n  text without tags"));
});

test("compareDirectories reports identical, empty, nested, binary, and file-vs-dir diffs accurately", async () => {
  await withTempDir("kc-compare-unit-", (tmpRoot) => {
    const emptyA = path.join(tmpRoot, "empty-a");
    const emptyB = path.join(tmpRoot, "empty-b");
    fs.mkdirSync(emptyA, { recursive: true });
    fs.mkdirSync(emptyB, { recursive: true });
    assert.deepEqual(compareDirectories(emptyA, emptyB), {
      equal: true,
      expectedCount: 0,
      missing: [],
      extra: [],
      changed: [],
    });

    const dirA = path.join(tmpRoot, "a");
    const dirB = path.join(tmpRoot, "b");
    fs.mkdirSync(path.join(dirA, "chunks", "empty-ok"), { recursive: true });
    fs.mkdirSync(path.join(dirB, "chunks", "empty-ok"), { recursive: true });
    fs.writeFileSync(path.join(dirA, "same.js"), "1");
    fs.writeFileSync(path.join(dirB, "same.js"), "1");
    fs.writeFileSync(path.join(dirA, "chunks", "bin.dat"), Buffer.from([0x00, 0xff, 0x10]));
    fs.writeFileSync(path.join(dirB, "chunks", "bin.dat"), Buffer.from([0x00, 0xff, 0x10]));

    assert.deepEqual(compareDirectories(dirA, dirB), {
      equal: true,
      expectedCount: 2,
      missing: [],
      extra: [],
      changed: [],
    });

    // Introduce missing, extra, changed (binary + text), and a directory colliding with an expected file
    fs.writeFileSync(path.join(dirA, "only-a.js"), "a");
    fs.writeFileSync(path.join(dirB, "only-b.js"), "b");
    fs.writeFileSync(path.join(dirA, "diff.js"), "x");
    fs.writeFileSync(path.join(dirB, "diff.js"), "y");
    fs.writeFileSync(path.join(dirB, "chunks", "bin.dat"), Buffer.from([0x00, 0xff, 0x11]));
    fs.writeFileSync(path.join(dirA, "dir-collision.js"), "file");
    fs.mkdirSync(path.join(dirB, "dir-collision.js"), { recursive: true });

    assert.deepEqual(compareDirectories(dirA, dirB), {
      equal: false,
      expectedCount: 5,
      missing: ["dir-collision.js", "only-a.js"],
      extra: ["dir-collision.js/", "only-b.js"],
      changed: ["chunks/bin.dat", "diff.js"],
    });
  });
});

test("runBuild supports atomic writes, clean temp teardown, and read-only --check drift detection", async () => {
  await withTempDir("kc-build-test-", async (tmpRoot) => {
    const targetDir = path.join(tmpRoot, "bundle");
    const built = await runBuild({ check: false, targetOutdir: targetDir });
    assert.equal(built, true);
    assert.deepEqual(fs.readdirSync(tmpRoot), ["bundle"]);

    const entryFile = path.join(targetDir, "kraut-control-strategy.js");
    assert.ok(fs.existsSync(entryFile));
    const origEntry = fs.readFileSync(entryFile);
    assert.ok(origEntry.toString("utf8").startsWith("// KrautControl Frontend Bundle"));
    const chunksDir = path.join(targetDir, "chunks");
    assert.ok(fs.readdirSync(chunksDir).length > 0);

    // Clean check passes byte-for-byte
    assert.equal(await runBuild({ check: true, targetOutdir: targetDir }), true);

    // Mutating a file and adding a stale file causes --check to fail without modifying targetDir
    const extraFile = path.join(chunksDir, "stale-extra.js");
    fs.writeFileSync(extraFile, "// stale\n", "utf8");
    const mutatedEntry = `${origEntry.toString("utf8")}\n// mutated\n`;
    fs.writeFileSync(entryFile, mutatedEntry, "utf8");

    assert.equal(await runBuild({ check: true, targetOutdir: targetDir }), false);
    assert.equal(fs.existsSync(extraFile), true);
    assert.equal(fs.readFileSync(entryFile, "utf8"), mutatedEntry);

    // Subsequent atomic build removes stale files, restores entry bytes, and leaves no temp siblings
    assert.equal(await runBuild({ check: false, targetOutdir: targetDir }), true);
    assert.deepEqual(fs.readdirSync(tmpRoot), ["bundle"]);
    assert.equal(fs.existsSync(extraFile), false);
    assert.equal(Buffer.compare(fs.readFileSync(entryFile), origEntry), 0);
    assert.equal(await runBuild({ check: true, targetOutdir: targetDir }), true);
  });
});
