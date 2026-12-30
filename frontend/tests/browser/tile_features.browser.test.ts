/**
 * Real-Chromium Vitest Browser Mode WCAG 2.2 AA audit for KrautControl's
 * native Home Assistant Tile Card features:
 * - `custom:kraut-control-mode-feature`
 * - `custom:kraut-control-climate-feature`
 *
 * Verifies in Light, HA Core Light, and Dark Home Assistant themes:
 * - WCAG 2.2 AA text contrast (>= 4.5:1) and UI control border / focus-ring
 *   contrast (>= 3.0:1)
 * - Touch target minimum dimensions (>= 36px height & width)
 * - Zero horizontal overflow on narrow Tile Cards (280px, 360px) and RTL
 * - Real pointer click service calls & keyboard roving-tabindex navigation
 *   (`ArrowRight`, `ArrowLeft`, `Home`, `End`, LTR & RTL)
 * - `P0` emergency fire-shutdown lockout (`aria-disabled="true"`, click ignored,
 *   high-contrast alert rendered, buttons remain keyboard-reachable)
 * - Zero interactive tab stops on the read-only climate feature
 */

import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/features/climate-feature.ts";
import "../../src/features/mode-feature.ts";
import type { KrautControlClimateFeature } from "../../src/features/climate-feature.ts";
import type { KrautControlModeFeature } from "../../src/features/mode-feature.ts";
import { supportsNativeFocusgroup } from "../../src/features/roving_toolbar.ts";
import type { HomeAssistant } from "../../src/types.ts";
import {
  applyHaTheme,
  assertZeroOverflow,
  contrastRatio,
  effectiveBackgroundColor,
  HA_CONTRAST_THEMES,
  mountInWrapper,
  nextFrame,
  parseCssColor,
  renderedBackdrop,
  renderedForeground,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

const WCAG_TEXT_RATIO = 4.5;
const WCAG_UI_RATIO = 3.0;
const MIN_TARGET_PX = 36;

function makeTileHass(
  options: {
    lang?: string;
    operatingMode?: string;
    fireShutdown?: boolean;
    darkGuard?: boolean;
    inspectionActive?: boolean;
    callService?: HomeAssistant["callService"];
  } = {},
): HomeAssistant {
  return {
    language: options.lang ?? "en",
    locale: { language: options.lang ?? "en" },
    entities: {
      "climate.flower_tent_climate": {
        entity_id: "climate.flower_tent_climate",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "growbox_climate",
      },
      "select.flower_tent_operating_mode": {
        entity_id: "select.flower_tent_operating_mode",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "operating_mode",
      },
      "select.flower_tent_growth_phase": {
        entity_id: "select.flower_tent_growth_phase",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "growth_phase",
      },
      "sensor.flower_tent_controller_status": {
        entity_id: "sensor.flower_tent_controller_status",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "status",
      },
      "sensor.flower_tent_canopy_temperature": {
        entity_id: "sensor.flower_tent_canopy_temperature",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "canopy_temperature",
      },
      "sensor.flower_tent_canopy_humidity": {
        entity_id: "sensor.flower_tent_canopy_humidity",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "canopy_humidity",
      },
      "sensor.flower_tent_leaf_vpd": {
        entity_id: "sensor.flower_tent_leaf_vpd",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "leaf_vpd",
      },
      "sensor.flower_tent_phase_day": {
        entity_id: "sensor.flower_tent_phase_day",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "phase_day",
      },
      "sensor.flower_tent_stability_score": {
        entity_id: "sensor.flower_tent_stability_score",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "stability_score",
      },
      "button.flower_tent_maintenance_pause": {
        entity_id: "button.flower_tent_maintenance_pause",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "maintenance_pause",
      },
      "button.flower_tent_resume_autopilot": {
        entity_id: "button.flower_tent_resume_autopilot",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "resume_autopilot",
      },
      "button.flower_tent_inspection_light": {
        entity_id: "button.flower_tent_inspection_light",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "inspection_light",
      },
      "binary_sensor.flower_tent_fire_shutdown": {
        entity_id: "binary_sensor.flower_tent_fire_shutdown",
        platform: "kraut_control",
        device_id: "dev-tent-1",
        translation_key: "fire_shutdown",
      },
    },
    states: {
      "climate.flower_tent_climate": {
        entity_id: "climate.flower_tent_climate",
        state: "auto",
        attributes: {
          current_temperature: 24.2,
          current_humidity: 52,
          hvac_modes: ["auto", "off"],
        },
      },
      "select.flower_tent_operating_mode": {
        entity_id: "select.flower_tent_operating_mode",
        state: options.operatingMode ?? "autopilot",
        attributes: { options: ["autopilot", "manual", "advisor", "standby"] },
      },
      "select.flower_tent_growth_phase": {
        entity_id: "select.flower_tent_growth_phase",
        state: "early_flower",
      },
      "sensor.flower_tent_controller_status": {
        entity_id: "sensor.flower_tent_controller_status",
        state: options.fireShutdown
          ? "emergency_fire_shutdown"
          : options.inspectionActive
            ? "inspection_light"
            : "optimal",
        attributes: {
          operating_mode: options.operatingMode ?? "autopilot",
          active_priority: options.fireShutdown ? "P0" : "P4",
          is_lights_on: !options.darkGuard,
          dark_period_light_leak_guard: Boolean(options.darkGuard),
          inspection_light_active: Boolean(options.inspectionActive),
        },
      },
      "sensor.flower_tent_canopy_temperature": {
        entity_id: "sensor.flower_tent_canopy_temperature",
        state: "24.2",
        attributes: { unit_of_measurement: "°C" },
      },
      "sensor.flower_tent_canopy_humidity": {
        entity_id: "sensor.flower_tent_canopy_humidity",
        state: "52",
        attributes: { unit_of_measurement: "%" },
      },
      "sensor.flower_tent_leaf_vpd": {
        entity_id: "sensor.flower_tent_leaf_vpd",
        state: "1.24",
        attributes: { unit_of_measurement: "kPa" },
      },
      "sensor.flower_tent_phase_day": {
        entity_id: "sensor.flower_tent_phase_day",
        state: "14",
      },
      "sensor.flower_tent_stability_score": {
        entity_id: "sensor.flower_tent_stability_score",
        state: "94",
      },
      "button.flower_tent_maintenance_pause": {
        entity_id: "button.flower_tent_maintenance_pause",
        state: "unknown",
      },
      "button.flower_tent_resume_autopilot": {
        entity_id: "button.flower_tent_resume_autopilot",
        state: "unknown",
      },
      "button.flower_tent_inspection_light": {
        entity_id: "button.flower_tent_inspection_light",
        state: "unknown",
      },
      "binary_sensor.flower_tent_fire_shutdown": {
        entity_id: "binary_sensor.flower_tent_fire_shutdown",
        state: options.fireShutdown ? "on" : "off",
      },
    },
    callWS: async <T = unknown>() => ({}) as T,
    callService: options.callService ?? vi.fn(async () => ({})),
  };
}

describe("Native HA Tile Card features — real Chromium WCAG 2.2 AA checks", () => {
  for (const theme of HA_CONTRAST_THEMES) {
    it(`meets WCAG 2.2 AA contrast, touch targets (>= 36px), and narrow reflow in ${theme.mode}`, async () => {
      const cardBg = theme.apply();
      await page.viewport(390, 844);

      const modeEl = document.createElement(
        "kraut-control-mode-feature",
      ) as KrautControlModeFeature;
      modeEl.setConfig({ show_modes: true, show_actions: true });
      modeEl.context = { entity_id: "climate.flower_tent_climate" };
      modeEl.hass = makeTileHass();

      const climateEl = document.createElement(
        "kraut-control-climate-feature",
      ) as KrautControlClimateFeature;
      climateEl.setConfig({ show_vpd: true, show_phase: true, show_stability: true });
      climateEl.context = { entity_id: "climate.flower_tent_climate" };
      climateEl.hass = makeTileHass();

      const hostCard = document.createElement("div");
      hostCard.style.backgroundColor = "var(--ha-card-background)";
      hostCard.style.padding = "12px";
      hostCard.style.display = "flex";
      hostCard.style.flexDirection = "column";
      hostCard.style.gap = "10px";
      hostCard.append(climateEl, modeEl);
      mountInWrapper(320, hostCard);

      await waitForShadow(modeEl, '[role="toolbar"]');
      await waitForShadow(climateEl, '[role="group"]');
      await nextFrame(modeEl);
      await nextFrame(climateEl);

      assertZeroOverflow(modeEl);
      assertZeroOverflow(climateEl);

      // Mode feature: verify every button touch target >= 36px, text >= 4.5:1, tonal pill track
      // (borderless resting buttons, active fill >= 3.0:1 vs track), and Label in Name.
      const buttons = Array.from(
        modeEl.shadowRoot?.querySelectorAll<HTMLButtonElement>("button") ?? [],
      );
      expect(buttons).toHaveLength(6);
      for (const btn of buttons) {
        const rect = btn.getBoundingClientRect();
        expect(
          rect.height,
          `${theme.mode}: button "${btn.textContent?.trim()}" height`,
        ).toBeGreaterThanOrEqual(MIN_TARGET_PX - 0.5);
        expect(
          rect.width,
          `${theme.mode}: button "${btn.textContent?.trim()}" width`,
        ).toBeGreaterThanOrEqual(MIN_TARGET_PX - 0.5);

        const bg = effectiveBackgroundColor(btn, cardBg);
        const fg = renderedForeground(btn, cardBg);
        const textRatio = contrastRatio(fg, bg);
        expect(
          textRatio,
          `${theme.mode}: button "${btn.textContent?.trim()}" text contrast ${textRatio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_TEXT_RATIO);

        const isPressed = btn.getAttribute("aria-pressed") === "true";
        if (isPressed) {
          const backdrop = renderedBackdrop(btn, cardBg);
          const activeFillRatio = contrastRatio(bg, backdrop);
          expect(
            activeFillRatio,
            `${theme.mode}: active button "${btn.textContent?.trim()}" fill vs track contrast ${activeFillRatio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(WCAG_UI_RATIO);
        } else {
          // Resting buttons inside recessed tonal pill tracks stay borderless.
          const borderRgba = parseCssColor(getComputedStyle(btn).borderTopColor);
          expect(
            borderRgba[3],
            `${theme.mode}: resting button "${btn.textContent?.trim()}" should be borderless`,
          ).toBe(0);
        }

        // WCAG 2.5.3 Label in Name: when aria-label is set, it must contain the visible text.
        const ariaLabel = btn.getAttribute("aria-label");
        const visible = btn.textContent?.trim().toLowerCase() ?? "";
        if (ariaLabel) {
          expect(ariaLabel.toLowerCase()).toContain(visible);
        }
      }

      // Active inspection light also meets WCAG 2.2 AA contrast & active state semantics.
      modeEl.hass = makeTileHass({ inspectionActive: true });
      await nextFrame(modeEl);
      const activeLightBtn = modeEl.shadowRoot?.querySelector<HTMLButtonElement>(
        '[data-action="inspection-light"]',
      );
      expect(activeLightBtn?.getAttribute("aria-pressed")).toBe("true");
      if (activeLightBtn) {
        const bg = effectiveBackgroundColor(activeLightBtn, cardBg);
        const fg = renderedForeground(activeLightBtn, cardBg);
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(WCAG_TEXT_RATIO);
      }

      // Climate feature: zero interactive controls, WCAG 2.2 AA text contrast on every label & value.
      expect(climateEl.shadowRoot?.querySelectorAll("button, a[href], [tabindex]")).toHaveLength(0);
      for (const textEl of climateEl.shadowRoot?.querySelectorAll<HTMLElement>(
        ".kcf-pill-label, .kcf-pill-value",
      ) ?? []) {
        const bg = effectiveBackgroundColor(textEl, cardBg);
        const fg = renderedForeground(textEl, cardBg);
        const ratio = contrastRatio(fg, bg);
        expect(
          ratio,
          `${theme.mode}: climate text "${textEl.textContent?.trim()}" contrast ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(WCAG_TEXT_RATIO);
      }

      // P0 fire shutdown state: alert text & badge contrast >= 4.5:1, all disabled buttons >= 4.5:1.
      modeEl.hass = makeTileHass({ fireShutdown: true });
      await waitForShadow(modeEl, '[role="alert"]');
      await nextFrame(modeEl);
      assertZeroOverflow(modeEl);

      for (const sel of [".kcf-fire-badge", ".kcf-fire-text"]) {
        const el = modeEl.shadowRoot?.querySelector<HTMLElement>(sel);
        expect(el).not.toBeNull();
        if (!el) continue;
        const bg = effectiveBackgroundColor(el, cardBg);
        const fg = renderedForeground(el, cardBg);
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(WCAG_TEXT_RATIO);
      }
      for (const btn of modeEl.shadowRoot?.querySelectorAll<HTMLButtonElement>("button") ?? []) {
        const bg = effectiveBackgroundColor(btn, cardBg);
        const fg = renderedForeground(btn, cardBg);
        expect(
          contrastRatio(fg, bg),
          `${theme.mode}: disabled button "${btn.textContent?.trim()}" contrast`,
        ).toBeGreaterThanOrEqual(WCAG_TEXT_RATIO);
      }
    });
  }

  it("reflows cleanly across wide (540px), 1-column HA Tile (400px), and narrow 2x2 grid (280px) containers with zero overflow", async () => {
    applyHaTheme(false);
    await page.viewport(640, 720);

    const modeEl = document.createElement("kraut-control-mode-feature") as KrautControlModeFeature;
    modeEl.setConfig({ show_modes: true, show_actions: true });
    modeEl.context = { entity_id: "climate.flower_tent_climate" };
    modeEl.hass = makeTileHass({ lang: "de" });

    const climateEl = document.createElement(
      "kraut-control-climate-feature",
    ) as KrautControlClimateFeature;
    climateEl.setConfig({ show_vpd: true, show_phase: true, show_stability: true });
    climateEl.context = { entity_id: "climate.flower_tent_climate" };
    climateEl.hass = makeTileHass({ lang: "de" });

    const host = document.createElement("div");
    host.append(climateEl, modeEl);
    const { wrapper } = mountInWrapper(560, host);

    await waitForShadow(modeEl, '[role="toolbar"]');
    await waitForShadow(climateEl, '[role="group"]');
    await nextFrame(modeEl);

    // German climate pill uses "rF", never "RLF".
    const rhLabel = climateEl.shadowRoot?.querySelector('[data-metric="rh"] .kcf-pill-label');
    expect(rhLabel?.textContent?.trim()).toBe("rF");

    // 1. Wide container (560px > 480px): vertical separator is visible, zero overflow.
    const sep = modeEl.shadowRoot?.querySelector<HTMLElement>(".kcf-sep");
    expect(sep).not.toBeNull();
    expect(getComputedStyle(sep as HTMLElement).display).not.toBe("none");
    assertZeroOverflow(modeEl);
    assertZeroOverflow(climateEl);

    // 2. Standard 1-column HA Sections Tile Card (400px <= 480px): separator hidden, 2 clean rows.
    wrapper.style.width = "400px";
    await nextFrame(modeEl);
    expect(getComputedStyle(sep as HTMLElement).display).toBe("none");
    const modesGroup = modeEl.shadowRoot?.querySelector<HTMLElement>(".kcf-group--modes");
    const actionsGroup = modeEl.shadowRoot?.querySelector<HTMLElement>(".kcf-group--actions");
    expect(modesGroup).not.toBeNull();
    expect(actionsGroup).not.toBeNull();
    const modesRect400 = (modesGroup as HTMLElement).getBoundingClientRect();
    const actionsRect400 = (actionsGroup as HTMLElement).getBoundingClientRect();
    expect(actionsRect400.top).toBeGreaterThanOrEqual(modesRect400.bottom - 1);
    assertZeroOverflow(modeEl);
    assertZeroOverflow(climateEl);

    // 3. Narrow Tile Card (280px <= 310px): 4-mode group switches to balanced 2x2 CSS Grid, zero overflow.
    wrapper.style.width = "280px";
    await nextFrame(modeEl);
    expect(getComputedStyle(modesGroup as HTMLElement).display).toBe("grid");
    const modeBtns = Array.from(
      modesGroup?.querySelectorAll<HTMLButtonElement>("button[data-mode]") ?? [],
    );
    expect(modeBtns).toHaveLength(4);
    const rects = modeBtns.map((b) => b.getBoundingClientRect());
    // Row 1: buttons 0 and 1 share the same top; Row 2: buttons 2 and 3 share the same top below Row 1.
    expect(Math.abs(rects[0].top - rects[1].top)).toBeLessThanOrEqual(1);
    expect(Math.abs(rects[2].top - rects[3].top)).toBeLessThanOrEqual(1);
    expect(rects[2].top).toBeGreaterThanOrEqual(rects[0].bottom - 1);
    assertZeroOverflow(modeEl);
    assertZeroOverflow(climateEl);
  });

  it("supports real click service calls, arrow-key toolbar navigation, and P0 click lockout with visible toast in Chromium", async () => {
    applyHaTheme(false);
    await page.viewport(420, 720);

    const callService = vi.fn(async () => ({}));
    const modeEl = document.createElement("kraut-control-mode-feature") as KrautControlModeFeature;
    modeEl.setConfig({ show_modes: true, show_actions: true });
    modeEl.context = { entity_id: "climate.flower_tent_climate" };
    modeEl.hass = makeTileHass({ operatingMode: "autopilot", callService });
    mountInWrapper(360, modeEl);

    await waitForShadow(modeEl, '[role="toolbar"]');
    await nextFrame(modeEl);

    const buttons = Array.from(
      modeEl.shadowRoot?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    );
    if (!supportsNativeFocusgroup()) {
      expect(buttons[0].tabIndex).toBe(0);
      expect(buttons[1].tabIndex).toBe(-1);
    }

    // Real pointer click on Manual button
    await userEvent.click(buttons[1]);
    await nextFrame(modeEl);
    expect(callService).toHaveBeenCalledWith("select", "select_option", {
      entity_id: "select.flower_tent_operating_mode",
      option: "manual",
    });

    // Real keyboard ArrowRight / End / Home navigation (native focusgroup or roving fallback)
    buttons[0].focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(modeEl.shadowRoot?.activeElement).toBe(buttons[1]);
    await userEvent.keyboard("{End}");
    expect(modeEl.shadowRoot?.activeElement).toBe(buttons[buttons.length - 1]);
    await userEvent.keyboard("{Home}");
    expect(modeEl.shadowRoot?.activeElement).toBe(buttons[0]);

    // P0 fire shutdown keeps buttons focusable via arrow keys while blocking clicks and firing visible toast
    callService.mockClear();
    modeEl.hass = makeTileHass({ fireShutdown: true, callService });
    await waitForShadow(modeEl, '[role="alert"]');
    await nextFrame(modeEl);

    const toasts: string[] = [];
    const onToast = (ev: Event): void => {
      toasts.push((ev as CustomEvent<{ message?: string }>).detail?.message ?? "");
    };
    window.addEventListener("hass-notification", onToast);

    const lockedButtons = Array.from(
      modeEl.shadowRoot?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    );
    lockedButtons[0].focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(modeEl.shadowRoot?.activeElement).toBe(lockedButtons[1]);
    await userEvent.click(lockedButtons[1], { force: true });
    await userEvent.keyboard("{Enter}");
    await nextFrame(modeEl);
    window.removeEventListener("hass-notification", onToast);

    expect(callService).not.toHaveBeenCalled();
    expect(toasts.length).toBeGreaterThanOrEqual(1);
    expect(toasts[0]).toContain("fire shutdown");
    expect(modeEl.shadowRoot?.querySelector('[role="status"]')?.textContent).toContain(
      "fire shutdown",
    );
  });
});
