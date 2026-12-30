import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import { isFaultDevice } from "../src/cards/actuators/helpers.ts";
import { quantizePowerState } from "../src/cards/shared.ts";
import { KrautControlTooltip } from "../src/components/tooltip.ts";
import {
  consumeFieldGuideDeepLink,
  consumeSettingsHandoff,
  readLastActiveGrowbox,
} from "../src/shared/nav_handoff.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  ActuatorLimitInfo,
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  ActuatorOverviewSensor,
  HomeAssistant,
} from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeActuatorDevice,
  makeActuatorSensor,
  makeActuatorsPayload,
} from "./fixtures/payloads.ts";

const FIXED_NOW_ISO = "2026-06-15T12:00:00Z";

const activeCleanups: Array<() => void> = [];

afterEach(() => {
  while (activeCleanups.length > 0) {
    const cleanup = activeCleanups.pop();
    cleanup?.();
  }
  dismissFallbackToast();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function useFrozenClock(iso: string = FIXED_NOW_ISO): void {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(iso));
}

function addTrackedListener(target: EventTarget, type: string, handler: EventListener): void {
  target.addEventListener(type, handler);
  activeCleanups.push(() => {
    target.removeEventListener(type, handler);
  });
}

function listenMoreInfo(target: EventTarget = window): string[] {
  const entityIds: string[] = [];
  addTrackedListener(target, "hass-more-info", (ev) => {
    if (!(ev instanceof CustomEvent) || typeof ev.detail !== "object" || ev.detail === null) {
      return;
    }
    const entityId: unknown = Reflect.get(ev.detail, "entityId");
    if (typeof entityId === "string") {
      entityIds.push(entityId);
    }
  });
  return entityIds;
}

function listenNotifications(target: EventTarget = window): string[] {
  const messages: string[] = [];
  addTrackedListener(target, "hass-notification", (ev) => {
    if (!(ev instanceof CustomEvent) || typeof ev.detail !== "object" || ev.detail === null) {
      return;
    }
    const message: unknown = Reflect.get(ev.detail, "message");
    if (typeof message === "string") {
      messages.push(message);
    }
  });
  return messages;
}

function requireShadowRoot(el: HTMLElement): ShadowRoot {
  const root = el.shadowRoot;
  assert.ok(root, `Expected shadowRoot on <${el.tagName.toLowerCase()}>`);
  return root;
}

function requireElement<T extends Element>(
  root: ParentNode,
  selector: string,
  ctor: new () => T,
): T {
  const found = root.querySelector(selector);
  assert.ok(found instanceof ctor, `Expected ${ctor.name} matching selector: ${selector}`);
  return found;
}

function requireEl(root: ParentNode, selector: string): HTMLElement {
  return requireElement(root, selector, HTMLElement);
}

function requireBtn(root: ParentNode, selector: string): HTMLButtonElement {
  return requireElement(root, selector, HTMLButtonElement);
}

function requireButtonByText(
  root: ParentNode,
  selector: string,
  exactText: string,
): HTMLButtonElement {
  const buttons = Array.from(root.querySelectorAll(selector)).filter(
    (node): node is HTMLButtonElement => node instanceof HTMLButtonElement,
  );
  const match = buttons.find((btn) => btn.textContent?.trim() === exactText);
  assert.ok(match, `Expected button (${selector}) with exact text "${exactText}"`);
  return match;
}

function normalizedText(root: ParentNode): string {
  return (root.textContent ?? "").replace(/\s+/g, " ").trim();
}

interface Deferred<T = void> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolveFn: ((value: T | PromiseLike<T>) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  assert.ok(resolveFn && rejectFn, "Promise executor must run synchronously");
  return { promise, resolve: resolveFn, reject: rejectFn };
}

function makeDevice(overrides: Partial<ActuatorOverviewDevice> = {}): ActuatorOverviewDevice {
  return makeActuatorDevice({
    actuator_id: "fan.exhaust",
    name: "Exhaust Fan",
    scope: "tent",
    scope_label: "Growbox",
    role: "exhaust_fan",
    role_label: "Exhaust fan",
    icon: "mdi:fan",
    actual_is_on: true,
    actual_label: "50%",
    is_unavailable: false,
    has_command: true,
    is_converged: true,
    target_turn_on: true,
    target_label: "50%",
    priority: "P3",
    reason_key: "vpd_control",
    reason_label: "VPD control",
    control_state: "active",
    control_state_label: "Autopilot",
    excluded: false,
    excluded_until: null,
    manual_hold_until: null,
    power_w: 18,
    ...overrides,
  });
}

function makeSensor(overrides: Partial<ActuatorOverviewSensor> = {}): ActuatorOverviewSensor {
  return makeActuatorSensor({
    entity_id: "sensor.canopy_t",
    name: "Canopy Temp",
    metric: "temp",
    placement: "canopy",
    placement_label: "Canopy",
    is_control: true,
    value_label: "24.8 °C",
    is_unavailable: false,
    is_stale: false,
    ...overrides,
  });
}

function makePayload(overrides: Partial<ActuatorOverviewPayload> = {}): ActuatorOverviewPayload {
  return makeActuatorsPayload({
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Main Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.main_tent_controller_status",
    excluded_count: 0,
    manual_hold_count: 0,
    server_now_utc: FIXED_NOW_ISO,
    devices: [makeDevice()],
    sensors: [],
    ...overrides,
  });
}

describe("rendering, divergence states, and exclusion actions", () => {
  test("renders devices, divergence tooltips, header toggle, more-info, and pause/resume service payloads", async () => {
    const payload = makePayload({
      excluded_count: 1,
      devices: [
        makeDevice({
          actuator_id: "number.exhaust",
          name: "Exhaust Level",
          actual_is_on: true,
          actual_label: "Level 2 (20%)",
          is_converged: false,
          target_turn_on: true,
          target_label: "25%",
          priority: "P3",
          reason_key: "odor_baseline",
          reason_label: "minimum odor-control exhaust",
          control_state: "active",
          control_state_label: "Autopilot",
          power_w: 12.4,
        }),
        makeDevice({
          actuator_id: "switch.clip_fan",
          name: "Clip Fan 2",
          role: "circulation_fan",
          role_label: "Circulation fan",
          icon: "mdi:weather-windy",
          actual_is_on: false,
          actual_label: "Off",
          is_converged: false,
          target_turn_on: true,
          target_label: "On",
          priority: "P3",
          reason_key: "canopy_circulation",
          reason_label: "canopy airflow",
          control_state: "excluded",
          control_state_label: "Paused",
          excluded: true,
          excluded_until: null,
          power_w: null,
        }),
      ],
    });

    const mock = createMockHass({
      payload,
      states: {
        "sensor.main_tent_controller_status": {
          state: "optimal",
          attributes: { excluded_actuators_count: 1 },
        },
        "number.exhaust": { state: "2", attributes: {} },
        "switch.clip_fan": { state: "off", attributes: {} },
      },
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Main Tent", show_header: true },
      hass: mock.hass,
    });

    const root = requireShadowRoot(el);
    const text = normalizedText(root);
    assert.ok(text.includes("Regulated devices"));
    assert.ok(text.includes("Exhaust Level"));
    assert.ok(text.includes("Level 2 (20%) → target 25%"));
    assert.ok(text.includes("12.4 W"));
    assert.ok(text.includes("minimum odor-control exhaust"));
    assert.ok(text.includes("1 paused"));
    assert.ok(text.includes("Paused · Manual"));
    assert.ok(
      text.includes(
        "P0 emergency cutoffs (water leak, ≥ 43 °C over-temp) remain active even while paused.",
      ),
    );

    const prioBadge = requireEl(root, '[data-actuator-id="number.exhaust"] kc-priority-badge');
    assert.equal(
      requireEl(requireShadowRoot(prioBadge), ".kc-prio-label").textContent?.trim(),
      "P3",
    );

    const clipPowerCell = requireEl(root, '[data-actuator-id="switch.clip_fan"] .ac-power-cell');
    assert.equal(clipPowerCell.textContent?.trim(), "—");

    // Material 3 header uses an <h2> landmark + 36px tinted semantic icon badge
    const headerTitle = requireEl(root, ".kc-card-header h2.kc-card-title");
    assert.equal(headerTitle.textContent?.trim(), "Regulated devices");
    const headerBadge = requireEl(root, ".kc-card-header .kc-icon-badge");
    assert.equal(headerBadge.classList.contains("is-warn"), true);
    assert.equal(root.querySelector(".ac-table-head"), null);

    // Diverging pairs carry state-aware data-divergence, exact aria-label, and inline tooltip
    const rampingPair = requireEl(root, '[data-actuator-id="number.exhaust"] .ac-status-pair');
    assert.equal(rampingPair.dataset.divergence, "ramping");
    assert.equal(
      rampingPair.getAttribute("aria-label"),
      "Now Level 2 (20%) — Autopilot target 25%",
    );
    const rampingTip = requireElement(rampingPair, "kc-tooltip", KrautControlTooltip);
    assert.equal(rampingTip.text, "Now Level 2 (20%) — Autopilot target 25%");
    assert.equal(rampingTip.label, "Actual and target state: Exhaust Level");

    const heldPair = requireEl(root, '[data-actuator-id="switch.clip_fan"] .ac-status-pair');
    assert.equal(heldPair.dataset.divergence, "held");
    assert.equal(heldPair.getAttribute("aria-label"), "Held at Off — Autopilot would set On");

    // show_header=false applies compact no-header class and hides .kc-card-header
    const cardEl = requireEl(root, "ha-card");
    assert.equal(cardEl.classList.contains("no-header"), false);
    assert.notEqual(root.querySelector(".kc-card-header"), null);
    el.setConfig({ growbox: "Main Tent", show_header: false });
    await settle(el);
    assert.equal(requireEl(root, "ha-card").classList.contains("no-header"), true);
    assert.equal(root.querySelector(".kc-card-header"), null);
    el.setConfig({ growbox: "Main Tent", show_header: true });
    await settle(el);
    assert.equal(requireEl(root, "ha-card").classList.contains("no-header"), false);

    const moreInfoIds = listenMoreInfo(el);
    requireEl(root, '[data-actuator-id="number.exhaust"] .ac-ident').click();
    assert.deepEqual(moreInfoIds, ["number.exhaust"]);

    const pauseBtn = requireBtn(root, '[data-actuator-id="number.exhaust"] .ac-pause-btn');
    assert.equal(pauseBtn.getAttribute("aria-label"), "Pause: Exhaust Level");
    assert.equal(pauseBtn.getAttribute("aria-expanded"), "false");
    pauseBtn.click();
    await settle(el);

    const menu = requireEl(root, ".ac-menu");
    assert.equal(menu.getAttribute("role"), "region");
    assert.equal(menu.getAttribute("aria-label"), "Pause: Exhaust Level");
    assert.equal(pauseBtn.getAttribute("aria-expanded"), "true");
    assert.equal(pauseBtn.getAttribute("aria-controls"), menu.id);

    requireButtonByText(root, ".ac-menu-btn", "2 h").click();
    await settle(el);
    assert.equal(mock.serviceCalls.length, 1);
    assert.deepEqual(mock.serviceCalls[0], {
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      serviceData: {
        actuator_entity_id: "number.exhaust",
        excluded: true,
        duration_minutes: 120,
      },
      target: {
        entity_id: "sensor.main_tent_controller_status",
      },
    });
    assert.equal(root.querySelector(".ac-menu"), null);
    assert.equal(pauseBtn.getAttribute("aria-expanded"), "false");

    // Indefinitely paused device hides Extend (+) and exposes device-specific Resume label
    assert.equal(root.querySelector('[data-actuator-id="switch.clip_fan"] .ac-extend-btn'), null);
    const resumeBtn = requireEl(root, '[data-actuator-id="switch.clip_fan"] .ac-resume-btn');
    assert.equal(resumeBtn.getAttribute("aria-label"), "Resume: Clip Fan 2");
    resumeBtn.click();
    await settle(el);
    assert.equal(mock.serviceCalls.length, 2);
    assert.deepEqual(mock.serviceCalls[1], {
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      serviceData: {
        actuator_entity_id: "switch.clip_fan",
        excluded: false,
      },
      target: {
        entity_id: "sensor.main_tent_controller_status",
      },
    });
  });

  test("guards unrelated hass churn, exposes aria-expanded/aria-busy, and prevents double-submit", async () => {
    const inFlight = createDeferred<void>();
    const payload = makePayload({
      growbox: "Tent",
      status_entity_id: "sensor.t_status",
      devices: [
        makeDevice({
          actuator_id: "fan.exh",
          name: "Exhaust",
          actual_label: "50%",
          target_label: "50%",
          reason_label: "VPD",
        }),
      ],
    });

    const mock = createMockHass({
      payload,
      states: {
        "sensor.t_status": { state: "optimal", attributes: {} },
      },
      callService: async () => inFlight.promise,
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Tent" },
      hass: mock.hass,
    });
    assert.equal(mock.wsCalls.length, 1);

    const updateSpy = vi.spyOn(el, "requestUpdate");
    el.hass = {
      ...mock.hass,
      states: { ...mock.hass.states, "sensor.other": { state: "on" } },
    };
    await settle(el);
    assert.equal(updateSpy.mock.calls.length, 0);
    assert.equal(mock.wsCalls.length, 1);

    const root = requireShadowRoot(el);
    const pauseBtn = requireBtn(root, ".ac-pause-btn");
    assert.equal(pauseBtn.getAttribute("aria-expanded"), "false");
    pauseBtn.click();
    await settle(el);
    assert.equal(pauseBtn.getAttribute("aria-expanded"), "true");

    const btn30m = requireButtonByText(root, ".ac-menu-btn", "30 min");
    btn30m.click();
    btn30m.click();
    await settle(el);

    assert.equal(mock.serviceCalls.length, 1);
    assert.deepEqual(mock.serviceCalls[0], {
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      serviceData: {
        actuator_entity_id: "fan.exh",
        excluded: true,
        duration_minutes: 30,
      },
      target: {
        entity_id: "sensor.t_status",
      },
    });
    assert.equal(root.querySelector(".ac-menu"), null);
    assert.equal(pauseBtn.disabled, true);
    assert.equal(pauseBtn.getAttribute("aria-busy"), "true");

    inFlight.resolve();
    await settle(el);
    assert.equal(pauseBtn.disabled, false);
    assert.equal(pauseBtn.getAttribute("aria-busy"), null);
  });

  test("supports role grouping, timed countdowns, extend pause (+), manual hold extension, scope-isolated Resume all, and KWL extract watch", async () => {
    useFrozenClock("2026-06-15T12:00:00Z");
    const notifications = listenNotifications();
    const serviceCalls: Array<{
      domain: string;
      service: string;
      data?: Record<string, unknown>;
      target?: Record<string, unknown>;
    }> = [];
    let wsCalls = 0;

    const payload = makePayload({
      status_entity_id: "sensor.main_tent_status",
      server_now_utc: "2026-06-15T12:00:00Z",
      excluded_count: 1,
      manual_hold_count: 1,
      devices: [
        makeDevice({
          actuator_id: "fan.upper",
          name: "Upper Fan",
          role: "circulation_fan",
          role_label: "Circulation fan",
          icon: "mdi:weather-windy",
          actual_is_on: true,
          actual_label: "On",
          is_converged: true,
          target_turn_on: true,
          target_label: "On",
          reason_key: "canopy_circulation",
          reason_label: "Canopy airflow",
          control_state: "excluded",
          control_state_label: "Paused",
          excluded: true,
          excluded_until: "2026-06-15T14:00:00Z",
          power_w: 6.0,
        }),
        makeDevice({
          actuator_id: "fan.lower",
          name: "Lower Fan",
          role: "circulation_fan",
          role_label: "Circulation fan",
          icon: "mdi:weather-windy",
          actual_is_on: false,
          actual_label: "Off",
          is_converged: false,
          target_turn_on: true,
          target_label: "On",
          reason_key: "canopy_circulation",
          reason_label: "Canopy airflow",
          control_state: "manual_hold",
          control_state_label: "Manual hold",
          excluded: false,
          manual_hold_until: "2026-06-15T13:15:00Z",
          power_w: 0.0,
        }),
        makeDevice({
          actuator_id: "fan.room_supply",
          name: "Room ventilation (Supply/Extract)",
          scope: "lung_room",
          scope_label: "Lung Room",
          role: "room_ventilation",
          role_label: "Room ventilation",
          icon: "mdi:air-filter",
          actual_is_on: true,
          actual_label: "In 20% · Out 20%",
          is_converged: true,
          target_turn_on: true,
          target_label: "20%",
          reason_key: "room_baseline",
          reason_label: "Baseline ventilation",
          control_state: "active",
          control_state_label: "Autopilot",
          power_w: 14.0,
          extract_entity_id: "fan.room_extract",
        }),
      ],
    });

    const baseStates: HomeAssistant["states"] = {
      "sensor.main_tent_status": { state: "optimal", attributes: {} },
      "fan.upper": { state: "on", attributes: {} },
      "fan.lower": { state: "off", attributes: {} },
      "fan.room_supply": { state: "on", attributes: { percentage: 20 } },
      "fan.room_extract": { state: "on", attributes: { percentage: 20 } },
    };

    const buildHass = (states: HomeAssistant["states"]): HomeAssistant =>
      createMockHass({
        states,
        payload: () => {
          wsCalls += 1;
          return payload;
        },
        callService: async (domain, service, serviceData, target) => {
          serviceCalls.push({ domain, service, data: serviceData, target });
        },
      }).hass;

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Main Tent", scope: "all" },
      hass: buildHass(baseStates),
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    const root = requireShadowRoot(el);
    const scopeHeadings = Array.from(root.querySelectorAll(".ac-scope-heading")).map((node) =>
      node.textContent?.trim(),
    );
    assert.deepEqual(scopeHeadings, ["Growbox", "Lung Room"]);

    const group = requireEl(root, '[data-role-group="circulation_fan"]');
    assert.equal(requireEl(group, ".ac-group-title").textContent?.trim(), "Circulation fan");
    assert.equal(requireEl(group, ".ac-group-reason").textContent?.trim(), "Canopy airflow");
    assert.equal(
      requireEl(
        requireShadowRoot(requireEl(group, ".ac-group-prio kc-priority-badge")),
        ".kc-prio-label",
      ).textContent?.trim(),
      "P3",
    );
    assert.equal(root.querySelectorAll(".ac-row.is-subrow").length, 2);
    assert.equal(
      requireEl(root, '[data-actuator-id="fan.upper"] .ac-ctrl-pill').textContent?.trim(),
      "Paused · 2 h",
    );
    assert.equal(
      requireEl(root, '[data-actuator-id="fan.lower"] .ac-ctrl-pill').textContent?.trim(),
      "Hold · 1 h 15 min",
    );
    assert.ok(normalizedText(root).includes("In 20% · Out 20%"));

    // Composite KWL watches extract_entity_id alongside the primary supply actuator_id
    assert.equal(wsCalls, 1);
    el.hass = buildHass({
      ...baseStates,
      "fan.room_extract": { state: "on", attributes: { percentage: 30 } },
    });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(wsCalls, 2);

    // Extending a timed exclusion sends duration_minutes + extend: true and emits toast
    requireEl(root, '[data-actuator-id="fan.upper"] .ac-extend-btn').click();
    await el.updateComplete;
    requireButtonByText(root, ".ac-menu-btn", "+30 min").click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(serviceCalls.length, 1);
    assert.deepEqual(serviceCalls[0], {
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      data: {
        actuator_entity_id: "fan.upper",
        excluded: true,
        duration_minutes: 30,
        extend: true,
      },
      target: { entity_id: "sensor.main_tent_status" },
    });
    assert.deepEqual(notifications, ["Pause extended."]);

    // Extending a manual_hold device with "Until resumed" converts to indefinite exclusion without extend flag
    requireBtn(root, '[data-actuator-id="fan.lower"] .ac-extend-btn').click();
    await el.updateComplete;
    requireButtonByText(root, ".ac-menu-btn", "Until resumed").click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(serviceCalls.length, 2);
    assert.deepEqual(serviceCalls[1], {
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      data: {
        actuator_entity_id: "fan.lower",
        excluded: true,
      },
      target: { entity_id: "sensor.main_tent_status" },
    });
    assert.deepEqual(notifications, ["Pause extended.", "Pause extended."]);

    // Resume all skips active devices, resumes only paused/held actuators, and emits plural toast
    requireBtn(root, ".ac-resume-all-btn").click();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    const resumeCalls = serviceCalls.slice(2);
    assert.deepEqual(resumeCalls, [
      {
        domain: "kraut_control",
        service: "set_actuator_exclusion",
        data: { actuator_entity_id: "fan.upper", excluded: false },
        target: { entity_id: "sensor.main_tent_status" },
      },
      {
        domain: "kraut_control",
        service: "set_actuator_exclusion",
        data: { actuator_entity_id: "fan.lower", excluded: false },
        target: { entity_id: "sensor.main_tent_status" },
      },
    ]);
    assert.equal(notifications.at(-1), "Resumed 2 devices.");
  });
});

describe("power watch, fallback polling, and error recovery", () => {
  test("quantizes power states, auto-refreshes on >=0.5 W jump and status last_updated changes, and recovers from HA error objects", async () => {
    assert.equal(quantizePowerState("75.2"), "75");
    assert.equal(quantizePowerState("75.4"), "75.5");
    assert.equal(quantizePowerState("unavailable"), "unavailable");
    assert.equal(quantizePowerState(undefined), "");

    let wsCalls = 0;
    const wsMessages: Array<Record<string, unknown>> = [];
    let livePower = 0.0;
    let failNextWs = false;

    const buildPayload = (): ActuatorOverviewPayload =>
      makePayload({
        devices: [
          makeDevice({
            actuator_id: "light.grow_led",
            name: "Grow Light",
            role: "grow_light",
            role_label: "Grow light",
            icon: "mdi:lightbulb",
            actual_is_on: true,
            actual_label: "On",
            target_turn_on: true,
            target_label: "On",
            reason_key: "photoperiod_day",
            reason_label: "Photoperiod day",
            power_w: livePower,
            power_sensor_entity_id: "sensor.grow_led_power",
          }),
        ],
      });

    const baseStates: HomeAssistant["states"] = {
      "sensor.main_tent_controller_status": {
        state: "optimal",
        last_updated: "2026-06-15T10:00:00Z",
        attributes: {},
      },
      "light.grow_led": { state: "on", attributes: {} },
      "sensor.grow_led_power": { state: "0.0", attributes: {} },
    };

    const buildHass = (states: HomeAssistant["states"]): HomeAssistant =>
      createMockHass({
        states,
        callWS: (msg) => {
          wsCalls += 1;
          wsMessages.push(msg);
          if (failNextWs) {
            throw { code: "home_assistant_error", message: "Backend temporarily busy" };
          }
          return buildPayload();
        },
      }).hass;

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Main Tent" },
      hass: buildHass(baseStates),
    });
    const root = requireShadowRoot(el);
    assert.equal(wsCalls, 1);
    assert.equal(wsMessages[0]?.type, "kraut_control/actuator_overview");
    assert.equal(wsMessages[0]?.growbox, "Main Tent");
    assert.ok(normalizedText(root).includes("0 W"));

    // Leading-edge refresh on >= 0.5 W power jump
    livePower = 75.0;
    el.hass = buildHass({
      ...baseStates,
      "sensor.grow_led_power": { state: "75.0", attributes: {} },
    });
    await settle(el);
    assert.equal(wsCalls, 2);
    assert.ok(normalizedText(root).includes("75 W"));

    // Sub-0.5 W jitter (75.0 -> 75.2) quantizes to 75 -> zero redundant WS calls
    el.hass = buildHass({
      ...baseStates,
      "sensor.grow_led_power": { state: "75.2", attributes: {} },
    });
    await settle(el);
    assert.equal(wsCalls, 2);

    // Controller tick (last_updated change, same state) surfaces inline refresh error while keeping devices mounted
    failNextWs = true;
    el.hass = buildHass({
      ...baseStates,
      "sensor.main_tent_controller_status": {
        state: "optimal",
        last_updated: "2026-06-15T10:00:30Z",
        attributes: {},
      },
      "sensor.grow_led_power": { state: "75.2", attributes: {} },
    });
    await settle(el);
    assert.equal(wsCalls, 3);
    const errBox = requireEl(root, ".ac-refresh-error");
    assert.ok(normalizedText(errBox).includes("Backend temporarily busy"));
    assert.equal(normalizedText(errBox).includes("[object Object]"), false);
    assert.notEqual(root.querySelector('[data-actuator-id="light.grow_led"]'), null);

    // Clicking Retry clears error state and immediately re-fetches
    failNextWs = false;
    requireEl(errBox, ".kc-retry-btn").click();
    await settle(el);
    assert.equal(wsCalls, 4);
    assert.equal(root.querySelector(".kc-error-box"), null);
    assert.ok(normalizedText(root).includes("Grow Light"));
  });

  test("handles push subscriptions, live updates, action refresh suppression, and push error fallback", async () => {
    const initialPayload = makePayload({
      growbox: "Push Tent",
      status_entity_id: "sensor.push_tent_status",
      devices: [
        makeDevice({
          actuator_id: "fan.push_exh",
          name: "Push Exhaust",
          actual_label: "40%",
          target_label: "40%",
          power_w: 18,
        }),
      ],
    });

    const mock = createMockHass<ActuatorOverviewPayload>({
      subscribe: true,
      payload: initialPayload,
    });

    const el = await mountCard(KrautControlActuatorsCard);
    const root = requireShadowRoot(el);
    assert.ok(normalizedText(root).includes("Waiting for KrautControl"));
    assert.equal(el.hass, null);
    assert.equal(el.getCardSize(), 3);

    el.setConfig({
      growbox: "Push Tent",
      entity: "sensor.push_tent_status",
      scope: "tent",
    });
    el.hass = mock.hass;
    await settle(el);

    assert.equal(el.hass, mock.hass);
    assert.equal(el.getCardSize(), 3);
    assert.equal(mock.subMessages.length, 1);
    assert.deepEqual(mock.subMessages[0], {
      type: "kraut_control/subscribe_actuator_overview",
      language: "en",
      growbox: "Push Tent",
      entity_id: "sensor.push_tent_status",
      scope: "tent",
    });
    assert.ok(normalizedText(root).includes("Push Exhaust"));

    const firstDevice = initialPayload.devices[0];
    assert.ok(firstDevice);
    mock.pushEvent({
      ...initialPayload,
      devices: [{ ...firstDevice, actual_label: "65%", target_label: "65%" }],
    });
    await settle(el);
    assert.ok(normalizedText(root).includes("65%"));

    // Triggering a pause action when subscribed skips redundant callWS refresh (push delivers update)
    requireBtn(root, ".ac-pause-btn").click();
    await settle(el);
    requireButtonByText(root, ".ac-menu-btn", "24 h").click();
    await settle(el);
    assert.equal(mock.serviceCalls.length, 1);
    assert.deepEqual(mock.serviceCalls[0], {
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      serviceData: {
        actuator_entity_id: "fan.push_exh",
        excluded: true,
        duration_minutes: 1440,
      },
      target: { entity_id: "sensor.push_tent_status" },
    });
    assert.equal(
      mock.wsCalls.some((m) => m.type === "kraut_control/actuator_overview"),
      false,
    );
    assert.equal(mock.unsubscribed(), false);

    // Switching to a failing connection unsubscribes the prior subscription and renders full-card error box
    el.setConfig({});
    el.hass = createMockHass({
      subscribe: {
        subscribeMessage: async () => {
          throw new Error("subscribe unsupported");
        },
      },
      callWS: () => {
        throw { code: "unknown_error", message: "Push fallback failed" };
      },
    }).hass;
    await settle(el);

    const errorBox = requireEl(root, ".kc-error-box");
    assert.ok(normalizedText(errorBox).includes("Push fallback failed"));
    assert.equal(requireEl(errorBox, ".kc-retry-btn").textContent?.trim(), "Retry");
    assert.equal(mock.unsubscribed(), true);
  });

  test("debounces power-sensor updates, runs periodic 30s refresh, and clears pending timers on core change or disconnect", async () => {
    useFrozenClock("2026-06-15T12:00:00Z");
    let wsCalls = 0;
    const responsePayload = makePayload({
      status_entity_id: "sensor.p_status",
      devices: [
        makeDevice({
          actuator_id: "light.led",
          name: "Grow LED",
          power_w: 10,
          power_sensor_entity_id: "sensor.led_w",
        }),
      ],
    });

    const buildHass = (powerState: string, statusState = "optimal"): HomeAssistant =>
      createMockHass({
        states: {
          "sensor.p_status": { state: statusState, attributes: {} },
          "sensor.led_w": { state: powerState, attributes: {} },
        },
        payload: () => {
          wsCalls += 1;
          return responsePayload;
        },
      }).hass;

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { show_header: true },
      hass: buildHass("10"),
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.equal(wsCalls, 1);

    // Leading-edge power refresh fires immediately
    el.hass = buildHass("50");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 2);

    // Subsequent jumps within 2500ms coalesce into a single debounced trailing refresh
    el.hass = buildHass("80");
    el.hass = buildHass("95");
    await vi.advanceTimersByTimeAsync(100);
    assert.equal(wsCalls, 2);
    await vi.advanceTimersByTimeAsync(2500);
    assert.equal(wsCalls, 3);

    // Periodic 30s refresh fires when not push-subscribed
    await vi.advanceTimersByTimeAsync(30_000);
    assert.equal(wsCalls, 4);

    // Core state change cancels a pending power debounce timer and refreshes immediately
    el.hass = buildHass("105");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 5);
    el.hass = buildHass("110"); // schedules debounce within 2500ms
    el.hass = buildHass("110", "warning"); // core change cancels debounce and refreshes now
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 6);
    await vi.advanceTimersByTimeAsync(2600);
    assert.equal(wsCalls, 6);

    // Disconnecting clears both pending power debounce and 30s periodic poll timers
    el.hass = buildHass("120", "warning");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 7);
    el.hass = buildHass("140", "warning");
    el.remove();
    await vi.advanceTimersByTimeAsync(35_000);
    assert.equal(wsCalls, 7);
  });

  test("prevents power-throttle error loops and quantizes fallback climate sensor watch", async () => {
    useFrozenClock("2026-06-15T12:00:00Z");
    let wsCalls = 0;
    let failWs = false;

    const payload = makePayload({
      language: "de",
      status_entity_id: "sensor.st",
      devices: [
        makeDevice({
          actuator_id: "light.led",
          entity_id: "light.led",
          name: "LED",
          role: "grow_light",
          role_label: "Grow-LED",
          icon: "mdi:white-balance-sunny",
          actual_label: "100 %",
          target_label: "100 %",
          reason_key: "photoperiod_day",
          reason_label: "Tagphase",
          power_w: 100,
          power_sensor_entity_id: "sensor.led_w",
        }),
      ],
      sensors: [
        makeSensor({
          entity_id: "sensor.canopy_t",
          name: "Canopy Temp",
          placement_label: "Blätterdach",
          value_label: "24,2 °C",
        }),
      ],
    });

    const buildHass = (power: string, temp: string, unrelated = "0"): HomeAssistant =>
      createMockHass({
        language: "de",
        states: {
          "sensor.st": { state: "optimal", attributes: {} },
          "light.led": { state: "on", attributes: {} },
          "sensor.led_w": { state: power, attributes: {} },
          "sensor.canopy_t": { state: temp, attributes: {} },
          "sensor.unrelated": { state: unrelated, attributes: {} },
        },
        callWS: () => {
          wsCalls += 1;
          if (failWs) throw new Error("ws offline");
          return payload;
        },
      }).hass;

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Tent", language: "de" },
      hass: buildHass("100", "24.21"),
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.equal(wsCalls, 1);

    const root = requireShadowRoot(el);
    // German duration menu uses consistent "30 Min." / "2 Std." / "24 Std." units with NBSP
    requireBtn(root, ".ac-pause-btn").click();
    await el.updateComplete;
    const menuText = requireEl(root, ".ac-menu").textContent ?? "";
    assert.ok(menuText.includes("30\u00a0Min."));
    assert.ok(menuText.includes("2\u00a0Std."));
    assert.ok(menuText.includes("24\u00a0Std."));

    // Sub-0.1°C sensor jitter (24.21 -> 24.24) does not trigger fallback WS refetch
    el.hass = buildHass("100", "24.24");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 1);

    // Crossing the 0.1°C quantization boundary (24.24 -> 24.30) triggers a fallback WS refetch
    el.hass = buildHass("100", "24.30");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 2);

    // Leading-edge power change succeeds, then trailing debounced power change fails
    el.hass = buildHass("120", "24.30");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 3);

    failWs = true;
    el.hass = buildHass("150", "24.30");
    await vi.advanceTimersByTimeAsync(2500);
    assert.equal(wsCalls, 4);

    // Unrelated hass ticks and power jumps during retry cooldown do NOT spin refresh loops
    el.hass = buildHass("150", "24.30", "1");
    el.hass = buildHass("150", "24.30", "2");
    el.hass = buildHass("180", "24.30", "3");
    await vi.advanceTimersByTimeAsync(3000);
    assert.equal(wsCalls, 4);
  });
});

describe("WS call_service fallback, menu dismissal, and error alerts", () => {
  const makeFallbackOverviewPayload = (): ActuatorOverviewPayload =>
    makePayload({
      growbox: "",
      status_entity_id: null,
      lung_room_status_entity_id: "sensor.lung_status",
      excluded_count: 1,
      manual_hold_count: 1,
      devices: [
        makeDevice({
          actuator_id: "switch.heater",
          name: "Heater",
          role: "heater",
          role_label: "Heater",
          icon: "mdi:radiator",
          actual_is_on: true,
          actual_label: "On",
          target_turn_on: true,
          target_label: "On",
          target_hint: "(Target 24 °C)",
          priority: "P2",
          reason_key: "temp_ok",
          reason_label: "Temperature ok",
          control_state: "standby",
          control_state_label: "Standby",
          power_w: null,
        }),
        makeDevice({
          actuator_id: "switch.humidifier",
          name: "Humidifier",
          role: "humidifier",
          role_label: "Humidifier",
          icon: "mdi:air-humidifier",
          actual_is_on: false,
          actual_label: "Unavailable",
          is_unavailable: true,
          has_command: false,
          target_turn_on: null,
          target_label: "—",
          priority: "P1",
          reason_key: "fault",
          reason_label: "Device unavailable",
          control_state: "unavailable",
          control_state_label: "Unavailable",
          power_w: null,
        }),
        makeDevice({
          actuator_id: "fan.hold_no_expiry",
          name: "Manual Fan",
          role: "circulation_fan",
          role_label: "Circulation fan",
          actual_is_on: false,
          actual_label: "Off",
          is_converged: false,
          target_turn_on: true,
          target_label: "On",
          priority: "P3",
          reason_key: "hold",
          reason_label: "User override",
          control_state: "manual_hold",
          control_state_label: "Manual hold",
          power_w: 0,
        }),
        makeDevice({
          actuator_id: "fan.paused_dev",
          name: "Paused Fan",
          role: "circulation_fan",
          role_label: "Circulation fan",
          actual_is_on: false,
          actual_label: "Off",
          target_turn_on: false,
          target_label: "Off",
          priority: "P4",
          reason_key: "paused",
          reason_label: "Paused by user",
          control_state: "excluded",
          control_state_label: "Paused",
          excluded: true,
          power_w: 0,
        }),
      ],
    });

  const createWsFallbackHarness = () => {
    const flags: { failCallServiceOnId: string | null; failSingleService: boolean } = {
      failCallServiceOnId: null,
      failSingleService: false,
    };
    const payload = makeFallbackOverviewPayload();

    // callService: null forces callHaService() onto callWS({ type: "call_service", ... })
    const mock = createMockHass({
      callService: null,
      states: {
        "sensor.cfg_status": { state: "optimal", attributes: {} },
        "sensor.lung_status": {
          state: "idle",
          last_updated: "2026-06-15T10:00:00Z",
          attributes: {},
        },
      },
      callWS: (msg) => {
        if (msg.type === "call_service") {
          const sd = msg.service_data;
          const actId =
            typeof sd === "object" && sd !== null ? Reflect.get(sd, "actuator_entity_id") : null;
          if (flags.failSingleService) {
            throw { code: "home_assistant_error", message: "Exclusion failed" };
          }
          if (flags.failCallServiceOnId && actId === flags.failCallServiceOnId) {
            throw { code: "home_assistant_error", message: "Second resume failed" };
          }
          return {};
        }
        return payload;
      },
    });
    return { payload, wsCalls: mock.wsCalls, flags, hass: mock.hass };
  };

  test("renders fault/paused states without system emojis, suppresses mismatched group labels, and refreshes on lung status change", async () => {
    const { payload, wsCalls, hass } = createWsFallbackHarness();
    const el = await mountCard(KrautControlActuatorsCard, {
      config: { entity: "sensor.cfg_status", show_header: false },
      hass,
    });

    const root = requireShadowRoot(el);
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.notEqual(root.querySelector('[data-actuator-id="switch.humidifier"].is-fault'), null);
    assert.notEqual(
      root.querySelector('[data-actuator-id="switch.humidifier"] .ac-icon-wrap.is-fault'),
      null,
    );
    assert.notEqual(
      root.querySelector('[data-actuator-id="switch.humidifier"] .ac-dot.is-fault'),
      null,
    );
    assert.equal(requireEl(root, ".ac-status-chip.is-fault").textContent?.trim(), "1 fault");
    assert.equal(isFaultDevice(payload.devices[0]), false);
    assert.equal(isFaultDevice(payload.devices[1]), true);

    const renderedText = normalizedText(root);
    for (const emoji of ["⚙️", "⏸", "✋", "🛡️"]) {
      assert.equal(renderedText.includes(emoji), false, `Unexpected system emoji: ${emoji}`);
    }
    assert.equal(
      requireEl(root, '[data-actuator-id="switch.heater"] .ac-val-hint').textContent?.trim(),
      "(Target 24 °C)",
    );
    assert.equal(
      requireEl(root, '[data-actuator-id="fan.hold_no_expiry"] .ac-ctrl-pill').textContent?.trim(),
      "Manual hold",
    );

    // Differing reasons/priorities in a role group suppress shared header labels
    const group = requireEl(root, '[data-role-group="circulation_fan"]');
    assert.notEqual(group.querySelector(".ac-icon-wrap.is-paused"), null);
    assert.equal(group.querySelector(".ac-group-reason"), null);
    assert.equal(group.querySelector(".ac-group-prio"), null);

    const wsBeforeLung = wsCalls.length;
    el.hass = {
      ...hass,
      states: {
        ...hass.states,
        "sensor.lung_status": {
          state: "active",
          last_updated: "2026-06-15T10:01:00Z",
          attributes: {},
        },
      },
    };
    await settle(el);
    assert.equal(wsCalls.length, wsBeforeLung + 1);
  });

  test("toggles, cancels, outside-clicks pause menu, uses WS call_service fallback, and surfaces single and Resume All errors", async () => {
    const notifications = listenNotifications();
    const { wsCalls, flags, hass } = createWsFallbackHarness();
    const el = await mountCard(KrautControlActuatorsCard, {
      config: { entity: "sensor.cfg_status", show_header: false },
      hass,
    });

    const root = requireShadowRoot(el);
    const pauseBtn = requireEl(root, '[data-actuator-id="switch.heater"] .ac-pause-btn');

    // Toggle open & closed via trigger button
    pauseBtn.click();
    await settle(el);
    assert.notEqual(root.querySelector(".ac-menu"), null);
    pauseBtn.click();
    await settle(el);
    assert.equal(root.querySelector(".ac-menu"), null);

    // Open & dismiss via Cancel button
    pauseBtn.click();
    await settle(el);
    requireBtn(root, ".ac-menu-btn.is-cancel").click();
    await settle(el);
    assert.equal(root.querySelector(".ac-menu"), null);

    // Clicking inside the menu keeps it open; clicking outside on document.body dismisses it
    pauseBtn.click();
    await settle(el);
    requireEl(root, ".ac-menu-label").click();
    await settle(el);
    assert.notEqual(root.querySelector(".ac-menu"), null);
    document.body.click();
    await settle(el);
    assert.equal(root.querySelector(".ac-menu"), null);

    // Selecting "Until resumed" uses callWS({ type: "call_service", ... }) with config.entity target
    pauseBtn.click();
    await settle(el);
    requireButtonByText(root, ".ac-menu-btn", "Until resumed").click();
    await settle(el);
    const callSvcMsg = wsCalls.find((m) => m.type === "call_service");
    assert.deepEqual(callSvcMsg, {
      type: "call_service",
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      service_data: {
        actuator_entity_id: "switch.heater",
        excluded: true,
      },
      target: { entity_id: "sensor.cfg_status" },
    });

    // Single action failure renders dismissible role="alert" banner
    flags.failSingleService = true;
    pauseBtn.click();
    await settle(el);
    assert.equal(requireEl(root, ".ac-menu-label").textContent?.trim(), "Pause for:");
    requireButtonByText(root, ".ac-menu-btn", "30 min").click();
    await settle(el);
    const singleAlert = requireEl(root, '.kc-alert.is-error[role="alert"]');
    assert.ok(normalizedText(singleAlert).includes("Exclusion failed"));
    requireEl(singleAlert, ".kc-alert-dismiss").click();
    await settle(el);
    assert.equal(root.querySelector(".kc-alert.is-error"), null);
    flags.failSingleService = false;

    // Resume All partial failure: first succeeds, second throws -> surfaces error, emits singular toast, refreshes once
    flags.failCallServiceOnId = "fan.paused_dev";
    const overviewCount = () =>
      wsCalls.filter((m) => m.type === "kraut_control/actuator_overview").length;
    const wsBeforePartial = overviewCount();
    requireBtn(root, ".ac-resume-all-btn").click();
    await settle(el);
    assert.ok(
      normalizedText(requireEl(root, '.kc-alert.is-error[role="alert"]')).includes(
        "Second resume failed",
      ),
    );
    assert.deepEqual(notifications, ["Resumed 1 device."]);
    assert.equal(overviewCount(), wsBeforePartial + 1);

    // Resume All failure on every device (resumed === 0): surfaces error, skips toast & redundant refresh
    notifications.length = 0;
    flags.failSingleService = true;
    flags.failCallServiceOnId = null;
    const wsBeforeZero = overviewCount();
    requireEl(root, ".ac-resume-all-btn").click();
    await settle(el);
    assert.ok(
      normalizedText(requireEl(root, '.kc-alert.is-error[role="alert"]')).includes(
        "Exclusion failed",
      ),
    );
    assert.deepEqual(notifications, []);
    assert.equal(overviewCount(), wsBeforeZero);
  });
});

describe("empty states, mode_conflict faults, skeleton, and stale fetch guards", () => {
  test("renders not-found, empty devices, mode_conflict fault divergence, and fault/off role groups", async () => {
    useFrozenClock("2026-06-15T12:00:00Z");
    const serviceCalls: Array<Record<string, unknown>> = [];
    let responsePayload: ActuatorOverviewPayload = {
      found: false,
      language: "en",
      devices: [],
      empty_message: "Custom empty growbox.",
    };

    const el = await mountCard(KrautControlActuatorsCard, { settle: false });
    const buildHass = (): HomeAssistant =>
      createMockHass({
        states: {
          "sensor.p_status": { state: "optimal", attributes: {} },
        },
        payload: () => responsePayload,
        callService: async (_d, _s, data) => {
          serviceCalls.push(data ?? {});
        },
      }).hass;

    // Setting hass and resetting to null resets cleanly; undefined config falls back to {}
    el.hass = buildHass();
    el.hass = null;
    Reflect.apply(el.setConfig, el, [undefined]);
    el.hass = buildHass();
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    const root = requireShadowRoot(el);
    assert.ok(normalizedText(root).includes("Custom empty growbox."));

    responsePayload = { found: false, language: "en", devices: [] };
    el.setConfig({ growbox: "Empty Default", show_header: true });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(normalizedText(root).includes("No active KrautControl growbox found."));

    responsePayload = makePayload({
      growbox: "",
      status_entity_id: "sensor.p_status",
      devices: [],
    });
    el.setConfig({ growbox: "No Devices", show_header: true });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(normalizedText(root).includes("No actuators configured for this growbox yet."));
    assert.equal(root.querySelector(".kc-card-header .kc-badge"), null);

    const modeConflictFan = makeDevice({
      actuator_id: "fan.conflict_1",
      name: "Conflict Fan",
      actual_is_on: false,
      actual_label: "Off",
      is_unavailable: false,
      has_command: true,
      is_converged: false,
      target_turn_on: true,
      target_label: "On",
      priority: "P1",
      reason_key: "mode_conflict",
      reason_label: "Manual mode conflict",
      control_state: "mode_conflict",
      control_state_label: "Mode conflict",
      power_w: 10,
    });
    assert.equal(isFaultDevice(modeConflictFan), true);

    responsePayload = makePayload({
      status_entity_id: "sensor.p_status",
      excluded_count: 0,
      manual_hold_count: 1,
      devices: [
        modeConflictFan,
        makeDevice({
          actuator_id: "fan.idle_2",
          name: "Idle Fan 2",
          actual_is_on: false,
          actual_label: "Off",
          target_turn_on: false,
          target_label: "Off",
          reason_key: "idle",
          reason_label: "Idle",
          control_state: "standby",
          control_state_label: "Standby",
          power_w: null,
        }),
        makeDevice({
          actuator_id: "switch.off_1",
          name: "Off Light 1",
          role: "grow_light",
          role_label: "Grow light",
          icon: "mdi:lightbulb",
          actual_is_on: false,
          actual_label: "Off",
          target_turn_on: false,
          target_label: "Off",
          reason_key: "dark_period",
          reason_label: "Dark period",
          control_state: "standby",
          control_state_label: "Standby",
          power_w: null,
        }),
        makeDevice({
          actuator_id: "switch.off_2",
          name: "Off Light 2",
          role: "grow_light",
          role_label: "Grow light",
          icon: "mdi:lightbulb",
          actual_is_on: false,
          actual_label: "Off",
          target_turn_on: false,
          target_label: "Off",
          reason_key: "dark_period",
          reason_label: "Dark period",
          control_state: "standby",
          control_state_label: "Standby",
          power_w: null,
        }),
      ],
    });
    el.setConfig({ growbox: "Fault Groups", show_header: true });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    // mode_conflict (non-unavailable) triggers fault badge, fault row, and fault divergence tooltip
    assert.equal(requireEl(root, ".ac-status-chip.is-fault").textContent?.trim(), "1 fault");
    const conflictPair = requireEl(root, '[data-actuator-id="fan.conflict_1"] .ac-status-pair');
    assert.equal(conflictPair.dataset.divergence, "fault");
    assert.equal(
      conflictPair.getAttribute("aria-label"),
      "Currently Off — not following target On",
    );
    assert.notEqual(
      root.querySelector('[data-role-group="exhaust_fan"] .ac-icon-wrap.is-fault'),
      null,
    );
    assert.notEqual(
      root.querySelector('[data-role-group="grow_light"] .ac-icon-wrap.is-off'),
      null,
    );
    assert.ok(normalizedText(root).includes("1 manual hold"));

    // Clicking Resume all when no rows are actually paused/held returns early with zero service calls
    requireEl(root, ".ac-resume-all-btn").click();
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(serviceCalls.length, 0);
  });

  test("renders loading skeleton with ARIA attributes and ignores stale resolved and rejected fetch responses", async () => {
    useFrozenClock("2026-06-15T12:00:00Z");
    const firstFetch = createDeferred<ActuatorOverviewPayload>();
    const secondFetch = createDeferred<ActuatorOverviewPayload>();
    let callNum = 0;

    const el = await mountCard(KrautControlActuatorsCard, {
      hass: createMockHass({
        callWS: () => {
          callNum += 1;
          if (callNum === 1) return firstFetch.promise;
          if (callNum === 2) return secondFetch.promise;
          return makePayload({ growbox: "C", devices: [] });
        },
      }).hass,
      settle: false,
    });

    el.setConfig({ growbox: "B" });
    await el.updateComplete;
    const root = requireShadowRoot(el);
    const skeleton = requireEl(root, ".kc-skeleton");
    assert.equal(skeleton.getAttribute("role"), "status");
    assert.equal(skeleton.getAttribute("aria-busy"), "true");
    assert.equal(skeleton.getAttribute("aria-label"), "Loading regulated devices…");
    assert.equal(skeleton.querySelectorAll(".ac-skel-row").length, 3);

    el.setConfig({ growbox: "C" });
    firstFetch.resolve({ found: false, language: "en", empty_message: "STALE", devices: [] });
    secondFetch.reject(new Error("STALE ERR"));
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    assert.equal(root.querySelector(".kc-error-box"), null);
    assert.equal(normalizedText(root).includes("STALE"), false);
    assert.ok(normalizedText(root).includes("No actuators configured for this growbox yet."));
  });
});

describe("push reconciliation, keyboard dismissal, busy locks, and German localization", () => {
  test("awaits push refresh, reconciles/escapes menu, locks resume-all with aria-busy, and tears down on null hass", async () => {
    useFrozenClock("2026-06-15T12:00:00Z");
    const inFlight = createDeferred<void>();

    const makePausedDev = (excluded: boolean): ActuatorOverviewDevice =>
      makeDevice({
        actuator_id: "fan.exh",
        name: "Exhaust",
        actual_label: "40%",
        target_label: "40%",
        reason_key: "vpd",
        reason_label: "VPD",
        control_state: excluded ? "excluded" : "active",
        control_state_label: excluded ? "Paused" : "Autopilot",
        excluded,
        excluded_until: excluded ? "2026-06-15T14:00:00Z" : null,
        power_w: 15,
      });

    const pausedPayload = makePayload({
      language: "de",
      status_entity_id: "sensor.st",
      excluded_count: 1,
      devices: [makePausedDev(true)],
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { language: "de" },
      settle: false,
    });
    await el.updateComplete;
    const root = requireShadowRoot(el);
    assert.ok(normalizedText(root).includes("Warten auf KrautControl"));

    const mock = createMockHass<ActuatorOverviewPayload>({
      language: "de",
      subscribe: true,
      payload: pausedPayload,
      callService: async () => inFlight.promise,
    });
    el.hass = mock.hass;
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    // Semantics & German localization (borderless M3 tonal tile layout, no table header)
    assert.equal(root.querySelector(".ac-table-head"), null);
    assert.equal(
      requireEl(root, ".kc-card-header h2.kc-card-title").textContent?.trim(),
      "Geregelte Geräte",
    );
    assert.equal(root.querySelector(".ac-ident div"), null);
    assert.ok(normalizedText(root).includes("Geregelte Geräte"));
    assert.equal(requireEl(root, ".ac-ctrl-pill").textContent?.trim(), "Pausiert · 2\u00a0Std.");
    assert.equal(requireEl(root, ".ac-resume-all-btn").textContent?.trim(), "Alle fortsetzen");

    // Row-level Escape closes the Extend menu
    requireBtn(root, ".ac-extend-btn").click();
    await el.updateComplete;
    const extendMenu = requireEl(root, '.ac-menu[data-menu-mode="extend"]');
    assert.equal(requireEl(extendMenu, ".ac-menu-label").textContent?.trim(), "Verlängern um:");
    requireEl(root, '[data-actuator-id="fan.exh"]').dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await el.updateComplete;
    assert.equal(root.querySelector(".ac-menu"), null);

    // Document-level Escape also closes the duration menu cleanly
    requireEl(root, ".ac-extend-btn").click();
    await el.updateComplete;
    assert.notEqual(root.querySelector('.ac-menu[data-menu-mode="extend"]'), null);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await el.updateComplete;
    assert.equal(root.querySelector(".ac-menu"), null);

    // Remote push resuming device reconciles & auto-closes the open Extend menu
    requireBtn(root, ".ac-extend-btn").click();
    await el.updateComplete;
    assert.notEqual(root.querySelector(".ac-menu"), null);
    mock.pushEvent({ ...pausedPayload, excluded_count: 0, devices: [makePausedDev(false)] });
    await el.updateComplete;
    assert.equal(root.querySelector(".ac-menu"), null);

    // Busy lock & aria-busy persist across row + Resume All while service call is in flight
    mock.pushEvent(pausedPayload);
    await el.updateComplete;
    const resumeBtn = requireBtn(root, ".ac-resume-btn");
    const resumeAllBtn = requireBtn(root, ".ac-resume-all-btn");
    resumeBtn.click();
    await el.updateComplete;
    assert.equal(mock.serviceCalls.length, 1);
    assert.equal(resumeBtn.disabled, true);
    assert.equal(resumeBtn.getAttribute("aria-busy"), "true");
    assert.equal(resumeAllBtn.disabled, true);
    assert.equal(resumeAllBtn.getAttribute("aria-busy"), "true");

    inFlight.resolve();
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.equal(mock.wsCalls.length, 0);
    assert.equal(resumeBtn.disabled, false);
    assert.equal(resumeBtn.getAttribute("aria-busy"), null);

    mock.pushEvent({ ...pausedPayload, excluded_count: 0, devices: [makePausedDev(false)] });
    await el.updateComplete;
    assert.notEqual(root.querySelector(".ac-pause-btn"), null);

    assert.equal(mock.unsubscribed(), false);
    el.hass = null;
    assert.equal(mock.unsubscribed(), true);
  });

  test("shows singular and plural German fault chips without Resume all when only faults exist", async () => {
    const makeFault = (id: string, name: string): ActuatorOverviewDevice =>
      makeDevice({
        actuator_id: id,
        name,
        role_label: "Abluft",
        actual_is_on: false,
        actual_label: "Nicht verfügbar",
        is_unavailable: true,
        has_command: false,
        target_turn_on: null,
        target_label: "—",
        priority: "P0",
        reason_key: "actuator_unavailable",
        reason_label: "verknüpfter Aktor nicht verfügbar",
        control_state: "unavailable",
        control_state_label: "Nicht verfügbar",
        power_w: null,
      });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { language: "de", show_header: false },
      hass: createMockHass({
        language: "de",
        payload: makePayload({
          language: "de",
          status_entity_id: "sensor.st",
          devices: [makeFault("fan.a", "Abluft 1")],
        }),
      }).hass,
    });
    const root = requireShadowRoot(el);
    assert.equal(requireEl(root, ".ac-status-chip.is-fault").textContent?.trim(), "1 Störung");
    assert.equal(root.querySelector(".ac-resume-all-btn"), null);
    assert.equal(root.querySelector(".ac-safety-note"), null);

    el.setConfig({ growbox: "Zelt B", language: "de", show_header: false });
    el.hass = createMockHass({
      language: "de",
      payload: makePayload({
        language: "de",
        growbox: "Zelt B",
        status_entity_id: "sensor.st",
        devices: [makeFault("fan.a", "Abluft 1"), makeFault("fan.b", "Abluft 2")],
      }),
    }).hass;
    await settle(el);
    assert.equal(requireEl(root, ".ac-status-chip.is-fault").textContent?.trim(), "2 Störungen");
    assert.equal(root.querySelector(".ac-resume-all-btn"), null);
    assert.equal(root.querySelector(".ac-safety-note"), null);
  });

  test("applies serverNowMs clock skew, localizes DE watts/labels, and preserves loaded devices on transient refresh error", async () => {
    // Client clock is 20 minutes ahead of server clock (12:20 vs 12:00 UTC)
    useFrozenClock("2026-06-15T12:20:00Z");
    let failNext = false;

    const payload = makePayload({
      language: "de",
      growbox: "Zelt 1",
      status_entity_id: "sensor.zelt_status",
      server_now_utc: "2026-06-15T12:00:00Z",
      excluded_count: 1,
      devices: [
        makeDevice({
          actuator_id: "fan.abluft",
          name: "Abluft",
          role_label: "Abluft",
          actual_label: "40 %",
          target_label: "40 %",
          reason_key: "paused",
          reason_label: "Pausiert",
          control_state: "excluded",
          control_state_label: "Pausiert",
          excluded: true,
          // Expires at 12:15 UTC: server-adjusted remaining is 15 Min. (not expired)
          excluded_until: "2026-06-15T12:15:00Z",
          power_w: 12.4,
        }),
      ],
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { language: "de", show_header: true },
      hass: createMockHass({
        language: "de",
        states: { "sensor.zelt_status": { state: "paused_maintenance", last_updated: "t1" } },
        callWS: () => {
          if (failNext) throw new Error("backend hiccup");
          return payload;
        },
      }).hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const root = requireShadowRoot(el);
    // Server-skew-adjusted countdown shows 15 Min. and wattage uses German decimal comma
    assert.equal(requireEl(root, ".ac-ctrl-pill").textContent?.trim(), "Pausiert · 15\u00a0Min.");
    assert.equal(requireEl(root, ".ac-power-cell").textContent?.trim(), "12,4 W");
    assert.ok(normalizedText(root).includes("P0-Notabschaltungen"));

    // Transient refresh failure preserves device rows and renders localized inline retry banner
    failNext = true;
    el.hass = createMockHass({
      language: "de",
      states: { "sensor.zelt_status": { state: "paused_maintenance", last_updated: "t2" } },
      callWS: () => {
        if (failNext) throw new Error("backend hiccup");
        return payload;
      },
    }).hass;
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const refreshErr = requireEl(root, ".ac-refresh-error");
    assert.ok(normalizedText(refreshErr).includes("backend hiccup"));
    const retryBtn = requireEl(refreshErr, ".kc-retry-btn");
    assert.equal(retryBtn.textContent?.trim(), "Erneut versuchen");
    assert.notEqual(root.querySelector('[data-actuator-id="fan.abluft"]'), null);

    // Retry button clears inline error
    failNext = false;
    retryBtn.click();
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.equal(root.querySelector(".ac-refresh-error"), null);
  });
});

describe("limit chips, capacity chips, and climate sensors", () => {
  test("renders interactive and static limit chips with warning escalation, tooltips, and setting more-info", async () => {
    const moreInfoIds = listenMoreInfo();
    const el = await mountCard(KrautControlActuatorsCard, {
      config: { language: "en", show_header: false },
      hass: createMockHass({
        payload: makePayload({
          status_entity_id: "sensor.st",
          devices: [
            makeDevice({
              actuator_id: "fan.exh",
              name: "Exhaust Fan",
              actual_label: "60%",
              target_label: "60%",
              priority: "P1",
              reason_key: "mold_guard_purge",
              reason_label: "mold & dew-point guard purge",
              limit: {
                kind: "user_max",
                unconstrained_pct: 100,
                applied_pct: 60,
                safety_purge_capped: true,
                relevant: true,
                setting_entity_id: "number.tent_maximum_exhaust_speed",
              },
            }),
            makeDevice({
              actuator_id: "fan.circ",
              name: "Circulation Fan",
              role: "circulation_fan",
              role_label: "Circulation fan",
              icon: "mdi:weather-windy",
              actual_label: "25%",
              target_label: "25%",
              reason_key: "drying_gentle_anti_case_hardening",
              reason_label: "gentle drying circulation",
              power_w: 5,
              limit: {
                kind: "drying_cap",
                unconstrained_pct: 75,
                applied_pct: 25,
                safety_purge_capped: false,
                relevant: false,
                setting_entity_id: null,
              },
            }),
          ],
        }),
      }).hass,
    });

    const root = requireShadowRoot(el);
    const warnWrap = requireEl(root, '[data-limit-kind="user_max"][data-limit-warning="true"]');
    const settingBtn = requireBtn(warnWrap, "button.ac-limit-chip.is-warning");
    assert.equal(settingBtn.textContent?.trim(), "Limited: max 60%");
    assert.equal(settingBtn.getAttribute("aria-label"), "Limited: max 60%: Exhaust Fan");
    const warnTip = requireElement(warnWrap, "kc-tooltip", KrautControlTooltip);
    assert.equal(
      warnTip.text,
      "Safety purge capped at 60% instead of 100% by your maximum speed setting",
    );
    assert.equal(warnTip.label, "Limited: max 60%: Exhaust Fan");
    settingBtn.click();
    assert.deepEqual(moreInfoIds, ["number.tent_maximum_exhaust_speed"]);

    const staticWrap = requireEl(
      root,
      '[data-limit-kind="drying_cap"][data-limit-warning="false"]',
    );
    assert.equal(staticWrap.querySelector("button"), null);
    assert.equal(
      requireEl(staticWrap, "span.ac-limit-chip").textContent?.trim(),
      "Limited: drying 25%",
    );
    const staticTip = requireElement(staticWrap, "kc-tooltip", KrautControlTooltip);
    assert.equal(staticTip.text, "Unconstrained target: 75% (held at 25% by an active limit)");
  });

  test("renders capacity chips for at_capacity and idle_overshoot, links at_capacity to Field Guide setup, and omits duplicate user_limited", async () => {
    const pushedPaths: string[] = [];
    vi.spyOn(window.history, "pushState").mockImplementation((_data, _unused, url) => {
      pushedPaths.push(String(url));
    });

    const devices = [
      makeDevice({
        actuator_id: "switch.dehum",
        name: "Dehumidifier",
        role: "dehumidifier",
        role_label: "Dehumidifier",
        icon: "mdi:air-humidifier-off",
        actual_label: "On",
        target_label: "On",
        reason_key: "dehumidifying",
        reason_label: "Dehumidifying",
        power_w: 220,
        capacity_state: "at_capacity",
      }),
      makeDevice({
        actuator_id: "switch.heater",
        name: "Heater",
        role: "heater",
        role_label: "Heater",
        icon: "mdi:radiator",
        actual_label: "On",
        target_label: "On",
        reason_key: "min_on_cycle_guard",
        reason_label: "Minimum on-time cycle guard",
        power_w: 500,
        capacity_state: "idle_overshoot",
      }),
      makeDevice({
        actuator_id: "fan.exh",
        name: "Exhaust",
        actual_label: "60%",
        target_label: "60%",
        reason_key: "passive_exhaust_cooling",
        reason_label: "Passive cooling",
        power_w: 15,
        capacity_state: "user_limited",
        limit: {
          kind: "user_max",
          unconstrained_pct: 90,
          applied_pct: 60,
          safety_purge_capped: false,
          relevant: true,
          setting_entity_id: "number.tent_maximum_exhaust_speed",
        },
      }),
    ];

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { language: "en", show_header: false },
      hass: createMockHass({
        payload: makePayload({
          entry_id: "entry_cap_1",
          status_entity_id: "sensor.st",
          field_guide_path: "/kraut-control/field-guide",
          devices,
        }),
      }).hass,
    });

    const root = requireShadowRoot(el);
    const capWarn = requireEl(root, '.ac-capacity-wrap[data-capacity-state="at_capacity"]');
    const guideBtn = requireBtn(
      capWarn,
      'button.ac-limit-chip.is-warning[data-capacity-guide="true"]',
    );
    assert.equal(guideBtn.textContent?.trim(), "At capacity");
    assert.equal(guideBtn.getAttribute("aria-label"), "At capacity: Dehumidifier");
    assert.equal(
      requireElement(capWarn, "kc-tooltip", KrautControlTooltip).text,
      "Running continuously at maximum useful output while climate remains out of target.",
    );

    guideBtn.click();
    assert.equal(pushedPaths.at(-1), "/kraut-control/field-guide");
    assert.deepEqual(consumeFieldGuideDeepLink(), {
      tab: "setup",
      entryId: "entry_cap_1",
    });

    const capOver = requireEl(root, '.ac-capacity-wrap[data-capacity-state="idle_overshoot"]');
    assert.equal(capOver.querySelector("button"), null);
    assert.equal(
      requireEl(capOver, "span.ac-limit-chip").textContent?.trim(),
      "Short-cycling / oversized",
    );
    assert.equal(
      requireElement(capOver, "kc-tooltip", KrautControlTooltip).text,
      "Frequent short-cycling, band overshoot, or prolonged minimum-speed operation detected.",
    );

    // user_limited renders only its limit chip, never a duplicate capacity chip
    const exhRow = requireEl(root, '[data-actuator-id="fan.exh"]');
    assert.notEqual(exhRow.querySelector('[data-limit-kind="user_max"]'), null);
    assert.equal(exhRow.querySelector(".ac-capacity-wrap"), null);

    // Without field_guide_path, at_capacity falls back to a static span chip
    el.setConfig({ growbox: "No Guide", language: "en", show_header: false });
    el.hass = createMockHass({
      payload: makePayload({
        growbox: "No Guide",
        status_entity_id: "sensor.st",
        field_guide_path: null,
        devices: [devices[0]],
      }),
    }).hass;
    await settle(el);
    const staticCap = requireEl(root, '.ac-capacity-wrap[data-capacity-state="at_capacity"]');
    assert.equal(staticCap.querySelector("button"), null);
    assert.equal(
      requireEl(staticCap, "span.ac-limit-chip.is-warning").textContent?.trim(),
      "At capacity",
    );
  });

  test("renders tent Climate Sensors section with placement badges, stale/unavailable fault states, and more-info", async () => {
    const moreInfoIds = listenMoreInfo();
    const sensorStates: HomeAssistant["states"] = {
      "sensor.canopy_t": { state: "24.8" },
      "sensor.shelf_t": { state: "unavailable" },
      "sensor.canopy_rh": { state: "55" },
    };
    const sensorsPayload = makePayload({
      status_entity_id: "sensor.st",
      devices: [],
      sensors: [
        makeSensor({
          entity_id: "sensor.canopy_t",
          name: "Canopy Temp",
          metric: "temp",
          placement: "canopy",
          placement_label: "Canopy",
          is_control: true,
          value_label: "24.8 °C",
        }),
        makeSensor({
          entity_id: "sensor.shelf_t",
          name: "Shelf Monitor",
          metric: "temp",
          placement: "monitor_only",
          placement_label: "Monitor only",
          is_control: false,
          value_label: "Unavailable",
          is_unavailable: true,
        }),
        makeSensor({
          entity_id: "sensor.canopy_rh",
          name: "Canopy RH",
          metric: "rh",
          placement: "upper",
          placement_label: "Upper",
          is_control: true,
          value_label: "55 % (stale)",
          is_unavailable: false,
          is_stale: true,
        }),
      ],
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { language: "en", show_header: false },
      hass: createMockHass({ states: sensorStates, payload: sensorsPayload }).hass,
    });
    const root = requireShadowRoot(el);

    // Sensor-only tents render Climate Sensors directly with explicit .is-sensors-only spacing
    assert.equal(root.querySelector(".kc-empty-state"), null);
    const sensorSec = requireEl(root, '.ac-sensors-section.is-sensors-only[data-scope="sensors"]');
    assert.equal(el.getCardSize(), 3);
    assert.equal(sensorSec.querySelectorAll(".ac-sensor-row").length, 3);

    // Sensor-only tent in Standby still keeps .is-sensors-only when .ac-tier1 precedes it
    el.setConfig({ growbox: "Monitor Tent", show_header: true });
    el.hass = createMockHass({
      states: sensorStates,
      payload: {
        ...sensorsPayload,
        growbox: "Monitor Tent",
        operating_mode: "standby",
        sensors: [sensorsPayload.sensors?.[0] ?? makeSensor()],
      },
    }).hass;
    await settle(el);
    assert.notEqual(root.querySelector(".ac-tier1"), null);
    assert.notEqual(root.querySelector(".ac-sensors-section.is-sensors-only"), null);
    assert.equal(root.querySelector(".kc-empty-state"), null);

    // Restore full sensor payload for placement, fault, icon, and more-info assertions
    el.setConfig({ growbox: "Multi-Probe Tent", show_header: false });
    el.hass = createMockHass({
      states: sensorStates,
      payload: { ...sensorsPayload, growbox: "Multi-Probe Tent" },
    }).hass;
    await settle(el);
    const sensorSecAfter = requireEl(
      root,
      '.ac-sensors-section.is-sensors-only[data-scope="sensors"]',
    );

    const canopyRow = requireEl(sensorSecAfter, '[data-sensor-id="sensor.canopy_t"]');
    assert.equal(canopyRow.getAttribute("data-placement"), "canopy");
    assert.equal(
      requireEl(canopyRow, ".ac-icon-wrap ha-icon").getAttribute("icon"),
      "mdi:thermometer",
    );
    assert.equal(
      requireEl(canopyRow, ".ac-placement-chip.is-canopy").textContent?.trim(),
      "Canopy",
    );
    assert.equal(requireEl(canopyRow, ".ac-sensor-val").textContent?.trim(), "24.8 °C");

    const monRow = requireEl(sensorSecAfter, '[data-sensor-id="sensor.shelf_t"]');
    assert.equal(monRow.classList.contains("is-monitor"), true);
    assert.equal(requireEl(monRow, ".ac-sensor-ui-note").textContent?.trim(), "Non-control");
    assert.notEqual(monRow.querySelector(".ac-sensor-val.is-fault"), null);

    const staleRow = requireEl(sensorSecAfter, '[data-sensor-id="sensor.canopy_rh"]');
    assert.equal(
      requireEl(staleRow, ".ac-icon-wrap ha-icon").getAttribute("icon"),
      "mdi:water-percent",
    );
    assert.notEqual(staleRow.querySelector(".ac-sensor-val.is-fault"), null);
    assert.notEqual(staleRow.querySelector(".ac-icon-wrap.is-fault"), null);

    const nameBtn = requireEl(canopyRow, ".ac-name-btn");
    assert.notEqual(nameBtn.querySelector(".kc-drill-icon"), null);
    nameBtn.click();
    assert.deepEqual(moreInfoIds, ["sensor.canopy_t"]);
  });
});

describe("dual-role entities, timer expiry, and advisor/standby modes", () => {
  const makeUnknownLimitFromWire = (): ActuatorLimitInfo =>
    JSON.parse(
      JSON.stringify({
        kind: "future_unknown_kind",
        unconstrained_pct: 80,
        applied_pct: 65,
        safety_purge_capped: false,
        setting_entity_id: null,
      }),
    );

  const makeDualRolePayload = (): ActuatorOverviewPayload =>
    makePayload({
      growbox: "Dual Tent",
      operating_mode: "advisor",
      status_entity_id: "sensor.dual_status",
      server_now_utc: FIXED_NOW_ISO,
      excluded_count: 1,
      manual_hold_count: 2,
      devices: [
        makeDevice({
          actuator_id: "climate.tent_ac",
          entity_id: "climate.tent_ac",
          name: "Tent Split (Heat)",
          role: "heater",
          role_label: "Heater",
          icon: "mdi:radiator",
          actual_is_on: true,
          actual_label: "21 °C",
          is_converged: false,
          target_turn_on: true,
          target_label: "24 °C",
          reason_key: "heat_demand",
          reason_label: "Heating demand",
          control_state: "excluded",
          control_state_label: "Paused",
          excluded: true,
          // Timed pause that expires at 12:00:10Z
          excluded_until: "2026-06-15T12:00:10Z",
          power_w: 450,
        }),
        makeDevice({
          actuator_id: "cooler:climate.tent_ac",
          entity_id: "climate.tent_ac",
          name: "Tent Split (Cool)",
          role: "cooler",
          role_label: "Cooler",
          icon: "mdi:snowflake",
          actual_is_on: false,
          actual_label: "Off",
          is_converged: false,
          target_turn_on: true,
          target_label: "22 °C",
          reason_key: "cool_demand",
          reason_label: "Cooling demand",
          control_state: "excluded",
          control_state_label: "Paused",
          excluded: true,
          excluded_until: "2026-06-15T12:00:10Z",
          power_w: null,
        }),
        makeDevice({
          actuator_id: "fan.adv",
          entity_id: "fan.adv",
          name: "Advisor Fan",
          actual_is_on: true,
          actual_label: "20%",
          is_converged: false,
          target_turn_on: true,
          target_label: "65%",
          priority: "P2",
          reason_key: "vpd_high",
          reason_label: "High VPD",
          control_state: "advisor",
          control_state_label: "Advisor",
          power_w: 12,
          limit: makeUnknownLimitFromWire(),
        }),
        makeDevice({
          actuator_id: "switch.fault_and_paused",
          entity_id: "switch.fault_and_paused",
          name: "Offline Paused Plug",
          role: "humidifier",
          role_label: "Humidifier",
          icon: "mdi:air-humidifier",
          actual_is_on: false,
          actual_label: "Unavailable",
          is_unavailable: true,
          has_command: false,
          is_converged: true,
          target_turn_on: null,
          target_label: "—",
          priority: "P1",
          reason_key: "actuator_unavailable",
          reason_label: "Unavailable",
          control_state: "excluded",
          control_state_label: "Paused",
          excluded: true,
          excluded_until: null,
          power_w: null,
        }),
      ],
      sensors: [
        makeSensor({ entity_id: "sensor.t1", name: "Canopy Temp", value_label: "24.2 °C" }),
        makeSensor({
          entity_id: "sensor.h1",
          name: "Canopy RH",
          metric: "rh",
          value_label: "55%",
        }),
      ],
    });

  test("renders advisor mode, unknown limit fallback, fault-over-excluded precedence, and strips role prefixes on actions", async () => {
    useFrozenClock(FIXED_NOW_ISO);
    const moreInfoIds = listenMoreInfo();
    const notifications = listenNotifications();
    const dualPayload = makeDualRolePayload();

    const mock = createMockHass({
      subscribe: true,
      payload: dualPayload,
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Dual Tent", language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const root = requireShadowRoot(el);
    // Advisor mode chip, plural EN manual holds, and advisory divergence pill
    const modeChip = requireEl(root, '.ac-status-chip.is-mode[data-operating-mode="advisor"]');
    assert.equal(modeChip.textContent?.trim(), "Advisor mode · recommendations only");
    assert.ok(normalizedText(root).includes("2 manual holds"));

    const advPair = requireEl(root, '[data-actuator-id="fan.adv"] .ac-status-pair');
    assert.equal(advPair.dataset.divergence, "advisory");
    assert.equal(
      advPair.getAttribute("aria-label"),
      "Now 20% — recommendation 65% (not applied automatically)",
    );
    const arrow = requireEl(advPair, ".ac-arrow");
    assert.equal(arrow.getAttribute("aria-hidden"), "true");
    assert.equal(arrow.getAttribute("role"), null);

    // Unknown limit.kind falls back cleanly to max-limit label without crashing render
    assert.equal(
      requireEl(root, '[data-actuator-id="fan.adv"] .ac-limit-chip').textContent?.trim(),
      "Limited: max 65%",
    );

    // Fault takes precedence over excluded on row tint
    const faultPausedRow = requireEl(root, '[data-actuator-id="switch.fault_and_paused"]');
    assert.equal(faultPausedRow.classList.contains("is-fault"), true);
    assert.equal(faultPausedRow.classList.contains("is-excluded"), false);
    assert.ok(el.getCardSize() >= 5);

    // Dual-role row opens stripped entity_id in more-info
    requireEl(root, '[data-actuator-id="cooler:climate.tent_ac"] .ac-ident').click();
    assert.deepEqual(moreInfoIds, ["climate.tent_ac"]);

    // Clicking Resume on role-prefixed row sends stripped entity_id with exact target
    requireBtn(root, '[data-actuator-id="cooler:climate.tent_ac"] .ac-resume-btn').click();
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(mock.serviceCalls.length, 1);
    assert.deepEqual(mock.serviceCalls[0], {
      domain: "kraut_control",
      service: "set_actuator_exclusion",
      serviceData: {
        actuator_entity_id: "climate.tent_ac",
        excluded: false,
      },
      target: { entity_id: "sensor.dual_status" },
    });

    // Resume all deduplicates climate.tent_ac + cooler:climate.tent_ac into a single call
    mock.serviceCalls.length = 0;
    requireBtn(root, ".ac-resume-all-btn").click();
    await vi.advanceTimersByTimeAsync(10);
    assert.deepEqual(mock.serviceCalls, [
      {
        domain: "kraut_control",
        service: "set_actuator_exclusion",
        serviceData: { actuator_entity_id: "climate.tent_ac", excluded: false },
        target: { entity_id: "sensor.dual_status" },
      },
      {
        domain: "kraut_control",
        service: "set_actuator_exclusion",
        serviceData: { actuator_entity_id: "switch.fault_and_paused", excluded: false },
        target: { entity_id: "sensor.dual_status" },
      },
    ]);
    assert.deepEqual(notifications, ["Resumed 2 devices."]);
  });

  test("keeps expired pause pill honest, triggers single boundary refresh, disables standby controls, and resets menu on config change", async () => {
    useFrozenClock(FIXED_NOW_ISO);
    const dualPayload = makeDualRolePayload();
    const mock = createMockHass<ActuatorOverviewPayload>({
      subscribe: true,
      payload: dualPayload,
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Dual Tent", language: "en" },
      hass: mock.hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const root = requireShadowRoot(el);
    // Advance 30s past excluded_until (12:00:10Z): stays "Paused · < 1 min" (never "Paused · Manual")
    // and triggers a single subscribed boundary refresh
    const wsBeforeExpiry = mock.wsCalls.length;
    await vi.advanceTimersByTimeAsync(30_000);
    await el.updateComplete;
    const coolPillText =
      requireEl(
        root,
        '[data-actuator-id="cooler:climate.tent_ac"] .ac-ctrl-pill',
      ).textContent?.trim() ?? "";
    assert.equal(coolPillText, "Paused · < 1 min");
    assert.equal(mock.wsCalls.length, wsBeforeExpiry + 1);

    // Standby mode without status_entity_id disables controls cleanly
    mock.pushEvent({
      ...dualPayload,
      operating_mode: "standby",
      status_entity_id: null,
      excluded_count: 1,
      manual_hold_count: 0,
    });
    await el.updateComplete;
    const standbyChip = requireEl(root, '.ac-status-chip.is-mode[data-operating-mode="standby"]');
    assert.equal(standbyChip.textContent?.trim(), "Standby · monitoring only");
    assert.equal(requireBtn(root, ".ac-resume-all-btn").disabled, true);
    assert.equal(requireBtn(root, '[data-actuator-id="fan.adv"] .ac-pause-btn').disabled, true);

    // setConfig target change closes any open duration menu
    mock.pushEvent({ ...dualPayload, status_entity_id: "sensor.dual_status" });
    await el.updateComplete;
    requireBtn(root, '[data-actuator-id="fan.adv"] .ac-pause-btn').click();
    await el.updateComplete;
    assert.notEqual(root.querySelector(".ac-menu"), null);
    el.setConfig({ growbox: "Other Tent", language: "en" });
    await el.updateComplete;
    assert.equal(root.querySelector(".ac-menu"), null);
  });
});

describe("detached lifecycle safety and settings/lung-room navigation", () => {
  test("suppresses detached async mutations/toasts and keeps Tier-1 live region persistently mounted", async () => {
    useFrozenClock(FIXED_NOW_ISO);
    const notifications = listenNotifications();
    let wsCalls = 0;
    const serviceCalls: Array<Record<string, unknown>> = [];
    let pendingSvc = createDeferred<void>();

    const makeDetachedDev = (id: string, excluded: boolean): ActuatorOverviewDevice =>
      makeDevice({
        actuator_id: id,
        entity_id: id,
        name: id,
        role: "circulation_fan",
        role_label: "Circulation fan",
        actual_is_on: !excluded,
        actual_label: excluded ? "Off" : "On",
        target_turn_on: true,
        target_label: "On",
        reason_key: "airflow",
        reason_label: "Airflow",
        control_state: excluded ? "excluded" : "active",
        control_state_label: excluded ? "Paused" : "Autopilot",
        excluded,
        excluded_until: excluded ? "2026-06-15T14:00:00Z" : null,
        power_w: null,
      });

    let activePayload = makePayload({
      status_entity_id: "sensor.det_st",
      devices: [makeDetachedDev("fan.one", false)],
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Detach Tent", language: "en" },
      hass: createMockHass({
        callWS: () => {
          wsCalls += 1;
          return activePayload;
        },
        callService: (_d, _s, data) => {
          serviceCalls.push(data ?? {});
          pendingSvc = createDeferred<void>();
          return pendingSvc.promise;
        },
      }).hass,
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const root = requireShadowRoot(el);
    // Healthy state still mounts persistent empty live region without .ac-tier1
    const liveRegion = requireEl(root, ".kc-live-region");
    assert.equal(liveRegion.getAttribute("role"), "status");
    assert.equal(liveRegion.getAttribute("aria-live"), "polite");
    assert.equal(liveRegion.classList.contains("is-empty"), true);
    assert.equal(root.querySelector(".ac-tier1"), null);

    // Switch to two paused devices -> live region activates without duplicate nested role
    activePayload = {
      ...activePayload,
      excluded_count: 2,
      devices: [makeDetachedDev("fan.one", true), makeDetachedDev("fan.two", true)],
    };
    el.setConfig({ growbox: "Detach Tent 2", language: "en" });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.equal(requireEl(root, ".kc-live-region").classList.contains("is-empty"), false);
    const tier1 = requireEl(root, ".ac-tier1");
    assert.equal(tier1.getAttribute("role"), null);
    assert.equal(tier1.getAttribute("aria-live"), null);

    // 1) Detach mid-_setExclusion (extend +30 min): resolving suppresses toast & fallback refresh
    const wsBeforeExtend = wsCalls;
    requireBtn(root, '[data-actuator-id="fan.one"] .ac-extend-btn').click();
    await el.updateComplete;
    requireButtonByText(root, ".ac-menu-btn", "+30 min").click();
    await el.updateComplete;
    el.remove();
    pendingSvc.resolve();
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(notifications.length, 0);
    assert.equal(wsCalls, wsBeforeExtend);

    // Reconnect clears stale busy state; rejecting while detached sets no _actionError
    document.body.appendChild(el);
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    requireBtn(root, '[data-actuator-id="fan.one"] .ac-resume-btn').click();
    await el.updateComplete;
    el.remove();
    pendingSvc.reject(new Error("detached exclusion error"));
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(root.querySelector(".ac-action-alert"), null);

    // 2) Detach mid-_resumeAllInScope (resolve): stops before 2nd device, suppresses toast & refresh
    document.body.appendChild(el);
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    serviceCalls.length = 0;
    const wsBeforeResumeAll = wsCalls;
    requireBtn(root, ".ac-resume-all-btn").click();
    await el.updateComplete;
    assert.equal(serviceCalls.length, 1);
    el.remove();
    pendingSvc.resolve();
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(serviceCalls.length, 1);
    assert.equal(notifications.length, 0);
    assert.equal(wsCalls, wsBeforeResumeAll);

    // Rejecting first device in _resumeAllInScope while detached also halts loop & suppresses error
    document.body.appendChild(el);
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    serviceCalls.length = 0;
    requireBtn(root, ".ac-resume-all-btn").click();
    await el.updateComplete;
    assert.equal(serviceCalls.length, 1);
    el.remove();
    pendingSvc.reject(new Error("detached resume-all error"));
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(serviceCalls.length, 1);
    assert.equal(root.querySelector(".ac-action-alert"), null);
  });

  test("routes Lung Room vs Tent Limited chips and Settings footer with admin gating, active-growbox memory, and display-only setConfig", async () => {
    const pushedPaths: string[] = [];
    vi.spyOn(window.history, "pushState").mockImplementation((_data, _unused, url) => {
      pushedPaths.push(String(url));
    });

    let wsCalls = 0;
    const lungRoomPayload = makePayload({
      entry_id: "entry_lr_1",
      growbox: "Flower Tent 1",
      status_entity_id: "sensor.t1_status",
      settings_path: "/kraut-control/settings",
      devices: [
        makeDevice({
          actuator_id: "humidifier.room_dehum",
          name: "Room Dehumidifier",
          scope: "lung_room",
          scope_label: "Lung Room",
          role: "dehumidifier",
          role_label: "Dehumidifier",
          icon: "mdi:air-humidifier-off",
          actual_label: "50%",
          target_label: "50%",
          reason_key: "room_cap",
          reason_label: "Limited by room cap",
          power_w: 180,
          limit: {
            kind: "lung_room_cap",
            unconstrained_pct: 80,
            applied_pct: 50,
            safety_purge_capped: false,
            setting_entity_id: null,
          },
        }),
      ],
      sensors: [
        makeSensor({
          entity_id: "sensor.room_t",
          name: "Room Temp",
          placement_label: "Room",
          value_label: "20.8 °C",
        }),
      ],
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Flower Tent 1", scope: "lung_room", show_header: true, language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        callWS: () => {
          wsCalls += 1;
          return lungRoomPayload;
        },
      }).hass,
    });

    const root = requireShadowRoot(el);
    assert.equal(wsCalls, 1);
    // Lung-room-scoped cards do not overwrite active-growbox memory
    assert.equal(readLastActiveGrowbox(), null);

    // Mixed devices + sensors omits .is-sensors-only (retains 6-column table alignment)
    const mixedSensorSec = requireEl(root, '.ac-sensors-section[data-scope="sensors"]');
    assert.equal(mixedSensorSec.classList.contains("is-sensors-only"), false);

    // Clicking Limited chip in scope="lung_room" hands off groupKey: "lung_room" (not openLimits)
    requireBtn(root, '[data-limit-settings="true"]').click();
    assert.equal(pushedPaths.at(-1), "/kraut-control/settings");
    assert.deepEqual(consumeSettingsHandoff(), {
      scopeId: "entry_lr_1",
      groupKey: "lung_room",
    });

    // Display-only setConfig (show_header toggle) skips WS refetch completely
    el.setConfig({
      growbox: "Flower Tent 1",
      scope: "lung_room",
      show_header: false,
      language: "en",
    });
    await settle(el);
    assert.equal(wsCalls, 1);
    assert.notEqual(root.querySelector("ha-card.no-header"), null);

    // Tent-scoped card remembers active growbox, opens limits via Limited chip, and opens Settings footer
    const tentPayload = makePayload({
      entry_id: "entry_t1",
      growbox: "Veg Tent",
      status_entity_id: "sensor.veg_status",
      settings_path: "/kraut-control/settings",
      devices: [
        makeDevice({
          actuator_id: "fan.veg_exh",
          name: "Veg Exhaust",
          actual_label: "55%",
          target_label: "55%",
          limit: {
            kind: "user_max",
            unconstrained_pct: 90,
            applied_pct: 55,
            safety_purge_capped: false,
            setting_entity_id: null,
          },
        }),
      ],
    });
    const tentEl = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Veg Tent", scope: "tent", language: "en" },
      hass: createMockHass({ user: { is_admin: true }, payload: tentPayload }).hass,
    });
    const tentRoot = requireShadowRoot(tentEl);
    assert.deepEqual(readLastActiveGrowbox(), { entryId: "entry_t1", growbox: "Veg Tent" });

    requireBtn(tentRoot, '[data-limit-settings="true"]').click();
    assert.equal(pushedPaths.at(-1), "/kraut-control/settings");
    assert.deepEqual(consumeSettingsHandoff(), {
      scopeId: "entry_t1",
      openLimits: true,
    });

    requireBtn(tentRoot, 'button[data-action="open-settings"]').click();
    assert.equal(pushedPaths.at(-1), "/kraut-control/settings");
    assert.deepEqual(consumeSettingsHandoff(), {
      scopeId: "entry_t1",
    });

    // Non-admin user hides Settings footer and renders static limit chip instead of settings button
    const nonAdminEl = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Veg Tent", scope: "tent", language: "en" },
      hass: createMockHass({ user: { is_admin: false }, payload: tentPayload }).hass,
    });
    const nonAdminRoot = requireShadowRoot(nonAdminEl);
    assert.equal(nonAdminRoot.querySelector('button[data-action="open-settings"]'), null);
    assert.equal(nonAdminRoot.querySelector('[data-limit-settings="true"]'), null);
    assert.equal(
      requireEl(nonAdminRoot, "span.ac-limit-chip").textContent?.trim(),
      "Limited: max 55%",
    );

    // Sensors-only card applies .is-sensors-only so desktop does not render 3 empty trailing columns
    const sensorsOnlyEl = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Monitor Tent", language: "en" },
      hass: createMockHass({
        payload: { ...lungRoomPayload, devices: [] },
      }).hass,
    });
    assert.notEqual(
      requireShadowRoot(sensorsOnlyEl).querySelector(
        '.ac-sensors-section.is-sensors-only[data-scope="sensors"]',
      ),
      null,
    );
  });

  test("renders calibration offset & overdue reminder chips only on calibrated sensors", async () => {
    const payload = makePayload({
      sensors: [
        makeSensor({
          entity_id: "sensor.canopy_rh",
          name: "Canopy RH",
          metric: "rh",
          value_label: "58.5%",
          raw_value_label: "62.0%",
          calibration_offset_label: "−3.5%",
          calibrated_at: "2025-01-10",
          calibration_due: true,
        }),
        makeSensor({
          entity_id: "sensor.canopy_temp",
          name: "Canopy Temp",
          metric: "temp",
          value_label: "24.5 °C",
        }),
      ],
    });
    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = requireShadowRoot(el);

    const calChip = requireEl(root, '[data-sensor-cal="sensor.canopy_rh"]');
    assert.ok(calChip.classList.contains("ac-cal-chip"));
    assert.equal(calChip.querySelector("span")?.textContent?.trim(), "Cal −3.5%");
    const calTip = calChip.querySelector("kc-tooltip") as HTMLElement & { text?: string };
    assert.ok(calTip?.text?.includes("Raw 62.0% → 58.5% (−3.5%)"));
    assert.ok(calTip?.text?.includes("2025-01-10"));

    const dueChip = requireEl(root, '[data-sensor-cal-due="sensor.canopy_rh"]');
    assert.ok(dueChip.classList.contains("ac-cal-due-chip"));
    assert.equal(dueChip.querySelector("span")?.textContent?.trim(), "Recalibration due");

    // Uncalibrated sensor has zero calibration chips
    assert.equal(root.querySelector('[data-sensor-cal="sensor.canopy_temp"]'), null);
    assert.equal(root.querySelector('[data-sensor-cal-due="sensor.canopy_temp"]'), null);
  });

  test("renders implausible sensor fault pill, reason tooltip, fallback labels, and calibration combination", async () => {
    const payload = makePayload({
      sensors: [
        makeSensor({
          entity_id: "sensor.canopy_rh_sat",
          name: "Canopy RH",
          metric: "rh",
          value_label: "96%",
          raw_value_label: "100%",
          calibration_offset_label: "−4.0%",
          calibrated_at: "2026-05-01",
          is_implausible: true,
          plausibility_reason: "saturated_rh",
          plausibility_reason_label: "RH sensor saturated near 100%",
        }),
        makeSensor({
          entity_id: "sensor.upper_temp_jump",
          name: "Upper Temp",
          metric: "temp",
          value_label: "34.0 °C",
          is_implausible: true,
          plausibility_reason: "implausible_jump",
        }),
        makeSensor({
          entity_id: "sensor.lower_rh_flat",
          name: "Lower RH",
          metric: "rh",
          value_label: "55%",
          is_implausible: true,
        }),
        makeSensor({
          entity_id: "sensor.canopy_temp_ok",
          name: "Canopy Temp",
          metric: "temp",
          value_label: "24.6 °C",
          is_implausible: false,
        }),
      ],
    });

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = requireShadowRoot(el);

    // 1) Calibrated sensor whose raw value saturated at 100% renders both calibration + implausible badges and fault chip.
    const satRow = requireEl(root, '[data-sensor-id="sensor.canopy_rh_sat"]');
    assert.notEqual(satRow.querySelector(".ac-icon-wrap.is-fault"), null);
    assert.notEqual(satRow.querySelector(".ac-sensor-val.is-fault"), null);
    assert.notEqual(satRow.querySelector('[data-sensor-cal="sensor.canopy_rh_sat"]'), null);
    const satChip = requireEl(satRow, '[data-sensor-implausible="sensor.canopy_rh_sat"]');
    assert.ok(satChip.classList.contains("ac-implausible-chip"));
    assert.equal(satChip.querySelector("span")?.textContent?.trim(), "Implausible");
    const satTip = requireElement(satChip, "kc-tooltip", KrautControlTooltip);
    assert.equal(satTip.text, "Excluded from control: RH sensor saturated near 100%");
    assert.equal(satTip.label, "Implausible: Canopy RH");

    // 2) Fallback when plausibility_reason_label is omitted and only plausibility_reason is present.
    const jumpRow = requireEl(root, '[data-sensor-id="sensor.upper_temp_jump"]');
    assert.notEqual(jumpRow.querySelector(".ac-sensor-val.is-fault"), null);
    const jumpWrap = requireEl(jumpRow, '[data-sensor-implausible="sensor.upper_temp_jump"]');
    const jumpTip = requireElement(jumpWrap, "kc-tooltip", KrautControlTooltip);
    assert.equal(jumpTip.text, "Excluded from control: implausible_jump");
    assert.equal(jumpTip.label, "Implausible: Upper Temp");

    // 3) Fallback when neither plausibility_reason_label nor plausibility_reason is provided.
    const flatRow = requireEl(root, '[data-sensor-id="sensor.lower_rh_flat"]');
    assert.notEqual(flatRow.querySelector(".ac-sensor-val.is-fault"), null);
    const flatWrap = requireEl(flatRow, '[data-sensor-implausible="sensor.lower_rh_flat"]');
    const flatTip = requireElement(flatWrap, "kc-tooltip", KrautControlTooltip);
    assert.equal(flatTip.text, "Excluded from control: Implausible");
    assert.equal(flatTip.label, "Implausible: Lower RH");

    // 4) Healthy sensor renders zero implausible badge or fault styling.
    const okRow = requireEl(root, '[data-sensor-id="sensor.canopy_temp_ok"]');
    assert.equal(okRow.querySelector(".ac-icon-wrap.is-fault"), null);
    assert.equal(okRow.querySelector(".ac-sensor-val.is-fault"), null);
    assert.equal(okRow.querySelector("[data-sensor-implausible]"), null);
    assert.equal(okRow.querySelector(".ac-implausible-chip"), null);
  });

  test("opens more-info from bundled device helper chips and refreshes fallback watch key on aux state change", async () => {
    const moreInfoIds = listenMoreInfo();
    const payload = makePayload({
      devices: [
        makeDevice({
          actuator_id: "circulation_fan:number.umluft_oben_stufe",
          entity_id: "number.umluft_oben_stufe",
          name: "Umluft oben",
          role: "circulation_fan",
          role_label: "Circulation",
          mode_select_entity_id: "select.umluft_oben_modus",
          power_switch_entity_id: "switch.steckdose_umluft_oben",
          power_switch_is_on: true,
          power_sensor_entity_id: "sensor.steckdose_umluft_oben_w",
          power_w: 9.2,
        }),
        makeDevice({
          actuator_id: "circulation_fan:number.umluft_unten_stufe",
          entity_id: "number.umluft_unten_stufe",
          name: "Umluft unten",
          role: "circulation_fan",
          role_label: "Circulation",
          mode_select_entity_id: "select.umluft_oben_modus",
          power_switch_entity_id: "switch.missing_plug",
          power_switch_is_on: null,
        }),
      ],
    });
    const callWS = vi.fn(async () => payload);
    const states: HomeAssistant["states"] = {
      "sensor.main_tent_controller_status": { state: "optimal", attributes: {} },
      "number.umluft_oben_stufe": { state: "5", attributes: {} },
      "select.umluft_oben_modus": { state: "on", attributes: {} },
      "switch.steckdose_umluft_oben": { state: "on", attributes: {} },
    };
    const hass = {
      language: "en",
      user: { is_admin: true },
      states,
      callWS,
      callService: vi.fn(async () => undefined),
    } as unknown as HomeAssistant;

    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass,
    });
    const root = requireShadowRoot(el);
    const row = requireEl(root, '[data-actuator-id="circulation_fan:number.umluft_oben_stufe"]');
    assert.equal(row.querySelector('[data-aux-kind="power_sensor"]'), null);
    requireBtn(row, '[data-aux-kind="mode_select"]').click();
    requireBtn(row, '[data-aux-kind="power_switch"]').click();
    requireBtn(
      row,
      'button.ac-power-cell[data-power-sensor="sensor.steckdose_umluft_oben_w"]',
    ).click();
    assert.deepEqual(moreInfoIds, [
      "select.umluft_oben_modus",
      "switch.steckdose_umluft_oben",
      "sensor.steckdose_umluft_oben_w",
    ]);

    const callsBefore = callWS.mock.calls.length;
    el.hass = {
      ...hass,
      states: {
        ...states,
        "switch.steckdose_umluft_oben": { state: "off", attributes: {} },
      },
    };
    await settle(el);
    assert.equal(callWS.mock.calls.length, callsBefore + 1);
  });
});
