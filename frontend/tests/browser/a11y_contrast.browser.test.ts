/**
 * Real-Chromium WCAG 2.1 AA contrast suite across all 15 KrautControl cards
 * (Light & Dark Home Assistant themes) plus computed-style regression tests for
 * hover specificity, WCAG 2.5.8 target sizes, and WCAG 1.4.13 hoverable tooltips.
 */

import { html, LitElement } from "lit";
import { describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import { KrautControlActivityCard } from "../../src/cards/activity/activity-card.ts";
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
import { KrautControlPriorityBadge } from "../../src/components/priority_badge.ts";
import { KrautControlTooltip } from "../../src/components/tooltip.ts";
import { defineElementOnce } from "../../src/registry.ts";
import {
  KC_ALERT_ROW_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_TOKENS,
} from "../../src/styles/tokens.ts";
import {
  createMockHass,
  makeActivityEventItem,
  makeActivityHistoryPayload,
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
  applyHaCoreTheme,
  applyHaTheme,
  assertTooltipClearance,
  assertZeroOverflow,
  compositeOver,
  compositeThroughAncestors,
  contrastRatio,
  effectiveBackgroundColor,
  HA_CONTRAST_THEMES,
  installFieldGuideLocaleFetchMock,
  mountInWrapper,
  nextFrame,
  parseCssColor,
  parseOpacity,
  type RgbaColor,
  type RgbColor,
  rectsOverlap,
  renderedBackground,
  renderedBorderColor,
  renderedForeground,
  requireShadow,
  setupBrowserSuite,
  tipHitbox,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

const THEME_CASES = HA_CONTRAST_THEMES;

const CORE_THEME_CASES = [
  { dark: false, mode: "HA Core Light (#e5e5e5)", apply: () => applyHaCoreTheme(false) },
  { dark: true, mode: "HA Core Dark (#282828)", apply: () => applyHaCoreTheme(true) },
] as const;

const WCAG_NORMAL_TEXT_RATIO = 4.5;
const WCAG_LARGE_TEXT_RATIO = 3.0;
const WCAG_NON_TEXT_RATIO = 3.0;
// WCAG 2.1 SC 1.4.3 large text: >= 18pt (24px) regular, or >= 14pt (18.667px) bold (>= 700).
const WCAG_LARGE_TEXT_PX = 24;
const WCAG_LARGE_BOLD_TEXT_PX = (14 * 96) / 72;
const WCAG_BOLD_WEIGHT = 700;
const MIN_READABLE_FONT_PX = 12;
const WHITE_RGB: RgbColor = [255, 255, 255];
const IACVT_SENTINEL_CSS = "rgb(255, 0, 255)";
const IACVT_SENTINEL_RGB: RgbColor = [255, 0, 255];

const KC_TEXT_TOKENS = ["--kc-primary-ink", "--kc-subtle-muted"] as const;
const KC_ACCENT_TOKENS = [
  "--kc-warn-accent",
  "--kc-error-accent",
  "--kc-info-accent",
  "--kc-ok-accent",
  "--kc-primary-accent",
] as const;
const KC_TINT_TOKENS = [
  "--kc-tint-ok",
  "--kc-tint-info",
  "--kc-tint-warn",
  "--kc-tint-error",
] as const;
const KC_SURFACE_TOKENS = [
  "--kc-surface-card",
  "--kc-surface-tonal",
  "--kc-surface-tonal-hover",
  "--kc-surface-recessed",
  "--kc-surface-subtle",
  "--kc-surface-input",
  "--kc-state-hover",
  "--kc-state-pressed",
  "--kc-active-fill",
  "--kc-active-fill-hover",
  "--kc-primary-fill",
] as const;
const KC_BORDER_TOKENS = ["--kc-divider", "--kc-border-strong", "--kc-control-border"] as const;
const KC_PLACEMENT_TOKENS = [
  "--kc-placement-canopy",
  "--kc-placement-upper",
  "--kc-placement-lower",
  "--kc-placement-controller-probe",
  "--kc-placement-monitor-only",
] as const;
const KC_ALIAS_TOKENS = [
  "--kc-hover-bg",
  "--kc-primary-icon",
  "--kc-primary-text",
  "--kc-text-muted",
] as const;
const KC_ALL_COLOR_TOKENS = [
  ...KC_SURFACE_TOKENS,
  ...KC_BORDER_TOKENS,
  ...KC_TEXT_TOKENS,
  ...KC_ACCENT_TOKENS,
  ...KC_TINT_TOKENS,
  ...KC_PLACEMENT_TOKENS,
  ...KC_ALIAS_TOKENS,
] as const;

const KC_ICON_BADGE_TONES = [
  ["primary", "", "mdi:sprout"],
  ["ok", "is-ok", "mdi:check-circle-outline"],
  ["info", "is-info", "mdi:information-outline"],
  ["warn", "is-warn", "mdi:alert-outline"],
  ["error", "is-error", "mdi:alert-circle-outline"],
  ["off", "is-off", "mdi:power-standby"],
  ["muted", "is-muted", "mdi:minus-circle-outline"],
] as const;

const KC_CHIP_TONES = [
  ["neutral", "", "mdi:fan", "Manual"],
  ["active", "is-active", "mdi:fan", "Active"],
  ["ok", "is-ok", "mdi:check-circle-outline", "Optimal"],
  ["info", "is-info", "mdi:weather-night", "Quiet"],
  ["warn", "is-warn", "mdi:alert-outline", "Warning"],
  ["error", "is-error", "mdi:alert-circle-outline", "Fault"],
  ["muted", "is-muted", "mdi:pause-circle-outline", "Standby"],
] as const;

const KC_ALERT_PROBE_ROWS = [
  ["sev-error", "mdi:alert-circle-outline", "Error", "Condensation threshold exceeded."],
  ["sev-warning", "mdi:alert-outline", "Warning", "Burp jar soon."],
  ["sev-info", "mdi:information-outline", "Info", "Lung room steady."],
] as const;

class KcTokenProbeElement extends LitElement {
  static override styles = [KC_TOKENS, KC_CARD_CHROME_STYLES, KC_ALERT_ROW_STYLES, KC_CHIP_STYLES];

  protected override render() {
    return html`
      <ha-card>
        <div class="kc-badge-probe-row">
          ${KC_ICON_BADGE_TONES.map(
            ([tone, cls, icon]) => html`
              <span class="kc-icon-badge ${cls}" data-badge-tone=${tone} aria-hidden="true">
                <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
              </span>
            `,
          )}
        </div>
        <div class="kc-chip-probe-row">
          ${KC_CHIP_TONES.map(
            ([tone, cls, icon, label]) => html`
              <span class="kc-chip ${cls}" data-chip-tone=${tone}>
                <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                <span class="kc-chip-probe-label">${label}</span>
              </span>
            `,
          )}
        </div>
        <div
          class="kc-nested-tonal-probe"
          style="padding:8px;background:var(--kc-surface-tonal);border-radius:8px;"
        >
          <div
            class="kc-nested-tint-probe"
            style="padding:8px;background:var(--kc-tint-warn);border-radius:8px;"
          >
            <span
              class="kc-nested-muted-text"
              style="color:var(--kc-subtle-muted);font-size:var(--kc-font-xs);"
              >Nested tonal caption</span
            >
            <span
              class="kc-nested-primary-text"
              style="color:var(--kc-primary-ink);font-size:var(--kc-font-s);"
              >Nested primary ink</span
            >
          </div>
        </div>
        <div class="kc-alert-stack">
          ${KC_ALERT_PROBE_ROWS.map(
            ([sev, icon, title, detail]) => html`
              <button type="button" class="kc-alert-row ${sev}">
                <ha-icon class="kc-alert-row-icon" icon=${icon} aria-hidden="true"></ha-icon>
                <span class="kc-alert-row-text">
                  <span class="kc-alert-row-title">${title}</span>
                  <span class="kc-alert-row-detail">${detail}</span>
                </span>
              </button>
            `,
          )}
        </div>
        <button type="button" class="kc-retry-btn">
          <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
          <span>Retry</span>
        </button>
      </ha-card>
    `;
  }
}
defineElementOnce("kc-browser-token-probe", KcTokenProbeElement);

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

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
}

function requireElement<T extends Element>(el: T | null | undefined, label: string): T {
  expect(el, `${label}: element missing`).not.toBeNull();
  expect(el, `${label}: element missing`).not.toBeUndefined();
  if (!el) {
    throw new Error(`${label}: element missing`);
  }
  return el;
}

function queryRequired<T extends Element = HTMLElement>(
  root: ParentNode,
  selector: string,
  label?: string,
): T {
  const el = root.querySelector<T>(selector);
  const msg = label ? `${label}: missing "${selector}"` : `Missing required element "${selector}"`;
  expect(el, msg).not.toBeNull();
  if (!el) {
    throw new Error(msg);
  }
  return el;
}

function requireById(root: ShadowRoot, id: string, label?: string): HTMLElement {
  const el = root.getElementById(id);
  const msg = label ? `${label}: missing #${id}` : `Missing required element #${id}`;
  expect(el, msg).not.toBeNull();
  if (!el) {
    throw new Error(msg);
  }
  return el;
}

function parseFontWeight(raw: string): number {
  if (raw === "bold" || raw === "bolder") return WCAG_BOLD_WEIGHT;
  const weight = Number.parseFloat(raw);
  return Number.isFinite(weight) ? weight : 400;
}

function wcagTextMinContrast(style: CSSStyleDeclaration): number {
  const fontSizePx = Number.parseFloat(style.fontSize);
  if (!Number.isFinite(fontSizePx) || fontSizePx <= 0) {
    return WCAG_NORMAL_TEXT_RATIO;
  }
  const weight = parseFontWeight(style.fontWeight);
  const isLarge =
    fontSizePx >= WCAG_LARGE_TEXT_PX ||
    (fontSizePx >= WCAG_LARGE_BOLD_TEXT_PX && weight >= WCAG_BOLD_WEIGHT);
  return isLarge ? WCAG_LARGE_TEXT_RATIO : WCAG_NORMAL_TEXT_RATIO;
}

function resolveCssTokenRgba(container: ParentNode, token: string, label: string): RgbaColor {
  const sentinel = document.createElement("span");
  sentinel.style.color = IACVT_SENTINEL_CSS;
  const probeEl = document.createElement("span");
  probeEl.style.color = `var(${token})`;
  sentinel.appendChild(probeEl);
  container.appendChild(sentinel);
  try {
    const rgba = parseCssColor(getComputedStyle(probeEl).color);
    expect(rgba[3], `${label} (${token}) alpha`).toBeGreaterThan(0);
    expect(rgba.slice(0, 3), `${label} (${token}) must not IACVT-inherit sentinel`).not.toEqual(
      IACVT_SENTINEL_RGB,
    );
    return rgba;
  } finally {
    sentinel.remove();
  }
}

function flushCssTransitions(root: Element | ShadowRoot): void {
  if (root instanceof ShadowRoot) {
    void root.host.getBoundingClientRect();
  } else {
    void root.getBoundingClientRect();
  }
  const anims =
    root instanceof ShadowRoot ? root.getAnimations() : root.getAnimations({ subtree: true });
  for (const anim of anims) {
    if (typeof CSSTransition !== "undefined" && anim instanceof CSSTransition) {
      anim.finish();
    }
  }
}

/** Assert `el` is rendered (`visibility: visible`, positive opacity, and no `display: none` ancestor across Shadow DOM). */
function assertElementVisible(el: Element, label: string, requireNonZeroBox = true): void {
  const elStyle = getComputedStyle(el);
  expect(elStyle.visibility, `${label}: expected visibility "visible"`).toBe("visible");
  expect(parseOpacity(elStyle.opacity), `${label}: opacity`).toBeGreaterThan(0);
  if (requireNonZeroBox) {
    const rect = el.getBoundingClientRect();
    expect(rect.width, `${label}: rendered width`).toBeGreaterThan(0);
    expect(rect.height, `${label}: rendered height`).toBeGreaterThan(0);
  }
  let cur: Element | null = el;
  while (cur) {
    expect(
      getComputedStyle(cur).display,
      `${label}: element or ancestor <${cur.tagName.toLowerCase()}> is display: none`,
    ).not.toBe("none");
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else {
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
  }
}

/** Measure effective opacity along `el` up to `document.body` (crossing Shadow DOM). */
function effectiveOpacity(el: Element): number {
  let op = 1;
  let cur: Element | null = el;
  while (cur) {
    op *= clampUnit(Number.parseFloat(getComputedStyle(cur).opacity));
    if (cur.parentElement) {
      cur = cur.parentElement;
    } else {
      const root = cur.getRootNode();
      cur = root instanceof ShadowRoot ? root.host : null;
    }
  }
  return op;
}

/**
 * Assert WCAG 2.1 AA text contrast (`>= 4.5:1` normal, `>= 3.0:1` large text per SC 1.4.3)
 * and `>= 12px` readable font size floor using Porter-Duff `compositeThroughAncestors`.
 */
function assertTextContrast(
  el: Element | null,
  cardBg: Readonly<RgbColor>,
  label: string,
  minRatio?: number,
  stopAt?: Element,
): number {
  const target = requireElement(el, label);
  assertElementVisible(target, label);
  const style = getComputedStyle(target);
  const fontSizePx = Number.parseFloat(style.fontSize);
  expect(
    fontSizePx,
    `${label}: font-size ${fontSizePx.toFixed(2)}px < ${MIN_READABLE_FONT_PX}px readability floor`,
  ).toBeGreaterThanOrEqual(MIN_READABLE_FONT_PX);
  const fg = renderedForeground(target, cardBg, stopAt);
  const bg = renderedBackground(target, cardBg, stopAt);
  const required = minRatio ?? wcagTextMinContrast(style);
  const ratio = contrastRatio(fg, bg);
  expect(
    ratio,
    `${label}: contrast ${ratio.toFixed(2)}:1 < ${required}:1 (fg=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
  ).toBeGreaterThanOrEqual(required);
  return ratio;
}

/** Assert WCAG 2.1 AA non-text UI contrast (`>= 3.0:1`) for an icon's computed color. */
function assertIconContrast(
  el: Element | null,
  cardBg: Readonly<RgbColor>,
  label: string,
  minRatio = WCAG_NON_TEXT_RATIO,
  stopAt?: Element,
): number {
  const target = requireElement(el, label);
  // Standalone Vitest Chromium does not register HA's `<ha-icon>` custom element,
  // so inline `<ha-icon>` nodes without explicit CSS dimensions may have 0x0 layout boxes.
  assertElementVisible(target, label, target.tagName.toLowerCase() !== "ha-icon");
  const fg = renderedForeground(target, cardBg, stopAt);
  const bg = renderedBackground(target, cardBg, stopAt);
  const ratio = contrastRatio(fg, bg);
  expect(
    ratio,
    `${label}: icon contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fg=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
  ).toBeGreaterThanOrEqual(minRatio);
  return ratio;
}

/** Assert WCAG 2.1 AA non-text contrast (`>= 3.0:1`) for `el`'s background fill against `parentBg`. */
function assertFillContrast(
  el: Element | null,
  parentBg: RgbColor,
  label: string,
  minRatio = 3.0,
): number {
  const target = requireElement(el, label);
  assertElementVisible(target, label);
  const rawFill = parseCssColor(getComputedStyle(target).backgroundColor);
  const fill = compositeOver(
    [rawFill[0], rawFill[1], rawFill[2], rawFill[3] * effectiveOpacity(target)],
    parentBg,
  );
  const ratio = contrastRatio(fill, parentBg);
  expect(
    ratio,
    `${label}: fill contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fill=${fmtRgb(fill)} on bg=${fmtRgb(parentBg)})`,
  ).toBeGreaterThanOrEqual(minRatio);
  return ratio;
}

/** Assert WCAG 2.1 AA non-text contrast (`>= 3.0:1`) for an SVG element's computed stroke. */
function assertStrokeContrast(
  el: Element | null,
  bg: RgbColor,
  label: string,
  minRatio = 3.0,
): number {
  const target = requireElement(el, label);
  assertElementVisible(target, label);
  const style = getComputedStyle(target);
  const rawStroke = parseCssColor(style.stroke);
  const strokeAlpha =
    rawStroke[3] * clampUnit(Number.parseFloat(style.strokeOpacity)) * effectiveOpacity(target);
  const fg = compositeOver([rawStroke[0], rawStroke[1], rawStroke[2], strokeAlpha], bg);
  const ratio = contrastRatio(fg, bg);
  expect(
    ratio,
    `${label}: stroke contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (stroke=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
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
  const trimmed = cssColor.trim();
  expect(trimmed, `${label}: CSS color must not be empty`).not.toBe("");
  const fg = compositeOver(parseCssColor(trimmed), bg);
  const ratio = contrastRatio(fg, bg);
  expect(
    ratio,
    `${label}: color contrast ${ratio.toFixed(2)}:1 < ${minRatio}:1 (fg=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
  ).toBeGreaterThanOrEqual(minRatio);
  return ratio;
}

/** Assert WCAG 2.1 AA contrast (`>= 4.5:1` normal / `>= 3.0:1` large) and `>= 12px` floor for `::placeholder`. */
function assertPlaceholderContrast(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  cardBg: Readonly<RgbColor>,
  label: string,
  minRatio?: number,
  stopAt?: Element,
): number {
  const target = requireElement(el, label);
  assertElementVisible(target, label);
  const style = getComputedStyle(target);
  const fontSizePx = Number.parseFloat(style.fontSize);
  expect(
    fontSizePx,
    `${label}: font-size ${fontSizePx.toFixed(2)}px < ${MIN_READABLE_FONT_PX}px readability floor`,
  ).toBeGreaterThanOrEqual(MIN_READABLE_FONT_PX);
  const phStyle = getComputedStyle(target, "::placeholder");
  const rawFg = parseCssColor(phStyle.color);
  const phOpacity = parseOpacity(phStyle.opacity);
  const fg = compositeThroughAncestors(
    [rawFg[0], rawFg[1], rawFg[2], rawFg[3] * phOpacity],
    target,
    cardBg,
    stopAt,
  );
  const bg = renderedBackground(target, cardBg, stopAt);
  const required = minRatio ?? wcagTextMinContrast(style);
  const ratio = contrastRatio(fg, bg);
  expect(
    ratio,
    `${label}: placeholder contrast ${ratio.toFixed(2)}:1 < ${required}:1 (fg=${fmtRgb(fg)} on bg=${fmtRgb(bg)})`,
  ).toBeGreaterThanOrEqual(required);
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

type FieldGuideCardConfig = Parameters<KrautControlFieldGuideCard["setConfig"]>[0];

function makeRichFieldGuideConfig(localeBaseUrl: string): FieldGuideCardConfig {
  return {
    type: "custom:kraut-control-field-guide-card",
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
  it.each(THEME_CASES)(
    "verifies overview card and priority badges in $mode HA theme",
    async ({ apply, mode }) => {
      const cardBg = apply();

      // 1. Overview card: header pills, status banner, error/warn alerts, toned KPI tiles, priority badge
      const ov = new KrautControlOverviewCard();
      ov.setConfig({ growbox: "Flower Tent 1", navigation_path: "flower_1", language: "en" });
      const mOv = mountInWrapper(480, ov);
      try {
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
        const ovRoot = requireShadow(ov, `${mode} overview`);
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
          const tile = queryRequired<HTMLElement>(ovRoot, cls, `${mode} overview`);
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
        const prioBadge = queryRequired(ovRoot, "kc-priority-badge", `${mode} overview`);
        const prioRoot = requireShadow(prioBadge, `${mode} overview priority badge`);
        assertTextContrast(
          prioRoot.querySelector(".kc-prio"),
          cardBg,
          `${mode} priority badge text`,
        );
      } finally {
        mOv.cleanup();
      }

      for (const tier of ["P0", "P1", "P2", "P3", "P4"] as const) {
        const badgeHost = new KrautControlPriorityBadge();
        badgeHost.priority = tier;
        const mBadge = mountInWrapper(200, badgeHost);
        try {
          await nextFrame(badgeHost);
          const bRoot = requireShadow(badgeHost, `${mode} priority ${tier}`);
          const pill = queryRequired<HTMLElement>(bRoot, ".kc-prio", `${mode} priority ${tier}`);
          assertTextContrast(pill, cardBg, `${mode} priority ${tier} text`);
          assertFillContrast(
            bRoot.querySelector(".kc-prio-dot"),
            effectiveBackgroundColor(pill, cardBg),
            `${mode} priority ${tier} dot`,
          );
        } finally {
          mBadge.cleanup();
        }
      }
    },
  );

  it.each(THEME_CASES)(
    "verifies status and nav cards in $mode HA theme",
    async ({ apply, mode }) => {
      const cardBg = apply();

      // 1. Status card: state title/reason, status accent bar, alerts, warning & info action hints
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
      try {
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
        const stRoot = requireShadow(st, `${mode} status`);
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
        // Material 3 status badge replaces outer 3px card-edge stripe.
        const stBadge = queryRequired(stRoot, ".st-icon-wrap", `${mode} status badge`);
        assertIconContrast(stBadge, cardBg, `${mode} status badge icon`);
        const stCard = queryRequired(stRoot, "ha-card", `${mode} status`);
        expect(getComputedStyle(stCard, "::before").content).toBe("none");
      } finally {
        mSt.cleanup();
      }

      // 2. Nav card: row title/subtitle + danger & warning pills
      const nav = new KrautControlNavCard();
      nav.setConfig({
        growbox: "Flower Tent",
        journal_path: "journal",
        devices_path: "devices",
        language: "en",
      });
      const mNav = mountInWrapper(420, nav);
      try {
        nav.hass = createMockHass({
          payload: makeNavSummaryPayload({
            devices_fault: 2,
            devices_paused: 1,
            carbon_filter_status: "warning",
            carbon_filter_wear_pct: 84,
          }),
        }).hass;
        await waitForShadow(nav, ".nav-badge.is-danger");
        const navRoot = requireShadow(nav, `${mode} nav`);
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
      } finally {
        mNav.cleanup();
      }
    },
  );

  it.each(THEME_CASES)(
    "verifies actuators and light cycle cards in $mode HA theme",
    async ({ apply, mode }) => {
      const cardBg = apply();

      // 1. Actuators card: fault chip, paused pill, capacity saturation pill, device rows, sensor fault
      const ac = new KrautControlActuatorsCard();
      ac.setConfig({ growbox: "Contrast Tent", show_header: true, language: "en" });
      const mAc = mountInWrapper(760, ac);
      try {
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
            sensors: [
              makeActuatorSensor({ is_unavailable: true, value_label: "Unavailable" }),
              makeActuatorSensor({
                entity_id: "sensor.canopy_rh_implausible",
                name: "Canopy RH",
                metric: "rh",
                value_label: "96%",
                raw_value_label: "100%",
                calibration_offset_label: "−4.0%",
                is_implausible: true,
                plausibility_reason: "saturated_rh",
                plausibility_reason_label: "RH sensor saturated near 100%",
              }),
            ],
          }),
        }).hass;
        await waitForShadow(ac, ".ac-status-chip.is-fault");
        const acRoot = requireShadow(ac, `${mode} actuators`);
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
        assertTextContrast(
          acRoot.querySelector(".ac-implausible-chip"),
          cardBg,
          `${mode} actuators implausible sensor chip`,
        );
        assertIconContrast(
          acRoot.querySelector(".ac-implausible-chip ha-icon"),
          cardBg,
          `${mode} actuators implausible sensor icon`,
        );
      } finally {
        mAc.cleanup();
      }

      // 2. Light cycle card: title, badges, shift banner, now marker, legend & axis labels
      const lc = new KrautControlLightCycleCard();
      lc.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
      const mLc = mountInWrapper(540, lc);
      try {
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
        const lcRoot = requireShadow(lc, `${mode} light_cycle`);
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
      } finally {
        mLc.cleanup();
      }
    },
  );

  it.each(THEME_CASES)("verifies climate chart card in $mode HA theme", async ({ apply, mode }) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const cardBg = apply();

    // Climate chart card: danger banner, metric tabs, segmented ranges, bullet gauge, SVG line, empty box
    const cc = new KrautControlClimateChartCard();
    cc.setConfig({
      growbox: "Contrast Tent",
      show_header: true,
      default_metric: "rh",
      language: "en",
    });
    const mCc = mountInWrapper(560, cc);
    try {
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
      const ccRoot = requireShadow(cc, `${mode} chart`);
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
      const ccTrack = queryRequired(ccRoot, ".kc-gauge-track", `${mode} chart`);
      const ccTrackBg = effectiveBackgroundColor(ccTrack, cardBg);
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
      const plotSvg = queryRequired(ccRoot, ".cc-plot-svg", `${mode} chart`);
      const plotBg = effectiveBackgroundColor(plotSvg, cardBg);
      assertStrokeContrast(ccRoot.querySelector("path.cc-line"), plotBg, `${mode} chart SVG line`);
      assertTextContrast(ccRoot.querySelector(".cc-y-tick"), cardBg, `${mode} chart Y tick`);
      assertTextContrast(ccRoot.querySelector(".kc-x-lbl"), cardBg, `${mode} chart X label`);
      queryRequired<HTMLButtonElement>(
        ccRoot,
        'button[data-metric="temp"]',
        `${mode} chart`,
      ).click();
      await waitForShadow(cc, ".kc-empty-box");
      assertTextContrast(ccRoot.querySelector(".kc-empty-box"), cardBg, `${mode} chart empty box`);
    } finally {
      mCc.cleanup();
    }
  });

  it.each(THEME_CASES)(
    "verifies irrigation and curing cards in $mode HA theme",
    async ({ apply, mode }) => {
      const cardBg = apply();

      // 1. Irrigation card: lockout alert, zone title, VWC gauge needle, drift chip, tonal water CTA
      const irr = new KrautControlIrrigationCard();
      irr.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
      const mIrr = mountInWrapper(480, irr);
      try {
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
        const irrRoot = requireShadow(irr, `${mode} irrigation`);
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
        const irrTrack = queryRequired(irrRoot, ".irr-gauge-track", `${mode} irrigation`);
        const irrTrackBg = effectiveBackgroundColor(irrTrack, cardBg);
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
      } finally {
        mIrr.cleanup();
      }

      // 2. Curing card: burp banner, error/ok status pills, RH value, bullet gauge needle & burp tick, log CTA
      const cur = new KrautControlCuringCard();
      cur.setConfig({ growbox: "Dry Tent", show_header: true, language: "en" });
      const mCur = mountInWrapper(480, cur);
      try {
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
        const curRoot = requireShadow(cur, `${mode} curing`);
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
        const curTrack = queryRequired(curRoot, ".cur-gauge .kc-gauge-track", `${mode} curing`);
        const curTrackBg = effectiveBackgroundColor(curTrack, cardBg);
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
      } finally {
        mCur.cleanup();
      }
    },
  );

  it.each(THEME_CASES)("verifies phase tip card in $mode HA theme", async ({ apply, mode }) => {
    const cardBg = apply();

    // Phase tip card: title, phase chip, target KPI tiles, deviation note, info VWC chip, guide button & link
    const pt = new KrautControlPhaseTipCard();
    pt.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
    const mPt = mountInWrapper(640, pt);
    try {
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
      await waitForShadow(pt, ".pt-target-item");
      const ptRoot = requireShadow(pt, `${mode} phase_tip`);
      assertTextContrast(ptRoot.querySelector(".kc-card-title"), cardBg, `${mode} phase_tip title`);
      assertTextContrast(
        ptRoot.querySelector(".pt-phase-btn"),
        cardBg,
        `${mode} phase_tip phase btn`,
      );
      assertTextContrast(
        ptRoot.querySelector(".pt-target-item .pt-target-val"),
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
    } finally {
      mPt.cleanup();
    }
  });
});

describe("WCAG 2.1 AA contrast across feature cards (Light & Dark)", () => {
  it.each(THEME_CASES)(
    "verifies camera and run cards in $mode HA theme",
    async ({ apply, mode }) => {
      const cardBg = apply();

      // 1. Camera card: header, phase chip, dark-guard stage, multi-camera tabs, tonal & secondary actions
      const cam = new KrautControlCameraCard();
      cam.setConfig({ growbox: "Flower Tent", journal_path: "journal", language: "en" });
      const mCam = mountInWrapper(540, cam);
      try {
        cam.hass = createMockHass({
          payload: makeCameraPayload({
            is_lights_on: false,
            can_capture_snapshot_now: false,
            capture_block_reason: "dark_period_flowering",
            cameras: [
              makeCameraItem({ entity_id: "camera.cam_a", label: "Top Cam" }),
              makeCameraItem({
                entity_id: "camera.cam_b",
                label: "Side Cam",
                has_timelapse: false,
              }),
            ],
          }),
          states: { "sensor.flower_tent_status": { state: "optimal" } },
        }).hass;
        await waitForShadow(cam, '[data-camera-tabs="true"]');
        const camRoot = requireShadow(cam, `${mode} camera`);
        assertTextContrast(
          camRoot.querySelector("h2.kc-card-title"),
          cardBg,
          `${mode} camera title`,
        );
        assertIconContrast(
          camRoot.querySelector(".kc-card-header .kc-icon-badge ha-icon"),
          cardBg,
          `${mode} camera header icon badge`,
        );
        assertTextContrast(
          camRoot.querySelector(".cam-meta-row"),
          cardBg,
          `${mode} camera meta row`,
        );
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
      } finally {
        mCam.cleanup();
      }

      // 2. Run card: run name, AKF replace error alert, tabs, warn KPI tile, AKF status bar fill, reset CTA
      const run = new KrautControlRunCard();
      run.setConfig({ growbox: "Flower Tent", show_header: true, language: "en" });
      const mRun = mountInWrapper(540, run);
      try {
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
        const runRoot = requireShadow(run, `${mode} run`);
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
        const akfTrack = queryRequired(runRoot, ".run-akf-track", `${mode} run`);
        const akfTrackBg = effectiveBackgroundColor(akfTrack, cardBg);
        assertFillContrast(
          runRoot.querySelector(".run-akf-fill"),
          akfTrackBg,
          `${mode} run AKF bar fill`,
        );
      } finally {
        mRun.cleanup();
      }
    },
  );

  it.each(THEME_CASES)(
    "verifies journal and settings cards in $mode HA theme",
    async ({ apply, mode }) => {
      const cardBg = apply();

      // 1. Journal card: tabs, active/inactive filter buttons, AI badge, tag chips, tonal add CTA
      const jr = new KrautControlJournalCard();
      jr.setConfig({ growbox: "Main Tent", language: "en" });
      const mJr = mountInWrapper(640, jr);
      try {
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
                title: "Canopy balance check",
                content: "Canopy VPD looks balanced.",
                ai_metadata: { source: "ai", ai_task_entity: "ai_task.local" },
              }),
            ],
          }),
        }).hass;
        await waitForShadow(jr, '[data-toggle-search="true"]');
        const jrRoot = requireShadow(jr, `${mode} journal`);
        assertTextContrast(
          jrRoot.querySelector(".jr-filter-btn:not(.is-active)"),
          cardBg,
          `${mode} journal inactive filter btn`,
        );
        queryRequired<HTMLButtonElement>(
          jrRoot,
          '[data-toggle-search="true"]',
          `${mode} journal`,
        ).click();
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
          jrRoot.querySelector(".jr-item-content"),
          cardBg,
          `${mode} journal entry content`,
        );
        assertTextContrast(
          jrRoot.querySelector(".jr-ai-badge"),
          cardBg,
          `${mode} journal AI badge`,
        );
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
      } finally {
        mJr.cleanup();
      }

      // 2. Settings card: active-limits banner & jump chip, expert toggle, row labels/badges, desktop rail
      const sh = new KrautControlSettingsCard();
      sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
      const mSh = mountInWrapper(840, sh);
      try {
        sh.hass = createMockHass({
          user: { is_admin: true },
          states: { "number.a11y_max_exhaust": { state: "80" } },
          payload: makeRichSettingsPayload(),
        }).hass;
        await waitForShadow(sh, '[data-jump-limit="max_exhaust_speed"]');
        const shRoot = requireShadow(sh, `${mode} settings`);
        queryRequired<HTMLButtonElement>(
          shRoot,
          "[data-expert-toggle]",
          `${mode} settings`,
        ).click();
        await waitForShadow(sh, "[data-expert-badge]");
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
        assertTextContrast(
          shRoot.querySelector(".sh-row-desc"),
          cardBg,
          `${mode} settings row desc`,
        );
        assertTextContrast(
          shRoot.querySelector("[data-active-limit-badge]"),
          cardBg,
          `${mode} settings limit badge`,
        );
        assertTextContrast(
          shRoot.querySelector("[data-default-caption]"),
          cardBg,
          `${mode} settings modified default caption`,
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
      } finally {
        mSh.cleanup();
      }

      // 3. Settings gradual lights-on shift & context bar contrast in Light and Dark themes
      const shShift = new KrautControlSettingsCard();
      shShift.setConfig({
        type: "custom:kraut-control-settings-card",
        scope: "all",
        language: "en",
      });
      const mShShift = mountInWrapper(840, shShift);
      try {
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
        const shShiftRoot = requireShadow(shShift, `${mode} settings shift`);
        queryRequired<HTMLButtonElement>(
          shShiftRoot,
          '[data-settings-shift-toggle="true"]',
          `${mode} settings shift`,
        ).click();
        await waitForShadow(shShift, '[data-settings-shift-panel="true"]');
        const stepIn = queryRequired<HTMLInputElement>(
          shShiftRoot,
          '[data-shift-step-minutes="true"]',
          `${mode} settings shift`,
        );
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
      } finally {
        mShShift.cleanup();
      }
    },
  );

  it.each(THEME_CASES)("verifies field guide tabs in $mode HA theme", async ({ apply, mode }) => {
    const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_contrast/");
    try {
      const cardBg = apply();

      const fg = new KrautControlFieldGuideCard();
      fg.setConfig(makeRichFieldGuideConfig("/__browser_fg_contrast"));
      const mFg = mountInWrapper(820, fg);
      try {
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
        const fgRoot = requireShadow(fg, `${mode} field_guide`);
        queryRequired<HTMLButtonElement>(
          fgRoot,
          '[data-zone="flowers"]',
          `${mode} field_guide`,
        ).click();
        await waitForShadow(fg, ".diag-live-chip");
        assertTextContrast(
          fgRoot.querySelector("h2.kc-card-title"),
          cardBg,
          `${mode} field_guide title`,
        );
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
        requireById(fgRoot, "tab-calculators", `${mode} field_guide`).click();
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
        requireById(fgRoot, "tab-targets", `${mode} field_guide`).click();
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
        requireById(fgRoot, "tab-setup", `${mode} field_guide`).click();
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
        requireById(fgRoot, "tab-chapters", `${mode} field_guide`).click();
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
      } finally {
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
      const mJr = mountInWrapper(760, jr);
      try {
        jr.hass = createMockHass({ payload: makeJournalPayload() }).hass;
        await waitForShadow(jr, '[data-toggle-search="true"]');
        const jrRoot = requireShadow(jr, "hover journal");
        const activeFilterBtn = queryRequired<HTMLButtonElement>(
          jrRoot,
          '[data-toggle-search="true"]',
          "hover journal",
        );
        const activeIconBtn = queryRequired<HTMLButtonElement>(
          jrRoot,
          '[data-toggle-edit-run="true"]',
          "hover journal",
        );
        const neutralIconBtn = queryRequired<HTMLButtonElement>(
          jrRoot,
          ".jr-sort-icon-btn",
          "hover journal",
        );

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
      } finally {
        mJr.cleanup();
      }

      // 2. Settings: .sh-link-btn.is-active, button.kc-chip.is-filter.is-active, button.kc-chip.is-warn
      const sh = new KrautControlSettingsCard();
      sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
      const mSh = mountInWrapper(840, sh);
      try {
        sh.hass = createMockHass({
          user: { is_admin: true },
          states: { "number.a11y_max_exhaust": { state: "80" } },
          payload: makeRichSettingsPayload(),
        }).hass;
        const shLinkBtn = await waitForShadow<HTMLButtonElement>(
          sh,
          '[data-portability-toggle="e_a11y_set"]',
        );
        const shRoot = requireShadow(sh, "hover settings");
        const shExpertChip = queryRequired<HTMLButtonElement>(
          shRoot,
          "[data-expert-toggle]",
          "hover settings",
        );
        const shWarnChip = queryRequired<HTMLButtonElement>(
          shRoot,
          ".sh-limit-jump",
          "hover settings",
        );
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
      } finally {
        mSh.cleanup();
      }

      // 3. Curing: button.kc-chip.is-warn preserves warn fill/border on hover
      const cur = new KrautControlCuringCard();
      cur.setConfig({ growbox: "Hover Dry", language: "en" });
      const mCur = mountInWrapper(480, cur);
      try {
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
      } finally {
        mCur.cleanup();
      }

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
        const stRoot = requireShadow(stHover, "hover status");
        const stWarnChip = queryRequired<HTMLButtonElement>(
          stRoot,
          "button.st-act-chip.tone-warn",
          "hover status",
        );
        const stIdleChip = queryRequired<HTMLButtonElement>(
          stRoot,
          "button.st-act-chip.tone-idle",
          "hover status",
        );
        // Hovering tone-error / tone-warn intensifies semantic tonal fill rather than flipping to primary blue
        const idleBgBefore = getComputedStyle(stIdleChip).backgroundColor;
        await userEvent.hover(stIdleChip);
        await nextFrame(stHover);
        expect(getComputedStyle(stIdleChip).backgroundColor).not.toBe(idleBgBefore);
        const errBgBefore = getComputedStyle(stErrChip).backgroundColor;
        await userEvent.hover(stErrChip);
        await nextFrame(stHover);
        // Error tonal fill stays red-dominant (R > B) and intensifies on hover, never clobbered to primary blue
        const errBgHover = parseCssColor(getComputedStyle(stErrChip).backgroundColor);
        expect(getComputedStyle(stErrChip).backgroundColor).not.toBe(errBgBefore);
        expect(errBgHover[0]).toBeGreaterThan(errBgHover[2]);
        const warnBgBefore = getComputedStyle(stWarnChip).backgroundColor;
        await userEvent.hover(stWarnChip);
        await nextFrame(stHover);
        const warnBgHover = parseCssColor(getComputedStyle(stWarnChip).backgroundColor);
        expect(getComputedStyle(stWarnChip).backgroundColor).not.toBe(warnBgBefore);
        expect(warnBgHover[0]).toBeGreaterThan(warnBgHover[2]);
        await userEvent.unhover(stWarnChip);
      } finally {
        mStHover.cleanup();
      }

      // 4. Climate chart: .kc-seg-btn.is-active vs inactive sibling on hover
      const cc = new KrautControlClimateChartCard();
      cc.setConfig({ growbox: "Hover Tent", default_metric: "vpd", default_range: "24h" });
      const mCc = mountInWrapper(560, cc);
      try {
        cc.hass = createMockHass({
          callWS: async (msg) =>
            msg.type === "kraut_control/climate_targets" ? makeClimateTargetsPayload() : {},
        }).hass;
        const activeSeg = await waitForShadow<HTMLButtonElement>(
          cc,
          ".cc-ranges .kc-seg-btn.is-active",
        );
        const ccRoot = requireShadow(cc, "hover chart");
        const inactiveSeg = queryRequired<HTMLButtonElement>(
          ccRoot,
          ".cc-ranges .kc-seg-btn:not(.is-active)",
          "hover chart",
        );
        const actSegBgBefore = getComputedStyle(activeSeg).backgroundColor;
        const inactSegBgBefore = getComputedStyle(inactiveSeg).backgroundColor;
        await userEvent.hover(activeSeg);
        await nextFrame(cc);
        expect(getComputedStyle(activeSeg).backgroundColor).toBe(actSegBgBefore);
        await userEvent.hover(inactiveSeg);
        await nextFrame(cc);
        expect(getComputedStyle(inactiveSeg).backgroundColor).not.toBe(inactSegBgBefore);
        await userEvent.unhover(inactiveSeg);
      } finally {
        mCc.cleanup();
      }

      // 5. Overview: toned button.kc-kpi-tile (.is-above_ceiling) vs neutral (.is-in_range) on hover
      const ov = new KrautControlOverviewCard();
      ov.setConfig({ growbox: "Hover Tent", navigation_path: "hover", language: "en" });
      const mOv = mountInWrapper(480, ov);
      try {
        ov.hass = createMockHass({ payload: makeOverviewPayload({ camera_entity_id: null }) }).hass;
        const tonedTile = await waitForShadow<HTMLButtonElement>(
          ov,
          "button.kc-kpi-tile.ov-kpi.is-above_ceiling",
        );
        const ovRoot = requireShadow(ov, "hover overview");
        const neutralTile = queryRequired<HTMLButtonElement>(
          ovRoot,
          "button.kc-kpi-tile.ov-kpi.is-in_range",
          "hover overview",
        );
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
        mOv.cleanup();
      }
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
      const mFg = mountInWrapper(680, fg);
      try {
        fg.hass = createMockHass().hass;
        const recLink = await waitForShadow<HTMLButtonElement>(fg, ".setup-rec-link");
        expect(recLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(26);
      } finally {
        mFg.cleanup();
      }

      // 2. Settings: .sh-limit-jump >= 28px
      const sh = new KrautControlSettingsCard();
      sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
      const mSh = mountInWrapper(680, sh);
      try {
        sh.hass = createMockHass({
          user: { is_admin: true },
          states: { "number.a11y_max_exhaust": { state: "80" } },
          payload: makeRichSettingsPayload(),
        }).hass;
        const limitJump = await waitForShadow<HTMLButtonElement>(sh, ".sh-limit-jump");
        expect(limitJump.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      } finally {
        mSh.cleanup();
      }

      // 3. Plain clickable button.kc-chip.is-compact >= 24px (vs static span.kc-chip.is-compact >= 22px)
      const probe = new KcChipProbeElement();
      const mProbe = mountInWrapper(320, probe);
      try {
        const compactBtn = await waitForShadow<HTMLButtonElement>(
          probe,
          '[data-probe="btn-compact"]',
        );
        const probeRoot = requireShadow(probe, "chip probe");
        const compactSpan = queryRequired<HTMLElement>(
          probeRoot,
          '[data-probe="span-compact"]',
          "chip probe",
        );
        expect(compactBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
        expect(compactSpan.getBoundingClientRect().height).toBeGreaterThanOrEqual(22);
        expect(compactSpan.getBoundingClientRect().height).toBeLessThan(24);
      } finally {
        mProbe.cleanup();
      }
    } finally {
      restoreFetch();
    }
  });

  it("keeps plain <kc-tooltip> open when hovering onto its bubble (WCAG 1.4.13), clears data-open on disconnect, and checks card tooltip clearance", async () => {
    for (const { apply, mode } of THEME_CASES) {
      const cardBg = apply();
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;top:140px;left:180px;";
      const tip = new KrautControlTooltip();
      tip.label = "VPD";
      tip.text = "Leaf VPD controls transpiration balance in real Chromium.";
      host.appendChild(tip);
      document.body.appendChild(host);
      try {
        await nextFrame(tip);
        const tipRoot = requireShadow(tip, `${mode} kc-tooltip`);
        const trigger = queryRequired<HTMLButtonElement>(
          tipRoot,
          "button.kc-tip-btn",
          `${mode} kc-tooltip`,
        );
        const bubble = queryRequired<HTMLElement>(tipRoot, "#kc-tip-bubble", `${mode} kc-tooltip`);

        // Hover trigger -> tooltip opens with AA contrast (settle @starting-style fade first)
        await userEvent.hover(trigger);
        await nextFrame(tip);
        expect(tip.hasAttribute("data-open")).toBe(true);
        expect(bubble.classList.contains("is-open")).toBe(true);
        for (const anim of bubble.getAnimations()) anim.finish();
        assertTextContrast(bubble, cardBg, `${mode} kc-tooltip bubble`);

        // Move pointer onto tooltip bubble -> must stay open (WCAG 1.4.13 Hoverable)
        await userEvent.hover(bubble);
        await nextFrame(tip);
        expect(tip.hasAttribute("data-open")).toBe(true);
        expect(bubble.classList.contains("is-open")).toBe(true);

        // Disconnect while open -> data-open removed cleanly
        tip.remove();
        expect(tip.hasAttribute("data-open")).toBe(false);
      } finally {
        host.remove();
      }
    }

    // Verify real-card tooltip clearance helper across representative tooltip-bearing cards
    applyHaTheme(false);
    const lc = new KrautControlLightCycleCard();
    lc.setConfig({ growbox: "Clearance Tent", show_header: false, language: "en" });
    const mLc = mountInWrapper(412, lc);
    try {
      lc.hass = createMockHass({
        payload: makeLightCyclePayload({
          quiet_hours_enabled: true,
          dark_period_light_leak_guard: true,
        }),
      }).hass;
      await waitForShadow(lc, "button.lc-legend-btn");
      assertTooltipClearance("light_cycle@412", lc.shadowRoot, 3);
    } finally {
      mLc.cleanup();
    }
  });

  it("enforces keyboard :focus-visible outline contrast (WCAG 2.1 SC 1.4.11) and prefers-reduced-motion transition suppression", async () => {
    const focusThemes = [
      { label: "Light", apply: () => applyHaTheme(false) },
      { label: "HA Core Light (#e5e5e5)", apply: () => applyHaCoreTheme(false) },
      { label: "Dark", apply: () => applyHaTheme(true) },
    ] as const;

    for (const theme of focusThemes) {
      const cardBg = theme.apply();
      const probe = new KcChipProbeElement();
      const mProbe = mountInWrapper(320, probe);
      try {
        const compactBtn = await waitForShadow<HTMLButtonElement>(
          probe,
          '[data-probe="btn-compact"]',
        );
        // Real keyboard Tab triggers genuine browser :focus-visible matching.
        await userEvent.tab();
        await nextFrame(probe);
        expect(
          compactBtn.matches(":focus-visible"),
          `${theme.label}: button must match :focus-visible`,
        ).toBe(true);
        const focusStyle = getComputedStyle(compactBtn);
        expect(focusStyle.outlineStyle, `${theme.label}: focus outline must be visible`).not.toBe(
          "none",
        );
        expect(Number.parseFloat(focusStyle.outlineWidth)).toBeGreaterThanOrEqual(2);
        assertColorContrast(
          focusStyle.outlineColor,
          cardBg,
          `${theme.label} :focus-visible outline`,
        );
      } finally {
        mProbe.cleanup();
      }
    }

    // Verify prefers-reduced-motion: reduce suppresses transitions on <kc-tooltip>
    applyHaTheme(false);
    await commands.setReducedMotion("reduce");
    const tip = new KrautControlTooltip();
    tip.label = "Reduced Motion";
    tip.text = "Tooltip transition suppression check.";
    const mTip = mountInWrapper(240, tip);
    try {
      await nextFrame(tip);
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
      const tipRoot = requireShadow(tip, "reduced-motion kc-tooltip");
      const btn = queryRequired<HTMLButtonElement>(tipRoot, ".kc-tip-btn", "reduced-motion");
      const bubble = queryRequired<HTMLElement>(tipRoot, "#kc-tip-bubble", "reduced-motion");
      expect(getComputedStyle(btn).transitionDuration).toBe("0s");
      expect(getComputedStyle(bubble).transitionDuration).toBe("0s");
    } finally {
      mTip.cleanup();
      await commands.setReducedMotion("no-preference");
    }
  });

  it.each(THEME_CASES)(
    "clears WCAG 2.1 AA contrast in $mode theme for enriched status-card telemetry and compact run-card",
    async ({ apply, mode }) => {
      const cardBg = apply();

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
            "sensor.a11y_tent_leaf_vpd": { state: "1.18" },
            "sensor.a11y_tent_canopy_temperature": { state: "24.8" },
            "sensor.a11y_tent_canopy_humidity": { state: "53.0" },
          },
          payload: makeStatusTelemetryPayload({
            quiet_hours_active: true,
            door_open: true,
            devices_nav: {
              total_count: 5,
              active_count: 3,
              paused_count: 1,
              fault_count: 1,
              path: "/kraut-control/a11y-devices",
            },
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
        const sRoot = requireShadow(statusCard, `${mode} status telemetry`);
        for (const sel of [
          '[data-telemetry="stability"] .st-metric-val',
          '[data-telemetry="stability"] .st-metric-sub',
          '[data-telemetry="co2"] .st-metric-val',
          '[data-telemetry="power"] .st-metric-val',
          '[data-telemetry="quiet-hours"]',
          '[data-telemetry="door-open"]',
          '[data-telemetry="lung-room"] .st-lung-name',
          '[data-telemetry="lung-room"] .st-lung-vals',
          ".st-climate-tile.kind-vpd .st-climate-lbl",
          ".st-climate-tile.kind-vpd .st-climate-val",
          ".st-climate-tile.kind-temp .st-climate-val",
          ".st-climate-tile.kind-rh .st-climate-val",
          '[data-telemetry="devices-nav"] .st-devices-nav-title',
          '[data-telemetry="devices-nav"] .st-devices-nav-meta',
          '[data-devices-fault="1"]',
          '[data-devices-paused="1"]',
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
          ".st-climate-tile.kind-vpd .st-climate-lbl ha-icon",
          ".st-climate-tile.kind-temp .st-climate-lbl ha-icon",
          ".st-climate-tile.kind-rh .st-climate-lbl ha-icon",
          ".st-lung-icon",
          ".st-lung-chevron",
          ".st-devices-nav-icon",
          ".st-devices-nav-chevron",
        ]) {
          assertIconContrast(sRoot.querySelector(iconSel), cardBg, `${mode} status ${iconSel}`);
        }
        const actuatorChips = Array.from(sRoot.querySelectorAll<HTMLElement>(".st-act-chip"));
        expect(actuatorChips, `${mode} status expected all 5 actuator chips`).toHaveLength(5);
        for (const chip of actuatorChips) {
          const tone = chip.dataset.actuatorTone ?? "unknown";
          assertTextContrast(
            chip.querySelector(".st-act-lbl"),
            cardBg,
            `${mode} status actuator label (${tone})`,
          );
          assertTextContrast(
            chip.querySelector(".st-act-val"),
            cardBg,
            `${mode} status actuator val (${tone})`,
          );
          const statusIcon = chip.querySelector("ha-icon");
          if (statusIcon) {
            assertIconContrast(statusIcon, cardBg, `${mode} status actuator icon (${tone})`);
          }
        }

        await waitForShadow(runCard, 'ha-card[data-run-compact="true"]');
        const rRoot = requireShadow(runCard, `${mode} compact run`);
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
    },
  );

  it.each(THEME_CASES)(
    "maintains WCAG 2.1 AA contrast over --kc-surface-recessed, zero-overflow/0px tooltip halo clearance, and actuators sensor grid alignment in $mode theme",
    async ({ apply, mode }) => {
      const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_wave2b");
      try {
        const cardBg = apply();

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
          lungChart.hass = createMockHass({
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
            callWS: async (msg) =>
              msg.type === "kraut_control/climate_targets"
                ? lungPayload
                : {
                    "sensor.basement_temp": [
                      { s: "20.4", lu: (nowMs - 7_200_000) / 1000 },
                      { s: "20.8", lu: (nowMs - 60_000) / 1000 },
                    ],
                  },
          }).hass;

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
          const cRoot = requireShadow(lungChart, `${mode} lung chart`);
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
          const lsRoot = requireShadow(lungStatus, `${mode} lung status`);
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
          const csRoot = requireShadow(cockpitStatus, `${mode} cockpit status`);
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
          const fgRoot = requireShadow(fg, `${mode} field guide`);
          assertTextContrast(
            fgRoot.querySelector(".ai-bubble.is-assistant"),
            cardBg,
            `${mode} field guide AI assistant bubble`,
          );
          const aiChip = queryRequired<HTMLElement>(
            fgRoot,
            ".ai-chip",
            `${mode} field guide AI prompt chip`,
          );
          assertTextContrast(aiChip, cardBg, `${mode} field guide AI prompt chip`);
          // Switch to Diagnostics tab and verify .diag-detail contrast
          requireById(fgRoot, "tab-diagnostics", `${mode} field guide`).click();
          const diagDetail = await waitForShadow<HTMLElement>(fg, ".diag-detail");
          assertTextContrast(diagDetail, cardBg, `${mode} field guide diagnostics detail`);

          // Verify Actuators CLIMATE SENSORS tonal tile alignment at 720px and zero-overflow at 360px
          await waitForShadow(ac, ".ac-sensor-row");
          const acRoot = requireShadow(ac, `${mode} actuators`);
          await nextFrame(ac);
          const acRow = queryRequired<HTMLElement>(acRoot, ".ac-row", `${mode} actuators`);
          const sensorList = queryRequired<HTMLElement>(
            acRoot,
            ".ac-sensor-list",
            `${mode} actuators`,
          );
          const sensorRow = queryRequired<HTMLElement>(
            acRoot,
            ".ac-sensor-row",
            `${mode} actuators`,
          );
          expect(getComputedStyle(sensorList).display).toBe("grid");
          expect(
            Math.abs(acRow.getBoundingClientRect().left - sensorRow.getBoundingClientRect().left),
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(acRow.getBoundingClientRect().right - sensorRow.getBoundingClientRect().right),
          ).toBeLessThanOrEqual(1);
          const actIcon = queryRequired<HTMLElement>(
            acRow,
            ".ac-icon-wrap",
            `${mode} actuators icon`,
          );
          const sensorIcon = queryRequired<HTMLElement>(
            sensorRow,
            ".ac-icon-wrap",
            `${mode} actuators sensor icon`,
          );
          expect(
            Math.abs(
              actIcon.getBoundingClientRect().left - sensorIcon.getBoundingClientRect().left,
            ),
          ).toBeLessThanOrEqual(1);
          const sensorVal = queryRequired<HTMLElement>(
            sensorRow,
            ".ac-sensor-val",
            `${mode} actuators`,
          );
          assertTextContrast(sensorVal, cardBg, `${mode} actuators sensor value`);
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
      } finally {
        restoreFetch();
      }
    },
  );
});

describe("Real HA Core Light (#e5e5e5) & Dark contrast, tooltip halos, and RTL 360px layouts", () => {
  it.each(CORE_THEME_CASES)(
    "enforces WCAG AA contrast on --kc-surface-recessed and --kc-surface-input controls in $mode",
    async ({ dark, mode }) => {
      const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_core_contrast/");
      try {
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
          const shRoot = requireShadow(sh, `${mode} settings`);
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
          const runRoot = requireShadow(run, `${mode} run`);
          for (const anim of runRoot.querySelector(".kc-confirm-bar")?.getAnimations() ?? []) {
            anim.finish();
          }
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
          const acRoot = requireShadow(ac, `${mode} actuators`);
          const monitorChip = queryRequired<HTMLElement>(
            acRoot,
            ".ac-placement-chip.is-monitor_only",
            `${mode} actuators`,
          );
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
          const camRoot = requireShadow(cam, `${mode} camera`);
          const fsBtn = queryRequired<HTMLElement>(
            camRoot,
            ".cam-fullscreen-btn",
            `${mode} camera`,
          );
          // Fullscreen button is positioned over sibling .cam-stage rather than inside it, so sample .cam-stage's real bg.
          const stageBg = effectiveBackgroundColor(
            queryRequired<HTMLElement>(camRoot, ".cam-stage", `${mode} camera`),
            cardBg,
          );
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
            stageBg,
            `${mode} camera .cam-fullscreen-btn icon`,
          );
          assertColorContrast(
            getComputedStyle(fsBtn).borderTopColor,
            stageBg,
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
          const addBtn = queryRequired<HTMLElement>(
            emptyRow,
            '[data-add-curing-container="true"]',
            `${mode} curing`,
          );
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
      } finally {
        restoreFetch();
      }
    },
  );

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

        const sRoot = requireShadow(statusCard, `status @ ${width}px`);
        assertZeroOverflow(sRoot.querySelector("ha-card"));
        const chipWrap = queryRequired<HTMLElement>(
          sRoot,
          "[data-limited-settings]",
          `status @ ${width}px`,
        );
        const chipBtn = queryRequired<HTMLElement>(chipWrap, "button", `status @ ${width}px`);
        const chipTip = queryRequired<HTMLElement>(chipWrap, "kc-tooltip", `status @ ${width}px`);
        expect(chipBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
        expect(
          rectsOverlap(tipHitbox(chipTip), chipBtn.getBoundingClientRect(), 0.5),
          `status @ ${width}px: [data-limited-settings] tooltip halo overlaps button`,
        ).toBe(false);

        const hintLink = queryRequired<HTMLElement>(
          sRoot,
          "[data-action-hint] .kc-ctx-hint-link",
          `status @ ${width}px`,
        );
        const hintTip = queryRequired<HTMLElement>(
          sRoot,
          "[data-action-hint] kc-tooltip",
          `status @ ${width}px`,
        );
        expect(hintLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
        expect(
          rectsOverlap(tipHitbox(hintTip), hintLink.getBoundingClientRect(), 0.5),
          `status @ ${width}px: .kc-ctx-hint-link tooltip halo overlaps link button`,
        ).toBe(false);
        assertTooltipClearance(`status ctx chips @ ${width}px`, sRoot, 2);

        const aRoot = requireShadow(actCard, `actuators @ ${width}px`);
        assertZeroOverflow(aRoot.querySelector("ha-card"));
        const limitWraps = Array.from(aRoot.querySelectorAll<HTMLElement>(".ac-limit-wrap"));
        expect(limitWraps.length).toBeGreaterThanOrEqual(2);
        for (const wrap of limitWraps) {
          const btn = queryRequired<HTMLElement>(wrap, "button", `actuators @ ${width}px`);
          const tip = queryRequired<HTMLElement>(wrap, "kc-tooltip", `actuators @ ${width}px`);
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
      lungChart.hass = createMockHass({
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
        callWS: async (msg) =>
          msg.type === "kraut_control/climate_targets"
            ? rtlLungPayload
            : {
                "sensor.rtl_room_temp": [
                  { s: "21.0", lu: (nowMs - 7_200_000) / 1000 },
                  { s: "21.4", lu: (nowMs - 60_000) / 1000 },
                ],
              },
      }).hass;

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
      const lsCard = queryRequired<HTMLElement>(
        requireShadow(lungStatus, "RTL lung status"),
        "ha-card",
        "RTL lung status",
      );
      expect(getComputedStyle(lsCard).direction).toBe("rtl");
      assertZeroOverflow(lsCard);

      // Verify Lung Room climate-chart-card RTL + long German multi-tent chip + 360px zero overflow
      const roomDiag = await waitForShadow<HTMLElement>(lungChart, '[data-room-diag="true"]');
      await nextFrame(lungChart);
      const lcCard = queryRequired<HTMLElement>(
        requireShadow(lungChart, "RTL lung chart"),
        "ha-card",
        "RTL lung chart",
      );
      expect(getComputedStyle(lcCard).direction).toBe("rtl");
      const diagText = (roomDiag.textContent || "").replace(/\s+/g, " ").trim();
      expect(diagText).toContain("Δ Wohnzimmer-Zelt Groß");
      expect(diagText).toContain("+1,2 g/m³");
      assertZeroOverflow(lcCard);
      assertTooltipClearance("RTL lung chart @ 360px", lungChart.shadowRoot, 2);

      // Verify Settings Hub RTL shift form, cancel confirm bar, & context return link @ 360px
      await waitForShadow(settingsCard, '[data-open-operational="growbox"]');
      const shRoot = requireShadow(settingsCard, "RTL settings");
      const shCard = queryRequired<HTMLElement>(shRoot, "ha-card", "RTL settings");
      expect(getComputedStyle(shCard).direction).toBe("rtl");
      assertZeroOverflow(shCard);

      queryRequired<HTMLButtonElement>(
        shRoot,
        '[data-settings-shift-toggle="true"]',
        "RTL settings",
      ).click();
      await waitForShadow(settingsCard, '[data-settings-shift-panel="true"]');
      await nextFrame(settingsCard);
      assertZeroOverflow(shCard);

      queryRequired<HTMLButtonElement>(
        shRoot,
        '[data-settings-cancel-shift="true"]',
        "RTL settings",
      ).click();
      await waitForShadow(settingsCard, '[data-shift-cancel-confirm-bar="true"]');
      await nextFrame(settingsCard);
      assertZeroOverflow(shCard);

      // Verify Run card dry-yield confirm bar in RTL @ 360px
      const finishCuringBtn = await waitForShadow<HTMLButtonElement>(
        runCard,
        '[data-lifecycle-action="finish_curing"]',
      );
      const runHaCard = queryRequired<HTMLElement>(
        requireShadow(runCard, "RTL run"),
        "ha-card",
        "RTL run",
      );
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

describe("KC_TOKENS IACVT sentinel, Porter-Duff nested tonal compositing & placeholder contrast", () => {
  it("resolves every --kc-* token without IACVT fallback and enforces WCAG AA contrast across Light (#f0f0f0), HA Core Light (#e5e5e5), and Dark (#282828)", async () => {
    const probe = document.createElement("kc-browser-token-probe");
    expect(probe).toBeInstanceOf(KcTokenProbeElement);
    if (!(probe instanceof KcTokenProbeElement)) return;
    const { cleanup } = mountInWrapper(360, probe);

    try {
      await nextFrame(probe);
      const probeRoot = requireShadow(probe, "KcTokenProbeElement");
      const probeCard = queryRequired<HTMLElement>(probeRoot, "ha-card", "KcTokenProbeElement");

      // 1. Standalone fallback resolution (zero HA root theme variables): confirm no token hits IACVT sentinel.
      const fallbackStyle = getComputedStyle(probe);
      for (const token of KC_ALL_COLOR_TOKENS) {
        expect(fallbackStyle.getPropertyValue(token).trim(), `fallback ${token}`).not.toBe("");
        resolveCssTokenRgba(probeRoot, token, "standalone fallback");
      }

      // 2. WCAG 2.1 SC 1.4.3 large-text threshold verification (>= 24px regular or >= 18.667px bold >= 700).
      const thresholdProbe = document.createElement("span");
      probeRoot.appendChild(thresholdProbe);
      try {
        thresholdProbe.style.cssText = "font-size:24px;font-weight:400;";
        expect(wcagTextMinContrast(getComputedStyle(thresholdProbe))).toBe(WCAG_LARGE_TEXT_RATIO);
        thresholdProbe.style.cssText = "font-size:18.7px;font-weight:700;";
        expect(wcagTextMinContrast(getComputedStyle(thresholdProbe))).toBe(WCAG_LARGE_TEXT_RATIO);
        thresholdProbe.style.cssText = "font-size:18.7px;font-weight:600;";
        expect(wcagTextMinContrast(getComputedStyle(thresholdProbe))).toBe(WCAG_NORMAL_TEXT_RATIO);
        thresholdProbe.style.cssText = "font-size:16px;font-weight:700;";
        expect(wcagTextMinContrast(getComputedStyle(thresholdProbe))).toBe(WCAG_NORMAL_TEXT_RATIO);
      } finally {
        thresholdProbe.remove();
      }

      // 3. Audit tokens, nested tonal surfaces, focus rings, borders, icon badges, chips, and alert rows across all HA themes.
      const tokenThemes = [
        ...HA_CONTRAST_THEMES,
        {
          dark: true,
          mode: "HA Core Dark (#282828 / #e5e5e5)",
          apply: () => applyHaCoreTheme(true),
        },
      ] as const;

      for (const { mode, apply } of tokenThemes) {
        const cardBg = apply();
        await nextFrame(probe);
        flushCssTransitions(probeRoot);

        // Confirm every --kc-* color token resolves cleanly without IACVT under each HA theme.
        for (const token of KC_ALL_COLOR_TOKENS) {
          resolveCssTokenRgba(probeRoot, token, `${mode} KC_TOKENS`);
        }

        const tonalBg = compositeOver(
          resolveCssTokenRgba(probeRoot, "--kc-surface-tonal", `${mode} KC_TOKENS`),
          cardBg,
        );
        const subtleBg = compositeOver(
          resolveCssTokenRgba(probeRoot, "--kc-surface-subtle", `${mode} KC_TOKENS`),
          cardBg,
        );
        const recessedBg = compositeOver(
          resolveCssTokenRgba(probeRoot, "--kc-surface-recessed", `${mode} KC_TOKENS`),
          cardBg,
        );
        expect(subtleBg, `${mode} --kc-surface-subtle aliases --kc-surface-tonal`).toEqual(tonalBg);

        // Text tokens >= 4.5:1 on card, tonal, recessed, and all 4 semantic tints.
        for (const textToken of KC_TEXT_TOKENS) {
          const rgba = resolveCssTokenRgba(probeRoot, textToken, `${mode} KC_TOKENS`);
          expect(
            contrastRatio(compositeOver(rgba, cardBg), cardBg),
            `${mode} ${textToken} vs card`,
          ).toBeGreaterThanOrEqual(WCAG_NORMAL_TEXT_RATIO);
          expect(
            contrastRatio(compositeOver(rgba, tonalBg), tonalBg),
            `${mode} ${textToken} vs tonal`,
          ).toBeGreaterThanOrEqual(WCAG_NORMAL_TEXT_RATIO);
          expect(
            contrastRatio(compositeOver(rgba, recessedBg), recessedBg),
            `${mode} ${textToken} vs recessed`,
          ).toBeGreaterThanOrEqual(WCAG_NORMAL_TEXT_RATIO);
          for (const tintToken of KC_TINT_TOKENS) {
            const tintBg = compositeOver(
              resolveCssTokenRgba(probeRoot, tintToken, `${mode} KC_TOKENS`),
              cardBg,
            );
            expect(
              contrastRatio(compositeOver(rgba, tintBg), tintBg),
              `${mode} ${textToken} vs ${tintToken}`,
            ).toBeGreaterThanOrEqual(WCAG_NORMAL_TEXT_RATIO);
          }
        }

        // Accent tokens >= 3.0:1 on card and tonal surfaces.
        for (const accentToken of KC_ACCENT_TOKENS) {
          const rgba = resolveCssTokenRgba(probeRoot, accentToken, `${mode} KC_TOKENS`);
          expect(
            contrastRatio(compositeOver(rgba, cardBg), cardBg),
            `${mode} ${accentToken} vs card`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
          expect(
            contrastRatio(compositeOver(rgba, tonalBg), tonalBg),
            `${mode} ${accentToken} vs tonal`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
        }

        // Primary filled CTA >= 4.5:1 with white ink AND >= 3.0:1 against card surface.
        const primaryFillRgb = compositeOver(
          resolveCssTokenRgba(probeRoot, "--kc-primary-fill", `${mode} KC_TOKENS`),
          cardBg,
        );
        expect(
          contrastRatio(WHITE_RGB, primaryFillRgb),
          `${mode} white text on --kc-primary-fill`,
        ).toBeGreaterThanOrEqual(WCAG_NORMAL_TEXT_RATIO);
        expect(
          contrastRatio(primaryFillRgb, cardBg),
          `${mode} --kc-primary-fill vs card`,
        ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);

        // Focus ring: solid >= 2px AND >= 3.0:1 against card & tonal surfaces.
        const focusProbe = document.createElement("button");
        focusProbe.style.outline = "var(--kc-focus-ring)";
        probeRoot.appendChild(focusProbe);
        try {
          const focusStyle = getComputedStyle(focusProbe);
          expect(focusStyle.outlineStyle, `${mode} --kc-focus-ring style`).toBe("solid");
          expect(
            Number.parseFloat(focusStyle.outlineWidth),
            `${mode} --kc-focus-ring width`,
          ).toBeGreaterThanOrEqual(2);
          const focusRgba = parseCssColor(focusStyle.outlineColor);
          expect(
            contrastRatio(compositeOver(focusRgba, cardBg), cardBg),
            `${mode} --kc-focus-ring vs card`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
          expect(
            contrastRatio(compositeOver(focusRgba, tonalBg), tonalBg),
            `${mode} --kc-focus-ring vs tonal`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
        } finally {
          focusProbe.remove();
        }

        // Border ramp: --kc-border-strong > --kc-divider, and --kc-control-border >= 3.0:1.
        const dividerProbe = document.createElement("div");
        dividerProbe.style.borderTop = "1px solid var(--kc-divider)";
        const strongProbe = document.createElement("div");
        strongProbe.style.borderTop = "1px solid var(--kc-border-strong)";
        const controlProbe = document.createElement("div");
        controlProbe.style.borderTop = "1px solid var(--kc-control-border)";
        probeRoot.append(dividerProbe, strongProbe, controlProbe);
        try {
          const dividerRgba = parseCssColor(getComputedStyle(dividerProbe).borderTopColor);
          const strongRgba = parseCssColor(getComputedStyle(strongProbe).borderTopColor);
          const controlRgba = parseCssColor(getComputedStyle(controlProbe).borderTopColor);
          expect(dividerRgba[3], `${mode} --kc-divider alpha`).toBeGreaterThan(0);
          expect(strongRgba[3], `${mode} --kc-border-strong alpha`).toBeGreaterThan(0);
          expect(controlRgba[3], `${mode} --kc-control-border alpha`).toBeGreaterThan(0);
          expect(
            contrastRatio(compositeOver(strongRgba, cardBg), cardBg),
            `${mode} --kc-border-strong > --kc-divider`,
          ).toBeGreaterThan(contrastRatio(compositeOver(dividerRgba, cardBg), cardBg));
          expect(
            contrastRatio(compositeOver(controlRgba, cardBg), cardBg),
            `${mode} --kc-control-border vs card`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
          expect(
            contrastRatio(compositeOver(controlRgba, tonalBg), tonalBg),
            `${mode} --kc-control-border vs tonal`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
        } finally {
          dividerProbe.remove();
          strongProbe.remove();
          controlProbe.remove();
        }

        // Porter-Duff compositing through nested semi-transparent tonal -> semantic tint surfaces.
        assertTextContrast(
          probeRoot.querySelector(".kc-nested-muted-text"),
          cardBg,
          `${mode} nested tonal+tint muted text`,
          undefined,
          probeCard,
        );
        assertTextContrast(
          probeRoot.querySelector(".kc-nested-primary-text"),
          cardBg,
          `${mode} nested tonal+tint primary ink`,
          undefined,
          probeCard,
        );

        // All 7 circular tinted .kc-icon-badge tones meet >= 3.0:1 icon contrast.
        for (const [tone] of KC_ICON_BADGE_TONES) {
          const badge = queryRequired(
            probeRoot,
            `.kc-icon-badge[data-badge-tone="${tone}"]`,
            `${mode} icon badge`,
          );
          expect(getComputedStyle(badge).borderRadius, `${mode} .kc-icon-badge (${tone})`).toBe(
            "50%",
          );
          const badgeIcon = queryRequired(badge, "ha-icon", `${mode} .kc-icon-badge (${tone})`);
          const badgeBg = renderedBackground(badge, cardBg, probeCard);
          const iconRgb = renderedForeground(badgeIcon, cardBg, probeCard);
          expect(
            contrastRatio(iconRgb, badgeBg),
            `${mode} .kc-icon-badge (${tone}) icon vs badge fill`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
        }

        // All 7 semantic .kc-chip tones meet >= 4.5:1 text & >= 3.0:1 icon contrast.
        for (const [tone] of KC_CHIP_TONES) {
          const chip = queryRequired(
            probeRoot,
            `.kc-chip[data-chip-tone="${tone}"]`,
            `${mode} chip`,
          );
          const chipBg = renderedBackground(chip, cardBg, probeCard);
          const chipLabel = queryRequired(
            chip,
            ".kc-chip-probe-label",
            `${mode} .kc-chip (${tone})`,
          );
          assertTextContrast(
            chipLabel,
            cardBg,
            `${mode} .kc-chip (${tone}) label`,
            undefined,
            probeCard,
          );
          const chipIcon = queryRequired(chip, "ha-icon", `${mode} .kc-chip (${tone})`);
          expect(
            contrastRatio(renderedForeground(chipIcon, cardBg, probeCard), chipBg),
            `${mode} .kc-chip (${tone}) icon vs chip fill`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
        }

        // All 3 .kc-alert-row severities: >= 3px start stripe >= 3.0:1 vs card & fill, icon >= 3.0:1, text >= 4.5:1.
        for (const [sev] of KC_ALERT_PROBE_ROWS) {
          const row = queryRequired(probeRoot, `.kc-alert-row.${sev}`, `${mode} alert row`);
          const rowStyle = getComputedStyle(row);
          expect(rowStyle.borderInlineStartStyle, `${mode} .kc-alert-row.${sev} border style`).toBe(
            "solid",
          );
          expect(
            Number.parseFloat(rowStyle.borderInlineStartWidth),
            `${mode} .kc-alert-row.${sev} border width`,
          ).toBeGreaterThanOrEqual(3);
          const rowBg = renderedBackground(row, cardBg, probeCard);
          const stripeRgb = renderedBorderColor(
            row,
            rowStyle.borderInlineStartColor,
            cardBg,
            probeCard,
          );
          expect(
            contrastRatio(stripeRgb, cardBg),
            `${mode} .kc-alert-row.${sev} stripe vs card`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
          expect(
            contrastRatio(stripeRgb, rowBg),
            `${mode} .kc-alert-row.${sev} stripe vs row fill`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
          const icon = queryRequired(row, ".kc-alert-row-icon", `${mode} .kc-alert-row.${sev}`);
          expect(
            contrastRatio(renderedForeground(icon, cardBg, probeCard), rowBg),
            `${mode} .kc-alert-row.${sev} icon`,
          ).toBeGreaterThanOrEqual(WCAG_NON_TEXT_RATIO);
          for (const part of ["title", "detail"] as const) {
            assertTextContrast(
              row.querySelector(`.kc-alert-row-${part}`),
              cardBg,
              `${mode} .kc-alert-row.${sev} ${part}`,
              undefined,
              probeCard,
            );
          }
        }
      }
    } finally {
      cleanup();
    }
  });

  it.each(THEME_CASES)(
    "enforces ::placeholder WCAG AA contrast and >= 12px font size across Journal, Settings, Field Guide, and Run inputs in $mode",
    async ({ apply, mode }) => {
      const restoreFetch = installFieldGuideLocaleFetchMock("/__browser_fg_placeholder/");
      try {
        const cardBg = apply();

        // 1. Journal search input, composer custom-tag input, and composer body textarea
        const jr = new KrautControlJournalCard();
        jr.setConfig({ growbox: "Placeholder Tent", language: "en" });
        const mJr = mountInWrapper(680, jr);
        try {
          jr.hass = createMockHass({ payload: makeJournalPayload() }).hass;
          const toggleSearch = await waitForShadow<HTMLButtonElement>(
            jr,
            '[data-toggle-search="true"]',
          );
          toggleSearch.click();
          const jrSearch = await waitForShadow<HTMLInputElement>(
            jr,
            '[data-journal-search="true"]',
          );
          assertPlaceholderContrast(jrSearch, cardBg, `${mode} journal search placeholder`);

          const jrRoot = requireShadow(jr, `${mode} journal`);
          queryRequired<HTMLButtonElement>(
            jrRoot,
            '[data-toggle-composer="true"]',
            `${mode} journal`,
          ).click();
          const moreTagsBtn = await waitForShadow<HTMLButtonElement>(
            jr,
            '[data-toggle-composer-more-tags="true"]',
          );
          moreTagsBtn.click();
          const jrCustomTag = await waitForShadow<HTMLInputElement>(
            jr,
            '[data-composer-custom-tag="true"]',
          );
          const jrTitle = queryRequired<HTMLInputElement>(
            jrRoot,
            "#jr-title-input",
            `${mode} journal`,
          );
          const jrContent = queryRequired<HTMLTextAreaElement>(
            jrRoot,
            "#jr-content-input",
            `${mode} journal`,
          );
          assertPlaceholderContrast(
            jrCustomTag,
            cardBg,
            `${mode} journal composer custom tag placeholder`,
          );
          assertPlaceholderContrast(jrTitle, cardBg, `${mode} journal composer title placeholder`);
          assertPlaceholderContrast(
            jrContent,
            cardBg,
            `${mode} journal composer content placeholder`,
          );
        } finally {
          mJr.cleanup();
        }

        // 2. Settings Hub search input & portability import textarea
        const sh = new KrautControlSettingsCard();
        sh.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
        const mSh = mountInWrapper(760, sh);
        try {
          sh.hass = createMockHass({
            user: { is_admin: true },
            states: { "number.a11y_max_exhaust": { state: "80" } },
            payload: makeRichSettingsPayload(),
          }).hass;
          const shSearch = await waitForShadow<HTMLInputElement>(sh, "[data-settings-search]");
          assertPlaceholderContrast(shSearch, cardBg, `${mode} settings search placeholder`);

          const shRoot = requireShadow(sh, `${mode} settings`);
          queryRequired<HTMLButtonElement>(
            shRoot,
            '[data-portability-toggle="e_a11y_set"]',
            `${mode} settings`,
          ).click();
          const shImport = await waitForShadow<HTMLTextAreaElement>(sh, "[data-import-textarea]");
          assertPlaceholderContrast(
            shImport,
            cardBg,
            `${mode} settings import textarea placeholder`,
          );
        } finally {
          mSh.cleanup();
        }

        // 3. Field Guide Diagnostics search input & AI Check textarea
        const fg = new KrautControlFieldGuideCard();
        fg.setConfig({
          ...makeRichFieldGuideConfig("/__browser_fg_placeholder"),
          tent_contexts: [
            {
              entry_id: "fg-ph",
              name: "Placeholder Tent",
              phase: "early_flower",
              ai_task_entity: "ai_task.local",
              entities: { status: "sensor.fg_ph_status" },
            },
          ],
        });
        const mFg = mountInWrapper(760, fg);
        try {
          fg.hass = createMockHass({
            states: { "sensor.fg_ph_status": { state: "optimal" } },
          }).hass;
          const diagSearch = await waitForShadow<HTMLInputElement>(fg, "#in-diag-search");
          assertPlaceholderContrast(
            diagSearch,
            cardBg,
            `${mode} field guide diagnostics search placeholder`,
          );

          const fgRoot = requireShadow(fg, `${mode} field guide`);
          requireById(fgRoot, "tab-ai_check", `${mode} field guide`).click();
          const aiTextarea = await waitForShadow<HTMLTextAreaElement>(fg, "#in-ai-focus");
          assertPlaceholderContrast(
            aiTextarea,
            cardBg,
            `${mode} field guide AI textarea placeholder`,
          );
        } finally {
          mFg.cleanup();
        }

        // 4. Run card dry-yield input
        const run = new KrautControlRunCard();
        run.setConfig({ growbox: "Placeholder Dry Tent", show_header: true, language: "en" });
        const mRun = mountInWrapper(480, run);
        try {
          run.hass = createMockHass({
            payload: makeRunPayload({
              phase: "drying",
              phase_label: "Drying (60/60)",
              harvest_readiness: null,
              entities: {
                status: "sensor.ph_dry_status",
                growth_phase: "select.ph_dry_phase",
              },
            }),
          }).hass;
          const finishBtn = await waitForShadow<HTMLButtonElement>(
            run,
            '[data-lifecycle-action="finish_curing"]',
          );
          finishBtn.click();
          const yieldInput = await waitForShadow<HTMLInputElement>(run, "#run-dry-yield-input");
          for (const anim of run.shadowRoot?.querySelector(".kc-confirm-bar")?.getAnimations() ??
            []) {
            anim.finish();
          }
          assertPlaceholderContrast(yieldInput, cardBg, `${mode} run dry-yield input placeholder`);
        } finally {
          mRun.cleanup();
        }
      } finally {
        restoreFetch();
      }
    },
  );

  it.each(THEME_CASES)(
    "verifies activity history card text, controls, banners, and static P0-P4 chips in $mode HA theme",
    async ({ apply, mode }) => {
      const cardBg = apply();
      const ah = new KrautControlActivityCard();
      ah.setConfig({
        scope: "growbox",
        growbox: "Flower Tent 1",
        include_linked_lung_room: true,
        default_range: "24h",
        show_header: true,
        language: "en",
      });
      const mAh = mountInWrapper(540, ah);
      try {
        ah.hass = createMockHass({
          payload: makeActivityHistoryPayload({
            include_linked_lung_room: true,
            recorder_unavailable: true,
            truncated: true,
            items: [
              makeActivityEventItem({
                id: "c-p0",
                timestamp_utc: "2026-06-15T11:55:00+00:00",
                category: "safety",
                kind: "safety",
                priority: "P0",
                message: "Thermal emergency cutoff triggered",
                marker_tone: "critical",
              }),
              makeActivityEventItem({
                id: "c-p1",
                timestamp_utc: "2026-06-15T11:40:00+00:00",
                category: "safety",
                kind: "safety",
                priority: "P1",
                message: "Mold ceiling purge activated",
                marker_tone: "warning",
              }),
              makeActivityEventItem({
                id: "c-p2",
                timestamp_utc: "2026-06-15T11:10:00+00:00",
                category: "irrigation",
                kind: "actuator",
                priority: "P2",
                message: "Coco Drip Zone pulsed for 12 s",
              }),
              makeActivityEventItem({
                id: "c-p3",
                timestamp_utc: "2026-06-14T20:15:00+00:00",
                category: "climate",
                kind: "actuator",
                priority: "P3",
                message: "Exhaust fan stepped down to 40%",
              }),
              makeActivityEventItem({
                id: "c-p4",
                timestamp_utc: "2026-06-14T09:00:00+00:00",
                zone_kind: "lung_room",
                zone_id: "room_grow",
                zone_name: "Grow Room",
                category: "manual_lifecycle",
                kind: "phase_change",
                priority: "P4",
                message: "Lung Room paused while window open",
                manual: true,
              }),
            ],
          }),
        }).hass;
        await waitForShadow(ah, ".ah-prio.prio-p4");
        const ahRoot = requireShadow(ah, `${mode} activity card`);

        assertTextContrast(
          ahRoot.querySelector(".kc-card-title"),
          cardBg,
          `${mode} activity title`,
        );
        assertTextContrast(ahRoot.querySelector(".kc-badge"), cardBg, `${mode} activity subtitle`);
        for (const btn of ahRoot.querySelectorAll(".kc-seg-btn")) {
          assertTextContrast(btn, cardBg, `${mode} activity range btn`);
        }
        const zoneSelect = queryRequired<HTMLSelectElement>(
          ahRoot,
          "select.ah-zone-select",
          `${mode} activity`,
        );
        assertTextContrast(zoneSelect, cardBg, `${mode} activity zone select`);
        for (const chip of ahRoot.querySelectorAll(".ah-filter-chip")) {
          assertTextContrast(chip, cardBg, `${mode} activity filter chip`);
        }
        for (const banner of ahRoot.querySelectorAll(".ah-banner")) {
          assertTextContrast(banner, cardBg, `${mode} activity banner`);
          assertIconContrast(
            banner.querySelector("ha-icon"),
            cardBg,
            `${mode} activity banner icon`,
          );
        }
        for (const heading of ahRoot.querySelectorAll(".ah-day-heading")) {
          assertTextContrast(heading, cardBg, `${mode} activity day heading`);
        }
        for (const timeEl of ahRoot.querySelectorAll(".ah-time")) {
          assertTextContrast(timeEl, cardBg, `${mode} activity timestamp`);
        }
        for (const msgEl of ahRoot.querySelectorAll(".ah-msg")) {
          assertTextContrast(msgEl, cardBg, `${mode} activity message`);
        }
        for (const zoneTag of ahRoot.querySelectorAll(".ah-zone-tag")) {
          assertTextContrast(zoneTag, cardBg, `${mode} activity zone tag`);
        }
        for (const prioEl of ahRoot.querySelectorAll(".ah-prio")) {
          assertTextContrast(prioEl, cardBg, `${mode} activity static priority chip`);
        }
        for (const iconWrap of ahRoot.querySelectorAll(".ah-icon")) {
          assertIconContrast(
            iconWrap.querySelector("ha-icon"),
            cardBg,
            `${mode} activity row icon`,
          );
        }
        assertZeroOverflow(
          requireShadow(ah, `${mode} activity`).querySelector("ha-card") as HTMLElement,
        );
      } finally {
        mAh.cleanup();
      }
    },
  );
});
