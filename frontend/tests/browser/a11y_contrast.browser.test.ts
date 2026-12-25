/**
 * Real-Chromium WCAG 2.1 AA contrast suite across all 14 KrautControl cards
 * (Light & Dark Home Assistant themes) plus computed-style regression tests for
 * hover specificity, WCAG 2.5.8 target sizes, and WCAG 1.4.13 hoverable tooltips.
 */

import { html, LitElement } from "lit";
import { describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/components/tooltip.ts";
import "../../src/components/priority_badge.ts";
import { KrautControlActuatorsCard } from "../../src/cards/actuators/actuators-card.ts";
import { KrautControlCameraCard } from "../../src/cards/camera/camera-card.ts";
import { KrautControlClimateChartCard } from "../../src/cards/climate_chart/climate-chart-card.ts";
import { KrautControlCuringCard } from "../../src/cards/curing/curing-card.ts";
import { KrautControlFieldGuideCard } from "../../src/cards/field_guide/field-guide-card.ts";
import { KrautControlIrrigationCard } from "../../src/cards/irrigation/irrigation-card.ts";
import { KrautControlJournalCard } from "../../src/cards/journal/journal-card.ts";
import { KrautControlLightCycleCard } from "../../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlNavCard } from "../../src/cards/nav/nav-card.ts";
import { KrautControlOverviewCard } from "../../src/cards/overview/overview-card.ts";
import { KrautControlPhaseTipCard } from "../../src/cards/phase_tip/phase-tip-card.ts";
import { KrautControlRunCard } from "../../src/cards/run/run-card.ts";
import { KrautControlSettingsCard } from "../../src/cards/settings/settings-card.ts";
import { KrautControlStatusCard } from "../../src/cards/status/status-card.ts";
import { defineElementOnce } from "../../src/registry.ts";
import { KC_CHIP_STYLES, KC_TOKENS } from "../../src/styles/tokens.ts";
import {
  createMockHass,
  makeActuatorDevice,
  makeActuatorSensor,
  makeActuatorsPayload,
  makeCameraItem,
  makeCameraPayload,
  makeClimateTargetsPayload,
  makeCuringContainer,
  makeCuringDrying,
  makeCuringPayload,
  makeIrrigationPayload,
  makeIrrigationZone,
  makeJournalPayload,
  makeJournalRunSummary,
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
  makeStatusActuatorChip,
  makeStatusTelemetryPayload,
} from "../fixtures/payloads.ts";
import {
  applyHaTheme,
  assertTooltipClearance,
  compositeOver,
  contrastRatio,
  effectiveBackgroundColor,
  installFieldGuideLocaleFetchMock,
  mountInWrapper,
  nextFrame,
  parseCssColor,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

type RgbColor = [number, number, number];

class KcChipProbeElement extends LitElement {
  static override styles = [KC_TOKENS, KC_CHIP_STYLES];
  protected override render() {
    return html`
      <div style="display:flex;gap:8px;align-items:center;padding:8px;background:var(--kc-surface-card);">
        <button type="button" class="kc-chip is-compact" data-probe="btn-compact">Compact</button>
        <span class="kc-chip is-compact" data-probe="span-compact">Static</span>
      </div>
    `;
  }
}
defineElementOnce("kc-chip-probe-el", KcChipProbeElement);

function fmtRgb([r, g, b]: RgbColor): string {
  return `rgb(${r}, ${g}, ${b})`;
}

/** Measure effective opacity along `el` up to `document.body` (crossing Shadow DOM). */
function effectiveOpacity(el: Element): number {
  let op = 1;
  let cur: Element | null = el;
  while (cur) {
    const raw = Number.parseFloat(getComputedStyle(cur).opacity);
    if (Number.isFinite(raw)) {
      op *= raw;
    }
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else {
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
  }
  return op;
}

/** Assert WCAG 2.1 AA text contrast (`>= 4.5:1` default) for `el` against its effective background. */
function assertTextContrast(
  el: Element | null,
  cardBg: RgbColor,
  label: string,
  minRatio = 4.5,
): number {
  expect(el, `${label}: element missing`).not.toBeNull();
  const bg = effectiveBackgroundColor(el!, cardBg);
  const rawFg = parseCssColor(getComputedStyle(el!).color);
  const fg = compositeOver([rawFg[0], rawFg[1], rawFg[2], rawFg[3] * effectiveOpacity(el!)], bg);
  const ratio = contrastRatio(fg, bg);
  expect(
    ratio,
    `${label}: contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fg=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
  ).toBeGreaterThanOrEqual(minRatio);
  return ratio;
}

/** Assert WCAG 2.1 AA non-text UI contrast (`>= 3.0:1`) for an icon's computed color. */
function assertIconContrast(
  el: Element | null,
  cardBg: RgbColor,
  label: string,
  minRatio = 3.0,
): number {
  return assertTextContrast(el, cardBg, label, minRatio);
}

/** Assert WCAG 2.1 AA non-text contrast (`>= 3.0:1`) for `el`'s background fill against `parentBg`. */
function assertFillContrast(
  el: Element | null,
  parentBg: RgbColor,
  label: string,
  minRatio = 3.0,
): number {
  expect(el, `${label}: element missing`).not.toBeNull();
  const rawFill = parseCssColor(getComputedStyle(el!).backgroundColor);
  const fill = compositeOver(rawFill, parentBg);
  const ratio = contrastRatio(fill, parentBg);
  expect(
    ratio,
    `${label}: fill contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fill=${fmtRgb(fill)} on bg=${fmtRgb(parentBg)})`,
  ).toBeGreaterThanOrEqual(minRatio);
  return ratio;
}

/** Assert WCAG 2.1 AA non-text contrast for a resolved CSS color string against `bg`. */
function assertColorContrast(
  cssColor: string,
  bg: RgbColor,
  label: string,
  minRatio = 3.0,
): number {
  const fg = compositeOver(parseCssColor(cssColor), bg);
  const ratio = contrastRatio(fg, bg);
  expect(
    ratio,
    `${label}: color contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fg=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
  ).toBeGreaterThanOrEqual(minRatio);
  return ratio;
}

function makeRichSettingsPayload() {
  return makeSettingsCatalogPayload({
    growboxes: [
      makeSettingsGrowbox({
        entry_id: "e_a11y_set",
        name: "Contrast Tent",
        modified_count: 2,
        groups: [
          makeSettingsGroup({
            key: "air_climate",
            title: "Air & Climate",
            modified_count: 1,
            rows: [
              makeSettingsRow({
                id: "e_a11y_set:max_exhaust_speed",
                key: "max_exhaust_speed",
                label: "Maximum exhaust speed",
                description: "Upper exhaust noise cap.",
                source: "live_control",
                source_label: "Live control",
                value_display: "80%",
                default_display: "100%",
                unit: "%",
                is_modified: true,
                is_active_limit: true,
                effective_hint: "Capping actuator at 80%.",
                effective_tone: "warn",
                entity_control: {
                  entity_id: "number.a11y_max_exhaust",
                  domain: "number",
                  min: 20,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                },
              }),
              makeSettingsRow({
                id: "e_a11y_set:fusion_strategy",
                key: "fusion_strategy",
                label: "Sensor fusion strategy",
                description: "Mid-run risky expert option.",
                value_display: "Average",
                default_display: "Average",
                is_expert: true,
                is_modified: false,
                entry_id: "e_a11y_set",
                option_control: {
                  value_type: "select",
                  raw_value: "average",
                  default_value: "average",
                  options: [
                    { value: "average", label: "Average" },
                    { value: "worst_case", label: "Worst-case" },
                  ],
                  mid_run_risky: true,
                  scope: "growbox",
                },
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

function makeRichFieldGuideConfig(localeBaseUrl: string) {
  return {
    type: "custom:kraut-control-field-guide-card" as const,
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: localeBaseUrl,
    tent_contexts: [
      {
        entry_id: "fg-a11y",
        name: "Contrast Tent",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        targets: {
          day_temp_c: [24, 25] as [number, number],
          night_temp_c: [20, 21] as [number, number],
          rh_pct: [48, 52] as [number, number],
          max_rh_pct: 58,
          vpd_kpa: [1.2, 1.4] as [number, number],
          dli: [40, 50] as [number, number],
          dp_spread_c: 3.0,
          hours_on: 12,
        },
        entities: {
          status: "sensor.fg_status",
          temp: "sensor.fg_temp",
          rh: "sensor.fg_rh",
          vpd: "sensor.fg_vpd",
          dp_spread: "sensor.fg_dp",
          condensation_risk: "binary_sensor.fg_cond",
          dli: "sensor.fg_dli",
        },
      },
    ],
    setup_advisor: [
      {
        growbox: "Contrast Tent",
        setup_stage: "precision",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Precision Autopilot",
            capabilities: [
              {
                subsystem: "light",
                label: "Grow light",
                tier: "variable",
                tier_code: "T4",
                tier_label: "Variable / Loop",
                importance: "core",
                importance_label: "Core",
                advisor_status: "",
                detail: "Dimmer + PPFD",
              },
              {
                subsystem: "dehumidification",
                label: "Dehumidification",
                tier: "none",
                tier_code: "T0",
                tier_label: "Not configured",
                importance: "high",
                importance_label: "High",
                advisor_status: "bottleneck",
                recommendation_code: "add_dehumidifier",
                detail: "",
              },
              {
                subsystem: "safety",
                label: "Thermal cutoff",
                tier: "none",
                tier_code: "T0",
                tier_label: "Not configured",
                importance: "core",
                importance_label: "Core",
                advisor_status: "bottleneck",
                recommendation_code: "add_cutoff",
                detail: "",
              },
            ],
            recommendations: [
              {
                code: "add_cutoff",
                priority: "P0",
                title: "Add thermal safety relay",
                reason: "Required for high-wattage LED shutoff.",
              },
              {
                code: "add_dehumidifier",
                priority: "P1",
                title: "Dehumidifier (Lung Room)",
                reason: "Humidity exceeded target for 18% of last 96 h.",
              },
            ],
          },
        },
      },
    ],
  };
}

describe("WCAG 2.1 AA contrast across cockpit & operational cards (Light & Dark)", () => {
  it("verifies overview card and priority badges in Light and Dark HA themes", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // 1. Overview card: header pills, status banner, error/warn alerts, toned KPI tiles, priority badge
      const ov = new KrautControlOverviewCard();
      ov.setConfig({ growbox: "Flower Tent 1", navigation_path: "flower_1", language: "en" });
      const mOv = mountInWrapper(480, ov);
      ov.hass = createMockHass({
        payload: makeOverviewPayload({
          camera_entity_id: null,
          metrics: {
            temp: {
              value: 28.5,
              unit: "°C",
              target_band: [22.0, 26.0],
              status: "above",
              entity_id: "sensor.t_temp",
            },
            rh: {
              value: 56.0,
              unit: "%",
              target_band: [40.0, 50.0],
              hard_max: 52.0,
              status: "above_ceiling",
              entity_id: "sensor.t_rh",
            },
            vpd: {
              value: 0.75,
              unit: "kPa",
              target_band: [1.1, 1.5],
              status: "below",
              entity_id: "sensor.t_vpd",
            },
          },
        }),
      }).hass;
      await waitForShadow(ov, ".ov-kpi.is-above_ceiling");
      const ovRoot = ov.shadowRoot!;
      assertTextContrast(ovRoot.querySelector(".ov-title"), cardBg, `${mode} overview title`);
      assertTextContrast(
        ovRoot.querySelector(".ov-phase-pill"),
        cardBg,
        `${mode} overview phase pill`,
      );
      assertTextContrast(
        ovRoot.querySelector(".ov-mode-pill"),
        cardBg,
        `${mode} overview mode pill`,
      );
      assertTextContrast(
        ovRoot.querySelector(".ov-status-title"),
        cardBg,
        `${mode} overview status title`,
      );
      assertTextContrast(
        ovRoot.querySelector(".ov-status-reason"),
        cardBg,
        `${mode} overview status reason`,
      );
      assertTextContrast(
        ovRoot.querySelector(".kc-alert-row-title"),
        cardBg,
        `${mode} overview alert title`,
      );
      assertTextContrast(
        ovRoot.querySelector(".kc-alert-row-detail"),
        cardBg,
        `${mode} overview alert detail`,
      );
      assertIconContrast(
        ovRoot.querySelector(".kc-alert-row-icon"),
        cardBg,
        `${mode} overview alert icon`,
      );
      for (const cls of [".ov-kpi.is-above", ".ov-kpi.is-above_ceiling", ".ov-kpi.is-below"]) {
        const tile = ovRoot.querySelector<HTMLElement>(cls)!;
        assertTextContrast(
          tile.querySelector(".ov-kpi-label"),
          cardBg,
          `${mode} overview ${cls} label`,
        );
        assertTextContrast(
          tile.querySelector(".ov-kpi-val"),
          cardBg,
          `${mode} overview ${cls} val`,
        );
        assertTextContrast(
          tile.querySelector(".ov-kpi-target"),
          cardBg,
          `${mode} overview ${cls} target`,
        );
        assertIconContrast(
          tile.querySelector(".ov-kpi-status-icon"),
          cardBg,
          `${mode} overview ${cls} icon`,
        );
      }
      const prioRoot = ovRoot.querySelector("kc-priority-badge")!.shadowRoot!;
      assertTextContrast(prioRoot.querySelector(".kc-prio"), cardBg, `${mode} priority badge text`);
      for (const tier of ["P0", "P1", "P2", "P3", "P4"] as const) {
        const badgeHost = document.createElement("kc-priority-badge") as HTMLElement & {
          priority: string;
          updateComplete?: Promise<boolean>;
        };
        badgeHost.priority = tier;
        const mBadge = mountInWrapper(200, badgeHost);
        await nextFrame(badgeHost);
        const bRoot = badgeHost.shadowRoot!;
        const pill = bRoot.querySelector<HTMLElement>(".kc-prio")!;
        assertTextContrast(pill, cardBg, `${mode} priority ${tier} text`);
        assertFillContrast(
          bRoot.querySelector(".kc-prio-dot"),
          effectiveBackgroundColor(pill, cardBg),
          `${mode} priority ${tier} dot`,
        );
        mBadge.cleanup();
      }
      mOv.cleanup();
    }
  });

  it("verifies status and nav cards in Light and Dark HA themes", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // 1. Status card: state title/reason, status accent bar, alerts, warning action hint
      const st = new KrautControlStatusCard();
      st.setConfig({
        entity: "sensor.st_status",
        language: "en",
        alerts: [
          {
            entity: "binary_sensor.st_fault",
            kind: "device_fault",
            severity: "error",
            detail_attribute: "fault_summary",
          },
          {
            entity: "binary_sensor.st_info",
            kind: "lung_room_mold_risk",
            severity: "info",
          },
        ],
      });
      const mSt = mountInWrapper(480, st);
      st.hass = createMockHass({
        states: {
          "sensor.st_status": {
            state: "dehumidifying",
            attributes: {
              status_reason: "Mold & dew-point guard active",
              active_priority: "P1",
              action_hints: [
                {
                  code: "open_window_dry",
                  severity: "warning",
                  title: "Ventilate room to lower RH",
                  detail: "Outdoor air is drier.",
                },
                {
                  code: "check_filter",
                  severity: "info",
                  title: "Check carbon filter",
                  detail: "Approaching wear limit.",
                },
              ],
            },
          },
          "binary_sensor.st_fault": {
            state: "on",
            attributes: { fault_summary: "Exhaust fan offline" },
          },
          "binary_sensor.st_info": { state: "on", attributes: {} },
        },
      }).hass;
      await waitForShadow(st, '[data-action-hint="open_window_dry"]');
      const stRoot = st.shadowRoot!;
      assertTextContrast(stRoot.querySelector(".st-state-title"), cardBg, `${mode} status title`);
      assertTextContrast(stRoot.querySelector(".st-reason"), cardBg, `${mode} status reason`);
      assertTextContrast(
        stRoot.querySelector(".kc-alert-row-title"),
        cardBg,
        `${mode} status alert title`,
      );
      assertTextContrast(
        stRoot.querySelector(".kc-alert-row-detail"),
        cardBg,
        `${mode} status alert detail`,
      );
      assertIconContrast(
        stRoot.querySelector(".kc-alert-row.sev-info .kc-alert-row-icon"),
        cardBg,
        `${mode} status info alert icon`,
      );
      assertTextContrast(
        stRoot.querySelector('[data-action-hint="open_window_dry"]'),
        cardBg,
        `${mode} status warn hint`,
      );
      assertColorContrast(
        getComputedStyle(stRoot.querySelector("ha-card")!).getPropertyValue("--kc-status-accent"),
        cardBg,
        `${mode} status accent bar`,
      );
      mSt.cleanup();

      // 2. Nav card: row title/subtitle + danger & warning pills
      const nav = new KrautControlNavCard();
      nav.setConfig({
        growbox: "Flower Tent",
        journal_path: "journal",
        devices_path: "devices",
        language: "en",
      });
      const mNav = mountInWrapper(420, nav);
      nav.hass = createMockHass({
        payload: makeNavSummaryPayload({
          devices_fault: 2,
          devices_paused: 1,
          carbon_filter_status: "warning",
          carbon_filter_wear_pct: 84,
        }),
      }).hass;
      await waitForShadow(nav, ".nav-badge.is-danger");
      const navRoot = nav.shadowRoot!;
      assertTextContrast(navRoot.querySelector(".nav-title"), cardBg, `${mode} nav title`);
      assertTextContrast(navRoot.querySelector(".nav-sub"), cardBg, `${mode} nav subtitle`);
      assertTextContrast(
        navRoot.querySelector(".nav-badge.is-danger"),
        cardBg,
        `${mode} nav danger badge`,
      );
      assertTextContrast(
        navRoot.querySelector(".nav-badge.is-warn"),
        cardBg,
        `${mode} nav warn badge`,
      );
      mNav.cleanup();
    }
  });

  it("verifies actuators and light cycle cards in Light and Dark HA themes", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // 1. Actuators card: fault chip, paused pill, capacity saturation pill, device rows, sensor fault
      const ac = new KrautControlActuatorsCard();
      ac.setConfig({ growbox: "Contrast Tent", show_header: true, language: "en" });
      const mAc = mountInWrapper(760, ac);
      ac.hass = createMockHass({
        payload: makeActuatorsPayload({
          excluded_count: 1,
          devices: [
            makeActuatorDevice({
              control_state: "excluded",
              control_state_label: "Paused",
              excluded: true,
              capacity_state: "at_capacity",
            }),
            makeActuatorDevice({
              actuator_id: "humidifier.dehum",
              name: "Dehumidifier",
              role: "dehumidifier",
              is_unavailable: true,
              control_state: "unavailable",
              control_state_label: "Unavailable",
              actual_label: "Unavailable",
              priority: "P1",
            }),
          ],
          sensors: [makeActuatorSensor({ is_unavailable: true, value_label: "Unavailable" })],
        }),
      }).hass;
      await waitForShadow(ac, ".ac-status-chip.is-fault");
      const acRoot = ac.shadowRoot!;
      assertTextContrast(
        acRoot.querySelector(".ac-status-chip.is-fault"),
        cardBg,
        `${mode} actuators fault chip`,
      );
      assertTextContrast(
        acRoot.querySelector(".ac-ctrl-pill"),
        cardBg,
        `${mode} actuators paused pill`,
      );
      assertTextContrast(
        acRoot.querySelector(".ac-capacity-wrap"),
        cardBg,
        `${mode} actuators capacity pill`,
      );
      assertTextContrast(
        acRoot.querySelector(".ac-resume-all-btn"),
        cardBg,
        `${mode} actuators resume button`,
      );
      assertTextContrast(
        acRoot.querySelector(".ac-sensor-val.is-fault"),
        cardBg,
        `${mode} actuators sensor fault`,
      );
      mAc.cleanup();

      // 2. Light cycle card: title, badges, shift banner, now marker, legend & axis labels
      const lc = new KrautControlLightCycleCard();
      lc.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
      const mLc = mountInWrapper(540, lc);
      lc.hass = createMockHass({
        payload: makeLightCyclePayload({
          quiet_hours_enabled: true,
          dark_period_light_leak_guard: true,
          lights_on_shift: {
            start_time: "06:00",
            current_time: "07:00",
            target_time: "09:00",
            max_minutes_per_day: 30,
            direction: "later",
            completed_steps: 2,
            total_steps: 6,
          },
        }),
      }).hass;
      await waitForShadow(lc, '[data-lights-on-shift="true"]');
      const lcRoot = lc.shadowRoot!;
      assertTextContrast(
        lcRoot.querySelector(".kc-card-title"),
        cardBg,
        `${mode} light_cycle title`,
      );
      assertTextContrast(lcRoot.querySelector(".kc-badge"), cardBg, `${mode} light_cycle badge`);
      assertTextContrast(
        lcRoot.querySelector('[data-lights-on-shift="true"]'),
        cardBg,
        `${mode} light_cycle shift banner`,
      );
      assertIconContrast(
        lcRoot.querySelector('[data-lights-on-shift="true"] ha-icon'),
        cardBg,
        `${mode} light_cycle shift banner icon`,
      );
      assertTextContrast(
        lcRoot.querySelector(".lc-now-lbl"),
        cardBg,
        `${mode} light_cycle now label`,
      );
      assertTextContrast(
        lcRoot.querySelector(".lc-legend-btn"),
        cardBg,
        `${mode} light_cycle legend btn`,
      );
      assertTextContrast(
        lcRoot.querySelector(".kc-x-lbl"),
        cardBg,
        `${mode} light_cycle axis label`,
      );
      mLc.cleanup();
    }
  });

  it("verifies climate chart card in Light and Dark HA themes", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // Climate chart card: danger banner, metric tabs, segmented ranges, bullet gauge, SVG line, empty box
      const cc = new KrautControlClimateChartCard();
      cc.setConfig({
        growbox: "Contrast Tent",
        show_header: true,
        default_metric: "rh",
        language: "en",
      });
      const mCc = mountInWrapper(560, cc);
      const targets = makeClimateTargetsPayload({
        live: { vpd_kpa: 1.15, temp_c: 24.5, rh_pct: 66.0 },
        targets: {
          vpd_kpa: [1.0, 1.3],
          day_temp_c: [23.0, 26.0],
          night_temp_c: [19.0, 22.0],
          rh_pct: [45.0, 55.0],
          hard_max_rh_pct: 60.0,
          akf_cap_active: true,
        },
        stratification: {
          temp_delta_c: 3.8,
          temp_top_c: 26.8,
          temp_bottom_c: 23.0,
          is_stratified: true,
        },
        server_now_utc: new Date(nowSec * 1000).toISOString(),
      });
      cc.hass = createMockHass({
        states: {
          "sensor.browser_tent_leaf_vpd": { state: "1.15" },
          "sensor.browser_tent_temp": { state: "24.5" },
          "sensor.browser_tent_rh": { state: "66.0" },
        },
        callWS: async (msg) =>
          msg.type === "kraut_control/climate_targets"
            ? targets
            : {
                "sensor.browser_tent_rh": [
                  { s: "54.0", lu: nowSec - 7200 },
                  { s: "66.0", lu: nowSec - 60 },
                ],
              },
      }).hass;
      await waitForShadow(cc, "path.cc-line");
      const ccRoot = cc.shadowRoot!;
      assertTextContrast(
        ccRoot.querySelector(".kc-alert-banner.is-danger"),
        cardBg,
        `${mode} chart ceiling alert`,
      );
      assertIconContrast(
        ccRoot.querySelector(".kc-alert-banner.is-danger ha-icon"),
        cardBg,
        `${mode} chart ceiling alert icon`,
      );
      assertTextContrast(
        ccRoot.querySelector(".cc-tab.is-active .cc-tab-label"),
        cardBg,
        `${mode} chart active tab label`,
      );
      assertTextContrast(
        ccRoot.querySelector(".cc-tab.is-active .cc-tab-val"),
        cardBg,
        `${mode} chart active tab val`,
      );
      assertTextContrast(
        ccRoot.querySelector(".cc-tab:not(.is-active) .cc-tab-label"),
        cardBg,
        `${mode} chart inactive tab label`,
      );
      assertTextContrast(
        ccRoot.querySelector(".cc-ranges .kc-seg-btn.is-active"),
        cardBg,
        `${mode} chart active range btn`,
      );
      assertTextContrast(
        ccRoot.querySelector(".cc-ranges .kc-seg-btn:not(.is-active)"),
        cardBg,
        `${mode} chart inactive range btn`,
      );
      const ccTrackBg = effectiveBackgroundColor(ccRoot.querySelector(".kc-gauge-track")!, cardBg);
      assertFillContrast(
        ccRoot.querySelector(".cc-bullet-needle"),
        ccTrackBg,
        `${mode} chart bullet needle`,
      );
      assertFillContrast(
        ccRoot.querySelector(".cc-bullet-ceil-tick"),
        ccTrackBg,
        `${mode} chart ceil tick`,
      );
      const plotBg = effectiveBackgroundColor(ccRoot.querySelector(".cc-plot-svg")!, cardBg);
      assertColorContrast(
        getComputedStyle(ccRoot.querySelector("path.cc-line")!).stroke,
        plotBg,
        `${mode} chart SVG line`,
      );
      assertTextContrast(ccRoot.querySelector(".cc-y-tick"), cardBg, `${mode} chart Y tick`);
      assertTextContrast(ccRoot.querySelector(".kc-x-lbl"), cardBg, `${mode} chart X label`);
      ccRoot.querySelector<HTMLButtonElement>('button[data-metric="temp"]')!.click();
      await waitForShadow(cc, ".kc-empty-box");
      assertTextContrast(ccRoot.querySelector(".kc-empty-box"), cardBg, `${mode} chart empty box`);
      mCc.cleanup();
    }
  });

  it("verifies irrigation and curing cards in Light and Dark HA themes", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // 1. Irrigation card: lockout alert, zone title, VWC gauge needle, drift chip, tonal water CTA
      const irr = new KrautControlIrrigationCard();
      irr.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
      const mIrr = mountInWrapper(480, irr);
      irr.hass = createMockHass({
        payload: makeIrrigationPayload({
          zones: [
            makeIrrigationZone({
              zone_id: "z1",
              nutrient_drift: true,
              water_temp: {
                value: 25.8,
                min: 16,
                max: 24,
                unit: "°C",
                status: "high",
                entity_id: "sensor.wtemp",
              },
            }),
            makeIrrigationZone({
              zone_id: "z2",
              name: "Bed 2",
              is_locked: true,
              severity: "error",
              status: "locked_no_moisture_response",
              status_label: "Locked",
              lockout_reason: "No VWC rise after watering",
              vwc_pct: 38.0,
              target_vwc_band: [45, 58],
              can_water_now: false,
              can_reset_lockout: true,
            }),
          ],
        }),
      }).hass;
      await waitForShadow(irr, ".irr-gauge-needle");
      const irrRoot = irr.shadowRoot!;
      assertTextContrast(
        irrRoot.querySelector('[data-lockout-banner="z2"]'),
        cardBg,
        `${mode} irrigation lockout banner`,
      );
      assertIconContrast(
        irrRoot.querySelector('[data-lockout-banner="z2"] ha-icon'),
        cardBg,
        `${mode} irrigation lockout icon`,
      );
      assertTextContrast(
        irrRoot.querySelector(".irr-zone-name"),
        cardBg,
        `${mode} irrigation zone name`,
      );
      assertTextContrast(
        irrRoot.querySelector('[data-chip="water_temp"].is-drift'),
        cardBg,
        `${mode} irrigation drift chip`,
      );
      assertTextContrast(
        irrRoot.querySelector('[data-water-now="z1"]'),
        cardBg,
        `${mode} irrigation water CTA`,
      );
      const irrTrackBg = effectiveBackgroundColor(
        irrRoot.querySelector(".irr-gauge-track")!,
        cardBg,
      );
      assertFillContrast(
        irrRoot.querySelector(".irr-gauge-needle"),
        irrTrackBg,
        `${mode} irrigation VWC needle`,
      );
      assertFillContrast(
        irrRoot.querySelector(".irr-gauge-needle.is-dry"),
        irrTrackBg,
        `${mode} irrigation dry VWC needle`,
      );
      mIrr.cleanup();

      // 2. Curing card: burp banner, error/ok status pills, RH value, bullet gauge needle & burp tick, log CTA
      const cur = new KrautControlCuringCard();
      cur.setConfig({ growbox: "Dry Tent", show_header: true, language: "en" });
      const mCur = mountInWrapper(480, cur);
      cur.hass = createMockHass({
        payload: makeCuringPayload({
          drying: makeCuringDrying(),
          containers: [
            makeCuringContainer({
              container_id: "jar1",
              burp_needed: true,
              rh_status: "burp_needed",
            }),
            makeCuringContainer({
              container_id: "jar2",
              name: "Jar 2",
              humidity_pct: 60.2,
              burp_needed: false,
              rh_status: "in_band",
            }),
          ],
        }),
      }).hass;
      await waitForShadow(cur, ".cur-gauge-needle");
      const curRoot = cur.shadowRoot!;
      assertTextContrast(
        curRoot.querySelector('[data-burp-banner="true"]'),
        cardBg,
        `${mode} curing burp banner`,
      );
      assertIconContrast(
        curRoot.querySelector('[data-burp-banner="true"] ha-icon'),
        cardBg,
        `${mode} curing burp banner icon`,
      );
      assertTextContrast(
        curRoot.querySelector('[data-jar-status-pill="jar1"]'),
        cardBg,
        `${mode} curing error pill`,
      );
      assertTextContrast(
        curRoot.querySelector('[data-jar-status-pill="jar2"]'),
        cardBg,
        `${mode} curing ok pill`,
      );
      assertTextContrast(
        curRoot.querySelector('[data-jar-rh="jar1"]'),
        cardBg,
        `${mode} curing jar RH`,
      );
      assertTextContrast(
        curRoot.querySelector('[data-log-burp="true"]'),
        cardBg,
        `${mode} curing log CTA`,
      );
      const curTrackBg = effectiveBackgroundColor(
        curRoot.querySelector(".cur-gauge .kc-gauge-track")!,
        cardBg,
      );
      assertFillContrast(
        curRoot.querySelector(".cur-gauge-needle"),
        curTrackBg,
        `${mode} curing RH needle`,
      );
      assertFillContrast(
        curRoot.querySelector(".cur-gauge-burp-tick"),
        curTrackBg,
        `${mode} curing burp tick`,
      );
      mCur.cleanup();
    }
  });

  it("verifies phase tip card in Light and Dark HA themes", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // Phase tip card: title, phase chip, target KPI tiles, deviation note, info VWC chip, guide button & link
      const pt = new KrautControlPhaseTipCard();
      pt.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
      const mPt = mountInWrapper(640, pt);
      pt.hass = createMockHass({
        payload: makePhaseTipPayload({
          deviations: [
            {
              label: "Day Temp",
              configured: "22–24 °C",
              recommended: "24–26 °C",
              source: "Custom target",
            },
          ],
          substrate_tips: [
            { label: "Substrate", name: "Coco", vwc_band: "50–68", tip: "Keep pH `5.8`." },
          ],
        }),
      }).hass;
      await waitForShadow(pt, ".pt-target-tile");
      const ptRoot = pt.shadowRoot!;
      assertTextContrast(ptRoot.querySelector(".kc-card-title"), cardBg, `${mode} phase_tip title`);
      assertTextContrast(
        ptRoot.querySelector(".pt-phase-btn"),
        cardBg,
        `${mode} phase_tip phase btn`,
      );
      assertTextContrast(
        ptRoot.querySelector(".pt-target-tile .kc-kpi-val"),
        cardBg,
        `${mode} phase_tip target val`,
      );
      assertTextContrast(
        ptRoot.querySelector(".pt-deviations"),
        cardBg,
        `${mode} phase_tip deviations`,
      );
      assertTextContrast(ptRoot.querySelector(".pt-sub-vwc"), cardBg, `${mode} phase_tip VWC chip`);
      assertTextContrast(
        ptRoot.querySelector(".pt-guide-btn"),
        cardBg,
        `${mode} phase_tip guide btn`,
      );
      assertTextContrast(
        ptRoot.querySelector("a.pt-chapter-link"),
        cardBg,
        `${mode} phase_tip chapter link`,
      );
      mPt.cleanup();
    }
  });
});

describe("WCAG 2.1 AA contrast across feature cards (Light & Dark)", () => {
  it("verifies camera and run cards in Light and Dark HA themes", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // 1. Camera card: header, phase chip, dark-guard stage, multi-camera tabs, tonal & secondary actions
      const cam = new KrautControlCameraCard();
      cam.setConfig({ growbox: "Flower Tent", journal_path: "journal", language: "en" });
      const mCam = mountInWrapper(540, cam);
      cam.hass = createMockHass({
        payload: makeCameraPayload({
          is_lights_on: false,
          can_capture_snapshot_now: false,
          capture_block_reason: "dark_period_flowering",
          cameras: [
            makeCameraItem({ entity_id: "camera.cam_a", label: "Top Cam" }),
            makeCameraItem({ entity_id: "camera.cam_b", label: "Side Cam", has_timelapse: false }),
          ],
        }),
        states: { "sensor.flower_tent_status": { state: "optimal" } },
      }).hass;
      await waitForShadow(cam, '[data-camera-tabs="true"]');
      const camRoot = cam.shadowRoot!;
      assertTextContrast(camRoot.querySelector(".cam-title"), cardBg, `${mode} camera title`);
      assertTextContrast(
        camRoot.querySelector(".cam-phase-chip"),
        cardBg,
        `${mode} camera phase chip`,
      );
      assertTextContrast(
        camRoot.querySelector('[data-camera-tabs="true"] .kc-seg-btn[aria-selected="true"]'),
        cardBg,
        `${mode} camera active tab`,
      );
      assertTextContrast(
        camRoot.querySelector('[data-camera-tabs="true"] .kc-seg-btn[aria-selected="false"]'),
        cardBg,
        `${mode} camera inactive tab`,
      );
      assertTextContrast(
        camRoot.querySelector('[data-action="toggle-compare"]'),
        cardBg,
        `${mode} camera compare btn`,
      );
      mCam.cleanup();

      // 2. Run card: run name, AKF replace error alert, tabs, warn KPI tile, AKF status bar fill, reset CTA
      const run = new KrautControlRunCard();
      run.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
      const mRun = mountInWrapper(540, run);
      run.hass = createMockHass({
        payload: makeRunPayload({
          stability_current_pct: 79.5,
          stability_level: "warn",
          carbon_filter: makeRunCarbonFilter({
            wear_hours: 7680,
            wear_pct: 96.0,
            status: "replace",
          }),
        }),
      }).hass;
      await waitForShadow(run, ".run-akf-fill");
      const runRoot = run.shadowRoot!;
      assertTextContrast(runRoot.querySelector(".run-name"), cardBg, `${mode} run name`);
      assertTextContrast(
        runRoot.querySelector('[data-akf-alert="replace"]'),
        cardBg,
        `${mode} run AKF alert`,
      );
      assertIconContrast(
        runRoot.querySelector('[data-akf-alert="replace"] ha-icon'),
        cardBg,
        `${mode} run AKF alert icon`,
      );
      assertTextContrast(
        runRoot.querySelector(".run-tab-btn.is-active"),
        cardBg,
        `${mode} run active tab`,
      );
      assertTextContrast(
        runRoot.querySelector(".run-tab-btn:not(.is-active)"),
        cardBg,
        `${mode} run inactive tab`,
      );
      assertTextContrast(
        runRoot.querySelector(".run-kpi-tile.is-warn .kc-kpi-val"),
        cardBg,
        `${mode} run warn KPI val`,
      );
      assertTextContrast(
        runRoot.querySelector('[data-lifecycle-action="reset_akf"]'),
        cardBg,
        `${mode} run reset AKF btn`,
      );
      const akfTrackBg = effectiveBackgroundColor(runRoot.querySelector(".run-akf-track")!, cardBg);
      assertFillContrast(
        runRoot.querySelector(".run-akf-fill"),
        akfTrackBg,
        `${mode} run AKF bar fill`,
      );
      mRun.cleanup();
    }
  });

  it("verifies journal and settings cards in Light and Dark HA themes", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      // 1. Journal card: tabs, active/inactive filter buttons, AI badge, tag chips, tonal add CTA
      const jr = new KrautControlJournalCard();
      jr.setConfig({ growbox: "Main Tent", language: "en" });
      const mJr = mountInWrapper(640, jr);
      const runSummary = makeJournalRunSummary({ run_id: "run-1", run_name: "Contrast Run" });
      jr.hass = createMockHass({
        payload: makeJournalPayload({
          runs: [runSummary],
          selected_run: { ...runSummary },
          timeline: [
            makeJournalTimelineItem({
              id: "ai-entry",
              entry_id: "ai-entry",
              tags: ["ai_check", "defoliation"],
              tag_labels: ["AI Grow Check", "Defoliation"],
              primary_tag: "ai_check",
              primary_icon: "mdi:creation",
              text: "Canopy VPD looks balanced.",
              ai_metadata: { source: "ai", ai_task_entity: "ai_task.local" },
            }),
          ],
        }),
      }).hass;
      await waitForShadow(jr, '[data-toggle-search="true"]');
      const jrRoot = jr.shadowRoot!;
      assertTextContrast(
        jrRoot.querySelector(".jr-filter-btn:not(.is-active)"),
        cardBg,
        `${mode} journal inactive filter btn`,
      );
      jrRoot.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
      await nextFrame(jr);
      assertTextContrast(
        jrRoot.querySelector(".jr-run-identity"),
        cardBg,
        `${mode} journal identity`,
      );
      assertTextContrast(
        jrRoot.querySelector('.jr-tabs .kc-seg-btn[aria-selected="true"]'),
        cardBg,
        `${mode} journal active tab`,
      );
      assertTextContrast(
        jrRoot.querySelector('.jr-tabs .kc-seg-btn[aria-selected="false"]'),
        cardBg,
        `${mode} journal inactive tab`,
      );
      assertTextContrast(
        jrRoot.querySelector(".jr-filter-btn.is-active"),
        cardBg,
        `${mode} journal active filter btn`,
      );
      assertTextContrast(
        jrRoot.querySelector(".jr-item-text"),
        cardBg,
        `${mode} journal entry text`,
      );
      assertTextContrast(jrRoot.querySelector(".jr-ai-badge"), cardBg, `${mode} journal AI badge`);
      assertTextContrast(
        jrRoot.querySelector(".jr-extra-tag-pill"),
        cardBg,
        `${mode} journal extra tag pill`,
      );
      assertTextContrast(
        jrRoot.querySelector('[data-toggle-composer="true"]'),
        cardBg,
        `${mode} journal tonal add CTA`,
      );
      mJr.cleanup();

      // 2. Settings card: active-limits banner & jump chip, expert toggle, row labels/badges, desktop rail
      const sh = new KrautControlSettingsCard();
      sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
      const mSh = mountInWrapper(840, sh);
      sh.hass = createMockHass({
        user: { is_admin: true },
        states: { "number.a11y_max_exhaust": { state: "80" } },
        payload: makeRichSettingsPayload(),
      }).hass;
      await waitForShadow(sh, '[data-jump-limit="max_exhaust_speed"]');
      sh.shadowRoot!.querySelector<HTMLButtonElement>("[data-expert-toggle]")!.click();
      await waitForShadow(sh, "[data-expert-badge]");
      const shRoot = sh.shadowRoot!;
      assertTextContrast(
        shRoot.querySelector("[data-active-limits-banner]"),
        cardBg,
        `${mode} settings limits banner`,
      );
      assertTextContrast(
        shRoot.querySelector(".sh-limit-jump"),
        cardBg,
        `${mode} settings limit jump chip`,
      );
      assertTextContrast(
        shRoot.querySelector(".sh-expert-toggle.is-active"),
        cardBg,
        `${mode} settings active expert chip`,
      );
      assertTextContrast(
        shRoot.querySelector(".sh-row-label"),
        cardBg,
        `${mode} settings row label`,
      );
      assertTextContrast(shRoot.querySelector(".sh-row-desc"), cardBg, `${mode} settings row desc`);
      assertTextContrast(
        shRoot.querySelector("[data-active-limit-badge]"),
        cardBg,
        `${mode} settings limit badge`,
      );
      assertTextContrast(
        shRoot.querySelector("[data-modified-badge]"),
        cardBg,
        `${mode} settings modified badge`,
      );
      assertTextContrast(
        shRoot.querySelector("[data-expert-badge]"),
        cardBg,
        `${mode} settings expert badge`,
      );
      assertTextContrast(
        shRoot.querySelector(".sh-rail-item.is-active"),
        cardBg,
        `${mode} settings active rail tab`,
      );
      mSh.cleanup();
    }
  });

  it("verifies field guide tabs in Light and Dark HA themes", async () => {
    const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_contrast/");
    try {
      for (const dark of [false, true] as const) {
        window.sessionStorage?.clear();
        const mode = dark ? "Dark" : "Light";
        const cardBg = applyHaTheme(dark);

        const fg = new KrautControlFieldGuideCard();
        fg.setConfig(makeRichFieldGuideConfig("/__browser_fg_contrast"));
        const mFg = mountInWrapper(820, fg);
        fg.hass = createMockHass({
          states: {
            "sensor.fg_status": { state: "optimal", attributes: { is_lights_on: true } },
            "sensor.fg_temp": { state: "24.5" },
            "sensor.fg_rh": { state: "63" },
            "sensor.fg_vpd": { state: "1.28" },
            "sensor.fg_dp": { state: "1.4" },
            "binary_sensor.fg_cond": { state: "on" },
            "sensor.fg_dli": { state: "42.0" },
          },
        }).hass;
        await waitForShadow(fg, ".diag-workspace");
        const fgRoot = fg.shadowRoot!;
        fgRoot.querySelector<HTMLButtonElement>('[data-zone="flowers"]')?.click();
        await waitForShadow(fg, ".diag-live-chip");
        assertTextContrast(fgRoot.querySelector(".fg-title"), cardBg, `${mode} field_guide title`);
        assertTextContrast(
          fgRoot.querySelector('.tab-btn[aria-selected="true"]'),
          cardBg,
          `${mode} field_guide active tab`,
        );
        assertTextContrast(
          fgRoot.querySelector('.tab-btn[aria-selected="false"]'),
          cardBg,
          `${mode} field_guide inactive tab`,
        );
        assertTextContrast(
          fgRoot.querySelector(".diag-live-chip"),
          cardBg,
          `${mode} field_guide diag live chip`,
        );

        // Calculators tab
        fgRoot.getElementById("tab-calculators")!.click();
        await waitForShadow(fg, ".calc-status-pill");
        assertTextContrast(
          fgRoot.querySelector(".calc-status-pill"),
          cardBg,
          `${mode} field_guide calc status pill`,
        );
        assertTextContrast(
          fgRoot.querySelector(".calc-preset-chip.is-active"),
          cardBg,
          `${mode} field_guide calc active preset`,
        );

        // Targets tab
        fgRoot.getElementById("tab-targets")!.click();
        await waitForShadow(fg, ".targets-active-pill");
        assertTextContrast(
          fgRoot.querySelector(".targets-active-pill"),
          cardBg,
          `${mode} field_guide targets active pill`,
        );
        assertTextContrast(
          fgRoot.querySelector("button.fg-live-chip-compact"),
          cardBg,
          `${mode} field_guide targets live chip`,
        );

        // Setup tab: normal + danger recommendation chips, priority & tier badges
        fgRoot.getElementById("tab-setup")!.click();
        await waitForShadow(fg, ".setup-rec-link.is-danger");
        assertTextContrast(
          fgRoot.querySelector(".setup-rec-link:not(.is-danger)"),
          cardBg,
          `${mode} field_guide setup rec link`,
        );
        assertTextContrast(
          fgRoot.querySelector(".setup-rec-link.is-danger"),
          cardBg,
          `${mode} field_guide setup danger rec link`,
        );
        assertTextContrast(
          fgRoot.querySelector(".setup-prio-badge"),
          cardBg,
          `${mode} field_guide setup prio badge`,
        );
        assertTextContrast(
          fgRoot.querySelector(".setup-tier-badge"),
          cardBg,
          `${mode} field_guide setup tier badge`,
        );

        // Chapters tab: segmented mode switcher
        fgRoot.getElementById("tab-chapters")!.click();
        await waitForShadow(fg, ".hb-mode-btn.is-active");
        assertTextContrast(
          fgRoot.querySelector(".hb-mode-btn.is-active"),
          cardBg,
          `${mode} field_guide chapters active mode`,
        );
        assertTextContrast(
          fgRoot.querySelector(".hb-mode-btn:not(.is-active)"),
          cardBg,
          `${mode} field_guide chapters inactive mode`,
        );

        mFg.cleanup();
      }
    } finally {
      restoreFetch();
    }
  });
});

describe("Real-Chromium computed-style & interaction regressions", () => {
  it("preserves active and semantic colors on real hover while neutral siblings receive hover styling", async () => {
    await commands.setReducedMotion("reduce");
    try {
      applyHaTheme(false);

      // 1. Journal: .kc-btn-secondary (.jr-filter-btn.is-active) & .kc-icon-btn (.jr-meta-edit-btn.is-active)
      const jr = new KrautControlJournalCard();
      jr.setConfig({ growbox: "Hover Tent", language: "en" });
      mountInWrapper(760, jr);
      jr.hass = createMockHass({ payload: makeJournalPayload() }).hass;
      await waitForShadow(jr, '[data-toggle-search="true"]');
      const jrRoot = jr.shadowRoot!;
      const activeFilterBtn = jrRoot.querySelector<HTMLButtonElement>(
        '[data-toggle-search="true"]',
      )!;
      const activeIconBtn = jrRoot.querySelector<HTMLButtonElement>(
        '[data-toggle-edit-run="true"]',
      )!;
      const neutralIconBtn = jrRoot.querySelector<HTMLButtonElement>(".jr-sort-icon-btn")!;

      // Neutral .kc-btn-secondary receives hover styling before activation
      const neuFilterBefore = getComputedStyle(activeFilterBtn).backgroundColor;
      await userEvent.hover(activeFilterBtn);
      await nextFrame(jr);
      expect(getComputedStyle(activeFilterBtn).backgroundColor).not.toBe(neuFilterBefore);
      await userEvent.unhover(activeFilterBtn);

      activeFilterBtn.click();
      activeIconBtn.click();
      await nextFrame(jr);
      expect(activeFilterBtn.classList.contains("is-active")).toBe(true);
      expect(activeIconBtn.classList.contains("is-active")).toBe(true);

      const actFilterBefore = {
        bg: getComputedStyle(activeFilterBtn).backgroundColor,
        border: getComputedStyle(activeFilterBtn).borderColor,
        color: getComputedStyle(activeFilterBtn).color,
      };
      await userEvent.hover(activeFilterBtn);
      await nextFrame(jr);
      expect(getComputedStyle(activeFilterBtn).backgroundColor).toBe(actFilterBefore.bg);
      expect(getComputedStyle(activeFilterBtn).borderColor).toBe(actFilterBefore.border);
      expect(getComputedStyle(activeFilterBtn).color).toBe(actFilterBefore.color);

      const actIconBefore = {
        bg: getComputedStyle(activeIconBtn).backgroundColor,
        border: getComputedStyle(activeIconBtn).borderColor,
        color: getComputedStyle(activeIconBtn).color,
      };
      const neuIconBefore = getComputedStyle(neutralIconBtn).backgroundColor;
      await userEvent.hover(activeIconBtn);
      await nextFrame(jr);
      expect(getComputedStyle(activeIconBtn).backgroundColor).toBe(actIconBefore.bg);
      expect(getComputedStyle(activeIconBtn).borderColor).toBe(actIconBefore.border);
      expect(getComputedStyle(activeIconBtn).color).toBe(actIconBefore.color);
      await userEvent.hover(neutralIconBtn);
      await nextFrame(jr);
      expect(getComputedStyle(neutralIconBtn).backgroundColor).not.toBe(neuIconBefore);
      await userEvent.unhover(neutralIconBtn);

      // 2. Settings: .sh-link-btn.is-active, button.kc-chip.is-filter.is-active, button.kc-chip.is-warn
      const sh = new KrautControlSettingsCard();
      sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
      mountInWrapper(840, sh);
      sh.hass = createMockHass({
        user: { is_admin: true },
        states: { "number.a11y_max_exhaust": { state: "80" } },
        payload: makeRichSettingsPayload(),
      }).hass;
      const shLinkBtn = await waitForShadow<HTMLButtonElement>(
        sh,
        '[data-portability-toggle="e_a11y_set"]',
      );
      const shExpertChip = sh.shadowRoot!.querySelector<HTMLButtonElement>("[data-expert-toggle]")!;
      const shWarnChip = sh.shadowRoot!.querySelector<HTMLButtonElement>(".sh-limit-jump")!;
      shLinkBtn.click();
      shExpertChip.click();
      await nextFrame(sh);
      expect(shLinkBtn.classList.contains("is-active")).toBe(true);
      expect(shExpertChip.classList.contains("is-active")).toBe(true);

      const shLinkBefore = {
        bg: getComputedStyle(shLinkBtn).backgroundColor,
        border: getComputedStyle(shLinkBtn).borderColor,
      };
      await userEvent.hover(shLinkBtn);
      await nextFrame(sh);
      expect(getComputedStyle(shLinkBtn).backgroundColor).toBe(shLinkBefore.bg);
      expect(getComputedStyle(shLinkBtn).borderColor).toBe(shLinkBefore.border);

      const expertBefore = {
        bg: getComputedStyle(shExpertChip).backgroundColor,
        border: getComputedStyle(shExpertChip).borderColor,
      };
      await userEvent.hover(shExpertChip);
      await nextFrame(sh);
      expect(getComputedStyle(shExpertChip).backgroundColor).toBe(expertBefore.bg);
      expect(getComputedStyle(shExpertChip).borderColor).toBe(expertBefore.border);

      const warnBefore = {
        bg: getComputedStyle(shWarnChip).backgroundColor,
        border: getComputedStyle(shWarnChip).borderColor,
      };
      await userEvent.hover(shWarnChip);
      await nextFrame(sh);
      expect(getComputedStyle(shWarnChip).backgroundColor).toBe(warnBefore.bg);
      expect(getComputedStyle(shWarnChip).borderColor).toBe(warnBefore.border);
      await userEvent.unhover(shWarnChip);

      // 3. Curing: button.kc-chip.is-error preserves error fill/border on hover
      const cur = new KrautControlCuringCard();
      cur.setConfig({ growbox: "Hover Dry", language: "en" });
      mountInWrapper(480, cur);
      cur.hass = createMockHass({ payload: makeCuringPayload() }).hass;
      const errChip = await waitForShadow<HTMLButtonElement>(
        cur,
        'button.kc-chip.is-error[data-jar-status-pill="jar1"]',
      );
      const errBefore = {
        bg: getComputedStyle(errChip).backgroundColor,
        border: getComputedStyle(errChip).borderColor,
      };
      await userEvent.hover(errChip);
      await nextFrame(cur);
      expect(getComputedStyle(errChip).backgroundColor).toBe(errBefore.bg);
      expect(getComputedStyle(errChip).borderColor).toBe(errBefore.border);
      await userEvent.unhover(errChip);

      // 3b. Status card: semantic actuator chips preserve semantic colors on hover (never clobbered to primary blue)
      const stHover = new KrautControlStatusCard();
      stHover.setConfig({
        entity: "sensor.hover_status",
        growbox: "Hover Tent",
        show_telemetry: true,
        language: "en",
      });
      const mStHover = mountInWrapper(400, stHover);
      try {
        stHover.hass = createMockHass({
          states: {
            "sensor.hover_status": { state: "optimal", attributes: { status_reason: "In band" } },
          },
          payload: makeStatusTelemetryPayload({
            door_open: true,
            actuators: [
              makeStatusActuatorChip({
                role: "exhaust_fan",
                actual_is_on: true,
                actual_label: "40%",
              }),
              makeStatusActuatorChip({
                actuator_id: "switch.heater",
                entity_id: "switch.heater",
                role: "heater",
                role_label: "Heater",
                actual_is_on: true,
                actual_label: "On",
                at_capacity: true,
              }),
              makeStatusActuatorChip({
                actuator_id: "switch.hum",
                entity_id: "switch.hum",
                role: "humidifier",
                role_label: "Humidifier",
                actual_is_on: false,
                actual_label: "Unavailable",
                is_unavailable: true,
                control_state: "unavailable",
              }),
              makeStatusActuatorChip({
                actuator_id: "switch.dehum",
                entity_id: "switch.dehum",
                role: "dehumidifier",
                role_label: "Dehumidifier",
                actual_is_on: false,
                actual_label: "Off",
              }),
            ],
          }),
        }).hass;
        const stErrChip = await waitForShadow<HTMLButtonElement>(
          stHover,
          "button.st-act-chip.tone-error",
        );
        const stWarnChip = stHover.shadowRoot!.querySelector<HTMLButtonElement>(
          "button.st-act-chip.tone-warn",
        )!;
        const stIdleChip = stHover.shadowRoot!.querySelector<HTMLButtonElement>(
          "button.st-act-chip.tone-idle",
        )!;
        // Hovering tone-error / tone-warn intensifies semantic accent rather than flipping to primary blue
        const idleBgBefore = getComputedStyle(stIdleChip).backgroundColor;
        await userEvent.hover(stIdleChip);
        await nextFrame(stHover);
        expect(getComputedStyle(stIdleChip).backgroundColor).not.toBe(idleBgBefore);
        await userEvent.hover(stErrChip);
        await nextFrame(stHover);
        // Error border stays red-dominant (R > B), never clobbered to primary blue
        const errBorder = parseCssColor(getComputedStyle(stErrChip).borderColor);
        expect(errBorder).not.toBeNull();
        expect(errBorder![0]).toBeGreaterThan(errBorder![2]);
        await userEvent.hover(stWarnChip);
        await nextFrame(stHover);
        const warnBorder = parseCssColor(getComputedStyle(stWarnChip).borderColor);
        expect(warnBorder).not.toBeNull();
        expect(warnBorder![0]).toBeGreaterThan(warnBorder![2]);
        await userEvent.unhover(stWarnChip);
      } finally {
        mStHover.cleanup();
      }

      // 4. Climate chart: .kc-seg-btn.is-active vs inactive sibling on hover
      const cc = new KrautControlClimateChartCard();
      cc.setConfig({ growbox: "Hover Tent", default_metric: "vpd", default_range: "24h" });
      mountInWrapper(560, cc);
      cc.hass = createMockHass({
        callWS: async (msg) =>
          msg.type === "kraut_control/climate_targets" ? makeClimateTargetsPayload() : {},
      }).hass;
      const activeSeg = await waitForShadow<HTMLButtonElement>(
        cc,
        ".cc-ranges .kc-seg-btn.is-active",
      );
      const inactiveSeg = cc.shadowRoot!.querySelector<HTMLButtonElement>(
        ".cc-ranges .kc-seg-btn:not(.is-active)",
      )!;
      const actSegBgBefore = getComputedStyle(activeSeg).backgroundColor;
      const inactSegBgBefore = getComputedStyle(inactiveSeg).backgroundColor;
      await userEvent.hover(activeSeg);
      await nextFrame(cc);
      expect(getComputedStyle(activeSeg).backgroundColor).toBe(actSegBgBefore);
      await userEvent.hover(inactiveSeg);
      await nextFrame(cc);
      expect(getComputedStyle(inactiveSeg).backgroundColor).not.toBe(inactSegBgBefore);
      await userEvent.unhover(inactiveSeg);

      // 5. Overview: toned button.kc-kpi-tile (.is-above_ceiling) vs neutral (.is-in_range) on hover
      const ov = new KrautControlOverviewCard();
      ov.setConfig({ growbox: "Hover Tent", navigation_path: "hover", language: "en" });
      mountInWrapper(480, ov);
      ov.hass = createMockHass({ payload: makeOverviewPayload({ camera_entity_id: null }) }).hass;
      const tonedTile = await waitForShadow<HTMLButtonElement>(
        ov,
        "button.kc-kpi-tile.ov-kpi.is-above_ceiling",
      );
      const neutralTile = ov.shadowRoot!.querySelector<HTMLButtonElement>(
        "button.kc-kpi-tile.ov-kpi.is-in_range",
      )!;
      const tonedBefore = {
        bg: getComputedStyle(tonedTile).backgroundColor,
        border: getComputedStyle(tonedTile).borderColor,
      };
      const neutralBefore = getComputedStyle(neutralTile).backgroundColor;
      await userEvent.hover(tonedTile);
      await nextFrame(ov);
      expect(getComputedStyle(tonedTile).backgroundColor).toBe(tonedBefore.bg);
      expect(getComputedStyle(tonedTile).borderColor).toBe(tonedBefore.border);
      await userEvent.hover(neutralTile);
      await nextFrame(ov);
      expect(getComputedStyle(neutralTile).backgroundColor).not.toBe(neutralBefore);
      await userEvent.unhover(neutralTile);
    } finally {
      await commands.setReducedMotion("no-preference");
    }
  });

  it("enforces WCAG 2.5.8 target heights on .setup-rec-link, .sh-limit-jump, and clickable button.kc-chip.is-compact", async () => {
    const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_targets/");
    try {
      applyHaTheme(false);

      // 1. Field Guide Setup: .setup-rec-link >= 26px
      const fg = new KrautControlFieldGuideCard();
      fg.setConfig({ ...makeRichFieldGuideConfig("/__browser_fg_targets"), initial_tab: "setup" });
      mountInWrapper(680, fg);
      fg.hass = createMockHass().hass;
      const recLink = await waitForShadow<HTMLButtonElement>(fg, ".setup-rec-link");
      expect(recLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(26);

      // 2. Settings: .sh-limit-jump >= 28px
      const sh = new KrautControlSettingsCard();
      sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
      mountInWrapper(680, sh);
      sh.hass = createMockHass({
        user: { is_admin: true },
        states: { "number.a11y_max_exhaust": { state: "80" } },
        payload: makeRichSettingsPayload(),
      }).hass;
      const limitJump = await waitForShadow<HTMLButtonElement>(sh, ".sh-limit-jump");
      expect(limitJump.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);

      // 3. Plain clickable button.kc-chip.is-compact >= 24px (vs static span.kc-chip.is-compact >= 22px)
      const probe = document.createElement("kc-chip-probe-el") as KcChipProbeElement;
      mountInWrapper(320, probe);
      const compactBtn = await waitForShadow<HTMLButtonElement>(
        probe,
        '[data-probe="btn-compact"]',
      );
      const compactSpan = probe.shadowRoot!.querySelector<HTMLElement>(
        '[data-probe="span-compact"]',
      )!;
      expect(compactBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(compactSpan.getBoundingClientRect().height).toBeGreaterThanOrEqual(22);
      expect(compactSpan.getBoundingClientRect().height).toBeLessThan(24);
    } finally {
      restoreFetch();
    }
  });

  it("keeps plain <kc-tooltip> open when hovering onto its bubble (WCAG 1.4.13), clears data-open on disconnect, and checks card tooltip clearance", async () => {
    for (const dark of [false, true] as const) {
      const cardBg = applyHaTheme(dark);
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;top:140px;left:180px;";
      host.innerHTML = `<kc-tooltip label="VPD" text="Leaf VPD controls transpiration balance in real Chromium."></kc-tooltip>`;
      document.body.appendChild(host);

      const tip = host.querySelector("kc-tooltip") as HTMLElement & {
        updateComplete?: Promise<boolean>;
      };
      await nextFrame(tip);
      const trigger = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
      const bubble = tip.shadowRoot!.querySelector<HTMLElement>("#kc-tip-bubble")!;

      // Hover trigger -> tooltip opens with AA contrast
      await userEvent.hover(trigger);
      await nextFrame(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      expect(bubble.classList.contains("is-open")).toBe(true);
      assertTextContrast(bubble, cardBg, `${dark ? "Dark" : "Light"} kc-tooltip bubble`);

      // Move pointer onto tooltip bubble -> must stay open (WCAG 1.4.13 Hoverable)
      await userEvent.hover(bubble);
      await nextFrame(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      expect(bubble.classList.contains("is-open")).toBe(true);

      // Disconnect while open -> data-open removed cleanly
      tip.remove();
      expect(tip.hasAttribute("data-open")).toBe(false);
      host.remove();
    }

    // Verify real-card tooltip clearance helper across representative tooltip-bearing cards
    applyHaTheme(false);
    const lc = new KrautControlLightCycleCard();
    lc.setConfig({ growbox: "Clearance Tent", show_header: false, language: "en" });
    mountInWrapper(412, lc);
    lc.hass = createMockHass({
      payload: makeLightCyclePayload({
        quiet_hours_enabled: true,
        dark_period_light_leak_guard: true,
      }),
    }).hass;
    await waitForShadow(lc, "button.lc-legend-btn");
    assertTooltipClearance("light_cycle@412", lc.shadowRoot, 3);
  });

  it("clears WCAG 2.1 AA contrast in Light & Dark themes for enriched status-card telemetry and compact run-card", async () => {
    for (const dark of [false, true] as const) {
      const mode = dark ? "Dark" : "Light";
      const cardBg = applyHaTheme(dark);

      const statusCard = new KrautControlStatusCard();
      statusCard.setConfig({
        entity: "sensor.a11y_tent_status",
        growbox: "Contrast Tent",
        show_telemetry: true,
        lung_room_path: "/kraut-control/lung-rooms",
        language: "en",
      });
      const mStatus = mountInWrapper(380, statusCard);

      const runCard = new KrautControlRunCard();
      runCard.setConfig({
        growbox: "Contrast Tent",
        show_header: false,
        compact: true,
        navigation_path: "/kraut-control/contrast-journal",
        language: "en",
      });
      const mRun = mountInWrapper(380, runCard);

      try {
        statusCard.hass = createMockHass({
          states: {
            "sensor.a11y_tent_status": {
              state: "optimal",
              attributes: {
                status_reason: "VPD & climate in target band",
                active_priority: "P3_AGRONOMIC_TARGET",
              },
            },
          },
          payload: makeStatusTelemetryPayload({
            quiet_hours_active: true,
            door_open: true,
            actuators: [
              makeStatusActuatorChip({
                role: "exhaust_fan",
                role_label: "Exhaust",
                actual_is_on: true,
                actual_label: "40%",
              }),
              makeStatusActuatorChip({
                actuator_id: "fan.circ",
                entity_id: "fan.circ",
                role: "circulation_fan",
                role_label: "Circulation",
                actual_is_on: true,
                actual_label: "30%",
                is_limited: true,
              }),
              makeStatusActuatorChip({
                actuator_id: "switch.dehum",
                entity_id: "switch.dehum",
                role: "dehumidifier",
                role_label: "Dehumidifier",
                actual_is_on: false,
                actual_label: "Off",
              }),
              makeStatusActuatorChip({
                actuator_id: "switch.heater",
                entity_id: "switch.heater",
                role: "heater",
                role_label: "Heater",
                actual_is_on: true,
                actual_label: "On",
                at_capacity: true,
              }),
              makeStatusActuatorChip({
                actuator_id: "switch.hum",
                entity_id: "switch.hum",
                role: "humidifier",
                role_label: "Humidifier",
                actual_is_on: false,
                actual_label: "Unavailable",
                is_unavailable: true,
                control_state: "unavailable",
              }),
            ],
          }),
        }).hass;

        runCard.hass = createMockHass({
          payload: makeRunPayload({
            phase: "late_flower",
            phase_label: "Late Flower / Ripening",
            carbon_filter: makeRunCarbonFilter(),
          }),
        }).hass;

        await waitForShadow(statusCard, '[data-telemetry-block="true"]');
        const sRoot = statusCard.shadowRoot!;
        for (const sel of [
          '[data-telemetry="stability"] .st-metric-val',
          '[data-telemetry="stability"] .st-metric-sub',
          '[data-telemetry="co2"] .st-metric-val',
          '[data-telemetry="power"] .st-metric-val',
          '[data-telemetry="quiet-hours"]',
          '[data-telemetry="door-open"]',
          '[data-telemetry="lung-room"] .st-lung-name',
          '[data-telemetry="lung-room"] .st-lung-vals',
        ]) {
          assertTextContrast(sRoot.querySelector(sel), cardBg, `${mode} status ${sel}`);
        }
        for (const iconSel of [
          ".st-drill-icon",
          '[data-telemetry="stability"] > ha-icon',
          '[data-telemetry="co2"] > ha-icon',
          '[data-telemetry="power"] > ha-icon',
          '[data-telemetry="quiet-hours"] > ha-icon',
          '[data-telemetry="door-open"] > ha-icon',
          ".st-lung-icon",
          ".st-lung-chevron",
        ]) {
          assertIconContrast(sRoot.querySelector(iconSel), cardBg, `${mode} status ${iconSel}`);
        }
        for (const chip of Array.from(sRoot.querySelectorAll<HTMLElement>(".st-act-chip"))) {
          const tone = chip.dataset.actuatorTone ?? "unknown";
          assertTextContrast(chip, cardBg, `${mode} status actuator chip (${tone})`);
          assertTextContrast(
            chip.querySelector(".st-act-val"),
            cardBg,
            `${mode} status actuator val (${tone})`,
          );
          assertIconContrast(
            chip.querySelector("ha-icon"),
            cardBg,
            `${mode} status actuator icon (${tone})`,
          );
        }

        await waitForShadow(runCard, 'ha-card[data-run-compact="true"]');
        const rRoot = runCard.shadowRoot!;
        assertTextContrast(
          rRoot.querySelector('[data-compact-akf="true"] .run-compact-akf-stat'),
          cardBg,
          `${mode} compact run AKF stat`,
        );
        assertTextContrast(
          rRoot.querySelector('[data-compact-akf="true"] .run-teaser-meta'),
          cardBg,
          `${mode} compact run AKF hours`,
        );
      } finally {
        mStatus.cleanup();
        mRun.cleanup();
      }
    }
  });
});
