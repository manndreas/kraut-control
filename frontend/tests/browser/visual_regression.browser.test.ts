/**
 * Deterministic real-Chromium visual regression baselines covering all 14
 * KrautControl Lit cards (plus key secondary layouts) across Light & Dark HA
 * themes and mobile/tablet/desktop widths.
 *
 * Canonical baselines are generated on Ubuntu Linux via
 * `.github/workflows/update-visual-baselines.yml`. Never commit `*-darwin.png`
 * files; local macOS updates are strictly for verifying harness determinism.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page } from "vitest/browser";

import "../../src/cards/actuators/actuators-card.ts";
import "../../src/cards/camera/camera-card.ts";
import "../../src/cards/climate_chart/climate-chart-card.ts";
import "../../src/cards/curing/curing-card.ts";
import "../../src/cards/field_guide/field-guide-card.ts";
import "../../src/cards/irrigation/irrigation-card.ts";
import "../../src/cards/journal/journal-card.ts";
import "../../src/cards/light_cycle/light-cycle-card.ts";
import "../../src/cards/nav/nav-card.ts";
import "../../src/cards/overview/overview-card.ts";
import "../../src/cards/phase_tip/phase-tip-card.ts";
import "../../src/cards/run/run-card.ts";
import "../../src/cards/settings/settings-card.ts";
import "../../src/cards/status/status-card.ts";
import type { HomeAssistant } from "../../src/types.ts";
import {
  createMockHass,
  makeActuatorDevice,
  makeActuatorSensor,
  makeActuatorsPayload,
  makeCameraItem,
  makeCameraPayload,
  makeCameraSnapshotItem,
  makeClimateTargetsPayload,
  makeCuringContainer,
  makeCuringDrying,
  makeCuringPayload,
  makeIrrigationPayload,
  makeIrrigationZone,
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
  makeLightCyclePayload,
  makeNavSummaryPayload,
  makeOverviewPayload,
  makePhaseTipPayload,
  makeRunCarbonFilter,
  makeRunPayload,
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
  makeStatusTelemetryPayload,
} from "../fixtures/payloads.ts";
import {
  applyHaTheme,
  installFieldGuideLocaleFetchMock,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

type ThemeMode = "light" | "dark";
type ViewportWidth = 412 | 880 | 1280;
type VisualCardTag =
  | "kraut-control-status-card"
  | "kraut-control-light-cycle-card"
  | "kraut-control-overview-card"
  | "kraut-control-nav-card"
  | "kraut-control-climate-chart-card"
  | "kraut-control-actuators-card"
  | "kraut-control-irrigation-card"
  | "kraut-control-curing-card"
  | "kraut-control-camera-card"
  | "kraut-control-run-card"
  | "kraut-control-journal-card"
  | "kraut-control-phase-tip-card"
  | "kraut-control-field-guide-card"
  | "kraut-control-settings-card";

interface VisualCardElement extends HTMLElement {
  hass: HomeAssistant | null | undefined;
  setConfig(config: Record<string, unknown>): void;
  updateComplete: Promise<boolean>;
}

const FIXED_NOW_ISO = "2026-06-15T12:00:00+00:00";
const FIXED_NOW_MS = Date.UTC(2026, 5, 15, 12, 0, 0);

// Deterministic 1x1 solid foliage-green PNG (byte-identical across Linux/macOS, zero network requests).
const STATIC_STAGE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkWMr4HwADewHP7b446QAAAABJRU5ErkJggg==";
const STATIC_STAGE_BYTES = Uint8Array.from(atob(STATIC_STAGE_PNG_B64), (ch) => ch.charCodeAt(0));

const staticImageFetch = async () =>
  new Response(new Blob([STATIC_STAGE_BYTES], { type: "image/png" }), {
    status: 200,
    headers: { "content-type": "image/png" },
  });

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
    if (el instanceof HTMLImageElement && el.src) {
      await el.decode().catch(() => {});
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

interface SnapshotCase {
  readonly name: string;
  readonly tag: VisualCardTag;
  readonly theme: ThemeMode;
  readonly width: ViewportWidth;
  readonly config: Record<string, unknown>;
  readonly hass: () => HomeAssistant;
  readonly waitForSelector: string;
  readonly beforeCapture?: (card: VisualCardElement) => Promise<void>;
}

async function captureCardSnapshot(spec: SnapshotCase): Promise<void> {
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

  const card = document.createElement(spec.tag) as VisualCardElement;
  if (typeof card.setConfig !== "function") {
    throw new Error(`Custom element <${spec.tag}> is not registered as a KrautControl card`);
  }

  try {
    card.setConfig(spec.config);
    wrap.appendChild(card);
    document.body.appendChild(wrap);
    card.hass = spec.hass();

    await waitForShadow(card, spec.waitForSelector, 4000);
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
  // Freeze only Date so relative times and chart domains stay 100% deterministic
  // while keeping real browser animation frames and timers intact.
  vi.useFakeTimers({ now: FIXED_NOW_MS, toFake: ["Date"] });
  await commands.setReducedMotion("reduce");
  installDeterministicHostStyle();
});

afterEach(async () => {
  vi.useRealTimers();
  removeDeterministicHostStyle();
  await commands.setReducedMotion("no-preference");
});

// ---------------------------------------------------------------------------
// Deterministic Fixtures for All 14 KrautControl Cards
// ---------------------------------------------------------------------------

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
      server_now_utc: FIXED_NOW_ISO,
      server_local_minutes: 720,
    }),
  }).hass;
}

function makeDeterministicOverviewHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makeOverviewPayload({
      camera_entity_id: null,
    }),
  }).hass;
}

function makeDeterministicNavHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makeNavSummaryPayload({
      run_day: 34,
      snapshot_count: 14,
      journal_count: 6,
      devices_total: 5,
      devices_active: 3,
      devices_paused: 1,
      devices_fault: 1,
      carbon_filter_status: "warning",
      carbon_filter_wear_pct: 84,
    }),
  }).hass;
}

function makeDeterministicClimateChartHass(): HomeAssistant {
  const targets = makeClimateTargetsPayload({
    growbox: "Flower Tent 1",
    server_now_utc: FIXED_NOW_ISO,
    dark_intervals: [["2026-06-14T20:00:00+00:00", "2026-06-15T08:00:00+00:00"]],
    stratification: {
      temp_delta_c: 2.9,
      temp_top_c: 26.2,
      temp_bottom_c: 23.3,
      is_stratified: true,
    },
  });
  const history = {
    "sensor.browser_tent_leaf_vpd": Array.from({ length: 13 }, (_, idx) => {
      const wave = Math.sin((idx / 12) * Math.PI * 2);
      return {
        s: (1.15 + wave * 0.14).toFixed(2),
        lu: (FIXED_NOW_MS - (24 - idx * 2) * 3_600_000) / 1000,
      };
    }),
  };
  return createMockHass({
    language: "en",
    states: {
      "sensor.browser_tent_leaf_vpd": { state: "1.15" },
      "sensor.browser_tent_temp": { state: "24.5" },
      "sensor.browser_tent_rh": { state: "54.0" },
    },
    callWS: async (msg) => (msg.type === "kraut_control/climate_targets" ? targets : history),
  }).hass;
}

function makeDeterministicActuatorsTentHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    user: { is_admin: true },
    payload: makeActuatorsPayload({
      growbox: "Flower Tent 1",
      excluded_count: 1,
      settings_path: "/kraut-control/settings",
      field_guide_path: "/kraut-control/field-guide",
      devices: [
        makeActuatorDevice({
          actuator_id: "fan.exhaust",
          name: "Inline Exhaust Fan 150mm",
          actual_label: "65%",
          target_label: "65%",
          priority: "P2",
          limit: {
            kind: "quiet_hours",
            unconstrained_pct: 80,
            applied_pct: 65,
            setting_entity_id: null,
          },
          power_w: 28.4,
        }),
        makeActuatorDevice({
          actuator_id: "fan.circ",
          name: "Canopy Circulation Fan",
          role: "circulation_fan",
          role_label: "Circulation",
          icon: "mdi:fan-auto",
          actual_label: "40%",
          target_label: "40%",
          priority: "P3",
          reason_label: "canopy airflow baseline",
          power_w: 11.2,
        }),
        makeActuatorDevice({
          actuator_id: "switch.dehum",
          name: "Tent Dehumidifier",
          role: "dehumidifier",
          role_label: "Dehumidifier",
          icon: "mdi:air-humidifier-off",
          actual_is_on: true,
          actual_label: "On",
          target_label: "On",
          priority: "P1",
          reason_label: "mold ceiling guard",
          capacity_state: "at_capacity",
          power_w: 195.0,
        }),
        makeActuatorDevice({
          actuator_id: "switch.heater",
          name: "Tube Heater",
          role: "heater",
          role_label: "Heater",
          icon: "mdi:radiator",
          actual_is_on: false,
          actual_label: "Off",
          target_turn_on: false,
          target_label: "Off",
          control_state: "excluded",
          control_state_label: "Paused",
          excluded: true,
          priority: "P3",
          reason_label: "user paused",
          power_w: 0,
        }),
      ],
      sensors: [
        makeActuatorSensor({
          entity_id: "sensor.tent_temp",
          name: "Canopy Temperature",
          metric: "temp",
          placement: "canopy",
          placement_label: "Canopy",
          value_label: "24.6 °C",
        }),
        makeActuatorSensor({
          entity_id: "sensor.tent_rh",
          name: "Canopy Humidity",
          metric: "rh",
          placement: "canopy",
          placement_label: "Canopy",
          value_label: "53.8%",
        }),
      ],
    }),
  }).hass;
}

function makeDeterministicActuatorsLungRoomHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    user: { is_admin: true },
    payload: makeActuatorsPayload({
      growbox: "Flower Tent 1",
      devices: [
        makeActuatorDevice({
          actuator_id: "humidifier.lr_dehum",
          name: "Lung Room Dehumidifier",
          scope: "lung_room",
          scope_label: "Lung Room",
          role: "dehumidifier",
          role_label: "Dehumidifier",
          icon: "mdi:air-humidifier-off",
          actual_is_on: true,
          actual_label: "48% RH",
          target_label: "45% RH",
          priority: "P1",
          reason_label: "shared tent drying demand",
          power_w: 240.0,
        }),
        makeActuatorDevice({
          actuator_id: "climate.lr_ac",
          name: "Room Mini-Split",
          scope: "lung_room",
          scope_label: "Lung Room",
          role: "cooler",
          role_label: "Cooling",
          icon: "mdi:snowflake",
          actual_is_on: true,
          actual_label: "21.0 °C",
          target_label: "20.5 °C",
          priority: "P2",
          reason_label: "intake pre-cooling",
          power_w: 410.0,
        }),
      ],
      sensors: [
        makeActuatorSensor({
          entity_id: "sensor.lr_temp",
          name: "Lung Room Temp",
          metric: "temp",
          placement: "monitor_only",
          placement_label: "Lung Room",
          value_label: "20.8 °C",
        }),
        makeActuatorSensor({
          entity_id: "sensor.lr_rh",
          name: "Lung Room Humidity",
          metric: "rh",
          placement: "monitor_only",
          placement_label: "Lung Room",
          value_label: "47.2%",
        }),
      ],
    }),
  }).hass;
}

function makeDeterministicIrrigationHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makeIrrigationPayload({
      server_now_utc: FIXED_NOW_ISO,
      zones: [
        makeIrrigationZone({
          zone_id: "zone_1",
          name: "Coco Drip Zone",
          last_watered_iso: "2026-06-15T10:30:00Z",
          nutrient_drift: true,
        }),
        makeIrrigationZone({
          zone_id: "zone_2",
          name: "Bed 2 — Living Soil",
          substrate: "soil_peat",
          substrate_label: "Living Soil",
          is_locked: true,
          severity: "error",
          status: "locked_no_moisture_response",
          status_label: "Locked",
          lockout_reason: "No VWC rise after last pulse",
          last_watered_iso: "2026-06-15T09:00:00Z",
          vwc_pct: 34.0,
          target_vwc_band: [40, 56],
          can_water_now: false,
          can_reset_lockout: true,
        }),
      ],
    }),
  }).hass;
}

function makeDeterministicCuringHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makeCuringPayload({
      server_now_utc: FIXED_NOW_ISO,
      drying: makeCuringDrying(),
      containers: [
        makeCuringContainer({
          container_id: "jar1",
          name: "Jar 1 — Top Colas",
          humidity_pct: 65.2,
          temperature_c: 19.4,
          burp_needed: true,
          rh_status: "burp_needed",
          last_burped_at: "2026-06-14T20:00:00+00:00",
        }),
        makeCuringContainer({
          container_id: "jar2",
          name: "Jar 2 — Mid Buds",
          humidity_pct: 60.4,
          temperature_c: 19.1,
          burp_needed: false,
          rh_status: "in_band",
          last_burped_at: "2026-06-15T08:00:00+00:00",
        }),
      ],
    }),
  }).hass;
}

function makeDeterministicCameraHass(darkGuarded = false): HomeAssistant {
  return createMockHass({
    language: "en",
    fetchWithAuth: staticImageFetch,
    payload: makeCameraPayload({
      entry_id: "e_vis_cam",
      growbox: "Flower Tent 1",
      field_guide_path: "/kraut-control/field-guide",
      is_lights_on: !darkGuarded,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: !darkGuarded,
      capture_block_reason: darkGuarded ? "dark_period_flowering" : null,
      cameras: [
        makeCameraItem({
          entity_id: "camera.vis_top",
          label: "Top Canopy",
          last_captured_at: "2026-06-15T10:00:00+00:00",
          recent_snapshots: [
            makeCameraSnapshotItem({
              entry_id: "snap-34",
              captured_at: "2026-06-15T10:00:00+00:00",
              run_day: 34,
              file_path: "snaps/d34.jpg",
              image_url: "/api/kraut_control/snapshots/e_vis_cam/d34.jpg",
              starred: true,
              note: "Dense frosty tips",
            }),
            makeCameraSnapshotItem({
              entry_id: "snap-33",
              captured_at: "2026-06-14T10:00:00+00:00",
              run_day: 33,
              file_path: "snaps/d33.jpg",
              image_url: "/api/kraut_control/snapshots/e_vis_cam/d33.jpg",
            }),
          ],
          compare_snapshot: makeCameraSnapshotItem({
            entry_id: "snap-27",
            captured_at: "2026-06-08T10:00:00+00:00",
            run_day: 27,
            file_path: "snaps/d27.jpg",
            image_url: "/api/kraut_control/snapshots/e_vis_cam/d27.jpg",
          }),
          compare_days_apart: 7,
        }),
        makeCameraItem({
          entity_id: "camera.vis_side",
          label: "Side View",
          snapshot_count: 6,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
          recent_snapshots: [],
          compare_snapshot: null,
          compare_days_apart: null,
        }),
      ],
    }),
    states: {
      "camera.vis_top": { state: "idle", attributes: {} },
      "camera.vis_side": { state: "idle", attributes: {} },
      "sensor.flower_tent_status": { state: "optimal" },
    },
  }).hass;
}

function makeDeterministicRunHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makeRunPayload({
      server_now_utc: FIXED_NOW_ISO,
      stability_current_pct: 91.4,
      stability_run_avg_pct: 89.2,
      stability_level: "good",
      carbon_filter: makeRunCarbonFilter({
        wear_hours: 6880,
        max_hours: 8000,
        wear_pct: 86.0,
        status: "warning",
      }),
    }),
  }).hass;
}

function makeDeterministicJournalHass(): HomeAssistant {
  const activeRun = makeJournalRunSummary({
    run_id: "run-vis-2",
    run_name: "Summer Haze",
    started_at: "2026-06-01T08:00:00+00:00",
    total_days: 15,
    journal_count: 2,
    snapshot_count: 2,
  });
  return createMockHass({
    language: "en",
    fetchWithAuth: staticImageFetch,
    payload: makeJournalPayload({
      growbox: "Flower Tent 1",
      runs: [activeRun],
      selected_run: { ...activeRun },
      snapshots: [
        makeJournalSnapshotItem({
          entry_id: "snap-vis-1",
          captured_at: "2026-06-14T12:00:00+00:00",
          image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
        }),
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "journal-vis-1",
          entry_id: "entry-vis-1",
          timestamp_utc: "2026-06-14T12:00:00+00:00",
          run_day: 14,
          phase: "early_veg",
          phase_label: "Early Veg",
          phase_day: 8,
          tags: ["training"],
          tag_labels: ["Training"],
          primary_tag: "training",
          primary_icon: "mdi:content-cut",
          content: "Topped above 4th node and balanced canopy.",
          canopy_temp_c: 24.8,
          canopy_rh_pct: 60,
          leaf_vpd_kpa: 1.08,
          media: [
            makeJournalMediaItem({
              captured_at: "2026-06-14T12:00:00+00:00",
              image_url: "/api/kraut_control/snapshots/entry-1/day014.jpg",
            }),
          ],
        }),
        makeJournalTimelineItem({
          id: "journal-vis-2",
          entry_id: "entry-vis-2",
          timestamp_utc: "2026-06-11T09:00:00+00:00",
          run_day: 11,
          phase: "early_veg",
          phase_label: "Early Veg",
          phase_day: 5,
          tags: ["watering_feeding"],
          tag_labels: ["Watering / Feeding"],
          primary_tag: "watering_feeding",
          primary_icon: "mdi:watering-can-outline",
          content: "Fed 1.4 mS/cm balanced base nutrients, pH 5.9.",
          canopy_temp_c: 24.4,
          canopy_rh_pct: 62,
          leaf_vpd_kpa: 1.02,
        }),
      ],
    }),
  }).hass;
}

function makeDeterministicPhaseTipHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    payload: makePhaseTipPayload({
      growbox: "Flower Tent 1",
      deviations: [
        {
          label: "Day Temp",
          configured: "23.0–24.5 °C",
          recommended: "24.5–25.5 °C",
          source: "Custom recipe",
        },
      ],
      substrate_tips: [
        {
          label: "Substrate",
          name: "Coco / Rockwool",
          vwc_band: "50–68",
          tip: "Keep feed pH near `5.8–6.0` and allow 10–15% runoff.",
        },
      ],
    }),
  }).hass;
}

const VISUAL_FG_LOCALE_URL = "/__visual_fg_locale";

const FIELD_GUIDE_CONFIG: Record<string, unknown> = {
  type: "custom:kraut-control-field-guide-card",
  language: "en",
  initial_tab: "diagnostics",
  available_locales: ["en", "de"],
  locale_base_url: VISUAL_FG_LOCALE_URL,
  tent_contexts: [
    {
      entry_id: "fg-vis-1",
      name: "Flower Tent 1",
      phase: "early_flower",
      genetics: "photoperiod",
      is_lights_on: true,
      targets: {
        day_temp_c: [24, 25],
        night_temp_c: [20, 21],
        rh_pct: [48, 52],
        max_rh_pct: 58,
        vpd_kpa: [1.2, 1.4],
        dli: [40, 50],
        dp_spread_c: 3.0,
        hours_on: 12,
      },
      entities: {
        status: "sensor.vis_fg_status",
        temp: "sensor.vis_fg_temp",
        rh: "sensor.vis_fg_rh",
        vpd: "sensor.vis_fg_vpd",
        dp_spread: "sensor.vis_fg_dp",
        condensation_risk: "binary_sensor.vis_fg_cond",
        dli: "sensor.vis_fg_dli",
      },
    },
  ],
};

function makeDeterministicFieldGuideHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    states: {
      "sensor.vis_fg_status": { state: "optimal", attributes: { is_lights_on: true } },
      "sensor.vis_fg_temp": { state: "24.5" },
      "sensor.vis_fg_rh": { state: "51" },
      "sensor.vis_fg_vpd": { state: "1.28" },
      "sensor.vis_fg_dp": { state: "2.4" },
      "binary_sensor.vis_fg_cond": { state: "off" },
      "sensor.vis_fg_dli": { state: "44.0" },
    },
  }).hass;
}

function makeDeterministicSettingsHass(): HomeAssistant {
  return createMockHass({
    language: "en",
    user: { is_admin: true },
    states: {
      "number.vis_max_exhaust": { state: "80" },
      "switch.vis_quiet": { state: "on" },
      "select.vis_light_mode": { state: "manual_percent" },
    },
    payload: makeSettingsCatalogPayload({
      server_now_utc: FIXED_NOW_ISO,
      growboxes: [
        makeSettingsGrowbox({
          entry_id: "e_vis_set",
          name: "Flower Tent 1",
          status_entity_id: "sensor.vis_tent_status",
          view_path: "/kraut-control/flower_tent_1",
          modified_count: 2,
          groups: [
            makeSettingsGroup({
              key: "exhaust",
              title: "Exhaust & Carbon Filter",
              icon: "mdi:fan",
              modified_count: 1,
              rows: [
                makeSettingsRow({
                  id: "e_vis_set:max_exhaust_speed",
                  key: "max_exhaust_speed",
                  group: "exhaust",
                  label: "Maximum exhaust speed",
                  description: "Upper speed limit for exhaust noise control.",
                  source: "live_control",
                  source_label: "Live control",
                  value_display: "80%",
                  default_display: "100%",
                  unit: "%",
                  is_modified: true,
                  is_active_limit: true,
                  effective_hint: "Currently capping exhaust at 80%.",
                  effective_tone: "warn",
                  entity_control: {
                    entity_id: "number.vis_max_exhaust",
                    domain: "number",
                    min: 20,
                    max: 100,
                    step: 5,
                    unit: "%",
                    disabled_in_registry: false,
                  },
                }),
                makeSettingsRow({
                  id: "e_vis_set:quiet_hours_enabled",
                  key: "quiet_hours_enabled",
                  group: "exhaust",
                  label: "Quiet-hours schedule",
                  description: "Arms scheduled quiet fan speed caps.",
                  source: "live_control",
                  source_label: "Live control",
                  value_display: "On",
                  default_display: "Off",
                  is_modified: true,
                  entity_control: {
                    entity_id: "switch.vis_quiet",
                    domain: "switch",
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
            makeSettingsGroup({
              key: "light_photoperiod",
              title: "Light & Photoperiod",
              icon: "mdi:white-balance-sunny",
              rows: [
                makeSettingsRow({
                  id: "e_vis_set:light_intensity_mode",
                  key: "light_intensity_mode",
                  group: "light_photoperiod",
                  label: "Light intensity mode",
                  description: "Fixed max %, phase preset, or PPFD loop.",
                  source: "live_control",
                  source_label: "Live control",
                  value_display: "Manual max %",
                  default_display: "Manual max %",
                  entity_control: {
                    entity_id: "select.vis_light_mode",
                    domain: "select",
                    options: [
                      { value: "manual_percent", label: "Manual max %" },
                      { value: "phase_preset", label: "Phase preset %" },
                    ],
                    disabled_in_registry: false,
                  },
                }),
              ],
            }),
          ],
          hardware_wiring: {
            bindings: [
              {
                role: "exhaust_fan",
                role_label: "Exhaust fan",
                actuator_id: "exhaust_fan:fan.vis_exhaust",
                control_entity_id: "fan.vis_exhaust",
                control_name: "AC Infinity T6",
                power_sensor_entity_id: "sensor.vis_exhaust_power",
                power_sensor_shared: false,
              },
            ],
            sensors: [
              {
                entity_id: "sensor.vis_canopy_temp",
                name: "Canopy Temp",
                metric: "temperature",
                placement: "canopy",
                placement_label: "Canopy",
              },
            ],
            subentries: [
              {
                subentry_id: "sub_vis_irr",
                subentry_type: "irrigation_zone",
                subentry_type_label: "Irrigation zones",
                title: "Coco Zone 1",
                entity_ids: ["switch.vis_pump", "sensor.vis_vwc"],
              },
            ],
            ambiguous_group_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
          },
        }),
      ],
    }),
  }).hass;
}

// ---------------------------------------------------------------------------
// Visual Regression Baselines Across All 14 KrautControl Cards
// ---------------------------------------------------------------------------

describe("KrautControl 14-card visual regression baselines", () => {
  // 1. Status card (preserves exact initial smoke baseline names)
  const statusCases: ReadonlyArray<SnapshotCase> = [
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

  // 2. Light Cycle card (preserves exact initial smoke baseline names)
  const lightCycleCases: ReadonlyArray<SnapshotCase> = (
    [
      { name: "light-cycle-light-412", theme: "light", width: 412 },
      { name: "light-cycle-dark-880", theme: "dark", width: 880 },
    ] as const
  ).map((variant) => ({
    ...variant,
    tag: "kraut-control-light-cycle-card",
    config: LIGHT_CYCLE_CONFIG,
    hass: makeDeterministicLightCycleHass,
    waitForSelector: "svg.lc-svg",
    beforeCapture: async (card) => {
      await vi.waitFor(() => {
        const cursor = card.shadowRoot?.querySelector<HTMLElement>(".lc-now-cursor");
        expect(cursor?.style.left.endsWith("px")).toBe(true);
      });
    },
  }));

  // 3. Overview card
  const overviewCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "overview-light-412",
      tag: "kraut-control-overview-card",
      theme: "light",
      width: 412,
      config: {
        growbox: "Flower Tent 1",
        navigation_path: "/kraut-control/flower",
        language: "en",
      },
      hass: makeDeterministicOverviewHass,
      waitForSelector: ".ov-kpi",
    },
    {
      name: "overview-dark-880",
      tag: "kraut-control-overview-card",
      theme: "dark",
      width: 880,
      config: {
        growbox: "Flower Tent 1",
        navigation_path: "/kraut-control/flower",
        language: "en",
      },
      hass: makeDeterministicOverviewHass,
      waitForSelector: ".ov-kpi",
    },
  ];

  // 4. Nav card
  const navCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "nav-light-412",
      tag: "kraut-control-nav-card",
      theme: "light",
      width: 412,
      config: {
        growbox: "Flower Tent 1",
        journal_path: "/kraut-control/journal",
        devices_path: "/kraut-control/devices",
        language: "en",
      },
      hass: makeDeterministicNavHass,
      waitForSelector: ".nav-badge.is-danger",
    },
    {
      name: "nav-dark-880",
      tag: "kraut-control-nav-card",
      theme: "dark",
      width: 880,
      config: {
        growbox: "Flower Tent 1",
        journal_path: "/kraut-control/journal",
        devices_path: "/kraut-control/devices",
        language: "en",
      },
      hass: makeDeterministicNavHass,
      waitForSelector: ".nav-badge.is-danger",
    },
  ];

  // 5. Climate Chart card
  const climateChartCases: ReadonlyArray<SnapshotCase> = (
    [
      { name: "climate-chart-light-412", theme: "light", width: 412 },
      { name: "climate-chart-dark-880", theme: "dark", width: 880 },
    ] as const
  ).map((variant) => ({
    ...variant,
    tag: "kraut-control-climate-chart-card",
    config: {
      growbox: "Flower Tent 1",
      show_header: true,
      default_metric: "vpd",
      default_range: "24h",
      language: "en",
    },
    hass: makeDeterministicClimateChartHass,
    waitForSelector: "path.cc-line",
  }));

  // 6. Actuators card (tent AND lung room showcasing borderless M3 tonal tiles)
  const actuatorsCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "actuators-tent-light-412",
      tag: "kraut-control-actuators-card",
      theme: "light",
      width: 412,
      config: { growbox: "Flower Tent 1", scope: "tent", show_header: true, language: "en" },
      hass: makeDeterministicActuatorsTentHass,
      waitForSelector: ".ac-sensor-row",
    },
    {
      name: "actuators-tent-dark-880",
      tag: "kraut-control-actuators-card",
      theme: "dark",
      width: 880,
      config: { growbox: "Flower Tent 1", scope: "tent", show_header: true, language: "en" },
      hass: makeDeterministicActuatorsTentHass,
      waitForSelector: ".ac-sensor-row",
    },
    {
      name: "actuators-lung-room-light-412",
      tag: "kraut-control-actuators-card",
      theme: "light",
      width: 412,
      config: { growbox: "Flower Tent 1", scope: "lung_room", show_header: true, language: "en" },
      hass: makeDeterministicActuatorsLungRoomHass,
      waitForSelector: ".ac-sensor-row",
    },
    {
      name: "actuators-lung-room-dark-880",
      tag: "kraut-control-actuators-card",
      theme: "dark",
      width: 880,
      config: { growbox: "Flower Tent 1", scope: "lung_room", show_header: true, language: "en" },
      hass: makeDeterministicActuatorsLungRoomHass,
      waitForSelector: ".ac-sensor-row",
    },
  ];

  // 7. Irrigation card
  const irrigationCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "irrigation-light-412",
      tag: "kraut-control-irrigation-card",
      theme: "light",
      width: 412,
      config: { growbox: "Flower Tent 1", show_header: true, language: "en" },
      hass: makeDeterministicIrrigationHass,
      waitForSelector: ".irr-gauge-needle",
    },
    {
      name: "irrigation-dark-880",
      tag: "kraut-control-irrigation-card",
      theme: "dark",
      width: 880,
      config: { growbox: "Flower Tent 1", show_header: true, language: "en" },
      hass: makeDeterministicIrrigationHass,
      waitForSelector: ".irr-gauge-needle",
    },
  ];

  // 8. Curing card
  const curingCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "curing-light-412",
      tag: "kraut-control-curing-card",
      theme: "light",
      width: 412,
      config: { growbox: "Drying Tent 60/60", show_header: true, language: "en" },
      hass: makeDeterministicCuringHass,
      waitForSelector: ".cur-gauge-needle",
    },
    {
      name: "curing-dark-880",
      tag: "kraut-control-curing-card",
      theme: "dark",
      width: 880,
      config: { growbox: "Drying Tent 60/60", show_header: true, language: "en" },
      hass: makeDeterministicCuringHass,
      waitForSelector: ".cur-gauge-needle",
    },
  ];

  // 9. Camera card (7-day compare + flowering dark-period guard hydrated from inline PNG blob, zero network requests)
  const cameraCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "camera-light-412",
      tag: "kraut-control-camera-card",
      theme: "light",
      width: 412,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        journal_path: "/kraut-control/journal",
        language: "en",
      },
      hass: () => makeDeterministicCameraHass(false),
      waitForSelector: '[data-action="toggle-compare"]',
      beforeCapture: async (card) => {
        card.shadowRoot
          ?.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')
          ?.click();
        await vi.waitFor(() => {
          const compareImgs = Array.from(
            card.shadowRoot?.querySelectorAll<HTMLImageElement>(".cam-compare-grid img") ?? [],
          );
          const thumbs = Array.from(
            card.shadowRoot?.querySelectorAll<HTMLImageElement>(".cam-thumb-btn img") ?? [],
          );
          expect(compareImgs.length).toBe(2);
          expect(thumbs.length).toBe(2);
          expect([...compareImgs, ...thumbs].every((img) => img.complete)).toBe(true);
        });
      },
    },
    {
      name: "camera-dark-880",
      tag: "kraut-control-camera-card",
      theme: "dark",
      width: 880,
      config: {
        growbox: "Flower Tent 1",
        show_header: true,
        journal_path: "/kraut-control/journal",
        language: "en",
      },
      hass: () => makeDeterministicCameraHass(true),
      waitForSelector: '[data-camera-stage="dark-protected"] img.cam-stage-img',
      beforeCapture: async (card) => {
        await vi.waitFor(() => {
          const stageImg = card.shadowRoot?.querySelector<HTMLImageElement>(
            '[data-camera-stage="dark-protected"] img.cam-stage-img',
          );
          const thumbs = Array.from(
            card.shadowRoot?.querySelectorAll<HTMLImageElement>(".cam-thumb-btn img") ?? [],
          );
          expect(stageImg?.complete).toBe(true);
          expect(thumbs.length).toBe(2);
          expect(thumbs.every((img) => img.complete)).toBe(true);
        });
      },
    },
  ];

  // 10. Run card (full AND compact)
  const runCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "run-full-light-412",
      tag: "kraut-control-run-card",
      theme: "light",
      width: 412,
      config: { growbox: "Flower Tent 1", show_header: true, language: "en" },
      hass: makeDeterministicRunHass,
      waitForSelector: ".run-akf-fill",
    },
    {
      name: "run-full-dark-880",
      tag: "kraut-control-run-card",
      theme: "dark",
      width: 880,
      config: { growbox: "Flower Tent 1", show_header: true, language: "en" },
      hass: makeDeterministicRunHass,
      waitForSelector: ".run-akf-fill",
    },
    {
      name: "run-compact-light-412",
      tag: "kraut-control-run-card",
      theme: "light",
      width: 412,
      config: {
        growbox: "Flower Tent 1",
        show_header: false,
        compact: true,
        navigation_path: "/kraut-control/journal",
        language: "en",
      },
      hass: makeDeterministicRunHass,
      waitForSelector: 'ha-card[data-run-compact="true"]',
    },
  ];

  // 11. Journal card
  const journalCases: ReadonlyArray<SnapshotCase> = (
    [
      { name: "journal-light-412", theme: "light", width: 412 },
      { name: "journal-dark-880", theme: "dark", width: 880 },
    ] as const
  ).map((variant) => ({
    ...variant,
    tag: "kraut-control-journal-card",
    config: { growbox: "Flower Tent 1", show_header: true, language: "en" },
    hass: makeDeterministicJournalHass,
    waitForSelector: ".jr-inline-photo img",
    beforeCapture: async (card) => {
      await vi.waitFor(() => {
        const img = card.shadowRoot?.querySelector<HTMLImageElement>(".jr-inline-photo img");
        expect(img?.complete).toBe(true);
      });
    },
  }));

  // 12. Phase Tip card
  const phaseTipCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "phase-tip-light-412",
      tag: "kraut-control-phase-tip-card",
      theme: "light",
      width: 412,
      config: { growbox: "Flower Tent 1", show_header: true, language: "en" },
      hass: makeDeterministicPhaseTipHass,
      waitForSelector: ".pt-target-item",
    },
    {
      name: "phase-tip-dark-880",
      tag: "kraut-control-phase-tip-card",
      theme: "dark",
      width: 880,
      config: { growbox: "Flower Tent 1", show_header: true, language: "en" },
      hass: makeDeterministicPhaseTipHass,
      waitForSelector: ".pt-target-item",
    },
  ];

  // 13. Field Guide card (hydrated deterministically from bundled local EN locale JSON)
  const fieldGuideCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "field-guide-light-412",
      tag: "kraut-control-field-guide-card",
      theme: "light",
      width: 412,
      config: FIELD_GUIDE_CONFIG,
      hass: makeDeterministicFieldGuideHass,
      waitForSelector: ".diag-workspace",
    },
    {
      name: "field-guide-dark-1280",
      tag: "kraut-control-field-guide-card",
      theme: "dark",
      width: 1280,
      config: FIELD_GUIDE_CONFIG,
      hass: makeDeterministicFieldGuideHass,
      waitForSelector: ".diag-workspace",
    },
  ];

  // 14. Settings Hub card (mobile category bar + overflow vs. desktop sticky Master-Detail rail)
  const settingsCases: ReadonlyArray<SnapshotCase> = [
    {
      name: "settings-light-412",
      tag: "kraut-control-settings-card",
      theme: "light",
      width: 412,
      config: {
        type: "custom:kraut-control-settings-card",
        scope: "all",
        show_header: true,
        language: "en",
      },
      hass: makeDeterministicSettingsHass,
      waitForSelector: "[data-overflow-menu-toggle]",
    },
    {
      name: "settings-dark-1280",
      tag: "kraut-control-settings-card",
      theme: "dark",
      width: 1280,
      config: {
        type: "custom:kraut-control-settings-card",
        scope: "all",
        show_header: true,
        language: "en",
      },
      hass: makeDeterministicSettingsHass,
      waitForSelector: ".sh-rail-item.is-active",
    },
  ];

  const allCases: ReadonlyArray<SnapshotCase> = [
    ...statusCases,
    ...lightCycleCases,
    ...overviewCases,
    ...navCases,
    ...climateChartCases,
    ...actuatorsCases,
    ...irrigationCases,
    ...curingCases,
    ...cameraCases,
    ...runCases,
    ...journalCases,
    ...phaseTipCases,
    ...fieldGuideCases,
    ...settingsCases,
  ];

  for (const spec of allCases) {
    it(`matches baseline: ${spec.name}`, async () => {
      const restoreFetch =
        spec.tag === "kraut-control-field-guide-card"
          ? installFieldGuideLocaleFetchMock(VISUAL_FG_LOCALE_URL)
          : null;
      try {
        await captureCardSnapshot(spec);
      } finally {
        restoreFetch?.();
      }
    });
  }
});
