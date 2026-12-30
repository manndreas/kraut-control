import assert from "node:assert/strict";
import { test } from "vitest";
import {
  collectActiveAlerts,
  collectActiveTimers,
  groupActuatorChips,
  hasTelemetryContent,
  hasValidDevicesNav,
  isActuatorChipMergeable,
  resolveActuatorGroupLabel,
  resolveActuatorGroupTooltip,
  resolveAlertTooltip,
  resolveMobileClimateEntityIds,
  resolveMobileClimateReadings,
  shouldShowResumeAction,
} from "../src/cards/status/helpers.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { splitTrailingWordForWrap } from "../src/shared/format.ts";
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
  type StatusPresentation,
  type StatusTimerKind,
} from "../src/shared/status.ts";
import type {
  ClimateConflictKind,
  OverviewAlertKind,
  OverviewAlertSeverity,
  StatusActuatorChip,
  StatusTelemetryPayload,
} from "../src/types.ts";

const EN = STATUS_CARD_I18N.en;
const DE = STATUS_CARD_I18N.de;

test("resolveStatusPresentation maps every controller and lung-room state to its exact tone and icon", () => {
  const expectedPresentations: Readonly<Record<string, StatusPresentation>> = {
    optimal: { tone: "green", icon: "mdi:check-circle-outline" },
    idle: { tone: "green", icon: "mdi:check-circle-outline" },
    cooling_passive: { tone: "blue", icon: "mdi:fan" },
    ventilation_boost: { tone: "blue", icon: "mdi:fan" },
    cooling_active: { tone: "blue", icon: "mdi:snowflake" },
    cooling: { tone: "blue", icon: "mdi:snowflake" },
    heating: { tone: "blue", icon: "mdi:fire" },
    humidifying: { tone: "blue", icon: "mdi:water-plus" },
    dehumidifying: { tone: "blue", icon: "mdi:water-minus" },
    pre_dark_purge: { tone: "blue", icon: "mdi:weather-sunset-down" },
    ventilation_throttled: { tone: "amber", icon: "mdi:fan-minus" },
    mold_guard: { tone: "orange", icon: "mdi:water-alert-outline" },
    out_of_range: { tone: "amber", icon: "mdi:alert-outline" },
    paused_door_open: { tone: "amber", icon: "mdi:door-open" },
    paused_window_open: { tone: "amber", icon: "mdi:window-open-variant" },
    paused_maintenance: { tone: "amber", icon: "mdi:pause-circle-outline" },
    inspection_light: { tone: "amber", icon: "mdi:flashlight" },
    manual_override: { tone: "orange", icon: "mdi:hand-back-left-outline" },
    emergency_leak_lockout: { tone: "red", icon: "mdi:water-alert" },
    emergency_thermal_cutoff: { tone: "red", icon: "mdi:thermometer-alert" },
    fault_empty_tank: { tone: "red", icon: "mdi:cup-off-outline" },
    advisor_observing: { tone: "cyan", icon: "mdi:eye-outline" },
    standby: { tone: "grey", icon: "mdi:power-standby" },
    unknown: { tone: "grey", icon: "mdi:power-standby" },
    unavailable: { tone: "grey", icon: "mdi:power-standby" },
  };

  for (const [state, expected] of Object.entries(expectedPresentations)) {
    assert.deepEqual(
      resolveStatusPresentation(state),
      expected,
      `unexpected presentation for ${state}`,
    );
  }

  const standbyFallback: StatusPresentation = { tone: "grey", icon: "mdi:power-standby" };
  assert.deepEqual(resolveStatusPresentation(null), standbyFallback);
  assert.deepEqual(resolveStatusPresentation(undefined), standbyFallback);
  assert.deepEqual(resolveStatusPresentation("future_mode"), standbyFallback);
});

test("formatPriorityBadge normalizes P0–P4 values and rejects invalid inputs", () => {
  assert.equal(formatPriorityBadge("P0_SAFETY"), "P0");
  assert.equal(formatPriorityBadge("P1_MOLD_GUARD"), "P1");
  assert.equal(formatPriorityBadge("P2_CLIMATE"), "P2");
  assert.equal(formatPriorityBadge("P3_OPTIMIZATION"), "P3");
  assert.equal(formatPriorityBadge("P4_CONVENIENCE"), "P4");
  assert.equal(formatPriorityBadge("P0"), "P0");
  assert.equal(formatPriorityBadge("  p2  "), "P2");
  assert.equal(formatPriorityBadge(""), null);
  assert.equal(formatPriorityBadge("   "), null);
  assert.equal(formatPriorityBadge(null), null);
  assert.equal(formatPriorityBadge(undefined), null);
  assert.equal(formatPriorityBadge(42), null);
  assert.equal(formatPriorityBadge("P5"), null);
  assert.equal(formatPriorityBadge("P9_INVALID"), null);
  assert.equal(formatPriorityBadge("P20"), null);
  assert.equal(formatPriorityBadge("UNKNOWN"), null);
});

test("shouldShowResumeAction checks resumable states, masked override flags, and excluded counts", () => {
  for (const state of [
    "paused_maintenance",
    "paused_door_open",
    "paused_window_open",
    "manual_override",
    "inspection_light",
  ]) {
    assert.equal(
      shouldShowResumeAction({ state, attributes: {} }, "button.t_resume"),
      true,
      `expected resume action for ${state}`,
    );
  }

  assert.equal(
    shouldShowResumeAction({ state: "optimal", attributes: {} }, "button.t_resume"),
    false,
  );
  assert.equal(shouldShowResumeAction({ state: "optimal" }, "button.t_resume"), false);
  assert.equal(shouldShowResumeAction(undefined, "button.t_resume"), false);
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { maintenance_pause_active: true } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { inspection_light_active: true } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { manual_override_active: true } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { excluded_actuators_count: 2 } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { excluded_actuators_count: 0 } },
      "button.t_resume",
    ),
    false,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { excluded_actuators_count: "bad" } },
      "button.t_resume",
    ),
    false,
  );
  assert.equal(
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, null),
    false,
  );
  assert.equal(
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, "   "),
    false,
  );
});

test("resolveAlertMeta maps every OverviewAlertKind to its exact severity and icon", () => {
  const expectedMeta: Readonly<
    Record<OverviewAlertKind, { severity: OverviewAlertSeverity; icon: string }>
  > = {
    fire_shutdown: { severity: "error", icon: "mdi:fire-alert" },
    dark_period_light_leak: { severity: "error", icon: "mdi:lightbulb-alert-outline" },
    device_fault: { severity: "error", icon: "mdi:alert-circle-outline" },
    condensation_risk: { severity: "error", icon: "mdi:water-alert-outline" },
    lung_room_mold_risk: { severity: "error", icon: "mdi:home-alert-outline" },
    irrigation_lockout: { severity: "error", icon: "mdi:water-off-outline" },
    leak_sensor_unavailable: { severity: "warning", icon: "mdi:pipe-disconnected" },
    reservoir_nutrient_drift: { severity: "warning", icon: "mdi:flask-outline" },
    curing_burp_needed: { severity: "warning", icon: "mdi:bottle-tonic-outline" },
    carbon_filter_replace: { severity: "warning", icon: "mdi:air-filter" },
    sensor_degraded: { severity: "warning", icon: "mdi:thermometer-alert" },
  };

  for (const [kind, expected] of Object.entries(expectedMeta) as Array<
    [OverviewAlertKind, { severity: OverviewAlertSeverity; icon: string }]
  >) {
    assert.deepEqual(resolveAlertMeta(kind), expected, `unexpected alert meta for ${kind}`);
  }
  assert.deepEqual(resolveAlertMeta(undefined), {
    severity: "warning",
    icon: "mdi:alert-outline",
  });
});

test("collectActiveAlerts filters, localizes, evaluates thresholds, and sorts by severity", () => {
  assert.deepEqual(collectActiveAlerts(undefined, {}, EN), []);
  assert.deepEqual(collectActiveAlerts([], {}, EN), []);
  assert.deepEqual(collectActiveAlerts([{ entity: "binary_sensor.a" }], undefined, EN), []);

  const states = {
    "binary_sensor.info_alert": {
      state: "on",
      attributes: { friendly_name: "Info Sensor" },
    },
    "binary_sensor.sensor_degraded": {
      state: "on",
      attributes: {},
    },
    "binary_sensor.device_fault": {
      state: "on",
      attributes: { fault_summary: "Exhaust offline" },
    },
    "binary_sensor.off_alert": {
      state: "off",
      attributes: {},
    },
    "binary_sensor.unavail_alert": {
      state: "unavailable",
      attributes: {},
    },
    "binary_sensor.irrigation_lock": {
      state: "on",
      attributes: {},
    },
    "binary_sensor.room_mold": {
      state: "on",
      attributes: { friendly_name: "Basement Mold" },
    },
    "binary_sensor.raw_fallback": {
      state: "on",
    },
  };

  const active = collectActiveAlerts(
    [
      { entity: "" },
      { entity: "binary_sensor.off_alert", kind: "condensation_risk" },
      { entity: "binary_sensor.unavail_alert", kind: "condensation_risk" },
      { entity: "binary_sensor.info_alert", severity: "info", icon: "mdi:information-outline" },
      { entity: "binary_sensor.sensor_degraded", kind: "sensor_degraded" },
      {
        entity: "binary_sensor.device_fault",
        kind: "device_fault",
        detail_attribute: "fault_summary",
      },
      {
        entity: "binary_sensor.irrigation_lock",
        kind: "irrigation_lockout",
        context: "Zone Left",
      },
      {
        entity: "binary_sensor.room_mold",
        kind: "lung_room_mold_risk",
        name: "Custom Room Mold",
        navigation_path: "lung-rooms",
      },
      { entity: "binary_sensor.raw_fallback" },
    ],
    states,
    DE,
  );

  // Sorted: error (0), then warning (1), then info (2)
  assert.deepEqual(active, [
    {
      entity: "binary_sensor.device_fault",
      kind: "device_fault",
      severity: "error",
      icon: "mdi:alert-circle-outline",
      title: DE.alert_device_fault,
      detail: "Exhaust offline",
    },
    {
      entity: "binary_sensor.irrigation_lock",
      kind: "irrigation_lockout",
      severity: "error",
      icon: "mdi:water-off-outline",
      title: `${DE.alert_irrigation_lockout} · Zone Left`,
      detail: "",
    },
    {
      entity: "binary_sensor.room_mold",
      kind: "lung_room_mold_risk",
      severity: "error",
      icon: "mdi:home-alert-outline",
      title: "Custom Room Mold",
      detail: "",
      navigationPath: "lung-rooms",
    },
    {
      entity: "binary_sensor.sensor_degraded",
      kind: "sensor_degraded",
      severity: "warning",
      icon: "mdi:thermometer-alert",
      title: DE.alert_sensor_degraded,
      detail: "",
    },
    {
      entity: "binary_sensor.raw_fallback",
      severity: "warning",
      icon: "mdi:alert-outline",
      title: "binary_sensor.raw_fallback",
      detail: "",
    },
    {
      entity: "binary_sensor.info_alert",
      severity: "info",
      icon: "mdi:information-outline",
      title: "Info Sensor",
      detail: "",
    },
  ]);

  // Custom active_state and numeric above / error_above threshold escalation
  const thresholdAlerts = collectActiveAlerts(
    [
      {
        entity: "sensor.akf_warn",
        kind: "carbon_filter_replace",
        above: 80,
        error_above: 95,
      },
      {
        entity: "sensor.akf_err",
        kind: "carbon_filter_replace",
        above: 80,
        error_above: 95,
      },
      {
        entity: "sensor.akf_ok",
        kind: "carbon_filter_replace",
        above: 80,
        error_above: 95,
      },
      {
        entity: "sensor.leak_status",
        kind: "leak_sensor_unavailable",
        active_state: "offline",
      },
    ],
    {
      "sensor.akf_warn": { state: "85" },
      "sensor.akf_err": { state: "95" },
      "sensor.akf_ok": { state: "79.9" },
      "sensor.leak_status": { state: "offline" },
    },
    EN,
  );
  assert.deepEqual(thresholdAlerts, [
    {
      entity: "sensor.akf_err",
      kind: "carbon_filter_replace",
      severity: "error",
      icon: "mdi:air-filter",
      title: EN.alert_carbon_filter_replace,
      detail: "",
    },
    {
      entity: "sensor.akf_warn",
      kind: "carbon_filter_replace",
      severity: "warning",
      icon: "mdi:air-filter",
      title: EN.alert_carbon_filter_replace,
      detail: "",
    },
    {
      entity: "sensor.leak_status",
      kind: "leak_sensor_unavailable",
      severity: "warning",
      icon: "mdi:pipe-disconnected",
      title: EN.alert_leak_sensor_unavailable,
      detail: "",
    },
  ]);
});

test("escalateStatusTone promotes calm tones for warnings and any tone for errors", () => {
  const err = { severity: "error" as const };
  const warn = { severity: "warning" as const };
  const info = { severity: "info" as const };

  assert.equal(escalateStatusTone("green", []), "green");
  assert.equal(escalateStatusTone("green", [err]), "red");
  assert.equal(escalateStatusTone("blue", [warn, err]), "red");
  assert.equal(escalateStatusTone("blue", [warn]), "amber");
  assert.equal(escalateStatusTone("orange", [warn]), "orange");
  assert.equal(escalateStatusTone("green", [info]), "green");
});

test("formatRemainingCountdown handles <1m, boundaries, minutes, exact hours, h+m, and expired values", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");

  assert.equal(formatRemainingCountdown(now - 1000, now, EN), null);
  assert.equal(formatRemainingCountdown(now, now, EN), null);
  assert.equal(formatRemainingCountdown(Number.NaN, now, EN), null);
  assert.equal(formatRemainingCountdown(now + 25_000, now, EN), "< 1 min");
  assert.equal(formatRemainingCountdown(now + 59_999, now, EN), "< 1 min");
  assert.equal(formatRemainingCountdown(now + 25_000, now, DE), "< 1\u00a0Min.");
  assert.equal(formatRemainingCountdown(now + 60_000, now, EN), "1 min left");
  assert.equal(formatRemainingCountdown(now + 60_001, now, EN), "2 min left");
  assert.equal(formatRemainingCountdown(now + 14 * 60_000, now, EN), "14 min left");
  assert.equal(formatRemainingCountdown(now + 14 * 60_000, now, DE), "noch 14\u00a0Min.");
  assert.equal(formatRemainingCountdown(now + 120 * 60_000, now, EN), "2 h left");
  assert.equal(formatRemainingCountdown(now + 120 * 60_000, now, DE), "noch 2\u00a0Std.");
  assert.equal(formatRemainingCountdown(now + 75 * 60_000, now, EN), "1 h 15 min left");
  assert.equal(
    formatRemainingCountdown(now + 75 * 60_000, now, DE),
    "noch 1\u00a0Std. 15\u00a0Min.",
  );
});

test("collectActiveTimers collects configured and inspection timers with exact metadata and ignores invalid entries", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");

  const timers = collectActiveTimers(
    {
      maintenance_pause_ends_entity: "sensor.maint_ends",
      manual_hold_ends_entity: "sensor.hold_ends",
    },
    {
      state: "paused_maintenance",
      attributes: {
        inspection_light_active: true,
        inspection_light_ends_at: "2026-12-18T12:08:00Z",
      },
    },
    {
      "sensor.maint_ends": { state: "2026-12-18T12:14:00Z" },
      "sensor.hold_ends": { state: "2026-12-18T12:42:00Z" },
    },
    now,
    DE,
  );
  assert.deepEqual(timers, [
    {
      kind: "maintenance_pause",
      icon: "mdi:pause-circle-outline",
      label: DE.timer_maintenance_pause,
      endsAtMs: Date.parse("2026-12-18T12:14:00Z"),
      remainingLabel: "noch 14\u00a0Min.",
      entity: "sensor.maint_ends",
    },
    {
      kind: "manual_hold",
      icon: "mdi:hand-back-left-outline",
      label: DE.timer_manual_hold,
      endsAtMs: Date.parse("2026-12-18T12:42:00Z"),
      remainingLabel: "noch 42\u00a0Min.",
      entity: "sensor.hold_ends",
    },
    {
      kind: "inspection_light",
      icon: "mdi:flashlight",
      label: DE.timer_inspection_light,
      endsAtMs: Date.parse("2026-12-18T12:08:00Z"),
      remainingLabel: "noch 8\u00a0Min.",
    },
  ]);

  // Top-level state === "inspection_light" activates the timer even without inspection_light_active attr
  const stateDrivenInsp = collectActiveTimers(
    {},
    {
      state: "inspection_light",
      attributes: {
        inspection_light_ends_at: "2026-12-18T12:05:00Z",
      },
    },
    undefined,
    now,
    EN,
  );
  assert.deepEqual(stateDrivenInsp, [
    {
      kind: "inspection_light",
      icon: "mdi:flashlight",
      label: EN.timer_inspection_light,
      endsAtMs: Date.parse("2026-12-18T12:05:00Z"),
      remainingLabel: "5 min left",
    },
  ]);

  // Unknown, unavailable, non-string, invalid date, and past timestamps are ignored
  const emptyTimers = collectActiveTimers(
    {
      maintenance_pause_ends_entity: "sensor.maint_ends",
      manual_hold_ends_entity: "sensor.hold_ends",
    },
    {
      state: "inspection_light",
      attributes: {
        inspection_light_ends_at: "not-a-date",
      },
    },
    {
      "sensor.maint_ends": { state: "unknown" },
      "sensor.hold_ends": { state: "2026-12-18T11:59:00Z" },
    },
    now,
    EN,
  );
  assert.deepEqual(emptyTimers, []);

  // Inspection inactive ignores inspection_light_ends_at even if in the future
  const inactiveInsp = collectActiveTimers(
    {},
    {
      state: "optimal",
      attributes: {
        inspection_light_active: false,
        inspection_light_ends_at: "2026-12-18T12:30:00Z",
      },
    },
    undefined,
    now,
    EN,
  );
  assert.deepEqual(inactiveInsp, []);
});

test("resolveStatusTimerMeta and resolveStatusSubtitle localize timers and apply subtitle precedence", () => {
  const expectedTimers: Readonly<
    Record<StatusTimerKind, { icon: string; en: string; de: string }>
  > = {
    maintenance_pause: {
      icon: "mdi:pause-circle-outline",
      en: EN.timer_maintenance_pause,
      de: DE.timer_maintenance_pause,
    },
    manual_hold: {
      icon: "mdi:hand-back-left-outline",
      en: EN.timer_manual_hold,
      de: DE.timer_manual_hold,
    },
    inspection_light: {
      icon: "mdi:flashlight",
      en: EN.timer_inspection_light,
      de: DE.timer_inspection_light,
    },
  };
  for (const [kind, spec] of Object.entries(expectedTimers) as Array<
    [StatusTimerKind, { icon: string; en: string; de: string }]
  >) {
    assert.deepEqual(resolveStatusTimerMeta(kind, EN), { icon: spec.icon, label: spec.en });
    assert.deepEqual(resolveStatusTimerMeta(kind, DE), { icon: spec.icon, label: spec.de });
  }

  assert.equal(
    resolveStatusSubtitle({
      state: "advisor_observing",
      title: EN.state_advisor_observing,
      advisorRecommendation: "Lower humidity target by 3%",
      reason: "Fallback reason",
      labels: EN,
    }),
    "Lower humidity target by 3%",
  );
  assert.equal(
    resolveStatusSubtitle({
      state: "manual_override",
      title: EN.state_manual_override,
      manualOverrideNames: ["Exhaust", "Humidifier"],
      reason: "Ignored while held names exist",
      labels: EN,
    }),
    `${EN.held_prefix} Exhaust, Humidifier`,
  );
  assert.equal(
    resolveStatusSubtitle({
      state: "heating",
      title: DE.state_heating,
      reason: "Heizen!",
      labels: DE,
    }),
    "",
  );
  assert.equal(
    resolveStatusSubtitle({
      state: "unavailable",
      title: EN.state_unavailable,
      labels: EN,
      fallbackUnavailable: true,
    }),
    EN.unavailable_detail,
  );
  assert.equal(
    resolveStatusSubtitle({
      state: "unavailable",
      title: EN.state_unavailable,
      labels: EN,
      fallbackUnavailable: false,
    }),
    "",
  );
});

test("isRedundantSubtitle detects identical normalized title/subtitle pairs", () => {
  assert.equal(isRedundantSubtitle("Standby", "standby"), true);
  assert.equal(isRedundantSubtitle("Heizen", "Heizen!"), true);
  assert.equal(isRedundantSubtitle("Cooling (passive)", "cooling passive"), true);
  assert.equal(
    isRedundantSubtitle("Kühlung (Passive Abluft)", "Abluft nutzt kühlere Zuluft"),
    false,
  );
  assert.equal(isRedundantSubtitle("", ""), false);
  assert.equal(isRedundantSubtitle("Standby", ""), false);
  assert.equal(isRedundantSubtitle("!!!", "???"), false);
});

test("resolveClimateConflictChip maps all known conflicts, icons, localized tooltips, and fallbacks", () => {
  assert.equal(resolveClimateConflictChip(null, EN), null);
  assert.equal(resolveClimateConflictChip(undefined, EN), null);
  assert.equal(resolveClimateConflictChip("   ", EN), null);
  assert.equal(resolveClimateConflictChip(42, EN), null);

  const expectedConflicts: Readonly<
    Record<
      ClimateConflictKind,
      {
        icon: string;
        enLabel: string;
        enDetail: string;
        deLabel: string;
        deDetail: string;
      }
    >
  > = {
    cooling_vs_humidifying: {
      icon: "mdi:scale-balance",
      enLabel: EN.conflict_cooling_vs_humidifying,
      enDetail: EN.conflict_cooling_vs_humidifying_detail,
      deLabel: DE.conflict_cooling_vs_humidifying,
      deDetail: DE.conflict_cooling_vs_humidifying_detail,
    },
    heating_vs_dehumidifying: {
      icon: "mdi:scale-balance",
      enLabel: EN.conflict_heating_vs_dehumidifying,
      enDetail: EN.conflict_heating_vs_dehumidifying_detail,
      deLabel: DE.conflict_heating_vs_dehumidifying,
      deDetail: DE.conflict_heating_vs_dehumidifying_detail,
    },
    dehumidifying_heat_trap: {
      icon: "mdi:thermometer-alert",
      enLabel: EN.conflict_dehumidifying_heat_trap,
      enDetail: EN.conflict_dehumidifying_heat_trap_detail,
      deLabel: DE.conflict_dehumidifying_heat_trap,
      deDetail: DE.conflict_dehumidifying_heat_trap_detail,
    },
    drying_vs_hot_intake: {
      icon: "mdi:scale-balance",
      enLabel: EN.conflict_drying_vs_hot_intake,
      enDetail: EN.conflict_drying_vs_hot_intake_detail,
      deLabel: DE.conflict_drying_vs_hot_intake,
      deDetail: DE.conflict_drying_vs_hot_intake_detail,
    },
    shared_lung_room_priority: {
      icon: "mdi:home-switch-outline",
      enLabel: EN.conflict_shared_lung_room_priority,
      enDetail: EN.conflict_shared_lung_room_priority_detail,
      deLabel: DE.conflict_shared_lung_room_priority,
      deDetail: DE.conflict_shared_lung_room_priority_detail,
    },
  };

  for (const [kind, spec] of Object.entries(expectedConflicts) as Array<
    [ClimateConflictKind, (typeof expectedConflicts)[ClimateConflictKind]]
  >) {
    assert.deepEqual(resolveClimateConflictChip(kind, EN), {
      kind,
      icon: spec.icon,
      label: spec.enLabel,
      detail: spec.enDetail,
    });
    assert.deepEqual(resolveClimateConflictChip(kind, DE), {
      kind,
      icon: spec.icon,
      label: spec.deLabel,
      detail: spec.deDetail,
    });
  }

  // Unknown future conflict key falls back cleanly to attribute label/detail or raw key
  assert.deepEqual(
    resolveClimateConflictChip("future_tradeoff", EN, "Custom Tradeoff", "Custom explanation"),
    {
      kind: "future_tradeoff",
      icon: "mdi:scale-balance",
      label: "Custom Tradeoff",
      detail: "Custom explanation",
    },
  );
  assert.deepEqual(resolveClimateConflictChip("future_tradeoff", EN), {
    kind: "future_tradeoff",
    icon: "mdi:scale-balance",
    label: "future_tradeoff",
    detail: "",
  });
});

test("resolveLimitedSettingsChip filters irrelevant items, rounds percentages, formats EN/DE tooltips, and escalates safety purges", () => {
  assert.equal(resolveLimitedSettingsChip(null, EN), null);
  assert.equal(resolveLimitedSettingsChip([], EN), null);
  assert.equal(
    resolveLimitedSettingsChip(
      [
        null,
        {
          role: "exhaust_fan",
          kind: "user_max",
          unconstrained_pct: 90,
          applied_pct: 60,
          relevant: false,
        },
        { role: "exhaust_fan", kind: "", unconstrained_pct: 90, applied_pct: 60, relevant: true },
        {
          role: "exhaust_fan",
          kind: "user_max",
          unconstrained_pct: "bad",
          applied_pct: 60,
          relevant: true,
        },
      ],
      EN,
    ),
    null,
  );

  // Relevant P3 quiet-hours limit -> neutral info chip with rounded percentages
  assert.deepEqual(
    resolveLimitedSettingsChip(
      [
        {
          role: "exhaust_fan",
          role_label: "Exhaust fan",
          kind: "quiet_hours",
          unconstrained_pct: 79.6,
          applied_pct: 45.4,
          relevant: true,
          safety_purge_capped: false,
        },
      ],
      EN,
    ),
    {
      isWarning: false,
      icon: "mdi:tune-variant",
      label: EN.limited_by_settings,
      detail: `Exhaust fan: 45% (target 80%) · ${EN.limited_kind_quiet_hours}`,
      count: 1,
    },
  );

  // Safety purge capped -> warning chip + fallback role & unknown kind
  assert.deepEqual(
    resolveLimitedSettingsChip(
      [
        {
          role: "exhaust_fan",
          kind: "custom_cap",
          unconstrained_pct: 100,
          applied_pct: 60,
          safety_purge_capped: true,
        },
        {
          kind: "user_max",
          unconstrained_pct: 100,
          applied_pct: 70,
        },
      ],
      DE,
    ),
    {
      isWarning: true,
      icon: "mdi:alert-circle-outline",
      label: DE.limited_safety_purge,
      detail: `exhaust_fan: 60\u00a0% (Ziel 100\u00a0%) · custom_cap · Aktor: 70\u00a0% (Ziel 100\u00a0%) · ${DE.limited_kind_user_max}`,
      count: 2,
    },
  );

  // EN uses fallback_actuator ("Actuator"), and labels omitting fallback_actuator still fall back to "Actuator"
  assert.deepEqual(
    resolveLimitedSettingsChip([{ kind: "user_max", unconstrained_pct: 90, applied_pct: 50 }], EN),
    {
      isWarning: false,
      icon: "mdi:tune-variant",
      label: EN.limited_by_settings,
      detail: `Actuator: 50% (target 90%) · ${EN.limited_kind_user_max}`,
      count: 1,
    },
  );

  const labelsWithoutFallback = { ...DE, fallback_actuator: "" };
  assert.deepEqual(
    resolveLimitedSettingsChip(
      [{ kind: "user_max", unconstrained_pct: 90, applied_pct: 50 }],
      labelsWithoutFallback,
    ),
    {
      isWarning: false,
      icon: "mdi:tune-variant",
      label: DE.limited_by_settings,
      detail: `Actuator: 50\u00a0% (Ziel 90\u00a0%) · ${DE.limited_kind_user_max}`,
      count: 1,
    },
  );
});

test("resolveActionHintChip selects top hint, +N overflow, severity, detail joining, and fallback icons", () => {
  assert.equal(resolveActionHintChip(null, EN), null);
  assert.equal(resolveActionHintChip([], EN), null);
  assert.equal(resolveActionHintChip([null, { code: "", title: "" }], EN), null);

  assert.deepEqual(
    resolveActionHintChip(
      [
        {
          code: "open_window_cool",
          severity: "info",
          title: "Open window to cool",
          detail: "Outdoors 8.0 °C cooler",
        },
      ],
      EN,
    ),
    {
      code: "open_window_cool",
      isWarning: false,
      icon: "mdi:window-open-variant",
      label: "Open window to cool",
      moreLabel: null,
      detail: "Outdoors 8.0 °C cooler",
      count: 1,
    },
  );

  assert.deepEqual(
    resolveActionHintChip(
      [
        {
          code: "refill_or_empty_appliance",
          severity: "warning",
          title: "Refill humidifier tank",
          detail: "Low power draw detected",
        },
        {
          code: "check_filter",
          severity: "info",
          title: "Check carbon filter",
          detail: "90% wear",
        },
        {
          code: "unknown_future_hint",
          severity: "info",
          title: "Future hint",
          detail: "",
        },
      ],
      DE,
    ),
    {
      code: "refill_or_empty_appliance",
      isWarning: true,
      icon: "mdi:cup-off-outline",
      label: "Refill humidifier tank",
      moreLabel: "+2",
      detail: "Low power draw detected · Check carbon filter · Future hint",
      count: 3,
    },
  );

  // Empty top detail with extra hints must not leave a leading separator
  assert.deepEqual(
    resolveActionHintChip(
      [
        { code: "unknown_future_hint", severity: "info", title: "Future hint" },
        { code: "check_filter", severity: "info", title: "Check carbon filter" },
      ],
      EN,
    ),
    {
      code: "unknown_future_hint",
      isWarning: false,
      icon: "mdi:lightbulb-on-outline",
      label: "Future hint",
      moreLabel: "+1",
      detail: "Check carbon filter",
      count: 2,
    },
  );
});

test("resolveAlertTooltip and splitTrailingWordForWrap handle navigation truthfulness and wrap-safe tails", () => {
  assert.equal(
    resolveAlertTooltip(
      {
        entity: "binary_sensor.room_mold",
        kind: "lung_room_mold_risk",
        severity: "error",
        icon: "mdi:home-alert-outline",
        title: "Room mold",
        detail: "",
        navigationPath: "lung-rooms",
      },
      EN,
    ),
    EN.open_lung_rooms,
  );
  // Same kind on the Lung Room view itself (no navigationPath) opens more-info instead of navigating
  assert.equal(
    resolveAlertTooltip(
      {
        entity: "binary_sensor.room_mold",
        kind: "lung_room_mold_risk",
        severity: "error",
        icon: "mdi:home-alert-outline",
        title: "Room mold",
        detail: "",
      },
      DE,
    ),
    DE.open_details,
  );
  assert.equal(
    resolveAlertTooltip(
      {
        entity: "sensor.akf",
        kind: "carbon_filter_replace",
        severity: "warning",
        icon: "mdi:air-filter",
        title: "Replace filter",
        detail: "",
        navigationPath: "tent-1-journal",
      },
      DE,
    ),
    DE.open_journal,
  );
  assert.equal(
    resolveAlertTooltip(
      {
        entity: "binary_sensor.custom",
        kind: "device_fault",
        severity: "error",
        icon: "mdi:alert-circle-outline",
        title: "Fault",
        detail: "",
        navigationPath: "tent-1-devices",
      },
      EN,
    ),
    EN.open_view,
  );

  assert.deepEqual(splitTrailingWordForWrap("Thermische Licht-Notabschaltung"), {
    prefix: "Thermische ",
    tail: "Licht-Notabschaltung",
  });
  assert.deepEqual(splitTrailingWordForWrap("Cooling (passive exhaust)"), {
    prefix: "Cooling (passive ",
    tail: "exhaust)",
  });
  assert.deepEqual(splitTrailingWordForWrap("  Leading and trailing  "), {
    prefix: "Leading and ",
    tail: "trailing",
  });
  assert.deepEqual(splitTrailingWordForWrap("Optimal"), { prefix: "", tail: "Optimal" });
  assert.deepEqual(splitTrailingWordForWrap("   "), { prefix: "", tail: "" });
});

test("groupActuatorChips merges identical healthy same-role pills and never hides faults, holds, conflicts, limits, or differing levels", () => {
  const mk = (overrides: Partial<StatusActuatorChip>): StatusActuatorChip => ({
    actuator_id: "fan.circ_1",
    entity_id: "fan.circ_1",
    role: "circulation_fan",
    name: "Circulation 1",
    role_label: "Circulation",
    icon: "mdi:fan",
    actual_is_on: true,
    actual_label: "10%",
    control_state: "active",
    reason_label: "Airflow",
    is_limited: false,
    at_capacity: false,
    safety_purge_capped: false,
    is_unavailable: false,
    ...overrides,
  });

  const circ1 = mk({ actuator_id: "fan.circ_1", entity_id: "fan.circ_1", name: "Circulation 1" });
  const circ2 = mk({ actuator_id: "fan.circ_2", entity_id: "fan.circ_2", name: "Circulation 2" });
  const circDiff = mk({
    actuator_id: "fan.circ_3",
    entity_id: "fan.circ_3",
    name: "Circulation 3",
    actual_label: "40%",
  });
  const circUnavail = mk({
    actuator_id: "fan.circ_4",
    entity_id: "fan.circ_4",
    name: "Circulation 4",
    is_unavailable: true,
  });
  const circConflict = mk({
    actuator_id: "fan.circ_5",
    entity_id: "fan.circ_5",
    name: "Circulation 5",
    control_state: "mode_conflict",
  });
  const circHold = mk({
    actuator_id: "fan.circ_6",
    entity_id: "fan.circ_6",
    name: "Circulation 6",
    control_state: "manual_hold",
  });
  const circPaused = mk({
    actuator_id: "fan.circ_7",
    entity_id: "fan.circ_7",
    name: "Circulation 7",
    control_state: "excluded",
  });
  const circLimited = mk({
    actuator_id: "fan.circ_8",
    entity_id: "fan.circ_8",
    name: "Circulation 8",
    is_limited: true,
  });
  const circSaturated = mk({
    actuator_id: "fan.circ_9",
    entity_id: "fan.circ_9",
    name: "Circulation 9",
    at_capacity: true,
  });
  const circCapped = mk({
    actuator_id: "fan.circ_10",
    entity_id: "fan.circ_10",
    name: "Circulation 10",
    safety_purge_capped: true,
  });
  const blankRole = mk({
    actuator_id: "fan.blank",
    entity_id: "fan.blank",
    role: "   ",
    name: "Custom Fan",
    role_label: "",
  });

  assert.equal(isActuatorChipMergeable(circ1), true);
  assert.equal(isActuatorChipMergeable(circUnavail), false);
  assert.equal(isActuatorChipMergeable(circConflict), false);
  assert.equal(isActuatorChipMergeable(circHold), false);
  assert.equal(isActuatorChipMergeable(circPaused), false);
  assert.equal(isActuatorChipMergeable(circLimited), false);
  assert.equal(isActuatorChipMergeable(circSaturated), false);
  assert.equal(isActuatorChipMergeable(circCapped), false);
  assert.equal(isActuatorChipMergeable(blankRole), false);

  const grouped = groupActuatorChips([
    circ1,
    circ2,
    circDiff,
    circUnavail,
    circConflict,
    circHold,
    circPaused,
    circLimited,
    circSaturated,
    circCapped,
    blankRole,
  ]);
  const roleCounts = new Map<string, number>([["circulation_fan", 10]]);

  // Only circ1 + circ2 merge into a single 2x group; all differing or flagged devices stay separate.
  assert.equal(grouped.length, 10);
  assert.equal(grouped[0].count, 2);
  assert.deepEqual(
    grouped[0].chips.map((c) => c.entity_id),
    ["fan.circ_1", "fan.circ_2"],
  );
  assert.equal(resolveActuatorGroupLabel(grouped[0], roleCounts), "2× Circulation");
  assert.equal(resolveActuatorGroupLabel(grouped[1], roleCounts), "Circulation 3");
  assert.equal(
    resolveActuatorGroupTooltip(grouped[0], EN, "en"),
    "Circulation 1 10% · Circulation 2 10% — Airflow",
  );
  assert.equal(resolveActuatorGroupTooltip(grouped[1], EN, "en"), "Circulation 3 — Airflow");

  // Fallback label & tooltip variations (missing role_label, missing actual_label, missing reason_label)
  const noRoleLabelGroup = groupActuatorChips([
    mk({
      actuator_id: "fan.a",
      entity_id: "fan.a",
      role: "exhaust_fan",
      role_label: "",
      name: "Exhaust A",
      actual_label: "",
      reason_label: "",
    }),
    mk({
      actuator_id: "fan.b",
      entity_id: "fan.b",
      role: "exhaust_fan",
      role_label: "",
      name: "Exhaust B",
      actual_label: "",
      reason_label: "",
    }),
  ])[0];
  assert.equal(resolveActuatorGroupLabel(noRoleLabelGroup, new Map()), "2× Exhaust A");
  assert.equal(resolveActuatorGroupTooltip(noRoleLabelGroup, EN, "en"), "Exhaust A · Exhaust B");

  const bareRoleGroup = groupActuatorChips([
    mk({
      actuator_id: "fan.z",
      entity_id: "fan.z",
      role: "exhaust_fan",
      role_label: "",
      name: "   ",
      actual_is_on: false,
      actual_label: "Off",
      reason_label: "Standby",
    }),
    mk({
      actuator_id: "fan.y",
      entity_id: "fan.y",
      role: "exhaust_fan",
      role_label: "",
      name: "   ",
      actual_is_on: false,
      actual_label: "Off",
      reason_label: "Standby",
    }),
  ])[0];
  assert.equal(resolveActuatorGroupLabel(bareRoleGroup, new Map()), "2× exhaust_fan");
  assert.equal(resolveActuatorGroupTooltip(bareRoleGroup, EN, "en"), "Standby");
  assert.deepEqual(groupActuatorChips([]), []);
});

test("resolveMobileClimateEntityIds and resolveMobileClimateReadings discover siblings, honor overrides, and format locales", () => {
  const fullStates = {
    "sensor.flower_tent_leaf_vpd": { state: "1.15" },
    "sensor.flower_tent_canopy_temperature": { state: "24.8" },
    "sensor.flower_tent_canopy_humidity": { state: "unavailable" },
  };
  const discovered = resolveMobileClimateEntityIds(fullStates, {
    statusEntityId: "sensor.flower_tent_controller_status",
  });
  assert.deepEqual(discovered, {
    vpd: "sensor.flower_tent_leaf_vpd",
    temp: "sensor.flower_tent_canopy_temperature",
    rh: "sensor.flower_tent_canopy_humidity",
  });

  // Falls back to stability entity prefix & short suffixes when status entity does not match
  const shortStates = {
    "sensor.tent_b_vpd": { state: "1.05" },
    "sensor.tent_b_temp": { state: "23.2" },
    "sensor.tent_b_rh": { state: "55.0" },
  };
  assert.deepEqual(
    resolveMobileClimateEntityIds(shortStates, {
      statusEntityId: "sensor.custom_status",
      stabilityEntityId: "sensor.tent_b_climate_stability_score",
    }),
    {
      vpd: "sensor.tent_b_vpd",
      temp: "sensor.tent_b_temp",
      rh: "sensor.tent_b_rh",
    },
  );

  // Explicit overrides take precedence over discovered siblings
  const overrideStates = {
    ...fullStates,
    "sensor.override_vpd": { state: "1.30" },
    "sensor.override_temp": { state: "25.0" },
    "sensor.override_rh": { state: "50.0" },
  };
  assert.deepEqual(
    resolveMobileClimateEntityIds(overrideStates, {
      statusEntityId: "sensor.flower_tent_status",
      vpdEntity: "sensor.override_vpd",
      tempEntity: "sensor.override_temp",
      rhEntity: "sensor.override_rh",
    }),
    {
      vpd: "sensor.override_vpd",
      temp: "sensor.override_temp",
      rh: "sensor.override_rh",
    },
  );

  // Missing states or unrecognized prefix yields nulls & empty readings
  assert.deepEqual(resolveMobileClimateEntityIds(undefined, {}), {
    vpd: null,
    temp: null,
    rh: null,
  });
  assert.deepEqual(
    resolveMobileClimateEntityIds(fullStates, { statusEntityId: "sensor.unrecognized" }),
    { vpd: null, temp: null, rh: null },
  );
  assert.deepEqual(resolveMobileClimateReadings(undefined, {}, "en"), []);
  assert.deepEqual(
    resolveMobileClimateReadings(fullStates, { statusEntityId: "sensor.unrecognized" }, "en"),
    [],
  );

  // Formats finite readings in EN and DE, and shows "—" for unavailable sibling entities
  assert.deepEqual(
    resolveMobileClimateReadings(
      fullStates,
      { statusEntityId: "sensor.flower_tent_controller_status" },
      "en",
    ),
    [
      {
        kind: "vpd",
        icon: "mdi:leaf-circle-outline",
        entityId: "sensor.flower_tent_leaf_vpd",
        valueText: "1.15 kPa",
        unavailable: false,
      },
      {
        kind: "temp",
        icon: "mdi:thermometer",
        entityId: "sensor.flower_tent_canopy_temperature",
        valueText: "24.8 °C",
        unavailable: false,
      },
      {
        kind: "rh",
        icon: "mdi:water-percent",
        entityId: "sensor.flower_tent_canopy_humidity",
        valueText: "—",
        unavailable: true,
      },
    ],
  );

  const deReadings = resolveMobileClimateReadings(
    {
      "sensor.flower_tent_leaf_vpd": { state: "1.15" },
      "sensor.flower_tent_canopy_temperature": { state: "24.8" },
      "sensor.flower_tent_canopy_humidity": { state: "56.2" },
    },
    { statusEntityId: "sensor.flower_tent_controller_status" },
    "de",
  );
  assert.equal(deReadings[0].valueText, "1,15\u00a0kPa");
  assert.equal(deReadings[1].valueText, "24,8\u00a0°C");
  assert.equal(deReadings[2].valueText, "56,2\u00a0%");
});

test("hasValidDevicesNav and hasTelemetryContent handle folded devices_nav payloads", () => {
  assert.equal(hasValidDevicesNav(null), false);
  assert.equal(hasValidDevicesNav(undefined), false);
  assert.equal(
    hasValidDevicesNav({
      total_count: 4,
      active_count: 4,
      paused_count: 0,
      fault_count: 0,
      path: "   ",
    }),
    false,
  );
  assert.equal(
    hasValidDevicesNav({
      total_count: 4,
      active_count: 4,
      paused_count: 0,
      fault_count: 0,
      path: "tent-devices",
    }),
    true,
  );

  const navOnlyPayload: StatusTelemetryPayload = {
    found: true,
    language: "en",
    devices_nav: {
      total_count: 4,
      active_count: 3,
      paused_count: 1,
      fault_count: 0,
      path: "tent-devices",
    },
  };
  assert.equal(hasTelemetryContent(navOnlyPayload), true);
  assert.equal(hasTelemetryContent({ found: true, language: "en", devices_nav: undefined }), false);
});
