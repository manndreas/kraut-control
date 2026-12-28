/**
 * Deep behavioral, geometry, safety, accessibility, pointer/keyboard interaction,
 * and lifecycle verification suite for
 * `frontend/src/cards/light_cycle/light-cycle-card.ts`.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  computeLightCycleGeometry,
  type LightCycleGeometry,
  MIN_RAMP_VISUAL_W,
} from "../src/cards/light_cycle/geometry.ts";
import {
  computeRampOverlayRects,
  KrautControlLightCycleCard,
  resolveNextTransitionAction,
} from "../src/cards/light_cycle/light-cycle-card.ts";
import { cardConfigForm, cardMeta } from "../src/cards/meta.ts";
import type { HomeAssistant, LightCyclePayload } from "../src/types.ts";
import { cleanupDom, createMockHass, mountCard, settle } from "./dom_helper.ts";
import { makeLightCyclePayload } from "./fixtures/payloads.ts";

function makeRect(left: number, width: number, top = 0, height = 28): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

afterEach(() => {
  cleanupDom();
  document.documentElement.removeAttribute("dir");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("light-cycle-card pure helpers: transition inference & non-overlapping ramp overlays", () => {
  it("resolves explicit and omitted next_transition_action consistently", () => {
    expect(
      resolveNextTransitionAction(
        makeLightCyclePayload({ is_lights_on: true, next_transition_action: "on" }),
      ),
    ).toBe("on");
    expect(
      resolveNextTransitionAction(
        makeLightCyclePayload({ is_lights_on: false, next_transition_action: "off" }),
      ),
    ).toBe("off");
    expect(
      resolveNextTransitionAction(
        makeLightCyclePayload({ is_lights_on: true, next_transition_action: undefined }),
      ),
    ).toBe("off");
    expect(
      resolveNextTransitionAction(
        makeLightCyclePayload({ is_lights_on: false, next_transition_action: null }),
      ),
    ).toBe("on");
    expect(
      resolveNextTransitionAction(
        makeLightCyclePayload({
          is_lights_on: true,
          next_transition_action: "" as unknown as "on",
        }),
      ),
    ).toBe("off");
  });

  it("prevents visual ramp boost overlap on short asymmetric and overnight-wrapped cycles", () => {
    // Standard 12h cycle expands short 20-min ramps to MIN_RAMP_VISUAL_W without overlap.
    const normalGeom = computeLightCycleGeometry(
      makeLightCyclePayload({
        lights_on_minutes: 360,
        hours_on: 12,
        is_dimmable: true,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 20,
      }),
    );
    const normalRects = computeRampOverlayRects(normalGeom, 600);
    expect(normalRects.sunrise).toEqual([{ x: 150, width: MIN_RAMP_VISUAL_W }]);
    expect(normalRects.sunset).toEqual([{ x: 450 - MIN_RAMP_VISUAL_W, width: MIN_RAMP_VISUAL_W }]);

    // Short asymmetric non-colliding cycle (60 min lit = 25 SVG units, 5 min sunrise + 45 min sunset):
    // sunrise boosts strictly within the 10-min un-ramped gap and stops flush at sunset start.
    const shortAsymGeom = computeLightCycleGeometry(
      makeLightCyclePayload({
        lights_on_minutes: 360,
        hours_on: 1,
        effective_hours_on: 1,
        is_dimmable: true,
        sunrise_ramp_minutes: 5,
        sunset_ramp_minutes: 45,
      }),
    );
    const shortAsymRects = computeRampOverlayRects(shortAsymGeom, 600);
    expect(shortAsymRects.sunrise).toHaveLength(1);
    expect(shortAsymRects.sunset).toHaveLength(1);
    const srEnd = shortAsymRects.sunrise[0].x + shortAsymRects.sunrise[0].width;
    expect(srEnd).toBeLessThanOrEqual(shortAsymRects.sunset[0].x + 1e-9);
    expect(shortAsymRects.sunrise[0].width).toBeCloseTo(6.25, 6);
    expect(shortAsymRects.sunset[0].width).toBeCloseTo(18.75, 6);

    // Reversed short asymmetric cycle (45 min sunrise + 5 min sunset): sunset stops flush at sunrise end.
    const revAsymGeom = computeLightCycleGeometry(
      makeLightCyclePayload({
        lights_on_minutes: 360,
        hours_on: 1,
        effective_hours_on: 1,
        is_dimmable: true,
        sunrise_ramp_minutes: 45,
        sunset_ramp_minutes: 5,
      }),
    );
    const revRects = computeRampOverlayRects(revAsymGeom, 600);
    expect(revRects.sunrise[0].x + revRects.sunrise[0].width).toBeLessThanOrEqual(
      revRects.sunset[0].x + 1e-9,
    );

    // Short asymmetric colliding ramps (20:60 on 60 min -> partitioned 15:45): zero boost, zero overlap.
    const collidingGeom = computeLightCycleGeometry(
      makeLightCyclePayload({
        lights_on_minutes: 360,
        hours_on: 1,
        effective_hours_on: 1,
        is_dimmable: true,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 60,
      }),
    );
    const collidingRects = computeRampOverlayRects(collidingGeom, 600);
    expect(collidingRects.sunrise[0].x + collidingRects.sunrise[0].width).toBeCloseTo(
      collidingRects.sunset[0].x,
      9,
    );

    // Both ramps short on a 30-min cycle (5 min + 5 min on 30 min = 12.5 SVG units): share gap evenly.
    const bothShortGeom = computeLightCycleGeometry(
      makeLightCyclePayload({
        lights_on_minutes: 360,
        hours_on: 0.5,
        effective_hours_on: 0.5,
        is_dimmable: true,
        sunrise_ramp_minutes: 5,
        sunset_ramp_minutes: 5,
      }),
    );
    const bothShortRects = computeRampOverlayRects(bothShortGeom, 600);
    expect(bothShortRects.sunrise[0].width).toBeCloseTo(6.25, 6);
    expect(bothShortRects.sunset[0].width).toBeCloseTo(6.25, 6);
    expect(bothShortRects.sunrise[0].x + bothShortRects.sunrise[0].width).toBeLessThanOrEqual(
      bothShortRects.sunset[0].x + 1e-9,
    );

    // Short overnight wrap (23:50–00:20, 20 min sunrise + 10 min sunset): zero post-midnight overlap.
    const overnightShort = computeLightCycleGeometry(
      makeLightCyclePayload({
        lights_on_minutes: 1430,
        hours_on: 0.5,
        effective_hours_on: 0.5,
        is_dimmable: true,
        sunrise_ramp_minutes: 20,
        sunset_ramp_minutes: 10,
      }),
    );
    const overnightRects = computeRampOverlayRects(overnightShort, 600);
    expect(overnightRects.sunrise).toHaveLength(2);
    expect(overnightRects.sunset).toHaveLength(1);
    const postMidnightSunriseEnd = overnightRects.sunrise[1].x + overnightRects.sunrise[1].width;
    expect(postMidnightSunriseEnd).toBeLessThanOrEqual(overnightRects.sunset[0].x + 1e-9);

    // Overnight wrapped sunset boosts only the pre-midnight steady-lit-facing segment.
    const overnightSunset = computeLightCycleGeometry(
      makeLightCyclePayload({
        lights_on_minutes: 725,
        hours_on: 12,
        effective_hours_on: 12,
        is_dimmable: true,
        sunrise_ramp_minutes: 0,
        sunset_ramp_minutes: 10,
      }),
    );
    const ovSunsetRects = computeRampOverlayRects(overnightSunset, 600);
    expect(ovSunsetRects.sunset).toHaveLength(2);
    expect(ovSunsetRects.sunset[0].width + ovSunsetRects.sunset[1].width).toBeCloseTo(
      MIN_RAMP_VISUAL_W,
      6,
    );
    expect(ovSunsetRects.sunset[1].x).toBe(0);
  });

  it("handles invalid svgW, empty lit segments, degenerate ramp segments, and unmatched lit bounds", () => {
    const emptyGeom: LightCycleGeometry = {
      litSegments: [],
      sunriseSegments: [],
      sunsetSegments: [],
      purgeSegments: [],
      quietSegments: [],
    };
    expect(computeRampOverlayRects(emptyGeom, 0)).toEqual({ sunrise: [], sunset: [] });
    expect(computeRampOverlayRects(emptyGeom, Number.NaN)).toEqual({ sunrise: [], sunset: [] });
    expect(computeRampOverlayRects(emptyGeom, 600)).toEqual({ sunrise: [], sunset: [] });

    // Degenerate zero-width and non-finite segments are skipped; unmatched ramp falls back to svg bounds.
    const customGeom: LightCycleGeometry = {
      litSegments: [{ startMin: 360, endMin: 720 }],
      sunriseSegments: [
        { startMin: Number.NaN, endMin: 0 },
        { startMin: 800, endMin: 820 },
      ],
      sunsetSegments: [
        { startMin: 900, endMin: 900 },
        { startMin: 100, endMin: 120 },
      ],
      purgeSegments: [],
      quietSegments: [],
    };
    const res = computeRampOverlayRects(customGeom);
    expect(res.sunrise).toHaveLength(1);
    expect(res.sunrise[0].width).toBeGreaterThan(0);
    expect(res.sunset).toHaveLength(1);
    expect(res.sunset[0].width).toBeGreaterThan(0);
  });
});

describe("light-cycle-card status inference, legend geometry guards, and dark-period safety", () => {
  it("infers omitted next_transition_action, suppresses invalid countdown dash, and normalizes unknown modes", async () => {
    const payload = makeLightCyclePayload({
      mode: "bogus_mode" as unknown as LightCyclePayload["mode"],
      is_lights_on: true,
      hours_on: 12,
      hours_off: 12,
      lights_on_time: " 06:00 ",
      lights_off_time: " 18:00 ",
      next_transition_action: undefined,
      next_transition_local: "   ",
      next_transition_utc: null,
      minutes_until_transition: 1e308,
      phase_label: "   ",
      growbox: "   ",
      genetics_type: "   ",
    });

    const el = await mountCard(KrautControlLightCycleCard, {
      config: { show_header: true, language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = el.shadowRoot!;
    const countdown = root.querySelector(".lc-countdown");
    expect(countdown?.textContent?.trim()).toBe("Lights off at 18:00");
    expect(countdown?.textContent).not.toContain("—");
    expect(root.querySelector(".kc-card-header-badges")).toBeNull();
    expect(root.querySelector(".lc-legend")?.textContent).toContain("06:00–18:00");

    // Header badge group with phase_label only omits .lc-tent-badge when growbox is blank.
    el.hass = createMockHass({
      payload: { ...payload, phase_label: "Early Flower", growbox: "   " },
    }).hass;
    el.setConfig({ growbox: "PhaseOnly", show_header: true, language: "en" });
    await settle(el);
    expect(root.querySelector(".lc-phase-badge")?.textContent).toBe("Early Flower");
    expect(root.querySelector(".lc-tent-badge")).toBeNull();
  });

  it("guards legend ramps, purge, and quiet hours strictly via computed geometry", async () => {
    // 24h normal cycle has empty ramp/purge geometry: legend must NOT advertise ramps or purge.
    const fullDay = makeLightCyclePayload({
      mode: "normal",
      hours_on: 24,
      effective_hours_on: 24,
      hours_off: 0,
      is_dimmable: true,
      sunrise_ramp_minutes: 30,
      sunset_ramp_minutes: 30,
      pre_dark_purge_minutes: 20,
      lights_on_time: "06:00",
      lights_off_time: "06:00",
      quiet_hours_enabled: true,
      quiet_hours_start_minutes: Number.NaN,
      quiet_hours_end_minutes: Number.NaN,
    });

    const el = await mountCard(KrautControlLightCycleCard, {
      config: { show_header: false, language: "en" },
      hass: createMockHass({ payload: fullDay }).hass,
    });
    const root = el.shadowRoot!;
    expect(root.querySelector(".lc-dot.is-ramp")).toBeNull();
    expect(root.querySelector(".lc-dot.is-purge")).toBeNull();
    expect(root.querySelector(".lc-dot.is-quiet")).toBeNull();
    expect(root.querySelector(".lc-subtrack")).toBeNull();

    // Active quiet hours with omitted start/end strings & minutes falls back to 22:00–07:00,
    // non-clickable span when quiet_hours_entity_id is blank, and renders quiet-only sub-track.
    const quietOnly = makeLightCyclePayload({
      mode: "continuous_dark",
      has_grow_light: false,
      genetics_type: null,
      dark_period_light_leak_guard: false,
      quiet_hours_enabled: true,
      quiet_hours_active_now: true,
      quiet_hours_start: "   ",
      quiet_hours_end: "",
      quiet_hours_start_minutes: undefined,
      quiet_hours_end_minutes: undefined,
      quiet_hours_entity_id: "   ",
      pre_dark_purge_minutes: 0,
    });
    el.hass = createMockHass({ payload: quietOnly }).hass;
    el.setConfig({ growbox: "DarkQuiet", show_header: true, language: "en" });
    await settle(el);

    expect(root.querySelector(".lc-live-row")).toBeNull();
    expect(root.querySelectorAll(".lc-subtrack")).toHaveLength(1);
    expect(root.querySelector("button.lc-legend-btn")).toBeNull();
    const legendTxt = root.querySelector(".lc-legend")?.textContent || "";
    expect(legendTxt).toContain("Quiet hours: 22:00–07:00 (active until 07:00)");
    expect(legendTxt).not.toContain("06:00–");

    // Continuous dark with quiet hours disabled omits the entire legend row.
    el.hass = createMockHass({
      payload: { ...quietOnly, quiet_hours_enabled: false },
    }).hass;
    el.setConfig({ growbox: "DarkBare", show_header: true, language: "en" });
    await settle(el);
    expect(root.querySelector(".lc-legend")).toBeNull();

    // Overflowing ramp/purge values clamp via geometry instead of producing "0 min" or Infinity.
    el.hass = createMockHass({
      payload: makeLightCyclePayload({
        mode: "normal",
        hours_on: 1,
        effective_hours_on: 1,
        hours_off: 23,
        is_dimmable: true,
        sunrise_ramp_minutes: 1e308,
        sunset_ramp_minutes: 1e308,
        pre_dark_purge_minutes: 1e308,
        grow_light_entity_id: "   ",
      }),
    }).hass;
    el.setConfig({ growbox: "HugeRamps", show_header: false, language: "en" });
    await settle(el);
    const clampedLegend = root.querySelector(".lc-legend")?.textContent || "";
    expect(clampedLegend).toContain("Ramp: 30 min");
    expect(clampedLegend).toContain("Pre-dark purge: 1 h");
    // Whitespace grow_light_entity_id renders non-interactive span instead of dead button.
    expect(root.querySelector("span.lc-chip.is-lamp")).not.toBeNull();
    expect(root.querySelector("button.lc-chip.is-lamp")).toBeNull();
  });

  it("never lets inspection_light_active hide flowering light_leak danger warnings", async () => {
    const guardedLeak = makeLightCyclePayload({
      mode: "normal",
      is_lights_on: false,
      has_grow_light: true,
      actual_light_is_on: true,
      dark_period_light_leak_guard: true,
      inspection_light_active: true,
      lights_on_time: "20:00",
      lights_off_time: "08:00",
      next_transition_action: undefined,
      next_transition_local: undefined,
    });

    const el = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "Flower Guard", show_header: true, language: "en" },
      hass: createMockHass({ payload: guardedLeak }).hass,
    });
    const root = el.shadowRoot!;
    expect(root.querySelector('[data-alert-id="light_leak"].is-danger')).not.toBeNull();
    expect(root.querySelector('[data-alert-id="inspection"].is-warn')).not.toBeNull();
    const lampChip = root.querySelector(".lc-chip.is-lamp.is-error.is-danger");
    expect(lampChip).not.toBeNull();
    expect(lampChip?.querySelector("ha-icon")?.getAttribute("icon")).toBe(
      "mdi:lightbulb-alert-outline",
    );
    expect(root.querySelector(".lc-countdown")?.textContent).toContain("Lights on at 20:00");

    // Even in cockpit mode (suppress_redundant_alerts), lamp danger styling and guard pill remain visible.
    el.setConfig({
      growbox: "Flower Guard",
      show_header: true,
      suppress_redundant_alerts: true,
      language: "en",
    });
    await settle(el);
    expect(root.querySelector(".lc-chip.is-lamp.is-error.is-danger")).not.toBeNull();
    expect(root.querySelector(".lc-phase-pill kc-tooltip")).not.toBeNull();

    // Continuous dark with flowering guard shows the armed guard chip and still flags light leaks.
    el.hass = createMockHass({
      payload: { ...guardedLeak, mode: "continuous_dark" },
    }).hass;
    el.setConfig({
      growbox: "Flower Continuous Dark",
      show_header: true,
      suppress_redundant_alerts: false,
      language: "en",
    });
    await settle(el);
    expect(root.querySelector('[data-alert-id="light_leak"].is-danger')).not.toBeNull();
    expect(root.querySelector(".lc-chip.is-guard")).not.toBeNull();
  });
});

describe("light-cycle-card ARIA slider, RTL scrubbing, pointer capture/cancel, and keyboard edges", () => {
  it("exposes WAI-ARIA horizontal slider semantics, atomic live region, full slider keys, and blur reset", async () => {
    const payload = makeLightCyclePayload({
      lights_on_minutes: 360,
      hours_on: 12,
      hours_off: 12,
      lights_on_time: "06:00",
      lights_off_time: "18:00",
      server_local_minutes: 15,
      server_now_utc: undefined,
    });
    const el = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "Slider Tent", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = el.shadowRoot!;
    const bar = root.querySelector<HTMLElement>(".lc-bar-stage")!;
    const srLive = root.querySelector<HTMLElement>('[data-sr-live="true"]')!;

    expect(bar.getAttribute("role")).toBe("slider");
    expect(bar.getAttribute("dir")).toBe("ltr");
    expect(bar.getAttribute("aria-orientation")).toBe("horizontal");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("1439");
    expect(bar.getAttribute("aria-valuenow")).toBe("15");
    expect(bar.getAttribute("aria-valuetext")).toContain("00:15");
    expect(srLive.getAttribute("aria-atomic")).toBe("true");
    expect(srLive.textContent?.trim()).toBe("");

    // Escape while idle does not stop propagation or open scrub tip.
    let parentSawEscape = false;
    root.querySelector(".lc-timeline")!.addEventListener("keydown", () => {
      parentSawEscape = true;
    });
    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(el);
    expect(parentSawEscape).toBe(true);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();

    // Modified shortcuts (Ctrl/Alt/Meta) and unrelated keys are ignored.
    for (const init of [
      { key: "ArrowRight", ctrlKey: true },
      { key: "ArrowLeft", altKey: true },
      { key: "Home", metaKey: true },
      { key: "Enter" },
    ]) {
      bar.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true }));
    }
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();

    // ArrowUp / ArrowDown / PageUp / PageDown / Shift+Arrow wrap midnight cleanly.
    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    expect(srLive.textContent?.trim()).toContain("00:00");

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("1425");

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("0");

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("60");

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("0");

    bar.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }),
    );
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("60");

    // Non-finite liveMin in keyboard invocation falls back cleanly to 0 before stepping.
    bar.dispatchEvent(new FocusEvent("blur"));
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();
    expect(srLive.textContent?.trim()).toBe("");
    (
      el as unknown as { _onBarKeyDown: (ev: KeyboardEvent, liveMin: number) => void }
    )._onBarKeyDown(new KeyboardEvent("keydown", { key: "ArrowRight" }), Number.NaN);
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("15");

    // Blur dismisses scrub tip.
    bar.dispatchEvent(new FocusEvent("blur"));
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();
  });

  it("keeps physical 00:00->24:00 scrubbing & edge tip clamping aligned in RTL documents", async () => {
    document.documentElement.dir = "rtl";
    const el = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "RTL Tent", language: "en" },
      hass: createMockHass({
        payload: makeLightCyclePayload({ server_local_minutes: 720 }),
      }).hass,
    });
    el.dir = "rtl";
    await settle(el);

    const root = el.shadowRoot!;
    const bar = root.querySelector<HTMLElement>(".lc-bar-stage")!;
    const track = root.querySelector<HTMLElement>(".lc-now-track")!;
    expect(bar.getAttribute("dir")).toBe("ltr");

    bar.getBoundingClientRect = () => makeRect(100, 240);
    track.getBoundingClientRect = () => makeRect(100, 240);

    // 25% from physical left -> 06:00; ArrowRight moves right to 06:15.
    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 160, pointerType: "touch", bubbles: true }),
    );
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("360");

    bar.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("375");

    // Exercise _syncScrubTipPosition clamping for right overflow, left overflow, centered (0), and invalid rect.
    const tip = root.querySelector<HTMLElement>(".lc-scrub-tip")!;
    const syncTip = (): void => {
      (el as unknown as { _syncScrubTipPosition: () => void })._syncScrubTipPosition();
    };

    tip.getBoundingClientRect = () => makeRect(290, 80); // right=370 > track.right=340 -> shift -30px
    syncTip();
    expect(tip.style.getPropertyValue("--lc-scrub-shift")).toBe("-30px");

    tip.getBoundingClientRect = () => makeRect(80, 80); // left=80 < track.left=100 -> shift 20px
    syncTip();
    expect(tip.style.getPropertyValue("--lc-scrub-shift")).toBe("20px");

    tip.getBoundingClientRect = () => makeRect(180, 60); // fits cleanly -> shift stays 0px
    syncTip();
    expect(tip.style.getPropertyValue("--lc-scrub-shift")).toBe("0px");

    tip.getBoundingClientRect = () => makeRect(Number.NaN, 60);
    syncTip();
    expect(tip.style.getPropertyValue("--lc-scrub-shift")).toBe("0px");

    // Missing track/tip while _scrubMin is non-null returns safely without throwing.
    track.remove();
    syncTip();
  });

  it("handles pointer capture, secondary clicks, multi-touch, drag leave/up, pointercancel, lostpointercapture, and non-finite coords", async () => {
    const el = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "Pointer Tent", language: "en" },
      hass: createMockHass({ payload: makeLightCyclePayload() }).hass,
    });
    const root = el.shadowRoot!;
    const bar = root.querySelector<HTMLElement>(".lc-bar-stage")!;
    bar.getBoundingClientRect = () => makeRect(0, 240, 10, 28);

    const captured = new Set<number>();
    let throwOnCapture = false;
    let throwOnRelease = false;
    let releaseCalls = 0;

    bar.setPointerCapture = (id: number) => {
      if (throwOnCapture) throw new DOMException("NotFoundError");
      captured.add(id);
    };
    bar.hasPointerCapture = (id: number) => captured.has(id);
    bar.releasePointerCapture = (id: number) => {
      releaseCalls += 1;
      captured.delete(id);
      if (throwOnRelease) throw new DOMException("AlreadyReleased");
    };

    // Secondary/right mouse click is ignored.
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        clientX: 120,
        pointerType: "mouse",
        button: 2,
        pointerId: 1,
        bubbles: true,
      }),
    );
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();

    // Non-finite clientX and zero-width rect are ignored.
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        clientX: Number.NaN,
        pointerType: "mouse",
        button: 0,
        pointerId: 1,
        bubbles: true,
      }),
    );
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();

    const savedRect = bar.getBoundingClientRect;
    bar.getBoundingClientRect = () => makeRect(0, 0);
    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 60, pointerType: "touch", pointerId: 1 }),
    );
    bar.dispatchEvent(
      new PointerEvent("pointermove", { clientX: 60, pointerType: "mouse", pointerId: 1 }),
    );
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();
    bar.getBoundingClientRect = savedRect;

    // Uncaptured non-mouse pointermove with buttons === 0 is ignored.
    bar.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: 120,
        pointerType: "pen",
        buttons: 0,
        pointerId: 9,
      }),
    );
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();

    // Primary mouse drag captures pointer, survives pointerleave while button held, and dismisses when released outside.
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        clientX: 60,
        pointerType: "mouse",
        button: 0,
        buttons: 1,
        pointerId: 1,
        bubbles: true,
      }),
    );
    await settle(el);
    expect(captured.has(1)).toBe(true);
    expect(bar.getAttribute("aria-valuenow")).toBe("360");

    // Clicking inside .lc-bar-stage does NOT dismiss via document pointerdown listener.
    bar.dispatchEvent(
      new PointerEvent("pointerleave", { pointerType: "mouse", buttons: 1, pointerId: 1 }),
    );
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).not.toBeNull();

    // Secondary touch finger is ignored during active pointerId 1 capture.
    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 200, pointerType: "touch", pointerId: 2 }),
    );
    bar.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: 200,
        pointerType: "touch",
        buttons: 1,
        pointerId: 2,
      }),
    );
    bar.dispatchEvent(new PointerEvent("pointercancel", { pointerType: "touch", pointerId: 2 }));
    bar.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 2 }));
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("360");

    // Releasing mouse drag OUTSIDE bar bounds releases capture and clears scrub tip.
    bar.dispatchEvent(
      new PointerEvent("pointerup", {
        clientX: 260,
        clientY: 60,
        pointerType: "mouse",
        pointerId: 1,
      }),
    );
    await settle(el);
    expect(captured.has(1)).toBe(false);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();

    // Releasing mouse drag INSIDE bar bounds releases capture while keeping hover tip open.
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        clientX: 120,
        clientY: 20,
        pointerType: "mouse",
        button: 0,
        pointerId: 3,
      }),
    );
    await settle(el);
    bar.dispatchEvent(
      new PointerEvent("pointerup", {
        clientX: 120,
        clientY: 20,
        pointerType: "mouse",
        pointerId: 3,
      }),
    );
    await settle(el);
    expect(captured.has(3)).toBe(false);
    expect(root.querySelector(".lc-scrub-tip")).not.toBeNull();

    // Touch leave does NOT clear scrub tip; touch pointerdown + pointermove (buttons: 0 while captured) works, then pointercancel clears.
    bar.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "touch", pointerId: 3 }));
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).not.toBeNull();

    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 60, pointerType: "touch", pointerId: 4 }),
    );
    await settle(el);
    expect(captured.has(4)).toBe(true);
    bar.dispatchEvent(
      new PointerEvent("pointermove", {
        clientX: 180,
        pointerType: "touch",
        buttons: 0,
        pointerId: 4,
      }),
    );
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("1080");

    throwOnRelease = true;
    bar.dispatchEvent(new PointerEvent("pointercancel", { pointerType: "touch", pointerId: 4 }));
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();
    expect(releaseCalls).toBeGreaterThanOrEqual(3);
    throwOnRelease = false;

    // Synthetic setPointerCapture NotFoundError still scrubs; lostpointercapture clears active capture.
    throwOnCapture = true;
    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 60, pointerType: "touch", pointerId: 5 }),
    );
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("360");
    throwOnCapture = false;

    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 120, pointerType: "touch", pointerId: 6 }),
    );
    await settle(el);
    expect(captured.has(6)).toBe(true);
    bar.dispatchEvent(new PointerEvent("lostpointercapture", { pointerId: 6 }));
    // Unrelated pointerup after capture lost is a no-op; outside event without composedPath clears scrub.
    bar.dispatchEvent(new PointerEvent("pointerup", { pointerType: "touch", pointerId: 6 }));
    (el as unknown as { _onDocPointerDown: (ev: Event) => void })._onDocPointerDown({} as Event);
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();

    // Release when hasPointerCapture returns false skips releasePointerCapture cleanly.
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        clientX: 120,
        pointerType: "touch",
        pointerId: 7,
        bubbles: true,
        composed: true,
      }),
    );
    await settle(el);
    // Composed pointerdown inside .lc-bar-stage keeps scrub active (document listener ignores in-stage taps).
    bar.dispatchEvent(
      new PointerEvent("pointerdown", {
        clientX: 120,
        pointerType: "touch",
        pointerId: 7,
        bubbles: true,
        composed: true,
      }),
    );
    await settle(el);
    expect(root.querySelector(".lc-scrub-tip")).not.toBeNull();
    captured.delete(7);
    const beforeRelease = releaseCalls;
    bar.dispatchEvent(new PointerEvent("pointerup", { pointerType: "touch", pointerId: 7 }));
    expect(releaseCalls).toBe(beforeRelease);

    // Stage without setPointerCapture still updates scrub smoothly.
    Object.defineProperty(bar, "setPointerCapture", { configurable: true, value: undefined });
    bar.dispatchEvent(
      new PointerEvent("pointerdown", { clientX: 60, pointerType: "touch", pointerId: 8 }),
    );
    await settle(el);
    expect(bar.getAttribute("aria-valuenow")).toBe("360");

    // Calling pointer handlers directly when stage is absent returns safely.
    bar.remove();
    (el as unknown as { _onBarPointerDown: (ev: PointerEvent) => void })._onBarPointerDown(
      new PointerEvent("pointerdown", { clientX: 60, pointerType: "touch", pointerId: 8 }),
    );
    (el as unknown as { _onBarPointerMove: (ev: PointerEvent) => void })._onBarPointerMove(
      new PointerEvent("pointermove", { clientX: 60, pointerType: "mouse", pointerId: 8 }),
    );
  });
});

describe("light-cycle-card metadata, ResizeObserver/rAF cleanup, Object.hasOwn, and shift races", () => {
  it("exposes static metadata APIs and renders loading skeleton with and without header", async () => {
    expect(KrautControlLightCycleCard.getStubConfig()).toEqual(
      cardMeta("kraut-control-light-cycle-card").stubConfig(),
    );
    const form = KrautControlLightCycleCard.getConfigForm();
    const expectedForm = cardConfigForm("kraut-control-light-cycle-card");
    expect(form.schema).toEqual(expectedForm.schema);
    expect(typeof form.computeLabel).toBe("function");

    const pendingHass: HomeAssistant = {
      language: "en",
      states: {},
      callWS: <T>() => new Promise<T>(() => {}),
    };
    const el = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "Loading Tent", show_header: true },
      hass: pendingHass,
      settle: false,
    });
    await el.updateComplete;
    expect(el.getGridOptions()).toEqual(cardMeta("kraut-control-light-cycle-card").gridOptions);
    expect(el.shadowRoot!.querySelector(".kc-card-header")).not.toBeNull();
    expect(el.shadowRoot!.querySelector(".kc-skeleton")).not.toBeNull();

    el.setConfig({ growbox: "Loading Tent", show_header: false });
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector(".kc-card-header")).toBeNull();
    expect(el.shadowRoot!.querySelector(".kc-skeleton")).not.toBeNull();

    // Detached unrendered instance returns null from _getStageEl cleanly.
    const unmounted = new KrautControlLightCycleCard();
    expect(
      (unmounted as unknown as { _getStageEl: () => HTMLElement | null })._getStageEl(),
    ).toBeNull();
  });

  it("drives device-pixel snapping via ResizeObserver and rAF fallback with full disconnect cleanup", async () => {
    let roCallback: ((entries: ResizeObserverEntry[]) => void) | null = null;
    let roDisconnected = 0;

    class MockResizeObserver {
      constructor(cb: (entries: ResizeObserverEntry[]) => void) {
        roCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {
        roDisconnected += 1;
      }
    }

    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    const origDpr = Object.getOwnPropertyDescriptor(globalThis, "devicePixelRatio");
    Object.defineProperty(globalThis, "devicePixelRatio", {
      configurable: true,
      value: undefined,
    });

    try {
      const el = await mountCard(KrautControlLightCycleCard, {
        config: { growbox: "RO Tent", language: "en" },
        hass: createMockHass({
          payload: makeLightCyclePayload({ server_local_minutes: 720 }),
        }).hass,
      });
      const bar = el.shadowRoot!.querySelector<HTMLElement>(".lc-bar-stage")!;
      bar.getBoundingClientRect = () => makeRect(0, 320);

      // Missing contentRect falls back to getBoundingClientRect().width -> snaps cursor to px.
      roCallback!([{} as ResizeObserverEntry]);
      await settle(el);
      expect(el.shadowRoot!.querySelector<HTMLElement>(".lc-now-cursor")!.style.left).toBe("160px");

      // Duplicate width and invalid widths (0 / NaN) do not mutate width.
      roCallback!([{ contentRect: { width: 320 } } as ResizeObserverEntry]);
      roCallback!([{ contentRect: { width: 0 } } as ResizeObserverEntry]);
      roCallback!([{ contentRect: { width: Number.NaN } } as ResizeObserverEntry]);
      await settle(el);
      expect(el.shadowRoot!.querySelector<HTMLElement>(".lc-now-cursor")!.style.left).toBe("160px");

      // Disconnect cleans up observer and resets cached stage width; reconnect re-observes.
      const savedCb = roCallback!;
      el.remove();
      expect(roDisconnected).toBeGreaterThanOrEqual(1);
      savedCb([{ contentRect: { width: 500 } } as ResizeObserverEntry]);
      document.body.appendChild(el);
      await settle(el);
      expect(
        el.shadowRoot!.querySelector<HTMLElement>(".lc-now-cursor")!.getAttribute("style"),
      ).toContain("clamp(");
      el.remove();
    } finally {
      if (origDpr) {
        Object.defineProperty(globalThis, "devicePixelRatio", origDpr);
      } else {
        delete (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
      }
    }

    // Fallback path when ResizeObserver is unavailable: schedules rAF and cancels on disconnect.
    vi.stubGlobal("ResizeObserver", undefined);
    const rafQueue = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const cancelledIds: number[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      cancelledIds.push(id);
      rafQueue.delete(id);
    });

    const elRaf = await mountCard(KrautControlLightCycleCard, {
      config: { growbox: "RAF Tent", language: "en" },
      hass: createMockHass({
        payload: makeLightCyclePayload({ server_local_minutes: 720 }),
      }).hass,
    });
    const barRaf = elRaf.shadowRoot!.querySelector<HTMLElement>(".lc-bar-stage")!;
    barRaf.getBoundingClientRect = () => makeRect(0, 400);
    expect(rafQueue.size).toBe(1);
    const [firstId, firstCb] = Array.from(rafQueue.entries())[0];
    rafQueue.delete(firstId);
    firstCb(16);
    await settle(elRaf);
    expect(elRaf.shadowRoot!.querySelector<HTMLElement>(".lc-now-cursor")!.style.left).toBe(
      "200px",
    );

    // Reconnecting schedules a new rAF; disconnecting before it fires cancels it cleanly.
    elRaf.remove();
    document.body.appendChild(elRaf);
    await settle(elRaf);
    expect(rafQueue.size).toBe(1);
    const pendingId = Array.from(rafQueue.keys())[0];
    elRaf.remove();
    expect(cancelledIds).toContain(pendingId);

    // Disconnect with pending rAF when cancelAnimationFrame is unavailable clears handle safely.
    vi.stubGlobal("cancelAnimationFrame", undefined);
    document.body.appendChild(elRaf);
    await settle(elRaf);
    expect(rafQueue.size).toBe(1);
    elRaf.remove();

    // Mounting when neither ResizeObserver nor requestAnimationFrame exists stays functional.
    vi.stubGlobal("requestAnimationFrame", undefined);
    document.body.appendChild(elRaf);
    await settle(elRaf);
    expect(elRaf.shadowRoot!.querySelector(".lc-now-cursor")).not.toBeNull();
    elRaf.remove();
  });

  it("guards _computeWatchKey with Object.hasOwn and isolates caller config mutations", async () => {
    const rawConfig = { growbox: "Safe Tent", entity: "toString", show_header: true };
    let wsCalls = 0;
    const buildHass = (shiftVal: unknown): HomeAssistant =>
      createMockHass({
        states: {
          "sensor.safe_status": {
            state: "optimal",
            attributes: { lights_on_shift: shiftVal },
          },
        },
        payload: () => {
          wsCalls += 1;
          return makeLightCyclePayload({
            growbox: "Safe Tent",
            status_entity_id: "sensor.safe_status",
            phase_entity_id: "constructor",
          });
        },
      }).hass;

    const el = await mountCard(KrautControlLightCycleCard, {
      config: rawConfig,
      hass: buildHass([]),
    });
    // Mutating caller config object must not mutate card's internal config.
    rawConfig.growbox = "Mutated Externally";
    expect(wsCalls).toBe(1);

    // Trimmed-equivalent setConfig does not trigger a resync.
    el.setConfig({ growbox: " Safe Tent ", entity: " toString ", show_header: true });
    await settle(el);
    expect(wsCalls).toBe(1);

    // Partial lights_on_shift object (missing optional fields) computes stable watch key cleanly.
    el.hass = buildHass({ current_time: "07:00" });
    await settle(el);
    expect(wsCalls).toBe(2);

    // Prototype-key entity lookup when status_entity_id omitted returns undefined rather than Object.prototype.toString.
    el.hass = createMockHass({
      states: {},
      payload: () => {
        wsCalls += 1;
        return makeLightCyclePayload({
          growbox: "Proto Tent",
          status_entity_id: null,
          phase_entity_id: null,
        });
      },
    }).hass;
    await settle(el);
    expect(wsCalls).toBe(3);

    // Unrelated state updates with entity="toString" must not trigger spurious refetches.
    el.setConfig({ growbox: "Proto Tent", entity: "toString" });
    await settle(el);
    expect(wsCalls).toBe(4);
    const watchKey = (el as unknown as { _computeWatchKey: () => string })._computeWatchKey();
    expect(watchKey).not.toContain("function toString");
  });

  it("handles _cancelShift re-entrancy, null hass, subscribed mode, target-switch race, and entity fallbacks", async () => {
    const toasts: string[] = [];
    const onNotif = (ev: Event): void => {
      toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    window.addEventListener("hass-notification", onNotif);

    try {
      let resolveCancel!: () => void;
      let svcCalls = 0;
      const shiftPayload = makeLightCyclePayload({
        growbox: "Race Tent",
        status_entity_id: null,
        phase_entity_id: "   ",
        next_transition_entity_id: null,
        quiet_hours_entity_id: "switch.race_quiet",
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

      const mock = createMockHass({
        subscribe: true,
        payload: shiftPayload,
        callService: () => {
          svcCalls += 1;
          return new Promise<void>((res) => {
            resolveCancel = res;
          });
        },
      });

      const el: KrautControlLightCycleCard = await mountCard(KrautControlLightCycleCard, {
        config: { growbox: "Race Tent", language: "en" },
        hass: mock.hass,
      });

      const cancelFn = (p: LightCyclePayload): Promise<void> =>
        (el as unknown as { _cancelShift: (d: LightCyclePayload) => Promise<void> })._cancelShift(
          p,
        );

      // Subscribed mode cancels targeting quiet_hours_entity_id, blocks re-entrant calls, and skips fallback refresh.
      const firstRun = cancelFn(shiftPayload);
      const duplicateRun = cancelFn(shiftPayload);
      await duplicateRun;
      expect(svcCalls).toBe(1);
      resolveCancel();
      await firstRun;
      expect(mock.serviceCalls[0].target).toEqual({ entity_id: "switch.race_quiet" });
      expect(mock.wsCalls).toHaveLength(0);
      expect(toasts).toHaveLength(1);

      // Changing growbox target mid-flight suppresses toast and error on resolution.
      const racedRun = cancelFn(shiftPayload);
      el.setConfig({ growbox: "Other Tent", language: "en" });
      resolveCancel();
      await racedRun;
      expect(toasts).toHaveLength(1);

      // Calling _cancelShift with hass === null returns safely without throwing.
      el.hass = null;
      await cancelFn(shiftPayload);
      expect(svcCalls).toBe(2);
    } finally {
      window.removeEventListener("hass-notification", onNotif);
    }
  });
});
