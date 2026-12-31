import assert from "node:assert/strict";
import { afterEach, describe, onTestFinished as registerCleanup, test, vi } from "vitest";

import { KrautControlClimateChartCard } from "../src/cards/climate_chart/climate-chart-card.ts";
import { buildClimatePlotModel } from "../src/cards/climate_chart/plot_model.ts";
import {
  classifyMetricStatus,
  computeYDomain,
  downsampleSeries,
  findNearestPointIndex,
  formatAxisTime,
  formatTooltipTime,
  isRecorderUnavailableError,
  isTimestampDark,
  parseHistorySeries,
  parseStatisticsSeries,
  resolveDarkIntervals,
  splitLightAndDarkSegments,
  toEpochMs,
} from "../src/cards/climate_chart/series.ts";
import type { ClimateChartPoint, ClimateTargetsPayload, HomeAssistant } from "../src/types.ts";
import { createMockHass, mountCard, settle, shadowRootOf } from "./dom_helper.ts";

const FIXED_NOW_MS = Date.parse("2026-06-15T12:00:00Z");
const HOUR_MS = 3_600_000;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value: T) => {
      resolveFn?.(value);
    },
    reject: (reason?: unknown) => {
      rejectFn?.(reason);
    },
  };
}

function freezeClock(ms: number = FIXED_NOW_MS): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ms);
}

function textOf(node: ParentNode | Node | null | undefined): string {
  return node?.textContent ?? "";
}

function normalizedTextOf(node: ParentNode | Node | null | undefined): string {
  return textOf(node).replace(/\s+/g, " ").trim();
}

function requireEl<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) {
    assert.fail(`Expected element matching "${selector}"`);
  }
  return found;
}

function requireDefined<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    assert.fail(`Expected ${label} to be defined`);
  }
  return value;
}

function firstId(value: unknown): string {
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  assert.fail(`Expected non-empty string array of entity IDs, got ${String(value)}`);
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value) && value.every((item): item is string => typeof item === "string")) {
    return value;
  }
  assert.fail(`Expected string array, got ${String(value)}`);
}

function makeDomRect(width: number, height: number = 180): DOMRect {
  return new DOMRect(0, 0, width, height);
}

function spyPlotRect(plotWrap: HTMLElement, width: number, height: number = 180) {
  return vi
    .spyOn(plotWrap, "getBoundingClientRect")
    .mockImplementation(() => makeDomRect(width, height));
}

function captureMoreInfo(target: EventTarget): string[] {
  const ids: string[] = [];
  const listener = (ev: Event): void => {
    if (ev instanceof CustomEvent && typeof ev.detail?.entityId === "string") {
      ids.push(ev.detail.entityId);
    }
  };
  target.addEventListener("hass-more-info", listener);
  registerCleanup(() => {
    target.removeEventListener("hass-more-info", listener);
  });
  return ids;
}

function setDocumentHidden(hidden: boolean): () => void {
  const prevDesc = Object.getOwnPropertyDescriptor(document, "hidden");
  Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
  let restored = false;
  const restore = (): void => {
    if (restored) return;
    restored = true;
    if (prevDesc) {
      Object.defineProperty(document, "hidden", prevDesc);
    } else {
      Reflect.deleteProperty(document, "hidden");
    }
  };
  registerCleanup(restore);
  return restore;
}

function createSwitchablePushControl<TPayload>() {
  const inner = createMockHass<TPayload>({ subscribe: "manual" });
  const innerConn = requireDefined(inner.hass.connection, "manual mock connection");
  const innerSubscribe = requireDefined(innerConn.subscribeMessage, "manual mock subscribeMessage");
  let active = false;
  return {
    isActive: (): boolean => active,
    push: (payload: TPayload): void => {
      assert.equal(active, true, "Expected active WS push subscription before pushing payload");
      inner.pushEvent(payload);
    },
    subscribeMessage: async <T = unknown>(
      cb: (event: T) => void,
      msg: Record<string, unknown>,
    ): Promise<() => void> => {
      const unsub = await innerSubscribe(cb, msg);
      active = true;
      return () => {
        active = false;
        void unsub();
      };
    },
  };
}

test("climate chart parsers handle compressed/uncompressed history, statistics, and downsampling", () => {
  assert.equal(toEpochMs(1_700_000_000), 1_700_000_000_000);
  assert.equal(toEpochMs(1_700_000_000_500), 1_700_000_000_500);
  assert.equal(toEpochMs("2026-06-01T12:00:00Z"), Date.parse("2026-06-01T12:00:00Z"));
  assert.equal(toEpochMs("1700000000"), 1_700_000_000_000);
  assert.equal(toEpochMs(""), null);
  assert.equal(toEpochMs(Number.NaN), null);

  // Mix of compressed (s/lu) and uncompressed (state/last_updated) + invalid entries
  const t10 = Date.parse("2026-06-01T10:00:00Z");
  const t1030 = Date.parse("2026-06-01T10:30:00Z");
  const t11 = Date.parse("2026-06-01T11:00:00Z");
  const mixedHistory = {
    "sensor.tent_leaf_vpd": [
      { state: "1.10", last_updated: "2026-06-01T10:00:00Z" },
      { s: "unavailable", lu: 1_780_308_600 },
      { s: "unknown", lu: 1_780_309_000 },
      { s: "1.25", lu: t11 / 1000 },
      { s: "1.28", lc: t11 / 1000 }, // same ms -> replaces 1.25
      { s: "1.18", lu: t1030 / 1000 }, // out-of-order -> sorted
    ],
  };
  const parsedHist = parseHistorySeries(mixedHistory, "sensor.tent_leaf_vpd");
  assert.deepEqual(parsedHist, [
    { t: t10, v: 1.1 },
    { t: t1030, v: 1.18 },
    { t: t11, v: 1.28 },
  ]);

  const s0 = Date.parse("2026-06-01T00:00:00Z");
  const s1 = Date.parse("2026-06-01T01:00:00Z");
  const statsPayload = {
    "sensor.tent_canopy_humidity": [
      {
        start: s0,
        mean: 56.2,
        min: 52.0,
        max: 61.5,
      },
      {
        start: s1,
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
  assert.deepEqual(parsedStats[0], { t: s0, v: 56.2, min: 52.0, max: 61.5 });
  assert.equal(parsedStats[1].t, s1);
  assert.equal(parsedStats[1].v, 58.0);
  assert.equal(parsedStats[1].min, undefined);
  assert.equal(parsedStats[1].max, undefined);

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
  const sixAm = Date.parse("2026-06-01T06:00:00Z");
  const sixPm = Date.parse("2026-06-01T18:00:00Z");

  const payloadWithServerIntervals: ClimateTargetsPayload = {
    found: true,
    language: "de",
    dark_intervals: [
      ["2026-05-31T22:00:00Z", "2026-06-01T06:00:00Z"],
      ["2026-06-01T18:00:00Z", "2026-06-02T06:00:00Z"],
    ],
  };
  const darks = resolveDarkIntervals(startMs, endMs, payloadWithServerIntervals);
  assert.deepEqual(darks, [
    { startMs, endMs: sixAm },
    { startMs: sixPm, endMs },
  ]);

  const segs = splitLightAndDarkSegments(startMs, endMs, darks);
  assert.deepEqual(segs, [
    { startMs, endMs: sixAm, isDark: true },
    { startMs: sixAm, endMs: sixPm, isDark: false },
    { startMs: sixPm, endMs, isDark: true },
  ]);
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
  assert.deepEqual(fallbackDarks, [
    { startMs, endMs: sixAm },
    { startMs: sixPm, endMs },
  ]);
  assert.deepEqual(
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
    [{ startMs, endMs }],
  );
  assert.deepEqual(
    resolveDarkIntervals(startMs, endMs, {
      found: true,
      language: "en",
      photoperiod: {
        mode: "continuous_light",
        is_lights_on: true,
        lights_on_minutes: 360,
        hours_on: 24,
      },
    }),
    [],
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
  assert.ok(rhDom.ticks.length >= 3);
  assert.equal(rhDom.ticks[0], rhDom.min);
  assert.equal(rhDom.ticks[rhDom.ticks.length - 1], rhDom.max);

  const tempDom = computeYDomain("temp", [{ t: startMs, v: 24.5 }], targets);
  assert.ok(tempDom.min <= 20 && tempDom.max >= 26, "Temp domain covers both day & night bands");
  assert.equal(tempDom.ticks[0], tempDom.min);
  assert.equal(tempDom.ticks[tempDom.ticks.length - 1], tempDom.max);

  assert.equal(classifyMetricStatus(1.2, "vpd", targets, true), "in_range");
  assert.equal(classifyMetricStatus(1.5, "vpd", targets, true), "above");
  assert.equal(classifyMetricStatus(0.7, "vpd", targets, true), "below");
  assert.equal(classifyMetricStatus(21.0, "temp", targets, false), "in_range");
  assert.equal(classifyMetricStatus(21.0, "temp", targets, true), "below");
  assert.equal(classifyMetricStatus(66.0, "rh", targets, true), "above_ceiling");
  assert.equal(classifyMetricStatus(1.2, "vpd", targets, true, true), "unavailable");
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
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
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
      [new Date(nowMs - 18 * HOUR_MS).toISOString(), new Date(nowMs - 6 * HOUR_MS).toISOString()],
    ],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const mock = createMockHass({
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
    callWS: (msg) => {
      if (msg.type === "kraut_control/climate_targets") {
        return targetsPayload;
      }
      if (msg.type === "history/history_during_period") {
        const eid = firstId(msg.entity_ids);
        if (eid === "sensor.blutezelt_canopy_temperature") {
          return {
            [eid]: [
              { s: "20.2", lu: (nowMs - 12 * HOUR_MS) / 1000 },
              { s: "25.0", lu: (nowMs - 3 * HOUR_MS) / 1000 },
              { s: "25.4", lu: (nowMs - 60_000) / 1000 },
            ],
          };
        }
        if (eid === "sensor.blutezelt_canopy_humidity") {
          return {
            [eid]: [
              { s: "58.0", lu: (nowMs - 10 * HOUR_MS) / 1000 },
              { s: "54.0", lu: (nowMs - 60_000) / 1000 },
            ],
          };
        }
        return {
          [eid]: [
            { s: "1.15", lu: (nowMs - 14 * HOUR_MS) / 1000 },
            { s: "1.25", lu: (nowMs - 60_000) / 1000 },
          ],
        };
      }
      if (msg.type === "recorder/statistics_during_period") {
        const eid = firstId(msg.statistic_ids);
        return {
          [eid]: [
            { start: nowMs - 48 * HOUR_MS, mean: 53.0, min: 48.0, max: 59.0 },
            { start: nowMs - 24 * HOUR_MS, mean: 55.0, min: 50.0, max: 61.0 },
            { start: nowMs - 2 * HOUR_MS, mean: 54.0, min: 51.0, max: 57.0 },
          ],
        };
      }
      throw new Error(`Unexpected WS call: ${String(msg.type)}`);
    },
  });

  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Blütezelt", show_header: true },
    hass: mock.hass,
  });

  const root = shadowRootOf(el);
  const tabs = root.querySelectorAll<HTMLButtonElement>("button.cc-tab");
  assert.equal(tabs.length, 3);
  assert.equal(requireEl(tabs[0], ".cc-tab-name").textContent?.trim(), "Blatt-VPD");
  assert.equal(requireEl(tabs[0], ".cc-tab-val").textContent?.trim(), "1,25 kPa");
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.equal(requireEl(tabs[1], ".cc-tab-val").textContent?.trim(), "25,4 °C");
  assert.equal(requireEl(tabs[2], ".cc-tab-val").textContent?.trim(), "54,0\u00a0%");

  const bullet = requireEl(root, ".cc-bullet");
  assert.equal(bullet.getAttribute("role"), "img");
  assert.ok(bullet.getAttribute("aria-label")?.includes("1,25 kPa"));
  assert.ok(bullet.querySelector(".kc-gauge-band"));
  assert.ok(bullet.querySelector(".cc-bullet-needle.is-in_range"));

  const plotSvg = requireEl<SVGSVGElement>(root, "svg.cc-plot-svg");
  assert.equal(plotSvg.getAttribute("viewBox"), "0 0 400 160");
  assert.equal(plotSvg.getAttribute("aria-hidden"), "true");
  assert.equal(root.querySelectorAll("rect.cc-dark-band").length, 1);
  assert.equal(root.querySelectorAll("rect.cc-target-band").length, 1);
  const vpdLineD = requireEl(root, "path.cc-line").getAttribute("d") ?? "";
  assert.ok(vpdLineD.startsWith("M") && vpdLineD.includes("L"), `Invalid line path: ${vpdLineD}`);
  assert.ok(root.querySelector(".cc-dot-marker.is-live"));
  assert.equal(root.querySelectorAll(".kc-x-lbl").length, 5);
  assert.ok(root.querySelectorAll(".cc-y-tick").length >= 3);
  assert.ok(textOf(requireEl(root, ".cc-legend")).includes("Aktuelles Zielband"));

  // Unrelated HA state churn must not trigger WS fetches
  const callsBeforeChurn = mock.wsCalls.length;
  el.hass = {
    ...mock.hass,
    states: {
      ...mock.hass.states,
      "sensor.living_room_light": { state: "on" },
    },
  };
  await settle(el);
  assert.equal(mock.wsCalls.length, callsBeforeChurn);

  // Live sensor update refreshes tab text immediately without extra WS fetches
  el.hass = {
    ...mock.hass,
    states: {
      ...mock.hass.states,
      "sensor.blutezelt_leaf_vpd": { state: "1.32" },
    },
  };
  await settle(el);
  assert.equal(requireEl(tabs[0], ".cc-tab-val").textContent?.trim(), "1,32 kPa");
  assert.equal(mock.wsCalls.length, callsBeforeChurn);

  // Temp tab renders split day/night target corridors (day sits above night on SVG Y axis)
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="temp"]').click();
  await settle(el);
  const dayBands = root.querySelectorAll("rect.cc-target-band.is-day");
  const nightBands = root.querySelectorAll("rect.cc-target-band.is-night");
  assert.equal(dayBands.length, 2);
  assert.equal(nightBands.length, 1);
  assert.ok(
    Number(dayBands[0].getAttribute("y")) < Number(nightBands[0].getAttribute("y")),
    "Day temp corridor must sit higher (smaller SVG y) than night corridor",
  );
  assert.ok(textOf(requireEl(root, ".cc-legend")).includes("Aktuelles Zielband (Tag / Nacht)"));

  // Keyboard scrubbing selects the earliest night point (20,2 °C) and exposes its night target band
  const plotWrap = requireEl(root, ".cc-plot-wrap");
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  const tt = requireEl(root, ".cc-tooltip");
  assert.ok(root.querySelector(".cc-dot-marker.is-hover"));
  assert.equal(root.querySelector(".cc-dot-marker.is-live"), null);
  assert.ok(textOf(tt).includes("20,2 °C"));
  assert.ok(textOf(tt).includes("Ziel:"));
  assert.ok(textOf(tt).includes("19,0–21,0 °C"));
  assert.ok(tt.querySelector(".cc-tt-period.is-night"));

  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".cc-tooltip"), null);
  assert.ok(root.querySelector(".cc-dot-marker.is-live"));

  // RH tab renders AKF/mold ceiling line + bullet ceiling tick and danger zone
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="rh"]').click();
  await settle(el);
  const ceilLine = requireEl(root, "line.cc-hard-max-line");
  const ceilY = Number(ceilLine.getAttribute("y1"));
  assert.equal(ceilLine.getAttribute("y2"), ceilLine.getAttribute("y1"));
  assert.ok(ceilY >= 0 && ceilY <= 160);
  assert.ok(root.querySelector(".cc-bullet-ceil-tick"));
  assert.ok(root.querySelector(".cc-bullet-zone.is-danger"));
  assert.ok(textOf(requireEl(root, ".cc-legend")).includes("Schimmel-/AKF-Grenze"));

  // 7d range fetches hourly statistics and renders closed min-max envelope
  const range7d = requireEl<HTMLButtonElement>(root, 'button.cc-range-btn[data-range="7d"]');
  const range24h = requireEl<HTMLButtonElement>(root, 'button.cc-range-btn[data-range="24h"]');
  const range6h = requireEl<HTMLButtonElement>(root, 'button.cc-range-btn[data-range="6h"]');
  range7d.click();
  await settle(el);
  assert.equal(range7d.getAttribute("aria-pressed"), "true");
  assert.equal(range24h.getAttribute("aria-pressed"), "false");
  assert.ok(mock.wsCalls.some((c) => c.type === "recorder/statistics_during_period"));
  const minMaxD = requireEl(root, "path.cc-minmax-area").getAttribute("d") ?? "";
  assert.ok(minMaxD.startsWith("M") && minMaxD.endsWith("Z"));
  assert.ok(textOf(requireEl(root, ".cc-legend")).includes("Min–Max-Spanne"));

  // Switching to 6h fetches fresh history
  const histCallsBefore = mock.wsCalls.filter(
    (c) => c.type === "history/history_during_period",
  ).length;
  range6h.click();
  await settle(el);
  assert.equal(range6h.getAttribute("aria-pressed"), "true");
  assert.equal(range7d.getAttribute("aria-pressed"), "false");
  assert.equal(
    mock.wsCalls.filter((c) => c.type === "history/history_during_period").length,
    histCallsBefore + 1,
  );
});

test("Lit Climate Chart card degrades cleanly when recorder is unavailable, empty, or drying phase", async () => {
  freezeClock(FIXED_NOW_MS);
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
  const { hass } = createMockHass({
    language: "en",
    states: {},
    callWS: (msg) => {
      if (msg.type === "kraut_control/climate_targets") {
        return dryingMeta;
      }
      if (mode === "no_recorder") {
        throw { code: "unknown_command", message: "Unknown command." };
      }
      return {};
    },
  });

  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Dry Tent", show_header: false },
    hass,
  });

  const root = shadowRootOf(el);
  // Drying phase defaults to RH (60/60 equilibrium) instead of Leaf VPD, with an active bullet gauge
  const rhTab = requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="rh"]');
  const tempTab = requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="temp"]');
  const vpdTab = requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="vpd"]');
  assert.equal(rhTab.getAttribute("aria-selected"), "true");
  assert.equal(tempTab.getAttribute("aria-selected"), "false");
  assert.equal(vpdTab.getAttribute("aria-selected"), "false");
  assert.equal(vpdTab.querySelector(".cc-status-ind"), null);
  assert.ok(root.querySelector(".cc-bullet:not(.is-placeholder)"));

  const recorderBox = requireEl(root, '[data-state="recorder-unavailable"]');
  assert.ok(textOf(recorderBox).includes("Recorder"));
  assert.equal(root.querySelector("svg.cc-plot-svg"), null);
  assert.ok(root.querySelector(".cc-legend.is-placeholder"));

  mode = "empty";
  tempTab.click();
  await settle(el);
  const emptyBox = requireEl(root, '[data-state="empty"]');
  assert.ok(textOf(emptyBox).includes("No history data"));
  assert.equal(root.querySelector("svg.cc-plot-svg"), null);

  // Manually selecting VPD during drying reserves the placeholder bullet slot
  vpdTab.click();
  await settle(el);
  assert.ok(root.querySelector(".cc-bullet.is-placeholder"));

  // Curing phase defaults to RH even if a VPD band exists; drying without RH falls back to Temp
  const curingMeta: ClimateTargetsPayload = {
    ...dryingMeta,
    phase: "curing",
    phase_label: "Curing",
    targets: {
      ...dryingMeta.targets!,
      vpd_kpa: [0.8, 1.2],
    },
  };
  const curingEl = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Cure Tent", show_header: true },
    hass: createMockHass({
      language: "en",
      states: {},
      callWS: (msg) => (msg.type === "kraut_control/climate_targets" ? curingMeta : {}),
    }).hass,
  });
  const curingRoot = shadowRootOf(curingEl);
  assert.equal(
    requireEl(curingRoot, 'button.cc-tab[data-metric="rh"]').getAttribute("aria-selected"),
    "true",
  );
  assert.ok(curingRoot.querySelector("h2.kc-card-title"));
  assert.ok(curingRoot.querySelector(".kc-icon-badge"));

  const dryingNoRhMeta: ClimateTargetsPayload = {
    ...dryingMeta,
    entities: {
      vpd: "sensor.dry_vpd",
      temp: "sensor.dry_temp",
    },
  };
  const noRhEl = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Dry No-RH Tent", show_header: false },
    hass: createMockHass({
      language: "en",
      states: {},
      callWS: (msg) => (msg.type === "kraut_control/climate_targets" ? dryingNoRhMeta : {}),
    }).hass,
  });
  assert.equal(
    requireEl(shadowRootOf(noRhEl), 'button.cc-tab[data-metric="temp"]').getAttribute(
      "aria-selected",
    ),
    "true",
  );

  // Drying with only VPD entity clamps cleanly to VPD without throwing
  const dryingVpdOnlyMeta: ClimateTargetsPayload = {
    ...dryingMeta,
    entities: {
      vpd: "sensor.dry_vpd",
    },
  };
  const vpdOnlyEl = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Dry VPD-Only", show_header: false },
    hass: createMockHass({
      language: "en",
      states: {},
      callWS: (msg) => (msg.type === "kraut_control/climate_targets" ? dryingVpdOnlyMeta : {}),
    }).hass,
  });
  assert.equal(
    requireEl(shadowRootOf(vpdOnlyEl), 'button.cc-tab[data-metric="vpd"]').getAttribute(
      "aria-selected",
    ),
    "true",
  );

  // Explicit default_metric overrides the drying RH smart default
  const explicitTempEl = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Dry Explicit", default_metric: "temp", show_header: false },
    hass,
  });
  assert.equal(
    requireEl(shadowRootOf(explicitTempEl), 'button.cc-tab[data-metric="temp"]').getAttribute(
      "aria-selected",
    ),
    "true",
  );
});

test("Lit Climate Chart card supports pointer scrubbing, keyboard bounds, 7d range tooltip, and config/layout APIs", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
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
      [new Date(nowMs - 48 * HOUR_MS).toISOString(), new Date(nowMs - 36 * HOUR_MS).toISOString()],
    ],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const mock = createMockHass({
    language: "en",
    states: {
      "sensor.scrub_vpd": { state: "unavailable" },
      "sensor.scrub_temp": { state: "24.5" },
      "sensor.scrub_rh": { state: "52.0" },
    },
    callWS: (msg) => {
      if (msg.type === "kraut_control/climate_targets") {
        return targetsPayload;
      }
      if (msg.type === "recorder/statistics_during_period") {
        const eid = firstId(msg.statistic_ids);
        return {
          [eid]: [
            { start: nowMs - 140 * HOUR_MS, mean: 48.0, min: 45.0, max: 52.0 },
            { start: nowMs - 70 * HOUR_MS, mean: 53.0, min: 49.0, max: 57.0 },
            { start: nowMs - 2000, mean: 52.0, min: 50.0, max: 54.0 },
          ],
        };
      }
      return {
        [firstId(msg.entity_ids)]: [
          { s: "20.0", lu: (nowMs - 5 * HOUR_MS) / 1000 },
          { s: "24.5", lu: (nowMs - 5000) / 1000 },
        ],
      };
    },
  });

  const el = await mountCard(KrautControlClimateChartCard, { settle: false });
  assert.equal(el.hass, null);
  assert.equal(el.getCardSize(), 7);
  assert.ok(Object.keys(el.getGridOptions()).length > 0);
  assert.equal(
    KrautControlClimateChartCard.getStubConfig().type,
    "custom:kraut-control-climate-chart-card",
  );
  assert.ok(Array.isArray(KrautControlClimateChartCard.getConfigForm().schema));

  // Defensively tolerates partial hass objects missing callWS and null resets
  Reflect.set(el, "hass", { language: "en", states: {} });
  el.hass = null;

  el.setConfig({
    entity: "sensor.scrub_status",
    default_metric: "rh",
    default_range: "7d",
    show_header: true,
  });
  el.hass = mock.hass;
  await settle(el);

  assert.equal(el.hass, mock.hass);
  const metaCall = requireDefined(
    mock.wsCalls.find((m) => m.type === "kraut_control/climate_targets"),
    "climate_targets WS call",
  );
  assert.equal(metaCall.entity_id, "sensor.scrub_status");

  const root = shadowRootOf(el);
  // Unavailable live VPD sensor honestly renders "Unavailable" instead of stale meta.live (1.15)
  const vpdVal = requireEl(root, 'button.cc-tab[data-metric="vpd"] .cc-tab-val');
  assert.equal(textOf(vpdVal).trim(), "Unavailable");
  assert.ok(vpdVal.classList.contains("is-unavailable"));
  assert.ok(!textOf(root).includes("1.15 kPa"));
  assert.ok(root.querySelector(".cc-bullet:not(.is-placeholder)"));
  assert.ok(textOf(requireEl(root, ".cc-legend")).includes("Mold ceiling"));

  // Clicking the already-active metric & range is a no-op
  const wsCountBeforeNoop = mock.wsCalls.length;
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="rh"]').click();
  requireEl<HTMLButtonElement>(root, 'button.cc-range-btn[data-range="7d"]').click();
  await settle(el);
  assert.equal(mock.wsCalls.length, wsCountBeforeNoop);

  const plotWrap = requireEl(root, ".cc-plot-wrap");
  const rectSpy = spyPlotRect(plotWrap, 0, 180);

  plotWrap.dispatchEvent(new PointerEvent("pointermove", { clientX: 50, bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".cc-tooltip"), null);

  // Hovering on the right half (clientX=380/400) flips tooltip to the left edge (left: 8px)
  rectSpy.mockImplementation(() => makeDomRect(400, 180));
  plotWrap.dispatchEvent(new PointerEvent("pointermove", { clientX: 380, bubbles: true }));
  await settle(el);
  const rightHoverTooltip = requireEl(root, ".cc-tooltip");
  assert.ok(rightHoverTooltip.getAttribute("style")?.includes("left: 8px"));
  assert.ok(normalizedTextOf(rightHoverTooltip).includes("52.0%"));
  assert.ok(normalizedTextOf(rightHoverTooltip).includes("Range: 50.0% – 54.0%"));

  // Hovering on the left half (clientX=50/400) anchors tooltip to the right edge (right: 8px)
  plotWrap.dispatchEvent(new PointerEvent("pointerdown", { clientX: 50, bubbles: true }));
  await settle(el);
  const leftHoverTooltip = requireEl(root, ".cc-tooltip");
  assert.ok(leftHoverTooltip.getAttribute("style")?.includes("right: 8px"));
  assert.ok(normalizedTextOf(leftHoverTooltip).includes("48.0%"));
  assert.ok(normalizedTextOf(leftHoverTooltip).includes("Range: 45.0% – 52.0%"));

  plotWrap.dispatchEvent(new Event("pointerleave", { bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".cc-tooltip"), null);

  plotWrap.dispatchEvent(new PointerEvent("pointerdown", { clientX: 380, bubbles: true }));
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("52.0%"));
  plotWrap.dispatchEvent(new Event("pointercancel", { bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".cc-tooltip"), null);

  // Keyboard navigation verifies exact datum on every step and ignores OS modifier shortcuts
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("52.0%"));

  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("53.0%"));

  plotWrap.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }),
  );
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("48.0%"));

  plotWrap.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }),
  );
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("52.0%"));

  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("48.0%"));

  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("52.0%"));

  // Unrelated keys and Alt/Ctrl browser shortcuts keep the hovered point intact
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  plotWrap.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true }),
  );
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("52.0%"));

  el.setConfig({ default_metric: "temp", default_range: "6h", show_header: false });
  await settle(el);
  assert.equal(
    requireEl(root, 'button.cc-tab[data-metric="temp"]').getAttribute("aria-selected"),
    "true",
  );
  assert.equal(
    requireEl(root, 'button.cc-range-btn[data-range="6h"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(el.getCardSize(), 6);
});

test("Lit Climate Chart card handles errors, not-found, no-sensors, partial entities, null targets, stale fetches, and periodic refresh", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW_MS);

  let mode:
    | "meta_error"
    | "not_found_custom"
    | "not_found_default"
    | "no_sensors"
    | "rh_only_no_targets"
    | "series_error" = "meta_error";
  let seriesCalls = 0;

  const el = await mountCard(KrautControlClimateChartCard, { settle: false });

  const buildHass = (): HomeAssistant =>
    createMockHass({
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          if (mode === "meta_error") {
            throw { code: "home_assistant_error", message: "Targets unavailable" };
          }
          if (mode === "not_found_custom") {
            return { found: false, language: "en", empty_message: "No tent configured." };
          }
          if (mode === "not_found_default") {
            return { found: false, language: "en" };
          }
          if (mode === "no_sensors") {
            return { found: true, language: "en", entities: {} };
          }
          if (mode === "rh_only_no_targets") {
            return {
              found: true,
              language: "en",
              entities: { rh: "sensor.only_rh" },
              targets: null,
            };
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
          };
        }
        if (msg.type === "kraut_control/activity_history") {
          return { found: true, markers: [] };
        }
        seriesCalls += 1;
        if (mode === "series_error") {
          throw { code: "home_assistant_error", message: "Database timeout" };
        }
        const now = Date.now();
        return {
          "sensor.only_rh": [
            { s: "50", lu: (now - HOUR_MS) / 1000 },
            { s: "51", lu: (now - 60_000) / 1000 },
          ],
        };
      },
    }).hass;

  await vi.advanceTimersByTimeAsync(10);
  await el.updateComplete;
  const root = shadowRootOf(el);
  assert.ok(textOf(root).includes("Loading climate history"));

  // Runtime non-record config falls back cleanly to `{}`
  Reflect.apply(el.setConfig, el, [undefined]);
  el.hass = buildHass();
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.ok(textOf(requireEl(root, ".cc-error")).includes("Targets unavailable"));

  mode = "not_found_custom";
  el.setConfig({});
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.ok(textOf(root).includes("No tent configured."));

  mode = "not_found_default";
  el.setConfig({});
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.ok(textOf(root).includes("No growbox found."));

  // Periodic timer does NOT fetch series when meta.found is false
  const callsBeforeInactiveTimer = seriesCalls;
  await vi.advanceTimersByTimeAsync(300_000);
  assert.equal(seriesCalls, callsBeforeInactiveTimer);

  mode = "no_sensors";
  el.setConfig({});
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.ok(textOf(root).includes("No canopy climate sensors configured."));

  // Only RH sensor available + targets: null -> auto-switches metric from vpd to rh
  mode = "rh_only_no_targets";
  el.setConfig({ growbox: "RH Only Tent", default_metric: "vpd" });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(
    requireEl(root, 'button.cc-tab[data-metric="rh"]').getAttribute("aria-selected"),
    "true",
  );
  assert.ok(root.querySelector(".cc-bullet.is-placeholder"));
  assert.equal(textOf(requireEl(root, ".cc-target-summary")), "");

  const plotWrap = requireEl(root, ".cc-plot-wrap");
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await vi.advanceTimersByTimeAsync(10);
  await el.updateComplete;
  const rhTooltip = requireEl(root, ".cc-tooltip");
  assert.ok(textOf(rhTooltip).includes("50.0%"));
  assert.ok(!textOf(rhTooltip).includes("Target:"));

  // Periodic refresh (5 min) refreshes series when meta.found is true
  const callsBeforeTimer = seriesCalls;
  await vi.advanceTimersByTimeAsync(300_000);
  assert.equal(seriesCalls, callsBeforeTimer + 1);

  // Language change refreshes meta only, reusing cached series for the same entity & range
  const callsBeforeMetaOnly = seriesCalls;
  el.hass = { ...buildHass(), language: "de" };
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(seriesCalls, callsBeforeMetaOnly);

  mode = "series_error";
  el.setConfig({ growbox: "Error Tent", default_metric: "vpd" });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.ok(textOf(requireEl(root, ".cc-error")).includes("Database timeout"));

  // Stale meta & series sequence guards (resolve + reject)
  const meta1 = createDeferred<unknown>();
  const meta2 = createDeferred<unknown>();
  const series1 = createDeferred<unknown>();
  const series2 = createDeferred<unknown>();
  let metaN = 0;
  let seriesN = 0;
  const el2 = await mountCard(KrautControlClimateChartCard, { settle: false });
  el2.hass = createMockHass({
    language: "en",
    states: {},
    callWS: (msg) => {
      if (msg.type === "kraut_control/climate_targets") {
        metaN += 1;
        if (metaN === 1) return meta1.promise;
        if (metaN === 2) return meta2.promise;
        return {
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
        };
      }
      seriesN += 1;
      if (seriesN === 1) return series1.promise;
      if (seriesN === 2) return series2.promise;
      return msg.type === "recorder/statistics_during_period"
        ? {
            "sensor.temp": [
              { start: FIXED_NOW_MS - 2 * HOUR_MS, mean: 23.5, min: 22.5, max: 24.5 },
              { start: FIXED_NOW_MS - 60_000, mean: 24.0, min: 23.0, max: 25.0 },
            ],
          }
        : {
            "sensor.temp": [{ s: "24", lu: (FIXED_NOW_MS - 60_000) / 1000 }],
          };
    },
  }).hass;

  el2.setConfig({ growbox: "G2" });
  el2.setConfig({ growbox: "G3" });
  meta1.resolve({ found: false, language: "en", empty_message: "STALE" });
  meta2.reject(new Error("STALE META"));
  await vi.advanceTimersByTimeAsync(20);
  await el2.updateComplete;

  // Series #1 is pending; switching 7d -> temp supersedes #1 and #2 so both settle stale
  const root2 = shadowRootOf(el2);
  const loadingStage = requireEl(root2, '.cc-chart-stage[aria-busy="true"]');
  assert.equal(loadingStage.getAttribute("role"), "progressbar");
  assert.ok((loadingStage.getAttribute("aria-label") ?? "").includes("Loading"));
  assert.ok(root2.querySelector('[data-state="loading"]'));

  requireEl<HTMLButtonElement>(root2, 'button.cc-range-btn[data-range="7d"]').click();
  requireEl<HTMLButtonElement>(root2, 'button.cc-tab[data-metric="temp"]').click();
  series1.resolve({ "sensor.vpd": [] });
  series2.reject(new Error("STALE SERIES"));
  await vi.advanceTimersByTimeAsync(20);
  await el2.updateComplete;

  assert.equal(root2.querySelector(".cc-error"), null);
  assert.equal(root2.querySelector('[data-state="empty"]'), null);
  assert.equal(
    requireEl(root2, 'button.cc-tab[data-metric="temp"]').getAttribute("aria-selected"),
    "true",
  );
  assert.equal(
    requireEl(root2, 'button.cc-range-btn[data-range="7d"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.ok(root2.querySelector("svg.cc-plot-svg"));
  assert.ok(root2.querySelector("path.cc-minmax-area"));
});

test("Lit Climate Chart card prevents cross-metric flash, clears tooltip on blur, formats 2.5 ticks, and guards disconnect/hidden", async () => {
  vi.useFakeTimers();
  const nowMs = Date.parse("2026-06-14T12:00:00Z");
  vi.setSystemTime(nowMs);
  let metaCalls = 0;
  let tempFetchCount = 0;
  const tempFetch1 = createDeferred<unknown>();
  const tempFetchAfterDisconnect = createDeferred<unknown>();

  const el = await mountCard(KrautControlClimateChartCard, {
    config: { language: "de" },
    settle: false,
  });
  await vi.advanceTimersByTimeAsync(10);
  await el.updateComplete;
  const root = shadowRootOf(el);
  assert.ok(textOf(root).includes("Klimaverlauf wird geladen"));

  el.hass = createMockHass({
    language: "de",
    states: {
      "sensor.vpd": { state: "1.15" },
      "sensor.temp": { state: "24.5" },
    },
    callWS: (msg) => {
      if (msg.type === "kraut_control/climate_targets") {
        metaCalls += 1;
        return {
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
        };
      }
      const eid = firstId(msg.entity_ids);
      if (eid === "sensor.temp") {
        tempFetchCount += 1;
        if (tempFetchCount === 1) return tempFetch1.promise;
        if (tempFetchCount === 3) return tempFetchAfterDisconnect.promise;
        return {
          "sensor.temp": [
            { s: "18.5", lu: (nowMs - HOUR_MS) / 1000 },
            { s: "26.0", lu: (nowMs - 60_000) / 1000 },
          ],
        };
      }
      return {
        "sensor.vpd": [
          { s: "1.10", lu: (nowMs - HOUR_MS) / 1000 },
          { s: "1.15", lu: (nowMs - 60_000) / 1000 },
        ],
      };
    },
  }).hass;
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(metaCalls, 1);

  assert.ok(requireEl(root, '[role="tablist"]').getAttribute("aria-label"));
  assert.ok(requireEl(root, '[role="group"]').getAttribute("aria-label"));

  const plotWrap = requireEl(root, ".cc-plot-wrap");
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await el.updateComplete;
  const srLive = requireEl(root, '[data-sr-live="true"]');
  assert.equal(srLive.getAttribute("role"), "status");
  assert.equal(srLive.getAttribute("aria-live"), "polite");
  assert.ok(textOf(srLive).includes("1,10 kPa"));
  assert.equal(plotWrap.contains(srLive), false);
  assert.equal(requireEl(root, ".cc-tooltip").getAttribute("role"), null);

  plotWrap.dispatchEvent(new Event("blur"));
  await el.updateComplete;
  assert.equal(root.querySelector(".cc-tooltip"), null);
  assert.equal(textOf(srLive).trim(), "");

  // Switching VPD -> Temp keeps old VPD series dimmed (stale-while-revalidate)
  // with its VPD Y-axis intact so VPD values never flash on a °C axis and height never shifts.
  const vpdTicksBeforeSwitch = Array.from(root.querySelectorAll(".cc-y-tick")).map((n) =>
    textOf(n).trim(),
  );
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="temp"]').click();
  await el.updateComplete;
  const stage = requireEl(root, ".cc-chart-stage");
  assert.ok(stage.classList.contains("is-stale"));
  assert.equal(stage.getAttribute("aria-busy"), "true");
  assert.ok(root.querySelector("svg.cc-plot-svg"));
  assert.equal(root.querySelector('[data-state="loading"]'), null);
  assert.deepEqual(
    Array.from(root.querySelectorAll(".cc-y-tick")).map((n) => textOf(n).trim()),
    vpdTicksBeforeSwitch,
  );

  tempFetch1.resolve({
    "sensor.temp": [
      { s: "18.5", lu: (nowMs - HOUR_MS) / 1000 },
      { s: "26.0", lu: (nowMs - 60_000) / 1000 },
    ],
  });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(requireEl(root, ".cc-chart-stage").classList.contains("is-stale"), false);
  // Temp ticks with 2.5 step preserve fractional tick labels (German comma)
  const yTicksText = Array.from(root.querySelectorAll(".cc-y-tick")).map((n) => textOf(n).trim());
  assert.ok(yTicksText.some((t) => t.includes(",5")));

  // Periodic 5-min timer skips while document.hidden is true
  const restoreHidden = setDocumentHidden(true);
  await vi.advanceTimersByTimeAsync(300_000);
  assert.equal(metaCalls, 1);
  restoreHidden();

  // Periodic 5-min timer refreshes BOTH meta (dark_intervals) and series when visible
  await vi.advanceTimersByTimeAsync(300_000);
  assert.equal(metaCalls, 2);
  assert.equal(tempFetchCount, 2);

  // Disconnect cancels a genuinely in-flight series fetch without mutating DOM
  requireEl<HTMLButtonElement>(root, 'button.cc-range-btn[data-range="6h"]').click();
  await el.updateComplete;
  assert.equal(tempFetchCount, 3);
  assert.ok(requireEl(root, ".cc-chart-stage").classList.contains("is-stale"));

  el.remove();
  tempFetchAfterDisconnect.resolve({
    "sensor.temp": [{ s: "99.0", lu: (nowMs - 60_000) / 1000 }],
  });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(requireEl(root, ".cc-chart-stage").classList.contains("is-stale"), false);
  assert.ok(!textOf(root).includes("99"));
});

test("Lit Climate Chart card supports WS push subscriptions, Retry recovery, more-info drill-downs, and Tier-1 alerts", async () => {
  vi.useFakeTimers();
  const nowMs = FIXED_NOW_MS;
  vi.setSystemTime(nowMs);

  const pushControl = createSwitchablePushControl<ClimateTargetsPayload>();
  let shouldFailSubscribe = true;
  let shouldFailSeries = false;
  let fallbackMetaCalls = 0;
  let seriesCalls = 0;

  const baseTargets = {
    vpd_kpa: [1.0, 1.35] as const,
    day_temp_c: [24.0, 26.0] as const,
    night_temp_c: [19.0, 21.0] as const,
    rh_pct: [45.0, 55.0] as const,
    hard_max_rh_pct: 60.0,
    akf_cap_active: true,
  };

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
    targets: baseTargets,
    photoperiod: {
      mode: "normal",
      is_lights_on: true,
      lights_on_minutes: 360,
      hours_on: 12,
      tz_offset_minutes: 60,
    },
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Blütezelt", show_header: true },
    settle: false,
  });
  const moreInfoEvents = captureMoreInfo(el);

  const buildPushHass = (): HomeAssistant =>
    createMockHass({
      language: "de",
      states: {
        "sensor.push_vpd": { state: "unavailable" },
        "sensor.push_temp": { state: "25.0" },
        "sensor.push_rh": { state: "64.0" },
      },
      subscribe: {
        subscribeMessage: async (cb, msg) => {
          assert.equal(msg.type, "kraut_control/subscribe_climate_targets");
          if (shouldFailSubscribe) {
            throw new Error("subscribe unavailable");
          }
          return pushControl.subscribeMessage(cb, msg);
        },
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          fallbackMetaCalls += 1;
          if (shouldFailSubscribe) {
            throw new Error("Meta WS failed");
          }
          return basePayload;
        }
        if (msg.type === "kraut_control/activity_history") {
          return { found: true, markers: [] };
        }
        if (shouldFailSeries) {
          throw new Error("Database busy");
        }
        seriesCalls += 1;
        const eid = firstId(msg.entity_ids);
        return {
          [eid]: [
            { s: "1.10", lu: (nowMs - HOUR_MS) / 1000 },
            { s: "1.22", lu: (nowMs - 60_000) / 1000 },
          ],
        };
      },
    }).hass;

  // 1) Initial subscription + fallback both fail -> renders Retry error box
  el.hass = buildPushHass();
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  const root = shadowRootOf(el);
  assert.ok(textOf(requireEl(root, ".kc-error-box")).includes("Meta WS failed"));

  // 2) Clicking Retry recovers and establishes live push subscription
  shouldFailSubscribe = false;
  requireEl<HTMLButtonElement>(root, ".kc-retry-btn").click();
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(pushControl.isActive(), true);
  // While awaiting initial push event, pulsing card skeleton renders
  assert.ok(root.querySelector(".kc-skeleton"));

  pushControl.push(basePayload);
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;

  // Both Tier-1 alerts render inside the persistent live region: VPD unavailable + RH > AKF ceiling
  const liveRegion = requireEl(root, ".kc-live-region");
  assert.equal(liveRegion.getAttribute("role"), "status");
  assert.equal(liveRegion.getAttribute("aria-live"), "polite");
  assert.equal(liveRegion.classList.contains("is-empty"), false);
  assert.equal(requireEl(root, ".cc-alerts").getAttribute("role"), null);
  const alerts = liveRegion.querySelectorAll(".cc-alert-banner");
  assert.equal(alerts.length, 2);
  assert.ok(alerts[0].classList.contains("is-warn"));
  assert.ok(alerts[1].classList.contains("is-danger"));
  assert.ok(textOf(alerts[1]).includes("64,0\u00a0%"));
  assert.ok(textOf(alerts[1]).includes("60,0\u00a0%"));
  // Header (7) + sensorUnavailable (1) + rhCeiling (1) = 9
  assert.equal(el.getCardSize(), 9);

  // Clickable phase badge & toolbar sensor more-info button dispatch hass-more-info
  requireEl<HTMLButtonElement>(root, ".cc-phase-btn").click();
  requireEl<HTMLButtonElement>(root, ".cc-more-info-btn").click();
  assert.deepEqual(moreInfoEvents, ["select.push_phase", "sensor.push_vpd"]);

  // Non-AKF ceiling alert wording & static phase badge when phase entity is absent
  pushControl.push({
    ...basePayload,
    entities: { ...basePayload.entities, phase: null },
    targets: { ...baseTargets, akf_cap_active: false },
  });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(requireEl(root, ".cc-phase-badge").textContent?.trim(), "Frühe Blüte");
  assert.ok(textOf(requireEl(root, ".cc-alert-banner.is-danger")).includes("60,0\u00a0%"));

  // suppress_mold_alert_banner hides both the redundant red ceiling banner AND the
  // sensor-unavailable banner while keeping honest Unavailable & above-ceiling KPI status
  el.setConfig({
    growbox: "Tent 1",
    default_metric: "vpd",
    default_range: "24h",
    suppress_mold_alert_banner: true,
  });
  await vi.advanceTimersByTimeAsync(20);
  pushControl.push({
    ...basePayload,
    entities: { ...basePayload.entities, phase: null },
    targets: { ...baseTargets, akf_cap_active: false },
  });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(root.querySelector(".cc-alert-banner.is-danger"), null);
  assert.equal(root.querySelector(".cc-alert-banner.is-warn"), null);
  assert.equal(el.getCardSize(), 7);
  assert.ok(root.querySelector('.cc-tab[data-metric="vpd"] .cc-tab-val.is-unavailable'));
  assert.ok(root.querySelector('.cc-tab[data-metric="rh"] .cc-status-ind.is-above_ceiling'));

  // Series failure renders inline Retry button and recovers on click
  shouldFailSeries = true;
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="temp"]').click();
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.ok(textOf(requireEl(root, ".cc-series-error")).includes("Database busy"));

  shouldFailSeries = false;
  requireEl<HTMLButtonElement>(root, ".cc-series-error .kc-retry-btn").click();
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
});

test("Lit Climate Chart card renders control-probe spread band, Sensors toggle overlay, and stratification chip", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowSec = Math.floor(FIXED_NOW_MS / 1000);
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
  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Multi-Probe Tent", default_metric: "temp", default_range: "24h" },
    hass: createMockHass({
      states: {
        "sensor.tent_vpd": { state: "1.1" },
        "sensor.tent_temp": { state: "24.5" },
        "sensor.tent_rh": { state: "55.0" },
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return payload;
        }
        if (msg.type === "history/history_during_period") {
          fetchedBatches.push(stringList(msg.entity_ids));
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
          };
        }
        return {};
      },
    }).hass,
  });

  const root = shadowRootOf(el);
  // Single batch history fetch included fused + all 3 probes
  assert.deepEqual(fetchedBatches[0], [
    "sensor.tent_temp",
    "sensor.probe_canopy_t",
    "sensor.probe_lower_t",
    "sensor.probe_mon_t",
  ]);

  // Subtle control-probe spread band rendered; probe lines stay hidden until toggled
  const spreadD = requireEl(root, "path.cc-spread-band").getAttribute("d") ?? "";
  assert.ok(spreadD.startsWith("M") && spreadD.endsWith("Z"));
  assert.equal(root.querySelectorAll("path.cc-probe-line").length, 0);

  // Stratification chip highlighted as warning
  const stratChip = requireEl(root, '.cc-strat-chip.is-warn[data-stratified="true"]');
  assert.ok(textOf(stratChip).includes("3.7"));

  // Toggle "Sensors" ON -> renders all 3 probe lines + probe key + hover probe readings
  const toggleBtn = requireEl<HTMLButtonElement>(root, '[data-action="toggle-sensors"]');
  assert.equal(toggleBtn.getAttribute("aria-pressed"), "false");
  toggleBtn.click();
  await el.updateComplete;

  assert.equal(toggleBtn.getAttribute("aria-pressed"), "true");
  const probeLines = Array.from(root.querySelectorAll("path.cc-probe-line"));
  assert.deepEqual(
    probeLines.map((p) => p.getAttribute("data-probe-id")),
    ["sensor.probe_canopy_t", "sensor.probe_lower_t", "sensor.probe_mon_t"],
  );
  assert.ok(probeLines[0].classList.contains("is-canopy"));
  assert.ok(probeLines[1].classList.contains("is-lower"));
  assert.ok(probeLines[2].classList.contains("is-monitor_only"));
  for (const pl of probeLines) {
    assert.ok((pl.getAttribute("d") ?? "").startsWith("M"));
  }
  const probeKeyLabels = Array.from(root.querySelectorAll(".cc-probe-key-item")).map((n) =>
    textOf(n).trim(),
  );
  assert.deepEqual(probeKeyLabels, [
    "Canopy Probe (Canopy)",
    "Lower Probe (Lower)",
    "Shelf Monitor (Monitor only)",
  ]);

  // Keyboard hover renders per-probe breakdown inside tooltip and announces via external live region
  const plotWrap = requireEl(root, ".cc-plot-wrap");
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  await el.updateComplete;
  const probeRowVals = Array.from(root.querySelectorAll(".cc-tt-probe-val")).map((n) =>
    textOf(n).trim(),
  );
  assert.deepEqual(probeRowVals, ["26.5 °C", "22.8 °C", "29.0 °C"]);

  const srLive = requireEl(root, '[data-sr-live="true"]');
  assert.equal(srLive.getAttribute("role"), "status");
  assert.equal(srLive.getAttribute("aria-live"), "polite");
  assert.ok(textOf(srLive).includes("°C"));
  assert.ok(textOf(srLive).includes("Canopy: 26.5 °C"));
  assert.equal(plotWrap.contains(srLive), false);

  // Pointer scrubbing must NOT populate the screen-reader live region to avoid flooding SR users
  spyPlotRect(plotWrap, 400, 160);
  plotWrap.dispatchEvent(new PointerEvent("pointermove", { clientX: 200, bubbles: true }));
  await el.updateComplete;
  const ptrTooltip = requireEl(root, ".cc-tooltip");
  assert.equal(ptrTooltip.getAttribute("aria-live"), null);
  assert.equal(ptrTooltip.getAttribute("role"), null);
  assert.ok(textOf(ptrTooltip).includes("°C"));
  assert.equal(textOf(srLive).trim(), "");

  // Switching to the RH tab updates the stratification chip primary label to ΔRH
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="rh"]').click();
  await settle(el);
  const rhStratChip = requireEl(root, '.cc-strat-chip.is-warn[data-stratified="true"]');
  assert.ok(textOf(rhStratChip).includes("8%"));
});

test("buildClimatePlotModel computes paths, ticks, spread band, and hover cleanly", () => {
  const nowMs = FIXED_NOW_MS;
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
      [new Date(nowMs - 6 * HOUR_MS).toISOString(), new Date(nowMs - 3 * HOUR_MS).toISOString()],
    ],
    server_now_utc: new Date(nowMs).toISOString(),
  };
  const points: ClimateChartPoint[] = [
    { t: nowMs - 5 * HOUR_MS, v: 20.0, min: 19.5, max: 20.5 },
    { t: nowMs - 2 * HOUR_MS, v: 24.5, min: 23.8, max: 25.0 },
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
    startMs: nowMs - 6 * HOUR_MS,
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
  assert.deepEqual(
    model.probeLinePaths.map((p) => p.probe.entity_id),
    ["sensor.canopy_t", "sensor.lower_t"],
  );
  assert.equal(model.targetRects.length, 2);
  assert.equal(model.hardMaxRh, null);
  assert.equal(model.hardMaxY, null);
  assert.equal(model.showDayNightLegend, true);
  assert.deepEqual(
    model.xTicks.map((t) => t.align),
    ["start", "mid", "mid", "mid", "end"],
  );
  const hover = requireDefined(model.hover, "plot hover model");
  assert.equal(hover.isDark, true);
  assert.deepEqual(hover.targetBand, [19.0, 21.0]);
});

test("Lit Climate Chart retains primary entity when it is also a probe and resets state on growbox switch", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowSec = Math.floor(FIXED_NOW_MS / 1000);
  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Tent A", default_metric: "temp", default_range: "24h" },
    hass: createMockHass({
      language: "en",
      states: {
        "sensor.tent_a_temp": { state: "25.0" },
        "sensor.tent_b_temp": { state: "23.0" },
      },
      callWS: (msg) => {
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
            };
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
          };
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
        };
      },
    }).hass,
  });

  const root = shadowRootOf(el);
  // Primary entity is included in control spread band and probe overlays when toggled on
  assert.ok(root.querySelector("path.cc-spread-band"));
  requireEl<HTMLButtonElement>(root, '[data-action="toggle-sensors"]').click();
  await el.updateComplete;
  assert.deepEqual(
    Array.from(root.querySelectorAll("path.cc-probe-line")).map((p) =>
      p.getAttribute("data-probe-id"),
    ),
    ["sensor.tent_a_temp", "sensor.tent_a_lower"],
  );

  // Switching growbox resets _showSensors, clears prior probe overlays, and updates badge/value
  el.setConfig({ growbox: "Tent B", default_metric: "temp", default_range: "24h" });
  await settle(el);
  assert.equal(root.querySelector('[data-action="toggle-sensors"]'), null);
  assert.equal(root.querySelectorAll("path.cc-probe-line").length, 0);
  assert.equal(requireEl(root, ".cc-phase-badge").textContent?.trim(), "Late Veg");
  assert.equal(
    requireEl(root, 'button.cc-tab[data-metric="temp"] .cc-tab-val').textContent?.trim(),
    "23.0 °C",
  );
});

describe("Lit Climate Chart push guards, WAI-ARIA tabs, reconnect, and metaError recovery", () => {
  const createLoopChartHarness = async (options?: {
    defaultMetric?: "vpd" | "temp" | "rh";
    initialHistoryMode?: "empty" | "recorder_missing" | "ok" | "deferred";
  }) => {
    const nowMs = FIXED_NOW_MS;
    vi.setSystemTime(nowMs);

    const pushControl = createSwitchablePushControl<ClimateTargetsPayload>();
    const state = {
      subscribeCalls: 0,
      historyCalls: 0,
      historyMode: (options?.initialHistoryMode ?? "empty") as
        | "empty"
        | "recorder_missing"
        | "ok"
        | "deferred",
      deferredHistory: null as Deferred<unknown> | null,
      failNextMeta: false,
      push: (payload: ClimateTargetsPayload): void => {
        pushControl.push(payload);
      },
    };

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

    const el = await mountCard(KrautControlClimateChartCard, {
      config: {
        growbox: "Loop Tent",
        show_header: true,
        ...(options?.defaultMetric ? { default_metric: options.defaultMetric } : {}),
      },
      settle: false,
    });

    const buildHass = (lang = "en"): HomeAssistant =>
      createMockHass({
        language: lang,
        states: {
          "sensor.loop_vpd": { state: "1.15" },
          "sensor.loop_temp": { state: "24.5" },
          "sensor.loop_rh": { state: "66.0" },
        },
        subscribe: {
          subscribeMessage: async (cb, msg) => {
            state.subscribeCalls += 1;
            if (state.failNextMeta) {
              throw new Error("Subscribe lost");
            }
            return pushControl.subscribeMessage(cb, msg);
          },
        },
        callWS: (msg) => {
          if (msg.type === "kraut_control/climate_targets") {
            if (state.failNextMeta) {
              throw new Error("Meta offline");
            }
            return makePayload();
          }
          if (msg.type === "kraut_control/activity_history") {
            return { found: true, markers: [] };
          }
          state.historyCalls += 1;
          if (state.historyMode === "empty") {
            return {};
          }
          if (state.historyMode === "recorder_missing") {
            throw { code: "unknown_command", message: "Unknown command." };
          }
          if (state.historyMode === "deferred") {
            state.deferredHistory = createDeferred<unknown>();
            return state.deferredHistory.promise;
          }
          const eid = firstId(msg.entity_ids);
          return {
            [eid]: [
              { s: "1.10", lu: (nowMs - HOUR_MS) / 1000 },
              { s: "1.15", lu: (nowMs - 60_000) / 1000 },
            ],
          };
        },
      }).hass;

    el.hass = buildHass();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    state.push(makePayload());
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    return { el, root: shadowRootOf(el), state, makePayload, buildHass };
  };

  test("guards push-refetch loops, skips refetches on display-only setConfig, and supports WAI-ARIA tab navigation", async () => {
    vi.useFakeTimers();
    const { el, root, state, makePayload } = await createLoopChartHarness();
    assert.equal(state.historyCalls, 1);
    assert.ok(root.querySelector('[data-state="empty"]'));

    // 1) Repeated WS live-value pushes while history is empty must NOT loop or flicker skeleton
    state.push(makePayload({ live: { vpd_kpa: 1.16, temp_c: 24.5, rh_pct: 66.0 } }));
    state.push(makePayload({ live: { vpd_kpa: 1.17, temp_c: 24.6, rh_pct: 66.0 } }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(state.historyCalls, 1);

    // Same for recorderUnavailable after switching to Temp
    state.historyMode = "recorder_missing";
    requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="temp"]').click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(state.historyCalls, 2);
    assert.ok(root.querySelector('[data-state="recorder-unavailable"]'));
    state.push(makePayload({ live: { vpd_kpa: 1.18, temp_c: 24.7, rh_pct: 66.0 } }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(state.historyCalls, 2);

    // 2) Display-only setConfig toggle (show_header) must NOT trigger WS meta or history refetches
    const subsBeforeToggle = state.subscribeCalls;
    const histBeforeToggle = state.historyCalls;
    el.setConfig({ growbox: "Loop Tent", show_header: false });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(state.subscribeCalls, subsBeforeToggle);
    assert.equal(state.historyCalls, histBeforeToggle);
    assert.equal(root.querySelector(".kc-card-header"), null);
    // Dynamic getCardSize: no header (6) + active RH mold ceiling alert (1) = 7
    assert.equal(el.getCardSize(), 7);
    el.setConfig({ growbox: "Loop Tent", show_header: false, suppress_mold_alert_banner: true });
    await el.updateComplete;
    assert.equal(el.getCardSize(), 6);

    // 3) WAI-ARIA tablist keyboard navigation (ArrowRight / ArrowLeft / Home / End), roving tabindex,
    //    tabpanel linkage, and non-AKF mold ceiling status wording
    const tablist = requireEl(root, '[role="tablist"]');
    const vpdTab = requireEl<HTMLButtonElement>(root, "#cc-tab-vpd");
    const tempTab = requireEl<HTMLButtonElement>(root, "#cc-tab-temp");
    const rhTab = requireEl<HTMLButtonElement>(root, "#cc-tab-rh");
    const panel = requireEl(root, "#cc-panel");
    assert.equal(panel.getAttribute("role"), "tabpanel");
    assert.equal(panel.getAttribute("aria-labelledby"), "cc-tab-temp");
    assert.equal(tempTab.getAttribute("tabindex"), "0");
    assert.equal(vpdTab.getAttribute("tabindex"), "-1");
    assert.equal(rhTab.getAttribute("tabindex"), "-1");
    assert.equal(rhTab.getAttribute("aria-controls"), "cc-panel");
    // No nested role="img" inside role="tab"; status uses sr-only text with non-AKF mold wording
    assert.equal(rhTab.querySelector('[role="img"]'), null);
    const rhSrOnly = textOf(requireEl(rhTab, ".kc-sr-only"));
    assert.ok(rhSrOnly.includes("Above mold ceiling"));
    assert.ok(!rhSrOnly.includes("carbon"));

    state.historyMode = "ok";
    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(rhTab.getAttribute("aria-selected"), "true");
    assert.equal(rhTab.getAttribute("tabindex"), "0");
    assert.equal(tempTab.getAttribute("tabindex"), "-1");
    assert.equal(panel.getAttribute("aria-labelledby"), "cc-tab-rh");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(vpdTab.getAttribute("aria-selected"), "true");
    assert.equal(vpdTab.getAttribute("tabindex"), "0");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(rhTab.getAttribute("aria-selected"), "true");
    assert.equal(rhTab.getAttribute("tabindex"), "0");

    tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(tempTab.getAttribute("aria-selected"), "true");
    assert.equal(tempTab.getAttribute("tabindex"), "0");

    // 4) Y-axis edge ticks apply is-top to top-most tick (max) and is-bottom to bottom-most (min)
    const yTicks = Array.from(root.querySelectorAll<HTMLElement>(".cc-y-tick"));
    assert.ok(yTicks.length >= 2);
    assert.equal(yTicks[0].classList.contains("is-bottom"), true);
    assert.equal(yTicks[yTicks.length - 1].classList.contains("is-top"), true);
  });

  test("clears stale loading on disconnect/reconnect, recovers from post-load metaError, and applies language override", async () => {
    vi.useFakeTimers();
    const { el, root, state, makePayload, buildHass } = await createLoopChartHarness({
      defaultMetric: "temp",
      initialHistoryMode: "ok",
    });
    const vpdTab = requireEl<HTMLButtonElement>(root, "#cc-tab-vpd");

    // Disconnect while a history fetch is in-flight clears stale loading state & resumes on reconnect
    state.historyMode = "deferred";
    vpdTab.click();
    await el.updateComplete;
    assert.ok(requireEl(root, ".cc-chart-stage").classList.contains("is-stale"));
    el.remove();
    state.deferredHistory?.resolve({ "sensor.loop_vpd": [] });
    await vi.advanceTimersByTimeAsync(20);

    state.historyMode = "ok";
    document.body.appendChild(el);
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(requireEl(root, ".cc-chart-stage").classList.contains("is-stale"), false);
    assert.ok(root.querySelector("svg.cc-plot-svg"));

    // metaError occurring AFTER data is already loaded recovers when clicking Retry
    state.failNextMeta = true;
    el.hass = buildHass("de");
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(textOf(requireEl(root, ".cc-series-error")).includes("Meta offline"));

    state.failNextMeta = false;
    const subsBeforeRetry = state.subscribeCalls;
    requireEl<HTMLButtonElement>(root, ".cc-series-error .kc-retry-btn").click();
    await vi.advanceTimersByTimeAsync(20);
    state.push(makePayload({ language: "de" }));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(state.subscribeCalls > subsBeforeRetry);
    assert.equal(root.querySelector(".cc-series-error"), null);

    // Explicit config.language overrides server meta.language for number formatting,
    // and null target band uses clean aria_chart_no_target without "(—). —."
    el.setConfig({ growbox: "Loop Tent", default_metric: "vpd", language: "de" });
    await vi.advanceTimersByTimeAsync(20);
    state.push(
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
    assert.equal(
      requireEl(root, 'button.cc-tab[data-metric="vpd"] .cc-tab-val').textContent?.trim(),
      "1,15 kPa",
    );
    const chartAria = requireEl(root, ".cc-plot-wrap").getAttribute("aria-label") ?? "";
    assert.ok(chartAria.includes("1,15 kPa"));
    assert.ok(!chartAria.includes("—"));
  });
});

test("buildClimatePlotModel extends available probe lines to endMs and disambiguates duplicate placements in tooltip", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
  const probes: NonNullable<ClimateTargetsPayload["probes"]> = [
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
  ];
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
    probes,
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const model = buildClimatePlotModel({
    meta,
    points: [
      { t: nowMs - 4 * HOUR_MS, v: 24.0 },
      { t: nowMs - 60_000, v: 24.5 },
    ],
    plotMetric: "temp",
    plotRange: "24h",
    startMs: nowMs - 6 * HOUR_MS,
    endMs: nowMs,
    lang: "en",
    plotProbes: probes,
    probeSeries: {
      "sensor.canopy_left": [{ t: nowMs - 2 * HOUR_MS, v: 25.0 }],
      "sensor.canopy_right": [{ t: nowMs - 2 * HOUR_MS, v: 24.0 }],
    },
    showSensors: true,
    isStale: false,
    hoverIdx: 1,
  });

  // Available probe extends to endMs (x = 400.0); unavailable probe stops at its last recorded sample.
  assert.ok(model.probeLinePaths[0].d.includes("L400.0,"));
  assert.ok(!model.probeLinePaths[1].d.includes("L400.0,"));

  // Duplicate placement in tooltip renders distinct probe names instead of repeating "Canopy"
  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Dup Tent", default_metric: "temp" },
    hass: createMockHass({
      language: "en",
      states: { "sensor.dup_temp": { state: "24.5" } },
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") return meta;
        return {
          "sensor.dup_temp": [
            { s: "24.0", lu: (nowMs - 4 * HOUR_MS) / 1000 },
            { s: "24.5", lu: (nowMs - 60_000) / 1000 },
          ],
          "sensor.canopy_left": [{ s: "25.0", lu: (nowMs - 2 * HOUR_MS) / 1000 }],
          "sensor.canopy_right": [{ s: "24.0", lu: (nowMs - 2 * HOUR_MS) / 1000 }],
        };
      },
    }).hass,
  });
  const root = shadowRootOf(el);
  requireEl<HTMLButtonElement>(root, '[data-action="toggle-sensors"]').click();
  await settle(el);
  requireEl(root, ".cc-plot-wrap").dispatchEvent(
    new KeyboardEvent("keydown", { key: "End", bubbles: true }),
  );
  await settle(el);
  const labels = Array.from(root.querySelectorAll(".cc-tt-probe-lbl")).map((n) => textOf(n).trim());
  assert.deepEqual(labels, ["Canopy Left", "Canopy Right"]);
});

test("Climate Chart card selects RH in manual rh_only mode and omits target bands for disabled axes", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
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

  let currentMeta = rhOnlyMeta;
  const baseStates = {
    "sensor.rh_vpd": { state: "1.0" },
    "sensor.rh_temp": { state: "23.5" },
    "sensor.rh_hum": { state: "55.0" },
    "sensor.rh_status": { state: "optimal", attributes: { operating_mode: "manual" } },
  };
  const makeHass = (states: HomeAssistant["states"]): HomeAssistant =>
    createMockHass({
      language: "en",
      states,
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") return currentMeta;
        return {
          "sensor.rh_hum": [
            { s: "54.0", lu: (nowMs - 2 * HOUR_MS) / 1000 },
            { s: "55.0", lu: (nowMs - 60_000) / 1000 },
          ],
          "sensor.rh_vpd": [
            { s: "1.05", lu: (nowMs - 2 * HOUR_MS) / 1000 },
            { s: "1.10", lu: (nowMs - 60_000) / 1000 },
          ],
          "sensor.rh_temp": [
            { s: "23.0", lu: (nowMs - 2 * HOUR_MS) / 1000 },
            { s: "23.5", lu: (nowMs - 60_000) / 1000 },
          ],
        };
      },
    }).hass;

  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "RH Tent" },
    hass: makeHass(baseStates),
  });
  const root = shadowRootOf(el);
  // Auto-selects active RH metric instead of disabled VPD/Temp
  assert.ok(requireEl(root, '.cc-tab[data-metric="rh"]').classList.contains("is-active"));
  assert.ok(textOf(requireEl(root, ".cc-target-summary")).includes("53–57%"));
  assert.ok(root.querySelector(".cc-bullet:not(.is-placeholder)"));
  assert.ok(root.querySelector(".cc-bullet-ceil-tick"));

  // Switching axes live from rh_only -> vpd_only (without manual tab choice) auto-switches back to VPD
  currentMeta = {
    ...rhOnlyMeta,
    targets: {
      vpd_kpa: [1.0, 1.2],
      day_temp_c: null,
      night_temp_c: null,
      rh_pct: null,
      hard_max_rh_pct: 68,
    },
  };
  el.hass = makeHass({
    ...baseStates,
    "sensor.rh_status": {
      state: "optimal",
      attributes: { operating_mode: "manual", is_lights_on: false },
    },
  });
  await settle(el);
  assert.ok(requireEl(root, '.cc-tab[data-metric="vpd"]').classList.contains("is-active"));
  assert.ok(textOf(requireEl(root, ".cc-target-summary")).includes("1.00–1.20 kPa"));

  // Switching to disabled Temp tab omits target rects, target summary, and uses placeholder bullet
  requireEl<HTMLButtonElement>(root, '.cc-tab[data-metric="temp"]').click();
  await settle(el);
  assert.equal(root.querySelectorAll(".cc-target-band").length, 0);
  assert.equal(textOf(requireEl(root, ".cc-target-summary")).trim(), "");
  assert.ok(root.querySelector(".cc-bullet.is-placeholder"));

  // Healthy chart keeps persistent empty alert live region mounted
  const emptyLive = requireEl(root, ".kc-live-region");
  assert.equal(emptyLive.getAttribute("role"), "status");
  assert.equal(emptyLive.getAttribute("aria-live"), "polite");
  assert.equal(emptyLive.classList.contains("is-empty"), true);
  assert.equal(root.querySelector(".cc-alerts"), null);
});

test("Lit Climate Chart card supports Lung Room scope, tab order, Air VPD, mold ceiling, and room_diagnostics", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
  const moreInfoIds = captureMoreInfo(window);

  const lungMetaMulti: ClimateTargetsPayload = {
    found: true,
    language: "en",
    scope: "lung_room",
    room_name: "Basement Room",
    entities: {
      temp: "sensor.basement_temp",
      rh: "sensor.basement_rh",
      vpd: "sensor.basement_vpd",
      status: "sensor.basement_status",
      phase: null,
    },
    live: { temp_c: 20.8, rh_pct: 46.5, vpd_kpa: 1.31 },
    targets: {
      vpd_kpa: null,
      day_temp_c: [18.0, 24.0],
      night_temp_c: [18.0, 24.0],
      rh_pct: null,
      hard_max_rh_pct: 65.0,
      akf_cap_active: false,
    },
    dark_intervals: [],
    room_diagnostics: {
      dew_point_c: 8.9,
      dew_point_entity_id: "sensor.basement_dew_point",
      abs_humidity_g_m3: 8.4,
      abs_humidity_entity_id: "sensor.basement_abs_humidity",
      moisture_deltas: [
        { growbox: "Flower Tent 1", delta_g_m3: 1.2, entity_id: "sensor.t1_delta" },
        { growbox: "Drying Tent", delta_g_m3: -0.4, entity_id: "sensor.t2_delta" },
      ],
    },
    server_now_utc: new Date(nowMs).toISOString(),
  };

  let activeMeta: ClimateTargetsPayload = lungMetaMulti;
  const mock = createMockHass({
    language: "en",
    states: {
      "sensor.basement_temp": { state: "20.8" },
      "sensor.basement_rh": { state: "46.5" },
      "sensor.basement_vpd": { state: "1.31" },
      "sensor.basement_status": { state: "optimal" },
      "sensor.basement_dew_point": { state: "8.9" },
      "sensor.basement_abs_humidity": { state: "8.4" },
      "sensor.t1_delta": { state: "1.2" },
      "sensor.t2_delta": { state: "-0.4" },
    },
    callWS: (msg) => {
      if (msg.type === "kraut_control/climate_targets") return activeMeta;
      return {
        "sensor.basement_temp": [
          { s: "20.4", lu: (nowMs - 2 * HOUR_MS) / 1000 },
          { s: "20.8", lu: (nowMs - 60_000) / 1000 },
        ],
        "sensor.basement_rh": [
          { s: "47.0", lu: (nowMs - 2 * HOUR_MS) / 1000 },
          { s: "46.5", lu: (nowMs - 60_000) / 1000 },
        ],
        "sensor.basement_vpd": [
          { s: "1.28", lu: (nowMs - 2 * HOUR_MS) / 1000 },
          { s: "1.31", lu: (nowMs - 60_000) / 1000 },
        ],
      };
    },
  });

  const el = await mountCard(KrautControlClimateChartCard, {
    config: {
      entity: "sensor.basement_status",
      scope: "lung_room",
      default_metric: "temp",
      suppress_mold_alert_banner: true,
      show_header: true,
      language: "en",
    },
    hass: mock.hass,
  });

  const root = shadowRootOf(el);
  // WS request forwarded scope: "lung_room"
  const metaCall = requireDefined(
    mock.wsCalls.find((c) => c.type === "kraut_control/climate_targets"),
    "lung_room climate_targets call",
  );
  assert.equal(metaCall.scope, "lung_room");
  // Header (7) + room_diagnostics (1) = 8
  assert.equal(el.getCardSize(), 8);

  // Header badge shows room_name when phase_label is absent
  assert.equal(requireEl(root, ".cc-phase-badge").textContent?.trim(), "Basement Room");

  // Tab order in Lung Room is Temp | RH | Air VPD, defaulting to Temp
  const tabs = Array.from(root.querySelectorAll<HTMLButtonElement>("button.cc-tab"));
  assert.deepEqual(
    tabs.map((t) => t.dataset.metric),
    ["temp", "rh", "vpd"],
  );
  assert.ok(tabs[0].classList.contains("is-active"));
  assert.equal(requireEl(tabs[2], ".cc-tab-name").textContent?.trim(), "Air VPD");
  assert.equal(requireEl(tabs[1], ".cc-tab-val").textContent?.trim(), "46.5%");
  assert.ok(textOf(requireEl(root, ".cc-legend")).includes("Room comfort band"));

  // Room diagnostics strip renders dew point, abs. humidity, and multi-tent Δ Moisture chips
  const diagGroup = requireEl(root, '[data-room-diag="true"]');
  assert.equal(diagGroup.getAttribute("aria-label"), "Room psychrometrics");
  const diagText = textOf(diagGroup);
  assert.ok(diagText.includes("Dew point"));
  assert.ok(diagText.includes("8.9 °C"));
  assert.ok(diagText.includes("Abs. humidity"));
  assert.ok(diagText.includes("8.4 g/m³"));
  assert.ok(diagText.includes("Δ Flower Tent 1"));
  assert.ok(diagText.includes("+1.2 g/m³"));
  assert.ok(diagText.includes("Δ Drying Tent"));
  assert.ok(diagText.includes("−0.4 g/m³"));
  // Tooltip must be mounted inside the chip span as a sibling of <button>, NEVER nested inside <button>
  assert.equal(diagGroup.querySelector("button kc-tooltip"), null);
  assert.equal(
    diagGroup.querySelectorAll(".cc-diag-item .cc-diag-chip.has-tip > kc-tooltip.cc-diag-tip")
      .length,
    2,
  );

  // Clicking diagnostic chips dispatches hass-more-info
  requireEl<HTMLButtonElement>(diagGroup, '[data-diag="dew_point"]').click();
  requireEl<HTMLButtonElement>(diagGroup, '[data-diag="abs_humidity"]').click();
  requireEl<HTMLButtonElement>(diagGroup, '[data-diag-growbox="Flower Tent 1"] button').click();
  assert.deepEqual(moreInfoIds, [
    "sensor.basement_dew_point",
    "sensor.basement_abs_humidity",
    "sensor.t1_delta",
  ]);

  // Switching to RH shows Mold ceiling summary; switching to Air VPD shows Air VPD tooltip
  tabs[1].click();
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-target-summary")).includes("Mold ceiling: 65.0%"));
  tabs[2].click();
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-target-summary")).includes("Air VPD"));

  // Single-tent room_diagnostics uses generic "Δ moisture" label; switching scope triggers resync
  activeMeta = {
    ...lungMetaMulti,
    room_diagnostics: {
      dew_point_c: 8.9,
      abs_humidity_g_m3: 8.4,
      moisture_deltas: [{ growbox: "Flower Tent 1", delta_g_m3: 1.0 }],
    },
  };
  const callsBeforeScopeSwitch = mock.wsCalls.filter(
    (c) => c.type === "kraut_control/climate_targets",
  ).length;
  el.setConfig({ entity: "sensor.basement_status", scope: "growbox", language: "en" });
  await settle(el);
  el.setConfig({ entity: "sensor.basement_status", scope: "lung_room", language: "en" });
  await settle(el);
  const callsAfterScopeSwitch = mock.wsCalls.filter(
    (c) => c.type === "kraut_control/climate_targets",
  ).length;
  assert.ok(callsAfterScopeSwitch >= callsBeforeScopeSwitch + 2);
  const singleDiag = requireEl(root, '[data-room-diag="true"]');
  assert.ok(textOf(singleDiag).includes("Δ moisture"));
  assert.ok(!textOf(singleDiag).includes("Δ Flower Tent 1"));

  // Empty Lung Room sensors uses localized no_room_sensors copy
  activeMeta = { ...lungMetaMulti, entities: { temp: null, rh: null, vpd: null } };
  el.setConfig({
    entity: "sensor.empty_room_status",
    scope: "lung_room",
    language: "en",
    default_range: "6h",
  });
  await settle(el);
  assert.ok(textOf(root).includes("No Lung Room climate sensors configured."));
});

test("Lit Climate Chart fetches new series immediately on default_metric/default_range setConfig under live WS push and no-ops on identical config", async () => {
  vi.useFakeTimers();
  const nowMs = FIXED_NOW_MS;
  vi.setSystemTime(nowMs);

  const seriesRequests: Array<{ type: string; ids: string[] }> = [];
  const baseMeta: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e_sub",
    growbox: "Sub Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: {
      vpd: "sensor.sub_vpd",
      temp: "sensor.sub_temp",
      rh: "sensor.sub_rh",
    },
    live: { vpd_kpa: 1.15, temp_c: 24.5, rh_pct: 52.0 },
    targets: {
      vpd_kpa: [1.0, 1.3],
      day_temp_c: [23.0, 26.0],
      night_temp_c: [19.0, 22.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 62.0,
    },
    photoperiod: { mode: "normal", is_lights_on: true, lights_on_minutes: 360, hours_on: 12 },
    dark_intervals: [],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const mock = createMockHass<ClimateTargetsPayload>({
    payload: baseMeta,
    subscribe: true,
    states: {
      "sensor.sub_vpd": { state: "1.15" },
      "sensor.sub_temp": { state: "24.5" },
      "sensor.sub_rh": { state: "52.0" },
    },
    callWS: (msg) => {
      if (msg.type === "history/history_during_period") {
        const ids = stringList(msg.entity_ids);
        seriesRequests.push({ type: "history", ids });
        return {
          [ids[0]]: [
            { s: "24.0", lu: (nowMs - 2 * HOUR_MS) / 1000 },
            { s: "24.5", lu: (nowMs - 60_000) / 1000 },
          ],
        };
      }
      if (msg.type === "recorder/statistics_during_period") {
        const ids = stringList(msg.statistic_ids);
        seriesRequests.push({ type: "stats", ids });
        return {
          [ids[0]]: [
            { start: (nowMs - 48 * HOUR_MS) / 1000, mean: 24.0, min: 23.0, max: 25.0 },
            { start: (nowMs - HOUR_MS) / 1000, mean: 24.5, min: 24.0, max: 25.0 },
          ],
        };
      }
      return baseMeta;
    },
  });

  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Sub Tent", default_metric: "vpd", default_range: "24h" },
    hass: mock.hass,
    settle: false,
  });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;

  assert.equal(mock.subMessages.length, 1);
  assert.deepEqual(seriesRequests, [{ type: "history", ids: ["sensor.sub_vpd"] }]);

  // Identical config is a complete no-op (zero extra subscribe or series fetches)
  el.setConfig({ growbox: "Sub Tent", default_metric: "vpd", default_range: "24h" });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(mock.subMessages.length, 1);
  assert.equal(seriesRequests.length, 1);

  // Changing default_metric while live-subscribed immediately fetches temp series without re-subscribing
  const root = shadowRootOf(el);
  el.setConfig({ growbox: "Sub Tent", default_metric: "temp", default_range: "24h" });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(mock.subMessages.length, 1);
  assert.equal(seriesRequests.length, 2);
  assert.deepEqual(seriesRequests[1], { type: "history", ids: ["sensor.sub_temp"] });
  assert.equal(
    requireEl(root, 'button.cc-tab[data-metric="temp"]').getAttribute("aria-selected"),
    "true",
  );

  // Changing default_range to 7d immediately fetches hourly statistics without re-subscribing
  el.setConfig({ growbox: "Sub Tent", default_metric: "temp", default_range: "7d" });
  await vi.advanceTimersByTimeAsync(20);
  await el.updateComplete;
  assert.equal(mock.subMessages.length, 1);
  assert.equal(seriesRequests.length, 3);
  assert.deepEqual(seriesRequests[2], { type: "stats", ids: ["sensor.sub_temp"] });
  assert.equal(
    requireEl(root, 'button.cc-range-btn[data-range="7d"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.ok(root.querySelector("path.cc-minmax-area"));

  // Keyboard hover resets cleanly when a push flips found -> false (no synchronous blur hazard)
  requireEl(root, ".cc-plot-wrap").dispatchEvent(
    new KeyboardEvent("keydown", { key: "End", bubbles: true }),
  );
  await el.updateComplete;
  assert.ok(root.querySelector(".cc-tooltip"));
  mock.pushEvent({ found: false, language: "en", empty_message: "Removed" });
  await el.updateComplete;
  assert.equal(root.querySelector(".cc-tooltip"), null);
  assert.ok(textOf(root).includes("Removed"));
});

test("Lit Climate Chart formats DE Lung Room diagnostics with DIN 5008 NBSP, static chips, all-null hiding, -0.04 delta, standalone mold banner, and fallback room watch", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
  let metaCalls = 0;

  let activeMeta: ClimateTargetsPayload = {
    found: true,
    language: "de",
    scope: "lung_room",
    room_name: "Kellerraum",
    entities: {
      temp: "sensor.room_temp",
      rh: "sensor.room_rh",
      vpd: "sensor.room_vpd",
      status: "sensor.room_status",
      phase: null,
    },
    live: { temp_c: 20.8, rh_pct: 68.5, vpd_kpa: 0.78 },
    targets: {
      vpd_kpa: null,
      day_temp_c: [18.0, 24.0],
      night_temp_c: [18.0, 24.0],
      rh_pct: null,
      hard_max_rh_pct: 65.0,
      akf_cap_active: false,
    },
    dark_intervals: [],
    room_diagnostics: {
      dew_point_c: 8.9,
      dew_point_entity_id: null,
      abs_humidity_g_m3: 8.4,
      abs_humidity_entity_id: null,
      moisture_deltas: [
        { growbox: "Blütezelt 1", delta_g_m3: 1.2, entity_id: null },
        { growbox: "Trocknungszelt", delta_g_m3: -0.04, entity_id: null },
      ],
    },
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const buildHass = (statusState: string, maxRoomRh: number, preCool: number | null) =>
    createMockHass({
      language: "de",
      states: {
        "sensor.room_temp": { state: "20.8" },
        "sensor.room_rh": { state: "68.5" },
        "sensor.room_vpd": { state: "0.78" },
        "sensor.room_status": {
          state: statusState,
          attributes: {
            effective_max_room_rh_pct: maxRoomRh,
            pre_cooling_target_temp_c: preCool,
          },
        },
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          metaCalls += 1;
          return activeMeta;
        }
        return {
          "sensor.room_temp": [
            { s: "20.4", lu: (nowMs - 2 * HOUR_MS) / 1000 },
            { s: "20.8", lu: (nowMs - 60_000) / 1000 },
          ],
        };
      },
    }).hass;

  const el = await mountCard(KrautControlClimateChartCard, {
    config: {
      entity: "sensor.room_status",
      scope: "lung_room",
      default_metric: "temp",
      suppress_mold_alert_banner: false,
      show_header: true,
      language: "de",
    },
    hass: buildHass("mold_guard", 65, null),
  });

  const root = shadowRootOf(el);
  // Lung Room legend applies .is-lung-room to avoid multi-row empty void
  assert.ok(root.querySelector(".cc-legend.is-lung-room"));

  // Standalone suppress_mold_alert_banner: false renders the red RH mold ceiling breach banner
  const moldBanner = requireEl(root, ".cc-alert-banner.is-danger");
  assert.ok(textOf(moldBanner).includes("68,5\u00a0%"));
  assert.ok(textOf(moldBanner).includes("65,0\u00a0%"));
  // Header (7) + RH mold ceiling alert (1) + room_diagnostics (1) = 9
  assert.equal(el.getCardSize(), 9);

  // German diagnostics use DIN 5008 non-breaking spaces, static <span> chips (entity_id: null),
  // and normalize sub-0.05 negative delta (-0.04) to "0,0\u00a0g/m³" without stray minus sign
  const diagGroup = requireEl(root, '[data-room-diag="true"]');
  assert.equal(diagGroup.querySelectorAll("button.cc-diag-chip").length, 0);
  assert.equal(diagGroup.querySelectorAll("span.cc-diag-chip.is-static").length, 4);
  const diagText = textOf(diagGroup);
  assert.ok(diagText.includes("8,9\u00a0°C"));
  assert.ok(diagText.includes("8,4\u00a0g/m³"));
  assert.ok(diagText.includes("+1,2\u00a0g/m³"));
  const dryChipText = textOf(
    requireEl(diagGroup, '[data-diag-growbox="Trocknungszelt"] .cc-diag-val'),
  );
  assert.equal(dryChipText, "0,0\u00a0g/m³");

  // Lung Room fallback watch key detects status state, effective_max_room_rh_pct, and pre_cooling_target_temp_c
  const callsAfterMount = metaCalls;
  el.hass = buildHass("cooling", 65, null);
  await settle(el);
  assert.equal(metaCalls, callsAfterMount + 1);

  el.hass = buildHass("cooling", 60, null);
  await settle(el);
  assert.equal(metaCalls, callsAfterMount + 2);

  // All-null room_diagnostics hides [data-room-diag] completely and reduces getCardSize by 1
  activeMeta = {
    ...activeMeta,
    room_diagnostics: {
      dew_point_c: null,
      abs_humidity_g_m3: null,
      moisture_deltas: [{ growbox: "Blütezelt 1", delta_g_m3: null }],
    },
  };
  el.hass = buildHass("cooling", 60, 19.5);
  await settle(el);
  assert.equal(metaCalls, callsAfterMount + 3);
  assert.equal(root.querySelector('[data-room-diag="true"]'), null);
  assert.equal(el.getCardSize(), 8);
});

test("Lit Climate Chart breaks SVG paths across sensor outages, renders bullet gauge statuses, and formats EN/DE axis & tooltip timestamps across timezones", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
  const tEarly = nowMs - 5 * HOUR_MS;
  const tBeforeOutage = nowMs - 4 * HOUR_MS;
  const tOutage = nowMs - 3 * HOUR_MS;
  const tAfterOutage = nowMs - 2 * HOUR_MS;
  const tLatest = nowMs - 5_000;

  const meta: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e-gap",
    growbox: "Gap Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: {
      vpd: "sensor.gap_vpd",
      temp: "sensor.gap_temp",
      rh: "sensor.gap_rh",
    },
    live: { vpd_kpa: 0.72, temp_c: 27.8, rh_pct: 66.4 },
    targets: {
      vpd_kpa: [1.0, 1.3],
      day_temp_c: [23.0, 26.0],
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
    dark_intervals: [],
    server_now_utc: new Date(nowMs).toISOString(),
  };

  const makeHass = (lang: "en" | "de", vpdState: string): HomeAssistant =>
    createMockHass({
      language: lang,
      states: {
        "sensor.gap_vpd": { state: vpdState },
        "sensor.gap_temp": { state: "27.8" },
        "sensor.gap_rh": { state: "66.4" },
      },
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return { ...meta, language: lang };
        }
        const eid = firstId(msg.entity_ids);
        return {
          [eid]: [
            { s: "1.05", lu: tEarly / 1000 },
            { s: "1.12", lu: tBeforeOutage / 1000 },
            { s: "unavailable", lu: tOutage / 1000 },
            { s: "0.75", lu: tAfterOutage / 1000 },
            { s: "0.72", lu: tLatest / 1000 },
          ],
        };
      },
    }).hass;

  const el = await mountCard(KrautControlClimateChartCard, {
    config: { growbox: "Gap Tent", default_metric: "vpd", default_range: "6h", language: "en" },
    hass: makeHass("en", "0.72"),
  });
  const root = shadowRootOf(el);

  // Outage sample splits linePath into two disjoint M subpaths and areaPath into two Z polygons
  const lineD = requireEl(root, "path.cc-line").getAttribute("d") ?? "";
  assert.equal((lineD.match(/M/g) ?? []).length, 2, `Expected 2 subpaths across outage: ${lineD}`);

  // Bullet gauge reflects "below" status on VPD, "above" on Temp, and "above_ceiling" on RH
  const vpdBullet = requireEl(root, ".cc-bullet");
  assert.ok(vpdBullet.querySelector(".cc-bullet-needle.is-below"));
  assert.ok(vpdBullet.getAttribute("aria-label")?.includes("0.72 kPa"));
  assert.ok(vpdBullet.getAttribute("aria-label")?.includes("1.00–1.30 kPa"));

  // X-axis ticks and keyboard tooltip timestamp match timezone-aware formatters in EN
  const xTickLabelsEn = Array.from(root.querySelectorAll(".kc-x-lbl")).map((n) => textOf(n).trim());
  assert.equal(xTickLabelsEn.length, 5);
  assert.equal(xTickLabelsEn[0], formatAxisTime(nowMs - 6 * HOUR_MS, "6h", "en"));
  assert.equal(xTickLabelsEn[4], formatAxisTime(nowMs, "6h", "en"));

  const plotWrap = requireEl(root, ".cc-plot-wrap");
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tt-time")).includes(formatTooltipTime(tEarly, "6h", "en")));

  // Unavailable VPD sensor hides the bullet needle while keeping the target band visible
  el.hass = makeHass("en", "unavailable");
  await settle(el);
  assert.equal(root.querySelector(".cc-bullet-needle"), null);
  assert.ok(root.querySelector(".kc-gauge-band"));

  // Temp tab shows "above" needle; RH tab shows "above_ceiling" needle + danger zone + ceiling tick
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="temp"]').click();
  await settle(el);
  assert.ok(root.querySelector(".cc-bullet-needle.is-above"));

  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="rh"]').click();
  await settle(el);
  assert.ok(root.querySelector(".cc-bullet-needle.is-above_ceiling"));
  assert.ok(root.querySelector(".cc-bullet-zone.is-danger"));
  assert.ok(root.querySelector(".cc-bullet-ceil-tick"));

  // Switching to DE updates bullet ARIA, X-axis, and tooltip formatting consistently across timezones
  el.setConfig({ growbox: "Gap Tent", default_metric: "rh", default_range: "6h", language: "de" });
  el.hass = makeHass("de", "0.72");
  await settle(el);
  const rhBulletDe = requireEl(root, ".cc-bullet");
  assert.ok(rhBulletDe.getAttribute("aria-label")?.includes("66,4\u00a0%"));
  assert.ok(rhBulletDe.getAttribute("aria-label")?.includes("45–55\u00a0%"));
  const xTickLabelsDe = Array.from(root.querySelectorAll(".kc-x-lbl")).map((n) => textOf(n).trim());
  assert.equal(xTickLabelsDe[0], formatAxisTime(nowMs - 6 * HOUR_MS, "6h", "de"));
  assert.equal(xTickLabelsDe[4], formatAxisTime(nowMs, "6h", "de"));
  requireEl(root, ".cc-plot-wrap").dispatchEvent(
    new KeyboardEvent("keydown", { key: "End", bubbles: true }),
  );
  await settle(el);
  assert.ok(
    textOf(requireEl(root, ".cc-tt-time")).includes(formatTooltipTime(tLatest, "6h", "de")),
  );
});

test("Lit Climate Chart isolates marker fetches from metric switches, handles stale races/errors, toggles Events, and navigates via activity_path", async () => {
  freezeClock(FIXED_NOW_MS);
  const nowMs = FIXED_NOW_MS;
  const targetsPayload: ClimateTargetsPayload = {
    found: true,
    language: "de",
    entry_id: "e-act",
    growbox: "Blütezelt",
    phase: "early_flower",
    phase_label: "Frühe Blüte",
    entities: {
      vpd: "sensor.act_vpd",
      temp: "sensor.act_temp",
      rh: "sensor.act_rh",
    },
    live: { vpd_kpa: 1.2, temp_c: 24.5, rh_pct: 52.0 },
    targets: {
      vpd_kpa: [1.0, 1.35],
      day_temp_c: [23.0, 26.0],
      night_temp_c: [19.0, 21.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 60.0,
    },
    server_now_utc: new Date(nowMs).toISOString(),
  };

  let markerMode: "normal" | "empty" | "error" | "deferred_7d" = "normal";
  const deferred7d = createDeferred<unknown>();
  const markerCalls: Record<string, unknown>[] = [];

  const mock = createMockHass({
    language: "de",
    states: {
      "sensor.act_vpd": { state: "1.20" },
      "sensor.act_temp": { state: "24.5" },
      "sensor.act_rh": { state: "52.0" },
    },
    callWS: (msg) => {
      if (msg.type === "kraut_control/climate_targets") {
        return targetsPayload;
      }
      if (msg.type === "kraut_control/activity_history") {
        markerCalls.push(msg);
        if (markerMode === "error") {
          throw new Error("Activity service temporarily down");
        }
        if (markerMode === "empty") {
          return { found: true, markers: [] };
        }
        if (markerMode === "deferred_7d" && msg.range === "7d") {
          return deferred7d.promise;
        }
        return {
          found: true,
          markers: [
            {
              id: "m1",
              timestamp_utc: new Date(nowMs - 12 * HOUR_MS).toISOString(),
              tone: "critical",
              kind: "safety",
              reason_key: "emergency_thermal_cutoff",
              icon: "mdi:alert",
              message: "Übertemperatur-Notabschaltung",
              zone_name: "Blütezelt",
              priority: "P0",
            },
          ],
        };
      }
      if (msg.type === "recorder/statistics_during_period") {
        const sid = firstId(msg.statistic_ids);
        return {
          [sid]: [
            { start: nowMs - 48 * HOUR_MS, mean: 1.15, min: 1.0, max: 1.3 },
            { start: nowMs - 2 * HOUR_MS, mean: 1.2, min: 1.1, max: 1.25 },
          ],
        };
      }
      const eid = firstId(msg.entity_ids);
      // Sparse points leaving a huge flat gap around nowMs - 12h so pointer mid-gap matching is exercised.
      return {
        [eid]: [
          { s: "1.10", lu: (nowMs - 22 * HOUR_MS) / 1000 },
          { s: "1.20", lu: (nowMs - 60_000) / 1000 },
        ],
      };
    },
  });

  const el = await mountCard(KrautControlClimateChartCard, {
    config: {
      growbox: "Blütezelt",
      default_metric: "vpd",
      default_range: "24h",
      activity_path: "blutezelt-activity",
      language: "de",
    },
    hass: mock.hass,
  });

  const root = shadowRootOf(el);
  assert.equal(markerCalls.length, 1);
  assert.equal(markerCalls[0].scope, "growbox");
  assert.equal(markerCalls[0].range, "24h");
  assert.equal(markerCalls[0].markers_only, true);
  assert.equal(markerCalls[0].growbox, "Blütezelt");

  // Events chip is ON by default and pins + hairlines render immediately.
  const eventsBtn = requireEl<HTMLButtonElement>(
    root,
    'button.cc-events-toggle[data-action="toggle-events"]',
  );
  assert.equal(eventsBtn.getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelectorAll(".cc-event-pin").length, 1);
  assert.equal(root.querySelectorAll("line.cc-event-hairline").length, 1);

  // Pointer mid-gap hover (50% across 24h = nowMs - 12h) matches the marker despite 10h gap to nearest sample!
  const plotWrap = requireEl(root, ".cc-plot-wrap");
  spyPlotRect(plotWrap, 400, 168);
  plotWrap.dispatchEvent(new PointerEvent("pointerdown", { clientX: 200, bubbles: true }));
  await settle(el);
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("Übertemperatur-Notabschaltung"));
  assert.ok(textOf(requireEl(root, ".cc-tooltip")).includes("P0"));

  // Keyboard Home (index 0) surfaces event summary via Voronoi matching in the SR live region.
  plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await settle(el);
  assert.ok(
    textOf(requireEl(root, '[data-sr-live="true"]')).includes("Übertemperatur-Notabschaltung"),
  );

  // Toggling Events OFF hides pins, hairlines, and tooltip event rows.
  eventsBtn.click();
  await settle(el);
  assert.equal(eventsBtn.getAttribute("aria-pressed"), "false");
  assert.equal(root.querySelectorAll(".cc-event-pin").length, 0);
  assert.equal(root.querySelectorAll("line.cc-event-hairline").length, 0);
  assert.equal(root.querySelector(".cc-tt-events"), null);
  eventsBtn.click();
  await settle(el);
  assert.equal(root.querySelectorAll(".cc-event-pin").length, 1);

  // Switching VPD -> Temp -> RH must NOT trigger any marker refetch!
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="temp"]').click();
  await settle(el);
  requireEl<HTMLButtonElement>(root, 'button.cc-tab[data-metric="rh"]').click();
  await settle(el);
  assert.equal(markerCalls.length, 1);

  // Switching 24h -> 7d (deferred) -> 6h invalidates the stale 7d marker response!
  markerMode = "deferred_7d";
  requireEl<HTMLButtonElement>(root, 'button.cc-range-btn[data-range="7d"]').click();
  await settle(el);
  assert.equal(markerCalls.length, 2);
  markerMode = "empty";
  requireEl<HTMLButtonElement>(root, 'button.cc-range-btn[data-range="6h"]').click();
  await settle(el);
  assert.equal(markerCalls.length, 3);
  assert.equal(root.querySelector(".cc-events-toggle"), null);
  // Legend retains .has-markers for zero-CLS even when 6h has 0 markers.
  assert.ok(requireEl(root, ".cc-legend").classList.contains("has-markers"));

  // Resolve stale 7d markers now -> must be discarded!
  deferred7d.resolve({
    found: true,
    markers: [
      {
        id: "stale-7d",
        timestamp_utc: new Date(nowMs - HOUR_MS).toISOString(),
        tone: "critical",
        kind: "safety",
        reason_key: "emergency_fire_shutdown",
        icon: "mdi:fire",
        message: "Stale 7d marker",
        zone_name: "Blütezelt",
        priority: "P0",
      },
    ],
  });
  await settle(el);
  assert.equal(root.querySelectorAll(".cc-event-pin").length, 0);

  // Failing activity_history degrades silently with ZERO error banner!
  markerMode = "error";
  el.setConfig({
    growbox: "Blütezelt",
    default_metric: "rh",
    default_range: "24h",
    activity_path: "blutezelt-activity",
    language: "de",
  });
  await settle(el);
  assert.equal(root.querySelector(".cc-series-error"), null);
  assert.equal(root.querySelector(".kc-error-box"), null);
  assert.equal(root.querySelectorAll(".cc-event-pin").length, 0);

  // External activity_path button sits in .cc-controls (outside .cc-plot-wrap) and navigates cleanly.
  const activityBtn = requireEl<HTMLButtonElement>(
    root,
    '.cc-controls button.cc-activity-btn[data-action="open-activity"]',
  );
  assert.equal(plotWrap.contains(activityBtn), false);
  const prevPath = window.location.pathname;
  window.history.replaceState(null, "", "/kraut-control/blutezelt");
  let locationChanged = 0;
  const onLoc = (): void => {
    locationChanged += 1;
  };
  window.addEventListener("location-changed", onLoc);
  registerCleanup(() => {
    window.removeEventListener("location-changed", onLoc);
    window.history.replaceState(null, "", prevPath);
  });
  activityBtn.click();
  assert.equal(window.location.pathname, "/kraut-control/blutezelt-activity");
  assert.equal(locationChanged, 1);

  // Unsafe activity_path is sanitized away and hides the button.
  el.setConfig({
    growbox: "Blütezelt",
    default_metric: "rh",
    default_range: "24h",
    activity_path: "javascript:alert(1)",
    language: "de",
  });
  await settle(el);
  assert.equal(root.querySelector(".cc-activity-btn"), null);

  // Entity-only Lung-Room chart forwards entity_id and scope="lung_room" in activity_history.
  const lungMarkerCalls: Record<string, unknown>[] = [];
  const lungEl = await mountCard(KrautControlClimateChartCard, {
    config: { entity: "sensor.lung_room_status", scope: "lung_room", language: "en" },
    hass: createMockHass({
      language: "en",
      states: { "sensor.lung_temp": { state: "21.5" } },
      callWS: (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return {
            found: true,
            language: "en",
            scope: "lung_room",
            entities: { temp: "sensor.lung_temp" },
            live: { temp_c: 21.5 },
            targets: {
              vpd_kpa: null,
              day_temp_c: [19, 23],
              night_temp_c: [19, 23],
              rh_pct: null,
              hard_max_rh_pct: 65,
            },
            server_now_utc: new Date(nowMs).toISOString(),
          } satisfies ClimateTargetsPayload;
        }
        if (msg.type === "kraut_control/activity_history") {
          lungMarkerCalls.push(msg);
          return { found: true, markers: [] };
        }
        return { "sensor.lung_temp": [{ s: "21.5", lu: (nowMs - HOUR_MS) / 1000 }] };
      },
    }).hass,
  });
  assert.equal(lungMarkerCalls.length, 1);
  assert.equal(lungMarkerCalls[0].entity_id, "sensor.lung_room_status");
  assert.equal(lungMarkerCalls[0].scope, "lung_room");
  assert.equal(lungMarkerCalls[0].markers_only, true);
  assert.equal(shadowRootOf(lungEl).querySelector(".cc-events-toggle"), null);
});
