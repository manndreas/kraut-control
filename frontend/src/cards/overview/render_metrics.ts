/**
 * Target-band climate KPI tiles and contextual light/drying/curing/stability
 * meta footer renderers for `custom:kraut-control-overview-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { OverviewCardI18nKey } from "../../generated/i18n/overview_card.ts";
import { formatCompactDecimal, formatDashSep } from "../../shared/format.ts";
import { optText, safeNonNegativeInt } from "../../shared/guards.ts";
import { stabilityTone } from "../../shared/phases.ts";
import type {
  GrowboxOverviewPayload,
  OverviewMetricPayload,
  OverviewMetricStatus,
} from "../../types.ts";
import {
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewStabilityPct,
  formatOverviewTargetBandParts,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
} from "./helpers.ts";

export type OverviewTranslate = (
  key: OverviewCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface RenderOverviewMetricTileContext {
  metric: "temp" | "rh" | "vpd";
  item: OverviewMetricPayload;
  lang: string;
  t: OverviewTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

export interface RenderOverviewMetaFooterContext {
  data: GrowboxOverviewPayload;
  lang: string;
  t: OverviewTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

const _METRIC_STATUS_I18N_KEYS: Readonly<Record<OverviewMetricStatus, OverviewCardI18nKey>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<OverviewMetricStatus, OverviewCardI18nKey>, {
      in_range: "status_in_range",
      below: "status_below",
      above: "status_above",
      above_ceiling: "status_above_ceiling",
      unavailable: "status_unavailable",
      neutral: "status_neutral",
    } as const satisfies Readonly<Record<OverviewMetricStatus, OverviewCardI18nKey>>),
  );

function _isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function _normalizeMetricStatus(rawStatus: unknown, value: unknown): OverviewMetricStatus {
  if (typeof rawStatus === "string") {
    const normalized = rawStatus.trim().toLowerCase();
    if (Object.hasOwn(_METRIC_STATUS_I18N_KEYS, normalized)) {
      return normalized as OverviewMetricStatus;
    }
  }
  return _isFiniteNumber(value) ? "neutral" : "unavailable";
}

/** Render one clickable Temp/RH/VPD KPI tile with target band and shape+color status icon. */
export function renderOverviewMetricTile(ctx: RenderOverviewMetricTileContext): TemplateResult {
  const { metric, item, lang, t, onOpenMoreInfo } = ctx;
  const labelKey: OverviewCardI18nKey =
    metric === "temp" ? "kpi_temp" : metric === "rh" ? "kpi_rh" : "kpi_vpd";
  const status = _normalizeMetricStatus(item.status, item.value);
  const statusKey = _METRIC_STATUS_I18N_KEYS[status];
  const statusIcon = overviewMetricStatusIcon(status);
  const valStr =
    status === "unavailable" ? "—" : formatOverviewMetricValue(metric, item.value, lang);
  const bandParts = formatOverviewTargetBandParts(metric, item.target_band, lang);
  const entityId = optText(item.entity_id);

  let targetContent: TemplateResult | string;
  let targetAria: string;
  if (status === "above_ceiling" && _isFiniteNumber(item.hard_max)) {
    const maxStr = t("target_max", {
      max: formatCompactDecimal(item.hard_max, 1, lang),
    });
    if (bandParts) {
      targetContent = html`<span class="ov-kpi-ceil-band"
          >${bandParts.range}<span class="ov-kpi-target-unit">${bandParts.unit}</span></span
        ><span class="ov-kpi-ceil-sep"> · </span><span class="ov-kpi-ceil-max">${maxStr}</span>`;
      targetAria = `${bandParts.range}${bandParts.unit}, ${maxStr}`;
    } else {
      targetContent = maxStr;
      targetAria = maxStr;
    }
  } else if (bandParts) {
    targetContent = html`${bandParts.range}<span class="ov-kpi-target-unit">${bandParts.unit}</span>`;
    targetAria = `${bandParts.range}${bandParts.unit}`;
  } else if (status === "unavailable") {
    targetContent = t("status_unavailable");
    targetAria = targetContent;
  } else {
    targetContent = t("status_neutral");
    targetAria = targetContent;
  }

  const metricLabel = t(labelKey);
  const statusLabel = t(statusKey);
  // Keep visible metric, value, and target band contiguous at the start (WCAG 2.5.3 Label in Name).
  const kpiAriaLabel =
    targetAria !== statusLabel
      ? `${metricLabel} ${valStr}, ${targetAria}, ${statusLabel}`
      : `${metricLabel} ${valStr}, ${statusLabel}`;

  return html`
    <button
      type="button"
      class="kc-kpi-tile ov-kpi is-${status}"
      data-kpi=${metric}
      data-kpi-status=${status}
      ?disabled=${!entityId}
      title=${entityId ? `${metricLabel}: ${statusLabel}${formatDashSep(lang)}${t("open_details")}` : `${metricLabel}: ${statusLabel}`}
      aria-label=${kpiAriaLabel}
      @click=${() => onOpenMoreInfo(entityId)}
    >
      <span class="kc-kpi-top ov-kpi-top">
        <span class="ov-kpi-label">${metricLabel}</span>
        ${
          statusIcon
            ? html`<ha-icon
                class="ov-kpi-status-icon is-${status}"
                icon=${statusIcon}
                aria-hidden="true"
              ></ha-icon>`
            : nothing
        }
      </span>
      <span class="kc-kpi-val ov-kpi-val">${valStr}</span>
      <span class="ov-kpi-target kc-tabular">${targetContent}</span>
    </button>
  `;
}

function _renderCuringFooterBtn(
  cur: NonNullable<GrowboxOverviewPayload["curing"]>,
  lang: string,
  t: OverviewTranslate,
  onOpenMoreInfo: (entityId: string | null | undefined) => void,
): TemplateResult {
  const containerCount = safeNonNegativeInt(cur.container_count);
  const burpCount = safeNonNegativeInt(cur.burp_needed_count);
  const curEid = optText(cur.entity_id);
  const jarLabel =
    containerCount === 1
      ? t("curing_jar_singular")
      : t("curing_jar_plural", { count: containerCount });
  const rhRange = formatOverviewCuringRange(cur.min_rh_pct, cur.max_rh_pct, lang);
  const curingText = rhRange ? `${jarLabel} · ${rhRange}` : jarLabel;
  // Derive availability directly from rhRange so null/non-finite min_rh_pct never renders green.
  const toneCls = burpCount > 0 ? "is-burp" : rhRange !== null ? "is-ok" : "is-unavail";
  return html`
    <button
      type="button"
      class="ov-meta-btn ov-meta-curing ${toneCls} kc-tabular"
      data-meta="curing"
      ?disabled=${!curEid}
      title=${curEid ? t("open_details") : nothing}
      @click=${() => onOpenMoreInfo(curEid)}
    >
      <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
      <span>${curingText}</span>
      ${
        curEid
          ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
          : nothing
      }
    </button>
  `;
}

/** Render the 1-line contextual meta footer (Light / Drying / Curing + Climate Stability). */
export function renderOverviewMetaFooter(ctx: RenderOverviewMetaFooterContext): TemplateResult {
  const { data, lang, t, onOpenMoreInfo } = ctx;
  let leftSlot: TemplateResult | typeof nothing = nothing;
  const activeCuring =
    data.curing && safeNonNegativeInt(data.curing.container_count) > 0 ? data.curing : null;
  // During Curing, prefer curing jars over the locked-off grow light unless the lamp is unexpectedly ON.
  const preferCuringOverLight =
    data.phase === "curing" && !(data.light && !data.light.unavailable && data.light.is_on);

  if (data.drying) {
    const dry = data.drying;
    const isReady = Boolean(dry.equilibrium_ready);
    const dryEid = optText(dry.entity_id);
    const dryText = isReady
      ? t("drying_ready")
      : t("drying_eq", {
          hours: formatOverviewHours(dry.equilibrium_hours, lang),
          target: formatOverviewHours(dry.equilibrium_target_hours, lang),
        });
    leftSlot = html`
      <button
        type="button"
        class="ov-meta-btn ov-meta-drying ${isReady ? "is-ready" : "is-holding"} kc-tabular"
        data-meta="drying"
        ?disabled=${!dryEid}
        title=${dryEid ? t("open_details") : nothing}
        @click=${() => onOpenMoreInfo(dryEid)}
      >
        <ha-icon
          icon=${isReady ? "mdi:check-decagram-outline" : "mdi:scale-balance"}
          aria-hidden="true"
        ></ha-icon>
        <span>${dryText}</span>
        ${
          dryEid
            ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
            : nothing
        }
      </button>
    `;
  } else if (activeCuring && preferCuringOverLight) {
    leftSlot = _renderCuringFooterBtn(activeCuring, lang, t, onOpenMoreInfo);
  } else if (data.light) {
    const lt = data.light;
    const lightEid = optText(lt.entity_id);
    const isOffDuringDay = !lt.unavailable && !lt.is_on && lt.scheduled_is_on === true;
    const stateCls = lt.unavailable
      ? "is-unavail"
      : lt.is_on
        ? "is-on"
        : isOffDuringDay
          ? "is-off"
          : "is-dark";
    const icon = lt.unavailable
      ? "mdi:lightbulb-alert-outline"
      : lt.is_on
        ? "mdi:white-balance-sunny"
        : isOffDuringDay
          ? "mdi:lightbulb-off-outline"
          : "mdi:weather-night";
    const lightPct =
      lt.is_dimmable && _isFiniteNumber(lt.level_pct)
        ? Math.min(100, Math.max(0, Math.round(lt.level_pct)))
        : null;
    const text = lt.unavailable
      ? t("light_unavailable")
      : lt.is_on
        ? lightPct !== null
          ? t("light_on_pct", { pct: lightPct })
          : t("light_on")
        : isOffDuringDay
          ? t("light_off")
          : t("light_dark");
    leftSlot = html`
      <button
        type="button"
        class="ov-meta-btn ov-meta-light ${stateCls} kc-tabular"
        data-meta="light"
        ?disabled=${!lightEid}
        title=${lightEid ? t("open_details") : nothing}
        @click=${() => onOpenMoreInfo(lightEid)}
      >
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span>${text}</span>
        ${
          lightEid
            ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
            : nothing
        }
      </button>
    `;
  } else if (activeCuring) {
    leftSlot = _renderCuringFooterBtn(activeCuring, lang, t, onOpenMoreInfo);
  }

  const hasStability = _isFiniteNumber(data.stability_current_pct);
  const stabTone = hasStability ? stabilityTone(data.stability_level ?? undefined) : "muted";
  const stabIcon = overviewStabilityIcon(stabTone);
  const stabPct = formatOverviewStabilityPct(data.stability_current_pct, lang);
  const stabEid = optText(data.entities?.stability_score);

  return html`
    <div class="ov-meta-row">
      ${leftSlot}
      <button
        type="button"
        class="ov-meta-btn ov-meta-stability kc-tabular"
        data-meta="stability"
        ?disabled=${!stabEid}
        title=${stabEid ? t("open_details") : nothing}
        @click=${() => onOpenMoreInfo(stabEid)}
      >
        <ha-icon class="ov-stab-icon is-${stabTone}" icon=${stabIcon} aria-hidden="true"></ha-icon>
        <span>${t("stability_label", { pct: stabPct })}</span>
        ${
          stabEid
            ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
            : nothing
        }
      </button>
    </div>
  `;
}
