import assert from "node:assert/strict";
import { test, vi } from "vitest";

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
  KrautControlIrrigationCard,
  nextIntervalTargetIso,
  waterNowDisabledReason,
  zoneStatusIcon,
  zoneStatusTone,
} from "../src/cards/irrigation/irrigation-card.ts";
import { IRRIGATION_CARD_I18N } from "../src/generated/i18n/irrigation_card.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  HomeAssistant,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
} from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

function makeZone(overrides: Partial<IrrigationZonePayload> = {}): IrrigationZonePayload {
  return {
    zone_id: "zone_1",
    name: "Coco Drip Zone",
    substrate: "coco_rockwool",
    substrate_label: "Coco / Rockwool",
    mode: "moisture_autopilot",
    mode_label: "Pulse & Soak",
    status: "idle",
    status_label: "Idle",
    severity: "ok",
    is_locked: false,
    lockout_reason: null,
    is_pulsing: false,
    is_soaking: false,
    pulse_ends_at_iso: null,
    soak_until_iso: null,
    last_watered_iso: "2026-12-18T18:00:00Z",
    pulses_in_cycle: 0,
    advisor_recommendation: null,
    has_vwc_sensor: true,
    vwc_pct: 46.5,
    vwc_unavailable: false,
    target_vwc_band: [35, 62],
    daily_runtime_s: 36,
    daily_max_s: 180,
    daily_budget_pct: 20,
    pulse_seconds: 15,
    effective_pulse_seconds: 15,
    interval_hours: 24,
    next_interval_at_iso: null,
    nutrient_drift: false,
    reservoir_empty: false,
    leak_detected: false,
    leak_sensor_unavailable: false,
    ec: {
      value: 1.85,
      min: 0.4,
      max: 3.2,
      unit: "mS/cm",
      status: "ok",
      entity_id: "sensor.coco_ec",
    },
    ph: {
      value: 5.95,
      min: 5.4,
      max: 6.8,
      unit: "",
      status: "ok",
      entity_id: "sensor.coco_ph",
    },
    water_temp: {
      value: 25.4,
      min: 16.0,
      max: 24.0,
      unit: "°C",
      status: "high",
      entity_id: "sensor.coco_water_temp",
    },
    entities: {
      status: "sensor.coco_drip_status",
      soil_moisture: "sensor.coco_drip_vwc",
      daily_runtime: "sensor.coco_drip_daily",
      lockout: "binary_sensor.coco_drip_lockout",
      nutrient_drift: "binary_sensor.coco_drip_drift",
      water_now: "button.coco_drip_water_now",
      reset_lockout: "button.coco_drip_reset_lockout",
      actuator: "switch.irrigation_pump",
    },
    can_water_now: true,
    can_reset_lockout: false,
    ...overrides,
  };
}

function makePayload(
  overrides: Partial<IrrigationOverviewPayload> = {},
): IrrigationOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Flower Tent 1",
    phase: "late_flower",
    phase_label: "Late Flower / Ripening",
    operating_mode: "autopilot",
    server_now_utc: "2026-12-18T20:15:00Z",
    zones: [makeZone()],
    ...overrides,
  };
}

test("pure irrigation helpers compute dynamic VWC gauge, timers, formatting, and tones", () => {
  // Dynamic ±20% padded window around [35, 62] -> [15, 82]
  const coco = computeVwcGauge(46.5, [35, 62], false);
  assert.ok(coco);
  assert.equal(coco.scaleMin, 15);
  assert.equal(coco.scaleMax, 82);
  assert.equal(coco.status, "in_band");
  assert.ok(
    coco.needlePct !== null && coco.needlePct > coco.lowPct && coco.needlePct < coco.highPct,
  );

  // Dry reading below padded scale expands window cleanly (clamped >= 0)
  const dry = computeVwcGauge(10, [45, 56], false);
  assert.ok(dry);
  assert.equal(dry.status, "dry");
  assert.equal(dry.scaleMin, 7);
  assert.ok(dry.needlePct !== null && dry.needlePct < dry.lowPct);

  // Wet reading above target band
  const wet = computeVwcGauge(92, [50, 68], false);
  assert.ok(wet);
  assert.equal(wet.status, "wet");
  assert.equal(wet.scaleMax, 95);

  // Unavailable VWC omits needle
  const unavail = computeVwcGauge(null, [35, 62], true);
  assert.ok(unavail);
  assert.equal(unavail.status, "unavailable");
  assert.equal(unavail.needlePct, null);

  // Invalid band returns null
  assert.equal(computeVwcGauge(50, null, false), null);
  assert.equal(computeVwcGauge(50, [60, 40], false), null);

  // Icons & tones across all 12 IrrigationZoneStatus values
  for (const st of [
    "idle",
    "pulsing",
    "soaking",
    "manual_pulse",
    "dark_window_blocked",
    "leak_sensor_unavailable",
    "locked_leak",
    "locked_empty_reservoir",
    "locked_daily_cap",
    "locked_pulse_watchdog",
    "locked_no_moisture_response",
    "standby",
  ]) {
    assert.ok(zoneStatusIcon(st).startsWith("mdi:"));
  }
  assert.equal(zoneStatusIcon("idle", true, false), "mdi:pump-off");
  assert.equal(zoneStatusIcon("idle", false, true), "mdi:pause-circle-outline");
  assert.equal(zoneStatusIcon("locked_leak", true, false), "mdi:pipe-leak");
  assert.equal(zoneStatusTone("error", "locked_leak"), "error");
  assert.equal(zoneStatusTone("warning", "leak_sensor_unavailable"), "warn");
  assert.equal(zoneStatusTone("ok", "idle", true, false), "warn");
  assert.equal(zoneStatusTone("ok", "idle", false, true), "warn");
  assert.equal(zoneStatusTone("active", "pulsing"), "active");
  assert.equal(zoneStatusTone("info", "soaking"), "info");
  assert.equal(zoneStatusTone("info", "dark_window_blocked"), "muted");
  assert.equal(zoneStatusTone("ok", "idle"), "ok");

  // Formatting (including >= 5m minute rollover and German localization)
  assert.equal(formatDecimal(1.85, 2, "en"), "1.85");
  assert.equal(formatDecimal(1.85, 2, "de"), "1,85");
  assert.equal(formatSecondsShort(36, "en"), "36 s");
  assert.equal(formatSecondsShort(6.5, "de"), "6,5 s");
  assert.equal(formatSecondsShort(300, "en"), "5m");
  assert.equal(formatSecondsShort(1840, "en"), "30m 40s");
  assert.equal(formatSecondsShort(300, "de"), "5 Min.");
  assert.equal(formatSecondsShort(1840, "de"), "30 Min. 40 s");
  assert.equal(formatSecondsShort(Number.NaN, "en"), "0 s");

  // Lockout reason capitalization (DE vs EN)
  assert.equal(
    formatLockoutReason("kein Bodenfeuchte-Anstieg nach Bewässerung", "de"),
    "Kein Bodenfeuchte-Anstieg nach Bewässerung",
  );
  assert.equal(formatLockoutReason("water leak detected", "en"), "water leak detected");
  assert.equal(formatLockoutReason(null, "de"), "");

  // Effective pulse & next interval helpers rely on backend-computed fields
  assert.equal(effectivePulseSeconds(makeZone({ effective_pulse_seconds: 8 })), 8);
  assert.equal(effectivePulseSeconds(makeZone({ effective_pulse_seconds: -5 })), 0);
  assert.equal(effectivePulseSeconds(makeZone({ effective_pulse_seconds: Number.NaN })), 0);
  assert.equal(
    nextIntervalTargetIso(
      makeZone({ mode: "interval", next_interval_at_iso: "2026-12-19T18:00:00Z" }),
      "autopilot",
    ),
    "2026-12-19T18:00:00Z",
  );
  assert.equal(
    nextIntervalTargetIso(makeZone({ mode: "interval", next_interval_at_iso: null }), "autopilot"),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({ mode: "moisture_autopilot", next_interval_at_iso: "2026-12-19T18:00:00Z" }),
    ),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({ mode: "interval", is_locked: true, next_interval_at_iso: "2026-12-19T18:00:00Z" }),
    ),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({
        mode: "interval",
        status: "leak_sensor_unavailable",
        next_interval_at_iso: "2026-12-19T18:00:00Z",
      }),
    ),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({
        mode: "interval",
        actuator_unavailable: true,
        next_interval_at_iso: "2026-12-19T18:00:00Z",
      }),
    ),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({
        mode: "interval",
        actuator_excluded: true,
        next_interval_at_iso: "2026-12-19T18:00:00Z",
      }),
    ),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({
        mode: "interval",
        daily_runtime_s: 180,
        daily_max_s: 180,
        next_interval_at_iso: "2026-12-19T18:00:00Z",
      }),
      "autopilot",
    ),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({ mode: "interval", next_interval_at_iso: "2026-12-19T18:00:00Z" }),
      "advisor",
    ),
    null,
  );
  assert.equal(
    nextIntervalTargetIso(
      makeZone({ mode: "interval", next_interval_at_iso: "2026-12-19T18:00:00Z" }),
      "standby",
    ),
    null,
  );

  // Countdown formatting (EN & DE) + interval formatting without frozen seconds
  const now = Date.parse("2026-12-18T20:00:00Z");
  assert.equal(formatRemainingCountdown("2026-12-18T20:00:14Z", now), "14 s");
  assert.equal(formatRemainingCountdown("2026-12-18T20:04:12Z", now), "4m 12s");
  assert.equal(formatRemainingCountdown("2026-12-18T20:05:00Z", now), "5m");
  assert.equal(formatRemainingCountdown("2026-12-18T21:15:00Z", now), "1h 15m");
  assert.equal(formatRemainingCountdown("2026-12-18T22:00:00Z", now), "2h");
  assert.equal(formatRemainingCountdown("2026-12-18T20:00:14Z", now, "de"), "14 s");
  assert.equal(formatRemainingCountdown("2026-12-18T20:04:12Z", now, "de"), "4 Min. 12 s");
  assert.equal(formatRemainingCountdown("2026-12-18T20:05:00Z", now, "de"), "5 Min.");
  assert.equal(formatRemainingCountdown("2026-12-18T21:15:00Z", now, "de"), "1 Std. 15 Min.");
  assert.equal(formatRemainingCountdown("2026-12-18T22:00:00Z", now, "de"), "2 Std.");
  assert.equal(formatRemainingCountdown("2026-12-18T19:59:00Z", now), null);
  assert.equal(formatRemainingCountdown("not-a-date", now), null);
  assert.equal(formatIntervalRemaining("2026-12-18T20:00:42Z", now, "en"), "soon");
  assert.equal(formatIntervalRemaining("2026-12-18T20:15:00Z", now, "en"), "15m");
  assert.equal(formatIntervalRemaining("2026-12-18T20:15:00Z", now, "de"), "15 Min.");
  assert.equal(formatIntervalRemaining("2026-12-18T21:30:00Z", now, "en"), "1h 30m");
  assert.equal(formatIntervalRemaining("2026-12-18T22:00:00Z", now, "de"), "2 Std.");
  assert.equal(formatIntervalRemaining("2026-12-18T19:59:00Z", now, "en"), null);
  assert.equal(formatIntervalRemaining(null, now, "en"), null);

  // Relative past formatting & idle refresh detection
  const L = IRRIGATION_CARD_I18N.en;
  assert.equal(formatRelativePast("2026-12-18T19:59:40Z", now, L), L.ago_just_now);
  assert.equal(formatRelativePast("2026-12-18T19:45:00Z", now, L), "15m ago");
  assert.equal(formatRelativePast("2026-12-18T18:00:00Z", now, L), "2h ago");
  assert.equal(formatRelativePast("2026-12-18T17:45:00Z", now, L), "2h 15m ago");
  assert.equal(formatRelativePast("2026-12-16T20:00:00Z", now, L), "2d ago");
  assert.equal(formatRelativePast(null, now, L), null);
  assert.equal(
    hasRelativeWateringTimestamp([makeZone({ last_watered_iso: "2026-12-18T19:00:00Z" })], now),
    true,
  );
  assert.equal(
    hasRelativeWateringTimestamp([makeZone({ last_watered_iso: "2026-12-16T19:00:00Z" })], now),
    false,
  );
  assert.equal(hasRelativeWateringTimestamp([makeZone({ last_watered_iso: null })], now), false);

  // Budget tones (including 0 s daily max), active/expired timers & disabled reasons
  assert.equal(dailyBudgetTone(50), "ok");
  assert.equal(dailyBudgetTone(50, 180), "ok");
  assert.equal(dailyBudgetTone(0, 0), "error");
  assert.equal(dailyBudgetTone(85), "warn");
  assert.equal(dailyBudgetTone(100), "error");
  assert.equal(hasActiveIrrigationTimer([makeZone()], now), false);
  const activeZone = makeZone({ is_pulsing: true, pulse_ends_at_iso: "2026-12-18T20:01:00Z" });
  assert.equal(activeZoneDeadlineIso(activeZone), "2026-12-18T20:01:00Z");
  assert.equal(hasActiveIrrigationTimer([activeZone], now), true);
  assert.equal(hasActiveIrrigationTimer([activeZone], Date.parse("2026-12-18T20:02:00Z")), false);
  assert.equal(expiredActiveTimerKey([activeZone], now), null);
  assert.equal(
    expiredActiveTimerKey([activeZone], Date.parse("2026-12-18T20:01:03Z")),
    "zone_1:2026-12-18T20:01:00Z",
  );
  assert.equal(waterNowDisabledReason(makeZone(), "autopilot", L), null);
  assert.equal(
    waterNowDisabledReason(makeZone({ can_water_now: false, is_pulsing: true }), "autopilot", L),
    L.water_now_running,
  );
  assert.equal(
    waterNowDisabledReason(makeZone({ can_water_now: false, is_locked: true }), "autopilot", L),
    L.water_now_disabled_locked,
  );
  assert.equal(
    waterNowDisabledReason(makeZone({ can_water_now: false, leak_detected: true }), "autopilot", L),
    L.water_now_disabled_leak,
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
    nextIntervalTargetIso(
      makeZone({
        mode: "interval",
        leak_sensor_unavailable: true,
        next_interval_at_iso: "2026-12-19T18:00:00Z",
      }),
      "autopilot",
    ),
    null,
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

test("KrautControlIrrigationCard renders waiting, skeleton, error-retry, empty, and multi-zone views", async () => {
  const stub = KrautControlIrrigationCard.getStubConfig();
  assert.equal(stub.type, "custom:kraut-control-irrigation-card");

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Flower Tent 1", show_header: true });
  document.body.appendChild(card);
  await settle(card);

  // Waiting state before hass is set
  assert.ok(card.shadowRoot?.querySelector(".kc-empty-state"));
  assert.equal(card.getCardSize(), 3);
  assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto" });

  // Pending WS call -> skeleton
  let rejectFirst!: (err: Error) => void;
  let callCount = 0;
  const payload = makePayload({
    zones: [
      makeZone(),
      makeZone({
        zone_id: "zone_2",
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

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    callWS: async <T>() => {
      callCount += 1;
      if (callCount === 1) {
        return await new Promise<T>((_res, rej) => {
          rejectFirst = rej;
        });
      }
      return payload as unknown as T;
    },
  };
  card.hass = hass;
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('ha-card[aria-busy="true"] .kc-skeleton'));
  assert.ok(
    (card.shadowRoot?.querySelector(".kc-badge")?.textContent || "").includes("Flower Tent 1"),
  );

  // Reject -> error box + Retry button recovers cleanly
  rejectFirst(new Error("ws timeout"));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector(".kc-error-box"));
  const retryBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".kc-retry-btn");
  assert.ok(retryBtn);
  retryBtn.click();
  await settle(card);

  assert.equal(card.shadowRoot?.querySelectorAll(".irr-zone").length, 2);
  // Zone 1 has VWC gauge + 3 reservoir chips (water_temp has drift arrow ↑ + inline target range, pH uses flask icon)
  assert.ok(card.shadowRoot?.querySelector('[data-vwc-zone="zone_1"] .irr-gauge-needle'));
  const wtChip = card.shadowRoot?.querySelector('[data-chip="water_temp"]');
  assert.ok(wtChip?.classList.contains("is-drift"));
  assert.ok((wtChip?.textContent || "").includes("↑"));
  assert.ok((wtChip?.textContent || "").includes("16.0–24.0"));
  assert.equal(
    card.shadowRoot?.querySelector('[data-chip="ph"] ha-icon')?.getAttribute("icon"),
    "mdi:flask-outline",
  );

  // Zone 2 (interval-only) omits VWC gauge and chips
  assert.equal(card.shadowRoot?.querySelector('[data-vwc-zone="zone_2"]'), null);
  assert.ok((card.shadowRoot?.textContent || "").includes("Not watered yet"));

  // Clicking zone ident / VWC / VWC gauge / budget / chip dispatches hass-more-info
  const moreInfoEvents: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  });
  card.shadowRoot?.querySelector<HTMLButtonElement>(".irr-zone-ident")?.click();
  card.shadowRoot?.querySelector<HTMLButtonElement>(".irr-vwc-btn")?.click();
  card.shadowRoot?.querySelector<HTMLElement>(".irr-gauge")?.click();
  card.shadowRoot?.querySelector<HTMLButtonElement>(".irr-budget-btn")?.click();
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-chip="ec"]')?.click();
  assert.deepEqual(moreInfoEvents, [
    "sensor.coco_drip_status",
    "sensor.coco_drip_vwc",
    "sensor.coco_drip_vwc",
    "sensor.coco_drip_daily",
    "sensor.coco_ec",
  ]);

  card.remove();
});

test("KrautControlIrrigationCard inline confirmation flows, Escape cancel, lockout reset, and push subscription", async () => {
  const pushRef: { cb: ((payload: IrrigationOverviewPayload) => void) | null } = { cb: null };
  const serviceCalls: Array<{ domain: string; service: string; data: Record<string, unknown> }> =
    [];
  let failService = false;

  const hass: HomeAssistant = {
    language: "de",
    states: {},
    connection: {
      subscribeMessage: async (cb) => {
        pushRef.cb = cb as (payload: IrrigationOverviewPayload) => void;
        return () => {};
      },
    },
    callWS: async <T>() => makePayload({ language: "de" }) as unknown as T,
    callService: async (domain, service, data) => {
      if (failService) throw new Error("pump blocked");
      serviceCalls.push({ domain, service, data: data || {} });
    },
  };

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Flower Tent 1", language: "de", show_header: false });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  assert.ok(pushRef.cb, "expected subscribeMessage callback");
  const emit = pushRef.cb;
  emit(makePayload({ language: "de" }));
  await settle(card);

  // Header hidden when show_header: false
  assert.equal(card.shadowRoot?.querySelector(".kc-card-header"), null);

  // Click Water now -> inline confirm bar opens, Escape cancels it
  const waterBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]');
  assert.ok(waterBtn);
  waterBtn.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-confirm-water="zone_1"]'));

  card.shadowRoot
    ?.querySelector("ha-card")
    ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);
  assert.equal(Boolean(card.shadowRoot?.querySelector('[data-confirm-water="zone_1"]')), false);

  // Re-open and confirm Water now -> calls button.press
  waterBtn.click();
  await settle(card);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-confirm-water-yes="zone_1"]')?.click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);
  assert.deepEqual(serviceCalls[0], {
    domain: "button",
    service: "press",
    data: { entity_id: "button.coco_drip_water_now" },
  });

  // Push lockout state -> error banner + inline Reset lockout confirmation + error dismiss
  emit(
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
  assert.ok(card.shadowRoot?.querySelector('[data-lockout-banner="zone_1"]'));
  assert.equal(
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]')?.disabled,
    true,
  );

  // Open reset confirmation, simulate service error, verify alert + dismiss
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-reset-lockout="zone_1"]')?.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-confirm-reset="zone_1"]'));

  failService = true;
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-confirm-reset-yes="zone_1"]')?.click();
  await settle(card);
  const dismissBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".kc-alert-dismiss");
  assert.ok(dismissBtn);
  dismissBtn.click();
  await settle(card);
  assert.equal(Boolean(card.shadowRoot?.querySelector(".kc-alert-dismiss")), false);

  // Confirm reset succeeds
  failService = false;
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-confirm-reset-yes="zone_1"]')?.click();
  await settle(card);
  assert.equal(serviceCalls.length, 2);
  assert.equal(serviceCalls[1].data.entity_id, "button.coco_drip_reset_lockout");

  // Push active soaking + offline leak + advisor note, verify Tier-1 card alerts & live timer cleanup
  const futureSoak = new Date(Date.now() + 95_000).toISOString();
  const clearSpy = vi.spyOn(globalThis, "clearInterval");
  emit(
    makePayload({
      language: "de",
      operating_mode: "advisor",
      zones: [
        makeZone({
          status: "soaking",
          status_label: "Einweichpause (Soak)",
          severity: "info",
          is_soaking: true,
          soak_until_iso: futureSoak,
          pulses_in_cycle: 2,
          leak_sensor_unavailable: true,
          advisor_recommendation: "Für 15 s gießen (Dryback-Ziel erreicht)",
          can_water_now: false,
        }),
      ],
    }),
  );
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector(".irr-countdown"));
  assert.ok(card.shadowRoot?.querySelector('[data-leak-offline="true"]'));
  assert.ok(card.shadowRoot?.querySelector('[data-advisor-banner="true"]'));
  assert.ok(card.shadowRoot?.querySelector('[data-advisor-note="zone_1"]'));

  // Push empty zones & not-found states cleanly
  emit(makePayload({ language: "de", zones: [] }));
  await settle(card);
  assert.ok(clearSpy.mock.calls.length >= 1, "expected 1s countdown timer to stop when idle");
  assert.ok(card.shadowRoot?.querySelector(".kc-empty-state"));

  emit({ found: false, language: "de", zones: [], empty_message: "Nicht gefunden" });
  await settle(card);
  assert.ok((card.shadowRoot?.textContent || "").includes("Nicht gefunden"));

  clearSpy.mockRestore();
  dismissFallbackToast();
  card.remove();
});

test("KrautControlIrrigationCard covers P1-P3 UX flows: active pulse drill-down, capped/standby confirm, scoped errors, disabled hints, interval next, and document Escape", async () => {
  const pushRef: { cb: ((payload: IrrigationOverviewPayload) => void) | null } = { cb: null };
  let subscribeCalls = 0;
  let resolveService!: () => void;
  let rejectService!: (err: Error) => void;

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    connection: {
      subscribeMessage: async (cb) => {
        subscribeCalls += 1;
        if (subscribeCalls === 1) {
          throw new Error("transient subscribe error");
        }
        pushRef.cb = cb as (payload: IrrigationOverviewPayload) => void;
        return () => {};
      },
    },
    callWS: async <T>() => {
      if (subscribeCalls === 1) {
        throw new Error("initial fallback failed");
      }
      return makePayload() as unknown as T;
    },
    callService: async () =>
      await new Promise<void>((res, rej) => {
        resolveService = res;
        rejectService = rej;
      }),
  };

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Flower Tent 1", language: "en", show_header: true });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  // Retry resets WsSubscriptionController so subscribeMessage is re-attempted (not stuck in fallback)
  assert.ok(card.shadowRoot?.querySelector(".kc-error-box"));
  card.shadowRoot?.querySelector<HTMLButtonElement>(".kc-retry-btn")?.click();
  await settle(card);
  assert.equal(subscribeCalls, 2);
  assert.ok(pushRef.cb);
  const emit = pushRef.cb;

  // 1) Active pulse shows live countdown in button (not duplicated in meta row), Label-in-Name aria-label,
  //    correct 1-indexed Pulse #N, and opens actuator more-info (not confirm bar)
  const moreInfoIds: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  });
  emit(
    makePayload({
      server_now_utc: new Date().toISOString(),
      zones: [
        makeZone({
          status: "pulsing",
          status_label: "Watering pulse",
          severity: "active",
          is_pulsing: true,
          pulses_in_cycle: 1,
          pulse_ends_at_iso: new Date(Date.now() + 12_000).toISOString(),
          can_water_now: false,
        }),
      ],
    }),
  );
  await settle(card);
  const runningBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]');
  assert.ok(runningBtn && !runningBtn.disabled);
  assert.ok((runningBtn.textContent || "").includes("Watering ·"));
  assert.ok((runningBtn.getAttribute("aria-label") || "").includes("Watering ·"));
  assert.ok((runningBtn.getAttribute("aria-label") || "").includes("Open pump / valve details"));
  assert.equal(card.shadowRoot?.querySelector(".irr-countdown"), null);
  assert.equal(
    card.shadowRoot?.querySelector('[data-cycle-pulse="zone_1"]')?.textContent?.trim(),
    "· Pulse #2",
  );
  runningBtn.click();
  await settle(card);
  assert.deepEqual(moreInfoIds, ["switch.irrigation_pump"]);
  assert.equal(card.shadowRoot?.querySelector('[data-confirm-water="zone_1"]'), null);

  // 2) Budget-capped confirmation prompt + aria-labelledby + document Escape + busy Starting… + zone-scoped error + orphan fallback
  emit(
    makePayload({
      zones: [
        makeZone({
          pulse_seconds: 20,
          effective_pulse_seconds: 5,
          pulse_cap_reason: "budget",
          daily_runtime_s: 175,
          daily_max_s: 180,
          can_water_now: true,
        }),
      ],
    }),
  );
  await settle(card);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]')?.click();
  await settle(card);
  const waterConfirm = card.shadowRoot?.querySelector('[data-confirm-water="zone_1"]');
  const labelledBy = waterConfirm?.getAttribute("aria-labelledby");
  assert.ok(labelledBy);
  assert.ok((card.shadowRoot?.getElementById(labelledBy)?.textContent || "").includes("5 s"));
  assert.ok((waterConfirm?.textContent || "").includes("capped by remaining daily budget"));

  // Document-level Escape closes confirm bar cleanly
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector('[data-confirm-water="zone_1"]'), null);

  // Watchdog-capped pulse attributes cap to pulse watchdog (not daily budget)
  emit(
    makePayload({
      zones: [
        makeZone({
          pulse_seconds: 60,
          effective_pulse_seconds: 30,
          pulse_cap_reason: "watchdog",
          daily_runtime_s: 0,
          daily_max_s: 180,
          can_water_now: true,
        }),
      ],
    }),
  );
  await settle(card);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]')?.click();
  await settle(card);
  assert.ok(
    (card.shadowRoot?.querySelector('[data-confirm-water="zone_1"]')?.textContent || "").includes(
      "capped by pulse watchdog",
    ),
  );
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);

  // Standby/Drying caution prompt + busy button label + scoped error
  emit(
    makePayload({
      phase: "drying",
      phase_label: "Drying (60/60)",
      zones: [makeZone({ can_water_now: true })],
    }),
  );
  await settle(card);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]')?.click();
  await settle(card);
  assert.ok(
    (card.shadowRoot?.querySelector('[data-confirm-water="zone_1"]')?.textContent || "").includes(
      "Drying (60/60)",
    ),
  );
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-confirm-water-yes="zone_1"]')?.click();
  await settle(card);
  assert.ok(
    (
      card.shadowRoot?.querySelector('[data-confirm-water-yes="zone_1"]')?.textContent || ""
    ).includes("Starting…"),
  );
  rejectService(new Error("valve offline"));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-zone-id="zone_1"] [data-action-error]'));

  // If the errored zone disappears, error falls back cleanly to card-top orphan alert
  emit(makePayload({ zones: [makeZone({ zone_id: "zone_other", name: "Other Zone" })] }));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector(".irr-orphan-error"));

  // 3) Tier-1 Advisor banner (no per-zone duplicate hint), dark_window tooltip + label,
  //    unavailable VWC dimming, and interval next-in / < 1 min / due-soon display (in autopilot only)
  emit(
    makePayload({
      operating_mode: "advisor",
      zones: [
        makeZone({
          zone_id: "z_dark",
          status: "dark_window_blocked",
          status_label: "Waiting for daytime window",
          severity: "info",
          vwc_pct: null,
          vwc_unavailable: true,
          can_water_now: false,
          advisor_recommendation: null,
        }),
        makeZone({
          zone_id: "z_int_adv",
          mode: "interval",
          mode_label: "Interval (24h)",
          has_vwc_sensor: true,
          last_watered_iso: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          next_interval_at_iso: new Date(Date.now() + 3 * 3_600_000).toISOString(),
          can_water_now: false,
        }),
      ],
    }),
  );
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-advisor-banner="true"]'));
  assert.equal(card.shadowRoot?.querySelector('[data-disabled-hint="z_dark"]'), null);
  assert.equal(card.shadowRoot?.querySelector('[data-next-interval="z_int_adv"]'), null);
  assert.ok(card.shadowRoot?.querySelector('[data-vwc-zone="z_dark"] .irr-gauge.is-unavailable'));
  const darkTip = card.shadowRoot?.querySelector<HTMLElement & { label?: string }>(
    '[data-zone-id="z_dark"] .irr-state-line kc-tooltip',
  );
  assert.ok(darkTip);
  assert.equal(darkTip.label, "Daytime watering window info");
  // Interval-mode VWC tooltip explains reference corridor rather than Pulse & Soak triggers
  const intervalVwcTip = card.shadowRoot?.querySelector<
    HTMLElement & { text?: string; label?: string }
  >('[data-vwc-zone="z_int_adv"] kc-tooltip');
  assert.ok(intervalVwcTip?.text?.includes("Interval mode waters on schedule"));
  assert.equal(intervalVwcTip?.label, "VWC target band info");

  // Autopilot interval forecasts: Next in Xh, Next in < 1 min, Due soon, plus daily-cap disabled hint
  emit(
    makePayload({
      operating_mode: "autopilot",
      server_now_utc: new Date().toISOString(),
      zones: [
        makeZone({
          zone_id: "z_int_future",
          mode: "interval",
          mode_label: "Interval (24h)",
          has_vwc_sensor: false,
          last_watered_iso: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          next_interval_at_iso: new Date(Date.now() + 3 * 3_600_000).toISOString(),
          can_water_now: true,
        }),
        makeZone({
          zone_id: "z_int_soon",
          mode: "interval",
          mode_label: "Interval (24h)",
          has_vwc_sensor: false,
          last_watered_iso: new Date(Date.now() - 23.99 * 3_600_000).toISOString(),
          next_interval_at_iso: new Date(Date.now() + 35_000).toISOString(),
          can_water_now: true,
        }),
        makeZone({
          zone_id: "z_int_due",
          mode: "interval",
          mode_label: "Interval (24h)",
          has_vwc_sensor: false,
          last_watered_iso: new Date(Date.now() - 26 * 3_600_000).toISOString(),
          next_interval_at_iso: new Date(Date.now() - 3_600_000).toISOString(),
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
  assert.ok(
    (
      card.shadowRoot?.querySelector('[data-next-interval="z_int_future"]')?.textContent || ""
    ).includes("Next in"),
  );
  assert.ok(
    (
      card.shadowRoot?.querySelector('[data-next-interval="z_int_soon"]')?.textContent || ""
    ).includes("Next in < 1 min"),
  );
  assert.ok(
    (
      card.shadowRoot?.querySelector('[data-next-interval="z_int_due"]')?.textContent || ""
    ).includes("Due soon"),
  );
  assert.ok(card.shadowRoot?.querySelector('[data-disabled-hint="z_cap"]'));

  // 4) German lockout capitalization + deduplicated short meta status ("Gesperrt")
  card.setConfig({ growbox: "Flower Tent 1", language: "de", show_header: true });
  await settle(card);
  const emitDe = pushRef.cb;
  assert.ok(emitDe);
  emitDe(
    makePayload({
      language: "de",
      zones: [
        makeZone({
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
  assert.ok(
    (card.shadowRoot?.querySelector('[data-lockout-banner="zone_1"]')?.textContent || "").includes(
      "Kein Bodenfeuchte-Anstieg",
    ),
  );
  assert.equal(card.shadowRoot?.querySelector(".irr-state-label")?.textContent?.trim(), "Gesperrt");

  // Keep resolveService referenced cleanly
  assert.equal(typeof resolveService, "function");
  dismissFallbackToast();
  card.remove();
});

test("KrautControlIrrigationCard covers review fixes: actuator faults, active lockout hints, WS reconnect/lang reactivity, setConfig reset, clock skew, concurrent actions, and configForm", async () => {
  // Visual Card Picker configForm
  const form = KrautControlIrrigationCard.getConfigForm() as {
    schema: Array<{ name: string }>;
    computeLabel: (s: { name: string }) => string;
  };
  assert.equal(form.schema.length, 3);
  assert.equal(form.computeLabel({ name: "growbox" }), "Growbox name (optional)");
  assert.equal(form.computeLabel({ name: "other" }), "other");

  const subCalls: Array<{ connId: string; params: Record<string, unknown> }> = [];
  const cbs: Array<(payload: IrrigationOverviewPayload) => void> = [];
  let wsFallbacks = 0;
  let unsubCount = 0;
  const pendingResolvers: Record<string, () => void> = {};

  const makeConn = (connId: string) => ({
    subscribeMessage: async <T>(
      cb: (event: T) => void,
      msg: Record<string, unknown>,
    ): Promise<() => void> => {
      subCalls.push({ connId, params: msg });
      cbs.push(cb as unknown as (payload: IrrigationOverviewPayload) => void);
      return () => {
        unsubCount += 1;
      };
    },
  });

  const conn1 = makeConn("c1");
  const conn2 = makeConn("c2");

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Tent A", show_header: true });
  document.body.appendChild(card);

  const hass1: HomeAssistant = {
    language: "en",
    locale: { language: "en" },
    states: {},
    connection: conn1,
    callWS: async <T>() => {
      wsFallbacks += 1;
      return makePayload({ growbox: "Tent A" }) as unknown as T;
    },
    callService: async (_domain, _service, data) => {
      const eid = String(data?.entity_id || "");
      await new Promise<void>((res) => {
        pendingResolvers[eid] = res;
      });
    },
  };
  card.hass = hass1;
  await settle(card);
  assert.equal(subCalls.length, 1);
  assert.equal(subCalls[0].params.language, "en");
  assert.equal(wsFallbacks, 0);

  // Push payload with actuator_unavailable, actuator_excluded, and active-fault lockout
  cbs[0](
    makePayload({
      growbox: "Tent A",
      language: "en",
      // Simulate server clock 30s ahead of browser clock
      server_now_utc: new Date(Date.now() + 30_000).toISOString(),
      zones: [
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
          zone_id: "z_lock_active",
          name: "Wet Leak Zone",
          status: "locked_leak",
          status_label: "Locked (water leak)",
          severity: "error",
          is_locked: true,
          lockout_reason: "water leak detected",
          lockout_condition_active: true,
          leak_detected: true,
          can_water_now: false,
          can_reset_lockout: false,
        }),
        makeZone({
          zone_id: "z_skew",
          name: "Skew Pulse Zone",
          status: "pulsing",
          status_label: "Watering pulse",
          severity: "active",
          is_pulsing: true,
          // Ends 40s from client clock -> 10s remaining relative to +30s server clock
          pulse_ends_at_iso: new Date(Date.now() + 40_000).toISOString(),
          can_water_now: false,
        }),
      ],
    }),
  );
  await settle(card);

  // Actuator unavailable / excluded banners + non-interactive role="img" gauge when no soil entity
  assert.ok(
    (
      card.shadowRoot?.querySelector('[data-actuator-issue="z_unavail"]')?.textContent || ""
    ).includes("Pump / valve unavailable"),
  );
  assert.ok(
    (card.shadowRoot?.querySelector('[data-actuator-issue="z_excl"]')?.textContent || "").includes(
      "paused in Devices & Control",
    ),
  );
  assert.ok(
    card.shadowRoot?.querySelector('[data-vwc-zone="z_unavail"] div.irr-gauge[role="img"]'),
  );
  // Active leak condition hint rendered & Reset button omitted
  assert.ok(
    (
      card.shadowRoot?.querySelector('[data-lockout-active-hint="z_lock_active"]')?.textContent ||
      ""
    ).includes("Leak sensor still wet"),
  );
  assert.equal(card.shadowRoot?.querySelector('[data-reset-lockout="z_lock_active"]'), null);
  // Clock-skew-compensated countdown shows ~10 s (not 40 s)
  const skewBtnText =
    card.shadowRoot?.querySelector('[data-water-now="z_skew"]')?.textContent || "";
  assert.ok(
    skewBtnText.includes("10 s") || skewBtnText.includes("11 s") || skewBtnText.includes("9 s"),
    `expected ~10 s compensated countdown, got "${skewBtnText}"`,
  );

  // HA UI language switch without config.language re-subscribes in German
  card.hass = { ...hass1, language: "de", locale: { language: "de" } };
  await settle(card);
  assert.equal(subCalls.length, 2);
  assert.equal(subCalls[1].params.language, "de");

  // Reconnecting with a new hass.connection re-subscribes cleanly
  card.hass = { ...hass1, language: "de", locale: { language: "de" }, connection: conn2 };
  await settle(card);
  assert.equal(subCalls.length, 3);
  assert.equal(subCalls[2].connId, "c2");

  // Concurrent cross-zone actions: finishing Zone 1 must NOT close Zone 2's confirm bar
  cbs[2](
    makePayload({
      growbox: "Tent A",
      language: "en",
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
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z1"]')?.click();
  await settle(card);
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z1"]')?.click();
  await settle(card);
  // Open Zone 2 confirm while Zone 1 service call is in flight
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z2"]')?.click();
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('[data-confirm-water="z2"]'));
  pendingResolvers["button.z1_water"]?.();
  await settle(card);
  assert.ok(
    card.shadowRoot?.querySelector('[data-confirm-water="z2"]'),
    "Zone 1 completion must not close Zone 2 confirm bar",
  );

  // Switching growbox in setConfig clears stale _data immediately without double-fetching
  const prevFallbacks = wsFallbacks;
  card.setConfig({ growbox: "Tent B", show_header: true });
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector('ha-card[aria-busy="true"] .kc-skeleton'));
  assert.equal(wsFallbacks, prevFallbacks);

  // Clearing hass tears down active WS subscription
  const prevUnsubs = unsubCount;
  card.hass = undefined;
  assert.ok(unsubCount > prevUnsubs);

  dismissFallbackToast();
  card.remove();
});

test("sensor_unavailable status uses warning tone, paused badge, and suppresses interval forecast", () => {
  assert.equal(zoneStatusIcon("sensor_unavailable"), "mdi:water-alert-outline");
  assert.equal(zoneStatusTone("warning", "sensor_unavailable"), "warn");
  assert.equal(zoneStatusTone("ok", "sensor_unavailable"), "warn");
  assert.equal(
    nextIntervalTargetIso(
      makeZone({
        mode: "interval",
        status: "sensor_unavailable",
        next_interval_at_iso: "2026-12-19T10:00:00Z",
      }),
      "autopilot",
    ),
    null,
  );
});

test("custom_vwc_override displays Custom target label and tooltips in EN and DE", async () => {
  const pushRef: { cb: ((payload: IrrigationOverviewPayload) => void) | null } = { cb: null };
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
  const hass: HomeAssistant = {
    language: "en",
    states: {},
    connection: {
      subscribeMessage: async (cb) => {
        pushRef.cb = cb as (payload: IrrigationOverviewPayload) => void;
        return () => {};
      },
    },
    callWS: async <T>() => initialPayload as unknown as T,
    callService: async () => {},
  };

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Flower Tent 1" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  assert.ok(pushRef.cb);
  pushRef.cb(initialPayload);
  await settle(card);

  const z1Target = card.shadowRoot?.querySelector(
    '[data-vwc-zone="z_custom"] .irr-vwc-target',
  )?.textContent;
  assert.equal(z1Target?.trim(), "Custom 28–44%");
  const z1Tip = card.shadowRoot?.querySelector('[data-vwc-zone="z_custom"] kc-tooltip') as
    | (HTMLElement & { text?: string })
    | null;
  assert.ok(z1Tip?.text?.includes("Custom zone VWC band"));

  const z2Tip = card.shadowRoot?.querySelector('[data-vwc-zone="z_interval_custom"] kc-tooltip') as
    | (HTMLElement & { text?: string })
    | null;
  assert.ok(z2Tip?.text?.includes("Custom zone VWC reference band"));

  // German custom target label (including fractional custom VWC precision)
  card.setConfig({ growbox: "Flower Tent 1", language: "de" });
  await settle(card);
  assert.ok(pushRef.cb);
  pushRef.cb(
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
    card.shadowRoot
      ?.querySelector('[data-vwc-zone="z_custom"] .irr-vwc-target')
      ?.textContent?.trim(),
    "Eigen 28,5–44,5 %",
  );

  card.remove();
});

test("KrautControlIrrigationCard review hardening: leak fail-closed alert, sensor_unavailable label, semantic HTML & ARIA, display-only setConfig, stale in-flight guard, reconnect sync, and error dismiss focus", async () => {
  let wsCalls = 0;
  let resolveService = null as (() => void) | null;
  let rejectService = null as ((err: Error) => void) | null;
  let activePayload = makePayload({
    language: "en",
    server_now_utc: new Date().toISOString(),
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
        entities: {
          status: "sensor.south_status",
          soil_moisture: null,
          daily_runtime: "sensor.south_daily",
          water_now: "button.south_water_now",
        },
      }),
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    callWS: async <T>() => {
      wsCalls += 1;
      return activePayload as unknown as T;
    },
    callService: async () =>
      await new Promise<void>((res, rej) => {
        resolveService = res;
        rejectService = rej;
      }),
  };

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Tent 1", show_header: true });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  assert.equal(wsCalls, 1);

  // 1) Offline leak banner uses role="alert", disables Water now, and avoids duplicate per-zone hint
  const leakBanner = card.shadowRoot?.querySelector('[data-leak-offline="true"]');
  assert.equal(leakBanner?.getAttribute("role"), "alert");
  assert.ok(leakBanner?.textContent?.includes("automatic and manual watering paused"));
  assert.equal(
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z_leak_off"]')?.disabled,
    true,
  );
  assert.equal(card.shadowRoot?.querySelector('[data-disabled-hint="z_leak_off"]'), null);
  assert.equal(
    card.shadowRoot
      ?.querySelector('[data-zone-id="z_leak_off"] .irr-state-label')
      ?.textContent?.trim(),
    "Paused",
  );

  // 2) sensor_unavailable keeps its full diagnostic backend label (no card banner duplicates it)
  assert.equal(
    card.shadowRoot
      ?.querySelector('[data-zone-id="z_vwc_off"] .irr-state-label')
      ?.textContent?.trim(),
    "Paused (Moisture sensor unavailable)",
  );

  // 3) Valid HTML5: <button class="irr-gauge"> contains <span class="kc-gauge-track"> (never <div>)
  const gaugeBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-vwc-zone="z_leak_off"] button.irr-gauge',
  );
  assert.ok(gaugeBtn);
  assert.equal(gaugeBtn.querySelector("div"), null);
  assert.ok(gaugeBtn.querySelector("span.kc-gauge-track"));

  // 4) Multi-zone accessible labels include zone name + no empty title="" on disabled VWC button
  const vwcBtn1 = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-vwc-zone="z_leak_off"] .irr-vwc-btn',
  );
  assert.ok(vwcBtn1?.getAttribute("aria-label")?.includes("North Bed"));
  const vwcBtn2 = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-vwc-zone="z_vwc_off"] .irr-vwc-btn',
  );
  assert.equal(vwcBtn2?.getAttribute("title"), null);
  const budgetBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-zone-id="z_leak_off"] .irr-budget-btn',
  );
  assert.ok(budgetBtn?.getAttribute("aria-label")?.includes("North Bed"));
  const ecChip = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-zone-id="z_leak_off"] [data-chip="ec"]',
  );
  assert.ok(ecChip?.getAttribute("aria-label")?.includes("North Bed"));

  // 5) Display-only setConfig toggle (show_header) must NOT trigger redundant WS refetch
  card.setConfig({ growbox: "Tent 1", show_header: false });
  await settle(card);
  assert.equal(wsCalls, 1);
  assert.equal(card.shadowRoot?.querySelector(".kc-card-header"), null);

  // 6) Dismissing an action error returns focus to the zone's active confirm cancel button
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z_vwc_off"]')?.click();
  await settle(card);
  card.shadowRoot
    ?.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z_vwc_off"]')
    ?.click();
  await settle(card);
  rejectService?.(new Error("boom"));
  await settle(card);
  const dismissBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-zone-id="z_vwc_off"] .kc-alert-dismiss',
  );
  assert.ok(dismissBtn);
  dismissBtn.click();
  await settle(card);
  assert.equal(
    card.shadowRoot?.activeElement?.hasAttribute("data-confirm-cancel"),
    true,
    "dismissing action error should return focus to confirm cancel button",
  );

  // 7) Switching growbox mid-service-call prevents stale error/toast leaking onto the new growbox
  card.shadowRoot
    ?.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z_vwc_off"]')
    ?.click();
  await settle(card);
  const staleReject = rejectService;
  activePayload = makePayload({ growbox: "Tent 2", zones: [makeZone({ zone_id: "z_new" })] });
  card.setConfig({ growbox: "Tent 2", show_header: true });
  await settle(card);
  staleReject?.(new Error("late tent 1 failure"));
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector("[data-action-error]"), null);
  assert.equal(card.shadowRoot?.querySelector(".irr-orphan-error"), null);

  // 8) Reconnect & visibilitychange refresh _nowMs and boundary-refresh expired timers immediately
  const expiredIso = new Date(Date.now() - 5_000).toISOString();
  activePayload = makePayload({
    growbox: "Tent 2",
    server_now_utc: new Date().toISOString(),
    zones: [
      makeZone({
        zone_id: "z_new",
        status: "pulsing",
        is_pulsing: true,
        pulse_ends_at_iso: expiredIso,
      }),
    ],
  });
  card.setConfig({ growbox: "Tent 2", language: "de" });
  await settle(card);
  const callsBeforeReconnect = wsCalls;
  card.remove();
  document.body.appendChild(card);
  await settle(card);
  assert.ok(
    wsCalls > callsBeforeReconnect,
    "expected reconnect to trigger expired boundary refresh",
  );

  // Keep resolveService referenced cleanly
  assert.equal(typeof resolveService, "function");
  dismissFallbackToast();
  card.remove();
});

test("KrautControlIrrigationCard review hardening: leak fail-closed alert, sensor_unavailable label, semantic HTML & ARIA, display-only setConfig, stale in-flight guard, reconnect sync, and error dismiss focus", async () => {
  let wsCalls = 0;
  let resolveService = null as (() => void) | null;
  let rejectService = null as ((err: Error) => void) | null;
  let activePayload = makePayload({
    language: "en",
    server_now_utc: new Date().toISOString(),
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
        entities: {
          status: "sensor.south_status",
          soil_moisture: null,
          daily_runtime: "sensor.south_daily",
          water_now: "button.south_water_now",
        },
      }),
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    callWS: async <T>() => {
      wsCalls += 1;
      return activePayload as unknown as T;
    },
    callService: async () =>
      await new Promise<void>((res, rej) => {
        resolveService = res;
        rejectService = rej;
      }),
  };

  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Tent 1", show_header: true });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  assert.equal(wsCalls, 1);

  // 1) Offline leak banner uses role="alert", disables Water now, and avoids duplicate per-zone hint
  const leakBanner = card.shadowRoot?.querySelector('[data-leak-offline="true"]');
  assert.equal(leakBanner?.getAttribute("role"), "alert");
  assert.ok(leakBanner?.textContent?.includes("automatic and manual watering paused"));
  assert.equal(
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z_leak_off"]')?.disabled,
    true,
  );
  assert.equal(card.shadowRoot?.querySelector('[data-disabled-hint="z_leak_off"]'), null);
  assert.equal(
    card.shadowRoot
      ?.querySelector('[data-zone-id="z_leak_off"] .irr-state-label')
      ?.textContent?.trim(),
    "Paused",
  );

  // 2) sensor_unavailable keeps its full diagnostic backend label (no card banner duplicates it)
  assert.equal(
    card.shadowRoot
      ?.querySelector('[data-zone-id="z_vwc_off"] .irr-state-label')
      ?.textContent?.trim(),
    "Paused (Moisture sensor unavailable)",
  );

  // 3) Valid HTML5: <button class="irr-gauge"> contains <span class="kc-gauge-track"> (never <div>)
  const gaugeBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-vwc-zone="z_leak_off"] button.irr-gauge',
  );
  assert.ok(gaugeBtn);
  assert.equal(gaugeBtn.querySelector("div"), null);
  assert.ok(gaugeBtn.querySelector("span.kc-gauge-track"));

  // 4) Multi-zone accessible labels include zone name + no empty title="" on disabled VWC button
  const vwcBtn1 = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-vwc-zone="z_leak_off"] .irr-vwc-btn',
  );
  assert.ok(vwcBtn1?.getAttribute("aria-label")?.includes("North Bed"));
  const vwcBtn2 = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-vwc-zone="z_vwc_off"] .irr-vwc-btn',
  );
  assert.equal(vwcBtn2?.getAttribute("title"), null);
  const budgetBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-zone-id="z_leak_off"] .irr-budget-btn',
  );
  assert.ok(budgetBtn?.getAttribute("aria-label")?.includes("North Bed"));
  const ecChip = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-zone-id="z_leak_off"] [data-chip="ec"]',
  );
  assert.ok(ecChip?.getAttribute("aria-label")?.includes("North Bed"));

  // 5) Display-only setConfig toggle (show_header) must NOT trigger redundant WS refetch
  card.setConfig({ growbox: "Tent 1", show_header: false });
  await settle(card);
  assert.equal(wsCalls, 1);
  assert.equal(card.shadowRoot?.querySelector(".kc-card-header"), null);

  // 6) Dismissing an action error returns focus to the zone's active confirm cancel button
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z_vwc_off"]')?.click();
  await settle(card);
  card.shadowRoot
    ?.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z_vwc_off"]')
    ?.click();
  await settle(card);
  rejectService?.(new Error("boom"));
  await settle(card);
  const dismissBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-zone-id="z_vwc_off"] .kc-alert-dismiss',
  );
  assert.ok(dismissBtn);
  dismissBtn.click();
  await settle(card);
  assert.equal(
    card.shadowRoot?.activeElement?.hasAttribute("data-confirm-cancel"),
    true,
    "dismissing action error should return focus to confirm cancel button",
  );

  // 7) Switching growbox mid-service-call prevents stale error/toast leaking onto the new growbox
  card.shadowRoot
    ?.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z_vwc_off"]')
    ?.click();
  await settle(card);
  const staleReject = rejectService;
  activePayload = makePayload({ growbox: "Tent 2", zones: [makeZone({ zone_id: "z_new" })] });
  card.setConfig({ growbox: "Tent 2", show_header: true });
  await settle(card);
  staleReject?.(new Error("late tent 1 failure"));
  await settle(card);
  assert.equal(card.shadowRoot?.querySelector("[data-action-error]"), null);
  assert.equal(card.shadowRoot?.querySelector(".irr-orphan-error"), null);

  // 8) Reconnect & visibilitychange refresh _nowMs and boundary-refresh expired timers immediately
  const expiredIso = new Date(Date.now() - 5_000).toISOString();
  activePayload = makePayload({
    growbox: "Tent 2",
    server_now_utc: new Date().toISOString(),
    zones: [
      makeZone({
        zone_id: "z_new",
        status: "pulsing",
        is_pulsing: true,
        pulse_ends_at_iso: expiredIso,
      }),
    ],
  });
  card.setConfig({ growbox: "Tent 2", language: "de" });
  await settle(card);
  const callsBeforeReconnect = wsCalls;
  card.remove();
  document.body.appendChild(card);
  await settle(card);
  assert.ok(wsCalls > callsBeforeReconnect, "expected reconnect to trigger expired boundary refresh");

  // Keep resolveService referenced cleanly
  assert.equal(typeof resolveService, "function");
  dismissFallbackToast();
  card.remove();
});
