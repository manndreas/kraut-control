import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nothing, render, type TemplateResult } from "lit";
import { describe, expect, expectTypeOf, it } from "vitest";

import { FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import {
  canCaptureAiSnapshotNow,
  dliLiveBadgeClass,
  readLiveTent,
  renderDiagLiveTemplate,
  renderTargetsExtraLiveBar,
  substratePhBand,
} from "../src/cards/field_guide/live.ts";
import type {
  BadgeToneClass,
  FieldGuideUiStrings,
  LiveTentReading,
} from "../src/cards/field_guide/types.ts";
import type { HomeAssistant, NumberBand, SubstrateReference, TentContext } from "../src/types.ts";
import { createMockHass, loadFieldGuideLocale } from "./dom_helper.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const enUi = loadFieldGuideLocale("en").ui;
const deUi = loadFieldGuideLocale("de").ui;

const PROTO_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "__proto__",
];

function makeHass(
  states?: Record<string, { state: unknown; attributes?: unknown }>,
): HomeAssistant {
  return createMockHass({
    states: states as Record<string, { state: string; attributes?: Record<string, unknown> }>,
    payload: null,
  }).hass;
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
    statusState: "optimal",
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

function parseLocalePhRange(raw: string, decimalSep: "." | ","): NumberBand {
  const normalized = decimalSep === "," ? raw.replaceAll(",", ".") : raw;
  const parts = normalized.split("–").map((s) => Number(s.trim()));
  return [parts[0], parts[1]];
}

describe("substratePhBand SSOT alignment and live override handling", () => {
  it("aligns every built-in substrate pH corridor with FALLBACK_SUBSTRATES", () => {
    for (const sub of FALLBACK_SUBSTRATES) {
      const enBand = parseLocalePhRange(sub.i18n.en.ph_range, ".");
      const deBand = parseLocalePhRange(sub.i18n.de.ph_range, ",");
      expect(enBand).toEqual(deBand);

      const resolved = substratePhBand(sub.substrate);
      expect(resolved).toEqual(enBand);
      expect(Object.isFrozen(resolved)).toBe(true);
      expect(substratePhBand(`  ${sub.substrate}  `)).toEqual(enBand);
      expect(substratePhBand(sub.substrate, FALLBACK_SUBSTRATES)).toEqual(enBand);
    }

    expect(substratePhBand("coco_rockwool")).toEqual([5.6, 6.2]);
    expect(substratePhBand("living_soil")).toEqual([6.2, 6.8]);
    expect(substratePhBand("standard_soil")).toEqual([6.0, 6.8]);
  });

  it("falls back safely to standard_soil for unknown, nullish, empty, and prototype keys", () => {
    const defaultBand = substratePhBand("standard_soil");
    expect(substratePhBand(null)).toEqual(defaultBand);
    expect(substratePhBand(undefined)).toEqual(defaultBand);
    expect(substratePhBand("")).toEqual(defaultBand);
    expect(substratePhBand("   ")).toEqual(defaultBand);
    expect(substratePhBand("unknown_medium")).toEqual(defaultBand);

    for (const protoKey of PROTO_KEYS) {
      expect(substratePhBand(protoKey)).toEqual(defaultBand);
    }
  });

  it("prefers valid live substrates overrides and ignores malformed substrate entries", () => {
    const customSubstrates: SubstrateReference[] = [
      null as unknown as SubstrateReference,
      {
        substrate: "   ",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.5–6.0" } },
      },
      {
        substrate: "no_i18n",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
      },
      {
        substrate: "hydro_dwc",
        veg_vwc_pct: [80, 100],
        flower_vwc_pct: [80, 100],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "6.1-5.5" } },
      },
      {
        substrate: "de_only_sub",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          badLoc: null as unknown as { ph_range: string },
          de: { ph_range: "5,4–6,0" },
        },
      },
      {
        substrate: "bad_en_good_de",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: {
          en: { ph_range: "not-a-band" },
          de: { ph_range: "5,8–6,4" },
        },
      },
      {
        substrate: "overflow_lo",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: `${"9".repeat(400)}–6.8` } },
      },
      {
        substrate: "overflow_hi",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: `6.0–${"9".repeat(400)}` } },
      },
      {
        substrate: "out_of_ph_scale",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "6.0–15.0" } },
      },
      {
        substrate: "non_string_ph",
        veg_vwc_pct: [40, 60],
        flower_vwc_pct: [35, 55],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: 6.2 as unknown as string } },
      },
      {
        substrate: "coco_rockwool",
        veg_vwc_pct: [50, 68],
        flower_vwc_pct: [35, 62],
        pulse_seconds: 12,
        soak_minutes: 4,
        lights_on_delay_min: 90,
        lights_off_cutoff_min: 180,
        i18n: { en: { ph_range: "5.7–6.1" } },
      },
    ];

    expect(substratePhBand("hydro_dwc", customSubstrates)).toEqual([5.5, 6.1]);
    expect(substratePhBand("de_only_sub", customSubstrates)).toEqual([5.4, 6.0]);
    expect(substratePhBand("bad_en_good_de", customSubstrates)).toEqual([5.8, 6.4]);
    expect(substratePhBand("coco_rockwool", customSubstrates)).toEqual([5.7, 6.1]);
    // Falls back to FALLBACK_SUBSTRATES when not present in custom list
    expect(substratePhBand("living_soil", customSubstrates)).toEqual([6.2, 6.8]);
    // Invalid/out-of-scale custom entries fall back to standard_soil
    for (const invalidKey of [
      "no_i18n",
      "overflow_lo",
      "overflow_hi",
      "out_of_ph_scale",
      "non_string_ph",
    ]) {
      expect(substratePhBand(invalidKey, customSubstrates)).toEqual([6.0, 6.8]);
    }

    // Live substrates override flows into Targets and Diagnostics pH chips
    const live = makeLive({
      zones: [
        {
          name: "DWC Tub",
          substrate: "hydro_dwc",
          vwc: null,
          ec: null,
          ph: 5.8,
          waterTemp: null,
        },
      ],
    });
    const ctx: TentContext = { name: "Hydro Tent" };
    const targetsEl = renderToDiv(
      renderTargetsExtraLiveBar(ctx, live, enUi, ".", undefined, customSubstrates),
    );
    const diagEl = renderToDiv(
      renderDiagLiveTemplate(ctx, live, "ca_def", enUi, ".", undefined, customSubstrates),
    );
    expect(targetsEl.querySelector(".diag-live-chip")?.getAttribute("title")).toContain("5.5–6.1");
    expect(targetsEl.querySelector(".diag-live-chip")?.getAttribute("data-tone")).toBe("is-ok");
    expect(diagEl.querySelector(".diag-live-chip")?.getAttribute("title")).toContain("5.5–6.1");
    expect(diagEl.querySelector(".diag-live-chip")?.getAttribute("data-tone")).toBe("is-ok");
  });
});

describe("readLiveTent psychrometric coercion, numeric sanitization, and unit conversion", () => {
  it("coerces non-finite calcMetrics dew-point spread (faulty sensor <= -243.04 °C) to null", () => {
    const atPole = readLiveTent(
      {
        name: "Pole Tent",
        day_leaf_offset_c: 0,
        entities: { temp: "sensor.t", rh: "sensor.h" },
      },
      makeHass({
        "sensor.t": { state: "-243.04" },
        "sensor.h": { state: "55" },
      }),
    );
    expect(atPole?.temp).toBe(-243.04);
    expect(atPole?.dpSpread).toBeNull();

    const belowPole = readLiveTent(
      {
        name: "Cryo Tent",
        entities: { temp: "sensor.t", rh: "sensor.h" },
      },
      makeHass({
        "sensor.t": { state: "-250" },
        "sensor.h": { state: "50" },
      }),
    );
    expect(belowPole?.dpSpread).toBeNull();

    // Valid air temp whose leafOffset pushes leafTemp <= -243.04 °C also coerces to null
    const leafBelowPole = readLiveTent(
      {
        name: "Leaf Pole Tent",
        day_leaf_offset_c: -2.0,
        entities: { temp: "sensor.t", rh: "sensor.h" },
      },
      makeHass({
        "sensor.t": { state: "-242.0" },
        "sensor.h": { state: "50" },
      }),
    );
    expect(leafBelowPole?.dpSpread).toBeNull();

    // Saturated 100% RH yields finite +0 spread (not null, not -0)
    const saturated = readLiveTent(
      {
        name: "Sat Tent",
        day_leaf_offset_c: 0,
        entities: { temp: "sensor.t", rh: "sensor.h" },
      },
      makeHass({
        "sensor.t": { state: "25" },
        "sensor.h": { state: "100" },
      }),
    );
    expect(Object.is(saturated?.dpSpread, 0)).toBe(true);
  });

  it("rejects empty strings, whitespace, booleans, non-finite values, and normalizes -0", () => {
    const ctx: TentContext = {
      name: "  Sanitized Tent  ",
      day_leaf_offset_c: -0,
      night_leaf_offset_c: Number.NaN,
      targets: { hours_on: Number.NaN },
      entities: {
        temp: "sensor.empty",
        rh: "sensor.whitespace",
        vpd: "sensor.bool_true",
        dp_spread: "sensor.bool_false",
        dli: "sensor.inf",
        ppfd: "sensor.neg_zero_str",
        room_temp: "   ",
        room_rh: "sensor.numeric_state",
        zones: [
          {
            name: "Zone 1",
            substrate: "standard_soil",
            vwc: "sensor.nan_num",
            ec: "sensor.obj_state",
            ph: "sensor.trimmed_num",
            water_temp: "sensor.neg_zero_num",
          },
        ],
        jars: [
          { name: "Jar Bad Threshold", rh: "sensor.jar_rh", burp_threshold: Number.NaN },
          { name: "Jar Zero Threshold", rh: "sensor.jar_rh", burp_threshold: 0 },
          { name: "Jar High Threshold", rh: "sensor.jar_rh", burp_threshold: 120 },
          { name: "Jar Valid Threshold", rh: "sensor.jar_rh", burp_threshold: 62.5 },
        ],
      },
      snapshot: {
        room_temp_c: -0,
        leaf_offset_c: -0,
        hours_on: 18,
      },
    };
    const hass = makeHass({
      "sensor.empty": { state: "" },
      "sensor.whitespace": { state: "   \t\n " },
      "sensor.bool_true": { state: true },
      "sensor.bool_false": { state: false },
      "sensor.inf": { state: "Infinity" },
      "sensor.neg_zero_str": { state: " -0.0 " },
      "sensor.numeric_state": { state: 48.5 },
      "sensor.nan_num": { state: Number.NaN },
      "sensor.obj_state": { state: { value: 1.5 } },
      "sensor.trimmed_num": { state: "  6.45  " },
      "sensor.neg_zero_num": { state: -0 },
      "sensor.jar_rh": { state: "61.2" },
    });

    const reading = readLiveTent(ctx, hass);
    expect(reading).not.toBeNull();
    expect(reading?.tentName).toBe("Sanitized Tent");
    expect(reading?.temp).toBeNull();
    expect(reading?.rh).toBeNull();
    expect(reading?.vpd).toBeNull();
    expect(reading?.dpSpread).toBeNull();
    expect(reading?.dli).toBeNull();
    expect(Object.is(reading?.ppfd, 0)).toBe(true);
    // Whitespace-only entity ID falls back to snapshot and normalizes -0 -> +0
    expect(Object.is(reading?.roomTemp, 0)).toBe(true);
    expect(reading?.roomRh).toBe(48.5);
    expect(Object.is(reading?.leafOffset, 0)).toBe(true);
    // Non-finite targets.hours_on falls back cleanly to finite snapshot.hours_on
    expect(reading?.hoursOn).toBe(18);
    expect(reading?.zones[0]).toEqual({
      name: "Zone 1",
      substrate: "standard_soil",
      vwc: null,
      ec: null,
      ph: 6.45,
      waterTemp: 0,
    });
    expect(Object.is(reading?.zones[0]?.waterTemp, 0)).toBe(true);
    expect(reading?.jars.map((j) => j.burpThreshold)).toEqual([64, 64, 64, 62.5]);
  });

  it("converts HA imperial/alternate temperature, delta, pressure, conductivity, and lux units", () => {
    const ctx: TentContext = {
      name: "Unit Tent",
      entities: {
        temp: "sensor.temp_f",
        room_temp: "sensor.room_k",
        dp_spread: "sensor.spread_f",
        vpd: "sensor.vpd_pa",
        ppfd: "sensor.lux_sensor",
        zones: [
          {
            name: "Z1",
            substrate: "coco_rockwool",
            ec: "sensor.ec_us",
            water_temp: "sensor.h2o_f",
          },
          {
            name: "Z2",
            substrate: "coco_rockwool",
            ec: "sensor.ec_greek",
            water_temp: "sensor.h2o_k",
          },
          {
            name: "Z3",
            substrate: "coco_rockwool",
            ec: "sensor.ec_s_cm",
            water_temp: "sensor.h2o_c",
          },
        ],
      },
    };

    const hass = makeHass({
      "sensor.temp_f": { state: "77", attributes: { unit_of_measurement: "°F" } },
      "sensor.room_k": { state: "298.15", attributes: { unit_of_measurement: "K" } },
      "sensor.spread_f": { state: "5.4", attributes: { unit_of_measurement: "°F" } },
      "sensor.vpd_pa": { state: "1310", attributes: { unit_of_measurement: "Pa" } },
      "sensor.lux_sensor": { state: "40000", attributes: { unit_of_measurement: "lx" } },
      "sensor.ec_us": { state: "1650", attributes: { unit_of_measurement: "µS/cm" } },
      "sensor.h2o_f": { state: "32", attributes: { unit_of_measurement: "F" } },
      "sensor.ec_greek": { state: "1800", attributes: { unit_of_measurement: "μS/cm" } },
      "sensor.h2o_k": { state: "273.15", attributes: { unit_of_measurement: "°K" } },
      "sensor.ec_s_cm": { state: "0.0018", attributes: { unit_of_measurement: "S/cm" } },
      "sensor.h2o_c": { state: "20.5", attributes: { unit_of_measurement: "°C" } },
    });

    const reading = readLiveTent(ctx, hass);
    expect(reading?.temp).toBe(25);
    expect(reading?.roomTemp).toBe(25);
    expect(reading?.dpSpread).toBeCloseTo(3.0, 10);
    expect(reading?.vpd).toBe(1.31);
    expect(reading?.ppfd).toBe(740);
    expect(reading?.zones[0]?.ec).toBe(1.65);
    expect(Object.is(reading?.zones[0]?.waterTemp, 0)).toBe(true);
    expect(reading?.zones[1]?.ec).toBe(1.8);
    expect(Object.is(reading?.zones[1]?.waterTemp, 0)).toBe(true);
    expect(reading?.zones[2]?.ec).toBe(1.8);
    expect(reading?.zones[2]?.waterTemp).toBe(20.5);

    // Additional pressure units (hPa, mbar, bar, psi), ASCII uS/cm, illuminance device_class, and negative lux
    const extraCases: Array<{
      entities: TentContext["entities"];
      states: Record<string, { state: unknown; attributes?: unknown }>;
      check: (r: LiveTentReading) => void;
    }> = [
      {
        entities: { vpd: "sensor.vpd", ppfd: "sensor.lux", dp_spread: "sensor.sp" },
        states: {
          "sensor.vpd": { state: "14.5", attributes: { unit_of_measurement: "hPa" } },
          "sensor.lux": { state: "20000", attributes: { device_class: "illuminance" } },
          "sensor.sp": { state: "3.6", attributes: { unit_of_measurement: "F" } },
        },
        check: (r) => {
          expect(r.vpd).toBe(1.45);
          expect(r.ppfd).toBe(370);
          expect(r.dpSpread).toBeCloseTo(2.0, 10);
        },
      },
      {
        entities: { vpd: "sensor.vpd", ppfd: "sensor.lux" },
        states: {
          "sensor.vpd": { state: "12.0", attributes: { unit_of_measurement: "mbar" } },
          "sensor.lux": { state: "-5", attributes: { unit_of_measurement: "lux" } },
        },
        check: (r) => {
          expect(r.vpd).toBe(1.2);
          expect(r.ppfd).toBeNull();
        },
      },
      {
        entities: {
          vpd: "sensor.vpd",
          zones: [{ name: "Z", substrate: "coco_rockwool", ec: "sensor.ec" }],
        },
        states: {
          "sensor.vpd": { state: "0.013", attributes: { unit_of_measurement: "bar" } },
          "sensor.ec": { state: "1500", attributes: { unit_of_measurement: "uS/cm" } },
        },
        check: (r) => {
          expect(r.vpd).toBeCloseTo(1.3, 10);
          expect(r.zones[0]?.ec).toBe(1.5);
        },
      },
      {
        entities: {
          vpd: "sensor.vpd",
          zones: [{ name: "Z", substrate: "coco_rockwool", ec: "sensor.ec" }],
        },
        states: {
          "sensor.vpd": { state: "0.2", attributes: { unit_of_measurement: "psi" } },
          "sensor.ec": { state: "1e306", attributes: { unit_of_measurement: "S/cm" } },
        },
        check: (r) => {
          expect(r.vpd).toBeCloseTo(1.37895, 4);
          // Overflow on S/cm -> mS/cm coerces to null
          expect(r.zones[0]?.ec).toBeNull();
        },
      },
    ];

    for (const tc of extraCases) {
      const r = readLiveTent({ name: "Extra", entities: tc.entities }, makeHass(tc.states));
      expect(r).not.toBeNull();
      if (r) tc.check(r);
    }
  });
});

describe("readLiveTent prototype safety, binary sensors, and status hardening", () => {
  it("guards hass.states and attributes against Object.prototype keys and malformed shapes", () => {
    expect(readLiveTent(undefined, makeHass({}))).toBeNull();
    expect(readLiveTent([] as unknown as TentContext, makeHass({}))).toBeNull();

    const inheritedAttrs = Object.create({
      unit_of_measurement: "°F",
      is_lights_on: true,
    }) as Record<string, unknown>;

    const hassWithBadStates: HomeAssistant = {
      states: "not-a-record" as unknown as HomeAssistant["states"],
      callWS: async <T = unknown>() => ({}) as T,
    };
    const badStatesReading = readLiveTent(
      { name: "Bad States", entities: { temp: "sensor.t", condensation_risk: "binary_sensor.c" } },
      hassWithBadStates,
    );
    expect(badStatesReading?.temp).toBeNull();
    expect(badStatesReading?.condRisk).toBeNull();

    for (const protoKey of PROTO_KEYS) {
      const reading = readLiveTent(
        {
          name: "Proto Tent",
          is_lights_on: false,
          entities: {
            temp: protoKey,
            condensation_risk: protoKey,
            status: protoKey,
          },
        },
        makeHass({}),
      );
      expect(reading?.temp).toBeNull();
      expect(reading?.condRisk).toBeNull();
      expect(reading?.statusState).toBeNull();
      expect(reading?.isLightsOn).toBe(false);
    }

    const reading = readLiveTent(
      {
        name: "Malformed Entries",
        is_lights_on: false,
        entities: {
          temp: "sensor.temp_proto_attr",
          rh: "sensor.null_state_obj",
          status: "sensor.status_proto_attr",
          condensation_risk: "binary_sensor.bogus",
          drying_eq: "binary_sensor.non_string",
          zones: [
            null as unknown as NonNullable<TentContext["entities"]>["zones"] extends Array<infer U>
              ? U
              : never,
          ],
          jars: [
            42 as unknown as NonNullable<TentContext["entities"]>["jars"] extends Array<infer U>
              ? U
              : never,
          ],
        },
      },
      makeHass({
        "sensor.temp_proto_attr": { state: "24.5", attributes: inheritedAttrs },
        "sensor.null_state_obj": null as unknown as { state: string },
        "sensor.status_proto_attr": { state: "optimal", attributes: inheritedAttrs },
        "binary_sensor.bogus": { state: "maybe" },
        "binary_sensor.non_string": { state: true },
      }),
    );

    // Prototype-inherited °F unit and is_lights_on must be ignored
    expect(reading?.temp).toBe(24.5);
    expect(reading?.rh).toBeNull();
    expect(reading?.statusState).toBe("optimal");
    expect(reading?.isLightsOn).toBe(false);
    // Unexpected or non-string binary sensor states fail closed to null (not false)
    expect(reading?.condRisk).toBeNull();
    expect(reading?.dryingEq).toBeNull();
    expect(reading?.zones).toEqual([]);
    expect(reading?.jars).toEqual([]);
  });

  it("ignores stale attributes on unavailable/unknown status entities and handles case/whitespace", () => {
    const ctx: TentContext = {
      name: "Status Tent",
      is_lights_on: false,
      entities: {
        status: "sensor.tent_status",
        condensation_risk: "binary_sensor.cond",
        drying_eq: "binary_sensor.eq",
      },
    };

    for (const staleState of ["unavailable", "UNAVAILABLE", "unknown", "Unknown", "   "]) {
      const r = readLiveTent(
        ctx,
        makeHass({
          "sensor.tent_status": { state: staleState, attributes: { is_lights_on: true } },
          "binary_sensor.cond": { state: "  ON  " },
          "binary_sensor.eq": { state: "  OFF  " },
        }),
      );
      expect(r?.statusState).toBeNull();
      // Stale is_lights_on=true on unavailable status must NOT override ctx.is_lights_on=false
      expect(r?.isLightsOn).toBe(false);
      expect(r?.condRisk).toBe(true);
      expect(r?.dryingEq).toBe(false);
    }

    // Valid status with non-boolean is_lights_on falls back to ctx.is_lights_on
    const nonBoolAttr = readLiveTent(
      ctx,
      makeHass({
        "sensor.tent_status": { state: "  optimal  ", attributes: { is_lights_on: "true" } },
      }),
    );
    expect(nonBoolAttr?.statusState).toBe("optimal");
    expect(nonBoolAttr?.isLightsOn).toBe(false);

    // Valid status without attributes record
    const noAttr = readLiveTent(
      ctx,
      makeHass({
        "sensor.tent_status": { state: "heating", attributes: null },
      }),
    );
    expect(noAttr?.statusState).toBe("heating");
    expect(noAttr?.isLightsOn).toBe(false);
  });
});

describe("canCaptureAiSnapshotNow safety and dark-period invariants", () => {
  it("guards nullish/invalid inputs, non-finite camera_count, dark periods, and blocked statuses", () => {
    expect(canCaptureAiSnapshotNow(null, makeLive())).toBe(false);
    expect(canCaptureAiSnapshotNow(undefined, null)).toBe(false);
    expect(canCaptureAiSnapshotNow({ name: "No Cam" }, makeLive())).toBe(false);
    expect(canCaptureAiSnapshotNow({ name: "Zero Cam", camera_count: 0 }, makeLive())).toBe(false);
    expect(
      canCaptureAiSnapshotNow(
        { name: "NaN Cam", camera_count: Number.NaN, can_capture_snapshot_now: true },
        makeLive(),
      ),
    ).toBe(false);
    expect(
      canCaptureAiSnapshotNow(
        { name: "Inf Cam", camera_count: Number.POSITIVE_INFINITY, can_capture_snapshot_now: true },
        makeLive(),
      ),
    ).toBe(false);

    // Live lights OFF blocks immediately even when hydration snapshot allowed capture
    expect(
      canCaptureAiSnapshotNow(
        { name: "Dark Live", camera_count: 1, is_lights_on: true, can_capture_snapshot_now: true },
        makeLive({ isLightsOn: false, statusState: "optimal" }),
      ),
    ).toBe(false);

    // Blocked status with whitespace & uppercase blocks even when lights are on
    expect(
      canCaptureAiSnapshotNow(
        { name: "Standby", camera_count: 1, is_lights_on: false, can_capture_snapshot_now: true },
        makeLive({ isLightsOn: true, statusState: "  STANDBY  " }),
      ),
    ).toBe(false);

    // Without live reading: fail closed when ctx.is_lights_on === false even if drifted true
    expect(
      canCaptureAiSnapshotNow(
        {
          name: "Drifted Dark",
          camera_count: 1,
          is_lights_on: false,
          can_capture_snapshot_now: true,
        },
        null,
      ),
    ).toBe(false);

    // Without live reading and lights on: requires strict boolean can_capture_snapshot_now === true
    expect(
      canCaptureAiSnapshotNow(
        { name: "Lit", camera_count: 1, is_lights_on: true, can_capture_snapshot_now: true },
        null,
      ),
    ).toBe(true);
    expect(
      canCaptureAiSnapshotNow(
        {
          name: "Truthy Str",
          camera_count: 1,
          is_lights_on: true,
          can_capture_snapshot_now: "true" as unknown as boolean,
        },
        null,
      ),
    ).toBe(false);

    // With live reading & lights still on as hydrated: honors backend false (e.g. latched thermal)
    expect(
      canCaptureAiSnapshotNow(
        { name: "Latched", camera_count: 1, is_lights_on: true, can_capture_snapshot_now: false },
        makeLive({ isLightsOn: true, statusState: "optimal" }),
      ),
    ).toBe(false);
    expect(
      canCaptureAiSnapshotNow(
        { name: "Allowed", camera_count: 1, is_lights_on: true, can_capture_snapshot_now: true },
        makeLive({ isLightsOn: true, statusState: "optimal" }),
      ),
    ).toBe(true);
  });
});

describe("dliLiveBadgeClass numeric and band hardening", () => {
  it("validates band finiteness, normalizes inverted bands, and narrows return type", () => {
    expectTypeOf(dliLiveBadgeClass(35, [30, 40])).toEqualTypeOf<BadgeToneClass>();

    expect(dliLiveBadgeClass(35, [30, Number.NaN])).toBe("badge-soft");
    expect(dliLiveBadgeClass(35, [Number.NaN, 40])).toBe("badge-soft");
    expect(dliLiveBadgeClass(35, [30, Number.POSITIVE_INFINITY])).toBe("badge-soft");
    expect(dliLiveBadgeClass(Number.POSITIVE_INFINITY, [30, 40])).toBe("badge-soft");
    expect(dliLiveBadgeClass("" as unknown as number, [30, 40])).toBe("badge-soft");

    // Inverted band [40, 30] normalizes to [30, 40]
    expect(dliLiveBadgeClass(25, [40, 30])).toBe("badge-soft");
    expect(dliLiveBadgeClass(30, [40, 30])).toBe("badge-ok");
    expect(dliLiveBadgeClass(40, [40, 30])).toBe("badge-ok");
    expect(dliLiveBadgeClass(45, [40, 30])).toBe("badge-warn");
    expect(dliLiveBadgeClass(45.1, [40, 30])).toBe("badge-danger");
  });
});

describe("Live strip renderers: resilience, $-pattern safety, and accessibility", () => {
  it("handles nullish/malformed inputs, non-finite metrics/targets, and stripped locale strings cleanly", () => {
    expect(
      renderTargetsExtraLiveBar(
        { name: "Tent" },
        makeLive({ dpSpread: 3 }),
        null as unknown as FieldGuideUiStrings,
        ".",
      ),
    ).toBe(nothing);
    expect(
      renderDiagLiveTemplate(
        { name: "Tent" },
        makeLive({ temp: 25 }),
        "light_stress",
        null as unknown as FieldGuideUiStrings,
        ".",
      ),
    ).toBe(nothing);

    // Non-finite metrics are dropped; non-finite PPFD falls back to valid DLI; inverted bands normalize
    const diagEl = renderToDiv(
      renderDiagLiveTemplate(
        {
          name: "$100 Tent $& $'",
          targets: {
            day_temp_c: [26, 24],
            vpd_kpa: [Number.NaN, 1.4],
            dli: [45, 35],
          },
        },
        makeLive({
          temp: 25.0,
          vpd: Number.NaN,
          ppfd: Number.POSITIVE_INFINITY,
          dli: 40.0,
        }),
        "  light_stress  ",
        enUi,
        ".",
      ),
    );
    expect(diagEl.textContent).toContain("$100 Tent $& $'");
    expect(diagEl.textContent).not.toContain("{tent}");
    expect(diagEl.textContent).not.toContain("NaN");
    expect(diagEl.textContent).not.toContain("Infinity");
    expect(diagEl.textContent).toContain("40.0 mol/m²/d");
    const chips = Array.from(diagEl.querySelectorAll(".diag-live-chip"));
    expect(chips).toHaveLength(2);
    expect(chips[0]?.getAttribute("title")).toBe("Target: 24.0–26.0 °C");
    expect(chips[1]?.getAttribute("title")).toBe("Target: 35–45 mol/m²/d");

    // Empty symptom ID falls back to light_heat
    const emptySymEl = renderToDiv(
      renderDiagLiveTemplate({ name: "Main" }, makeLive({ temp: 24.0 }), "   ", enUi, "."),
    );
    expect(emptySymEl.textContent).toContain("24.0 °C");

    // Missing or prototype-inherited targets degrade cleanly to neutral (is-soft) without leaking bands
    const inheritedTargets = Object.create({
      rh_pct: [45, 50],
      ppfd: [700, 900],
      dli: [35, 45],
      max_rh_pct: 55,
    }) as NonNullable<TentContext["targets"]>;
    const noTargetPpfd = renderToDiv(
      renderDiagLiveTemplate(
        { name: "No Targets", targets: inheritedTargets },
        makeLive({ ppfd: 800 }),
        "light_stress",
        enUi,
        ".",
      ),
    );
    expect(noTargetPpfd.querySelector(".diag-live-chip")?.getAttribute("data-tone")).toBe(
      "is-soft",
    );
    expect(noTargetPpfd.querySelector(".diag-live-chip")?.getAttribute("title")).toBeNull();

    const noTargetDli = renderToDiv(
      renderDiagLiveTemplate(
        { name: "No Targets", targets: inheritedTargets },
        makeLive({ dli: 40 }),
        "light_stress",
        enUi,
        ".",
      ),
    );
    expect(noTargetDli.querySelector(".diag-live-chip")?.getAttribute("data-tone")).toBe("is-soft");

    const noTargetRh = renderToDiv(
      renderDiagLiveTemplate(
        { name: "No Targets", targets: inheritedTargets },
        makeLive({ rh: 60 }),
        "botrytis",
        enUi,
        ".",
      ),
    );
    expect(noTargetRh.querySelector(".diag-live-chip")?.getAttribute("data-tone")).toBe("is-soft");

    // Stripped locale strings + empty tent/zone names avoid broken punctuation and omit empty head/group
    const strippedUi = {} as FieldGuideUiStrings;
    const strippedDiag = renderToDiv(
      renderDiagLiveTemplate(
        {
          name: "   ",
          targets: { day_temp_c: [24, 25], dp_spread_c: Number.NaN },
        },
        makeLive({
          temp: 24.5,
          zones: [
            {
              name: "   ",
              substrate: "standard_soil",
              vwc: 50,
              ec: null,
              ph: null,
              waterTemp: null,
            },
          ],
        }),
        "light_stress",
        strippedUi,
        ".",
      ),
    );
    expect(strippedDiag.querySelector(".fg-live-strip-head")).toBeNull();
    expect(strippedDiag.querySelector(".diag-live-chips")?.getAttribute("role")).toBeNull();
    expect(strippedDiag.querySelector(".diag-live-chips")?.getAttribute("aria-label")).toBeNull();
    expect(strippedDiag.querySelector(".diag-live-chip")?.getAttribute("title")).toBe(
      "24.0–25.0 °C",
    );

    // Blank tent name with localized diag template strips " ({tent})" cleanly
    const blankTentDiag = renderToDiv(
      renderDiagLiveTemplate({ name: "" }, makeLive({ temp: 24.5 }), "light_stress", enUi, "."),
    );
    expect(blankTentDiag.querySelector(".fg-live-strip-head")?.textContent?.trim()).toBe(
      "Live readings for this check",
    );

    // Stripped locale + empty tent name + unnamed zone + invalid dp_spread_c/burpThreshold in Targets extra bar
    const strippedTargets = renderToDiv(
      renderTargetsExtraLiveBar(
        {
          name: "",
          phase: "drying",
          targets: { dp_spread_c: -2 },
        },
        makeLive({
          dpSpread: 3.0,
          dryingEq: true,
          zones: [
            {
              name: "",
              substrate: "standard_soil",
              vwc: 48.0,
              ec: 1.2,
              ph: 6.3,
              waterTemp: 20.0,
            },
          ],
          jars: [{ name: "Jar 1", rh: 65.0, burpThreshold: Number.NaN }],
        }),
        strippedUi,
        ".",
      ),
    );
    expect(strippedTargets.querySelector(".fg-live-strip-head")).toBeNull();
    expect(strippedTargets.querySelector(".diag-live-chips")?.getAttribute("role")).toBeNull();
    expect(strippedTargets.textContent).not.toContain(" · VWC");
    expect(strippedTargets.textContent).toContain("VWC");
    expect(strippedTargets.textContent).not.toContain("NaN");
    expect(strippedTargets.querySelector(".targets-extra-item")?.getAttribute("title")).toBe(
      "≥ 2.5 °C",
    );

    // Targets extra bar with tent name but stripped live_actual_prefix still names group via tent name
    const tentOnlyGroup = renderToDiv(
      renderTargetsExtraLiveBar({ name: "Dry Box" }, makeLive({ dpSpread: 3.2 }), strippedUi, "."),
    );
    expect(tentOnlyGroup.querySelector(".diag-live-chips")?.getAttribute("aria-label")).toBe(
      "Dry Box",
    );

    // Targets extra bar with empty tent name but localized prefix names group via prefix
    const prefixOnlyGroup = renderToDiv(
      renderTargetsExtraLiveBar({ name: "" }, makeLive({ dpSpread: 3.2 }), deUi, ","),
    );
    expect(prefixOnlyGroup.querySelector(".diag-live-chips")?.getAttribute("aria-label")).toBe(
      deUi.live_actual_prefix,
    );
  });

  it("exposes accessible group semantics, decorative icon hiding, and button/span roles without live-region spam", () => {
    const opened: string[] = [];
    const el = renderToDiv(
      renderTargetsExtraLiveBar(
        {
          name: "Main Tent",
          targets: { dp_spread_c: 3.0 },
          entities: {
            dp_spread: "sensor.dp",
            zones: [{ name: "Pot 1", substrate: "coco_rockwool", ph: "sensor.ph" }],
          },
        },
        makeLive({
          dpSpread: 3.4,
          zones: [
            {
              name: "Pot 1",
              substrate: "coco_rockwool",
              vwc: 55,
              ec: null,
              ph: 5.9,
              waterTemp: null,
            },
          ],
        }),
        enUi,
        ".",
        (id) => opened.push(id),
      ),
    );

    const strip = el.querySelector(".fg-live-strip");
    expect(strip?.getAttribute("data-live-slot")).toBe("targets-extra");
    expect(strip?.getAttribute("aria-live")).toBeNull();

    const pulseIcon = el.querySelector('.fg-live-strip-head ha-icon[icon="mdi:pulse"]');
    expect(pulseIcon?.getAttribute("aria-hidden")).toBe("true");

    const chipGroup = el.querySelector(".diag-live-chips");
    expect(chipGroup?.getAttribute("role")).toBe("group");
    expect(chipGroup?.getAttribute("aria-label")).toBe("Live: Main Tent");
    expect(chipGroup?.getAttribute("aria-live")).toBeNull();

    // Clickable chips are native <button type="button">; unmapped chips are static <span>
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>("button.fg-live-chip"));
    const spans = Array.from(el.querySelectorAll<HTMLSpanElement>("span.fg-live-chip"));
    expect(buttons).toHaveLength(2);
    expect(spans).toHaveLength(1);
    for (const btn of buttons) {
      expect(btn.type).toBe("button");
      expect(btn.getAttribute("data-entity-id")).toBeTruthy();
      expect(btn.querySelector("ha-icon.fg-live-ext")?.getAttribute("aria-hidden")).toBe("true");
    }
    expect(spans[0]?.getAttribute("tabindex")).toBeNull();
    expect(spans[0]?.getAttribute("role")).toBeNull();

    buttons[0]?.click();
    buttons[1]?.click();
    expect(opened).toEqual(["sensor.dp", "sensor.ph"]);

    // Diagnostics live strip also names its chip group cleanly
    const diagEl = renderToDiv(
      renderDiagLiveTemplate(
        { name: "Main Tent", targets: { day_temp_c: [24, 25] } },
        makeLive({ temp: 24.4 }),
        "light_stress",
        enUi,
        ".",
      ),
    );
    const diagGroup = diagEl.querySelector(".diag-live-chips");
    expect(diagGroup?.getAttribute("role")).toBe("group");
    expect(diagGroup?.getAttribute("aria-label")).toBe("Live readings for this check (Main Tent)");
  });

  it("contains zero non-null assertions or explicit any in live.ts", () => {
    const src = readFileSync(resolve(REPO_ROOT, "frontend/src/cards/field_guide/live.ts"), "utf8");
    // Strip comments and string literals before scanning for TypeScript postfix `!` assertions.
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "")
      .replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
    // Postfix non-null assertions appear as `ident!`, `)!`, or `]!` (never `!=` / `!==`).
    expect(codeOnly).not.toMatch(/[\w)\]]!(?!=)/);
    expect(codeOnly).not.toMatch(/\bany\b/);
  });
});
