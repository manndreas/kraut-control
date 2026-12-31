import { describe, expect, it } from "vitest";
import {
  type BuildClimatePlotModelArgs,
  buildClimatePlotModel,
  buildSegmentedAreaPath,
  buildSegmentedPolylinePath,
  clusterChartActivityMarkers,
  createPlotScales,
} from "../src/cards/climate_chart/plot_model.ts";
import { PLOT_H, PLOT_W, parseHistorySegments } from "../src/cards/climate_chart/series.ts";
import type { ActivityChartMarkerPayload, ActivityMarkerTone } from "../src/generated/ws_types.ts";
import type {
  ClimateChartPoint,
  ClimateProbeInfo,
  ClimateTargetsPayload,
  NumberBand,
  SensorPlacementKind,
} from "../src/types.ts";

const BASE_START_MS = Date.parse("2026-06-15T06:00:00.000Z");
const HOUR_MS = 3_600_000;
const BASE_END_MS = BASE_START_MS + 6 * HOUR_MS;

function makeMeta(overrides: Partial<ClimateTargetsPayload> = {}): ClimateTargetsPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry_1",
    growbox: "Kraut Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: {
      vpd: "sensor.tent_vpd",
      temp: "sensor.tent_temp",
      rh: "sensor.tent_rh",
    },
    live: { vpd_kpa: 1.15, temp_c: 24.5, rh_pct: 55.0 },
    targets: {
      vpd_kpa: [0.9, 1.3],
      day_temp_c: [23.0, 26.0],
      night_temp_c: [19.0, 21.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 65.0,
    },
    photoperiod: {
      mode: "normal",
      is_lights_on: true,
      lights_on_minutes: 360,
      hours_on: 12,
      tz_offset_minutes: 0,
    },
    dark_intervals: [
      [new Date(BASE_START_MS).toISOString(), new Date(BASE_START_MS + 2 * HOUR_MS).toISOString()],
    ],
    server_now_utc: new Date(BASE_END_MS).toISOString(),
    ...overrides,
  };
}

function makeProbe(overrides: Partial<ClimateProbeInfo> = {}): ClimateProbeInfo {
  return {
    entity_id: "sensor.probe_a",
    name: "Canopy Probe",
    metric: "temp",
    placement: "canopy",
    placement_label: "Canopy",
    is_control: true,
    value: 24.8,
    unavailable: false,
    ...overrides,
  };
}

function makeArgs(overrides: Partial<BuildClimatePlotModelArgs> = {}): BuildClimatePlotModelArgs {
  return {
    meta: makeMeta(),
    points: [
      { t: BASE_START_MS + HOUR_MS, v: 20.5 },
      { t: BASE_START_MS + 3 * HOUR_MS, v: 24.0 },
      { t: BASE_START_MS + 5 * HOUR_MS, v: 25.0 },
    ],
    plotMetric: "temp",
    plotRange: "24h",
    startMs: BASE_START_MS,
    endMs: BASE_END_MS,
    lang: "en",
    plotProbes: [],
    probeSeries: {},
    showSensors: false,
    isStale: false,
    hoverIdx: null,
    ...overrides,
  };
}

describe("climate_chart/plot_model createPlotScales numeric and domain safety", () => {
  it("projects valid ranges accurately, clamps bounds, and never emits NaN, Infinity, or -0", () => {
    const scales = createPlotScales(-0, 1000, -0, 100);
    expect(scales.hasValid).toBe(true);
    expect(scales.hasValidX).toBe(true);
    expect(scales.hasValidY).toBe(true);
    expect(Object.is(scales.startMs, 0)).toBe(true);
    expect(scales.endMs).toBe(1000);
    expect(scales.spanMs).toBe(1000);
    expect(scales.ySpan).toBe(100);

    expect(Object.is(scales.xOf(-0), 0)).toBe(true);
    expect(scales.xOf(500)).toBe(PLOT_W / 2);
    expect(scales.xOf(1000)).toBe(PLOT_W);
    expect(scales.xOf(-500)).toBe(0);
    expect(scales.xOf(5000)).toBe(PLOT_W);
    expect(scales.xOf(Number.POSITIVE_INFINITY)).toBe(PLOT_W);
    expect(scales.xOf(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(Object.is(scales.xOf(Number.NaN), 0)).toBe(true);

    expect(scales.yOf(-0)).toBe(PLOT_H);
    expect(scales.yOf(50)).toBe(PLOT_H / 2);
    expect(Object.is(scales.yOf(100), 0)).toBe(true);
    expect(scales.yOf(-50)).toBe(PLOT_H);
    expect(Object.is(scales.yOf(200), 0)).toBe(true);
    expect(Object.is(scales.yOf(Number.POSITIVE_INFINITY), 0)).toBe(true);
    expect(scales.yOf(Number.NEGATIVE_INFINITY)).toBe(PLOT_H);
    expect(Object.is(scales.yOf(Number.NaN), 0)).toBe(true);

    // Sub-epsilon positive Y span clamps to the minimum safe denominator.
    const tinyY = createPlotScales(0, 1000, 20, 20 + 1e-8);
    expect(tinyY.hasValid).toBe(true);
    expect(tinyY.ySpan).toBe(0.0001);
    expect(Number.isFinite(tinyY.yOf(20))).toBe(true);
  });

  it("rejects non-finite, inverted, zero-span, and overflowing X windows or Y domains", () => {
    const badWindows: Array<[number, number]> = [
      [Number.NaN, 1000],
      [0, Number.NaN],
      [Number.NEGATIVE_INFINITY, 1000],
      [0, Number.POSITIVE_INFINITY],
      [1000, 1000],
      [2000, 1000],
      [-1e308, 1e308],
    ];
    for (const [s, e] of badWindows) {
      const scales = createPlotScales(s, e, 10, 30);
      expect(scales.hasValidX).toBe(false);
      expect(scales.hasValidY).toBe(true);
      expect(scales.hasValid).toBe(false);
      expect(scales.spanMs).toBe(1);
      expect(Object.is(scales.xOf(500), 0)).toBe(true);
      expect(scales.yOf(20)).toBe(PLOT_H / 2);
    }

    const badDomains: Array<[number, number]> = [
      [Number.NaN, 30],
      [10, Number.NaN],
      [Number.NEGATIVE_INFINITY, 30],
      [10, Number.POSITIVE_INFINITY],
      [25, 25],
      [30, 10],
      [-1e308, 1e308],
    ];
    for (const [lo, hi] of badDomains) {
      const scales = createPlotScales(0, 1000, lo, hi);
      expect(scales.hasValidX).toBe(true);
      expect(scales.hasValidY).toBe(false);
      expect(scales.hasValid).toBe(false);
      expect(scales.ySpan).toBe(1);
      expect(scales.xOf(500)).toBe(PLOT_W / 2);
      expect(scales.yOf(20)).toBe(PLOT_H);
    }
  });
});

describe("climate_chart/plot_model segmented polyline and area path builders", () => {
  it("emits disjoint M subpaths across outages and paints isolated 1-point dots cleanly", () => {
    const scales = createPlotScales(0, 400, 0, 160);
    const segments: ClimateChartPoint[][] = [
      [],
      [{ t: 20, v: 80 }],
      [
        { t: 100, v: 40 },
        { t: 200, v: 120 },
      ],
      [
        { t: 300, v: 60 },
        { t: 400, v: 100 },
      ],
    ];

    const line = buildSegmentedPolylinePath(segments, scales.xOf, scales.yOf);
    expect(line).toBe("M20.0,80.0 L20.0,80.0 M100.0,120.0 L200.0,40.0 M300.0,100.0 L400.0,60.0");

    const area = buildSegmentedAreaPath(segments, scales.xOf, scales.yOf);
    expect(area).toBe(
      "M100.0,120.0 L200.0,40.0 L200.0,160.0 L100.0,160.0 Z " +
        "M300.0,100.0 L400.0,60.0 L400.0,160.0 L300.0,160.0 Z",
    );
  });

  it("splits around non-finite samples, hostile projectors, non-array segments, and -0.0 coords", () => {
    const hostileX = (t: number): number => {
      if (t === 50) return Number.NaN;
      if (t === 0) return -0.02; // rounds to -0.0 without normalization
      return t;
    };
    const hostileY = (v: number): number => {
      if (v === 999) return Number.POSITIVE_INFINITY;
      if (v === 0) return -0;
      return v;
    };

    const segments = [
      null as unknown as ClimateChartPoint[],
      [
        { t: 0, v: 0 },
        { t: 25, v: 20 },
        { t: 50, v: 30 }, // hostileX -> NaN breaks run
        { t: Number.NaN, v: 40 }, // non-finite t skipped
        { t: 60, v: 999 }, // hostileY -> Infinity breaks run
        { t: 100, v: 50 },
        { t: 150, v: 60 },
        { t: 200, v: Number.NaN }, // trailing non-finite sample emits no empty run
      ],
    ];

    const line = buildSegmentedPolylinePath(segments, hostileX, hostileY);
    expect(line).toBe("M0.0,0.0 L25.0,20.0 M100.0,50.0 L150.0,60.0");
    expect(line).not.toContain("NaN");
    expect(line).not.toContain("Infinity");
    expect(line).not.toContain("-0.0");

    const area = buildSegmentedAreaPath(segments, hostileX, hostileY, -0.01);
    expect(area).toBe(
      "M0.0,0.0 L25.0,20.0 L25.0,0.0 L0.0,0.0 Z M100.0,50.0 L150.0,60.0 L150.0,0.0 L100.0,0.0 Z",
    );
    expect(area).not.toContain("-0.0");

    expect(buildSegmentedAreaPath(segments, hostileX, hostileY, Number.NaN)).toBe("");
    expect(buildSegmentedAreaPath(segments, hostileX, hostileY, Number.POSITIVE_INFINITY)).toBe("");
  });
});

describe("climate_chart/plot_model buildClimatePlotModel gap-breaking & probe safety", () => {
  it("handles empty or all-non-finite points without throwing or emitting malformed SVG", () => {
    const emptyModel = buildClimatePlotModel(makeArgs({ points: [] }));
    expect(emptyModel.linePath).toBe("");
    expect(emptyModel.areaPath).toBe("");
    expect(emptyModel.minMaxPath).toBe("");
    expect(emptyModel.controlSpreadPath).toBe("");
    expect(emptyModel.lastXNum).toBe(0);
    expect(emptyModel.lastYNum).toBe(PLOT_H);
    expect(emptyModel.hover).toBeNull();
    expect(emptyModel.xTicks).toHaveLength(5);
    expect(emptyModel.domain.ticks.length).toBeGreaterThanOrEqual(2);

    const corruptModel = buildClimatePlotModel(
      makeArgs({
        points: [
          { t: Number.NaN, v: 24 },
          { t: BASE_START_MS + HOUR_MS, v: Number.POSITIVE_INFINITY },
          null as unknown as ClimateChartPoint,
        ],
        hoverIdx: 1,
      }),
    );
    expect(corruptModel.linePath).toBe("");
    expect(corruptModel.areaPath).toBe("");
    expect(corruptModel.lastXNum).toBe(0);
    expect(corruptModel.lastYNum).toBe(PLOT_H);
    expect(corruptModel.hover).toBeNull();

    // Interior non-finite points break flat `points` into disjoint subpaths and do not skew Y domain.
    const splitFlatModel = buildClimatePlotModel(
      makeArgs({
        points: [
          { t: BASE_START_MS + HOUR_MS, v: 21.0 },
          { t: BASE_START_MS + 2 * HOUR_MS, v: 22.0 },
          { t: Number.NaN, v: 999.0 },
          { t: BASE_START_MS + 4 * HOUR_MS, v: 24.0 },
          { t: BASE_START_MS + 5 * HOUR_MS, v: 25.0 },
        ],
      }),
    );
    expect(splitFlatModel.linePath.match(/M/g)).toHaveLength(2);
    expect(splitFlatModel.areaPath.match(/Z/g)).toHaveLength(2);
    expect(splitFlatModel.linePath).not.toContain("NaN");
    expect(splitFlatModel.domain.max).toBeLessThan(100);
  });

  it("breaks primary line, area, 7d min-max envelope, and control spread across history outages", () => {
    const rawHistory = {
      "sensor.tent_temp": [
        { s: "21.0", lu: (BASE_START_MS - 300_000) / 1000 },
        { s: "22.0", lu: (BASE_START_MS + HOUR_MS) / 1000 },
        { s: "unavailable", lu: (BASE_START_MS + 2 * HOUR_MS) / 1000 },
        { s: "unknown", lu: (BASE_START_MS + 3 * HOUR_MS) / 1000 },
        { s: "24.5", lu: (BASE_START_MS + 4 * HOUR_MS) / 1000 },
        { s: "25.5", lu: (BASE_START_MS + 5 * HOUR_MS) / 1000 },
      ],
    };
    const segments = parseHistorySegments(rawHistory, "sensor.tent_temp", BASE_START_MS);
    expect(segments).toHaveLength(2);

    const segsWithMinMax: ClimateChartPoint[][] = [
      [],
      [{ t: BASE_START_MS + 10_000, v: 21.5, min: 21.0, max: 22.0 }], // 1-point seg omitted from envelopes
      [
        { t: segments[0][0].t, v: segments[0][0].v, min: 22.0, max: 20.0 }, // inverted min/max normalized
        { t: segments[0][1].t, v: segments[0][1].v, min: Number.NaN, max: 23.0 }, // NaN min falls back to v
      ],
      [
        { t: segments[1][0].t, v: segments[1][0].v, min: 24.0, max: 25.0 },
        { t: segments[1][1].t, v: segments[1][1].v }, // missing min/max falls back to v
      ],
    ];
    const probeA = makeProbe({ entity_id: "sensor.p_a", placement: "canopy", value: 26.0 });
    const probeB = makeProbe({ entity_id: "sensor.p_b", placement: "lower", value: 21.0 });

    const model = buildClimatePlotModel(
      makeArgs({
        points: segsWithMinMax.flat(),
        segments: segsWithMinMax,
        plotRange: "7d",
        plotProbes: [probeA, probeB],
        probeSeries: {
          "sensor.p_a": [
            { t: BASE_START_MS, v: 26.0 },
            { t: BASE_END_MS, v: 26.5 },
          ],
          "sensor.p_b": [
            { t: BASE_START_MS, v: 21.0 },
            { t: BASE_END_MS, v: 21.5 },
          ],
        },
        showSensors: false,
      }),
    );

    // 3 non-empty segments in linePath (1-point dot + 2 multi-point runs).
    expect(model.linePath.match(/M/g)).toHaveLength(3);
    // 2 multi-point segments in areaPath, minMaxPath, and controlSpreadPath.
    expect(model.areaPath.match(/Z/g)).toHaveLength(2);
    expect(model.hasMinMax).toBe(true);
    expect(model.minMaxPath.match(/Z/g)).toHaveLength(2);
    expect(model.controlSpreadPath.match(/Z/g)).toHaveLength(2);
    expect(model.linePath).not.toContain("NaN");
    expect(model.minMaxPath).not.toContain("NaN");
    expect(model.lastXNum).toBeCloseTo(model.xOf(BASE_START_MS + 5 * HOUR_MS), 5);
    expect(model.lastYNum).toBeCloseTo(model.yOf(25.5), 5);

    // Segments with empty `points` still compute domain and last coordinates from segments.
    const segmentsOnly = buildClimatePlotModel(
      makeArgs({
        points: [],
        segments: [segments[0], segments[1]],
        plotRange: "7d",
      }),
    );
    expect(segmentsOnly.linePath.match(/M/g)).toHaveLength(2);
    expect(segmentsOnly.hasMinMax).toBe(false);
    expect(segmentsOnly.minMaxPath).toBe("");
    expect(segmentsOnly.lastXNum).toBeCloseTo(segmentsOnly.xOf(BASE_START_MS + 5 * HOUR_MS), 5);

    // Single-point 7d segment with finite min/max produces no envelope and sets hasMinMax=false.
    const singleStat = buildClimatePlotModel(
      makeArgs({
        points: [{ t: BASE_START_MS + HOUR_MS, v: 24, min: 22, max: 26 }],
        plotRange: "7d",
      }),
    );
    expect(singleStat.minMaxPath).toBe("");
    expect(singleStat.hasMinMax).toBe(false);
  });

  it("supports probeSegments gap-breaking, tail-extension fallbacks, and prototype-safe lookups", () => {
    const p1 = makeProbe({
      entity_id: "sensor.p1",
      placement: "canopy",
      value: null, // falls back to last.v on tail extension
      unavailable: false,
      is_control: true,
    });
    const p2 = makeProbe({
      entity_id: "sensor.p2",
      placement: "toString" as SensorPlacementKind, // prototype key must fall back cleanly
      value: -0,
      unavailable: false,
      is_control: false,
    });
    const p3 = makeProbe({
      entity_id: "sensor.p3",
      placement: "upper",
      value: 25.0,
      unavailable: false,
      is_control: false,
    });
    const pInherited = makeProbe({
      entity_id: "toString",
      placement: "lower",
      is_control: false,
    });
    const pProtoKey = makeProbe({
      entity_id: "sensor.inherited",
      placement: "monitor_only",
      is_control: false,
    });
    const pBadValue = makeProbe({
      entity_id: "sensor.non_array",
      placement: "controller_probe",
      is_control: false,
    });

    const probeSeries = Object.create({
      "sensor.inherited": [{ t: BASE_START_MS + HOUR_MS, v: 30 }],
    }) as Record<string, ClimateChartPoint[]>;
    probeSeries["sensor.p2"] = [
      { t: BASE_START_MS + HOUR_MS, v: 22.0 },
      { t: BASE_START_MS + 2 * HOUR_MS, v: 22.5 },
    ];
    probeSeries["sensor.p3"] = [{ t: BASE_START_MS + HOUR_MS, v: 24.0 }];
    probeSeries["sensor.non_array"] = "corrupt" as unknown as ClimateChartPoint[];

    const probeSegments = Object.create({
      "sensor.inherited": [[{ t: BASE_START_MS + HOUR_MS, v: 30 }]],
    }) as Record<string, ClimateChartPoint[][]>;
    const p1Seg1: ClimateChartPoint[] = [
      { t: BASE_START_MS + HOUR_MS, v: 23.0 },
      { t: BASE_START_MS + 2 * HOUR_MS, v: 23.5 },
    ];
    const p1Seg2: ClimateChartPoint[] = [
      { t: BASE_START_MS + 4 * HOUR_MS, v: 24.5 },
      { t: BASE_START_MS + 5 * HOUR_MS, v: 25.0 },
    ];
    probeSegments["sensor.p1"] = [p1Seg1, p1Seg2];
    // Explicit empty probeSegments entry suppresses fallback to probeSeries.
    probeSegments["sensor.p3"] = [];
    probeSegments["sensor.non_array"] = "bad" as unknown as ClimateChartPoint[][];

    const model = buildClimatePlotModel(
      makeArgs({
        plotProbes: [p1, p2, p3, pInherited, pProtoKey, pBadValue],
        probeSeries,
        probeSegments,
        showSensors: true,
      }),
    );

    // Only p1 (from probeSegments) and p2 (fallback from probeSeries) survive.
    expect(model.probeEntries.map((e) => e.probe.entity_id)).toEqual(["sensor.p1", "sensor.p2"]);
    expect(model.probeLinePaths).toHaveLength(2);

    // Caller's segment array was not mutated by tail extension.
    expect(p1Seg2).toHaveLength(2);

    // p1 has 2 disjoint segments and extended its tail to endMs using last.v (25.0).
    expect(model.probeLinePaths[0].d.match(/M/g)).toHaveLength(2);
    expect(model.probeLinePaths[0].d).toContain("L400.0,");
    expect(model.probeEntries[0].pts[model.probeEntries[0].pts.length - 1]).toEqual({
      t: BASE_END_MS,
      v: 25.0,
    });

    // p2's prototype placement key falls back to default color & solid dash; tail normalizes -0 -> 0.
    expect(model.probeLinePaths[1].color).toBe("#9ca3af");
    expect(model.probeLinePaths[1].dash).toBe("");
    const p2Last = model.probeEntries[1].pts[model.probeEntries[1].pts.length - 1];
    expect(p2Last.t).toBe(BASE_END_MS);
    expect(Object.is(p2Last.v, 0)).toBe(true);

    // Null/non-object probeSeries and probeSegments never throw.
    const nullMaps = buildClimatePlotModel(
      makeArgs({
        plotProbes: [p1, p2],
        probeSeries: null as unknown as Record<string, ClimateChartPoint[]>,
        probeSegments: null as unknown as Record<string, ClimateChartPoint[][]>,
        showSensors: true,
      }),
    );
    expect(nullMaps.probeEntries).toEqual([]);
    expect(nullMaps.probeLinePaths).toEqual([]);
  });

  it("skips probe tail extension within 15s of endMs and excludes non-control probes when showSensors is false", () => {
    const p1 = makeProbe({ entity_id: "sensor.p1", is_control: true, value: 25.0 });
    const p2 = makeProbe({ entity_id: "sensor.p2", is_control: false, value: 45.0 });

    const model = buildClimatePlotModel(
      makeArgs({
        plotProbes: [p1, p2],
        probeSeries: {
          "sensor.p1": [{ t: BASE_END_MS - 10_000, v: 25.0 }],
          "sensor.p2": [{ t: BASE_END_MS - 10_000, v: 45.0 }],
        },
        showSensors: false,
      }),
    );
    // Tail not extended because <= 15s before endMs.
    expect(model.probeEntries[0].pts).toHaveLength(1);
    // Only 1 control probe and showSensors=false -> extraDomainSeries stays undefined (45 C ignored).
    expect(model.domain.max).toBeLessThan(40);
    expect(model.controlSpreadPath).toBe("");
    expect(model.probeLinePaths).toEqual([]);
  });
});

describe("climate_chart/plot_model invalid windows, corrupt bands, RH ceiling & hover guards", () => {
  it("degrades safely on non-finite, inverted, or zero-span time windows without extending probe tails", () => {
    const p1 = makeProbe({ entity_id: "sensor.p1", is_control: true, value: 25.0 });
    const p2 = makeProbe({ entity_id: "sensor.p2", is_control: true, value: 22.0 });
    const probes = [p1, p2];
    const probeSeries = {
      "sensor.p1": [{ t: BASE_START_MS + HOUR_MS, v: 25.0 }],
      "sensor.p2": [{ t: BASE_START_MS + HOUR_MS, v: 22.0 }],
    };

    const badWindows: Array<[number, number]> = [
      [Number.NaN, BASE_END_MS],
      [BASE_START_MS, Number.POSITIVE_INFINITY],
      [BASE_END_MS, BASE_START_MS],
      [BASE_START_MS, BASE_START_MS],
    ];

    for (const [startMs, endMs] of badWindows) {
      const model = buildClimatePlotModel(
        makeArgs({
          startMs,
          endMs,
          plotMetric: "rh",
          plotRange: "7d",
          points: [
            { t: BASE_START_MS + HOUR_MS, v: 55, min: 50, max: 60 },
            { t: BASE_START_MS + 2 * HOUR_MS, v: 58, min: 52, max: 62 },
          ],
          plotProbes: probes,
          probeSeries,
          showSensors: true,
          hoverIdx: 0,
        }),
      );
      expect(model.linePath).toBe("");
      expect(model.areaPath).toBe("");
      expect(model.minMaxPath).toBe("");
      expect(model.hasMinMax).toBe(false);
      expect(model.controlSpreadPath).toBe("");
      expect(model.targetRects).toEqual([]);
      expect(model.darkIntervals).toEqual([]);
      expect(model.probeLinePaths).toEqual([]);
      expect(model.xTicks).toEqual([]);
      expect(model.hover).toBeNull();
      expect(model.hardMaxY).toBeNull();
      expect(model.lastXNum).toBe(0);
      expect(model.lastYNum).toBe(PLOT_H);
      expect(Object.is(model.xOf(BASE_START_MS), 0)).toBe(true);
      // Probe tails must not be extended toward invalid/infinite endMs.
      expect(model.probeEntries[0].pts).toHaveLength(1);
    }
  });

  it("rejects corrupt, non-finite, inverted, and zero-height target bands across all metrics", () => {
    const corruptTargets = {
      vpd_kpa: [Number.NaN, 1.3] as NumberBand,
      day_temp_c: [26, 22] as NumberBand, // inverted
      night_temp_c: [18, Number.POSITIVE_INFINITY] as NumberBand, // non-finite
      rh_pct: [105, 110] as NumberBand, // clamped above 100 -> zero height
      hard_max_rh_pct: Number.NaN,
    };

    const tempModel = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({ targets: corruptTargets }),
        plotMetric: "temp",
        hoverIdx: 0,
      }),
    );
    expect(tempModel.targetRects).toEqual([]);
    expect(tempModel.showDayNightLegend).toBe(false);
    expect(tempModel.hover?.targetBand).toBeNull();

    const vpdModel = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({ targets: corruptTargets }),
        plotMetric: "vpd",
        hoverIdx: 1,
      }),
    );
    expect(vpdModel.targetRects).toEqual([]);
    expect(vpdModel.hover?.targetBand).toBeNull();

    const rhModel = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({ targets: corruptTargets }),
        plotMetric: "rh",
        hoverIdx: 1,
      }),
    );
    expect(rhModel.targetRects).toEqual([]);
    expect(rhModel.hardMaxRh).toBeNull();
    expect(rhModel.hardMaxY).toBeNull();

    // Point target [24, 24] is a valid hover band yet emits no zero-height target rect.
    const flatTemp = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({
          targets: {
            vpd_kpa: [1.1, 1.1],
            day_temp_c: [24, 24],
            night_temp_c: [24, 24],
            rh_pct: [55, 55],
            hard_max_rh_pct: -0,
          },
        }),
        plotMetric: "temp",
        hoverIdx: 1,
      }),
    );
    expect(flatTemp.targetRects).toEqual([]);
    expect(flatTemp.showDayNightLegend).toBe(false);
    expect(flatTemp.hover?.targetBand).toEqual([24, 24]);

    // Missing targets yields empty targetRects, null hardMaxRh, and null hover.targetBand.
    const noTargets = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({ targets: undefined }),
        plotMetric: "rh",
        hoverIdx: 1,
      }),
    );
    expect(noTargets.targetRects).toEqual([]);
    expect(noTargets.hardMaxRh).toBeNull();
    expect(noTargets.hover?.targetBand).toBeNull();

    // Valid VPD band, RH band + in-range/out-of-range hardMaxRh, and -0 normalization.
    const rhZeroCeil = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({
          targets: {
            vpd_kpa: [0.9, 1.3],
            day_temp_c: [23, 26],
            night_temp_c: [23, 25], // differs only on upper bound -> showDayNightLegend true
            rh_pct: [45, 55],
            hard_max_rh_pct: -0,
          },
        }),
        plotMetric: "rh",
        points: [
          { t: BASE_START_MS + HOUR_MS, v: 5 },
          { t: BASE_START_MS + 3 * HOUR_MS, v: 50 },
        ],
        hoverIdx: 0,
      }),
    );
    expect(rhZeroCeil.targetRects).toHaveLength(1);
    expect(Object.is(rhZeroCeil.hardMaxRh, 0)).toBe(true);
    expect(rhZeroCeil.hardMaxY).toBe(PLOT_H);
    expect(rhZeroCeil.hover?.targetBand).toEqual([45, 55]);

    const rhOutOfDomainCeil = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({
          targets: {
            vpd_kpa: [0.9, 1.3],
            day_temp_c: [23, 26],
            night_temp_c: [23, 25],
            rh_pct: [45, 55],
            hard_max_rh_pct: 120,
          },
        }),
        plotMetric: "rh",
      }),
    );
    expect(rhOutOfDomainCeil.hardMaxRh).toBe(120);
    expect(rhOutOfDomainCeil.hardMaxY).toBeNull();

    const tempDiffHigh = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({
          targets: {
            vpd_kpa: [0.9, 1.3],
            day_temp_c: [23, 26],
            night_temp_c: [23, 25],
            rh_pct: [45, 55],
            hard_max_rh_pct: 65,
          },
        }),
        plotMetric: "temp",
      }),
    );
    expect(tempDiffHigh.showDayNightLegend).toBe(true);

    // Sub-ULP dark segment at full Date span collapses x1 === x2 and is skipped cleanly.
    const subUlpModel = buildClimatePlotModel(
      makeArgs({
        meta: makeMeta({
          dark_intervals: [["2026-06-15T00:00:00.000Z", "2026-06-15T00:00:00.001Z"]],
        }),
        startMs: -8_640_000_000_000_000,
        endMs: 8_640_000_000_000_000,
        plotMetric: "temp",
      }),
    );
    expect(subUlpModel.targetRects.every((r) => r.w > 0 && r.h > 0)).toBe(true);
  });

  it("guards hover against stale state, non-integer/out-of-bounds indices, and resolves tooltip placement", () => {
    expect(buildClimatePlotModel(makeArgs({ isStale: true, hoverIdx: 0 })).hover).toBeNull();
    expect(buildClimatePlotModel(makeArgs({ hoverIdx: -1 })).hover).toBeNull();
    expect(buildClimatePlotModel(makeArgs({ hoverIdx: 99 })).hover).toBeNull();
    expect(buildClimatePlotModel(makeArgs({ hoverIdx: 1.5 })).hover).toBeNull();
    expect(buildClimatePlotModel(makeArgs({ hoverIdx: Number.NaN })).hover).toBeNull();

    // Left-half daytime hover (tooltipOnLeft = false) vs right-half hover (tooltipOnLeft = true).
    const leftDay = buildClimatePlotModel(makeArgs({ hoverIdx: 1, plotMetric: "vpd" }));
    expect(leftDay.hover).not.toBeNull();
    expect(leftDay.hover!.tooltipOnLeft).toBe(false);
    expect(leftDay.hover!.targetBand).toEqual([0.9, 1.3]);

    const rightDay = buildClimatePlotModel(makeArgs({ hoverIdx: 2, plotMetric: "temp" }));
    expect(rightDay.hover).not.toBeNull();
    expect(rightDay.hover!.isDark).toBe(false);
    expect(rightDay.hover!.tooltipOnLeft).toBe(true);
    expect(rightDay.hover!.targetBand).toEqual([23.0, 26.0]);
  });
});

function makeMarker(
  offsetMin: number,
  overrides: Partial<ActivityChartMarkerPayload> = {},
): ActivityChartMarkerPayload {
  return {
    id: `m-${offsetMin}`,
    timestamp_utc: new Date(BASE_START_MS + offsetMin * 60_000).toISOString(),
    tone: "info",
    kind: "manual_hold",
    reason_key: "paused_tending",
    icon: "mdi:pause-circle-outline",
    message: `Event at +${offsetMin}m`,
    zone_name: "Kraut Tent",
    priority: null,
    ...overrides,
  };
}

describe("climate_chart/plot_model activity marker clustering and pointer/Voronoi hover matching", () => {
  it("filters out-of-window markers, clusters at 5%/6% thresholds, clamps edges to [2, 98], and ranks tones", () => {
    const scales = createPlotScales(BASE_START_MS, BASE_END_MS, 0, 100);
    expect(
      clusterChartActivityMarkers([], {
        startMs: BASE_START_MS,
        endMs: BASE_END_MS,
        xOf: scales.xOf,
      }),
    ).toEqual([]);
    expect(
      clusterChartActivityMarkers([makeMarker(60)], {
        startMs: BASE_END_MS,
        endMs: BASE_START_MS,
        xOf: scales.xOf,
      }),
    ).toEqual([]);

    // 6h window = 360 min -> 5% of PLOT_W = 18 min (20 SVG units), 6% = 21.6 min (24 SVG units).
    const markers: ActivityChartMarkerPayload[] = [
      makeMarker(-10, { id: "before" }),
      makeMarker(370, { id: "after" }),
      makeMarker(0, { id: "edge-start", tone: "neutral" }),
      // Cluster around ~120 min: +120m (info) and +135m (critical, dx = 16.7 <= 20) merge,
      // then +148m (warning, dx from center 127.5m = 20.5m = 22.8 SVG units <= 24) also merges!
      makeMarker(120, { id: "c1", tone: "info", message: "Info event" }),
      makeMarker(135, { id: "c2", tone: "critical", priority: "P0", message: "Critical event" }),
      makeMarker(148, { id: "c3", tone: "warning", priority: "P1", message: "Warning event" }),
      // Separate marker far enough beyond 6% threshold (> 24 units from cluster center ~134.3m)
      makeMarker(210, { id: "mid-solo", tone: "warning" }),
      makeMarker(360, { id: "edge-end", tone: "toString" as ActivityMarkerTone }),
    ];

    const clusters = clusterChartActivityMarkers(markers, {
      startMs: BASE_START_MS,
      endMs: BASE_END_MS,
      xOf: scales.xOf,
    });

    expect(clusters).toHaveLength(4);
    expect(clusters[0].x).toBe(0);
    expect(clusters[0].xPct).toBe(2);
    expect(clusters[0].count).toBe(1);

    expect(clusters[1].count).toBe(3);
    expect(clusters[1].tone).toBe("critical");
    expect(clusters[1].items.map((m) => m.id)).toEqual(["c2", "c3", "c1"]);

    expect(clusters[2].count).toBe(1);
    expect(clusters[2].tone).toBe("warning");

    expect(clusters[3].x).toBe(PLOT_W);
    expect(clusters[3].xPct).toBe(98);

    // Non-finite xOf or malformed marker entries are dropped cleanly.
    const hostileClusters = clusterChartActivityMarkers(
      [
        null as unknown as ActivityChartMarkerPayload,
        { ...makeMarker(30), timestamp_utc: "not-a-date" },
        makeMarker(60),
      ],
      {
        startMs: BASE_START_MS,
        endMs: BASE_END_MS,
        xOf: () => Number.NaN,
      },
    );
    expect(hostileClusters).toEqual([]);
  });

  it("matches markers by pointer timestamp across a 90-minute flat sensor gap and by Voronoi interval on keyboard scrub", () => {
    // Only two sensor samples 5 hours apart (simulating a long flat sensor gap in the middle).
    const sparsePoints: ClimateChartPoint[] = [
      { t: BASE_START_MS + 30 * 60_000, v: 24.0 },
      { t: BASE_START_MS + 330 * 60_000, v: 24.0 },
    ];
    const markers = [
      makeMarker(5, { id: "m-early", tone: "info", message: "Early event" }),
      makeMarker(180, {
        id: "m-midgap",
        tone: "critical",
        priority: "P0",
        message: "Mid-gap event",
      }),
      makeMarker(355, { id: "m-late", tone: "warning", priority: "P1", message: "Late event" }),
    ];

    // Pointer directly on the mid-gap marker (150 min away from the nearest sensor sample!)
    // MUST still match via hoverPointerMs (<= 3% of spanMs = 10.8 min).
    const midGapMs = BASE_START_MS + 180 * 60_000;
    const pointerHit = buildClimatePlotModel(
      makeArgs({
        points: sparsePoints,
        markers,
        showEvents: true,
        hoverIdx: 0,
        hoverViaKeyboard: false,
        hoverPointerMs: midGapMs + 5 * 60_000,
      }),
    );
    expect(pointerHit.hover?.matchedMarkers.map((m) => m.id)).toEqual(["m-midgap"]);
    expect(pointerHit.hover?.activeClusterIdx).toBe(1);

    // Pointer far from any marker (> 3% of spanMs) matches nothing.
    const pointerMiss = buildClimatePlotModel(
      makeArgs({
        points: sparsePoints,
        markers,
        showEvents: true,
        hoverIdx: 0,
        hoverViaKeyboard: false,
        hoverPointerMs: BASE_START_MS + 100 * 60_000,
      }),
    );
    expect(pointerMiss.hover?.matchedMarkers).toEqual([]);
    expect(pointerMiss.hover?.activeClusterIdx).toBeNull();

    // Pointer fallback when hoverPointerMs is null uses hoverPt.t.
    const pointerFallback = buildClimatePlotModel(
      makeArgs({
        points: sparsePoints,
        markers: [makeMarker(32, { id: "m-near-pt", tone: "warning" })],
        showEvents: true,
        hoverIdx: 0,
        hoverViaKeyboard: false,
        hoverPointerMs: null,
      }),
    );
    expect(pointerFallback.hover?.matchedMarkers.map((m) => m.id)).toEqual(["m-near-pt"]);

    // Keyboard scrubbing reaches 100% of markers via Voronoi half-intervals across [startMs, endMs].
    const reachableIds = new Set<string>();
    for (let idx = 0; idx < sparsePoints.length; idx += 1) {
      const kbModel = buildClimatePlotModel(
        makeArgs({
          points: sparsePoints,
          markers,
          showEvents: true,
          hoverIdx: idx,
          hoverViaKeyboard: true,
        }),
      );
      for (const m of kbModel.hover?.matchedMarkers ?? []) {
        reachableIds.add(m.id);
      }
    }
    expect(reachableIds).toEqual(new Set(["m-early", "m-midgap", "m-late"]));

    // Multiple clusters in the same Voronoi interval merge and sort by severity then newest timestamp.
    const multiVoronoi = buildClimatePlotModel(
      makeArgs({
        points: [
          { t: BASE_START_MS + 30 * 60_000, v: 24.0 },
          { t: Number.NaN, v: 24.0 },
          { t: BASE_START_MS + 330 * 60_000, v: 24.0 },
        ],
        markers: [
          makeMarker(10, { id: "v-info-old", tone: "info" }),
          makeMarker(60, { id: "v-info-new", tone: "info" }),
          makeMarker(120, { id: "v-crit", tone: "critical", priority: "P0" }),
        ],
        showEvents: true,
        hoverIdx: 0,
        hoverViaKeyboard: true,
      }),
    );
    expect(multiVoronoi.hover?.matchedMarkers.map((m) => m.id)).toEqual([
      "v-crit",
      "v-info-new",
      "v-info-old",
    ]);
    expect(multiVoronoi.hover?.activeClusterIdx).toBe(0);

    // Pointer hovering right half across a sparse gap flips tooltipOnLeft from hoverPointerMs
    const rightPointerHit = buildClimatePlotModel(
      makeArgs({
        points: sparsePoints,
        markers,
        showEvents: true,
        hoverIdx: 0,
        hoverViaKeyboard: false,
        hoverPointerMs: BASE_START_MS + 350 * 60_000,
      }),
    );
    expect(rightPointerHit.hover?.tooltipOnLeft).toBe(true);

    // showEvents: false suppresses clusters and hover matchedMarkers completely.
    const hiddenEvents = buildClimatePlotModel(
      makeArgs({
        points: sparsePoints,
        markers,
        showEvents: false,
        hoverIdx: 0,
        hoverViaKeyboard: true,
      }),
    );
    expect(hiddenEvents.activityClusters).toEqual([]);
    expect(hiddenEvents.hover?.matchedMarkers).toEqual([]);
    expect(hiddenEvents.hover?.activeClusterIdx).toBeNull();
  });
});
