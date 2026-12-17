import assert from "node:assert/strict";
import { test } from "vitest";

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
