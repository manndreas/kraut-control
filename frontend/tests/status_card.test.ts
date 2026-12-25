import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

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
import { formatPriorityBadge, resolveStatusPresentation } from "../src/shared/status.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeStatusActuatorChip, makeStatusTelemetryPayload } from "./fixtures/payloads.ts";

test("status card helpers map every ControllerStatus tone/icon, priority badge, and resume visibility", () => {
  const expectedTones: Record<string, string> = {
    optimal: "green",
    cooling_passive: "blue",
    cooling_active: "blue",
    heating: "blue",
    humidifying: "blue",
    dehumidifying: "blue",
    pre_dark_purge: "blue",
    out_of_range: "amber",
    paused_door_open: "amber",
    paused_window_open: "amber",
    paused_maintenance: "amber",
    inspection_light: "amber",
    manual_override: "orange",
    emergency_leak_lockout: "red",
    emergency_thermal_cutoff: "red",
    fault_empty_tank: "red",
    advisor_observing: "cyan",
    standby: "grey",
    unknown: "grey",
    unavailable: "grey",
  };
  for (const [state, tone] of Object.entries(expectedTones)) {
    const pres = resolveStatusPresentation(state);
    assert.equal(pres.tone, tone, `unexpected tone for ${state}`);
    assert.ok(pres.icon.startsWith("mdi:"), `missing mdi icon for ${state}`);
  }
  assert.deepEqual(resolveStatusPresentation(null), { tone: "grey", icon: "mdi:power-standby" });
  assert.deepEqual(resolveStatusPresentation(undefined), {
    tone: "grey",
    icon: "mdi:power-standby",
  });
  assert.deepEqual(resolveStatusPresentation("future_mode"), {
    tone: "grey",
    icon: "mdi:power-standby",
  });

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

test("Lit Status card renders multi-line reason, priority tooltip, Resume Autopilot button, and more-info", async () => {
  const serviceCalls: Array<{ domain: string; service: string; data: unknown }> = [];
  const notifications: string[] = [];
  const moreInfoEntities: string[] = [];
  const onNotif = (ev: Event): void => {
    notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  const onMoreInfo = (ev: Event): void => {
    moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("hass-notification", onNotif);
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
    el.setConfig({
      entity: "sensor.growbox_andi_controller_status",
      resume_entity: "button.growbox_andi_resume_autopilot",
    });

    const baseHass: HomeAssistant = {
      locale: { language: "de" },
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
      callWS: async <T>(): Promise<T> => ({}) as T,
      callService: async (domain, service, data) => {
        serviceCalls.push({ domain, service, data });
      },
    };
    el.hass = baseHass;
    await settle(el);

    const root = el.shadowRoot!;
    assert.ok(root.querySelector("ha-card.tone-amber"));
    assert.ok(root.textContent!.includes("Außerhalb des Zielbands"));
    assert.ok(root.textContent!.includes("Zu trocken · kein Befeuchter aktiv"));
    const p2Badge = root.querySelector("kc-priority-badge") as
      | (HTMLElement & { updateComplete?: Promise<boolean> })
      | null;
    assert.ok(p2Badge, "expected kc-priority-badge");
    await settle(p2Badge);
    const p2Root = p2Badge.shadowRoot!;
    assert.ok((p2Root.textContent || "").includes("P2"));
    assert.ok(root.textContent!.includes("1 pausiert"));
    const p2Tooltip = p2Root.querySelector("kc-tooltip") as HTMLElement | null;
    assert.ok(p2Tooltip, "expected priority tooltip");
    // P2 must describe equipment & filter protection (not climate/VPD)
    assert.ok(
      (p2Root.textContent || "").includes("Geräte-"),
      "P2 tooltip must reflect equipment & filter protection",
    );

    const primaryBtn = root.querySelector(".st-primary-btn") as HTMLButtonElement;
    assert.ok(primaryBtn);
    primaryBtn.click();
    assert.deepEqual(moreInfoEntities, ["sensor.growbox_andi_controller_status"]);

    const resumeBtn = root.querySelector(
      '[data-action="resume-autopilot"]',
    ) as HTMLButtonElement | null;
    assert.ok(resumeBtn);
    resumeBtn.click();
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0].domain, "button");
    assert.equal(serviceCalls[0].service, "press");
    assert.deepEqual(serviceCalls[0].data, {
      entity_id: "button.growbox_andi_resume_autopilot",
    });
    assert.ok(notifications.includes("Autopilot fortgesetzt"));

    // Unrelated entity updates must NOT re-render the status card
    let updates = 0;
    const origUpdate = el.requestUpdate.bind(el);
    el.requestUpdate = (...args: Parameters<typeof origUpdate>) => {
      updates += 1;
      return origUpdate(...args);
    };
    el.hass = {
      ...baseHass,
      states: { ...baseHass.states, "sensor.other": { state: "42" } },
    };
    await settle(el);
    assert.equal(updates, 0);

    el.hass = {
      ...baseHass,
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
    assert.ok(root.querySelector("ha-card.tone-orange"));
    assert.ok(root.textContent!.includes("Manuelle Haltezeit: Steckdose Growlight"));

    // Failed resume extracts message from plain HA error objects (no "[object Object]")
    el.hass = {
      ...baseHass,
      states: {
        "sensor.growbox_andi_controller_status": {
          state: "paused_maintenance",
          attributes: { status_reason: "Wartungspause aktiv" },
        },
      },
      callService: async () => {
        throw { code: "unknown_error", message: "Service unavailable" };
      },
    };
    await settle(el);
    (root.querySelector('[data-action="resume-autopilot"]') as HTMLButtonElement).click();
    await settle(el);
    const alertBox = root.querySelector(".kc-alert.is-error");
    assert.ok(alertBox);
    assert.ok(alertBox.textContent!.includes("Service unavailable"));
    assert.ok(!alertBox.textContent!.includes("[object Object]"));
    (alertBox.querySelector(".kc-alert-dismiss") as HTMLButtonElement).click();
    await settle(el);
    assert.equal(root.querySelector(".kc-alert.is-error"), null);
  } finally {
    window.removeEventListener("hass-notification", onNotif);
    window.removeEventListener("hass-more-info", onMoreInfo);
    dismissFallbackToast();
  }
});

test("Status card waiting state, sizing, hass getter/setter, keyboard & icon more-info, and locales", async () => {
  const moreInfoEntities: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
    assert.equal(el.getCardSize(), 2);
    assert.equal(el.hass, null);

    el.setConfig(undefined as unknown as StatusCardConfig);
    await settle(el);
    assert.ok(el.shadowRoot!.querySelector("ha-card.tone-grey"));
    assert.ok(el.shadowRoot!.textContent!.includes("Waiting for KrautControl status…"));

    const waitHass: HomeAssistant = {
      locale: { language: "de" },
      states: {},
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    el.setConfig({ entity: "sensor.missing_status" });
    el.hass = waitHass;
    assert.equal(el.hass, waitHass);
    await settle(el);
    assert.ok(el.shadowRoot!.textContent!.includes("Warten auf KrautControl-Status…"));

    el.setConfig({
      entity: "sensor.tent_status",
      name: "Flower Tent Controller",
      language: "en",
    });
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": {
          state: "cooling_active",
          attributes: {
            status_reason: "Exhaust ramping up",
            active_priority: "P2_CLIMATE",
          },
        },
      },
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);

    const root = el.shadowRoot!;
    assert.ok(root.querySelector("ha-card.tone-blue"));
    const primaryBtn = root.querySelector(".st-primary-btn") as HTMLButtonElement;
    assert.ok(primaryBtn);
    assert.equal(primaryBtn.getAttribute("aria-label"), "Flower Tent Controller: Cooling (active)");
    primaryBtn.click();
    assert.deepEqual(moreInfoEntities, ["sensor.tent_status"]);

    // Without config.name, aria-label falls back to localized headingFallback
    el.setConfig({ entity: "sensor.tent_status", language: "en" });
    await settle(el);
    assert.equal(
      root.querySelector(".st-primary-btn")?.getAttribute("aria-label"),
      "Controller status: Cooling (active)",
    );

    el.hass = null;
    assert.equal(el.hass, null);
    await settle(el);
    assert.ok(root.querySelector(".kc-empty-state"));
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
  }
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

  // advisor_recommendation takes precedence over status_reason
  el.hass = buildHass({
    state: "advisor_observing",
    attributes: {
      advisor_recommendation: "Consider increasing exhaust minimum to 25%",
      status_reason: "Ignored while recommendation present",
    },
  });
  await settle(el);
  const root = el.shadowRoot!;
  assert.ok(root.querySelector("ha-card.tone-cyan"));
  assert.ok(root.textContent!.includes("Advisor observing"));
  assert.ok(root.textContent!.includes("Consider increasing exhaust minimum to 25%"));

  // advisor_observing with blank recommendation falls through to status_reason
  el.hass = buildHass({
    state: "advisor_observing",
    attributes: {
      advisor_recommendation: "   ",
      status_reason: "Monitoring room baseline",
    },
  });
  await settle(el);
  assert.ok(root.textContent!.includes("Monitoring room baseline"));

  el.hass = buildHass({
    state: "manual_override",
    attributes: { manual_override_names: ["Exhaust Fan", "Humidifier"] },
  });
  await settle(el);
  assert.ok(root.textContent!.includes("Manual hold: Exhaust Fan, Humidifier"));

  // manual_override without override names falls back to status_reason
  el.hass = buildHass({
    state: "manual_override",
    attributes: { manual_override_names: [], status_reason: "Manual switch toggle" },
  });
  await settle(el);
  assert.ok(root.textContent!.includes("Manual switch toggle"));

  // unavailable & unknown without status_reason show honest detail subtitle (no duplicate title)
  el.hass = buildHass({ state: "unavailable" });
  await settle(el);
  assert.ok(root.querySelector("ha-card.tone-grey"));
  assert.ok(root.textContent!.includes("Unavailable"));
  assert.ok(root.textContent!.includes("Waiting for KrautControl integration data."));

  el.hass = buildHass({ state: "unknown", attributes: {} });
  await settle(el);
  assert.ok(root.textContent!.includes("Unknown"));
  assert.ok(root.textContent!.includes("Waiting for KrautControl integration data."));

  // optimal without attributes omits subtitle, priority badge, chip, and resume button
  el.hass = buildHass({ state: "optimal" });
  await settle(el);
  assert.ok(root.querySelector("ha-card.tone-green"));
  assert.equal(root.querySelector(".st-reason"), null);
  assert.equal(root.querySelector(".st-prio"), null);
  assert.equal(root.querySelector("[data-paused-count]"), null);
  assert.equal(root.querySelector(".st-resume-btn"), null);

  // formatEntityState returning distinct formatted label is used
  el.hass = buildHass(
    { state: "heating", attributes: { status_reason: "Warming up" } },
    () => "Actively Heating Tent",
  );
  await settle(el);
  assert.equal(root.querySelector(".st-state-title")?.textContent?.trim(), "Actively Heating Tent");

  // formatEntityState returning raw state falls back to bilingual map
  el.hass = buildHass({ state: "cooling_passive" }, (st) => st.state);
  await settle(el);
  assert.equal(
    root.querySelector(".st-state-title")?.textContent?.trim(),
    "Cooling (passive exhaust)",
  );

  // formatEntityState throwing falls back to bilingual map
  el.hass = buildHass({ state: "dehumidifying" }, () => {
    throw new Error("formatter unavailable");
  });
  await settle(el);
  assert.equal(root.querySelector(".st-state-title")?.textContent?.trim(), "Dehumidifying");

  // Unknown custom state not in locale map falls back to raw state string
  el.hass = buildHass({
    state: "custom_future_state",
    attributes: { excluded_actuators_count: 1, excluded_actuator_names: "not-an-array" },
  });
  await settle(el);
  assert.equal(root.querySelector(".st-state-title")?.textContent?.trim(), "custom_future_state");
  // Non-array excluded_actuator_names renders paused chip without tooltip
  assert.ok(root.querySelector("[data-paused-count]"));
  assert.equal(root.querySelector("[data-paused-count] kc-tooltip"), null);
});

test("Status card Resume button supports callWS fallback, busy-guard, and missing service transport", async () => {
  const notifications: string[] = [];
  const onNotif = (ev: Event): void => {
    notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onNotif);

  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
    el.setConfig({
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "en",
    });

    // 1. callWS fallback when callService is absent
    const wsCalls: Array<Record<string, unknown>> = [];
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": {
          state: "paused_door_open",
          attributes: { status_reason: "Door open" },
        },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsCalls.push(msg);
        return {} as T;
      },
    };
    await settle(el);
    (el.shadowRoot!.querySelector('[data-action="resume-autopilot"]') as HTMLButtonElement).click();
    await settle(el);
    assert.equal(wsCalls.length, 1);
    assert.deepEqual(wsCalls[0], {
      type: "call_service",
      domain: "button",
      service: "press",
      service_data: { entity_id: "button.tent_resume" },
    });
    assert.ok(notifications.includes("Autopilot resumed"));

    // 2. Busy-guard ignores double click while in-flight
    let resolveService!: () => void;
    let serviceCount = 0;
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": {
          state: "inspection_light",
          attributes: { status_reason: "Inspection active" },
        },
      },
      callWS: async <T>(): Promise<T> => ({}) as T,
      callService: () => {
        serviceCount += 1;
        return new Promise<void>((resolve) => {
          resolveService = resolve;
        });
      },
    };
    await settle(el);
    const btn = el.shadowRoot!.querySelector(
      '[data-action="resume-autopilot"]',
    ) as HTMLButtonElement;
    btn.click();
    await settle(el);
    assert.equal(btn.disabled, true);
    // Programmatically dispatch click event even while disabled to exercise _busy guard
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    assert.equal(serviceCount, 1);
    resolveService();
    await settle(el);
    assert.equal(btn.disabled, false);

    // 3. Neither callService nor callWS present surfaces an explicit error instead of succeeding silently
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": {
          state: "paused_window_open",
          attributes: {},
        },
      },
    } as unknown as HomeAssistant;
    await settle(el);
    (el.shadowRoot!.querySelector('[data-action="resume-autopilot"]') as HTMLButtonElement).click();
    await settle(el);
    const transportErr = el.shadowRoot!.querySelector(".kc-alert.is-error");
    assert.ok(transportErr?.textContent?.includes("service transport unavailable"));
  } finally {
    window.removeEventListener("hass-notification", onNotif);
    dismissFallbackToast();
  }
});

test("Status card auto-hydrates entity via WS with retry cooldown, error recovery, and stale-seq guard", async () => {
  const el = await mountCard(KrautControlStatusCard, { settle: false });

  const nowSpy = vi.spyOn(Date, "now");
  let fakeNow = 1_000_000;
  nowSpy.mockImplementation(() => fakeNow);

  try {
    // 1. Missing callWS returns early without error
    el.setConfig({ growbox: "Tent A" });
    el.hass = { locale: { language: "en" }, states: {} } as unknown as HomeAssistant;
    await settle(el);
    assert.ok(el.shadowRoot!.querySelector(".kc-empty-state"));

    // 2. setConfig after hass triggers hydration with growbox and resolves entity
    const wsCalls: Array<Record<string, unknown>> = [];
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_a_status": {
          state: "optimal",
          attributes: { status_reason: "All climate targets met", active_priority: "P3" },
        },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsCalls.push(msg);
        return { found: true, status_entity_id: "sensor.tent_a_status" } as PhaseTipPayload as T;
      },
    };
    el.setConfig({ growbox: "Tent A" });
    await settle(el);
    assert.ok(wsCalls.some((m) => m.type === "kraut_control/phase_tip" && m.growbox === "Tent A"));
    assert.ok(el.shadowRoot!.querySelector("ha-card.tone-green"));
    assert.ok(el.shadowRoot!.textContent!.includes("All climate targets met"));

    // 3. Not-found sets 15s cooldown; same key skips retry until expiry or language change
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
        callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
          notFoundCalls += 1;
          assert.equal(msg.growbox, undefined);
          if (notFoundCalls <= 2) {
            return { found: false } as PhaseTipPayload as T;
          }
          return {
            found: true,
            status_entity_id: "sensor.hydrated_after_retry",
          } as PhaseTipPayload as T;
        },
      }).hass;

    el.hass = null;
    el.setConfig({});
    el.hass = buildNotFoundHass("en");
    await settle(el);
    assert.equal(notFoundCalls, 1);

    // Same key during cooldown -> skipped
    el.hass = buildNotFoundHass("en");
    await settle(el);
    assert.equal(notFoundCalls, 1);

    // Language changes -> attemptKey changes -> re-fetches immediately
    el.hass = buildNotFoundHass("de");
    await settle(el);
    assert.equal(notFoundCalls, 2);

    // Advance clock past 15s cooldown -> retries and resolves entity
    fakeNow += 16_000;
    el.hass = buildNotFoundHass("de");
    await settle(el);
    assert.equal(notFoundCalls, 3);
    assert.ok(el.shadowRoot!.textContent!.includes("Standby"));

    // 4. Error in _hydrateEntity sets cooldown and recovers after 15s
    let errCalls = 0;
    const buildErrHass = (): HomeAssistant =>
      createMockHass({
        states: { "sensor.recovered": { state: "heating", attributes: {} } },
        callWS: async <T>(): Promise<T> => {
          errCalls += 1;
          if (errCalls === 1) {
            throw new Error("ws disconnected");
          }
          return { found: true, status_entity_id: "sensor.recovered" } as PhaseTipPayload as T;
        },
      }).hass;
    el.hass = null;
    el.setConfig({ growbox: "Retry Tent" });
    el.hass = buildErrHass();
    await settle(el);
    assert.equal(errCalls, 1);
    assert.ok(el.shadowRoot!.querySelector("ha-card.is-chrome-state"));
    assert.ok(el.shadowRoot!.querySelector(".kc-error-box"));
    assert.ok(el.shadowRoot!.textContent!.includes("ws disconnected"));
    el.hass = buildErrHass();
    await settle(el);
    assert.equal(errCalls, 1);
    // Explicit Retry button resets cooldown immediately and recovers
    (el.shadowRoot!.querySelector('[data-action="retry-hydrate"]') as HTMLButtonElement).click();
    await settle(el);
    assert.equal(errCalls, 2);
    assert.ok(el.shadowRoot!.textContent!.includes("Heating"));

    // 5. Stale sequence guard on both resolve and reject
    const resolvers: Array<{
      resolve: (v: PhaseTipPayload) => void;
      reject: (e: unknown) => void;
    }> = [];
    const deferredHass: HomeAssistant = {
      locale: { language: "en" },
      states: {
        "sensor.stale": { state: "fault_empty_tank", attributes: {} },
        "sensor.fresh": { state: "optimal", attributes: { status_reason: "Fresh tent" } },
      },
      callWS: <T>(): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          resolvers.push({
            resolve: (v) => resolve(v as T),
            reject,
          });
        }),
    };

    el.hass = null;
    el.setConfig({ growbox: "Stale 1" });
    el.hass = deferredHass;
    await settle(el);
    // While hydrating, card shows pulsing skeleton loader
    assert.ok(el.shadowRoot!.querySelector('ha-card[aria-busy="true"]'));
    assert.ok(el.shadowRoot!.querySelector(".st-skel-wrap"));
    // Assigning hass again while _hydrating is true must not spawn another WS call
    el.hass = deferredHass;
    assert.equal(resolvers.length, 1);

    // Interrupt with a new config -> seq increments
    el.setConfig({ growbox: "Stale 2" });
    assert.equal(resolvers.length, 2);

    // Stale #1 resolves -> ignored
    resolvers[0].resolve({
      found: true,
      language: "en",
      heading: "",
      status_entity_id: "sensor.stale",
    });
    await settle(el);
    assert.ok(el.shadowRoot!.querySelector(".st-skel-wrap"));

    // Interrupt again -> seq increments, then stale #2 rejects -> ignored
    el.setConfig({ growbox: "Fresh 3" });
    assert.equal(resolvers.length, 3);
    resolvers[1].reject(new Error("stale failure"));
    await settle(el);
    assert.ok(el.shadowRoot!.querySelector(".st-skel-wrap"));

    // Fresh #3 resolves -> applied
    resolvers[2].resolve({
      found: true,
      language: "en",
      heading: "",
      status_entity_id: "sensor.fresh",
    });
    await settle(el);
    assert.ok(el.shadowRoot!.textContent!.includes("Fresh tent"));
  } finally {
    nowSpy.mockRestore();
  }
});

test("Status card keeps tooltip outside role=button, updates excluded_actuator_names title, localizes Dismiss, and cancels hydration on disconnect", async () => {
  const moreInfoEntities: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
    el.setConfig({
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "de",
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

    const root = el.shadowRoot!;
    const primaryBtn = root.querySelector(".st-primary-btn") as HTMLElement;
    const badge = root.querySelector("kc-priority-badge") as HTMLElement & {
      updateComplete?: Promise<boolean>;
    };
    assert.ok(primaryBtn);
    assert.ok(badge);
    await settle(badge);
    const tip = badge.shadowRoot!.querySelector("kc-tooltip") as HTMLElement;
    assert.ok(tip);
    assert.equal(
      primaryBtn.contains(badge),
      false,
      "kc-priority-badge must not be nested inside primary button",
    );

    // Pressing Enter or Space on the tooltip trigger must NOT open hass-more-info
    const tipBtn = tip.shadowRoot!.querySelector("button.kc-tip-btn") as HTMLButtonElement;
    tipBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }),
    );
    tipBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
    assert.equal(moreInfoEntities.length, 0);

    // Changing excluded_actuator_names with same count updates paused-devices tooltip text
    const getPausedTipText = (): string => {
      const pTip = root.querySelector("[data-paused-count] kc-tooltip") as
        | (HTMLElement & { text?: string })
        | null;
      return String(pTip?.getAttribute("text") || pTip?.text || "");
    };
    assert.equal(getPausedTipText(), "Umluft 1");
    el.hass = buildHass(["Abluft 2"]);
    await settle(el);
    assert.equal(getPausedTipText(), "Abluft 2");

    (root.querySelector('[data-action="resume-autopilot"]') as HTMLButtonElement).click();
    await settle(el);
    assert.equal(root.querySelector(".kc-alert-dismiss")?.getAttribute("aria-label"), "Schließen");

    // Disconnecting mid-hydration invalidates pending WS response
    let resolveHydrate!: (v: PhaseTipPayload) => void;
    const discEl = await mountCard(KrautControlStatusCard, {
      config: { growbox: "Disc Tent" },
      hass: {
        locale: { language: "en" },
        states: { "sensor.disc_status": { state: "optimal", attributes: {} } },
        callWS: <T>(): Promise<T> =>
          new Promise<T>((resolve) => {
            resolveHydrate = (v) => resolve(v as T);
          }),
      },
      settle: false,
    });
    discEl.remove();
    resolveHydrate({
      found: true,
      language: "en",
      heading: "",
      status_entity_id: "sensor.disc_status",
    });
    await settle(discEl);
    assert.ok(discEl.shadowRoot!.querySelector(".kc-empty-state"));
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
  }
});

describe("Status card Tier-1 alerts, Tier-3 timers, conflicts, limits, and action hints", () => {
  test("renders sorted Tier-1 alerts, handles more-info and SPA navigation, ticks countdown timers, and clears cleanly", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));

    const moreInfoEntities: string[] = [];
    const navEvents: number[] = [];
    const onMoreInfo = (ev: Event): void => {
      moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    };
    const onNav = (): void => {
      navEvents.push(1);
    };
    window.addEventListener("hass-more-info", onMoreInfo);
    window.addEventListener("location-changed", onNav);

    const el = await mountCard(KrautControlStatusCard, { settle: false });

    try {
      el.setConfig({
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
            navigation_path: "lung-rooms",
          },
        ],
      });

      el.hass = {
        locale: { language: "de" },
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
          "sensor.tent_hold_ends": { state: "unknown" },
          "binary_sensor.tent_sensor_degraded": { state: "on", attributes: {} },
          "binary_sensor.tent_device_fault": {
            state: "on",
            attributes: { fault_summary: "Abluft offline" },
          },
          "binary_sensor.room_mold": { state: "on", attributes: {} },
        },
        callWS: async <T>(): Promise<T> => ({}) as T,
      };
      await settle(el);

      const root = el.shadowRoot!;
      // Active error alerts render inside persistent polite live region and escalate card accent
      const liveRegion = root.querySelector(".kc-live-region");
      assert.ok(liveRegion);
      assert.equal(liveRegion.getAttribute("role"), "status");
      assert.equal(liveRegion.getAttribute("aria-live"), "polite");
      assert.equal(liveRegion.classList.contains("is-empty"), false);
      assert.equal(liveRegion.querySelector(".st-alerts-stack")?.getAttribute("role"), null);
      assert.ok(root.querySelector("ha-card.tone-red.state-tone-green"));
      const alertBtns = Array.from(root.querySelectorAll<HTMLButtonElement>(".st-alert-item"));
      assert.equal(alertBtns.length, 3);
      // Error alerts sorted before warning alert
      assert.equal(alertBtns[0].dataset.alertEntity, "binary_sensor.tent_device_fault");
      assert.ok(alertBtns[0].textContent!.includes("Abluft offline"));
      assert.equal(alertBtns[1].dataset.alertEntity, "binary_sensor.room_mold");
      assert.equal(alertBtns[2].dataset.alertEntity, "binary_sensor.tent_sensor_degraded");

      // Clicking tent fault alert opens more-info
      alertBtns[0].click();
      assert.deepEqual(moreInfoEntities, ["binary_sensor.tent_device_fault"]);

      // Clicking lung-room alert navigates via HA SPA router
      alertBtns[1].click();
      assert.equal(navEvents.length, 1);

      // Timer chips render maintenance pause (button -> more-info) & inspection light (span)
      const maintChip = root.querySelector(
        'button[data-timer-kind="maintenance_pause"]',
      ) as HTMLButtonElement | null;
      assert.ok(maintChip);
      assert.ok(maintChip.textContent!.includes("noch 14\u00a0Min."));
      maintChip.click();
      assert.deepEqual(moreInfoEntities, [
        "binary_sensor.tent_device_fault",
        "sensor.tent_maint_ends",
      ]);

      const inspChip = root.querySelector('span[data-timer-kind="inspection_light"]');
      assert.ok(inspChip);
      assert.ok(inspChip.textContent!.includes("noch 5\u00a0Min."));

      // Advance fake timers 60 s -> interval updates countdown automatically
      await vi.advanceTimersByTimeAsync(60_000);
      await settle(el);
      assert.ok(maintChip.textContent!.includes("noch 13\u00a0Min."));

      // Clearing alerts & timers restores calm green tone and stops interval cleanly
      el.hass = {
        locale: { language: "de" },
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
        callWS: async <T>(): Promise<T> => ({}) as T,
      };
      await settle(el);
      assert.ok(root.querySelector("ha-card.tone-green"));
      assert.equal(root.querySelector(".st-alerts-stack"), null);
      assert.equal(root.querySelector(".kc-live-region")?.classList.contains("is-empty"), true);
      assert.equal(root.querySelector(".st-footer"), null);

      // Lung-room style context_subtitle renders cleanly and redundant status_reason is suppressed
      el.setConfig({
        entity: "sensor.room_status",
        language: "de",
        context_subtitle: "Zelte: Flower Tent 1",
      });
      el.hass = {
        locale: { language: "de" },
        states: {
          "sensor.room_status": {
            state: "idle",
            attributes: { status_reason: "Bereit (Passiv)" },
          },
        },
        callWS: async <T>(): Promise<T> => ({}) as T,
      };
      await settle(el);
      assert.ok(root.querySelector("ha-card.tone-green"));
      assert.equal(root.querySelector(".st-reason")?.textContent?.trim(), "Zelte: Flower Tent 1");
    } finally {
      window.removeEventListener("hass-more-info", onMoreInfo);
      window.removeEventListener("location-changed", onNav);
      vi.useRealTimers();
    }
  });

  test("renders discrete climate_conflict and limited_actuators Tier-3 chips across tones", async () => {
    const el = await mountCard(KrautControlStatusCard, { settle: false });
    const root = el.shadowRoot!;

    // Discrete climate_conflict renders a calm informational chip in Tier 3 and disappears when null
    el.setConfig({ entity: "sensor.tent_status", language: "de" });
    el.hass = {
      locale: { language: "de" },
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
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);
    const conflictChip = root.querySelector('[data-climate-conflict="cooling_vs_humidifying"]');
    assert.ok(conflictChip);
    assert.ok(conflictChip.textContent?.includes("Kompromiss"));
    assert.ok(conflictChip.querySelector("kc-tooltip"));

    // Custom conflict without detail omits tooltip cleanly; null removes Tier-3 footer completely
    el.hass = {
      locale: { language: "de" },
      states: {
        "sensor.tent_status": {
          state: "cooling_passive",
          attributes: {
            climate_conflict: "custom_conflict_no_detail",
          },
        },
      },
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);
    assert.ok(root.querySelector('[data-climate-conflict="custom_conflict_no_detail"]'));
    assert.equal(root.querySelector("[data-climate-conflict] kc-tooltip"), null);

    el.hass = {
      locale: { language: "de" },
      states: {
        "sensor.tent_status": {
          state: "optimal",
          attributes: { climate_conflict: null },
        },
      },
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);
    assert.equal(root.querySelector("[data-climate-conflict]"), null);
    assert.equal(root.querySelector(".st-footer"), null);

    // Limited by your settings chip: info tone -> warning tone on safety purge cap -> hidden when irrelevant
    el.hass = {
      locale: { language: "en" },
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
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    el.setConfig({ entity: "sensor.tent_status", language: "en" });
    await settle(el);
    const limInfo = root.querySelector('[data-limited-settings="info"]');
    assert.ok(limInfo);
    assert.ok(limInfo.textContent?.includes("Limited by your settings"));
    assert.ok(limInfo.querySelector("kc-tooltip"));

    el.hass = {
      locale: { language: "en" },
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
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);
    const limWarn = root.querySelector('.is-warning[data-limited-settings="warning"]');
    assert.ok(limWarn);
    assert.ok(limWarn.textContent?.includes("Safety purge limited by max cap"));
  });

  test("renders live action hints with overflow badge and handles Snooze, Dismiss, and WS errors", async () => {
    const el = await mountCard(KrautControlStatusCard, { settle: false });
    const root = el.shadowRoot!;
    const hintWsCalls: Array<Record<string, unknown>> = [];
    let failHintWs = false;

    el.setConfig({ entity: "sensor.tent_status", growbox: "Tent A", language: "en" });
    el.hass = {
      locale: { language: "en" },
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
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        hintWsCalls.push(msg);
        if (failHintWs) throw new Error("ws fail");
        return { ok: true } as T;
      },
    };
    await settle(el);
    const hintChip = root.querySelector('.is-warning[data-action-hint="open_window_dry"]');
    assert.ok(hintChip);
    assert.ok(hintChip.textContent?.includes("Open window to dry"));
    assert.ok(hintChip.textContent?.includes("+1"));
    assert.ok(hintChip.querySelector("kc-tooltip"));

    // Snooze 2 h button
    (hintChip.querySelector('[data-action="snooze-hint"]') as HTMLButtonElement).click();
    await settle(el);
    assert.equal(hintWsCalls.length, 1);
    assert.equal(hintWsCalls[0].type, "kraut_control/snooze_action_hint");
    assert.equal(hintWsCalls[0].code, "open_window_dry");
    assert.equal(hintWsCalls[0].dismiss, false);

    // Dismiss button
    (hintChip.querySelector('[data-action="dismiss-hint"]') as HTMLButtonElement).click();
    await settle(el);
    assert.equal(hintWsCalls.length, 2);
    assert.equal(hintWsCalls[1].dismiss, true);

    // Error surfaces inline alert banner
    failHintWs = true;
    (hintChip.querySelector('[data-action="snooze-hint"]') as HTMLButtonElement).click();
    await settle(el);
    assert.ok(root.querySelector(".kc-alert.is-error")?.textContent?.includes("ws fail"));
  });
});

test("Status card collects active_state, numeric above, and binary parity alerts", async () => {
  const { collectActiveAlerts } = await import("../src/cards/status/helpers.ts");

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
    hass: {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": { state: "optimal", attributes: {} },
        "binary_sensor.room_mold": { state: "on", attributes: {} },
        "binary_sensor.room_mold_inline": { state: "on", attributes: {} },
        "sensor.tent_carbon_filter_wear_hours": { state: "7400.5", attributes: {} },
        "binary_sensor.tent_fault": { state: "on", attributes: {} },
      },
      callWS: async <T>(): Promise<T> => ({}) as T,
    },
  });

  const root = el.shadowRoot!;
  const roomBtn = root.querySelector<HTMLButtonElement>(
    '.st-alert-item[data-alert-entity="binary_sensor.room_mold"]',
  )!;
  const roomInlineBtn = root.querySelector<HTMLButtonElement>(
    '.st-alert-item[data-alert-entity="binary_sensor.room_mold_inline"]',
  )!;
  const filterBtn = root.querySelector<HTMLButtonElement>(
    '.st-alert-item[data-alert-entity="sensor.tent_carbon_filter_wear_hours"]',
  )!;
  const faultNavBtn = root.querySelector<HTMLButtonElement>(
    '.st-alert-item[data-alert-entity="binary_sensor.tent_fault"]',
  )!;
  assert.equal(roomBtn.title, STATUS_CARD_I18N.en.open_lung_rooms);
  assert.equal(roomInlineBtn.title, STATUS_CARD_I18N.en.open_details);
  assert.equal(filterBtn.title, STATUS_CARD_I18N.en.open_journal);
  assert.equal(faultNavBtn.title, STATUS_CARD_I18N.en.open_view);
});

test("Status card self-hydrates alerts, timers, resume button, dynamic cardSize, and reconnect hydration", async () => {
  const futureIso = new Date(Date.now() + 18 * 60_000).toISOString();
  const serviceCalls: Array<{ domain: string; service: string; data: unknown }> = [];
  let wsCount = 0;

  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
    el.setConfig({ growbox: "Flower Tent", language: "en" });
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.flower_tent_status": {
          state: "paused_maintenance",
          attributes: {
            status_reason: "Maintenance pause active",
            active_priority: "P2_EQUIPMENT_AND_FILTER_GUARD",
          },
        },
        "sensor.flower_tent_maint_ends": { state: futureIso },
        "binary_sensor.flower_tent_fault": {
          state: "on",
          attributes: { fault_summary: "Humidifier offline" },
        },
        "button.flower_tent_resume": { state: "unknown" },
      },
      callWS: async <T>(): Promise<T> => {
        wsCount += 1;
        return {
          found: true,
          language: "en",
          heading: "",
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
        } as PhaseTipPayload as T;
      },
      callService: async (domain, service, data) => {
        serviceCalls.push({ domain, service, data });
      },
    };
    await settle(el);

    const root = el.shadowRoot!;
    assert.equal(wsCount, 1);
    assert.ok(root.querySelector("ha-card.tone-red.state-tone-amber"));
    assert.ok(
      root.querySelector('.st-alert-item[data-alert-entity="binary_sensor.flower_tent_fault"]'),
    );
    assert.ok(root.querySelector('button[data-timer-kind="maintenance_pause"]'));
    const resumeBtn = root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]');
    assert.ok(resumeBtn);
    assert.equal(resumeBtn.disabled, false);
    // 2 base + 1 active alert + 1 footer = 4
    assert.equal(el.getCardSize(), 4);

    resumeBtn.click();
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    assert.deepEqual(serviceCalls[0].data, { entity_id: "button.flower_tent_resume" });

    // Reconnect after mid-flight disconnect restarts hydration immediately without waiting for hass tick
    let resolveFirst!: (v: PhaseTipPayload) => void;
    let reconnectCalls = 0;
    const reconEl = await mountCard(KrautControlStatusCard, {
      config: { growbox: "Reconnect Tent" },
      hass: {
        locale: { language: "en" },
        states: { "sensor.recon_status": { state: "optimal", attributes: {} } },
        callWS: <T>(): Promise<T> => {
          reconnectCalls += 1;
          if (reconnectCalls === 1) {
            return new Promise<T>((resolve) => {
              resolveFirst = (v) => resolve(v as T);
            });
          }
          return Promise.resolve({
            found: true,
            language: "en",
            heading: "",
            status_entity_id: "sensor.recon_status",
          } as PhaseTipPayload as T);
        },
      },
      settle: false,
    });
    assert.equal(reconnectCalls, 1);
    reconEl.remove();
    resolveFirst({
      found: true,
      language: "en",
      heading: "",
      status_entity_id: "sensor.recon_status",
    });
    document.body.appendChild(reconEl);
    await settle(reconEl);
    assert.equal(reconnectCalls, 2);
    assert.ok(reconEl.shadowRoot!.querySelector("ha-card.tone-green"));
    reconEl.remove();
  } finally {
    dismissFallbackToast();
  }
});

test("Status card watches limited_actuators/conflict details, disables unavailable resume, respects language override, and fixes A11y/in-flight guards", async () => {
  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
    // 1. Reactive signature tracks unconstrained_pct, role_label, conflict_label/detail, and resume availability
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

    el.setConfig({
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "en",
    });
    el.hass = buildHass({
      unconstrained: 75,
      roleLabel: "Exhaust fan",
      conflictLabel: "Custom A",
      conflictDetail: "Detail A",
      resumeState: "unavailable",
    });
    await settle(el);

    const root = el.shadowRoot!;
    const limitTip = (): string =>
      String(root.querySelector("[data-limited-settings] kc-tooltip")?.getAttribute("text") || "");
    const conflictTip = (): string =>
      String(root.querySelector("[data-climate-conflict] kc-tooltip")?.getAttribute("text") || "");

    assert.ok(limitTip().includes("Exhaust fan: 60% (target 75%)"));
    assert.ok(root.querySelector("[data-climate-conflict]")?.textContent?.includes("Custom A"));
    assert.equal(conflictTip(), "Detail A");

    // Unavailable resume button is disabled and blocks clicks
    const resumeBtn = root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')!;
    assert.equal(resumeBtn.disabled, true);
    resumeBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    assert.equal(resumePressed, 0);

    // Contextual aria-labels on action hint buttons include the hint title
    assert.equal(
      root.querySelector('[data-action="snooze-hint"]')?.getAttribute("aria-label"),
      "Snooze 2 h: Open window to cool",
    );
    assert.equal(
      root.querySelector('[data-action="dismiss-hint"]')?.getAttribute("aria-label"),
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
    assert.ok(root.querySelector("[data-climate-conflict]")?.textContent?.includes("Custom B"));
    assert.equal(conflictTip(), "Detail B");
    assert.equal(resumeBtn.disabled, false);

    // 3. Explicit config.language overrides HA formatEntityState locale; context_subtitle preserved; valid HTML5 & aria-describedby
    el.setConfig({
      entity: "sensor.tent_status",
      language: "de",
      context_subtitle: "Zelte: Flower Tent 1",
    });
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": {
          state: "advisor_observing",
          attributes: {
            advisor_recommendation: "Abluft-Minimum erhöhen",
          },
        },
      },
      formatEntityState: () => "English HA State Label",
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);

    assert.equal(root.querySelector(".st-state-title")?.textContent?.trim(), "Advisor beobachtet");
    const primaryBtn = root.querySelector<HTMLButtonElement>(".st-primary-btn")!;
    assert.equal(primaryBtn.getAttribute("aria-describedby"), "st-reason");
    assert.equal(primaryBtn.querySelector("div"), null, "button must not contain flow <div>");
    const reasonSpan = root.querySelector<HTMLElement>("#st-reason.st-reason")!;
    assert.equal(reasonSpan.tagName.toLowerCase(), "span");
    assert.equal(reasonSpan.textContent?.trim(), "Abluft-Minimum erhöhen · Zelte: Flower Tent 1");

    // manual_override and unavailable also combine cleanly with context_subtitle
    el.hass = {
      locale: { language: "de" },
      states: {
        "sensor.tent_status": {
          state: "manual_override",
          attributes: { manual_override_names: ["Abluft"] },
        },
      },
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);
    assert.equal(
      root.querySelector(".st-reason")?.textContent?.trim(),
      "Manuelle Haltezeit: Abluft · Zelte: Flower Tent 1",
    );

    el.hass = {
      locale: { language: "de" },
      states: { "sensor.tent_status": { state: "unavailable", attributes: {} } },
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);
    assert.equal(
      root.querySelector(".st-reason")?.textContent?.trim(),
      `${STATUS_CARD_I18N.de.unavailable_detail} · Zelte: Flower Tent 1`,
    );

    // 4. setConfig during in-flight resume/hint action clears busy and discards stale errors
    let rejectResume!: (e: unknown) => void;
    let rejectHint!: (e: unknown) => void;
    el.setConfig({
      entity: "sensor.old_tent",
      resume_entity: "button.old_resume",
      language: "en",
    });
    el.hass = {
      locale: { language: "en" },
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
      callService: () =>
        new Promise<void>((_resolve, reject) => {
          rejectResume = reject;
        }),
      callWS: <T>(): Promise<T> =>
        new Promise<T>((_resolve, reject) => {
          rejectHint = reject;
        }),
    };
    await settle(el);
    root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]')!.click();
    await settle(el);
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')!.disabled,
      true,
    );
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]')!.disabled,
      true,
    );

    // Switching config immediately resets busy flags and ignores late rejections from previous tent
    el.setConfig({
      entity: "sensor.new_tent",
      resume_entity: "button.new_resume",
      language: "en",
    });
    await settle(el);
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-action="resume-autopilot"]')!.disabled,
      false,
    );
    assert.equal(
      root.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]')!.disabled,
      false,
    );
    rejectResume(new Error("stale resume error"));
    rejectHint(new Error("stale hint error"));
    await settle(el);
    assert.equal(root.querySelector(".kc-alert.is-error"), null);
  } finally {
    dismissFallbackToast();
  }
});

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
  const moreInfoEntities: string[] = [];
  const navPaths: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  const onLocationChanged = (): void => {
    navPaths.push(window.location.pathname);
  };
  window.addEventListener("hass-more-info", onMoreInfo);
  window.addEventListener("location-changed", onLocationChanged);

  const el = await mountCard(KrautControlStatusCard, { settle: false });
  const wsCalls: Record<string, unknown>[] = [];
  let pushTelemetry: ((payload: unknown) => void) | null = null;
  let unsubCount = 0;

  try {
    // 1. Default (show_telemetry omitted): zero WS calls (preserves Lung Room & legacy cards)
    el.setConfig({
      entity: "sensor.flower_tent_1_status",
      growbox: "Flower Tent 1",
      language: "en",
    });
    const baseStates = {
      "sensor.flower_tent_1_status": {
        state: "optimal",
        attributes: {
          status_reason: "VPD & climate in target band",
          active_priority: "P3_AGRONOMIC_TARGET",
        },
      },
    };
    const hass: HomeAssistant = {
      locale: { language: "en" },
      states: baseStates,
      connection: {
        subscribeMessage: async (cb, msg) => {
          wsCalls.push(msg);
          pushTelemetry = cb as (payload: unknown) => void;
          return () => {
            unsubCount += 1;
          };
        },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsCalls.push(msg);
        return makeStatusTelemetryPayload() as T;
      },
    };
    el.hass = hass;
    await settle(el);
    assert.equal(wsCalls.length, 0);
    assert.equal(el.shadowRoot!.querySelector("[data-telemetry-block]"), null);

    // 2. Enabling show_telemetry subscribes, renders skeleton while waiting, then full telemetry
    el.setConfig({
      entity: "sensor.flower_tent_1_status",
      growbox: "Flower Tent 1",
      show_telemetry: true,
      lung_room_path: "/kraut-control/lung-rooms",
      language: "en",
    });
    await settle(el);
    assert.equal(wsCalls.length, 1);
    assert.equal(wsCalls[0].type, "kraut_control/subscribe_status_telemetry");
    assert.ok(el.shadowRoot!.querySelector(".st-telemetry-skel"));
    assert.ok(el.getCardSize() >= 3);

    pushTelemetry!(
      makeStatusTelemetryPayload({
        quiet_hours_active: true,
        door_open: true,
      }),
    );
    await settle(el);

    const root = el.shadowRoot!;
    assert.ok(root.querySelector('[data-telemetry-block="true"]'));
    const stabEl = root.querySelector('[data-telemetry="stability"]')!;
    assert.ok(stabEl.textContent?.includes("Stability"));
    assert.ok(stabEl.textContent?.includes("95.5%"));
    assert.ok(stabEl.textContent?.includes("avg 92.4%"));
    assert.ok(stabEl.getAttribute("aria-label")?.includes("Stability 95.5%"));
    assert.ok(root.querySelector('[data-telemetry="co2"]')?.textContent?.includes("640 ppm"));
    assert.ok(root.querySelector('[data-telemetry="power"]')?.textContent?.includes("342 W"));
    assert.ok(root.querySelector('[data-telemetry="quiet-hours"]'));
    assert.ok(root.querySelector('[data-telemetry="door-open"]'));
    assert.ok(
      root.querySelector('[data-telemetry="lung-room"]')?.textContent?.includes("Grow Room"),
    );
    assert.equal(root.querySelectorAll(".st-act-chip").length, 4);
    assert.equal(el.getCardSize(), 4);

    // Lung Room footer sits below actuators separated by a divider
    const telChildren = Array.from(root.querySelector('[data-telemetry-block="true"]')!.children);
    assert.ok(telChildren.at(-1)?.classList.contains("st-lung-wrap"));
    assert.ok(telChildren.at(-1)?.classList.contains("has-divider"));

    // Clicking stability, CO2, power, door, and actuator chips triggers hass-more-info
    root.querySelector<HTMLButtonElement>('[data-telemetry="stability"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-telemetry="co2"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-telemetry="power"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-telemetry="door-open"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-actuator-role="exhaust_fan"]')!.click();
    assert.deepEqual(moreInfoEntities, [
      "sensor.flower_tent_1_climate_stability_score",
      "sensor.flower_tent_1_canopy_co2",
      "sensor.flower_tent_1_power",
      "binary_sensor.flower_tent_1_door",
      "fan.exhaust",
    ]);

    // Clicking Lung Room navigates to configured lung_room_path
    root.querySelector<HTMLButtonElement>('[data-telemetry="lung-room"]')!.click();
    assert.equal(navPaths.at(-1), "/kraut-control/lung-rooms");

    // 2b. Explicit lung_room_path: null forces more-info even when payload carries navigation_path;
    //     paused_door_open status suppresses duplicate Tier-4 door_open chip;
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
      ...hass,
      states: {
        "sensor.flower_tent_1_status": {
          state: "paused_door_open",
          attributes: { status_reason: "Tent door open" },
        },
      },
    };
    await settle(el);
    pushTelemetry!(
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
    assert.ok(
      root.querySelector('[data-telemetry="stability"]')?.textContent?.includes("Sensor offline"),
    );
    const pausedChip = root.querySelector<HTMLButtonElement>('[data-actuator-role="exhaust_fan"]')!;
    assert.ok(pausedChip.querySelector(".st-act-status-icon"));
    assert.ok(pausedChip.getAttribute("aria-label")?.includes("Paused"));
    root.querySelector<HTMLButtonElement>('[data-telemetry="quiet-hours"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-telemetry="lung-room"]')!.click();
    assert.deepEqual(moreInfoEntities, [
      "switch.flower_tent_1_quiet_hours_schedule",
      "sensor.grow_room_status",
    ]);

    // Restore optimal state before step 3
    el.hass = hass;
    await settle(el);

    // 3. Offline CO2/power + standalone Lung Room fallback to more-info + static actuator without entity_id
    moreInfoEntities.length = 0;
    el.setConfig({
      entity: "sensor.flower_tent_1_status",
      growbox: "Flower Tent 1",
      show_telemetry: true,
      lung_room_path: "",
      language: "en",
    });
    await settle(el);
    pushTelemetry!(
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
            actual_is_on: false,
            actual_label: "Off",
          }),
        ],
      }),
    );
    await settle(el);
    assert.ok(root.querySelector('[data-telemetry="co2"]')?.textContent?.includes("CO₂ offline"));
    assert.ok(
      root.querySelector('[data-telemetry="power"]')?.textContent?.includes("Power offline"),
    );
    root.querySelector<HTMLButtonElement>('[data-telemetry="lung-room"]')!.click();
    assert.deepEqual(moreInfoEntities, ["sensor.grow_room_status"]);
    assert.equal(root.querySelector("span.st-act-chip")?.tagName.toLowerCase(), "span");

    // Static Lung Room row when neither navigation_path nor status_entity_id is available
    pushTelemetry!(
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
    assert.ok(root.querySelector("div.st-lung-row.is-static"));

    // 4. Disabling show_telemetry tears down subscription and clears stale cached telemetry
    const prevUnsubs = unsubCount;
    el.setConfig({
      entity: "sensor.flower_tent_1_status",
      growbox: "Tent B",
      show_telemetry: false,
      language: "en",
    });
    await settle(el);
    assert.ok(unsubCount > prevUnsubs);
    assert.equal(root.querySelector("[data-telemetry-block]"), null);

    // Re-enabling show_telemetry on Tent B must show skeleton (never flash stale Tent A data)
    el.setConfig({
      entity: "sensor.flower_tent_1_status",
      growbox: "Tent B",
      show_telemetry: true,
      language: "en",
    });
    await settle(el);
    assert.ok(root.querySelector(".st-telemetry-skel"));
    assert.equal(root.querySelector('[data-telemetry="lung-room"]'), null);
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
    window.removeEventListener("location-changed", onLocationChanged);
    dismissFallbackToast();
  }
});

test("status-card guards display-only setConfig after hydration, avoids double WS subscribe, and surfaces telemetry error retry", async () => {
  const el = await mountCard(KrautControlStatusCard, { settle: false });
  let phaseTipCalls = 0;
  let telemetrySubCalls = 0;

  try {
    el.setConfig({ growbox: "Tent A", show_telemetry: true, language: "en" });
    const hass: HomeAssistant = {
      locale: { language: "en" },
      states: {
        "sensor.tent_a_status": {
          state: "optimal",
          attributes: { status_reason: "In band" },
        },
      },
      connection: {
        subscribeMessage: async (cb, msg) => {
          if (msg.type === "kraut_control/subscribe_status_telemetry") {
            telemetrySubCalls += 1;
            (cb as (payload: unknown) => void)(makeStatusTelemetryPayload({ growbox: "Tent A" }));
          }
          return () => undefined;
        },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/phase_tip") {
          phaseTipCalls += 1;
          return { found: true, status_entity_id: "sensor.tent_a_status" } as PhaseTipPayload as T;
        }
        return makeStatusTelemetryPayload({ growbox: "Tent A" }) as T;
      },
    };
    el.hass = hass;
    await settle(el);
    // Subsequent hass tick after hydration must NOT mutate telemetry WS params or double-subscribe
    el.hass = { ...hass };
    await settle(el);
    assert.equal(phaseTipCalls, 1);
    assert.equal(telemetrySubCalls, 1);

    // Display-only setConfig (editing card title) must NOT wipe _resolvedEntity or fire WS calls
    el.setConfig({ growbox: "Tent A", name: "Edited Title", show_telemetry: true, language: "en" });
    await settle(el);
    assert.equal(phaseTipCalls, 1);
    assert.equal(telemetrySubCalls, 1);
    assert.equal(el.shadowRoot!.querySelector(".st-skel-wrap"), null);
    assert.ok(el.shadowRoot!.querySelector('[data-telemetry-block="true"]'));

    // Fallback callWS failure surfaces subtle inline retry row while keeping Tier 2 status visible
    let failOnce = true;
    const errEl = await mountCard(KrautControlStatusCard, { settle: false });
    errEl.setConfig({
      entity: "sensor.tent_a_status",
      growbox: "Tent A",
      show_telemetry: true,
      language: "en",
    });
    errEl.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_a_status": {
          state: "optimal",
          attributes: { status_reason: "In band" },
        },
      },
      callWS: async <T>(): Promise<T> => {
        if (failOnce) {
          failOnce = false;
          throw new Error("telemetry_offline");
        }
        return makeStatusTelemetryPayload({ growbox: "Tent A" }) as T;
      },
    };
    await settle(errEl);
    assert.ok(errEl.shadowRoot!.querySelector(".st-primary-btn"));
    const retryBtn = errEl.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="retry-telemetry"]',
    );
    assert.ok(retryBtn);
    retryBtn.click();
    await settle(errEl);
    assert.ok(errEl.shadowRoot!.querySelector('[data-telemetry-block="true"]'));
    errEl.remove();
  } finally {
    dismissFallbackToast();
  }
});

test("status-card Lung Room context_links stay Zero-WS, navigate cleanly, and fall back to context_subtitle", async () => {
  const navPaths: string[] = [];
  const onLocationChanged = (): void => {
    navPaths.push(window.location.pathname);
  };
  window.addEventListener("location-changed", onLocationChanged);

  let wsCalls = 0;
  let subCalls = 0;
  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
    el.setConfig({
      entity: "sensor.basement_room_status",
      name: "Basement Room",
      context_subtitle: "Connected tents: Flower Tent 1, Drying Tent 60/60",
      context_links: [
        { label: "Flower Tent 1", path: "/kraut-control/flower_tent_1" },
        { label: "Drying Tent 60/60", path: "/kraut-control/drying_tent_60_60" },
      ],
      language: "en",
    });
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.basement_room_status": {
          state: "optimal",
          attributes: { status_reason: "Room climate stable" },
        },
      },
      connection: {
        subscribeMessage: async () => {
          subCalls += 1;
          return () => undefined;
        },
      },
      callWS: async <T>(): Promise<T> => {
        wsCalls += 1;
        return {} as T;
      },
    };
    await settle(el);

    // Zero WS traffic for Lung Room status-card!
    assert.equal(wsCalls, 0);
    assert.equal(subCalls, 0);

    const root = el.shadowRoot!;
    const linkGroup = root.querySelector(".st-context-links");
    assert.ok(linkGroup);
    assert.equal(linkGroup.getAttribute("role"), "group");
    assert.equal(linkGroup.getAttribute("aria-label"), "Linked growboxes");
    // context_subtitle is suppressed while context_links are present
    assert.ok(!(root.querySelector(".st-reason")?.textContent || "").includes("Connected tents:"));

    const linkBtns = [...root.querySelectorAll<HTMLButtonElement>(".st-context-link-btn")];
    assert.equal(linkBtns.length, 2);
    // WCAG 2.5.3 Label-in-Name: omit redundant aria-label so accessible name equals visible growbox label
    assert.equal(linkBtns[0].getAttribute("aria-label"), null);
    assert.equal(linkBtns[0].title, "Open Flower Tent 1");
    assert.equal(
      linkBtns[0].querySelector(".st-context-link-chev")?.getAttribute("icon"),
      "mdi:chevron-right",
    );
    linkBtns[1].click();
    assert.equal(navPaths.at(-1), "/kraut-control/drying_tent_60_60");

    // Empty context_links falls back cleanly to context_subtitle (still Zero-WS)
    el.setConfig({
      entity: "sensor.basement_room_status",
      name: "Basement Room",
      context_subtitle: "Connected tents: Flower Tent 1",
      context_links: [],
      language: "en",
    });
    await settle(el);
    assert.equal(wsCalls, 0);
    assert.equal(subCalls, 0);
    assert.equal(root.querySelector(".st-context-links"), null);
    assert.ok(
      (root.querySelector(".st-reason")?.textContent || "").includes(
        "Connected tents: Flower Tent 1",
      ),
    );
  } finally {
    window.removeEventListener("location-changed", onLocationChanged);
  }
});

test("status-card prefers rich telemetry.alerts, uses mdi:chevron-right for nav alerts, and mounts Lung Room tooltip as non-nested sibling", async () => {
  const navPaths: string[] = [];
  const onLocationChanged = (): void => {
    navPaths.push(window.location.pathname);
  };
  window.addEventListener("location-changed", onLocationChanged);

  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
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

    el.setConfig({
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
    });
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.t1_status": { state: "optimal", attributes: { status_reason: "Active" } },
        "binary_sensor.t1_mold": { state: "on" },
      },
      callWS: async <T>(): Promise<T> => richPayload as T,
    };
    await settle(el);

    const root = el.shadowRoot!;
    // Rich telemetry.alerts replaces legacy entity-level alert and deduplicates carbon_filter_replace
    const alertBtns = [...root.querySelectorAll<HTMLButtonElement>(".st-alert-item")];
    assert.equal(alertBtns.length, 2);
    assert.ok(alertBtns[0].textContent?.includes("65.2% RH ≥ 64%"));
    assert.ok(!alertBtns[0].textContent?.includes("Legacy entity alert"));
    assert.equal(
      alertBtns[0].querySelector(".st-alert-affordance")?.getAttribute("icon"),
      "mdi:chevron-right",
    );
    assert.equal(
      alertBtns[1].querySelector(".st-alert-affordance")?.getAttribute("icon"),
      "mdi:chevron-right",
    );

    // Clicking carbon_filter_replace alert navigates to Run & journal subview
    alertBtns[1].click();
    assert.equal(navPaths.at(-1), "/kraut-control/flower_tent_1-journal");

    // Lung Room row shows 1-decimal RH and mounts <kc-tooltip> as a sibling (NEVER nested in <button>)
    const lungWrap = root.querySelector(".st-lung-wrap.has-tip");
    assert.ok(lungWrap);
    assert.ok(lungWrap.textContent?.includes("46.5%"));
    assert.equal(lungWrap.querySelector("button kc-tooltip"), null);
    assert.ok(lungWrap.querySelector(":scope > kc-tooltip.st-lung-tip"));
  } finally {
    window.removeEventListener("location-changed", onLocationChanged);
    dismissFallbackToast();
  }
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
  const navPaths: string[] = [];
  const moreInfoIds: string[] = [];
  const onNav = (): void => {
    navPaths.push(window.location.pathname);
  };
  const onMoreInfo = (ev: Event): void => {
    moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("location-changed", onNav);
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = await mountCard(KrautControlStatusCard, { settle: false });

  try {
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

    const buildHass = (faultState: string, akfState: string): HomeAssistant => ({
      locale: { language: "en" },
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
      callWS: async <T>(): Promise<T> => {
        wsCalls += 1;
        return activePayload as T;
      },
    });

    // 1. Custom relative devices_path / journal_path overrides + lung_room_path: null
    el.setConfig({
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
    });
    el.hass = buildHass("off", "7800");
    await settle(el);

    const root = el.shadowRoot!;
    assert.equal(wsCalls, 1);

    // Merged carbon_filter_replace uses config.journal_path override; device_fault uses devices_path
    const faultBtn = root.querySelector<HTMLButtonElement>(
      'button[data-alert-kind="device_fault"]',
    )!;
    const akfBtn = root.querySelector<HTMLButtonElement>(
      'button[data-alert-kind="carbon_filter_replace"]',
    )!;
    const moldBtn = root.querySelector<HTMLButtonElement>(
      'button[data-alert-kind="lung_room_mold_risk"]',
    )!;
    assert.ok(faultBtn && akfBtn && moldBtn);
    faultBtn.click();
    assert.ok(navPaths.at(-1)?.endsWith("/tent-1-devices"));
    akfBtn.click();
    assert.ok(navPaths.at(-1)?.endsWith("/tent-1-journal"));
    // lung_room_path: null drops navigationPath so mold alert falls back to more-info with mdi:open-in-new
    assert.equal(
      moldBtn.querySelector(".st-alert-affordance")?.getAttribute("icon"),
      "mdi:open-in-new",
    );
    moldBtn.click();
    assert.equal(moreInfoIds.at(-1), "binary_sensor.room_mold");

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
    const staticAkf = root.querySelector<HTMLElement>(
      'div.st-alert-item.is-static[data-alert-kind="carbon_filter_replace"]',
    );
    assert.ok(staticAkf);
    assert.equal(root.querySelector('button[data-alert-kind="carbon_filter_replace"]'), null);
    assert.equal(staticAkf.querySelector(".st-alert-affordance"), null);
    assert.equal(staticAkf.getAttribute("title"), null);
    // telemetry.alerts: [] superseded legacy config.alerts (device_fault is NOT rendered!)
    assert.equal(root.querySelector('[data-alert-kind="device_fault"]'), null);
    // sidebar_enabled=False -> Limited chip, Paused chip, and action hint are non-navigable
    assert.equal(root.querySelector("button[data-limited-settings]"), null);
    assert.ok(root.querySelector("span[data-limited-settings]"));
    assert.equal(root.querySelector("button[data-paused-count]"), null);
    assert.ok(root.querySelector("span[data-paused-count]"));
    assert.equal(root.querySelector('[data-action="navigate-hint"]'), null);
  } finally {
    window.removeEventListener("location-changed", onNav);
    window.removeEventListener("hass-more-info", onMoreInfo);
    dismissFallbackToast();
  }
});
