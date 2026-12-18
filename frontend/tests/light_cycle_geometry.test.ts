import { describe, expect, it } from "vitest";
import {
  BAR_H,
  BAR_W,
  BAR_X,
  BAR_Y,
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  formatCountdownMinutes,
  formatGeneticsLabel,
  formatHHMM,
  formatLightLiveReadout,
  formatRampWindows,
  formatRatio,
  MIN_RAMP_VISUAL_W,
  MINUTES_PER_DAY,
  minToX,
  splitIntervalSegments,
  splitWindowSegments,
} from "../src/light_cycle/geometry.ts";
import type { LightCyclePayload } from "../src/types.ts";

function makePayload(overrides: Partial<LightCyclePayload> = {}): LightCyclePayload {
  return {
    found: true,
    language: "en",
    mode: "normal",
    lights_on_minutes: 6 * 60,
    hours_on: 18,
    hours_off: 6,
    is_dimmable: true,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 30,
    quiet_hours_enabled: false,
    ...overrides,
  };
}

describe("light_cycle/geometry interval and window splitting", () => {
  it("exports bar and time constants", () => {
    expect(MINUTES_PER_DAY).toBe(1440);
    expect(BAR_X).toBe(4);
    expect(BAR_W).toBe(592);
    expect(BAR_Y).toBe(7);
    expect(BAR_H).toBe(26);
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

    // Dimmable normal mode with overnight wrap and clamped ramp durations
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

    // Zero hours_on produces empty segments
    const zeroHours = computeLightCycleGeometry(makePayload({ hours_on: 0 }));
    expect(zeroHours.litSegments).toEqual([]);
    expect(zeroHours.sunriseSegments).toEqual([]);
    expect(zeroHours.sunsetSegments).toEqual([]);
    expect(zeroHours.purgeSegments).toEqual([]);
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

    // computeMinutesUntilTransition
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
    expect(formatCountdownMinutes(-5)).toBe("0 min");
    expect(formatCountdownMinutes(18)).toBe("18 min");
    expect(formatCountdownMinutes(120)).toBe("2 h");
    expect(formatCountdownMinutes(635)).toBe("10 h 35 min");

    expect(minToX(-10)).toBe(BAR_X);
    expect(minToX(0)).toBe(BAR_X);
    expect(minToX(720)).toBe(BAR_X + BAR_W / 2);
    expect(minToX(1440)).toBe(BAR_X + BAR_W);
    expect(minToX(2000)).toBe(BAR_X + BAR_W);

    expect(formatHHMM(0)).toBe("00:00");
    expect(formatHHMM(365.9)).toBe("06:05");
    expect(formatHHMM(1440)).toBe("00:00");
    expect(formatHHMM(-30)).toBe("23:30");

    expect(formatRatio(18, 6)).toBe("18/6");
    expect(formatRatio(12.5, 11.5)).toBe("12.5/11.5");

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
    expect(formatGeneticsLabel("  AutoFlower ", { genetics_autoflower: "Auto" })).toBe("Auto");
    expect(formatGeneticsLabel("photoperiod")).toBe("Photoperiod");
    expect(formatGeneticsLabel("Photoperiod", { genetics_photoperiod: "Photo" })).toBe("Photo");
    expect(formatGeneticsLabel("Fast Version")).toBe("Fast Version");

    // No grow light -> null
    expect(formatLightLiveReadout(makePayload({ has_grow_light: false }))).toBeNull();

    // On with dimmable percentage & high power (>= 10 W rounded integer)
    expect(
      formatLightLiveReadout(
        makePayload({
          has_grow_light: true,
          actual_light_is_on: true,
          is_dimmable: true,
          current_light_pct: 74.6,
          current_light_power_w: 145.4,
          labels: { state_on: "An", state_off: "Aus" },
        }),
      ),
    ).toEqual({ isOn: true, text: "An · 75% · 145 W" });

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
  });
});
