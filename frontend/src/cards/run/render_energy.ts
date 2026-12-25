/**
 * Energy consumption, electricity cost forecast, live power pill, paired
 * run/forecast KPI tiles, compact lifetime row, and role breakdown renderers
 * for `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import type { RunEnergyPayload, RunOverviewPayload } from "../../types.ts";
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

interface EnergyTileOptions {
  kpiKey: string;
  label: string;
  value: string;
  sub?: string;
  range?: string;
  muted?: boolean;
  entityId?: string | null;
  title?: string;
  openDetailsLabel: string;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

function renderEnergyTile(opts: EnergyTileOptions): TemplateResult {
  const clickable = Boolean(opts.entityId);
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
        title=${opts.title || nothing}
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
      title=${opts.title || opts.openDetailsLabel}
      @click=${() => opts.onOpenMoreInfo(opts.entityId)}
    >
      ${content}
    </button>
  `;
}

interface RenderEnergyBlockContext {
  data: RunOverviewPayload;
  energy: RunEnergyPayload;
  lang: string;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  onEditTariff?: (() => void) | null;
}

export function renderEnergyBlock(ctx: RenderEnergyBlockContext): TemplateResult {
  const { data, energy, lang, t, onOpenMoreInfo, onEditTariff } = ctx;
  const tariffStr = formatTariff(energy.tariff_per_kwh, energy.currency, lang);
  const geneticsLabel =
    data.genetics_type === "autoflower" ? t("genetics_autoflower") : t("genetics_photoperiod");
  const tariffHint = t("cost_tariff_hint", { tariff: tariffStr });
  const openHint = t("open_details");
  const runCostTitle = energy.run_cost_entity_id ? `${tariffHint} · ${openHint}` : tariffHint;
  const energyTooltip = t("energy_tooltip", {
    tariff: tariffStr,
    genetics: geneticsLabel,
  });

  let forecastVal: string;
  let forecastSub: string;
  let forecastRange = "";
  let forecastMuted = false;
  const forecastTitleParts: string[] = [tariffHint];

  if (energy.warmup_complete && energy.projected_cost !== null) {
    forecastVal = formatCurrency(energy.projected_cost, energy.currency, lang);
    if (
      energy.assumed_remaining_days > 0 &&
      energy.projected_cost_low != null &&
      energy.projected_cost_high != null &&
      Number.isFinite(energy.projected_cost_low) &&
      Number.isFinite(energy.projected_cost_high) &&
      energy.projected_cost_high > energy.projected_cost_low
    ) {
      forecastRange = t("cost_range_hint", {
        low: formatCurrency(energy.projected_cost_low, energy.currency, lang),
        high: formatCurrency(energy.projected_cost_high, energy.currency, lang),
      });
      forecastTitleParts.push(forecastRange);
    }
    if (energy.projected_total_kwh !== null && Number.isFinite(energy.projected_total_kwh)) {
      forecastTitleParts.push(
        t("cost_projected_kwh_hint", {
          kwh: formatEnergyKwh(energy.projected_total_kwh, lang),
        }),
      );
    }
    if (energy.forecast_method) {
      const methodKey = `forecast_method_${energy.forecast_method}` as RunCardI18nKey;
      forecastTitleParts.push(t(methodKey));
    }
    if (energy.assumed_remaining_days === 0) {
      forecastSub = t("cost_forecast_final");
    } else if (energy.avg_daily_cost !== null) {
      const daily = formatCurrency(energy.avg_daily_cost, energy.currency, lang);
      forecastSub =
        energy.assumed_remaining_days === 1
          ? t("cost_daily_hint_one", { daily })
          : t("cost_daily_hint", {
              daily,
              days: energy.assumed_remaining_days,
            });
    } else {
      forecastSub = "";
    }
  } else if (energy.warmup_remaining_hours > 0) {
    forecastVal = t("cost_warmup", {
      hours: Math.max(1, Math.ceil(energy.warmup_remaining_hours)),
    });
    forecastSub = t("cost_warmup_hint");
    forecastMuted = true;
  } else {
    forecastVal = t("cost_no_usage");
    forecastSub = t("cost_no_usage_hint");
    forecastMuted = true;
  }
  if (energy.projected_cost_entity_id) {
    forecastTitleParts.push(openHint);
  }
  const forecastTitle = forecastTitleParts.join(" · ");

  let livePowerPill: TemplateResult | typeof nothing = nothing;
  if (energy.live_power_w !== null) {
    livePowerPill = energy.live_power_entity_id
      ? html`
          <button
            type="button"
            class="kc-chip run-watt-pill kc-tabular"
            data-live-power="true"
            title=${openHint}
            @click=${() => onOpenMoreInfo(energy.live_power_entity_id)}
          >
            <ha-icon class="run-watt-icon" icon="mdi:flash" aria-hidden="true"></ha-icon>
            <span>${formatWatts(energy.live_power_w, lang)}</span>
            <ha-icon
              class="kc-drill-icon run-open-icon"
              icon="mdi:open-in-new"
              aria-hidden="true"
            ></ha-icon>
          </button>
        `
      : html`
          <span
            class="kc-chip run-watt-pill is-static kc-tabular"
            data-live-power="true"
            title=${t("live_power_summed_hint")}
          >
            <ha-icon class="run-watt-icon" icon="mdi:flash" aria-hidden="true"></ha-icon>
            <span>${formatWatts(energy.live_power_w, lang)}</span>
          </span>
        `;
  } else if (energy.live_power_unavailable) {
    const unavailTitle = energy.live_power_entity_id
      ? `${t("live_power_unavailable_hint")} · ${openHint}`
      : t("live_power_unavailable_hint");
    livePowerPill = energy.live_power_entity_id
      ? html`
          <button
            type="button"
            class="kc-chip run-watt-pill is-unavailable"
            data-live-power="unavailable"
            title=${unavailTitle}
            @click=${() => onOpenMoreInfo(energy.live_power_entity_id)}
          >
            <ha-icon
              class="run-watt-icon is-error"
              icon="mdi:flash-off"
              aria-hidden="true"
            ></ha-icon>
            <span>${t("live_power_unavailable")}</span>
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
            title=${unavailTitle}
          >
            <ha-icon
              class="run-watt-icon is-error"
              icon="mdi:flash-off"
              aria-hidden="true"
            ></ha-icon>
            <span>${t("live_power_unavailable")}</span>
          </span>
        `;
  }

  const runCostFormatted = formatCurrency(energy.run_cost, energy.currency, lang);
  const runEnergyFormatted = formatEnergyKwh(energy.run_energy_kwh, lang);
  const lifetimeFormatted = formatEnergyKwh(energy.lifetime_energy_kwh, lang);

  const canEditTariff = Boolean(onEditTariff);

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
        ${renderEnergyTile({
          kpiKey: "run_cost",
          label: t("cost_run_label"),
          value: runCostFormatted,
          sub: canEditTariff ? undefined : tariffHint,
          entityId: energy.run_cost_entity_id,
          title: runCostTitle,
          openDetailsLabel: openHint,
          onOpenMoreInfo,
        })}

        ${renderEnergyTile({
          kpiKey: "projected_cost",
          label: t("cost_forecast_label"),
          value: forecastVal,
          range: forecastRange || undefined,
          sub: forecastSub,
          muted: forecastMuted,
          entityId: energy.projected_cost_entity_id,
          title: forecastTitle,
          openDetailsLabel: openHint,
          onOpenMoreInfo,
        })}
      </div>

      <div class="run-energy-kwh-strip">
        <div class="run-energy-kwh-item">
          <span class="run-energy-lifetime-lbl">${t("energy_run_label")}</span>
          ${
            energy.run_energy_entity_id
              ? html`
                  <button
                    type="button"
                    class="run-akf-hours-btn run-kwh-btn kc-tabular"
                    data-kpi="run_energy"
                    title=${openHint}
                    @click=${() => onOpenMoreInfo(energy.run_energy_entity_id)}
                  >
                    <span>${runEnergyFormatted}</span>
                    <ha-icon
                      class="kc-drill-icon run-open-icon"
                      icon="mdi:open-in-new"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                `
              : html`
                  <span class="run-akf-hours-static kc-tabular" data-kpi="run_energy">
                    ${runEnergyFormatted}
                  </span>
                `
          }
        </div>
        <div class="run-energy-kwh-item">
          <span class="run-energy-lifetime-lbl">${t("energy_total_label")}</span>
          ${
            energy.lifetime_energy_entity_id
              ? html`
                  <button
                    type="button"
                    class="run-akf-hours-btn run-kwh-btn kc-tabular"
                    data-kpi="lifetime_energy"
                    title=${openHint}
                    @click=${() => onOpenMoreInfo(energy.lifetime_energy_entity_id)}
                  >
                    <span>${lifetimeFormatted}</span>
                    <ha-icon
                      class="kc-drill-icon run-open-icon"
                      icon="mdi:open-in-new"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                `
              : html`
                  <span class="run-akf-hours-static kc-tabular" data-kpi="lifetime_energy">
                    ${lifetimeFormatted}
                  </span>
                `
          }
        </div>
        ${
          canEditTariff && onEditTariff
            ? html`
                <div class="run-energy-kwh-item">
                  <button
                    type="button"
                    class="run-akf-hours-btn run-kwh-btn run-tariff-btn kc-tabular"
                    data-action="edit-tariff"
                    title=${t("tariff_edit_title")}
                    @click=${onEditTariff}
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

      ${(() => {
        const roles = (energy.role_breakdown ?? []).filter(
          (item) => Number.isFinite(item.pct) && item.pct > 0,
        );
        if (roles.length === 0) return nothing;
        return html`
          <div class="run-subblock run-role-block" data-energy-roles="true">
            <span class="run-role-heading">${t("role_breakdown_heading")}</span>
            <div
              class="run-role-bar"
              role="img"
              aria-label="${t("role_breakdown_heading")}: ${roles
                .map((item) => `${item.label} ${formatRolePercent(item.pct, lang)}`)
                .join(", ")}"
            >
              ${roles.map(
                (item) => html`
                  <span
                    class="run-role-seg"
                    style="width: ${Math.max(1, item.pct).toFixed(1)}%; --role-color: ${roleEnergyColor(item.role)}"
                    title="${item.label}: ${formatRolePercent(item.pct, lang)} (${formatEnergyKwh(item.kwh, lang)})"
                  ></span>
                `,
              )}
            </div>
            <div class="run-role-legend">
              ${roles.map(
                (item) => html`
                  <span class="run-role-item kc-tabular" data-energy-role=${item.role}>
                    <span
                      class="run-role-dot"
                      style="--role-color: ${roleEnergyColor(item.role)}"
                      aria-hidden="true"
                    ></span>
                    <span class="run-role-name">${item.label}</span>
                    <span class="run-role-pct">${formatRolePercent(item.pct, lang)}</span>
                  </span>
                `,
              )}
            </div>
          </div>
        `;
      })()}
    </div>
  `;
}
