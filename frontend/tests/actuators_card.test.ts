import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import { isFaultDevice } from "../src/cards/actuators/helpers.ts";
import { quantizePowerState } from "../src/cards/shared.ts";
import { consumeSettingsHandoff } from "../src/shared/nav_handoff.ts";
import type { ActuatorOverviewPayload, HomeAssistant } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";

test("Lit Actuators card renders devices, opens more-info, and calls exclusion service", async () => {
  const payload: ActuatorOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Main Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.main_tent_controller_status",
    excluded_count: 1,
    manual_hold_count: 0,
    devices: [
      {
        actuator_id: "number.exhaust",
        name: "Exhaust Level",
        scope: "tent",
        scope_label: "Growbox",
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        icon: "mdi:fan",
        actual_is_on: true,
        actual_label: "Level 2 (20%)",
        is_unavailable: false,
        has_command: true,
        target_turn_on: true,
        target_label: "25%",
        priority: "P3",
        reason_key: "odor_baseline",
        reason_label: "minimum odor-control exhaust",
        control_state: "active",
        control_state_label: "Autopilot",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 12.4,
      },
      {
        actuator_id: "switch.clip_fan",
        name: "Clip Fan 2",
        scope: "tent",
        scope_label: "Growbox",
        role: "circulation_fan",
        role_label: "Circulation fan",
        icon: "mdi:weather-windy",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        target_turn_on: true,
        target_label: "On",
        priority: "P3",
        reason_key: "canopy_circulation",
        reason_label: "canopy airflow",
        control_state: "excluded",
        control_state_label: "Paused",
        excluded: true,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
    ],
  };

  const serviceCalls: Array<{
    domain: string;
    service: string;
    data?: Record<string, unknown>;
    target?: Record<string, unknown>;
  }> = [];

  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.main_tent_controller_status": {
        state: "optimal",
        attributes: { excluded_actuators_count: 1 },
      },
      "number.exhaust": { state: "2", attributes: {} },
      "switch.clip_fan": { state: "off", attributes: {} },
    },
    callWS: async <T>(_msg: Record<string, unknown>): Promise<T> => payload as T,
    callService: async (domain, service, serviceData, target) => {
      serviceCalls.push({ domain, service, data: serviceData, target });
    },
  };

  const el = await mountCard(KrautControlActuatorsCard, {
    config: { growbox: "Main Tent", show_header: true },
    hass: hass,
  });

  const root = el.shadowRoot!;
  const normText = (root.textContent || "").replace(/\s+/g, " ");
  assert.ok(normText.includes("Exhaust Level"));
  assert.ok(normText.includes("Level 2 (20%) → target 25%"));
  const prioBadge = root.querySelector("kc-priority-badge") as HTMLElement | null;
  assert.ok(prioBadge, "expected kc-priority-badge on actuator row");
  assert.ok((prioBadge.shadowRoot?.textContent || "").includes("P3"));
  assert.ok(normText.includes("minimum odor-control exhaust"));
  assert.ok(normText.includes("1 paused"));
  assert.ok(normText.includes("P0 emergency cutoffs"));
  assert.ok(root.querySelector("kc-tooltip"));

  // Diverging pairs carry state-aware data-divergence, aria-label, and inline tooltip
  const rampingPair = root.querySelector<HTMLElement>(
    '[data-actuator-id="number.exhaust"] .ac-status-pair',
  );
  assert.equal(rampingPair?.dataset.divergence, "ramping");
  assert.ok((rampingPair?.getAttribute("aria-label") || "").includes("25%"));
  const heldPair = root.querySelector<HTMLElement>(
    '[data-actuator-id="switch.clip_fan"] .ac-status-pair',
  );
  assert.equal(heldPair?.dataset.divergence, "held");
  assert.ok((heldPair?.getAttribute("aria-label") || "").includes("Held"));

  // show_header=false applies compact no-header class on ha-card
  assert.equal(root.querySelector("ha-card")?.classList.contains("no-header"), false);
  el.setConfig({ growbox: "Main Tent", show_header: false });
  await settle(el);
  assert.equal(root.querySelector("ha-card")?.classList.contains("no-header"), true);
  el.setConfig({ growbox: "Main Tent", show_header: true });
  await settle(el);

  let moreInfoId = "";
  el.addEventListener("hass-more-info", (ev: Event) => {
    moreInfoId = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
  });
  const identBtn = root.querySelector<HTMLButtonElement>(".ac-ident")!;
  identBtn.click();
  assert.equal(moreInfoId, "number.exhaust");

  const pauseBtn = root.querySelector<HTMLButtonElement>(
    '[data-actuator-id="number.exhaust"] .ac-pause-btn',
  )!;
  assert.equal(pauseBtn.getAttribute("aria-label"), "Pause: Exhaust Level");
  pauseBtn.click();
  await settle(el);
  const menu = root.querySelector<HTMLElement>(".ac-menu")!;
  assert.equal(menu.getAttribute("role"), "region");
  assert.equal(menu.getAttribute("aria-label"), "Pause: Exhaust Level");
  assert.equal(pauseBtn.getAttribute("aria-controls"), menu.id);
  const menuButtons = Array.from(root.querySelectorAll<HTMLButtonElement>(".ac-menu-btn"));
  const btn2h = menuButtons.find((b) => b.textContent?.trim() === "2 h")!;
  btn2h.click();
  await settle(el);
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].domain, "kraut_control");
  assert.equal(serviceCalls[0].service, "set_actuator_exclusion");
  assert.deepEqual(serviceCalls[0].data, {
    actuator_entity_id: "number.exhaust",
    excluded: true,
    duration_minutes: 120,
  });
  assert.deepEqual(serviceCalls[0].target, {
    entity_id: "sensor.main_tent_controller_status",
  });

  // Indefinitely paused device hides Extend (+) and exposes device-specific Resume label
  assert.equal(root.querySelector('[data-actuator-id="switch.clip_fan"] .ac-extend-btn'), null);
  const resumeBtn = root.querySelector<HTMLButtonElement>(
    '[data-actuator-id="switch.clip_fan"] .ac-resume-btn',
  )!;
  assert.equal(resumeBtn.getAttribute("aria-label"), "Resume: Clip Fan 2");
  resumeBtn.click();
  await settle(el);
  assert.equal(serviceCalls.length, 2);
  assert.deepEqual(serviceCalls[1].data, {
    actuator_entity_id: "switch.clip_fan",
    excluded: false,
  });
});

test("Lit Actuators card guards unrelated hass churn, exposes aria-expanded, and prevents double-submit", async () => {
  let wsCalls = 0;
  let resolveSvc: () => void = () => {};
  let svcCalls = 0;
  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.t_status": { state: "optimal", attributes: {} },
    },
    callWS: async <T>(_msg: Record<string, unknown>): Promise<T> => {
      wsCalls += 1;
      return {
        found: true,
        entry_id: "e1",
        growbox: "Tent",
        language: "en",
        operating_mode: "autopilot",
        status_entity_id: "sensor.t_status",
        excluded_count: 0,
        manual_hold_count: 0,
        server_now_utc: "2026-07-15T12:00:00+00:00",
        devices: [
          {
            actuator_id: "fan.exh",
            name: "Exhaust",
            role: "exhaust_fan",
            role_label: "Exhaust",
            scope: "growbox",
            scope_label: "Tent",
            icon: "mdi:fan",
            control_state: "auto",
            actual_label: "50%",
            target_label: "50%",
            reason_label: "VPD",
            priority: "P3",
            excluded: false,
          },
        ],
        labels: { pause_btn: "Pause", dur_30m: "30 min" },
      } as T;
    },
    callService: async () => {
      svcCalls += 1;
      await new Promise<void>((resolve) => {
        resolveSvc = resolve;
      });
    },
  };

  const el = await mountCard(KrautControlActuatorsCard, {
    config: { growbox: "Tent" },
    hass: hass,
  });
  assert.equal(wsCalls, 1);

  let updates = 0;
  const origUpdate = el.requestUpdate.bind(el);
  el.requestUpdate = (...args: Parameters<typeof origUpdate>) => {
    updates += 1;
    return origUpdate(...args);
  };
  el.hass = { ...hass, states: { ...hass.states, "sensor.other": { state: "on" } } };
  await settle(el);
  assert.equal(updates, 0);

  const root = el.shadowRoot!;
  const pauseBtn = root.querySelector<HTMLButtonElement>(".ac-pause-btn")!;
  assert.equal(pauseBtn.getAttribute("aria-expanded"), "false");
  pauseBtn.click();
  await settle(el);
  assert.equal(pauseBtn.getAttribute("aria-expanded"), "true");

  const btn30m = root.querySelector<HTMLButtonElement>(".ac-menu-btn")!;
  btn30m.click();
  btn30m.click();
  assert.equal(svcCalls, 1);
  resolveSvc();
  await settle(el);
});

test("Lit Actuators card auto-refreshes on power-sensor and status last_updated changes and formats HA errors", async () => {
  assert.equal(quantizePowerState("75.2"), "75");
  assert.equal(quantizePowerState("75.4"), "75.5");
  assert.equal(quantizePowerState("unavailable"), "unavailable");
  assert.equal(quantizePowerState(undefined), "");

  let wsCalls = 0;
  let livePower = 0.0;
  let failNextWs = false;

  const makePayload = (): ActuatorOverviewPayload => ({
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Main Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.main_tent_controller_status",
    excluded_count: 0,
    manual_hold_count: 0,
    devices: [
      {
        actuator_id: "light.grow_led",
        name: "Grow Light",
        scope: "tent",
        scope_label: "Growbox",
        role: "grow_light",
        role_label: "Grow light",
        icon: "mdi:lightbulb",
        actual_is_on: true,
        actual_label: "On",
        is_unavailable: false,
        has_command: true,
        target_turn_on: true,
        target_label: "On",
        priority: "P3",
        reason_key: "photoperiod_day",
        reason_label: "Photoperiod day",
        control_state: "active",
        control_state_label: "Autopilot",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: livePower,
        power_sensor_entity_id: "sensor.grow_led_power",
      },
    ],
  });

  const baseStates = {
    "sensor.main_tent_controller_status": {
      state: "optimal",
      last_updated: "2026-12-15T10:00:00Z",
      attributes: {},
    },
    "light.grow_led": { state: "on", attributes: {} },
    "sensor.grow_led_power": { state: "0.0", attributes: {} },
  };

  const buildHass = (states: HomeAssistant["states"]): HomeAssistant =>
    createMockHass({
      states,
      callWS: async <T>(): Promise<T> => {
        wsCalls += 1;
        if (failNextWs) {
          throw { code: "home_assistant_error", message: "Backend temporarily busy" };
        }
        return makePayload() as T;
      },
    }).hass;

  const el = await mountCard(KrautControlActuatorsCard, {
    config: { growbox: "Main Tent" },
    hass: buildHass(baseStates),
  });
  assert.equal(wsCalls, 1);
  assert.ok(el.shadowRoot!.textContent!.includes("0 W"));

  // Leading-edge refresh on >= 0.5 W power jump
  livePower = 75.0;
  el.hass = buildHass({
    ...baseStates,
    "sensor.grow_led_power": { state: "75.0", attributes: {} },
  });
  await settle(el);
  assert.equal(wsCalls, 2);
  assert.ok(el.shadowRoot!.textContent!.includes("75 W"));

  // Sub-0.5 W jitter (75.0 -> 75.2) quantizes to 75 -> zero redundant WS calls
  el.hass = buildHass({
    ...baseStates,
    "sensor.grow_led_power": { state: "75.2", attributes: {} },
  });
  await settle(el);
  assert.equal(wsCalls, 2);

  // Controller tick (last_updated change, same state) refreshes and formats HA error obj
  failNextWs = true;
  el.hass = buildHass({
    ...baseStates,
    "sensor.main_tent_controller_status": {
      state: "optimal",
      last_updated: "2026-12-15T10:00:30Z",
      attributes: {},
    },
    "sensor.grow_led_power": { state: "75.2", attributes: {} },
  });
  await settle(el);
  assert.equal(wsCalls, 3);
  const errText = el.shadowRoot!.querySelector(".kc-error-box")?.textContent || "";
  assert.ok(errText.includes("Backend temporarily busy"));
  assert.ok(!errText.includes("[object Object]"));
  // Clicking Retry clears error state and immediately re-fetches
  failNextWs = false;
  el.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn")!.click();
  await settle(el);
  assert.equal(wsCalls, 4);
  assert.equal(el.shadowRoot!.querySelector(".kc-error-box"), null);
  assert.ok(el.shadowRoot!.textContent!.includes("Grow Light"));
});

test("Lit Actuators card supports role grouping, extend pause (+), scope-isolated Resume all, and KWL extract watch", async () => {
  const serviceCalls: Array<{
    domain: string;
    service: string;
    data?: Record<string, unknown>;
    target?: Record<string, unknown>;
  }> = [];
  let wsCalls = 0;

  const payload: ActuatorOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Main Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.main_tent_status",
    excluded_count: 1,
    manual_hold_count: 1,
    devices: [
      {
        actuator_id: "fan.upper",
        name: "Upper Fan",
        scope: "tent",
        scope_label: "Growbox",
        role: "circulation_fan",
        role_label: "Circulation fan",
        icon: "mdi:weather-windy",
        actual_is_on: true,
        actual_label: "On",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_label: "On",
        priority: "P3",
        reason_key: "canopy_circulation",
        reason_label: "Canopy airflow",
        control_state: "excluded",
        control_state_label: "Paused",
        excluded: true,
        excluded_until: "2026-12-17T14:00:00Z",
        manual_hold_until: null,
        power_w: 6.0,
      },
      {
        actuator_id: "fan.lower",
        name: "Lower Fan",
        scope: "tent",
        scope_label: "Growbox",
        role: "circulation_fan",
        role_label: "Circulation fan",
        icon: "mdi:weather-windy",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
        target_label: "On",
        priority: "P3",
        reason_key: "canopy_circulation",
        reason_label: "Canopy airflow",
        control_state: "manual_hold",
        control_state_label: "Manual hold",
        excluded: false,
        excluded_until: null,
        manual_hold_until: "2026-12-17T13:15:00Z",
        power_w: 0.0,
      },
      {
        actuator_id: "fan.room_supply",
        name: "Room ventilation (Supply/Extract)",
        scope: "lung_room",
        scope_label: "Lung Room",
        role: "room_ventilation",
        role_label: "Room ventilation",
        icon: "mdi:air-filter",
        actual_is_on: true,
        actual_label: "In 20% · Out 20%",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_label: "20%",
        priority: "P3",
        reason_key: "room_baseline",
        reason_label: "Baseline ventilation",
        control_state: "active",
        control_state_label: "Autopilot",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 14.0,
        extract_entity_id: "fan.room_extract",
      },
    ],
  };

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
  });

  const root = el.shadowRoot!;
  assert.equal(root.querySelectorAll(".ac-scope-heading").length, 2);
  assert.ok(root.querySelector('[data-role-group="circulation_fan"]'));
  assert.equal(root.querySelectorAll(".ac-row.is-subrow").length, 2);
  assert.ok((root.textContent || "").includes("In 20% · Out 20%"));

  // Composite KWL watches extract_entity_id alongside the primary supply actuator_id
  assert.equal(wsCalls, 1);
  el.hass = buildHass({
    ...baseStates,
    "fan.room_extract": { state: "on", attributes: { percentage: 30 } },
  });
  await settle(el);
  assert.equal(wsCalls, 2);

  const extendBtn = root.querySelector<HTMLButtonElement>(
    '[data-actuator-id="fan.upper"] .ac-extend-btn',
  )!;
  extendBtn.click();
  await settle(el);
  const plus30 = Array.from(root.querySelectorAll<HTMLButtonElement>(".ac-menu-btn")).find(
    (b) => b.textContent?.trim() === "+30 min",
  )!;
  plus30.click();
  await settle(el);
  assert.equal(serviceCalls.length, 1);
  assert.deepEqual(serviceCalls[0].data, {
    actuator_entity_id: "fan.upper",
    excluded: true,
    duration_minutes: 30,
    extend: true,
  });

  // Resume all skips active devices and resumes only paused/held actuators
  const resumeAllBtn = root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!;
  resumeAllBtn.click();
  await settle(el);
  const resumeCalls = serviceCalls.slice(1);
  assert.equal(resumeCalls.length, 2);
  assert.ok(
    resumeCalls.every(
      (c) =>
        c.domain === "kraut_control" &&
        c.service === "set_actuator_exclusion" &&
        c.data?.excluded === false,
    ),
  );
  assert.deepEqual(
    resumeCalls.map((c) => c.data?.actuator_entity_id),
    ["fan.upper", "fan.lower"],
  );
});

test("Lit Actuators card handles push subscriptions, forced refresh, and push error fallback", async () => {
  const subscribedParams: Array<Record<string, unknown>> = [];
  let pushCb: ((payload: unknown) => void) | null = null;
  let unsubCalls = 0;
  const fallbackWsMsgs: Array<Record<string, unknown>> = [];
  const serviceCalls: Array<Record<string, unknown>> = [];

  const initialPayload: ActuatorOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Push Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.push_tent_status",
    excluded_count: 0,
    manual_hold_count: 0,
    devices: [
      {
        actuator_id: "fan.push_exh",
        name: "Push Exhaust",
        scope: "tent",
        scope_label: "Growbox",
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        icon: "mdi:fan",
        actual_is_on: true,
        actual_label: "40%",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_label: "40%",
        priority: "P3",
        reason_key: "vpd_control",
        reason_label: "VPD control",
        control_state: "active",
        control_state_label: "Autopilot",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 18,
      },
    ],
  };

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    connection: {
      subscribeMessage: async (cb, msg) => {
        subscribedParams.push(msg);
        pushCb = cb as (payload: unknown) => void;
        pushCb(initialPayload);
        return () => {
          unsubCalls += 1;
        };
      },
    },
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      fallbackWsMsgs.push(msg);
      return {
        ...initialPayload,
        excluded_count: 1,
        devices: [
          {
            ...initialPayload.devices![0],
            excluded: true,
            control_state: "excluded",
          },
        ],
      } as T;
    },
    callService: async (_d, _s, data) => {
      serviceCalls.push(data ?? {});
    },
  };

  const el = await mountCard(KrautControlActuatorsCard);
  assert.ok(el.shadowRoot!.textContent!.includes("Waiting for KrautControl"));
  assert.equal(el.hass, null);
  assert.equal(el.getCardSize(), 3);

  el.setConfig({
    growbox: "Push Tent",
    entity: "sensor.push_tent_status",
    scope: "tent",
  });
  el.hass = hass;
  await settle(el);

  assert.equal(el.hass, hass);
  assert.equal(el.getCardSize(), 3);
  assert.equal(subscribedParams.length, 1);
  assert.equal(subscribedParams[0].type, "kraut_control/subscribe_actuator_overview");
  assert.equal(subscribedParams[0].growbox, "Push Tent");
  assert.equal(subscribedParams[0].entity_id, "sensor.push_tent_status");
  assert.equal(subscribedParams[0].scope, "tent");
  assert.ok(el.shadowRoot!.textContent!.includes("Push Exhaust"));

  pushCb!({
    ...initialPayload,
    devices: [
      {
        ...initialPayload.devices![0],
        actual_label: "65%",
        target_label: "65%",
      },
    ],
  });
  await settle(el);
  assert.ok(el.shadowRoot!.textContent!.includes("65%"));

  // Triggering a pause action when subscribed skips redundant callWS refresh (push delivers update)
  el.shadowRoot!.querySelector<HTMLButtonElement>(".ac-pause-btn")!.click();
  await settle(el);
  const btn24h = Array.from(
    el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".ac-menu-btn"),
  ).find((b) => b.textContent?.trim() === "24 h")!;
  btn24h.click();
  await settle(el);
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].duration_minutes, 1440);
  assert.equal(
    fallbackWsMsgs.some((m) => m.type === "kraut_control/actuator_overview"),
    false,
  );

  el.setConfig({});
  el.hass = {
    language: "en",
    states: {},
    connection: {
      subscribeMessage: async () => {
        throw new Error("subscribe unsupported");
      },
    },
    callWS: async () => {
      throw { code: "unknown_error", message: "Push fallback failed" };
    },
  };
  await settle(el);
  assert.ok(
    el.shadowRoot!.querySelector(".kc-error-box")?.textContent?.includes("Push fallback failed"),
  );
  assert.ok(unsubCalls >= 1);
});

describe("Lit Actuators card WS fallback service, menu controls, and error paths", () => {
  const makeFallbackOverviewPayload = (): ActuatorOverviewPayload => ({
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "",
    operating_mode: "autopilot",
    excluded_count: 1,
    manual_hold_count: 1,
    devices: [
      {
        actuator_id: "switch.heater",
        name: "Heater",
        scope: "tent",
        scope_label: "Growbox",
        role: "heater",
        role_label: "Heater",
        icon: "mdi:radiator",
        actual_is_on: true,
        actual_label: "On",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_label: "On",
        target_hint: "(Target 24 °C)",
        priority: "P2",
        reason_key: "temp_ok",
        reason_label: "Temperature ok",
        control_state: "standby",
        control_state_label: "Standby",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
      {
        actuator_id: "switch.humidifier",
        name: "Humidifier",
        scope: "tent",
        scope_label: "Growbox",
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
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
      {
        actuator_id: "fan.hold_no_expiry",
        name: "Manual Fan",
        scope: "tent",
        scope_label: "Growbox",
        role: "circulation_fan",
        role_label: "Circulation fan",
        icon: "mdi:fan",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        target_turn_on: true,
        target_label: "On",
        priority: "P3",
        reason_key: "hold",
        reason_label: "User override",
        control_state: "manual_hold",
        control_state_label: "Manual hold",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 0,
      },
      {
        actuator_id: "fan.paused_dev",
        name: "Paused Fan",
        scope: "tent",
        scope_label: "Growbox",
        role: "circulation_fan",
        role_label: "Circulation fan",
        icon: "mdi:fan",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        target_turn_on: false,
        target_label: "Off",
        priority: "P4",
        reason_key: "paused",
        reason_label: "Paused by user",
        control_state: "excluded",
        control_state_label: "Paused",
        excluded: true,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 0,
      },
    ],
  });

  const createWsFallbackHarness = () => {
    const wsCalls: Array<Record<string, unknown>> = [];
    const flags = {
      failCallServiceOnId: null as string | null,
      failSingleService: false,
    };
    const payload = makeFallbackOverviewPayload();

    // No callService -> uses callWS({ type: "call_service", ... }) fallback
    const hass: HomeAssistant = {
      language: "en",
      states: {
        "sensor.cfg_status": { state: "optimal", attributes: {} },
        "sensor.lung_status": {
          state: "idle",
          last_updated: "2026-12-17T10:00:00Z",
          attributes: {},
        },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsCalls.push(msg);
        if (msg.type === "call_service") {
          const sd = msg.service_data as Record<string, unknown>;
          if (flags.failSingleService) {
            throw { code: "home_assistant_error", message: "Exclusion failed" };
          }
          if (flags.failCallServiceOnId && sd.actuator_entity_id === flags.failCallServiceOnId) {
            throw { code: "home_assistant_error", message: "Second resume failed" };
          }
          return {} as T;
        }
        return {
          ...payload,
          lung_room_status_entity_id: "sensor.lung_status",
        } as T;
      },
    };
    return { payload, wsCalls, flags, hass };
  };

  test("renders fault/paused states without system emojis, suppresses mismatched group labels, and refreshes on lung status change", async () => {
    const { payload, wsCalls, hass } = createWsFallbackHarness();
    const el = await mountCard(KrautControlActuatorsCard, { settle: false });
    // Config with entity (no status_entity_id in payload -> uses config.entity)
    el.setConfig({ entity: "sensor.cfg_status", show_header: false });
    el.hass = hass;
    await settle(el);

    const root = el.shadowRoot!;
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.ok(root.querySelector('[data-actuator-id="switch.humidifier"].is-fault'));
    assert.ok(root.querySelector('[data-actuator-id="switch.humidifier"] .ac-icon-wrap.is-fault'));
    assert.ok(root.querySelector('[data-actuator-id="switch.humidifier"] .ac-dot.is-fault'));
    assert.ok(root.querySelector(".ac-status-chip.is-fault")?.textContent?.includes("1 fault"));
    assert.equal(isFaultDevice(payload.devices[0]), false);
    assert.equal(isFaultDevice(payload.devices[1]), true);
    // Ensure zero system emojis in rendered DOM
    const renderedText = root.textContent || "";
    for (const emoji of ["⚙️", "⏸", "✋", "🛡️"]) {
      assert.ok(!renderedText.includes(emoji), `Unexpected system emoji: ${emoji}`);
    }
    assert.ok(root.querySelector('[data-actuator-id="switch.heater"] .ac-val-hint'));
    assert.ok(root.textContent!.includes("Manual hold"));
    // Differing reasons/priorities in a role group suppress shared header labels
    const group = root.querySelector('[data-role-group="circulation_fan"]')!;
    assert.ok(group.querySelector(".ac-icon-wrap.is-paused"));
    assert.equal(group.querySelector(".ac-group-reason"), null);
    assert.equal(group.querySelector(".ac-group-prio"), null);

    const wsBeforeLung = wsCalls.length;
    el.hass = {
      ...hass,
      states: {
        ...hass.states,
        "sensor.lung_status": {
          state: "active",
          last_updated: "2026-12-17T10:01:00Z",
          attributes: {},
        },
      },
    };
    await settle(el);
    assert.equal(wsCalls.length, wsBeforeLung + 1);
  });

  test("toggles and cancels pause menu, calls WS call_service fallback, and surfaces single and Resume All errors", async () => {
    const { wsCalls, flags, hass } = createWsFallbackHarness();
    const el = await mountCard(KrautControlActuatorsCard, { settle: false });
    el.setConfig({ entity: "sensor.cfg_status", show_header: false });
    el.hass = hass;
    await settle(el);

    const root = el.shadowRoot!;
    const pauseBtn = root.querySelector<HTMLButtonElement>(
      '[data-actuator-id="switch.heater"] .ac-pause-btn',
    )!;
    pauseBtn.click();
    await settle(el);
    assert.ok(root.querySelector(".ac-menu"));
    pauseBtn.click();
    await settle(el);
    assert.equal(root.querySelector(".ac-menu"), null);

    pauseBtn.click();
    await settle(el);
    root.querySelector<HTMLButtonElement>(".ac-menu-btn.is-cancel")!.click();
    await settle(el);
    assert.equal(root.querySelector(".ac-menu"), null);

    pauseBtn.click();
    await settle(el);
    const indefBtn = Array.from(root.querySelectorAll<HTMLButtonElement>(".ac-menu-btn")).find(
      (b) => b.textContent?.trim() === "Until resumed",
    )!;
    indefBtn.click();
    await settle(el);
    const callSvcMsg = wsCalls.find((m) => m.type === "call_service")!;
    assert.ok(callSvcMsg);
    assert.deepEqual(callSvcMsg.service_data, {
      actuator_entity_id: "switch.heater",
      excluded: true,
    });
    assert.deepEqual(callSvcMsg.target, { entity_id: "sensor.cfg_status" });

    flags.failSingleService = true;
    pauseBtn.click();
    await settle(el);
    assert.ok(root.querySelector(".ac-menu-label")?.textContent?.includes("Pause for:"));
    root.querySelector<HTMLButtonElement>(".ac-menu-btn")!.click();
    await settle(el);
    assert.ok(
      root
        .querySelector('.kc-alert.is-error[role="alert"]')
        ?.textContent?.includes("Exclusion failed"),
    );
    root.querySelector<HTMLButtonElement>(".kc-alert-dismiss")!.click();
    await settle(el);
    assert.equal(root.querySelector(".kc-alert.is-error"), null);
    flags.failSingleService = false;

    // Resume All partial failure: first succeeds, second throws -> sets _actionError and refreshes
    flags.failCallServiceOnId = "fan.paused_dev";
    const wsBeforePartial = wsCalls.filter(
      (m) => m.type === "kraut_control/actuator_overview",
    ).length;
    root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
    await settle(el);
    assert.ok(
      root
        .querySelector('.kc-alert.is-error[role="alert"]')
        ?.textContent?.includes("Second resume failed"),
    );
    assert.ok(
      wsCalls.filter((m) => m.type === "kraut_control/actuator_overview").length > wsBeforePartial,
    );

    // Resume All immediate failure on first device (resumed === 0)
    flags.failCallServiceOnId = "fan.hold_no_expiry";
    root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
    await settle(el);
    assert.ok(
      root
        .querySelector('.kc-alert.is-error[role="alert"]')
        ?.textContent?.includes("Second resume failed"),
    );
  });
});

describe("Lit Actuators card empty states, role groups, timers, and stale fetch guards", () => {
  const makeFaultOffGroupsPayload = (): ActuatorOverviewPayload => ({
    found: true,
    language: "en",
    status_entity_id: "sensor.p_status",
    excluded_count: 0,
    manual_hold_count: 1,
    devices: [
      {
        actuator_id: "fan.fault_1",
        name: "Fault Fan 1",
        scope: "tent",
        scope_label: "Growbox",
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        icon: "mdi:fan",
        actual_is_on: false,
        actual_label: "Unavailable",
        is_unavailable: true,
        has_command: false,
        target_turn_on: null,
        target_label: "—",
        priority: "P1",
        reason_key: "fault",
        reason_label: "Fault",
        control_state: "mode_conflict",
        control_state_label: "Mode conflict",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 10,
        power_sensor_entity_id: "sensor.led_w",
      },
      {
        actuator_id: "fan.fault_2",
        name: "Fault Fan 2",
        scope: "tent",
        scope_label: "Growbox",
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        icon: "mdi:fan",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        target_turn_on: false,
        target_label: "Off",
        priority: "P3",
        reason_key: "idle",
        reason_label: "Idle",
        control_state: "standby",
        control_state_label: "Standby",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
      {
        actuator_id: "switch.off_1",
        name: "Off Light 1",
        scope: "tent",
        scope_label: "Growbox",
        role: "grow_light",
        role_label: "Grow light",
        icon: "mdi:lightbulb",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        target_turn_on: false,
        target_label: "Off",
        priority: "P3",
        reason_key: "night",
        reason_label: "Dark period",
        control_state: "standby",
        control_state_label: "Standby",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
      {
        actuator_id: "switch.off_2",
        name: "Off Light 2",
        scope: "tent",
        scope_label: "Growbox",
        role: "grow_light",
        role_label: "Grow light",
        icon: "mdi:lightbulb",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        target_turn_on: false,
        target_label: "Off",
        priority: "P3",
        reason_key: "night",
        reason_label: "Dark period",
        control_state: "standby",
        control_state_label: "Standby",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
    ],
  });

  test("renders not-found, empty devices, and fault/off role groups", async () => {
    vi.useFakeTimers();
    try {
      let responsePayload: ActuatorOverviewPayload = {
        found: false,
        language: "en",
        devices: [],
        empty_message: "Custom empty growbox.",
      };

      const el = await mountCard(KrautControlActuatorsCard, { settle: false });
      const buildHass = (powerState: string): HomeAssistant =>
        createMockHass({
          states: {
            "sensor.p_status": { state: "optimal", attributes: {} },
            "sensor.led_w": { state: powerState, attributes: {} },
          },
          payload: () => responsePayload,
        }).hass;

      el.hass = { language: "en", states: {} } as unknown as HomeAssistant;
      el.hass = null;

      el.setConfig(undefined as unknown as Record<string, never>);
      el.hass = buildHass("10");
      await vi.advanceTimersByTimeAsync(20);
      await el.updateComplete;
      assert.ok(el.shadowRoot!.textContent!.includes("Custom empty growbox."));

      responsePayload = { found: false, language: "en", devices: [] };
      el.setConfig({ growbox: "Empty Default", show_header: true });
      await vi.advanceTimersByTimeAsync(20);
      await el.updateComplete;
      assert.ok(el.shadowRoot!.textContent!.includes("No active KrautControl growbox found."));

      responsePayload = {
        found: true,
        language: "en",
        status_entity_id: "sensor.p_status",
        devices: [],
      };
      el.setConfig({ growbox: "No Devices", show_header: true });
      await vi.advanceTimersByTimeAsync(20);
      await el.updateComplete;
      assert.ok(el.shadowRoot!.textContent!.includes("No actuators configured"));
      assert.equal(el.shadowRoot!.querySelector(".kc-card-header .kc-badge"), null);

      responsePayload = makeFaultOffGroupsPayload();
      el.setConfig({ growbox: "Fault Groups", show_header: true });
      await vi.advanceTimersByTimeAsync(20);
      await el.updateComplete;

      assert.ok(
        el.shadowRoot!.querySelector('[data-role-group="exhaust_fan"] .ac-icon-wrap.is-fault'),
      );
      assert.ok(
        el.shadowRoot!.querySelector('[data-role-group="grow_light"] .ac-icon-wrap.is-off'),
      );
      assert.ok(el.shadowRoot!.textContent!.includes("1 manual hold"));
      // Clicking Resume all when no devices are actually paused/held returns early cleanly
      el.shadowRoot!.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
      await vi.advanceTimersByTimeAsync(10);
      el.remove();
    } finally {
      vi.useRealTimers();
    }
  });

  test("debounces power-sensor updates, runs periodic 30s refresh, and clears pending timers on core change or disconnect", async () => {
    vi.useFakeTimers();
    try {
      let wsCalls = 0;
      const responsePayload = makeFaultOffGroupsPayload();
      const el = await mountCard(KrautControlActuatorsCard, { settle: false });

      const buildHass = (powerState: string): HomeAssistant =>
        createMockHass({
          states: {
            "sensor.p_status": { state: "optimal", attributes: {} },
            "sensor.led_w": { state: powerState, attributes: {} },
          },
          payload: () => {
            wsCalls += 1;
            return responsePayload;
          },
        }).hass;

      el.setConfig({ show_header: true });
      el.hass = buildHass("10");
      await vi.advanceTimersByTimeAsync(20);
      await el.updateComplete;

      // Power-sensor leading refresh followed by throttled trailing debounce within 2500ms
      const beforePower = wsCalls;
      el.hass = buildHass("50");
      await vi.advanceTimersByTimeAsync(10);
      assert.equal(wsCalls, beforePower + 1);

      // Second & third power jumps within 2500ms are coalesced into a single debounced refresh
      el.hass = buildHass("80");
      el.hass = buildHass("95");
      await vi.advanceTimersByTimeAsync(100);
      assert.equal(wsCalls, beforePower + 1);
      await vi.advanceTimersByTimeAsync(2500);
      assert.equal(wsCalls, beforePower + 2);

      // Periodic 30s refresh fires when not push-subscribed
      const beforePeriodic = wsCalls;
      await vi.advanceTimersByTimeAsync(30000);
      assert.equal(wsCalls, beforePeriodic + 1);

      // Core state change cancels a pending power debounce timer and refreshes immediately
      const beforeCoreCancel = wsCalls;
      el.hass = buildHass("105");
      await vi.advanceTimersByTimeAsync(10);
      el.hass = buildHass("110"); // schedules debounce timer within 2500ms
      el.hass = {
        ...buildHass("110"),
        states: {
          "sensor.p_status": { state: "warning", attributes: {} },
          "sensor.led_w": { state: "110", attributes: {} },
        },
      };
      await vi.advanceTimersByTimeAsync(10);
      assert.equal(wsCalls, beforeCoreCancel + 2);

      // Schedule another power debounce and disconnect before it fires -> timer cleared cleanly
      el.hass = buildHass("120");
      el.hass = buildHass("140");
      el.remove();
    } finally {
      vi.useRealTimers();
    }
  });

  test("ignores stale resolved and rejected fetch responses after config changes", async () => {
    vi.useFakeTimers();
    try {
      let resolveFirst!: (val: unknown) => void;
      let rejectSecond!: (err: unknown) => void;
      let callNum = 0;
      const el2 = await mountCard(KrautControlActuatorsCard, {
        hass: {
          language: "en",
          states: {},
          callWS: <T>(): Promise<T> => {
            callNum += 1;
            if (callNum === 1) {
              return new Promise<T>((resolve) => {
                resolveFirst = resolve as (val: unknown) => void;
              });
            }
            if (callNum === 2) {
              return new Promise<T>((_resolve, reject) => {
                rejectSecond = reject;
              });
            }
            return Promise.resolve({
              found: true,
              language: "en",
              devices: [],
            } as T);
          },
        },
        settle: false,
      });
      el2.setConfig({ growbox: "B" });
      await el2.updateComplete;
      assert.ok(el2.shadowRoot!.querySelector('.kc-skeleton[aria-busy="true"]'));
      el2.setConfig({ growbox: "C" });
      resolveFirst({ found: false, language: "en", empty_message: "STALE" });
      rejectSecond(new Error("STALE ERR"));
      await vi.advanceTimersByTimeAsync(20);
      await el2.updateComplete;
      assert.ok(el2.shadowRoot!.textContent!.includes("No actuators configured"));
      el2.remove();
    } finally {
      vi.useRealTimers();
    }
  });
});

test("Lit Actuators card awaits push refresh, reconciles/escapes menu, locks resume-all, and tears down on null hass", async () => {
  let pushCb: ((payload: unknown) => void) | null = null;
  let unsubCalls = 0;
  let resolveSvc!: () => void;
  let svcCalls = 0;
  let wsRefreshCalls = 0;

  const makeDev = (excluded: boolean) => ({
    actuator_id: "fan.exh",
    name: "Exhaust",
    scope: "tent" as const,
    scope_label: "Growbox",
    role: "exhaust_fan",
    role_label: "Exhaust fan",
    icon: "mdi:fan",
    actual_is_on: true,
    actual_label: "40%",
    is_unavailable: false,
    has_command: true,
    is_converged: true,
    target_turn_on: true,
    target_label: "40%",
    priority: "P3",
    reason_key: "vpd",
    reason_label: "VPD",
    control_state: (excluded ? "excluded" : "active") as "excluded" | "active",
    control_state_label: excluded ? "Paused" : "Autopilot",
    excluded,
    excluded_until: excluded ? "2026-12-31T14:00:00Z" : null,
    manual_hold_until: null,
    power_w: 15,
  });

  const pausedPayload: ActuatorOverviewPayload = {
    found: true,
    language: "de",
    status_entity_id: "sensor.st",
    excluded_count: 1,
    manual_hold_count: 0,
    devices: [makeDev(true)],
  };

  const el = await mountCard(KrautControlActuatorsCard, { config: { language: "de" } });
  assert.ok(el.shadowRoot!.textContent!.includes("Warten auf KrautControl"));

  el.hass = {
    language: "de",
    states: {},
    connection: {
      subscribeMessage: async (cb) => {
        pushCb = cb as (payload: unknown) => void;
        pushCb(pausedPayload);
        return () => {
          unsubCalls += 1;
        };
      },
    },
    callWS: async <T>(): Promise<T> => {
      wsRefreshCalls += 1;
      return pausedPayload as T;
    },
    callService: () => {
      svcCalls += 1;
      return new Promise<void>((r) => {
        resolveSvc = r;
      });
    },
  };
  await settle(el);

  const root = el.shadowRoot!;
  // Semantics: no invalid role="row" on table head, no <div> inside <button class="ac-ident">
  assert.equal(root.querySelector(".ac-table-head")?.getAttribute("role"), null);
  assert.equal(root.querySelector(".ac-ident div"), null);

  root.querySelector<HTMLButtonElement>(".ac-extend-btn")!.click();
  await settle(el);
  assert.ok(root.querySelector('.ac-menu[data-menu-mode="extend"]'));
  root
    .querySelector<HTMLElement>('[data-actuator-id="fan.exh"]')!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".ac-menu"), null);

  // Document-level Escape also closes the duration menu cleanly
  root.querySelector<HTMLButtonElement>(".ac-extend-btn")!.click();
  await settle(el);
  assert.ok(root.querySelector('.ac-menu[data-menu-mode="extend"]'));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".ac-menu"), null);

  // Open Extend menu -> remote push resumes device -> menu reconciles & closes automatically
  root.querySelector<HTMLButtonElement>(".ac-extend-btn")!.click();
  await settle(el);
  assert.ok(root.querySelector(".ac-menu"));
  pushCb!({ ...pausedPayload, excluded_count: 0, devices: [makeDev(false)] });
  await settle(el);
  assert.equal(root.querySelector(".ac-menu"), null);

  // Busy lock & disabled Resume-all persist while service call is in flight (no redundant callWS when subscribed)
  pushCb!(pausedPayload);
  await settle(el);
  root.querySelector<HTMLButtonElement>(".ac-resume-btn")!.click();
  await settle(el);
  assert.equal(svcCalls, 1);
  assert.equal(root.querySelector<HTMLButtonElement>(".ac-resume-btn")!.disabled, true);
  assert.equal(root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.disabled, true);

  resolveSvc();
  await settle(el);
  assert.equal(wsRefreshCalls, 0);
  pushCb!({ ...pausedPayload, excluded_count: 0, devices: [makeDev(false)] });
  await settle(el);
  assert.ok(root.querySelector(".ac-pause-btn"));

  assert.equal(unsubCalls, 0);
  el.hass = null;
  assert.equal(unsubCalls, 1);
});

test("Lit Actuators card shows plural German fault chip without Resume all when only faults exist", async () => {
  const makeFault = (id: string, name: string) => ({
    actuator_id: id,
    name,
    scope: "tent" as const,
    scope_label: "Growbox",
    role: "exhaust_fan",
    role_label: "Abluft",
    icon: "mdi:fan",
    actual_is_on: false,
    actual_label: "Nicht verfügbar",
    is_unavailable: true,
    has_command: false,
    target_turn_on: null,
    target_label: "—",
    priority: "P0",
    reason_key: "actuator_unavailable",
    reason_label: "verknüpfter Aktor nicht verfügbar",
    control_state: "unavailable" as const,
    control_state_label: "Nicht verfügbar",
    excluded: false,
    excluded_until: null,
    manual_hold_until: null,
    power_w: null,
  });

  const el = await mountCard(KrautControlActuatorsCard, {
    config: { language: "de", show_header: false },
    hass: createMockHass({
      language: "de",
      payload: {
        found: true,
        language: "de",
        status_entity_id: "sensor.st",
        excluded_count: 0,
        manual_hold_count: 0,
        devices: [makeFault("fan.a", "Abluft 1"), makeFault("fan.b", "Abluft 2")],
      },
    }).hass,
  });
  const root = el.shadowRoot!;
  assert.ok(root.querySelector(".ac-status-chip.is-fault")?.textContent?.includes("2 Störungen"));
  assert.equal(root.querySelector(".ac-resume-all-btn"), null);
  assert.equal(root.querySelector(".ac-safety-note"), null);
});

test("Lit Actuators card renders interactive and static limit chips with warning escalation and setting more-info", async () => {
  const moreInfoIds: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = await mountCard(KrautControlActuatorsCard, { settle: false });
  try {
    el.setConfig({ language: "en", show_header: false });
    el.hass = createMockHass({
      payload: {
        found: true,
        language: "en",
        status_entity_id: "sensor.st",
        excluded_count: 0,
        manual_hold_count: 0,
        devices: [
          {
            actuator_id: "fan.exh",
            name: "Exhaust Fan",
            scope: "tent",
            scope_label: "Growbox",
            role: "exhaust_fan",
            role_label: "Exhaust fan",
            icon: "mdi:fan",
            actual_is_on: true,
            actual_label: "60%",
            is_unavailable: false,
            has_command: true,
            is_converged: true,
            target_turn_on: true,
            target_label: "60%",
            priority: "P1",
            reason_key: "mold_guard_purge",
            reason_label: "mold & dew-point guard purge",
            control_state: "active",
            control_state_label: "Autopilot",
            excluded: false,
            excluded_until: null,
            manual_hold_until: null,
            power_w: 18,
            limit: {
              kind: "user_max",
              unconstrained_pct: 100,
              applied_pct: 60,
              safety_purge_capped: true,
              relevant: true,
              setting_entity_id: "number.tent_maximum_exhaust_speed",
            },
          },
          {
            actuator_id: "fan.circ",
            name: "Circulation Fan",
            scope: "tent",
            scope_label: "Growbox",
            role: "circulation_fan",
            role_label: "Circulation fan",
            icon: "mdi:weather-windy",
            actual_is_on: true,
            actual_label: "25%",
            is_unavailable: false,
            has_command: true,
            is_converged: true,
            target_turn_on: true,
            target_label: "25%",
            priority: "P3",
            reason_key: "drying_gentle_anti_case_hardening",
            reason_label: "gentle drying circulation",
            control_state: "active",
            control_state_label: "Autopilot",
            excluded: false,
            excluded_until: null,
            manual_hold_until: null,
            power_w: 5,
            limit: {
              kind: "drying_cap",
              unconstrained_pct: 75,
              applied_pct: 25,
              safety_purge_capped: false,
              relevant: false,
              setting_entity_id: null,
            },
          },
        ],
      },
    }).hass;
    await settle(el);
    const root = el.shadowRoot!;
    const warnWrap = root.querySelector('[data-limit-kind="user_max"][data-limit-warning="true"]');
    assert.ok(warnWrap);
    const settingBtn = warnWrap.querySelector<HTMLButtonElement>("button.ac-limit-chip.is-warning");
    assert.ok(settingBtn);
    assert.ok(settingBtn.textContent?.includes("Limited: max 60%"));
    assert.ok(warnWrap.querySelector("kc-tooltip"));
    settingBtn.click();
    assert.equal(moreInfoIds.at(-1), "number.tent_maximum_exhaust_speed");

    const staticWrap = root.querySelector(
      '[data-limit-kind="drying_cap"][data-limit-warning="false"]',
    );
    assert.ok(staticWrap);
    assert.equal(staticWrap.querySelector("button"), null);
    assert.ok(
      staticWrap.querySelector("span.ac-limit-chip")?.textContent?.includes("Limited: drying 25%"),
    );
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
  }
});

test("Lit Actuators card renders capacity chips for at_capacity and idle_overshoot without duplicating user_limited", async () => {
  const el = await mountCard(KrautControlActuatorsCard, {
    config: { language: "en", show_header: false },
    settle: false,
  });
  el.hass = createMockHass({
    payload: {
      found: true,
      language: "en",
      status_entity_id: "sensor.st",
      excluded_count: 0,
      manual_hold_count: 0,
      devices: [
        {
          actuator_id: "switch.dehum",
          name: "Dehumidifier",
          scope: "tent",
          scope_label: "Growbox",
          role: "dehumidifier",
          role_label: "Dehumidifier",
          icon: "mdi:air-humidifier-off",
          actual_is_on: true,
          actual_label: "On",
          is_unavailable: false,
          has_command: true,
          is_converged: true,
          target_turn_on: true,
          target_label: "On",
          priority: "P3",
          reason_key: "dehumidifying",
          reason_label: "Dehumidifying",
          control_state: "active",
          control_state_label: "Autopilot",
          excluded: false,
          excluded_until: null,
          manual_hold_until: null,
          power_w: 220,
          capacity_state: "at_capacity",
        },
        {
          actuator_id: "switch.heater",
          name: "Heater",
          scope: "tent",
          scope_label: "Growbox",
          role: "heater",
          role_label: "Heater",
          icon: "mdi:radiator",
          actual_is_on: true,
          actual_label: "On",
          is_unavailable: false,
          has_command: true,
          is_converged: true,
          target_turn_on: true,
          target_label: "On",
          priority: "P3",
          reason_key: "min_on_cycle_guard",
          reason_label: "Minimum on-time cycle guard",
          control_state: "active",
          control_state_label: "Autopilot",
          excluded: false,
          excluded_until: null,
          manual_hold_until: null,
          power_w: 500,
          capacity_state: "idle_overshoot",
        },
        {
          actuator_id: "fan.exh",
          name: "Exhaust",
          scope: "tent",
          scope_label: "Growbox",
          role: "exhaust_fan",
          role_label: "Exhaust fan",
          icon: "mdi:fan",
          actual_is_on: true,
          actual_label: "60%",
          is_unavailable: false,
          has_command: true,
          is_converged: true,
          target_turn_on: true,
          target_label: "60%",
          priority: "P3",
          reason_key: "passive_exhaust_cooling",
          reason_label: "Passive cooling",
          control_state: "active",
          control_state_label: "Autopilot",
          excluded: false,
          excluded_until: null,
          manual_hold_until: null,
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
        },
      ],
    },
  }).hass;
  await settle(el);
  const root = el.shadowRoot!;
  const capWarn = root.querySelector('.ac-capacity-wrap[data-capacity-state="at_capacity"]');
  assert.ok(capWarn);
  assert.ok(
    capWarn.querySelector(".ac-limit-chip.is-warning")?.textContent?.includes("At capacity"),
  );
  assert.ok(capWarn.querySelector("kc-tooltip"));

  const capOver = root.querySelector('.ac-capacity-wrap[data-capacity-state="idle_overshoot"]');
  assert.ok(capOver);
  assert.ok(
    capOver.querySelector(".ac-limit-chip")?.textContent?.includes("Short-cycling / oversized"),
  );

  // user_limited renders only its limit chip, never a duplicate capacity chip
  const exhRow = root.querySelector('[data-actuator-id="fan.exh"]')!;
  assert.ok(exhRow.querySelector('[data-limit-kind="user_max"]'));
  assert.equal(exhRow.querySelector(".ac-capacity-wrap"), null);
});

test("Lit Actuators card renders tent Climate Sensors section with placement badges and more-info", async () => {
  const el = await mountCard(KrautControlActuatorsCard, { settle: false });
  const moreInfoIds: string[] = [];
  const onMoreInfo = (ev: Event) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoIds.push(detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);
  try {
    el.setConfig({ language: "en", show_header: false });
    const sensorStates = {
      "sensor.canopy_t": { state: "24.8" },
      "sensor.shelf_t": { state: "unavailable" },
    };
    const twoSensorsPayload = {
      found: true,
      language: "en",
      status_entity_id: "sensor.st",
      excluded_count: 0,
      manual_hold_count: 0,
      devices: [],
      sensors: [
        {
          entity_id: "sensor.canopy_t",
          name: "Canopy Temp",
          metric: "temp",
          placement: "canopy",
          placement_label: "Canopy",
          is_control: true,
          value_label: "24.8 °C",
          is_unavailable: false,
          is_stale: false,
        },
        {
          entity_id: "sensor.shelf_t",
          name: "Shelf Monitor",
          metric: "temp",
          placement: "monitor_only",
          placement_label: "Monitor only",
          is_control: false,
          value_label: "Unavailable",
          is_unavailable: true,
          is_stale: false,
        },
      ],
    };
    el.hass = createMockHass({ states: sensorStates, payload: twoSensorsPayload }).hass;
    await settle(el);
    const root = el.shadowRoot!;
    // Sensor-only tents render Climate Sensors directly with explicit .is-sensors-only spacing
    assert.equal(root.querySelector(".kc-empty-state"), null);
    const sensorSec = root.querySelector(
      '.ac-sensors-section.is-sensors-only[data-scope="sensors"]',
    );
    assert.ok(sensorSec);
    assert.equal(el.getCardSize(), 3);
    const rows = sensorSec.querySelectorAll(".ac-sensor-row");
    assert.equal(rows.length, 2);

    // Sensor-only tent in Standby still keeps .is-sensors-only when .ac-tier1 precedes it
    el.hass = createMockHass({
      states: sensorStates,
      payload: {
        ...twoSensorsPayload,
        growbox: "Monitor Tent",
        operating_mode: "standby",
        sensors: [twoSensorsPayload.sensors[0]],
      },
    }).hass;
    el.setConfig({ growbox: "Monitor Tent", show_header: true });
    await settle(el);
    assert.ok(root.querySelector(".ac-tier1"));
    assert.ok(root.querySelector(".ac-sensors-section.is-sensors-only"));
    assert.equal(root.querySelector(".kc-empty-state"), null);

    // Re-set original two-sensor payload for downstream interaction assertions below
    el.hass = createMockHass({
      states: sensorStates,
      payload: { ...twoSensorsPayload, growbox: "Multi-Probe Tent" },
    }).hass;
    el.setConfig({ growbox: "Multi-Probe Tent", show_header: false });
    await settle(el);
    const sensorSecAfter = root.querySelector(
      '.ac-sensors-section.is-sensors-only[data-scope="sensors"]',
    )!;

    const canopyRow = sensorSecAfter.querySelector('[data-sensor-id="sensor.canopy_t"]')!;
    assert.equal(canopyRow.getAttribute("data-placement"), "canopy");
    assert.ok(
      canopyRow.querySelector(".ac-placement-chip.is-canopy")?.textContent?.includes("Canopy"),
    );
    assert.ok(canopyRow.querySelector(".ac-sensor-val")?.textContent?.includes("24.8 °C"));

    const monRow = sensorSecAfter.querySelector('[data-sensor-id="sensor.shelf_t"]')!;
    assert.ok(monRow.classList.contains("is-monitor"));
    assert.ok(monRow.querySelector(".ac-sensor-ui-note")?.textContent?.includes("Non-control"));
    assert.ok(monRow.querySelector(".ac-sensor-val.is-fault"));

    const nameBtn = canopyRow.querySelector<HTMLButtonElement>(".ac-name-btn")!;
    assert.ok(nameBtn.querySelector(".kc-drill-icon"));
    nameBtn.click();
    assert.equal(moreInfoIds.at(-1), "sensor.canopy_t");
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
  }
});

test("Lit Actuators card applies serverNowMs clock skew, localizes DE watts, and preserves loaded devices on transient refresh error", async () => {
  vi.useFakeTimers();
  // Client clock is 20 minutes ahead of server clock
  vi.setSystemTime(Date.parse("2026-06-15T12:20:00Z"));
  let failNext = false;

  const payload = {
    found: true,
    language: "de",
    growbox: "Zelt 1",
    status_entity_id: "sensor.zelt_status",
    server_now_utc: "2026-06-15T12:00:00Z",
    excluded_count: 1,
    manual_hold_count: 0,
    devices: [
      {
        actuator_id: "fan.abluft",
        name: "Abluft",
        scope: "tent",
        scope_label: "Growbox",
        role: "exhaust_fan",
        role_label: "Abluft",
        icon: "mdi:fan",
        actual_is_on: true,
        actual_label: "40 %",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_label: "40 %",
        priority: "P3",
        reason_key: "paused",
        reason_label: "Pausiert",
        control_state: "excluded",
        control_state_label: "Pausiert",
        excluded: true,
        // Expires at 12:15 UTC: server-adjusted remaining is 15 Min. (not expired!)
        excluded_until: "2026-06-15T12:15:00Z",
        manual_hold_until: null,
        power_w: 12.4,
      },
    ],
  };

  const el = await mountCard(KrautControlActuatorsCard, { settle: false });
  try {
    el.setConfig({ language: "de", show_header: true });
    el.hass = createMockHass({
      language: "de",
      states: { "sensor.zelt_status": { state: "paused_maintenance", last_updated: "t1" } },
      callWS: () => {
        if (failNext) throw new Error("backend hiccup");
        return payload;
      },
    }).hass;
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const root = el.shadowRoot!;
    // Server-skew-adjusted countdown shows 15 Min. and wattage uses German decimal comma
    assert.ok(root.textContent?.includes("15\u00a0Min."));
    assert.ok(root.textContent?.includes("12,4 W"));

    // Transient refresh failure preserves device rows and renders inline retry banner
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

    assert.ok(root.querySelector(".ac-refresh-error")?.textContent?.includes("backend hiccup"));
    assert.ok(root.querySelector('[data-actuator-id="fan.abluft"]'));

    // Retry button clears inline error
    failNext = false;
    root.querySelector<HTMLButtonElement>(".ac-refresh-error .kc-retry-btn")!.click();
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.equal(root.querySelector(".ac-refresh-error"), null);
  } finally {
    vi.useRealTimers();
  }
});

describe("Lit Actuators card dual-role entities, timer expiry, and advisor/standby modes", () => {
  const makeDualRolePayload = (): ActuatorOverviewPayload => ({
    found: true,
    language: "en",
    growbox: "Dual Tent",
    operating_mode: "advisor",
    status_entity_id: "sensor.dual_status",
    server_now_utc: "2026-06-15T12:00:00Z",
    excluded_count: 1,
    manual_hold_count: 2,
    devices: [
      {
        actuator_id: "climate.tent_ac",
        entity_id: "climate.tent_ac",
        name: "Tent Split (Heat)",
        scope: "tent",
        scope_label: "Growbox",
        role: "heater",
        role_label: "Heater",
        icon: "mdi:radiator",
        actual_is_on: true,
        actual_label: "21 °C",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
        target_label: "24 °C",
        priority: "P3",
        reason_key: "heat_demand",
        reason_label: "Heating demand",
        control_state: "excluded",
        control_state_label: "Paused",
        excluded: true,
        // Timed pause that is about to expire at 12:00:10Z
        excluded_until: "2026-06-15T12:00:10Z",
        manual_hold_until: null,
        power_w: 450,
      },
      {
        actuator_id: "cooler:climate.tent_ac",
        entity_id: "climate.tent_ac",
        name: "Tent Split (Cool)",
        scope: "tent",
        scope_label: "Growbox",
        role: "cooler",
        role_label: "Cooler",
        icon: "mdi:snowflake",
        actual_is_on: false,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
        target_label: "22 °C",
        priority: "P3",
        reason_key: "cool_demand",
        reason_label: "Cooling demand",
        control_state: "excluded",
        control_state_label: "Paused",
        excluded: true,
        excluded_until: "2026-06-15T12:00:10Z",
        manual_hold_until: null,
        power_w: null,
      },
      {
        actuator_id: "fan.adv",
        entity_id: "fan.adv",
        name: "Advisor Fan",
        scope: "tent",
        scope_label: "Growbox",
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        icon: "mdi:fan",
        actual_is_on: true,
        actual_label: "20%",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
        target_label: "65%",
        priority: "P2",
        reason_key: "vpd_high",
        reason_label: "High VPD",
        control_state: "advisor",
        control_state_label: "Advisor",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 12,
        limit: {
          kind: "future_unknown_kind" as never,
          unconstrained_pct: 80,
          applied_pct: 65,
          safety_purge_capped: false,
          setting_entity_id: null,
        },
      },
      {
        actuator_id: "switch.fault_and_paused",
        entity_id: "switch.fault_and_paused",
        name: "Offline Paused Plug",
        scope: "tent",
        scope_label: "Growbox",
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
        manual_hold_until: null,
        power_w: null,
      },
    ],
    sensors: [
      {
        entity_id: "sensor.t1",
        name: "Canopy Temp",
        metric: "temp",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value_label: "24.2 °C",
        is_unavailable: false,
        is_stale: false,
      },
      {
        entity_id: "sensor.h1",
        name: "Canopy RH",
        metric: "rh",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value_label: "55%",
        is_unavailable: false,
        is_stale: false,
      },
    ],
  });

  test("renders advisor mode, unknown limit fallback, fault-over-excluded precedence, and strips role prefixes on actions", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    const serviceCalls: Array<Record<string, unknown>> = [];
    const moreInfoIds: string[] = [];
    const dualPayload = makeDualRolePayload();

    const onMoreInfo = (ev: Event): void => {
      moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
    };
    window.addEventListener("hass-more-info", onMoreInfo);

    const el = await mountCard(KrautControlActuatorsCard, { settle: false });
    try {
      el.setConfig({ growbox: "Dual Tent", language: "en" });
      el.hass = createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            (cb as (payload: unknown) => void)(dualPayload);
            return () => {};
          },
        },
        callWS: () => dualPayload,
        callService: async (_d, _s, data) => {
          serviceCalls.push(data ?? {});
        },
      }).hass;
      await vi.advanceTimersByTimeAsync(10);
      await el.updateComplete;

      const root = el.shadowRoot!;
      // Advisor mode chip & plural EN manual holds & advisory divergence pill
      assert.ok(root.querySelector('.ac-status-chip.is-mode[data-operating-mode="advisor"]'));
      assert.ok(root.textContent?.includes("Advisor mode · recommendations only"));
      assert.ok(root.textContent?.includes("2 manual holds"));
      const advPair = root.querySelector<HTMLElement>(
        '[data-actuator-id="fan.adv"] .ac-status-pair',
      );
      assert.equal(advPair?.dataset.divergence, "advisory");
      assert.equal(advPair?.querySelector(".ac-arrow")?.getAttribute("aria-hidden"), "true");
      assert.equal(advPair?.querySelector(".ac-arrow")?.getAttribute("role"), null);
      // Unknown limit.kind falls back cleanly without crashing render
      assert.ok(root.querySelector('[data-actuator-id="fan.adv"] .ac-limit-chip'));
      // Fault takes precedence over excluded on row tint
      const faultPausedRow = root.querySelector('[data-actuator-id="switch.fault_and_paused"]')!;
      assert.ok(faultPausedRow.classList.contains("is-fault"));
      assert.equal(faultPausedRow.classList.contains("is-excluded"), false);
      // getCardSize accounts for sensors too
      assert.ok(el.getCardSize() >= 5);

      // Dual-role row opens stripped entity_id in more-info
      root
        .querySelector<HTMLButtonElement>('[data-actuator-id="cooler:climate.tent_ac"] .ac-ident')!
        .click();
      assert.equal(moreInfoIds.at(-1), "climate.tent_ac");

      // Clicking Resume on role-prefixed row sends stripped entity_id to service
      root
        .querySelector<HTMLButtonElement>(
          '[data-actuator-id="cooler:climate.tent_ac"] .ac-resume-btn',
        )!
        .click();
      await vi.advanceTimersByTimeAsync(10);
      assert.equal(serviceCalls.length, 1);
      assert.equal(serviceCalls[0].actuator_entity_id, "climate.tent_ac");

      // Resume all deduplicates climate.tent_ac + cooler:climate.tent_ac into one call
      serviceCalls.length = 0;
      root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
      await vi.advanceTimersByTimeAsync(10);
      assert.deepEqual(
        serviceCalls.map((c) => c.actuator_entity_id),
        ["climate.tent_ac", "switch.fault_and_paused"],
      );
    } finally {
      window.removeEventListener("hass-more-info", onMoreInfo);
      vi.useRealTimers();
    }
  });

  test("keeps expired pause pill honest, triggers boundary refresh, disables standby controls, and resets menu on config change", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-06-15T12:00:00Z"));
    let wsCalls = 0;
    let pushCb: ((payload: unknown) => void) | null = null;
    const dualPayload = makeDualRolePayload();

    const el = await mountCard(KrautControlActuatorsCard, { settle: false });
    try {
      el.setConfig({ growbox: "Dual Tent", language: "en" });
      el.hass = createMockHass({
        subscribe: {
          subscribeMessage: async (cb) => {
            pushCb = cb as (payload: unknown) => void;
            pushCb(dualPayload);
            return () => {};
          },
        },
        callWS: () => {
          wsCalls += 1;
          return dualPayload;
        },
      }).hass;
      await vi.advanceTimersByTimeAsync(10);
      await el.updateComplete;

      const root = el.shadowRoot!;
      // Advance 30s past excluded_until (12:00:10Z): stays "Paused · < 1 min" (never "Paused · Manual")
      // and triggers a single subscribed boundary refresh
      const wsBeforeExpiry = wsCalls;
      await vi.advanceTimersByTimeAsync(30_000);
      await el.updateComplete;
      const coolPillText =
        root.querySelector('[data-actuator-id="cooler:climate.tent_ac"] .ac-ctrl-pill')
          ?.textContent || "";
      assert.ok(coolPillText.includes("< 1 min"));
      assert.equal(coolPillText.includes("Manual"), false);
      assert.equal(wsCalls, wsBeforeExpiry + 1);

      // Standby mode without status_entity_id disables controls cleanly
      pushCb!({
        ...dualPayload,
        operating_mode: "standby",
        status_entity_id: null,
        excluded_count: 1,
        manual_hold_count: 0,
      });
      await el.updateComplete;
      assert.ok(root.querySelector('.ac-status-chip.is-mode[data-operating-mode="standby"]'));
      assert.equal(root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.disabled, true);
      assert.equal(
        root.querySelector<HTMLButtonElement>('[data-actuator-id="fan.adv"] .ac-pause-btn')!
          .disabled,
        true,
      );

      // setConfig target change clears stale _actionError and closes open duration menu
      pushCb!({ ...dualPayload, status_entity_id: "sensor.dual_status" });
      await el.updateComplete;
      root.querySelector<HTMLButtonElement>('[data-actuator-id="fan.adv"] .ac-pause-btn')!.click();
      await el.updateComplete;
      assert.ok(root.querySelector(".ac-menu"));
      el.setConfig({ growbox: "Other Tent", language: "en" });
      await el.updateComplete;
      assert.equal(root.querySelector(".ac-menu"), null);
    } finally {
      vi.useRealTimers();
    }
  });
});

test("Lit Actuators card prevents power-throttle error loops and quantizes fallback climate sensor watch", async () => {
  vi.useFakeTimers();
  let wsCalls = 0;
  let failWs = false;

  const payload: ActuatorOverviewPayload = {
    found: true,
    language: "de",
    status_entity_id: "sensor.st",
    excluded_count: 0,
    manual_hold_count: 0,
    devices: [
      {
        actuator_id: "light.led",
        entity_id: "light.led",
        name: "LED",
        scope: "tent",
        scope_label: "Growbox",
        role: "grow_light",
        role_label: "Grow-LED",
        icon: "mdi:white-balance-sunny",
        actual_is_on: true,
        actual_label: "100 %",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_label: "100 %",
        priority: "P3",
        reason_key: "photoperiod_day",
        reason_label: "Tagphase",
        control_state: "active",
        control_state_label: "Autopilot",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 100,
        power_sensor_entity_id: "sensor.led_w",
      },
    ],
    sensors: [
      {
        entity_id: "sensor.canopy_t",
        name: "Canopy Temp",
        metric: "temp",
        placement: "canopy",
        placement_label: "Blätterdach",
        is_control: true,
        value_label: "24,2 °C",
        is_unavailable: false,
        is_stale: false,
      },
    ],
  };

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

  const el = await mountCard(KrautControlActuatorsCard, { settle: false });
  try {
    el.setConfig({ growbox: "Tent", language: "de" });
    el.hass = buildHass("100", "24.21");
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.equal(wsCalls, 1);

    // German duration menu uses consistent "2 Std." / "24 Std." units with NBSP
    el.shadowRoot!.querySelector<HTMLButtonElement>(".ac-pause-btn")!.click();
    await el.updateComplete;
    const menuText = el.shadowRoot!.querySelector(".ac-menu")?.textContent || "";
    assert.ok(menuText.includes("2\u00a0Std."));
    assert.ok(menuText.includes("24\u00a0Std."));

    // Sub-0.1°C sensor jitter (24.21 -> 24.24) does not trigger fallback WS refetch
    el.hass = buildHass("100", "24.24");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 1);

    // Leading-edge power change succeeds, then trailing debounced power change fails
    el.hass = buildHass("120", "24.24");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 2);

    failWs = true;
    el.hass = buildHass("150", "24.24");
    await vi.advanceTimersByTimeAsync(2500);
    assert.equal(wsCalls, 3);

    // Unrelated hass ticks and power jitter during retry cooldown do NOT spin refresh loops
    el.hass = buildHass("150", "24.24", "1");
    el.hass = buildHass("150", "24.24", "2");
    el.hass = buildHass("180", "24.24", "3");
    await vi.advanceTimersByTimeAsync(3000);
    assert.equal(wsCalls, 3);
  } finally {
    vi.useRealTimers();
  }
});

test("Lit Actuators card suppresses detached async mutations/toasts and keeps Tier-1 live region persistently mounted", async () => {
  const notifications: string[] = [];
  const onNotif = (ev: Event): void => {
    notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onNotif);

  let wsCalls = 0;
  const serviceCalls: Array<Record<string, unknown>> = [];
  let resolveSvc!: () => void;
  let rejectSvc!: (err: Error) => void;

  const makeDev = (id: string, excluded: boolean) => ({
    actuator_id: id,
    entity_id: id,
    name: id,
    scope: "tent" as const,
    scope_label: "Growbox",
    role: "circulation_fan",
    role_label: "Circulation fan",
    icon: "mdi:fan",
    actual_is_on: !excluded,
    actual_label: excluded ? "Off" : "On",
    is_unavailable: false,
    has_command: true,
    is_converged: true,
    target_turn_on: true,
    target_label: "On",
    priority: "P3",
    reason_key: "airflow",
    reason_label: "Airflow",
    control_state: (excluded ? "excluded" : "active") as "excluded" | "active",
    control_state_label: excluded ? "Paused" : "Autopilot",
    excluded,
    excluded_until: excluded ? "2026-12-31T14:00:00Z" : null,
    manual_hold_until: null,
    power_w: null,
  });

  let activePayload: ActuatorOverviewPayload = {
    found: true,
    language: "en",
    status_entity_id: "sensor.det_st",
    excluded_count: 0,
    manual_hold_count: 0,
    devices: [makeDev("fan.one", false)],
  };

  const buildHass = (): HomeAssistant =>
    createMockHass({
      callWS: () => {
        wsCalls += 1;
        return activePayload;
      },
      callService: (_d, _s, data) => {
        serviceCalls.push(data ?? {});
        return new Promise<void>((res, rej) => {
          resolveSvc = res;
          rejectSvc = rej;
        });
      },
    }).hass;

  const el = await mountCard(KrautControlActuatorsCard, {
    config: { growbox: "Detach Tent", language: "en" },
    hass: buildHass(),
  });
  try {
    const root = el.shadowRoot!;
    // Healthy state still mounts persistent empty live region without .ac-tier1
    const liveRegion = root.querySelector(".kc-live-region");
    assert.ok(liveRegion);
    assert.equal(liveRegion.getAttribute("role"), "status");
    assert.equal(liveRegion.getAttribute("aria-live"), "polite");
    assert.equal(liveRegion.classList.contains("is-empty"), true);
    assert.equal(root.querySelector(".ac-tier1"), null);

    // Switch to two paused devices -> live region becomes active without duplicate nested role
    activePayload = {
      ...activePayload,
      excluded_count: 2,
      devices: [makeDev("fan.one", true), makeDev("fan.two", true)],
    };
    el.setConfig({ growbox: "Detach Tent 2", language: "en" });
    await settle(el);
    assert.equal(root.querySelector(".kc-live-region")?.classList.contains("is-empty"), false);
    assert.equal(root.querySelector(".ac-tier1")?.getAttribute("role"), null);
    assert.equal(root.querySelector(".ac-tier1")?.getAttribute("aria-live"), null);

    // 1) Detach mid-_setExclusion (extend +30 min): resolving suppresses toast & fallback refresh
    const wsBeforeExtend = wsCalls;
    root.querySelector<HTMLButtonElement>('[data-actuator-id="fan.one"] .ac-extend-btn')!.click();
    await settle(el);
    const plus30 = Array.from(root.querySelectorAll<HTMLButtonElement>(".ac-menu-btn")).find(
      (b) => b.textContent?.trim() === "+30 min",
    )!;
    plus30.click();
    await settle(el);
    el.remove();
    resolveSvc();
    await settle(el);
    assert.equal(notifications.length, 0);
    assert.equal(wsCalls, wsBeforeExtend);

    // Reconnect clears stale busy state cleanly; rejecting while detached sets no _actionError
    document.body.appendChild(el);
    await settle(el);
    root.querySelector<HTMLButtonElement>('[data-actuator-id="fan.one"] .ac-resume-btn')!.click();
    await settle(el);
    el.remove();
    rejectSvc(new Error("detached exclusion error"));
    await settle(el);
    assert.equal(root.querySelector(".ac-action-alert"), null);

    // 2) Detach mid-_resumeAllInScope: stops loop before 2nd device, suppresses toast & error
    document.body.appendChild(el);
    await settle(el);
    serviceCalls.length = 0;
    const wsBeforeResumeAll = wsCalls;
    root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    el.remove();
    resolveSvc();
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    assert.equal(notifications.length, 0);
    assert.equal(wsCalls, wsBeforeResumeAll);

    // Rejecting first device in _resumeAllInScope while detached also halts loop & suppresses error
    document.body.appendChild(el);
    await settle(el);
    serviceCalls.length = 0;
    root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    el.remove();
    rejectSvc(new Error("detached resume-all error"));
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    assert.equal(root.querySelector(".ac-action-alert"), null);
  } finally {
    window.removeEventListener("hass-notification", onNotif);
  }
});

test("Lit Actuators card routes Lung Room Limited chip to shared lung_room group, skips display-only setConfig WS refetch, and scopes is-sensors-only", async () => {
  window.sessionStorage.clear();
  const pushedPaths: string[] = [];
  const pushSpy = vi.spyOn(window.history, "pushState").mockImplementation((_d, _u, url) => {
    pushedPaths.push(String(url));
  });

  let wsCalls = 0;
  const payload: ActuatorOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "entry_lr_1",
    growbox: "Flower Tent 1",
    status_entity_id: "sensor.t1_status",
    settings_path: "/kraut-control/settings",
    excluded_count: 0,
    manual_hold_count: 0,
    devices: [
      {
        actuator_id: "humidifier.room_dehum",
        name: "Room Dehumidifier",
        scope: "lung_room",
        scope_label: "Lung Room",
        role: "dehumidifier",
        role_label: "Dehumidifier",
        icon: "mdi:air-humidifier-off",
        actual_is_on: true,
        actual_label: "50%",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_label: "50%",
        priority: "P3",
        reason_key: "room_cap",
        reason_label: "Limited by room cap",
        control_state: "active",
        control_state_label: "Autopilot",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: 180,
        limit: {
          kind: "lung_room_cap",
          unconstrained_pct: 80,
          applied_pct: 50,
          safety_purge_capped: false,
          setting_entity_id: null,
        },
      },
    ],
    sensors: [
      {
        entity_id: "sensor.room_t",
        name: "Room Temp",
        metric: "temp",
        placement: "canopy",
        placement_label: "Room",
        is_control: true,
        value_label: "20.8 °C",
        is_unavailable: false,
        is_stale: false,
      },
    ],
  };

  try {
    const el = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Flower Tent 1", scope: "lung_room", show_header: true, language: "en" },
      hass: createMockHass({
        user: { is_admin: true },
        callWS: () => {
          wsCalls += 1;
          return payload;
        },
      }).hass,
    });

    const root = el.shadowRoot!;
    assert.equal(wsCalls, 1);

    // Mixed devices + sensors omits .is-sensors-only (retains 6-column table alignment)
    const mixedSensorSec = root.querySelector('.ac-sensors-section[data-scope="sensors"]');
    assert.ok(mixedSensorSec);
    assert.equal(mixedSensorSec.classList.contains("is-sensors-only"), false);

    // Clicking Limited chip in scope="lung_room" hands off groupKey: "lung_room" (not openLimits)
    const limBtn = root.querySelector<HTMLButtonElement>('[data-limit-settings="true"]');
    assert.ok(limBtn);
    limBtn.click();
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
    assert.ok(root.querySelector("ha-card.no-header"));

    // Sensors-only card applies .is-sensors-only so desktop does not render 3 empty trailing columns
    const sensorsOnlyEl = await mountCard(KrautControlActuatorsCard, {
      config: { growbox: "Monitor Tent", language: "en" },
      hass: createMockHass({
        payload: { ...payload, devices: [] },
      }).hass,
    });
    assert.ok(
      sensorsOnlyEl.shadowRoot!.querySelector(
        '.ac-sensors-section.is-sensors-only[data-scope="sensors"]',
      ),
    );
  } finally {
    pushSpy.mockRestore();
    window.sessionStorage.clear();
  }
});
