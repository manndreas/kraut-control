import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  formatCountdownMinutes,
  formatLightLiveReadout,
  formatRampWindows,
  splitIntervalSegments,
  splitWindowSegments,
} from "../src/cards/light_cycle/geometry.ts";
import { KrautControlLightCycleCard } from "../src/cards/light_cycle/light-cycle-card.ts";
import type { HomeAssistant, LightCyclePayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeLightCyclePayload } from "./fixtures/payloads.ts";

test("light cycle pure geometry handles normal, overnight wrap, 0/24, 24/0, and countdowns", () => {
  assert.deepEqual(splitIntervalSegments(600, 720), [{ startMin: 600, endMin: 1320 }]);
  // Overnight wrap: 20:00 (1200) for 12h (720 min) -> [1200..1440] + [0..480]
  assert.deepEqual(splitIntervalSegments(1200, 720), [
    { startMin: 1200, endMin: 1440 },
    { startMin: 0, endMin: 480 },
  ]);
  assert.deepEqual(splitIntervalSegments(0, 1440), [{ startMin: 0, endMin: 1440 }]);
  assert.deepEqual(splitIntervalSegments(0, 0), []);
  assert.deepEqual(splitWindowSegments(1320, 420), [
    { startMin: 1320, endMin: 1440 },
    { startMin: 0, endMin: 420 },
  ]);

  const geom = computeLightCycleGeometry({
    found: true,
    language: "en",
    mode: "normal",
    is_dimmable: true,
    lights_on_minutes: 1200,
    hours_on: 12,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 20,
    quiet_hours_enabled: true,
    quiet_hours_start_minutes: 1320,
    quiet_hours_end_minutes: 420,
  });
  assert.equal(geom.litSegments.length, 2);
  assert.equal(geom.sunriseSegments.length, 1);
  assert.equal(geom.sunsetSegments.length, 1);
  assert.equal(geom.purgeSegments.length, 1);
  assert.equal(geom.quietSegments.length, 2);
  assert.equal(formatRampWindows(geom), "20:00–20:20 · 07:40–08:00");

  const darkGeom = computeLightCycleGeometry({
    found: true,
    language: "en",
    mode: "continuous_dark",
  });
  assert.equal(darkGeom.litSegments.length, 0);

  const contGeom = computeLightCycleGeometry({
    found: true,
    language: "en",
    mode: "continuous_light",
  });
  assert.deepEqual(contGeom.litSegments, [{ startMin: 0, endMin: 1440 }]);

  assert.equal(formatCountdownMinutes(18), "18 min");
  assert.equal(formatCountdownMinutes(120), "2 h");
  assert.equal(formatCountdownMinutes(635), "10 h 35 min");

  const baseUtc = "2026-06-01T10:00:00+00:00";
  const nowMs = Date.parse("2026-06-01T10:30:00+00:00");
  assert.equal(
    computeLiveLocalMinutes(
      {
        found: true,
        language: "en",
        server_now_utc: baseUtc,
        server_local_minutes: 720,
      },
      nowMs,
    ),
    750,
  );
  assert.equal(
    computeMinutesUntilTransition(
      {
        found: true,
        language: "en",
        mode: "normal",
        next_transition_utc: "2026-06-01T12:00:00+00:00",
      },
      nowMs,
    ),
    90,
  );
  assert.equal(
    computeMinutesUntilTransition({ found: true, language: "en", mode: "continuous_dark" }, nowMs),
    null,
  );
});

test("Lit Light Cycle card hydrates via WS and renders 24h SVG, flowering guard, 0/24 & 24/0", async () => {
  const payloads: LightCyclePayload[] = [
    {
      found: true,
      language: "de",
      entry_id: "e1",
      growbox: "Blütezelt",
      mode: "normal",
      is_lights_on: false,
      is_dimmable: true,
      lights_on_time: "20:00",
      lights_off_time: "08:00",
      lights_on_minutes: 1200,
      hours_on: 12,
      hours_off: 12,
      next_transition_local: "20:00",
      next_transition_action: "on",
      minutes_until_transition: 252,
      sunrise_ramp_minutes: 20,
      sunset_ramp_minutes: 20,
      pre_dark_purge_minutes: 20,
      quiet_hours_enabled: true,
      quiet_hours_start: "22:00",
      quiet_hours_end: "07:00",
      quiet_hours_start_minutes: 1320,
      quiet_hours_end_minutes: 420,
      dark_period_light_leak_guard: true,
      phase_entity_id: "select.blutezelt_growth_phase",
      status_entity_id: "sensor.blutezelt_controller_status",
      server_local_minutes: 948,
    },
    {
      found: true,
      language: "de",
      entry_id: "e1",
      growbox: "Blütezelt",
      mode: "continuous_dark",
      is_lights_on: false,
      hours_on: 0,
      hours_off: 24,
      phase_entity_id: "select.blutezelt_growth_phase",
      status_entity_id: "sensor.blutezelt_controller_status",
      server_local_minutes: 950,
    },
  ];

  let callIdx = 0;
  const hass: HomeAssistant = {
    language: "de",
    states: {
      "select.blutezelt_growth_phase": { state: "early_flower" },
      "sensor.blutezelt_controller_status": {
        state: "optimal",
        attributes: { is_lights_on: false },
      },
    },
    callWS: async <T>(_msg: Record<string, unknown>): Promise<T> =>
      payloads[Math.min(callIdx++, payloads.length - 1)] as T,
  };

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Blütezelt", show_header: true },
    hass: hass,
  });

  const root = el.shadowRoot!;
  const svgEl = root.querySelector("svg.lc-svg");
  assert.ok(svgEl);
  // Hour labels and live clock render as crisp HTML (not shrunken SVG <text>)
  assert.equal(svgEl.querySelectorAll("text").length, 0);
  const axisRow = root.querySelector(".kc-x-axis");
  assert.ok(axisRow);
  assert.ok(axisRow.textContent!.includes("00:00"));
  assert.ok(axisRow.textContent!.includes("12:00"));
  assert.ok(axisRow.textContent!.includes("24:00"));
  const nowBadge = root.querySelector(".lc-now-lbl");
  assert.ok(nowBadge?.textContent?.includes("15:48"));
  // Ramp overlay enforces minimum visual width (>= 18) for 20-min ramps
  const sunriseRect = svgEl.querySelector('rect[fill="url(#lc-sunrise-grad)"]');
  assert.ok(sunriseRect);
  assert.ok(Number(sunriseRect.getAttribute("width")) >= 18);
  // Localized DE purge spelling + tooltips on technical chips
  assert.ok(root.textContent!.includes("Vorentfeuchtung"));
  assert.ok(root.querySelectorAll("kc-tooltip").length >= 4);
  assert.ok(root.textContent!.includes("Dunkelphase geschützt (12/12)"));
  assert.ok(root.textContent!.includes("Licht an um 20:00"));
  assert.ok(root.textContent!.includes("4\u00a0Std. 12\u00a0Min."));
  assert.ok(root.textContent!.includes("Rampe: 20\u00a0Min."));
  assert.ok(root.textContent!.includes("Vorentfeuchtung: 20\u00a0Min."));
  assert.ok(root.textContent!.includes("Nachtruhe"));
  // No native SVG <title> tooltip duplicating custom scrub pill
  assert.equal(svgEl.querySelectorAll("title").length, 0);
  // Protected dark period attaches the guard tooltip directly to the status pill (no duplicate chip)
  assert.ok(root.querySelector(".lc-phase-pill kc-tooltip"));
  assert.equal(root.querySelector(".lc-chip.is-guard"), null);
  // Dedicated purge & quiet-hours sub-tracks render cleanly below the main bar
  assert.equal(root.querySelectorAll(".lc-subtrack").length, 2);

  el.hass = {
    ...hass,
    states: {
      "select.blutezelt_growth_phase": { state: "drying" },
      "sensor.blutezelt_controller_status": {
        state: "optimal",
        attributes: { is_lights_on: false },
      },
    },
  };
  await settle(el);
  assert.ok(root.textContent!.includes("Dauerhaft dunkel (0/24)"));
});

test("Lit Light Cycle card avoids hass churn re-renders, handles asymmetric ramps and WS error backoff", async () => {
  let wsCalls = 0;
  let shouldFail = true;
  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.t_status": { state: "optimal", attributes: { is_lights_on: true } },
    },
    callWS: async <T>(_msg: Record<string, unknown>): Promise<T> => {
      wsCalls += 1;
      if (shouldFail) throw new Error("backend offline");
      return {
        found: true,
        entry_id: "e1",
        growbox: "Ramp Tent",
        language: "en",
        mode: "normal",
        is_lights_on: true,
        is_dimmable: true,
        status_entity_id: "sensor.t_status",
        lights_on_time: "06:00",
        lights_off_time: "18:00",
        lights_on_minutes: 360,
        hours_on: 12,
        hours_off: 12,
        sunrise_ramp_minutes: 0,
        sunset_ramp_minutes: 30,
        server_now_utc: "2026-07-15T12:00:00+00:00",
        server_local_minutes: 720,
      } as T;
    },
  };

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Ramp Tent" },
    hass: hass,
  });
  assert.equal(wsCalls, 1);

  // Rapid unrelated hass updates during error backoff must NOT storm WS
  el.hass = { ...hass, states: { ...hass.states, "sensor.unrelated": { state: "1" } } };
  el.hass = { ...hass, states: { ...hass.states, "sensor.unrelated": { state: "2" } } };
  await settle(el);
  assert.equal(wsCalls, 1);

  // Explicit config change resets backoff & renders sunset-only 30 min ramp (not 0 min!)
  shouldFail = false;
  el.setConfig({ growbox: "Ramp Tent", show_header: false });
  await settle(el);
  assert.equal(wsCalls, 2);
  const txt = el.shadowRoot!.textContent || "";
  assert.match(txt, /Ramp:\s*30 min/);
  assert.doesNotMatch(txt, /Ramp:\s*0 min/);

  // Unrelated hass update after load must NOT trigger WS or re-render
  let updates = 0;
  const origUpdate = el.requestUpdate.bind(el);
  el.requestUpdate = (...args: Parameters<typeof origUpdate>) => {
    updates += 1;
    return origUpdate(...args);
  };
  el.hass = { ...hass, states: { ...hass.states, "sensor.unrelated": { state: "3" } } };
  await settle(el);
  assert.equal(wsCalls, 2);
  assert.equal(updates, 0);
});

test("formatLightLiveReadout formats read-only grow-light state & live wattage", async () => {
  const onBinary = formatLightLiveReadout({
    found: true,
    language: "de",
    has_grow_light: true,
    is_dimmable: false,
    is_lights_on: true,
    actual_light_is_on: true,
    current_light_power_w: 74.6,
  });
  assert.deepEqual(onBinary, { isOn: true, text: "An · 75 W" });

  const onDim = formatLightLiveReadout({
    found: true,
    language: "en",
    has_grow_light: true,
    is_dimmable: true,
    actual_light_is_on: true,
    current_light_pct: 60,
    current_light_power_w: 148.2,
  });
  assert.deepEqual(onDim, { isOn: true, text: "On · 60% · 148 W" });

  const offReadout = formatLightLiveReadout({
    found: true,
    language: "de",
    has_grow_light: true,
    actual_light_is_on: false,
    current_light_power_w: 0.0,
  });
  assert.deepEqual(offReadout, { isOn: false, text: "Aus" });

  assert.equal(
    formatLightLiveReadout({ found: true, language: "en", has_grow_light: false }),
    null,
  );

  // Card renders read-only lamp chip and refreshes when quantized power sensor changes
  let wsCalls = 0;
  let watt = 75.0;
  const buildHass = (powerStr: string): HomeAssistant =>
    createMockHass({
      language: "de",
      states: {
        "sensor.t_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.light_w": { state: powerStr },
      },
      payload: () => {
        wsCalls += 1;
        return makeLightCyclePayload({
          growbox: "Tent",
          language: "de",
          is_dimmable: false,
          status_entity_id: "sensor.t_status",
          light_power_sensor_entity_id: "sensor.light_w",
          current_light_pct: undefined,
          current_light_power_w: watt,
          lights_on_time: "10:00",
          lights_off_time: "04:00",
          lights_on_minutes: 600,
          sunrise_ramp_minutes: undefined,
          sunset_ramp_minutes: undefined,
          pre_dark_purge_minutes: undefined,
          server_now_utc: "2026-12-17T12:00:00+00:00",
        });
      },
    }).hass;

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Tent", show_header: false },
    hass: buildHass("75.0"),
  });
  assert.equal(wsCalls, 1);
  const chip = el.shadowRoot!.querySelector(".lc-chip.is-lamp.is-on");
  assert.ok(chip, "expected read-only lamp chip");
  assert.match(chip.textContent || "", /Lampe:\s*An · 75 W/);

  // Tiny sub-0.25 W noise does NOT refetch
  el.hass = buildHass("75.1");
  await settle(el);
  assert.equal(wsCalls, 1);

  watt = 112.0;
  el.hass = buildHass("112.0");
  await settle(el);
  assert.equal(wsCalls, 2);
  assert.match(el.shadowRoot!.textContent || "", /Lampe:\s*An · 112 W/);
});

test("Lit Light Cycle card renders visible Genetics badge in header and dashboard modes", async () => {
  const hass: HomeAssistant = {
    language: "de",
    states: {},
    callWS: async <T>(): Promise<T> =>
      ({
        found: true,
        entry_id: "e1",
        growbox: "Auto Tent",
        language: "de",
        genetics_type: "autoflower",
        mode: "normal",
        is_lights_on: true,
        lights_on_time: "04:00",
        lights_off_time: "00:00",
        lights_on_minutes: 240,
        hours_on: 20,
        hours_off: 4,
        server_now_utc: "2026-12-17T12:00:00+00:00",
        server_local_minutes: 720,
        labels: {
          heading: "24h-Lichtzyklus",
          genetics_photoperiod: "Photoperiodisch",
          genetics_autoflower: "Autoflower",
        },
      }) as T,
  };

  const el = await mountCard(KrautControlLightCycleCard, { settle: false });
  // Header mode: single genetics badge (no duplicate in chip row)
  el.setConfig({ growbox: "Auto Tent", show_header: true });
  el.hass = hass;
  await settle(el);
  const headerBadges = el.shadowRoot!.querySelectorAll('[data-genetics-badge="true"]');
  assert.equal(headerBadges.length, 1);
  assert.ok(headerBadges[0].textContent?.includes("Autoflower"));
  assert.ok(headerBadges[0].classList.contains("is-auto"));

  // Dashboard mode (show_header: false): single genetics badge in chips
  el.setConfig({ growbox: "Auto Tent", show_header: false });
  await settle(el);
  const chipBadges = el.shadowRoot!.querySelectorAll('[data-genetics-badge="true"]');
  assert.equal(chipBadges.length, 1);
  assert.ok(chipBadges[0].textContent?.includes("Autoflower"));
});

test("Lit Light Cycle card handles push subscriptions, error fallback, layout APIs, and not-found states", async () => {
  const subMsgs: Array<Record<string, unknown>> = [];
  let pushCb: ((payload: unknown) => void) | null = null;
  let unsubCount = 0;

  const basePayload: LightCyclePayload = {
    found: true,
    language: "en",
    mode: "continuous_light",
    is_lights_on: true,
    hours_on: 24,
    hours_off: 0,
    server_local_minutes: 30, // < 8% -> is-start alignment
  };

  const el = await mountCard(KrautControlLightCycleCard);
  assert.ok(el.shadowRoot!.textContent!.includes("Waiting for KrautControl"));
  assert.equal(el.hass, null);
  assert.equal(el.getCardSize(), 6);

  // Null hass and callWS-less hass do not crash
  el.hass = { language: "en", states: {} } as unknown as HomeAssistant;
  el.hass = null;

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    connection: {
      subscribeMessage: async (cb, msg) => {
        subMsgs.push(msg);
        pushCb = cb as (payload: unknown) => void;
        pushCb(basePayload);
        return () => {
          unsubCount += 1;
        };
      },
    },
    callWS: async <T>(): Promise<T> => basePayload as T,
  };

  el.setConfig({ growbox: "Veg Tent", entity: "sensor.veg_status", show_header: true });
  el.hass = hass;
  await settle(el);

  assert.equal(el.hass, hass);
  assert.equal(subMsgs.length, 1);
  assert.equal(subMsgs[0].type, "kraut_control/subscribe_light_cycle");
  assert.equal(subMsgs[0].growbox, "Veg Tent");
  assert.equal(subMsgs[0].entity_id, "sensor.veg_status");
  assert.ok(el.shadowRoot!.textContent!.includes("Continuous light (24/0)"));
  assert.ok(el.shadowRoot!.textContent!.includes("No scheduled switch"));
  assert.ok(el.shadowRoot!.querySelector(".lc-phase-pill.is-day"));
  // Live label uses smooth CSS clamp() without abrupt edge classes; missing growbox hides tent badge
  assert.ok(
    (el.shadowRoot!.querySelector(".lc-now-lbl")?.getAttribute("style") || "").includes("clamp("),
  );
  assert.equal(el.shadowRoot!.querySelector(".lc-tent-badge"), null);

  // Near end of day keeps smooth clamped style, then not-found fallback states
  pushCb!({ ...basePayload, server_local_minutes: 1410 });
  await settle(el);
  assert.ok(
    (el.shadowRoot!.querySelector(".lc-now-lbl")?.getAttribute("style") || "").includes("clamp("),
  );

  pushCb!({ found: false, language: "en", empty_message: "Custom no growbox." });
  await settle(el);
  assert.ok(el.shadowRoot!.textContent!.includes("Custom no growbox."));
  assert.equal(el.getCardSize(), 2);

  pushCb!({ found: false, language: "en" });
  await settle(el);
  assert.ok(el.shadowRoot!.textContent!.includes("No active KrautControl growbox found."));

  el.setConfig(undefined as unknown as Record<string, never>);
  el.hass = {
    language: "en",
    states: {},
    connection: {
      subscribeMessage: async () => {
        throw new Error("no subscribe");
      },
    },
    callWS: async () => {
      throw { code: "unknown_error", message: "Light cycle push failed" };
    },
  };
  await settle(el);
  assert.ok(
    el.shadowRoot!.querySelector(".lc-error")?.textContent?.includes("Light cycle push failed"),
  );
  assert.ok(unsubCount >= 1);

  // Cold-start error (no hydrated payload yet) collapses card size to compact 2 rows.
  const errEl = await mountCard(KrautControlLightCycleCard);
  errEl.hass = {
    language: "en",
    states: {},
    callWS: async () => {
      throw { code: "unknown_error", message: "Initial load failed" };
    },
  };
  await settle(errEl);
  assert.equal(errEl.getCardSize(), 2);
});

test("Lit Light Cycle card renders all status badges, asymmetric ramps, dim suffix, and watch entity refreshes", async () => {
  const wsMsgs: Array<Record<string, unknown>> = [];
  let payloadVariant: "day_dim_thermal_shutoff" | "dark_unprotected_thermal_dim" =
    "day_dim_thermal_shutoff";

  const makePayload = (): LightCyclePayload => {
    if (payloadVariant === "day_dim_thermal_shutoff") {
      return {
        found: true,
        language: "en",
        entry_id: "e2",
        growbox: "Flower Tent",
        genetics_type: "photoperiod",
        is_lights_on: true,
        is_dimmable: true,
        current_light_pct: 74.6,
        has_grow_light: true,
        actual_light_is_on: false,
        lights_on_time: "06:00",
        lights_off_time: "18:00",
        lights_on_minutes: 360,
        next_transition_action: "off",
        sunrise_ramp_minutes: 15,
        sunset_ramp_minutes: 30,
        pre_dark_purge_minutes: 25,
        in_pre_dark_purge: true,
        inspection_light_active: true,
        thermal_shutoff_active: true,
        thermal_dimming_active: true,
        next_transition_entity_id: "sensor.next_trans",
        quiet_hours_entity_id: "binary_sensor.quiet",
        grow_light_entity_id: "light.main_grow",
        server_local_minutes: 720,
      };
    }
    return {
      found: true,
      language: "en",
      entry_id: "e2",
      genetics_type: "photoperiod",
      mode: "normal",
      is_lights_on: false,
      dark_period_light_leak_guard: false,
      hours_on: 12,
      hours_off: 12,
      lights_on_minutes: 360,
      thermal_shutoff_active: false,
      thermal_dimming_active: true,
      next_transition_entity_id: "sensor.next_trans",
      quiet_hours_entity_id: "binary_sensor.quiet",
      grow_light_entity_id: "light.main_grow",
      server_local_minutes: 720,
    };
  };

  const baseStates: HomeAssistant["states"] = {
    "sensor.next_trans": { state: "18:00" },
    "binary_sensor.quiet": { state: "off" },
    "light.main_grow": { state: "on" },
  };

  const buildHass = (states: HomeAssistant["states"]): HomeAssistant =>
    createMockHass({
      states,
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        wsMsgs.push(msg);
        return makePayload() as T;
      },
    }).hass;

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { entity: "sensor.custom_status", show_header: true },
    hass: buildHass(baseStates),
  });

  assert.equal(wsMsgs[0].entity_id, "sensor.custom_status");
  const root = el.shadowRoot!;
  const txt = root.textContent || "";
  assert.ok(txt.includes("Day period (0/24)"));
  assert.ok(!txt.includes("Day period (0/24) · 75%"));
  assert.ok(txt.includes("Lights off at 18:00"));
  assert.ok(txt.includes("15 / 30 min"));
  assert.ok(root.querySelector('[data-alert-id="pre_dark_purge"]'));
  assert.ok(root.querySelector('[data-alert-id="inspection"]'));
  assert.ok(root.querySelector('[data-alert-id="thermal_shutoff"]'));
  assert.ok(root.querySelector(".lc-chip.is-lamp:not(.is-on)"));
  assert.ok(txt.includes("Inspection light active"));
  assert.ok(txt.includes("Thermal shutoff (P0)"));
  assert.ok(!txt.includes("Thermal dimming"));
  assert.ok(
    root.querySelector('[data-genetics-badge="true"] ha-icon')?.getAttribute("icon") ===
      "mdi:sun-clock-outline",
  );

  el.setConfig({ entity: "sensor.custom_status", show_header: false });
  await settle(el);
  assert.ok(
    root.querySelector(".lc-chip.is-genetics ha-icon")?.getAttribute("icon") ===
      "mdi:sun-clock-outline",
  );

  // Changing watched entities (next_transition, quiet_hours, grow_light) triggers refresh
  payloadVariant = "dark_unprotected_thermal_dim";
  const beforeTrans = wsMsgs.length;
  el.hass = buildHass({ ...baseStates, "sensor.next_trans": { state: "06:00" } });
  await settle(el);
  assert.equal(wsMsgs.length, beforeTrans + 1);
  const txt2 = root.textContent || "";
  assert.ok(txt2.includes("Dark period (12/12)"));
  assert.ok(txt2.includes("Thermal dimming"));
  assert.equal(root.querySelector(".lc-countdown"), null);

  el.hass = buildHass({
    ...baseStates,
    "sensor.next_trans": { state: "06:00" },
    "binary_sensor.quiet": { state: "on" },
  });
  await settle(el);
  assert.equal(wsMsgs.length, beforeTrans + 2);

  el.hass = buildHass({
    ...baseStates,
    "sensor.next_trans": { state: "06:00" },
    "binary_sensor.quiet": { state: "on" },
    "light.main_grow": { state: "off" },
  });
  await settle(el);
  assert.equal(wsMsgs.length, beforeTrans + 3);
});

test("Lit Light Cycle card periodic timer refetches after transition boundary and guards stale fetches", async () => {
  vi.useFakeTimers();
  try {
    const startMs = Date.parse("2026-12-17T12:00:00Z");
    vi.setSystemTime(startMs);

    let wsCalls = 0;
    const el = await mountCard(KrautControlLightCycleCard, {
      hass: {
        language: "en",
        states: {},
        callWS: async <T>(): Promise<T> => {
          wsCalls += 1;
          return {
            found: true,
            language: "en",
            mode: "normal",
            is_lights_on: true,
            hours_on: 12,
            hours_off: 12,
            lights_on_time: "06:00",
            lights_off_time: "18:00",
            lights_on_minutes: 360,
            next_transition_utc: new Date(startMs + 45_000).toISOString(),
            next_transition_local: "18:00",
            next_transition_action: "off",
            server_local_minutes: 720,
          } as T;
        },
      },
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(wsCalls, 1);

    // At +30s: still before transition (45s) -> no refetch
    await vi.advanceTimersByTimeAsync(30_000);
    assert.equal(wsCalls, 1);

    // At +60s: past transition + 2s -> timer triggers refetch!
    await vi.advanceTimersByTimeAsync(30_000);
    assert.equal(wsCalls, 2);
    el.remove();

    // Stale fetch sequence guard (resolve + reject)
    let resolve1!: (v: unknown) => void;
    let reject2!: (e: unknown) => void;
    let n = 0;
    const el2 = await mountCard(KrautControlLightCycleCard, {
      hass: {
        language: "en",
        states: {},
        callWS: <T>(): Promise<T> => {
          n += 1;
          if (n === 1) {
            return new Promise<T>((r) => {
              resolve1 = r as (v: unknown) => void;
            });
          }
          if (n === 2) {
            return new Promise<T>((_r, rej) => {
              reject2 = rej;
            });
          }
          return Promise.resolve({
            found: true,
            language: "en",
            mode: "continuous_dark",
            server_local_minutes: 720,
          } as T);
        },
      },
      settle: false,
    });
    el2.setConfig({ growbox: "G2" });
    el2.setConfig({ growbox: "G3" });
    resolve1({ found: false, language: "en", empty_message: "STALE" });
    reject2(new Error("STALE ERR"));
    await vi.advanceTimersByTimeAsync(20);
    await el2.updateComplete;
    assert.ok(el2.shadowRoot!.textContent!.includes("Continuous dark"));
    // Timer tick without next_transition_utc does not refetch
    await vi.advanceTimersByTimeAsync(30_000);
    assert.equal(n, 3);
    el2.remove();
  } finally {
    vi.useRealTimers();
  }
});

test("Lit Light Cycle card refreshes transition boundary in push mode, tears down on null hass, watches brightness, and sanitizes clipId", async () => {
  vi.useFakeTimers();
  try {
    const startMs = Date.parse("2026-12-17T12:00:00Z");
    vi.setSystemTime(startMs);
    let unsubCalls = 0;
    let refreshCalls = 0;

    const el = await mountCard(KrautControlLightCycleCard, {
      config: { language: "de" },
      settle: false,
    });
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.ok(el.shadowRoot!.textContent!.includes("Warten auf KrautControl"));

    const payload: LightCyclePayload = {
      found: true,
      language: "de",
      entry_id: "bad id/1",
      mode: "normal",
      is_lights_on: true,
      hours_on: 12,
      hours_off: 12,
      lights_on_time: "06:00",
      lights_off_time: "18:00",
      lights_on_minutes: 360,
      next_transition_utc: new Date(startMs + 40_000).toISOString(),
      next_transition_local: "18:00",
      next_transition_action: "off",
      server_local_minutes: 720,
    };

    el.hass = {
      language: "de",
      states: {},
      connection: {
        subscribeMessage: async (cb) => {
          (cb as (p: unknown) => void)(payload);
          return () => {
            unsubCalls += 1;
          };
        },
      },
      callWS: async <T>(): Promise<T> => {
        refreshCalls += 1;
        return {
          ...payload,
          is_lights_on: false,
          next_transition_utc: new Date(startMs + 12 * 3_600_000).toISOString(),
        } as T;
      },
    };
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    // Timeline carries descriptive aria-label and renders cleanly without SVG clipPath IDs
    const barStage = el.shadowRoot!.querySelector(".lc-bar-stage");
    assert.ok(barStage);
    assert.ok((barStage.getAttribute("aria-label") || "").includes("06:00–18:00"));
    assert.equal(refreshCalls, 0);

    // Crossing transition boundary in push mode calls _wsSub.refresh()
    await vi.advanceTimersByTimeAsync(60_000);
    assert.equal(refreshCalls, 1);

    assert.equal(unsubCalls, 0);
    el.hass = null;
    assert.equal(unsubCalls, 1);
    el.remove();

    // Fallback mode watches grow_light brightness changes
    let fallbackCalls = 0;
    const elFallback = await mountCard(KrautControlLightCycleCard, { settle: false });
    const buildFallbackHass = (brightness: number): HomeAssistant =>
      createMockHass({
        states: { "light.grow": { state: "on", attributes: { brightness } } },
        payload: () => {
          fallbackCalls += 1;
          return { ...payload, grow_light_entity_id: "light.grow" };
        },
      }).hass;
    elFallback.hass = buildFallbackHass(255);
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(fallbackCalls, 1);
    elFallback.hass = buildFallbackHass(128);
    await vi.advanceTimersByTimeAsync(10);
    assert.equal(fallbackCalls, 2);
    elFallback.remove();
  } finally {
    vi.useRealTimers();
  }
});

test("Lit Light Cycle card supports more-info drilldown, interactive scrubbing, alerts, and error retry", async () => {
  let failOnce = true;
  let calls = 0;
  const moreInfoIds: string[] = [];

  const payload: LightCyclePayload = {
    found: true,
    language: "de",
    entry_id: "ux1",
    growbox: "Blütezelt",
    phase: "early_flower",
    phase_label: "Frühe Blüte",
    genetics_type: "photoperiod",
    has_grow_light: true,
    grow_light_entity_id: "light.blute_led",
    quiet_hours_entity_id: "switch.blute_quiet",
    is_dimmable: true,
    mode: "normal",
    is_lights_on: false,
    actual_light_is_on: true,
    actual_light_unavailable: false,
    current_light_pct: 100,
    current_light_power_w: 220,
    lights_on_time: "20:00",
    lights_off_time: "08:00",
    lights_on_minutes: 1200,
    hours_on: 12,
    hours_off: 12,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 20,
    quiet_hours_enabled: true,
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
    quiet_hours_start_minutes: 1320,
    quiet_hours_end_minutes: 420,
    dark_period_light_leak_guard: true,
    server_local_minutes: 720,
  };

  const el = document.createElement("kraut-control-light-cycle-card") as InstanceType<
    typeof KrautControlLightCycleCard
  >;
  el.addEventListener("hass-more-info", (ev) => {
    const detail = (ev as CustomEvent<{ entityId?: string }>).detail;
    if (detail?.entityId) moreInfoIds.push(detail.entityId);
  });
  await mountCard(el, {
    config: { growbox: "Blütezelt", show_header: true },
    hass: {
      language: "de",
      states: {},
      callWS: async <T>(): Promise<T> => {
        calls += 1;
        if (failOnce) {
          failOnce = false;
          throw new Error("Temporary WS error");
        }
        return payload as T;
      },
    },
  });

  // Error state renders Retry button that recovers immediately
  const retryBtn = el.shadowRoot!.querySelector<HTMLButtonElement>(".kc-retry-btn");
  assert.ok(retryBtn);
  retryBtn.click();
  await settle(el);
  assert.equal(calls, 2);

  const root = el.shadowRoot!;
  // Standalone header shows phase_label badge
  assert.ok(root.querySelector(".lc-phase-badge")?.textContent?.includes("Frühe Blüte"));
  // Light-leak danger alert appears at top + danger styling on lamp chip
  assert.ok(root.querySelector('[data-alert-id="light_leak"].is-danger'));
  const lampBtn = root.querySelector<HTMLButtonElement>("button.lc-chip.is-lamp.is-danger");
  assert.ok(lampBtn);
  lampBtn.click();

  // Quiet hours legend button opens more-info for quiet_hours_entity_id
  const quietBtn = root.querySelector<HTMLButtonElement>("button.lc-legend-btn");
  assert.ok(quietBtn);
  quietBtn.click();
  assert.deepEqual(moreInfoIds, ["light.blute_led", "switch.blute_quiet"]);

  // Keyboard scrubbing on timeline opens floating inspection pill & Escape dismisses it
  const barStage = root.querySelector<HTMLElement>(".lc-bar-stage")!;
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip")?.textContent?.includes("12:15"));
  assert.ok(root.querySelector(".lc-scrub-cursor"));

  barStage.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }),
  );
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip")?.textContent?.includes("11:15"));

  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip")?.textContent?.includes("00:00"));

  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip")?.textContent?.includes("23:59"));

  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);

  // Pointer scrubbing on timeline updates and clears on mouse leave
  barStage.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: 240,
      height: 28,
      right: 240,
      bottom: 28,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  barStage.dispatchEvent(
    new PointerEvent("pointerdown", { clientX: 60, pointerType: "touch", bubbles: true }),
  );
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip")?.textContent?.includes("06:00"));

  barStage.dispatchEvent(
    new PointerEvent("pointermove", { clientX: 180, pointerType: "mouse", bubbles: true }),
  );
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip")?.textContent?.includes("18:00"));

  barStage.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);

  // Day phase with armed flowering guard shows guard chip without duplication; unavailable lamp shows warn
  el.hass = {
    language: "de",
    states: { "light.blute_led": { state: "unavailable" } },
    callWS: async <T>(): Promise<T> =>
      ({
        ...payload,
        is_lights_on: true,
        actual_light_is_on: null,
        actual_light_unavailable: true,
      }) as T,
  };
  el.setConfig({ growbox: "Blütezelt", show_header: false });
  await settle(el);
  assert.ok(root.querySelector(".lc-chip.is-guard"));
  assert.ok(root.querySelector('[data-alert-id="lamp_unavailable"].is-warn'));
  assert.ok(
    root.querySelector(".lc-chip.is-lamp.is-warn")?.textContent?.includes("Nicht verfügbar"),
  );
});

test("Lit Light Cycle card renders gradual shift banner and supports cancelling shift", async () => {
  const serviceCalls: Array<{ domain: string; service: string; data: unknown; target: unknown }> =
    [];
  let shouldFail = false;
  const shiftPayload: LightCyclePayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Flower Tent",
    mode: "normal",
    is_lights_on: true,
    is_dimmable: true,
    lights_on_time: "06:30",
    lights_off_time: "18:30",
    lights_on_minutes: 390,
    hours_on: 12,
    hours_off: 12,
    status_entity_id: "sensor.flower_tent_controller_status",
    server_local_minutes: 600,
    lights_on_shift: {
      start_time: "06:00",
      current_time: "06:30",
      target_time: "08:00",
      max_minutes_per_day: 30,
      direction: "later",
      completed_steps: 1,
      total_steps: 4,
    },
  };

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Flower Tent", show_header: true },
    hass: createMockHass({
      payload: shiftPayload,
      callService: async (domain, service, data, target) => {
        if (shouldFail) throw new Error("cancel_failed");
        serviceCalls.push({ domain, service, data, target });
      },
    }).hass,
  });

  const root = el.shadowRoot!;
  const banner = root.querySelector('[data-lights-on-shift="true"]');
  assert.ok(banner);
  assert.ok(banner.textContent?.includes("06:30 → 08:00"));
  assert.ok(banner.textContent?.includes("1/4"));

  const cancelBtn = root.querySelector<HTMLButtonElement>('[data-cancel-shift="true"]');
  assert.ok(cancelBtn);
  assert.equal(cancelBtn.classList.contains("kc-btn-sm"), false);
  cancelBtn.click();
  await settle(el);
  assert.equal(serviceCalls.length, 1);
  assert.equal(serviceCalls[0].service, "shift_lights_on_time");
  assert.deepEqual(serviceCalls[0].data, { cancel: true });

  shouldFail = true;
  cancelBtn.click();
  await settle(el);
  assert.ok(root.querySelector(".lc-shift-error")?.textContent?.includes("cancel_failed"));
});

test("Lit Light Cycle card adjusts countdown for clock skew, preserves loaded data on refresh error, and honors suppress_redundant_alerts", async () => {
  vi.useFakeTimers();
  // Client clock is 15 minutes ahead of HA server clock
  vi.setSystemTime(Date.parse("2026-06-15T12:15:00Z"));

  let failNext = false;
  let calls = 0;
  const payload: LightCyclePayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Skew Tent",
    mode: "normal",
    is_lights_on: true,
    has_grow_light: true,
    actual_light_is_on: true,
    lights_on_time: "06:00",
    lights_off_time: "18:00",
    lights_on_minutes: 360,
    hours_on: 12,
    hours_off: 12,
    // Server time is 12:00 UTC, next transition is 12:10 UTC -> 10 min remaining (not 0 min!)
    server_now_utc: "2026-06-15T12:00:00Z",
    server_local_minutes: 720,
    next_transition_utc: "2026-06-15T12:10:00Z",
    next_transition_local: "12:10",
    next_transition_action: "off",
    thermal_shutoff_active: true,
    in_pre_dark_purge: true,
  };

  const el = await mountCard(KrautControlLightCycleCard, { settle: false });
  try {
    el.setConfig({ growbox: "Skew Tent", show_header: true, suppress_redundant_alerts: true });
    el.hass = createMockHass({
      states: { "sensor.st": { state: "optimal" } },
      callWS: () => {
        calls += 1;
        if (failNext) throw new Error("transient refresh error");
        return payload;
      },
    }).hass;
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;

    const root = el.shadowRoot!;
    // Server clock offset keeps the countdown accurate at 10 min instead of expiring early
    assert.ok(root.textContent?.includes("in 10 min"));
    // Cockpit-redundant alerts (thermal_shutoff, pre_dark_purge) are suppressed
    assert.equal(root.querySelector('[data-alert-id="thermal_shutoff"]'), null);
    assert.equal(root.querySelector('[data-alert-id="pre_dark_purge"]'), null);

    // 30s tick must NOT trigger premature boundary refresh while server time is 12:00:30 (< 12:10:02)
    await vi.advanceTimersByTimeAsync(30_000);
    await el.updateComplete;
    assert.equal(calls, 1);

    // Transient refresh failure preserves existing timeline & shows inline retry banner
    failNext = true;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await el.updateComplete;
    assert.ok(calls >= 2);
    assert.ok(
      root.querySelector(".lc-refresh-error")?.textContent?.includes("transient refresh error"),
    );
    assert.ok(root.querySelector("svg.lc-svg"));

    // Clicking Retry recovers and clears the inline error banner
    failNext = false;
    root.querySelector<HTMLButtonElement>(".lc-refresh-error .kc-retry-btn")!.click();
    await vi.advanceTimersByTimeAsync(10);
    await el.updateComplete;
    assert.equal(root.querySelector(".lc-refresh-error"), null);
  } finally {
    vi.useRealTimers();
  }
});

test("Lit Light Cycle card handles shift targeting/dismiss, a11y live region & alert roles, display-only setConfig, watch keys, and short-day ramp clamping", async () => {
  const serviceCalls: Array<{ domain: string; service: string; data: unknown; target: unknown }> =
    [];
  let wsCalls = 0;
  let pushCb = null as ((payload: unknown) => void) | null;
  let shouldFailCancel = true;

  const basePayload: LightCyclePayload = {
    found: true,
    language: "de",
    entry_id: "e_adv",
    growbox: "Blüte 1",
    mode: "normal",
    is_lights_on: false,
    has_grow_light: true,
    actual_light_is_on: true,
    dark_period_light_leak_guard: true,
    grow_light_entity_id: "light.external_led",
    next_transition_entity_id: "sensor.blute_1_next_light_transition",
    is_dimmable: true,
    lights_on_time: "08:00",
    lights_off_time: "08:30",
    lights_on_minutes: 480,
    hours_on: 0.5,
    effective_hours_on: 0.5,
    hours_off: 23.5,
    sunrise_ramp_minutes: 15,
    sunset_ramp_minutes: 15,
    pre_dark_purge_minutes: 10,
    quiet_hours_enabled: true,
    quiet_hours_start_minutes: 1320,
    quiet_hours_end_minutes: 420,
    server_local_minutes: 495,
    lights_on_shift: {
      start_time: "09:00",
      current_time: "08:00",
      target_time: "06:00",
      max_minutes_per_day: 30,
      direction: "earlier",
      completed_steps: 2,
      total_steps: 6,
    },
  };

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Blüte 1", show_header: true },
    hass: {
      language: "de",
      states: {},
      connection: {
        subscribeMessage: async (cb) => {
          pushCb = cb as (payload: unknown) => void;
          pushCb(basePayload);
          return () => {};
        },
      },
      callWS: async <T>() => {
        wsCalls += 1;
        return basePayload as T;
      },
      callService: async (domain, service, data, target) => {
        if (shouldFailCancel) throw new Error("shift_denied");
        serviceCalls.push({ domain, service, data, target });
      },
    },
  });

  const root = el.shadowRoot!;
  // Dynamic card size accounts for header + active danger alert + shift banner
  assert.equal(el.getCardSize(), 8);
  // Alerts render inside a persistently mounted polite live region without duplicate nested roles
  const alertLive = root.querySelector(".kc-live-region");
  assert.equal(alertLive?.getAttribute("role"), "status");
  assert.equal(alertLive?.getAttribute("aria-live"), "polite");
  assert.equal(alertLive?.classList.contains("is-empty"), false);
  const leakBanner = alertLive?.querySelector('[data-alert-id="light_leak"]');
  assert.ok(leakBanner);
  assert.equal(leakBanner.getAttribute("role"), null);
  assert.equal(leakBanner.getAttribute("aria-live"), null);
  // Short 30-min day clamps ramp overlays inside lit segment (<= 6.25 SVG units each)
  const sunriseW = Number(
    root.querySelector('rect[fill="url(#lc-sunrise-grad)"]')?.getAttribute("width"),
  );
  const sunsetW = Number(
    root.querySelector('rect[fill="url(#lc-sunset-grad)"]')?.getAttribute("width"),
  );
  assert.ok(sunriseW > 0 && sunriseW <= 6.3, `expected sunrise clamped <= 6.25, got ${sunriseW}`);
  assert.ok(sunsetW > 0 && sunsetW <= 6.3, `expected sunset clamped <= 6.25, got ${sunsetW}`);
  // Missing quiet_hours_start/end falls back cleanly via minutes (never "undefined")
  assert.ok(!(root.textContent || "").includes("undefined"));
  assert.ok((root.textContent || "").includes("22:00–07:00"));
  // German decimal ratio uses comma
  assert.ok((root.textContent || "").includes("(0,5/23,5)"));

  // Keyboard scrubbing updates persistent screen-reader live region outside role="img"
  const barStage = root.querySelector<HTMLElement>(".lc-bar-stage")!;
  const srLive = root.querySelector<HTMLElement>('[data-sr-live="true"]')!;
  assert.equal(srLive.getAttribute("role"), "status");
  assert.equal(srLive.textContent?.trim(), "");
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(srLive.textContent?.includes("08:30"));

  // Outside pointerdown dismisses touch scrub pill & clears sr-live
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);
  assert.equal(srLive.textContent?.trim(), "");

  // Shift cancel uses KrautControl-owned next_transition_entity_id (never external grow_light_entity_id)
  const cancelBtn = root.querySelector<HTMLButtonElement>('[data-cancel-shift="true"]')!;
  cancelBtn.click();
  await settle(el);
  const shiftErr = root.querySelector(".lc-shift-error");
  assert.ok(shiftErr?.textContent?.includes("shift_denied"));
  // Dismiss button clears shift error
  shiftErr!.querySelector<HTMLButtonElement>(".kc-alert-dismiss")!.click();
  await settle(el);
  assert.equal(root.querySelector(".lc-shift-error"), null);

  // Retry cancel succeeds targeting next_transition_entity_id
  shouldFailCancel = false;
  cancelBtn.click();
  await settle(el);
  assert.deepEqual(serviceCalls[0].target, {
    entity_id: "sensor.blute_1_next_light_transition",
  });

  // If ONLY external grow_light_entity_id exists (no KC-owned entities), Cancel button is hidden
  pushCb!({
    ...basePayload,
    next_transition_entity_id: null,
    status_entity_id: null,
    phase_entity_id: null,
    quiet_hours_entity_id: null,
  });
  await settle(el);
  assert.equal(root.querySelector('[data-cancel-shift="true"]'), null);

  // Push clearing lights_on_shift also auto-clears any stale _shiftError
  pushCb!({ ...basePayload, lights_on_shift: null });
  await settle(el);
  assert.equal(root.querySelector(".lc-shift-error"), null);

  // Display-only setConfig toggle updates card size without firing a fallback WS call
  el.setConfig({ growbox: "Blüte 1", show_header: false });
  await settle(el);
  assert.equal(wsCalls, 0);
  assert.equal(el.getCardSize(), 6); // 5 (no header) + 1 (light_leak)

  // Fallback mode: display-only setConfig does not refetch, while status lights_on_shift attr does
  let fallbackCalls = 0;
  const elFb = await mountCard(KrautControlLightCycleCard, { settle: false });
  const buildFbHass = (shiftAttr: unknown): HomeAssistant =>
    createMockHass({
      states: {
        "sensor.fb_status": {
          state: "optimal",
          attributes: { is_lights_on: true, lights_on_shift: shiftAttr },
        },
      },
      payload: () => {
        fallbackCalls += 1;
        return makeLightCyclePayload({
          entry_id: "fb1",
          growbox: "FB Tent",
          status_entity_id: "sensor.fb_status",
          hours_on: 12,
          hours_off: 12,
          lights_off_time: "18:00",
        });
      },
    }).hass;
  elFb.setConfig({ growbox: "FB Tent", show_header: true });
  elFb.hass = buildFbHass(null);
  await settle(elFb);
  assert.equal(fallbackCalls, 1);

  // Toggling show_header / suppress_redundant_alerts does not refetch
  elFb.setConfig({ growbox: "FB Tent", show_header: false, suppress_redundant_alerts: true });
  await settle(elFb);
  assert.equal(fallbackCalls, 1);

  // Changing lights_on_shift attribute (including max_minutes_per_day / total_steps) triggers fallback refresh
  elFb.hass = buildFbHass({
    current_time: "06:30",
    target_time: "08:00",
    completed_steps: 1,
    max_minutes_per_day: 30,
    total_steps: 4,
  });
  await settle(elFb);
  assert.equal(fallbackCalls, 2);

  elFb.hass = buildFbHass({
    current_time: "06:30",
    target_time: "08:00",
    completed_steps: 1,
    max_minutes_per_day: 15,
    total_steps: 8,
  });
  await settle(elFb);
  assert.equal(fallbackCalls, 3);

  // Pushing found: false while scrubbing clears active scrub pill cleanly (no synchronous blur hazard)
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip"));
  pushCb!({ found: false, language: "de", empty_message: "Entfernt" });
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);
  assert.ok(root.textContent?.includes("Entfernt"));
});

test("Lit Light Cycle card suppresses detached _cancelShift effects and persists empty alert live region", async () => {
  const notifications: string[] = [];
  const onNotif = (ev: Event): void => {
    notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onNotif);

  let wsCalls = 0;
  let resolveSvc!: () => void;
  let rejectSvc!: (err: Error) => void;
  const shiftPayload = makeLightCyclePayload({
    growbox: "Shift Detach Tent",
    status_entity_id: "sensor.shift_detach_status",
    lights_on_shift: {
      start_time: "06:00",
      current_time: "06:30",
      target_time: "08:00",
      max_minutes_per_day: 30,
      direction: "later",
      completed_steps: 1,
      total_steps: 4,
    },
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Shift Detach Tent", language: "en" },
    hass: createMockHass({
      callWS: () => {
        wsCalls += 1;
        return shiftPayload;
      },
      callService: () =>
        new Promise<void>((res, rej) => {
          resolveSvc = res;
          rejectSvc = rej;
        }),
    }).hass,
  });

  try {
    const root = el.shadowRoot!;
    // Empty alerts state keeps persistent .kc-live-region.is-empty mounted
    const liveRegion = root.querySelector(".kc-live-region");
    assert.ok(liveRegion);
    assert.equal(liveRegion.getAttribute("role"), "status");
    assert.equal(liveRegion.getAttribute("aria-live"), "polite");
    assert.equal(liveRegion.classList.contains("is-empty"), true);

    // Detach mid-_cancelShift (resolve): suppresses toast and fallback refresh
    const wsBefore = wsCalls;
    root.querySelector<HTMLButtonElement>('[data-cancel-shift="true"]')!.click();
    await settle(el);
    el.remove();
    resolveSvc();
    await settle(el);
    assert.equal(notifications.length, 0);
    assert.equal(wsCalls, wsBefore);

    // Reconnect clears busy flag; detach mid-_cancelShift (reject): suppresses _shiftError
    document.body.appendChild(el);
    await settle(el);
    const cancelBtn = root.querySelector<HTMLButtonElement>('[data-cancel-shift="true"]')!;
    assert.equal(cancelBtn.disabled, false);
    cancelBtn.click();
    await settle(el);
    el.remove();
    rejectSvc(new Error("detached shift cancel error"));
    await settle(el);
    assert.equal(root.querySelector(".lc-shift-error"), null);
  } finally {
    window.removeEventListener("hass-notification", onNotif);
  }
});
