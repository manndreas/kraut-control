import assert from "node:assert/strict";
import { test, vi } from "vitest";

import { buildClimatePlotModel } from "../src/cards/climate_chart/plot_model.ts";
import type { ClimateChartPoint, ClimateTargetsPayload, HomeAssistant } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlClimateChartCard,
  toEpochMs,
  parseHistorySeries,
  parseStatisticsSeries,
  downsampleSeries,
  resolveDarkIntervals,
  splitLightAndDarkSegments,
  isTimestampDark,
  computeYDomain,
  findNearestPointIndex,
  classifyMetricStatus,
  isRecorderUnavailableError,
} = await import("../src/cards/climate_chart/climate-chart-card.ts");

test("climate chart parsers handle compressed/uncompressed history, statistics, and downsampling", () => {
  assert.equal(toEpochMs(1_700_000_000), 1_700_000_000_000);
  assert.equal(toEpochMs(1_700_000_000_500), 1_700_000_000_500);
  assert.equal(toEpochMs("2026-06-01T12:00:00Z"), Date.parse("2026-06-01T12:00:00Z"));
  assert.equal(toEpochMs("1700000000"), 1_700_000_000_000);
  assert.equal(toEpochMs(""), null);
  assert.equal(toEpochMs(Number.NaN), null);

  // Mix of compressed (s/lu) and uncompressed (state/last_updated) + invalid entries
  const mixedHistory = {
    "sensor.tent_leaf_vpd": [
      { state: "1.10", last_updated: "2026-06-01T10:00:00Z" },
      { s: "unavailable", lu: 1_780_308_600 },
      { s: "unknown", lu: 1_780_309_000 },
      { s: "1.25", lu: Date.parse("2026-06-01T11:00:00Z") / 1000 },
      { s: "1.28", lc: Date.parse("2026-06-01T11:00:00Z") / 1000 }, // same ms -> replaces 1.25
      { s: "1.18", lu: Date.parse("2026-06-01T10:30:00Z") / 1000 }, // out-of-order -> sorted
    ],
  };
  const parsedHist = parseHistorySeries(mixedHistory, "sensor.tent_leaf_vpd");
  assert.equal(parsedHist.length, 3);
  assert.equal(parsedHist[0].v, 1.1);
  assert.equal(parsedHist[1].v, 1.18);
  assert.equal(parsedHist[2].v, 1.28);

  const statsPayload = {
    "sensor.tent_canopy_humidity": [
      {
        start: Date.parse("2026-06-01T00:00:00Z"),
        mean: 56.2,
        min: 52.0,
        max: 61.5,
      },
      {
        start: Date.parse("2026-06-01T01:00:00Z"),
        mean: null,
        state: 58.0,
      },
      {
        start: "2026-06-01T02:00:00Z",
        mean: null,
        state: null,
      },
    ],
  };
  const parsedStats = parseStatisticsSeries(statsPayload, "sensor.tent_canopy_humidity");
  assert.equal(parsedStats.length, 2);
  assert.equal(parsedStats[0].v, 56.2);
  assert.equal(parsedStats[0].min, 52.0);
  assert.equal(parsedStats[0].max, 61.5);
  assert.equal(parsedStats[1].v, 58.0);
  assert.equal(parsedStats[1].min, undefined);

  // 2880 points (24h @ 30s): downsampling must preserve spike peak (78.5) and valley (41.2)
  const baseT = Date.parse("2026-06-01T00:00:00Z");
  const dense: ClimateChartPoint[] = [];
  for (let i = 0; i < 2880; i++) {
    dense.push({
      t: baseT + i * 30_000,
      v: i === 1234 ? 78.5 : i === 2000 ? 41.2 : 55 + Math.sin(i / 80) * 3,
    });
  }
  const sampled = downsampleSeries(dense, 90);
  assert.ok(sampled.length <= 182);
  assert.ok(sampled.length >= 90);
  assert.equal(sampled[0].t, dense[0].t);
  assert.equal(sampled[sampled.length - 1].t, dense[dense.length - 1].t);
  assert.ok(
    sampled.some((p) => p.v === 78.5),
    "spike maximum must be preserved",
  );
  assert.ok(
    sampled.some((p) => p.v === 41.2),
    "valley minimum must be preserved",
  );
  for (let i = 1; i < sampled.length; i++) {
    assert.ok(sampled[i].t >= sampled[i - 1].t, "chronological order preserved");
  }
});

test("climate chart geometry handles dark intervals, day/night split, Y domains, and status classification", () => {
  const startMs = Date.parse("2026-06-01T00:00:00Z");
  const endMs = Date.parse("2026-06-02T00:00:00Z");

  const payloadWithServerIntervals: ClimateTargetsPayload = {
    found: true,
    language: "de",
    dark_intervals: [
      ["2026-05-31T22:00:00Z", "2026-06-01T06:00:00Z"],
      ["2026-06-01T18:00:00Z", "2026-06-02T06:00:00Z"],
    ],
  };
  const darks = resolveDarkIntervals(startMs, endMs, payloadWithServerIntervals);
  assert.equal(darks.length, 2);
  assert.equal(darks[0].startMs, startMs);
  assert.equal(darks[0].endMs, Date.parse("2026-06-01T06:00:00Z"));
  assert.equal(darks[1].startMs, Date.parse("2026-06-01T18:00:00Z"));
  assert.equal(darks[1].endMs, endMs);

  const segs = splitLightAndDarkSegments(startMs, endMs, darks);
  assert.deepEqual(
    segs.map((s) => s.isDark),
    [true, false, true],
  );
  assert.equal(isTimestampDark(Date.parse("2026-06-01T03:00:00Z"), darks), true);
  assert.equal(isTimestampDark(Date.parse("2026-06-01T12:00:00Z"), darks), false);

  const fallbackDarks = resolveDarkIntervals(startMs, endMs, {
    found: true,
    language: "en",
    photoperiod: {
      mode: "normal",
      is_lights_on: true,
      lights_on_minutes: 360, // 06:00 UTC
      hours_on: 12,
      tz_offset_minutes: 0,
    },
  });
  assert.ok(fallbackDarks.length >= 2);
  assert.equal(
    resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      photoperiod: {
        mode: "continuous_dark",
        is_lights_on: false,
        lights_on_minutes: 360,
        hours_on: 0,
      },
    }).length,
    1,
  );
  assert.equal(
    resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      photoperiod: {
        mode: "continuous_light",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 24,
      },
    }).length,
    0,
  );

  const targets = {
    vpd_kpa: [1.0, 1.35] as const,
    day_temp_c: [24.0, 26.0] as const,
    night_temp_c: [20.0, 22.0] as const,
    rh_pct: [45.0, 55.0] as const,
    hard_max_rh_pct: 65.0,
    akf_cap_active: true,
  };
  const rhDom = computeYDomain("rh", [{ t: startMs, v: 50 }], targets);
  assert.ok(rhDom.max >= 65, "RH domain includes hard_max_rh_pct");
  assert.ok(rhDom.min >= 0 && rhDom.max <= 100);

  const tempDom = computeYDomain("temp", [{ t: startMs, v: 24.5 }], targets);
  assert.ok(tempDom.min <= 20 && tempDom.max >= 26, "Temp domain covers both day & night bands");

  assert.equal(classifyMetricStatus(1.2, "vpd", targets, true), "in_range");
  assert.equal(classifyMetricStatus(1.5, "vpd", targets, true), "above");
  assert.equal(classifyMetricStatus(0.7, "vpd", targets, true), "below");
  assert.equal(classifyMetricStatus(21.0, "temp", targets, false), "in_range");
  assert.equal(classifyMetricStatus(21.0, "temp", targets, true), "below");
  assert.equal(classifyMetricStatus(null, "rh", targets, true), "neutral");

  const pts = [
    { t: 100, v: 1 },
    { t: 200, v: 2 },
    { t: 300, v: 3 },
  ];
  assert.equal(findNearestPointIndex(pts, 110), 0);
  assert.equal(findNearestPointIndex(pts, 210), 1);
  assert.equal(findNearestPointIndex(pts, 290), 2);
  assert.equal(findNearestPointIndex([], 100), -1);

  assert.equal(
    isRecorderUnavailableError({ code: "unknown_command", message: "Unknown command." }),
    true,
  );
  assert.equal(
    isRecorderUnavailableError({ code: "home_assistant_error", message: "DB busy" }),
    false,
  );
});

test("Lit Climate Chart card renders tabs with live values, day/night temp bands, RH ceiling, 7d stats & hover tooltip", async () => {
  assert.ok(customElements.get("kraut-control-climate-chart-card"));
  assert.ok((window.customCards ?? []).some((c) => c.type === "kraut-control-climate-chart-card"));
  assert.equal(
    KrautControlClimateChartCard.getStubConfig().type,
    "custom:kraut-control-climate-chart-card",
  );

  const nowMs = Date.now();
  const h = 3_600_000;
  const targetsPayload: ClimateTargetsPayload = {
    found: true,
    language: "de",
    entry_id: "e1",
    growbox: "Blütezelt",
    phase: "early_flower",
    phase_label: "Frühe Blüte",
    entities: {
      vpd: "sensor.blutezelt_leaf_vpd",
      temp: "sensor.blutezelt_canopy_temperature",
      rh: "sensor.blutezelt_canopy_humidity",
      status: "sensor.blutezelt_controller_status",
      phase: "select.blutezelt_growth_phase",
    },
    live: { vpd_kpa: 1.25, temp_c: 25.4, rh_pct: 54.0 },
    targets: {
      vpd_kpa: [1.1, 1.4],
      day_temp_c: [24.0, 26.0],
      night_temp_c: [19.0, 21.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 60.0,
      akf_cap_active: true,
    },
    photoperiod: {
      mode: "normal",
      is_lights_on: true,
      lights_on_minutes: 600,
      hours_on: 12,
      tz_offset_minutes: 60,
    },
    dark_intervals: [
      [new Date(nowMs - 18 * h).toISOString(), new Date(nowMs - 6 * h).toISOString()],
    ],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const wsCalls: Array<Record<string, unknown>> = [];
  const hass: HomeAssistant = {
    language: "de",
    states: {
      "sensor.blutezelt_leaf_vpd": { state: "1.25" },
      "sensor.blutezelt_canopy_temperature": { state: "25.4" },
      "sensor.blutezelt_canopy_humidity": { state: "54" },
      "sensor.blutezelt_controller_status": {
        state: "optimal",
        attributes: { is_lights_on: true },
      },
      "select.blutezelt_growth_phase": { state: "early_flower" },
    },
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/climate_targets") {
        return targetsPayload as T;
      }
      if (msg.type === "history/history_during_period") {
        const eid = (msg.entity_ids as string[])[0];
        if (eid === "sensor.blutezelt_canopy_temperature") {
          return {
            [eid]: [
              { s: "20.2", lu: (nowMs - 12 * h) / 1000 },
              { s: "25.0", lu: (nowMs - 3 * h) / 1000 },
              { s: "25.4", lu: (nowMs - 60_000) / 1000 },
            ],
          } as T;
        }
        if (eid === "sensor.blutezelt_canopy_humidity") {
          return {
            [eid]: [
              { s: "58.0", lu: (nowMs - 10 * h) / 1000 },
              { s: "54.0", lu: (nowMs - 60_000) / 1000 },
            ],
          } as T;
        }
        return {
          [eid]: [
            { s: "1.15", lu: (nowMs - 14 * h) / 1000 },
            { s: "1.25", lu: (nowMs - 60_000) / 1000 },
          ],
        } as T;
      }
      if (msg.type === "recorder/statistics_during_period") {
        const eid = (msg.statistic_ids as string[])[0];
        return {
          [eid]: [
            { start: nowMs - 48 * h, mean: 53.0, min: 48.0, max: 59.0 },
            { start: nowMs - 24 * h, mean: 55.0, min: 50.0, max: 61.0 },
            { start: nowMs - 2 * h, mean: 54.0, min: 51.0, max: 57.0 },
          ],
        } as T;
      }
      throw new Error(`Unexpected WS call: ${String(msg.type)}`);
    },
  };

  const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
    typeof KrautControlClimateChartCard
  >;
  document.body.appendChild(el);
  el.setConfig({ growbox: "Blütezelt", show_header: true });
  el.hass = hass;
  await settle(el);

  const root = el.shadowRoot!;
  const tabs = root.querySelectorAll("button.cc-tab");
  assert.equal(tabs.length, 3);
  assert.ok(root.textContent!.includes("Blatt-VPD"));
  assert.ok(root.textContent!.includes("1,25 kPa"));
  assert.ok(root.textContent!.includes("25,4 °C"));
  assert.ok(root.textContent!.includes("54\u00a0%"));
  assert.ok(root.querySelector("svg.cc-plot-svg"));
  assert.equal(root.querySelectorAll("rect.cc-dark-band").length, 1);
  assert.equal(root.querySelectorAll("rect.cc-target-band").length, 1);
  assert.ok(root.querySelector("path.cc-line"));
  assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Aktuelles Zielband"));

  const callsBeforeChurn = wsCalls.length;
  el.hass = {
    ...hass,
    states: {
      ...hass.states,
      "sensor.living_room_light": { state: "on" },
    },
  };
  await settle(el);
  assert.equal(wsCalls.length, callsBeforeChurn);

  // Live sensor update updates tab text immediately without extra WS fetches
  el.hass = {
    ...hass,
    states: {
      ...hass.states,
      "sensor.blutezelt_leaf_vpd": { state: "1.32" },
    },
  };
  await settle(el);
  assert.ok(root.textContent!.includes("1,32 kPa"));
  assert.equal(wsCalls.length, callsBeforeChurn);

  (root.querySelector('button.cc-tab[data-metric="temp"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(root.querySelector("rect.cc-target-band.is-day"));
  assert.ok(root.querySelector("rect.cc-target-band.is-night"));
  assert.ok(
    root.querySelector(".cc-legend")?.textContent?.includes("Aktuelles Zielband (Tag / Nacht)"),
  );

  const plotWrap = root.querySelector(".cc-plot-wrap") as HTMLElement;
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  const tt = root.querySelector(".cc-tooltip");
  assert.ok(tt);
  assert.ok(tt.textContent!.includes("Ziel:"));
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".cc-tooltip"), null);

  (root.querySelector('button.cc-tab[data-metric="rh"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(root.querySelector("line.cc-hard-max-line"));
  assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Schimmel- / AKF-Grenze"));

  (root.querySelector('button.cc-range-btn[data-range="7d"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(wsCalls.some((c) => c.type === "recorder/statistics_during_period"));
  assert.ok(root.querySelector("path.cc-minmax-area"));
  assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Min–Max-Spanne"));

  const histCallsBefore = wsCalls.filter((c) => c.type === "history/history_during_period").length;
  (root.querySelector('button.cc-range-btn[data-range="6h"]') as HTMLButtonElement).click();
  await settle(el);
  assert.equal(
    wsCalls.filter((c) => c.type === "history/history_during_period").length,
    histCallsBefore + 1,
  );

  el.remove();
});

test("Lit Climate Chart card degrades cleanly when recorder is unavailable, empty, or drying phase", async () => {
  const dryingMeta: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Dry Tent",
    phase: "drying",
    entities: {
      vpd: "sensor.dry_vpd",
      temp: "sensor.dry_temp",
      rh: "sensor.dry_rh",
    },
    live: { vpd_kpa: 0.9, temp_c: 19.0, rh_pct: 58.0 },
    targets: {
      vpd_kpa: null,
      day_temp_c: [18.0, 20.0],
      night_temp_c: [18.0, 20.0],
      rh_pct: [55.0, 60.0],
      hard_max_rh_pct: 62.0,
      akf_cap_active: false,
    },
    photoperiod: {
      mode: "continuous_dark",
      is_lights_on: false,
      lights_on_minutes: 360,
      hours_on: 0,
    },
  };

  let mode: "no_recorder" | "empty" = "no_recorder";
  const hass: HomeAssistant = {
    language: "en",
    states: {},
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      if (msg.type === "kraut_control/climate_targets") {
        return dryingMeta as T;
      }
      if (mode === "no_recorder") {
        throw { code: "unknown_command", message: "Unknown command." };
      }
      return {} as T;
    },
  };

  const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
    typeof KrautControlClimateChartCard
  >;
  document.body.appendChild(el);
  el.setConfig({ growbox: "Dry Tent", show_header: false });
  el.hass = hass;
  await settle(el);

  const root = el.shadowRoot!;
  // Drying has no VPD band -> automatically selects Temp tab
  const tempTab = root.querySelector('button.cc-tab[data-metric="temp"]');
  assert.equal(tempTab?.getAttribute("aria-selected"), "true");
  assert.ok(root.querySelector('[data-state="recorder-unavailable"]'));
  assert.ok(root.textContent!.includes("Recorder"));

  mode = "empty";
  (root.querySelector('button.cc-tab[data-metric="rh"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(root.querySelector('[data-state="empty"]'));
  assert.ok(root.textContent!.includes("No history data"));

  el.remove();
});

test("Lit Climate Chart card supports pointer scrubbing, keyboard bounds, 7d range tooltip, and config/layout APIs", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const targetsPayload: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Scrub Tent",
    entities: {
      vpd: "sensor.scrub_vpd",
      temp: "sensor.scrub_temp",
      rh: "sensor.scrub_rh",
    },
    live: { vpd_kpa: 1.15, temp_c: 24.5, rh_pct: 52.0 },
    targets: {
      vpd_kpa: [0.9, 1.3],
      day_temp_c: [23.0, 25.0],
      night_temp_c: [19.0, 21.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 62.0,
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
      [new Date(nowMs - 48 * h).toISOString(), new Date(nowMs - 36 * h).toISOString()],
    ],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const wsMsgs: Array<Record<string, unknown>> = [];
  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.scrub_vpd": { state: "unavailable" },
      "sensor.scrub_temp": { state: "24.5" },
      "sensor.scrub_rh": { state: "52.0" },
    },
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      wsMsgs.push(msg);
      if (msg.type === "kraut_control/climate_targets") {
        return targetsPayload as T;
      }
      if (msg.type === "recorder/statistics_during_period") {
        const eid = (msg.statistic_ids as string[])[0];
        return {
          [eid]: [
            { start: nowMs - 42 * h, mean: 48.0, min: 45.0, max: 52.0 },
            { start: nowMs - 20 * h, mean: 53.0, min: 49.0, max: 57.0 },
            { start: nowMs - 2000, mean: 52.0, min: 50.0, max: 54.0 },
          ],
        } as T;
      }
      return {
        [(msg.entity_ids as string[])[0]]: [
          { s: "20.0", lu: (nowMs - 5 * h) / 1000 },
          { s: "24.5", lu: (nowMs - 5000) / 1000 },
        ],
      } as T;
    },
  };

  const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
    typeof KrautControlClimateChartCard
  >;
  document.body.appendChild(el);
  try {
    assert.equal(el.hass, null);
    assert.equal(el.getCardSize(), 7);
    assert.deepEqual(el.getGridOptions(), { columns: "full", rows: "auto" });

    el.hass = { language: "en", states: {} } as unknown as HomeAssistant;
    el.hass = null;

    el.setConfig({
      entity: "sensor.scrub_status",
      default_metric: "rh",
      default_range: "7d",
      show_header: true,
    });
    el.hass = hass;
    await settle(el);

    assert.equal(el.hass, hass);
    const metaCall = wsMsgs.find((m) => m.type === "kraut_control/climate_targets")!;
    assert.equal(metaCall.entity_id, "sensor.scrub_status");

    const root = el.shadowRoot!;
    // Unavailable live VPD sensor honestly renders "Unavailable" instead of stale meta.live (1.15)
    assert.ok(root.textContent!.includes("Unavailable"));
    assert.ok(!root.textContent!.includes("1.15 kPa"));
    assert.ok(root.querySelector(".cc-bullet"));
    assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Mold ceiling"));

    const wsCountBeforeNoop = wsMsgs.length;
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="rh"]')!.click();
    root.querySelector<HTMLButtonElement>('button.cc-range-btn[data-range="7d"]')!.click();
    await settle(el);
    assert.equal(wsMsgs.length, wsCountBeforeNoop);

    const plotWrap = root.querySelector<HTMLElement>(".cc-plot-wrap")!;
    let rectWidth = 400;
    plotWrap.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: rectWidth,
        height: 180,
        right: rectWidth,
        bottom: 180,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    rectWidth = 0;
    plotWrap.dispatchEvent(new MouseEvent("pointermove", { clientX: 50, bubbles: true }));
    await settle(el);
    assert.equal(root.querySelector(".cc-tooltip"), null);

    // Hovering on the right half (clientX=300/400) flips tooltip to the left edge (left: 8px)
    rectWidth = 400;
    plotWrap.dispatchEvent(new MouseEvent("pointermove", { clientX: 300, bubbles: true }));
    await settle(el);
    const tt1 = root.querySelector<HTMLElement>(".cc-tooltip")!;
    assert.ok(tt1);
    assert.ok(tt1.getAttribute("style")?.includes("left: 8px"));
    assert.ok(tt1.textContent!.includes("Range:"));

    plotWrap.dispatchEvent(new MouseEvent("pointerdown", { clientX: 50, bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));

    plotWrap.dispatchEvent(new Event("pointerleave", { bubbles: true }));
    await settle(el);
    assert.equal(root.querySelector(".cc-tooltip"), null);

    plotWrap.dispatchEvent(new MouseEvent("pointerdown", { clientX: 380, bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));
    plotWrap.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    await settle(el);
    assert.equal(root.querySelector(".cc-tooltip"), null);

    // ArrowLeft, Shift+ArrowLeft/Right, Home, and End scrub smoothly; unrelated keys keep tooltip open
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));
    plotWrap.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }),
    );
    await settle(el);
    plotWrap.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }),
    );
    await settle(el);
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));

    el.setConfig({ default_metric: "temp", default_range: "6h", show_header: false });
    await settle(el);
    assert.equal(
      root.querySelector('button.cc-tab[data-metric="temp"]')?.getAttribute("aria-selected"),
      "true",
    );
  } finally {
    el.remove();
  }
});

test("Lit Climate Chart card handles errors, not-found, no-sensors, partial entities, null targets, stale fetches, and periodic refresh", async () => {
  vi.useFakeTimers();
  try {
    let mode:
      | "meta_error"
      | "not_found_custom"
      | "not_found_default"
      | "no_sensors"
      | "rh_only_no_targets"
      | "series_error" = "meta_error";
    let seriesCalls = 0;

    const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
      typeof KrautControlClimateChartCard
    >;
    document.body.appendChild(el);

    const makeHass = (): HomeAssistant => ({
      language: "en",
      states: {},
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/climate_targets") {
          if (mode === "meta_error") {
            throw { code: "home_assistant_error", message: "Targets unavailable" };
          }
          if (mode === "not_found_custom") {
            return { found: false, language: "en", empty_message: "No tent configured." } as T;
          }
          if (mode === "not_found_default") {
            return { found: false, language: "en" } as T;
          }
          if (mode === "no_sensors") {
            return { found: true, language: "en", entities: {} } as T;
          }
          if (mode === "rh_only_no_targets") {
            return {
              found: true,
              language: "en",
              entities: { rh: "sensor.only_rh" },
              targets: null,
            } as T;
          }
          return {
            found: true,
            language: "en",
            entities: { vpd: "sensor.vpd" },
            targets: {
              vpd_kpa: null,
              day_temp_c: [24, 24],
              night_temp_c: [24, 24],
              rh_pct: [50, 50],
              hard_max_rh_pct: 65,
              akf_cap_active: false,
            },
          } as T;
        }
        seriesCalls += 1;
        if (mode === "series_error") {
          throw { code: "home_assistant_error", message: "Database timeout" };
        }
        const now = Date.now();
        return {
          "sensor.only_rh": [
            { s: "50", lu: (now - 3600_000) / 1000 },
            { s: "51", lu: (now - 60_000) / 1000 },
          ],
        } as T;
      },
    });

    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("Loading climate history"));

    el.setConfig(undefined as unknown as Record<string, never>);
    el.hass = makeHass();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(
      el.shadowRoot!.querySelector(".cc-error")?.textContent?.includes("Targets unavailable"),
    );

    mode = "not_found_custom";
    el.setConfig({});
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("No tent configured."));

    mode = "not_found_default";
    el.setConfig({});
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("No growbox found."));

    // Periodic timer does NOT fetch series when meta.found is false
    const callsBeforeInactiveTimer = seriesCalls;
    await vi.advanceTimersByTimeAsync(300_000);
    assert.equal(seriesCalls, callsBeforeInactiveTimer);

    mode = "no_sensors";
    el.setConfig({});
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("No canopy climate sensors configured."));

    // Only RH sensor available + targets: null -> auto-switches metric from vpd to rh
    mode = "rh_only_no_targets";
    el.setConfig({ default_metric: "vpd" });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(
      el
        .shadowRoot!.querySelector('button.cc-tab[data-metric="rh"]')
        ?.getAttribute("aria-selected"),
      "true",
    );
    assert.equal(el.shadowRoot!.querySelector(".cc-target-summary")?.textContent, "");
    const plotWrap = el.shadowRoot!.querySelector<HTMLElement>(".cc-plot-wrap")!;
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.querySelector(".cc-tooltip"));
    assert.ok(!el.shadowRoot!.querySelector(".cc-tooltip")!.textContent!.includes("Target:"));

    // Periodic refresh (5 min) refreshes series when meta.found is true
    const callsBeforeTimer = seriesCalls;
    await vi.advanceTimersByTimeAsync(300_000);
    assert.equal(seriesCalls, callsBeforeTimer + 1);

    // Language change refreshes meta only, reusing cached series for the same entity & range
    const callsBeforeMetaOnly = seriesCalls;
    el.hass = { ...makeHass(), language: "de" };
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(seriesCalls, callsBeforeMetaOnly);

    mode = "series_error";
    el.setConfig({ default_metric: "vpd" });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.querySelector(".cc-error")?.textContent?.includes("Database timeout"));

    // Stale meta & series sequence guards (resolve + reject)
    let resolveMeta1!: (v: unknown) => void;
    let rejectMeta2!: (e: unknown) => void;
    let resolveSeries1!: (v: unknown) => void;
    let rejectSeries2!: (e: unknown) => void;
    let metaN = 0;
    let seriesN = 0;
    const el2 = document.createElement("kraut-control-climate-chart-card") as InstanceType<
      typeof KrautControlClimateChartCard
    >;
    document.body.appendChild(el2);
    el2.hass = {
      language: "en",
      states: {},
      callWS: <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/climate_targets") {
          metaN += 1;
          if (metaN === 1) {
            return new Promise<T>((r) => {
              resolveMeta1 = r as (v: unknown) => void;
            });
          }
          if (metaN === 2) {
            return new Promise<T>((_r, rej) => {
              rejectMeta2 = rej;
            });
          }
          return Promise.resolve({
            found: true,
            language: "en",
            entities: { vpd: "sensor.vpd", temp: "sensor.temp" },
            targets: {
              vpd_kpa: [1, 1.2],
              day_temp_c: [24, 24],
              night_temp_c: [24, 24],
              rh_pct: [50, 50],
              hard_max_rh_pct: 65,
              akf_cap_active: false,
            },
          } as T);
        }
        seriesN += 1;
        if (seriesN === 1) {
          return new Promise<T>((r) => {
            resolveSeries1 = r as (v: unknown) => void;
          });
        }
        if (seriesN === 2) {
          return new Promise<T>((_r, rej) => {
            rejectSeries2 = rej;
          });
        }
        return Promise.resolve(
          msg.type === "recorder/statistics_during_period"
            ? {
                "sensor.temp": [{ start: Date.now() - 60_000, mean: 24, min: 23, max: 25 }],
              }
            : {
                "sensor.temp": [{ s: "24", lu: (Date.now() - 60_000) / 1000 }],
              },
        ) as Promise<T>;
      },
    };
    el2.setConfig({ growbox: "G2" });
    el2.setConfig({ growbox: "G3" });
    resolveMeta1({ found: false, language: "en", empty_message: "STALE" });
    rejectMeta2(new Error("STALE META"));
    await vi.advanceTimersByTimeAsync(20);
    await el2.updateComplete;
    // Series #1 is pending; switching 7d -> temp supersedes #1 and #2 so both settle stale
    assert.ok(el2.shadowRoot!.querySelector('[data-state="loading"]'));
    el2
      .shadowRoot!.querySelector<HTMLButtonElement>('button.cc-range-btn[data-range="7d"]')!
      .click();
    el2.shadowRoot!.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="temp"]')!.click();
    resolveSeries1({ "sensor.vpd": [] });
    rejectSeries2(new Error("STALE SERIES"));
    await vi.advanceTimersByTimeAsync(20);
    await el2.updateComplete;
    assert.ok(el2.shadowRoot!.querySelector("svg.cc-plot-svg"));

    el.remove();
    el2.remove();
  } finally {
    vi.useRealTimers();
  }
});

test("Lit Climate Chart card prevents cross-metric flash, clears tooltip on blur, formats 2.5 ticks, and guards disconnect/hidden", async () => {
  vi.useFakeTimers();
  try {
    const nowMs = Date.parse("2026-06-14T12:00:00Z");
    vi.setSystemTime(nowMs);
    let metaCalls = 0;
    let resolveTempSeries!: (val: unknown) => void;

    const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
      typeof KrautControlClimateChartCard
    >;
    document.body.appendChild(el);

    el.setConfig({ language: "de" });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("Lade Klimaverlauf"));

    el.hass = {
      language: "de",
      states: {
        "sensor.vpd": { state: "1.15" },
        "sensor.temp": { state: "24.5" },
      },
      callWS: <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/climate_targets") {
          metaCalls += 1;
          return Promise.resolve({
            found: true,
            language: "de",
            entities: { vpd: "sensor.vpd", temp: "sensor.temp" },
            live: { vpd_kpa: 1.15, temp_c: 24.5 },
            targets: {
              vpd_kpa: [0.9, 1.3],
              day_temp_c: [23.0, 26.0],
              night_temp_c: [18.5, 21.0],
              rh_pct: [45, 55],
              hard_max_rh_pct: 65,
            },
            photoperiod: {
              mode: "normal",
              is_lights_on: true,
              lights_on_minutes: 360,
              hours_on: 12,
              tz_offset_minutes: 0,
            },
            server_now_utc: new Date(Date.now()).toISOString(),
            dark_intervals: [],
          } as T);
        }
        const eid = (msg.entity_ids as string[])[0];
        if (eid === "sensor.temp") {
          return new Promise<T>((r) => {
            resolveTempSeries = r as (val: unknown) => void;
          });
        }
        return Promise.resolve({
          "sensor.vpd": [
            { s: "1.10", lu: (nowMs - 3_600_000) / 1000 },
            { s: "1.15", lu: (nowMs - 60_000) / 1000 },
          ],
        } as T);
      },
    };
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(metaCalls, 1);

    const root = el.shadowRoot!;
    assert.ok(root.querySelector('[role="tablist"]')?.getAttribute("aria-label"));
    assert.ok(root.querySelector('[role="group"]')?.getAttribute("aria-label"));

    const plotWrap = root.querySelector<HTMLElement>(".cc-plot-wrap")!;
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await el.updateComplete;
    const srLive = root.querySelector<HTMLElement>('[data-sr-live="true"]')!;
    assert.equal(srLive.getAttribute("role"), "status");
    assert.equal(srLive.getAttribute("aria-live"), "polite");
    assert.ok(srLive.textContent!.includes("kPa"));
    assert.equal(plotWrap.contains(srLive), false);
    assert.equal(root.querySelector(".cc-tooltip")?.getAttribute("role"), null);
    plotWrap.dispatchEvent(new Event("blur"));
    await el.updateComplete;
    assert.equal(root.querySelector(".cc-tooltip"), null);
    assert.equal(srLive.textContent?.trim(), "");

    // Switching VPD -> Temp keeps old VPD series dimmed (stale-while-revalidate)
    // with its VPD Y-axis intact so VPD values never flash on a °C axis and height never shifts.
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="temp"]')!.click();
    await el.updateComplete;
    const stage = root.querySelector(".cc-chart-stage");
    assert.ok(stage?.classList.contains("is-stale"));
    assert.equal(stage?.getAttribute("aria-busy"), "true");
    assert.ok(root.querySelector("svg.cc-plot-svg"));
    assert.equal(root.querySelector('[data-state="loading"]'), null);

    resolveTempSeries({
      "sensor.temp": [
        { s: "18.5", lu: (nowMs - 3_600_000) / 1000 },
        { s: "26.0", lu: (nowMs - 60_000) / 1000 },
      ],
    });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    // Temp ticks with 2.5 step preserve fractional tick labels (German comma)
    const yTicksText = Array.from(root.querySelectorAll(".cc-y-tick")).map((n) =>
      (n.textContent || "").trim(),
    );
    assert.ok(yTicksText.some((t) => t.includes(",5")));

    // Periodic 5-min timer skips while document.hidden is true
    const hiddenDesc = Object.getOwnPropertyDescriptor(document, "hidden");
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    await vi.advanceTimersByTimeAsync(300_000);
    assert.equal(metaCalls, 1);
    if (hiddenDesc) {
      Object.defineProperty(document, "hidden", hiddenDesc);
    } else {
      Object.defineProperty(document, "hidden", { value: false, configurable: true });
    }

    // Periodic 5-min timer refreshes BOTH meta (dark_intervals) and series when visible
    await vi.advanceTimersByTimeAsync(300_000);
    assert.equal(metaCalls, 2);

    // Disconnect cancels in-flight series fetch without mutating DOM
    el.remove();
    resolveTempSeries({ "sensor.temp": [{ s: "99.0", lu: nowMs / 1000 }] });
    await vi.advanceTimersByTimeAsync(20);
  } finally {
    vi.useRealTimers();
  }
});

test("Lit Climate Chart card supports WS push subscriptions, Retry recovery, more-info drill-downs, and Tier-1 alerts", async () => {
  vi.useFakeTimers();
  try {
    const nowMs = Date.parse("2026-06-15T12:00:00Z");
    vi.setSystemTime(nowMs);

    let pushCb = null as ((payload: ClimateTargetsPayload) => void) | null;
    let shouldFailSubscribe = true;
    let shouldFailSeries = false;
    let fallbackMetaCalls = 0;
    let seriesCalls = 0;

    const basePayload: ClimateTargetsPayload = {
      found: true,
      language: "de",
      entry_id: "e-push",
      growbox: "Blütezelt",
      phase: "early_flower",
      phase_label: "Frühe Blüte",
      entities: {
        vpd: "sensor.push_vpd",
        temp: "sensor.push_temp",
        rh: "sensor.push_rh",
        phase: "select.push_phase",
      },
      live: { vpd_kpa: 1.22, temp_c: 25.0, rh_pct: 64.0 },
      targets: {
        vpd_kpa: [1.0, 1.35],
        day_temp_c: [24.0, 26.0],
        night_temp_c: [19.0, 21.0],
        rh_pct: [45.0, 55.0],
        hard_max_rh_pct: 60.0,
        akf_cap_active: true,
      },
      photoperiod: {
        mode: "normal",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 12,
        tz_offset_minutes: 60,
      },
      server_now_utc: new Date(nowMs).toISOString(),
    };

    const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
      typeof KrautControlClimateChartCard
    >;
    document.body.appendChild(el);
    el.setConfig({ growbox: "Blütezelt", show_header: true });

    const moreInfoEvents: string[] = [];
    el.addEventListener("hass-more-info", (ev) => {
      moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    });

    const makePushHass = (): HomeAssistant => ({
      language: "de",
      states: {
        "sensor.push_vpd": { state: "unavailable" },
        "sensor.push_temp": { state: "25.0" },
        "sensor.push_rh": { state: "64.0" },
      },
      connection: {
        subscribeMessage: async <T>(
          cb: (event: T) => void,
          msg: Record<string, unknown>,
        ): Promise<() => void> => {
          assert.equal(msg.type, "kraut_control/subscribe_climate_targets");
          if (shouldFailSubscribe) {
            throw new Error("subscribe unavailable");
          }
          pushCb = cb as unknown as (payload: ClimateTargetsPayload) => void;
          return () => {
            pushCb = null;
          };
        },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/climate_targets") {
          fallbackMetaCalls += 1;
          if (shouldFailSubscribe) {
            throw new Error("Meta WS failed");
          }
          return basePayload as T;
        }
        if (shouldFailSeries) {
          throw new Error("Database busy");
        }
        seriesCalls += 1;
        const eid = (msg.entity_ids as string[])[0];
        return {
          [eid]: [
            { s: "1.10", lu: (nowMs - 3_600_000) / 1000 },
            { s: "1.22", lu: (nowMs - 60_000) / 1000 },
          ],
        } as T;
      },
    });

    // 1) Initial subscription + fallback both fail -> renders Retry error box
    el.hass = makePushHass();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    const root = el.shadowRoot!;
    assert.ok(root.querySelector(".kc-error-box")?.textContent?.includes("Meta WS failed"));

    // 2) Clicking Retry recovers and establishes live push subscription
    shouldFailSubscribe = false;
    root.querySelector<HTMLButtonElement>(".kc-retry-btn")!.click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(pushCb !== null);
    // While awaiting initial push event, pulsing card skeleton renders
    assert.ok(root.querySelector(".kc-skeleton"));

    pushCb!(basePayload);
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    // Both Tier-1 alerts render: VPD sensor unavailable + RH (64 %) > AKF ceiling (60 %)
    const alerts = root.querySelectorAll(".cc-alert-banner");
    assert.equal(alerts.length, 2);
    assert.ok(alerts[0].classList.contains("is-warn"));
    assert.ok(alerts[1].classList.contains("is-danger"));

    // Clickable phase badge & toolbar sensor more-info button dispatch hass-more-info
    root.querySelector<HTMLButtonElement>(".cc-phase-btn")!.click();
    root.querySelector<HTMLButtonElement>(".cc-more-info-btn")!.click();
    assert.deepEqual(moreInfoEvents, ["select.push_phase", "sensor.push_vpd"]);

    // Non-AKF ceiling alert wording & static phase badge when phase entity is absent
    pushCb!({
      ...basePayload,
      entities: { ...basePayload.entities, phase: null },
      targets: { ...basePayload.targets!, akf_cap_active: false },
    });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(root.querySelector(".cc-phase-badge"));
    assert.ok(root.querySelector(".cc-alert-banner.is-danger")?.textContent?.includes("60\u00a0%"));

    // suppress_mold_alert_banner hides the redundant red ceiling banner while keeping RH KPI status
    el.setConfig({
      growbox: "Tent 1",
      default_metric: "vpd",
      default_range: "24h",
      suppress_mold_alert_banner: true,
    });
    pushCb!({
      ...basePayload,
      entities: { ...basePayload.entities, phase: null },
      targets: { ...basePayload.targets!, akf_cap_active: false },
    });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(root.querySelector(".cc-alert-banner.is-danger"), null);
    assert.ok(root.querySelector('.cc-tab[data-metric="rh"] .cc-status-ind.is-above_ceiling'));

    // Series failure renders inline Retry button and recovers on click
    shouldFailSeries = true;
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="temp"]')!.click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(root.querySelector(".cc-series-error")?.textContent?.includes("Database busy"));

    shouldFailSeries = false;
    root.querySelector<HTMLButtonElement>(".cc-series-error .kc-retry-btn")!.click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(root.querySelector(".cc-series-error"), null);
    assert.ok(root.querySelector("svg.cc-plot-svg"));

    // 5-minute periodic refresh only re-queries Recorder series when push is active (no redundant climate_targets call)
    const callsBeforeTimer = fallbackMetaCalls;
    const seriesBeforeTimer = seriesCalls;
    await vi.advanceTimersByTimeAsync(300_000);
    assert.equal(fallbackMetaCalls, callsBeforeTimer);
    assert.equal(seriesCalls, seriesBeforeTimer + 1);

    el.remove();
  } finally {
    vi.useRealTimers();
  }
});

test("Lit Climate Chart card renders control-probe spread band, Sensors toggle overlay, and stratification chip", async () => {
  const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
    typeof KrautControlClimateChartCard
  >;
  document.body.appendChild(el);
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const payload: ClimateTargetsPayload = {
      found: true,
      language: "en",
      entry_id: "e1",
      growbox: "Multi-Probe Tent",
      phase: "early_flower",
      phase_label: "Early Flower",
      entities: {
        vpd: "sensor.tent_vpd",
        temp: "sensor.tent_temp",
        rh: "sensor.tent_rh",
      },
      live: { vpd_kpa: 1.1, temp_c: 24.5, rh_pct: 55.0 },
      targets: {
        vpd_kpa: [1.0, 1.3],
        day_temp_c: [23.0, 26.0],
        night_temp_c: [19.0, 22.0],
        rh_pct: [45.0, 55.0],
        hard_max_rh_pct: 65.0,
      },
      photoperiod: {
        mode: "normal",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 12,
      },
      dark_intervals: [],
      probes: [
        {
          entity_id: "sensor.probe_canopy_t",
          name: "Canopy Probe",
          metric: "temp",
          placement: "canopy",
          placement_label: "Canopy",
          is_control: true,
          value: 26.5,
        },
        {
          entity_id: "sensor.probe_lower_t",
          name: "Lower Probe",
          metric: "temp",
          placement: "lower",
          placement_label: "Lower",
          is_control: true,
          value: 22.8,
        },
        {
          entity_id: "sensor.probe_mon_t",
          name: "Shelf Monitor",
          metric: "temp",
          placement: "monitor_only",
          placement_label: "Monitor only",
          is_control: false,
          value: 29.0,
        },
      ],
      stratification: {
        temp_delta_c: 3.7,
        temp_top_c: 26.5,
        temp_bottom_c: 22.8,
        rh_delta_pct: -8.0,
        rh_top_pct: 50.0,
        rh_bottom_pct: 58.0,
        is_stratified: true,
      },
      server_now_utc: new Date(nowSec * 1000).toISOString(),
    };

    const fetchedBatches: string[][] = [];
    el.setConfig({ growbox: "Multi-Probe Tent", default_metric: "temp", default_range: "24h" });
    el.hass = {
      language: "en",
      states: {
        "sensor.tent_vpd": { state: "1.1" },
        "sensor.tent_temp": { state: "24.5" },
        "sensor.tent_rh": { state: "55.0" },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/climate_targets") {
          return payload as unknown as T;
        }
        if (msg.type === "history/history_during_period") {
          fetchedBatches.push(msg.entity_ids as string[]);
          return {
            "sensor.tent_temp": [
              { s: "24.2", lu: nowSec - 7200 },
              { s: "24.5", lu: nowSec - 3600 },
              { s: "24.6", lu: nowSec - 60 },
            ],
            "sensor.tent_rh": [
              { s: "52.0", lu: nowSec - 7200 },
              { s: "55.0", lu: nowSec - 60 },
            ],
            "sensor.probe_canopy_t": [
              { s: "26.2", lu: nowSec - 7200 },
              { s: "26.5", lu: nowSec - 60 },
            ],
            "sensor.probe_lower_t": [
              { s: "22.5", lu: nowSec - 7200 },
              { s: "22.8", lu: nowSec - 60 },
            ],
            "sensor.probe_mon_t": [
              { s: "28.8", lu: nowSec - 7200 },
              { s: "29.0", lu: nowSec - 60 },
            ],
          } as unknown as T;
        }
        return {} as unknown as T;
      },
    };
    await new Promise((r) => setTimeout(r, 20));
    await el.updateComplete;

    const root = el.shadowRoot!;
    // Single batch history fetch included fused + all 3 probes
    assert.deepEqual(fetchedBatches[0], [
      "sensor.tent_temp",
      "sensor.probe_canopy_t",
      "sensor.probe_lower_t",
      "sensor.probe_mon_t",
    ]);

    // Subtle control-probe spread band rendered; probe lines stay hidden until toggled
    assert.ok(root.querySelector("path.cc-spread-band"));
    assert.equal(root.querySelectorAll("path.cc-probe-line").length, 0);

    // Stratification chip highlighted as warning
    const stratChip = root.querySelector('.cc-strat-chip.is-warn[data-stratified="true"]');
    assert.ok(stratChip);
    assert.ok(stratChip.textContent?.includes("3.7"));

    // Toggle "Sensors" ON -> renders all 3 probe lines + probe key + hover probe readings
    const toggleBtn = root.querySelector<HTMLButtonElement>('[data-action="toggle-sensors"]')!;
    assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
    toggleBtn.click();
    await el.updateComplete;

    assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");
    assert.equal(root.querySelectorAll("path.cc-probe-line").length, 3);
    assert.equal(root.querySelectorAll(".cc-probe-key-item").length, 3);

    // Keyboard hover renders per-probe breakdown inside tooltip and announces via external live region
    const plotWrap = root.querySelector<HTMLElement>(".cc-plot-wrap")!;
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await el.updateComplete;
    assert.equal(root.querySelectorAll(".cc-tt-probe-row").length, 3);
    const srLive = root.querySelector<HTMLElement>('[data-sr-live="true"]')!;
    assert.equal(srLive.getAttribute("role"), "status");
    assert.equal(srLive.getAttribute("aria-live"), "polite");
    assert.ok(srLive.textContent!.includes("°C"));
    assert.equal(plotWrap.contains(srLive), false);

    // Pointer scrubbing must NOT populate the screen-reader live region to avoid flooding SR users
    plotWrap.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 400,
        width: 400,
        height: 160,
        top: 0,
        bottom: 160,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    plotWrap.dispatchEvent(new PointerEvent("pointermove", { clientX: 200, bubbles: true }));
    await el.updateComplete;
    const ptrTooltip = root.querySelector<HTMLElement>(".cc-tooltip")!;
    assert.equal(ptrTooltip.getAttribute("aria-live"), null);
    assert.equal(ptrTooltip.getAttribute("role"), null);
    assert.equal(srLive.textContent?.trim(), "");

    // Switching to the RH tab updates the stratification chip primary label to ΔRH
    const rhTab = root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="rh"]')!;
    rhTab.click();
    await new Promise((r) => setTimeout(r, 20));
    await el.updateComplete;
    const rhStratChip = root.querySelector('.cc-strat-chip.is-warn[data-stratified="true"]');
    assert.ok(rhStratChip);
    assert.ok(rhStratChip.textContent?.includes("8%"));
  } finally {
    el.remove();
  }
});

test("buildClimatePlotModel computes paths, ticks, spread band, and hover cleanly", () => {
  const nowMs = Date.parse("2026-06-15T12:00:00Z");
  const h = 3_600_000;
  const meta: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e_pm",
    growbox: "Plot Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: { temp: "sensor.canopy_t", rh: "sensor.canopy_rh" },
    live: { vpd_kpa: null, temp_c: 24.5, rh_pct: 55.0 },
    targets: {
      vpd_kpa: [1.0, 1.3],
      day_temp_c: [23.0, 26.0],
      night_temp_c: [19.0, 21.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 60.0,
    },
    photoperiod: { mode: "normal", is_lights_on: true, lights_on_minutes: 360, hours_on: 12 },
    dark_intervals: [
      [new Date(nowMs - 6 * h).toISOString(), new Date(nowMs - 3 * h).toISOString()],
    ],
    server_now_utc: new Date(nowMs).toISOString(),
  };
  const points: ClimateChartPoint[] = [
    { t: nowMs - 5 * h, v: 20.0, min: 19.5, max: 20.5 },
    { t: nowMs - 2 * h, v: 24.5, min: 23.8, max: 25.0 },
    { t: nowMs - 60_000, v: 25.0, min: 24.5, max: 25.5 },
  ];
  const probes = [
    {
      entity_id: "sensor.canopy_t",
      name: "Canopy",
      metric: "temp" as const,
      placement: "canopy" as const,
      placement_label: "Canopy",
      is_control: true,
      value: 25.0,
    },
    {
      entity_id: "sensor.lower_t",
      name: "Lower",
      metric: "temp" as const,
      placement: "lower" as const,
      placement_label: "Lower",
      is_control: true,
      value: 22.5,
    },
  ];
  const model = buildClimatePlotModel({
    meta,
    points,
    plotMetric: "temp",
    plotRange: "7d",
    startMs: nowMs - 6 * h,
    endMs: nowMs,
    lang: "en",
    plotProbes: probes,
    probeSeries: {
      "sensor.canopy_t": points,
      "sensor.lower_t": points.map((p) => ({ t: p.t, v: p.v - 2.0 })),
    },
    showSensors: true,
    isStale: false,
    hoverIdx: 0,
  });

  assert.ok(model.linePath.startsWith("M"));
  assert.ok(model.areaPath.endsWith("Z"));
  assert.equal(model.hasMinMax, true);
  assert.ok(model.minMaxPath.endsWith("Z"));
  assert.ok(model.controlSpreadPath.endsWith("Z"));
  assert.equal(model.probeLinePaths.length, 2);
  assert.equal(model.targetRects.length, 2);
  assert.equal(model.showDayNightLegend, true);
  assert.equal(model.xTicks.length, 5);
  assert.ok(model.hover);
  assert.equal(model.hover.isDark, true);
  assert.deepEqual(model.hover.targetBand, [19.0, 21.0]);
});

test("Lit Climate Chart retains primary entity when it is also a probe and resets state on growbox switch", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
    typeof KrautControlClimateChartCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Tent A", default_metric: "temp", default_range: "24h" });
    el.hass = {
      language: "en",
      states: { "sensor.tent_a_temp": { state: "25.0" } },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/climate_targets") {
          const box = String(msg.growbox || "Tent A");
          if (box === "Tent B") {
            return {
              found: true,
              language: "en",
              entry_id: "e_b",
              growbox: "Tent B",
              phase: "late_veg",
              phase_label: "Late Veg",
              entities: { temp: "sensor.tent_b_temp" },
              live: { vpd_kpa: null, temp_c: 23.0, rh_pct: null },
              targets: {
                vpd_kpa: null,
                day_temp_c: [22.0, 25.0],
                night_temp_c: [19.0, 21.0],
                rh_pct: [50.0, 60.0],
                hard_max_rh_pct: 70.0,
              },
              server_now_utc: new Date(nowSec * 1000).toISOString(),
            } as T;
          }
          return {
            found: true,
            language: "en",
            entry_id: "e_a",
            growbox: "Tent A",
            phase: "early_flower",
            phase_label: "Early Flower",
            entities: { temp: "sensor.tent_a_temp" },
            live: { vpd_kpa: null, temp_c: 25.0, rh_pct: null },
            targets: {
              vpd_kpa: null,
              day_temp_c: [23.0, 26.0],
              night_temp_c: [19.0, 21.0],
              rh_pct: [45.0, 55.0],
              hard_max_rh_pct: 65.0,
            },
            probes: [
              {
                entity_id: "sensor.tent_a_temp",
                name: "Primary Canopy",
                metric: "temp",
                placement: "canopy",
                placement_label: "Canopy",
                is_control: true,
                value: 25.0,
              },
              {
                entity_id: "sensor.tent_a_lower",
                name: "Lower",
                metric: "temp",
                placement: "lower",
                placement_label: "Lower",
                is_control: true,
                value: 22.0,
              },
            ],
            server_now_utc: new Date(nowSec * 1000).toISOString(),
          } as T;
        }
        return {
          "sensor.tent_a_temp": [
            { s: "24.8", lu: nowSec - 3600 },
            { s: "25.0", lu: nowSec - 60 },
          ],
          "sensor.tent_a_lower": [
            { s: "21.8", lu: nowSec - 3600 },
            { s: "22.0", lu: nowSec - 60 },
          ],
          "sensor.tent_b_temp": [
            { s: "23.0", lu: nowSec - 3600 },
            { s: "23.2", lu: nowSec - 60 },
          ],
        } as T;
      },
    };
    await new Promise((r) => setTimeout(r, 30));
    await el.updateComplete;
    const root = el.shadowRoot!;
    // Primary entity is included in control spread band and probe overlays when toggled on
    assert.ok(root.querySelector("path.cc-spread-band"));
    root.querySelector<HTMLButtonElement>('[data-action="toggle-sensors"]')!.click();
    await el.updateComplete;
    assert.equal(root.querySelectorAll("path.cc-probe-line").length, 2);

    // Switching growbox resets _showSensors and clears prior probe overlays
    el.setConfig({ growbox: "Tent B", default_metric: "temp", default_range: "24h" });
    await new Promise((r) => setTimeout(r, 30));
    await el.updateComplete;
    assert.equal(root.querySelector('[data-action="toggle-sensors"]'), null);
    assert.equal(root.querySelectorAll("path.cc-probe-line").length, 0);
  } finally {
    el.remove();
  }
});

test("Lit Climate Chart guards push-refetch loops, metaError retry, disconnect/reconnect, setConfig display toggles, and WAI-ARIA tabs", async () => {
  vi.useFakeTimers();
  try {
    const nowMs = Date.parse("2026-06-15T12:00:00Z");
    vi.setSystemTime(nowMs);

    let pushCb = null as ((payload: ClimateTargetsPayload) => void) | null;
    let subscribeCalls = 0;
    let historyCalls = 0;
    let historyMode: "empty" | "recorder_missing" | "ok" | "deferred" = "empty";
    let resolveDeferredHistory = null as ((v: unknown) => void) | null;

    const makePayload = (
      overrides: Partial<ClimateTargetsPayload> = {},
    ): ClimateTargetsPayload => ({
      found: true,
      language: "en",
      entry_id: "e-loop",
      growbox: "Loop Tent",
      phase: "early_flower",
      phase_label: "Early Flower",
      entities: {
        vpd: "sensor.loop_vpd",
        temp: "sensor.loop_temp",
        rh: "sensor.loop_rh",
        phase: "select.loop_phase",
      },
      live: { vpd_kpa: 1.15, temp_c: 24.5, rh_pct: 66.0 },
      targets: {
        vpd_kpa: [1.0, 1.3],
        day_temp_c: [23.0, 26.0],
        night_temp_c: [19.0, 22.0],
        rh_pct: [45.0, 55.0],
        hard_max_rh_pct: 62.0,
        akf_cap_active: false,
      },
      photoperiod: {
        mode: "normal",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 12,
      },
      dark_intervals: [],
      server_now_utc: new Date(nowMs).toISOString(),
      ...overrides,
    });

    let failNextMeta = false;
    const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
      typeof KrautControlClimateChartCard
    >;
    document.body.appendChild(el);
    el.setConfig({ growbox: "Loop Tent", show_header: true });

    const makeHass = (lang = "en"): HomeAssistant => ({
      language: lang,
      states: {
        "sensor.loop_vpd": { state: "1.15" },
        "sensor.loop_temp": { state: "24.5" },
        "sensor.loop_rh": { state: "66.0" },
      },
      connection: {
        subscribeMessage: async <T>(cb: (event: T) => void): Promise<() => void> => {
          subscribeCalls += 1;
          if (failNextMeta) {
            throw new Error("Subscribe lost");
          }
          pushCb = cb as unknown as (payload: ClimateTargetsPayload) => void;
          return () => {
            pushCb = null;
          };
        },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/climate_targets") {
          if (failNextMeta) {
            throw new Error("Meta offline");
          }
          return makePayload() as T;
        }
        historyCalls += 1;
        if (historyMode === "empty") {
          return {} as T;
        }
        if (historyMode === "recorder_missing") {
          throw { code: "unknown_command", message: "Unknown command." };
        }
        if (historyMode === "deferred") {
          return new Promise<T>((r) => {
            resolveDeferredHistory = r as (v: unknown) => void;
          });
        }
        const eid = (msg.entity_ids as string[])[0];
        return {
          [eid]: [
            { s: "1.10", lu: (nowMs - 3_600_000) / 1000 },
            { s: "1.15", lu: (nowMs - 60_000) / 1000 },
          ],
        } as T;
      },
    });

    el.hass = makeHass();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    pushCb!(makePayload());
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    const root = el.shadowRoot!;
    assert.equal(historyCalls, 1);
    assert.ok(root.querySelector('[data-state="empty"]'));

    // 1) Repeated WS live-value pushes while history is empty must NOT loop or flicker skeleton
    pushCb!(makePayload({ live: { vpd_kpa: 1.16, temp_c: 24.5, rh_pct: 66.0 } }));
    pushCb!(makePayload({ live: { vpd_kpa: 1.17, temp_c: 24.6, rh_pct: 66.0 } }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(historyCalls, 1);

    // Same for recorderUnavailable after switching to Temp
    historyMode = "recorder_missing";
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="temp"]')!.click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(historyCalls, 2);
    assert.ok(root.querySelector('[data-state="recorder-unavailable"]'));
    pushCb!(makePayload({ live: { vpd_kpa: 1.18, temp_c: 24.7, rh_pct: 66.0 } }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(historyCalls, 2);

    // 2) Display-only setConfig toggle (show_header) must NOT trigger WS meta or history refetches
    const subsBeforeToggle = subscribeCalls;
    const histBeforeToggle = historyCalls;
    el.setConfig({ growbox: "Loop Tent", show_header: false });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(subscribeCalls, subsBeforeToggle);
    assert.equal(historyCalls, histBeforeToggle);
    assert.equal(root.querySelector(".kc-card-header"), null);
    // Dynamic getCardSize: no header (6) + active RH mold ceiling alert (1) = 7
    assert.equal(el.getCardSize(), 7);
    el.setConfig({ growbox: "Loop Tent", show_header: false, suppress_mold_alert_banner: true });
    await el.updateComplete;
    assert.equal(el.getCardSize(), 6);

    // 3) WAI-ARIA tablist keyboard navigation (ArrowRight / ArrowLeft / Home / End), roving tabindex,
    //    tabpanel linkage, and non-AKF mold ceiling status wording
    const tablist = root.querySelector<HTMLElement>('[role="tablist"]')!;
    const vpdTab = root.querySelector<HTMLButtonElement>("#cc-tab-vpd")!;
    const tempTab = root.querySelector<HTMLButtonElement>("#cc-tab-temp")!;
    const rhTab = root.querySelector<HTMLButtonElement>("#cc-tab-rh")!;
    const panel = root.querySelector<HTMLElement>("#cc-panel")!;
    assert.equal(panel.getAttribute("role"), "tabpanel");
    assert.equal(panel.getAttribute("aria-labelledby"), "cc-tab-temp");
    assert.equal(tempTab.getAttribute("tabindex"), "0");
    assert.equal(vpdTab.getAttribute("tabindex"), "-1");
    assert.equal(rhTab.getAttribute("aria-controls"), "cc-panel");
    // No nested role="img" inside role="tab"; status uses sr-only text with non-AKF mold wording
    assert.equal(rhTab.querySelector('[role="img"]'), null);
    assert.ok(rhTab.querySelector(".kc-sr-only")?.textContent?.includes("Above mold ceiling"));
    assert.ok(!rhTab.querySelector(".kc-sr-only")?.textContent?.includes("carbon"));

    historyMode = "ok";
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(rhTab.getAttribute("aria-selected"), "true");
    assert.equal(panel.getAttribute("aria-labelledby"), "cc-tab-rh");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(vpdTab.getAttribute("aria-selected"), "true");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(rhTab.getAttribute("aria-selected"), "true");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(tempTab.getAttribute("aria-selected"), "true");

    // 4) Y-axis edge ticks apply is-top to top-most tick (max) and is-bottom to bottom-most (min)
    const yTicks = Array.from(root.querySelectorAll<HTMLElement>(".cc-y-tick"));
    assert.ok(yTicks.length >= 2);
    assert.equal(yTicks[0].classList.contains("is-bottom"), true);
    assert.equal(yTicks[yTicks.length - 1].classList.contains("is-top"), true);

    // 5) Disconnect while a history fetch is in-flight clears stale loading state & resumes on reconnect
    historyMode = "deferred";
    vpdTab.click();
    await el.updateComplete;
    assert.ok(root.querySelector(".cc-chart-stage")?.classList.contains("is-stale"));
    el.remove();
    resolveDeferredHistory?.({ "sensor.loop_vpd": [] });
    await vi.advanceTimersByTimeAsync(20);

    historyMode = "ok";
    document.body.appendChild(el);
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(root.querySelector(".cc-chart-stage")?.classList.contains("is-stale"), false);
    assert.ok(root.querySelector("svg.cc-plot-svg"));

    // 6) metaError occurring AFTER data is already loaded recovers when clicking Retry
    failNextMeta = true;
    el.hass = makeHass("de");
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(root.querySelector(".cc-series-error")?.textContent?.includes("Meta offline"));

    failNextMeta = false;
    const subsBeforeRetry = subscribeCalls;
    root.querySelector<HTMLButtonElement>(".cc-series-error .kc-retry-btn")!.click();
    await vi.advanceTimersByTimeAsync(20);
    pushCb?.(makePayload({ language: "de" }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(subscribeCalls > subsBeforeRetry);
    assert.equal(root.querySelector(".cc-series-error"), null);

    // 7) Explicit config.language overrides server meta.language for number formatting,
    //    and null target band uses clean aria_chart_no_target without "(—). —."
    el.setConfig({ growbox: "Loop Tent", language: "de" });
    pushCb?.(
      makePayload({
        language: "en",
        targets: {
          vpd_kpa: null,
          day_temp_c: [23.0, 26.0],
          night_temp_c: [19.0, 22.0],
          rh_pct: [45.0, 55.0],
          hard_max_rh_pct: 62.0,
        },
      }),
    );
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(root.textContent!.includes("1,15 kPa"));
    const chartAria = root.querySelector(".cc-plot-wrap")?.getAttribute("aria-label") ?? "";
    assert.ok(!chartAria.includes("—"));

    // 8) Localized configForm options respond to document.documentElement.lang
    const prevDocLang = document.documentElement.lang;
    try {
      document.documentElement.lang = "de";
      const deForm = KrautControlClimateChartCard.getConfigForm() as {
        schema: Array<{
          name: string;
          selector: { select?: { options: Array<{ value: string; label: string }> } };
        }>;
      };
      const metricField = deForm.schema.find((f) => f.name === "default_metric")!;
      const rangeField = deForm.schema.find((f) => f.name === "default_range")!;
      assert.equal(metricField.selector.select?.options[0].label, "Blatt-VPD");
      assert.equal(rangeField.selector.select?.options[2].label, "7 Tage");
    } finally {
      document.documentElement.lang = prevDocLang;
    }

    el.remove();
  } finally {
    vi.useRealTimers();
  }
});

test("buildClimatePlotModel extends available probe lines to endMs and disambiguates duplicate placements in tooltip", async () => {
  const nowMs = Date.parse("2026-06-15T12:00:00Z");
  const h = 3_600_000;
  const meta: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e-dup",
    growbox: "Dup Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: { temp: "sensor.dup_temp" },
    live: { vpd_kpa: null, temp_c: 24.5, rh_pct: null },
    targets: {
      vpd_kpa: null,
      day_temp_c: [23.0, 26.0],
      night_temp_c: [19.0, 21.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 60.0,
    },
    photoperiod: { mode: "normal", is_lights_on: true, lights_on_minutes: 360, hours_on: 12 },
    dark_intervals: [],
    probes: [
      {
        entity_id: "sensor.canopy_left",
        name: "Canopy Left",
        metric: "temp",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value: 25.2,
        unavailable: false,
      },
      {
        entity_id: "sensor.canopy_right",
        name: "Canopy Right",
        metric: "temp",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value: 24.1,
        unavailable: true,
      },
    ],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const model = buildClimatePlotModel({
    meta,
    points: [
      { t: nowMs - 4 * h, v: 24.0 },
      { t: nowMs - 60_000, v: 24.5 },
    ],
    plotMetric: "temp",
    plotRange: "24h",
    startMs: nowMs - 6 * h,
    endMs: nowMs,
    lang: "en",
    plotProbes: meta.probes!,
    probeSeries: {
      "sensor.canopy_left": [{ t: nowMs - 2 * h, v: 25.0 }],
      "sensor.canopy_right": [{ t: nowMs - 2 * h, v: 24.0 }],
    },
    showSensors: true,
    isStale: false,
    hoverIdx: 1,
  });

  // Available probe extends to endMs (x = 400.0); unavailable probe stops at its last recorded sample.
  assert.ok(model.probeLinePaths[0].d.includes("L400.0,"));
  assert.ok(!model.probeLinePaths[1].d.includes("L400.0,"));

  // Duplicate placement in tooltip renders distinct probe names instead of repeating "Canopy"
  const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
    typeof KrautControlClimateChartCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Dup Tent", default_metric: "temp" });
    el.hass = {
      language: "en",
      states: { "sensor.dup_temp": { state: "24.5" } },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/climate_targets") return meta as T;
        return {
          "sensor.dup_temp": [
            { s: "24.0", lu: (nowMs - 4 * h) / 1000 },
            { s: "24.5", lu: (nowMs - 60_000) / 1000 },
          ],
          "sensor.canopy_left": [{ s: "25.0", lu: (nowMs - 2 * h) / 1000 }],
          "sensor.canopy_right": [{ s: "24.0", lu: (nowMs - 2 * h) / 1000 }],
        } as T;
      },
    };
    await settle(el);
    const root = el.shadowRoot!;
    root.querySelector<HTMLButtonElement>('[data-action="toggle-sensors"]')!.click();
    await settle(el);
    root
      .querySelector<HTMLElement>(".cc-plot-wrap")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(el);
    const labels = Array.from(root.querySelectorAll(".cc-tt-probe-lbl")).map((n) =>
      (n.textContent || "").trim(),
    );
    assert.deepEqual(labels, ["Canopy Left", "Canopy Right"]);
  } finally {
    el.remove();
  }
});

test("Climate Chart card selects RH in manual rh_only mode and omits target bands for disabled axes", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const rhOnlyMeta: ClimateTargetsPayload = {
    found: true,
    language: "en",
    growbox: "RH Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: {
      vpd: "sensor.rh_vpd",
      temp: "sensor.rh_temp",
      rh: "sensor.rh_hum",
      status: "sensor.rh_status",
    },
    live: { vpd_kpa: 1.0, temp_c: 23.5, rh_pct: 55.0 },
    targets: {
      vpd_kpa: null,
      day_temp_c: null,
      night_temp_c: null,
      rh_pct: [53, 57],
      hard_max_rh_pct: 68,
    },
    photoperiod: { mode: "normal", is_lights_on: true, lights_on_minutes: 360, hours_on: 12 },
    dark_intervals: [],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const el = document.createElement("kraut-control-climate-chart-card") as InstanceType<
    typeof KrautControlClimateChartCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "RH Tent" });
    el.hass = {
      language: "en",
      states: {
        "sensor.rh_vpd": { state: "1.0" },
        "sensor.rh_temp": { state: "23.5" },
        "sensor.rh_hum": { state: "55.0" },
        "sensor.rh_status": { state: "optimal", attributes: { operating_mode: "manual" } },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/climate_targets") return rhOnlyMeta as T;
        return {
          "sensor.rh_hum": [
            { s: "54.0", lu: (nowMs - 2 * h) / 1000 },
            { s: "55.0", lu: (nowMs - 60_000) / 1000 },
          ],
          "sensor.rh_temp": [
            { s: "23.0", lu: (nowMs - 2 * h) / 1000 },
            { s: "23.5", lu: (nowMs - 60_000) / 1000 },
          ],
        } as T;
      },
    };
    await settle(el);
    const root = el.shadowRoot!;
    // Auto-selects active RH metric instead of disabled VPD/Temp
    assert.ok(root.querySelector('.cc-tab[data-metric="rh"]')?.classList.contains("is-active"));
    assert.ok((root.querySelector(".cc-target-summary")?.textContent || "").includes("53"));

    // Switching axes live from rh_only -> vpd_only (without manual tab choice) auto-switches back to VPD
    const vpdOnlyMeta: ClimateTargetsPayload = {
      ...rhOnlyMeta,
      targets: {
        vpd_kpa: [1.0, 1.2],
        day_temp_c: null,
        night_temp_c: null,
        rh_pct: null,
        hard_max_rh_pct: 68,
      },
    };
    el.hass = {
      ...el.hass,
      states: {
        ...el.hass.states,
        "sensor.rh_status": {
          state: "optimal",
          attributes: { operating_mode: "manual", is_lights_on: false },
        },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/climate_targets") return vpdOnlyMeta as T;
        return {
          "sensor.rh_vpd": [
            { s: "1.05", lu: (nowMs - 2 * h) / 1000 },
            { s: "1.10", lu: (nowMs - 60_000) / 1000 },
          ],
          "sensor.rh_temp": [
            { s: "23.0", lu: (nowMs - 2 * h) / 1000 },
            { s: "23.5", lu: (nowMs - 60_000) / 1000 },
          ],
        } as T;
      },
    };
    await settle(el);
    assert.ok(root.querySelector('.cc-tab[data-metric="vpd"]')?.classList.contains("is-active"));

    // Switching to disabled Temp tab omits target rects and target summary cleanly
    root.querySelector<HTMLButtonElement>('.cc-tab[data-metric="temp"]')!.click();
    await settle(el);
    assert.equal(root.querySelectorAll(".cc-target-band").length, 0);
    assert.equal((root.querySelector(".cc-target-summary")?.textContent || "").trim(), "");
  } finally {
    el.remove();
  }
});
