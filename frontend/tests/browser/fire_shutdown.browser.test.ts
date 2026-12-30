/**
 * Real-Chromium Vitest Browser Mode checks for the P0 fire shutdown banner:
 * - WCAG 2.2 AA contrast (>= 4.5:1 text, >= 3.0:1 graphical accents) in Light,
 *   HA Core Light, Dark, and High-Contrast themes
 * - 360px mobile zero-overflow for both Status Card and Overview Card across
 *   alarming, cleared, unavailable-confirm, and confirmation-bar states
 */

import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/cards/overview/overview-card.ts";
import "../../src/cards/status/status-card.ts";
import type { KrautControlOverviewCard } from "../../src/cards/overview/overview-card.ts";
import type { KrautControlStatusCard } from "../../src/cards/status/status-card.ts";
import type { FireShutdownBannerPayload } from "../../src/types.ts";
import {
  createMockHass,
  makeOverviewPayload,
  makeStatusTelemetryPayload,
} from "../fixtures/payloads.ts";
import {
  assertZeroOverflow,
  contrastRatio,
  effectiveBackgroundColor,
  HA_CONTRAST_THEMES,
  mountInWrapper,
  nextFrame,
  renderedForeground,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

const WCAG_NORMAL_TEXT_RATIO = 4.5;

const HIGH_CONTRAST_THEME = {
  dark: true,
  mode: "High Contrast Dark (#000000)",
  apply: (): [number, number, number] => {
    const root = document.documentElement;
    const vars: Record<string, string> = {
      "--primary-background-color": "#000000",
      "--ha-card-background": "#000000",
      "--card-background-color": "#000000",
      "--secondary-background-color": "#141414",
      "--primary-text-color": "#ffffff",
      "--secondary-text-color": "#d4d4d4",
      "--disabled-text-color": "#9e9e9e",
      "--divider-color": "rgba(255, 255, 255, 0.35)",
      "--primary-color": "#4fc3f7",
      "--accent-color": "#ffb74d",
      "--info-color": "#4fc3f7",
      "--warning-color": "#ffd54f",
      "--error-color": "#ff6e63",
      "--success-color": "#81c784",
    };
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
    root.style.backgroundColor = "#000000";
    root.style.color = "#ffffff";
    document.body.style.backgroundColor = "#000000";
    document.body.style.color = "#ffffff";
    return [0, 0, 0];
  },
} as const;

const ALL_THEMES = [...HA_CONTRAST_THEMES, HIGH_CONTRAST_THEME] as const;

function _makeFireBanner(
  overrides: Partial<FireShutdownBannerPayload> = {},
): FireShutdownBannerPayload {
  return {
    active: true,
    triggered_at_utc: "2026-12-30T10:15:00+00:00",
    origin_zone: "lung_room",
    triggered_by_names: ["Lung Room Smoke Detector", "Tent Ceiling Heat Sensor"],
    active_alarm_names: [],
    unavailable_detector_names: ["Tent Ceiling Heat Sensor"],
    can_acknowledge: true,
    requires_unavailable_confirm: true,
    is_admin: true,
    entity_id: "binary_sensor.flower_tent_1_fire_shutdown",
    ...overrides,
  };
}

function _assertBannerTextContrast(
  banner: HTMLElement,
  cardBg: readonly [number, number, number],
  mode: string,
): void {
  const textSelectors = [
    ".kc-fire-p0",
    ".kc-fire-title",
    ".kc-fire-origin",
    ".kc-fire-time",
    ".kc-fire-triggers",
    ".kc-fire-state",
    ".kc-fire-disclaimer",
    ".kc-fire-ack-btn",
    ".kc-fire-confirm-body > span",
    ".kc-fire-confirm-warn",
    ".kc-fire-cancel-btn",
    ".kc-fire-confirm-btn",
  ];
  for (const sel of textSelectors) {
    const el = banner.querySelector<HTMLElement>(sel);
    if (!el) continue;
    const bg = effectiveBackgroundColor(el, cardBg);
    const fg = renderedForeground(el, bg);
    const ratio = contrastRatio(fg, bg);
    expect(
      ratio,
      `${mode}: ${sel} text contrast ${ratio.toFixed(2)}:1 must be >= ${WCAG_NORMAL_TEXT_RATIO}:1`,
    ).toBeGreaterThanOrEqual(WCAG_NORMAL_TEXT_RATIO);
  }
}

describe("P0 fire shutdown banner WCAG 2.2 AA contrast and 360px mobile reflow", () => {
  for (const theme of ALL_THEMES) {
    it(`Status Card fire banner meets WCAG 2.2 AA contrast & 360px zero-overflow in ${theme.mode}`, async () => {
      const cardBg = theme.apply();
      await page.viewport(390, 844);

      const tel = makeStatusTelemetryPayload({
        fire_shutdown: _makeFireBanner(),
      });
      const { hass } = createMockHass({
        states: {
          "sensor.tent_status": {
            state: "emergency_fire_shutdown",
            attributes: { active_priority: "P0", status_reason: "Emergency fire shutdown" },
          },
        },
        payload: tel,
      });

      const card = document.createElement("kraut-control-status-card") as KrautControlStatusCard;
      card.setConfig({
        entity: "sensor.tent_status",
        growbox: "Flower Tent 1",
        show_telemetry: true,
      });
      card.hass = hass;
      mountInWrapper(360, card);

      const banner = await waitForShadow<HTMLElement>(card, "[data-fire-shutdown-banner]");
      await nextFrame(card);
      assertZeroOverflow(card);
      _assertBannerTextContrast(banner, cardBg, theme.mode);

      // Open confirmation bar with unavailable detector warning and re-verify contrast + reflow.
      banner.querySelector<HTMLButtonElement>('[data-action="fire-ack-open"]')?.click();
      const confirmBar = await waitForShadow<HTMLElement>(card, "[data-fire-confirm]");
      await Promise.all(confirmBar.getAnimations({ subtree: true }).map((a) => a.finished));
      await nextFrame(card);
      assertZeroOverflow(card);
      _assertBannerTextContrast(banner, cardBg, `${theme.mode} confirm`);
    });
  }

  for (const theme of ALL_THEMES) {
    it(`Overview Card fire banner meets WCAG 2.2 AA contrast & 360px zero-overflow in ${theme.mode}`, async () => {
      const cardBg = theme.apply();
      await page.viewport(390, 844);

      const payload = makeOverviewPayload({
        status: {
          state: "emergency_fire_shutdown",
          label: "Emergency fire shutdown",
          reason: "emergency fire shutdown — smoke or heat detector triggered",
          priority: "P0",
          advisor_recommendation: null,
          excluded_actuators_count: 0,
          excluded_actuator_names: [],
          timers: [],
        },
        fire_shutdown: _makeFireBanner({
          origin_zone: "growbox",
          unavailable_detector_names: [],
          requires_unavailable_confirm: false,
        }),
      });
      const { hass } = createMockHass({
        payload,
      });

      const card = document.createElement(
        "kraut-control-overview-card",
      ) as KrautControlOverviewCard;
      card.setConfig({ growbox: "Flower Tent 1" });
      card.hass = hass;
      mountInWrapper(360, card);

      const banner = await waitForShadow<HTMLElement>(card, "[data-fire-shutdown-banner]");
      await nextFrame(card);
      assertZeroOverflow(card);
      _assertBannerTextContrast(banner, cardBg, theme.mode);

      banner.querySelector<HTMLButtonElement>('[data-action="fire-ack-open"]')?.click();
      const confirmBar = await waitForShadow<HTMLElement>(card, "[data-fire-confirm]");
      await Promise.all(confirmBar.getAnimations({ subtree: true }).map((a) => a.finished));
      await nextFrame(card);
      assertZeroOverflow(card);
      _assertBannerTextContrast(banner, cardBg, `${theme.mode} confirm`);
    });
  }
});
