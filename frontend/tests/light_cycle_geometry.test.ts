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

  it("checks segment membership with half-open bounds and negative-minute wrapping", () => {
    expect(isMinuteInSegments(360, [{ startMin: 360, endMin: 1080 }])).toBe(true);
    expect(isMinuteInSegments(400, [{ startMin: 360, endMin: 1080 }])).toBe(true);
    expect(isMinuteInSegments(1080, [{ startMin: 360, endMin: 1080 }])).toBe(false);
    expect(isMinuteInSegments(-30, [{ startMin: 1380, endMin: 1440 }])).toBe(true);
  });
});

describe("light_cycle/geometry photoperiod layout", () => {
  it("computes static layouts for continuous_dark and continuous_light with quiet hours", () => {
    const dark = computeLightCycleGeometry(
      makePayload({ mode: "continuous_dark", quiet_hours_enabled: true }),
    );
    expect(dark).toEqual({
      litSegments: [],
      sunriseSegments: [],
      sunsetSegments: [],
      purgeSegments: [],
      quietSegments: [
        { startMin: 1320, endMin: 1440 },
        { startMin: 0, endMin: 420 },
      ],
    });

    const light = computeLightCycleGeometry(
      makePayload({
        mode: "continuous_light",
        quiet_hours_enabled: true,
        quiet_hours_start_minutes: 23 * 60,
        quiet_hours_end_minutes: 6 * 60,
      }),
    );
    expect(light).toEqual({
      litSegments: [{ startMin: 0, endMin: 1440 }],
      sunriseSegments: [],
      sunsetSegments: [],
      purgeSegments: [],
      quietSegments: [
        { startMin: 1380, endMin: 1440 },
        { startMin: 0, endMin: 360 },
      ],
    });
  });

  it("computes normal layouts for default, overnight dimmable, non-dimmable, zero-hour, and shifted schedules", () => {
    // Omitted mode, lights_on_minutes, hours_on, ramps, and purge fall back to 06:00–24:00 (18/6).
    const defaults = computeLightCycleGeometry({ found: true, language: "en" });
    expect(defaults).toEqual({
      litSegments: [{ startMin: 360, endMin: 1440 }],
      sunriseSegments: [],
      sunsetSegments: [],
      purgeSegments: [],
      quietSegments: [],
    });

    // Dimmable normal mode wrapping past midnight with ramps and pre-dark purge.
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
    expect(overnight).toEqual({
      litSegments: [
        { startMin: 1200, endMin: 1440 },
        { startMin: 0, endMin: 480 },
      ],
      sunriseSegments: [{ startMin: 1200, endMin: 1230 }],
      sunsetSegments: [{ startMin: 435, endMin: 480 }],
      purgeSegments: [{ startMin: 420, endMin: 480 }],
      quietSegments: [],
    });

    // Non-dimmable lamps omit ramps while retaining the pre-dark purge window.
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
    expect(zeroHours).toEqual({
      litSegments: [],
      sunriseSegments: [],
      sunsetSegments: [],
      purgeSegments: [],
      quietSegments: [],
    });

    // Active earlier-shift day: effective_hours_on shortens lit, sunset, and purge windows.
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
    expect(shifted.sunriseSegments).toEqual([{ startMin: 480, endMin: 500 }]);
    expect(shifted.sunsetSegments).toEqual([{ startMin: 1150, endMin: 1170 }]);
    expect(shifted.purgeSegments).toEqual([{ startMin: 1150, endMin: 1170 }]);
    expect(formatRampWindows(shifted)).toBe("08:00–08:20 · 19:10–19:30");
  });
});

describe("light_cycle/geometry live clock & transition timers", () => {
  const anchorMs = Date.parse("2026-06-14T12:00:00.000Z");

  it("advances live local minutes from fetchedAtMs or server_now_utc and clamps backward drift", () => {
    // Uses fetchedAtMs when provided and wraps past midnight.
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: 1430 }),
        anchorMs + 25 * 60_000,
        anchorMs,
      ),
    ).toBe(15);

    // Falls back to server_now_utc when fetchedAtMs is omitted.
    expect(
      computeLiveLocalMinutes(
        makePayload({
          server_local_minutes: 600,
          server_now_utc: "2026-06-14T12:00:00.000Z",
        }),
        anchorMs + 10 * 60_000,
      ),
    ).toBe(610);

    // Clamps backward wall-clock drift to 0 elapsed minutes.
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: 600 }),
        anchorMs - 10 * 60_000,
        anchorMs,
      ),
    ).toBe(600);

    // Falls back to normalized base minute when neither fetchedAtMs nor valid server_now_utc exists.
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: -30, server_now_utc: undefined }),
        anchorMs,
      ),
    ).toBe(1410);
    expect(
      computeLiveLocalMinutes(
        makePayload({ server_local_minutes: undefined, server_now_utc: "invalid" }),
        anchorMs,
        Number.NaN,
      ),
    ).toBe(0);
  });

  it("computes countdown minutes to the next UTC transition with mode and fallback guards", () => {
    expect(
      computeMinutesUntilTransition(makePayload({ mode: "continuous_dark" }), anchorMs),
    ).toBeNull();
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: "2026-06-14T13:30:00.000Z" }),
        anchorMs,
      ),
    ).toBe(90);
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: "2026-06-14T11:00:00.000Z" }),
        anchorMs,
      ),
    ).toBe(0);
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: "bad", minutes_until_transition: 42 }),
        anchorMs,
      ),
    ).toBe(42);
    expect(
      computeMinutesUntilTransition(
        makePayload({ next_transition_utc: null, minutes_until_transition: undefined }),
        anchorMs,
      ),
    ).toBeNull();
  });
});

describe("light_cycle/geometry coordinate & cursor geometry", () => {
  it("maps local minutes to clamped bar percentages", () => {
    expect(minToPct(-10)).toBe(0);
    expect(minToPct(0)).toBe(0);
    expect(minToPct(720)).toBe(50);
    expect(minToPct(1440)).toBe(100);
    expect(minToPct(2000)).toBe(100);
  });

  it("snaps cursor left positions to whole device pixels across DPR 1, 2, and 3", () => {
    // Fallback before ResizeObserver reports a usable stage width.
    expect(snapCursorLeftCss(43.26, null, 2, 4)).toBe("clamp(4px, 43.26%, calc(100% - 4px))");
    expect(snapCursorLeftCss(43.26, null, 2, 0)).toBe("43.26%");
    expect(snapCursorLeftCss(50, 6, 2, 4)).toBe("clamp(4px, 50.00%, calc(100% - 4px))");

    // 43.26% of 320px = 138.432px -> DPR 1: 138px, DPR 2: 277/2 = 138.5px, DPR 3: 415/3 px.
    expect(snapCursorLeftCss(43.26, 320, 1, 4)).toBe("138px");
    expect(snapCursorLeftCss(43.26, 320, 2, 4)).toBe("138.5px");
    expect(snapCursorLeftCss(43.26, 320, 3, 4)).toBe(`${415 / 3}px`);

    // Clamps to edge insets and falls back to DPR 1 on non-positive DPR.
    expect(snapCursorLeftCss(0, 320, 2, 4)).toBe("4px");
    expect(snapCursorLeftCss(100, 320, 2, 4)).toBe("316px");
    expect(snapCursorLeftCss(50, 321, 0, 4)).toBe("161px");
  });
});

describe("light_cycle/geometry formatting helpers", () => {
  it("formats countdown minutes in English and German", () => {
    expect(formatCountdownMinutes(-5)).toBe("< 1 min");
    expect(formatCountdownMinutes(0.2, "< 1 Min.", "de")).toBe("< 1 Min.");
    expect(formatCountdownMinutes(18)).toBe("18 min");
    expect(formatCountdownMinutes(18, "< 1\u00a0Min.", "de")).toBe("18\u00a0Min.");
    expect(formatCountdownMinutes(120)).toBe("2 h");
    expect(formatCountdownMinutes(120, "< 1\u00a0Min.", "de")).toBe("2\u00a0Std.");
    expect(formatCountdownMinutes(635)).toBe("10 h 35 min");
    expect(formatCountdownMinutes(635, "< 1\u00a0Min.", "de")).toBe("10\u00a0Std. 35\u00a0Min.");
  });

  it("formats symmetric, asymmetric, hour-scale, and single-sided ramp durations", () => {
    expect(formatRampDuration(20, 20, "en")).toBe("20 min");
    expect(formatRampDuration(20, 20, "de")).toBe("20\u00a0Min.");
    expect(formatRampDuration(15, 30, "en")).toBe("15 / 30 min");
    expect(formatRampDuration(15, 30, "de")).toBe("15 / 30\u00a0Min.");
    expect(formatRampDuration(60, 90, "en")).toBe("1 h / 1 h 30 min");
    expect(formatRampDuration(0, 25, "de")).toBe("25\u00a0Min.");
    expect(formatRampDuration(25, 0, "en")).toBe("25 min");
  });

  it("formats HH:MM clock labels, photoperiod ratios, and ramp windows", () => {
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

    const sunriseOnly = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 6 * 60,
        hours_on: 12,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 0,
      }),
    );
    expect(formatRampWindows(sunriseOnly)).toBe("06:00–06:20");

    const sunsetOnly = computeLightCycleGeometry(
      makePayload({
        lights_on_minutes: 6 * 60,
        hours_on: 12,
        sunrise_ramp_minutes: 0,
        sunset_ramp_minutes: 25,
      }),
    );
    expect(formatRampWindows(sunsetOnly)).toBe("17:35–18:00");

    const noRamps = computeLightCycleGeometry(
      makePayload({ sunrise_ramp_minutes: 0, sunset_ramp_minutes: 0 }),
    );
    expect(formatRampWindows(noRamps)).toBe("");
  });

  it("formats genetics labels across known and custom values", () => {
    expect(formatGeneticsLabel(null)).toBeNull();
    expect(formatGeneticsLabel("   ")).toBeNull();
    expect(formatGeneticsLabel("autoflower")).toBe("Autoflower");
    expect(formatGeneticsLabel("  AutoFlower ", "de")).toBe("Autoflower");
    expect(formatGeneticsLabel("photoperiod")).toBe("Photoperiod");
    expect(formatGeneticsLabel("Photoperiod", "de")).toBe("Photoperiodisch");
    expect(formatGeneticsLabel("Fast Version")).toBe("Fast Version");
  });
});

describe("light_cycle/geometry live grow-light readout", () => {
  it("formats on, off, dimmed, standby-power, and localized German readouts", () => {
    expect(formatLightLiveReadout(makePayload({ has_grow_light: false }))).toBeNull();

    // On with dimmable percentage & high power (>= 10 W rounded integer) via payload language.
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

    // Explicit German override formats sub-10 W with decimal comma and NBSP before percent.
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

    // On via is_lights_on fallback, low power (< 10 W with 1 decimal), 0% omitted.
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

    // Non-dimmable lamp omits percentage even if current_light_pct is populated, and shows 0 W while on.
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: true,
          is_dimmable: false,
          current_light_pct: 80,
          current_light_power_w: 0,
        }),
      ),
    ).toEqual({ isOn: true, text: "On · 0.0 W" });

    // Off with negligible standby draw (< 0.5 W) omits power; >= 0.5 W surfaces unexpected load.
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: false,
          current_light_pct: 50,
          current_light_power_w: 0.49,
        }),
      ),
    ).toEqual({ isOn: false, text: "Off" });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: false,
          current_light_power_w: 0.5,
        }),
      ),
    ).toEqual({ isOn: false, text: "Off · 0.5 W" });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: false,
          current_light_power_w: 1.5,
        }),
      ),
    ).toEqual({ isOn: false, text: "Off · 1.5 W" });
  });

  it("formats unavailable lamps without faking schedule state", () => {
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
        "de",
      ),
    ).toEqual({
      isOn: false,
      isUnavailable: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: "Nicht verfügbar · 3,2 W",
    });
  });

  it("flags schedule mismatches and respects thermal-shutoff and inspection overrides", () => {
    // Flowering light leak -> danger; unprotected dark on -> warn; day off -> warn.
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: false,
          actual_light_is_on: true,
          dark_period_light_leak_guard: true,
        }),
      ),
    ).toEqual({
      isOn: true,
      isMismatch: true,
      mismatchSeverity: "danger",
      text: "On",
    });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: false,
          actual_light_is_on: true,
          dark_period_light_leak_guard: false,
        }),
      ),
    ).toEqual({
      isOn: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: "On",
    });

    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          is_lights_on: true,
          actual_light_is_on: false,
          thermal_shutoff_active: false,
        }),
      ),
    ).toEqual({
      isOn: false,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: "Off",
    });

    // Thermal shutoff explains off-during-day; inspection light explains unguarded on-during-dark.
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
});

describe("light_cycle/geometry schedule expectation & alerts", () => {
  it("evaluates whether the schedule expects light across modes and omitted fields", () => {
    expect(isScheduleExpectingLight(makePayload({ mode: "continuous_light" }))).toBe(true);
    expect(isScheduleExpectingLight(makePayload({ mode: "continuous_dark" }))).toBe(false);
    expect(isScheduleExpectingLight(makePayload({ mode: "normal", is_lights_on: true }))).toBe(
      true,
    );
    expect(isScheduleExpectingLight(makePayload({ mode: undefined, is_lights_on: false }))).toBe(
      false,
    );
    expect(isScheduleExpectingLight(makePayload({ mode: "normal", is_lights_on: undefined }))).toBe(
      null,
    );
  });

  it("evaluates prioritized alerts with severity, icons, localized text, and lamp presence checks", () => {
    // Flowering light-leak alert takes danger severity.
    expect(
      computeLightCycleAlerts(
        makePayload({
          has_grow_light: true,
          is_lights_on: false,
          actual_light_is_on: true,
          dark_period_light_leak_guard: true,
        }),
      ),
    ).toEqual([
      {
        id: "light_leak",
        severity: "danger",
        icon: "mdi:lightbulb-alert-outline",
        text: "Lamp is on during flowering dark period!",
      },
    ]);

    // Unprotected dark on -> warn, thermal dim -> warn, active purge (omitted mode defaults normal) -> info.
    expect(
      computeLightCycleAlerts(
        makePayload({
          mode: undefined,
          has_grow_light: true,
          is_lights_on: false,
          actual_light_is_on: true,
          dark_period_light_leak_guard: false,
          thermal_dimming_active: true,
          in_pre_dark_purge: true,
        }),
      ),
    ).toEqual([
      {
        id: "lamp_on_dark",
        severity: "warn",
        icon: "mdi:lightbulb-alert-outline",
        text: "Lamp is on during scheduled dark period",
      },
      {
        id: "thermal_dim",
        severity: "warn",
        icon: "mdi:thermometer-alert",
        text: "Thermal dimming active",
      },
      {
        id: "pre_dark_purge",
        severity: "info",
        icon: "mdi:weather-sunset-down",
        text: "Pre-dark purge active",
      },
    ]);

    // Lamp unavailable & inspection light.
    expect(
      computeLightCycleAlerts(
        makePayload({
          has_grow_light: true,
          actual_light_unavailable: true,
          inspection_light_active: true,
        }),
      ),
    ).toEqual([
      {
        id: "lamp_unavailable",
        severity: "warn",
        icon: "mdi:lightbulb-off-outline",
        text: "Grow lamp unavailable",
      },
      {
        id: "inspection",
        severity: "warn",
        icon: "mdi:flashlight",
        text: "Inspection light active",
      },
    ]);

    // Lamp off during scheduled day period (localized to German).
    expect(
      computeLightCycleAlerts(
        makePayload({
          has_grow_light: true,
          is_lights_on: true,
          actual_light_is_on: false,
        }),
        "de",
      ),
    ).toEqual([
      {
        id: "lamp_off_day",
        severity: "warn",
        icon: "mdi:lightbulb-off-outline",
        text: "Lampe ist während der geplanten Tagphase ausgeschaltet",
      },
    ]);

    // P0 thermal shutoff supersedes both thermal dimming and day-off lamp mismatch.
    expect(
      computeLightCycleAlerts(
        makePayload({
          has_grow_light: true,
          is_lights_on: true,
          actual_light_is_on: false,
          thermal_shutoff_active: true,
          thermal_dimming_active: true,
        }),
      ),
    ).toEqual([
      {
        id: "thermal_shutoff",
        severity: "danger",
        icon: "mdi:thermometer-alert",
        text: "Thermal shutoff (P0)",
      },
    ]);

    // Without a configured grow light, lamp alerts are omitted while room-level alerts still surface.
    expect(
      computeLightCycleAlerts(
        makePayload({
          has_grow_light: false,
          actual_light_unavailable: true,
          actual_light_is_on: true,
          is_lights_on: false,
          dark_period_light_leak_guard: true,
          thermal_dimming_active: true,
          in_pre_dark_purge: true,
        }),
      ).map((a) => a.id),
    ).toEqual(["thermal_dim", "pre_dark_purge"]);
  });

  it("filters cockpit-redundant alerts while preserving non-redundant warnings", () => {
    const busyPayload = makePayload({
      has_grow_light: true,
      actual_light_is_on: true,
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      thermal_shutoff_active: true,
      inspection_light_active: true,
      in_pre_dark_purge: true,
    });
    expect(computeLightCycleAlerts(busyPayload, "en", false).map((a) => a.id)).toEqual([
      "thermal_shutoff",
      "light_leak",
      "inspection",
      "pre_dark_purge",
    ]);
    expect(computeLightCycleAlerts(busyPayload, "en", true)).toEqual([]);

    // lamp_unavailable is suppressed in cockpit mode (surfaced by Cockpit Status device_fault),
    // while thermal_dim, lamp_on_dark, and lamp_off_day stay visible.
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

    const unguardedDarkPayload = makePayload({
      has_grow_light: true,
      is_lights_on: false,
      actual_light_is_on: true,
      dark_period_light_leak_guard: false,
    });
    expect(computeLightCycleAlerts(unguardedDarkPayload, "en", true).map((a) => a.id)).toEqual([
      "lamp_on_dark",
    ]);

    const dayOffPayload = makePayload({
      has_grow_light: true,
      is_lights_on: true,
      actual_light_is_on: false,
    });
    expect(computeLightCycleAlerts(dayOffPayload, "en", true).map((a) => a.id)).toEqual([
      "lamp_off_day",
    ]);
  });
});

describe("light_cycle/geometry timeline inspection & aria summaries", () => {
  it("describes schedule layers for dawn, mid-day, dusk, and plain vs. protected dark minutes", () => {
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

    expect(
      describeTimelineMinute(365, makePayload({ dark_period_light_leak_guard: true }), geom, "en"),
    ).toEqual({
      minute: 365,
      timeText: "06:05",
      isLit: true,
      tags: ["Day period", "Sunrise", "Quiet hours"],
    });

    // Mid-day minute outside sunrise/sunset/purge/quiet windows carries only the period tag.
    expect(describeTimelineMinute(720, makePayload(), geom, "en")).toEqual({
      minute: 720,
      timeText: "12:00",
      isLit: true,
      tags: ["Day period"],
    });

    expect(describeTimelineMinute(1070, makePayload(), geom, "en")).toEqual({
      minute: 1070,
      timeText: "17:50",
      isLit: true,
      tags: ["Day period", "Sunset", "Pre-dark purge", "Quiet hours"],
    });

    expect(
      describeTimelineMinute(1200, makePayload({ dark_period_light_leak_guard: true }), geom, "en"),
    ).toEqual({
      minute: 1200,
      timeText: "20:00",
      isLit: false,
      tags: ["Dark period protected", "Quiet hours"],
    });

    expect(describeTimelineMinute(1200, makePayload(), geom, "en")).toEqual({
      minute: 1200,
      timeText: "20:00",
      isLit: false,
      tags: ["Dark period", "Quiet hours"],
    });
  });

  it("builds complete screen-reader ARIA labels across normal and continuous modes", () => {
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
    ).toBe(
      "24 h light cycle, Day period (18/6), 06:00–00:00, Lights off at 00:00 (in 1 h 30 min), 12:00",
    );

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
    ).toBe(
      "24 h light cycle, Dark period protected (18/6), 20:00–08:00, Lights on at 20:00, 14:00",
    );

    expect(
      buildTimelineAriaLabel(
        makePayload({
          is_lights_on: false,
          lights_on_time: "06:00",
          lights_off_time: "00:00",
          next_transition_action: "on",
        }),
        359.8,
        0.2,
        "en",
      ),
    ).toBe(
      "24 h light cycle, Dark period (18/6), 06:00–00:00, Lights on at 06:00 (in < 1 min), 05:59",
    );

    expect(buildTimelineAriaLabel(makePayload({ mode: "continuous_dark" }), 600, null, "en")).toBe(
      "24 h light cycle, Continuous dark (0/24), 10:00",
    );

    expect(buildTimelineAriaLabel(makePayload({ mode: "continuous_light" }), 600, null, "en")).toBe(
      "24 h light cycle, Continuous light (24/0), 10:00",
    );

    // Omitted mode, hours, and switch times fall back to normal 0/24 without stray transition text.
    expect(
      buildTimelineAriaLabel(
        makePayload({
          mode: undefined,
          hours_on: undefined,
          hours_off: undefined,
          is_lights_on: false,
          dark_period_light_leak_guard: false,
          lights_on_time: undefined,
          lights_off_time: undefined,
        }),
        600,
        null,
        "en",
      ),
    ).toBe("24 h light cycle, Dark period (0/24), 10:00");
  });
});
