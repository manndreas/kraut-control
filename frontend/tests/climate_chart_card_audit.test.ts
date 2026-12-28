import { afterEach, describe, expect, it, vi } from "vitest";

import {
  downsampleHistorySegments,
  hasTrailingHistoryOutage,
  KrautControlClimateChartCard,
  readOwnRecordValue,
  resolveActiveMetric,
  resolveNextHoverIndex,
  resolvePointerSampleIndex,
} from "../src/cards/climate_chart/climate-chart-card.ts";
import { METRIC_COLORS, RANGE_HOURS } from "../src/cards/climate_chart/series.ts";
import type { ClimateChartPoint, ClimateTargetsPayload, HomeAssistant } from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";

afterEach(() => {
  cleanupDom();
  vi.useRealTimers();
});

describe("climate-chart-card pure helpers", () => {
  it("readOwnRecordValue returns own values and rejects prototype or unknown keys", () => {
    expect(readOwnRecordValue(METRIC_COLORS, "vpd", "#000")).toBe(METRIC_COLORS.vpd);
    expect(readOwnRecordValue(RANGE_HOURS, "7d", 24)).toBe(168);
    expect(readOwnRecordValue(METRIC_COLORS, "toString", "#123456")).toBe("#123456");
    expect(readOwnRecordValue(METRIC_COLORS, "constructor", "#123456")).toBe("#123456");
    expect(readOwnRecordValue(METRIC_COLORS, "__proto__", "#123456")).toBe("#123456");
    expect(readOwnRecordValue(METRIC_COLORS, "unknown_key", "#abcdef")).toBe("#abcdef");
  });

  it("resolveActiveMetric handles empty lists, exact matches, and fallback to first available", () => {
    const entries = [
      { metric: "temp" as const, entityId: "sensor.temp" },
      { metric: "rh" as const, entityId: "sensor.rh" },
    ];
    expect(resolveActiveMetric([], "vpd")).toBeNull();
    expect(resolveActiveMetric(entries, "rh")).toBe(entries[1]);
    expect(resolveActiveMetric(entries, "vpd")).toBe(entries[0]);
  });

  it("downsampleHistorySegments preserves outage gaps, bounds total vertices, and guards invalid maxBuckets", () => {
    expect(downsampleHistorySegments([])).toEqual([]);
    expect(downsampleHistorySegments([[], []])).toEqual([]);

    const base = Date.parse("2026-06-15T00:00:00Z");
    const makeDense = (offsetMs: number, count: number, spikeIdx: number, spikeVal: number) =>
      Array.from({ length: count }, (_, i) => ({
        t: base + offsetMs + i * 30_000,
        v: i === spikeIdx ? spikeVal : 22 + Math.sin(i / 15),
      }));

    // Single segment delegates directly to downsampleSeries
    const single = makeDense(0, 600, 123, 31.5);
    const singleOut = downsampleHistorySegments([single], 40);
    expect(singleOut).toHaveLength(1);
    expect(singleOut[0].some((p) => p.v === 31.5)).toBe(true);

    // Multi-segment preserves both segment boundaries and spike peaks within budget
    const segA = makeDense(0, 800, 200, 29.9);
    const segB = makeDense(10 * 3_600_000, 800, 500, 17.1);
    const multiOut = downsampleHistorySegments([segA, [], segB], 40);
    expect(multiOut).toHaveLength(2);
    expect(multiOut[0][0].t).toBe(segA[0].t);
    expect(multiOut[0][multiOut[0].length - 1].t).toBe(segA[segA.length - 1].t);
    expect(multiOut[1][0].t).toBe(segB[0].t);
    expect(multiOut[1][multiOut[1].length - 1].t).toBe(segB[segB.length - 1].t);
    expect(multiOut[0].some((p) => p.v === 29.9)).toBe(true);
    expect(multiOut[1].some((p) => p.v === 17.1)).toBe(true);
    expect(multiOut[0].length + multiOut[1].length).toBeLessThanOrEqual(86);

    // Non-finite and < 2 maxBuckets clone without throwing
    const tiny = [[{ t: base, v: 20 }], [{ t: base + 60_000, v: 21 }]];
    expect(downsampleHistorySegments(tiny, Number.NaN)).toEqual(tiny);
    expect(downsampleHistorySegments(tiny, 1)).toEqual(tiny);
  });

  it("hasTrailingHistoryOutage detects trailing outages across HA history formats and guards malformed inputs", () => {
    const startMs = Date.parse("2026-06-15T06:00:00Z");
    const h = 3_600_000;

    expect(hasTrailingHistoryOutage(null, "sensor.t")).toBe(false);
    expect(hasTrailingHistoryOutage([], "sensor.t")).toBe(false);
    expect(hasTrailingHistoryOutage({}, "toString")).toBe(false);
    expect(hasTrailingHistoryOutage({ "sensor.t": [] }, "sensor.t")).toBe(false);

    // Non-object items, missing timestamps, and pre-window entries are ignored
    expect(
      hasTrailingHistoryOutage(
        {
          "sensor.t": [
            null,
            "bad",
            { s: "unavailable" },
            { s: "unavailable", lu: (startMs - 60_000) / 1000 },
          ],
        },
        "sensor.t",
        startMs,
      ),
    ).toBe(false);

    // Supports lc, last_updated, last_changed, and uncompressed `state`
    expect(
      hasTrailingHistoryOutage(
        {
          "sensor.t": [
            { state: "22.0", last_updated: new Date(startMs + h).toISOString() },
            { state: "unknown", last_changed: new Date(startMs + 2 * h).toISOString() },
          ],
        },
        "sensor.t",
        startMs,
      ),
    ).toBe(true);

    // Out-of-order entries: earlier unavailable followed by later valid via `lc` -> false
    expect(
      hasTrailingHistoryOutage(
        {
          "sensor.t": [
            { s: "unavailable", lc: (startMs + h) / 1000 },
            { s: "23.5", lc: (startMs + 2 * h) / 1000 },
          ],
        },
        "sensor.t",
        Number.NaN,
      ),
    ).toBe(false);

    // Same-timestamp tie-break uses later array entry (matches parseHistorySegments)
    expect(
      hasTrailingHistoryOutage(
        {
          "sensor.t": [
            { s: "24.0", lu: (startMs + h) / 1000 },
            { s: "unavailable", lu: (startMs + h) / 1000 },
          ],
        },
        "sensor.t",
        startMs,
      ),
    ).toBe(true);
    expect(
      hasTrailingHistoryOutage(
        {
          "sensor.t": [
            { s: "unavailable", lu: (startMs + h) / 1000 },
            { s: "24.0", lu: (startMs + h) / 1000 },
          ],
        },
        "sensor.t",
        startMs,
      ),
    ).toBe(false);
  });

  it("resolvePointerSampleIndex guards null rects, zero widths, non-finite inputs, and inverted windows", () => {
    const pts: ClimateChartPoint[] = [
      { t: 1_000, v: 20 },
      { t: 2_000, v: 22 },
      { t: 3_000, v: 24 },
    ];
    expect(resolvePointerSampleIndex(50, null, 1_000, 3_000, pts)).toBeNull();
    expect(resolvePointerSampleIndex(50, undefined, 1_000, 3_000, pts)).toBeNull();
    expect(resolvePointerSampleIndex(50, { left: 0, width: 100 }, 1_000, 3_000, [])).toBeNull();
    expect(
      resolvePointerSampleIndex(Number.NaN, { left: 0, width: 100 }, 1_000, 3_000, pts),
    ).toBeNull();
    expect(resolvePointerSampleIndex(50, { left: 0, width: 0 }, 1_000, 3_000, pts)).toBeNull();
    expect(resolvePointerSampleIndex(50, { left: 0, width: 100 }, 3_000, 1_000, pts)).toBeNull();
    expect(resolvePointerSampleIndex(50, { left: 0, width: 100 }, -1e308, 1e308, pts)).toBeNull();

    expect(resolvePointerSampleIndex(-20, { left: 0, width: 100 }, 1_000, 3_000, pts)).toBe(0);
    expect(resolvePointerSampleIndex(50, { left: 0, width: 100 }, 1_000, 3_000, pts)).toBe(1);
    expect(resolvePointerSampleIndex(150, { left: 0, width: 100 }, 1_000, 3_000, pts)).toBe(2);
  });

  it("resolveNextHoverIndex handles modifiers, clamping, Escape propagation, and navigation keys", () => {
    expect(resolveNextHoverIndex("ArrowRight", null, 0).handled).toBe(false);
    expect(resolveNextHoverIndex("ArrowLeft", 2, 5, { altKey: true }).handled).toBe(false);
    expect(resolveNextHoverIndex("ArrowRight", 2, 5, { ctrlKey: true }).handled).toBe(false);
    expect(resolveNextHoverIndex("Home", 2, 5, { metaKey: true }).handled).toBe(false);

    // Escape only stops propagation when dismissing an active hover
    expect(resolveNextHoverIndex("Escape", null, 5)).toEqual({
      handled: false,
      preventDefault: false,
      stopPropagation: false,
      nextIdx: null,
    });
    expect(resolveNextHoverIndex("Escape", 2, 5)).toEqual({
      handled: true,
      preventDefault: false,
      stopPropagation: true,
      nextIdx: null,
    });

    // Home / End / Arrow stepping / stale index clamping
    expect(resolveNextHoverIndex("Home", 3, 5).nextIdx).toBe(0);
    expect(resolveNextHoverIndex("End", 1, 5).nextIdx).toBe(4);
    expect(resolveNextHoverIndex("ArrowLeft", null, 5).nextIdx).toBe(4);
    expect(resolveNextHoverIndex("ArrowRight", null, 5).nextIdx).toBe(0);
    expect(resolveNextHoverIndex("ArrowLeft", 99, 5).nextIdx).toBe(3);
    expect(resolveNextHoverIndex("ArrowRight", -5, 5, { shiftKey: true }).nextIdx).toBe(4);
    expect(resolveNextHoverIndex("Enter", 2, 5).handled).toBe(false);
  });
});

describe("climate-chart-card segmented outage rendering and multi-probe 7d statistics", () => {
  it("renders disjoint SVG gaps for primary and probe outages, and starts a new segment after trailing outages", async () => {
    const nowMs = Date.now();
    const h = 3_600_000;
    let trailingOutageMode = false;

    const meta: ClimateTargetsPayload = {
      found: true,
      language: "en",
      growbox: "Gap Tent",
      phase: "early_flower",
      phase_label: "Early Flower",
      entities: {
        temp: "sensor.gap_temp",
        rh: "sensor.gap_rh",
      },
      live: { temp_c: 25.0, rh_pct: 52.0 },
      targets: {
        vpd_kpa: null,
        day_temp_c: [23.0, 26.0],
        night_temp_c: [19.0, 21.0],
        rh_pct: [45.0, 55.0],
        hard_max_rh_pct: 65.0,
      },
      photoperiod: { mode: "normal", is_lights_on: true, lights_on_minutes: 360, hours_on: 12 },
      dark_intervals: [],
      probes: [
        {
          entity_id: "sensor.gap_temp",
          name: "Primary Canopy",
          metric: "temp",
          placement: "canopy",
          placement_label: "Canopy",
          is_control: true,
          value: 25.0,
        },
        {
          entity_id: "sensor.gap_lower",
          name: "Lower Probe",
          metric: "temp",
          placement: "lower",
          placement_label: "Lower",
          is_control: true,
          value: 22.0,
          unavailable: true,
        },
      ],
      server_now_utc: new Date(nowMs).toISOString(),
    };

    const el = await mountCard(KrautControlClimateChartCard, {
      config: { growbox: "Gap Tent", default_metric: "temp", default_range: "24h" },
      hass: createMockHass({
        states: {
          "sensor.gap_temp": { state: "25.0" },
          "sensor.gap_rh": { state: "52.0" },
        },
        callWS: (msg) => {
          if (msg.type === "kraut_control/climate_targets") return meta;
          if (msg.type === "history/history_during_period") {
            if (trailingOutageMode) {
              return {
                "sensor.gap_rh": [
                  { s: "50.0", lu: (nowMs - 4 * h) / 1000 },
                  { s: "51.0", lu: (nowMs - 3 * h) / 1000 },
                  { s: "unavailable", lu: (nowMs - 2 * h) / 1000 },
                ],
              };
            }
            return {
              "sensor.gap_temp": [
                { s: "23.0", lu: (nowMs - 5 * h) / 1000 },
                { s: "23.5", lu: (nowMs - 4 * h) / 1000 },
                { s: "unavailable", lu: (nowMs - 3 * h) / 1000 },
                { s: "24.5", lu: (nowMs - 2 * h) / 1000 },
                { s: "24.8", lu: (nowMs - 60_000) / 1000 },
              ],
              "sensor.gap_lower": [
                { s: "21.0", lu: (nowMs - 5 * h) / 1000 },
                { s: "unknown", lu: (nowMs - 3 * h) / 1000 },
                { s: "22.0", lu: (nowMs - h) / 1000 },
              ],
            };
          }
          if (msg.type === "recorder/statistics_during_period") {
            return {
              "sensor.gap_temp": [
                { start: nowMs - 48 * h, mean: 23.0, min: 22.0, max: 24.0 },
                { start: nowMs - 24 * h, mean: 24.5, min: 23.5, max: 25.5 },
              ],
              "sensor.gap_lower": [
                { start: nowMs - 48 * h, mean: 21.0, min: 20.0, max: 22.0 },
                { start: nowMs - 24 * h, mean: 22.0, min: 21.0, max: 23.0 },
              ],
            };
          }
          return {};
        },
      }).hass,
    });

    const root = el.shadowRoot!;
    // Primary series has 2 disjoint segments across the unavailable outage
    const lineD = root.querySelector("path.cc-line")?.getAttribute("d") ?? "";
    expect(lineD.match(/M/g)?.length).toBe(2);
    const areaD = root.querySelector('path[fill^="url(#cc-area-"]')?.getAttribute("d") ?? "";
    expect(areaD.match(/Z/g)?.length).toBe(2);

    // Toggling Sensors ON renders disjoint subpaths for both primary-as-probe and lower probe
    root.querySelector<HTMLButtonElement>('[data-action="toggle-sensors"]')?.click();
    await settle(el);
    const lowerPath = root.querySelector('path.cc-probe-line[data-probe-id="sensor.gap_lower"]');
    expect(lowerPath?.getAttribute("d")?.match(/M/g)?.length).toBe(2);
    const primaryProbePath = root.querySelector(
      'path.cc-probe-line[data-probe-id="sensor.gap_temp"]',
    );
    expect(primaryProbePath?.getAttribute("d")?.match(/M/g)?.length).toBe(2);

    // Switching to 7d populates hourly statistics for both primary-as-probe and distinct probe
    root.querySelector<HTMLButtonElement>('button.cc-range-btn[data-range="7d"]')?.click();
    await settle(el);
    expect(root.querySelectorAll("path.cc-probe-line")).toHaveLength(2);
    expect(root.querySelector("path.cc-minmax-area")).not.toBeNull();

    // Switching to RH in 24h with a trailing `unavailable` outage + live recovery starts a new disjoint live segment
    trailingOutageMode = true;
    root.querySelector<HTMLButtonElement>('button.cc-range-btn[data-range="24h"]')?.click();
    await settle(el);
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="rh"]')?.click();
    await settle(el);
    const rhLineD = root.querySelector("path.cc-line")?.getAttribute("d") ?? "";
    expect(rhLineD.match(/M/g)?.length).toBe(2);
  });

  it("discards stale 7d statistics responses when superseded before completion", async () => {
    const nowMs = Date.now();
    const h = 3_600_000;
    let resolve7d = null as ((val: unknown) => void) | null;

    const meta: ClimateTargetsPayload = {
      found: true,
      language: "en",
      growbox: "Race Tent",
      entities: { vpd: "sensor.race_vpd", temp: "sensor.race_temp" },
      live: { vpd_kpa: 1.1, temp_c: 24.0 },
      targets: {
        vpd_kpa: [0.9, 1.3],
        day_temp_c: [23, 26],
        night_temp_c: [19, 21],
        rh_pct: [45, 55],
        hard_max_rh_pct: 65,
      },
      server_now_utc: new Date(nowMs).toISOString(),
    };

    const el = await mountCard(KrautControlClimateChartCard, {
      config: { growbox: "Race Tent", default_metric: "vpd", default_range: "24h" },
      hass: createMockHass({
        states: { "sensor.race_vpd": { state: "1.1" }, "sensor.race_temp": { state: "24.0" } },
        callWS: (msg) => {
          if (msg.type === "kraut_control/climate_targets") return meta;
          if (msg.type === "recorder/statistics_during_period") {
            return new Promise((r) => {
              resolve7d = r;
            });
          }
          return {
            "sensor.race_vpd": [{ s: "1.1", lu: (nowMs - h) / 1000 }],
            "sensor.race_temp": [{ s: "24.0", lu: (nowMs - h) / 1000 }],
          };
        },
      }).hass,
    });

    const root = el.shadowRoot!;
    // Trigger 7d fetch; while loading, chartAriaLabel omits mismatched 24h bounds
    root.querySelector<HTMLButtonElement>('button.cc-range-btn[data-range="7d"]')?.click();
    await settle(el);
    expect(root.querySelector(".cc-plot-wrap")?.getAttribute("aria-label")).toBe("Leaf VPD (7d)");

    // Switch back to 6h before 7d resolves -> stale 7d resolution must be ignored
    root.querySelector<HTMLButtonElement>('button.cc-range-btn[data-range="6h"]')?.click();
    await settle(el);
    resolve7d?.({
      "sensor.race_vpd": [{ start: nowMs - 48 * h, mean: 9.9, min: 9.0, max: 10.0 }],
    });
    await settle(el);
    expect(root.querySelector("path.cc-minmax-area")).toBeNull();
  });
});

describe("climate-chart-card lifecycle, teardown, static APIs, and live push ticks", () => {
  it("exposes static metadata APIs and accurate cold-start and dynamic getCardSize()", async () => {
    const stub1 = KrautControlClimateChartCard.getStubConfig();
    const stub2 = KrautControlClimateChartCard.getStubConfig();
    expect(stub1.type).toBe("custom:kraut-control-climate-chart-card");
    expect(stub1).not.toBe(stub2);

    const form = KrautControlClimateChartCard.getConfigForm();
    expect(Array.isArray(form.schema)).toBe(true);

    const el = new KrautControlClimateChartCard();
    expect(el.getCardSize()).toBe(7);
    expect(el.getGridOptions()).toEqual({ columns: "full", rows: "auto" });

    el.setConfig({ show_header: false });
    expect(el.getCardSize()).toBe(6);

    // Mount with empty entities -> getCardSize returns base size without phantom alert rows
    document.body.appendChild(el);
    el.hass = createMockHass({
      callWS: (msg) =>
        msg.type === "kraut_control/climate_targets"
          ? { found: true, language: "en", entities: {} }
          : {},
    }).hass;
    await settle(el);
    expect(el.getCardSize()).toBe(6);

    // Mount Lung Room with unavailable active sensor, RH ceiling breach, and room diagnostics
    el.setConfig({ growbox: "Full Tent", show_header: true });
    el.hass = createMockHass({
      states: {
        "sensor.f_vpd": { state: "unavailable" },
        "sensor.f_rh": { state: "72.0" },
        "sensor.f_dp": { state: "12.3" },
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return {
            found: true,
            language: "en",
            entities: { vpd: "sensor.f_vpd", rh: "sensor.f_rh" },
            targets: {
              vpd_kpa: [0.9, 1.3],
              day_temp_c: null,
              night_temp_c: null,
              rh_pct: [45, 55],
              hard_max_rh_pct: 65,
            },
            room_diagnostics: {
              dew_point_c: 12.3,
              dew_point_entity_id: "sensor.f_dp",
              abs_humidity_g_m3: null,
              moisture_deltas: [],
            },
          } satisfies ClimateTargetsPayload;
        }
        return {};
      },
    }).hass;
    await settle(el);
    // 7 (header) + 1 (unavailable) + 1 (RH > ceiling) + 1 (room_diagnostics) = 10
    expect(el.getCardSize()).toBe(10);
    el.remove();
  });

  it("handles onSubscribedHass live ticks, hass=null teardown while in-flight, and combined meta+series retry", async () => {
    vi.useFakeTimers();
    const nowMs = Date.parse("2026-06-15T12:00:00Z");
    vi.setSystemTime(nowMs);

    let pushCb = null as ((payload: ClimateTargetsPayload) => void) | null;
    let resolveDeferredSeries = null as ((val: unknown) => void) | null;
    let seriesMode: "ok" | "deferred" | "error" = "ok";
    let failSubscribe = false;
    let historyCalls = 0;

    const basePayload: ClimateTargetsPayload = {
      found: true,
      language: "en",
      growbox: "Live Tent",
      entities: { vpd: "sensor.live_vpd", temp: "sensor.live_temp" },
      live: { vpd_kpa: 1.1, temp_c: 24.0 },
      targets: {
        vpd_kpa: [0.9, 1.3],
        day_temp_c: [23, 26],
        night_temp_c: [19, 21],
        rh_pct: [45, 55],
        hard_max_rh_pct: 65,
      },
      server_now_utc: "not-a-valid-timestamp",
    };

    const makeHass = (vpdState: string, lang = "en"): HomeAssistant =>
      createMockHass({
        language: lang,
        states: {
          "sensor.live_vpd": { state: vpdState },
          "sensor.live_temp": { state: "24.0" },
        },
        subscribe: {
          subscribeMessage: async (cb) => {
            if (failSubscribe) throw new Error("Subscribe lost");
            pushCb = cb as (payload: ClimateTargetsPayload) => void;
            return () => {
              pushCb = null;
            };
          },
        },
        callWS: (msg) => {
          if (msg.type === "kraut_control/climate_targets") {
            if (failSubscribe) throw new Error("Meta offline");
            return basePayload;
          }
          historyCalls += 1;
          if (seriesMode === "error") throw new Error("Database timeout");
          if (seriesMode === "deferred") {
            return new Promise((r) => {
              resolveDeferredSeries = r;
            });
          }
          return {
            "sensor.live_vpd": [
              { s: "1.05", lu: (nowMs - 3_600_000) / 1000 },
              { s: "1.10", lu: (nowMs - 60_000) / 1000 },
            ],
            "sensor.live_temp": [{ s: "24.0", lu: (nowMs - 60_000) / 1000 }],
          };
        },
      }).hass;

    const initialHass = makeHass("1.10");
    const el = await mountCard(KrautControlClimateChartCard, {
      config: { growbox: "Live Tent" },
      settle: false,
    });
    el.hass = initialHass;
    await vi.advanceTimersByTimeAsync(20);
    pushCb?.(basePayload);
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    const root = el.shadowRoot!;
    expect(root.textContent).toContain("1.10 kPa");
    const callsBeforePushTick = historyCalls;

    // Live sensor tick on same connection invokes onSubscribedHass -> updates tab without WS refetch
    el.hass = {
      ...initialHass,
      states: {
        ...initialHass.states,
        "sensor.live_vpd": { state: "1.28" },
      },
    };
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    expect(root.textContent).toContain("1.28 kPa");
    expect(historyCalls).toBe(callsBeforePushTick);

    // Combined seriesError + metaError -> clicking Retry sets _forceNextSeriesRefresh and recovers both
    seriesMode = "error";
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="temp"]')?.click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    expect(root.querySelector(".cc-series-error")?.textContent).toContain("Database timeout");

    failSubscribe = true;
    el.hass = makeHass("1.28", "de");
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    failSubscribe = false;
    seriesMode = "ok";
    const callsBeforeRetry = historyCalls;
    root.querySelector<HTMLButtonElement>(".cc-series-error .kc-retry-btn")?.click();
    await vi.advanceTimersByTimeAsync(20);
    pushCb?.({ ...basePayload, language: "de" });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    expect(historyCalls).toBeGreaterThan(callsBeforeRetry);
    expect(root.querySelector(".cc-series-error")).toBeNull();

    // hass = null cancels an in-flight deferred history fetch and clears active hover cleanly
    seriesMode = "deferred";
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="vpd"]')?.click();
    await el.updateComplete;
    expect(root.querySelector(".cc-chart-stage")?.classList.contains("is-stale")).toBe(true);
    el.hass = null;
    await el.updateComplete;
    expect(root.querySelector(".cc-chart-stage")?.classList.contains("is-stale")).toBe(false);
    resolveDeferredSeries?.({ "sensor.live_vpd": [{ s: "9.99", lu: nowMs / 1000 }] });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    expect(root.textContent).not.toContain("9.99");
  });

  it("skips series fetch when disconnected or without callWS, and resets range/metric on setConfig changes", async () => {
    const nowMs = Date.now();
    const wsCalls: Record<string, unknown>[] = [];
    const el = new KrautControlClimateChartCard();
    el.setConfig({
      growbox: "Cfg Tent",
      default_metric: "rh",
      default_range: "7d",
    });
    // Assigning hass while disconnected must not call history WS
    el.hass = {
      language: "en",
      states: {},
      callWS: undefined as unknown as HomeAssistant["callWS"],
    };
    expect(wsCalls).toHaveLength(0);

    // Mount with only temp sensor + callWS-less hass (via push subscription) -> _fetchSeries guards missing callWS
    let pushCb = null as ((payload: ClimateTargetsPayload) => void) | null;
    document.body.appendChild(el);
    el.hass = {
      language: "en",
      states: { "sensor.cfg_temp": { state: "24.0" } },
      connection: {
        subscribeMessage: async (cb) => {
          pushCb = cb as (payload: ClimateTargetsPayload) => void;
          return () => {
            pushCb = null;
          };
        },
      },
      callWS: undefined as unknown as HomeAssistant["callWS"],
    };
    await settle(el);
    pushCb?.({
      found: true,
      language: "en",
      entities: { temp: "sensor.cfg_temp" },
      live: { temp_c: 24.0 },
      targets: {
        vpd_kpa: null,
        day_temp_c: [23, 25],
        night_temp_c: null,
        rh_pct: null,
        hard_max_rh_pct: 65,
      },
    });
    await settle(el);
    expect(el.shadowRoot?.querySelector('[data-state="empty"]')).not.toBeNull();

    // Now attach working callWS and test removing default_range -> resets to 24h,
    // plus changing default_metric to unavailable metric clamps to available metric
    el.hass = createMockHass({
      states: { "sensor.cfg_temp": { state: "24.0" } },
      callWS: (msg) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/climate_targets") {
          return {
            found: true,
            language: "en",
            entities: { temp: "sensor.cfg_temp" },
            live: { temp_c: 24.0 },
            targets: {
              vpd_kpa: null,
              day_temp_c: [23, 25],
              night_temp_c: null,
              rh_pct: null,
              hard_max_rh_pct: 65,
            },
            server_now_utc: new Date(nowMs).toISOString(),
          } satisfies ClimateTargetsPayload;
        }
        return { "sensor.cfg_temp": [{ s: "24.0", lu: (nowMs - 60_000) / 1000 }] };
      },
    }).hass;
    await settle(el);

    // Changing only default_metric to unavailable "vpd" + removing default_range -> clamps to temp & resets range to 24h
    el.setConfig({ growbox: "Cfg Tent", default_metric: "vpd" });
    await settle(el);
    const root = el.shadowRoot!;
    expect(
      root.querySelector('button.cc-tab[data-metric="temp"]')?.getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      root.querySelector('button.cc-range-btn[data-range="24h"]')?.getAttribute("aria-pressed"),
    ).toBe("true");

    // Single-metric tablist ignores roving keyboard navigation cleanly
    const tablist = root.querySelector<HTMLElement>('[role="tablist"]');
    tablist?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle(el);
    expect(
      root.querySelector('button.cc-tab[data-metric="temp"]')?.getAttribute("aria-selected"),
    ).toBe("true");

    // Changing language + unavailable default_metric clamps metric before new meta resolves
    el.setConfig({ growbox: "Cfg Tent", default_metric: "rh", language: "de" });
    await settle(el);
    expect(root.querySelector("#cc-panel")?.getAttribute("aria-labelledby")).toBe("cc-tab-temp");
    el.remove();
  });
});

describe("climate-chart-card target summaries, auto-metric fallback, and prototype-safe diagnostics", () => {
  it("falls back from VPD to Temp when all target bands are null, and renders day-only/night-only/empty target summaries", async () => {
    const nowMs = Date.now();
    let activeTargets: ClimateTargetsPayload["targets"] = {
      vpd_kpa: null,
      day_temp_c: null,
      night_temp_c: null,
      rh_pct: null,
      hard_max_rh_pct: Number.NaN,
    };

    const el = await mountCard(KrautControlClimateChartCard, {
      config: { growbox: "Bands Tent" },
      hass: createMockHass({
        states: {
          "sensor.b_vpd": { state: "1.1" },
          "sensor.b_temp": { state: "24.0" },
          "sensor.b_rh": { state: "55.0" },
        },
        callWS: (msg) => {
          if (msg.type === "kraut_control/climate_targets") {
            return {
              found: true,
              language: "en",
              entities: {
                vpd: "sensor.b_vpd",
                temp: "sensor.b_temp",
                rh: "sensor.b_rh",
              },
              live: { vpd_kpa: 1.1, temp_c: 24.0, rh_pct: 55.0 },
              targets: activeTargets,
              server_now_utc: new Date(nowMs).toISOString(),
            } satisfies ClimateTargetsPayload;
          }
          return {
            "sensor.b_temp": [{ s: "24.0", lu: (nowMs - 60_000) / 1000 }],
            "sensor.b_rh": [{ s: "55.0", lu: (nowMs - 60_000) / 1000 }],
          };
        },
      }).hass,
    });

    const root = el.shadowRoot!;
    // No bands anywhere -> auto-selects temp instead of vpd
    expect(
      root.querySelector('button.cc-tab[data-metric="temp"]')?.getAttribute("aria-selected"),
    ).toBe("true");
    expect((root.querySelector(".cc-target-summary")?.textContent ?? "").trim()).toBe("");

    // Switch to RH with rh_pct: null in growbox -> empty target summary
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="rh"]')?.click();
    await settle(el);
    expect((root.querySelector(".cc-target-summary")?.textContent ?? "").trim()).toBe("");

    // Day-only temperature band renders "Day 23.0–25.0 °C"
    activeTargets = {
      vpd_kpa: null,
      day_temp_c: [23.0, 25.0],
      night_temp_c: null,
      rh_pct: null,
      hard_max_rh_pct: 65,
    };
    el.setConfig({ growbox: "Bands Tent 2", default_metric: "temp" });
    await settle(el);
    expect(root.querySelector(".cc-target-summary")?.textContent).toContain("Day 23.0–25.0 °C");

    // Night-only temperature band renders "Night 18.0–20.0 °C"
    activeTargets = {
      vpd_kpa: null,
      day_temp_c: null,
      night_temp_c: [18.0, 20.0],
      rh_pct: null,
      hard_max_rh_pct: 65,
    };
    el.setConfig({ growbox: "Bands Tent 3", default_metric: "temp" });
    await settle(el);
    expect(root.querySelector(".cc-target-summary")?.textContent).toContain("Night 18.0–20.0 °C");
  });

  it("guards room diagnostics and live/watch keys against prototype keys, unavailable states, -0, and partial fields", async () => {
    const nowMs = Date.now();
    let mode: "partial_abs" | "partial_dew_and_malformed" = "partial_abs";

    const el = await mountCard(KrautControlClimateChartCard, {
      config: { entity: "toString", scope: "lung_room", language: "en" },
      hass: createMockHass({
        states: {
          "sensor.r_temp": { state: "21.0" },
          "sensor.r_dp": { state: "unavailable" },
          "sensor.r_ah": { state: "not_a_number" },
          "sensor.r_delta": { state: 1.5 as unknown as string },
        },
        callWS: (msg) => {
          if (msg.type === "kraut_control/climate_targets") {
            if (mode === "partial_abs") {
              return {
                found: true,
                language: "en",
                scope: "lung_room",
                entities: { temp: "sensor.r_temp" },
                live: { temp_c: 21.0 },
                targets: {
                  vpd_kpa: null,
                  day_temp_c: [18, 24],
                  night_temp_c: [18, 24],
                  rh_pct: null,
                  hard_max_rh_pct: 65,
                },
                room_diagnostics: {
                  dew_point_c: 9.0,
                  dew_point_entity_id: "sensor.r_dp",
                  abs_humidity_g_m3: -0,
                  abs_humidity_entity_id: "sensor.r_ah",
                  moisture_deltas: null as unknown as [],
                },
                server_now_utc: new Date(nowMs).toISOString(),
              } satisfies ClimateTargetsPayload;
            }
            return {
              found: true,
              language: "en",
              scope: "lung_room",
              entities: { temp: "sensor.r_temp" },
              live: { temp_c: 21.0 },
              room_diagnostics: {
                dew_point_c: 10.5,
                dew_point_entity_id: "toString",
                abs_humidity_g_m3: null,
                abs_humidity_entity_id: "constructor",
                moisture_deltas: [
                  null as unknown as { growbox: string; delta_g_m3: number | null },
                  { growbox: "Tent Alpha", delta_g_m3: 0.8, entity_id: "sensor.r_delta" },
                ],
              },
              server_now_utc: new Date(nowMs).toISOString(),
            } satisfies ClimateTargetsPayload;
          }
          return { "sensor.r_temp": [{ s: "21.0", lu: (nowMs - 60_000) / 1000 }] };
        },
      }).hass,
    });

    const root = el.shadowRoot!;
    // sensor.r_dp is "unavailable" -> dew point chip suppressed despite fallback 9.0
    // sensor.r_ah is "not_a_number" -> falls back to normalized 0.0 (from -0)
    expect(root.querySelector('[data-diag="dew_point"]')).toBeNull();
    const ahChip = root.querySelector('[data-diag="abs_humidity"]');
    expect(ahChip?.textContent).toContain("0.0 g/m³");
    expect(ahChip?.textContent).not.toContain("-0");

    // Prototype entity IDs do not match Object.prototype; malformed null delta is skipped; non-string live state parsed
    mode = "partial_dew_and_malformed";
    el.setConfig({ entity: "constructor", scope: "lung_room", language: "en" });
    await settle(el);
    expect(root.querySelector('[data-diag="dew_point"]')?.textContent).toContain("10.5 °C");
    expect(root.querySelector('[data-diag="abs_humidity"]')).toBeNull();
    expect(root.querySelector('[data-diag="moisture_delta"]')?.textContent).toContain("+1.5 g/m³");
  });

  it("ignores Alt/Meta keyboard shortcuts during plot scrubbing and stops Escape propagation only when closing hover", async () => {
    const nowMs = Date.now();
    const el = await mountCard(KrautControlClimateChartCard, {
      config: { growbox: "Key Tent", default_metric: "temp" },
      hass: createMockHass({
        states: { "sensor.k_temp": { state: "24.5" } },
        callWS: (msg) => {
          if (msg.type === "kraut_control/climate_targets") {
            return {
              found: true,
              language: "en",
              entities: { temp: "sensor.k_temp" },
              live: { temp_c: 24.5 },
              server_now_utc: new Date(nowMs).toISOString(),
            } satisfies ClimateTargetsPayload;
          }
          return {
            "sensor.k_temp": [
              { s: "23.0", lu: (nowMs - 3_600_000) / 1000 },
              { s: "24.5", lu: (nowMs - 60_000) / 1000 },
            ],
          };
        },
      }).hass,
    });

    const root = el.shadowRoot!;
    const plotWrap = root.querySelector<HTMLElement>(".cc-plot-wrap")!;

    // Browser shortcut Alt+ArrowLeft is ignored without preventDefault
    const altEv = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    plotWrap.dispatchEvent(altEv);
    await settle(el);
    expect(altEv.defaultPrevented).toBe(false);
    expect(root.querySelector(".cc-tooltip")).toBeNull();

    // Escape when no hover is active propagates freely
    let bubbledEscapes = 0;
    root.addEventListener("keydown", (ev) => {
      if ((ev as KeyboardEvent).key === "Escape") bubbledEscapes += 1;
    });
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(bubbledEscapes).toBe(1);

    // Open hover with ArrowRight, then Escape stops propagation and closes hover
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle(el);
    expect(root.querySelector(".cc-tooltip")).not.toBeNull();
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(el);
    expect(bubbledEscapes).toBe(1);
    expect(root.querySelector(".cc-tooltip")).toBeNull();
  });
});
