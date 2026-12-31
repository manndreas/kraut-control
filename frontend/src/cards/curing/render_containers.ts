/**
 * Drying 60/60 equilibrium block, curing context block, per-jar telemetry rows,
 * and shared RH bullet-gauge legend renderers for `custom:kraut-control-curing-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { renderBulletGauge } from "../../components/bullet_gauge.ts";
import type { CuringCardI18nKey, CuringCardLabels } from "../../generated/i18n/curing_card.ts";
import { formatDashSep } from "../../shared/format.ts";
import { clampPercent, cleanString } from "../../shared/guards.ts";
import { requestRunHandoff, requestSettingsHandoff } from "../../shared/nav_handoff.ts";
import { formatSignedOffset } from "../../shared/salt_test.ts";
import type {
  CuringClimateCheck,
  CuringContainerPayload,
  CuringDryingPayload,
  NumberBand,
} from "../../types.ts";
import { isGermanLang, navigateToLovelacePath } from "../shared.ts";
import {
  computeCuringWeek,
  computeJarGauge,
  EQUILIBRIUM_RESET_RH_MARGIN_PCT,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatPercent,
  formatRelativeBurpAge,
  formatTemp,
  type JarGaugeScale,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
} from "./helpers.ts";

const _DEFAULT_DRYING_TEMP_BAND: readonly [number, number] = [18, 20];
const _DEFAULT_DRYING_RH_BAND: readonly [number, number] = [55, 60];
const _DEFAULT_EQUILIBRIUM_RH_BAND: readonly [number, number] = [58, 62];
const _DEFAULT_TYPICAL_DRYING_DAYS_BAND: readonly [number, number] = [10, 14];
const _DEFAULT_EQUILIBRIUM_TARGET_HOURS = 24;

export type CuringTranslate = (
  key: CuringCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface CuringCalHandoff {
  entryId: string;
  settingsPath: string;
}

export interface RenderDryingBlockContext {
  drying: CuringDryingPayload;
  journalPath: string;
  lang: string;
  entryId?: string;
  t: CuringTranslate;
  onOpenMoreInfo: (entityId: string) => void;
}

export interface RenderCuringContextBlockContext {
  phaseDay: number | undefined;
  containers: readonly CuringContainerPayload[];
  lang: string;
  t: CuringTranslate;
}

export interface RenderJarRowContext {
  jar: CuringContainerPayload;
  sharedScale: JarGaugeScale;
  nowMs: number;
  lang: string;
  labels: Readonly<CuringCardLabels>;
  effectiveLastBurpedAt: string | null;
  calHandoff?: CuringCalHandoff | null;
  t: CuringTranslate;
  onOpenMoreInfo: (entityId: string) => void;
}

/** Normalize a two-element numeric band with fallback and optional `[0, 100]` clamping. */
export function normalizeBand(
  band: NumberBand | null | undefined,
  fallback: readonly [number, number],
  clampPct = false,
): [number, number] {
  if (
    Array.isArray(band) &&
    typeof band[0] === "number" &&
    typeof band[1] === "number" &&
    Number.isFinite(band[0]) &&
    Number.isFinite(band[1])
  ) {
    const a = clampPct ? clampPercent(band[0]) : band[0];
    const b = clampPct ? clampPercent(band[1]) : band[1];
    return a <= b ? [a, b] : [b, a];
  }
  return [fallback[0], fallback[1]];
}

/** Return a positive integer day (`>= 1`) or default to `1`. */
export function safePositiveDay(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
}

/** Return true when a curing container carries a finite live RH reading. */
export function hasLiveJarRh(
  jar: CuringContainerPayload,
): jar is CuringContainerPayload & { humidity_pct: number } {
  return (
    jar.rh_status !== "unavailable" &&
    typeof jar.humidity_pct === "number" &&
    Number.isFinite(jar.humidity_pct)
  );
}

/** Return true when a curing jar actively needs burping based on live humidity. */
export function isJarBurpDue(jar: CuringContainerPayload): boolean {
  return Boolean(jar.burp_needed) && hasLiveJarRh(jar);
}

/** Return the display label for a curing container, falling back to its container ID. */
export function displayJarName(jar: CuringContainerPayload): string {
  return cleanString(jar.name) || cleanString(jar.container_id);
}

function _renderEquilibriumStatusText(
  drying: CuringDryingPayload,
  lang: string,
  t: CuringTranslate,
): string {
  const [eqLow, eqHigh] = normalizeBand(
    drying.equilibrium_rh_band,
    _DEFAULT_EQUILIBRIUM_RH_BAND,
    true,
  );
  const lowStr = formatCompactNum(eqLow, lang);
  const highStr = formatCompactNum(eqHigh, lang);
  const limitStr = formatCompactNum(eqHigh + EQUILIBRIUM_RESET_RH_MARGIN_PCT, lang);
  switch (drying.equilibrium_state) {
    case "ready":
      return t("eq_state_ready");
    case "holding":
      return t("eq_state_holding", { low: lowStr, high: highStr });
    case "paused_intervention":
      return typeof drying.equilibrium_hours === "number" &&
        Number.isFinite(drying.equilibrium_hours) &&
        drying.equilibrium_hours > 0
        ? t("eq_state_paused_intervention")
        : t("eq_state_paused_intervention_zero");
    case "reset_high_rh":
      return t("eq_state_reset_high_rh", {
        limit: limitStr,
        low: lowStr,
        high: highStr,
      });
    case "waiting_rh":
      return t("eq_state_waiting_rh", { low: lowStr, high: highStr });
    default:
      return t("eq_state_unavailable");
  }
}

function _renderClimateCheckChip(
  kind: "temp" | "rh",
  check: CuringClimateCheck,
  lang: string,
  t: CuringTranslate,
  onOpenMoreInfo: (entityId: string) => void,
): TemplateResult {
  const label = t(kind === "temp" ? "check_temp_label" : "check_rh_label");
  const validStatus =
    check.status === "ok" || check.status === "low" || check.status === "high"
      ? check.status
      : "unavailable";
  const liveVal =
    validStatus !== "unavailable" && typeof check.value === "number" && Number.isFinite(check.value)
      ? check.value
      : null;
  const effectiveStatus = liveVal !== null ? validStatus : "unavailable";
  const valStr =
    liveVal === null
      ? t("check_unavailable")
      : kind === "temp"
        ? formatTemp(liveVal, lang)
        : formatPercent(liveVal, 1, lang);
  const [bandLow, bandHigh] = normalizeBand(
    check.band,
    kind === "temp" ? _DEFAULT_DRYING_TEMP_BAND : _DEFAULT_DRYING_RH_BAND,
    kind === "rh",
  );
  const lowStr = formatCompactNum(bandLow, lang);
  const highStr = formatCompactNum(bandHigh, lang);
  const rawUnit = cleanString(check.unit) || (kind === "temp" ? "°C" : "%");
  const unitDisplay = rawUnit === "%" ? (isGermanLang(lang) ? "\u00a0%" : "%") : ` ${rawUnit}`;
  const targetText = t("check_target_hint", {
    low: lowStr,
    high: highStr,
    unit: unitDisplay,
  });

  let icon = "mdi:help-circle-outline";
  let statusWord: string | null = null;
  if (effectiveStatus === "ok") {
    icon = "mdi:check-circle-outline";
    statusWord = t("check_ok");
  } else if (effectiveStatus === "low") {
    icon = "mdi:arrow-down-circle-outline";
    statusWord = t("check_low");
  } else if (effectiveStatus === "high") {
    icon = "mdi:arrow-up-circle-outline";
    statusWord = t("check_high");
  }
  const entityId = cleanString(check.entity_id);
  const titleText = statusWord ? `${targetText} · ${statusWord}` : targetText;
  const ariaLabel = entityId
    ? `${label} ${valStr} (${titleText})${formatDashSep(lang)}${t("open_details")}`
    : `${label} ${valStr} (${titleText})`;

  return html`
    <button
      type="button"
      class="cur-check-chip is-${effectiveStatus}"
      data-climate-check=${kind}
      ?disabled=${!entityId}
      title=${titleText}
      aria-label=${ariaLabel}
      @click=${() => onOpenMoreInfo(entityId)}
    >
      <span class="cur-check-main">
        <span class="cur-check-top">
          <span class="cur-check-lbl">${label}</span>
          <span class="cur-check-val kc-tabular">${valStr}</span>
        </span>
        <span class="cur-check-band kc-tabular">${targetText}</span>
      </span>
      <ha-icon class="cur-check-icon" icon=${icon} aria-hidden="true"></ha-icon>
    </button>
  `;
}

/** Render the drying 60/60 equilibrium readiness block, progress bar, and target-band chips. */
export function renderDryingBlock(ctx: RenderDryingBlockContext): TemplateResult {
  const { drying, journalPath, lang, entryId, t, onOpenMoreInfo } = ctx;
  const tone = equilibriumTone(drying.equilibrium_state);
  const icon = equilibriumIcon(drying.equilibrium_state);
  const statusText = _renderEquilibriumStatusText(drying, lang, t);
  const pct =
    typeof drying.equilibrium_pct === "number" && Number.isFinite(drying.equilibrium_pct)
      ? clampPercent(drying.equilibrium_pct)
      : 0;
  const eqHours =
    typeof drying.equilibrium_hours === "number" && Number.isFinite(drying.equilibrium_hours)
      ? Math.max(0, drying.equilibrium_hours)
      : Number.NaN;
  const eqTargetHours =
    typeof drying.equilibrium_target_hours === "number" &&
    Number.isFinite(drying.equilibrium_target_hours) &&
    drying.equilibrium_target_hours > 0
      ? drying.equilibrium_target_hours
      : _DEFAULT_EQUILIBRIUM_TARGET_HOURS;
  const hoursStr = formatCompactNum(eqHours, lang);
  const targetStr = formatCompactNum(eqTargetHours, lang);
  const [minDays, maxDays] = normalizeBand(
    drying.typical_days_band,
    _DEFAULT_TYPICAL_DRYING_DAYS_BAND,
  );
  const plannedDays =
    drying.planned_drying_is_custom &&
    typeof drying.planned_drying_days === "number" &&
    Number.isFinite(drying.planned_drying_days) &&
    drying.planned_drying_days > 0
      ? Math.round(drying.planned_drying_days)
      : null;
  const dryingDayRef = plannedDays
    ? t("drying_day_planned", { days: plannedDays })
    : t("drying_day_target", {
        min: Math.round(minDays),
        max: Math.round(maxDays),
      });
  const [eqLow, eqHigh] = normalizeBand(
    drying.equilibrium_rh_band,
    _DEFAULT_EQUILIBRIUM_RH_BAND,
    true,
  );
  const [rhLow, rhHigh] = normalizeBand(drying.rh_check.band, _DEFAULT_DRYING_RH_BAND, true);
  const dryingTooltip = t("drying_tooltip", {
    low: formatCompactNum(eqLow, lang),
    high: formatCompactNum(eqHigh, lang),
    limit: formatCompactNum(eqHigh + EQUILIBRIUM_RESET_RH_MARGIN_PCT, lang),
    rh_low: formatCompactNum(rhLow, lang),
    rh_high: formatCompactNum(rhHigh, lang),
  });
  const eqProgressText = drying.equilibrium_ready
    ? t("eq_ready_badge")
    : t("eq_hours_progress", { hours: hoursStr, target: targetStr });
  const ariaProgress = t("aria_eq_progress", {
    hours: hoursStr,
    target: targetStr,
    pct: Math.round(pct),
  });
  const dryingTitle = t("drying_title");
  const dryingDay = safePositiveDay(drying.drying_day);
  const eqEntityId = cleanString(drying.equilibrium_entity_id);
  const cleanEntryId = cleanString(entryId);
  const eqBtnAria = eqEntityId
    ? `${dryingTitle}${formatDashSep(lang)}${t("open_details")}`
    : dryingTitle;

  return html`
    <div class="cur-drying" data-drying-block="true">
      <div class="cur-drying-head">
        <div class="cur-drying-left">
          <span class="kc-icon-circle is-${tone}" aria-hidden="true">
            <ha-icon icon=${icon}></ha-icon>
          </span>
          <div class="cur-drying-titles">
            <div class="cur-title-row">
              <button
                type="button"
                class="cur-drying-ident"
                data-drying-eq-btn="true"
                ?disabled=${!eqEntityId}
                title=${eqEntityId ? t("open_details") : nothing}
                aria-label=${eqBtnAria}
                @click=${() => onOpenMoreInfo(eqEntityId)}
              >
                <span class="cur-drying-title">${dryingTitle}</span>
                ${
                  eqEntityId
                    ? html`<ha-icon class="kc-drill-icon cur-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                    : nothing
                }
              </button>
              <kc-tooltip
                .text=${dryingTooltip}
                .label=${t("drying_tooltip_label")}
              ></kc-tooltip>
            </div>
            <span class="cur-drying-sub">${statusText}</span>
          </div>
        </div>
        <div class="cur-day-meta kc-tabular">
          <span class="cur-day-val">${t("drying_day", { day: dryingDay })}</span>
          <span class="cur-day-ref">${dryingDayRef}</span>
        </div>
      </div>

      <div class="cur-eq-progress">
        <div
          class="cur-eq-track"
          role="progressbar"
          aria-label=${ariaProgress}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${Math.round(pct)}
          aria-valuetext=${eqProgressText}
        >
          <div
            class="cur-eq-fill is-${tone} ${pct > 0 ? "has-progress" : ""}"
            style="width: ${pct.toFixed(1)}%"
          ></div>
        </div>
        <span class="cur-eq-hours kc-tabular ${drying.equilibrium_ready ? "is-ok" : ""}">
          ${
            drying.equilibrium_ready
              ? html`<ha-icon icon="mdi:check-circle" aria-hidden="true"></ha-icon>`
              : nothing
          }
          <span>${eqProgressText}</span>
        </span>
      </div>

      <div class="cur-checks">
        ${_renderClimateCheckChip("temp", drying.temp_check, lang, t, onOpenMoreInfo)}
        ${_renderClimateCheckChip("rh", drying.rh_check, lang, t, onOpenMoreInfo)}
      </div>

      ${
        drying.equilibrium_ready && journalPath
          ? html`
              <div class="cur-next-step">
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-open-run="true"
                  @click=${() => {
                    requestRunHandoff({
                      ...(cleanEntryId ? { entryId: cleanEntryId } : {}),
                      tab: "overview",
                      scrollTo: "lifecycle",
                    });
                    navigateToLovelacePath(journalPath);
                  }}
                >
                  <span>${t("eq_next_step_btn")}</span>
                  <ha-icon
                    class="kc-drill-icon cur-next-chev"
                    icon="mdi:chevron-right"
                    aria-hidden="true"
                  ></ha-icon>
                </button>
              </div>
            `
          : nothing
      }
    </div>
  `;
}

/** Render the curing phase day/week context header with burping cadence guidance. */
export function renderCuringContextBlock(ctx: RenderCuringContextBlockContext): TemplateResult {
  const { phaseDay, containers, lang, t } = ctx;
  const safeDay = safePositiveDay(phaseDay);
  const week = computeCuringWeek(safeDay);
  const cadence = week <= 2 ? t("curing_cadence_early") : t("curing_cadence_late");
  const [lowRh, highRh] = normalizeBand(
    containers[0]?.target_rh_band,
    _DEFAULT_EQUILIBRIUM_RH_BAND,
    true,
  );
  const lowStr = formatCompactNum(lowRh, lang);
  const highStr = formatCompactNum(highRh, lang);
  return html`
    <div class="cur-drying" data-curing-context="true">
      <div class="cur-drying-head">
        <div class="cur-drying-left">
          <span class="kc-icon-circle is-ok" aria-hidden="true">
            <ha-icon icon="mdi:bottle-tonic-outline"></ha-icon>
          </span>
          <div class="cur-drying-titles">
            <div class="cur-title-row">
              <span class="cur-drying-title">${t("curing_title")}</span>
              <kc-tooltip
                .text=${t("curing_tooltip", { low: lowStr, high: highStr })}
                .label=${t("curing_tooltip_label")}
              ></kc-tooltip>
            </div>
            <span class="cur-drying-sub">${cadence}</span>
          </div>
        </div>
        <div class="cur-day-meta kc-tabular">
          <span class="cur-day-val">${t("drying_day", { day: safeDay })}</span>
          <span class="cur-day-ref">${t("curing_week", { week })}</span>
        </div>
      </div>
    </div>
  `;
}

/** Render one curing container card with RH/temp readouts, shared bullet gauge, age, and calibration badges. */
export function renderJarRow(ctx: RenderJarRowContext): TemplateResult {
  const {
    jar,
    sharedScale,
    nowMs,
    lang,
    labels,
    effectiveLastBurpedAt,
    calHandoff,
    t,
    onOpenMoreInfo,
  } = ctx;
  const jarName = displayJarName(jar);
  const tone = jarStatusTone(jar.rh_status);
  const statusIcon = jarStatusIcon(jar.rh_status);
  const statusLabel = t(jarStatusLabelKey(jar.rh_status));
  const burpDue = isJarBurpDue(jar);
  const gauge = computeJarGauge(
    jar.humidity_pct,
    jar.target_rh_band,
    jar.burp_alert_rh_pct,
    jar.rh_status,
    sharedScale,
  );

  const rhText = hasLiveJarRh(jar) ? formatPercent(jar.humidity_pct, 1, lang) : "—";
  const lowStr = formatCompactNum(gauge.targetLow, lang);
  const highStr = formatCompactNum(gauge.targetHigh, lang);
  const burpStr = formatCompactNum(gauge.burpThreshold, lang);
  const targetBandText = t("jar_target_band", { low: lowStr, high: highStr });
  const burpThresholdText = t("jar_burp_threshold", { threshold: burpStr });
  const openDetails = t("open_details");

  const burpEntity = cleanString(jar.entities?.burp_needed);
  const humidityEntity = cleanString(jar.entities?.humidity);
  const tempEntity = cleanString(jar.entities?.temperature);

  const ariaGauge = t("aria_jar_gauge", {
    name: jarName,
    value: rhText,
    status: statusLabel,
    low: lowStr,
    high: highStr,
    threshold: burpStr,
  });
  const ariaRhBtn = humidityEntity
    ? t("aria_jar_rh_btn", {
        name: jarName,
        value: rhText,
        status: statusLabel,
        details: openDetails,
      })
    : t("aria_jar_rh_readonly", {
        name: jarName,
        value: rhText,
        status: statusLabel,
      });
  const ariaStatusBtn = t("aria_jar_status_btn", {
    name: jarName,
    status: statusLabel,
    details: openDetails,
  });

  const rhValueClass = tone === "muted" ? "is-muted" : "";
  const lastBurpedAge = formatRelativeBurpAge(effectiveLastBurpedAt, nowMs, labels);

  const liveTemp =
    typeof jar.temperature_c === "number" && Number.isFinite(jar.temperature_c)
      ? jar.temperature_c
      : null;
  const tempValText = liveTemp !== null ? formatTemp(liveTemp, lang) : "—";
  const ariaTempBtn =
    liveTemp !== null
      ? tempEntity
        ? t("aria_jar_temp_btn", {
            name: jarName,
            value: tempValText,
            details: openDetails,
          })
        : t("aria_jar_temp_readonly", {
            name: jarName,
            value: tempValText,
          })
      : `${jarName}: ${t("jar_temp_unavailable")}${tempEntity ? `${formatDashSep(lang)}${openDetails}` : ""}`;

  const rhCalOffset =
    typeof jar.rh_calibration_offset === "number" &&
    Number.isFinite(jar.rh_calibration_offset) &&
    jar.rh_calibration_offset !== 0
      ? jar.rh_calibration_offset
      : null;
  const tempCalOffset =
    typeof jar.temp_calibration_offset === "number" &&
    Number.isFinite(jar.temp_calibration_offset) &&
    jar.temp_calibration_offset !== 0
      ? jar.temp_calibration_offset
      : null;
  const calDue = jar.calibration_due === true;
  const hasCalInfo = rhCalOffset !== null || tempCalOffset !== null || calDue;
  const calBadgeParts: string[] = [];
  const calTipParts: string[] = [];
  if (rhCalOffset !== null) {
    const rhOffStr = formatSignedOffset(rhCalOffset, "%", lang, 1);
    calBadgeParts.push(rhOffStr);
    if (typeof jar.rh_raw_pct === "number" && Number.isFinite(jar.rh_raw_pct)) {
      calTipParts.push(
        t("jar_cal_tooltip", {
          raw: formatPercent(jar.rh_raw_pct, 1, lang),
          corrected: rhText,
          offset: rhOffStr,
        }),
      );
    } else {
      calTipParts.push(t("jar_cal_offset_badge", { offset: rhOffStr }));
    }
  }
  if (tempCalOffset !== null) {
    const tempOffStr = formatSignedOffset(tempCalOffset, "°C", lang, 1);
    calBadgeParts.push(tempOffStr);
    if (typeof jar.temp_raw_c === "number" && Number.isFinite(jar.temp_raw_c)) {
      calTipParts.push(
        t("jar_cal_tooltip", {
          raw: formatTemp(jar.temp_raw_c, lang),
          corrected: tempValText,
          offset: tempOffStr,
        }),
      );
    } else {
      calTipParts.push(t("jar_cal_offset_badge", { offset: tempOffStr }));
    }
  }
  const calBadgeLabel =
    calBadgeParts.length > 0
      ? t("jar_cal_offset_badge", { offset: calBadgeParts.join(" · ") })
      : "";
  const calTooltipText = calTipParts.join(" · ");
  const calDueTooltip = isGermanLang(lang)
    ? "Sensorkalibrierung ist über 12 Monate alt – im Einstellungs-Hub → Sensoren & Positionierung neu kalibrieren."
    : "Sensor calibration is over 12 months old — recalibrate in Settings Hub → Sensors & Placement.";
  const calDueBadgeText = t("jar_cal_due_badge");

  return html`
    <div
      class="cur-jar ${burpDue ? "is-burp-needed" : ""}"
      data-jar-id=${jar.container_id}
      data-jar-status=${jar.rh_status}
    >
      <div class="cur-jar-head">
        <div class="cur-jar-ident">
          <ha-icon
            class="cur-jar-icon is-${tone}"
            icon="mdi:bottle-tonic-outline"
            aria-hidden="true"
          ></ha-icon>
          <span class="cur-jar-name" title=${jarName}>${jarName}</span>
        </div>

        ${
          burpEntity
            ? html`
                <button
                  type="button"
                  class="kc-chip cur-status-pill is-${tone}"
                  data-jar-status-pill=${jar.container_id}
                  aria-label=${ariaStatusBtn}
                  title=${openDetails}
                  @click=${() => onOpenMoreInfo(burpEntity)}
                >
                  <ha-icon icon=${statusIcon} aria-hidden="true"></ha-icon>
                  <span>${statusLabel}</span>
                  <ha-icon
                    class="kc-drill-icon cur-drill-icon"
                    icon="mdi:open-in-new"
                    aria-hidden="true"
                  ></ha-icon>
                </button>
              `
            : html`
                <span
                  class="kc-chip cur-status-pill is-${tone}"
                  data-jar-status-pill=${jar.container_id}
                >
                  <ha-icon icon=${statusIcon} aria-hidden="true"></ha-icon>
                  <span>${statusLabel}</span>
                </span>
              `
        }
      </div>

      <div class="cur-jar-metrics">
        <div class="cur-jar-left">
          <button
            type="button"
            class="cur-jar-rh-btn kc-tabular ${rhValueClass}"
            data-jar-rh=${jar.container_id}
            ?disabled=${!humidityEntity}
            aria-label=${ariaRhBtn}
            title=${humidityEntity ? openDetails : nothing}
            @click=${() => onOpenMoreInfo(humidityEntity)}
          >
            <span>${rhText}</span>
            ${
              humidityEntity
                ? html`<ha-icon class="kc-drill-icon cur-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                : nothing
            }
          </button>
          ${
            jar.has_temp_sensor
              ? html`
                  <button
                    type="button"
                    class="cur-jar-temp-btn kc-tabular ${liveTemp === null ? "is-unavailable" : ""}"
                    data-jar-temp=${jar.container_id}
                    ?disabled=${!tempEntity}
                    aria-label=${ariaTempBtn}
                    title=${liveTemp === null ? t("jar_temp_unavailable") : tempEntity ? openDetails : nothing}
                    @click=${() => onOpenMoreInfo(tempEntity)}
                  >
                    <ha-icon icon="mdi:thermometer" aria-hidden="true"></ha-icon>
                    <span>${tempValText}</span>
                    ${
                      tempEntity
                        ? html`<ha-icon class="kc-drill-icon cur-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                        : nothing
                    }
                  </button>
                `
              : nothing
          }
        </div>
        <span class="cur-jar-target kc-tabular">
          <span>${targetBandText}</span>
          <span class="cur-jar-target-sep" aria-hidden="true">·</span>
          <span class="cur-jar-target-burp ${burpDue ? "is-alert" : ""}">
            ${burpThresholdText}
          </span>
        </span>
      </div>

      ${renderBulletGauge({
        wrapperClass: humidityEntity ? "cur-gauge is-clickable" : "cur-gauge",
        ariaLabel: ariaGauge,
        title: ariaGauge,
        onClick: humidityEntity ? () => onOpenMoreInfo(humidityEntity) : undefined,
        zones: [
          { widthPct: gauge.tooDryPct, className: "cur-gauge-too-dry" },
          { leftPct: gauge.burpPct, className: "cur-gauge-danger" },
        ],
        band: gauge.widthPct > 0 ? { leftPct: gauge.lowPct, widthPct: gauge.widthPct } : null,
        ticks: [{ leftPct: gauge.burpPct, className: "cur-gauge-burp-tick" }],
        needlePct: gauge.needlePct,
        needleClass: `cur-gauge-needle is-${tone}`,
        decimals: 1,
      })}

      ${
        lastBurpedAge
          ? html`
              <div class="cur-jar-meta kc-tabular" data-jar-last-burped=${jar.container_id}>
                <ha-icon icon="mdi:history" aria-hidden="true"></ha-icon>
                <span>${t("jar_last_burped", { age: lastBurpedAge })}</span>
              </div>
            `
          : nothing
      }

      ${
        hasCalInfo
          ? html`
              <div class="cur-jar-cal-row" data-jar-cal=${jar.container_id}>
                ${
                  calBadgeLabel
                    ? html`
                        <span
                          class="kc-chip is-compact is-info has-tip cur-cal-chip"
                          data-jar-cal-offset=${jar.container_id}
                        >
                          <span>${calBadgeLabel}</span>
                          <kc-tooltip
                            class="kc-chip-tip"
                            .text=${calTooltipText}
                            .label=${`${jarName}: ${calBadgeLabel}`}
                          ></kc-tooltip>
                        </span>
                      `
                    : nothing
                }
                ${
                  calDue
                    ? html`
                        ${
                          calHandoff
                            ? html`
                                <span
                                  class="kc-chip is-compact is-warn has-tip is-interactive cur-cal-due-chip"
                                  data-jar-cal-due=${jar.container_id}
                                >
                                  <button
                                    type="button"
                                    class="kc-chip-main"
                                    data-action="open-calibration-settings"
                                    aria-label=${`${calDueBadgeText}: ${jarName}`}
                                    title=${calDueTooltip}
                                    @click=${() => {
                                      requestSettingsHandoff({
                                        ...(calHandoff.entryId
                                          ? { scopeId: calHandoff.entryId }
                                          : {}),
                                        groupKey: "sensors_placement",
                                      });
                                      navigateToLovelacePath(calHandoff.settingsPath);
                                    }}
                                  >
                                    <ha-icon icon="mdi:calendar-alert" aria-hidden="true"></ha-icon>
                                    <span>${calDueBadgeText}</span>
                                    <ha-icon
                                      class="kc-drill-icon"
                                      icon="mdi:chevron-right"
                                      aria-hidden="true"
                                    ></ha-icon>
                                  </button>
                                  <kc-tooltip
                                    class="kc-chip-tip"
                                    .text=${calDueTooltip}
                                    .label=${`${jarName}: ${calDueBadgeText}`}
                                  ></kc-tooltip>
                                </span>
                              `
                            : html`
                                <span
                                  class="kc-chip is-compact is-warn has-tip cur-cal-due-chip"
                                  data-jar-cal-due=${jar.container_id}
                                  title=${calDueTooltip}
                                >
                                  <ha-icon icon="mdi:calendar-alert" aria-hidden="true"></ha-icon>
                                  <span>${calDueBadgeText}</span>
                                  <kc-tooltip
                                    class="kc-chip-tip"
                                    .text=${calDueTooltip}
                                    .label=${`${jarName}: ${calDueBadgeText}`}
                                  ></kc-tooltip>
                                </span>
                              `
                        }
                      `
                    : nothing
                }
              </div>
            `
          : nothing
      }

      ${
        jar.rh_status === "too_dry"
          ? html`
              <div class="cur-jar-hint">
                <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                <span>${t("jar_too_dry_hint")}</span>
              </div>
            `
          : nothing
      }
    </div>
  `;
}

/** Render the compact RH bullet-gauge legend row beneath the container list. */
export function renderGaugeLegend(
  containers: readonly CuringContainerPayload[],
  lang: string,
  t: CuringTranslate,
): TemplateResult {
  const [lowRh, highRh] = normalizeBand(
    containers[0]?.target_rh_band,
    _DEFAULT_EQUILIBRIUM_RH_BAND,
    true,
  );
  const lowStr = formatCompactNum(lowRh, lang);
  const highStr = formatCompactNum(highRh, lang);
  return html`
    <div class="cur-gauge-legend kc-tabular" data-gauge-legend="true">
      <span class="cur-legend-item">
        <span class="cur-legend-swatch is-too-dry" aria-hidden="true"></span>
        <span>${t("gauge_legend_too_dry")}</span>
      </span>
      <span class="cur-legend-item">
        <span class="cur-legend-swatch is-optimal" aria-hidden="true"></span>
        <span>${t("gauge_legend_optimal", { low: lowStr, high: highStr })}</span>
      </span>
      <span class="cur-legend-item">
        <span class="cur-legend-swatch is-burp" aria-hidden="true"></span>
        <span>${t("gauge_legend_burp")}</span>
      </span>
    </div>
  `;
}
