import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  computeVwcGauge,
  dailyBudgetTone,
  formatDecimal,
  formatRelativePast,
  formatRemainingCountdown,
  formatSecondsShort,
  hasActiveIrrigationTimer,
  KrautControlIrrigationCard,
  waterNowDisabledReason,
  zoneStatusIcon,
  zoneStatusTone,
} from "../src/cards/irrigation-card.ts";
import { IRRIGATION_CARD_I18N } from "../src/generated/card_i18n.ts";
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
    vwc_status: "in_band",
    daily_runtime_s: 36,
    daily_max_s: 180,
    daily_budget_pct: 20,
    pulse_seconds: 15,
    interval_hours: 24,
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
  assert.equal(zoneStatusTone("error", "locked_leak"), "error");
  assert.equal(zoneStatusTone("warning", "leak_sensor_unavailable"), "warn");
  assert.equal(zoneStatusTone("active", "pulsing"), "active");
  assert.equal(zoneStatusTone("info", "soaking"), "info");
  assert.equal(zoneStatusTone("info", "dark_window_blocked"), "muted");
  assert.equal(zoneStatusTone("ok", "idle"), "ok");

  // Formatting
  assert.equal(formatDecimal(1.85, "en", 2), "1.85");
  assert.equal(formatDecimal(1.85, "de", 2), "1,85");
  assert.equal(formatSecondsShort(36, "en"), "36 s");
  assert.equal(formatSecondsShort(6.5, "de"), "6,5 s");
  assert.equal(formatSecondsShort(Number.NaN, "en"), "0 s");

  // Countdown formatting
  const now = Date.parse("2026-12-18T20:00:00Z");
  assert.equal(formatRemainingCountdown("2026-12-18T20:00:14Z", now), "14s");
  assert.equal(formatRemainingCountdown("2026-12-18T20:04:12Z", now), "4m 12s");
  assert.equal(formatRemainingCountdown("2026-12-18T20:05:00Z", now), "5m");
  assert.equal(formatRemainingCountdown("2026-12-18T21:15:00Z", now), "1h 15m");
  assert.equal(formatRemainingCountdown("2026-12-18T22:00:00Z", now), "2h");
  assert.equal(formatRemainingCountdown("2026-12-18T19:59:00Z", now), null);
  assert.equal(formatRemainingCountdown("not-a-date", now), null);

  // Relative past formatting
  const L = IRRIGATION_CARD_I18N.en;
  assert.equal(formatRelativePast("2026-12-18T19:59:40Z", now, L), L.ago_just_now);
  assert.equal(formatRelativePast("2026-12-18T19:45:00Z", now, L), "15m ago");
  assert.equal(formatRelativePast("2026-12-18T18:00:00Z", now, L), "2h ago");
  assert.equal(formatRelativePast("2026-12-18T17:45:00Z", now, L), "2h 15m ago");
  assert.equal(formatRelativePast("2026-12-16T20:00:00Z", now, L), "2d ago");
  assert.equal(formatRelativePast(null, now, L), null);

  // Budget tones & disabled reasons
  assert.equal(dailyBudgetTone(50), "ok");
  assert.equal(dailyBudgetTone(85), "warn");
  assert.equal(dailyBudgetTone(100), "error");
  assert.equal(hasActiveIrrigationTimer([makeZone()]), false);
  assert.equal(
    hasActiveIrrigationTimer([
      makeZone({ is_pulsing: true, pulse_ends_at_iso: "2026-12-18T20:01:00Z" }),
    ]),
    true,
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
    waterNowDisabledReason(makeZone({ can_water_now: false }), "advisor", L),
    L.water_now_disabled_advisor,
  );
  assert.equal(
    waterNowDisabledReason(
      makeZone({ can_water_now: false, daily_runtime_s: 180, daily_max_s: 180 }),
      "autopilot",
      L,
    ),
    L.water_now_disabled_cap,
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
        vwc_status: "none",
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
  assert.ok(card.shadowRoot?.querySelector(".kc-skeleton"));

  // Reject -> error box + Retry button recovers cleanly
  rejectFirst(new Error("ws timeout"));
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector(".kc-error-box"));
  const retryBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".kc-retry-btn");
  assert.ok(retryBtn);
  retryBtn.click();
  await settle(card);

  assert.equal(card.shadowRoot?.querySelectorAll(".irr-zone").length, 2);
  // Zone 1 has VWC gauge + 3 reservoir chips (water_temp has drift arrow ↑)
  assert.ok(card.shadowRoot?.querySelector('[data-vwc-zone="zone_1"] .irr-gauge-needle'));
  const wtChip = card.shadowRoot?.querySelector('[data-chip="water_temp"]');
  assert.ok(wtChip?.classList.contains("is-drift"));
  assert.ok((wtChip?.textContent || "").includes("↑"));

  // Zone 2 (interval-only) omits VWC gauge and chips
  assert.equal(card.shadowRoot?.querySelector('[data-vwc-zone="zone_2"]'), null);
  assert.ok((card.shadowRoot?.textContent || "").includes("Not watered yet"));

  // Clicking zone ident / VWC / budget / chip dispatches hass-more-info
  const moreInfoEvents: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoEvents.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  });
  card.shadowRoot?.querySelector<HTMLButtonElement>(".irr-zone-ident")?.click();
  card.shadowRoot?.querySelector<HTMLButtonElement>(".irr-vwc-btn")?.click();
  card.shadowRoot?.querySelector<HTMLButtonElement>(".irr-budget-btn")?.click();
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-chip="ec"]')?.click();
  assert.deepEqual(moreInfoEvents, [
    "sensor.coco_drip_status",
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

  // Push active soaking + offline leak + advisor note, verify live timer starts & cleans up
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
          advisor_recommendation: "Irrigate Coco Drip Zone for 15s (dryback_reached)",
          can_water_now: false,
        }),
      ],
    }),
  );
  await settle(card);
  assert.ok(card.shadowRoot?.querySelector(".irr-countdown"));
  assert.ok(card.shadowRoot?.querySelector('[data-leak-offline="zone_1"]'));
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
