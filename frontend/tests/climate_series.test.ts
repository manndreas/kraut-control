import { describe, expect, it } from "vitest";
import {
  classifyMetricStatus,
  computeYDomain,
  downsampleSeries,
  findNearestPointIndex,
  formatAxisTime,
  formatBandShort,
  formatMetricValue,
  formatNum,
  formatTooltipTime,
  HISTORY_REFRESH_MS,
  isRecorderUnavailableError,
  isTimestampDark,
  MAX_DOWNSAMPLE_BUCKETS,
  METRIC_COLORS,
  PLOT_H,
  PLOT_W,
  parseFiniteState,
  parseHistorySeries,
  parseStatisticsSeries,
  RANGE_HOURS,
  resolveDarkIntervals,
  resolveYTickDecimals,
  splitLightAndDarkSegments,
  toEpochMs,
} from "../src/climate_chart/series.ts";
import type {
  ClimateChartPoint,
  ClimateTargetsBandConfig,
  ClimateTargetsPayload,
} from "../src/types.ts";

const TARGETS: ClimateTargetsBandConfig = {
  vpd_kpa: [0.9, 1.3],
  day_temp_c: [23, 26],
  night_temp_c: [18, 21],
  rh_pct: [50, 65],
  hard_max_rh_pct: 70,
};

describe("climate_chart/series constants & primitive parsers", () => {
  it("exports chart geometry and range constants", () => {
    expect(PLOT_W).toBe(400);
    expect(PLOT_H).toBe(160);
    expect(MAX_DOWNSAMPLE_BUCKETS).toBe(90);
    expect(HISTORY_REFRESH_MS).toBe(300_000);
    expect(RANGE_HOURS).toEqual({ "6h": 6, "24h": 24, "7d": 168 });
    expect(METRIC_COLORS.vpd).toBe("#0ea5e9");
  });

  it("parses epoch seconds, epoch milliseconds, and ISO timestamps with toEpochMs", () => {
    expect(toEpochMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toEpochMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(toEpochMs(Number.NaN)).toBeNull();
    expect(toEpochMs(Number.POSITIVE_INFINITY)).toBeNull();

    expect(toEpochMs(" 1700000000 ")).toBe(1_700_000_000_000);
    expect(toEpochMs("1700000000500")).toBe(1_700_000_000_500);
    expect(toEpochMs("2026-06-14T12:00:00.000Z")).toBe(Date.parse("2026-06-14T12:00:00.000Z"));
    expect(toEpochMs("   ")).toBeNull();
    expect(toEpochMs("not-a-timestamp")).toBeNull();
    expect(toEpochMs(null)).toBeNull();
    expect(toEpochMs({})).toBeNull();
  });

  it("parses finite numeric states and filters HA sentinel values", () => {
    expect(parseFiniteState(24.5)).toBe(24.5);
    expect(parseFiniteState(Number.NaN)).toBeNull();
    expect(parseFiniteState(Number.NEGATIVE_INFINITY)).toBeNull();

    expect(parseFiniteState(" 23.4 ")).toBe(23.4);
    expect(parseFiniteState("")).toBeNull();
    expect(parseFiniteState("unknown")).toBeNull();
    expect(parseFiniteState("unavailable")).toBeNull();
    expect(parseFiniteState("none")).toBeNull();
    expect(parseFiniteState("abc")).toBeNull();
    expect(parseFiniteState(undefined)).toBeNull();
  });
});

describe("climate_chart/series history & statistics parsers", () => {
  it("parses compressed and uncompressed HA history payloads, sorting and deduplicating", () => {
    expect(parseHistorySeries(null, "sensor.t")).toEqual([]);
    expect(parseHistorySeries("bad", "sensor.t")).toEqual([]);
    expect(parseHistorySeries({}, "sensor.t")).toEqual([]);

    const result = parseHistorySeries(
      {
        "sensor.t": [
          null,
          "bad",
          { s: "unknown", lu: 1_700_000_000 },
          { s: "24.0", lu: "bad-ts" },
          { s: "25.0", lu: 1_700_000_200 },
          { state: "23.1", last_updated: "2023-11-14T22:13:20.000Z" }, // 1_700_000_000_000
          { s: "23.5", lc: 1_700_000_000 }, // same ms -> overwrites 23.1
          { state: "24.2", last_changed: 1_700_000_100 },
        ],
      },
      "sensor.t",
    );

    expect(result).toEqual([
      { t: 1_700_000_000_000, v: 23.5 },
      { t: 1_700_000_100_000, v: 24.2 },
      { t: 1_700_000_200_000, v: 25.0 },
    ]);
  });

  it("parses HA recorder statistics payloads with optional min/max envelopes", () => {
    expect(parseStatisticsSeries(null, "sensor.rh")).toEqual([]);
    expect(parseStatisticsSeries({ "sensor.rh": "bad" }, "sensor.rh")).toEqual([]);

    const result = parseStatisticsSeries(
      {
        "sensor.rh": [
          null,
          { start: null, end: null, mean: 50 }, // invalid ts
          { start: 1_700_000_100, mean: "unknown", state: "unavailable" }, // invalid val
          { start: 1_700_000_200, mean: 60, min: 62, max: 58 }, // clamped to include val
          { end: 1_700_000_000, state: 55, min: 52 }, // fallback end & state, incomplete min/max
        ],
      },
      "sensor.rh",
    );

    expect(result).toEqual([
      { t: 1_700_000_000_000, v: 55 },
      { t: 1_700_000_200_000, v: 60, min: 60, max: 60 },
    ]);

    // Deduplicates identical statistic timestamps (keeps latest)
    const dedupStats = parseStatisticsSeries(
      {
        "sensor.rh": [
          { start: 1_700_000_100, mean: 51 },
          { start: 1_700_000_100, mean: 53 },
        ],
      },
      "sensor.rh",
    );
    expect(dedupStats).toEqual([{ t: 1_700_000_100_000, v: 53 }]);
  });

  it("downsamples long series while preserving peaks, valleys, plateaus, and endpoints", () => {
    const short: ClimateChartPoint[] = [
      { t: 0, v: 1 },
      { t: 1, v: 2 },
    ];
    expect(downsampleSeries(short, 10)).toEqual(short);
    expect(downsampleSeries(short, 1)).toEqual(short);

    // Build 30 points downsampled into 4 buckets (3 inner buckets of ~9 points each):
    // Bucket 0: plateau (minIdx === maxIdx)
    // Bucket 1: valley before peak (minIdx < maxIdx)
    // Bucket 2: peak before valley (minIdx > maxIdx)
    const pts: ClimateChartPoint[] = [{ t: 0, v: 20 }];
    for (let i = 1; i <= 9; i += 1) pts.push({ t: i, v: 25 });
    for (let i = 10; i <= 18; i += 1) {
      pts.push({ t: i, v: i === 12 ? 10 : i === 16 ? 35 : 22 });
    }
    for (let i = 19; i <= 28; i += 1) {
      pts.push({ t: i, v: i === 21 ? 40 : i === 26 ? 5 : 22 });
    }
    pts.push({ t: 29, v: 21 });

    const out = downsampleSeries(pts, 4);
    expect(out[0]).toEqual({ t: 0, v: 20 });
    expect(out[out.length - 1]).toEqual({ t: 29, v: 21 });
    // Verify valley-then-peak and peak-then-valley order preserved
    expect(out.some((p) => p.t === 12 && p.v === 10)).toBe(true);
    expect(out.some((p) => p.t === 16 && p.v === 35)).toBe(true);
    expect(out.some((p) => p.t === 21 && p.v === 40)).toBe(true);
    expect(out.some((p) => p.t === 26 && p.v === 5)).toBe(true);
    for (let i = 1; i < out.length; i += 1) {
      expect(out[i].t).toBeGreaterThan(out[i - 1].t);
    }

    // Default maxBuckets parameter path
    const large: ClimateChartPoint[] = Array.from({ length: 300 }, (_, i) => ({
      t: i * 1000,
      v: Math.sin(i / 5) * 10 + 20,
    }));
    const dsLarge = downsampleSeries(large);
    expect(dsLarge.length).toBeLessThan(large.length);
  });
});

describe("climate_chart/series dark intervals & light/dark segmentation", () => {
  const startMs = Date.parse("2026-06-14T00:00:00.000Z");
  const endMs = Date.parse("2026-06-15T00:00:00.000Z");

  it("clips and sorts server-provided dark_intervals while ignoring invalid entries", () => {
    expect(resolveDarkIntervals(startMs, endMs, null)).toEqual([]);
    expect(resolveDarkIntervals(endMs, startMs, { found: true, language: "en" })).toEqual([]);

    const payload: ClimateTargetsPayload = {
      found: true,
      language: "en",
      dark_intervals: [
        ["2026-06-14T18:00:00.000Z", "2026-06-15T02:00:00.000Z"], // clipped at endMs
        ["2026-06-13T20:00:00.000Z", "2026-06-14T02:00:00.000Z"], // clipped at startMs
        ["2026-06-12T00:00:00.000Z", "2026-06-12T06:00:00.000Z"], // outside window
        ["2026-06-14T10:00:00.000Z", "2026-06-14T09:00:00.000Z"], // inverted e <= s
        ["bad", "2026-06-14T12:00:00.000Z"], // invalid
        ["only-one"] as unknown as readonly [string, string],
      ],
    };

    const intervals = resolveDarkIntervals(startMs, endMs, payload);
    expect(intervals).toEqual([
      { startMs, endMs: Date.parse("2026-06-14T02:00:00.000Z") },
      { startMs: Date.parse("2026-06-14T18:00:00.000Z"), endMs },
    ]);

    // Extends dark_intervals tail seamlessly when window advances past server_now_utc during dark period
    const serverNowIso = "2026-06-14T20:00:00.000Z";
    const extended = resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      server_now_utc: serverNowIso,
      dark_intervals: [["2026-06-14T18:00:00.000Z", serverNowIso]],
      photoperiod: {
        mode: "normal",
        is_lights_on: false,
        lights_on_minutes: 360, // 06:00 UTC -> dark 18:00..06:00
        hours_on: 12,
        tz_offset_minutes: 0,
      },
    });
    expect(extended).toEqual([{ startMs: Date.parse("2026-06-14T18:00:00.000Z"), endMs }]);
  });

  it("computes photoperiod fallback for continuous dark, continuous light, and normal schedules", () => {
    expect(resolveDarkIntervals(startMs, endMs, { found: true, language: "en" })).toEqual([]);

    expect(
      resolveDarkIntervals(startMs, endMs, {
        found: true,
        language: "en",
        photoperiod: {
          mode: "continuous_dark",
          is_lights_on: false,
          lights_on_minutes: 360,
          hours_on: 0,
        },
      }),
    ).toEqual([{ startMs, endMs }]);

    expect(
      resolveDarkIntervals(startMs, endMs, {
        found: true,
        language: "en",
        photoperiod: {
          mode: "continuous_light",
          is_lights_on: true,
          lights_on_minutes: 0,
          hours_on: 24,
        },
      }),
    ).toEqual([]);

    // 18h on starting 06:00 UTC -> dark 00:00..06:00
    const normalUtc = resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      photoperiod: {
        mode: "normal",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 18,
      },
    });
    expect(normalUtc).toEqual([{ startMs, endMs: Date.parse("2026-06-14T06:00:00.000Z") }]);

    // With +120 min tz offset: local 06:00 is 04:00 UTC -> dark [00:00..04:00] and [22:00..24:00]
    const normalTz = resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      photoperiod: {
        mode: "normal",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 18,
        tz_offset_minutes: 120,
      },
    });
    expect(normalTz).toEqual([
      { startMs, endMs: Date.parse("2026-06-14T04:00:00.000Z") },
      { startMs: Date.parse("2026-06-14T22:00:00.000Z"), endMs },
    ]);
  });

  it("partitions ranges into light/dark segments and checks dark membership", () => {
    expect(splitLightAndDarkSegments(100, 100, [])).toEqual([]);
    expect(splitLightAndDarkSegments(0, 100, [])).toEqual([
      { startMs: 0, endMs: 100, isDark: false },
    ]);

    const dark = [
      { startMs: -50, endMs: -10 }, // outside range, skipped
      { startMs: 20, endMs: 40 },
      { startMs: 80, endMs: 120 }, // clipped to 100
    ];
    expect(splitLightAndDarkSegments(0, 100, dark)).toEqual([
      { startMs: 0, endMs: 20, isDark: false },
      { startMs: 20, endMs: 40, isDark: true },
      { startMs: 40, endMs: 80, isDark: false },
      { startMs: 80, endMs: 100, isDark: true },
    ]);

    // Dark starting at startMs (no leading light) and ending before endMs (trailing light)
    expect(splitLightAndDarkSegments(0, 100, [{ startMs: 0, endMs: 30 }])).toEqual([
      { startMs: 0, endMs: 30, isDark: true },
      { startMs: 30, endMs: 100, isDark: false },
    ]);

    // Unsorted / overlapping dark intervals never emit overlapping segments
    expect(
      splitLightAndDarkSegments(0, 100, [
        { startMs: 30, endMs: 60 },
        { startMs: 10, endMs: 40 },
        { startMs: 15, endMs: 25 },
      ]),
    ).toEqual([
      { startMs: 0, endMs: 10, isDark: false },
      { startMs: 10, endMs: 40, isDark: true },
      { startMs: 40, endMs: 60, isDark: true },
      { startMs: 60, endMs: 100, isDark: false },
    ]);

    expect(isTimestampDark(20, dark)).toBe(true);
    expect(isTimestampDark(30, dark)).toBe(true);
    expect(isTimestampDark(50, dark)).toBe(false);
    expect(isTimestampDark(50, [])).toBe(false);
  });
});

describe("climate_chart/series Y-domain, lookup, status & formatting", () => {
  it("computes default and data-driven Y-axis domains across all metrics and niceStep buckets", () => {
    expect(computeYDomain("vpd", [])).toEqual({ min: 0.4, max: 1.8, ticks: [0.4, 0.8, 1.2, 1.6] });
    expect(computeYDomain("temp", [])).toEqual({
      min: 18,
      max: 28,
      ticks: [18, 20, 22, 24, 26, 28],
    });
    expect(computeYDomain("rh", [])).toEqual({ min: 40, max: 80, ticks: [40, 50, 60, 70, 80] });

    // VPD with targets and min/max envelopes, clamped >= 0
    const vpdDomain = computeYDomain("vpd", [{ t: 1, v: 0.1, min: 0.05, max: 0.2 }], {
      ...TARGETS,
      vpd_kpa: [0.4, 0.8],
    });
    expect(vpdDomain.min).toBeGreaterThanOrEqual(0);
    expect(vpdDomain.max).toBeGreaterThanOrEqual(0.8);

    // VPD when targets.vpd_kpa is null
    const vpdNoBand = computeYDomain("vpd", [{ t: 1, v: 1.1 }], { ...TARGETS, vpd_kpa: null });
    expect(vpdNoBand.ticks.length).toBeGreaterThanOrEqual(3);

    // RH clamps to [0, 100] and incorporates hard_max_rh_pct
    const rhDomain = computeYDomain("rh", [{ t: 1, v: 98 }], TARGETS);
    expect(rhDomain.min).toBeGreaterThanOrEqual(0);
    expect(rhDomain.max).toBeLessThanOrEqual(100);

    // Temperature allows negative values and hits multiple niceStep frac branches (<=1, <=2, <=2.5, <=5, >5)
    const tempNeg = computeYDomain(
      "temp",
      [
        { t: 1, v: -2 },
        { t: 2, v: 4 },
      ],
      null,
    );
    expect(tempNeg.min).toBeLessThan(0);

    for (const span of [3, 6, 8, 14, 26]) {
      const dom = computeYDomain(
        "temp",
        [
          { t: 1, v: 10 },
          { t: 2, v: 10 + span },
        ],
        null,
      );
      expect(dom.min).toBeLessThanOrEqual(10);
      expect(dom.max).toBeGreaterThanOrEqual(10 + span);
      expect(dom.ticks.length).toBeGreaterThanOrEqual(2);
    }

    // Exact power-of-10 rawStep (RH clamped at 0 with hi = 40 -> rawStep = 10 -> frac <= 1)
    const rhExactTen = computeYDomain(
      "rh",
      [
        { t: 1, v: 0 },
        { t: 2, v: 40 / 1.12 },
      ],
      null,
    );
    expect(rhExactTen.min).toBe(0);
    expect(rhExactTen.max).toBe(40);
    expect(rhExactTen.ticks).toEqual([0, 10, 20, 30, 40]);

    // Temp with targets includes day & night temp bands
    const tempWithTargets = computeYDomain("temp", [{ t: 1, v: 22 }], TARGETS);
    expect(tempWithTargets.min).toBeLessThanOrEqual(18);
    expect(tempWithTargets.max).toBeGreaterThanOrEqual(26);
  });

  it("finds nearest point index via binary search across boundary and tie cases", () => {
    expect(findNearestPointIndex([], 500)).toBe(-1);

    const pts: ClimateChartPoint[] = [
      { t: 100, v: 1 },
      { t: 200, v: 2 },
      { t: 400, v: 3 },
    ];
    expect(findNearestPointIndex(pts, 50)).toBe(0);
    expect(findNearestPointIndex(pts, 100)).toBe(0);
    expect(findNearestPointIndex(pts, 150)).toBe(0); // exact tie picks lo - 1
    expect(findNearestPointIndex(pts, 180)).toBe(1);
    expect(findNearestPointIndex(pts, 290)).toBe(1);
    expect(findNearestPointIndex(pts, 310)).toBe(2);
    expect(findNearestPointIndex(pts, 999)).toBe(2);
  });

  it("classifies metric status against active day/night target bands", () => {
    expect(classifyMetricStatus(null, "vpd", TARGETS)).toBe("neutral");
    expect(classifyMetricStatus(Number.NaN, "vpd", TARGETS)).toBe("neutral");
    expect(classifyMetricStatus(1.1, "vpd", null)).toBe("neutral");
    expect(classifyMetricStatus(1.1, "vpd", { ...TARGETS, vpd_kpa: null })).toBe("neutral");

    expect(classifyMetricStatus(0.7, "vpd", TARGETS)).toBe("below");
    expect(classifyMetricStatus(1.1, "vpd", TARGETS)).toBe("in_range");
    expect(classifyMetricStatus(1.5, "vpd", TARGETS)).toBe("above");

    expect(classifyMetricStatus(22, "temp", TARGETS, true)).toBe("below");
    expect(classifyMetricStatus(24, "temp", TARGETS, true)).toBe("in_range");
    expect(classifyMetricStatus(28, "temp", TARGETS, true)).toBe("above");
    expect(classifyMetricStatus(19, "temp", TARGETS, false)).toBe("in_range");
    expect(classifyMetricStatus(22, "temp", TARGETS, false)).toBe("above");

    expect(classifyMetricStatus(45, "rh", TARGETS)).toBe("below");
    expect(classifyMetricStatus(58, "rh", TARGETS)).toBe("in_range");
    expect(classifyMetricStatus(72, "rh", TARGETS)).toBe("above");
  });

  it("detects recorder-unavailable errors and formats values, bands, and timestamps", () => {
    expect(isRecorderUnavailableError({ code: "unknown_command" })).toBe(true);
    expect(isRecorderUnavailableError({ code: "other", message: "Unknown command" })).toBe(true);
    expect(isRecorderUnavailableError(new Error("unknown_command"))).toBe(true);
    expect(isRecorderUnavailableError("Recorder is not configured")).toBe(true);
    expect(isRecorderUnavailableError(new Error("Timeout"))).toBe(false);
    expect(isRecorderUnavailableError(null)).toBe(false);

    expect(formatNum(1.25, "en", 2)).toBe("1.25");
    expect(formatNum(1.25, "de", 2)).toBe("1,25");

    expect(formatMetricValue(null, "vpd", "en")).toBe("—");
    expect(formatMetricValue(Number.NaN, "temp", "en")).toBe("—");
    expect(formatMetricValue(1.15, "vpd", "de")).toBe("1,15 kPa");
    expect(formatMetricValue(24.3, "temp", "en")).toBe("24.3 °C");
    expect(formatMetricValue(58.6, "rh", "de")).toBe("59 %");

    expect(formatBandShort([0.9, 1.3], "vpd", "en")).toBe("0.90–1.30 kPa");
    expect(formatBandShort([22.5, 25.5], "temp", "de")).toBe("22,5–25,5 °C");
    expect(formatBandShort([50, 65], "rh", "en")).toBe("50–65 %");

    const ts = Date.parse("2026-06-14T15:45:00.000Z");
    expect(formatAxisTime(ts, "6h", "en")).toMatch(/\d{2}:\d{2}/);
    expect(formatAxisTime(ts, "24h", "de")).toMatch(/\d{2}:\d{2}/);
    expect(formatAxisTime(ts, "7d", "en")).toMatch(/\d+/);
    expect(formatAxisTime(ts, "7d", "de")).toMatch(/\d+/);

    expect(formatTooltipTime(ts, "6h", "en")).toMatch(/\d{2}:\d{2}/);
    expect(formatTooltipTime(ts, "7d", "en")).toMatch(/\d{2}:\d{2}/);
    expect(formatTooltipTime(ts, "7d", "de")).toMatch(/\d{2}:\d{2}/);

    // Dynamic Y-axis tick decimals prevent rounded/duplicate labels on 0.25 / 2.5 steps
    expect(resolveYTickDecimals("vpd", [0.4, 0.8, 1.2, 1.6])).toBe(1);
    expect(resolveYTickDecimals("vpd", [0.5, 0.75, 1.0, 1.25])).toBe(2);
    expect(resolveYTickDecimals("temp", [18, 20, 22, 24, 26])).toBe(0);
    expect(resolveYTickDecimals("temp", [17.5, 20, 22.5, 25])).toBe(1);
    expect(resolveYTickDecimals("rh", [40, 50, 60])).toBe(0);
    expect(resolveYTickDecimals("rh", [42.5, 45, 47.5])).toBe(1);

    // Midnight formats as 00:00 (h23), never 24:00
    const midnightLocal = new Date(2026, 5, 14, 0, 0, 0).getTime();
    expect(formatAxisTime(midnightLocal, "24h", "en")).toBe("00:00");
    expect(formatTooltipTime(midnightLocal, "24h", "de")).toBe("00:00");
  });
});
