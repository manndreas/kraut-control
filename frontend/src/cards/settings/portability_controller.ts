/**
 * Lit `ReactiveController` managing per-growbox settings JSON export,
 * dry-run import preview, risky-import confirmation (via shared
 * `ConfirmActionController`), and stale-request cancellation for
 * `custom:kraut-control-settings-card`.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { triggerBrowserDownload } from "../../export_client.ts";
import type { SettingsCardI18nKey } from "../../generated/i18n/settings_card.ts";
import { writeTextToClipboard } from "../../shared/clipboard.ts";
import { isGermanLang } from "../../shared/format.ts";
import { showToast, type ToastOptions } from "../../toast.ts";
import type {
  HomeAssistant,
  SettingsExportPayload,
  SettingsGrowboxPayload,
  SettingsImportResultPayload,
} from "../../types.ts";
import { buildExportFilename, parseImportJson } from "./helpers.ts";

export const MAX_IMPORT_FILE_BYTES = 256 * 1024;

const _ALLOWED_IMPORT_MIME_TYPES: ReadonlySet<string> = new Set([
  "application/json",
  "text/json",
  "text/plain",
]);
// Strip prototype-chain keys recursively so untrusted JSON cannot pollute object graphs.
const _FORBIDDEN_JSON_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const _MAX_IMPORT_JSON_DEPTH = 16;

interface _FileInputLike {
  readonly files?: ArrayLike<File> | null;
  value?: string;
}

type _SanitizedValueResult = { ok: true; value: unknown } | { ok: false; error: string };
type _SanitizedObjectResult =
  { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

function _isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function _getFileInput(ev: Event): _FileInputLike | null {
  const target = ev.target;
  if (!target || typeof target !== "object" || !("files" in target)) {
    return null;
  }
  return target as _FileInputLike;
}

function _exceedsUtf8ByteLimit(text: string, maxBytes: number): boolean {
  // Every UTF-16 code unit encodes to 1..3 UTF-8 bytes (4 bytes per surrogate pair = 2/unit).
  if (text.length > maxBytes) return true;
  if (text.length * 3 <= maxBytes) return false;
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      i + 1 < text.length &&
      text.charCodeAt(i + 1) >= 0xdc00 &&
      text.charCodeAt(i + 1) <= 0xdfff
    ) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
    if (bytes > maxBytes) return true;
  }
  return false;
}

function _isAllowedImportFile(file: File): boolean {
  const rawType =
    typeof file.type === "string" ? file.type.split(";", 1)[0].trim().toLowerCase() : "";
  if (rawType && !_ALLOWED_IMPORT_MIME_TYPES.has(rawType)) {
    return false;
  }
  const rawName = typeof file.name === "string" ? file.name.trim() : "";
  if (rawName) {
    const base = rawName.slice(Math.max(rawName.lastIndexOf("/"), rawName.lastIndexOf("\\")) + 1);
    const dotIdx = base.lastIndexOf(".");
    if (dotIdx > 0 && base.slice(dotIdx).toLowerCase() !== ".json") {
      return false;
    }
  }
  return true;
}

function _unsupportedFileTypeMessage(lang: string): string {
  return isGermanLang(lang)
    ? "Nicht unterstützter Dateityp (.json erwartet)."
    : "Unsupported file type (.json expected).";
}

function _excessiveDepthMessage(lang: string): string {
  return isGermanLang(lang)
    ? "JSON-Verschachtelungstiefe überschritten."
    : "JSON nesting depth exceeded.";
}

function _sanitizeImportValue(value: unknown, depth: number, lang: string): _SanitizedValueResult {
  if (value === null || typeof value !== "object") {
    return { ok: true, value };
  }
  if (depth >= _MAX_IMPORT_JSON_DEPTH) {
    return { ok: false, error: _excessiveDepthMessage(lang) };
  }
  if (Array.isArray(value)) {
    const cleanArr: unknown[] = [];
    for (const item of value) {
      const next = _sanitizeImportValue(item, depth + 1, lang);
      if (!next.ok) return next;
      cleanArr.push(next.value);
    }
    return { ok: true, value: cleanArr };
  }
  const cleanObj: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (_FORBIDDEN_JSON_KEYS.has(key)) continue;
    const next = _sanitizeImportValue((value as Record<string, unknown>)[key], depth + 1, lang);
    if (!next.ok) return next;
    cleanObj[key] = next.value;
  }
  return { ok: true, value: cleanObj };
}

function _sanitizeImportObject(
  data: Readonly<Record<string, unknown>>,
  lang: string,
): _SanitizedObjectResult {
  const res = _sanitizeImportValue(data, 0, lang);
  if (!res.ok) return res;
  return { ok: true, data: res.value as Record<string, unknown> };
}

export type SettingsTranslate = (
  key: SettingsCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export type PortabilityHost = ReactiveControllerHost & {
  isConnected: boolean;
  shadowRoot: ShadowRoot | null;
};

export interface PortabilityControllerOptions {
  readonly getHass: () => HomeAssistant | null;
  readonly getLang: () => string;
  readonly t: SettingsTranslate;
  readonly onError: (message: string | null) => void;
  readonly onAfterImportApplied: () => void;
}

export class SettingsPortabilityController implements ReactiveController {
  private readonly _host: PortabilityHost;
  private readonly _opts: PortabilityControllerOptions;
  private readonly _confirm: ConfirmActionController<"apply">;
  private _exportReqSeq = 0;
  private _importReqSeq = 0;
  private _copyReqSeq = 0;
  // Track whether this controller wrote the shared host error banner so cleanup never wipes unrelated card errors.
  private _ownsHostError = false;

  openDrawerEntryId: string | null = null;
  exportData: SettingsExportPayload | null = null;
  exportBusy = false;
  importText = "";
  importParseError: string | null = null;
  importPreview: SettingsImportResultPayload | null = null;
  importBusy = false;

  constructor(host: PortabilityHost, options: PortabilityControllerOptions) {
    this._host = host;
    this._opts = options;
    this._confirm = new ConfirmActionController<"apply">(host, {
      requireConnected: false,
      isBusy: () => this.importBusy,
    });
    host.addController(this);
  }

  get importConfirmPending(): boolean {
    return this._confirm.isOpen;
  }

  hostConnected(): void {
    // Nothing to attach on connect; requests guard `isConnected` on settle.
  }

  hostDisconnected(): void {
    this._exportReqSeq += 1;
    this._importReqSeq += 1;
    this._copyReqSeq += 1;
    // Reset busy flags eagerly because bumped sequence numbers prevent settled finally blocks from clearing them.
    const wasBusy = this.exportBusy || this.importBusy;
    this.exportBusy = false;
    this.importBusy = false;
    if (wasBusy) {
      this._host.requestUpdate();
    }
  }

  private _toastOptions(): ToastOptions {
    const candidate = this._host as Partial<EventTarget>;
    return {
      host: typeof candidate.dispatchEvent === "function" ? (candidate as EventTarget) : undefined,
      kind: "success",
    };
  }

  private _setHostError(message: string): void {
    this._ownsHostError = true;
    this._opts.onError(message);
  }

  private _clearHostError(): void {
    this._ownsHostError = false;
    this._opts.onError(null);
  }

  private _clearOwnedHostError(): void {
    if (!this._ownsHostError) return;
    this._ownsHostError = false;
    this._opts.onError(null);
  }

  private _clearDrawerState(nextEntryId: string | null): void {
    this._exportReqSeq += 1;
    this._importReqSeq += 1;
    this._copyReqSeq += 1;
    this.openDrawerEntryId = nextEntryId;
    this.exportData = null;
    this.exportBusy = false;
    this.importText = "";
    this.importParseError = null;
    this.importPreview = null;
    this.importBusy = false;
    this._confirm.close(false);
    this._clearOwnedHostError();
    this._host.requestUpdate();
  }

  private _setImportValidationError(message: string): void {
    this._importReqSeq += 1;
    this.importBusy = false;
    this.importParseError = message;
    this.importPreview = null;
    this._confirm.close(false);
    this._host.requestUpdate();
  }

  reset(): void {
    this._clearDrawerState(null);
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
    this._importReqSeq += 1;
    this.importText = text;
    // Clear busy when user edits supersede an in-flight preview/file-read so controls cannot deadlock.
    this.importBusy = false;
    this.importParseError = null;
    this.importPreview = null;
    this._confirm.close(false);
    this._host.requestUpdate();
  }

  cancelImportConfirm(restoreFocus = true): void {
    if (this.importBusy) return;
    this._confirm.close(restoreFocus);
  }

  /** Dismiss open risky-import confirmation bar on Escape and restore focus. */
  handleKeydown(ev: KeyboardEvent): boolean {
    if (!this._confirm.isOpen || this.importBusy) {
      return false;
    }
    this._confirm.handleKeydown(ev);
    return !this._confirm.isOpen;
  }

  async toggleDrawer(box: SettingsGrowboxPayload): Promise<void> {
    if (this.openDrawerEntryId === box.entry_id) {
      this._clearDrawerState(null);
      return;
    }
    this._clearDrawerState(box.entry_id);
    await this.loadExportData(box.entry_id);
  }

  async loadExportData(entryId: string, opts?: { silent?: boolean }): Promise<void> {
    const hass = this._opts.getHass();
    if (!hass || !this._host.isConnected || this.openDrawerEntryId !== entryId) return;
    const lang = this._opts.getLang();
    const seq = ++this._exportReqSeq;
    try {
      this.exportBusy = true;
      if (!opts?.silent) {
        this._clearHostError();
      }
      this._host.requestUpdate();
      const data = await hass.callWS<SettingsExportPayload>({
        type: "kraut_control/export_settings",
        entry_id: entryId,
        language: lang,
      });
      if (
        !this._host.isConnected ||
        this.openDrawerEntryId !== entryId ||
        seq !== this._exportReqSeq
      ) {
        return;
      }
      if (!_isPlainObject(data)) {
        if (!opts?.silent) {
          this._setHostError(
            `${this._opts.t("export_error")} ${extractHaErrorMessage(data, undefined, lang)}`,
          );
        }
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
        this._setHostError(
          `${this._opts.t("export_error")} ${extractHaErrorMessage(err, undefined, lang)}`,
        );
      }
    } finally {
      if (seq === this._exportReqSeq) {
        this.exportBusy = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  downloadExportJson(box: SettingsGrowboxPayload): void {
    const data = this.exportData;
    if (!data || this.exportBusy || !this._host.isConnected) return;
    const lang = this._opts.getLang();
    try {
      const json = JSON.stringify(data, null, 2);
      triggerBrowserDownload({
        content: json,
        mimeType: "application/json;charset=utf-8",
        filename: buildExportFilename(box.name),
        lang,
      });
    } catch (err) {
      if (this._host.isConnected) {
        this._setHostError(
          `${this._opts.t("export_error")} ${extractHaErrorMessage(err, undefined, lang)}`,
        );
      }
      return;
    }
    if (this._host.isConnected) {
      this._clearOwnedHostError();
      showToast(
        this._opts.t("export_downloaded_toast", { growbox: box.name }),
        this._toastOptions(),
      );
    }
  }

  async copyExportJson(): Promise<void> {
    const data = this.exportData;
    if (!data || this.exportBusy || !this._host.isConnected) return;
    const drawerEntryId = this.openDrawerEntryId;
    const seq = ++this._copyReqSeq;
    let ok = false;
    try {
      const json = JSON.stringify(data, null, 2);
      ok = await writeTextToClipboard(json);
    } catch {
      ok = false;
    }
    if (
      !this._host.isConnected ||
      seq !== this._copyReqSeq ||
      this.openDrawerEntryId !== drawerEntryId
    ) {
      return;
    }
    if (ok) {
      this._clearOwnedHostError();
      showToast(this._opts.t("export_copied_toast"), this._toastOptions());
    } else {
      this._setHostError(this._opts.t("copy_error"));
    }
  }

  async handleImportFileChange(ev: Event): Promise<void> {
    const input = _getFileInput(ev);
    const file = input?.files?.[0];
    if (!input || !file) return;
    // Clear immediately after capturing the File reference so re-selecting the same file always fires `change`.
    if ("value" in input) {
      input.value = "";
    }
    if (!this._host.isConnected) return;
    const lang = this._opts.getLang();
    if (!Number.isFinite(file.size) || file.size > MAX_IMPORT_FILE_BYTES) {
      this._setImportValidationError(this._opts.t("import_file_too_large"));
      return;
    }
    if (!_isAllowedImportFile(file)) {
      this._setImportValidationError(
        `${this._opts.t("import_file_error")} ${_unsupportedFileTypeMessage(lang)}`,
      );
      return;
    }
    const drawerEntryId = this.openDrawerEntryId;
    const seq = ++this._importReqSeq;
    try {
      this.importBusy = true;
      this.importParseError = null;
      this.importPreview = null;
      this._confirm.close(false);
      this._host.requestUpdate();
      const text = await file.text();
      if (
        !this._host.isConnected ||
        seq !== this._importReqSeq ||
        this.openDrawerEntryId !== drawerEntryId
      ) {
        return;
      }
      if (_exceedsUtf8ByteLimit(text, MAX_IMPORT_FILE_BYTES)) {
        this.importParseError = this._opts.t("import_file_too_large");
        return;
      }
      this.setImportText(text);
    } catch (err) {
      if (
        !this._host.isConnected ||
        seq !== this._importReqSeq ||
        this.openDrawerEntryId !== drawerEntryId
      ) {
        return;
      }
      this.importParseError = `${this._opts.t("import_file_error")} ${extractHaErrorMessage(err, undefined, lang)}`;
    } finally {
      if (seq === this._importReqSeq) {
        this.importBusy = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  requestImportApply(entryId: string, preview: SettingsImportResultPayload): void {
    if (
      !this._host.isConnected ||
      this.importBusy ||
      this.openDrawerEntryId !== entryId ||
      preview.entry_id !== entryId ||
      !preview.ok ||
      preview.changes.length === 0
    ) {
      return;
    }
    if (preview.has_mid_run_risky || preview.requires_reload) {
      if (this._confirm.isOpen) return;
      this._confirm.open("apply", {
        open: "[data-import-confirm-cancel]",
        returnPrimary: "[data-import-apply-btn]",
        returnFallback: "[data-import-preview-btn]",
      });
      return;
    }
    void this.runImport(entryId, false);
  }

  async runImport(entryId: string, dryRun: boolean): Promise<void> {
    const hass = this._opts.getHass();
    if (!hass || !this._host.isConnected || this.importBusy || this.openDrawerEntryId !== entryId) {
      return;
    }
    const submittedText = this.importText;
    const lang = this._opts.getLang();
    if (_exceedsUtf8ByteLimit(submittedText, MAX_IMPORT_FILE_BYTES)) {
      this._setImportValidationError(this._opts.t("import_file_too_large"));
      return;
    }
    const parsed = parseImportJson(submittedText, lang);
    if (!parsed.ok) {
      this._setImportValidationError(`${this._opts.t("import_invalid_json")} ${parsed.error}`);
      return;
    }
    const sanitized = _sanitizeImportObject(parsed.data, lang);
    if (!sanitized.ok) {
      this._setImportValidationError(`${this._opts.t("import_invalid_json")} ${sanitized.error}`);
      return;
    }
    const seq = ++this._importReqSeq;
    let appliedOk = false;
    try {
      this.importParseError = null;
      this._confirm.close(false);
      this.importBusy = true;
      this._clearHostError();
      this._host.requestUpdate();
      const res = await hass.callWS<SettingsImportResultPayload>({
        type: "kraut_control/import_settings",
        entry_id: entryId,
        settings: sanitized.data,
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
      if (!_isPlainObject(res)) {
        this._setHostError(
          `${this._opts.t("import_error")} ${extractHaErrorMessage(res, undefined, lang)}`,
        );
        return;
      }
      this.importPreview = res;
      if (!dryRun && res.ok && res.applied_count > 0) {
        appliedOk = true;
        showToast(
          res.requires_reload
            ? this._opts.t("import_done_reload_toast", { count: res.applied_count })
            : this._opts.t("import_done_toast", { count: res.applied_count }),
          this._toastOptions(),
        );
        this.importText = "";
        this.importPreview = null;
        this._confirm.close(false);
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
      this._setHostError(
        `${this._opts.t("import_error")} ${extractHaErrorMessage(err, undefined, lang)}`,
      );
    } finally {
      if (seq === this._importReqSeq) {
        this.importBusy = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
    if (appliedOk && this._host.isConnected) {
      // Silent refresh avoids flashing an export error while a reload-requiring import restarts the ConfigEntry.
      void this.loadExportData(entryId, { silent: true });
      this._opts.onAfterImportApplied();
    }
  }
}
