import { describe, expect, expectTypeOf, it, vi } from "vitest";

import {
  type CalcHoursPreset,
  FieldGuideCalcController,
  type FieldGuideCalcOptions,
  VALID_HOURS_PRESETS,
} from "../src/cards/field_guide/calc_controller.ts";
import {
  CALC_SLIDER_LIST,
  CALC_SLIDER_SPECS,
  type CalcSliderKey,
  VALID_CALC_KINDS,
} from "../src/cards/field_guide/constants.ts";
import type {
  CalcSessionFields,
  FieldGuideSessionSnapshot,
} from "../src/cards/field_guide/session_state.ts";
import type {
  CalculatorInputs,
  CalculatorKey,
  DliCalcMode,
  LiveTentReading,
} from "../src/cards/field_guide/types.ts";
import type { FieldGuideConfig, LiveTelemetrySnapshot } from "../src/types.ts";

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
];

function createHarness(opts?: {
  live?: LiveTentReading | null;
  fallback?: FieldGuideConfig["live_telemetry"];
}) {
  let live: LiveTentReading | null = opts?.live ?? null;
  let fallback: FieldGuideConfig["live_telemetry"] = opts?.fallback;
  const requestUpdate = vi.fn();
  const persistSession = vi.fn();

  const host = {
    addController: vi.fn(),
    removeController: vi.fn(),
    requestUpdate,
    updateComplete: Promise.resolve(true),
  };

  const controller = new FieldGuideCalcController(host, {
    getLive: () => live,
    getFallbackTelemetry: () => fallback,
    persistSession,
  });

  return {
    controller,
    host,
    requestUpdate,
    persistSession,
    setLive(next: LiveTentReading | null) {
      live = next;
    },
    setFallback(next: FieldGuideConfig["live_telemetry"]) {
      fallback = next;
    },
    resetSpies() {
      requestUpdate.mockClear();
      persistSession.mockClear();
    },
  };
}

function makeLiveReading(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: null,
    rh: null,
    vpd: null,
    dpSpread: null,
    condRisk: null,
    dli: null,
    ppfd: null,
    dryingEq: null,
    roomTemp: null,
    roomRh: null,
    isLightsOn: true,
    leafOffset: -1.5,
    hoursOn: null,
    zones: [],
    jars: [],
    ...overrides,
  };
}

describe("FieldGuideCalcController defaults, exported contracts, and read sanitization", () => {
  it("preserves exported TypeScript signatures, frozen hours presets, and CALC_SLIDER_SPECS defaults", () => {
    expectTypeOf<FieldGuideCalcOptions["getLive"]>().toEqualTypeOf<() => LiveTentReading | null>();
    expectTypeOf<FieldGuideCalcOptions["getFallbackTelemetry"]>().toEqualTypeOf<
      () => FieldGuideConfig["live_telemetry"]
    >();
    expectTypeOf<FieldGuideCalcOptions["persistSession"]>().toEqualTypeOf<() => void>();
    expectTypeOf<
      ReturnType<FieldGuideCalcController["inputs"]>
    >().toEqualTypeOf<CalculatorInputs>();
    expectTypeOf<ReturnType<FieldGuideCalcController["toSessionFields"]>>().toEqualTypeOf<
      Pick<FieldGuideSessionSnapshot, "calcKind" | "dliMode" | "calcDirty"> & CalcSessionFields
    >();
    expectTypeOf<CalcHoursPreset>().toEqualTypeOf<12 | 18 | 20>();

    expect(Object.isFrozen(VALID_HOURS_PRESETS)).toBe(true);
    expect([...VALID_HOURS_PRESETS]).toEqual([12, 18, 20]);
    for (const preset of VALID_HOURS_PRESETS) {
      expect(preset).toBeGreaterThanOrEqual(CALC_SLIDER_SPECS.hours.min);
      expect(preset).toBeLessThanOrEqual(CALC_SLIDER_SPECS.hours.max);
    }

    const { controller } = createHarness();
    expect(controller.calcKind).toBe("dli");
    expect(controller.dliMode).toBe("ppfd_to_dli");
    expect(controller.dirty).toBe(false);
    for (const spec of CALC_SLIDER_LIST) {
      expect(controller[spec.key]).toBe(spec.defaultVal);
    }

    const inputs = controller.inputs();
    expect(inputs.dliMode).toBe("ppfd_to_dli");
    for (const spec of CALC_SLIDER_LIST) {
      expect(inputs[spec.key]).toBe(spec.defaultVal);
    }

    // Mutating the returned inputs snapshot must not alias internal controller state.
    (inputs as { ppfd: number }).ppfd = 1234;
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);

    const session = controller.toSessionFields();
    expect(session.calcKind).toBe("dli");
    expect(session.dliMode).toBe("ppfd_to_dli");
    expect(session.calcDirty).toBe(false);
    for (const spec of CALC_SLIDER_LIST) {
      expect(session[spec.sessionKey]).toBe(spec.defaultVal);
    }
  });

  it("sanitizes directly corrupted public fields inside inputs() and toSessionFields()", () => {
    const { controller } = createHarness();
    controller.calcKind = "bogus" as CalculatorKey;
    controller.dliMode = "corrupt" as DliCalcMode;
    controller.dirty = "yes" as unknown as boolean;
    controller.ppfd = Number.NaN;
    controller.rh = Number.POSITIVE_INFINITY;
    controller.hours = 0;
    controller.leafOffset = -0;
    controller.ecVal = 99;
    controller.airTemp = "25" as unknown as number;

    const inputs = controller.inputs();
    expect(inputs.dliMode).toBe("ppfd_to_dli");
    expect(inputs.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(inputs.rh).toBe(CALC_SLIDER_SPECS.rh.defaultVal);
    expect(inputs.hours).toBe(CALC_SLIDER_SPECS.hours.min);
    expect(Object.is(inputs.leafOffset, 0)).toBe(true);
    expect(inputs.ecVal).toBe(CALC_SLIDER_SPECS.ecVal.max);
    expect(inputs.airTemp).toBe(CALC_SLIDER_SPECS.airTemp.defaultVal);

    const session = controller.toSessionFields();
    expect(session.calcKind).toBe("dli");
    expect(session.dliMode).toBe("ppfd_to_dli");
    expect(session.calcDirty).toBe(false);
    expect(session._ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(session._hours).toBe(CALC_SLIDER_SPECS.hours.min);
    expect(Object.is(session._leafOffset, 0)).toBe(true);
    expect(session._ecVal).toBe(CALC_SLIDER_SPECS.ecVal.max);
  });
});

describe("FieldGuideCalcController enum allowlists and hours presets", () => {
  it("enforces VALID_CALC_KINDS and idempotency in setKind()", () => {
    const { controller, persistSession, requestUpdate, resetSpies } = createHarness();

    // Setting the already-active default kind is a strict no-op.
    controller.setKind("dli");
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    // Every valid kind transitions cleanly once and ignores repeated calls.
    for (const kind of VALID_CALC_KINDS) {
      if (kind === controller.calcKind) continue;
      resetSpies();
      controller.setKind(kind);
      expect(controller.calcKind).toBe(kind);
      expect(persistSession).toHaveBeenCalledTimes(1);
      expect(requestUpdate).toHaveBeenCalledTimes(1);

      resetSpies();
      controller.setKind(kind);
      expect(persistSession).not.toHaveBeenCalled();
      expect(requestUpdate).not.toHaveBeenCalled();
    }

    // Invalid strings, prototype keys, and non-strings are ignored.
    resetSpies();
    const prevKind = controller.calcKind;
    const badKinds: readonly unknown[] = [
      "",
      "   ",
      "DLI",
      "dli ",
      "unknown",
      ...OBJECT_PROTOTYPE_KEYS,
      null,
      undefined,
      0,
      {},
      [],
    ];
    for (const bad of badKinds) {
      controller.setKind(bad as CalculatorKey);
    }
    expect(controller.calcKind).toBe(prevKind);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();
  });

  it("enforces DliCalcMode allowlist and idempotency in setDliMode()", () => {
    const { controller, persistSession, requestUpdate, resetSpies } = createHarness();

    controller.setDliMode("ppfd_to_dli");
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    controller.setDliMode("dli_to_ppfd");
    expect(controller.dliMode).toBe("dli_to_ppfd");
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    resetSpies();
    controller.setDliMode("dli_to_ppfd");
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    const badModes: readonly unknown[] = [
      "",
      "PPFD_TO_DLI",
      "reverse",
      ...OBJECT_PROTOTYPE_KEYS,
      null,
      undefined,
      1,
      {},
    ];
    for (const bad of badModes) {
      controller.setDliMode(bad as DliCalcMode);
    }
    expect(controller.dliMode).toBe("dli_to_ppfd");
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    controller.setDliMode("ppfd_to_dli");
    expect(controller.dliMode).toBe("ppfd_to_dli");
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);
  });

  it("enforces VALID_HOURS_PRESETS and idempotency in setHoursPreset()", () => {
    const { controller, persistSession, requestUpdate, resetSpies } = createHarness();

    // Default hours is already 12: clicking the already-active 12h preset stays clean & silent.
    controller.setHoursPreset(12);
    expect(controller.hours).toBe(12);
    expect(controller.dirty).toBe(false);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    // Valid presets update hours, mark dirty, persist once, and requestUpdate once.
    for (const preset of [18, 20, 12] as const) {
      resetSpies();
      controller.setHoursPreset(preset);
      expect(controller.hours).toBe(preset);
      expect(controller.dirty).toBe(true);
      expect(persistSession).toHaveBeenCalledTimes(1);
      expect(requestUpdate).toHaveBeenCalledTimes(1);

      resetSpies();
      controller.setHoursPreset(preset);
      expect(persistSession).not.toHaveBeenCalled();
      expect(requestUpdate).not.toHaveBeenCalled();
    }

    // Non-preset values (even valid slider hours like 16 or 24) and corrupt inputs are rejected.
    resetSpies();
    const badPresets: readonly unknown[] = [
      0,
      -0,
      -12,
      6,
      11,
      12.5,
      16,
      24,
      99,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "18",
      null,
      undefined,
      {},
    ];
    for (const bad of badPresets) {
      controller.setHoursPreset(bad as number);
    }
    expect(controller.hours).toBe(12);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();
  });
});

describe("FieldGuideCalcController.setSliderValue bounds, -0 normalization, and key safety", () => {
  it("clamps every slider to CALC_SLIDER_SPECS [min, max], marks dirty, and stays idempotent at bounds", () => {
    for (const spec of CALC_SLIDER_LIST) {
      const { controller, persistSession, requestUpdate, resetSpies } = createHarness();

      // Setting the existing default value is a strict no-op (dirty stays false).
      controller.setSliderValue(spec.key, spec.defaultVal);
      expect(controller.dirty).toBe(false);
      expect(persistSession).not.toHaveBeenCalled();
      expect(requestUpdate).not.toHaveBeenCalled();

      // Below-min clamps to spec.min.
      controller.setSliderValue(spec.key, -Number.MAX_VALUE);
      expect(controller[spec.key]).toBe(spec.min);
      expect(controller.dirty).toBe(true);
      expect(persistSession).toHaveBeenCalledTimes(1);
      expect(requestUpdate).toHaveBeenCalledTimes(1);

      // Repeating an even-lower value at min is idempotent.
      resetSpies();
      controller.setSliderValue(spec.key, spec.min - 100);
      expect(controller[spec.key]).toBe(spec.min);
      expect(persistSession).not.toHaveBeenCalled();
      expect(requestUpdate).not.toHaveBeenCalled();

      // Above-max clamps to spec.max.
      controller.setSliderValue(spec.key, Number.MAX_VALUE);
      expect(controller[spec.key]).toBe(spec.max);
      expect(persistSession).toHaveBeenCalledTimes(1);
      expect(requestUpdate).toHaveBeenCalledTimes(1);

      // Repeating an above-max value at max is idempotent.
      resetSpies();
      controller.setSliderValue(spec.key, spec.max + 100);
      expect(controller[spec.key]).toBe(spec.max);
      expect(persistSession).not.toHaveBeenCalled();
      expect(requestUpdate).not.toHaveBeenCalled();
    }
  });

  it("normalizes -0 to +0 and rejects non-finite, non-number, unknown, and prototype-chain keys", () => {
    const { controller, persistSession, requestUpdate, resetSpies } = createHarness();

    // Negative zero normalizes to +0 on zero-crossing sliders.
    controller.setSliderValue("leafOffset", -0);
    expect(Object.is(controller.leafOffset, 0)).toBe(true);
    expect(controller.dirty).toBe(true);
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    resetSpies();
    controller.setSliderValue("leafOffset", -0);
    controller.setSliderValue("leafOffset", 0);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    controller.setSliderValue("ecVal", -0);
    expect(Object.is(controller.ecVal, 0)).toBe(true);
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // Repairs a directly mutated -0 field back to +0.
    resetSpies();
    controller.ecVal = -0;
    controller.setSliderValue("ecVal", 0);
    expect(Object.is(controller.ecVal, 0)).toBe(true);
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // Non-finite and non-number values are ignored.
    resetSpies();
    for (const badVal of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "750",
      null,
      undefined,
      {},
    ]) {
      controller.setSliderValue("ppfd", badVal as number);
    }
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    // Prototype keys, internal fields, and unknown keys cannot mutate the controller or Object.prototype.
    const badKeys: readonly unknown[] = [
      ...OBJECT_PROTOTYPE_KEYS,
      "_host",
      "_options",
      "dirty",
      "calcKind",
      "dliMode",
      "setKind",
      "unknownSlider",
      "",
      null,
      undefined,
      42,
    ];
    for (const badKey of badKeys) {
      controller.setSliderValue(badKey as CalcSliderKey, 500);
    }
    expect(Object.hasOwn(Object.prototype, "unknownSlider")).toBe(false);
    expect(controller.calcKind).toBe("dli");
    expect(controller.dliMode).toBe("ppfd_to_dli");
    expect(controller.dirty).toBe(true);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();
  });
});

describe("FieldGuideCalcController live sync, resetToLive, and clearDirtyAndSync", () => {
  it("snaps, clamps, normalizes -0, and deduplicates updates across all 7 live telemetry fields", () => {
    const { controller, requestUpdate, persistSession, setLive, resetSpies } = createHarness({
      live: makeLiveReading({
        temp: 24.76, // snaps to 25.0
        rh: 55.6, // snaps to 56
        leafOffset: -0.1, // rounds to -0, normalized to +0
        ppfd: 714, // snaps to 710
        hoursOn: 17.6, // snaps to 18
        roomTemp: 21.3, // snaps to 21.5
        roomRh: 48.6, // snaps to 49
      }),
    });

    expect(controller.syncLive()).toBe(true);
    expect(controller.airTemp).toBe(25);
    expect(controller.rh).toBe(56);
    expect(Object.is(controller.leafOffset, 0)).toBe(true);
    expect(controller.ppfd).toBe(710);
    expect(controller.hours).toBe(18);
    expect(controller.roomTemp).toBe(21.5);
    expect(controller.roomRh).toBe(49);
    expect(requestUpdate).toHaveBeenCalledTimes(1);
    expect(persistSession).not.toHaveBeenCalled();

    // Repeating syncLive with unchanged snapped values (e.g. 25.24 -> 25) is a no-op.
    resetSpies();
    setLive(
      makeLiveReading({
        temp: 25.24,
        rh: 55.8,
        leafOffset: -0.05,
        ppfd: 706,
        hoursOn: 18.4,
        roomTemp: 21.6,
        roomRh: 49.4,
      }),
    );
    expect(controller.syncLive()).toBe(false);
    expect(requestUpdate).not.toHaveBeenCalled();

    // Extreme finite values clamp before step division (no Number.MAX_VALUE / 0.5 overflow).
    setLive(
      makeLiveReading({
        temp: Number.MAX_VALUE,
        rh: -Number.MAX_VALUE,
        leafOffset: -Number.MAX_VALUE,
        ppfd: Number.MAX_VALUE,
        hoursOn: 2, // positive sub-floor clamps to min (6)
        roomTemp: -50,
        roomRh: 120,
      }),
    );
    expect(controller.syncLive()).toBe(true);
    expect(controller.airTemp).toBe(CALC_SLIDER_SPECS.airTemp.max);
    expect(controller.rh).toBe(CALC_SLIDER_SPECS.rh.min);
    expect(controller.leafOffset).toBe(CALC_SLIDER_SPECS.leafOffset.min);
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.max);
    expect(controller.hours).toBe(CALC_SLIDER_SPECS.hours.min);
    expect(controller.roomTemp).toBe(CALC_SLIDER_SPECS.roomTemp.min);
    expect(controller.roomRh).toBe(CALC_SLIDER_SPECS.roomRh.max);
    expect(requestUpdate).toHaveBeenCalledTimes(1);
  });

  it("handles fallback precedence, dark-period 0 PPFD and 0h guards, and hostile telemetry objects", () => {
    const { controller, setLive, setFallback, requestUpdate, resetSpies } = createHarness({
      live: makeLiveReading({
        temp: Number.NaN, // non-finite live falls back to valid fallback
        rh: Number.POSITIVE_INFINITY, // non-finite live falls back
        leafOffset: -0, // valid finite live (-0 -> +0) wins over fallback
        ppfd: 0, // dark-period 0 skips instead of falling back to stale 680 or clamping to 100
        hoursOn: -0, // 0h drying/curing skips instead of falling back to stale 18 or clamping to 6
        roomTemp: null,
        roomRh: null,
      }),
      fallback: {
        air_temp_c: 22.4,
        rh_pct: 61,
        leaf_offset_c: -2.0,
        ppfd: 680,
        hours_on: 18,
        room_temp_c: 19.8,
        room_rh_pct: 44,
      },
    });

    expect(controller.syncLive()).toBe(true);
    expect(controller.airTemp).toBe(22.5);
    expect(controller.rh).toBe(61);
    expect(Object.is(controller.leafOffset, 0)).toBe(true);
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(controller.hours).toBe(CALC_SLIDER_SPECS.hours.defaultVal);
    expect(controller.roomTemp).toBe(20);
    expect(controller.roomRh).toBe(44);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // Non-positive fallback PPFD/hours are also skipped when live is absent.
    resetSpies();
    setLive(null);
    setFallback({ ppfd: 0, hours_on: -2, air_temp_c: Number.NaN });
    expect(controller.syncLive()).toBe(false);
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(controller.hours).toBe(CALC_SLIDER_SPECS.hours.defaultVal);
    expect(requestUpdate).not.toHaveBeenCalled();

    // Non-record live & fallback values (primitives, arrays, undefined) fail closed cleanly.
    setLive("corrupt" as unknown as LiveTentReading);
    setFallback(["bad"] as unknown as LiveTelemetrySnapshot);
    expect(controller.syncLive()).toBe(false);

    // Inherited prototype properties are ignored; throwing getters fail closed while valid own props still sync.
    const inheritedLive = Object.create({ temp: 30, rh: 70 }) as Record<string, unknown>;
    Object.defineProperty(inheritedLive, "roomTemp", {
      enumerable: true,
      get() {
        throw new Error("sensor read fault");
      },
    });
    inheritedLive.roomRh = 52;

    const nullProtoFallback = Object.assign(Object.create(null) as Record<string, unknown>, {
      air_temp_c: 26.0,
      room_temp_c: 22.0,
    });
    setLive(inheritedLive as unknown as LiveTentReading);
    setFallback(nullProtoFallback as unknown as LiveTelemetrySnapshot);

    expect(controller.syncLive()).toBe(true);
    expect(controller.airTemp).toBe(26);
    expect(controller.rh).toBe(61); // inherited rh=70 ignored
    expect(controller.roomTemp).toBe(22); // throwing live.roomTemp fell back to null-proto fallback
    expect(controller.roomRh).toBe(52);
    expect(requestUpdate).toHaveBeenCalledTimes(1);
  });

  it("executes resetToLive() and clearDirtyAndSync() idempotently with at most one requestUpdate()", () => {
    const { controller, persistSession, requestUpdate, setLive, resetSpies } = createHarness({
      live: makeLiveReading({ temp: 24.5, rh: 52, leafOffset: -1.5, roomTemp: 21, roomRh: 48 }),
    });

    // (wasDirty=false, synced=false) -> both methods are strict no-ops.
    controller.resetToLive();
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    controller.clearDirtyAndSync();
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).not.toHaveBeenCalled();

    // (wasDirty=true, synced=true) -> single requestUpdate (not double!) and single persistSession for resetToLive.
    controller.setSliderValue("airTemp", 30);
    resetSpies();
    controller.resetToLive();
    expect(controller.dirty).toBe(false);
    expect(controller.airTemp).toBe(24.5);
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // (wasDirty=true, synced=false) -> dirty cleared on non-live slider edit; persists & updates once.
    controller.setSliderValue("ecVal", 2.2);
    resetSpies();
    controller.resetToLive();
    expect(controller.dirty).toBe(false);
    expect(controller.ecVal).toBe(2.2);
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // (wasDirty=false, synced=true) -> fresh live values trigger one persist & one update.
    setLive(makeLiveReading({ temp: 26, rh: 52, leafOffset: -1.5, roomTemp: 21, roomRh: 48 }));
    resetSpies();
    controller.resetToLive();
    expect(controller.airTemp).toBe(26);
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // clearDirtyAndSync(): (wasDirty=true, synced=true) -> single requestUpdate, zero persistSession.
    controller.setSliderValue("airTemp", 31);
    resetSpies();
    controller.clearDirtyAndSync();
    expect(controller.dirty).toBe(false);
    expect(controller.airTemp).toBe(26);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // clearDirtyAndSync(): (wasDirty=true, synced=false) -> single requestUpdate, zero persistSession.
    controller.setSliderValue("nightTemp", 22);
    resetSpies();
    controller.clearDirtyAndSync();
    expect(controller.dirty).toBe(false);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // clearDirtyAndSync(): (wasDirty=false, synced=true) -> single requestUpdate, zero persistSession.
    setLive(makeLiveReading({ temp: 23, rh: 52, leafOffset: -1.5, roomTemp: 21, roomRh: 48 }));
    resetSpies();
    controller.clearDirtyAndSync();
    expect(controller.airTemp).toBe(23);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // Corrupted non-boolean dirty flag is normalized back to false.
    resetSpies();
    controller.dirty = "truthy" as unknown as boolean;
    controller.resetToLive();
    expect(controller.dirty).toBe(false);
    expect(persistSession).toHaveBeenCalledTimes(1);
    expect(requestUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("FieldGuideCalcController.restoreFromSession validation, clamping, and round-trips", () => {
  it("round-trips full session fields cleanly and is idempotent on repeated restores", () => {
    const src = createHarness();
    src.controller.setKind("ec");
    src.controller.setDliMode("dli_to_ppfd");
    src.controller.setSliderValue("ppfd", 950);
    src.controller.setSliderValue("targetDli", 44);
    src.controller.setHoursPreset(18);
    src.controller.setSliderValue("airTemp", 25.5);
    src.controller.setSliderValue("rh", 60);
    src.controller.setSliderValue("leafOffset", -0.5);
    src.controller.setSliderValue("nightTemp", 20.5);
    src.controller.setSliderValue("roomTemp", 22);
    src.controller.setSliderValue("roomRh", 51);
    src.controller.setSliderValue("ecVal", 1.85);
    src.controller.setSliderValue("tapEc", 0.6);
    src.controller.setSliderValue("baseEc", 0.25);
    src.controller.setSliderValue("mixLiters", 35);

    const saved = src.controller.toSessionFields();
    const dst = createHarness();
    dst.controller.restoreFromSession(saved);

    expect(dst.controller.toSessionFields()).toEqual(saved);
    expect(dst.persistSession).not.toHaveBeenCalled();
    expect(dst.requestUpdate).toHaveBeenCalledTimes(1);

    // Re-applying identical patch triggers zero updates.
    dst.resetSpies();
    dst.controller.restoreFromSession(saved);
    expect(dst.requestUpdate).not.toHaveBeenCalled();
    expect(dst.persistSession).not.toHaveBeenCalled();
  });

  it("clamps out-of-range sliders, normalizes -0, ignores invalid/inherited fields, and survives hostile patches", () => {
    const { controller, persistSession, requestUpdate, resetSpies } = createHarness();

    // Non-record patches are ignored safely.
    for (const badPatch of [null, undefined, 42, "patch", []]) {
      controller.restoreFromSession(badPatch as unknown as Partial<FieldGuideSessionSnapshot>);
    }
    expect(requestUpdate).not.toHaveBeenCalled();

    // Empty and all-invalid patches leave defaults untouched without triggering updates.
    controller.restoreFromSession({});
    controller.restoreFromSession({
      calcKind: "bogus" as CalculatorKey,
      dliMode: "invalid" as DliCalcMode,
      calcDirty: "true" as unknown as boolean,
      _ppfd: Number.NaN,
      _hours: Number.POSITIVE_INFINITY,
      _rh: "55" as unknown as number,
    });
    expect(controller.calcKind).toBe("dli");
    expect(controller.dliMode).toBe("ppfd_to_dli");
    expect(controller.dirty).toBe(false);
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(requestUpdate).not.toHaveBeenCalled();

    // Prototype-inherited properties on patch are ignored.
    const inheritedPatch = Object.create({
      calcKind: "vpd",
      dliMode: "dli_to_ppfd",
      calcDirty: true,
      _ppfd: 1100,
    }) as Partial<FieldGuideSessionSnapshot>;
    controller.restoreFromSession(inheritedPatch);
    expect(controller.calcKind).toBe("dli");
    expect(controller.dliMode).toBe("ppfd_to_dli");
    expect(controller.dirty).toBe(false);
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(requestUpdate).not.toHaveBeenCalled();

    // Out-of-bounds sliders clamp to CALC_SLIDER_SPECS bounds and -0 normalizes to +0.
    controller.restoreFromSession({
      calcKind: "night",
      dliMode: "dli_to_ppfd",
      calcDirty: true,
      _hours: 0,
      _ppfd: 9999,
      _rh: -50,
      _leafOffset: -0,
      _ecVal: -0,
    });
    expect(controller.calcKind).toBe("night");
    expect(controller.dliMode).toBe("dli_to_ppfd");
    expect(controller.dirty).toBe(true);
    expect(controller.hours).toBe(CALC_SLIDER_SPECS.hours.min);
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.max);
    expect(controller.rh).toBe(CALC_SLIDER_SPECS.rh.min);
    expect(Object.is(controller.leafOffset, 0)).toBe(true);
    expect(Object.is(controller.ecVal, 0)).toBe(true);
    expect(persistSession).not.toHaveBeenCalled();
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // Repeating out-of-range values that clamp to current bounds is idempotent.
    resetSpies();
    controller.restoreFromSession({
      _hours: -100,
      _ppfd: 50000,
      _leafOffset: -0,
    });
    expect(requestUpdate).not.toHaveBeenCalled();

    // Null-prototype patches and throwing getters on individual keys are handled cleanly.
    const hostilePatch = Object.create(null) as Record<string, unknown>;
    Object.defineProperty(hostilePatch, "calcKind", {
      enumerable: true,
      get() {
        throw new Error("corrupt getter");
      },
    });
    hostilePatch._mixLiters = 40;
    controller.restoreFromSession(hostilePatch as Partial<FieldGuideSessionSnapshot>);
    expect(controller.calcKind).toBe("night");
    expect(controller.mixLiters).toBe(40);
    expect(requestUpdate).toHaveBeenCalledTimes(1);

    // Restoring valid defaults repairs directly corrupted fields (including -0 and NaN).
    resetSpies();
    controller.calcKind = "bogus" as CalculatorKey;
    controller.dliMode = "bogus" as DliCalcMode;
    controller.dirty = "yes" as unknown as boolean;
    controller.ppfd = Number.NaN;
    controller.leafOffset = -0;
    controller.restoreFromSession({
      calcKind: "dli",
      dliMode: "ppfd_to_dli",
      calcDirty: false,
      _ppfd: CALC_SLIDER_SPECS.ppfd.defaultVal,
      _leafOffset: 0,
    });
    expect(controller.calcKind).toBe("dli");
    expect(controller.dliMode).toBe("ppfd_to_dli");
    expect(controller.dirty).toBe(false);
    expect(controller.ppfd).toBe(CALC_SLIDER_SPECS.ppfd.defaultVal);
    expect(Object.is(controller.leafOffset, 0)).toBe(true);
    expect(requestUpdate).toHaveBeenCalledTimes(1);
  });
});
