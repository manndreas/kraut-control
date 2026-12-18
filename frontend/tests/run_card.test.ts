import assert from "node:assert/strict";
import { test } from "vitest";

import {
  akfStatusLabelKey,
  akfTone,
  formatCurrency,
  formatDecimal,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatWatts,
  KrautControlRunCard,
  limitingFactorKey,
  phaseAccentColor,
  stabilityTone,
} from "../src/cards/run-card.ts";
import type {
  HomeAssistant,
  RunCarbonFilterPayload,
  RunEnergyPayload,
  RunOverviewPayload,
} from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

function makeEnergy(overrides: Partial<RunEnergyPayload> = {}): RunEnergyPayload {
  return {
    live_power_w: 342,
    live_power_entity_id: "sensor.tent_1_power",
    run_energy_kwh: 184.6,
    lifetime_energy_kwh: 612.4,
    run_cost: 59.07,
    projected_cost: 68.92,
    projected_total_kwh: 215.4,
    avg_daily_cost: 0.79,
    assumed_remaining_days: 12,
    warmup_complete: true,
    warmup_remaining_hours: 0,
    currency: "EUR",
    tariff_per_kwh: 0.32,
    run_energy_entity_id: "sensor.flower_tent_1_grow_run_energy",
    lifetime_energy_entity_id: "sensor.flower_tent_1_lifetime_energy",
    run_cost_entity_id: "sensor.flower_tent_1_grow_run_electricity_cost",
    projected_cost_entity_id: "sensor.flower_tent_1_projected_run_electricity_cost",
    ...overrides,
  };
}

function makeAkf(overrides: Partial<RunCarbonFilterPayload> = {}): RunCarbonFilterPayload {
  return {
    wear_hours: 1240,
    max_hours: 8000,
    wear_pct: 15.5,
    status: "ok",
    current_multiplier: 1.0,
    canopy_rh_pct: 54.0,
    entity_id: "sensor.flower_tent_1_carbon_filter_weighted_wear",
    ...overrides,
  };
}

function makePayload(overrides: Partial<RunOverviewPayload> = {}): RunOverviewPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry_1",
    growbox: "Flower Tent 1",
    run_id: "run-4",
    run_number: 4,
    run_name: "Winter Run #4",
    phase: "late_flower",
    phase_label: "Late Flower",
    phase_day: 14,
    run_day: 85,
    genetics_type: "photoperiod",
    stability_current_pct: 87.5,
    stability_run_avg_pct: 88.9,
    stability_level: "good",
    limiting_factor: "optimal",
    energy: makeEnergy(),
    carbon_filter: makeAkf(),
    entities: {
      status: "sensor.flower_tent_1_controller_status",
      growth_phase: "select.flower_tent_1_growth_phase",
      phase_day: "sensor.flower_tent_1_phase_day",
      run_day: "sensor.flower_tent_1_grow_run_day",
      stability_score: "sensor.flower_tent_1_climate_stability_score",
    },
    server_now_utc: "2026-12-18T20:00:00+00:00",
    ...overrides,
  };
}

test("pure run helpers format numbers, currency, hours, phase colors, and tones", () => {
  assert.equal(phaseAccentColor("late_flower"), "#ec4899");
  assert.equal(phaseAccentColor("unknown_phase"), "#64748b");
  assert.equal(phaseAccentColor(undefined), "#64748b");

  assert.equal(stabilityTone("good"), "ok");
  assert.equal(stabilityTone("warn"), "warn");
  assert.equal(stabilityTone("poor"), "error");
  assert.equal(stabilityTone(undefined), "muted");

  assert.equal(akfTone("ok"), "ok");
  assert.equal(akfTone("warning"), "warn");
  assert.equal(akfTone("replace"), "error");
  assert.equal(akfStatusLabelKey("ok"), "akf_status_ok");
  assert.equal(akfStatusLabelKey("warning"), "akf_status_warning");
  assert.equal(akfStatusLabelKey("replace"), "akf_status_replace");

  assert.equal(limitingFactorKey("optimal"), null);
  assert.equal(limitingFactorKey("temperature"), "factor_temperature");
  assert.equal(limitingFactorKey("vpd"), "factor_vpd");
  assert.equal(limitingFactorKey("humidity"), "factor_humidity");
  assert.equal(limitingFactorKey("mold_risk"), "factor_mold_risk");
  assert.equal(limitingFactorKey("humidity_ceiling"), "factor_humidity_ceiling");
  assert.equal(limitingFactorKey("sensor_unavailable"), "factor_sensor_unavailable");

  assert.equal(formatDecimal(88.9, 1, "en"), "88.9");
  assert.equal(formatDecimal(88.9, 1, "de"), "88,9");
  assert.equal(formatDecimal(Number.NaN, 1, "en"), "—");
  assert.equal(formatPercent(88.9, 1, "en"), "88.9%");
  assert.equal(formatPercent(88.9, 1, "de"), "88,9 %");
  assert.equal(formatPercent(Number.NaN, 1, "en"), "—");
  assert.equal(formatEnergyKwh(2.45, "en"), "2.45 kWh");
  assert.equal(formatEnergyKwh(184.6, "de"), "184,6 kWh");
  assert.equal(formatEnergyKwh(Number.NaN, "en"), "—");
  assert.equal(formatHours(4.5, "de"), "4,5");
  assert.equal(formatHours(1240, "en"), "1,240");
  assert.equal(formatHours(Number.NaN, "en"), "—");
  assert.equal(formatWatts(342, "en"), "342 W");
  assert.equal(formatWatts(Number.NaN, "en"), "—");

  assert.ok(formatCurrency(59.07, "EUR", "en").includes("59.07"));
  assert.equal(formatCurrency(59.07, "INVALID_CUR", "en"), "59.07 INVALID_CUR");
  assert.equal(formatCurrency(Number.NaN, "EUR", "en"), "—");
});

test("run-card renders run summary, energy forecast, AKF wear bar, drill-downs, and inline-confirmed actions", async () => {
  const payload = makePayload();
  const serviceCalls: Array<{ domain: string; service: string; data: unknown; target: unknown }> =
    [];
  const moreInfoEvents: string[] = [];

  const card = new KrautControlRunCard();
  assert.equal(KrautControlRunCard.getStubConfig().type, "custom:kraut-control-run-card");
  assert.equal(card.getGridOptions().columns, "full");
  card.setConfig({ growbox: "Flower Tent 1", show_header: true });
  card.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoEvents.push(detail.entityId);
  });

  document.body.appendChild(card);
  try {
    card.hass = {
      language: "en",
      states: {
        "select.flower_tent_1_growth_phase": { state: "late_flower" },
      },
      callWS: async <T>() => payload as unknown as T,
      callService: async (domain, service, data, target) => {
        serviceCalls.push({ domain, service, data, target });
      },
    };
    await settle(card);

    const root = card.shadowRoot!;
    assert.equal(card.getCardSize(), 6);
    assert.ok(root.querySelector(".kc-card-header"));
    assert.ok((root.textContent || "").includes("Winter Run #4"));
    assert.ok((root.textContent || "").includes("Day 85"));
    assert.ok((root.textContent || "").includes("87.5%"));
    assert.ok((root.textContent || "").includes("88.9%"));
    assert.ok((root.textContent || "").includes("342 W"));
    assert.ok((root.textContent || "").includes("184.6 kWh"));
    assert.ok((root.textContent || "").includes("1,240 / 8,000 h"));

    // Clickable drill-downs emit hass-more-info
    (root.querySelector('[data-day-btn="run_day"]') as HTMLButtonElement).click();
    (root.querySelector('[data-kpi="stability_current"]') as HTMLButtonElement).click();
    (root.querySelector('[data-live-power="true"]') as HTMLButtonElement).click();
    (root.querySelector('[data-kpi="run_cost"]') as HTMLButtonElement).click();
    assert.deepEqual(moreInfoEvents, [
      "sensor.flower_tent_1_grow_run_day",
      "sensor.flower_tent_1_climate_stability_score",
      "sensor.tent_1_power",
      "sensor.flower_tent_1_grow_run_electricity_cost",
    ]);

    // Inline confirmation bar for Finish (Drying) + Escape cancel
    (root.querySelector('[data-lifecycle-action="finish_drying"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-action="finish_drying"]'));

    root
      .querySelector("ha-card")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);

    // Re-open and confirm Finish (Drying) -> calls kraut_control.finish_run
    (root.querySelector('[data-lifecycle-action="finish_drying"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-yes="finish_drying"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0].service, "finish_run");
    assert.deepEqual(serviceCalls[0].data, { next_phase: "drying" });
    assert.deepEqual(serviceCalls[0].target, { entity_id: "select.flower_tent_1_growth_phase" });

    // Confirm Start new run
    (root.querySelector('[data-lifecycle-action="start_new"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-yes="start_new"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(serviceCalls[1].service, "start_new_run");
    assert.deepEqual(serviceCalls[1].data, { initial_phase: "seedling" });

    // Confirm AKF wear reset
    (root.querySelector('[data-lifecycle-action="reset_akf"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-yes="reset_akf"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(serviceCalls[2].service, "reset_carbon_filter_wear");
  } finally {
    card.remove();
  }
});

test("run-card handles push updates, drying/curing phases, warmup forecast, AKF warnings, and error recovery", async () => {
  const pushRef: { cb: ((payload: RunOverviewPayload) => void) | null } = { cb: null };
  let failNext = true;

  const card = new KrautControlRunCard();
  card.setConfig({ growbox: "Dry Box", show_header: false, language: "de" });
  document.body.appendChild(card);

  try {
    const hass: HomeAssistant = {
      language: "de",
      states: {},
      connection: {
        subscribeMessage: async (cb) => {
          if (failNext) {
            failNext = false;
            throw new Error("ws_offline");
          }
          pushRef.cb = cb as (p: RunOverviewPayload) => void;
          pushRef.cb(
            makePayload({
              language: "de",
              phase: "drying",
              phase_label: "Trocknung (60/60)",
              stability_current_pct: 74.0,
              stability_run_avg_pct: null,
              stability_level: "warn",
              limiting_factor: "vpd",
              energy: makeEnergy({
                projected_cost: null,
                warmup_complete: false,
                warmup_remaining_hours: 15.2,
              }),
              carbon_filter: makeAkf({
                wear_hours: 7700,
                wear_pct: 96.3,
                status: "replace",
                current_multiplier: 1.64,
                canopy_rh_pct: 68.0,
                entity_id: null,
              }),
            }),
          );
          return () => {};
        },
      },
      callWS: async (msg: Record<string, unknown>) => {
        if (msg.type === "call_service") {
          throw new Error("service_denied");
        }
        throw new Error("ws_offline");
      },
    };

    card.hass = hass;
    await settle(card);
    // Error alert + Retry recovery
    const retryBtn = card.shadowRoot?.querySelector(
      '[data-retry="true"]',
    ) as HTMLButtonElement | null;
    assert.ok(retryBtn);
    retryBtn.click();
    await settle(card);

    const root = card.shadowRoot!;
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.ok((root.textContent || "").includes("Limit: VPD"));
    assert.ok((root.textContent || "").includes("Einlauf (~16 h)"));
    assert.ok((root.textContent || "").includes("Filter wechseln"));
    assert.ok((root.textContent || "").includes("1,6× Verschleiß"));

    // Drying phase exposes Finish (Curing) and handles callWS failure cleanly
    (root.querySelector('[data-lifecycle-action="finish_curing"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-yes="finish_curing"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok((root.querySelector('[role="alert"]')?.textContent || "").includes("service_denied"));

    // Push curing phase -> hides finish buttons (single Start new button) & reconciles pending confirm
    pushRef.cb?.(
      makePayload({
        language: "de",
        phase: "curing",
        phase_label: "Curing",
        energy: makeEnergy({ assumed_remaining_days: 0 }),
        carbon_filter: null,
      }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-lifecycle-action="finish_curing"]'), null);
    assert.equal(root.querySelector('[data-akf-block="true"]'), null);
    assert.ok((root.textContent || "").includes("Endstand"));

    // Not-found state
    pushRef.cb?.({ found: false, language: "de", empty_message: "Box fehlt" });
    await settle(card);
    assert.ok((root.textContent || "").includes("Box fehlt"));
  } finally {
    card.remove();
  }
});
