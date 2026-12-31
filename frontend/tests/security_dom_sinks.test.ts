/**
 * Static DOM-sink allowlist guard for ``frontend/src/**`` (excluding generated code).
 *
 * Ensures raw HTML/SVG/code-execution sinks never creep into new card modules and
 * stay confined to the 12 audited sanitized-Markdown / static-SVG call sites.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const FRONTEND_SRC_DIR = path.join(REPO_ROOT, "frontend", "src");
const GENERATED_DIR = path.join(FRONTEND_SRC_DIR, "generated");

const ALLOWED_DOM_SINK_COUNTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "frontend/src/cards/field_guide/tabs/ai_check_results.ts": { unsafeHTML: 1 },
  "frontend/src/cards/field_guide/tabs/diagnostics.ts": { unsafeHTML: 6, unsafeSVG: 4 },
  "frontend/src/cards/journal/render_items.ts": { unsafeHTML: 1 },
};

const RAW_SINK_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["unsafeHTML", /\bunsafeHTML\s*\(/g],
  ["unsafeSVG", /\bunsafeSVG\s*\(/g],
  ["innerHTML", /\.\s*innerHTML\b/g],
  ["outerHTML", /\.\s*outerHTML\b/g],
  ["insertAdjacentHTML", /\.\s*insertAdjacentHTML\s*\(/g],
  ["document.write", /\bdocument\s*\.\s*write(?:ln)?\s*\(/g],
  ["dangerouslySetInnerHTML", /\bdangerouslySetInnerHTML\b/g],
  ["eval", /(?<![.\w])eval\s*\(/g],
  ["new Function", /\bnew\s+Function\s*\(/g],
];

function collectTsFiles(dir: string, out: string[] = []): string[] {
  const entries = readdirSync(dir).sort();
  for (const name of entries) {
    const full = path.join(dir, name);
    if (full === GENERATED_DIR) continue;
    const st = statSync(full, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) {
      collectTsFiles(full, out);
    } else if (st.isFile() && name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("Frontend static DOM-sink allowlist guard", () => {
  it("restricts raw DOM/code sinks in frontend/src/**/*.ts to the 12 audited call sites", () => {
    const files = collectTsFiles(FRONTEND_SRC_DIR);
    expect(files.length).toBeGreaterThan(50);

    const actual: Record<string, Record<string, number>> = {};
    for (const filePath of files) {
      const rel = path.relative(REPO_ROOT, filePath).split(path.sep).join("/");
      const text = readFileSync(filePath, "utf8");
      const counts: Record<string, number> = {};
      for (const [sinkName, pattern] of RAW_SINK_PATTERNS) {
        const matches = text.match(pattern);
        if (matches && matches.length > 0) {
          counts[sinkName] = matches.length;
        }
      }
      if (Object.keys(counts).length > 0) {
        actual[rel] = counts;
      }
    }

    expect(actual).toEqual(ALLOWED_DOM_SINK_COUNTS);

    const totalSinks = Object.values(actual).reduce(
      (sum, fileCounts) => sum + Object.values(fileCounts).reduce((a, b) => a + b, 0),
      0,
    );
    expect(totalSinks).toBe(12);
  });
});
