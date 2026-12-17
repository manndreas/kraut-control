import assert from "node:assert/strict";
import test from "node:test";

import type { ActuatorOverviewPayload, HomeAssistant } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlActuatorsCard, formatRemainingUntil, quantizePowerState } =
  await import("../src/cards/actuators-card.ts");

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
  assert.ok(root.textContent!.includes("Exhaust Level"));
  assert.ok(root.textContent!.includes("Level 2 (20%) → 25%"));
  assert.ok(root.textContent!.includes("P3"));
  assert.ok(root.textContent!.includes("minimum odor-control exhaust"));
  assert.ok(root.textContent!.includes("1 paused"));
  assert.ok(root.textContent!.includes("P0 emergency cutoffs"));

  // Clicking device identity dispatches hass-more-info with entityId
  let moreInfoId = "";
  el.addEventListener("hass-more-info", (ev: Event) => {
    moreInfoId = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
  });
  const identBtn = root.querySelector<HTMLButtonElement>(".ac-ident")!;
  identBtn.click();
  assert.equal(moreInfoId, "number.exhaust");

  // Clicking Pause on active device opens duration menu -> click "2 h" calls service
  const pauseBtn = root.querySelector<HTMLButtonElement>(
    '[data-actuator-id="number.exhaust"] .ac-btn',
  )!;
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

  // Clicking Resume on excluded device calls set_actuator_exclusion with excluded: false
  const resumeBtn = root.querySelector<HTMLButtonElement>(
    '[data-actuator-id="switch.clip_fan"] .ac-btn.is-resume',
  )!;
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

    // Pause button reflects aria-expanded and prevents concurrent double-submit
    const root = el.shadowRoot!;
    const pauseBtn = root.querySelector<HTMLButtonElement>(".ac-btn")!;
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
