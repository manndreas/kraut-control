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

function makeDevice(overrides: Partial<ActuatorOverviewDevice> = {}): ActuatorOverviewDevice {
  return {
    actuator_id: "fan.exhaust_1",
    name: "Exhaust Fan",
    scope: "tent",
    scope_label: "Tent",
    role: "exhaust_fan",
    role_label: "Exhaust Fan",
    icon: "mdi:fan",
    actual_is_on: true,
    actual_label: "60%",
    is_unavailable: false,
    has_command: true,
    is_converged: true,
    target_turn_on: true,
    target_label: "60%",
    target_hint: null,
    priority: "P2",
    reason_key: "vpd_high",
    reason_label: "High VPD",
    control_state: "active",
    control_state_label: "Active",
    excluded: false,
    excluded_until: null,
    manual_hold_until: null,
    power_w: 18,
    ...overrides,
  };
}

describe("actuators/helpers", () => {
  it("formats remaining durations across minutes, hours, days, and invalid inputs", () => {
    const now = Date.parse("2026-06-14T12:00:00.000Z");
    expect(formatRemainingUntil(null, now)).toBeNull();
    expect(formatRemainingUntil("not-an-iso", now)).toBeNull();

    // Expired or zero remaining duration returns null instead of a ghost "1 min"
    expect(formatRemainingUntil("2026-06-14T11:55:00.000Z", now)).toBeNull();
    expect(formatRemainingUntil("2026-06-14T12:00:00.000Z", now)).toBeNull();
    // Positive sub-minute duration renders 1 min (or localized < 1 min when provided)
    expect(formatRemainingUntil("2026-06-14T12:00:30.000Z", now)).toBe("1 min");
    expect(formatRemainingUntil("2026-06-14T12:00:30.000Z", now, "en", "< 1 min")).toBe("< 1 min");
    expect(formatRemainingUntil("2026-06-14T12:18:00.000Z", now)).toBe("18 min");

    expect(formatRemainingUntil("2026-06-14T14:00:00.000Z", now)).toBe("2 h");
    expect(formatRemainingUntil("2026-06-14T13:42:00.000Z", now)).toBe("1 h 42 min");

    expect(formatRemainingUntil("2026-06-16T12:00:00.000Z", now)).toBe("2 d");
    expect(formatRemainingUntil("2026-06-15T14:00:00.000Z", now)).toBe("1 d 2 h");
  });

  it("maps every actuator role to its semantic accent color", () => {
    expect(roleAccentColor("grow_light")).toBe("#f59e0b");
    expect(roleAccentColor("exhaust_fan")).toBe("#06b6d4");
    expect(roleAccentColor("circulation_fan")).toBe("#06b6d4");
    expect(roleAccentColor("room_ventilation")).toBe("#06b6d4");
    expect(roleAccentColor("humidifier")).toBe("#3b82f6");
    expect(roleAccentColor("dehumidifier")).toBe("#3b82f6");
    expect(roleAccentColor("irrigation_valve")).toBe("#3b82f6");
    expect(roleAccentColor("heater")).toBe("#f97316");
    expect(roleAccentColor("cooler")).toBe("#38bdf8");
    expect(roleAccentColor("shading_cover")).toBe("#6366f1");
    expect(roleAccentColor("custom_other")).toBe("var(--primary-color, #03a9f4)");
  });

  it("formats device status display for unavailable, diverging, and converged states", () => {
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          is_unavailable: true,
          actual_label: "Unavailable",
          target_label: "80%",
          target_hint: "Ramp",
        }),
      ),
    ).toEqual({
      primary: "Unavailable",
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    });

    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_label: "40%",
          target_label: "80%",
          is_converged: false,
          target_hint: "Cooling",
        }),
      ),
    ).toEqual({
      primary: "40%",
      target: "80%",
      hint: "Cooling",
      diverging: true,
      divergenceKind: "ramping",
    });

    // Implicit divergence when is_converged is omitted
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_label: "Off",
          target_label: "On",
          is_converged: undefined,
          target_hint: undefined,
        }),
      ),
    ).toEqual({
      primary: "Off",
      target: "On",
      hint: null,
      diverging: true,
      divergenceKind: "ramping",
    });

    // Implicit convergence when labels match or target is placeholder dash
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_is_on: true,
          actual_label: "60%",
          target_label: "60%",
          is_converged: undefined,
          target_hint: "Steady",
        }),
      ),
    ).toEqual({
      primary: "60%",
      target: null,
      hint: "Steady",
      diverging: false,
      divergenceKind: "none",
    });

    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_is_on: true,
          actual_label: "On",
          target_label: "—",
          is_converged: undefined,
          target_hint: undefined,
        }),
      ),
    ).toEqual({
      primary: "On",
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    });

    // Off & converged suppresses target_hint
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_is_on: false,
          has_command: false,
          actual_label: "Off",
          target_label: "Off",
          target_hint: "Should hide when off",
        }),
      ),
    ).toEqual({
      primary: "Off",
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    });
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
