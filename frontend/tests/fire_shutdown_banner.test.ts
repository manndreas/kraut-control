import assert from "node:assert/strict";
import { render, type TemplateResult } from "lit";
import { afterEach, describe, it, vi } from "vitest";

import "../src/cards/overview/overview-card.ts";
import "../src/cards/status/status-card.ts";
import type { KrautControlOverviewCard } from "../src/cards/overview/overview-card.ts";
import { renderHardwareWiringOverview } from "../src/cards/settings/render_wiring.ts";
import { tCard } from "../src/cards/shared.ts";
import type { KrautControlStatusCard } from "../src/cards/status/status-card.ts";
import { extractHaErrorMessage, localizeHaErrorCode } from "../src/errors.ts";
import { SETTINGS_CARD_I18N } from "../src/generated/i18n/settings_card.ts";
import { STATUS_CARD_I18N } from "../src/generated/i18n/status_card.ts";
import {
  acknowledgeFireShutdown,
  formatFireTriggeredTimestamp,
  renderFireShutdownBanner,
  resolveFireOriginLabel,
} from "../src/shared/fire_shutdown_banner.ts";
import { resolveAlertMeta, resolveStatusPresentation } from "../src/shared/status.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type { FireShutdownBannerPayload, HomeAssistant } from "../src/types.ts";
import {
  createMockHass,
  makeOverviewPayload,
  makeStatusTelemetryPayload,
} from "./fixtures/payloads.ts";

function _renderLit(tpl: TemplateResult | typeof import("lit").nothing): HTMLDivElement {
  const container = document.createElement("div");
  render(tpl, container);
  return container;
}

async function _mountCard<T extends KrautControlStatusCard | KrautControlOverviewCard>(
  tag: string,
  config: Record<string, unknown>,
  hass: HomeAssistant,
): Promise<T> {
  const card = document.createElement(tag) as T;
  card.setConfig(config as never);
  card.hass = hass;
  document.body.appendChild(card);
  await _flush(card);
  return card;
}

function _makeFireBanner(
  overrides: Partial<FireShutdownBannerPayload> = {},
): FireShutdownBannerPayload {
  return {
    active: true,
    triggered_at_utc: "2026-12-30T10:15:00+00:00",
    origin_zone: "growbox",
    triggered_by_names: ["Tent Smoke Detector"],
    active_alarm_names: [],
    unavailable_detector_names: [],
    can_acknowledge: true,
    requires_unavailable_confirm: false,
    is_admin: true,
    entity_id: "binary_sensor.flower_tent_1_fire_shutdown",
    ...overrides,
  };
}

async function _flush(el: KrautControlStatusCard | KrautControlOverviewCard): Promise<void> {
  await el.updateComplete;
  await new Promise((resolve) => setTimeout(resolve, 0));
  await el.updateComplete;
}

describe("P0 fire shutdown banner helpers & shared contracts", () => {
  it("resolves origin labels, timestamps, status presentation, alert meta, and localized error codes", () => {
    const en = STATUS_CARD_I18N.en;
    assert.equal(resolveFireOriginLabel("growbox", en), "Growbox");
    assert.equal(resolveFireOriginLabel("lung_room", en), "Lung Room");
    assert.equal(resolveFireOriginLabel("sibling_growbox", en), "Shared Lung Room");
    assert.equal(resolveFireOriginLabel("other", en), "Growbox");

    assert.equal(formatFireTriggeredTimestamp(null, "en"), "");
    assert.equal(formatFireTriggeredTimestamp("   ", "en"), "");
    assert.equal(formatFireTriggeredTimestamp("not-a-date", "en"), "");
    assert.ok(formatFireTriggeredTimestamp("2026-12-30T10:15:00Z", "en").length > 0);
    assert.ok(formatFireTriggeredTimestamp("2026-12-30T10:15:00Z", "de").length > 0);

    assert.deepEqual(resolveStatusPresentation("emergency_fire_shutdown"), {
      tone: "red",
      icon: "mdi:fire-alert",
    });
    assert.deepEqual(resolveAlertMeta("fire_shutdown"), {
      severity: "error",
      icon: "mdi:fire-alert",
    });

    assert.match(localizeHaErrorCode("fire_detector_still_active", "en") ?? "", /alarming/i);
    assert.match(localizeHaErrorCode("fire_detector_still_active", "de") ?? "", /auslöst/i);
    assert.match(
      localizeHaErrorCode("fire_detector_unavailable_ack_blocked", "en") ?? "",
      /unavailable/i,
    );
    assert.match(
      localizeHaErrorCode("fire_detector_unavailable_ack_blocked", "de") ?? "",
      /nicht verfügbar/i,
    );
    assert.match(
      extractHaErrorMessage({ code: "fire_detector_still_active" }, "fallback", "en"),
      /alarming/i,
    );
  });

  it("acknowledgeFireShutdown routes entry_id, growbox, or entity_id cleanly", async () => {
    const calls: Record<string, unknown>[] = [];
    const hass = {
      callWS: vi.fn(async (msg: Record<string, unknown>) => {
        calls.push(msg);
        return { acknowledged: true };
      }),
    } as unknown as HomeAssistant;

    await acknowledgeFireShutdown(hass, {
      entryId: "entry_1",
      growbox: "Tent 1",
      allowUnavailable: false,
      lang: "en",
    });
    await acknowledgeFireShutdown(hass, {
      growbox: "Tent 1",
      allowUnavailable: true,
      lang: "de",
    });
    await acknowledgeFireShutdown(hass, {
      entityId: "sensor.tent_1_status",
      allowUnavailable: false,
      lang: "en",
    });
    await acknowledgeFireShutdown(hass, {
      allowUnavailable: false,
      lang: "en",
    });

    assert.deepEqual(calls[0], {
      type: "kraut_control/acknowledge_fire_shutdown",
      allow_unavailable: false,
      language: "en",
      entry_id: "entry_1",
    });
    assert.deepEqual(calls[1], {
      type: "kraut_control/acknowledge_fire_shutdown",
      allow_unavailable: true,
      language: "de",
      growbox: "Tent 1",
    });
    assert.deepEqual(calls[2], {
      type: "kraut_control/acknowledge_fire_shutdown",
      allow_unavailable: false,
      language: "en",
      entity_id: "sensor.tent_1_status",
    });
    assert.deepEqual(calls[3], {
      type: "kraut_control/acknowledge_fire_shutdown",
      allow_unavailable: false,
      language: "en",
    });
  });

  it("renderFireShutdownBanner covers busy, empty metadata, non-array names, and fallback branches", () => {
    const labels = STATUS_CARD_I18N.en;
    const baseOpts = {
      hass: { user: { is_admin: true } } as unknown as HomeAssistant,
      lang: "en",
      labels,
      confirmOpen: false,
      busy: false,
      error: null,
      onOpenConfirm: () => {},
      onCancelConfirm: () => {},
      onConfirmAck: () => {},
    };

    // Inactive banner renders nothing.
    const inactiveDom = _renderLit(
      renderFireShutdownBanner({
        ...baseOpts,
        fire: _makeFireBanner({ active: false }),
      }),
    );
    assert.equal(inactiveDom.querySelector("[data-fire-shutdown-banner]"), null);

    // Busy open button + empty timestamp/triggers + non-string/non-array inputs.
    const busyOpenDom = _renderLit(
      renderFireShutdownBanner({
        ...baseOpts,
        busy: true,
        confirmOpen: false,
        fire: _makeFireBanner({
          triggered_at_utc: null,
          triggered_by_names: [123 as unknown as string, "  "],
          active_alarm_names: null as unknown as string[],
          unavailable_detector_names: null as unknown as string[],
        }),
      }),
    );
    assert.equal(busyOpenDom.querySelector(".kc-fire-time"), null);
    assert.equal(busyOpenDom.querySelector(".kc-fire-triggers"), null);
    const busyOpenBtn = busyOpenDom.querySelector<HTMLButtonElement>(
      '[data-action="fire-ack-open"]',
    );
    assert.equal(busyOpenBtn?.getAttribute("aria-busy"), "true");
    assert.equal(busyOpenBtn?.disabled, true);
    assert.match(busyOpenBtn?.textContent ?? "", /Acknowledging/i);

    // Busy confirm bar + requires_unavailable_confirm fallback to triggeredNames when unavailable list is empty.
    const busyConfirmDom = _renderLit(
      renderFireShutdownBanner({
        ...baseOpts,
        busy: true,
        confirmOpen: true,
        fire: _makeFireBanner({
          triggered_by_names: ["Fallback Trigger"],
          unavailable_detector_names: [],
          requires_unavailable_confirm: true,
        }),
      }),
    );
    const confirmBtn = busyConfirmDom.querySelector<HTMLButtonElement>(
      '[data-action="fire-ack-confirm"]',
    );
    assert.equal(confirmBtn?.getAttribute("aria-busy"), "true");
    assert.equal(confirmBtn?.disabled, true);
    assert.match(
      busyConfirmDom.querySelector("[data-fire-unavail-warn]")?.textContent ?? "",
      /Fallback Trigger/,
    );
  });

  it("renders fire_detector sensors in Settings Hub hardware wiring overview", () => {
    const container = _renderLit(
      renderHardwareWiringOverview(
        {
          bindings: [],
          sensors: [
            {
              entity_id: "binary_sensor.tent_smoke",
              name: "Tent Smoke",
              metric: "fire_detector",
              placement: "monitor_only",
              placement_label: "P0",
            },
          ],
          subentries: [],
          ambiguous_group_count: 0,
          deep_link: "/config/integrations/integration/kraut_control",
        },
        {
          lang: "en",
          t: (k, p) => tCard(SETTINGS_CARD_I18N, "en", k, p),
          onDeepLinkClick: () => {},
        },
      ),
    );
    const icon = container.querySelector(".sh-wiring-metric-icon");
    assert.equal(icon?.getAttribute("icon"), "mdi:smoke-detector-variant-alert");
    assert.match(container.textContent ?? "", /Smoke \/ heat detector/);
  });
});

describe("Status Card P0 fire shutdown banner", () => {
  afterEach(() => {
    dismissFallbackToast();
    document.body.innerHTML = "";
  });

  it("renders zero banner DOM nodes when fire_shutdown is absent or inactive", async () => {
    const tel = makeStatusTelemetryPayload();
    const { hass } = createMockHass({
      states: {
        "sensor.tent_status": {
          state: "optimal",
          attributes: { active_priority: "P3", status_reason: "Optimal" },
        },
      },
      payload: tel,
    });
    const card = await _mountCard<KrautControlStatusCard>(
      "kraut-control-status-card",
      { entity: "sensor.tent_status", growbox: "Flower Tent 1", show_telemetry: true },
      hass,
    );
    await _flush(card);

    assert.equal(card.shadowRoot?.querySelector("[data-fire-shutdown-banner]"), null);
    assert.ok(card.getCardSize() >= 1);
  });

  it("handles alarming, cleared, unavailable-confirm, non-admin, cancel, success, and WS error flows", async () => {
    let currentTel = makeStatusTelemetryPayload({
      alerts: [
        {
          kind: "fire_shutdown",
          severity: "error",
          title: "Fire shutdown active",
          detail: "Tent Smoke Detector",
        },
        {
          kind: "device_fault",
          severity: "error",
          title: "Device fault",
          detail: "Exhaust offline",
        },
      ],
      fire_shutdown: _makeFireBanner({
        active_alarm_names: ["Tent Smoke Detector"],
        can_acknowledge: false,
      }),
    });
    let ackShouldFail = false;
    const ackCalls: Record<string, unknown>[] = [];
    const { hass } = createMockHass({
      states: {
        "sensor.tent_status": {
          state: "emergency_fire_shutdown",
          attributes: { active_priority: "P0", status_reason: "Emergency fire shutdown" },
        },
      },
      payload: async (msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/status_telemetry") {
          return currentTel;
        }
        if (msg.type === "kraut_control/acknowledge_fire_shutdown") {
          ackCalls.push(msg);
          if (ackShouldFail) {
            throw { code: "fire_detector_still_active", message: "Still alarming" };
          }
          currentTel = makeStatusTelemetryPayload();
          return { acknowledged: true };
        }
        return {};
      },
    });

    const card = await _mountCard<KrautControlStatusCard>(
      "kraut-control-status-card",
      { entity: "sensor.tent_status", growbox: "Flower Tent 1", show_telemetry: true },
      hass,
    );
    await _flush(card);

    // 1. Alarming state: button disabled, red detector pill, duplicate fire_shutdown alert row suppressed.
    const root = card.shadowRoot;
    assert.ok(root);
    const banner = root.querySelector<HTMLElement>("[data-fire-shutdown-banner]");
    assert.ok(banner);
    assert.equal(banner.getAttribute("role"), "alert");
    assert.equal(banner.getAttribute("aria-live"), "assertive");
    const detectorChip = banner.querySelector<HTMLButtonElement>("[data-fire-detector-state]");
    assert.equal(detectorChip?.getAttribute("data-fire-detector-state"), "alarming");
    assert.equal(detectorChip?.tagName, "BUTTON");
    const moreInfoSpy = vi.fn();
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoSpy((ev as CustomEvent<{ entityId?: string }>).detail?.entityId);
    });
    detectorChip?.click();
    assert.deepEqual(moreInfoSpy.mock.calls, [["binary_sensor.flower_tent_1_fire_shutdown"]]);
    const openBtn = banner.querySelector<HTMLButtonElement>('[data-action="fire-ack-open"]');
    assert.ok(openBtn?.disabled);
    assert.equal(root.querySelectorAll('[data-alert-kind="fire_shutdown"]').length, 0);
    assert.ok(card.getCardSize() >= 4);

    // 2. Non-admin state: shows administrator note, no acknowledge button.
    currentTel = makeStatusTelemetryPayload({
      fire_shutdown: _makeFireBanner({
        origin_zone: "lung_room",
        is_admin: false,
      }),
    });
    card.setConfig({
      entity: "sensor.tent_status",
      growbox: "Flower Tent 1",
      show_telemetry: true,
      language: "de",
    });
    await _flush(card);
    assert.ok(root.querySelector("[data-fire-admin-note]"));
    assert.equal(root.querySelector('[data-action="fire-ack-open"]'), null);
    assert.equal(
      root.querySelector("[data-fire-origin]")?.getAttribute("data-fire-origin"),
      "lung_room",
    );

    // 3. Unavailable detector (admin): amber pill, confirm bar shows unavailable warning, cancel & Escape work.
    currentTel = makeStatusTelemetryPayload({
      fire_shutdown: _makeFireBanner({
        origin_zone: "sibling_growbox",
        unavailable_detector_names: ["Room Smoke Sensor"],
        can_acknowledge: true,
        requires_unavailable_confirm: true,
        is_admin: true,
      }),
    });
    card.setConfig({
      entity: "sensor.tent_status",
      growbox: "Flower Tent 1",
      show_telemetry: true,
      language: "en",
    });
    await _flush(card);
    assert.equal(
      root.querySelector("[data-fire-detector-state]")?.getAttribute("data-fire-detector-state"),
      "unavailable",
    );
    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-open"]')?.click();
    await _flush(card);
    assert.ok(root.querySelector("[data-fire-confirm]"));
    assert.ok(root.querySelector("[data-fire-unavail-warn]"));

    // Cancel closes confirm bar.
    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-cancel"]')?.click();
    await _flush(card);
    assert.equal(root.querySelector("[data-fire-confirm]"), null);

    // Reopen and trigger WS error -> error displayed visibly without swallowing.
    ackShouldFail = true;
    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-open"]')?.click();
    await _flush(card);
    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-confirm"]')?.click();
    await _flush(card);
    const errBox = root.querySelector("[data-fire-error]");
    assert.ok(errBox);
    assert.match(errBox.textContent ?? "", /Still alarming/);

    // Retry and succeed -> passes allow_unavailable: true and clears banner after refresh.
    ackShouldFail = false;
    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-confirm"]')?.click();
    await _flush(card);
    assert.equal(ackCalls.at(-1)?.allow_unavailable, true);
    assert.equal(root.querySelector("[data-fire-shutdown-banner]"), null);
  });
});

describe("Overview Card P0 fire shutdown banner", () => {
  afterEach(() => {
    dismissFallbackToast();
    document.body.innerHTML = "";
  });

  it("renders zero banner DOM nodes when fire_shutdown is absent", async () => {
    const payload = makeOverviewPayload();
    const { hass } = createMockHass({
      payload,
    });
    const card = await _mountCard<KrautControlOverviewCard>(
      "kraut-control-overview-card",
      { growbox: "Flower Tent 1" },
      hass,
    );
    await _flush(card);

    assert.equal(card.shadowRoot?.querySelector("[data-fire-shutdown-banner]"), null);
  });

  it("renders cleared fire banner at top, confirms acknowledgement, and handles WS errors", async () => {
    let currentPayload = makeOverviewPayload({
      status: {
        state: "emergency_fire_shutdown",
        label: "Emergency fire shutdown",
        reason: "emergency fire shutdown — smoke or heat detector triggered",
        priority: "P0",
        advisor_recommendation: null,
        excluded_actuators_count: 0,
        excluded_actuator_names: [],
        timers: [],
      },
      alerts: [
        {
          kind: "fire_shutdown",
          severity: "error",
          title: "Fire shutdown active",
          detail: "Tent Smoke Detector",
        },
      ],
      fire_shutdown: _makeFireBanner({
        active_alarm_names: [],
        unavailable_detector_names: [],
        can_acknowledge: true,
        requires_unavailable_confirm: false,
      }),
    });
    let failNext = true;
    const ackCalls: Record<string, unknown>[] = [];
    const { hass } = createMockHass({
      payload: async (msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/growbox_overview") {
          return currentPayload;
        }
        if (msg.type === "kraut_control/acknowledge_fire_shutdown") {
          ackCalls.push(msg);
          if (failNext) {
            failNext = false;
            throw { code: "fire_detector_unavailable_ack_blocked" };
          }
          currentPayload = makeOverviewPayload();
          return { acknowledged: true };
        }
        return {};
      },
    });

    const card = await _mountCard<KrautControlOverviewCard>(
      "kraut-control-overview-card",
      { growbox: "Flower Tent 1" },
      hass,
    );
    await _flush(card);

    const root = card.shadowRoot;
    assert.ok(root);
    const banner = root.querySelector<HTMLElement>("[data-fire-shutdown-banner]");
    assert.ok(banner);
    assert.equal(
      banner.querySelector("[data-fire-detector-state]")?.getAttribute("data-fire-detector-state"),
      "clear",
    );
    assert.equal(root.querySelector('[data-alert-item="fire_shutdown"]'), null);
    assert.equal(card.getCardSize(), 8);

    // Open confirm -> cancel -> reopen -> error -> retry success.
    banner.querySelector<HTMLButtonElement>('[data-action="fire-ack-open"]')?.click();
    await _flush(card);
    assert.ok(root.querySelector("[data-fire-confirm]"));
    assert.equal(root.querySelector("[data-fire-unavail-warn]"), null);
    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-cancel"]')?.click();
    await _flush(card);
    assert.equal(root.querySelector("[data-fire-confirm]"), null);

    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-open"]')?.click();
    await _flush(card);
    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-confirm"]')?.click();
    await _flush(card);
    assert.match(root.querySelector("[data-fire-error]")?.textContent ?? "", /unavailable/i);

    root.querySelector<HTMLButtonElement>('[data-action="fire-ack-confirm"]')?.click();
    await _flush(card);
    assert.equal(ackCalls.at(-1)?.allow_unavailable, false);
    assert.equal(root.querySelector("[data-fire-shutdown-banner]"), null);

    // Resetting hass to null cleans up cleanly.
    card.hass = null;
    await _flush(card);
  });

  it("places the Overview fire shutdown banner directly below .ov-head-block so the growbox heading stays at the top", async () => {
    const payload = makeOverviewPayload({
      status: {
        state: "emergency_fire_shutdown",
        label: "Emergency fire shutdown",
        reason: "Smoke detected",
        priority: "P0",
        advisor_recommendation: null,
        excluded_actuators_count: 0,
        excluded_actuator_names: [],
        timers: [],
      },
      fire_shutdown: _makeFireBanner({ can_acknowledge: true }),
    });
    const { hass } = createMockHass({ payload });
    const card = await _mountCard<KrautControlOverviewCard>(
      "kraut-control-overview-card",
      { growbox: "Flower Tent 1" },
      hass,
    );
    await _flush(card);

    const stack = card.shadowRoot?.querySelector(".ov-stack");
    assert.ok(stack);
    const children = Array.from(stack.children);
    const headIdx = children.findIndex((el) => el.classList.contains("ov-head-block"));
    const fireIdx = children.findIndex((el) => el.hasAttribute("data-fire-shutdown-banner"));
    assert.ok(headIdx >= 0 && fireIdx === headIdx + 1);
  });

  it("hydrates fire banner on standalone/Lung-Room status cards only during emergency_fire_shutdown (zero WS when healthy)", async () => {
    const wsCalls: string[] = [];
    const fireTel = makeStatusTelemetryPayload({
      fire_shutdown: _makeFireBanner({ origin_zone: "lung_room", can_acknowledge: true }),
    });
    const { hass: healthyHass } = createMockHass({
      states: {
        "sensor.lung_status": {
          state: "optimal",
          attributes: { active_priority: "P3", status_reason: "Optimal" },
        },
      },
      payload: async (msg: Record<string, unknown>) => {
        wsCalls.push(String(msg.type));
        return fireTel;
      },
    });
    // Note: show_telemetry is NOT set (standalone / Lung Room mode).
    const card = await _mountCard<KrautControlStatusCard>(
      "kraut-control-status-card",
      { entity: "sensor.lung_status", growbox: "Lung Room" },
      healthyHass,
    );
    await _flush(card);
    assert.equal(wsCalls.length, 0, "Healthy standalone status card must make zero WS calls");
    assert.equal(card.shadowRoot?.querySelector("[data-fire-shutdown-banner]"), null);

    // Transition into emergency_fire_shutdown -> hydrates telemetry & renders fire recovery banner
    card.hass = {
      ...healthyHass,
      states: {
        "sensor.lung_status": {
          state: "emergency_fire_shutdown",
          attributes: {
            active_priority: "P0",
            status_reason: "Smoke detected",
            excluded_actuators_count: 2,
          },
        },
      },
    };
    await _flush(card);
    assert.ok(wsCalls.includes("kraut_control/status_telemetry"));
    assert.ok(card.shadowRoot?.querySelector("[data-fire-shutdown-banner]"));
    // Full tent telemetry chips remain hidden when show_telemetry !== true
    assert.equal(card.shadowRoot?.querySelector("[data-telemetry-block]"), null);
    // Resume Autopilot is strictly hidden during P0 emergency state
    assert.equal(card.shadowRoot?.querySelector('[data-action="resume-autopilot"]'), null);
  });
});
