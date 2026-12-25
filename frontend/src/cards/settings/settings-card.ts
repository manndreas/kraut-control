/**
 * Admin-only Searchable Settings Hub Card (`custom:kraut-control-settings-card`).
 *
 * Presents a calm Master-Detail workspace on desktop (sticky category rail +
 * focused detail pane) and a compact category switcher on mobile (`360px`+),
 * with a unified scope selector (growboxes, deduplicated shared Lung Rooms,
 * Global), global cross-scope search, opt-in Expert toggle, collapsed inactive
 * blocks, paired Min/Max & Start/End range controls, Tier-1 Active Limits
 * banner, inline editing with mid-run/reload confirmation, per-row default
 * resets, and per-growbox scalar JSON export / dry-run validated import.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../../generated/i18n/settings_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  consumeSettingsHandoff,
  readLastActiveGrowbox,
  readSettingsViewState,
  saveSettingsViewState,
} from "../../shared/nav_handoff.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  SettingsCatalogPayload,
  SettingsGroupPayload,
  SettingsGrowboxPayload,
  SettingsOptionControl,
  SettingsRowItem,
  SettingsUpdateResultPayload,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  focusAfterUpdate,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveCardLang,
  tCard,
  unrefTimer,
} from "../shared.ts";
import {
  type ActiveLimitJumpItem,
  buildScopeOptions,
  collectActiveLimitRows,
  countHiddenExpertRows,
  DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
  extractSharedLungRooms,
  filterRowsByExpertVisibility,
  findCatalogRow,
  findSharedLungRoomForGroup,
  formatOptionCandidateDisplay,
  isAdminAccessBlocked,
  isHiddenByExpertMode,
  isRowActiveLimit,
  iterScopeGroups,
  resolveDefaultGrowboxCategory,
  rowNeedsConfirmation,
  type SettingsCardConfig,
  type SharedLungRoomScope,
  searchCatalogAcrossScopes,
} from "./helpers.ts";
import { SettingsPortabilityController } from "./portability_controller.ts";
import type {
  PendingOptionConfirm,
  SettingsLightsOnShiftContext,
  SettingsRowRenderContext,
} from "./render_controls.ts";
import {
  collectRailData,
  renderActiveLimitsBanner,
  renderCategoryRail,
  renderMobileCategoryBar,
  renderSearchAndExpertBar,
  renderTopChrome,
} from "./render_navigation.ts";
import { renderPortabilityDrawer } from "./render_portability.ts";
import { renderSettingsGroup, renderUnconfiguredGroups } from "./render_sections.ts";
import { SETTINGS_CARD_STYLES } from "./styles.ts";

export type { SettingsCardConfig };

export class KrautControlSettingsCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_INPUT_STYLES,
    KC_SELECT_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_DIVIDER_LIST_STYLES,
    SETTINGS_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _query: { state: true },
    _selectedScope: { state: true },
    _selectedNav: { state: true },
    _showExpert: { state: true },
    _busyIds: { state: true },
    _actionError: { state: true },
    _highlightedRowKey: { state: true },
    _shiftOpen: { state: true },
    _shiftEntryId: { state: true },
    _shiftTargetTime: { state: true },
    _shiftStepMinutes: { state: true },
    _shiftBusy: { state: true },
  };

  static getStubConfig(): SettingsCardConfig {
    return cardMeta("kraut-control-settings-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-settings-card");
  }

  private _rawHass: HomeAssistant | null = null;
  private readonly _widget: WidgetDataController<SettingsCatalogPayload>;
  private readonly _confirm: ConfirmActionController<PendingOptionConfirm>;
  private readonly _shiftConfirm: ConfirmActionController<{
    kind: "schedule" | "cancel";
    entryId: string;
  }>;
  private readonly _portability: SettingsPortabilityController;
  private _lastLiveWatchKey = "";
  private _actionGen = 0;
  private _scrollSeq = 0;
  private _hydratedViewState = false;
  private _forcedLimitsNav = false;
  private _adminBlocked = false;
  private _lastBlockedLang = "";
  private _highlightTimer: ReturnType<typeof setTimeout> | null = null;

  declare private _config: SettingsCardConfig;
  declare private _query: string;
  declare private _selectedScope: string | null;
  declare private _selectedNav: string | null;
  declare private _showExpert: boolean;
  declare private _busyIds: Set<string>;
  declare private _actionError: string | null;
  declare private _highlightedRowKey: string | null;
  declare private _shiftOpen: boolean;
  declare private _shiftEntryId: string | null;
  declare private _shiftTargetTime: string;
  declare private _shiftStepMinutes: string;
  declare private _shiftBusy: boolean;

  constructor() {
    super();
    this._config = {};
    this._query = "";
    this._selectedScope = null;
    this._selectedNav = null;
    this._showExpert = false;
    this._busyIds = new Set();
    this._actionError = null;
    this._highlightedRowKey = null;
    this._shiftOpen = false;
    this._shiftEntryId = null;
    this._shiftTargetTime = "";
    this._shiftStepMinutes = String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES);
    this._shiftBusy = false;
    this._portability = new SettingsPortabilityController(this, {
      getHass: () => this._rawHass,
      getLang: () => this._lang(),
      t: this._t,
      onError: (msg) => {
        this._actionError = msg;
      },
      onAfterImportApplied: () => {
        if (!this._widget.isSubscribed) {
          void this._widget.refresh();
        }
      },
    });
    this._confirm = new ConfirmActionController<PendingOptionConfirm>(this, {
      requireConnected: false,
      isBusy: (pending) => this._busyIds.has(pending.rowId),
    });
    this._shiftConfirm = new ConfirmActionController<{
      kind: "schedule" | "cancel";
      entryId: string;
    }>(this, {
      requireConnected: false,
      isEqual: (a, b) => a.kind === b.kind && a.entryId === b.entryId,
      isBusy: () => this._shiftBusy,
    });
    this._widget = new WidgetDataController<SettingsCatalogPayload>(this, {
      subscribeType: "kraut_control/subscribe_settings_catalog",
      fallbackType: "kraut_control/settings_catalog",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload) => {
        this._lastLiveWatchKey = this._computeWatchKey();
        this._reconcilePendingConfirm();
        this._reconcileShiftConfirm(payload);
        this._portability.reconcileWithCatalog(payload.found ? payload.growboxes : []);
        if (payload.found) {
          this._applyHandoffOrRestoreState(payload);
        }
      },
      onSubscribedHass: () => {
        // Re-render only when tracked live entity states actually changed.
        const nextKey = this._computeWatchKey();
        if (nextKey !== this._lastLiveWatchKey) {
          this._lastLiveWatchKey = nextKey;
          this.requestUpdate();
        }
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._widget.data?.found) {
      this._applyHandoffOrRestoreState(this._widget.data);
    }
  }

  override disconnectedCallback(): void {
    this._actionGen += 1;
    this._clearHighlightTimer();
    this._resetLightsOnShiftState();
    if (this._busyIds.size > 0) {
      this._busyIds = new Set();
    }
    super.disconnectedCallback();
  }

  protected override updated(): void {
    const data = this._widget.data;
    if (!data?.found || data.scope !== "all") return;
    const scopeSel = this.shadowRoot?.querySelector<HTMLSelectElement>("[data-scope-select]");
    if (scopeSel) {
      const sharedLungRooms = extractSharedLungRooms(data.growboxes);
      const activeScopeId = this._resolveActiveScopeId(data, sharedLungRooms);
      if (activeScopeId && scopeSel.value !== activeScopeId) {
        scopeSel.value = activeScopeId;
      }
    }
  }

  private _clearHighlightTimer(): void {
    this._scrollSeq += 1;
    if (this._highlightTimer !== null) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    if (this._highlightedRowKey !== null) {
      this._highlightedRowKey = null;
    }
  }

  private _persistViewState(): void {
    if (this._widget.data?.scope !== "all") return;
    saveSettingsViewState({
      scopeId: this._selectedScope,
      navKey: this._selectedNav,
      showExpert: this._showExpert,
    });
  }

  private _highlightAndScrollToRow(rowKey: string, focusControl = false): void {
    this._clearHighlightTimer();
    this._highlightedRowKey = rowKey;
    const seq = ++this._scrollSeq;
    this._highlightTimer = setTimeout(() => {
      this._highlightTimer = null;
      this._highlightedRowKey = null;
    }, 2_200);
    unrefTimer(this._highlightTimer);
    void this.updateComplete.then(() => {
      if (!this.isConnected || seq !== this._scrollSeq) return;
      const safeKey = escapeAttrValue(rowKey);
      const rowEl = this.shadowRoot?.querySelector<HTMLElement>(`[data-row-key="${safeKey}"]`);
      if (!rowEl) return;
      const parentDetails = rowEl.closest<HTMLDetailsElement>("details");
      if (parentDetails) parentDetails.open = true;
      const reduced =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      rowEl.scrollIntoView?.({ block: "center", behavior: reduced ? "auto" : "smooth" });
      if (focusControl) {
        rowEl.querySelector<HTMLElement>("input, select, button")?.focus();
      }
    });
  }

  private _findRowLocation(
    payload: SettingsCatalogPayload,
    sharedLungRooms: readonly SharedLungRoomScope[],
    rowKey: string,
    preferredScopeId: string | null,
  ): { scopeId: string; groupKey: string | null; row: SettingsRowItem } | null {
    const checkGrowbox = (box: SettingsGrowboxPayload) => {
      for (const grp of box.groups) {
        const hit = grp.rows.find((r) => r.key === rowKey);
        if (hit) {
          const sharedLr = findSharedLungRoomForGroup(grp, sharedLungRooms);
          return sharedLr
            ? { scopeId: sharedLr.scopeId, groupKey: null, row: hit }
            : { scopeId: box.entry_id, groupKey: grp.key, row: hit };
        }
      }
      return null;
    };

    if (preferredScopeId) {
      if (preferredScopeId === "global" && payload.global_group) {
        const hit = payload.global_group.rows.find((r) => r.key === rowKey);
        if (hit) return { scopeId: "global", groupKey: null, row: hit };
      }
      const prefBox = payload.growboxes.find((b) => b.entry_id === preferredScopeId);
      if (prefBox) {
        const hit = checkGrowbox(prefBox);
        if (hit) return hit;
      }
      const prefLr = sharedLungRooms.find((lr) => lr.scopeId === preferredScopeId);
      if (prefLr) {
        const hit = prefLr.group.rows.find((r) => r.key === rowKey);
        if (hit) return { scopeId: prefLr.scopeId, groupKey: null, row: hit };
      }
    }

    for (const box of payload.growboxes) {
      const hit = checkGrowbox(box);
      if (hit) return hit;
    }
    if (payload.global_group) {
      const hit = payload.global_group.rows.find((r) => r.key === rowKey);
      if (hit) return { scopeId: "global", groupKey: null, row: hit };
    }
    return null;
  }

  private _applyHandoffOrRestoreState(payload: SettingsCatalogPayload): void {
    if (payload.scope !== "all") {
      this._hydratedViewState = true;
      return;
    }

    const sharedLungRooms = extractSharedLungRooms(payload.growboxes);
    const validScopeIds = new Set<string>();
    for (const b of payload.growboxes) validScopeIds.add(b.entry_id);
    for (const lr of sharedLungRooms) validScopeIds.add(lr.scopeId);
    if (payload.global_group) validScopeIds.add("global");

    const saved = !this._hydratedViewState ? readSettingsViewState() : null;
    const handoff = consumeSettingsHandoff();
    if (handoff) {
      const firstHydration = !this._hydratedViewState;
      this._hydratedViewState = true;
      this._forcedLimitsNav = false;
      this._confirm.close(false);
      this._portability.reset();
      this._resetLightsOnShiftState();
      if (firstHydration && typeof saved?.showExpert === "boolean") {
        this._showExpert = saved.showExpert;
      }

      if (handoff.scopeId && validScopeIds.has(handoff.scopeId)) {
        this._selectedScope = handoff.scopeId;
      }

      if (handoff.groupKey === "lung_room") {
        const targetBox =
          payload.growboxes.find((b) => b.entry_id === (handoff.scopeId || this._selectedScope)) ??
          payload.growboxes[0];
        const lrGroup = targetBox?.groups.find((g) => g.key === "lung_room");
        const sharedLr = lrGroup ? findSharedLungRoomForGroup(lrGroup, sharedLungRooms) : null;
        if (sharedLr) {
          this._selectedScope = sharedLr.scopeId;
          this._selectedNav = null;
        } else if (lrGroup?.configured) {
          if (targetBox) this._selectedScope = targetBox.entry_id;
          this._selectedNav = "group:lung_room";
        } else if (sharedLungRooms.length > 0) {
          this._selectedScope = sharedLungRooms[0].scopeId;
          this._selectedNav = null;
        } else {
          this._selectedNav = "group:lung_room";
        }
      } else if (handoff.openLimits) {
        this._selectedNav = "limits";
        this._forcedLimitsNav = true;
      } else if (handoff.groupKey) {
        this._selectedNav = handoff.groupKey.startsWith("group:")
          ? handoff.groupKey
          : `group:${handoff.groupKey}`;
      }

      this._query = handoff.openLimits ? "" : (handoff.query ?? "");

      if (handoff.rowKey) {
        const loc = this._findRowLocation(
          payload,
          sharedLungRooms,
          handoff.rowKey,
          this._selectedScope,
        );
        if (loc) {
          this._selectedScope = loc.scopeId;
          if (loc.groupKey && !handoff.openLimits) {
            this._selectedNav = `group:${loc.groupKey}`;
          }
          if (isHiddenByExpertMode(loc.row)) {
            this._showExpert = true;
          }
        }
        this._highlightAndScrollToRow(handoff.rowKey);
      }

      this._persistViewState();
      return;
    }

    if (this._hydratedViewState) return;
    this._hydratedViewState = true;

    const prevScope = this._selectedScope;
    const prevNav = this._selectedNav;

    if (saved) {
      if (saved.scopeId && validScopeIds.has(saved.scopeId)) {
        this._selectedScope = saved.scopeId;
      }
      if (saved.navKey) {
        this._selectedNav = saved.navKey;
      }
      if (typeof saved.showExpert === "boolean") {
        this._showExpert = saved.showExpert;
      }
      if (this._selectedScope !== prevScope || this._selectedNav !== prevNav) {
        this._resetLightsOnShiftState();
      }
      return;
    }

    const lastActive = readLastActiveGrowbox();
    if (lastActive) {
      const byId = payload.growboxes.find((b) => b.entry_id === lastActive.entryId);
      const byName =
        !byId && lastActive.growbox
          ? payload.growboxes.find(
              (b) => b.name.trim().toLowerCase() === lastActive.growbox!.trim().toLowerCase(),
            )
          : undefined;
      const match = byId ?? byName;
      if (match) {
        this._selectedScope = match.entry_id;
        if (this._selectedScope !== prevScope) {
          this._resetLightsOnShiftState();
        }
      }
    }
  }

  setConfig(config: SettingsCardConfig): void {
    const prevScope = (this._config?.scope || "all").trim();
    const prevBox = (this._config?.growbox || "").trim();
    const prevLang = this._config?.language;
    this._config = { ...config };
    const nextScope = (this._config.scope || "all").trim();
    const nextBox = (this._config.growbox || "").trim();
    const targetChanged = prevScope !== nextScope || prevBox !== nextBox;
    const langChanged = prevLang !== this._config.language;
    if (targetChanged) {
      this._actionGen += 1;
      this._selectedScope = null;
      this._selectedNav = null;
      this._hydratedViewState = false;
      this._forcedLimitsNav = false;
      this._clearHighlightTimer();
      this._highlightedRowKey = null;
      this._actionError = null;
      this._confirm.close(false);
      this._resetLightsOnShiftState();
      this._portability.reset();
      this._lastLiveWatchKey = "";
    }
    const adminBlocked = isAdminAccessBlocked(this._rawHass, null);
    if (adminBlocked && langChanged) {
      this._lastBlockedLang = this._lang();
    }
    this._widget.resetForConfig(targetChanged, false, {
      resync: !adminBlocked && (targetChanged || langChanged),
    });
  }

  set hass(value: HomeAssistant | undefined) {
    this._rawHass = value || null;
    if (isAdminAccessBlocked(this._rawHass, null)) {
      const lang = this._lang();
      const transitioned = !this._adminBlocked;
      const langChanged = lang !== this._lastBlockedLang;
      this._adminBlocked = true;
      this._lastBlockedLang = lang;
      if (transitioned) {
        this._actionGen += 1;
        this._actionError = null;
        this._confirm.close(false);
        this._resetLightsOnShiftState();
        this._portability.reset();
        this._widget.setHass(null);
        this.requestUpdate();
      } else if (langChanged) {
        this.requestUpdate();
      }
      return;
    }
    const wasBlocked = this._adminBlocked;
    this._adminBlocked = false;
    this._lastBlockedLang = "";
    this._widget.setHass(this._rawHass);
    if (wasBlocked) {
      this.requestUpdate();
    }
  }

  get hass(): HomeAssistant | undefined {
    return this._rawHass ?? undefined;
  }

  getCardSize(): number {
    if (isAdminAccessBlocked(this._rawHass, this._widget.error)) {
      return 2;
    }
    const data = this._widget.data;
    if (!data) {
      return this._widget.error ? 2 : cardMeta("kraut-control-settings-card").cardSize;
    }
    if (!data.found) {
      return 2;
    }
    // Master-detail shows one focused category at a time rather than stacking every group.
    return data.scope === "global" ? 4 : 8;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-settings-card").gridOptions };
  }

  private _lang(): string {
    return resolveCardLang(this._rawHass, this._config.language);
  }

  private _t = (
    key: SettingsCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(SETTINGS_CARD_I18N, this._lang(), key, params);

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = {
      language: this._lang(),
      scope: this._config.scope || "all",
    };
    if (this._config.growbox) {
      params.growbox = this._config.growbox;
    }
    return params;
  }

  private _computeWatchKey(): string {
    const hass = this._rawHass;
    const data = this._widget.data;
    if (!hass?.states || !data?.found) return "";
    const parts: string[] = [];
    for (const box of data.growboxes) {
      if (box.status_entity_id) {
        const statusObj = hass.states[box.status_entity_id];
        const shiftAttr = statusObj?.attributes?.lights_on_shift as
          | Record<string, unknown>
          | null
          | undefined;
        parts.push(
          `${box.status_entity_id}=${statusObj?.state ?? ""}:${shiftAttr ? `${String(shiftAttr.current_time ?? "")}:${String(shiftAttr.target_time ?? "")}:${String(shiftAttr.completed_steps ?? "")}:${String(shiftAttr.max_minutes_per_day ?? "")}:${String(shiftAttr.total_steps ?? "")}` : ""}`,
        );
      }
      for (const grp of box.groups) {
        for (const row of grp.rows) {
          const eid = row.entity_control?.entity_id;
          if (eid) {
            parts.push(`${eid}=${hass.states[eid]?.state ?? ""}`);
          }
        }
      }
    }
    return parts.join("|");
  }

  private _reconcilePendingConfirm(): void {
    this._confirm.reconcile((pending) => {
      const row = findCatalogRow(this._widget.data, pending.rowId);
      if (!row?.option_control) return false;
      // Close stale confirm bar if another client already mutated the underlying setting.
      return row.option_control.raw_value === pending.currentRawValue;
    });
  }

  private _reconcileShiftConfirm(payload: SettingsCatalogPayload): void {
    this._shiftConfirm.reconcile((pending) => {
      if (!payload.found) return false;
      const box = payload.growboxes.find((b) => b.entry_id === pending.entryId);
      if (!box?.status_entity_id) return false;
      if (pending.kind === "cancel") {
        return Boolean(box.active_lights_on_shift);
      }
      return this._shiftOpen && this._shiftEntryId === pending.entryId;
    });
  }

  private _setRowBusy(rowId: string, busy: boolean): void {
    const next = new Set(this._busyIds);
    if (busy) {
      next.add(rowId);
    } else {
      next.delete(rowId);
    }
    this._busyIds = next;
  }

  private async _callEntityControl(
    row: SettingsRowItem,
    domain: string,
    service: string,
    serviceData: Record<string, unknown>,
    isReset = false,
  ): Promise<void> {
    const hass = this._rawHass;
    const ctrl = row.entity_control;
    if (!hass || !ctrl || this._busyIds.has(row.id)) return;
    const gen = this._actionGen;
    this._actionError = null;
    this._setRowBusy(row.id, true);
    try {
      await callHaService(hass, domain, service, {
        entity_id: ctrl.entity_id,
        ...serviceData,
      });
      if (!this.isConnected || gen !== this._actionGen) return;
      showToast(
        isReset
          ? this._t("reset_done_toast", { label: row.label })
          : this._t("saved_toast", { label: row.label }),
      );
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      this._setRowBusy(row.id, false);
    }
  }

  private _commitNumber = (row: SettingsRowItem, value: number): void => {
    if (!Number.isFinite(value)) return;
    void this._callEntityControl(row, "number", "set_value", { value });
  };

  private _resetEntityRow = (row: SettingsRowItem): void => {
    const ctrl = row.entity_control;
    if (!ctrl || ctrl.default_value === undefined || ctrl.default_value === null) return;
    if (ctrl.domain === "switch") {
      const targetOn = Boolean(ctrl.default_value);
      void this._callEntityControl(row, "switch", targetOn ? "turn_on" : "turn_off", {}, true);
      return;
    }
    if (ctrl.domain === "select") {
      void this._callEntityControl(
        row,
        "select",
        "select_option",
        { option: String(ctrl.default_value) },
        true,
      );
      return;
    }
    const numVal = Number(ctrl.default_value);
    if (Number.isFinite(numVal)) {
      void this._callEntityControl(row, "number", "set_value", { value: numVal }, true);
    }
  };

  private _requestOptionChange = (
    row: SettingsRowItem,
    ctrl: SettingsOptionControl,
    nextValue: number | boolean | string,
    reset = false,
  ): void => {
    const entryId = row.entry_id || (ctrl.scope === "global" ? "global" : "");
    if (rowNeedsConfirmation(row)) {
      const sameRowOpen = this._confirm.pending?.rowId === row.id;
      // Toggling or stepping a pending edit back to the persisted value cancels cleanly.
      if (!reset && sameRowOpen && nextValue === ctrl.raw_value) {
        this._confirm.close(false);
        return;
      }
      const onLabel = this._t("state_on");
      const offLabel = this._t("state_off");
      const lang = this._lang();
      const nextDisplay = reset
        ? row.default_display ||
          formatOptionCandidateDisplay(ctrl, ctrl.default_value, onLabel, offLabel, lang)
        : formatOptionCandidateDisplay(ctrl, nextValue, onLabel, offLabel, lang);
      const safeKey = escapeAttrValue(row.key);
      const controlSel =
        ctrl.value_type === "bool"
          ? `[data-option-switch="${safeKey}"]`
          : ctrl.value_type === "select"
            ? `[data-option-select="${safeKey}"]`
            : ctrl.value_type === "time"
              ? `[data-option-time="${safeKey}"]`
              : `[data-option-number="${safeKey}"]`;
      const returnPrimary = reset ? `[data-row-key="${safeKey}"] [data-reset-row]` : controlSel;
      this._shiftConfirm.close(false);
      this._confirm.open(
        {
          rowId: row.id,
          entryId,
          key: row.key,
          label: row.label,
          currentDisplay: row.value_display,
          currentRawValue: ctrl.raw_value,
          nextDisplay,
          nextValue,
          reset,
          midRunRisky: ctrl.mid_run_risky,
          requiresReload: row.requires_reload,
        },
        {
          // Only steal focus to Cancel on initial open, not while stepping +/- repeatedly.
          open: sameRowOpen && !reset ? null : "[data-confirm-cancel]",
          returnPrimary,
          returnFallback: controlSel,
        },
      );
      return;
    }
    void this._applyOptionUpdate({
      rowId: row.id,
      entryId,
      key: row.key,
      label: row.label,
      value: nextValue,
      reset,
    });
  };

  private async _applyOptionUpdate(params: {
    rowId: string;
    entryId: string;
    key: string;
    label: string;
    value: number | boolean | string;
    reset: boolean;
  }): Promise<void> {
    const hass = this._rawHass;
    if (!hass || this._busyIds.has(params.rowId)) return;
    const gen = this._actionGen;
    this._actionError = null;
    this._confirm.close(true);
    this._setRowBusy(params.rowId, true);
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/update_setting",
        key: params.key,
        reset: params.reset,
      };
      if (params.entryId && params.entryId !== "global") {
        msg.entry_id = params.entryId;
      }
      if (!params.reset) {
        msg.value = params.value;
      }
      const res = await hass.callWS<SettingsUpdateResultPayload>(msg);
      if (!this.isConnected || gen !== this._actionGen) return;
      if (res.reloaded) {
        showToast(this._t("saved_reload_toast", { label: params.label }));
      } else if (params.reset) {
        showToast(this._t("reset_done_toast", { label: params.label }));
      } else {
        showToast(this._t("saved_toast", { label: params.label }));
      }
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      this._setRowBusy(params.rowId, false);
    }
  }

  private _resetLightsOnShiftState(): void {
    this._shiftOpen = false;
    this._shiftEntryId = null;
    this._shiftTargetTime = "";
    this._shiftStepMinutes = String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES);
    this._shiftConfirm.close(false);
    this._shiftBusy = false;
  }

  private _shiftToggleSelector(entryId: string | null): string {
    if (!entryId) return '[data-settings-shift-toggle="true"]';
    return `[data-shift-entry="${escapeAttrValue(entryId)}"] [data-settings-shift-toggle="true"]`;
  }

  private async _executeLightsOnShift(
    box: SettingsGrowboxPayload,
    targetTime: string,
    stepMinutes: number,
    currentTime: string,
  ): Promise<void> {
    const hass = this._rawHass;
    const statusEid = box.status_entity_id;
    if (!hass || !statusEid || isAdminAccessBlocked(hass, null) || this._shiftBusy) return;
    const gen = this._actionGen;
    this._shiftBusy = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        {
          target_time: targetTime,
          max_minutes_per_day: stepMinutes,
          cancel: false,
        },
        { entity_id: statusEid },
      );
      if (!this.isConnected || gen !== this._actionGen) return;
      this._shiftConfirm.close(false);
      this._shiftOpen = false;
      this._shiftEntryId = null;
      showToast(
        this._t("lights_on_shift_started_toast", {
          current: currentTime,
          target: targetTime,
        }),
        { host: this, kind: "success" },
      );
      focusAfterUpdate(this, this._shiftToggleSelector(box.entry_id));
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("lights_on_shift_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (gen === this._actionGen) {
        this._shiftBusy = false;
      }
    }
  }

  private async _cancelLightsOnShift(box: SettingsGrowboxPayload): Promise<void> {
    const hass = this._rawHass;
    const statusEid = box.status_entity_id;
    if (!hass || !statusEid || isAdminAccessBlocked(hass, null) || this._shiftBusy) return;
    const gen = this._actionGen;
    this._shiftBusy = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        { cancel: true },
        { entity_id: statusEid },
      );
      if (!this.isConnected || gen !== this._actionGen) return;
      this._shiftConfirm.close(false);
      showToast(this._t("lights_on_shift_cancelled_toast"), { host: this, kind: "success" });
      focusAfterUpdate(this, this._shiftToggleSelector(box.entry_id));
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("lights_on_shift_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (gen === this._actionGen) {
        this._shiftBusy = false;
      }
    }
  }

  private _buildLightsOnShiftContext(
    box: SettingsGrowboxPayload | null,
  ): SettingsLightsOnShiftContext | null {
    if (!box?.status_entity_id || isAdminAccessBlocked(this._rawHass, null)) {
      return null;
    }
    const isPanelForBox = this._shiftOpen && this._shiftEntryId === box.entry_id;
    const isScheduleConfirm = this._shiftConfirm.is({ kind: "schedule", entryId: box.entry_id });
    const isCancelConfirm = this._shiftConfirm.is({ kind: "cancel", entryId: box.entry_id });
    const safeEntry = escapeAttrValue(box.entry_id);
    return {
      entryId: box.entry_id,
      statusEntityId: box.status_entity_id,
      activeShift: box.active_lights_on_shift ?? null,
      open: isPanelForBox,
      targetTime: isPanelForBox ? this._shiftTargetTime : "",
      stepMinutes: isPanelForBox
        ? this._shiftStepMinutes
        : String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES),
      confirming: isPanelForBox && isScheduleConfirm,
      cancelConfirming: isCancelConfirm,
      busy: this._shiftBusy,
      onToggleOpen: (defaultTargetTime, defaultStepMinutes) => {
        this._actionError = null;
        if (this._shiftOpen && this._shiftEntryId === box.entry_id) {
          this._shiftOpen = false;
          this._shiftEntryId = null;
          if (this._shiftConfirm.pending?.kind === "schedule") {
            this._shiftConfirm.close(false);
          }
          return;
        }
        this._shiftEntryId = box.entry_id;
        this._shiftTargetTime = defaultTargetTime;
        this._shiftStepMinutes = String(defaultStepMinutes);
        this._shiftConfirm.close(false);
        this._shiftOpen = true;
        focusAfterUpdate(this, `[data-shift-entry="${safeEntry}"] [data-shift-target-time="true"]`);
      },
      onTargetTimeChange: (value) => {
        this._shiftEntryId = box.entry_id;
        this._shiftTargetTime = value;
        if (this._shiftConfirm.pending?.kind === "schedule") {
          this._shiftConfirm.close(false);
        }
      },
      onStepMinutesChange: (value) => {
        this._shiftEntryId = box.entry_id;
        this._shiftStepMinutes = value;
        if (this._shiftConfirm.pending?.kind === "schedule") {
          this._shiftConfirm.close(false);
        }
      },
      onRequestConfirm: () => {
        this._actionError = null;
        this._confirm.close(false);
        this._shiftConfirm.open(
          { kind: "schedule", entryId: box.entry_id },
          {
            open: '[data-shift-confirm-cancel="true"]',
            returnPrimary: `[data-shift-entry="${safeEntry}"] [data-shift-schedule-btn="true"]`,
            returnFallback: this._shiftToggleSelector(box.entry_id),
          },
        );
      },
      onCancelConfirm: () => {
        this._shiftConfirm.cancel();
      },
      onConfirmShift: (targetTime, stepMinutes, currentTime) =>
        void this._executeLightsOnShift(box, targetTime, stepMinutes, currentTime),
      onRequestCancelActiveShift: () => {
        this._actionError = null;
        this._confirm.close(false);
        this._shiftConfirm.open(
          { kind: "cancel", entryId: box.entry_id },
          {
            open: '[data-shift-cancel-confirm-cancel="true"]',
            returnPrimary: `[data-shift-entry="${safeEntry}"] [data-settings-cancel-shift="true"]`,
            returnFallback: this._shiftToggleSelector(box.entry_id),
          },
        );
      },
      onDismissCancelConfirm: () => {
        this._shiftConfirm.cancel();
      },
      onConfirmCancelActiveShift: () => void this._cancelLightsOnShift(box),
    };
  }

  private _handleCardKeydown = (ev: KeyboardEvent): void => {
    if (this._portability.handleKeydown(ev)) return;
    if (this._confirm.isOpen) {
      this._confirm.handleKeydown(ev);
      return;
    }
    if (this._shiftConfirm.isOpen) {
      this._shiftConfirm.handleKeydown(ev);
      return;
    }
    if (ev.key === "Escape" && this._shiftOpen && !this._shiftBusy) {
      if (this.shadowRoot?.querySelector('[data-settings-shift-panel="true"]')) {
        ev.preventDefault();
        ev.stopPropagation();
        const toggleSel = this._shiftToggleSelector(this._shiftEntryId);
        this._shiftOpen = false;
        this._shiftEntryId = null;
        focusAfterUpdate(this, toggleSel);
      }
    }
  };

  private _focusSearchInput(): void {
    focusAfterUpdate(this, "[data-settings-search]");
  }

  private _dismissActionError = (): void => {
    this._actionError = null;
    this._focusSearchInput();
  };

  private _handleDeepLinkClick = (ev: MouseEvent, path: string): void => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) {
      return;
    }
    ev.preventDefault();
    navigateToLovelacePath(path);
  };

  private _handleJumpToLimit = (item: ActiveLimitJumpItem): void => {
    this._query = "";
    this._forcedLimitsNav = false;
    this._selectedScope = item.scopeId;
    this._selectedNav = `group:${item.groupKey}`;
    this._resetLightsOnShiftState();
    if (isHiddenByExpertMode(item.row)) {
      this._showExpert = true;
    }
    this._persistViewState();
    this._highlightAndScrollToRow(item.row.key, true);
  };

  private _rowRenderContext(
    data: SettingsCatalogPayload,
    activeGrowbox: SettingsGrowboxPayload | null,
  ): SettingsRowRenderContext {
    return {
      hass: this._rawHass,
      lang: this._lang(),
      busyIds: this._busyIds,
      pendingConfirm: this._confirm.pending,
      showExpert: this._showExpert,
      highlightedRowKey: this._highlightedRowKey,
      lightsOnShift: this._buildLightsOnShiftContext(activeGrowbox),
      getLightsOnShift: (entryId) =>
        this._buildLightsOnShiftContext(data.growboxes.find((b) => b.entry_id === entryId) ?? null),
      t: this._t,
      onOpenMoreInfo: (entityId) => dispatchMoreInfo(this, entityId),
      onCallEntityControl: (row, domain, service, serviceData) =>
        void this._callEntityControl(row, domain, service, serviceData),
      onCommitNumber: this._commitNumber,
      onResetEntityRow: this._resetEntityRow,
      onRequestOptionChange: this._requestOptionChange,
      onApplyConfirmed: (pending) =>
        void this._applyOptionUpdate({
          rowId: pending.rowId,
          entryId: pending.entryId,
          key: pending.key,
          label: pending.label,
          value: pending.nextValue,
          reset: pending.reset,
        }),
      onCancelConfirm: this._confirm.cancel,
      onDeepLinkClick: this._handleDeepLinkClick,
    };
  }

  private _renderSimpleHeader(integrationUrl?: string): TemplateResult | typeof nothing {
    return renderTopChrome({
      showHeader: this._config.show_header !== false,
      integrationUrl,
      scopeOptions: [],
      activeScopeId: "",
      activeGrowbox: null,
      drawerOpen: false,
      t: this._t,
      onSelectScope: () => {},
      onTogglePortability: () => {},
      onDeepLinkClick: this._handleDeepLinkClick,
    });
  }

  private _renderAdminNotice(): TemplateResult {
    return html`
      <ha-card>
        <div class="sh-wrap">
          ${this._renderSimpleHeader()}
          <div class="sh-admin-notice" role="status" data-admin-blocked>
            <ha-icon icon="mdi:shield-account-outline" aria-hidden="true"></ha-icon>
            <div>
              <div class="sh-admin-title">${this._t("admin_only_title")}</div>
              <div class="sh-admin-body">${this._t("admin_only_body")}</div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  private _resolveActiveScopeId(
    data: SettingsCatalogPayload,
    sharedLungRooms: readonly SharedLungRoomScope[],
  ): string {
    if (data.scope === "global") return "global";
    if (data.scope !== "all") {
      return data.growboxes[0]?.entry_id ?? "global";
    }
    const validIds = new Set<string>();
    for (const b of data.growboxes) validIds.add(b.entry_id);
    for (const lr of sharedLungRooms) validIds.add(lr.scopeId);
    if (data.global_group) validIds.add("global");

    if (this._selectedScope && validIds.has(this._selectedScope)) {
      return this._selectedScope;
    }
    return data.growboxes[0]?.entry_id ?? (data.global_group ? "global" : "");
  }

  private _resolveActiveGrowboxNav(
    box: SettingsGrowboxPayload,
    sharedLungRooms: readonly SharedLungRoomScope[],
    hasActiveLimits: boolean,
  ): string {
    const validNav = new Set<string>(["changed"]);
    if (hasActiveLimits || this._forcedLimitsNav) validNav.add("limits");
    for (const grp of box.groups) {
      if (!grp.configured) continue;
      if (findSharedLungRoomForGroup(grp, sharedLungRooms)) continue;
      validNav.add(`group:${grp.key}`);
    }
    if (this._selectedNav && validNav.has(this._selectedNav)) {
      return this._selectedNav;
    }
    return resolveDefaultGrowboxCategory(box, sharedLungRooms);
  }

  private _renderGrowboxDetailContent(
    box: SettingsGrowboxPayload,
    sharedLungRooms: readonly SharedLungRoomScope[],
    activeNavId: string,
    rowCtx: SettingsRowRenderContext,
  ): { content: TemplateResult; shownCount: number } {
    const ownGroups = box.groups.filter(
      (g) => g.configured && !findSharedLungRoomForGroup(g, sharedLungRooms),
    );

    if (activeNavId === "limits") {
      const limitGroups = ownGroups
        .map((grp) => ({
          group: grp,
          rows: grp.rows.filter((r) => isRowActiveLimit(r)),
        }))
        .filter((entry) => entry.rows.length > 0);
      const count = limitGroups.reduce((acc, g) => acc + g.rows.length, 0);
      if (count === 0) {
        return {
          shownCount: 0,
          content: html`
            <div class="sh-empty-wrap" data-empty-smart-view="limits">
              ${renderCardEmptyState({
                icon: "mdi:check-circle-outline",
                message: this._t("nav_no_active_limits"),
              })}
            </div>
          `,
        };
      }
      return {
        shownCount: count,
        content: html`
          <div class="sh-detail-groups" data-smart-view="limits">
            ${limitGroups.map(({ group, rows }) =>
              renderSettingsGroup(group, rows, rowCtx, { forceOpenInactive: true }),
            )}
          </div>
        `,
      };
    }

    if (activeNavId === "changed") {
      const changedGroups = ownGroups
        .map((grp) => ({
          group: grp,
          rows: grp.rows.filter((r) => r.is_modified),
        }))
        .filter((entry) => entry.rows.length > 0);
      const count = changedGroups.reduce((acc, g) => acc + g.rows.length, 0);
      if (count === 0) {
        return {
          shownCount: 0,
          content: html`
            <div class="sh-empty-wrap" data-empty-smart-view="changed">
              ${renderCardEmptyState({
                icon: "mdi:check-circle-outline",
                message: this._t("nav_no_changed"),
              })}
            </div>
          `,
        };
      }
      return {
        shownCount: count,
        content: html`
          <div class="sh-detail-groups" data-smart-view="changed">
            ${changedGroups.map(({ group, rows }) =>
              renderSettingsGroup(group, rows, rowCtx, { forceOpenInactive: true }),
            )}
          </div>
        `,
      };
    }

    const groupKey = activeNavId.startsWith("group:") ? activeNavId.slice(6) : activeNavId;
    const selectedGroup: SettingsGroupPayload | undefined = ownGroups.find(
      (g) => g.key === groupKey,
    );
    if (!selectedGroup) {
      return {
        shownCount: 0,
        content: renderCardEmptyState({
          icon: "mdi:cog-outline",
          message: this._t("no_matches"),
        }),
      };
    }
    const visibleRows = filterRowsByExpertVisibility(selectedGroup.rows, this._showExpert);
    const hiddenExpert = countHiddenExpertRows(selectedGroup.rows);
    return {
      shownCount: visibleRows.length,
      content: renderSettingsGroup(selectedGroup, visibleRows, rowCtx, {
        hiddenExpertCount: this._showExpert ? 0 : hiddenExpert,
        onEnableExpert: () => {
          this._showExpert = true;
          this._persistViewState();
        },
      }),
    };
  }

  override render(): TemplateResult {
    if (isAdminAccessBlocked(this._rawHass, this._widget.error)) {
      return this._renderAdminNotice();
    }

    if (this._widget.loading && !this._widget.data) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader()}
            <div class="sh-skel-rows" role="status" aria-busy="true" aria-label=${this._t("loading")}>
              <div class="sh-skel-toolbar">
                <div class="kc-skel-box sh-skel-h-lg"></div>
                <div class="kc-skel-box sh-skel-h-md"></div>
              </div>
              ${[0, 1, 2, 3].map(
                () => html`
                  <div class="sh-skel-row">
                    <div class="sh-skel-row-left">
                      <div class="kc-skel-box sh-skel-h-md"></div>
                      <div class="kc-skel-box sh-skel-h-sm"></div>
                    </div>
                    <div class="kc-skel-box sh-skel-ctrl"></div>
                  </div>
                `,
              )}
            </div>
          </div>
        </ha-card>
      `;
    }

    if (this._widget.error && !this._widget.data) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader()}
            ${renderCardErrorBox({
              message: `${this._t("load_error")} ${this._widget.error}`,
              retryLabel: this._t("retry"),
              onRetry: this._widget.retry,
            })}
          </div>
        </ha-card>
      `;
    }

    const data = this._widget.data;
    if (!data) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader()}
            ${renderCardEmptyState({
              icon: "mdi:cog-outline",
              message: this._t("waiting"),
            })}
          </div>
        </ha-card>
      `;
    }

    if (!data.found) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader(data.integration_url)}
            ${renderCardEmptyState({
              icon: "mdi:cog-outline",
              message: data.empty_message || this._t("empty_growbox"),
            })}
          </div>
        </ha-card>
      `;
    }

    const sharedLungRooms = data.scope === "all" ? extractSharedLungRooms(data.growboxes) : [];
    const globalLabel = this._t("scope_global");
    const lungRoomLabel = (name: string) => this._t("scope_lung_room_prefix", { name });
    const scopeOptions =
      data.scope === "all"
        ? buildScopeOptions(data, sharedLungRooms, globalLabel, lungRoomLabel)
        : [];
    const activeScopeId = this._resolveActiveScopeId(data, sharedLungRooms);
    const activeGrowbox =
      data.growboxes.find((b) => b.entry_id === activeScopeId) ??
      (data.scope !== "all" && data.scope !== "global" ? (data.growboxes[0] ?? null) : null);
    const activeSharedLungRoom = sharedLungRooms.find((lr) => lr.scopeId === activeScopeId) ?? null;

    const isSearching = Boolean(this._query.trim());
    const rowCtx = this._rowRenderContext(data, activeGrowbox);

    // Compute total catalog rows & hidden-expert counts for the active scope (or full catalog during search).
    const scopeAllRows = iterScopeGroups(
      data,
      sharedLungRooms,
      isSearching ? null : activeScopeId,
      globalLabel,
      lungRoomLabel,
    ).flatMap((entry) => entry.group.rows);

    const hiddenExpertCount = countHiddenExpertRows(scopeAllRows);
    const activeLimitItems = collectActiveLimitRows(
      data,
      sharedLungRooms,
      isSearching ? null : activeScopeId,
      globalLabel,
      lungRoomLabel,
    );

    // Determine whether to render Master-Detail (growbox with multiple configured groups) or focused single-group pane.
    const isSingleTopicScope =
      data.scope !== "all" && data.scope !== "global" && data.scope !== "growbox";
    const useMasterDetail =
      !isSearching &&
      !isSingleTopicScope &&
      activeGrowbox !== null &&
      activeGrowbox.groups.filter((g) => g.configured).length >= 1;

    let mainBody: TemplateResult;
    let shownCount = 0;

    if (isSearching) {
      const searchMatches = searchCatalogAcrossScopes(
        data,
        sharedLungRooms,
        this._query,
        this._t("tier_global"),
        lungRoomLabel,
      );
      shownCount = searchMatches.reduce((acc, m) => acc + m.rows.length, 0);
      mainBody =
        shownCount === 0
          ? html`
              <div class="sh-empty-wrap" data-no-matches>
                ${renderCardEmptyState({
                  icon: "mdi:text-box-search-outline",
                  message: this._t("no_matches"),
                })}
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-reset-filters
                  @click=${() => {
                    this._query = "";
                    this._focusSearchInput();
                  }}
                >
                  <ha-icon icon="mdi:filter-remove-outline" aria-hidden="true"></ha-icon>
                  <span>${this._t("reset_filters")}</span>
                </button>
              </div>
            `
          : html`
              <div class="sh-search-results" data-search-results>
                ${searchMatches.map((m) =>
                  renderSettingsGroup(m.group, m.rows, rowCtx, {
                    breadcrumb: m.breadcrumb,
                    forceOpenInactive: true,
                  }),
                )}
              </div>
            `;
    } else if (activeScopeId === "global" && data.global_group) {
      const rows = filterRowsByExpertVisibility(data.global_group.rows, this._showExpert);
      shownCount = rows.length;
      mainBody = html`
        <div class="sh-single-pane" data-tier-section="global">
          ${renderSettingsGroup(data.global_group, rows, rowCtx, {
            hiddenExpertCount: this._showExpert ? 0 : countHiddenExpertRows(data.global_group.rows),
            onEnableExpert: () => {
              this._showExpert = true;
              this._persistViewState();
            },
          })}
        </div>
      `;
    } else if (activeSharedLungRoom) {
      const rows = filterRowsByExpertVisibility(activeSharedLungRoom.group.rows, this._showExpert);
      shownCount = rows.length;
      const lungRoomsPath = data.lung_rooms_path?.trim() || "";
      mainBody = html`
        <div class="sh-single-pane" data-tier-section=${activeSharedLungRoom.scopeId}>
          ${
            lungRoomsPath
              ? html`
                <div class="sh-context-bar" data-settings-context-bar="true">
                  <div class="sh-context-chips">
                    ${
                      scopeOptions.length < 2
                        ? html`
                            <span class="sh-context-scope">
                              <ha-icon icon="mdi:home-thermometer-outline" aria-hidden="true"></ha-icon>
                              <span>${activeSharedLungRoom.name}</span>
                            </span>
                          `
                        : nothing
                    }
                  </div>
                  <button
                    type="button"
                    class="kc-btn-secondary sh-context-nav-btn"
                    data-open-operational="lung_rooms"
                    @click=${() => navigateToLovelacePath(lungRoomsPath)}
                  >
                    <span>${this._t("open_lung_rooms_view")}</span>
                    <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                  </button>
                </div>
              `
              : nothing
          }
          ${renderSettingsGroup(activeSharedLungRoom.group, rows, rowCtx, {
            sharedTents: activeSharedLungRoom.sharedTents,
            hiddenExpertCount: this._showExpert
              ? 0
              : countHiddenExpertRows(activeSharedLungRoom.group.rows),
            onEnableExpert: () => {
              this._showExpert = true;
              this._persistViewState();
            },
          })}
        </div>
      `;
    } else if (useMasterDetail && activeGrowbox) {
      const scopeModifiedCount = scopeAllRows.filter((r) => r.is_modified).length;
      const scopeActiveLimitCount = scopeAllRows.filter((r) => isRowActiveLimit(r)).length;
      const activeNavId = this._resolveActiveGrowboxNav(
        activeGrowbox,
        sharedLungRooms,
        scopeActiveLimitCount > 0,
      );
      const unconfiguredGroups = activeGrowbox.groups.filter((g) => !g.configured);
      const railData = collectRailData(
        activeGrowbox,
        sharedLungRooms,
        scopeActiveLimitCount,
        this._forcedLimitsNav,
      );
      const railCtx = {
        railData,
        activeNavId,
        scopeModifiedCount,
        scopeActiveLimitCount,
        forceShowLimitsTab: this._forcedLimitsNav,
        unconfiguredGroups,
        t: this._t,
        onSelectNav: (navId: string) => {
          this._forcedLimitsNav = false;
          this._selectedNav = navId;
          this._resetLightsOnShiftState();
          this._persistViewState();
        },
        onSelectScope: (scopeId: string) => {
          this._forcedLimitsNav = false;
          this._selectedScope = scopeId;
          this._selectedNav = null;
          this._resetLightsOnShiftState();
          this._persistViewState();
        },
        onDeepLinkClick: this._handleDeepLinkClick,
      };
      const detail = this._renderGrowboxDetailContent(
        activeGrowbox,
        sharedLungRooms,
        activeNavId,
        rowCtx,
      );
      shownCount = detail.shownCount;
      const activeTabDomId =
        activeNavId === "limits"
          ? "sh-nav-tab-limits"
          : activeNavId === "changed"
            ? "sh-nav-tab-changed"
            : `sh-nav-tab-${activeNavId.slice(6)}`;

      const hideLimitsBanner = !isSearching && this._selectedNav === "limits";
      mainBody = html`
        ${renderMobileCategoryBar(railCtx)}
        <div class="sh-workspace" data-tier-section=${activeGrowbox.entry_id}>
          ${renderCategoryRail(railCtx)}
          <div
            id="sh-detail-panel"
            class="sh-detail"
            role="tabpanel"
            aria-labelledby=${activeTabDomId}
          >
            <div class="sh-context-bar" data-settings-context-bar="true">
              <div class="sh-context-chips">
                ${
                  scopeOptions.length < 2
                    ? html`
                        <span class="sh-context-scope">
                          <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                          <span>${activeGrowbox.name}</span>
                        </span>
                      `
                    : nothing
                }
                <span class="kc-chip is-compact is-muted">${activeGrowbox.phase_label}</span>
                <span class="kc-chip is-compact is-muted">${activeGrowbox.operating_mode_label}</span>
              </div>
              ${
                activeGrowbox.view_path?.trim()
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-secondary sh-context-nav-btn"
                      data-open-operational="growbox"
                      @click=${() => navigateToLovelacePath(activeGrowbox.view_path!.trim())}
                    >
                      <span>${this._t("open_growbox_view", { growbox: activeGrowbox.name })}</span>
                      <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                    </button>
                  `
                  : nothing
              }
            </div>
            ${
              hideLimitsBanner
                ? nothing
                : renderActiveLimitsBanner(activeLimitItems, this._t, this._handleJumpToLimit)
            }
            ${renderPortabilityDrawer(activeGrowbox, this._portability, this._t)}
            ${detail.content}
            <div class="sh-mobile-unconfigured">
              ${renderUnconfiguredGroups(unconfiguredGroups, this._t, this._handleDeepLinkClick)}
            </div>
          </div>
        </div>
      `;
    } else if (activeGrowbox) {
      // Standalone single topic-group scope (e.g. `scope: "exhaust"`).
      const configuredGroups = activeGrowbox.groups.filter((g) => g.configured);
      const unconfiguredGroups = activeGrowbox.groups.filter((g) => !g.configured);
      const renderedGroups = configuredGroups.map((grp) => {
        const rows = filterRowsByExpertVisibility(grp.rows, this._showExpert);
        shownCount += rows.length;
        return { grp, rows };
      });
      mainBody = html`
        <div class="sh-single-pane" data-tier-section=${activeGrowbox.entry_id}>
          ${renderPortabilityDrawer(activeGrowbox, this._portability, this._t)}
          ${renderedGroups.map(({ grp, rows }) =>
            renderSettingsGroup(grp, rows, rowCtx, {
              hiddenExpertCount: this._showExpert ? 0 : countHiddenExpertRows(grp.rows),
              onEnableExpert: () => {
                this._showExpert = true;
              },
            }),
          )}
          ${renderUnconfiguredGroups(unconfiguredGroups, this._t, this._handleDeepLinkClick)}
        </div>
      `;
    } else {
      mainBody = renderCardEmptyState({
        icon: "mdi:cog-outline",
        message: this._t("empty_growbox"),
      });
    }

    const renderTopLimitsBanner =
      !useMasterDetail && (isSearching || this._selectedNav !== "limits");

    return html`
      <ha-card @keydown=${this._handleCardKeydown}>
        <div class="sh-wrap">
          ${renderTopChrome({
            showHeader: this._config.show_header !== false,
            integrationUrl: data.integration_url,
            scopeOptions,
            activeScopeId,
            activeGrowbox,
            drawerOpen: Boolean(
              activeGrowbox && this._portability.openDrawerEntryId === activeGrowbox.entry_id,
            ),
            t: this._t,
            onSelectScope: (scopeId) => {
              this._forcedLimitsNav = false;
              this._selectedScope = scopeId;
              this._selectedNav = null;
              this._resetLightsOnShiftState();
              this._portability.reset();
              this._persistViewState();
            },
            onTogglePortability: (box) => void this._portability.toggleDrawer(box),
            onDeepLinkClick: this._handleDeepLinkClick,
          })}

          ${
            this._actionError
              ? renderDismissibleAlert({
                  message: this._actionError,
                  dismissLabel: this._t("dismiss"),
                  onDismiss: this._dismissActionError,
                })
              : nothing
          }

          ${renderSearchAndExpertBar({
            query: this._query,
            showExpert: this._showExpert,
            hiddenExpertCount,
            shownCount,
            totalCount: scopeAllRows.length,
            t: this._t,
            onQueryChange: (query) => {
              this._query = query;
            },
            onClearSearch: () => {
              this._query = "";
              this._focusSearchInput();
            },
            onToggleExpert: () => {
              this._showExpert = !this._showExpert;
              this._persistViewState();
            },
          })}

          ${
            renderTopLimitsBanner
              ? renderActiveLimitsBanner(activeLimitItems, this._t, this._handleJumpToLimit)
              : nothing
          }

          ${mainBody}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-settings-card", KrautControlSettingsCard);
registerCustomCard(cardMeta("kraut-control-settings-card").card);
