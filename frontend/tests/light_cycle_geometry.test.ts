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
  MIN_RAMP_VISUAL_W,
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

describe("light_cycle/geometry interval and window splitting", () => {
  it("exports bar and time constants", () => {
    expect(MINUTES_PER_DAY).toBe(1440);
    expect(MIN_RAMP_VISUAL_W).toBe(18);
  });

  it("splits cyclic intervals for empty, full-day, same-day, wrapping, and negative starts", () => {
    expect(splitIntervalSegments(360, 0)).toEqual([]);
    expect(splitIntervalSegments(360, -10)).toEqual([]);
    expect(splitIntervalSegments(360, Number.NaN)).toEqual([]);

    expect(splitIntervalSegments(360, 1440)).toEqual([{ startMin: 0, endMin: 1440 }]);
    expect(splitIntervalSegments(360, 2000)).toEqual([{ startMin: 0, endMin: 1440 }]);

    expect(splitIntervalSegments(360, 1080)).toEqual([{ startMin: 360, endMin: 1440 }]);
    expect(splitIntervalSegments(1200, 720)).toEqual([
      { startMin: 1200, endMin: 1440 },
      { startMin: 0, endMin: 480 },
    ]);
    expect(splitIntervalSegments(-120, 240)).toEqual([
      { startMin: 1320, endMin: 1440 },
      { startMin: 0, endMin: 120 },
    ]);
  });

  it("splits windows across same-day, overnight, and equal-endpoint 24h cases", () => {
    expect(splitWindowSegments(360, 1080)).toEqual([{ startMin: 360, endMin: 1080 }]);
    expect(splitWindowSegments(22 * 60, 7 * 60)).toEqual([
      { startMin: 1320, endMin: 1440 },
      { startMin: 0, endMin: 420 },
    ]);
    expect(splitWindowSegments(360, 360)).toEqual([{ startMin: 0, endMin: 1440 }]);
  });
});

describe("light_cycle/geometry cycle layout & timers", () => {
  it("computes geometry for continuous_dark, continuous_light, and normal modes", () => {
    const dark = computeLightCycleGeometry(
      makePayload({ mode: "continuous_dark", quiet_hours_enabled: true }),
    );
    expect(dark.litSegments).toEqual([]);
    expect(dark.sunriseSegments).toEqual([]);
    expect(dark.sunsetSegments).toEqual([]);
    expect(dark.purgeSegments).toEqual([]);
    expect(dark.quietSegments).toEqual([
      { startMin: 1320, endMin: 1440 },
      { startMin: 0, endMin: 420 },
    ]);

    const light = computeLightCycleGeometry(
      makePayload({
        mode: "continuous_light",
        quiet_hours_enabled: true,
        quiet_hours_start_minutes: 23 * 60,
        quiet_hours_end_minutes: 6 * 60,
      }),
    );
    expect(light.litSegments).toEqual([{ startMin: 0, endMin: 1440 }]);
    expect(light.quietSegments).toEqual([
      { startMin: 1380, endMin: 1440 },
      { startMin: 0, endMin: 360 },
    ]);

    // Normal mode with defaults (omitted mode, lights_on_minutes, hours_on, ramps, purge)
    const defaults = computeLightCycleGeometry({ found: true, language: "en" });
    expect(defaults.litSegments).toEqual([{ startMin: 360, endMin: 1440 }]);
    expect(defaults.sunriseSegments).toEqual([]);
    expect(defaults.sunsetSegments).toEqual([]);
    expect(defaults.purgeSegments).toEqual([]);

    // Dimmable normal mode wrapping past midnight with ramps and pre-dark purge
    const overnight = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 20 * 60,
        hours_on: 12,
        is_dimmable: true,
        sunrise_ramp_minutes: 30,
        sunset_ramp_minutes: 45,
        pre_dark_purge_minutes: 60,
      }),
    );
    expect(overnight.litSegments).toEqual([
      { startMin: 1200, endMin: 1440 },
      { startMin: 0, endMin: 480 },
    ]);
    expect(overnight.sunriseSegments).toEqual([{ startMin: 1200, endMin: 1230 }]);
    expect(overnight.sunsetSegments).toEqual([{ startMin: 435, endMin: 480 }]);
    expect(overnight.purgeSegments).toEqual([{ startMin: 420, endMin: 480 }]);

    // Non-dimmable omits ramps but keeps purge
    const nonDimmable = computeLightCycleGeometry(
      makePayload({
        is_dimmable: false,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 20,
        pre_dark_purge_minutes: 15,
      }),
    );
    expect(nonDimmable.sunriseSegments).toEqual([]);
    expect(nonDimmable.sunsetSegments).toEqual([]);
    expect(nonDimmable.purgeSegments).toEqual([{ startMin: 1425, endMin: 1440 }]);

    const zeroHours = computeLightCycleGeometry(makePayload({ hours_on: 0 }));
    expect(zeroHours.litSegments).toEqual([]);
    expect(zeroHours.sunriseSegments).toEqual([]);
    expect(zeroHours.sunsetSegments).toEqual([]);
    expect(zeroHours.purgeSegments).toEqual([]);

    // Active earlier-shift day: effective_hours_on shortens lit, sunset, and purge windows
    const shifted = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 8 * 60,
        hours_on: 12,
        effective_hours_on: 11.5,
        is_dimmable: true,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 20,
        pre_dark_purge_minutes: 20,
      }),
    );
    expect(shifted.litSegments).toEqual([{ startMin: 480, endMin: 1170 }]);
    expect(shifted.sunsetSegments).toEqual([{ startMin: 1150, endMin: 1170 }]);
    expect(shifted.purgeSegments).toEqual([{ startMin: 1150, endMin: 1170 }]);
    expect(formatRampWindows(shifted)).toBe("08:00–08:20 · 19:10–19:30");
  });

  it("advances live local minutes and computes countdowns to next transition", () => {
    const anchor = Date.parse("2026-06-14T12:00:00.000Z");

    // Uses fetchedAtMs when provided and wraps past midnight
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: 1430 }),
        anchor + 25 * 60_000,
        anchor,
      ),
    ).toBe(15);

    // Falls back to server_now_utc when fetchedAtMs omitted
    expect(
      computeLiveLocalMinutes(
        makePayload({
          server_local_minutes: 600,
          server_now_utc: "2026-06-14T12:00:00.000Z",
        }),
        anchor + 10 * 60_000,
      ),
    ).toBe(610);

    // Clamps backward wall-clock drift to 0 elapsed
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: 600 }),
        anchor - 10 * 60_000,
        anchor,
      ),
    ).toBe(600);

    // Falls back to normalized baseMin when neither fetchedAtMs nor valid server_now_utc exists
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: -30, server_now_utc: undefined }),
        anchor,
      ),
    ).toBe(1410);
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: undefined, server_now_utc: "invalid" }),
        anchor,
        Number.NaN,
      ),
    ).toBe(0);

    expect(
      computeMinutesUntilTransition(makePayload({ mode: "continuous_dark" }), anchor),
    ).toBeNull();
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: "2026-06-14T13:30:00.000Z" }),
        anchor,
      ),
    ).toBe(90);
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: "2026-06-14T11:00:00.000Z" }),
        anchor,
      ),
    ).toBe(0);
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: "bad", minutes_until_transition: 42 }),
        anchor,
      ),
    ).toBe(42);
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: null, minutes_until_transition: undefined }),
        anchor,
      ),
    ).toBeNull();
  });
});

describe("light_cycle/geometry formatting helpers", () => {
  it("formats countdowns, bar X coordinates, HH:MM, ratios, and ramp windows", () => {
    expect(formatCountdownMinutes(-5)).toBe("< 1 min");
    expect(formatCountdownMinutes(0.2, "< 1 Min.", "de")).toBe("< 1 Min.");
    expect(formatCountdownMinutes(18)).toBe("18 min");
    expect(formatCountdownMinutes(18, "< 1\u00a0Min.", "de")).toBe("18\u00a0Min.");
    expect(formatCountdownMinutes(120)).toBe("2 h");
    expect(formatCountdownMinutes(120, "< 1\u00a0Min.", "de")).toBe("2\u00a0Std.");
    expect(formatCountdownMinutes(635)).toBe("10 h 35 min");
    expect(formatCountdownMinutes(635, "< 1\u00a0Min.", "de")).toBe("10\u00a0Std. 35\u00a0Min.");

    expect(formatRampDuration(20, 20, "en")).toBe("20 min");
    expect(formatRampDuration(20, 20, "de")).toBe("20\u00a0Min.");
    expect(formatRampDuration(15, 30, "en")).toBe("15 / 30 min");
    expect(formatRampDuration(15, 30, "de")).toBe("15 / 30\u00a0Min.");
    expect(formatRampDuration(60, 90, "en")).toBe("1 h / 1 h 30 min");
    expect(formatRampDuration(0, 25, "de")).toBe("25\u00a0Min.");

    expect(minToPct(-10)).toBe(0);
    expect(minToPct(720)).toBe(50);
    expect(minToPct(1440)).toBe(100);
    expect(minToPct(2000)).toBe(100);

    expect(isMinuteInSegments(400, [{ startMin: 360, endMin: 1080 }])).toBe(true);
    expect(isMinuteInSegments(1080, [{ startMin: 360, endMin: 1080 }])).toBe(false);
    expect(isMinuteInSegments(-30, [{ startMin: 1380, endMin: 1440 }])).toBe(true);

    expect(formatHHMM(0)).toBe("00:00");
    expect(formatHHMM(365.9)).toBe("06:05");
    expect(formatHHMM(1440)).toBe("00:00");
    expect(formatHHMM(-30)).toBe("23:30");

    expect(formatRatio(18, 6)).toBe("18/6");
    expect(formatRatio(12.5, 11.5)).toBe("12.5/11.5");
    expect(formatRatio(12.5, 11.5, "de")).toBe("12,5/11,5");

    const bothRamps = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 6 * 60,
        hours_on: 12,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 20,
      }),
    );
    expect(formatRampWindows(bothRamps)).toBe("06:00–06:20 · 17:40–18:00");

    const noRamps = computeLightCycleGeometry(
      makePayload({ sunrise_ramp_minutes: 0, sunset_ramp_minutes: 0 }),
    );
    expect(formatRampWindows(noRamps)).toBe("");
  });

  it("formats genetics labels and live grow-light readouts", () => {
    expect(formatGeneticsLabel(null)).toBeNull();
    expect(formatGeneticsLabel("   ")).toBeNull();
    expect(formatGeneticsLabel("autoflower")).toBe("Autoflower");
    expect(formatGeneticsLabel("  AutoFlower ", "de")).toBe("Autoflower");
    expect(formatGeneticsLabel("photoperiod")).toBe("Photoperiod");
    expect(formatGeneticsLabel("Photoperiod", "de")).toBe("Photoperiodisch");
    expect(formatGeneticsLabel("Fast Version")).toBe("Fast Version");

    expect(formatLightLiveReadout(makePayload({ has_grow_light: false }))).toBeNull();

    // On with dimmable percentage & high power (>= 10 W rounded integer)
    expect(
      formatLightLiveReadout(
        makePayload({
          language: "de",
          has_grow_light: true,
          actual_light_is_on: true,
          is_dimmable: true,
          current_light_pct: 74.6,
          current_light_power_w: 145.4,
        }),
      ),
    ).toEqual({ isOn: true, text: "An · 75\u00a0% · 145 W" });

    // On via is_lights_on fallback, low power (< 10 W with 1 decimal), 0% omitted
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: null,
          is_lights_on: true,
          is_dimmable: true,
          current_light_pct: 0,
          current_light_power_w: 4.26,
        }),
      ),
    ).toEqual({ isOn: true, text: "On · 4.3 W" });

    // Off with negligible standby draw (< 0.5 W) omits power
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: false,
          current_light_pct: 50,
          current_light_power_w: 0.3,
        }),
      ),
    ).toEqual({ isOn: false, text: "Off" });

    // Off with notable standby draw (>= 0.5 W) includes power
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: false,
          current_light_power_w: 1.5,
        }),
      ),
    ).toEqual({ isOn: false, text: "Off · 1.5 W" });

    // Unavailable lamp never fakes schedule state and reports optional power reading
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_unavailable: true,
          is_lights_on: true,
          current_light_power_w: 0.1,
        }),
      ),
    ).toEqual({
      isOn: false,
      isUnavailable: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: "Unavailable",
    });
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_unavailable: true,
          current_light_power_w: 120.4,
        }),
      ),
    ).toEqual({
      isOn: false,
      isUnavailable: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: "Unavailable · 120 W",
    });
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_unavailable: true,
          current_light_power_w: 3.24,
        }),
      ),
    ).toEqual({
      isOn: false,
      isUnavailable: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: "Unavailable · 3.2 W",
    });

    // Schedule mismatch detection: flowering light leak (danger), dark-period on (warn), day off (warn)
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: false,
          actual_light_is_on: true,
          dark_period_light_leak_guard: true,
        }),
      ),
    ).toMatchObject({ isOn: true, isMismatch: true, mismatchSeverity: "danger" });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: false,
          actual_light_is_on: true,
          dark_period_light_leak_guard: false,
        }),
      ),
    ).toMatchObject({ isOn: true, isMismatch: true, mismatchSeverity: "warn" });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: true,
          actual_light_is_on: false,
          thermal_shutoff_active: false,
        }),
      ),
    ).toMatchObject({ isOn: false, isMismatch: true, mismatchSeverity: "warn" });

    // Thermal shutoff explains off-during-day; inspection light explains on-during-dark
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: true,
          actual_light_is_on: false,
          thermal_shutoff_active: true,
        }),
      ),
    ).toEqual({ isOn: false, text: "Off" });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: false,
          actual_light_is_on: true,
          inspection_light_active: true,
        }),
      ),
    ).toEqual({ isOn: true, text: "On" });
  });

  it("evaluates schedule expectation, prioritized alerts, timeline inspection, and aria summaries", () => {
    expect(isScheduleExpectingLight(makePayload({ mode: "continuous_light" }))).toBe(true);
    expect(isScheduleExpectingLight(makePayload({ mode: "continuous_dark" }))).toBe(false);
    expect(isScheduleExpectingLight(makePayload({ mode: "normal", is_lights_on: true }))).toBe(
      true,
    );
    expect(isScheduleExpectingLight(makePayload({ mode: "normal", is_lights_on: undefined }))).toBe(
      null,
    );

    // Flowering light-leak alert takes danger severity
    const leakAlerts = computeLightCycleAlerts(
      makePayload({
        has_grow_light: true,
        is_lights_on: false,
        actual_light_is_on: true,
        dark_period_light_leak_guard: true,
      }),
    );
    expect(leakAlerts.map((a) => [a.id, a.severity])).toEqual([["light_leak", "danger"]]);

    // Unprotected dark on -> warn, thermal dim -> warn, inspection -> warn, active purge -> info
    const multiAlerts = computeLightCycleAlerts(
      makePayload({
        has_grow_light: true,
        is_lights_on: false,
        actual_light_is_on: true,
        dark_period_light_leak_guard: false,
        thermal_dimming_active: true,
        in_pre_dark_purge: true,
      }),
    );
    expect(multiAlerts.map((a) => a.id)).toEqual(["lamp_on_dark", "thermal_dim", "pre_dark_purge"]);

    // Lamp unavailable & lamp off during day & thermal shutoff + inspection
    const unavailAlerts = computeLightCycleAlerts(
      makePayload({
        has_grow_light: true,
        actual_light_unavailable: true,
        inspection_light_active: true,
      }),
    );
    expect(unavailAlerts.map((a) => a.id)).toEqual(["lamp_unavailable", "inspection"]);

    const offDayAlerts = computeLightCycleAlerts(
      makePayload({
        has_grow_light: true,
        is_lights_on: true,
        actual_light_is_on: false,
      }),
    );
    expect(offDayAlerts.map((a) => a.id)).toEqual(["lamp_off_day"]);

    const shutoffAlerts = computeLightCycleAlerts(
      makePayload({
        has_grow_light: true,
        is_lights_on: true,
        actual_light_is_on: false,
        thermal_shutoff_active: true,
        thermal_dimming_active: true,
      }),
    );
    expect(shutoffAlerts.map((a) => a.id)).toEqual(["thermal_shutoff"]);

    // Timeline minute inspection covers sunrise, sunset, purge, quiet hours, and protected dark
    const geom = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 360,
        hours_on: 12,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 20,
        pre_dark_purge_minutes: 30,
        quiet_hours_enabled: true,
        quiet_hours_start_minutes: 1050,
        quiet_hours_end_minutes: 420,
      }),
    );
    const dawn = describeTimelineMinute(
      365,
      makePayload({ dark_period_light_leak_guard: true }),
      geom,
      "en",
    );
    expect(dawn.timeText).toBe("06:05");
    expect(dawn.isLit).toBe(true);
    expect(dawn.tags).toEqual(["Day period", "Sunrise", "Quiet hours"]);

    const dusk = describeTimelineMinute(1070, makePayload(), geom, "en");
    expect(dusk.tags).toEqual(["Day period", "Sunset", "Pre-dark purge", "Quiet hours"]);

    const nightProtected = describeTimelineMinute(
      1200,
      makePayload({ dark_period_light_leak_guard: true }),
      geom,
      "en",
    );
    expect(nightProtected.isLit).toBe(false);
    expect(nightProtected.tags).toEqual(["Dark period protected", "Quiet hours"]);

    const nightPlain = describeTimelineMinute(1200, makePayload(), geom, "en");
    expect(nightPlain.tags).toEqual(["Dark period", "Quiet hours"]);

    // Screen-reader aria summaries for normal, protected dark, continuous_dark, continuous_light
    expect(
      buildTimelineAriaLabel(
        makePayload({
          is_lights_on: true,
          lights_on_time: "06:00",
          lights_off_time: "00:00",
          next_transition_local: "00:00",
          next_transition_action: "off",
        }),
        720,
        90,
        "en",
      ),
    ).toContain("Lights off at 00:00 (in 1 h 30 min)");

    expect(
      buildTimelineAriaLabel(
        makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: true,
          lights_on_time: "20:00",
          lights_off_time: "08:00",
          next_transition_action: "on",
        }),
        840,
        null,
        "en",
      ),
    ).toContain("Dark period protected (18/6), 20:00–08:00, Lights on at 20:00, 14:00");

    expect(
      buildTimelineAriaLabel(makePayload({ mode: "continuous_dark" }), 600, null, "en"),
    ).toContain("Continuous dark (0/24)");

    expect(
      buildTimelineAriaLabel(makePayload({ mode: "continuous_light" }), 600, null, "en"),
    ).toContain("Continuous light (24/0)");

    expect(
      buildTimelineAriaLabel(
        makePayload({
          is_lights_on: false,
          dark_period_light_leak_guard: false,
          lights_on_time: undefined,
          lights_off_time: undefined,
        }),
        600,
        null,
        "en",
      ),
    ).toContain("Dark period");
  });

  it("snaps cursor left positions to whole device pixels across DPR 1, 2, and 3", () => {
    // Fallback before stage width is measured
    expect(snapCursorLeftCss(43.26, null, 2, 4)).toBe("clamp(4px, 43.26%, calc(100% - 4px))");
    expect(snapCursorLeftCss(43.26, null, 2, 0)).toBe("43.26%");
    expect(snapCursorLeftCss(50, 6, 2, 4)).toBe("clamp(4px, 50.00%, calc(100% - 4px))");

    // DPR 1: integer CSS pixels
    expect(snapCursorLeftCss(43.26, 320, 1, 4)).toBe("138px");
    // DPR 2: half-CSS-pixel (whole device pixel) snapping
    expect(snapCursorLeftCss(43.26, 320, 2, 4)).toBe("138.5px");
    // DPR 3: 1/3 CSS-pixel snapping -> exact integer device pixel
    const dpr3 = snapCursorLeftCss(43.26, 320, 3, 4);
    expect(dpr3.endsWith("px")).toBe(true);
    const num3 = Number.parseFloat(dpr3);
    expect(Math.abs(Math.round(num3 * 3) - num3 * 3)).toBeLessThan(1e-6);

    // Clamps to edge insets
    expect(snapCursorLeftCss(0, 320, 2, 4)).toBe("4px");
    expect(snapCursorLeftCss(100, 320, 2, 4)).toBe("316px");
    // Invalid DPR falls back to 1
    expect(snapCursorLeftCss(50, 321, 0, 4)).toBe("161px");
  });

  it("filters cockpit-redundant alerts when suppressRedundantAlerts is enabled and localizes DE live readout", () => {
    const busyPayload = makePayload({
      has_grow_light: true,
      actual_light_is_on: true,
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      thermal_shutoff_active: true,
      inspection_light_active: true,
      in_pre_dark_purge: true,
    });
    const standalone = computeLightCycleAlerts(busyPayload, "en", false);
    expect(standalone.map((a) => a.id)).toContain("thermal_shutoff");
    expect(standalone.map((a) => a.id)).toContain("inspection");
    expect(standalone.map((a) => a.id)).toContain("pre_dark_purge");

    const cockpit = computeLightCycleAlerts(busyPayload, "en", true);
    expect(cockpit).toEqual([]);

    // lamp_unavailable is also suppressed in cockpit mode (already surfaced by Cockpit Status
    // device_fault) while thermal_dim remains visible; standalone mode keeps lamp_unavailable.
    const faultPayload = makePayload({
      has_grow_light: true,
      actual_light_unavailable: true,
      thermal_dimming_active: true,
    });
    expect(computeLightCycleAlerts(faultPayload, "en", false).map((a) => a.id)).toEqual([
      "lamp_unavailable",
      "thermal_dim",
    ]);
    expect(computeLightCycleAlerts(faultPayload, "en", true).map((a) => a.id)).toEqual([
      "thermal_dim",
    ]);

    // German readout formats percentage with space and sub-10 W with decimal comma
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: true,
          is_dimmable: true,
          current_light_pct: 75,
          current_light_power_w: 4.3,
        }),
        "de",
      ),
    ).toEqual({ isOn: true, text: "An · 75\u00a0% · 4,3 W" });
  });
});
