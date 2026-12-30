import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import {
  collectActiveAlerts,
  formatLungRoomSummary,
  hasTelemetryContent,
  mergeTelemetryCarbonFilterAlert,
  normalizeContextLinks,
  resolveActionHintTarget,
  resolveActuatorChipLabel,
  resolveActuatorChipStatusIcon,
  resolveActuatorChipStatusTag,
  resolveActuatorChipTone,
  resolveActuatorChipTooltip,
  resolveLungRoomFeasibilityHint,
  resolveStabilityIcon,
  resolveStabilityTooltip,
  resolveStatusStabilityPresentation,
  resolveTelemetryAlerts,
  shouldShowResumeAction,
} from "../src/cards/status/helpers.ts";
import { KrautControlStatusCard, type StatusCardConfig } from "../src/cards/status/status-card.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import {
  consumeRunHandoff,
  consumeSettingsHandoff,
  readLastActiveGrowbox,
} from "../src/shared/nav_handoff.ts";
import {
  formatPriorityBadge,
  resolveStatusPresentation,
  type StatusPresentation,
} from "../src/shared/status.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeStatusActuatorChip, makeStatusTelemetryPayload } from "./fixtures/payloads.ts";

// ---------------------------------------------------------------------------
// Local DOM, event, and deferred helpers with strict afterEach cleanup
// ---------------------------------------------------------------------------

const activeWindowCleanups: Array<() => void> = [];

function listenWindow(type: string, handler: EventListener): void {
  window.addEventListener(type, handler);
  activeWindowCleanups.push(() => {
    window.removeEventListener(type, handler);
  });
}

function captureWindowEvents(): {
  notifications: string[];
  moreInfoEntities: string[];
  navPaths: string[];
} {
  const notifications: string[] = [];
  const moreInfoEntities: string[] = [];
  const navPaths: string[] = [];
  listenWindow("hass-notification", (ev) => {
    notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
  });
  listenWindow("hass-more-info", (ev) => {
    moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  });
  listenWindow("location-changed", () => {
    navPaths.push(window.location.pathname);
  });
  return { notifications, moreInfoEntities, navPaths };
}

function getShadowRoot(el: Element): ShadowRoot {
  assert.ok(el.shadowRoot, `expected shadowRoot on <${el.tagName.toLowerCase()}>`);
  return el.shadowRoot;
}

function requireEl<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  assert.ok(el, `expected element matching "${selector}"`);
  return el;
}

function getText(node: Node): string {
  return node.textContent ?? "";
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  assert.ok(resolveFn && rejectFn, "Promise executor must run synchronously");
  return { promise, resolve: resolveFn, reject: rejectFn };
}

function makeTransportlessHass(
  states: NonNullable<HomeAssistant["states"]>,
  language = "en",
): HomeAssistant {
  return {
    locale: { language },
    states,
  } as Omit<HomeAssistant, "callWS" | "callService"> as HomeAssistant;
}

type UpdateableElement = HTMLElement & { updateComplete?: Promise<boolean> };

afterEach(() => {
  while (activeWindowCleanups.length > 0) {
    activeWindowCleanups.pop()?.();
  }
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.restoreAllMocks();
  dismissFallbackToast();
});

// ---------------------------------------------------------------------------
// Core helpers & presentation tests
// ---------------------------------------------------------------------------

test("status card helpers map every ControllerStatus and LungRoomStatus tone/icon, priority badge, and resume visibility", () => {
  const expectedPresentations: Record<string, StatusPresentation> = {
    optimal: { tone: "green", icon: "mdi:check-circle-outline" },
    idle: { tone: "green", icon: "mdi:check-circle-outline" },
    cooling_passive: { tone: "blue", icon: "mdi:fan" },
    ventilation_boost: { tone: "blue", icon: "mdi:fan" },
    cooling_active: { tone: "blue", icon: "mdi:snowflake" },
    cooling: { tone: "blue", icon: "mdi:snowflake" },
    heating: { tone: "blue", icon: "mdi:fire" },
    humidifying: { tone: "blue", icon: "mdi:water-plus" },
    dehumidifying: { tone: "blue", icon: "mdi:water-minus" },
    pre_dark_purge: { tone: "blue", icon: "mdi:weather-sunset-down" },
    ventilation_throttled: { tone: "amber", icon: "mdi:fan-minus" },
    mold_guard: { tone: "orange", icon: "mdi:water-alert-outline" },
    out_of_range: { tone: "amber", icon: "mdi:alert-outline" },
    paused_door_open: { tone: "amber", icon: "mdi:door-open" },
    paused_window_open: { tone: "amber", icon: "mdi:window-open-variant" },
    paused_maintenance: { tone: "amber", icon: "mdi:pause-circle-outline" },
    inspection_light: { tone: "amber", icon: "mdi:flashlight" },
    manual_override: { tone: "orange", icon: "mdi:hand-back-left-outline" },
    emergency_leak_lockout: { tone: "red", icon: "mdi:water-alert" },
    emergency_thermal_cutoff: { tone: "red", icon: "mdi:thermometer-alert" },
    fault_empty_tank: { tone: "red", icon: "mdi:cup-off-outline" },
    advisor_observing: { tone: "cyan", icon: "mdi:eye-outline" },
    standby: { tone: "grey", icon: "mdi:power-standby" },
    unknown: { tone: "grey", icon: "mdi:power-standby" },
    unavailable: { tone: "grey", icon: "mdi:power-standby" },
  };
  for (const [state, expected] of Object.entries(expectedPresentations)) {
    assert.deepEqual(resolveStatusPresentation(state), expected, `mismatch for ${state}`);
  }
  const fallback: StatusPresentation = { tone: "grey", icon: "mdi:power-standby" };
  assert.deepEqual(resolveStatusPresentation(null), fallback);
  assert.deepEqual(resolveStatusPresentation(undefined), fallback);
  assert.deepEqual(resolveStatusPresentation("future_mode"), fallback);

  assert.equal(formatPriorityBadge("P0_SAFETY"), "P0");
  assert.equal(formatPriorityBadge("P1_MOLD_GUARD"), "P1");
  assert.equal(formatPriorityBadge("P2_CLIMATE"), "P2");
  assert.equal(formatPriorityBadge("P3_OPTIMIZATION"), "P3");
  assert.equal(formatPriorityBadge("P4_CONVENIENCE"), "P4");
  assert.equal(formatPriorityBadge(""), null);
  assert.equal(formatPriorityBadge("   "), null);
  assert.equal(formatPriorityBadge(null), null);
  assert.equal(formatPriorityBadge(undefined), null);
  assert.equal(formatPriorityBadge(42), null);
  assert.equal(formatPriorityBadge("P9_INVALID"), null);
  assert.equal(formatPriorityBadge("UNKNOWN"), null);

  assert.equal(
    shouldShowResumeAction({ state: "optimal", attributes: {} }, "button.t_resume"),
    false,
  );
  assert.equal(shouldShowResumeAction({ state: "optimal" }, "button.t_resume"), false);
  assert.equal(shouldShowResumeAction(undefined, "button.t_resume"), false);
  assert.equal(
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, "button.t_resume"),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { maintenance_pause_active: true } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { inspection_light_active: true } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { manual_override_active: true } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { excluded_actuators_count: 2 } },
      "button.t_resume",
    ),
    true,
  );
  assert.equal(
    shouldShowResumeAction(
      { state: "optimal", attributes: { excluded_actuators_count: "bad" } },
      "button.t_resume",
    ),
    false,
  );
  assert.equal(
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, null),
    false,
  );
});

// ---------------------------------------------------------------------------
// Tier-2 primary status surface, priority badge, Resume Autopilot & locales
// ---------------------------------------------------------------------------

test("Lit Status card renders multi-line reason, priority tooltip, Resume Autopilot button, and more-info", async () => {
  const { notifications, moreInfoEntities } = captureWindowEvents();
  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.growbox_andi_controller_status",
      resume_entity: "button.growbox_andi_resume_autopilot",
    },
    settle: false,
  });

  const mock = createMockHass({
    language: "de",
    states: {
      "sensor.growbox_andi_controller_status": {
        state: "out_of_range",
        attributes: {
          status_reason: "Zu trocken · kein Befeuchter aktiv",
          active_priority: "P2_CLIMATE",
          excluded_actuators_count: 1,
          excluded_actuator_names: ["Steckdose Umluft"],
        },
      },
    },
    payload: {},
  });
  el.hass = mock.hass;
  await settle(el);

  const root = getShadowRoot(el);
  assert.ok(root.querySelector("ha-card.tone-amber.state-tone-amber"));
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Außerhalb des Zielbands");
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    "Zu trocken · kein Befeuchter aktiv",
  );
  assert.equal(requireEl(root, ".st-primary-btn").getAttribute("aria-describedby"), "st-reason");

  const p2Badge = requireEl<UpdateableElement>(root, "kc-priority-badge");
  await settle(p2Badge);
  const p2Root = getShadowRoot(p2Badge);
  assert.ok(getText(p2Root).includes("P2"));
  assert.ok(getText(requireEl(root, "[data-paused-count]")).includes("1 pausiert"));
  requireEl(p2Root, "kc-tooltip");
  // P2 must describe equipment & filter protection (not climate/VPD)
  assert.ok(
    getText(p2Root).includes("Geräte-"),
    "P2 tooltip must reflect equipment & filter protection",
  );

  requireEl<HTMLButtonElement>(root, ".st-primary-btn").click();
  assert.deepEqual(moreInfoEntities, ["sensor.growbox_andi_controller_status"]);

  requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').click();
  await settle(el);
  assert.equal(mock.serviceCalls.length, 1);
  assert.equal(mock.serviceCalls[0].domain, "button");
  assert.equal(mock.serviceCalls[0].service, "press");
  assert.deepEqual(mock.serviceCalls[0].serviceData, {
    entity_id: "button.growbox_andi_resume_autopilot",
  });
  assert.deepEqual(notifications, ["Autopilot fortgesetzt"]);

  // Unrelated entity updates must NOT re-render the status card
  let updates = 0;
  const origUpdate = el.requestUpdate.bind(el);
  el.requestUpdate = (...args: Parameters<typeof origUpdate>) => {
    updates += 1;
    return origUpdate(...args);
  };
  el.hass = {
    ...mock.hass,
    states: { ...mock.hass.states, "sensor.other": { state: "42" } },
  };
  await settle(el);
  assert.equal(updates, 0);

  el.hass = {
    ...mock.hass,
    states: {
      "sensor.growbox_andi_controller_status": {
        state: "manual_override",
        attributes: {
          manual_override_names: ["Steckdose Growlight"],
          active_priority: "P3_OPTIMIZATION",
        },
      },
    },
  };
  await settle(el);
  assert.ok(root.querySelector("ha-card.tone-orange.state-tone-orange"));
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Manuelle Übersteuerung");
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    "Manuelle Haltezeit: Steckdose Growlight",
  );
  const p3Badge = requireEl<UpdateableElement>(root, "kc-priority-badge");
  await settle(p3Badge);
  assert.ok(getText(getShadowRoot(p3Badge)).includes("P3"));

  // Failed resume extracts message from plain HA error objects (no "[object Object]")
  el.hass = createMockHass({
    language: "de",
    states: {
      "sensor.growbox_andi_controller_status": {
        state: "paused_maintenance",
        attributes: { status_reason: "Wartungspause aktiv" },
      },
    },
    payload: {},
    callService: async () => {
      throw { code: "unknown_error", message: "Service unavailable" };
    },
  }).hass;
  await settle(el);
  requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').click();
  await settle(el);
  const alertBox = requireEl(root, ".kc-alert.is-error");
  assert.ok(getText(alertBox).includes(STATUS_CARD_I18N.de.resume_error));
  assert.ok(getText(alertBox).includes("Service unavailable"));
  assert.ok(!getText(alertBox).includes("[object Object]"));
  requireEl<HTMLButtonElement>(alertBox, ".kc-alert-dismiss").click();
  await settle(el);
  assert.equal(root.querySelector(".kc-alert.is-error"), null);
});

test("Status card waiting state, sizing, hass getter/setter, aria-label fallback, and locales", async () => {
  const { moreInfoEntities } = captureWindowEvents();
  const el = await mountCard(KrautControlStatusCard, { settle: false });

  assert.equal(el.getCardSize(), 2);
  assert.equal(el.hass, null);

  el.setConfig(undefined as unknown as StatusCardConfig);
  await settle(el);
  const root = getShadowRoot(el);
  assert.ok(root.querySelector("ha-card.tone-grey.is-chrome-state"));
  assert.ok(getText(root).includes("Waiting for KrautControl status…"));

  const waitHass = createMockHass({ language: "de", states: {}, payload: {} }).hass;
  el.setConfig({ entity: "sensor.missing_status" });
  el.hass = waitHass;
  assert.equal(el.hass, waitHass);
  await settle(el);
  assert.ok(getText(root).includes("Warten auf KrautControl-Status…"));

  el.setConfig({
    entity: "sensor.tent_status",
    name: "Flower Tent Controller",
    language: "en",
  });
  el.hass = createMockHass({
    language: "en",
    states: {
      "sensor.tent_status": {
        state: "cooling_active",
        attributes: {
          status_reason: "Exhaust ramping up",
          active_priority: "P2_CLIMATE",
        },
      },
    },
    payload: {},
  }).hass;
  await settle(el);

  assert.ok(root.querySelector("ha-card.tone-blue.state-tone-blue"));
  const primaryBtn = requireEl<HTMLButtonElement>(root, ".st-primary-btn");
  assert.equal(primaryBtn.getAttribute("aria-label"), "Flower Tent Controller: Cooling (active)");
  primaryBtn.click();
  assert.deepEqual(moreInfoEntities, ["sensor.tent_status"]);

  // Without config.name, aria-label falls back to localized headingFallback
  el.setConfig({ entity: "sensor.tent_status", language: "en" });
  await settle(el);
  assert.equal(
    requireEl(root, ".st-primary-btn").getAttribute("aria-label"),
    "Controller status: Cooling (active)",
  );

  el.hass = null;
  assert.equal(el.hass, null);
  await settle(el);
  assert.ok(root.querySelector(".kc-empty-state"));
});

test("Status card handles advisor_observing, manual_override, unavailable/unknown, optimal, and formatEntityState", async () => {
  const el = await mountCard(KrautControlStatusCard, {
    config: { entity: "sensor.tent_status", language: "en" },
    settle: false,
  });
  const buildHass = (
    stateObj: { state: string; attributes?: Record<string, unknown> },
    formatEntityState?: HomeAssistant["formatEntityState"],
  ): HomeAssistant =>
    createMockHass({
      states: { "sensor.tent_status": stateObj },
      payload: {},
      formatEntityState,
    }).hass;

  const root = getShadowRoot(el);

  // advisor_recommendation takes precedence over status_reason
  el.hass = buildHass({
    state: "advisor_observing",
    attributes: {
      advisor_recommendation: "Consider increasing exhaust minimum to 25%",
      status_reason: "Ignored while recommendation present",
    },
  });
  await settle(el);
  assert.ok(root.querySelector("ha-card.tone-cyan.state-tone-cyan"));
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Advisor observing");
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    "Consider increasing exhaust minimum to 25%",
  );

  // advisor_observing with blank recommendation falls through to status_reason
  el.hass = buildHass({
    state: "advisor_observing",
    attributes: {
      advisor_recommendation: "   ",
      status_reason: "Monitoring room baseline",
    },
  });
  await settle(el);
  assert.equal(requireEl(root, ".st-reason").textContent?.trim(), "Monitoring room baseline");

  el.hass = buildHass({
    state: "manual_override",
    attributes: { manual_override_names: ["Exhaust Fan", "Humidifier"] },
  });
  await settle(el);
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    "Manual hold: Exhaust Fan, Humidifier",
  );

  // manual_override without override names falls back to status_reason
  el.hass = buildHass({
    state: "manual_override",
    attributes: { manual_override_names: [], status_reason: "Manual switch toggle" },
  });
  await settle(el);
  assert.equal(requireEl(root, ".st-reason").textContent?.trim(), "Manual switch toggle");

  // unavailable & unknown without status_reason show honest detail subtitle (no duplicate title)
  el.hass = buildHass({ state: "unavailable" });
  await settle(el);
  assert.ok(root.querySelector("ha-card.tone-grey"));
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Unavailable");
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    "Waiting for KrautControl integration data.",
  );

  el.hass = buildHass({ state: "unknown", attributes: {} });
  await settle(el);
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Unknown");
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    "Waiting for KrautControl integration data.",
  );

  // optimal without attributes omits subtitle, aria-describedby, priority badge, chip, and resume button
  el.hass = buildHass({ state: "optimal" });
  await settle(el);
  assert.ok(root.querySelector("ha-card.tone-green"));
  assert.equal(requireEl(root, ".st-primary-btn").getAttribute("aria-describedby"), null);
  assert.equal(root.querySelector(".st-reason"), null);
  assert.equal(root.querySelector("kc-priority-badge"), null);
  assert.equal(root.querySelector("[data-paused-count]"), null);
  assert.equal(root.querySelector(".st-resume-btn"), null);

  // formatEntityState returning distinct formatted label is used
  el.hass = buildHass(
    { state: "heating", attributes: { status_reason: "Warming up" } },
    () => "Actively Heating Tent",
  );
  await settle(el);
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Actively Heating Tent");

  // formatEntityState returning raw state falls back to bilingual map
  el.hass = buildHass({ state: "cooling_passive" }, (st) => st.state);
  await settle(el);
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Cooling (passive exhaust)");

  // formatEntityState throwing falls back to bilingual map
  el.hass = buildHass({ state: "dehumidifying" }, () => {
    throw new Error("formatter unavailable");
  });
  await settle(el);
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Dehumidifying");

  // Unknown custom state not in locale map falls back to raw state string
  el.hass = buildHass({
    state: "custom_future_state",
    attributes: { excluded_actuators_count: 1, excluded_actuator_names: "not-an-array" },
  });
  await settle(el);
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "custom_future_state");
  // Non-array excluded_actuator_names renders paused chip without tooltip
  requireEl(root, "[data-paused-count]");
  assert.equal(root.querySelector("[data-paused-count] kc-tooltip"), null);
});

test("Status card Resume button supports callWS fallback, busy-guard, aria-busy, and missing service transport", async () => {
  const { notifications } = captureWindowEvents();
  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "en",
    },
    settle: false,
  });
  const root = getShadowRoot(el);

  // 1. callWS fallback when callService is absent
  const wsMock = createMockHass({
    language: "en",
    states: {
      "sensor.tent_status": {
        state: "paused_door_open",
        attributes: { status_reason: "Door open" },
      },
    },
    payload: {},
    callService: null,
  });
  el.hass = wsMock.hass;
  await settle(el);
  requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').click();
  await settle(el);
  assert.equal(wsMock.wsCalls.length, 1);
  assert.deepEqual(wsMock.wsCalls[0], {
    type: "call_service",
    domain: "button",
    service: "press",
    service_data: { entity_id: "button.tent_resume" },
  });
  assert.deepEqual(notifications, ["Autopilot resumed"]);

  // 2. Busy-guard sets aria-busy and ignores double click while in-flight
  const serviceGate = createDeferred<void>();
  let serviceCount = 0;
  el.hass = createMockHass({
    language: "en",
    states: {
      "sensor.tent_status": {
        state: "inspection_light",
        attributes: { status_reason: "Inspection active" },
      },
    },
    payload: {},
    callService: () => {
      serviceCount += 1;
      return serviceGate.promise;
    },
  }).hass;
  await settle(el);
  const btn = requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]');
  btn.click();
  await settle(el);
  assert.equal(btn.disabled, true);
  assert.equal(btn.getAttribute("aria-busy"), "true");
  // Programmatically dispatch click event even while disabled to exercise _busy guard
  btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  assert.equal(serviceCount, 1);
  serviceGate.resolve();
  await settle(el);
  assert.equal(btn.disabled, false);
  assert.equal(btn.getAttribute("aria-busy"), null);

  // 3. Neither callService nor callWS present surfaces an explicit error instead of succeeding silently
  el.hass = makeTransportlessHass({
    "sensor.tent_status": { state: "paused_window_open", attributes: {} },
  });
  await settle(el);
  requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').click();
  await settle(el);
  const transportErr = requireEl(root, ".kc-alert.is-error");
  assert.ok(getText(transportErr).includes("service transport unavailable"));
});

// ---------------------------------------------------------------------------
// WS auto-hydration, cooldowns, stale-sequence guards & disconnect safety
// ---------------------------------------------------------------------------

test("Status card auto-hydrates entity via WS with retry cooldown, not-found copy, error recovery, and stale-seq guard", async () => {
  const el = await mountCard(KrautControlStatusCard, { settle: false });
  const root = getShadowRoot(el);

  let fakeNow = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

  // 1. Missing callWS returns early without error
  el.setConfig({ growbox: "Tent A" });
  el.hass = makeTransportlessHass({});
  await settle(el);
  requireEl(root, ".kc-empty-state");

  // 2. setConfig after hass triggers hydration with growbox and resolves entity
  const hydrateMock = createMockHass({
    language: "en",
    states: {
      "sensor.tent_a_status": {
        state: "optimal",
        attributes: { status_reason: "All climate targets met", active_priority: "P3" },
      },
    },
    payload: {
      found: true,
      status_entity_id: "sensor.tent_a_status",
    } satisfies Partial<PhaseTipPayload>,
  });
  el.hass = hydrateMock.hass;
  el.setConfig({ growbox: "Tent A" });
  await settle(el);
  assert.ok(
    hydrateMock.wsCalls.some((m) => m.type === "kraut_control/phase_tip" && m.growbox === "Tent A"),
  );
  assert.ok(root.querySelector("ha-card.tone-green"));
  assert.equal(requireEl(root, ".st-reason").textContent?.trim(), "All climate targets met");

  // 3. Not-found renders empty_growbox copy and sets 15s cooldown; language change bypasses cooldown
  let notFoundCalls = 0;
  const buildNotFoundHass = (lang: string): HomeAssistant =>
    createMockHass({
      locale: { language: lang },
      states: {
        "sensor.hydrated_after_retry": {
          state: "standby",
          attributes: { status_reason: "Idle" },
        },
      },
      callWS: async (msg) => {
        notFoundCalls += 1;
        assert.equal(msg.growbox, undefined);
        if (notFoundCalls <= 2) {
          return { found: false } satisfies Partial<PhaseTipPayload>;
        }
        return {
          found: true,
          status_entity_id: "sensor.hydrated_after_retry",
        } satisfies Partial<PhaseTipPayload>;
      },
    }).hass;

  el.hass = null;
  el.setConfig({});
  el.hass = buildNotFoundHass("en");
  await settle(el);
  assert.equal(notFoundCalls, 1);
  assert.ok(
    getText(requireEl(root, ".kc-empty-state")).includes(STATUS_CARD_I18N.en.empty_growbox),
  );

  // Same key during cooldown -> skipped
  el.hass = buildNotFoundHass("en");
  await settle(el);
  assert.equal(notFoundCalls, 1);

  // Language changes -> attemptKey changes -> re-fetches immediately and shows German not-found copy
  el.hass = buildNotFoundHass("de");
  await settle(el);
  assert.equal(notFoundCalls, 2);
  assert.ok(
    getText(requireEl(root, ".kc-empty-state")).includes(STATUS_CARD_I18N.de.empty_growbox),
  );

  // Advance clock past 15s cooldown -> retries and resolves entity
  fakeNow += 16_000;
  el.hass = buildNotFoundHass("de");
  await settle(el);
  assert.equal(notFoundCalls, 3);
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Standby");

  // 4. Error in _hydrateEntity sets cooldown and recovers via Retry button
  let errCalls = 0;
  const buildErrHass = (): HomeAssistant =>
    createMockHass({
      states: { "sensor.recovered": { state: "heating", attributes: {} } },
      callWS: async () => {
        errCalls += 1;
        if (errCalls === 1) {
          throw new Error("ws disconnected");
        }
        return {
          found: true,
          status_entity_id: "sensor.recovered",
        } satisfies Partial<PhaseTipPayload>;
      },
    }).hass;
  el.hass = null;
  el.setConfig({ growbox: "Retry Tent" });
  el.hass = buildErrHass();
  await settle(el);
  assert.equal(errCalls, 1);
  assert.ok(root.querySelector("ha-card.is-chrome-state"));
  const errBox = requireEl(root, ".kc-error-box");
  assert.ok(getText(errBox).includes(STATUS_CARD_I18N.en.hydrate_error));
  assert.ok(getText(errBox).includes("ws disconnected"));
  el.hass = buildErrHass();
  await settle(el);
  assert.equal(errCalls, 1);
  // Explicit Retry button resets cooldown immediately and recovers
  requireEl<HTMLButtonElement>(root, '[data-action="retry-hydrate"]').click();
  await settle(el);
  assert.equal(errCalls, 2);
  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Heating");

  // 5. Stale sequence guard on both resolve and reject
  const gates: Array<Deferred<PhaseTipPayload>> = [];
  const deferredHass = createMockHass({
    language: "en",
    states: {
      "sensor.stale": { state: "fault_empty_tank", attributes: {} },
      "sensor.fresh": { state: "optimal", attributes: { status_reason: "Fresh tent" } },
    },
    callWS: () => {
      const d = createDeferred<PhaseTipPayload>();
      gates.push(d);
      return d.promise;
    },
  }).hass;

  el.hass = null;
  el.setConfig({ growbox: "Stale 1" });
  el.hass = deferredHass;
  await settle(el);
  // While hydrating, card shows pulsing skeleton loader with aria-busy
  assert.ok(root.querySelector('ha-card[aria-busy="true"]'));
  requireEl(root, ".st-skel-wrap");
  // Assigning hass again while _hydrating is true must not spawn another WS call
  el.hass = deferredHass;
  assert.equal(gates.length, 1);

  // Interrupt with a new config -> seq increments
  el.setConfig({ growbox: "Stale 2" });
  assert.equal(gates.length, 2);

  // Stale #1 resolves -> ignored
  gates[0].resolve({
    found: true,
    language: "en",
    heading: "",
    status_entity_id: "sensor.stale",
  });
  await settle(el);
  requireEl(root, ".st-skel-wrap");

  // Interrupt again -> seq increments, then stale #2 rejects -> ignored
  el.setConfig({ growbox: "Fresh 3" });
  assert.equal(gates.length, 3);
  gates[1].reject(new Error("stale failure"));
  await settle(el);
  requireEl(root, ".st-skel-wrap");

  // Fresh #3 resolves -> applied
  gates[2].resolve({
    found: true,
    language: "en",
    heading: "",
    status_entity_id: "sensor.fresh",
  });
  await settle(el);
  assert.equal(requireEl(root, ".st-reason").textContent?.trim(), "Fresh tent");
});

test("Status card keeps tooltip outside button, updates excluded_actuator_names title, localizes Dismiss, and cancels hydration on disconnect", async () => {
  const { moreInfoEntities } = captureWindowEvents();
  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "de",
    },
    settle: false,
  });

  const buildHass = (excludedNames: string[]): HomeAssistant =>
    createMockHass({
      language: "de",
      states: {
        "sensor.tent_status": {
          state: "paused_maintenance",
          attributes: {
            status_reason: "Wartungspause aktiv",
            active_priority: "P2_CLIMATE",
            excluded_actuators_count: 1,
            excluded_actuator_names: excludedNames,
          },
        },
      },
      payload: {},
      callService: async () => {
        throw new Error("Resume blocked");
      },
    }).hass;

  el.hass = buildHass(["Umluft 1"]);
  await settle(el);

  const root = getShadowRoot(el);
  const primaryBtn = requireEl(root, ".st-primary-btn");
  const badge = requireEl<UpdateableElement>(root, "kc-priority-badge");
  await settle(badge);
  const tip = requireEl(getShadowRoot(badge), "kc-tooltip");
  assert.equal(
    primaryBtn.contains(badge),
    false,
    "kc-priority-badge must not be nested inside primary button",
  );

  // Pressing Enter or Space on the tooltip trigger must NOT open hass-more-info
  const tipBtn = requireEl<HTMLButtonElement>(getShadowRoot(tip), "button.kc-tip-btn");
  tipBtn.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }),
  );
  tipBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
  assert.equal(moreInfoEntities.length, 0);

  // Changing excluded_actuator_names with same count updates paused-devices tooltip text
  const getPausedTipText = (): string => {
    const pTip = requireEl<HTMLElement & { text?: string }>(root, "[data-paused-count] kc-tooltip");
    return String(pTip.getAttribute("text") || pTip.text || "");
  };
  assert.equal(getPausedTipText(), "Umluft 1");
  el.hass = buildHass(["Abluft 2"]);
  await settle(el);
  assert.equal(getPausedTipText(), "Abluft 2");

  requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').click();
  await settle(el);
  assert.equal(requireEl(root, ".kc-alert-dismiss").getAttribute("aria-label"), "Schließen");

  // Disconnecting mid-hydration invalidates pending WS response
  const hydrateGate = createDeferred<PhaseTipPayload>();
  const discEl = await mountCard(KrautControlStatusCard, {
    config: { growbox: "Disc Tent" },
    hass: createMockHass({
      language: "en",
      states: { "sensor.disc_status": { state: "optimal", attributes: {} } },
      callWS: () => hydrateGate.promise,
    }).hass,
    settle: false,
  });
  discEl.remove();
  hydrateGate.resolve({
    found: true,
    language: "en",
    heading: "",
    status_entity_id: "sensor.disc_status",
  });
  await settle(discEl);
  requireEl(getShadowRoot(discEl), ".kc-empty-state");
});

// ---------------------------------------------------------------------------
// Tier-1 alerts, Tier-3 timers, conflicts, limits, action hints & handoffs
// ---------------------------------------------------------------------------

describe("Status card Tier-1 alerts, Tier-3 timers, conflicts, limits, and action hints", () => {
  test("renders sorted Tier-1 alerts, handles more-info and SPA navigation, ticks maintenance/manual-hold/inspection timers, and clears cleanly", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));

    const { moreInfoEntities, navPaths } = captureWindowEvents();
    const el = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.tent_status",
        resume_entity: "button.tent_resume",
        maintenance_pause_ends_entity: "sensor.tent_maint_ends",
        manual_hold_ends_entity: "sensor.tent_hold_ends",
        language: "de",
        alerts: [
          {
            entity: "binary_sensor.tent_sensor_degraded",
            kind: "sensor_degraded",
            severity: "warning",
          },
          {
            entity: "binary_sensor.tent_device_fault",
            kind: "device_fault",
            severity: "error",
            detail_attribute: "fault_summary",
          },
          {
            entity: "binary_sensor.room_mold",
            kind: "lung_room_mold_risk",
            severity: "error",
            navigation_path: "/kraut-control/lung-rooms",
          },
        ],
      },
      hass: createMockHass({
        language: "de",
        states: {
          "sensor.tent_status": {
            state: "optimal",
            attributes: {
              status_reason: "Alles im grünen Bereich",
              active_priority: "P3_OPTIMIZATION",
              inspection_light_active: true,
              inspection_light_ends_at: "2026-12-18T12:05:00Z",
            },
          },
          "sensor.tent_maint_ends": { state: "2026-12-18T12:14:00Z" },
          "sensor.tent_hold_ends": { state: "2026-12-18T13:30:00Z" },
          "binary_sensor.tent_sensor_degraded": { state: "on", attributes: {} },
          "binary_sensor.tent_device_fault": {
            state: "on",
            attributes: { fault_summary: "Abluft offline" },
          },
          "binary_sensor.room_mold": { state: "on", attributes: {} },
        },
        payload: {},
      }).hass,
    });

    const root = getShadowRoot(el);
    // Active error alerts render inside persistent polite live region and escalate card accent
    const liveRegion = requireEl(root, ".kc-live-region");
    assert.equal(liveRegion.getAttribute("role"), "status");
    assert.equal(liveRegion.getAttribute("aria-live"), "polite");
    assert.equal(liveRegion.getAttribute("aria-label"), STATUS_CARD_I18N.de.alerts_region_label);
    assert.equal(liveRegion.classList.contains("is-empty"), false);
    assert.equal(requireEl(liveRegion, ".st-alerts-stack").getAttribute("role"), null);
    assert.ok(root.querySelector("ha-card.tone-red.state-tone-green"));

    const alertBtns = Array.from(root.querySelectorAll<HTMLButtonElement>(".st-alert-item"));
    assert.equal(alertBtns.length, 3);
    // Error alerts sorted before warning alert
    assert.equal(alertBtns[0].dataset.alertEntity, "binary_sensor.tent_device_fault");
    assert.ok(getText(alertBtns[0]).includes("Abluft offline"));
    assert.equal(alertBtns[1].dataset.alertEntity, "binary_sensor.room_mold");
    assert.equal(alertBtns[2].dataset.alertEntity, "binary_sensor.tent_sensor_degraded");

    // Clicking tent fault alert opens more-info
    alertBtns[0].click();
    assert.deepEqual(moreInfoEntities, ["binary_sensor.tent_device_fault"]);

    // Clicking lung-room alert navigates via HA SPA router
    alertBtns[1].click();
    assert.deepEqual(navPaths, ["/kraut-control/lung-rooms"]);

    // Timer chips render maintenance pause (button), manual hold (button), and inspection light (span)
    const maintChip = requireEl<HTMLButtonElement>(
      root,
      'button[data-timer-kind="maintenance_pause"]',
    );
    assert.ok(getText(maintChip).includes("noch 14\u00a0Min."));
    maintChip.click();

    const holdChip = requireEl<HTMLButtonElement>(root, 'button[data-timer-kind="manual_hold"]');
    assert.ok(getText(holdChip).includes("noch 1\u00a0Std. 30\u00a0Min."));
    holdChip.click();
    assert.deepEqual(moreInfoEntities, [
      "binary_sensor.tent_device_fault",
      "sensor.tent_maint_ends",
      "sensor.tent_hold_ends",
    ]);

    const inspChip = requireEl(root, 'span[data-timer-kind="inspection_light"]');
    assert.ok(getText(inspChip).includes("noch 5\u00a0Min."));

    // Advance fake timers 60 s -> interval updates countdown automatically
    await vi.advanceTimersByTimeAsync(60_000);
    await settle(el);
    assert.ok(getText(maintChip).includes("noch 13\u00a0Min."));
    assert.ok(getText(holdChip).includes("noch 1\u00a0Std. 29\u00a0Min."));

    // Clearing alerts & timers restores calm green tone and stops interval cleanly
    el.hass = createMockHass({
      language: "de",
      states: {
        "sensor.tent_status": {
          state: "optimal",
          attributes: { status_reason: "Alles im grünen Bereich" },
        },
        "sensor.tent_maint_ends": { state: "unknown" },
        "sensor.tent_hold_ends": { state: "unknown" },
        "binary_sensor.tent_sensor_degraded": { state: "off", attributes: {} },
        "binary_sensor.tent_device_fault": { state: "off", attributes: {} },
        "binary_sensor.room_mold": { state: "off", attributes: {} },
      },
      payload: {},
    }).hass;
    await settle(el);
    assert.ok(root.querySelector("ha-card.tone-green"));
    assert.equal(root.querySelector(".st-alerts-stack"), null);
    assert.equal(requireEl(root, ".kc-live-region").classList.contains("is-empty"), true);
    assert.equal(root.querySelector(".st-footer"), null);

    // Lung-room style context_subtitle renders cleanly and redundant status_reason is suppressed
    el.setConfig({
      entity: "sensor.room_status",
      language: "de",
      context_subtitle: "Zelte: Flower Tent 1",
    });
    el.hass = createMockHass({
      language: "de",
      states: {
        "sensor.room_status": {
          state: "idle",
          attributes: { status_reason: "Bereit (Passiv)" },
        },
      },
      payload: {},
    }).hass;
    await settle(el);
    assert.ok(root.querySelector("ha-card.tone-green"));
    assert.equal(requireEl(root, ".st-reason").textContent?.trim(), "Zelte: Flower Tent 1");
  });

  test("renders discrete climate_conflict and limited_actuators Tier-3 chips across tones", async () => {
    const el = await mountCard(KrautControlStatusCard, {
      config: { entity: "sensor.tent_status", language: "de" },
      hass: createMockHass({
        language: "de",
        states: {
          "sensor.tent_status": {
            state: "cooling_passive",
            attributes: {
              status_reason: "Abluft-Kompromiss (Kühlen vs. Feuchte halten)",
              active_priority: "P3_AGRONOMIC_TARGET",
              climate_conflict: "cooling_vs_humidifying",
            },
          },
        },
        payload: {},
      }).hass,
    });
    const root = getShadowRoot(el);

    const conflictChip = requireEl(root, '[data-climate-conflict="cooling_vs_humidifying"]');
    assert.ok(getText(conflictChip).includes("Kompromiss"));
    const conflictTip = requireEl<HTMLElement & { text?: string }>(conflictChip, "kc-tooltip");
    assert.equal(
      conflictTip.text || conflictTip.getAttribute("text"),
      STATUS_CARD_I18N.de.conflict_cooling_vs_humidifying_detail,
    );

    // Custom conflict without detail omits tooltip cleanly; null removes Tier-3 footer completely
    el.hass = createMockHass({
      language: "de",
      states: {
        "sensor.tent_status": {
          state: "cooling_passive",
          attributes: { climate_conflict: "custom_conflict_no_detail" },
        },
      },
      payload: {},
    }).hass;
    await settle(el);
    requireEl(root, '[data-climate-conflict="custom_conflict_no_detail"]');
    assert.equal(root.querySelector("[data-climate-conflict] kc-tooltip"), null);

    el.hass = createMockHass({
      language: "de",
      states: {
        "sensor.tent_status": {
          state: "optimal",
          attributes: { climate_conflict: null },
        },
      },
      payload: {},
    }).hass;
    await settle(el);
    assert.equal(root.querySelector("[data-climate-conflict]"), null);
    assert.equal(root.querySelector(".st-footer"), null);

    // Limited by your settings chip: info tone -> warning tone on safety purge cap
    el.setConfig({ entity: "sensor.tent_status", language: "en" });
    el.hass = createMockHass({
      language: "en",
      states: {
        "sensor.tent_status": {
          state: "cooling_passive",
          attributes: {
            limited_actuators: [
              null,
              {
                role: "exhaust_fan",
                role_label: "Exhaust fan",
                kind: "quiet_hours",
                unconstrained_pct: 80,
                applied_pct: 45,
                relevant: true,
                safety_purge_capped: false,
              },
            ],
          },
        },
      },
      payload: {},
    }).hass;
    await settle(el);
    const limInfo = requireEl(root, '[data-limited-settings="info"]');
    assert.ok(getText(limInfo).includes("Limited by your settings"));
    const limTip = requireEl<HTMLElement & { text?: string }>(limInfo, "kc-tooltip");
    assert.ok(
      String(limTip.text || limTip.getAttribute("text")).includes("Exhaust fan: 45% (target 80%)"),
    );

    el.hass = createMockHass({
      language: "en",
      states: {
        "sensor.tent_status": {
          state: "dehumidifying",
          attributes: {
            limited_actuators: [
              {
                role: "exhaust_fan",
                role_label: "Exhaust fan",
                kind: "user_max",
                unconstrained_pct: 100,
                applied_pct: 60,
                relevant: true,
                safety_purge_capped: true,
              },
            ],
          },
        },
      },
      payload: {},
    }).hass;
    await settle(el);
    const limWarn = requireEl(root, '.is-warning[data-limited-settings="warning"]');
    assert.ok(getText(limWarn).includes("Safety purge limited by max cap"));
  });

  test("renders live action hints with overflow badge and handles Snooze, Dismiss, busy-guard, toasts, and WS errors", async () => {
    const { notifications } = captureWindowEvents();
    let failHintWs = false;
    let pendingGate: Deferred<{ ok: boolean }> | null = null;
    const mock = createMockHass({
      language: "en",
      states: {
        "sensor.tent_status": {
          state: "out_of_range",
          attributes: {
            action_hints: [
              null,
              {
                code: "open_window_dry",
                severity: "warning",
                title: "Open window to dry",
                detail: "Outdoors 3.5 g/m³ drier",
              },
              {
                code: "check_filter",
                severity: "info",
                title: "Check carbon filter",
                detail: "90% wear",
              },
            ],
          },
        },
      },
      callWS: async () => {
        if (pendingGate) return pendingGate.promise;
        if (failHintWs) throw new Error("ws fail");
        return { ok: true };
      },
    });
    const el = await mountCard(KrautControlStatusCard, {
      config: { entity: "sensor.tent_status", growbox: "Tent A", language: "en" },
      hass: mock.hass,
    });
    const root = getShadowRoot(el);

    const hintChip = requireEl(root, '.is-warning[data-action-hint="open_window_dry"]');
    assert.ok(getText(hintChip).includes("Open window to dry"));
    assert.ok(getText(hintChip).includes("+1"));
    requireEl(hintChip, "kc-tooltip");

    // Snooze 2 h sends full WS payload and shows confirmation toast
    const snoozeBtn = requireEl<HTMLButtonElement>(hintChip, '[data-action="snooze-hint"]');
    const dismissBtn = requireEl<HTMLButtonElement>(hintChip, '[data-action="dismiss-hint"]');
    snoozeBtn.click();
    await settle(el);
    assert.equal(mock.wsCalls.length, 1);
    assert.deepEqual(mock.wsCalls[0], {
      type: "kraut_control/snooze_action_hint",
      code: "open_window_dry",
      dismiss: false,
      entity_id: "sensor.tent_status",
      growbox: "Tent A",
    });
    assert.equal(notifications.at(-1), STATUS_CARD_I18N.en.action_hint_snoozed_toast);

    // Dismiss button sends dismiss: true and shows dismissed toast
    dismissBtn.click();
    await settle(el);
    assert.equal(mock.wsCalls.length, 2);
    assert.deepEqual(mock.wsCalls[1], {
      type: "kraut_control/snooze_action_hint",
      code: "open_window_dry",
      dismiss: true,
      entity_id: "sensor.tent_status",
      growbox: "Tent A",
    });
    assert.equal(notifications.at(-1), STATUS_CARD_I18N.en.action_hint_dismissed_toast);

    // Busy-guard disables both buttons and ignores concurrent click while in-flight
    pendingGate = createDeferred<{ ok: boolean }>();
    snoozeBtn.click();
    await settle(el);
    assert.equal(snoozeBtn.disabled, true);
    assert.equal(dismissBtn.disabled, true);
    dismissBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    assert.equal(mock.wsCalls.length, 3);
    pendingGate.resolve({ ok: true });
    pendingGate = null;
    await settle(el);
    assert.equal(snoozeBtn.disabled, false);
    assert.equal(dismissBtn.disabled, false);

    // Error surfaces localized inline alert banner
    failHintWs = true;
    snoozeBtn.click();
    await settle(el);
    const errAlert = requireEl(root, ".kc-alert.is-error");
    assert.ok(getText(errAlert).includes(STATUS_CARD_I18N.en.action_hint_error));
    assert.ok(getText(errAlert).includes("ws fail"));
  });

  test("routes Tier-3 chip clicks and AKF alerts with admin gating and session handoffs", async () => {
    const { navPaths } = captureWindowEvents();
    const payload = makeStatusTelemetryPayload({
      entry_id: "e_handoff",
      growbox: "Flower Tent 1",
      settings_path: "/kraut-control/settings",
      devices_path: "/kraut-control/flower_tent_1-devices",
      journal_path: "/kraut-control/flower_tent_1-journal",
    });
    const buildHass = (isAdmin: boolean, hintCode: string): HomeAssistant =>
      createMockHass({
        language: "en",
        user: { is_admin: isAdmin },
        states: {
          "sensor.t1_status": {
            state: "out_of_range",
            attributes: {
              excluded_actuators_count: 1,
              excluded_actuator_names: ["Exhaust"],
              limited_actuators: [
                {
                  role: "exhaust_fan",
                  role_label: "Exhaust",
                  kind: "user_max",
                  unconstrained_pct: 90,
                  applied_pct: 60,
                  relevant: true,
                },
              ],
              action_hints: [
                {
                  code: hintCode,
                  severity: "warning",
                  title: "Hint title",
                  detail: "Hint detail",
                },
              ],
            },
          },
        },
        payload,
      }).hass;

    const el = await mountCard(KrautControlStatusCard, {
      config: {
        entity: "sensor.t1_status",
        growbox: "Flower Tent 1",
        show_telemetry: true,
        lung_room_path: "/kraut-control/lung-rooms",
        language: "en",
      },
      hass: buildHass(true, "check_filter"),
    });
    const root = getShadowRoot(el);

    // Admin clicks Limited chip -> Settings Hub navigation + openLimits handoff
    requireEl<HTMLButtonElement>(root, "[data-limited-settings] button").click();
    assert.equal(navPaths.at(-1), "/kraut-control/settings");
    assert.deepEqual(consumeSettingsHandoff(), {
      scopeId: "e_handoff",
      openLimits: true,
    });

    // Clicking Paused devices chip navigates to Devices & control
    requireEl<HTMLButtonElement>(root, "[data-paused-count] button").click();
    assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-devices");

    // Clicking check_filter hint link navigates to Run & journal AND queues AKF run handoff
    requireEl<HTMLButtonElement>(root, '[data-action="navigate-hint"]').click();
    assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");
    assert.deepEqual(consumeRunHandoff("e_handoff"), {
      entryId: "e_handoff",
      tab: "overview",
      scrollTo: "akf",
    });

    // open_window_dry hint link navigates to Lung Rooms
    el.hass = buildHass(true, "open_window_dry");
    await settle(el);
    requireEl<HTMLButtonElement>(root, '[data-action="navigate-hint"]').click();
    assert.equal(navPaths.at(-1), "/kraut-control/lung-rooms");

    // raise_light hint link navigates to Devices & control; non-admin disables Limited settings link
    el.hass = buildHass(false, "raise_light");
    await settle(el);
    assert.equal(root.querySelector("[data-limited-settings] button"), null);
    requireEl(root, "span[data-limited-settings]");
    requireEl<HTMLButtonElement>(root, '[data-action="navigate-hint"]').click();
    assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-devices");
  });
});

// ---------------------------------------------------------------------------
// Alert parity, self-hydration, reactive signatures & in-flight guards
// ---------------------------------------------------------------------------

test("Status card collects active_state, numeric above, and binary parity alerts", async () => {
  const active = collectActiveAlerts(
    [
      {
        entity: "sensor.zone_1_irrigation_status",
        kind: "leak_sensor_unavailable",
        active_state: "leak_sensor_unavailable",
        context: "Zone 1",
      },
      {
        entity: "binary_sensor.zone_1_reservoir_nutrient_drift",
        kind: "reservoir_nutrient_drift",
        context: "Zone 1",
      },
      {
        entity: "binary_sensor.jar_1_curing_burp_needed",
        kind: "curing_burp_needed",
        context: "Jar 1",
      },
      {
        entity: "sensor.tent_carbon_filter_wear_hours",
        kind: "carbon_filter_replace",
        above: 7296.0,
        navigation_path: "tent-1-journal",
      },
      {
        entity: "sensor.tent_carbon_filter_ok",
        kind: "carbon_filter_replace",
        above: 7296.0,
      },
    ],
    {
      "sensor.zone_1_irrigation_status": { state: "leak_sensor_unavailable", attributes: {} },
      "binary_sensor.zone_1_reservoir_nutrient_drift": { state: "on", attributes: {} },
      "binary_sensor.jar_1_curing_burp_needed": { state: "on", attributes: {} },
      "sensor.tent_carbon_filter_wear_hours": { state: "7400.5", attributes: {} },
      "sensor.tent_carbon_filter_ok": { state: "1200.0", attributes: {} },
    },
    STATUS_CARD_I18N.en,
  );

  assert.equal(active.length, 4);
  assert.deepEqual(
    active.map((a) => [a.kind, a.icon, a.title]),
    [
      ["leak_sensor_unavailable", "mdi:pipe-disconnected", "Leak sensor offline · Zone 1"],
      ["reservoir_nutrient_drift", "mdi:flask-outline", "Reservoir EC/pH/temp drift · Zone 1"],
      ["curing_burp_needed", "mdi:bottle-tonic-outline", "Burp needed · Jar 1"],
      ["carbon_filter_replace", "mdi:air-filter", "Replace carbon filter"],
    ],
  );
  assert.equal(active[3].navigationPath, "tent-1-journal");

  // Rendered alert tooltips honestly reflect navigationPath vs. more-info action
  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.tent_status",
      language: "en",
      alerts: [
        {
          entity: "binary_sensor.room_mold",
          kind: "lung_room_mold_risk",
          navigation_path: "lung-rooms",
        },
        {
          entity: "binary_sensor.room_mold_inline",
          kind: "lung_room_mold_risk",
        },
        {
          entity: "sensor.tent_carbon_filter_wear_hours",
          kind: "carbon_filter_replace",
          above: 7296.0,
          navigation_path: "tent-1-journal",
        },
        {
          entity: "binary_sensor.tent_fault",
          kind: "device_fault",
          navigation_path: "tent-1-devices",
        },
      ],
    },
    hass: createMockHass({
      language: "en",
      states: {
        "sensor.tent_status": { state: "optimal", attributes: {} },
        "binary_sensor.room_mold": { state: "on", attributes: {} },
        "binary_sensor.room_mold_inline": { state: "on", attributes: {} },
        "sensor.tent_carbon_filter_wear_hours": { state: "7400.5", attributes: {} },
        "binary_sensor.tent_fault": { state: "on", attributes: {} },
      },
      payload: {},
    }).hass,
  });

  const root = getShadowRoot(el);
  assert.equal(
    requireEl<HTMLButtonElement>(
      root,
      '.st-alert-item[data-alert-entity="binary_sensor.room_mold"]',
    ).title,
    STATUS_CARD_I18N.en.open_lung_rooms,
  );
  assert.equal(
    requireEl<HTMLButtonElement>(
      root,
      '.st-alert-item[data-alert-entity="binary_sensor.room_mold_inline"]',
    ).title,
    STATUS_CARD_I18N.en.open_details,
  );
  assert.equal(
    requireEl<HTMLButtonElement>(
      root,
      '.st-alert-item[data-alert-entity="sensor.tent_carbon_filter_wear_hours"]',
    ).title,
    STATUS_CARD_I18N.en.open_journal,
  );
  assert.equal(
    requireEl<HTMLButtonElement>(
      root,
      '.st-alert-item[data-alert-entity="binary_sensor.tent_fault"]',
    ).title,
    STATUS_CARD_I18N.en.open_view,
  );
});

test("Status card self-hydrates alerts, timers, resume button, dynamic cardSize, and reconnect hydration", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));

  const mock = createMockHass({
    language: "en",
    states: {
      "sensor.flower_tent_status": {
        state: "paused_maintenance",
        attributes: {
          status_reason: "Maintenance pause active",
          active_priority: "P2_EQUIPMENT_AND_FILTER_GUARD",
        },
      },
      "sensor.flower_tent_maint_ends": { state: "2026-12-18T12:18:00Z" },
      "binary_sensor.flower_tent_fault": {
        state: "on",
        attributes: { fault_summary: "Humidifier offline" },
      },
      "button.flower_tent_resume": { state: "unknown" },
    },
    payload: {
      found: true,
      language: "en",
      heading: "",
      entry_id: "entry_flower",
      growbox: "Flower Tent",
      status_entity_id: "sensor.flower_tent_status",
      resume_entity_id: "button.flower_tent_resume",
      maintenance_pause_ends_entity_id: "sensor.flower_tent_maint_ends",
      manual_hold_ends_entity_id: "sensor.flower_tent_hold_ends",
      status_alerts: [
        {
          entity: "binary_sensor.flower_tent_fault",
          kind: "device_fault",
          severity: "error",
          detail_attribute: "fault_summary",
        },
      ],
    } satisfies PhaseTipPayload,
  });

  const el = await mountCard(KrautControlStatusCard, {
    config: { growbox: "Flower Tent", language: "en" },
    hass: mock.hass,
  });

  const root = getShadowRoot(el);
  assert.equal(mock.wsCalls.length, 1);
  assert.deepEqual(readLastActiveGrowbox(), {
    entryId: "entry_flower",
    growbox: "Flower Tent",
  });
  assert.ok(root.querySelector("ha-card.tone-red.state-tone-amber"));
  requireEl(root, '.st-alert-item[data-alert-entity="binary_sensor.flower_tent_fault"]');
  const maintTimer = requireEl<HTMLButtonElement>(
    root,
    'button[data-timer-kind="maintenance_pause"]',
  );
  assert.ok(getText(maintTimer).includes("18 min left"));
  const resumeBtn = requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]');
  assert.equal(resumeBtn.disabled, false);
  // 2 base + 1 active alert + 1 footer = 4
  assert.equal(el.getCardSize(), 4);

  resumeBtn.click();
  await settle(el);
  assert.equal(mock.serviceCalls.length, 1);
  assert.deepEqual(mock.serviceCalls[0].serviceData, { entity_id: "button.flower_tent_resume" });

  // Reconnect after mid-flight disconnect restarts hydration immediately without waiting for hass tick
  const firstGate = createDeferred<PhaseTipPayload>();
  let reconnectCalls = 0;
  const reconEl = await mountCard(KrautControlStatusCard, {
    config: { growbox: "Reconnect Tent" },
    hass: createMockHass({
      language: "en",
      states: { "sensor.recon_status": { state: "optimal", attributes: {} } },
      callWS: () => {
        reconnectCalls += 1;
        if (reconnectCalls === 1) {
          return firstGate.promise;
        }
        return Promise.resolve({
          found: true,
          language: "en",
          heading: "",
          status_entity_id: "sensor.recon_status",
        } satisfies PhaseTipPayload);
      },
    }).hass,
    settle: false,
  });
  assert.equal(reconnectCalls, 1);
  reconEl.remove();
  firstGate.resolve({
    found: true,
    language: "en",
    heading: "",
    status_entity_id: "sensor.recon_status",
  });
  document.body.appendChild(reconEl);
  await settle(reconEl);
  assert.equal(reconnectCalls, 2);
  assert.ok(getShadowRoot(reconEl).querySelector("ha-card.tone-green"));
});

test("Status card watches limited_actuators/conflict details, disables unavailable resume, respects language override, and fixes A11y/in-flight guards", async () => {
  let resumePressed = 0;
  const buildHass = (overrides: {
    unconstrained: number;
    roleLabel: string;
    conflictLabel: string;
    conflictDetail: string;
    resumeState: string;
  }): HomeAssistant =>
    createMockHass({
      states: {
        "sensor.tent_status": {
          state: "paused_maintenance",
          attributes: {
            status_reason: "Paused",
            climate_conflict: "future_custom_conflict",
            climate_conflict_label: overrides.conflictLabel,
            climate_conflict_detail: overrides.conflictDetail,
            limited_actuators: [
              {
                role: "exhaust_fan",
                role_label: overrides.roleLabel,
                kind: "user_max",
                unconstrained_pct: overrides.unconstrained,
                applied_pct: 60,
                relevant: true,
                safety_purge_capped: false,
              },
            ],
            action_hints: [
              {
                code: "open_window_cool",
                severity: "info",
                title: "Open window to cool",
                detail: "Outdoors 6 °C cooler",
              },
            ],
          },
        },
        "button.tent_resume": { state: overrides.resumeState },
      },
      payload: {},
      callService: async () => {
        resumePressed += 1;
      },
    }).hass;

  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "en",
    },
    hass: buildHass({
      unconstrained: 75,
      roleLabel: "Exhaust fan",
      conflictLabel: "Custom A",
      conflictDetail: "Detail A",
      resumeState: "unavailable",
    }),
  });

  const root = getShadowRoot(el);
  const limitTip = (): string =>
    String(requireEl(root, "[data-limited-settings] kc-tooltip").getAttribute("text") || "");
  const conflictTip = (): string =>
    String(requireEl(root, "[data-climate-conflict] kc-tooltip").getAttribute("text") || "");

  assert.ok(limitTip().includes("Exhaust fan: 60% (target 75%)"));
  assert.ok(getText(requireEl(root, "[data-climate-conflict]")).includes("Custom A"));
  assert.equal(conflictTip(), "Detail A");

  // Unavailable resume button is disabled and blocks clicks
  const resumeBtn = requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]');
  assert.equal(resumeBtn.disabled, true);
  resumeBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  assert.equal(resumePressed, 0);

  // Contextual aria-labels on action hint buttons include the hint title
  assert.equal(
    requireEl(root, '[data-action="snooze-hint"]').getAttribute("aria-label"),
    "Snooze 2 h: Open window to cool",
  );
  assert.equal(
    requireEl(root, '[data-action="dismiss-hint"]').getAttribute("aria-label"),
    "Dismiss hint: Open window to cool",
  );

  // Updating only unconstrained_pct, role_label, conflict_label/detail, and resumeState re-renders
  el.hass = buildHass({
    unconstrained: 95,
    roleLabel: "Main Exhaust",
    conflictLabel: "Custom B",
    conflictDetail: "Detail B",
    resumeState: "unknown",
  });
  await settle(el);
  assert.ok(limitTip().includes("Main Exhaust: 60% (target 95%)"));
  assert.ok(getText(requireEl(root, "[data-climate-conflict]")).includes("Custom B"));
  assert.equal(conflictTip(), "Detail B");
  assert.equal(resumeBtn.disabled, false);

  // Explicit config.language overrides HA formatEntityState locale; context_subtitle preserved; valid HTML5 & aria-describedby
  el.setConfig({
    entity: "sensor.tent_status",
    language: "de",
    context_subtitle: "Zelte: Flower Tent 1",
  });
  el.hass = createMockHass({
    language: "en",
    states: {
      "sensor.tent_status": {
        state: "advisor_observing",
        attributes: { advisor_recommendation: "Abluft-Minimum erhöhen" },
      },
    },
    payload: {},
    formatEntityState: () => "English HA State Label",
  }).hass;
  await settle(el);

  assert.equal(requireEl(root, ".st-state-title").textContent?.trim(), "Advisor beobachtet");
  const primaryBtn = requireEl<HTMLButtonElement>(root, ".st-primary-btn");
  assert.equal(primaryBtn.getAttribute("aria-describedby"), "st-reason");
  assert.equal(primaryBtn.querySelector("div"), null, "button must not contain flow <div>");
  const reasonSpan = requireEl(root, "#st-reason.st-reason");
  assert.equal(reasonSpan.tagName.toLowerCase(), "span");
  assert.equal(reasonSpan.textContent?.trim(), "Abluft-Minimum erhöhen · Zelte: Flower Tent 1");

  // manual_override and unavailable also combine cleanly with context_subtitle
  el.hass = createMockHass({
    language: "de",
    states: {
      "sensor.tent_status": {
        state: "manual_override",
        attributes: { manual_override_names: ["Abluft"] },
      },
    },
    payload: {},
  }).hass;
  await settle(el);
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    "Manuelle Haltezeit: Abluft · Zelte: Flower Tent 1",
  );

  el.hass = createMockHass({
    language: "de",
    states: { "sensor.tent_status": { state: "unavailable", attributes: {} } },
    payload: {},
  }).hass;
  await settle(el);
  assert.equal(
    requireEl(root, ".st-reason").textContent?.trim(),
    `${STATUS_CARD_I18N.de.unavailable_detail} · Zelte: Flower Tent 1`,
  );

  // setConfig during in-flight resume/hint action clears busy and discards stale errors
  const resumeGate = createDeferred<void>();
  const hintGate = createDeferred<unknown>();
  el.setConfig({
    entity: "sensor.old_tent",
    resume_entity: "button.old_resume",
    language: "en",
  });
  el.hass = createMockHass({
    language: "en",
    states: {
      "sensor.old_tent": {
        state: "paused_maintenance",
        attributes: {
          action_hints: [
            { code: "check_filter", severity: "info", title: "Check filter", detail: "" },
          ],
        },
      },
      "sensor.new_tent": {
        state: "paused_maintenance",
        attributes: {
          action_hints: [
            { code: "check_filter", severity: "info", title: "Check filter", detail: "" },
          ],
        },
      },
    },
    callService: () => resumeGate.promise,
    callWS: () => hintGate.promise,
  }).hass;
  await settle(el);
  requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').click();
  requireEl<HTMLButtonElement>(root, '[data-action="snooze-hint"]').click();
  await settle(el);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').disabled,
    true,
  );
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="snooze-hint"]').disabled, true);

  // Switching config immediately resets busy flags and ignores late rejections from previous tent
  el.setConfig({
    entity: "sensor.new_tent",
    resume_entity: "button.new_resume",
    language: "en",
  });
  await settle(el);
  assert.equal(
    requireEl<HTMLButtonElement>(root, '[data-action="resume-autopilot"]').disabled,
    false,
  );
  assert.equal(requireEl<HTMLButtonElement>(root, '[data-action="snooze-hint"]').disabled, false);
  resumeGate.reject(new Error("stale resume error"));
  hintGate.reject(new Error("stale hint error"));
  await settle(el);
  assert.equal(root.querySelector(".kc-alert.is-error"), null);
});

// ---------------------------------------------------------------------------
// Telemetry helpers, live telemetry rendering, DE formatting, and path overrides
// ---------------------------------------------------------------------------

test("status-card cockpit telemetry helpers cover stability, lung room, and actuator chips", () => {
  const en = STATUS_CARD_I18N.en;
  assert.equal(resolveStabilityIcon("good"), "mdi:check-circle");
  assert.equal(resolveStabilityIcon("warn"), "mdi:alert-circle");
  assert.equal(resolveStabilityIcon("poor"), "mdi:alert-octagon");
  assert.equal(resolveStabilityIcon("unknown"), "mdi:minus-circle-outline");

  assert.equal(resolveStabilityTooltip("optimal", en), en.stability_tooltip_optimal);
  assert.equal(resolveStabilityTooltip("optimal", en, "poor"), en.stability_tooltip_recovering);
  assert.equal(resolveStabilityTooltip("optimal", en, "warn"), en.stability_tooltip_recovering);
  assert.ok(resolveStabilityTooltip("temperature", en).includes("Temp"));
  assert.ok(resolveStabilityTooltip("mold_risk", en).includes("Mold risk"));
  const offlineStab = resolveStatusStabilityPresentation("good", "sensor_unavailable", en);
  assert.equal(offlineStab.tone, "error");
  assert.equal(offlineStab.icon, "mdi:alert-octagon");
  assert.ok(offlineStab.tooltip.includes(en.factor_sensor_unavailable));
  const recoveringStab = resolveStatusStabilityPresentation("poor", "optimal", en);
  assert.equal(recoveringStab.tone, "error");
  assert.equal(recoveringStab.tooltip, en.stability_tooltip_recovering);

  assert.equal(
    resolveLungRoomFeasibilityHint(
      {
        room_name: "R",
        temp_c: 20,
        rh_pct: 45,
        moisture_delta_g_m3: 1.0,
        cooling_feasible: true,
        drying_feasible: true,
      },
      en,
    ),
    en.lung_room_can_cool_dry,
  );
  assert.equal(
    resolveLungRoomFeasibilityHint(
      {
        room_name: "R",
        temp_c: 20,
        rh_pct: 60,
        moisture_delta_g_m3: -0.5,
        cooling_feasible: true,
        drying_feasible: false,
      },
      en,
    ),
    en.lung_room_can_cool,
  );
  assert.equal(
    resolveLungRoomFeasibilityHint(
      {
        room_name: "R",
        temp_c: 26,
        rh_pct: 40,
        moisture_delta_g_m3: 0.8,
        cooling_feasible: false,
        drying_feasible: true,
      },
      en,
    ),
    en.lung_room_can_dry,
  );
  assert.equal(
    resolveLungRoomFeasibilityHint(
      {
        room_name: "R",
        temp_c: 26,
        rh_pct: 70,
        moisture_delta_g_m3: -1.2,
        cooling_feasible: false,
        drying_feasible: false,
      },
      en,
    ),
    en.lung_room_limited,
  );
  assert.equal(
    resolveLungRoomFeasibilityHint(
      {
        room_name: "R",
        temp_c: 26,
        rh_pct: null,
        moisture_delta_g_m3: null,
        cooling_feasible: false,
        drying_feasible: null,
      },
      en,
    ),
    en.lung_room_cannot_cool,
  );
  assert.equal(
    resolveLungRoomFeasibilityHint(
      {
        room_name: "R",
        temp_c: null,
        rh_pct: 70,
        moisture_delta_g_m3: null,
        cooling_feasible: null,
        drying_feasible: false,
      },
      en,
    ),
    en.lung_room_cannot_dry,
  );
  assert.equal(
    resolveLungRoomFeasibilityHint(
      { room_name: "R", temp_c: null, rh_pct: null, moisture_delta_g_m3: null },
      en,
    ),
    "",
  );

  assert.equal(
    formatLungRoomSummary(
      { room_name: "Grow Room", temp_c: 20.8, rh_pct: 47, moisture_delta_g_m3: 1.0 },
      "en",
    ),
    "20.8 °C · 47.0% · Δ +1.0 g/m³",
  );
  // Sub-0.05 positive float rounds to 0.0 without spurious "+" sign
  assert.equal(
    formatLungRoomSummary(
      { room_name: "Grow Room", temp_c: 20.8, rh_pct: 47, moisture_delta_g_m3: 0.04 },
      "en",
    ),
    "20.8 °C · 47.0% · Δ 0.0 g/m³",
  );
  assert.equal(
    formatLungRoomSummary(
      { room_name: "Grow Room", temp_c: 20.8, rh_pct: 47, moisture_delta_g_m3: -0.4 },
      "de",
    ),
    "20,8\u00a0°C · 47,0\u00a0% · Δ −0,4\u00a0g/m³",
  );

  assert.equal(resolveActuatorChipTone(makeStatusActuatorChip({ is_unavailable: true })), "error");
  assert.equal(
    resolveActuatorChipTone(makeStatusActuatorChip({ control_state: "mode_conflict" })),
    "error",
  );
  assert.equal(
    resolveActuatorChipTone(makeStatusActuatorChip({ control_state: "excluded" })),
    "warn",
  );
  assert.equal(
    resolveActuatorChipTone(makeStatusActuatorChip({ control_state: "manual_hold" })),
    "warn",
  );
  assert.equal(resolveActuatorChipTone(makeStatusActuatorChip({ at_capacity: true })), "warn");
  assert.equal(
    resolveActuatorChipTone(
      makeStatusActuatorChip({ is_limited: true, safety_purge_capped: true }),
    ),
    "warn",
  );
  assert.equal(resolveActuatorChipTone(makeStatusActuatorChip({ is_limited: true })), "info");
  assert.equal(resolveActuatorChipTone(makeStatusActuatorChip({ actual_is_on: true })), "active");
  assert.equal(resolveActuatorChipTone(makeStatusActuatorChip({ actual_is_on: false })), "idle");

  assert.equal(
    resolveActuatorChipStatusTag(makeStatusActuatorChip({ control_state: "mode_conflict" }), en),
    en.actuator_mode_conflict,
  );
  assert.equal(
    resolveActuatorChipStatusIcon(makeStatusActuatorChip({ control_state: "excluded" })),
    "mdi:pause-circle-outline",
  );
  assert.equal(
    resolveActuatorChipStatusIcon(makeStatusActuatorChip({ control_state: "manual_hold" })),
    "mdi:hand-back-left-outline",
  );
  assert.equal(
    resolveActuatorChipStatusIcon(makeStatusActuatorChip({ safety_purge_capped: true })),
    "mdi:alert-outline",
  );
  assert.equal(resolveActuatorChipStatusIcon(makeStatusActuatorChip({ actual_is_on: true })), null);

  const dupCounts = new Map([
    ["circulation_fan", 2],
    ["exhaust_fan", 1],
  ]);
  assert.equal(
    resolveActuatorChipLabel(
      makeStatusActuatorChip({ role: "exhaust_fan", role_label: "Exhaust", name: "Big Fan" }),
      dupCounts,
    ),
    "Exhaust",
  );
  assert.equal(
    resolveActuatorChipLabel(
      makeStatusActuatorChip({
        role: "circulation_fan",
        role_label: "Circulation",
        name: "Upper Circ",
      }),
      dupCounts,
    ),
    "Upper Circ",
  );

  assert.ok(
    resolveActuatorChipTooltip(makeStatusActuatorChip({ at_capacity: true }), en, "en").includes(
      en.actuator_at_capacity,
    ),
  );
  assert.ok(
    resolveActuatorChipTooltip(
      makeStatusActuatorChip({ control_state: "excluded" }),
      en,
      "en",
    ).includes(en.actuator_paused),
  );
  assert.ok(
    resolveActuatorChipTooltip(
      makeStatusActuatorChip({ control_state: "manual_hold" }),
      en,
      "en",
    ).includes(en.actuator_manual_hold),
  );
  assert.ok(
    resolveActuatorChipTooltip(makeStatusActuatorChip({ is_limited: true }), en, "en").includes(
      en.actuator_limited,
    ),
  );
  assert.ok(
    resolveActuatorChipTooltip(
      makeStatusActuatorChip({ control_state: "mode_conflict" }),
      en,
      "en",
    ).includes(en.actuator_mode_conflict),
  );
  // Avoid redundant "(Unavailable)" suffix when reason_label already mentions unavailability
  assert.equal(
    resolveActuatorChipTooltip(
      makeStatusActuatorChip({
        name: "Exhaust",
        is_unavailable: true,
        reason_label: "Device or sensor unavailable",
      }),
      en,
      "en",
    ),
    "Exhaust — Device or sensor unavailable",
  );
  assert.ok(
    resolveActuatorChipTooltip(
      makeStatusActuatorChip({ is_unavailable: true, reason_label: "" }),
      en,
      "en",
    ).includes(en.actuator_unavailable),
  );

  assert.equal(hasTelemetryContent(null), false);
  assert.equal(hasTelemetryContent({ found: false, language: "en" }), false);
  assert.equal(hasTelemetryContent({ found: true, language: "en", actuators: [] }), false);
  assert.equal(
    hasTelemetryContent({
      found: true,
      language: "en",
      stability_current_pct: null,
      limiting_factor: "sensor_unavailable",
      actuators: [],
    }),
    true,
  );
  assert.equal(hasTelemetryContent(makeStatusTelemetryPayload()), true);
});

test("status-card keeps zero WS traffic without show_telemetry and renders live telemetry when enabled", async () => {
  const { moreInfoEntities, navPaths } = captureWindowEvents();
  let unsubCount = 0;
  const telemetrySink: { push?: (payload: unknown) => void } = {};
  const emitTelemetry = (payload: unknown): void => {
    assert.ok(telemetrySink.push, "expected telemetry subscription callback");
    telemetrySink.push(payload);
  };
  const subMessages: Array<Record<string, unknown>> = [];

  const baseStates = {
    "sensor.flower_tent_1_status": {
      state: "optimal",
      attributes: {
        status_reason: "VPD & climate in target band",
        active_priority: "P3_AGRONOMIC_TARGET",
      },
    },
  };
  const mock = createMockHass({
    language: "en",
    states: baseStates,
    payload: makeStatusTelemetryPayload(),
    subscribe: {
      subscribeMessage: async (cb, msg) => {
        subMessages.push(msg);
        telemetrySink.push = cb as (payload: unknown) => void;
        return () => {
          unsubCount += 1;
        };
      },
    },
  });

  // 1. Default (show_telemetry omitted): zero WS calls (preserves Lung Room & legacy cards)
  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.flower_tent_1_status",
      growbox: "Flower Tent 1",
      language: "en",
    },
    hass: mock.hass,
  });
  const root = getShadowRoot(el);
  assert.equal(subMessages.length, 0);
  assert.equal(mock.wsCalls.length, 0);
  assert.equal(root.querySelector("[data-telemetry-block]"), null);

  // 2. Enabling show_telemetry subscribes, renders skeleton while waiting, then full telemetry
  el.setConfig({
    entity: "sensor.flower_tent_1_status",
    growbox: "Flower Tent 1",
    show_telemetry: true,
    lung_room_path: "/kraut-control/lung-rooms",
    language: "en",
  });
  await settle(el);
  assert.equal(subMessages.length, 1);
  assert.equal(subMessages[0].type, "kraut_control/subscribe_status_telemetry");
  const skelGroup = requireEl(root, '.st-telemetry-block[aria-busy="true"]');
  assert.equal(skelGroup.getAttribute("role"), "group");
  assert.equal(skelGroup.getAttribute("aria-label"), STATUS_CARD_I18N.en.telemetry_region_label);
  requireEl(skelGroup, ".st-telemetry-skel");
  assert.equal(el.getCardSize(), 3);

  emitTelemetry(
    makeStatusTelemetryPayload({
      quiet_hours_active: true,
      door_open: true,
    }),
  );
  await settle(el);

  const telBlock = requireEl(root, '[data-telemetry-block="true"]');
  assert.equal(
    requireEl(telBlock, ".st-telemetry-row").getAttribute("aria-label"),
    STATUS_CARD_I18N.en.telemetry_region_label,
  );
  assert.equal(
    requireEl(telBlock, ".st-actuators-row").getAttribute("aria-label"),
    STATUS_CARD_I18N.en.actuators_region_label,
  );

  const stabEl = requireEl<HTMLButtonElement>(root, '[data-telemetry="stability"]');
  assert.ok(getText(stabEl).includes("Stability"));
  assert.ok(getText(stabEl).includes("95.5%"));
  assert.ok(getText(stabEl).includes("avg 92.4%"));
  assert.equal(
    stabEl.getAttribute("aria-label"),
    `Stability 95.5% · avg 92.4% — ${STATUS_CARD_I18N.en.stability_tooltip_optimal}`,
  );
  const co2El = requireEl<HTMLButtonElement>(root, '[data-telemetry="co2"]');
  assert.ok(getText(co2El).includes("640 ppm"));
  assert.equal(co2El.getAttribute("aria-label"), "CO₂ 640 ppm");
  const powerEl = requireEl<HTMLButtonElement>(root, '[data-telemetry="power"]');
  assert.ok(getText(powerEl).includes("342 W"));
  assert.equal(powerEl.getAttribute("aria-label"), "Power 342 W");

  const quietEl = requireEl(root, '[data-telemetry="quiet-hours"]');
  assert.equal(quietEl.tagName, "SPAN");
  assert.ok(quietEl.classList.contains("is-quiet"));
  assert.ok(getText(quietEl).includes(STATUS_CARD_I18N.en.quiet_hours_active));

  const doorEl = requireEl<HTMLButtonElement>(root, '[data-telemetry="door-open"]');
  assert.ok(doorEl.classList.contains("is-warn"));
  assert.ok(getText(doorEl).includes(STATUS_CARD_I18N.en.door_open));

  const lungBtn = requireEl<HTMLButtonElement>(root, '[data-telemetry="lung-room"]');
  assert.ok(getText(lungBtn).includes("Grow Room"));
  assert.ok(getText(lungBtn).includes("20.8 °C · 47.0% · Δ +1.0 g/m³"));
  assert.equal(
    lungBtn.getAttribute("aria-label"),
    `Grow Room · 20.8 °C · 47.0% · Δ +1.0 g/m³ · ${STATUS_CARD_I18N.en.lung_room_can_cool_dry}`,
  );

  const actChips = Array.from(root.querySelectorAll<HTMLButtonElement>(".st-act-chip"));
  assert.equal(actChips.length, 4);
  assert.equal(actChips[0].dataset.actuatorTone, "active");
  assert.ok(getText(actChips[0]).includes("Exhaust") && getText(actChips[0]).includes("25%"));
  assert.equal(actChips[2].dataset.actuatorTone, "idle");
  assert.ok(getText(actChips[2]).includes("Humidifier") && getText(actChips[2]).includes("Off"));
  assert.equal(el.getCardSize(), 4);

  // Lung Room footer sits inside the divided navigation stack below actuators
  const telChildren = Array.from(telBlock.children);
  const navStack = telChildren.at(-1);
  assert.ok(navStack?.classList.contains("st-nav-stack"));
  assert.ok(navStack?.classList.contains("has-divider"));
  assert.ok(navStack?.querySelector(".st-lung-wrap") !== null);

  // Clicking stability, CO2, power, door, and actuator chips triggers hass-more-info
  stabEl.click();
  co2El.click();
  powerEl.click();
  doorEl.click();
  requireEl<HTMLButtonElement>(root, '[data-actuator-role="exhaust_fan"]').click();
  assert.deepEqual(moreInfoEntities, [
    "sensor.flower_tent_1_climate_stability_score",
    "sensor.flower_tent_1_canopy_co2",
    "sensor.flower_tent_1_power",
    "binary_sensor.flower_tent_1_door",
    "fan.exhaust",
  ]);

  // Clicking Lung Room navigates to configured lung_room_path
  lungBtn.click();
  assert.equal(navPaths.at(-1), "/kraut-control/lung-rooms");

  // 2b. Explicit lung_room_path: null forces more-info; paused_door_open suppresses duplicate door_open chip;
  //     sensor_unavailable limiting_factor keeps stability chip visible with offline copy.
  moreInfoEntities.length = 0;
  el.setConfig({
    entity: "sensor.flower_tent_1_status",
    growbox: "Flower Tent 1",
    show_telemetry: true,
    lung_room_path: null,
    language: "en",
  });
  el.hass = {
    ...mock.hass,
    states: {
      "sensor.flower_tent_1_status": {
        state: "paused_door_open",
        attributes: { status_reason: "Tent door open" },
      },
    },
  };
  await settle(el);
  emitTelemetry(
    makeStatusTelemetryPayload({
      stability_current_pct: null,
      stability_run_avg_pct: 91.2,
      limiting_factor: "sensor_unavailable",
      quiet_hours_active: true,
      quiet_hours_entity_id: "switch.flower_tent_1_quiet_hours_schedule",
      door_open: true,
      actuators: [
        makeStatusActuatorChip({
          control_state: "excluded",
          actual_is_on: false,
          actual_label: "Off",
        }),
      ],
    }),
  );
  await settle(el);
  assert.equal(root.querySelector('[data-telemetry="door-open"]'), null);
  assert.ok(getText(requireEl(root, '[data-telemetry="stability"]')).includes("Sensor offline"));
  const pausedChip = requireEl<HTMLButtonElement>(root, '[data-actuator-role="exhaust_fan"]');
  requireEl(pausedChip, ".st-act-status-icon");
  assert.equal(pausedChip.getAttribute("aria-label"), "Exhaust Off — Paused");
  requireEl<HTMLButtonElement>(root, '[data-telemetry="quiet-hours"]').click();
  requireEl<HTMLButtonElement>(root, '[data-telemetry="lung-room"]').click();
  assert.deepEqual(moreInfoEntities, [
    "switch.flower_tent_1_quiet_hours_schedule",
    "sensor.grow_room_status",
  ]);

  // Restore optimal state before step 3
  el.hass = mock.hass;
  await settle(el);

  // 3. Offline CO2/power + standalone Lung Room fallback to more-info + static entity-less chips with SR text
  moreInfoEntities.length = 0;
  el.setConfig({
    entity: "sensor.flower_tent_1_status",
    growbox: "Flower Tent 1",
    show_telemetry: true,
    lung_room_path: "",
    language: "en",
  });
  await settle(el);
  emitTelemetry(
    makeStatusTelemetryPayload({
      stability_entity_id: null,
      co2_ppm: null,
      co2_unavailable: true,
      co2_entity_id: "sensor.co2_raw",
      live_power_w: null,
      live_power_unavailable: true,
      live_power_entity_id: "sensor.pwr_raw",
      door_open: true,
      door_entity_id: null,
      lung_room: {
        room_name: "Grow Room",
        temp_c: 20.8,
        rh_pct: 47,
        moisture_delta_g_m3: 1.0,
        status_entity_id: "sensor.grow_room_status",
        navigation_path: null,
      },
      actuators: [
        makeStatusActuatorChip({
          entity_id: undefined,
          control_state: "excluded",
          actual_is_on: false,
          actual_label: "Off",
        }),
      ],
    }),
  );
  await settle(el);
  const staticStab = requireEl(root, '[data-telemetry="stability"]');
  assert.equal(staticStab.tagName, "SPAN");
  assert.ok(
    getText(requireEl(staticStab, ".kc-sr-only")).includes(
      STATUS_CARD_I18N.en.stability_tooltip_optimal,
    ),
  );
  assert.ok(getText(requireEl(root, '[data-telemetry="co2"]')).includes("CO₂ offline"));
  assert.ok(getText(requireEl(root, '[data-telemetry="power"]')).includes("Power offline"));
  requireEl<HTMLButtonElement>(root, '[data-telemetry="lung-room"]').click();
  assert.deepEqual(moreInfoEntities, ["sensor.grow_room_status"]);

  const staticAct = requireEl(root, '[data-actuator-role="exhaust_fan"]');
  assert.equal(staticAct.tagName, "SPAN");
  assert.equal(getText(requireEl(staticAct, ".kc-sr-only")), " — Paused");

  // Static Lung Room row when neither navigation_path nor status_entity_id is available
  emitTelemetry(
    makeStatusTelemetryPayload({
      lung_room: {
        room_name: "Static Room",
        temp_c: 21.0,
        rh_pct: 50,
        moisture_delta_g_m3: null,
        status_entity_id: null,
        navigation_path: null,
      },
      co2_ppm: null,
      co2_unavailable: true,
      co2_entity_id: null,
      live_power_w: null,
      live_power_unavailable: true,
      live_power_entity_id: null,
    }),
  );
  await settle(el);
  const staticLung = requireEl(root, '[data-telemetry="lung-room"]');
  assert.equal(staticLung.tagName, "DIV");
  assert.ok(staticLung.classList.contains("is-static"));

  // 4. Disabling show_telemetry tears down subscription and clears stale cached telemetry
  const prevUnsubs = unsubCount;
  el.setConfig({
    entity: "sensor.flower_tent_1_status",
    growbox: "Tent B",
    show_telemetry: false,
    language: "en",
  });
  await settle(el);
  assert.equal(unsubCount, prevUnsubs + 1);
  assert.equal(root.querySelector("[data-telemetry-block]"), null);

  // Re-enabling show_telemetry on Tent B must show skeleton (never flash stale Tent A data)
  el.setConfig({
    entity: "sensor.flower_tent_1_status",
    growbox: "Tent B",
    show_telemetry: true,
    language: "en",
  });
  await settle(el);
  requireEl(root, ".st-telemetry-skel");
  assert.equal(root.querySelector('[data-telemetry="lung-room"]'), null);
});

test("status-card formats German telemetry metrics, Lung-Room strip, actuator ARIA, and region labels", async () => {
  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.flower_tent_1_status",
      growbox: "Blütezelt 1",
      show_telemetry: true,
      language: "de",
    },
    hass: createMockHass({
      language: "de",
      states: {
        "sensor.flower_tent_1_status": {
          state: "optimal",
          attributes: { status_reason: "Alles im Zielband" },
        },
      },
      payload: makeStatusTelemetryPayload({
        language: "de",
        stability_current_pct: 95.5,
        stability_run_avg_pct: 92.4,
        co2_ppm: 1240,
        live_power_w: 1342,
        quiet_hours_active: true,
        door_open: true,
        lung_room: {
          room_name: "Grow-Raum",
          temp_c: 20.8,
          rh_pct: 47,
          moisture_delta_g_m3: 1.0,
          cooling_feasible: true,
          drying_feasible: true,
          status_entity_id: "sensor.grow_room_status",
          navigation_path: "/kraut-control/lung-rooms",
        },
        actuators: [
          makeStatusActuatorChip({
            role_label: "Abluft",
            name: "Abluft-Lüfter",
            control_state: "excluded",
            actual_is_on: false,
            actual_label: "Aus",
          }),
        ],
      }),
    }).hass,
  });

  const root = getShadowRoot(el);
  const telBlock = requireEl(root, '[data-telemetry-block="true"]');
  assert.equal(
    requireEl(telBlock, ".st-telemetry-row").getAttribute("aria-label"),
    STATUS_CARD_I18N.de.telemetry_region_label,
  );
  assert.equal(
    requireEl(telBlock, ".st-actuators-row").getAttribute("aria-label"),
    STATUS_CARD_I18N.de.actuators_region_label,
  );

  const stabEl = requireEl<HTMLButtonElement>(root, '[data-telemetry="stability"]');
  assert.ok(getText(stabEl).includes("Stabilität"));
  assert.ok(getText(stabEl).includes("95,5\u00a0%"));
  assert.ok(getText(stabEl).includes("Ø 92,4\u00a0%"));
  assert.equal(
    stabEl.getAttribute("aria-label"),
    `Stabilität 95,5\u00a0% · Ø 92,4\u00a0% – ${STATUS_CARD_I18N.de.stability_tooltip_optimal}`,
  );

  assert.ok(getText(requireEl(root, '[data-telemetry="co2"]')).includes("1.240\u00a0ppm"));
  assert.ok(getText(requireEl(root, '[data-telemetry="power"]')).includes("1.342\u00a0W"));
  assert.ok(
    getText(requireEl(root, '[data-telemetry="quiet-hours"]')).includes(
      STATUS_CARD_I18N.de.quiet_hours_active,
    ),
  );
  assert.ok(
    getText(requireEl(root, '[data-telemetry="door-open"]')).includes(
      STATUS_CARD_I18N.de.door_open,
    ),
  );

  const lungEl = requireEl<HTMLButtonElement>(root, '[data-telemetry="lung-room"]');
  assert.ok(getText(lungEl).includes("Grow-Raum"));
  assert.ok(getText(lungEl).includes("20,8\u00a0°C · 47,0\u00a0% · Δ +1,0\u00a0g/m³"));
  assert.equal(
    lungEl.getAttribute("aria-label"),
    `Grow-Raum · 20,8\u00a0°C · 47,0\u00a0% · Δ +1,0\u00a0g/m³ · ${STATUS_CARD_I18N.de.lung_room_can_cool_dry}`,
  );

  const actEl = requireEl<HTMLButtonElement>(root, '[data-actuator-role="exhaust_fan"]');
  assert.equal(actEl.getAttribute("aria-label"), "Abluft Aus – Pausiert");
});

test("status-card guards display-only setConfig after hydration, avoids double WS subscribe, and surfaces telemetry error retry", async () => {
  let phaseTipCalls = 0;
  let telemetrySubCalls = 0;

  const mock = createMockHass({
    language: "en",
    states: {
      "sensor.tent_a_status": {
        state: "optimal",
        attributes: { status_reason: "In band" },
      },
    },
    subscribe: {
      subscribeMessage: async (cb, msg) => {
        if (msg.type === "kraut_control/subscribe_status_telemetry") {
          telemetrySubCalls += 1;
          (cb as (payload: unknown) => void)(makeStatusTelemetryPayload({ growbox: "Tent A" }));
        }
        return () => undefined;
      },
    },
    callWS: async (msg) => {
      if (msg.type === "kraut_control/phase_tip") {
        phaseTipCalls += 1;
        return {
          found: true,
          status_entity_id: "sensor.tent_a_status",
        } satisfies Partial<PhaseTipPayload>;
      }
      return makeStatusTelemetryPayload({ growbox: "Tent A" });
    },
  });

  const el = await mountCard(KrautControlStatusCard, {
    config: { growbox: "Tent A", show_telemetry: true, language: "en" },
    hass: mock.hass,
  });
  const root = getShadowRoot(el);

  // Subsequent hass tick after hydration must NOT mutate telemetry WS params or double-subscribe
  el.hass = { ...mock.hass };
  await settle(el);
  assert.equal(phaseTipCalls, 1);
  assert.equal(telemetrySubCalls, 1);

  // Display-only setConfig (editing card title) must NOT wipe _resolvedEntity or fire WS calls
  el.setConfig({ growbox: "Tent A", name: "Edited Title", show_telemetry: true, language: "en" });
  await settle(el);
  assert.equal(phaseTipCalls, 1);
  assert.equal(telemetrySubCalls, 1);
  assert.equal(root.querySelector(".st-skel-wrap"), null);
  requireEl(root, '[data-telemetry-block="true"]');

  // Fallback callWS failure surfaces subtle inline retry row while keeping Tier 2 status visible
  let failOnce = true;
  const errEl = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.tent_a_status",
      growbox: "Tent A",
      show_telemetry: true,
      language: "en",
    },
    hass: createMockHass({
      language: "en",
      states: {
        "sensor.tent_a_status": {
          state: "optimal",
          attributes: { status_reason: "In band" },
        },
      },
      callWS: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error("telemetry_offline");
        }
        return makeStatusTelemetryPayload({ growbox: "Tent A" });
      },
    }).hass,
  });
  const errRoot = getShadowRoot(errEl);
  requireEl(errRoot, ".st-primary-btn");
  const errBlock = requireEl(errRoot, '[data-telemetry-error="true"]');
  const errStatus = requireEl(errBlock, '.st-telemetry-error[role="status"]');
  assert.equal(errStatus.getAttribute("aria-live"), "polite");
  assert.ok(getText(errStatus).includes(STATUS_CARD_I18N.en.telemetry_error));
  const retryBtn = requireEl<HTMLButtonElement>(errBlock, '[data-action="retry-telemetry"]');
  retryBtn.click();
  await settle(errEl);
  requireEl(errRoot, '[data-telemetry-block="true"]');
});

test("status-card Lung Room context_links stay Zero-WS, navigate cleanly, and fall back to context_subtitle", async () => {
  const { navPaths } = captureWindowEvents();
  const mock = createMockHass({
    language: "en",
    states: {
      "sensor.basement_room_status": {
        state: "optimal",
        attributes: { status_reason: "Room climate stable" },
      },
    },
    payload: {},
    subscribe: "manual",
  });

  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.basement_room_status",
      name: "Basement Room",
      context_subtitle: "Connected tents: Flower Tent 1, Drying Tent 60/60",
      context_links: [
        { label: "Flower Tent 1", path: "/kraut-control/flower_tent_1" },
        { label: "Drying Tent 60/60", path: "/kraut-control/drying_tent_60_60" },
      ],
      language: "en",
    },
    hass: mock.hass,
  });

  // Zero WS traffic for Lung Room status-card
  assert.equal(mock.wsCalls.length, 0);
  assert.equal(mock.subMessages.length, 0);
  // 2 base + 1 context_links row = 3
  assert.equal(el.getCardSize(), 3);

  const root = getShadowRoot(el);
  const linkGroup = requireEl(root, ".st-context-links");
  assert.equal(linkGroup.getAttribute("role"), "group");
  assert.equal(linkGroup.getAttribute("aria-label"), "Linked growboxes");
  // context_subtitle is suppressed while context_links are present
  assert.ok(!getText(requireEl(root, ".st-reason")).includes("Connected tents:"));

  const linkBtns = [...root.querySelectorAll<HTMLButtonElement>(".st-context-link-btn")];
  assert.equal(linkBtns.length, 2);
  // WCAG 2.5.3 Label-in-Name: omit redundant aria-label so accessible name equals visible growbox label
  assert.equal(linkBtns[0].getAttribute("aria-label"), null);
  assert.equal(linkBtns[0].title, "Open Flower Tent 1");
  assert.equal(linkBtns[0].dataset.contextLinkPath, "/kraut-control/flower_tent_1");
  assert.equal(
    requireEl(linkBtns[0], ".st-context-link-chev").getAttribute("icon"),
    "mdi:chevron-right",
  );
  linkBtns[1].click();
  assert.deepEqual(navPaths, ["/kraut-control/drying_tent_60_60"]);

  // Empty context_links falls back cleanly to context_subtitle (still Zero-WS)
  el.setConfig({
    entity: "sensor.basement_room_status",
    name: "Basement Room",
    context_subtitle: "Connected tents: Flower Tent 1",
    context_links: [],
    language: "en",
  });
  await settle(el);
  assert.equal(mock.wsCalls.length, 0);
  assert.equal(mock.subMessages.length, 0);
  assert.equal(el.getCardSize(), 2);
  assert.equal(root.querySelector(".st-context-links"), null);
  assert.ok(getText(requireEl(root, ".st-reason")).includes("Connected tents: Flower Tent 1"));
});

test("status-card prefers rich telemetry.alerts, uses mdi:chevron-right for nav alerts, and mounts Lung Room tooltip as non-nested sibling", async () => {
  const { navPaths } = captureWindowEvents();
  const richPayload = makeStatusTelemetryPayload({
    growbox: "Flower Tent 1",
    entry_id: "entry_rich",
    lung_room: {
      room_name: "Grow Room",
      temp_c: 20.8,
      rh_pct: 46.5,
      moisture_delta_g_m3: 1.2,
      cooling_feasible: true,
      drying_feasible: true,
      status_entity_id: "sensor.grow_room_status",
    },
    carbon_filter_replace: {
      status: "replace",
      severity: "warning",
      wear_pct: 96,
      wear_hours: 7700,
      max_hours: 8000,
      detail: "7,700 / 8,000 h (96%)",
      entity_id: "sensor.t1_akf",
      navigation_path: "/kraut-control/flower_tent_1-journal",
    },
    alerts: [
      {
        kind: "lung_room_mold_risk",
        severity: "error",
        title: "Mold risk",
        detail: "65.2% RH ≥ 64%",
        entity_id: "binary_sensor.t1_mold",
        navigation_path: "/kraut-control/flower_tent_1-devices",
      },
      {
        kind: "carbon_filter_replace",
        severity: "warning",
        title: "Replace carbon filter",
        detail: "7,700 / 8,000 h (96%)",
        entity_id: "sensor.t1_akf",
        navigation_path: "/kraut-control/flower_tent_1-journal",
      },
    ],
  });

  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.t1_status",
      growbox: "Flower Tent 1",
      show_telemetry: true,
      lung_room_path: "/kraut-control/lung-rooms",
      alerts: [
        {
          entity: "binary_sensor.t1_mold",
          kind: "lung_room_mold_risk",
          severity: "error",
          name: "Legacy entity alert",
        },
      ],
      language: "en",
    },
    hass: createMockHass({
      language: "en",
      states: {
        "sensor.t1_status": { state: "optimal", attributes: { status_reason: "Active" } },
        "binary_sensor.t1_mold": { state: "on" },
      },
      payload: richPayload,
    }).hass,
  });

  const root = getShadowRoot(el);
  // Rich telemetry.alerts replaces legacy entity-level alert and deduplicates carbon_filter_replace
  const alertBtns = [...root.querySelectorAll<HTMLButtonElement>(".st-alert-item")];
  assert.equal(alertBtns.length, 2);
  assert.ok(getText(alertBtns[0]).includes("65.2% RH ≥ 64%"));
  assert.ok(!getText(alertBtns[0]).includes("Legacy entity alert"));
  assert.equal(
    requireEl(alertBtns[0], ".st-alert-affordance").getAttribute("icon"),
    "mdi:chevron-right",
  );
  assert.equal(
    requireEl(alertBtns[1], ".st-alert-affordance").getAttribute("icon"),
    "mdi:chevron-right",
  );

  // Clicking carbon_filter_replace alert navigates to Run & journal subview and queues AKF handoff
  alertBtns[1].click();
  assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");
  assert.deepEqual(consumeRunHandoff("entry_rich"), {
    entryId: "entry_rich",
    tab: "overview",
    scrollTo: "akf",
  });

  // Lung Room row shows 1-decimal RH and mounts <kc-tooltip> as a sibling (NEVER nested in <button>)
  const lungWrap = requireEl(root, ".st-lung-wrap.has-tip");
  assert.ok(getText(lungWrap).includes("46.5%"));
  assert.equal(lungWrap.querySelector("button kc-tooltip"), null);
  requireEl(lungWrap, ":scope > kc-tooltip.st-lung-tip");
});

test("status-card helpers cover devices/journal/lung_room overrides, error_above escalation, malformed context_links, and action hint targets", () => {
  const en = STATUS_CARD_I18N.en;

  // 1. error_above escalates entity-only carbon_filter_replace alerts from warning -> error
  const warnOnly = collectActiveAlerts(
    [
      {
        entity: "sensor.akf_wear",
        kind: "carbon_filter_replace",
        severity: "warning",
        above: 7600,
        error_above: 8000,
      },
    ],
    { "sensor.akf_wear": { state: "7750.0", attributes: {} } },
    en,
  );
  assert.equal(warnOnly.length, 1);
  assert.equal(warnOnly[0].severity, "warning");

  const escalated = collectActiveAlerts(
    [
      {
        entity: "sensor.akf_wear",
        kind: "carbon_filter_replace",
        severity: "warning",
        above: 7600,
        error_above: 8000,
      },
      {
        entity: "binary_sensor.degraded",
        kind: "sensor_degraded",
        severity: "warning",
      },
    ],
    {
      "sensor.akf_wear": { state: "8000.0", attributes: {} },
      "binary_sensor.degraded": { state: "on", attributes: {} },
    },
    en,
  );
  assert.equal(escalated.length, 2);
  assert.equal(escalated[0].kind, "carbon_filter_replace");
  assert.equal(escalated[0].severity, "error");

  // 2. resolveTelemetryAlerts honors explicit devices_path, journal_path, and lung_room_path overrides
  const rawAlerts = [
    {
      kind: "device_fault" as const,
      severity: "error" as const,
      title: "Fault",
      detail: "Fan offline",
      entity_id: "binary_sensor.fault",
      navigation_path: "/kraut-control/tent-1-devices",
    },
    {
      kind: "sensor_degraded" as const,
      severity: "warning" as const,
      title: "Degraded",
      detail: "",
      entity_id: "binary_sensor.degraded",
      navigation_path: "/kraut-control/tent-1-devices",
    },
    {
      kind: "carbon_filter_replace" as const,
      severity: "warning" as const,
      title: "Replace filter",
      detail: "96%",
      entity_id: null,
      navigation_path: "/kraut-control/tent-1-journal",
    },
    {
      kind: "lung_room_mold_risk" as const,
      severity: "error" as const,
      title: "Mold risk",
      detail: "68% RH",
      entity_id: "binary_sensor.room_mold",
      navigation_path: "/kraut-control/lung-rooms",
    },
  ];
  const relOverrides = resolveTelemetryAlerts(rawAlerts, {
    devicesPathOverride: "tent-1-devices",
    journalPathOverride: "tent-1-journal",
    lungRoomPathOverride: "lung-rooms",
  });
  assert.equal(
    relOverrides.find((a) => a.kind === "device_fault")?.navigationPath,
    "tent-1-devices",
  );
  assert.equal(
    relOverrides.find((a) => a.kind === "sensor_degraded")?.navigationPath,
    "tent-1-devices",
  );
  assert.equal(
    relOverrides.find((a) => a.kind === "carbon_filter_replace")?.navigationPath,
    "tent-1-journal",
  );
  assert.equal(
    relOverrides.find((a) => a.kind === "lung_room_mold_risk")?.navigationPath,
    "lung-rooms",
  );

  // Explicit null overrides clear navigationPath (e.g. sidebar_enabled=False)
  const nullOverrides = resolveTelemetryAlerts(rawAlerts, {
    devicesPathOverride: null,
    journalPathOverride: null,
    lungRoomPathOverride: null,
  });
  for (const item of nullOverrides) {
    assert.equal(item.navigationPath, undefined);
  }

  // mergeTelemetryCarbonFilterAlert honors journalPathOverride
  const mergedNull = mergeTelemetryCarbonFilterAlert(
    [],
    {
      wear_hours: 7800,
      max_hours: 8000,
      wear_pct: 97,
      status: "replace",
      severity: "warning",
      detail: "97%",
      entity_id: null,
      navigation_path: "/kraut-control/tent-1-journal",
    },
    en,
    "/kraut-control/tent-1-journal",
    { journalPathOverride: null },
  );
  assert.equal(mergedNull.length, 1);
  assert.equal(mergedNull[0].navigationPath, undefined);

  // 3. normalizeContextLinks skips malformed inputs and trims valid ones
  assert.deepEqual(normalizeContextLinks(null), []);
  assert.deepEqual(normalizeContextLinks("not-an-array"), []);
  assert.deepEqual(
    normalizeContextLinks([
      null,
      42,
      "bad",
      { label: "   ", path: "/a" },
      { label: "No path", path: "  " },
      { label: 123, path: "/b" },
      { label: "  Tent 1 ", path: "  tent-1  " },
    ]),
    [{ label: "Tent 1", path: "tent-1" }],
  );

  // 4. resolveActionHintTarget maps all hint families and handles missing paths
  const paths = {
    journalPath: "tent-1-journal",
    lungRoomPath: "lung-rooms",
    devicesPath: "tent-1-devices",
  };
  assert.deepEqual(resolveActionHintTarget("check_filter", paths, en), {
    kind: "akf",
    path: "tent-1-journal",
    title: en.open_journal,
  });
  assert.deepEqual(resolveActionHintTarget("open_window_cool", paths, en), {
    kind: "lung_room",
    path: "lung-rooms",
    title: en.open_lung_rooms,
  });
  assert.deepEqual(resolveActionHintTarget("open_window_dry", paths, en), {
    kind: "lung_room",
    path: "lung-rooms",
    title: en.open_lung_rooms,
  });
  assert.deepEqual(resolveActionHintTarget("close_window_heat", paths, en), {
    kind: "lung_room",
    path: "lung-rooms",
    title: en.open_lung_rooms,
  });
  assert.deepEqual(resolveActionHintTarget("raise_light", paths, en), {
    kind: "devices",
    path: "tent-1-devices",
    title: en.open_devices,
  });
  assert.deepEqual(resolveActionHintTarget("refill_or_empty_appliance", paths, en), {
    kind: "devices",
    path: "tent-1-devices",
    title: en.open_devices,
  });
  assert.equal(resolveActionHintTarget("unknown_hint", paths, en), null);
  assert.equal(resolveActionHintTarget("raise_light", { devicesPath: null }, en), null);
});

test("status-card handles path overrides, static non-interactive alerts, empty telemetry.alerts precedence, sidebar_enabled=False, and fallback alert watch", async () => {
  window.history.replaceState(null, "", "/lovelace/flower-tent-1");
  const { navPaths, moreInfoEntities } = captureWindowEvents();
  let wsCalls = 0;
  let activePayload = makeStatusTelemetryPayload({
    entry_id: "e_custom",
    growbox: "Flower Tent 1",
    devices_path: "/kraut-control/flower_tent_1-devices",
    journal_path: "/kraut-control/flower_tent_1-journal",
    settings_path: "/kraut-control/settings",
    // telemetry.alerts without carbon_filter_replace -> merged with telemetry.carbon_filter_replace
    alerts: [
      {
        kind: "device_fault",
        severity: "error",
        title: "Exhaust fault",
        detail: "Offline",
        entity_id: "binary_sensor.t1_fault",
        navigation_path: "/kraut-control/flower_tent_1-devices",
      },
      {
        kind: "lung_room_mold_risk",
        severity: "error",
        title: "Room mold",
        detail: "68% RH",
        entity_id: "binary_sensor.room_mold",
        navigation_path: "/kraut-control/lung-rooms",
      },
    ],
    carbon_filter_replace: {
      wear_hours: 7800,
      max_hours: 8000,
      wear_pct: 97,
      status: "replace",
      severity: "warning",
      detail: "7,800 / 8,000 h (97%)",
      entity_id: "sensor.t1_akf_wear",
      navigation_path: "/kraut-control/flower_tent_1-journal",
    },
  });

  const buildHass = (faultState: string, akfState: string): HomeAssistant =>
    createMockHass({
      language: "en",
      user: { is_admin: true },
      states: {
        "sensor.t1_status": {
          state: "out_of_range",
          attributes: {
            excluded_actuators_count: 1,
            excluded_actuator_names: ["Exhaust"],
            limited_actuators: [
              {
                role: "exhaust_fan",
                role_label: "Exhaust",
                kind: "user_max",
                unconstrained_pct: 90,
                applied_pct: 60,
                relevant: true,
              },
            ],
            action_hints: [
              {
                code: "raise_light",
                severity: "warning",
                title: "Raise grow light",
                detail: "Canopy hot",
              },
            ],
          },
        },
        "binary_sensor.t1_fault": { state: faultState },
        "binary_sensor.room_mold": { state: "on" },
        "sensor.t1_akf_wear": { state: akfState },
      },
      callWS: async () => {
        wsCalls += 1;
        return activePayload;
      },
    }).hass;

  // 1. Custom relative devices_path / journal_path overrides + lung_room_path: null
  const el = await mountCard(KrautControlStatusCard, {
    config: {
      entity: "sensor.t1_status",
      growbox: "Flower Tent 1",
      show_telemetry: true,
      devices_path: "tent-1-devices",
      journal_path: "tent-1-journal",
      lung_room_path: null,
      alerts: [
        { entity: "binary_sensor.t1_fault", kind: "device_fault" },
        { entity: "sensor.t1_akf_wear", kind: "carbon_filter_replace", above: 7600 },
      ],
      language: "en",
    },
    hass: buildHass("off", "7800"),
  });

  const root = getShadowRoot(el);
  assert.equal(wsCalls, 1);

  // Merged carbon_filter_replace uses config.journal_path override; device_fault uses devices_path
  const faultBtn = requireEl<HTMLButtonElement>(root, 'button[data-alert-kind="device_fault"]');
  const akfBtn = requireEl<HTMLButtonElement>(
    root,
    'button[data-alert-kind="carbon_filter_replace"]',
  );
  const moldBtn = requireEl<HTMLButtonElement>(
    root,
    'button[data-alert-kind="lung_room_mold_risk"]',
  );
  faultBtn.click();
  assert.equal(navPaths.at(-1), "/lovelace/tent-1-devices");
  akfBtn.click();
  assert.equal(navPaths.at(-1), "/lovelace/tent-1-journal");
  // lung_room_path: null drops navigationPath so mold alert falls back to more-info with mdi:open-in-new
  assert.equal(requireEl(moldBtn, ".st-alert-affordance").getAttribute("icon"), "mdi:open-in-new");
  moldBtn.click();
  assert.equal(moreInfoEntities.at(-1), "binary_sensor.room_mold");

  // Display-only devices_path / journal_path update must NOT refetch WS
  const wsBeforeDisplay = wsCalls;
  el.setConfig({
    entity: "sensor.t1_status",
    growbox: "Flower Tent 1",
    show_telemetry: true,
    devices_path: "tent-1-devices-v2",
    journal_path: "tent-1-journal-v2",
    lung_room_path: null,
    alerts: [
      { entity: "binary_sensor.t1_fault", kind: "device_fault" },
      { entity: "sensor.t1_akf_wear", kind: "carbon_filter_replace", above: 7600 },
    ],
    language: "en",
  });
  await settle(el);
  assert.equal(wsCalls, wsBeforeDisplay);

  // 2. callWS fallback watches config.alerts entity transitions AND carbon_filter_replace.entity_id
  el.hass = buildHass("on", "7800");
  await settle(el);
  assert.equal(wsCalls, wsBeforeDisplay + 1);
  el.hass = buildHass("on", "8050");
  await settle(el);
  assert.equal(wsCalls, wsBeforeDisplay + 2);

  // 3. sidebar_enabled=False (settings_path: null, devices_path: null, journal_path: null) +
  //    entity-less AKF alert renders non-interactive <div class="... is-static"> without affordance/tooltip
  activePayload = makeStatusTelemetryPayload({
    entry_id: "e_nosb",
    growbox: "Flower Tent 1",
    devices_path: null,
    journal_path: null,
    settings_path: null,
    alerts: [],
    carbon_filter_replace: {
      wear_hours: 8100,
      max_hours: 8000,
      wear_pct: 101,
      status: "replace",
      severity: "error",
      detail: "8,100 / 8,000 h (101%)",
      entity_id: null,
      navigation_path: null,
    },
  });
  el.setConfig({
    entity: "sensor.t1_status",
    growbox: "Flower Tent 1",
    show_telemetry: true,
    devices_path: null,
    journal_path: null,
    alerts: [{ entity: "binary_sensor.t1_fault", kind: "device_fault" }],
    language: "en",
  });
  el.hass = buildHass("on", "8100");
  await settle(el);

  // Static AKF alert is a <div> (not a dead <button>), has .is-static, no affordance icon, no title
  const staticAkf = requireEl(
    root,
    'div.st-alert-item.is-static[data-alert-kind="carbon_filter_replace"]',
  );
  assert.equal(root.querySelector('button[data-alert-kind="carbon_filter_replace"]'), null);
  assert.equal(staticAkf.querySelector(".st-alert-affordance"), null);
  assert.equal(staticAkf.getAttribute("title"), null);
  // telemetry.alerts: [] superseded legacy config.alerts (device_fault is NOT rendered)
  assert.equal(root.querySelector('[data-alert-kind="device_fault"]'), null);
  // sidebar_enabled=False -> Limited chip, Paused chip, and action hint are non-navigable
  assert.equal(root.querySelector("button[data-limited-settings]"), null);
  requireEl(root, "span[data-limited-settings]");
  assert.equal(root.querySelector("button[data-paused-count]"), null);
  requireEl(root, "span[data-paused-count]");
  assert.equal(root.querySelector('[data-action="navigate-hint"]'), null);
});
