import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  compareDirectories,
  ESBUILD_TARGET,
  minifyLitTemplates,
  parseCliArgs,
  runBuild,
} from "../build.mjs";
import { CARD_METAS } from "../src/cards/meta.ts";
import { FEATURE_METAS } from "../src/features/meta.ts";

const BUILD_SCRIPT_PATH = path.resolve(import.meta.dirname, "../build.mjs");
const TSCONFIG_PATH = path.resolve(import.meta.dirname, "../../tsconfig.json");
const BUNDLE_BANNER = "// KrautControl Frontend Bundle";
const STATIC_REL_IMPORT_RE = /\b(?:from|import)\s*["'](\.[^"']+\.js)["']/g;
const DYNAMIC_REL_IMPORT_RE = /\bimport\(\s*["'](\.[^"']+\.js)["']\s*\)/g;
const LIT_RUNTIME_MARKERS = [
  "lit-html",
  "lit-element",
  "ReactiveElement",
  "LitElement",
  "_$litType$",
  "_$litElement$",
  "adoptedStyleSheets",
] as const;

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function collectStaticClosure(entryFile: string): Set<string> {
  const visited = new Set<string>();
  const queue = [path.resolve(entryFile)];
  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || visited.has(file)) continue;
    visited.add(file);
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(STATIC_REL_IMPORT_RE)) {
      const target = path.resolve(path.dirname(file), match[1]);
      if (!visited.has(target)) {
        queue.push(target);
      }
    }
  }
  return visited;
}

describe("minifyLitTemplates", () => {
  it("preserves empty CSS custom properties and normal declarations", () => {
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
    expect(out).toContain("--empty-mid: ;");
    expect(out).toContain("--empty-multiline: ;");
    expect(out).toContain("--empty-comment: ;");
    expect(out).toContain("--empty-last: ;}");
    expect(out).toContain(".no-semi{--bare-empty: }");
    expect(out).toContain(".normal{--width: 12px}");
  });

  it("preserves CSS state across interpolations, escapes in url(), calc(), and media queries", () => {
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
    expect(out).toContain("@media (min-width: 600px) and (max-width: 900px){");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
    expect(out).toContain('content: "prefix ${label} ; { } suffix"');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
    expect(out).toContain("URL(\"data:image/svg+xml,<svg fill='${color}')></svg>\")");
    expect(out).toContain("mask-image: url(icon\\)v2;raw.svg)");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
    expect(out).toContain("width: calc( 100% - ${gap}px )");
    expect(out).toContain(".after{color: blue}");
  });

  it("handles HTML comments containing raw tags, interpolated raw tags, and custom elements", () => {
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
    expect(out).not.toContain("example inside comment");
    expect(out).not.toContain("another comment");
    expect(out).toContain(
      "\nline 1\n  <pre>literal inside textarea</pre>\n  </textarea-not-close>\n    </textarea>",
    );
    expect(out).toContain("<text-input><span>inside custom element</span></text-input>");
    expect(out).toContain("\n  keep\n    indent\n    </pre>");
    expect(out).toContain("\n  const x = 1;\n    </code>");
    expect(out).toContain("// keep script newline\n      init();");
  });

  it("preserves quoted HTML/SVG attribute payloads, comment bindings, and adjacent tag collapsing", () => {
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
    expect(out).toContain('title="keep <!-- not a comment -->\nline 2 with ${name}"');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
    expect(out).toContain("<!-- debug ${id} -->");
    expect(out).toContain("<span>a</span> <span>b</span>");
    expect(out).toContain("<span>a > <b>c</b></span>");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserting literal template output
    expect(out).toContain('<text x=${x1} y="10">one</text><text x=${x2} y="20">two</text>');
  });

  it("ignores non-Lit tagged templates and handles tricky regex vs division boundaries", () => {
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
    expect(out).toContain("obj.html`\n  <div>\n    <span>keep member tag</span>\n  </div>\n`");
    expect(out).toContain("String.raw`\n  <svg>\n    <rect />\n  </svg>\n`");
    expect(out).toContain("this.#html`\n  <div>\n    <span>keep private tag</span>\n  </div>\n`");
    expect(out).toContain("getTag()`\n  <div>\n    <span>keep call tag</span>\n  </div>\n`");
    // Nested Lit html`` inside non-Lit tagged template is still minified
    expect(out).toContain("html` <span>minify nested lit</span> `");
    // Division after ++, TS non-null !, and obj.return does not desync html``
    expect(out).toContain("const v1 = html`<div><span>after inc</span></div>`;");
    expect(out).toContain("const v2 = html`<div><span>after nonnull</span></div>`;");
    expect(out).toContain("const v3 = html`<div><span>after prop</span></div>`;");
    expect(out).toContain("/baz`/g");
    expect(out).toContain("/qux`/g");
    expect(out).toContain("export default /def`/g;");
    expect(out).toContain("const r4 = a / /re`/.source.length;");
  });

  it("avoids ReDoS on pathological CSS/HTML inputs and keeps unterminated templates intact", () => {
    const hugeCss = `const s = css\`${"/* ".repeat(20_000)}${" ".repeat(20_000)}\`;`;
    const hugeHtml = `const h = html\`${"<!-- ".repeat(20_000)}${" ".repeat(20_000)}\`;`;
    const start = performance.now();
    const cssOut = minifyLitTemplates(hugeCss);
    const htmlOut = minifyLitTemplates(hugeHtml);
    const elapsedMs = performance.now() - start;

    expect(
      elapsedMs,
      `Expected linear-time minification, took ${elapsedMs.toFixed(1)}ms`,
    ).toBeLessThan(2500);
    expect(cssOut.startsWith("const s = css`/* ")).toBe(true);
    expect(htmlOut.startsWith("const h = html`<!-- ")).toBe(true);

    // Unterminated template at EOF preserves trailing text without synthesizing a closing backtick.
    const unclosed = "const broken = html`<div>unclosed";
    expect(minifyLitTemplates(unclosed)).toBe(unclosed);
  });
});

describe("compareDirectories", () => {
  it("detects stray symlinks, shadowed symlinks, missing dirs, and stale empty dirs", () => {
    const tmpRoot = makeTempDir("kc-compare-audit-");
    const expectedDir = path.join(tmpRoot, "expected");
    const actualDir = path.join(tmpRoot, "actual");
    fs.mkdirSync(path.join(expectedDir, "chunks"), { recursive: true });
    fs.mkdirSync(path.join(actualDir, "chunks"), { recursive: true });

    fs.writeFileSync(path.join(expectedDir, "entry.js"), "entry", "utf8");
    fs.writeFileSync(path.join(expectedDir, "chunks", "a.js"), "chunk-a", "utf8");

    // Missing actualDir reports all expected files as missing
    const missingDiff = compareDirectories(expectedDir, path.join(tmpRoot, "does-not-exist"));
    expect(missingDiff).toEqual({
      equal: false,
      expectedCount: 2,
      missing: ["chunks/a.js", "entry.js"],
      extra: [],
      changed: [],
    });

    // Populate actualDir with a broken symlink shadowing entry.js, an extra symlink, and a stale empty dir
    fs.symlinkSync(path.join(tmpRoot, "missing-target.js"), path.join(actualDir, "entry.js"));
    fs.writeFileSync(path.join(actualDir, "chunks", "a.js"), "chunk-a", "utf8");
    fs.symlinkSync(
      path.join(actualDir, "chunks", "a.js"),
      path.join(actualDir, "chunks", "rogue.js"),
    );
    fs.mkdirSync(path.join(actualDir, "stale-empty"), { recursive: true });

    expect(compareDirectories(expectedDir, actualDir)).toEqual({
      equal: false,
      expectedCount: 2,
      missing: [],
      changed: ["entry.js"],
      extra: ["chunks/rogue.js", "stale-empty/"],
    });
  });
});

describe("build.mjs CLI", () => {
  it("parses CLI args and handles --help, unknown flags, and symlinked script paths", () => {
    expect(parseCliArgs([])).toEqual({ check: false, help: false, unknownArgs: [] });
    expect(parseCliArgs(["--check"])).toEqual({ check: true, help: false, unknownArgs: [] });
    expect(parseCliArgs(["--help"])).toEqual({ check: false, help: true, unknownArgs: [] });
    expect(parseCliArgs(["-h"])).toEqual({ check: false, help: true, unknownArgs: [] });
    expect(parseCliArgs(["--watch"])).toEqual({
      check: false,
      help: false,
      unknownArgs: ["--watch"],
    });
    expect(parseCliArgs(["--check", "--chek", "extra"])).toEqual({
      check: true,
      help: false,
      unknownArgs: ["--chek", "extra"],
    });

    // Real subprocess: unknown flag exits 2 with error message and never runs a build
    const badRes = spawnSync(process.execPath, [BUILD_SCRIPT_PATH, "--watch"], {
      encoding: "utf8",
    });
    expect(badRes.status).toBe(2);
    expect(badRes.stderr).toMatch(/Unknown argument\(s\): --watch/);

    // Real subprocess: --help exits 0 with usage output
    const helpRes = spawnSync(process.execPath, [BUILD_SCRIPT_PATH, "--help"], {
      encoding: "utf8",
    });
    expect(helpRes.status).toBe(0);
    expect(helpRes.stdout).toMatch(/Usage: node frontend\/build\.mjs/);

    // Real subprocess via symlinked path still detects direct execution (e.g. macOS /tmp -> /private/tmp)
    const tmpRoot = makeTempDir("kc-cli-link-");
    const linkPath = path.join(tmpRoot, "build-link.mjs");
    fs.symlinkSync(BUILD_SCRIPT_PATH, linkPath);
    const linkRes = spawnSync(process.execPath, [linkPath, "--help"], {
      encoding: "utf8",
    });
    expect(linkRes.status).toBe(0);
    expect(linkRes.stdout).toMatch(/Usage: node frontend\/build\.mjs/);
  });
});

describe("runBuild", () => {
  it("builds a Lit-free eager entry closure with one dynamic lazy chunk per card and tile feature", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tmpRoot = makeTempDir("kc-build-lit-free-");
    const targetDir = path.join(tmpRoot, "bundle");

    const built = await runBuild({ check: false, targetOutdir: targetDir });
    expect(built).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.stringMatching(/^Built \d+ ESM files in /));
    expect(fs.readdirSync(tmpRoot)).toEqual(["bundle"]);

    const entryFile = path.join(targetDir, "kraut-control-strategy.js");
    expect(fs.existsSync(entryFile)).toBe(true);

    const entrySource = fs.readFileSync(entryFile, "utf8");
    expect(entrySource.startsWith(BUNDLE_BANNER)).toBe(true);

    // Walk the full static relative import closure from the eager entry bundle.
    const eagerFiles = collectStaticClosure(entryFile);
    expect(eagerFiles.size).toBeGreaterThanOrEqual(1);

    // Collect every dynamic lazy chunk imported across the eager entry closure.
    const dynamicChunks = [
      ...new Set(
        [...eagerFiles].flatMap((file) => {
          const src = fs.readFileSync(file, "utf8");
          return [...src.matchAll(DYNAMIC_REL_IMPORT_RE)].map((m) =>
            path.resolve(path.dirname(file), m[1]),
          );
        }),
      ),
    ];
    const allLazyTags = [
      ...CARD_METAS.map((meta) => meta.tagName),
      ...FEATURE_METAS.map((meta) => meta.tagName),
    ];
    expect(dynamicChunks).toHaveLength(allLazyTags.length);

    const dynamicBasenames = dynamicChunks.map((p) => path.basename(p));
    for (const chunkPath of dynamicChunks) {
      expect(fs.existsSync(chunkPath), `missing lazy chunk ${chunkPath}`).toBe(true);
      expect(eagerFiles.has(chunkPath), `card chunk statically imported: ${chunkPath}`).toBe(false);
    }

    // Verify every card in CARD_METAS and tile feature in FEATURE_METAS maps 1:1 to a lazy chunk.
    for (const tagName of allLazyTags) {
      const expectedStem = tagName.replace(/^kraut-control-/, "");
      const matchingChunks = dynamicBasenames.filter((name) =>
        new RegExp(`^${expectedStem}-[A-Z0-9]+\\.js$`).test(name),
      );
      expect(
        matchingChunks,
        `entry "${tagName}" must map to one lazy chunk (${expectedStem}-<HASH>.js)`,
      ).toHaveLength(1);
    }

    // Eager entry + static helper chunks must stay strictly free of Lit runtime code.
    for (const eagerPath of eagerFiles) {
      const contents = fs.readFileSync(eagerPath, "utf8");
      for (const marker of LIT_RUNTIME_MARKERS) {
        expect(
          contents,
          `eager file ${path.basename(eagerPath)} pulled in Lit runtime marker ${marker}`,
        ).not.toContain(marker);
      }
    }

    // Sanity check: Lit runtime markers genuinely exist in lazy chunks so the guard cannot pass vacuously.
    const lazyChunkDir = path.join(targetDir, "chunks");
    const lazyHasLit = fs
      .readdirSync(lazyChunkDir)
      .map((name) => path.join(lazyChunkDir, name))
      .filter((p) => !eagerFiles.has(p))
      .some((p) => {
        const text = fs.readFileSync(p, "utf8");
        return text.includes("lit-html") && text.includes("_$litType$");
      });
    expect(lazyHasLit).toBe(true);
  });

  it("handles concurrent builds, read-only --check staging, path normalization, and CWD invariance", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tmpRoot = makeTempDir("kc-build-audit-");

    // --check against a non-existent nested directory never creates the missing parent directory
    const nonexistentParent = path.join(tmpRoot, "never-created");
    const checkMissing = await runBuild({
      check: true,
      targetOutdir: path.join(nonexistentParent, "bundle"),
    });
    expect(checkMissing).toBe(false);
    expect(fs.existsSync(nonexistentParent)).toBe(false);

    // Filesystem root is rejected cleanly
    await expect(
      runBuild({ check: false, targetOutdir: path.parse(tmpRoot).root }),
    ).rejects.toThrow(/filesystem root/i);

    // Parallel builds into separate dirs and trailing `/.` path normalization succeed identically
    const outA = path.join(tmpRoot, "out-a");
    const outB = path.join(tmpRoot, "out-b");
    const [okA, okB] = await Promise.all([
      runBuild({ check: false, targetOutdir: `${outA}${path.sep}.` }),
      runBuild({ check: false, targetOutdir: outB }),
    ]);
    expect(okA).toBe(true);
    expect(okB).toBe(true);
    expect(compareDirectories(outA, outB).equal).toBe(true);

    // Concurrent --check calls against the same directory do not collide on stagedDir
    const checks = await Promise.all([
      runBuild({ check: true, targetOutdir: outA }),
      runBuild({ check: true, targetOutdir: outA }),
    ]);
    expect(checks).toEqual([true, true]);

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
    expect(cwdRes.status, cwdRes.stderr).toBe(0);
    expect(compareDirectories(outA, outOtherCwd).equal).toBe(true);
  });

  it("aligns ESBUILD_TARGET with tsconfig ES2023 and writes 0755/0644 bundle permissions", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(Object.isFrozen(ESBUILD_TARGET)).toBe(true);
    expect([...ESBUILD_TARGET]).toEqual(["es2023"]);

    const tsconfig = JSON.parse(fs.readFileSync(TSCONFIG_PATH, "utf8")) as {
      compilerOptions?: { target?: string; lib?: string[] };
    };
    const esLibs = (tsconfig.compilerOptions?.lib ?? []).filter((entry) =>
      /^ES(?:\d{4}|Next)(?:\.|$)/i.test(entry),
    );
    expect(tsconfig.compilerOptions?.target).toBe("ES2023");
    expect(esLibs).toEqual(["ES2023"]);

    // Ensure runBuild passes the exported target constant rather than a divergent literal.
    const buildSource = fs.readFileSync(BUILD_SCRIPT_PATH, "utf8");
    expect(buildSource).toMatch(/\btarget:\s*\[\.\.\.ESBUILD_TARGET\]/);

    const tmpRoot = makeTempDir("kc-build-perms-");
    const targetDir = path.join(tmpRoot, "bundle");
    // Simulate a legacy 0700 bundle directory replaced via atomic swap.
    fs.mkdirSync(targetDir, { mode: 0o700 });
    if (process.platform !== "win32") {
      fs.chmodSync(targetDir, 0o700);
    }

    const built = await runBuild({ check: false, targetOutdir: targetDir });
    expect(built).toBe(true);

    if (process.platform !== "win32") {
      const bundleMode = fs.statSync(targetDir).mode & 0o777;
      expect(bundleMode).toBe(0o755);
      expect(bundleMode & 0o055).toBe(0o055);

      const chunksDir = path.join(targetDir, "chunks");
      const chunksMode = fs.statSync(chunksDir).mode & 0o777;
      expect(chunksMode).toBe(0o755);

      const entryMode = fs.statSync(path.join(targetDir, "kraut-control-strategy.js")).mode & 0o777;
      expect(entryMode).toBe(0o644);

      const chunkFiles = fs.readdirSync(chunksDir);
      expect(chunkFiles.length).toBeGreaterThan(0);
      for (const chunkFile of chunkFiles) {
        const chunkMode = fs.statSync(path.join(chunksDir, chunkFile)).mode & 0o777;
        expect(chunkMode).toBe(0o644);
      }
    }
  });
});
