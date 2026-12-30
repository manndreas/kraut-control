/**
 * Deterministic real-Chromium visual regression smoke baselines for
 * representative KrautControl Lit cards across Light & Dark HA themes.
 *
 * Canonical baselines are generated on Ubuntu Linux via
 * `.github/workflows/update-visual-baselines.yml`. Never commit `*-darwin.png`
 * files; local macOS updates are strictly for verifying harness stability.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import type { KrautControlLightCycleCard } from "../../src/cards/light_cycle/light-cycle-card.ts";
import "../../src/cards/light_cycle/light-cycle-card.ts";
import type { KrautControlStatusCard } from "../../src/cards/status/status-card.ts";
import "../../src/cards/status/status-card.ts";
import type { HomeAssistant } from "../../src/types.ts";
import {
  createMockHass,
  makeLightCyclePayload,
  makeStatusTelemetryPayload,
} from "../fixtures/payloads.ts";
import { applyHaTheme, setupBrowserSuite, waitForShadow } from "./_helpers.ts";

setupBrowserSuite();

type ThemeMode = "light" | "dark";
type ViewportWidth = 412 | 880;
type VisualCardTag = "kraut-control-status-card" | "kraut-control-light-cycle-card";

interface VisualCardElement extends HTMLElement {
  hass: HomeAssistant | null | undefined;
  setConfig(config: Record<string, unknown>): void;
  updateComplete: Promise<boolean>;
}

const DETERMINISTIC_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const PAGE_BG_BY_THEME: Readonly<Record<ThemeMode, string>> = {
  light: "#fafafa",
  dark: "#111111",
};
const HOST_STYLE_ID = "kc-visual-regression-host-style";
const VIEWPORT_HEIGHT = 2200;

const SCREENSHOT_OPTIONS = {
  comparatorName: "pixelmatch" as const,
  comparatorOptions: {
    allowedMismatchedPixelRatio: 0.015,
    threshold: 0.2,
  },
  screenshotOptions: {
    animations: "disabled" as const,
    caret: "hide" as const,
    scale: "css" as const,
  },
};

let _shadowFreezeSheet: CSSStyleSheet | null = null;

function getShadowFreezeSheet(): CSSStyleSheet {
  if (!_shadowFreezeSheet) {
    _shadowFreezeSheet = new CSSStyleSheet();
    _shadowFreezeSheet.replaceSync(`
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
        caret-color: transparent !important;
      }
    `);
  }
  return _shadowFreezeSheet;
}

function installDeterministicHostStyle(): void {
  if (document.getElementById(HOST_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = HOST_STYLE_ID;
  style.textContent = `
    html, body {
      margin: 0;
      padding: 0;
      font-family: ${DETERMINISTIC_FONT_STACK};
      font-synthesis: none;
      -webkit-font-smoothing: antialiased;
      text-rendering: geometricPrecision;
      overflow-x: hidden;
    }
    *, *::before, *::after {
      animation: none !important;
      transition: none !important;
      caret-color: transparent !important;
    }
  `;
  document.head.appendChild(style);
}

function removeDeterministicHostStyle(): void {
  document.getElementById(HOST_STYLE_ID)?.remove();
  document.documentElement.style.removeProperty("background");
  document.body.style.removeProperty("background");
}

async function settleShadowTree(root: ShadowRoot | null): Promise<void> {
  if (!root) return;
  const freezeSheet = getShadowFreezeSheet();
  if (!root.adoptedStyleSheets.includes(freezeSheet)) {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, freezeSheet];
  }
  for (const anim of root.getAnimations()) {
    anim.finish();
  }
  const nestedElements = Array.from(root.querySelectorAll<HTMLElement>("*"));
  for (const el of nestedElements) {
    const maybeLit = el as HTMLElement & { updateComplete?: Promise<boolean> };
    if (maybeLit.updateComplete) {
      await maybeLit.updateComplete;
    }
    if (el.shadowRoot) {
      await settleShadowTree(el.shadowRoot);
    }
  }
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

interface SnapshotCase<T extends VisualCardElement = VisualCardElement> {
  readonly name: string;
  readonly tag: VisualCardTag;
  readonly theme: ThemeMode;
  readonly width: ViewportWidth;
  readonly config: Record<string, unknown>;
  readonly hass: () => HomeAssistant;
  readonly waitForSelector: string;
  readonly beforeCapture?: (card: T) => Promise<void>;
}

async function captureCardSnapshot<T extends VisualCardElement>(
  spec: SnapshotCase<T>,
): Promise<void> {
  const dark = spec.theme === "dark";
  const pageBg = PAGE_BG_BY_THEME[spec.theme];
  await page.viewport(spec.width, VIEWPORT_HEIGHT);
  applyHaTheme(dark);
  document.documentElement.style.background = pageBg;
  document.body.style.background = pageBg;

  const wrap = document.createElement("div");
  wrap.style.width = `${spec.width - 16}px`;
  wrap.style.margin = "0";
  wrap.style.padding = "8px";
  wrap.style.boxSizing = "content-box";
  wrap.style.background = pageBg;
  wrap.style.fontFamily = DETERMINISTIC_FONT_STACK;
  wrap.style.animation = "none";
  wrap.style.transition = "none";

  const card = document.createElement(spec.tag) as T;
  if (typeof card.setConfig !== "function") {
    throw new Error(`Custom element <${spec.tag}> is not registered as a KrautControl card`);
  }

  try {
    card.setConfig(spec.config);
    wrap.appendChild(card);
    document.body.appendChild(wrap);
    card.hass = spec.hass();

    await waitForShadow(card, spec.waitForSelector);
    await card.updateComplete;

    if (spec.beforeCapture) {
      await spec.beforeCapture(card);
    }

    await card.updateComplete;
    await settleShadowTree(card.shadowRoot);
    await document.fonts.ready;
    await nextAnimationFrame();
    await nextAnimationFrame();

    await expect(page.elementLocator(wrap)).toMatchScreenshot(spec.name, SCREENSHOT_OPTIONS);
  } finally {
    wrap.remove();
  }
}

beforeEach(async () => {
  await commands.setReducedMotion("reduce");
  installDeterministicHostStyle();
});

afterEach(async () => {
  removeDeterministicHostStyle();
  await commands.setReducedMotion("no-preference");
});

const STATUS_CONFIG: Record<string, unknown> = {
  entity: "sensor.flower_tent_1_controller_status",
  growbox: "Flower Tent 1",
  language: "en",
  show_telemetry: true,
  alerts: [
    {
      entity: "binary_sensor.flower_tent_1_condensation_risk",
      kind: "condensation_risk",
      severity: "error",
      detail_attribute: "detail",
    },
  ],
};

function makeDeterministicStatusHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makeStatusTelemetryPayload({
      language: "en",
      growbox: "Flower Tent 1",
    }),
    states: {
      "sensor.flower_tent_1_controller_status": {
        state: "dehumidifying",
        attributes: {
          status_reason: "Mold and dew-point ceiling guard active",
          active_priority: "P1_MOLD_GUARD",
        },
      },
      "binary_sensor.flower_tent_1_condensation_risk": {
        state: "on",
        attributes: {
          detail: "58.5% RH above 55% ceiling",
        },
      },
    },
  }).hass;
}

const LIGHT_CYCLE_CONFIG: Record<string, unknown> = {
  growbox: "Flower Tent 1",
  show_header: true,
  language: "en",
};

function makeDeterministicLightCycleHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makeLightCyclePayload({
      language: "en",
      growbox: "Flower Tent 1",
      phase: "early_flower",
      phase_label: "Early Flower",
      is_lights_on: true,
      actual_light_is_on: true,
      current_light_pct: 75,
      current_light_power_w: 185,
      lights_on_time: "08:00",
      lights_off_time: "20:00",
      lights_on_minutes: 480,
      hours_on: 12,
      hours_off: 12,
      next_transition_utc: "2026-06-15T20:00:00+00:00",
      next_transition_local: "20:00",
      next_transition_action: "off",
      minutes_until_transition: 480,
      sunrise_ramp_minutes: 30,
      sunset_ramp_minutes: 30,
      pre_dark_purge_minutes: 20,
      quiet_hours_enabled: true,
      quiet_hours_active_now: false,
      quiet_hours_start: "22:00",
      quiet_hours_end: "07:00",
      quiet_hours_start_minutes: 1320,
      quiet_hours_end_minutes: 420,
      dark_period_light_leak_guard: true,
      server_now_utc: "2026-06-15T12:00:00+00:00",
      server_local_minutes: 720,
    }),
  }).hass;
}

describe("KrautControl cards visual regression smoke baselines", () => {
  const statusCases: ReadonlyArray<SnapshotCase<KrautControlStatusCard>> = [
    {
      name: "status-light-412",
      tag: "kraut-control-status-card",
      theme: "light",
      width: 412,
      config: STATUS_CONFIG,
      hass: makeDeterministicStatusHass,
      waitForSelector: '[data-telemetry-block="true"]',
    },
    {
      name: "status-dark-880",
      tag: "kraut-control-status-card",
      theme: "dark",
      width: 880,
      config: STATUS_CONFIG,
      hass: makeDeterministicStatusHass,
      waitForSelector: '[data-telemetry-block="true"]',
    },
  ];

  for (const spec of statusCases) {
    it(`matches baseline: ${spec.name}`, async () => {
      await captureCardSnapshot(spec);
    });
  }

  const lightCycleCases: ReadonlyArray<SnapshotCase<KrautControlLightCycleCard>> = [
    {
      name: "light-cycle-light-412",
      tag: "kraut-control-light-cycle-card",
      theme: "light",
      width: 412,
      config: LIGHT_CYCLE_CONFIG,
      hass: makeDeterministicLightCycleHass,
      waitForSelector: "svg.lc-svg",
      beforeCapture: async (card) => {
        await vi.waitFor(() => {
          const cursor = card.shadowRoot?.querySelector<HTMLElement>(".lc-now-cursor");
          expect(cursor?.style.left.endsWith("px")).toBe(true);
        });
      },
    },
    {
      name: "light-cycle-dark-880",
      tag: "kraut-control-light-cycle-card",
      theme: "dark",
      width: 880,
      config: LIGHT_CYCLE_CONFIG,
      hass: makeDeterministicLightCycleHass,
      waitForSelector: "svg.lc-svg",
      beforeCapture: async (card) => {
        await vi.waitFor(() => {
          const cursor = card.shadowRoot?.querySelector<HTMLElement>(".lc-now-cursor");
          expect(cursor?.style.left.endsWith("px")).toBe(true);
        });
      },
    },
  ];

  for (const spec of lightCycleCases) {
    it(`matches baseline: ${spec.name}`, async () => {
      await captureCardSnapshot(spec);
    });
  }
});
