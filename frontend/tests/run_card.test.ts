import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import {
  activePlannedDays,
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  availableRunTabs,
  dryingReadinessLabelKey,
  formatCurrency,
  formatDecimal,
  formatDryingDetail,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatRolePercent,
  formatSlotWindowLocal,
  formatTariff,
  formatWatts,
  harvestWindowLabelKey,
  harvestWindowTone,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  limitingFactorKey,
  normalizeRunTab,
  parseHarvestTargetDay,
  parseOptionalDryYield,
  parseTrichomeSplit,
  phaseAccentColor,
  phaseIcon,
  resolveStabilityPresentation,
  resolveTabBadgeTone,
  roleEnergyColor,
  stabilityTone,
  statusToneIcon,
  trichomeStageLabelKey,
} from "../src/cards/run/helpers.ts";
import { KrautControlRunCard } from "../src/cards/run/run-card.ts";
import {
  consumeRunHandoff,
  dispatchScrollToRun,
  hasFullRunCard,
} from "../src/shared/nav_handoff.ts";
import type { HassConnection, HomeAssistant, RunOverviewPayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeRunCarbonFilter as makeAkf,
  makeRunEnergy as makeEnergy,
  makeRunPayload as makePayload,
} from "./fixtures/payloads.ts";

test("pure run helpers format numbers, tariffs, phase icons, stability presentations, and action semantics", () => {
  assert.equal(phaseAccentColor("late_flower"), "#ec4899");
  assert.equal(phaseAccentColor("unknown_phase"), "#64748b");
  assert.equal(phaseAccentColor(undefined), "#64748b");

  assert.equal(phaseIcon("seedling"), "mdi:sprout-outline");
  assert.equal(phaseIcon("early_veg"), "mdi:leaf");
  assert.equal(phaseIcon("late_flower"), "mdi:flower-outline");
  assert.equal(phaseIcon("drying"), "mdi:weather-windy");
  assert.equal(phaseIcon("curing"), "mdi:bottle-tonic-outline");
  assert.equal(phaseIcon(undefined), "mdi:sprout-outline");

  assert.equal(stabilityTone("good"), "ok");
  assert.equal(stabilityTone("warn"), "warn");
  assert.equal(stabilityTone("poor"), "error");
  assert.equal(stabilityTone(undefined), "muted");

  assert.equal(statusToneIcon("ok"), "mdi:check-circle");
  assert.equal(statusToneIcon("warn"), "mdi:alert-circle");
  assert.equal(statusToneIcon("error"), "mdi:alert-octagon");
  assert.equal(statusToneIcon("muted"), "mdi:minus-circle-outline");

  // Reconciled stability presentation avoids contradictory score/hint pairs
  assert.deepEqual(resolveStabilityPresentation("good", "optimal"), {
    tone: "ok",
    icon: "mdi:check-circle",
    hintKey: "stability_optimal_hint",
    factorKey: null,
    hintTone: "ok",
  });
  assert.deepEqual(resolveStabilityPresentation("poor", "optimal"), {
    tone: "error",
    icon: "mdi:alert-octagon",
    hintKey: "stability_recovering_hint",
    factorKey: null,
    hintTone: "error",
  });
  assert.deepEqual(resolveStabilityPresentation("warn", "optimal"), {
    tone: "warn",
    icon: "mdi:alert-circle",
    hintKey: "stability_recovering_hint",
    factorKey: null,
    hintTone: "warn",
  });
  assert.deepEqual(resolveStabilityPresentation("good", "sensor_unavailable"), {
    tone: "error",
    icon: "mdi:alert-octagon",
    hintKey: "limiting_prefix",
    factorKey: "factor_sensor_unavailable",
    hintTone: "error",
  });
  assert.deepEqual(resolveStabilityPresentation("poor", "temperature"), {
    tone: "error",
    icon: "mdi:alert-octagon",
    hintKey: "limiting_prefix",
    factorKey: "factor_temperature",
    hintTone: "error",
  });
  assert.deepEqual(resolveStabilityPresentation("good", "vpd"), {
    tone: "ok",
    icon: "mdi:check-circle",
    hintKey: "limiting_prefix",
    factorKey: "factor_vpd",
    hintTone: "muted",
  });
  assert.deepEqual(resolveStabilityPresentation("unknown", "optimal"), {
    tone: "muted",
    icon: "mdi:minus-circle-outline",
    hintKey: "stability_waiting_hint",
    factorKey: null,
    hintTone: "muted",
  });
  assert.deepEqual(resolveStabilityPresentation(undefined, undefined), {
    tone: "muted",
    icon: "mdi:minus-circle-outline",
    hintKey: "stability_waiting_hint",
    factorKey: null,
    hintTone: "muted",
  });

  assert.equal(isPrimaryLifecycleAction("late_flower", "finish_drying"), true);
  assert.equal(isPrimaryLifecycleAction("late_flower", "start_new"), false);
  assert.equal(isPrimaryLifecycleAction("drying", "finish_curing"), true);
  assert.equal(isPrimaryLifecycleAction("curing", "start_new"), true);
  assert.equal(isPrimaryLifecycleAction("early_veg", "finish_drying"), false);

  assert.equal(isDestructiveConfirmAction("late_flower", "reset_akf"), true);
  assert.equal(isDestructiveConfirmAction("late_flower", "start_new"), true);
  assert.equal(isDestructiveConfirmAction("curing", "start_new"), false);
  assert.equal(isDestructiveConfirmAction("late_flower", "finish_drying"), false);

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

  assert.equal(akfDisplayPercent(15.5), 15);
  assert.equal(akfDisplayPercent(94.8), 94);
  assert.equal(akfDisplayPercent(95.0), 95);
  assert.equal(akfDisplayPercent(112.4), 112);
  assert.equal(akfDisplayPercent(Number.NaN), 0);

  assert.equal(formatDecimal(88.9, 1, "en"), "88.9");
  assert.equal(formatDecimal(88.9, 1, "de"), "88,9");
  assert.equal(formatDecimal(Number.NaN, 1, "en"), "—");
  assert.equal(formatPercent(88.9, 1, "en"), "88.9%");
  assert.equal(formatPercent(88.9, 1, "de"), "88,9\u00a0%");
  assert.equal(formatPercent(Number.NaN, 1, "en"), "—");
  assert.equal(formatEnergyKwh(2.45, "en"), "2.45\u00a0kWh");
  assert.equal(formatEnergyKwh(184.6, "de"), "184,6\u00a0kWh");
  assert.equal(formatEnergyKwh(1250.4, "en"), "1,250.4\u00a0kWh");
  assert.equal(formatEnergyKwh(1250.4, "de"), "1.250,4\u00a0kWh");
  assert.equal(formatEnergyKwh(Number.NaN, "en"), "—");
  assert.equal(formatHours(4.5, "de"), "4,5");
  assert.equal(formatHours(9.96, "en"), "10");
  assert.equal(formatHours(1240, "en"), "1,240");
  assert.equal(formatHours(Number.NaN, "en"), "—");
  assert.equal(formatWatts(342, "en"), "342\u00a0W");
  assert.equal(formatWatts(Number.NaN, "en"), "—");

  assert.ok(formatCurrency(59.07, "EUR", "en").includes("59.07"));
  assert.equal(formatCurrency(59.07, "INVALID_CUR", "en"), "59.07\u00a0INVALID_CUR");
  assert.equal(formatCurrency(Number.NaN, "EUR", "en"), "—");

  assert.ok(formatTariff(0.3245, "EUR", "en").includes("0.3245"));
  assert.ok(formatTariff(0.32, "EUR", "de").includes("0,32"));
  assert.equal(formatTariff(0.3245, "INVALID_CUR", "en"), "0.3245\u00a0INVALID_CUR");
  assert.equal(formatTariff(0.3, "INVALID_CUR", "en"), "0.30\u00a0INVALID_CUR");
  assert.equal(formatTariff(Number.NaN, "EUR", "en"), "—");

  // Tab normalization, capability-gated tabs, active planned days, and tab status dots
  assert.equal(normalizeRunTab("overview"), "overview");
  assert.equal(normalizeRunTab("plan"), "plan");
  assert.equal(normalizeRunTab("energy"), "energy");
  assert.equal(normalizeRunTab("invalid"), "overview");
  assert.equal(normalizeRunTab(undefined), "overview");

  assert.deepEqual(
    availableRunTabs(makePayload({ energy: null, phase_plan: null, harvest_readiness: null })),
    ["overview"],
  );
  assert.deepEqual(availableRunTabs(makePayload({ energy: null })), ["overview"]);
  assert.deepEqual(availableRunTabs(makePayload()), ["overview", "energy"]);
  assert.deepEqual(
    availableRunTabs(
      makePayload({
        phase_plan: {
          total_planned_days: 90,
          is_custom: false,
          active_phase_due: false,
          active_planned_days: 14,
          phase_plan_due_entity_id: null,
          items: [],
        },
      }),
    ),
    ["overview", "plan", "energy"],
  );

  assert.equal(activePlannedDays(null), null);
  assert.equal(
    activePlannedDays({
      total_planned_days: 90,
      is_custom: false,
      active_phase_due: false,
      active_planned_days: 14,
      phase_plan_due_entity_id: null,
      items: [],
    }),
    14,
  );
  assert.equal(
    activePlannedDays({
      total_planned_days: 90,
      is_custom: false,
      active_phase_due: false,
      active_planned_days: null,
      phase_plan_due_entity_id: null,
      items: [
        {
          phase: "late_flower",
          label: "Late Flower",
          planned_days: 12,
          actual_days: 5,
          status: "active",
          is_custom: false,
          due: false,
        },
      ],
    }),
    12,
  );
  assert.equal(
    activePlannedDays({
      total_planned_days: 90,
      is_custom: false,
      active_phase_due: false,
      active_planned_days: null,
      phase_plan_due_entity_id: null,
      items: [],
    }),
    null,
  );

  assert.equal(
    resolveTabBadgeTone("overview", makePayload({ carbon_filter: makeAkf({ status: "replace" }) })),
    "error",
  );
  assert.equal(
    resolveTabBadgeTone("overview", makePayload({ carbon_filter: makeAkf({ status: "warning" }) })),
    "warn",
  );
  assert.equal(resolveTabBadgeTone("overview", makePayload()), null);
  assert.equal(
    resolveTabBadgeTone(
      "energy",
      makePayload({ energy: makeEnergy({ live_power_unavailable: true }) }),
    ),
    "error",
  );
  assert.equal(resolveTabBadgeTone("energy", makePayload()), null);
  assert.equal(
    resolveTabBadgeTone(
      "plan",
      makePayload({
        phase_plan: {
          total_planned_days: 90,
          is_custom: false,
          active_phase_due: true,
          active_planned_days: 14,
          phase_plan_due_entity_id: null,
          items: [],
        },
      }),
    ),
    "warn",
  );
  assert.equal(resolveTabBadgeTone("plan", makePayload()), null);
});

test("run-card renders styled standalone header, tooltips, contextual confirms, drill-downs, and fallback refresh", async () => {
  const payload = makePayload();
  const serviceCalls: Array<{ domain: string; service: string; data: unknown; target: unknown }> =
    [];
  const moreInfoEvents: string[] = [];
  let wsFetches = 0;

  const card = new KrautControlRunCard();
  card.setConfig({ growbox: "Flower Tent 1", show_header: true });
  card.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoEvents.push(detail.entityId);
  });

  await mountCard(card, {
    hass: createMockHass({
      states: {
        "select.flower_tent_1_growth_phase": { state: "late_flower" },
      },
      callWS: () => {
        wsFetches += 1;
        return payload;
      },
      callService: async (domain, service, data, target) => {
        serviceCalls.push({ domain, service, data, target });
      },
    }).hass,
  });

  const root = card.shadowRoot!;
  assert.equal(card.getCardSize(), 5);
  // Healthy run keeps persistent empty top-alerts live region mounted
  const emptyLive = root.querySelector(".kc-live-region");
  assert.ok(emptyLive);
  assert.equal(emptyLive.getAttribute("role"), "status");
  assert.equal(emptyLive.getAttribute("aria-live"), "polite");
  assert.equal(emptyLive.classList.contains("is-empty"), true);
  assert.equal(root.querySelector('[data-run-top-alerts="true"]'), null);
  // Standalone header uses KC_CARD_CHROME_STYLES primitives
  assert.ok(root.querySelector(".kc-card-header .kc-card-title"));
  assert.equal(
    root.querySelector(".kc-card-header-badges .kc-badge")?.textContent,
    "Flower Tent 1",
  );
  assert.ok((root.textContent || "").includes("Winter Run #4"));
  assert.ok((root.textContent || "").includes("Day 85"));
  assert.ok((root.textContent || "").includes("87.5%"));
  assert.ok((root.textContent || "").includes("88.9%"));
  // Overview tab surfaces live Energy teaser + AKF bar cleanly
  assert.ok((root.textContent || "").includes("342\u00a0W"));
  assert.ok((root.textContent || "").includes("184.6\u00a0kWh"));
  assert.ok((root.textContent || "").includes("1,240/8,000 h"));
  // EN heading omits German (AKF) acronym and exposes mobile-accessible <kc-tooltip> on AKF
  assert.ok(!(root.textContent || "").includes("(AKF)"));
  assert.equal(root.querySelectorAll("kc-tooltip").length, 1);

  // Run name exposes run_id in title tooltip; clickable stability & AKF expose open-in-new
  assert.equal(root.querySelector(".run-name")?.getAttribute("title"), "Winter Run #4 (run-4)");
  assert.ok(root.querySelector('[data-kpi="stability_current"] .run-open-icon'));
  assert.ok(root.querySelector(".run-akf-hours-btn .run-open-icon"));

  // Run average is an honest static tile (not a duplicate stability_score button)
  assert.equal(root.querySelector('[data-kpi="stability_run_avg"]')?.tagName, "DIV");

  // In late_flower, Finish run (Drying) is primary (.kc-btn-tonal) while New run stays secondary
  const finishBtn = root.querySelector<HTMLButtonElement>(
    '[data-lifecycle-action="finish_drying"]',
  )!;
  const newRunBtn = root.querySelector<HTMLButtonElement>('[data-lifecycle-action="start_new"]')!;
  assert.ok(finishBtn.classList.contains("kc-btn-tonal"));
  assert.ok(newRunBtn.classList.contains("kc-btn-secondary"));

  // Clickable drill-downs on Overview emit hass-more-info
  (root.querySelector('[data-day-btn="run_day"]') as HTMLButtonElement).click();
  (root.querySelector('[data-kpi="stability_current"]') as HTMLButtonElement).click();

  // Clicking the Energy teaser jumps straight to the Energy tab
  (root.querySelector('[data-overview-teaser="energy"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector('[data-run-panel="energy"]'));
  const energyTooltip = root.querySelector('[data-energy-block="true"] kc-tooltip');
  assert.ok((energyTooltip?.getAttribute("text") || "").includes("0.3245"));
  assert.ok((energyTooltip?.getAttribute("text") || "").includes("Photoperiod"));
  const forecastBtn = root.querySelector('[data-kpi="projected_cost"]') as HTMLButtonElement;
  assert.ok((forecastBtn.getAttribute("title") || "").includes("215.4\u00a0kWh"));
  assert.ok((forecastBtn.getAttribute("title") || "").includes("Open details"));
  (root.querySelector('[data-live-power="true"]') as HTMLButtonElement).click();
  (root.querySelector('[data-kpi="run_cost"]') as HTMLButtonElement).click();
  (root.querySelector('[data-kpi="run_energy"]') as HTMLButtonElement).click();
  (root.querySelector('[data-kpi="lifetime_energy"]') as HTMLButtonElement).click();
  assert.deepEqual(moreInfoEvents, [
    "sensor.flower_tent_1_grow_run_day",
    "sensor.flower_tent_1_climate_stability_score",
    "sensor.tent_1_power",
    "sensor.flower_tent_1_grow_run_electricity_cost",
    "sensor.flower_tent_1_grow_run_energy",
    "sensor.flower_tent_1_lifetime_energy",
  ]);

  // Switch back to Overview via keyboard ArrowLeft on the active tab
  const energyTab = root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!;
  energyTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await settle(card);
  assert.ok(root.querySelector('[data-run-panel="overview"]'));

  const finishBtnAfter = root.querySelector<HTMLButtonElement>(
    '[data-lifecycle-action="finish_drying"]',
  )!;
  const newRunBtnAfter = root.querySelector<HTMLButtonElement>(
    '[data-lifecycle-action="start_new"]',
  )!;

  // Lifecycle confirm renders inside lifecycle block as alertdialog + Escape cancels
  finishBtnAfter.click();
  await settle(card);
  const lifecycleBlock = root.querySelector('[data-lifecycle-block="true"]')!;
  const confirmBar = lifecycleBlock.querySelector('[data-confirm-action="finish_drying"]')!;
  assert.ok(confirmBar);
  assert.equal(confirmBar.getAttribute("role"), "alertdialog");
  assert.ok(!confirmBar.classList.contains("is-danger"));
  assert.equal(finishBtnAfter.getAttribute("aria-expanded"), "true");

  root
    .querySelector("ha-card")!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);
  assert.equal(finishBtnAfter.getAttribute("aria-expanded"), "false");

  // Re-open and confirm Finish (Drying) -> calls kraut_control.finish_run + fallback refresh
  const fetchesBefore = wsFetches;
  finishBtnAfter.click();
  await settle(card);
  (root.querySelector('[data-confirm-yes="finish_drying"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].service, "finish_run");
  assert.deepEqual(serviceCalls[0].data, { next_phase: "drying" });
  assert.deepEqual(serviceCalls[0].target, { entity_id: "select.flower_tent_1_growth_phase" });
  assert.ok(wsFetches > fetchesBefore);

  // Mid-grow Start new run renders a danger-styled confirm bar
  newRunBtnAfter.click();
  await settle(card);
  assert.ok(
    root.querySelector('[data-confirm-action="start_new"]')?.classList.contains("is-danger"),
  );
  (root.querySelector('[data-confirm-yes="start_new"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(serviceCalls[1].service, "start_new_run");
  assert.deepEqual(serviceCalls[1].data, { initial_phase: "seedling" });

  // AKF wear reset renders its confirmation bar contextually inside the AKF block
  (root.querySelector('[data-lifecycle-action="reset_akf"]') as HTMLButtonElement).click();
  await settle(card);
  const akfBlock = root.querySelector('[data-akf-block="true"]')!;
  assert.ok(
    akfBlock.querySelector('[data-confirm-action="reset_akf"]')?.classList.contains("is-danger"),
  );
  assert.equal(lifecycleBlock.querySelector('[data-confirm-action="reset_akf"]'), null);
  (root.querySelector('[data-confirm-yes="reset_akf"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(serviceCalls[2].service, "reset_carbon_filter_wear");
});

test("run-card handles push updates, overdue AKF alert, warmup/singular DE copy, dismissible action error, and static fallbacks", async () => {
  const pushRef: { cb: ((payload: RunOverviewPayload) => void) | null } = { cb: null };
  let failNext = true;

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Dry Box", show_header: false, language: "de" },
    settle: false,
  });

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
            stability_current_pct: 64.0,
            stability_run_avg_pct: null,
            stability_level: "poor",
            limiting_factor: "optimal",
            energy: makeEnergy({
              live_power_entity_id: null,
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
  // Error alert uses shared .kc-error-box + .kc-retry-btn
  assert.ok(card.shadowRoot?.querySelector(".kc-error-box"));
  const retryBtn = card.shadowRoot?.querySelector(
    ".kc-retry-btn[data-retry='true']",
  ) as HTMLButtonElement | null;
  assert.ok(retryBtn);
  retryBtn.click();
  await settle(card);

  const root = card.shadowRoot!;
  assert.equal(root.querySelector(".kc-card-header"), null);
  // Poor EMA + optimal tick displays honest "Erholt sich" instead of green "Im Zielband"
  assert.ok((root.textContent || "").includes("Erholt sich"));
  assert.ok(!(root.textContent || "").includes("Im Zielband"));
  // Overview energy teaser displays German warmup copy
  assert.ok((root.textContent || "").includes("In ~16\u00a0Std."));
  // Switch to Energy tab to verify 24-Stunden-Basis & summed static wattage pill
  root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
  await settle(card);
  assert.ok((root.textContent || "").includes("In ~16\u00a0Std."));
  assert.ok((root.textContent || "").includes("24-Stunden-Basis"));
  assert.equal(root.querySelector('[data-live-power="true"]')?.tagName, "SPAN");
  // Overdue AKF alert stays pinned inside the persistent live region without duplicate nested roles
  const akfLive = root.querySelector(".kc-live-region");
  assert.ok(akfLive);
  assert.equal(akfLive.classList.contains("is-empty"), false);
  const akfAlert = akfLive.querySelector('[data-akf-alert="replace"]');
  assert.ok(akfAlert);
  assert.equal(akfAlert.getAttribute("role"), null);
  assert.equal(akfAlert.getAttribute("aria-live"), null);

  // Return to Overview tab for AKF reset & lifecycle actions
  root.querySelector<HTMLButtonElement>('[data-run-tab="overview"]')!.click();
  await settle(card);
  assert.ok(
    root.querySelector('[data-lifecycle-action="reset_akf"]')?.classList.contains("kc-btn-tonal"),
  );
  assert.ok((root.textContent || "").includes("Filter wechseln"));
  assert.ok((root.textContent || "").includes("1,6× Verschleiß"));

  // Drying phase exposes tonal Finish drying (Curing) and dismissible action error on failure
  const curingBtn = root.querySelector<HTMLButtonElement>(
    '[data-lifecycle-action="finish_curing"]',
  )!;
  assert.ok(curingBtn.classList.contains("kc-btn-tonal"));
  curingBtn.click();
  await settle(card);
  (root.querySelector('[data-confirm-yes="finish_curing"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok((root.querySelector('[role="alert"]')?.textContent || "").includes("service_denied"));
  const dismissBtn = root.querySelector<HTMLButtonElement>('[data-dismiss-action-error="true"]')!;
  assert.ok(dismissBtn);
  dismissBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-dismiss-action-error="true"]'), null);

  // Push 1-day-left drying state -> singular DE hint "~1 Tag" on Energy tab
  pushRef.cb?.(
    makePayload({
      language: "de",
      phase: "drying",
      phase_label: "Trocknung (60/60)",
      energy: makeEnergy({ assumed_remaining_days: 1 }),
    }),
  );
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
  await settle(card);
  assert.ok((root.textContent || "").includes("~1\u00a0Tag"));

  // Push curing phase -> Endstand on Energy tab & overview hides finish/AKF and promotes New run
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
  assert.ok((root.textContent || "").includes("Endstand"));
  root.querySelector<HTMLButtonElement>('[data-run-tab="overview"]')!.click();
  await settle(card);
  assert.equal(root.querySelector('[data-lifecycle-action="finish_curing"]'), null);
  assert.equal(root.querySelector('[data-akf-block="true"]'), null);
  assert.ok(
    root.querySelector('[data-lifecycle-action="start_new"]')?.classList.contains("kc-btn-tonal"),
  );
  assert.ok((root.textContent || "").includes("Endstand"));

  // Not-found state uses shared .kc-empty-state
  pushRef.cb?.({ found: false, language: "de", empty_message: "Box fehlt" });
  await settle(card);
  assert.ok(root.querySelector(".kc-empty-state"));
  assert.ok((root.textContent || "").includes("Box fehlt"));
});

test("run-card covers skeleton loading, static entity fallbacks, toggle/cancel confirms, and busy label", async () => {
  let resolveWs!: (payload: RunOverviewPayload) => void;
  let resolveService!: () => void;

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Minimal Tent", show_header: true },
    hass: {
      language: "en",
      states: {},
      callWS: <T>() =>
        new Promise<T>((resolve) => {
          resolveWs = resolve as (p: RunOverviewPayload) => void;
        }),
      callService: () =>
        new Promise<void>((resolve) => {
          resolveService = resolve;
        }),
    },
  });
  // Loading state renders height-matched pulsing .kc-skeleton
  assert.ok(card.shadowRoot?.querySelector(".kc-skeleton"));

  // Resolve with sparse entities (static day, static stability, static energy, static AKF hours)
  resolveWs(
    makePayload({
      phase: "early_veg",
      phase_label: "Early Veg",
      stability_level: "warn",
      limiting_factor: "temperature",
      energy: makeEnergy({
        live_power_w: null,
        avg_daily_cost: null,
        run_energy_entity_id: null,
        lifetime_energy_entity_id: null,
        run_cost_entity_id: null,
        projected_cost_entity_id: null,
      }),
      carbon_filter: makeAkf({ entity_id: null }),
      entities: {
        status: "sensor.min_status",
        growth_phase: null,
        phase_day: null,
        run_day: null,
        stability_score: null,
      },
    }),
  );
  await settle(card);

  const root = card.shadowRoot!;
  assert.equal(root.querySelector('[data-day-btn="run_day"]')?.tagName, "SPAN");
  assert.equal(root.querySelector('[data-kpi="stability_current"]')?.tagName, "DIV");
  assert.ok(root.querySelector(".run-akf-hours-static"));
  // Energy tab renders static tile/spans when entity IDs are null
  root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
  await settle(card);
  assert.equal(root.querySelector('[data-kpi="run_cost"]')?.tagName, "DIV");
  assert.equal(root.querySelector('[data-kpi="run_energy"]')?.tagName, "SPAN");
  assert.equal(root.querySelector('[data-kpi="lifetime_energy"]')?.tagName, "SPAN");
  root.querySelector<HTMLButtonElement>('[data-run-tab="overview"]')!.click();
  await settle(card);

  // Clicking active lifecycle trigger twice toggles confirmation off
  const finishBtn = root.querySelector<HTMLButtonElement>(
    '[data-lifecycle-action="finish_drying"]',
  )!;
  finishBtn.click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-action="finish_drying"]'));
  finishBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);

  // Clicking Cancel button closes confirm bar
  finishBtn.click();
  await settle(card);
  (root.querySelector('[data-confirm-cancel="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);

  // In-flight action displays "Working…" label while disabled
  finishBtn.click();
  await settle(card);
  const yesBtn = root.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_drying"]')!;
  yesBtn.click();
  await settle(card);
  assert.ok((yesBtn.textContent || "").includes("Working…"));
  assert.equal(yesBtn.disabled, true);
  resolveService();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);
});

test("run-card handles reconnects, runtime language switches, setConfig target switches, offline power, no-usage forecast, and scoped errors", async () => {
  const subs: Array<{
    params: Record<string, unknown>;
    cb: (payload: RunOverviewPayload) => void;
    unsubbed: boolean;
  }> = [];

  const makeConn = (): HassConnection => ({
    subscribeMessage: async <T = unknown>(
      cb: (payload: T) => void,
      params: Record<string, unknown>,
    ) => {
      const rec = {
        params,
        cb: cb as unknown as (p: RunOverviewPayload) => void,
        unsubbed: false,
      };
      subs.push(rec);
      return () => {
        rec.unsubbed = true;
      };
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Box A", show_header: true },
    settle: false,
  });

  const conn1 = makeConn();
  card.hass = {
    language: "en",
    locale: { language: "en" },
    states: {},
    connection: conn1,
    callWS: async () => {
      throw new Error("akf_denied");
    },
  };
  await settle(card);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].params.language, "en");

  // Push cold-start / no-usage / offline-power / >100% AKF payload
  subs[0].cb(
    makePayload({
      growbox: "Box A",
      run_id: "run-4",
      genetics_type: "autoflower",
      stability_current_pct: null,
      stability_level: "unknown",
      limiting_factor: "optimal",
      energy: makeEnergy({
        live_power_w: null,
        live_power_entity_id: "sensor.box_a_power",
        live_power_unavailable: true,
        power_sensor_entity_ids: ["sensor.box_a_power"],
        projected_cost: null,
        warmup_complete: false,
        warmup_remaining_hours: 0,
      }),
      carbon_filter: makeAkf({
        wear_hours: 8800,
        wear_pct: 110.0,
        status: "replace",
      }),
    }),
  );
  await settle(card);

  const root = card.shadowRoot!;
  // Missing stability_current_pct renders honest "—" (never "0.0%") + waiting hint
  assert.equal(
    root.querySelector('[data-kpi="stability_current"] .run-kpi-val')?.textContent?.trim(),
    "—",
  );
  assert.ok((root.textContent || "").includes("Awaiting sensor data"));
  // Overview energy teaser shows Unavailable & No usage yet; energy tab badge has error dot
  assert.ok((root.textContent || "").includes("No usage yet"));
  assert.ok((root.textContent || "").includes("Unavailable"));
  assert.equal(
    root.querySelector('[data-run-tab="energy"] [data-tab-dot]')?.getAttribute("data-tab-dot"),
    "error",
  );
  // >100% AKF wear renders 110% in alert and status while clamping progressbar aria-valuenow to 100
  assert.ok((root.querySelector('[data-akf-alert="replace"]')?.textContent || "").includes("110%"));
  assert.equal(root.querySelector(".run-akf-track")?.getAttribute("aria-valuenow"), "100");
  // Open Energy tab to verify no-usage forecast, clickable Unavailable pill, and Autoflower tooltip
  const moreInfoEvents: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoEvents.push(detail.entityId);
  });
  (root.querySelector(".run-akf-hours-btn") as HTMLButtonElement).click();
  root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
  await settle(card);
  assert.ok((root.textContent || "").includes("No usage yet"));
  assert.ok(!(root.textContent || "").includes("In ~1h"));
  const unavailPill = root.querySelector<HTMLButtonElement>('[data-live-power="unavailable"]');
  assert.ok(unavailPill);
  assert.ok((unavailPill.textContent || "").includes("Unavailable"));
  unavailPill.click();
  assert.deepEqual(moreInfoEvents, [
    "sensor.flower_tent_1_carbon_filter_weighted_wear",
    "sensor.box_a_power",
  ]);
  assert.ok(
    (
      root.querySelector('[data-energy-block="true"] kc-tooltip')?.getAttribute("text") || ""
    ).includes("Autoflower"),
  );

  // Multi-sensor offline power renders static Unavailable span
  subs[0].cb(
    makePayload({
      growbox: "Box A",
      run_id: "run-4",
      energy: makeEnergy({
        live_power_w: null,
        live_power_entity_id: null,
        live_power_unavailable: true,
      }),
    }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-live-power="unavailable"]')?.tagName, "SPAN");

  // Return to Overview tab for AKF & lifecycle reconciliation tests
  root.querySelector<HTMLButtonElement>('[data-run-tab="overview"]')!.click();
  await settle(card);

  // Failed AKF reset renders scoped error inside [data-akf-block], cleared on Cancel
  (root.querySelector('[data-lifecycle-action="reset_akf"]') as HTMLButtonElement).click();
  await settle(card);
  (root.querySelector('[data-confirm-yes="reset_akf"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector('[data-akf-block="true"] [data-action-error-scope="akf"]'));
  (root.querySelector('[data-confirm-cancel="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-action-error-scope="akf"]'), null);

  // Document-level Escape cancels confirmation even when focus is outside <ha-card>
  (root.querySelector('[data-lifecycle-action="start_new"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-action="start_new"]'));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="start_new"]'), null);

  // Multi-client race: start_new confirmation auto-closes if run_id advances remotely
  (root.querySelector('[data-lifecycle-action="start_new"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-action="start_new"]'));
  subs[0].cb(makePayload({ growbox: "Box A", run_id: "run-5" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="start_new"]'), null);

  // Remote phase transitions, AKF reset, and not-found reconcile open confirm bars
  (root.querySelector('[data-lifecycle-action="finish_drying"]') as HTMLButtonElement).click();
  await settle(card);
  subs[0].cb(makePayload({ growbox: "Box A", run_id: "run-5", phase: "drying" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);

  (root.querySelector('[data-lifecycle-action="finish_curing"]') as HTMLButtonElement).click();
  await settle(card);
  subs[0].cb(makePayload({ growbox: "Box A", run_id: "run-5", phase: "curing" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_curing"]'), null);

  (root.querySelector('[data-lifecycle-action="reset_akf"]') as HTMLButtonElement).click();
  await settle(card);
  subs[0].cb(
    makePayload({
      growbox: "Box A",
      run_id: "run-5",
      phase: "curing",
      carbon_filter: makeAkf({ wear_hours: 0, wear_pct: 0 }),
    }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="reset_akf"]'), null);

  (root.querySelector('[data-lifecycle-action="start_new"]') as HTMLButtonElement).click();
  await settle(card);
  subs[0].cb({ found: false, language: "en" });
  await settle(card);
  subs[0].cb(makePayload({ growbox: "Box A", run_id: "run-5" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="start_new"]'), null);

  // HA WebSocket reconnect (new connection instance) automatically re-subscribes
  const conn2 = makeConn();
  card.hass = {
    language: "en",
    locale: { language: "en" },
    states: {},
    connection: conn2,
    callWS: async () => makePayload() as never,
  };
  await settle(card);
  assert.equal(subs.length, 2);
  assert.equal(subs[0].unsubbed, true);

  // Runtime HA language change re-subscribes with new language when config.language is unset
  card.hass = {
    language: "de",
    locale: { language: "de" },
    states: {},
    connection: conn2,
    callWS: async () => makePayload({ language: "de" }) as never,
  };
  await settle(card);
  assert.equal(subs.length, 3);
  assert.equal(subs[2].params.language, "de");

  // Switching growbox via setConfig clears stale data so errors are shown honestly
  card.hass = {
    language: "en",
    locale: { language: "en" },
    states: {},
    callWS: async () => {
      throw new Error("box_b_unreachable");
    },
  };
  card.setConfig({ growbox: "Box B", show_header: true });
  await settle(card);
  assert.ok((root.querySelector(".kc-error-box")?.textContent || "").includes("box_b_unreachable"));

  // Clearing hass tears down subscription cleanly
  card.hass = undefined;
  assert.equal(card.hass, null);
});

test("run-card quantizes fallback power watch-key to avoid sub-watt WS churn", async () => {
  let fetches = 0;
  const payload = makePayload({
    energy: makeEnergy({
      live_power_entity_id: "sensor.tent_1_power",
      power_sensor_entity_ids: ["sensor.tent_1_power", "sensor.exhaust_power"],
    }),
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent 1" },
    settle: false,
  });

  const buildPowerHass = (p1: string, p2: string): HomeAssistant =>
    createMockHass({
      states: {
        "sensor.tent_1_power": { state: p1 },
        "sensor.exhaust_power": { state: p2 },
      },
      payload: () => {
        fetches += 1;
        return payload;
      },
    }).hass;

  card.hass = buildPowerHass("342.1", "35.0");
  await settle(card);
  const baseline = fetches;

  // 0.1 W jitter within same 0.5 W bucket does NOT trigger another WS call
  card.hass = buildPowerHass("342.2", "35.1");
  await settle(card);
  assert.equal(fetches, baseline);

  // Meaningful >= 1 W change triggers fallback refresh
  card.hass = buildPowerHass("342.2", "37.0");
  await settle(card);
  assert.equal(fetches, baseline + 1);
});

test("run-card renders phase plan timeline, due notice, inline editor, and gradual light shift controls", async () => {
  const serviceCalls: Array<{ domain: string; service: string; data: unknown; target: unknown }> =
    [];
  let shouldFailService = false;
  const payload = makePayload({
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 16,
    phase_plan: {
      total_planned_days: 95,
      is_custom: false,
      active_phase_due: true,
      active_planned_days: 15,
      phase_plan_due_entity_id: "binary_sensor.flower_tent_1_phase_plan_end_reached",
      items: [
        {
          phase: "seedling",
          label: "Seedling",
          planned_days: 15,
          actual_days: 14,
          status: "completed",
          is_custom: false,
          due: false,
        },
        {
          phase: "early_veg",
          label: "Early Veg",
          planned_days: 15,
          actual_days: 16,
          status: "active",
          is_custom: false,
          due: true,
        },
        {
          phase: "drying",
          label: "Drying",
          planned_days: 7,
          actual_days: null,
          status: "upcoming",
          is_custom: false,
          due: false,
        },
      ],
    },
    lights_on_shift: {
      start_time: "06:00",
      current_time: "06:30",
      target_time: "08:00",
      max_minutes_per_day: 30,
      direction: "later",
      completed_steps: 1,
      total_steps: 4,
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent 1" },
    hass: createMockHass({
      payload,
      callService: async (domain, service, data, target) => {
        if (shouldFailService) throw new Error("service_failed");
        serviceCalls.push({ domain, service, data, target });
      },
    }).hass,
  });

  const root = card.shadowRoot!;
  // Tier-1 due alert, active light shift, and Phase plan teaser are visible immediately on Overview
  assert.ok(root.querySelector('[data-phase-plan-due="true"]')?.textContent?.includes("16 / 15"));
  assert.ok(
    root.querySelector('[data-run-lights-on-shift="true"]')?.textContent?.includes("08:00"),
  );
  assert.ok(
    (root.querySelector('[data-day-btn="phase_day"]')?.textContent || "").includes("16/15"),
  );
  assert.ok(root.querySelector('[data-overview-teaser="plan"]'));

  // Jump to Plan tab via the Tier-1 due alert Details button
  root
    .querySelector<HTMLButtonElement>('[data-phase-plan-due="true"] [data-jump-tab="plan"]')!
    .click();
  await settle(card);
  assert.ok(root.querySelector('[data-phase-plan-block="true"]'));
  assert.ok(root.querySelector(".run-plan-bar"));
  assert.equal(root.querySelectorAll("[data-plan-phase]").length, 3);

  // Open inline phase plan editor, adjust early_veg, and save
  const toggleBtn = root.querySelector<HTMLButtonElement>('[data-phase-plan-toggle="true"]');
  assert.ok(toggleBtn);
  toggleBtn.click();
  await settle(card);
  const earlyInput = root.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]');
  assert.ok(earlyInput);
  earlyInput.value = "21";
  earlyInput.dispatchEvent(new Event("change"));
  await settle(card);

  const saveBtn = root.querySelector<HTMLButtonElement>('[data-phase-plan-save="true"]');
  assert.ok(saveBtn);
  saveBtn.click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].service, "set_phase_plan");
  assert.equal((serviceCalls[0].data as Record<string, number>).early_veg, 21);

  // Re-open editor and reset to defaults (requires inline confirmation)
  toggleBtn.click();
  await settle(card);
  const resetBtn = root.querySelector<HTMLButtonElement>('[data-phase-plan-reset="true"]');
  assert.ok(resetBtn);
  resetBtn.click();
  await settle(card);
  assert.equal(serviceCalls.length, 1);
  const confirmResetBtn = root.querySelector<HTMLButtonElement>('[data-confirm-yes="reset_plan"]');
  assert.ok(confirmResetBtn);
  confirmResetBtn.click();
  await settle(card);
  assert.equal(serviceCalls.length, 2);
  assert.deepEqual(serviceCalls[1].data, { reset_to_defaults: true });

  // Cancel active gradual shift (requires inline confirmation)
  const cancelShiftBtn = root.querySelector<HTMLButtonElement>('[data-run-cancel-shift="true"]');
  assert.ok(cancelShiftBtn);
  cancelShiftBtn.click();
  await settle(card);
  assert.equal(serviceCalls.length, 2);
  const confirmCancelBtn = root.querySelector<HTMLButtonElement>(
    '[data-confirm-yes="cancel_shift"]',
  );
  assert.ok(confirmCancelBtn);
  confirmCancelBtn.click();
  await settle(card);
  assert.equal(serviceCalls.length, 3);
  assert.equal(serviceCalls[2].service, "shift_lights_on_time");
  assert.deepEqual(serviceCalls[2].data, { cancel: true });

  // Error paths surface scoped error alerts calmly
  shouldFailService = true;
  toggleBtn.click();
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-phase-plan-save="true"]')?.click();
  await settle(card);
  assert.ok(root.querySelector('[data-action-error-scope="plan"]'));

  cancelShiftBtn.click();
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-confirm-yes="cancel_shift"]')?.click();
  await settle(card);
  assert.ok(root.querySelector('[data-action-error-scope="shift"]'));
});

test("run-card renders phase-aware forecast range, method tooltip, and role energy breakdown", async () => {
  assert.equal(roleEnergyColor("grow_light"), "#f59e0b");
  assert.equal(roleEnergyColor("exhaust_fan"), "#0ea5e9");
  assert.equal(roleEnergyColor("unknown_role"), "#64748b");

  const base = makePayload();
  const payload = makePayload({
    energy: {
      ...base.energy!,
      projected_cost: 68.93,
      projected_cost_low: 62.1,
      projected_cost_high: 75.8,
      forecast_method: "dim_curve",
      role_breakdown: [
        { role: "grow_light", label: "Grow light", kwh: 138.4, pct: 75.0 },
        { role: "exhaust_fan", label: "Exhaust fan", kwh: 31.4, pct: 17.0 },
        { role: "other", label: "Other / shared", kwh: 14.8, pct: 8.0 },
      ],
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent 1" },
    hass: createMockHass({ payload }).hass,
  });

  const root = card.shadowRoot!;
  // Switch to Energy tab to verify paired forecast range, method tooltip, and role energy breakdown
  root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
  await settle(card);
  const forecastBtn = root.querySelector('[data-kpi="projected_cost"]') as HTMLButtonElement;
  assert.ok(forecastBtn);
  assert.ok((forecastBtn.textContent || "").includes("62.10"));
  assert.ok((forecastBtn.textContent || "").includes("75.80"));
  assert.ok((forecastBtn.getAttribute("title") || "").includes("Calibrated dim-curve model"));

  const roleBlock = root.querySelector('[data-energy-roles="true"]');
  assert.ok(roleBlock);
  assert.ok((roleBlock.textContent || "").includes("Power breakdown by device"));
  assert.ok((roleBlock.textContent || "").includes("Grow light"));
  assert.ok((roleBlock.textContent || "").includes("75%"));
  assert.equal(roleBlock.querySelectorAll(".run-role-seg").length, 3);
  assert.ok(roleBlock.querySelector('[data-energy-role="exhaust_fan"]'));
});

test("run-card harvest readiness helpers and interactive assistant", async () => {
  // Pure helper unit assertions across all enum variants
  assert.equal(harvestWindowTone("early"), "muted");
  assert.equal(harvestWindowTone("in_window"), "ok");
  assert.equal(harvestWindowTone("past_window"), "warn");
  assert.equal(harvestWindowLabelKey("early"), "harvest_status_early");
  assert.equal(harvestWindowLabelKey("in_window"), "harvest_status_in_window");
  assert.equal(harvestWindowLabelKey("past_window"), "harvest_status_past_window");

  assert.equal(trichomeStageLabelKey("none"), "trichome_stage_none");
  assert.equal(trichomeStageLabelKey("immature"), "trichome_stage_immature");
  assert.equal(trichomeStageLabelKey("approaching"), "trichome_stage_approaching");
  assert.equal(trichomeStageLabelKey("peak_window"), "trichome_stage_peak_window");
  assert.equal(trichomeStageLabelKey("late_amber"), "trichome_stage_late_amber");

  assert.equal(dryingReadinessLabelKey("ready"), "harvest_check_drying_ready");
  assert.equal(dryingReadinessLabelKey("warm"), "harvest_check_drying_warm");
  assert.equal(dryingReadinessLabelKey("humid"), "harvest_check_drying_humid");
  assert.equal(dryingReadinessLabelKey("dry"), "harvest_check_drying_dry");
  assert.equal(dryingReadinessLabelKey("cold"), "harvest_check_drying_cold");
  assert.equal(dryingReadinessLabelKey("unavailable"), "harvest_check_drying_unavailable");
  assert.equal(dryingReadinessLabelKey("no_lung_room"), "harvest_check_drying_no_room");

  assert.equal(formatDryingDetail(19.2, 57, "en"), "19.2 °C · 57%");
  assert.equal(formatDryingDetail(null, null, "de"), "");
  assert.equal(formatSlotWindowLocal(null, null, "en"), "");
  assert.equal(formatSlotWindowLocal("bad", "bad", "en"), "");
  assert.ok(
    formatSlotWindowLocal("2026-06-16T04:00:00Z", "2026-06-16T06:00:00Z", "en").includes("–"),
  );

  assert.deepEqual(parseTrichomeSplit("10", "75", "15"), {
    clear: 10,
    cloudy: 75,
    amber: 15,
    sum: 100,
    valid: true,
  });
  assert.equal(parseTrichomeSplit("10", "75", "20").valid, false);
  assert.equal(parseTrichomeSplit("", "50", "50").valid, false);
  assert.equal(parseTrichomeSplit("10.5", "75", "15").valid, false);

  const serviceCalls: Array<{ service: string; data?: Record<string, unknown> }> = [];
  let shouldFail = false;

  const payload = makePayload({
    harvest_readiness: {
      reference_basis: "flower_day",
      current_day: 61,
      window_start_day: 58,
      window_end_day: 68,
      expected_harvest_day: 63,
      window_status: "in_window",
      progress_pct: 96.8,
      trichome_count: 2,
      latest_trichomes: {
        clear_pct: 10,
        cloudy_pct: 75,
        amber_pct: 15,
        timestamp_utc: "2026-06-15T10:00:00Z",
        run_day: 84,
      },
      trichome_stage: "peak_window",
      estimated_days_to_target: 0,
      harvest_slot_preference: "end_of_dark_period",
      harvest_ready_marked: true,
      slot_available: true,
      slot_open_now: true,
      slot_start_utc: "2026-06-16T04:00:00Z",
      slot_end_utc: "2026-06-16T06:00:00Z",
      drying_readiness_status: "ready",
      drying_room_temp_c: 19.0,
      drying_room_rh_pct: 57.0,
      harvest_slot_entity_id: "binary_sensor.flower_tent_1_harvest_slot_open",
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent 1" },
    hass: createMockHass({
      payload,
      states: { "binary_sensor.flower_tent_1_harvest_slot_open": { state: "on" } },
      callService: async (_domain, service, data) => {
        if (shouldFail) throw new Error("backend rejected");
        serviceCalls.push({ service, data });
      },
    }).hass,
  });

  const root = card.shadowRoot!;
  assert.equal(card.getCardSize(), 5);
  // Overview shows open Harvest Slot alert inside persistent live region below .run-tabs (0px tab CLS)
  const slotRegion = root.querySelector('[data-harvest-slot-region="true"]');
  assert.equal(slotRegion?.classList.contains("is-empty"), false);
  const slotAlert = root.querySelector('[data-harvest-slot-alert="open"]');
  assert.ok(slotAlert);
  assert.equal(slotAlert.getAttribute("role"), null);
  assert.equal(slotAlert.getAttribute("aria-live"), null);
  const harvestTeaser = root.querySelector<HTMLButtonElement>('[data-overview-teaser="harvest"]');
  assert.ok(harvestTeaser);
  assert.ok((harvestTeaser.textContent || "").includes("10/75/15%"));

  // Jump to Plan & Harvest tab via the Harvest teaser (slot banner hides to avoid duplication)
  harvestTeaser.click();
  await settle(card);
  assert.equal(root.querySelector('[data-harvest-slot-alert="open"]'), null);
  assert.equal(slotRegion?.classList.contains("is-empty"), true);
  assert.ok(root.querySelector('[data-harvest-readiness="true"]'));
  assert.equal(
    root.querySelector("[data-harvest-window-status]")?.getAttribute("data-harvest-window-status"),
    "in_window",
  );
  assert.ok(root.querySelector('[data-harvest-slot-hint="open"]'));
  assert.ok((root.textContent || "").includes("10% clear · 75% cloudy · 15% amber"));
  assert.ok((root.textContent || "").includes("Inside peak window"));
  // Static tool reminder & duplicate advisory prose are removed
  assert.equal(root.querySelectorAll(".run-harvest-check-item").length, 2);
  assert.ok(root.querySelector(".run-harvest-slot-seg.kc-segmented"));

  // Edit & clear expected_harvest_day
  root.querySelector<HTMLButtonElement>('[data-harvest-target-toggle="true"]')!.click();
  await settle(card);
  const targetInput = root.querySelector<HTMLInputElement>('[data-harvest-target-input="true"]')!;
  targetInput.value = "66";
  targetInput.dispatchEvent(new Event("input"));
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-harvest-target-save="true"]')!.click();
  await settle(card);
  assert.deepEqual(serviceCalls.at(-1), {
    service: "update_run_metadata",
    data: { expected_harvest_day: 66 },
  });

  root.querySelector<HTMLButtonElement>('[data-harvest-target-toggle="true"]')!.click();
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-harvest-target-clear="true"]')!.click();
  await settle(card);
  assert.deepEqual(serviceCalls.at(-1), {
    service: "update_run_metadata",
    data: { expected_harvest_day: 0 },
  });

  // Quick-log trichome check with validation + submit
  root.querySelector<HTMLButtonElement>('[data-trichome-log-toggle="true"]')!.click();
  await settle(card);
  const amberIn = root.querySelector<HTMLInputElement>('[data-trichome-input="amber"]')!;
  amberIn.value = "25";
  amberIn.dispatchEvent(new Event("input"));
  await settle(card);
  assert.ok(root.querySelector('[data-trichome-sum-err="true"]'));
  assert.equal(
    root.querySelector<HTMLButtonElement>('[data-trichome-save="true"]')!.disabled,
    true,
  );

  const clearIn = root.querySelector<HTMLInputElement>('[data-trichome-input="clear"]')!;
  const cloudyIn = root.querySelector<HTMLInputElement>('[data-trichome-input="cloudy"]')!;
  clearIn.value = "5";
  clearIn.dispatchEvent(new Event("input"));
  cloudyIn.value = "70";
  cloudyIn.dispatchEvent(new Event("input"));
  const noteIn = root.querySelector<HTMLInputElement>('[data-trichome-note="true"]')!;
  noteIn.value = "Bracts milky with amber";
  noteIn.dispatchEvent(new Event("input"));
  await settle(card);

  root
    .querySelector<HTMLFormElement>('[data-trichome-log-form="true"]')!
    .dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  assert.deepEqual(serviceCalls.at(-1), {
    service: "add_journal_entry",
    data: {
      tags: ["trichome_check"],
      text: "Bracts milky with amber",
      trichome_clear_pct: 5,
      trichome_cloudy_pct: 70,
      trichome_amber_pct: 25,
    },
  });

  // Switch slot preference & toggle harvest-ready
  root.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="any_time"]')!.click();
  await settle(card);
  assert.deepEqual(serviceCalls.at(-1), {
    service: "update_run_metadata",
    data: { harvest_slot_preference: "any_time" },
  });

  const readyToggle = root.querySelector<HTMLInputElement>('[data-harvest-ready-toggle="true"]')!;
  readyToggle.checked = false;
  readyToggle.dispatchEvent(new Event("change"));
  await settle(card);
  assert.deepEqual(serviceCalls.at(-1), {
    service: "update_run_metadata",
    data: { harvest_ready_marked: false },
  });

  // Scoped error alert when service fails
  shouldFail = true;
  root.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="any_time"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-action-error-scope="harvest"]'));

  // Exactly one Harvest Readiness block rendered (no duplicate render)
  assert.equal(root.querySelectorAll('[data-harvest-readiness="true"]').length, 1);
});

test("run-card interpolates trichome default day, keeps string drafts across push, and labels role bar", async () => {
  const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
  const pushRef: { cb: ((p: RunOverviewPayload) => void) | null } = { cb: null };
  const base = makePayload({
    phase: "late_flower",
    run_day: 62,
    phase_plan: {
      is_custom: false,
      total_planned_days: 90,
      active_phase_due: false,
      active_planned_days: 28,
      phase_plan_due_entity_id: null,
      items: [
        {
          phase: "early_veg",
          label: "Early Veg",
          planned_days: 15,
          actual_days: 15,
          status: "completed",
          is_custom: false,
          due: false,
        },
        {
          phase: "late_flower",
          label: "Late Flower",
          planned_days: 28,
          actual_days: 12,
          status: "active",
          is_custom: false,
          due: false,
        },
      ],
    },
    harvest_readiness: {
      reference_basis: "flower_day",
      current_day: 61,
      window_start_day: 58,
      window_end_day: 68,
      expected_harvest_day: 65,
      window_status: "in_window",
      progress_pct: 94.0,
      trichome_count: 0,
      latest_trichomes: null,
      trichome_stage: "none",
      estimated_days_to_target: 3,
      harvest_slot_preference: "end_of_dark_period",
      harvest_ready_marked: false,
      slot_available: true,
      slot_open_now: false,
      slot_start_utc: "2026-07-01T04:00:00+00:00",
      slot_end_utc: "2026-07-01T06:00:00+00:00",
      drying_readiness_status: "ready",
      drying_room_temp_c: 19.0,
      drying_room_rh_pct: 58.0,
      harvest_slot_entity_id: null,
    },
    energy: {
      ...makePayload().energy!,
      role_breakdown: [
        { role: "grow_light", label: "Grow light", kwh: 120.0, pct: 75.0 },
        { role: "exhaust_fan", label: "Exhaust fan", kwh: 40.0, pct: 25.0 },
      ],
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent", language: "en" },
    hass: createMockHass({
      payload: base,
      subscribe: {
        subscribeMessage: async (cb) => {
          pushRef.cb = cb as (p: RunOverviewPayload) => void;
          pushRef.cb(base);
          return () => {};
        },
      },
      callService: async (_domain, service, data) => {
        serviceCalls.push({ service, data: (data || {}) as Record<string, unknown> });
      },
    }).hass,
  });
  const root = card.shadowRoot!;

  // Dynamic data-summary aria-label on stacked role energy bar (on Energy tab)
  root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
  await settle(card);
  const roleBar = root.querySelector<HTMLElement>(".run-role-bar");
  assert.ok(roleBar);
  const aria = roleBar.getAttribute("aria-label") || "";
  assert.ok(aria.includes("Grow light 75%"));
  assert.ok(aria.includes("Exhaust fan 25%"));

  // Switch to Plan & Harvest tab
  root.querySelector<HTMLButtonElement>('[data-run-tab="plan"]')!.click();
  await settle(card);

  // Submitting trichome check with empty note interpolates run_day (no literal "{day}")
  root.querySelector<HTMLButtonElement>('[data-trichome-log-toggle="true"]')!.click();
  await settle(card);
  root
    .querySelector<HTMLFormElement>('[data-trichome-log-form="true"]')!
    .dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  const triCall = serviceCalls.find((c) => c.service === "add_journal_entry");
  assert.ok(triCall);
  const triText = String(triCall.data.text || "");
  assert.ok(triText.includes("62"));
  assert.ok(!triText.includes("{day}"));

  // Clearing phase plan input keeps empty string draft across live push updates and clamps on blur
  root.querySelector<HTMLButtonElement>('[data-phase-plan-toggle="true"]')!.click();
  await settle(card);
  const earlyInput = root.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')!;
  earlyInput.value = "";
  earlyInput.dispatchEvent(new Event("input"));
  await settle(card);
  pushRef.cb?.({ ...base, run_day: 63 });
  await settle(card);
  assert.equal(root.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')!.value, "");
  earlyInput.dispatchEvent(new Event("blur"));
  await settle(card);
  assert.equal(root.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')!.value, "15");
});

describe("run-card hardening, form ARIA, focus management, and edge cases", () => {
  const makeHardeningBase = (): RunOverviewPayload =>
    makePayload({
      run_id: "run-10",
      phase_label: "",
      energy: makeEnergy({
        run_energy_entity_id: null,
        role_breakdown: [
          { role: "grow_light", label: "Grow light", kwh: 99.7, pct: 99.7 },
          { role: "circulation_fan", label: "Circulation fan", kwh: 0.3, pct: 0.3 },
          { role: "other", label: "Other / shared", kwh: 0.0, pct: 0.0 },
        ],
      }),
      phase_plan: {
        total_planned_days: 90,
        is_custom: true,
        active_phase_due: false,
        active_planned_days: 14,
        phase_plan_due_entity_id: null,
        items: [
          {
            phase: "early_veg",
            label: "Early Veg",
            planned_days: 14,
            actual_days: 14,
            status: "completed",
            is_custom: true,
            due: false,
          },
          {
            phase: "late_flower",
            label: "Late Flower",
            planned_days: 14,
            actual_days: 10,
            status: "active",
            is_custom: false,
            due: false,
          },
        ],
      },
      harvest_readiness: {
        reference_basis: "flower_day",
        current_day: 40,
        window_start_day: 58,
        window_end_day: 68,
        expected_harvest_day: 63,
        window_status: "early",
        progress_pct: 63.5,
        trichome_count: 1,
        latest_trichomes: null,
        trichome_stage: "none",
        estimated_days_to_target: null,
        harvest_slot_preference: "any_time",
        harvest_ready_marked: false,
        slot_available: false,
        slot_open_now: false,
        slot_start_utc: null,
        slot_end_utc: null,
        drying_readiness_status: "warm",
        drying_room_temp_c: null,
        drying_room_rh_pct: null,
        harvest_slot_entity_id: null,
      },
    });

  const mountHardeningCard = async (initialConfig?: {
    growbox?: string;
    show_header?: boolean;
    initial_tab?: string;
  }) => {
    const base = makeHardeningBase();
    let wsFetches = 0;
    let rejectService: ((err: Error) => void) | null = null;
    const serviceCalls: Array<{ service: string; data?: Record<string, unknown> }> = [];
    let pushCb: ((p: RunOverviewPayload) => void) | null = null;

    const card = new KrautControlRunCard();
    // Cold-start getCardSize matches cardMeta("kraut-control-run-card").cardSize (4)
    assert.equal(card.getCardSize(), 4);
    await mountCard(card, {
      config: { growbox: "Flower Tent 1", show_header: true, ...initialConfig },
      hass: createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            wsFetches += 1;
            pushCb = cb as (p: RunOverviewPayload) => void;
            pushCb(base);
            return () => {};
          },
        },
        callWS: () => {
          wsFetches += 1;
          return base;
        },
        callService: (_domain, service, data) => {
          serviceCalls.push({ service, data });
          return new Promise<void>((_resolve, reject) => {
            rejectService = reject;
          });
        },
      }).hass,
    });

    return {
      card,
      root: card.shadowRoot!,
      base,
      serviceCalls,
      getWsFetches: () => wsFetches,
      push: (payload: RunOverviewPayload) => pushCb?.(payload),
      getRejectService: () => rejectService,
    };
  };

  test("formats sub-1% role percentages and validates strict harvest target day bounds", () => {
    assert.equal(formatRolePercent(0.2, "en"), "< 1%");
    assert.equal(formatRolePercent(0.2, "de"), "< 1\u00a0%");
    assert.equal(formatRolePercent(14.6, "en"), "15%");
    assert.equal(formatRolePercent(14.6, "de"), "15\u00a0%");
    assert.equal(formatRolePercent(Number.NaN, "en"), "—");

    assert.deepEqual(parseHarvestTargetDay(""), { valid: false, value: Number.NaN, empty: true });
    assert.deepEqual(parseHarvestTargetDay("63.5"), {
      valid: false,
      value: Number.NaN,
      empty: false,
    });
    assert.deepEqual(parseHarvestTargetDay("20"), {
      valid: false,
      value: Number.NaN,
      empty: false,
    });
    assert.deepEqual(parseHarvestTargetDay("241"), {
      valid: false,
      value: Number.NaN,
      empty: false,
    });
    assert.deepEqual(parseHarvestTargetDay("21"), { valid: true, value: 21, empty: false });
    assert.deepEqual(parseHarvestTargetDay("240"), { valid: true, value: 240, empty: false });
  });

  test("omits empty titles, formats <1% roles, switches tabs via setConfig without refetch, and renders pre-window plan state", async () => {
    const { card, root, serviceCalls, getWsFetches } = await mountHardeningCard();

    // Empty title attributes are omitted (no title="")
    assert.equal(root.querySelector(".run-phase-pill")?.hasAttribute("title"), false);

    // Check Energy tab: role breakdown hides 0% entries and displays < 1% for 0.3% slice
    root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
    await settle(card);
    assert.equal(root.querySelector('[data-kpi="run_energy"]')?.hasAttribute("title"), false);
    assert.equal(root.querySelector('[data-energy-role="other"]'), null);
    assert.ok(
      (root.querySelector('[data-energy-role="circulation_fan"]')?.textContent || "").includes(
        "< 1%",
      ),
    );
    assert.ok(
      (root.querySelector(".run-role-bar")?.getAttribute("aria-label") || "").includes("< 1%"),
    );

    // Switch to Plan & Harvest tab via initial_tab display-only setConfig (zero WS refetch)
    const fetchesBeforeTabCfg = getWsFetches();
    card.setConfig({ growbox: "Flower Tent 1", show_header: true, initial_tab: "plan" });
    await settle(card);
    assert.equal(getWsFetches(), fetchesBeforeTabCfg);
    assert.ok(root.querySelector('[data-run-panel="plan"]'));

    // Pre-window harvest readiness bar carries .is-muted, singular "1 check", and safe {detail} fallback
    assert.ok(root.querySelector('[data-harvest-readiness="true"] .run-akf-fill.is-muted'));
    assert.ok((root.textContent || "").includes("Trichomes inspected (1 check)"));
    assert.ok(!(root.textContent || "").includes("{detail}"));
    assert.ok((root.textContent || "").includes("Lung Room warm for 60/60 (—)"));

    // Active phase step exposes aria-current="step" and custom tag renders on customized phases
    assert.equal(
      root.querySelector('[data-plan-phase="late_flower"]')?.getAttribute("aria-current"),
      "step",
    );
    assert.equal(
      root.querySelector('[data-plan-phase="early_veg"]')?.hasAttribute("aria-current"),
      false,
    );
    assert.ok(root.querySelector('[data-plan-phase="early_veg"] .run-plan-custom-tag'));

    // Clicking already-active harvest slot preference is a no-op (zero service calls)
    root.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="any_time"]')!.click();
    await settle(card);
    assert.equal(serviceCalls.length, 0);
  });

  test("enforces ARIA validation, preserves drafts on display-only setConfig, and restores focus on Escape", async () => {
    const { card, root, getWsFetches } = await mountHardeningCard({ initial_tab: "plan" });

    // Harvest target editor: toggle label switches to Close, linked label + range validation + Escape focus
    const targetToggle = root.querySelector<HTMLButtonElement>(
      '[data-harvest-target-toggle="true"]',
    )!;
    targetToggle.click();
    await settle(card);
    assert.ok((targetToggle.textContent || "").includes("Close"));
    const targetIn = root.querySelector<HTMLInputElement>('[data-harvest-target-input="true"]')!;
    assert.ok(root.querySelector('label[for="run-harvest-target-input"]'));
    targetIn.value = "15";
    targetIn.dispatchEvent(new Event("input"));
    await settle(card);
    const targetErr = root.querySelector('[data-harvest-target-err="true"]');
    assert.ok(targetErr);
    assert.equal(targetErr?.getAttribute("role"), "alert");
    assert.equal(targetIn.getAttribute("aria-invalid"), "true");
    assert.equal(targetIn.getAttribute("aria-describedby"), "run-harvest-target-err");

    // Display-only setConfig toggle keeps open target editor & draft intact and does NOT refetch
    const fetchesBeforeToggle = getWsFetches();
    card.setConfig({ growbox: "Flower Tent 1", show_header: false, initial_tab: "plan" });
    await settle(card);
    assert.equal(getWsFetches(), fetchesBeforeToggle);
    assert.ok(root.querySelector('[data-harvest-target-editor="true"]'));
    assert.equal(
      root.querySelector<HTMLInputElement>('[data-harvest-target-input="true"]')?.value,
      "15",
    );

    // Escape closes harvest target editor and returns focus to toggle button
    root
      .querySelector("ha-card")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-harvest-target-editor="true"]'), null);
    assert.equal(root.activeElement, targetToggle);

    // Trichome form exposes linked labels, role="alert", aria-invalid/describedby, and Escape close
    const triToggle = root.querySelector<HTMLButtonElement>('[data-trichome-log-toggle="true"]')!;
    triToggle.click();
    await settle(card);
    assert.ok(root.querySelector('label[for="run-tri-clear"]'));
    assert.ok(root.querySelector('label[for="run-tri-note"]'));
    const triAmber = root.querySelector<HTMLInputElement>('[data-trichome-input="amber"]')!;
    triAmber.value = "50";
    triAmber.dispatchEvent(new Event("input"));
    await settle(card);
    const sumErr = root.querySelector('[data-trichome-sum-err="true"]');
    assert.equal(sumErr?.getAttribute("role"), "alert");
    assert.equal(triAmber.getAttribute("aria-invalid"), "true");
    assert.equal(triAmber.getAttribute("aria-describedby"), "run-trichome-sum-err");
    root
      .querySelector("ha-card")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-trichome-log-form="true"]'), null);
    assert.equal(root.activeElement, triToggle);
  });

  test("guards stale action errors, closes plan editor on run switch, handles tab keyboard nav, and updates sizing on fallback", async () => {
    const { card, root, base, serviceCalls, push, getRejectService } = await mountHardeningCard({
      initial_tab: "plan",
    });

    // Phase plan editor submits via <form> Enter and closes on remote run_id change
    const planToggle = root.querySelector<HTMLButtonElement>('[data-phase-plan-toggle="true"]')!;
    planToggle.click();
    await settle(card);
    const planForm = root.querySelector<HTMLFormElement>('[data-phase-plan-editor="true"]')!;
    assert.equal(planForm.tagName, "FORM");
    planForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    assert.equal(serviceCalls.at(-1)?.service, "set_phase_plan");

    // In-flight error from Box 1 is ignored after switching growbox via setConfig (_actionGen guard)
    const staleReject = getRejectService()!;
    card.setConfig({ growbox: "Other Tent", show_header: true, initial_tab: "plan" });
    await settle(card);
    staleReject(new Error("stale_box_error"));
    await settle(card);
    assert.equal(root.querySelector('[data-action-error-scope="plan"]'), null);

    // Re-open plan editor on Other Tent, then push remote run_id switch -> auto-closes editor
    root.querySelector<HTMLButtonElement>('[data-phase-plan-toggle="true"]')!.click();
    await settle(card);
    assert.ok(root.querySelector('[data-phase-plan-editor="true"]'));
    push({ ...base, growbox: "Other Tent", run_id: "run-11" });
    await settle(card);
    assert.equal(root.querySelector('[data-phase-plan-editor="true"]'), null);

    // Dismissing action error restores focus to scoped trigger
    root.querySelector<HTMLButtonElement>('[data-harvest-slot-pref="end_of_dark_period"]')!.click();
    await settle(card);
    getRejectService()!(new Error("slot_denied"));
    await settle(card);
    assert.ok(root.querySelector('[data-action-error-scope="harvest"]'));
    root.querySelector<HTMLButtonElement>('[data-dismiss-action-error="true"]')!.click();
    await settle(card);
    assert.equal(
      root.activeElement,
      root.querySelector<HTMLButtonElement>('[data-harvest-target-toggle="true"]'),
    );

    // Tab keyboard navigation (ArrowRight/Home/End/modified ignore) and auto-fallback when energy disappears
    const planTabBtn = root.querySelector<HTMLButtonElement>('[data-run-tab="plan"]')!;
    planTabBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, bubbles: true }),
    );
    await settle(card);
    assert.ok(root.querySelector('[data-run-panel="plan"]'));
    planTabBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(card);
    assert.ok(root.querySelector('[data-run-panel="energy"]'));
    root
      .querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await settle(card);
    assert.ok(root.querySelector('[data-run-panel="overview"]'));

    // Opening a tab-scoped confirm bar closes cleanly when switching tabs
    root.querySelector<HTMLButtonElement>('[data-lifecycle-action="start_new"]')!.click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-action="start_new"]'));
    root.querySelector<HTMLButtonElement>('[data-run-tab="energy"]')!.click();
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-action="start_new"]'), null);

    // If energy disappears while on Energy tab, card falls back cleanly to Overview and hides tablist when only 1 tab remains
    push({
      ...base,
      growbox: "Other Tent",
      run_id: "run-11",
      energy: null,
      phase_plan: null,
      harvest_readiness: null,
      carbon_filter: null,
    });
    await settle(card);
    assert.ok(root.querySelector('[data-run-panel="overview"]'));
    assert.equal(root.querySelector('[role="tablist"]'), null);
    assert.equal(root.querySelector('[data-run-panel="overview"]')?.hasAttribute("role"), false);
    assert.equal(card.getCardSize(), 3);

    // Not-found getCardSize returns compact 2
    push({ found: false, language: "en" });
    await settle(card);
    assert.equal(card.getCardSize(), 2);
  });

  test("run-card compact mode renders read-only cockpit summary without tabs, stability, or lifecycle actions", async () => {
    const navPaths: string[] = [];
    const moreInfoEntities: string[] = [];
    const onLocationChanged = (): void => {
      navPaths.push(window.location.pathname);
    };
    const onMoreInfo = (ev: Event): void => {
      moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    };
    window.addEventListener("location-changed", onLocationChanged);
    window.addEventListener("hass-more-info", onMoreInfo);

    try {
      const base = makePayload({
        phase: "late_flower",
        phase_label: "Late Flower / Ripening",
        phase_day: 14,
        run_day: 95,
        phase_plan: {
          items: [
            {
              phase: "early_veg",
              label: "Early Veg",
              planned_days: 14,
              actual_days: 14,
              status: "completed",
              is_custom: false,
              due: false,
            },
            {
              phase: "late_flower",
              label: "Late Flower",
              planned_days: 14,
              actual_days: 14,
              status: "active",
              is_custom: false,
              due: true,
            },
          ],
          total_planned_days: 95,
          is_custom: false,
          active_phase_due: true,
          active_planned_days: 14,
          phase_plan_due_entity_id: "binary_sensor.flower_plan_due",
        },
        harvest_readiness: {
          reference_basis: "flower_day",
          current_day: 59,
          window_start_day: 58,
          window_end_day: 68,
          expected_harvest_day: 63,
          window_status: "in_window",
          progress_pct: 92,
          trichome_count: 2,
          latest_trichomes: {
            clear_pct: 5,
            cloudy_pct: 80,
            amber_pct: 15,
            timestamp_utc: "2026-12-19T10:00:00+00:00",
            run_day: 95,
          },
          trichome_stage: "peak_window",
          harvest_slot_preference: "end_of_dark_period",
          harvest_ready_marked: true,
          slot_available: true,
          slot_open_now: true,
          slot_start_utc: "2026-12-19T05:30:00+00:00",
          slot_end_utc: "2026-12-19T06:00:00+00:00",
          drying_readiness_status: "ready",
          harvest_slot_entity_id: "binary_sensor.flower_harvest_slot",
        },
        carbon_filter: {
          wear_hours: 7900,
          max_hours: 8000,
          wear_pct: 98.8,
          status: "replace",
          current_multiplier: 1.0,
          canopy_rh_pct: 47,
          entity_id: "sensor.flower_akf_wear",
        },
        lights_on_shift: {
          start_time: "06:00",
          current_time: "07:00",
          target_time: "08:00",
          max_minutes_per_day: 30,
          direction: "later",
          completed_steps: 2,
          total_steps: 4,
        },
      });

      // Cold-start loading compact skeleton preserves cardMeta.cardSize (4) to avoid 4->3->4 bounce
      const loadingCard = await mountCard(KrautControlRunCard, {
        config: {
          growbox: "Flower Tent 1",
          show_header: false,
          compact: true,
          navigation_path: "/kraut-control/flower_tent_1-journal",
        },
        hass: {
          locale: { language: "en" },
          states: {},
          callWS: () => new Promise(() => {}),
        },
      });
      assert.equal(loadingCard.getCardSize(), 4);
      assert.ok(loadingCard.shadowRoot!.querySelector(".kc-skeleton"));

      let pushPayload: ((p: unknown) => void) | null = null;
      const hass: HomeAssistant = {
        locale: { language: "en" },
        states: {},
        connection: {
          subscribeMessage: async (cb) => {
            pushPayload = cb as (p: unknown) => void;
            (cb as (p: unknown) => void)(base);
            return () => undefined;
          },
        },
        callWS: async <T>(): Promise<T> => base as T,
      };
      const push = (next: unknown): void => {
        pushPayload?.(next);
      };
      const card = await mountCard(KrautControlRunCard, {
        config: {
          growbox: "Flower Tent 1",
          show_header: false,
          compact: true,
          navigation_path: "/kraut-control/flower_tent_1-journal",
        },
        hass,
      });

      const root = card.shadowRoot!;
      assert.ok(root.querySelector('ha-card[data-run-compact="true"]'));
      assert.equal(card.getCardSize(), 4);
      // Full card controls are omitted in compact mode (including redundant phase pill)
      assert.equal(root.querySelector('[role="tablist"]'), null);
      assert.equal(root.querySelector('[data-kpi="stability_current"]'), null);
      assert.equal(root.querySelector('[data-run-lights-on-shift="true"]'), null);
      assert.equal(root.querySelector('[data-akf-alert="replace"]'), null);
      assert.equal(root.querySelector('[data-lifecycle-block="true"]'), null);
      assert.equal(root.querySelector('[data-lifecycle-action="reset_akf"]'), null);
      assert.equal(root.querySelector(".run-phase-pill"), null);

      // Compact content: clickable identity header + advisory due/slot alerts + unified teaser list (Harvest, Energy, slim AKF)
      const headBtn = root.querySelector<HTMLButtonElement>('button[data-run-head-nav="true"]')!;
      assert.ok(headBtn);
      assert.ok(root.querySelector('[data-phase-plan-due="true"]'));
      assert.ok(root.querySelector('[data-harvest-slot-alert="open"]'));
      assert.ok(root.querySelector('[data-overview-teaser="harvest"]'));
      const energyTeaser = root.querySelector<HTMLButtonElement>(
        '[data-overview-teaser="energy"]',
      )!;
      assert.ok(energyTeaser);
      assert.equal(energyTeaser.querySelector(".run-teaser-watts"), null);
      const compactAkfBtn = root.querySelector<HTMLButtonElement>(
        '.run-teaser-list button[data-compact-akf="true"]',
      )!;
      assert.ok(compactAkfBtn);
      // WAI-ARIA 1.2: never nest role="progressbar" inside <button>
      assert.equal(compactAkfBtn.querySelector('[role="progressbar"]'), null);
      assert.ok(compactAkfBtn.querySelector(".kc-drill-icon"));

      // Header, teasers, banners, and AKF row navigate to journal path with targeted handoffs
      headBtn.click();
      assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");
      root.querySelector<HTMLButtonElement>('[data-overview-teaser="harvest"]')!.click();
      assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");
      assert.deepEqual(consumeRunHandoff("entry_1"), {
        entryId: "entry_1",
        tab: "plan",
        scrollTo: "harvest",
      });
      energyTeaser.click();
      assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");
      assert.deepEqual(consumeRunHandoff("entry_1"), {
        entryId: "entry_1",
        tab: "energy",
        scrollTo: "energy",
      });
      compactAkfBtn.click();
      assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");
      assert.deepEqual(consumeRunHandoff("entry_1"), {
        entryId: "entry_1",
        tab: "overview",
        scrollTo: "akf",
      });
      assert.deepEqual(moreInfoEntities, []);

      // Standalone compact mode without navigation_path uses backend payload.journal_path fallback
      navPaths.length = 0;
      card.setConfig({
        growbox: "Flower Tent 1",
        show_header: false,
        compact: true,
      });
      push({ ...base, journal_path: "/kraut-control/from-backend-journal" });
      await settle(card);
      root.querySelector<HTMLButtonElement>('button[data-run-head-nav="true"]')!.click();
      assert.equal(navPaths.at(-1), "/kraut-control/from-backend-journal");

      // Explicit navigation_path: null disables navigation and falls back to entity more-info (incl. AKF)
      moreInfoEntities.length = 0;
      card.setConfig({
        growbox: "Flower Tent 1",
        show_header: false,
        compact: true,
        navigation_path: null,
      });
      await settle(card);
      assert.equal(root.querySelector('button[data-run-head-nav="true"]'), null);
      root.querySelector<HTMLButtonElement>('[data-phase-plan-due="true"] button')!.click();
      root.querySelector<HTMLButtonElement>('[data-harvest-slot-alert="open"] button')!.click();
      root
        .querySelector<HTMLButtonElement>('.run-teaser-list button[data-compact-akf="true"]')!
        .click();
      assert.deepEqual(moreInfoEntities, [
        "binary_sensor.flower_plan_due",
        "binary_sensor.flower_harvest_slot",
        "sensor.flower_akf_wear",
      ]);

      // Drying phase without harvest/energy still counts carbon_filter in getCardSize() and uses progressbar on static AKF
      moreInfoEntities.length = 0;
      push({
        ...base,
        phase: "drying",
        phase_label: "Drying (60/60)",
        harvest_readiness: null,
        energy: null,
        carbon_filter: { ...base.carbon_filter!, entity_id: null },
      });
      await settle(card);
      assert.equal(root.querySelector('[data-overview-teaser="plan"]'), null);
      assert.equal(card.getCardSize(), 3);
      const staticAkf = root.querySelector('div.run-teaser-btn.is-static[data-compact-akf="true"]');
      assert.ok(staticAkf);
      assert.ok(staticAkf.querySelector('[role="progressbar"]'));

      // Static teasers when neither navigation_path nor fallback entities exist
      push({
        ...base,
        phase: "early_veg",
        phase_label: "Early Veg",
        harvest_readiness: null,
        phase_plan: {
          ...base.phase_plan!,
          active_phase_due: false,
          phase_plan_due_entity_id: null,
        },
        energy: { ...base.energy!, run_cost_entity_id: null, run_energy_entity_id: null },
        entities: { status: "sensor.flower_status" },
        carbon_filter: null,
      });
      await settle(card);
      assert.ok(root.querySelector('div.run-teaser-btn.is-static[data-overview-teaser="plan"]'));
      assert.ok(root.querySelector('div.run-teaser-btn.is-static[data-overview-teaser="energy"]'));
    } finally {
      window.removeEventListener("location-changed", onLocationChanged);
      window.removeEventListener("hass-more-info", onMoreInfo);
    }
  });

  test("plan & harvest Finish run (Drying) trigger and Finish drying optional dry_yield_grams workflow", async () => {
    // 1) Pure dry-yield parser never coerces blank input to 0 and rejects out-of-range values
    assert.deepEqual(parseOptionalDryYield(""), { empty: true, valid: true, value: null });
    assert.deepEqual(parseOptionalDryYield("   "), { empty: true, valid: true, value: null });
    assert.deepEqual(parseOptionalDryYield("0"), { empty: false, valid: true, value: 0 });
    assert.deepEqual(parseOptionalDryYield("142.5"), { empty: false, valid: true, value: 142.5 });
    assert.deepEqual(parseOptionalDryYield("142,5"), { empty: false, valid: true, value: 142.5 });
    assert.equal(parseOptionalDryYield("-1").valid, false);
    assert.equal(parseOptionalDryYield("10001").valid, false);
    assert.equal(parseOptionalDryYield("abc").valid, false);

    // 2) Plan & harvest tab exposes Finish run (Drying) during flowering and opens inline confirm bar
    let pushCb: ((p: RunOverviewPayload) => void) | null = null;
    const floweringPayload = makePayload({
      phase: "late_flower",
      phase_label: "Late Flower",
      harvest_readiness: {
        reference_basis: "flower_day",
        current_day: 60,
        window_start_day: 56,
        window_end_day: 70,
        expected_harvest_day: 64,
        window_status: "in_window",
        progress_pct: 80,
        trichome_count: 1,
        latest_trichomes: {
          clear_pct: 10,
          cloudy_pct: 75,
          amber_pct: 15,
          timestamp_utc: "2026-06-14T12:00:00+00:00",
          run_day: 82,
        },
        trichome_stage: "peak_window",
        estimated_days_to_target: 0,
        harvest_slot_preference: "any_time",
        harvest_ready_marked: true,
        slot_available: false,
        slot_open_now: false,
        drying_readiness_status: "ready",
        drying_room_temp_c: 19.0,
        drying_room_rh_pct: 58.0,
      },
    });
    const { hass, serviceCalls } = createMockHass<RunOverviewPayload>({
      payload: floweringPayload,
      subscribe: {
        subscribeMessage: async (cb) => {
          pushCb = cb as (p: RunOverviewPayload) => void;
          pushCb(floweringPayload);
          return () => {};
        },
      },
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", language: "en", initial_tab: "plan" },
      hass,
    });
    const root = card.shadowRoot!;
    const planFinishBtn = root.querySelector<HTMLButtonElement>('[data-harvest-finish-btn="true"]');
    assert.ok(planFinishBtn);
    planFinishBtn.click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-action="finish_drying"]'));
    root.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_drying"]')!.click();
    await settle(card);
    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0].service, "finish_run");
    assert.deepEqual(serviceCalls[0].serviceData, { next_phase: "drying" });

    // 3) Drying phase: Finish drying (Curing) inline confirm bar supports optional dry_yield_grams
    pushCb!({
      ...floweringPayload,
      phase: "drying",
      phase_label: "Drying (60/60)",
      harvest_readiness: null,
    });
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-run-tab="overview"]')?.click();
    await settle(card);

    // 3a) Blank dry yield NEVER submits dry_yield_grams (never sends 0)
    root.querySelector<HTMLButtonElement>('[data-lifecycle-action="finish_curing"]')!.click();
    await settle(card);
    const yieldInput = root.querySelector<HTMLInputElement>('[data-dry-yield-input="true"]');
    assert.ok(yieldInput);
    assert.equal(yieldInput.value, "");
    root.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_curing"]')!.click();
    await settle(card);
    assert.equal(serviceCalls.length, 2);
    assert.deepEqual(serviceCalls[1].serviceData, { next_phase: "curing" });
    assert.equal("dry_yield_grams" in (serviceCalls[1].serviceData ?? {}), false);

    // 3b) Invalid value disables confirm, cancel clears draft, valid float submits dry_yield_grams
    root.querySelector<HTMLButtonElement>('[data-lifecycle-action="finish_curing"]')!.click();
    await settle(card);
    const input2 = root.querySelector<HTMLInputElement>('[data-dry-yield-input="true"]')!;
    input2.value = "-5";
    input2.dispatchEvent(new Event("input"));
    await settle(card);
    assert.ok(root.querySelector('[data-dry-yield-err="true"]'));
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_curing"]')!.disabled,
      true,
    );
    root.querySelector<HTMLButtonElement>('[data-confirm-cancel="true"]')!.click();
    await settle(card);

    // Reopening starts clean (draft reset on cancel)
    root.querySelector<HTMLButtonElement>('[data-lifecycle-action="finish_curing"]')!.click();
    await settle(card);
    const input3 = root.querySelector<HTMLInputElement>('[data-dry-yield-input="true"]')!;
    assert.equal(input3.value, "");
    input3.value = "135.4";
    input3.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_curing"]')!.click();
    await settle(card);
    assert.equal(serviceCalls.length, 3);
    assert.deepEqual(serviceCalls[2].serviceData, {
      next_phase: "curing",
      dry_yield_grams: 135.4,
    });
  });

  test("finish_run dry-yield DOM edge cases (0, German comma, malformed abc, 10000, 120.56), aria-busy, focus return, and non-flowering hiding", async () => {
    let pushCb: ((p: RunOverviewPayload) => void) | null = null;
    const dryingPayload = makePayload({
      entry_id: "entry_yield",
      phase: "drying",
      phase_label: "Drying (60/60)",
      harvest_readiness: null,
      entities: {
        status: "sensor.flower_tent_1_status",
        growth_phase: "select.flower_tent_1_growth_phase",
      },
    });
    const { hass, serviceCalls } = createMockHass<RunOverviewPayload>({
      payload: dryingPayload,
      subscribe: {
        subscribeMessage: async (cb) => {
          pushCb = cb as (p: RunOverviewPayload) => void;
          pushCb(dryingPayload);
          return () => {};
        },
      },
    });

    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass,
    });
    const root = card.shadowRoot!;

    const openFinishCuring = async (): Promise<{
      input: HTMLInputElement;
      confirmBtn: HTMLButtonElement;
    }> => {
      root.querySelector<HTMLButtonElement>('[data-lifecycle-action="finish_curing"]')!.click();
      await settle(card);
      const input = root.querySelector<HTMLInputElement>("#run-dry-yield-input")!;
      const confirmBtn = root.querySelector<HTMLButtonElement>(
        '[data-confirm-yes="finish_curing"]',
      )!;
      assert.equal(input.type, "text");
      assert.equal(input.getAttribute("inputmode"), "decimal");
      assert.equal(input.getAttribute("autocomplete"), "off");
      return { input, confirmBtn };
    };

    // 1) Explicit "0" submits dry_yield_grams: 0 with full domain/service/target payload
    {
      const { input, confirmBtn } = await openFinishCuring();
      const liveRegion = root.querySelector(
        '.run-confirm-yield-field .kc-live-region[role="alert"]',
      );
      assert.ok(liveRegion);
      assert.equal(liveRegion.classList.contains("is-empty"), true);
      input.value = "0";
      input.dispatchEvent(new Event("input"));
      await settle(card);
      assert.equal(confirmBtn.disabled, false);
      confirmBtn.click();
      await settle(card);
      assert.equal(serviceCalls.length, 1);
      assert.equal(serviceCalls[0].domain, "kraut_control");
      assert.equal(serviceCalls[0].service, "finish_run");
      assert.deepEqual(serviceCalls[0].serviceData, {
        next_phase: "curing",
        dry_yield_grams: 0,
      });
      assert.deepEqual(serviceCalls[0].target, {
        entity_id: "select.flower_tent_1_growth_phase",
      });
      // Focus returns cleanly inside the card after confirm succeeds
      assert.ok(root.activeElement !== null);
    }

    // 2) German comma "142,5" reaches parseOptionalDryYield and submits 142.5 + German placeholder
    card.setConfig({ growbox: "Flower Tent 1", language: "de" });
    pushCb!(dryingPayload);
    await settle(card);
    {
      const { input, confirmBtn } = await openFinishCuring();
      assert.equal(input.getAttribute("placeholder"), "z.\u00a0B. 120,5");
      input.value = "142,5";
      input.dispatchEvent(new Event("input"));
      await settle(card);
      assert.equal(confirmBtn.disabled, false);
      assert.equal(root.querySelector('[data-dry-yield-err="true"]'), null);
      confirmBtn.click();
      await settle(card);
      assert.deepEqual(serviceCalls.at(-1)?.serviceData, {
        next_phase: "curing",
        dry_yield_grams: 142.5,
      });
    }

    // 3) Malformed "abc" surfaces alert inside persistent live region & disables Confirm
    {
      const { input, confirmBtn } = await openFinishCuring();
      input.value = "abc";
      input.dispatchEvent(new Event("input"));
      await settle(card);
      const liveRegion = root.querySelector(
        '.run-confirm-yield-field .kc-live-region[role="alert"]',
      );
      assert.ok(liveRegion);
      assert.equal(liveRegion.classList.contains("is-empty"), false);
      assert.ok(root.querySelector('#run-dry-yield-err[data-dry-yield-err="true"]'));
      assert.equal(input.getAttribute("aria-invalid"), "true");
      assert.equal(input.getAttribute("aria-describedby"), "run-dry-yield-err");
      assert.equal(confirmBtn.disabled, true);

      // 4) Upper boundary "10000" is valid and submits 10000
      input.value = "10000";
      input.dispatchEvent(new Event("input"));
      await settle(card);
      assert.equal(confirmBtn.disabled, false);
      confirmBtn.click();
      await settle(card);
      assert.deepEqual(serviceCalls.at(-1)?.serviceData, {
        next_phase: "curing",
        dry_yield_grams: 10000,
      });
    }

    // 5) "120.56" rounds to 120.6 and sets aria-busy="true" while in flight
    {
      let release!: () => void;
      const pendingMock = createMockHass<RunOverviewPayload>({
        payload: dryingPayload,
        subscribe: {
          subscribeMessage: async (cb) => {
            pushCb = cb as (p: RunOverviewPayload) => void;
            pushCb(dryingPayload);
            return () => {};
          },
        },
        callService: () =>
          new Promise<void>((res) => {
            release = res;
          }),
      });
      card.hass = pendingMock.hass;
      card.setConfig({ growbox: "Flower Tent 1", language: "en" });
      await settle(card);
      const { input, confirmBtn } = await openFinishCuring();
      input.value = "120.56";
      input.dispatchEvent(new Event("input"));
      await settle(card);
      confirmBtn.click();
      await settle(card);
      assert.equal(confirmBtn.getAttribute("aria-busy"), "true");
      assert.equal(confirmBtn.disabled, true);
      release();
      await settle(card);
      assert.deepEqual(pendingMock.serviceCalls.at(-1)?.serviceData, {
        next_phase: "curing",
        dry_yield_grams: 120.6,
      });
    }

    // 6) [data-harvest-finish-btn] is hidden in non-flowering post-harvest phases (drying/curing)
    const hrPayload = makePayload({
      phase: "drying",
      phase_label: "Drying (60/60)",
      harvest_readiness: {
        reference_basis: "flower_day",
        current_day: 60,
        window_start_day: 56,
        window_end_day: 70,
        expected_harvest_day: 64,
        window_status: "in_window",
        progress_pct: 80,
        trichome_count: 1,
        latest_trichomes: null,
        trichome_stage: "peak_window",
        harvest_slot_preference: "any_time",
        harvest_ready_marked: true,
        slot_available: false,
        slot_open_now: false,
        drying_readiness_status: "ready",
      },
    });
    pushCb!(hrPayload);
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-run-tab="plan"]')?.click();
    await settle(card);
    assert.equal(root.querySelector('[data-harvest-finish-btn="true"]'), null);
    pushCb!({ ...hrPayload, phase: "curing", phase_label: "Curing" });
    await settle(card);
    assert.equal(root.querySelector('[data-harvest-finish-btn="true"]'), null);
  });

  test("compact singular/zero journal counts, phase-plan scrollTo:'plan', _onPlanBlur guards, registry, disconnect busy reset, and shift watch key", async () => {
    window.sessionStorage.clear();
    const navPaths: string[] = [];
    const onLoc = (): void => {
      navPaths.push(window.location.pathname);
    };
    window.addEventListener("location-changed", onLoc);
    try {
      // 1) Compact mode: singular "1 entry · 1 photo", zero-count omission, and Phase Plan queues scrollTo: "plan"
      let compactPush: ((p: RunOverviewPayload) => void) | null = null;
      const planOnlyPayload = makePayload({
        entry_id: "entry_compact_1",
        phase: "early_veg",
        phase_label: "Early Veg",
        journal_path: "/kraut-control/tent-journal",
        journal_entry_count: 1,
        journal_photo_count: 1,
        harvest_readiness: null,
        phase_plan: {
          total_planned_days: 90,
          is_custom: false,
          active_phase_due: false,
          active_planned_days: 14,
          items: [
            {
              phase: "seedling",
              label: "Seedling",
              planned_days: 14,
              actual_days: 14,
              status: "completed",
              due: false,
              is_custom: false,
            },
            {
              phase: "early_veg",
              label: "Early Veg",
              planned_days: 14,
              actual_days: 6,
              status: "active",
              due: false,
              is_custom: false,
            },
          ],
        },
      });
      const compactCard = await mountCard(KrautControlRunCard, {
        config: { growbox: "Flower Tent 1", compact: true, language: "en" },
        hass: createMockHass<RunOverviewPayload>({
          payload: planOnlyPayload,
          subscribe: {
            subscribeMessage: async (cb) => {
              compactPush = cb as (p: RunOverviewPayload) => void;
              compactPush(planOnlyPayload);
              return () => {};
            },
          },
        }).hass,
      });
      const cRoot = compactCard.shadowRoot!;
      // Compact card does NOT register as a full run-card
      assert.equal(hasFullRunCard("entry_compact_1"), false);
      assert.equal(
        cRoot.querySelector('[data-compact-journal-counts="true"]')?.textContent?.trim(),
        "1 entry · 1 photo",
      );
      // Separate sub-line ensures .run-days-row has no trailing dot
      assert.equal(
        (cRoot.querySelector(".run-days-row")?.textContent || "").trim().endsWith("·"),
        false,
      );

      // Clicking compact Phase Plan teaser queues scrollTo: "plan"
      cRoot.querySelector<HTMLButtonElement>('[data-overview-teaser="plan"]')!.click();
      assert.equal(navPaths.at(-1), "/kraut-control/tent-journal");
      assert.deepEqual(consumeRunHandoff("entry_compact_1"), {
        entryId: "entry_compact_1",
        tab: "plan",
        scrollTo: "plan",
      });

      // Zero counts omit [data-compact-journal-counts] completely
      compactPush!({ ...planOnlyPayload, journal_entry_count: 0, journal_photo_count: 0 });
      await settle(compactCard);
      assert.equal(cRoot.querySelector('[data-compact-journal-counts="true"]'), null);
      compactCard.remove();

      // 2) Full card: live registry, data-run-section="plan", _onPlanBlur no-op guards, setConfig compact close, disconnect busy reset
      let holdService = null as (() => void) | null;
      const fullPayload = makePayload({
        entry_id: "entry_full_1",
        phase: "early_veg",
        phase_label: "Early Veg",
        harvest_readiness: null,
        phase_plan: planOnlyPayload.phase_plan,
        lights_on_shift: {
          start_time: "06:00",
          current_time: "07:00",
          target_time: "08:00",
          max_minutes_per_day: 30,
          direction: "later",
          completed_steps: 1,
          total_steps: 4,
        },
      });
      const fullCard = await mountCard(KrautControlRunCard, {
        config: { growbox: "Flower Tent 1", language: "en", initial_tab: "plan" },
        hass: createMockHass<RunOverviewPayload>({
          payload: fullPayload,
          subscribe: true,
          callService: () =>
            new Promise<void>((res) => {
              holdService = res;
            }),
        }).hass,
      });
      const fRoot = fullCard.shadowRoot!;
      assert.equal(hasFullRunCard("entry_full_1"), true);
      assert.ok(fRoot.querySelector('[data-run-section="plan"]'));

      // _onPlanBlur is a no-op when value is unchanged or editor is closed (no extra requestUpdate)
      fRoot.querySelector<HTMLButtonElement>('[data-phase-plan-toggle="true"]')!.click();
      await settle(fullCard);
      const vegInput = fRoot.querySelector<HTMLInputElement>('[data-plan-input="early_veg"]')!;
      const reqSpy = vi.spyOn(fullCard, "requestUpdate");
      vegInput.dispatchEvent(new FocusEvent("blur"));
      assert.equal(reqSpy.mock.calls.length, 0);
      // Close editor and fire blur on detached/closing input -> still a no-op
      fRoot.querySelector<HTMLButtonElement>('[data-phase-plan-toggle="true"]')!.click();
      await settle(fullCard);
      reqSpy.mockClear();
      vegInput.dispatchEvent(new FocusEvent("blur"));
      assert.equal(reqSpy.mock.calls.length, 0);
      reqSpy.mockRestore();

      // Switching initial_tab closes non-cancel_shift confirms while keeping cancel_shift intact
      fRoot.querySelector<HTMLButtonElement>('[data-run-cancel-shift="true"]')!.click();
      await settle(fullCard);
      assert.ok(fRoot.querySelector('[data-confirm-action="cancel_shift"]'));
      fullCard.setConfig({ growbox: "Flower Tent 1", language: "en", initial_tab: "overview" });
      await settle(fullCard);
      assert.ok(fRoot.querySelector('[data-confirm-action="cancel_shift"]'));

      // Switching compact -> true closes open confirm bars & unregisters from live registry
      fullCard.setConfig({
        growbox: "Flower Tent 1",
        language: "en",
        initial_tab: "overview",
        compact: true,
      });
      await settle(fullCard);
      assert.equal(fRoot.querySelector('[data-confirm-action="cancel_shift"]'), null);
      assert.equal(hasFullRunCard("entry_full_1"), false);

      // Switching compact -> false re-registers cleanly
      fullCard.setConfig({
        growbox: "Flower Tent 1",
        language: "en",
        initial_tab: "overview",
        compact: false,
      });
      await settle(fullCard);
      assert.equal(hasFullRunCard("entry_full_1"), true);

      // Disconnect resets busy action flags so re-connecting never leaves buttons permanently disabled
      fRoot.querySelector<HTMLButtonElement>('[data-lifecycle-action="finish_drying"]')!.click();
      await settle(fullCard);
      fRoot.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_drying"]')!.click();
      await settle(fullCard);
      assert.equal(
        fRoot.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_drying"]')!.disabled,
        true,
      );
      fullCard.remove();
      assert.equal(hasFullRunCard("entry_full_1"), false);
      holdService?.();
      document.body.appendChild(fullCard);
      await settle(fullCard);
      assert.equal(hasFullRunCard("entry_full_1"), true);
      assert.equal(
        fRoot.querySelector<HTMLButtonElement>('[data-confirm-yes="finish_drying"]')!.disabled,
        false,
      );
      fullCard.remove();

      // 3) Strict _onScrollToRun ignores when !data.found or entryId mismatches
      const unfoundCard = await mountCard(KrautControlRunCard, {
        config: { growbox: "Missing", language: "en" },
        hass: createMockHass<RunOverviewPayload>({
          payload: makePayload({ found: false }),
        }).hass,
      });
      const unfoundScrollSpy = vi.fn();
      unfoundCard.scrollIntoView = unfoundScrollSpy;
      dispatchScrollToRun("entry_full_1");
      dispatchScrollToRun();
      assert.equal(unfoundScrollSpy.mock.calls.length, 0);
      unfoundCard.remove();

      // 4) Fallback watch key reacts to lights_on_shift.max_minutes_per_day and total_steps changes
      let wsCalls = 0;
      let shiftAttrs = {
        current_time: "07:00",
        target_time: "08:00",
        completed_steps: 1,
        max_minutes_per_day: 30,
        total_steps: 4,
      };
      const buildWatchHass = (): HomeAssistant => ({
        locale: { language: "en" },
        states: {
          "sensor.flower_tent_1_status": {
            state: "optimal",
            attributes: { lights_on_shift: { ...shiftAttrs } },
          },
        },
        callWS: async <T>(): Promise<T> => {
          wsCalls += 1;
          return makePayload({
            entities: { status: "sensor.flower_tent_1_status" },
          }) as T;
        },
      });
      const watchCard = await mountCard(KrautControlRunCard, {
        config: { growbox: "Flower Tent 1", language: "en" },
        hass: buildWatchHass(),
      });
      assert.equal(wsCalls, 1);
      shiftAttrs = { ...shiftAttrs, max_minutes_per_day: 15 };
      watchCard.hass = buildWatchHass();
      await settle(watchCard);
      assert.equal(wsCalls, 2);
      shiftAttrs = { ...shiftAttrs, total_steps: 8 };
      watchCard.hass = buildWatchHass();
      await settle(watchCard);
      assert.equal(wsCalls, 3);
      watchCard.remove();
    } finally {
      window.removeEventListener("location-changed", onLoc);
      window.sessionStorage.clear();
    }
  });
});
