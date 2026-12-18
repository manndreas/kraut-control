import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { StatusCardConfig } from "../src/cards/status-card.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlStatusCard,
  resolveStatusPresentation,
  formatPriorityBadge,
  shouldShowResumeAction,
} = await import("../src/cards/status-card.ts");
const { dismissFallbackToast } = await import("../src/toast.ts");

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
  assert.ok(customElements.get("kraut-control-status-card"));
  assert.ok((window.customCards ?? []).some((c) => c.type === "kraut-control-status-card"));
  assert.equal(KrautControlStatusCard.getStubConfig().type, "custom:kraut-control-status-card");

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

  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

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
    assert.ok(root.textContent!.includes("Außerhalb Zielband"));
    assert.ok(root.textContent!.includes("Zu trocken · kein Befeuchter aktiv"));
    assert.ok(root.textContent!.includes("P2"));
    assert.ok(root.textContent!.includes("1 pausiert"));
    const p2Tooltip = root.querySelector("kc-tooltip") as (HTMLElement & { text?: string }) | null;
    assert.ok(p2Tooltip, "expected priority tooltip");
    // R15-02: P2 must describe equipment & filter protection (not climate/VPD)
    assert.ok(
      String(p2Tooltip.getAttribute("text") || p2Tooltip.text || "").includes("Geräte-"),
      "P2 tooltip must reflect equipment & filter protection",
    );

    // Clicking body opens native HA hass-more-info dialog
    (root.querySelector(".st-body") as HTMLElement).click();
    assert.deepEqual(moreInfoEntities, ["sensor.growbox_andi_controller_status"]);

    // Clicking direct Resume Autopilot button calls button.press & emits snackbar toast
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

    // Manual override displays human-readable device names and orange accent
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

    // Failed resume surfaces readable HA error via extractHaErrorMessage & dismisses cleanly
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
    el.remove();
    dismissFallbackToast();
  }
});

test("Status card waiting state, sizing, hass getter/setter, keyboard & icon more-info, and locales", async () => {
  const moreInfoEntities: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

  try {
    assert.equal(el.getCardSize(), 2);
    assert.deepEqual(el.getGridOptions(), { columns: "full", rows: "auto" });
    assert.equal(el.hass, null);

    // Waiting state in English (no entity / no stateObj)
    el.setConfig(undefined as unknown as StatusCardConfig);
    await settle(el);
    assert.ok(el.shadowRoot!.querySelector("ha-card.tone-grey"));
    assert.ok(el.shadowRoot!.textContent!.includes("Waiting for KrautControl status…"));

    // Waiting state in German when entity is missing from hass.states
    const waitHass: HomeAssistant = {
      locale: { language: "de" },
      states: {},
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    el.setConfig({ entity: "sensor.missing_status" });
    el.hass = waitHass;
    assert.equal(el.hass, waitHass);
    await settle(el);
    assert.ok(el.shadowRoot!.textContent!.includes("Warte auf KrautControl-Status…"));

    // English locale with custom name, icon click, and keyboard navigation (Enter, Space, other)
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
    const iconBtn = root.querySelector(".st-icon-wrap") as HTMLButtonElement;
    assert.equal(iconBtn.getAttribute("aria-label"), "Flower Tent Controller");
    iconBtn.click();
    assert.deepEqual(moreInfoEntities, ["sensor.tent_status"]);

    const body = root.querySelector(".st-body") as HTMLElement;
    const enterEv = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    body.dispatchEvent(enterEv);
    assert.equal(enterEv.defaultPrevented, true);
    assert.equal(moreInfoEntities.length, 2);

    const spaceEv = new KeyboardEvent("keydown", { key: " ", cancelable: true });
    body.dispatchEvent(spaceEv);
    assert.equal(spaceEv.defaultPrevented, true);
    assert.equal(moreInfoEntities.length, 3);

    const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    body.dispatchEvent(escEv);
    assert.equal(escEv.defaultPrevented, false);
    assert.equal(moreInfoEntities.length, 3);

    // Without config.name, aria-label falls back to localized headingFallback
    el.setConfig({ entity: "sensor.tent_status", language: "en" });
    await settle(el);
    assert.equal(
      root.querySelector(".st-icon-wrap")?.getAttribute("aria-label"),
      "Controller status",
    );

    // Setting hass back to null returns waiting card
    el.hass = null;
    assert.equal(el.hass, null);
    await settle(el);
    assert.ok(root.querySelector(".st-hint"));
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
    el.remove();
  }
});

test("Status card handles advisor_observing, manual_override, unavailable/unknown, optimal, and formatEntityState", async () => {
  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

  try {
    el.setConfig({ entity: "sensor.tent_status", language: "en" });
    const makeHass = (
      stateObj: { state: string; attributes?: Record<string, unknown> },
      formatEntityState?: HomeAssistant["formatEntityState"],
    ): HomeAssistant => ({
      locale: { language: "en" },
      states: { "sensor.tent_status": stateObj },
      callWS: async <T>(): Promise<T> => ({}) as T,
      formatEntityState,
    });

    // advisor_observing with advisor_recommendation
    el.hass = makeHass({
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
    el.hass = makeHass({
      state: "advisor_observing",
      attributes: {
        advisor_recommendation: "   ",
        status_reason: "Monitoring room baseline",
      },
    });
    await settle(el);
    assert.ok(root.textContent!.includes("Monitoring room baseline"));

    // manual_override in English with override names
    el.hass = makeHass({
      state: "manual_override",
      attributes: { manual_override_names: ["Exhaust Fan", "Humidifier"] },
    });
    await settle(el);
    assert.ok(root.textContent!.includes("Manual hold: Exhaust Fan, Humidifier"));

    // manual_override without override names falls back to status_reason
    el.hass = makeHass({
      state: "manual_override",
      attributes: { manual_override_names: [], status_reason: "Manual switch toggle" },
    });
    await settle(el);
    assert.ok(root.textContent!.includes("Manual switch toggle"));

    // unavailable & unknown without status_reason show localized unavailable subtitle
    el.hass = makeHass({ state: "unavailable" });
    await settle(el);
    assert.ok(root.querySelector("ha-card.tone-grey"));
    assert.ok(root.textContent!.includes("Status unavailable"));

    el.hass = makeHass({ state: "unknown", attributes: {} });
    await settle(el);
    assert.ok(root.textContent!.includes("Status unavailable"));

    // optimal with no attributes / no reason renders no subtitle, no priority badge, no resume button
    el.hass = makeHass({ state: "optimal" });
    await settle(el);
    assert.ok(root.querySelector("ha-card.tone-green"));
    assert.equal(root.querySelector(".st-reason"), null);
    assert.equal(root.querySelector(".st-prio"), null);
    assert.equal(root.querySelector(".st-paused-chip"), null);
    assert.equal(root.querySelector(".st-resume-btn"), null);

    // formatEntityState returning distinct formatted label is used
    el.hass = makeHass(
      { state: "heating", attributes: { status_reason: "Warming up" } },
      () => "Actively Heating Tent",
    );
    await settle(el);
    assert.equal(
      root.querySelector(".st-state-title")?.textContent?.trim(),
      "Actively Heating Tent",
    );

    // formatEntityState returning raw state falls back to bilingual map
    el.hass = makeHass({ state: "cooling_passive" }, (st) => st.state);
    await settle(el);
    assert.equal(
      root.querySelector(".st-state-title")?.textContent?.trim(),
      "Cooling (passive exhaust)",
    );

    // formatEntityState throwing falls back to bilingual map
    el.hass = makeHass({ state: "dehumidifying" }, () => {
      throw new Error("formatter unavailable");
    });
    await settle(el);
    assert.equal(root.querySelector(".st-state-title")?.textContent?.trim(), "Dehumidifying");

    // Unknown custom state not in locale map falls back to raw state string
    el.hass = makeHass({
      state: "custom_future_state",
      attributes: { excluded_actuators_count: 1, excluded_actuator_names: "not-an-array" },
    });
    await settle(el);
    assert.equal(root.querySelector(".st-state-title")?.textContent?.trim(), "custom_future_state");
    assert.equal(root.querySelector(".st-paused-chip")?.getAttribute("title"), "");
  } finally {
    el.remove();
  }
});

test("Status card Resume button supports callWS fallback, busy-guard, and missing service transport", async () => {
  const notifications: string[] = [];
  const onNotif = (ev: Event): void => {
    notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onNotif);

  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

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

    // 3. Neither callService nor callWS present still resolves cleanly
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
    assert.equal(el.shadowRoot!.querySelector(".kc-alert.is-error"), null);
  } finally {
    window.removeEventListener("hass-notification", onNotif);
    el.remove();
    dismissFallbackToast();
  }
});

test("Status card auto-hydrates entity via WS with retry cooldown, error recovery, and stale-seq guard", async () => {
  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

  const nowSpy = vi.spyOn(Date, "now");
  let fakeNow = 1_000_000;
  nowSpy.mockImplementation(() => fakeNow);

  try {
    // 1. Missing callWS returns early without error
    el.setConfig({ growbox: "Tent A" });
    el.hass = { locale: { language: "en" }, states: {} } as unknown as HomeAssistant;
    await settle(el);
    assert.ok(el.shadowRoot!.querySelector(".st-hint"));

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

    // 3. Not-found response sets 15s cooldown; same key skips retry until cooldown expires or lang changes
    let notFoundCalls = 0;
    const makeNotFoundHass = (lang: string): HomeAssistant => ({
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
    });

    el.hass = null;
    el.setConfig({});
    el.hass = makeNotFoundHass("en");
    await settle(el);
    assert.equal(notFoundCalls, 1);

    // Same key during cooldown -> skipped
    el.hass = makeNotFoundHass("en");
    await settle(el);
    assert.equal(notFoundCalls, 1);

    // Language changes -> attemptKey changes -> re-fetches immediately
    el.hass = makeNotFoundHass("de");
    await settle(el);
    assert.equal(notFoundCalls, 2);

    // Advance clock past 15s cooldown -> retries and resolves entity
    fakeNow += 16_000;
    el.hass = makeNotFoundHass("de");
    await settle(el);
    assert.equal(notFoundCalls, 3);
    assert.ok(el.shadowRoot!.textContent!.includes("Standby"));

    // 4. Error in _hydrateEntity sets cooldown and recovers after 15s
    let errCalls = 0;
    const makeErrHass = (): HomeAssistant => ({
      locale: { language: "en" },
      states: {
        "sensor.recovered": { state: "heating", attributes: {} },
      },
      callWS: async <T>(): Promise<T> => {
        errCalls += 1;
        if (errCalls === 1) {
          throw new Error("ws disconnected");
        }
        return { found: true, status_entity_id: "sensor.recovered" } as PhaseTipPayload as T;
      },
    });
    el.hass = null;
    el.setConfig({ growbox: "Retry Tent" });
    el.hass = makeErrHass();
    await settle(el);
    assert.equal(errCalls, 1);
    el.hass = makeErrHass();
    await settle(el);
    assert.equal(errCalls, 1);
    fakeNow += 16_000;
    el.hass = makeErrHass();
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
    assert.ok(el.shadowRoot!.querySelector(".st-hint"));

    // Interrupt again -> seq increments, then stale #2 rejects -> ignored
    el.setConfig({ growbox: "Fresh 3" });
    assert.equal(resolvers.length, 3);
    resolvers[1].reject(new Error("stale failure"));
    await settle(el);
    assert.ok(el.shadowRoot!.querySelector(".st-hint"));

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
    el.remove();
  }
});

test("Status card keeps tooltip outside role=button, updates excluded_actuator_names title, localizes Dismiss, and cancels hydration on disconnect", async () => {
  const moreInfoEntities: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    moreInfoEntities.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

  try {
    el.setConfig({
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "de",
    });
    const makeHass = (excludedNames: string[]): HomeAssistant => ({
      locale: { language: "de" },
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
      callWS: async <T>(): Promise<T> => ({}) as T,
      callService: async () => {
        throw new Error("Resume blocked");
      },
    });

    el.hass = makeHass(["Umluft 1"]);
    await settle(el);

    const root = el.shadowRoot!;
    const body = root.querySelector(".st-body") as HTMLElement;
    const tip = root.querySelector("kc-tooltip") as HTMLElement;
    assert.ok(body);
    assert.ok(tip);
    assert.equal(body.contains(tip), false, "kc-tooltip must not be nested inside role=button");

    // Pressing Enter or Space on the tooltip trigger must NOT open hass-more-info
    const tipBtn = tip.shadowRoot!.querySelector("button.kc-tip-btn") as HTMLButtonElement;
    tipBtn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }),
    );
    tipBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
    assert.equal(moreInfoEntities.length, 0);

    // Changing excluded_actuator_names with same count updates chip title
    assert.equal(root.querySelector(".st-paused-chip")?.getAttribute("title"), "Umluft 1");
    el.hass = makeHass(["Abluft 2"]);
    await settle(el);
    assert.equal(root.querySelector(".st-paused-chip")?.getAttribute("title"), "Abluft 2");

    // German error alert dismiss button uses localized aria-label
    (root.querySelector('[data-action="resume-autopilot"]') as HTMLButtonElement).click();
    await settle(el);
    assert.equal(root.querySelector(".kc-alert-dismiss")?.getAttribute("aria-label"), "Schließen");

    // Disconnecting mid-hydration invalidates pending WS response
    let resolveHydrate!: (v: PhaseTipPayload) => void;
    const discEl = document.createElement("kraut-control-status-card") as InstanceType<
      typeof KrautControlStatusCard
    >;
    document.body.appendChild(discEl);
    discEl.setConfig({ growbox: "Disc Tent" });
    discEl.hass = {
      locale: { language: "en" },
      states: { "sensor.disc_status": { state: "optimal", attributes: {} } },
      callWS: <T>(): Promise<T> =>
        new Promise<T>((resolve) => {
          resolveHydrate = (v) => resolve(v as T);
        }),
    };
    discEl.remove();
    resolveHydrate({
      found: true,
      language: "en",
      heading: "",
      status_entity_id: "sensor.disc_status",
    });
    await settle(discEl);
    assert.ok(discEl.shadowRoot!.querySelector(".st-hint"));
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
    el.remove();
  }
});
