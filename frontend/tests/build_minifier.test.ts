import assert from "node:assert/strict";
import { test } from "vitest";

import { minifyLitTemplates } from "../build.mjs";

test("minifyLitTemplates skips JS comments and strings containing css`/html`", () => {
  const src = [
    "// Do not touch css`body { color: red; }` or html`<div>  a  </div>`",
    "/* Block comment with html`<span>  b  </span>` */",
    'const s1 = "css` .a { color: red; } `";',
    "const s2 = 'html`<div>\\n  hi\\n</div>`';",
    "const tpl = css`\n  .a :hover {\n    width: calc(100% - 8px);\n  }\n`;",
  ].join("\n");

  const out = minifyLitTemplates(src);
  assert.ok(out.includes("// Do not touch css`body { color: red; }` or html`<div>  a  </div>`"));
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
  // Outer and inner templates both minified without corrupting the TS expression
  assert.ok(out.includes('<div class="outer">'));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal TS template syntax in minified source
  assert.ok(out.includes('<span class="inner-${`foo-${bar}`}">'));
  assert.ok(out.includes('val.replace(/[}\'"`]/g, "")'));
  assert.ok(out.includes("</span>"));
  // Inner template indentation newlines collapsed
  assert.equal(out.includes("            <span"), false);
});

test("minifyLitTemplates preserves CSS quoted strings, url(...) payloads, and HTML <pre>/<textarea> whitespace", () => {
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
    <pre>line 1
  line 2
    line 3</pre>
    <textarea>keep
  indent</textarea>
  </div>
\`;
`;

  const out = minifyLitTemplates(src);
  assert.equal(out.includes("strip this comment"), false);
  assert.ok(out.includes('content: "/* keep */ ; { }"'));
  assert.ok(out.includes('url("data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E")'));
  assert.ok(out.includes("margin: calc(100% - 4px)"));
  assert.ok(out.includes("<pre>line 1\n  line 2\n    line 3</pre>"));
  assert.ok(out.includes("<textarea>keep\n  indent</textarea>"));
  assert.equal(out.includes("<div>\n"), false);
});
