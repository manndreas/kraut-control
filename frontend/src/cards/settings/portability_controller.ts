/**
 * Lit `ReactiveController` managing per-growbox settings JSON export,
 * dry-run import preview, risky-import confirmation, and stale-request
 * cancellation for `custom:kraut-control-settings-card`.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import { triggerBlobDownload } from "../../export_client.ts";
import type { SettingsCardI18nKey } from "../../generated/i18n/settings_card.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  SettingsExportPayload,
  SettingsGrowboxPayload,
  SettingsImportResultPayload,
} from "../../types.ts";
import { buildExportFilename, parseImportJson } from "./helpers.ts";

export const MAX_IMPORT_FILE_BYTES = 256 * 1024;

export type SettingsTranslate = (
  key: SettingsCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export type PortabilityHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

export interface PortabilityControllerOptions {
  getHass: () => HomeAssistant | null;
  getLang: () => string;
  t: SettingsTranslate;
  onError: (message: string | null) => void;
  onAfterImportApplied: () => void;
}

export class SettingsPortabilityController implements ReactiveController {
  private readonly _host: PortabilityHost;
  private readonly _opts: PortabilityControllerOptions;
  private _exportReqSeq = 0;
  private _importReqSeq = 0;
  private _focusSeq = 0;

  openDrawerEntryId: string | null = null;
  exportData: SettingsExportPayload | null = null;
  exportBusy = false;
  importText = "";
  importParseError: string | null = null;
  importPreview: SettingsImportResultPayload | null = null;
  importBusy = false;
  importConfirmPending = false;

  constructor(host: PortabilityHost, options: PortabilityControllerOptions) {
    this._host = host;
    this._opts = options;
    host.addController(this);
  }

  hostConnected(): void {
    // Nothing to attach on connect; requests guard `isConnected` on settle.
  }

  hostDisconnected(): void {
    this._exportReqSeq += 1;
    this._importReqSeq += 1;
    this._focusSeq += 1;
  }

  reset(): void {
    this.openDrawerEntryId = null;
    this.exportData = null;
    this.exportBusy = false;
    this.importText = "";
    this.importParseError = null;
    this.importPreview = null;
    this.importBusy = false;
    this.importConfirmPending = false;
    this._exportReqSeq += 1;
    this._importReqSeq += 1;
    this._focusSeq += 1;
    this._host.requestUpdate();
  }

  /** Close orphaned drawers or refresh cached export JSON when catalog data updates. */
  reconcileWithCatalog(growboxes: readonly SettingsGrowboxPayload[]): void {
    if (!this.openDrawerEntryId) return;
    const stillPresent = growboxes.some((box) => box.entry_id === this.openDrawerEntryId);
    if (!stillPresent) {
      this.reset();
      return;
    }
    if (!this.exportBusy && this.exportData !== null) {
      void this.loadExportData(this.openDrawerEntryId, { silent: true });
    }
  }

  setImportText(text: string): void {
    this.importText = text;
    this.importParseError = null;
    this.importPreview = null;
    this.importConfirmPending = false;
    this._importReqSeq += 1;
    this._host.requestUpdate();
  }

  cancelImportConfirm(restoreFocus = true): void {
    if (!this.importConfirmPending) return;
    this.importConfirmPending = false;
    this._host.requestUpdate();
    if (!restoreFocus) return;
    const seq = ++this._focusSeq;
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || seq !== this._focusSeq || this.importConfirmPending) return;
      const root = this._host.shadowRoot;
      const primary = root?.querySelector<HTMLButtonElement>("[data-import-apply-btn]");
      if (primary && !primary.disabled) {
        primary.focus();
        return;
      }
      root?.querySelector<HTMLButtonElement>("[data-import-preview-btn]")?.focus();
    });
  }

  /** Dismiss open risky-import confirmation bar on Escape and restore focus. */
  handleKeydown(ev: KeyboardEvent): boolean {
    if (ev.key === "Escape" && this.importConfirmPending && !this.importBusy) {
      ev.preventDefault();
      ev.stopPropagation();
      this.cancelImportConfirm(true);
      return true;
    }
    return false;
  }

  async toggleDrawer(box: SettingsGrowboxPayload): Promise<void> {
    this._exportReqSeq += 1;
    this._importReqSeq += 1;
    this.exportBusy = false;
    this.importBusy = false;
    this.importConfirmPending = false;
    if (this.openDrawerEntryId === box.entry_id) {
      this.openDrawerEntryId = null;
      this.exportData = null;
      this.importPreview = null;
      this.importParseError = null;
      this._host.requestUpdate();
      return;
    }
    this.openDrawerEntryId = box.entry_id;
    this.exportData = null;
    this.importText = "";
    this.importPreview = null;
    this.importParseError = null;
    this._host.requestUpdate();
    await this.loadExportData(box.entry_id);
  }

  async loadExportData(entryId: string, opts?: { silent?: boolean }): Promise<void> {
    const hass = this._opts.getHass();
    if (!hass) return;
    const seq = ++this._exportReqSeq;
    this.exportBusy = true;
    if (!opts?.silent) {
      this._opts.onError(null);
    }
    this._host.requestUpdate();
    try {
      const data = await hass.callWS<SettingsExportPayload>({
        type: "kraut_control/export_settings",
        entry_id: entryId,
      });
      if (
        !this._host.isConnected ||
        this.openDrawerEntryId !== entryId ||
        seq !== this._exportReqSeq
      ) {
        return;
      }
      this.exportData = data;
    } catch (err) {
      if (
        !this._host.isConnected ||
        this.openDrawerEntryId !== entryId ||
        seq !== this._exportReqSeq
      ) {
        return;
      }
      if (!opts?.silent) {
        this._opts.onError(`${this._opts.t("export_error")} ${extractHaErrorMessage(err)}`);
      }
    } finally {
      if (seq === this._exportReqSeq) {
        this.exportBusy = false;
      }
      this._host.requestUpdate();
    }
  }

  downloadExportJson(box: SettingsGrowboxPayload): void {
    const data = this.exportData;
    if (!data) return;
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    triggerBlobDownload(blob, buildExportFilename(box.name));
    if (this._host.isConnected) {
      showToast(this._opts.t("export_downloaded_toast", { growbox: box.name }));
    }
  }

  async copyExportJson(): Promise<void> {
    const data = this.exportData;
    if (!data) return;
    const json = JSON.stringify(data, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      if (this._host.isConnected) {
        showToast(this._opts.t("export_copied_toast"));
      }
    } catch (err) {
      if (this._host.isConnected) {
        this._opts.onError(`${this._opts.t("copy_error")} ${extractHaErrorMessage(err)}`);
      }
    }
  }

  async handleImportFileChange(ev: Event): Promise<void> {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      input.value = "";
      this.importParseError = this._opts.t("import_file_too_large");
      this.importPreview = null;
      this.importConfirmPending = false;
      this._host.requestUpdate();
      return;
    }
    try {
      const text = await file.text();
      input.value = "";
      this.setImportText(text);
    } catch (err) {
      input.value = "";
      this.importParseError = `${this._opts.t("import_file_error")} ${extractHaErrorMessage(err)}`;
      this.importPreview = null;
      this.importConfirmPending = false;
      this._host.requestUpdate();
    }
  }

  requestImportApply(entryId: string, preview: SettingsImportResultPayload): void {
    if (preview.has_mid_run_risky || preview.requires_reload) {
      this.importConfirmPending = true;
      this._host.requestUpdate();
      const seq = ++this._focusSeq;
      void this._host.updateComplete.then(() => {
        if (!this._host.isConnected || seq !== this._focusSeq || !this.importConfirmPending) return;
        this._host.shadowRoot
          ?.querySelector<HTMLButtonElement>("[data-import-confirm-cancel]")
          ?.focus();
      });
      return;
    }
    void this.runImport(entryId, false);
  }

  async runImport(entryId: string, dryRun: boolean): Promise<void> {
    const hass = this._opts.getHass();
    if (!hass) return;
    const submittedText = this.importText;
    const lang = this._opts.getLang();
    const parsed = parseImportJson(submittedText, lang);
    if (!parsed.ok) {
      this.importParseError = `${this._opts.t("import_invalid_json")} ${parsed.error}`;
      this.importPreview = null;
      this.importConfirmPending = false;
      this._host.requestUpdate();
      return;
    }
    const seq = ++this._importReqSeq;
    this.importParseError = null;
    this.importConfirmPending = false;
    this.importBusy = true;
    this._opts.onError(null);
    this._host.requestUpdate();
    try {
      const res = await hass.callWS<SettingsImportResultPayload>({
        type: "kraut_control/import_settings",
        entry_id: entryId,
        settings: parsed.data,
        dry_run: dryRun,
        language: lang,
      });
      if (
        !this._host.isConnected ||
        this.openDrawerEntryId !== entryId ||
        seq !== this._importReqSeq ||
        submittedText !== this.importText
      ) {
        return;
      }
      this.importPreview = res;
      if (!dryRun && res.ok) {
        showToast(
          res.requires_reload
            ? this._opts.t("import_done_reload_toast", { count: res.applied_count })
            : this._opts.t("import_done_toast", { count: res.applied_count }),
        );
        this.importText = "";
        this.importPreview = null;
        this.importConfirmPending = false;
        void this.loadExportData(entryId);
        this._opts.onAfterImportApplied();
      }
    } catch (err) {
      if (
        !this._host.isConnected ||
        this.openDrawerEntryId !== entryId ||
        seq !== this._importReqSeq ||
        submittedText !== this.importText
      ) {
        return;
      }
      this._opts.onError(`${this._opts.t("import_error")} ${extractHaErrorMessage(err)}`);
    } finally {
      if (seq === this._importReqSeq) {
        this.importBusy = false;
      }
      this._host.requestUpdate();
    }
  }
}
