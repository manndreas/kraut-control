/**
 * Live Run, Energy & Maintenance Card (`custom:kraut-control-run-card`).
 *
 * Consolidates active run progress, climate stability (Current vs. Run Avg),
 * energy & electricity cost projection, humidity-weighted carbon filter (AKF)
 * wear with guarded reset, and inline-confirmed run lifecycle transitions into
 * one calm Home Assistant-native card.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_KPI_TILE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HarvestSlotPreference,
  HomeAssistant,
  LightsOnShiftPayload,
  RunCarbonFilterPayload,
  RunEnergyPayload,
  RunHarvestReadinessPayload,
  RunOverviewPayload,
  RunPhasePlanPayload,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  quantizePowerState,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  dryingReadinessLabelKey,
  formatCurrency,
  formatDecimal,
  formatDryingDetail,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatSlotWindowLocal,
  formatTariff,
  formatWatts,
  harvestWindowLabelKey,
  harvestWindowTone,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  limitingFactorKey,
  parseTrichomeSplit,
  phaseAccentColor,
  phaseIcon,
  type RunCardConfig,
  type RunConfirmAction,
  type RunTone,
  resolveStabilityPresentation,
  roleEnergyColor,
  type StabilityPresentation,
  stabilityTone,
  statusToneIcon,
  trichomeStageLabelKey,
} from "./helpers.ts";
import { RUN_CARD_STYLES } from "./styles.ts";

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
  roleEnergyColor,
  stabilityTone,
  statusToneIcon,
};

interface ScopedActionError {
  scope: "akf" | "lifecycle" | "plan" | "shift" | "harvest";
  message: string;
}

export class KrautControlRunCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_KPI_TILE_STYLES,
    KC_CONFIRM_BAR_STYLES,
    RUN_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _busyAction: { state: true },
    _actionError: { state: true },
    _editingPlan: { state: true },
    _planDraft: { state: true },
    _savingPlan: { state: true },
    _cancellingShift: { state: true },
    _editingHarvestTarget: { state: true },
    _harvestTargetDraft: { state: true },
    _savingHarvest: { state: true },
    _loggingTrichomes: { state: true },
    _trichomeClear: { state: true },
    _trichomeCloudy: { state: true },
    _trichomeAmber: { state: true },
    _trichomeNote: { state: true },
    _savingTrichomes: { state: true },
  };

  static getStubConfig(): RunCardConfig {
    return cardMeta("kraut-control-run-card").stubConfig() as unknown as RunCardConfig;
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-run-card");
  }

  private _pendingConfirmRunId: string | null = null;
  private readonly _confirm = new ConfirmActionController<RunConfirmAction>(this, {
    requireConnected: false,
    isBusy: () => this._busyAction !== null,
    onCancel: () => {
      this._actionError = null;
    },
    onClose: () => {
      this._pendingConfirmRunId = null;
    },
  });
  private readonly _widget: WidgetDataController<RunOverviewPayload>;

  declare private _config: RunCardConfig;
  declare private _busyAction: RunConfirmAction | null;
  declare private _actionError: ScopedActionError | null;
  declare private _editingPlan: boolean;
  declare private _planDraft: Record<string, number>;
  declare private _savingPlan: boolean;
  declare private _cancellingShift: boolean;
  declare private _editingHarvestTarget: boolean;
  declare private _harvestTargetDraft: string;
  declare private _savingHarvest: boolean;
  declare private _loggingTrichomes: boolean;
  declare private _trichomeClear: string;
  declare private _trichomeCloudy: string;
  declare private _trichomeAmber: string;
  declare private _trichomeNote: string;
  declare private _savingTrichomes: boolean;

  constructor() {
    super();
    this._config = {};
    this._busyAction = null;
    this._actionError = null;
    this._editingPlan = false;
    this._planDraft = {};
    this._savingPlan = false;
    this._cancellingShift = false;
    this._editingHarvestTarget = false;
    this._harvestTargetDraft = "";
    this._savingHarvest = false;
    this._loggingTrichomes = false;
    this._trichomeClear = "10";
    this._trichomeCloudy = "75";
    this._trichomeAmber = "15";
    this._trichomeNote = "";
    this._savingTrichomes = false;
    this._widget = new WidgetDataController<RunOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_run_overview",
      fallbackType: "kraut_control/run_overview",
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: () => {
        this._reconcilePendingConfirm();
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
    this._actionError = null;
    this._editingPlan = false;
    this._planDraft = {};
    this._editingHarvestTarget = false;
    this._loggingTrichomes = false;
    this._confirm.close(false);
    this._widget.resetForConfig(targetChanged, false, {
      resync: targetChanged || this._config.language !== prevLanguage || !this._widget.data,
    });
  }

  set hass(hass: HomeAssistant | undefined) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    const data = this._widget.data;
    let rows = 3;
    if (data?.phase_plan) rows += 1;
    if (data?.harvest_readiness) rows += 2;
    if (data?.energy) rows += 2;
    if (data?.carbon_filter) rows += 1;
    return rows;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-run-card").gridOptions };
  }

  private _lang(): string {
    if (this._config.language) return this._config.language;
    const hass = this._widget.hass;
    const hassLang = hass?.locale?.language || hass?.language;
    return resolveCardLang(hass, hassLang ? undefined : this._widget.data?.language);
  }

  private _t(key: RunCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(RUN_CARD_I18N, this._lang(), key, this._widget.data?.labels, params);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._lang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
  }

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const parts: string[] = [this._lang(), this._config.growbox || "", this._config.entity || ""];
    if (states && data) {
      const watchIds: (string | null | undefined)[] = [
        data.entities?.status,
        data.entities?.growth_phase,
        data.entities?.phase_day,
        data.entities?.run_day,
        data.entities?.stability_score,
        data.phase_plan?.phase_plan_due_entity_id,
        data.harvest_readiness?.harvest_slot_entity_id,
        data.energy?.run_energy_entity_id,
        data.energy?.lifetime_energy_entity_id,
        data.energy?.run_cost_entity_id,
        data.energy?.projected_cost_entity_id,
        data.carbon_filter?.entity_id,
      ];
      for (const eid of watchIds) {
        if (!eid) continue;
        parts.push(`${eid}:${states[eid]?.state ?? ""}`);
      }
      const statusAttrs = data.entities?.status ? states[data.entities.status]?.attributes : null;
      if (statusAttrs) {
        parts.push(`due:${String(statusAttrs.phase_plan_due ?? "")}`);
        const shiftAttr = statusAttrs.lights_on_shift as Record<string, unknown> | null | undefined;
        parts.push(
          shiftAttr
            ? `shift:${String(shiftAttr.current_time ?? "")}:${String(shiftAttr.target_time ?? "")}:${String(shiftAttr.completed_steps ?? "")}`
            : "shift:",
        );
      }
      const powerIds = new Set<string>();
      if (data.energy?.live_power_entity_id) {
        powerIds.add(data.energy.live_power_entity_id);
      }
      for (const pid of data.energy?.power_sensor_entity_ids ?? []) {
        if (pid) powerIds.add(pid);
      }
      for (const pid of powerIds) {
        parts.push(`${pid}=${quantizePowerState(states[pid]?.state)}`);
      }
    }
    return parts.join("|");
  }

  private _reconcilePendingConfirm(): void {
    this._confirm.reconcile((pending) => {
      const data = this._widget.data;
      const hasTargetEntity = Boolean(data?.entities?.growth_phase || data?.entities?.status);
      if (!data?.found || !hasTargetEntity) return false;
      const phase = data.phase;
      if (pending === "finish_drying" && (phase === "drying" || phase === "curing")) {
        return false;
      }
      if (pending === "finish_curing" && phase !== "drying") {
        return false;
      }
      if (
        pending === "start_new" &&
        this._pendingConfirmRunId &&
        data.run_id &&
        data.run_id !== this._pendingConfirmRunId
      ) {
        // Guard multi-client race: another client already started a new run.
        return false;
      }
      if (pending === "reset_akf" && (!data.carbon_filter || data.carbon_filter.wear_hours <= 0)) {
        return false;
      }
      return true;
    });
  }

  private _openMoreInfo(entityId: string | null | undefined): void {
    if (entityId) {
      dispatchMoreInfo(this, entityId);
    }
  }

  private _dismissActionError = (): void => {
    this._actionError = null;
  };

  private _requestConfirm(action: RunConfirmAction): void {
    this._actionError = null;
    // Focus Cancel by default so accidental Enter never confirms an irreversible reset.
    const opened = this._confirm.open(action, {
      open: '[data-confirm-cancel="true"]',
      returnPrimary: `[data-lifecycle-action="${action}"]`,
    });
    this._pendingConfirmRunId =
      opened && action === "start_new" ? (this._widget.data?.run_id ?? null) : null;
  }

  private async _executeConfirmedAction(action: RunConfirmAction): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const targetEid = data?.entities?.growth_phase || data?.entities?.status;
    if (!hass || !data || !targetEid || this._busyAction) return;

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
      await callHaService(hass, "kraut_control", service, serviceData, { entity_id: targetEid });
      this._confirm.close(false);
      showToast(toastMsg, { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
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

  private _renderActionError(
    scope: "akf" | "lifecycle" | "plan" | "shift" | "harvest",
  ): TemplateResult | typeof nothing {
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
    const action = this._confirm.pending;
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
        class="kc-confirm-bar run-confirm-bar ${destructive ? "is-danger" : "is-warn"}"
        role="alertdialog"
        aria-modal="false"
        aria-label=${promptText}
        data-confirm-action=${action}
      >
        <span class="kc-confirm-text run-confirm-text">
          <ha-icon
            icon=${destructive ? "mdi:alert-octagon-outline" : "mdi:alert-outline"}
            aria-hidden="true"
          ></ha-icon>
          <span>${promptText}</span>
        </span>
        <span class="kc-confirm-actions run-confirm-actions">
          <button
            type="button"
            class="kc-btn-secondary"
            data-confirm-cancel="true"
            ?disabled=${busy}
            @click=${this._confirm.cancel}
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
    range?: string;
    muted?: boolean;
    entityId?: string | null;
    title?: string;
  }): TemplateResult {
    const clickable = Boolean(opts.entityId);
    const content = html`
      <span class="kc-kpi-top run-kpi-top">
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
          title=${opts.title || ""}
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
        forecastRange = this._t("cost_range_hint", {
          low: formatCurrency(energy.projected_cost_low, energy.currency, lang),
          high: formatCurrency(energy.projected_cost_high, energy.currency, lang),
        });
        forecastTitleParts.push(forecastRange);
      }
      if (energy.projected_total_kwh !== null && Number.isFinite(energy.projected_total_kwh)) {
        forecastTitleParts.push(
          this._t("cost_projected_kwh_hint", {
            kwh: formatEnergyKwh(energy.projected_total_kwh, lang),
          }),
        );
      }
      if (energy.forecast_method) {
        const methodKey = `forecast_method_${energy.forecast_method}` as RunCardI18nKey;
        forecastTitleParts.push(this._t(methodKey));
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
              class="run-watt-pill kc-tabular"
              data-live-power="true"
              title=${openHint}
              @click=${() => this._openMoreInfo(energy.live_power_entity_id)}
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
              class="run-watt-pill is-static kc-tabular"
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
                class="kc-drill-icon run-open-icon"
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

        <div class="kc-kpi-grid run-kpi-grid run-energy-grid">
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
            range: forecastRange || undefined,
            sub: forecastSub,
            muted: forecastMuted,
            entityId: energy.projected_cost_entity_id,
            title: forecastTitle,
          })}
        </div>
        ${
          energy.role_breakdown && energy.role_breakdown.length > 0
            ? html`
                <div class="run-role-block" data-energy-roles="true">
                  <span class="run-role-heading">${this._t("role_breakdown_heading")}</span>
                  <div class="run-role-bar" role="img" aria-label=${this._t("role_breakdown_heading")}>
                    ${energy.role_breakdown.map(
                      (item) => html`
                        <span
                          class="run-role-seg"
                          style="width: ${Math.max(1, item.pct).toFixed(1)}%; background: ${roleEnergyColor(item.role)}"
                          title="${item.label}: ${formatPercent(item.pct, 0, lang)} (${formatEnergyKwh(item.kwh, lang)})"
                        ></span>
                      `,
                    )}
                  </div>
                  <div class="run-role-legend">
                    ${energy.role_breakdown.map(
                      (item) => html`
                        <span class="run-role-item kc-tabular" data-energy-role=${item.role}>
                          <span
                            class="run-role-dot"
                            style="background: ${roleEnergyColor(item.role)}"
                            aria-hidden="true"
                          ></span>
                          <span class="run-role-name">${item.label}</span>
                          <span class="run-role-pct">${formatPercent(item.pct, 0, lang)}</span>
                        </span>
                      `,
                    )}
                  </div>
                </div>
              `
            : nothing
        }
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
    const isConfirmingReset = this._confirm.is("reset_akf");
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
                    class="run-akf-hours-btn kc-tabular"
                    title=${this._t("open_details")}
                    @click=${() => this._openMoreInfo(akf.entity_id)}
                  >
                    <span>${this._t("akf_progress", { used: usedStr, max: maxStr })}</span>
                    <ha-icon
                      class="kc-drill-icon run-open-icon"
                      icon="mdi:open-in-new"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                `
              : html`
                  <span class="run-akf-hours-static kc-tabular">
                    ${this._t("akf_progress", { used: usedStr, max: maxStr })}
                  </span>
                `
          }
        </div>

        <div class="run-akf-meta">
          <span class="run-akf-status kc-tabular">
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
                  <span class="run-akf-mult kc-tabular">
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

  private _togglePlanEditor(plan: RunPhasePlanPayload): void {
    this._actionError = null;
    if (this._editingPlan) {
      this._editingPlan = false;
      return;
    }
    const draft: Record<string, number> = {};
    for (const item of plan.items) {
      draft[item.phase] = item.planned_days;
    }
    this._planDraft = draft;
    this._editingPlan = true;
  }

  private _onPlanInputChange(phase: string, ev: Event): void {
    const input = ev.currentTarget as HTMLInputElement | null;
    if (!input) return;
    const parsed = Number.parseInt(input.value, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(1, Math.min(365, parsed));
    this._planDraft = { ...this._planDraft, [phase]: clamped };
  }

  private async _savePhasePlan(data: RunOverviewPayload, resetToDefaults: boolean): Promise<void> {
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    if (!hass || !targetEid || this._savingPlan) return;
    this._savingPlan = true;
    this._actionError = null;
    try {
      const payload: Record<string, unknown> = resetToDefaults
        ? { reset_to_defaults: true }
        : { ...this._planDraft };
      await callHaService(hass, "kraut_control", "set_phase_plan", payload, {
        entity_id: targetEid,
      });
      this._editingPlan = false;
      showToast(this._t(resetToDefaults ? "phase_plan_reset_toast" : "phase_plan_saved_toast"), {
        host: this,
        kind: "success",
      });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      this._actionError = {
        scope: "plan",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._savingPlan = false;
    }
  }

  private async _cancelLightShift(data: RunOverviewPayload): Promise<void> {
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    if (!hass || !targetEid || this._cancellingShift) return;
    this._cancellingShift = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        { cancel: true },
        { entity_id: targetEid },
      );
      showToast(this._t("shift_cancelled_toast"), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      this._actionError = {
        scope: "shift",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._cancellingShift = false;
    }
  }

  private _renderShiftRow(
    data: RunOverviewPayload,
    shift: LightsOnShiftPayload,
    hasTargetEntity: boolean,
  ): TemplateResult {
    return html`
      <div class="run-shift-row" data-run-lights-on-shift="true">
        <span class="kc-chip run-shift-chip">
          <ha-icon icon="mdi:sun-clock-outline" aria-hidden="true"></ha-icon>
          <span>
            ${this._t("shift_badge", {
              current: shift.current_time,
              target: shift.target_time,
              done: shift.completed_steps,
              total: shift.total_steps,
            })}
          </span>
        </span>
        ${
          hasTargetEntity
            ? html`
              <button
                type="button"
                class="kc-btn-secondary kc-btn-sm run-shift-cancel-btn"
                data-run-cancel-shift="true"
                ?disabled=${this._cancellingShift}
                @click=${() => void this._cancelLightShift(data)}
              >
                ${this._t("shift_cancel_btn")}
              </button>
            `
            : nothing
        }
      </div>
      ${this._renderActionError("shift")}
    `;
  }

  private _renderPhasePlanBlock(
    data: RunOverviewPayload,
    plan: RunPhasePlanPayload,
    hasTargetEntity: boolean,
  ): TemplateResult {
    return html`
      <div class="run-section" data-phase-plan-block="true">
        <div class="run-sec-head">
          <span class="run-sec-title">
            <ha-icon icon="mdi:calendar-range-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("phase_plan_heading")}</span>
            <span class="run-plan-total kc-tabular">
              · ${this._t("phase_plan_total", { days: plan.total_planned_days })}
            </span>
          </span>
          ${
            hasTargetEntity
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary kc-btn-sm run-plan-edit-btn"
                  data-phase-plan-toggle="true"
                  aria-expanded=${this._editingPlan ? "true" : "false"}
                  @click=${() => this._togglePlanEditor(plan)}
                >
                  <ha-icon
                    icon=${this._editingPlan ? "mdi:close" : "mdi:pencil-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span>
                    ${this._t(this._editingPlan ? "phase_plan_close_btn" : "phase_plan_edit_btn")}
                  </span>
                </button>
              `
              : nothing
          }
        </div>

        ${
          plan.active_phase_due && plan.active_planned_days
            ? html`
              <div class="kc-alert is-warn run-plan-due" role="status" data-phase-plan-due="true">
                <span class="kc-alert-body run-plan-due-body">
                  <ha-icon icon="mdi:calendar-check-outline" aria-hidden="true"></ha-icon>
                  <span>
                    <strong>
                      ${this._t("phase_plan_due_badge", {
                        day: data.phase_day ?? 1,
                        planned: plan.active_planned_days,
                      })}
                    </strong>
                    <span class="run-plan-due-note">${this._t("phase_plan_due_note")}</span>
                  </span>
                </span>
              </div>
            `
            : nothing
        }

        <div class="run-plan-track" role="list">
          ${plan.items.map((item) => {
            const daysText =
              item.status === "active" && item.actual_days != null
                ? this._t("phase_plan_day_ratio", {
                    day: item.actual_days,
                    planned: item.planned_days,
                  })
                : this._t("phase_plan_days_short", { days: item.planned_days });
            return html`
              <span
                class="run-plan-step is-${item.status} ${item.due ? "is-due" : ""} ${item.is_custom ? "is-custom" : ""}"
                role="listitem"
                data-plan-phase=${item.phase}
                data-plan-status=${item.status}
              >
                <span class="run-plan-step-name">${item.label}</span>
                <span class="run-plan-step-days kc-tabular">${daysText}</span>
              </span>
            `;
          })}
        </div>

        ${this._renderActionError("plan")}

        ${
          this._editingPlan
            ? html`
              <div class="run-plan-editor" data-phase-plan-editor="true">
                <div class="run-plan-editor-grid">
                  ${plan.items.map(
                    (item) => html`
                      <label class="run-plan-field">
                        <span class="run-plan-field-lbl">${item.label}</span>
                        <input
                          type="number"
                          class="run-plan-input kc-tabular"
                          min="1"
                          max="365"
                          step="1"
                          data-plan-input=${item.phase}
                          .value=${String(this._planDraft[item.phase] ?? item.planned_days)}
                          @change=${(ev: Event) => this._onPlanInputChange(item.phase, ev)}
                          @input=${(ev: Event) => this._onPlanInputChange(item.phase, ev)}
                        />
                      </label>
                    `,
                  )}
                </div>
                <div class="run-plan-editor-actions">
                  <button
                    type="button"
                    class="kc-btn-tonal kc-btn-sm"
                    data-phase-plan-save="true"
                    ?disabled=${this._savingPlan}
                    @click=${() => void this._savePhasePlan(data, false)}
                  >
                    ${this._t(this._savingPlan ? "phase_plan_saving" : "phase_plan_save_btn")}
                  </button>
                  <button
                    type="button"
                    class="kc-btn-secondary kc-btn-sm"
                    data-phase-plan-reset="true"
                    ?disabled=${this._savingPlan}
                    @click=${() => void this._savePhasePlan(data, true)}
                  >
                    ${this._t("phase_plan_reset_btn")}
                  </button>
                </div>
              </div>
            `
            : nothing
        }
      </div>
    `;
  }

  private _toggleHarvestTargetEditor(hr: RunHarvestReadinessPayload): void {
    this._actionError = null;
    this._editingHarvestTarget = !this._editingHarvestTarget;
    if (this._editingHarvestTarget) {
      this._harvestTargetDraft =
        hr.expected_harvest_day != null ? String(hr.expected_harvest_day) : "";
    }
  }

  private _toggleTrichomeLogger(): void {
    this._actionError = null;
    this._loggingTrichomes = !this._loggingTrichomes;
  }

  private async _updateHarvestMetadata(
    data: RunOverviewPayload,
    serviceData: Record<string, unknown>,
    toastKey: RunCardI18nKey,
  ): Promise<void> {
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    if (!hass || !targetEid || this._savingHarvest) return;
    this._savingHarvest = true;
    this._actionError = null;
    try {
      await callHaService(hass, "kraut_control", "update_run_metadata", serviceData, {
        entity_id: targetEid,
      });
      this._editingHarvestTarget = false;
      showToast(this._t(toastKey), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      this._actionError = {
        scope: "harvest",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._savingHarvest = false;
    }
  }

  private async _saveHarvestTargetDay(data: RunOverviewPayload, clear: boolean): Promise<void> {
    const parsed = clear ? 0 : Number.parseInt(this._harvestTargetDraft.trim(), 10);
    if (!clear && (!Number.isFinite(parsed) || parsed < 21 || parsed > 240)) return;
    await this._updateHarvestMetadata(
      data,
      { expected_harvest_day: parsed },
      "harvest_target_saved_toast",
    );
  }

  private async _setHarvestSlotPreference(
    data: RunOverviewPayload,
    pref: HarvestSlotPreference,
  ): Promise<void> {
    await this._updateHarvestMetadata(
      data,
      { harvest_slot_preference: pref },
      "harvest_slot_updated_toast",
    );
  }

  private async _toggleHarvestReady(data: RunOverviewPayload, nextVal: boolean): Promise<void> {
    await this._updateHarvestMetadata(
      data,
      { harvest_ready_marked: nextVal },
      "harvest_ready_updated_toast",
    );
  }

  private async _submitTrichomeCheck(data: RunOverviewPayload, ev: Event): Promise<void> {
    ev.preventDefault();
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    const split = parseTrichomeSplit(
      this._trichomeClear,
      this._trichomeCloudy,
      this._trichomeAmber,
    );
    if (!hass || !targetEid || !split.valid || this._savingTrichomes) return;
    this._savingTrichomes = true;
    this._actionError = null;
    const summaryText =
      this._trichomeNote.trim() ||
      `${split.clear}% clear · ${split.cloudy}% cloudy · ${split.amber}% amber`;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "add_journal_entry",
        {
          category: "trichome_check",
          text: summaryText,
          trichome_clear_pct: split.clear,
          trichome_cloudy_pct: split.cloudy,
          trichome_amber_pct: split.amber,
        },
        { entity_id: targetEid },
      );
      this._loggingTrichomes = false;
      this._trichomeNote = "";
      showToast(this._t("trichome_saved_toast"), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      this._actionError = {
        scope: "harvest",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._savingTrichomes = false;
    }
  }

  private _renderHarvestReadinessBlock(
    data: RunOverviewPayload,
    hr: RunHarvestReadinessPayload,
    lang: string,
    hasTargetEntity: boolean,
  ): TemplateResult {
    const winTone = harvestWindowTone(hr.window_status);
    const dayRatioKey: RunCardI18nKey =
      hr.reference_basis === "total_day" ? "harvest_total_day_ratio" : "harvest_flower_day_ratio";
    const dayRatioText = this._t(dayRatioKey, {
      day: hr.current_day,
      start: hr.window_start_day,
      end: hr.window_end_day,
    });
    const progressPct = Math.max(0, Math.min(100, hr.progress_pct));
    const latest = hr.latest_trichomes ?? null;
    const dryingDetail = formatDryingDetail(hr.drying_room_temp_c, hr.drying_room_rh_pct, lang);
    const dryingLabel = this._t(
      dryingReadinessLabelKey(hr.drying_readiness_status),
      dryingDetail ? { detail: dryingDetail } : undefined,
    );
    const dryingOk = hr.drying_readiness_status === "ready";
    const dryingWarn =
      hr.drying_readiness_status === "warm" ||
      hr.drying_readiness_status === "humid" ||
      hr.drying_readiness_status === "dry" ||
      hr.drying_readiness_status === "cold";
    const slotWindowStr = formatSlotWindowLocal(hr.slot_start_utc, hr.slot_end_utc, lang);
    const split = parseTrichomeSplit(
      this._trichomeClear,
      this._trichomeCloudy,
      this._trichomeAmber,
    );

    return html`
      <div class="run-section run-harvest-block" data-harvest-readiness="true">
        <div class="run-sec-head">
          <span class="run-sec-title">
            <ha-icon icon="mdi:flower-tulip-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("harvest_heading")}</span>
            <kc-tooltip
              label=${this._t("harvest_tooltip_label")}
              text=${this._t("harvest_tooltip")}
            ></kc-tooltip>
          </span>
          <span class="run-harvest-head-right">
            <span class="kc-chip run-harvest-chip is-${winTone}" data-harvest-window-status=${hr.window_status}>
              ${this._t(harvestWindowLabelKey(hr.window_status))}
            </span>
            ${
              hasTargetEntity
                ? html`
                  <button
                    type="button"
                    class="kc-btn-secondary kc-btn-sm"
                    data-harvest-target-toggle="true"
                    aria-expanded=${this._editingHarvestTarget ? "true" : "false"}
                    @click=${() => this._toggleHarvestTargetEditor(hr)}
                  >
                    <ha-icon icon="mdi:calendar-edit-outline" aria-hidden="true"></ha-icon>
                    <span>${this._t("harvest_edit_target_btn")}</span>
                  </button>
                `
                : nothing
            }
          </span>
        </div>

        <div class="run-harvest-window-row">
          <span class="run-harvest-day-lbl kc-tabular">${dayRatioText}</span>
          ${
            hr.expected_harvest_day != null
              ? html`<span class="kc-chip run-harvest-target-chip kc-tabular" data-expected-harvest-day=${hr.expected_harvest_day}>
                ${this._t("harvest_target_day_badge", { day: hr.expected_harvest_day })}
              </span>`
              : nothing
          }
        </div>
        <div
          class="run-akf-track"
          role="progressbar"
          aria-label=${dayRatioText}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${Math.round(progressPct)}
        >
          <div
            class="run-akf-fill is-${winTone} ${progressPct > 0 ? "has-wear" : ""}"
            style="width: ${progressPct.toFixed(1)}%"
          ></div>
        </div>

        ${
          this._editingHarvestTarget
            ? html`
              <div class="run-harvest-inline-box" data-harvest-target-editor="true">
                <input
                  type="number"
                  class="run-plan-input kc-tabular"
                  min="21"
                  max="240"
                  step="1"
                  data-harvest-target-input="true"
                  placeholder=${this._t("harvest_target_placeholder")}
                  .value=${this._harvestTargetDraft}
                  @input=${(ev: Event) => {
                    this._harvestTargetDraft = (ev.target as HTMLInputElement).value;
                  }}
                />
                <button
                  type="button"
                  class="kc-btn-tonal kc-btn-sm"
                  data-harvest-target-save="true"
                  ?disabled=${this._savingHarvest}
                  @click=${() => void this._saveHarvestTargetDay(data, false)}
                >
                  ${this._t("harvest_target_save")}
                </button>
                ${
                  hr.expected_harvest_day != null
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary kc-btn-sm"
                        data-harvest-target-clear="true"
                        ?disabled=${this._savingHarvest}
                        @click=${() => void this._saveHarvestTargetDay(data, true)}
                      >
                        ${this._t("harvest_target_clear")}
                      </button>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        <div class="run-trichome-box" data-trichome-summary="true">
          <div class="run-trichome-head">
            <span class="run-trichome-title">
              <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
              <span>${this._t("trichome_heading")}</span>
              <span class="run-trichome-stage">· ${this._t(trichomeStageLabelKey(hr.trichome_stage))}</span>
            </span>
            ${
              hasTargetEntity
                ? html`
                  <button
                    type="button"
                    class="kc-btn-secondary kc-btn-sm"
                    data-trichome-log-toggle="true"
                    aria-expanded=${this._loggingTrichomes ? "true" : "false"}
                    @click=${() => this._toggleTrichomeLogger()}
                  >
                    <ha-icon icon=${this._loggingTrichomes ? "mdi:close" : "mdi:plus"} aria-hidden="true"></ha-icon>
                    <span>${this._t(this._loggingTrichomes ? "trichome_log_close" : "trichome_log_btn")}</span>
                  </button>
                `
                : nothing
            }
          </div>

          ${
            latest
              ? html`
                <div class="run-trichome-bar" role="img" aria-label=${this._t("trichome_latest", {
                  clear: latest.clear_pct,
                  cloudy: latest.cloudy_pct,
                  amber: latest.amber_pct,
                  day: latest.run_day,
                })}>
                  ${latest.clear_pct > 0 ? html`<span class="run-tri-seg is-clear" style="width: ${latest.clear_pct}%"></span>` : nothing}
                  ${latest.cloudy_pct > 0 ? html`<span class="run-tri-seg is-cloudy" style="width: ${latest.cloudy_pct}%"></span>` : nothing}
                  ${latest.amber_pct > 0 ? html`<span class="run-tri-seg is-amber" style="width: ${latest.amber_pct}%"></span>` : nothing}
                </div>
                <div class="run-trichome-meta kc-tabular">
                  <span>${this._t("trichome_latest", {
                    clear: latest.clear_pct,
                    cloudy: latest.cloudy_pct,
                    amber: latest.amber_pct,
                    day: latest.run_day,
                  })}</span>
                  ${
                    hr.estimated_days_to_target != null
                      ? html`<span class="run-trichome-trend" data-trichome-trend="true">
                        ${
                          hr.estimated_days_to_target === 0
                            ? this._t("trichome_trend_ready")
                            : this._t("trichome_trend_days", { days: hr.estimated_days_to_target })
                        }
                      </span>`
                      : nothing
                  }
                </div>
              `
              : html`<span class="run-harvest-muted">${this._t("trichome_none")}</span>`
          }

          ${
            this._loggingTrichomes
              ? html`
                <form
                  class="run-trichome-form"
                  data-trichome-log-form="true"
                  @submit=${(ev: Event) => void this._submitTrichomeCheck(data, ev)}
                >
                  <div class="run-trichome-inputs">
                    <label class="run-plan-field">
                      <span class="run-plan-field-lbl">${this._t("trichome_clear_lbl")}</span>
                      <input
                        type="number"
                        class="run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="clear"
                        .value=${this._trichomeClear}
                        @input=${(ev: Event) => {
                          this._trichomeClear = (ev.target as HTMLInputElement).value;
                        }}
                      />
                    </label>
                    <label class="run-plan-field">
                      <span class="run-plan-field-lbl">${this._t("trichome_cloudy_lbl")}</span>
                      <input
                        type="number"
                        class="run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="cloudy"
                        .value=${this._trichomeCloudy}
                        @input=${(ev: Event) => {
                          this._trichomeCloudy = (ev.target as HTMLInputElement).value;
                        }}
                      />
                    </label>
                    <label class="run-plan-field">
                      <span class="run-plan-field-lbl">${this._t("trichome_amber_lbl")}</span>
                      <input
                        type="number"
                        class="run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="amber"
                        .value=${this._trichomeAmber}
                        @input=${(ev: Event) => {
                          this._trichomeAmber = (ev.target as HTMLInputElement).value;
                        }}
                      />
                    </label>
                  </div>
                  <input
                    type="text"
                    class="run-plan-input"
                    maxlength="240"
                    data-trichome-note="true"
                    placeholder=${this._t("trichome_note_placeholder")}
                    .value=${this._trichomeNote}
                    @input=${(ev: Event) => {
                      this._trichomeNote = (ev.target as HTMLInputElement).value;
                    }}
                  />
                  ${
                    !split.valid
                      ? html`<span class="run-trichome-err" data-trichome-sum-err="true">
                        ${this._t("trichome_sum_error", { sum: split.sum })}
                      </span>`
                      : nothing
                  }
                  <div class="run-plan-editor-actions">
                    <button
                      type="submit"
                      class="kc-btn-tonal kc-btn-sm"
                      data-trichome-save="true"
                      ?disabled=${!split.valid || this._savingTrichomes}
                    >
                      ${this._t(this._savingTrichomes ? "phase_plan_saving" : "trichome_save_btn")}
                    </button>
                  </div>
                </form>
              `
              : nothing
          }
        </div>

        <ul class="run-harvest-checklist" aria-label=${this._t("harvest_checklist_heading")}>
          <li class="run-harvest-check-item ${hr.trichome_count > 0 ? "is-done" : ""}">
            <ha-icon
              icon=${hr.trichome_count > 0 ? "mdi:check-circle" : "mdi:circle-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span>
              ${
                hr.trichome_count > 0
                  ? this._t("harvest_check_trichomes_done", { count: hr.trichome_count })
                  : this._t("harvest_check_trichomes_todo")
              }
            </span>
          </li>
          <li
            class="run-harvest-check-item ${dryingOk ? "is-done" : dryingWarn ? "is-warn" : ""}"
            data-drying-readiness=${hr.drying_readiness_status}
          >
            <ha-icon
              icon=${dryingOk ? "mdi:check-circle" : dryingWarn ? "mdi:alert-circle-outline" : "mdi:information-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span>${dryingLabel}</span>
          </li>
          <li class="run-harvest-check-item">
            <ha-icon icon="mdi:scissors-cutting" aria-hidden="true"></ha-icon>
            <span>${this._t("harvest_check_tools")}</span>
          </li>
        </ul>

        <div class="run-harvest-slot-box" data-harvest-slot-box="true">
          <div class="run-harvest-slot-controls">
            <div class="run-harvest-slot-seg" role="group" aria-label=${this._t("harvest_slot_heading")}>
              <button
                type="button"
                class="kc-btn-secondary kc-btn-sm ${hr.harvest_slot_preference === "any_time" ? "is-active" : ""}"
                data-harvest-slot-pref="any_time"
                aria-pressed=${hr.harvest_slot_preference === "any_time" ? "true" : "false"}
                ?disabled=${!hasTargetEntity || this._savingHarvest}
                @click=${() => void this._setHarvestSlotPreference(data, "any_time")}
              >
                ${this._t("harvest_slot_any_time")}
              </button>
              <button
                type="button"
                class="kc-btn-secondary kc-btn-sm ${hr.harvest_slot_preference === "end_of_dark_period" ? "is-active" : ""}"
                data-harvest-slot-pref="end_of_dark_period"
                aria-pressed=${hr.harvest_slot_preference === "end_of_dark_period" ? "true" : "false"}
                ?disabled=${!hasTargetEntity || this._savingHarvest}
                @click=${() => void this._setHarvestSlotPreference(data, "end_of_dark_period")}
              >
                ${this._t("harvest_slot_end_of_dark")}
              </button>
            </div>
            ${
              hasTargetEntity
                ? html`
                  <label class="run-harvest-ready-lbl">
                    <input
                      type="checkbox"
                      data-harvest-ready-toggle="true"
                      .checked=${hr.harvest_ready_marked}
                      ?disabled=${this._savingHarvest}
                      @change=${(ev: Event) =>
                        void this._toggleHarvestReady(
                          data,
                          (ev.target as HTMLInputElement).checked,
                        )}
                    />
                    <span>${this._t("harvest_ready_toggle")}</span>
                  </label>
                `
                : nothing
            }
          </div>
          ${
            hr.harvest_slot_preference === "end_of_dark_period" &&
            hr.slot_available &&
            slotWindowStr
              ? html`
                <div
                  class="run-harvest-slot-hint kc-tabular ${hr.slot_open_now ? "is-open" : ""}"
                  data-harvest-slot-hint=${hr.slot_open_now ? "open" : "upcoming"}
                >
                  <ha-icon
                    icon=${hr.slot_open_now ? "mdi:weather-sunset-up" : "mdi:clock-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span>
                    ${this._t(hr.slot_open_now ? "harvest_slot_open_now" : "harvest_slot_next", {
                      window: slotWindowStr,
                    })}
                  </span>
                </div>
                <span class="run-harvest-muted">${this._t("harvest_slot_advisory_note")}</span>
              `
              : nothing
          }
        </div>

        ${this._renderActionError("harvest")}
      </div>
    `;
  }

  private _toggleHarvestTargetEditor(hr: RunHarvestReadinessPayload): void {
    this._actionError = null;
    this._editingHarvestTarget = !this._editingHarvestTarget;
    if (this._editingHarvestTarget) {
      this._harvestTargetDraft =
        hr.expected_harvest_day != null ? String(hr.expected_harvest_day) : "";
    }
  }

  private _toggleTrichomeLogger(): void {
    this._actionError = null;
    this._loggingTrichomes = !this._loggingTrichomes;
  }

  private async _updateHarvestMetadata(
    data: RunOverviewPayload,
    serviceData: Record<string, unknown>,
    toastKey: RunCardI18nKey,
  ): Promise<void> {
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    if (!hass || !targetEid || this._savingHarvest) return;
    this._savingHarvest = true;
    this._actionError = null;
    try {
      await callHaService(hass, "kraut_control", "update_run_metadata", serviceData, {
        entity_id: targetEid,
      });
      this._editingHarvestTarget = false;
      showToast(this._t(toastKey), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      this._actionError = {
        scope: "harvest",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._savingHarvest = false;
    }
  }

  private async _saveHarvestTargetDay(data: RunOverviewPayload, clear: boolean): Promise<void> {
    const parsed = clear ? 0 : Number.parseInt(this._harvestTargetDraft.trim(), 10);
    if (!clear && (!Number.isFinite(parsed) || parsed < 21 || parsed > 240)) return;
    await this._updateHarvestMetadata(
      data,
      { expected_harvest_day: parsed },
      "harvest_target_saved_toast",
    );
  }

  private async _setHarvestSlotPreference(
    data: RunOverviewPayload,
    pref: HarvestSlotPreference,
  ): Promise<void> {
    await this._updateHarvestMetadata(
      data,
      { harvest_slot_preference: pref },
      "harvest_slot_updated_toast",
    );
  }

  private async _toggleHarvestReady(data: RunOverviewPayload, nextVal: boolean): Promise<void> {
    await this._updateHarvestMetadata(
      data,
      { harvest_ready_marked: nextVal },
      "harvest_ready_updated_toast",
    );
  }

  private async _submitTrichomeCheck(data: RunOverviewPayload, ev: Event): Promise<void> {
    ev.preventDefault();
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    const split = parseTrichomeSplit(this._trichomeClear, this._trichomeCloudy, this._trichomeAmber);
    if (!hass || !targetEid || !split.valid || this._savingTrichomes) return;
    this._savingTrichomes = true;
    this._actionError = null;
    const summaryText =
      this._trichomeNote.trim() ||
      `${split.clear}% clear · ${split.cloudy}% cloudy · ${split.amber}% amber`;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "add_journal_entry",
        {
          category: "trichome_check",
          text: summaryText,
          trichome_clear_pct: split.clear,
          trichome_cloudy_pct: split.cloudy,
          trichome_amber_pct: split.amber,
        },
        { entity_id: targetEid },
      );
      this._loggingTrichomes = false;
      this._trichomeNote = "";
      showToast(this._t("trichome_saved_toast"), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      this._actionError = {
        scope: "harvest",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._savingTrichomes = false;
    }
  }

  private _renderHarvestReadinessBlock(
    data: RunOverviewPayload,
    hr: RunHarvestReadinessPayload,
    lang: string,
    hasTargetEntity: boolean,
  ): TemplateResult {
    const winTone = harvestWindowTone(hr.window_status);
    const dayRatioKey: RunCardI18nKey =
      hr.reference_basis === "total_day"
        ? "harvest_total_day_ratio"
        : "harvest_flower_day_ratio";
    const dayRatioText = this._t(dayRatioKey, {
      day: hr.current_day,
      start: hr.window_start_day,
      end: hr.window_end_day,
    });
    const progressPct = Math.max(0, Math.min(100, hr.progress_pct));
    const latest = hr.latest_trichomes ?? null;
    const dryingDetail = formatDryingDetail(hr.drying_room_temp_c, hr.drying_room_rh_pct, lang);
    const dryingLabel = this._t(
      dryingReadinessLabelKey(hr.drying_readiness_status),
      dryingDetail ? { detail: dryingDetail } : undefined,
    );
    const dryingOk = hr.drying_readiness_status === "ready";
    const dryingWarn =
      hr.drying_readiness_status === "warm" ||
      hr.drying_readiness_status === "humid" ||
      hr.drying_readiness_status === "dry" ||
      hr.drying_readiness_status === "cold";
    const slotWindowStr = formatSlotWindowLocal(hr.slot_start_utc, hr.slot_end_utc, lang);
    const split = parseTrichomeSplit(this._trichomeClear, this._trichomeCloudy, this._trichomeAmber);

    return html`
      <div class="run-section run-harvest-block" data-harvest-readiness="true">
        <div class="run-sec-head">
          <span class="run-sec-title">
            <ha-icon icon="mdi:flower-tulip-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("harvest_heading")}</span>
            <kc-tooltip
              label=${this._t("harvest_tooltip_label")}
              text=${this._t("harvest_tooltip")}
            ></kc-tooltip>
          </span>
          <span class="run-harvest-head-right">
            <span class="kc-chip run-harvest-chip is-${winTone}" data-harvest-window-status=${hr.window_status}>
              ${this._t(harvestWindowLabelKey(hr.window_status))}
            </span>
            ${
              hasTargetEntity
                ? html`
                  <button
                    type="button"
                    class="kc-btn-secondary kc-btn-sm"
                    data-harvest-target-toggle="true"
                    aria-expanded=${this._editingHarvestTarget ? "true" : "false"}
                    @click=${() => this._toggleHarvestTargetEditor(hr)}
                  >
                    <ha-icon icon="mdi:calendar-edit-outline" aria-hidden="true"></ha-icon>
                    <span>${this._t("harvest_edit_target_btn")}</span>
                  </button>
                `
                : nothing
            }
          </span>
        </div>

        <div class="run-harvest-window-row">
          <span class="run-harvest-day-lbl kc-tabular">${dayRatioText}</span>
          ${
            hr.expected_harvest_day != null
              ? html`<span class="kc-chip run-harvest-target-chip kc-tabular" data-expected-harvest-day=${hr.expected_harvest_day}>
                ${this._t("harvest_target_day_badge", { day: hr.expected_harvest_day })}
              </span>`
              : nothing
          }
        </div>
        <div
          class="run-akf-track"
          role="progressbar"
          aria-label=${dayRatioText}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${Math.round(progressPct)}
        >
          <div
            class="run-akf-fill is-${winTone} ${progressPct > 0 ? "has-wear" : ""}"
            style="width: ${progressPct.toFixed(1)}%"
          ></div>
        </div>

        ${
          this._editingHarvestTarget
            ? html`
              <div class="run-harvest-inline-box" data-harvest-target-editor="true">
                <input
                  type="number"
                  class="run-plan-input kc-tabular"
                  min="21"
                  max="240"
                  step="1"
                  data-harvest-target-input="true"
                  placeholder=${this._t("harvest_target_placeholder")}
                  .value=${this._harvestTargetDraft}
                  @input=${(ev: Event) => {
                    this._harvestTargetDraft = (ev.target as HTMLInputElement).value;
                  }}
                />
                <button
                  type="button"
                  class="kc-btn-tonal kc-btn-sm"
                  data-harvest-target-save="true"
                  ?disabled=${this._savingHarvest}
                  @click=${() => void this._saveHarvestTargetDay(data, false)}
                >
                  ${this._t("harvest_target_save")}
                </button>
                ${
                  hr.expected_harvest_day != null
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary kc-btn-sm"
                        data-harvest-target-clear="true"
                        ?disabled=${this._savingHarvest}
                        @click=${() => void this._saveHarvestTargetDay(data, true)}
                      >
                        ${this._t("harvest_target_clear")}
                      </button>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        <div class="run-trichome-box" data-trichome-summary="true">
          <div class="run-trichome-head">
            <span class="run-trichome-title">
              <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
              <span>${this._t("trichome_heading")}</span>
              <span class="run-trichome-stage">· ${this._t(trichomeStageLabelKey(hr.trichome_stage))}</span>
            </span>
            ${
              hasTargetEntity
                ? html`
                  <button
                    type="button"
                    class="kc-btn-secondary kc-btn-sm"
                    data-trichome-log-toggle="true"
                    aria-expanded=${this._loggingTrichomes ? "true" : "false"}
                    @click=${() => this._toggleTrichomeLogger()}
                  >
                    <ha-icon icon=${this._loggingTrichomes ? "mdi:close" : "mdi:plus"} aria-hidden="true"></ha-icon>
                    <span>${this._t(this._loggingTrichomes ? "trichome_log_close" : "trichome_log_btn")}</span>
                  </button>
                `
                : nothing
            }
          </div>

          ${
            latest
              ? html`
                <div class="run-trichome-bar" role="img" aria-label=${this._t("trichome_latest", {
                  clear: latest.clear_pct,
                  cloudy: latest.cloudy_pct,
                  amber: latest.amber_pct,
                  day: latest.run_day,
                })}>
                  ${latest.clear_pct > 0 ? html`<span class="run-tri-seg is-clear" style="width: ${latest.clear_pct}%"></span>` : nothing}
                  ${latest.cloudy_pct > 0 ? html`<span class="run-tri-seg is-cloudy" style="width: ${latest.cloudy_pct}%"></span>` : nothing}
                  ${latest.amber_pct > 0 ? html`<span class="run-tri-seg is-amber" style="width: ${latest.amber_pct}%"></span>` : nothing}
                </div>
                <div class="run-trichome-meta kc-tabular">
                  <span>${this._t("trichome_latest", {
                    clear: latest.clear_pct,
                    cloudy: latest.cloudy_pct,
                    amber: latest.amber_pct,
                    day: latest.run_day,
                  })}</span>
                  ${
                    hr.estimated_days_to_target != null
                      ? html`<span class="run-trichome-trend" data-trichome-trend="true">
                        ${
                          hr.estimated_days_to_target === 0
                            ? this._t("trichome_trend_ready")
                            : this._t("trichome_trend_days", { days: hr.estimated_days_to_target })
                        }
                      </span>`
                      : nothing
                  }
                </div>
              `
              : html`<span class="run-harvest-muted">${this._t("trichome_none")}</span>`
          }

          ${
            this._loggingTrichomes
              ? html`
                <form
                  class="run-trichome-form"
                  data-trichome-log-form="true"
                  @submit=${(ev: Event) => void this._submitTrichomeCheck(data, ev)}
                >
                  <div class="run-trichome-inputs">
                    <label class="run-plan-field">
                      <span class="run-plan-field-lbl">${this._t("trichome_clear_lbl")}</span>
                      <input
                        type="number"
                        class="run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="clear"
                        .value=${this._trichomeClear}
                        @input=${(ev: Event) => {
                          this._trichomeClear = (ev.target as HTMLInputElement).value;
                        }}
                      />
                    </label>
                    <label class="run-plan-field">
                      <span class="run-plan-field-lbl">${this._t("trichome_cloudy_lbl")}</span>
                      <input
                        type="number"
                        class="run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="cloudy"
                        .value=${this._trichomeCloudy}
                        @input=${(ev: Event) => {
                          this._trichomeCloudy = (ev.target as HTMLInputElement).value;
                        }}
                      />
                    </label>
                    <label class="run-plan-field">
                      <span class="run-plan-field-lbl">${this._t("trichome_amber_lbl")}</span>
                      <input
                        type="number"
                        class="run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="amber"
                        .value=${this._trichomeAmber}
                        @input=${(ev: Event) => {
                          this._trichomeAmber = (ev.target as HTMLInputElement).value;
                        }}
                      />
                    </label>
                  </div>
                  <input
                    type="text"
                    class="run-plan-input"
                    maxlength="240"
                    data-trichome-note="true"
                    placeholder=${this._t("trichome_note_placeholder")}
                    .value=${this._trichomeNote}
                    @input=${(ev: Event) => {
                      this._trichomeNote = (ev.target as HTMLInputElement).value;
                    }}
                  />
                  ${
                    !split.valid
                      ? html`<span class="run-trichome-err" data-trichome-sum-err="true">
                        ${this._t("trichome_sum_error", { sum: split.sum })}
                      </span>`
                      : nothing
                  }
                  <div class="run-plan-editor-actions">
                    <button
                      type="submit"
                      class="kc-btn-tonal kc-btn-sm"
                      data-trichome-save="true"
                      ?disabled=${!split.valid || this._savingTrichomes}
                    >
                      ${this._t(this._savingTrichomes ? "phase_plan_saving" : "trichome_save_btn")}
                    </button>
                  </div>
                </form>
              `
              : nothing
          }
        </div>

        <ul class="run-harvest-checklist" aria-label=${this._t("harvest_checklist_heading")}>
          <li class="run-harvest-check-item ${hr.trichome_count > 0 ? "is-done" : ""}">
            <ha-icon
              icon=${hr.trichome_count > 0 ? "mdi:check-circle" : "mdi:circle-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span>
              ${
                hr.trichome_count > 0
                  ? this._t("harvest_check_trichomes_done", { count: hr.trichome_count })
                  : this._t("harvest_check_trichomes_todo")
              }
            </span>
          </li>
          <li
            class="run-harvest-check-item ${dryingOk ? "is-done" : dryingWarn ? "is-warn" : ""}"
            data-drying-readiness=${hr.drying_readiness_status}
          >
            <ha-icon
              icon=${dryingOk ? "mdi:check-circle" : dryingWarn ? "mdi:alert-circle-outline" : "mdi:information-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span>${dryingLabel}</span>
          </li>
          <li class="run-harvest-check-item">
            <ha-icon icon="mdi:scissors-cutting" aria-hidden="true"></ha-icon>
            <span>${this._t("harvest_check_tools")}</span>
          </li>
        </ul>

        <div class="run-harvest-slot-box" data-harvest-slot-box="true">
          <div class="run-harvest-slot-controls">
            <div class="run-harvest-slot-seg" role="group" aria-label=${this._t("harvest_slot_heading")}>
              <button
                type="button"
                class="kc-btn-secondary kc-btn-sm ${hr.harvest_slot_preference === "any_time" ? "is-active" : ""}"
                data-harvest-slot-pref="any_time"
                aria-pressed=${hr.harvest_slot_preference === "any_time" ? "true" : "false"}
                ?disabled=${!hasTargetEntity || this._savingHarvest}
                @click=${() => void this._setHarvestSlotPreference(data, "any_time")}
              >
                ${this._t("harvest_slot_any_time")}
              </button>
              <button
                type="button"
                class="kc-btn-secondary kc-btn-sm ${hr.harvest_slot_preference === "end_of_dark_period" ? "is-active" : ""}"
                data-harvest-slot-pref="end_of_dark_period"
                aria-pressed=${hr.harvest_slot_preference === "end_of_dark_period" ? "true" : "false"}
                ?disabled=${!hasTargetEntity || this._savingHarvest}
                @click=${() => void this._setHarvestSlotPreference(data, "end_of_dark_period")}
              >
                ${this._t("harvest_slot_end_of_dark")}
              </button>
            </div>
            ${
              hasTargetEntity
                ? html`
                  <label class="run-harvest-ready-lbl">
                    <input
                      type="checkbox"
                      data-harvest-ready-toggle="true"
                      .checked=${hr.harvest_ready_marked}
                      ?disabled=${this._savingHarvest}
                      @change=${(ev: Event) =>
                        void this._toggleHarvestReady(data, (ev.target as HTMLInputElement).checked)}
                    />
                    <span>${this._t("harvest_ready_toggle")}</span>
                  </label>
                `
                : nothing
            }
          </div>
          ${
            hr.harvest_slot_preference === "end_of_dark_period" && hr.slot_available && slotWindowStr
              ? html`
                <div
                  class="run-harvest-slot-hint kc-tabular ${hr.slot_open_now ? "is-open" : ""}"
                  data-harvest-slot-hint=${hr.slot_open_now ? "open" : "upcoming"}
                >
                  <ha-icon
                    icon=${hr.slot_open_now ? "mdi:weather-sunset-up" : "mdi:clock-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span>
                    ${this._t(hr.slot_open_now ? "harvest_slot_open_now" : "harvest_slot_next", {
                      window: slotWindowStr,
                    })}
                  </span>
                </div>
                <span class="run-harvest-muted">${this._t("harvest_slot_advisory_note")}</span>
              `
              : nothing
          }
        </div>

        ${this._renderActionError("harvest")}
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
          <span class="kc-skel-box kc-skel-circle"></span>
          <div class="kc-skel-lines">
            <span class="kc-skel-box" style="width: 58%; height: 15px"></span>
            <span class="kc-skel-box" style="width: 42%; height: 12px"></span>
          </div>
          <span class="kc-skel-box" style="width: 96px; height: 22px; border-radius: 999px"></span>
        </div>
        <div class="kc-kpi-grid run-skel-grid">
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
        </div>
        <span class="kc-skel-box" style="width: 38%; height: 13px"></span>
        <div class="kc-kpi-grid run-skel-grid">
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
          <span class="kc-skel-box run-skel-tile"></span>
        </div>
        <span class="kc-skel-box" style="width: 100%; height: 12px; border-radius: 999px"></span>
        <div class="kc-kpi-grid run-skel-grid">
          <span class="kc-skel-box" style="height: 36px; border-radius: 999px"></span>
          <span class="kc-skel-box" style="height: 36px; border-radius: 999px"></span>
        </div>
      </div>
    `;
  }

  override render(): TemplateResult {
    const lang = this._lang();
    const data = this._widget.data;

    if (this._widget.loading && !data) {
      return html`
        <ha-card aria-busy="true" aria-label=${this._t("loading")}>
          ${this._renderHeader(this._config.growbox)}
          ${this._renderSkeleton()}
        </ha-card>
      `;
    }

    if (this._widget.error && !data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${this._t("load_error")} ${this._widget.error}</span>
            </span>
            <button
              type="button"
              class="kc-retry-btn"
              data-retry="true"
              @click=${this._widget.retry}
            >
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              <span>${this._t("retry")}</span>
            </button>
          </div>
        </ha-card>
      `;
    }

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

    const finishDryingClass = `${isPrimaryLifecycleAction(data.phase, "finish_drying") ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${this._confirm.is("finish_drying") ? "is-confirming" : ""}`;
    const finishCuringClass = `${isPrimaryLifecycleAction(data.phase, "finish_curing") ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${this._confirm.is("finish_curing") ? "is-confirming" : ""}`;
    const startNewClass = `${isPrimaryLifecycleAction(data.phase, "start_new") ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${this._confirm.is("start_new") ? "is-confirming" : ""}`;

    const hasCurrentStability =
      data.stability_current_pct !== null &&
      data.stability_current_pct !== undefined &&
      Number.isFinite(data.stability_current_pct);

    const stabilityCurrentContent = html`
      <span class="kc-kpi-top run-kpi-top">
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
                  class="kc-drill-icon run-open-icon"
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
              <span class="kc-kpi-val run-kpi-val kc-tabular">
                ${formatPercent(data.stability_current_pct!, 1, lang)}
              </span>
            `
          : html`<span class="kc-kpi-val run-kpi-val is-muted">—</span>`
      }
      <span class="run-kpi-sub is-${stabPres.hintTone}">${stabHint}</span>
    `;

    const runDisplayName = data.display_name || data.run_name || "";
    const runTitleTooltip = data.run_id ? `${runDisplayName} (${data.run_id})` : runDisplayName;

    return html`
      <ha-card
        style="--run-phase-color: ${phaseColor}"
        @keydown=${this._confirm.handleKeydown}
      >
        ${this._renderHeader(data.growbox)}
        <div class="kc-stack run-stack">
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
                    <span class="kc-alert-body run-top-alert-body">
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
                <span class="run-name" title=${runTitleTooltip}>${runDisplayName}</span>
                <span class="kc-chip run-phase-pill" title=${data.phase_label || ""}>
                  <span class="run-phase-dot" aria-hidden="true"></span>
                  <span class="run-phase-pill-text">${data.phase_label}</span>
                </span>
              </div>
              <span class="run-days-row kc-tabular">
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

          <div class="kc-kpi-grid run-kpi-grid">
            ${
              stabClickable
                ? html`
                    <button
                      type="button"
                      class="kc-kpi-tile run-kpi-tile ${stabTileToneClass}"
                      data-kpi="stability_current"
                      title=${this._t("open_details")}
                      @click=${() => this._openMoreInfo(data.entities?.stability_score)}
                    >
                      ${stabilityCurrentContent}
                    </button>
                  `
                : html`
                    <div
                      class="kc-kpi-tile run-kpi-tile is-static ${stabTileToneClass}"
                      data-kpi="stability_current"
                    >
                      ${stabilityCurrentContent}
                    </div>
                  `
            }

            <div class="kc-kpi-tile run-kpi-tile is-static" data-kpi="stability_run_avg">
              <span class="kc-kpi-top run-kpi-top">
                <span class="run-kpi-lbl">${this._t("stability_run_avg_label")}</span>
              </span>
              ${
                data.stability_run_avg_pct !== null && data.stability_run_avg_pct !== undefined
                  ? html`
                      <span class="kc-kpi-val run-kpi-val kc-tabular">
                        ${formatPercent(data.stability_run_avg_pct, 1, lang)}
                      </span>
                      <span class="run-kpi-sub">${this._t("stability_run_avg_hint")}</span>
                    `
                  : html`
                      <span class="kc-kpi-val run-kpi-val is-muted">${this._t("stability_no_avg")}</span>
                      <span class="run-kpi-sub">${this._t("stability_run_avg_hint")}</span>
                    `
              }
            </div>
          </div>

          ${
            data.lights_on_shift
              ? this._renderShiftRow(data, data.lights_on_shift, hasTargetEntity)
              : nothing
          }

          ${
            data.phase_plan
              ? this._renderPhasePlanBlock(data, data.phase_plan, hasTargetEntity)
              : nothing
          }

          ${
            data.harvest_readiness
              ? this._renderHarvestReadinessBlock(
                  data,
                  data.harvest_readiness,
                  lang,
                  hasTargetEntity,
                )
              : nothing
          }

          ${
            data.harvest_readiness
              ? this._renderHarvestReadinessBlock(data, data.harvest_readiness, lang, hasTargetEntity)
              : nothing
          }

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
                                aria-expanded=${this._confirm.is("finish_drying") ? "true" : "false"}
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
                                aria-expanded=${this._confirm.is("finish_curing") ? "true" : "false"}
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
                        aria-expanded=${this._confirm.is("start_new") ? "true" : "false"}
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

registerCustomCard(cardMeta("kraut-control-run-card").card);
