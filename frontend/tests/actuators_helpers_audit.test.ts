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
import type { ActuatorOverviewDevice, ClimateProbeMetric } from "../src/types.ts";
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

describe("actuators/helpers identifier and quantization guards", () => {
  it.each([
    ["cooler:climate.shared", "climate.shared"],
    ["room_ventilation:fan.kwl_1", "fan.kwl_1"],
    ["cooler:light.dli_onoff", "light.dli_onoff"],
    ["fan.exhaust", "fan.exhaust"],
    ["", ""],
    [":light.foo", ":light.foo"],
    ["   :light.foo", "   :light.foo"],
    ["cooler:.", "cooler:."],
    ["cooler:light.", "cooler:light."],
    ["cooler:.foo", "cooler:.foo"],
    ["cooler:not_an_entity", "cooler:not_an_entity"],
    ["cooler:light.a.b", "cooler:light.a.b"],
    ["sensor.a:light.b", "sensor.a:light.b"],
    ["http://example.com", "http://example.com"],
    ["https://example.com/a.b", "https://example.com/a.b"],
    ["cooler:light.foo\n", "cooler:light.foo\n"],
    ["cooler:light.foo:extra", "cooler:light.foo:extra"],
  ] as const)(
    "stripActuatorRolePrefix matches backend identifier rules for %j -> %j",
    (raw, expected) => {
      expect(stripActuatorRolePrefix(raw)).toBe(expected);
    },
  );

  it("handles non-string inputs in stripActuatorRolePrefix and trims/strips in resolveDeviceEntityId", () => {
    expect(stripActuatorRolePrefix(null as unknown as string)).toBe("");
    expect(stripActuatorRolePrefix(undefined as unknown as string)).toBe("");
    expect(stripActuatorRolePrefix(42 as unknown as string)).toBe("");

    expect(
      resolveDeviceEntityId({
        actuator_id: "  cooler:climate.tent_ac  ",
        entity_id: "   ",
      }),
    ).toBe("climate.tent_ac");
    expect(
      resolveDeviceEntityId({
        actuator_id: "cooler:climate.tent_ac",
        entity_id: "  climate.tent_ac  ",
      }),
    ).toBe("climate.tent_ac");
    expect(
      resolveDeviceEntityId({
        actuator_id: "fan.exhaust_1",
        entity_id: "cooler:climate.tent_ac",
      }),
    ).toBe("climate.tent_ac");
    expect(
      resolveDeviceEntityId({
        actuator_id: "   ",
        entity_id: undefined,
      }),
    ).toBe("");
    expect(
      resolveDeviceEntityId({
        actuator_id: undefined as unknown as string,
        entity_id: null as unknown as string,
      }),
    ).toBe("");
  });

  it.each([
    [undefined, "temp", ""],
    [null as unknown as string, "rh", ""],
    ["", "temp", ""],
    ["   ", "rh", ""],
    ["\t\n", "temp", ""],
    [" 24.16 ", "temp", "24.2"],
    [" 54.6 ", "rh", "55"],
    ["-0", "temp", "0"],
    ["-0", "rh", "0"],
    ["-0.04", "temp", "0"],
    ["-0.06", "temp", "-0.1"],
    ["-0.4", "rh", "0"],
    ["-0.6", "rh", "-1"],
    ["NaN", "temp", "NaN"],
    ["Infinity", "temp", "Infinity"],
    ["-Infinity", "rh", "-Infinity"],
    ["1e308", "temp", "1e308"],
    ["-1e308", "temp", "-1e308"],
    ["1e309", "rh", "1e309"],
    ["  unavailable  ", "temp", "unavailable"],
  ] as const)("quantizeSensorState(%j, %s) -> %j", (raw, metric: ClimateProbeMetric, expected) => {
    expect(quantizeSensorState(raw, metric)).toBe(expected);
  });
});

describe("actuators/helpers fault, priority, role accent, and duration parity", () => {
  it("classifies fault devices with strict boolean output across unavailable and mode_conflict states", () => {
    expect(isFaultDevice(makeDevice({ is_unavailable: true, control_state: "excluded" }))).toBe(
      true,
    );
    expect(isFaultDevice(makeDevice({ is_unavailable: false, control_state: "unavailable" }))).toBe(
      true,
    );
    expect(
      isFaultDevice(makeDevice({ is_unavailable: false, control_state: "mode_conflict" })),
    ).toBe(true);
    expect(
      isFaultDevice(
        makeDevice({
          is_unavailable: undefined as unknown as boolean,
          control_state: "active",
        }),
      ),
    ).toBe(false);
  });

  it("handles blank/normalized priorities, excluded control_state, and reason_key edge cases in shouldShowPriorityBadge", () => {
    expect(shouldShowPriorityBadge(makeDevice({ priority: "" }))).toBe(false);
    expect(shouldShowPriorityBadge(makeDevice({ priority: "   " }))).toBe(false);
    expect(shouldShowPriorityBadge(makeDevice({ priority: undefined as unknown as string }))).toBe(
      false,
    );

    // Raw P2_CLIMATE and custom priority strings both pass priority presence checks.
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: true,
          priority: "P2_CLIMATE",
        }),
      ),
    ).toBe(true);
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: true,
          priority: "CUSTOM",
        }),
      ),
    ).toBe(true);

    // Excluded control_state keeps badge even if boolean excluded flag is omitted or false.
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: false,
          priority: "P2",
          reason_key: "idle",
          excluded: false,
          control_state: "excluded",
        }),
      ),
    ).toBe(true);
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: false,
          priority: "P2",
          reason_key: "idle",
          control_state: "manual_hold",
        }),
      ),
    ).toBe(true);
    expect(
      shouldShowPriorityBadge(
        makeDevice({
          actual_is_on: false,
          target_turn_on: true,
          priority: "P2",
          reason_key: "idle",
        }),
      ),
    ).toBe(true);

    // Whitespace and casing around reason_key base and detail suffixes are normalized.
    for (const idleReason of ["  IDLE : band_ok ", "DARK_PERIOD", ":detail_only", "   ", null]) {
      expect(
        shouldShowPriorityBadge(
          makeDevice({
            actual_is_on: false,
            target_turn_on: false,
            priority: "P1",
            reason_key: idleReason,
            control_state: "active",
          }),
        ),
      ).toBe(false);
    }

    // Active non-idle reasons and prototype-named keys are never falsely treated as idle.
    for (const activeReason of [
      "emergency_thermal_cutoff:32c",
      "__proto__",
      "constructor",
      "toString",
    ]) {
      expect(
        shouldShowPriorityBadge(
          makeDevice({
            actual_is_on: false,
            target_turn_on: false,
            priority: "P0",
            reason_key: activeReason,
            control_state: "active",
          }),
        ),
      ).toBe(true);
    }
  });

  it("maps padded/uppercase roles and blocks Object.prototype keys in roleAccentColor", () => {
    expect(roleAccentColor("  GROW_LIGHT  ")).toBe("#f59e0b");
    expect(roleAccentColor("Exhaust_Fan")).toBe("#06b6d4");
    expect(roleAccentColor("room_climate")).toBe("var(--primary-color, #03a9f4)");
    expect(roleAccentColor("")).toBe("var(--primary-color, #03a9f4)");
    expect(roleAccentColor("   ")).toBe("var(--primary-color, #03a9f4)");
    expect(roleAccentColor(undefined as unknown as string)).toBe("var(--primary-color, #03a9f4)");

    for (const protoKey of ["__proto__", "constructor", "toString", "valueOf", "hasOwnProperty"]) {
      expect(roleAccentColor(protoKey)).toBe("var(--primary-color, #03a9f4)");
    }
  });

  it("handles non-finite timestamps, DE BCP-47 tags with NBSP, and blank sub-minute labels in formatRemainingUntil", () => {
    const now = Date.parse("2026-06-14T12:00:00.000Z");

    expect(formatRemainingUntil(undefined, now, "en")).toBeNull();
    expect(formatRemainingUntil("   ", now, "en")).toBeNull();
    expect(formatRemainingUntil(2026 as unknown as string, now, "en")).toBeNull();
    expect(formatRemainingUntil("2026-06-14T12:18:00.000Z", Number.NaN, "en")).toBeNull();
    expect(
      formatRemainingUntil("2026-06-14T12:18:00.000Z", Number.POSITIVE_INFINITY, "en"),
    ).toBeNull();
    expect(
      formatRemainingUntil("2026-06-14T12:18:00.000Z", Number.NEGATIVE_INFINITY, "en"),
    ).toBeNull();

    expect(formatRemainingUntil("  2026-06-14T12:18:00.000Z  ", now, "en")).toBe("18 min");
    expect(formatRemainingUntil("2026-06-14T13:42:00.000Z", now, " DE_AT ")).toBe(
      "1\u00a0Std. 42\u00a0Min.",
    );
    expect(formatRemainingUntil("2026-06-15T15:00:00.000Z", now, "de-CH")).toBe(
      "1\u00a0T. 3\u00a0Std.",
    );
    // Non-German tags starting with "de" do not accidentally format as German.
    expect(formatRemainingUntil("2026-06-14T12:18:00.000Z", now, "denmark")).toBe("18 min");

    // Whitespace-only sub-minute label falls back to normal duration instead of returning blanks.
    expect(formatRemainingUntil("2026-06-14T12:00:25.000Z", now, "en", "   ")).toBe("1 min");
    expect(formatRemainingUntil("2026-06-14T12:00:25.000Z", now, "de", " < 1\u00a0Min. ")).toBe(
      "< 1\u00a0Min.",
    );
  });
});

describe("actuators/helpers status display and grouping invariants", () => {
  it("enforces unavailable/excluded/held parity, blank label fallbacks, and DE NBSP visual equality", () => {
    // Unavailable takes precedence even when control_state is excluded; blank actual falls back to em-dash.
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          is_unavailable: true,
          control_state: "excluded",
          excluded: true,
          actual_label: "   ",
          target_label: "80%",
          target_hint: "Ramp",
        }),
      ),
    ).toEqual({
      primary: "—",
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    });

    // control_state="excluded" classifies divergence as held even when boolean excluded is false.
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_label: "20%",
          target_label: "60%",
          is_converged: false,
          excluded: false,
          control_state: "excluded",
        }),
      ),
    ).toEqual({
      primary: "20%",
      target: "60%",
      hint: null,
      diverging: true,
      divergenceKind: "held",
    });

    // Visually equal NBSP vs ASCII-space labels suppress redundant arrows even when is_converged is false.
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_is_on: true,
          actual_label: "60\u00a0%",
          target_label: "60 %",
          is_converged: false,
          target_hint: "   ",
        }),
      ),
    ).toEqual({
      primary: "60\u00a0%",
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    });

    // Distinct German NBSP labels stay verbatim when diverging.
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_label: " 40\u00a0% ",
          target_label: " 80\u00a0% ",
          is_converged: false,
          target_hint: " (Ziel 55\u00a0% rF) ",
        }),
      ),
    ).toEqual({
      primary: "40\u00a0%",
      target: "80\u00a0%",
      hint: "(Ziel 55\u00a0% rF)",
      diverging: true,
      divergenceKind: "ramping",
    });

    // Blank or padded dash targets never trigger divergence.
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_is_on: true,
          actual_label: "On",
          target_label: " — ",
          is_converged: false,
        }),
      ),
    ).toEqual({
      primary: "On",
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    });
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_is_on: true,
          actual_label: "On",
          target_label: "   ",
          is_converged: false,
        }),
      ),
    ).toEqual({
      primary: "On",
      target: null,
      hint: null,
      diverging: false,
      divergenceKind: "none",
    });

    // Explicit is_converged=true honors backend deadband convergence.
    expect(
      formatDeviceStatusDisplay(
        makeDevice({
          actual_is_on: true,
          actual_label: "40%",
          target_label: "45%",
          is_converged: true,
          target_hint: "Steady",
        }),
      ),
    ).toEqual({
      primary: "40%",
      target: null,
      hint: "Steady",
      diverging: false,
      divergenceKind: "none",
    });
  });

  it("normalizes whitespace/priorities, isolates prototype keys, and avoids input mutation in groupActuatorDevices", () => {
    expect(groupActuatorDevices(null as unknown as ActuatorOverviewDevice[])).toEqual([]);

    const input: readonly ActuatorOverviewDevice[] = Object.freeze([
      makeDevice({
        actuator_id: "fan.circ_1",
        scope: "  tent  " as ActuatorOverviewDevice["scope"],
        scope_label: "  Tent  ",
        role: "  circulation_fan  ",
        role_label: "  Circulation  ",
        icon: "  mdi:weather-windy  ",
        reason_label: "  Airflow  ",
        priority: "P3_AGRONOMIC",
      }),
      makeDevice({
        actuator_id: "fan.circ_2",
        scope: "tent",
        scope_label: "Tent",
        role: "circulation_fan",
        role_label: "Circulation",
        icon: "mdi:weather-windy",
        reason_label: "Airflow",
        priority: " p3 ",
      }),
      makeDevice({
        actuator_id: "switch.pump_1",
        scope: "irrigation",
        scope_label: "  Mother Zone  ",
        role: "irrigation_valve",
        role_label: "   ",
        reason_label: "   ",
        priority: "   ",
      }),
      makeDevice({
        actuator_id: "switch.pump_2",
        scope: "irrigation",
        scope_label: "Mother Zone",
        role: "irrigation_valve",
        role_label: "   ",
        reason_label: "   ",
        priority: "   ",
      }),
      makeDevice({
        actuator_id: "switch.proto_1",
        scope: "__proto__" as ActuatorOverviewDevice["scope"],
        scope_label: "constructor",
        role: "toString",
        role_label: "Custom",
      }),
      makeDevice({
        actuator_id: "switch.proto_2",
        scope: "__proto__" as ActuatorOverviewDevice["scope"],
        scope_label: "constructor",
        role: "toString",
        role_label: "Custom",
        priority: "P2",
        actual_is_on: true,
      }),
    ]);

    const sections = groupActuatorDevices(input);
    expect(sections).toHaveLength(3);
    expect(sections.every((s) => s.showHeading)).toBe(true);

    expect(sections[0]).toMatchObject({
      scope: "tent",
      scopeLabel: "Tent",
    });
    expect(sections[0].items[0]).toMatchObject({
      kind: "group",
      role: "circulation_fan",
      roleLabel: "Circulation",
      icon: "mdi:weather-windy",
      sharedReason: "Airflow",
      sharedPriority: "P3",
    });

    // Blank reasons and priorities never hoist whitespace into group headers.
    expect(sections[1]).toMatchObject({
      scope: "irrigation",
      scopeLabel: "Mother Zone",
    });
    expect(sections[1].items[0]).toMatchObject({
      kind: "group",
      role: "irrigation_valve",
      roleLabel: "irrigation_valve",
      sharedReason: null,
      sharedPriority: null,
    });

    // Prototype-named scopes and roles group cleanly without corrupting Object.prototype.
    expect(sections[2]).toMatchObject({
      scope: "__proto__",
      scopeLabel: "constructor",
    });
    expect(sections[2].items[0]).toMatchObject({
      kind: "group",
      role: "toString",
      roleLabel: "Custom",
    });

    // Mutating returned section/group arrays never mutates the caller's input array.
    const firstGroup = sections[0].items[0];
    if (firstGroup.kind === "group") {
      firstGroup.devices.pop();
    }
    sections[0].items.pop();
    expect(input).toHaveLength(6);
  });
});
