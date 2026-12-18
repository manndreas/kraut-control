import assert from "node:assert/strict";
import { test, vi } from "vitest";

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
} = await import("../src/cards/climate-chart-card.ts");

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

  // Statistics payload with mean, fallback state, and min/max envelope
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

  // Downsample 2880 points (24h @ 30s) while strictly preserving an RH spike peak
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

  // Pure photoperiod fallback (no dark_intervals array)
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
    labels: {
      heading: "Klimaverlauf",
      tab_vpd: "Blatt-VPD",
      tab_temp: "Temp",
      tab_rh: "rF",
      range_6h: "6h",
      range_24h: "24h",
      range_7d: "7d",
      legend_target_band: "Aktuelles Zielband",
      legend_day_night_band: "Aktuelles Zielband (Tag / Nacht)",
      legend_dark_period: "Dunkelphase",
      legend_hard_max_rh: "Schimmel-Grenze",
      legend_akf_max_rh: "Schimmel- / AKF-Grenze",
      legend_min_max: "Min–Max-Spanne",
      tooltip_day: "Tag",
      tooltip_night: "Nacht",
      tooltip_target: "Ziel",
      tooltip_min_max: "Spanne",
      target_prefix: "Ziel",
      day_short: "Tag",
      night_short: "Nacht",
      no_history: "Noch keine Verlaufsdaten.",
      recorder_unavailable: "Recorder nicht verfügbar.",
    },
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
  // Metric tabs show live values formatted in German locale
  const tabs = root.querySelectorAll("button.cc-tab");
  assert.equal(tabs.length, 3);
  assert.ok(root.textContent!.includes("Blatt-VPD"));
  assert.ok(root.textContent!.includes("1,25 kPa"));
  assert.ok(root.textContent!.includes("25,4 °C"));
  assert.ok(root.textContent!.includes("54 %"));
  assert.ok(root.querySelector("svg.cc-plot-svg"));
  assert.equal(root.querySelectorAll("rect.cc-dark-band").length, 1);
  assert.equal(root.querySelectorAll("rect.cc-target-band").length, 1);
  assert.ok(root.querySelector("path.cc-line"));
  assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Aktuelles Zielband"));

  // Unrelated entity update does NOT trigger extra WS fetches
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

  // Switch to Temp tab -> split day/night green target bands!
  (root.querySelector('button.cc-tab[data-metric="temp"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(root.querySelector("rect.cc-target-band.is-day"));
  assert.ok(root.querySelector("rect.cc-target-band.is-night"));
  assert.ok(
    root.querySelector(".cc-legend")?.textContent?.includes("Aktuelles Zielband (Tag / Nacht)"),
  );

  // Keyboard crosshair navigation reveals tooltip with day/night tag & target
  const plotWrap = root.querySelector(".cc-plot-wrap") as HTMLElement;
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  const tt = root.querySelector(".cc-tooltip");
  assert.ok(tt);
  assert.ok(tt.textContent!.includes("Ziel:"));
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".cc-tooltip"), null);

  // Switch to RH tab -> dashed red mold / AKF ceiling line!
  (root.querySelector('button.cc-tab[data-metric="rh"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(root.querySelector("line.cc-hard-max-line"));
  assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Schimmel- / AKF-Grenze"));

  // Switch to 7d range -> calls recorder/statistics_during_period and renders min–max envelope
  (root.querySelector('button.cc-range-btn[data-range="7d"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(wsCalls.some((c) => c.type === "recorder/statistics_during_period"));
  assert.ok(root.querySelector("path.cc-minmax-area"));
  assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Min–Max-Spanne"));

  // Switch to 6h range -> calls history/history_during_period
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
    labels: {
      recorder_unavailable: "Recorder disabled",
      no_history: "No samples yet",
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
  // Graceful recorder-unavailable message instead of error
  assert.ok(root.querySelector('[data-state="recorder-unavailable"]'));
  assert.ok(root.textContent!.includes("Recorder disabled"));

  // Switch to empty history response
  mode = "empty";
  (root.querySelector('button.cc-tab[data-metric="rh"]') as HTMLButtonElement).click();
  await settle(el);
  assert.ok(root.querySelector('[data-state="empty"]'));
  assert.ok(root.textContent!.includes("No samples yet"));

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
    assert.equal(el.getCardSize(), 4);
    assert.deepEqual(el.getGridOptions(), { columns: 12, rows: "auto" });

    // Hass without callWS and null hass are handled cleanly
    el.hass = { language: "en", states: {} } as unknown as HomeAssistant;
    el.hass = null;

    // Configure default_metric, default_range, and entity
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
    // Unavailable live VPD sensor falls back to meta.live.vpd_kpa (1.15)
    assert.ok(root.textContent!.includes("1.15 kPa"));
    // akf_cap_active === false shows "Mold ceiling" legend
    assert.ok(root.querySelector(".cc-legend")?.textContent?.includes("Mold ceiling"));

    // Re-clicking already active tab & range are no-ops
    const wsCountBeforeNoop = wsMsgs.length;
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="rh"]')!.click();
    root.querySelector<HTMLButtonElement>('button.cc-range-btn[data-range="7d"]')!.click();
    await settle(el);
    assert.equal(wsMsgs.length, wsCountBeforeNoop);

    // Pointer scrubbing on plotWrap (left side, right side, pointerdown, pointerleave, pointercancel, zero-width)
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

    // Zero width -> no-op
    rectWidth = 0;
    plotWrap.dispatchEvent(new MouseEvent("pointermove", { clientX: 50, bubbles: true }));
    await settle(el);
    assert.equal(root.querySelector(".cc-tooltip"), null);

    // Valid width -> hover near left side (dark interval) shows Night & Range in 7d tooltip
    rectWidth = 400;
    plotWrap.dispatchEvent(new MouseEvent("pointermove", { clientX: 300, bubbles: true }));
    await settle(el);
    const tt1 = root.querySelector<HTMLElement>(".cc-tooltip")!;
    assert.ok(tt1);
    assert.ok(tt1.getAttribute("style")?.includes("left: 8px"));
    assert.ok(tt1.textContent!.includes("Range:"));

    // Hover near right edge & pointerdown
    plotWrap.dispatchEvent(new MouseEvent("pointerdown", { clientX: 50, bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));

    // pointerleave clears tooltip
    plotWrap.dispatchEvent(new Event("pointerleave", { bubbles: true }));
    await settle(el);
    assert.equal(root.querySelector(".cc-tooltip"), null);

    // pointerdown then pointercancel clears tooltip
    plotWrap.dispatchEvent(new MouseEvent("pointerdown", { clientX: 380, bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));
    plotWrap.dispatchEvent(new Event("pointercancel", { bubbles: true }));
    await settle(el);
    assert.equal(root.querySelector(".cc-tooltip"), null);

    // Keyboard ArrowLeft from null selects last point, ArrowLeft moves back, ArrowRight advances, other key ignored
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await settle(el);
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle(el);
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    await settle(el);
    assert.ok(root.querySelector(".cc-tooltip"));

    // Updating config while hass is already set triggers meta refresh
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

    // Meta loading state before hass
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("Loading climate history"));

    // Meta error -> renders .cc-error and respects backoff on unrelated hass churn
    el.setConfig(undefined as unknown as Record<string, never>);
    el.hass = makeHass();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(
      el.shadowRoot!.querySelector(".cc-error")?.textContent?.includes("Targets unavailable"),
    );

    // Not-found custom message
    mode = "not_found_custom";
    el.setConfig({});
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("No tent configured."));

    // Not-found default message
    mode = "not_found_default";
    el.setConfig({});
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("No growbox found."));

    // Periodic timer does NOT fetch series when meta.found is false
    const callsBeforeInactiveTimer = seriesCalls;
    await vi.advanceTimersByTimeAsync(300_000);
    assert.equal(seriesCalls, callsBeforeInactiveTimer);

    // No sensors configured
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
    // Keyboard hover with null targets renders tooltip without target line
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

    // Language change refreshes meta while reusing already-loaded series for the same entity & range
    const callsBeforeMetaOnly = seriesCalls;
    el.hass = { ...makeHass(), language: "de" };
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(seriesCalls, callsBeforeMetaOnly);

    // Non-recorder series error renders .cc-error alongside empty state; VPD with null target band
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
    // Now series #1 is pending (loading state visible); switch to 7d then temp so #1 and #2 become stale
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

    // German pre-load fallback before meta arrives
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

    // Keyboard tooltip opens with role="status" and clears on blur
    const plotWrap = root.querySelector<HTMLElement>(".cc-plot-wrap")!;
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await el.updateComplete;
    assert.equal(root.querySelector(".cc-tooltip")?.getAttribute("role"), "status");
    plotWrap.dispatchEvent(new Event("blur"));
    await el.updateComplete;
    assert.equal(root.querySelector(".cc-tooltip"), null);

    // Switching metric from VPD -> Temp immediately clears old VPD series (shows loading, not VPD plotted as °C!)
    root.querySelector<HTMLButtonElement>('button.cc-tab[data-metric="temp"]')!.click();
    await el.updateComplete;
    assert.ok(root.querySelector('[data-state="loading"]'));
    assert.equal(root.querySelector("svg.cc-plot-svg"), null);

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
