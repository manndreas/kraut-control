import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "vitest";

import {
  compareDirectories,
  ESBUILD_TARGET,
  minifyLitTemplates,
  parseCliArgs,
  runBuild,
} from "../build.mjs";

const BUILD_SCRIPT_PATH = path.resolve(import.meta.dirname, "../build.mjs");
const TSCONFIG_PATH = path.resolve(import.meta.dirname, "../../tsconfig.json");

test("minifyLitTemplates preserves empty CSS custom properties and normal declarations", () => {
  const src = `
const styles = css\`
  :host {
    --empty-mid: ;
    --empty-multiline:
      ;
    --empty-comment: /* keep space */ ;
    color: red;
    --empty-last: ;
  }
  .no-semi {
    --bare-empty:   }
  .normal {
    --width: 12px;
  }
\`;
`;

  const out = minifyLitTemplates(src);
  assert.ok(out.includes("--empty-mid: ;"));
  assert.ok(out.includes("--empty-multiline: ;"));
  assert.ok(out.includes("--empty-comment: ;"));
  assert.ok(out.includes("--empty-last: ;}"));
  assert.ok(out.includes(".no-semi{--bare-empty: }"));
  assert.ok(out.includes(".normal{--width: 12px}"));
});

test("minifyLitTemplates preserves CSS state across interpolations, escapes in url(), calc(), and media queries", () => {
  const src = `
const styles = css\`
  /* note \${ver} don't break quote tracking */
  @media (min-width: 600px) and (max-width: 900px) {
    .a::before {
      content: "prefix \${label} ; { } suffix";
      background-image: URL("data:image/svg+xml,<svg fill='\${color}')></svg>");
      mask-image: url(icon\\)v2;raw.svg);
      width: calc(
        100%
        -
        \${gap}px
      );
    }
    .after {
      color: blue;
    }
  }
\`;
`;

  const out = minifyLitTemplates(src);
  assert.ok(out.includes("@media (min-width: 600px) and (max-width: 900px){"));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
  assert.ok(out.includes('content: "prefix ${label} ; { } suffix"'));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
  assert.ok(out.includes("URL(\"data:image/svg+xml,<svg fill='${color}')></svg>\")"));
  assert.ok(out.includes("mask-image: url(icon\\)v2;raw.svg)"));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
  assert.ok(out.includes("width: calc( 100% - ${gap}px )"));
  assert.ok(out.includes(".after{color: blue}"));
});

test("minifyLitTemplates handles HTML comments containing raw tags, interpolated raw tags, and custom elements", () => {
  const src = `
const view = html\`
  <div>
    <!-- <pre> example inside comment -->
    <!-- <textarea> another comment -->
    <textarea
      id=\${fieldId}
      placeholder="a /> b"
      .value=\${val}
    >
line 1
  <pre>literal inside textarea</pre>
  </textarea-not-close>
    </textarea>
    <text-input>
      <span>inside custom element</span>
    </text-input>
    <pre class=\${preClass}>
  keep
    indent
    </pre>
    <code>
  const x = 1;
    </code>
    <script>
      // keep script newline
      init();
    </script>
  </div>
\`;
`;

  const out = minifyLitTemplates(src);
  assert.equal(out.includes("example inside comment"), false);
  assert.equal(out.includes("another comment"), false);
  assert.ok(
    out.includes(
      "\nline 1\n  <pre>literal inside textarea</pre>\n  </textarea-not-close>\n    </textarea>",
    ),
  );
  assert.ok(out.includes("<text-input><span>inside custom element</span></text-input>"));
  assert.ok(out.includes("\n  keep\n    indent\n    </pre>"));
  assert.ok(out.includes("\n  const x = 1;\n    </code>"));
  assert.ok(out.includes("// keep script newline\n      init();"));
});

test("minifyLitTemplates preserves quoted HTML/SVG attribute payloads, comment bindings, and adjacent tag collapsing", () => {
  const src = `
const view = html\`
  <div
    title="keep <!-- not a comment -->
line 2 with \${name}"
  >
    <!-- debug \${id} -->
    <span>a</span> <span>b</span>
    <span>a >
      <b>c</b></span>
  </div>
\`;
const chart = svg\`
  <g>
    <text x=\${x1} y="10">one</text>
    <text x=\${x2} y="20">two</text>
  </g>
\`;
`;

  const out = minifyLitTemplates(src);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
  assert.ok(out.includes('title="keep <!-- not a comment -->\nline 2 with ${name}"'));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
  assert.ok(out.includes("<!-- debug ${id} -->"));
  assert.ok(out.includes("<span>a</span> <span>b</span>"));
  assert.ok(out.includes("<span>a > <b>c</b></span>"));
  // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
  assert.ok(out.includes('<text x=${x1} y="10">one</text><text x=${x2} y="20">two</text>'));
});

test("minifyLitTemplates ignores non-Lit tagged templates and handles tricky regex vs division boundaries", () => {
  const src = `
const a = obj.html\`
  <div>
    <span>keep member tag</span>
  </div>
\`;
const b = obj.
  html\`
  <div>
    \${html\`
      <span>minify nested lit</span>
    \`}
  </div>
\`;
const c = String.raw\`
  <svg>
    <rect />
  </svg>
\`;
const d = this.#html\`
  <div>
    <span>keep private tag</span>
  </div>
\`;
const e = getTag()\`
  <div>
    <span>keep call tag</span>
  </div>
\`;
const re1 = returnVal ? /* comment */ /foo\`/g : /bar/g;
function f() { return /* c */ /baz\`/g; }
function g() {
  return // line comment
    /qux\`/g;
}
export default /def\`/g;
const r1 = i++ / 2; const v1 = html\`<div>\n  <span>after inc</span>\n</div>\`;
const r2 = x! / 2; const v2 = html\`<div>\n  <span>after nonnull</span>\n</div>\`;
const r3 = obj.return / 2; const v3 = html\`<div>\n  <span>after prop</span>\n</div>\`;
const r4 = a / /re\`/.source.length;
`;

  const out = minifyLitTemplates(src);
  assert.ok(out.includes("obj.html`\n  <div>\n    <span>keep member tag</span>\n  </div>\n`"));
  assert.ok(out.includes("String.raw`\n  <svg>\n    <rect />\n  </svg>\n`"));
  assert.ok(out.includes("this.#html`\n  <div>\n    <span>keep private tag</span>\n  </div>\n`"));
  assert.ok(out.includes("getTag()`\n  <div>\n    <span>keep call tag</span>\n  </div>\n`"));
  // Nested Lit html`` inside non-Lit tagged template is still minified
  assert.ok(out.includes("html` <span>minify nested lit</span> `"));
  // Division after ++, TS non-null !, and obj.return does not desync html``
  assert.ok(out.includes("const v1 = html`<div><span>after inc</span></div>`;"));
  assert.ok(out.includes("const v2 = html`<div><span>after nonnull</span></div>`;"));
  assert.ok(out.includes("const v3 = html`<div><span>after prop</span></div>`;"));
  assert.ok(out.includes("/baz`/g"));
  assert.ok(out.includes("/qux`/g"));
  assert.ok(out.includes("export default /def`/g;"));
  assert.ok(out.includes("const r4 = a / /re`/.source.length;"));
});

test("minifyLitTemplates avoids ReDoS on pathological CSS/HTML inputs and keeps unterminated templates intact", () => {
  const hugeCss = `const s = css\`${"/* ".repeat(20_000)}${" ".repeat(20_000)}\`;`;
  const hugeHtml = `const h = html\`${"<!-- ".repeat(20_000)}${" ".repeat(20_000)}\`;`;
  const start = performance.now();
  const cssOut = minifyLitTemplates(hugeCss);
  const htmlOut = minifyLitTemplates(hugeHtml);
  const elapsedMs = performance.now() - start;

  assert.ok(elapsedMs < 1000, `Expected linear-time minification, took ${elapsedMs.toFixed(1)}ms`);
  assert.ok(cssOut.startsWith("const s = css`/* "));
  assert.ok(htmlOut.startsWith("const h = html`<!-- "));

  // Unterminated template at EOF preserves trailing text without synthesizing a closing backtick.
  const unclosed = "const broken = html`<div>unclosed";
  assert.equal(minifyLitTemplates(unclosed), unclosed);
});

test("compareDirectories detects stray symlinks, shadowed symlinks, missing dirs, and stale empty dirs", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kc-compare-audit-"));
  try {
    const expectedDir = path.join(tmpRoot, "expected");
    const actualDir = path.join(tmpRoot, "actual");
    fs.mkdirSync(path.join(expectedDir, "chunks"), { recursive: true });
    fs.mkdirSync(path.join(actualDir, "chunks"), { recursive: true });

    fs.writeFileSync(path.join(expectedDir, "entry.js"), "entry", "utf8");
    fs.writeFileSync(path.join(expectedDir, "chunks", "a.js"), "chunk-a", "utf8");

    // Missing actualDir reports all expected files as missing
    const missingDiff = compareDirectories(expectedDir, path.join(tmpRoot, "does-not-exist"));
    assert.equal(missingDiff.equal, false);
    assert.equal(missingDiff.expectedCount, 2);
    assert.deepEqual(missingDiff.missing, ["chunks/a.js", "entry.js"]);
    assert.deepEqual(missingDiff.extra, []);
    assert.deepEqual(missingDiff.changed, []);

    // Populate actualDir with a broken symlink shadowing entry.js, an extra symlink, and a stale empty dir
    fs.symlinkSync(path.join(tmpRoot, "missing-target.js"), path.join(actualDir, "entry.js"));
    fs.writeFileSync(path.join(actualDir, "chunks", "a.js"), "chunk-a", "utf8");
    fs.symlinkSync(
      path.join(actualDir, "chunks", "a.js"),
      path.join(actualDir, "chunks", "rogue.js"),
    );
    fs.mkdirSync(path.join(actualDir, "stale-empty"), { recursive: true });

    const diff = compareDirectories(expectedDir, actualDir);
    assert.equal(diff.equal, false);
    assert.equal(diff.expectedCount, 2);
    assert.deepEqual(diff.missing, []);
    assert.deepEqual(diff.changed, ["entry.js"]);
    assert.deepEqual(diff.extra, ["chunks/rogue.js", "stale-empty/"]);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("parseCliArgs and CLI invocation handle --help, unknown flags, and symlinked script paths", () => {
  assert.deepEqual(parseCliArgs([]), { check: false, help: false, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["--check"]), { check: true, help: false, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["--help"]), { check: false, help: true, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["-h"]), { check: false, help: true, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["--watch"]), {
    check: false,
    help: false,
    unknownArgs: ["--watch"],
  });
  assert.deepEqual(parseCliArgs(["--check", "--chek", "extra"]), {
    check: true,
    help: false,
    unknownArgs: ["--chek", "extra"],
  });

  // Real subprocess: unknown flag exits 2 with error message and never runs a build
  const badRes = spawnSync(process.execPath, [BUILD_SCRIPT_PATH, "--watch"], {
    encoding: "utf8",
  });
  assert.equal(badRes.status, 2);
  assert.match(badRes.stderr, /Unknown argument\(s\): --watch/);

  // Real subprocess: --help exits 0 with usage output
  const helpRes = spawnSync(process.execPath, [BUILD_SCRIPT_PATH, "--help"], {
    encoding: "utf8",
  });
  assert.equal(helpRes.status, 0);
  assert.match(helpRes.stdout, /Usage: node frontend\/build\.mjs/);

  // Real subprocess via symlinked path still detects direct execution (e.g. macOS /tmp -> /private/tmp)
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kc-cli-link-"));
  try {
    const linkPath = path.join(tmpRoot, "build-link.mjs");
    fs.symlinkSync(BUILD_SCRIPT_PATH, linkPath);
    const linkRes = spawnSync(process.execPath, [linkPath, "--help"], {
      encoding: "utf8",
    });
    assert.equal(linkRes.status, 0);
    assert.match(linkRes.stdout, /Usage: node frontend\/build\.mjs/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runBuild handles concurrent builds, read-only --check staging, path normalization, and CWD invariance", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kc-build-audit-"));
  try {
    // --check against a non-existent nested directory never creates the missing parent directory
    const nonexistentParent = path.join(tmpRoot, "never-created");
    const checkMissing = await runBuild({
      check: true,
      targetOutdir: path.join(nonexistentParent, "bundle"),
    });
    assert.equal(checkMissing, false);
    assert.equal(fs.existsSync(nonexistentParent), false);

    // Filesystem root is rejected cleanly
    await assert.rejects(() => runBuild({ check: false, targetOutdir: path.parse(tmpRoot).root }));

    // Parallel builds into separate dirs and trailing `/.` path normalization succeed identically
    const outA = path.join(tmpRoot, "out-a");
    const outB = path.join(tmpRoot, "out-b");
    const [okA, okB] = await Promise.all([
      runBuild({ check: false, targetOutdir: `${outA}${path.sep}.` }),
      runBuild({ check: false, targetOutdir: outB }),
    ]);
    assert.equal(okA, true);
    assert.equal(okB, true);
    assert.equal(compareDirectories(outA, outB).equal, true);

    // Concurrent --check calls against the same directory do not collide on stagedDir
    const checks = await Promise.all([
      runBuild({ check: true, targetOutdir: outA }),
      runBuild({ check: true, targetOutdir: outA }),
    ]);
    assert.deepEqual(checks, [true, true]);

    // Building from another CWD produces byte-for-byte identical output
    const outOtherCwd = path.join(tmpRoot, "out-cwd");
    const cwdRes = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { runBuild } from ${JSON.stringify(pathToFileURL(BUILD_SCRIPT_PATH).href)}; const ok = await runBuild({ check: false, targetOutdir: ${JSON.stringify(outOtherCwd)} }); if (!ok) process.exit(1);`,
      ],
      { cwd: os.tmpdir(), encoding: "utf8" },
    );
    assert.equal(cwdRes.status, 0, cwdRes.stderr);
    assert.equal(compareDirectories(outA, outOtherCwd).equal, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("ESBUILD_TARGET stays aligned with tsconfig ES2023 and runBuild writes 0755/0644 bundle permissions", async () => {
  assert.equal(Object.isFrozen(ESBUILD_TARGET), true);
  assert.deepEqual([...ESBUILD_TARGET], ["es2023"]);

  const tsconfig = JSON.parse(fs.readFileSync(TSCONFIG_PATH, "utf8")) as {
    compilerOptions?: { target?: string; lib?: string[] };
  };
  assert.equal(tsconfig.compilerOptions?.target, "ES2023");
  assert.ok(tsconfig.compilerOptions?.lib?.includes("ES2023"));

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kc-build-perms-"));
  try {
    const targetDir = path.join(tmpRoot, "bundle");
    // Simulate a legacy 0700 bundle directory replaced via atomic swap.
    fs.mkdirSync(targetDir, { mode: 0o700 });
    if (process.platform !== "win32") {
      fs.chmodSync(targetDir, 0o700);
    }

    const built = await runBuild({ check: false, targetOutdir: targetDir });
    assert.equal(built, true);

    if (process.platform !== "win32") {
      const bundleMode = fs.statSync(targetDir).mode & 0o777;
      assert.equal(bundleMode, 0o755);
      assert.equal(bundleMode & 0o055, 0o055);

      const chunksDir = path.join(targetDir, "chunks");
      const chunksMode = fs.statSync(chunksDir).mode & 0o777;
      assert.equal(chunksMode, 0o755);

      const entryMode = fs.statSync(path.join(targetDir, "kraut-control-strategy.js")).mode & 0o777;
      assert.equal(entryMode, 0o644);

      const chunkFiles = fs.readdirSync(chunksDir);
      assert.ok(chunkFiles.length > 0);
      for (const chunkFile of chunkFiles) {
        const chunkMode = fs.statSync(path.join(chunksDir, chunkFile)).mode & 0o777;
        assert.equal(chunkMode, 0o644);
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
