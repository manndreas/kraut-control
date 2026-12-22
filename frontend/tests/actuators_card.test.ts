import assert from "node:assert/strict";
import { test, vi } from "vitest";

import type { ActuatorOverviewPayload, HomeAssistant } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlActuatorsCard,
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  groupActuatorDevices,
  isFaultDevice,
  quantizePowerState,
  roleAccentColor,
} = await import("../src/cards/actuators/actuators-card.ts");

test("formatRemainingUntil formats minutes, hours, days, German units, and < 1 min cleanly", () => {
  const now = Date.parse("2026-06-01T12:00:00Z");
  assert.equal(formatRemainingUntil(null, now), null);
  assert.equal(formatRemainingUntil("invalid", now), null);
  assert.equal(formatRemainingUntil("2026-06-01T12:25:00Z", now), "25 min");
  assert.equal(formatRemainingUntil("2026-06-01T14:00:00Z", now), "2 h");
  assert.equal(formatRemainingUntil("2026-06-01T13:42:00Z", now), "1 h 42 min");
  assert.equal(formatRemainingUntil("2026-06-02T15:00:00Z", now), "1 d 3 h");
  assert.equal(formatRemainingUntil("2026-06-02T12:00:00Z", now), "1 d");
  assert.equal(formatRemainingUntil("2026-06-01T12:00:30Z", now, "en", "< 1 min"), "< 1 min");
  assert.equal(formatRemainingUntil("2026-06-01T12:25:00Z", now, "de"), "25 Min.");
  assert.equal(formatRemainingUntil("2026-06-01T14:00:00Z", now, "de"), "2 Std.");
  assert.equal(formatRemainingUntil("2026-06-01T13:42:00Z", now, "de"), "1 Std. 42 Min.");
  assert.equal(formatRemainingUntil("2026-06-02T15:00:00Z", now, "de"), "1 T 3 Std.");
  assert.equal(formatRemainingUntil("2026-06-02T12:00:00Z", now, "de"), "1 T");
  assert.equal(formatRemainingUntil("2026-06-01T12:00:30Z", now, "de", "< 1 Min."), "< 1 Min.");
});

test("Lit Actuators card renders devices, opens more-info, and calls exclusion service", async () => {
  assert.ok(customElements.get("kraut-control-actuators-card"));
  assert.ok((window.customCards ?? []).some((c) => c.type === "kraut-control-actuators-card"));
  assert.equal(
    KrautControlActuatorsCard.getStubConfig().type,
    "custom:kraut-control-actuators-card",
  );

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
    labels: {
      heading: "Regulated Devices",
      pause_btn: "Pause",
      resume_btn: "Resume",
      cancel_btn: "Cancel",
      opt_30m: "30 min",
      opt_2h: "2 h",
      opt_24h: "24 h",
      opt_indefinite: "Until resumed",
      paused_indefinite: "Paused · Manual",
      summary_excluded: "{count} paused",
      p0_safety_note: "P0 emergency cutoffs remain active even while paused.",
    },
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

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  el.setConfig({ growbox: "Main Tent", show_header: true });
  el.hass = hass;
  await settle(el);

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

  // UX-09: diverging pairs carry state-aware data-divergence, aria-label, and inline tooltip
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

  // UX-08: show_header=false applies compact no-header class on ha-card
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
  assert.equal(pauseBtn.getAttribute("aria-label"), "Pause");
  pauseBtn.click();
  await settle(el);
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

  const resumeBtn = root.querySelector<HTMLButtonElement>(
    '[data-actuator-id="switch.clip_fan"] .ac-resume-btn',
  )!;
  assert.equal(resumeBtn.getAttribute("aria-label"), "Resume");
  resumeBtn.click();
  await settle(el);
  assert.equal(serviceCalls.length, 2);
  assert.deepEqual(serviceCalls[1].data, {
    actuator_entity_id: "switch.clip_fan",
    excluded: false,
  });

  el.remove();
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

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Tent" });
    el.hass = hass;
    await settle(el);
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
  } finally {
    el.remove();
  }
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
    labels: { heading: "Regulated Devices", pause_btn: "Pause" },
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

  const makeHass = (states: HomeAssistant["states"]): HomeAssistant => ({
    language: "en",
    states,
    callWS: async <T>(_msg: Record<string, unknown>): Promise<T> => {
      wsCalls += 1;
      if (failNextWs) {
        throw { code: "home_assistant_error", message: "Backend temporarily busy" };
      }
      return makePayload() as T;
    },
  });

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Main Tent" });
    el.hass = makeHass(baseStates);
    await settle(el);
    assert.equal(wsCalls, 1);
    assert.ok(el.shadowRoot!.textContent!.includes("0 W"));

    // Leading-edge refresh on >= 0.5 W power jump
    livePower = 75.0;
    el.hass = makeHass({
      ...baseStates,
      "sensor.grow_led_power": { state: "75.0", attributes: {} },
    });
    await settle(el);
    assert.equal(wsCalls, 2);
    assert.ok(el.shadowRoot!.textContent!.includes("75 W"));

    // Sub-0.5 W jitter (75.0 -> 75.2) quantizes to 75 -> zero redundant WS calls
    el.hass = makeHass({
      ...baseStates,
      "sensor.grow_led_power": { state: "75.2", attributes: {} },
    });
    await settle(el);
    assert.equal(wsCalls, 2);

    // Controller tick (last_updated change, same state) refreshes and formats HA error obj
    failNextWs = true;
    el.hass = makeHass({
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
  } finally {
    el.remove();
  }
});

test("Actuator helpers: roleAccentColor, capability-honest status display, and scope/role grouping", () => {
  assert.equal(roleAccentColor("grow_light"), "#f59e0b");
  assert.equal(roleAccentColor("exhaust_fan"), "#06b6d4");
  assert.equal(roleAccentColor("humidifier"), "#3b82f6");
  assert.equal(roleAccentColor("heater"), "#f97316");
  assert.equal(roleAccentColor("cooler"), "#38bdf8");
  assert.equal(roleAccentColor("shading_cover"), "#6366f1");
  assert.ok(roleAccentColor("room_climate").includes("primary-color"));

  const baseDev = {
    actuator_id: "fan.circ_1",
    name: "Upper Fan",
    scope: "tent" as const,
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
    target_hint: null,
    priority: "P3",
    reason_key: "canopy_circulation",
    reason_label: "Canopy airflow",
    control_state: "active" as const,
    control_state_label: "Autopilot",
    excluded: false,
    excluded_until: null,
    manual_hold_until: null,
    power_w: 8.2,
  };

  assert.deepEqual(formatDeviceStatusDisplay(baseDev), {
    primary: "On",
    target: null,
    hint: null,
    diverging: false,
    divergenceKind: "none",
  });

  assert.deepEqual(
    formatDeviceStatusDisplay({
      ...baseDev,
      role: "humidifier",
      target_hint: "(Target 57% RH)",
    }),
    {
      primary: "On",
      target: null,
      hint: "(Target 57% RH)",
      diverging: false,
      divergenceKind: "none",
    },
  );

  assert.deepEqual(
    formatDeviceStatusDisplay({
      ...baseDev,
      actual_label: "20%",
      target_label: "50%",
      is_converged: false,
    }),
    {
      primary: "20%",
      target: "50%",
      hint: null,
      diverging: true,
      divergenceKind: "ramping",
    },
  );

  assert.deepEqual(
    formatDeviceStatusDisplay({
      ...baseDev,
      actual_label: "20%",
      target_label: "50%",
      is_converged: false,
      control_state: "manual_hold",
    }),
    {
      primary: "20%",
      target: "50%",
      hint: null,
      diverging: true,
      divergenceKind: "held",
    },
  );

  assert.deepEqual(
    formatDeviceStatusDisplay({
      ...baseDev,
      actual_label: "20%",
      target_label: "50%",
      is_converged: false,
      control_state: "mode_conflict",
    }),
    {
      primary: "20%",
      target: "50%",
      hint: null,
      diverging: true,
      divergenceKind: "fault",
    },
  );

  // Grouping: >= 2 same-role devices share a role group; multi-scope shows headings
  const groupedSingleScope = groupActuatorDevices([
    baseDev,
    { ...baseDev, actuator_id: "fan.circ_2", name: "Lower Fan" },
    {
      ...baseDev,
      actuator_id: "light.grow",
      name: "Grow LED",
      role: "grow_light",
      role_label: "Grow light",
    },
  ]);
  assert.equal(groupedSingleScope.length, 1);
  assert.equal(groupedSingleScope[0].showHeading, false);
  assert.equal(groupedSingleScope[0].items.length, 2);
  assert.equal(groupedSingleScope[0].items[0].kind, "group");
  if (groupedSingleScope[0].items[0].kind === "group") {
    assert.equal(groupedSingleScope[0].items[0].devices.length, 2);
    assert.equal(groupedSingleScope[0].items[0].sharedReason, "Canopy airflow");
    assert.equal(groupedSingleScope[0].items[0].sharedPriority, "P3");
  }

  const groupedMultiScope = groupActuatorDevices([
    baseDev,
    {
      ...baseDev,
      actuator_id: "fan.kwl",
      name: "Room ventilation (Supply/Extract)",
      scope: "lung_room",
      scope_label: "Lung Room",
      role: "room_ventilation",
      role_label: "Room ventilation",
    },
  ]);
  assert.equal(groupedMultiScope.length, 2);
  assert.equal(groupedMultiScope[0].showHeading, true);
  assert.equal(groupedMultiScope[1].showHeading, true);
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
    labels: {
      heading: "Regulated Devices",
      pause_btn: "Pause",
      resume_btn: "Resume",
      extend_btn: "Extend pause",
      resume_all_btn: "Resume all",
      opt_plus_30m: "+30 min",
      opt_plus_2h: "+2 h",
      opt_plus_24h: "+24 h",
      opt_indefinite: "Until resumed",
      cancel_btn: "Cancel",
      summary_excluded: "{count} paused",
      summary_holds: "{count} manual hold",
    },
  };

  const baseStates: HomeAssistant["states"] = {
    "sensor.main_tent_status": { state: "optimal", attributes: {} },
    "fan.upper": { state: "on", attributes: {} },
    "fan.lower": { state: "off", attributes: {} },
    "fan.room_supply": { state: "on", attributes: { percentage: 20 } },
    "fan.room_extract": { state: "on", attributes: { percentage: 20 } },
  };

  const makeHass = (states: HomeAssistant["states"]): HomeAssistant => ({
    language: "en",
    states,
    callWS: async <T>(): Promise<T> => {
      wsCalls += 1;
      return payload as T;
    },
    callService: async (domain, service, serviceData, target) => {
      serviceCalls.push({ domain, service, data: serviceData, target });
    },
  });

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Main Tent", scope: "all" });
    el.hass = makeHass(baseStates);
    await settle(el);

    const root = el.shadowRoot!;
    assert.equal(root.querySelectorAll(".ac-scope-heading").length, 2);
    assert.ok(root.querySelector('[data-role-group="circulation_fan"]'));
    assert.equal(root.querySelectorAll(".ac-row.is-subrow").length, 2);
    assert.ok((root.textContent || "").includes("In 20% · Out 20%"));

    // Composite KWL watches extract_entity_id alongside the primary supply actuator_id
    assert.equal(wsCalls, 1);
    el.hass = makeHass({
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
  } finally {
    el.remove();
  }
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

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    await settle(el);
    assert.ok(el.shadowRoot!.textContent!.includes("Waiting for KrautControl"));
    assert.equal(el.hass, null);
    assert.equal(el.getCardSize(), 4);
    assert.deepEqual(el.getGridOptions(), { columns: "full", rows: "auto" });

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

    // Triggering a pause action calls forced refresh via _wsSub.refresh()
    el.shadowRoot!.querySelector<HTMLButtonElement>(".ac-pause-btn")!.click();
    await settle(el);
    const btn24h = Array.from(
      el.shadowRoot!.querySelectorAll<HTMLButtonElement>(".ac-menu-btn"),
    ).find((b) => b.textContent?.trim() === "24 h")!;
    btn24h.click();
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    assert.equal(serviceCalls[0].duration_minutes, 1440);
    assert.ok(fallbackWsMsgs.some((m) => m.type === "kraut_control/actuator_overview"));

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
  } finally {
    el.remove();
  }
  assert.ok(unsubCalls >= 1);
});

test("Lit Actuators card handles menu buttons, toggle close, WS fallback service, and error paths", async () => {
  const wsCalls: Array<Record<string, unknown>> = [];
  let failCallServiceOnId: string | null = null;
  let failSingleService = false;

  const payload: ActuatorOverviewPayload = {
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
  };

  // No callService -> uses callWS({ type: "call_service", ... }) fallback
  const hassNoCallService: HomeAssistant = {
    language: "en",
    states: {
      "sensor.cfg_status": { state: "optimal", attributes: {} },
      "sensor.lung_status": { state: "idle", last_updated: "2026-12-17T10:00:00Z", attributes: {} },
    },
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      wsCalls.push(msg);
      if (msg.type === "call_service") {
        const sd = msg.service_data as Record<string, unknown>;
        if (failSingleService) {
          throw { code: "home_assistant_error", message: "Exclusion failed" };
        }
        if (failCallServiceOnId && sd.actuator_entity_id === failCallServiceOnId) {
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

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    // Config with entity (no status_entity_id in payload -> uses config.entity)
    el.setConfig({ entity: "sensor.cfg_status", show_header: false });
    el.hass = hassNoCallService;
    await settle(el);

    const root = el.shadowRoot!;
    assert.equal(root.querySelector(".kc-card-header"), null);
    assert.ok(root.querySelector('[data-actuator-id="switch.humidifier"].is-fault'));
    assert.ok(root.querySelector('[data-actuator-id="switch.humidifier"] .ac-icon.is-fault'));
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
    assert.ok(group.querySelector(".ac-icon.is-paused"));
    assert.equal(group.querySelector(".ac-group-reason"), null);
    assert.equal(group.querySelector(".ac-group-prio"), null);

    const wsBeforeLung = wsCalls.length;
    el.hass = {
      ...hassNoCallService,
      states: {
        ...hassNoCallService.states,
        "sensor.lung_status": {
          state: "active",
          last_updated: "2026-12-17T10:01:00Z",
          attributes: {},
        },
      },
    };
    await settle(el);
    assert.equal(wsCalls.length, wsBeforeLung + 1);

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

    failSingleService = true;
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
    failSingleService = false;

    // Resume All partial failure: first succeeds, second throws -> sets _actionError and refreshes
    failCallServiceOnId = "fan.paused_dev";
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
    failCallServiceOnId = "fan.hold_no_expiry";
    root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
    await settle(el);
    assert.ok(
      root
        .querySelector('.kc-alert.is-error[role="alert"]')
        ?.textContent?.includes("Second resume failed"),
    );
  } finally {
    el.remove();
  }
});

test("Lit Actuators card handles empty, not-found, fault/off groups, power debounce, periodic timer, and stale fetches", async () => {
  vi.useFakeTimers();
  try {
    let wsCalls = 0;
    let responsePayload: ActuatorOverviewPayload = {
      found: false,
      language: "en",
      devices: [],
      empty_message: "Custom empty growbox.",
    };

    const el = document.createElement("kraut-control-actuators-card") as InstanceType<
      typeof KrautControlActuatorsCard
    >;
    document.body.appendChild(el);

    const makeHass = (powerState: string): HomeAssistant => ({
      language: "en",
      states: {
        "sensor.p_status": { state: "optimal", attributes: {} },
        "sensor.led_w": { state: powerState, attributes: {} },
      },
      callWS: async <T>(): Promise<T> => {
        wsCalls += 1;
        return responsePayload as T;
      },
    });

    el.hass = { language: "en", states: {} } as unknown as HomeAssistant;
    el.hass = null;

    el.setConfig(undefined as unknown as Record<string, never>);
    el.hass = makeHass("10");
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("Custom empty growbox."));

    responsePayload = { found: false, language: "en", devices: [] };
    el.setConfig({ show_header: true });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("No active KrautControl growbox found."));

    responsePayload = {
      found: true,
      language: "en",
      status_entity_id: "sensor.p_status",
      devices: [],
    };
    el.setConfig({ show_header: true });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("No actuators configured"));
    assert.equal(el.shadowRoot!.querySelector(".kc-card-header .kc-badge"), null);

    responsePayload = {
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
    };
    el.setConfig({ show_header: true });
    await vi.advanceTimersByTimeAsync(20);
    await el.updateComplete;

    assert.ok(el.shadowRoot!.querySelector('[data-role-group="exhaust_fan"] .ac-icon.is-fault'));
    assert.ok(el.shadowRoot!.querySelector('[data-role-group="grow_light"] .ac-icon.is-off'));
    assert.ok(el.shadowRoot!.textContent!.includes("1 manual hold"));
    // Clicking Resume all when no devices are actually paused/held returns early cleanly
    el.shadowRoot!.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.click();
    await vi.advanceTimersByTimeAsync(10);

    // Power-sensor leading refresh followed by throttled trailing debounce within 2500ms
    const beforePower = wsCalls;
    el.hass = makeHass("50");
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, beforePower + 1);

    // Second & third power jumps within 2500ms are coalesced into a single debounced refresh
    el.hass = makeHass("80");
    el.hass = makeHass("95");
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
    el.hass = makeHass("105");
    await vi.advanceTimersByTimeAsync(10);
    el.hass = makeHass("110"); // schedules debounce timer within 2500ms
    el.hass = {
      ...makeHass("110"),
      states: {
        "sensor.p_status": { state: "warning", attributes: {} },
        "sensor.led_w": { state: "110", attributes: {} },
      },
    };
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, beforeCoreCancel + 2);

    // Schedule another power debounce and disconnect before it fires -> timer cleared cleanly
    el.hass = makeHass("120");
    el.hass = makeHass("140");
    el.remove();

    // Stale fetch sequence guard (both resolve and reject)
    let resolveFirst!: (val: unknown) => void;
    let rejectSecond!: (err: unknown) => void;
    let callNum = 0;
    const el2 = document.createElement("kraut-control-actuators-card") as InstanceType<
      typeof KrautControlActuatorsCard
    >;
    document.body.appendChild(el2);
    el2.hass = {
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
    };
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

test("Lit Actuators card awaits push refresh, reconciles/escapes menu, locks resume-all, and tears down on null hass", async () => {
  let pushCb: ((payload: unknown) => void) | null = null;
  let unsubCalls = 0;
  let resolveRefresh!: (payload: ActuatorOverviewPayload) => void;
  let svcCalls = 0;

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
    excluded_until: null,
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

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ language: "de" });
    await settle(el);
    assert.ok(el.shadowRoot!.textContent!.includes("Warte auf KrautControl"));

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
      callWS: <T>(): Promise<T> =>
        new Promise<T>((r) => {
          resolveRefresh = r as (payload: ActuatorOverviewPayload) => void;
        }),
      callService: async () => {
        svcCalls += 1;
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

    // Open Extend menu -> remote push resumes device -> menu reconciles & closes automatically
    root.querySelector<HTMLButtonElement>(".ac-extend-btn")!.click();
    await settle(el);
    assert.ok(root.querySelector(".ac-menu"));
    pushCb!({ ...pausedPayload, excluded_count: 0, devices: [makeDev(false)] });
    await settle(el);
    assert.equal(root.querySelector(".ac-menu"), null);

    // Busy lock & disabled Resume-all persist until the post-action push refresh resolves
    pushCb!(pausedPayload);
    await settle(el);
    root.querySelector<HTMLButtonElement>(".ac-resume-btn")!.click();
    await settle(el);
    assert.equal(svcCalls, 1);
    assert.equal(root.querySelector<HTMLButtonElement>(".ac-resume-btn")!.disabled, true);
    assert.equal(root.querySelector<HTMLButtonElement>(".ac-resume-all-btn")!.disabled, true);

    resolveRefresh({ ...pausedPayload, excluded_count: 0, devices: [makeDev(false)] });
    await settle(el);
    assert.ok(root.querySelector(".ac-pause-btn"));

    assert.equal(unsubCalls, 0);
    el.hass = null;
    assert.equal(unsubCalls, 1);
  } finally {
    el.remove();
  }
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

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ language: "de", show_header: false });
    el.hass = {
      language: "de",
      states: {},
      callWS: async <T>() =>
        ({
          found: true,
          language: "de",
          status_entity_id: "sensor.st",
          excluded_count: 0,
          manual_hold_count: 0,
          devices: [makeFault("fan.a", "Abluft 1"), makeFault("fan.b", "Abluft 2")],
        }) as unknown as T,
    };
    await settle(el);
    const root = el.shadowRoot!;
    assert.ok(root.querySelector(".ac-status-chip.is-fault")?.textContent?.includes("2 Störungen"));
    assert.equal(root.querySelector(".ac-resume-all-btn"), null);
    assert.equal(root.querySelector(".ac-safety-note"), null);
  } finally {
    el.remove();
  }
});

test("Lit Actuators card renders interactive and static limit chips with warning escalation and setting more-info", async () => {
  const moreInfoIds: string[] = [];
  const onMoreInfo = (ev: Event): void => {
    moreInfoIds.push((ev as CustomEvent<{ entityId: string }>).detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ language: "en", show_header: false });
    el.hass = {
      language: "en",
      states: {},
      callWS: async <T>() =>
        ({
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
        }) as unknown as T,
    };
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
    el.remove();
  }
});

test("Lit Actuators card renders capacity chips for at_capacity and idle_overshoot without duplicating user_limited", async () => {
  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ language: "en", show_header: false });
    el.hass = {
      language: "en",
      states: {},
      callWS: async <T>() =>
        ({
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
        }) as unknown as T,
    };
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

    // user_limited renders only its #25 limit chip, never a duplicate capacity chip
    const exhRow = root.querySelector('[data-actuator-id="fan.exh"]')!;
    assert.ok(exhRow.querySelector('[data-limit-kind="user_max"]'));
    assert.equal(exhRow.querySelector(".ac-capacity-wrap"), null);
  } finally {
    el.remove();
  }
});

test("Lit Actuators card renders tent Climate Sensors section with placement badges and more-info (#23)", async () => {
  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  const moreInfoIds: string[] = [];
  const onMoreInfo = (ev: Event) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoIds.push(detail.entityId);
  };
  window.addEventListener("hass-more-info", onMoreInfo);
  try {
    el.setConfig({ language: "en", show_header: false });
    el.hass = {
      language: "en",
      states: {
        "sensor.canopy_t": { state: "24.8" },
        "sensor.shelf_t": { state: "unavailable" },
      },
      callWS: async <T>() =>
        ({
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
        }) as unknown as T,
    };
    await settle(el);
    const root = el.shadowRoot!;
    const sensorSec = root.querySelector('.ac-sensors-section[data-scope="sensors"]');
    assert.ok(sensorSec);
    const rows = sensorSec.querySelectorAll(".ac-sensor-row");
    assert.equal(rows.length, 2);

    const canopyRow = sensorSec.querySelector('[data-sensor-id="sensor.canopy_t"]')!;
    assert.equal(canopyRow.getAttribute("data-placement"), "canopy");
    assert.ok(
      canopyRow.querySelector(".ac-placement-chip.is-canopy")?.textContent?.includes("Canopy"),
    );
    assert.ok(canopyRow.querySelector(".ac-sensor-val")?.textContent?.includes("24.8 °C"));

    const monRow = sensorSec.querySelector('[data-sensor-id="sensor.shelf_t"]')!;
    assert.ok(monRow.classList.contains("is-monitor"));
    assert.ok(monRow.querySelector(".ac-sensor-ui-note")?.textContent?.includes("UI only"));
    assert.ok(monRow.querySelector(".ac-sensor-val.is-fault"));

    const nameBtn = canopyRow.querySelector<HTMLButtonElement>(".ac-name-btn")!;
    assert.ok(nameBtn.querySelector(".kc-drill-icon"));
    nameBtn.click();
    assert.equal(moreInfoIds.at(-1), "sensor.canopy_t");
  } finally {
    window.removeEventListener("hass-more-info", onMoreInfo);
    el.remove();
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

  const el = document.createElement("kraut-control-actuators-card") as InstanceType<
    typeof KrautControlActuatorsCard
  >;
  document.body.appendChild(el);
  try {
    el.setConfig({ language: "de", show_header: true });
    el.hass = {
      language: "de",
      states: { "sensor.zelt_status": { state: "paused_maintenance", last_updated: "t1" } },
      callWS: async <T>() => {
        if (failNext) throw new Error("backend hiccup");
        return payload as unknown as T;
      },
    };
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const root = el.shadowRoot!;
    // Server-skew-adjusted countdown shows 15 Min. and wattage uses German decimal comma
    assert.ok(root.textContent?.includes("15 Min."));
    assert.ok(root.textContent?.includes("12,4 W"));

    // Transient refresh failure preserves device rows and renders inline retry banner
    failNext = true;
    el.hass = {
      language: "de",
      states: { "sensor.zelt_status": { state: "paused_maintenance", last_updated: "t2" } },
      callWS: async <T>() => {
        if (failNext) throw new Error("backend hiccup");
        return payload as unknown as T;
      },
    };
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
    el.remove();
    vi.useRealTimers();
  }
});
