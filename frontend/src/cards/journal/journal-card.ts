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
import { MediaLoaderController } from "../../controllers/media_loader.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { JOURNAL_CARD_I18N, type JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  consumeJournalHandoff,
  dispatchScrollToRun,
  hasFullRunCard,
  RUN_CARD_REGISTRY_EVENT,
  rememberActiveGrowbox,
} from "../../shared/nav_handoff.ts";
import { KC_TRICHOME_STYLES } from "../../shared/trichome.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_MARKDOWN_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalTagMeta,
  JournalTimelineItem,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  escapeAttrValue,
  focusAfterUpdate,
  handleRovingTabKeydown,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  unrefTimer,
} from "../shared.ts";
import { JournalComposerController } from "./composer_controller.ts";
import { JournalExportController } from "./export_controller.ts";
import {
  formatZipContentsSummary,
  type JournalCardConfig,
  type TimelineFilter,
} from "./formatters.ts";
import { JournalLightboxController } from "./lightbox_controller.ts";
import {
  renderActiveFilters,
  renderJournalToolbar,
  renderJournalViewBar,
  renderRunSummaryBlock,
  renderSearchBar,
} from "./render_header.ts";
import {
  renderPhaseGroupHeader,
  renderTimelineItem,
  type TimelineRowContext,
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
  clearFiltersBlockingItem,
  countActiveFilters,
  DEFAULT_JOURNAL_FILTERS,
  groupTimelineByPhase,
  type JournalFilterState,
  type MacroTimelineModel,
  matchesSnapshotFilters,
  matchesTimelineFilters,
} from "./timeline.ts";

const TIMELINE_PAGE_SIZE = 15;
const PHOTOS_PAGE_SIZE = 16;
const TAB_ORDER: readonly TimelineFilter[] = ["all", "photos"];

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
    KC_MARKDOWN_STYLES,
    KC_MEDIA_LIGHTBOX_STYLES,
    KC_TRICHOME_STYLES,
    ...JOURNAL_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _selectedRunId: { state: true },
    _filter: { state: true },
    _newestFirst: { state: true },
    _filters: { state: true },
    _searchOpen: { state: true },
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
    _highlightedEntryKey: { state: true },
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
  declare private _filters: JournalFilterState;
  declare private _searchOpen: boolean;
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
  declare private _highlightedEntryKey: string | null;
  private _highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private _scrollSeq = 0;
  private _docClickListening = false;
  private _runRegistryListening = false;

  private readonly _onRunCardRegistryChanged = (): void => {
    this.requestUpdate();
  };

  constructor() {
    super();
    const now = new Date();
    this._config = {};
    this._selectedRunId = null;
    this._filter = "all";
    this._newestFirst = true;
    this._filters = DEFAULT_JOURNAL_FILTERS;
    this._searchOpen = false;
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
    this._highlightedEntryKey = null;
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
      enqueueMediaFetch: (path, opts) => this._mediaLoader.enqueue(path, opts),
    });
    this._exportCtrl = new JournalExportController(this, {
      getHass: () => this._widget.hass,
      getPayload: () => this._widget.data,
      getFallbackEntity: () => this._config.entity,
      getLang: () => this._resolvedLang(),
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
      getLang: () => this._resolvedLang(),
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
    if (typeof window !== "undefined" && !this._runRegistryListening) {
      window.addEventListener(RUN_CARD_REGISTRY_EVENT, this._onRunCardRegistryChanged);
      this._runRegistryListening = true;
    }
    if (this._widget.data?.found) {
      this._consumePendingHandoff(this._widget.data);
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
    if (typeof window !== "undefined" && this._runRegistryListening) {
      window.removeEventListener(RUN_CARD_REGISTRY_EVENT, this._onRunCardRegistryChanged);
      this._runRegistryListening = false;
    }
    this._clearHighlightTimer();
    this._detachMenuDocListener();
  }

  private _clearHighlightTimer(): void {
    if (this._highlightTimer !== null) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    this._highlightedEntryKey = null;
    this._scrollSeq += 1;
  }

  private _highlightAndScrollToEntry(entryId: string): void {
    this._clearHighlightTimer();
    const seq = ++this._scrollSeq;
    this._highlightedEntryKey = entryId;
    this._highlightTimer = setTimeout(() => {
      this._highlightTimer = null;
      this._highlightedEntryKey = null;
    }, 2_200);
    unrefTimer(this._highlightTimer);
    void this.updateComplete.then(() => {
      if (!this.isConnected || seq !== this._scrollSeq) return;
      const row = this.shadowRoot?.querySelector<HTMLElement>(
        `[data-entry-id="${escapeAttrValue(entryId)}"]`,
      );
      if (!row || typeof row.scrollIntoView !== "function") return;
      const reduced =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      row.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    });
  }

  private _consumePendingHandoff(payload: JournalPayload): void {
    const handoff = consumeJournalHandoff(payload.entry_id);
    if (!handoff) return;
    const cameras = payload.cameras || [];
    const allItems = payload.timeline || [];

    if (handoff.tab === "photos" || handoff.tab === "all") {
      this._filter = handoff.tab;
    }
    const filterPatch: Partial<JournalFilterState> = {};
    if (handoff.cameraId && cameras.some((cam) => cam.entity_id === handoff.cameraId)) {
      filterPatch.cameraId = handoff.cameraId;
    }
    if (handoff.tag) {
      filterPatch.tag = handoff.tag;
    }
    if (Object.keys(filterPatch).length > 0) {
      this._patchFilters(filterPatch);
    } else {
      this._resetPagination();
    }

    if (handoff.entryKey) {
      const targetItem = allItems.find(
        (item) => item.entry_id === handoff.entryKey || item.id === handoff.entryKey,
      );
      if (targetItem) {
        if (handoff.tab !== "photos") {
          this._filter = "all";
        }
        this._filters = clearFiltersBlockingItem(this._filters, targetItem);
        if (this._filter === "all") {
          const orderedItems = this._getOrderedTimelineItems(allItems);
          const idx = orderedItems.findIndex((item) => item.entry_id === targetItem.entry_id);
          if (idx >= this._visibleTimelineCount) {
            this._visibleTimelineCount = idx + TIMELINE_PAGE_SIZE;
          }
          this._highlightAndScrollToEntry(targetItem.entry_id);
        }
      }
    }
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

  private _toggleEntryMenu(entryId: string): void {
    if (this._openMenuEntryId === entryId) {
      this._closeEntryMenu(false);
      return;
    }
    this._openMenuEntryId = entryId;
    this._attachMenuDocListener();
    focusAfterUpdate(this, `[data-entry-menu="${escapeAttrValue(entryId)}"] button:not(:disabled)`);
  }

  private _closeEntryMenu(restoreFocus = false): void {
    const prevId = this._openMenuEntryId;
    if (!prevId) return;
    this._openMenuEntryId = null;
    this._detachMenuDocListener();
    if (restoreFocus) {
      focusAfterUpdate(this, `[data-entry-menu-toggle="${escapeAttrValue(prevId)}"]`);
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
    const items = Array.from(
      this.shadowRoot?.querySelectorAll<HTMLButtonElement>(
        `[data-entry-menu="${escapeAttrValue(entryId)}"] button:not(:disabled)`,
      ) ?? [],
    );
    if (items.length === 0) return;
    const active = this.shadowRoot?.activeElement as HTMLButtonElement | null;
    handleRovingTabKeydown(
      ev,
      items,
      active && items.includes(active) ? active : items[0],
      (nextBtn) => nextBtn.focus(),
      "vertical",
    );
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
      this._mediaLoader.teardown();
    }
    this._widget.resetForConfig(targetChanged, false, { resync: targetChanged || langChanged });
  }

  set hass(hass: HomeAssistant | null | undefined) {
    if (!hass) {
      this._mediaLoader.teardown();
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
    const payload = this._widget.data;
    const rawRunId = this._selectedRunId;
    const activeRunId =
      payload?.runs?.find((item) => item.status === "active")?.selector ||
      (payload?.selected_run?.status === "active" ? payload.selected_run.selector : null);
    const targetRunId =
      rawRunId && activeRunId && rawRunId === activeRunId && this._widget.isSubscribed
        ? null
        : rawRunId;
    const params = buildStandardWsParams(this._resolvedLang(), this._config);
    if (targetRunId) params.run_id = targetRunId;
    return params;
  }

  private _computeWatchKey(): string {
    const hass = this._widget.hass;
    const payload = this._widget.data;
    const statusEid = payload?.status_entity_id || this._config.entity || "";
    const phaseEid = payload?.phase_entity_id || "";
    const statusState = statusEid ? hass?.states?.[statusEid] : undefined;
    const st = statusState?.state || "";
    const lightsOn = statusState?.attributes?.is_lights_on;
    const opMode = statusState?.attributes?.operating_mode;
    const ph = phaseEid ? hass?.states?.[phaseEid]?.state || "" : "";
    return `${this._resolvedLang()}|${this._selectedRunId || ""}|${st}|${String(lightsOn ?? "")}|${String(opMode ?? "")}|${ph}`;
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

  private _patchFilters(patch: Partial<JournalFilterState>, resetPages = true): void {
    this._filters = { ...this._filters, ...patch };
    if (resetPages) this._resetPagination();
  }

  private _resetRunScopedState(): void {
    this._clearHighlightTimer();
    this._composerCtrl.reset();
    this._exportCtrl.reset();
    this._lightboxCtrl.reset();
    this._filters = DEFAULT_JOURNAL_FILTERS;
    this._searchOpen = false;
    this._resetPagination();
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

    const filterPatch: Partial<JournalFilterState> = {};
    if (this._filters.dateKey && !macro.daysByDate.has(this._filters.dateKey)) {
      filterPatch.dateKey = null;
    }
    if (
      this._filters.phase &&
      !macro.segments.some((seg) => seg.phase === this._filters.phase) &&
      !timeline.some((item) => item.phase === this._filters.phase)
    ) {
      filterPatch.phase = null;
    }
    const cameras = payload.cameras || [];
    if (
      this._filters.cameraId &&
      !cameras.some((cam) => cam.entity_id === this._filters.cameraId)
    ) {
      filterPatch.cameraId = null;
    }
    if (Object.keys(filterPatch).length > 0) {
      this._filters = { ...this._filters, ...filterPatch };
    }
    this._composerCtrl.reconcile(snapshots, timeline);
    this._lightboxCtrl.reconcile(snapshots, timeline);
  }

  private _applyJournalPayload(payload: JournalPayload): void {
    const prevRunId = this._lastAppliedRunSelector;
    const nextRunId = payload.selected_run?.selector || null;
    if (prevRunId && nextRunId && prevRunId !== nextRunId) {
      this._actionGen += 1;
      this._mediaLoader.teardown();
      this._resetRunScopedState();
    }
    this._lastAppliedRunSelector = nextRunId;
    this._macroCachePayload = null;
    this._macroCacheModel = null;
    if (payload.found && payload.entry_id) {
      rememberActiveGrowbox(payload.entry_id, payload.growbox);
    }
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
      this._consumePendingHandoff(payload);
      if (typeof IntersectionObserver !== "function") {
        this._mediaLoader.hydratePaths(this._collectPayloadMediaPaths(payload));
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

  private _isActiveMutationTarget(runId: string, actionGen?: number): boolean {
    if (!this.isConnected) return false;
    if (actionGen !== undefined && actionGen !== this._actionGen) return false;
    return this._selectedRunId === null || this._selectedRunId === runId;
  }

  private _onRunSwitch = (ev: Event): void => {
    const sel = ev.target as HTMLSelectElement | null;
    const nextRun = sel?.value || null;
    this._actionGen += 1;
    this._selectedRunId = nextRun;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._resetRunScopedState();
    this._mediaLoader.teardown();
    void this._loadJournal(nextRun, true);
  };

  private _onTabKeyDown(ev: KeyboardEvent, currentKey: TimelineFilter): void {
    handleRovingTabKeydown(ev, TAB_ORDER, currentKey, (nextKey) => {
      if (nextKey !== "all") {
        this._clearHighlightTimer();
      }
      this._filter = nextKey;
      this._resetPagination();
      focusAfterUpdate(this, `#jr-tab-${nextKey}`);
    });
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

  private _clearAllFilters(): void {
    this._filters = DEFAULT_JOURNAL_FILTERS;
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

  private _getOrderedTimelineItems(
    allItems: readonly JournalTimelineItem[],
  ): JournalTimelineItem[] {
    const filteredItems = allItems.filter((item) => matchesTimelineFilters(item, this._filters));
    return this._newestFirst ? filteredItems : [...filteredItems].reverse();
  }

  private _editFullEntryFromLightbox(payload: JournalPayload, entryId: string): void {
    const allItems = payload.timeline || [];
    const targetItem = allItems.find((item) => item.entry_id === entryId);
    if (!targetItem) {
      this._lightboxCtrl.close(true);
      return;
    }
    this._lightboxCtrl.close(false);
    this._closeEntryMenu(false);
    this._filter = "all";
    this._filters = clearFiltersBlockingItem(this._filters, targetItem);
    const orderedItems = this._getOrderedTimelineItems(allItems);
    const idx = orderedItems.findIndex((item) => item.entry_id === entryId);
    if (idx >= this._visibleTimelineCount) {
      this._visibleTimelineCount = idx + TIMELINE_PAGE_SIZE;
    }
    this._composerCtrl.startEditEntry(targetItem);
  }

  private _renderSkeleton(L: Readonly<Record<JournalCardI18nKey, string>>): TemplateResult {
    const skelWidths = [
      ["48%", "86%"],
      ["40%", "74%"],
      ["44%", "80%"],
    ];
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
            ${skelWidths.map(
              ([w1, w2]) => html`
                <div class="jr-skel-entry">
                  <div class="kc-skel-box kc-skel-circle"></div>
                  <div class="kc-skel-lines">
                    <div class="kc-skel-box" style=${`width:${w1};height:13px;`}></div>
                    <div class="kc-skel-box" style=${`width:${w2};height:14px;`}></div>
                  </div>
                </div>
              `,
            )}
          </div>
        </div>
      </ha-card>
    `;
  }

  protected override render(): TemplateResult {
    const payload = this._widget.data;
    const error = this._widget.error;
    const L = this._labels();
    const showHeader = this._config.show_header !== false;

    if (error && !payload) {
      return html`
        <ha-card>
          ${renderCardErrorBox({ message: error, retryLabel: L.retry, onRetry: this._onRetry })}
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

    const lang = this._resolvedLang();
    const run = payload.selected_run;
    const runs = payload.runs || [run];
    const macro = this._getMacroTimeline(payload, run);
    const f = this._filters;
    const activeDayBucket = f.dateKey ? macro.daysByDate.get(f.dateKey) : undefined;
    const allItems = payload.timeline || [];
    const allSnapshots = payload.snapshots || [];
    const cameras = payload.cameras || [];
    const multiCamera = cameras.length >= 2;
    const searchQuery = f.searchQuery.trim();
    const filterTags = this._buildFilterTags(payload, allItems);
    const selectedTagLower = f.tag?.toLowerCase() ?? null;

    const orderedItems = this._getOrderedTimelineItems(allItems);
    const visibleItems = orderedItems.slice(0, this._visibleTimelineCount);

    const indexedSnapshots = allSnapshots
      .map((snap, globalIndex) => ({ snap, globalIndex }))
      .filter(({ snap }) => matchesSnapshotFilters(snap, f));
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

    const selectedPhaseLabel = f.phase
      ? macro.segments.find((s) => s.phase === f.phase)?.phaseLabel || f.phase
      : null;
    const selectedTagObj = selectedTagLower
      ? filterTags.find((t) => t.id.toLowerCase() === selectedTagLower) || {
          id: f.tag!,
          label: f.tag!,
          icon: "mdi:tag-outline",
        }
      : null;
    const selectedCameraLabel = f.cameraId
      ? cameras.find((c) => c.entity_id === f.cameraId)?.label || f.cameraId
      : null;
    const drawerFilterCount =
      (searchQuery ? 1 : 0) + (f.tag ? 1 : 0) + (this._filter === "all" && f.photosOnly ? 1 : 0);
    const activeFilterCount = countActiveFilters(f);
    const showStarToggle =
      allItems.some((item) => Boolean(item.starred)) ||
      allSnapshots.some((s) => Boolean(s.starred)) ||
      f.starredOnly;
    const showPhotosOnlyInDrawer =
      this._filter === "all" && (allSnapshots.length > 0 || f.photosOnly);
    const phaseGroups =
      this._filter === "all" && orderedItems.length
        ? groupTimelineByPhase(visibleItems, macro, run, lang, L.phase_ongoing)
        : [];

    const rowCtx: TimelineRowContext = {
      payload,
      lang,
      labels: L,
      mediaUrls: this._mediaUrls,
      isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
      showCameraLabel: multiCamera,
      composer: this._composerCtrl,
      lightbox: this._lightboxCtrl,
      openMenuEntryId: this._openMenuEntryId,
      highlightedEntryKey: this._highlightedEntryKey,
      expandedBodyIds: this._expandedBodyIds,
      onToggleBody: (entryId) => {
        const next = new Set(this._expandedBodyIds);
        if (next.has(entryId)) next.delete(entryId);
        else next.add(entryId);
        this._expandedBodyIds = next;
      },
      onToggleEntryMenu: (entryId) => this._toggleEntryMenu(entryId),
      onCloseEntryMenu: (restoreFocus) => this._closeEntryMenu(restoreFocus),
      onMenuKeyDown: (ev, entryId) => this._onMenuKeyDown(ev, entryId),
      onImageError: (path) => this._mediaLoader.onImageError(path),
    };

    const feedbackTone =
      this._feedbackKind === "is-error"
        ? "error"
        : this._feedbackKind === "is-warn"
          ? "warn"
          : "ok";

    return html`
      <ha-card @keydown=${this._onCardKeydown}>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:notebook-edit-outline",
                title: L.title,
                growboxBadge: payload.growbox,
              })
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

        ${renderJournalToolbar({
          payload,
          run,
          runs,
          lang,
          selectedCameraId: f.cameraId,
          composer: this._composerCtrl,
          exportCtrl: this._exportCtrl,
          labels: L,
          onRunSwitch: this._onRunSwitch,
          onToggleExport: () => {
            this._closeEntryMenu(false);
            this._exportCtrl.toggle();
          },
          onJumpToRun: hasFullRunCard(payload.entry_id)
            ? () => dispatchScrollToRun(payload.entry_id)
            : undefined,
        })}

        ${renderRunSummaryBlock({
          run,
          labels: L,
          phaseProgressTpl: renderPhaseProgress({
            model: macro,
            labels: L,
            selectedPhaseFilter: f.phase,
            onTogglePhase: (phase) =>
              this._patchFilters({ phase: f.phase === phase ? null : phase }),
          }),
          lang,
          showFacts: run.status === "completed" || showHeader,
          editRunOpen: this._composerCtrl.editRunOpen,
          onToggleEditRun: () => {
            this._closeEntryMenu(false);
            this._composerCtrl.toggleEditRun(run);
          },
        })}

        ${renderEditRunPanel(this._composerCtrl, run, L)}
        ${renderComposer({
          composer: this._composerCtrl,
          payload,
          run,
          entityId: payload.status_entity_id || this._config.entity,
          mediaUrls: this._mediaUrls,
          isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
          labels: L,
        })}
        ${renderExportPanel({
          exportCtrl: this._exportCtrl,
          runsCount: runs.length,
          exportDisabled,
          zipAvailable,
          zipContentsText,
          labels: L,
        })}

        ${
          this._feedbackText
            ? renderDismissibleAlert({
                message: this._feedbackText,
                tone: feedbackTone,
                extraClass: "jr-feedback",
                dismissLabel: L.close,
                onDismiss: () => {
                  this._feedbackText = "";
                  this._feedbackKind = "";
                  focusAfterUpdate(this, '#jr-run-select, [data-toggle-composer="true"]');
                },
              })
            : nothing
        }

        ${
          run.notes
            ? html`<div class="jr-run-notes">
              <strong>${L.closing_notes}:</strong> ${run.notes}
            </div>`
            : nothing
        }

        ${renderJournalViewBar({
          activeTab: this._filter,
          timelineCount: allItems.length,
          snapshotCount: allSnapshots.length,
          showStarToggle,
          starredOnly: f.starredOnly,
          showCalendarToggle: Boolean(macro.segments.length || macro.days.length),
          calendarOpen: this._calendarOpen,
          selectedDateKey: f.dateKey,
          searchOpen: this._searchOpen,
          drawerFilterCount,
          newestFirst: this._newestFirst,
          labels: L,
          onSelectTab: (key) => {
            this._closeEntryMenu(false);
            if (key !== "all") {
              this._clearHighlightTimer();
            }
            this._filter = key;
            this._resetPagination();
          },
          onTabKeyDown: (ev, key) => this._onTabKeyDown(ev, key),
          onToggleStarred: () => this._patchFilters({ starredOnly: !f.starredOnly }),
          onToggleCalendar: () => {
            this._calendarOpen = !this._calendarOpen;
          },
          onToggleSearch: () => {
            this._searchOpen = !this._searchOpen;
            if (this._searchOpen) {
              focusAfterUpdate(this, '[data-journal-search="true"]');
            }
          },
          onToggleSort: () => {
            this._newestFirst = !this._newestFirst;
            this._resetPagination();
          },
        })}

        ${renderCalendarDrawer({
          open: this._calendarOpen,
          model: macro,
          lang,
          labels: L,
          calendarYear: this._calendarYear,
          calendarMonth0: this._calendarMonth0,
          selectedDateKey: f.dateKey,
          onToggleDay: (dateKey) =>
            this._patchFilters({ dateKey: f.dateKey === dateKey ? null : dateKey }),
          onShiftCalendarMonth: (delta) => this._shiftCalendarMonth(delta),
        })}

        ${renderSearchBar({
          open: this._searchOpen,
          searchQuery: f.searchQuery,
          showTagFilters: true,
          filterTags,
          selectedTagFilter: f.tag,
          showPhotosOnlyToggle: showPhotosOnlyInDrawer,
          photosOnly: f.photosOnly,
          labels: L,
          onQueryChange: (val) => this._patchFilters({ searchQuery: val }),
          onClearQuery: () => {
            this._patchFilters({ searchQuery: "" });
            focusAfterUpdate(this, '[data-journal-search="true"]');
          },
          onToggleTag: (tagId) =>
            this._patchFilters({
              tag: f.tag?.toLowerCase() === tagId.toLowerCase() ? null : tagId,
            }),
          onTogglePhotosOnly: () => this._patchFilters({ photosOnly: !f.photosOnly }),
        })}

        ${renderDaySummary({
          bucket: activeDayBucket,
          lang,
          labels: L,
          onClearDayFilter: () => this._patchFilters({ dateKey: null }, false),
        })}

        ${renderActiveFilters({
          lang,
          selectedPhaseLabel,
          selectedTag: selectedTagObj,
          selectedCameraLabel,
          starredOnly: f.starredOnly,
          photosOnly: f.photosOnly,
          queryLower: searchQuery.toLowerCase(),
          searchQueryTrimmed: searchQuery,
          activeFilterCount,
          labels: L,
          onClearPhase: () => this._patchFilters({ phase: null }),
          onClearTag: () => this._patchFilters({ tag: null }),
          onClearCamera: () => this._patchFilters({ cameraId: null }),
          onClearStarred: () => this._patchFilters({ starredOnly: false }),
          onClearPhotosOnly: () => this._patchFilters({ photosOnly: false }),
          onClearQuery: () => this._patchFilters({ searchQuery: "" }),
          onClearAll: () => this._clearAllFilters(),
        })}

        <div id="jr-tabpanel" role="tabpanel" aria-labelledby=${`jr-tab-${this._filter}`}>
        ${
          this._filter === "photos"
            ? renderPhotoGallery({
                run,
                lang,
                cameras,
                selectedCameraId: f.cameraId,
                timelapseEnabled,
                snapshots: visibleSnapshots,
                totalMatchingCount: orderedSnapshots.length,
                totalSnapshotCount: allSnapshots.length,
                hasActiveFilters: activeFilterCount > 0,
                mediaUrls: this._mediaUrls,
                isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
                labels: L,
                onSelectCamera: (camId) => this._patchFilters({ cameraId: camId }),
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
                onImageError: (path) => this._mediaLoader.onImageError(path),
              })
            : orderedItems.length
              ? html`
                <div class="jr-timeline">
                  ${phaseGroups.map(
                    (group) => html`
                      <div class="jr-phase-group">
                        ${renderPhaseGroupHeader(group, rowCtx)}
                        ${
                          group.items.length
                            ? html`
                              <div class="kc-divider-list jr-phase-items">
                                ${group.items.map((item) => renderTimelineItem(item, rowCtx))}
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
      ${renderLightbox({
        lightboxCtrl: this._lightboxCtrl,
        composerCtrl: this._composerCtrl,
        timeline: allItems,
        mediaUrls: this._mediaUrls,
        mediaFailed: this._mediaLoader.hasFailed(this._lightboxCtrl.media?.path),
        labels: L,
        onEditFullEntry: (entryId) => this._editFullEntryFromLightbox(payload, entryId),
        onImageError: (path) => this._mediaLoader.onImageError(path),
        onRetryMedia: (path) => this._mediaLoader.retry(path),
      })}
    `;
  }
}

defineElementOnce("kraut-control-journal-card", KrautControlJournalCard);
registerCustomCard(cardMeta("kraut-control-journal-card").card);
