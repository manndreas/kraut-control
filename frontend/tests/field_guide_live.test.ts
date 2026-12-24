import assert from "node:assert/strict";
import { nothing, render, type TemplateResult } from "lit";
import { describe, it } from "vitest";

import {
  dliLiveBadgeClass,
  readLiveTent,
  renderDiagLiveTemplate,
  renderTargetsExtraLiveBar,
} from "../src/cards/field_guide/live.ts";
import type { LiveTentReading } from "../src/cards/field_guide/types.ts";
import { escapeHtml } from "../src/markdown.ts";
import type { HomeAssistant, TentContext } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const ui = enLocale.ui;

function makeHass(
  states?: Record<string, { state: string; attributes?: Record<string, unknown> }>,
): HomeAssistant {
  return {
    states,
    callWS: async <T = unknown>() => null as T,
  };
}

function makeLive(overrides: Partial<LiveTentReading> = {}): LiveTentReading {
  return {
    temp: null,
    rh: null,
    vpd: null,
    dpSpread: null,
    condRisk: null,
    dli: null,
    ppfd: null,
    dryingEq: null,
    roomTemp: null,
    roomRh: null,
    isLightsOn: true,
    leafOffset: -1.5,
    hoursOn: 12,
    zones: [],
    jars: [],
    tentName: "Flower Tent",
    ...overrides,
  };
}

function renderToDiv(tpl: TemplateResult | typeof nothing): HTMLDivElement {
  const container = document.createElement("div");
  render(tpl, container);
  return container;
}

describe("escapeHtml", () => {
  it("escapes HTML special characters and handles nullish/numeric inputs", () => {
    assert.equal(escapeHtml(`& < > " '`), "&amp; &lt; &gt; &quot; &#39;");
    assert.equal(escapeHtml(null), "");
    assert.equal(escapeHtml(undefined), "");
    assert.equal(escapeHtml(42), "42");
  });
});

describe("readLiveTent", () => {
  it("returns null when tent context is null", () => {
    assert.equal(readLiveTent(null, makeHass({})), null);
  });

  it("reads live numeric, boolean, status, zone, and jar entities from hass", () => {
    const ctx: TentContext = {
      name: "Flower Tent",
      is_lights_on: false,
      day_leaf_offset_c: -2.0,
      night_leaf_offset_c: -0.5,
      targets: { hours_on: 12 },
      entities: {
        status: "sensor.flower_status",
        temp: "sensor.flower_temp",
        rh: "sensor.flower_rh",
        vpd: "sensor.flower_vpd",
        dp_spread: "sensor.flower_dp_spread",
        condensation_risk: "binary_sensor.flower_cond",
        dli: "sensor.flower_dli",
        ppfd: "sensor.flower_ppfd",
        drying_eq: "binary_sensor.flower_drying_eq",
        room_temp: "sensor.room_temp",
        room_rh: "sensor.room_rh",
        zones: [
          {
            name: "Pot A",
            substrate: "coco_rockwool",
            vwc: "sensor.pot_a_vwc",
            ec: "sensor.pot_a_ec",
            ph: "sensor.pot_a_ph",
            water_temp: "sensor.pot_a_water_temp",
          },
        ],
        jars: [
          { name: "Jar 1", rh: "sensor.jar_1_rh", burp_threshold: 65 },
          { name: "Jar 2", rh: "sensor.jar_2_rh" },
        ],
      },
      snapshot: {
        air_temp_c: 20,
        rh_pct: 50,
        leaf_offset_c: -1.2,
        ppfd: 600,
        hours_on: 18,
        room_temp_c: 19,
        room_rh_pct: 40,
      },
    };
    const hass = makeHass({
      "sensor.flower_status": { state: "ok", attributes: { is_lights_on: true } },
      "sensor.flower_temp": { state: "25.4" },
      "sensor.flower_rh": { state: "52" },
      "sensor.flower_vpd": { state: "1.31" },
      "sensor.flower_dp_spread": { state: "4.2" },
      "binary_sensor.flower_cond": { state: "on" },
      "sensor.flower_dli": { state: "41.5" },
      "sensor.flower_ppfd": { state: "950" },
      "binary_sensor.flower_drying_eq": { state: "off" },
      "sensor.room_temp": { state: "21.0" },
      "sensor.room_rh": { state: "45" },
      "sensor.pot_a_vwc": { state: "55.5" },
      "sensor.pot_a_ec": { state: "1.8" },
      "sensor.pot_a_ph": { state: "5.9" },
      "sensor.pot_a_water_temp": { state: "20.2" },
      "sensor.jar_1_rh": { state: "66" },
      "sensor.jar_2_rh": { state: "unavailable" },
    });

    const reading = readLiveTent(ctx, hass);
    assert.ok(reading);
    assert.equal(reading.temp, 25.4);
    assert.equal(reading.rh, 52);
    assert.equal(reading.vpd, 1.31);
    assert.equal(reading.dpSpread, 4.2);
    assert.equal(reading.condRisk, true);
    assert.equal(reading.dli, 41.5);
    assert.equal(reading.ppfd, 950);
    assert.equal(reading.dryingEq, false);
    assert.equal(reading.roomTemp, 21.0);
    assert.equal(reading.roomRh, 45);
    assert.equal(reading.isLightsOn, true);
    // Live lights flipped off->on vs snapshot: use live day_leaf_offset_c (-2.0)
    assert.equal(reading.leafOffset, -2.0);
    assert.equal(reading.hoursOn, 12);

    // When live light state matches snapshot light state, IR/snapshot leaf_offset_c is preserved
    const matchingCtx: TentContext = { ...ctx, is_lights_on: true };
    const matchingReading = readLiveTent(matchingCtx, hass);
    assert.equal(matchingReading?.leafOffset, -1.2);

    // Live lights flipped on->off vs snapshot: switch to night_leaf_offset_c (-0.5)
    const nightHass = makeHass({
      "sensor.flower_status": { state: "ok", attributes: { is_lights_on: false } },
      "sensor.flower_temp": { state: "20.0" },
      "sensor.flower_rh": { state: "55" },
    });
    const nightReading = readLiveTent(matchingCtx, nightHass);
    assert.equal(nightReading?.isLightsOn, false);
    assert.equal(nightReading?.leafOffset, -0.5);
    assert.equal(reading.tentName, "Flower Tent");
    assert.deepEqual(reading.zones, [
      {
        name: "Pot A",
        substrate: "coco_rockwool",
        vwc: 55.5,
        ec: 1.8,
        ph: 5.9,
        waterTemp: 20.2,
      },
    ]);
    assert.deepEqual(reading.jars, [
      { name: "Jar 1", rh: 66, burpThreshold: 65 },
      { name: "Jar 2", rh: null, burpThreshold: 64 },
    ]);
  });

  it("returns null for configured unavailable/unknown sensors and falls back to snapshot only when entity IDs are omitted", () => {
    const ctx: TentContext = {
      name: "Veg Tent",
      is_lights_on: false,
      night_leaf_offset_c: -0.4,
      entities: {
        temp: "sensor.temp",
        rh: "sensor.rh",
        vpd: "sensor.vpd",
        condensation_risk: "binary_sensor.cond",
        drying_eq: "binary_sensor.eq",
        ppfd: "sensor.ppfd",
        room_temp: "sensor.room_t",
        room_rh: "sensor.room_rh",
      },
      snapshot: {
        air_temp_c: 24,
        rh_pct: 60,
        ppfd: 500,
        hours_on: 18,
        room_temp_c: 20,
        room_rh_pct: 48,
      },
    };
    const hass = makeHass({
      "sensor.temp": { state: "unavailable" },
      "sensor.rh": { state: "unknown" },
      "sensor.vpd": { state: "not-a-number" },
      "binary_sensor.cond": { state: "unknown" },
      "binary_sensor.eq": { state: "unavailable" },
    });

    // Configured entities that are unavailable/unknown/missing must stay null (no stale snapshot mask).
    const reading = readLiveTent(ctx, hass);
    assert.ok(reading);
    assert.equal(reading.temp, null);
    assert.equal(reading.rh, null);
    assert.equal(reading.vpd, null);
    assert.equal(reading.condRisk, null);
    assert.equal(reading.dryingEq, null);
    assert.equal(reading.ppfd, null);
    assert.equal(reading.roomTemp, null);
    assert.equal(reading.roomRh, null);
    assert.equal(reading.dpSpread, null);
    assert.equal(reading.isLightsOn, false);
    assert.equal(reading.leafOffset, -0.4);
    assert.equal(reading.hoursOn, 18);

    // When entity IDs are not configured, fall back to hydration snapshot values cleanly.
    const unconfiguredReading = readLiveTent({ ...ctx, entities: {} }, hass);
    assert.ok(unconfiguredReading);
    assert.equal(unconfiguredReading.temp, 24);
    assert.equal(unconfiguredReading.rh, 60);
    assert.equal(unconfiguredReading.ppfd, 500);
    assert.equal(unconfiguredReading.roomTemp, 20);
    assert.equal(unconfiguredReading.roomRh, 48);
    assert.ok(
      unconfiguredReading.dpSpread !== null &&
        unconfiguredReading.dpSpread > 7 &&
        unconfiguredReading.dpSpread < 9,
    );
  });

  it("uses default leaf offsets and null fallbacks when entities, snapshot, and hass are missing", () => {
    const dayDefault = readLiveTent({ name: "Minimal Day" }, null);
    assert.ok(dayDefault);
    assert.equal(dayDefault.isLightsOn, true);
    assert.equal(dayDefault.leafOffset, -1.5);
    assert.equal(dayDefault.temp, null);
    assert.equal(dayDefault.rh, null);
    assert.equal(dayDefault.dpSpread, null);
    assert.equal(dayDefault.hoursOn, null);
    assert.deepEqual(dayDefault.zones, []);
    assert.deepEqual(dayDefault.jars, []);

    const dayConfigured = readLiveTent(
      { name: "Day Offset", day_leaf_offset_c: -2.2, snapshot: { air_temp_c: 25, rh_pct: 0 } },
      undefined,
    );
    assert.ok(dayConfigured);
    assert.equal(dayConfigured.leafOffset, -2.2);
    assert.equal(dayConfigured.dpSpread, null);

    const nightDefault = readLiveTent({ name: "Minimal Night", is_lights_on: false }, makeHass());
    assert.ok(nightDefault);
    assert.equal(nightDefault.isLightsOn, false);
    assert.equal(nightDefault.leafOffset, 0.0);
  });
});

describe("dliLiveBadgeClass", () => {
  it("classifies DLI against target bands and handles invalid bands or non-finite values", () => {
    assert.equal(dliLiveBadgeClass(30, null), "badge-soft");
    assert.equal(dliLiveBadgeClass(30, undefined), "badge-soft");
    assert.equal(dliLiveBadgeClass(30, [] as unknown as [number, number]), "badge-soft");
    assert.equal(dliLiveBadgeClass(Number.NaN, [30, 40]), "badge-soft");
    assert.equal(dliLiveBadgeClass(20, [30, 40]), "badge-soft");
    assert.equal(dliLiveBadgeClass(30, [30, 40]), "badge-ok");
    assert.equal(dliLiveBadgeClass(40, [30, 40]), "badge-ok");
    assert.equal(dliLiveBadgeClass(43, [30, 40]), "badge-warn");
    assert.equal(dliLiveBadgeClass(45, [30, 40]), "badge-warn");
    assert.equal(dliLiveBadgeClass(46, [30, 40]), "badge-danger");
  });
});

describe("renderTargetsExtraLiveBar", () => {
  it("returns nothing when ctx/live is missing or when no supplementary metrics exist", () => {
    assert.equal(renderTargetsExtraLiveBar(null, makeLive(), ui, "."), nothing);
    assert.equal(renderTargetsExtraLiveBar({ name: "Tent" }, null, ui, "."), nothing);
    assert.equal(renderTargetsExtraLiveBar({ name: "Tent" }, makeLive(), ui, "."), nothing);
  });

  it("renders dew-point spread severities, root-zone probes, drying eq, and curing jars", () => {
    const ctx: TentContext = {
      name: "Drying Tent",
      phase: "drying",
      targets: { dp_spread_c: 3.0 },
    };
    const live = makeLive({
      dpSpread: 3.5,
      dryingEq: true,
      zones: [
        {
          name: "Coco 1",
          substrate: "coco_rockwool",
          vwc: 54.2,
          ph: 5.9,
          ec: 1.65,
          waterTemp: 20.0,
        },
        {
          name: "Soil 2",
          substrate: "standard_soil",
          vwc: null,
          ph: 6.4,
          ec: null,
          waterTemp: null,
        },
        {
          name: "Sensorless",
          substrate: "standard_soil",
          vwc: null,
          ph: null,
          ec: null,
          waterTemp: null,
        },
      ],
      jars: [
        { name: "Jar A", rh: 66.0, burpThreshold: 64 },
        { name: "Jar B", rh: 60.5, burpThreshold: 64 },
        { name: "Jar Empty", rh: null, burpThreshold: 64 },
      ],
    });

    const el = renderToDiv(renderTargetsExtraLiveBar(ctx, live, ui, ","));
    assert.ok(el.textContent?.includes("Drying Tent:"));
    assert.ok(el.querySelector('.targets-extra-head ha-icon[icon="mdi:pulse"]'));
    assert.ok(el.textContent?.includes("3,5 °C"));
    assert.ok(el.textContent?.includes("Coco 1 · VWC"));
    assert.ok(el.textContent?.includes("54,2\u00a0%"));
    assert.ok(el.textContent?.includes("Coco 1 · pH"));
    assert.ok(el.textContent?.includes("5,90"));
    assert.ok(el.textContent?.includes("Soil 2 · pH"));
    assert.ok(el.textContent?.includes("6,40"));
    assert.ok(el.textContent?.includes("1,65 mS/cm"));
    assert.ok(el.textContent?.includes("20,0 °C"));
    assert.ok(el.textContent?.includes(ui.live_eq_ready));
    assert.ok(!el.textContent?.includes("✓"));
    assert.ok(el.querySelector('ha-icon[icon="mdi:check-circle-outline"]'));
    assert.ok(el.textContent?.includes("Jar A"));
    assert.ok(el.textContent?.includes("66,0\u00a0%"));
    assert.ok(el.textContent?.includes("Jar B"));
    assert.ok(!el.textContent?.includes("Jar Empty"));

    const tones = Array.from(el.querySelectorAll(".targets-extra-item")).map((b) =>
      b.getAttribute("data-tone"),
    );
    assert.ok(tones.includes("is-ok"));
    assert.ok(tones.includes("is-danger"));
    assert.ok(tones.includes("is-soft"));

    const titles = Array.from(el.querySelectorAll(".targets-extra-item")).map((n) =>
      n.getAttribute("title"),
    );
    assert.ok(titles.includes(ui.live_burp_due));
    assert.ok(titles.includes(ui.live_jar_ok));

    // Clickable entity drill-down via onOpenEntity callback
    const opened: string[] = [];
    const clickableEl = renderToDiv(
      renderTargetsExtraLiveBar(
        {
          ...ctx,
          entities: {
            dp_spread: "sensor.dry_dp",
            drying_eq: "binary_sensor.dry_eq",
            zones: [
              {
                name: "Coco 1",
                substrate: "coco_rockwool",
                vwc: "sensor.coco1_vwc",
                ph: "sensor.coco1_ph",
                ec: "sensor.coco1_ec",
                water_temp: "sensor.coco1_h2o",
              },
            ],
            jars: [{ name: "Jar A", rh: "sensor.jar_a_rh", burp_threshold: 64 }],
          },
        },
        live,
        ui,
        ",",
        (entityId) => opened.push(entityId),
      ),
    );
    const jarBtn = clickableEl.querySelector<HTMLButtonElement>(
      'button.targets-extra-item[data-entity-id="sensor.jar_a_rh"]',
    );
    assert.ok(jarBtn);
    assert.ok(jarBtn.querySelector('ha-icon[icon="mdi:open-in-new"]'));
    jarBtn.click();
    const dpBtn = clickableEl.querySelector<HTMLButtonElement>(
      'button.targets-extra-item[data-entity-id="sensor.dry_dp"]',
    );
    assert.ok(dpBtn);
    dpBtn.click();
    assert.deepEqual(opened, ["sensor.jar_a_rh", "sensor.dry_dp"]);
  });

  it("renders warn and danger dew-point spread chips and pending drying equilibrium", () => {
    const warnEl = renderToDiv(
      renderTargetsExtraLiveBar(
        { name: "Tent", phase: "drying" },
        makeLive({ dpSpread: 2.0, dryingEq: false }),
        ui,
        ".",
      ),
    );
    const warnTones = Array.from(warnEl.querySelectorAll(".targets-extra-item")).map((b) =>
      b.getAttribute("data-tone"),
    );
    assert.ok(warnTones.includes("is-warn"));
    assert.ok(warnTones.includes("is-soft"));
    assert.ok(warnEl.querySelector('ha-icon[icon="mdi:alert-outline"]'));
    assert.ok(warnEl.textContent?.includes(ui.live_eq_pending));

    const dangerEl = renderToDiv(
      renderTargetsExtraLiveBar(
        { name: "Tent", phase: "early_flower", targets: { dp_spread_c: 3.0 } },
        makeLive({ dpSpread: 1.5, dryingEq: true }),
        ui,
        ".",
      ),
    );
    const dangerTones = Array.from(dangerEl.querySelectorAll(".targets-extra-item")).map((b) =>
      b.getAttribute("data-tone"),
    );
    assert.ok(dangerTones.includes("is-danger"));
    assert.ok(dangerEl.querySelector('ha-icon[icon="mdi:alert-circle-outline"]'));
    assert.ok(!dangerEl.textContent?.includes("60/60"));
  });
});

describe("renderDiagLiveTemplate", () => {
  const baseCtx: TentContext = {
    name: "Main Tent",
    targets: {
      day_temp_c: [24, 26],
      night_temp_c: [19, 21],
      rh_pct: [48, 55],
      max_rh_pct: 60,
      vpd_kpa: [1.1, 1.4],
      dli: [35, 45],
      ppfd: [700, 900],
      dp_spread_c: 3.0,
    },
  };

  it("returns nothing when ctx or live is missing", () => {
    assert.equal(renderDiagLiveTemplate(null, makeLive(), "light_stress", ui, "."), nothing);
    assert.equal(renderDiagLiveTemplate(baseCtx, null, "light_stress", ui, "."), nothing);
  });

  it("renders light_heat chips with PPFD priority, DLI fallback, night temp band, and unknown symptom fallback", () => {
    const withPpfd = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({ temp: 25.0, vpd: 1.25, ppfd: 820.4, dli: 40, isLightsOn: true }),
        "light_stress",
        ui,
        ".",
      ),
    );
    assert.ok(withPpfd.textContent?.includes("Main Tent"));
    assert.ok(withPpfd.textContent?.includes("25.0 °C"));
    assert.ok(withPpfd.textContent?.includes("1.25 kPa"));
    assert.ok(withPpfd.textContent?.includes("820 µmol"));
    assert.ok(!withPpfd.textContent?.includes("mol/m²/d"));

    const withDliAndNight = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({ temp: 20.0, dli: 38.5, isLightsOn: false }),
        "unknown_symptom_id",
        ui,
        ".",
      ),
    );
    assert.ok(withDliAndNight.textContent?.includes("20.0 °C"));
    assert.ok(withDliAndNight.textContent?.includes("38.5 mol/m²/d"));
    assert.ok(withDliAndNight.querySelector('.diag-live-head ha-icon[icon="mdi:pulse"]'));
    assert.ok(!withDliAndNight.textContent?.includes("⚡"));
    const tempChip = withDliAndNight.querySelector(".diag-live-chip");
    assert.equal(tempChip?.getAttribute("data-tone"), "is-ok");
    assert.ok(tempChip?.getAttribute("title")?.includes("Target: 19.0–21.0 °C"));

    // Clickable entity drill-down with more-info callback vs static fallback when entityId is absent
    const opened: string[] = [];
    const clickableEl = renderToDiv(
      renderDiagLiveTemplate(
        {
          ...baseCtx,
          entities: {
            temp: "sensor.t1_temp",
            vpd: "sensor.t1_vpd",
            ppfd: "sensor.t1_ppfd",
          },
        },
        makeLive({ temp: 26.8, vpd: 1.32, ppfd: 860, isLightsOn: true }),
        "light_stress",
        ui,
        ".",
        (entityId) => opened.push(entityId),
      ),
    );
    const warnTempBtn = clickableEl.querySelector<HTMLButtonElement>(
      'button.diag-live-chip[data-entity-id="sensor.t1_temp"]',
    );
    assert.ok(warnTempBtn);
    assert.equal(warnTempBtn.getAttribute("data-tone"), "is-warn");
    assert.ok(warnTempBtn.querySelector('ha-icon[icon="mdi:alert-outline"]'));
    assert.ok(warnTempBtn.querySelector('ha-icon[icon="mdi:open-in-new"]'));
    assert.ok(warnTempBtn.getAttribute("title")?.includes("Open details"));
    warnTempBtn.click();
    assert.deepEqual(opened, ["sensor.t1_temp"]);

    assert.equal(
      renderDiagLiveTemplate({ name: "Empty" }, makeLive(), "light_stress", ui, "."),
      nothing,
    );
  });

  it("renders nutrients_vpd chips for VPD, coco/soil pH, and EC", () => {
    const el = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({
          vpd: 1.2,
          zones: [
            {
              name: "Coco",
              substrate: "coco_rockwool",
              vwc: null,
              ph: 5.8,
              ec: 1.7,
              waterTemp: null,
            },
            {
              name: "Soil",
              substrate: "standard_soil",
              vwc: null,
              ph: 6.5,
              ec: null,
              waterTemp: null,
            },
            {
              name: "EC Only",
              substrate: "standard_soil",
              vwc: null,
              ph: null,
              ec: 1.4,
              waterTemp: null,
            },
          ],
        }),
        "ca_def",
        ui,
        ".",
      ),
    );
    assert.ok(el.textContent?.includes("1.20 kPa"));
    assert.ok(el.textContent?.includes("Coco · pH"));
    assert.ok(el.textContent?.includes("5.80"));
    assert.ok(el.textContent?.includes("Coco · EC"));
    assert.ok(el.textContent?.includes("1.70 mS/cm"));
    assert.ok(el.textContent?.includes("Soil · pH"));
    assert.ok(el.textContent?.includes("6.50"));

    assert.equal(renderDiagLiveTemplate(baseCtx, makeLive(), "ca_def", ui, "."), nothing);
  });

  it("renders mold chips for RH cap breach, normal RH band, dew-point spread, and condensation risk", () => {
    const highRisk = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({ rh: 65, dpSpread: 1.8, condRisk: true }),
        "botrytis",
        ui,
        ".",
      ),
    );
    assert.ok(highRisk.textContent?.includes("65%"));
    assert.ok(highRisk.textContent?.includes("1.8 °C"));
    assert.ok(highRisk.textContent?.includes(ui.condensation_on));
    const dangerTones = Array.from(highRisk.querySelectorAll(".diag-live-chip")).map((b) =>
      b.getAttribute("data-tone"),
    );
    assert.deepEqual(dangerTones, ["is-danger", "is-danger", "is-danger"]);
    assert.equal(
      highRisk.querySelectorAll('.diag-live-chip ha-icon[icon="mdi:alert-circle-outline"]').length,
      3,
    );

    const safe = renderToDiv(
      renderDiagLiveTemplate(
        {
          name: "Safe Tent",
          targets: { rh_pct: [48, 55] },
          entities: { rh: "sensor.safe_rh", condensation_risk: "binary_sensor.safe_cond" },
        },
        makeLive({ rh: 52, dpSpread: 3.5, condRisk: false }),
        "pm",
        ui,
        ".",
        () => {},
      ),
    );
    assert.ok(safe.textContent?.includes("52%"));
    assert.ok(safe.textContent?.includes("3.5 °C"));
    assert.ok(safe.textContent?.includes(ui.condensation_off));
    const okTones = Array.from(safe.querySelectorAll(".diag-live-chip")).map((b) =>
      b.getAttribute("data-tone"),
    );
    assert.deepEqual(okTones, ["is-ok", "is-ok", "is-ok"]);
    // Derived dew-point spread has no entity ID -> renders static span; rh & cond render clickable buttons
    assert.equal(safe.querySelectorAll("button.diag-live-chip").length, 2);
    assert.equal(safe.querySelectorAll("span.diag-live-chip").length, 1);

    assert.equal(renderDiagLiveTemplate(baseCtx, makeLive(), "botrytis", ui, "."), nothing);
  });

  it("renders roots chips for VWC/water temp and falls back to air temp when no zone probes exist", () => {
    const withZones = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({
          temp: 25,
          zones: [
            {
              name: "Bed 1",
              substrate: "living_soil",
              vwc: 52.3,
              ec: null,
              ph: null,
              waterTemp: 19.5,
            },
            {
              name: "Bed 2",
              substrate: "living_soil",
              vwc: null,
              ec: null,
              ph: null,
              waterTemp: null,
            },
          ],
        }),
        "overwater",
        ui,
        ".",
      ),
    );
    assert.ok(withZones.textContent?.includes("Bed 1 · VWC"));
    assert.ok(withZones.textContent?.includes("52.3%"));
    assert.ok(withZones.textContent?.includes("Bed 1 · H₂O"));
    assert.ok(withZones.textContent?.includes("19.5 °C"));
    assert.ok(!withZones.textContent?.includes("25.0 °C"));

    const fallbackTemp = renderToDiv(
      renderDiagLiveTemplate(baseCtx, makeLive({ temp: 24.8 }), "pythium", ui, "."),
    );
    assert.ok(fallbackTemp.textContent?.includes("24.8 °C"));

    assert.equal(renderDiagLiveTemplate(baseCtx, makeLive(), "underwater", ui, "."), nothing);
  });

  it("renders pests chips for air temp and RH", () => {
    const el = renderToDiv(
      renderDiagLiveTemplate(baseCtx, makeLive({ temp: 27.5, rh: 42 }), "mites", ui, "."),
    );
    assert.ok(el.textContent?.includes("27.5 °C"));
    assert.ok(el.textContent?.includes("42%"));

    assert.equal(renderDiagLiveTemplate(baseCtx, makeLive(), "thrips", ui, "."), nothing);
  });

  it("localizes condensation risk chip label via live_dew_mold", () => {
    const deUi = {
      ...ui,
      live_dew_mold: "Taupunkt / Schimmel",
      condensation_on: "Kondensationsrisiko AKTIV!",
      condensation_off: "Kein Kondensationsrisiko",
    };
    const el = renderToDiv(
      renderDiagLiveTemplate(baseCtx, makeLive({ condRisk: true }), "botrytis", deUi, ","),
    );
    assert.ok(el.textContent?.includes("Taupunkt / Schimmel"));
    assert.ok(!el.textContent?.includes("Dew / Mold"));
  });

  it("uses 6.2-6.8 pH target band for living_soil and applies live-progress DLI badge class in diagnostics", () => {
    const lowLivingSoil = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({
          zones: [
            {
              name: "Living Bed",
              substrate: "living_soil",
              vwc: 45,
              ec: null,
              ph: 6.1,
              waterTemp: null,
            },
          ],
        }),
        "ca_def",
        ui,
        ".",
      ),
    );
    // 6.1 is below 6.2-6.8 living_soil band -> warn (not ok as it would be under 6.0-7.0)
    const lowChip = lowLivingSoil.querySelector(".diag-live-chip");
    assert.ok(lowChip?.getAttribute("title")?.includes("6.2–6.8"));
    assert.equal(lowChip?.getAttribute("data-tone"), "is-warn");

    const okLivingSoil = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({
          zones: [
            {
              name: "Living Bed",
              substrate: "living_soil",
              vwc: 45,
              ec: null,
              ph: 6.5,
              waterTemp: null,
            },
          ],
        }),
        "ca_def",
        ui,
        ".",
      ),
    );
    assert.equal(okLivingSoil.querySelector(".diag-live-chip")?.getAttribute("data-tone"), "is-ok");

    // Morning DLI (10 mol vs 35-45 target while lights are on) should NOT show red danger
    const morningDli = renderToDiv(
      renderDiagLiveTemplate(
        {
          ...baseCtx,
          targets: { ...baseCtx.targets, dli: [35, 45] },
        },
        makeLive({ isLightsOn: true, dli: 10, ppfd: null }),
        "light_burn",
        ui,
        ".",
      ),
    );
    assert.equal(morningDli.querySelector('.diag-live-chip[data-tone="is-danger"]'), null);
  });
});

describe("canCaptureAiSnapshotNow", () => {
  it("blocks camera snapshot capture during standby and P0 emergency statuses even if lights_on flips true", async () => {
    const { canCaptureAiSnapshotNow } = await import("../src/cards/field_guide/live.ts");
    const ctx: TentContext = {
      name: "Guard Tent",
      camera_count: 1,
      is_lights_on: false,
      can_capture_snapshot_now: true,
      entities: { status: "sensor.guard_status" },
    };
    for (const blockedState of ["standby", "emergency_leak_lockout", "emergency_thermal_cutoff"]) {
      const live = readLiveTent(ctx, {
        states: {
          "sensor.guard_status": { state: blockedState, attributes: { is_lights_on: true } },
        },
        callWS: async <T = unknown>() => ({}) as T,
      });
      assert.equal(canCaptureAiSnapshotNow(ctx, live), false, `Expected block for ${blockedState}`);
    }
    const okLive = readLiveTent(ctx, {
      states: {
        "sensor.guard_status": { state: "optimal", attributes: { is_lights_on: true } },
      },
      callWS: async <T = unknown>() => ({}) as T,
    });
    assert.equal(canCaptureAiSnapshotNow(ctx, okLive), true);
  });
});
