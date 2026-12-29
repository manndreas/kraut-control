import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";

import {
  buildExpectedOutputs,
  buildGuideOutputs,
  buildHowItWorks,
  checkGeneratedSvgs,
  escXml,
  extractInner,
  parseCliArgs,
  parseNumericRange,
  runGuideSvgGenerator,
  validateSvgMarkup,
  writeFileAtomically,
  writeGeneratedSvgs,
} from "../../tools/generate_guide_svgs.mjs";
import { renderSymptomSvg } from "../src/cards/field_guide/svgs.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "tools/generate_guide_svgs.mjs");
const REPO_DOCS_IMAGES = path.join(REPO_ROOT, "docs/images");

function withTempDir(fn: (tmpRoot: string) => void | Promise<void>): void | Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "kc-guide-svgs-audit-"));
  const cleanup = () => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  };
  try {
    const result = fn(tmpRoot);
    if (result && typeof (result as Promise<void>).then === "function") {
      return (result as Promise<void>).finally(cleanup);
    }
    cleanup();
    return undefined;
  } catch (err) {
    cleanup();
    throw err;
  }
}

test("parseCliArgs and CLI subprocess handle --check, --help, unknown flags, CWD, and symlinked script paths", () => {
  assert.deepEqual(parseCliArgs([]), { check: false, help: false, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["--check"]), { check: true, help: false, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["--help"]), { check: false, help: true, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["-h"]), { check: false, help: true, unknownArgs: [] });
  assert.deepEqual(parseCliArgs(["--chek"]), {
    check: false,
    help: false,
    unknownArgs: ["--chek"],
  });
  assert.deepEqual(parseCliArgs(["--check", "--dry-run", "extra"]), {
    check: true,
    help: false,
    unknownArgs: ["--dry-run", "extra"],
  });

  // Unknown flags fail cleanly with exit code 2 without generating or modifying files.
  const badRes = spawnSync(process.execPath, [SCRIPT_PATH, "--chek"], { encoding: "utf8" });
  assert.equal(badRes.status, 2);
  assert.match(badRes.stderr, /Unknown argument\(s\): --chek/);
  assert.match(badRes.stderr, /Usage: node tools\/generate_guide_svgs\.mjs/);

  // --help and -h print usage and exit 0.
  for (const flag of ["--help", "-h"]) {
    const helpRes = spawnSync(process.execPath, [SCRIPT_PATH, flag], { encoding: "utf8" });
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /Usage: node tools\/generate_guide_svgs\.mjs/);
  }

  // --check against committed docs/images/ passes from both repo root and an external CWD.
  for (const cwd of [REPO_ROOT, os.tmpdir()]) {
    const checkRes = spawnSync(process.execPath, [SCRIPT_PATH, "--check"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(checkRes.status, 0, checkRes.stderr);
    assert.match(
      checkRes.stdout,
      /Verified 17 handbook SVG diagrams and 2 README architecture SVGs are in sync\./,
    );
  }

  // Symlinked invocation path still detects direct execution (e.g. macOS /tmp -> /private/tmp).
  withTempDir((tmpRoot) => {
    const linkPath = path.join(tmpRoot, "generate-guide-svgs-link.mjs");
    fs.symlinkSync(SCRIPT_PATH, linkPath);
    const linkRes = spawnSync(process.execPath, [linkPath, "--help"], { encoding: "utf8" });
    assert.equal(linkRes.status, 0);
    assert.match(linkRes.stdout, /Usage: node tools\/generate_guide_svgs\.mjs/);
  });
});

test("SVG generation is deterministic across repeat in-process calls and byte-identical to committed assets", () => {
  // Prime svgs.ts's module-level ID disambiguator before invoking the generator.
  renderSymptomSvg("n_def");
  renderSymptomSvg("botrytis");

  const first = buildExpectedOutputs({ docsImagesDir: REPO_DOCS_IMAGES });
  const second = buildExpectedOutputs({ docsImagesDir: REPO_DOCS_IMAGES });
  const guideOnly = buildGuideOutputs();

  assert.equal(first.guideOutputs.length, 17);
  assert.equal(first.readmeOutputs.length, 2);
  assert.equal(first.entries.length, 19);
  assert.deepEqual(second.guideOutputs, first.guideOutputs);
  assert.deepEqual(second.readmeOutputs, first.readmeOutputs);
  assert.deepEqual(guideOnly, first.guideOutputs);

  for (const entry of first.entries) {
    validateSvgMarkup(entry.svg, entry.filename);
    assert.equal(entry.svg.startsWith("\uFEFF"), false, `${entry.filename}: no BOM`);
    assert.equal(entry.svg.includes("\r"), false, `${entry.filename}: LF-only`);
    assert.ok(entry.svg.includes('role="img"'), `${entry.filename}: role="img"`);
    assert.match(entry.svg, /aria-label="[^"]+"/, `${entry.filename}: non-empty aria-label`);
    assert.equal(
      /\bid="fg-[a-z0-9_-]+--\d+-/i.test(entry.svg),
      false,
      `${entry.filename}: no per-process --<seq> suffix drift`,
    );
    assert.equal(
      /\bvar\(\s*--/i.test(entry.svg),
      false,
      `${entry.filename}: no unresolved CSS custom property var(--...)`,
    );

    const onDisk = fs.readFileSync(entry.targetPath);
    assert.equal(
      Buffer.compare(onDisk, Buffer.from(entry.svg, "utf8")),
      0,
      `${entry.filename} matches committed disk bytes`,
    );
  }

  // Light and dark README architecture diagrams use distinct theme IDs; invalid themes throw.
  const light = buildHowItWorks("light");
  const dark = buildHowItWorks("dark");
  assert.ok(light.includes('id="hiw-light-hatch"'));
  assert.ok(dark.includes('id="hiw-dark-hatch"'));
  assert.notEqual(light, dark);
  assert.throws(
    () => buildHowItWorks("sepia" as "light"),
    /Invalid architecture diagram theme: sepia/,
  );
});

test("escXml, parseNumericRange, extractInner, and validateSvgMarkup enforce strict invariants", () => {
  // escXml escapes all 5 XML 1.0 predefined entities, strips illegal C0 controls, handles nullish.
  assert.equal(escXml(null), "");
  assert.equal(escXml(undefined), "");
  assert.equal(
    escXml(`a & b < c > d "e" 'f'`),
    "a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;",
  );
  assert.equal(escXml("ok\t\n\r\u0000\u0007\u000b\u001fend"), "ok\t\n\rend");

  // parseNumericRange accepts clean numeric ranges and rejects junk, inversions, or extra bounds.
  assert.deepEqual(parseNumericRange("5.6–6.2"), [5.6, 6.2]);
  assert.deepEqual(parseNumericRange(" 6.0 - 6.8 "), [6.0, 6.8]);
  assert.deepEqual(parseNumericRange("-5–-1"), [-5, -1]);
  assert.deepEqual(parseNumericRange("6.0–6.0"), [6.0, 6.0]);
  for (const bad of ["", "5.6–6.2abc", "6.8–6.0", "1-2-3", "NaN–5", "5–Infinity", "abc"]) {
    assert.throws(() => parseNumericRange(bad), /Invalid numeric range/);
  }
  assert.throws(() => parseNumericRange(null as unknown as string), /Invalid numeric range/);

  // extractInner strips outer <svg>, normalizes --<seq> suffixes, resolves legacy + --kc-*
  // surface/border tokens to static palette colors, and leaves unrelated custom vars intact.
  const rawInner = extractInner(
    '<svg viewBox="0 0 10 10"><rect fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))"/><rect fill="var(--kc-surface-recessed, rgba(127,127,127,0.06))" stroke="var(--kc-divider, var(--divider-color, rgba(127, 127, 127, 0.24)))"/><rect fill="var(--kc-surface-recessed)" stroke="var(--kc-border-strong, rgba(127, 127, 127, 0.36))"/><defs><linearGradient id="fg-n_def--7-bg"/></defs><path fill="url(#fg-n_def--7-bg)" stroke="var(--kc-accent)"/><path fill="var(--kc-surface-recessed-alt)"/></svg>',
  );
  assert.equal((rawInner.match(/fill="#f5f9f6"/g) ?? []).length, 3);
  assert.equal((rawInner.match(/stroke="#c7d8ca"/g) ?? []).length, 3);
  assert.equal(rawInner.includes("--secondary-background-color"), false);
  assert.equal(rawInner.includes("--kc-surface-recessed,"), false);
  assert.equal(rawInner.includes('var(--kc-surface-recessed)"'), false);
  assert.equal(rawInner.includes("--divider-color"), false);
  assert.equal(rawInner.includes("--kc-divider"), false);
  assert.equal(rawInner.includes("--kc-border-strong"), false);
  assert.ok(rawInner.includes('id="fg-n_def-bg"'));
  assert.ok(rawInner.includes('fill="url(#fg-n_def-bg)"'));
  assert.ok(rawInner.includes('stroke="var(--kc-accent)"'));
  assert.ok(rawInner.includes('fill="var(--kc-surface-recessed-alt)"'));

  // Live symptom SVGs emitted by svgs.ts resolve cleanly with zero leftover var(--...) tokens.
  const symptomInner = extractInner(renderSymptomSvg("n_def"));
  assert.ok(symptomInner.includes('fill="#f5f9f6"'));
  assert.ok(symptomInner.includes('stroke="#c7d8ca"'));
  assert.equal(/\bvar\(\s*--/i.test(symptomInner), false);

  assert.throws(() => extractInner("<div>not svg</div>"), /Failed to extract inner SVG/);
  assert.throws(() => extractInner(null as unknown as string), /expected string input/);

  // validateSvgMarkup accepts valid XML/SVG with entities, comments, and resolved url(#...) refs.
  const validSvg =
    '<svg xmlns="http://www.w3.org/2000/svg"><!-- safe comment --><defs><linearGradient id="g1"/></defs><rect fill="url(#g1)"/><text>A &amp; B &#60; &#x3e;</text></svg>\n';
  assert.doesNotThrow(() => validateSvgMarkup(validSvg, "valid.svg"));

  // validateSvgMarkup rejects every class of structural, escaping, encoding, and reference defect.
  const invalidCases: Array<[string, RegExp]> = [
    ["", /expected non-empty SVG string/],
    [`\uFEFF${validSvg}`, /UTF-8 BOM/],
    [validSvg.replaceAll("\n", "\r\n"), /LF-only/],
    ["<svg></svg>", /standalone <svg/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><path d="MNaN 10"/></svg>\n', /non-finite/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><text>undefined</text></svg>\n', /non-finite/],
    [
      '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="var(--kc-surface-recessed, rgba(127,127,127,0.06))"/></svg>\n',
      /unresolved CSS custom property/,
    ],
    ['<svg xmlns="http://www.w3.org/2000/svg"><text>A & B</text></svg>\n', /unescaped '&'/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><rect title="A & B"/></svg>\n', /unescaped '&'/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><rect title="a < b"/></svg>\n', /unescaped '<'/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><!-- unclosed</svg>\n', /unclosed XML comment/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><!-- a -- b --></svg>\n', /illegal '--'/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><text>1 < 2</text></svg>\n', /malformed tag/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><rect < /></svg>\n', /unexpected '<'/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><rect x="1</svg>\n', /unescaped '<' in attribute/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><g></rect></svg>\n', /mismatched closing tag/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><g></g x="1"></svg>\n', /cannot carry attributes/],
    ['<svg xmlns="http://www.w3.org/2000/svg"><svg></svg>\n', /unclosed XML tag/],
    ['<svg xmlns="http://www.w3.org/2000/svg"></svg><svg></svg>\n', /multiple root/],
    [
      '<svg xmlns="http://www.w3.org/2000/svg"><g id="dup"/><g id=\'dup\'/></svg>\n',
      /duplicate SVG id "dup"/,
    ],
    [
      '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(#missing)"/></svg>\n',
      /dangling SVG reference url\(#missing\)/,
    ],
  ];
  for (const [badSvg, pattern] of invalidCases) {
    assert.throws(() => validateSvgMarkup(badSvg, "bad.svg"), pattern);
  }
});

test("checkGeneratedSvgs is strictly read-only and detects drift, CRLF, BOM, extra files, directories, and symlinks", () => {
  withTempDir((tmpRoot) => {
    // 1. Checking a non-existent nested directory never creates it.
    const missingRoot = path.join(tmpRoot, "never-created", "images");
    const missingRes = checkGeneratedSvgs({ docsImagesDir: missingRoot, displayRoot: tmpRoot });
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.errors.length, 19);
    assert.equal(fs.existsSync(path.join(tmpRoot, "never-created")), false);

    // 2. Populate cleanly and verify baseline check passes.
    const docsImagesDir = path.join(tmpRoot, "docs", "images");
    const guideDir = path.join(docsImagesDir, "guide");
    writeGeneratedSvgs({ docsImagesDir, displayRoot: tmpRoot });
    const clean = checkGeneratedSvgs({ docsImagesDir, displayRoot: tmpRoot });
    assert.equal(clean.ok, true);
    assert.deepEqual(clean.errors, []);

    // 3. Content drift, CRLF drift, UTF-8 BOM drift, missing file, directory shadow, and extras.
    const ch00 = path.join(guideDir, "ch00-tent-airflow-setup.svg");
    const ch01 = path.join(guideDir, "ch01-lifecycle-photoperiod.svg");
    const ch02 = path.join(guideDir, "ch02-propagation-clones-breeding.svg");
    const ch03 = path.join(guideDir, "ch03-ppfd-dli-distance.svg");
    const ch04 = path.join(guideDir, "ch04-vpd-coupled-climate.svg");
    const hiwDark = path.join(docsImagesDir, "how-it-works-dark.svg");

    const ch00Orig = fs.readFileSync(ch00, "utf8");
    const ch01Orig = fs.readFileSync(ch01, "utf8");
    const ch02Orig = fs.readFileSync(ch02, "utf8");

    fs.writeFileSync(ch00, `${ch00Orig} `, "utf8");
    fs.writeFileSync(ch01, ch01Orig.replaceAll("\n", "\r\n"), "utf8");
    fs.writeFileSync(ch02, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ch02Orig)]));
    fs.unlinkSync(ch03);
    fs.unlinkSync(ch04);
    fs.mkdirSync(ch04);
    fs.writeFileSync(hiwDark, "<svg/>\n", "utf8");
    fs.writeFileSync(path.join(guideDir, "stray-extra.svg"), "<svg/>\n", "utf8");
    fs.writeFileSync(path.join(guideDir, "UPPER-EXTRA.SVG"), "<svg/>\n", "utf8");
    fs.symlinkSync(ch00, path.join(guideDir, "stray-link.txt"));

    const drifted = checkGeneratedSvgs({ docsImagesDir, displayRoot: tmpRoot });
    assert.equal(drifted.ok, false);
    assert.ok(
      drifted.errors.some(
        (e) => e.includes("Out-of-sync generated SVG") && e.includes("ch00-tent-airflow-setup.svg"),
      ),
    );
    assert.ok(
      drifted.errors.some(
        (e) =>
          e.includes("Out-of-sync generated SVG") && e.includes("ch01-lifecycle-photoperiod.svg"),
      ),
    );
    assert.ok(
      drifted.errors.some(
        (e) =>
          e.includes("Out-of-sync generated SVG") &&
          e.includes("ch02-propagation-clones-breeding.svg"),
      ),
    );
    assert.ok(
      drifted.errors.some(
        (e) => e.includes("Missing generated SVG") && e.includes("ch03-ppfd-dli-distance.svg"),
      ),
    );
    assert.ok(
      drifted.errors.some(
        (e) =>
          e.includes("Non-regular file at generated SVG path") &&
          e.includes("ch04-vpd-coupled-climate.svg"),
      ),
    );
    assert.ok(
      drifted.errors.some(
        (e) => e.includes("Out-of-sync generated SVG") && e.includes("how-it-works-dark.svg"),
      ),
    );
    assert.ok(
      drifted.errors.some(
        (e) => e.includes("Unexpected extra SVG") && e.includes("stray-extra.svg"),
      ),
    );
    assert.ok(
      drifted.errors.some(
        (e) => e.includes("Unexpected extra SVG") && e.includes("UPPER-EXTRA.SVG"),
      ),
    );
    assert.ok(
      drifted.errors.some((e) => e.includes("Unexpected symlink") && e.includes("stray-link.txt")),
    );

    // 4. Symlink at expected SVG paths (both valid matching target and dangling) are rejected.
    const symlinkDir = path.join(tmpRoot, "symlink-case", "images");
    const symlinkGuideDir = path.join(symlinkDir, "guide");
    writeGeneratedSvgs({ docsImagesDir: symlinkDir, displayRoot: tmpRoot });

    const validCopy = path.join(tmpRoot, "valid-copy.svg");
    const targetGuideSvg = path.join(symlinkGuideDir, "ch00-tent-airflow-setup.svg");
    fs.copyFileSync(targetGuideSvg, validCopy);
    fs.unlinkSync(targetGuideSvg);
    fs.symlinkSync(validCopy, targetGuideSvg);

    const danglingGuideSvg = path.join(symlinkGuideDir, "ch01-lifecycle-photoperiod.svg");
    fs.unlinkSync(danglingGuideSvg);
    fs.symlinkSync(path.join(tmpRoot, "does-not-exist.svg"), danglingGuideSvg);

    const readmeLink = path.join(symlinkDir, "how-it-works-light.svg");
    fs.unlinkSync(readmeLink);
    fs.symlinkSync(validCopy, readmeLink);

    const symRes = checkGeneratedSvgs({ docsImagesDir: symlinkDir, displayRoot: tmpRoot });
    assert.equal(symRes.ok, false);
    assert.ok(
      symRes.errors.some(
        (e) =>
          e.includes("Symlink at generated SVG path") && e.includes("ch00-tent-airflow-setup.svg"),
      ),
    );
    assert.ok(
      symRes.errors.some(
        (e) =>
          e.includes("Symlink at generated SVG path") &&
          e.includes("ch01-lifecycle-photoperiod.svg"),
      ),
    );
    assert.ok(
      symRes.errors.some(
        (e) => e.includes("Symlink at generated SVG path") && e.includes("how-it-works-light.svg"),
      ),
    );

    // 5. Symlinked or non-directory output directories are rejected cleanly.
    const linkedImages = path.join(tmpRoot, "linked-images");
    fs.symlinkSync(symlinkDir, linkedImages);
    const linkedDirRes = checkGeneratedSvgs({ docsImagesDir: linkedImages, displayRoot: tmpRoot });
    assert.equal(linkedDirRes.ok, false);
    assert.ok(linkedDirRes.errors.some((e) => e.includes("Symlink at output directory")));

    const fileAsImages = path.join(tmpRoot, "not-a-dir");
    fs.writeFileSync(fileAsImages, "plain file", "utf8");
    const nonDirRes = checkGeneratedSvgs({ docsImagesDir: fileAsImages, displayRoot: tmpRoot });
    assert.equal(nonDirRes.ok, false);
    assert.ok(nonDirRes.errors.some((e) => e.includes("Non-directory at output directory")));

    // 6. Symlinked guideDir inside a real docsImagesDir is rejected without traversing it.
    const realImagesWithLinkedGuide = path.join(tmpRoot, "real-images");
    fs.mkdirSync(realImagesWithLinkedGuide, { recursive: true });
    fs.symlinkSync(symlinkGuideDir, path.join(realImagesWithLinkedGuide, "guide"));
    const linkedGuideRes = checkGeneratedSvgs({
      docsImagesDir: realImagesWithLinkedGuide,
      displayRoot: tmpRoot,
    });
    assert.equal(linkedGuideRes.ok, false);
    assert.ok(linkedGuideRes.errors.some((e) => e.includes("Symlink at output directory")));

    // 7. Filesystem root is refused.
    assert.throws(
      () => checkGeneratedSvgs({ docsImagesDir: path.parse(tmpRoot).root }),
      /filesystem root/,
    );
  });
});

test("writeFileAtomically and writeGeneratedSvgs enforce atomic LF/no-BOM writes and pre-flight symlink safety", async () => {
  await withTempDir(async (tmpRoot) => {
    const dir = path.join(tmpRoot, "atomic");
    fs.mkdirSync(dir, { recursive: true });

    // Standalone atomic write rejects BOM, CR/CRLF, symlink target, directory target, symlinked parent.
    const plainTarget = path.join(dir, "sample.svg");
    writeFileAtomically(plainTarget, "<svg/>\n");
    assert.equal(fs.readFileSync(plainTarget, "utf8"), "<svg/>\n");
    assert.deepEqual(
      fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")),
      [],
    );

    assert.throws(() => writeFileAtomically(plainTarget, "\uFEFF<svg/>\n"), /UTF-8 BOM/);
    assert.throws(() => writeFileAtomically(plainTarget, "<svg/>\r\n"), /non-LF/);
    assert.throws(
      () => writeFileAtomically(plainTarget, null as unknown as string),
      /Expected string content/,
    );
    assert.throws(
      () => writeFileAtomically(path.join(tmpRoot, "missing-dir", "a.svg"), "<svg/>\n"),
      /does not exist or is not a directory/,
    );

    const sentinel = path.join(tmpRoot, "sentinel.txt");
    fs.writeFileSync(sentinel, "DO_NOT_TOUCH", "utf8");
    const symTarget = path.join(dir, "sym.svg");
    fs.symlinkSync(sentinel, symTarget);
    assert.throws(
      () => writeFileAtomically(symTarget, "<svg/>\n"),
      /Refusing to overwrite symlink/,
    );
    assert.equal(fs.readFileSync(sentinel, "utf8"), "DO_NOT_TOUCH");

    const dirTarget = path.join(dir, "dir.svg");
    fs.mkdirSync(dirTarget);
    assert.throws(
      () => writeFileAtomically(dirTarget, "<svg/>\n"),
      /Refusing to overwrite non-regular file/,
    );

    const symParent = path.join(tmpRoot, "sym-parent");
    fs.symlinkSync(dir, symParent);
    assert.throws(
      () => writeFileAtomically(path.join(symParent, "x.svg"), "<svg/>\n"),
      /symlinked directory/,
    );

    // Pre-flight rejection: a symlink at the LAST planned target aborts BEFORE mutating earlier files.
    const preflightImages = path.join(tmpRoot, "preflight", "images");
    const preflightGuide = path.join(preflightImages, "guide");
    fs.mkdirSync(preflightGuide, { recursive: true });
    const earlierFile = path.join(preflightGuide, "ch00-tent-airflow-setup.svg");
    fs.writeFileSync(earlierFile, "ORIGINAL_CONTENT", "utf8");
    const lastTarget = path.join(preflightImages, "how-it-works-dark.svg");
    fs.symlinkSync(sentinel, lastTarget);

    assert.throws(
      () => writeGeneratedSvgs({ docsImagesDir: preflightImages, displayRoot: tmpRoot }),
      /Refusing to write through symlink/,
    );
    assert.equal(fs.readFileSync(earlierFile, "utf8"), "ORIGINAL_CONTENT");
    assert.equal(fs.readFileSync(sentinel, "utf8"), "DO_NOT_TOUCH");

    // Pre-flight rejects directory shadowing target SVG, symlinked docsImagesDir, non-dir guideDir,
    // and intermediate symlink in nested guideDir.
    const dirShadowImages = path.join(tmpRoot, "dir-shadow", "images");
    const dirShadowGuide = path.join(dirShadowImages, "guide");
    fs.mkdirSync(path.join(dirShadowGuide, "ch00-tent-airflow-setup.svg"), { recursive: true });
    assert.throws(
      () => writeGeneratedSvgs({ docsImagesDir: dirShadowImages, displayRoot: tmpRoot }),
      /Refusing to overwrite non-regular file/,
    );

    const linkedDocsImages = path.join(tmpRoot, "linked-docs-images");
    fs.symlinkSync(dir, linkedDocsImages);
    assert.throws(
      () => writeGeneratedSvgs({ docsImagesDir: linkedDocsImages, displayRoot: tmpRoot }),
      /Symlink at output directory/,
    );

    const fileGuideImages = path.join(tmpRoot, "file-guide-images");
    fs.mkdirSync(fileGuideImages, { recursive: true });
    fs.writeFileSync(path.join(fileGuideImages, "guide"), "not-a-dir", "utf8");
    assert.throws(
      () => writeGeneratedSvgs({ docsImagesDir: fileGuideImages, displayRoot: tmpRoot }),
      /Non-directory at output directory/,
    );

    const nestedImages = path.join(tmpRoot, "nested-images");
    const realSub = path.join(tmpRoot, "real-sub");
    fs.mkdirSync(nestedImages, { recursive: true });
    fs.mkdirSync(realSub, { recursive: true });
    fs.symlinkSync(realSub, path.join(nestedImages, "mid"));
    assert.throws(
      () =>
        writeGeneratedSvgs({
          docsImagesDir: nestedImages,
          guideDir: path.join(nestedImages, "mid", "guide"),
          displayRoot: tmpRoot,
        }),
      /Symlink at output directory/,
    );
    assert.throws(
      () => writeGeneratedSvgs({ docsImagesDir: path.parse(tmpRoot).root }),
      /filesystem root/,
    );

    // Full generator round-trip via runGuideSvgGenerator (write -> check -> drift error log).
    const roundTripImages = path.join(tmpRoot, "roundtrip", "images");
    const logs: string[] = [];
    const errs: string[] = [];

    const writeRes = runGuideSvgGenerator({
      check: false,
      docsImagesDir: roundTripImages,
      displayRoot: tmpRoot,
      log: (msg) => logs.push(msg),
      error: (msg) => errs.push(msg),
    });
    assert.equal(writeRes.ok, true);
    assert.equal(errs.length, 0);
    assert.match(logs[0] ?? "", /Generated 17 handbook SVG diagrams/);

    const verifyRes = runGuideSvgGenerator({
      check: true,
      docsImagesDir: roundTripImages,
      displayRoot: tmpRoot,
      log: (msg) => logs.push(msg),
      error: (msg) => errs.push(msg),
    });
    assert.equal(verifyRes.ok, true);
    assert.match(logs[1] ?? "", /Verified 17 handbook SVG diagrams and 2 README architecture SVGs/);

    // Verify no leftover .tmp files exist in either directory.
    assert.deepEqual(
      fs.readdirSync(roundTripImages).filter((f) => f.endsWith(".tmp")),
      [],
    );
    assert.deepEqual(
      fs.readdirSync(path.join(roundTripImages, "guide")).filter((f) => f.endsWith(".tmp")),
      [],
    );

    // Mutate one file and confirm runGuideSvgGenerator({ check: true }) logs errors + regen hint.
    fs.writeFileSync(path.join(roundTripImages, "how-it-works-light.svg"), "<svg/>\n", "utf8");
    const failRes = runGuideSvgGenerator({
      check: true,
      docsImagesDir: roundTripImages,
      displayRoot: tmpRoot,
      log: (msg) => logs.push(msg),
      error: (msg) => errs.push(msg),
    });
    assert.equal(failRes.ok, false);
    assert.ok(errs.some((e) => e.includes("ERROR: Out-of-sync generated SVG")));
    assert.ok(errs.some((e) => e.includes("make svg-gen")));

    // Custom non-nested guideDir and concurrent writes succeed without collisions.
    const splitImages = path.join(tmpRoot, "split-images");
    const splitGuide = path.join(tmpRoot, "split-guide");
    const [r1, r2] = await Promise.all([
      Promise.resolve().then(() =>
        writeGeneratedSvgs({ docsImagesDir: splitImages, guideDir: splitGuide }),
      ),
      Promise.resolve().then(() =>
        writeGeneratedSvgs({ docsImagesDir: splitImages, guideDir: splitGuide }),
      ),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(checkGeneratedSvgs({ docsImagesDir: splitImages, guideDir: splitGuide }).ok, true);
    assert.deepEqual(
      fs.readdirSync(splitGuide).filter((f) => f.endsWith(".tmp")),
      [],
    );
  });
});
