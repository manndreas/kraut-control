import { describe, expect, it } from "vitest";
import {
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  groupActuatorDevices,
  isFaultDevice,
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
    ["2026-06-14T12:01:00.000Z", "en", "< 1 min", "1 min"],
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
      "unavailable flag suppresses target and hint",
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
      "unavailable control_state suppresses target and hint",
      {
        is_unavailable: false,
        control_state: "unavailable" as const,
        actual_label: "Unavailable",
        target_label: "On",
        target_hint: "Cooling",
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
      "held divergence when excluded flag is set",
      {
        actual_label: "20%",
        target_label: "50%",
        is_converged: false,
        excluded: true,
        control_state: "active" as const,
      },
      { primary: "20%", target: "50%", hint: null, diverging: true, divergenceKind: "held" },
    ],
    [
      "advisory divergence on advisor control_state",
      {
        actual_label: "20%",
        target_label: "60%",
        is_converged: false,
        control_state: "advisor" as const,
      },
      { primary: "20%", target: "60%", hint: null, diverging: true, divergenceKind: "advisory" },
    ],
    [
      "advisory divergence on standby control_state",
      {
        actual_label: "On",
        target_label: "Off",
        is_converged: false,
        control_state: "standby" as const,
      },
      { primary: "On", target: "Off", hint: null, diverging: true, divergenceKind: "advisory" },
    ],
    [
      "fault divergence on mode_conflict takes precedence over excluded",
      {
        actual_label: "20%",
        target_label: "50%",
        is_converged: false,
        excluded: true,
        control_state: "mode_conflict" as const,
      },
      { primary: "20%", target: "50%", hint: null, diverging: true, divergenceKind: "fault" },
    ],
    [
      "has_command=false suppresses differing target while keeping active hint",
      {
        actual_is_on: true,
        has_command: false,
        actual_label: "40%",
        target_label: "80%",
        is_converged: false,
        target_hint: "Monitor",
      },
      { primary: "40%", target: null, hint: "Monitor", diverging: false, divergenceKind: "none" },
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

  it("classifies unavailable and mode_conflict devices as faults and normal states as non-faults", () => {
    expect(isFaultDevice(makeDevice({ is_unavailable: true, control_state: "active" }))).toBe(true);
    expect(isFaultDevice(makeDevice({ is_unavailable: false, control_state: "unavailable" }))).toBe(
      true,
    );
    expect(
      isFaultDevice(makeDevice({ is_unavailable: false, control_state: "mode_conflict" })),
    ).toBe(true);

    for (const controlState of [
      "active",
      "excluded",
      "manual_hold",
      "advisor",
      "standby",
    ] as const) {
      expect(
        isFaultDevice(makeDevice({ is_unavailable: false, control_state: controlState })),
      ).toBe(false);
    }
  });

  it("groups devices by scope and role with shared reason/priority detection", () => {
    expect(groupActuatorDevices([])).toEqual([]);

    const circ1 = makeDevice({
      actuator_id: "fan.circ_1",
      role: "circulation_fan",
      role_label: "Circulation",
      icon: "mdi:fan",
      reason_label: "Airflow",
      priority: "P3",
    });
    const circ2 = makeDevice({
      actuator_id: "fan.circ_2",
      role: "circulation_fan",
      role_label: "Circulation",
      icon: "mdi:fan",
      reason_label: "Airflow",
      priority: "P3",
    });
    const lightMain = makeDevice({
      actuator_id: "light.main",
      role: "grow_light",
      role_label: "Grow Light",
    });

    const singleScope = groupActuatorDevices([circ1, circ2, lightMain]);
    expect(singleScope).toEqual([
      {
        scope: "tent",
        scopeLabel: "Tent",
        showHeading: false,
        items: [
          {
            kind: "group",
            role: "circulation_fan",
            roleLabel: "Circulation",
            icon: "mdi:fan",
            devices: [circ1, circ2],
            sharedReason: "Airflow",
            sharedPriority: "P3",
          },
          {
            kind: "single",
            device: lightMain,
          },
        ],
      },
    ]);

    // Multi-scope enables headings; empty scope/role fall back to "tent"/actuator_id; mixed reasons clear
    const blankA = makeDevice({
      actuator_id: "switch.a",
      scope: "" as ActuatorOverviewDevice["scope"],
      scope_label: "",
      role: "",
      role_label: "",
    });
    const blankB = makeDevice({
      actuator_id: "switch.b",
      scope: "" as ActuatorOverviewDevice["scope"],
      scope_label: "",
      role: "",
      role_label: "",
    });
    const lr1 = makeDevice({
      actuator_id: "fan.lr_1",
      scope: "lung_room",
      scope_label: "Lung Room",
      role: "dehumidifier",
      role_label: "",
      icon: "mdi:air-humidifier-off",
      reason_label: "RH high",
      priority: "P1",
    });
    const lr2 = makeDevice({
      actuator_id: "fan.lr_2",
      scope: "lung_room",
      scope_label: "Lung Room",
      role: "dehumidifier",
      role_label: "",
      icon: "mdi:air-humidifier-off",
      reason_label: "Standby",
      priority: "P4",
    });

    const multiScope = groupActuatorDevices([blankA, blankB, lr1, lr2]);
    expect(multiScope).toEqual([
      {
        scope: "tent",
        scopeLabel: "tent",
        showHeading: true,
        items: [
          { kind: "single", device: blankA },
          { kind: "single", device: blankB },
        ],
      },
      {
        scope: "lung_room",
        scopeLabel: "Lung Room",
        showHeading: true,
        items: [
          {
            kind: "group",
            role: "dehumidifier",
            roleLabel: "dehumidifier",
            icon: "mdi:air-humidifier-off",
            devices: [lr1, lr2],
            sharedReason: null,
            sharedPriority: null,
          },
        ],
      },
    ]);
  });

  it("clears group sharedPriority when any member's priority badge is suppressed", () => {
    const activeFan = makeDevice({
      actuator_id: "fan.exhaust_1",
      role: "exhaust_fan",
      role_label: "Exhaust",
      actual_is_on: true,
      target_turn_on: true,
      priority: "P1",
      reason_key: "mold_guard_purge",
      reason_label: "Mold guard",
    });
    const idleFan = makeDevice({
      actuator_id: "fan.exhaust_2",
      role: "exhaust_fan",
      role_label: "Exhaust",
      actual_is_on: false,
      target_turn_on: false,
      priority: "P1",
      reason_key: "idle",
      reason_label: "Mold guard",
    });

    const mixedSections = groupActuatorDevices([activeFan, idleFan]);
    expect(mixedSections).toEqual([
      {
        scope: "tent",
        scopeLabel: "Tent",
        showHeading: false,
        items: [
          {
            kind: "group",
            role: "exhaust_fan",
            roleLabel: "Exhaust",
            icon: "mdi:fan",
            devices: [activeFan, idleFan],
            sharedReason: "Mold guard",
            sharedPriority: null,
          },
        ],
      },
    ]);

    const idleFan2 = makeDevice({
      actuator_id: "fan.exhaust_3",
      role: "exhaust_fan",
      role_label: "Exhaust",
      actual_is_on: false,
      target_turn_on: false,
      priority: "P1",
      reason_key: "idle",
      reason_label: "Idle",
    });
    const idleBothSections = groupActuatorDevices([idleFan, idleFan2]);
    expect(idleBothSections).toEqual([
      {
        scope: "tent",
        scopeLabel: "Tent",
        showHeading: false,
        items: [
          {
            kind: "group",
            role: "exhaust_fan",
            roleLabel: "Exhaust",
            icon: "mdi:fan",
            devices: [idleFan, idleFan2],
            sharedReason: null,
            sharedPriority: null,
          },
        ],
      },
    ]);
  });

  it("keeps distinct irrigation zones in separate sections while grouping devices in the same zone", () => {
    const motherPump1 = makeDevice({
      actuator_id: "switch.pump_1",
      scope: "irrigation",
      scope_label: "Mother Zone",
      role: "irrigation_valve",
      role_label: "Irrigation",
    });
    const motherPump2 = makeDevice({
      actuator_id: "switch.pump_2",
      scope: "irrigation",
      scope_label: "Mother Zone",
      role: "irrigation_valve",
      role_label: "Irrigation",
    });
    const seedlingPump = makeDevice({
      actuator_id: "switch.pump_3",
      scope: "irrigation",
      scope_label: "Seedling Zone",
      role: "irrigation_valve",
      role_label: "Irrigation",
    });

    const singleZone = groupActuatorDevices([motherPump1, motherPump2]);
    expect(singleZone).toEqual([
      {
        scope: "irrigation",
        scopeLabel: "Mother Zone",
        showHeading: false,
        items: [
          {
            kind: "group",
            role: "irrigation_valve",
            roleLabel: "Irrigation",
            icon: "mdi:fan",
            devices: [motherPump1, motherPump2],
            sharedReason: "High VPD",
            sharedPriority: "P2",
          },
        ],
      },
    ]);

    const multiZone = groupActuatorDevices([motherPump1, seedlingPump]);
    expect(multiZone).toEqual([
      {
        scope: "irrigation",
        scopeLabel: "Mother Zone",
        showHeading: true,
        items: [{ kind: "single", device: motherPump1 }],
      },
      {
        scope: "irrigation",
        scopeLabel: "Seedling Zone",
        showHeading: true,
        items: [{ kind: "single", device: seedlingPump }],
      },
    ]);
  });

  it("suppresses alarming priority badges for idle off devices while keeping active, fault, and held guards", () => {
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
    // Faulted off/idle devices (unavailable or mode_conflict) still surface their badge
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: false,
          priority: "P1",
          reason_key: "idle",
          is_unavailable: true,
        }),
      ),
    ).toBe(true);
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: false,
          priority: "P1",
          reason_key: "idle",
          control_state: "mode_conflict",
        }),
      ),
    ).toBe(true);
    // Excluded/manual-hold device keeps badge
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
    // Backend idle/calm reasons (including :detail suffixes) suppress badges when off
    for (const reason of [
      "optimal",
      "standby",
      "standby_monitoring",
      "dark_period",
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

  it("strips role prefixes and resolves device entity IDs", () => {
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
  });

  it("quantizes climate probe sensor states to displayed precision", () => {
    expect(quantizeSensorState("24.14", "temp")).toBe("24.1");
    expect(quantizeSensorState("24.16", "temp")).toBe("24.2");
    expect(quantizeSensorState("54.4", "rh")).toBe("54");
    expect(quantizeSensorState("54.6", "rh")).toBe("55");
    expect(quantizeSensorState("unavailable", "temp")).toBe("unavailable");
    expect(quantizeSensorState(undefined, "rh")).toBe("");
  });
});
