/**
 * Alerts, status/countdown row, live chips, legend, loading skeleton, and
 * lights-on shift banner renderers for `custom:kraut-control-light-cycle-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { LightCycleI18nKey } from "../../generated/i18n/light_cycle.ts";
import { formatDashSep, formatDuration } from "../../shared/format.ts";
import { cleanString } from "../../shared/guards.ts";
import type {
  LightCycleMode,
  LightCyclePayload,
  LightsOnShiftPayload,
  TransitionAction,
} from "../../types.ts";
import { renderCardHeader } from "../chrome.ts";
import { renderDismissibleAlert } from "../shared.ts";
import {
  formatCountdownMinutes,
  formatHHMM,
  formatRampDuration,
  formatRampWindows,
  type LightCycleAlert,
  type LightCycleGeometry,
  type LightLiveReadout,
  type TimelineSegment,
} from "./geometry.ts";

export type LightCycleTranslate = (
  key: LightCycleI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface RenderLightCycleStatusRowContext {
  data: LightCyclePayload;
  mode: LightCycleMode;
  ratio: string;
  remainMin: number | null;
  lang: string;
  isDayPhase: boolean;
  isProtectedDark: boolean;
  lbl: LightCycleTranslate;
}

export interface RenderLightCycleLiveRowContext {
  data: LightCyclePayload;
  lightReadout: LightLiveReadout | null;
  geneticsLabel: string | null;
  geneticsType: string;
  isAutoflower: boolean;
  showArmedGuardChip: boolean;
  lbl: LightCycleTranslate;
  onOpenMoreInfo: (entityId: string) => void;
}

export interface RenderLightCycleLegendContext {
  data: LightCyclePayload;
  geom: LightCycleGeometry;
  mode: LightCycleMode;
  lang: string;
  lbl: LightCycleTranslate;
  onOpenMoreInfo: (entityId: string) => void;
}

export interface RenderLightCycleShiftBannerContext {
  shift: LightsOnShiftPayload;
  hasTarget: boolean;
  cancellingShift: boolean;
  shiftError: string | null;
  lbl: LightCycleTranslate;
  onCancelShift: () => void;
  onDismissError: () => void;
}

function _segmentsTotalMinutes(segments: readonly TimelineSegment[]): number {
  return segments.reduce((acc, seg) => acc + Math.max(0, seg.endMin - seg.startMin), 0);
}

/** Resolve next photoperiod transition direction, inferring from `is_lights_on` when omitted. */
export function resolveNextTransitionAction(data: LightCyclePayload): TransitionAction {
  if (data.next_transition_action === "off" || data.next_transition_action === "on") {
    return data.next_transition_action;
  }
  return data.is_lights_on ? "off" : "on";
}

/** Render the polite live-region alert stack above the light-cycle status row. */
export function renderLightCycleAlerts(alerts: readonly LightCycleAlert[]): TemplateResult {
  const hasAlerts = alerts.length > 0;
  return html`
    <div
      class="kc-live-region ${hasAlerts ? "" : "is-empty"}"
      role="status"
      aria-live="polite"
    >
      ${
        hasAlerts
          ? html`
            <div class="kc-alerts">
              ${alerts.map(
                (alert) => html`
                  <div
                    class="kc-alert-banner is-${alert.severity}"
                    data-alert-id=${alert.id}
                  >
                    <ha-icon icon=${alert.icon} aria-hidden="true"></ha-icon>
                    <span>${alert.text}</span>
                  </div>
                `,
              )}
            </div>
          `
          : nothing
      }
    </div>
  `;
}

/** Render the loading skeleton sized to match the loaded light-cycle card height. */
export function renderLightCycleLoadingSkeleton(
  showHeader: boolean,
  lbl: LightCycleTranslate,
): TemplateResult {
  return html`
    <ha-card>
      ${
        showHeader
          ? renderCardHeader({
              icon: "mdi:sun-clock-outline",
              badgeTone: "warn",
              title: lbl("heading"),
            })
          : nothing
      }
      <div class="kc-skeleton" aria-busy="true" aria-label=${lbl("loading")}>
        <div class="kc-skel-row">
          <span class="kc-skel-box" style="width:42%"></span>
          <span class="kc-skel-box" style="width:30%"></span>
        </div>
        <div class="lc-skel-chips">
          <span class="kc-skel-box lc-skel-chip" style="width:34%"></span>
          <span class="kc-skel-box lc-skel-chip" style="width:30%"></span>
        </div>
        <div class="kc-skel-box lc-skel-track"></div>
        <div class="kc-skel-box lc-skel-bar"></div>
        <div class="kc-skel-box" style="width:100%;height:14px"></div>
        <div class="kc-skel-row">
          <span class="kc-skel-box" style="width:34%"></span>
          <span class="kc-skel-box" style="width:38%"></span>
        </div>
      </div>
    </ha-card>
  `;
}

/** Render the primary photoperiod phase pill and next-transition countdown row. */
export function renderLightCycleStatusRow(ctx: RenderLightCycleStatusRowContext): TemplateResult {
  const { data: d, mode, ratio, remainMin, lang, isDayPhase, isProtectedDark, lbl } = ctx;
  let statusIcon: string;
  let statusText: string;
  let countdownHtml: TemplateResult | typeof nothing = nothing;

  if (mode === "continuous_dark") {
    statusIcon = "mdi:weather-night";
    statusText = lbl("continuous_dark");
    countdownHtml = html`<span class="lc-countdown">${lbl("no_scheduled_switch")}</span>`;
  } else if (mode === "continuous_light") {
    statusIcon = "mdi:white-balance-sunny";
    statusText = lbl("continuous_light");
    countdownHtml = html`<span class="lc-countdown">${lbl("no_scheduled_switch")}</span>`;
  } else {
    statusIcon = isDayPhase
      ? "mdi:white-balance-sunny"
      : isProtectedDark
        ? "mdi:shield-lock-outline"
        : "mdi:weather-night";
    const periodLabel = isDayPhase
      ? lbl("day_period")
      : isProtectedDark
        ? lbl("dark_period_protected")
        : lbl("dark_period");
    statusText = `${periodLabel} (${ratio})`;

    const nextAction = resolveNextTransitionAction(d);
    const switchTime =
      cleanString(d.next_transition_local) ||
      cleanString(nextAction === "off" ? d.lights_off_time : d.lights_on_time);
    if (switchTime) {
      const actionText =
        nextAction === "off"
          ? lbl("lights_off_at", { time: switchTime })
          : lbl("lights_on_at", { time: switchTime });
      const dur =
        remainMin !== null
          ? formatCountdownMinutes(remainMin, lbl("less_than_minute"), lang)
          : null;
      const durText = dur && dur !== "—" ? lbl("in_duration", { duration: dur }) : "";
      countdownHtml = html`
        <span class="lc-countdown">
          <strong>${actionText}</strong>${durText ? ` (${durText})` : ""}
        </span>
      `;
    }
  }

  return html`
    <div class="lc-status-row">
      <span class="lc-phase-pill ${isDayPhase ? "is-day" : "is-dark"}">
        <ha-icon icon=${statusIcon} aria-hidden="true"></ha-icon>
        <span>${statusText}</span>
        ${
          isProtectedDark
            ? html`
              <kc-tooltip
                label=${lbl("flowering_guard")}
                text=${lbl("flowering_guard_tooltip")}
              ></kc-tooltip>
            `
            : nothing
        }
      </span>
      ${countdownHtml}
    </div>
  `;
}

function _renderGeneticsBadge(
  geneticsLabel: string,
  isAutoflower: boolean,
  geneticsType: string,
): TemplateResult {
  return html`
    <span
      class="kc-chip lc-chip is-genetics ${isAutoflower ? "is-auto" : ""}"
      data-genetics-badge="true"
      data-genetics-type=${geneticsType}
    >
      <ha-icon
        icon=${isAutoflower ? "mdi:sprout" : "mdi:sun-clock-outline"}
        aria-hidden="true"
      ></ha-icon>
      <span>${geneticsLabel}</span>
    </span>
  `;
}

function _renderLampChip(
  lightReadout: LightLiveReadout,
  growLightEntityId: string,
  lbl: LightCycleTranslate,
  onOpenMoreInfo: (entityId: string) => void,
): TemplateResult {
  const lampToneCls = lightReadout.isMismatch
    ? lightReadout.mismatchSeverity === "danger"
      ? "is-error is-danger"
      : "is-warn"
    : lightReadout.isOn
      ? "is-on"
      : "";
  const lampIcon = lightReadout.isUnavailable
    ? "mdi:lightbulb-off-outline"
    : lightReadout.isMismatch
      ? "mdi:lightbulb-alert-outline"
      : lightReadout.isOn
        ? "mdi:lightbulb-on-outline"
        : "mdi:lightbulb-outline";
  const lampText = `${lbl("lamp_label")}: ${lightReadout.text}`;
  if (growLightEntityId) {
    return html`
      <button
        type="button"
        class="kc-chip lc-chip is-lamp ${lampToneCls}"
        title=${lbl("open_details")}
        @click=${() => onOpenMoreInfo(growLightEntityId)}
      >
        <ha-icon icon=${lampIcon} aria-hidden="true"></ha-icon>
        <span>${lampText}</span>
        <ha-icon
          class="kc-drill-icon"
          icon="mdi:open-in-new"
          aria-hidden="true"
        ></ha-icon>
      </button>
    `;
  }
  return html`
    <span class="kc-chip lc-chip is-lamp ${lampToneCls}">
      <ha-icon icon=${lampIcon} aria-hidden="true"></ha-icon>
      <span>${lampText}</span>
    </span>
  `;
}

/** Render the inline live lamp, genetics, and flowering-guard chips row above the 24h bar. */
export function renderLightCycleLiveRow(
  ctx: RenderLightCycleLiveRowContext,
): TemplateResult | typeof nothing {
  const {
    data: d,
    lightReadout,
    geneticsLabel,
    geneticsType,
    isAutoflower,
    showArmedGuardChip,
    lbl,
    onOpenMoreInfo,
  } = ctx;
  if (!lightReadout && !geneticsLabel && !showArmedGuardChip) {
    return nothing;
  }
  const growLightEntityId = cleanString(d.grow_light_entity_id);
  return html`
    <div class="lc-live-row">
      ${
        lightReadout
          ? _renderLampChip(lightReadout, growLightEntityId, lbl, onOpenMoreInfo)
          : nothing
      }
      ${geneticsLabel ? _renderGeneticsBadge(geneticsLabel, isAutoflower, geneticsType) : nothing}
      ${
        showArmedGuardChip
          ? html`
            <span class="kc-chip has-tip lc-chip is-guard">
              <ha-icon icon="mdi:shield-lock-outline" aria-hidden="true"></ha-icon>
              <span>${lbl("flowering_guard")}</span>
              <kc-tooltip
                label=${lbl("flowering_guard")}
                text=${lbl("flowering_guard_tooltip")}
              ></kc-tooltip>
            </span>
          `
          : nothing
      }
    </div>
  `;
}

function _renderQuietHoursItem(
  d: LightCyclePayload,
  lbl: LightCycleTranslate,
  onOpenMoreInfo: (entityId: string) => void,
): TemplateResult {
  const quietStart =
    cleanString(d.quiet_hours_start) || formatHHMM(d.quiet_hours_start_minutes ?? 22 * 60);
  const quietEnd =
    cleanString(d.quiet_hours_end) || formatHHMM(d.quiet_hours_end_minutes ?? 7 * 60);
  const windowStatus = d.quiet_hours_active_now
    ? lbl("quiet_hours_active_until", { time: quietEnd })
    : lbl("quiet_hours_next_at", { time: quietStart });
  const quietText = `${lbl("quiet_hours_label")}: ${quietStart}–${quietEnd} (${windowStatus})`;
  const quietEntityId = cleanString(d.quiet_hours_entity_id);
  return html`
    <span class="lc-legend-item">
      ${
        quietEntityId
          ? html`
            <button
              type="button"
              class="lc-legend-btn"
              title=${lbl("open_details")}
              @click=${() => onOpenMoreInfo(quietEntityId)}
            >
              <span class="lc-dot is-quiet" aria-hidden="true"></span>
              <span>${quietText}</span>
              <ha-icon
                class="kc-drill-icon"
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>
            </button>
          `
          : html`
            <span class="lc-dot is-quiet" aria-hidden="true"></span>
            <span>${quietText}</span>
          `
      }
      <kc-tooltip
        label=${lbl("quiet_hours_label")}
        text=${lbl("quiet_hours_tooltip")}
      ></kc-tooltip>
    </span>
  `;
}

/** Render the compact timeline legend for lit times, sunrise/sunset ramps, purge, and quiet hours. */
export function renderLightCycleLegend(
  ctx: RenderLightCycleLegendContext,
): TemplateResult | typeof nothing {
  const { data: d, geom, mode, lang, lbl, onOpenMoreInfo } = ctx;
  // Derive ramp, purge, and quiet visibility from computed geometry so the legend
  // never advertises overlays omitted on 0/24, 24/0, non-dimmable, or invalid payloads.
  const sunriseMin = Math.round(_segmentsTotalMinutes(geom.sunriseSegments));
  const sunsetMin = Math.round(_segmentsTotalMinutes(geom.sunsetSegments));
  const hasRamps = sunriseMin > 0 || sunsetMin > 0;
  const purgeMin = Math.round(_segmentsTotalMinutes(geom.purgeSegments));
  const hasPurge = purgeMin > 0;
  const onTime = cleanString(d.lights_on_time);
  const offTime = cleanString(d.lights_off_time);
  const hasTimes = mode === "normal" && geom.litSegments.length > 0 && Boolean(onTime && offTime);
  const hasQuiet = geom.quietSegments.length > 0;
  if (!hasTimes && !hasRamps && !hasPurge && !hasQuiet) {
    return nothing;
  }
  return html`
    <div class="lc-legend">
      ${
        hasTimes
          ? html`
            <span class="lc-legend-item">
              <span class="lc-dot is-lit" aria-hidden="true"></span>
              <span>${onTime}–${offTime}</span>
            </span>
          `
          : nothing
      }
      ${
        hasRamps
          ? html`
            <span class="lc-legend-item">
              <span class="lc-dot is-ramp" aria-hidden="true"></span>
              <span>${lbl("ramp_label")}: ${formatRampDuration(sunriseMin, sunsetMin, lang)}</span>
              <kc-tooltip
                label=${lbl("ramp_label")}
                text=${[formatRampWindows(geom), lbl("ramp_tooltip")]
                  .filter(Boolean)
                  .join(formatDashSep(lang))}
              ></kc-tooltip>
            </span>
          `
          : nothing
      }
      ${
        hasPurge
          ? html`
            <span class="lc-legend-item ${d.in_pre_dark_purge ? "is-active-purge" : ""}">
              <span class="lc-dot is-purge" aria-hidden="true"></span>
              <span>${lbl("purge_label")}: ${formatDuration(purgeMin * 60, lang, { style: "spaced" })}</span>
              <kc-tooltip
                label=${lbl("purge_label")}
                text=${lbl("purge_tooltip")}
              ></kc-tooltip>
            </span>
          `
          : nothing
      }
      ${hasQuiet ? _renderQuietHoursItem(d, lbl, onOpenMoreInfo) : nothing}
    </div>
  `;
}

/** Render the gradual lights-on shift progress banner and optional dismissible cancel error. */
export function renderLightCycleShiftBanner(
  ctx: RenderLightCycleShiftBannerContext,
): TemplateResult {
  const { shift, hasTarget, cancellingShift, shiftError, lbl, onCancelShift, onDismissError } = ctx;
  return html`
    <div class="kc-alert is-info lc-shift-banner" role="status" data-lights-on-shift="true">
      <span class="kc-alert-body lc-shift-body">
        <ha-icon icon="mdi:sun-clock-outline" aria-hidden="true"></ha-icon>
        <span>
          ${lbl("shift_banner", {
            current: shift.current_time,
            target: shift.target_time,
            done: shift.completed_steps,
            total: shift.total_steps,
            step: shift.max_minutes_per_day,
          })}
        </span>
      </span>
      ${
        hasTarget
          ? html`
            <button
              type="button"
              class="kc-btn-secondary lc-shift-cancel-btn"
              data-cancel-shift="true"
              ?disabled=${cancellingShift}
              @click=${onCancelShift}
            >
              <span>${cancellingShift ? lbl("shift_cancelling") : lbl("shift_cancel_btn")}</span>
            </button>
          `
          : nothing
      }
    </div>
    ${
      shiftError
        ? renderDismissibleAlert({
            message: shiftError,
            dismissLabel: lbl("dismiss_btn"),
            onDismiss: onDismissError,
            extraClass: "lc-shift-error",
          })
        : nothing
    }
  `;
}
