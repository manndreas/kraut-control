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
import { live } from "lit/directives/live.js";

import "../../components/tooltip.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { triggerBlobDownload } from "../../export_client.ts";
import { SETTINGS_CARD_I18N, type SettingsCardI18nKey } from "../../generated/card_i18n.ts";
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
  SettingsExportPayload,
  SettingsGroupPayload,
  SettingsGrowboxPayload,
  SettingsImportResultPayload,
  SettingsOptionControl,
  SettingsRowItem,
  SettingsUpdateResultPayload,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  navigateToLovelacePath,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  buildExportFilename,
  clampAndRoundNumber,
  countSettingsRows,
  filterGroupRows,
  formatOptionCandidateDisplay,
  groupRowsBySubBlock,
  isAdminAccessBlocked,
  parseImportJson,
  readLiveNumberValue,
  readLiveSelectValue,
  readLiveSwitchState,
  rowNeedsConfirmation,
  type SettingsCardConfig,
  type SettingsFilterMode,
} from "./helpers.ts";
import { SETTINGS_CARD_STYLES } from "./styles.ts";

export type { SettingsCardConfig, SettingsFilterMode };

interface PendingOptionConfirm {
  rowId: string;
  entryId: string;
  key: string;
  label: string;
  currentDisplay: string;
  nextDisplay: string;
  nextValue: number | boolean | string;
  reset: boolean;
  midRunRisky: boolean;
  requiresReload: boolean;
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
    _pendingConfirm: { state: true },
    _openDrawerEntryId: { state: true },
    _exportData: { state: true },
    _exportBusy: { state: true },
    _importText: { state: true },
    _importParseError: { state: true },
    _importPreview: { state: true },
    _importBusy: { state: true },
    _importConfirmPending: { state: true },
  };

  static getStubConfig(): SettingsCardConfig {
    return cardMeta("kraut-control-settings-card").stubConfig() as unknown as SettingsCardConfig;
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-settings-card");
  }

  private _rawHass: HomeAssistant | null = null;
  private readonly _widget: WidgetDataController<SettingsCatalogPayload>;
  private _exportReqSeq = 0;
  private _importReqSeq = 0;
  private _lastLiveWatchKey = "";

  declare private _config: SettingsCardConfig;
  declare private _query: string;
  declare private _filterMode: SettingsFilterMode;
  declare private _selectedTier: string;
  declare private _busyIds: Set<string>;
  declare private _actionError: string | null;
  declare private _pendingConfirm: PendingOptionConfirm | null;
  declare private _openDrawerEntryId: string | null;
  declare private _exportData: SettingsExportPayload | null;
  declare private _exportBusy: boolean;
  declare private _importText: string;
  declare private _importParseError: string | null;
  declare private _importPreview: SettingsImportResultPayload | null;
  declare private _importBusy: boolean;
  declare private _importConfirmPending: boolean;

  constructor() {
    super();
    this._config = {};
    this._query = "";
    this._filterMode = "all";
    this._selectedTier = "all";
    this._busyIds = new Set();
    this._actionError = null;
    this._pendingConfirm = null;
    this._openDrawerEntryId = null;
    this._exportData = null;
    this._exportBusy = false;
    this._importText = "";
    this._importParseError = null;
    this._importPreview = null;
    this._importBusy = false;
    this._importConfirmPending = false;
    this._widget = new WidgetDataController<SettingsCatalogPayload>(this, {
      subscribeType: "kraut_control/subscribe_settings_catalog",
      fallbackType: "kraut_control/settings_catalog",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: () => {
        this._lastLiveWatchKey = this._computeWatchKey();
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

  setConfig(config: SettingsCardConfig): void {
    const prevScope = this._config?.scope;
    const prevBox = this._config?.growbox;
    this._config = { ...config };
    const targetChanged = prevScope !== this._config.scope || prevBox !== this._config.growbox;
    if (targetChanged) {
      this._selectedTier = "all";
      this._pendingConfirm = null;
      this._openDrawerEntryId = null;
      this._exportData = null;
      this._exportBusy = false;
      this._importText = "";
      this._importParseError = null;
      this._importPreview = null;
      this._importBusy = false;
      this._importConfirmPending = false;
      this._lastLiveWatchKey = "";
      this._exportReqSeq += 1;
      this._importReqSeq += 1;
    }
    const adminBlocked = isAdminAccessBlocked(this._rawHass, null);
    this._widget.resetForConfig(targetChanged, true, { resync: !adminBlocked });
  }

  set hass(value: HomeAssistant | undefined) {
    this._rawHass = value || null;
    if (isAdminAccessBlocked(this._rawHass, null)) {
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
    return cardMeta("kraut-control-settings-card").cardSize;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-settings-card").gridOptions };
  }

  private _lang(): string {
    return resolveCardLang(this._rawHass, this._config.language);
  }

  private _t(key: SettingsCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(SETTINGS_CARD_I18N, this._lang(), key, this._widget.data?.labels, params);
  }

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
    if (!hass || !ctrl) return;
    this._actionError = null;
    this._setRowBusy(row.id, true);
    try {
      await callHaService(hass, domain, service, {
        entity_id: ctrl.entity_id,
        ...serviceData,
      });
      showToast(
        isReset
          ? this._t("reset_done_toast", { label: row.label })
          : this._t("saved_toast", { label: row.label }),
      );
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      this._setRowBusy(row.id, false);
    }
  }

  private _commitNumber(row: SettingsRowItem, ctrl: SettingsEntityControl, rawValue: number): void {
    if (!Number.isFinite(rawValue)) return;
    const clamped = clampAndRoundNumber(rawValue, ctrl.min, ctrl.max, ctrl.step);
    void this._callEntityControl(row, "number", "set_value", { value: clamped });
  }

  private _resetEntityRow(row: SettingsRowItem): void {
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
  }

  private _requestOptionChange(
    row: SettingsRowItem,
    ctrl: SettingsOptionControl,
    nextValue: number | boolean | string,
    reset = false,
  ): void {
    const entryId = row.entry_id || (ctrl.scope === "global" ? "global" : "");
    if (rowNeedsConfirmation(row)) {
      const isDe = this._lang().startsWith("de");
      const nextDisplay = reset
        ? row.default_display ||
          formatOptionCandidateDisplay(
            ctrl,
            ctrl.default_value,
            isDe ? "An" : "On",
            isDe ? "Aus" : "Off",
          )
        : formatOptionCandidateDisplay(ctrl, nextValue, isDe ? "An" : "On", isDe ? "Aus" : "Off");
      this._pendingConfirm = {
        rowId: row.id,
        entryId,
        key: row.key,
        label: row.label,
        currentDisplay: row.value_display,
        nextDisplay,
        nextValue,
        reset,
        midRunRisky: ctrl.mid_run_risky,
        requiresReload: row.requires_reload,
      };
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
  }

  private async _applyOptionUpdate(params: {
    rowId: string;
    entryId: string;
    key: string;
    label: string;
    value: number | boolean | string;
    reset: boolean;
  }): Promise<void> {
    const hass = this._rawHass;
    if (!hass) return;
    this._actionError = null;
    this._pendingConfirm = null;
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
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      this._setRowBusy(params.rowId, false);
    }
  }

  private async _togglePortabilityDrawer(box: SettingsGrowboxPayload): Promise<void> {
    this._exportReqSeq += 1;
    this._importReqSeq += 1;
    this._exportBusy = false;
    this._importBusy = false;
    this._importConfirmPending = false;
    if (this._openDrawerEntryId === box.entry_id) {
      this._openDrawerEntryId = null;
      this._exportData = null;
      this._importPreview = null;
      this._importParseError = null;
      return;
    }
    this._openDrawerEntryId = box.entry_id;
    this._exportData = null;
    this._importText = "";
    this._importPreview = null;
    this._importParseError = null;
    await this._loadExportData(box.entry_id);
  }

  private async _loadExportData(entryId: string): Promise<void> {
    const hass = this._rawHass;
    if (!hass) return;
    const seq = ++this._exportReqSeq;
    this._exportBusy = true;
    this._actionError = null;
    try {
      const data = await hass.callWS<SettingsExportPayload>({
        type: "kraut_control/export_settings",
        entry_id: entryId,
      });
      if (!this.isConnected || this._openDrawerEntryId !== entryId || seq !== this._exportReqSeq) {
        return;
      }
      this._exportData = data;
    } catch (err) {
      if (!this.isConnected || this._openDrawerEntryId !== entryId || seq !== this._exportReqSeq) {
        return;
      }
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      if (seq === this._exportReqSeq) {
        this._exportBusy = false;
      }
    }
  }

  private _downloadExportJson(box: SettingsGrowboxPayload): void {
    const data = this._exportData;
    if (!data) return;
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    triggerBlobDownload(blob, buildExportFilename(box.name));
    if (this.isConnected) {
      showToast(this._t("export_downloaded_toast", { growbox: box.name }));
    }
  }

  private async _copyExportJson(): Promise<void> {
    const data = this._exportData;
    if (!data) return;
    const json = JSON.stringify(data, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      if (this.isConnected) {
        showToast(this._t("export_copied_toast"));
      }
    } catch (err) {
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err)}`;
    }
  }

  private async _handleImportFileChange(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    this._importText = await file.text();
    this._importParseError = null;
    this._importPreview = null;
    this._importConfirmPending = false;
    this._importReqSeq += 1;
    input.value = "";
  }

  private _requestImportApply(entryId: string, preview: SettingsImportResultPayload): void {
    if (preview.has_mid_run_risky || preview.requires_reload) {
      this._importConfirmPending = true;
      return;
    }
    void this._runImport(entryId, false);
  }

  private async _runImport(entryId: string, dryRun: boolean): Promise<void> {
    const hass = this._rawHass;
    if (!hass) return;
    const submittedText = this._importText;
    const parsed = parseImportJson(submittedText);
    if (!parsed.ok) {
      this._importParseError = `${this._t("import_invalid_json")} ${parsed.error}`;
      this._importPreview = null;
      this._importConfirmPending = false;
      return;
    }
    const seq = ++this._importReqSeq;
    this._importParseError = null;
    this._importConfirmPending = false;
    this._importBusy = true;
    this._actionError = null;
    try {
      const res = await hass.callWS<SettingsImportResultPayload>({
        type: "kraut_control/import_settings",
        entry_id: entryId,
        settings: parsed.data,
        dry_run: dryRun,
        language: this._lang(),
      });
      if (
        !this.isConnected ||
        this._openDrawerEntryId !== entryId ||
        seq !== this._importReqSeq ||
        submittedText !== this._importText
      ) {
        return;
      }
      this._importPreview = res;
      if (!dryRun && res.ok) {
        showToast(
          res.requires_reload
            ? this._t("import_done_reload_toast", { count: res.applied_count })
            : this._t("import_done_toast", { count: res.applied_count }),
        );
        this._importText = "";
        this._importPreview = null;
        this._importConfirmPending = false;
        void this._loadExportData(entryId);
        if (!this._widget.isSubscribed) {
          void this._widget.refresh();
        }
      }
    } catch (err) {
      if (
        !this.isConnected ||
        this._openDrawerEntryId !== entryId ||
        seq !== this._importReqSeq ||
        submittedText !== this._importText
      ) {
        return;
      }
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      if (seq === this._importReqSeq) {
        this._importBusy = false;
      }
    }
  }

  private _handleDeepLinkClick(ev: MouseEvent, path: string): void {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) {
      return;
    }
    ev.preventDefault();
    navigateToLovelacePath(path);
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

  private _renderResetButton(
    row: SettingsRowItem,
    onClick: () => void,
  ): TemplateResult | typeof nothing {
    if (!row.can_reset) return nothing;
    const busy = this._busyIds.has(row.id);
    return html`
      <button
        type="button"
        class="sh-icon-btn"
        aria-label=${this._t("reset_to_default", { label: row.label })}
        title=${this._t("reset_to_default", { label: row.label })}
        ?disabled=${busy}
        data-reset-row=${row.key}
        @click=${onClick}
      >
        <ha-icon icon="mdi:restore" aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  private _renderInlineControl(row: SettingsRowItem, ctrl: SettingsEntityControl): TemplateResult {
    const busy = this._busyIds.has(row.id);
    if (ctrl.disabled_in_registry) {
      return html`
        <div class="sh-value-stack">
          <span class="sh-value-text">${row.value_display}</span>
          ${
            row.is_modified && row.default_display
              ? html`<span class="sh-default-text">${this._t("default_prefix", { value: row.default_display })}</span>`
              : nothing
          }
        </div>
        <button
          type="button"
          class="sh-link-btn"
          data-open-entity=${ctrl.entity_id}
          @click=${() => dispatchMoreInfo(this, ctrl.entity_id)}
        >
          <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
          <span>${this._t("disabled_entity_cta")}</span>
        </button>
      `;
    }

    if (ctrl.domain === "switch") {
      const isOn = readLiveSwitchState(this._rawHass, ctrl, row.value_display);
      return html`
        <button
          type="button"
          role="switch"
          class="sh-switch-btn ${isOn ? "is-on" : ""}"
          aria-checked=${isOn ? "true" : "false"}
          aria-label=${this._t("toggle_label", { label: row.label })}
          ?disabled=${busy}
          data-inline-switch=${ctrl.entity_id}
          @click=${() =>
            void this._callEntityControl(row, "switch", isOn ? "turn_off" : "turn_on", {})}
        >
          <span class="sh-switch-thumb" aria-hidden="true"></span>
        </button>
        ${this._renderResetButton(row, () => this._resetEntityRow(row))}
        <button
          type="button"
          class="sh-icon-btn"
          aria-label=${this._t("open_entity_details")}
          title=${this._t("open_entity_details")}
          data-more-info=${ctrl.entity_id}
          @click=${() => dispatchMoreInfo(this, ctrl.entity_id)}
        >
          <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
        </button>
      `;
    }

    if (ctrl.domain === "select") {
      const currentVal = readLiveSelectValue(this._rawHass, ctrl, row.value_display);
      const options = ctrl.options ?? [];
      return html`
        <select
          class="kc-select sh-select"
          aria-label=${this._t("select_label", { label: row.label })}
          ?disabled=${busy}
          data-inline-select=${ctrl.entity_id}
          .value=${live(currentVal)}
          @change=${(ev: Event) => {
            const val = (ev.target as HTMLSelectElement).value;
            void this._callEntityControl(row, "select", "select_option", { option: val });
          }}
        >
          ${options.map(
            (opt) => html`
              <option value=${opt.value} ?selected=${opt.value === currentVal}>${opt.label}</option>
            `,
          )}
        </select>
        ${this._renderResetButton(row, () => this._resetEntityRow(row))}
        <button
          type="button"
          class="sh-icon-btn"
          aria-label=${this._t("open_entity_details")}
          title=${this._t("open_entity_details")}
          data-more-info=${ctrl.entity_id}
          @click=${() => dispatchMoreInfo(this, ctrl.entity_id)}
        >
          <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
        </button>
      `;
    }

    // Inline numeric stepper + direct entry for `number.*` CONFIG entities
    const currentNum = readLiveNumberValue(this._rawHass, ctrl, row.value_display);
    const step = typeof ctrl.step === "number" && ctrl.step > 0 ? ctrl.step : 1;
    const minVal = typeof ctrl.min === "number" ? ctrl.min : undefined;
    const maxVal = typeof ctrl.max === "number" ? ctrl.max : undefined;
    const atMin = currentNum !== null && minVal !== undefined && currentNum <= minVal;
    const atMax = currentNum !== null && maxVal !== undefined && currentNum >= maxVal;

    return html`
      <div class="sh-num-ctrl">
        <button
          type="button"
          class="sh-step-btn"
          aria-label=${this._t("decrease_value", { label: row.label })}
          ?disabled=${busy || currentNum === null || atMin}
          data-step-dec=${ctrl.entity_id}
          @click=${() => {
            if (currentNum !== null) {
              this._commitNumber(row, ctrl, currentNum - step);
            }
          }}
        >
          −
        </button>
        <input
          type="number"
          class="kc-input sh-num-input"
          aria-label=${row.label}
          min=${minVal ?? nothing}
          max=${maxVal ?? nothing}
          step=${step}
          ?disabled=${busy}
          data-inline-number=${ctrl.entity_id}
          .value=${live(currentNum !== null ? String(currentNum) : "")}
          @change=${(ev: Event) => {
            const parsed = Number((ev.target as HTMLInputElement).value);
            if (Number.isFinite(parsed)) {
              this._commitNumber(row, ctrl, parsed);
            }
          }}
        />
        <button
          type="button"
          class="sh-step-btn"
          aria-label=${this._t("increase_value", { label: row.label })}
          ?disabled=${busy || currentNum === null || atMax}
          data-step-inc=${ctrl.entity_id}
          @click=${() => {
            if (currentNum !== null) {
              this._commitNumber(row, ctrl, currentNum + step);
            }
          }}
        >
          +
        </button>
        ${ctrl.unit ? html`<span class="sh-unit-label">${ctrl.unit}</span>` : nothing}
      </div>
      ${this._renderResetButton(row, () => this._resetEntityRow(row))}
      <button
        type="button"
        class="sh-icon-btn"
        aria-label=${this._t("open_entity_details")}
        title=${this._t("open_entity_details")}
        data-more-info=${ctrl.entity_id}
        @click=${() => dispatchMoreInfo(this, ctrl.entity_id)}
      >
        <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  private _renderOptionControl(row: SettingsRowItem, ctrl: SettingsOptionControl): TemplateResult {
    const busy = this._busyIds.has(row.id);
    // Keep candidate value visible while inline confirm is open; live() snaps DOM back on Cancel.
    const pendingEdit =
      this._pendingConfirm && this._pendingConfirm.rowId === row.id && !this._pendingConfirm.reset
        ? this._pendingConfirm
        : null;
    const resetBtn = this._renderResetButton(row, () =>
      this._requestOptionChange(row, ctrl, ctrl.default_value, true),
    );

    if (ctrl.value_type === "bool") {
      const isOn = Boolean(ctrl.raw_value);
      return html`
        <button
          type="button"
          role="switch"
          class="sh-switch-btn ${isOn ? "is-on" : ""}"
          aria-checked=${isOn ? "true" : "false"}
          aria-label=${this._t("toggle_label", { label: row.label })}
          ?disabled=${busy}
          data-option-switch=${row.key}
          @click=${() => this._requestOptionChange(row, ctrl, !isOn, false)}
        >
          <span class="sh-switch-thumb" aria-hidden="true"></span>
        </button>
        ${resetBtn}
      `;
    }

    if (ctrl.value_type === "select") {
      const currentVal = String(ctrl.raw_value);
      const displayVal = pendingEdit ? String(pendingEdit.nextValue) : currentVal;
      const options = ctrl.options ?? [];
      return html`
        <select
          class="kc-select sh-select"
          aria-label=${this._t("select_label", { label: row.label })}
          ?disabled=${busy}
          data-option-select=${row.key}
          .value=${live(displayVal)}
          @change=${(ev: Event) => {
            const val = (ev.target as HTMLSelectElement).value;
            this._requestOptionChange(row, ctrl, val, false);
          }}
        >
          ${options.map(
            (opt) => html`
              <option value=${opt.value} ?selected=${opt.value === displayVal}>${opt.label}</option>
            `,
          )}
        </select>
        ${resetBtn}
      `;
    }

    if (ctrl.value_type === "time") {
      const timeVal = String(ctrl.raw_value).slice(0, 5);
      const displayTime = pendingEdit ? String(pendingEdit.nextValue).slice(0, 5) : timeVal;
      return html`
        <input
          type="time"
          class="kc-input sh-time-input"
          aria-label=${this._t("time_label", { label: row.label })}
          ?disabled=${busy}
          data-option-time=${row.key}
          .value=${live(displayTime)}
          @change=${(ev: Event) => {
            const nextVal = (ev.target as HTMLInputElement).value;
            if (nextVal) {
              this._requestOptionChange(row, ctrl, nextVal, false);
            }
          }}
        />
        ${resetBtn}
      `;
    }

    // Numeric (`number` / `int`) inline option control
    const currentNum = Number(ctrl.raw_value);
    const validNum = Number.isFinite(currentNum);
    const displayNum = pendingEdit ? Number(pendingEdit.nextValue) : currentNum;
    const validDisplayNum = Number.isFinite(displayNum);
    const step = typeof ctrl.step === "number" && ctrl.step > 0 ? ctrl.step : 1;
    const minVal = typeof ctrl.min === "number" ? ctrl.min : undefined;
    const maxVal = typeof ctrl.max === "number" ? ctrl.max : undefined;
    const atMin = validNum && minVal !== undefined && currentNum <= minVal;
    const atMax = validNum && maxVal !== undefined && currentNum >= maxVal;

    return html`
      <div class="sh-num-ctrl">
        <button
          type="button"
          class="sh-step-btn"
          aria-label=${this._t("decrease_value", { label: row.label })}
          ?disabled=${busy || !validNum || atMin}
          data-option-dec=${row.key}
          @click=${() => {
            if (validNum) {
              const clamped = clampAndRoundNumber(currentNum - step, minVal, maxVal, step);
              this._requestOptionChange(row, ctrl, clamped, false);
            }
          }}
        >
          −
        </button>
        <input
          type="number"
          class="kc-input sh-num-input"
          aria-label=${row.label}
          min=${minVal ?? nothing}
          max=${maxVal ?? nothing}
          step=${step}
          ?disabled=${busy}
          data-option-number=${row.key}
          .value=${live(validDisplayNum ? String(displayNum) : "")}
          @change=${(ev: Event) => {
            const parsed = Number((ev.target as HTMLInputElement).value);
            if (Number.isFinite(parsed)) {
              const clamped = clampAndRoundNumber(parsed, minVal, maxVal, step);
              this._requestOptionChange(row, ctrl, clamped, false);
            }
          }}
        />
        <button
          type="button"
          class="sh-step-btn"
          aria-label=${this._t("increase_value", { label: row.label })}
          ?disabled=${busy || !validNum || atMax}
          data-option-inc=${row.key}
          @click=${() => {
            if (validNum) {
              const clamped = clampAndRoundNumber(currentNum + step, minVal, maxVal, step);
              this._requestOptionChange(row, ctrl, clamped, false);
            }
          }}
        >
          +
        </button>
        ${ctrl.unit ? html`<span class="sh-unit-label">${ctrl.unit}</span>` : nothing}
      </div>
      ${resetBtn}
    `;
  }

  private _renderConfirmBar(pending: PendingOptionConfirm): TemplateResult {
    const title = pending.reset
      ? this._t("confirm_reset_title", { label: pending.label, next: pending.nextDisplay })
      : this._t("confirm_change_title", {
          label: pending.label,
          current: pending.currentDisplay,
          next: pending.nextDisplay,
        });
    return html`
      <div class="sh-confirm-bar" role="status" data-confirm-bar=${pending.key}>
        <div class="sh-confirm-text">
          <span class="sh-confirm-title">${title}</span>
          ${
            pending.midRunRisky
              ? html`<span class="sh-confirm-note">${this._t("confirm_mid_run_note")}</span>`
              : nothing
          }
          ${
            pending.requiresReload
              ? html`<span class="sh-confirm-note">${this._t("confirm_reload_note")}</span>`
              : nothing
          }
        </div>
        <div class="sh-confirm-actions">
          <button
            type="button"
            class="kc-btn-tonal"
            data-confirm-apply
            @click=${() =>
              void this._applyOptionUpdate({
                rowId: pending.rowId,
                entryId: pending.entryId,
                key: pending.key,
                label: pending.label,
                value: pending.nextValue,
                reset: pending.reset,
              })}
          >
            ${this._t("confirm_apply")}
          </button>
          <button
            type="button"
            class="kc-btn-secondary"
            data-confirm-cancel
            @click=${() => {
              this._pendingConfirm = null;
            }}
          >
            ${this._t("confirm_cancel")}
          </button>
        </div>
      </div>
    `;
  }

  private _renderRow(row: SettingsRowItem): TemplateResult {
    const hintIcon =
      row.effective_tone === "warn"
        ? "mdi:alert-outline"
        : row.effective_tone === "ok"
          ? "mdi:check-circle-outline"
          : "mdi:information-outline";
    const pendingForRow =
      this._pendingConfirm && this._pendingConfirm.rowId === row.id ? this._pendingConfirm : null;

    return html`
      <div class="sh-row ${row.is_modified ? "is-modified" : ""}" data-row-key=${row.key}>
        <div class="sh-row-info">
          <div class="sh-row-label-line">
            <span class="sh-row-label">${row.label}</span>
            <kc-tooltip label=${row.label} text=${row.description}></kc-tooltip>
            <span class="sh-badge src-${row.source}">${row.source_label}</span>
            ${
              row.is_modified
                ? html`<span class="sh-badge is-modified" data-modified-badge>${this._t("badge_modified")}</span>`
                : nothing
            }
            ${
              row.is_expert
                ? html`<span class="sh-badge is-expert" data-expert-badge>${this._t("badge_expert")}</span>`
                : nothing
            }
            ${
              row.option_control?.mid_run_risky
                ? html`<span class="sh-badge is-mid-run">${this._t("badge_mid_run")}</span>`
                : nothing
            }
            ${
              row.requires_reload
                ? html`<span class="sh-badge is-reload">${this._t("badge_reload")}</span>`
                : nothing
            }
          </div>
          <div class="sh-row-meta">
            <span class="sh-menu-path">${row.menu_path}</span>
          </div>
          ${
            row.effective_hint
              ? html`
                <div class="sh-hint is-${row.effective_tone || "info"}" data-effective-hint>
                  <ha-icon icon=${hintIcon} aria-hidden="true"></ha-icon>
                  <span>${row.effective_hint}</span>
                </div>
              `
              : nothing
          }
        </div>
        <div class="sh-row-control">
          ${
            row.entity_control
              ? this._renderInlineControl(row, row.entity_control)
              : row.option_control
                ? this._renderOptionControl(row, row.option_control)
                : html`
                  <div class="sh-value-stack">
                    <span class="sh-value-text">${row.value_display}</span>
                    ${
                      row.is_modified && row.default_display
                        ? html`<span class="sh-default-text">${this._t("default_prefix", { value: row.default_display })}</span>`
                        : nothing
                    }
                  </div>
                  <a
                    class="sh-link-btn"
                    href=${row.deep_link}
                    data-deep-link=${row.key}
                    @click=${(ev: MouseEvent) => this._handleDeepLinkClick(ev, row.deep_link)}
                  >
                    <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                    <span>${this._t("open_integration_short")}</span>
                  </a>
                `
          }
        </div>
        ${pendingForRow ? this._renderConfirmBar(pendingForRow) : nothing}
      </div>
    `;
  }

  private _renderPortabilityDrawer(box: SettingsGrowboxPayload): TemplateResult | typeof nothing {
    if (this._openDrawerEntryId !== box.entry_id) return nothing;
    const exp = this._exportData;
    const preview = this._importPreview;
    const invalidEntries = preview ? Object.entries(preview.invalid_keys) : [];
    const changeCount = preview ? preview.changes.length : 0;

    return html`
      <div class="sh-drawer" data-portability-drawer=${box.entry_id}>
        <div class="sh-drawer-block">
          <div class="sh-drawer-title">
            <ha-icon icon="mdi:export" aria-hidden="true"></ha-icon>
            <span>${this._t("export_heading")}</span>
          </div>
          <div class="sh-drawer-hint">${this._t("export_hint")}</div>
          <div class="sh-drawer-actions">
            <button
              type="button"
              class="kc-btn-secondary"
              data-export-download
              ?disabled=${this._exportBusy || !exp}
              @click=${() => this._downloadExportJson(box)}
            >
              <ha-icon icon="mdi:download" aria-hidden="true"></ha-icon>
              <span>${this._t("export_download")}</span>
            </button>
            <button
              type="button"
              class="kc-btn-secondary"
              data-export-copy
              ?disabled=${this._exportBusy || !exp}
              @click=${() => void this._copyExportJson()}
            >
              <ha-icon icon="mdi:content-copy" aria-hidden="true"></ha-icon>
              <span>${this._t("export_copy")}</span>
            </button>
            ${
              exp
                ? html`
                  <span class="kc-chip" data-export-summary>
                    ${
                      exp.diff_count > 0
                        ? this._t("export_diff_summary", { count: exp.diff_count })
                        : this._t("export_no_diffs")
                    }
                  </span>
                `
                : nothing
            }
          </div>
        </div>

        <div class="sh-drawer-block">
          <div class="sh-drawer-title">
            <ha-icon icon="mdi:import" aria-hidden="true"></ha-icon>
            <span>${this._t("import_heading")}</span>
          </div>
          <div class="sh-drawer-hint">${this._t("import_hint")}</div>
          <textarea
            class="kc-input sh-import-textarea"
            aria-label=${this._t("import_heading")}
            placeholder=${this._t("import_placeholder")}
            data-import-textarea
            .value=${this._importText}
            @input=${(ev: Event) => {
              this._importText = (ev.target as HTMLTextAreaElement).value;
              this._importParseError = null;
              this._importPreview = null;
              this._importConfirmPending = false;
              this._importReqSeq += 1;
            }}
          ></textarea>
          <div class="sh-drawer-actions">
            <label class="kc-btn-secondary sh-file-label">
              <ha-icon icon="mdi:file-upload-outline" aria-hidden="true"></ha-icon>
              <span>${this._t("import_load_file")}</span>
              <input
                type="file"
                accept=".json,application/json"
                class="sh-file-input"
                data-import-file
                @change=${(ev: Event) => void this._handleImportFileChange(ev)}
              />
            </label>
            <button
              type="button"
              class="kc-btn-secondary"
              data-import-preview-btn
              ?disabled=${this._importBusy || !this._importText.trim()}
              @click=${() => void this._runImport(box.entry_id, true)}
            >
              ${this._t("import_preview_btn")}
            </button>
            ${
              preview?.ok && changeCount > 0 && !this._importConfirmPending
                ? html`
                  <button
                    type="button"
                    class="kc-btn-tonal"
                    data-import-apply-btn
                    ?disabled=${this._importBusy}
                    @click=${() => this._requestImportApply(box.entry_id, preview)}
                  >
                    ${
                      changeCount === 1
                        ? this._t("import_apply_one_btn")
                        : this._t("import_apply_btn", { count: changeCount })
                    }
                  </button>
                `
                : nothing
            }
          </div>

          ${
            this._importConfirmPending && preview?.ok && changeCount > 0
              ? html`
                <div class="kc-confirm-bar is-warn" role="status" data-import-confirm-bar>
                  <div class="sh-confirm-text">
                    <span class="sh-confirm-title">
                      ${
                        changeCount === 1
                          ? this._t("import_confirm_risky_one_title")
                          : this._t("import_confirm_risky_title", { count: changeCount })
                      }
                    </span>
                    ${
                      preview.has_mid_run_risky
                        ? html`<span class="sh-confirm-note">${this._t("confirm_mid_run_note")}</span>`
                        : nothing
                    }
                    ${
                      preview.requires_reload
                        ? html`<span class="sh-confirm-note">${this._t("confirm_reload_note")}</span>`
                        : nothing
                    }
                  </div>
                  <div class="kc-confirm-actions">
                    <button
                      type="button"
                      class="kc-btn-tonal"
                      data-import-confirm-apply
                      ?disabled=${this._importBusy}
                      @click=${() => void this._runImport(box.entry_id, false)}
                    >
                      ${this._t("confirm_apply")}
                    </button>
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      data-import-confirm-cancel
                      ?disabled=${this._importBusy}
                      @click=${() => {
                        this._importConfirmPending = false;
                      }}
                    >
                      ${this._t("confirm_cancel")}
                    </button>
                  </div>
                </div>
              `
              : nothing
          }

          ${
            this._importParseError
              ? html`
                <div class="kc-alert is-error" role="alert" data-import-error>
                  <span>${this._importParseError}</span>
                </div>
              `
              : nothing
          }

          ${
            preview
              ? html`
                ${
                  invalidEntries.length > 0
                    ? html`
                      <div class="kc-alert is-error" role="alert" data-import-invalid>
                        <div>
                          <div>${this._t("import_invalid_note")}</div>
                          <ul class="sh-invalid-list">
                            ${invalidEntries.map(
                              ([k, code]) => html`<li><code>${k}</code>: ${code}</li>`,
                            )}
                          </ul>
                        </div>
                      </div>
                    `
                    : !preview.ok
                      ? html`
                        <div class="kc-alert is-error" role="alert" data-import-failed>
                          <span>${this._t("import_failed_note")}</span>
                        </div>
                      `
                      : nothing
                }
                ${
                  preview.skipped_keys.length > 0
                    ? html`
                      <div class="sh-hint is-info" data-import-skipped>
                        <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                        <span>
                          ${this._t("import_skipped_note", {
                            keys: preview.skipped_keys.join(", "),
                          })}
                        </span>
                      </div>
                    `
                    : nothing
                }
                ${
                  preview.ok && changeCount === 0 && invalidEntries.length === 0
                    ? html`
                      <div class="sh-hint is-ok" data-import-no-changes>
                        <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                        <span>${this._t("import_no_changes")}</span>
                      </div>
                    `
                    : nothing
                }
                ${
                  changeCount > 0
                    ? html`
                      <div class="sh-diff-table-wrap" data-import-diff-table>
                        <table class="sh-diff-table">
                          <thead>
                            <tr>
                              <th>${this._t("import_col_setting")}</th>
                              <th>${this._t("import_col_current")}</th>
                              <th>${this._t("import_col_next")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            ${preview.changes.map(
                              (ch) => html`
                                <tr data-diff-key=${ch.key}>
                                  <td>
                                    <span>${ch.label}</span>
                                    <span class="sh-diff-badges">
                                      ${
                                        ch.mid_run_risky
                                          ? html`<span class="sh-badge is-mid-run">${this._t("badge_mid_run")}</span>`
                                          : nothing
                                      }
                                      ${
                                        ch.requires_reload
                                          ? html`<span class="sh-badge is-reload">${this._t("badge_reload")}</span>`
                                          : nothing
                                      }
                                    </span>
                                  </td>
                                  <td>${ch.current_display}</td>
                                  <td class="sh-diff-next">${ch.next_display}</td>
                                </tr>
                              `,
                            )}
                          </tbody>
                        </table>
                      </div>
                    `
                    : nothing
                }
              `
              : nothing
          }
        </div>
      </div>
    `;
  }

  private _renderGroup(
    group: SettingsGroupPayload,
    rows: readonly SettingsRowItem[],
    breadcrumb?: string,
  ): TemplateResult {
    const blocks = groupRowsBySubBlock(rows);
    return html`
      <section class="sh-group" data-group-key=${group.key}>
        <div class="sh-group-head">
          <div class="sh-group-title-wrap">
            <ha-icon icon=${group.icon} aria-hidden="true"></ha-icon>
            <div>
              ${breadcrumb ? html`<div class="sh-group-breadcrumb">${breadcrumb}</div>` : nothing}
              <div class="sh-group-title">${group.title}</div>
            </div>
          </div>
        </div>
        <div class="kc-divider-list">
          ${blocks.map(
            (blk) => html`
              ${
                blk.label
                  ? html`
                    <div class="sh-subblock-head" data-subblock=${blk.id || ""}>
                      <ha-icon icon="mdi:puzzle-outline" aria-hidden="true"></ha-icon>
                      <span>${blk.label}</span>
                    </div>
                  `
                  : nothing
              }
              ${blk.rows.map((row) => this._renderRow(row))}
            `,
          )}
        </div>
      </section>
    `;
  }

  private _renderUnconfiguredGroups(
    groups: readonly SettingsGroupPayload[],
  ): TemplateResult | typeof nothing {
    if (groups.length === 0) return nothing;
    return html`
      <details class="sh-unconfigured" data-unconfigured-modules>
        <summary class="sh-unconfigured-summary">
          <span class="sh-unconfigured-head">
            <ha-icon icon="mdi:plus-circle-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("unconfigured_heading", { count: groups.length })}</span>
          </span>
          <ha-icon class="sh-unconfigured-chevron" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
        </summary>
        <ul class="sh-unconfigured-list">
          ${groups.map(
            (grp) => html`
              <li class="sh-unconfigured-item" data-unconfigured-group=${grp.key}>
                <div class="sh-unconfigured-info">
                  <span class="sh-unconfigured-title">
                    <ha-icon icon=${grp.icon} aria-hidden="true"></ha-icon>
                    <span>${grp.title}</span>
                  </span>
                  ${grp.add_hint ? html`<span class="sh-unconfigured-hint">${grp.add_hint}</span>` : nothing}
                </div>
                <a
                  class="sh-link-btn"
                  href=${grp.deep_link}
                  @click=${(ev: MouseEvent) => this._handleDeepLinkClick(ev, grp.deep_link)}
                >
                  <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                  <span>${this._t("add_in_integration")}</span>
                </a>
              </li>
            `,
          )}
        </ul>
      </details>
    `;
  }

  private _renderToolbar(
    data: SettingsCatalogPayload,
    allScopeRows: readonly SettingsRowItem[],
    shownCount: number,
    activeTier: string,
  ): TemplateResult {
    const counts = countSettingsRows(allScopeRows);
    const hasQuery = this._query.length > 0;
    const showTierBar =
      data.scope === "all" && Boolean(data.global_group) && data.growboxes.length >= 1;

    return html`
      <div class="sh-toolbar">
        ${
          showTierBar
            ? html`
              <div class="sh-tier-bar" role="tablist" aria-label=${this._t("growbox_switcher_label")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected=${activeTier === "all" ? "true" : "false"}
                  class="sh-tier-btn ${activeTier === "all" ? "is-active" : ""}"
                  data-tier-tab="all"
                  @click=${() => {
                    this._selectedTier = "all";
                  }}
                >
                  <ha-icon icon="mdi:view-grid-outline" aria-hidden="true"></ha-icon>
                  <span class="sh-tier-name">${this._t("scope_all")}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected=${activeTier === "global" ? "true" : "false"}
                  class="sh-tier-btn ${activeTier === "global" ? "is-active" : ""}"
                  data-tier-tab="global"
                  @click=${() => {
                    this._selectedTier = "global";
                  }}
                >
                  <ha-icon icon="mdi:earth" aria-hidden="true"></ha-icon>
                  <span class="sh-tier-name">${this._t("scope_global")}</span>
                </button>
                ${data.growboxes.map(
                  (box) => html`
                    <button
                      type="button"
                      role="tab"
                      aria-selected=${activeTier === box.entry_id ? "true" : "false"}
                      class="sh-tier-btn ${activeTier === box.entry_id ? "is-active" : ""}"
                      data-tier-tab=${box.entry_id}
                      @click=${() => {
                        this._selectedTier = box.entry_id;
                      }}
                    >
                      <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                      <span class="sh-tier-name">${box.name}</span>
                      ${
                        box.modified_count > 0
                          ? html`<span class="sh-tier-count">${box.modified_count}</span>`
                          : nothing
                      }
                    </button>
                  `,
                )}
              </div>
            `
            : nothing
        }

        <div class="sh-search-row">
          <div class="sh-search-wrap">
            <ha-icon class="sh-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
            <input
              type="search"
              class="kc-input sh-search-input ${hasQuery ? "has-clear" : ""}"
              placeholder=${this._t("search_placeholder")}
              aria-label=${this._t("search_placeholder")}
              data-settings-search
              .value=${this._query}
              @input=${(ev: Event) => {
                this._query = (ev.target as HTMLInputElement).value;
              }}
            />
            ${
              hasQuery
                ? html`
                  <button
                    type="button"
                    class="sh-search-clear"
                    data-search-clear
                    aria-label=${this._t("search_clear")}
                    title=${this._t("search_clear")}
                    @click=${() => {
                      this._query = "";
                    }}
                  >
                    <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  </button>
                `
                : nothing
            }
          </div>
          <span class="sh-count-pill" data-match-count>
            ${this._t("search_results", { shown: shownCount, total: counts.total })}
          </span>
        </div>

        <div class="sh-filter-bar">
          ${(
            [
              ["all", this._t("filter_all")],
              ["modified", this._t("filter_modified", { count: counts.modified })],
              ["live", this._t("filter_live", { count: counts.live })],
              ["expert", this._t("filter_expert", { count: counts.expert })],
            ] as const
          ).map(
            ([mode, label]) => html`
              <button
                type="button"
                class="sh-filter-chip ${this._filterMode === mode ? "is-active" : ""}"
                data-filter-chip=${mode}
                aria-pressed=${this._filterMode === mode ? "true" : "false"}
                @click=${() => {
                  this._filterMode = mode;
                }}
              >
                ${label}
              </button>
            `,
          )}
        </div>
      </div>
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
            <div class="sh-skel-rows" aria-busy="true" aria-label=${this._t("loading")}>
              <div class="kc-skel-box sh-skel-h-lg"></div>
              <div class="kc-skel-box sh-skel-h-md"></div>
              <div class="kc-skel-box sh-skel-h-sm"></div>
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
            <div class="kc-error-box" role="alert">
              <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
              <div class="kc-error-msg">${this._t("load_error")} ${this._widget.error}</div>
              <button type="button" class="kc-retry-btn" @click=${this._widget.retry}>
                ${this._t("retry")}
              </button>
            </div>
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
            <div class="kc-empty-state">${this._t("waiting")}</div>
          </div>
        </ha-card>
      `;
    }

    if (!data.found) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderHeader(data.integration_url)}
            <div class="kc-empty-state">
              <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
              <span>${data.empty_message || this._t("empty_growbox")}</span>
            </div>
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

    return html`
      <ha-card>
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
                    @click=${() => {
                      this._actionError = null;
                    }}
                  >
                    ${this._t("dismiss")}
                  </button>
                </div>
              `
              : nothing
          }
          ${this._renderToolbar(data, allScopeRows, shownCount, activeTier)}
          ${
            shownCount === 0
              ? html`
                <div class="sh-empty-wrap" data-no-matches>
                  <div class="kc-empty-state">
                    <ha-icon icon="mdi:text-box-search-outline" aria-hidden="true"></ha-icon>
                    <span>${this._t("no_matches")}</span>
                  </div>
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
                        ${this._renderGroup(
                          data.global_group,
                          filteredGlobalRows,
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
                  const drawerOpen = this._openDrawerEntryId === box.entry_id;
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
                            data-portability-toggle=${box.entry_id}
                            @click=${() => void this._togglePortabilityDrawer(box)}
                          >
                            <ha-icon icon="mdi:swap-vertical" aria-hidden="true"></ha-icon>
                            <span>
                              ${drawerOpen ? this._t("export_import_close") : this._t("export_import_btn")}
                            </span>
                          </button>
                        </div>
                      </div>
                      ${this._renderPortabilityDrawer(box)}
                      ${configuredGroups.map(({ group, rows }) =>
                        this._renderGroup(group, rows, showBreadcrumb ? box.name : undefined),
                      )}
                      ${this._renderUnconfiguredGroups(unconfiguredGroups)}
                    </div>
                  `;
                })}
              `
          }
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-settings-card", KrautControlSettingsCard);
registerCustomCard(cardMeta("kraut-control-settings-card").card);
