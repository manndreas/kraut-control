import assert from "node:assert/strict";
import test from "node:test";

import type { ActuatorOverviewPayload, HomeAssistant } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlActuatorsCard,
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  groupActuatorDevices,
  quantizePowerState,
  roleAccentColor,
} = await import("../src/cards/actuators-card.ts");

test("formatRemainingUntil formats minutes, hours, and days cleanly", () => {
  const now = Date.parse("2026-06-01T12:00:00Z");
  assert.equal(formatRemainingUntil(null, now), null);
  assert.equal(formatRemainingUntil("invalid", now), null);
  assert.equal(formatRemainingUntil("2026-06-01T12:25:00Z", now), "25 min");
  assert.equal(formatRemainingUntil("2026-06-01T14:00:00Z", now), "2 h");
  assert.equal(
    formatRemainingUntil("2026-06-01T13:42:00Z", now),
    "1 h 42 min",
  );
  assert.equal(formatRemainingUntil("2026-06-02T15:00:00Z", now), "1 d 3 h");
});

test("Lit Actuators card renders devices, opens more-info, and calls exclusion service", async () => {
  assert.ok(customElements.get("kraut-control-actuators-card"));
  assert.ok(
    (window.customCards ?? []).some(
      (c) => c.type === "kraut-control-actuators-card",
    ),
  );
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
        actual_level_pct: 20,
        actual_label: "Level 2 (20%)",
        is_unavailable: false,
        has_command: true,
        target_turn_on: true,
        target_level_pct: 25,
        target_preset_mode: null,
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
        actual_level_pct: null,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        target_turn_on: true,
        target_level_pct: null,
        target_preset_mode: null,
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
    callWS: async <T,>(_msg: Record<string, unknown>): Promise<T> =>
      payload as T,
    callService: async (domain, service, serviceData, target) => {
      serviceCalls.push({ domain, service, data: serviceData, target });
    },
  };

  const el = document.createElement(
    "kraut-control-actuators-card",
  ) as InstanceType<typeof KrautControlActuatorsCard>;
  document.body.appendChild(el);
  el.setConfig({ growbox: "Main Tent", show_header: true });
  el.hass = hass;
  await settle(el);

  const root = el.shadowRoot!;
  const normText = (root.textContent || "").replace(/\s+/g, " ");
  assert.ok(normText.includes("Exhaust Level"));
  assert.ok(normText.includes("Level 2 (20%) → 25%"));
  assert.ok(normText.includes("P3"));
  assert.ok(normText.includes("minimum odor-control exhaust"));
  assert.ok(normText.includes("1 paused"));
  assert.ok(normText.includes("P0 emergency cutoffs"));
  assert.ok(root.querySelector("kc-tooltip"));

  // Clicking device identity dispatches hass-more-info with entityId
  let moreInfoId = "";
  el.addEventListener("hass-more-info", (ev: Event) => {
    moreInfoId = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
  });
  const identBtn = root.querySelector<HTMLButtonElement>(".ac-ident")!;
  identBtn.click();
  assert.equal(moreInfoId, "number.exhaust");

  // Clicking icon-only Pause button on active device opens duration menu -> click "2 h" calls service
  const pauseBtn = root.querySelector<HTMLButtonElement>(
    '[data-actuator-id="number.exhaust"] .ac-pause-btn',
  )!;
  assert.equal(pauseBtn.getAttribute("aria-label"), "Pause");
  pauseBtn.click();
  await settle(el);
  const menuButtons = Array.from(
    root.querySelectorAll<HTMLButtonElement>(".ac-menu-btn"),
  );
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

  // Clicking icon-only Resume on excluded device calls set_actuator_exclusion with excluded: false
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
    callWS: async <T,>(_msg: Record<string, unknown>): Promise<T> => {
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

  const el = document.createElement(
    "kraut-control-actuators-card",
  ) as InstanceType<typeof KrautControlActuatorsCard>;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Tent" });
    el.hass = hass;
    await settle(el);
    assert.equal(wsCalls, 1);

    // Unrelated hass update does not trigger re-render
    let updates = 0;
    const origUpdate = el.requestUpdate.bind(el);
    el.requestUpdate = (...args: Parameters<typeof origUpdate>) => {
      updates += 1;
      return origUpdate(...args);
    };
    el.hass = { ...hass, states: { ...hass.states, "sensor.other": { state: "on" } } };
    await settle(el);
    assert.equal(updates, 0);

    // Pause icon button reflects aria-expanded and prevents concurrent double-submit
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
        actual_level_pct: null,
        actual_label: "On",
        is_unavailable: false,
        has_command: true,
        target_turn_on: true,
        target_level_pct: null,
        target_preset_mode: null,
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
    callWS: async <T,>(_msg: Record<string, unknown>): Promise<T> => {
      wsCalls += 1;
      if (failNextWs) {
        throw { code: "home_assistant_error", message: "Backend temporarily busy" };
      }
      return makePayload() as T;
    },
  });

  const el = document.createElement(
    "kraut-control-actuators-card",
  ) as InstanceType<typeof KrautControlActuatorsCard>;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Main Tent" });
    el.hass = makeHass(baseStates);
    await settle(el);
    assert.equal(wsCalls, 1);
    assert.ok(el.shadowRoot!.textContent!.includes("0 W"));

    // Power jumps from 0.0 -> 75.0 W -> triggers immediate live refresh (leading edge)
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

    // Status last_updated change (new controller tick) triggers immediate refresh & formats plain HA error object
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
    const errText = el.shadowRoot!.querySelector(".ac-error")?.textContent || "";
    assert.ok(errText.includes("Backend temporarily busy"));
    assert.ok(!errText.includes("[object Object]"));
  } finally {
    el.remove();
  }
});

test("P4 helpers: roleAccentColor, capability-honest status display, and scope/role grouping", () => {
  assert.equal(roleAccentColor("grow_light"), "#f59e0b");
  assert.equal(roleAccentColor("exhaust_fan"), "#06b6d4");
  assert.equal(roleAccentColor("humidifier"), "#3b82f6");
  assert.equal(roleAccentColor("heater"), "#f97316");
  assert.equal(roleAccentColor("cooler"), "#38bdf8");
  assert.equal(roleAccentColor("shading_cover"), "#6366f1");
  assert.equal(roleAccentColor("co2_valve"), "#10b981");
  assert.ok(roleAccentColor("room_climate").includes("primary-color"));

  const baseDev = {
    actuator_id: "fan.circ_1",
    name: "Upper Fan",
    scope: "tent" as const,
    scope_label: "Growbox",
    role: "circulation_fan",
    role_label: "Circulation fan",
    icon: "mdi:weather-windy",
    capability_kind: "binary" as const,
    actual_is_on: true,
    actual_level_pct: null,
    actual_label: "On",
    is_unavailable: false,
    has_command: true,
    is_converged: true,
    target_turn_on: true,
    target_level_pct: null,
    target_preset_mode: null,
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

  // Converged binary fan shows single value without arrow
  assert.deepEqual(formatDeviceStatusDisplay(baseDev), {
    primary: "On",
    target: null,
    hint: null,
    diverging: false,
  });

  // Converged binary humidifier plug keeps target RH hint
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
    },
  );

  // Diverging variable exhaust highlights arrow
  assert.deepEqual(
    formatDeviceStatusDisplay({
      ...baseDev,
      capability_kind: "variable",
      actual_label: "20%",
      target_label: "50%",
      is_converged: false,
    }),
    {
      primary: "20%",
      target: "50%",
      hint: null,
      diverging: true,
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
        capability_kind: "binary",
        actual_is_on: true,
        actual_level_pct: null,
        actual_label: "On",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_level_pct: null,
        target_preset_mode: null,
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
        capability_kind: "binary",
        actual_is_on: false,
        actual_level_pct: null,
        actual_label: "Off",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
        target_level_pct: null,
        target_preset_mode: null,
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
        capability_kind: "variable",
        actual_is_on: true,
        actual_level_pct: 20,
        actual_label: "In 20% · Out 20%",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_level_pct: 20,
        target_preset_mode: null,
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
        is_composite_ventilation: true,
        extract_entity_id: "fan.room_extract",
        supply_level_pct: 20,
        extract_level_pct: 20,
        target_supply_pct: 20,
        target_extract_pct: 20,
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
    callWS: async <T,>(): Promise<T> => {
      wsCalls += 1;
      return payload as T;
    },
    callService: async (domain, service, serviceData, target) => {
      serviceCalls.push({ domain, service, data: serviceData, target });
    },
  });

  const el = document.createElement(
    "kraut-control-actuators-card",
  ) as InstanceType<typeof KrautControlActuatorsCard>;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Main Tent", scope: "all" });
    el.hass = makeHass(baseStates);
    await settle(el);

    const root = el.shadowRoot!;
    // Multi-scope headings & role group rendered
    assert.equal(root.querySelectorAll(".ac-scope-heading").length, 2);
    assert.ok(root.querySelector('[data-role-group="circulation_fan"]'));
    assert.equal(root.querySelectorAll(".ac-row.is-subrow").length, 2);
    assert.ok((root.textContent || "").includes("In 20% · Out 20%"));

    // Extract entity change triggers live refresh (W-18)
    assert.equal(wsCalls, 1);
    el.hass = makeHass({
      ...baseStates,
      "fan.room_extract": { state: "on", attributes: { percentage: 30 } },
    });
    await settle(el);
    assert.equal(wsCalls, 2);

    // Clicking Extend (+) on paused device opens extend menu & passes extend: true (W-20)
    const extendBtn = root.querySelector<HTMLButtonElement>(
      '[data-actuator-id="fan.upper"] .ac-extend-btn',
    )!;
    extendBtn.click();
    await settle(el);
    const plus30 = Array.from(
      root.querySelectorAll<HTMLButtonElement>(".ac-menu-btn"),
    ).find((b) => b.textContent?.trim() === "+30 min")!;
    plus30.click();
    await settle(el);
    assert.equal(serviceCalls.length, 1);
    assert.deepEqual(serviceCalls[0].data, {
      actuator_entity_id: "fan.upper",
      excluded: true,
      duration_minutes: 30,
      extend: true,
    });

    // Clicking Resume all resumes ONLY paused/held actuators via set_actuator_exclusion (W-16)
    const resumeAllBtn = root.querySelector<HTMLButtonElement>(
      ".ac-resume-all-btn",
    )!;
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
