import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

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
  type RunCardTab,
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
  consumeSettingsHandoff,
  dispatchScrollToRun,
  hasFullRunCard,
  requestRunHandoff,
} from "../src/shared/nav_handoff.ts";
import type {
  HomeAssistant,
  RunHarvestReadinessPayload,
  RunOverviewPayload,
  RunPhasePlanPayload,
} from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeRunCarbonFilter as makeAkf,
  makeRunEnergy as makeEnergy,
  makeRunPayload as makePayload,
} from "./fixtures/payloads.ts";

// ---------------------------------------------------------------------------
// Scoped DOM, event, deferred, and cleanup helpers (zero `!` or unsafe casts)
// ---------------------------------------------------------------------------

const INITIAL_LOCATION = `${window.location.pathname}${window.location.search}${window.location.hash}`;
const trackedWindowListeners: Array<{ type: string; listener: EventListener }> = [];

function addTrackedWindowListener(type: string, listener: EventListener): void {
  window.addEventListener(type, listener);
  trackedWindowListeners.push({ type, listener });
}

afterEach(() => {
  while (trackedWindowListeners.length > 0) {
    const entry = trackedWindowListeners.pop();
    if (entry) {
      window.removeEventListener(entry.type, entry.listener);
    }
  }
  if (
    `${window.location.pathname}${window.location.search}${window.location.hash}` !==
    INITIAL_LOCATION
  ) {
    window.history.replaceState(null, "", INITIAL_LOCATION);
  }
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

function requireShadowRoot(card: KrautControlRunCard): ShadowRoot {
  const root = card.shadowRoot;
  assert.ok(root !== null, "Expected card.shadowRoot to be attached");
  return root;
}

function requireEl(root: ParentNode, selector: string): HTMLElement {
  const el = root.querySelector(selector);
  assert.ok(el instanceof HTMLElement, `Expected HTMLElement matching ${selector}`);
  return el;
}

function requireButton(root: ParentNode, selector: string): HTMLButtonElement {
  const el = root.querySelector(selector);
  assert.ok(el instanceof HTMLButtonElement, `Expected HTMLButtonElement matching ${selector}`);
  return el;
}

function requireInput(root: ParentNode, selector: string): HTMLInputElement {
  const el = root.querySelector(selector);
  assert.ok(el instanceof HTMLInputElement, `Expected HTMLInputElement matching ${selector}`);
  return el;
}

function requireForm(root: ParentNode, selector: string): HTMLFormElement {
  const el = root.querySelector(selector);
  assert.ok(el instanceof HTMLFormElement, `Expected HTMLFormElement matching ${selector}`);
  return el;
}

function textOf(el: Element | null | undefined): string {
  return (el?.textContent ?? "").replace(/[ \t\r\n]+/g, " ").trim();
}

function extractMoreInfoEntityId(ev: Event): string | null {
  if (!(ev instanceof CustomEvent)) return null;
  const detail: unknown = ev.detail;
  if (!detail || typeof detail !== "object") return null;
  const entityId = Reflect.get(detail, "entityId");
  return typeof entityId === "string" ? entityId : null;
}

function extractNotificationMessage(ev: Event): string | null {
  if (!(ev instanceof CustomEvent)) return null;
  const detail: unknown = ev.detail;
  if (!detail || typeof detail !== "object") return null;
  const message = Reflect.get(detail, "message");
  return typeof message === "string" ? message : null;
}

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve: ((value: T | PromiseLike<T>) => void) | undefined;
  let reject: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  if (!resolve || !reject) {
    throw new Error("Promise executor did not run synchronously");
  }
  return { promise, resolve, reject };
}

function makePhasePlan(overrides: Partial<RunPhasePlanPayload> = {}): RunPhasePlanPayload {
  return {
    total_planned_days: 90,
    is_custom: false,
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
        is_custom: false,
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
    ...overrides,
  };
}

function makeHarvestReadiness(
  overrides: Partial<RunHarvestReadinessPayload> = {},
): RunHarvestReadinessPayload {
  return {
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
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Pure helper unit tests
// ---------------------------------------------------------------------------

test("pure run helpers format EN/DE numbers, tariffs, phase icons, stability presentations, tabs, and action semantics", () => {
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
  assert.equal(akfTone("ok", "error"), "error");
  assert.equal(akfTone("replace", "ok"), "ok");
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
  assert.equal(formatHours(1240, "de"), "1.240");
  assert.equal(formatHours(Number.NaN, "en"), "—");
  assert.equal(formatWatts(342, "en"), "342\u00a0W");
  assert.equal(formatWatts(1250, "de"), "1.250\u00a0W");
  assert.equal(formatWatts(Number.NaN, "en"), "—");

  const enCurrency = formatCurrency(59.07, "EUR", "en");
  assert.ok(enCurrency.includes("€") && enCurrency.includes("59.07"), enCurrency);
  const deCurrency = formatCurrency(1234.5, "EUR", "de");
  assert.ok(deCurrency.includes("€") && deCurrency.includes("1.234,50"), deCurrency);
  assert.equal(formatCurrency(59.07, "INVALID_CUR", "en"), "59.07\u00a0INVALID_CUR");
  assert.equal(formatCurrency(Number.NaN, "EUR", "en"), "—");

  const enTariff = formatTariff(0.3245, "EUR", "en");
  assert.ok(enTariff.includes("€") && enTariff.includes("0.3245"), enTariff);
  const deTariff = formatTariff(0.3245, "EUR", "de");
  assert.ok(deTariff.includes("€") && deTariff.includes("0,3245"), deTariff);
  const deTariff2 = formatTariff(0.32, "EUR", "de");
  assert.ok(deTariff2.includes("€") && deTariff2.includes("0,32"), deTariff2);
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
  assert.deepEqual(availableRunTabs(makePayload({ phase_plan: makePhasePlan({ items: [] }) })), [
    "overview",
    "plan",
    "energy",
  ]);

  assert.equal(activePlannedDays(null), null);
  assert.equal(activePlannedDays(makePhasePlan({ active_planned_days: 14, items: [] })), 14);
  assert.equal(
    activePlannedDays(
      makePhasePlan({
        active_planned_days: null,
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
    ),
    12,
  );
  assert.equal(activePlannedDays(makePhasePlan({ active_planned_days: null, items: [] })), null);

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
      makePayload({ phase_plan: makePhasePlan({ active_phase_due: true, items: [] }) }),
    ),
    "warn",
  );
  assert.equal(
    resolveTabBadgeTone(
      "plan",
      makePayload({
        harvest_readiness: makeHarvestReadiness({
          window_status: "in_window",
          drying_readiness_status: "ready",
        }),
      }),
    ),
    "ok",
  );
  assert.equal(
    resolveTabBadgeTone(
      "plan",
      makePayload({
        harvest_readiness: makeHarvestReadiness({
          window_status: "in_window",
          drying_readiness_status: "humid",
        }),
      }),
    ),
    "warn",
  );
  assert.equal(
    resolveTabBadgeTone(
      "plan",
      makePayload({
        harvest_readiness: makeHarvestReadiness({ window_status: "past_window" }),
      }),
    ),
    "warn",
  );
  assert.equal(resolveTabBadgeTone("plan", makePayload()), null);
});

// ---------------------------------------------------------------------------
// Core lifecycle, alerts, tabs, ARIA, and service call workflows
// ---------------------------------------------------------------------------

test("run-card renders standalone header, tablist ARIA, contextual confirms with safe default focus, drill-downs, toasts, and fallback refresh", async () => {
  const payload = makePayload();
  const moreInfoEvents: string[] = [];
  const toastMessages: string[] = [];

  const mock = createMockHass<RunOverviewPayload>({
    payload,
    states: {
      "select.flower_tent_1_growth_phase": { state: "late_flower" },
    },
  });

  const card = new KrautControlRunCard();
  card.setConfig({ growbox: "Flower Tent 1", show_header: true });
  card.addEventListener("hass-more-info", (ev) => {
    const eid = extractMoreInfoEntityId(ev);
    if (eid) moreInfoEvents.push(eid);
  });
  card.addEventListener("hass-notification", (ev) => {
    const msg = extractNotificationMessage(ev);
    if (msg) toastMessages.push(msg);
  });

  await mountCard(card, { hass: mock.hass });

  const root = requireShadowRoot(card);
  assert.equal(card.getCardSize(), 5);

  // Healthy run keeps persistent empty top-alerts live region mounted
  const emptyLive = requireEl(root, ".kc-live-region");
  assert.equal(emptyLive.getAttribute("role"), "status");
  assert.equal(emptyLive.getAttribute("aria-live"), "polite");
  assert.equal(emptyLive.classList.contains("is-empty"), true);
  assert.equal(root.querySelector('[data-run-top-alerts="true"]'), null);

  // Standalone header & identity
  assert.equal(textOf(requireEl(root, ".kc-card-header .kc-card-title")), "Run & maintenance");
  assert.equal(textOf(requireEl(root, ".kc-card-header-badges .kc-badge")), "Flower Tent 1");
  const runNameEl = requireEl(root, ".run-name");
  assert.equal(textOf(runNameEl), "Winter Run #4");
  assert.equal(runNameEl.getAttribute("title"), "Winter Run #4 (run-4)");
  assert.equal(textOf(requireButton(root, '[data-day-btn="run_day"]')), "Day 85");
  assert.equal(textOf(requireEl(root, '[data-kpi="stability_current"] .run-kpi-val')), "87.5%");
  assert.equal(textOf(requireEl(root, '[data-kpi="stability_run_avg"] .run-kpi-val')), "88.9%");
  assert.equal(requireEl(root, '[data-kpi="stability_run_avg"]').tagName, "DIV");
  assert.ok(root.querySelector('[data-kpi="stability_current"] .run-open-icon'));
  assert.ok(root.querySelector(".run-akf-hours-btn .run-open-icon"));

  // Tablist ARIA attributes on Overview & Energy tabs
  const tablist = requireEl(root, '[role="tablist"]');
  assert.equal(tablist.getAttribute("aria-label"), "Run & maintenance sections");
  const overviewTab = requireButton(root, '[data-run-tab="overview"]');
  const energyTabBtn = requireButton(root, '[data-run-tab="energy"]');
  assert.equal(overviewTab.getAttribute("role"), "tab");
  assert.equal(overviewTab.getAttribute("aria-selected"), "true");
  assert.equal(overviewTab.getAttribute("aria-controls"), "run-panel-overview");
  assert.equal(overviewTab.getAttribute("tabindex"), "0");
  assert.equal(energyTabBtn.getAttribute("aria-selected"), "false");
  assert.equal(energyTabBtn.hasAttribute("aria-controls"), false);
  assert.equal(energyTabBtn.getAttribute("tabindex"), "-1");
  const overviewPanel = requireEl(root, '[data-run-panel="overview"]');
  assert.equal(overviewPanel.getAttribute("role"), "tabpanel");
  assert.equal(overviewPanel.getAttribute("aria-labelledby"), "run-tab-overview");

  // Overview tab surfaces live Energy teaser + AKF bar cleanly without German (AKF) acronym
  const energyTeaserText = textOf(requireButton(root, '[data-overview-teaser="energy"]'));
  assert.ok(energyTeaserText.includes("342\u00a0W"), energyTeaserText);
  assert.ok(energyTeaserText.includes("184.6\u00a0kWh"), energyTeaserText);
  assert.equal(textOf(requireButton(root, ".run-akf-hours-btn")), "1,240/8,000 h");
  assert.equal(textOf(requireEl(root, '[data-akf-block="true"] .run-sec-title')), "Carbon filter");
  assert.equal(root.querySelectorAll("kc-tooltip").length, 1);

  // In late_flower, Finish run (Drying) is primary (.kc-btn-tonal) while New run stays secondary
  const finishBtn = requireButton(root, '[data-lifecycle-action="finish_drying"]');
  const newRunBtn = requireButton(root, '[data-lifecycle-action="start_new"]');
  assert.equal(finishBtn.classList.contains("kc-btn-tonal"), true);
  assert.equal(newRunBtn.classList.contains("kc-btn-secondary"), true);

  // Clickable drill-downs on Overview emit hass-more-info
  requireButton(root, '[data-day-btn="run_day"]').click();
  requireButton(root, '[data-kpi="stability_current"]').click();

  // Clicking the Energy teaser jumps straight to the Energy tab and updates tab ARIA
  requireButton(root, '[data-overview-teaser="energy"]').click();
  await settle(card);
  const energyPanel = requireEl(root, '[data-run-panel="energy"]');
  assert.equal(energyPanel.getAttribute("role"), "tabpanel");
  assert.equal(energyPanel.getAttribute("aria-labelledby"), "run-tab-energy");
  assert.equal(
    requireButton(root, '[data-run-tab="energy"]').getAttribute("aria-selected"),
    "true",
  );
  assert.equal(
    requireButton(root, '[data-run-tab="energy"]').getAttribute("aria-controls"),
    "run-panel-energy",
  );
  assert.equal(
    requireButton(root, '[data-run-tab="overview"]').getAttribute("aria-selected"),
    "false",
  );
  assert.equal(
    requireButton(root, '[data-run-tab="overview"]').hasAttribute("aria-controls"),
    false,
  );
  const energyTooltip = requireEl(root, '[data-energy-block="true"] kc-tooltip');
  const energyTooltipText = energyTooltip.getAttribute("text") ?? "";
  assert.ok(energyTooltipText.includes("0.3245"), energyTooltipText);
  assert.ok(energyTooltipText.includes("Photoperiod"), energyTooltipText);
  const forecastBtn = requireButton(root, '[data-kpi="projected_cost"]');
  const forecastTitle = forecastBtn.getAttribute("title") ?? "";
  assert.ok(forecastTitle.includes("215.4\u00a0kWh"), forecastTitle);
  assert.ok(forecastTitle.includes("Open details"), forecastTitle);

  requireButton(root, '[data-live-power="true"]').click();
  requireButton(root, '[data-kpi="run_cost"]').click();
  requireButton(root, '[data-kpi="run_energy"]').click();
  requireButton(root, '[data-kpi="lifetime_energy"]').click();
  assert.deepEqual(moreInfoEvents, [
    "sensor.flower_tent_1_grow_run_day",
    "sensor.flower_tent_1_climate_stability_score",
    "sensor.tent_1_power",
    "sensor.flower_tent_1_grow_run_electricity_cost",
    "sensor.flower_tent_1_grow_run_energy",
    "sensor.flower_tent_1_lifetime_energy",
  ]);

  // Switch back to Overview via keyboard ArrowLeft on the active tab
  requireButton(root, '[data-run-tab="energy"]').dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
  );
  await settle(card);
  assert.equal(requireEl(root, '[data-run-panel="overview"]').getAttribute("role"), "tabpanel");

  const finishBtnAfter = requireButton(root, '[data-lifecycle-action="finish_drying"]');
  const newRunBtnAfter = requireButton(root, '[data-lifecycle-action="start_new"]');

  // Lifecycle confirm renders inside lifecycle block as alertdialog, defaults focus to Cancel, and Escape closes it
  finishBtnAfter.click();
  await settle(card);
  const lifecycleBlock = requireEl(root, '[data-lifecycle-block="true"]');
  const confirmBar = requireEl(lifecycleBlock, '[data-confirm-action="finish_drying"]');
  assert.equal(confirmBar.getAttribute("role"), "alertdialog");
  assert.equal(confirmBar.getAttribute("aria-modal"), "false");
  assert.equal(confirmBar.getAttribute("aria-labelledby"), "run-confirm-prompt-finish_drying");
  assert.equal(confirmBar.classList.contains("is-danger"), false);
  assert.equal(confirmBar.classList.contains("is-warn"), true);
  assert.equal(finishBtnAfter.getAttribute("aria-expanded"), "true");
  assert.equal(finishBtnAfter.getAttribute("aria-controls"), "run-confirm-bar-finish_drying");
  assert.equal(root.activeElement, requireButton(confirmBar, '[data-confirm-cancel="true"]'));

  requireEl(root, "ha-card").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);
  assert.equal(finishBtnAfter.getAttribute("aria-expanded"), "false");
  assert.equal(root.activeElement, finishBtnAfter);

  // Re-open and confirm Finish (Drying) -> calls kraut_control.finish_run + fallback refresh + toast
  const fetchesBefore = mock.wsCalls.length;
  finishBtnAfter.click();
  await settle(card);
  requireButton(root, '[data-confirm-yes="finish_drying"]').click();
  await settle(card);
  assert.equal(mock.serviceCalls.length, 1);
  assert.deepEqual(mock.serviceCalls[0], {
    domain: "kraut_control",
    service: "finish_run",
    serviceData: { next_phase: "drying" },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });
  assert.equal(mock.wsCalls.length, fetchesBefore + 1);
  assert.equal(toastMessages.at(-1), "Run archived — switched Flower Tent 1 to 60/60 Drying.");

  // Mid-grow Start new run renders a danger-styled confirm bar
  newRunBtnAfter.click();
  await settle(card);
  const startNewConfirm = requireEl(lifecycleBlock, '[data-confirm-action="start_new"]');
  assert.equal(startNewConfirm.classList.contains("is-danger"), true);
  requireButton(startNewConfirm, '[data-confirm-yes="start_new"]').click();
  await settle(card);
  assert.deepEqual(mock.serviceCalls[1], {
    domain: "kraut_control",
    service: "start_new_run",
    serviceData: { initial_phase: "seedling" },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });
  assert.equal(toastMessages.at(-1), "Started a new grow run in Flower Tent 1.");

  // AKF wear reset renders its danger confirm bar contextually inside the AKF block
  requireButton(root, '[data-lifecycle-action="reset_akf"]').click();
  await settle(card);
  const akfBlock = requireEl(root, '[data-akf-block="true"]');
  const akfConfirm = requireEl(akfBlock, '[data-confirm-action="reset_akf"]');
  assert.equal(akfConfirm.classList.contains("is-danger"), true);
  assert.equal(lifecycleBlock.querySelector('[data-confirm-action="reset_akf"]'), null);
  requireButton(akfConfirm, '[data-confirm-yes="reset_akf"]').click();
  await settle(card);
  assert.deepEqual(mock.serviceCalls[2], {
    domain: "kraut_control",
    service: "reset_carbon_filter_wear",
    serviceData: {},
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });
  assert.equal(toastMessages.at(-1), "Carbon filter wear reset to 0 h.");
});

test("run-card handles push updates, overdue AKF alert, warmup/singular DE copy, curing non-danger confirm, dismissible error, and static fallbacks", async () => {
  let failNextSubscribe = true;
  const initialDryingDe = makePayload({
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
  });

  const mock = createMockHass<RunOverviewPayload>({
    language: "de",
    subscribe: true,
    callService: null,
    payload: () => {
      if (failNextSubscribe) {
        failNextSubscribe = false;
        throw new Error("ws_offline");
      }
      return initialDryingDe;
    },
    callWS: async (msg) => {
      if (msg.type === "call_service") {
        throw new Error("service_denied");
      }
      throw new Error("ws_offline");
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Dry Box", show_header: false, language: "de" },
    hass: mock.hass,
  });

  const root = requireShadowRoot(card);
  // Error alert uses shared .kc-error-box + .kc-retry-btn
  assert.ok(textOf(requireEl(root, ".kc-error-box")).includes("ws_offline"));
  requireButton(root, ".kc-retry-btn[data-retry='true']").click();
  await settle(card);

  assert.equal(root.querySelector(".kc-card-header"), null);
  // Poor EMA + optimal tick displays honest "Erholt sich" instead of green "Im Zielband"
  const stabSubText = textOf(requireEl(root, '[data-kpi="stability_current"] .run-kpi-sub'));
  assert.equal(stabSubText, "Erholt sich");
  assert.equal(
    textOf(requireEl(root, '[data-kpi="stability_run_avg"] .run-kpi-val')),
    "Sammelt Daten",
  );
  assert.equal(
    textOf(requireEl(root, '[data-kpi="stability_run_avg"] .run-kpi-sub')),
    "Gesamter Durchgang",
  );
  // Overview energy teaser displays German warmup copy
  assert.ok(
    textOf(requireButton(root, '[data-overview-teaser="energy"]')).includes("In ~16\u00a0Std."),
  );

  // Switch to Energy tab to verify 24-Stunden-Basis & summed static wattage pill
  requireButton(root, '[data-run-tab="energy"]').click();
  await settle(card);
  const forecastTile = requireEl(root, '[data-kpi="projected_cost"]');
  assert.equal(textOf(requireEl(forecastTile, ".run-kpi-val")), "In ~16\u00a0Std.");
  assert.equal(textOf(requireEl(forecastTile, ".run-kpi-sub")), "24-Stunden-Basis");
  assert.equal(requireEl(root, '[data-live-power="true"]').tagName, "SPAN");

  // Overdue AKF alert stays pinned inside the persistent live region without duplicate nested roles
  const akfLive = requireEl(root, ".kc-live-region");
  assert.equal(akfLive.classList.contains("is-empty"), false);
  const akfAlert = requireEl(akfLive, '[data-akf-alert="replace"]');
  assert.equal(akfAlert.getAttribute("role"), null);
  assert.equal(akfAlert.getAttribute("aria-live"), null);
  assert.ok(textOf(akfAlert).includes("96\u00a0%"));

  // Return to Overview tab for AKF reset & lifecycle actions
  requireButton(root, '[data-run-tab="overview"]').click();
  await settle(card);
  assert.equal(
    requireButton(root, '[data-lifecycle-action="reset_akf"]').classList.contains("kc-btn-tonal"),
    true,
  );
  assert.equal(textOf(requireEl(root, ".run-akf-status")), "Filter wechseln · 96\u00a0%");
  assert.equal(textOf(requireEl(root, ".run-akf-mult")), "1,6× Verschleiß bei 68\u00a0%");

  // Drying phase exposes tonal Finish drying (Curing) and dismissible action error on failure
  const curingBtn = requireButton(root, '[data-lifecycle-action="finish_curing"]');
  assert.equal(curingBtn.classList.contains("kc-btn-tonal"), true);
  curingBtn.click();
  await settle(card);
  requireButton(root, '[data-confirm-yes="finish_curing"]').click();
  await settle(card);
  const lifecycleErr = requireEl(root, '[data-action-error-scope="lifecycle"][role="alert"]');
  assert.ok(textOf(lifecycleErr).includes("service_denied"));
  requireButton(lifecycleErr, '[data-dismiss-action-error="true"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-dismiss-action-error="true"]'), null);

  // Push 1-day-left drying state -> singular DE hint "~1 Tag Rest" on Energy tab
  mock.pushEvent(
    makePayload({
      language: "de",
      phase: "drying",
      phase_label: "Trocknung (60/60)",
      energy: makeEnergy({ assumed_remaining_days: 1 }),
    }),
  );
  await settle(card);
  requireButton(root, '[data-run-tab="energy"]').click();
  await settle(card);
  assert.ok(
    textOf(requireEl(root, '[data-kpi="projected_cost"] .run-kpi-sub')).includes(
      "~1\u00a0Tag Rest",
    ),
  );

  // Push curing phase -> Endstand on Energy tab; Overview hides finish/AKF and promotes non-danger New run
  mock.pushEvent(
    makePayload({
      language: "de",
      phase: "curing",
      phase_label: "Curing",
      energy: makeEnergy({ assumed_remaining_days: 0 }),
      carbon_filter: null,
    }),
  );
  await settle(card);
  assert.equal(textOf(requireEl(root, '[data-kpi="projected_cost"] .run-kpi-sub')), "Endstand");
  requireButton(root, '[data-run-tab="overview"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-lifecycle-action="finish_curing"]'), null);
  assert.equal(root.querySelector('[data-akf-block="true"]'), null);
  const startNewInCuring = requireButton(root, '[data-lifecycle-action="start_new"]');
  assert.equal(startNewInCuring.classList.contains("kc-btn-tonal"), true);
  assert.ok(textOf(requireButton(root, '[data-overview-teaser="energy"]')).includes("Endstand"));

  // In curing phase, Start new run confirmation is non-destructive (.is-warn, not .is-danger)
  startNewInCuring.click();
  await settle(card);
  const curingStartConfirm = requireEl(root, '[data-confirm-action="start_new"]');
  assert.equal(curingStartConfirm.classList.contains("is-danger"), false);
  assert.equal(curingStartConfirm.classList.contains("is-warn"), true);

  // Not-found state uses shared .kc-empty-state
  mock.pushEvent({ found: false, language: "de", empty_message: "Box fehlt" });
  await settle(card);
  assert.equal(textOf(requireEl(root, ".kc-empty-state")), "Box fehlt");
});

test("run-card covers skeleton loading aria-busy, static entity fallbacks, toggle/cancel confirms, and busy label", async () => {
  const wsDeferred = createDeferred<RunOverviewPayload>();
  const serviceDeferred = createDeferred<void>();

  const mock = createMockHass<RunOverviewPayload>({
    callWS: () => wsDeferred.promise,
    callService: () => serviceDeferred.promise,
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Minimal Tent", show_header: true },
    hass: mock.hass,
  });

  const root = requireShadowRoot(card);
  // Loading state renders height-matched pulsing .kc-skeleton with aria-busy="true"
  assert.equal(requireEl(root, "ha-card").getAttribute("aria-busy"), "true");
  assert.ok(root.querySelector(".kc-skeleton"));

  // Resolve with sparse entities (static day, static stability, static energy, static AKF hours)
  wsDeferred.resolve(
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

  assert.equal(requireEl(root, '[data-day-btn="run_day"]').tagName, "SPAN");
  assert.equal(requireEl(root, '[data-kpi="stability_current"]').tagName, "DIV");
  assert.equal(
    textOf(requireEl(root, '[data-kpi="stability_current"] .run-kpi-sub')),
    "Limit: Temp",
  );
  assert.equal(textOf(requireEl(root, ".run-akf-hours-static")), "1,240/8,000 h");

  // Energy tab renders static tile/spans when entity IDs are null
  requireButton(root, '[data-run-tab="energy"]').click();
  await settle(card);
  assert.equal(requireEl(root, '[data-kpi="run_cost"]').tagName, "DIV");
  assert.equal(requireEl(root, '[data-kpi="run_energy"]').tagName, "SPAN");
  assert.equal(requireEl(root, '[data-kpi="lifetime_energy"]').tagName, "SPAN");
  requireButton(root, '[data-run-tab="overview"]').click();
  await settle(card);

  // Clicking active lifecycle trigger twice toggles confirmation off
  const finishBtn = requireButton(root, '[data-lifecycle-action="finish_drying"]');
  finishBtn.click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-action="finish_drying"]'));
  finishBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);

  // Clicking Cancel button closes confirm bar
  finishBtn.click();
  await settle(card);
  requireButton(root, '[data-confirm-cancel="true"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);

  // In-flight action displays "Working…", sets aria-busy="true", and disables confirm + cancel buttons
  finishBtn.click();
  await settle(card);
  const yesBtn = requireButton(root, '[data-confirm-yes="finish_drying"]');
  const cancelBtn = requireButton(root, '[data-confirm-cancel="true"]');
  yesBtn.click();
  await settle(card);
  assert.equal(textOf(yesBtn), "Working…");
  assert.equal(yesBtn.disabled, true);
  assert.equal(yesBtn.getAttribute("aria-busy"), "true");
  assert.equal(cancelBtn.disabled, true);

  serviceDeferred.resolve();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);
});

test("run-card handles reconnects, runtime language switches, setConfig target switches, offline power, >100% AKF ARIA, zero-wear reset guard, and scoped errors", async () => {
  const mock1 = createMockHass<RunOverviewPayload>({
    language: "en",
    subscribe: "manual",
    callService: null,
    callWS: async () => {
      throw new Error("akf_denied");
    },
  });

  const card: KrautControlRunCard = await mountCard(KrautControlRunCard, {
    config: { growbox: "Box A", show_header: true },
    hass: mock1.hass,
  });

  assert.equal(mock1.subMessages.length, 1);
  assert.equal(mock1.subMessages[0].language, "en");

  // Push cold-start / no-usage / offline-power / >100% AKF payload
  mock1.pushEvent(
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

  const root = requireShadowRoot(card);
  // Missing stability_current_pct renders honest "—" (never "0.0%") + waiting hint
  assert.equal(textOf(requireEl(root, '[data-kpi="stability_current"] .run-kpi-val')), "—");
  assert.equal(
    textOf(requireEl(root, '[data-kpi="stability_current"] .run-kpi-sub')),
    "Awaiting sensor data",
  );
  // Overview energy teaser shows Unavailable & No usage yet; energy tab badge has error dot
  const overviewEnergyTeaser = textOf(requireButton(root, '[data-overview-teaser="energy"]'));
  assert.ok(overviewEnergyTeaser.includes("No usage yet"), overviewEnergyTeaser);
  assert.ok(overviewEnergyTeaser.includes("Unavailable"), overviewEnergyTeaser);
  assert.equal(
    requireEl(root, '[data-run-tab="energy"] [data-tab-dot]').getAttribute("data-tab-dot"),
    "error",
  );
  // >100% AKF wear renders 110% in alert and aria-valuetext while clamping aria-valuenow to 100
  assert.ok(textOf(requireEl(root, '[data-akf-alert="replace"]')).includes("110%"));
  const akfTrack = requireEl(root, ".run-akf-track");
  assert.equal(akfTrack.getAttribute("aria-valuenow"), "100");
  assert.equal(akfTrack.getAttribute("aria-valuetext"), "110%");

  // Open Energy tab to verify no-usage forecast, clickable Unavailable pill, and Autoflower tooltip
  const moreInfoEvents: string[] = [];
  card.addEventListener("hass-more-info", (ev) => {
    const eid = extractMoreInfoEntityId(ev);
    if (eid) moreInfoEvents.push(eid);
  });
  requireButton(root, ".run-akf-hours-btn").click();
  requireButton(root, '[data-run-tab="energy"]').click();
  await settle(card);
  assert.equal(textOf(requireEl(root, '[data-kpi="projected_cost"] .run-kpi-val')), "No usage yet");
  const unavailPill = requireButton(root, '[data-live-power="unavailable"]');
  assert.equal(textOf(unavailPill), "Unavailable");
  unavailPill.click();
  assert.deepEqual(moreInfoEvents, [
    "sensor.flower_tent_1_carbon_filter_weighted_wear",
    "sensor.box_a_power",
  ]);
  const energyTooltipText =
    requireEl(root, '[data-energy-block="true"] kc-tooltip').getAttribute("text") ?? "";
  assert.ok(energyTooltipText.includes("Autoflower"), energyTooltipText);

  // Multi-sensor offline power renders static Unavailable span
  mock1.pushEvent(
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
  assert.equal(requireEl(root, '[data-live-power="unavailable"]').tagName, "SPAN");

  // Return to Overview tab for AKF & lifecycle reconciliation tests
  requireButton(root, '[data-run-tab="overview"]').click();
  await settle(card);

  // Failed AKF reset renders scoped error inside [data-akf-block], cleared on Cancel
  requireButton(root, '[data-lifecycle-action="reset_akf"]').click();
  await settle(card);
  requireButton(root, '[data-confirm-yes="reset_akf"]').click();
  await settle(card);
  const akfErr = requireEl(root, '[data-akf-block="true"] [data-action-error-scope="akf"]');
  assert.ok(textOf(akfErr).includes("akf_denied"));
  requireButton(root, '[data-confirm-cancel="true"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-action-error-scope="akf"]'), null);

  // Document-level Escape cancels confirmation even when focus is outside <ha-card>
  requireButton(root, '[data-lifecycle-action="start_new"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-action="start_new"]'));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="start_new"]'), null);

  // Multi-client race: start_new confirmation auto-closes if run_id advances remotely
  requireButton(root, '[data-lifecycle-action="start_new"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-action="start_new"]'));
  mock1.pushEvent(makePayload({ growbox: "Box A", run_id: "run-5" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="start_new"]'), null);

  // Remote phase transitions, AKF reset (also disables reset button at 0h), and not-found reconcile confirms
  requireButton(root, '[data-lifecycle-action="finish_drying"]').click();
  await settle(card);
  mock1.pushEvent(makePayload({ growbox: "Box A", run_id: "run-5", phase: "drying" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_drying"]'), null);

  requireButton(root, '[data-lifecycle-action="finish_curing"]').click();
  await settle(card);
  mock1.pushEvent(makePayload({ growbox: "Box A", run_id: "run-5", phase: "curing" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="finish_curing"]'), null);

  requireButton(root, '[data-lifecycle-action="reset_akf"]').click();
  await settle(card);
  mock1.pushEvent(
    makePayload({
      growbox: "Box A",
      run_id: "run-5",
      phase: "curing",
      carbon_filter: makeAkf({ wear_hours: 0, wear_pct: 0 }),
    }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="reset_akf"]'), null);
  assert.equal(requireButton(root, '[data-lifecycle-action="reset_akf"]').disabled, true);

  requireButton(root, '[data-lifecycle-action="start_new"]').click();
  await settle(card);
  mock1.pushEvent({ found: false, language: "en" });
  await settle(card);
  mock1.pushEvent(makePayload({ growbox: "Box A", run_id: "run-5" }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-action="start_new"]'), null);

  // HA WebSocket reconnect (new connection instance) automatically re-subscribes and cleans up old sub
  const mock2 = createMockHass<RunOverviewPayload>({
    language: "en",
    subscribe: "manual",
    payload: makePayload(),
  });
  card.hass = mock2.hass;
  await settle(card);
  assert.equal(mock1.unsubscribed(), true);
  assert.equal(mock2.subMessages.length, 1);

  // Runtime HA language change on same connection re-subscribes with new language when config.language is unset
  card.hass = {
    ...mock2.hass,
    language: "de",
    locale: { language: "de" },
  };
  await settle(card);
  assert.equal(mock2.subMessages.length, 2);
  assert.equal(mock2.subMessages[1].language, "de");

  // Switching growbox via setConfig clears stale data so errors are shown honestly
  const failingMock = createMockHass<RunOverviewPayload>({
    language: "en",
    callWS: async () => {
      throw new Error("box_b_unreachable");
    },
  });
  card.hass = failingMock.hass;
  card.setConfig({ growbox: "Box B", show_header: true });
  await settle(card);
  assert.ok(textOf(requireEl(root, ".kc-error-box")).includes("box_b_unreachable"));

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
    createMockHass<RunOverviewPayload>({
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
  assert.equal(baseline, 1);

  // 0.1 W jitter within same 0.5 W bucket does NOT trigger another WS call
  card.hass = buildPowerHass("342.2", "35.1");
  await settle(card);
  assert.equal(fetches, baseline);

  // Meaningful >= 1 W change triggers fallback refresh
  card.hass = buildPowerHass("342.2", "37.0");
  await settle(card);
  assert.equal(fetches, baseline + 1);
});

test("run-card renders phase plan timeline, due notice, inline editor validation, reset confirm, and gradual light shift controls", async () => {
  let shouldFailService = false;
  const payload = makePayload({
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 16,
    phase_plan: makePhasePlan({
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
    }),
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

  const mock = createMockHass<RunOverviewPayload>({
    payload,
    callService: async () => {
      if (shouldFailService) throw new Error("service_failed");
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent 1" },
    hass: mock.hass,
  });

  const root = requireShadowRoot(card);
  // Tier-1 due alert, active light shift, and Phase plan teaser are visible immediately on Overview
  assert.ok(textOf(requireEl(root, '[data-phase-plan-due="true"]')).includes("16 / 15"));
  assert.ok(textOf(requireEl(root, '[data-run-lights-on-shift="true"]')).includes("06:30 → 08:00"));
  assert.equal(textOf(requireButton(root, '[data-day-btn="phase_day"]')), "Phase day 16/15");
  assert.ok(root.querySelector('[data-overview-teaser="plan"]'));

  // Jump to Plan tab via the Tier-1 due alert Details button
  requireButton(root, '[data-phase-plan-due="true"] [data-jump-tab="plan"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-phase-plan-block="true"]'));
  assert.ok(root.querySelector(".run-plan-bar"));
  assert.equal(root.querySelectorAll("[data-plan-phase]").length, 3);

  // Open inline phase plan editor, verify out-of-range ARIA validation, then adjust early_veg and save
  const toggleBtn = requireButton(root, '[data-phase-plan-toggle="true"]');
  toggleBtn.click();
  await settle(card);
  const earlyInput = requireInput(root, '[data-plan-input="early_veg"]');
  const saveBtn = requireButton(root, '[data-phase-plan-save="true"]');

  earlyInput.value = "400";
  earlyInput.dispatchEvent(new Event("input"));
  await settle(card);
  assert.equal(earlyInput.getAttribute("aria-invalid"), "true");
  assert.equal(earlyInput.getAttribute("aria-describedby"), "run-plan-editor-err");
  assert.ok(root.querySelector('[data-phase-plan-err="true"]'));
  assert.equal(saveBtn.disabled, true);
  // Submitting invalid form focuses the invalid input without calling backend
  requireForm(root, '[data-phase-plan-editor="true"]').dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.equal(root.activeElement, earlyInput);
  assert.equal(mock.serviceCalls.length, 0);

  earlyInput.value = "21";
  earlyInput.dispatchEvent(new Event("change"));
  await settle(card);
  assert.equal(earlyInput.getAttribute("aria-invalid"), "false");
  assert.equal(saveBtn.disabled, false);

  saveBtn.click();
  await settle(card);
  assert.equal(mock.serviceCalls.length, 1);
  assert.deepEqual(mock.serviceCalls[0], {
    domain: "kraut_control",
    service: "set_phase_plan",
    serviceData: { seedling: 15, early_veg: 21, drying: 7 },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  // Re-open editor and reset to defaults (requires inline confirmation)
  toggleBtn.click();
  await settle(card);
  requireButton(root, '[data-phase-plan-reset="true"]').click();
  await settle(card);
  assert.equal(mock.serviceCalls.length, 1);
  requireButton(root, '[data-confirm-yes="reset_plan"]').click();
  await settle(card);
  assert.equal(mock.serviceCalls.length, 2);
  assert.deepEqual(mock.serviceCalls[1], {
    domain: "kraut_control",
    service: "set_phase_plan",
    serviceData: { reset_to_defaults: true },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  // Cancel active gradual shift (requires inline confirmation)
  const cancelShiftBtn = requireButton(root, '[data-run-cancel-shift="true"]');
  cancelShiftBtn.click();
  await settle(card);
  assert.equal(mock.serviceCalls.length, 2);
  requireButton(root, '[data-confirm-yes="cancel_shift"]').click();
  await settle(card);
  assert.equal(mock.serviceCalls.length, 3);
  assert.deepEqual(mock.serviceCalls[2], {
    domain: "kraut_control",
    service: "shift_lights_on_time",
    serviceData: { cancel: true },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  // Error paths surface scoped error alerts calmly
  shouldFailService = true;
  toggleBtn.click();
  await settle(card);
  requireButton(root, '[data-phase-plan-save="true"]').click();
  await settle(card);
  assert.ok(textOf(requireEl(root, '[data-action-error-scope="plan"]')).includes("service_failed"));

  cancelShiftBtn.click();
  await settle(card);
  requireButton(root, '[data-confirm-yes="cancel_shift"]').click();
  await settle(card);
  assert.ok(
    textOf(requireEl(root, '[data-action-error-scope="shift"]')).includes("service_failed"),
  );
});

test("run-card renders phase-aware forecast range, method tooltip, and role energy breakdown", async () => {
  assert.equal(roleEnergyColor("grow_light"), "#f59e0b");
  assert.equal(roleEnergyColor("exhaust_fan"), "#0ea5e9");
  assert.equal(roleEnergyColor("unknown_role"), "#64748b");

  const payload = makePayload({
    energy: makeEnergy({
      projected_cost: 68.93,
      projected_cost_low: 62.1,
      projected_cost_high: 75.8,
      forecast_method: "dim_curve",
      role_breakdown: [
        { role: "grow_light", label: "Grow light", kwh: 138.4, pct: 75.0 },
        { role: "exhaust_fan", label: "Exhaust fan", kwh: 31.4, pct: 17.0 },
        { role: "other", label: "Other / shared", kwh: 14.8, pct: 8.0 },
      ],
    }),
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent 1" },
    hass: createMockHass<RunOverviewPayload>({ payload }).hass,
  });

  const root = requireShadowRoot(card);
  // Switch to Energy tab to verify paired forecast range, method tooltip, and role energy breakdown
  requireButton(root, '[data-run-tab="energy"]').click();
  await settle(card);
  const forecastBtn = requireButton(root, '[data-kpi="projected_cost"]');
  const rangeText = textOf(requireEl(forecastBtn, ".run-kpi-range"));
  assert.ok(rangeText.includes("62.10") && rangeText.includes("75.80"), rangeText);
  assert.ok((forecastBtn.getAttribute("title") ?? "").includes("Calibrated dim-curve model"));

  const roleBlock = requireEl(root, '[data-energy-roles="true"]');
  assert.equal(textOf(requireEl(roleBlock, ".run-role-heading")), "Power breakdown by device");
  assert.equal(textOf(requireEl(roleBlock, '[data-energy-role="grow_light"]')), "Grow light 75%");
  assert.equal(textOf(requireEl(roleBlock, '[data-energy-role="exhaust_fan"]')), "Exhaust fan 17%");
  assert.equal(roleBlock.querySelectorAll(".run-role-seg").length, 3);
});

test("run-card harvest readiness helpers, interactive assistant, slot roving keyboard nav, upcoming hint, and DE rendering", async () => {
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
  assert.equal(formatDryingDetail(19.2, 57, "de"), "19,2\u00a0°C · 57\u00a0%");
  assert.equal(formatDryingDetail(null, null, "de"), "");
  assert.equal(formatSlotWindowLocal(null, null, "en"), "");
  assert.equal(formatSlotWindowLocal("bad", "bad", "en"), "");
  assert.equal(formatSlotWindowLocal("2026-06-16T06:00:00Z", "2026-06-16T04:00:00Z", "en"), "");
  assert.equal(formatSlotWindowLocal("2026-06-16T04:00:00Z", "2026-06-16T04:00:00Z", "en"), "");
  const formattedSlot = formatSlotWindowLocal("2026-06-16T04:00:00Z", "2026-06-16T06:00:00Z", "en");
  assert.match(formattedSlot, /^\d{2}:\d{2}–\d{2}:\d{2}$/);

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

  let shouldFail = false;
  const payload = makePayload({ harvest_readiness: makeHarvestReadiness() });

  const mock = createMockHass<RunOverviewPayload>({
    payload,
    subscribe: true,
    states: { "binary_sensor.flower_tent_1_harvest_slot_open": { state: "on" } },
    callService: async () => {
      if (shouldFail) throw new Error("backend rejected");
    },
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent 1" },
    hass: mock.hass,
  });

  const root = requireShadowRoot(card);
  assert.equal(card.getCardSize(), 5);
  // Overview shows open Harvest Slot alert inside persistent live region below .run-tabs (0px tab CLS)
  const slotRegion = requireEl(root, '[data-harvest-slot-region="true"]');
  assert.equal(slotRegion.classList.contains("is-empty"), false);
  const slotAlert = requireEl(root, '[data-harvest-slot-alert="open"]');
  assert.equal(slotAlert.getAttribute("role"), null);
  assert.equal(slotAlert.getAttribute("aria-live"), null);
  const harvestTeaser = requireButton(root, '[data-overview-teaser="harvest"]');
  assert.ok(textOf(harvestTeaser).includes("10/75/15%"));

  // Jump to Plan & Harvest tab via the Harvest teaser (slot banner hides to avoid duplication)
  harvestTeaser.click();
  await settle(card);
  assert.equal(root.querySelector('[data-harvest-slot-alert="open"]'), null);
  assert.equal(slotRegion.classList.contains("is-empty"), true);
  const hrBlock = requireEl(root, '[data-harvest-readiness="true"]');
  assert.equal(
    requireEl(hrBlock, "[data-harvest-window-status]").getAttribute("data-harvest-window-status"),
    "in_window",
  );
  assert.ok(hrBlock.querySelector('[data-harvest-slot-hint="open"]'));
  assert.ok(
    textOf(requireEl(hrBlock, '[data-trichome-summary="true"]')).includes(
      "10% clear · 75% cloudy · 15% amber",
    ),
  );
  assert.equal(textOf(requireEl(hrBlock, '[data-trichome-trend="true"]')), "Inside peak window");
  assert.equal(hrBlock.querySelectorAll(".run-harvest-check-item").length, 2);

  // Segmented harvest slot controls expose aria-pressed and roving ArrowLeft/ArrowRight navigation
  const anyTimeBtn = requireButton(hrBlock, '[data-harvest-slot-pref="any_time"]');
  const endOfDarkBtn = requireButton(hrBlock, '[data-harvest-slot-pref="end_of_dark_period"]');
  assert.equal(anyTimeBtn.getAttribute("aria-pressed"), "false");
  assert.equal(endOfDarkBtn.getAttribute("aria-pressed"), "true");
  endOfDarkBtn.focus();
  endOfDarkBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  assert.equal(root.activeElement, anyTimeBtn);

  // Edit & clear expected_harvest_day
  requireButton(hrBlock, '[data-harvest-target-toggle="true"]').click();
  await settle(card);
  const targetInput = requireInput(hrBlock, '[data-harvest-target-input="true"]');
  targetInput.value = "66";
  targetInput.dispatchEvent(new Event("input"));
  await settle(card);
  requireButton(hrBlock, '[data-harvest-target-save="true"]').click();
  await settle(card);
  assert.deepEqual(mock.serviceCalls.at(-1), {
    domain: "kraut_control",
    service: "update_run_metadata",
    serviceData: { expected_harvest_day: 66 },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  requireButton(hrBlock, '[data-harvest-target-toggle="true"]').click();
  await settle(card);
  requireButton(hrBlock, '[data-harvest-target-clear="true"]').click();
  await settle(card);
  assert.deepEqual(mock.serviceCalls.at(-1), {
    domain: "kraut_control",
    service: "update_run_metadata",
    serviceData: { expected_harvest_day: 0 },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  // Quick-log trichome check with validation + submit
  requireButton(hrBlock, '[data-trichome-log-toggle="true"]').click();
  await settle(card);
  const amberIn = requireInput(hrBlock, '[data-trichome-input="amber"]');
  amberIn.value = "25";
  amberIn.dispatchEvent(new Event("input"));
  await settle(card);
  assert.ok(hrBlock.querySelector('[data-trichome-sum-err="true"]'));
  assert.equal(requireButton(hrBlock, '[data-trichome-save="true"]').disabled, true);

  const clearIn = requireInput(hrBlock, '[data-trichome-input="clear"]');
  const cloudyIn = requireInput(hrBlock, '[data-trichome-input="cloudy"]');
  clearIn.value = "5";
  clearIn.dispatchEvent(new Event("input"));
  cloudyIn.value = "70";
  cloudyIn.dispatchEvent(new Event("input"));
  const noteIn = requireInput(hrBlock, '[data-trichome-note="true"]');
  noteIn.value = "Bracts milky with amber";
  noteIn.dispatchEvent(new Event("input"));
  await settle(card);

  requireForm(hrBlock, '[data-trichome-log-form="true"]').dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.deepEqual(mock.serviceCalls.at(-1), {
    domain: "kraut_control",
    service: "add_journal_entry",
    serviceData: {
      tags: ["trichome_check"],
      content: "Bracts milky with amber",
      trichome_clear_pct: 5,
      trichome_cloudy_pct: 70,
      trichome_amber_pct: 25,
    },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  // Switch slot preference & toggle harvest-ready
  requireButton(hrBlock, '[data-harvest-slot-pref="any_time"]').click();
  await settle(card);
  assert.deepEqual(mock.serviceCalls.at(-1), {
    domain: "kraut_control",
    service: "update_run_metadata",
    serviceData: { harvest_slot_preference: "any_time" },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  const readyToggle = requireInput(hrBlock, '[data-harvest-ready-toggle="true"]');
  readyToggle.checked = false;
  readyToggle.dispatchEvent(new Event("change"));
  await settle(card);
  assert.deepEqual(mock.serviceCalls.at(-1), {
    domain: "kraut_control",
    service: "update_run_metadata",
    serviceData: { harvest_ready_marked: false },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  // Scoped error alert when service fails
  shouldFail = true;
  requireButton(hrBlock, '[data-harvest-slot-pref="any_time"]').click();
  await settle(card);
  assert.ok(
    textOf(requireEl(hrBlock, '[data-action-error-scope="harvest"]')).includes("backend rejected"),
  );

  // Push upcoming slot (slot_open_now: false) & German copy -> verifies upcoming hint + DE formatting
  card.setConfig({ growbox: "Flower Tent 1", language: "de" });
  await settle(card);
  mock.pushEvent(
    makePayload({
      language: "de",
      harvest_readiness: makeHarvestReadiness({
        window_status: "past_window",
        slot_open_now: false,
        drying_readiness_status: "ready",
        drying_room_temp_c: 19.2,
        drying_room_rh_pct: 57,
      }),
    }),
  );
  await settle(card);
  const deHr = requireEl(root, '[data-harvest-readiness="true"]');
  assert.equal(
    textOf(requireEl(deHr, '[data-harvest-window-status="past_window"]')),
    "Über Erntefenster",
  );
  assert.ok(
    textOf(requireEl(deHr, '[data-harvest-slot-hint="upcoming"]')).includes(
      "Nächstes Hinweis-Fenster:",
    ),
  );
  assert.equal(
    textOf(requireEl(deHr, '[data-drying-readiness="ready"]')),
    "Lung Room bereit für 60/60 (19,2\u00a0°C · 57\u00a0%)",
  );
  assert.equal(root.querySelectorAll('[data-harvest-readiness="true"]').length, 1);
});

test("run-card interpolates trichome default day, keeps string drafts across push, and labels role bar", async () => {
  const base = makePayload({
    phase: "late_flower",
    run_day: 62,
    phase_plan: makePhasePlan({
      active_planned_days: 28,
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
    }),
    harvest_readiness: makeHarvestReadiness({
      expected_harvest_day: 65,
      progress_pct: 94.0,
      trichome_count: 0,
      latest_trichomes: null,
      trichome_stage: "none",
      estimated_days_to_target: 3,
      harvest_ready_marked: false,
      slot_open_now: false,
      slot_start_utc: "2026-07-01T04:00:00+00:00",
      slot_end_utc: "2026-07-01T06:00:00+00:00",
      drying_room_rh_pct: 58.0,
      harvest_slot_entity_id: null,
    }),
    energy: makeEnergy({
      role_breakdown: [
        { role: "grow_light", label: "Grow light", kwh: 120.0, pct: 75.0 },
        { role: "exhaust_fan", label: "Exhaust fan", kwh: 40.0, pct: 25.0 },
      ],
    }),
  });

  const mock = createMockHass<RunOverviewPayload>({
    payload: base,
    subscribe: true,
  });

  const card = await mountCard(KrautControlRunCard, {
    config: { growbox: "Flower Tent", language: "en" },
    hass: mock.hass,
  });
  const root = requireShadowRoot(card);

  // Dynamic data-summary aria-label on stacked role energy bar (on Energy tab)
  requireButton(root, '[data-run-tab="energy"]').click();
  await settle(card);
  const roleBar = requireEl(root, ".run-role-bar");
  const aria = roleBar.getAttribute("aria-label") ?? "";
  assert.ok(aria.includes("Grow light 75%"), aria);
  assert.ok(aria.includes("Exhaust fan 25%"), aria);

  // Switch to Plan & Harvest tab
  requireButton(root, '[data-run-tab="plan"]').click();
  await settle(card);

  // Submitting trichome check with empty note interpolates exact run_day (no literal "{day}")
  requireButton(root, '[data-trichome-log-toggle="true"]').click();
  await settle(card);
  requireForm(root, '[data-trichome-log-form="true"]').dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  const triCall = mock.serviceCalls.find((c) => c.service === "add_journal_entry");
  assert.deepEqual(triCall, {
    domain: "kraut_control",
    service: "add_journal_entry",
    serviceData: {
      tags: ["trichome_check"],
      content: "10% clear · 75% cloudy · 15% amber (Day 62)",
      trichome_clear_pct: 10,
      trichome_cloudy_pct: 75,
      trichome_amber_pct: 15,
    },
    target: { entity_id: "select.flower_tent_1_growth_phase" },
  });

  // Clearing phase plan input keeps empty string draft across live push updates and clamps on blur
  requireButton(root, '[data-phase-plan-toggle="true"]').click();
  await settle(card);
  const earlyInput = requireInput(root, '[data-plan-input="early_veg"]');
  earlyInput.value = "";
  earlyInput.dispatchEvent(new Event("input"));
  await settle(card);
  mock.pushEvent({ ...base, run_day: 63 });
  await settle(card);
  assert.equal(requireInput(root, '[data-plan-input="early_veg"]').value, "");
  earlyInput.dispatchEvent(new Event("blur"));
  await settle(card);
  assert.equal(requireInput(root, '[data-plan-input="early_veg"]').value, "15");
});

// ---------------------------------------------------------------------------
// Hardening, ARIA, handoffs, scroll, tariff edit, and dry-yield workflows
// ---------------------------------------------------------------------------

describe("run-card hardening, form ARIA, focus management, handoffs, and edge cases", () => {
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
      phase_plan: makePhasePlan({
        is_custom: true,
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
      }),
      harvest_readiness: makeHarvestReadiness({
        current_day: 40,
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
      }),
    });

  const mountHardeningCard = async (initialConfig?: {
    growbox?: string;
    show_header?: boolean;
    initial_tab?: RunCardTab;
  }) => {
    const base = makeHardeningBase();
    let pendingService: Deferred<void> | null = null;

    const mock = createMockHass<RunOverviewPayload>({
      payload: base,
      subscribe: true,
      callService: () => {
        pendingService = createDeferred<void>();
        return pendingService.promise;
      },
    });

    const card = new KrautControlRunCard();
    // Cold-start getCardSize matches cardMeta("kraut-control-run-card").cardSize (4)
    assert.equal(card.getCardSize(), 4);
    await mountCard(card, {
      config: { growbox: "Flower Tent 1", show_header: true, ...initialConfig },
      hass: mock.hass,
    });

    return {
      card,
      root: requireShadowRoot(card),
      base,
      serviceCalls: mock.serviceCalls,
      getSubscriptionCount: () => mock.subMessages.length + mock.wsCalls.length,
      push: (payload: RunOverviewPayload) => mock.pushEvent(payload),
      rejectPendingService: (err: Error) => {
        assert.ok(pendingService !== null, "Expected an in-flight service call");
        const active = pendingService;
        pendingService = null;
        active.reject(err);
      },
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
    const { card, root, serviceCalls, getSubscriptionCount } = await mountHardeningCard();

    // Empty title attributes are omitted (no title="")
    assert.equal(requireEl(root, ".run-phase-pill").hasAttribute("title"), false);

    // Check Energy tab: role breakdown hides 0% entries and displays < 1% for 0.3% slice
    requireButton(root, '[data-run-tab="energy"]').click();
    await settle(card);
    assert.equal(requireEl(root, '[data-kpi="run_energy"]').hasAttribute("title"), false);
    assert.equal(root.querySelector('[data-energy-role="other"]'), null);
    assert.ok(textOf(requireEl(root, '[data-energy-role="circulation_fan"]')).includes("< 1%"));
    assert.ok((requireEl(root, ".run-role-bar").getAttribute("aria-label") ?? "").includes("< 1%"));

    // Switch to Plan & Harvest tab via initial_tab display-only setConfig (zero WS refetch)
    const fetchesBeforeTabCfg = getSubscriptionCount();
    card.setConfig({ growbox: "Flower Tent 1", show_header: true, initial_tab: "plan" });
    await settle(card);
    assert.equal(getSubscriptionCount(), fetchesBeforeTabCfg);
    assert.ok(root.querySelector('[data-run-panel="plan"]'));

    // Pre-window harvest readiness bar carries .is-muted, singular "1 check", and safe {detail} fallback
    const hrBlock = requireEl(root, '[data-harvest-readiness="true"]');
    assert.ok(hrBlock.querySelector(".run-akf-fill.is-muted"));
    const checklistItems = Array.from(hrBlock.querySelectorAll(".run-harvest-check-item"));
    assert.equal(checklistItems.length, 2);
    assert.equal(textOf(checklistItems[0]), "Trichomes inspected (1 check)");
    assert.equal(textOf(checklistItems[1]), "Lung Room warm for 60/60 (—)");

    // Active phase step exposes aria-current="step" and custom tag renders on customized phases
    assert.equal(
      requireEl(root, '[data-plan-phase="late_flower"]').getAttribute("aria-current"),
      "step",
    );
    assert.equal(
      requireEl(root, '[data-plan-phase="early_veg"]').hasAttribute("aria-current"),
      false,
    );
    assert.equal(
      textOf(requireEl(root, '[data-plan-phase="early_veg"] .run-plan-custom-tag')),
      "Custom",
    );

    // Clicking already-active harvest slot preference is a no-op (zero service calls)
    requireButton(root, '[data-harvest-slot-pref="any_time"]').click();
    await settle(card);
    assert.equal(serviceCalls.length, 0);
  });

  test("enforces ARIA validation, preserves drafts on display-only setConfig, and restores focus on Escape", async () => {
    const { card, root, getSubscriptionCount } = await mountHardeningCard({ initial_tab: "plan" });

    // Harvest target editor: toggle label switches to Close, linked label + range validation + Escape focus
    const targetToggle = requireButton(root, '[data-harvest-target-toggle="true"]');
    targetToggle.click();
    await settle(card);
    assert.equal(textOf(targetToggle), "Close");
    const targetIn = requireInput(root, '[data-harvest-target-input="true"]');
    assert.ok(root.querySelector('label[for="run-harvest-target-input"]'));
    targetIn.value = "15";
    targetIn.dispatchEvent(new Event("input"));
    await settle(card);
    const targetErr = requireEl(root, '[data-harvest-target-err="true"]');
    assert.equal(targetErr.getAttribute("role"), "alert");
    assert.equal(targetIn.getAttribute("aria-invalid"), "true");
    assert.equal(targetIn.getAttribute("aria-describedby"), "run-harvest-target-err");

    // Display-only setConfig toggle keeps open target editor & draft intact and does NOT refetch
    const fetchesBeforeToggle = getSubscriptionCount();
    card.setConfig({ growbox: "Flower Tent 1", show_header: false, initial_tab: "plan" });
    await settle(card);
    assert.equal(getSubscriptionCount(), fetchesBeforeToggle);
    assert.ok(root.querySelector('[data-harvest-target-editor="true"]'));
    assert.equal(requireInput(root, '[data-harvest-target-input="true"]').value, "15");

    // Escape closes harvest target editor and returns focus to toggle button
    requireEl(root, "ha-card").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-harvest-target-editor="true"]'), null);
    assert.equal(root.activeElement, targetToggle);

    // Trichome form exposes linked labels, role="alert", aria-invalid/describedby, and Escape close
    const triToggle = requireButton(root, '[data-trichome-log-toggle="true"]');
    triToggle.click();
    await settle(card);
    assert.ok(root.querySelector('label[for="run-tri-clear"]'));
    assert.ok(root.querySelector('label[for="run-tri-note"]'));
    const triAmber = requireInput(root, '[data-trichome-input="amber"]');
    triAmber.value = "50";
    triAmber.dispatchEvent(new Event("input"));
    await settle(card);
    const sumErr = requireEl(root, '[data-trichome-sum-err="true"]');
    assert.equal(sumErr.getAttribute("role"), "alert");
    assert.equal(triAmber.getAttribute("aria-invalid"), "true");
    assert.equal(triAmber.getAttribute("aria-describedby"), "run-trichome-sum-err");
    requireEl(root, "ha-card").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle(card);
    assert.equal(root.querySelector('[data-trichome-log-form="true"]'), null);
    assert.equal(root.activeElement, triToggle);
  });

  test("guards stale action errors, closes plan editor on run switch, handles tab keyboard nav, and updates sizing on fallback", async () => {
    const { card, root, base, serviceCalls, push, rejectPendingService } = await mountHardeningCard(
      { initial_tab: "plan" },
    );

    // Phase plan editor submits via <form> Enter and closes on remote run_id change
    const planToggle = requireButton(root, '[data-phase-plan-toggle="true"]');
    planToggle.click();
    await settle(card);
    const planForm = requireForm(root, '[data-phase-plan-editor="true"]');
    planForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    assert.equal(serviceCalls.at(-1)?.service, "set_phase_plan");

    // In-flight error from Box 1 is ignored after switching growbox via setConfig (_actionGen guard)
    card.setConfig({ growbox: "Other Tent", show_header: true, initial_tab: "plan" });
    await settle(card);
    rejectPendingService(new Error("stale_box_error"));
    await settle(card);
    assert.equal(root.querySelector('[data-action-error-scope="plan"]'), null);

    // Re-open plan editor on Other Tent, then push remote run_id switch -> auto-closes editor
    requireButton(root, '[data-phase-plan-toggle="true"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-phase-plan-editor="true"]'));
    push({ ...base, growbox: "Other Tent", run_id: "run-11" });
    await settle(card);
    assert.equal(root.querySelector('[data-phase-plan-editor="true"]'), null);

    // Dismissing action error restores focus to scoped trigger
    requireButton(root, '[data-harvest-slot-pref="end_of_dark_period"]').click();
    await settle(card);
    rejectPendingService(new Error("slot_denied"));
    await settle(card);
    assert.ok(
      textOf(requireEl(root, '[data-action-error-scope="harvest"]')).includes("slot_denied"),
    );
    requireButton(root, '[data-dismiss-action-error="true"]').click();
    await settle(card);
    assert.equal(root.activeElement, requireButton(root, '[data-harvest-target-toggle="true"]'));

    // Tab keyboard navigation (ArrowRight/Home/End/modified ignore) and auto-fallback when energy disappears
    const planTabBtn = requireButton(root, '[data-run-tab="plan"]');
    planTabBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, bubbles: true }),
    );
    await settle(card);
    assert.ok(root.querySelector('[data-run-panel="plan"]'));
    planTabBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    await settle(card);
    assert.ok(root.querySelector('[data-run-panel="energy"]'));
    requireButton(root, '[data-run-tab="energy"]').dispatchEvent(
      new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
    );
    await settle(card);
    assert.ok(root.querySelector('[data-run-panel="overview"]'));

    // Opening a tab-scoped confirm bar closes cleanly when switching tabs
    requireButton(root, '[data-lifecycle-action="start_new"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-action="start_new"]'));
    requireButton(root, '[data-run-tab="energy"]').click();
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
    const overviewPanel = requireEl(root, '[data-run-panel="overview"]');
    assert.equal(root.querySelector('[role="tablist"]'), null);
    assert.equal(overviewPanel.hasAttribute("role"), false);
    assert.equal(card.getCardSize(), 3);

    // Not-found getCardSize returns compact 2
    push({ found: false, language: "en" });
    await settle(card);
    assert.equal(card.getCardSize(), 2);
  });

  test("compact mode renders read-only cockpit summary, queues targeted handoffs, and falls back to more-info when navigation is disabled", async () => {
    const navPaths: string[] = [];
    const moreInfoEntities: string[] = [];
    addTrackedWindowListener("location-changed", () => {
      navPaths.push(window.location.pathname);
    });
    addTrackedWindowListener("hass-more-info", (ev) => {
      const eid = extractMoreInfoEntityId(ev);
      if (eid) moreInfoEntities.push(eid);
    });

    const basePlan = makePhasePlan({
      total_planned_days: 95,
      active_phase_due: true,
      active_planned_days: 14,
      phase_plan_due_entity_id: "binary_sensor.flower_plan_due",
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
    });
    const baseAkf = makeAkf({
      wear_hours: 7900,
      max_hours: 8000,
      wear_pct: 98.8,
      status: "replace",
      current_multiplier: 1.0,
      canopy_rh_pct: 47,
      entity_id: "sensor.flower_akf_wear",
    });
    const base = makePayload({
      phase: "late_flower",
      phase_label: "Late Flower / Ripening",
      phase_day: 14,
      run_day: 95,
      phase_plan: basePlan,
      harvest_readiness: makeHarvestReadiness({
        current_day: 59,
        progress_pct: 92,
        latest_trichomes: {
          clear_pct: 5,
          cloudy_pct: 80,
          amber_pct: 15,
          timestamp_utc: "2026-12-19T10:00:00+00:00",
          run_day: 95,
        },
        slot_start_utc: "2026-12-19T05:30:00+00:00",
        slot_end_utc: "2026-12-19T06:00:00+00:00",
        harvest_slot_entity_id: "binary_sensor.flower_harvest_slot",
      }),
      carbon_filter: baseAkf,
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
    const loadingDeferred = createDeferred<RunOverviewPayload>();
    const loadingCard = await mountCard(KrautControlRunCard, {
      config: {
        growbox: "Flower Tent 1",
        show_header: false,
        compact: true,
        navigation_path: "/kraut-control/flower_tent_1-journal",
      },
      hass: createMockHass<RunOverviewPayload>({
        callWS: () => loadingDeferred.promise,
      }).hass,
    });
    assert.equal(loadingCard.getCardSize(), 4);
    assert.ok(requireShadowRoot(loadingCard).querySelector(".kc-skeleton"));

    const mock = createMockHass<RunOverviewPayload>({
      payload: base,
      subscribe: true,
    });
    const card = await mountCard(KrautControlRunCard, {
      config: {
        growbox: "Flower Tent 1",
        show_header: false,
        compact: true,
        navigation_path: "/kraut-control/flower_tent_1-journal",
      },
      hass: mock.hass,
    });

    const root = requireShadowRoot(card);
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

    // Compact content: clickable identity header + advisory due/slot alerts + unified teaser list
    const headBtn = requireButton(root, 'button[data-run-head-nav="true"]');
    assert.ok(root.querySelector('[data-phase-plan-due="true"]'));
    assert.ok(root.querySelector('[data-harvest-slot-alert="open"]'));
    assert.ok(root.querySelector('[data-overview-teaser="harvest"]'));
    const energyTeaser = requireButton(root, '[data-overview-teaser="energy"]');
    assert.equal(energyTeaser.querySelector(".run-teaser-watts"), null);
    const compactAkfBtn = requireButton(root, '.run-teaser-list button[data-compact-akf="true"]');
    // WAI-ARIA 1.2: never nest role="progressbar" inside <button>
    assert.equal(compactAkfBtn.querySelector('[role="progressbar"]'), null);
    assert.ok(compactAkfBtn.querySelector(".kc-drill-icon"));

    // Header, teasers, banners, and AKF row navigate to journal path with targeted handoffs
    headBtn.click();
    assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");
    requireButton(root, '[data-overview-teaser="harvest"]').click();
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
    mock.pushEvent({ ...base, journal_path: "/kraut-control/from-backend-journal" });
    await settle(card);
    requireButton(root, 'button[data-run-head-nav="true"]').click();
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
    requireButton(root, '[data-phase-plan-due="true"] button').click();
    requireButton(root, '[data-harvest-slot-alert="open"] button').click();
    requireButton(root, '.run-teaser-list button[data-compact-akf="true"]').click();
    assert.deepEqual(moreInfoEntities, [
      "binary_sensor.flower_plan_due",
      "binary_sensor.flower_harvest_slot",
      "sensor.flower_akf_wear",
    ]);

    // Drying phase without harvest/energy still counts carbon_filter in getCardSize() and uses progressbar on static AKF
    moreInfoEntities.length = 0;
    mock.pushEvent({
      ...base,
      phase: "drying",
      phase_label: "Drying (60/60)",
      harvest_readiness: null,
      energy: null,
      carbon_filter: makeAkf({ ...baseAkf, entity_id: null }),
    });
    await settle(card);
    assert.equal(root.querySelector('[data-overview-teaser="plan"]'), null);
    assert.equal(card.getCardSize(), 3);
    const staticAkf = requireEl(root, 'div.run-teaser-btn.is-static[data-compact-akf="true"]');
    assert.ok(staticAkf.querySelector('[role="progressbar"]'));

    // Static teasers when neither navigation_path nor fallback entities exist
    mock.pushEvent({
      ...base,
      phase: "early_veg",
      phase_label: "Early Veg",
      harvest_readiness: null,
      phase_plan: makePhasePlan({
        ...basePlan,
        active_phase_due: false,
        phase_plan_due_entity_id: null,
      }),
      energy: makeEnergy({ run_cost_entity_id: null, run_energy_entity_id: null }),
      entities: { status: "sensor.flower_status" },
      carbon_filter: null,
    });
    await settle(card);
    assert.ok(root.querySelector('div.run-teaser-btn.is-static[data-overview-teaser="plan"]'));
    assert.ok(root.querySelector('div.run-teaser-btn.is-static[data-overview-teaser="energy"]'));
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
    const floweringPayload = makePayload({
      phase: "late_flower",
      phase_label: "Late Flower",
      harvest_readiness: makeHarvestReadiness({
        current_day: 60,
        window_start_day: 56,
        window_end_day: 70,
        expected_harvest_day: 64,
        progress_pct: 80,
        trichome_count: 1,
        latest_trichomes: {
          clear_pct: 10,
          cloudy_pct: 75,
          amber_pct: 15,
          timestamp_utc: "2026-06-14T12:00:00+00:00",
          run_day: 82,
        },
        harvest_slot_preference: "any_time",
        slot_available: false,
        slot_open_now: false,
        drying_room_rh_pct: 58.0,
      }),
    });
    const mock = createMockHass<RunOverviewPayload>({
      payload: floweringPayload,
      subscribe: true,
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", language: "en", initial_tab: "plan" },
      hass: mock.hass,
    });
    const root = requireShadowRoot(card);
    requireButton(root, '[data-harvest-finish-btn="true"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-action="finish_drying"]'));
    requireButton(root, '[data-confirm-yes="finish_drying"]').click();
    await settle(card);
    assert.equal(mock.serviceCalls.length, 1);
    assert.deepEqual(mock.serviceCalls[0], {
      domain: "kraut_control",
      service: "finish_run",
      serviceData: { next_phase: "drying" },
      target: { entity_id: "select.flower_tent_1_growth_phase" },
    });

    // 3) Drying phase: Finish drying (Curing) inline confirm bar supports optional dry_yield_grams
    mock.pushEvent({
      ...floweringPayload,
      phase: "drying",
      phase_label: "Drying (60/60)",
      harvest_readiness: null,
    });
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-run-tab="overview"]')?.click();
    await settle(card);

    // 3a) Blank dry yield NEVER submits dry_yield_grams (never sends 0)
    requireButton(root, '[data-lifecycle-action="finish_curing"]').click();
    await settle(card);
    const yieldInput = requireInput(root, '[data-dry-yield-input="true"]');
    assert.equal(yieldInput.value, "");
    requireButton(root, '[data-confirm-yes="finish_curing"]').click();
    await settle(card);
    assert.equal(mock.serviceCalls.length, 2);
    assert.deepEqual(mock.serviceCalls[1].serviceData, { next_phase: "curing" });
    assert.equal("dry_yield_grams" in (mock.serviceCalls[1].serviceData ?? {}), false);

    // 3b) Invalid value disables confirm, cancel clears draft, valid float submits dry_yield_grams
    requireButton(root, '[data-lifecycle-action="finish_curing"]').click();
    await settle(card);
    const input2 = requireInput(root, '[data-dry-yield-input="true"]');
    input2.value = "-5";
    input2.dispatchEvent(new Event("input"));
    await settle(card);
    assert.ok(root.querySelector('[data-dry-yield-err="true"]'));
    assert.equal(requireButton(root, '[data-confirm-yes="finish_curing"]').disabled, true);
    requireButton(root, '[data-confirm-cancel="true"]').click();
    await settle(card);

    // Reopening starts clean (draft reset on cancel)
    requireButton(root, '[data-lifecycle-action="finish_curing"]').click();
    await settle(card);
    const input3 = requireInput(root, '[data-dry-yield-input="true"]');
    assert.equal(input3.value, "");
    input3.value = "135.4";
    input3.dispatchEvent(new Event("input"));
    await settle(card);
    requireButton(root, '[data-confirm-yes="finish_curing"]').click();
    await settle(card);
    assert.equal(mock.serviceCalls.length, 3);
    assert.deepEqual(mock.serviceCalls[2].serviceData, {
      next_phase: "curing",
      dry_yield_grams: 135.4,
    });
  });

  test("finish_run dry-yield DOM edge cases (0, German comma, malformed abc, 10000, 120.56), aria-busy, focus return, and non-flowering hiding", async () => {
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
    const mock = createMockHass<RunOverviewPayload>({
      payload: dryingPayload,
      subscribe: true,
    });

    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass: mock.hass,
    });
    const root = requireShadowRoot(card);

    const openFinishCuring = async (): Promise<{
      input: HTMLInputElement;
      confirmBtn: HTMLButtonElement;
    }> => {
      requireButton(root, '[data-lifecycle-action="finish_curing"]').click();
      await settle(card);
      const input = requireInput(root, "#run-dry-yield-input");
      const confirmBtn = requireButton(root, '[data-confirm-yes="finish_curing"]');
      assert.equal(input.type, "text");
      assert.equal(input.getAttribute("inputmode"), "decimal");
      assert.equal(input.getAttribute("autocomplete"), "off");
      return { input, confirmBtn };
    };

    // 1) Explicit "0" submits dry_yield_grams: 0 with full domain/service/target payload and restores focus
    {
      const { input, confirmBtn } = await openFinishCuring();
      const liveRegion = requireEl(root, '.run-confirm-yield-field .kc-live-region[role="alert"]');
      assert.equal(liveRegion.classList.contains("is-empty"), true);
      input.value = "0";
      input.dispatchEvent(new Event("input"));
      await settle(card);
      assert.equal(confirmBtn.disabled, false);
      confirmBtn.click();
      await settle(card);
      assert.equal(mock.serviceCalls.length, 1);
      assert.deepEqual(mock.serviceCalls[0], {
        domain: "kraut_control",
        service: "finish_run",
        serviceData: {
          next_phase: "curing",
          dry_yield_grams: 0,
        },
        target: {
          entity_id: "select.flower_tent_1_growth_phase",
        },
      });
      assert.equal(
        root.activeElement,
        requireButton(root, '[data-lifecycle-action="finish_curing"]'),
      );
    }

    // 2) German comma "142,5" reaches parseOptionalDryYield and submits 142.5 + German placeholder
    card.setConfig({ growbox: "Flower Tent 1", language: "de" });
    mock.pushEvent(dryingPayload);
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
      assert.deepEqual(mock.serviceCalls.at(-1)?.serviceData, {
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
      const liveRegion = requireEl(root, '.run-confirm-yield-field .kc-live-region[role="alert"]');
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
      assert.deepEqual(mock.serviceCalls.at(-1)?.serviceData, {
        next_phase: "curing",
        dry_yield_grams: 10000,
      });
    }

    // 5) "120.56" rounds to 120.6 and sets aria-busy="true" while in flight
    const inflightDeferred = createDeferred<void>();
    const pendingMock = createMockHass<RunOverviewPayload>({
      payload: dryingPayload,
      subscribe: true,
      callService: () => inflightDeferred.promise,
    });
    card.hass = pendingMock.hass;
    card.setConfig({ growbox: "Flower Tent 1", language: "en" });
    await settle(card);
    {
      const { input, confirmBtn } = await openFinishCuring();
      input.value = "120.56";
      input.dispatchEvent(new Event("input"));
      await settle(card);
      confirmBtn.click();
      await settle(card);
      assert.equal(confirmBtn.getAttribute("aria-busy"), "true");
      assert.equal(confirmBtn.disabled, true);
      inflightDeferred.resolve();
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
      harvest_readiness: makeHarvestReadiness({
        current_day: 60,
        window_start_day: 56,
        window_end_day: 70,
        expected_harvest_day: 64,
        progress_pct: 80,
        trichome_count: 1,
        latest_trichomes: null,
        harvest_slot_preference: "any_time",
        slot_available: false,
        slot_open_now: false,
      }),
    });
    pendingMock.pushEvent(hrPayload);
    await settle(card);
    requireButton(root, '[data-run-tab="plan"]').click();
    await settle(card);
    assert.equal(root.querySelector('[data-harvest-finish-btn="true"]'), null);
    pendingMock.pushEvent({ ...hrPayload, phase: "curing", phase_label: "Curing" });
    await settle(card);
    assert.equal(root.querySelector('[data-harvest-finish-btn="true"]'), null);
  });

  test("compact singular/zero journal counts, phase-plan scrollTo:'plan', _onPlanBlur guards, registry, disconnect busy reset, and shift watch key", async () => {
    const navPaths: string[] = [];
    addTrackedWindowListener("location-changed", () => {
      navPaths.push(window.location.pathname);
    });

    // 1) Compact mode: singular "1 entry · 1 photo", zero-count omission, and Phase Plan queues scrollTo: "plan"
    const planOnlyPayload = makePayload({
      entry_id: "entry_compact_1",
      phase: "early_veg",
      phase_label: "Early Veg",
      journal_path: "/kraut-control/tent-journal",
      journal_entry_count: 1,
      journal_photo_count: 1,
      harvest_readiness: null,
      phase_plan: makePhasePlan({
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
      }),
    });
    const compactMock = createMockHass<RunOverviewPayload>({
      payload: planOnlyPayload,
      subscribe: true,
    });
    const compactCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", compact: true, language: "en" },
      hass: compactMock.hass,
    });
    const cRoot = requireShadowRoot(compactCard);
    // Compact card does NOT register as a full run-card
    assert.equal(hasFullRunCard("entry_compact_1"), false);
    assert.equal(
      textOf(requireEl(cRoot, '[data-compact-journal-counts="true"]')),
      "1 entry · 1 photo",
    );
    // Separate sub-line ensures .run-days-row has no trailing dot
    assert.equal(textOf(requireEl(cRoot, ".run-days-row")).endsWith("·"), false);

    // Clicking compact Phase Plan teaser queues scrollTo: "plan"
    requireButton(cRoot, '[data-overview-teaser="plan"]').click();
    assert.equal(navPaths.at(-1), "/kraut-control/tent-journal");
    assert.deepEqual(consumeRunHandoff("entry_compact_1"), {
      entryId: "entry_compact_1",
      tab: "plan",
      scrollTo: "plan",
    });

    // Zero counts omit [data-compact-journal-counts] completely
    compactMock.pushEvent({ ...planOnlyPayload, journal_entry_count: 0, journal_photo_count: 0 });
    await settle(compactCard);
    assert.equal(cRoot.querySelector('[data-compact-journal-counts="true"]'), null);
    compactCard.remove();

    // 2) Full card: live registry, data-run-section="plan", _onPlanBlur no-op guards, setConfig compact close, disconnect busy reset
    const holdServiceDeferred = createDeferred<void>();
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
        callService: () => holdServiceDeferred.promise,
      }).hass,
    });
    const fRoot = requireShadowRoot(fullCard);
    assert.equal(hasFullRunCard("entry_full_1"), true);
    assert.ok(fRoot.querySelector('[data-run-section="plan"]'));

    // _onPlanBlur is a no-op when value is unchanged or editor is closed (no extra requestUpdate)
    requireButton(fRoot, '[data-phase-plan-toggle="true"]').click();
    await settle(fullCard);
    const vegInput = requireInput(fRoot, '[data-plan-input="early_veg"]');
    const reqSpy = vi.spyOn(fullCard, "requestUpdate");
    vegInput.dispatchEvent(new FocusEvent("blur"));
    assert.equal(reqSpy.mock.calls.length, 0);
    // Close editor and fire blur on detached/closing input -> still a no-op
    requireButton(fRoot, '[data-phase-plan-toggle="true"]').click();
    await settle(fullCard);
    reqSpy.mockClear();
    vegInput.dispatchEvent(new FocusEvent("blur"));
    assert.equal(reqSpy.mock.calls.length, 0);
    reqSpy.mockRestore();

    // Switching initial_tab closes non-cancel_shift confirms while keeping cancel_shift intact
    requireButton(fRoot, '[data-run-cancel-shift="true"]').click();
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
    requireButton(fRoot, '[data-lifecycle-action="finish_drying"]').click();
    await settle(fullCard);
    requireButton(fRoot, '[data-confirm-yes="finish_drying"]').click();
    await settle(fullCard);
    assert.equal(requireButton(fRoot, '[data-confirm-yes="finish_drying"]').disabled, true);
    fullCard.remove();
    assert.equal(hasFullRunCard("entry_full_1"), false);
    holdServiceDeferred.resolve();
    document.body.appendChild(fullCard);
    await settle(fullCard);
    assert.equal(hasFullRunCard("entry_full_1"), true);
    assert.equal(requireButton(fRoot, '[data-confirm-yes="finish_drying"]').disabled, false);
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
    const buildWatchHass = (): HomeAssistant =>
      createMockHass<RunOverviewPayload>({
        states: {
          "sensor.flower_tent_1_status": {
            state: "optimal",
            attributes: { lights_on_shift: { ...shiftAttrs } },
          },
        },
        payload: () => {
          wsCalls += 1;
          return makePayload({
            entities: { status: "sensor.flower_tent_1_status" },
          });
        },
      }).hass;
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
  });

  test("full run-card consumes AKF/harvest handoffs, scrolls matching sections, honors prefers-reduced-motion, and compact cards leave handoffs intact", async () => {
    const payload = makePayload({
      entry_id: "entry_scroll_1",
      harvest_readiness: makeHarvestReadiness(),
      phase_plan: makePhasePlan(),
    });

    // 1) Compact card does NOT consume a queued RunHandoff and ignores dispatchScrollToRun
    requestRunHandoff({ entryId: "entry_scroll_1", tab: "plan", scrollTo: "harvest" });
    const compactCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", compact: true, language: "en" },
      hass: createMockHass<RunOverviewPayload>({ payload }).hass,
    });
    const compactScrollSpy = vi.fn();
    compactCard.scrollIntoView = compactScrollSpy;
    dispatchScrollToRun("entry_scroll_1");
    assert.equal(compactScrollSpy.mock.calls.length, 0);

    // 2) Full card consumes the intact harvest handoff on mount, switches to Plan, and scrolls [data-run-section="harvest"]
    const scrollCalls: Array<{ target: Element; options: unknown }> = [];
    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
      this: Element,
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      scrollCalls.push({ target: this, options: arg });
    });
    const mock = createMockHass<RunOverviewPayload>({
      payload,
      subscribe: true,
    });
    const fullCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass: mock.hass,
    });
    assert.equal(consumeRunHandoff("entry_scroll_1"), null);
    assert.ok(requireShadowRoot(fullCard).querySelector('[data-run-panel="plan"]'));
    assert.equal(scrollCalls.length, 1);
    assert.equal(scrollCalls[0].target.getAttribute("data-run-section"), "harvest");
    assert.deepEqual(scrollCalls[0].options, { behavior: "smooth", block: "center" });

    // 3) Queued AKF handoff switches tab to "overview", closes tab-scoped confirm, and scrolls [data-run-section="akf"]
    requireButton(requireShadowRoot(fullCard), '[data-harvest-finish-btn="true"]').click();
    await settle(fullCard);
    assert.ok(requireShadowRoot(fullCard).querySelector('[data-confirm-action="finish_drying"]'));

    scrollCalls.length = 0;
    requestRunHandoff({ entryId: "entry_scroll_1", tab: "overview", scrollTo: "akf" });
    mock.pushEvent({ ...payload, run_day: 86 });
    await settle(fullCard);
    assert.ok(requireShadowRoot(fullCard).querySelector('[data-run-panel="overview"]'));
    assert.equal(
      requireShadowRoot(fullCard).querySelector('[data-confirm-action="finish_drying"]'),
      null,
    );
    assert.equal(scrollCalls.length, 1);
    assert.equal(scrollCalls[0].target.getAttribute("data-run-section"), "akf");
    assert.deepEqual(scrollCalls[0].options, { behavior: "smooth", block: "center" });

    // 4) dispatchScrollToRun scrolls matching full card, ignores mismatch, and honors prefers-reduced-motion
    scrollCalls.length = 0;
    dispatchScrollToRun("other_entry");
    assert.equal(scrollCalls.length, 0);

    dispatchScrollToRun("entry_scroll_1");
    assert.equal(scrollCalls.length, 1);
    assert.ok(scrollCalls[0].target === fullCard);
    assert.deepEqual(scrollCalls[0].options, { behavior: "smooth", block: "start" });

    // 5) Cold-start same-tab handoff ({ tab: "overview", scrollTo: "akf" }) awaits the payload render
    //    even after the loading skeleton already settled and no tab switch occurs
    scrollCalls.length = 0;
    const coldDeferred = createDeferred<RunOverviewPayload>();
    const coldHass: HomeAssistant = {
      language: "en",
      callWS: <T>() => coldDeferred.promise as Promise<T>,
    };
    requestRunHandoff({ entryId: "entry_cold_akf", tab: "overview", scrollTo: "akf" });
    const coldCard = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", language: "en" },
      hass: coldHass,
    });
    assert.ok(
      requireShadowRoot(coldCard).querySelector(".kc-skeleton"),
      "Expected loading skeleton to finish rendering before payload arrives",
    );
    assert.equal(coldCard.isUpdatePending, false);
    assert.equal(scrollCalls.length, 0);

    coldDeferred.resolve(makePayload({ entry_id: "entry_cold_akf" }));
    await settle(coldCard);
    assert.equal(consumeRunHandoff("entry_cold_akf"), null);
    assert.equal(scrollCalls.length, 1);
    assert.equal(scrollCalls[0].target.getAttribute("data-run-section"), "akf");
    assert.deepEqual(scrollCalls[0].options, { behavior: "smooth", block: "center" });

    const origMatchMedia = window.matchMedia;
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })),
    );
    try {
      scrollCalls.length = 0;
      dispatchScrollToRun("entry_scroll_1");
      assert.equal(scrollCalls.length, 1);
      assert.ok(scrollCalls[0].target === fullCard);
      assert.deepEqual(scrollCalls[0].options, { behavior: "auto", block: "start" });
    } finally {
      window.matchMedia = origMatchMedia;
      scrollSpy.mockRestore();
    }
  });

  test("energy tariff edit handoff enforces admin gating, sanitizes unsafe settings_path, and exposes card metadata", async () => {
    const navPaths: string[] = [];
    addTrackedWindowListener("location-changed", () => {
      navPaths.push(window.location.pathname);
    });

    // Metadata helpers
    const stubConfig = KrautControlRunCard.getStubConfig();
    assert.equal(stubConfig.type, "custom:kraut-control-run-card");
    assert.equal(stubConfig.show_header, true);
    assert.equal(stubConfig.initial_tab, "overview");
    const configForm = KrautControlRunCard.getConfigForm();
    assert.ok(Array.isArray(configForm.schema));

    const payload = makePayload({
      entry_id: "entry_tariff_1",
      settings_path: "/kraut-control/settings",
    });

    // Admin user with safe settings_path gets [data-action="edit-tariff"] and queues Settings Hub handoff
    const adminMock = createMockHass<RunOverviewPayload>({
      payload,
      subscribe: true,
      user: { is_admin: true },
    });
    const card = await mountCard(KrautControlRunCard, {
      config: { growbox: "Flower Tent 1", language: "en", initial_tab: "energy" },
      hass: adminMock.hass,
    });
    assert.equal(card.getGridOptions().columns, "full");
    assert.equal(card.getGridOptions().rows, "auto");
    const root = requireShadowRoot(card);
    const editTariffBtn = requireButton(root, '[data-action="edit-tariff"]');
    assert.ok(textOf(editTariffBtn).includes("0.3245"));
    // Run cost tile omits duplicate tariff subtitle when edit-tariff button is shown
    assert.equal(root.querySelector('[data-kpi="run_cost"] .run-kpi-sub'), null);

    editTariffBtn.click();
    assert.equal(navPaths.at(-1), "/kraut-control/settings");
    assert.deepEqual(consumeSettingsHandoff(), {
      scopeId: "entry_tariff_1",
      groupKey: "auxiliary_safety",
      rowKey: "electricity_price_per_kwh",
    });

    // Non-admin user hides [data-action="edit-tariff"] and keeps tariff hint on run_cost tile
    card.hass = createMockHass<RunOverviewPayload>({
      payload,
      subscribe: true,
      user: { is_admin: false },
    }).hass;
    await settle(card);
    assert.equal(root.querySelector('[data-action="edit-tariff"]'), null);
    assert.ok(textOf(requireEl(root, '[data-kpi="run_cost"] .run-kpi-sub')).includes("0.3245"));

    // Unsafe settings_path schemes and protocol-relative URLs are rejected
    for (const unsafePath of ["javascript:alert(1)", "//evil.example/settings", "/ok\npath"]) {
      const unsafeMock = createMockHass<RunOverviewPayload>({
        payload: { ...payload, settings_path: unsafePath },
        subscribe: true,
        user: { is_admin: true },
      });
      card.hass = unsafeMock.hass;
      await settle(card);
      assert.equal(root.querySelector('[data-action="edit-tariff"]'), null);
    }
  });
});
