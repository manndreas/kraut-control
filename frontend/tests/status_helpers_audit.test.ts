import { describe, expect, it } from "vitest";
import {
  collectActiveAlerts,
  collectActiveTimers,
  formatLungRoomSummary,
  hasTelemetryContent,
  mergeTelemetryCarbonFilterAlert,
  normalizeContextLinks,
  type ResolvedStatusAlert,
  resolveActionHintTarget,
  resolveActuatorChipLabel,
  resolveActuatorChipStatusIcon,
  resolveActuatorChipStatusTag,
  resolveActuatorChipTone,
  resolveActuatorChipTooltip,
  resolveAlertTooltip,
  resolveLungRoomFeasibilityHint,
  resolveStabilityIcon,
  resolveStabilityTooltip,
  resolveStatusStabilityPresentation,
  resolveTelemetryAlerts,
  type StatusAlertConfig,
  type StatusAlertKind,
  type StatusAlertSeverity,
  type StatusTimerConfig,
  shouldShowResumeAction,
} from "../src/cards/status/helpers.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import type { StatusLocaleStrings } from "../src/shared/status.ts";
import type {
  HassEntityState,
  OverviewAlertItem,
  RunLimitingFactor,
  RunStabilityLevel,
  StatusCarbonFilterAlert,
  StatusLungRoomContext,
  StatusTelemetryPayload,
} from "../src/types.ts";
import { makeStatusActuatorChip } from "./fixtures/payloads.ts";

const EN = STATUS_CARD_I18N.en;
const DE = STATUS_CARD_I18N.de;

describe("shouldShowResumeAction guards whitespace, booleans, and non-finite counts", () => {
  it("rejects blank or non-string resume entity IDs and missing state objects", () => {
    const paused: HassEntityState = { state: "paused_maintenance", attributes: {} };
    expect(shouldShowResumeAction(paused, "")).toBe(false);
    expect(shouldShowResumeAction(paused, "   ")).toBe(false);
    expect(shouldShowResumeAction(paused, null)).toBe(false);
    expect(shouldShowResumeAction(paused, undefined)).toBe(false);
    expect(shouldShowResumeAction(paused, 42 as unknown as string)).toBe(false);
    expect(shouldShowResumeAction(undefined, "button.resume")).toBe(false);
  });

  it("recognizes all resumable states and masked boolean attribute flags strictly", () => {
    for (const state of [
      "paused_maintenance",
      "paused_door_open",
      "paused_window_open",
      "manual_override",
      "inspection_light",
    ]) {
      expect(shouldShowResumeAction({ state }, "button.resume")).toBe(true);
    }

    expect(shouldShowResumeAction({ state: "optimal" }, "button.resume")).toBe(false);
    expect(
      shouldShowResumeAction(
        {
          state: "cooling_active",
          attributes: {
            maintenance_pause_active: "true",
            inspection_light_active: 1,
            manual_override_active: "yes",
          },
        },
        "button.resume",
      ),
    ).toBe(false);

    expect(
      shouldShowResumeAction(
        { state: "cooling_active", attributes: { maintenance_pause_active: true } },
        "button.resume",
      ),
    ).toBe(true);
    expect(
      shouldShowResumeAction(
        { state: "cooling_active", attributes: { inspection_light_active: true } },
        "button.resume",
      ),
    ).toBe(true);
    expect(
      shouldShowResumeAction(
        { state: "cooling_active", attributes: { manual_override_active: true } },
        "button.resume",
      ),
    ).toBe(true);
  });

  it("parses excluded_actuators_count strictly without coercing booleans, arrays, or sub-unit fractions", () => {
    const check = (count: unknown): boolean =>
      shouldShowResumeAction(
        { state: "optimal", attributes: { excluded_actuators_count: count } },
        "button.resume",
      );

    expect(check(1)).toBe(true);
    expect(check(2.9)).toBe(true);
    expect(check(" 3 ")).toBe(true);
    expect(check(0)).toBe(false);
    expect(check(-0)).toBe(false);
    expect(check(-2)).toBe(false);
    expect(check(0.5)).toBe(false);
    expect(check(0.99)).toBe(false);
    expect(check(Number.NaN)).toBe(false);
    expect(check(Number.POSITIVE_INFINITY)).toBe(false);
    expect(check(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(check("")).toBe(false);
    expect(check("   ")).toBe(false);
    expect(check("Infinity")).toBe(false);
    expect(check(true)).toBe(false);
    expect(check([1])).toBe(false);
    expect(check({})).toBe(false);
  });
});

describe("collectActiveAlerts prototype safety, thresholds, sanitization, and deduplication", () => {
  it("blocks Object.prototype lookups on states, detail attributes, labels, and severities", () => {
    const states: Record<string, HassEntityState> = {
      "binary_sensor.fault": {
        state: "on",
        attributes: {
          friendly_name: "  Exhaust Fault  ",
          numeric_detail: 42.5,
          nan_detail: Number.NaN,
          bool_detail: true,
          obj_detail: { nested: 1 },
          str_detail: "  Motor stalled  ",
        },
      },
    };
    const malformedLabels = {
      ...EN,
      alert_custom_bad: 123 as unknown as string,
    } as StatusLocaleStrings;

    const alerts = collectActiveAlerts(
      [
        { entity: "toString", kind: "device_fault" },
        { entity: "constructor", kind: "device_fault" },
        { entity: "__proto__", kind: "device_fault" },
        { entity: "   ", kind: "device_fault" },
        {
          entity: "  binary_sensor.fault  ",
          kind: "toString" as StatusAlertKind,
          severity: "toString" as StatusAlertSeverity,
          icon: "   ",
          detail_attribute: "toString",
          navigation_path: "javascript:alert(1)",
        },
        {
          entity: "binary_sensor.fault",
          kind: "custom_bad" as StatusAlertKind,
          severity: "critical" as StatusAlertSeverity,
          name: "   ",
          context: "  Zone 1  ",
          detail_attribute: "constructor",
          navigation_path: "//evil.example/path",
        },
      ],
      states,
      malformedLabels,
    );

    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toEqual({
      entity: "binary_sensor.fault",
      kind: "toString",
      severity: "warning",
      icon: "mdi:alert-outline",
      title: "Exhaust Fault",
      detail: "",
    });
    expect(alerts[1]).toEqual({
      entity: "binary_sensor.fault",
      kind: "custom_bad",
      severity: "warning",
      icon: "mdi:alert-outline",
      title: "Exhaust Fault · Zone 1",
      detail: "",
    });

    // Verify finite numeric, boolean, and non-primitive detail_attribute formatting.
    const detailChecks = collectActiveAlerts(
      [
        { entity: "binary_sensor.fault", name: "Str", detail_attribute: " str_detail " },
        { entity: "binary_sensor.fault", name: "Num", detail_attribute: "numeric_detail" },
        { entity: "binary_sensor.fault", name: "NaN", detail_attribute: "nan_detail" },
        { entity: "binary_sensor.fault", name: "Bool", detail_attribute: "bool_detail" },
        { entity: "binary_sensor.fault", name: "Obj", detail_attribute: "obj_detail" },
        { entity: "binary_sensor.fault", name: "Missing", detail_attribute: "no_such_attr" },
        { entity: "binary_sensor.fault", name: "BlankAttr", detail_attribute: "   " },
      ],
      states,
      EN,
    );
    expect(detailChecks.map((a) => [a.title, a.detail])).toEqual([
      ["Str", "Motor stalled"],
      ["Num", "42.5"],
      ["NaN", ""],
      ["Bool", "true"],
      ["Obj", ""],
      ["Missing", ""],
      ["BlankAttr", ""],
    ]);
  });

  it("handles blank numeric states, error_above-only, inverted thresholds, and non-finite bounds", () => {
    const states: Record<string, HassEntityState> = {
      "sensor.blank": { state: "" },
      "sensor.spaces": { state: "   " },
      "sensor.nan": { state: "NaN" },
      "sensor.inf": { state: "Infinity" },
      "sensor.neg_zero": { state: "-0" },
      "sensor.err_only_low": { state: "7999" },
      "sensor.err_only_hit": { state: "8000" },
      "sensor.inverted": { state: "7600" },
      "sensor.active_state": { state: "leak_sensor_unavailable" },
      "sensor.binary_on": { state: "on" },
      "sensor.non_string": { state: 123 as unknown as string },
    };

    const alerts = collectActiveAlerts(
      [
        null as unknown as StatusAlertConfig,
        // Empty/whitespace states must NEVER coerce to 0 and trigger <= 0 thresholds.
        { entity: "sensor.blank", above: 0 },
        { entity: "sensor.spaces", error_above: 0 },
        { entity: "sensor.nan", above: 0 },
        { entity: "sensor.inf", error_above: 0 },
        // -0 is finite and equals 0, so above: 0 matches truthfully.
        { entity: "sensor.neg_zero", above: 0, severity: "info" },
        // error_above without above triggers only when >= error_above and escalates to error.
        { entity: "sensor.err_only_low", error_above: 8000, severity: "warning" },
        { entity: "sensor.err_only_hit", error_above: 8000, severity: "warning" },
        // Inverted thresholds (error_above < above) still trigger at error severity.
        { entity: "sensor.inverted", above: 8000, error_above: 7500, severity: "warning" },
        // Trimmed active_state matches, whitespace-only active_state falls back to binary "on".
        { entity: "sensor.active_state", active_state: " leak_sensor_unavailable " },
        {
          entity: "sensor.binary_on",
          active_state: "   ",
          above: Number.NaN,
          error_above: Number.NaN,
        },
        // Non-string runtime state is skipped safely.
        { entity: "sensor.non_string" },
        // Active_state with finite error_above does not crash or falsely escalate non-numeric state.
        {
          entity: "sensor.active_state",
          name: "With non-numeric error_above",
          active_state: "leak_sensor_unavailable",
          error_above: 10,
          severity: "warning",
        },
        // Non-string optional config fields and blank kind degrade safely.
        {
          entity: "sensor.binary_on",
          kind: "   " as StatusAlertKind,
          name: 99 as unknown as string,
          context: 42 as unknown as string,
          icon: 7 as unknown as string,
          detail_attribute: 5 as unknown as string,
        },
      ],
      states,
      EN,
    );

    expect(alerts.map((a) => [a.entity, a.severity, a.title])).toEqual([
      ["sensor.err_only_hit", "error", "sensor.err_only_hit"],
      ["sensor.inverted", "error", "sensor.inverted"],
      ["sensor.active_state", "warning", "sensor.active_state"],
      ["sensor.binary_on", "warning", "sensor.binary_on"],
      ["sensor.active_state", "warning", "With non-numeric error_above"],
      ["sensor.neg_zero", "info", "sensor.neg_zero"],
    ]);
    // Non-array alertsConfig degrades cleanly.
    expect(collectActiveAlerts("bad" as unknown as StatusAlertConfig[], states, EN)).toEqual([]);
  });

  it("deduplicates identical alerts keeping higher severity and preserving valid navigationPath", () => {
    const states: Record<string, HassEntityState> = {
      "binary_sensor.fault": { state: "on", attributes: { detail: "Offline" } },
      "binary_sensor.zone1": { state: "on", attributes: {} },
      "binary_sensor.zone2": { state: "on", attributes: {} },
    };

    const alerts = collectActiveAlerts(
      [
        // Warning with navigationPath followed by Error without navigationPath -> Error keeps navPath.
        {
          entity: "binary_sensor.fault",
          kind: "device_fault",
          severity: "warning",
          detail_attribute: "detail",
          navigation_path: "tent-1-devices",
        },
        {
          entity: "binary_sensor.fault",
          kind: "device_fault",
          severity: "error",
          detail_attribute: "detail",
        },
        // Duplicate without navPath followed by same-severity duplicate WITH navPath -> fills navPath.
        {
          entity: "binary_sensor.zone1",
          kind: "irrigation_lockout",
          severity: "error",
          context: "Zone 1",
        },
        {
          entity: "binary_sensor.zone1",
          kind: "irrigation_lockout",
          severity: "error",
          context: "Zone 1",
          navigation_path: "tent-1",
        },
        // Distinct second irrigation zone must NEVER be collapsed into Zone 1.
        {
          entity: "binary_sensor.zone2",
          kind: "irrigation_lockout",
          severity: "error",
          context: "Zone 2",
        },
        // Lower-severity duplicate followed by higher-severity duplicate WITH its own navPath.
        {
          entity: "binary_sensor.zone2",
          kind: "irrigation_lockout",
          severity: "warning",
          context: "Zone 2",
        },
      ],
      states,
      EN,
    );

    expect(alerts).toHaveLength(3);
    expect(alerts[0]).toMatchObject({
      entity: "binary_sensor.fault",
      severity: "error",
      navigationPath: "tent-1-devices",
    });
    expect(alerts[1]).toMatchObject({
      entity: "binary_sensor.zone1",
      severity: "error",
      title: `${EN.alert_irrigation_lockout} · Zone 1`,
      navigationPath: "tent-1",
    });
    expect(alerts[2]).toMatchObject({
      entity: "binary_sensor.zone2",
      severity: "error",
      title: `${EN.alert_irrigation_lockout} · Zone 2`,
    });

    // Higher-severity duplicate with its own navigationPath replaces lower-severity duplicate cleanly.
    const replacedWithOwnNav = collectActiveAlerts(
      [
        { entity: "binary_sensor.fault", kind: "device_fault", severity: "info" },
        {
          entity: "binary_sensor.fault",
          kind: "device_fault",
          severity: "error",
          navigation_path: "/kraut-control/devices",
        },
      ],
      states,
      EN,
    );
    expect(replacedWithOwnNav).toHaveLength(1);
    expect(replacedWithOwnNav[0]).toMatchObject({
      severity: "error",
      navigationPath: "/kraut-control/devices",
    });
  });

  it("drops unsafe navigation paths including backslashes, spaces, and control characters", () => {
    const states: Record<string, HassEntityState> = {
      "binary_sensor.a": { state: "on" },
    };
    const badPaths = [
      "javascript:alert(1)",
      "https://evil.example/x",
      "//evil.example/x",
      "/\\evil.example/x",
      "/kraut-control/bad path",
      "/kraut-control/bad\npath",
      "/kraut-control/bad\x7fpath",
      "/kraut-control/bad\u0085path",
      "   ",
    ];
    for (const bad of badPaths) {
      const [alert] = collectActiveAlerts(
        [{ entity: "binary_sensor.a", navigation_path: bad }],
        states,
        EN,
      );
      expect(alert.navigationPath).toBeUndefined();
    }
  });
});

describe("normalizeContextLinks validates own fields and safe navigation paths", () => {
  it("filters inherited prototype properties and unsafe paths while returning detached objects", () => {
    const proto = { label: "Inherited", path: "/kraut-control/tent-1" };
    const inherited = Object.create(proto) as Record<string, unknown>;
    const ownLabelOnly = Object.assign(Object.create(proto) as Record<string, unknown>, {
      label: "Own Label",
    });
    const source = [
      inherited,
      ownLabelOnly,
      { label: "JS Scheme", path: "javascript:void(0)" },
      { label: "Proto Rel", path: "//evil.example" },
      { label: "Backslash", path: "/\\evil" },
      { label: "Space", path: "/tent 1" },
      { label: "  Tent A  ", path: "  /kraut-control/tent-a  " },
    ];

    const links = normalizeContextLinks(source);
    expect(links).toEqual([{ label: "Tent A", path: "/kraut-control/tent-a" }]);

    links[0].label = "Mutated";
    expect((source[6] as { label: string }).label).toBe("  Tent A  ");
  });
});

describe("resolveTelemetryAlerts and mergeTelemetryCarbonFilterAlert", () => {
  it("handles empty/malformed telemetry alert lists, prototype severities, and unsafe overrides", () => {
    expect(resolveTelemetryAlerts([])).toEqual([]);
    expect(resolveTelemetryAlerts(null as unknown as OverviewAlertItem[])).toEqual([]);

    const overrideProto = { devicesPathOverride: "/inherited-devices" };
    const inheritedOpts = Object.create(overrideProto) as {
      devicesPathOverride?: string | null;
      lungRoomPathOverride?: string | null;
    };
    inheritedOpts.lungRoomPathOverride = "javascript:alert(1)";

    const input: OverviewAlertItem[] = [
      null as unknown as OverviewAlertItem,
      {
        kind: "" as StatusAlertKind,
        severity: "info",
        title: "   ",
        detail: "",
        entity_id: null,
      },
      {
        kind: "sensor_degraded",
        severity: "toString" as StatusAlertSeverity,
        title: "  ",
        detail: null as unknown as string,
        entity_id: "  binary_sensor.degraded  ",
        navigation_path: "/kraut-control/tent-devices",
      },
      {
        kind: "lung_room_mold_risk",
        severity: "error",
        title: "  Mold Risk  ",
        detail: "  68% RH  ",
        entity_id: "binary_sensor.room_mold",
        navigation_path: "/kraut-control/lung-rooms",
      },
      {
        kind: "device_fault",
        severity: "error",
        title: null as unknown as string,
        detail: "",
        entity_id: null,
        navigation_path: "//evil.example",
      },
      {
        kind: undefined as unknown as StatusAlertKind,
        severity: "info",
        title: "Custom notice",
        detail: "",
        entity_id: null,
      },
    ];

    const resolved = resolveTelemetryAlerts(input, inheritedOpts);
    expect(resolved).toEqual([
      {
        entity: "binary_sensor.room_mold",
        kind: "lung_room_mold_risk",
        severity: "error",
        icon: "mdi:home-alert-outline",
        title: "Mold Risk",
        detail: "68% RH",
      },
      {
        entity: "",
        kind: "device_fault",
        severity: "error",
        icon: "mdi:alert-circle-outline",
        title: "device_fault",
        detail: "",
      },
      {
        entity: "binary_sensor.degraded",
        kind: "sensor_degraded",
        severity: "warning",
        icon: "mdi:thermometer-alert",
        title: "binary_sensor.degraded",
        detail: "",
        // Inherited prototype devicesPathOverride must NOT override item.navigation_path.
        navigationPath: "/kraut-control/tent-devices",
      },
      {
        entity: "",
        severity: "info",
        icon: "mdi:alert-outline",
        title: "Custom notice",
        detail: "",
      },
    ]);
  });

  it("merges telemetry carbon filter without mutation aliasing and sorts unknown severities safely", () => {
    const infoAlert: ResolvedStatusAlert = {
      entity: "binary_sensor.info",
      severity: "info",
      icon: "mdi:information-outline",
      title: "Info",
      detail: "",
    };
    const weirdSeverityAlert: ResolvedStatusAlert = {
      entity: "binary_sensor.weird",
      severity: "toString" as StatusAlertSeverity,
      icon: "mdi:alert-outline",
      title: "Weird",
      detail: "",
    };
    const errorAlert: ResolvedStatusAlert = {
      entity: "binary_sensor.err",
      kind: "device_fault",
      severity: "error",
      icon: "mdi:alert-circle-outline",
      title: "Fault",
      detail: "Offline",
    };
    const entityAkf: ResolvedStatusAlert = {
      entity: "sensor.akf",
      kind: "carbon_filter_replace",
      severity: "warning",
      icon: "mdi:air-filter",
      title: EN.alert_carbon_filter_replace,
      detail: "",
    };

    const source = [weirdSeverityAlert, infoAlert, errorAlert, entityAkf];

    // Without telemetry alert: returns sorted detached copies (unknown severity ranks last).
    const noTelemetry = mergeTelemetryCarbonFilterAlert(source, null, EN);
    expect(noTelemetry.map((a) => a.entity)).toEqual([
      "binary_sensor.err",
      "sensor.akf",
      "binary_sensor.info",
      "binary_sensor.weird",
    ]);
    noTelemetry[0].title = "Mutated";
    expect(errorAlert.title).toBe("Fault");

    // Non-array entityAlerts degrades cleanly.
    expect(
      mergeTelemetryCarbonFilterAlert(null as unknown as ResolvedStatusAlert[], null, EN),
    ).toEqual([]);

    // With telemetry alert: replaces entity AKF, normalizes severity, sanitizes paths, and falls back to journalPath.
    const telemetryAkf: StatusCarbonFilterAlert = {
      wear_hours: 7900,
      max_hours: 8000,
      wear_pct: 98.7,
      status: "replace",
      severity: "invalid_sev" as "warning",
      detail: "  7,900 / 8,000 h (98%)  ",
      entity_id: "  sensor.akf_wear  ",
      navigation_path: "javascript:alert(1)",
    };
    const merged = mergeTelemetryCarbonFilterAlert(
      source,
      telemetryAkf,
      EN,
      "  /kraut-control/tent-journal  ",
    );
    const akfRow = merged.find((a) => a.kind === "carbon_filter_replace");
    expect(akfRow).toEqual({
      entity: "sensor.akf_wear",
      kind: "carbon_filter_replace",
      severity: "warning",
      icon: "mdi:air-filter",
      title: EN.alert_carbon_filter_replace,
      detail: "7,900 / 8,000 h (98%)",
      navigationPath: "/kraut-control/tent-journal",
    });

    // Non-string entity_id/detail and unsafe fallback path produce clean minimal row.
    const minimalMerged = mergeTelemetryCarbonFilterAlert(
      [],
      {
        wear_hours: 8100,
        max_hours: 8000,
        wear_pct: 101,
        status: "replace",
        severity: "error",
        detail: null as unknown as string,
        entity_id: null,
        navigation_path: null,
      },
      DE,
      "//evil.example",
    );
    expect(minimalMerged).toEqual([
      {
        entity: "",
        kind: "carbon_filter_replace",
        severity: "error",
        icon: "mdi:air-filter",
        title: DE.alert_carbon_filter_replace,
        detail: "",
      },
    ]);
  });
});

describe("resolveActionHintTarget validates hint codes and sanitizes target paths", () => {
  it("trims codes, rejects bare prefixes and unsafe paths, and returns null for local hints", () => {
    const paths = {
      journalPath: " /kraut-control/tent-journal ",
      lungRoomPath: "/kraut-control/lung-rooms",
      devicesPath: "/kraut-control/tent-devices",
    };

    expect(resolveActionHintTarget("  check_filter  ", paths, DE)).toEqual({
      kind: "akf",
      path: "/kraut-control/tent-journal",
      title: DE.open_journal,
    });
    expect(resolveActionHintTarget("open_window_", paths, EN)).toBeNull();
    expect(resolveActionHintTarget("water_manually", paths, EN)).toBeNull();
    expect(resolveActionHintTarget("open_tent_door_brief", paths, EN)).toBeNull();
    // Without settingsPath (non-admin or omitted), prepare_heat_wave returns null.
    expect(resolveActionHintTarget("prepare_heat_wave", paths, EN)).toBeNull();
    expect(resolveActionHintTarget("  prepare_heat_wave  ", paths, DE)).toBeNull();
    // With valid admin settingsPath, prepare_heat_wave routes to lights_on_shift settings handoff.
    expect(
      resolveActionHintTarget(
        "prepare_heat_wave",
        { ...paths, settingsPath: " /kraut-control/settings " },
        EN,
      ),
    ).toEqual({
      kind: "lights_on_shift",
      path: "/kraut-control/settings",
      title: EN.open_settings,
    });
    expect(
      resolveActionHintTarget(
        "  prepare_heat_wave  ",
        { ...paths, settingsPath: "/kraut-control/settings" },
        DE,
      ),
    ).toEqual({
      kind: "lights_on_shift",
      path: "/kraut-control/settings",
      title: DE.open_settings,
    });
    expect(
      resolveActionHintTarget("prepare_heat_wave", { settingsPath: "javascript:alert(1)" }, EN),
    ).toBeNull();
    expect(resolveActionHintTarget(null as unknown as string, paths, EN)).toBeNull();

    // Unsafe or missing target paths return null instead of rendering dead navigation chips.
    expect(
      resolveActionHintTarget("check_filter", { journalPath: "javascript:alert(1)" }, EN),
    ).toBeNull();
    expect(
      resolveActionHintTarget("open_window_cool", { lungRoomPath: "//evil.example" }, EN),
    ).toBeNull();
    expect(resolveActionHintTarget("raise_light", { devicesPath: "bad path" }, EN)).toBeNull();
  });

  it("blocks Resume Autopilot on all P0 emergency_* states even when pauses or exclusions are active", () => {
    for (const p0State of [
      "emergency_fire_shutdown",
      "emergency_thermal_cutoff",
      "emergency_leak_lockout",
    ]) {
      expect(
        shouldShowResumeAction(
          {
            state: p0State,
            attributes: {
              maintenance_pause_active: true,
              manual_override_active: true,
              inspection_light_active: true,
              excluded_actuators_count: 3,
            },
          },
          "button.tent_resume",
        ),
      ).toBe(false);
    }
  });
});

describe("collectActiveTimers clock skew, non-finite inputs, ISO validation, and prototype safety", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");

  it("rejects non-finite nowMs, overflow deltas, bare numeric states, and prototype entity keys", () => {
    const states: Record<string, HassEntityState> = {
      "sensor.maint": { state: "2026-12-18T12:10:00Z" },
      "sensor.numeric": { state: "42" },
      "sensor.year_only": { state: "3000" },
      "sensor.bad_iso": { state: "2026-99-99T12:00:00Z" },
      "sensor.foo_num": { state: "tent 2050" },
      "sensor.exact_now": { state: "2026-12-18T12:00:00Z" },
      "sensor.past": { state: "2026-12-18T11:59:59Z" },
    };

    expect(
      collectActiveTimers(
        { maintenance_pause_ends_entity: "sensor.maint" },
        undefined,
        states,
        Number.NaN,
        EN,
      ),
    ).toEqual([]);
    expect(
      collectActiveTimers(
        { maintenance_pause_ends_entity: "sensor.maint" },
        undefined,
        states,
        Number.POSITIVE_INFINITY,
        EN,
      ),
    ).toEqual([]);
    expect(
      collectActiveTimers(
        { maintenance_pause_ends_entity: "sensor.maint" },
        undefined,
        states,
        Number.NEGATIVE_INFINITY,
        EN,
      ),
    ).toEqual([]);
    // Blank countdown label template skips emitting an empty timer chip.
    expect(
      collectActiveTimers(
        { maintenance_pause_ends_entity: "sensor.maint" },
        undefined,
        { "sensor.maint": { state: "2026-12-18T12:00:30Z" } },
        now,
        { ...EN, less_than_minute: "" },
      ),
    ).toEqual([]);

    // Non-ISO numeric / malformed / elapsed timestamps must NEVER produce countdown timers.
    for (const eid of [
      "sensor.numeric",
      "sensor.year_only",
      "sensor.bad_iso",
      "sensor.foo_num",
      "sensor.exact_now",
      "sensor.past",
      "toString",
      "constructor",
      "   ",
    ]) {
      expect(
        collectActiveTimers(
          { maintenance_pause_ends_entity: eid, manual_hold_ends_entity: eid },
          undefined,
          states,
          now,
          EN,
        ),
      ).toEqual([]);
    }

    // Missing config or non-string inspection timestamp degrades safely.
    expect(
      collectActiveTimers(
        undefined as unknown as StatusTimerConfig,
        { state: "inspection_light", attributes: { inspection_light_ends_at: 12345 } },
        states,
        now,
        EN,
      ),
    ).toEqual([]);
  });

  it("handles timezone offsets, fractional seconds, <1 min boundaries, and trims entity IDs", () => {
    const timers = collectActiveTimers(
      {
        maintenance_pause_ends_entity: "  sensor.maint  ",
        manual_hold_ends_entity: "  sensor.hold  ",
      },
      {
        state: "inspection_light",
        attributes: {
          inspection_light_ends_at: " 2026-12-18T14:00:30.500+02:00 ",
        },
      },
      {
        "sensor.maint": { state: "2026-12-18 12:00:01Z" },
        "sensor.hold": { state: "2026-12-18T13:01:00+00:00" },
      },
      now,
      DE,
    );

    expect(timers.map((t) => [t.kind, t.entity, t.remainingLabel])).toEqual([
      ["maintenance_pause", "sensor.maint", "< 1\u00a0Min."],
      ["manual_hold", "sensor.hold", "noch 1\u00a0Std. 1\u00a0Min."],
      ["inspection_light", undefined, "< 1\u00a0Min."],
    ]);
  });
});

describe("resolveAlertTooltip, stability helpers, and Lung Room helpers", () => {
  it("returns open_details when navigationPath is blank or unsafe", () => {
    const base: ResolvedStatusAlert = {
      entity: "binary_sensor.mold",
      kind: "lung_room_mold_risk",
      severity: "error",
      icon: "mdi:home-alert-outline",
      title: "Mold",
      detail: "",
    };
    expect(resolveAlertTooltip({ ...base, navigationPath: "   " }, EN)).toBe(EN.open_details);
    expect(resolveAlertTooltip({ ...base, navigationPath: "javascript:alert(1)" }, DE)).toBe(
      DE.open_details,
    );
    expect(resolveAlertTooltip({ ...base, navigationPath: "/kraut-control/lung-rooms" }, DE)).toBe(
      DE.open_lung_rooms,
    );
  });

  it("guards stability icons, prototype factor keys, and $ replacement patterns", () => {
    expect(resolveStabilityIcon(null)).toBe("mdi:minus-circle-outline");
    expect(resolveStabilityIcon(undefined)).toBe("mdi:minus-circle-outline");

    expect(resolveStabilityTooltip(null, EN, "good")).toBe(EN.stability_tooltip_optimal);
    expect(resolveStabilityTooltip("   " as RunLimitingFactor, EN, "warn")).toBe(
      EN.stability_tooltip_recovering,
    );
    expect(resolveStabilityTooltip("optimal", DE, "poor")).toBe(DE.stability_tooltip_recovering);

    // Prototype factor names and literal $&/$1 tokens must not leak or expand.
    expect(resolveStabilityTooltip("toString" as RunLimitingFactor, EN)).toBe(
      "Currently limited by: toString",
    );
    expect(resolveStabilityTooltip("custom_$&_$1" as RunLimitingFactor, EN)).toBe(
      "Currently limited by: custom_$&_$1",
    );

    // Non-string own factor label falls back to raw factor string.
    const badLabels = {
      ...EN,
      factor_vpd: null as unknown as string,
    } as StatusLocaleStrings;
    expect(resolveStabilityTooltip("vpd", badLabels)).toBe("Currently limited by: vpd");

    // Trimmed sensor_unavailable overrides a good EMA level to error.
    expect(
      resolveStatusStabilityPresentation(
        "good" as RunStabilityLevel,
        " sensor_unavailable " as RunLimitingFactor,
        DE,
      ),
    ).toEqual({
      tone: "error",
      icon: "mdi:alert-octagon",
      tooltip: "Aktuell begrenzt durch: Sensor offline",
    });

    // Null/undefined limiting factor falls back to level-based optimal/recovering copy.
    expect(resolveStatusStabilityPresentation("good", undefined, EN)).toEqual({
      tone: "ok",
      icon: "mdi:check-circle",
      tooltip: EN.stability_tooltip_optimal,
    });
  });

  it("formats Lung Room summaries cleanly across DE-NBSP, -0, halfway rounding, and extreme values", () => {
    const makeRoom = (overrides: Partial<StatusLungRoomContext>): StatusLungRoomContext => ({
      room_name: "Basement",
      temp_c: null,
      rh_pct: null,
      moisture_delta_g_m3: null,
      ...overrides,
    });

    // Non-finite values are omitted cleanly.
    expect(
      formatLungRoomSummary(
        makeRoom({
          temp_c: Number.NaN,
          rh_pct: Number.POSITIVE_INFINITY,
          moisture_delta_g_m3: Number.NEGATIVE_INFINITY,
        }),
        "en",
      ),
    ).toBe("");

    // -0 and sub-0.05 negative deltas drop minus signs; -0.05 rounds symmetrically with +0.05.
    expect(
      formatLungRoomSummary(makeRoom({ temp_c: -0, rh_pct: -0, moisture_delta_g_m3: -0.04 }), "de"),
    ).toBe("0,0\u00a0°C · 0,0\u00a0% · Δ 0,0\u00a0g/m³");
    expect(formatLungRoomSummary(makeRoom({ moisture_delta_g_m3: 0.05 }), "en")).toBe(
      "Δ +0.1 g/m³",
    );
    expect(formatLungRoomSummary(makeRoom({ moisture_delta_g_m3: -0.05 }), "en")).toBe(
      "Δ −0.1 g/m³",
    );
    expect(formatLungRoomSummary(makeRoom({ moisture_delta_g_m3: 0.04 }), "de")).toBe(
      "Δ 0,0\u00a0g/m³",
    );
    // Extreme finite value does not overflow x * 10 into "Δ +— g/m³".
    expect(formatLungRoomSummary(makeRoom({ moisture_delta_g_m3: 1e308 }), "en")).toBe(
      "Δ +1e+308 g/m³",
    );
    // Nullish lang defaults cleanly to English spacing.
    expect(formatLungRoomSummary(makeRoom({ temp_c: 21.5, rh_pct: 50 }), undefined)).toBe(
      "21.5 °C · 50.0%",
    );

    // Non-boolean feasibility values do not falsely trigger hints.
    expect(
      resolveLungRoomFeasibilityHint(
        makeRoom({
          cooling_feasible: "true" as unknown as boolean,
          drying_feasible: 1 as unknown as boolean,
        }),
        EN,
      ),
    ).toBe("");
  });
});

describe("actuator chip classification, labels, tooltips, and telemetry visibility", () => {
  it("maintains strict precedence across unavailable, conflict, hold, capacity, and limit states", () => {
    const unavailOn = makeStatusActuatorChip({
      is_unavailable: true,
      actual_is_on: true,
      at_capacity: true,
      is_limited: true,
    });
    expect(resolveActuatorChipTone(unavailOn)).toBe("error");
    expect(resolveActuatorChipStatusTag(unavailOn, EN)).toBe(EN.actuator_unavailable);
    expect(resolveActuatorChipStatusIcon(unavailOn)).toBe("mdi:alert-circle-outline");

    const stateUnavail = makeStatusActuatorChip({
      is_unavailable: false,
      control_state: "unavailable",
    });
    expect(resolveActuatorChipTone(stateUnavail)).toBe("error");
    expect(resolveActuatorChipStatusTag(stateUnavail, DE)).toBe(DE.actuator_unavailable);
    expect(resolveActuatorChipStatusIcon(stateUnavail)).toBe("mdi:alert-circle-outline");

    const conflict = makeStatusActuatorChip({ control_state: "mode_conflict" });
    expect(resolveActuatorChipTone(conflict)).toBe("error");
    expect(resolveActuatorChipStatusTag(conflict, DE)).toBe(DE.actuator_mode_conflict);
    expect(resolveActuatorChipStatusIcon(conflict)).toBe("mdi:alert-circle-outline");

    const safetyCapped = makeStatusActuatorChip({
      safety_purge_capped: true,
      is_limited: false,
    });
    expect(resolveActuatorChipTone(safetyCapped)).toBe("warn");
    expect(resolveActuatorChipStatusTag(safetyCapped, EN)).toBe(EN.actuator_limited);
    expect(resolveActuatorChipStatusIcon(safetyCapped)).toBe("mdi:alert-outline");

    const userLimited = makeStatusActuatorChip({
      is_limited: true,
      safety_purge_capped: false,
      at_capacity: false,
    });
    expect(resolveActuatorChipTone(userLimited)).toBe("info");
    expect(resolveActuatorChipStatusTag(userLimited, DE)).toBe(DE.actuator_limited);
    expect(resolveActuatorChipStatusIcon(userLimited)).toBe("mdi:tune-variant");

    const atCap = makeStatusActuatorChip({ at_capacity: true });
    expect(resolveActuatorChipStatusIcon(atCap)).toBe("mdi:alert-outline");

    const nominal = makeStatusActuatorChip({ actual_is_on: false });
    expect(resolveActuatorChipTone(nominal)).toBe("idle");
    expect(resolveActuatorChipStatusTag(nominal, EN)).toBe("");
    expect(resolveActuatorChipStatusIcon(nominal)).toBeNull();
  });

  it("handles blank labels, NaN role counts, whitespace reasons, and DE dash separators", () => {
    const counts = new Map<string, number>([
      ["circulation_fan", 2],
      ["exhaust_fan", Number.NaN],
    ]);

    expect(
      resolveActuatorChipLabel(
        makeStatusActuatorChip({ role: "circulation_fan", role_label: "Circ", name: "  Top Fan " }),
        counts,
      ),
    ).toBe("Top Fan");
    expect(
      resolveActuatorChipLabel(
        makeStatusActuatorChip({ role: "circulation_fan", role_label: "  Circ ", name: "   " }),
        counts,
      ),
    ).toBe("Circ");
    expect(
      resolveActuatorChipLabel(
        makeStatusActuatorChip({ role: "exhaust_fan", role_label: "   ", name: "Main Exhaust" }),
        counts,
      ),
    ).toBe("Main Exhaust");
    expect(
      resolveActuatorChipLabel(
        makeStatusActuatorChip({ role: "  heater ", role_label: " ", name: " " }),
        new Map(),
      ),
    ).toBe("heater");

    // Whitespace-only reason_label omits separator dash cleanly.
    expect(
      resolveActuatorChipTooltip(
        makeStatusActuatorChip({ name: "  Abluft  ", reason_label: "   " }),
        DE,
        "de",
      ),
    ).toBe("Abluft");
    // German tooltip uses DIN 5008 en-dash separator (` – `).
    expect(
      resolveActuatorChipTooltip(
        makeStatusActuatorChip({ name: "Abluft", reason_label: "VPD-Regelung" }),
        DE,
        "de",
      ),
    ).toBe("Abluft – VPD-Regelung");
    // Blank name falls back to role_label, and blank both with reason omits leading dash.
    expect(
      resolveActuatorChipTooltip(
        makeStatusActuatorChip({ name: "   ", role_label: "Exhaust", reason_label: "Cooling" }),
        EN,
        "en",
      ),
    ).toBe("Exhaust — Cooling");
    expect(
      resolveActuatorChipTooltip(
        makeStatusActuatorChip({ name: "", role_label: "", reason_label: "Cooling" }),
        EN,
        "en",
      ),
    ).toBe("Cooling");
    // Blank base with active statusTag returns bare tag without empty parentheses.
    expect(
      resolveActuatorChipTooltip(
        makeStatusActuatorChip({
          name: "",
          role_label: "",
          reason_label: undefined,
          is_unavailable: true,
        }),
        EN,
        null,
      ),
    ).toBe(EN.actuator_unavailable);
  });

  it("ignores NaN/Infinity telemetry numbers and deduplicates door_open during paused_door_open", () => {
    const emptyBase: StatusTelemetryPayload = { found: true, language: "en", actuators: [] };

    expect(hasTelemetryContent(undefined)).toBe(false);
    expect(
      hasTelemetryContent({
        ...emptyBase,
        stability_current_pct: Number.NaN,
        co2_ppm: Number.POSITIVE_INFINITY,
        live_power_w: Number.NEGATIVE_INFINITY,
      }),
    ).toBe(false);

    // Zero / -0 readings are valid finite measurements and remain visible.
    expect(hasTelemetryContent({ ...emptyBase, stability_current_pct: 0 })).toBe(true);
    expect(hasTelemetryContent({ ...emptyBase, co2_ppm: -0 })).toBe(true);
    expect(hasTelemetryContent({ ...emptyBase, live_power_w: 0 })).toBe(true);
    expect(hasTelemetryContent({ ...emptyBase, co2_unavailable: true })).toBe(true);
    expect(hasTelemetryContent({ ...emptyBase, live_power_unavailable: true })).toBe(true);
    expect(hasTelemetryContent({ ...emptyBase, quiet_hours_active: true })).toBe(true);
    expect(
      hasTelemetryContent({
        ...emptyBase,
        lung_room: { room_name: "Room", temp_c: null, rh_pct: null, moisture_delta_g_m3: null },
      }),
    ).toBe(true);

    // door_open is suppressed when Tier 2 already reports paused_door_open.
    expect(hasTelemetryContent({ ...emptyBase, door_open: true })).toBe(true);
    expect(hasTelemetryContent({ ...emptyBase, door_open: true }, "optimal")).toBe(true);
    expect(hasTelemetryContent({ ...emptyBase, door_open: true }, "paused_door_open")).toBe(false);
  });
});
