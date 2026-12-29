import { nothing, render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";

import {
  canCaptureAiSnapshotNow,
  dliLiveBadgeClass,
  readLiveTent,
  renderDiagLiveTemplate,
  renderTargetsExtraLiveBar,
  substratePhBand,
} from "../src/cards/field_guide/live.ts";
import { calcMetrics } from "../src/cards/field_guide/physics.ts";
import type { LiveTentReading } from "../src/cards/field_guide/types.ts";
import type { HomeAssistant, SubstrateReference, TentContext } from "../src/types.ts";
import { createMockHass, loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");
const enUi = enLocale.ui;
const deUi = deLocale.ui;
const enSep = enLocale.decimal_sep ?? ".";
const deSep = deLocale.decimal_sep ?? ",";

type ChipTone = "is-ok" | "is-warn" | "is-danger" | "is-soft";

interface RenderedChip {
  readonly tag: string;
  readonly label: string;
  readonly value: string;
  readonly tone: string | null;
  readonly title: string | null;
  readonly entityId: string | null;
  readonly statusIcon: string | null;
  readonly hasDot: boolean;
  readonly hasExternalIcon: boolean;
}

function makeHass(states?: HomeAssistant["states"]): HomeAssistant {
  return createMockHass({ states, payload: null }).hass;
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

function readChips(root: ParentNode): RenderedChip[] {
  return Array.from(root.querySelectorAll(".fg-live-chip")).map((chip) => ({
    tag: chip.tagName.toLowerCase(),
    label: chip.querySelector(".fg-live-label")?.textContent?.trim() ?? "",
    value: chip.querySelector(".fg-live-val")?.textContent?.trim() ?? "",
    tone: chip.getAttribute("data-tone"),
    title: chip.getAttribute("title"),
    entityId: chip.getAttribute("data-entity-id"),
    statusIcon: chip.querySelector("ha-icon.fg-live-status-icon")?.getAttribute("icon") ?? null,
    hasDot: chip.querySelector(".fg-live-dot") !== null,
    hasExternalIcon: chip.querySelector('ha-icon.fg-live-ext[icon="mdi:open-in-new"]') !== null,
  }));
}

function expectedChip(
  label: string,
  value: string,
  tone: ChipTone,
  opts: Partial<Omit<RenderedChip, "label" | "value" | "tone">> = {},
): RenderedChip {
  const defaultIcon =
    tone === "is-danger"
      ? "mdi:alert-circle-outline"
      : tone === "is-warn"
        ? "mdi:alert-outline"
        : null;
  const statusIcon = "statusIcon" in opts ? (opts.statusIcon ?? null) : defaultIcon;
  const tag = opts.tag ?? (opts.entityId ? "button" : "span");
  return {
    tag,
    label,
    value,
    tone,
    title: opts.title ?? null,
    entityId: opts.entityId ?? null,
    statusIcon,
    hasDot: opts.hasDot ?? statusIcon === null,
    hasExternalIcon: opts.hasExternalIcon ?? tag === "button",
  };
}

describe("readLiveTent", () => {
  it("returns null when tent context is null or undefined", () => {
    expect(readLiveTent(null, makeHass({}))).toBeNull();
    expect(readLiveTent(undefined, makeHass({}))).toBeNull();
  });

  it("reads live numeric, boolean, status, zone, and jar entities and tracks day/night leaf-offset transitions", () => {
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
          { name: "Jar Invalid Threshold", rh: "sensor.jar_1_rh", burp_threshold: 0 },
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
    expect(reading).toEqual({
      temp: 25.4,
      rh: 52,
      vpd: 1.31,
      dpSpread: 4.2,
      condRisk: true,
      dli: 41.5,
      ppfd: 950,
      dryingEq: false,
      roomTemp: 21.0,
      roomRh: 45,
      isLightsOn: true,
      statusState: "ok",
      // Live lights flipped off->on since hydration: switch to day_leaf_offset_c (-2.0).
      leafOffset: -2.0,
      hoursOn: 12,
      tentName: "Flower Tent",
      zones: [
        {
          name: "Pot A",
          substrate: "coco_rockwool",
          vwc: 55.5,
          ec: 1.8,
          ph: 5.9,
          waterTemp: 20.2,
        },
      ],
      jars: [
        { name: "Jar 1", rh: 66, burpThreshold: 65 },
        { name: "Jar 2", rh: null, burpThreshold: 64 },
        { name: "Jar Invalid Threshold", rh: 66, burpThreshold: 64 },
      ],
    });

    // Matching live & snapshot light states preserve the IR/snapshot leaf_offset_c.
    const matchingCtx: TentContext = { ...ctx, is_lights_on: true };
    const matchingReading = readLiveTent(matchingCtx, hass);
    expect(matchingReading?.isLightsOn).toBe(true);
    expect(matchingReading?.leafOffset).toBe(-1.2);

    // Live lights flipped on->off since hydration: switch to night_leaf_offset_c (-0.5).
    const nightHass = makeHass({
      "sensor.flower_status": { state: "optimal", attributes: { is_lights_on: false } },
      "sensor.flower_temp": { state: "20.0" },
      "sensor.flower_rh": { state: "55" },
    });
    const nightReading = readLiveTent(matchingCtx, nightHass);
    expect(nightReading?.statusState).toBe("optimal");
    expect(nightReading?.isLightsOn).toBe(false);
    expect(nightReading?.leafOffset).toBe(-0.5);
  });

  it("returns null for stale/unavailable entities and falls back to snapshot only when entity IDs are omitted", () => {
    const ctx: TentContext = {
      name: "Veg Tent",
      is_lights_on: false,
      night_leaf_offset_c: -0.4,
      entities: {
        status: "sensor.status",
        temp: "sensor.temp",
        rh: "sensor.rh",
        vpd: "sensor.vpd",
        dli: "sensor.dli",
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
      // Stale is_lights_on=true on an unavailable status entity must NOT override dark-period ctx.is_lights_on=false.
      "sensor.status": { state: "unavailable", attributes: { is_lights_on: true } },
      "sensor.temp": { state: "unavailable" },
      "sensor.rh": { state: "unknown" },
      "sensor.vpd": { state: "not-a-number" },
      "sensor.dli": { state: "   " },
      "binary_sensor.cond": { state: "unknown" },
      "binary_sensor.eq": { state: "unavailable" },
    });

    const reading = readLiveTent(ctx, hass);
    expect(reading).toEqual({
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
      isLightsOn: false,
      statusState: null,
      leafOffset: -0.4,
      hoursOn: 18,
      zones: [],
      jars: [],
      tentName: "Veg Tent",
    });

    // Case-insensitive whitespace-padded binary sensor states parse cleanly while unknown status ignores attributes.
    const binaryReading = readLiveTent(
      {
        name: "Binary Tent",
        entities: {
          status: "sensor.status_unknown",
          condensation_risk: "binary_sensor.cond_on",
          drying_eq: "binary_sensor.eq_off",
        },
      },
      makeHass({
        "sensor.status_unknown": { state: "UNKNOWN", attributes: { is_lights_on: false } },
        "binary_sensor.cond_on": { state: " ON " },
        "binary_sensor.eq_off": { state: "  Off  " },
      }),
    );
    expect(binaryReading?.statusState).toBeNull();
    expect(binaryReading?.isLightsOn).toBe(true);
    expect(binaryReading?.condRisk).toBe(true);
    expect(binaryReading?.dryingEq).toBe(false);

    // When entity IDs are omitted, hydration snapshot values and derived psychrometric spread are used.
    const unconfiguredReading = readLiveTent({ ...ctx, entities: {} }, hass);
    expect(unconfiguredReading?.temp).toBe(24);
    expect(unconfiguredReading?.rh).toBe(60);
    expect(unconfiguredReading?.ppfd).toBe(500);
    expect(unconfiguredReading?.roomTemp).toBe(20);
    expect(unconfiguredReading?.roomRh).toBe(48);
    expect(unconfiguredReading?.dpSpread).toBeCloseTo(calcMetrics(24, 60, -0.4).spreadC, 6);
  });

  it("uses default leaf offsets and null fallbacks when entities, snapshot, and hass are missing", () => {
    const dayDefault = readLiveTent({ name: "Minimal Day" }, null);
    expect(dayDefault).toEqual({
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
      statusState: null,
      leafOffset: -1.5,
      hoursOn: null,
      zones: [],
      jars: [],
      tentName: "Minimal Day",
    });

    const dayConfigured = readLiveTent(
      { name: "Day Offset", day_leaf_offset_c: -2.2, snapshot: { air_temp_c: 25, rh_pct: 0 } },
      undefined,
    );
    expect(dayConfigured?.leafOffset).toBe(-2.2);
    expect(dayConfigured?.dpSpread).toBeNull();

    const nightDefault = readLiveTent({ name: "Minimal Night", is_lights_on: false }, makeHass());
    expect(nightDefault?.isLightsOn).toBe(false);
    expect(nightDefault?.leafOffset).toBe(0);
  });

  it("converts °F/K temperatures, °F deltas, Pa/hPa/mbar/bar/psi pressures, µS/S conductivity, and lx/illuminance to canonical units", () => {
    const ctx: TentContext = {
      name: "Imperial Tent",
      entities: {
        temp: "sensor.temp_f",
        room_temp: "sensor.room_k",
        dp_spread: "sensor.spread_f",
        vpd: "sensor.vpd_pa",
        ppfd: "sensor.lux_lx",
        zones: [
          {
            name: "Zone A",
            substrate: "coco_rockwool",
            ec: "sensor.ec_micro",
            water_temp: "sensor.h2o_f",
          },
          {
            name: "Zone B",
            substrate: "coco_rockwool",
            ec: "sensor.ec_greek",
            water_temp: "sensor.h2o_k",
          },
          {
            name: "Zone C",
            substrate: "standard_soil",
            ec: "sensor.ec_ascii_us",
            water_temp: "sensor.h2o_c",
          },
          {
            name: "Zone D",
            substrate: "standard_soil",
            ec: "sensor.ec_siemens",
          },
        ],
      },
    };

    const reading = readLiveTent(
      ctx,
      makeHass({
        "sensor.temp_f": { state: "77", attributes: { unit_of_measurement: "°F" } },
        "sensor.room_k": { state: "298.15", attributes: { unit_of_measurement: "K" } },
        "sensor.spread_f": { state: "5.4", attributes: { unit_of_measurement: "°F" } },
        "sensor.vpd_pa": { state: "1350", attributes: { unit_of_measurement: "Pa" } },
        "sensor.lux_lx": { state: "40000", attributes: { unit_of_measurement: "lx" } },
        "sensor.ec_micro": { state: "1650", attributes: { unit_of_measurement: "µS/cm" } },
        "sensor.h2o_f": { state: "68", attributes: { unit_of_measurement: "F" } },
        "sensor.ec_greek": { state: "1800", attributes: { unit_of_measurement: "μS/cm" } },
        "sensor.h2o_k": { state: "293.15", attributes: { unit_of_measurement: "°K" } },
        "sensor.ec_ascii_us": { state: "1400", attributes: { unit_of_measurement: "uS/cm" } },
        "sensor.h2o_c": { state: "19.5", attributes: { unit_of_measurement: "°C" } },
        "sensor.ec_siemens": { state: "0.002", attributes: { unit_of_measurement: "S/cm" } },
      }),
    );

    expect(reading?.temp).toBe(25);
    expect(reading?.roomTemp).toBe(25);
    expect(reading?.dpSpread).toBeCloseTo(3.0, 10);
    expect(reading?.vpd).toBe(1.35);
    expect(reading?.ppfd).toBe(740);
    expect(reading?.zones).toEqual([
      { name: "Zone A", substrate: "coco_rockwool", vwc: null, ec: 1.65, ph: null, waterTemp: 20 },
      { name: "Zone B", substrate: "coco_rockwool", vwc: null, ec: 1.8, ph: null, waterTemp: 20 },
      {
        name: "Zone C",
        substrate: "standard_soil",
        vwc: null,
        ec: 1.4,
        ph: null,
        waterTemp: 19.5,
      },
      { name: "Zone D", substrate: "standard_soil", vwc: null, ec: 2.0, ph: null, waterTemp: null },
    ]);

    const hpaAndDeviceClass = readLiveTent(
      {
        name: "Alt Units",
        entities: { vpd: "sensor.vpd_hpa", ppfd: "sensor.illum", dp_spread: "sensor.sp_f" },
      },
      makeHass({
        "sensor.vpd_hpa": { state: "12.5", attributes: { unit_of_measurement: "hPa" } },
        "sensor.illum": { state: "10000", attributes: { device_class: "illuminance" } },
        "sensor.sp_f": { state: "3.6", attributes: { unit_of_measurement: "F" } },
      }),
    );
    expect(hpaAndDeviceClass?.vpd).toBe(1.25);
    expect(hpaAndDeviceClass?.ppfd).toBe(185);
    expect(hpaAndDeviceClass?.dpSpread).toBeCloseTo(2.0, 10);

    const mbarAndNegLux = readLiveTent(
      { name: "Neg Lux", entities: { vpd: "sensor.vpd_mbar", ppfd: "sensor.lux_neg" } },
      makeHass({
        "sensor.vpd_mbar": { state: "11.0", attributes: { unit_of_measurement: "mbar" } },
        "sensor.lux_neg": { state: "-10", attributes: { unit_of_measurement: "lux" } },
      }),
    );
    expect(mbarAndNegLux?.vpd).toBe(1.1);
    expect(mbarAndNegLux?.ppfd).toBeNull();

    const barAndNativePpfd = readLiveTent(
      { name: "Bar", entities: { vpd: "sensor.vpd_bar", ppfd: "sensor.ppfd_native" } },
      makeHass({
        "sensor.vpd_bar": { state: "0.014", attributes: { unit_of_measurement: "bar" } },
        "sensor.ppfd_native": { state: "850", attributes: { unit_of_measurement: "µmol/m²/s" } },
      }),
    );
    expect(barAndNativePpfd?.vpd).toBeCloseTo(1.4, 10);
    expect(barAndNativePpfd?.ppfd).toBe(850);

    const psiVpd = readLiveTent(
      { name: "PSI", entities: { vpd: "sensor.vpd_psi" } },
      makeHass({
        "sensor.vpd_psi": { state: "0.2", attributes: { unit_of_measurement: "psi" } },
      }),
    );
    expect(psiVpd?.vpd).toBeCloseTo(1.37895, 4);
  });
});

describe("substratePhBand", () => {
  it("resolves built-in substrate pH corridors, trims whitespace, and falls back to standard_soil", () => {
    expect(substratePhBand("coco_rockwool")).toEqual([5.6, 6.2]);
    expect(substratePhBand("living_soil")).toEqual([6.2, 6.8]);
    expect(substratePhBand("standard_soil")).toEqual([6.0, 6.8]);
    expect(substratePhBand("  living_soil  ")).toEqual([6.2, 6.8]);
    expect(substratePhBand("unknown_medium")).toEqual([6.0, 6.8]);
    expect(substratePhBand("")).toEqual([6.0, 6.8]);
    expect(substratePhBand(null)).toEqual([6.0, 6.8]);
    expect(substratePhBand(undefined)).toEqual([6.0, 6.8]);
  });

  it("prefers custom live substrate definitions and falls back to built-in bands for omitted substrates", () => {
    const customSubstrates: SubstrateReference[] = [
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
      {
        substrate: "hydro_dwc",
        veg_vwc_pct: [80, 100],
        flower_vwc_pct: [80, 100],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.5–6.0" } },
      },
      {
        substrate: "peat_mix",
        veg_vwc_pct: [45, 65],
        flower_vwc_pct: [40, 60],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { de: { ph_range: "5,8–6,3" } },
      },
    ];

    expect(substratePhBand("coco_rockwool", customSubstrates)).toEqual([5.7, 6.1]);
    expect(substratePhBand("hydro_dwc", customSubstrates)).toEqual([5.5, 6.0]);
    expect(substratePhBand("peat_mix", customSubstrates)).toEqual([5.8, 6.3]);
    expect(substratePhBand("living_soil", customSubstrates)).toEqual([6.2, 6.8]);
  });
});

describe("canCaptureAiSnapshotNow", () => {
  it("enforces dark-period light-leak guard, camera count checks, and standby/P0 status blocks", () => {
    expect(canCaptureAiSnapshotNow(null, makeLive())).toBe(false);
    expect(canCaptureAiSnapshotNow(undefined, null)).toBe(false);
    expect(
      canCaptureAiSnapshotNow(
        { name: "No Cam", camera_count: 0, can_capture_snapshot_now: true },
        makeLive(),
      ),
    ).toBe(false);
    expect(
      canCaptureAiSnapshotNow(
        { name: "NaN Cam", camera_count: Number.NaN, can_capture_snapshot_now: true },
        makeLive(),
      ),
    ).toBe(false);

    const ctx: TentContext = {
      name: "Guard Tent",
      camera_count: 1,
      is_lights_on: false,
      can_capture_snapshot_now: true,
      entities: { status: "sensor.guard_status" },
    };

    // Standby and P0 emergencies block capture even if live status reports is_lights_on=true.
    for (const blockedState of [
      "standby",
      "  STANDBY  ",
      "emergency_leak_lockout",
      "emergency_thermal_cutoff",
    ]) {
      const live = readLiveTent(
        ctx,
        makeHass({
          "sensor.guard_status": { state: blockedState, attributes: { is_lights_on: true } },
        }),
      );
      expect(canCaptureAiSnapshotNow(ctx, live)).toBe(false);
    }

    // Live lights turning OFF blocks immediately even if hydration snapshot allowed capture.
    const litCtx: TentContext = { ...ctx, is_lights_on: true, can_capture_snapshot_now: true };
    const darkLive = readLiveTent(
      litCtx,
      makeHass({
        "sensor.guard_status": { state: "optimal", attributes: { is_lights_on: false } },
      }),
    );
    expect(canCaptureAiSnapshotNow(litCtx, darkLive)).toBe(false);

    // Without live telemetry, dark period fails closed even if payload claims can_capture_snapshot_now=true.
    expect(canCaptureAiSnapshotNow(ctx, null)).toBe(false);

    // Without live telemetry and lights on, respects can_capture_snapshot_now.
    expect(canCaptureAiSnapshotNow(litCtx, null)).toBe(true);
    expect(canCaptureAiSnapshotNow({ ...litCtx, can_capture_snapshot_now: false }, null)).toBe(
      false,
    );

    // Live recovery from dark hydration when lights turn on under healthy status.
    const darkHydratedCtx: TentContext = {
      ...ctx,
      is_lights_on: false,
      can_capture_snapshot_now: false,
    };
    const recoveredLive = readLiveTent(
      darkHydratedCtx,
      makeHass({
        "sensor.guard_status": { state: "optimal", attributes: { is_lights_on: true } },
      }),
    );
    expect(canCaptureAiSnapshotNow(darkHydratedCtx, recoveredLive)).toBe(true);

    // When hydrated lit and still lit, honors backend can_capture_snapshot_now=false (e.g. latched fault).
    expect(
      canCaptureAiSnapshotNow({ ...litCtx, can_capture_snapshot_now: false }, recoveredLive),
    ).toBe(false);
  });
});

describe("dliLiveBadgeClass", () => {
  it("classifies DLI against target bands, inverted bands, and non-finite inputs", () => {
    expect(dliLiveBadgeClass(30, null)).toBe("badge-soft");
    expect(dliLiveBadgeClass(30, undefined)).toBe("badge-soft");
    expect(dliLiveBadgeClass(30, [30, Number.NaN])).toBe("badge-soft");
    expect(dliLiveBadgeClass(30, [Number.POSITIVE_INFINITY, 40])).toBe("badge-soft");
    expect(dliLiveBadgeClass(Number.NaN, [30, 40])).toBe("badge-soft");
    expect(dliLiveBadgeClass(Number.POSITIVE_INFINITY, [30, 40])).toBe("badge-soft");
    expect(dliLiveBadgeClass(20, [30, 40])).toBe("badge-soft");
    expect(dliLiveBadgeClass(30, [30, 40])).toBe("badge-ok");
    expect(dliLiveBadgeClass(40, [30, 40])).toBe("badge-ok");
    expect(dliLiveBadgeClass(40.1, [30, 40])).toBe("badge-warn");
    expect(dliLiveBadgeClass(45, [30, 40])).toBe("badge-warn");
    expect(dliLiveBadgeClass(45.1, [30, 40])).toBe("badge-danger");
    // Inverted band [40, 30] normalizes to [30, 40].
    expect(dliLiveBadgeClass(25, [40, 30])).toBe("badge-soft");
    expect(dliLiveBadgeClass(35, [40, 30])).toBe("badge-ok");
    expect(dliLiveBadgeClass(43, [40, 30])).toBe("badge-warn");
    expect(dliLiveBadgeClass(46, [40, 30])).toBe("badge-danger");
  });
});

describe("renderTargetsExtraLiveBar", () => {
  it("returns nothing when ctx/live is missing or when no supplementary metrics exist", () => {
    expect(renderTargetsExtraLiveBar(null, makeLive(), enUi, enSep)).toBe(nothing);
    expect(renderTargetsExtraLiveBar({ name: "Tent" }, null, enUi, enSep)).toBe(nothing);
    expect(renderTargetsExtraLiveBar({ name: "Tent" }, makeLive(), enUi, enSep)).toBe(nothing);
  });

  it("renders dew-point spread, root-zone probes, drying equilibrium, and curing jars with DE formatting", () => {
    const ctx: TentContext = {
      name: "Trockenzelt",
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

    const el = renderToDiv(renderTargetsExtraLiveBar(ctx, live, deUi, deSep));
    expect(el.querySelector(".fg-live-strip")?.getAttribute("data-live-slot")).toBe(
      "targets-extra",
    );
    expect(el.querySelector(".targets-extra-tent")?.textContent).toBe("Trockenzelt:");
    expect(
      el
        .querySelector('.targets-extra-head ha-icon[icon="mdi:pulse"]')
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
    const chipGroup = el.querySelector(".diag-live-chips");
    expect(chipGroup?.getAttribute("role")).toBe("group");
    expect(chipGroup?.getAttribute("aria-label")).toBe(`${deUi.live_actual_prefix}: Trockenzelt`);

    expect(readChips(el)).toEqual([
      expectedChip(deUi.calc_dp_spread, "3,5 °C", "is-ok", {
        title: `${deUi.live_target_prefix}: ≥ 3,0 °C`,
      }),
      expectedChip("Coco 1 · VWC", "54,2\u00a0%", "is-soft"),
      expectedChip("Coco 1 · pH", "5,90", "is-ok", {
        title: `${deUi.live_target_prefix}: 5,6–6,2`,
      }),
      expectedChip("Coco 1 · EC", "1,65 mS/cm", "is-soft"),
      expectedChip("Coco 1 · H₂O", "20,0 °C", "is-ok", {
        title: `${deUi.live_target_prefix}: 18–22 °C`,
      }),
      expectedChip("Soil 2 · pH", "6,40", "is-ok", {
        title: `${deUi.live_target_prefix}: 6,0–6,8`,
      }),
      expectedChip("60/60", deUi.live_eq_ready, "is-ok", {
        statusIcon: "mdi:check-circle-outline",
      }),
      expectedChip("Jar A", "66,0\u00a0%", "is-danger", { title: deUi.live_burp_due }),
      expectedChip("Jar B", "60,5\u00a0%", "is-ok", { title: deUi.live_jar_ok }),
    ]);
  });

  it("renders warn/danger dew-point spread, drying phase gating, and curing/water-temp boundaries in EN locale", () => {
    const warnEl = renderToDiv(
      renderTargetsExtraLiveBar(
        { name: "Dry Tent", phase: "drying" },
        makeLive({ dpSpread: 2.0, dryingEq: false }),
        enUi,
        enSep,
      ),
    );
    expect(readChips(warnEl)).toEqual([
      expectedChip(enUi.calc_dp_spread, "2.0 °C", "is-warn", {
        title: `${enUi.live_target_prefix}: ≥ 2.5 °C`,
      }),
      expectedChip("60/60", enUi.live_eq_pending, "is-soft"),
    ]);

    // Outside drying phase, dryingEq is omitted; dpSpread < minSp - 0.8 renders danger.
    const flowerEl = renderToDiv(
      renderTargetsExtraLiveBar(
        { name: "Flower Tent", phase: "early_flower", targets: { dp_spread_c: 3.0 } },
        makeLive({
          dpSpread: 1.5,
          dryingEq: true,
          zones: [
            {
              name: "Cold",
              substrate: "standard_soil",
              vwc: null,
              ph: null,
              ec: null,
              waterTemp: 16.0,
            },
            {
              name: "Hot",
              substrate: "standard_soil",
              vwc: null,
              ph: null,
              ec: null,
              waterTemp: 24.5,
            },
          ],
          jars: [
            { name: "Too Dry", rh: 55.5, burpThreshold: 64 },
            { name: "Slight Dry", rh: 56.5, burpThreshold: 64 },
            { name: "Elevated", rh: 63.5, burpThreshold: 64 },
            { name: "Burp Exact", rh: 64.0, burpThreshold: 64 },
          ],
        }),
        enUi,
        enSep,
      ),
    );
    expect(readChips(flowerEl)).toEqual([
      expectedChip(enUi.calc_dp_spread, "1.5 °C", "is-danger", {
        title: `${enUi.live_target_prefix}: ≥ 3.0 °C`,
      }),
      expectedChip("Cold · H₂O", "16.0 °C", "is-warn", {
        title: `${enUi.live_target_prefix}: 18–22 °C`,
      }),
      expectedChip("Hot · H₂O", "24.5 °C", "is-danger", {
        title: `${enUi.live_target_prefix}: 18–22 °C`,
      }),
      expectedChip("Too Dry", "55.5%", "is-danger", { title: enUi.live_jar_ok }),
      expectedChip("Slight Dry", "56.5%", "is-warn", { title: enUi.live_jar_ok }),
      expectedChip("Elevated", "63.5%", "is-warn", { title: enUi.live_jar_ok }),
      expectedChip("Burp Exact", "64.0%", "is-danger", { title: enUi.live_burp_due }),
    ]);
  });

  it("wires clickable entity drill-down buttons and forwards custom live substrates", () => {
    const opened: string[] = [];
    const customSubstrates: SubstrateReference[] = [
      {
        substrate: "hydro_dwc",
        veg_vwc_pct: [80, 100],
        flower_vwc_pct: [80, 100],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.5–6.0" } },
      },
    ];
    const el = renderToDiv(
      renderTargetsExtraLiveBar(
        {
          name: "DWC Tent",
          targets: { dp_spread_c: 3.0 },
          entities: {
            dp_spread: "sensor.dry_dp",
            zones: [{ name: "Tub 1", substrate: "hydro_dwc", ph: "sensor.tub1_ph" }],
            jars: [{ name: "Jar A", rh: "sensor.jar_a_rh", burp_threshold: 64 }],
          },
        },
        makeLive({
          dpSpread: 3.5,
          zones: [
            { name: "Tub 1", substrate: "hydro_dwc", vwc: 95, ph: 5.8, ec: null, waterTemp: null },
          ],
          jars: [{ name: "Jar A", rh: 65.0, burpThreshold: 64 }],
        }),
        enUi,
        enSep,
        (entityId) => opened.push(entityId),
        customSubstrates,
      ),
    );

    expect(readChips(el)).toEqual([
      expectedChip(enUi.calc_dp_spread, "3.5 °C", "is-ok", {
        entityId: "sensor.dry_dp",
        title: `${enUi.live_target_prefix}: ≥ 3.0 °C · ${enUi.live_open_details}`,
      }),
      expectedChip("Tub 1 · VWC", "95.0%", "is-soft"),
      expectedChip("Tub 1 · pH", "5.80", "is-ok", {
        entityId: "sensor.tub1_ph",
        title: `${enUi.live_target_prefix}: 5.5–6.0 · ${enUi.live_open_details}`,
      }),
      expectedChip("Jar A", "65.0%", "is-danger", {
        entityId: "sensor.jar_a_rh",
        title: `${enUi.live_burp_due} · ${enUi.live_open_details}`,
      }),
    ]);

    const jarBtn = el.querySelector<HTMLButtonElement>(
      'button.targets-extra-item[data-entity-id="sensor.jar_a_rh"]',
    );
    const dpBtn = el.querySelector<HTMLButtonElement>(
      'button.targets-extra-item[data-entity-id="sensor.dry_dp"]',
    );
    expect(jarBtn?.type).toBe("button");
    expect(dpBtn?.type).toBe("button");
    jarBtn?.click();
    dpBtn?.click();
    expect(opened).toEqual(["sensor.jar_a_rh", "sensor.dry_dp"]);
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
    expect(renderDiagLiveTemplate(null, makeLive(), "light_stress", enUi, enSep)).toBe(nothing);
    expect(renderDiagLiveTemplate(baseCtx, null, "light_stress", enUi, enSep)).toBe(nothing);
  });

  it("renders light_heat chips with PPFD priority, DLI progress fallback, night/day temp band selection, and clickable drill-down", () => {
    const withPpfd = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({ temp: 25.0, vpd: 1.25, ppfd: 820.4, dli: 40, isLightsOn: true }),
        "light_stress",
        enUi,
        enSep,
      ),
    );
    expect(withPpfd.querySelector(".diag-live-head")?.textContent?.trim()).toBe(
      "Live readings for this check (Main Tent)",
    );
    expect(readChips(withPpfd)).toEqual([
      expectedChip("Air temperature", "25.0 °C", "is-ok", { title: "Target: 24.0–26.0 °C" }),
      expectedChip(enUi.col_vpd, "1.25 kPa", "is-ok", { title: "Target: 1.10–1.40 kPa" }),
      expectedChip(enUi.col_ppfd, "820 µmol", "is-ok", { title: "Target: 700–900 µmol" }),
    ]);

    // Unknown symptom falls back to light_heat; lights off uses night_temp_c; DLI shows when PPFD is absent.
    const withDliAndNight = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({ temp: 20.0, dli: 38.5, isLightsOn: false }),
        "unknown_symptom_id",
        enUi,
        enSep,
      ),
    );
    expect(
      withDliAndNight
        .querySelector('.diag-live-head ha-icon[icon="mdi:pulse"]')
        ?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(readChips(withDliAndNight)).toEqual([
      expectedChip("Air temperature", "20.0 °C", "is-ok", { title: "Target: 19.0–21.0 °C" }),
      expectedChip(enUi.col_dli, "38.5 mol/m²/d", "is-ok", { title: "Target: 35–45 mol/m²/d" }),
    ]);

    // When night_temp_c is absent during lights off, falls back to day_temp_c.
    const nightWithoutNightBand = renderToDiv(
      renderDiagLiveTemplate(
        { name: "Day-Only Band", targets: { day_temp_c: [24, 26] } },
        makeLive({ temp: 25.0, isLightsOn: false }),
        "light_stress",
        enUi,
        enSep,
      ),
    );
    expect(readChips(nightWithoutNightBand)).toEqual([
      expectedChip("Air temperature", "25.0 °C", "is-ok", { title: "Target: 24.0–26.0 °C" }),
    ]);

    // Morning DLI below target is normal accumulation progress ("is-soft"), never red danger.
    const morningDli = renderToDiv(
      renderDiagLiveTemplate(
        baseCtx,
        makeLive({ isLightsOn: true, dli: 10, ppfd: null }),
        "light_burn",
        enUi,
        enSep,
      ),
    );
    expect(readChips(morningDli)).toEqual([
      expectedChip(enUi.col_dli, "10.0 mol/m²/d", "is-soft", { title: "Target: 35–45 mol/m²/d" }),
    ]);

    // Excessive DLI (> hi + 5) escalates to danger; PPFD > hi + 100 escalates to danger.
    const hotDli = renderToDiv(
      renderDiagLiveTemplate(baseCtx, makeLive({ dli: 51.0 }), "light_burn", enUi, enSep),
    );
    expect(readChips(hotDli)).toEqual([
      expectedChip(enUi.col_dli, "51.0 mol/m²/d", "is-danger", { title: "Target: 35–45 mol/m²/d" }),
    ]);

    // Clickable entity drill-down renders native buttons with warning icons and open-details tooltip.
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
        makeLive({ temp: 26.8, vpd: 1.32, ppfd: 1050, isLightsOn: true }),
        "light_stress",
        enUi,
        enSep,
        (entityId) => opened.push(entityId),
      ),
    );
    expect(readChips(clickableEl)).toEqual([
      expectedChip("Air temperature", "26.8 °C", "is-warn", {
        entityId: "sensor.t1_temp",
        title: `Target: 24.0–26.0 °C · ${enUi.live_open_details}`,
      }),
      expectedChip(enUi.col_vpd, "1.32 kPa", "is-ok", {
        entityId: "sensor.t1_vpd",
        title: `Target: 1.10–1.40 kPa · ${enUi.live_open_details}`,
      }),
      expectedChip(enUi.col_ppfd, "1050 µmol", "is-danger", {
        entityId: "sensor.t1_ppfd",
        title: `Target: 700–900 µmol · ${enUi.live_open_details}`,
      }),
    ]);
    clickableEl
      .querySelector<HTMLButtonElement>('button.diag-live-chip[data-entity-id="sensor.t1_temp"]')
      ?.click();
    expect(opened).toEqual(["sensor.t1_temp"]);

    expect(renderDiagLiveTemplate({ name: "Empty" }, makeLive(), "light_stress", enUi, enSep)).toBe(
      nothing,
    );
  });

  it("renders nutrients_vpd chips with substrate-specific pH bands, custom substrates, and EC", () => {
    const customSubstrates: SubstrateReference[] = [
      {
        substrate: "hydro_dwc",
        veg_vwc_pct: [80, 100],
        flower_vwc_pct: [80, 100],
        pulse_seconds: 10,
        soak_minutes: 5,
        lights_on_delay_min: 30,
        lights_off_cutoff_min: 120,
        i18n: { en: { ph_range: "5.5–6.0" } },
      },
    ];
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
              name: "Living Low",
              substrate: "living_soil",
              vwc: 45,
              ph: 6.1,
              ec: null,
              waterTemp: null,
            },
            {
              name: "Living Ok",
              substrate: "living_soil",
              vwc: 45,
              ph: 6.5,
              ec: null,
              waterTemp: null,
            },
            {
              name: "DWC",
              substrate: "hydro_dwc",
              vwc: null,
              ph: 6.2,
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
        enUi,
        enSep,
        undefined,
        customSubstrates,
      ),
    );

    expect(readChips(el)).toEqual([
      expectedChip(enUi.col_vpd, "1.20 kPa", "is-ok", { title: "Target: 1.10–1.40 kPa" }),
      expectedChip("Coco · pH", "5.80", "is-ok", { title: "Target: 5.6–6.2" }),
      expectedChip("Coco · EC", "1.70 mS/cm", "is-soft"),
      expectedChip("Soil · pH", "6.50", "is-ok", { title: "Target: 6.0–6.8" }),
      expectedChip("Living Low · pH", "6.10", "is-warn", { title: "Target: 6.2–6.8" }),
      expectedChip("Living Ok · pH", "6.50", "is-ok", { title: "Target: 6.2–6.8" }),
      expectedChip("DWC · pH", "6.20", "is-warn", { title: "Target: 5.5–6.0" }),
      expectedChip("EC Only · EC", "1.40 mS/cm", "is-soft"),
    ]);

    expect(renderDiagLiveTemplate(baseCtx, makeLive(), "ca_def", enUi, enSep)).toBe(nothing);
  });

  it("renders mold chips enforcing hard max_rh_pct cap, dew-point spread threshold, and condensation risk", () => {
    // RH 59% is within +5% of [48, 55] but exceeds hard max_rh_pct=58 -> must escalate to danger.
    const capBreach = renderToDiv(
      renderDiagLiveTemplate(
        { ...baseCtx, targets: { ...baseCtx.targets, max_rh_pct: 58 } },
        makeLive({ rh: 59, dpSpread: 1.8, condRisk: true }),
        "botrytis",
        enUi,
        enSep,
      ),
    );
    expect(readChips(capBreach)).toEqual([
      expectedChip(enUi.col_rh, "59%", "is-danger", { title: "Target: 48–55%" }),
      expectedChip(enUi.calc_dp_spread, "1.8 °C", "is-danger", { title: "Target: ≥ 3.0 °C" }),
      expectedChip(enUi.live_dew_mold, enUi.condensation_on, "is-danger"),
    ]);

    // Mapped rh & condensation_risk render clickable buttons; unmapped derived dpSpread renders a static span.
    const opened: string[] = [];
    const safe = renderToDiv(
      renderDiagLiveTemplate(
        {
          name: "Safe Tent",
          targets: { rh_pct: [48, 55] },
          entities: { rh: "sensor.safe_rh", condensation_risk: "binary_sensor.safe_cond" },
        },
        makeLive({ rh: 52, dpSpread: 3.5, condRisk: false }),
        "pm",
        enUi,
        enSep,
        (entityId) => opened.push(entityId),
      ),
    );
    expect(readChips(safe)).toEqual([
      expectedChip(enUi.col_rh, "52%", "is-ok", {
        entityId: "sensor.safe_rh",
        title: `Target: 48–55% · ${enUi.live_open_details}`,
      }),
      expectedChip(enUi.calc_dp_spread, "3.5 °C", "is-ok", { title: "Target: ≥ 2.5 °C" }),
      expectedChip(enUi.live_dew_mold, enUi.condensation_off, "is-ok", {
        entityId: "binary_sensor.safe_cond",
        title: enUi.live_open_details,
      }),
    ]);

    safe
      .querySelector<HTMLButtonElement>('button[data-entity-id="binary_sensor.safe_cond"]')
      ?.click();
    expect(opened).toEqual(["binary_sensor.safe_cond"]);

    expect(renderDiagLiveTemplate(baseCtx, makeLive(), "botrytis", enUi, enSep)).toBe(nothing);
  });

  it("renders roots chips for VWC/water temp and falls back to air temp only when no zone probes exist", () => {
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
        enUi,
        enSep,
      ),
    );
    expect(readChips(withZones)).toEqual([
      expectedChip("Bed 1 · VWC", "52.3%", "is-soft"),
      expectedChip("Bed 1 · H₂O", "19.5 °C", "is-ok", { title: "Target: 18–22 °C" }),
    ]);

    const fallbackTemp = renderToDiv(
      renderDiagLiveTemplate(baseCtx, makeLive({ temp: 24.8 }), "pythium", enUi, enSep),
    );
    expect(readChips(fallbackTemp)).toEqual([
      expectedChip("Air temperature", "24.8 °C", "is-ok", { title: "Target: 24.0–26.0 °C" }),
    ]);

    expect(renderDiagLiveTemplate(baseCtx, makeLive(), "underwater", enUi, enSep)).toBe(nothing);
  });

  it("renders pests chips for air temp and RH without enforcing mold max_rh_pct hard cap", () => {
    const mitesEl = renderToDiv(
      renderDiagLiveTemplate(baseCtx, makeLive({ temp: 27.5, rh: 42 }), "mites", enUi, enSep),
    );
    expect(readChips(mitesEl)).toEqual([
      expectedChip("Air temperature", "27.5 °C", "is-warn", { title: "Target: 24.0–26.0 °C" }),
      expectedChip(enUi.col_rh, "42%", "is-danger", { title: "Target: 48–55%" }),
    ]);

    // Contrast with mold: RH 59% > max_rh_pct=58 stays "is-warn" for pests because it is within +5% of [48, 55].
    const thripsEl = renderToDiv(
      renderDiagLiveTemplate(
        { ...baseCtx, targets: { ...baseCtx.targets, max_rh_pct: 58 } },
        makeLive({ rh: 59 }),
        "thrips",
        enUi,
        enSep,
      ),
    );
    expect(readChips(thripsEl)).toEqual([
      expectedChip(enUi.col_rh, "59%", "is-warn", { title: "Target: 48–55%" }),
    ]);

    expect(renderDiagLiveTemplate(baseCtx, makeLive(), "thrips", enUi, enSep)).toBe(nothing);
  });

  it("localizes diagnostics labels, decimals, percent spacing, and tooltips in DE locale", () => {
    const deEl = renderToDiv(
      renderDiagLiveTemplate(
        {
          ...baseCtx,
          name: "Blütebox",
          entities: { rh: "sensor.box_rh", dp_spread: "sensor.box_dp" },
        },
        makeLive({ rh: 53, dpSpread: 3.4, condRisk: true }),
        "botrytis",
        deUi,
        deSep,
        () => {},
      ),
    );

    expect(deEl.querySelector(".diag-live-head")?.textContent?.trim()).toBe(
      "Passende Live-Werte zum Prüfen (Blütebox)",
    );
    expect(deEl.querySelector(".diag-live-chips")?.getAttribute("aria-label")).toBe(
      "Passende Live-Werte zum Prüfen (Blütebox)",
    );
    expect(readChips(deEl)).toEqual([
      expectedChip(deUi.col_rh, "53\u00a0%", "is-ok", {
        entityId: "sensor.box_rh",
        title: `${deUi.live_target_prefix}: 48–55\u00a0% · ${deUi.live_open_details}`,
      }),
      expectedChip(deUi.calc_dp_spread, "3,4 °C", "is-ok", {
        entityId: "sensor.box_dp",
        title: `${deUi.live_target_prefix}: ≥ 3,0 °C · ${deUi.live_open_details}`,
      }),
      expectedChip(deUi.live_dew_mold, deUi.condensation_on, "is-danger"),
    ]);
  });
});
