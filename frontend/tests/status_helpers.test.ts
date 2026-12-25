import assert from "node:assert/strict";
import { test } from "vitest";
import {
  collectActiveAlerts,
  collectActiveTimers,
  resolveAlertTooltip,
  shouldShowResumeAction,
} from "../src/cards/status/helpers.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import { splitTrailingWordForWrap } from "../src/shared/format.ts";
import {
  formatPriorityBadge,
  formatRemainingCountdown,
  isRedundantSubtitle,
  resolveActionHintChip,
  resolveAlertMeta,
  resolveClimateConflictChip,
  escalateStatusTone as resolveEffectiveCardTone,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
} from "../src/shared/status.ts";

const EN = STATUS_CARD_I18N.en;
const DE = STATUS_CARD_I18N.de;

test("resolveStatusPresentation, formatPriorityBadge, and shouldShowResumeAction cover all statuses and edge cases", () => {
  const expectedTones: Record<string, string> = {
    optimal: "green",
    idle: "green",
    cooling_passive: "blue",
    ventilation_boost: "blue",
    cooling_active: "blue",
    cooling: "blue",
    heating: "blue",
    humidifying: "blue",
    dehumidifying: "blue",
    pre_dark_purge: "blue",
    ventilation_throttled: "amber",
    mold_guard: "orange",
    out_of_range: "amber",
    paused_door_open: "amber",
    paused_window_open: "amber",
    paused_maintenance: "amber",
    inspection_light: "amber",
    manual_override: "orange",
    emergency_leak_lockout: "red",
    emergency_thermal_cutoff: "red",
    fault_empty_tank: "red",
    advisor_observing: "cyan",
    standby: "grey",
    unknown: "grey",
    unavailable: "grey",
  };
  for (const [state, tone] of Object.entries(expectedTones)) {
    const pres = resolveStatusPresentation(state);
    assert.equal(pres.tone, tone, `unexpected tone for ${state}`);
    assert.ok(pres.icon.startsWith("mdi:"), `missing mdi icon for ${state}`);
  }
  assert.deepEqual(resolveStatusPresentation(null), { tone: "grey", icon: "mdi:power-standby" });
  assert.deepEqual(resolveStatusPresentation(undefined), {
    tone: "grey",
    icon: "mdi:power-standby",
  });
  assert.deepEqual(resolveStatusPresentation("future_mode"), {
    tone: "grey",
    icon: "mdi:power-standby",
  });

  assert.equal(formatPriorityBadge("P0_SAFETY"), "P0");
  assert.equal(formatPriorityBadge("P1_MOLD_GUARD"), "P1");
  assert.equal(formatPriorityBadge("P2_CLIMATE"), "P2");
  assert.equal(formatPriorityBadge("P3_OPTIMIZATION"), "P3");
  assert.equal(formatPriorityBadge("P4_CONVENIENCE"), "P4");
  assert.equal(formatPriorityBadge(""), null);
  assert.equal(formatPriorityBadge("   "), null);
  assert.equal(formatPriorityBadge(null), null);
  assert.equal(formatPriorityBadge(undefined), null);
  assert.equal(formatPriorityBadge(42), null);
  assert.equal(formatPriorityBadge("P9_INVALID"), null);
  assert.equal(formatPriorityBadge("UNKNOWN"), null);

  assert.equal(
    shouldShowResumeAction({ state: "optimal", attributes: {} }, "button.t_resume"),
    false,
  );
  assert.equal(shouldShowResumeAction({ state: "optimal" }, "button.t_resume"), false);
  assert.equal(shouldShowResumeAction(undefined, "button.t_resume"), false);
  assert.equal(
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, "button.t_resume"),
    true,
  );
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
      { state: "optimal", attributes: { excluded_actuators_count: "bad" } },
      "button.t_resume",
    ),
    false,
  );
  assert.equal(
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, null),
    false,
  );
});

test("resolveAlertMeta, collectActiveAlerts, and resolveEffectiveCardTone filter, localize, sort, and escalate", () => {
  assert.equal(resolveAlertMeta("dark_period_light_leak").severity, "error");
  assert.equal(resolveAlertMeta("device_fault").severity, "error");
  assert.equal(resolveAlertMeta("condensation_risk").severity, "error");
  assert.equal(resolveAlertMeta("lung_room_mold_risk").severity, "error");
  assert.equal(resolveAlertMeta("irrigation_lockout").severity, "error");
  assert.equal(resolveAlertMeta("sensor_degraded").severity, "warning");
  assert.equal(resolveAlertMeta(undefined).severity, "warning");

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

  // Sorted: error (3), then warning (2), then info (1)
  assert.equal(active.length, 6);
  assert.deepEqual(
    active.map((a) => [a.entity, a.severity]),
    [
      ["binary_sensor.device_fault", "error"],
      ["binary_sensor.irrigation_lock", "error"],
      ["binary_sensor.room_mold", "error"],
      ["binary_sensor.sensor_degraded", "warning"],
      ["binary_sensor.raw_fallback", "warning"],
      ["binary_sensor.info_alert", "info"],
    ],
  );
  assert.equal(active[0].title, DE.alert_device_fault);
  assert.equal(active[0].detail, "Exhaust offline");
  assert.equal(active[1].title, `${DE.alert_irrigation_lockout} · Zone Left`);
  assert.equal(active[2].title, "Custom Room Mold");
  assert.equal(active[2].navigationPath, "lung-rooms");
  assert.equal(active[4].title, "binary_sensor.raw_fallback");
  assert.equal(active[5].title, "Info Sensor");
  assert.equal(active[5].icon, "mdi:information-outline");

  // Effective tone escalation
  assert.equal(resolveEffectiveCardTone("green", []), "green");
  assert.equal(resolveEffectiveCardTone("green", [active[0]]), "red");
  assert.equal(resolveEffectiveCardTone("blue", [active[3]]), "amber");
  assert.equal(resolveEffectiveCardTone("orange", [active[3]]), "orange");
  assert.equal(resolveEffectiveCardTone("green", [active[5]]), "green");
});

test("formatRemainingCountdown and collectActiveTimers handle <1m, minutes, exact hours, h+m, and expired values", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");

  assert.equal(formatRemainingCountdown(now - 1000, now, EN), null);
  assert.equal(formatRemainingCountdown(now, now, EN), null);
  assert.equal(formatRemainingCountdown(Number.NaN, now, EN), null);
  assert.equal(formatRemainingCountdown(now + 25_000, now, EN), "< 1 min");
  assert.equal(formatRemainingCountdown(now + 25_000, now, DE), "< 1\u00a0Min.");
  assert.equal(formatRemainingCountdown(now + 14 * 60_000, now, EN), "14 min left");
  assert.equal(formatRemainingCountdown(now + 14 * 60_000, now, DE), "noch 14\u00a0Min.");
  assert.equal(formatRemainingCountdown(now + 120 * 60_000, now, EN), "2 h left");
  assert.equal(formatRemainingCountdown(now + 120 * 60_000, now, DE), "noch 2\u00a0Std.");
  assert.equal(formatRemainingCountdown(now + 75 * 60_000, now, EN), "1 h 15 min left");
  assert.equal(
    formatRemainingCountdown(now + 75 * 60_000, now, DE),
    "noch 1\u00a0Std. 15\u00a0Min.",
  );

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
  assert.equal(timers.length, 3);
  assert.equal(timers[0].kind, "maintenance_pause");
  assert.equal(timers[0].remainingLabel, "noch 14\u00a0Min.");
  assert.equal(timers[0].entity, "sensor.maint_ends");
  assert.equal(timers[1].kind, "manual_hold");
  assert.equal(timers[1].remainingLabel, "noch 42\u00a0Min.");
  assert.equal(timers[2].kind, "inspection_light");
  assert.equal(timers[2].remainingLabel, "noch 8\u00a0Min.");
  assert.equal(timers[2].entity, undefined);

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

test("isRedundantSubtitle detects identical normalized title/subtitle pairs", () => {
  assert.equal(isRedundantSubtitle("Standby", "standby"), true);
  assert.equal(isRedundantSubtitle("Heizen", "Heizen!"), true);
  assert.equal(
    isRedundantSubtitle("Kühlung (Passive Abluft)", "Abluft nutzt kühlere Zuluft"),
    false,
  );
  assert.equal(isRedundantSubtitle("", ""), false);
});

test("resolveClimateConflictChip maps known conflicts, icons, localized tooltips, and fallbacks", () => {
  assert.equal(resolveClimateConflictChip(null, EN), null);
  assert.equal(resolveClimateConflictChip(undefined, EN), null);
  assert.equal(resolveClimateConflictChip("   ", EN), null);
  assert.equal(resolveClimateConflictChip(42, EN), null);

  const warmDryEn = resolveClimateConflictChip("cooling_vs_humidifying", EN);
  assert.ok(warmDryEn);
  assert.equal(warmDryEn.icon, "mdi:scale-balance");
  assert.ok(warmDryEn.label.includes("Cooling"));
  assert.ok(warmDryEn.detail.includes("Leaf VPD"));

  const heatTrapDe = resolveClimateConflictChip("dehumidifying_heat_trap", DE);
  assert.ok(heatTrapDe);
  assert.equal(heatTrapDe.icon, "mdi:thermometer-alert");
  assert.ok(heatTrapDe.label.includes("Wärmestauschutz"));

  const sibling = resolveClimateConflictChip("shared_lung_room_priority", EN);
  assert.ok(sibling);
  assert.equal(sibling.icon, "mdi:home-switch-outline");

  // Unknown future conflict key falls back cleanly to attribute label/detail or raw key
  const customWithAttr = resolveClimateConflictChip(
    "future_tradeoff",
    EN,
    "Custom Tradeoff",
    "Custom explanation",
  );
  assert.deepEqual(customWithAttr, {
    kind: "future_tradeoff",
    icon: "mdi:scale-balance",
    label: "Custom Tradeoff",
    detail: "Custom explanation",
  });
  const customBare = resolveClimateConflictChip("future_tradeoff", EN);
  assert.deepEqual(customBare, {
    kind: "future_tradeoff",
    icon: "mdi:scale-balance",
    label: "future_tradeoff",
    detail: "",
  });
});

test("resolveLimitedSettingsChip filters irrelevant items, formats EN/DE tooltips, and escalates safety purges", () => {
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

  // Relevant P3 quiet-hours limit -> neutral info chip
  const infoChip = resolveLimitedSettingsChip(
    [
      {
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        kind: "quiet_hours",
        unconstrained_pct: 80,
        applied_pct: 45,
        relevant: true,
        safety_purge_capped: false,
      },
    ],
    EN,
  );
  assert.ok(infoChip);
  assert.equal(infoChip.isWarning, false);
  assert.equal(infoChip.icon, "mdi:tune-variant");
  assert.equal(infoChip.label, EN.limited_by_settings);
  assert.ok(infoChip.detail.includes("Exhaust fan: 45% (target 80%)"));
  assert.ok(infoChip.detail.includes("quiet hours"));

  // Safety purge capped -> warning chip + fallback role & unknown kind
  const warnChip = resolveLimitedSettingsChip(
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
  );
  assert.ok(warnChip);
  assert.equal(warnChip.isWarning, true);
  assert.equal(warnChip.icon, "mdi:alert-circle-outline");
  assert.equal(warnChip.label, DE.limited_safety_purge);
  assert.equal(warnChip.count, 2);
  assert.ok(warnChip.detail.includes("exhaust_fan: 60\u00a0% (Ziel 100\u00a0%) · custom_cap"));
  assert.ok(warnChip.detail.includes("Aktor: 70\u00a0% (Ziel 100\u00a0%)"));

  // EN uses fallback_actuator ("Actuator"), and labels omitting fallback_actuator still fall back to "Actuator"
  const enFallbackChip = resolveLimitedSettingsChip(
    [{ kind: "user_max", unconstrained_pct: 90, applied_pct: 50 }],
    EN,
  );
  assert.ok(enFallbackChip?.detail.includes("Actuator: 50% (target 90%)"));

  const labelsWithoutFallback = { ...DE, fallback_actuator: "" };
  const bareFallbackChip = resolveLimitedSettingsChip(
    [{ kind: "user_max", unconstrained_pct: 90, applied_pct: 50 }],
    labelsWithoutFallback,
  );
  assert.ok(bareFallbackChip?.detail.includes("Actuator: 50\u00a0% (Ziel 90\u00a0%)"));
});

test("resolveActionHintChip selects top hint, +N overflow, severity, and icons", () => {
  assert.equal(resolveActionHintChip(null, EN), null);
  assert.equal(resolveActionHintChip([], EN), null);
  assert.equal(resolveActionHintChip([null, { code: "", title: "" }], EN), null);

  const single = resolveActionHintChip(
    [
      {
        code: "open_window_cool",
        severity: "info",
        title: "Open window to cool",
        detail: "Outdoors 8.0 °C cooler",
      },
    ],
    EN,
  );
  assert.ok(single);
  assert.equal(single.code, "open_window_cool");
  assert.equal(single.isWarning, false);
  assert.equal(single.icon, "mdi:window-open-variant");
  assert.equal(single.moreLabel, null);
  assert.equal(single.count, 1);

  const multi = resolveActionHintChip(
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
  );
  assert.ok(multi);
  assert.equal(multi.isWarning, true);
  assert.equal(multi.icon, "mdi:cup-off-outline");
  assert.equal(multi.moreLabel, "+2");
  assert.equal(multi.count, 3);
  assert.ok(multi.detail.includes("Low power draw detected"));
  assert.ok(multi.detail.includes("Check carbon filter"));
  assert.ok(multi.detail.includes("Future hint"));

  const fallbackIcon = resolveActionHintChip(
    [{ code: "unknown_future_hint", severity: "info", title: "Future hint" }],
    EN,
  );
  assert.ok(fallbackIcon);
  assert.equal(fallbackIcon.icon, "mdi:lightbulb-on-outline");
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
  assert.deepEqual(splitTrailingWordForWrap("Optimal"), { prefix: "", tail: "Optimal" });
  assert.deepEqual(splitTrailingWordForWrap("   "), { prefix: "", tail: "" });
});
