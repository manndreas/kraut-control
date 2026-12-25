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
  assertZeroOverflow,
  compositeOver,
  contrastRatio,
  effectiveBackgroundColor,
  installFieldGuideLocaleFetchMock,
  mountInWrapper,
  nextFrame,
  parseCssColor,
  rectsOverlap,
  setupBrowserSuite,
  tipHitbox,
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
        ptRoot.querySelector(".pt-chapter-link"),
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
      window.sessionStorage.clear();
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

      // 3. Settings gradual lights-on shift & context bar contrast in Light and Dark themes
      window.sessionStorage.clear();
      const shShift = new KrautControlSettingsCard();
      shShift.setConfig({
        type: "custom:kraut-control-settings-card",
        scope: "all",
        language: "en",
      });
      const mShShift = mountInWrapper(840, shShift);
      shShift.hass = createMockHass({
        user: { is_admin: true },
        payload: makeSettingsCatalogPayload({
          growboxes: [
            makeSettingsGrowbox({
              entry_id: "e_a11y_shift",
              name: "Light Tent",
              status_entity_id: "sensor.light_tent_status",
              view_path: "/kraut-control/light-tent",
              active_lights_on_shift: {
                start_time: "06:00",
                current_time: "07:00",
                target_time: "09:00",
                max_minutes_per_day: 30,
                direction: "later",
                completed_steps: 2,
                total_steps: 6,
              },
              groups: [
                makeSettingsGroup({
                  key: "light_photoperiod",
                  title: "Light & Photoperiod",
                  icon: "mdi:white-balance-sunny",
                  rows: [
                    makeSettingsRow({
                      id: "e_a11y_shift:lights_on_time",
                      key: "lights_on_time",
                      group: "light_photoperiod",
                      label: "Lights-on time",
                      description: "Configured daily start.",
                      value_display: "07:00",
                      default_display: "06:00",
                      entry_id: "e_a11y_shift",
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      }).hass;
      await waitForShadow(shShift, '[data-settings-active-shift="true"]');
      const shShiftRoot = shShift.shadowRoot!;
      shShiftRoot.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
      await waitForShadow(shShift, '[data-settings-shift-panel="true"]');
      const stepIn = shShiftRoot.querySelector<HTMLInputElement>(
        '[data-shift-step-minutes="true"]',
      )!;
      stepIn.value = "";
      stepIn.dispatchEvent(new Event("input"));
      await nextFrame(shShift);
      assertTextContrast(
        shShiftRoot.querySelector(".sh-context-nav-btn"),
        cardBg,
        `${mode} settings context nav btn`,
      );
      assertTextContrast(
        shShiftRoot.querySelector(".sh-shift-active-text"),
        cardBg,
        `${mode} settings active shift summary`,
      );
      assertTextContrast(
        shShiftRoot.querySelector(".sh-shift-cancel-btn"),
        cardBg,
        `${mode} settings active shift cancel btn`,
      );
      assertTextContrast(
        shShiftRoot.querySelector(".sh-shift-toggle-btn"),
        cardBg,
        `${mode} settings shift toggle btn`,
      );
      assertTextContrast(
        shShiftRoot.querySelector(".sh-shift-hint"),
        cardBg,
        `${mode} settings shift hint`,
      );
      assertTextContrast(
        shShiftRoot.querySelector(".sh-shift-error"),
        cardBg,
        `${mode} settings shift error`,
      );
      mShShift.cleanup();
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

      // 3. Curing: button.kc-chip.is-warn preserves warn fill/border on hover
      const cur = new KrautControlCuringCard();
      cur.setConfig({ growbox: "Hover Dry", language: "en" });
      mountInWrapper(480, cur);
      cur.hass = createMockHass({ payload: makeCuringPayload() }).hass;
      const errChip = await waitForShadow<HTMLButtonElement>(
        cur,
        'button.kc-chip.is-warn[data-jar-status-pill="jar1"]',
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

  it("maintains WCAG 2.1 AA contrast over --kc-surface-recessed, zero-overflow/0px tooltip halo clearance, and actuators sensor grid alignment", async () => {
    const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_wave2b");
    try {
      for (const dark of [false, true]) {
        window.sessionStorage?.clear?.();
        const mode = dark ? "Dark" : "Light";
        const cardBg = applyHaTheme(dark);

        // 1. Lung Room climate-chart-card with multi-tent room_diagnostics
        const nowMs = Date.now();
        const lungChart = new KrautControlClimateChartCard();
        lungChart.setConfig({
          entity: "sensor.basement_status",
          scope: "lung_room",
          default_metric: "temp",
          suppress_mold_alert_banner: true,
          show_header: true,
          language: "en",
        });
        const mChart = mountInWrapper(360, lungChart);

        // 2. Lung Room Zero-WS status-card with context_links
        const lungStatus = new KrautControlStatusCard();
        lungStatus.setConfig({
          entity: "sensor.basement_status",
          name: "Basement Room",
          context_links: [
            { label: "Flower Tent 1", path: "/kraut-control/flower_tent_1" },
            { label: "Drying Tent 60/60", path: "/kraut-control/drying_tent_60_60" },
          ],
          language: "en",
        });
        const mLungStatus = mountInWrapper(360, lungStatus);

        // 3. Cockpit status-card with rich telemetry.alerts & Lung Room sibling tooltip
        const cockpitStatus = new KrautControlStatusCard();
        cockpitStatus.setConfig({
          entity: "sensor.t1_status",
          growbox: "Flower Tent 1",
          show_telemetry: true,
          lung_room_path: "/kraut-control/lung-rooms",
          language: "en",
        });
        const mCockpit = mountInWrapper(360, cockpitStatus);

        // 4. Field Guide: AI Check assistant bubble + crisp clickable .ai-chip + Diagnostics .diag-detail
        const fg = new KrautControlFieldGuideCard();
        fg.setConfig({
          language: "en",
          initial_tab: "ai_check",
          available_locales: ["en", "de"],
          locale_base_url: "/__browser_fg_wave2b",
          tent_contexts: [
            {
              entry_id: "fg1",
              name: "Flower Tent 1",
              phase: "early_flower",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.t1_status" },
            },
          ],
        });
        const mFg = mountInWrapper(412, fg);

        // 5. Actuators card: CLIMATE SENSORS grid alignment at >= 680px & zero-overflow at 360px
        const ac = new KrautControlActuatorsCard();
        ac.setConfig({ growbox: "Flower Tent 1", language: "en" });
        const mAc = mountInWrapper(720, ac);

        try {
          const lungPayload = makeClimateTargetsPayload({
            scope: "lung_room",
            room_name: "Basement Room",
            phase_label: undefined,
            entities: {
              temp: "sensor.basement_temp",
              rh: "sensor.basement_rh",
              vpd: "sensor.basement_vpd",
              status: "sensor.basement_status",
              phase: null,
            },
            live: { temp_c: 20.8, rh_pct: 46.5, vpd_kpa: 1.31 },
            targets: {
              vpd_kpa: null,
              day_temp_c: [18.0, 24.0],
              night_temp_c: [18.0, 24.0],
              rh_pct: null,
              hard_max_rh_pct: 65.0,
              akf_cap_active: false,
            },
            dark_intervals: [],
            room_diagnostics: {
              dew_point_c: 8.9,
              dew_point_entity_id: "sensor.basement_dp",
              abs_humidity_g_m3: 8.4,
              abs_humidity_entity_id: "sensor.basement_ah",
              moisture_deltas: [
                { growbox: "Flower Tent 1", delta_g_m3: 1.2, entity_id: "sensor.t1_d" },
                { growbox: "Drying Tent 60/60", delta_g_m3: -0.4, entity_id: "sensor.t2_d" },
              ],
            },
          });
          lungChart.hass = {
            language: "en",
            states: {
              "sensor.basement_temp": { state: "20.8" },
              "sensor.basement_rh": { state: "46.5" },
              "sensor.basement_vpd": { state: "1.31" },
              "sensor.basement_status": { state: "optimal" },
              "sensor.basement_dp": { state: "8.9" },
              "sensor.basement_ah": { state: "8.4" },
              "sensor.t1_d": { state: "1.2" },
              "sensor.t2_d": { state: "-0.4" },
            },
            callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
              if (msg.type === "kraut_control/climate_targets") return lungPayload as T;
              return {
                "sensor.basement_temp": [
                  { s: "20.4", lu: (nowMs - 7_200_000) / 1000 },
                  { s: "20.8", lu: (nowMs - 60_000) / 1000 },
                ],
              } as T;
            },
          };

          lungStatus.hass = createMockHass({
            states: {
              "sensor.basement_status": {
                state: "optimal",
                attributes: { status_reason: "Room climate stable" },
              },
            },
          }).hass;

          cockpitStatus.hass = createMockHass({
            states: {
              "sensor.t1_status": {
                state: "optimal",
                attributes: { status_reason: "Climate steady" },
              },
            },
            payload: makeStatusTelemetryPayload({
              lung_room: {
                room_name: "Basement Room",
                temp_c: 20.8,
                rh_pct: 46.5,
                moisture_delta_g_m3: 1.2,
                cooling_feasible: true,
                drying_feasible: true,
                status_entity_id: "sensor.basement_status",
              },
              alerts: [
                {
                  kind: "lung_room_mold_risk",
                  severity: "warning",
                  title: "Mold risk",
                  detail: "65.2% RH ≥ 64%",
                  entity_id: "binary_sensor.t1_mold",
                  navigation_path: "/kraut-control/lung-rooms",
                },
              ],
            }),
          }).hass;

          fg.hass = createMockHass({
            states: { "sensor.t1_status": { state: "optimal" } },
            callWS: () => ({
              response: {
                analysis: "Canopy VPD looks steady and leaf color is even.",
                frozen_context: "Growbox: Flower Tent 1 | Phase: early_flower",
                camera_attached: false,
                ai_task_entity: "ai_task.local",
                language: "en",
              },
            }),
          }).hass;

          ac.hass = createMockHass({
            payload: makeActuatorsPayload({
              devices: [makeActuatorDevice()],
              sensors: [
                makeActuatorSensor({
                  name: "Canopy Temp Sensor",
                  value_label: "24.8 °C",
                  placement_label: "Canopy",
                }),
              ],
            }),
          }).hass;

          // Verify Lung Room climate-chart contrast, zero-overflow & 0px tooltip halo clearance at 360px & 412px
          await waitForShadow(lungChart, '[data-room-diag="true"]');
          const cRoot = lungChart.shadowRoot!;
          for (const sel of [
            ".cc-tab .cc-tab-name",
            ".cc-tab .cc-tab-val",
            ".cc-diag-lbl",
            ".cc-diag-val",
          ]) {
            assertTextContrast(cRoot.querySelector(sel), cardBg, `${mode} lung chart ${sel}`);
          }
          for (const width of [360, 412]) {
            mChart.wrapper.style.width = `${width}px`;
            await nextFrame(lungChart);
            assertZeroOverflow(cRoot.querySelector("ha-card"));
            assertTooltipClearance(`${mode} lung chart @ ${width}px`, cRoot, 2);
          }

          // Verify Lung Room status-card context_links contrast & zero-overflow at 360px & 412px
          await waitForShadow(lungStatus, ".st-context-link-btn");
          const lsRoot = lungStatus.shadowRoot!;
          assertTextContrast(
            lsRoot.querySelector(".st-context-link-btn"),
            cardBg,
            `${mode} lung status context link`,
          );
          for (const width of [360, 412]) {
            mLungStatus.wrapper.style.width = `${width}px`;
            await nextFrame(lungStatus);
            assertZeroOverflow(lsRoot.querySelector("ha-card"));
          }

          // Verify Cockpit status-card rich alerts + Lung Room sibling tooltip clearance at 360px & 412px
          await waitForShadow(cockpitStatus, ".st-lung-tip");
          const csRoot = cockpitStatus.shadowRoot!;
          assertTextContrast(
            csRoot.querySelector(".st-alert-item .kc-alert-row-title"),
            cardBg,
            `${mode} cockpit status rich alert title`,
          );
          for (const width of [360, 412]) {
            mCockpit.wrapper.style.width = `${width}px`;
            await nextFrame(cockpitStatus);
            assertZeroOverflow(csRoot.querySelector("ha-card"));
            assertTooltipClearance(`${mode} cockpit status @ ${width}px`, csRoot, 1);
          }

          // Verify Field Guide AI Check recessed bubble + crisp .ai-chip + Diagnostics .diag-detail contrast
          await waitForShadow(fg, "#in-ai-focus");
          await fg._runAiCheck();
          await waitForShadow(fg, ".ai-bubble.is-assistant");
          const fgRoot = fg.shadowRoot!;
          assertTextContrast(
            fgRoot.querySelector(".ai-bubble.is-assistant"),
            cardBg,
            `${mode} field guide AI assistant bubble`,
          );
          const aiChip = fgRoot.querySelector<HTMLElement>(".ai-chip");
          expect(aiChip).not.toBeNull();
          assertTextContrast(aiChip, cardBg, `${mode} field guide AI prompt chip`);
          // Switch to Diagnostics tab and verify .diag-detail contrast
          fgRoot.querySelector<HTMLButtonElement>("#tab-diagnostics")!.click();
          const diagDetail = await waitForShadow<HTMLElement>(fg, ".diag-detail");
          assertTextContrast(diagDetail, cardBg, `${mode} field guide diagnostics detail`);

          // Verify Actuators CLIMATE SENSORS grid column alignment at 720px and zero-overflow at 360px
          await waitForShadow(ac, ".ac-sensor-row");
          const acRoot = ac.shadowRoot!;
          await nextFrame(ac);
          const sensorRow = acRoot.querySelector<HTMLElement>(".ac-sensor-row")!;
          expect(getComputedStyle(sensorRow).display).toBe("grid");
          const tableCols = acRoot.querySelectorAll<HTMLElement>(".ac-table-head > div");
          const actualHdr = tableCols[1]!;
          const reasonHdr = tableCols[3]!;
          const sensorVal = sensorRow.querySelector<HTMLElement>(".ac-sensor-val")!;
          const sensorPlace = sensorRow.querySelector<HTMLElement>(".ac-sensor-placement")!;
          expect(
            Math.abs(
              sensorVal.getBoundingClientRect().left - actualHdr.getBoundingClientRect().left,
            ),
          ).toBeLessThanOrEqual(8);
          expect(
            Math.abs(
              sensorPlace.getBoundingClientRect().left - reasonHdr.getBoundingClientRect().left,
            ),
          ).toBeLessThanOrEqual(8);
          mAc.wrapper.style.width = "360px";
          await nextFrame(ac);
          assertZeroOverflow(acRoot.querySelector("ha-card"));
        } finally {
          mChart.cleanup();
          mLungStatus.cleanup();
          mCockpit.cleanup();
          mFg.cleanup();
          mAc.cleanup();
        }
      }
    } finally {
      restoreFetch();
    }
  });
});

describe("Real HA Core Light (#e5e5e5) & Dark contrast, tooltip halos, and RTL 360px layouts", () => {
  function applyHaCoreTheme(dark: boolean): RgbColor {
    const cardBg = applyHaTheme(dark);
    if (!dark) {
      const root = document.documentElement;
      root.style.setProperty("--ha-card-background", "#ffffff");
      root.style.setProperty("--card-background-color", "#ffffff");
      root.style.setProperty("--secondary-background-color", "#e5e5e5");
      root.style.setProperty("--primary-text-color", "#212121");
      root.style.setProperty("--secondary-text-color", "#727272");
    }
    return cardBg;
  }

  function assertPlaceholderContrast(
    el: HTMLInputElement | HTMLTextAreaElement | null,
    cardBg: RgbColor,
    label: string,
    minRatio = 4.5,
  ): number {
    expect(el, `${label}: element missing`).not.toBeNull();
    const bg = effectiveBackgroundColor(el!, cardBg);
    const rawFg = parseCssColor(getComputedStyle(el!, "::placeholder").color);
    const fg = compositeOver(rawFg, bg);
    const ratio = contrastRatio(fg, bg);
    expect(
      ratio,
      `${label}: placeholder contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fg=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
    ).toBeGreaterThanOrEqual(minRatio);
    return ratio;
  }

  it("enforces WCAG AA contrast on --kc-surface-recessed and --kc-surface-input controls in real HA Core Light (#e5e5e5) and Dark", async () => {
    const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_core_contrast/");
    try {
      for (const dark of [false, true] as const) {
        window.sessionStorage?.clear();
        const mode = dark ? "HA Core Dark" : "HA Core Light (#e5e5e5)";
        const cardBg = applyHaCoreTheme(dark);

        // 1. Settings Hub: search input (--kc-surface-input), steppers (.sh-step-btn / .sh-num-input), and .sh-note-info
        const sh = new KrautControlSettingsCard();
        sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
        const mSh = mountInWrapper(760, sh);
        try {
          sh.hass = createMockHass({
            user: { is_admin: true },
            states: { "number.core_max_exhaust": { state: "80" } },
            payload: makeSettingsCatalogPayload({
              growboxes: [
                makeSettingsGrowbox({
                  entry_id: "e_core_set",
                  name: "Core Tent",
                  groups: [
                    makeSettingsGroup({
                      key: "air_climate",
                      title: "Air & Climate",
                      rows: [
                        makeSettingsRow({
                          id: "e_core_set:max_exhaust_speed",
                          key: "max_exhaust_speed",
                          label: "Maximum exhaust speed",
                          description: "Upper exhaust cap.",
                          source: "live_control",
                          source_label: "Live control",
                          value_display: "80%",
                          default_display: "100%",
                          unit: "%",
                          effective_hint: "Active fan ceiling applies during daytime.",
                          effective_tone: "info",
                          entity_control: {
                            entity_id: "number.core_max_exhaust",
                            domain: "number",
                            min: 20,
                            max: 100,
                            step: 5,
                            unit: "%",
                            disabled_in_registry: false,
                          },
                        }),
                      ],
                    }),
                  ],
                }),
              ],
            }),
          }).hass;
          const searchInput = await waitForShadow<HTMLInputElement>(sh, "[data-settings-search]");
          const shRoot = sh.shadowRoot!;
          assertTextContrast(searchInput, cardBg, `${mode} settings search text`);
          assertPlaceholderContrast(searchInput, cardBg, `${mode} settings search placeholder`);
          assertIconContrast(
            shRoot.querySelector(".sh-search-icon"),
            cardBg,
            `${mode} settings search icon`,
          );
          assertTextContrast(
            shRoot.querySelector(".sh-step-btn"),
            cardBg,
            `${mode} settings stepper button`,
          );
          assertTextContrast(
            shRoot.querySelector(".sh-num-input"),
            cardBg,
            `${mode} settings stepper input`,
          );
          assertTextContrast(
            shRoot.querySelector(".sh-note-info"),
            cardBg,
            `${mode} settings .sh-note-info text`,
          );
          assertIconContrast(
            shRoot.querySelector(".sh-note-info ha-icon"),
            cardBg,
            `${mode} settings .sh-note-info icon`,
          );
        } finally {
          mSh.cleanup();
        }

        // 2. Field Guide: AI Check <textarea> (--kc-surface-input) AND .ai-empty-box (--kc-surface-recessed)
        const fgConfigured = new KrautControlFieldGuideCard();
        fgConfigured.setConfig({
          type: "custom:kraut-control-field-guide-card",
          language: "en",
          initial_tab: "ai_check",
          available_locales: ["en", "de"],
          locale_base_url: "/__browser_fg_core_contrast",
          tent_contexts: [
            {
              entry_id: "fg_core_ai",
              name: "AI Tent",
              phase: "early_flower",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.ai_tent_status" },
            },
          ],
        });
        const mFgAi = mountInWrapper(640, fgConfigured);
        try {
          fgConfigured.hass = createMockHass({
            states: { "sensor.ai_tent_status": { state: "optimal" } },
          }).hass;
          const aiTextarea = await waitForShadow<HTMLTextAreaElement>(fgConfigured, "#in-ai-focus");
          assertTextContrast(aiTextarea, cardBg, `${mode} AI Check textarea text`);
          assertPlaceholderContrast(aiTextarea, cardBg, `${mode} AI Check textarea placeholder`);
        } finally {
          mFgAi.cleanup();
        }

        window.sessionStorage?.clear();
        const fgEmpty = new KrautControlFieldGuideCard();
        fgEmpty.setConfig({
          type: "custom:kraut-control-field-guide-card",
          language: "en",
          initial_tab: "ai_check",
          available_locales: ["en", "de"],
          locale_base_url: "/__browser_fg_core_contrast",
          settings_view_path: "/kraut-control/settings",
          tent_contexts: [
            {
              entry_id: "fg_core_empty",
              name: "No-AI Tent",
              phase: "early_veg",
              entities: { status: "sensor.no_ai_status" },
            },
            {
              entry_id: "fg_core_ai_peer",
              name: "Peer AI Tent",
              phase: "early_flower",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.peer_ai_status" },
            },
          ],
        });
        const mFgEmpty = mountInWrapper(640, fgEmpty);
        try {
          fgEmpty.hass = createMockHass({
            user: { is_admin: true },
            states: {
              "sensor.no_ai_status": { state: "optimal" },
              "sensor.peer_ai_status": { state: "optimal" },
            },
          }).hass;
          const emptyBox = await waitForShadow<HTMLElement>(fgEmpty, ".ai-empty-box");
          assertTextContrast(emptyBox, cardBg, `${mode} Field Guide .ai-empty-box`);
          assertTextContrast(
            emptyBox.querySelector(".ai-empty-title"),
            cardBg,
            `${mode} Field Guide .ai-empty-title`,
          );
          assertTextContrast(
            emptyBox.querySelector(".ai-readonly-pill"),
            cardBg,
            `${mode} Field Guide .ai-readonly-pill`,
          );
          assertTextContrast(
            emptyBox.querySelector(".ai-empty-body"),
            cardBg,
            `${mode} Field Guide .ai-empty-body`,
          );
          assertIconContrast(
            emptyBox.querySelector(".ai-empty-body ha-icon"),
            cardBg,
            `${mode} Field Guide .ai-empty-body icon`,
          );
          assertTextContrast(
            emptyBox.querySelector('[data-ai-open-settings="true"]'),
            cardBg,
            `${mode} Field Guide AI setup CTA`,
          );
          assertIconContrast(
            emptyBox.querySelector('[data-ai-open-settings="true"] .kc-drill-icon'),
            cardBg,
            `${mode} Field Guide AI setup drill icon`,
          );
        } finally {
          mFgEmpty.cleanup();
        }

        // 3. Run card: .run-plan-field-lbl & .run-confirm-yield-err inside dry-yield confirm bar
        const run = new KrautControlRunCard();
        run.setConfig({ growbox: "Dry Tent", show_header: true, language: "en" });
        const mRun = mountInWrapper(480, run);
        try {
          run.hass = createMockHass({
            payload: makeRunPayload({
              phase: "drying",
              phase_label: "Drying (60/60)",
              harvest_readiness: null,
              entities: {
                status: "sensor.dry_core_status",
                growth_phase: "select.dry_core_phase",
              },
            }),
          }).hass;
          const finishBtn = await waitForShadow<HTMLButtonElement>(
            run,
            '[data-lifecycle-action="finish_curing"]',
          );
          finishBtn.click();
          const yieldInput = await waitForShadow<HTMLInputElement>(run, "#run-dry-yield-input");
          yieldInput.value = "abc";
          yieldInput.dispatchEvent(new Event("input"));
          const yieldErr = await waitForShadow<HTMLElement>(run, ".run-confirm-yield-err");
          const runRoot = run.shadowRoot!;
          assertTextContrast(
            runRoot.querySelector(".run-plan-field-lbl"),
            cardBg,
            `${mode} run .run-plan-field-lbl`,
          );
          assertTextContrast(yieldInput, cardBg, `${mode} run #run-dry-yield-input text`);
          assertPlaceholderContrast(
            yieldInput,
            cardBg,
            `${mode} run #run-dry-yield-input placeholder`,
          );
          assertTextContrast(yieldErr, cardBg, `${mode} run .run-confirm-yield-err`);
        } finally {
          mRun.cleanup();
        }

        // 4. Irrigation card: .irr-chip.is-unavailable over --kc-surface-recessed
        const irr = new KrautControlIrrigationCard();
        irr.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
        const mIrr = mountInWrapper(480, irr);
        try {
          irr.hass = createMockHass({
            payload: makeIrrigationPayload({
              zones: [
                makeIrrigationZone({
                  zone_id: "z_unavail",
                  ec: {
                    value: null,
                    min: 1.2,
                    max: 1.8,
                    unit: "mS/cm",
                    status: "unavailable",
                    entity_id: "sensor.ec_offline",
                  },
                }),
              ],
            }),
          }).hass;
          const unavailChip = await waitForShadow<HTMLElement>(irr, ".irr-chip.is-unavailable");
          assertTextContrast(unavailChip, cardBg, `${mode} irrigation .irr-chip.is-unavailable`);
          assertTextContrast(
            unavailChip.querySelector(".irr-chip-lbl"),
            cardBg,
            `${mode} irrigation unavailable chip label`,
          );
          assertTextContrast(
            unavailChip.querySelector(".irr-chip-val"),
            cardBg,
            `${mode} irrigation unavailable chip value`,
          );
          assertIconContrast(
            unavailChip.querySelector("ha-icon"),
            cardBg,
            `${mode} irrigation unavailable chip icon`,
          );
        } finally {
          mIrr.cleanup();
        }

        // 5. Actuators card: .ac-limit-drill icon & .ac-placement-chip.is-monitor_only
        const ac = new KrautControlActuatorsCard();
        ac.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
        const mAc = mountInWrapper(720, ac);
        try {
          ac.hass = createMockHass({
            user: { is_admin: true },
            payload: makeActuatorsPayload({
              settings_path: "/kraut-control/settings",
              field_guide_path: "/kraut-control/field-guide",
              devices: [
                makeActuatorDevice({
                  limit: {
                    kind: "quiet_hours",
                    unconstrained_pct: 80,
                    applied_pct: 40,
                    setting_entity_id: null,
                  },
                  capacity_state: "at_capacity",
                }),
              ],
              sensors: [
                makeActuatorSensor({
                  name: "Room Monitor Probe",
                  placement: "monitor_only",
                  placement_label: "Monitor only",
                }),
              ],
            }),
          }).hass;
          const limitDrill = await waitForShadow<HTMLElement>(ac, "ha-icon.ac-limit-drill");
          const acRoot = ac.shadowRoot!;
          const monitorChip = acRoot.querySelector<HTMLElement>(
            ".ac-placement-chip.is-monitor_only",
          )!;
          assertIconContrast(limitDrill, cardBg, `${mode} actuators .ac-limit-drill`);
          assertTextContrast(
            acRoot.querySelector(".ac-limit-chip"),
            cardBg,
            `${mode} actuators .ac-limit-chip`,
          );
          assertTextContrast(
            monitorChip,
            cardBg,
            `${mode} actuators .ac-placement-chip.is-monitor_only`,
          );
        } finally {
          mAc.cleanup();
        }

        // 6. Camera card: .cam-diag-link & .cam-fullscreen-btn (enabled over dark stage)
        const cam = new KrautControlCameraCard();
        cam.setConfig({ growbox: "Camera Tent", journal_path: "journal", language: "en" });
        const mCam = mountInWrapper(480, cam);
        try {
          cam.hass = createMockHass({
            payload: makeCameraPayload({
              field_guide_path: "/kraut-control/field-guide",
              is_lights_on: true,
              can_capture_snapshot_now: true,
              capture_block_reason: null,
              cameras: [makeCameraItem({ entity_id: "camera.core_cam" })],
            }),
            states: {
              "camera.core_cam": { state: "idle", attributes: {} },
              "sensor.flower_tent_status": { state: "optimal", attributes: {} },
            },
          }).hass;
          const diagLink = await waitForShadow<HTMLElement>(cam, ".cam-diag-link");
          const fsBtn = cam.shadowRoot!.querySelector<HTMLElement>(".cam-fullscreen-btn")!;
          assertTextContrast(diagLink, cardBg, `${mode} camera .cam-diag-link`);
          assertIconContrast(
            diagLink.querySelector("ha-icon:not(.kc-drill-icon)"),
            cardBg,
            `${mode} camera .cam-diag-link icon`,
          );
          assertIconContrast(
            diagLink.querySelector(".kc-drill-icon"),
            cardBg,
            `${mode} camera .cam-diag-link drill icon`,
          );
          assertIconContrast(
            fsBtn.querySelector("ha-icon"),
            [17, 22, 28],
            `${mode} camera .cam-fullscreen-btn icon`,
          );
          assertColorContrast(
            getComputedStyle(fsBtn).borderTopColor,
            [17, 22, 28],
            `${mode} camera .cam-fullscreen-btn border`,
          );
        } finally {
          mCam.cleanup();
        }

        // 7. Curing card: [data-empty-drying-containers] & [data-add-curing-container]
        const cur = new KrautControlCuringCard();
        cur.setConfig({ growbox: "Dry Tent", show_header: true, language: "en" });
        const mCur = mountInWrapper(480, cur);
        try {
          cur.hass = createMockHass({
            user: { is_admin: true },
            payload: makeCuringPayload({
              phase: "drying",
              drying: makeCuringDrying(),
              containers: [],
            }),
          }).hass;
          const emptyRow = await waitForShadow<HTMLElement>(
            cur,
            '[data-empty-drying-containers="true"]',
          );
          const addBtn = emptyRow.querySelector<HTMLElement>('[data-add-curing-container="true"]')!;
          assertTextContrast(
            emptyRow.querySelector(".cur-empty-jars-hint"),
            cardBg,
            `${mode} curing [data-empty-drying-containers] hint`,
          );
          assertTextContrast(addBtn, cardBg, `${mode} curing [data-add-curing-container] text`);
          assertIconContrast(
            addBtn.querySelector("ha-icon"),
            cardBg,
            `${mode} curing [data-add-curing-container] icon`,
          );
          assertIconContrast(
            addBtn.querySelector(".kc-drill-icon"),
            cardBg,
            `${mode} curing [data-add-curing-container] drill icon`,
          );
        } finally {
          mCur.cleanup();
        }
      }
    } finally {
      restoreFetch();
    }
  });

  it("enforces >=24px height and 0px <kc-tooltip> halo overlap on Status .kc-ctx-hint-link/.kc-ctx-chip-wrap and Actuators .ac-limit-wrap at 360px/412px", async () => {
    applyHaCoreTheme(false);

    // 1. Status card: .kc-ctx-chip-wrap + <kc-tooltip> AND .kc-ctx-hint-link + <kc-tooltip>
    const statusCard = new KrautControlStatusCard();
    statusCard.setConfig({
      entity: "sensor.halo_tent_status",
      growbox: "Halo Tent",
      show_telemetry: true,
      language: "en",
    });
    const mStatus = mountInWrapper(360, statusCard);

    // 2. Actuators card: .ac-limit-wrap (option limit + capacity) + <kc-tooltip>
    const actCard = new KrautControlActuatorsCard();
    actCard.setConfig({ growbox: "Halo Tent", show_header: true, language: "en" });
    const mAct = mountInWrapper(360, actCard);

    try {
      statusCard.hass = createMockHass({
        user: { is_admin: true },
        states: {
          "sensor.halo_tent_status": {
            state: "dehumidifying",
            attributes: {
              status_reason: "RH above target",
              limited_actuators: [
                {
                  role: "exhaust_fan",
                  role_label: "Exhaust fan",
                  kind: "quiet_hours",
                  unconstrained_pct: 85,
                  applied_pct: 40,
                  relevant: true,
                  safety_purge_capped: false,
                },
              ],
              action_hints: [
                {
                  code: "check_filter",
                  severity: "warning",
                  title: "Check carbon filter",
                  detail: "Filter wear is nearing replacement threshold.",
                },
              ],
            },
          },
        },
        payload: makeStatusTelemetryPayload({
          entry_id: "halo_tent",
          growbox: "Halo Tent",
          settings_path: "/kraut-control/settings",
          journal_path: "/kraut-control/halo-journal",
          lung_room: null,
          actuators: [],
        }),
      }).hass;

      actCard.hass = createMockHass({
        user: { is_admin: true },
        payload: makeActuatorsPayload({
          entry_id: "halo_tent",
          growbox: "Halo Tent",
          settings_path: "/kraut-control/settings",
          field_guide_path: "/kraut-control/field-guide",
          devices: [
            makeActuatorDevice({
              limit: {
                kind: "quiet_hours",
                unconstrained_pct: 80,
                applied_pct: 40,
                setting_entity_id: null,
              },
              capacity_state: "at_capacity",
            }),
          ],
        }),
      }).hass;

      await waitForShadow(statusCard, ".kc-ctx-hint-link");
      await waitForShadow(actCard, ".ac-limit-wrap");

      for (const width of [360, 412]) {
        mStatus.wrapper.style.width = `${width}px`;
        mAct.wrapper.style.width = `${width}px`;
        await nextFrame(statusCard);
        await nextFrame(actCard);

        const sRoot = statusCard.shadowRoot!;
        assertZeroOverflow(sRoot.querySelector("ha-card"));
        const chipWrap = sRoot.querySelector<HTMLElement>(".kc-ctx-chip-wrap")!;
        const chipBtn = chipWrap.querySelector<HTMLElement>("button")!;
        const chipTip = chipWrap.querySelector<HTMLElement>("kc-tooltip")!;
        expect(chipBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
        expect(
          rectsOverlap(tipHitbox(chipTip), chipBtn.getBoundingClientRect(), 0.5),
          `status @ ${width}px: .kc-ctx-chip-wrap tooltip halo overlaps button`,
        ).toBe(false);

        const hintLink = sRoot.querySelector<HTMLElement>(".kc-ctx-hint-link")!;
        const hintTip = sRoot.querySelector<HTMLElement>("[data-action-hint] kc-tooltip")!;
        expect(hintLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
        expect(
          rectsOverlap(tipHitbox(hintTip), hintLink.getBoundingClientRect(), 0.5),
          `status @ ${width}px: .kc-ctx-hint-link tooltip halo overlaps link button`,
        ).toBe(false);
        assertTooltipClearance(`status ctx chips @ ${width}px`, sRoot, 2);

        const aRoot = actCard.shadowRoot!;
        assertZeroOverflow(aRoot.querySelector("ha-card"));
        const limitWraps = Array.from(aRoot.querySelectorAll<HTMLElement>(".ac-limit-wrap"));
        expect(limitWraps.length).toBeGreaterThanOrEqual(2);
        for (const wrap of limitWraps) {
          const btn = wrap.querySelector<HTMLElement>("button")!;
          const tip = wrap.querySelector<HTMLElement>("kc-tooltip")!;
          expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
          expect(
            rectsOverlap(tipHitbox(tip), btn.getBoundingClientRect(), 0.5),
            `actuators @ ${width}px: .ac-limit-wrap tooltip halo overlaps button`,
          ).toBe(false);
        }
        assertTooltipClearance(`actuators limit wraps @ ${width}px`, aRoot, 2);
      }
    } finally {
      mStatus.cleanup();
      mAct.cleanup();
    }
  });

  it("maintains zero overflow in real-Chromium RTL (dir='rtl') at 360px across Lung Room cards, Settings Hub shift, and Run dry-yield confirm", async () => {
    applyHaCoreTheme(false);
    const nowMs = Date.now();

    // 1. Lung Room status-card (context_links) in RTL @ 360px
    const lungStatus = new KrautControlStatusCard();
    lungStatus.setConfig({
      entity: "sensor.rtl_room_status",
      name: "Wohnzimmer (Lungenraum)",
      context_links: [
        { label: "Wohnzimmer-Zelt Groß", path: "/kraut-control/wohnzimmer_zelt_gross" },
        { label: "Trockenzelt 60/60", path: "/kraut-control/trockenzelt" },
      ],
      language: "de",
    });
    const mLungStatus = mountInWrapper(360, lungStatus);
    mLungStatus.wrapper.dir = "rtl";

    // 2. Lung Room climate-chart-card (German multi-tent room_diagnostics) in RTL @ 360px
    const lungChart = new KrautControlClimateChartCard();
    lungChart.setConfig({
      entity: "sensor.rtl_room_status",
      scope: "lung_room",
      default_metric: "temp",
      suppress_mold_alert_banner: true,
      show_header: true,
      language: "de",
    });
    const mLungChart = mountInWrapper(360, lungChart);
    mLungChart.wrapper.dir = "rtl";

    // 3. Settings Hub shift form & context return link in RTL @ 360px
    const settingsCard = new KrautControlSettingsCard();
    settingsCard.setConfig({
      type: "custom:kraut-control-settings-card",
      scope: "all",
      language: "de",
    });
    const mSettings = mountInWrapper(360, settingsCard);
    mSettings.wrapper.dir = "rtl";

    // 4. Run card dry-yield confirm bar in RTL @ 360px
    const runCard = new KrautControlRunCard();
    runCard.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: true });
    const mRun = mountInWrapper(360, runCard);
    mRun.wrapper.dir = "rtl";

    try {
      lungStatus.hass = createMockHass({
        language: "de",
        states: {
          "sensor.rtl_room_status": {
            state: "optimal",
            attributes: { status_reason: "Raumklima stabil" },
          },
        },
      }).hass;

      const rtlLungPayload = makeClimateTargetsPayload({
        language: "de",
        scope: "lung_room",
        room_name: "Wohnzimmer",
        phase_label: undefined,
        entities: {
          temp: "sensor.rtl_room_temp",
          rh: "sensor.rtl_room_rh",
          vpd: "sensor.rtl_room_vpd",
          status: "sensor.rtl_room_status",
          phase: null,
        },
        live: { temp_c: 21.4, rh_pct: 47.0, vpd_kpa: 1.35 },
        targets: {
          vpd_kpa: null,
          day_temp_c: [18.0, 24.0],
          night_temp_c: [18.0, 24.0],
          rh_pct: null,
          hard_max_rh_pct: 65.0,
          akf_cap_active: false,
        },
        dark_intervals: [],
        room_diagnostics: {
          dew_point_c: 9.6,
          dew_point_entity_id: "sensor.rtl_room_dp",
          abs_humidity_g_m3: 8.8,
          abs_humidity_entity_id: "sensor.rtl_room_ah",
          moisture_deltas: [
            {
              growbox: "Wohnzimmer-Zelt Groß",
              delta_g_m3: 1.2,
              entity_id: "sensor.rtl_wz_delta",
            },
            {
              growbox: "Trockenzelt 60/60",
              delta_g_m3: -0.4,
              entity_id: "sensor.rtl_dry_delta",
            },
          ],
        },
      });
      lungChart.hass = {
        language: "de",
        states: {
          "sensor.rtl_room_temp": { state: "21.4" },
          "sensor.rtl_room_rh": { state: "47.0" },
          "sensor.rtl_room_vpd": { state: "1.35" },
          "sensor.rtl_room_status": { state: "optimal" },
          "sensor.rtl_room_dp": { state: "9.6" },
          "sensor.rtl_room_ah": { state: "8.8" },
          "sensor.rtl_wz_delta": { state: "1.2" },
          "sensor.rtl_dry_delta": { state: "-0.4" },
        },
        callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
          if (msg.type === "kraut_control/climate_targets") return rtlLungPayload as T;
          return {
            "sensor.rtl_room_temp": [
              { s: "21.0", lu: (nowMs - 7_200_000) / 1000 },
              { s: "21.4", lu: (nowMs - 60_000) / 1000 },
            ],
          } as T;
        },
      };

      settingsCard.hass = createMockHass({
        language: "de",
        user: { is_admin: true },
        payload: makeSettingsCatalogPayload({
          language: "de",
          growboxes: [
            makeSettingsGrowbox({
              entry_id: "e_rtl_shift",
              name: "Wohnzimmer-Zelt Groß",
              status_entity_id: "sensor.rtl_wz_status",
              view_path: "/kraut-control/wohnzimmer_zelt_gross",
              active_lights_on_shift: {
                start_time: "06:00",
                current_time: "07:00",
                target_time: "09:00",
                max_minutes_per_day: 30,
                direction: "later",
                completed_steps: 2,
                total_steps: 6,
              },
              groups: [
                makeSettingsGroup({
                  key: "light_photoperiod",
                  title: "Licht & Photoperiode",
                  icon: "mdi:white-balance-sunny",
                  rows: [
                    makeSettingsRow({
                      id: "e_rtl_shift:lights_on_time",
                      key: "lights_on_time",
                      group: "light_photoperiod",
                      label: "Licht-An-Zeit",
                      description: "Täglicher Lichtbeginn.",
                      value_display: "07:00",
                      default_display: "06:00",
                      entry_id: "e_rtl_shift",
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      }).hass;

      runCard.hass = createMockHass({
        language: "de",
        payload: makeRunPayload({
          language: "de",
          phase: "drying",
          phase_label: "Trocknung (60/60)",
          harvest_readiness: null,
          entities: {
            status: "sensor.rtl_dry_status",
            growth_phase: "select.rtl_dry_phase",
          },
        }),
      }).hass;

      // Verify Lung Room status-card RTL + 360px zero overflow
      await waitForShadow(lungStatus, ".st-context-link-btn");
      await nextFrame(lungStatus);
      const lsCard = lungStatus.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
      expect(getComputedStyle(lsCard).direction).toBe("rtl");
      assertZeroOverflow(lsCard);

      // Verify Lung Room climate-chart-card RTL + long German multi-tent chip + 360px zero overflow
      const roomDiag = await waitForShadow<HTMLElement>(lungChart, '[data-room-diag="true"]');
      await nextFrame(lungChart);
      const lcCard = lungChart.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
      expect(getComputedStyle(lcCard).direction).toBe("rtl");
      const diagText = (roomDiag.textContent || "").replace(/\s+/g, " ").trim();
      expect(diagText).toContain("Δ Wohnzimmer-Zelt Groß");
      expect(diagText).toContain("+1,2 g/m³");
      assertZeroOverflow(lcCard);
      assertTooltipClearance("RTL lung chart @ 360px", lungChart.shadowRoot, 2);

      // Verify Settings Hub RTL shift form, cancel confirm bar, & context return link @ 360px
      await waitForShadow(settingsCard, '[data-open-operational="growbox"]');
      const shRoot = settingsCard.shadowRoot!;
      const shCard = shRoot.querySelector<HTMLElement>("ha-card")!;
      expect(getComputedStyle(shCard).direction).toBe("rtl");
      assertZeroOverflow(shCard);

      shRoot.querySelector<HTMLButtonElement>('[data-settings-shift-toggle="true"]')!.click();
      await waitForShadow(settingsCard, '[data-settings-shift-panel="true"]');
      await nextFrame(settingsCard);
      assertZeroOverflow(shCard);

      shRoot.querySelector<HTMLButtonElement>('[data-settings-cancel-shift="true"]')!.click();
      await waitForShadow(settingsCard, '[data-shift-cancel-confirm-bar="true"]');
      await nextFrame(settingsCard);
      assertZeroOverflow(shCard);

      // Verify Run card dry-yield confirm bar in RTL @ 360px
      const finishCuringBtn = await waitForShadow<HTMLButtonElement>(
        runCard,
        '[data-lifecycle-action="finish_curing"]',
      );
      const runHaCard = runCard.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
      expect(getComputedStyle(runHaCard).direction).toBe("rtl");
      finishCuringBtn.click();
      const dryYieldInput = await waitForShadow<HTMLInputElement>(runCard, "#run-dry-yield-input");
      await nextFrame(runCard);
      assertZeroOverflow(runHaCard);

      dryYieldInput.value = "abc";
      dryYieldInput.dispatchEvent(new Event("input"));
      await waitForShadow(runCard, "#run-dry-yield-err");
      await nextFrame(runCard);
      assertZeroOverflow(runHaCard);
    } finally {
      mLungStatus.cleanup();
      mLungChart.cleanup();
      mSettings.cleanup();
      mRun.cleanup();
    }
  });
});
