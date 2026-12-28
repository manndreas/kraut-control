import { describe, expect, it } from "vitest";

import {
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewStabilityPct,
  formatOverviewTargetBandParts,
  type OverviewMetricKey,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewTimers,
  shouldPollCameraPreview,
} from "../src/cards/overview/helpers.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import type { RunTone } from "../src/shared/phases.ts";
import type { StatusLocaleStrings } from "../src/shared/status.ts";
import type {
  NumberBand,
  OverviewAlertItem,
  OverviewAlertKind,
  OverviewMetricStatus,
  OverviewTimerItem,
  OverviewTimerKind,
} from "../src/types.ts";

const EN_STATUS = STATUS_CARD_I18N.en;
const DE_STATUS = STATUS_CARD_I18N.de;

function makeAlert(kind: OverviewAlertKind, navigation_path?: string | null): OverviewAlertItem {
  return {
    kind,
    severity: "warning",
    title: "Alert",
    detail: "",
    ...(navigation_path !== undefined ? { navigation_path } : {}),
  };
}

describe("overview/helpers icon mappers", () => {
  it("resolves operatingModeIcon across modes, whitespace, casing, nullish, and prototype keys", () => {
    expect(operatingModeIcon("autopilot")).toBe("mdi:robot-outline");
    expect(operatingModeIcon("  AutoPilot \n")).toBe("mdi:robot-outline");
    expect(operatingModeIcon("manual")).toBe("mdi:tune-variant");
    expect(operatingModeIcon("MANUAL")).toBe("mdi:tune-variant");
    expect(operatingModeIcon("advisor")).toBe("mdi:eye-outline");
    expect(operatingModeIcon(" Advisor ")).toBe("mdi:eye-outline");
    expect(operatingModeIcon("standby")).toBe("mdi:power-standby");

    for (const fallback of [
      "",
      "   ",
      null,
      undefined,
      "unknown_mode",
      "toString",
      "constructor",
      "__proto__",
      "valueOf",
      123 as unknown as string,
    ]) {
      expect(operatingModeIcon(fallback)).toBe("mdi:power-standby");
    }
  });

  it("resolves overviewMetricStatusIcon for every status, casing/padding, nullish, and prototype keys", () => {
    expect(overviewMetricStatusIcon("in_range")).toBe("mdi:check-circle");
    expect(overviewMetricStatusIcon("  IN_RANGE " as OverviewMetricStatus)).toBe(
      "mdi:check-circle",
    );
    expect(overviewMetricStatusIcon("below")).toBe("mdi:arrow-down-bold");
    expect(overviewMetricStatusIcon("above")).toBe("mdi:arrow-up-bold");
    expect(overviewMetricStatusIcon("above_ceiling")).toBe("mdi:alert-circle");
    expect(overviewMetricStatusIcon("unavailable")).toBe("mdi:minus-circle-outline");
    expect(overviewMetricStatusIcon("neutral")).toBeNull();

    for (const empty of [
      null,
      undefined,
      "" as OverviewMetricStatus,
      "   " as OverviewMetricStatus,
      "toString" as OverviewMetricStatus,
      "constructor" as OverviewMetricStatus,
      "__proto__" as OverviewMetricStatus,
      42 as unknown as OverviewMetricStatus,
    ]) {
      expect(overviewMetricStatusIcon(empty)).toBeNull();
    }
  });

  it("resolves overviewStabilityIcon for every tone, casing/padding, nullish, and prototype keys", () => {
    expect(overviewStabilityIcon("ok")).toBe("mdi:check-circle");
    expect(overviewStabilityIcon("  OK  " as RunTone)).toBe("mdi:check-circle");
    expect(overviewStabilityIcon("warn")).toBe("mdi:alert-circle-outline");
    expect(overviewStabilityIcon("error")).toBe("mdi:alert-octagon-outline");
    expect(overviewStabilityIcon("muted")).toBe("mdi:minus-circle-outline");

    for (const fallback of [
      null,
      undefined,
      "" as RunTone,
      "   " as RunTone,
      "toString" as RunTone,
      "constructor" as RunTone,
      "__proto__" as RunTone,
      {} as unknown as RunTone,
    ]) {
      expect(overviewStabilityIcon(fallback)).toBe("mdi:minus-circle-outline");
    }
  });
});

describe("overview/helpers climate and curing formatters", () => {
  it("formats live metric values across locales, -0, negative typographic minus, and non-finite inputs", () => {
    expect(formatOverviewMetricValue("temp", 25.4, "en")).toBe("25.4 °C");
    expect(formatOverviewMetricValue("temp", 25.4, "de-AT")).toBe("25,4 °C");
    expect(formatOverviewMetricValue("temp", -0, "en")).toBe("0.0 °C");
    expect(formatOverviewMetricValue("temp", -0.04, "de")).toBe("0,0 °C");
    expect(formatOverviewMetricValue("temp", -2.5, "en")).toBe("−2.5 °C");
    expect(formatOverviewMetricValue("temp", -2.5, "de_CH")).toBe("−2,5 °C");

    expect(formatOverviewMetricValue("rh", 54.0, "en")).toBe("54.0%");
    expect(formatOverviewMetricValue("rh", 54.0, "  DE_de ")).toBe("54,0\u00a0%");
    expect(formatOverviewMetricValue("rh", -0.04, "de")).toBe("0,0\u00a0%");
    expect(formatOverviewMetricValue("rh", 54.0, null)).toBe("54.0%");
    expect(formatOverviewMetricValue("rh", 54.0, undefined)).toBe("54.0%");

    expect(formatOverviewMetricValue("vpd", 1.25, "en")).toBe("1.25 kPa");
    expect(formatOverviewMetricValue("vpd", 1.25, "de")).toBe("1,25 kPa");
    expect(formatOverviewMetricValue("vpd", -0.004, "de")).toBe("0,00 kPa");
    expect(formatOverviewMetricValue("vpd", -0.15, "en")).toBe("−0.15 kPa");

    for (const invalid of [
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "25.4" as unknown as number,
    ]) {
      expect(formatOverviewMetricValue("temp", invalid, "en")).toBe("—");
      expect(formatOverviewMetricValue("rh", invalid, "de")).toBe("—");
      expect(formatOverviewMetricValue("vpd", invalid, "en")).toBe("—");
    }

    expect(formatOverviewMetricValue("toString" as OverviewMetricKey, 25, "en")).toBe("—");
    expect(formatOverviewMetricValue("unknown" as OverviewMetricKey, 25, "de")).toBe("—");
  });

  it("formats target band parts, normalizes inverted bands, and guards malformed inputs", () => {
    expect(formatOverviewTargetBandParts("temp", [22.0, 26.5], "en")).toEqual({
      range: "22–26.5",
      unit: " °C",
    });
    expect(formatOverviewTargetBandParts("temp", [26.5, 22.0], "de-DE")).toEqual({
      range: "22–26,5",
      unit: " °C",
    });
    expect(formatOverviewTargetBandParts("temp", [-5.0, -0.04], "en")).toEqual({
      range: "−5–0",
      unit: " °C",
    });

    expect(formatOverviewTargetBandParts("rh", [50.0, 40.5], "en")).toEqual({
      range: "40.5–50",
      unit: "%",
    });
    expect(formatOverviewTargetBandParts("rh", [50.0, 40.5], "de_AT")).toEqual({
      range: "40,5–50",
      unit: "\u00a0%",
    });

    expect(formatOverviewTargetBandParts("vpd", [1.6, 1.3], "en")).toEqual({
      range: "1.30–1.60",
      unit: " kPa",
    });
    expect(formatOverviewTargetBandParts("vpd", [1.5, 1.1], "de")).toEqual({
      range: "1,10–1,50",
      unit: " kPa",
    });

    // Mutating returned object does not affect subsequent calls or original band tuple.
    const band: [number, number] = [26, 22];
    const parts = formatOverviewTargetBandParts("temp", band, "en");
    expect(parts).not.toBeNull();
    if (parts) {
      parts.range = "mutated";
      parts.unit = "X";
    }
    expect(band).toEqual([26, 22]);
    expect(formatOverviewTargetBandParts("temp", band, "en")).toEqual({
      range: "22–26",
      unit: " °C",
    });

    for (const invalidBand of [
      null,
      undefined,
      [] as unknown as NumberBand,
      [20] as unknown as NumberBand,
      [Number.NaN, 25] as NumberBand,
      [20, Number.POSITIVE_INFINITY] as NumberBand,
      [Number.NEGATIVE_INFINITY, 25] as NumberBand,
      ["20", "25"] as unknown as NumberBand,
      { 0: 20, 1: 25 } as unknown as NumberBand,
    ]) {
      expect(formatOverviewTargetBandParts("temp", invalidBand, "en")).toBeNull();
    }

    expect(
      formatOverviewTargetBandParts("constructor" as OverviewMetricKey, [20, 25], "en"),
    ).toBeNull();
  });

  it("formats curing RH ranges, normalizes reversed bounds and -0, and preserves null minRh contract", () => {
    expect(formatOverviewCuringRange(60.2, 65.1, "en")).toBe("60–65%");
    expect(formatOverviewCuringRange(60.2, 65.1, "de-CH")).toBe("60–65\u00a0%");
    expect(formatOverviewCuringRange(65.1, 60.2, "en")).toBe("60–65%");
    expect(formatOverviewCuringRange(65.1, 60.2, "de")).toBe("60–65\u00a0%");
    expect(formatOverviewCuringRange(61.1, 61.4, "en")).toBe("61%");
    expect(formatOverviewCuringRange(61.1, 61.4, "de")).toBe("61\u00a0%");
    expect(formatOverviewCuringRange(61.0, null, "de")).toBe("61\u00a0%");
    expect(formatOverviewCuringRange(61.0, undefined, "en")).toBe("61%");
    expect(formatOverviewCuringRange(61.0, Number.NaN, "en")).toBe("61%");
    expect(formatOverviewCuringRange(61.0, Number.POSITIVE_INFINITY, "de")).toBe("61\u00a0%");

    // Zero / negative-zero / negative values never emit ASCII `-0`.
    expect(formatOverviewCuringRange(-0.2, 0.2, "en")).toBe("0%");
    expect(formatOverviewCuringRange(-0.2, 0.2, "de")).toBe("0\u00a0%");
    expect(formatOverviewCuringRange(-0.2, 5.4, "en")).toBe("0–5%");
    expect(formatOverviewCuringRange(-2.4, 5.4, "en")).toBe("−2–5%");
    expect(formatOverviewCuringRange(-2.4, 5.4, "de")).toBe("−2–5\u00a0%");

    // Missing or non-finite minRh returns null even when maxRh is present.
    expect(formatOverviewCuringRange(null, 62.0, "en")).toBeNull();
    expect(formatOverviewCuringRange(undefined, 62.0, "de")).toBeNull();
    expect(formatOverviewCuringRange(Number.NaN, 62.0, "en")).toBeNull();
    expect(formatOverviewCuringRange(Number.NEGATIVE_INFINITY, 62.0, "en")).toBeNull();
    expect(formatOverviewCuringRange("60" as unknown as number, 62.0, "en")).toBeNull();
  });

  it("formats stability percentages and non-negative drying equilibrium hours", () => {
    expect(formatOverviewStabilityPct(95.2, "en")).toBe("95.2%");
    expect(formatOverviewStabilityPct(95.2, "de-AT")).toBe("95,2\u00a0%");
    expect(formatOverviewStabilityPct(-0, "en")).toBe("0.0%");
    expect(formatOverviewStabilityPct(-0.04, "de")).toBe("0,0\u00a0%");
    expect(formatOverviewStabilityPct(null, "en")).toBe("—");
    expect(formatOverviewStabilityPct(undefined, "de")).toBe("—");
    expect(formatOverviewStabilityPct(Number.NaN, "en")).toBe("—");
    expect(formatOverviewStabilityPct(Number.POSITIVE_INFINITY, "en")).toBe("—");
    expect(formatOverviewStabilityPct("95" as unknown as number, "en")).toBe("—");

    expect(formatOverviewHours(14.0, "en")).toBe("14");
    expect(formatOverviewHours(14.0, "de")).toBe("14");
    expect(formatOverviewHours(14.5, "en")).toBe("14.5");
    expect(formatOverviewHours(14.5, "de_DE")).toBe("14,5");
    expect(formatOverviewHours(0.04, "en")).toBe("0");
    expect(formatOverviewHours(0, "en")).toBe("0");
    expect(formatOverviewHours(-0, "de")).toBe("0");
    expect(formatOverviewHours(-3.5, "en")).toBe("0");
    expect(formatOverviewHours(Number.NaN, "en")).toBe("0");
    expect(formatOverviewHours(Number.POSITIVE_INFINITY, "en")).toBe("0");
    expect(formatOverviewHours(Number.NEGATIVE_INFINITY, "de")).toBe("0");
    expect(formatOverviewHours(null, "en")).toBe("0");
    expect(formatOverviewHours(undefined, "de")).toBe("0");
    expect(formatOverviewHours("14" as unknown as number, "en")).toBe("0");
  });
});

describe("overview/helpers countdown timer resolution", () => {
  const BASE_NOW = Date.parse("2026-06-15T12:00:00Z");

  it("resolves active timers with countdown boundaries, clock skew, timezone offsets, and DE labels", () => {
    const input: OverviewTimerItem[] = [
      {
        kind: "maintenance_pause",
        ends_at_utc: "2026-06-15T12:00:30Z",
        entity_id: "  sensor.maint  ",
      },
      {
        kind: "manual_hold",
        ends_at_utc: "2026-06-15T14:59:00.001+02:00",
        entity_id: "   ",
      },
      {
        kind: "inspection_light",
        ends_at_utc: "2026-06-15T13:15:00Z",
      },
      {
        kind: "manual_hold",
        ends_at_utc: "2026-06-15T12:00:00Z",
        entity_id: null,
      },
      {
        kind: "maintenance_pause",
        ends_at_utc: "2026-06-15T11:59:59Z",
        entity_id: "sensor.expired",
      },
    ];

    const enTimers = resolveOverviewTimers(input, BASE_NOW, EN_STATUS);
    expect(enTimers).toEqual([
      {
        kind: "maintenance_pause",
        icon: "mdi:pause-circle-outline",
        label: EN_STATUS.timer_maintenance_pause,
        remainingLabel: "< 1 min",
        entityId: "sensor.maint",
      },
      {
        kind: "manual_hold",
        icon: "mdi:hand-back-left-outline",
        label: EN_STATUS.timer_manual_hold,
        remainingLabel: "1 h left",
        entityId: null,
      },
      {
        kind: "inspection_light",
        icon: "mdi:flashlight",
        label: EN_STATUS.timer_inspection_light,
        remainingLabel: "1 h 15 min left",
        entityId: undefined,
      },
    ]);

    const deTimers = resolveOverviewTimers(input, BASE_NOW, DE_STATUS);
    expect(deTimers.map((t) => t.remainingLabel)).toEqual([
      "< 1\u00a0Min.",
      "noch 1\u00a0Std.",
      "noch 1\u00a0Std. 15\u00a0Min.",
    ]);

    // Server clock ahead by 30 minutes expires the first timer and shifts remaining durations.
    const skewedNow = BASE_NOW + 30 * 60_000;
    const skewed = resolveOverviewTimers(input, skewedNow, EN_STATUS);
    expect(skewed.map((t) => [t.kind, t.remainingLabel])).toEqual([
      ["manual_hold", "30 min left"],
      ["inspection_light", "45 min left"],
    ]);

    // Mutating returned items does not mutate the source timer list.
    enTimers[0].label = "tampered";
    enTimers[0].entityId = "sensor.other";
    expect(input[0].entity_id).toBe("  sensor.maint  ");
  });

  it("drops malformed entries, invalid nowMs, blank labels, and resists prototype timer kinds", () => {
    expect(resolveOverviewTimers(null, BASE_NOW, EN_STATUS)).toEqual([]);
    expect(resolveOverviewTimers(undefined, BASE_NOW, EN_STATUS)).toEqual([]);
    expect(resolveOverviewTimers([], BASE_NOW, EN_STATUS)).toEqual([]);
    expect(
      resolveOverviewTimers(
        [{ kind: "maintenance_pause", ends_at_utc: "2026-06-15T12:10:00Z" }],
        Number.NaN,
        EN_STATUS,
      ),
    ).toEqual([]);
    expect(
      resolveOverviewTimers(
        [{ kind: "maintenance_pause", ends_at_utc: "2026-06-15T12:10:00Z" }],
        Number.POSITIVE_INFINITY,
        EN_STATUS,
      ),
    ).toEqual([]);

    const mixed: OverviewTimerItem[] = [
      null as unknown as OverviewTimerItem,
      { kind: 123 as unknown as OverviewTimerKind, ends_at_utc: "2026-06-15T12:10:00Z" },
      { kind: "maintenance_pause", ends_at_utc: null as unknown as string },
      { kind: "   " as OverviewTimerKind, ends_at_utc: "2026-06-15T12:10:00Z" },
      { kind: "maintenance_pause", ends_at_utc: "   " },
      { kind: "maintenance_pause", ends_at_utc: "not-a-date" },
      {
        kind: "  maintenance_pause  " as OverviewTimerKind,
        ends_at_utc: "  2026-06-15T12:05:00Z  ",
        entity_id: 99 as unknown as string,
      },
      {
        kind: "toString" as OverviewTimerKind,
        ends_at_utc: "2026-06-15T12:05:00Z",
        entity_id: null,
      },
      {
        kind: "__proto__" as OverviewTimerKind,
        ends_at_utc: "2026-06-15T12:05:00Z",
      },
      {
        kind: "constructor" as OverviewTimerKind,
        ends_at_utc: "2026-06-15T12:05:00Z",
      },
    ];
    const resolved = resolveOverviewTimers(mixed, BASE_NOW, EN_STATUS);
    expect(resolved).toEqual([
      {
        kind: "maintenance_pause",
        icon: "mdi:pause-circle-outline",
        label: EN_STATUS.timer_maintenance_pause,
        remainingLabel: "5 min left",
        entityId: null,
      },
      {
        kind: "toString",
        icon: "mdi:timer-outline",
        label: "toString",
        remainingLabel: "5 min left",
        entityId: null,
      },
      {
        kind: "__proto__",
        icon: "mdi:timer-outline",
        label: "__proto__",
        remainingLabel: "5 min left",
        entityId: undefined,
      },
      {
        kind: "constructor",
        icon: "mdi:timer-outline",
        label: "constructor",
        remainingLabel: "5 min left",
        entityId: undefined,
      },
    ]);

    // Blank localized timer label or countdown string is dropped cleanly.
    const blankLabels: StatusLocaleStrings = {
      ...EN_STATUS,
      timer_maintenance_pause: "   ",
      less_than_minute: "   ",
    };
    expect(
      resolveOverviewTimers(
        [
          { kind: "maintenance_pause", ends_at_utc: "2026-06-15T12:10:00Z" },
          { kind: "manual_hold", ends_at_utc: "2026-06-15T12:00:20Z" },
        ],
        BASE_NOW,
        blankLabels,
      ),
    ).toEqual([]);
  });
});

describe("overview/helpers alert navigation path resolution", () => {
  it("routes all alert kinds on relative dashboards and normalizes trailing slashes or query suffixes", () => {
    expect(resolveOverviewAlertNavPath(makeAlert("lung_room_mold_risk"), "flower_tent_1")).toBe(
      "lung-rooms",
    );
    expect(
      resolveOverviewAlertNavPath(makeAlert("carbon_filter_replace"), "  my-custom-tent///  "),
    ).toBe("my-custom-tent-journal");
    expect(
      resolveOverviewAlertNavPath(makeAlert("carbon_filter_replace"), "my-custom-tent?tab=1"),
    ).toBe("my-custom-tent-journal");
    expect(resolveOverviewAlertNavPath(makeAlert("irrigation_lockout"), "my-tent/")).toBe(
      "my-tent",
    );
    expect(resolveOverviewAlertNavPath(makeAlert("leak_sensor_unavailable"), "my-tent")).toBe(
      "my-tent",
    );
    expect(resolveOverviewAlertNavPath(makeAlert("reservoir_nutrient_drift"), "my-tent")).toBe(
      "my-tent",
    );
    expect(resolveOverviewAlertNavPath(makeAlert("curing_burp_needed"), "my-tent")).toBe("my-tent");

    // Local entity-first alerts stay undefined without explicit navigation_path.
    expect(
      resolveOverviewAlertNavPath(makeAlert("dark_period_light_leak"), "my-tent"),
    ).toBeUndefined();
    expect(resolveOverviewAlertNavPath(makeAlert("condensation_risk"), "my-tent")).toBeUndefined();
    expect(resolveOverviewAlertNavPath(makeAlert("device_fault"), "my-tent")).toBeUndefined();
    expect(resolveOverviewAlertNavPath(makeAlert("sensor_degraded"), "my-tent")).toBeUndefined();

    // Prefix stripping keeps device/sensor alerts inside custom strategy dashboards.
    expect(
      resolveOverviewAlertNavPath(
        makeAlert("sensor_degraded", "/kraut-control/tent_a-devices"),
        "my-tent",
      ),
    ).toBe("tent_a-devices");
    expect(
      resolveOverviewAlertNavPath(
        makeAlert("device_fault", "/kraut-control///tent_a-devices"),
        "my-tent",
      ),
    ).toBe("tent_a-devices");
    expect(
      resolveOverviewAlertNavPath(makeAlert("device_fault", "/other-dash/devices"), "my-tent"),
    ).toBe("/other-dash/devices");
  });

  it("keeps absolute dashboard paths intact and fails closed on unsafe or malformed paths", () => {
    expect(
      resolveOverviewAlertNavPath(
        makeAlert("carbon_filter_replace", "/kraut-control/tent_1-journal"),
        "/kraut-control/tent_1",
      ),
    ).toBe("/kraut-control/tent_1-journal");
    expect(
      resolveOverviewAlertNavPath(
        makeAlert("lung_room_mold_risk", "/kraut-control/lung-rooms"),
        null,
      ),
    ).toBe("/kraut-control/lung-rooms");
    expect(
      resolveOverviewAlertNavPath(
        makeAlert("carbon_filter_replace", "  /kraut-control/tent_1-journal  "),
        "   ",
      ),
    ).toBe("/kraut-control/tent_1-journal");

    // Query-only / hash-only / root configNavPath is not treated as a relative dashboard slug.
    expect(
      resolveOverviewAlertNavPath(makeAlert("carbon_filter_replace"), "?tab=1"),
    ).toBeUndefined();
    expect(resolveOverviewAlertNavPath(makeAlert("carbon_filter_replace"), "#top")).toBeUndefined();
    expect(resolveOverviewAlertNavPath(makeAlert("carbon_filter_replace"), "/")).toBeUndefined();

    // Bare `/kraut-control/` or URI-scheme smuggling after prefix strip fails closed on relative dashboards.
    expect(
      resolveOverviewAlertNavPath(makeAlert("device_fault", "/kraut-control/"), "my-tent"),
    ).toBeUndefined();
    expect(
      resolveOverviewAlertNavPath(makeAlert("device_fault", "/kraut-control///"), "my-tent"),
    ).toBeUndefined();
    expect(
      resolveOverviewAlertNavPath(
        makeAlert("device_fault", "/kraut-control/javascript:alert(1)"),
        "my-tent",
      ),
    ).toBeUndefined();
    expect(
      resolveOverviewAlertNavPath(
        makeAlert("device_fault", "/kraut-control/https://evil.example"),
        "my-tent",
      ),
    ).toBeUndefined();

    // Unsafe configNavPath is ignored rather than forging a relative dashboard route.
    for (const unsafeCfg of [
      "javascript:alert(1)",
      "https://evil.example/tent",
      "data:text/html,x",
      "//evil.example/tent",
      "tent\\evil",
      "tent with space",
      "tent\u0000evil",
      "tent\u0085evil",
    ]) {
      expect(
        resolveOverviewAlertNavPath(
          makeAlert("carbon_filter_replace", "/kraut-control/tent_1-journal"),
          unsafeCfg,
        ),
      ).toBe("/kraut-control/tent_1-journal");
      expect(
        resolveOverviewAlertNavPath(makeAlert("irrigation_lockout"), unsafeCfg),
      ).toBeUndefined();
    }

    // Unsafe alert.navigation_path always fails closed to undefined so more-info fallback works.
    for (const unsafeNav of [
      "",
      "   ",
      "javascript:alert(1)",
      "https://evil.example/x",
      "//evil.example/x",
      "/kraut-control/tent\\evil",
      "/kraut-control/tent evil",
      "/kraut-control/tent\nfoo",
      "/kraut-control/tent\u007ffoo",
      "/kraut-control/tent\u0085foo",
      123 as unknown as string,
    ]) {
      expect(
        resolveOverviewAlertNavPath(makeAlert("device_fault", unsafeNav), undefined),
      ).toBeUndefined();
    }

    expect(
      resolveOverviewAlertNavPath(null as unknown as OverviewAlertItem, "my-tent"),
    ).toBeUndefined();
    expect(
      resolveOverviewAlertNavPath(makeAlert("toString" as OverviewAlertKind), "my-tent"),
    ).toBeUndefined();
  });
});

describe("overview/helpers camera preview polling guard", () => {
  it("allows polling only for valid camera.* entities when dark-period guard is explicitly false", () => {
    expect(shouldPollCameraPreview("camera.tent", false)).toBe(true);
    expect(shouldPollCameraPreview("  CAMERA.Tent_1  ", false)).toBe(true);
    expect(shouldPollCameraPreview("camera.growbox_01", false)).toBe(true);

    // Flowering dark-period guard fails closed on true and non-boolean values.
    expect(shouldPollCameraPreview("camera.tent", true)).toBe(false);
    expect(shouldPollCameraPreview("camera.tent", undefined as unknown as boolean)).toBe(false);
    expect(shouldPollCameraPreview("camera.tent", null as unknown as boolean)).toBe(false);
    expect(shouldPollCameraPreview("camera.tent", 0 as unknown as boolean)).toBe(false);
    expect(shouldPollCameraPreview("camera.tent", "" as unknown as boolean)).toBe(false);

    // Static image.*, non-camera domains, whitespace, and malformed entity IDs never poll.
    for (const nonPollable of [
      "image.tent_snap",
      "IMAGE.tent_snap",
      "  image.tent_snap  ",
      "sensor.tent_temp",
      "camera.",
      "camera.tent 1",
      "camera.tent/evil",
      "camera.tent-1",
      "camera.\u212a",
      "",
      "   ",
      null,
      undefined,
      42 as unknown as string,
    ]) {
      expect(shouldPollCameraPreview(nonPollable, false)).toBe(false);
    }
  });
});
