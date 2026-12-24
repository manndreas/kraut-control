/**
 * Unified Grow Journal & Interactive Timeline Card (`custom:kraut-control-journal-card`).
 *
 * Every entry (manual note, camera snapshot, trichome check, AI Grow Check, or
 * phase change) uses one uniform card row, inline editor, star toggle, and delete
 * flow. View tabs switch cleanly between the chronological Timeline and the
 * visual Photo Gallery + Timelapse player.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { KC_MEDIA_LIGHTBOX_STYLES } from "../../components/media_lightbox.ts";
import {
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  MediaLoaderController,
} from "../../controllers/media_loader.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { JOURNAL_CARD_I18N, type JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatDashSep } from "../../shared/format.ts";
import { matchesSearchTokens } from "../../shared/search.ts";
import { KC_TRICHOME_STYLES } from "../../shared/trichome.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTagMeta,
  JournalTimelineItem,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import { renderCardEmptyState, resolveCardLabels, resolveCardLang } from "../shared.ts";
import { JournalComposerController } from "./composer_controller.ts";
import { JournalExportController } from "./export_controller.ts";
import {
  type ExportScope,
  formatClimateContext,
  formatJournalTimestamp,
  formatZipContentsSummary,
  type JournalCardConfig,
  type PhotoAttachMode,
  runDisplayLabel,
  type TimelineFilter,
} from "./formatters.ts";
import { JournalLightboxController } from "./lightbox_controller.ts";
import { renderActiveFilters, renderRunSummaryBlock, renderSearchBar } from "./render_header.ts";
import {
  renderPhaseGroupHeader,
  renderTimelineItem,
  type TimelineItemProps,
} from "./render_items.ts";
import {
  renderComposer,
  renderEditRunPanel,
  renderExportPanel,
  renderLightbox,
} from "./render_panels.ts";
import {
  renderCalendarDrawer,
  renderDaySummary,
  renderPaginationFooter,
  renderPhaseProgress,
  renderPhotoGallery,
} from "./render_timeline.ts";
import { JOURNAL_CARD_STYLES } from "./styles.ts";
import {
  buildMacroTimeline,
  type GrowDayBucket,
  groupTimelineByPhase,
  type MacroTimelineModel,
  toLocalDateKey,
} from "./timeline.ts";

export type { ExportScope, JournalCardConfig, PhotoAttachMode, TimelineFilter };
export {
  formatClimateContext,
  formatJournalTimestamp,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
};

const TIMELINE_PAGE_SIZE = 15;
const PHOTOS_PAGE_SIZE = 16;

export class KrautControlJournalCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_SEGMENTED_STYLES,
    KC_SELECT_STYLES,
    KC_INPUT_STYLES,
    KC_DIVIDER_LIST_STYLES,
    KC_ALERT_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_MEDIA_LIGHTBOX_STYLES,
    KC_TRICHOME_STYLES,
    ...JOURNAL_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _selectedRunId: { state: true },
    _filter: { state: true },
    _newestFirst: { state: true },
    _selectedDateKey: { state: true },
    _selectedPhaseFilter: { state: true },
    _selectedTagFilter: { state: true },
    _selectedCameraId: { state: true },
    _starredOnly: { state: true },
    _photosOnly: { state: true },
    _searchOpen: { state: true },
    _searchQuery: { state: true },
    _calendarOpen: { state: true },
    _calendarYear: { state: true },
    _calendarMonth0: { state: true },
    _visibleTimelineCount: { state: true },
    _visiblePhotosCount: { state: true },
    _feedbackText: { state: true },
    _feedbackKind: { state: true },
    _mediaUrls: { state: true },
    _expandedBodyIds: { state: true },
    _openMenuEntryId: { state: true },
  };

  static getStubConfig(): JournalCardConfig {
    return cardMeta("kraut-control-journal-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-journal-card");
  }

  private _lastAppliedRunSelector: string | null = null;
  private _actionGen = 0;
  private _macroCachePayload: JournalPayload | null = null;
  private _macroCacheModel: MacroTimelineModel | null = null;
  private readonly _widget: WidgetDataController<JournalPayload>;
  private readonly _lightboxCtrl: JournalLightboxController;
  private readonly _exportCtrl: JournalExportController;
  private readonly _composerCtrl: JournalComposerController;
  private readonly _mediaLoader: MediaLoaderController = new MediaLoaderController(this, {
    getHass: () => this._widget.hass,
    getProtectedPath: () => this._lightboxCtrl.media?.path ?? null,
    getMediaUrls: () => this._mediaUrls,
    setMediaUrls: (urls) => {
      this._mediaUrls = urls;
    },
  });

  declare private _config: JournalCardConfig;
  declare private _selectedRunId: string | null;
  declare private _filter: TimelineFilter;
  declare private _newestFirst: boolean;
  declare private _selectedDateKey: string | null;
  declare private _selectedPhaseFilter: string | null;
  declare private _selectedTagFilter: string | null;
  declare private _selectedCameraId: string | null;
  declare private _starredOnly: boolean;
  declare private _photosOnly: boolean;
  declare private _searchOpen: boolean;
  declare private _searchQuery: string;
  declare private _calendarOpen: boolean;
  declare private _calendarYear: number;
  declare private _calendarMonth0: number;
  declare private _visibleTimelineCount: number;
  declare private _visiblePhotosCount: number;
  declare private _feedbackText: string;
  declare private _feedbackKind: "" | "is-ok" | "is-warn" | "is-error";
  declare private _mediaUrls: Record<string, string>;
  declare private _expandedBodyIds: ReadonlySet<string>;
  declare private _openMenuEntryId: string | null;
  private _docClickListening = false;

  constructor() {
    super();
    const now = new Date();
    this._config = {};
    this._selectedRunId = null;
    this._filter = "all";
    this._newestFirst = true;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._selectedTagFilter = null;
    this._selectedCameraId = null;
    this._starredOnly = false;
    this._photosOnly = false;
    this._searchOpen = false;
    this._searchQuery = "";
    this._calendarOpen = false;
    this._calendarYear = now.getFullYear();
    this._calendarMonth0 = now.getMonth();
    this._visibleTimelineCount = TIMELINE_PAGE_SIZE;
    this._visiblePhotosCount = PHOTOS_PAGE_SIZE;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._mediaUrls = {};
    this._expandedBodyIds = new Set();
    this._openMenuEntryId = null;
    this._widget = new WidgetDataController<JournalPayload>(this, {
      subscribeType: "kraut_control/subscribe_journal",
      fallbackType: "kraut_control/journal",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload) => {
        this._applyJournalPayload(payload);
      },
    });
    this._lightboxCtrl = new JournalLightboxController(this, {
      getPayload: () => this._widget.data,
      getLang: () => this._resolvedLang(),
      getLabels: () => this._labels(),
      enqueueMediaFetch: (path, opts) => this._enqueueMediaFetch(path, opts),
    });
    this._exportCtrl = new JournalExportController(this, {
      getHass: () => this._widget.hass,
      getPayload: () => this._widget.data,
      getFallbackEntity: () => this._config.entity,
      getLabels: () => this._labels(),
      getActionGen: () => this._actionGen,
      isActiveMutationTarget: (runSelector, actionGen) =>
        this._isActiveMutationTarget(runSelector, actionGen),
      onOpen: () => this._composerCtrl.closePanels(),
      setFeedback: (text, kind) => {
        this._feedbackText = text;
        this._feedbackKind = kind;
      },
    });
    this._composerCtrl = new JournalComposerController(this, {
      getHass: () => this._widget.hass,
      getPayload: () => this._widget.data,
      getFallbackEntity: () => this._config.entity,
      getLabels: () => this._labels(),
      getActionGen: () => this._actionGen,
      isActiveMutationTarget: (runSelector, actionGen) =>
        this._isActiveMutationTarget(runSelector, actionGen),
      reloadRun: (runSelector) => this._loadJournal(runSelector, true),
      setFeedback: (text, kind) => {
        this._feedbackText = text;
        this._feedbackKind = kind;
      },
      isLightboxOpen: () => this._lightboxCtrl.media !== null,
      setLightboxActionError: (message) => {
        this._lightboxCtrl.setActionError(message);
      },
      onPanelOpen: () => this._exportCtrl.close(),
      onMediaRemoved: (filePath) => {
        this._lightboxCtrl.cancelConfirmDelete(false);
        if (this._lightboxCtrl.media?.filePath === filePath) {
          this._lightboxCtrl.close();
        }
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._widget.data?.found) {
      void this.updateComplete.then(() => {
        if (this.isConnected) {
          this._observeOrHydrateMedia();
        }
      });
    }
  }

  protected override updated(): void {
    if (this.isConnected && this._widget.data?.found) {
      this._observeOrHydrateMedia();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._detachMenuDocListener();
  }

  private _attachMenuDocListener(): void {
    if (this._docClickListening) return;
    document.addEventListener("click", this._onDocumentClick);
    this._docClickListening = true;
  }

  private _detachMenuDocListener(): void {
    if (!this._docClickListening) return;
    document.removeEventListener("click", this._onDocumentClick);
    this._docClickListening = false;
  }

  private _onDocumentClick = (ev: MouseEvent): void => {
    if (!this._openMenuEntryId) return;
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    const insideMenu = path.some(
      (node) =>
        node instanceof HTMLElement &&
        (node.hasAttribute("data-entry-menu") || node.hasAttribute("data-entry-menu-toggle")),
    );
    if (!insideMenu) {
      this._closeEntryMenu(false);
    }
  };

  private _escapeSelector(value: string): string {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(value);
    }
    return value.replace(/["\\]/g, "\\$&");
  }

  private _toggleEntryMenu(entryId: string): void {
    if (this._openMenuEntryId === entryId) {
      this._closeEntryMenu(false);
      return;
    }
    this._openMenuEntryId = entryId;
    this._attachMenuDocListener();
    const esc = this._escapeSelector(entryId);
    this._focusSelectorAfterUpdate(`[data-entry-menu="${esc}"] button:not(:disabled)`);
  }

  private _closeEntryMenu(restoreFocus = false): void {
    const prevId = this._openMenuEntryId;
    if (!prevId) return;
    this._openMenuEntryId = null;
    this._detachMenuDocListener();
    if (restoreFocus) {
      const esc = this._escapeSelector(prevId);
      this._focusSelectorAfterUpdate(`[data-entry-menu-toggle="${esc}"]`);
    }
  }

  private _onMenuKeyDown(ev: KeyboardEvent, entryId: string): void {
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      this._closeEntryMenu(true);
      return;
    }
    if (ev.key === "Tab") {
      this._closeEntryMenu(false);
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp" && ev.key !== "Home" && ev.key !== "End") {
      return;
    }
    const esc = this._escapeSelector(entryId);
    const items = Array.from(
      this.shadowRoot?.querySelectorAll<HTMLButtonElement>(
        `[data-entry-menu="${esc}"] button:not(:disabled)`,
      ) ?? [],
    );
    if (items.length === 0) return;
    ev.preventDefault();
    const curIdx = items.indexOf(this.shadowRoot?.activeElement as HTMLButtonElement);
    let nextIdx = 0;
    if (ev.key === "ArrowDown") nextIdx = curIdx >= 0 ? (curIdx + 1) % items.length : 0;
    else if (ev.key === "ArrowUp")
      nextIdx = curIdx >= 0 ? (curIdx - 1 + items.length) % items.length : items.length - 1;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = items.length - 1;
    items[nextIdx]?.focus();
  }

  private _onCardKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._openMenuEntryId) {
      ev.preventDefault();
      ev.stopPropagation();
      this._closeEntryMenu(true);
      return;
    }
    this._composerCtrl.handleConfirmKeydown(ev);
  };

  private _teardownMediaLoader(): void {
    this._mediaLoader.teardown();
  }

  setConfig(config: JournalCardConfig): void {
    const nextConfig: JournalCardConfig = { ...(config || {}) };
    const targetChanged =
      (nextConfig.growbox || "") !== (this._config.growbox || "") ||
      (nextConfig.entity || "") !== (this._config.entity || "");
    const langChanged = (nextConfig.language || "") !== (this._config.language || "");
    this._config = nextConfig;
    if (targetChanged) {
      this._actionGen += 1;
      this._selectedRunId = null;
      this._lastAppliedRunSelector = null;
      this._macroCachePayload = null;
      this._macroCacheModel = null;
      this._feedbackText = "";
      this._feedbackKind = "";
      this._resetRunScopedState();
      this._teardownMediaLoader();
    }
    this._widget.resetForConfig(targetChanged, false, { resync: targetChanged || langChanged });
  }

  set hass(hass: HomeAssistant | null | undefined) {
    if (!hass) {
      this._teardownMediaLoader();
    }
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    const data = this._widget.data;
    if (!data) return cardMeta("kraut-control-journal-card").cardSize;
    if (!data.found || !data.selected_run) return 2;
    return 6;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-journal-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _labels(): Readonly<Record<JournalCardI18nKey, string>> {
    return resolveCardLabels(JOURNAL_CARD_I18N, this._resolvedLang());
  }

  private _wsParams(): Record<string, unknown> {
    const lang = this._resolvedLang();
    const payload = this._widget.data;
    const rawRunId = this._selectedRunId;
    const activeRunId =
      payload?.runs?.find((item) => item.status === "active")?.selector ||
      (payload?.selected_run?.status === "active" ? payload.selected_run.selector : null);
    const targetRunId =
      rawRunId && activeRunId && rawRunId === activeRunId && this._widget.isSubscribed
        ? null
        : rawRunId;
    const params: Record<string, unknown> = { language: lang };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    if (targetRunId) params.run_id = targetRunId;
    return params;
  }

  private _computeWatchKey(): string {
    const hass = this._widget.hass;
    const payload = this._widget.data;
    const lang = this._resolvedLang();
    const statusEid = payload?.status_entity_id || this._config.entity || "";
    const phaseEid = payload?.phase_entity_id || "";
    const statusState = statusEid ? hass?.states?.[statusEid] : undefined;
    const st = statusState?.state || "";
    const lightsOn = statusState?.attributes?.is_lights_on;
    const opMode = statusState?.attributes?.operating_mode;
    const ph = phaseEid ? hass?.states?.[phaseEid]?.state || "" : "";
    return `${lang}|${this._selectedRunId || ""}|${st}|${String(lightsOn ?? "")}|${String(opMode ?? "")}|${ph}`;
  }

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
    this._composerCtrl.reset();
    this._exportCtrl.reset();
    this._lightboxCtrl.reset();
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._selectedTagFilter = null;
    this._selectedCameraId = null;
    this._starredOnly = false;
    this._photosOnly = false;
    this._searchOpen = false;
    this._searchQuery = "";
    this._visibleTimelineCount = TIMELINE_PAGE_SIZE;
    this._visiblePhotosCount = PHOTOS_PAGE_SIZE;
    this._expandedBodyIds = new Set();
    this._closeEntryMenu(false);
  }

  private _reconcileUiState(payload: JournalPayload, run: JournalRunSummary): void {
    const macro = this._getMacroTimeline(payload, run);
    const timeline = payload.timeline || [];
    const snapshots = payload.snapshots || [];

    if (
      this._openMenuEntryId &&
      !timeline.some((item) => item.entry_id === this._openMenuEntryId)
    ) {
      this._closeEntryMenu(false);
    }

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
    const cameras = payload.cameras || [];
    if (
      this._selectedCameraId &&
      !cameras.some((cam) => cam.entity_id === this._selectedCameraId)
    ) {
      this._selectedCameraId = null;
    }
    this._composerCtrl.reconcile(snapshots, timeline);
    this._lightboxCtrl.reconcile(snapshots, timeline);
  }

  private _applyJournalPayload(payload: JournalPayload): void {
    const prevRunId = this._lastAppliedRunSelector;
    const nextRunId = payload.selected_run?.selector || null;
    if (prevRunId && nextRunId && prevRunId !== nextRunId) {
      this._actionGen += 1;
      this._teardownMediaLoader();
      this._resetRunScopedState();
    }
    this._lastAppliedRunSelector = nextRunId;
    this._macroCachePayload = null;
    this._macroCacheModel = null;
    if (payload.found && payload.selected_run) {
      if (this._selectedRunId !== null || payload.selected_run.status !== "active") {
        this._selectedRunId = payload.selected_run.selector;
      }
      const macro = this._getMacroTimeline(payload, payload.selected_run);
      if (!prevRunId || prevRunId !== nextRunId) {
        this._syncCalendarAnchor(payload.selected_run, macro);
      }
      this._composerCtrl.reconcilePhotoMode(payload);
      this._reconcileUiState(payload, payload.selected_run);
      if (typeof IntersectionObserver !== "function") {
        this._hydrateMediaUrls(payload);
      }
    }
  }

  private async _loadJournal(runIdOverride?: string | null, force = false): Promise<void> {
    if (runIdOverride !== undefined) {
      this._selectedRunId = runIdOverride;
    }
    const started = this._widget.sync(false);
    if (force && !started) {
      await this._widget.refresh();
    }
  }

  private _onRetry = (): void => {
    this._widget.retry();
  };

  private _collectPayloadMediaPaths(payload: JournalPayload): string[] {
    const paths: string[] = [];
    for (const snap of payload.snapshots || []) {
      if (snap.image_url) paths.push(snap.image_url);
    }
    for (const item of payload.timeline || []) {
      for (const m of item.media || []) {
        if (m.image_url) paths.push(m.image_url);
      }
    }
    return paths;
  }

  private _observeOrHydrateMedia(): void {
    const payload = this._widget.data;
    if (!payload?.found) return;
    this._mediaLoader.observeElements(() => this._collectPayloadMediaPaths(payload));
  }

  private _hydrateMediaUrls(payload: JournalPayload): void {
    this._mediaLoader.hydratePaths(this._collectPayloadMediaPaths(payload));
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

  private _isActiveMutationTarget(runId: string, actionGen?: number): boolean {
    if (!this.isConnected) return false;
    if (actionGen !== undefined && actionGen !== this._actionGen) return false;
    return this._selectedRunId === null || this._selectedRunId === runId;
  }

  private _onRunSwitch(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    const nextRun = sel?.value || null;
    this._actionGen += 1;
    this._selectedRunId = nextRun;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._resetRunScopedState();
    this._teardownMediaLoader();
    void this._loadJournal(nextRun, true);
  }

  private _focusSelectorAfterUpdate(selector: string): void {
    void this.updateComplete.then(() => {
      if (!this.isConnected) return;
      this.shadowRoot?.querySelector<HTMLElement>(selector)?.focus?.();
    });
  }

  private _onTabKeyDown(ev: KeyboardEvent, currentKey: TimelineFilter): void {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const order: readonly TimelineFilter[] = ["all", "photos"];
    const idx = order.indexOf(currentKey);
    if (idx < 0) return;
    let nextIdx = -1;
    if (ev.key === "ArrowRight") nextIdx = (idx + 1) % order.length;
    else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + order.length) % order.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = order.length - 1;
    if (nextIdx < 0) return;
    ev.preventDefault();
    const nextKey = order[nextIdx];
    this._filter = nextKey;
    this._resetPagination();
    this._focusSelectorAfterUpdate(`#jr-tab-${nextKey}`);
  }

  private _runOptionLabel(
    run: JournalRunSummary,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): string {
    const statusText = run.status === "active" ? L.status_active : L.status_completed;
    const primary = runDisplayLabel(run);
    return `${primary} · ${statusText} (${run.total_days} ${L.days_unit})`;
  }

  private _shiftCalendarMonth(delta: number): void {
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
    this._selectedTagFilter = null;
    this._selectedCameraId = null;
    this._starredOnly = false;
    this._photosOnly = false;
    this._searchQuery = "";
    this._resetPagination();
  }

  private _buildFilterTags(
    payload: JournalPayload,
    allItems: readonly JournalTimelineItem[],
  ): JournalTagMeta[] {
    const presets = payload.preset_tags || [];
    const seen = new Set(presets.map((t) => t.id.toLowerCase()));
    const merged: JournalTagMeta[] = [...presets];
    for (const item of allItems) {
      for (const tag of item.tags || []) {
        const key = tag.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          merged.push({ id: tag, label: tag, icon: "mdi:tag-outline" });
        }
      }
    }
    return merged;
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
              <div class="kc-skel-box kc-skel-circle"></div>
              <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                <div class="kc-skel-box" style="width:48%;height:13px;"></div>
                <div class="kc-skel-box" style="width:86%;height:14px;"></div>
              </div>
            </div>
            <div class="jr-skel-entry">
              <div class="kc-skel-box kc-skel-circle"></div>
              <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
                <div class="kc-skel-box" style="width:40%;height:13px;"></div>
                <div class="kc-skel-box" style="width:74%;height:14px;"></div>
              </div>
            </div>
            <div class="jr-skel-entry">
              <div class="kc-skel-box kc-skel-circle"></div>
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
    const c = this._composerCtrl;
    return renderEditRunPanel({
      open: c.editRunOpen,
      draft: c.runDraft,
      saving: c.savingRun,
      run,
      labels: L,
      onClose: () => {
        c.cancelEditRun(true);
      },
      onUpdateField: (key, value) => {
        c.updateRunDraft({ [key]: value });
      },
      onSubmit: (ev) => {
        void c.saveRunMetadata(ev);
      },
    });
  }

  private _renderComposer(
    payload: JournalPayload,
    run: JournalRunSummary,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): TemplateResult | typeof nothing {
    const c = this._composerCtrl;
    return renderComposer({
      open: c.composerOpen,
      payload,
      run,
      entityId: payload.status_entity_id || this._config.entity,
      tags: c.tags,
      customTagInput: c.customTagInput,
      moreTagsOpen: c.moreTagsOpen,
      noteText: c.noteText,
      bodyText: c.bodyText,
      showBody: c.showBody,
      noteTimestamp: c.noteTimestamp,
      trichomeClear: c.trichomeClear,
      trichomeCloudy: c.trichomeCloudy,
      trichomeAmber: c.trichomeAmber,
      showTrichomes: c.showTrichomes,
      backdateOpen: c.backdateOpen,
      photoMode: c.photoMode,
      selectedSnapshotPaths: c.selectedSnapshotPaths,
      photoPickerOpen: c.photoPickerOpen,
      photoPickerVisibleCount: c.photoPickerVisibleCount,
      mediaUrls: this._mediaUrls,
      isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
      submitting: c.submitting,
      labels: L,
      onClose: () => {
        c.closePanels('[data-toggle-composer="true"]');
      },
      onToggleTag: (tagId) => c.toggleComposerTag(tagId),
      onToggleMoreTags: () => c.toggleComposerMoreTags(),
      onCustomTagInputChange: (val) => c.setComposerCustomTagInput(val),
      onCommitCustomTag: () => c.commitComposerCustomTag(),
      onNoteTextChange: (text) => c.setNoteText(text),
      onToggleBody: () => c.toggleComposerBody(),
      onBodyTextChange: (body) => c.setBodyText(body),
      onToggleTrichomes: () => c.toggleComposerTrichomes(),
      onTrichomeChange: (field, val) => c.setTrichomeField(field, val),
      onToggleBackdate: () => c.toggleBackdate(false),
      onNoteTimestampChange: (ts) => {
        c.setNoteTimestamp(ts);
        if (ts.trim()) {
          c.setPhotoMode("none");
        }
      },
      onPhotoModeToggle: (mode) => {
        c.setPhotoMode(c.photoMode === mode ? "none" : mode);
      },
      onTogglePhotoPicker: () => c.togglePhotoPicker(),
      onLoadMorePickerPhotos: () => c.loadMorePickerPhotos(),
      onToggleSnapshotPath: (fp) => c.toggleSnapshotSelection(fp),
      onRemoveSnapshotPath: (fp) => c.removeSelectedSnapshot(fp),
      onSubmit: (ev) => {
        void c.submitEntry(ev);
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

  private _buildTimelineItemProps(
    item: JournalTimelineItem,
    payload: JournalPayload,
    showCameraLabel: boolean,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): TimelineItemProps {
    const c = this._composerCtrl;
    return {
      item,
      payload,
      lang: this._resolvedLang(),
      labels: L,
      mediaUrls: this._mediaUrls,
      isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
      showCameraLabel,
      editingEntry: c.editingEntry,
      confirmDeleteEntryId: c.confirmDeleteEntryId,
      openMenuEntryId: this._openMenuEntryId,
      expandedBodyIds: this._expandedBodyIds,
      submitting: c.submitting,
      updatingEntry: c.updatingEntry,
      onToggleBody: (entryId) => {
        const next = new Set(this._expandedBodyIds);
        if (next.has(entryId)) {
          next.delete(entryId);
        } else {
          next.add(entryId);
        }
        this._expandedBodyIds = next;
      },
      onToggleEntryMenu: (entryId) => this._toggleEntryMenu(entryId),
      onCloseEntryMenu: (restoreFocus) => this._closeEntryMenu(restoreFocus),
      onMenuKeyDown: (ev, entryId) => this._onMenuKeyDown(ev, entryId),
      onToggleStarEntry: (targetItem) => {
        void c.patchEntry(targetItem.entry_id, { starred: !targetItem.starred });
      },
      onToggleEditEntry: (targetItem) => {
        const entryId = targetItem.entry_id;
        if (c.editingEntry?.entryId === entryId) {
          c.cancelEditEntry(true);
        } else {
          c.startEditEntry(targetItem);
        }
      },
      onCancelEditEntry: () => c.cancelEditEntry(true),
      onUpdateEditField: (key, value) => c.updateEditingEntry({ [key]: value }),
      onToggleEditTag: (tagId) => c.toggleEditTag(tagId),
      onCommitEditCustomTag: () => c.commitEditCustomTag(),
      onToggleEditPhoto: (fp) => c.toggleEditPhoto(fp),
      onToggleEditMediaTimelapse: (fp) => c.toggleEditMediaTimelapse(fp),
      onSubmitEditEntry: (ev) => {
        void c.saveEntryEdit(ev);
      },
      onToggleConfirmDeleteEntry: (entryId) => c.toggleConfirmDeleteEntry(entryId),
      onCancelDeleteEntry: () => c.cancelConfirmDeleteEntry(),
      onConfirmDeleteEntry: (entryId) => {
        void c.deleteEntry(entryId);
      },
      onOpenPhotoLightbox: (targetItem, specificUrl) =>
        this._lightboxCtrl.openPhotoUrl(targetItem, specificUrl),
      onImageError: (path) => this._onImageError(path),
    };
  }

  private _renderLightbox(
    payload: JournalPayload,
    L: Readonly<Record<JournalCardI18nKey, string>>,
  ): TemplateResult | typeof nothing {
    const lb = this._lightboxCtrl.media;
    return renderLightbox({
      lightbox: lb,
      snapshots: this._lightboxCtrl.activeSnapshots,
      timeline: payload.timeline || [],
      mediaUrls: this._mediaUrls,
      mediaFailed: this._mediaLoader.hasFailed(lb?.path),
      actionError: this._lightboxCtrl.actionError,
      confirmDelete: this._lightboxCtrl.confirmDelete,
      noteDraft: this._lightboxCtrl.noteDraft,
      updatingEntry: this._composerCtrl.updatingEntry,
      submitting: this._composerCtrl.submitting,
      labels: L,
      onClose: () => this._lightboxCtrl.close(),
      onDismissActionError: () => this._lightboxCtrl.dismissActionError(),
      onToggleStar: (entryId, nextStarred) => {
        void this._composerCtrl.patchEntry(entryId, { starred: nextStarred });
      },
      onToggleExcludeTimelapse: (entryId, filePath, nextExcluded) => {
        void this._composerCtrl.patchEntry(entryId, {
          mediaExcludeFromTimelapse: { [filePath]: nextExcluded },
        });
      },
      onNoteInput: (value) => this._lightboxCtrl.setNoteDraft(value),
      onSaveNote: (entryId) => {
        const nextText = this._lightboxCtrl.noteDraft.trim();
        void this._composerCtrl.patchEntry(entryId, { text: nextText }, () => {
          this._lightboxCtrl.markNoteSaved(entryId, nextText);
        });
      },
      onEditFullEntry: (entryId) => {
        const allItems = payload.timeline || [];
        const targetItem = allItems.find((item) => item.entry_id === entryId);
        if (!targetItem) {
          this._lightboxCtrl.close(true);
          return;
        }
        this._lightboxCtrl.close(false);
        this._closeEntryMenu(false);
        this._filter = "all";
        // Clear any active filters that would exclude the targeted entry from the timeline.
        if (this._selectedPhaseFilter && targetItem.phase !== this._selectedPhaseFilter) {
          this._selectedPhaseFilter = null;
        }
        if (
          this._selectedDateKey &&
          toLocalDateKey(targetItem.timestamp_utc) !== this._selectedDateKey
        ) {
          this._selectedDateKey = null;
        }
        if (
          this._selectedTagFilter &&
          !(targetItem.tags || []).some(
            (t) => t.toLowerCase() === this._selectedTagFilter!.toLowerCase(),
          )
        ) {
          this._selectedTagFilter = null;
        }
        if (this._photosOnly && !(targetItem.media && targetItem.media.length > 0)) {
          this._photosOnly = false;
        }
        if (
          this._selectedCameraId &&
          !(targetItem.media || []).some((m) => m.camera_id === this._selectedCameraId)
        ) {
          this._selectedCameraId = null;
        }
        if (this._starredOnly && !targetItem.starred) {
          this._starredOnly = false;
        }
        const queryLower = this._searchQuery.trim().toLowerCase();
        if (queryLower && !this._matchesSearch(targetItem, queryLower)) {
          this._searchQuery = "";
        }
        // Compute pagination index against the filtered & sorted order (respecting _newestFirst).
        const orderedItems = this._getOrderedTimelineItems(allItems);
        const idx = orderedItems.findIndex((item) => item.entry_id === entryId);
        if (idx >= this._visibleTimelineCount) {
          this._visibleTimelineCount = idx + TIMELINE_PAGE_SIZE;
        }
        this._composerCtrl.startEditEntry(targetItem);
      },
      onToggleConfirmDelete: () => this._lightboxCtrl.toggleConfirmDelete(),
      onCancelDelete: () => this._lightboxCtrl.cancelConfirmDelete(),
      onConfirmDelete: (entryId, filePath) => {
        void this._composerCtrl.removeMediaFromEntry(entryId, filePath);
      },
      onStep: (delta) => this._lightboxCtrl.step(delta),
      onImageError: (path) => this._onImageError(path),
      onRetryMedia: (path) => this._mediaLoader.retry(path),
    });
  }

  private _matchesTimelineFilters(
    item: JournalTimelineItem,
    searchQuery: string,
    selectedTagLower: string | null,
  ): boolean {
    if (this._selectedPhaseFilter && item.phase !== this._selectedPhaseFilter) return false;
    if (this._selectedDateKey && toLocalDateKey(item.timestamp_utc) !== this._selectedDateKey) {
      return false;
    }
    if (selectedTagLower && !(item.tags || []).some((t) => t.toLowerCase() === selectedTagLower)) {
      return false;
    }
    if (this._photosOnly && !(item.media && item.media.length > 0)) return false;
    if (
      this._selectedCameraId &&
      !(item.media || []).some((m) => m.camera_id === this._selectedCameraId)
    ) {
      return false;
    }
    if (this._starredOnly && !item.starred) return false;
    if (searchQuery && !this._matchesSearch(item, searchQuery)) return false;
    return true;
  }

  private _getOrderedTimelineItems(
    allItems: readonly JournalTimelineItem[],
  ): JournalTimelineItem[] {
    const searchQuery = this._searchQuery.trim();
    const selectedTagLower = this._selectedTagFilter?.toLowerCase() ?? null;
    const filteredItems = allItems.filter((item) =>
      this._matchesTimelineFilters(item, searchQuery, selectedTagLower),
    );
    return this._newestFirst ? filteredItems : [...filteredItems].reverse();
  }

  private _matchesSearch(item: JournalTimelineItem, searchQuery: string): boolean {
    if (!searchQuery) return true;
    const camLabels = (item.media || []).map((m) => m.camera_label).filter(Boolean);
    const hay = [
      item.text,
      item.body,
      ...(item.tags || []),
      ...(item.tag_labels || []),
      ...camLabels,
      item.phase_label,
      item.phase,
    ]
      .filter(Boolean)
      .join(" ");
    return matchesSearchTokens(hay, searchQuery);
  }

  private _matchesSnapshotSearch(snap: JournalSnapshotItem, searchQuery: string): boolean {
    if (!searchQuery) return true;
    const hay = [
      snap.phase_label,
      snap.phase,
      `${snap.run_day}`,
      snap.slot_key,
      snap.note,
      snap.camera_label,
      ...(snap.tags || []),
    ]
      .filter(Boolean)
      .join(" ");
    return matchesSearchTokens(hay, searchQuery);
  }

  protected override render(): TemplateResult {
    const payload = this._widget.data;
    const error = this._widget.error;
    const L = this._labels();
    const showHeader = this._config.show_header !== false;

    if (error && !payload) {
      return html`
        <ha-card>
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${error}</span>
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
          ${renderCardEmptyState({
            icon: "mdi:notebook-edit-outline",
            message: payload.empty_message || L.empty_no_growbox,
            extraClass: "jr-empty-block",
          })}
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
    const cameras = payload.cameras || [];
    const multiCamera = cameras.length >= 2;
    const starredEntryCount = allItems.filter((item) => Boolean(item.starred)).length;
    const starredSnapCount = allSnapshots.filter((s) => Boolean(s.starred)).length;
    const searchQuery = this._searchQuery.trim();
    const filterTags = this._buildFilterTags(payload, allItems);
    const selectedTagLower = this._selectedTagFilter?.toLowerCase() ?? null;

    const orderedItems = this._getOrderedTimelineItems(allItems);
    const visibleItems = orderedItems.slice(0, this._visibleTimelineCount);

    const indexedSnapshots = allSnapshots
      .map((snap, globalIndex) => ({ snap, globalIndex }))
      .filter(({ snap }) => {
        if (this._selectedPhaseFilter && snap.phase !== this._selectedPhaseFilter) return false;
        if (this._selectedDateKey && toLocalDateKey(snap.captured_at) !== this._selectedDateKey) {
          return false;
        }
        if (
          selectedTagLower &&
          !(snap.tags || []).some((t) => t.toLowerCase() === selectedTagLower)
        ) {
          return false;
        }
        if (this._selectedCameraId && snap.camera_id !== this._selectedCameraId) return false;
        if (this._starredOnly && !snap.starred) return false;
        if (searchQuery && !this._matchesSnapshotSearch(snap, searchQuery)) return false;
        return true;
      });
    const orderedSnapshots = this._newestFirst ? [...indexedSnapshots].reverse() : indexedSnapshots;
    const visibleSnapshots = orderedSnapshots.slice(0, this._visiblePhotosCount);

    const exportDisabled =
      this._exportCtrl.downloading || !(payload.status_entity_id || this._config.entity);
    const isAllExport = this._exportCtrl.scope === "all" && runs.length > 1;
    const zipAvailable = isAllExport
      ? Boolean(payload.export_zip_all_url)
      : Boolean(run.export_zip_url);
    const timelapseEnabled = payload.timelapse_enabled !== false;
    const zipContentsText = formatZipContentsSummary({
      runs,
      selectedRun: run,
      selectedRunCameras: cameras,
      scope: this._exportCtrl.scope,
      timelapseEnabled,
      includeHourly: this._exportCtrl.includeHourly,
      labels: L,
    });
    const showCaptureBtn = run.status === "active" && Boolean(payload.has_camera);
    const canCaptureNow = Boolean(payload.can_capture_snapshot_now);
    const guardTip = payload.dark_period_light_leak_guard
      ? L.dark_guard_flowering
      : L.dark_guard_night;
    const captureBtnLabel = this._composerCtrl.capturingSnapshot
      ? L.snapshot_capturing
      : !canCaptureNow
        ? `${L.snapshot_now_btn}${formatDashSep(this._resolvedLang())}${guardTip}`
        : L.snapshot_now_btn;

    const selectedPhaseLabel = this._selectedPhaseFilter
      ? macro.segments.find((s) => s.phase === this._selectedPhaseFilter)?.phaseLabel ||
        this._selectedPhaseFilter
      : null;
    const selectedTagObj = selectedTagLower
      ? filterTags.find((t) => t.id.toLowerCase() === selectedTagLower) || {
          id: this._selectedTagFilter!,
          label: this._selectedTagFilter!,
          icon: "mdi:tag-outline",
        }
      : null;
    const selectedCameraLabel = this._selectedCameraId
      ? cameras.find((c) => c.entity_id === this._selectedCameraId)?.label || this._selectedCameraId
      : null;
    const drawerFilterCount =
      (searchQuery ? 1 : 0) +
      (this._selectedTagFilter ? 1 : 0) +
      (this._filter === "all" && this._photosOnly ? 1 : 0);
    const activeFilterCount =
      (selectedPhaseLabel ? 1 : 0) +
      (this._selectedDateKey ? 1 : 0) +
      (this._selectedTagFilter ? 1 : 0) +
      (selectedCameraLabel ? 1 : 0) +
      (this._starredOnly ? 1 : 0) +
      (this._photosOnly ? 1 : 0) +
      (searchQuery ? 1 : 0);
    const showStarToggle = starredEntryCount > 0 || starredSnapCount > 0 || this._starredOnly;
    const showPhotosOnlyInDrawer =
      this._filter === "all" && (allSnapshots.length > 0 || this._photosOnly);
    const sortLabel = `${L.sort_order_label}: ${this._newestFirst ? L.sort_newest : L.sort_oldest}`;
    const phaseGroups =
      this._filter === "all" && orderedItems.length
        ? groupTimelineByPhase(visibleItems, macro, run, this._resolvedLang(), L.phase_ongoing)
        : [];

    return html`
      <ha-card @keydown=${this._onCardKeydown}>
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

        ${
          error
            ? html`
              <div class="kc-alert is-error jr-inline-error" role="alert" data-journal-inline-error="true">
                <span class="kc-alert-body">
                  <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                  <span>${error}</span>
                </span>
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-journal-retry="true"
                  @click=${this._onRetry}
                >
                  <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                  <span>${L.retry}</span>
                </button>
              </div>
            `
            : nothing
        }

        <div class="jr-toolbar">
          <select
            class="jr-select kc-select"
            id="jr-run-select"
            aria-label=${L.run_switcher_label}
            title=${`${runDisplayLabel(run)} (${run.run_id})`}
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
              aria-expanded=${this._composerCtrl.composerOpen ? "true" : "false"}
              aria-controls=${this._composerCtrl.composerOpen ? "jr-composer-panel" : nothing}
              @click=${() => this._composerCtrl.toggleComposer(run)}
            >
              <ha-icon icon=${this._composerCtrl.composerOpen ? "mdi:minus" : "mdi:plus"} aria-hidden="true"></ha-icon>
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
                      aria-label=${captureBtnLabel}
                      title=${captureBtnLabel}
                      ?disabled=${!canCaptureNow || this._composerCtrl.capturingSnapshot}
                      @click=${() => void this._composerCtrl.captureSnapshotNow(this._selectedCameraId)}
                    >
                      <ha-icon
                        class=${this._composerCtrl.capturingSnapshot ? "jr-spin" : ""}
                        icon=${this._composerCtrl.capturingSnapshot ? "mdi:loading" : "mdi:camera-outline"}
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
              class="kc-icon-btn ${this._exportCtrl.open ? "is-active" : ""}"
              data-toggle-export="true"
              aria-label=${L.export_btn}
              title=${L.export_btn}
              aria-expanded=${this._exportCtrl.open ? "true" : "false"}
              aria-controls=${this._exportCtrl.open ? "jr-export-panel" : nothing}
              @click=${() => {
                this._closeEntryMenu(false);
                this._exportCtrl.toggle();
              }}
            >
              <ha-icon icon="mdi:download-outline" aria-hidden="true"></ha-icon>
            </button>
          </div>
        </div>

        ${renderRunSummaryBlock({
          run,
          labels: L,
          phaseProgressTpl: this._renderPhaseProgress(macro, L),
          lang: this._resolvedLang(),
          showFacts: run.status === "completed" || showHeader,
          editRunOpen: this._composerCtrl.editRunOpen,
          onToggleEditRun: () => {
            this._closeEntryMenu(false);
            this._composerCtrl.toggleEditRun(run);
          },
        })}

        ${this._renderEditRunPanel(run, L)}
        ${this._renderComposer(payload, run, L)}
        ${renderExportPanel({
          open: this._exportCtrl.open,
          runsCount: runs.length,
          exportScope: this._exportCtrl.scope,
          includeHourly: this._exportCtrl.includeHourly,
          exportDisabled,
          zipAvailable,
          zipContentsText,
          downloading: this._exportCtrl.downloading,
          downloadingFormat: this._exportCtrl.downloadingFormat,
          labels: L,
          onClose: () => this._exportCtrl.close(true),
          onScopeChange: (scope) => this._exportCtrl.setScope(scope),
          onIncludeHourlyChange: (includeHourly) =>
            this._exportCtrl.setIncludeHourly(includeHourly),
          onDownload: (fmt) => {
            void this._exportCtrl.download(fmt);
          },
        })}

        ${
          this._feedbackText
            ? html`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind === "is-error" ? "alert" : "status"}
            >
              <span class="kc-alert-body">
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
                  this._focusSelectorAfterUpdate('#jr-run-select, [data-toggle-composer="true"]');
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
                ["photos", L.filter_photos, allSnapshots.length],
              ] as const
            ).map(([key, label, count]) => {
              const selected = this._filter === key;
              return html`
                <button
                  type="button"
                  id=${`jr-tab-${key}`}
                  role="tab"
                  class="kc-seg-btn"
                  data-filter=${key}
                  aria-selected=${selected ? "true" : "false"}
                  aria-controls="jr-tabpanel"
                  tabindex=${selected ? "0" : "-1"}
                  @click=${() => {
                    this._closeEntryMenu(false);
                    this._filter = key;
                    this._resetPagination();
                  }}
                  @keydown=${(ev: KeyboardEvent) => this._onTabKeyDown(ev, key)}
                >
                  <span>${label}</span>
                  ${count > 0 ? html`<span class="jr-tab-count">${count}</span>` : nothing}
                </button>
              `;
            })}
          </div>

          <div class="jr-view-controls">
            ${
              showStarToggle
                ? html`
                  <button
                    type="button"
                    class="kc-icon-btn jr-toggle-icon ${this._starredOnly ? "is-active is-starred" : ""}"
                    data-toggle-starred="true"
                    aria-label=${L.filter_starred}
                    title=${L.filter_starred}
                    aria-pressed=${this._starredOnly ? "true" : "false"}
                    @click=${() => {
                      this._starredOnly = !this._starredOnly;
                      this._resetPagination();
                    }}
                  >
                    <ha-icon
                      icon=${this._starredOnly ? "mdi:star" : "mdi:star-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                `
                : nothing
            }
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
                    aria-controls=${this._calendarOpen ? "jr-calendar-drawer" : nothing}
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
              class="kc-btn-secondary jr-filter-btn jr-search-toggle ${this._searchOpen || drawerFilterCount > 0 ? "is-active" : ""}"
              data-toggle-search="true"
              aria-label=${L.search_toggle}
              title=${L.search_toggle}
              aria-expanded=${this._searchOpen ? "true" : "false"}
              aria-controls=${this._searchOpen ? "jr-search-panel" : nothing}
              @click=${() => {
                this._searchOpen = !this._searchOpen;
                if (this._searchOpen) {
                  this._focusSelectorAfterUpdate('[data-journal-search="true"]');
                }
              }}
            >
              <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
              <span>${L.filter_btn}</span>
              ${
                drawerFilterCount > 0
                  ? html`<span class="jr-filter-badge kc-tabular" data-filter-badge="true">${drawerFilterCount}</span>`
                  : nothing
              }
            </button>

            <button
              type="button"
              class="kc-icon-btn jr-sort-icon-btn"
              data-toggle-sort="true"
              aria-label=${sortLabel}
              title=${sortLabel}
              @click=${() => {
                this._newestFirst = !this._newestFirst;
                this._resetPagination();
              }}
            >
              <ha-icon
                icon=${this._newestFirst ? "mdi:sort-descending" : "mdi:sort-ascending"}
                aria-hidden="true"
              ></ha-icon>
            </button>
          </div>
        </div>

        ${this._renderCalendarDrawer(macro, L)}

        ${renderSearchBar({
          open: this._searchOpen,
          searchQuery: this._searchQuery,
          showTagFilters: true,
          filterTags,
          selectedTagFilter: this._selectedTagFilter,
          showPhotosOnlyToggle: showPhotosOnlyInDrawer,
          photosOnly: this._photosOnly,
          labels: L,
          onQueryChange: (val) => {
            this._searchQuery = val;
            this._resetPagination();
          },
          onClearQuery: () => {
            this._searchQuery = "";
            this._resetPagination();
            this._focusSelectorAfterUpdate('[data-journal-search="true"]');
          },
          onToggleTag: (tagId) => {
            this._selectedTagFilter =
              this._selectedTagFilter?.toLowerCase() === tagId.toLowerCase() ? null : tagId;
            this._resetPagination();
          },
          onTogglePhotosOnly: () => {
            this._photosOnly = !this._photosOnly;
            this._resetPagination();
          },
        })}

        ${this._renderDaySummary(activeDayBucket, L)}

        ${renderActiveFilters({
          lang: this._resolvedLang(),
          selectedPhaseLabel,
          selectedTag: selectedTagObj,
          selectedCameraLabel,
          starredOnly: this._starredOnly,
          photosOnly: this._photosOnly,
          queryLower: searchQuery.toLowerCase(),
          searchQueryTrimmed: searchQuery,
          activeFilterCount,
          labels: L,
          onClearPhase: () => {
            this._selectedPhaseFilter = null;
            this._resetPagination();
          },
          onClearTag: () => {
            this._selectedTagFilter = null;
            this._resetPagination();
          },
          onClearCamera: () => {
            this._selectedCameraId = null;
            this._resetPagination();
          },
          onClearStarred: () => {
            this._starredOnly = false;
            this._resetPagination();
          },
          onClearPhotosOnly: () => {
            this._photosOnly = false;
            this._resetPagination();
          },
          onClearQuery: () => {
            this._searchQuery = "";
            this._resetPagination();
          },
          onClearAll: () => this._clearAllFilters(),
        })}

        <div id="jr-tabpanel" role="tabpanel" aria-labelledby=${`jr-tab-${this._filter}`}>
        ${
          this._filter === "photos"
            ? renderPhotoGallery({
                run,
                lang: this._resolvedLang(),
                cameras,
                selectedCameraId: this._selectedCameraId,
                timelapseEnabled,
                snapshots: visibleSnapshots,
                totalMatchingCount: orderedSnapshots.length,
                totalSnapshotCount: allSnapshots.length,
                hasActiveFilters: activeFilterCount > 0,
                mediaUrls: this._mediaUrls,
                isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
                labels: L,
                onSelectCamera: (camId) => {
                  this._selectedCameraId = camId;
                  this._resetPagination();
                },
                onOpenTimelapse: (r) => this._lightboxCtrl.openTimelapse(r),
                onOpenCameraTimelapse: (r, cam) => this._lightboxCtrl.openCameraTimelapse(r, cam),
                onOpenSnapshot: (globalIndex) => {
                  const filteredList = indexedSnapshots.map((entry) => entry.snap);
                  const filteredIdx = indexedSnapshots.findIndex(
                    (entry) => entry.globalIndex === globalIndex,
                  );
                  if (filteredIdx >= 0) {
                    this._lightboxCtrl.openSnapshotFromList(filteredList, filteredIdx);
                  } else {
                    this._lightboxCtrl.openSnapshot(globalIndex);
                  }
                },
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
                <div class="jr-timeline">
                  ${phaseGroups.map(
                    (group) => html`
                      <div class="jr-phase-group">
                        ${renderPhaseGroupHeader({
                          group,
                          labels: L,
                          headerItemProps: group.headerEntry
                            ? this._buildTimelineItemProps(
                                group.headerEntry,
                                payload,
                                multiCamera,
                                L,
                              )
                            : null,
                        })}
                        ${
                          group.items.length
                            ? html`
                              <div class="kc-divider-list jr-phase-items">
                                ${group.items.map((item) =>
                                  renderTimelineItem(
                                    this._buildTimelineItemProps(item, payload, multiCamera, L),
                                  ),
                                )}
                              </div>
                            `
                            : nothing
                        }
                      </div>
                    `,
                  )}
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
                          @click=${() => this._composerCtrl.toggleComposer(run)}
                        >
                          <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
                          <span>${L.first_entry_btn}</span>
                        </button>
                      `
                  }
                </div>
              `
        }
        </div>
      </ha-card>
      ${this._renderLightbox(payload, L)}
    `;
  }
}

defineElementOnce("kraut-control-journal-card", KrautControlJournalCard);
registerCustomCard(cardMeta("kraut-control-journal-card").card);
