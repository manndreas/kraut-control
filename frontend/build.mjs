#!/usr/bin/env node
/**
 * Deterministic esbuild code-splitting bundler for KrautControl's TypeScript + Lit frontend.
 *
 * Compiles `frontend/src/index.ts` into a tiny eager entry module at
 * `custom_components/kraut_control/frontend/bundle/kraut-control-strategy.js`
 * plus immutable, content-hashed lazy card chunks under `bundle/chunks/`.
 */

import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const repoRoot = path.resolve(import.meta.dirname, "..");
const entryPoint = path.join(repoRoot, "frontend/src/index.ts");
const outdir = path.join(repoRoot, "custom_components/kraut_control/frontend/bundle");

/**
 * Conservatively minify Lit `css\`...\`` and `html\`...\`` tagged template
 * literals without altering CSS `calc()` spacing, quoted strings, or text nodes.
 */
function minifyLitTemplates(source) {
  let out = "";
  let i = 0;
  const n = source.length;

  while (i < n) {
    // Detect `css\`` or `html\`` preceded by a non-identifier char
    const prev = i > 0 ? source[i - 1] : " ";
    const isBoundary = !/[A-Za-z0-9_$]/.test(prev);
    let tag = null;
    if (isBoundary && source.startsWith("css`", i)) {
      tag = "css";
    } else if (isBoundary && source.startsWith("html`", i)) {
      tag = "html";
    }

    if (!tag) {
      out += source[i];
      i += 1;
      continue;
    }

    out += `${tag}\``;
    i += tag.length + 1;

    // Walk template literal handling `${ ... }` expressions with nested braces/strings
    let segment = "";
    const flushSegment = () => {
      if (!segment) return;
      if (tag === "css") {
        // Strip block comments and collapse multi-line indentation safely
        // (never strip space before `:` so descendant pseudo-selectors stay intact)
        out += segment
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\s*\n\s*/g, " ")
          .replace(/\s{2,}/g, " ")
          .replace(/\s*([{};])\s*/g, "$1")
          .replace(/;}/g, "}");
      } else {
        // Only strip whitespace strictly between HTML tags across newlines
        out += segment.replace(/>\s*\n\s*</g, "><").replace(/\s*\n\s*/g, " ");
      }
      segment = "";
    };

    while (i < n) {
      const ch = source[i];
      if (ch === "\\") {
        segment += source.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "`") {
        flushSegment();
        out += "`";
        i += 1;
        break;
      }
      if (ch === "$" && source[i + 1] === "{") {
        flushSegment();
        out += "${";
        i += 2;
        let depth = 1;
        while (i < n && depth > 0) {
          const ec = source[i];
          if (ec === "'" || ec === '"' || ec === "`") {
            const quote = ec;
            out += ec;
            i += 1;
            while (i < n) {
              const sc = source[i];
              out += sc;
              if (sc === "\\" && i + 1 < n) {
                out += source[i + 1];
                i += 2;
                continue;
              }
              i += 1;
              if (sc === quote) break;
            }
            continue;
          }
          if (ec === "{") depth += 1;
          else if (ec === "}") depth -= 1;
          out += ec;
          i += 1;
        }
        continue;
      }
      segment += ch;
      i += 1;
    }
  }
  return out;
}

const litTemplateMinifyPlugin = {
  name: "lit-template-minify",
  setup(pluginBuild) {
    pluginBuild.onLoad({ filter: /\.ts$/ }, async (args) => {
      const raw = await fs.promises.readFile(args.path, "utf8");
      if (!raw.includes("css`") && !raw.includes("html`")) {
        return undefined;
      }
      return {
        contents: minifyLitTemplates(raw),
        loader: "ts",
      };
    });
  },
};

fs.rmSync(outdir, { recursive: true, force: true });

const result = await build({
  entryPoints: { "kraut-control-strategy": entryPoint },
  outdir,
  bundle: true,
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  legalComments: "none",
  metafile: true,
  plugins: [litTemplateMinifyPlugin],
  banner: {
    js: "// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.",
  },
});

const outputs = Object.entries(result.metafile.outputs).sort((a, b) => a[0].localeCompare(b[0]));
let totalBytes = 0;
let entryBytes = 0;
for (const [relPath, meta] of outputs) {
  totalBytes += meta.bytes;
  if (relPath.endsWith("kraut-control-strategy.js")) {
    entryBytes = meta.bytes;
  }
}
console.log(
  `Built ${outputs.length} ESM files in ${path.relative(repoRoot, outdir)} (entry: ${(entryBytes / 1024).toFixed(1)} KB, total: ${(totalBytes / 1024).toFixed(1)} KB)`,
);
