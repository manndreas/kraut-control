import { describe, expect, it } from "vitest";
import {
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  groupActuatorDevices,
  quantizeSensorState,
  resolveDeviceEntityId,
  roleAccentColor,
  shouldShowPriorityBadge,
  stripActuatorRolePrefix,
} from "../src/cards/actuators/helpers.ts";
import type { ActuatorOverviewDevice } from "../src/types.ts";
import { makeActuatorDevice } from "./fixtures/payloads.ts";

function makeDevice(overrides: Partial<ActuatorOverviewDevice> = {}): ActuatorOverviewDevice {
  return makeActuatorDevice({
    actuator_id: "fan.exhaust_1",
    name: "Exhaust Fan",
    scope_label: "Tent",
    role_label: "Exhaust Fan",
    target_hint: null,
    reason_key: "vpd_high",
    reason_label: "High VPD",
    control_state_label: "Active",
    power_w: 18,
    ...overrides,
  });
}

describe("actuators/helpers", () => {
  const remainingNow = Date.parse("2026-06-14T12:00:00.000Z");

  it.each([
    [null, "en", undefined, null],
    ["not-an-iso", "en", undefined, null],
    ["2026-06-14T11:55:00.000Z", "en", undefined, null],
    ["2026-06-14T12:00:00.000Z", "en", undefined, null],
    ["2026-06-14T12:00:30.000Z", "en", undefined, "1 min"],
    ["2026-06-14T12:00:30.000Z", "en", "< 1 min", "< 1 min"],
    ["2026-06-14T12:18:00.000Z", "en", undefined, "18 min"],
    ["2026-06-14T14:00:00.000Z", "en", undefined, "2 h"],
    ["2026-06-14T13:42:00.000Z", "en", undefined, "1 h 42 min"],
    ["2026-06-16T12:00:00.000Z", "en", undefined, "2 d"],
    ["2026-06-15T14:00:00.000Z", "en", undefined, "1 d 2 h"],
    ["2026-06-14T12:25:00.000Z", "de", undefined, "25\u00a0Min."],
    ["2026-06-14T14:00:00.000Z", "de", undefined, "2\u00a0Std."],
    ["2026-06-14T13:42:00.000Z", "de", undefined, "1\u00a0Std. 42\u00a0Min."],
    ["2026-06-15T15:00:00.000Z", "de", undefined, "1\u00a0T. 3\u00a0Std."],
    ["2026-06-15T12:00:00.000Z", "de", undefined, "1\u00a0T."],
    ["2026-06-14T12:00:30.000Z", "de", "< 1\u00a0Min.", "< 1\u00a0Min."],
  ] as const)(
    "formats remaining duration (%s, lang=%s, subMin=%s) -> %s",
    (iso, lang, subMin, expected) => {
      expect(formatRemainingUntil(iso, remainingNow, lang, subMin)).toBe(expected);
    },
  );

  it.each([
    ["grow_light", "#f59e0b"],
    ["exhaust_fan", "#06b6d4"],
    ["circulation_fan", "#06b6d4"],
    ["room_ventilation", "#06b6d4"],
    ["humidifier", "#3b82f6"],
    ["dehumidifier", "#3b82f6"],
    ["irrigation_valve", "#3b82f6"],
    ["heater", "#f97316"],
    ["cooler", "#38bdf8"],
    ["shading_cover", "#6366f1"],
    ["custom_other", "var(--primary-color, #03a9f4)"],
  ] as const)("maps actuator role %s to accent color %s", (role, expected) => {
    expect(roleAccentColor(role)).toBe(expected);
  });

  it.each([
    [
      "unavailable suppresses target and hint",
      {
        is_unavailable: true,
        actual_label: "Unavailable",
        target_label: "80%",
        target_hint: "Ramp",
      },
      {
        primary: "Unavailable",
        target: null,
        hint: null,
        diverging: false,
        divergenceKind: "none",
      },
    ],
    [
      "ramping divergence when active and unconverged",
      {
        actual_label: "40%",
        target_label: "80%",
        is_converged: false,
        target_hint: "Cooling",
      },
      {
        primary: "40%",
        target: "80%",
        hint: "Cooling",
        diverging: true,
        divergenceKind: "ramping",
      },
    ],
    [
      "held divergence on manual_hold",
      {
        actual_label: "20%",
        target_label: "50%",
        is_converged: false,
        control_state: "manual_hold" as const,
      },
      { primary: "20%", target: "50%", hint: null, diverging: true, divergenceKind: "held" },
    ],
    [
      "fault divergence on mode_conflict",
      {
        actual_label: "20%",
        target_label: "50%",
        is_converged: false,
        control_state: "mode_conflict" as const,
      },
      { primary: "20%", target: "50%", hint: null, diverging: true, divergenceKind: "fault" },
    ],
    [
      "implicit divergence when is_converged is omitted",
      {
        actual_label: "Off",
        target_label: "On",
        is_converged: undefined,
        target_hint: undefined,
      },
      { primary: "Off", target: "On", hint: null, diverging: true, divergenceKind: "ramping" },
    ],
    [
      "implicit convergence when labels match",
      {
        actual_is_on: true,
        actual_label: "60%",
        target_label: "60%",
        is_converged: undefined,
        target_hint: "Steady",
      },
      { primary: "60%", target: null, hint: "Steady", diverging: false, divergenceKind: "none" },
    ],
    [
      "implicit convergence when target is placeholder dash",
      {
        actual_is_on: true,
        actual_label: "On",
        target_label: "—",
        is_converged: undefined,
        target_hint: undefined,
      },
      { primary: "On", target: null, hint: null, diverging: false, divergenceKind: "none" },
    ],
    [
      "off & converged suppresses target_hint",
      {
        actual_is_on: false,
        has_command: false,
        actual_label: "Off",
        target_label: "Off",
        target_hint: "Should hide when off",
      },
      { primary: "Off", target: null, hint: null, diverging: false, divergenceKind: "none" },
    ],
  ])("formatDeviceStatusDisplay: %s", (_label, overrides, expected) => {
    expect(formatDeviceStatusDisplay(makeDevice(overrides))).toEqual(expected);
  });

  it("groups devices by scope and role with shared reason/priority detection", () => {
    expect(groupActuatorDevices([])).toEqual([]);

    const singleScope = groupActuatorDevices([
      makeDevice({
        actuator_id: "fan.circ_1",
        role: "circulation_fan",
        role_label: "Circulation",
        reason_label: "Airflow",
        priority: "P3",
      }),
      makeDevice({
        actuator_id: "fan.circ_2",
        role: "circulation_fan",
        role_label: "Circulation",
        reason_label: "Airflow",
        priority: "P3",
      }),
      makeDevice({
        actuator_id: "light.main",
        role: "grow_light",
        role_label: "Grow Light",
      }),
    ]);

    expect(singleScope).toHaveLength(1);
    expect(singleScope[0].showHeading).toBe(false);
    expect(singleScope[0].items).toHaveLength(2);
    expect(singleScope[0].items[0]).toMatchObject({
      kind: "group",
      role: "circulation_fan",
      roleLabel: "Circulation",
      sharedReason: "Airflow",
      sharedPriority: "P3",
    });
    expect(singleScope[0].items[1].kind).toBe("single");

    // Multi-scope enables headings; empty scope/role fall back to "tent"/role; mixed reasons clear
    const multiScope = groupActuatorDevices([
      makeDevice({
        actuator_id: "switch.a",
        scope: "" as ActuatorOverviewDevice["scope"],
        scope_label: "",
        role: "",
        role_label: "",
      }),
      makeDevice({
        actuator_id: "fan.lr_1",
        scope: "lung_room",
        scope_label: "Lung Room",
        role: "dehumidifier",
        role_label: "",
        reason_label: "RH high",
        priority: "P1",
      }),
      makeDevice({
        actuator_id: "fan.lr_2",
        scope: "lung_room",
        scope_label: "Lung Room",
        role: "dehumidifier",
        role_label: "",
        reason_label: "Standby",
        priority: "P4",
      }),
    ]);

    expect(multiScope).toHaveLength(2);
    expect(multiScope[0].showHeading).toBe(true);
    expect(multiScope[0].scope).toBe("tent");
    expect(multiScope[0].scopeLabel).toBe("tent");
    expect(multiScope[1].scope).toBe("lung_room");
    expect(multiScope[1].items[0]).toMatchObject({
      kind: "group",
      role: "dehumidifier",
      roleLabel: "dehumidifier",
      sharedReason: null,
      sharedPriority: null,
    });
  });

  it("suppresses alarming priority badges for idle off devices while keeping active guards", () => {
    // Inactive humidifier sitting idle should not flash red P1 from global arbiter
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: false,
          priority: "P1",
          reason_key: "idle",
          control_state: "active",
        }),
      ),
    ).toBe(false);
    // Active device keeps its P1 badge
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: true,
          target_turn_on: true,
          priority: "P1",
          reason_key: "mold_guard_purge",
          control_state: "active",
        }),
      ),
    ).toBe(true);
    // Off device held off by an explicit safety guard keeps its P0/P1 badge
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: false,
          priority: "P0",
          reason_key: "emergency_thermal_cutoff",
          control_state: "active",
        }),
      ),
    ).toBe(true);
    // Excluded/faulted/manual-hold device keeps badge
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: false,
          priority: "P2",
          reason_key: "idle",
          excluded: true,
        }),
      ),
    ).toBe(true);
    // Null priority never renders a badge
    expect(shouldShowPriorityBadge(makeDevice({ priority: null }))).toBe(false);
    // Backend idle/calm reasons (pulse_complete, target_vwc_reached, shading_open, :detail suffixes)
    for (const reason of [
      "pulse_complete",
      "target_vwc_reached",
      "shading_open",
      "advisor_observing",
      "idle:band_ok",
      "standby:night",
    ]) {
      expect(
        shouldShowPriorityBadge(
          makeDevice({
            actual_is_on: false,
            target_turn_on: false,
            priority: "P1",
            reason_key: reason,
            control_state: "active",
          }),
        ),
      ).toBe(false);
    }
  });

  it("strips role prefixes, resolves entity IDs, quantizes sensor states, and handles advisory/multi-zone states", () => {
    expect(stripActuatorRolePrefix("cooler:climate.tent_ac")).toBe("climate.tent_ac");
    expect(stripActuatorRolePrefix("fan.exhaust_1")).toBe("fan.exhaust_1");
    expect(stripActuatorRolePrefix("invalid:nodot")).toBe("invalid:nodot");

    expect(
      resolveDeviceEntityId(
        makeDevice({ actuator_id: "cooler:climate.tent_ac", entity_id: undefined }),
      ),
    ).toBe("climate.tent_ac");
    expect(
      resolveDeviceEntityId(
        makeDevice({ actuator_id: "cooler:climate.tent_ac", entity_id: "climate.tent_ac" }),
      ),
    ).toBe("climate.tent_ac");

    expect(quantizeSensorState("24.14", "temp")).toBe("24.1");
    expect(quantizeSensorState("24.16", "temp")).toBe("24.2");
    expect(quantizeSensorState("54.4", "rh")).toBe("54");
    expect(quantizeSensorState("54.6", "rh")).toBe("55");
    expect(quantizeSensorState("unavailable", "temp")).toBe("unavailable");
    expect(quantizeSensorState(undefined, "rh")).toBe("");

    // Advisor and standby divergence renders as advisory rather than active ramping
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_label: "20%",
          target_label: "60%",
          is_converged: false,
          control_state: "advisor",
        }),
      ),
    ).toMatchObject({ diverging: true, divergenceKind: "advisory" });
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_label: "On",
          target_label: "Off",
          is_converged: false,
          control_state: "standby",
        }),
      ),
    ).toMatchObject({ diverging: true, divergenceKind: "advisory" });
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          is_unavailable: false,
          control_state: "unavailable",
          actual_label: "Unavailable",
          target_label: "On",
        }),
      ),
    ).toMatchObject({ diverging: false, divergenceKind: "none" });

    // Distinct irrigation zones keep their own headings instead of collapsing under Zone 1
    const multiIrr = groupActuatorDevices([
      makeDevice({
        actuator_id: "switch.pump_1",
        scope: "irrigation",
        scope_label: "Mother Zone",
        role: "irrigation_valve",
        role_label: "Irrigation",
      }),
      makeDevice({
        actuator_id: "switch.pump_2",
        scope: "irrigation",
        scope_label: "Seedling Zone",
        role: "irrigation_valve",
        role_label: "Irrigation",
      }),
    ]);
    expect(multiIrr).toHaveLength(2);
    expect(multiIrr[0].showHeading).toBe(true);
    expect(multiIrr[0].scope).toBe("irrigation");
    expect(multiIrr[0].scopeLabel).toBe("Mother Zone");
    expect(multiIrr[1].scope).toBe("irrigation");
    expect(multiIrr[1].scopeLabel).toBe("Seedling Zone");
  });
});
