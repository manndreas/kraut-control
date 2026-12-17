import assert from "node:assert/strict";
import test from "node:test";

import type { HomeAssistant, LightCyclePayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlLightCycleCard,
  splitIntervalSegments,
  splitWindowSegments,
  computeLightCycleGeometry,
  formatCountdownMinutes,
  formatLightLiveReadout,
  formatRampWindows,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
} = await import("../src/cards/light-cycle-card.ts");

test("light cycle pure geometry handles normal, overnight wrap, 0/24, 24/0, and countdowns", () => {
  assert.deepEqual(splitIntervalSegments(600, 720), [
    { startMin: 600, endMin: 1320 },
  ]);
  // Overnight wrap: 20:00 (1200) for 12h (720 min) -> [1200..1440] + [0..480]
  assert.deepEqual(splitIntervalSegments(1200, 720), [
    { startMin: 1200, endMin: 1440 },
    { startMin: 0, endMin: 480 },
  ]);
  assert.deepEqual(splitIntervalSegments(0, 1440), [
    { startMin: 0, endMin: 1440 },
  ]);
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
    computeMinutesUntilTransition(
      { found: true, language: "en", mode: "continuous_dark" },
      nowMs,
    ),
    null,
  );
});

test("Lit Light Cycle card hydrates via WS and renders 24h SVG, flowering guard, 0/24 & 24/0", async () => {
  assert.ok(customElements.get("kraut-control-light-cycle-card"));
  assert.ok(
    (window.customCards ?? []).some(
      (c) => c.type === "kraut-control-light-cycle-card",
    ),
  );
  assert.equal(
    KrautControlLightCycleCard.getStubConfig().type,
    "custom:kraut-control-light-cycle-card",
  );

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
      lights_off_minutes: 480,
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
      labels: {
        heading: "24h-Lichtzyklus",
        dark_period_protected: "Dunkelphase geschützt",
        lights_on_at: "Licht an um {time}",
        in_duration: "in {duration}",
        flowering_guard: "Blüte-Dunkelphasen-Schutz",
        ramp_label: "Sonnenauf-/untergangs-Rampe",
        purge_label: "Pre-Dark Purge",
        quiet_hours_label: "Nachtruhe",
        continuous_dark: "Dauerhaft dunkel (0/24) — kein Schaltzeitpunkt",
      },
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
      labels: {
        heading: "24h-Lichtzyklus",
        continuous_dark: "Dauerhaft dunkel (0/24) — kein Schaltzeitpunkt",
      },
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
    callWS: async <T,>(_msg: Record<string, unknown>): Promise<T> =>
      payloads[Math.min(callIdx++, payloads.length - 1)] as T,
  };

  const el = document.createElement(
    "kraut-control-light-cycle-card",
  ) as InstanceType<typeof KrautControlLightCycleCard>;
  document.body.appendChild(el);
  el.setConfig({ growbox: "Blütezelt", show_header: true });
  el.hass = hass;
  await settle(el);

  const root = el.shadowRoot!;
  const svgEl = root.querySelector("svg.lc-svg");
  assert.ok(svgEl);
  // W-09: Hour labels and live clock render as crisp HTML (not shrunken SVG <text>)
  assert.equal(svgEl.querySelectorAll("text").length, 0);
  const axisRow = root.querySelector(".lc-axis-row");
  assert.ok(axisRow);
  assert.ok(axisRow.textContent!.includes("00:00"));
  assert.ok(axisRow.textContent!.includes("12:00"));
  assert.ok(axisRow.textContent!.includes("24:00"));
  const nowBadge = root.querySelector(".lc-now-lbl");
  assert.ok(nowBadge?.textContent?.includes("15:48"));
  // W-08: Ramp overlay enforces minimum visual width (>= 18) for 20-min ramps
  const sunriseRect = svgEl.querySelector('rect[fill="url(#lc-sunrise-grad)"]');
  assert.ok(sunriseRect);
  assert.ok(Number(sunriseRect.getAttribute("width")) >= 18);
  // W-07: Pre-Dark Purge unified spelling + tooltips on technical chips
  assert.ok(root.textContent!.includes("Pre-Dark Purge"));
  assert.ok(root.querySelectorAll("kc-tooltip").length >= 4);
  assert.ok(root.textContent!.includes("Dunkelphase geschützt (12/12)"));
  assert.ok(root.textContent!.includes("Licht an um 20:00"));
  assert.ok(root.textContent!.includes("4 h 12 min"));
  assert.ok(root.textContent!.includes("Blüte-Dunkelphasen-Schutz"));
  assert.ok(root.textContent!.includes("Nachtruhe"));

  // Phase changes to drying -> card automatically refetches and shows 0/24 message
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

  el.remove();
});

test("Lit Light Cycle card avoids hass churn re-renders, handles asymmetric ramps and WS error backoff", async () => {
  let wsCalls = 0;
  let shouldFail = true;
  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.t_status": { state: "optimal", attributes: { is_lights_on: true } },
    },
    callWS: async <T,>(_msg: Record<string, unknown>): Promise<T> => {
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
        lights_off_minutes: 1080,
        hours_on: 12,
        hours_off: 12,
        sunrise_ramp_minutes: 0,
        sunset_ramp_minutes: 30,
        server_now_utc: "2026-07-15T12:00:00+00:00",
        server_local_minutes: 720,
        labels: { ramp_label: "Sunrise/Sunset ramp" },
      } as T;
    },
  };

  const el = document.createElement(
    "kraut-control-light-cycle-card",
  ) as InstanceType<typeof KrautControlLightCycleCard>;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Ramp Tent" });
    el.hass = hass;
    await settle(el);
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
    assert.match(txt, /Sunrise\/Sunset ramp:\s*30 min/);
    assert.doesNotMatch(txt, /Sunrise\/Sunset ramp:\s*0 min/);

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
  } finally {
    el.remove();
  }
});

test("formatLightLiveReadout formats read-only grow-light state & live wattage (W-60)", async () => {
  const onBinary = formatLightLiveReadout({
    found: true,
    language: "de",
    has_grow_light: true,
    is_dimmable: false,
    is_lights_on: true,
    actual_light_is_on: true,
    current_light_power_w: 74.6,
    labels: { state_on: "An", state_off: "Aus" },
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
    labels: { state_on: "On", state_off: "Off" },
  });
  assert.deepEqual(onDim, { isOn: true, text: "On · 60% · 148 W" });

  const offReadout = formatLightLiveReadout({
    found: true,
    language: "de",
    has_grow_light: true,
    actual_light_is_on: false,
    current_light_power_w: 0.0,
    labels: { state_on: "An", state_off: "Aus" },
  });
  assert.deepEqual(offReadout, { isOn: false, text: "Aus" });

  assert.equal(
    formatLightLiveReadout({ found: true, language: "en", has_grow_light: false }),
    null,
  );

  // Card renders read-only lamp chip and refreshes when quantized power sensor changes
  let wsCalls = 0;
  let watt = 75.0;
  const makeHass = (powerStr: string): HomeAssistant => ({
    language: "de",
    states: {
      "sensor.t_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.light_w": { state: powerStr },
    },
    callWS: async <T,>(): Promise<T> => {
      wsCalls += 1;
      return {
        found: true,
        entry_id: "e1",
        growbox: "Tent",
        language: "de",
        has_grow_light: true,
        is_dimmable: false,
        status_entity_id: "sensor.t_status",
        light_power_sensor_entity_id: "sensor.light_w",
        mode: "normal",
        is_lights_on: true,
        actual_light_is_on: true,
        current_light_power_w: watt,
        lights_on_time: "10:00",
        lights_off_time: "04:00",
        lights_on_minutes: 600,
        lights_off_minutes: 240,
        hours_on: 18,
        hours_off: 6,
        server_now_utc: "2026-12-17T12:00:00+00:00",
        server_local_minutes: 720,
        labels: { lamp_label: "Lampe", state_on: "An", state_off: "Aus" },
      } as T;
    },
  });

  const el = document.createElement(
    "kraut-control-light-cycle-card",
  ) as InstanceType<typeof KrautControlLightCycleCard>;
  document.body.appendChild(el);
  try {
    el.setConfig({ growbox: "Tent", show_header: false });
    el.hass = makeHass("75.0");
    await settle(el);
    assert.equal(wsCalls, 1);
    const chip = el.shadowRoot!.querySelector(".lc-chip.is-lamp.is-on");
    assert.ok(chip, "expected read-only lamp chip");
    assert.match(chip.textContent || "", /Lampe:\s*An · 75 W/);

    // Tiny sub-0.25 W noise does NOT refetch
    el.hass = makeHass("75.1");
    await settle(el);
    assert.equal(wsCalls, 1);

    // Meaningful wattage change refreshes readout live
    watt = 112.0;
    el.hass = makeHass("112.0");
    await settle(el);
    assert.equal(wsCalls, 2);
    assert.match(el.shadowRoot!.textContent || "", /Lampe:\s*An · 112 W/);
  } finally {
    el.remove();
  }
});

test("Lit Light Cycle card renders visible Genetics badge in header and dashboard modes (W-57)", async () => {
  const hass: HomeAssistant = {
    language: "de",
    states: {},
    callWS: async <T,>(): Promise<T> =>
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
        lights_off_minutes: 0,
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

  const el = document.createElement(
    "kraut-control-light-cycle-card",
  ) as InstanceType<typeof KrautControlLightCycleCard>;
  document.body.appendChild(el);
  try {
    // Header mode -> single genetics badge in .lc-header
    el.setConfig({ growbox: "Auto Tent", show_header: true });
    el.hass = hass;
    await settle(el);
    const headerBadges = el.shadowRoot!.querySelectorAll('[data-genetics-badge="true"]');
    assert.equal(headerBadges.length, 1);
    assert.ok(headerBadges[0].textContent?.includes("Autoflower"));
    assert.ok(headerBadges[0].classList.contains("is-auto"));

    // Dashboard (show_header: false) mode -> single genetics badge in .lc-badges
    el.setConfig({ growbox: "Auto Tent", show_header: false });
    await settle(el);
    const chipBadges = el.shadowRoot!.querySelectorAll('[data-genetics-badge="true"]');
    assert.equal(chipBadges.length, 1);
    assert.ok(chipBadges[0].textContent?.includes("Autoflower"));
  } finally {
    el.remove();
  }
});
