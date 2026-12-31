import { describe, expect, it } from "vitest";
import {
  classifyMetricStatus,
  computeBulletGauge,
  computeControlSpreadBand,
  computeSeriesBounds,
  computeYDomain,
  downsampleSeries,
  findNearestPointIndex,
  formatAxisTime,
  formatBandShort,
  formatEventClock,
  formatMetricValue,
  formatTooltipTime,
  isRecorderUnavailableError,
  isTimestampDark,
  MAX_DOWNSAMPLE_BUCKETS,
  METRIC_COLORS,
  METRIC_ICONS,
  PLACEMENT_COLORS,
  PLACEMENT_DASH,
  parseActivityChartMarkers,
  parseFiniteState,
  parseHistorySegments,
  parseHistorySeries,
  parseStatisticsSeries,
  RANGE_HOURS,
  resolveDarkIntervals,
  resolveLiveMetricReading,
  resolveYTickDecimals,
  STATUS_ICONS,
  sampleSeriesAtTimestamp,
  splitLightAndDarkSegments,
  toEpochMs,
} from "../src/cards/climate_chart/series.ts";
import type {
  ClimateChartPoint,
  ClimateTargetsBandConfig,
  ClimateTargetsPayload,
  HassEntityState,
} from "../src/types.ts";

const TARGETS: ClimateTargetsBandConfig = {
  vpd_kpa: [0.9, 1.3],
  day_temp_c: [23, 26],
  night_temp_c: [18, 21],
  rh_pct: [50, 65],
  hard_max_rh_pct: 70,
};

describe("climate_chart/series immutability and primitive numeric edge cases", () => {
  it("freezes exported lookup maps against accidental runtime mutation", () => {
    expect(Object.isFrozen(PLACEMENT_COLORS)).toBe(true);
    expect(Object.isFrozen(PLACEMENT_DASH)).toBe(true);
    expect(Object.isFrozen(RANGE_HOURS)).toBe(true);
    expect(Object.isFrozen(METRIC_COLORS)).toBe(true);
    expect(Object.isFrozen(METRIC_ICONS)).toBe(true);
    expect(Object.isFrozen(STATUS_ICONS)).toBe(true);
  });

  it("normalizes negative zero and rejects out-of-range or non-decimal inputs in toEpochMs", () => {
    expect(Object.is(toEpochMs(-0), 0)).toBe(true);
    expect(Object.is(toEpochMs("-0"), 0)).toBe(true);
    expect(Object.is(toEpochMs("-0.0"), 0)).toBe(true);
    expect(Object.is(toEpochMs("1970-01-01T00:00:00.000Z"), 0)).toBe(true);

    expect(toEpochMs(8_640_000_000_000_000)).toBe(8_640_000_000_000_000);
    expect(toEpochMs(-8_640_000_000_000_000)).toBe(-8_640_000_000_000_000);
    expect(toEpochMs(8_640_000_000_000_001)).toBeNull();
    expect(toEpochMs(-8_640_000_000_000_001)).toBeNull();
    expect(toEpochMs(1e20)).toBeNull();
    expect(toEpochMs("1e20")).toBeNull();
    expect(toEpochMs("1e309")).toBeNull();
    expect(toEpochMs("1.7e9")).toBe(1_700_000_000_000);

    // Non-decimal JS numeric literals must not parse as Unix epoch seconds.
    expect(toEpochMs("0x10")).toBeNull();
    expect(toEpochMs("0b101")).toBeNull();
    expect(toEpochMs("0o10")).toBeNull();
  });

  it("normalizes negative zero and rejects non-decimal or overflowing states in parseFiniteState", () => {
    expect(Object.is(parseFiniteState(-0), 0)).toBe(true);
    expect(Object.is(parseFiniteState("-0"), 0)).toBe(true);
    expect(Object.is(parseFiniteState("-0.0"), 0)).toBe(true);

    expect(parseFiniteState("+2.5e1")).toBe(25);
    expect(parseFiniteState("-.5")).toBe(-0.5);
    expect(parseFiniteState("5.")).toBe(5);

    expect(parseFiniteState("0x10")).toBeNull();
    expect(parseFiniteState("0b10")).toBeNull();
    expect(parseFiniteState("0o10")).toBeNull();
    expect(parseFiniteState("UNAVAILABLE")).toBeNull();
    expect(parseFiniteState("UNKNOWN")).toBeNull();
    expect(parseFiniteState("None")).toBeNull();
    expect(parseFiniteState("1e309")).toBeNull();
    expect(parseFiniteState("-1e309")).toBeNull();
  });
});

describe("climate_chart/series history segmentation, carry-forward & prototype safety", () => {
  it("blocks prototype-chain lookups and non-object containers in history and statistics parsers", () => {
    const inheritedHistory = Object.create({
      "sensor.t": [{ s: "24.0", lu: 1_700_000_000 }],
    }) as Record<string, unknown>;
    expect(parseHistorySeries(inheritedHistory, "sensor.t")).toEqual([]);
    expect(parseHistorySegments(inheritedHistory, "sensor.t")).toEqual([]);
    expect(parseHistorySeries([{ s: "24.0", lu: 1_700_000_000 }], "0")).toEqual([]);
    expect(parseHistorySeries({}, "toString")).toEqual([]);

    const inheritedItem = Object.create({ s: "24.0", lu: 1_700_000_000 });
    expect(parseHistorySeries({ "sensor.t": [inheritedItem, ["bad"]] }, "sensor.t")).toEqual([]);

    const inheritedStats = Object.create({
      "sensor.rh": [{ start: 1_700_000_000, mean: 55 }],
    }) as Record<string, unknown>;
    expect(parseStatisticsSeries(inheritedStats, "sensor.rh")).toEqual([]);
    expect(parseStatisticsSeries([{ start: 1_700_000_000, mean: 55 }], "0")).toEqual([]);
    expect(parseStatisticsSeries({}, "constructor")).toEqual([]);

    const inheritedStatItem = Object.create({
      start: 1_700_000_000,
      mean: 55,
      min: 50,
      max: 60,
    });
    expect(parseStatisticsSeries({ "sensor.rh": [inheritedStatItem, []] }, "sensor.rh")).toEqual(
      [],
    );
  });

  it("falls back cleanly across timestamp fields and ignores invalid startMs anchors", () => {
    const res = parseHistorySeries(
      {
        "sensor.t": [
          { s: "22.0", lu: "", lc: 1_700_000_100 },
          { s: "23.0", lu: "invalid", last_updated: 1_700_000_200 },
          { state: "24.0", last_updated: "", last_changed: 1_700_000_300 },
          { s: "25.0" },
        ],
      },
      "sensor.t",
    );
    expect(res).toEqual([
      { t: 1_700_000_100_000, v: 22 },
      { t: 1_700_000_200_000, v: 23 },
      { t: 1_700_000_300_000, v: 24 },
    ]);

    // Non-finite or out-of-Date-range startMs must not fabricate bogus carry-forward timestamps.
    const raw = { "sensor.t": [{ s: "21.5", lu: 1_700_000_000 }] };
    expect(parseHistorySeries(raw, "sensor.t", Number.POSITIVE_INFINITY)).toEqual([
      { t: 1_700_000_000_000, v: 21.5 },
    ]);
    expect(parseHistorySeries(raw, "sensor.t", Number.NaN)).toEqual([
      { t: 1_700_000_000_000, v: 21.5 },
    ]);
    expect(parseHistorySeries(raw, "sensor.t", 1e20)).toEqual([{ t: 1_700_000_000_000, v: 21.5 }]);

    // Negative zero startMs normalizes to +0 on the projected point.
    const zeroCarry = parseHistorySeries({ "sensor.t": [{ s: "-0.0", lu: -5 }] }, "sensor.t", -0);
    expect(zeroCarry).toEqual([{ t: 0, v: 0 }]);
    expect(Object.is(zeroCarry[0].t, 0)).toBe(true);
    expect(Object.is(zeroCarry[0].v, 0)).toBe(true);

    // Statistics fallback when start is empty/invalid but end is valid.
    const stats = parseStatisticsSeries(
      {
        "sensor.rh": [{ start: "", end: 1_700_000_400, mean: "-0.0", min: "-0.0", max: 5 }],
      },
      "sensor.rh",
    );
    expect(stats).toEqual([{ t: 1_700_000_400_000, v: 0, min: 0, max: 5 }]);
    expect(Object.is(stats[0].v, 0)).toBe(true);
    expect(Object.is(stats[0].min, 0)).toBe(true);
  });

  it("splits contiguous history segments across genuine unavailable and unknown outages", () => {
    const startMs = 1_700_000_100_000;
    const segments = parseHistorySegments(
      {
        "sensor.t": [
          { s: "22.5", lu: 1_700_000_050 }, // pre-window carry-forward onto startMs
          { s: "23.0", lu: 1_700_000_150 },
          { s: "unavailable", lu: 1_700_000_200 },
          { s: "unknown", lu: 1_700_000_250 },
          { s: "24.5", lu: 1_700_000_300 },
          { s: "24.8", lu: 1_700_000_350 },
          { s: "unavailable", lu: 1_700_000_400 }, // trailing outage emits no empty segment
        ],
      },
      "sensor.t",
      startMs,
    );

    expect(segments).toEqual([
      [
        { t: startMs, v: 22.5 },
        { t: 1_700_000_150_000, v: 23.0 },
      ],
      [
        { t: 1_700_000_300_000, v: 24.5 },
        { t: 1_700_000_350_000, v: 24.8 },
      ],
    ]);

    // Carry-forward immediately followed by an in-window outage keeps the startMs segment separate.
    const carryThenOutage = parseHistorySegments(
      {
        "sensor.t": [
          { s: "21.0", lu: 1_700_000_000 },
          { s: "unavailable", lu: 1_700_000_120 },
          { s: "25.0", lu: 1_700_000_200 },
        ],
      },
      "sensor.t",
      startMs,
    );
    expect(carryThenOutage).toEqual([
      [{ t: startMs, v: 21.0 }],
      [{ t: 1_700_000_200_000, v: 25.0 }],
    ]);

    // Leading outage and all-unavailable payloads never emit empty segments.
    expect(
      parseHistorySegments(
        {
          "sensor.t": [
            { s: "unavailable", lu: 1_700_000_110 },
            { s: "23.4", lu: 1_700_000_150 },
          ],
        },
        "sensor.t",
        startMs,
      ),
    ).toEqual([[{ t: 1_700_000_150_000, v: 23.4 }]]);

    expect(
      parseHistorySegments(
        { "sensor.t": [{ s: "unavailable", lu: 1_700_000_110 }] },
        "sensor.t",
        startMs,
      ),
    ).toEqual([]);
  });
});

describe("climate_chart/series downsampling precision, NaN safety & immutability", () => {
  it("handles non-finite or fractional maxBuckets and prevents mutation aliasing", () => {
    const pts: ClimateChartPoint[] = Array.from({ length: 20 }, (_, i) => ({
      t: i * 1000,
      v: 20 + i,
    }));

    const nanCopy = downsampleSeries(pts, Number.NaN);
    expect(nanCopy).toEqual(pts);
    nanCopy[0].v = 999;
    expect(pts[0].v).toBe(20);

    const infCopy = downsampleSeries(pts, Number.POSITIVE_INFINITY);
    expect(infCopy).toEqual(pts);

    const fracDownsampled = downsampleSeries(pts, 4.9);
    expect(fracDownsampled.length).toBeLessThanOrEqual(8);
    fracDownsampled[0].v = -1;
    expect(pts[0].v).toBe(20);
  });

  it("never drops a penultimate-point spike due to IEEE-754 bucket-edge rounding", () => {
    // With default maxBuckets=90 (89 inner buckets) and 190 points (188 inner),
    // `89 * (188 / 89)` evaluates to `187.99999999999997`, whose floor is 187.
    const pts: ClimateChartPoint[] = Array.from({ length: 190 }, (_, i) => ({
      t: i * 1000,
      v: i === 188 ? 89.5 : 55.0,
    }));
    const out = downsampleSeries(pts, MAX_DOWNSAMPLE_BUCKETS);
    expect(out.some((p) => p.t === 188_000 && p.v === 89.5)).toBe(true);
  });

  it("ignores non-finite values inside downsampling buckets instead of losing real extrema", () => {
    // 10 points with maxBuckets=3 => 2 inner buckets: [1..4] and [5..8].
    const pts: ClimateChartPoint[] = [
      { t: 0, v: 20 },
      { t: 1, v: Number.NaN }, // starts bucket 0 with NaN
      { t: 2, v: 12 },
      { t: 3, v: 34 },
      { t: 4, v: Number.POSITIVE_INFINITY },
      { t: 5, v: Number.NaN }, // all-non-finite bucket 1
      { t: 6, v: Number.NEGATIVE_INFINITY },
      { t: 7, v: Number.NaN },
      { t: 8, v: Number.POSITIVE_INFINITY },
      { t: 9, v: 21 },
    ];
    const out = downsampleSeries(pts, 3);
    expect(out).toEqual([
      { t: 0, v: 20 },
      { t: 2, v: 12 },
      { t: 3, v: 34 },
      { t: 9, v: 21 },
    ]);
  });
});

describe("climate_chart/series dark intervals & light/dark segmentation edge cases", () => {
  const startMs = Date.parse("2026-06-14T00:00:00.000Z");
  const endMs = Date.parse("2026-06-15T00:00:00.000Z");

  it("rejects non-finite or out-of-range bounds and fails closed on non-finite hours_on", () => {
    const darkPayload: ClimateTargetsPayload = {
      found: true,
      language: "en",
      photoperiod: {
        mode: "normal",
        is_lights_on: false,
        lights_on_minutes: 360,
        hours_on: Number.NaN,
      },
    };
    expect(resolveDarkIntervals(Number.NaN, endMs, darkPayload)).toEqual([]);
    expect(resolveDarkIntervals(startMs, Number.POSITIVE_INFINITY, darkPayload)).toEqual([]);
    expect(resolveDarkIntervals(-1e20, endMs, darkPayload)).toEqual([]);
    expect(resolveDarkIntervals(startMs, 1e20, darkPayload)).toEqual([]);

    // Non-finite hours_on fails closed to continuous dark (matching backend photoperiod.py).
    expect(resolveDarkIntervals(startMs, endMs, darkPayload)).toEqual([{ startMs, endMs }]);

    // Non-finite lights_on_minutes returns empty safely.
    expect(
      resolveDarkIntervals(startMs, endMs, {
        found: true,
        language: "en",
        photoperiod: {
          mode: "normal",
          is_lights_on: true,
          lights_on_minutes: Number.NaN,
          hours_on: 12,
        },
      }),
    ).toEqual([]);

    // Span exceeding 10 years returns empty without stalling.
    expect(
      resolveDarkIntervals(0, 4000 * 86_400_000, {
        found: true,
        language: "en",
        photoperiod: {
          mode: "normal",
          is_lights_on: true,
          lights_on_minutes: 360,
          hours_on: 12,
        },
      }),
    ).toEqual([]);

    // Corrupt tz_offset_minutes falls back to UTC (0); negative offset and negative minutes work.
    const badTz = resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      photoperiod: {
        mode: "normal",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 18,
        tz_offset_minutes: 99_999,
      },
    });
    expect(badTz).toEqual([{ startMs, endMs: Date.parse("2026-06-14T06:00:00.000Z") }]);

    // UTC-5 (-300 min), 06:00 local = 11:00 UTC, 18h on => dark 05:00..11:00 UTC.
    const negTz = resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      photoperiod: {
        mode: "normal",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 18,
        tz_offset_minutes: -300,
      },
    });
    expect(negTz).toEqual([
      {
        startMs: Date.parse("2026-06-14T05:00:00.000Z"),
        endMs: Date.parse("2026-06-14T11:00:00.000Z"),
      },
    ]);

    // Invalid server_now_utc skips tail extrapolation cleanly.
    const noTail = resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      server_now_utc: "not-a-date",
      dark_intervals: [["2026-06-14T00:00:00.000Z", "2026-06-14T06:00:00.000Z"]],
      photoperiod: {
        mode: "continuous_dark",
        is_lights_on: false,
        lights_on_minutes: 0,
        hours_on: 0,
      },
    });
    expect(noTail).toEqual([{ startMs, endMs: Date.parse("2026-06-14T06:00:00.000Z") }]);
  });

  it("filters corrupt intervals before sorting in splitLightAndDarkSegments and isTimestampDark", () => {
    expect(splitLightAndDarkSegments(Number.NaN, 100, [])).toEqual([]);
    expect(splitLightAndDarkSegments(0, Number.POSITIVE_INFINITY, [])).toEqual([]);

    const segs = splitLightAndDarkSegments(-0, 100, [
      { startMs: Number.NaN, endMs: 50 },
      { startMs: 80, endMs: 20 },
      { startMs: 40, endMs: 40 },
      { startMs: 20, endMs: 60 },
      { startMs: Number.NEGATIVE_INFINITY, endMs: 10 },
    ]);
    expect(segs).toEqual([
      { startMs: 0, endMs: 20, isDark: false },
      { startMs: 20, endMs: 60, isDark: true },
      { startMs: 60, endMs: 100, isDark: false },
    ]);
    expect(Object.is(segs[0].startMs, 0)).toBe(true);

    expect(isTimestampDark(Number.NaN, [{ startMs: 0, endMs: 100 }])).toBe(false);
    expect(
      isTimestampDark(50, [
        { startMs: Number.NaN, endMs: 100 },
        { startMs: 50, endMs: 50 },
        { startMs: 80, endMs: 20 },
        { startMs: Number.NEGATIVE_INFINITY, endMs: Number.POSITIVE_INFINITY },
      ]),
    ).toBe(false);
  });
});

describe("climate_chart/series Y-domain robustness & scale bounds", () => {
  it("ignores non-finite inputs, extreme overflow values, and out-of-range RH/VPD clamping edges", () => {
    // Non-finite points & targets do not poison valid readings.
    const cleanRh = computeYDomain(
      "rh",
      [
        { t: 1, v: Number.NaN, min: Number.NEGATIVE_INFINITY, max: Number.POSITIVE_INFINITY },
        { t: 2, v: 55 },
      ],
      { ...TARGETS, rh_pct: [Number.NaN, 65], hard_max_rh_pct: Number.NaN },
      [[{ t: 1, v: 60, min: 52, max: 66 }]],
    );
    expect(cleanRh.min).toBeLessThanOrEqual(52);
    expect(cleanRh.max).toBeGreaterThanOrEqual(66);
    expect(cleanRh.ticks.every(Number.isFinite)).toBe(true);

    // All non-finite values fall back cleanly to metric default domains.
    expect(computeYDomain("vpd", [{ t: 1, v: Number.NaN }])).toEqual({
      min: 0.4,
      max: 1.8,
      ticks: [0.4, 0.8, 1.2, 1.6],
    });
    expect(
      computeYDomain("temp", [
        { t: 1, v: -0.9e308 },
        { t: 2, v: 0.9e308 },
      ]),
    ).toEqual({ min: 18, max: 28, ticks: [18, 20, 22, 24, 26, 28] });
    expect(
      computeYDomain("temp", [
        { t: 1, v: 0 },
        { t: 2, v: 1.6e308 },
      ]),
    ).toEqual({ min: 18, max: 28, ticks: [18, 20, 22, 24, 26, 28] });
    expect(
      computeYDomain("temp", [
        { t: 1, v: -0.6e308 },
        { t: 2, v: 0.6e308 },
      ]),
    ).toEqual({ min: 18, max: 28, ticks: [18, 20, 22, 24, 26, 28] });
    expect(computeYDomain("temp", [{ t: 1, v: 1e17 }])).toEqual({
      min: 18,
      max: 28,
      ticks: [18, 20, 22, 24, 26, 28],
    });

    // Out-of-range RH sensors never collapse or invert the [0, 100] domain.
    for (const badRh of [-30, 0, 99.9, 112.39, 120]) {
      const dom = computeYDomain("rh", [{ t: 1, v: badRh }], null);
      expect(dom.min).toBeGreaterThanOrEqual(0);
      expect(dom.max).toBeLessThanOrEqual(100);
      expect(dom.max - dom.min).toBeGreaterThanOrEqual(20);
      expect(dom.ticks.length).toBeGreaterThanOrEqual(2);
    }

    // Negative or zero VPD stays >= 0 with usable vertical span.
    for (const badVpd of [-5, 0]) {
      const dom = computeYDomain("vpd", [{ t: 1, v: badVpd }], null);
      expect(dom.min).toBe(0);
      expect(dom.max).toBeGreaterThanOrEqual(0.6);
      expect(dom.ticks.length).toBeGreaterThanOrEqual(2);
    }

    // Exercises frac <= 1 (exact rawStep = 10) and frac <= 2.5 niceStep branches.
    const stepExactTen = computeYDomain(
      "rh",
      [
        { t: 1, v: 66 },
        { t: 2, v: 116 },
      ],
      null,
    );
    expect(stepExactTen).toEqual({ min: 60, max: 100, ticks: [60, 70, 80, 90, 100] });

    const step25 = computeYDomain(
      "temp",
      [
        { t: 1, v: 20 },
        { t: 2, v: 27.5 },
      ],
      null,
    );
    expect(step25.ticks[1] - step25.ticks[0]).toBe(2.5);

    // Zero tick is always +0, never -0.
    const crossZero = computeYDomain(
      "temp",
      [
        { t: 1, v: -3 },
        { t: 2, v: 3 },
      ],
      null,
    );
    const zeroTick = crossZero.ticks.find((t) => t === 0);
    expect(zeroTick).toBe(0);
    expect(Object.is(zeroTick, 0)).toBe(true);

    // Large series avoids Math.min(...vals) call-stack overflow.
    const huge: ClimateChartPoint[] = Array.from({ length: 150_000 }, (_, i) => ({
      t: i,
      v: 20 + (i % 10),
    }));
    const hugeDom = computeYDomain("temp", huge, null);
    expect(hugeDom.min).toBeLessThanOrEqual(20);
    expect(hugeDom.max).toBeGreaterThanOrEqual(29);
  });

  it("ignores non-finite ticks in resolveYTickDecimals", () => {
    expect(resolveYTickDecimals("vpd", [0.4, Number.NaN, Number.POSITIVE_INFINITY, 0.8])).toBe(1);
    expect(resolveYTickDecimals("temp", [20, Number.NaN, 22])).toBe(0);
  });
});

describe("climate_chart/series sampling, spread band & nearest-index edge cases", () => {
  it("handles non-finite targets, duplicate timestamps, multi-step binary search, and non-finite values", () => {
    const pts: ClimateChartPoint[] = [
      { t: 1000, v: 20 },
      { t: 1000, v: 25 },
      { t: 2000, v: 26 },
      { t: 3000, v: Number.NaN },
      { t: 4000, v: -0 },
    ];

    expect(sampleSeriesAtTimestamp(pts, Number.NaN)).toBeNull();
    expect(sampleSeriesAtTimestamp(pts, Number.POSITIVE_INFINITY)).toBeNull();
    // Exact match on duplicate first timestamp returns the latest sample at t=1000.
    expect(sampleSeriesAtTimestamp(pts, 1000)).toBe(25);
    expect(sampleSeriesAtTimestamp(pts, 500)).toBe(20);
    // Interior hit advances `lo = mid` in binary search.
    expect(sampleSeriesAtTimestamp(pts, 2500)).toBe(26);
    expect(sampleSeriesAtTimestamp(pts, 3500)).toBeNull();
    const lastZero = sampleSeriesAtTimestamp(pts, 4500);
    expect(Object.is(lastZero, 0)).toBe(true);

    // Non-finite first/last values return null rather than NaN.
    expect(sampleSeriesAtTimestamp([{ t: 1000, v: Number.NaN }], 500)).toBeNull();
    expect(sampleSeriesAtTimestamp([{ t: 1000, v: Number.POSITIVE_INFINITY }], 2000)).toBeNull();

    expect(findNearestPointIndex(pts, Number.NaN)).toBe(-1);
    expect(findNearestPointIndex(pts, Number.NEGATIVE_INFINITY)).toBe(-1);
  });

  it("handles non-monotonic references, non-finite values, and <2 valid spread rows", () => {
    const p1: ClimateChartPoint[] = [
      { t: 1000, v: 20 },
      { t: 2000, v: 24 },
      { t: 3000, v: 28 },
    ];
    const p2: ClimateChartPoint[] = [
      { t: 1000, v: 22 },
      { t: 2000, v: 26 },
      { t: 3000, v: 30 },
    ];

    expect(computeControlSpreadBand([{ t: 1000, v: 21 }], [p1, p2])).toEqual([]);

    // Out-of-order reference timestamps step probe cursors backward accurately.
    const nonMonotonic = computeControlSpreadBand(
      [
        { t: 3000, v: 29 },
        { t: Number.NaN, v: 25 },
        { t: 1000, v: 21 },
      ],
      [p1, p2],
    );
    expect(nonMonotonic).toEqual([
      { t: 3000, min: 28, max: 30 },
      { t: 1000, min: 20, max: 22 },
    ]);

    // Fewer than 2 valid spread points returns empty rather than a degenerate 1-point polygon.
    const singleValidRow = computeControlSpreadBand(
      [
        { t: 1000, v: 21 },
        { t: 2000, v: 25 },
      ],
      [
        [
          { t: 1000, v: Number.NaN },
          { t: 2000, v: 24 },
        ],
        p2,
      ],
    );
    expect(singleValidRow).toEqual([]);

    // Normalizes -0 timestamps and values.
    const zeroSpread = computeControlSpreadBand(
      [
        { t: -0, v: 0 },
        { t: 1000, v: 1 },
      ],
      [
        [
          { t: 0, v: -0 },
          { t: 1000, v: -0 },
        ],
        [
          { t: 0, v: 2 },
          { t: 1000, v: 3 },
        ],
      ],
    );
    expect(Object.is(zeroSpread[0].t, 0)).toBe(true);
    expect(Object.is(zeroSpread[0].min, 0)).toBe(true);
  });
});

describe("climate_chart/series status, live reading, bounds, gauge, error & formatting edges", () => {
  it("rejects non-finite or inverted target bands in classifyMetricStatus and computeBulletGauge", () => {
    expect(classifyMetricStatus(1.1, "vpd", { ...TARGETS, vpd_kpa: [Number.NaN, 1.3] })).toBe(
      "neutral",
    );
    expect(classifyMetricStatus(1.2, "vpd", { ...TARGETS, vpd_kpa: [1.5, 1.0] })).toBe("neutral");
    expect(
      classifyMetricStatus(75, "rh", { ...TARGETS, rh_pct: [Number.NaN, 65], hard_max_rh_pct: 70 }),
    ).toBe("above_ceiling");

    expect(computeBulletGauge("vpd", 1.1, { ...TARGETS, vpd_kpa: [Number.NaN, 1.3] })).toBeNull();
    expect(
      computeBulletGauge("temp", 22, {
        ...TARGETS,
        day_temp_c: [-1e308, 1e308],
        night_temp_c: [-1e308, 1e308],
      }),
    ).toBeNull();
    expect(
      computeBulletGauge("temp", 1e17, {
        ...TARGETS,
        day_temp_c: [1e17, 1e17],
        night_temp_c: [1e17, 1e17],
      }),
    ).toBeNull();

    // Missing or corrupt sibling temperature band falls back to the active band.
    const dayOnly = computeBulletGauge(
      "temp",
      24,
      { ...TARGETS, night_temp_c: [Number.NaN, 21] },
      true,
    );
    expect(dayOnly).not.toBeNull();
    expect(dayOnly!.min).toBe(19.5);
    expect(dayOnly!.max).toBe(29.5);

    const nightOnly = computeBulletGauge("temp", 19, { ...TARGETS, day_temp_c: null }, false);
    expect(nightOnly).not.toBeNull();
    expect(nightOnly!.min).toBe(14.5);
    expect(nightOnly!.max).toBe(24.5);

    // Narrow band at the right edge of [0, 100] never overflows past 100%.
    const rightEdgeRh = computeBulletGauge("rh", 99.5, { ...TARGETS, rh_pct: [99, 100] }, true);
    expect(rightEdgeRh).not.toBeNull();
    expect(rightEdgeRh!.lowPct + rightEdgeRh!.widthPct).toBeLessThanOrEqual(100.0001);

    // RH bullet gauge with missing live reading omits the needle cleanly.
    const rhNoLive = computeBulletGauge("rh", null, TARGETS, true, false);
    expect(rhNoLive).not.toBeNull();
    expect(rhNoLive!.needlePct).toBeNull();
    expect(rhNoLive!.status).toBe("neutral");

    // Negative zero band bounds normalize to +0.
    const zeroBand = computeBulletGauge("vpd", -0, { ...TARGETS, vpd_kpa: [-0, 1] }, true);
    expect(zeroBand).not.toBeNull();
    expect(Object.is(zeroBand!.targetLow, 0)).toBe(true);
    expect(Object.is(zeroBand!.min, 0)).toBe(true);
  });

  it("blocks prototype-chain leaks and normalizes fallback values in resolveLiveMetricReading", () => {
    const meta: ClimateTargetsPayload = {
      found: true,
      language: "en",
      entities: { vpd: "sensor.vpd", temp: "sensor.temp", rh: "sensor.rh" },
      live: { vpd_kpa: -0, temp_c: Number.NaN, rh_pct: null },
    };

    const protoStates = Object.create({
      "sensor.vpd": { state: "9.9" },
    }) as Readonly<Record<string, HassEntityState | undefined>>;
    const vpdRes = resolveLiveMetricReading("vpd", protoStates, meta);
    expect(vpdRes).toEqual({ value: 0, unavailable: false });
    expect(Object.is(vpdRes.value, 0)).toBe(true);

    // Present entity key with undefined state object or non-numeric state falls back cleanly.
    expect(resolveLiveMetricReading("temp", { "sensor.temp": undefined }, meta)).toEqual({
      value: null,
      unavailable: false,
    });
    expect(resolveLiveMetricReading("rh", { "sensor.rh": { state: "none" } }, meta)).toEqual({
      value: null,
      unavailable: false,
    });
    expect(
      resolveLiveMetricReading("vpd", { "sensor.vpd": { state: " UNAVAILABLE " } }, meta),
    ).toEqual({ value: null, unavailable: true });

    // Missing live fields return null without throwing.
    expect(
      resolveLiveMetricReading("vpd", undefined, { found: true, language: "en", live: {} }),
    ).toEqual({ value: null, unavailable: false });
    expect(
      resolveLiveMetricReading("temp", undefined, { found: true, language: "en", live: {} }),
    ).toEqual({ value: null, unavailable: false });
  });

  it("ignores non-finite values and normalizes negative zero in computeSeriesBounds", () => {
    expect(
      computeSeriesBounds([
        { t: 1, v: 24, min: Number.NEGATIVE_INFINITY, max: Number.POSITIVE_INFINITY },
        { t: 2, v: Number.POSITIVE_INFINITY },
        { t: 3, v: Number.NaN, min: 20, max: 28 },
      ]),
    ).toEqual({ min: 20, max: 28 });

    const zeroBounds = computeSeriesBounds([{ t: 1, v: -0 }]);
    expect(zeroBounds).toEqual({ min: 0, max: 0 });
    expect(Object.is(zeroBounds!.min, 0)).toBe(true);
    expect(Object.is(zeroBounds!.max, 0)).toBe(true);
  });

  it("guards hostile error getters and formats invalid or inverted bands/timestamps safely", () => {
    const hostile = {};
    Object.defineProperty(hostile, "code", {
      get() {
        throw new Error("boom");
      },
    });
    expect(isRecorderUnavailableError(hostile)).toBe(false);
    expect(isRecorderUnavailableError({ code: " UNKNOWN_COMMAND " })).toBe(true);

    expect(formatBandShort([Number.NaN, 1.3], "vpd", "en")).toBe("—");
    expect(formatBandShort([0.9, Number.POSITIVE_INFINITY], "vpd", "de")).toBe("—");
    expect(formatBandShort([26, 23], "temp", "en")).toBe("23.0–26.0 °C");
    expect(formatMetricValue(-0, "vpd", "en")).toBe("0.00 kPa");
    expect(formatAxisTime(Number.NaN, "24h", "en")).toBe("—");
    expect(formatTooltipTime(Number.POSITIVE_INFINITY, "7d", "de")).toBe("—");
    expect(formatEventClock(Number.NaN, "en")).toBe("—");
    expect(formatEventClock(Date.parse("2026-06-15T14:30:00Z"), "en")).toMatch(/\d{2}:\d{2}/);
  });

  it("defensively parses activity chart markers and degrades silently on malformed or incompatible payloads", () => {
    expect(parseActivityChartMarkers(null)).toEqual([]);
    expect(parseActivityChartMarkers({ "sensor.x": [] })).toEqual([]);
    expect(parseActivityChartMarkers({ found: false, markers: [] })).toEqual([]);
    expect(parseActivityChartMarkers({ found: true, markers: "bad" })).toEqual([]);

    const inherited = Object.create({ found: true, markers: [] });
    expect(parseActivityChartMarkers(inherited)).toEqual([]);

    const parsed = parseActivityChartMarkers({
      found: true,
      markers: [
        null,
        "bad",
        { timestamp_utc: 123, tone: "warning", message: "Non-string ts" },
        { timestamp_utc: "not-a-date", tone: "warning", message: "Bad ts" },
        { timestamp_utc: "2026-06-15T10:00:00Z", tone: "unknown", message: "Bad tone" },
        { timestamp_utc: "2026-06-15T10:00:00Z", tone: "info", message: "   " },
        {
          id: "  m1  ",
          timestamp_utc: " 2026-06-15T10:00:00Z ",
          tone: "critical",
          kind: " safety ",
          reason_key: " emergency_thermal_cutoff ",
          icon: " mdi:alert ",
          message: " Emergency cutoff ",
          zone_name: " Tent A ",
          priority: " P0 ",
        },
        {
          id: "",
          timestamp_utc: "2026-06-15T11:00:00Z",
          tone: "neutral",
          kind: 42,
          reason_key: null,
          icon: undefined,
          message: "Maintenance pause",
          zone_name: "",
          priority: "   ",
        },
      ],
    });

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      id: "m1",
      timestamp_utc: "2026-06-15T10:00:00Z",
      tone: "critical",
      kind: "safety",
      reason_key: "emergency_thermal_cutoff",
      icon: "mdi:alert",
      message: "Emergency cutoff",
      zone_name: "Tent A",
      priority: "P0",
    });
    expect(parsed[1].id).toContain("neutral|Maintenance pause");
    expect(parsed[1].kind).toBe("");
    expect(parsed[1].priority).toBeNull();
  });
});
