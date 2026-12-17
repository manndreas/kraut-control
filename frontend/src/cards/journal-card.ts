/**
 * Grow Journal & Interactive Timeline Card (`custom:kraut-control-journal-card`).
 *
 * UI 2.0 (P6b — W-21, W-22, W-23, W-24, W-25, W-27, W-29, W-30, W-49, W-57):
 * - Container-query responsive wide subview layout (`>= 680 px`) & mobile stack
 * - Run switcher with inline "Edit run" metadata panel (name, cultivar, breeder,
 *   genetics, plant count, substrate, dry yield -> computed g/kWh)
 * - Visible Genetics badge (`Photoperiod` / `Autoflower`)
 * - Collapsed "+ New entry" composer with optional backdating (active & archived runs)
 * - Inline Edit & Delete with confirmation for journal entries
 * - Direct "Snapshot now" button (honoring Invariant #4 flowering dark guard + tooltip)
 *   and Snapshot delete in both Lightbox and timeline rows
 * - Two-level interactive Grow Timeline: color-segmented Macro Phase Bar with activity
 *   markers + clickable Day Strip & collapsible Monthly Calendar + Daily Summary card
 * - Bundled Export bar (`MD` · `JSON` · `ZIP`) with run/all scope & authenticated Blob ZIP
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { extractHaErrorMessage } from "../errors.ts";
import {
  CAT_COLORS,
  formatClimateContext,
  formatJournalTimestamp,
  type EntryEditDraft,
  type ExportScope,
  type JournalCardConfig,
  type LightboxMedia,
  type PhotoAttachMode,
  type RunMetadataDraft,
  type TimelineFilter,
} from "../journal/formatters.ts";
import {
  JournalMediaLoader,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
} from "../journal/media_loader.ts";
import {
  renderComposer,
  renderEditRunPanel,
  renderLightbox,
} from "../journal/render_panels.ts";
import {
  renderDaySummary,
  renderGallery,
  renderMacroTimeline,
} from "../journal/render_timeline.ts";
import { JOURNAL_CARD_STYLES } from "../journal/styles.ts";
import {
  buildMacroTimeline,
  datetimeLocalToIso,
  isoToDatetimeLocal,
  toLocalDateKey,
  type GrowDayBucket,
  type MacroTimelineModel,
} from "../journal_timeline.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { downloadGrowReport, downloadGrowZip } from "../report_download.ts";
import {
  KC_ALERT_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  ReportFormat,
} from "../types.ts";
import { resolveCardLang } from "./shared.ts";

export {
  formatClimateContext,
  formatJournalTimestamp,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
};
export type {
  ExportScope,
  JournalCardConfig,
  PhotoAttachMode,
  TimelineFilter,
};

export class KrautControlJournalCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_SELECT_STYLES,
    KC_DIVIDER_LIST_STYLES,
    KC_ALERT_STYLES,
    JOURNAL_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _payload: { state: true },
    _selectedRunId: { state: true },
    _composerOpen: { state: true },
    _category: { state: true },
    _noteText: { state: true },
    _noteTimestamp: { state: true },
    _photoMode: { state: true },
    _filter: { state: true },
    _newestFirst: { state: true },
    _selectedDateKey: { state: true },
    _selectedPhaseFilter: { state: true },
    _calendarOpen: { state: true },
    _calendarYear: { state: true },
    _calendarMonth0: { state: true },
    _exportScope: { state: true },
    _editRunOpen: { state: true },
    _runDraft: { state: true },
    _savingRun: { state: true },
    _editingEntry: { state: true },
    _confirmDeleteEntryId: { state: true },
    _confirmDeleteSnapshotPath: { state: true },
    _confirmLightboxDelete: { state: true },
    _capturingSnapshot: { state: true },
    _submitting: { state: true },
    _downloading: { state: true },
    _feedbackText: { state: true },
    _feedbackKind: { state: true },
    _error: { state: true },
    _mediaUrls: { state: true },
    _lightbox: { state: true },
  };

  static getStubConfig(): JournalCardConfig {
    return { type: "custom:kraut-control-journal-card" };
  }

  private _hass: HomeAssistant | null = null;
  private _loading = false;
  private _fetchSeq = 0;
  private _lastSignature = "";
  private _retryAfterMs = 0;
  private readonly _mediaLoader: JournalMediaLoader = new JournalMediaLoader({
    getHass: () => this._hass,
    isConnected: () => this.isConnected,
    getShadowRoot: () => this.shadowRoot,
    getProtectedPath: () => this._lightbox?.path ?? null,
    getMediaUrls: () => this._mediaUrls,
    setMediaUrls: (urls) => {
      this._mediaUrls = urls;
    },
  });
  private _lightboxTrigger: HTMLElement | null = null;
  private _onKeyDownBound = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._lightbox) {
      ev.preventDefault();
      this._closeLightbox();
    } else if (ev.key === "ArrowLeft" && this._lightbox?.snapshotIndex != null) {
      ev.preventDefault();
      this._stepLightbox(-1);
    } else if (ev.key === "ArrowRight" && this._lightbox?.snapshotIndex != null) {
      ev.preventDefault();
      this._stepLightbox(1);
    }
  };

  declare private _config: JournalCardConfig;
  declare private _payload: JournalPayload | null;
  declare private _selectedRunId: string | null;
  declare private _composerOpen: boolean;
  declare private _category: string;
  declare private _noteText: string;
  declare private _noteTimestamp: string;
  declare private _photoMode: PhotoAttachMode;
  declare private _filter: TimelineFilter;
  declare private _newestFirst: boolean;
  declare private _selectedDateKey: string | null;
  declare private _selectedPhaseFilter: string | null;
  declare private _calendarOpen: boolean;
  declare private _calendarYear: number;
  declare private _calendarMonth0: number;
  declare private _exportScope: ExportScope;
  declare private _editRunOpen: boolean;
  declare private _runDraft: RunMetadataDraft | null;
  declare private _savingRun: boolean;
  declare private _editingEntry: EntryEditDraft | null;
  declare private _confirmDeleteEntryId: string | null;
  declare private _confirmDeleteSnapshotPath: string | null;
  declare private _confirmLightboxDelete: boolean;
  declare private _capturingSnapshot: boolean;
  declare private _submitting: boolean;
  declare private _downloading: boolean;
  declare private _feedbackText: string;
  declare private _feedbackKind: "" | "is-ok" | "is-warn" | "is-error";
  declare private _error: string | null;
  declare private _mediaUrls: Record<string, string>;
  declare private _lightbox: LightboxMedia | null;

  constructor() {
    super();
    const now = new Date();
    this._config = {};
    this._payload = null;
    this._selectedRunId = null;
    this._composerOpen = false;
    this._category = "note";
    this._noteText = "";
    this._noteTimestamp = "";
    this._photoMode = "none";
    this._filter = "all";
    this._newestFirst = true;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._calendarOpen = false;
    this._calendarYear = now.getFullYear();
    this._calendarMonth0 = now.getMonth();
    this._exportScope = "run";
    this._editRunOpen = false;
    this._runDraft = null;
    this._savingRun = false;
    this._editingEntry = null;
    this._confirmDeleteEntryId = null;
    this._confirmDeleteSnapshotPath = null;
    this._confirmLightboxDelete = false;
    this._capturingSnapshot = false;
    this._submitting = false;
    this._downloading = false;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._error = null;
    this._mediaUrls = {};
    this._lightbox = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this._onKeyDownBound);
    }
    if (this._payload?.found) {
      void this.updateComplete.then(() => {
        if (this.isConnected) {
          this._observeOrHydrateMedia();
        }
      });
    }
  }

  protected override updated(): void {
    if (this.isConnected && this._payload?.found) {
      this._observeOrHydrateMedia();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this._onKeyDownBound);
    }
    this._teardownMediaLoader();
  }

  private _teardownMediaLoader(): void {
    this._mediaLoader.teardown();
  }

  setConfig(config: JournalCardConfig): void {
    this._config = config || {};
    this._lastSignature = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._loadJournal(undefined, true);
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (!hass) return;
    const sig = this._stateSignature(hass);
    if (
      sig !== this._lastSignature ||
      (!this._payload && !this._loading && Date.now() >= this._retryAfterMs)
    ) {
      this._lastSignature = sig;
      void this._loadJournal();
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 6;
  }

  getGridOptions(): { columns: string; rows: string; min_columns: number } {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  private _stateSignature(hass: HomeAssistant): string {
    const lang = this._resolvedLang();
    const statusEid = this._payload?.status_entity_id || this._config.entity || "";
    const phaseEid = this._payload?.phase_entity_id || "";
    const st = statusEid ? hass.states?.[statusEid]?.state || "" : "";
    const ph = phaseEid ? hass.states?.[phaseEid]?.state || "" : "";
    return `${lang}|${this._selectedRunId || ""}|${st}|${ph}`;
  }

  private _syncCalendarAnchor(run: JournalRunSummary): void {
    const anchorIso = run.finished_at || run.started_at;
    const ms = anchorIso ? Date.parse(anchorIso) : Date.now();
    const d = Number.isFinite(ms) ? new Date(ms) : new Date();
    this._calendarYear = d.getFullYear();
    this._calendarMonth0 = d.getMonth();
  }

  private async _loadJournal(
    runIdOverride?: string | null,
    force = false,
  ): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") {
      return;
    }
    if (!force && this._loading && runIdOverride === undefined) {
      return;
    }
    const seq = ++this._fetchSeq;
    this._loading = true;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/journal",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) msg.growbox = this._config.growbox;
      if (this._config.entity) msg.entity_id = this._config.entity;
      const targetRunId =
        runIdOverride !== undefined ? runIdOverride : this._selectedRunId;
      if (targetRunId) msg.run_id = targetRunId;

      const payload = await this._hass.callWS<JournalPayload>(msg);
      if (seq !== this._fetchSeq) return;
      const prevRunId = this._payload?.selected_run?.run_id || null;
      const nextRunId = payload.selected_run?.run_id || null;
      if (prevRunId && nextRunId && prevRunId !== nextRunId) {
        this._teardownMediaLoader();
        this._selectedDateKey = null;
        this._selectedPhaseFilter = null;
        this._editRunOpen = false;
        this._editingEntry = null;
        this._confirmDeleteEntryId = null;
        this._confirmDeleteSnapshotPath = null;
      }
      this._payload = payload;
      this._error = null;
      this._retryAfterMs = 0;
      if (payload.found && payload.selected_run) {
        this._selectedRunId = payload.selected_run.run_id;
        if (!prevRunId || prevRunId !== nextRunId) {
          this._syncCalendarAnchor(payload.selected_run);
        }
        if (!payload.can_capture_snapshot_now && this._photoMode === "capture") {
          this._photoMode = "none";
        }
        if (!payload.has_latest_snapshot && this._photoMode === "latest") {
          this._photoMode = "none";
        }
        if (typeof IntersectionObserver !== "function") {
          this._hydrateMediaUrls(payload);
        }
      }
      if (this._hass) {
        this._lastSignature = this._stateSignature(this._hass);
      }
    } catch (err) {
      if (seq !== this._fetchSeq) return;
      this._error = extractHaErrorMessage(err);
      this._retryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._fetchSeq) {
        this._loading = false;
      }
    }
  }

  private _observeOrHydrateMedia(): void {
    this._mediaLoader.observeOrHydrate(this._payload);
  }

  private _hydrateMediaUrls(payload: JournalPayload): void {
    this._mediaLoader.hydratePayload(payload);
  }

  private _enqueueMediaFetch(
    path: string,
    opts?: { priority?: boolean; forceRefresh?: boolean },
  ): void {
    this._mediaLoader.enqueue(path, opts);
  }

  private _onImageError(path: string | null | undefined): void {
    this._mediaLoader.onImageError(path);
  }

  private _onRunSwitch(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    const nextRun = sel?.value || null;
    this._selectedRunId = nextRun;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._composerOpen = false;
    this._editRunOpen = false;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._editingEntry = null;
    this._confirmDeleteEntryId = null;
    this._confirmDeleteSnapshotPath = null;
    this._teardownMediaLoader();
    void this._loadJournal(nextRun, true);
  }

  private _toggleComposer(run: JournalRunSummary): void {
    this._composerOpen = !this._composerOpen;
    if (this._composerOpen) {
      this._editRunOpen = false;
      this._noteTimestamp =
        run.status === "completed"
          ? isoToDatetimeLocal(run.finished_at || run.started_at)
          : "";
      if (run.status === "completed") {
        this._photoMode = "none";
      }
    }
  }

  private _toggleEditRun(run: JournalRunSummary): void {
    this._editRunOpen = !this._editRunOpen;
    if (this._editRunOpen) {
      this._composerOpen = false;
      this._runDraft = {
        runName: run.run_name || "",
        cultivar: run.cultivar || "",
        breeder: run.breeder || "",
        geneticsType: run.genetics_type || "photoperiod",
        plantCount: run.plant_count != null ? String(run.plant_count) : "",
        substrateNote: run.substrate_note || "",
        dryYieldGrams:
          run.dry_yield_grams != null ? String(run.dry_yield_grams) : "",
      };
    }
  }

  private async _onSaveRunMetadata(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const run = payload?.selected_run;
    const draft = this._runDraft;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !draft || this._savingRun) return;

    this._savingRun = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const plantVal = draft.plantCount.trim();
      const yieldVal = draft.dryYieldGrams.trim();
      const serviceData: Record<string, unknown> = {
        run_id: run.run_id,
        run_name: draft.runName.trim(),
        cultivar: draft.cultivar.trim(),
        breeder: draft.breeder.trim(),
        genetics_type: draft.geneticsType || "photoperiod",
        substrate_note: draft.substrateNote.trim(),
        plant_count: plantVal === "" ? 0 : Math.max(0, Math.round(Number(plantVal))),
        dry_yield_grams: yieldVal === "" ? 0 : Math.max(0, Number(yieldVal)),
      };
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "update_run_metadata",
        target: { entity_id: entityId },
        service_data: serviceData,
        return_response: true,
      });
      this._editRunOpen = false;
      showToast(L.run_updated || "Run metadata saved.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error || "Could not save:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._savingRun = false;
    }
  }

  private async _onSubmitEntry(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const text = this._noteText.trim();
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !text || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const isoTs = datetimeLocalToIso(this._noteTimestamp);
      const isBackdatedOrArchived = run.status === "completed" || Boolean(isoTs);
      const serviceData: Record<string, unknown> = {
        text,
        category: this._category,
        attach_snapshot: !isBackdatedOrArchived && this._photoMode === "capture",
        use_latest_snapshot: !isBackdatedOrArchived && this._photoMode === "latest",
      };
      if (isoTs) {
        serviceData.timestamp = isoTs;
      }
      if (run.status === "completed") {
        serviceData.run_id = run.run_id;
      }

      const resp = (await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "add_journal_entry",
        target: { entity_id: entityId },
        service_data: serviceData,
        return_response: true,
      })) as Record<string, unknown> | undefined;

      const inner = (resp?.response ?? resp ?? {}) as Record<string, unknown>;
      const entryObj = (inner.entry ?? {}) as Record<string, unknown>;
      const snapStatus = String(entryObj.snapshot_status || "");

      this._noteText = "";
      this._noteTimestamp = "";
      this._photoMode = "none";
      this._composerOpen = false;

      if (snapStatus === "dark_period_flowering_guard") {
        const warnMsg =
          L.saved_photo_blocked_flower ||
          "Entry saved — live photo blocked during flowering dark period.";
        this._feedbackText = warnMsg;
        this._feedbackKind = "is-warn";
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "dark_period_guard") {
        const warnMsg =
          L.saved_photo_blocked_dark ||
          "Entry saved — live photo skipped during lights-off.";
        this._feedbackText = warnMsg;
        this._feedbackKind = "is-warn";
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "captured") {
        showToast(L.saved_with_photo || "Entry & photo saved.", {
          host: this,
          kind: "success",
        });
      } else if (snapStatus === "skipped_backdated" || isoTs) {
        showToast(L.saved_backdated || "Backdated journal entry saved.", {
          host: this,
          kind: "success",
        });
      } else {
        showToast(L.saved_ok || "Entry saved.", {
          host: this,
          kind: "success",
        });
      }

      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error || "Could not save entry:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private _startEditEntry(item: JournalTimelineItem): void {
    if (!item.entry_id) return;
    this._confirmDeleteEntryId = null;
    this._editingEntry = {
      entryId: item.entry_id,
      category: item.category || "note",
      text: item.text || "",
      timestampLocal: isoToDatetimeLocal(item.timestamp_utc),
    };
  }

  private async _onSaveEntryEdit(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const run = payload?.selected_run;
    const draft = this._editingEntry;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !draft || this._submitting) return;
    const trimmed = draft.text.trim();
    if (!trimmed) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const serviceData: Record<string, unknown> = {
        entry_id: draft.entryId,
        run_id: run.run_id,
        text: trimmed,
        category: draft.category,
      };
      const isoTs = datetimeLocalToIso(draft.timestampLocal);
      if (isoTs) {
        serviceData.timestamp = isoTs;
      }
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "update_journal_entry",
        target: { entity_id: entityId },
        service_data: serviceData,
        return_response: true,
      });
      this._editingEntry = null;
      showToast(L.entry_updated || "Journal entry updated.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error || "Could not save entry:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onDeleteEntry(entryId: string): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "delete_journal_entry",
        target: { entity_id: entityId },
        service_data: {
          entry_id: entryId,
          run_id: run.run_id,
        },
        return_response: true,
      });
      this._confirmDeleteEntryId = null;
      if (this._editingEntry?.entryId === entryId) {
        this._editingEntry = null;
      }
      showToast(L.entry_deleted || "Journal entry deleted.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.delete_error || "Delete failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onCaptureSnapshotNow(): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (
      !this._hass ||
      !entityId ||
      !run ||
      !payload?.can_capture_snapshot_now ||
      this._capturingSnapshot
    ) {
      return;
    }

    this._capturingSnapshot = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "capture_snapshot",
        target: { entity_id: entityId },
        service_data: { allow_dark: false },
        return_response: true,
      });
      showToast(L.snapshot_captured || "Snapshot captured.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.snapshot_capture_error || "Snapshot failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._capturingSnapshot = false;
    }
  }

  private async _onDeleteSnapshot(filePath: string): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !filePath || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "delete_snapshot",
        target: { entity_id: entityId },
        service_data: {
          file_path: filePath,
          run_id: run.run_id,
        },
        return_response: true,
      });
      this._confirmDeleteSnapshotPath = null;
      this._confirmLightboxDelete = false;
      if (this._lightbox?.filePath === filePath) {
        this._closeLightbox();
      }
      showToast(L.snapshot_deleted || "Photo deleted.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.delete_error || "Delete failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onDownloadReport(format: ReportFormat | "zip"): Promise<void> {
    const payload = this._payload;
    const entityId = payload?.status_entity_id || this._config.entity;
    const run = payload?.selected_run;
    const L = payload?.labels || {};
    if (!this._hass || !run || this._downloading) return;

    this._downloading = true;
    this._feedbackText = L.downloading || "Preparing report…";
    this._feedbackKind = "";
    try {
      const isAll = this._exportScope === "all" && (payload?.runs?.length ?? 0) > 1;
      const scope = isAll ? "all" : run.status === "active" ? "current" : run.run_id;
      let filename: string;
      if (format === "zip") {
        const zipUrl = isAll
          ? payload?.export_zip_all_url ||
            (payload?.entry_id
              ? `/api/kraut_control/export_zip/${payload.entry_id}/all`
              : "")
          : run.export_zip_url ||
            payload?.export_zip_url ||
            (payload?.entry_id
              ? `/api/kraut_control/export_zip/${payload.entry_id}/${run.run_id}`
              : "");
        const res = await downloadGrowZip(this._hass, {
          url: zipUrl,
          growboxName: payload.growbox || "Growbox",
          runSelection: scope,
        });
        filename = res.filename;
      } else {
        if (!entityId) return;
        const res = await downloadGrowReport(this._hass, {
          entityId,
          growboxName: payload.growbox || "Growbox",
          runSelection: scope,
          format,
        });
        filename = res.filename;
      }
      const doneMsg = (L.downloaded || "Downloaded {filename}").replace(
        "{filename}",
        filename,
      );
      this._feedbackText = "";
      this._feedbackKind = "";
      showToast(doneMsg, { host: this, kind: "success" });
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.download_error || "Download failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._downloading = false;
    }
  }

  private _setLightbox(media: LightboxMedia): void {
    if (!this._lightbox) {
      const active =
        (this.shadowRoot?.activeElement as HTMLElement | null) ||
        (typeof document !== "undefined"
          ? (document.activeElement as HTMLElement | null)
          : null);
      this._lightboxTrigger = active;
    }
    this._confirmLightboxDelete = false;
    this._lightbox = media;
    void this.updateComplete.then(() => {
      const closeBtn = this.shadowRoot?.querySelector(
        '[data-close-lightbox="true"]',
      ) as HTMLElement | null;
      closeBtn?.focus?.();
    });
  }

  private _closeLightbox(): void {
    this._lightbox = null;
    this._confirmLightboxDelete = false;
    const prev = this._lightboxTrigger;
    this._lightboxTrigger = null;
    if (prev && typeof prev.focus === "function") {
      void this.updateComplete.then(() => prev.focus());
    }
  }

  private _openSnapshotLightbox(index: number): void {
    const snaps = this._payload?.snapshots || [];
    const snap = snaps[index];
    if (!snap || !snap.image_url) return;
    this._enqueueMediaFetch(snap.image_url, { priority: true });
    const L = this._payload?.labels || {};
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(snap);
    const ts = formatJournalTimestamp(snap.captured_at, this._resolvedLang());
    this._setLightbox({
      path: snap.image_url,
      filePath: snap.file_path || null,
      title: `${dayPrefix} ${snap.run_day} · ${snap.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: index,
    });
  }

  private _openPhotoUrlLightbox(item: JournalTimelineItem): void {
    if (!item.image_url) return;
    const snaps = this._payload?.snapshots || [];
    const matchIdx = snaps.findIndex((s) => s.image_url === item.image_url);
    if (matchIdx >= 0) {
      this._openSnapshotLightbox(matchIdx);
      return;
    }
    this._enqueueMediaFetch(item.image_url, { priority: true });
    const L = this._payload?.labels || {};
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(item);
    const ts = formatJournalTimestamp(item.timestamp_utc, this._resolvedLang());
    this._setLightbox({
      path: item.image_url,
      filePath: item.file_path || item.snapshot_path || null,
      title: `${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: null,
    });
  }

  private _openTimelapseLightbox(run: JournalRunSummary): void {
    if (!run.timelapse_url) return;
    this._enqueueMediaFetch(run.timelapse_url, { priority: true });
    const L = this._payload?.labels || {};
    this._setLightbox({
      path: run.timelapse_url,
      filePath: null,
      title: `${L.timelapse_title || "Run Timelapse"} · ${run.run_id}`,
      subtitle: `${run.snapshot_count} ${L.photos_unit || "photos"}`,
      snapshotIndex: null,
    });
  }

  private _stepLightbox(delta: number): void {
    const cur = this._lightbox;
    const snaps = this._payload?.snapshots || [];
    if (!cur || cur.snapshotIndex == null || snaps.length < 2) return;
    const nextIdx = (cur.snapshotIndex + delta + snaps.length) % snaps.length;
    this._openSnapshotLightbox(nextIdx);
  }

  private _runOptionLabel(run: JournalRunSummary, L: Record<string, string>): string {
    const statusText =
      run.status === "active"
        ? L.status_active || "Active"
        : L.status_completed || "Archived";
    const namePart = run.run_name ? ` — ${run.run_name}` : "";
    return `${run.run_id}${namePart} (${statusText} · ${run.total_days} ${L.days_unit || "d"})`;
  }

  private _geneticsLabel(genetics: string | null | undefined, L: Record<string, string>): string | null {
    const norm = String(genetics || "").trim().toLowerCase();
    if (!norm) return null;
    if (norm === "autoflower") return L.genetics_autoflower || "Autoflower";
    if (norm === "photoperiod") return L.genetics_photoperiod || "Photoperiod";
    return genetics || null;
  }

  private _shiftCalendarMonth(delta: number): void {
    const d = new Date(this._calendarYear, this._calendarMonth0 + delta, 1);
    this._calendarYear = d.getFullYear();
    this._calendarMonth0 = d.getMonth();
  }

  private _toggleDaySelection(dateKey: string): void {
    this._selectedDateKey = this._selectedDateKey === dateKey ? null : dateKey;
  }

  private _togglePhaseSelection(phase: string): void {
    this._selectedPhaseFilter = this._selectedPhaseFilter === phase ? null : phase;
  }

  private _renderEditRunPanel(
    run: JournalRunSummary,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    return renderEditRunPanel({
      open: this._editRunOpen,
      draft: this._runDraft,
      saving: this._savingRun,
      run,
      labels: L,
      onClose: () => {
        this._editRunOpen = false;
      },
      onUpdateField: (key, value) => {
        if (!this._runDraft) return;
        this._runDraft = { ...this._runDraft, [key]: value };
      },
      onSubmit: (ev) => {
        void this._onSaveRunMetadata(ev);
      },
    });
  }

  private _renderComposer(
    payload: JournalPayload,
    run: JournalRunSummary,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    return renderComposer({
      open: this._composerOpen,
      payload,
      run,
      entityId: payload.status_entity_id || this._config.entity,
      category: this._category,
      noteText: this._noteText,
      noteTimestamp: this._noteTimestamp,
      photoMode: this._photoMode,
      submitting: this._submitting,
      labels: L,
      onClose: () => {
        this._composerOpen = false;
      },
      onCategoryChange: (catId) => {
        this._category = catId;
      },
      onNoteTextChange: (text) => {
        this._noteText = text;
      },
      onNoteTimestampChange: (ts) => {
        this._noteTimestamp = ts;
        if (ts.trim()) {
          this._photoMode = "none";
        }
      },
      onPhotoModeToggle: (mode) => {
        this._photoMode = this._photoMode === mode ? "none" : mode;
      },
      onSubmit: (ev) => {
        void this._onSubmitEntry(ev);
      },
    });
  }

  private _renderMacroTimeline(
    model: MacroTimelineModel,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    return renderMacroTimeline({
      model,
      lang: this._resolvedLang(),
      labels: L,
      calendarOpen: this._calendarOpen,
      calendarYear: this._calendarYear,
      calendarMonth0: this._calendarMonth0,
      selectedPhaseFilter: this._selectedPhaseFilter,
      selectedDateKey: this._selectedDateKey,
      onToggleCalendar: () => {
        this._calendarOpen = !this._calendarOpen;
      },
      onTogglePhase: (phase) => this._togglePhaseSelection(phase),
      onToggleDay: (dateKey) => this._toggleDaySelection(dateKey),
      onShiftCalendarMonth: (delta) => this._shiftCalendarMonth(delta),
    });
  }

  private _renderDaySummary(
    bucket: GrowDayBucket | undefined,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    return renderDaySummary({
      bucket,
      allSnapshots: this._payload?.snapshots || [],
      mediaUrls: this._mediaUrls,
      lang: this._resolvedLang(),
      labels: L,
      onClearDayFilter: () => {
        this._selectedDateKey = null;
      },
      onOpenSnapshot: (idx) => this._openSnapshotLightbox(idx),
      onImageError: (path) => this._onImageError(path),
    });
  }

  private _renderGallery(
    payload: JournalPayload,
    run: JournalRunSummary,
    snapshots: JournalSnapshotItem[],
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    return renderGallery({
      payload,
      run,
      snapshots,
      mediaUrls: this._mediaUrls,
      capturingSnapshot: this._capturingSnapshot,
      labels: L,
      onCaptureSnapshotNow: () => {
        void this._onCaptureSnapshotNow();
      },
      onOpenTimelapse: (r) => this._openTimelapseLightbox(r),
      onOpenSnapshot: (idx) => this._openSnapshotLightbox(idx),
      onImageError: (path) => this._onImageError(path),
    });
  }
  private _renderTimelineItem(
    item: JournalTimelineItem,
    payload: JournalPayload,
    L: Record<string, string>,
  ): TemplateResult {
    const lang = this._resolvedLang();
    const ts = formatJournalTimestamp(item.timestamp_utc, lang);
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(item);
    const thumbSrc = item.image_url ? this._mediaUrls[item.image_url] : null;

    if (item.kind === "phase") {
      const durText =
        item.duration_days != null
          ? `${item.duration_days} ${L.days_unit || "d"}`
          : L.phase_ongoing || "ongoing";
      return html`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:sprout-outline"></ha-icon>
                ${item.phase_label} · ${durText}
              </span>
              <span>${ts}</span>
            </div>
            ${item.custom_recipe_name
              ? html`<div class="jr-climate-line">
                  ${L.recipe_label || "Recipe"}: ${item.custom_recipe_name}
                </div>`
              : nothing}
          </div>
        </div>
      `;
    }

    if (item.kind === "snapshot") {
      const fp = item.file_path || "";
      const isConfirmingSnap = Boolean(fp) && this._confirmDeleteSnapshotPath === fp;
      return html`
        <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:camera-outline"></ha-icon>
                ${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}
              </span>
              <span class="jr-item-right">
                <span>${ts}</span>
                ${fp
                  ? html`
                      <button
                        type="button"
                        class="jr-icon-btn is-danger"
                        data-delete-snapshot=${fp}
                        aria-label=${L.delete_snapshot_btn || "Delete photo"}
                        title=${L.delete_snapshot_btn || "Delete photo"}
                        @click=${() => {
                          this._confirmDeleteSnapshotPath = isConfirmingSnap ? null : fp;
                        }}
                      >
                        <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                      </button>
                    `
                  : nothing}
              </span>
            </div>
            ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}
            ${isConfirmingSnap
              ? html`
                  <div class="jr-confirm-bar" data-confirm-delete-snapshot=${fp}>
                    <span>${L.confirm_delete_snapshot || "Delete this photo permanently?"}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${() => {
                          this._confirmDeleteSnapshotPath = null;
                        }}
                      >
                        ${L.cancel_btn || "Cancel"}
                      </button>
                      <button
                        type="button"
                        class="jr-chip-btn is-danger"
                        data-confirm-snapshot-yes=${fp}
                        ?disabled=${this._submitting}
                        @click=${() => this._onDeleteSnapshot(fp)}
                      >
                        ${L.confirm_yes || "Delete"}
                      </button>
                    </span>
                  </div>
                `
              : nothing}
          </div>
          ${item.image_url
            ? html`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${item.image_url}
                  aria-label=${L.open_photo || "Open photo"}
                  @click=${() => this._openPhotoUrlLightbox(item)}
                >
                  ${thumbSrc
                    ? html`<img
                        src=${thumbSrc}
                        alt=${item.phase_label}
                        @error=${() => this._onImageError(item.image_url)}
                      />`
                    : html`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
                </button>
              `
            : nothing}
        </div>
      `;
    }

    const catColor = CAT_COLORS[item.category || "note"] || "#607d8b";
    const entryId = item.entry_id || "";
    const isEditing = Boolean(entryId) && this._editingEntry?.entryId === entryId;
    const isConfirmingDel =
      Boolean(entryId) && this._confirmDeleteEntryId === entryId;
    const categories = payload.categories || [];

    return html`
      <div
        class="jr-item is-journal"
        style="--cat-color: ${catColor}"
        data-timeline-kind="journal"
        data-entry-id=${entryId || nothing}
      >
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <span class="jr-dot" style="--cat-color: ${catColor}"></span>
              ${item.category_label || item.category} · ${dayPrefix} ${item.run_day ?? 1} ·
              ${item.phase_label}
            </span>
            <span class="jr-item-right">
              <span>${ts}</span>
              ${entryId
                ? html`
                    <button
                      type="button"
                      class="jr-icon-btn"
                      data-edit-entry=${entryId}
                      aria-label=${L.edit_entry_btn || "Edit entry"}
                      title=${L.edit_entry_btn || "Edit entry"}
                      @click=${() => {
                        if (isEditing) {
                          this._editingEntry = null;
                        } else {
                          this._startEditEntry(item);
                        }
                      }}
                    >
                      <ha-icon icon="mdi:pencil-outline"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="jr-icon-btn is-danger"
                      data-delete-entry=${entryId}
                      aria-label=${L.delete_entry_btn || "Delete entry"}
                      title=${L.delete_entry_btn || "Delete entry"}
                      @click=${() => {
                        this._editingEntry = null;
                        this._confirmDeleteEntryId = isConfirmingDel ? null : entryId;
                      }}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    </button>
                  `
                : nothing}
            </span>
          </div>

          ${isEditing && this._editingEntry
            ? html`
                <form
                  class="jr-panel"
                  data-edit-entry-form=${entryId}
                  @submit=${this._onSaveEntryEdit}
                >
                  <div class="jr-cat-pills">
                    ${categories.map((cat) => {
                      const cColor = CAT_COLORS[cat.id] || "#607d8b";
                      const sel = this._editingEntry?.category === cat.id;
                      return html`
                        <button
                          type="button"
                          class="jr-cat-pill ${sel ? "is-selected" : ""}"
                          style="--cat-color: ${cColor}"
                          data-edit-cat=${cat.id}
                          @click=${() => {
                            if (this._editingEntry) {
                              this._editingEntry = {
                                ...this._editingEntry,
                                category: cat.id,
                              };
                            }
                          }}
                        >
                          <span class="jr-dot"></span>
                          ${cat.label}
                        </button>
                      `;
                    })}
                  </div>
                  <textarea
                    class="jr-textarea"
                    data-edit-text=${entryId}
                    maxlength="1000"
                    .value=${this._editingEntry.text}
                    @input=${(ev: Event) => {
                      if (this._editingEntry) {
                        this._editingEntry = {
                          ...this._editingEntry,
                          text: (ev.target as HTMLTextAreaElement).value,
                        };
                      }
                    }}
                  ></textarea>
                  <div class="jr-field">
                    <label>${L.date_time_label || "Date & time"}</label>
                    <input
                      class="jr-input"
                      type="datetime-local"
                      data-edit-ts=${entryId}
                      .value=${this._editingEntry.timestampLocal}
                      @input=${(ev: Event) => {
                        if (this._editingEntry) {
                          this._editingEntry = {
                            ...this._editingEntry,
                            timestampLocal: (ev.target as HTMLInputElement).value,
                          };
                        }
                      }}
                    />
                  </div>
                  <div class="jr-composer-foot">
                    <div class="jr-form-btns">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${() => {
                          this._editingEntry = null;
                        }}
                      >
                        ${L.cancel_btn || "Cancel"}
                      </button>
                      <button
                        type="submit"
                        class="jr-submit-btn"
                        data-save-entry-edit=${entryId}
                        ?disabled=${this._submitting || !this._editingEntry.text.trim()}
                      >
                        ${L.save_changes_btn || "Save changes"}
                      </button>
                    </div>
                  </div>
                </form>
              `
            : html`<div class="jr-item-text">${item.text}</div>`}

          ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}

          ${isConfirmingDel
            ? html`
                <div class="jr-confirm-bar" data-confirm-delete-entry=${entryId}>
                  <span>${L.confirm_delete_entry || "Delete this journal entry?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${() => {
                        this._confirmDeleteEntryId = null;
                      }}
                    >
                      ${L.cancel_btn || "Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-entry-yes=${entryId}
                      ?disabled=${this._submitting}
                      @click=${() => this._onDeleteEntry(entryId)}
                    >
                      ${L.confirm_yes || "Delete"}
                    </button>
                  </span>
                </div>
              `
            : nothing}
        </div>
        ${item.image_url
          ? html`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${item.image_url}
                aria-label=${L.open_photo || "Open photo"}
                @click=${() => this._openPhotoUrlLightbox(item)}
              >
                ${thumbSrc
                  ? html`<img
                      src=${thumbSrc}
                      alt=${item.phase_label}
                      @error=${() => this._onImageError(item.image_url)}
                    />`
                  : html`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
              </button>
            `
          : nothing}
      </div>
    `;
  }

  private _renderLightbox(L: Record<string, string>): TemplateResult | typeof nothing {
    return renderLightbox({
      lightbox: this._lightbox,
      snapshots: this._payload?.snapshots || [],
      mediaUrls: this._mediaUrls,
      confirmDelete: this._confirmLightboxDelete,
      submitting: this._submitting,
      labels: L,
      onClose: () => this._closeLightbox(),
      onToggleConfirmDelete: () => {
        this._confirmLightboxDelete = !this._confirmLightboxDelete;
      },
      onCancelDelete: () => {
        this._confirmLightboxDelete = false;
      },
      onConfirmDelete: (filePath) => {
        void this._onDeleteSnapshot(filePath);
      },
      onStep: (delta) => this._stepLightbox(delta),
      onImageError: (path) => this._onImageError(path),
    });
  }
  protected override render(): TemplateResult {
    const payload = this._payload;
    const L = payload?.labels || {};
    const showHeader = this._config.show_header !== false;

    if (this._error) {
      return html`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;
    }
    if (!payload) {
      return html`<ha-card><div class="jr-empty">${L.loading || "Loading journal…"}</div></ha-card>`;
    }
    if (!payload.found || !payload.selected_run) {
      return html`
        <ha-card>
          <div class="jr-empty">
            ${payload.empty_message || L.empty_no_growbox || "No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;
    }

    const run = payload.selected_run;
    const runs = payload.runs || [run];
    const macro = buildMacroTimeline(
      run,
      payload.phases,
      payload.snapshots,
      payload.timeline,
    );
    const activeDayBucket = this._selectedDateKey
      ? macro.daysByDate.get(this._selectedDateKey)
      : undefined;

    const allItems = payload.timeline || [];
    const filtered = allItems.filter((item) => {
      if (this._filter !== "all" && item.kind !== this._filter) return false;
      if (
        this._selectedPhaseFilter &&
        item.phase !== this._selectedPhaseFilter
      ) {
        return false;
      }
      if (
        this._selectedDateKey &&
        toLocalDateKey(item.timestamp_utc) !== this._selectedDateKey
      ) {
        return false;
      }
      return true;
    });
    const ordered = this._newestFirst ? filtered : [...filtered].reverse();

    const exportDisabled = this._downloading || !(payload.status_entity_id || this._config.entity);
    const zipAvailable = Boolean(
      run.export_zip_url || payload.export_zip_url || payload.entry_id,
    );
    const geneticsLabel = this._geneticsLabel(run.genetics_type, L);
    const isAuto = String(run.genetics_type || "").trim().toLowerCase() === "autoflower";

    const metaParts: TemplateResult[] = [];
    if (run.cultivar) {
      metaParts.push(html`<span class="jr-meta-item"><strong>${run.cultivar}</strong></span>`);
    }
    if (run.breeder) {
      metaParts.push(html`<span class="jr-meta-item">${run.breeder}</span>`);
    }
    if (typeof run.plant_count === "number" && run.plant_count > 0) {
      metaParts.push(
        html`<span class="jr-meta-item">${run.plant_count} ${L.plants_unit || "plants"}</span>`,
      );
    }
    if (run.substrate_note) {
      metaParts.push(html`<span class="jr-meta-item">${run.substrate_note}</span>`);
    }

    const selectedPhaseLabel = this._selectedPhaseFilter
      ? macro.segments.find((s) => s.phase === this._selectedPhaseFilter)?.phaseLabel ||
        this._selectedPhaseFilter
      : null;

    return html`
      <ha-card>
        ${showHeader
          ? html`
              <div class="jr-header">
                <div class="jr-title">
                  <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  ${L.title || "Grow Journal & Timeline"} · ${payload.growbox}
                </div>
              </div>
            `
          : nothing}

        <div class="jr-toolbar">
          <div class="jr-run-controls">
            <select
              class="jr-select kc-select"
              id="jr-run-select"
              aria-label=${L.run_switcher_label || "Select grow run"}
              .value=${run.run_id}
              @change=${this._onRunSwitch}
            >
              ${runs.map(
                (item) => html`
                  <option value=${item.run_id} ?selected=${item.run_id === run.run_id}>
                    ${this._runOptionLabel(item, L)}
                  </option>
                `,
              )}
            </select>

            <button
              type="button"
              class="jr-chip-btn ${this._editRunOpen ? "is-active" : ""}"
              data-toggle-edit-run="true"
              aria-expanded=${this._editRunOpen ? "true" : "false"}
              @click=${() => this._toggleEditRun(run)}
            >
              <ha-icon icon="mdi:pencil-outline"></ha-icon>
              ${L.edit_run_btn || "Edit run"}
            </button>
          </div>

          <div class="jr-actions-right">
            <button
              type="button"
              class="jr-chip-btn is-primary"
              data-toggle-composer="true"
              aria-expanded=${this._composerOpen ? "true" : "false"}
              @click=${() => this._toggleComposer(run)}
            >
              <ha-icon icon=${this._composerOpen ? "mdi:minus" : "mdi:plus"}></ha-icon>
              ${L.new_entry_btn || "New entry"}
            </button>

            <div class="jr-dl-group">
              ${runs.length > 1
                ? html`
                    <button
                      type="button"
                      class="jr-chip-btn ${this._exportScope === "all" ? "is-active" : ""}"
                      data-export-scope="true"
                      aria-pressed=${this._exportScope === "all" ? "true" : "false"}
                      @click=${() => {
                        this._exportScope = this._exportScope === "all" ? "run" : "all";
                      }}
                    >
                      ${this._exportScope === "all"
                        ? L.export_scope_all || "All runs"
                        : L.export_scope_run || "This run"}
                    </button>
                  `
                : nothing}
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="markdown"
                ?disabled=${exportDisabled}
                @click=${() => this._onDownloadReport("markdown")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                MD
              </button>
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="json"
                ?disabled=${exportDisabled}
                @click=${() => this._onDownloadReport("json")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                JSON
              </button>
              ${zipAvailable
                ? html`
                    <button
                      type="button"
                      class="jr-chip-btn"
                      data-journal-export="zip"
                      ?disabled=${this._downloading}
                      @click=${() => this._onDownloadReport("zip")}
                    >
                      <ha-icon icon="mdi:folder-zip-outline"></ha-icon>
                      ${L.export_zip_btn || "ZIP"}
                    </button>
                    <kc-tooltip
                      label=${L.export_zip_btn || "ZIP"}
                      text=${L.export_zip_tooltip ||
                        "ZIP bundle with Markdown, JSON, photos & timelapse"}
                    ></kc-tooltip>
                  `
                : nothing}
            </div>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${run.status === "active" ? "is-active-run" : ""}">
            <ha-icon
              icon=${run.status === "active"
                ? "mdi:check-circle-outline"
                : "mdi:archive-check-outline"}
            ></ha-icon>
            ${run.status === "active"
              ? run.active_phase_label || L.status_active || "Active"
              : L.status_completed || "Archived"}
          </span>
          ${geneticsLabel
            ? html`
                <span
                  class="jr-kpi is-genetics ${isAuto ? "is-auto" : ""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(run.genetics_type || "")}
                >
                  <ha-icon
                    icon=${isAuto ? "mdi:sprout" : "mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${geneticsLabel}
                </span>
              `
            : nothing}
          <span class="jr-kpi">${L.day_prefix || "Day"} ${run.total_days}</span>
          ${run.flower_days > 0
            ? html`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:flower-outline"></ha-icon>
                  ${run.flower_days} ${L.days_unit || "d"}
                </span>
              `
            : nothing}
          <span class="jr-kpi">
            <ha-icon icon="mdi:flash-outline"></ha-icon>
            ${run.total_energy_kwh} kWh
          </span>
          ${typeof run.dry_yield_grams === "number" && run.dry_yield_grams > 0
            ? html`
                <span class="jr-kpi" data-yield-badge="true">
                  <ha-icon icon="mdi:scale-balance"></ha-icon>
                  ${run.dry_yield_grams} ${L.yield_unit || "g dry"}
                </span>
              `
            : nothing}
          ${typeof run.yield_grams_per_kwh === "number" &&
          Number.isFinite(run.yield_grams_per_kwh)
            ? html`
                <span class="jr-kpi is-efficiency" data-efficiency-badge="true">
                  ${run.yield_grams_per_kwh.toFixed(2)} g/kWh
                </span>
              `
            : nothing}
          ${run.average_stability_score != null
            ? html`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:shield-check-outline"></ha-icon>
                  ${run.average_stability_score}%
                </span>
              `
            : nothing}
          <span class="jr-kpi">
            <ha-icon icon="mdi:note-text-outline"></ha-icon>
            ${run.journal_count}
          </span>
          <span class="jr-kpi">
            <ha-icon icon="mdi:camera-outline"></ha-icon>
            ${run.snapshot_count}
          </span>
        </div>

        ${metaParts.length
          ? html`<div class="jr-meta-line" data-run-meta-line="true">${metaParts}</div>`
          : nothing}

        ${this._renderEditRunPanel(run, L)}
        ${this._renderComposer(payload, run, L)}

        ${this._feedbackText &&
        (this._feedbackKind === "is-error" || this._feedbackKind === "is-warn")
          ? html`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind === "is-error" ? "alert" : "status"}
            >
              <span>${this._feedbackText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${() => {
                  this._feedbackText = "";
                  this._feedbackKind = "";
                }}
              >
                ✕
              </button>
            </div>`
          : this._feedbackText
            ? html`<div class="jr-feedback ${this._feedbackKind}" role="status">
                ${this._feedbackText}
              </div>`
            : nothing}

        ${this._renderMacroTimeline(macro, L)}
        ${this._renderDaySummary(activeDayBucket, L)}

        ${run.notes
          ? html`<div class="jr-run-notes">
              <strong>${L.closing_notes || "Closing notes"}:</strong> ${run.notes}
            </div>`
          : nothing}

        ${this._renderGallery(payload, run, payload.snapshots || [], L)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${(
              [
                ["all", L.filter_all || "All"],
                ["journal", L.filter_notes || "Notes"],
                ["phase", L.filter_phases || "Phases"],
                ["snapshot", L.filter_photos || "Photos"],
              ] as const
            ).map(
              ([key, label]) => html`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter === key ? "is-active" : ""}"
                  data-filter=${key}
                  aria-pressed=${this._filter === key ? "true" : "false"}
                  @click=${() => {
                    this._filter = key;
                  }}
                >
                  ${label}
                </button>
              `,
            )}
            ${selectedPhaseLabel
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn is-active"
                    data-clear-phase-filter="true"
                    @click=${() => {
                      this._selectedPhaseFilter = null;
                    }}
                  >
                    ${selectedPhaseLabel} ✕
                  </button>
                `
              : nothing}
          </div>
          <button
            type="button"
            class="jr-chip-btn"
            data-toggle-sort="true"
            aria-pressed=${this._newestFirst ? "true" : "false"}
            @click=${() => {
              this._newestFirst = !this._newestFirst;
            }}
          >
            ${this._newestFirst ? `↓ ${L.sort_newest || "Newest"}` : `↑ ${L.sort_oldest || "Oldest"}`}
          </button>
        </div>

        ${ordered.length
          ? html`
              <div class="jr-timeline">
                ${ordered.map((item) => this._renderTimelineItem(item, payload, L))}
              </div>
            `
          : html`<div class="jr-empty">${L.empty_timeline || "No journal entries or milestones yet."}</div>`}
      </ha-card>
      ${this._renderLightbox(L)}
    `;
  }
}

defineElementOnce("kraut-control-journal-card", KrautControlJournalCard);

registerCustomCard({
  type: "kraut-control-journal-card",
  name: "KrautControl Grow Journal & Photo Timeline",
  description:
    "Run switcher, editable run metadata, backdatable grow notes with automatic climate context, two-level interactive phase/calendar timeline, authenticated camera snapshot gallery, and MD/JSON/ZIP downloads.",
  preview: true,
});
