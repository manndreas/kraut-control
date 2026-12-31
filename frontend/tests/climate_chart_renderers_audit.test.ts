import { render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  type BulletGaugeRenderArgs,
  type ClimateChartLabelFn,
  type ClimatePlotStageRenderArgs,
  clampPlotPercent,
  formatSvgCoord,
  renderBulletGauge,
  renderClimatePlotStage,
} from "../src/cards/climate_chart/renderers.ts";
import { parseHistorySegments } from "../src/cards/climate_chart/series.ts";
import { tCard } from "../src/cards/shared.ts";
import {
  CLIMATE_CHART_I18N,
  type ClimateChartI18nKey,
} from "../src/generated/i18n/climate_chart.ts";
import type { ActivityChartMarkerPayload, ActivityMarkerTone } from "../src/generated/ws_types.ts";
import type {
  ClimateChartMetric,
  ClimateChartPoint,
  ClimateProbeInfo,
  ClimateTargetsPayload,
  SensorPlacementKind,
} from "../src/types.ts";

const START_MS = Date.parse("2026-06-15T06:00:00.000Z");
const HOUR_MS = 3_600_000;
const END_MS = START_MS + 6 * HOUR_MS;

function makeLbl(
  lang = "en",
  overrides: Partial<Record<ClimateChartI18nKey, string>> = {},
): ClimateChartLabelFn {
  return (key, params) => {
    if (Object.hasOwn(overrides, key)) {
      return overrides[key] ?? "";
    }
    return tCard(CLIMATE_CHART_I18N, lang, key, params);
  };
}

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
      akf_cap_active: false,
    },
    photoperiod: {
      mode: "normal",
      is_lights_on: true,
      lights_on_minutes: 360,
      hours_on: 12,
      tz_offset_minutes: 0,
    },
    dark_intervals: [
      [new Date(START_MS).toISOString(), new Date(START_MS + 2 * HOUR_MS).toISOString()],
    ],
    server_now_utc: new Date(END_MS).toISOString(),
    ...overrides,
  };
}

function makeProbe(overrides: Partial<ClimateProbeInfo> = {}): ClimateProbeInfo {
  return {
    entity_id: "sensor.probe_canopy",
    name: "Canopy Probe",
    metric: "temp",
    placement: "canopy",
    placement_label: "Canopy",
    is_control: true,
    value: 25.2,
    unavailable: false,
    ...overrides,
  };
}

function makeBulletArgs(overrides: Partial<BulletGaugeRenderArgs> = {}): BulletGaugeRenderArgs {
  const lang = overrides.lang ?? "en";
  return {
    metric: "vpd",
    lang,
    isLightsOn: true,
    reading: { value: 1.12, unavailable: false },
    targets: makeMeta().targets,
    lbl: makeLbl(lang),
    statusLabelFor: (status) => (status === "neutral" ? "" : `status:${status}`),
    ...overrides,
  };
}

function makeStageArgs(
  overrides: Partial<ClimatePlotStageRenderArgs> = {},
): ClimatePlotStageRenderArgs {
  const lang = overrides.lang ?? "en";
  return {
    meta: makeMeta({ language: lang }),
    lang,
    activeMetric: "temp",
    plotMetric: "temp",
    plotRange: "24h",
    points: [
      { t: START_MS + HOUR_MS, v: 20.4 },
      { t: START_MS + 3 * HOUR_MS, v: 24.1 },
      { t: START_MS + 5 * HOUR_MS, v: 25.2 },
    ],
    startMs: START_MS,
    endMs: END_MS,
    plotProbes: [],
    probeSeries: {},
    showSensors: false,
    loadingSeries: false,
    recorderUnavailable: false,
    seriesError: null,
    hoverIdx: null,
    hoverViaKeyboard: false,
    chartAriaLabel: "Temp (24h): current 25.2 °C",
    lbl: makeLbl(lang),
    onRetry: vi.fn(),
    onPointer: vi.fn(),
    onKeydown: vi.fn(),
    onClearHover: vi.fn(),
    onToggleSensors: vi.fn(),
    ...overrides,
  };
}

function renderTpl(tpl: TemplateResult): HTMLDivElement {
  const host = document.createElement("div");
  render(tpl, host);
  return host;
}

describe("climate_chart/renderers numeric percentage and SVG coordinate helpers", () => {
  it("clampPlotPercent clamps out-of-range values and guards NaN, Infinity, and -0", () => {
    expect(clampPlotPercent(42.5)).toBe(42.5);
    expect(Object.is(clampPlotPercent(0), 0)).toBe(true);
    expect(Object.is(clampPlotPercent(-0), 0)).toBe(true);
    expect(Object.is(clampPlotPercent(-12.3), 0)).toBe(true);
    expect(clampPlotPercent(100)).toBe(100);
    expect(clampPlotPercent(150.8)).toBe(100);
    expect(Object.is(clampPlotPercent(Number.NaN), 0)).toBe(true);
    expect(Object.is(clampPlotPercent(Number.NEGATIVE_INFINITY), 0)).toBe(true);
    expect(clampPlotPercent(Number.POSITIVE_INFINITY)).toBe(100);
  });

  it("formatSvgCoord formats 1-decimal SVG coordinates and guards NaN, Infinity, and -0", () => {
    expect(formatSvgCoord(0)).toBe("0.0");
    expect(formatSvgCoord(-0)).toBe("0.0");
    expect(formatSvgCoord(-0.04)).toBe("0.0");
    expect(formatSvgCoord(-0.06)).toBe("-0.1");
    expect(formatSvgCoord(123.456)).toBe("123.5");
    expect(formatSvgCoord(Number.NaN)).toBe("0.0");
    expect(formatSvgCoord(Number.POSITIVE_INFINITY)).toBe("0.0");
    expect(formatSvgCoord(Number.NEGATIVE_INFINITY)).toBe("0.0");
  });
});

describe("climate_chart/renderers renderBulletGauge", () => {
  it("renders a hidden placeholder slot when targets or metric band are absent or invalid", () => {
    const noTargets = renderTpl(renderBulletGauge(makeBulletArgs({ targets: undefined })));
    const ph1 = noTargets.querySelector(".cc-bullet.is-placeholder");
    expect(ph1?.getAttribute("aria-hidden")).toBe("true");

    const invalidBand = renderTpl(
      renderBulletGauge(
        makeBulletArgs({
          metric: "vpd",
          targets: {
            vpd_kpa: [Number.NaN, 1.3],
            day_temp_c: null,
            night_temp_c: null,
            rh_pct: null,
            hard_max_rh_pct: 65,
          },
        }),
      ),
    );
    expect(invalidBand.querySelector(".cc-bullet.is-placeholder")).not.toBeNull();
  });

  it("renders zones, ceiling tick, needle, and aria-label cleanly across metrics, statuses, and blank overrides", () => {
    const rhHost = renderTpl(
      renderBulletGauge(
        makeBulletArgs({
          metric: "rh",
          metricLabel: "   ",
          reading: { value: 68.5, unavailable: false },
        }),
      ),
    );
    const gauge = rhHost.querySelector<HTMLElement>(".cc-bullet");
    expect(gauge?.getAttribute("role")).toBe("img");
    expect(gauge?.getAttribute("aria-label")).toContain("RH scale: 68.5% (status:above_ceiling)");
    expect(gauge?.getAttribute("style")).toContain("--cc-accent:#3b82f6");
    expect(rhHost.querySelector(".cc-bullet-zone.is-low")).not.toBeNull();
    expect(rhHost.querySelector(".cc-bullet-zone.is-high")).not.toBeNull();
    expect(rhHost.querySelector(".cc-bullet-zone.is-danger")).not.toBeNull();
    expect(rhHost.querySelector(".cc-bullet-ceil-tick")).not.toBeNull();
    expect(rhHost.querySelector(".cc-bullet-needle.is-above_ceiling")).not.toBeNull();

    // Unavailable reading with custom metricLabel and empty status text omits empty parens and needle
    const unavailHost = renderTpl(
      renderBulletGauge(
        makeBulletArgs({
          metric: "vpd",
          metricLabel: "  Air VPD  ",
          reading: { value: null, unavailable: true },
          statusLabelFor: () => "   ",
        }),
      ),
    );
    const unavailLabel = unavailHost.querySelector(".cc-bullet")?.getAttribute("aria-label") ?? "";
    expect(unavailLabel).toContain("Air VPD scale: Unavailable, target");
    expect(unavailLabel).not.toContain("()");
    expect(unavailHost.querySelector(".cc-bullet-needle")).toBeNull();
    expect(unavailHost.querySelector(".cc-bullet-ceil-tick")).toBeNull();

    // Night temp uses night band and normalizes -0 / NaN readings cleanly
    const tempNightHost = renderTpl(
      renderBulletGauge(
        makeBulletArgs({
          metric: "temp",
          isLightsOn: false,
          reading: { value: Number.NaN, unavailable: false },
          statusLabelFor: () => "",
        }),
      ),
    );
    const tempLabel = tempNightHost.querySelector(".cc-bullet")?.getAttribute("aria-label") ?? "";
    expect(tempLabel).toContain("Temp scale: —, target 19.0–21.0 °C");
    expect(tempNightHost.querySelector(".cc-bullet-needle")).toBeNull();

    // RH with non-finite hard_max_rh_pct omits danger zone and ceiling tick
    const noCeilHost = renderTpl(
      renderBulletGauge(
        makeBulletArgs({
          metric: "rh",
          reading: { value: -0, unavailable: false },
          targets: {
            vpd_kpa: null,
            day_temp_c: null,
            night_temp_c: null,
            rh_pct: [45, 55],
            hard_max_rh_pct: Number.NaN,
          },
        }),
      ),
    );
    expect(noCeilHost.querySelector(".cc-bullet-zone.is-danger")).toBeNull();
    expect(noCeilHost.querySelector(".cc-bullet-ceil-tick")).toBeNull();
    expect(noCeilHost.querySelector(".cc-bullet")?.getAttribute("aria-label")).toContain("0.0%");
    expect(noCeilHost.querySelector(".cc-bullet")?.getAttribute("aria-label")).not.toContain("-0");
  });

  it("guards metric accent and tab label lookups against prototype keys", () => {
    for (const badMetric of [
      "toString",
      "constructor",
      "__proto__",
    ] as unknown as ClimateChartMetric[]) {
      const host = renderTpl(
        renderBulletGauge(
          makeBulletArgs({
            metric: badMetric,
            reading: { value: 50, unavailable: false },
          }),
        ),
      );
      const gauge = host.querySelector<HTMLElement>(".cc-bullet");
      expect(gauge?.getAttribute("style")).toBe("--cc-accent:#0ea5e9");
      expect(gauge?.getAttribute("style")).not.toContain("native code");
      expect(gauge?.getAttribute("aria-label")).toContain("Leaf VPD");
    }
  });
});

describe("climate_chart/renderers segmented series forwarding and empty linePath handling", () => {
  it("forwards primary segments and probeSegments into buildClimatePlotModel for disjoint outage paths", () => {
    const rawHistory = {
      "sensor.tent_temp": [
        { s: "21.0", lu: (START_MS + HOUR_MS) / 1000 },
        { s: "22.0", lu: (START_MS + 2 * HOUR_MS) / 1000 },
        { s: "unavailable", lu: (START_MS + 3 * HOUR_MS) / 1000 },
        { s: "24.5", lu: (START_MS + 4 * HOUR_MS) / 1000 },
        { s: "25.0", lu: (START_MS + 5 * HOUR_MS) / 1000 },
      ],
      "sensor.probe_a": [
        { s: "21.5", lu: (START_MS + HOUR_MS) / 1000 },
        { s: "unknown", lu: (START_MS + 2.5 * HOUR_MS) / 1000 },
        { s: "25.5", lu: (START_MS + 4.5 * HOUR_MS) / 1000 },
      ],
      "sensor.probe_b": [
        { s: "20.0", lu: (START_MS + HOUR_MS) / 1000 },
        { s: "23.5", lu: (START_MS + 5 * HOUR_MS) / 1000 },
      ],
    };

    const primarySegments = parseHistorySegments(rawHistory, "sensor.tent_temp", START_MS);
    const probeASegments = parseHistorySegments(rawHistory, "sensor.probe_a", START_MS);
    const probeBSegments = parseHistorySegments(rawHistory, "sensor.probe_b", START_MS);

    const probes: ClimateProbeInfo[] = [
      makeProbe({
        entity_id: "sensor.probe_a",
        name: "Upper Probe",
        placement: "upper",
        placement_label: "Upper",
        is_control: true,
        unavailable: true,
      }),
      makeProbe({
        entity_id: "sensor.probe_b",
        name: "Lower Probe",
        placement: "lower",
        placement_label: "Lower",
        is_control: true,
        value: 23.8,
      }),
    ];

    const host = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          points: primarySegments.flat(),
          segments: primarySegments,
          plotProbes: probes,
          probeSeries: {
            "sensor.probe_a": probeASegments.flat(),
            "sensor.probe_b": probeBSegments.flat(),
          },
          probeSegments: {
            "sensor.probe_a": probeASegments,
            "sensor.probe_b": probeBSegments,
          },
          showSensors: true,
        }),
      ),
    );

    const lineD = host.querySelector("path.cc-line")?.getAttribute("d") ?? "";
    expect(lineD.match(/M/g)?.length).toBe(2);

    const areaPath = host.querySelector('path[fill^="url(#cc-area-"]');
    expect(areaPath?.getAttribute("d")?.match(/Z/g)?.length).toBe(2);

    const probeAPath = host.querySelector('path.cc-probe-line[data-probe-id="sensor.probe_a"]');
    expect(probeAPath?.getAttribute("d")?.match(/M/g)?.length).toBe(2);
    expect(probeAPath?.getAttribute("stroke-dasharray")).toBe("4 2");
    expect(host.querySelector(".cc-dot-marker.is-live")).not.toBeNull();
  });

  it("flattens segments when points is empty, tolerates malformed segment entries, and wires callbacks to flattened points", () => {
    const onPointer = vi.fn();
    const onKeydown = vi.fn();
    const seg1: ClimateChartPoint[] = [
      { t: START_MS + HOUR_MS, v: 21.0 },
      { t: START_MS + 2 * HOUR_MS, v: 22.0 },
    ];
    const seg2: ClimateChartPoint[] = [{ t: START_MS + 4 * HOUR_MS, v: 25.0 }];
    const malformedSegments = [
      null as unknown as ClimateChartPoint[],
      seg1,
      seg2,
    ] as readonly (readonly ClimateChartPoint[])[];

    const host = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          points: [],
          segments: malformedSegments,
          onPointer,
          onKeydown,
        }),
      ),
    );

    expect(host.querySelector('[data-state="empty"]')).toBeNull();
    expect(host.querySelector("path.cc-line")?.getAttribute("d")?.match(/M/g)?.length).toBe(2);

    const wrap = host.querySelector<HTMLElement>(".cc-plot-wrap");
    expect(wrap).not.toBeNull();
    wrap?.dispatchEvent(new PointerEvent("pointermove", { clientX: 50 }));
    wrap?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(onPointer).toHaveBeenCalledTimes(1);
    expect(onPointer.mock.calls[0]?.[1]).toHaveLength(3);
    expect(onKeydown).toHaveBeenCalledTimes(1);
    expect(onKeydown.mock.calls[0]?.[1]).toHaveLength(3);

    // Empty segments with empty points falls back to calm empty state
    const emptySegHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          points: [],
          segments: [[], []],
        }),
      ),
    );
    expect(emptySegHost.querySelector('[data-state="empty"]')).not.toBeNull();
  });

  it("omits .cc-dot-marker.is-live, primary line, and area fill when linePath is empty", () => {
    const invalidWindowCases: Array<Partial<ClimatePlotStageRenderArgs>> = [
      { startMs: END_MS, endMs: START_MS },
      { startMs: Number.NaN, endMs: END_MS },
      { startMs: START_MS, endMs: Number.POSITIVE_INFINITY },
      { points: [{ t: Number.NaN, v: 24.0 }] },
      { segments: [] },
    ];

    for (const overrides of invalidWindowCases) {
      const host = renderTpl(renderClimatePlotStage(makeStageArgs(overrides)));
      expect(host.querySelector(".cc-dot-marker.is-live")).toBeNull();
      expect(host.querySelector("path.cc-line")).toBeNull();
      expect(host.querySelector("linearGradient")).toBeNull();
      expect(host.querySelector('path[fill^="url(#"]')).toBeNull();
    }

    // Single finite point renders round-cap line and live dot while omitting area fill and gradient defs
    const singlePtHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          points: [{ t: START_MS + 3 * HOUR_MS, v: 24.0 }],
        }),
      ),
    );
    expect(singlePtHost.querySelector("path.cc-line")).not.toBeNull();
    expect(singlePtHost.querySelector(".cc-dot-marker.is-live")).not.toBeNull();
    expect(singlePtHost.querySelector("linearGradient")).toBeNull();
    const dotStyle = singlePtHost.querySelector(".cc-dot-marker.is-live")?.getAttribute("style");
    expect(dotStyle).toContain("left:50.00%;");
    expect(dotStyle).not.toContain("clamp(6px");
    expect(dotStyle).not.toContain("NaN");
    expect(dotStyle).not.toContain("-0.00");

    // Live point at exact window end anchors directly at left:100.00% with LTR SVG plot geometry
    const endPtHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          points: [
            { t: START_MS + HOUR_MS, v: 22.0 },
            { t: END_MS, v: 25.0 },
          ],
        }),
      ),
    );
    expect(endPtHost.querySelector(".cc-plot-wrap")?.getAttribute("dir")).toBe("ltr");
    expect(endPtHost.querySelector("svg.cc-plot-svg")?.getAttribute("dir")).toBe("ltr");
    expect(endPtHost.querySelector(".cc-x-wrap")?.getAttribute("dir")).toBe("ltr");
    const endDotStyle = endPtHost.querySelector(".cc-dot-marker.is-live")?.getAttribute("style");
    expect(endDotStyle).toContain("left:100.00%;");
    expect(endPtHost.querySelector(".cc-target-band")?.getAttribute("fill")).toBe(
      "var(--cc-target-band-fill)",
    );
    expect(endPtHost.querySelector(".cc-dark-band")?.getAttribute("fill")).toBe(
      "var(--cc-dark-band-fill)",
    );
  });
});

describe("climate_chart/renderers prototype guards, stratification, and tooltip numeric safety", () => {
  it("guards PLACEMENT_COLORS, METRIC_COLORS, gradient IDs, and modifier classes against prototype keys", () => {
    const probes: ClimateProbeInfo[] = [
      makeProbe({
        entity_id: "sensor.proto_1",
        name: "Proto One",
        placement: "toString" as SensorPlacementKind,
        placement_label: "   ",
        is_control: false,
      }),
      makeProbe({
        entity_id: "sensor.proto_2",
        name: "Proto Two",
        placement: "constructor" as SensorPlacementKind,
        placement_label: "Custom Zone",
        is_control: true,
      }),
    ];

    const host = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          plotMetric: "constructor" as ClimateChartMetric,
          chartAriaLabel: "   ",
          plotProbes: probes,
          probeSeries: {
            "sensor.proto_1": [
              { t: START_MS + HOUR_MS, v: 22.0 },
              { t: START_MS + 4 * HOUR_MS, v: 23.0 },
            ],
            "sensor.proto_2": [
              { t: START_MS + HOUR_MS, v: 24.0 },
              { t: START_MS + 4 * HOUR_MS, v: 25.0 },
            ],
          },
          showSensors: true,
          hoverIdx: 1,
          hoverViaKeyboard: true,
        }),
      ),
    );

    const shellStyle = host.querySelector(".cc-chart-shell")?.getAttribute("style") ?? "";
    expect(shellStyle).toBe("--cc-accent:#0ea5e9");
    expect(shellStyle).not.toContain("native code");
    expect(host.querySelector("linearGradient")?.getAttribute("id")).toBe("cc-area-vpd");
    expect(host.querySelector(".cc-plot-wrap")?.getAttribute("aria-label")).toBe("Leaf VPD");

    // SVG probe lines omit invalid modifier classes and use fallback gray stroke
    const probePaths = Array.from(host.querySelectorAll("path.cc-probe-line"));
    expect(probePaths).toHaveLength(2);
    for (const p of probePaths) {
      expect(p.getAttribute("class")).toBe("cc-probe-line");
      expect(p.getAttribute("stroke")).toBe("#9ca3af");
      expect(p.getAttribute("stroke-dasharray")).toBeNull();
    }

    // Legend probe key lines guard border-top-color and fall back to probe.name when placement_label is blank
    const keyLines = Array.from(host.querySelectorAll(".cc-probe-key-line"));
    expect(keyLines).toHaveLength(2);
    for (const line of keyLines) {
      expect(line.getAttribute("class")).toBe("cc-probe-key-line");
      expect(line.getAttribute("style")).toBe("border-top-color:#9ca3af");
      expect(line.getAttribute("aria-hidden")).toBe("true");
    }
    const keyTexts = Array.from(host.querySelectorAll(".cc-probe-key-item")).map((el) =>
      el.textContent?.trim(),
    );
    expect(keyTexts).toEqual(["Proto One", "Proto Two (Custom Zone)"]);

    // Hover tooltip probe dots use fallback color and never leak Object.prototype functions
    const dots = Array.from(host.querySelectorAll(".cc-tt-probe-dot"));
    expect(dots).toHaveLength(2);
    for (const dot of dots) {
      expect(dot.getAttribute("style")).toBe("background:#9ca3af");
      expect(dot.getAttribute("aria-hidden")).toBe("true");
    }
    const ttLabels = Array.from(host.querySelectorAll(".cc-tt-probe-lbl")).map((el) =>
      el.textContent?.trim(),
    );
    expect(ttLabels).toEqual(["Proto One", "Custom Zone"]);

    // Screen-reader live region announces probe values when Sensors are visible during keyboard scrub
    const srText = host.querySelector('[data-sr-live="true"]')?.textContent ?? "";
    expect(srText).toContain("Proto One:");
    expect(srText).toContain("Custom Zone:");
  });

  it("validates all stratification fields against NaN, Infinity, and -0 without non-null assertions", () => {
    // Non-finite deltas suppress the chip and do not flag has-probe-meta
    const badStratHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          meta: makeMeta({
            stratification: {
              temp_delta_c: Number.NaN,
              rh_delta_pct: Number.POSITIVE_INFINITY,
              temp_top_c: 26,
              temp_bottom_c: 22,
              is_stratified: true,
            },
          }),
        }),
      ),
    );
    expect(badStratHost.querySelector(".cc-strat-chip")).toBeNull();
    expect(badStratHost.querySelector(".cc-legend")?.classList.contains("has-probe-meta")).toBe(
      false,
    );

    // Valid -0 temp delta with non-finite top/bottom falls back tooltip detail to chipLabel cleanly
    const negZeroHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          activeMetric: "temp",
          meta: makeMeta({
            stratification: {
              temp_delta_c: -0,
              temp_top_c: Number.NaN,
              temp_bottom_c: 22.0,
              rh_delta_pct: null,
              is_stratified: false,
            },
          }),
        }),
      ),
    );
    const chip = negZeroHost.querySelector(".cc-strat-chip");
    expect(chip?.getAttribute("class")).toBe("kc-chip cc-strat-chip");
    expect(chip?.getAttribute("data-stratified")).toBe("false");
    expect(chip?.textContent).toContain("ΔT 0.0 °C");
    expect(chip?.textContent).not.toContain("-0");
    const tip = chip?.querySelector("kc-tooltip") as (HTMLElement & { text?: string }) | null;
    expect(tip?.text).toContain("ΔT 0.0 °C");
    expect(tip?.text).not.toContain("—");

    // Missing temp_delta_c falls back to RH stratification chip even on the temp tab
    const rhOnlyStratHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          activeMetric: "temp",
          lang: "de",
          meta: makeMeta({
            language: "de",
            stratification: {
              temp_delta_c: null,
              rh_delta_pct: -7.4,
              rh_top_pct: 50.0,
              rh_bottom_pct: 57.4,
              is_stratified: true,
            },
          }),
        }),
      ),
    );
    const rhChip = rhOnlyStratHost.querySelector(".cc-strat-chip");
    expect(rhChip?.getAttribute("class")).toBe("kc-chip cc-strat-chip is-warn");
    expect(rhChip?.getAttribute("data-stratified")).toBe("true");
    expect(rhChip?.textContent).toContain("ΔrF 7\u00a0%");
    const rhTip = rhChip?.querySelector("kc-tooltip") as
      | (HTMLElement & { text?: string; label?: string })
      | null;
    expect(rhTip?.text).toContain("50,0\u00a0%");
    expect(rhTip?.text).toContain("57,4\u00a0%");
    expect(rhTip?.label).toBe("ΔrF 7\u00a0%");
  });

  it("handles _hasAnyProbeMeta across mixed single-axis, unknown-metric, and multi-probe payloads", () => {
    const mixedHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          meta: makeMeta({
            stratification: null,
            probes: [
              makeProbe({ entity_id: "sensor.t1", metric: "temp" }),
              makeProbe({ entity_id: "sensor.r1", metric: "rh" }),
              makeProbe({
                entity_id: "sensor.other",
                metric: "vpd" as unknown as ClimateProbeInfo["metric"],
              }),
            ],
          }),
        }),
      ),
    );
    expect(mixedHost.querySelector(".cc-legend")?.classList.contains("has-probe-meta")).toBe(false);

    const twoRhHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          meta: makeMeta({
            stratification: null,
            probes: [
              makeProbe({ entity_id: "sensor.r1", metric: "rh" }),
              makeProbe({ entity_id: "sensor.r2", metric: "rh" }),
            ],
          }),
        }),
      ),
    );
    expect(twoRhHost.querySelector(".cc-legend")?.classList.contains("has-probe-meta")).toBe(true);
  });

  it("guards hover min/max against NaN, Infinity, and inverted bounds in tooltip and live announcement", () => {
    // Non-finite min/max omits the Range row in both tooltip and SR live region
    const badMinMaxHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          plotRange: "7d",
          points: [
            { t: START_MS + HOUR_MS, v: 22.0, min: Number.NaN, max: 24.0 },
            { t: START_MS + 4 * HOUR_MS, v: 24.0, min: 22.0, max: Number.POSITIVE_INFINITY },
          ],
          hoverIdx: 0,
          hoverViaKeyboard: true,
        }),
      ),
    );
    expect(badMinMaxHost.querySelector(".cc-tooltip")?.textContent).not.toContain("Range:");
    expect(badMinMaxHost.querySelector('[data-sr-live="true"]')?.textContent).not.toContain(
      "Range:",
    );

    // Inverted finite min/max is normalized [lo, hi] in both tooltip and live text
    const invertedHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          plotRange: "7d",
          points: [
            { t: START_MS + HOUR_MS, v: 23.0, min: 25.0, max: 21.0 },
            { t: START_MS + 5 * HOUR_MS, v: 24.0, min: 23.0, max: 25.0 },
          ],
          hoverIdx: 0,
          hoverViaKeyboard: true,
        }),
      ),
    );
    const ttText = invertedHost.querySelector(".cc-tooltip")?.textContent ?? "";
    const srText = invertedHost.querySelector('[data-sr-live="true"]')?.textContent ?? "";
    expect(ttText).toContain("21.0 °C –");
    expect(ttText).toContain("25.0 °C");
    expect(srText).toContain("Range: 21.0 °C – 25.0 °C");
  });

  it("anchors tooltip physically opposite the hovered point and toggles day/night context accurately", () => {
    // Left half hover (in dark interval) -> tooltip on physical right, shows Night icon/label
    const leftDarkHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          meta: makeMeta({
            photoperiod: undefined,
            dark_intervals: [
              [new Date(START_MS).toISOString(), new Date(START_MS + 2 * HOUR_MS).toISOString()],
            ],
          }),
          hoverIdx: 0,
          hoverViaKeyboard: true,
        }),
      ),
    );
    const leftTt = leftDarkHost.querySelector<HTMLElement>(".cc-tooltip");
    expect(leftTt?.getAttribute("style")).toBe("right: 8px;");
    expect(leftTt?.querySelector(".cc-tt-period.is-night")).not.toBeNull();
    expect(leftDarkHost.querySelector('[data-sr-live="true"]')?.textContent).toContain("Night");

    // Right half hover (in light interval) -> tooltip on physical left, shows Day icon/label
    const rightDayHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          hoverIdx: 2,
          hoverViaKeyboard: true,
        }),
      ),
    );
    const rightTt = rightDayHost.querySelector<HTMLElement>(".cc-tooltip");
    expect(rightTt?.getAttribute("style")).toBe("left: 8px;");
    expect(rightTt?.querySelector(".cc-tt-period.is-day")).not.toBeNull();
    expect(rightDayHost.querySelector('[data-sr-live="true"]')?.textContent).toContain("Day");

    // Lung room omits day/night context even when photoperiod is supplied
    const lungHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          meta: makeMeta({ scope: "lung_room", dark_intervals: [] }),
          hoverIdx: 1,
          hoverViaKeyboard: true,
        }),
      ),
    );
    expect(lungHost.querySelector(".cc-tt-period")).toBeNull();
    const lungSr = lungHost.querySelector('[data-sr-live="true"]')?.textContent ?? "";
    expect(lungSr).not.toContain("Day");
    expect(lungSr).not.toContain("Night");

    // Growbox with neither photoperiod nor dark_intervals omits day/night context
    const noPhotoHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          meta: makeMeta({ photoperiod: undefined, dark_intervals: [] }),
          hoverIdx: 1,
          hoverViaKeyboard: true,
        }),
      ),
    );
    expect(noPhotoHost.querySelector(".cc-tt-period")).toBeNull();
  });
});

describe("climate_chart/renderers accessibility, fallbacks, and legend parity", () => {
  it("hides decorative SVG and legend swatches from AT and sets proper ARIA roles across states", () => {
    const onToggleSensors = vi.fn();
    const probes: ClimateProbeInfo[] = [
      makeProbe({
        entity_id: "sensor.c1",
        name: "Canopy 1",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
      }),
      makeProbe({
        entity_id: "sensor.c2",
        name: "Canopy 2",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
      }),
    ];

    const host = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          plotMetric: "rh",
          activeMetric: "rh",
          plotRange: "7d",
          meta: makeMeta({
            targets: {
              vpd_kpa: [0.9, 1.3],
              day_temp_c: [23, 26],
              night_temp_c: [19, 21],
              rh_pct: [45, 55],
              hard_max_rh_pct: 62,
              akf_cap_active: true,
            },
          }),
          points: [
            { t: START_MS + HOUR_MS, v: 50.0, min: 47.0, max: 53.0 },
            { t: START_MS + 4 * HOUR_MS, v: 54.0, min: 51.0, max: 57.0 },
          ],
          plotProbes: probes.map((p) => ({ ...p, metric: "rh" as const })),
          probeSeries: {
            "sensor.c1": [
              { t: START_MS + HOUR_MS, v: 52.0 },
              { t: START_MS + 4 * HOUR_MS, v: 56.0 },
            ],
            "sensor.c2": [
              { t: START_MS + HOUR_MS, v: 48.0 },
              { t: START_MS + 4 * HOUR_MS, v: 51.0 },
            ],
          },
          showSensors: true,
          onToggleSensors,
        }),
      ),
    );

    const svgEl = host.querySelector("svg.cc-plot-svg");
    expect(svgEl?.getAttribute("aria-hidden")).toBe("true");
    expect(svgEl?.getAttribute("focusable")).toBe("false");

    const swatches = Array.from(host.querySelectorAll(".cc-swatch"));
    expect(swatches.length).toBeGreaterThanOrEqual(5);
    for (const swatch of swatches) {
      expect(swatch.getAttribute("aria-hidden")).toBe("true");
    }

    const toggleBtn = host.querySelector<HTMLButtonElement>('[data-action="toggle-sensors"]');
    expect(toggleBtn?.getAttribute("type")).toBe("button");
    expect(toggleBtn?.getAttribute("aria-pressed")).toBe("true");
    expect(toggleBtn?.getAttribute("class")).toBe("kc-chip cc-sensors-toggle is-active");
    expect(toggleBtn?.textContent?.trim()).toBe("Sensors");
    toggleBtn?.click();
    expect(onToggleSensors).toHaveBeenCalledTimes(1);

    // Loading skeleton uses role="progressbar" with valid aria-label and hidden skeleton box
    const loadingHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          points: [],
          loadingSeries: true,
          meta: makeMeta({ scope: "lung_room" }),
        }),
      ),
    );
    const loadingStage = loadingHost.querySelector(".cc-chart-stage");
    expect(loadingStage?.getAttribute("role")).toBe("progressbar");
    expect(loadingStage?.getAttribute("aria-busy")).toBe("true");
    expect(loadingStage?.getAttribute("aria-label")).toBe("Loading climate history…");
    expect(loadingHost.querySelector('[data-state="loading"]')?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(loadingHost.querySelector(".cc-legend")?.getAttribute("class")).toBe(
      "cc-legend is-placeholder is-lung-room",
    );

    // Recorder unavailable + error overlay invokes retry callback
    const onRetry = vi.fn();
    const unavailHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          recorderUnavailable: true,
          seriesError: "Backend offline",
          onRetry,
        }),
      ),
    );
    expect(unavailHost.querySelector('[data-state="recorder-unavailable"]')).not.toBeNull();
    unavailHost.querySelector<HTMLButtonElement>(".kc-retry-btn")?.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Empty points with seriesError hides empty box and renders only the error overlay
    const emptyErrHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          points: [],
          seriesError: "Timeout",
        }),
      ),
    );
    expect(emptyErrHost.querySelector('[data-state="empty"]')).toBeNull();
    expect(emptyErrHost.querySelector(".cc-series-error")?.textContent).toContain("Timeout");
  });

  it("clears hover on pointerleave/pointercancel/blur and supports stale-while-revalidate state", () => {
    const onClearHover = vi.fn();
    const onPointer = vi.fn();
    const host = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          loadingSeries: true,
          hoverIdx: 1,
          onClearHover,
          onPointer,
        }),
      ),
    );

    const stage = host.querySelector(".cc-chart-stage");
    expect(stage?.getAttribute("class")).toBe("cc-chart-stage is-stale");
    expect(stage?.getAttribute("aria-busy")).toBe("true");
    expect(host.querySelector(".cc-tooltip")).toBeNull();

    const wrap = host.querySelector<HTMLElement>(".cc-plot-wrap");
    wrap?.dispatchEvent(new PointerEvent("pointerdown", { clientX: 20 }));
    wrap?.dispatchEvent(new Event("pointerleave"));
    wrap?.dispatchEvent(new Event("pointercancel"));
    wrap?.dispatchEvent(new Event("blur"));
    expect(onPointer).toHaveBeenCalledTimes(1);
    expect(onClearHover).toHaveBeenCalledTimes(3);
  });

  it("disambiguates duplicate probe placements in hover tooltip and SR live output while keeping pointer hover silent", () => {
    const dupProbes: ClimateProbeInfo[] = [
      makeProbe({
        entity_id: "sensor.canopy_left",
        name: "Canopy Left",
        placement: "canopy",
        placement_label: "Canopy",
      }),
      makeProbe({
        entity_id: "sensor.canopy_right",
        name: "Canopy Right",
        placement: "canopy",
        placement_label: "Canopy",
      }),
    ];
    const probeSeries: Record<string, ClimateChartPoint[]> = {
      "sensor.canopy_left": [{ t: START_MS + HOUR_MS, v: 25.1 }],
      "sensor.canopy_right": [{ t: START_MS + HOUR_MS, v: 23.9 }],
    };

    const kbHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          plotProbes: dupProbes,
          probeSeries,
          showSensors: true,
          hoverIdx: 1,
          hoverViaKeyboard: true,
        }),
      ),
    );
    const labels = Array.from(kbHost.querySelectorAll(".cc-tt-probe-lbl")).map((el) =>
      el.textContent?.trim(),
    );
    expect(labels).toEqual(["Canopy Left", "Canopy Right"]);
    const kbSr = kbHost.querySelector('[data-sr-live="true"]')?.textContent ?? "";
    expect(kbSr).toContain("Canopy Left: 25.1 °C");
    expect(kbSr).toContain("Canopy Right: 23.9 °C");

    // Pointer hover shows visual tooltip but leaves live region silent
    const ptrHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          plotProbes: dupProbes,
          probeSeries,
          showSensors: true,
          hoverIdx: 1,
          hoverViaKeyboard: false,
        }),
      ),
    );
    expect(ptrHost.querySelector(".cc-tooltip")).not.toBeNull();
    expect(ptrHost.querySelector('[data-sr-live="true"]')?.textContent?.trim()).toBe("");
  });

  it("renders distortion-free HTML overlay event pins, SVG hairlines, tooltip event rows (+N more), SR live summary, and legend toggles", () => {
    const onToggleEvents = vi.fn();
    const markers: ActivityChartMarkerPayload[] = [
      {
        id: "ev1",
        timestamp_utc: new Date(START_MS + HOUR_MS).toISOString(),
        tone: "critical",
        kind: "safety",
        reason_key: "emergency_thermal_cutoff",
        icon: "mdi:alert",
        message: "Thermal cutoff active",
        zone_name: "Kraut Tent",
        priority: "P0",
      },
      {
        id: "ev2",
        timestamp_utc: new Date(START_MS + HOUR_MS + 60_000).toISOString(),
        tone: "warning",
        kind: "safety",
        reason_key: "mold_guard_purge",
        icon: "mdi:fan",
        message: "Mold guard purge",
        zone_name: "Kraut Tent",
        priority: "P1",
      },
      {
        id: "ev3",
        timestamp_utc: new Date(START_MS + HOUR_MS + 120_000).toISOString(),
        tone: "info",
        kind: "phase_change",
        reason_key: "phase_change",
        icon: "mdi:sprout",
        message: "Phase changed to Early Flower",
        zone_name: "Kraut Tent",
        priority: null,
      },
      {
        id: "ev4",
        timestamp_utc: new Date(START_MS + HOUR_MS + 180_000).toISOString(),
        tone: "neutral",
        kind: "manual_hold",
        reason_key: "paused_tending",
        icon: "mdi:pause",
        message: "Tending pause started",
        zone_name: "Kraut Tent",
        priority: null,
      },
      {
        id: "ev5",
        timestamp_utc: new Date(START_MS + 5 * HOUR_MS).toISOString(),
        tone: "toString" as ActivityMarkerTone,
        kind: "maintenance",
        reason_key: "maintenance",
        icon: "mdi:wrench",
        message: "Solo event",
        zone_name: "Kraut Tent",
        priority: null,
      },
    ];

    const host = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          markers,
          showEvents: true,
          hasSeenMarkers: true,
          hoverIdx: 0,
          hoverViaKeyboard: true,
          onToggleEvents,
        }),
      ),
    );

    // SVG must NEVER render <circle> or <text>; only 1px non-scaling-stroke hairlines.
    const svgEl = host.querySelector("svg.cc-plot-svg");
    expect(svgEl?.querySelector("circle")).toBeNull();
    expect(svgEl?.querySelector("text")).toBeNull();
    const hairlines = Array.from(svgEl?.querySelectorAll("line.cc-event-hairline") ?? []);
    expect(hairlines).toHaveLength(2);
    expect(hairlines[0].getAttribute("vector-effect")).toBe("non-scaling-stroke");
    expect(hairlines[0].classList.contains("is-active")).toBe(true);
    expect(hairlines[0].classList.contains("is-critical")).toBe(true);
    expect(hairlines[1].classList.contains("is-neutral")).toBe(true);

    // HTML overlay pins live inside .cc-plot-wrap with aria-hidden="true".
    const pins = Array.from(host.querySelectorAll(".cc-plot-wrap > .cc-event-pin"));
    expect(pins).toHaveLength(2);
    expect(pins[0].getAttribute("aria-hidden")).toBe("true");
    expect(pins[0].classList.contains("is-cluster")).toBe(true);
    expect(pins[0].classList.contains("is-active")).toBe(true);
    expect(pins[0].getAttribute("style")).toContain("clamp(14px,");
    expect(pins[0].textContent?.trim()).toBe("+4");
    expect(pins[1].classList.contains("is-single")).toBe(true);
    expect(pins[1].classList.contains("is-neutral")).toBe(true);

    // Tooltip shows divider + top 3 matched rows + "+1 more", and live region includes summary.
    const eventRows = Array.from(host.querySelectorAll(".cc-tooltip .cc-tt-event-row"));
    expect(eventRows).toHaveLength(3);
    expect(eventRows[0].textContent).toContain("P0");
    expect(eventRows[0].textContent).toContain("Thermal cutoff active");
    expect(host.querySelector(".cc-tt-events-more")?.textContent?.trim()).toBe("+1 more");
    const srText = host.querySelector('[data-sr-live="true"]')?.textContent ?? "";
    expect(srText).toContain("Thermal cutoff active");
    expect(srText).toContain("+1 more");

    // Events toggle chip lives in .cc-legend-toggles with aria-pressed="true" and fires callback.
    expect(host.querySelector(".cc-legend")?.classList.contains("has-markers")).toBe(true);
    const evBtn = host.querySelector<HTMLButtonElement>(
      '.cc-legend-toggles button.cc-events-toggle[data-action="toggle-events"]',
    );
    expect(evBtn?.getAttribute("aria-pressed")).toBe("true");
    expect(evBtn?.textContent?.trim()).toBe("Events");
    evBtn?.click();
    expect(onToggleEvents).toHaveBeenCalledTimes(1);

    // Zero markers hides .cc-events-toggle and omits .cc-legend-toggles (for single-probe charts),
    // while hasSeenMarkers still preserves .has-markers on .cc-legend for zero-CLS.
    const zeroHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          markers: [],
          showEvents: false,
          hasSeenMarkers: true,
        }),
      ),
    );
    expect(zeroHost.querySelector(".cc-events-toggle")).toBeNull();
    expect(zeroHost.querySelector(".cc-legend-toggles")).toBeNull();
    expect(zeroHost.querySelector(".cc-legend")?.classList.contains("has-markers")).toBe(true);

    // Out-of-window markers do not render a phantom Events toggle button.
    const outOfWindowHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          markers: [
            {
              ...markers[0],
              timestamp_utc: new Date(START_MS - 3 * HOUR_MS).toISOString(),
            },
          ],
          showEvents: true,
          hasSeenMarkers: false,
        }),
      ),
    );
    expect(outOfWindowHost.querySelector(".cc-events-toggle")).toBeNull();

    // 7d chart with a cross-day matched marker formats a date+time prefix instead of bare HH:MM.
    const dayMs = 24 * HOUR_MS;
    const sevenDayStart = START_MS - 6 * dayMs;
    const sevenDayHost = renderTpl(
      renderClimatePlotStage(
        makeStageArgs({
          plotRange: "7d",
          startMs: sevenDayStart,
          endMs: START_MS + dayMs,
          points: [
            { t: sevenDayStart + HOUR_MS, v: 24.0 },
            { t: START_MS + 12 * HOUR_MS, v: 24.5 },
          ],
          markers: [
            {
              ...markers[0],
              timestamp_utc: new Date(sevenDayStart + 36 * HOUR_MS).toISOString(),
              message: "Cross-day cutoff",
            },
          ],
          showEvents: true,
          hoverIdx: 0,
          hoverViaKeyboard: true,
        }),
      ),
    );
    const crossDayMeta = sevenDayHost.querySelector(".cc-tt-event-meta")?.textContent?.trim() ?? "";
    expect(crossDayMeta.length).toBeGreaterThan(8);
    expect(sevenDayHost.querySelector(".cc-tooltip")?.textContent).toContain("Cross-day cutoff");
  });
});
