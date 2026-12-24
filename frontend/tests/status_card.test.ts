import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { StatusCardConfig } from "../src/cards/status/status-card.ts";
import type { HomeAssistant, PhaseTipPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlStatusCard } = await import("../src/cards/status/status-card.ts");
const { shouldShowResumeAction } = await import("../src/cards/status/helpers.ts");
const { formatPriorityBadge, resolveStatusPresentation } = await import("../src/shared/status.ts");
const { STATUS_CARD_I18N } = await import("../src/generated/i18n/status_card.ts");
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
    assert.ok(el.shadowRoot!.textContent!.includes("Warte auf KrautControl-Status…"));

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

    // advisor_recommendation takes precedence over status_reason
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

    // unavailable & unknown without status_reason show honest detail subtitle (no duplicate title)
    el.hass = makeHass({ state: "unavailable" });
    await settle(el);
    assert.ok(root.querySelector("ha-card.tone-grey"));
    assert.ok(root.textContent!.includes("Unavailable"));
    assert.ok(root.textContent!.includes("Waiting for KrautControl integration data."));

    el.hass = makeHass({ state: "unknown", attributes: {} });
    await settle(el);
    assert.ok(root.textContent!.includes("Unknown"));
    assert.ok(root.textContent!.includes("Waiting for KrautControl integration data."));

    // optimal without attributes omits subtitle, priority badge, chip, and resume button
    el.hass = makeHass({ state: "optimal" });
    await settle(el);
    assert.ok(root.querySelector("ha-card.tone-green"));
    assert.equal(root.querySelector(".st-reason"), null);
    assert.equal(root.querySelector(".st-prio"), null);
    assert.equal(root.querySelector("[data-paused-count]"), null);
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
    // Non-array excluded_actuator_names renders paused chip without tooltip
    assert.ok(root.querySelector("[data-paused-count]"));
    assert.equal(root.querySelector("[data-paused-count] kc-tooltip"), null);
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
    assert.ok(el.shadowRoot!.querySelector("ha-card.is-chrome-state"));
    assert.ok(el.shadowRoot!.querySelector(".kc-error-box"));
    assert.ok(el.shadowRoot!.textContent!.includes("ws disconnected"));
    el.hass = makeErrHass();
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
    el.hass = makeHass(["Abluft 2"]);
    await settle(el);
    assert.equal(getPausedTipText(), "Abluft 2");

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
    assert.ok(discEl.shadowRoot!.querySelector(".kc-empty-state"));
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
    el.remove();
  }
});

test("Status card renders integrated Tier-1 alerts, SPA navigation, Tier-3 countdown timers, and ticks live", async () => {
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

  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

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
    // Active error alerts escalate card accent from green to red while keeping state icon green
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

    // Live Action Hints chip: top-1 + overflow, 1-click Snooze 2 h & Dismiss WS calls, error handling
    const hintWsCalls: Array<Record<string, unknown>> = [];
    let failHintWs = false;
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
    el.setConfig({ entity: "sensor.tent_status", growbox: "Tent A", language: "en" });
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
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
    window.removeEventListener("location-changed", onNav);
    el.remove();
    vi.useRealTimers();
  }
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
  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({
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
    });
    el.hass = {
      locale: { language: "en" },
      states: {
        "sensor.tent_status": { state: "optimal", attributes: {} },
        "binary_sensor.room_mold": { state: "on", attributes: {} },
        "binary_sensor.room_mold_inline": { state: "on", attributes: {} },
        "sensor.tent_carbon_filter_wear_hours": { state: "7400.5", attributes: {} },
        "binary_sensor.tent_fault": { state: "on", attributes: {} },
      },
      callWS: async <T>(): Promise<T> => ({}) as T,
    };
    await settle(el);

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
  } finally {
    el.remove();
  }
});

test("Status card self-hydrates alerts, timers, resume button, dynamic cardSize, and reconnect hydration", async () => {
  const futureIso = new Date(Date.now() + 18 * 60_000).toISOString();
  const serviceCalls: Array<{ domain: string; service: string; data: unknown }> = [];
  let wsCount = 0;

  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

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
    const reconEl = document.createElement("kraut-control-status-card") as InstanceType<
      typeof KrautControlStatusCard
    >;
    document.body.appendChild(reconEl);
    reconEl.setConfig({ growbox: "Reconnect Tent" });
    reconEl.hass = {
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
    };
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
    el.remove();
    dismissFallbackToast();
  }
});

test("Status card watches limited_actuators/conflict details, disables unavailable resume, respects language override, and fixes A11y/in-flight guards", async () => {
  const el = document.createElement("kraut-control-status-card") as InstanceType<
    typeof KrautControlStatusCard
  >;
  document.body.appendChild(el);

  try {
    // 1. Config form exposes growbox, name, and entity with EN/DE labels
    const form = KrautControlStatusCard.getConfigForm() as {
      schema: Array<{ name: string }>;
      computeLabel: (field: { name: string }) => string;
    };
    assert.deepEqual(
      form.schema.map((f) => f.name),
      ["growbox", "name", "entity"],
    );
    const prevDocLang = document.documentElement.lang;
    document.documentElement.lang = "de";
    assert.equal(form.computeLabel({ name: "growbox" }), "Growbox-Name (optional)");
    assert.equal(form.computeLabel({ name: "name" }), "Kartentitel (optional)");
    document.documentElement.lang = "en";
    assert.equal(form.computeLabel({ name: "name" }), "Card title (optional)");
    document.documentElement.lang = prevDocLang;

    // 2. Reactive signature tracks unconstrained_pct, role_label, conflict_label/detail, and resume availability
    let resumePressed = 0;
    const makeHass = (overrides: {
      unconstrained: number;
      roleLabel: string;
      conflictLabel: string;
      conflictDetail: string;
      resumeState: string;
    }): HomeAssistant => ({
      locale: { language: "en" },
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
      callWS: async <T>(): Promise<T> => ({}) as T,
      callService: async () => {
        resumePressed += 1;
      },
    });

    el.setConfig({
      entity: "sensor.tent_status",
      resume_entity: "button.tent_resume",
      language: "en",
    });
    el.hass = makeHass({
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
    el.hass = makeHass({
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
    el.remove();
    dismissFallbackToast();
  }
});
