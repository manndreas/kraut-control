/**
 * Pure Lit template renderers for `custom:kraut-control-irrigation-card`:
 * - Inline confirmation bars (`water_now` & `reset_lockout`)
 * - Shared VWC horizontal target-band bullet gauge
 * - Clickable reservoir telemetry chips (EC, pH, water temperature)
 * - Complete per-zone row layout
 */

import { html, nothing, type TemplateResult } from "lit";

import { type BulletGaugeZone, renderBulletGauge } from "../../components/bullet_gauge.ts";
import type { IrrigationCardI18nKey } from "../../generated/i18n/irrigation_card.ts";
import { formatCompactDecimal, formatDashSep, formatPercent } from "../../shared/format.ts";
import type {
  IrrigationMetricReading,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
} from "../../types.ts";
import { renderDismissibleAlert } from "../shared.ts";
import {
  activeZoneDeadlineIso,
  computeVwcGauge,
  dailyBudgetTone,
  effectivePulseSeconds,
  formatDecimal,
  formatIntervalRemaining,
  formatLockoutReason,
  formatRelativePast,
  formatRemainingCountdown,
  formatSecondsShort,
  nextIntervalTargetIso,
  waterNowDisabledReason,
  zoneStatusIcon,
  zoneStatusTone,
} from "./helpers.ts";

export type IrrigationConfirmAction = "water_now" | "reset_lockout";

export type IrrigationTranslateFn = (
  key: IrrigationCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface IrrigationZoneRenderContext {
  data: IrrigationOverviewPayload;
  lang: string;
  labels: Readonly<Record<IrrigationCardI18nKey, string>>;
  serverNowMs: number;
  busyAction: IrrigationConfirmAction | undefined;
  isConfirmingWater: boolean;
  isConfirmingReset: boolean;
  zoneActionError: string | null;
  t: IrrigationTranslateFn;
  onOpenMoreInfo: (entityId: string) => void;
  onOpenConfirm: (zoneId: string, action: IrrigationConfirmAction) => void;
  onCancelConfirm: () => void;
  onExecuteConfirm: (zone: IrrigationZonePayload, action: IrrigationConfirmAction) => void;
  onDismissError: (zoneId: string) => void;
}

const _VWC_PILL_META: Readonly<
  Record<
    "in_band" | "dry" | "wet" | "unavailable",
    { labelKey: IrrigationCardI18nKey; icon: string; chipTone: string }
  >
> = {
  in_band: { labelKey: "vwc_in_band", icon: "mdi:check-circle", chipTone: "is-ok" },
  dry: { labelKey: "vwc_dry", icon: "mdi:arrow-down-bold-circle", chipTone: "is-warn" },
  wet: { labelKey: "vwc_wet", icon: "mdi:arrow-up-bold-circle", chipTone: "is-info" },
  unavailable: {
    labelKey: "vwc_unavailable",
    icon: "mdi:minus-circle-outline",
    chipTone: "is-muted",
  },
};

function _renderConfirmBar(opts: {
  zoneId: string;
  kind: IrrigationConfirmAction;
  textId: string;
  text: string;
  icon: string;
  cancelLabel: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}): TemplateResult {
  const isReset = opts.kind === "reset_lockout";
  return html`
    <div
      class="kc-confirm-bar ${isReset ? "is-warn" : ""}"
      role="region"
      aria-labelledby=${opts.textId}
      data-confirm-water=${isReset ? nothing : opts.zoneId}
      data-confirm-reset=${isReset ? opts.zoneId : nothing}
    >
      <span class="kc-confirm-text">
        <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
        <span id=${opts.textId}>${opts.text}</span>
      </span>
      <span class="kc-confirm-actions irr-confirm-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          data-confirm-cancel
          ?disabled=${opts.busy}
          @click=${opts.onCancel}
        >
          ${opts.cancelLabel}
        </button>
        <button
          type="button"
          class=${isReset ? "kc-btn-secondary is-danger" : "kc-btn-tonal"}
          data-confirm-water-yes=${isReset ? nothing : opts.zoneId}
          data-confirm-reset-yes=${isReset ? opts.zoneId : nothing}
          ?disabled=${opts.busy}
          @click=${opts.onConfirm}
        >
          ${opts.confirmLabel}
        </button>
      </span>
    </div>
  `;
}

function _renderVwcGauge(
  zone: IrrigationZonePayload,
  ctx: IrrigationZoneRenderContext,
): TemplateResult | typeof nothing {
  if (!zone.has_vwc_sensor) return nothing;
  const { lang, t, onOpenMoreInfo } = ctx;
  const gauge = computeVwcGauge(zone.vwc_pct, zone.target_vwc_band, zone.vwc_unavailable);
  if (!gauge) return nothing;

  const liveText =
    zone.vwc_unavailable || zone.vwc_pct === null ? "—" : formatPercent(zone.vwc_pct, 1, lang);
  const lowStr = formatCompactDecimal(gauge.targetLow, 1, lang);
  const highStr = formatCompactDecimal(gauge.targetHigh, 1, lang);
  const isCustomBand = Boolean(zone.custom_vwc_override);
  const targetText = t(isCustomBand ? "vwc_target_custom" : "vwc_target", {
    low: lowStr,
    high: highStr,
  });

  const pillKey = gauge.status === "none" ? "unavailable" : gauge.status;
  const pillMeta = _VWC_PILL_META[pillKey];
  const pillLabel = t(pillMeta.labelKey);
  const ariaLabel = t("aria_vwc_gauge", {
    zone: zone.name,
    value: liveText,
    status: pillLabel,
    low: lowStr,
    high: highStr,
  });
  const soilEid = zone.entities.soil_moisture || "";
  const tooltipKey =
    zone.mode === "interval"
      ? isCustomBand
        ? "vwc_tooltip_interval_custom"
        : "vwc_tooltip_interval"
      : isCustomBand
        ? "vwc_tooltip_custom"
        : "vwc_tooltip";
  const vwcTooltip = t(tooltipKey, { low: lowStr, high: highStr });
  const isUnavail = pillKey === "unavailable";
  const dashSep = formatDashSep(lang);
  const vwcBtnVisible = `${t("vwc_label")} ${liveText}`;
  const vwcBtnAria = soilEid
    ? `${vwcBtnVisible} (${zone.name})${dashSep}${t("open_details")}`
    : `${vwcBtnVisible} (${zone.name})`;

  const zones: BulletGaugeZone[] = [];
  if (gauge.lowPct > 0) {
    zones.push({ leftPct: 0, widthPct: gauge.lowPct, className: "irr-gauge-zone is-dry" });
  }
  if (gauge.highPct < 100) {
    zones.push({
      leftPct: gauge.highPct,
      widthPct: 100 - gauge.highPct,
      className: "irr-gauge-zone is-wet",
    });
  }

  return html`
    <div class="irr-vwc-block" data-vwc-zone=${zone.zone_id}>
      <div class="irr-vwc-head">
        <div class="irr-vwc-left">
          <button
            type="button"
            class="irr-vwc-btn"
            ?disabled=${!soilEid}
            title=${soilEid ? t("open_details") : nothing}
            aria-label=${vwcBtnAria}
            @click=${() => soilEid && onOpenMoreInfo(soilEid)}
          >
            <span class="irr-vwc-lbl">${t("vwc_label")}</span>
            <span class="irr-vwc-val kc-tabular">${liveText}</span>
            ${
              soilEid
                ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                : nothing
            }
          </button>
          <span class="kc-chip is-compact ${pillMeta.chipTone}">
            <ha-icon icon=${pillMeta.icon} aria-hidden="true"></ha-icon>
            <span>${pillLabel}</span>
          </span>
        </div>
        <span class="irr-vwc-target-wrap">
          <span class="irr-vwc-target kc-tabular">${targetText}</span>
          <kc-tooltip .label=${t("vwc_tooltip_label")} .text=${vwcTooltip}></kc-tooltip>
        </span>
      </div>

      ${renderBulletGauge({
        wrapperClass: isUnavail ? "irr-gauge is-unavailable" : "irr-gauge",
        ariaLabel: soilEid ? `${ariaLabel}${dashSep}${t("open_details")}` : ariaLabel,
        title: soilEid ? t("open_details") : undefined,
        onClick: soilEid ? () => onOpenMoreInfo(soilEid) : undefined,
        trackClass: "irr-gauge-track",
        zones,
        band: { leftPct: gauge.lowPct, widthPct: gauge.widthPct },
        needlePct: gauge.needlePct,
        needleClass: `irr-gauge-needle is-${pillKey}`,
      })}
    </div>
  `;
}

function _renderMetricChip(
  kind: "ec" | "ph" | "water_temp",
  reading: IrrigationMetricReading | null | undefined,
  zoneName: string,
  ctx: IrrigationZoneRenderContext,
): TemplateResult | typeof nothing {
  if (!reading) return nothing;
  const { lang, t, onOpenMoreInfo } = ctx;
  const meta =
    kind === "ec"
      ? { label: t("chip_ec"), icon: "mdi:flash-outline", decimals: 2 }
      : kind === "ph"
        ? { label: t("chip_ph"), icon: "mdi:flask-outline", decimals: 2 }
        : { label: t("chip_water_temp"), icon: "mdi:thermometer-water", decimals: 1 };

  const isDrift = reading.status === "low" || reading.status === "high";
  const isUnavail = reading.status === "unavailable" || reading.value === null;
  const unitSuffix = reading.unit ? ` ${reading.unit}` : "";
  const valStr = isUnavail
    ? "—"
    : `${formatDecimal(reading.value as number, meta.decimals, lang)}${unitSuffix}`;

  const minStr = formatDecimal(reading.min, meta.decimals, lang);
  const maxStr = formatDecimal(reading.max, meta.decimals, lang);
  const rangeHint = t("chip_range_hint", { min: minStr, max: maxStr, unit: unitSuffix });
  const driftLabel =
    reading.status === "low"
      ? ` · ${t("drift_low")}`
      : reading.status === "high"
        ? ` · ${t("drift_high")}`
        : isUnavail
          ? ` · ${t("chip_unavailable")}`
          : "";
  const arrow = reading.status === "low" ? "↓" : reading.status === "high" ? "↑" : "";
  const chipEid = reading.entity_id || "";

  return html`
    <button
      type="button"
      class="kc-chip irr-chip ${isDrift ? "is-drift" : ""} ${isUnavail ? "is-unavailable" : ""}"
      data-chip=${kind}
      ?disabled=${!chipEid}
      title="${rangeHint}${driftLabel}"
      aria-label="${meta.label} ${valStr} (${zoneName}, ${rangeHint}${driftLabel})"
      @click=${() => chipEid && onOpenMoreInfo(chipEid)}
    >
      <ha-icon icon=${isDrift ? "mdi:alert-outline" : meta.icon} aria-hidden="true"></ha-icon>
      <span class="irr-chip-lbl">${meta.label}</span>
      <span class="irr-chip-val kc-tabular">${valStr}</span>
      ${arrow ? html`<span class="irr-chip-arrow" aria-hidden="true">${arrow}</span>` : nothing}
      ${
        isDrift
          ? html`<span class="irr-chip-range kc-tabular">(${minStr}–${maxStr})</span>`
          : nothing
      }
      ${
        chipEid
          ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
          : nothing
      }
    </button>
  `;
}

/** Render a complete irrigation zone block (header, confirms, alerts, VWC gauge, meta, chips). */
export function renderIrrigationZone(
  zone: IrrigationZonePayload,
  ctx: IrrigationZoneRenderContext,
): TemplateResult {
  const {
    data,
    lang,
    labels,
    serverNowMs,
    busyAction,
    isConfirmingWater,
    isConfirmingReset,
    zoneActionError,
    t,
    onOpenMoreInfo,
    onOpenConfirm,
    onCancelConfirm,
    onExecuteConfirm,
    onDismissError,
  } = ctx;

  const operatingMode = data.operating_mode;
  const actuatorUnavailable = Boolean(zone.actuator_unavailable);
  const actuatorExcluded = Boolean(zone.actuator_excluded);
  const tone = zoneStatusTone(zone.severity, zone.status, actuatorUnavailable, actuatorExcluded);
  const icon = zoneStatusIcon(zone.status, actuatorUnavailable, actuatorExcluded);
  const busy = Boolean(busyAction);
  const busyWater = busyAction === "water_now";
  const busyReset = busyAction === "reset_lockout";

  const statusEid = zone.entities.status || "";
  const dailyEid = zone.entities.daily_runtime || "";
  const actuatorEid = zone.entities.actuator || "";
  const disabledReason = waterNowDisabledReason(zone, operatingMode, labels);

  const activeDeadline = activeZoneDeadlineIso(zone);
  const countdown = formatRemainingCountdown(activeDeadline, serverNowMs, lang);
  const lastAgo = formatRelativePast(zone.last_watered_iso, serverNowMs, labels);
  const nextIntervalIso = nextIntervalTargetIso(zone, operatingMode);
  const nextIntervalRemaining = nextIntervalIso
    ? formatIntervalRemaining(nextIntervalIso, serverNowMs, lang)
    : null;

  const usedStr = formatSecondsShort(zone.daily_runtime_s, lang);
  const maxStr = formatSecondsShort(zone.daily_max_s, lang);
  const budgetPct = Math.max(0, Math.min(100, zone.daily_budget_pct));
  const budgetTone = dailyBudgetTone(zone.daily_budget_pct, zone.daily_max_s);
  const dashSep = formatDashSep(lang);
  const budgetVisible = `${t("daily_budget_label")}: ${usedStr} / ${maxStr}`;
  const budgetAria = dailyEid
    ? `${budgetVisible} (${zone.name})${dashSep}${t("open_details")}`
    : `${budgetVisible} (${zone.name})`;
  const budgetTip = t("daily_budget_tooltip", {
    used: Math.round(zone.daily_runtime_s),
    max: Math.round(zone.daily_max_s),
  });

  const lastWateredText = !lastAgo
    ? t("last_watered_never")
    : lastAgo === labels.ago_just_now
      ? t("last_watered_just_now")
      : t("last_watered", { ago: lastAgo });

  const rawEffective = effectivePulseSeconds(zone);
  const configuredSec = Math.round(zone.pulse_seconds);
  const effectiveSec = rawEffective > 0 ? Math.max(1, Math.round(rawEffective)) : configuredSec;
  const isCapped = rawEffective > 0 && effectiveSec < configuredSec;
  const standbyContext =
    data.phase === "drying" || data.phase === "curing"
      ? data.phase_label || data.phase
      : operatingMode === "standby"
        ? t("status_standby")
        : null;
  const waterConfirmText = standbyContext
    ? t("water_now_confirm_standby", {
        context: standbyContext,
        seconds: effectiveSec,
        zone: zone.name,
      })
    : zone.pulse_cap_reason === "watchdog"
      ? t("water_now_confirm_watchdog", { seconds: effectiveSec, zone: zone.name })
      : isCapped
        ? t("water_now_confirm_capped", { seconds: effectiveSec, zone: zone.name })
        : t("water_now_confirm", { seconds: effectiveSec, zone: zone.name });

  const isRunningClickable = zone.is_pulsing && Boolean(actuatorEid);
  const waterBtnLabel = zone.is_pulsing
    ? countdown
      ? t("water_now_running_time", { time: countdown })
      : t("water_now_running")
    : t("water_now_btn");
  const waterBtnDisabled = zone.is_pulsing ? !actuatorEid : !zone.can_water_now || busy;
  const waterBtnTitle = zone.is_pulsing
    ? actuatorEid
      ? t("open_actuator_details")
      : t("water_now_running")
    : disabledReason || t("water_now_btn");
  // Preserve WCAG 2.5.3 Label-in-Name while scoping multi-zone actions by zone name.
  const waterBtnAriaLabel = zone.is_pulsing
    ? actuatorEid
      ? `${waterBtnLabel} (${zone.name})${dashSep}${t("open_actuator_details")}`
      : `${waterBtnLabel} (${zone.name})`
    : !zone.can_water_now && disabledReason
      ? `${waterBtnLabel} (${zone.name})${dashSep}${disabledReason}`
      : `${waterBtnLabel}${dashSep}${zone.name}`;

  const hasActuatorBanner = !zone.is_locked && (actuatorUnavailable || actuatorExcluded);
  const showDisabledHint = Boolean(
    !zone.can_water_now &&
      !zone.is_pulsing &&
      !zone.is_locked &&
      !zone.leak_sensor_unavailable &&
      !hasActuatorBanner &&
      operatingMode !== "advisor" &&
      disabledReason,
  );

  const metaStatusLabel = zone.is_locked
    ? t("status_locked_short")
    : zone.status === "leak_sensor_unavailable"
      ? t("status_paused_short")
      : zone.status_label;
  const lockoutReasonText = formatLockoutReason(zone.lockout_reason || zone.status_label, lang);
  const lockoutActiveHint = zone.lockout_condition_active
    ? zone.status === "locked_empty_reservoir"
      ? t("lockout_condition_reservoir_active")
      : t("lockout_condition_leak_active")
    : null;
  // Engine counts completed pulses in cycle: active automatic pulse is pulses_in_cycle + 1.
  const cyclePulseNum =
    zone.status === "pulsing"
      ? zone.pulses_in_cycle + 1
      : zone.status === "soaking" && zone.pulses_in_cycle > 0
        ? zone.pulses_in_cycle
        : 0;

  return html`
    <div class="irr-zone" data-zone-id=${zone.zone_id}>
      <div class="irr-zone-head ${zone.is_pulsing ? "is-pulsing" : ""}">
        <button
          type="button"
          class="irr-zone-ident"
          data-zone-ident=${zone.zone_id}
          ?disabled=${!statusEid}
          title=${statusEid ? `${zone.name}${dashSep}${t("open_details")}` : zone.name}
          @click=${() => statusEid && onOpenMoreInfo(statusEid)}
        >
          <span class="kc-icon-circle irr-status-badge is-${tone}" aria-hidden="true">
            <ha-icon icon=${icon}></ha-icon>
          </span>
          <span class="irr-zone-titles">
            <span class="irr-zone-name-row">
              <span class="irr-zone-name">${zone.name}</span>
              ${
                statusEid
                  ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                  : nothing
              }
            </span>
            <span class="irr-zone-sub">${zone.substrate_label} · ${zone.mode_label}</span>
          </span>
        </button>

        <button
          type="button"
          class="kc-btn-tonal irr-water-btn ${zone.is_pulsing ? "is-running" : ""}"
          data-water-now=${zone.zone_id}
          ?disabled=${waterBtnDisabled}
          title=${waterBtnTitle}
          aria-label=${waterBtnAriaLabel}
          aria-expanded=${zone.is_pulsing ? nothing : isConfirmingWater ? "true" : "false"}
          @click=${() =>
            zone.is_pulsing
              ? actuatorEid && onOpenMoreInfo(actuatorEid)
              : onOpenConfirm(zone.zone_id, "water_now")}
        >
          <ha-icon
            icon=${zone.is_pulsing ? "mdi:water" : "mdi:water-plus-outline"}
            aria-hidden="true"
          ></ha-icon>
          <span class="kc-tabular">${waterBtnLabel}</span>
          ${
            isRunningClickable
              ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      </div>

      ${
        isConfirmingWater
          ? _renderConfirmBar({
              zoneId: zone.zone_id,
              kind: "water_now",
              textId: `irr-confirm-water-text-${zone.zone_id}`,
              text: waterConfirmText,
              icon: "mdi:water-plus-outline",
              cancelLabel: t("cancel_btn"),
              confirmLabel: busyWater ? t("water_now_starting") : t("water_now_confirm_yes"),
              busy,
              onCancel: onCancelConfirm,
              onConfirm: () => onExecuteConfirm(zone, "water_now"),
            })
          : nothing
      }

      ${
        zone.is_locked
          ? html`
            <div class="kc-alert is-error irr-banner" role="alert" data-lockout-banner=${zone.zone_id}>
              <span class="kc-alert-body irr-banner-body">
                <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                <span>
                  <strong>${t("lockout_banner_prefix")}:</strong>
                  ${lockoutReasonText}
                  ${
                    lockoutActiveHint
                      ? html`<span class="irr-lockout-active-hint" data-lockout-active-hint=${zone.zone_id}>${lockoutActiveHint}</span>`
                      : nothing
                  }
                </span>
              </span>
              ${
                zone.can_reset_lockout
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-secondary irr-banner-reset"
                      data-reset-lockout=${zone.zone_id}
                      aria-label="${t("reset_lockout_btn")}${dashSep}${zone.name}"
                      aria-expanded=${isConfirmingReset ? "true" : "false"}
                      ?disabled=${busy}
                      @click=${() => onOpenConfirm(zone.zone_id, "reset_lockout")}
                    >
                      <ha-icon icon="mdi:lock-open-variant-outline" aria-hidden="true"></ha-icon>
                      <span>${t("reset_lockout_btn")}</span>
                    </button>
                  `
                  : nothing
              }
            </div>
          `
          : nothing
      }

      ${
        isConfirmingReset
          ? _renderConfirmBar({
              zoneId: zone.zone_id,
              kind: "reset_lockout",
              textId: `irr-confirm-reset-text-${zone.zone_id}`,
              text: t("reset_lockout_confirm", { zone: zone.name }),
              icon: "mdi:shield-alert-outline",
              cancelLabel: t("cancel_btn"),
              confirmLabel: busyReset
                ? t("reset_lockout_resetting")
                : t("reset_lockout_confirm_yes"),
              busy,
              onCancel: onCancelConfirm,
              onConfirm: () => onExecuteConfirm(zone, "reset_lockout"),
            })
          : nothing
      }

      ${
        zoneActionError
          ? renderDismissibleAlert({
              message: zoneActionError,
              dismissLabel: t("dismiss_btn"),
              onDismiss: () => onDismissError(zone.zone_id),
              extraClass: "irr-zone-error",
              dataActionError: true,
            })
          : nothing
      }

      ${
        hasActuatorBanner
          ? html`
            <div class="kc-alert is-warn irr-banner" role="status" data-actuator-issue=${zone.zone_id}>
              <span class="kc-alert-body irr-banner-body">
                <ha-icon icon=${actuatorUnavailable ? "mdi:pump-off" : "mdi:pause-circle-outline"} aria-hidden="true"></ha-icon>
                <span>${t(actuatorUnavailable ? "actuator_unavailable_banner" : "actuator_excluded_banner")}</span>
              </span>
            </div>
          `
          : nothing
      }

      ${
        zone.advisor_recommendation
          ? html`
            <div class="irr-advisor-note" data-advisor-note=${zone.zone_id}>
              <ha-icon icon="mdi:lightbulb-outline" aria-hidden="true"></ha-icon>
              <span><strong>${t("advisor_prefix")}:</strong> ${zone.advisor_recommendation}</span>
            </div>
          `
          : nothing
      }

      ${
        showDisabledHint
          ? html`
            <div class="irr-disabled-hint" data-disabled-hint=${zone.zone_id}>
              <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
              <span>${disabledReason}</span>
            </div>
          `
          : nothing
      }

      ${_renderVwcGauge(zone, ctx)}

      <div class="irr-meta-row">
        <span class="irr-state-line">
          <span class="irr-state-dot is-${tone}" aria-hidden="true"></span>
          <span class="irr-state-label">${metaStatusLabel}</span>
          ${
            zone.status === "dark_window_blocked"
              ? html`
                <kc-tooltip
                  .label=${t("dark_window_tooltip_label")}
                  .text=${t("dark_window_tooltip")}
                ></kc-tooltip>
              `
              : nothing
          }
          ${
            !zone.is_pulsing && countdown
              ? html`<span class="irr-countdown kc-tabular">· ${t("remaining_suffix", { time: countdown })}</span>`
              : nothing
          }
          ${
            cyclePulseNum > 0
              ? html`<span class="kc-tabular" data-cycle-pulse=${zone.zone_id}>· ${t("cycle_pulse_count", { count: cyclePulseNum })}</span>`
              : nothing
          }
          ${!zone.is_pulsing && !zone.is_soaking ? html`<span class="kc-tabular">· ${lastWateredText}</span>` : nothing}
          ${
            nextIntervalRemaining === "soon"
              ? html`<span class="kc-tabular" data-next-interval=${zone.zone_id}>· ${t("next_interval_soon")}</span>`
              : nextIntervalRemaining
                ? html`<span class="kc-tabular" data-next-interval=${zone.zone_id}>· ${t("next_interval_in", { time: nextIntervalRemaining })}</span>`
                : nextIntervalIso && zone.status !== "dark_window_blocked"
                  ? html`<span class="kc-tabular" data-next-interval=${zone.zone_id}>· ${t("next_interval_due")}</span>`
                  : nothing
          }
        </span>

        <button
          type="button"
          class="irr-budget-btn"
          ?disabled=${!dailyEid}
          title=${budgetTip}
          aria-label=${budgetAria}
          @click=${() => dailyEid && onOpenMoreInfo(dailyEid)}
        >
          <span class="irr-budget-text kc-tabular">
            ${t("daily_budget_label")}: <strong>${usedStr}</strong> / ${maxStr}
          </span>
          <span class="irr-budget-bar" aria-hidden="true">
            <span
              class="irr-budget-fill is-${budgetTone} ${budgetPct > 0 ? "has-usage" : ""}"
              style="width:${budgetPct.toFixed(1)}%"
            ></span>
          </span>
          ${
            dailyEid
              ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      </div>

      ${
        zone.ec || zone.ph || zone.water_temp
          ? html`
            <div class="irr-chips">
              ${_renderMetricChip("ec", zone.ec, zone.name, ctx)}
              ${_renderMetricChip("ph", zone.ph, zone.name, ctx)}
              ${_renderMetricChip("water_temp", zone.water_temp, zone.name, ctx)}
            </div>
          `
          : nothing
      }
    </div>
  `;
}
