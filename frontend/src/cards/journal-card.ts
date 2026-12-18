/**
 * Grow Journal & Interactive Timeline Card (`custom:kraut-control-journal-card`).
 *
 * Capabilities:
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
import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { JOURNAL_CARD_I18N, type JournalCardI18nKey } from "../generated/card_i18n.ts";
import {
  addJournalEntryService,
  captureSnapshotService,
  deleteJournalEntryService,
  deleteSnapshotService,
  saveRunMetadataService,
  updateJournalEntryService,
} from "../journal/actions.ts";
import {
  type EntryEditDraft,
  type ExportScope,
  formatClimateContext,
  formatJournalTimestamp,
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
import { renderTimelineItem } from "../journal/render_items.ts";
import { renderComposer, renderEditRunPanel, renderLightbox } from "../journal/render_panels.ts";
import {
  renderDaySummary,
  renderGallery,
  renderMacroTimeline,
} from "../journal/render_timeline.ts";
import { JOURNAL_CARD_STYLES } from "../journal/styles.ts";
import {
  buildMacroTimeline,
  type GrowDayBucket,
  isoToDatetimeLocal,
  type MacroTimelineModel,
  toLocalDateKey,
} from "../journal/timeline.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { downloadGrowReport, downloadGrowZip } from "../report_download.ts";
import { KC_ALERT_STYLES, KC_SELECT_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  ReportFormat,
} from "../types.ts";
import { resolveCardLabels, resolveCardLang } from "./shared.ts";

export type { ExportScope, JournalCardConfig, PhotoAttachMode, TimelineFilter };
export {
  formatClimateContext,
  formatJournalTimestamp,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
};

export class KrautControlJournalCard extends LitElement {
  static override styles = [KC_TOKENS, KC_SELECT_STYLES, KC_ALERT_STYLES, JOURNAL_CARD_STYLES];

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
  private _lastPushKey = "";
  private _lastPushConnection: HomeAssistant["connection"] | null = null;
  private _retryAfterMs = 0;
  private _macroCachePayload: JournalPayload | null = null;
  private _macroCacheModel: MacroTimelineModel | null = null;
  private _wsSub: WsSubscriptionController<JournalPayload>;
  private readonly _mediaLoader: JournalMediaLoader = new JournalMediaLoader({
    getHass: () => this._hass,
    isConnected: () => this.isConnected,
    getShadowRoot: () => this.shadowRoot,
    // Pin the currently open Lightbox image against LRU Blob-URL eviction.
    getProtectedPath: () => this._lightbox?.path ?? null,
    getMediaUrls: () => this._mediaUrls,
    setMediaUrls: (urls) => {
      this._mediaUrls = urls;
    },
  });
  private _lightboxTrigger: HTMLElement | null = null;
  private _onKeyDownBound = (ev: KeyboardEvent): void => {
    if (!this._lightbox) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      // First Escape cancels delete confirmation instead of dismissing the entire Lightbox.
      if (this._confirmLightboxDelete) {
        this._confirmLightboxDelete = false;
        return;
      }
      this._closeLightbox();
      return;
    }
    if (ev.key === "Tab") {
      this._trapLightboxFocus(ev);
      return;
    }
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.key === "ArrowLeft" && this._lightbox.snapshotIndex != null) {
      ev.preventDefault();
      this._stepLightbox(-1);
    } else if (ev.key === "ArrowRight" && this._lightbox.snapshotIndex != null) {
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
    this._wsSub = new WsSubscriptionController<JournalPayload>(this, {
      subscribeType: "kraut_control/subscribe_journal",
      fallbackType: "kraut_control/journal",
      onData: (payload) => {
        this._applyJournalPayload(payload);
        this._loading = false;
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 15_000;
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this._onKeyDownBound);
    }
    // HA view switches detach/re-attach existing card instances; re-attach media observers.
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
    // Cancel in-flight fetches, clear push state, and revoke Blob URLs on detach.
    this._fetchSeq += 1;
    this._loading = false;
    this._lastPushKey = "";
    this._lastPushConnection = null;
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
    // Mirror disconnect teardown when hass is cleared before detach (e.g. HA teardown or tests).
    if (!hass) {
      this._fetchSeq += 1;
      this._loading = false;
      this._lastPushKey = "";
      this._lastPushConnection = null;
      this._wsSub.sync(null, "", {});
      this._teardownMediaLoader();
      return;
    }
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

  private _labels(): Readonly<Record<JournalCardI18nKey, string>> {
    return resolveCardLabels(JOURNAL_CARD_I18N, this._resolvedLang(), this._payload?.labels);
  }

  // Gate reloads on growbox-relevant fields; HA replaces the hass object on every entity update.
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

  private _getMacroTimeline(payload: JournalPayload, run: JournalRunSummary): MacroTimelineModel {
    if (this._macroCachePayload === payload && this._macroCacheModel) {
      return this._macroCacheModel;
    }
    const model = buildMacroTimeline(run, payload.phases, payload.snapshots, payload.timeline);
    this._macroCachePayload = payload;
    this._macroCacheModel = model;
    return model;
  }

  private _resetRunScopedState(): void {
    this._composerOpen = false;
    this._noteText = "";
    this._noteTimestamp = "";
    this._photoMode = "none";
    this._editRunOpen = false;
    this._runDraft = null;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._editingEntry = null;
    this._confirmDeleteEntryId = null;
    this._confirmDeleteSnapshotPath = null;
    this._lightbox = null;
    this._confirmLightboxDelete = false;
    this._lightboxTrigger = null;
  }

  // Reconcile local UI state against fresh push payloads (e.g. deletions from another client).
  private _reconcileUiState(payload: JournalPayload, run: JournalRunSummary): void {
    const macro = this._getMacroTimeline(payload, run);
    const timeline = payload.timeline || [];
    const snapshots = payload.snapshots || [];

    if (this._selectedDateKey && !macro.daysByDate.has(this._selectedDateKey)) {
      this._selectedDateKey = null;
    }
    if (
      this._selectedPhaseFilter &&
      !macro.segments.some((seg) => seg.phase === this._selectedPhaseFilter) &&
      !timeline.some((item) => item.phase === this._selectedPhaseFilter)
    ) {
      this._selectedPhaseFilter = null;
    }
    if (
      this._editingEntry &&
      !timeline.some(
        (item) => item.kind === "journal" && item.entry_id === this._editingEntry?.entryId,
      )
    ) {
      this._editingEntry = null;
    }
    if (
      this._confirmDeleteEntryId &&
      !timeline.some(
        (item) => item.kind === "journal" && item.entry_id === this._confirmDeleteEntryId,
      )
    ) {
      this._confirmDeleteEntryId = null;
    }
    if (
      this._confirmDeleteSnapshotPath &&
      !snapshots.some((snap) => snap.file_path === this._confirmDeleteSnapshotPath) &&
      !timeline.some((item) => item.file_path === this._confirmDeleteSnapshotPath)
    ) {
      this._confirmDeleteSnapshotPath = null;
    }
    if (this._lightbox) {
      const lb = this._lightbox;
      // Re-index open Lightbox when snapshots shift so ArrowLeft/ArrowRight stay anchored.
      if (lb.snapshotIndex != null) {
        const nextIdx = snapshots.findIndex(
          (snap) =>
            (lb.filePath && snap.file_path === lb.filePath) ||
            (snap.image_url && snap.image_url === lb.path),
        );
        if (nextIdx < 0) {
          this._closeLightbox();
        } else if (nextIdx !== lb.snapshotIndex) {
          this._lightbox = { ...lb, snapshotIndex: nextIdx };
        }
      } else if (lb.filePath) {
        const stillExists =
          snapshots.some((snap) => snap.file_path === lb.filePath) ||
          timeline.some(
            (item) => item.file_path === lb.filePath || item.snapshot_path === lb.filePath,
          );
        if (!stillExists) {
          this._closeLightbox();
        }
      }
    }
  }

  private _applyJournalPayload(payload: JournalPayload): void {
    const prevRunId = this._payload?.selected_run?.run_id || null;
    const nextRunId = payload.selected_run?.run_id || null;
    if (prevRunId && nextRunId && prevRunId !== nextRunId) {
      this._teardownMediaLoader();
      this._resetRunScopedState();
    }
    this._macroCachePayload = null;
    this._macroCacheModel = null;
    this._payload = payload;
    this._error = null;
    this._retryAfterMs = 0;
    if (payload.found && payload.selected_run) {
      this._selectedRunId = payload.selected_run.run_id;
      // Only re-anchor the calendar on initial load or run switch so user browsing persists.
      if (!prevRunId || prevRunId !== nextRunId) {
        this._syncCalendarAnchor(payload.selected_run);
      }
      if (!payload.can_capture_snapshot_now && this._photoMode === "capture") {
        this._photoMode = "none";
      }
      if (!payload.has_latest_snapshot && this._photoMode === "latest") {
        this._photoMode = "none";
      }
      this._reconcileUiState(payload, payload.selected_run);
      // Eager fallback without IntersectionObserver; otherwise updated() hooks lazy loading.
      if (typeof IntersectionObserver !== "function") {
        this._hydrateMediaUrls(payload);
      }
    }
    // Sync signature after applying payload so the next hass tick skips a redundant load.
    if (this._hass) {
      this._lastSignature = this._stateSignature(this._hass);
    }
  }

  private async _syncPushSubscription(runIdOverride?: string | null, force = false): Promise<void> {
    if (!this._hass?.connection?.subscribeMessage) return;
    const lang = this._resolvedLang();
    const rawRunId = runIdOverride !== undefined ? runIdOverride : this._selectedRunId;
    const activeRunId =
      this._payload?.runs?.find((item) => item.status === "active")?.run_id ||
      (this._payload?.selected_run?.status === "active" ? this._payload.selected_run.run_id : null);
    // Omit run_id when viewing the active run so the push stream follows future run rollovers.
    const targetRunId = rawRunId && activeRunId && rawRunId === activeRunId ? null : rawRunId;
    const params: Record<string, unknown> = { language: lang };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    if (targetRunId) params.run_id = targetRunId;
    const key = `${lang}|${this._config.growbox || ""}|${this._config.entity || ""}|${targetRunId || ""}`;
    const conn = this._hass.connection;
    const changed = key !== this._lastPushKey || conn !== this._lastPushConnection;
    this._lastPushKey = key;
    this._lastPushConnection = conn;
    this._wsSub.sync(this._hass, key, params);
    // Only force-refresh when sync() did not already resubscribe, avoiding duplicate fetches.
    if (force && !changed) {
      await this._wsSub.refresh();
    }
  }

  private async _loadJournal(runIdOverride?: string | null, force = false): Promise<void> {
    if (this._hass?.connection?.subscribeMessage) {
      await this._syncPushSubscription(runIdOverride, force);
      return;
    }
    this._lastPushKey = "";
    this._lastPushConnection = null;
    if (!this._hass || typeof this._hass.callWS !== "function") {
      return;
    }
    if (!force && this._loading && runIdOverride === undefined) {
      return;
    }
    // Sequence guard drops stale responses if a newer load or disconnect occurred mid-flight.
    const seq = ++this._fetchSeq;
    this._loading = true;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/journal",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) msg.growbox = this._config.growbox;
      if (this._config.entity) msg.entity_id = this._config.entity;
      const targetRunId = runIdOverride !== undefined ? runIdOverride : this._selectedRunId;
      if (targetRunId) msg.run_id = targetRunId;

      const payload = await this._hass.callWS<JournalPayload>(msg);
      if (seq !== this._fetchSeq) return;
      this._applyJournalPayload(payload);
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

  // Guard post-await UI updates so responses for a switched-away run do not clobber active state.
  private _isActiveMutationTarget(runId: string): boolean {
    return this.isConnected && (this._selectedRunId === null || this._selectedRunId === runId);
  }

  private _onRunSwitch(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    const nextRun = sel?.value || null;
    this._selectedRunId = nextRun;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._resetRunScopedState();
    this._teardownMediaLoader();
    void this._loadJournal(nextRun, true);
  }

  private _toggleComposer(run: JournalRunSummary): void {
    this._composerOpen = !this._composerOpen;
    if (this._composerOpen) {
      this._editRunOpen = false;
      this._noteTimestamp =
        run.status === "completed" ? isoToDatetimeLocal(run.finished_at || run.started_at) : "";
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
        dryYieldGrams: run.dry_yield_grams != null ? String(run.dry_yield_grams) : "",
      };
    }
  }

  private async _onSaveRunMetadata(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const run = payload?.selected_run;
    const draft = this._runDraft;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = this._labels();
    if (!this._hass || !entityId || !run || !draft || this._savingRun) return;

    this._savingRun = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await saveRunMetadataService(this._hass, entityId, run.run_id, draft);
      if (!this.isConnected) return;
      showToast(L.run_updated, {
        host: this,
        kind: "success",
      });
      if (!this._isActiveMutationTarget(run.run_id)) return;
      this._editRunOpen = false;
      this._runDraft = null;
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.run_id)) return;
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error} ${msg}`;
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
    const L = this._labels();
    if (!this._hass || !entityId || !run || !text || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const { snapshotStatus: snapStatus, isoTimestamp: isoTs } = await addJournalEntryService(
        this._hass,
        entityId,
        {
          runId: run.run_id,
          isArchivedRun: run.status === "completed",
          text,
          category: this._category,
          noteTimestamp: this._noteTimestamp,
          photoMode: this._photoMode,
        },
      );

      if (!this.isConnected) return;
      const stillActiveRun = this._isActiveMutationTarget(run.run_id);
      if (stillActiveRun) {
        this._noteText = "";
        this._noteTimestamp = "";
        this._photoMode = "none";
        this._composerOpen = false;
      }

      if (snapStatus === "dark_period_flowering_guard") {
        const warnMsg = L.saved_photo_blocked_flower;
        if (stillActiveRun) {
          this._feedbackText = warnMsg;
          this._feedbackKind = "is-warn";
        }
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "dark_period_guard") {
        const warnMsg = L.saved_photo_blocked_dark;
        if (stillActiveRun) {
          this._feedbackText = warnMsg;
          this._feedbackKind = "is-warn";
        }
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "captured") {
        showToast(L.saved_with_photo, {
          host: this,
          kind: "success",
        });
      } else if (snapStatus === "skipped_backdated" || isoTs) {
        showToast(L.saved_backdated, {
          host: this,
          kind: "success",
        });
      } else {
        showToast(L.saved_ok, {
          host: this,
          kind: "success",
        });
      }

      if (stillActiveRun) {
        await this._loadJournal(run.run_id, true);
      }
    } catch (err) {
      if (!this._isActiveMutationTarget(run.run_id)) return;
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error} ${msg}`;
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
    const L = this._labels();
    if (!this._hass || !entityId || !run || !draft || this._submitting) return;
    const trimmed = draft.text.trim();
    if (!trimmed) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await updateJournalEntryService(this._hass, entityId, run.run_id, draft, trimmed);
      if (!this.isConnected) return;
      showToast(L.entry_updated, {
        host: this,
        kind: "success",
      });
      if (!this._isActiveMutationTarget(run.run_id)) return;
      this._editingEntry = null;
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.run_id)) return;
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onDeleteEntry(entryId: string): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = this._labels();
    if (!this._hass || !entityId || !run || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await deleteJournalEntryService(this._hass, entityId, run.run_id, entryId);
      if (!this.isConnected) return;
      showToast(L.entry_deleted, {
        host: this,
        kind: "success",
      });
      if (!this._isActiveMutationTarget(run.run_id)) return;
      this._confirmDeleteEntryId = null;
      if (this._editingEntry?.entryId === entryId) {
        this._editingEntry = null;
      }
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.run_id)) return;
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.delete_error} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onCaptureSnapshotNow(): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = this._labels();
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
      await captureSnapshotService(this._hass, entityId);
      if (!this.isConnected) return;
      showToast(L.snapshot_captured, {
        host: this,
        kind: "success",
      });
      if (!this._isActiveMutationTarget(run.run_id)) return;
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.run_id)) return;
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.snapshot_capture_error} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._capturingSnapshot = false;
    }
  }

  private async _onDeleteSnapshot(filePath: string): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = this._labels();
    if (!this._hass || !entityId || !run || !filePath || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await deleteSnapshotService(this._hass, entityId, run.run_id, filePath);
      if (!this.isConnected) return;
      showToast(L.snapshot_deleted, {
        host: this,
        kind: "success",
      });
      if (!this._isActiveMutationTarget(run.run_id)) return;
      this._confirmDeleteSnapshotPath = null;
      this._confirmLightboxDelete = false;
      if (this._lightbox?.filePath === filePath) {
        this._closeLightbox();
      }
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.run_id)) return;
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.delete_error} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onDownloadReport(format: ReportFormat | "zip"): Promise<void> {
    const payload = this._payload;
    const entityId = payload?.status_entity_id || this._config.entity;
    const run = payload?.selected_run;
    const L = this._labels();
    if (!this._hass || !run || this._downloading) return;

    this._downloading = true;
    this._feedbackText = L.downloading;
    this._feedbackKind = "";
    try {
      // "all" only applies with multiple runs; backend expects "current" for an active single run.
      const isAll = this._exportScope === "all" && (payload?.runs?.length ?? 0) > 1;
      const scope = isAll ? "all" : run.status === "active" ? "current" : run.run_id;
      let filename: string;
      if (format === "zip") {
        const zipUrl = isAll
          ? payload?.export_zip_all_url ||
            (payload?.entry_id ? `/api/kraut_control/export_zip/${payload.entry_id}/all` : "")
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
      const doneMsg = L.downloaded.replace("{filename}", filename);
      this._feedbackText = "";
      this._feedbackKind = "";
      showToast(doneMsg, { host: this, kind: "success" });
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.download_error} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._downloading = false;
    }
  }

  private _setLightbox(media: LightboxMedia): void {
    // Save trigger only on initial open; check shadowRoot first due to Shadow DOM retargeting.
    if (!this._lightbox) {
      const active =
        (this.shadowRoot?.activeElement as HTMLElement | null) ||
        (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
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

  private _trapLightboxFocus(ev: KeyboardEvent): void {
    const dialog = this.shadowRoot?.querySelector<HTMLElement>(".jr-lightbox-dialog");
    if (!dialog) return;
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
    if (!focusables.length) {
      ev.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    // Must read shadowRoot.activeElement; document.activeElement stops at the custom element host.
    const active = this.shadowRoot?.activeElement as HTMLElement | null;
    if (ev.shiftKey) {
      if (!active || active === first || !dialog.contains(active)) {
        ev.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialog.contains(active)) {
      ev.preventDefault();
      first.focus();
    }
  }

  private _closeLightbox(): void {
    this._lightbox = null;
    this._confirmLightboxDelete = false;
    const prev = this._lightboxTrigger;
    this._lightboxTrigger = null;
    // Restore focus after dialog unmount, falling back if the original trigger was deleted.
    void this.updateComplete.then(() => {
      if (prev?.isConnected && typeof prev.focus === "function") {
        prev.focus();
        return;
      }
      const fallback = this.shadowRoot?.querySelector<HTMLElement>(
        '[data-capture-snapshot="true"], #jr-run-select, [data-toggle-composer="true"]',
      );
      fallback?.focus?.();
    });
  }

  private _openSnapshotLightbox(index: number): void {
    const snaps = this._payload?.snapshots || [];
    const snap = snaps[index];
    if (!snap?.image_url) return;
    this._enqueueMediaFetch(snap.image_url, { priority: true });
    const L = this._labels();
    const dayPrefix = L.day_prefix;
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
    const L = this._labels();
    const dayPrefix = L.day_prefix;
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
    const L = this._labels();
    this._setLightbox({
      path: run.timelapse_url,
      filePath: null,
      title: `${L.timelapse_title} · ${run.run_id}`,
      subtitle: `${run.snapshot_count} ${L.photos_unit}`,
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

  private _runOptionLabel(
    run: JournalRunSummary,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): string {
    const statusText = run.status === "active" ? L.status_active : L.status_completed;
    const namePart = run.run_name ? ` — ${run.run_name}` : "";
    return `${run.run_id}${namePart} (${statusText} · ${run.total_days} ${L.days_unit})`;
  }

  private _geneticsLabel(
    genetics: string | null | undefined,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): string | null {
    const norm = String(genetics || "")
      .trim()
      .toLowerCase();
    if (!norm) return null;
    if (norm === "autoflower") return L.genetics_autoflower;
    if (norm === "photoperiod") return L.genetics_photoperiod;
    return genetics || null;
  }

  private _shiftCalendarMonth(delta: number): void {
    // Anchor to day 1 so shifting from month-end (e.g. Jan 31) avoids JS Date month rollover.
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
    L: Readonly<Record<JournalCardI18nKey, string>>,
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
    L: Readonly<Record<JournalCardI18nKey, string>>,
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
    L: Readonly<Record<JournalCardI18nKey, string>>,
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
    L: Readonly<Record<JournalCardI18nKey, string>>,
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
    L: Readonly<Record<JournalCardI18nKey, string>>,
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
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): TemplateResult {
    return renderTimelineItem({
      item,
      payload,
      lang: this._resolvedLang(),
      labels: L,
      mediaUrls: this._mediaUrls,
      editingEntry: this._editingEntry,
      confirmDeleteEntryId: this._confirmDeleteEntryId,
      confirmDeleteSnapshotPath: this._confirmDeleteSnapshotPath,
      submitting: this._submitting,
      onToggleConfirmDeleteSnapshot: (fp) => {
        this._confirmDeleteSnapshotPath = this._confirmDeleteSnapshotPath === fp ? null : fp;
      },
      onCancelDeleteSnapshot: () => {
        this._confirmDeleteSnapshotPath = null;
      },
      onConfirmDeleteSnapshot: (fp) => {
        void this._onDeleteSnapshot(fp);
      },
      onToggleEditEntry: (targetItem) => {
        const entryId = targetItem.entry_id || "";
        if (entryId && this._editingEntry?.entryId === entryId) {
          this._editingEntry = null;
        } else {
          this._startEditEntry(targetItem);
        }
      },
      onCancelEditEntry: () => {
        this._editingEntry = null;
      },
      onUpdateEditField: (key, value) => {
        if (!this._editingEntry) return;
        this._editingEntry = { ...this._editingEntry, [key]: value };
      },
      onSubmitEditEntry: (ev) => {
        void this._onSaveEntryEdit(ev);
      },
      onToggleConfirmDeleteEntry: (entryId) => {
        this._editingEntry = null;
        this._confirmDeleteEntryId = this._confirmDeleteEntryId === entryId ? null : entryId;
      },
      onCancelDeleteEntry: () => {
        this._confirmDeleteEntryId = null;
      },
      onConfirmDeleteEntry: (entryId) => {
        void this._onDeleteEntry(entryId);
      },
      onOpenPhotoLightbox: (targetItem) => this._openPhotoUrlLightbox(targetItem),
      onImageError: (path) => this._onImageError(path),
    });
  }

  private _renderLightbox(
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): TemplateResult | typeof nothing {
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
    const L = this._labels();
    const showHeader = this._config.show_header !== false;

    if (this._error) {
      return html`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;
    }
    if (!payload) {
      return html`<ha-card><div class="jr-empty">${L.loading}</div></ha-card>`;
    }
    if (!payload.found || !payload.selected_run) {
      return html`
        <ha-card>
          <div class="jr-empty">
            ${payload.empty_message || L.empty_no_growbox}
          </div>
        </ha-card>
      `;
    }

    const run = payload.selected_run;
    const runs = payload.runs || [run];
    const macro = this._getMacroTimeline(payload, run);
    const activeDayBucket = this._selectedDateKey
      ? macro.daysByDate.get(this._selectedDateKey)
      : undefined;

    const allItems = payload.timeline || [];
    const filtered = allItems.filter((item) => {
      if (this._filter !== "all" && item.kind !== this._filter) return false;
      if (this._selectedPhaseFilter && item.phase !== this._selectedPhaseFilter) {
        return false;
      }
      if (this._selectedDateKey && toLocalDateKey(item.timestamp_utc) !== this._selectedDateKey) {
        return false;
      }
      return true;
    });
    // Backend delivers timeline items newest-first.
    const ordered = this._newestFirst ? filtered : [...filtered].reverse();

    const exportDisabled = this._downloading || !(payload.status_entity_id || this._config.entity);
    const zipAvailable = Boolean(run.export_zip_url || payload.export_zip_url || payload.entry_id);
    const geneticsLabel = this._geneticsLabel(run.genetics_type, L);
    const isAuto =
      String(run.genetics_type || "")
        .trim()
        .toLowerCase() === "autoflower";

    const metaParts: TemplateResult[] = [];
    if (run.cultivar) {
      metaParts.push(html`<span class="jr-meta-item"><strong>${run.cultivar}</strong></span>`);
    }
    if (run.breeder) {
      metaParts.push(html`<span class="jr-meta-item">${run.breeder}</span>`);
    }
    if (typeof run.plant_count === "number" && run.plant_count > 0) {
      metaParts.push(html`<span class="jr-meta-item">${run.plant_count} ${L.plants_unit}</span>`);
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
        ${
          showHeader
            ? html`
              <div class="jr-header">
                <div class="jr-title">
                  <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  ${L.title} · ${payload.growbox}
                </div>
              </div>
            `
            : nothing
        }

        <div class="jr-toolbar">
          <div class="jr-run-controls">
            <select
              class="jr-select kc-select"
              id="jr-run-select"
              aria-label=${L.run_switcher_label}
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
              ${L.edit_run_btn}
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
              ${L.new_entry_btn}
            </button>

            <div class="jr-dl-group">
              ${
                runs.length > 1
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
                      ${this._exportScope === "all" ? L.export_scope_all : L.export_scope_run}
                    </button>
                  `
                  : nothing
              }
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
              ${
                zipAvailable
                  ? html`
                    <button
                      type="button"
                      class="jr-chip-btn"
                      data-journal-export="zip"
                      ?disabled=${this._downloading}
                      @click=${() => this._onDownloadReport("zip")}
                    >
                      <ha-icon icon="mdi:folder-zip-outline"></ha-icon>
                      ${L.export_zip_btn}
                    </button>
                    <kc-tooltip
                      label=${L.export_zip_btn}
                      text=${L.export_zip_tooltip}
                    ></kc-tooltip>
                  `
                  : nothing
              }
            </div>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${run.status === "active" ? "is-active-run" : ""}">
            <ha-icon
              icon=${
                run.status === "active" ? "mdi:check-circle-outline" : "mdi:archive-check-outline"
              }
            ></ha-icon>
            ${run.status === "active" ? run.active_phase_label || L.status_active : L.status_completed}
          </span>
          ${
            geneticsLabel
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
              : nothing
          }
          <span class="jr-kpi">${L.day_prefix} ${run.total_days}</span>
          ${
            run.flower_days > 0
              ? html`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:flower-outline"></ha-icon>
                  ${run.flower_days} ${L.days_unit}
                </span>
              `
              : nothing
          }
          <span class="jr-kpi">
            <ha-icon icon="mdi:flash-outline"></ha-icon>
            ${run.total_energy_kwh} kWh
          </span>
          ${
            typeof run.dry_yield_grams === "number" && run.dry_yield_grams > 0
              ? html`
                <span class="jr-kpi" data-yield-badge="true">
                  <ha-icon icon="mdi:scale-balance"></ha-icon>
                  ${run.dry_yield_grams} ${L.yield_unit}
                </span>
              `
              : nothing
          }
          ${
            typeof run.yield_grams_per_kwh === "number" && Number.isFinite(run.yield_grams_per_kwh)
              ? html`
                <span class="jr-kpi is-efficiency" data-efficiency-badge="true">
                  ${run.yield_grams_per_kwh.toFixed(2)} g/kWh
                </span>
              `
              : nothing
          }
          ${
            run.average_stability_score != null
              ? html`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:shield-check-outline"></ha-icon>
                  ${run.average_stability_score}%
                </span>
              `
              : nothing
          }
          <span class="jr-kpi">
            <ha-icon icon="mdi:note-text-outline"></ha-icon>
            ${run.journal_count}
          </span>
          <span class="jr-kpi">
            <ha-icon icon="mdi:camera-outline"></ha-icon>
            ${run.snapshot_count}
          </span>
        </div>

        ${
          metaParts.length
            ? html`<div class="jr-meta-line" data-run-meta-line="true">${metaParts}</div>`
            : nothing
        }

        ${this._renderEditRunPanel(run, L)}
        ${this._renderComposer(payload, run, L)}

        ${
          this._feedbackText &&
          (this._feedbackKind === "is-error" || this._feedbackKind === "is-warn")
            ? html`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind === "is-error" ? "alert" : "status"}
            >
              <span>${this._feedbackText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label=${L.close}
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
              : nothing
        }

        ${this._renderMacroTimeline(macro, L)}
        ${this._renderDaySummary(activeDayBucket, L)}

        ${
          run.notes
            ? html`<div class="jr-run-notes">
              <strong>${L.closing_notes}:</strong> ${run.notes}
            </div>`
            : nothing
        }

        ${this._renderGallery(payload, run, payload.snapshots || [], L)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${(
              [
                ["all", L.filter_all],
                ["journal", L.filter_notes],
                ["phase", L.filter_phases],
                ["snapshot", L.filter_photos],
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
            ${
              selectedPhaseLabel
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
                : nothing
            }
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
            ${this._newestFirst ? `↓ ${L.sort_newest}` : `↑ ${L.sort_oldest}`}
          </button>
        </div>

        ${
          ordered.length
            ? html`
              <div class="jr-timeline">
                ${ordered.map((item) => this._renderTimelineItem(item, payload, L))}
              </div>
            `
            : html`<div class="jr-empty">${L.empty_timeline}</div>`
        }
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
