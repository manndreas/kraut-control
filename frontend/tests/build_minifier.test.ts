import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";

import { compareDirectories, minifyLitTemplates, runBuild } from "../build.mjs";

test("minifyLitTemplates skips JS comments and strings containing css`/html`/svg`", () => {
  const src = [
    "// Do not touch css`body { color: red; }` or html`<div>  a  </div>` or svg`<g>  x  </g>`",
    "/* Block comment with html`<span>  b  </span>` */",
    'const s1 = "css` .a { color: red; } `";',
    "const s2 = 'html`<div>\\n  hi\\n</div>`';",
    "const tpl = css`\n  .a :hover {\n    width: calc(100% - 8px);\n  }\n`;",
  ].join("\n");

  const out = minifyLitTemplates(src);
  assert.ok(
    out.includes(
      "// Do not touch css`body { color: red; }` or html`<div>  a  </div>` or svg`<g>  x  </g>`",
    ),
  );
  assert.ok(out.includes("/* Block comment with html`<span>  b  </span>` */"));
  assert.ok(out.includes('const s1 = "css` .a { color: red; } `";'));
  assert.ok(out.includes("const s2 = 'html`<div>\\n  hi\\n</div>`';"));
  assert.ok(out.includes(".a :hover{width: calc(100% - 8px)}"));
});

test("minifyLitTemplates recursively minifies nested html templates and handles inner backticks, comments, and regex", () => {
  const src = `
const view = html\`
  <div class="outer">
    \${
      // don't break on apostrophe or } in comment
      cond
        ? html\`
            <span class="inner-\${\`foo-\${bar}\`}">
              \${val.replace(/[}'"\`]/g, "")}
            </span>
          \`
        : nothing
    }
  </div>
\`;
`;

  const out = minifyLitTemplates(src);
  assert.ok(out.includes('<div class="outer">'));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal TS template syntax in minified source
  assert.ok(out.includes('<span class="inner-${`foo-${bar}`}">'));
  assert.ok(out.includes('val.replace(/[}\'"`]/g, "")'));
  assert.ok(out.includes("</span>"));
  assert.equal(out.includes("            <span"), false);
});

test("minifyLitTemplates preserves CSS quoted strings, url(...) payloads, and HTML <pre>/<textarea> whitespace and comments", () => {
  const src = `
const styles = css\`
  /* strip this comment */
  .sel::before {
    content: "/* keep */ ; { }";
    background-image: url("data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E");
    margin: calc(100% - 4px);
  }
\`;
const markup = html\`
  <div>
    <!-- strip developer HTML comment -->
    <pre><!-- keep pre comment -->
line 1
  line 2
    line 3</pre>
    <textarea>keep
  indent</textarea>
  </div>
\`;
`;

  const out = minifyLitTemplates(src);
  assert.equal(out.includes("strip this comment"), false);
  assert.equal(out.includes("strip developer HTML comment"), false);
  assert.ok(out.includes('content: "/* keep */ ; { }"'));
  assert.ok(out.includes('url("data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E")'));
  assert.ok(out.includes("margin: calc(100% - 4px)"));
  assert.ok(out.includes("<pre><!-- keep pre comment -->\nline 1\n  line 2\n    line 3</pre>"));
  assert.ok(out.includes("<textarea>keep\n  indent</textarea>"));
  assert.equal(out.includes("<div>\n"), false);
});

test("minifyLitTemplates minifies svg tagged templates and plain SVG strings while preserving <text>/<tspan> spacing", () => {
  const src = `
const litSvg = svg\`
  <!-- axis group -->
  <g class="axis">
    <line x1="0" y1="0" x2="10" y2="10" />
    <text x="5" y="10">  Keep  <tspan dx="2">  spaced  </tspan></text>
  </g>
\`;
const plainSvg = \`
  <svg viewBox="0 0 100 50">
    <!-- static diagram comment -->
    <rect x="0" y="0" width="100" height="50" />
    <text x="50" y="25">60×  zoom</text>
  </svg>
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
      '<g class="axis"><line x1="0" y1="0" x2="10" y2="10" /><text x="5" y="10">  Keep  <tspan dx="2">  spaced  </tspan></text></g>',
    ),
  );
  assert.ok(
    out.includes(
      '`<svg viewBox="0 0 100 50"><rect x="0" y="0" width="100" height="50" /><text x="50" y="25">60×  zoom</text></svg>`',
    ),
  );
  assert.ok(out.includes("  plain multi-line\n  text without tags"));
});

test("compareDirectories and runBuild support atomic writes and --check drift detection", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kc-build-test-"));
  const targetDir = path.join(tmpRoot, "bundle");
  try {
    const built = await runBuild({ check: false, targetOutdir: targetDir });
    assert.equal(built, true);
    assert.ok(fs.existsSync(path.join(targetDir, "kraut-control-strategy.js")));

    // Clean check passes byte-for-byte
    assert.equal(await runBuild({ check: true, targetOutdir: targetDir }), true);

    // Mutating a file or adding an extra file causes --check to fail without modifying targetDir
    const extraFile = path.join(targetDir, "chunks", "stale-extra.js");
    fs.writeFileSync(extraFile, "// stale\n", "utf8");
    const entryFile = path.join(targetDir, "kraut-control-strategy.js");
    const origEntry = fs.readFileSync(entryFile);
    fs.writeFileSync(entryFile, `${origEntry.toString("utf8")}\n// mutated\n`, "utf8");

    assert.equal(await runBuild({ check: true, targetOutdir: targetDir }), false);
    assert.ok(fs.existsSync(extraFile));

    // compareDirectories reports missing/extra/changed accurately
    const dirA = path.join(tmpRoot, "a");
    const dirB = path.join(tmpRoot, "b");
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    fs.writeFileSync(path.join(dirA, "same.js"), "1");
    fs.writeFileSync(path.join(dirB, "same.js"), "1");
    fs.writeFileSync(path.join(dirA, "only-a.js"), "a");
    fs.writeFileSync(path.join(dirB, "only-b.js"), "b");
    fs.writeFileSync(path.join(dirA, "diff.js"), "x");
    fs.writeFileSync(path.join(dirB, "diff.js"), "y");
    const diff = compareDirectories(dirA, dirB);
    assert.equal(diff.equal, false);
    assert.deepEqual(diff.missing, ["only-a.js"]);
    assert.deepEqual(diff.extra, ["only-b.js"]);
    assert.deepEqual(diff.changed, ["diff.js"]);

    // Subsequent atomic build wipes stale extra files and restores clean check
    assert.equal(await runBuild({ check: false, targetOutdir: targetDir }), true);
    assert.equal(fs.existsSync(extraFile), false);
    assert.equal(await runBuild({ check: true, targetOutdir: targetDir }), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
