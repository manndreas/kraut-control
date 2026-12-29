import assert from "node:assert/strict";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";

import {
  type CameraSkippedReason,
  FieldGuideAiController,
  type SerializedTentAiState,
} from "../src/cards/field_guide/ai_controller.ts";
import {
  AI_MAX_PHOTOS,
  AI_MAX_TURNS,
  CALC_SLIDER_LIST,
  CALC_SLIDER_SPECS,
  VALID_CALC_KINDS,
} from "../src/cards/field_guide/constants.ts";
import {
  type CalcSessionFields,
  type FieldGuideSessionSnapshot,
  normalizeScopeKey,
  type RestoredFieldGuideSession,
  readFieldGuideSession,
  writeFieldGuideSession,
} from "../src/cards/field_guide/session_state.ts";
import { VALID_FIELD_GUIDE_TABS } from "../src/shared/field_guide_links.ts";
import type { TentContext } from "../src/types.ts";

const BASE_KEY = "kraut_control_field_guide_state_v1";

function makeDefaultSnapshot(
  overrides: Partial<FieldGuideSessionSnapshot> = {},
): FieldGuideSessionSnapshot {
  const sliders = Object.fromEntries(
    CALC_SLIDER_LIST.map((spec) => [spec.sessionKey, spec.defaultVal]),
  ) as CalcSessionFields;
  return {
    tab: "diagnostics",
    calcKind: "dli",
    handbookMode: "chapters",
    chapterPartIdx: null,
    glossaryCategoryIdx: null,
    selectedTentIdx: 0,
    selectedTentEntryId: null,
    zoneId: "lower",
    symptomId: "n_def",
    search: "",
    genetics: "photoperiod",
    geneticsManual: false,
    phaseChartMetric: "vpd",
    dliMode: "ppfd_to_dli",
    calcDirty: false,
    aiStateByTent: {},
    ...sliders,
    ...overrides,
  };
}

function storeRaw(raw: string, key = BASE_KEY): void {
  window.sessionStorage.setItem(key, raw);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  try {
    window.sessionStorage?.clear?.();
  } catch {
    // Ignore cleanup errors if a test stubbed storage.
  }
});

describe("field_guide/session_state type contracts and scope key normalization", () => {
  it("preserves exported TypeScript contracts and normalizes growbox scope keys linearly", () => {
    expectTypeOf<keyof CalcSessionFields>().toEqualTypeOf<
      (typeof CALC_SLIDER_LIST)[number]["sessionKey"]
    >();
    expectTypeOf<FieldGuideSessionSnapshot["tab"]>().toEqualTypeOf<
      (typeof VALID_FIELD_GUIDE_TABS)[number]
    >();
    expectTypeOf<FieldGuideSessionSnapshot["calcKind"]>().toEqualTypeOf<
      (typeof VALID_CALC_KINDS)[number]
    >();
    expectTypeOf<RestoredFieldGuideSession["aiStateByTent"]>().toEqualTypeOf<Record<
      string,
      SerializedTentAiState
    > | null>();

    expect(normalizeScopeKey("Flower Tent")).toBe("flower_tent");
    expect(normalizeScopeKey("  --Tent #2 (Auto)--  ")).toBe("tent_2_auto");
    expect(normalizeScopeKey("___abc___def___")).toBe("abc_def");
    expect(normalizeScopeKey("___")).toBe("");
    expect(normalizeScopeKey("!!!")).toBe("");
    expect(normalizeScopeKey("")).toBe("");
    expect(normalizeScopeKey("   ")).toBe("");
    expect(normalizeScopeKey(null as unknown as string)).toBe("");
    expect(normalizeScopeKey(undefined as unknown as string)).toBe("");
    expect(normalizeScopeKey(42 as unknown as string)).toBe("");
    expect(normalizeScopeKey({} as unknown as string)).toBe("");

    // Linear-time normalization on long underscore runs (no quadratic backtracking).
    const longUnderscores = `${"_".repeat(50_000)}a${"_".repeat(50_000)}`;
    expect(normalizeScopeKey(longUnderscores)).toBe("a");
  });

  it("isolates scoped growbox keys and falls back to base key for blank, symbol-only, or non-string scopes", () => {
    const defaults = makeDefaultSnapshot();
    const scopedSnap = makeDefaultSnapshot({ tab: "targets" });
    writeFieldGuideSession("  Main Tent #1  ", scopedSnap);
    expect(window.sessionStorage.getItem(`${BASE_KEY}:main_tent_1`)).not.toBeNull();
    expect(window.sessionStorage.getItem(BASE_KEY)).toBeNull();

    const restoredScoped = readFieldGuideSession("Main Tent #1", defaults);
    expect(restoredScoped?.patch.tab).toBe("targets");
    expect(readFieldGuideSession("Other Tent", defaults)).toBeNull();

    // Symbol-only scope must not create a trailing-colon storage key.
    writeFieldGuideSession("!!!", makeDefaultSnapshot({ tab: "chapters" }));
    expect(window.sessionStorage.getItem(`${BASE_KEY}:`)).toBeNull();
    expect(readFieldGuideSession(undefined, defaults)?.patch.tab).toBe("chapters");
    expect(readFieldGuideSession("!!!", defaults)?.patch.tab).toBe("chapters");
    expect(readFieldGuideSession({} as unknown as string, defaults)?.patch.tab).toBe("chapters");

    // Overly long scope keys are truncated cleanly to 256 chars.
    const longScope = "a".repeat(400);
    writeFieldGuideSession(longScope, makeDefaultSnapshot({ tab: "setup" }));
    expect(window.sessionStorage.getItem(`${BASE_KEY}:${"a".repeat(256)}`)).not.toBeNull();
    expect(readFieldGuideSession(longScope, defaults)?.patch.tab).toBe("setup");
  });
});

describe("sessionStorage unavailability, errors, and payload size guards", () => {
  it("handles missing window, null sessionStorage, SecurityError, QuotaExceededError, and broken storage methods", () => {
    const defaults = makeDefaultSnapshot();

    // 1. SSR / missing window
    vi.stubGlobal("window", undefined);
    expect(readFieldGuideSession(undefined, defaults)).toBeNull();
    expect(() => writeFieldGuideSession(undefined, defaults)).not.toThrow();
    vi.unstubAllGlobals();

    // 2. window.sessionStorage is null
    const origDesc = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    try {
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get: () => null,
      });
      expect(readFieldGuideSession(undefined, defaults)).toBeNull();
      expect(() => writeFieldGuideSession(undefined, defaults)).not.toThrow();

      // 3. window.sessionStorage getter throws SecurityError
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get: () => {
          throw new DOMException("Blocked", "SecurityError");
        },
      });
      expect(readFieldGuideSession(undefined, defaults)).toBeNull();
      expect(() => writeFieldGuideSession(undefined, defaults)).not.toThrow();

      // 4. Storage object missing getItem / setItem functions
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get: () => ({ getItem: null, setItem: "not-a-fn" }),
      });
      expect(readFieldGuideSession(undefined, defaults)).toBeNull();
      expect(() => writeFieldGuideSession(undefined, defaults)).not.toThrow();

      // 5. getItem returns non-string or throws SecurityError; setItem throws QuotaExceededError
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get: () => ({
          getItem: () => 12345 as unknown as string,
          setItem: () => {
            throw new DOMException("Quota exceeded", "QuotaExceededError");
          },
        }),
      });
      expect(readFieldGuideSession(undefined, defaults)).toBeNull();
      expect(() => writeFieldGuideSession(undefined, defaults)).not.toThrow();

      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get: () => ({
          getItem: () => {
            throw new DOMException("Denied", "SecurityError");
          },
          setItem: () => {},
        }),
      });
      expect(readFieldGuideSession(undefined, defaults)).toBeNull();
    } finally {
      if (origDesc) {
        Object.defineProperty(window, "sessionStorage", origDesc);
      }
    }
  });

  it("rejects corrupt JSON, non-record JSON, oversized payloads, and non-serializable snapshots", () => {
    const defaults = makeDefaultSnapshot();

    // Empty, malformed, primitive, and top-level array payloads all fail closed.
    for (const raw of ["", "{bad-json", "null", "123", "true", '"text"', "[]", "[1,2]"]) {
      storeRaw(raw);
      expect(readFieldGuideSession(undefined, defaults)).toBeNull();
    }

    // Oversized stored JSON (> 512_000 chars) is rejected before JSON.parse.
    const hugeRaw = JSON.stringify({ tab: "targets", search: "x".repeat(520_000) });
    storeRaw(hugeRaw);
    expect(readFieldGuideSession(undefined, defaults)).toBeNull();

    // writeFieldGuideSession ignores non-record snapshots without clobbering existing state.
    writeFieldGuideSession(undefined, makeDefaultSnapshot({ tab: "targets" }));
    writeFieldGuideSession(undefined, null as unknown as FieldGuideSessionSnapshot);
    writeFieldGuideSession(undefined, undefined as unknown as FieldGuideSessionSnapshot);
    writeFieldGuideSession(undefined, [] as unknown as FieldGuideSessionSnapshot);
    writeFieldGuideSession(undefined, "invalid" as unknown as FieldGuideSessionSnapshot);
    expect(readFieldGuideSession(undefined, defaults)?.patch.tab).toBe("targets");

    // Circular snapshot, throwing toJSON, and toJSON returning undefined do not throw or clobber.
    const circular: Record<string, unknown> = { tab: "chapters" };
    circular.self = circular;
    writeFieldGuideSession(undefined, circular as unknown as FieldGuideSessionSnapshot);

    const throwingToJson = {
      toJSON() {
        throw new Error("cannot serialize");
      },
    };
    writeFieldGuideSession(undefined, throwingToJson as unknown as FieldGuideSessionSnapshot);

    const undefinedToJson = {
      toJSON() {
        return undefined;
      },
    };
    writeFieldGuideSession(undefined, undefinedToJson as unknown as FieldGuideSessionSnapshot);

    // Oversized write (> 512_000 chars) is dropped cleanly.
    writeFieldGuideSession(
      undefined,
      makeDefaultSnapshot({ tab: "chapters", search: "z".repeat(520_000) }),
    );
    expect(readFieldGuideSession(undefined, defaults)?.patch.tab).toBe("targets");
  });
});

describe("UI patch and calculator slider validation", () => {
  it("round-trips every valid UI field and calculator slider cleanly", () => {
    const defaults = makeDefaultSnapshot();
    const full = makeDefaultSnapshot({
      tab: "calculators",
      calcKind: "vpd",
      handbookMode: "glossary",
      chapterPartIdx: 0,
      glossaryCategoryIdx: 3,
      selectedTentIdx: 2,
      selectedTentEntryId: "  entry_abc_123  ",
      zoneId: "  upper  ",
      symptomId: "  light_burn  ",
      search: "Botrytis",
      genetics: "autoflower",
      geneticsManual: true,
      phaseChartMetric: "dli",
      dliMode: "dli_to_ppfd",
      calcDirty: true,
      _ppfd: 900,
      _targetDli: 42,
      _hours: 18,
      _airTemp: 25.5,
      _rh: 60,
      _leafOffset: -1.0,
      _nightTemp: 20.0,
      _roomTemp: 21.5,
      _roomRh: 50,
      _ecVal: 1.8,
      _tapEc: 0.6,
      _baseEc: 0.3,
      _mixLiters: 20,
    });

    writeFieldGuideSession(undefined, full);
    const restored = readFieldGuideSession(undefined, defaults);
    assert.ok(restored);
    expect(restored.restoredTab).toBe(true);
    expect(restored.aiStateByTent).toBeNull();
    expect(restored.patch).toEqual({
      tab: "calculators",
      calcKind: "vpd",
      handbookMode: "glossary",
      chapterPartIdx: 0,
      glossaryCategoryIdx: 3,
      selectedTentIdx: 2,
      selectedTentEntryId: "entry_abc_123",
      zoneId: "upper",
      symptomId: "light_burn",
      search: "Botrytis",
      genetics: "autoflower",
      geneticsManual: true,
      phaseChartMetric: "dli",
      dliMode: "dli_to_ppfd",
      calcDirty: true,
      _ppfd: 900,
      _targetDli: 42,
      _hours: 18,
      _airTemp: 25.5,
      _rh: 60,
      _leafOffset: -1.0,
      _nightTemp: 20.0,
      _roomTemp: 21.5,
      _roomRh: 50,
      _ecVal: 1.8,
      _tapEc: 0.6,
      _baseEc: 0.3,
      _mixLiters: 20,
    });

    for (const tab of VALID_FIELD_GUIDE_TABS) {
      storeRaw(JSON.stringify({ tab }));
      const restoredTab = readFieldGuideSession(undefined, defaults);
      expect(restoredTab?.patch.tab).toBe(tab);
      expect(restoredTab?.restoredTab).toBe(true);
    }
    for (const calcKind of VALID_CALC_KINDS) {
      storeRaw(JSON.stringify({ calcKind }));
      expect(readFieldGuideSession(undefined, defaults)?.patch.calcKind).toBe(calcKind);
    }

    // Explicit null chapterPartIdx & glossaryCategoryIdx and empty search string are preserved.
    storeRaw(
      JSON.stringify({
        chapterPartIdx: null,
        glossaryCategoryIdx: null,
        search: "",
        calcDirty: false,
      }),
    );
    const nullIdxs = readFieldGuideSession(undefined, defaults);
    assert.ok(nullIdxs);
    expect(nullIdxs.restoredTab).toBe(false);
    expect(nullIdxs.patch).toEqual({
      chapterPartIdx: null,
      glossaryCategoryIdx: null,
      search: "",
      calcDirty: false,
    });
  });

  it("rejects invalid enums, non-strict geneticsManual, out-of-range indices, oversized IDs, and truncates search surrogate-safely", () => {
    const defaults = makeDefaultSnapshot();

    // Non-strict truthy geneticsManual ("false", 1) must NOT unlock manual genetics override.
    storeRaw(
      JSON.stringify({
        tab: "unknown_tab",
        calcKind: "bogus_calc",
        handbookMode: "index",
        chapterPartIdx: -1,
        glossaryCategoryIdx: 1.5,
        selectedTentIdx: 10_001,
        selectedTentEntryId: "   ",
        zoneId: "x".repeat(300),
        symptomId: 123,
        geneticsManual: "false",
        genetics: "autoflower",
        dliMode: "invalid",
        phaseChartMetric: "co2",
      }),
    );
    const bad = readFieldGuideSession(undefined, defaults);
    assert.ok(bad);
    expect(bad.restoredTab).toBe(false);
    expect(bad.patch).toEqual({});

    // geneticsManual: true with invalid genetics is also ignored.
    storeRaw(JSON.stringify({ geneticsManual: true, genetics: "ruderalis" }));
    expect(readFieldGuideSession(undefined, defaults)?.patch).toEqual({});

    // Negative zero normalizes to +0 for indices and sliders.
    storeRaw(
      '{"chapterPartIdx":-0,"glossaryCategoryIdx":-0,"selectedTentIdx":-0,"calcDirty":true,"_ecVal":-0}',
    );
    const negZero = readFieldGuideSession(undefined, defaults);
    assert.ok(negZero);
    expect(Object.is(negZero.patch.chapterPartIdx, 0)).toBe(true);
    expect(Object.is(negZero.patch.glossaryCategoryIdx, 0)).toBe(true);
    expect(Object.is(negZero.patch.selectedTentIdx, 0)).toBe(true);
    expect(Object.is(negZero.patch._ecVal, 0)).toBe(true);

    // Search truncation at 500 chars never splits a trailing UTF-16 surrogate pair.
    const emojiBoundary = `${"a".repeat(499)}🌿trailing`;
    storeRaw(JSON.stringify({ search: emojiBoundary }));
    const truncatedEmoji = readFieldGuideSession(undefined, defaults);
    expect(truncatedEmoji?.patch.search).toBe("a".repeat(499));

    // Search truncation on plain BMP chars and high-BMP (> 0xdbff) keeps all 500 chars.
    const bmpBoundary = `${"a".repeat(499)}\uFB01trailing`;
    storeRaw(JSON.stringify({ search: bmpBoundary }));
    const truncatedBmp = readFieldGuideSession(undefined, defaults);
    expect(truncatedBmp?.patch.search).toBe(`${"a".repeat(499)}\uFB01`);

    const asciiBoundary = "b".repeat(600);
    storeRaw(JSON.stringify({ search: asciiBoundary }));
    expect(readFieldGuideSession(undefined, defaults)?.patch.search).toBe("b".repeat(500));
  });

  it("clamps dirty sliders, inherits defaults.calcDirty when omitted, and survives malformed defaults", () => {
    const defaults = makeDefaultSnapshot({ calcDirty: true, _ppfd: 800, _rh: 55 });

    // Omitting calcDirty in storage falls back to defaults.calcDirty (true) and clamps extremes.
    storeRaw(
      JSON.stringify({
        _ppfd: 99999,
        _rh: -50,
        _airTemp: "not-a-number",
      }),
    );
    const clamped = readFieldGuideSession(undefined, defaults);
    assert.ok(clamped);
    expect(clamped.patch.calcDirty).toBeUndefined();
    expect(clamped.patch._ppfd).toBe(CALC_SLIDER_SPECS.ppfd.max);
    expect(clamped.patch._rh).toBe(CALC_SLIDER_SPECS.rh.min);
    expect(clamped.patch._airTemp).toBe(CALC_SLIDER_SPECS.airTemp.defaultVal);

    // Corrupt/non-record defaults or NaN slider defaults fall back cleanly to CALC_SLIDER_SPECS.defaultVal.
    storeRaw(JSON.stringify({ calcDirty: true, _ppfd: "bad", _rh: null }));
    const fromNullDefaults = readFieldGuideSession(
      undefined,
      null as unknown as FieldGuideSessionSnapshot,
    );
    assert.ok(fromNullDefaults);
    expect(fromNullDefaults.patch._ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(fromNullDefaults.patch._rh).toBe(CALC_SLIDER_SPECS.rh.defaultVal);

    const nanDefaults = makeDefaultSnapshot({
      _ppfd: Number.NaN,
      _rh: Number.POSITIVE_INFINITY,
      _airTemp: 500, // out-of-range default is clamped to spec.max
    });
    const fromNanDefaults = readFieldGuideSession(undefined, nanDefaults);
    assert.ok(fromNanDefaults);
    expect(fromNanDefaults.patch._ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(fromNanDefaults.patch._rh).toBe(CALC_SLIDER_SPECS.rh.defaultVal);
    expect(fromNanDefaults.patch._airTemp).toBe(CALC_SLIDER_SPECS.airTemp.max);
  });
});

describe("prototype-safe aiStateByTent, result validation, turn bounds, and message sanitization", () => {
  it("stores __proto__, constructor, and toString tent keys in a null-prototype map without polluting Object.prototype", () => {
    const defaults = makeDefaultSnapshot();
    storeRaw(
      JSON.stringify({
        aiStateByTent: {
          constructor: { focus: "ctor focus", result: null, error: null, selectedSections: null },
          toString: { focus: "str focus", result: null, error: null, selectedSections: null },
        },
      }).replace(
        '"constructor":',
        '"__proto__":{"focus":"proto focus","result":null,"error":null,"selectedSections":null},"constructor":',
      ),
    );

    const restored = readFieldGuideSession(undefined, defaults);
    assert.ok(restored?.aiStateByTent);
    const map = restored.aiStateByTent;

    expect(Object.getPrototypeOf(map)).toBeNull();
    expect(Object.hasOwn(Object.prototype, "focus")).toBe(false);
    expect(Object.hasOwn(map, "__proto__")).toBe(true);
    expect(Object.hasOwn(map, "constructor")).toBe(true);
    expect(Object.hasOwn(map, "toString")).toBe(true);
    const protoEntry = Object.getOwnPropertyDescriptor(map, "__proto__")?.value as
      | SerializedTentAiState
      | undefined;
    const ctorEntry = Object.getOwnPropertyDescriptor(map, "constructor")?.value as
      | SerializedTentAiState
      | undefined;
    const toStringEntry = Object.getOwnPropertyDescriptor(map, "toString")?.value as
      | SerializedTentAiState
      | undefined;
    expect(protoEntry?.focus).toBe("proto focus");
    expect(ctorEntry?.focus).toBe("ctor focus");
    expect(toStringEntry?.focus).toBe("str focus");

    // End-to-end compatibility with FieldGuideAiController.restore().
    const host = {
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => null,
      getLocale: () => null,
      persistSession: () => {},
    });
    ctrl.restore(map);
    const mkCtx = (id: string): TentContext => ({ entry_id: id, name: id, entities: {} });
    expect(ctrl.stateFor(mkCtx("__proto__")).focus).toBe("proto focus");
    expect(ctrl.stateFor(mkCtx("constructor")).focus).toBe("ctor focus");
    expect(ctrl.stateFor(mkCtx("toString")).focus).toBe("str focus");

    // Absent Object.prototype keys resolve to undefined on the null-prototype map.
    storeRaw(
      JSON.stringify({
        aiStateByTent: {
          tent_1: { focus: "ok", result: null, error: null, selectedSections: null },
        },
      }),
    );
    const normal = readFieldGuideSession(undefined, defaults);
    assert.ok(normal?.aiStateByTent);
    expect(Object.getPrototypeOf(normal.aiStateByTent)).toBeNull();
    expect(normal.aiStateByTent.toString).toBeUndefined();
    expect(normal.aiStateByTent.constructor).toBeUndefined();
    expect(Object.hasOwn(normal.aiStateByTent, "__proto__")).toBe(false);
  });

  it("deeply validates v.result fields, allowlists camera_skipped_reason, and strips unknown/contradictory fields", () => {
    const defaults = makeDefaultSnapshot();

    const validSkipCases: readonly [string, CameraSkippedReason][] = [
      ["  DISABLED  ", "disabled"],
      ["no_camera", "no_camera"],
      ["DARK_PERIOD_GUARD", "dark_period_guard"],
      ["camera_unavailable", "camera_unavailable"],
    ];

    for (const [rawReason, expectedReason] of validSkipCases) {
      storeRaw(
        JSON.stringify({
          aiStateByTent: {
            t1: {
              focus: "Check leaves",
              result: {
                growbox: "Tent 1",
                ai_task_entity: "ai_task.local",
                language: "en",
                generated_at: "2026-06-15T12:00:00Z",
                focus: "Check leaves",
                context_markdown: "### Context",
                analysis: "Looks healthy",
                context_refreshed: true,
                max_turns: 99,
                turn_number: 50,
                camera_attached: false,
                camera_count_attached: 5,
                camera_scope: "all",
                camera_skipped_reason: rawReason,
                user_photos_attached: 12,
                included_sections: ["LIVE_CLIMATE", "live_climate", "__proto__", "toString", ""],
                injectedExtra: "must be dropped",
              },
              error: null,
              selectedSections: null,
            },
          },
        }),
      );
      const restored = readFieldGuideSession(undefined, defaults);
      const res = restored?.aiStateByTent?.t1.result;
      assert.ok(res);
      expect(res).toEqual({
        growbox: "Tent 1",
        ai_task_entity: "ai_task.local",
        language: "en",
        generated_at: "2026-06-15T12:00:00Z",
        focus: "Check leaves",
        context_markdown: "### Context",
        analysis: "Looks healthy",
        context_refreshed: true,
        max_turns: AI_MAX_TURNS,
        turn_number: AI_MAX_TURNS,
        camera_attached: false,
        camera_count_attached: 0,
        camera_scope: "all",
        camera_skipped_reason: expectedReason,
        user_photos_attached: AI_MAX_PHOTOS,
        included_sections: ["live_climate"],
      });
      expect("injectedExtra" in res).toBe(false);
    }

    // camera_attached: true omits contradictory camera_skipped_reason and caps camera_count_attached at 64.
    storeRaw(
      JSON.stringify({
        aiStateByTent: {
          t_attached: {
            focus: "",
            result: {
              analysis: "Attached",
              camera_attached: true,
              camera_count_attached: 999,
              camera_scope: "primary",
              camera_skipped_reason: "dark_period_guard",
              turn_number: 2,
            },
            error: null,
            selectedSections: null,
          },
          t_invalid_skip: {
            focus: "",
            result: {
              analysis: "Bad skip",
              camera_attached: false,
              camera_skipped_reason: "arbitrary_evil_reason",
              camera_scope: "bogus",
              user_photos_attached: -1,
            },
            error: null,
            selectedSections: null,
          },
          t_proto_skip: {
            focus: "",
            result: {
              analysis: "Proto skip",
              camera_skipped_reason: "toString",
            },
            error: null,
            selectedSections: null,
          },
          t_empty_result: {
            focus: "",
            result: { unknownOnly: 123, camera_skipped_reason: "invalid" },
            error: null,
            selectedSections: null,
          },
          t_array_result: {
            focus: "",
            result: ["not", "a", "record"],
            error: null,
            selectedSections: null,
          },
        },
      }),
    );

    const restored = readFieldGuideSession(undefined, defaults);
    assert.ok(restored?.aiStateByTent);
    expect(restored.aiStateByTent.t_attached.result).toEqual({
      analysis: "Attached",
      camera_attached: true,
      camera_count_attached: 64,
      camera_scope: "primary",
      turn_number: 2,
    });
    expect(restored.aiStateByTent.t_invalid_skip.result).toEqual({
      analysis: "Bad skip",
      camera_attached: false,
    });
    expect(restored.aiStateByTent.t_proto_skip.result).toEqual({
      analysis: "Proto skip",
    });
    expect(restored.aiStateByTent.t_empty_result.result).toBeNull();
    expect(restored.aiStateByTent.t_array_result.result).toBeNull();
  });

  it("upper-bounds turnCount and maxTurns to [1, AI_MAX_TURNS] and sanitizes messages, sections, errors, and caps", () => {
    const defaults = makeDefaultSnapshot();
    const overflowingMessages = Array.from({ length: 20 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `msg ${i}`,
      timestamp: "2026-06-15T12:00:00Z",
    }));

    storeRaw(
      JSON.stringify({
        aiStateByTent: {
          "   ": { focus: "blank key dropped" },
          ["k".repeat(300)]: { focus: "overlong key dropped" },
          not_a_record: ["array tent ignored"],
          t_turns_clamped: {
            focus: "f".repeat(5_000),
            error: "e".repeat(3_000),
            cameraScope: "all",
            maxTurns: 99,
            turnCount: 50,
            selectedSections: [],
            result: null,
            messages: overflowingMessages,
          },
          t_turns_from_result: {
            focus: "result cap",
            error: "   ",
            cameraScope: "bogus",
            maxTurns: 0,
            turnCount: 6,
            result: { analysis: "ok", max_turns: 4 },
            selectedSections: [
              "LIVE_CLIMATE",
              "live_climate",
              "__proto__",
              "__PROTO__",
              "constructor",
              "CONSTRUCTOR",
              "prototype",
              "toString",
              "",
              "   ",
              42,
              "x".repeat(100),
              "camera",
            ],
            messages: [
              null,
              ["array"],
              { id: "bad-role", role: "system", content: "hack" },
              { id: "   ", role: "user", content: "blank id" },
              { id: "m-no-content", role: "user", content: 123 },
              {
                id: "  u1  ",
                role: "user",
                content: "Question 1",
                timestamp: 999,
                isGeneralCheck: false,
                includedSections: ["HARDWARE", "toString", "hardware"],
                cameraAttached: false,
                cameraCountAttached: 3,
                cameraSkippedReason: "DARK_PERIOD_GUARD",
                userPhotosAttached: 10,
                aiTaskEntity: "  ai_task.main  ",
                language: "  de  ",
                contextRefreshed: true,
                extraProp: "dropped",
              },
              {
                id: "a1",
                role: "assistant",
                content: "Answer 1",
                timestamp: "2026-06-15T12:01:00Z",
                cameraAttached: true,
                cameraCountAttached: 2,
                cameraSkippedReason: "disabled",
                userPhotosAttached: -2,
              },
            ],
          },
          t_invalid_turns: {
            focus: 123,
            error: 456,
            maxTurns: 2.5,
            turnCount: -1,
            result: null,
            selectedSections: "not-an-array",
            messages: [{ id: "bad", role: "system", content: "dropped" }],
          },
        },
      }),
    );

    const restored = readFieldGuideSession(undefined, defaults);
    assert.ok(restored?.aiStateByTent);
    expect(Object.keys(restored.aiStateByTent)).toEqual([
      "t_turns_clamped",
      "t_turns_from_result",
      "t_invalid_turns",
    ]);

    const clamped = restored.aiStateByTent.t_turns_clamped;
    expect(clamped.focus.length).toBe(4_000);
    expect(clamped.error?.length).toBe(2_000);
    expect(clamped.cameraScope).toBe("all");
    expect(clamped.maxTurns).toBe(AI_MAX_TURNS);
    expect(clamped.turnCount).toBe(AI_MAX_TURNS);
    expect(clamped.selectedSections).toEqual([]);
    expect(clamped.messages).toHaveLength(AI_MAX_TURNS * 2);

    const fromRes = restored.aiStateByTent.t_turns_from_result;
    expect(fromRes.error).toBeNull();
    expect(fromRes.cameraScope).toBe("primary");
    expect(fromRes.maxTurns).toBeUndefined();
    expect(fromRes.turnCount).toBe(4);
    expect(fromRes.selectedSections).toEqual(["live_climate", "camera"]);
    expect(fromRes.messages).toEqual([
      {
        id: "u1",
        role: "user",
        content: "Question 1",
        timestamp: "",
        isGeneralCheck: false,
        includedSections: ["hardware"],
        cameraAttached: false,
        cameraCountAttached: 0,
        cameraSkippedReason: "dark_period_guard",
        userPhotosAttached: AI_MAX_PHOTOS,
        aiTaskEntity: "ai_task.main",
        language: "de",
        contextRefreshed: true,
      },
      {
        id: "a1",
        role: "assistant",
        content: "Answer 1",
        timestamp: "2026-06-15T12:01:00Z",
        cameraAttached: true,
        cameraCountAttached: 2,
      },
    ]);

    const invalid = restored.aiStateByTent.t_invalid_turns;
    expect(invalid.focus).toBe("");
    expect(invalid.error).toBeNull();
    expect(invalid.maxTurns).toBeUndefined();
    expect(invalid.turnCount).toBeUndefined();
    expect(invalid.selectedSections).toBeNull();
    expect(invalid.messages).toBeUndefined();
  });

  it("caps tent count and section list length and returns null when aiStateByTent has no valid tents", () => {
    const defaults = makeDefaultSnapshot();

    // Non-record / array / empty-after-filtering aiStateByTent -> null.
    for (const badMap of [null, "bad", ["arr"], {}, { bad: "str", "  ": { focus: "x" } }]) {
      storeRaw(JSON.stringify({ aiStateByTent: badMap }));
      expect(readFieldGuideSession(undefined, defaults)?.aiStateByTent).toBeNull();
    }

    // More than 32 valid tents are capped at 32; more than 32 unique sections are capped at 32.
    const manyTents: Record<string, unknown> = {};
    for (let i = 0; i < 40; i += 1) {
      manyTents[`tent_${i}`] = {
        focus: `f${i}`,
        result: null,
        error: null,
        selectedSections: i === 0 ? Array.from({ length: 45 }, (_, j) => `sec_${j}`) : null,
      };
    }
    storeRaw(JSON.stringify({ aiStateByTent: manyTents }));
    const restored = readFieldGuideSession(undefined, defaults);
    assert.ok(restored?.aiStateByTent);
    expect(Object.keys(restored.aiStateByTent)).toHaveLength(32);
    expect(restored.aiStateByTent.tent_0.selectedSections).toHaveLength(32);
  });
});

describe("hostile parsed objects: throwing getters, inherited props, non-finite numbers, and sparse/array-like structures", () => {
  it("isolates throwing property and array-element getters, ignores inherited props, and handles sparse arrays", () => {
    const defaults = makeDefaultSnapshot();

    // Create a prototype with inherited fields that must NEVER be restored.
    const proto = {
      tab: "targets",
      search: "inherited",
      calcDirty: true,
      _ppfd: 1200,
    };
    const hostileParsed = Object.create(proto) as Record<string, unknown>;
    hostileParsed.calcKind = "ec";
    hostileParsed.selectedTentIdx = Number.NaN;
    hostileParsed.chapterPartIdx = Number.POSITIVE_INFINITY;
    hostileParsed.glossaryCategoryIdx = 2;

    // Throwing getter on top-level property must not prevent sibling properties from restoring.
    Object.defineProperty(hostileParsed, "zoneId", {
      enumerable: true,
      get() {
        throw new Error("zoneId getter boom");
      },
    });

    // Sparse array with a throwing getter at index 1 and valid value at index 2.
    const hostileSections: unknown[] = [];
    Object.defineProperty(hostileSections, 1, {
      enumerable: true,
      get() {
        throw new Error("section element getter boom");
      },
    });
    hostileSections[2] = "camera";

    // Sparse messages array with a throwing getter at index 0 and valid message at index 2.
    const hostileMessages: unknown[] = [];
    Object.defineProperty(hostileMessages, 0, {
      enumerable: true,
      get() {
        throw new Error("message element getter boom");
      },
    });
    hostileMessages[2] = {
      id: "u-survive",
      role: "user",
      content: "Survived sparse + throwing element",
      timestamp: "",
    };

    const throwingResult: Record<string, unknown> = { analysis: "partial" };
    Object.defineProperty(throwingResult, "focus", {
      enumerable: true,
      get() {
        throw new Error("result focus boom");
      },
    });

    const aiMap: Record<string, unknown> = {
      good_tent: {
        focus: "ok",
        result: throwingResult,
        error: null,
        selectedSections: hostileSections,
        messages: hostileMessages,
        turnCount: Number.NaN,
        maxTurns: Number.POSITIVE_INFINITY,
      },
      array_like_tent: {
        focus: "array-like",
        result: null,
        error: null,
        selectedSections: { 0: "live_climate", length: 1 },
        messages: { 0: { id: "u1", role: "user", content: "x" }, length: 1 },
      },
    };
    Object.defineProperty(aiMap, "throwing_tent", {
      enumerable: true,
      get() {
        throw new Error("tent getter boom");
      },
    });
    hostileParsed.aiStateByTent = aiMap;

    storeRaw('{"placeholder":true}');
    vi.spyOn(JSON, "parse").mockReturnValueOnce(hostileParsed);

    const restored = readFieldGuideSession(undefined, defaults);
    assert.ok(restored);
    // Inherited proto fields ignored; own valid fields preserved despite throwing sibling getter.
    expect(restored.restoredTab).toBe(false);
    expect(restored.patch).toEqual({
      calcKind: "ec",
      glossaryCategoryIdx: 2,
    });

    assert.ok(restored.aiStateByTent);
    expect(Object.keys(restored.aiStateByTent)).toEqual(["good_tent", "array_like_tent"]);

    const good = restored.aiStateByTent.good_tent;
    expect(good.result).toEqual({ analysis: "partial" });
    expect(good.selectedSections).toEqual(["camera"]);
    expect(good.messages).toEqual([
      {
        id: "u-survive",
        role: "user",
        content: "Survived sparse + throwing element",
        timestamp: "",
      },
    ]);
    expect(good.turnCount).toBeUndefined();
    expect(good.maxTurns).toBeUndefined();

    // Non-plain array-likes ({ 0: ..., length: 1 }) are rejected cleanly.
    const arrayLike = restored.aiStateByTent.array_like_tent;
    expect(arrayLike.selectedSections).toBeNull();
    expect(arrayLike.messages).toBeUndefined();
  });
});
