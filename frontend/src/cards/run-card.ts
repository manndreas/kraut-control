/**
 * Live Run, Energy & Maintenance Card (`custom:kraut-control-run-card`).
 *
 * Consolidates active run progress, climate stability (Current vs. Run Avg),
 * energy & electricity cost projection, humidity-weighted carbon filter (AKF)
 * wear with guarded reset, and inline-confirmed run lifecycle transitions into
 * one calm Home Assistant-native card.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import {
  akfStatusLabelKey,
  akfTone,
  formatCurrency,
  formatDecimal,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatWatts,
  limitingFactorKey,
  phaseAccentColor,
  type RunCardConfig,
  type RunConfirmAction,
  type RunTone,
  stabilityTone,
} from "../run/helpers.ts";
import { RUN_CARD_STYLES } from "../run/styles.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  HomeAssistant,
  RunCarbonFilterPayload,
  RunEnergyPayload,
  RunOverviewPayload,
} from "../types.ts";
import { dispatchMoreInfo, resolveCardLang, tCard } from "./shared.ts";

export type { RunCardConfig, RunConfirmAction, RunTone };
export {
  akfStatusLabelKey,
  akfTone,
  formatCurrency,
  formatDecimal,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatWatts,
  limitingFactorKey,
  phaseAccentColor,
  stabilityTone,
};

export class KrautControlRunCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    RUN_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _pendingConfirm: { state: true },
    _busyAction: { state: true },
    _actionError: { state: true },
  };

  static getStubConfig(): RunCardConfig {
    return {
      type: "custom:kraut-control-run-card",
      show_header: true,
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastWatchKey = "";
  private _retryAfterMs = 0;
  private _wsSub: WsSubscriptionController<RunOverviewPayload>;

  declare private _config: RunCardConfig;
  declare private _data: RunOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _pendingConfirm: RunConfirmAction | null;
  declare private _busyAction: RunConfirmAction | null;
  declare private _actionError: string | null;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._pendingConfirm = null;
    this._busyAction = null;
    this._actionError = null;
    this._wsSub = new WsSubscriptionController<RunOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_run_overview",
      fallbackType: "kraut_control/run_overview",
      onData: (payload) => {
        this._data = payload;
        this._loading = false;
        this._error = null;
        this._retryAfterMs = 0;
        this._reconcilePendingConfirm();
        this._lastWatchKey = this._computeWatchKey();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30_000;
      },
    });
  }

  setConfig(config: RunCardConfig): void {
    this._config = { ...(config || {}) };
    this._lastWatchKey = "";
    this._error = null;
    this._actionError = null;
    this._pendingConfirm = null;
    this._retryAfterMs = 0;
    if (this._hass) {
      this._syncSubscription(true);
    }
  }

  set hass(hass: HomeAssistant | undefined) {
    this._hass = hass || null;
    if (!this._hass) return;
    if (!this._data && !this._loading && Date.now() >= this._retryAfterMs) {
      this._syncSubscription(false);
      return;
    }
    const watchKey = this._computeWatchKey();
    if (watchKey !== this._lastWatchKey) {
      this._lastWatchKey = watchKey;
      if (!this._wsSub.isSubscribed) {
        void this._wsSub.refresh();
      } else {
        this.requestUpdate();
      }
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    let rows = 3;
    if (this._data?.energy) rows += 2;
    if (this._data?.carbon_filter) rows += 1;
    return rows;
  }

  getGridOptions(): Record<string, unknown> {
    return { columns: "full", rows: "auto" };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._hass) {
      this._syncSubscription(false);
    }
  }

  private _lang(): string {
    return resolveCardLang(this._hass, this._config.language || this._data?.language);
  }

  private _t(key: RunCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(RUN_CARD_I18N, this._lang(), key, this._data?.labels, params);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._lang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
  }

  private _syncSubscription(forceRefresh: boolean): void {
    if (!this._hass) return;
    const params = this._wsParams();
    const key = JSON.stringify(params);
    if (!this._data) {
      this._loading = true;
    }
    this._wsSub.sync(this._hass, key, params);
    if (forceRefresh) {
      void this._wsSub.refresh();
    }
  }

  private _computeWatchKey(): string {
    const states = this._hass?.states;
    const parts: string[] = [this._lang(), this._config.growbox || "", this._config.entity || ""];
    if (states && this._data) {
      const watchIds: (string | null | undefined)[] = [
        this._data.entities?.growth_phase,
        this._data.entities?.phase_day,
        this._data.entities?.run_day,
        this._data.entities?.stability_score,
        this._data.energy?.live_power_entity_id,
        this._data.energy?.run_energy_entity_id,
        this._data.energy?.run_cost_entity_id,
        this._data.carbon_filter?.entity_id,
      ];
      for (const eid of watchIds) {
        if (!eid) continue;
        parts.push(`${eid}:${states[eid]?.state ?? ""}`);
      }
    }
    return parts.join("|");
  }

  private _reconcilePendingConfirm(): void {
    if (!this._pendingConfirm || !this._data) return;
    const phase = this._data.phase;
    if (this._pendingConfirm === "finish_drying" && (phase === "drying" || phase === "curing")) {
      this._pendingConfirm = null;
    } else if (this._pendingConfirm === "finish_curing" && phase !== "drying") {
      this._pendingConfirm = null;
    } else if (
      this._pendingConfirm === "reset_akf" &&
      (!this._data.carbon_filter || this._data.carbon_filter.wear_hours <= 0)
    ) {
      this._pendingConfirm = null;
    }
  }

  private _handleRetry(): void {
    this._error = null;
    this._retryAfterMs = 0;
    this._wsSub.sync(null, "", {});
    this._syncSubscription(false);
  }

  private _openMoreInfo(entityId: string | null | undefined): void {
    if (entityId) {
      dispatchMoreInfo(this, entityId);
    }
  }

  private _requestConfirm(action: RunConfirmAction): void {
    this._actionError = null;
    this._pendingConfirm = this._pendingConfirm === action ? null : action;
  }

  private _cancelConfirm(): void {
    this._pendingConfirm = null;
  }

  private _handleKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._pendingConfirm) {
      ev.preventDefault();
      this._pendingConfirm = null;
    }
  };

  private async _executeConfirmedAction(action: RunConfirmAction): Promise<void> {
    const data = this._data;
    const targetEid = data?.entities?.growth_phase || data?.entities?.status;
    if (!this._hass || !data || !targetEid || this._busyAction) return;

    const growboxName = data.growbox || this._config.growbox || "";
    let service = "";
    let serviceData: Record<string, unknown> = {};
    let toastMsg = "";

    switch (action) {
      case "finish_drying":
        service = "finish_run";
        serviceData = { next_phase: "drying" };
        toastMsg = this._t("toast_finish_drying", { growbox: growboxName });
        break;
      case "finish_curing":
        service = "finish_run";
        serviceData = { next_phase: "curing" };
        toastMsg = this._t("toast_finish_curing", { growbox: growboxName });
        break;
      case "start_new":
        service = "start_new_run";
        serviceData = { initial_phase: "seedling" };
        toastMsg = this._t("toast_start_new", { growbox: growboxName });
        break;
      case "reset_akf":
        service = "reset_carbon_filter_wear";
        serviceData = {};
        toastMsg = this._t("akf_reset_done_toast");
        break;
    }

    this._busyAction = action;
    this._actionError = null;
    try {
      if (typeof this._hass.callService === "function") {
        await this._hass.callService("kraut_control", service, serviceData, {
          entity_id: targetEid,
        });
      } else {
        await this._hass.callWS({
          type: "call_service",
          domain: "kraut_control",
          service,
          target: { entity_id: targetEid },
          service_data: serviceData,
        });
      }
      this._pendingConfirm = null;
      showToast(toastMsg, { host: this, kind: "success" });
    } catch (err) {
      this._actionError = `${this._t("action_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      this._busyAction = null;
    }
  }

  private _renderConfirmBar(data: RunOverviewPayload): TemplateResult | typeof nothing {
    const action = this._pendingConfirm;
    if (!action) return nothing;
    const growboxName = data.growbox || this._config.growbox || "";
    let promptText = "";
    let confirmLabel = "";
    switch (action) {
      case "finish_drying":
        promptText = this._t("confirm_finish_drying", { growbox: growboxName });
        confirmLabel = this._t("confirm_finish_drying_yes");
        break;
      case "finish_curing":
        promptText = this._t("confirm_finish_curing", { growbox: growboxName });
        confirmLabel = this._t("confirm_finish_curing_yes");
        break;
      case "start_new":
        promptText = this._t("confirm_start_new", { growbox: growboxName });
        confirmLabel = this._t("confirm_start_new_yes");
        break;
      case "reset_akf":
        promptText = this._t("akf_reset_confirm", { growbox: growboxName });
        confirmLabel = this._t("akf_reset_confirm_yes");
        break;
    }

    const busy = this._busyAction !== null;
    return html`
      <div
        class="run-confirm-bar"
        role="region"
        aria-label=${promptText}
        data-confirm-action=${action}
      >
        <span class="run-confirm-text">
          <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
          <span>${promptText}</span>
        </span>
        <span class="run-confirm-actions">
          <button
            type="button"
            class="kc-btn-secondary"
            data-confirm-cancel="true"
            ?disabled=${busy}
            @click=${this._cancelConfirm}
          >
            ${this._t("cancel_btn")}
          </button>
          <button
            type="button"
            class="kc-btn-tonal"
            data-confirm-yes=${action}
            ?disabled=${busy}
            @click=${() => this._executeConfirmedAction(action)}
          >
            ${confirmLabel}
          </button>
        </span>
      </div>
    `;
  }

  private _renderEnergyBlock(energy: RunEnergyPayload, lang: string): TemplateResult {
    const tariffStr = formatCurrency(energy.tariff_per_kwh, energy.currency, lang);
    const tariffTitle = this._t("cost_tariff_hint", { tariff: tariffStr });

    let forecastVal: string;
    let forecastSub: string;
    let forecastMuted = false;

    if (energy.projected_cost !== null) {
      forecastVal = formatCurrency(energy.projected_cost, energy.currency, lang);
      if (energy.assumed_remaining_days === 0) {
        forecastSub = this._t("cost_forecast_final");
      } else if (energy.avg_daily_cost !== null) {
        forecastSub = this._t("cost_daily_hint", {
          daily: formatCurrency(energy.avg_daily_cost, energy.currency, lang),
          days: energy.assumed_remaining_days,
        });
      } else {
        forecastSub = "";
      }
    } else {
      forecastVal = this._t("cost_warmup", {
        hours: Math.max(1, Math.ceil(energy.warmup_remaining_hours)),
      });
      forecastSub = "";
      forecastMuted = true;
    }

    return html`
      <div class="run-section" data-energy-block="true">
        <div class="run-sec-head">
          <span class="run-sec-title">
            <ha-icon icon="mdi:lightning-bolt-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("energy_heading")}</span>
          </span>
          ${
            energy.live_power_w !== null
              ? html`
                  <button
                    type="button"
                    class="run-watt-pill run-tabular"
                    data-live-power="true"
                    ?disabled=${!energy.live_power_entity_id}
                    title=${energy.live_power_entity_id ? this._t("open_details") : ""}
                    @click=${() => this._openMoreInfo(energy.live_power_entity_id)}
                  >
                    <ha-icon icon="mdi:flash" aria-hidden="true"></ha-icon>
                    <span>${formatWatts(energy.live_power_w, lang)}</span>
                  </button>
                `
              : nothing
          }
        </div>

        <div class="run-kpi-grid">
          <button
            type="button"
            class="run-kpi-tile"
            data-kpi="run_energy"
            ?disabled=${!energy.run_energy_entity_id}
            title=${energy.run_energy_entity_id ? this._t("open_details") : ""}
            @click=${() => this._openMoreInfo(energy.run_energy_entity_id)}
          >
            <span class="run-kpi-lbl">${this._t("energy_run_label")}</span>
            <span class="run-kpi-val run-tabular">
              ${formatEnergyKwh(energy.run_energy_kwh, lang)}
            </span>
          </button>

          <button
            type="button"
            class="run-kpi-tile"
            data-kpi="lifetime_energy"
            ?disabled=${!energy.lifetime_energy_entity_id}
            title=${energy.lifetime_energy_entity_id ? this._t("open_details") : ""}
            @click=${() => this._openMoreInfo(energy.lifetime_energy_entity_id)}
          >
            <span class="run-kpi-lbl">${this._t("energy_total_label")}</span>
            <span class="run-kpi-val run-tabular">
              ${formatEnergyKwh(energy.lifetime_energy_kwh, lang)}
            </span>
          </button>

          <button
            type="button"
            class="run-kpi-tile"
            data-kpi="run_cost"
            ?disabled=${!energy.run_cost_entity_id}
            title=${tariffTitle}
            @click=${() => this._openMoreInfo(energy.run_cost_entity_id)}
          >
            <span class="run-kpi-lbl">${this._t("cost_run_label")}</span>
            <span class="run-kpi-val run-tabular">
              ${formatCurrency(energy.run_cost, energy.currency, lang)}
            </span>
          </button>

          <button
            type="button"
            class="run-kpi-tile"
            data-kpi="projected_cost"
            ?disabled=${!energy.projected_cost_entity_id}
            title=${tariffTitle}
            @click=${() => this._openMoreInfo(energy.projected_cost_entity_id)}
          >
            <span class="run-kpi-lbl">${this._t("cost_forecast_label")}</span>
            <span class="run-kpi-val run-tabular ${forecastMuted ? "is-muted" : ""}">
              ${forecastVal}
            </span>
            ${
              forecastSub
                ? html`<span class="run-kpi-sub run-tabular">${forecastSub}</span>`
                : nothing
            }
          </button>
        </div>
      </div>
    `;
  }

  private _renderCarbonFilterBlock(
    akf: RunCarbonFilterPayload,
    lang: string,
    hasTargetEntity: boolean,
  ): TemplateResult {
    const tone = akfTone(akf.status);
    const pct = Math.max(0, Math.min(100, akf.wear_pct));
    const usedStr = formatHours(akf.wear_hours, lang);
    const maxStr = formatHours(akf.max_hours, lang);
    const statusLabel = this._t(akfStatusLabelKey(akf.status));
    const ariaProgress = this._t("akf_aria_progress", {
      used: usedStr,
      max: maxStr,
      pct: Math.round(pct),
    });
    const showMultiplier = akf.current_multiplier > 1.05 && akf.canopy_rh_pct !== null;

    return html`
      <div class="run-section" data-akf-block="true">
        <div class="run-sec-head">
          <span class="run-sec-title">
            <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
            <span>${this._t("akf_heading")}</span>
          </span>
          ${
            hasTargetEntity
              ? html`
                  <button
                    type="button"
                    class="run-akf-reset-btn"
                    data-lifecycle-action="reset_akf"
                    ?disabled=${akf.wear_hours <= 0 || this._busyAction !== null}
                    @click=${() => this._requestConfirm("reset_akf")}
                  >
                    <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                    <span>${this._t("akf_reset_btn")}</span>
                  </button>
                `
              : nothing
          }
        </div>

        <div class="run-akf-bar-row">
          <div
            class="run-akf-track"
            role="progressbar"
            aria-label=${ariaProgress}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow=${Math.round(pct)}
          >
            <div
              class="run-akf-fill is-${tone} ${pct > 0 ? "has-wear" : ""}"
              style="width: ${pct.toFixed(1)}%"
            ></div>
          </div>
          <button
            type="button"
            class="run-akf-hours-btn run-tabular"
            ?disabled=${!akf.entity_id}
            title=${akf.entity_id ? this._t("open_details") : ""}
            @click=${() => this._openMoreInfo(akf.entity_id)}
          >
            ${this._t("akf_progress", { used: usedStr, max: maxStr })}
          </button>
        </div>

        <div class="run-akf-meta">
          <span class="run-akf-status is-${tone} run-tabular">
            ${statusLabel} · ${formatPercent(pct, 0, lang)}
          </span>
          ${
            showMultiplier
              ? html`
                  <span class="run-akf-mult run-tabular">
                    ${this._t("akf_multiplier_hint", {
                      mult: formatDecimal(akf.current_multiplier, 1, lang),
                      rh: formatPercent(akf.canopy_rh_pct!, 0, lang),
                    })}
                  </span>
                `
              : nothing
          }
        </div>
      </div>
    `;
  }

  private _renderHeader(growboxName?: string): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    return html`
      <div class="kc-card-header">
        <span class="kc-card-header-title">
          <ha-icon icon="mdi:chart-box-outline" aria-hidden="true"></ha-icon>
          <span>${this._t("title")}</span>
        </span>
        ${growboxName ? html`<span class="kc-card-header-sub">${growboxName}</span>` : nothing}
      </div>
    `;
  }

  override render(): TemplateResult {
    const lang = this._lang();

    if (this._loading && !this._data) {
      return html`
        <ha-card aria-busy="true" aria-label=${this._t("loading")}>
          ${this._renderHeader(this._config.growbox)}
          <div class="run-skeleton">
            <div class="run-skel-row w-60"></div>
            <div class="run-skel-row w-100"></div>
            <div class="run-skel-row w-80"></div>
          </div>
        </ha-card>
      `;
    }

    if (this._error && !this._data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-alert is-error run-error-box" role="alert">
            <span class="run-error-msg">
              <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
              <span>${this._t("load_error")} ${this._error}</span>
            </span>
            <button
              type="button"
              class="kc-btn-secondary"
              data-retry="true"
              @click=${this._handleRetry}
            >
              ${this._t("retry")}
            </button>
          </div>
        </ha-card>
      `;
    }

    const data = this._data;
    if (!data?.found) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="run-empty">
            <ha-icon icon="mdi:chart-box-outline" aria-hidden="true"></ha-icon>
            <span>${data?.empty_message || this._t("not_found")}</span>
          </div>
        </ha-card>
      `;
    }

    const phaseColor = phaseAccentColor(data.phase);
    const stabTone = stabilityTone(data.stability_level);
    const limKey = limitingFactorKey(data.limiting_factor);
    const stabHint = limKey
      ? this._t("limiting_prefix", { factor: this._t(limKey) })
      : this._t("stability_optimal_hint");
    const hasTargetEntity = Boolean(data.entities?.growth_phase || data.entities?.status);
    const showFinishDrying = data.phase !== "drying" && data.phase !== "curing";
    const showFinishCuring = data.phase === "drying";

    return html`
      <ha-card
        style="--run-phase-color: ${phaseColor}"
        @keydown=${this._handleKeyDown}
      >
        ${this._renderHeader(data.growbox)}
        <div class="run-stack">
          <div class="run-head">
            <span class="run-icon-badge" aria-hidden="true">
              <ha-icon icon="mdi:sprout-outline"></ha-icon>
            </span>
            <div class="run-titles">
              <div class="run-title-row">
                <span class="run-name">${data.run_name}</span>
                <span class="run-phase-pill" title=${data.phase_label || ""}>
                  <span class="run-phase-dot" aria-hidden="true"></span>
                  <span class="run-phase-pill-text">${data.phase_label}</span>
                </span>
              </div>
              <span class="run-days-row run-tabular">
                <button
                  type="button"
                  class="run-day-btn"
                  data-day-btn="run_day"
                  ?disabled=${!data.entities?.run_day}
                  title=${data.entities?.run_day ? this._t("open_details") : ""}
                  @click=${() => this._openMoreInfo(data.entities?.run_day)}
                >
                  ${this._t("run_day_short", { day: data.run_day ?? 1 })}
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  class="run-day-btn"
                  data-day-btn="phase_day"
                  ?disabled=${!data.entities?.phase_day}
                  title=${data.entities?.phase_day ? this._t("open_details") : ""}
                  @click=${() => this._openMoreInfo(data.entities?.phase_day)}
                >
                  ${this._t("phase_day_short", { day: data.phase_day ?? 1 })}
                </button>
              </span>
            </div>
          </div>

          <div class="run-kpi-grid">
            <button
              type="button"
              class="run-kpi-tile"
              data-kpi="stability_current"
              ?disabled=${!data.entities?.stability_score}
              title=${data.entities?.stability_score ? this._t("open_details") : ""}
              @click=${() => this._openMoreInfo(data.entities?.stability_score)}
            >
              <span class="run-kpi-lbl">${this._t("stability_current_label")}</span>
              <span class="run-kpi-val run-tabular is-${stabTone}">
                ${formatPercent(data.stability_current_pct ?? 0, 1, lang)}
              </span>
              <span class="run-kpi-sub ${limKey ? (stabTone === "ok" ? "" : "is-warn") : "is-ok"}">
                ${stabHint}
              </span>
            </button>

            <button
              type="button"
              class="run-kpi-tile"
              data-kpi="stability_run_avg"
              ?disabled=${!data.entities?.stability_score}
              title=${data.entities?.stability_score ? this._t("open_details") : ""}
              @click=${() => this._openMoreInfo(data.entities?.stability_score)}
            >
              <span class="run-kpi-lbl">${this._t("stability_run_avg_label")}</span>
              ${
                data.stability_run_avg_pct !== null && data.stability_run_avg_pct !== undefined
                  ? html`
                      <span class="run-kpi-val run-tabular">
                        ${formatPercent(data.stability_run_avg_pct, 1, lang)}
                      </span>
                    `
                  : html`
                      <span class="run-kpi-val is-muted">${this._t("stability_no_avg")}</span>
                    `
              }
            </button>
          </div>

          ${data.energy ? this._renderEnergyBlock(data.energy, lang) : nothing}

          ${
            data.carbon_filter
              ? this._renderCarbonFilterBlock(data.carbon_filter, lang, hasTargetEntity)
              : nothing
          }

          ${
            this._actionError
              ? html`
                  <div class="kc-alert is-error" role="alert">
                    <span>${this._actionError}</span>
                  </div>
                `
              : nothing
          }

          ${this._renderConfirmBar(data)}

          ${
            hasTargetEntity
              ? html`
                  <div class="run-section" data-lifecycle-block="true">
                    <div
                      class="run-actions-grid ${!showFinishDrying && !showFinishCuring ? "is-single" : ""}"
                    >
                      ${
                        showFinishDrying
                          ? html`
                              <button
                                type="button"
                                class="kc-btn-secondary run-action-btn"
                                data-lifecycle-action="finish_drying"
                                ?disabled=${this._busyAction !== null}
                                @click=${() => this._requestConfirm("finish_drying")}
                              >
                                <ha-icon icon="mdi:flag-checkered" aria-hidden="true"></ha-icon>
                                <span>${this._t("btn_finish_drying")}</span>
                              </button>
                            `
                          : nothing
                      }
                      ${
                        showFinishCuring
                          ? html`
                              <button
                                type="button"
                                class="kc-btn-secondary run-action-btn"
                                data-lifecycle-action="finish_curing"
                                ?disabled=${this._busyAction !== null}
                                @click=${() => this._requestConfirm("finish_curing")}
                              >
                                <ha-icon
                                  icon="mdi:bottle-tonic-outline"
                                  aria-hidden="true"
                                ></ha-icon>
                                <span>${this._t("btn_finish_curing")}</span>
                              </button>
                            `
                          : nothing
                      }
                      <button
                        type="button"
                        class="kc-btn-secondary run-action-btn"
                        data-lifecycle-action="start_new"
                        ?disabled=${this._busyAction !== null}
                        @click=${() => this._requestConfirm("start_new")}
                      >
                        <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
                        <span>${this._t("btn_start_new")}</span>
                      </button>
                    </div>
                  </div>
                `
              : nothing
          }
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-run-card", KrautControlRunCard);

registerCustomCard({
  type: "kraut-control-run-card",
  name: "KrautControl Run, Energy & Maintenance",
  description:
    "Consolidated run progress, Current vs. Run Avg climate stability, energy & electricity cost projection, carbon filter (AKF) wear bar with reset, and guarded lifecycle actions.",
  preview: true,
});
