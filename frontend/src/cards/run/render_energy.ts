/**
 * Energy consumption, electricity cost forecast, live power pill, paired
 * run/forecast KPI tiles, compact lifetime row, and role breakdown renderers
 * for `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import { formatDashSep, formatGeneticsLabel, formatInteger } from "../../shared/format.ts";
import type {
  RunEnergyPayload,
  RunEnergyRoleItem,
  RunForecastMethod,
  RunOverviewPayload,
} from "../../types.ts";
import {
  formatCurrency,
  formatEnergyKwh,
  formatRolePercent,
  formatTariff,
  formatWatts,
  roleEnergyColor,
} from "./helpers.ts";

export type RunTranslate = (
  key: RunCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface RenderEnergyBlockContext {
  data: RunOverviewPayload;
  energy: RunEnergyPayload;
  lang: string;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  onEditTariff?: (() => void) | null;
}

interface EnergyTileOptions {
  kpiKey: string;
  label: string;
  value: string;
  sub?: string;
  range?: string;
  muted?: boolean;
  entityId: string | null;
  title?: string;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

interface ForecastPresentation {
  value: string;
  sub: string;
  range: string;
  muted: boolean;
  title: string;
}

interface EnergyKwhItemOptions {
  kpiKey: "run_energy" | "lifetime_energy";
  label: string;
  value: string;
  entityId: string | null;
  openHint: string;
  lang: string;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

interface NormalizedRoleItem {
  role: string;
  label: string;
  color: string;
  pctText: string;
  barWidthPct: string;
  title: string;
}

const _FORECAST_METHOD_RECORD: Readonly<Record<RunForecastMethod, RunCardI18nKey>> = {
  light_index: "forecast_method_light_index",
  phase_history: "forecast_method_phase_history",
  dim_curve: "forecast_method_dim_curve",
  actual_final: "forecast_method_actual_final",
  rolling_30d: "forecast_method_rolling_30d",
};

// Copy the exhaustive key record into a Map so unknown strings and Object.prototype keys never match.
const _FORECAST_METHOD_KEYS: ReadonlyMap<string, RunCardI18nKey> = new Map(
  Object.entries(_FORECAST_METHOD_RECORD),
);

/** Map a forecast model identifier to its localized label key, ignoring unknown or prototype keys. */
export function forecastMethodLabelKey(
  method: RunForecastMethod | string | null | undefined,
): RunCardI18nKey | null {
  return typeof method === "string" ? (_FORECAST_METHOD_KEYS.get(method) ?? null) : null;
}

function _optText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function _optAttr(value: string | null | undefined): string | typeof nothing {
  return _optText(value) ?? nothing;
}

function _nonNegativeFinite(value: number | null | undefined): number | null {
  // Adding 0 normalizes -0 to +0 so downstream comparisons and formatters stay sign-clean.
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value + 0 : null;
}

function _normalizeRemainingDays(value: number | null | undefined): number | null {
  const days = _nonNegativeFinite(value);
  if (days === null) return null;
  if (days === 0) return 0;
  // Floor positive fractional days to 1 so remaining horizon never rounds down to "~0 d left".
  return Math.max(1, Math.round(days));
}

function _joinTitleParts(parts: readonly (string | null | undefined)[]): string {
  const clean: string[] = [];
  for (const part of parts) {
    const trimmed = _optText(part);
    if (trimmed) clean.push(trimmed);
  }
  return clean.join(" · ");
}

function _renderEnergyTile(opts: EnergyTileOptions): TemplateResult {
  const { entityId } = opts;
  const clickable = entityId !== null;
  const content = html`
    <span class="kc-kpi-top">
      <span class="run-kpi-lbl">${opts.label}</span>
      ${
        clickable
          ? html`<ha-icon
              class="kc-drill-icon run-open-icon"
              icon="mdi:open-in-new"
              aria-hidden="true"
            ></ha-icon>`
          : nothing
      }
    </span>
    <span class="kc-kpi-val run-kpi-val kc-tabular ${opts.muted ? "is-muted" : ""}">${opts.value}</span>
    ${opts.range ? html`<span class="run-kpi-range kc-tabular">${opts.range}</span>` : nothing}
    ${opts.sub ? html`<span class="run-kpi-sub kc-tabular">${opts.sub}</span>` : nothing}
  `;

  if (!clickable) {
    return html`
      <div
        class="kc-kpi-tile run-kpi-tile is-static"
        data-kpi=${opts.kpiKey}
        title=${_optAttr(opts.title)}
      >
        ${content}
      </div>
    `;
  }

  return html`
    <button
      type="button"
      class="kc-kpi-tile run-kpi-tile"
      data-kpi=${opts.kpiKey}
      title=${_optAttr(opts.title)}
      @click=${() => opts.onOpenMoreInfo(entityId)}
    >
      ${content}
    </button>
  `;
}

function _resolveForecastPresentation(
  energy: RunEnergyPayload,
  tariffHint: string,
  openHint: string,
  projectedCostEntityId: string | null,
  lang: string,
  t: RunTranslate,
  isRolling30d: boolean,
): ForecastPresentation {
  const titleParts: Array<string | null> = [tariffHint];
  const projectedCost = _nonNegativeFinite(energy.projected_cost);
  const warmupHours = _nonNegativeFinite(energy.warmup_remaining_hours);
  let value: string;
  let sub = "";
  let range = "";
  let muted = false;

  if (energy.warmup_complete && projectedCost !== null) {
    value = formatCurrency(projectedCost, energy.currency, lang);
    const remainingDays = _normalizeRemainingDays(energy.assumed_remaining_days);
    const lowCost = _nonNegativeFinite(energy.projected_cost_low);
    const highCost = _nonNegativeFinite(energy.projected_cost_high);

    if (
      remainingDays !== null &&
      remainingDays > 0 &&
      lowCost !== null &&
      highCost !== null &&
      highCost > lowCost
    ) {
      const lowStr = formatCurrency(lowCost, energy.currency, lang);
      const highStr = formatCurrency(highCost, energy.currency, lang);
      // Skip identical rounded bounds (e.g. 68.921..68.924 -> "€68.92–€68.92").
      if (lowStr !== highStr) {
        range = t("cost_range_hint", { low: lowStr, high: highStr });
        titleParts.push(range);
      }
    }

    const projectedKwh = _nonNegativeFinite(energy.projected_total_kwh);
    if (projectedKwh !== null) {
      titleParts.push(
        t(isRolling30d ? "cost_rolling_30d_kwh_hint" : "cost_projected_kwh_hint", {
          kwh: formatEnergyKwh(projectedKwh, lang),
        }),
      );
    }

    const methodKey = forecastMethodLabelKey(energy.forecast_method);
    if (methodKey) {
      titleParts.push(t(methodKey));
    }

    if (isRolling30d) {
      const avgDailyCost = _nonNegativeFinite(energy.avg_daily_cost);
      if (avgDailyCost !== null) {
        sub = t("cost_rolling_30d_sub", {
          daily: formatCurrency(avgDailyCost, energy.currency, lang),
        });
      }
    } else if (remainingDays === 0) {
      sub = t("cost_forecast_final");
    } else if (remainingDays !== null) {
      const avgDailyCost = _nonNegativeFinite(energy.avg_daily_cost);
      if (avgDailyCost !== null) {
        const daily = formatCurrency(avgDailyCost, energy.currency, lang);
        sub =
          remainingDays === 1
            ? t("cost_daily_hint_one", { daily })
            : t("cost_daily_hint", {
                daily,
                days: formatInteger(remainingDays, lang),
              });
      }
    }
  } else if (warmupHours !== null && warmupHours > 0) {
    value = t("cost_warmup", {
      hours: formatInteger(Math.ceil(warmupHours), lang),
    });
    sub = t("cost_warmup_hint");
    muted = true;
  } else {
    value = t("cost_no_usage");
    sub = t("cost_no_usage_hint");
    muted = true;
  }

  if (projectedCostEntityId) {
    titleParts.push(openHint);
  }

  return {
    value,
    sub,
    range,
    muted,
    title: _joinTitleParts(titleParts),
  };
}

function _renderLivePowerPill(
  energy: RunEnergyPayload,
  openHint: string,
  lang: string,
  t: RunTranslate,
  onOpenMoreInfo: (entityId: string | null | undefined) => void,
): TemplateResult | typeof nothing {
  const entityId = _optText(energy.live_power_entity_id);

  // Explicit backend unavailability takes precedence so stale or zero readings never mask an offline sensor.
  if (energy.live_power_unavailable) {
    const unavailHint = t("live_power_unavailable_hint");
    const unavailTitle = _joinTitleParts(entityId ? [unavailHint, openHint] : [unavailHint]);
    const inner = html`
      <ha-icon
        class="run-watt-icon is-error"
        icon="mdi:flash-off"
        aria-hidden="true"
      ></ha-icon>
      <span>${t("live_power_unavailable")}</span>
    `;
    return entityId
      ? html`
          <button
            type="button"
            class="kc-chip run-watt-pill is-unavailable"
            data-live-power="unavailable"
            title=${_optAttr(unavailTitle)}
            @click=${() => onOpenMoreInfo(entityId)}
          >
            ${inner}
            <ha-icon
              class="kc-drill-icon run-open-icon"
              icon="mdi:open-in-new"
              aria-hidden="true"
            ></ha-icon>
          </button>
        `
      : html`
          <span
            class="kc-chip run-watt-pill is-static is-unavailable"
            data-live-power="unavailable"
            title=${_optAttr(unavailTitle)}
          >
            ${inner}
          </span>
        `;
  }

  const livePowerW = _nonNegativeFinite(energy.live_power_w);
  if (livePowerW === null) return nothing;

  const inner = html`
    <ha-icon class="run-watt-icon" icon="mdi:flash" aria-hidden="true"></ha-icon>
    <span>${formatWatts(livePowerW, lang)}</span>
  `;

  if (entityId) {
    return html`
      <button
        type="button"
        class="kc-chip run-watt-pill kc-tabular"
        data-live-power="true"
        title=${_optAttr(openHint)}
        @click=${() => onOpenMoreInfo(entityId)}
      >
        ${inner}
        <ha-icon
          class="kc-drill-icon run-open-icon"
          icon="mdi:open-in-new"
          aria-hidden="true"
        ></ha-icon>
      </button>
    `;
  }

  return html`
    <span
      class="kc-chip run-watt-pill is-static kc-tabular"
      data-live-power="true"
      title=${_optAttr(t("live_power_summed_hint"))}
    >
      ${inner}
    </span>
  `;
}

function _renderEnergyKwhItem(opts: EnergyKwhItemOptions): TemplateResult {
  const { kpiKey, label, value, entityId, openHint, lang, onOpenMoreInfo } = opts;
  const cleanLabel = _optText(label);
  const ariaLabel = cleanLabel ? `${value}${formatDashSep(lang)}${cleanLabel}` : nothing;

  return html`
    <div class="run-energy-kwh-item">
      <span class="run-energy-lifetime-lbl">${label}</span>
      ${
        entityId
          ? html`
              <button
                type="button"
                class="run-akf-hours-btn run-kwh-btn kc-tabular"
                data-kpi=${kpiKey}
                aria-label=${ariaLabel}
                title=${_optAttr(openHint)}
                @click=${() => onOpenMoreInfo(entityId)}
              >
                <span>${value}</span>
                <ha-icon
                  class="kc-drill-icon run-open-icon"
                  icon="mdi:open-in-new"
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
          : html`
              <span class="run-akf-hours-static kc-tabular" data-kpi=${kpiKey}>
                ${value}
              </span>
            `
      }
    </div>
  `;
}

function _normalizeRoleBreakdown(
  rawRoles: readonly RunEnergyRoleItem[] | null | undefined,
  lang: string,
): NormalizedRoleItem[] {
  if (!Array.isArray(rawRoles)) return [];
  const items: NormalizedRoleItem[] = [];
  for (const item of rawRoles) {
    if (!item || typeof item.pct !== "number" || !Number.isFinite(item.pct) || item.pct <= 0) {
      continue;
    }
    const role = _optText(item.role) ?? "";
    const label = _optText(item.label) ?? (role ? role.replaceAll("_", " ") : "—");
    const pctText = formatRolePercent(item.pct, lang);
    // Clamp segment width to [1, 100] so sub-1% slivers stay visible and >100% payloads never overflow.
    const barWidthPct = Math.min(100, Math.max(1, item.pct)).toFixed(1);
    const kwh = _nonNegativeFinite(item.kwh);
    const title =
      kwh !== null
        ? `${label}: ${pctText} (${formatEnergyKwh(kwh, lang)})`
        : `${label}: ${pctText}`;
    items.push({
      role,
      label,
      color: roleEnergyColor(role),
      pctText,
      barWidthPct,
      title,
    });
  }
  return items;
}

function _renderRoleBreakdown(
  rawRoles: readonly RunEnergyRoleItem[] | null | undefined,
  lang: string,
  t: RunTranslate,
): TemplateResult | typeof nothing {
  const roles = _normalizeRoleBreakdown(rawRoles, lang);
  if (roles.length === 0) return nothing;

  const heading = t("role_breakdown_heading");
  const cleanHeading = _optText(heading);
  const summary = roles.map((item) => `${item.label} ${item.pctText}`).join(", ");
  const barAriaLabel = cleanHeading ? `${cleanHeading}: ${summary}` : summary;

  return html`
    <div class="run-subblock run-role-block" data-energy-roles="true">
      <span class="run-role-heading">${heading}</span>
      <div class="run-role-bar" role="img" aria-label=${barAriaLabel}>
        ${roles.map(
          (item) => html`
            <span
              class="run-role-seg"
              style="width: ${item.barWidthPct}%; --role-color: ${item.color}"
              title=${item.title}
            ></span>
          `,
        )}
      </div>
      <div class="run-role-legend">
        ${roles.map(
          (item) => html`
            <span class="run-role-item kc-tabular" data-energy-role=${_optAttr(item.role)}>
              <span
                class="run-role-dot"
                style="--role-color: ${item.color}"
                aria-hidden="true"
              ></span>
              <span class="run-role-name">${item.label}</span>
              <span class="run-role-pct">${item.pctText}</span>
            </span>
          `,
        )}
      </div>
    </div>
  `;
}

export function renderEnergyBlock(ctx: RenderEnergyBlockContext): TemplateResult {
  const { data, energy, lang, t, onOpenMoreInfo, onEditTariff } = ctx;
  const tariffStr = formatTariff(
    _nonNegativeFinite(energy.tariff_per_kwh) ?? Number.NaN,
    energy.currency,
    lang,
  );
  const geneticsLabel =
    formatGeneticsLabel(_optText(data.genetics_type), {
      genetics_autoflower: t("genetics_autoflower"),
      genetics_photoperiod: t("genetics_photoperiod"),
    }) ?? t("genetics_photoperiod");
  const tariffHint = t("cost_tariff_hint", { tariff: tariffStr });
  const openHint = t("open_details");
  const runCostEntityId = _optText(energy.run_cost_entity_id);
  const projectedCostEntityId = _optText(energy.projected_cost_entity_id);
  const runEnergyEntityId = _optText(energy.run_energy_entity_id);
  const lifetimeEnergyEntityId = _optText(energy.lifetime_energy_entity_id);
  const isRolling30d = energy.forecast_method === "rolling_30d" || data.run_type === "mother";
  const runCostTitle = _joinTitleParts(runCostEntityId ? [tariffHint, openHint] : [tariffHint]);
  const energyTooltip = isRolling30d
    ? t("energy_tooltip_rolling_30d", { tariff: tariffStr })
    : t("energy_tooltip", {
        tariff: tariffStr,
        genetics: geneticsLabel,
      });

  const forecast = _resolveForecastPresentation(
    energy,
    tariffHint,
    openHint,
    projectedCostEntityId,
    lang,
    t,
    isRolling30d,
  );
  const livePowerPill = _renderLivePowerPill(energy, openHint, lang, t, onOpenMoreInfo);

  const runCostFormatted = formatCurrency(
    _nonNegativeFinite(energy.run_cost) ?? Number.NaN,
    energy.currency,
    lang,
  );
  const runEnergyFormatted = formatEnergyKwh(
    _nonNegativeFinite(energy.run_energy_kwh) ?? Number.NaN,
    lang,
  );
  const lifetimeFormatted = formatEnergyKwh(
    _nonNegativeFinite(energy.lifetime_energy_kwh) ?? Number.NaN,
    lang,
  );
  const editTariffHandler = typeof onEditTariff === "function" ? onEditTariff : null;

  return html`
    <div class="run-tab-section" data-energy-block="true" data-run-section="energy">
      <div class="run-sec-head">
        <span class="run-sec-title">
          <ha-icon icon="mdi:lightning-bolt-outline" aria-hidden="true"></ha-icon>
          <span>${t("energy_heading")}</span>
          <kc-tooltip label=${t("energy_tooltip_label")} text=${energyTooltip}></kc-tooltip>
        </span>
        ${livePowerPill}
      </div>

      <div class="kc-kpi-grid run-kpi-grid run-energy-grid">
        ${_renderEnergyTile({
          kpiKey: "run_cost",
          label: t("cost_run_label"),
          value: runCostFormatted,
          sub: editTariffHandler ? undefined : tariffHint,
          entityId: runCostEntityId,
          title: runCostTitle,
          onOpenMoreInfo,
        })}

        ${_renderEnergyTile({
          kpiKey: "projected_cost",
          label: isRolling30d ? t("cost_rolling_30d_title") : t("cost_forecast_label"),
          value: forecast.value,
          range: forecast.range,
          sub: forecast.sub,
          muted: forecast.muted,
          entityId: projectedCostEntityId,
          title: forecast.title,
          onOpenMoreInfo,
        })}
      </div>

      <div class="run-energy-kwh-strip">
        ${_renderEnergyKwhItem({
          kpiKey: "run_energy",
          label: t("energy_run_label"),
          value: runEnergyFormatted,
          entityId: runEnergyEntityId,
          openHint,
          lang,
          onOpenMoreInfo,
        })}
        ${_renderEnergyKwhItem({
          kpiKey: "lifetime_energy",
          label: t("energy_total_label"),
          value: lifetimeFormatted,
          entityId: lifetimeEnergyEntityId,
          openHint,
          lang,
          onOpenMoreInfo,
        })}
        ${
          editTariffHandler
            ? html`
                <div class="run-energy-kwh-item">
                  <button
                    type="button"
                    class="run-akf-hours-btn run-kwh-btn run-tariff-btn kc-tabular"
                    data-action="edit-tariff"
                    title=${_optAttr(t("tariff_edit_title"))}
                    @click=${editTariffHandler}
                  >
                    <span>${tariffHint}</span>
                    <ha-icon
                      class="kc-drill-icon run-open-icon"
                      icon="mdi:chevron-right"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                </div>
              `
            : nothing
        }
      </div>

      ${_renderRoleBreakdown(energy.role_breakdown, lang, t)}
    </div>
  `;
}
