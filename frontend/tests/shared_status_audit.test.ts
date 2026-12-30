import { describe, expect, it } from "vitest";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import {
  escalateStatusTone,
  formatPriorityBadge,
  formatRemainingCountdown,
  isRedundantSubtitle,
  resolveActionHintChip,
  resolveAlertMeta,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  resolveStatusSubtitle,
  resolveStatusTimerMeta,
  type StatusLocaleStrings,
  type StatusTimerKind,
  type StatusTone,
} from "../src/shared/status.ts";
import type {
  ActuatorLimitKind,
  ClimateConflictKind,
  OverviewAlertKind,
  OverviewTimerKind,
} from "../src/types.ts";

const EN = STATUS_CARD_I18N.en;
const DE = STATUS_CARD_I18N.de;

describe("shared/status prototype safety, parity, and edge cases", () => {
  it("unifies StatusTimerKind with OverviewTimerKind and guards unknown or prototype timer kinds", () => {
    // Compile-time bidirectional assignability check between StatusTimerKind and OverviewTimerKind.
    const kinds: readonly OverviewTimerKind[] = [
      "maintenance_pause",
      "manual_hold",
      "inspection_light",
    ];
    for (const kind of kinds) {
      const asStatusKind: StatusTimerKind = kind;
      const metaEn = resolveStatusTimerMeta(asStatusKind, EN);
      const metaDe = resolveStatusTimerMeta(asStatusKind, DE);
      expect(metaEn.icon.startsWith("mdi:")).toBe(true);
      expect(metaEn.label.length).toBeGreaterThan(0);
      expect(metaDe.label.length).toBeGreaterThan(0);
    }

    expect(resolveStatusTimerMeta("future_timer" as StatusTimerKind, EN)).toEqual({
      icon: "mdi:timer-outline",
      label: "future_timer",
    });
    expect(resolveStatusTimerMeta("toString" as StatusTimerKind, EN)).toEqual({
      icon: "mdi:timer-outline",
      label: "toString",
    });
    expect(resolveStatusTimerMeta("constructor" as StatusTimerKind, EN)).toEqual({
      icon: "mdi:timer-outline",
      label: "constructor",
    });
    expect(resolveStatusTimerMeta("__proto__" as StatusTimerKind, EN)).toEqual({
      icon: "mdi:timer-outline",
      label: "__proto__",
    });
    expect(resolveStatusTimerMeta(undefined as unknown as StatusTimerKind, EN)).toEqual({
      icon: "mdi:timer-outline",
      label: "",
    });
  });

  it("maps every OverviewAlertKind, returns detached objects, and blocks Object.prototype keys", () => {
    const allKinds: readonly OverviewAlertKind[] = [
      "dark_period_light_leak",
      "device_fault",
      "condensation_risk",
      "lung_room_mold_risk",
      "irrigation_lockout",
      "leak_sensor_unavailable",
      "reservoir_nutrient_drift",
      "sensor_degraded",
      "curing_burp_needed",
      "carbon_filter_replace",
    ];
    for (const kind of allKinds) {
      const meta = resolveAlertMeta(kind);
      expect(meta.icon.startsWith("mdi:")).toBe(true);
      expect(["error", "warning", "info"]).toContain(meta.severity);
    }

    // Mutating the returned object must not corrupt internal metadata.
    const first = resolveAlertMeta("device_fault");
    first.icon = "mdi:broken";
    first.severity = "info";
    expect(resolveAlertMeta("device_fault")).toEqual({
      severity: "error",
      icon: "mdi:alert-circle-outline",
    });

    const fallback = { severity: "warning", icon: "mdi:alert-outline" };
    expect(resolveAlertMeta(undefined)).toEqual(fallback);
    expect(resolveAlertMeta("unknown_alert" as OverviewAlertKind)).toEqual(fallback);
    expect(resolveAlertMeta("toString" as OverviewAlertKind)).toEqual(fallback);
    expect(resolveAlertMeta("constructor" as OverviewAlertKind)).toEqual(fallback);
    expect(resolveAlertMeta("__proto__" as OverviewAlertKind)).toEqual(fallback);
  });

  it("maps every ClimateConflictKind and guards prototype keys and malformed label entries", () => {
    const conflicts: readonly ClimateConflictKind[] = [
      "cooling_vs_humidifying",
      "heating_vs_dehumidifying",
      "dehumidifying_heat_trap",
      "drying_vs_hot_intake",
      "shared_lung_room_priority",
    ];
    for (const conflict of conflicts) {
      const resolved = resolveClimateConflictChip(conflict, EN);
      expect(resolved).not.toBeNull();
      expect(resolved?.kind).toBe(conflict);
      expect(resolved?.icon.startsWith("mdi:")).toBe(true);
      expect(resolved?.label).not.toBe(conflict);
      expect(resolved?.detail.length).toBeGreaterThan(0);
    }

    for (const protoKey of ["toString", "constructor", "__proto__"]) {
      const chip = resolveClimateConflictChip(protoKey, EN);
      expect(chip).toEqual({
        kind: protoKey,
        icon: "mdi:scale-balance",
        label: protoKey,
        detail: "",
      });
    }

    // Blank fallback strings and non-string own label entries fall back cleanly.
    const malformedLabels = {
      ...EN,
      conflict_custom_tradeoff: 123 as unknown as string,
      conflict_custom_tradeoff_detail: null as unknown as string,
    } as StatusLocaleStrings;
    expect(resolveClimateConflictChip("custom_tradeoff", malformedLabels, "   ", "   ")).toEqual({
      kind: "custom_tradeoff",
      icon: "mdi:scale-balance",
      label: "custom_tradeoff",
      detail: "",
    });
  });

  it("maps all ActuatorLimitKind keys, rejects null/boolean/blank percentages, and preserves $ patterns", () => {
    const limitKinds: readonly ActuatorLimitKind[] = [
      "user_max",
      "user_min",
      "quiet_hours",
      "drying_cap",
      "lung_room_cap",
      "light_max",
      "light_min_dim",
    ];
    for (const kind of limitKinds) {
      const chip = resolveLimitedSettingsChip(
        [
          {
            role: "exhaust_fan",
            role_label: "Exhaust",
            kind,
            unconstrained_pct: 90,
            applied_pct: 50,
          },
        ],
        EN,
      );
      expect(chip).not.toBeNull();
      expect(chip?.detail).not.toContain(`· ${kind}`);
    }

    // Non-string kind and coerced-to-zero/one non-numeric percentages must be ignored.
    expect(
      resolveLimitedSettingsChip(
        [
          { kind: 42, unconstrained_pct: 90, applied_pct: 50 },
          { kind: "user_max", unconstrained_pct: null, applied_pct: 50 },
          { kind: "user_max", unconstrained_pct: 90, applied_pct: null },
          { kind: "user_max", unconstrained_pct: "", applied_pct: "   " },
          { kind: "user_max", unconstrained_pct: false, applied_pct: true },
          { kind: "user_max", unconstrained_pct: Number.NaN, applied_pct: 50 },
          { kind: "user_max", unconstrained_pct: 90, applied_pct: Number.POSITIVE_INFINITY },
          { kind: "user_max", unconstrained_pct: [], applied_pct: {} },
        ],
        EN,
      ),
    ).toBeNull();

    // Numeric strings are accepted, `$&` in role labels is inserted literally, and blank fallback_actuator degrades.
    const chip = resolveLimitedSettingsChip(
      [
        {
          role_label: "Fan $& $1",
          kind: "user_max",
          unconstrained_pct: " 85.4 ",
          applied_pct: "40.6",
        },
        {
          kind: "toString",
          unconstrained_pct: 80,
          applied_pct: 50,
        },
      ],
      { ...EN, fallback_actuator: "   " },
    );
    expect(chip).not.toBeNull();
    expect(chip?.count).toBe(2);
    expect(chip?.detail).toContain("Fan $& $1: 41% (target 85%)");
    expect(chip?.detail).toContain("Actuator: 50% (target 80%) · toString");
  });

  it("maps every ActionHintCode, skips non-string fields, and guards Object.prototype codes", () => {
    const hintIcons: ReadonlyArray<readonly [string, string]> = [
      ["open_window_cool", "mdi:window-open-variant"],
      ["open_window_dry", "mdi:window-open-variant"],
      ["close_window_heat", "mdi:window-closed-variant"],
      ["refill_or_empty_appliance", "mdi:cup-off-outline"],
      ["check_filter", "mdi:air-filter"],
      ["raise_light", "mdi:arrow-up-bold-box-outline"],
      ["water_manually", "mdi:watering-can-outline"],
      ["open_tent_door_brief", "mdi:door-open"],
      ["prepare_heat_wave", "mdi:weather-sunny-alert"],
    ];
    for (const [code, expectedIcon] of hintIcons) {
      const chip = resolveActionHintChip([{ code, severity: "info", title: "Do action" }], EN);
      expect(chip?.icon).toBe(expectedIcon);
    }

    // Heat-wave planning hints surface warning vs. info severity with full localized detail tooltip.
    expect(
      resolveActionHintChip(
        [
          {
            code: "prepare_heat_wave",
            severity: "warning",
            title: "Prepare for heat wave",
            detail:
              "3 hot days up to 34 °C forecast starting tomorrow (threshold 28.0 °C) · Options: shift lights to night via shift_lights_on_time (e.g. 21:00)",
          },
        ],
        EN,
      ),
    ).toEqual({
      code: "prepare_heat_wave",
      isWarning: true,
      icon: "mdi:weather-sunny-alert",
      label: "Prepare for heat wave",
      moreLabel: null,
      detail:
        "3 hot days up to 34 °C forecast starting tomorrow (threshold 28.0 °C) · Options: shift lights to night via shift_lights_on_time (e.g. 21:00)",
      count: 1,
    });
    expect(
      resolveActionHintChip(
        [
          {
            code: "prepare_heat_wave",
            severity: "info",
            title: "Hitzewelle vorbereiten",
            detail: "2 heiße Tage bis 31 °C in 3 Tagen vorhergesagt (Schwelle 28,0 °C)",
          },
        ],
        DE,
      ),
    ).toEqual({
      code: "prepare_heat_wave",
      isWarning: false,
      icon: "mdi:weather-sunny-alert",
      label: "Hitzewelle vorbereiten",
      moreLabel: null,
      detail: "2 heiße Tage bis 31 °C in 3 Tagen vorhergesagt (Schwelle 28,0 °C)",
      count: 1,
    });

    // Non-string code/title entries are ignored; valid prototype-named codes use the safe fallback icon.
    const chip = resolveActionHintChip(
      [
        { code: 123, title: "Numeric code" },
        { code: "check_filter", title: null },
        { code: "toString", severity: "info", title: "Custom hint", detail: "" },
        { code: "constructor", severity: "warning", title: "Second hint", detail: "Ignored top" },
      ],
      EN,
    );
    expect(chip).toEqual({
      code: "toString",
      isWarning: false,
      icon: "mdi:lightbulb-on-outline",
      label: "Custom hint",
      moreLabel: "+1",
      detail: "Second hint",
      count: 2,
    });
  });

  it("covers all ControllerStatus and LungRoomStatus values and prototype keys in resolveStatusPresentation", () => {
    const controllerAndLungStates = [
      "optimal",
      "out_of_range",
      "cooling_passive",
      "cooling_active",
      "heating",
      "humidifying",
      "dehumidifying",
      "pre_dark_purge",
      "paused_door_open",
      "paused_window_open",
      "paused_maintenance",
      "inspection_light",
      "manual_override",
      "advisor_observing",
      "standby",
      "fault_empty_tank",
      "emergency_thermal_cutoff",
      "emergency_leak_lockout",
      "idle",
      "cooling",
      "ventilation_boost",
      "ventilation_throttled",
      "mold_guard",
    ];
    for (const state of controllerAndLungStates) {
      const pres = resolveStatusPresentation(state);
      expect(pres.icon.startsWith("mdi:")).toBe(true);
    }
    expect(resolveStatusPresentation("toString")).toEqual({
      tone: "grey",
      icon: "mdi:power-standby",
    });
    expect(resolveStatusPresentation("__proto__")).toEqual({
      tone: "grey",
      icon: "mdi:power-standby",
    });
  });

  it("validates priority badges strictly and handles Unicode subtitle redundancy", () => {
    expect(formatPriorityBadge("P0")).toBe("P0");
    expect(formatPriorityBadge("p4")).toBe("P4");
    expect(formatPriorityBadge("  P3_AGRONOMIC_TARGET  ")).toBe("P3");
    expect(formatPriorityBadge("P20")).toBeNull();
    expect(formatPriorityBadge("P25_EXTRA")).toBeNull();
    expect(formatPriorityBadge("P00")).toBeNull();
    expect(formatPriorityBadge("P2foo")).toBeNull();
    expect(formatPriorityBadge("P5")).toBeNull();

    expect(isRedundantSubtitle("État actif", "état actif!")).toBe(true);
    expect(isRedundantSubtitle("!!!", "???")).toBe(false);
  });

  it("handles missing/nullish advisor recommendations and manual override names in resolveStatusSubtitle", () => {
    // advisor_observing with omitted or null recommendation falls back to reason
    expect(
      resolveStatusSubtitle({
        state: "advisor_observing",
        title: "Advisor observing",
        advisorRecommendation: null,
        reason: "Monitoring canopy climate",
        labels: EN,
      }),
    ).toBe("Monitoring canopy climate");

    // manual_override with omitted, blank, or nullish override names falls back to reason
    expect(
      resolveStatusSubtitle({
        state: "manual_override",
        title: "Manual override",
        manualOverrideNames: null,
        reason: "User changed fan",
        labels: EN,
      }),
    ).toBe("User changed fan");

    expect(
      resolveStatusSubtitle({
        state: "manual_override",
        title: "Manual override",
        manualOverrideNames: [
          "   ",
          null as unknown as string,
          undefined as unknown as string,
          " Exhaust ",
        ],
        labels: EN,
      }),
    ).toBe(`${EN.held_prefix} Exhaust`);

    expect(
      resolveStatusSubtitle({
        state: "manual_override",
        title: "Manual override",
        manualOverrideNames: ["   "],
        reason: "Held manually",
        labels: EN,
      }),
    ).toBe("Held manually");

    expect(
      resolveStatusSubtitle({
        state: "unknown",
        title: "Unknown",
        labels: EN,
        fallbackUnavailable: true,
      }),
    ).toBe(EN.unavailable_detail);
  });

  it("handles non-finite, overflow, non-number, and exact-boundary countdown timestamps", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");

    expect(formatRemainingCountdown(Number.NaN, now, EN)).toBeNull();
    expect(formatRemainingCountdown(now, Number.NaN, EN)).toBeNull();
    expect(formatRemainingCountdown(Number.POSITIVE_INFINITY, now, EN)).toBeNull();
    expect(formatRemainingCountdown(now, Number.NEGATIVE_INFINITY, EN)).toBeNull();
    expect(formatRemainingCountdown(Number.MAX_VALUE, -Number.MAX_VALUE, EN)).toBeNull();
    expect(formatRemainingCountdown(null as unknown as number, now, EN)).toBeNull();
    expect(formatRemainingCountdown(now + 60_000, null as unknown as number, EN)).toBeNull();
    expect(formatRemainingCountdown("9999999999999" as unknown as number, now, EN)).toBeNull();

    expect(formatRemainingCountdown(now + 1, now, EN)).toBe(EN.less_than_minute);
    expect(formatRemainingCountdown(now + 59_999, now, EN)).toBe(EN.less_than_minute);
    expect(formatRemainingCountdown(now + 60_000, now, EN)).toBe("1 min left");
    expect(formatRemainingCountdown(now + 59 * 60_000 + 1, now, EN)).toBe("1 h left");
    expect(formatRemainingCountdown(now + 60 * 60_000 + 1, now, EN)).toBe("1 h 1 min left");
  });

  it("escalates calm and elevated tones predictably including undefined alerts", () => {
    expect(escalateStatusTone("cyan", undefined)).toBe("cyan");
    const calmTones: readonly StatusTone[] = ["green", "blue", "cyan", "grey"];
    for (const tone of calmTones) {
      expect(escalateStatusTone(tone, [{ severity: "warning" }])).toBe("amber");
      expect(escalateStatusTone(tone, [{ severity: "error" }])).toBe("red");
      expect(escalateStatusTone(tone, [{ severity: "info" }])).toBe(tone);
    }
    expect(escalateStatusTone("amber", [{ severity: "warning" }])).toBe("amber");
    expect(escalateStatusTone("red", [{ severity: "warning" }])).toBe("red");
    expect(escalateStatusTone("orange", [{ severity: "error" }])).toBe("red");
  });
});
