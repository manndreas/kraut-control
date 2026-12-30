/**
 * Live Run, Energy & Maintenance Card (`custom:kraut-control-run-card`).
 *
 * Calm, tabbed workspace separating daily overview (stability, clickable
 * harvest/plan & energy summaries, carbon filter wear, and guarded lifecycle
 * actions), advisory harvest readiness & proportional phase planning, and
 * energy/cost analytics — with Tier-1 actionable alerts pinned above the tabs.
 */

import { html, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { RUN_CARD_I18N, type RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  consumeRunHandoff,
  KC_SCROLL_TO_RUN_EVENT,
  type RunHandoff,
  type RunHandoffSection,
  registerFullRunCard,
  rememberActiveGrowbox,
  requestRunHandoff,
  requestSettingsHandoff,
  type ScrollToRunDetail,
} from "../../shared/nav_handoff.ts";
import { KC_TRICHOME_STYLES, parseTrichomeSplit } from "../../shared/trichome.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_KPI_TILE_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HarvestSlotPreference,
  HassEntityState,
  HomeAssistant,
  RunOverviewPayload,
  RunPhasePlanPayload,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  focusFirstAvailable,
  handleRovingTabKeydown,
  navigateToLovelacePath,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  tCard,
} from "../shared.ts";
import {
  akfTone,
  availableRunTabs,
  normalizeRunTab,
  parseHarvestTargetDay,
  parseOptionalDryYield,
  phaseAccentColor,
  type RunCardConfig,
  type RunCardTab,
  type RunConfirmAction,
} from "./helpers.ts";
import { renderCarbonFilterBlock, renderCompactCarbonFilterRow } from "./render_carbon_filter.ts";
import { renderEnergyBlock } from "./render_energy.ts";
import { renderHarvestReadinessBlock } from "./render_harvest.ts";
import {
  type ConfirmBarScope,
  CUSTOM_MOTHER_OPTION,
  createDefaultStartNewDraft,
  type RunActionScope,
  renderActionErrorBanner,
  renderHarvestSlotAlert,
  renderLifecycleBlock,
  renderOverviewTeasers,
  renderRunConfirmBar,
  renderRunIdentityHeader,
  renderRunSkeleton,
  renderRunTabs,
  renderRunTopAlerts,
  renderStabilityGrid,
  type ScopedActionError,
  type StartNewRunDraft,
} from "./render_lifecycle.ts";
import {
  parsePhasePlanDaysDraft,
  renderPhasePlanBlock,
  renderShiftRow,
} from "./render_phase_plan.ts";
import { RUN_CARD_STYLES } from "./styles.ts";

export type { RunCardConfig, RunCardTab, RunConfirmAction };

const _MIN_PLAN_DAYS = 1;
const _MAX_PLAN_DAYS = 365;
const _MAX_LINEAGE_LABEL_LENGTH = 128;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

const _RUN_SCOPED_CONFIRMS: ReadonlySet<RunConfirmAction> = new Set([
  "finish_drying",
  "finish_curing",
  "start_new",
  "reset_plan",
]);

const _DISMISS_ERROR_FOCUS_SELECTORS: Readonly<Record<RunActionScope, readonly string[]>> =
  Object.freeze({
    akf: ['[data-lifecycle-action="reset_akf"]', "[data-lifecycle-action]"],
    plan: ['[data-phase-plan-toggle="true"]'],
    shift: ['[data-run-cancel-shift="true"]', "[data-lifecycle-action]"],
    harvest: ['[data-harvest-target-toggle="true"]', '[data-trichome-log-toggle="true"]'],
    lifecycle: ["[data-lifecycle-action]"],
  });

function _trimmedStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _normalizeConfig(raw: unknown): RunCardConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return { ...(raw as RunCardConfig) };
}

function _emptyPlanDraft(): Record<string, string> {
  return Object.create(null) as Record<string, string>;
}

function _withPlanDraftEntry(
  src: Readonly<Record<string, string>>,
  phase: string,
  value: string,
): Record<string, string> {
  const next = Object.assign(_emptyPlanDraft(), src);
  next[phase] = value;
  return next;
}

function _clampPlanDays(days: unknown): number {
  if (typeof days !== "number" || !Number.isFinite(days)) {
    return _MIN_PLAN_DAYS;
  }
  return Math.max(_MIN_PLAN_DAYS, Math.min(_MAX_PLAN_DAYS, Math.round(days)));
}

function _positiveFiniteInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  const rounded = Math.round(value);
  return rounded >= 1 ? rounded : null;
}

function _validPlanItems(
  plan: RunPhasePlanPayload | null | undefined,
): Array<{ phase: string; plannedDays: number }> {
  if (!Array.isArray(plan?.items)) return [];
  const items: Array<{ phase: string; plannedDays: number }> = [];
  for (const item of plan.items) {
    if (!item || typeof item !== "object") continue;
    const phase = _trimmedStr(item.phase);
    if (!phase) continue;
    items.push({ phase, plannedDays: _clampPlanDays(item.planned_days) });
  }
  return items;
}

function _ownState(
  states: Readonly<Record<string, HassEntityState | undefined>>,
  entityId: string,
): HassEntityState | undefined {
  return Object.hasOwn(states, entityId) ? states[entityId] : undefined;
}

function _ownAttrString(attrs: Readonly<Record<string, unknown>>, key: string): string {
  if (!Object.hasOwn(attrs, key)) return "";
  const val = attrs[key];
  return val === null || val === undefined ? "" : String(val);
}

function _resolveTargetEntityId(data: RunOverviewPayload | null | undefined): string | null {
  return _trimmedStr(data?.entities?.growth_phase) || _trimmedStr(data?.entities?.status) || null;
}

function _hasUnsafeNavChars(value: string): boolean {
  if (/[\s\\]/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0/DEL/C1 control chars (`0x00..0x1f`, `0x7f..0x9f`) alongside whitespace/backslashes.
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function _sanitizeNavPath(raw: unknown): string {
  const trimmed = _trimmedStr(raw);
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavChars(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

export class KrautControlRunCard extends KrautWidgetCard<RunCardConfig, RunOverviewPayload> {
  protected static override _meta = cardMeta("kraut-control-run-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_INPUT_STYLES,
    KC_SELECT_STYLES,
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
    _dryYieldDraft: { state: true },
    _startNewDraft: { state: true },
  };

  private _pendingConfirmRunId: string | null = null;
  private _actionGen = 0;
  private _lastRunId: string | null = null;
  private _focusSeq = 0;
  private _scrollSeq = 0;
  private _scrollListenerAttached = false;
  private _unregisterFullRunCard: (() => void) | null = null;
  private _registeredEntryId: string | null = null;
  private readonly _confirm = new ConfirmActionController<RunConfirmAction>(this, {
    requireConnected: false,
    isBusy: () => this._busyAction !== null,
    onCancel: () => {
      this._actionError = null;
    },
    onClose: () => {
      this._pendingConfirmRunId = null;
      this._dryYieldDraft = "";
      this._startNewDraft = createDefaultStartNewDraft();
    },
  });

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
  declare private _dryYieldDraft: string;
  declare private _startNewDraft: StartNewRunDraft;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_run_overview",
      fallbackType: "kraut_control/run_overview",
      initialConfig: {},
    });
    this._activeTab = "overview";
    this._busyAction = null;
    this._actionError = null;
    this._editingPlan = false;
    this._planDraft = _emptyPlanDraft();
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
    this._dryYieldDraft = "";
    this._startNewDraft = createDefaultStartNewDraft();
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): RunCardConfig {
    return _normalizeConfig(rawInput as RunCardConfig);
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: RunOverviewPayload): void {
    this._reconcileOnData(payload);
  }

  private _resetTransientAsyncState(): void {
    this._busyAction = null;
    this._savingPlan = false;
    this._savingHarvest = false;
    this._savingTrichomes = false;
    this._actionGen += 1;
    this._focusSeq += 1;
    this._scrollSeq += 1;
  }

  private _closeAllEditors(resetTrichomeDraft: boolean): void {
    this._editingPlan = false;
    this._planDraft = _emptyPlanDraft();
    this._editingHarvestTarget = false;
    this._harvestTargetDraft = "";
    this._loggingTrichomes = false;
    if (resetTrichomeDraft) {
      this._trichomeClear = "10";
      this._trichomeCloudy = "75";
      this._trichomeAmber = "15";
      this._trichomeNote = "";
    }
  }

  private _closeTabScopedConfirm(): void {
    // Close tab-scoped confirm bars when changing tabs while keeping Tier-1 shift confirm intact.
    if (this._confirm.isOpen && !this._confirm.is("cancel_shift")) {
      this._confirm.close(false);
    }
  }

  private _prefersReducedMotion(): boolean {
    return Boolean(
      typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
    );
  }

  private _syncRunCardRegistration(data: RunOverviewPayload | null = this._widget.data): void {
    const shouldRegister =
      this.isConnected && this._config.compact !== true && Boolean(data?.found);
    const nextEntryId = shouldRegister ? _trimmedStr(data?.entry_id) : null;
    if (nextEntryId === this._registeredEntryId) {
      return;
    }
    this._unregisterFullRunCard?.();
    this._unregisterFullRunCard = null;
    this._registeredEntryId = null;
    if (nextEntryId !== null) {
      this._registeredEntryId = nextEntryId;
      this._unregisterFullRunCard = registerFullRunCard(nextEntryId);
    }
  }

  private _onScrollToRun = (ev: Event): void => {
    if (this._config.compact === true || !this._widget.data?.found) return;
    const detail = (ev as CustomEvent<ScrollToRunDetail | undefined>).detail;
    const targetEntryId = _trimmedStr(detail?.entryId);
    const myEntryId = _trimmedStr(this._widget.data.entry_id);
    if (targetEntryId && targetEntryId !== myEntryId) return;
    const behavior: ScrollBehavior = this._prefersReducedMotion() ? "auto" : "smooth";
    this.scrollIntoView?.({ behavior, block: "start" });
  };

  private _scrollToSection(section: RunHandoffSection): void {
    const seq = ++this._scrollSeq;
    void this.updateComplete.then(
      () => {
        if (!this.isConnected || seq !== this._scrollSeq) return;
        const target =
          this.shadowRoot?.querySelector<HTMLElement>(`[data-run-section="${section}"]`) ??
          this.shadowRoot?.querySelector<HTMLElement>(`[data-run-panel="${this._activeTab}"]`) ??
          this;
        const behavior: ScrollBehavior = this._prefersReducedMotion() ? "auto" : "smooth";
        target.scrollIntoView?.({ behavior, block: "center" });
      },
      () => {
        // Ignore rejected Lit update cycles so post-render scroll never leaks unhandled rejections.
      },
    );
  }

  private _applyRunHandoff(data: RunOverviewPayload): void {
    if (this._config.compact === true || !data.found) return;
    const handoff = consumeRunHandoff(data.entry_id);
    if (!handoff) return;
    const tabs = availableRunTabs(data);
    if (handoff.tab && tabs.includes(handoff.tab) && this._activeTab !== handoff.tab) {
      this._closeTabScopedConfirm();
      this._activeTab = handoff.tab;
    }
    if (handoff.scrollTo) {
      this._scrollToSection(handoff.scrollTo);
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined" && !this._scrollListenerAttached) {
      window.addEventListener(KC_SCROLL_TO_RUN_EVENT, this._onScrollToRun);
      this._scrollListenerAttached = true;
    }
    this._syncRunCardRegistration();
    if (this._widget.data?.found) {
      this._applyRunHandoff(this._widget.data);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (typeof window !== "undefined" && this._scrollListenerAttached) {
      window.removeEventListener(KC_SCROLL_TO_RUN_EVENT, this._onScrollToRun);
      this._scrollListenerAttached = false;
    }
    this._unregisterFullRunCard?.();
    this._unregisterFullRunCard = null;
    this._registeredEntryId = null;
    this._resetTransientAsyncState();
  }

  protected override _configResetAction(
    prevConfig: RunCardConfig,
    nextConfig: RunCardConfig,
  ): ConfigResetAction {
    if (
      _trimmedStr(nextConfig.growbox) !== _trimmedStr(prevConfig.growbox) ||
      _trimmedStr(nextConfig.entity) !== _trimmedStr(prevConfig.entity)
    ) {
      return "clear";
    }
    return _trimmedStr(nextConfig.language) !== _trimmedStr(prevConfig.language)
      ? "refetch"
      : "none";
  }

  protected override _onConfigChanged(prevConfig: RunCardConfig, nextConfig: RunCardConfig): void {
    const targetChanged =
      _trimmedStr(nextConfig.growbox) !== _trimmedStr(prevConfig.growbox) ||
      _trimmedStr(nextConfig.entity) !== _trimmedStr(prevConfig.entity);
    const initialTabChanged = nextConfig.initial_tab !== prevConfig.initial_tab;
    const becameCompact = nextConfig.compact === true && prevConfig.compact !== true;
    if (targetChanged) {
      this._resetTransientAsyncState();
      this._lastRunId = null;
      this._activeTab = normalizeRunTab(nextConfig.initial_tab);
      this._actionError = null;
      this._closeAllEditors(true);
      this._dryYieldDraft = "";
      this._startNewDraft = createDefaultStartNewDraft();
      this._confirm.close(false);
    } else {
      if (initialTabChanged) {
        this._activeTab = normalizeRunTab(nextConfig.initial_tab);
        this._closeTabScopedConfirm();
      }
      if (becameCompact) {
        this._resetTransientAsyncState();
        this._confirm.close(false);
        this._closeAllEditors(false);
        this._actionError = null;
      }
    }
    this._syncRunCardRegistration();
  }

  private _isAdmin(): boolean {
    return this._widget.hass?.user?.is_admin !== false;
  }

  protected override _onHassChanged(
    _prevHass: HomeAssistant | null | undefined,
    nextHass: HomeAssistant | null | undefined,
  ): void {
    if (!nextHass) {
      this._resetTransientAsyncState();
      this._confirm.close(false);
    } else if (nextHass.user?.is_admin === false) {
      this._confirm.close(false);
      this._editingPlan = false;
      this._editingHarvestTarget = false;
    }
  }

  override getCardSize(): number {
    const data = this._widget.data;
    const compact = this._config.compact === true;
    if (!data) return super.getCardSize();
    if (!data.found) return 2;
    if (compact) {
      let rows = 2;
      const isPostHarvest = data.phase === "drying" || data.phase === "curing";
      const hasPlanOrHarvest = Boolean(
        data.harvest_readiness || (!isPostHarvest && data.phase_plan),
      );
      if (hasPlanOrHarvest || data.energy) rows += 1;
      if (data.carbon_filter) rows += 1;
      return rows;
    }
    const hasTabContent = Boolean(data.energy || data.harvest_readiness || data.phase_plan);
    return 3 + (data.carbon_filter ? 1 : 0) + (hasTabContent ? 1 : 0);
  }

  private _t = (key: RunCardI18nKey, params?: Readonly<Record<string, string | number>>): string =>
    tCard(RUN_CARD_I18N, this._lang(), key, params);

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const parts: string[] = [
      this._lang(),
      _trimmedStr(this._config.growbox),
      _trimmedStr(this._config.entity),
    ];
    if (states && data) {
      const watchIds: readonly (string | null | undefined)[] = [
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
      for (const rawId of watchIds) {
        const eid = _trimmedStr(rawId);
        if (!eid) continue;
        parts.push(`${eid}:${_ownState(states, eid)?.state ?? ""}`);
      }
      const statusEid = _trimmedStr(data.entities?.status);
      const statusAttrs = statusEid ? _ownState(states, statusEid)?.attributes : undefined;
      if (statusAttrs) {
        parts.push(`due:${_ownAttrString(statusAttrs, "phase_plan_due")}`);
        const rawShift = Object.hasOwn(statusAttrs, "lights_on_shift")
          ? statusAttrs.lights_on_shift
          : undefined;
        const shiftAttr =
          rawShift && typeof rawShift === "object" && !Array.isArray(rawShift)
            ? (rawShift as Readonly<Record<string, unknown>>)
            : null;
        parts.push(
          shiftAttr
            ? `shift:${_ownAttrString(shiftAttr, "current_time")}:${_ownAttrString(shiftAttr, "target_time")}:${_ownAttrString(shiftAttr, "completed_steps")}:${_ownAttrString(shiftAttr, "max_minutes_per_day")}:${_ownAttrString(shiftAttr, "total_steps")}`
            : "shift:",
        );
      }
      const powerIds = new Set<string>();
      const livePowerEid = _trimmedStr(data.energy?.live_power_entity_id);
      if (livePowerEid) {
        powerIds.add(livePowerEid);
      }
      if (Array.isArray(data.energy?.power_sensor_entity_ids)) {
        for (const rawPid of data.energy.power_sensor_entity_ids) {
          const pid = _trimmedStr(rawPid);
          if (pid) powerIds.add(pid);
        }
      }
      for (const pid of powerIds) {
        parts.push(`${pid}=${quantizePowerState(_ownState(states, pid)?.state)}`);
      }
    }
    return parts.join("|");
  }

  private _reconcileOnData(data: RunOverviewPayload): void {
    this._syncRunCardRegistration(data);
    this._reconcilePendingConfirm();
    if (data.found && _trimmedStr(data.entry_id)) {
      rememberActiveGrowbox(data.entry_id, data.growbox);
    }
    const nextRunId = data.found ? _trimmedStr(data.run_id) || null : null;
    const runChanged =
      this._lastRunId !== null && nextRunId !== null && nextRunId !== this._lastRunId;
    this._lastRunId = nextRunId;
    if (!data.found || runChanged) {
      this._closeAllEditors(true);
      this._actionError = null;
      if (!data.found) {
        return;
      }
    }
    const tabs = availableRunTabs(data);
    if (!tabs.includes(this._activeTab)) {
      this._activeTab = "overview";
    }
    if (!_resolveTargetEntityId(data)) {
      this._closeAllEditors(false);
    } else {
      if (_validPlanItems(data.phase_plan).length === 0 && this._editingPlan) {
        this._editingPlan = false;
        this._planDraft = _emptyPlanDraft();
      }
      if (!data.harvest_readiness) {
        this._editingHarvestTarget = false;
        this._harvestTargetDraft = "";
        this._loggingTrichomes = false;
      }
    }
    const selectedMotherId = _trimmedStr(this._startNewDraft.sourceMotherEntryId);
    if (selectedMotherId && selectedMotherId !== CUSTOM_MOTHER_OPTION) {
      const mothers = Array.isArray(data.available_mothers) ? data.available_mothers : [];
      const stillPresent = mothers.some((item) => _trimmedStr(item.entry_id) === selectedMotherId);
      if (!stillPresent) {
        this._startNewDraft = {
          ...this._startNewDraft,
          sourceMotherEntryId: "",
        };
      }
    }
    this._applyRunHandoff(data);
  }

  private _selectTab = (tab: RunCardTab, focusTab = false): void => {
    const data = this._widget.data;
    const tabs = data?.found ? availableRunTabs(data) : (["overview"] as RunCardTab[]);
    const nextTab = tabs.includes(tab) ? tab : "overview";
    if (this._activeTab !== nextTab) {
      this._closeTabScopedConfirm();
      this._activeTab = nextTab;
    }
    if (focusTab) {
      this._focusSelector(`#run-tab-${nextTab}`);
    }
  };

  private _onTabKeyDown = (ev: KeyboardEvent, currentTab: RunCardTab): void => {
    const data = this._widget.data;
    if (!data?.found) return;
    const order = availableRunTabs(data);
    if (order.length <= 1) return;
    handleRovingTabKeydown(ev, order, currentTab, (nextTab) => this._selectTab(nextTab, true));
  };

  private _focusSelector(...selectors: string[]): void {
    const seq = ++this._focusSeq;
    focusFirstAvailable(this, selectors, () => seq === this._focusSeq);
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
    if (
      ev.key !== "Escape" ||
      ev.defaultPrevented ||
      ev.isComposing ||
      ev.altKey ||
      ev.ctrlKey ||
      ev.metaKey ||
      this._activeTab !== "plan"
    ) {
      return;
    }
    const candidates: readonly {
      kind: "trichomes" | "harvest_target" | "plan";
      open: boolean;
      selector: string;
    }[] = [
      {
        kind: "trichomes",
        open: this._loggingTrichomes && !this._savingTrichomes,
        selector: '[data-trichome-log-form="true"]',
      },
      {
        kind: "harvest_target",
        open: this._editingHarvestTarget && !this._savingHarvest,
        selector: '[data-harvest-target-editor="true"]',
      },
      {
        kind: "plan",
        open: this._editingPlan && !this._savingPlan,
        selector: '[data-phase-plan-editor="true"]',
      },
    ];
    const active = this.shadowRoot?.activeElement ?? null;
    const target =
      candidates.find((c) => c.open && Boolean(active?.closest(c.selector)))?.kind ??
      candidates.find((c) => c.open)?.kind ??
      null;
    if (target) {
      ev.preventDefault();
      ev.stopPropagation();
      this._closeInlineEditor(target);
    }
  };

  private _reconcilePendingConfirm(): void {
    this._confirm.reconcile((pending) => {
      const data = this._widget.data;
      if (!data?.found || !_resolveTargetEntityId(data)) return false;
      const phase = data.phase;
      const currentRunId = _trimmedStr(data.run_id);
      if (
        _RUN_SCOPED_CONFIRMS.has(pending) &&
        this._pendingConfirmRunId &&
        currentRunId &&
        currentRunId !== this._pendingConfirmRunId
      ) {
        // Guard multi-client race: another client already switched to a different run.
        return false;
      }
      if (
        pending === "finish_drying" &&
        (data.run_type === "mother" ||
          phase === "drying" ||
          phase === "curing" ||
          (this._activeTab === "plan" && !data.harvest_readiness))
      ) {
        return false;
      }
      if (pending === "finish_curing" && phase !== "drying") {
        return false;
      }
      if (pending === "reset_akf") {
        const wearHours = data.carbon_filter?.wear_hours;
        return typeof wearHours === "number" && Number.isFinite(wearHours) && wearHours > 0;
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
    dispatchMoreInfo(this, entityId);
  };

  private _dismissActionError = (): void => {
    const scope = this._actionError?.scope;
    this._actionError = null;
    if (scope) {
      this._focusSelector(
        ..._DISMISS_ERROR_FOCUS_SELECTORS[scope],
        `#run-tab-${this._activeTab}`,
        "#run-tab-overview",
      );
    }
  };

  private _requestConfirm = (action: RunConfirmAction): void => {
    if (!this._isAdmin() || this._busyAction !== null) return;
    this._actionError = null;
    this._dryYieldDraft = "";
    this._startNewDraft = createDefaultStartNewDraft();
    const returnPrimary =
      action === "reset_plan"
        ? '[data-phase-plan-reset="true"]'
        : action === "cancel_shift"
          ? '[data-run-cancel-shift="true"]'
          : `[data-lifecycle-action="${action}"]`;
    // Focus the run-type selector on Start New Run (top-down tab order) and Cancel on destructive resets.
    const opened = this._confirm.open(action, {
      open: action === "start_new" ? "#run-start-new-type" : '[data-confirm-cancel="true"]',
      returnPrimary,
    });
    this._pendingConfirmRunId =
      opened && _RUN_SCOPED_CONFIRMS.has(action)
        ? _trimmedStr(this._widget.data?.run_id) || null
        : null;
  };

  private async _runServiceAction(opts: {
    hass: HomeAssistant;
    targetEid: string;
    service: string;
    serviceData: Record<string, unknown>;
    scope: RunActionScope;
    toastMessage: string;
    setBusy: (busy: boolean) => void;
    onSuccess?: () => void;
    onAfterSuccess?: () => void;
  }): Promise<void> {
    const gen = this._actionGen;
    let succeeded = false;
    opts.setBusy(true);
    this._actionError = null;
    try {
      await callHaService(opts.hass, "kraut_control", opts.service, opts.serviceData, {
        entity_id: opts.targetEid,
      });
      if (gen !== this._actionGen) return;
      succeeded = true;
      opts.onSuccess?.();
      showToast(opts.toastMessage, { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      if (gen !== this._actionGen) return;
      this._actionError = {
        scope: opts.scope,
        message: `${this._t("action_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`,
      };
    } finally {
      if (gen === this._actionGen) {
        opts.setBusy(false);
        if (succeeded) {
          opts.onAfterSuccess?.();
        }
      }
    }
  }

  private _buildStartNewServiceData(data: RunOverviewPayload): Record<string, unknown> {
    const draft = this._startNewDraft;
    const serviceData: Record<string, unknown> = {
      initial_phase: draft.initialPhase,
    };
    if (draft.runType === "mother") {
      serviceData.run_type = "mother";
      return serviceData;
    }
    const motherEntryId = _trimmedStr(draft.sourceMotherEntryId);
    const mothers = Array.isArray(data.available_mothers) ? data.available_mothers : [];
    if (motherEntryId && motherEntryId !== CUSTOM_MOTHER_OPTION) {
      const matched = mothers.find((item) => _trimmedStr(item.entry_id) === motherEntryId);
      if (matched) {
        serviceData.source_mother_entry_id = matched.entry_id;
        const matchedRunId = _trimmedStr(matched.run_id);
        const matchedLabel = _trimmedStr(matched.label);
        if (matchedRunId) serviceData.source_mother_run_id = matchedRunId;
        if (matchedLabel) {
          serviceData.source_mother_label = matchedLabel.slice(0, _MAX_LINEAGE_LABEL_LENGTH);
        }
      }
      return serviceData;
    }
    if (motherEntryId === CUSTOM_MOTHER_OPTION || mothers.length === 0) {
      const customLabel = _trimmedStr(draft.sourceMotherLabel).slice(0, _MAX_LINEAGE_LABEL_LENGTH);
      if (customLabel) {
        serviceData.source_mother_label = customLabel;
      }
    }
    return serviceData;
  }

  private _buildConfirmSpec(
    action: RunConfirmAction,
    growboxName: string,
    finishCuringData: Record<string, unknown>,
    startNewData: Record<string, unknown>,
  ): {
    service: string;
    serviceData: Record<string, unknown>;
    toast: string;
    scope: RunActionScope;
  } {
    switch (action) {
      case "finish_drying":
        return {
          service: "finish_run",
          serviceData: { next_phase: "drying" },
          toast: this._t("toast_finish_drying", { growbox: growboxName }),
          scope: "lifecycle",
        };
      case "finish_curing":
        return {
          service: "finish_run",
          serviceData: finishCuringData,
          toast: this._t("toast_finish_curing", { growbox: growboxName }),
          scope: "lifecycle",
        };
      case "start_new":
        return {
          service: "start_new_run",
          serviceData: startNewData,
          toast: this._t("toast_start_new", { growbox: growboxName }),
          scope: "lifecycle",
        };
      case "reset_akf":
        return {
          service: "reset_carbon_filter_wear",
          serviceData: {},
          toast: this._t("akf_reset_done_toast"),
          scope: "akf",
        };
      case "reset_plan":
        return {
          service: "set_phase_plan",
          serviceData: { reset_to_defaults: true },
          toast: this._t("phase_plan_reset_toast"),
          scope: "plan",
        };
      case "cancel_shift":
        return {
          service: "shift_lights_on_time",
          serviceData: { cancel: true },
          toast: this._t("shift_cancelled_toast"),
          scope: "shift",
        };
    }
  }

  private async _executeConfirmedAction(action: RunConfirmAction): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const targetEid = _resolveTargetEntityId(data);
    if (!hass || !this._isAdmin() || !data || !targetEid || this._busyAction) return;
    if (action === "reset_plan" && this._savingPlan) return;

    const growboxName = _trimmedStr(data.growbox) || _trimmedStr(this._config.growbox);
    const finishCuringData: Record<string, unknown> = { next_phase: "curing" };
    if (action === "finish_curing") {
      const parsedYield = parseOptionalDryYield(this._dryYieldDraft);
      if (!parsedYield.valid) return;
      if (parsedYield.value !== null) {
        finishCuringData.dry_yield_grams = parsedYield.value;
      }
    }
    const startNewData =
      action === "start_new" ? this._buildStartNewServiceData(data) : { initial_phase: "seedling" };
    const spec = this._buildConfirmSpec(action, growboxName, finishCuringData, startNewData);

    await this._runServiceAction({
      hass,
      targetEid,
      service: spec.service,
      serviceData: spec.serviceData,
      scope: spec.scope,
      toastMessage: spec.toast,
      setBusy: (busy) => {
        this._busyAction = busy ? action : null;
      },
      onSuccess: () => {
        this._confirm.close(false);
        if (action === "reset_plan") {
          this._editingPlan = false;
        }
      },
      onAfterSuccess: () => {
        if (action === "reset_plan") {
          this._focusSelector(
            '[data-phase-plan-toggle="true"]',
            "#run-tab-plan",
            "#run-tab-overview",
          );
        } else if (action === "reset_akf") {
          this._focusSelector(
            '[data-lifecycle-action="reset_akf"]',
            `#run-tab-${this._activeTab}`,
            "#run-tab-overview",
            "[data-lifecycle-action]",
          );
        } else if (action === "cancel_shift") {
          this._focusSelector(
            `#run-tab-${this._activeTab}`,
            "#run-tab-overview",
            "[data-lifecycle-action]",
          );
        } else {
          this._focusSelector(
            `[data-lifecycle-action="${action}"]`,
            "[data-lifecycle-action]",
            `#run-tab-${this._activeTab}`,
            "#run-tab-overview",
          );
        }
      },
    });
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
    scope: ConfirmBarScope,
  ): TemplateResult | typeof nothing {
    return renderRunConfirmBar({
      data,
      lang: this._lang(),
      fallbackGrowbox: this._config.growbox,
      scope,
      pendingAction: this._confirm.pending,
      busyAction: this._busyAction,
      dryYieldDraft: this._dryYieldDraft,
      onDryYieldInput: (val) => {
        this._dryYieldDraft = val;
      },
      startNewDraft: this._startNewDraft,
      onStartNewChange: (patch) => {
        this._startNewDraft = { ...this._startNewDraft, ...patch };
      },
      t: this._t,
      onCancel: this._confirm.cancel,
      onConfirm: (action) => void this._executeConfirmedAction(action),
    });
  }

  private _togglePlanEditor = (): void => {
    this._actionError = null;
    if (this._editingPlan) {
      this._editingPlan = false;
      if (this._confirm.is("reset_plan") && this._busyAction !== "reset_plan") {
        this._confirm.close(false);
      }
      this._focusSelector('[data-phase-plan-toggle="true"]');
      return;
    }
    const items = _validPlanItems(this._widget.data?.phase_plan);
    if (items.length === 0) return;
    const draft = _emptyPlanDraft();
    for (const { phase, plannedDays } of items) {
      draft[phase] = String(plannedDays);
    }
    this._planDraft = draft;
    this._editingPlan = true;
    this._focusSelector("[data-plan-input]");
  };

  private _onPlanInput = (phase: string, ev: Event): void => {
    const value = (ev.currentTarget as HTMLInputElement).value;
    this._planDraft = _withPlanDraftEntry(this._planDraft, phase, value);
  };

  private _onPlanBlur = (phase: string, fallbackDays: number): void => {
    if (!this._editingPlan || !Object.hasOwn(this._planDraft, phase)) return;
    const current = this._planDraft[phase];
    const parsed = parsePhasePlanDaysDraft(current);
    const normalized = String(parsed.value ?? _clampPlanDays(fallbackDays));
    if (current === normalized) return;
    this._planDraft = _withPlanDraftEntry(this._planDraft, phase, normalized);
  };

  private async _savePhasePlan(): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const targetEid = _resolveTargetEntityId(data);
    if (
      !hass ||
      !this._isAdmin() ||
      !data?.found ||
      !targetEid ||
      this._savingPlan ||
      this._busyAction === "reset_plan"
    ) {
      return;
    }
    const items = _validPlanItems(data.phase_plan);
    if (items.length === 0) return;
    const payload: Record<string, number> = {};
    for (const { phase, plannedDays } of items) {
      let days = plannedDays;
      if (Object.hasOwn(this._planDraft, phase)) {
        const parsed = parsePhasePlanDaysDraft(this._planDraft[phase]);
        if (parsed.value === null) return;
        days = parsed.value;
      }
      Object.defineProperty(payload, phase, {
        value: days,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    await this._runServiceAction({
      hass,
      targetEid,
      service: "set_phase_plan",
      serviceData: payload,
      scope: "plan",
      toastMessage: this._t("phase_plan_saved_toast"),
      setBusy: (busy) => {
        this._savingPlan = busy;
      },
      onSuccess: () => {
        this._editingPlan = false;
        if (this._confirm.is("reset_plan")) {
          this._confirm.close(false);
        }
      },
      onAfterSuccess: () => {
        this._focusSelector(
          '[data-phase-plan-toggle="true"]',
          "#run-tab-plan",
          "#run-tab-overview",
        );
      },
    });
  }

  private _toggleHarvestTargetEditor = (): void => {
    this._actionError = null;
    if (this._editingHarvestTarget) {
      this._editingHarvestTarget = false;
      this._focusSelector('[data-harvest-target-toggle="true"]');
      return;
    }
    const hr = this._widget.data?.harvest_readiness;
    if (!hr) return;
    const expectedDay = _positiveFiniteInt(hr.expected_harvest_day);
    this._harvestTargetDraft = expectedDay !== null ? String(expectedDay) : "";
    this._editingHarvestTarget = true;
    this._focusSelector('[data-harvest-target-input="true"]');
  };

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
    serviceData: Record<string, unknown>,
    toastKey: RunCardI18nKey,
    restoreTargetToggle = false,
  ): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const targetEid = _resolveTargetEntityId(data);
    if (!hass || !this._isAdmin() || !data?.found || !targetEid || this._savingHarvest) return;
    await this._runServiceAction({
      hass,
      targetEid,
      service: "update_run_metadata",
      serviceData,
      scope: "harvest",
      toastMessage: this._t(toastKey),
      setBusy: (busy) => {
        this._savingHarvest = busy;
      },
      onSuccess: () => {
        if (restoreTargetToggle) {
          this._editingHarvestTarget = false;
        }
      },
      onAfterSuccess: () => {
        if (restoreTargetToggle) {
          this._focusSelector(
            '[data-harvest-target-toggle="true"]',
            "#run-tab-plan",
            "#run-tab-overview",
          );
        }
      },
    });
  }

  private async _saveHarvestTargetDay(clear: boolean): Promise<void> {
    let expectedDay = 0;
    if (!clear) {
      const parsed = parseHarvestTargetDay(this._harvestTargetDraft);
      if (!parsed.valid) return;
      expectedDay = parsed.value;
    }
    await this._updateHarvestMetadata(
      { expected_harvest_day: expectedDay },
      "harvest_target_saved_toast",
      true,
    );
  }

  private async _setHarvestSlotPreference(pref: HarvestSlotPreference): Promise<void> {
    const hr = this._widget.data?.harvest_readiness;
    if (!hr) return;
    const currentPref: HarvestSlotPreference =
      hr.harvest_slot_preference === "end_of_dark_period" ? "end_of_dark_period" : "any_time";
    if (currentPref === pref) return;
    await this._updateHarvestMetadata(
      { harvest_slot_preference: pref },
      "harvest_slot_updated_toast",
    );
  }

  private async _toggleHarvestReady(nextVal: boolean): Promise<void> {
    await this._updateHarvestMetadata(
      { harvest_ready_marked: nextVal },
      "harvest_ready_updated_toast",
    );
  }

  private async _submitTrichomeCheck(ev: Event): Promise<void> {
    ev.preventDefault();
    const hass = this._widget.hass;
    const data = this._widget.data;
    const targetEid = _resolveTargetEntityId(data);
    const split = parseTrichomeSplit(
      this._trichomeClear,
      this._trichomeCloudy,
      this._trichomeAmber,
    );
    if (!hass || !data?.found || !targetEid || !split.valid || this._savingTrichomes) return;
    const summaryText =
      this._trichomeNote.trim() ||
      this._t("trichome_latest", {
        clear: split.clear,
        cloudy: split.cloudy,
        amber: split.amber,
        day: _positiveFiniteInt(data.run_day) ?? 1,
      });
    await this._runServiceAction({
      hass,
      targetEid,
      service: "add_journal_entry",
      serviceData: {
        tags: ["trichome_check"],
        content: summaryText,
        trichome_clear_pct: split.clear,
        trichome_cloudy_pct: split.cloudy,
        trichome_amber_pct: split.amber,
      },
      scope: "harvest",
      toastMessage: this._t("trichome_saved_toast"),
      setBusy: (busy) => {
        this._savingTrichomes = busy;
      },
      onSuccess: () => {
        this._loggingTrichomes = false;
        this._trichomeNote = "";
      },
      onAfterSuccess: () => {
        this._focusSelector(
          '[data-trichome-log-toggle="true"]',
          "#run-tab-plan",
          "#run-tab-overview",
        );
      },
    });
  }

  private _resolveHeaderBadgeTone(data?: RunOverviewPayload | null): IconBadgeTone {
    if (!data?.found) return "primary";
    if (data.carbon_filter) {
      const filterTone = akfTone(data.carbon_filter.status, data.carbon_filter.severity);
      if (filterTone === "error") return "error";
      if (filterTone === "warn") return "warn";
    }
    if (data.phase_plan?.active_phase_due || data.energy?.live_power_unavailable) {
      return "warn";
    }
    return "ok";
  }

  private _renderHeader(
    growboxName?: string,
    data?: RunOverviewPayload | null,
  ): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    const cleanGrowbox = _trimmedStr(growboxName);
    return renderCardHeader({
      icon: "mdi:chart-box-outline",
      badgeTone: this._resolveHeaderBadgeTone(data),
      title: this._t("title"),
      trailing: cleanGrowbox
        ? html`<div class="kc-card-header-badges"><span class="kc-badge">${cleanGrowbox}</span></div>`
        : nothing,
    });
  }

  private _renderActiveTabPanel(
    data: RunOverviewPayload,
    activeTab: RunCardTab,
    hasTabs: boolean,
    lang: string,
    hasTargetEntity: boolean,
    hasAdminTarget: boolean,
  ): TemplateResult {
    const panelRole = hasTabs ? "tabpanel" : nothing;
    const panelLabelledBy = hasTabs ? `run-tab-${activeTab}` : nothing;
    const panelId = hasTabs ? `run-panel-${activeTab}` : nothing;

    if (activeTab === "plan") {
      const hr = data.harvest_readiness;
      const plan = data.phase_plan;
      return html`
        <div
          id=${panelId}
          class="kc-stack run-tab-panel"
          role=${panelRole}
          aria-labelledby=${panelLabelledBy}
          data-run-panel="plan"
        >
          ${
            hr
              ? renderHarvestReadinessBlock({
                  hr,
                  lang,
                  hasTargetEntity,
                  canManageMetadata: hasAdminTarget,
                  editingHarvestTarget: this._editingHarvestTarget,
                  harvestTargetDraft: this._harvestTargetDraft,
                  savingHarvest: this._savingHarvest,
                  loggingTrichomes: this._loggingTrichomes,
                  trichomeDraft: {
                    clear: this._trichomeClear,
                    cloudy: this._trichomeCloudy,
                    amber: this._trichomeAmber,
                    note: this._trichomeNote,
                  },
                  savingTrichomes: this._savingTrichomes,
                  t: this._t,
                  onToggleHarvestTarget: this._toggleHarvestTargetEditor,
                  onHarvestTargetInput: (val) => {
                    this._harvestTargetDraft = val;
                  },
                  onSaveHarvestTarget: (clear) => void this._saveHarvestTargetDay(clear),
                  onToggleTrichomeLogger: this._toggleTrichomeLogger,
                  onTrichomeFieldChange: this._onTrichomeFieldChange,
                  onSubmitTrichomeCheck: (ev) => void this._submitTrichomeCheck(ev),
                  onSetHarvestSlotPreference: (pref) => void this._setHarvestSlotPreference(pref),
                  onToggleHarvestReady: (checked) => void this._toggleHarvestReady(checked),
                  canFinishDrying:
                    hasAdminTarget && data.phase !== "drying" && data.phase !== "curing",
                  isConfirmingFinishDrying: this._confirm.is("finish_drying"),
                  busy: this._busyAction !== null,
                  onRequestFinishDrying: () => this._requestConfirm("finish_drying"),
                  finishConfirmBarTpl: this._confirm.is("finish_drying")
                    ? this._renderConfirmBar(data, "lifecycle")
                    : nothing,
                  lifecycleErrorTpl: this._renderActionError("lifecycle"),
                  actionErrorTpl: this._renderActionError("harvest"),
                })
              : nothing
          }
          ${
            plan
              ? renderPhasePlanBlock({
                  plan,
                  isFirstInTab: !hr,
                  hasTargetEntity: hasAdminTarget,
                  editingPlan: this._editingPlan,
                  planDraft: this._planDraft,
                  savingPlan: this._savingPlan,
                  busy: this._busyAction !== null,
                  isConfirmingReset: this._confirm.is("reset_plan"),
                  t: this._t,
                  onToggleEditor: this._togglePlanEditor,
                  onPlanInput: this._onPlanInput,
                  onPlanBlur: this._onPlanBlur,
                  onSavePlan: () => void this._savePhasePlan(),
                  onRequestReset: () => this._requestConfirm("reset_plan"),
                  actionErrorTpl: this._renderActionError("plan"),
                  confirmBarTpl: this._renderConfirmBar(data, "plan"),
                })
              : nothing
          }
        </div>
      `;
    }

    const energy = data.energy;
    if (energy && activeTab === "energy") {
      const settingsPath = _sanitizeNavPath(data.settings_path);
      const canEditTariff = this._widget.hass?.user?.is_admin !== false && Boolean(settingsPath);
      const entryId = _trimmedStr(data.entry_id);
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
            energy,
            lang,
            t: this._t,
            onOpenMoreInfo: this._openMoreInfo,
            onEditTariff: canEditTariff
              ? () => {
                  requestSettingsHandoff({
                    ...(entryId ? { scopeId: entryId } : {}),
                    groupKey: "auxiliary_safety",
                    rowKey: "electricity_price_per_kwh",
                  });
                  navigateToLovelacePath(settingsPath);
                }
              : null,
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

        ${
          data.run_type === "mother"
            ? html`
                <div class="run-mother-note" data-mother-mode-note="true">
                  <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                  <span>${this._t("mother_mode_note")}</span>
                </div>
              `
            : nothing
        }

        ${renderOverviewTeasers({
          data,
          lang,
          t: this._t,
          onSelectTab: this._selectTab,
        })}

        ${
          data.carbon_filter
            ? renderCarbonFilterBlock({
                akf: data.carbon_filter,
                lang,
                hasTargetEntity: hasAdminTarget,
                isConfirmingReset: this._confirm.is("reset_akf"),
                busy: this._busyAction !== null,
                t: this._t,
                onRequestReset: () => this._requestConfirm("reset_akf"),
                onOpenMoreInfo: this._openMoreInfo,
                actionErrorTpl: this._renderActionError("akf"),
                confirmBarTpl: this._renderConfirmBar(data, "akf"),
              })
            : nothing
        }

        ${
          hasAdminTarget
            ? renderLifecycleBlock({
                phase: data.phase,
                runType: data.run_type,
                pendingAction: this._confirm.pending,
                busy: this._busyAction !== null,
                t: this._t,
                onRequestConfirm: this._requestConfirm,
                actionErrorTpl: this._renderActionError("lifecycle"),
                confirmBarTpl: this._renderConfirmBar(data, "lifecycle"),
              })
            : nothing
        }
      </div>
    `;
  }

  private _compactNavigationPath(): string {
    if (
      Object.hasOwn(this._config, "navigation_path") &&
      this._config.navigation_path !== undefined
    ) {
      return _sanitizeNavPath(this._config.navigation_path);
    }
    return _sanitizeNavPath(this._widget.data?.journal_path);
  }

  private _buildCompactAction(
    navPath: string,
    entryId: string,
    fallbackEntityId: string | null | undefined,
    handoff?: Omit<RunHandoff, "entryId">,
  ): (() => void) | null {
    if (navPath) {
      return () => {
        if (handoff) {
          requestRunHandoff({
            ...handoff,
            ...(entryId ? { entryId } : {}),
          });
        }
        navigateToLovelacePath(navPath);
      };
    }
    const cleanFallback = _trimmedStr(fallbackEntityId);
    if (cleanFallback) {
      return () => this._openMoreInfo(cleanFallback);
    }
    return null;
  }

  override render(): TemplateResult {
    const lang = this._lang();
    const data = this._widget.data;
    const compact = this._config.compact === true;
    const compactClass = compact ? "is-compact-run" : nothing;

    if (this._widget.loading && !data) {
      return html`
        <ha-card class=${compactClass} aria-busy="true" aria-label=${this._t("loading")}>
          ${this._renderHeader(this._config.growbox)}
          ${renderRunSkeleton(compact)}
        </ha-card>
      `;
    }

    if (this._widget.error && !data) {
      return html`
        <ha-card class=${compactClass}>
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
        <ha-card class=${compactClass}>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:chart-box-outline",
            message: _trimmedStr(data?.empty_message) || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const phaseColor = phaseAccentColor(data.phase);
    const hasTargetEntity = _resolveTargetEntityId(data) !== null;
    const hasAdminTarget = hasTargetEntity && this._isAdmin();

    if (compact) {
      const navPath = this._compactNavigationPath();
      const entryId = _trimmedStr(data.entry_id);
      const onOpenCompactJournal = this._buildCompactAction(navPath, entryId, null);
      const onOpenCompactPhasePlan = this._buildCompactAction(
        navPath,
        entryId,
        _trimmedStr(data.phase_plan?.phase_plan_due_entity_id) ||
          _trimmedStr(data.entities?.phase_day),
        { tab: "plan", scrollTo: "plan" },
      );
      const onOpenCompactHarvest = this._buildCompactAction(
        navPath,
        entryId,
        _trimmedStr(data.harvest_readiness?.harvest_slot_entity_id) ||
          _trimmedStr(data.entities?.phase_day),
        { tab: "plan", scrollTo: "harvest" },
      );
      const onOpenCompactEnergy = this._buildCompactAction(
        navPath,
        entryId,
        _trimmedStr(data.energy?.run_cost_entity_id) ||
          _trimmedStr(data.energy?.run_energy_entity_id),
        { tab: "energy", scrollTo: "energy" },
      );
      const onOpenCompactAkf = this._buildCompactAction(navPath, entryId, null, {
        tab: "overview",
        scrollTo: "akf",
      });
      const compactTooltip = navPath ? this._t("compact_open_journal") : this._t("open_details");
      const compactAkfRow = data.carbon_filter
        ? renderCompactCarbonFilterRow({
            akf: data.carbon_filter,
            lang,
            t: this._t,
            onOpenMoreInfo: this._openMoreInfo,
            onOpenNav: onOpenCompactAkf,
            navTooltip: compactTooltip,
          })
        : nothing;

      return html`
        <ha-card
          class="is-compact-run"
          style="--run-phase-color: ${phaseColor}"
          data-run-compact="true"
        >
          ${this._renderHeader(data.growbox, data)}
          <div class="kc-stack">
            ${renderRunTopAlerts({
              data,
              lang,
              activeTab: "overview",
              t: this._t,
              onSelectTab: this._selectTab,
              compact: true,
              onOpenPlan: onOpenCompactPhasePlan,
            })}

            ${renderRunIdentityHeader({
              data,
              lang,
              t: this._t,
              onOpenMoreInfo: this._openMoreInfo,
              compact: true,
              onOpenJournal: onOpenCompactJournal,
              compactTooltip,
            })}

            ${renderHarvestSlotAlert({
              data,
              lang,
              activeTab: "overview",
              t: this._t,
              onSelectTab: this._selectTab,
              compact: true,
              onOpenPlan: onOpenCompactHarvest,
            })}

            ${renderOverviewTeasers({
              data,
              lang,
              t: this._t,
              onSelectTab: this._selectTab,
              compact: true,
              onOpenCompactHarvest,
              onOpenCompactPhasePlan,
              onOpenCompactEnergy,
              compactTooltip,
              trailingRowTpl: compactAkfRow,
            })}
          </div>
        </ha-card>
      `;
    }

    const tabs = availableRunTabs(data);
    const activeTab: RunCardTab = tabs.includes(this._activeTab) ? this._activeTab : "overview";

    return html`
      <ha-card
        style="--run-phase-color: ${phaseColor}"
        @keydown=${this._handleCardKeydown}
      >
        ${this._renderHeader(data.growbox, data)}
        <div class="kc-stack">
          ${renderRunTopAlerts({
            data,
            lang,
            activeTab,
            t: this._t,
            onSelectTab: this._selectTab,
          })}

          ${
            data.lights_on_shift
              ? renderShiftRow({
                  shift: data.lights_on_shift,
                  hasTargetEntity: hasAdminTarget,
                  isConfirmingCancel: this._confirm.is("cancel_shift"),
                  busy: this._busyAction !== null,
                  t: this._t,
                  onRequestCancel: () => this._requestConfirm("cancel_shift"),
                  confirmBarTpl: this._renderConfirmBar(data, "shift"),
                  actionErrorTpl: this._renderActionError("shift"),
                })
              : nothing
          }

          ${renderRunIdentityHeader({
            data,
            lang,
            t: this._t,
            onOpenMoreInfo: this._openMoreInfo,
          })}

          ${renderRunTabs({
            data,
            tabs,
            activeTab,
            t: this._t,
            onSelectTab: this._selectTab,
            onTabKeyDown: this._onTabKeyDown,
          })}

          ${renderHarvestSlotAlert({
            data,
            lang,
            activeTab,
            t: this._t,
            onSelectTab: this._selectTab,
          })}

          ${this._renderActiveTabPanel(
            data,
            activeTab,
            tabs.length > 1,
            lang,
            hasTargetEntity,
            hasAdminTarget,
          )}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-run-card", KrautControlRunCard);

registerCustomCard(cardMeta("kraut-control-run-card").card);
