/**
 * Live Run, Energy & Maintenance Card (`custom:kraut-control-run-card`).
 *
 * Consolidates active run progress, climate stability (Current vs. Run Avg),
 * energy & electricity cost projection, humidity-weighted carbon filter (AKF)
 * wear with guarded reset, and inline-confirmed run lifecycle transitions into
 * one calm Home Assistant-native card.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import {
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  formatCurrency,
  formatDecimal,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatTariff,
  formatWatts,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  limitingFactorKey,
  phaseAccentColor,
  phaseIcon,
  type RunCardConfig,
  type RunConfirmAction,
  type RunTone,
  resolveStabilityPresentation,
  type StabilityPresentation,
  stabilityTone,
  statusToneIcon,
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
import { dispatchMoreInfo, quantizePowerState, resolveCardLang, tCard } from "./shared.ts";

export type { RunCardConfig, RunConfirmAction, RunTone, StabilityPresentation };
export {
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  formatCurrency,
  formatDecimal,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatTariff,
  formatWatts,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  limitingFactorKey,
  phaseAccentColor,
  phaseIcon,
  resolveStabilityPresentation,
  stabilityTone,
  statusToneIcon,
};

interface ScopedActionError {
  scope: "akf" | "lifecycle";
  message: string;
}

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

  static getConfigForm(): Record<string, unknown> {
    return {
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_header", selector: { boolean: {} } },
        { name: "entity", selector: { entity: { domain: ["sensor"] } } },
      ],
      computeLabel: (schema: { name: string }) => {
        const keyMap: Readonly<Record<string, RunCardI18nKey>> = {
          growbox: "config_growbox",
          show_header: "config_show_header",
          entity: "config_entity",
        };
        const key = keyMap[schema.name];
        return key ? RUN_CARD_I18N.en[key] : schema.name;
      },
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastWatchKey = "";
  private _retryAfterMs = 0;
  private _escapeAttached = false;
  private _pendingConfirmRunId: string | null = null;
  private _wsSub: WsSubscriptionController<RunOverviewPayload>;

  declare private _config: RunCardConfig;
  declare private _data: RunOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _pendingConfirm: RunConfirmAction | null;
  declare private _busyAction: RunConfirmAction | null;
  declare private _actionError: ScopedActionError | null;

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
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevLanguage = this._config.language;
    this._config = { ...(config || {}) };
    const targetChanged =
      this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity;
    if (targetChanged) {
      // Clear stale growbox telemetry so errors aren't masked and actions never target the old box.
      this._data = null;
    }
    this._lastWatchKey = "";
    this._error = null;
    this._actionError = null;
    this._closeConfirm(false);
    this._retryAfterMs = 0;
    if (this._hass && (targetChanged || this._config.language !== prevLanguage || !this._data)) {
      this._syncSubscription(false);
    }
  }

  set hass(hass: HomeAssistant | undefined) {
    this._hass = hass || null;
    if (!this._hass) {
      this._wsSub.sync(null, "", {});
      return;
    }
    const params = this._wsParams();
    const key = JSON.stringify(params);
    if (!this._data && !this._loading && Date.now() >= this._retryAfterMs) {
      this._syncSubscription(false);
      return;
    }
    // Always sync so HA WebSocket reconnects and runtime UI language switches re-subscribe.
    this._wsSub.sync(this._hass, key, params);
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
    this._syncEscapeListener();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._detachEscapeListener();
  }

  private _lang(): string {
    if (this._config.language) return this._config.language;
    const hassLang = this._hass?.locale?.language || this._hass?.language;
    return resolveCardLang(this._hass, hassLang ? undefined : this._data?.language);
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
        this._data.energy?.run_energy_entity_id,
        this._data.energy?.lifetime_energy_entity_id,
        this._data.energy?.run_cost_entity_id,
        this._data.energy?.projected_cost_entity_id,
        this._data.carbon_filter?.entity_id,
      ];
      for (const eid of watchIds) {
        if (!eid) continue;
        parts.push(`${eid}:${states[eid]?.state ?? ""}`);
      }
      const powerIds = new Set<string>();
      if (this._data.energy?.live_power_entity_id) {
        powerIds.add(this._data.energy.live_power_entity_id);
      }
      for (const pid of this._data.energy?.power_sensor_entity_ids ?? []) {
        if (pid) powerIds.add(pid);
      }
      for (const pid of powerIds) {
        parts.push(`${pid}=${quantizePowerState(states[pid]?.state)}`);
      }
    }
    return parts.join("|");
  }

  private _syncEscapeListener(): void {
    if (typeof document === "undefined") return;
    const shouldAttach = this._pendingConfirm !== null;
    if (shouldAttach && !this._escapeAttached) {
      document.addEventListener("keydown", this._handleDocumentKeydown);
      this._escapeAttached = true;
    } else if (!shouldAttach && this._escapeAttached) {
      this._detachEscapeListener();
    }
  }

  private _detachEscapeListener(): void {
    if (this._escapeAttached && typeof document !== "undefined") {
      document.removeEventListener("keydown", this._handleDocumentKeydown);
    }
    this._escapeAttached = false;
  }

  private _handleDocumentKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._pendingConfirm) {
      ev.preventDefault();
      ev.stopPropagation();
      this._cancelConfirm();
    }
  };

  private _reconcilePendingConfirm(): void {
    if (!this._pendingConfirm) return;
    const data = this._data;
    const hasTargetEntity = Boolean(data?.entities?.growth_phase || data?.entities?.status);
    if (!data?.found || !hasTargetEntity) {
      this._closeConfirm(false);
      return;
    }
    const phase = data.phase;
    if (this._pendingConfirm === "finish_drying" && (phase === "drying" || phase === "curing")) {
      this._closeConfirm(false);
    } else if (this._pendingConfirm === "finish_curing" && phase !== "drying") {
      this._closeConfirm(false);
    } else if (
      this._pendingConfirm === "start_new" &&
      this._pendingConfirmRunId &&
      data.run_id &&
      data.run_id !== this._pendingConfirmRunId
    ) {
      // Guard multi-client race: another client already started a new run.
      this._closeConfirm(false);
    } else if (
      this._pendingConfirm === "reset_akf" &&
      (!data.carbon_filter || data.carbon_filter.wear_hours <= 0)
    ) {
      this._closeConfirm(false);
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

  private _dismissActionError = (): void => {
    this._actionError = null;
  };

  private _focusElement(selector: string): void {
    void this.updateComplete.then(() => {
      const el = this.shadowRoot?.querySelector<HTMLElement>(selector);
      el?.focus();
    });
  }

  private _closeConfirm(restoreFocus: boolean): void {
    const prevAction = this._pendingConfirm;
    this._pendingConfirm = null;
    this._pendingConfirmRunId = null;
    this._syncEscapeListener();
    if (restoreFocus && prevAction) {
      this._focusElement(`[data-lifecycle-action="${prevAction}"]`);
    }
  }

  private _requestConfirm(action: RunConfirmAction): void {
    this._actionError = null;
    if (this._pendingConfirm === action) {
      this._closeConfirm(false);
      return;
    }
    this._pendingConfirm = action;
    this._pendingConfirmRunId = action === "start_new" ? (this._data?.run_id ?? null) : null;
    this._syncEscapeListener();
    // Focus Cancel by default so accidental Enter never confirms an irreversible reset.
    this._focusElement('[data-confirm-cancel="true"]');
  }

  private _cancelConfirm = (): void => {
    this._actionError = null;
    this._closeConfirm(true);
  };

  private _handleKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._pendingConfirm) {
      ev.preventDefault();
      ev.stopPropagation();
      this._cancelConfirm();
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

    const errorScope: "akf" | "lifecycle" = action === "reset_akf" ? "akf" : "lifecycle";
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
      this._closeConfirm(false);
      showToast(toastMsg, { host: this, kind: "success" });
      if (!this._wsSub.isSubscribed) {
        await this._wsSub.refresh();
      }
    } catch (err) {
      this._actionError = {
        scope: errorScope,
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._busyAction = null;
    }
  }

  private _renderActionError(scope: "akf" | "lifecycle"): TemplateResult | typeof nothing {
    if (!this._actionError || this._actionError.scope !== scope) return nothing;
    return html`
      <div class="kc-alert is-error run-action-error" role="alert" data-action-error-scope=${scope}>
        <span>${this._actionError.message}</span>
        <button
          type="button"
          class="kc-alert-dismiss"
          data-dismiss-action-error="true"
          aria-label=${this._t("dismiss_btn")}
          @click=${this._dismissActionError}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>
    `;
  }

  private _renderConfirmBar(
    data: RunOverviewPayload,
    scope: "akf" | "lifecycle",
  ): TemplateResult | typeof nothing {
    const action = this._pendingConfirm;
    if (!action) return nothing;
    if (scope === "akf" && action !== "reset_akf") return nothing;
    if (scope === "lifecycle" && action === "reset_akf") return nothing;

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
    const destructive = isDestructiveConfirmAction(data.phase, action);
    const confirmBtnClass = destructive
      ? "kc-btn-secondary is-danger run-confirm-danger"
      : "kc-btn-tonal";

    return html`
      <div
        class="run-confirm-bar ${destructive ? "is-danger" : ""}"
        role="alertdialog"
        aria-modal="false"
        aria-label=${promptText}
        data-confirm-action=${action}
      >
        <span class="run-confirm-text">
          <ha-icon
            icon=${destructive ? "mdi:alert-octagon-outline" : "mdi:alert-outline"}
            aria-hidden="true"
          ></ha-icon>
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
            class=${confirmBtnClass}
            data-confirm-yes=${action}
            ?disabled=${busy}
            @click=${() => void this._executeConfirmedAction(action)}
          >
            ${this._busyAction === action ? this._t("working_btn") : confirmLabel}
          </button>
        </span>
      </div>
    `;
  }

  private _renderEnergyTile(opts: {
    kpiKey: string;
    label: string;
    value: string;
    sub?: string;
    muted?: boolean;
    entityId?: string | null;
    title?: string;
  }): TemplateResult {
    const clickable = Boolean(opts.entityId);
    const content = html`
      <span class="run-kpi-top">
        <span class="run-kpi-lbl">${opts.label}</span>
        ${
          clickable
            ? html`<ha-icon
                class="run-open-icon"
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>`
            : nothing
        }
      </span>
      <span class="run-kpi-val run-tabular ${opts.muted ? "is-muted" : ""}">${opts.value}</span>
      ${opts.sub ? html`<span class="run-kpi-sub run-tabular">${opts.sub}</span>` : nothing}
    `;

    if (!clickable) {
      return html`
        <div
          class="run-kpi-tile is-static"
          data-kpi=${opts.kpiKey}
          title=${opts.title || ""}
        >
          ${content}
        </div>
      `;
    }

    return html`
      <button
        type="button"
        class="run-kpi-tile"
        data-kpi=${opts.kpiKey}
        title=${opts.title || this._t("open_details")}
        @click=${() => this._openMoreInfo(opts.entityId)}
      >
        ${content}
      </button>
    `;
  }

  private _renderEnergyBlock(
    data: RunOverviewPayload,
    energy: RunEnergyPayload,
    lang: string,
  ): TemplateResult {
    const tariffStr = formatTariff(energy.tariff_per_kwh, energy.currency, lang);
    const geneticsLabel =
      data.genetics_type === "autoflower"
        ? this._t("genetics_autoflower")
        : this._t("genetics_photoperiod");
    const tariffHint = this._t("cost_tariff_hint", { tariff: tariffStr });
    const openHint = this._t("open_details");
    const runCostTitle = energy.run_cost_entity_id ? `${tariffHint} · ${openHint}` : tariffHint;
    const energyTooltip = this._t("energy_tooltip", {
      tariff: tariffStr,
      genetics: geneticsLabel,
    });

    let forecastVal: string;
    let forecastSub: string;
    let forecastMuted = false;
    const forecastTitleParts: string[] = [tariffHint];

    if (energy.warmup_complete && energy.projected_cost !== null) {
      forecastVal = formatCurrency(energy.projected_cost, energy.currency, lang);
      if (energy.projected_total_kwh !== null && Number.isFinite(energy.projected_total_kwh)) {
        forecastTitleParts.push(
          this._t("cost_projected_kwh_hint", {
            kwh: formatEnergyKwh(energy.projected_total_kwh, lang),
          }),
        );
      }
      if (energy.assumed_remaining_days === 0) {
        forecastSub = this._t("cost_forecast_final");
      } else if (energy.avg_daily_cost !== null) {
        const daily = formatCurrency(energy.avg_daily_cost, energy.currency, lang);
        forecastSub =
          energy.assumed_remaining_days === 1
            ? this._t("cost_daily_hint_one", { daily })
            : this._t("cost_daily_hint", {
                daily,
                days: energy.assumed_remaining_days,
              });
      } else {
        forecastSub = "";
      }
    } else if (energy.warmup_remaining_hours > 0) {
      forecastVal = this._t("cost_warmup", {
        hours: Math.max(1, Math.ceil(energy.warmup_remaining_hours)),
      });
      forecastSub = this._t("cost_warmup_hint");
      forecastMuted = true;
    } else {
      forecastVal = this._t("cost_no_usage");
      forecastSub = this._t("cost_no_usage_hint");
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
              class="run-watt-pill run-tabular"
              data-live-power="true"
              title=${openHint}
              @click=${() => this._openMoreInfo(energy.live_power_entity_id)}
            >
              <ha-icon class="run-watt-icon" icon="mdi:flash" aria-hidden="true"></ha-icon>
              <span>${formatWatts(energy.live_power_w, lang)}</span>
              <ha-icon
                class="run-open-icon"
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>
            </button>
          `
        : html`
            <span
              class="run-watt-pill is-static run-tabular"
              data-live-power="true"
              title=${this._t("live_power_summed_hint")}
            >
              <ha-icon class="run-watt-icon" icon="mdi:flash" aria-hidden="true"></ha-icon>
              <span>${formatWatts(energy.live_power_w, lang)}</span>
            </span>
          `;
    } else if (energy.live_power_unavailable) {
      const unavailTitle = energy.live_power_entity_id
        ? `${this._t("live_power_unavailable_hint")} · ${openHint}`
        : this._t("live_power_unavailable_hint");
      livePowerPill = energy.live_power_entity_id
        ? html`
            <button
              type="button"
              class="run-watt-pill is-unavailable"
              data-live-power="unavailable"
              title=${unavailTitle}
              @click=${() => this._openMoreInfo(energy.live_power_entity_id)}
            >
              <ha-icon
                class="run-watt-icon is-error"
                icon="mdi:flash-off"
                aria-hidden="true"
              ></ha-icon>
              <span>${this._t("live_power_unavailable")}</span>
              <ha-icon
                class="run-open-icon"
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>
            </button>
          `
        : html`
            <span
              class="run-watt-pill is-static is-unavailable"
              data-live-power="unavailable"
              title=${unavailTitle}
            >
              <ha-icon
                class="run-watt-icon is-error"
                icon="mdi:flash-off"
                aria-hidden="true"
              ></ha-icon>
              <span>${this._t("live_power_unavailable")}</span>
            </span>
          `;
    }

    return html`
      <div class="run-section" data-energy-block="true">
        <div class="run-sec-head">
          <span class="run-sec-title">
            <ha-icon icon="mdi:lightning-bolt-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("energy_heading")}</span>
            <kc-tooltip
              label=${this._t("energy_tooltip_label")}
              text=${energyTooltip}
            ></kc-tooltip>
          </span>
          ${livePowerPill}
        </div>

        <div class="run-kpi-grid run-energy-grid">
          ${this._renderEnergyTile({
            kpiKey: "run_energy",
            label: this._t("energy_run_label"),
            value: formatEnergyKwh(energy.run_energy_kwh, lang),
            entityId: energy.run_energy_entity_id,
          })}
          ${this._renderEnergyTile({
            kpiKey: "lifetime_energy",
            label: this._t("energy_total_label"),
            value: formatEnergyKwh(energy.lifetime_energy_kwh, lang),
            entityId: energy.lifetime_energy_entity_id,
          })}
          ${this._renderEnergyTile({
            kpiKey: "run_cost",
            label: this._t("cost_run_label"),
            value: formatCurrency(energy.run_cost, energy.currency, lang),
            entityId: energy.run_cost_entity_id,
            title: runCostTitle,
          })}
          ${this._renderEnergyTile({
            kpiKey: "projected_cost",
            label: this._t("cost_forecast_label"),
            value: forecastVal,
            sub: forecastSub,
            muted: forecastMuted,
            entityId: energy.projected_cost_entity_id,
            title: forecastTitle,
          })}
        </div>
      </div>
    `;
  }

  private _renderCarbonFilterBlock(
    data: RunOverviewPayload,
    akf: RunCarbonFilterPayload,
    lang: string,
    hasTargetEntity: boolean,
  ): TemplateResult {
    const tone = akfTone(akf.status);
    const barPct = Math.max(0, Math.min(100, akf.wear_pct));
    const displayPct = akfDisplayPercent(akf.wear_pct);
    const usedStr = formatHours(akf.wear_hours, lang);
    const maxStr = formatHours(akf.max_hours, lang);
    const statusLabel = this._t(akfStatusLabelKey(akf.status));
    const ariaProgress = this._t("akf_aria_progress", {
      used: usedStr,
      max: maxStr,
      pct: displayPct,
    });
    const showMultiplier = akf.current_multiplier > 1.05 && akf.canopy_rh_pct !== null;
    const isConfirmingReset = this._pendingConfirm === "reset_akf";
    const resetBtnClass =
      akf.status === "replace"
        ? `kc-btn-tonal run-akf-reset-btn ${isConfirmingReset ? "is-confirming" : ""}`
        : `kc-btn-secondary run-akf-reset-btn ${isConfirmingReset ? "is-confirming" : ""}`;

    return html`
      <div class="run-section" data-akf-block="true">
        <div class="run-sec-head">
          <span class="run-sec-title">
            <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
            <span>${this._t("akf_heading")}</span>
            <kc-tooltip
              label=${this._t("akf_tooltip_label")}
              text=${this._t("akf_tooltip", { max: maxStr })}
            ></kc-tooltip>
          </span>
          ${
            hasTargetEntity
              ? html`
                  <button
                    type="button"
                    class=${resetBtnClass}
                    data-lifecycle-action="reset_akf"
                    aria-expanded=${isConfirmingReset ? "true" : "false"}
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
            aria-valuenow=${Math.min(100, Math.round(barPct))}
          >
            <div
              class="run-akf-fill is-${tone} ${barPct > 0 ? "has-wear" : ""}"
              style="width: ${barPct.toFixed(1)}%"
            ></div>
          </div>
          ${
            akf.entity_id
              ? html`
                  <button
                    type="button"
                    class="run-akf-hours-btn run-tabular"
                    title=${this._t("open_details")}
                    @click=${() => this._openMoreInfo(akf.entity_id)}
                  >
                    <span>${this._t("akf_progress", { used: usedStr, max: maxStr })}</span>
                    <ha-icon
                      class="run-open-icon"
                      icon="mdi:open-in-new"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                `
              : html`
                  <span class="run-akf-hours-static run-tabular">
                    ${this._t("akf_progress", { used: usedStr, max: maxStr })}
                  </span>
                `
          }
        </div>

        <div class="run-akf-meta">
          <span class="run-akf-status run-tabular">
            <ha-icon
              class="run-status-icon is-${tone}"
              icon=${statusToneIcon(tone)}
              aria-hidden="true"
            ></ha-icon>
            <span>${statusLabel} · ${formatPercent(displayPct, 0, lang)}</span>
          </span>
          ${
            showMultiplier
              ? html`
                  <span class="run-akf-mult run-tabular">
                    <ha-icon icon="mdi:water-alert-outline" aria-hidden="true"></ha-icon>
                    <span>
                      ${this._t("akf_multiplier_hint", {
                        mult: formatDecimal(akf.current_multiplier, 1, lang),
                        rh: formatPercent(akf.canopy_rh_pct!, 0, lang),
                      })}
                    </span>
                  </span>
                `
              : nothing
          }
        </div>

        ${this._renderActionError("akf")}
        ${this._renderConfirmBar(data, "akf")}
      </div>
    `;
  }

  private _renderDayTrigger(
    kind: "run_day" | "phase_day",
    label: string,
    entityId: string | null | undefined,
  ): TemplateResult {
    if (!entityId) {
      return html`<span class="run-day-static" data-day-btn=${kind}>${label}</span>`;
    }
    return html`
      <button
        type="button"
        class="run-day-btn"
        data-day-btn=${kind}
        title=${this._t("open_details")}
        @click=${() => this._openMoreInfo(entityId)}
      >
        ${label}
      </button>
    `;
  }

  private _renderHeader(growboxName?: string): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    return html`
      <div class="kc-card-header">
        <span class="kc-card-title">
          <ha-icon icon="mdi:chart-box-outline" aria-hidden="true"></ha-icon>
          <span>${this._t("title")}</span>
        </span>
        ${
          growboxName
            ? html`<div class="kc-card-header-badges"><span class="kc-badge">${growboxName}</span></div>`
            : nothing
        }
      </div>
    `;
  }

  private _renderSkeleton(): TemplateResult {
    return html`
      <div class="kc-skeleton" aria-hidden="true">
        <div class="kc-skel-row">
          <span class="kc-skel-box run-skel-circle"></span>
          <div class="run-skel-head-lines">
            <span class="kc-skel-box" style="width: 58%; height: 15px"></span>
            <span class="kc-skel-box" style="width: 42%; height: 12px"></span>
          </div>
          <span class="kc-skel-box" style="width: 96px; height: 22px; border-radius: 999px"></span>
        </div>
        <div class="run-skel-grid">
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
        </div>
        <span class="kc-skel-box" style="width: 38%; height: 13px"></span>
        <div class="run-skel-grid">
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
        </div>
        <span class="kc-skel-box" style="width: 100%; height: 12px; border-radius: 999px"></span>
        <div class="run-skel-grid">
          <span class="kc-skel-box" style="height: 36px; border-radius: 999px"></span>
          <span class="kc-skel-box" style="height: 36px; border-radius: 999px"></span>
        </div>
      </div>
    `;
  }

  override render(): TemplateResult {
    const lang = this._lang();

    if (this._loading && !this._data) {
      return html`
        <ha-card aria-busy="true" aria-label=${this._t("loading")}>
          ${this._renderHeader(this._config.growbox)}
          ${this._renderSkeleton()}
        </ha-card>
      `;
    }

    if (this._error && !this._data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${this._t("load_error")} ${this._error}</span>
            </span>
            <button
              type="button"
              class="kc-retry-btn"
              data-retry="true"
              @click=${this._handleRetry}
            >
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              <span>${this._t("retry")}</span>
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
          <div class="kc-empty-state">
            <ha-icon icon="mdi:chart-box-outline" aria-hidden="true"></ha-icon>
            <span>${data?.empty_message || this._t("not_found")}</span>
          </div>
        </ha-card>
      `;
    }

    const phaseColor = phaseAccentColor(data.phase);
    const stabPres = resolveStabilityPresentation(data.stability_level, data.limiting_factor);
    const stabHint = stabPres.factorKey
      ? this._t(stabPres.hintKey, { factor: this._t(stabPres.factorKey) })
      : this._t(stabPres.hintKey);
    const stabTileToneClass =
      stabPres.tone === "warn" || stabPres.tone === "error" ? `is-${stabPres.tone}` : "";
    const hasTargetEntity = Boolean(data.entities?.growth_phase || data.entities?.status);
    const showFinishDrying = data.phase !== "drying" && data.phase !== "curing";
    const showFinishCuring = data.phase === "drying";
    const akfReplaceDue = data.carbon_filter?.status === "replace";
    const stabClickable = Boolean(data.entities?.stability_score);

    const finishDryingClass = `${isPrimaryLifecycleAction(data.phase, "finish_drying") ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${this._pendingConfirm === "finish_drying" ? "is-confirming" : ""}`;
    const finishCuringClass = `${isPrimaryLifecycleAction(data.phase, "finish_curing") ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${this._pendingConfirm === "finish_curing" ? "is-confirming" : ""}`;
    const startNewClass = `${isPrimaryLifecycleAction(data.phase, "start_new") ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${this._pendingConfirm === "start_new" ? "is-confirming" : ""}`;

    const hasCurrentStability =
      data.stability_current_pct !== null &&
      data.stability_current_pct !== undefined &&
      Number.isFinite(data.stability_current_pct);

    const stabilityCurrentContent = html`
      <span class="run-kpi-top">
        <span class="run-kpi-lbl">${this._t("stability_current_label")}</span>
        <span class="run-kpi-icons">
          <ha-icon
            class="run-status-icon is-${stabPres.tone}"
            icon=${stabPres.icon}
            aria-hidden="true"
          ></ha-icon>
          ${
            stabClickable
              ? html`<ha-icon
                  class="run-open-icon"
                  icon="mdi:open-in-new"
                  aria-hidden="true"
                ></ha-icon>`
              : nothing
          }
        </span>
      </span>
      ${
        hasCurrentStability
          ? html`
              <span class="run-kpi-val run-tabular">
                ${formatPercent(data.stability_current_pct!, 1, lang)}
              </span>
            `
          : html`<span class="run-kpi-val is-muted">—</span>`
      }
      <span class="run-kpi-sub is-${stabPres.hintTone}">${stabHint}</span>
    `;

    return html`
      <ha-card
        style="--run-phase-color: ${phaseColor}"
        @keydown=${this._handleKeyDown}
      >
        ${this._renderHeader(data.growbox)}
        <div class="run-stack">
          ${
            akfReplaceDue && data.carbon_filter
              ? html`
                  <!-- Run & Nav cards use 3-tier AKF error tone at >=95% while Overview keeps it warning below P0/P1. -->
                  <div
                    class="kc-alert is-error run-top-alert"
                    role="status"
                    aria-live="polite"
                    data-akf-alert="replace"
                  >
                    <span class="run-top-alert-body">
                      <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
                      <span>
                        ${this._t("akf_alert_replace", {
                          pct: akfDisplayPercent(data.carbon_filter.wear_pct),
                        })}
                      </span>
                    </span>
                  </div>
                `
              : nothing
          }

          <div class="run-head">
            <span class="run-icon-badge" aria-hidden="true">
              <ha-icon icon=${phaseIcon(data.phase)}></ha-icon>
            </span>
            <div class="run-titles">
              <div class="run-title-row">
                <span class="run-name" title=${data.run_name || ""}>${data.run_name}</span>
                <span class="run-phase-pill" title=${data.phase_label || ""}>
                  <span class="run-phase-dot" aria-hidden="true"></span>
                  <span class="run-phase-pill-text">${data.phase_label}</span>
                </span>
              </div>
              <span class="run-days-row run-tabular">
                ${this._renderDayTrigger(
                  "run_day",
                  this._t("run_day_short", { day: data.run_day ?? 1 }),
                  data.entities?.run_day,
                )}
                <span aria-hidden="true">·</span>
                ${this._renderDayTrigger(
                  "phase_day",
                  this._t("phase_day_short", { day: data.phase_day ?? 1 }),
                  data.entities?.phase_day,
                )}
              </span>
            </div>
          </div>

          <div class="run-kpi-grid">
            ${
              stabClickable
                ? html`
                    <button
                      type="button"
                      class="run-kpi-tile ${stabTileToneClass}"
                      data-kpi="stability_current"
                      title=${this._t("open_details")}
                      @click=${() => this._openMoreInfo(data.entities?.stability_score)}
                    >
                      ${stabilityCurrentContent}
                    </button>
                  `
                : html`
                    <div
                      class="run-kpi-tile is-static ${stabTileToneClass}"
                      data-kpi="stability_current"
                    >
                      ${stabilityCurrentContent}
                    </div>
                  `
            }

            <div class="run-kpi-tile is-static" data-kpi="stability_run_avg">
              <span class="run-kpi-top">
                <span class="run-kpi-lbl">${this._t("stability_run_avg_label")}</span>
              </span>
              ${
                data.stability_run_avg_pct !== null && data.stability_run_avg_pct !== undefined
                  ? html`
                      <span class="run-kpi-val run-tabular">
                        ${formatPercent(data.stability_run_avg_pct, 1, lang)}
                      </span>
                      <span class="run-kpi-sub">${this._t("stability_run_avg_hint")}</span>
                    `
                  : html`
                      <span class="run-kpi-val is-muted">${this._t("stability_no_avg")}</span>
                      <span class="run-kpi-sub">${this._t("stability_run_avg_hint")}</span>
                    `
              }
            </div>
          </div>

          ${data.energy ? this._renderEnergyBlock(data, data.energy, lang) : nothing}

          ${
            data.carbon_filter
              ? this._renderCarbonFilterBlock(data, data.carbon_filter, lang, hasTargetEntity)
              : nothing
          }

          ${
            hasTargetEntity
              ? html`
                  <div class="run-section" data-lifecycle-block="true">
                    ${this._renderActionError("lifecycle")}
                    ${this._renderConfirmBar(data, "lifecycle")}
                    <div class="run-actions-row">
                      ${
                        showFinishDrying
                          ? html`
                              <button
                                type="button"
                                class=${finishDryingClass}
                                data-lifecycle-action="finish_drying"
                                aria-expanded=${this._pendingConfirm === "finish_drying" ? "true" : "false"}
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
                                class=${finishCuringClass}
                                data-lifecycle-action="finish_curing"
                                aria-expanded=${this._pendingConfirm === "finish_curing" ? "true" : "false"}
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
                        class=${startNewClass}
                        data-lifecycle-action="start_new"
                        aria-expanded=${this._pendingConfirm === "start_new" ? "true" : "false"}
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
    "Consolidated run progress, Current vs. Run Avg climate stability, energy & electricity cost projection, carbon filter wear bar with reset, and guarded lifecycle actions.",
  preview: true,
});
