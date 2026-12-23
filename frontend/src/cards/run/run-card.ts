/**
 * Live Run, Energy & Maintenance Card (`custom:kraut-control-run-card`).
 *
 * Calm, tabbed workspace separating daily overview (stability, clickable
 * harvest/plan & energy summaries, carbon filter wear, and guarded lifecycle
 * actions), advisory harvest readiness & proportional phase planning, and
 * energy/cost analytics — with Tier-1 actionable alerts pinned above the tabs.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { KC_TRICHOME_STYLES, parseTrichomeSplit } from "../../shared/trichome.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_KPI_TILE_STYLES,
  KC_SEGMENTED_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HarvestSlotPreference,
  HomeAssistant,
  RunHarvestReadinessPayload,
  RunOverviewPayload,
  RunPhasePlanPayload,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  activePlannedDays,
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  availableRunTabs,
  formatCurrency,
  formatDecimal,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatRolePercent,
  formatTariff,
  formatWatts,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  limitingFactorKey,
  normalizeRunTab,
  parseHarvestTargetDay,
  phaseAccentColor,
  phaseIcon,
  type RunCardConfig,
  type RunCardTab,
  type RunConfirmAction,
  type RunTone,
  resolveStabilityPresentation,
  resolveTabBadgeTone,
  roleEnergyColor,
  type StabilityPresentation,
  stabilityTone,
  statusToneIcon,
} from "./helpers.ts";
import { renderCarbonFilterBlock } from "./render_carbon_filter.ts";
import { renderEnergyBlock } from "./render_energy.ts";
import { renderHarvestReadinessBlock } from "./render_harvest.ts";
import {
  type RunActionScope,
  renderActionErrorBanner,
  renderLifecycleBlock,
  renderOverviewTeasers,
  renderRunConfirmBar,
  renderRunIdentityHeader,
  renderRunSkeleton,
  renderRunTabs,
  renderRunTopAlerts,
  renderStabilityGrid,
  type ScopedActionError,
} from "./render_lifecycle.ts";
import { renderPhasePlanBlock, renderShiftRow } from "./render_phase_plan.ts";
import { RUN_CARD_STYLES } from "./styles.ts";

export type { RunCardConfig, RunCardTab, RunConfirmAction, RunTone, StabilityPresentation };
export {
  activePlannedDays,
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  availableRunTabs,
  formatCurrency,
  formatDecimal,
  formatEnergyKwh,
  formatHours,
  formatPercent,
  formatRolePercent,
  formatTariff,
  formatWatts,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  limitingFactorKey,
  normalizeRunTab,
  parseHarvestTargetDay,
  phaseAccentColor,
  phaseIcon,
  resolveStabilityPresentation,
  resolveTabBadgeTone,
  roleEnergyColor,
  stabilityTone,
  statusToneIcon,
};

export class KrautControlRunCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_SEGMENTED_STYLES,
    KC_DIVIDER_LIST_STYLES,
    KC_KPI_TILE_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_TRICHOME_STYLES,
    RUN_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _activeTab: { state: true },
    _busyAction: { state: true },
    _actionError: { state: true },
    _editingPlan: { state: true },
    _planDraft: { state: true },
    _savingPlan: { state: true },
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
    return cardMeta("kraut-control-run-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-run-card");
  }

  private _pendingConfirmRunId: string | null = null;
  private _actionGen = 0;
  private _lastRunId: string | null = null;
  private _focusSeq = 0;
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
  declare private _activeTab: RunCardTab;
  declare private _busyAction: RunConfirmAction | null;
  declare private _actionError: ScopedActionError | null;
  declare private _editingPlan: boolean;
  declare private _planDraft: Record<string, string>;
  declare private _savingPlan: boolean;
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
    this._activeTab = "overview";
    this._busyAction = null;
    this._actionError = null;
    this._editingPlan = false;
    this._planDraft = {};
    this._savingPlan = false;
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
      onData: (payload) => {
        this._reconcileOnData(payload);
      },
    });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._actionGen += 1;
    this._focusSeq += 1;
  }

  setConfig(config: RunCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevLanguage = this._config.language;
    const prevInitialTab = this._config.initial_tab;
    this._config = { ...(config || {}) };
    const targetChanged =
      this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity;
    const langChanged = this._config.language !== prevLanguage;
    const initialTabChanged = this._config.initial_tab !== prevInitialTab;
    if (targetChanged) {
      this._actionGen += 1;
      this._lastRunId = null;
      this._activeTab = normalizeRunTab(this._config.initial_tab);
      this._busyAction = null;
      this._savingPlan = false;
      this._savingHarvest = false;
      this._savingTrichomes = false;
      this._actionError = null;
      this._editingPlan = false;
      this._planDraft = {};
      this._editingHarvestTarget = false;
      this._harvestTargetDraft = "";
      this._loggingTrichomes = false;
      this._trichomeClear = "10";
      this._trichomeCloudy = "75";
      this._trichomeAmber = "15";
      this._trichomeNote = "";
      this._confirm.close(false);
    } else if (initialTabChanged) {
      this._activeTab = normalizeRunTab(this._config.initial_tab);
    }
    this._widget.resetForConfig(targetChanged, false, {
      resync: targetChanged || langChanged,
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
    if (!data) return cardMeta("kraut-control-run-card").cardSize;
    if (!data.found) return 2;
    let rows = 3;
    if (data.carbon_filter || data.energy || data.harvest_readiness || data.phase_plan) {
      rows += 1;
    }
    if (data.carbon_filter && (data.energy || data.harvest_readiness || data.phase_plan)) {
      rows += 1;
    }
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

  private _t = (key: RunCardI18nKey, params?: Readonly<Record<string, string | number>>): string =>
    tCard(RUN_CARD_I18N, this._lang(), key, params);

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

  private _reconcileOnData(data: RunOverviewPayload): void {
    this._reconcilePendingConfirm();
    const nextRunId = data.found ? (data.run_id ?? null) : null;
    const runChanged =
      this._lastRunId !== null && nextRunId !== null && nextRunId !== this._lastRunId;
    this._lastRunId = nextRunId;
    if (!data.found || runChanged) {
      this._editingPlan = false;
      this._planDraft = {};
      this._editingHarvestTarget = false;
      this._loggingTrichomes = false;
      this._actionError = null;
      if (data.found) {
        const tabs = availableRunTabs(data);
        if (!tabs.includes(this._activeTab)) {
          this._activeTab = "overview";
        }
      }
      return;
    }
    const tabs = availableRunTabs(data);
    if (!tabs.includes(this._activeTab)) {
      this._activeTab = "overview";
    }
    if (!data.phase_plan && this._editingPlan) {
      this._editingPlan = false;
      this._planDraft = {};
    }
    if (!data.harvest_readiness) {
      this._editingHarvestTarget = false;
      this._loggingTrichomes = false;
    }
  }

  private _selectTab = (tab: RunCardTab, focusTab = false): void => {
    const data = this._widget.data;
    const tabs = data?.found ? availableRunTabs(data) : (["overview"] as RunCardTab[]);
    const nextTab = tabs.includes(tab) ? tab : "overview";
    if (this._activeTab !== nextTab) {
      // Close tab-scoped confirm bars when leaving their tab while keeping Tier-1 shift confirm intact.
      if (this._confirm.isOpen && !this._confirm.is("cancel_shift")) {
        this._confirm.close(false);
      }
      this._activeTab = nextTab;
    }
    if (focusTab) {
      this._focusSelector(`#run-tab-${nextTab}`);
    }
  };

  private _onTabKeyDown = (ev: KeyboardEvent, currentTab: RunCardTab): void => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const data = this._widget.data;
    if (!data?.found) return;
    const order = availableRunTabs(data);
    const idx = order.indexOf(currentTab);
    if (idx < 0 || order.length <= 1) return;
    let nextIdx = -1;
    if (ev.key === "ArrowRight") nextIdx = (idx + 1) % order.length;
    else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + order.length) % order.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = order.length - 1;
    if (nextIdx < 0) return;
    ev.preventDefault();
    this._selectTab(order[nextIdx], true);
  };

  private _focusSelector(selector: string, fallback?: string): void {
    const seq = ++this._focusSeq;
    void this.updateComplete.then(() => {
      if (!this.isConnected || seq !== this._focusSeq) return;
      const primary = this.shadowRoot?.querySelector<HTMLElement>(selector);
      if (primary && !("disabled" in primary && (primary as HTMLButtonElement).disabled)) {
        primary.focus();
        return;
      }
      if (fallback) {
        const fb = this.shadowRoot?.querySelector<HTMLElement>(fallback);
        if (fb && !("disabled" in fb && (fb as HTMLButtonElement).disabled)) {
          fb.focus();
        }
      }
    });
  }

  private _closeInlineEditor(editor: "trichomes" | "harvest_target" | "plan"): void {
    this._actionError = null;
    if (editor === "trichomes") {
      this._loggingTrichomes = false;
      this._focusSelector('[data-trichome-log-toggle="true"]');
    } else if (editor === "harvest_target") {
      this._editingHarvestTarget = false;
      this._focusSelector('[data-harvest-target-toggle="true"]');
    } else {
      this._editingPlan = false;
      this._focusSelector('[data-phase-plan-toggle="true"]');
    }
  }

  private _handleCardKeydown = (ev: KeyboardEvent): void => {
    if (this._confirm.isOpen) {
      this._confirm.handleKeydown(ev);
      return;
    }
    if (ev.key !== "Escape") return;
    const active = this.shadowRoot?.activeElement ?? null;
    let target: "trichomes" | "harvest_target" | "plan" | null = null;
    if (
      this._loggingTrichomes &&
      !this._savingTrichomes &&
      active?.closest('[data-trichome-log-form="true"]')
    ) {
      target = "trichomes";
    } else if (
      this._editingHarvestTarget &&
      !this._savingHarvest &&
      active?.closest('[data-harvest-target-editor="true"]')
    ) {
      target = "harvest_target";
    } else if (
      this._editingPlan &&
      !this._savingPlan &&
      active?.closest('[data-phase-plan-editor="true"]')
    ) {
      target = "plan";
    } else if (this._loggingTrichomes && !this._savingTrichomes) {
      target = "trichomes";
    } else if (this._editingHarvestTarget && !this._savingHarvest) {
      target = "harvest_target";
    } else if (this._editingPlan && !this._savingPlan) {
      target = "plan";
    }
    if (target) {
      ev.preventDefault();
      ev.stopPropagation();
      this._closeInlineEditor(target);
    }
  };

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
      if (pending === "reset_plan" && !data.phase_plan) {
        return false;
      }
      if (pending === "cancel_shift" && !data.lights_on_shift) {
        return false;
      }
      return true;
    });
  }

  private _openMoreInfo = (entityId: string | null | undefined): void => {
    if (entityId) {
      dispatchMoreInfo(this, entityId);
    }
  };

  private _dismissActionError = (): void => {
    const scope = this._actionError?.scope;
    this._actionError = null;
    if (scope === "akf") {
      this._focusSelector('[data-lifecycle-action="reset_akf"]');
    } else if (scope === "plan") {
      this._focusSelector('[data-phase-plan-toggle="true"]');
    } else if (scope === "shift") {
      this._focusSelector('[data-run-cancel-shift="true"]');
    } else if (scope === "harvest") {
      this._focusSelector(
        '[data-harvest-target-toggle="true"]',
        '[data-trichome-log-toggle="true"]',
      );
    } else if (scope === "lifecycle") {
      this._focusSelector("[data-lifecycle-action]");
    }
  };

  private _requestConfirm(action: RunConfirmAction): void {
    this._actionError = null;
    const returnPrimary =
      action === "reset_plan"
        ? '[data-phase-plan-reset="true"]'
        : action === "cancel_shift"
          ? '[data-run-cancel-shift="true"]'
          : `[data-lifecycle-action="${action}"]`;
    // Focus Cancel by default so accidental Enter never confirms an irreversible reset.
    const opened = this._confirm.open(action, {
      open: '[data-confirm-cancel="true"]',
      returnPrimary,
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
    let errorScope: ScopedActionError["scope"] = "lifecycle";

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
        errorScope = "akf";
        break;
      case "reset_plan":
        service = "set_phase_plan";
        serviceData = { reset_to_defaults: true };
        toastMsg = this._t("phase_plan_reset_toast");
        errorScope = "plan";
        break;
      case "cancel_shift":
        service = "shift_lights_on_time";
        serviceData = { cancel: true };
        toastMsg = this._t("shift_cancelled_toast");
        errorScope = "shift";
        break;
    }

    const gen = this._actionGen;
    this._busyAction = action;
    this._actionError = null;
    try {
      await callHaService(hass, "kraut_control", service, serviceData, { entity_id: targetEid });
      if (gen !== this._actionGen) return;
      this._confirm.close(false);
      if (action === "reset_plan") {
        this._editingPlan = false;
        this._focusSelector('[data-phase-plan-toggle="true"]');
      }
      if (this.isConnected) {
        showToast(toastMsg, { host: this, kind: "success" });
      }
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      if (gen !== this._actionGen) return;
      this._actionError = {
        scope: errorScope,
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      if (gen === this._actionGen) {
        this._busyAction = null;
      }
    }
  }

  private _renderActionError(scope: RunActionScope): TemplateResult | typeof nothing {
    return renderActionErrorBanner(
      this._actionError,
      scope,
      this._t("dismiss_btn"),
      this._dismissActionError,
    );
  }

  private _renderConfirmBar(
    data: RunOverviewPayload,
    scope: "akf" | "lifecycle" | "plan" | "shift",
  ): TemplateResult | typeof nothing {
    return renderRunConfirmBar({
      data,
      fallbackGrowbox: this._config.growbox,
      scope,
      pendingAction: this._confirm.pending,
      busyAction: this._busyAction,
      t: this._t,
      onCancel: this._confirm.cancel,
      onConfirm: (action) => void this._executeConfirmedAction(action),
    });
  }

  private _togglePlanEditor(plan: RunPhasePlanPayload): void {
    this._actionError = null;
    if (this._editingPlan) {
      this._editingPlan = false;
      if (this._confirm.is("reset_plan")) {
        this._confirm.close(false);
      }
      this._focusSelector('[data-phase-plan-toggle="true"]');
      return;
    }
    const draft: Record<string, string> = {};
    for (const item of plan.items) {
      draft[item.phase] = String(item.planned_days);
    }
    this._planDraft = draft;
    this._editingPlan = true;
    this._focusSelector("[data-plan-input]");
  }

  private _onPlanInput = (phase: string, ev: Event): void => {
    const input = ev.currentTarget as HTMLInputElement | null;
    if (!input) return;
    this._planDraft = { ...this._planDraft, [phase]: input.value };
  };

  private _onPlanBlur = (phase: string, fallbackDays: number): void => {
    const raw = (this._planDraft[phase] ?? "").trim();
    const parsed = Number.parseInt(raw, 10);
    const normalized = Number.isFinite(parsed)
      ? Math.max(1, Math.min(365, parsed))
      : Math.max(1, Math.min(365, fallbackDays));
    this._planDraft = { ...this._planDraft, [phase]: String(normalized) };
  };

  private async _savePhasePlan(data: RunOverviewPayload): Promise<void> {
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    if (!hass || !targetEid || this._savingPlan) return;
    const gen = this._actionGen;
    this._savingPlan = true;
    this._actionError = null;
    const payload: Record<string, number> = {};
    for (const item of data.phase_plan?.items ?? []) {
      const raw = (this._planDraft[item.phase] ?? "").trim();
      const parsed = Number.parseInt(raw, 10);
      payload[item.phase] = Number.isFinite(parsed)
        ? Math.max(1, Math.min(365, parsed))
        : Math.max(1, Math.min(365, item.planned_days));
    }
    try {
      await callHaService(hass, "kraut_control", "set_phase_plan", payload, {
        entity_id: targetEid,
      });
      if (gen !== this._actionGen) return;
      this._editingPlan = false;
      if (this._confirm.is("reset_plan")) {
        this._confirm.close(false);
      }
      this._focusSelector('[data-phase-plan-toggle="true"]');
      if (this.isConnected) {
        showToast(this._t("phase_plan_saved_toast"), {
          host: this,
          kind: "success",
        });
      }
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      if (gen !== this._actionGen) return;
      this._actionError = {
        scope: "plan",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      if (gen === this._actionGen) {
        this._savingPlan = false;
      }
    }
  }

  private _toggleHarvestTargetEditor(hr: RunHarvestReadinessPayload): void {
    this._actionError = null;
    this._editingHarvestTarget = !this._editingHarvestTarget;
    if (this._editingHarvestTarget) {
      this._harvestTargetDraft =
        hr.expected_harvest_day != null ? String(hr.expected_harvest_day) : "";
      this._focusSelector('[data-harvest-target-input="true"]');
    } else {
      this._focusSelector('[data-harvest-target-toggle="true"]');
    }
  }

  private _toggleTrichomeLogger = (): void => {
    this._actionError = null;
    this._loggingTrichomes = !this._loggingTrichomes;
    if (this._loggingTrichomes) {
      this._focusSelector('[data-trichome-input="clear"]');
    } else {
      this._focusSelector('[data-trichome-log-toggle="true"]');
    }
  };

  private _onTrichomeFieldChange = (
    field: "clear" | "cloudy" | "amber" | "note",
    value: string,
  ): void => {
    if (field === "clear") this._trichomeClear = value;
    else if (field === "cloudy") this._trichomeCloudy = value;
    else if (field === "amber") this._trichomeAmber = value;
    else this._trichomeNote = value;
  };

  private async _updateHarvestMetadata(
    data: RunOverviewPayload,
    serviceData: Record<string, unknown>,
    toastKey: RunCardI18nKey,
    restoreTargetToggle = false,
  ): Promise<void> {
    const hass = this._widget.hass;
    const targetEid = data.entities?.growth_phase || data.entities?.status;
    if (!hass || !targetEid || this._savingHarvest) return;
    const gen = this._actionGen;
    this._savingHarvest = true;
    this._actionError = null;
    try {
      await callHaService(hass, "kraut_control", "update_run_metadata", serviceData, {
        entity_id: targetEid,
      });
      if (gen !== this._actionGen) return;
      if (restoreTargetToggle) {
        this._editingHarvestTarget = false;
        this._focusSelector('[data-harvest-target-toggle="true"]');
      }
      if (this.isConnected) {
        showToast(this._t(toastKey), { host: this, kind: "success" });
      }
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      if (gen !== this._actionGen) return;
      this._actionError = {
        scope: "harvest",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      if (gen === this._actionGen) {
        this._savingHarvest = false;
      }
    }
  }

  private async _saveHarvestTargetDay(data: RunOverviewPayload, clear: boolean): Promise<void> {
    if (!clear) {
      const parsed = parseHarvestTargetDay(this._harvestTargetDraft);
      if (!parsed.valid) return;
      await this._updateHarvestMetadata(
        data,
        { expected_harvest_day: parsed.value },
        "harvest_target_saved_toast",
        true,
      );
      return;
    }
    await this._updateHarvestMetadata(
      data,
      { expected_harvest_day: 0 },
      "harvest_target_saved_toast",
      true,
    );
  }

  private async _setHarvestSlotPreference(
    data: RunOverviewPayload,
    pref: HarvestSlotPreference,
  ): Promise<void> {
    if (data.harvest_readiness?.harvest_slot_preference === pref) return;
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
    const gen = this._actionGen;
    this._savingTrichomes = true;
    this._actionError = null;
    const summaryText =
      this._trichomeNote.trim() ||
      this._t("trichome_latest", {
        clear: split.clear,
        cloudy: split.cloudy,
        amber: split.amber,
        day: data.run_day ?? 1,
      });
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
      if (gen !== this._actionGen) return;
      this._loggingTrichomes = false;
      this._trichomeNote = "";
      this._focusSelector('[data-trichome-log-toggle="true"]');
      if (this.isConnected) {
        showToast(this._t("trichome_saved_toast"), { host: this, kind: "success" });
      }
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      if (gen !== this._actionGen) return;
      this._actionError = {
        scope: "harvest",
        message: `${this._t("action_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      if (gen === this._actionGen) {
        this._savingTrichomes = false;
      }
    }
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

  private _renderActiveTabPanel(
    data: RunOverviewPayload,
    activeTab: RunCardTab,
    hasTabs: boolean,
    lang: string,
    hasTargetEntity: boolean,
  ): TemplateResult {
    const panelRole = hasTabs ? "tabpanel" : nothing;
    const panelLabelledBy = hasTabs ? `run-tab-${activeTab}` : nothing;
    const panelId = hasTabs ? `run-panel-${activeTab}` : nothing;

    if (activeTab === "plan") {
      return html`
        <div
          id=${panelId}
          class="kc-stack run-tab-panel"
          role=${panelRole}
          aria-labelledby=${panelLabelledBy}
          data-run-panel="plan"
        >
          ${
            data.harvest_readiness
              ? renderHarvestReadinessBlock({
                  hr: data.harvest_readiness,
                  lang,
                  hasTargetEntity,
                  editingHarvestTarget: this._editingHarvestTarget,
                  harvestTargetDraft: this._harvestTargetDraft,
                  savingHarvest: this._savingHarvest,
                  loggingTrichomes: this._loggingTrichomes,
                  trichomeClear: this._trichomeClear,
                  trichomeCloudy: this._trichomeCloudy,
                  trichomeAmber: this._trichomeAmber,
                  trichomeNote: this._trichomeNote,
                  savingTrichomes: this._savingTrichomes,
                  t: this._t,
                  onToggleHarvestTarget: () =>
                    this._toggleHarvestTargetEditor(data.harvest_readiness!),
                  onHarvestTargetInput: (val) => {
                    this._harvestTargetDraft = val;
                  },
                  onSaveHarvestTarget: (clear) => void this._saveHarvestTargetDay(data, clear),
                  onToggleTrichomeLogger: this._toggleTrichomeLogger,
                  onTrichomeFieldChange: this._onTrichomeFieldChange,
                  onSubmitTrichomeCheck: (ev) => void this._submitTrichomeCheck(data, ev),
                  onSetHarvestSlotPreference: (pref) =>
                    void this._setHarvestSlotPreference(data, pref),
                  onToggleHarvestReady: (checked) => void this._toggleHarvestReady(data, checked),
                  renderActionError: () => this._renderActionError("harvest"),
                })
              : nothing
          }
          ${
            data.phase_plan
              ? renderPhasePlanBlock({
                  plan: data.phase_plan,
                  isFirstInTab: !data.harvest_readiness,
                  hasTargetEntity,
                  editingPlan: this._editingPlan,
                  planDraft: this._planDraft,
                  savingPlan: this._savingPlan,
                  busy: this._busyAction !== null,
                  isConfirmingReset: this._confirm.is("reset_plan"),
                  t: this._t,
                  onToggleEditor: () => this._togglePlanEditor(data.phase_plan!),
                  onPlanInput: this._onPlanInput,
                  onPlanBlur: this._onPlanBlur,
                  onSavePlan: () => void this._savePhasePlan(data),
                  onRequestReset: () => this._requestConfirm("reset_plan"),
                  renderActionError: () => this._renderActionError("plan"),
                  renderConfirmBar: () => this._renderConfirmBar(data, "plan"),
                })
              : nothing
          }
        </div>
      `;
    }

    if (activeTab === "energy" && data.energy) {
      return html`
        <div
          id=${panelId}
          class="kc-stack run-tab-panel"
          role=${panelRole}
          aria-labelledby=${panelLabelledBy}
          data-run-panel="energy"
        >
          ${renderEnergyBlock({
            data,
            energy: data.energy,
            lang,
            t: this._t,
            onOpenMoreInfo: this._openMoreInfo,
          })}
        </div>
      `;
    }

    return html`
      <div
        id=${panelId}
        class="kc-stack run-tab-panel"
        role=${panelRole}
        aria-labelledby=${panelLabelledBy}
        data-run-panel="overview"
      >
        ${renderStabilityGrid({
          data,
          lang,
          t: this._t,
          onOpenMoreInfo: this._openMoreInfo,
        })}

        ${renderOverviewTeasers({
          data,
          lang,
          t: this._t,
          onSelectTab: (tab) => this._selectTab(tab),
        })}

        ${
          data.carbon_filter
            ? renderCarbonFilterBlock({
                data,
                akf: data.carbon_filter,
                lang,
                hasTargetEntity,
                isConfirmingReset: this._confirm.is("reset_akf"),
                busy: this._busyAction !== null,
                t: this._t,
                onRequestReset: () => this._requestConfirm("reset_akf"),
                onOpenMoreInfo: this._openMoreInfo,
                renderActionError: () => this._renderActionError("akf"),
                renderConfirmBar: () => this._renderConfirmBar(data, "akf"),
              })
            : nothing
        }

        ${
          hasTargetEntity
            ? renderLifecycleBlock({
                phase: data.phase,
                pendingAction: this._confirm.pending,
                busy: this._busyAction !== null,
                t: this._t,
                onRequestConfirm: (action) => this._requestConfirm(action),
                renderActionError: () => this._renderActionError("lifecycle"),
                renderConfirmBar: () => this._renderConfirmBar(data, "lifecycle"),
              })
            : nothing
        }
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
          ${renderRunSkeleton()}
        </ha-card>
      `;
    }

    if (this._widget.error && !data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardErrorBox({
            message: `${this._t("load_error")} ${this._widget.error}`,
            retryLabel: this._t("retry"),
            onRetry: this._widget.retry,
          })}
        </ha-card>
      `;
    }

    if (!data?.found) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:chart-box-outline",
            message: data?.empty_message || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const phaseColor = phaseAccentColor(data.phase);
    const hasTargetEntity = Boolean(data.entities?.growth_phase || data.entities?.status);
    const tabs = availableRunTabs(data);
    const activeTab: RunCardTab = tabs.includes(this._activeTab) ? this._activeTab : "overview";

    return html`
      <ha-card
        style="--run-phase-color: ${phaseColor}"
        @keydown=${this._handleCardKeydown}
      >
        ${this._renderHeader(data.growbox)}
        <div class="kc-stack">
          ${renderRunTopAlerts({
            data,
            lang,
            activeTab,
            t: this._t,
            onSelectTab: (tab) => this._selectTab(tab),
          })}

          ${
            data.lights_on_shift
              ? renderShiftRow({
                  shift: data.lights_on_shift,
                  hasTargetEntity,
                  isConfirmingCancel: this._confirm.is("cancel_shift"),
                  busy: this._busyAction !== null,
                  t: this._t,
                  onRequestCancel: () => this._requestConfirm("cancel_shift"),
                  renderConfirmBar: () => this._renderConfirmBar(data, "shift"),
                  renderActionError: () => this._renderActionError("shift"),
                })
              : nothing
          }

          ${renderRunIdentityHeader({
            data,
            t: this._t,
            onOpenMoreInfo: this._openMoreInfo,
          })}

          ${renderRunTabs({
            data,
            tabs,
            activeTab,
            t: this._t,
            onSelectTab: (tab) => this._selectTab(tab),
            onTabKeyDown: this._onTabKeyDown,
          })}

          ${this._renderActiveTabPanel(data, activeTab, tabs.length > 1, lang, hasTargetEntity)}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-run-card", KrautControlRunCard);

registerCustomCard(cardMeta("kraut-control-run-card").card);
