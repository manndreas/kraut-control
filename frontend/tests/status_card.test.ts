import assert from "node:assert/strict";
import test from "node:test";

import type { HomeAssistant } from "../src/types.ts";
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

  assert.equal(formatPriorityBadge("P0_SAFETY"), "P0");
  assert.equal(formatPriorityBadge("P1_MOLD_GUARD"), "P1");
  assert.equal(formatPriorityBadge("P2_CLIMATE"), "P2");
  assert.equal(formatPriorityBadge("P3_OPTIMIZATION"), "P3");
  assert.equal(formatPriorityBadge("P4_CONVENIENCE"), "P4");
  assert.equal(formatPriorityBadge(""), null);

  assert.equal(
    shouldShowResumeAction({ state: "optimal", attributes: {} }, "button.t_resume"),
    false,
  );
  assert.equal(
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, "button.t_resume"),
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
    shouldShowResumeAction({ state: "paused_maintenance", attributes: {} }, null),
    false,
  );
});

test("Lit Status card renders multi-line reason, priority tooltip, Resume Autopilot button, and more-info", async () => {
  assert.ok(customElements.get("kraut-control-status-card"));
  assert.ok(
    (window.customCards ?? []).some((c) => c.type === "kraut-control-status-card"),
  );
  assert.equal(
    KrautControlStatusCard.getStubConfig().type,
    "custom:kraut-control-status-card",
  );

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
      callWS: async <T,>(): Promise<T> => ({}) as T,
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
    assert.ok(root.querySelector("kc-tooltip"), "expected priority tooltip");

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
