#!/usr/bin/env node
/**
 * Deterministic esbuild bundler for KrautControl's TypeScript + Lit frontend.
 *
 * Compiles `frontend/src/index.ts` into a single compact ES module shipped at
 * `custom_components/kraut_control/frontend/kraut-control-strategy.js`.
 */

import path from "node:path";
import { build } from "esbuild";

const repoRoot = path.resolve(import.meta.dirname, "..");
const entryPoint = path.join(repoRoot, "frontend/src/index.ts");
const outfile = path.join(
  repoRoot,
  "custom_components/kraut_control/frontend/kraut-control-strategy.js",
);

const result = await build({
  entryPoints: [entryPoint],
  outfile,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  legalComments: "none",
  metafile: true,
  banner: {
    js: "// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.",
  },
});

const outMeta = Object.values(result.metafile.outputs)[0];
const kb = outMeta ? (outMeta.bytes / 1024).toFixed(1) : "?";
console.log(
  `Built ${path.relative(repoRoot, outfile)} (${kb} KB)`,
);
