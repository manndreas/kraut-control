import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { afterEach, describe, expectTypeOf, test, vi } from "vitest";

import { runBuild } from "../build.mjs";
import {
  resolveLocaleVersionQuery,
  setLocaleVersionQuery,
} from "../src/cards/field_guide/locale_controller.ts";
import { CARD_METAS } from "../src/cards/meta.ts";
import { FEATURE_METAS } from "../src/features/meta.ts";
import { captureBundleVersionQuery, extractBundleVersionQuery } from "../src/index.ts";
import type { CustomCardFeatureRegistration, CustomCardRegistration } from "../src/types.ts";

const INDEX_SOURCE_PATH = path.resolve(import.meta.dirname, "../src/index.ts");
const STRATEGY_TAGS = [
  "ll-strategy-dashboard-kraut-control",
  "ll-strategy-view-kraut-control",
  "ll-strategy-section-kraut-control",
] as const;

const savedGlobalQuery = globalThis.__kcBundleVersionQuery;
const savedCustomCards = window.customCards;
const savedCustomCardFeatures = window.customCardFeatures;

function restoreGlobalVersionQueryDescriptor(): void {
  const desc = Object.getOwnPropertyDescriptor(globalThis, "__kcBundleVersionQuery");
  if (desc && (!desc.writable || desc.get || desc.set)) {
    Object.defineProperty(globalThis, "__kcBundleVersionQuery", {
      value: savedGlobalQuery,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    return;
  }
  globalThis.__kcBundleVersionQuery = savedGlobalQuery;
}

afterEach(() => {
  vi.unstubAllGlobals();
  restoreGlobalVersionQueryDescriptor();
  window.customCards = savedCustomCards;
  window.customCardFeatures = savedCustomCardFeatures;
  setLocaleVersionQuery(null);
  vi.resetModules();
});

describe("extractBundleVersionQuery", () => {
  test("extracts validated ?v=... tokens and strips unrelated or sensitive query parameters", () => {
    assert.equal(
      extractBundleVersionQuery(
        "https://ha.local:8123/kraut_control_static/kraut-control-strategy.js?v=0.14.0-a1b2c3d4",
      ),
      "?v=0.14.0-a1b2c3d4",
    );
    assert.equal(
      extractBundleVersionQuery("http://homeassistant.local:8123/bundle.js?v=0"),
      "?v=0",
    );
    assert.equal(
      extractBundleVersionQuery("file:///opt/kraut/index.ts?v=1.2.3-rc.1_dev#section"),
      "?v=1.2.3-rc.1_dev",
    );
    assert.equal(
      extractBundleVersionQuery("capacitor://localhost/bundle.js?v=2026.12.3"),
      "?v=2026.12.3",
    );
    assert.equal(
      extractBundleVersionQuery(
        "https://ha.local/kraut-control-strategy.js?hacstag=98765&v=0.14.0-deadbeef&authSig=secret",
      ),
      "?v=0.14.0-deadbeef",
    );
    assert.equal(
      extractBundleVersionQuery("https://ha.local/bundle.js?v=1.2.3%2Bbuild.7-abcd1234"),
      "?v=1.2.3%2Bbuild.7-abcd1234",
    );
    const maxLenToken = `v${"9".repeat(127)}`;
    assert.equal(
      extractBundleVersionQuery(`https://ha.local/bundle.js?v=${maxLenToken}`),
      `?v=${maxLenToken}`,
    );
  });

  test("returns undefined for missing, unrelated, malformed, oversized, or non-asset URLs", () => {
    const rejectedInputs: unknown[] = [
      undefined,
      null,
      "",
      "   ",
      42,
      {},
      "not-a-url",
      "not-a-url?v=1.0.0",
      "/kraut_control_static/kraut-control-strategy.js?v=0.14.0",
      "http://[::1",
      "https://ha.local/kraut-control-strategy.js",
      "https://ha.local/kraut-control-strategy.js?",
      "https://ha.local/kraut-control-strategy.js?hacstag=123456",
      "https://ha.local/kraut-control-strategy.js?foo=bar&baz=1",
      "https://ha.local/kraut-control-strategy.js?V=0.14.0",
      "https://ha.local/kraut-control-strategy.js?v=",
      "https://ha.local/kraut-control-strategy.js?v=%20",
      "https://ha.local/kraut-control-strategy.js?v=1.0.0+build",
      "https://ha.local/kraut-control-strategy.js?v=%200.14.0",
      "https://ha.local/kraut-control-strategy.js?v=0.14.0%20",
      "https://ha.local/kraut-control-strategy.js?v=..",
      "https://ha.local/kraut-control-strategy.js?v=.hidden",
      "https://ha.local/kraut-control-strategy.js?v=-leading-dash",
      "https://ha.local/kraut-control-strategy.js?v=../etc/passwd",
      "https://ha.local/kraut-control-strategy.js?v=0.14.0/extra",
      "https://ha.local/kraut-control-strategy.js?v=0.14.0%26inject=1",
      "https://ha.local/kraut-control-strategy.js?v=0.14.0%23hash",
      "https://ha.local/kraut-control-strategy.js?v=0.14.0%3Fextra=1",
      "https://ha.local/kraut-control-strategy.js?v=0.14.0%0d%0aX-Test:1",
      "https://ha.local/kraut-control-strategy.js?v=<script>",
      `https://ha.local/kraut-control-strategy.js?v=${"a".repeat(129)}`,
      "data:text/javascript,//?v=0.14.0",
      "javascript:void(0)?v=0.14.0",
      "blob:https://ha.local/550e8400-e29b-41d4-a716-446655440000?v=0.14.0",
      "about:blank?v=0.14.0",
      "mailto:grower@example.invalid?v=0.14.0",
    ];

    for (const candidate of rejectedInputs) {
      assert.equal(
        extractBundleVersionQuery(candidate),
        undefined,
        `Expected undefined for ${String(candidate)}`,
      );
    }
  });

  test("degrades cleanly when global URL is missing, non-constructable, or throws", () => {
    const validUrl = "https://ha.local/kraut-control-strategy.js?v=0.14.0-a1b2c3d4";

    for (const brokenUrlGlobal of [
      undefined,
      null,
      {},
      () => {
        throw new Error("URL unavailable");
      },
      class BrokenUrl {
        searchParams = undefined;
      },
    ]) {
      vi.stubGlobal("URL", brokenUrlGlobal);
      assert.equal(extractBundleVersionQuery(validUrl), undefined);
    }
  });
});

describe("captureBundleVersionQuery", () => {
  test("persists validated ?v=... without clobbering existing values on missing or unrelated queries", () => {
    expectTypeOf<(typeof globalThis)["__kcBundleVersionQuery"]>().toEqualTypeOf<
      string | undefined
    >();
    globalThis.__kcBundleVersionQuery = undefined;

    assert.equal(
      captureBundleVersionQuery("https://ha.local/kraut-control-strategy.js?hacstag=555"),
      undefined,
    );
    assert.equal(globalThis.__kcBundleVersionQuery, undefined);

    assert.equal(
      captureBundleVersionQuery(
        "https://ha.local/kraut-control-strategy.js?foo=1&v=0.14.0-a1b2c3d4&bar=2",
      ),
      "?v=0.14.0-a1b2c3d4",
    );
    assert.equal(globalThis.__kcBundleVersionQuery, "?v=0.14.0-a1b2c3d4");
    assert.equal(resolveLocaleVersionQuery(), "?v=0.14.0-a1b2c3d4");

    // Subsequent duplicate loads without `?v=` or with malformed `?v=` preserve the captured token.
    assert.equal(
      captureBundleVersionQuery("https://ha.local/kraut-control-strategy.js"),
      undefined,
    );
    assert.equal(
      captureBundleVersionQuery("https://ha.local/kraut-control-strategy.js?hacstag=999"),
      undefined,
    );
    assert.equal(
      captureBundleVersionQuery("https://ha.local/kraut-control-strategy.js?v=bad/value"),
      undefined,
    );
    assert.equal(globalThis.__kcBundleVersionQuery, "?v=0.14.0-a1b2c3d4");

    // A newer valid cache-buster token updates globalThis cleanly.
    assert.equal(
      captureBundleVersionQuery("https://ha.local/kraut-control-strategy.js?v=0.15.0-deadbeef"),
      "?v=0.15.0-deadbeef",
    );
    assert.equal(globalThis.__kcBundleVersionQuery, "?v=0.15.0-deadbeef");
  });

  test("handles read-only globalThis properties and missing globalThis runtimes without throwing", () => {
    Object.defineProperty(globalThis, "__kcBundleVersionQuery", {
      value: "?v=existing",
      writable: false,
      enumerable: true,
      configurable: true,
    });

    assert.equal(
      captureBundleVersionQuery("https://ha.local/kraut-control-strategy.js?v=0.14.0-a1b2c3d4"),
      undefined,
    );
    assert.equal(globalThis.__kcBundleVersionQuery, "?v=existing");

    // Simulate a restricted realm where `globalThis` itself is not defined.
    const sandbox = vm.createContext({ URL });
    vm.runInContext("delete globalThis;", sandbox);
    const fnSource = `
      const BUNDLE_VERSION_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
      const NON_ASSET_PROTOCOLS = new Set(["about:", "blob:", "data:", "javascript:", "mailto:"]);
      ${extractBundleVersionQuery.toString()}
      ${captureBundleVersionQuery.toString()}
      captureBundleVersionQuery("https://ha.local/kraut-control-strategy.js?v=0.14.0-a1b2c3d4");
    `;
    assert.equal(vm.runInContext(fnSource, sandbox), undefined);
  });
});

describe("frontend entry bootstrap", () => {
  test("registers strategies before lazy cards and remains idempotent across repeated imports", async () => {
    const defined = new Map<string, CustomElementConstructor>();
    const defineOrder: string[] = [];
    const isolatedRegistry = {
      get: (name: string) => defined.get(name),
      define: (name: string, ctor: CustomElementConstructor) => {
        if (defined.has(name)) {
          throw new Error(`Duplicate define for ${name}`);
        }
        defined.set(name, ctor);
        defineOrder.push(name);
      },
    };
    const isolatedCards: CustomCardRegistration[] = [];
    const isolatedFeatures: CustomCardFeatureRegistration[] = [];

    vi.stubGlobal("customElements", isolatedRegistry);
    window.customCards = isolatedCards;
    window.customCardFeatures = isolatedFeatures;
    globalThis.__kcBundleVersionQuery = "?v=0.14.0-existing";
    vi.resetModules();

    await import("../src/index.ts");

    const expectedCardTags = CARD_METAS.map((meta) => meta.tagName);
    const expectedFeatureTags = FEATURE_METAS.map((meta) => meta.tagName);
    const expectedLazyTags = [...expectedCardTags, ...expectedFeatureTags];
    assert.deepEqual(defineOrder.slice(0, STRATEGY_TAGS.length), [...STRATEGY_TAGS]);
    assert.deepEqual(defineOrder.slice(STRATEGY_TAGS.length), expectedLazyTags);
    assert.deepEqual(
      isolatedCards.map((card) => card.type),
      expectedCardTags,
    );
    assert.deepEqual(
      isolatedFeatures.map((feature) => feature.type),
      expectedFeatureTags,
    );
    // Importing without `?v=` in `import.meta.url` must never clobber an existing captured query.
    assert.equal(globalThis.__kcBundleVersionQuery, "?v=0.14.0-existing");

    // Re-importing the entry module must be a no-op without duplicates or throws.
    vi.resetModules();
    await import("../src/index.ts");
    assert.equal(defineOrder.length, STRATEGY_TAGS.length + expectedLazyTags.length);
    assert.equal(isolatedCards.length, expectedCardTags.length);
    assert.equal(isolatedFeatures.length, expectedFeatureTags.length);
    assert.equal(globalThis.__kcBundleVersionQuery, "?v=0.14.0-existing");
  });

  test("tolerates non-browser environments missing customElements and window", async () => {
    vi.stubGlobal("customElements", undefined);
    vi.stubGlobal("window", undefined);
    globalThis.__kcBundleVersionQuery = undefined;
    vi.resetModules();

    await assert.doesNotReject(() => import("../src/index.ts"));
    assert.equal(globalThis.__kcBundleVersionQuery, undefined);
  });

  test("keeps index.ts cast-free, enforces lean eager bundle budget, and captures real ESM ?v=... before card registration", async () => {
    const src = fs.readFileSync(INDEX_SOURCE_PATH, "utf8");
    assert.equal(src.includes("globalThis as"), false);
    assert.equal(/\bfrom\s+["']lit["']/.test(src), false);
    assert.equal(/import\s+["']\.\/cards\/(?!lazy_wrappers\.ts)/.test(src), false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kc-index-budget-"));
    try {
      const ok = await runBuild({ check: false, targetOutdir: tmpDir });
      assert.equal(ok, true);
      const entryPath = path.join(tmpDir, "kraut-control-strategy.js");
      const entryJs = fs.readFileSync(entryPath, "utf8");
      const entryBytes = Buffer.byteLength(entryJs, "utf8");
      assert.ok(
        entryBytes > 2_000 && entryBytes < 16_000,
        `Unexpected eager entry size: ${entryBytes} B`,
      );
      assert.equal(entryJs.includes("LitElement"), false);
      assert.equal(entryJs.includes("lit-html"), false);
      for (const meta of CARD_METAS) {
        assert.ok(
          entryJs.includes(`"${meta.tagName}"`),
          `Expected lazy loader entry for ${meta.tagName}`,
        );
      }
      for (const meta of FEATURE_METAS) {
        assert.ok(
          entryJs.includes(`"${meta.tagName}"`),
          `Expected lazy loader entry for ${meta.tagName}`,
        );
      }
      const chunkFiles = fs
        .readdirSync(path.join(tmpDir, "chunks"))
        .filter((f) => f.endsWith(".js"));
      assert.ok(chunkFiles.length >= CARD_METAS.length + FEATURE_METAS.length);

      // Execute the real compiled ESM entry in Node with actual `?v=...` query strings on `import.meta.url`.
      const entryUrl = pathToFileURL(entryPath).href;
      const probeScript = `
        const defined = new Map();
        const defineLog = [];
        globalThis.HTMLElement = class HTMLElement {};
        globalThis.window = { customCards: [], customCardFeatures: [] };
        globalThis.customElements = {
          get: (name) => defined.get(name),
          define: (name, ctor) => {
            if (defined.has(name)) throw new Error("Duplicate define: " + name);
            defined.set(name, ctor);
            defineLog.push({ tag: name, queryAtDefine: globalThis.__kcBundleVersionQuery ?? null });
          },
        };
        const base = ${JSON.stringify(entryUrl)};
        await import(base + "?hacstag=111&v=0.14.0-a1b2c3d4&authSig=secret");
        const firstCount = defineLog.length;
        const firstCardCount = globalThis.window.customCards.length;
        const firstFeatureCount = globalThis.window.customCardFeatures.length;
        // Duplicate loads with unrelated query or no query must stay idempotent and keep ?v=...
        await import(base + "?hacstag=222");
        await import(base);
        const queryAfterUnrelated = globalThis.__kcBundleVersionQuery;
        // Loading with a newer valid ?v=... refreshes globalThis.__kcBundleVersionQuery without duplicating registrations.
        await import(base + "?v=0.15.0-deadbeef");
        console.log(JSON.stringify({
          defineLog,
          firstCount,
          finalCount: defineLog.length,
          firstCardCount,
          finalCardCount: globalThis.window.customCards.length,
          firstFeatureCount,
          finalFeatureCount: globalThis.window.customCardFeatures.length,
          queryAfterUnrelated,
          finalQuery: globalThis.__kcBundleVersionQuery,
        }));
      `;
      const res = spawnSync(process.execPath, ["--input-type=module", "-e", probeScript], {
        encoding: "utf8",
      });
      assert.equal(res.status, 0, res.stderr);
      const report = JSON.parse(res.stdout.trim()) as {
        defineLog: Array<{ tag: string; queryAtDefine: string | null }>;
        firstCount: number;
        finalCount: number;
        firstCardCount: number;
        finalCardCount: number;
        firstFeatureCount: number;
        finalFeatureCount: number;
        queryAfterUnrelated: string | undefined;
        finalQuery: string | undefined;
      };
      const expectedCardTags = CARD_METAS.map((meta) => meta.tagName);
      const expectedFeatureTags = FEATURE_METAS.map((meta) => meta.tagName);
      const expectedLazyTags = [...expectedCardTags, ...expectedFeatureTags];
      assert.deepEqual(
        report.defineLog.slice(0, STRATEGY_TAGS.length).map((e) => e.tag),
        [...STRATEGY_TAGS],
      );
      assert.deepEqual(
        report.defineLog.slice(STRATEGY_TAGS.length).map((e) => e.tag),
        expectedLazyTags,
      );
      for (const cardEntry of report.defineLog.slice(STRATEGY_TAGS.length)) {
        assert.equal(
          cardEntry.queryAtDefine,
          "?v=0.14.0-a1b2c3d4",
          `Expected ?v=... to be captured before defining ${cardEntry.tag}`,
        );
      }
      assert.equal(report.finalCount, report.firstCount);
      assert.equal(report.firstCardCount, expectedCardTags.length);
      assert.equal(report.finalCardCount, expectedCardTags.length);
      assert.equal(report.firstFeatureCount, expectedFeatureTags.length);
      assert.equal(report.finalFeatureCount, expectedFeatureTags.length);
      assert.equal(report.queryAfterUnrelated, "?v=0.14.0-a1b2c3d4");
      assert.equal(report.finalQuery, "?v=0.15.0-deadbeef");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
