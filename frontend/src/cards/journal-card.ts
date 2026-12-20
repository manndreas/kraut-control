/**
 * Grow Journal & Interactive Timeline Card (`custom:kraut-control-journal-card`).
 *
 * Capabilities:
 * - Clean HA-native top bar with readable Run switcher, primary "+ New entry" CTA,
 *   1-click "Snapshot now" (honoring Invariant #4 flowering dark guard + tooltip),
 *   inline "Edit run" metadata drawer, and dedicated contextual Export drawer (MD/JSON/ZIP)
 * - Calm two-line flat run metadata & key metrics strip (zero pill soup)
 * - Sleek proportional Macro Phase progress bar, flat clickable phase legend, and
 *   collapsible Monthly Calendar (anchored to the latest active month) with legend
 * - Unified Segmented View Tabs (`Timeline | Notes | Photos | Phases`), responsive
 *   Photo Grid Gallery with full readable climate context & Timelapse Lightbox,
 *   and collapsible Search + Category filter bar
 * - Resilient HA-native skeleton loader, error box with Retry, and empty-state CTA
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { downloadGrowReport, downloadGrowZip } from "../export_client.ts";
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
  CAT_COLORS,
  categoryIcon,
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
import {
  renderComposer,
  renderEditRunPanel,
  renderExportPanel,
  renderLightbox,
} from "../journal/render_panels.ts";
import {
  renderCalendarDrawer,
  renderDaySummary,
  renderPaginationFooter,
  renderPhaseProgress,
  renderPhotoGallery,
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
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_SEGMENTED_STYLES,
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
import { cardMeta } from "./meta.ts";
import { resolveCardLabels, resolveCardLang } from "./shared.ts";

export type { ExportScope, JournalCardConfig, PhotoAttachMode, TimelineFilter };
export {
  formatClimateContext,
  formatJournalTimestamp,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
};

export const TIMELINE_PAGE_SIZE = 15;
export const PHOTOS_PAGE_SIZE = 16;

export class KrautControlJournalCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_SEGMENTED_STYLES,
    KC_SELECT_STYLES,
    KC_INPUT_STYLES,
    KC_DIVIDER_LIST_STYLES,
    KC_ALERT_STYLES,
    JOURNAL_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _payload: { state: true },
    _selectedRunId: { state: true },
    _composerOpen: { state: true },
    _backdateOpen: { state: true },
    _category: { state: true },
    _noteText: { state: true },
    _noteTimestamp: { state: true },
    _photoMode: { state: true },
    _filter: { state: true },
    _newestFirst: { state: true },
    _selectedDateKey: { state: true },
    _selectedPhaseFilter: { state: true },
    _selectedCategoryFilter: { state: true },
    _searchOpen: { state: true },
    _searchQuery: { state: true },
    _calendarOpen: { state: true },
    _calendarYear: { state: true },
    _calendarMonth0: { state: true },
    _visibleTimelineCount: { state: true },
    _visiblePhotosCount: { state: true },
    _exportOpen: { state: true },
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
    _downloadingFormat: { state: true },
    _feedbackText: { state: true },
    _feedbackKind: { state: true },
    _error: { state: true },
    _mediaUrls: { state: true },
    _lightbox: { state: true },
  };

  static getStubConfig(): JournalCardConfig {
    return cardMeta("kraut-control-journal-card").stubConfig() as unknown as JournalCardConfig;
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
  declare private _backdateOpen: boolean;
  declare private _category: string;
  declare private _noteText: string;
  declare private _noteTimestamp: string;
  declare private _photoMode: PhotoAttachMode;
  declare private _filter: TimelineFilter;
  declare private _newestFirst: boolean;
  declare private _selectedDateKey: string | null;
  declare private _selectedPhaseFilter: string | null;
  declare private _selectedCategoryFilter: string | null;
  declare private _searchOpen: boolean;
  declare private _searchQuery: string;
  declare private _calendarOpen: boolean;
  declare private _calendarYear: number;
  declare private _calendarMonth0: number;
  declare private _visibleTimelineCount: number;
  declare private _visiblePhotosCount: number;
  declare private _exportOpen: boolean;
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
  declare private _downloadingFormat: ReportFormat | "zip" | null;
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
    this._backdateOpen = false;
    this._category = "note";
    this._noteText = "";
    this._noteTimestamp = "";
    this._photoMode = "none";
    this._filter = "all";
    this._newestFirst = true;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._selectedCategoryFilter = null;
    this._searchOpen = false;
    this._searchQuery = "";
    this._calendarOpen = false;
    this._calendarYear = now.getFullYear();
    this._calendarMonth0 = now.getMonth();
    this._visibleTimelineCount = TIMELINE_PAGE_SIZE;
    this._visiblePhotosCount = PHOTOS_PAGE_SIZE;
    this._exportOpen = false;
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
    this._downloadingFormat = null;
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

  // Anchor the monthly calendar to the most recent relevant month (finished date for archived
  // runs, latest active day or today for active runs) instead of the historical start month.
  private _syncCalendarAnchor(run: JournalRunSummary, macro: MacroTimelineModel): void {
    if (run.finished_at) {
      const finMs = Date.parse(run.finished_at);
      if (Number.isFinite(finMs)) {
        const d = new Date(finMs);
        this._calendarYear = d.getFullYear();
        this._calendarMonth0 = d.getMonth();
        return;
      }
    }
    if (macro.days.length > 0) {
      const latestKey = macro.days[macro.days.length - 1].dateKey;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(latestKey);
      if (m) {
        this._calendarYear = Number(m[1]);
        this._calendarMonth0 = Number(m[2]) - 1;
        return;
      }
    }
    const anchorMs =
      run.status === "active"
        ? Date.now()
        : run.started_at
          ? Date.parse(run.started_at)
          : Date.now();
    const d = Number.isFinite(anchorMs) ? new Date(anchorMs) : new Date();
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
    this._backdateOpen = false;
    this._noteText = "";
    this._noteTimestamp = "";
    this._photoMode = "none";
    this._editRunOpen = false;
    this._exportOpen = false;
    this._runDraft = null;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._selectedCategoryFilter = null;
    this._searchOpen = false;
    this._searchQuery = "";
    this._visibleTimelineCount = TIMELINE_PAGE_SIZE;
    this._visiblePhotosCount = PHOTOS_PAGE_SIZE;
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
    // Compare selectors, not run_ids: post-harvest the active and archived run share a run_id.
    const prevRunId = this._payload?.selected_run?.selector || null;
    const nextRunId = payload.selected_run?.selector || null;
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
      this._selectedRunId = payload.selected_run.selector;
      const macro = this._getMacroTimeline(payload, payload.selected_run);
      // Only re-anchor the calendar on initial load or run switch so user browsing persists.
      if (!prevRunId || prevRunId !== nextRunId) {
        this._syncCalendarAnchor(payload.selected_run, macro);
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
      this._payload?.runs?.find((item) => item.status === "active")?.selector ||
      (this._payload?.selected_run?.status === "active"
        ? this._payload.selected_run.selector
        : null);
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

  private _onRetry(): void {
    this._error = null;
    this._retryAfterMs = 0;
    this._lastSignature = "";
    void this._loadJournal(undefined, true);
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
      this._exportOpen = false;
      this._backdateOpen = false;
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
      this._exportOpen = false;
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

  private _toggleExportPanel(): void {
    this._exportOpen = !this._exportOpen;
    if (this._exportOpen) {
      this._composerOpen = false;
      this._editRunOpen = false;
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
      if (!this._isActiveMutationTarget(run.selector)) return;
      this._editRunOpen = false;
      this._runDraft = null;
      await this._loadJournal(run.selector, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.selector)) return;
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
      const stillActiveRun = this._isActiveMutationTarget(run.selector);
      if (stillActiveRun) {
        this._noteText = "";
        this._noteTimestamp = "";
        this._backdateOpen = false;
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
        await this._loadJournal(run.selector, true);
      }
    } catch (err) {
      if (!this._isActiveMutationTarget(run.selector)) return;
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
      if (!this._isActiveMutationTarget(run.selector)) return;
      this._editingEntry = null;
      await this._loadJournal(run.selector, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.selector)) return;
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
      if (!this._isActiveMutationTarget(run.selector)) return;
      this._confirmDeleteEntryId = null;
      if (this._editingEntry?.entryId === entryId) {
        this._editingEntry = null;
      }
      await this._loadJournal(run.selector, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.selector)) return;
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
      if (!this._isActiveMutationTarget(run.selector)) return;
      await this._loadJournal(run.selector, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.selector)) return;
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
      if (!this._isActiveMutationTarget(run.selector)) return;
      this._confirmDeleteSnapshotPath = null;
      this._confirmLightboxDelete = false;
      if (this._lightbox?.filePath === filePath) {
        this._closeLightbox();
      }
      await this._loadJournal(run.selector, true);
    } catch (err) {
      if (!this._isActiveMutationTarget(run.selector)) return;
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
    this._downloadingFormat = format;
    this._feedbackText = "";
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
      showToast(doneMsg, { host: this, kind: "success" });
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.download_error} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._downloading = false;
      this._downloadingFormat = null;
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
      title: `${L.timelapse_title} · ${run.run_name || run.run_id}`,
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
    const primary = run.run_name ? run.run_name : run.run_id;
    return `${primary} · ${statusText} (${run.total_days} ${L.days_unit})`;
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

  private _resetPagination(): void {
    this._visibleTimelineCount = TIMELINE_PAGE_SIZE;
    this._visiblePhotosCount = PHOTOS_PAGE_SIZE;
  }

  private _toggleDaySelection(dateKey: string): void {
    this._selectedDateKey = this._selectedDateKey === dateKey ? null : dateKey;
    this._resetPagination();
  }

  private _togglePhaseSelection(phase: string): void {
    this._selectedPhaseFilter = this._selectedPhaseFilter === phase ? null : phase;
    this._resetPagination();
  }

  private _clearAllFilters(): void {
    this._selectedPhaseFilter = null;
    this._selectedDateKey = null;
    this._selectedCategoryFilter = null;
    this._searchQuery = "";
    this._resetPagination();
  }

  private _renderSkeleton(L: Readonly<Record<JournalCardI18nKey, string>>): TemplateResult {
    return html`
      <ha-card>
        <div class="kc-skeleton" aria-busy="true" aria-label=${L.loading}>
          <div class="jr-skel-toolbar">
            <div class="kc-skel-box" style="flex:1;height:40px;border-radius:10px;"></div>
            <div class="kc-skel-box" style="width:124px;height:40px;border-radius:999px;"></div>
            <div class="kc-skel-box" style="width:40px;height:40px;border-radius:10px;"></div>
          </div>
          <div class="kc-skel-box" style="width:68%;height:14px;"></div>
          <div class="kc-skel-box" style="width:52%;height:12px;"></div>
          <div class="kc-skel-box" style="width:100%;height:10px;border-radius:999px;margin-top:4px;"></div>
          <div class="jr-skel-rows">
            <div class="jr-skel-entry">
              <div class="kc-skel-box jr-skel-circle"></div>
              <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                <div class="kc-skel-box" style="width:48%;height:13px;"></div>
                <div class="kc-skel-box" style="width:86%;height:14px;"></div>
              </div>
            </div>
            <div class="jr-skel-entry">
              <div class="kc-skel-box jr-skel-circle"></div>
              <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                <div class="kc-skel-box" style="width:40%;height:13px;"></div>
                <div class="kc-skel-box" style="width:74%;height:14px;"></div>
              </div>
            </div>
            <div class="jr-skel-entry">
              <div class="kc-skel-box jr-skel-circle"></div>
              <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                <div class="kc-skel-box" style="width:44%;height:13px;"></div>
                <div class="kc-skel-box" style="width:80%;height:14px;"></div>
              </div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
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
      backdateOpen: this._backdateOpen,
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
      onToggleBackdate: () => {
        this._backdateOpen = !this._backdateOpen;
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

  private _renderPhaseProgress(
    model: MacroTimelineModel,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): TemplateResult | typeof nothing {
    return renderPhaseProgress({
      model,
      labels: L,
      selectedPhaseFilter: this._selectedPhaseFilter,
      onTogglePhase: (phase) => this._togglePhaseSelection(phase),
    });
  }

  private _renderCalendarDrawer(
    model: MacroTimelineModel,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): TemplateResult | typeof nothing {
    return renderCalendarDrawer({
      open: this._calendarOpen,
      model,
      lang: this._resolvedLang(),
      labels: L,
      calendarYear: this._calendarYear,
      calendarMonth0: this._calendarMonth0,
      selectedDateKey: this._selectedDateKey,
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
      lang: this._resolvedLang(),
      labels: L,
      onClearDayFilter: () => {
        this._selectedDateKey = null;
      },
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

  private _matchesSearch(item: JournalTimelineItem, queryLower: string): boolean {
    if (!queryLower) return true;
    const hay = [
      item.text,
      item.category_label,
      item.category,
      item.phase_label,
      item.phase,
      item.custom_recipe_name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(queryLower);
  }

  private _matchesSnapshotSearch(snap: JournalSnapshotItem, queryLower: string): boolean {
    if (!queryLower) return true;
    const hay = [snap.phase_label, snap.phase, `${snap.run_day}`, snap.slot_key]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(queryLower);
  }

  protected override render(): TemplateResult {
    const payload = this._payload;
    const L = this._labels();
    const showHeader = this._config.show_header !== false;

    if (this._error) {
      return html`
        <ha-card>
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${this._error}</span>
            </span>
            <button
              type="button"
              class="kc-retry-btn"
              data-journal-retry="true"
              @click=${this._onRetry}
            >
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              <span>${L.retry}</span>
            </button>
          </div>
        </ha-card>
      `;
    }
    if (!payload) {
      return this._renderSkeleton(L);
    }
    if (!payload.found || !payload.selected_run) {
      return html`
        <ha-card>
          <div class="kc-empty-state jr-empty-block">
            <ha-icon icon="mdi:notebook-edit-outline" aria-hidden="true"></ha-icon>
            <span>${payload.empty_message || L.empty_no_growbox}</span>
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
    const allSnapshots = payload.snapshots || [];
    const queryLower = this._searchQuery.trim().toLowerCase();
    const notesCount = allItems.filter((item) => item.kind === "journal").length;
    const phasesCount = allItems.filter((item) => item.kind === "phase").length;
    const photosCount = allSnapshots.length;

    const filteredItems = allItems.filter((item) => {
      if (this._filter !== "all" && item.kind !== this._filter) return false;
      if (this._selectedPhaseFilter && item.phase !== this._selectedPhaseFilter) return false;
      if (this._selectedDateKey && toLocalDateKey(item.timestamp_utc) !== this._selectedDateKey) {
        return false;
      }
      if (
        this._selectedCategoryFilter &&
        (item.kind !== "journal" || item.category !== this._selectedCategoryFilter)
      ) {
        return false;
      }
      if (queryLower && !this._matchesSearch(item, queryLower)) return false;
      return true;
    });
    // Backend delivers timeline items newest-first.
    const orderedItems = this._newestFirst ? filteredItems : [...filteredItems].reverse();
    const visibleItems = orderedItems.slice(0, this._visibleTimelineCount);

    // Filter snapshots for the dedicated Photos tab while preserving global Lightbox indices.
    const indexedSnapshots = allSnapshots
      .map((snap, globalIndex) => ({ snap, globalIndex }))
      .filter(({ snap }) => {
        if (this._selectedPhaseFilter && snap.phase !== this._selectedPhaseFilter) return false;
        if (this._selectedDateKey && toLocalDateKey(snap.captured_at) !== this._selectedDateKey) {
          return false;
        }
        if (queryLower && !this._matchesSnapshotSearch(snap, queryLower)) return false;
        return true;
      });
    // Backend stores snapshots oldest-first; honor newest/oldest sort toggle in Photos gallery.
    const orderedSnapshots = this._newestFirst ? [...indexedSnapshots].reverse() : indexedSnapshots;
    const visibleSnapshots = orderedSnapshots.slice(0, this._visiblePhotosCount);

    const exportDisabled = this._downloading || !(payload.status_entity_id || this._config.entity);
    const zipAvailable = Boolean(run.export_zip_url || payload.export_zip_url || payload.entry_id);
    const showCaptureBtn = run.status === "active" && Boolean(payload.has_camera);
    const canCaptureNow = Boolean(payload.can_capture_snapshot_now);
    const guardTip = payload.dark_period_light_leak_guard
      ? L.dark_guard_flowering
      : L.dark_guard_night;

    const geneticsLabel = this._geneticsLabel(run.genetics_type, L);
    const isAuto =
      String(run.genetics_type || "")
        .trim()
        .toLowerCase() === "autoflower";

    const identityItems: TemplateResult[] = [
      html`<span class="jr-status-inline">
        <span class="jr-status-dot ${run.status === "active" ? "is-active" : ""}" aria-hidden="true"></span>
        <span>${run.status === "active" ? run.active_phase_label || L.status_active : L.status_completed}</span>
      </span>`,
    ];
    if (geneticsLabel) {
      identityItems.push(html`
        <span
          class="jr-meta-inline jr-genetics-inline ${isAuto ? "is-auto" : ""}"
          data-genetics-badge="true"
          data-genetics-type=${String(run.genetics_type || "")}
        >
          <ha-icon icon=${isAuto ? "mdi:sprout" : "mdi:sun-clock-outline"} aria-hidden="true"></ha-icon>
          <span>${geneticsLabel}</span>
        </span>
      `);
    }
    if (run.cultivar) {
      identityItems.push(
        html`<span class="jr-meta-inline">
          <ha-icon icon="mdi:seed-outline" aria-hidden="true"></ha-icon>
          <span><strong>${run.cultivar}</strong>${run.breeder ? html` (${run.breeder})` : nothing}</span>
        </span>`,
      );
    } else if (run.breeder) {
      identityItems.push(
        html`<span class="jr-meta-inline">
          <ha-icon icon="mdi:seed-outline" aria-hidden="true"></ha-icon>
          <span>${run.breeder}</span>
        </span>`,
      );
    }
    if (typeof run.plant_count === "number" && run.plant_count > 0) {
      identityItems.push(
        html`<span class="jr-meta-inline jr-tabular">
          <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
          <span>${run.plant_count} ${L.plants_unit}</span>
        </span>`,
      );
    }
    if (run.substrate_note) {
      identityItems.push(
        html`<span class="jr-meta-inline">
          <ha-icon icon="mdi:pot-outline" aria-hidden="true"></ha-icon>
          <span>${run.substrate_note}</span>
        </span>`,
      );
    }

    const dayFactLabel =
      run.flower_days > 0
        ? `${L.day_prefix} ${run.total_days} (${L.flower_days_short.replace("{count}", String(run.flower_days))})`
        : `${L.day_prefix} ${run.total_days}`;
    const factItems: TemplateResult[] = [
      html`<span class="jr-fact">
        <ha-icon icon="mdi:calendar-range" aria-hidden="true"></ha-icon>
        <span>${dayFactLabel}</span>
      </span>`,
    ];
    factItems.push(html`
      <span class="jr-fact">
        <ha-icon icon="mdi:flash-outline" aria-hidden="true"></ha-icon>
        <span>${run.total_energy_kwh} kWh</span>
      </span>
    `);
    if (run.average_stability_score != null) {
      factItems.push(html`
        <span class="jr-fact">
          <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
          <span>${L.stability_short.replace("{score}", String(run.average_stability_score))}</span>
        </span>
      `);
    }
    if (typeof run.dry_yield_grams === "number" && run.dry_yield_grams > 0) {
      factItems.push(html`
        <span class="jr-fact" data-yield-badge="true">
          <ha-icon icon="mdi:scale-balance" aria-hidden="true"></ha-icon>
          <span>${run.dry_yield_grams} ${L.yield_unit}</span>
        </span>
      `);
    }
    if (typeof run.yield_grams_per_kwh === "number" && Number.isFinite(run.yield_grams_per_kwh)) {
      factItems.push(html`
        <span class="jr-fact is-efficiency" data-efficiency-badge="true">
          <ha-icon icon="mdi:leaf" aria-hidden="true"></ha-icon>
          <span>${run.yield_grams_per_kwh.toFixed(2)} g/kWh</span>
        </span>
      `);
    }

    const selectedPhaseLabel = this._selectedPhaseFilter
      ? macro.segments.find((s) => s.phase === this._selectedPhaseFilter)?.phaseLabel ||
        this._selectedPhaseFilter
      : null;
    const selectedCategoryObj = this._selectedCategoryFilter
      ? (payload.categories || []).find((c) => c.id === this._selectedCategoryFilter) || null
      : null;
    const hasSearchOrCatFilter = Boolean(queryLower || this._selectedCategoryFilter);
    const activeFilterCount =
      (selectedPhaseLabel ? 1 : 0) +
      (this._selectedDateKey ? 1 : 0) +
      (this._selectedCategoryFilter ? 1 : 0) +
      (queryLower ? 1 : 0);
    const showCategoryFilters = this._filter === "all" || this._filter === "journal";

    return html`
      <ha-card>
        ${
          showHeader
            ? html`
              <div class="kc-card-header">
                <div class="kc-card-title">
                  <ha-icon icon="mdi:notebook-edit-outline" aria-hidden="true"></ha-icon>
                  <span>${L.title}</span>
                </div>
                ${
                  payload.growbox
                    ? html`
                      <div class="kc-card-header-badges">
                        <span class="kc-badge">${payload.growbox}</span>
                      </div>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        <div class="jr-toolbar">
          <select
            class="jr-select kc-select"
            id="jr-run-select"
            aria-label=${L.run_switcher_label}
            .value=${run.selector}
            @change=${this._onRunSwitch}
          >
            ${runs.map(
              (item) => html`
                <option value=${item.selector} ?selected=${item.selector === run.selector}>
                  ${this._runOptionLabel(item, L)}
                </option>
              `,
            )}
          </select>

          <div class="jr-toolbar-actions">
            <button
              type="button"
              class="kc-btn-tonal jr-new-entry-btn"
              data-toggle-composer="true"
              aria-expanded=${this._composerOpen ? "true" : "false"}
              @click=${() => this._toggleComposer(run)}
            >
              <ha-icon icon=${this._composerOpen ? "mdi:minus" : "mdi:plus"} aria-hidden="true"></ha-icon>
              <span>${L.new_entry_btn}</span>
            </button>

            ${
              showCaptureBtn
                ? html`
                  <span class="jr-snap-wrap">
                    <button
                      type="button"
                      class="kc-icon-btn"
                      data-capture-snapshot="true"
                      aria-label=${this._capturingSnapshot ? L.snapshot_capturing : L.snapshot_now_btn}
                      title=${this._capturingSnapshot ? L.snapshot_capturing : L.snapshot_now_btn}
                      ?disabled=${!canCaptureNow || this._capturingSnapshot}
                      @click=${this._onCaptureSnapshotNow}
                    >
                      <ha-icon
                        class=${this._capturingSnapshot ? "jr-spin" : ""}
                        icon=${this._capturingSnapshot ? "mdi:loading" : "mdi:camera-outline"}
                        aria-hidden="true"
                      ></ha-icon>
                    </button>
                    ${
                      !canCaptureNow
                        ? html`
                          <kc-tooltip
                            label=${L.snapshot_now_btn}
                            text=${guardTip}
                          ></kc-tooltip>
                        `
                        : nothing
                    }
                  </span>
                `
                : nothing
            }

            <button
              type="button"
              class="kc-icon-btn ${this._editRunOpen ? "is-active" : ""}"
              data-toggle-edit-run="true"
              aria-label=${L.edit_run_btn}
              title=${L.edit_run_btn}
              aria-expanded=${this._editRunOpen ? "true" : "false"}
              @click=${() => this._toggleEditRun(run)}
            >
              <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
            </button>

            <button
              type="button"
              class="kc-icon-btn ${this._exportOpen ? "is-active" : ""}"
              data-toggle-export="true"
              aria-label=${L.export_btn}
              title=${L.export_btn}
              aria-expanded=${this._exportOpen ? "true" : "false"}
              @click=${this._toggleExportPanel}
            >
              <ha-icon icon="mdi:download-outline" aria-hidden="true"></ha-icon>
            </button>
          </div>
        </div>

        <div class="jr-run-summary">
          <div class="jr-run-identity" data-run-meta-line="true">
            ${identityItems}
          </div>
          <div class="jr-run-facts jr-tabular">
            ${factItems}
          </div>
          ${this._renderPhaseProgress(macro, L)}
        </div>

        ${this._renderEditRunPanel(run, L)}
        ${this._renderComposer(payload, run, L)}
        ${renderExportPanel({
          open: this._exportOpen,
          runsCount: runs.length,
          exportScope: this._exportScope,
          exportDisabled,
          zipAvailable,
          downloading: this._downloading,
          downloadingFormat: this._downloadingFormat,
          labels: L,
          onClose: () => {
            this._exportOpen = false;
          },
          onScopeChange: (scope) => {
            this._exportScope = scope;
          },
          onDownload: (fmt) => {
            void this._onDownloadReport(fmt);
          },
        })}

        ${
          this._feedbackText
            ? html`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind === "is-error" ? "alert" : "status"}
            >
              <span class="jr-alert-content">
                ${
                  this._feedbackKind === "is-error" || this._feedbackKind === "is-warn"
                    ? html`<ha-icon
                      icon=${
                        this._feedbackKind === "is-error"
                          ? "mdi:alert-circle-outline"
                          : "mdi:alert-outline"
                      }
                      aria-hidden="true"
                    ></ha-icon>`
                    : nothing
                }
                <span>${this._feedbackText}</span>
              </span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label=${L.close}
                @click=${() => {
                  this._feedbackText = "";
                  this._feedbackKind = "";
                }}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            </div>`
            : nothing
        }

        ${
          run.notes
            ? html`<div class="jr-run-notes">
              <strong>${L.closing_notes}:</strong> ${run.notes}
            </div>`
            : nothing
        }

        <div class="jr-view-bar">
          <div class="kc-segmented jr-tabs" role="tablist" aria-label=${L.timeline_bar_heading}>
            ${(
              [
                ["all", L.tab_timeline, allItems.length],
                ["journal", L.filter_notes, notesCount],
                ["snapshot", L.filter_photos, photosCount],
                ["phase", L.filter_phases, phasesCount],
              ] as const
            ).map(
              ([key, label, count]) => html`
                <button
                  type="button"
                  role="tab"
                  class="kc-seg-btn"
                  data-filter=${key}
                  aria-selected=${this._filter === key ? "true" : "false"}
                  @click=${() => {
                    this._filter = key;
                    this._resetPagination();
                  }}
                >
                  <span>${label}</span>
                  ${count > 0 ? html`<span class="jr-tab-count">${count}</span>` : nothing}
                </button>
              `,
            )}
          </div>

          <div class="jr-view-controls">
            ${
              macro.segments.length || macro.days.length
                ? html`
                  <button
                    type="button"
                    class="kc-icon-btn jr-toggle-icon ${this._calendarOpen || this._selectedDateKey ? "is-active" : ""}"
                    data-toggle-calendar="true"
                    aria-label=${L.calendar_toggle}
                    title=${L.calendar_toggle}
                    aria-expanded=${this._calendarOpen ? "true" : "false"}
                    @click=${() => {
                      this._calendarOpen = !this._calendarOpen;
                    }}
                  >
                    <ha-icon icon="mdi:calendar-month-outline" aria-hidden="true"></ha-icon>
                    ${
                      !this._calendarOpen && this._selectedDateKey
                        ? html`<span class="jr-active-dot" aria-hidden="true"></span>`
                        : nothing
                    }
                  </button>
                `
                : nothing
            }

            <button
              type="button"
              class="kc-icon-btn jr-toggle-icon jr-search-toggle ${this._searchOpen || hasSearchOrCatFilter ? "is-active" : ""}"
              data-toggle-search="true"
              aria-label=${L.search_toggle}
              title=${L.search_toggle}
              aria-expanded=${this._searchOpen ? "true" : "false"}
              @click=${() => {
                this._searchOpen = !this._searchOpen;
              }}
            >
              <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
              ${
                !this._searchOpen && hasSearchOrCatFilter
                  ? html`<span class="jr-active-dot" aria-hidden="true"></span>`
                  : nothing
              }
            </button>

            <button
              type="button"
              class="kc-btn-secondary jr-sort-btn"
              data-toggle-sort="true"
              aria-pressed=${this._newestFirst ? "true" : "false"}
              @click=${() => {
                this._newestFirst = !this._newestFirst;
                this._resetPagination();
              }}
            >
              <ha-icon
                icon=${this._newestFirst ? "mdi:sort-descending" : "mdi:sort-ascending"}
                aria-hidden="true"
              ></ha-icon>
              <span>${this._newestFirst ? L.sort_newest : L.sort_oldest}</span>
            </button>
          </div>
        </div>

        ${this._renderCalendarDrawer(macro, L)}

        ${
          this._searchOpen
            ? html`
              <div class="jr-search-bar" data-search-panel="true">
                <div class="jr-search-input-wrap">
                  <ha-icon class="jr-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
                  <input
                    type="search"
                    class="kc-input"
                    data-journal-search="true"
                    aria-label=${L.search_placeholder}
                    placeholder=${L.search_placeholder}
                    .value=${this._searchQuery}
                    @input=${(ev: Event) => {
                      this._searchQuery = (ev.target as HTMLInputElement)?.value || "";
                      this._resetPagination();
                    }}
                  />
                  ${
                    this._searchQuery
                      ? html`
                        <button
                          type="button"
                          class="kc-icon-btn jr-search-clear"
                          data-clear-search="true"
                          aria-label=${L.search_clear}
                          @click=${() => {
                            this._searchQuery = "";
                            this._resetPagination();
                          }}
                        >
                          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                        </button>
                      `
                      : nothing
                  }
                </div>
                ${
                  showCategoryFilters && (payload.categories || []).length > 0
                    ? html`
                      <div class="jr-cat-pills" role="group" aria-label=${L.category_label}>
                        ${(payload.categories || []).map((cat) => {
                          const color = CAT_COLORS[cat.id] || "#607d8b";
                          const icon = categoryIcon(cat.id, cat.icon);
                          const selected = this._selectedCategoryFilter === cat.id;
                          return html`
                            <button
                              type="button"
                              class="jr-cat-pill ${selected ? "is-selected" : ""}"
                              style="--cat-color: ${color}"
                              data-filter-cat=${cat.id}
                              aria-pressed=${selected ? "true" : "false"}
                              @click=${() => {
                                this._selectedCategoryFilter = selected ? null : cat.id;
                                this._resetPagination();
                              }}
                            >
                              <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                              <span>${cat.label}</span>
                            </button>
                          `;
                        })}
                      </div>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        ${this._renderDaySummary(activeDayBucket, L)}

        ${
          selectedPhaseLabel || selectedCategoryObj || queryLower
            ? html`
              <div class="jr-active-filters" data-active-filters="true">
                ${
                  selectedPhaseLabel
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary jr-filter-chip"
                        data-clear-phase-filter="true"
                        @click=${() => {
                          this._selectedPhaseFilter = null;
                          this._resetPagination();
                        }}
                      >
                        <span>${selectedPhaseLabel}</span>
                        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                      </button>
                    `
                    : nothing
                }
                ${
                  selectedCategoryObj
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary jr-filter-chip"
                        data-clear-category-filter="true"
                        @click=${() => {
                          this._selectedCategoryFilter = null;
                          this._resetPagination();
                        }}
                      >
                        <ha-icon
                          icon=${categoryIcon(selectedCategoryObj.id, selectedCategoryObj.icon)}
                          aria-hidden="true"
                        ></ha-icon>
                        <span>${selectedCategoryObj.label}</span>
                        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                      </button>
                    `
                    : nothing
                }
                ${
                  queryLower
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary jr-filter-chip"
                        data-clear-query-chip="true"
                        @click=${() => {
                          this._searchQuery = "";
                          this._resetPagination();
                        }}
                      >
                        <span>“${this._searchQuery.trim()}”</span>
                        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                      </button>
                    `
                    : nothing
                }
                ${
                  activeFilterCount > 1
                    ? html`
                      <button
                        type="button"
                        class="jr-link-btn"
                        data-clear-all-filters="true"
                        @click=${this._clearAllFilters}
                      >
                        ${L.clear_filters}
                      </button>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        ${
          this._filter === "snapshot"
            ? renderPhotoGallery({
                run,
                snapshots: visibleSnapshots,
                totalMatchingCount: orderedSnapshots.length,
                totalSnapshotCount: allSnapshots.length,
                hasActiveFilters: activeFilterCount > 0,
                mediaUrls: this._mediaUrls,
                labels: L,
                onOpenTimelapse: (r) => this._openTimelapseLightbox(r),
                onOpenSnapshot: (idx) => this._openSnapshotLightbox(idx),
                onClearFilters: () => this._clearAllFilters(),
                onLoadMore: () => {
                  this._visiblePhotosCount += PHOTOS_PAGE_SIZE;
                },
                onShowAll: () => {
                  this._visiblePhotosCount = orderedSnapshots.length;
                },
                onImageError: (path) => this._onImageError(path),
              })
            : orderedItems.length
              ? html`
                <div class="kc-divider-list jr-timeline">
                  ${visibleItems.map((item) => this._renderTimelineItem(item, payload, L))}
                </div>
                ${renderPaginationFooter({
                  shown: visibleItems.length,
                  total: orderedItems.length,
                  labels: L,
                  onLoadMore: () => {
                    this._visibleTimelineCount += TIMELINE_PAGE_SIZE;
                  },
                  onShowAll: () => {
                    this._visibleTimelineCount = orderedItems.length;
                  },
                })}
              `
              : html`
                <div class="kc-empty-state jr-empty-block">
                  <ha-icon icon="mdi:notebook-outline" aria-hidden="true"></ha-icon>
                  <span>${activeFilterCount > 0 ? L.empty_filtered : L.empty_timeline}</span>
                  ${
                    activeFilterCount > 0
                      ? html`
                        <button
                          type="button"
                          class="kc-btn-secondary"
                          @click=${this._clearAllFilters}
                        >
                          ${L.clear_filters}
                        </button>
                      `
                      : html`
                        <button
                          type="button"
                          class="kc-btn-tonal"
                          data-empty-new-entry="true"
                          @click=${() => this._toggleComposer(run)}
                        >
                          <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
                          <span>${L.first_entry_btn}</span>
                        </button>
                      `
                  }
                </div>
              `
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
    "Run switcher, editable run metadata, backdatable grow notes with MDI categories & automatic climate context, sleek phase progress bar & calendar, responsive photo gallery, search/category filter, and MD/JSON/ZIP export.",
  preview: true,
});
