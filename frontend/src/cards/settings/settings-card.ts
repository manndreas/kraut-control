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
  SettingsEntityControl,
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
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  type ActiveLimitJumpItem,
  buildScopeOptions,
  clampAndRoundNumber,
  collectActiveLimitRows,
  countHiddenExpertRows,
  extractSharedLungRooms,
  filterRowsByExpertVisibility,
  findSharedLungRoomForGroup,
  formatOptionCandidateDisplay,
  growboxOwnRows,
  isAdminAccessBlocked,
  isHiddenByExpertMode,
  isRowActiveLimit,
  resolveDefaultGrowboxCategory,
  rowNeedsConfirmation,
  type SettingsCardConfig,
  type SettingsFilterMode,
  type SharedLungRoomScope,
  searchCatalogAcrossScopes,
} from "./helpers.ts";
import { SettingsPortabilityController } from "./portability_controller.ts";
import type { PendingOptionConfirm, SettingsRowRenderContext } from "./render_controls.ts";
import {
  renderActiveLimitsBanner,
  renderCategoryRail,
  renderMobileCategoryBar,
  renderSearchAndExpertBar,
  renderTopChrome,
} from "./render_navigation.ts";
import { renderPortabilityDrawer } from "./render_portability.ts";
import { renderSettingsGroup, renderUnconfiguredGroups } from "./render_sections.ts";
import { SETTINGS_CARD_STYLES } from "./styles.ts";

export type { SettingsCardConfig, SettingsFilterMode };

function findCatalogRow(
  data: SettingsCatalogPayload | null,
  rowId: string,
): SettingsRowItem | null {
  if (!data?.found) return null;
  if (data.global_group) {
    for (const row of data.global_group.rows) {
      if (row.id === rowId) return row;
    }
  }
  for (const box of data.growboxes) {
    for (const grp of box.groups) {
      for (const row of grp.rows) {
        if (row.id === rowId) return row;
      }
    }
  }
  return null;
}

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
  private readonly _portability: SettingsPortabilityController;
  private _lastLiveWatchKey = "";
  private _actionGen = 0;

  declare private _config: SettingsCardConfig;
  declare private _query: string;
  declare private _selectedScope: string | null;
  declare private _selectedNav: string | null;
  declare private _showExpert: boolean;
  declare private _busyIds: Set<string>;
  declare private _actionError: string | null;

  constructor() {
    super();
    this._config = {};
    this._query = "";
    this._selectedScope = null;
    this._selectedNav = null;
    this._showExpert = false;
    this._busyIds = new Set();
    this._actionError = null;
    this._confirm = new ConfirmActionController<PendingOptionConfirm>(this, {
      requireConnected: false,
      isBusy: (pending) => this._busyIds.has(pending.rowId),
    });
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
    this._widget = new WidgetDataController<SettingsCatalogPayload>(this, {
      subscribeType: "kraut_control/subscribe_settings_catalog",
      fallbackType: "kraut_control/settings_catalog",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload) => {
        this._lastLiveWatchKey = this._computeWatchKey();
        this._reconcilePendingConfirm();
        this._portability.reconcileWithCatalog(payload.found ? payload.growboxes : []);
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

  override disconnectedCallback(): void {
    this._actionGen += 1;
    super.disconnectedCallback();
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
      this._actionError = null;
      this._confirm.close(false);
      this._portability.reset();
      this._lastLiveWatchKey = "";
    }
    const adminBlocked = isAdminAccessBlocked(this._rawHass, null);
    this._widget.resetForConfig(targetChanged, false, {
      resync: !adminBlocked && (targetChanged || langChanged),
    });
  }

  set hass(value: HomeAssistant | undefined) {
    this._rawHass = value || null;
    if (isAdminAccessBlocked(this._rawHass, null)) {
      this._actionGen += 1;
      this._actionError = null;
      this._confirm.close(false);
      this._portability.reset();
      this._widget.setHass(null);
      this.requestUpdate();
      return;
    }
    this._widget.setHass(this._rawHass);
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
        parts.push(`${box.status_entity_id}=${hass.states[box.status_entity_id]?.state ?? ""}`);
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
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      this._setRowBusy(row.id, false);
    }
  }

  private _commitNumber = (
    row: SettingsRowItem,
    ctrl: SettingsEntityControl,
    rawValue: number,
  ): void => {
    if (!Number.isFinite(rawValue)) return;
    const clamped = clampAndRoundNumber(rawValue, ctrl.min, ctrl.max, ctrl.step);
    void this._callEntityControl(row, "number", "set_value", { value: clamped });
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
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      this._setRowBusy(params.rowId, false);
    }
  }

  private _handleCardKeydown = (ev: KeyboardEvent): void => {
    if (this._portability.handleKeydown(ev)) return;
    this._confirm.handleKeydown(ev);
  };

  private _focusSearchInput(): void {
    void this.updateComplete.then(() => {
      if (!this.isConnected) return;
      this.shadowRoot?.querySelector<HTMLInputElement>("[data-settings-search]")?.focus();
    });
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
    this._selectedScope = item.scopeId;
    this._selectedNav = `group:${item.groupKey}`;
    if (isHiddenByExpertMode(item.row)) {
      this._showExpert = true;
    }
    void this.updateComplete.then(() => {
      if (!this.isConnected) return;
      const safeKey = escapeAttrValue(item.row.key);
      const rowEl = this.shadowRoot?.querySelector<HTMLElement>(`[data-row-key="${safeKey}"]`);
      if (!rowEl) return;
      const parentDetails = rowEl.closest<HTMLDetailsElement>("details");
      if (parentDetails) parentDetails.open = true;
      rowEl.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      rowEl.querySelector<HTMLElement>("input, select, button")?.focus();
    });
  };

  private _rowRenderContext(): SettingsRowRenderContext {
    return {
      hass: this._rawHass,
      busyIds: this._busyIds,
      pendingConfirm: this._confirm.pending,
      showExpert: this._showExpert,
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
    if (this._config.show_header === false) return nothing;
    return html`
      <div class="kc-card-header sh-card-header">
        <div class="sh-header-main">
          <div class="kc-card-title">
            <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("heading")}</span>
          </div>
        </div>
        ${
          integrationUrl
            ? html`
                <div class="sh-header-actions">
                  <a
                    class="sh-link-btn"
                    href=${integrationUrl}
                    @click=${(ev: MouseEvent) => this._handleDeepLinkClick(ev, integrationUrl)}
                  >
                    <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                    <span>${this._t("open_integration_short")}</span>
                  </a>
                </div>
              `
            : nothing
        }
      </div>
    `;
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
    if (hasActiveLimits) validNav.add("limits");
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
    const rowCtx = this._rowRenderContext();

    // Compute total catalog rows & hidden-expert counts for the active scope (or full catalog during search).
    let scopeAllRows: SettingsRowItem[] = [];
    if (isSearching) {
      if (data.global_group) scopeAllRows.push(...data.global_group.rows);
      for (const box of data.growboxes) {
        scopeAllRows.push(...growboxOwnRows(box, sharedLungRooms));
      }
      for (const lr of sharedLungRooms) {
        scopeAllRows.push(...lr.group.rows);
      }
    } else if (activeScopeId === "global" && data.global_group) {
      scopeAllRows = [...data.global_group.rows];
    } else if (activeSharedLungRoom) {
      scopeAllRows = [...activeSharedLungRoom.group.rows];
    } else if (activeGrowbox) {
      scopeAllRows = growboxOwnRows(activeGrowbox, sharedLungRooms);
    }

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
            },
          })}
        </div>
      `;
    } else if (activeSharedLungRoom) {
      const rows = filterRowsByExpertVisibility(activeSharedLungRoom.group.rows, this._showExpert);
      shownCount = rows.length;
      mainBody = html`
        <div class="sh-single-pane" data-tier-section=${activeSharedLungRoom.scopeId}>
          ${renderSettingsGroup(activeSharedLungRoom.group, rows, rowCtx, {
            sharedTents: activeSharedLungRoom.sharedTents,
            hiddenExpertCount: this._showExpert
              ? 0
              : countHiddenExpertRows(activeSharedLungRoom.group.rows),
            onEnableExpert: () => {
              this._showExpert = true;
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
      const railCtx = {
        growbox: activeGrowbox,
        sharedLungRooms,
        activeNavId,
        scopeModifiedCount,
        scopeActiveLimitCount,
        unconfiguredGroups,
        t: this._t,
        onSelectNav: (navId: string) => {
          this._selectedNav = navId;
        },
        onSelectScope: (scopeId: string) => {
          this._selectedScope = scopeId;
          this._selectedNav = null;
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
            <div class="sh-context-bar">
              <div class="sh-context-title">
                <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                <span>${activeGrowbox.name}</span>
              </div>
              <div class="sh-context-chips">
                <span class="kc-chip is-compact is-muted">${activeGrowbox.phase_label}</span>
                <span class="kc-chip is-compact is-muted">${activeGrowbox.operating_mode_label}</span>
              </div>
            </div>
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

    const hideLimitsBanner = !isSearching && this._selectedNav === "limits";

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
              this._selectedScope = scopeId;
              this._selectedNav = null;
              this._portability.reset();
            },
            onTogglePortability: (box) => void this._portability.toggleDrawer(box),
            onDeepLinkClick: this._handleDeepLinkClick,
          })}

          ${
            this._actionError
              ? html`
                  <div class="kc-alert is-error" role="alert">
                    <span>${this._actionError}</span>
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      @click=${this._dismissActionError}
                    >
                      ${this._t("dismiss")}
                    </button>
                  </div>
                `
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
            },
          })}

          ${
            hideLimitsBanner
              ? nothing
              : renderActiveLimitsBanner(activeLimitItems, this._t, this._handleJumpToLimit)
          }

          ${mainBody}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-settings-card", KrautControlSettingsCard);
registerCustomCard(cardMeta("kraut-control-settings-card").card);
