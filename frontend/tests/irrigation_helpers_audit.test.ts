import { describe, expect, it } from "vitest";

import {
  activeZoneDeadlineIso,
  computeVwcGauge,
  dailyBudgetTone,
  effectivePulseSeconds,
  expiredActiveTimerKey,
  formatDecimal,
  formatIntervalRemaining,
  formatLockoutReason,
  formatRelativePast,
  formatRemainingCountdown,
  formatSecondsShort,
  hasActiveIrrigationTimer,
  hasRelativeWateringTimestamp,
  nextIntervalTargetIso,
  waterNowDisabledReason,
  zoneStatusIcon,
  zoneStatusTone,
} from "../src/cards/irrigation/helpers.ts";
import { IRRIGATION_CARD_I18N } from "../src/generated/i18n/irrigation_card.ts";
import type { IrrigationSeverity, NumberBand } from "../src/types.ts";
import { makeIrrigationZone as makeZone } from "./fixtures/payloads.ts";

const EN = IRRIGATION_CARD_I18N.en;
const DE = IRRIGATION_CARD_I18N.de;

describe("irrigation/helpers VWC gauge geometry", () => {
  it("rejects null, inverted, non-finite, and malformed target bands", () => {
    expect(computeVwcGauge(45, null)).toBeNull();
    expect(computeVwcGauge(45, undefined)).toBeNull();
    expect(computeVwcGauge(45, [60, 40])).toBeNull();
    expect(computeVwcGauge(45, [Number.NaN, 60])).toBeNull();
    expect(computeVwcGauge(45, [40, Number.NaN])).toBeNull();
    expect(computeVwcGauge(45, [Number.NaN, Number.NaN])).toBeNull();
    expect(computeVwcGauge(45, [Number.NEGATIVE_INFINITY, 60])).toBeNull();
    expect(computeVwcGauge(45, [40, Number.POSITIVE_INFINITY])).toBeNull();
    expect(computeVwcGauge(45, [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY])).toBeNull();
    expect(computeVwcGauge(45, [] as unknown as NumberBand)).toBeNull();
  });

  it("clamps target bounds and prevents band overflow past 100% or negative zero", () => {
    const lowClamp = computeVwcGauge(-0, [-0, 50]);
    expect(lowClamp).not.toBeNull();
    expect(Object.is(lowClamp?.targetLow, 0)).toBe(true);
    expect(Object.is(lowClamp?.scaleMin, 0)).toBe(true);
    expect(Object.is(lowClamp?.lowPct, 0)).toBe(true);
    expect(Object.is(lowClamp?.needlePct, 0)).toBe(true);
    expect(lowClamp?.status).toBe("in_band");

    const subZeroBand = computeVwcGauge(5, [-25, -5]);
    expect(subZeroBand).toEqual({
      scaleMin: 0,
      scaleMax: 20,
      targetLow: 0,
      targetHigh: 0,
      lowPct: 0,
      highPct: 0,
      widthPct: 2,
      needlePct: 25,
      status: "wet",
    });

    // Near-100% and at-100% target bands must satisfy lowPct + widthPct <= 100
    const nearTop = computeVwcGauge(99.9, [99.8, 100]);
    expect(nearTop).not.toBeNull();
    expect(nearTop!.lowPct + nearTop!.widthPct).toBeLessThanOrEqual(100 + 1e-12);
    expect(nearTop!.highPct).toBe(100);
    expect(nearTop!.status).toBe("in_band");

    const atTop = computeVwcGauge(100, [100, 100]);
    expect(atTop).not.toBeNull();
    expect(atTop!.lowPct).toBe(100);
    expect(atTop!.highPct).toBe(100);
    expect(atTop!.widthPct).toBe(0);
    expect(atTop!.lowPct + atTop!.widthPct).toBe(100);
    expect(atTop!.status).toBe("in_band");

    const overTop = computeVwcGauge(100, [110, 130]);
    expect(overTop?.targetLow).toBe(100);
    expect(overTop?.targetHigh).toBe(100);
    expect(overTop?.widthPct).toBe(0);

    // Mid-scale zero-span band still gets the 2% minimum visible width
    const pointMid = computeVwcGauge(50, [50, 50]);
    expect(pointMid?.lowPct).toBe(50);
    expect(pointMid?.widthPct).toBe(2);
    expect(pointMid?.status).toBe("in_band");
  });

  it("classifies exact band boundaries, out-of-range readings, unavailable states, and avoids aliasing", () => {
    const band: [number, number] = [35, 62];
    const atLow = computeVwcGauge(35, band);
    const atHigh = computeVwcGauge(62, band);
    expect(atLow?.status).toBe("in_band");
    expect(atHigh?.status).toBe("in_band");

    // Mutating the input band after computing geometry does not affect returned values
    band[0] = 10;
    band[1] = 20;
    expect(atLow?.targetLow).toBe(35);
    expect(atLow?.targetHigh).toBe(62);

    const belowZero = computeVwcGauge(-10, [35, 62]);
    expect(belowZero?.scaleMin).toBe(0);
    expect(belowZero?.needlePct).toBe(0);
    expect(belowZero?.status).toBe("dry");

    const aboveHundred = computeVwcGauge(120, [35, 62]);
    expect(aboveHundred?.scaleMax).toBe(100);
    expect(aboveHundred?.needlePct).toBe(100);
    expect(aboveHundred?.status).toBe("wet");

    for (const badVwc of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "45" as unknown as number,
    ]) {
      const g = computeVwcGauge(badVwc, [35, 62], false);
      expect(g?.status).toBe("unavailable");
      expect(g?.needlePct).toBeNull();
      expect(g?.scaleMin).toBe(15);
      expect(g?.scaleMax).toBe(82);
    }

    const flaggedUnavail = computeVwcGauge(50, [35, 62], true);
    expect(flaggedUnavail?.status).toBe("unavailable");
    expect(flaggedUnavail?.needlePct).toBeNull();
  });
});

describe("irrigation/helpers status icons and tones", () => {
  it("maps every known IrrigationZoneStatus value and fails closed on future lockouts", () => {
    const expectedIcons: Readonly<Record<string, string>> = {
      idle: "mdi:check-circle-outline",
      pulsing: "mdi:water",
      manual_pulse: "mdi:water",
      soaking: "mdi:timer-sand",
      dark_window_blocked: "mdi:weather-night",
      leak_sensor_unavailable: "mdi:water-alert-outline",
      sensor_unavailable: "mdi:water-alert-outline",
      locked_leak: "mdi:pipe-leak",
      locked_empty_reservoir: "mdi:cup-off-outline",
      locked_daily_cap: "mdi:timer-alert-outline",
      locked_pulse_watchdog: "mdi:alert-octagon-outline",
      locked_no_moisture_response: "mdi:water-remove-outline",
      standby: "mdi:pause-circle-outline",
    };

    for (const [status, icon] of Object.entries(expectedIcons)) {
      expect(zoneStatusIcon(status)).toBe(icon);
    }

    // Actuator unavailable supersedes excluded on non-locked statuses, never on locked_*
    expect(zoneStatusIcon("idle", true, true)).toBe("mdi:pump-off");
    expect(zoneStatusIcon("soaking", false, true)).toBe("mdi:pause-circle-outline");
    expect(zoneStatusIcon("locked_daily_cap", true, true)).toBe("mdi:timer-alert-outline");

    // Unknown future locked_* statuses fail closed to lock-alert rather than an ok checkmark
    expect(zoneStatusIcon("locked_dry_run")).toBe("mdi:lock-alert-outline");
    expect(zoneStatusIcon("locked_dry_run", true, false)).toBe("mdi:lock-alert-outline");
    expect(zoneStatusTone("ok", "locked_dry_run")).toBe("error");
  });

  it("blocks Object.prototype key leaks and normalizes whitespace or non-string statuses", () => {
    for (const protoKey of ["toString", "constructor", "__proto__", "valueOf", "hasOwnProperty"]) {
      expect(zoneStatusIcon(protoKey)).toBe("mdi:check-circle-outline");
      expect(zoneStatusTone("ok", protoKey)).toBe("ok");
    }

    expect(zoneStatusIcon("  locked_leak  ")).toBe("mdi:pipe-leak");
    expect(zoneStatusTone("ok", "  locked_leak  ")).toBe("error");
    expect(zoneStatusIcon(undefined as unknown as string)).toBe("mdi:check-circle-outline");
    expect(zoneStatusIcon(null as unknown as string)).toBe("mdi:check-circle-outline");
    expect(zoneStatusTone("ok", undefined as unknown as string)).toBe("ok");
    expect(zoneStatusTone("error", null as unknown as string)).toBe("error");
  });

  it("applies full severity and status precedence in zoneStatusTone", () => {
    const cases: readonly [IrrigationSeverity, string, boolean, boolean, string][] = [
      ["error", "idle", false, false, "error"],
      ["ok", "locked_leak", true, true, "error"],
      ["warning", "idle", false, false, "warn"],
      ["ok", "leak_sensor_unavailable", false, false, "warn"],
      ["ok", "sensor_unavailable", false, false, "warn"],
      ["ok", "idle", true, false, "warn"],
      ["ok", "idle", false, true, "warn"],
      ["active", "idle", false, false, "active"],
      ["ok", "pulsing", false, false, "active"],
      ["ok", "manual_pulse", false, false, "active"],
      ["info", "dark_window_blocked", false, false, "muted"],
      ["info", "standby", false, false, "muted"],
      ["ok", "standby", false, false, "muted"],
      ["info", "soaking", false, false, "info"],
      ["ok", "soaking", false, false, "info"],
      ["info", "future_info_status", false, false, "info"],
      ["ok", "idle", false, false, "ok"],
    ];
    for (const [severity, status, unavail, excluded, expected] of cases) {
      expect(zoneStatusTone(severity, status, unavail, excluded)).toBe(expected);
    }
  });
});

describe("irrigation/helpers duration, countdown, relative age, and lockout text formatting", () => {
  it("formats watering durations cleanly across NaN, -0, fractional, and 5-minute rollover boundaries", () => {
    expect(formatSecondsShort(Number.NaN, "en")).toBe("0 s");
    expect(formatSecondsShort(Number.POSITIVE_INFINITY, "de")).toBe("0 s");
    expect(formatSecondsShort(Number.NEGATIVE_INFINITY, "en")).toBe("0 s");
    expect(formatSecondsShort(-12, "en")).toBe("0 s");
    expect(formatSecondsShort(-0, "de")).toBe("0 s");
    expect(formatSecondsShort(0, "en")).toBe("0 s");
    expect(formatSecondsShort(0.04, "en")).toBe("0 s");
    expect(formatSecondsShort(0.5, "en")).toBe("0.5 s");
    expect(formatSecondsShort(0.5, "de-AT")).toBe("0,5 s");
    expect(formatSecondsShort(6, "de")).toBe("6 s");
    expect(formatSecondsShort(6.5, "de_CH")).toBe("6,5 s");
    expect(formatSecondsShort(9.94, "en")).toBe("9.9 s");
    expect(formatSecondsShort(9.96, "en")).toBe("10 s");
    expect(formatSecondsShort(10, "en")).toBe("10 s");
    expect(formatSecondsShort(299.4, "en")).toBe("299 s");
    // 299.5 rounds to 300 s and rolls over to 5m rather than rendering "300 s"
    expect(formatSecondsShort(299.5, "en")).toBe("5m");
    expect(formatSecondsShort(299.5, "de")).toBe("5\u00a0Min.");
    expect(formatSecondsShort(300, undefined)).toBe("5m");
    expect(formatSecondsShort(1840, "de-DE")).toBe("30\u00a0Min. 40\u00a0s");
    expect(formatSecondsShort(3660, "en")).toBe("1h 1m");
    expect(formatSecondsShort(3660, "de")).toBe("1\u00a0Std. 1\u00a0Min.");

    expect(formatDecimal(-0, 1, "de")).toBe("0,0");
    expect(formatDecimal(Number.NaN, 2, "en")).toBe("—");
  });

  it("handles non-finite clocks, boundaries, and German locales in countdown, interval, and relative past formatters", () => {
    const now = Date.parse("2026-12-18T20:00:00Z");

    expect(formatRemainingCountdown(null, now)).toBeNull();
    expect(formatRemainingCountdown("2026-12-18T20:00:10Z", Number.NaN)).toBeNull();
    expect(formatRemainingCountdown("2026-12-18T20:00:10Z", Number.POSITIVE_INFINITY)).toBeNull();
    expect(formatRemainingCountdown("2026-12-18T20:00:00Z", now)).toBeNull();
    expect(formatRemainingCountdown("2026-12-18T20:00:59.500Z", now, "en")).toBe("1m");
    expect(formatRemainingCountdown("2026-12-18T20:00:14Z", now, "de-CH")).toBe("14\u00a0s");

    expect(formatIntervalRemaining("2026-12-18T20:00:59.999Z", now, "en")).toBe("soon");
    expect(formatIntervalRemaining("2026-12-18T20:01:00Z", now, "en")).toBe("1m");
    expect(formatIntervalRemaining("2026-12-18T20:01:00Z", now, "de")).toBe("1\u00a0Min.");
    expect(formatIntervalRemaining("2026-12-18T20:05:00Z", Number.NaN, "en")).toBeNull();
    expect(formatIntervalRemaining("2026-12-18T20:00:00Z", now, "en")).toBeNull();

    expect(formatRelativePast("2026-12-18T20:05:00Z", now, EN)).toBe(EN.ago_just_now);
    expect(formatRelativePast("2026-12-18T19:45:00Z", now, DE)).toBe("vor 15\u00a0Min.");
    expect(formatRelativePast("2026-12-18T17:45:00Z", now, DE)).toBe(
      "vor 2\u00a0Std. 15\u00a0Min.",
    );
    expect(formatRelativePast("2026-12-18T19:00:00Z", Number.NaN, EN)).toBeNull();
    expect(formatRelativePast("not-a-date", now, EN)).toBeNull();
  });

  it("capitalizes German lockout reasons including umlauts and preserves astral symbols", () => {
    expect(formatLockoutReason("überlauf erkannt", "de")).toBe("Überlauf erkannt");
    expect(formatLockoutReason("  äußerer fehler  ", "de_AT")).toBe("Äußerer fehler");
    expect(formatLockoutReason("💧 leck erkannt", "de-DE")).toBe("💧 leck erkannt");
    expect(formatLockoutReason("  water leak detected  ", "en")).toBe("water leak detected");
    expect(formatLockoutReason("  water leak detected  ", undefined)).toBe("water leak detected");
    expect(formatLockoutReason("   ", "de")).toBe("");
    expect(formatLockoutReason(undefined, "de")).toBe("");
    expect(formatLockoutReason(123 as unknown as string, "de")).toBe("");
  });
});

describe("irrigation/helpers pulse bounds, interval scheduling, and budget tones", () => {
  it("normalizes effectivePulseSeconds across negative, -0, and non-finite inputs", () => {
    expect(effectivePulseSeconds(makeZone({ effective_pulse_seconds: 12.5 }))).toBe(12.5);
    expect(Object.is(effectivePulseSeconds(makeZone({ effective_pulse_seconds: 0 })), 0)).toBe(
      true,
    );
    expect(Object.is(effectivePulseSeconds(makeZone({ effective_pulse_seconds: -0 })), 0)).toBe(
      true,
    );
    expect(effectivePulseSeconds(makeZone({ effective_pulse_seconds: -3 }))).toBe(0);
    expect(effectivePulseSeconds(makeZone({ effective_pulse_seconds: Number.NaN }))).toBe(0);
    expect(
      effectivePulseSeconds(makeZone({ effective_pulse_seconds: Number.POSITIVE_INFINITY })),
    ).toBe(0);
    expect(
      effectivePulseSeconds(makeZone({ effective_pulse_seconds: "10" as unknown as number })),
    ).toBe(0);
  });

  it("enforces full backend safety, budget, pulse, and ISO validity parity in nextIntervalTargetIso", () => {
    const validIso = "2026-12-19T18:00:00Z";
    const baseInterval = makeZone({
      mode: "interval",
      next_interval_at_iso: `  ${validIso}  `,
    });

    expect(nextIntervalTargetIso(baseInterval, "autopilot")).toBe(validIso);
    expect(nextIntervalTargetIso(baseInterval, "manual")).toBe(validIso);
    expect(nextIntervalTargetIso(baseInterval)).toBe(validIso);

    // Every blocking safety, operating-mode, status, budget, pulse, and ISO condition suppresses it
    const suppressedCases: readonly [ReturnType<typeof makeZone>, string | undefined][] = [
      [makeZone({ mode: "moisture_autopilot", next_interval_at_iso: validIso }), "autopilot"],
      [makeZone({ mode: "interval", next_interval_at_iso: validIso }), "advisor"],
      [makeZone({ mode: "interval", next_interval_at_iso: validIso }), "standby"],
      [
        makeZone({ mode: "interval", is_locked: true, next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          is_locked: false,
          status: "locked_leak",
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", is_pulsing: true, next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", is_soaking: true, next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", leak_detected: true, next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          leak_sensor_unavailable: true,
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", reservoir_empty: true, next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", actuator_unavailable: true, next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", actuator_excluded: true, next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", status: "standby", next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          status: "leak_sensor_unavailable",
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          status: "sensor_unavailable",
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({ mode: "interval", status: "pulsing", next_interval_at_iso: validIso }),
        "autopilot",
      ],
      [makeZone({ mode: "interval", daily_max_s: 0, next_interval_at_iso: validIso }), "autopilot"],
      [
        makeZone({
          mode: "interval",
          daily_max_s: Number.NaN,
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          daily_runtime_s: Number.NaN,
          daily_max_s: 180,
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          daily_runtime_s: 180,
          daily_max_s: 180,
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          effective_pulse_seconds: 0,
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [
        makeZone({
          mode: "interval",
          effective_pulse_seconds: Number.NaN,
          next_interval_at_iso: validIso,
        }),
        "autopilot",
      ],
      [makeZone({ mode: "interval", next_interval_at_iso: null }), "autopilot"],
      [makeZone({ mode: "interval", next_interval_at_iso: "   " }), "autopilot"],
      [makeZone({ mode: "interval", next_interval_at_iso: "not-a-date" }), "autopilot"],
    ];

    for (const [zone, mode] of suppressedCases) {
      expect(nextIntervalTargetIso(zone, mode)).toBeNull();
    }
  });

  it("classifies dailyBudgetTone across threshold edges, zero/negative max, and non-finite values", () => {
    expect(dailyBudgetTone(0, 0)).toBe("error");
    expect(dailyBudgetTone(0, -0)).toBe("error");
    expect(dailyBudgetTone(10, -5)).toBe("error");
    expect(dailyBudgetTone(10, Number.NaN)).toBe("error");
    expect(dailyBudgetTone(10, Number.POSITIVE_INFINITY)).toBe("error");
    expect(dailyBudgetTone(10, Number.NEGATIVE_INFINITY)).toBe("error");

    expect(dailyBudgetTone(Number.NaN, 180)).toBe("ok");
    expect(dailyBudgetTone(Number.NEGATIVE_INFINITY, 180)).toBe("ok");
    expect(dailyBudgetTone(-10, 180)).toBe("ok");
    expect(dailyBudgetTone(-0, 180)).toBe("ok");
    expect(dailyBudgetTone(79.99, 180)).toBe("ok");
    expect(dailyBudgetTone(80, 180)).toBe("warn");
    expect(dailyBudgetTone(99.99, 180)).toBe("warn");
    expect(dailyBudgetTone(100, 180)).toBe("error");
    expect(dailyBudgetTone(150)).toBe("error");
    expect(dailyBudgetTone(Number.POSITIVE_INFINITY, 180)).toBe("error");
  });
});

describe("irrigation/helpers timer deadlines, boundary refreshes, and relative timestamps", () => {
  const now = Date.parse("2026-12-18T20:00:00Z");

  it("validates active deadlines and prevents pulsing zones from leaking stale soak deadlines", () => {
    expect(
      activeZoneDeadlineIso(
        makeZone({ is_pulsing: true, pulse_ends_at_iso: "  2026-12-18T20:01:00Z  " }),
      ),
    ).toBe("2026-12-18T20:01:00Z");

    // Active pulse with missing/invalid pulse_ends_at_iso must not fall back to soak_until_iso
    expect(
      activeZoneDeadlineIso(
        makeZone({
          is_pulsing: true,
          pulse_ends_at_iso: "not-a-date",
          is_soaking: true,
          soak_until_iso: "2026-12-18T20:05:00Z",
        }),
      ),
    ).toBeNull();

    expect(
      activeZoneDeadlineIso(makeZone({ is_soaking: true, soak_until_iso: "2026-12-18T20:05:00Z" })),
    ).toBe("2026-12-18T20:05:00Z");
    expect(activeZoneDeadlineIso(makeZone({ is_soaking: true, soak_until_iso: "   " }))).toBeNull();
    expect(activeZoneDeadlineIso(makeZone())).toBeNull();
  });

  it("checks active irrigation timers safely without spinning on invalid ISO strings or non-finite clocks", () => {
    const pulsingValid = makeZone({
      zone_id: "z_p",
      is_pulsing: true,
      pulse_ends_at_iso: "2026-12-18T20:01:00Z",
    });
    const pulsingGarbage = makeZone({
      zone_id: "z_bad",
      is_pulsing: true,
      pulse_ends_at_iso: "not-a-date",
    });
    const idleZone = makeZone({ zone_id: "z_idle" });

    expect(hasActiveIrrigationTimer([idleZone, pulsingGarbage])).toBe(false);
    expect(hasActiveIrrigationTimer([idleZone, pulsingValid])).toBe(true);
    expect(hasActiveIrrigationTimer([pulsingValid], now)).toBe(true);
    expect(hasActiveIrrigationTimer([pulsingValid], Date.parse("2026-12-18T20:01:00Z"))).toBe(
      false,
    );
    expect(hasActiveIrrigationTimer([pulsingValid], Number.NaN)).toBe(false);
    expect(hasActiveIrrigationTimer([pulsingValid], Number.NEGATIVE_INFINITY)).toBe(false);
    expect(hasActiveIrrigationTimer([pulsingValid], Number.POSITIVE_INFINITY)).toBe(false);
  });

  it("returns the earliest expired timer key across zones with grace clamping and non-finite clock guards", () => {
    const idle = makeZone({ zone_id: "z_idle" });
    const laterExpired = makeZone({
      zone_id: "z_later",
      is_pulsing: true,
      pulse_ends_at_iso: "2026-12-18T19:59:50Z",
    });
    const earlierExpired = makeZone({
      zone_id: "z_earlier",
      is_soaking: true,
      soak_until_iso: "2026-12-18T19:59:30Z",
    });
    const tiedEarlier = makeZone({
      zone_id: "z_tied",
      is_pulsing: true,
      pulse_ends_at_iso: "2026-12-18T19:59:30Z",
    });
    const inGrace = makeZone({
      zone_id: "z_grace",
      is_pulsing: true,
      pulse_ends_at_iso: "2026-12-18T19:59:59Z",
    });

    // Picks earliest expired deadline even when it appears later in the array; ties stay stable
    expect(expiredActiveTimerKey([idle, laterExpired, earlierExpired, tiedEarlier], now)).toBe(
      "z_earlier:2026-12-18T19:59:30Z",
    );

    // Grace period boundaries: exact 2000ms fires, 1999ms does not
    expect(expiredActiveTimerKey([inGrace], Date.parse("2026-12-18T20:00:00.999Z"))).toBeNull();
    expect(expiredActiveTimerKey([inGrace], Date.parse("2026-12-18T20:00:01.000Z"))).toBe(
      "z_grace:2026-12-18T19:59:59Z",
    );

    // Negative grace clamps to 0; non-finite grace falls back to 2000ms
    expect(expiredActiveTimerKey([inGrace], Date.parse("2026-12-18T19:59:59Z"), -5000)).toBe(
      "z_grace:2026-12-18T19:59:59Z",
    );
    expect(expiredActiveTimerKey([inGrace], Date.parse("2026-12-18T19:59:58.999Z"), -5000)).toBe(
      null,
    );
    expect(
      expiredActiveTimerKey([inGrace], Date.parse("2026-12-18T20:00:00.500Z"), Number.NaN),
    ).toBe(null);
    expect(
      expiredActiveTimerKey([inGrace], Date.parse("2026-12-18T20:00:01.000Z"), Number.NaN),
    ).toBe("z_grace:2026-12-18T19:59:59Z");

    // Non-finite clocks never trigger spurious boundary refreshes
    expect(expiredActiveTimerKey([earlierExpired], Number.NaN)).toBeNull();
    expect(expiredActiveTimerKey([earlierExpired], Number.POSITIVE_INFINITY)).toBeNull();
    expect(expiredActiveTimerKey([earlierExpired], Number.NEGATIVE_INFINITY)).toBeNull();
  });

  it("detects aging relative timestamps only for idle zones with finite clocks", () => {
    const recentLast = makeZone({ last_watered_iso: "2026-12-18T19:00:00Z" });
    const exact24h = makeZone({ last_watered_iso: "2026-12-17T20:00:00Z" });
    const slightFutureSkew = makeZone({ last_watered_iso: "2026-12-18T20:00:05Z" });
    const pulsingRecent = makeZone({
      is_pulsing: true,
      last_watered_iso: "2026-12-18T19:59:00Z",
    });
    const soakingRecent = makeZone({
      is_soaking: true,
      last_watered_iso: "2026-12-18T19:59:00Z",
    });
    const futureInterval = makeZone({
      mode: "interval",
      last_watered_iso: null,
      next_interval_at_iso: "2026-12-18T21:00:00Z",
    });
    const overdueIntervalOldLast = makeZone({
      mode: "interval",
      last_watered_iso: "2026-12-16T20:00:00Z",
      next_interval_at_iso: "2026-12-18T19:00:00Z",
    });
    const overdueIntervalRecentLast = makeZone({
      mode: "interval",
      last_watered_iso: "2026-12-18T18:30:00Z",
      next_interval_at_iso: "2026-12-18T19:00:00Z",
    });

    expect(hasRelativeWateringTimestamp([recentLast], Number.NaN)).toBe(false);
    expect(hasRelativeWateringTimestamp([recentLast], Number.NEGATIVE_INFINITY)).toBe(false);
    expect(hasRelativeWateringTimestamp([pulsingRecent, soakingRecent], now)).toBe(false);
    expect(hasRelativeWateringTimestamp([futureInterval], now, "autopilot")).toBe(true);
    expect(hasRelativeWateringTimestamp([futureInterval], now, "advisor")).toBe(false);
    expect(hasRelativeWateringTimestamp([overdueIntervalOldLast], now, "autopilot")).toBe(false);
    expect(hasRelativeWateringTimestamp([overdueIntervalRecentLast], now, "autopilot")).toBe(true);
    expect(hasRelativeWateringTimestamp([slightFutureSkew], now)).toBe(true);
    expect(hasRelativeWateringTimestamp([exact24h], now)).toBe(false);
    expect(hasRelativeWateringTimestamp([makeZone({ last_watered_iso: "bad" })], now)).toBe(false);
  });
});

describe("irrigation/helpers Water now disabled reason safety priority", () => {
  it("prioritizes P0 live floor leak ahead of lower-tier latched lockouts and covers all gates", () => {
    expect(waterNowDisabledReason(makeZone({ can_water_now: true }), "autopilot", EN)).toBeNull();

    // P0 live floor leak overrides lower-tier latched lockout (matching coordinator/irrigation.py)
    expect(
      waterNowDisabledReason(
        makeZone({
          can_water_now: false,
          is_locked: true,
          status: "locked_daily_cap",
          leak_detected: true,
        }),
        "autopilot",
        EN,
      ),
    ).toBe(EN.water_now_disabled_leak);

    // Status-based lockout and offline leak-sensor fallbacks work even if boolean mirrors lag
    expect(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, is_locked: false, status: "locked_pulse_watchdog" }),
        "autopilot",
        DE,
      ),
    ).toBe(DE.water_now_disabled_locked);

    expect(
      waterNowDisabledReason(
        makeZone({
          can_water_now: false,
          leak_sensor_unavailable: false,
          status: "leak_sensor_unavailable",
        }),
        "autopilot",
        DE,
      ),
    ).toBe(DE.water_now_disabled_leak_unavailable);

    // Zero or exceeded finite daily cap maps to daily cap; non-finite budget falls back honestly
    expect(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, daily_max_s: 0, daily_runtime_s: 0 }),
        "autopilot",
        EN,
      ),
    ).toBe(EN.water_now_disabled_cap);
    expect(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, daily_max_s: 180, daily_runtime_s: 200 }),
        "autopilot",
        EN,
      ),
    ).toBe(EN.water_now_disabled_cap);
    expect(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, daily_max_s: Number.NaN, daily_runtime_s: 0 }),
        "autopilot",
        EN,
      ),
    ).toBe(EN.water_now_disabled_unavailable);
    expect(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, daily_max_s: 180, daily_runtime_s: Number.NaN }),
        "autopilot",
        EN,
      ),
    ).toBe(EN.water_now_disabled_unavailable);
  });
});
