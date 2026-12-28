import { describe, expect, it } from "vitest";
import {
  buildTimelineAriaLabel,
  computeLightCycleAlerts,
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  describeTimelineMinute,
  formatCountdownMinutes,
  formatGeneticsLabel,
  formatHHMM,
  formatLightLiveReadout,
  formatRampDuration,
  formatRampWindows,
  formatRatio,
  isMinuteInSegments,
  isScheduleExpectingLight,
  MINUTES_PER_DAY,
  minToPct,
  snapCursorLeftCss,
  splitIntervalSegments,
  splitWindowSegments,
} from "../src/cards/light_cycle/geometry.ts";
import type { LightCyclePayload } from "../src/types.ts";
import { makeLightCyclePayload } from "./fixtures/payloads.ts";

function makePayload(overrides: Partial<LightCyclePayload> = {}): LightCyclePayload {
  return makeLightCyclePayload({
    is_lights_on: undefined,
    actual_light_is_on: undefined,
    actual_light_unavailable: undefined,
    current_light_pct: undefined,
    current_light_power_w: undefined,
    next_transition_local: undefined,
    next_transition_action: undefined,
    next_transition_utc: undefined,
    minutes_until_transition: undefined,
    lights_on_time: undefined,
    lights_off_time: undefined,
    pre_dark_purge_minutes: 30,
    ...overrides,
  });
}

describe("light_cycle/geometry cyclic intervals, windows, and minute bounds", () => {
  it("fails closed on non-finite inputs, normalizes -0, and drops sub-ULP intervals", () => {
    expect(splitIntervalSegments(Number.NaN, 720)).toEqual([]);
    expect(splitIntervalSegments(Number.POSITIVE_INFINITY, 720)).toEqual([]);
    expect(splitIntervalSegments(Number.NEGATIVE_INFINITY, 720)).toEqual([]);
    expect(splitIntervalSegments(360, Number.POSITIVE_INFINITY)).toEqual([]);
    expect(splitIntervalSegments(360, Number.NEGATIVE_INFINITY)).toEqual([]);
    expect(splitIntervalSegments(360, -0)).toEqual([]);

    const fromNegZero = splitIntervalSegments(-0, 60);
    expect(fromNegZero).toEqual([{ startMin: 0, endMin: 60 }]);
    expect(Object.is(fromNegZero[0].startMin, -0)).toBe(false);

    // Tiny negative start absorbed by +1440 wraps cleanly to 0 instead of 1440.
    expect(splitIntervalSegments(-1e-17, 60)).toEqual([{ startMin: 0, endMin: 60 }]);

    // Sub-ULP duration absorbed by normStart must never produce a degenerate zero-width segment.
    expect(splitIntervalSegments(1000, 1e-14)).toEqual([]);

    // Multi-day start offset wraps cleanly into [0, 1440).
    expect(splitIntervalSegments(2 * MINUTES_PER_DAY + 60, 120)).toEqual([
      { startMin: 60, endMin: 180 },
    ]);
  });

  it("splits windows cleanly across midnight without float cancellation or non-finite leaks", () => {
    expect(splitWindowSegments(Number.NaN, 420)).toEqual([]);
    expect(splitWindowSegments(360, Number.POSITIVE_INFINITY)).toEqual([]);
    expect(splitWindowSegments(Number.NEGATIVE_INFINITY, Number.NaN)).toEqual([]);

    // Window ending at midnight stays a single segment without trailing [0, 0).
    expect(splitWindowSegments(1200, 0)).toEqual([{ startMin: 1200, endMin: 1440 }]);
    expect(splitWindowSegments(1200, 1440)).toEqual([{ startMin: 1200, endMin: 1440 }]);
    expect(splitWindowSegments(0, 1440)).toEqual([{ startMin: 0, endMin: 1440 }]);

    // Tiny positive start ending at 0 must not collapse to [] via (0 - 1e-14 + 1440) % 1440 === 0.
    expect(splitWindowSegments(1e-14, 0)).toEqual([{ startMin: 1e-14, endMin: 1440 }]);

    // Fractional wraparound preserves exact endMin without +1440/-1440 drift.
    expect(splitWindowSegments(1000.3, 0.1)).toEqual([
      { startMin: 1000.3, endMin: 1440 },
      { startMin: 0, endMin: 0.1 },
    ]);

    const fromNegZero = splitWindowSegments(-0, 360);
    expect(fromNegZero).toEqual([{ startMin: 0, endMin: 360 }]);
    expect(Object.is(fromNegZero[0].startMin, -0)).toBe(false);
  });

  it("handles non-finite, negative-zero, and midnight boundary lookups in isMinuteInSegments", () => {
    const segs = [{ startMin: 0, endMin: 60 }];
    expect(isMinuteInSegments(Number.NaN, segs)).toBe(false);
    expect(isMinuteInSegments(Number.POSITIVE_INFINITY, segs)).toBe(false);
    expect(isMinuteInSegments(Number.NEGATIVE_INFINITY, segs)).toBe(false);
    expect(isMinuteInSegments(-0, segs)).toBe(true);
    expect(isMinuteInSegments(1440, segs)).toBe(true);
    expect(isMinuteInSegments(60, segs)).toBe(false);
    expect(isMinuteInSegments(30, [])).toBe(false);
  });
});

describe("light_cycle/geometry photoperiod layout, ramp overlap, and mutation isolation", () => {
  it("handles omitted quiet-hour bounds, non-finite fields, and 0/24 or 24/0 normal payloads", () => {
    // Quiet hours enabled with omitted start/end uses 22:00–07:00 defaults.
    const defaultQuiet = computeLightCycleGeometry({
      found: true,
      language: "en",
      quiet_hours_enabled: true,
    });
    expect(defaultQuiet.quietSegments).toEqual([
      { startMin: 1320, endMin: 1440 },
      { startMin: 0, endMin: 420 },
    ]);

    // Non-finite quiet bounds fail closed to empty quietSegments.
    const badQuiet = computeLightCycleGeometry(
      makePayload({
        quiet_hours_enabled: true,
        quiet_hours_start_minutes: Number.NaN,
      }),
    );
    expect(badQuiet.quietSegments).toEqual([]);

    // 24h normal payload suppresses ramps and pre-dark purge (continuous light parity).
    const fullDayNormal = computeLightCycleGeometry(
      makePayload({
        mode: "normal",
        hours_on: 24,
        is_dimmable: true,
        sunrise_ramp_minutes: 30,
        sunset_ramp_minutes: 30,
        pre_dark_purge_minutes: 20,
      }),
    );
    expect(fullDayNormal.litSegments).toEqual([{ startMin: 0, endMin: 1440 }]);
    expect(fullDayNormal.sunriseSegments).toEqual([]);
    expect(fullDayNormal.sunsetSegments).toEqual([]);
    expect(fullDayNormal.purgeSegments).toEqual([]);

    // Non-finite hours_on fails closed to continuous dark (matching engine/photoperiod.py).
    for (const badHours of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -4]) {
      const dark = computeLightCycleGeometry(makePayload({ hours_on: badHours }));
      expect(dark.litSegments).toEqual([]);
      expect(dark.sunriseSegments).toEqual([]);
      expect(dark.sunsetSegments).toEqual([]);
      expect(dark.purgeSegments).toEqual([]);
    }

    // Non-finite effective_hours_on falls back to valid hours_on, or fails closed when hours_on omitted.
    const fallbackToHoursOn = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 12,
        effective_hours_on: Number.NaN,
      }),
    );
    expect(fallbackToHoursOn.litSegments).toEqual([{ startMin: 360, endMin: 1080 }]);

    const badEffOnly = computeLightCycleGeometry({
      found: true,
      language: "en",
      effective_hours_on: Number.NaN,
    });
    expect(badEffOnly.litSegments).toEqual([]);

    // Non-finite lights_on_minutes fails closed for lit/ramp/purge while preserving quiet hours.
    const badStart = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: Number.NaN,
        hours_on: 12,
        quiet_hours_enabled: true,
      }),
    );
    expect(badStart.litSegments).toEqual([]);
    expect(badStart.sunriseSegments).toEqual([]);
    expect(badStart.sunsetSegments).toEqual([]);
    expect(badStart.purgeSegments).toEqual([]);
    expect(badStart.quietSegments).toEqual([
      { startMin: 1320, endMin: 1440 },
      { startMin: 0, endMin: 420 },
    ]);
  });

  it("partitions colliding ramps at exact engine crossover without overlap or float overflow", () => {
    // Sunset-only ramp can occupy more than half the lit window when sunrise is 0.
    const sunsetOnly = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 1,
        is_dimmable: true,
        sunrise_ramp_minutes: 0,
        sunset_ramp_minutes: 45,
        pre_dark_purge_minutes: 15,
      }),
    );
    expect(sunsetOnly.sunriseSegments).toEqual([]);
    expect(sunsetOnly.sunsetSegments).toEqual([{ startMin: 375, endMin: 420 }]);
    expect(sunsetOnly.purgeSegments).toEqual([{ startMin: 405, endMin: 420 }]);

    // Single ramp exceeding lit duration clamps to full lit window without emitting empty opposite ramp.
    const sunriseCapped = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 1,
        is_dimmable: true,
        sunrise_ramp_minutes: 90,
        sunset_ramp_minutes: 0,
        pre_dark_purge_minutes: 90,
      }),
    );
    expect(sunriseCapped.sunriseSegments).toEqual([{ startMin: 360, endMin: 420 }]);
    expect(sunriseCapped.sunsetSegments).toEqual([]);
    expect(sunriseCapped.purgeSegments).toEqual([{ startMin: 360, endMin: 420 }]);

    // Asymmetric colliding ramps split at engine/lighting.py fraction crossover (20:60 -> 15:45).
    const asymmetric = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 1,
        is_dimmable: true,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 60,
        pre_dark_purge_minutes: 0,
      }),
    );
    expect(asymmetric.sunriseSegments).toEqual([{ startMin: 360, endMin: 375 }]);
    expect(asymmetric.sunsetSegments).toEqual([{ startMin: 375, endMin: 420 }]);

    // Boundary partition stays bit-for-bit flush with litEnd (zero 1-ULP overlap or overshoot).
    const flush = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 106,
        hours_on: 73.1 / 60,
        is_dimmable: true,
        sunrise_ramp_minutes: 130,
        sunset_ramp_minutes: 290,
        pre_dark_purge_minutes: 0,
      }),
    );
    expect(flush.sunriseSegments[0].endMin).toBe(flush.sunsetSegments[0].startMin);
    expect(flush.sunsetSegments[0].endMin).toBe(flush.litSegments[0].endMin);

    // Huge finite ramps scale safely without Infinity/NaN overflow.
    const hugeRamps = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 1,
        is_dimmable: true,
        sunrise_ramp_minutes: 1e308,
        sunset_ramp_minutes: 1e308,
        pre_dark_purge_minutes: Number.POSITIVE_INFINITY,
      }),
    );
    expect(hugeRamps.sunriseSegments).toEqual([{ startMin: 360, endMin: 390 }]);
    expect(hugeRamps.sunsetSegments).toEqual([{ startMin: 390, endMin: 420 }]);
    expect(hugeRamps.purgeSegments).toEqual([]);

    // Non-finite and negative ramps/purge fail closed to 0.
    const badRamps = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 12,
        is_dimmable: true,
        sunrise_ramp_minutes: Number.POSITIVE_INFINITY,
        sunset_ramp_minutes: -20,
        pre_dark_purge_minutes: Number.NaN,
      }),
    );
    expect(badRamps.sunriseSegments).toEqual([]);
    expect(badRamps.sunsetSegments).toEqual([]);
    expect(badRamps.purgeSegments).toEqual([]);
  });

  it("wraps sunrise, sunset, and purge across midnight and avoids mutation aliasing", () => {
    const payload = makePayload({
      lights_on_minutes: 1430,
      hours_on: 0.5,
      is_dimmable: true,
      sunrise_ramp_minutes: 20,
      sunset_ramp_minutes: 10,
      pre_dark_purge_minutes: 25,
    });
    const geomA = computeLightCycleGeometry(payload);
    const geomB = computeLightCycleGeometry(payload);

    expect(geomA.sunriseSegments).toEqual([
      { startMin: 1430, endMin: 1440 },
      { startMin: 0, endMin: 10 },
    ]);
    expect(geomA.sunsetSegments).toEqual([{ startMin: 10, endMin: 20 }]);
    expect(geomA.purgeSegments).toEqual([
      { startMin: 1435, endMin: 1440 },
      { startMin: 0, endMin: 20 },
    ]);
    expect(formatRampWindows(geomA)).toBe("23:50–00:10 · 00:10–00:20");

    // Mutating returned geometry must not affect future calls.
    geomA.litSegments[0].startMin = 999;
    geomA.litSegments.push({ startMin: 1, endMin: 2 });
    expect(geomB.litSegments).toEqual([
      { startMin: 1430, endMin: 1440 },
      { startMin: 0, endMin: 20 },
    ]);
  });
});

describe("light_cycle/geometry live clock, DST transitions, and cursor geometry", () => {
  it("guards computeLiveLocalMinutes against non-finite nowMs, base minutes, and elapsed overflow", () => {
    const anchor = Date.parse("2026-06-14T12:00:00.000Z");

    expect(
      computeLiveLocalMinutes(makePayload({ server_local_minutes: 600 }), Number.NaN, anchor),
    ).toBe(600);
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: 600 }),
        Number.POSITIVE_INFINITY,
        anchor,
      ),
    ).toBe(600);
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: Number.NaN }),
        anchor + 15 * 60_000,
        anchor,
      ),
    ).toBe(15);
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: 300 }),
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
      ),
    ).toBe(300);

    const midnight = computeLiveLocalMinutes(
      makePayload({ server_local_minutes: -0 }),
      anchor,
      anchor,
    );
    expect(midnight).toBe(0);
    expect(Object.is(midnight, -0)).toBe(false);
  });

  it("computes DST-safe transition minutes with omitted mode and non-finite guards", () => {
    // Omitted mode defaults to "normal" (matching all other geometry helpers).
    const nowSpringUtc = Date.parse("2026-03-29T00:30:00.000Z");
    expect(
      computeMinutesUntilTransition(
        {
          found: true,
          language: "en",
          // 12h on from 20:00 CET (19:00 UTC) -> 09:00 CEST (07:00 UTC) on spring-forward night.
          next_transition_utc: "2026-03-29T07:00:00.000Z",
        },
        nowSpringUtc,
      ),
    ).toBe(390);

    // Fall-back 25h night: 12h dark from 20:00 CEST (18:00 UTC) to 08:00 CET (07:00 UTC) = 780 min.
    const nowFallUtc = Date.parse("2026-10-24T18:00:00.000Z");
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: "2026-10-25T07:00:00.000Z" }),
        nowFallUtc,
      ),
    ).toBe(780);

    // Continuous light returns null.
    expect(
      computeMinutesUntilTransition(makePayload({ mode: "continuous_light" }), nowSpringUtc),
    ).toBeNull();

    // Non-finite nowMs falls back to sanitized minutes_until_transition (clamped >= 0).
    expect(
      computeMinutesUntilTransition(
        makePayload({
          next_transition_utc: "2026-06-14T13:30:00.000Z",
          minutes_until_transition: 45,
        }),
        Number.NaN,
      ),
    ).toBe(45);
    expect(
      computeMinutesUntilTransition(makePayload({ minutes_until_transition: -12 }), nowSpringUtc),
    ).toBe(0);
    expect(
      computeMinutesUntilTransition(
        makePayload({ minutes_until_transition: Number.NaN }),
        nowSpringUtc,
      ),
    ).toBeNull();
    expect(
      computeMinutesUntilTransition(
        makePayload({ minutes_until_transition: Number.POSITIVE_INFINITY }),
        nowSpringUtc,
      ),
    ).toBeNull();
  });

  it("clamps minToPct and snapCursorLeftCss across NaN, Inf, -0, and invalid stage/inset/DPR values", () => {
    expect(minToPct(Number.NaN)).toBe(0);
    expect(minToPct(Number.POSITIVE_INFINITY)).toBe(0);
    expect(minToPct(Number.NEGATIVE_INFINITY)).toBe(0);
    const negZeroPct = minToPct(-0);
    expect(negZeroPct).toBe(0);
    expect(Object.is(negZeroPct, -0)).toBe(false);

    expect(snapCursorLeftCss(Number.NaN, null, 2, 4)).toBe("clamp(4px, 0.00%, calc(100% - 4px))");
    expect(snapCursorLeftCss(Number.POSITIVE_INFINITY, 320, 1, 4)).toBe("4px");
    expect(snapCursorLeftCss(-0, null, 1, 0)).toBe("0.00%");
    expect(snapCursorLeftCss(50, 0, 1, 0)).toBe("50.00%");
    expect(snapCursorLeftCss(50, -100, 1, -4)).toBe("50.00%");
    expect(snapCursorLeftCss(50, 200, 1, Number.NaN)).toBe("100px");
    expect(snapCursorLeftCss(50, 200, 1, Number.POSITIVE_INFINITY)).toBe("100px");
    // Overflowing DPR falls back cleanly to clamped pixel coordinate without returning Infinitypx.
    expect(snapCursorLeftCss(50, 200, 1e308, 4)).toBe("100px");
  });
});

describe("light_cycle/geometry formatting, alerts, readouts, and inspection parity", () => {
  it("formats countdowns, ramps, HH:MM, ratios, and ramp windows with DE NBSP and boundary rounding", () => {
    expect(formatCountdownMinutes(Number.NaN)).toBe("—");
    expect(formatCountdownMinutes(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatCountdownMinutes(Number.NEGATIVE_INFINITY)).toBe("—");
    expect(formatCountdownMinutes(1e308)).toBe("—");
    expect(formatCountdownMinutes(-1e308)).toBe("< 1 min");
    expect(formatCountdownMinutes(-0, undefined, "de-AT")).toBe("< 1\u00a0Min.");
    expect(formatCountdownMinutes(0.5, undefined, "de")).toBe("1\u00a0Min.");

    expect(formatRampDuration(Number.NaN, Number.NaN, "en")).toBe("0 min");
    expect(formatRampDuration(Number.POSITIVE_INFINITY, 20, "de")).toBe("20\u00a0Min.");
    expect(formatRampDuration(1e308, 25, "en")).toBe("25 min");
    expect(formatRampDuration(15.2, 30.4, "de")).toBe("15 / 30\u00a0Min.");
    // 59.5 min rounds to 60 min (1 h), so both sides must emit explicit units instead of "15 / 1 h".
    expect(formatRampDuration(15, 59.5, "en")).toBe("15 min / 1 h");
    expect(formatRampDuration(60, 90, "de-DE")).toBe("1\u00a0Std. / 1\u00a0Std. 30\u00a0Min.");

    expect(formatHHMM(Number.NaN)).toBe("00:00");
    expect(formatHHMM(Number.POSITIVE_INFINITY)).toBe("00:00");
    expect(formatHHMM(Number.NEGATIVE_INFINITY)).toBe("00:00");
    expect(formatHHMM(-0)).toBe("00:00");
    expect(formatHHMM(-0.1)).toBe("23:59");

    expect(formatRatio(Number.NaN, 24)).toBe("—/24");
    expect(formatRatio(-0, 24)).toBe("0/24");
    expect(formatRatio(-1, 25)).toBe("−1/25");
    expect(formatRatio(12.5, 11.5, "de-AT")).toBe("12,5/11,5");

    // 2-decimal effective_hours_on (11.83 h = 709.8 min) rounds to 17:30–17:50 matching lights_off_time.
    const shifted = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 12,
        effective_hours_on: 11.83,
        is_dimmable: true,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 20,
      }),
    );
    expect(formatRampWindows(shifted)).toBe("06:00–06:20 · 17:30–17:50");

    // Non-finite segment endpoints in externally constructed geometry are omitted cleanly.
    expect(
      formatRampWindows({
        litSegments: [],
        sunriseSegments: [{ startMin: Number.NaN, endMin: 380 }],
        sunsetSegments: [{ startMin: 1060, endMin: Number.POSITIVE_INFINITY }],
        purgeSegments: [],
        quietSegments: [],
      }),
    ).toBe("");

    expect(formatGeneticsLabel("photoperiod", "de-CH")).toBe("Photoperiodisch");
  });

  it("enforces flowering dark-period light-leak guard and clamps readout percentages and watts", () => {
    // Flowering guard never allows inspection_light_active to suppress a dark-period light leak.
    const guardedPayload = makePayload({
      has_grow_light: true,
      is_lights_on: false,
      actual_light_is_on: true,
      dark_period_light_leak_guard: true,
      inspection_light_active: true,
    });
    const guardedAlerts = computeLightCycleAlerts(guardedPayload, "en");
    expect(guardedAlerts.map((a) => [a.id, a.severity])).toEqual([
      ["light_leak", "danger"],
      ["inspection", "warn"],
    ]);
    expect(formatLightLiveReadout(guardedPayload, "en")).toEqual({
      isOn: true,
      isMismatch: true,
      mismatchSeverity: "danger",
      text: "On",
    });

    // Omitted actual_light_is_on yields no mismatch alert and respects continuous_light schedule.
    expect(
      computeLightCycleAlerts(
        makePayload({
          has_grow_light: true,
          mode: "continuous_light",
          actual_light_is_on: null,
          in_pre_dark_purge: true,
        }),
      ),
    ).toEqual([]);
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          mode: "continuous_light",
          is_lights_on: undefined,
          actual_light_is_on: null,
        }),
      ),
    ).toEqual({ isOn: true, text: "On" });

    // Normal mode omitting both actual_light_is_on and is_lights_on defaults calmly to Off.
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          mode: "normal",
          is_lights_on: undefined,
          actual_light_is_on: null,
        }),
      ),
    ).toEqual({ isOn: false, text: "Off" });

    // Clamps dimming percentage to [0, 100], drops sub-0.5% rounding to 0%, and rejects negative watts.
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: true,
          is_dimmable: true,
          current_light_pct: 150,
          current_light_power_w: 9.96,
        }),
        "de",
      ),
    ).toEqual({ isOn: true, text: "An · 100\u00a0% · 10 W" });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: true,
          is_dimmable: true,
          current_light_pct: 0.2,
          current_light_power_w: -5.2,
        }),
        "en",
      ),
    ).toEqual({ isOn: true, text: "On" });

    // Blank explicit lang and blank payload language fall back cleanly to "en".
    expect(
      formatLightLiveReadout(
        makePayload({
          language: "   ",
          has_grow_light: true,
          actual_light_is_on: true,
          current_light_power_w: 9.94,
        }),
        "   ",
      ),
    ).toEqual({ isOn: true, text: "On · 9.9 W" });

    // Continuous dark with unexpected lamp ON warns when unguarded.
    expect(isScheduleExpectingLight(makePayload({ mode: "continuous_dark" }))).toBe(false);
    expect(
      computeLightCycleAlerts(
        makePayload({
          has_grow_light: true,
          mode: "continuous_dark",
          actual_light_is_on: true,
          dark_period_light_leak_guard: false,
        }),
      ).map((a) => a.id),
    ).toEqual(["lamp_on_dark"]);
  });

  it("clamps timeline inspection minutes and builds resilient screen-reader aria summaries", () => {
    const geom = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 1430,
        hours_on: 12,
        is_dimmable: true,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 20,
        pre_dark_purge_minutes: 30,
        quiet_hours_enabled: true,
        quiet_hours_start_minutes: 1320,
        quiet_hours_end_minutes: 420,
      }),
    );

    // Non-finite, negative, and >= 1440 probe minutes clamp to [0, 1439] and use payload language fallback.
    const nanProbe = describeTimelineMinute(Number.NaN, makePayload({ language: "de" }), geom);
    expect(nanProbe).toEqual({
      minute: 0,
      timeText: "00:00",
      isLit: true,
      tags: ["Tagphase", "Sonnenaufgang", "Nachtruhe"],
    });

    const overProbe = describeTimelineMinute(1440, makePayload({ language: "en" }), geom, "   ");
    expect(overProbe.minute).toBe(1439);
    expect(overProbe.timeText).toBe("23:59");
    expect(overProbe.isLit).toBe(true);

    // Inferred next transition when next_transition_action is omitted while lights are on.
    const inferredOff = buildTimelineAriaLabel(
      makePayload({
        language: "de",
        is_lights_on: true,
        hours_on: 12,
        hours_off: 12,
        lights_on_time: "06:00",
        lights_off_time: "18:00",
      }),
      720,
      Number.NaN,
    );
    expect(inferredOff).toBe(
      "24-Std.-Lichtzyklus, Tagphase (12/12), 06:00–18:00, Licht aus um 18:00, 12:00",
    );

    // Non-finite liveMin omits broken clock text; $& / $$ in switchTime stay literal; whitespace ignored.
    const literalTime = buildTimelineAriaLabel(
      makePayload({
        language: "   ",
        is_lights_on: false,
        lights_on_time: "   ",
        lights_off_time: "   ",
        next_transition_local: "20:00 $&",
        next_transition_action: "on",
      }),
      Number.NaN,
      1e308,
    );
    expect(literalTime).toBe("24 h light cycle, Dark period (18/6), Lights on at 20:00 $&");
  });
});
