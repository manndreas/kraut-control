import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";

import {
  computeLightCycleGeometry,
  computeLiveLocalMinutes,
  computeMinutesUntilTransition,
  formatCountdownMinutes,
  formatLightLiveReadout,
  formatRampWindows,
  MIN_RAMP_VISUAL_W,
  splitIntervalSegments,
  splitWindowSegments,
} from "../src/cards/light_cycle/geometry.ts";
import {
  computeRampOverlayRects,
  KrautControlLightCycleCard,
  resolveNextTransitionAction,
} from "../src/cards/light_cycle/light-cycle-card.ts";
import type { HomeAssistant, LightCyclePayload } from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeLightCyclePayload } from "./fixtures/payloads.ts";

const FIXED_NOW_MS = Date.parse("2026-06-15T12:00:00Z");

const activeListenerDisposers = new Set<() => void>();

afterEach(() => {
  for (const dispose of activeListenerDisposers) {
    dispose();
  }
  activeListenerDisposers.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function pinClock(isoOrMs: string | number = FIXED_NOW_MS): number {
  const ms = typeof isoOrMs === "string" ? Date.parse(isoOrMs) : isoOrMs;
  vi.useFakeTimers();
  vi.setSystemTime(ms);
  return ms;
}

function requireShadowRoot(el: HTMLElement): ShadowRoot {
  const root = el.shadowRoot;
  assert.ok(root, "expected shadowRoot to be attached");
  return root;
}

function shadowText(el: HTMLElement): string {
  return requireShadowRoot(el).textContent ?? "";
}

function requireEl<T extends Element>(
  root: ParentNode,
  selector: string,
  ctor: abstract new (...args: never[]) => T,
): T {
  const node = root.querySelector(selector);
  assert.ok(node instanceof ctor, `expected element matching "${selector}"`);
  return node;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T | PromiseLike<T>) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value) => {
      if (resolveFn) resolveFn(value);
    },
    reject: (reason) => {
      if (rejectFn) rejectFn(reason);
    },
  };
}

function readDetailString(ev: Event, key: string): string | null {
  if (!(ev instanceof CustomEvent) || ev.detail === null || typeof ev.detail !== "object") {
    return null;
  }
  const value: unknown = Reflect.get(ev.detail, key);
  return typeof value === "string" ? value : null;
}

function captureWindowNotifications(): string[] {
  const messages: string[] = [];
  const handler = (ev: Event): void => {
    const message = readDetailString(ev, "message");
    if (message !== null) messages.push(message);
  };
  window.addEventListener("hass-notification", handler);
  activeListenerDisposers.add(() => {
    window.removeEventListener("hass-notification", handler);
  });
  return messages;
}

function captureMoreInfoIds(target: EventTarget): string[] {
  const entityIds: string[] = [];
  const handler = (ev: Event): void => {
    const entityId = readDetailString(ev, "entityId");
    if (entityId !== null) entityIds.push(entityId);
  };
  target.addEventListener("hass-more-info", handler);
  activeListenerDisposers.add(() => {
    target.removeEventListener("hass-more-info", handler);
  });
  return entityIds;
}

test("pure geometry, ramp overlay clamping, and transition helpers handle normal, wrap, 0/24, and 24/0 cycles", () => {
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
  assert.deepEqual(splitWindowSegments(300, 300), [{ startMin: 0, endMin: 1440 }]);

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

  // Short 20-min ramps receive MIN_RAMP_VISUAL_W boost on a 12h cycle
  const normalRects = computeRampOverlayRects(geom, 600);
  assert.equal(normalRects.sunrise.length, 1);
  assert.equal(normalRects.sunset.length, 1);
  assert.equal(normalRects.sunrise[0].width, MIN_RAMP_VISUAL_W);
  assert.equal(normalRects.sunset[0].width, MIN_RAMP_VISUAL_W);

  // Short 30-min asymmetric cycle clamps ramp overlays strictly inside lit segment without overlap
  const shortGeom = computeLightCycleGeometry({
    found: true,
    language: "en",
    mode: "normal",
    is_dimmable: true,
    lights_on_minutes: 480,
    hours_on: 0.5,
    sunrise_ramp_minutes: 10,
    sunset_ramp_minutes: 15,
  });
  const shortRects = computeRampOverlayRects(shortGeom, 600);
  assert.equal(shortRects.sunrise.length, 1);
  assert.equal(shortRects.sunset.length, 1);
  assert.ok(shortRects.sunrise[0].x + shortRects.sunrise[0].width <= shortRects.sunset[0].x + 1e-6);
  assert.deepEqual(computeRampOverlayRects(shortGeom, 0), { sunrise: [], sunset: [] });

  const darkGeom = computeLightCycleGeometry({
    found: true,
    language: "en",
    mode: "continuous_dark",
  });
  assert.equal(darkGeom.litSegments.length, 0);
  assert.deepEqual(computeRampOverlayRects(darkGeom, 600), { sunrise: [], sunset: [] });

  const contGeom = computeLightCycleGeometry({
    found: true,
    language: "en",
    mode: "continuous_light",
  });
  assert.deepEqual(contGeom.litSegments, [{ startMin: 0, endMin: 1440 }]);

  // Transition direction resolution: explicit beats inferred
  assert.equal(
    resolveNextTransitionAction({
      found: true,
      language: "en",
      is_lights_on: true,
      next_transition_action: "on",
    }),
    "on",
  );
  assert.equal(
    resolveNextTransitionAction({
      found: true,
      language: "en",
      is_lights_on: false,
      next_transition_action: "off",
    }),
    "off",
  );
  assert.equal(
    resolveNextTransitionAction({ found: true, language: "en", is_lights_on: true }),
    "off",
  );
  assert.equal(
    resolveNextTransitionAction({ found: true, language: "en", is_lights_on: false }),
    "on",
  );

  assert.equal(formatCountdownMinutes(0.2, undefined, "en"), "< 1 min");
  assert.equal(formatCountdownMinutes(0.2, undefined, "de"), "< 1\u00a0Min.");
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

test("loading skeleton, waiting state, static Lovelace metadata, and cold-start error recovery", async () => {
  pinClock();

  const stubCfg = KrautControlLightCycleCard.getStubConfig();
  assert.equal(stubCfg.show_header, true);
  const cfgForm = KrautControlLightCycleCard.getConfigForm();
  assert.ok(Array.isArray(cfgForm.schema));

  const el = await mountCard(KrautControlLightCycleCard);
  assert.equal(el.hass, null);
  assert.equal(el.getCardSize(), 6);
  const grid = el.getGridOptions();
  assert.deepEqual(grid, { columns: "full", rows: "auto" });
  grid.columns = "half";
  assert.deepEqual(el.getGridOptions(), { columns: "full", rows: "auto" });
  assert.ok(shadowText(el).includes("Waiting for KrautControl…"));

  // DE waiting copy before hass is assigned
  el.setConfig({ language: "de", show_header: true });
  await settle(el);
  assert.ok(shadowText(el).includes("Warten auf KrautControl…"));

  // Pending initial fetch renders accessible loading skeleton with header
  const pendingDe = createDeferred<LightCyclePayload>();
  const pendingEn = createDeferred<LightCyclePayload>();
  let wsCalls = 0;
  el.hass = createMockHass<LightCyclePayload>({
    language: "de",
    callWS: () => {
      wsCalls += 1;
      if (wsCalls === 1) return pendingDe.promise;
      if (wsCalls === 2) return pendingEn.promise;
      return makeLightCyclePayload({ growbox: "Recovered Tent" });
    },
  }).hass;
  await settle(el);
  assert.equal(wsCalls, 1);
  const root = requireShadowRoot(el);
  const skeleton = requireEl(root, ".kc-skeleton", HTMLElement);
  assert.equal(skeleton.getAttribute("aria-busy"), "true");
  assert.equal(skeleton.getAttribute("aria-label"), "Lichtzyklus wird geladen…");
  const header = requireEl(root, ".kc-card-header", HTMLElement);
  assert.ok(header.textContent?.includes("24-Std.-Lichtzyklus"));

  // Hiding header suppresses skeleton header and switches loading aria-label to EN
  el.setConfig({ language: "en", show_header: false });
  await settle(el);
  assert.equal(wsCalls, 2);
  assert.equal(root.querySelector(".kc-card-header"), null);
  assert.equal(
    requireEl(root, ".kc-skeleton", HTMLElement).getAttribute("aria-label"),
    "Loading light cycle…",
  );

  // Cold-start error collapses card size to 2 and exposes working Retry button
  pendingEn.reject(new Error("Initial load failed"));
  await settle(el);
  assert.equal(el.getCardSize(), 2);
  const errBox = requireEl(root, ".lc-error", HTMLElement);
  assert.ok(errBox.textContent?.includes("Initial load failed"));

  requireEl(root, ".kc-retry-btn", HTMLButtonElement).click();
  await settle(el);
  assert.equal(wsCalls, 3);
  assert.equal(root.querySelector(".lc-error"), null);
  assert.ok(root.querySelector("svg.lc-svg"));
});

test("hydrates via WS in DE, renders 24h SVG with sub-tracks and tooltips, and switches to 0/24 continuous dark", async () => {
  pinClock("2026-06-15T15:48:00Z");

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
      quiet_hours_active_now: false,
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
  const mock = createMockHass<LightCyclePayload>({
    language: "de",
    states: {
      "select.blutezelt_growth_phase": { state: "early_flower" },
      "sensor.blutezelt_controller_status": {
        state: "optimal",
        attributes: { is_lights_on: false },
      },
    },
    payload: () => payloads[Math.min(callIdx++, payloads.length - 1)],
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Blütezelt", show_header: true },
    hass: mock.hass,
  });

  const root = requireShadowRoot(el);
  const svgEl = requireEl(root, "svg.lc-svg", SVGSVGElement);
  // Hour labels and live clock render as crisp HTML (no SVG <text>, <title>, or <clipPath>)
  assert.equal(svgEl.querySelectorAll("text").length, 0);
  assert.equal(svgEl.querySelectorAll("title").length, 0);
  assert.equal(svgEl.querySelectorAll("clipPath").length, 0);

  const axisRow = requireEl(root, ".kc-x-axis", HTMLElement);
  for (const tick of ["00:00", "06:00", "12:00", "18:00", "24:00"]) {
    assert.ok(axisRow.textContent?.includes(tick), `expected axis tick ${tick}`);
  }
  assert.equal(requireEl(root, ".lc-now-lbl", HTMLElement).textContent?.trim(), "15:48");

  // Ramp overlays enforce minimum visual width (>= 18) for 20-min ramps
  const sunriseRect = requireEl(svgEl, 'rect[fill="url(#lc-sunrise-grad)"]', SVGRectElement);
  const sunsetRect = requireEl(svgEl, 'rect[fill="url(#lc-sunset-grad)"]', SVGRectElement);
  assert.equal(Number(sunriseRect.getAttribute("width")), MIN_RAMP_VISUAL_W);
  assert.equal(Number(sunsetRect.getAttribute("width")), MIN_RAMP_VISUAL_W);

  // Exact 4 tooltips: protected-dark phase pill + ramp + purge + quiet hours (no duplicate guard chip)
  const tooltips = root.querySelectorAll("kc-tooltip");
  assert.equal(tooltips.length, 4);
  assert.ok(root.querySelector(".lc-phase-pill kc-tooltip"));
  assert.equal(root.querySelector(".lc-chip.is-guard"), null);

  // Dedicated purge (1 segment) & quiet-hours (2 overnight-wrapped segments) sub-tracks
  assert.equal(root.querySelectorAll(".lc-subtrack").length, 2);
  assert.equal(root.querySelectorAll(".lc-subseg.is-purge").length, 1);
  assert.equal(root.querySelectorAll(".lc-subseg.is-quiet").length, 2);

  // Localized DE copy
  const text = shadowText(el);
  assert.ok(text.includes("Dunkelphase geschützt (12/12)"));
  assert.ok(text.includes("Licht an um 20:00"));
  assert.ok(text.includes("4\u00a0Std. 12\u00a0Min."));
  assert.ok(text.includes("Rampe: 20\u00a0Min."));
  assert.ok(text.includes("Vorentfeuchtung: 20\u00a0Min."));
  assert.ok(text.includes("Nachtruhe: 22:00–07:00 (ab 22:00)"));

  // Phase change to drying transitions cleanly to 0/24 continuous dark
  el.hass = {
    ...mock.hass,
    states: {
      "select.blutezelt_growth_phase": { state: "drying" },
      "sensor.blutezelt_controller_status": {
        state: "optimal",
        attributes: { is_lights_on: false },
      },
    },
  };
  await settle(el);
  assert.equal(mock.wsCalls.length, 2);
  assert.ok(shadowText(el).includes("Dauerhaft dunkel (0/24)"));
  assert.ok(shadowText(el).includes("Kein Schaltzeitpunkt"));
  assert.equal(root.querySelectorAll(".lc-subtrack").length, 0);
});

test("avoids hass churn re-renders, renders sunset-only asymmetric ramp, and backs off after WS error", async () => {
  pinClock("2026-07-15T12:00:00Z");

  let shouldFail = true;
  const mock = createMockHass<LightCyclePayload>({
    language: "en",
    states: {
      "sensor.t_status": { state: "optimal", attributes: { is_lights_on: true } },
    },
    callWS: () => {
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
      };
    },
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Ramp Tent" },
    hass: mock.hass,
  });
  assert.equal(mock.wsCalls.length, 1);

  // Rapid unrelated hass updates during error backoff must NOT storm WS
  el.hass = { ...mock.hass, states: { ...mock.hass.states, "sensor.unrelated": { state: "1" } } };
  el.hass = { ...mock.hass, states: { ...mock.hass.states, "sensor.unrelated": { state: "2" } } };
  await settle(el);
  assert.equal(mock.wsCalls.length, 1);

  // Explicit config change resets backoff & renders sunset-only 30 min ramp (never 0 min)
  shouldFail = false;
  el.setConfig({ growbox: "Ramp Tent", show_header: false });
  await settle(el);
  assert.equal(mock.wsCalls.length, 2);
  const txt = shadowText(el);
  assert.match(txt, /Ramp:\s*30 min/);
  assert.doesNotMatch(txt, /Ramp:\s*0 min/);

  // Unrelated hass update after load must NOT trigger WS or Lit requestUpdate
  const updateSpy = vi.spyOn(el, "requestUpdate");
  el.hass = { ...mock.hass, states: { ...mock.hass.states, "sensor.unrelated": { state: "3" } } };
  await settle(el);
  assert.equal(mock.wsCalls.length, 2);
  assert.equal(updateSpy.mock.calls.length, 0);
});

test("formatLightLiveReadout formats binary, dimmable, sub-10W, off-load, and unavailable states and card quantizes power jitter", async () => {
  pinClock("2026-12-17T12:00:00Z");

  assert.deepEqual(
    formatLightLiveReadout({
      found: true,
      language: "de",
      has_grow_light: true,
      is_dimmable: false,
      is_lights_on: true,
      actual_light_is_on: true,
      current_light_power_w: 74.6,
    }),
    { isOn: true, text: "An · 75 W" },
  );

  assert.deepEqual(
    formatLightLiveReadout({
      found: true,
      language: "en",
      has_grow_light: true,
      is_dimmable: true,
      actual_light_is_on: true,
      current_light_pct: 60,
      current_light_power_w: 148.2,
    }),
    { isOn: true, text: "On · 60% · 148 W" },
  );

  // Sub-10 W preserves 1 localized decimal; >= 9.95 W rounds to integer 10 W
  assert.deepEqual(
    formatLightLiveReadout({
      found: true,
      language: "en",
      has_grow_light: true,
      actual_light_is_on: true,
      current_light_power_w: 7.4,
    }),
    { isOn: true, text: "On · 7.4 W" },
  );
  assert.deepEqual(
    formatLightLiveReadout({
      found: true,
      language: "de",
      has_grow_light: true,
      actual_light_is_on: true,
      current_light_power_w: 7.4,
    }),
    { isOn: true, text: "An · 7,4 W" },
  );

  // Off suppresses sub-0.5 W standby noise but surfaces unexpected >= 0.5 W load
  assert.deepEqual(
    formatLightLiveReadout({
      found: true,
      language: "de",
      has_grow_light: true,
      actual_light_is_on: false,
      current_light_power_w: 0.3,
    }),
    { isOn: false, text: "Aus" },
  );
  assert.deepEqual(
    formatLightLiveReadout({
      found: true,
      language: "en",
      has_grow_light: true,
      actual_light_is_on: false,
      current_light_power_w: 5.2,
    }),
    { isOn: false, text: "Off · 5.2 W" },
  );

  assert.deepEqual(
    formatLightLiveReadout({
      found: true,
      language: "en",
      has_grow_light: true,
      actual_light_unavailable: true,
      current_light_power_w: 12.1,
    }),
    {
      isOn: false,
      isUnavailable: true,
      isMismatch: true,
      mismatchSeverity: "warn",
      text: "Unavailable · 12 W",
    },
  );

  assert.equal(
    formatLightLiveReadout({ found: true, language: "en", has_grow_light: false }),
    null,
  );

  // Card renders read-only non-button lamp chip when grow_light_entity_id is omitted
  // and only refreshes when quantized power sensor crosses threshold
  let wsCalls = 0;
  let watt = 75.0;
  const buildHass = (powerStr: string): HomeAssistant =>
    createMockHass<LightCyclePayload>({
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
          grow_light_entity_id: null,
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
  const root = requireShadowRoot(el);
  const chip = requireEl(root, "span.lc-chip.is-lamp.is-on", HTMLSpanElement);
  assert.equal(root.querySelector("button.lc-chip.is-lamp"), null);
  assert.match(chip.textContent ?? "", /Lampe:\s*An · 75 W/);

  // Tiny sub-0.25 W noise does NOT refetch
  el.hass = buildHass("75.1");
  await settle(el);
  assert.equal(wsCalls, 1);

  watt = 112.0;
  el.hass = buildHass("112.0");
  await settle(el);
  assert.equal(wsCalls, 2);
  assert.match(shadowText(el), /Lampe:\s*An · 112 W/);
});

test("renders single Genetics badge in header and dashboard modes for autoflower and photoperiod in EN/DE", async () => {
  pinClock("2026-12-17T12:00:00Z");

  let currentPayload: LightCyclePayload = {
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
  };

  const mock = createMockHass<LightCyclePayload>({
    language: "de",
    payload: () => currentPayload,
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Auto Tent", show_header: true },
    hass: mock.hass,
  });
  const root = requireShadowRoot(el);

  // Header mode: single autoflower badge with sprout icon placed inline above the 24h bar
  const headerBadges = root.querySelectorAll('[data-genetics-badge="true"]');
  assert.equal(headerBadges.length, 1);
  assert.ok(headerBadges[0].textContent?.includes("Autoflower"));
  assert.equal(headerBadges[0].classList.contains("is-auto"), true);
  assert.equal(headerBadges[0].querySelector("ha-icon")?.getAttribute("icon"), "mdi:sprout");
  assert.ok(root.querySelector("h2.kc-card-title"));
  assert.ok(root.querySelector(".kc-icon-badge"));
  const liveRow = requireEl(root, ".lc-live-row", HTMLElement);
  const timeline = requireEl(root, ".lc-timeline", HTMLElement);
  assert.ok(
    (liveRow.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    "Expected inline Lamp/Photoperiod pill row to render above the 24h timeline bar",
  );

  // Dashboard mode (show_header: false): single genetics badge in chip row
  el.setConfig({ growbox: "Auto Tent", show_header: false });
  await settle(el);
  const chipBadges = root.querySelectorAll('[data-genetics-badge="true"]');
  assert.equal(chipBadges.length, 1);
  assert.ok(chipBadges[0].textContent?.includes("Autoflower"));

  // Photoperiod DE -> EN locale parity
  currentPayload = { ...currentPayload, genetics_type: "photoperiod", language: "de" };
  el.setConfig({ growbox: "Photo Tent", show_header: true, language: "de" });
  await settle(el);
  const deBadge = requireEl(root, '[data-genetics-badge="true"]', HTMLElement);
  assert.ok(deBadge.textContent?.includes("Photoperiodisch"));
  assert.equal(deBadge.classList.contains("is-auto"), false);
  assert.equal(deBadge.querySelector("ha-icon")?.getAttribute("icon"), "mdi:sun-clock-outline");

  currentPayload = { ...currentPayload, language: "en" };
  el.setConfig({ growbox: "Photo Tent", show_header: true, language: "en" });
  await settle(el);
  const enBadge = requireEl(root, '[data-genetics-badge="true"]', HTMLElement);
  assert.ok(enBadge.textContent?.includes("Photoperiod"));
});

test("handles push subscriptions, ResizeObserver cursor snapping, not-found states, and defensive fallbacks", async () => {
  pinClock();

  class FakeResizeObserver {
    private readonly cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
    }
    observe(_target: Element): void {}
    unobserve(_target: Element): void {}
    disconnect(): void {}
    trigger(width: number): void {
      const entry: ResizeObserverEntry = {
        target: document.createElement("div"),
        contentRect: new DOMRect(0, 0, width, 28),
        borderBoxSize: [],
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      };
      this.cb([entry], this);
    }
  }
  const createdObservers: FakeResizeObserver[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class extends FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        super(cb);
        createdObservers.push(this);
      }
    },
  );

  const basePayload: LightCyclePayload = {
    found: true,
    language: "en",
    mode: "continuous_light",
    is_lights_on: true,
    hours_on: 24,
    hours_off: 0,
    server_local_minutes: 30,
  };

  const el = await mountCard(KrautControlLightCycleCard);
  // Defensive runtime handling for partial hass without callWS and null hass
  Reflect.set(el, "hass", { language: "en", states: {} });
  el.hass = null;

  const mock = createMockHass<LightCyclePayload>({
    language: "en",
    subscribe: true,
    payload: basePayload,
  });

  el.setConfig({ growbox: "Veg Tent", entity: "sensor.veg_status", show_header: true });
  el.hass = mock.hass;
  await settle(el);

  assert.equal(el.hass, mock.hass);
  assert.equal(mock.subMessages.length, 1);
  assert.equal(mock.subMessages[0].type, "kraut_control/subscribe_light_cycle");
  assert.equal(mock.subMessages[0].growbox, "Veg Tent");
  assert.equal(mock.subMessages[0].entity_id, "sensor.veg_status");

  const root = requireShadowRoot(el);
  assert.ok(shadowText(el).includes("Continuous light (24/0)"));
  assert.ok(shadowText(el).includes("No scheduled switch"));
  assert.ok(root.querySelector(".lc-phase-pill.is-day"));
  assert.equal(root.querySelector(".lc-tent-badge"), null);
  assert.ok(
    (requireEl(root, ".lc-now-lbl", HTMLElement).getAttribute("style") ?? "").includes("clamp("),
  );
  // Before ResizeObserver reports width, cursor falls back to CSS clamp()
  assert.ok(
    (requireEl(root, ".lc-now-cursor", HTMLElement).getAttribute("style") ?? "").includes("clamp("),
  );

  // Once ResizeObserver reports stage width, cursor snaps to exact px coordinate
  assert.ok(createdObservers.length >= 1);
  createdObservers[createdObservers.length - 1].trigger(480);
  await settle(el);
  const snappedStyle = requireEl(root, ".lc-now-cursor", HTMLElement).getAttribute("style") ?? "";
  assert.match(snappedStyle, /left:\d+(?:\.\d+)?px/);

  // Near end of day keeps smooth clamped label style
  mock.pushEvent({ ...basePayload, server_local_minutes: 1410 });
  await settle(el);
  assert.ok(
    (requireEl(root, ".lc-now-lbl", HTMLElement).getAttribute("style") ?? "").includes("clamp("),
  );

  // Not-found custom & default messages collapse card size to 2
  mock.pushEvent({ found: false, language: "en", empty_message: "Custom no growbox." });
  await settle(el);
  assert.ok(shadowText(el).includes("Custom no growbox."));
  assert.equal(el.getCardSize(), 2);

  mock.pushEvent({ found: false, language: "en" });
  await settle(el);
  assert.ok(shadowText(el).includes("No active KrautControl growbox found."));

  // Defensive undefined config + failing subscribe/fallback tears down prior subscription and renders error
  Reflect.apply(el.setConfig, el, [undefined]);
  el.hass = createMockHass<LightCyclePayload>({
    language: "en",
    subscribe: {
      subscribeMessage: async () => {
        throw new Error("no subscribe");
      },
    },
    callWS: () => {
      throw { code: "unknown_error", message: "Light cycle push failed" };
    },
  }).hass;
  await settle(el);
  assert.ok(
    requireEl(root, ".lc-error", HTMLElement).textContent?.includes("Light cycle push failed"),
  );
  assert.equal(mock.unsubscribed(), true);
});

test("evaluates full alert priority stack, suppress_redundant_alerts, and watched entity refreshes", async () => {
  pinClock();

  let payload: LightCyclePayload = {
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
    minutes_until_transition: 0.2,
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

  const baseStates: HomeAssistant["states"] = {
    "sensor.next_trans": { state: "18:00" },
    "binary_sensor.quiet": { state: "off" },
    "light.main_grow": { state: "on", attributes: { brightness: 255 } },
  };

  const wsMsgs: Array<Record<string, unknown>> = [];
  const buildHass = (states: HomeAssistant["states"]): HomeAssistant =>
    createMockHass<LightCyclePayload>({
      language: "en",
      states,
      callWS: (msg) => {
        wsMsgs.push(msg);
        return payload;
      },
    }).hass;

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { entity: "sensor.custom_status", show_header: true },
    hass: buildHass(baseStates),
  });

  assert.equal(wsMsgs[0].entity_id, "sensor.custom_status");
  const root = requireShadowRoot(el);
  const txt = shadowText(el);
  assert.ok(txt.includes("Day period (0/24)"));
  assert.ok(!txt.includes("Day period (0/24) · 75%"));
  assert.ok(txt.includes("Lights off at 18:00"));
  assert.ok(txt.includes("in < 1 min"));
  assert.ok(txt.includes("15 / 30 min"));
  assert.ok(root.querySelector('[data-alert-id="thermal_shutoff"].is-danger'));
  assert.ok(root.querySelector('[data-alert-id="inspection"].is-warn'));
  assert.ok(root.querySelector('[data-alert-id="pre_dark_purge"].is-info'));
  // Thermal shutoff suppresses redundant thermal_dim AND lamp_off_day mismatch
  assert.equal(root.querySelector('[data-alert-id="thermal_dim"]'), null);
  assert.equal(root.querySelector('[data-alert-id="lamp_off_day"]'), null);
  assert.ok(root.querySelector(".lc-subseg.is-purge.is-active"));
  assert.ok(root.querySelector(".lc-chip.is-lamp:not(.is-on)"));

  // Unguarded dark period with lamp on -> lamp_on_dark warn + thermal_dim warn
  payload = {
    found: true,
    language: "en",
    entry_id: "e2",
    genetics_type: "photoperiod",
    mode: "normal",
    is_lights_on: false,
    has_grow_light: true,
    actual_light_is_on: true,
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
  el.hass = buildHass({ ...baseStates, "sensor.next_trans": { state: "06:00" } });
  await settle(el);
  assert.equal(wsMsgs.length, 2);
  assert.ok(shadowText(el).includes("Dark period (12/12)"));
  assert.ok(root.querySelector('[data-alert-id="lamp_on_dark"].is-warn'));
  assert.ok(root.querySelector('[data-alert-id="thermal_dim"].is-warn'));
  assert.ok(root.querySelector(".lc-chip.is-lamp.is-warn"));
  assert.equal(root.querySelector(".lc-countdown"), null);

  // suppress_redundant_alerts keeps non-redundant lamp_on_dark & thermal_dim visible
  el.setConfig({
    entity: "sensor.custom_status",
    show_header: false,
    suppress_redundant_alerts: true,
  });
  await settle(el);
  assert.ok(root.querySelector('[data-alert-id="lamp_on_dark"].is-warn'));
  assert.ok(root.querySelector('[data-alert-id="thermal_dim"].is-warn'));

  // Flowering dark-period guard flags light_leak as danger even if inspection_light_active is true
  payload = {
    ...payload,
    dark_period_light_leak_guard: true,
    inspection_light_active: true,
    thermal_dimming_active: false,
  };
  el.setConfig({
    entity: "sensor.custom_status",
    show_header: false,
    suppress_redundant_alerts: false,
  });
  el.hass = buildHass({
    ...baseStates,
    "sensor.next_trans": { state: "06:00" },
    "binary_sensor.quiet": { state: "on" },
  });
  await settle(el);
  assert.equal(wsMsgs.length, 3);
  assert.ok(root.querySelector('[data-alert-id="light_leak"].is-danger'));
  assert.ok(root.querySelector(".lc-chip.is-lamp.is-error.is-danger"));

  // Day period with lamp off (and no thermal shutoff) triggers lamp_off_day warn
  payload = {
    ...payload,
    is_lights_on: true,
    actual_light_is_on: false,
    inspection_light_active: false,
  };
  el.hass = buildHass({
    ...baseStates,
    "sensor.next_trans": { state: "06:00" },
    "binary_sensor.quiet": { state: "on" },
    "light.main_grow": { state: "off", attributes: { brightness: 0 } },
  });
  await settle(el);
  assert.equal(wsMsgs.length, 4);
  assert.ok(root.querySelector('[data-alert-id="lamp_off_day"].is-warn'));
  assert.ok(root.querySelector(".lc-chip.is-lamp.is-warn"));

  // Brightness change on watched grow light also triggers refresh
  el.hass = buildHass({
    ...baseStates,
    "sensor.next_trans": { state: "06:00" },
    "binary_sensor.quiet": { state: "on" },
    "light.main_grow": { state: "off", attributes: { brightness: 128 } },
  });
  await settle(el);
  assert.equal(wsMsgs.length, 5);
});

test("periodic timer refetches after transition boundary in fallback and push modes and unsubscribes on null hass", async () => {
  const startMs = pinClock("2026-12-17T12:00:00Z");

  // 1. Fallback mode boundary refresh
  const fallbackMock = createMockHass<LightCyclePayload>({
    language: "en",
    payload: () => ({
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
    }),
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    hass: fallbackMock.hass,
    settle: false,
  });
  await vi.advanceTimersByTimeAsync(10);
  assert.equal(fallbackMock.wsCalls.length, 1);

  // At +30s: still before transition (45s) -> no refetch
  await vi.advanceTimersByTimeAsync(30_000);
  assert.equal(fallbackMock.wsCalls.length, 1);

  // At +60s: past transition + 2s grace -> timer triggers refetch
  await vi.advanceTimersByTimeAsync(30_000);
  assert.equal(fallbackMock.wsCalls.length, 2);
  el.remove();

  // 2. Push mode boundary refresh + null hass teardown
  const pushStartMs = pinClock("2026-12-17T12:00:00Z");
  const pushPayload: LightCyclePayload = {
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
    next_transition_utc: new Date(pushStartMs + 40_000).toISOString(),
    next_transition_local: "18:00",
    next_transition_action: "off",
    server_local_minutes: 720,
  };
  const pushMock = createMockHass<LightCyclePayload>({
    language: "de",
    subscribe: true,
    payload: pushPayload,
    callWS: () => ({
      ...pushPayload,
      is_lights_on: false,
      next_transition_utc: new Date(pushStartMs + 12 * 3_600_000).toISOString(),
    }),
  });

  const elPush = await mountCard(KrautControlLightCycleCard, {
    config: { language: "de" },
    settle: false,
  });
  elPush.hass = pushMock.hass;
  await vi.advanceTimersByTimeAsync(10);
  await elPush.updateComplete;

  const pushRoot = requireShadowRoot(elPush);
  const barStage = requireEl(pushRoot, ".lc-bar-stage", HTMLElement);
  assert.ok((barStage.getAttribute("aria-label") ?? "").includes("06:00–18:00"));
  assert.equal(pushRoot.querySelector("clipPath"), null);
  assert.equal(pushMock.wsCalls.length, 0);

  await vi.advanceTimersByTimeAsync(60_000);
  assert.equal(pushMock.wsCalls.length, 1);
  assert.equal(pushMock.unsubscribed(), false);

  elPush.hass = null;
  assert.equal(pushMock.unsubscribed(), true);
});

test("guards stale out-of-order fetch resolutions and rejections across config switches", async () => {
  pinClock("2026-12-17T12:00:00Z");

  const req1 = createDeferred<LightCyclePayload>();
  const req2 = createDeferred<LightCyclePayload>();
  let callNum = 0;
  const elStale = await mountCard(KrautControlLightCycleCard, {
    hass: createMockHass<LightCyclePayload>({
      language: "en",
      callWS: () => {
        callNum += 1;
        if (callNum === 1) return req1.promise;
        if (callNum === 2) return req2.promise;
        return {
          found: true,
          language: "en",
          mode: "continuous_dark",
          server_local_minutes: 720,
        };
      },
    }).hass,
    settle: false,
  });
  elStale.setConfig({ growbox: "G2" });
  elStale.setConfig({ growbox: "G3" });
  req1.resolve({ found: false, language: "en", empty_message: "STALE" });
  req2.reject(new Error("STALE ERR"));
  await vi.advanceTimersByTimeAsync(20);
  await elStale.updateComplete;
  assert.ok(shadowText(elStale).includes("Continuous dark (0/24)"));

  // Timer tick without next_transition_utc does not refetch
  await vi.advanceTimersByTimeAsync(30_000);
  assert.equal(callNum, 3);
});

test("compensates countdown for client/server clock skew and preserves timeline on transient refresh error", async () => {
  // Client clock is 15 minutes ahead of HA server clock
  pinClock("2026-06-15T12:15:00Z");

  let failNext = false;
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

  const mock = createMockHass<LightCyclePayload>({
    language: "en",
    states: { "sensor.st": { state: "optimal" } },
    callWS: () => {
      if (failNext) throw new Error("transient refresh error");
      return payload;
    },
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Skew Tent", show_header: true, suppress_redundant_alerts: true },
    hass: mock.hass,
    settle: false,
  });
  await vi.advanceTimersByTimeAsync(10);
  await el.updateComplete;

  const root = requireShadowRoot(el);
  assert.ok(shadowText(el).includes("in 10 min"));
  assert.equal(root.querySelector('[data-alert-id="thermal_shutoff"]'), null);
  assert.equal(root.querySelector('[data-alert-id="pre_dark_purge"]'), null);

  // 30s tick must NOT trigger premature boundary refresh while server time is 12:00:30 (< 12:10:02)
  await vi.advanceTimersByTimeAsync(30_000);
  await el.updateComplete;
  assert.equal(mock.wsCalls.length, 1);

  // Crossing boundary with transient refresh failure preserves existing timeline & shows inline retry banner
  failNext = true;
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  await el.updateComplete;
  assert.equal(mock.wsCalls.length, 2);
  assert.ok(
    requireEl(root, ".lc-refresh-error", HTMLElement).textContent?.includes(
      "transient refresh error",
    ),
  );
  assert.ok(root.querySelector("svg.lc-svg"));

  // Clicking inline Retry recovers and clears the refresh error banner
  failNext = false;
  requireEl(root, ".lc-refresh-error .kc-retry-btn", HTMLButtonElement).click();
  await vi.advanceTimersByTimeAsync(10);
  await el.updateComplete;
  assert.equal(mock.wsCalls.length, 3);
  assert.equal(root.querySelector(".lc-refresh-error"), null);
});

test("supports more-info drilldown, quiet-hours active/next copy, unavailable lamp warn, and armed flowering guard chip", async () => {
  pinClock();

  let failOnce = true;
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
    quiet_hours_active_now: true,
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
    quiet_hours_start_minutes: 1320,
    quiet_hours_end_minutes: 420,
    dark_period_light_leak_guard: true,
    server_local_minutes: 720,
  };

  const el = new KrautControlLightCycleCard();
  const moreInfoIds = captureMoreInfoIds(el);

  const mock = createMockHass<LightCyclePayload>({
    language: "de",
    callWS: () => {
      if (failOnce) {
        failOnce = false;
        throw new Error("Temporary WS error");
      }
      return payload;
    },
  });

  await mountCard(el, {
    config: { growbox: "Blütezelt", show_header: true },
    hass: mock.hass,
  });

  const root = requireShadowRoot(el);
  requireEl(root, ".kc-retry-btn", HTMLButtonElement).click();
  await settle(el);
  assert.equal(mock.wsCalls.length, 2);

  // Header shows phase_label badge; active quiet hours says "aktiv bis 07:00"
  assert.ok(requireEl(root, ".lc-phase-badge", HTMLElement).textContent?.includes("Frühe Blüte"));
  assert.ok(shadowText(el).includes("Nachtruhe: 22:00–07:00 (aktiv bis 07:00)"));

  // Light-leak danger alert + clickable lamp & quiet-hours drilldown buttons
  assert.ok(root.querySelector('[data-alert-id="light_leak"].is-danger'));
  requireEl(root, "button.lc-chip.is-lamp.is-danger", HTMLButtonElement).click();
  requireEl(root, "button.lc-legend-btn", HTMLButtonElement).click();
  assert.deepEqual(moreInfoIds, ["light.blute_led", "switch.blute_quiet"]);

  // Day phase with armed flowering guard shows guard chip without duplication; unavailable lamp shows warn
  el.hass = createMockHass<LightCyclePayload>({
    language: "de",
    states: { "light.blute_led": { state: "unavailable" } },
    payload: {
      ...payload,
      is_lights_on: true,
      actual_light_is_on: null,
      actual_light_unavailable: true,
      quiet_hours_entity_id: null,
    },
  }).hass;
  el.setConfig({ growbox: "Blütezelt", show_header: false });
  await settle(el);
  assert.ok(root.querySelector(".lc-chip.is-guard"));
  assert.ok(root.querySelector('[data-alert-id="lamp_unavailable"].is-warn'));
  assert.ok(
    requireEl(root, ".lc-chip.is-lamp.is-warn", HTMLElement).textContent?.includes(
      "Nicht verfügbar",
    ),
  );
  // Without quiet_hours_entity_id, legend renders plain text instead of drilldown button
  assert.equal(root.querySelector("button.lc-legend-btn"), null);

  // EN quiet-hours active_now true vs false copy parity
  el.hass = createMockHass<LightCyclePayload>({
    language: "en",
    payload: {
      ...payload,
      language: "en",
      is_lights_on: true,
      actual_light_is_on: true,
      quiet_hours_active_now: true,
      quiet_hours_entity_id: null,
    },
  }).hass;
  el.setConfig({ growbox: "Flower EN", show_header: false, language: "en" });
  await settle(el);
  assert.ok(shadowText(el).includes("Quiet hours: 22:00–07:00 (active until 07:00)"));
});

test("exposes ARIA slider contract and supports keyboard, pointer capture, and blur timeline scrubbing", async () => {
  pinClock();

  const payload: LightCyclePayload = {
    found: true,
    language: "de",
    entry_id: "ux1",
    growbox: "Blütezelt",
    mode: "normal",
    is_lights_on: false,
    is_dimmable: true,
    lights_on_time: "20:00",
    lights_off_time: "08:00",
    lights_on_minutes: 1200,
    hours_on: 12,
    hours_off: 12,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 20,
    quiet_hours_enabled: true,
    quiet_hours_active_now: true,
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
    quiet_hours_start_minutes: 1320,
    quiet_hours_end_minutes: 420,
    dark_period_light_leak_guard: true,
    server_local_minutes: 720,
  };

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Blütezelt", show_header: true },
    hass: createMockHass<LightCyclePayload>({ language: "de", payload }).hass,
  });
  const root = requireShadowRoot(el);

  // Full ARIA slider contract on the 24h timeline stage
  const barStage = requireEl(root, ".lc-bar-stage", HTMLElement);
  const srLive = requireEl(root, '[data-sr-live="true"]', HTMLElement);
  assert.equal(barStage.getAttribute("dir"), "ltr");
  assert.equal(barStage.getAttribute("role"), "slider");
  assert.equal(barStage.getAttribute("tabindex"), "0");
  assert.equal(barStage.getAttribute("aria-orientation"), "horizontal");
  assert.equal(barStage.getAttribute("aria-valuemin"), "0");
  assert.equal(barStage.getAttribute("aria-valuemax"), "1439");
  assert.equal(barStage.getAttribute("aria-valuenow"), "720");
  assert.equal(barStage.getAttribute("aria-valuetext"), "12:00 · Dunkelphase geschützt");
  assert.equal(srLive.getAttribute("role"), "status");
  assert.equal(srLive.textContent?.trim(), "");

  // Keyboard scrubbing: ArrowRight (+15m), Shift+ArrowLeft (-60m), PageUp (+60m), PageDown (-60m)
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("12:15"));
  assert.ok(root.querySelector(".lc-scrub-cursor"));
  assert.equal(barStage.getAttribute("aria-valuenow"), "735");
  assert.ok(srLive.textContent?.includes("12:15"));

  // Modifier keys (Ctrl/Alt/Meta) are ignored
  barStage.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, bubbles: true }),
  );
  await settle(el);
  assert.equal(barStage.getAttribute("aria-valuenow"), "735");

  barStage.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }),
  );
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("11:15"));

  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("12:15"));

  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("11:15"));

  // Home (00:00) & midnight wrap backwards (-15m -> 23:45 in lit + quiet hours)
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("00:00"));
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await settle(el);
  const wrapBackTip = requireEl(root, ".lc-scrub-tip", HTMLElement).textContent ?? "";
  assert.ok(wrapBackTip.includes("23:45"));
  assert.ok(wrapBackTip.includes("Tagphase"));
  assert.ok(wrapBackTip.includes("Nachtruhe"));

  // End (23:59) & midnight wrap forward (+15m -> 00:14)
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("23:59"));
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("00:14"));

  // Escape dismisses scrub & stops propagation when active, but bubbles when inactive
  let bubbledEscapes = 0;
  const onParentKey = (ev: Event): void => {
    if (ev instanceof KeyboardEvent && ev.key === "Escape") bubbledEscapes += 1;
  };
  root.addEventListener("keydown", onParentKey);
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);
  assert.equal(srLive.textContent?.trim(), "");
  assert.equal(bubbledEscapes, 0);

  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(bubbledEscapes, 1);
  root.removeEventListener("keydown", onParentKey);

  // Pointer scrubbing with real DOMRect + pointer capture + sunrise/sunset/purge tags
  vi.spyOn(barStage, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 240, 28));
  const capturedIds: number[] = [];
  const releasedIds: number[] = [];
  barStage.setPointerCapture = (id: number) => {
    capturedIds.push(id);
  };
  barStage.hasPointerCapture = (id: number) =>
    capturedIds.includes(id) && !releasedIds.includes(id);
  barStage.releasePointerCapture = (id: number) => {
    releasedIds.push(id);
  };

  // x = 78 / 240 -> 07:48 (Tagphase + Sonnenuntergang + Vorentfeuchtung)
  barStage.dispatchEvent(
    new PointerEvent("pointerdown", {
      clientX: 78,
      pointerId: 7,
      pointerType: "touch",
      bubbles: true,
    }),
  );
  await settle(el);
  const sunsetTip = requireEl(root, ".lc-scrub-tip", HTMLElement).textContent ?? "";
  assert.ok(sunsetTip.includes("07:48"));
  assert.ok(sunsetTip.includes("Sonnenuntergang"));
  assert.ok(sunsetTip.includes("Vorentfeuchtung"));
  assert.deepEqual(capturedIds, [7]);

  // x = 201 / 240 -> 20:06 (Tagphase + Sonnenaufgang)
  barStage.dispatchEvent(
    new PointerEvent("pointermove", {
      clientX: 201,
      pointerId: 7,
      pointerType: "touch",
      buttons: 1,
      bubbles: true,
    }),
  );
  await settle(el);
  const sunriseTip = requireEl(root, ".lc-scrub-tip", HTMLElement).textContent ?? "";
  assert.ok(sunriseTip.includes("20:06"));
  assert.ok(sunriseTip.includes("Sonnenaufgang"));

  // pointercancel releases pointer capture and dismisses scrub pill
  barStage.dispatchEvent(
    new PointerEvent("pointercancel", { pointerId: 7, pointerType: "touch", bubbles: true }),
  );
  await settle(el);
  assert.deepEqual(releasedIds, [7]);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);

  // Mouse move & leave scrub cycle + blur dismissal
  barStage.dispatchEvent(
    new PointerEvent("pointermove", { clientX: 180, pointerType: "mouse", bubbles: true }),
  );
  await settle(el);
  assert.ok(requireEl(root, ".lc-scrub-tip", HTMLElement).textContent?.includes("18:00"));
  barStage.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse", bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);

  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip"));
  barStage.dispatchEvent(new FocusEvent("blur"));
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);
});

test("renders gradual shift banner in EN, guards in-flight cancel, dispatches service with target, emits toast, and surfaces errors", async () => {
  pinClock();
  const notifications = captureWindowNotifications();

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

  let nextDeferred: Deferred<void> | null = createDeferred<void>();
  const mock = createMockHass<LightCyclePayload>({
    language: "en",
    payload: shiftPayload,
    callService: async () => {
      if (nextDeferred) {
        await nextDeferred.promise;
      }
    },
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Flower Tent", show_header: true },
    hass: mock.hass,
  });

  const root = requireShadowRoot(el);
  const banner = requireEl(root, '[data-lights-on-shift="true"]', HTMLElement);
  assert.equal(banner.getAttribute("role"), "status");
  assert.ok(banner.textContent?.includes("06:30 → 08:00"));
  assert.ok(banner.textContent?.includes("step 1/4 (30 min/d)"));

  const cancelBtn = requireEl(root, '[data-cancel-shift="true"]', HTMLButtonElement);
  assert.equal(cancelBtn.classList.contains("kc-btn-sm"), false);
  assert.equal(cancelBtn.disabled, false);

  // Clicking cancel enters busy state and ignores concurrent duplicate click
  const wsCallsBefore = mock.wsCalls.length;
  cancelBtn.click();
  await settle(el);
  assert.equal(cancelBtn.disabled, true);
  assert.ok(cancelBtn.textContent?.includes("Canceling…"));
  cancelBtn.click();
  assert.equal(mock.serviceCalls.length, 1);

  nextDeferred.resolve(undefined);
  await settle(el);
  assert.equal(cancelBtn.disabled, false);
  assert.equal(mock.serviceCalls[0].domain, "kraut_control");
  assert.equal(mock.serviceCalls[0].service, "shift_lights_on_time");
  assert.deepEqual(mock.serviceCalls[0].serviceData, { cancel: true });
  assert.deepEqual(mock.serviceCalls[0].target, {
    entity_id: "sensor.flower_tent_controller_status",
  });
  assert.deepEqual(notifications, ["Gradual light-schedule shift canceled."]);
  // Fallback (non-subscribed) mode refreshes WS after successful cancel
  assert.equal(mock.wsCalls.length, wsCallsBefore + 1);

  // Rejected service call surfaces localized error banner
  nextDeferred = createDeferred<void>();
  cancelBtn.click();
  nextDeferred.reject(new Error("cancel_failed"));
  await settle(el);
  const errEl = requireEl(root, ".lc-shift-error", HTMLElement);
  assert.ok(errEl.textContent?.includes("Could not cancel shift:"));
  assert.ok(errEl.textContent?.includes("cancel_failed"));
});

test("handles DE shift targeting, error dismiss, a11y live region roles, and short-day ramp clamping", async () => {
  pinClock();
  const notifications = captureWindowNotifications();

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

  const mock = createMockHass<LightCyclePayload>({
    language: "de",
    subscribe: true,
    payload: basePayload,
    callService: async () => {
      if (shouldFailCancel) throw new Error("shift_denied");
    },
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Blüte 1", show_header: true },
    hass: mock.hass,
  });

  const root = requireShadowRoot(el);
  // Dynamic card size accounts for header (6) + active danger alert (1) + shift banner (1)
  assert.equal(el.getCardSize(), 8);

  // Alerts render inside a persistently mounted polite live region without duplicate nested roles
  const alertLive = requireEl(root, ".kc-live-region", HTMLElement);
  assert.equal(alertLive.getAttribute("role"), "status");
  assert.equal(alertLive.getAttribute("aria-live"), "polite");
  assert.equal(alertLive.classList.contains("is-empty"), false);
  const leakBanner = requireEl(alertLive, '[data-alert-id="light_leak"]', HTMLElement);
  assert.equal(leakBanner.getAttribute("role"), null);
  assert.equal(leakBanner.getAttribute("aria-live"), null);

  // Short 30-min day clamps ramp overlays inside lit segment (<= 6.25 SVG units each, no overlap)
  const sunriseRect = requireEl(root, 'rect[fill="url(#lc-sunrise-grad)"]', SVGRectElement);
  const sunsetRect = requireEl(root, 'rect[fill="url(#lc-sunset-grad)"]', SVGRectElement);
  const sunriseX = Number(sunriseRect.getAttribute("x"));
  const sunriseW = Number(sunriseRect.getAttribute("width"));
  const sunsetX = Number(sunsetRect.getAttribute("x"));
  const sunsetW = Number(sunsetRect.getAttribute("width"));
  assert.ok(sunriseW > 0 && sunriseW <= 6.25 + 1e-6, `expected sunrise <= 6.25, got ${sunriseW}`);
  assert.ok(sunsetW > 0 && sunsetW <= 6.25 + 1e-6, `expected sunset <= 6.25, got ${sunsetW}`);
  assert.ok(sunriseX + sunriseW <= sunsetX + 1e-6, "sunrise and sunset ramps must not overlap");

  // Missing quiet_hours_start/end falls back cleanly via minutes (never "undefined")
  const text = shadowText(el);
  assert.ok(!text.includes("undefined"));
  assert.ok(text.includes("22:00–07:00"));
  assert.ok(text.includes("(0,5/23,5)"));
  assert.ok(text.includes("Lichtverschiebung aktiv: 08:00 → 06:00 · Schritt 2/6"));

  // Keyboard scrubbing updates sr-live; outside pointerdown dismisses scrub & clears sr-live
  const barStage = requireEl(root, ".lc-bar-stage", HTMLElement);
  const srLive = requireEl(root, '[data-sr-live="true"]', HTMLElement);
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(srLive.textContent?.includes("08:30"));

  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);
  assert.equal(srLive.textContent?.trim(), "");

  // Shift cancel targets KrautControl-owned next_transition_entity_id (never external grow_light_entity_id)
  const cancelBtn = requireEl(root, '[data-cancel-shift="true"]', HTMLButtonElement);
  assert.ok(cancelBtn.textContent?.includes("Verschiebung abbrechen"));
  cancelBtn.click();
  await settle(el);
  const shiftErr = requireEl(root, ".lc-shift-error", HTMLElement);
  assert.ok(shiftErr.textContent?.includes("Verschiebung konnte nicht abgebrochen werden:"));
  assert.ok(shiftErr.textContent?.includes("shift_denied"));

  requireEl(shiftErr, ".kc-alert-dismiss", HTMLButtonElement).click();
  await settle(el);
  assert.equal(root.querySelector(".lc-shift-error"), null);

  // Retry cancel succeeds in push mode -> emits DE toast and does NOT trigger redundant fallback callWS
  shouldFailCancel = false;
  cancelBtn.click();
  await settle(el);
  assert.equal(mock.serviceCalls.length, 2);
  assert.deepEqual(mock.serviceCalls[1].target, {
    entity_id: "sensor.blute_1_next_light_transition",
  });
  assert.deepEqual(notifications, ["Schrittweise Lichtverschiebung abgebrochen."]);
  assert.equal(mock.wsCalls.length, 0);

  // If ONLY external grow_light_entity_id exists (no KC-owned entities), Cancel button is hidden
  mock.pushEvent({
    ...basePayload,
    next_transition_entity_id: null,
    status_entity_id: null,
    phase_entity_id: null,
    quiet_hours_entity_id: null,
  });
  await settle(el);
  assert.equal(root.querySelector('[data-cancel-shift="true"]'), null);

  // Push clearing lights_on_shift also auto-clears any stale _shiftError
  mock.pushEvent({ ...basePayload, lights_on_shift: null });
  await settle(el);
  assert.equal(root.querySelector(".lc-shift-error"), null);

  // Display-only setConfig toggle updates card size without firing a fallback WS call
  el.setConfig({ growbox: "Blüte 1", show_header: false });
  await settle(el);
  assert.equal(mock.wsCalls.length, 0);
  assert.equal(el.getCardSize(), 6); // 5 (no header) + 1 (light_leak)

  // Pushing found: false while scrubbing clears active scrub pill cleanly
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip"));
  mock.pushEvent({ found: false, language: "de", empty_message: "Entfernt" });
  await settle(el);
  assert.equal(root.querySelector(".lc-scrub-tip"), null);
  assert.ok(shadowText(el).includes("Entfernt"));
});

test("skips fallback refetches on display-only setConfig toggles and watches lights_on_shift status attributes", async () => {
  pinClock();

  let fallbackCalls = 0;
  const elFb = await mountCard(KrautControlLightCycleCard, { settle: false });
  const buildFbHass = (shiftAttr: unknown): HomeAssistant =>
    createMockHass<LightCyclePayload>({
      language: "en",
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

  elFb.setConfig({ growbox: "FB Tent", show_header: false, suppress_redundant_alerts: true });
  await settle(elFb);
  assert.equal(fallbackCalls, 1);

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
});

test("suppresses detached and config-changed _cancelShift effects, cleans up scrub listeners on disconnect, and persists empty alert live region", async () => {
  pinClock();
  const notifications = captureWindowNotifications();

  let currentDeferred = createDeferred<void>();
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

  const mock = createMockHass<LightCyclePayload>({
    language: "en",
    payload: shiftPayload,
    callService: () => currentDeferred.promise,
  });

  const el = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Shift Detach Tent", language: "en" },
    hass: mock.hass,
  });

  const root = requireShadowRoot(el);
  // Empty alerts state keeps persistent .kc-live-region.is-empty mounted
  const liveRegion = requireEl(root, ".kc-live-region", HTMLElement);
  assert.equal(liveRegion.getAttribute("role"), "status");
  assert.equal(liveRegion.getAttribute("aria-live"), "polite");
  assert.equal(liveRegion.classList.contains("is-empty"), true);

  // Detach mid-_cancelShift (resolve): suppresses toast and fallback refresh, and clears scrub doc listener
  const barStage = requireEl(root, ".lc-bar-stage", HTMLElement);
  barStage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await settle(el);
  assert.ok(root.querySelector(".lc-scrub-tip"));

  const removeListenerSpy = vi.spyOn(document, "removeEventListener");
  const wsBefore = mock.wsCalls.length;
  requireEl(root, '[data-cancel-shift="true"]', HTMLButtonElement).click();
  await settle(el);
  el.remove();
  assert.ok(
    removeListenerSpy.mock.calls.some(([type]) => type === "pointerdown"),
    "disconnecting while scrubbing must remove document pointerdown listener",
  );
  currentDeferred.resolve(undefined);
  await settle(el);
  assert.equal(notifications.length, 0);
  assert.equal(mock.wsCalls.length, wsBefore);

  // Reconnect clears busy flag; detach mid-_cancelShift (reject): suppresses _shiftError
  currentDeferred = createDeferred<void>();
  document.body.appendChild(el);
  await settle(el);
  const cancelBtn = requireEl(root, '[data-cancel-shift="true"]', HTMLButtonElement);
  assert.equal(cancelBtn.disabled, false);
  cancelBtn.click();
  await settle(el);
  el.remove();
  currentDeferred.reject(new Error("detached shift cancel error"));
  await settle(el);
  assert.equal(root.querySelector(".lc-shift-error"), null);

  // Reconnect & switch growbox target via setConfig mid-_cancelShift: stale completion is ignored
  currentDeferred = createDeferred<void>();
  document.body.appendChild(el);
  await settle(el);
  requireEl(root, '[data-cancel-shift="true"]', HTMLButtonElement).click();
  await settle(el);
  el.setConfig({ growbox: "Other Tent", language: "en" });
  currentDeferred.resolve(undefined);
  await settle(el);
  assert.equal(notifications.length, 0);
  assert.equal(root.querySelector(".lc-shift-error"), null);
});
