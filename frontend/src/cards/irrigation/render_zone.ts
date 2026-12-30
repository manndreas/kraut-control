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
  type IrrigationVwcStatus,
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
  readonly data: IrrigationOverviewPayload;
  readonly lang: string;
  readonly labels: Readonly<Record<IrrigationCardI18nKey, string>>;
  readonly serverNowMs: number;
  readonly isAdmin?: boolean;
  readonly busyAction: IrrigationConfirmAction | undefined;
  readonly isConfirmingWater: boolean;
  readonly isConfirmingReset: boolean;
  readonly zoneActionError: string | null;
  readonly t: IrrigationTranslateFn;
  readonly onOpenMoreInfo: (entityId: string) => void;
  readonly onOpenConfirm: (zoneId: string, action: IrrigationConfirmAction) => void;
  readonly onCancelConfirm: () => void;
  readonly onExecuteConfirm: (zone: IrrigationZonePayload, action: IrrigationConfirmAction) => void;
  readonly onDismissError: (zoneId: string) => void;
}

type MetricChipKind = "ec" | "ph" | "water_temp";

interface VwcPillMeta {
  readonly key: "in_band" | "dry" | "wet" | "unavailable";
  readonly labelKey: IrrigationCardI18nKey;
  readonly icon: string;
  readonly chipTone: string;
}

const _UNAVAILABLE_VWC_PILL: VwcPillMeta = {
  key: "unavailable",
  labelKey: "vwc_unavailable",
  icon: "mdi:minus-circle-outline",
  chipTone: "is-muted",
};

const _VWC_PILL_META: Readonly<Record<IrrigationVwcStatus, VwcPillMeta>> = {
  in_band: { key: "in_band", labelKey: "vwc_in_band", icon: "mdi:check-circle", chipTone: "is-ok" },
  dry: {
    key: "dry",
    labelKey: "vwc_dry",
    icon: "mdi:arrow-down-bold-circle",
    chipTone: "is-warn",
  },
  wet: {
    key: "wet",
    labelKey: "vwc_wet",
    icon: "mdi:arrow-up-bold-circle",
    chipTone: "is-info",
  },
  unavailable: _UNAVAILABLE_VWC_PILL,
  none: _UNAVAILABLE_VWC_PILL,
};

const _METRIC_CHIP_META: Readonly<
  Record<
    MetricChipKind,
    { readonly labelKey: IrrigationCardI18nKey; readonly icon: string; readonly decimals: number }
  >
> = {
  ec: { labelKey: "chip_ec", icon: "mdi:flash-outline", decimals: 2 },
  ph: { labelKey: "chip_ph", icon: "mdi:flask-outline", decimals: 2 },
  water_temp: { labelKey: "chip_water_temp", icon: "mdi:thermometer-water", decimals: 1 },
};

function _cleanText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function _safeNonNegSeconds(value: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function _safeNonNegInt(value: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function _clampPct(value: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(100, value)
    : 0;
}

// Replace ASCII whitespace so multi-token `aria-labelledby`/`aria-controls` IDREFs never split.
function _safeDomIdToken(zoneId: string): string {
  return _cleanText(zoneId).replace(/\s+/g, "_") || "zone";
}

function _joinNonEmpty(parts: readonly string[], sep: string): string {
  return parts.filter(Boolean).join(sep);
}

function _withZoneScope(base: string, zoneLabel: string): string {
  return zoneLabel ? `${base} (${zoneLabel})` : base;
}

function _resolveWaterConfirmText(
  zone: IrrigationZonePayload,
  data: IrrigationOverviewPayload,
  operatingMode: string | undefined,
  zoneLabel: string,
  t: IrrigationTranslateFn,
): string {
  const rawEffective = effectivePulseSeconds(zone);
  const safeConfigured = _safeNonNegSeconds(zone.pulse_seconds);
  const configuredSec = safeConfigured > 0 ? Math.max(1, Math.round(safeConfigured)) : 0;
  const effectiveSec = rawEffective > 0 ? Math.max(1, Math.round(rawEffective)) : configuredSec;
  const isBudgetCapped =
    zone.pulse_cap_reason === "budget" || (rawEffective > 0 && effectiveSec < configuredSec);
  const standbyContext =
    data.phase === "drying" || data.phase === "curing"
      ? _cleanText(data.phase_label) || data.phase
      : operatingMode === "standby"
        ? t("status_standby")
        : null;

  if (standbyContext) {
    return t("water_now_confirm_standby", {
      context: standbyContext,
      seconds: effectiveSec,
      zone: zoneLabel,
    });
  }
  if (zone.pulse_cap_reason === "watchdog") {
    return t("water_now_confirm_watchdog", { seconds: effectiveSec, zone: zoneLabel });
  }
  if (isBudgetCapped) {
    return t("water_now_confirm_capped", { seconds: effectiveSec, zone: zoneLabel });
  }
  return t("water_now_confirm", { seconds: effectiveSec, zone: zoneLabel });
}

function _renderConfirmBar(opts: {
  id: string;
  zoneId: string;
  kind: IrrigationConfirmAction;
  textId: string;
  text: string;
  icon: string;
  cancelLabel: string;
  confirmLabel: string;
  busy: boolean;
  actionBusy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}): TemplateResult {
  const isReset = opts.kind === "reset_lockout";
  return html`
    <div
      id=${opts.id}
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
          <span>${opts.cancelLabel}</span>
        </button>
        <button
          type="button"
          class=${isReset ? "kc-btn-secondary is-danger" : "kc-btn-tonal"}
          data-confirm-water-yes=${isReset ? nothing : opts.zoneId}
          data-confirm-reset-yes=${isReset ? opts.zoneId : nothing}
          aria-busy=${opts.actionBusy ? "true" : nothing}
          ?disabled=${opts.busy}
          @click=${opts.onConfirm}
        >
          <span>${opts.confirmLabel}</span>
        </button>
      </span>
    </div>
  `;
}

function _renderVwcGauge(
  zone: IrrigationZonePayload,
  zoneLabel: string,
  ctx: IrrigationZoneRenderContext,
): TemplateResult | typeof nothing {
  if (!zone.has_vwc_sensor) return nothing;
  const { lang, t, onOpenMoreInfo } = ctx;
  const gauge = computeVwcGauge(zone.vwc_pct, zone.target_vwc_band, zone.vwc_unavailable);
  if (!gauge) return nothing;

  const liveVwc =
    !zone.vwc_unavailable && typeof zone.vwc_pct === "number" && Number.isFinite(zone.vwc_pct)
      ? zone.vwc_pct
      : null;
  const liveText = liveVwc === null ? "—" : formatPercent(liveVwc, 1, lang);
  const lowStr = formatCompactDecimal(gauge.targetLow, 1, lang);
  const highStr = formatCompactDecimal(gauge.targetHigh, 1, lang);
  const isCustomBand = Boolean(zone.custom_vwc_override);
  const targetText = t(isCustomBand ? "vwc_target_custom" : "vwc_target", {
    low: lowStr,
    high: highStr,
  });

  const pillMeta = _VWC_PILL_META[gauge.status];
  const pillLabel = t(pillMeta.labelKey);
  const ariaLabel = t("aria_vwc_gauge", {
    zone: zoneLabel,
    value: liveText,
    status: pillLabel,
    low: lowStr,
    high: highStr,
  });
  const soilEid = _cleanText(zone.entities.soil_moisture);
  const tooltipKey =
    zone.mode === "interval"
      ? isCustomBand
        ? "vwc_tooltip_interval_custom"
        : "vwc_tooltip_interval"
      : isCustomBand
        ? "vwc_tooltip_custom"
        : "vwc_tooltip";
  const vwcTooltip = t(tooltipKey, { low: lowStr, high: highStr });
  const isUnavail = pillMeta.key === "unavailable";
  const dashSep = formatDashSep(lang);
  const vwcBtnBase = _withZoneScope(`${t("vwc_label")} ${liveText}`, zoneLabel);
  const vwcBtnAria = soilEid ? `${vwcBtnBase}${dashSep}${t("open_details")}` : vwcBtnBase;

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
            @click=${soilEid ? () => onOpenMoreInfo(soilEid) : nothing}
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
        needleClass: `irr-gauge-needle is-${pillMeta.key}`,
      })}
    </div>
  `;
}

function _renderMetricChip(
  kind: MetricChipKind,
  reading: IrrigationMetricReading | null | undefined,
  zoneLabel: string,
  ctx: IrrigationZoneRenderContext,
): TemplateResult | typeof nothing {
  if (!reading) return nothing;
  const { lang, t, onOpenMoreInfo } = ctx;
  const meta = _METRIC_CHIP_META[kind];
  const label = t(meta.labelKey);

  // Narrow numeric values so `NaN`/non-finite inputs render `"—"` without trailing units or drift arrows.
  const numericValue =
    reading.status !== "unavailable" &&
    typeof reading.value === "number" &&
    Number.isFinite(reading.value)
      ? reading.value
      : null;
  const isUnavail = numericValue === null;
  const driftStatus = isUnavail
    ? "unavailable"
    : reading.status === "low" || reading.status === "high"
      ? reading.status
      : "ok";
  const isDrift = driftStatus === "low" || driftStatus === "high";
  const cleanUnit = _cleanText(reading.unit);
  const unitSuffix = cleanUnit ? ` ${cleanUnit}` : "";
  const valStr =
    numericValue === null
      ? "—"
      : `${formatDecimal(numericValue, meta.decimals, lang)}${unitSuffix}`;

  const hasFiniteRange =
    typeof reading.min === "number" &&
    Number.isFinite(reading.min) &&
    typeof reading.max === "number" &&
    Number.isFinite(reading.max);
  const minStr = hasFiniteRange ? formatDecimal(reading.min, meta.decimals, lang) : "";
  const maxStr = hasFiniteRange ? formatDecimal(reading.max, meta.decimals, lang) : "";
  const rangeHint = hasFiniteRange
    ? t("chip_range_hint", { min: minStr, max: maxStr, unit: unitSuffix })
    : "";
  const statusHint =
    driftStatus === "low"
      ? t("drift_low")
      : driftStatus === "high"
        ? t("drift_high")
        : driftStatus === "unavailable"
          ? t("chip_unavailable")
          : "";
  const arrow = driftStatus === "low" ? "↓" : driftStatus === "high" ? "↑" : "";
  const chipEid = _cleanText(reading.entity_id);
  const detailText = _joinNonEmpty([rangeHint, statusHint], " · ");
  const contextText = _joinNonEmpty([zoneLabel, detailText], ", ");
  // Keep visible drift range contiguous with label/value for WCAG 2.5.3 Label in Name.
  const visibleCore =
    isDrift && hasFiniteRange ? `${label} ${valStr} (${minStr}–${maxStr})` : `${label} ${valStr}`;
  const ariaLabel = _withZoneScope(visibleCore, contextText);

  return html`
    <button
      type="button"
      class="kc-chip irr-chip ${isDrift ? "is-drift" : ""} ${isUnavail ? "is-unavailable" : ""}"
      data-chip=${kind}
      ?disabled=${!chipEid}
      title=${detailText || nothing}
      aria-label=${ariaLabel}
      @click=${chipEid ? () => onOpenMoreInfo(chipEid) : nothing}
    >
      <ha-icon icon=${isDrift ? "mdi:alert-outline" : meta.icon} aria-hidden="true"></ha-icon>
      <span class="irr-chip-lbl">${label}</span>
      <span class="irr-chip-val kc-tabular">${valStr}</span>
      ${arrow ? html`<span class="irr-chip-arrow" aria-hidden="true">${arrow}</span>` : nothing}
      ${
        isDrift && hasFiniteRange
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
  const normalizedStatus = _cleanText(zone.status);
  const zoneLabel = _cleanText(zone.name) || _cleanText(zone.zone_id);
  const zoneSub = _joinNonEmpty(
    [_cleanText(zone.substrate_label), _cleanText(zone.mode_label)],
    " · ",
  );
  const actuatorUnavailable = Boolean(zone.actuator_unavailable);
  const actuatorExcluded = Boolean(zone.actuator_excluded);
  const isLocked = Boolean(zone.is_locked) || normalizedStatus.startsWith("locked_");
  const tone = zoneStatusTone(
    zone.severity,
    normalizedStatus,
    actuatorUnavailable,
    actuatorExcluded,
  );
  const icon = zoneStatusIcon(normalizedStatus, actuatorUnavailable, actuatorExcluded);
  const busy = Boolean(busyAction);
  const busyWater = busyAction === "water_now";
  const busyReset = busyAction === "reset_lockout";

  const statusEid = _cleanText(zone.entities.status);
  const dailyEid = _cleanText(zone.entities.daily_runtime);
  const actuatorEid = _cleanText(zone.entities.actuator);
  const waterNowEid = _cleanText(zone.entities.water_now);
  const resetLockoutEid = _cleanText(zone.entities.reset_lockout);

  // Fail closed on P0 leaks, lockouts, actuator faults, advisor mode, or missing control entities.
  const canWaterNow = Boolean(
    zone.can_water_now &&
      waterNowEid &&
      operatingMode !== "advisor" &&
      !isLocked &&
      !zone.is_pulsing &&
      !zone.leak_detected &&
      !zone.leak_sensor_unavailable &&
      normalizedStatus !== "leak_sensor_unavailable" &&
      !zone.reservoir_empty &&
      !actuatorUnavailable &&
      !actuatorExcluded,
  );
  const disabledReason = waterNowDisabledReason(
    canWaterNow === zone.can_water_now ? zone : { ...zone, can_water_now: false },
    operatingMode,
    labels,
  );

  const activeDeadline = activeZoneDeadlineIso(zone);
  const countdown = formatRemainingCountdown(activeDeadline, serverNowMs, lang);
  const lastAgo = formatRelativePast(zone.last_watered_iso, serverNowMs, labels);
  const nextIntervalIso = nextIntervalTargetIso(zone, operatingMode);
  const nextIntervalRemaining = nextIntervalIso
    ? formatIntervalRemaining(nextIntervalIso, serverNowMs, lang)
    : null;

  const safeDailyRuntimeS = _safeNonNegSeconds(zone.daily_runtime_s);
  const safeDailyMaxS = _safeNonNegSeconds(zone.daily_max_s);
  const usedStr = formatSecondsShort(safeDailyRuntimeS, lang);
  const maxStr = formatSecondsShort(safeDailyMaxS, lang);
  const budgetPct = _clampPct(zone.daily_budget_pct);
  const budgetTone = dailyBudgetTone(budgetPct, zone.daily_max_s);
  const dashSep = formatDashSep(lang);
  // Per WAI-ARIA 1.2 (button children are presentational), the budget bar inside `<button>` stays decorative.
  const budgetBase = _withZoneScope(
    `${t("daily_budget_label")}: ${usedStr} / ${maxStr}`,
    zoneLabel,
  );
  const budgetAria = dailyEid ? `${budgetBase}${dashSep}${t("open_details")}` : budgetBase;
  const budgetTip = t("daily_budget_tooltip", {
    used: Math.round(safeDailyRuntimeS),
    max: Math.round(safeDailyMaxS),
  });

  const lastWateredText = !lastAgo
    ? t("last_watered_never")
    : lastAgo === labels.ago_just_now
      ? t("last_watered_just_now")
      : t("last_watered", { ago: lastAgo });

  const waterConfirmText = _resolveWaterConfirmText(zone, data, operatingMode, zoneLabel, t);

  const isRunningClickable = zone.is_pulsing && Boolean(actuatorEid);
  const waterBtnLabel = zone.is_pulsing
    ? countdown
      ? t("water_now_running_time", { time: countdown })
      : t("water_now_running")
    : t("water_now_btn");
  const waterBtnDisabled = zone.is_pulsing ? !actuatorEid : !canWaterNow || busy;
  const waterBtnTitle = zone.is_pulsing
    ? actuatorEid
      ? t("open_actuator_details")
      : t("water_now_running")
    : disabledReason || t("water_now_btn");
  // Preserve WCAG 2.5.3 Label-in-Name while scoping multi-zone actions by zone name.
  const waterBtnAriaLabel = zone.is_pulsing
    ? actuatorEid
      ? `${_withZoneScope(waterBtnLabel, zoneLabel)}${dashSep}${t("open_actuator_details")}`
      : _withZoneScope(waterBtnLabel, zoneLabel)
    : disabledReason
      ? `${_withZoneScope(waterBtnLabel, zoneLabel)}${dashSep}${disabledReason}`
      : zoneLabel
        ? `${waterBtnLabel}${dashSep}${zoneLabel}`
        : waterBtnLabel;
  const waterBtnClick = zone.is_pulsing
    ? actuatorEid
      ? () => onOpenMoreInfo(actuatorEid)
      : nothing
    : canWaterNow
      ? () => onOpenConfirm(zone.zone_id, "water_now")
      : nothing;

  const hasActuatorBanner = !isLocked && (actuatorUnavailable || actuatorExcluded);
  const showDisabledHint = Boolean(
    disabledReason &&
      !zone.is_pulsing &&
      !isLocked &&
      (zone.leak_detected ||
        (!zone.leak_sensor_unavailable && !hasActuatorBanner && operatingMode !== "advisor")),
  );

  const metaStatusLabel = isLocked
    ? t("status_locked_short")
    : normalizedStatus === "leak_sensor_unavailable" && zone.leak_sensor_unavailable
      ? t("status_paused_short")
      : _cleanText(zone.status_label) || normalizedStatus;
  const lockoutReasonText =
    formatLockoutReason(zone.lockout_reason, lang) ||
    formatLockoutReason(zone.status_label, lang) ||
    normalizedStatus;
  // Live P0 leaks, offline leak sensors during leak lockouts, and empty reservoirs block lockout reset.
  const lockoutConditionActive = Boolean(
    isLocked &&
      (zone.lockout_condition_active ||
        zone.leak_detected ||
        (normalizedStatus === "locked_leak" && zone.leak_sensor_unavailable) ||
        (normalizedStatus === "locked_empty_reservoir" && zone.reservoir_empty)),
  );
  const lockoutActiveHint = !lockoutConditionActive
    ? null
    : zone.leak_detected
      ? t("lockout_condition_leak_active")
      : normalizedStatus === "locked_empty_reservoir"
        ? t("lockout_condition_reservoir_active")
        : zone.leak_sensor_unavailable
          ? t("leak_unavailable_banner")
          : t("lockout_condition_leak_active");
  const canResetLockout = Boolean(
    ctx.isAdmin !== false &&
      isLocked &&
      zone.can_reset_lockout &&
      resetLockoutEid &&
      !lockoutConditionActive,
  );
  const showConfirmWater = isConfirmingWater && canWaterNow;
  const showConfirmReset = isConfirmingReset && canResetLockout;
  const domZoneToken = _safeDomIdToken(zone.zone_id);
  const waterConfirmId = `irr-confirm-water-${domZoneToken}`;
  const resetConfirmId = `irr-confirm-reset-${domZoneToken}`;
  const identTitle = statusEid
    ? zoneLabel
      ? `${zoneLabel}${dashSep}${t("open_details")}`
      : t("open_details")
    : zoneLabel || nothing;
  const resetLockoutAria = zoneLabel
    ? `${t("reset_lockout_btn")}${dashSep}${zoneLabel}`
    : t("reset_lockout_btn");
  const advisorRecommendation = _cleanText(zone.advisor_recommendation);

  // Engine counts completed pulses in cycle: active automatic pulse is pulses_in_cycle + 1.
  const completedPulses = _safeNonNegInt(zone.pulses_in_cycle);
  const cyclePulseNum =
    normalizedStatus === "pulsing"
      ? completedPulses + 1
      : normalizedStatus === "soaking" && completedPulses > 0
        ? completedPulses
        : 0;

  return html`
    <div class="irr-zone" data-zone-id=${zone.zone_id}>
      <div class="irr-zone-head ${zone.is_pulsing ? "is-pulsing" : ""}">
        <button
          type="button"
          class="irr-zone-ident"
          data-zone-ident=${zone.zone_id}
          ?disabled=${!statusEid}
          title=${identTitle}
          @click=${statusEid ? () => onOpenMoreInfo(statusEid) : nothing}
        >
          <span class="kc-icon-circle irr-status-badge is-${tone}" aria-hidden="true">
            <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
          </span>
          <span class="irr-zone-titles">
            <span class="irr-zone-name-row">
              <span class="irr-zone-name">${zoneLabel}</span>
              ${
                statusEid
                  ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                  : nothing
              }
            </span>
            ${zoneSub ? html`<span class="irr-zone-sub">${zoneSub}</span>` : nothing}
          </span>
        </button>

        <button
          type="button"
          class="kc-btn-tonal irr-water-btn ${zone.is_pulsing ? "is-running" : ""}"
          data-water-now=${zone.zone_id}
          ?disabled=${waterBtnDisabled}
          title=${waterBtnTitle}
          aria-label=${waterBtnAriaLabel}
          aria-busy=${busyWater ? "true" : nothing}
          aria-expanded=${zone.is_pulsing ? nothing : showConfirmWater ? "true" : "false"}
          aria-controls=${showConfirmWater ? waterConfirmId : nothing}
          @click=${waterBtnClick}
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
        showConfirmWater
          ? _renderConfirmBar({
              id: waterConfirmId,
              zoneId: zone.zone_id,
              kind: "water_now",
              textId: `irr-confirm-water-text-${domZoneToken}`,
              text: waterConfirmText,
              icon: "mdi:water-plus-outline",
              cancelLabel: t("cancel_btn"),
              confirmLabel: busyWater ? t("water_now_starting") : t("water_now_confirm_yes"),
              busy,
              actionBusy: busyWater,
              onCancel: onCancelConfirm,
              onConfirm: () => onExecuteConfirm(zone, "water_now"),
            })
          : nothing
      }

      ${
        isLocked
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
                canResetLockout
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-secondary irr-banner-reset"
                      data-reset-lockout=${zone.zone_id}
                      aria-label=${resetLockoutAria}
                      aria-busy=${busyReset ? "true" : nothing}
                      aria-expanded=${showConfirmReset ? "true" : "false"}
                      aria-controls=${showConfirmReset ? resetConfirmId : nothing}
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
        showConfirmReset
          ? _renderConfirmBar({
              id: resetConfirmId,
              zoneId: zone.zone_id,
              kind: "reset_lockout",
              textId: `irr-confirm-reset-text-${domZoneToken}`,
              text: t("reset_lockout_confirm", { zone: zoneLabel }),
              icon: "mdi:shield-alert-outline",
              cancelLabel: t("cancel_btn"),
              confirmLabel: busyReset
                ? t("reset_lockout_resetting")
                : t("reset_lockout_confirm_yes"),
              busy,
              actionBusy: busyReset,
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
        advisorRecommendation
          ? html`
            <div class="irr-advisor-note" data-advisor-note=${zone.zone_id}>
              <ha-icon icon="mdi:lightbulb-outline" aria-hidden="true"></ha-icon>
              <span><strong>${t("advisor_prefix")}:</strong> ${advisorRecommendation}</span>
            </div>
          `
          : nothing
      }

      ${
        showDisabledHint
          ? html`
            <div
              class="irr-disabled-hint"
              role=${zone.leak_detected ? "alert" : nothing}
              data-disabled-hint=${zone.zone_id}
            >
              <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
              <span>${disabledReason}</span>
            </div>
          `
          : nothing
      }

      ${_renderVwcGauge(zone, zoneLabel, ctx)}

      <div class="irr-meta-row">
        <span class="irr-state-line">
          <span class="irr-state-dot is-${tone}" aria-hidden="true"></span>
          <span class="irr-state-label">${metaStatusLabel}</span>
          ${
            normalizedStatus === "dark_window_blocked"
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
                : nextIntervalIso &&
                    Number.isFinite(serverNowMs) &&
                    normalizedStatus !== "dark_window_blocked"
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
          @click=${dailyEid ? () => onOpenMoreInfo(dailyEid) : nothing}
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
              ${_renderMetricChip("ec", zone.ec, zoneLabel, ctx)}
              ${_renderMetricChip("ph", zone.ph, zoneLabel, ctx)}
              ${_renderMetricChip("water_temp", zone.water_temp, zoneLabel, ctx)}
            </div>
          `
          : nothing
      }
    </div>
  `;
}
