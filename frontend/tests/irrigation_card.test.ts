import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";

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
import { KrautControlIrrigationCard } from "../src/cards/irrigation/irrigation-card.ts";
import type { KrautControlTooltip } from "../src/components/tooltip.ts";
import { IRRIGATION_CARD_I18N } from "../src/generated/i18n/irrigation_card.ts";
import type {
  HassConnection,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
} from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeIrrigationPayload as makePayload,
  makeIrrigationZone as makeZone,
} from "./fixtures/payloads.ts";

const FIXED_NOW_ISO = "2026-12-18T20:00:00.000Z";
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);

function isoOffset(deltaMs: number): string {
  return new Date(FIXED_NOW_MS + deltaMs).toISOString();
}

interface Deferred<T = void> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolveFn: (value: T | PromiseLike<T>) => void = () => undefined;
  let rejectFn: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

function requireShadowRoot(el: HTMLElement): ShadowRoot {
  const root = el.shadowRoot;
  assert.ok(root, "expected element to have an open shadowRoot");
  return root;
}

function requireEl<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  assert.ok(el, `expected element matching selector: ${selector}`);
  return el;
}

const activeListenerCleanups: Array<() => void> = [];

function listenCustomDetail<T>(
  target: EventTarget,
  eventName: string,
  extract: (detail: unknown) => T | undefined,
): T[] {
  const recorded: T[] = [];
  const listener = (ev: Event): void => {
    if (!(ev instanceof CustomEvent)) return;
    const value = extract(ev.detail);
    if (value !== undefined) {
      recorded.push(value);
    }
  };
  target.addEventListener(eventName, listener);
  activeListenerCleanups.push(() => {
    target.removeEventListener(eventName, listener);
  });
  return recorded;
}

function extractStringProp(detail: unknown, key: string): string | undefined {
  if (typeof detail !== "object" || detail === null || !(key in detail)) {
    return undefined;
  }
  const value = Reflect.get(detail, key);
  return typeof value === "string" ? value : undefined;
}

function listenMoreInfo(target: EventTarget): string[] {
  return listenCustomDetail(target, "hass-more-info", (detail) =>
    extractStringProp(detail, "entityId"),
  );
}

function listenNotifications(target: EventTarget = window): string[] {
  return listenCustomDetail(target, "hass-notification", (detail) =>
    extractStringProp(detail, "message"),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXED_NOW_MS);
});

afterEach(() => {
  while (activeListenerCleanups.length > 0) {
    activeListenerCleanups.pop()?.();
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("pure irrigation helpers", () => {
  test("computeVwcGauge computes dynamic padded bands, dry/in-band/wet/unavailable states, and edge clamps", () => {
    // Dynamic ±20% padded window around [35, 62] -> [15, 82]
    const coco = computeVwcGauge(46.5, [35, 62], false);
    assert.ok(coco);
    assert.equal(coco.scaleMin, 15);
    assert.equal(coco.scaleMax, 82);
    assert.equal(coco.targetLow, 35);
    assert.equal(coco.targetHigh, 62);
    assert.equal(coco.status, "in_band");
    assert.ok(
      coco.needlePct !== null && coco.needlePct > coco.lowPct && coco.needlePct < coco.highPct,
    );

    // Dryback reading below padded scale expands lower window with 3% live margin
    const dry = computeVwcGauge(10, [45, 56], false);
    assert.ok(dry);
    assert.equal(dry.status, "dry");
    assert.equal(dry.scaleMin, 7);
    assert.equal(dry.scaleMax, 76);
    assert.ok(dry.needlePct !== null && dry.needlePct < dry.lowPct);

    // Wet reading above target band expands upper window cleanly
    const wet = computeVwcGauge(92, [50, 68], false);
    assert.ok(wet);
    assert.equal(wet.status, "wet");
    assert.equal(wet.scaleMax, 95);
    assert.ok(wet.needlePct !== null && wet.needlePct > wet.highPct);

    // Degenerate zero-width target band retains minimum 2% visual width without overflowing 100%
    const zeroWidth = computeVwcGauge(50, [50, 50], false);
    assert.ok(zeroWidth);
    assert.equal(zeroWidth.status, "in_band");
    assert.equal(zeroWidth.widthPct, 2);
    assert.ok(zeroWidth.lowPct + zeroWidth.widthPct <= 100);

    // Clamping near 0% and 100% never produces negative scale or >100% bounds
    const lowClamp = computeVwcGauge(0, [2, 10], false);
    assert.ok(lowClamp);
    assert.equal(lowClamp.scaleMin, 0);
    assert.equal(lowClamp.status, "dry");

    // Unavailable or non-finite VWC omits needle
    const unavail = computeVwcGauge(null, [35, 62], true);
    assert.ok(unavail);
    assert.equal(unavail.status, "unavailable");
    assert.equal(unavail.needlePct, null);

    const nanVwc = computeVwcGauge(Number.NaN, [35, 62], false);
    assert.ok(nanVwc);
    assert.equal(nanVwc.status, "unavailable");
    assert.equal(nanVwc.needlePct, null);

    // Invalid or inverted bands return null
    assert.equal(computeVwcGauge(50, null, false), null);
    assert.equal(computeVwcGauge(50, [60, 40], false), null);
    assert.equal(computeVwcGauge(50, [Number.NaN, 60], false), null);
  });

  test("zoneStatusIcon and zoneStatusTone map all 13 statuses, actuator faults, and unknown fail-closed keys", () => {
    const expectedIcons: ReadonlyArray<readonly [string, string]> = [
      ["idle", "mdi:check-circle-outline"],
      ["pulsing", "mdi:water"],
      ["manual_pulse", "mdi:water"],
      ["soaking", "mdi:timer-sand"],
      ["dark_window_blocked", "mdi:weather-night"],
      ["leak_sensor_unavailable", "mdi:water-alert-outline"],
      ["sensor_unavailable", "mdi:water-alert-outline"],
      ["locked_leak", "mdi:pipe-leak"],
      ["locked_empty_reservoir", "mdi:cup-off-outline"],
      ["locked_daily_cap", "mdi:timer-alert-outline"],
      ["locked_pulse_watchdog", "mdi:alert-octagon-outline"],
      ["locked_no_moisture_response", "mdi:water-remove-outline"],
      ["standby", "mdi:pause-circle-outline"],
    ];
    for (const [status, icon] of expectedIcons) {
      assert.equal(zoneStatusIcon(status), icon, `unexpected icon for status "${status}"`);
    }

    // Actuator faults override non-locked icons, never locked P0 icons
    assert.equal(zoneStatusIcon("idle", true, false), "mdi:pump-off");
    assert.equal(zoneStatusIcon("idle", false, true), "mdi:pause-circle-outline");
    assert.equal(zoneStatusIcon("locked_leak", true, false), "mdi:pipe-leak");
    assert.equal(zoneStatusIcon("locked_empty_reservoir", false, true), "mdi:cup-off-outline");

    // Unknown locked_* fails closed with lock-alert icon; prototype keys stay safe
    assert.equal(zoneStatusIcon("locked_future_guard"), "mdi:lock-alert-outline");
    assert.equal(zoneStatusIcon("unknown_future"), "mdi:check-circle-outline");
    assert.equal(zoneStatusIcon("constructor"), "mdi:check-circle-outline");
    assert.equal(zoneStatusIcon("toString"), "mdi:check-circle-outline");

    // Semantic tones across severity, status, and actuator health
    assert.equal(zoneStatusTone("error", "locked_leak"), "error");
    assert.equal(zoneStatusTone("ok", "locked_future_guard"), "error");
    assert.equal(zoneStatusTone("warning", "leak_sensor_unavailable"), "warn");
    assert.equal(zoneStatusTone("warning", "sensor_unavailable"), "warn");
    assert.equal(zoneStatusTone("ok", "sensor_unavailable"), "warn");
    assert.equal(zoneStatusTone("ok", "idle", true, false), "warn");
    assert.equal(zoneStatusTone("ok", "idle", false, true), "warn");
    assert.equal(zoneStatusTone("active", "pulsing"), "active");
    assert.equal(zoneStatusTone("ok", "manual_pulse"), "active");
    assert.equal(zoneStatusTone("info", "soaking"), "info");
    assert.equal(zoneStatusTone("info", "dark_window_blocked"), "muted");
    assert.equal(zoneStatusTone("ok", "standby"), "muted");
    assert.equal(zoneStatusTone("ok", "idle"), "ok");
  });

  test("formatDecimal, formatSecondsShort, formatLockoutReason, countdown, interval, and relative past in EN and DE", () => {
    assert.equal(formatDecimal(1.85, 2, "en"), "1.85");
    assert.equal(formatDecimal(1.85, 2, "de"), "1,85");
    assert.equal(formatSecondsShort(36, "en"), "36 s");
    assert.equal(formatSecondsShort(6.5, "de"), "6,5 s");
    assert.equal(formatSecondsShort(299.6, "en"), "5m");
    assert.equal(formatSecondsShort(300, "en"), "5m");
    assert.equal(formatSecondsShort(1840, "en"), "30m 40s");
    assert.equal(formatSecondsShort(300, "de"), "5\u00a0Min.");
    assert.equal(formatSecondsShort(1840, "de"), "30\u00a0Min. 40\u00a0s");
    assert.equal(formatSecondsShort(Number.NaN, "en"), "0 s");

    assert.equal(
      formatLockoutReason("kein Bodenfeuchte-Anstieg nach Bewässerung", "de"),
      "Kein Bodenfeuchte-Anstieg nach Bewässerung",
    );
    assert.equal(formatLockoutReason("water leak detected", "en"), "water leak detected");
    assert.equal(formatLockoutReason(null, "de"), "");

    assert.equal(formatRemainingCountdown("2026-12-18T20:00:14Z", FIXED_NOW_MS), "14 s");
    assert.equal(formatRemainingCountdown("2026-12-18T20:04:12Z", FIXED_NOW_MS), "4m 12s");
    assert.equal(formatRemainingCountdown("2026-12-18T20:05:00Z", FIXED_NOW_MS), "5m");
    assert.equal(formatRemainingCountdown("2026-12-18T21:15:00Z", FIXED_NOW_MS), "1h 15m");
    assert.equal(formatRemainingCountdown("2026-12-18T22:00:00Z", FIXED_NOW_MS), "2h");
    assert.equal(formatRemainingCountdown("2026-12-18T20:00:14Z", FIXED_NOW_MS, "de"), "14\u00a0s");
    assert.equal(
      formatRemainingCountdown("2026-12-18T20:04:12Z", FIXED_NOW_MS, "de"),
      "4\u00a0Min. 12\u00a0s",
    );
    assert.equal(
      formatRemainingCountdown("2026-12-18T20:05:00Z", FIXED_NOW_MS, "de"),
      "5\u00a0Min.",
    );
    assert.equal(
      formatRemainingCountdown("2026-12-18T21:15:00Z", FIXED_NOW_MS, "de"),
      "1\u00a0Std. 15\u00a0Min.",
    );
    assert.equal(
      formatRemainingCountdown("2026-12-18T22:00:00Z", FIXED_NOW_MS, "de"),
      "2\u00a0Std.",
    );
    assert.equal(formatRemainingCountdown("2026-12-18T19:59:00Z", FIXED_NOW_MS), null);
    assert.equal(formatRemainingCountdown("not-a-date", FIXED_NOW_MS), null);

    assert.equal(formatIntervalRemaining("2026-12-18T20:00:42Z", FIXED_NOW_MS, "en"), "soon");
    assert.equal(formatIntervalRemaining("2026-12-18T20:15:00Z", FIXED_NOW_MS, "en"), "15m");
    assert.equal(
      formatIntervalRemaining("2026-12-18T20:15:00Z", FIXED_NOW_MS, "de"),
      "15\u00a0Min.",
    );
    assert.equal(formatIntervalRemaining("2026-12-18T21:30:00Z", FIXED_NOW_MS, "en"), "1h 30m");
    assert.equal(
      formatIntervalRemaining("2026-12-18T22:00:00Z", FIXED_NOW_MS, "de"),
      "2\u00a0Std.",
    );
    assert.equal(formatIntervalRemaining("2026-12-18T19:59:00Z", FIXED_NOW_MS, "en"), null);
    assert.equal(formatIntervalRemaining(null, FIXED_NOW_MS, "en"), null);

    const enLabels = IRRIGATION_CARD_I18N.en;
    assert.equal(
      formatRelativePast("2026-12-18T19:59:40Z", FIXED_NOW_MS, enLabels),
      enLabels.ago_just_now,
    );
    assert.equal(formatRelativePast("2026-12-18T19:45:00Z", FIXED_NOW_MS, enLabels), "15 min ago");
    assert.equal(formatRelativePast("2026-12-18T18:00:00Z", FIXED_NOW_MS, enLabels), "2 h ago");
    assert.equal(
      formatRelativePast("2026-12-18T17:45:00Z", FIXED_NOW_MS, enLabels),
      "2 h 15 min ago",
    );
    assert.equal(formatRelativePast("2026-12-16T20:00:00Z", FIXED_NOW_MS, enLabels), "2 d ago");
    assert.equal(formatRelativePast(null, FIXED_NOW_MS, enLabels), null);

    const deLabels = IRRIGATION_CARD_I18N.de;
    assert.equal(
      formatRelativePast("2026-12-18T17:45:00Z", FIXED_NOW_MS, deLabels),
      "vor 2\u00a0Std. 15\u00a0Min.",
    );

    assert.equal(
      hasRelativeWateringTimestamp(
        [makeZone({ last_watered_iso: "2026-12-18T19:00:00Z" })],
        FIXED_NOW_MS,
      ),
      true,
    );
    assert.equal(
      hasRelativeWateringTimestamp(
        [makeZone({ last_watered_iso: "2026-12-16T19:00:00Z" })],
        FIXED_NOW_MS,
      ),
      false,
    );
    assert.equal(
      hasRelativeWateringTimestamp([makeZone({ last_watered_iso: null })], FIXED_NOW_MS),
      false,
    );
    assert.equal(
      hasRelativeWateringTimestamp(
        [
          makeZone({
            mode: "interval",
            last_watered_iso: null,
            next_interval_at_iso: "2026-12-18T21:00:00Z",
          }),
        ],
        FIXED_NOW_MS,
        "autopilot",
      ),
      true,
    );
    assert.equal(hasRelativeWateringTimestamp([makeZone()], Number.NaN), false);
  });

  test("effectivePulseSeconds, nextIntervalTargetIso, dailyBudgetTone, timers, and P0 waterNowDisabledReason precedence", () => {
    const L = IRRIGATION_CARD_I18N.en;

    assert.equal(effectivePulseSeconds(makeZone({ effective_pulse_seconds: 8 })), 8);
    assert.equal(effectivePulseSeconds(makeZone({ effective_pulse_seconds: -5 })), 0);
    assert.equal(effectivePulseSeconds(makeZone({ effective_pulse_seconds: Number.NaN })), 0);

    const targetIso = "2026-12-19T18:00:00Z";
    assert.equal(
      nextIntervalTargetIso(
        makeZone({ mode: "interval", next_interval_at_iso: targetIso }),
        "autopilot",
      ),
      targetIso,
    );

    const suppressedCases: ReadonlyArray<
      readonly [string, Partial<IrrigationZonePayload>, string | undefined]
    > = [
      ["missing timestamp", { mode: "interval", next_interval_at_iso: null }, "autopilot"],
      ["moisture mode", { mode: "moisture_autopilot", next_interval_at_iso: targetIso }, undefined],
      [
        "locked zone",
        { mode: "interval", is_locked: true, next_interval_at_iso: targetIso },
        undefined,
      ],
      [
        "leak_sensor_unavailable status",
        { mode: "interval", status: "leak_sensor_unavailable", next_interval_at_iso: targetIso },
        undefined,
      ],
      [
        "leak_sensor_unavailable flag",
        { mode: "interval", leak_sensor_unavailable: true, next_interval_at_iso: targetIso },
        "autopilot",
      ],
      [
        "sensor_unavailable status",
        { mode: "interval", status: "sensor_unavailable", next_interval_at_iso: targetIso },
        "autopilot",
      ],
      [
        "reservoir_empty",
        { mode: "interval", reservoir_empty: true, next_interval_at_iso: targetIso },
        "autopilot",
      ],
      [
        "actuator_unavailable",
        { mode: "interval", actuator_unavailable: true, next_interval_at_iso: targetIso },
        undefined,
      ],
      [
        "actuator_excluded",
        { mode: "interval", actuator_excluded: true, next_interval_at_iso: targetIso },
        undefined,
      ],
      [
        "daily cap reached",
        {
          mode: "interval",
          daily_runtime_s: 180,
          daily_max_s: 180,
          next_interval_at_iso: targetIso,
        },
        "autopilot",
      ],
      ["advisor mode", { mode: "interval", next_interval_at_iso: targetIso }, "advisor"],
      ["standby mode", { mode: "interval", next_interval_at_iso: targetIso }, "standby"],
    ];
    for (const [label, overrides, mode] of suppressedCases) {
      assert.equal(
        nextIntervalTargetIso(makeZone(overrides), mode),
        null,
        `expected nextIntervalTargetIso to be null for ${label}`,
      );
    }

    assert.equal(dailyBudgetTone(50), "ok");
    assert.equal(dailyBudgetTone(50, 180), "ok");
    assert.equal(dailyBudgetTone(0, 0), "error");
    assert.equal(dailyBudgetTone(85), "warn");
    assert.equal(dailyBudgetTone(100), "error");

    assert.equal(hasActiveIrrigationTimer([makeZone()], FIXED_NOW_MS), false);
    const activePulse = makeZone({
      zone_id: "z_pulse",
      is_pulsing: true,
      pulse_ends_at_iso: "2026-12-18T20:01:00Z",
    });
    const activeSoak = makeZone({
      zone_id: "z_soak",
      is_soaking: true,
      soak_until_iso: "2026-12-18T20:00:30Z",
    });
    assert.equal(activeZoneDeadlineIso(activePulse), "2026-12-18T20:01:00Z");
    assert.equal(activeZoneDeadlineIso(activeSoak), "2026-12-18T20:00:30Z");
    assert.equal(hasActiveIrrigationTimer([activePulse], FIXED_NOW_MS), true);
    assert.equal(
      hasActiveIrrigationTimer([activePulse], Date.parse("2026-12-18T20:02:00Z")),
      false,
    );
    assert.equal(hasActiveIrrigationTimer([activePulse], Number.NaN), false);
    assert.equal(expiredActiveTimerKey([activePulse, activeSoak], FIXED_NOW_MS), null);
    assert.equal(expiredActiveTimerKey([activePulse], Number.NaN), null);
    // Earliest expired deadline wins when multiple zones pass grace period
    assert.equal(
      expiredActiveTimerKey([activePulse, activeSoak], Date.parse("2026-12-18T20:01:05Z")),
      "z_soak:2026-12-18T20:00:30Z",
    );

    assert.equal(waterNowDisabledReason(makeZone(), "autopilot", L), null);
    assert.equal(
      waterNowDisabledReason(makeZone({ can_water_now: false, is_pulsing: true }), "autopilot", L),
      L.water_now_running,
    );
    // P0 live floor leak outranks latched lockout reason
    assert.equal(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, leak_detected: true, is_locked: true }),
        "autopilot",
        L,
      ),
      L.water_now_disabled_leak,
    );
    assert.equal(
      waterNowDisabledReason(makeZone({ can_water_now: false, is_locked: true }), "autopilot", L),
      L.water_now_disabled_locked,
    );
    assert.equal(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, leak_sensor_unavailable: true }),
        "autopilot",
        L,
      ),
      L.water_now_disabled_leak_unavailable,
    );
    assert.equal(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, reservoir_empty: true }),
        "autopilot",
        L,
      ),
      L.water_now_disabled_reservoir,
    );
    assert.equal(
      waterNowDisabledReason(makeZone({ can_water_now: false }), "advisor", L),
      L.water_now_disabled_advisor,
    );
    assert.equal(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, actuator_unavailable: true }),
        "autopilot",
        L,
      ),
      L.water_now_disabled_actuator_unavailable,
    );
    assert.equal(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, actuator_excluded: true }),
        "autopilot",
        L,
      ),
      L.water_now_disabled_actuator_excluded,
    );
    assert.equal(
      waterNowDisabledReason(
        makeZone({ can_water_now: false, daily_runtime_s: 180, daily_max_s: 180 }),
        "autopilot",
        L,
      ),
      L.water_now_disabled_cap,
    );
    assert.equal(
      waterNowDisabledReason(makeZone({ can_water_now: false, entities: {} }), "autopilot", L),
      L.water_now_disabled_unavailable,
    );
  });
});

describe("KrautControlIrrigationCard lifecycle, metadata, and multi-zone rendering", () => {
  test("exposes card metadata, dynamic getCardSize bounds, waiting, skeleton, error-retry, empty, and not-found states", async () => {
    const stub = KrautControlIrrigationCard.getStubConfig();
    assert.equal(stub.type, "custom:kraut-control-irrigation-card");
    const configForm = KrautControlIrrigationCard.getConfigForm();
    assert.ok(Array.isArray(configForm.schema));

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "  Flower Tent 1  ", show_header: true },
    });
    const root = requireShadowRoot(card);

    // Waiting state before hass is attached
    assert.equal(
      requireEl(root, ".kc-empty-state").textContent?.trim(),
      IRRIGATION_CARD_I18N.en.waiting,
    );
    assert.equal(card.getCardSize(), 3);
    assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto" });

    // Pending initial WS call -> skeleton with aria-busy="true" and trimmed growbox badge
    const firstCall = createDeferred<IrrigationOverviewPayload>();
    let wsCalls = 0;
    let activeResponse: IrrigationOverviewPayload = makePayload({
      zones: [
        makeZone({ zone_id: "z1" }),
        makeZone({ zone_id: "z2" }),
        makeZone({ zone_id: "z3" }),
        makeZone({ zone_id: "z4" }),
        makeZone({ zone_id: "z5" }),
      ],
    });
    const { hass } = createMockHass({
      callWS: async () => {
        wsCalls += 1;
        if (wsCalls === 1) {
          return await firstCall.promise;
        }
        return activeResponse;
      },
    });

    card.hass = hass;
    await settle(card);
    const busyCard = requireEl(root, 'ha-card[aria-busy="true"]');
    assert.equal(busyCard.getAttribute("role"), "status");
    assert.equal(busyCard.getAttribute("aria-label"), IRRIGATION_CARD_I18N.en.loading);
    assert.ok(root.querySelector(".kc-skeleton"));
    assert.equal(requireEl(root, ".kc-badge").textContent?.trim(), "Flower Tent 1");

    // Reject -> error box + Retry button recovers cleanly
    firstCall.reject(new Error("ws timeout"));
    await settle(card);
    assert.ok(requireEl(root, ".kc-error-box").textContent?.includes("ws timeout"));

    requireEl<HTMLButtonElement>(root, ".kc-retry-btn").click();
    await settle(card);
    assert.equal(root.querySelectorAll(".irr-zone").length, 5);
    // 5 zones * 2 + 1 = 11 -> clamped to 8
    assert.equal(card.getCardSize(), 8);

    // Push empty zones & not-found states cleanly
    const mockPush = createMockHass<IrrigationOverviewPayload>({ subscribe: "manual" });
    card.hass = mockPush.hass;
    await settle(card);
    mockPush.pushEvent(makePayload({ zones: [] }));
    await settle(card);
    assert.equal(card.getCardSize(), 2);
    assert.equal(
      requireEl(root, ".kc-empty-state").textContent?.trim(),
      IRRIGATION_CARD_I18N.en.empty_zones,
    );

    mockPush.pushEvent({ found: false, language: "en", zones: [], empty_message: "Custom empty" });
    await settle(card);
    assert.equal(requireEl(root, ".kc-empty-state").textContent?.trim(), "Custom empty");

    mockPush.pushEvent({ found: false, language: "en", zones: [] });
    await settle(card);
    assert.equal(
      requireEl(root, ".kc-empty-state").textContent?.trim(),
      IRRIGATION_CARD_I18N.en.empty_growbox,
    );

    // Keep activeResponse aligned for 1-zone size calculation
    activeResponse = makePayload({ zones: [makeZone()] });
    mockPush.pushEvent(activeResponse);
    await settle(card);
    assert.equal(card.getCardSize(), 3);
  });

  test("renders multi-zone VWC dryback states, EC/pH/water-temp chips, daily budget, and more-info drilldowns", async () => {
    const payload = makePayload({
      server_now_utc: FIXED_NOW_ISO,
      zones: [
        makeZone({
          zone_id: "zone_1",
          name: "Coco Drip Zone",
          vwc_pct: 46.5,
          target_vwc_band: [35, 62],
          last_watered_iso: isoOffset(-2 * 3_600_000),
          daily_runtime_s: 36,
          daily_max_s: 180,
          daily_budget_pct: 20,
        }),
        makeZone({
          zone_id: "zone_2",
          name: "Dryback Pot",
          substrate: "coco_rockwool",
          substrate_label: "Coco / Rockwool",
          mode: "moisture_autopilot",
          mode_label: "Pulse & Soak",
          vwc_pct: 29.4,
          target_vwc_band: [35, 55],
          daily_runtime_s: 150,
          daily_max_s: 180,
          daily_budget_pct: 83.3,
          ec: {
            value: 0.95,
            min: 1.2,
            max: 2.4,
            unit: "mS/cm",
            status: "low",
            entity_id: "sensor.dryback_ec",
          },
          ph: {
            value: null,
            min: 5.5,
            max: 6.5,
            unit: "",
            status: "unavailable",
            entity_id: null,
          },
          water_temp: null,
        }),
        makeZone({
          zone_id: "zone_3",
          name: "Saturated Tray",
          vwc_pct: 74.2,
          target_vwc_band: [40, 65],
          ec: null,
          ph: null,
          water_temp: null,
        }),
        makeZone({
          zone_id: "zone_4",
          name: "Interval Soil Bed",
          substrate: "standard_soil",
          substrate_label: "Standard Soil",
          mode: "interval",
          mode_label: "Interval (24h)",
          has_vwc_sensor: false,
          vwc_pct: null,
          last_watered_iso: null,
          ec: null,
          ph: null,
          water_temp: null,
        }),
      ],
    });

    const { hass } = createMockHass({ payload });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1", show_header: true },
      hass,
    });
    const root = requireShadowRoot(card);
    assert.equal(root.querySelectorAll(".irr-zone").length, 4);

    // Zone 1: in-band VWC, daily budget, and EC/pH/water-temp chips (with high drift arrow & range)
    const z1Vwc = requireEl(root, '[data-vwc-zone="zone_1"]');
    assert.equal(requireEl(z1Vwc, ".irr-vwc-val").textContent?.trim(), "46.5%");
    assert.equal(requireEl(z1Vwc, ".irr-vwc-target").textContent?.trim(), "Target 35–62%");
    assert.ok(z1Vwc.querySelector(".kc-chip.is-ok")?.textContent?.includes("In target"));
    assert.ok(z1Vwc.querySelector(".irr-gauge-needle.is-in_band"));
    assert.equal(
      requireEl(root, '[data-zone-id="zone_1"] .irr-budget-text')
        .textContent?.replace(/\s+/g, " ")
        .trim(),
      "Today: 36 s / 180 s",
    );

    const ec1 = requireEl<HTMLButtonElement>(root, '[data-zone-id="zone_1"] [data-chip="ec"]');
    assert.equal(requireEl(ec1, ".irr-chip-val").textContent?.trim(), "1.85 mS/cm");
    assert.equal(ec1.classList.contains("is-drift"), false);

    const ph1 = requireEl<HTMLButtonElement>(root, '[data-zone-id="zone_1"] [data-chip="ph"]');
    assert.equal(requireEl(ph1, ".irr-chip-val").textContent?.trim(), "5.95");
    assert.equal(requireEl(ph1, "ha-icon").getAttribute("icon"), "mdi:flask-outline");

    const wt1 = requireEl<HTMLButtonElement>(
      root,
      '[data-zone-id="zone_1"] [data-chip="water_temp"]',
    );
    assert.equal(wt1.classList.contains("is-drift"), true);
    assert.equal(requireEl(wt1, ".irr-chip-val").textContent?.trim(), "25.4 °C");
    assert.equal(requireEl(wt1, ".irr-chip-arrow").textContent?.trim(), "↑");
    assert.equal(requireEl(wt1, ".irr-chip-range").textContent?.trim(), "(16.0–24.0)");

    // Zone 2: dryback dry state, warn budget fill, low EC drift arrow ↓, unavailable disabled pH chip
    const z2Vwc = requireEl(root, '[data-vwc-zone="zone_2"]');
    assert.equal(requireEl(z2Vwc, ".irr-vwc-val").textContent?.trim(), "29.4%");
    assert.ok(z2Vwc.querySelector(".kc-chip.is-warn")?.textContent?.includes("Dry"));
    assert.ok(z2Vwc.querySelector(".irr-gauge-needle.is-dry"));
    assert.ok(root.querySelector('[data-zone-id="zone_2"] .irr-budget-fill.is-warn.has-usage'));

    const ec2 = requireEl<HTMLButtonElement>(root, '[data-zone-id="zone_2"] [data-chip="ec"]');
    assert.equal(ec2.classList.contains("is-drift"), true);
    assert.equal(requireEl(ec2, ".irr-chip-arrow").textContent?.trim(), "↓");
    assert.equal(requireEl(ec2, ".irr-chip-range").textContent?.trim(), "(1.20–2.40)");
    assert.ok(ec2.getAttribute("aria-label")?.includes("below range"));

    const ph2 = requireEl<HTMLButtonElement>(root, '[data-zone-id="zone_2"] [data-chip="ph"]');
    assert.equal(ph2.disabled, true);
    assert.equal(ph2.classList.contains("is-unavailable"), true);
    assert.equal(requireEl(ph2, ".irr-chip-val").textContent?.trim(), "—");

    // Zone 3: wet VWC state above band
    const z3Vwc = requireEl(root, '[data-vwc-zone="zone_3"]');
    assert.ok(z3Vwc.querySelector(".kc-chip.is-info")?.textContent?.includes("Wet"));
    assert.ok(z3Vwc.querySelector(".irr-gauge-needle.is-wet"));

    // Zone 4: interval-only without VWC sensor or reservoir chips
    assert.equal(root.querySelector('[data-vwc-zone="zone_4"]'), null);
    assert.equal(root.querySelector('[data-zone-id="zone_4"] .irr-chips'), null);
    assert.ok(
      requireEl(root, '[data-zone-id="zone_4"] .irr-state-line').textContent?.includes(
        "Not watered yet",
      ),
    );

    // Clicking zone ident, VWC button, VWC gauge, budget button, and EC chip dispatches hass-more-info
    const moreInfoIds = listenMoreInfo(card);
    requireEl<HTMLButtonElement>(root, '[data-zone-ident="zone_1"]').click();
    requireEl<HTMLButtonElement>(root, '[data-vwc-zone="zone_1"] .irr-vwc-btn').click();
    requireEl<HTMLButtonElement>(root, '[data-vwc-zone="zone_1"] .irr-gauge').click();
    requireEl<HTMLButtonElement>(root, '[data-zone-id="zone_1"] .irr-budget-btn').click();
    ec1.click();
    assert.deepEqual(moreInfoIds, [
      "sensor.coco_drip_status",
      "sensor.coco_drip_vwc",
      "sensor.coco_drip_vwc",
      "sensor.coco_drip_daily",
      "sensor.coco_ec",
    ]);
  });

  test("renders custom_vwc_override target labels and tooltips in EN and DE", async () => {
    const initialPayload = makePayload({
      language: "en",
      zones: [
        makeZone({
          zone_id: "z_custom",
          mode: "moisture_autopilot",
          target_vwc_band: [28, 44],
          custom_vwc_override: true,
        }),
        makeZone({
          zone_id: "z_interval_custom",
          mode: "interval",
          target_vwc_band: [30, 50],
          custom_vwc_override: true,
        }),
      ],
    });
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
      payload: initialPayload,
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1" },
      hass,
    });
    pushEvent(initialPayload);
    await settle(card);
    const root = requireShadowRoot(card);

    assert.equal(
      requireEl(root, '[data-vwc-zone="z_custom"] .irr-vwc-target').textContent?.trim(),
      "Custom 28–44%",
    );
    const z1Tip = requireEl<KrautControlTooltip>(root, '[data-vwc-zone="z_custom"] kc-tooltip');
    assert.ok(z1Tip.text.includes("Custom zone VWC band (28–44%)"));
    assert.equal(z1Tip.label, "VWC target band info");

    const z2Tip = requireEl<KrautControlTooltip>(
      root,
      '[data-vwc-zone="z_interval_custom"] kc-tooltip',
    );
    assert.ok(z2Tip.text.includes("Custom zone VWC reference band (30–50%)"));

    card.setConfig({ growbox: "Flower Tent 1", language: "de" });
    await settle(card);
    pushEvent(
      makePayload({
        language: "de",
        zones: [
          makeZone({
            zone_id: "z_custom",
            target_vwc_band: [28.5, 44.5],
            custom_vwc_override: true,
          }),
        ],
      }),
    );
    await settle(card);
    assert.equal(
      requireEl(root, '[data-vwc-zone="z_custom"] .irr-vwc-target').textContent?.trim(),
      "Eigen 28,5–44,5\u00a0%",
    );
    const z1TipDe = requireEl<KrautControlTooltip>(root, '[data-vwc-zone="z_custom"] kc-tooltip');
    assert.equal(z1TipDe.label, "Info zum VWC-Zielband");
    assert.ok(z1TipDe.text.includes("Eigenes Zonen-VWC-Band (28,5–44,5\u00a0%)"));
  });

  test("formats German multi-zone telemetry, interval forecasts, and capitalized lockout reasons", async () => {
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      language: "de",
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Blütezelt 1", language: "de", show_header: true },
      hass,
    });
    pushEvent(
      makePayload({
        growbox: "Blütezelt 1",
        language: "de",
        operating_mode: "autopilot",
        server_now_utc: FIXED_NOW_ISO,
        zones: [
          makeZone({
            zone_id: "z_de_coco",
            name: "Coco Tropfzone",
            vwc_pct: 46.5,
            target_vwc_band: [35, 62],
            last_watered_iso: isoOffset(-2 * 3_600_000),
            daily_runtime_s: 36,
            daily_max_s: 180,
          }),
          makeZone({
            zone_id: "z_de_future",
            mode: "interval",
            mode_label: "Intervall (24h)",
            has_vwc_sensor: false,
            last_watered_iso: isoOffset(-2 * 3_600_000),
            next_interval_at_iso: isoOffset(3 * 3_600_000),
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_de_soon",
            mode: "interval",
            mode_label: "Intervall (24h)",
            has_vwc_sensor: false,
            last_watered_iso: isoOffset(-23.99 * 3_600_000),
            next_interval_at_iso: isoOffset(35_000),
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_de_due",
            mode: "interval",
            mode_label: "Intervall (24h)",
            has_vwc_sensor: false,
            last_watered_iso: isoOffset(-26 * 3_600_000),
            next_interval_at_iso: isoOffset(-3_600_000),
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_de_locked",
            name: "Erde Beet",
            status: "locked_no_moisture_response",
            status_label: "Gesperrt (kein Feuchteanstieg)",
            severity: "error",
            is_locked: true,
            lockout_reason: "kein Bodenfeuchte-Anstieg nach Bewässerung",
            can_water_now: false,
            can_reset_lockout: true,
          }),
        ],
      }),
    );
    await settle(card);
    const root = requireShadowRoot(card);

    // German heading, decimal comma formatting, NBSP units, and localized CTA labels
    assert.equal(
      requireEl(root, ".kc-card-title").textContent?.trim(),
      IRRIGATION_CARD_I18N.de.heading,
    );
    assert.equal(
      requireEl(root, '[data-vwc-zone="z_de_coco"] .irr-vwc-val').textContent?.trim(),
      "46,5\u00a0%",
    );
    assert.equal(
      requireEl(root, '[data-vwc-zone="z_de_coco"] .irr-vwc-target').textContent?.trim(),
      "Ziel 35–62\u00a0%",
    );
    assert.equal(
      requireEl(
        root,
        '[data-zone-id="z_de_coco"] [data-chip="ec"] .irr-chip-val',
      ).textContent?.trim(),
      "1,85 mS/cm",
    );
    assert.equal(
      requireEl(
        root,
        '[data-zone-id="z_de_coco"] [data-chip="ph"] .irr-chip-val',
      ).textContent?.trim(),
      "5,95",
    );
    assert.equal(
      requireEl(
        root,
        '[data-zone-id="z_de_coco"] [data-chip="water_temp"] .irr-chip-val',
      ).textContent?.trim(),
      "25,4 °C",
    );
    assert.equal(
      requireEl(
        root,
        '[data-zone-id="z_de_coco"] [data-chip="water_temp"] .irr-chip-range',
      ).textContent?.trim(),
      "(16,0–24,0)",
    );
    assert.equal(
      requireEl(root, '[data-zone-id="z_de_coco"] .irr-budget-text')
        .textContent?.replace(/\s+/g, " ")
        .trim(),
      "Heute: 36 s / 180 s",
    );
    assert.equal(
      requireEl(root, '[data-water-now="z_de_coco"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.de.water_now_btn,
    );

    // Exact German interval forecasts with frozen server clock
    assert.equal(
      requireEl(root, '[data-next-interval="z_de_future"]').textContent?.trim(),
      "· Nächstes in 3\u00a0Std.",
    );
    assert.equal(
      requireEl(root, '[data-next-interval="z_de_soon"]').textContent?.trim(),
      "· Nächstes in <\u00a01\u00a0Min.",
    );
    assert.equal(
      requireEl(root, '[data-next-interval="z_de_due"]').textContent?.trim(),
      "· Bald fällig",
    );

    // German lockout capitalization and deduplicated short meta status ("Gesperrt")
    const lockoutBanner = requireEl(root, '[data-lockout-banner="z_de_locked"]');
    assert.equal(lockoutBanner.getAttribute("role"), "alert");
    assert.ok(lockoutBanner.textContent?.includes("Sicherheitssperre:"));
    assert.ok(lockoutBanner.textContent?.includes("Kein Bodenfeuchte-Anstieg nach Bewässerung"));
    assert.equal(
      requireEl(root, '[data-zone-id="z_de_locked"] .irr-state-label').textContent?.trim(),
      "Gesperrt",
    );
    assert.equal(
      requireEl(root, '[data-reset-lockout="z_de_locked"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.de.reset_lockout_btn,
    );
  });
});

describe("KrautControlIrrigationCard P0 lockouts, fail-closed safety gates, and Advisor mode", () => {
  test("enforces P0 leak and empty-reservoir fail-closed gates even when stale WS flags report actionable", async () => {
    const { hass, serviceCalls } = createMockHass({
      payload: makePayload({
        server_now_utc: FIXED_NOW_ISO,
        zones: [
          makeZone({
            zone_id: "z_live_leak",
            name: "Live Leak Zone",
            leak_detected: true,
            // Stale backend flag must still fail closed on the client
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_empty_res",
            name: "Empty Tank Zone",
            reservoir_empty: true,
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_lock_leak_wet",
            name: "Wet Leak Lockout",
            status: "locked_leak",
            status_label: "Locked (water leak)",
            severity: "error",
            is_locked: true,
            lockout_reason: "water leak detected",
            lockout_condition_active: true,
            leak_detected: true,
            can_water_now: false,
            can_reset_lockout: true,
          }),
          makeZone({
            zone_id: "z_lock_res_empty",
            name: "Empty Reservoir Lockout",
            status: "locked_empty_reservoir",
            status_label: "Locked (empty reservoir)",
            severity: "error",
            is_locked: true,
            lockout_reason: "reservoir empty",
            reservoir_empty: true,
            can_water_now: false,
            can_reset_lockout: true,
          }),
          makeZone({
            zone_id: "z_lock_leak_offline",
            name: "Offline Leak Lockout",
            status: "locked_leak",
            status_label: "Locked (water leak)",
            severity: "error",
            is_locked: true,
            lockout_reason: "water leak detected",
            leak_sensor_unavailable: true,
            can_water_now: false,
            can_reset_lockout: true,
          }),
        ],
      }),
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1" },
      hass,
    });
    const root = requireShadowRoot(card);

    // Live leak blocks watering with role="alert" hint despite stale can_water_now: true
    const leakBtn = requireEl<HTMLButtonElement>(root, '[data-water-now="z_live_leak"]');
    assert.equal(leakBtn.disabled, true);
    const leakHint = requireEl(root, '[data-disabled-hint="z_live_leak"]');
    assert.equal(leakHint.getAttribute("role"), "alert");
    assert.equal(leakHint.textContent?.trim(), IRRIGATION_CARD_I18N.en.water_now_disabled_leak);

    // Empty reservoir blocks watering with refill hint despite stale can_water_now: true
    const resBtn = requireEl<HTMLButtonElement>(root, '[data-water-now="z_empty_res"]');
    assert.equal(resBtn.disabled, true);
    assert.equal(
      requireEl(root, '[data-disabled-hint="z_empty_res"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.en.water_now_disabled_reservoir,
    );

    // Active wet leak lockout omits Reset CTA and shows wet-sensor hint
    assert.equal(root.querySelector('[data-reset-lockout="z_lock_leak_wet"]'), null);
    assert.equal(
      requireEl(root, '[data-lockout-active-hint="z_lock_leak_wet"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.en.lockout_condition_leak_active,
    );

    // Active empty reservoir lockout omits Reset CTA despite stale can_reset_lockout: true
    assert.equal(root.querySelector('[data-reset-lockout="z_lock_res_empty"]'), null);
    assert.equal(
      requireEl(root, '[data-lockout-active-hint="z_lock_res_empty"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.en.lockout_condition_reservoir_active,
    );

    // Leak lockout with offline leak sensor omits Reset CTA and shows fail-safe hint
    assert.equal(root.querySelector('[data-reset-lockout="z_lock_leak_offline"]'), null);
    assert.equal(
      requireEl(root, '[data-lockout-active-hint="z_lock_leak_offline"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.en.leak_unavailable_banner,
    );
    assert.equal(serviceCalls.length, 0);
  });

  test("enforces Advisor read-only gating, suppresses duplicate hints and interval forecasts, and renders tooltips", async () => {
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({ subscribe: "manual" });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass,
    });
    const root = requireShadowRoot(card);

    pushEvent(
      makePayload({
        operating_mode: "advisor",
        server_now_utc: FIXED_NOW_ISO,
        zones: [
          makeZone({
            zone_id: "z_dark",
            status: "dark_window_blocked",
            status_label: "Waiting for daytime window",
            severity: "info",
            vwc_pct: null,
            vwc_unavailable: true,
            // Stale backend flag must still fail closed in Advisor mode
            can_water_now: true,
            advisor_recommendation: "Water 15 s once daytime window opens",
          }),
          makeZone({
            zone_id: "z_int_adv",
            mode: "interval",
            mode_label: "Interval (24h)",
            has_vwc_sensor: true,
            last_watered_iso: isoOffset(-2 * 3_600_000),
            next_interval_at_iso: isoOffset(3 * 3_600_000),
            can_water_now: false,
          }),
        ],
      }),
    );
    await settle(card);

    const advisorBanner = requireEl(root, '[data-advisor-banner="true"]');
    assert.equal(advisorBanner.getAttribute("role"), "status");
    assert.equal(advisorBanner.textContent?.trim(), IRRIGATION_CARD_I18N.en.advisor_banner);

    // Water now disabled in Advisor mode even with stale can_water_now: true; no duplicate per-zone hint
    const darkWaterBtn = requireEl<HTMLButtonElement>(root, '[data-water-now="z_dark"]');
    assert.equal(darkWaterBtn.disabled, true);
    assert.ok(
      darkWaterBtn
        .getAttribute("aria-label")
        ?.includes(IRRIGATION_CARD_I18N.en.water_now_disabled_advisor),
    );
    assert.equal(root.querySelector('[data-disabled-hint="z_dark"]'), null);
    assert.equal(root.querySelector('[data-next-interval="z_int_adv"]'), null);

    // Advisor recommendation note rendered per zone
    const advNote = requireEl(root, '[data-advisor-note="z_dark"]');
    assert.ok(advNote.textContent?.includes("Advisor:"));
    assert.ok(advNote.textContent?.includes("Water 15 s once daytime window opens"));

    // Dark-window tooltip, unavailable VWC dimming, and interval reference-band tooltip
    assert.ok(root.querySelector('[data-vwc-zone="z_dark"] .irr-gauge.is-unavailable'));
    const darkTip = requireEl<KrautControlTooltip>(
      root,
      '[data-zone-id="z_dark"] .irr-state-line kc-tooltip',
    );
    assert.equal(darkTip.label, IRRIGATION_CARD_I18N.en.dark_window_tooltip_label);
    assert.equal(darkTip.text, IRRIGATION_CARD_I18N.en.dark_window_tooltip);

    const intervalVwcTip = requireEl<KrautControlTooltip>(
      root,
      '[data-vwc-zone="z_int_adv"] kc-tooltip',
    );
    assert.equal(intervalVwcTip.label, IRRIGATION_CARD_I18N.en.vwc_tooltip_label);
    assert.ok(intervalVwcTip.text.includes("Interval mode waters on schedule"));

    // Autopilot mode restores interval forecasts and per-zone daily-cap disabled hint
    pushEvent(
      makePayload({
        operating_mode: "autopilot",
        server_now_utc: FIXED_NOW_ISO,
        zones: [
          makeZone({
            zone_id: "z_int_future",
            mode: "interval",
            mode_label: "Interval (24h)",
            has_vwc_sensor: false,
            last_watered_iso: isoOffset(-2 * 3_600_000),
            next_interval_at_iso: isoOffset(3 * 3_600_000),
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_int_soon",
            mode: "interval",
            mode_label: "Interval (24h)",
            has_vwc_sensor: false,
            last_watered_iso: isoOffset(-23.99 * 3_600_000),
            next_interval_at_iso: isoOffset(35_000),
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_int_due",
            mode: "interval",
            mode_label: "Interval (24h)",
            has_vwc_sensor: false,
            last_watered_iso: isoOffset(-26 * 3_600_000),
            next_interval_at_iso: isoOffset(-3_600_000),
            can_water_now: true,
          }),
          makeZone({
            zone_id: "z_cap",
            daily_runtime_s: 180,
            daily_max_s: 180,
            can_water_now: false,
          }),
        ],
      }),
    );
    await settle(card);
    assert.equal(
      requireEl(root, '[data-next-interval="z_int_future"]').textContent?.trim(),
      "· Next in 3h",
    );
    assert.equal(
      requireEl(root, '[data-next-interval="z_int_soon"]').textContent?.trim(),
      "· Next in < 1 min",
    );
    assert.equal(
      requireEl(root, '[data-next-interval="z_int_due"]').textContent?.trim(),
      "· Due soon",
    );
    assert.equal(
      requireEl(root, '[data-disabled-hint="z_cap"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.en.water_now_disabled_cap,
    );
  });

  test("auto-closes an open confirmation bar when a P0 leak, reservoir, or Advisor push arrives", async () => {
    const { hass, pushEvent, serviceCalls } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1" },
      hass,
    });
    const root = requireShadowRoot(card);

    // 1) Open water_now confirm -> P0 leak arrives -> confirm immediately closes
    pushEvent(makePayload({ zones: [makeZone({ zone_id: "z1", can_water_now: true })] }));
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-water-now="z1"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-water="z1"]'));

    pushEvent(
      makePayload({
        zones: [makeZone({ zone_id: "z1", leak_detected: true, can_water_now: true })],
      }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-water="z1"]'), null);

    // 2) Open reset_lockout confirm -> reservoir empties -> confirm immediately closes
    pushEvent(
      makePayload({
        zones: [
          makeZone({
            zone_id: "z1",
            status: "locked_empty_reservoir",
            is_locked: true,
            can_water_now: false,
            can_reset_lockout: true,
            reservoir_empty: false,
          }),
        ],
      }),
    );
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-reset-lockout="z1"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-reset="z1"]'));

    pushEvent(
      makePayload({
        zones: [
          makeZone({
            zone_id: "z1",
            status: "locked_empty_reservoir",
            is_locked: true,
            can_water_now: false,
            can_reset_lockout: true,
            reservoir_empty: true,
          }),
        ],
      }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-reset="z1"]'), null);

    // 3) Open water_now confirm -> switch to Advisor mode -> confirm immediately closes
    pushEvent(makePayload({ operating_mode: "autopilot", zones: [makeZone({ zone_id: "z1" })] }));
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-water-now="z1"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-water="z1"]'));

    pushEvent(makePayload({ operating_mode: "advisor", zones: [makeZone({ zone_id: "z1" })] }));
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-water="z1"]'), null);
    assert.equal(serviceCalls.length, 0);
  });

  test("enforces leak_sensor_unavailable alert, suppress_redundant_alerts toggle, sensor_unavailable label, and actuator fault banners", async () => {
    const payload = makePayload({
      language: "en",
      server_now_utc: FIXED_NOW_ISO,
      zones: [
        makeZone({
          zone_id: "z_leak_off",
          name: "North Bed",
          status: "leak_sensor_unavailable",
          status_label: "Paused (Leak sensor unavailable)",
          severity: "warning",
          leak_sensor_unavailable: true,
          can_water_now: false,
        }),
        makeZone({
          zone_id: "z_vwc_off",
          name: "South Bed",
          status: "sensor_unavailable",
          status_label: "Paused (Moisture sensor unavailable)",
          severity: "warning",
          vwc_pct: null,
          vwc_unavailable: true,
          can_water_now: true,
        }),
        makeZone({
          zone_id: "z_unavail",
          name: "Offline Pump Zone",
          severity: "warning",
          actuator_unavailable: true,
          can_water_now: false,
          entities: {
            status: "sensor.z_unavail_status",
            soil_moisture: null,
            water_now: "button.z_unavail_water",
          },
        }),
        makeZone({
          zone_id: "z_excl",
          name: "Paused Pump Zone",
          severity: "warning",
          actuator_excluded: true,
          can_water_now: false,
        }),
        makeZone({
          zone_id: "z_locked",
          name: "Locked Zone",
          status: "locked_daily_cap",
          severity: "error",
          is_locked: true,
          lockout_reason: "daily cap exceeded",
          can_water_now: false,
          can_reset_lockout: true,
        }),
      ],
    });

    const { hass, wsCalls } = createMockHass({ payload });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Tent 1", language: "en", suppress_redundant_alerts: false },
      hass,
    });
    const root = requireShadowRoot(card);
    assert.equal(wsCalls.length, 1);

    // Offline leak banner uses role="alert", disables Water now, avoids duplicate per-zone hint
    const leakBanner = requireEl(root, '[data-leak-offline="true"]');
    assert.equal(leakBanner.getAttribute("role"), "alert");
    assert.equal(leakBanner.textContent?.trim(), IRRIGATION_CARD_I18N.en.leak_unavailable_banner);
    assert.equal(
      requireEl<HTMLButtonElement>(root, '[data-water-now="z_leak_off"]').disabled,
      true,
    );
    assert.equal(root.querySelector('[data-disabled-hint="z_leak_off"]'), null);
    assert.equal(
      requireEl(root, '[data-zone-id="z_leak_off"] .irr-state-label').textContent?.trim(),
      "Paused",
    );

    // sensor_unavailable retains full diagnostic backend label
    assert.equal(
      requireEl(root, '[data-zone-id="z_vwc_off"] .irr-state-label').textContent?.trim(),
      "Paused (Moisture sensor unavailable)",
    );

    // Actuator unavailable / excluded banners + non-interactive role="img" gauge when no soil entity
    assert.equal(
      requireEl(root, '[data-actuator-issue="z_unavail"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.en.actuator_unavailable_banner,
    );
    assert.equal(
      requireEl(root, '[data-actuator-issue="z_excl"]').textContent?.trim(),
      IRRIGATION_CARD_I18N.en.actuator_excluded_banner,
    );
    assert.ok(root.querySelector('[data-vwc-zone="z_unavail"] div.irr-gauge[role="img"]'));

    // Toggling suppress_redundant_alerts is display-only (0 WS refetches), hides top leak-offline banner, keeps Reset CTA
    card.setConfig({ growbox: "Tent 1", language: "en", suppress_redundant_alerts: true });
    await settle(card);
    assert.equal(wsCalls.length, 1);
    assert.equal(root.querySelector('[data-leak-offline="true"]'), null);
    assert.ok(root.querySelector('[data-reset-lockout="z_locked"]'));
    assert.ok(root.querySelector('[data-zone-id="z_leak_off"]'));
  });
});

describe("KrautControlIrrigationCard manual pulse confirmation, abort, lockout reset, and error handling", () => {
  test("executes manual pulse and lockout reset with exact button.press payloads, abort paths, ARIA, busy states, and DE/EN toasts", async () => {
    let pendingCall: Deferred<void> | null = null;
    let failNextCall = false;

    const { hass, pushEvent, serviceCalls } = createMockHass<IrrigationOverviewPayload>({
      language: "de",
      subscribe: "manual",
      callService: async () => {
        if (failNextCall) {
          throw new Error("pump blocked");
        }
        if (pendingCall) {
          await pendingCall.promise;
        }
      },
    });
    const toasts = listenNotifications();

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1", language: "de", show_header: false },
      hass,
    });
    pushEvent(makePayload({ language: "de" }));
    await settle(card);
    const root = requireShadowRoot(card);

    // Header hidden when show_header: false
    assert.equal(root.querySelector(".kc-card-header"), null);

    // Open confirm bar -> check aria-expanded / aria-controls / aria-labelledby -> abort via Cancel button
    const waterBtn = requireEl<HTMLButtonElement>(root, '[data-water-now="zone_1"]');
    assert.equal(waterBtn.getAttribute("aria-expanded"), "false");
    assert.equal(waterBtn.getAttribute("aria-controls"), null);

    waterBtn.click();
    await settle(card);
    const waterConfirm = requireEl(root, '[data-confirm-water="zone_1"]');
    assert.equal(waterBtn.getAttribute("aria-expanded"), "true");
    assert.equal(waterBtn.getAttribute("aria-controls"), waterConfirm.id);
    assert.equal(waterConfirm.getAttribute("role"), "region");
    const labelledBy = waterConfirm.getAttribute("aria-labelledby");
    assert.ok(labelledBy);
    assert.equal(
      root.getElementById(labelledBy)?.textContent?.trim(),
      "Einzelnen begrenzten 15-s-Gießimpuls in Coco Drip Zone starten?",
    );

    // Abort via Cancel button -> closes confirm without calling any service
    requireEl<HTMLButtonElement>(
      root,
      '[data-confirm-water="zone_1"] [data-confirm-cancel]',
    ).click();
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-water="zone_1"]'), null);
    assert.equal(waterBtn.getAttribute("aria-expanded"), "false");
    assert.equal(serviceCalls.length, 0);

    // Re-open -> abort via card Escape keydown -> zero service calls
    waterBtn.click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-water="zone_1"]'));
    requireEl(root, "ha-card").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-water="zone_1"]'), null);

    // Re-open -> abort via document Escape keydown -> zero service calls
    waterBtn.click();
    await settle(card);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-water="zone_1"]'), null);
    assert.equal(serviceCalls.length, 0);

    // Re-open and confirm Water now -> busy label + aria-busy -> exact button.press payload + DE toast
    waterBtn.click();
    await settle(card);
    pendingCall = createDeferred<void>();
    const confirmWaterYes = requireEl<HTMLButtonElement>(root, '[data-confirm-water-yes="zone_1"]');
    confirmWaterYes.click();
    await settle(card);
    assert.equal(confirmWaterYes.getAttribute("aria-busy"), "true");
    assert.equal(confirmWaterYes.disabled, true);
    assert.equal(confirmWaterYes.textContent?.trim(), IRRIGATION_CARD_I18N.de.water_now_starting);
    assert.equal(waterBtn.getAttribute("aria-busy"), "true");

    pendingCall.resolve();
    pendingCall = null;
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-water="zone_1"]'), null);
    assert.equal(serviceCalls.length, 1);
    assert.deepEqual(serviceCalls[0], {
      domain: "button",
      service: "press",
      serviceData: { entity_id: "button.coco_drip_water_now" },
      target: undefined,
    });
    assert.deepEqual(toasts, ["Gießimpuls für Coco Drip Zone gestartet."]);

    // Push lockout -> open reset confirm -> error & dismiss -> confirm reset succeeds with busy state + toast
    pushEvent(
      makePayload({
        language: "de",
        zones: [
          makeZone({
            status: "locked_leak",
            status_label: "Gesperrt (Wasserleck)",
            severity: "error",
            is_locked: true,
            lockout_reason: "Wasserleck erkannt",
            can_water_now: false,
            can_reset_lockout: true,
          }),
        ],
      }),
    );
    await settle(card);
    assert.equal(waterBtn.disabled, true);
    const resetBtn = requireEl<HTMLButtonElement>(root, '[data-reset-lockout="zone_1"]');
    assert.equal(resetBtn.getAttribute("aria-expanded"), "false");
    resetBtn.click();
    await settle(card);
    const resetConfirm = requireEl(root, '[data-confirm-reset="zone_1"]');
    assert.equal(resetBtn.getAttribute("aria-expanded"), "true");
    assert.equal(resetBtn.getAttribute("aria-controls"), resetConfirm.id);

    // Service error displays scoped alert + dismisses cleanly
    failNextCall = true;
    requireEl<HTMLButtonElement>(root, '[data-confirm-reset-yes="zone_1"]').click();
    await settle(card);
    const alertEl = requireEl(root, '[data-zone-id="zone_1"] [data-action-error]');
    assert.ok(alertEl.textContent?.includes("pump blocked"));
    requireEl<HTMLButtonElement>(root, ".kc-alert-dismiss").click();
    await settle(card);
    assert.equal(root.querySelector(".kc-alert-dismiss"), null);

    // Confirm reset succeeds -> busy label + exact button.press payload + DE toast
    failNextCall = false;
    pendingCall = createDeferred<void>();
    const confirmResetYes = requireEl<HTMLButtonElement>(root, '[data-confirm-reset-yes="zone_1"]');
    confirmResetYes.click();
    await settle(card);
    assert.equal(confirmResetYes.getAttribute("aria-busy"), "true");
    assert.equal(
      confirmResetYes.textContent?.trim(),
      IRRIGATION_CARD_I18N.de.reset_lockout_resetting,
    );

    pendingCall.resolve();
    pendingCall = null;
    await settle(card);
    // Call 0 = water_now, Call 1 = failed reset_lockout attempt, Call 2 = succeeded reset_lockout
    assert.equal(serviceCalls.length, 3);
    assert.deepEqual(serviceCalls[2], {
      domain: "button",
      service: "press",
      serviceData: { entity_id: "button.coco_drip_reset_lockout" },
      target: undefined,
    });
    assert.deepEqual(toasts, [
      "Gießimpuls für Coco Drip Zone gestartet.",
      "Sicherheitssperre für Coco Drip Zone aufgehoben.",
    ]);

    // Polling mode (no subscribeMessage) triggers fallback WS refresh after confirmed action succeeds
    const pollMock = createMockHass<IrrigationOverviewPayload>({
      language: "en",
      payload: makePayload({ language: "en" }),
    });
    const pollCard = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass: pollMock.hass,
    });
    const pollRoot = requireShadowRoot(pollCard);
    assert.equal(pollMock.wsCalls.length, 1);

    requireEl<HTMLButtonElement>(pollRoot, '[data-water-now="zone_1"]').click();
    await settle(pollCard);
    requireEl<HTMLButtonElement>(pollRoot, '[data-confirm-water-yes="zone_1"]').click();
    await settle(pollCard);
    assert.equal(pollMock.serviceCalls.length, 1);
    assert.deepEqual(pollMock.serviceCalls[0].serviceData, {
      entity_id: "button.coco_drip_water_now",
    });
    assert.equal(pollMock.wsCalls.length, 2);
    assert.equal(toasts[2], "Watering pulse started for Coco Drip Zone.");
  });

  test("explains budget-capped, watchdog-capped, drying, curing, and standby manual pulse confirmations", async () => {
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({ subscribe: "manual" });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass,
    });
    const root = requireShadowRoot(card);

    const cases: ReadonlyArray<
      readonly [string, Partial<IrrigationOverviewPayload>, Partial<IrrigationZonePayload>, string]
    > = [
      [
        "budget cap",
        {},
        {
          pulse_seconds: 20,
          effective_pulse_seconds: 5,
          pulse_cap_reason: "budget",
          daily_runtime_s: 175,
          daily_max_s: 180,
        },
        "Start a 5 s pulse in Coco Drip Zone (capped by remaining daily budget)?",
      ],
      [
        "watchdog cap",
        {},
        {
          pulse_seconds: 60,
          effective_pulse_seconds: 30,
          pulse_cap_reason: "watchdog",
          daily_runtime_s: 0,
          daily_max_s: 180,
        },
        "Start a 30 s pulse in Coco Drip Zone (capped by pulse watchdog)?",
      ],
      [
        "drying phase",
        { phase: "drying", phase_label: "Drying (60/60)" },
        { pulse_seconds: 15, effective_pulse_seconds: 15 },
        "Growbox is in Drying (60/60). Start a 15 s manual pulse in Coco Drip Zone anyway?",
      ],
      [
        "curing phase",
        { phase: "curing", phase_label: "Curing" },
        { pulse_seconds: 10, effective_pulse_seconds: 10 },
        "Growbox is in Curing. Start a 10 s manual pulse in Coco Drip Zone anyway?",
      ],
      [
        "standby operating mode",
        { operating_mode: "standby", phase: "early_veg", phase_label: "Early Veg" },
        { pulse_seconds: 12, effective_pulse_seconds: 12 },
        "Growbox is in Standby. Start a 12 s manual pulse in Coco Drip Zone anyway?",
      ],
    ];

    for (const [label, payloadOverrides, zoneOverrides, expectedText] of cases) {
      pushEvent(
        makePayload({
          ...payloadOverrides,
          zones: [makeZone({ can_water_now: true, ...zoneOverrides })],
        }),
      );
      await settle(card);
      requireEl<HTMLButtonElement>(root, '[data-water-now="zone_1"]').click();
      await settle(card);
      const confirmBar = requireEl(root, '[data-confirm-water="zone_1"]');
      const textId = confirmBar.getAttribute("aria-labelledby");
      assert.ok(textId, `expected aria-labelledby for ${label}`);
      assert.equal(root.getElementById(textId)?.textContent?.trim(), expectedText);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle(card);
      assert.equal(root.querySelector('[data-confirm-water="zone_1"]'), null);
    }
  });

  test("scopes action errors per zone, restores focus on zone and orphan error dismissal, and isolates concurrent cross-zone actions", async () => {
    const pendingByEntity = new Map<string, Deferred<void>>();
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
      callService: async (_domain, _service, data) => {
        const eid = typeof data?.entity_id === "string" ? data.entity_id : "";
        const deferred = createDeferred<void>();
        pendingByEntity.set(eid, deferred);
        await deferred.promise;
      },
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass,
    });
    const root = requireShadowRoot(card);

    pushEvent(
      makePayload({
        zones: [
          makeZone({
            zone_id: "z1",
            name: "Zone 1",
            can_water_now: true,
            entities: { status: "sensor.z1", water_now: "button.z1_water" },
          }),
          makeZone({
            zone_id: "z2",
            name: "Zone 2",
            can_water_now: true,
            entities: { status: "sensor.z2", water_now: "button.z2_water" },
          }),
        ],
      }),
    );
    await settle(card);

    // Trigger Zone 1 action, open Zone 2 confirm while Zone 1 is in flight -> Zone 1 completion must NOT close Zone 2 confirm
    requireEl<HTMLButtonElement>(root, '[data-water-now="z1"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-confirm-water-yes="z1"]').click();
    await settle(card);

    requireEl<HTMLButtonElement>(root, '[data-water-now="z2"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-water="z2"]'));

    pendingByEntity.get("button.z1_water")?.resolve();
    await settle(card);
    assert.ok(
      root.querySelector('[data-confirm-water="z2"]'),
      "Zone 1 completion must not close Zone 2 confirm bar",
    );

    // Fail Zone 2 -> scoped error -> dismiss returns focus to Zone 2 confirm cancel button
    requireEl<HTMLButtonElement>(root, '[data-confirm-water-yes="z2"]').click();
    await settle(card);
    pendingByEntity.get("button.z2_water")?.reject(new Error("valve offline"));
    await settle(card);
    assert.ok(
      requireEl(root, '[data-zone-id="z2"] [data-action-error]').textContent?.includes(
        "valve offline",
      ),
    );

    requireEl<HTMLButtonElement>(root, '[data-zone-id="z2"] .kc-alert-dismiss').click();
    await settle(card);
    assert.equal(root.activeElement?.hasAttribute("data-confirm-cancel"), true);

    // Fail Zone 2 again, then remove z2 from payload -> falls back to card-top orphan alert & dismiss restores focus
    requireEl<HTMLButtonElement>(root, '[data-confirm-water-yes="z2"]').click();
    await settle(card);
    pendingByEntity.get("button.z2_water")?.reject(new Error("orphaned failure"));
    await settle(card);

    pushEvent(
      makePayload({
        zones: [
          makeZone({
            zone_id: "z_other",
            name: "Other Zone",
            entities: { status: "sensor.other", water_now: "button.other_water" },
          }),
        ],
      }),
    );
    await settle(card);
    const orphanAlert = requireEl(root, ".irr-orphan-error");
    assert.ok(orphanAlert.textContent?.includes("orphaned failure"));

    requireEl<HTMLButtonElement>(orphanAlert, ".kc-alert-dismiss").click();
    await settle(card);
    assert.equal(root.querySelector(".irr-orphan-error"), null);
    assert.equal(root.activeElement?.getAttribute("data-water-now"), "z_other");
  });

  test("suppresses stale in-flight mutations, toasts, and fallback refreshes across growbox switch and DOM detach", async () => {
    const pendingCalls: Deferred<void>[] = [];
    let activePayload = makePayload({
      growbox: "Detach Tent",
      zones: [makeZone({ zone_id: "z_det", name: "Detach Zone", can_water_now: true })],
    });
    const toasts = listenNotifications();

    const { hass, wsCalls } = createMockHass({
      callWS: () => activePayload,
      callService: async () => {
        const deferred = createDeferred<void>();
        pendingCalls.push(deferred);
        await deferred.promise;
      },
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Detach Tent", language: "en" },
      hass,
    });
    const root = requireShadowRoot(card);

    // 1) Switching growbox mid-service-call prevents stale error/toast leaking onto the new growbox
    requireEl<HTMLButtonElement>(root, '[data-water-now="z_det"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-confirm-water-yes="z_det"]').click();
    await settle(card);
    const staleSwitchCall = pendingCalls.shift();
    assert.ok(staleSwitchCall);

    activePayload = makePayload({
      growbox: "Tent 2",
      zones: [makeZone({ zone_id: "z_new", name: "Tent 2 Zone", can_water_now: true })],
    });
    card.setConfig({ growbox: "Tent 2", show_header: true });
    await settle(card);
    staleSwitchCall.reject(new Error("late tent 1 failure"));
    await settle(card);
    assert.equal(root.querySelector("[data-action-error]"), null);
    assert.equal(root.querySelector(".irr-orphan-error"), null);
    assert.equal(toasts.length, 0);

    // 2) Detaching mid-service-call suppresses success toast and polling fallback WS refresh
    const wsBeforeDetach = wsCalls.length;
    requireEl<HTMLButtonElement>(root, '[data-water-now="z_new"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-confirm-water-yes="z_new"]').click();
    await settle(card);
    const detachedResolveCall = pendingCalls.shift();
    assert.ok(detachedResolveCall);

    card.remove();
    detachedResolveCall.resolve();
    await settle(card);
    assert.equal(toasts.length, 0);
    assert.equal(wsCalls.length, wsBeforeDetach);

    // 3) Reconnecting clears busy flag; rejecting while detached suppresses action error
    document.body.appendChild(card);
    await settle(card);
    const yesBtn = requireEl<HTMLButtonElement>(root, '[data-confirm-water-yes="z_new"]');
    assert.equal(yesBtn.disabled, false);
    yesBtn.click();
    await settle(card);
    const detachedRejectCall = pendingCalls.shift();
    assert.ok(detachedRejectCall);

    card.remove();
    detachedRejectCall.reject(new Error("detached pump failure"));
    await settle(card);
    assert.equal(root.querySelector("[data-action-error]"), null);
    assert.equal(root.querySelector(".irr-orphan-error"), null);
  });
});

describe("KrautControlIrrigationCard timers, clock skew, WS subscriptions, and semantic ARIA", () => {
  test("tracks active pulse and soak countdowns with clock-skew compensation, 1s ticks, boundary refresh, and idle timer cleanup", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW_MS);

    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      language: "en",
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass,
    });
    const root = requireShadowRoot(card);
    const moreInfoIds = listenMoreInfo(card);

    // Server clock is +30s ahead of client clock; pulse ends +40s from client clock -> exact 10 s remaining
    pushEvent(
      makePayload({
        server_now_utc: isoOffset(30_000),
        zones: [
          makeZone({
            zone_id: "zone_1",
            status: "pulsing",
            status_label: "Watering pulse",
            severity: "active",
            is_pulsing: true,
            pulses_in_cycle: 1,
            pulse_ends_at_iso: isoOffset(40_000),
            can_water_now: false,
          }),
        ],
      }),
    );
    await settle(card);

    const runningBtn = requireEl<HTMLButtonElement>(root, '[data-water-now="zone_1"]');
    assert.equal(runningBtn.disabled, false);
    assert.equal(runningBtn.textContent?.trim(), "Watering · 10 s");
    // WCAG 2.5.3 Label-in-Name preserved on pulsing button aria-label
    const runningAria = runningBtn.getAttribute("aria-label") ?? "";
    assert.ok(runningAria.includes("Watering · 10 s"));
    assert.ok(runningAria.includes("Open pump / valve details"));
    // Active pulse countdown is rendered inside the button, not duplicated in meta row
    assert.equal(root.querySelector(".irr-countdown"), null);
    assert.equal(requireEl(root, '[data-cycle-pulse="zone_1"]').textContent?.trim(), "· Pulse #2");

    // Advance fake 1s timer -> countdown ticks deterministically from 10 s -> 9 s
    vi.advanceTimersByTime(1000);
    await settle(card);
    assert.equal(runningBtn.textContent?.trim(), "Watering · 9 s");

    // Clicking active pulsing button opens actuator more-info (not confirmation bar)
    runningBtn.click();
    await settle(card);
    assert.deepEqual(moreInfoIds, ["switch.irrigation_pump"]);
    assert.equal(root.querySelector('[data-confirm-water="zone_1"]'), null);

    // Switch to DE soaking state -> exact German countdown + Impuls #2 + stops interval timer once idle
    card.setConfig({ growbox: "Flower Tent 1", language: "de" });
    await settle(card);
    const nowAfterTick = Date.now();
    const clearSpy = vi.spyOn(globalThis, "clearInterval");
    pushEvent(
      makePayload({
        language: "de",
        server_now_utc: new Date(nowAfterTick).toISOString(),
        zones: [
          makeZone({
            zone_id: "zone_1",
            status: "soaking",
            status_label: "Einweichpause (Soak)",
            severity: "info",
            is_soaking: true,
            soak_until_iso: new Date(nowAfterTick + 95_000).toISOString(),
            pulses_in_cycle: 2,
            can_water_now: false,
          }),
        ],
      }),
    );
    await settle(card);
    assert.equal(
      requireEl(root, ".irr-countdown").textContent?.trim(),
      "· noch 1\u00a0Min. 35\u00a0s",
    );
    assert.equal(requireEl(root, '[data-cycle-pulse="zone_1"]').textContent?.trim(), "· Impuls #2");

    pushEvent(makePayload({ language: "de", zones: [] }));
    await settle(card);
    assert.ok(clearSpy.mock.calls.length >= 1, "expected 1s countdown timer to stop when idle");

    // Polling card triggers expired boundary refresh after grace period on reconnect
    const expiredNow = Date.now();
    const expiredPayload = makePayload({
      growbox: "Tent 2",
      server_now_utc: new Date(expiredNow).toISOString(),
      zones: [
        makeZone({
          zone_id: "z_exp",
          status: "pulsing",
          is_pulsing: true,
          pulse_ends_at_iso: new Date(expiredNow - 5_000).toISOString(),
        }),
      ],
    });
    const pollMock = createMockHass({ payload: expiredPayload });
    const pollCard = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Tent 2", language: "en" },
      hass: pollMock.hass,
    });
    const callsBeforeReconnect = pollMock.wsCalls.length;
    pollCard.remove();
    document.body.appendChild(pollCard);
    await settle(pollCard);
    assert.ok(
      pollMock.wsCalls.length > callsBeforeReconnect,
      "expected reconnect to trigger expired boundary refresh",
    );
  });

  test("retries failed WS subscriptions, reacts to HA language/connection/state changes, and avoids redundant refetches on display-only setConfig", async () => {
    const inner1 = createMockHass<IrrigationOverviewPayload>({ subscribe: "manual" });
    const inner2 = createMockHass<IrrigationOverviewPayload>({ subscribe: "manual" });
    let subscribeAttempts = 0;

    const flakyConn: HassConnection = {
      subscribeMessage: async (cb, msg) => {
        subscribeAttempts += 1;
        if (subscribeAttempts === 1) {
          throw new Error("transient subscribe error");
        }
        assert.ok(inner1.hass.connection?.subscribeMessage);
        return await inner1.hass.connection.subscribeMessage(cb, msg);
      },
    };

    const { hass: hass1, wsCalls } = createMockHass<IrrigationOverviewPayload>({
      subscribe: flakyConn,
      callWS: () => {
        if (subscribeAttempts === 1) {
          throw new Error("initial fallback failed");
        }
        return makePayload({ growbox: "Tent A" });
      },
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Tent A", show_header: true },
      settle: false,
    });
    card.hass = hass1;
    await settle(card);
    const root = requireShadowRoot(card);

    // Retry resets WsSubscriptionController so subscribeMessage is re-attempted
    assert.ok(root.querySelector(".kc-error-box"));
    requireEl<HTMLButtonElement>(root, ".kc-retry-btn").click();
    await settle(card);
    assert.equal(subscribeAttempts, 2);
    assert.equal(inner1.subMessages.length, 1);
    assert.equal(inner1.subMessages[0].language, "en");

    inner1.pushEvent(makePayload({ growbox: "Tent A", language: "en" }));
    await settle(card);

    // Display-only setConfig toggle (show_header) must NOT trigger WS refetch or re-subscribe
    const wsBeforeDisplayToggle = wsCalls.length;
    card.setConfig({ growbox: "Tent A", show_header: false });
    await settle(card);
    assert.equal(subscribeAttempts, 2);
    assert.equal(wsCalls.length, wsBeforeDisplayToggle);
    assert.equal(root.querySelector(".kc-card-header"), null);

    // HA UI language switch without config.language re-subscribes in German
    card.hass = { ...hass1, language: "de", locale: { language: "de" } };
    await settle(card);
    assert.equal(subscribeAttempts, 3);
    assert.equal(inner1.subMessages[1].language, "de");

    // Reconnecting with a new hass.connection re-subscribes cleanly on conn2
    card.hass = {
      ...hass1,
      language: "de",
      locale: { language: "de" },
      connection: inner2.hass.connection,
    };
    await settle(card);
    assert.equal(inner2.subMessages.length, 1);
    assert.equal(inner2.subMessages[0].language, "de");

    // Switching growbox in setConfig clears stale data to skeleton without extra fallback WS
    const wsBeforeGrowboxSwitch = wsCalls.length;
    card.setConfig({ growbox: "Tent B", show_header: true });
    await settle(card);
    assert.ok(root.querySelector('ha-card[aria-busy="true"] .kc-skeleton'));
    assert.equal(wsCalls.length, wsBeforeGrowboxSwitch);

    // Clearing hass tears down active WS subscription
    card.hass = undefined;
    assert.equal(inner2.unsubscribed(), true);

    // Polling mode refreshes when a watched entity state changes in hass.states
    const watchedPayload = makePayload({
      operating_mode_entity_id: "select.tent_mode",
      phase_entity_id: "select.tent_phase",
      zones: [makeZone()],
    });
    const pollMock = createMockHass({
      payload: watchedPayload,
      states: { "sensor.coco_drip_vwc": { entity_id: "sensor.coco_drip_vwc", state: "46.5" } },
    });
    const pollCard = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Flower Tent 1" },
      hass: pollMock.hass,
    });
    assert.equal(pollMock.wsCalls.length, 1);

    pollCard.hass = {
      ...pollMock.hass,
      states: { "sensor.coco_drip_vwc": { entity_id: "sensor.coco_drip_vwc", state: "44.0" } },
    };
    await settle(pollCard);
    assert.equal(pollMock.wsCalls.length, 2);
  });

  test("enforces semantic HTML5 gauge markup, multi-zone ARIA labels, and defensive empty-entities rendering", async () => {
    const baseZone = makeZone({
      zone_id: "z_north",
      name: "North Bed",
      status: "locked_daily_cap",
      is_locked: true,
      lockout_reason: "daily cap reached",
      can_water_now: false,
      can_reset_lockout: true,
    });
    const missingEntitiesZone: IrrigationZonePayload = makeZone({
      zone_id: "z_south",
      name: "South Bed",
      vwc_pct: null,
      vwc_unavailable: true,
      can_water_now: false,
    });
    // Simulate a malformed WS payload that omits `entities` without unsafe type casts
    Reflect.deleteProperty(missingEntitiesZone, "entities");

    const { hass } = createMockHass({
      payload: makePayload({ zones: [baseZone, missingEntitiesZone] }),
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Tent 1", show_header: true },
      hass,
    });
    const root = requireShadowRoot(card);

    // Valid HTML5: interactive <button class="irr-gauge"> contains <span class="kc-gauge-track">, never <div>
    const gaugeBtn = requireEl<HTMLButtonElement>(
      root,
      '[data-vwc-zone="z_north"] button.irr-gauge',
    );
    assert.equal(gaugeBtn.querySelector("div"), null);
    assert.ok(gaugeBtn.querySelector("span.kc-gauge-track"));
    assert.ok(gaugeBtn.getAttribute("aria-label")?.includes("North Bed"));

    // Multi-zone ARIA labels include zone name; disabled VWC button omits empty title=""
    assert.ok(
      requireEl<HTMLButtonElement>(root, '[data-vwc-zone="z_north"] .irr-vwc-btn')
        .getAttribute("aria-label")
        ?.includes("North Bed"),
    );
    assert.equal(
      requireEl<HTMLButtonElement>(root, '[data-vwc-zone="z_south"] .irr-vwc-btn').getAttribute(
        "title",
      ),
      null,
    );
    assert.ok(
      requireEl<HTMLButtonElement>(root, '[data-zone-id="z_north"] .irr-budget-btn')
        .getAttribute("aria-label")
        ?.includes("North Bed"),
    );
    assert.ok(
      requireEl<HTMLButtonElement>(root, '[data-zone-id="z_north"] [data-chip="ec"]')
        .getAttribute("aria-label")
        ?.includes("North Bed"),
    );
    assert.ok(
      requireEl<HTMLButtonElement>(root, '[data-reset-lockout="z_north"]')
        .getAttribute("aria-label")
        ?.includes("North Bed"),
    );

    // Malformed zone with omitted entities renders safely with disabled controls
    assert.equal(requireEl<HTMLButtonElement>(root, '[data-water-now="z_south"]').disabled, true);
    assert.equal(requireEl<HTMLButtonElement>(root, '[data-zone-ident="z_south"]').disabled, true);
  });
});
