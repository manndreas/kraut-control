/**
 * Lit `ReactiveController` managing the Grow Journal Export drawer
 * (open/close state, single-run vs all-runs scope, Markdown/JSON/ZIP download,
 * and busy/toast/error feedback).
 */

import type { ReactiveController } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import {
  downloadGrowReport,
  downloadGrowZip,
  type ExportErrorMessages,
} from "../../export_client.ts";
import type { JournalCardLabels } from "../../generated/i18n/journal_card.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  ReportFormat,
  StatisticsResolution,
} from "../../types.ts";
import { type FocusHost, focusAfterUpdate, resolveCardLang } from "../shared.ts";
import { type ExportScope, runDisplayLabel } from "./formatters.ts";

export type { ExportScope };
export type JournalExportFormat = ReportFormat | "zip";
export type JournalExportHost = FocusHost & EventTarget;

const _EXPORT_ZIP_PREFIX = "/api/kraut_control/export_zip/";
// Reject C0/DEL/C1 control chars, whitespace, backslashes, fragments, and HTML-breaking chars.
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control-character rejection
const _UNSAFE_ZIP_URL_CHARS_RE = /[\s\\#<>'"`\u0000-\u001f\u007f-\u009f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject percent-encoded ASCII/C1 control chars
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f]/;

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _isSafeZipPathSegment(segment: string): boolean {
  if (!segment) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return false;
  }
  const clean = decoded.trim();
  return (
    Boolean(clean) &&
    clean !== "." &&
    !decoded.includes("..") &&
    !decoded.includes("/") &&
    !decoded.includes("\\") &&
    !_CONTROL_CHARS_RE.test(decoded)
  );
}

/**
 * Validate and trim a backend ZIP export URL, restricting authenticated fetches
 * to KrautControl's `/api/kraut_control/export_zip/{entry_id}/{run_selection}` route.
 */
export function normalizeExportZipUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || _CONTROL_CHARS_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(_EXPORT_ZIP_PREFIX) || _UNSAFE_ZIP_URL_CHARS_RE.test(trimmed)) {
    return null;
  }
  const queryIdx = trimmed.indexOf("?");
  const rawPath = queryIdx === -1 ? trimmed : trimmed.slice(0, queryIdx);
  const segments = rawPath.slice(_EXPORT_ZIP_PREFIX.length).split("/");
  if (segments.length !== 2 || !segments.every(_isSafeZipPathSegment)) {
    return null;
  }
  return trimmed;
}

function _buildExportErrorMessages(labels: JournalCardLabels): ExportErrorMessages {
  return {
    export_browser_unavailable: labels.export_browser_unavailable,
    export_fetch_unavailable: labels.export_fetch_unavailable,
    export_missing_url: labels.export_missing_url,
    export_ws_unavailable: labels.export_ws_unavailable,
    export_missing_entity: labels.export_missing_entity,
  };
}

interface _DownloadBase {
  readonly hass: HomeAssistant;
  readonly runSelector: string;
  readonly actionGen: number | undefined;
  readonly lang: string;
  readonly labels: JournalCardLabels;
  readonly errorMessages: ExportErrorMessages;
  readonly growboxName: string;
  readonly runSelection: string;
  readonly filenameLabel: string;
  readonly statisticsResolution: StatisticsResolution;
}

type _ResolvedDownload =
  | (_DownloadBase & { readonly format: "zip"; readonly zipUrl: string })
  | (_DownloadBase & { readonly format: ReportFormat; readonly entityId: string });

export interface JournalExportOptions {
  getHass: () => HomeAssistant | null;
  getPayload: () => JournalPayload | null;
  getFallbackEntity: () => string | undefined;
  getLang?: () => string;
  getLabels: () => JournalCardLabels;
  getActionGen?: () => number;
  isActiveMutationTarget?: (runSelector: string, actionGen?: number) => boolean;
  onOpen?: () => void;
  setFeedback: (text: string, kind: "" | "is-ok" | "is-warn" | "is-error") => void;
}

export class JournalExportController implements ReactiveController {
  private readonly _host: JournalExportHost;
  private readonly _options: JournalExportOptions;
  private _open = false;
  private _scope: ExportScope = "run";
  private _includeHourly = true;
  private _downloading = false;
  private _downloadingFormat: JournalExportFormat | null = null;
  private _downloadSeq = 0;
  private _focusSeq = 0;
  private _needsReconnectUpdate = false;

  constructor(host: JournalExportHost, options: JournalExportOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  private _isCurrentActionGen(actionGen: number | undefined): boolean {
    const getActionGen = this._options.getActionGen;
    if (!getActionGen) return true;
    // Object.is handles NaN actionGen values consistently instead of failing self-equality.
    return Object.is(actionGen, getActionGen());
  }

  private _isActiveDownload(
    runSelector: string,
    actionGen: number | undefined,
    downloadSeq: number,
  ): boolean {
    if (!this._host.isConnected || downloadSeq !== this._downloadSeq) return false;
    if (!this._isCurrentActionGen(actionGen)) return false;
    if (
      this._options.isActiveMutationTarget &&
      !this._options.isActiveMutationTarget(runSelector, actionGen)
    ) {
      return false;
    }
    return true;
  }

  private _resolveDownload(format: JournalExportFormat): _ResolvedDownload | null {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload && typeof payload === "object" ? payload.selected_run : null;
    if (!hass || !payload || !run || typeof run !== "object") return null;

    const isAll = this._scope === "all" && Array.isArray(payload.runs) && payload.runs.length > 1;
    const cleanRunId = _trimStr(run.run_id);
    const runSelector = _trimStr(run.selector) || cleanRunId;
    const actionGen = this._options.getActionGen?.();
    if (
      this._options.isActiveMutationTarget &&
      !this._options.isActiveMutationTarget(runSelector, actionGen)
    ) {
      return null;
    }

    const labels = this._options.getLabels();
    const lang = resolveCardLang(hass, this._options.getLang?.());
    const errorMessages = _buildExportErrorMessages(labels);
    const growboxName = _trimStr(payload.growbox) || "Growbox";
    const filenameLabel = isAll ? "all" : runDisplayLabel(run);
    const statisticsResolution: StatisticsResolution = this._includeHourly ? "hour" : "day";
    // "all" only applies with multiple runs; backend expects "current" for an active single run.
    const runSelection = isAll
      ? "all"
      : run.status === "active"
        ? "current"
        : cleanRunId || runSelector;

    const base: _DownloadBase = {
      hass,
      runSelector,
      actionGen,
      lang,
      labels,
      errorMessages,
      growboxName,
      runSelection: runSelection || "run",
      filenameLabel,
      statisticsResolution,
    };

    if (format === "zip") {
      const zipUrl = normalizeExportZipUrl(isAll ? payload.export_zip_all_url : run.export_zip_url);
      if (!zipUrl) {
        const detail =
          _trimStr(labels.export_missing_url) || extractHaErrorMessage(null, undefined, lang);
        this._options.setFeedback(`${labels.download_error} ${detail}`, "is-error");
        return null;
      }
      return { ...base, format: "zip", zipUrl };
    }

    const entityId =
      _trimStr(payload.status_entity_id) || _trimStr(this._options.getFallbackEntity());
    if (!entityId || !runSelection) return null;
    return { ...base, format, runSelection, entityId };
  }

  hostConnected(): void {
    if (this._needsReconnectUpdate) {
      this._needsReconnectUpdate = false;
      this._host.requestUpdate();
    }
  }

  hostDisconnected(): void {
    // Invalidate in-flight downloads and queued focus restoration across DOM detachment.
    this._downloadSeq += 1;
    this._focusSeq += 1;
    if (this._downloading) {
      this._downloading = false;
      this._downloadingFormat = null;
      this._needsReconnectUpdate = true;
    }
  }

  get open(): boolean {
    return this._open;
  }

  get scope(): ExportScope {
    return this._scope;
  }

  get includeHourly(): boolean {
    return this._includeHourly;
  }

  get downloading(): boolean {
    return this._downloading;
  }

  get downloadingFormat(): JournalExportFormat | null {
    return this._downloadingFormat;
  }

  toggle(): void {
    this._open = !this._open;
    this._focusSeq += 1;
    try {
      if (this._open) {
        this._options.onOpen?.();
      }
    } finally {
      this._host.requestUpdate();
    }
  }

  close(restoreFocus = false): void {
    if (!this._open) return;
    this._open = false;
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    if (restoreFocus) {
      focusAfterUpdate(
        this._host,
        '[data-toggle-export="true"]',
        () => !this._open && focusSeq === this._focusSeq,
      );
    }
  }

  setScope(scope: ExportScope): void {
    if (this._downloading || (scope !== "run" && scope !== "all") || scope === this._scope) {
      return;
    }
    this._scope = scope;
    this._host.requestUpdate();
  }

  setIncludeHourly(includeHourly: boolean): void {
    const next = Boolean(includeHourly);
    if (this._downloading || next === this._includeHourly) return;
    this._includeHourly = next;
    this._host.requestUpdate();
  }

  reset(): void {
    this._downloadSeq += 1;
    this._focusSeq += 1;
    this._needsReconnectUpdate = false;
    this._open = false;
    this._downloading = false;
    this._downloadingFormat = null;
    this._host.requestUpdate();
  }

  async download(format: JournalExportFormat): Promise<void> {
    if (format !== "markdown" && format !== "json" && format !== "zip") return;
    if (!this._host.isConnected || this._downloading) return;

    const req = this._resolveDownload(format);
    if (!req) return;

    const seq = ++this._downloadSeq;
    this._downloading = true;
    this._downloadingFormat = req.format;
    let filename = "";
    try {
      this._options.setFeedback("", "");
      this._host.requestUpdate();
      if (!this._isActiveDownload(req.runSelector, req.actionGen, seq)) return;
      const res =
        req.format === "zip"
          ? await downloadGrowZip(req.hass, {
              url: req.zipUrl,
              growboxName: req.growboxName,
              runSelection: req.runSelection,
              filenameLabel: req.filenameLabel,
              statisticsResolution: req.statisticsResolution,
              lang: req.lang,
              errorMessages: req.errorMessages,
            })
          : await downloadGrowReport(req.hass, {
              entityId: req.entityId,
              growboxName: req.growboxName,
              runSelection: req.runSelection,
              filenameLabel: req.filenameLabel,
              format: req.format,
              statisticsResolution: req.statisticsResolution,
              lang: req.lang,
              errorMessages: req.errorMessages,
            });
      filename = res.filename;
    } catch (err) {
      if (!this._isActiveDownload(req.runSelector, req.actionGen, seq)) return;
      const msg = extractHaErrorMessage(err, undefined, req.lang);
      this._options.setFeedback(`${req.labels.download_error} ${msg}`, "is-error");
      return;
    } finally {
      if (seq === this._downloadSeq) {
        this._downloading = false;
        this._downloadingFormat = null;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
    if (!this._isActiveDownload(req.runSelector, req.actionGen, seq)) return;
    // Callback replacer avoids `$&`/`$$` substitution quirks in arbitrary filenames.
    const doneMsg = req.labels.downloaded.replaceAll("{filename}", () => filename);
    showToast(doneMsg, { host: this._host, kind: "success" });
  }
}
