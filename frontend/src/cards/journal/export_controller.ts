/**
 * Lit `ReactiveController` managing the Grow Journal Export drawer
 * (open/close state, single-run vs all-runs scope, Markdown/JSON/ZIP download,
 * and busy/toast/error feedback).
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../../errors.ts";
import {
  downloadGrowReport,
  downloadGrowZip,
  type ExportErrorMessages,
} from "../../export_client.ts";
import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  ReportFormat,
  StatisticsResolution,
} from "../../types.ts";
import { focusAfterUpdate } from "../shared.ts";
import { runDisplayLabel } from "./formatters.ts";

export type ExportScope = "run" | "all";

export interface JournalExportOptions {
  getHass: () => HomeAssistant | null;
  getPayload: () => JournalPayload | null;
  getFallbackEntity: () => string | undefined;
  getLang?: () => string;
  getLabels: () => Readonly<Record<JournalCardI18nKey, string>>;
  getActionGen?: () => number;
  isActiveMutationTarget?: (runSelector: string, actionGen?: number) => boolean;
  onOpen?: () => void;
  setFeedback: (text: string, kind: "" | "is-ok" | "is-warn" | "is-error") => void;
}

export class JournalExportController implements ReactiveController {
  private readonly _host: ReactiveControllerHost & HTMLElement;
  private readonly _options: JournalExportOptions;
  private _open = false;
  private _scope: ExportScope = "run";
  private _includeHourly = true;
  private _downloading = false;
  private _downloadingFormat: ReportFormat | "zip" | null = null;
  private _resetGen = 0;

  constructor(host: ReactiveControllerHost & HTMLElement, options: JournalExportOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  private _isCurrentGen(actionGen: number | undefined, resetGen: number): boolean {
    if (resetGen !== this._resetGen) return false;
    if (actionGen === undefined || this._options.getActionGen === undefined) return true;
    return actionGen === this._options.getActionGen();
  }

  hostConnected(): void {}

  hostDisconnected(): void {}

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

  get downloadingFormat(): ReportFormat | "zip" | null {
    return this._downloadingFormat;
  }

  toggle(): void {
    this._open = !this._open;
    if (this._open) {
      this._options.onOpen?.();
    }
    this._host.requestUpdate();
  }

  close(restoreFocus = false): void {
    if (!this._open) return;
    this._open = false;
    this._host.requestUpdate();
    if (restoreFocus) {
      focusAfterUpdate(this._host, '[data-toggle-export="true"]');
    }
  }

  setScope(scope: ExportScope): void {
    this._scope = scope;
    this._host.requestUpdate();
  }

  setIncludeHourly(includeHourly: boolean): void {
    this._includeHourly = includeHourly;
    this._host.requestUpdate();
  }

  reset(): void {
    this._resetGen += 1;
    this._open = false;
    this._downloading = false;
    this._downloadingFormat = null;
    this._host.requestUpdate();
  }

  async download(format: ReportFormat | "zip"): Promise<void> {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const run = payload?.selected_run;
    const L = this._options.getLabels();
    if (!hass || !run || this._downloading) return;
    const lang = this._options.getLang?.() ?? hass.locale?.language ?? hass.language;
    const errorMessages = L as ExportErrorMessages;

    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this._downloading = true;
    this._downloadingFormat = format;
    this._options.setFeedback("", "");
    this._host.requestUpdate();
    try {
      // "all" only applies with multiple runs; backend expects "current" for an active single run.
      const isAll = this._scope === "all" && (payload?.runs?.length ?? 0) > 1;
      const scope = isAll ? "all" : run.status === "active" ? "current" : run.run_id;
      const filenameLabel = isAll ? "all" : runDisplayLabel(run);
      const statisticsResolution: StatisticsResolution = this._includeHourly ? "hour" : "day";
      let filename: string;
      if (format === "zip") {
        const zipUrl = isAll ? payload?.export_zip_all_url || "" : run.export_zip_url || "";
        const res = await downloadGrowZip(hass, {
          url: zipUrl,
          growboxName: payload.growbox || "Growbox",
          runSelection: scope,
          filenameLabel,
          statisticsResolution,
          lang,
          errorMessages,
        });
        filename = res.filename;
      } else {
        if (!entityId) return;
        const res = await downloadGrowReport(hass, {
          entityId,
          growboxName: payload.growbox || "Growbox",
          runSelection: scope,
          filenameLabel,
          format,
          statisticsResolution,
          lang,
          errorMessages,
        });
        filename = res.filename;
      }
      if (!this._host.isConnected) return;
      if (
        this._options.isActiveMutationTarget &&
        !this._options.isActiveMutationTarget(run.selector, actionGen)
      ) {
        return;
      }
      const doneMsg = L.downloaded.replace("{filename}", filename);
      showToast(doneMsg, { host: this._host, kind: "success" });
    } catch (err) {
      if (!this._host.isConnected) return;
      if (
        this._options.isActiveMutationTarget &&
        !this._options.isActiveMutationTarget(run.selector, actionGen)
      ) {
        return;
      }
      const msg = extractHaErrorMessage(err, undefined, lang);
      this._options.setFeedback(`${L.download_error} ${msg}`, "is-error");
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this._downloading = false;
        this._downloadingFormat = null;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }
}
