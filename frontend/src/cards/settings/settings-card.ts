/**
 * Admin-only Searchable Settings Hub Card (`custom:kraut-control-settings-card`).
 *
 * Presents global settings, per-growbox topic groups, and sub-entry blocks in one
 * searchable view with inline editing for `EntityCategory.CONFIG` entities (`number`,
 * `switch`, `select`) and validated scalar `entry.options`, inline confirmation for
 * mid-run-risky or reloading edits, per-row default resets, and per-growbox scalar
 * JSON export / dry-run validated import.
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
  clampAndRoundNumber,
  filterGroupRows,
  formatOptionCandidateDisplay,
  isAdminAccessBlocked,
  rowNeedsConfirmation,
  type SettingsCardConfig,
  type SettingsFilterMode,
} from "./helpers.ts";
import { SettingsPortabilityController } from "./portability_controller.ts";
import type { PendingOptionConfirm, SettingsRowRenderContext } from "./render_controls.ts";
import { renderPortabilityDrawer } from "./render_portability.ts";
import {
  renderSettingsGroup,
  renderSettingsToolbar,
  renderUnconfiguredGroups,
} from "./render_sections.ts";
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
    _filterMode: { state: true },
    _selectedTier: { state: true },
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
  declare private _filterMode: SettingsFilterMode;
  declare private _selectedTier: string;
  declare private _busyIds: Set<string>;
  declare private _actionError: string | null;

  constructor() {
    super();
    this._config = {};
    this._query = "";
    this._filterMode = "all";
    this._selectedTier = "all";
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
      this._selectedTier = "all";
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
    let rows = data.global_group ? data.global_group.rows.length : 0;
    let groups = data.global_group ? 1 : 0;
    for (const box of data.growboxes) {
      for (const grp of box.groups) {
        if (grp.configured) {
          groups += 1;
          rows += grp.rows.length;
        }
      }
    }
    return Math.max(3, Math.min(18, Math.ceil(2 + rows * 0.45 + groups * 0.5)));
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

  private _rowRenderContext(): SettingsRowRenderContext {
    return {
      hass: this._rawHass,
      busyIds: this._busyIds,
      pendingConfirm: this._confirm.pending,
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

  private _renderHeader(integrationUrl?: string): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    return html`
      <div class="kc-card-header">
        <div class="sh-header-main">
          <div class="kc-card-title">
            <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("heading")}</span>
          </div>
          <div class="sh-header-sub">${this._t("subtitle")}</div>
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
          ${this._renderHeader()}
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

  override render(): TemplateResult {
    if (isAdminAccessBlocked(this._rawHass, this._widget.error)) {
      return this._renderAdminNotice();
    }

    if (this._widget.loading && !this._widget.data) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderHeader()}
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
            ${this._renderHeader()}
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
            ${this._renderHeader()}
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
            ${this._renderHeader(data.integration_url)}
            ${renderCardEmptyState({
              icon: "mdi:cog-outline",
              message: data.empty_message || this._t("empty_growbox"),
            })}
          </div>
        </ha-card>
      `;
    }

    // Fall back to "all" if a previously selected growbox entry was removed or unloaded.
    const activeTier =
      this._selectedTier === "all" ||
      this._selectedTier === "global" ||
      data.growboxes.some((b) => b.entry_id === this._selectedTier)
        ? this._selectedTier
        : "all";

    const showGlobal =
      Boolean(data.global_group) && (activeTier === "all" || activeTier === "global");
    const visibleBoxes: SettingsGrowboxPayload[] =
      activeTier === "global"
        ? []
        : activeTier === "all"
          ? data.growboxes
          : data.growboxes.filter((b) => b.entry_id === activeTier);

    const allScopeRows: SettingsRowItem[] = [];
    if (showGlobal && data.global_group) {
      allScopeRows.push(...data.global_group.rows);
    }
    for (const box of visibleBoxes) {
      for (const grp of box.groups) {
        allScopeRows.push(...grp.rows);
      }
    }

    const isSearching = Boolean(this._query.trim()) || this._filterMode !== "all";
    const filteredGlobalRows =
      showGlobal && data.global_group
        ? filterGroupRows(data.global_group, this._filterMode, this._query, this._t("tier_global"))
        : [];

    const filteredBoxes = visibleBoxes.map((box) => {
      const configuredGroups = box.groups
        .filter((g) => g.configured)
        .map((g) => ({
          group: g,
          rows: filterGroupRows(g, this._filterMode, this._query, box.name),
        }))
        .filter((entry) => entry.rows.length > 0);
      const unconfiguredGroups = isSearching ? [] : box.groups.filter((g) => !g.configured);
      return { box, configuredGroups, unconfiguredGroups };
    });

    let shownCount = filteredGlobalRows.length;
    for (const fb of filteredBoxes) {
      for (const cg of fb.configuredGroups) {
        shownCount += cg.rows.length;
      }
    }

    const rowCtx = this._rowRenderContext();
    const showTierBar =
      data.scope === "all" && Boolean(data.global_group) && data.growboxes.length >= 1;

    return html`
      <ha-card @keydown=${this._handleCardKeydown}>
        <div class="sh-wrap">
          ${this._renderHeader(data.integration_url)}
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
          ${renderSettingsToolbar({
            data,
            allScopeRows,
            shownCount,
            activeTier,
            query: this._query,
            filterMode: this._filterMode,
            t: this._t,
            onSelectTier: (tier) => {
              this._selectedTier = tier;
            },
            onQueryChange: (query) => {
              this._query = query;
            },
            onClearSearch: () => {
              this._query = "";
              this._focusSearchInput();
            },
            onSelectFilter: (mode) => {
              this._filterMode = mode;
            },
          })}
          <div
            id=${showTierBar ? "sh-tier-panel" : nothing}
            class="sh-tier-panel"
            role=${showTierBar ? "tabpanel" : nothing}
            aria-labelledby=${showTierBar ? `sh-tier-tab-${activeTier}` : nothing}
          >
          ${
            shownCount === 0
              ? html`
                  <div class="sh-empty-wrap" data-no-matches>
                    ${renderCardEmptyState({
                      icon: "mdi:text-box-search-outline",
                      message: this._t("no_matches"),
                    })}
                    ${
                      isSearching
                        ? html`
                            <button
                              type="button"
                              class="kc-btn-secondary"
                              data-reset-filters
                              @click=${() => {
                                this._query = "";
                                this._filterMode = "all";
                                this._focusSearchInput();
                              }}
                            >
                              <ha-icon icon="mdi:filter-remove-outline" aria-hidden="true"></ha-icon>
                              <span>${this._t("reset_filters")}</span>
                            </button>
                          `
                        : nothing
                    }
                  </div>
                `
              : html`
                  ${
                    showGlobal && data.global_group && filteredGlobalRows.length > 0
                      ? html`
                          <div class="sh-tier-section" data-tier-section="global">
                            ${renderSettingsGroup(
                              data.global_group,
                              filteredGlobalRows,
                              rowCtx,
                              isSearching ? this._t("tier_global") : undefined,
                            )}
                          </div>
                        `
                      : nothing
                  }
                  ${filteredBoxes.map(({ box, configuredGroups, unconfiguredGroups }) => {
                    if (configuredGroups.length === 0 && unconfiguredGroups.length === 0) {
                      return nothing;
                    }
                    const showBreadcrumb = isSearching && visibleBoxes.length >= 2;
                    const drawerOpen = this._portability.openDrawerEntryId === box.entry_id;
                    return html`
                      <div class="sh-tier-section" data-tier-section=${box.entry_id}>
                        <div class="sh-tier-head">
                          <div class="sh-tier-title">
                            <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                            <span>${box.name}</span>
                          </div>
                          <div class="sh-tier-right">
                            <div class="sh-tier-meta">
                              <span class="kc-chip">${box.phase_label}</span>
                              <span class="kc-chip">${box.operating_mode_label}</span>
                            </div>
                            <button
                              type="button"
                              class="sh-link-btn"
                              aria-expanded=${drawerOpen ? "true" : "false"}
                              aria-controls=${drawerOpen ? `sh-drawer-${box.entry_id}` : nothing}
                              aria-label=${
                                drawerOpen
                                  ? this._t("export_import_close_for", { growbox: box.name })
                                  : this._t("export_import_for", { growbox: box.name })
                              }
                              data-portability-toggle=${box.entry_id}
                              @click=${() => void this._portability.toggleDrawer(box)}
                            >
                              <ha-icon icon="mdi:swap-vertical" aria-hidden="true"></ha-icon>
                              <span>
                                ${drawerOpen ? this._t("export_import_close") : this._t("export_import_btn")}
                              </span>
                            </button>
                          </div>
                        </div>
                        ${renderPortabilityDrawer(box, this._portability, this._t)}
                        ${configuredGroups.map(({ group, rows }) =>
                          renderSettingsGroup(
                            group,
                            rows,
                            rowCtx,
                            showBreadcrumb ? box.name : undefined,
                          ),
                        )}
                        ${renderUnconfiguredGroups(
                          unconfiguredGroups,
                          this._t,
                          this._handleDeepLinkClick,
                        )}
                      </div>
                    `;
                  })}
                `
          }
          </div>
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-settings-card", KrautControlSettingsCard);
registerCustomCard(cardMeta("kraut-control-settings-card").card);
