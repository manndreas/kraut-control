import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildPhasePlanPayload,
  buildStartNewServiceData,
  clampPlanDays,
  isRunConfirmStillValid,
  positiveFiniteInt,
  validPlanItems,
} from "../src/cards/run/actions.ts";
import {
  activePlannedDays,
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  availableRunTabs,
  dryingReadinessLabelKey,
  formatCurrency,
  formatDecimal,
  formatDryingDetail,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatRolePercent,
  formatSlotWindowLocal,
  formatTariff,
  formatWatts,
  harvestWindowLabelKey,
  harvestWindowTone,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  limitingFactorKey,
  normalizeRunTab,
  parseHarvestTargetDay,
  parseOptionalDryYield,
  parseTrichomeSplit,
  phaseAccentColor,
  phaseIcon,
  type RunCardTab,
  type RunConfirmAction,
  type RunTone,
  resolveStabilityPresentation,
  resolveTabBadgeTone,
  roleEnergyColor,
  stabilityTone,
  statusToneIcon,
  trichomeStageLabelKey,
} from "../src/cards/run/helpers.ts";
import type { GrowthPhaseKey } from "../src/shared/phases.ts";
import type {
  DryingReadinessStatus,
  HarvestWindowStatus,
  RunCarbonFilterSeverity,
  RunCarbonFilterStatus,
  RunHarvestReadinessPayload,
  RunLimitingFactor,
  RunPhasePlanPayload,
  RunStabilityLevel,
  TrichomeStage,
} from "../src/types.ts";
import {
  makeRunCarbonFilter as makeAkf,
  makeRunEnergy as makeEnergy,
  makeRunPayload as makePayload,
} from "./fixtures/payloads.ts";

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__proto__",
];

function makePlan(overrides: Partial<RunPhasePlanPayload> = {}): RunPhasePlanPayload {
  return {
    items: [],
    total_planned_days: 90,
    is_custom: false,
    active_phase_due: false,
    active_planned_days: null,
    phase_plan_due_entity_id: null,
    ...overrides,
  };
}

function makeHarvestReadiness(
  overrides: Partial<RunHarvestReadinessPayload> = {},
): RunHarvestReadinessPayload {
  return {
    reference_basis: "flower_day",
    current_day: 56,
    window_start_day: 56,
    window_end_day: 70,
    expected_harvest_day: null,
    window_status: "early",
    progress_pct: 50,
    trichome_count: 0,
    latest_trichomes: null,
    trichome_stage: "none",
    estimated_days_to_target: null,
    harvest_slot_preference: "any_time",
    harvest_ready_marked: false,
    slot_available: false,
    slot_open_now: false,
    slot_start_utc: null,
    slot_end_utc: null,
    drying_readiness_status: "no_lung_room",
    drying_room_temp_c: null,
    drying_room_rh_pct: null,
    harvest_slot_entity_id: null,
    ...overrides,
  };
}

describe("cards/run/helpers re-exports and tab routing", () => {
  it("re-exports shared phase, format, and trichome primitives intact", () => {
    expect(akfDisplayPercent(94.9)).toBe(94);
    expect(formatDecimal(12.34, 1, "de")).toBe("12,3");
    expect(formatPercent(88.9, 1, "de")).toBe("88,9\u00a0%");
    expect(parseTrichomeSplit("10", "75", "15").valid).toBe(true);
    expect(phaseAccentColor("late_flower")).toBe("#ec4899");
    expect(stabilityTone("poor")).toBe("error");
  });

  it("normalizes YAML initial_tab strictly and rejects non-matching or non-string inputs", () => {
    expect(normalizeRunTab("overview")).toBe("overview");
    expect(normalizeRunTab("plan")).toBe("plan");
    expect(normalizeRunTab("energy")).toBe("energy");

    for (const invalid of [
      "",
      "PLAN",
      " plan ",
      "Energy",
      "unknown",
      "toString",
      "__proto__",
      null,
      undefined,
      0,
      true,
      {},
      ["plan"],
    ]) {
      expect(normalizeRunTab(invalid)).toBe("overview");
    }
  });

  it("computes capability-gated tabs in deterministic order without mutation aliasing", () => {
    expect(
      availableRunTabs(makePayload({ phase_plan: null, harvest_readiness: null, energy: null })),
    ).toEqual(["overview"]);
    expect(
      availableRunTabs(
        makePayload({ phase_plan: makePlan(), harvest_readiness: null, energy: null }),
      ),
    ).toEqual(["overview", "plan"]);
    expect(
      availableRunTabs(
        makePayload({
          phase_plan: null,
          harvest_readiness: makeHarvestReadiness(),
          energy: null,
        }),
      ),
    ).toEqual(["overview", "plan"]);
    expect(
      availableRunTabs(
        makePayload({
          phase_plan: makePlan(),
          harvest_readiness: makeHarvestReadiness(),
          energy: makeEnergy(),
        }),
      ),
    ).toEqual(["overview", "plan", "energy"]);

    const payload = makePayload({ phase_plan: makePlan(), energy: makeEnergy() });
    const first = availableRunTabs(payload);
    first.push("overview");
    expect(availableRunTabs(payload)).toEqual(["overview", "plan", "energy"]);
  });
});

describe("cards/run/helpers activePlannedDays and resolveTabBadgeTone", () => {
  it("resolves activePlannedDays while guarding non-finite, non-positive, and malformed payloads", () => {
    expect(activePlannedDays(null)).toBeNull();
    expect(activePlannedDays(undefined)).toBeNull();

    const withActiveItem = makePlan({
      active_planned_days: 21,
      items: [
        {
          phase: "early_flower",
          label: "Early Flower",
          planned_days: 28,
          actual_days: 10,
          status: "active",
          is_custom: false,
          due: false,
        },
      ],
    });
    expect(activePlannedDays(withActiveItem)).toBe(21);

    for (const badActiveDays of [
      0,
      -0,
      -7,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      null,
      undefined,
      "14" as unknown as number,
    ]) {
      expect(
        activePlannedDays(
          makePlan({
            active_planned_days: badActiveDays,
            items: withActiveItem.items,
          }),
        ),
      ).toBe(28);
    }

    for (const badItemDays of [
      0,
      -0,
      -4,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "28" as unknown as number,
    ]) {
      expect(
        activePlannedDays(
          makePlan({
            active_planned_days: null,
            items: [
              {
                phase: "early_flower",
                label: "Early Flower",
                planned_days: badItemDays,
                actual_days: 5,
                status: "active",
                is_custom: false,
                due: false,
              },
            ],
          }),
        ),
      ).toBeNull();
    }

    expect(
      activePlannedDays(
        makePlan({
          items: [
            {
              phase: "seedling",
              label: "Seedling",
              planned_days: 14,
              actual_days: 14,
              status: "completed",
              is_custom: false,
              due: false,
            },
          ],
        }),
      ),
    ).toBeNull();

    expect(
      activePlannedDays({
        ...makePlan(),
        items: null as unknown as RunPhasePlanPayload["items"],
      }),
    ).toBeNull();
  });

  it("computes semantic tab badge tones across overview, plan, energy, and unknown tabs", () => {
    expect(resolveTabBadgeTone("overview", makePayload({ carbon_filter: null }))).toBeNull();
    expect(
      resolveTabBadgeTone(
        "overview",
        makePayload({ carbon_filter: makeAkf({ status: "ok", severity: "ok" }) }),
      ),
    ).toBeNull();
    expect(
      resolveTabBadgeTone(
        "overview",
        makePayload({ carbon_filter: makeAkf({ status: "replace", severity: "warning" }) }),
      ),
    ).toBe("warn");
    expect(
      resolveTabBadgeTone(
        "overview",
        makePayload({ carbon_filter: makeAkf({ status: "warning", severity: "error" }) }),
      ),
    ).toBe("error");
    expect(
      resolveTabBadgeTone(
        "overview",
        makePayload({ carbon_filter: makeAkf({ status: "replace", severity: "ok" }) }),
      ),
    ).toBeNull();

    // Plan tab priority: due / past_window / drying warning in or past window -> warn
    expect(
      resolveTabBadgeTone(
        "plan",
        makePayload({
          phase_plan: makePlan({ active_phase_due: true }),
          harvest_readiness: makeHarvestReadiness({
            window_status: "in_window",
            slot_open_now: true,
          }),
        }),
      ),
    ).toBe("warn");
    expect(
      resolveTabBadgeTone(
        "plan",
        makePayload({
          phase_plan: null,
          harvest_readiness: makeHarvestReadiness({ window_status: "past_window" }),
        }),
      ),
    ).toBe("warn");

    const warnDryingStatuses: readonly DryingReadinessStatus[] = [
      "warm",
      "humid",
      "dry",
      "cold",
      "unavailable",
    ];
    for (const status of warnDryingStatuses) {
      expect(
        resolveTabBadgeTone(
          "plan",
          makePayload({
            phase_plan: null,
            harvest_readiness: makeHarvestReadiness({
              window_status: "in_window",
              drying_readiness_status: status,
            }),
          }),
        ),
      ).toBe("warn");
      expect(
        resolveTabBadgeTone(
          "plan",
          makePayload({
            phase_plan: null,
            harvest_readiness: makeHarvestReadiness({
              window_status: "early",
              drying_readiness_status: status,
            }),
          }),
        ),
      ).toBeNull();
    }

    for (const nonWarnDrying of ["ready", "no_lung_room"] as const) {
      expect(
        resolveTabBadgeTone(
          "plan",
          makePayload({
            phase_plan: null,
            harvest_readiness: makeHarvestReadiness({
              window_status: "in_window",
              drying_readiness_status: nonWarnDrying,
            }),
          }),
        ),
      ).toBe("ok");
    }

    expect(
      resolveTabBadgeTone(
        "plan",
        makePayload({
          phase_plan: null,
          harvest_readiness: makeHarvestReadiness({
            window_status: "early",
            slot_open_now: true,
          }),
        }),
      ),
    ).toBe("ok");
    expect(
      resolveTabBadgeTone("plan", makePayload({ phase_plan: null, harvest_readiness: null })),
    ).toBeNull();

    expect(resolveTabBadgeTone("energy", makePayload({ energy: null }))).toBeNull();
    expect(
      resolveTabBadgeTone(
        "energy",
        makePayload({ energy: makeEnergy({ live_power_unavailable: false }) }),
      ),
    ).toBeNull();
    expect(
      resolveTabBadgeTone(
        "energy",
        makePayload({ energy: makeEnergy({ live_power_unavailable: true }) }),
      ),
    ).toBe("error");

    expect(resolveTabBadgeTone("unexpected" as RunCardTab, makePayload())).toBeNull();
    expect(resolveTabBadgeTone("toString" as RunCardTab, makePayload())).toBeNull();
  });
});

describe("cards/run/helpers phaseIcon and roleEnergyColor safety", () => {
  it("maps every GrowthPhase key from icons.json to a valid mdi icon with stage-grouped defaults", () => {
    const iconsPath = resolve(process.cwd(), "custom_components/kraut_control/icons.json");
    const iconsJson = JSON.parse(readFileSync(iconsPath, "utf8")) as {
      entity: {
        select: {
          growth_phase: {
            default: string;
            state: Record<string, string>;
          };
        };
      };
    };
    const backendPhases = Object.keys(iconsJson.entity.select.growth_phase.state).sort();
    const expectedPhases: readonly GrowthPhaseKey[] = [
      "propagation",
      "seedling",
      "early_veg",
      "late_veg",
      "stretch",
      "early_flower",
      "late_flower",
      "drying",
      "curing",
    ];
    expect([...expectedPhases].sort()).toEqual(backendPhases);

    // Fallback matches icons.json entity.select.growth_phase.default.
    expect(phaseIcon(undefined)).toBe(iconsJson.entity.select.growth_phase.default);
    expect(phaseIcon(null)).toBe("mdi:sprout-outline");

    expect(phaseIcon("propagation")).toBe("mdi:content-cut");
    expect(phaseIcon("seedling")).toBe("mdi:sprout-outline");
    expect(phaseIcon("early_veg")).toBe("mdi:leaf");
    expect(phaseIcon("late_veg")).toBe("mdi:leaf");
    expect(phaseIcon("stretch")).toBe("mdi:flower-outline");
    expect(phaseIcon("early_flower")).toBe("mdi:flower-outline");
    expect(phaseIcon("late_flower")).toBe("mdi:flower-outline");
    expect(phaseIcon("drying")).toBe("mdi:weather-windy");
    expect(phaseIcon("curing")).toBe("mdi:bottle-tonic-outline");
  });

  it("maps all tracked energy roles to valid hex colors and keeps non-other roles distinct", () => {
    const trackedRoles = [
      "grow_light",
      "exhaust_fan",
      "circulation_fan",
      "dehumidifier",
      "humidifier",
      "cooler",
      "heater",
    ] as const;

    const seen = new Set<string>();
    for (const role of trackedRoles) {
      const color = roleEnergyColor(role);
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
      expect(color).not.toBe("#64748b");
      seen.add(color);
    }
    expect(seen.size).toBe(trackedRoles.length);
    expect(roleEnergyColor("other")).toBe("#64748b");
  });

  it("blocks prototype-key leaks and malformed runtime inputs on phaseIcon and roleEnergyColor", () => {
    for (const key of OBJECT_PROTOTYPE_KEYS) {
      expect(phaseIcon(key)).toBe("mdi:sprout-outline");
      expect(roleEnergyColor(key)).toBe("#64748b");
    }

    const unknownStrings = ["", "   ", "SEEDLING", " seedling ", "GROW_LIGHT", "unknown"];
    for (const input of unknownStrings) {
      expect(phaseIcon(input)).toBe("mdi:sprout-outline");
      expect(roleEnergyColor(input)).toBe("#64748b");
    }

    const nonStrings: readonly unknown[] = [null, undefined, 42, true, {}, ["seedling"], Symbol()];
    for (const bad of nonStrings) {
      expect(phaseIcon(bad as string)).toBe("mdi:sprout-outline");
      expect(roleEnergyColor(bad as string)).toBe("#64748b");
    }
  });
});

describe("cards/run/helpers stability, AKF, lifecycle, and harvest status mappings", () => {
  it("maps status tones, limiting factors, and reconciled stability presentations exhaustively", () => {
    expect(statusToneIcon("ok")).toBe("mdi:check-circle");
    expect(statusToneIcon("warn")).toBe("mdi:alert-circle");
    expect(statusToneIcon("error")).toBe("mdi:alert-octagon");
    expect(statusToneIcon("muted")).toBe("mdi:minus-circle-outline");
    expect(statusToneIcon("unknown" as RunTone)).toBe("mdi:minus-circle-outline");

    expect(limitingFactorKey("optimal")).toBeNull();
    expect(limitingFactorKey(null)).toBeNull();
    expect(limitingFactorKey(undefined)).toBeNull();
    expect(limitingFactorKey("toString" as RunLimitingFactor)).toBeNull();
    expect(limitingFactorKey("temperature")).toBe("factor_temperature");
    expect(limitingFactorKey("vpd")).toBe("factor_vpd");
    expect(limitingFactorKey("humidity")).toBe("factor_humidity");
    expect(limitingFactorKey("mold_risk")).toBe("factor_mold_risk");
    expect(limitingFactorKey("humidity_ceiling")).toBe("factor_humidity_ceiling");
    expect(limitingFactorKey("sensor_unavailable")).toBe("factor_sensor_unavailable");

    // Offline sensor escalates to error regardless of EMA stability level.
    for (const level of ["good", "warn", "poor", "unknown", null, undefined] as const) {
      expect(resolveStabilityPresentation(level, "sensor_unavailable")).toEqual({
        tone: "error",
        icon: "mdi:alert-octagon",
        hintKey: "limiting_prefix",
        factorKey: "factor_sensor_unavailable",
        hintTone: "error",
      });
    }

    expect(resolveStabilityPresentation("good", "mold_risk")).toEqual({
      tone: "ok",
      icon: "mdi:check-circle",
      hintKey: "limiting_prefix",
      factorKey: "factor_mold_risk",
      hintTone: "muted",
    });
    expect(resolveStabilityPresentation("warn", "humidity_ceiling")).toEqual({
      tone: "warn",
      icon: "mdi:alert-circle",
      hintKey: "limiting_prefix",
      factorKey: "factor_humidity_ceiling",
      hintTone: "warn",
    });
    expect(resolveStabilityPresentation("unknown", "humidity")).toEqual({
      tone: "muted",
      icon: "mdi:minus-circle-outline",
      hintKey: "limiting_prefix",
      factorKey: "factor_humidity",
      hintTone: "muted",
    });
    expect(resolveStabilityPresentation(null, null)).toEqual({
      tone: "muted",
      icon: "mdi:minus-circle-outline",
      hintKey: "stability_waiting_hint",
      factorKey: null,
      hintTone: "muted",
    });
    expect(resolveStabilityPresentation("unexpected" as RunStabilityLevel, "optimal")).toEqual({
      tone: "muted",
      icon: "mdi:minus-circle-outline",
      hintKey: "stability_waiting_hint",
      factorKey: null,
      hintTone: "muted",
    });
    expect(resolveStabilityPresentation("warn", "optimal")).toEqual({
      tone: "warn",
      icon: "mdi:alert-circle",
      hintKey: "stability_recovering_hint",
      factorKey: null,
      hintTone: "warn",
    });
    expect(resolveStabilityPresentation("poor", null)).toEqual({
      tone: "error",
      icon: "mdi:alert-octagon",
      hintKey: "stability_recovering_hint",
      factorKey: null,
      hintTone: "error",
    });
    expect(resolveStabilityPresentation("good", "optimal")).toEqual({
      tone: "ok",
      icon: "mdi:check-circle",
      hintKey: "stability_optimal_hint",
      factorKey: null,
      hintTone: "ok",
    });
  });

  it("maps AKF severity overrides, fallback statuses, and lifecycle confirmation semantics", () => {
    expect(akfTone("ok", "error")).toBe("error");
    expect(akfTone("replace", "warning")).toBe("warn");
    expect(akfTone("replace", "ok")).toBe("ok");
    expect(akfTone("replace", null)).toBe("error");
    expect(akfTone("warning", undefined)).toBe("warn");
    expect(akfTone("ok", undefined)).toBe("ok");
    expect(
      akfTone("unexpected" as RunCarbonFilterStatus, "unexpected" as RunCarbonFilterSeverity),
    ).toBe("ok");

    expect(akfStatusLabelKey("replace")).toBe("akf_status_replace");
    expect(akfStatusLabelKey("warning")).toBe("akf_status_warning");
    expect(akfStatusLabelKey("ok")).toBe("akf_status_ok");
    expect(akfStatusLabelKey("unexpected" as RunCarbonFilterStatus)).toBe("akf_status_ok");

    expect(isPrimaryLifecycleAction("late_flower", "finish_drying")).toBe(true);
    expect(isPrimaryLifecycleAction("drying", "finish_curing")).toBe(true);
    expect(isPrimaryLifecycleAction("curing", "start_new")).toBe(true);
    expect(isPrimaryLifecycleAction(null, "finish_drying")).toBe(false);
    expect(isPrimaryLifecycleAction(undefined, "start_new")).toBe(false);
    expect(isPrimaryLifecycleAction("drying", "finish_drying")).toBe(false);

    expect(isDestructiveConfirmAction("curing", "reset_akf")).toBe(true);
    expect(isDestructiveConfirmAction(null, "reset_akf")).toBe(true);
    expect(isDestructiveConfirmAction("curing", "start_new")).toBe(false);
    expect(isDestructiveConfirmAction("drying", "start_new")).toBe(true);
    expect(isDestructiveConfirmAction(null, "start_new")).toBe(true);
    expect(isDestructiveConfirmAction(undefined, "start_new")).toBe(true);
    for (const nonDestructive of [
      "finish_drying",
      "finish_curing",
      "reset_plan",
      "cancel_shift",
    ] satisfies readonly RunConfirmAction[]) {
      expect(isDestructiveConfirmAction("late_flower", nonDestructive)).toBe(false);
    }
  });

  it("maps harvest window, trichome stage, and drying readiness enums with safe fallbacks", () => {
    expect(harvestWindowTone("in_window")).toBe("ok");
    expect(harvestWindowTone("past_window")).toBe("warn");
    expect(harvestWindowTone("early")).toBe("muted");
    expect(harvestWindowTone("unexpected" as HarvestWindowStatus)).toBe("muted");

    expect(harvestWindowLabelKey("in_window")).toBe("harvest_status_in_window");
    expect(harvestWindowLabelKey("past_window")).toBe("harvest_status_past_window");
    expect(harvestWindowLabelKey("early")).toBe("harvest_status_early");
    expect(harvestWindowLabelKey("unexpected" as HarvestWindowStatus)).toBe("harvest_status_early");

    expect(trichomeStageLabelKey("immature")).toBe("trichome_stage_immature");
    expect(trichomeStageLabelKey("approaching")).toBe("trichome_stage_approaching");
    expect(trichomeStageLabelKey("peak_window")).toBe("trichome_stage_peak_window");
    expect(trichomeStageLabelKey("late_amber")).toBe("trichome_stage_late_amber");
    expect(trichomeStageLabelKey("none")).toBe("trichome_stage_none");
    expect(trichomeStageLabelKey("unexpected" as TrichomeStage)).toBe("trichome_stage_none");

    expect(dryingReadinessLabelKey("ready")).toBe("harvest_check_drying_ready");
    expect(dryingReadinessLabelKey("warm")).toBe("harvest_check_drying_warm");
    expect(dryingReadinessLabelKey("humid")).toBe("harvest_check_drying_humid");
    expect(dryingReadinessLabelKey("dry")).toBe("harvest_check_drying_dry");
    expect(dryingReadinessLabelKey("cold")).toBe("harvest_check_drying_cold");
    expect(dryingReadinessLabelKey("unavailable")).toBe("harvest_check_drying_unavailable");
    expect(dryingReadinessLabelKey("no_lung_room")).toBe("harvest_check_drying_no_room");
    expect(dryingReadinessLabelKey("unexpected" as DryingReadinessStatus)).toBe(
      "harvest_check_drying_no_room",
    );
  });
});

describe("cards/run/helpers input parsers", () => {
  it("parses valid harvest target days and rejects non-integer, out-of-range, and exotic numeric syntax", () => {
    expect(parseHarvestTargetDay("")).toEqual({ valid: false, value: Number.NaN, empty: true });
    expect(parseHarvestTargetDay("   ")).toEqual({ valid: false, value: Number.NaN, empty: true });
    expect(parseHarvestTargetDay(undefined as unknown as string)).toEqual({
      valid: false,
      value: Number.NaN,
      empty: true,
    });

    expect(parseHarvestTargetDay("21")).toEqual({ valid: true, value: 21, empty: false });
    expect(parseHarvestTargetDay(" 63 ")).toEqual({ valid: true, value: 63, empty: false });
    expect(parseHarvestTargetDay("063")).toEqual({ valid: true, value: 63, empty: false });
    expect(parseHarvestTargetDay("240")).toEqual({ valid: true, value: 240, empty: false });

    const invalidInputs = [
      "0",
      "-0",
      "-21",
      "+63",
      "20",
      "241",
      "9".repeat(400),
      "63.0",
      "63.",
      "63.5",
      "63,5",
      "1e2",
      "0x3f",
      "0o77",
      "0b111111",
      "NaN",
      "Infinity",
      "63d",
      "abc",
    ];
    for (const bad of invalidInputs) {
      const parsed = parseHarvestTargetDay(bad);
      expect(parsed.empty, `input=${bad}`).toBe(false);
      expect(parsed.valid, `input=${bad}`).toBe(false);
      expect(Number.isNaN(parsed.value), `input=${bad}`).toBe(true);
    }
  });

  it("parses optional dry yield with dot/comma decimals while rejecting -0, exotic syntax, and overflow", () => {
    expect(parseOptionalDryYield("")).toEqual({ empty: true, valid: true, value: null });
    expect(parseOptionalDryYield(" \t\n ")).toEqual({ empty: true, valid: true, value: null });
    expect(parseOptionalDryYield(null as unknown as string)).toEqual({
      empty: true,
      valid: true,
      value: null,
    });

    const zero = parseOptionalDryYield("0");
    expect(zero).toEqual({ empty: false, valid: true, value: 0 });
    expect(Object.is(zero.value, 0)).toBe(true);

    expect(parseOptionalDryYield("0.0")).toEqual({ empty: false, valid: true, value: 0 });
    expect(parseOptionalDryYield("0,0")).toEqual({ empty: false, valid: true, value: 0 });
    expect(parseOptionalDryYield("0.04")).toEqual({ empty: false, valid: true, value: 0 });
    expect(parseOptionalDryYield(" 142,5 ")).toEqual({ empty: false, valid: true, value: 142.5 });
    expect(parseOptionalDryYield("120.56")).toEqual({ empty: false, valid: true, value: 120.6 });
    expect(parseOptionalDryYield("9999.99")).toEqual({ empty: false, valid: true, value: 10000 });
    expect(parseOptionalDryYield("10000")).toEqual({ empty: false, valid: true, value: 10000 });
    expect(parseOptionalDryYield("10000.0")).toEqual({ empty: false, valid: true, value: 10000 });
    expect(parseOptionalDryYield("10000,0")).toEqual({ empty: false, valid: true, value: 10000 });

    const invalidInputs = [
      "-0",
      "-0.1",
      "-1",
      "+100",
      "10000.01",
      "10001",
      "9".repeat(400),
      "1e3",
      "1e-2",
      "0x64",
      "0o144",
      "0b1100",
      "1,234.5",
      "1.234,5",
      "12,34,56",
      "12.",
      "12,",
      ".5",
      ",5",
      ".",
      ",",
      "NaN",
      "Infinity",
      "100g",
      "abc",
    ];
    for (const bad of invalidInputs) {
      expect(parseOptionalDryYield(bad), `input=${bad}`).toEqual({
        empty: false,
        valid: false,
        value: null,
      });
    }
  });
});

describe("cards/run/helpers numeric, currency, drying, and slot-window formatters", () => {
  it("formats role percentages with sub-0.5% floor, DIN 5008 DE NBSP, and -0 safety", () => {
    expect(formatRolePercent(Number.NaN, "en")).toBe("—");
    expect(formatRolePercent(Number.POSITIVE_INFINITY, "de")).toBe("—");
    expect(formatRolePercent(Number.NEGATIVE_INFINITY, "en")).toBe("—");

    expect(formatRolePercent(0.01, "en")).toBe("< 1%");
    expect(formatRolePercent(0.49, "en")).toBe("< 1%");
    expect(formatRolePercent(0.01, "de")).toBe("< 1\u00a0%");
    expect(formatRolePercent(0.49, "de_AT")).toBe("< 1\u00a0%");
    expect(formatRolePercent(0.5, "en")).toBe("1%");
    expect(formatRolePercent(0.5, "de")).toBe("1\u00a0%");

    expect(formatRolePercent(0, "en")).toBe("0%");
    expect(formatRolePercent(-0, "de")).toBe("0\u00a0%");
    expect(formatRolePercent(-0.2, "en")).toBe("0%");
    expect(formatRolePercent(-5, "en")).toBe("−5%");
    expect(formatRolePercent(42.4, null)).toBe("42%");
  });

  it("formats kWh, hours, and watts with smooth threshold rounding and non-finite/-0 guards", () => {
    for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(formatEnergyKwh(nonFinite, "en")).toBe("—");
      expect(formatHours(nonFinite, "en")).toBe("—");
      expect(formatWatts(nonFinite, "en")).toBe("—");
    }

    expect(formatEnergyKwh(0, "en")).toBe("0.00\u00a0kWh");
    expect(formatEnergyKwh(-0, "de")).toBe("0,00\u00a0kWh");
    expect(formatEnergyKwh(-0.001, "en")).toBe("0.00\u00a0kWh");
    expect(formatEnergyKwh(9.994, "en")).toBe("9.99\u00a0kWh");
    expect(formatEnergyKwh(9.995, "en")).toBe("10.0\u00a0kWh");
    expect(formatEnergyKwh(9.996, "de")).toBe("10,0\u00a0kWh");
    expect(formatEnergyKwh(-9.996, "en")).toBe("−10.0\u00a0kWh");
    expect(formatEnergyKwh(1250.4, "en")).toBe("1,250.4\u00a0kWh");
    expect(formatEnergyKwh(1250.4, "de")).toBe("1.250,4\u00a0kWh");

    expect(formatHours(0, "en")).toBe("0.0");
    expect(formatHours(-0, "de")).toBe("0,0");
    expect(formatHours(-0.01, "en")).toBe("0.0");
    expect(formatHours(9.94, "en")).toBe("9.9");
    expect(formatHours(9.95, "en")).toBe("10");
    expect(formatHours(9.96, "de")).toBe("10");
    expect(formatHours(1240, "en")).toBe("1,240");
    expect(formatHours(1240, "de")).toBe("1.240");
    expect(formatHours(-12.4, "en")).toBe("−12");

    expect(formatWatts(0, "en")).toBe("0\u00a0W");
    expect(formatWatts(-0, "en")).toBe("0\u00a0W");
    expect(formatWatts(-0.4, "en")).toBe("0\u00a0W");
    expect(formatWatts(342.4, "en")).toBe("342\u00a0W");
    expect(formatWatts(1240, "en")).toBe("1,240\u00a0W");
    expect(formatWatts(1240, "de")).toBe("1.240\u00a0W");
    expect(formatWatts(-15, "en")).toBe("−15\u00a0W");
  });

  it("formats currency and tariff safely for blank/whitespace codes, ISO minor units, and invalid fallbacks", () => {
    for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(formatCurrency(nonFinite, "EUR", "en")).toBe("—");
      expect(formatTariff(nonFinite, "EUR", "de")).toBe("—");
    }

    // Blank, whitespace-only, or missing currency defaults to EUR without trailing NBSP leaks.
    const eurRef = formatCurrency(59.07, "EUR", "en");
    expect(formatCurrency(59.07, "", "en")).toBe(eurRef);
    expect(formatCurrency(59.07, "   ", "en")).toBe(eurRef);
    expect(formatCurrency(59.07, null, "en")).toBe(eurRef);
    expect(formatCurrency(59.07, undefined, "en")).toBe(eurRef);
    expect(formatCurrency(59.07, " eur ", "en")).toBe(eurRef);

    const eurTariffRef = formatTariff(0.3245, "EUR", "de");
    expect(formatTariff(0.3245, "   ", "de")).toBe(eurTariffRef);
    expect(formatTariff(0.3245, null, "de")).toBe(eurTariffRef);

    // Zero-decimal (JPY) and 3-decimal (KWD) ISO codes preserve explicit 2..4 fraction bounds.
    expect(formatCurrency(59.07, "JPY", "en")).toContain("59.07");
    expect(formatCurrency(59.07, "KWD", "en")).toContain("59.07");
    expect(formatTariff(0.3245, "JPY", "en")).toContain("0.3245");

    // Negative zero and negative currency values normalize minus sign consistently.
    expect(formatCurrency(-0, "EUR", "en")).not.toMatch(/[-−]/);
    expect(formatCurrency(-0.001, "EUR", "en")).not.toMatch(/[-−]/);
    expect(formatCurrency(-59.07, "CHF", "de-CH")).toContain("−");

    // Invalid currency codes fall back cleanly with locale grouping, precision, and bad-locale safety.
    expect(formatCurrency(1234.56, "INVALID_CUR", "en")).toBe("1,234.56\u00a0INVALID_CUR");
    expect(formatCurrency(1234.56, "INVALID_CUR", "de")).toBe("1.234,56\u00a0INVALID_CUR");
    expect(formatCurrency(59.07, "INVALID_CUR", "!!!bad!!!")).toBe("59.07\u00a0INVALID_CUR");
    expect(formatCurrency(-0.001, "INVALID_CUR", "en")).toBe("0.00\u00a0INVALID_CUR");

    expect(formatTariff(0.3, "INVALID_CUR", "en")).toBe("0.30\u00a0INVALID_CUR");
    expect(formatTariff(0.3245, "INVALID_CUR", "en")).toBe("0.3245\u00a0INVALID_CUR");
    expect(formatTariff(0.3245, "INVALID_CUR", "de")).toBe("0,3245\u00a0INVALID_CUR");
    expect(formatTariff(1234.5, "INVALID_CUR", "en")).toBe("1,234.50\u00a0INVALID_CUR");
    expect(formatTariff(1234.5, "INVALID_CUR", "de")).toBe("1.234,50\u00a0INVALID_CUR");
    expect(formatTariff(-0.00001, "INVALID_CUR", "en")).toBe("0.00\u00a0INVALID_CUR");
    expect(formatTariff(-0.3245, "INVALID_CUR", "en")).toBe("−0.3245\u00a0INVALID_CUR");
    expect(formatTariff(1.5e21, "INVALID_CUR", "en")).toBe(
      "1,500,000,000,000,000,000,000.00\u00a0INVALID_CUR",
    );
  });

  it("formats drying climate detail with locale spacing, partial readings, and non-finite guards", () => {
    expect(formatDryingDetail(19.2, 57, "en")).toBe("19.2 °C · 57%");
    expect(formatDryingDetail(19.2, 57, "de")).toBe("19,2\u00a0°C · 57\u00a0%");
    expect(formatDryingDetail(19.2, null, "en")).toBe("19.2 °C");
    expect(formatDryingDetail(null, 57.6, "de")).toBe("58\u00a0%");
    expect(formatDryingDetail(null, undefined, "en")).toBe("");
    expect(formatDryingDetail(Number.NaN, Number.POSITIVE_INFINITY, "de")).toBe("");
    expect(formatDryingDetail(-0, -0, "en")).toBe("0.0 °C · 0%");
    expect(formatDryingDetail(-2.4, 55, "en")).toBe("−2.4 °C · 55%");
    expect(formatDryingDetail(18.5, 60, null)).toBe("18.5 °C · 60%");
  });

  it("formats local harvest slot windows and rejects missing, malformed, non-string, or inverted ranges", () => {
    const valid = formatSlotWindowLocal("2026-06-16T04:00:00Z", "2026-06-16T06:00:00Z", "en");
    expect(valid).toMatch(/^\d{2}:\d{2}–\d{2}:\d{2}$/);

    const validPadded = formatSlotWindowLocal(
      " 2026-06-16T04:00:00Z ",
      " 2026-06-16T06:00:00Z ",
      "de",
    );
    expect(validPadded).toMatch(/^\d{2}:\d{2}–\d{2}:\d{2}$/);

    const validBadLocale = formatSlotWindowLocal(
      "2026-06-16T04:00:00Z",
      "2026-06-16T06:00:00Z",
      "!!!bad!!!",
    );
    expect(validBadLocale).toMatch(/^\d{2}:\d{2}–\d{2}:\d{2}$/);

    // Equal (zero-length) and inverted (end < start) windows return empty string.
    expect(formatSlotWindowLocal("2026-06-16T04:00:00Z", "2026-06-16T04:00:00Z", "en")).toBe("");
    expect(formatSlotWindowLocal("2026-06-16T06:00:00Z", "2026-06-16T04:00:00Z", "en")).toBe("");

    // Missing, blank, invalid, or non-string runtime arguments return empty string.
    expect(formatSlotWindowLocal(null, "2026-06-16T06:00:00Z", "en")).toBe("");
    expect(formatSlotWindowLocal("2026-06-16T04:00:00Z", undefined, "en")).toBe("");
    expect(formatSlotWindowLocal("", "2026-06-16T06:00:00Z", "en")).toBe("");
    expect(formatSlotWindowLocal("   ", "2026-06-16T06:00:00Z", "en")).toBe("");
    expect(formatSlotWindowLocal("not-a-date", "2026-06-16T06:00:00Z", "en")).toBe("");
    expect(formatSlotWindowLocal("2026-06-16T04:00:00Z", "not-a-date", "en")).toBe("");
    expect(formatSlotWindowLocal(2025 as unknown as string, 2026 as unknown as string, "en")).toBe(
      "",
    );
  });

  it("covers run/actions.ts start-new lineage, phase-plan payload, clamp/positive helpers, and confirm validation", () => {
    expect(clampPlanDays(Number.NaN)).toBe(1);
    expect(clampPlanDays(0)).toBe(1);
    expect(clampPlanDays(999)).toBe(365);
    expect(positiveFiniteInt(0)).toBeNull();
    expect(positiveFiniteInt(Number.NaN)).toBeNull();
    expect(positiveFiniteInt(4.6)).toBe(5);
    expect(validPlanItems(null)).toEqual([]);
    expect(
      validPlanItems(
        makePlan({
          items: [
            null as unknown as RunPhasePlanPayload["items"][number],
            {
              phase: "  ",
              label: "",
              planned_days: 10,
              actual_days: 0,
              status: "upcoming",
              is_custom: false,
              due: false,
            },
            {
              phase: "veg",
              label: "Veg",
              planned_days: 28,
              actual_days: 5,
              status: "active",
              is_custom: false,
              due: false,
            },
          ],
        }),
      ),
    ).toEqual([{ phase: "veg", plannedDays: 28 }]);

    // buildStartNewServiceData covers mother mode, matched mother entry, unknown entry, and custom label
    const baseData = makePayload({
      available_mothers: [
        {
          entry_id: "mom_1",
          run_id: "run_mom_1",
          label: "Northern Lights #1",
          growbox: "Mom Tent",
          display_name: "Mom Tent — Northern Lights #1",
        },
      ],
    });
    expect(
      buildStartNewServiceData(baseData, {
        runType: "mother",
        initialPhase: "early_veg",
        sourceMotherEntryId: "",
        sourceMotherLabel: "",
      }),
    ).toEqual({ initial_phase: "early_veg", run_type: "mother" });

    expect(
      buildStartNewServiceData(baseData, {
        runType: "standard",
        initialPhase: "seedling",
        sourceMotherEntryId: "mom_1",
        sourceMotherLabel: "",
      }),
    ).toEqual({
      initial_phase: "seedling",
      source_mother_entry_id: "mom_1",
      source_mother_run_id: "run_mom_1",
      source_mother_label: "Northern Lights #1",
    });

    expect(
      buildStartNewServiceData(baseData, {
        runType: "standard",
        initialPhase: "seedling",
        sourceMotherEntryId: "missing_mom",
        sourceMotherLabel: "Ignored",
      }),
    ).toEqual({ initial_phase: "seedling" });

    expect(
      buildStartNewServiceData(baseData, {
        runType: "standard",
        initialPhase: "seedling",
        sourceMotherEntryId: "__custom__",
        sourceMotherLabel: "  Cut A  ",
      }),
    ).toEqual({ initial_phase: "seedling", source_mother_label: "Cut A" });

    expect(
      buildStartNewServiceData(makePayload({ available_mothers: [] }), {
        runType: "standard",
        initialPhase: "seedling",
        sourceMotherEntryId: "",
        sourceMotherLabel: "Seed pack",
      }),
    ).toEqual({ initial_phase: "seedling", source_mother_label: "Seed pack" });

    // buildPhasePlanPayload returns null on empty/invalid draft and maps valid items cleanly
    expect(buildPhasePlanPayload(null, {})).toBeNull();
    const plan = makePlan({
      items: [
        {
          phase: "veg",
          label: "Veg",
          planned_days: 28,
          actual_days: 4,
          status: "active",
          is_custom: false,
          due: false,
        },
      ],
    });
    expect(buildPhasePlanPayload(plan, { veg: "invalid" })).toBeNull();
    expect(buildPhasePlanPayload(plan, { veg: "35" })).toEqual({ veg: 35 });
    expect(buildPhasePlanPayload(plan, {})).toEqual({ veg: 28 });

    // isRunConfirmStillValid rejects missing target/run-id switch/mother finish_drying
    expect(isRunConfirmStillValid("start_new", null, "overview", null)).toBe(false);
    expect(
      isRunConfirmStillValid(
        "finish_drying",
        makePayload({ run_type: "mother", entities: { status: "sensor.st" } }),
        "overview",
        null,
      ),
    ).toBe(false);
  });
});
