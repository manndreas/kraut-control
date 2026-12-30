/**
 * Unified Grow Journal & Interactive Timeline Card (`custom:kraut-control-journal-card`).
 *
 * Every entry (manual note, camera snapshot, trichome check, AI Grow Check, or
 * phase change) uses one uniform card row, inline editor, star toggle, and delete
 * flow. View tabs switch cleanly between the chronological Timeline and the
 * visual Photo Gallery + Timelapse player.
 */

import { html, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { KC_MEDIA_LIGHTBOX_STYLES } from "../../components/media_lightbox.ts";
import { CardWidthController } from "../../controllers/card_width.ts";
import { MediaLoaderController } from "../../controllers/media_loader.ts";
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
  HassEntityState,
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalTagMeta,
  JournalTimelineItem,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  escapeAttrValue,
  focusAfterUpdate,
  handleRovingTabKeydown,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  unrefTimer,
} from "../shared.ts";
import { JournalComposerController } from "./composer_controller.ts";
import { JournalExportController, normalizeExportZipUrl } from "./export_controller.ts";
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
  toLocalDateKey,
} from "./timeline.ts";

const TIMELINE_PAGE_SIZE = 15;
const MOBILE_TIMELINE_PAGE_SIZE = 8;
const MOBILE_TIMELINE_MAX_WIDTH_PX = 520;
const PHOTOS_PAGE_SIZE = 16;
const TAB_ORDER: readonly TimelineFilter[] = ["all", "photos"];
const _DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _asArray<T>(value: readonly T[] | null | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

function _normalizeTagKey(value: string | null | undefined): string | null {
  const normalized = _trimStr(value).normalize("NFC").toLowerCase();
  return normalized || null;
}

function _normalizeCameraId(value: string | null | undefined): string | null {
  const normalized = _trimStr(value).toLowerCase();
  return normalized || null;
}

function _normalizeFilePath(value: string | null | undefined): string {
  return _trimStr(value).replace(/^\/+/, "");
}

function _getHassEntityState(
  hass: HomeAssistant | null,
  entityId: string,
): HassEntityState | undefined {
  const states = hass?.states;
  // Guard with Object.hasOwn so prototype keys ("toString", "constructor") never resolve.
  if (!entityId || !states || typeof states !== "object" || !Object.hasOwn(states, entityId)) {
    return undefined;
  }
  return states[entityId];
}

function _getOwnAttr(
  attrs: Readonly<Record<string, unknown>> | null | undefined,
  key: string,
): unknown {
  if (!attrs || typeof attrs !== "object" || !Object.hasOwn(attrs, key)) {
    return undefined;
  }
  return attrs[key];
}

function _parseValidDateKeyYearMonth(dateKey: string): { year: number; month0: number } | null {
  const m = _DATE_KEY_RE.exec(dateKey.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month0 = Number(m[2]) - 1;
  const day = Number(m[3]);
  // Validate against local noon so DST midnight transitions cannot shift the month and rollovers fail.
  const d = new Date(year, month0, day, 12, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month0 || d.getDate() !== day) {
    return null;
  }
  return { year: d.getFullYear(), month0: d.getMonth() };
}

function _parseTimestampCalendarMonth(
  raw: string | null | undefined,
): { year: number; month0: number } | null {
  const dateKey = toLocalDateKey(raw);
  return dateKey ? _parseValidDateKeyYearMonth(dateKey) : null;
}

export class KrautControlJournalCard extends KrautWidgetCard<JournalCardConfig, JournalPayload> {
  protected static override _meta = cardMeta("kraut-control-journal-card");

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
    _expandedContentIds: { state: true },
    _openMenuEntryId: { state: true },
    _highlightedEntryKey: { state: true },
  };

  private _lastAppliedRunSelector: string | null = null;
  private _actionGen = 0;
  private _liveDarkGuardOverride = false;
  private _hasExpandedPagination = false;
  private _macroCachePayload: JournalPayload | null = null;
  private _macroCacheModel: MacroTimelineModel | null = null;
  private readonly _cardWidth: CardWidthController;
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
  declare private _expandedContentIds: ReadonlySet<string>;
  declare private _openMenuEntryId: string | null;
  declare private _highlightedEntryKey: string | null;
  private _highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private _pageSizeFrame: number | null = null;
  private _scrollSeq = 0;
  private _docClickListening = false;
  private _runRegistryListening = false;

  private readonly _onRunCardRegistryChanged = (): void => {
    this.requestUpdate();
  };

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_journal",
      fallbackType: "kraut_control/journal",
      initialConfig: {},
      retryCooldownMs: 15_000,
    });
    const now = new Date();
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
    this._expandedContentIds = new Set();
    this._openMenuEntryId = null;
    this._highlightedEntryKey = null;
    this._cardWidth = new CardWidthController(this, () => {
      if (this._pageSizeFrame !== null) return;
      // Defer pagination resize updates to the next animation frame so shrinking card height
      // never mutates layout inside ResizeObserver delivery.
      this._pageSizeFrame = requestAnimationFrame(() => {
        this._pageSizeFrame = null;
        this._syncResponsivePageSize();
      });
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
      getFallbackEntity: () => _trimStr(this._config.entity) || undefined,
      getLang: () => this._resolvedLang(),
      getLabels: () => this._labels(),
      getActionGen: () => this._actionGen,
      isActiveMutationTarget: (runSelector, actionGen) =>
        this._isActiveMutationTarget(runSelector, actionGen),
      onOpen: () => {
        this._closeEntryMenu(false);
        this._composerCtrl.closePanels();
      },
      setFeedback: (text, kind) => {
        this._feedbackText = text;
        this._feedbackKind = kind;
      },
    });
    this._composerCtrl = new JournalComposerController(this, {
      getHass: () => this._widget.hass,
      getPayload: () => this._effectivePayload(),
      getFallbackEntity: () => _trimStr(this._config.entity) || undefined,
      getLang: () => this._resolvedLang(),
      getLabels: () => this._labels(),
      getActionGen: () => this._actionGen,
      isActiveMutationTarget: (runSelector, actionGen) =>
        this._isActiveMutationTarget(runSelector, actionGen),
      reloadRun: (runSelector) => this._loadJournal(runSelector),
      setFeedback: (text, kind) => {
        this._feedbackText = text;
        this._feedbackKind = kind;
      },
      isLightboxOpen: () => this._lightboxCtrl.media !== null,
      setLightboxActionError: (message) => {
        this._lightboxCtrl.setActionError(message);
      },
      onPanelOpen: () => {
        this._closeEntryMenu(false);
        this._exportCtrl.close();
      },
      onMediaRemoved: (filePath) => {
        const cleanRemoved = _normalizeFilePath(filePath);
        const openPath = _normalizeFilePath(this._lightboxCtrl.media?.filePath);
        // Only clear confirmation and close when the removed file is the currently open photo.
        if (cleanRemoved && openPath === cleanRemoved) {
          this._lightboxCtrl.cancelConfirmDelete(false);
          this._lightboxCtrl.close();
        }
      },
    });
  }

  private _afterUpdate(cb: () => void): void {
    void this.updateComplete.then(
      () => {
        if (this.isConnected) {
          cb();
        }
      },
      () => undefined,
    );
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined" && !this._runRegistryListening) {
      window.addEventListener(RUN_CARD_REGISTRY_EVENT, this._onRunCardRegistryChanged);
      this._runRegistryListening = true;
    }
    if (this._widget.data?.found && this._widget.data.selected_run) {
      this._consumePendingHandoff(this._widget.data);
      this._afterUpdate(() => this._observeOrHydrateMedia());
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
    this._clearPageSizeFrame();
    this._clearHighlightTimer();
    this._closeEntryMenu(false);
  }

  private _clearPageSizeFrame(): void {
    if (this._pageSizeFrame !== null) {
      cancelAnimationFrame(this._pageSizeFrame);
      this._pageSizeFrame = null;
    }
  }

  private _syncResponsivePageSize(): void {
    const nextPageSize = this._timelinePageSize();
    if (!this._hasExpandedPagination && this._visibleTimelineCount !== nextPageSize) {
      this._visibleTimelineCount = nextPageSize;
    }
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
    this._afterUpdate(() => {
      if (seq !== this._scrollSeq) return;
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
    const cameras = _asArray(payload.cameras);
    const allItems = _asArray(payload.timeline);

    if (handoff.tab === "photos" || handoff.tab === "all") {
      if (handoff.tab !== "all") {
        this._clearHighlightTimer();
      }
      this._filter = handoff.tab;
    }
    const filterPatch: Partial<JournalFilterState> = {};
    const handoffCameraKey = _normalizeCameraId(handoff.cameraId);
    if (handoffCameraKey) {
      const matchedCam = cameras.find(
        (cam) => _normalizeCameraId(cam.entity_id) === handoffCameraKey,
      );
      if (matchedCam) {
        filterPatch.cameraId = matchedCam.entity_id;
      }
    }
    const handoffTag = _trimStr(handoff.tag);
    if (handoffTag) {
      filterPatch.tag = handoffTag;
    }
    if (Object.keys(filterPatch).length > 0) {
      this._patchFilters(filterPatch);
    } else {
      this._resetPagination();
    }

    const handoffEntryKey = _trimStr(handoff.entryKey);
    if (handoffEntryKey) {
      const targetItem = allItems.find(
        (item) =>
          _trimStr(item.entry_id) === handoffEntryKey || _trimStr(item.id) === handoffEntryKey,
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
            this._hasExpandedPagination = true;
            this._visibleTimelineCount = idx + this._timelinePageSize();
          }
          const highlightId = _trimStr(targetItem.entry_id);
          if (highlightId) {
            this._highlightAndScrollToEntry(highlightId);
          }
        }
      }
    }
  }

  private _attachMenuDocListener(): void {
    if (this._docClickListening || typeof document === "undefined") return;
    document.addEventListener("click", this._onDocumentClick);
    this._docClickListening = true;
  }

  private _detachMenuDocListener(): void {
    if (!this._docClickListening || typeof document === "undefined") return;
    document.removeEventListener("click", this._onDocumentClick);
    this._docClickListening = false;
  }

  private _onDocumentClick = (ev: MouseEvent): void => {
    if (!this._openMenuEntryId) return;
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    const root = this.shadowRoot;
    const insideMenu =
      root !== null &&
      path.some(
        (node) =>
          node instanceof Element &&
          root.contains(node) &&
          (node.hasAttribute("data-entry-menu") || node.hasAttribute("data-entry-menu-toggle")),
      );
    if (!insideMenu) {
      this._closeEntryMenu(false);
    }
  };

  private _toggleEntryMenu(entryId: string): void {
    const cleanId = _trimStr(entryId);
    if (!cleanId) return;
    if (this._openMenuEntryId === cleanId) {
      this._closeEntryMenu(false);
      return;
    }
    this._openMenuEntryId = cleanId;
    this._attachMenuDocListener();
    focusAfterUpdate(
      this,
      `[data-entry-menu="${escapeAttrValue(cleanId)}"] button:not(:disabled)`,
      () => this._openMenuEntryId === cleanId,
    );
  }

  private _closeEntryMenu(restoreFocus = false): void {
    const prevId = this._openMenuEntryId;
    if (!prevId) return;
    this._openMenuEntryId = null;
    this._detachMenuDocListener();
    if (restoreFocus) {
      focusAfterUpdate(
        this,
        `[data-entry-menu-toggle="${escapeAttrValue(prevId)}"]`,
        () => this._openMenuEntryId === null,
      );
    }
  }

  private _onMenuKeyDown(ev: KeyboardEvent, entryId: string): void {
    if (ev.isComposing) return;
    if (ev.key === "Escape" && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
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
    if (
      ev.key === "Escape" &&
      !ev.isComposing &&
      !ev.altKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      this._openMenuEntryId
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      this._closeEntryMenu(true);
      return;
    }
    this._composerCtrl.handleConfirmKeydown(ev);
  };

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): JournalCardConfig {
    return { ...((rawInput as JournalCardConfig) || {}) };
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: JournalPayload): void {
    this._applyJournalPayload(payload);
  }

  protected override _configResetAction(
    prevConfig: JournalCardConfig,
    nextConfig: JournalCardConfig,
  ): ConfigResetAction {
    if (
      _trimStr(nextConfig.growbox) !== _trimStr(prevConfig.growbox) ||
      _trimStr(nextConfig.entity) !== _trimStr(prevConfig.entity)
    ) {
      return "clear";
    }
    return _trimStr(nextConfig.language) !== _trimStr(prevConfig.language) ? "refetch" : "none";
  }

  protected override _onConfigChanged(
    prevConfig: JournalCardConfig,
    nextConfig: JournalCardConfig,
  ): void {
    const targetChanged =
      _trimStr(nextConfig.growbox) !== _trimStr(prevConfig.growbox) ||
      _trimStr(nextConfig.entity) !== _trimStr(prevConfig.entity);
    if (targetChanged) {
      this._actionGen += 1;
      this._selectedRunId = null;
      this._lastAppliedRunSelector = null;
      this._liveDarkGuardOverride = false;
      this._macroCachePayload = null;
      this._macroCacheModel = null;
      this._feedbackText = "";
      this._feedbackKind = "";
      this._resetRunScopedState();
      this._mediaLoader.teardown();
    }
  }

  protected override _onHassChanged(
    _prevHass: HomeAssistant | null | undefined,
    nextHass: HomeAssistant | null | undefined,
  ): void {
    if (!nextHass) {
      this._actionGen += 1;
      this._liveDarkGuardOverride = false;
      this._clearHighlightTimer();
      this._closeEntryMenu(false);
      this._mediaLoader.teardown();
    } else if (this.isConnected) {
      this._reconcileLiveDarkGuard();
    }
  }

  override getCardSize(): number {
    const data = this._widget.data;
    if (!data) return super.getCardSize();
    if (!data.found || !data.selected_run) return 2;
    return 6;
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _labels(): Readonly<Record<JournalCardI18nKey, string>> {
    return resolveCardLabels(JOURNAL_CARD_I18N, this._resolvedLang());
  }

  private _resolveEntityId(payload: JournalPayload | null): string {
    return _trimStr(payload?.status_entity_id) || _trimStr(this._config.entity);
  }

  private _isLiveFloweringDarkGuard(payload: JournalPayload | null): boolean {
    if (!payload?.dark_period_light_leak_guard) return false;
    if (payload.is_lights_on === false) return true;
    const statusState = _getHassEntityState(this._widget.hass, this._resolveEntityId(payload));
    return _getOwnAttr(statusState?.attributes, "is_lights_on") === false;
  }

  private _applyDarkGuardOverlay(payload: JournalPayload): JournalPayload {
    if (
      this._isLiveFloweringDarkGuard(payload) &&
      (payload.is_lights_on !== false || payload.can_capture_snapshot_now)
    ) {
      return {
        ...payload,
        is_lights_on: false,
        can_capture_snapshot_now: false,
      };
    }
    return payload;
  }

  /**
   * Fail closed on Invariant #4 whenever flowering dark-period protection is active
   * either in the payload or on the live HA status entity before the next WS push arrives.
   */
  private _effectivePayload(): JournalPayload | null {
    const payload = this._widget.data;
    return payload ? this._applyDarkGuardOverlay(payload) : null;
  }

  private _reconcileLiveDarkGuard(): void {
    const raw = this._widget.data;
    if (!raw) return;
    const effective = this._applyDarkGuardOverlay(raw);
    const activeOverride = effective !== raw;
    if (activeOverride === this._liveDarkGuardOverride) return;
    this._liveDarkGuardOverride = activeOverride;
    this._composerCtrl.reconcilePhotoMode(effective);
    this.requestUpdate();
  }

  protected override _wsParams(): Record<string, unknown> {
    const payload = this._widget.data;
    const rawRunId = _trimStr(this._selectedRunId) || null;
    const activeRunId =
      _trimStr(_asArray(payload?.runs).find((item) => item.status === "active")?.selector) ||
      (payload?.selected_run?.status === "active" ? _trimStr(payload.selected_run.selector) : "") ||
      null;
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
    const statusEid = this._resolveEntityId(payload);
    const phaseEid = _trimStr(payload?.phase_entity_id);
    const statusState = _getHassEntityState(hass, statusEid);
    const st = typeof statusState?.state === "string" ? statusState.state : "";
    const lightsOn = _getOwnAttr(statusState?.attributes, "is_lights_on");
    const opMode = _getOwnAttr(statusState?.attributes, "operating_mode");
    const phaseState = _getHassEntityState(hass, phaseEid);
    const ph = typeof phaseState?.state === "string" ? phaseState.state : "";
    return `${this._resolvedLang()}|${this._selectedRunId || ""}|${st}|${String(lightsOn ?? "")}|${String(opMode ?? "")}|${ph}`;
  }

  private _setCalendarMonth(year: number, month0: number): void {
    // Anchor at local noon to match timeline.ts and prevent DST midnight boundary drift.
    const d = new Date(year, month0, 1, 12, 0, 0);
    if (!Number.isFinite(d.getTime())) return;
    this._calendarYear = d.getFullYear();
    this._calendarMonth0 = d.getMonth();
  }

  private _syncCalendarAnchor(run: JournalRunSummary, macro: MacroTimelineModel): void {
    const finAnchor = _parseTimestampCalendarMonth(run.finished_at);
    if (finAnchor) {
      this._setCalendarMonth(finAnchor.year, finAnchor.month0);
      return;
    }
    if (macro.days.length > 0) {
      const latestKey = macro.days[macro.days.length - 1].dateKey;
      const latestAnchor = _parseValidDateKeyYearMonth(latestKey);
      if (latestAnchor) {
        this._setCalendarMonth(latestAnchor.year, latestAnchor.month0);
        return;
      }
    }
    const startAnchor =
      run.status === "active" ? null : _parseTimestampCalendarMonth(run.started_at);
    if (startAnchor) {
      this._setCalendarMonth(startAnchor.year, startAnchor.month0);
      return;
    }
    const now = new Date();
    this._setCalendarMonth(now.getFullYear(), now.getMonth());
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
    this._expandedContentIds = new Set();
    this._closeEntryMenu(false);
  }

  private _reconcileUiState(payload: JournalPayload, run: JournalRunSummary): void {
    const macro = this._getMacroTimeline(payload, run);
    const timeline = _asArray(payload.timeline);
    const snapshots = _asArray(payload.snapshots);
    const validEntryIds = new Set<string>();
    for (const item of timeline) {
      const eid = _trimStr(item.entry_id);
      if (eid) validEntryIds.add(eid);
    }

    if (this._openMenuEntryId && !validEntryIds.has(this._openMenuEntryId)) {
      this._closeEntryMenu(false);
    }

    if (this._highlightedEntryKey && !validEntryIds.has(this._highlightedEntryKey)) {
      this._clearHighlightTimer();
    }

    if (this._expandedContentIds.size > 0) {
      let pruned = false;
      const nextExpanded = new Set<string>();
      for (const id of this._expandedContentIds) {
        if (validEntryIds.has(id)) {
          nextExpanded.add(id);
        } else {
          pruned = true;
        }
      }
      if (pruned) {
        this._expandedContentIds = nextExpanded;
      }
    }

    const filterPatch: Partial<JournalFilterState> = {};
    const activeDateKey = _trimStr(this._filters.dateKey);
    const nextDateKey = activeDateKey && macro.daysByDate.has(activeDateKey) ? activeDateKey : null;
    if (nextDateKey !== this._filters.dateKey) {
      filterPatch.dateKey = nextDateKey;
    }

    const activePhase = _trimStr(this._filters.phase);
    const hasPhase =
      Boolean(activePhase) &&
      (macro.segments.some((seg) => _trimStr(seg.phase) === activePhase) ||
        timeline.some((item) => _trimStr(item.phase) === activePhase));
    const nextPhase = hasPhase ? activePhase : null;
    if (nextPhase !== this._filters.phase) {
      filterPatch.phase = nextPhase;
    }

    const cameras = _asArray(payload.cameras);
    const activeCameraKey = _normalizeCameraId(this._filters.cameraId);
    const matchedCam = activeCameraKey
      ? cameras.find((cam) => _normalizeCameraId(cam.entity_id) === activeCameraKey)
      : undefined;
    const nextCameraId = matchedCam ? matchedCam.entity_id : null;
    if (nextCameraId !== this._filters.cameraId) {
      filterPatch.cameraId = nextCameraId;
    }

    if (Object.keys(filterPatch).length > 0) {
      this._filters = { ...this._filters, ...filterPatch };
    }
    this._composerCtrl.reconcile(snapshots, timeline);
    this._lightboxCtrl.reconcile(snapshots, timeline);
  }

  private _applyJournalPayload(payload: JournalPayload): void {
    const prevRunId = this._lastAppliedRunSelector;
    const nextRunId = _trimStr(payload.selected_run?.selector) || null;
    if (prevRunId && nextRunId && prevRunId !== nextRunId) {
      this._actionGen += 1;
      this._mediaLoader.teardown();
      this._resetRunScopedState();
    }
    this._lastAppliedRunSelector = nextRunId;
    this._macroCachePayload = null;
    this._macroCacheModel = null;
    const effective = this._applyDarkGuardOverlay(payload);
    this._liveDarkGuardOverride = effective !== payload;
    const entryId = _trimStr(payload.entry_id);
    if (payload.found && entryId) {
      rememberActiveGrowbox(entryId, payload.growbox);
    }
    if (payload.found && payload.selected_run) {
      if (this._selectedRunId !== null || payload.selected_run.status !== "active") {
        this._selectedRunId = nextRunId;
      }
      const macro = this._getMacroTimeline(payload, payload.selected_run);
      if (!prevRunId || prevRunId !== nextRunId) {
        this._syncCalendarAnchor(payload.selected_run, macro);
      }
      this._composerCtrl.reconcilePhotoMode(effective);
      this._reconcileUiState(payload, payload.selected_run);
      this._consumePendingHandoff(payload);
      if (typeof IntersectionObserver !== "function") {
        this._mediaLoader.hydratePaths(this._collectPayloadMediaPaths(payload));
      }
    } else if (prevRunId) {
      this._actionGen += 1;
      this._mediaLoader.teardown();
      this._resetRunScopedState();
    }
  }

  private async _loadJournal(runId: string | null): Promise<void> {
    this._selectedRunId = _trimStr(runId) || null;
    const started = this._widget.sync(false);
    if (!started) {
      await this._widget.refresh();
    }
  }

  private _onRetry = (): void => {
    this._widget.retry();
  };

  private _collectPayloadMediaPaths(payload: JournalPayload): string[] {
    const seen = new Set<string>();
    const paths: string[] = [];
    const pushPath = (raw: unknown): void => {
      const clean = _trimStr(raw);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        paths.push(clean);
      }
    };
    for (const snap of _asArray(payload.snapshots)) {
      pushPath(snap?.image_url);
    }
    for (const item of _asArray(payload.timeline)) {
      for (const m of _asArray(item?.media)) {
        pushPath(m?.image_url);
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
    if (actionGen !== undefined && !Object.is(actionGen, this._actionGen)) return false;
    const cleanSelected = _trimStr(this._selectedRunId);
    const cleanRunId = _trimStr(runId);
    return !cleanSelected || cleanSelected === cleanRunId;
  }

  private _onRunSwitch = (ev: Event): void => {
    const sel = ev.target as HTMLSelectElement | null;
    const nextRun = _trimStr(sel?.value) || null;
    this._actionGen += 1;
    this._selectedRunId = nextRun;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._resetRunScopedState();
    this._mediaLoader.teardown();
    void this._loadJournal(nextRun);
  };

  private _selectTab(key: TimelineFilter): void {
    this._closeEntryMenu(false);
    if (key !== "all") {
      this._clearHighlightTimer();
    }
    this._filter = key;
    this._resetPagination();
  }

  private _onTabKeyDown(ev: KeyboardEvent, currentKey: TimelineFilter): void {
    handleRovingTabKeydown(ev, TAB_ORDER, currentKey, (nextKey) => {
      this._selectTab(nextKey);
      focusAfterUpdate(this, `#jr-tab-${nextKey}`);
    });
  }

  private _shiftCalendarMonth(delta: number): void {
    if (!Number.isFinite(delta)) return;
    this._setCalendarMonth(this._calendarYear, this._calendarMonth0 + Math.trunc(delta));
  }

  private _timelinePageSize(): number {
    const width = this._cardWidth.width;
    return width > 0 && width <= MOBILE_TIMELINE_MAX_WIDTH_PX
      ? MOBILE_TIMELINE_PAGE_SIZE
      : TIMELINE_PAGE_SIZE;
  }

  private _resetPagination(): void {
    this._hasExpandedPagination = false;
    this._visibleTimelineCount = this._timelinePageSize();
    this._visiblePhotosCount = PHOTOS_PAGE_SIZE;
  }

  private readonly _clearAllFilters = (): void => {
    this._filters = DEFAULT_JOURNAL_FILTERS;
    this._resetPagination();
  };

  private _buildFilterTags(
    payload: JournalPayload,
    allItems: readonly JournalTimelineItem[],
  ): JournalTagMeta[] {
    const presets = _asArray(payload.preset_tags);
    const seen = new Set<string>();
    const merged: JournalTagMeta[] = [];
    for (const preset of presets) {
      const cleanId = _trimStr(preset?.id);
      const key = _normalizeTagKey(cleanId);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push({
        id: cleanId,
        label: _trimStr(preset.label) || cleanId,
        icon: preset.icon,
      });
    }
    for (const item of allItems) {
      for (const rawTag of _asArray(item?.tags)) {
        const cleanTag = _trimStr(rawTag);
        const key = _normalizeTagKey(cleanTag);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        merged.push({ id: cleanTag, label: cleanTag, icon: "mdi:tag-outline" });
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
    const cleanEntryId = _trimStr(entryId);
    const allItems = _asArray(payload.timeline);
    const targetItem = cleanEntryId
      ? allItems.find((item) => _trimStr(item.entry_id) === cleanEntryId)
      : undefined;
    if (!targetItem) {
      this._lightboxCtrl.close(true);
      return;
    }
    this._lightboxCtrl.close(false);
    this._closeEntryMenu(false);
    this._filter = "all";
    this._filters = clearFiltersBlockingItem(this._filters, targetItem);
    const orderedItems = this._getOrderedTimelineItems(allItems);
    const idx = orderedItems.findIndex((item) => _trimStr(item.entry_id) === cleanEntryId);
    if (idx >= this._visibleTimelineCount) {
      this._hasExpandedPagination = true;
      this._visibleTimelineCount = idx + this._timelinePageSize();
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
        <div
          class="kc-skeleton"
          role="status"
          aria-busy="true"
          aria-label=${L.loading}
        >
          <div class="jr-skel-toolbar" aria-hidden="true">
            <div class="kc-skel-box" style="flex:1;height:40px;border-radius:10px;"></div>
            <div class="kc-skel-box" style="width:124px;height:40px;border-radius:999px;"></div>
            <div class="kc-skel-box" style="width:40px;height:40px;border-radius:10px;"></div>
          </div>
          <div class="kc-skel-box" aria-hidden="true" style="width:68%;height:14px;"></div>
          <div class="kc-skel-box" aria-hidden="true" style="width:52%;height:12px;"></div>
          <div class="kc-skel-box" aria-hidden="true" style="width:100%;height:10px;border-radius:999px;margin-top:4px;"></div>
          <div class="jr-skel-rows" aria-hidden="true">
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
    const rawPayload = this._widget.data;
    const error = this._widget.error;
    const L = this._labels();
    const showHeader = this._config.show_header !== false;

    if (error && !rawPayload) {
      return html`
        <ha-card>
          ${renderCardErrorBox({ message: error, retryLabel: L.retry, onRetry: this._onRetry })}
        </ha-card>
      `;
    }
    if (!rawPayload) {
      return this._renderSkeleton(L);
    }
    const payload = this._applyDarkGuardOverlay(rawPayload);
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
    const runs = Array.isArray(payload.runs) ? payload.runs : [run];
    const macro = this._getMacroTimeline(rawPayload, run);
    const f = this._filters;
    const activeDateKey = _trimStr(f.dateKey) || null;
    const activeDayBucket = activeDateKey ? macro.daysByDate.get(activeDateKey) : undefined;
    const allItems = _asArray(payload.timeline);
    const allSnapshots = _asArray(payload.snapshots);
    const cameras = _asArray(payload.cameras);
    const multiCamera = cameras.length >= 2;
    const searchQuery = f.searchQuery.trim();
    const filterTags = this._buildFilterTags(payload, allItems);
    const selectedTagRaw = _trimStr(f.tag);
    const selectedTagKey = _normalizeTagKey(selectedTagRaw);

    const orderedItems = this._getOrderedTimelineItems(allItems);
    const visibleItems = orderedItems.slice(0, this._visibleTimelineCount);

    const indexedSnapshots = allSnapshots
      .map((snap, globalIndex) => ({ snap, globalIndex }))
      .filter(({ snap }) => matchesSnapshotFilters(snap, f));
    const orderedSnapshots = this._newestFirst ? [...indexedSnapshots].reverse() : indexedSnapshots;
    const visibleSnapshots = orderedSnapshots.slice(0, this._visiblePhotosCount);

    const resolvedEntityId = this._resolveEntityId(payload);
    const exportDisabled = this._exportCtrl.downloading || !resolvedEntityId;
    const isAllExport = this._exportCtrl.scope === "all" && runs.length > 1;
    const zipUrl = normalizeExportZipUrl(
      isAllExport ? payload.export_zip_all_url : run.export_zip_url,
    );
    const zipAvailable = zipUrl !== null;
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

    const activePhase = _trimStr(f.phase);
    const selectedPhaseLabel = activePhase
      ? _trimStr(macro.segments.find((s) => _trimStr(s.phase) === activePhase)?.phaseLabel) ||
        activePhase
      : null;
    const selectedTagObj: JournalTagMeta | null = selectedTagKey
      ? filterTags.find((t) => _normalizeTagKey(t.id) === selectedTagKey) || {
          id: selectedTagRaw,
          label: selectedTagRaw,
          icon: "mdi:tag-outline",
        }
      : null;
    const selectedCameraKey = _normalizeCameraId(f.cameraId);
    const matchedCamera = selectedCameraKey
      ? cameras.find((c) => _normalizeCameraId(c.entity_id) === selectedCameraKey)
      : undefined;
    const selectedCameraId = matchedCamera?.entity_id ?? (_trimStr(f.cameraId) || null);
    const selectedCameraLabel = selectedCameraId
      ? _trimStr(matchedCamera?.label) || selectedCameraId
      : null;
    const drawerFilterCount =
      (searchQuery ? 1 : 0) +
      (selectedTagKey ? 1 : 0) +
      (this._filter === "all" && f.photosOnly ? 1 : 0);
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
    const entryId = _trimStr(payload.entry_id);
    const closingNotes = _trimStr(run.notes);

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
      expandedContentIds: this._expandedContentIds,
      onToggleContent: (id) => {
        const next = new Set(this._expandedContentIds);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        this._expandedContentIds = next;
      },
      onToggleEntryMenu: (id) => this._toggleEntryMenu(id),
      onCloseEntryMenu: (restoreFocus) => this._closeEntryMenu(restoreFocus),
      onMenuKeyDown: (ev, id) => this._onMenuKeyDown(ev, id),
      onImageError: (path) => this._mediaLoader.onImageError(path),
    };

    const feedbackTone =
      this._feedbackKind === "is-error"
        ? "error"
        : this._feedbackKind === "is-warn"
          ? "warn"
          : "ok";

    const growboxName = _trimStr(payload.growbox);

    return html`
      <ha-card @keydown=${this._onCardKeydown}>
        ${
          showHeader
            ? renderCardHeader({
                icon: "mdi:notebook-edit-outline",
                badgeTone: run.status === "completed" ? "muted" : "primary",
                title: L.title,
                trailing: growboxName
                  ? html`<div class="kc-card-header-badges"><span class="kc-badge">${growboxName}</span></div>`
                  : nothing,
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
          selectedCameraId,
          composer: this._composerCtrl,
          exportCtrl: this._exportCtrl,
          labels: L,
          onRunSwitch: this._onRunSwitch,
          onToggleExport: () => {
            this._closeEntryMenu(false);
            this._exportCtrl.toggle();
          },
          onJumpToRun:
            entryId && hasFullRunCard(entryId) ? () => dispatchScrollToRun(entryId) : undefined,
        })}

        ${renderRunSummaryBlock({
          run,
          labels: L,
          phaseProgressTpl: renderPhaseProgress({
            model: macro,
            labels: L,
            selectedPhaseFilter: activePhase || null,
            onTogglePhase: (phase) => {
              const cleanPhase = _trimStr(phase);
              this._patchFilters({
                phase: activePhase === cleanPhase ? null : cleanPhase,
              });
            },
          }),
          lang,
          showFacts: run.status === "completed" || showHeader,
          editRunOpen:
            this._widget.hass?.user?.is_admin !== false && this._composerCtrl.editRunOpen,
          onToggleEditRun:
            this._widget.hass?.user?.is_admin !== false
              ? () => {
                  this._closeEntryMenu(false);
                  this._composerCtrl.toggleEditRun(run);
                }
              : undefined,
        })}

        ${
          this._widget.hass?.user?.is_admin !== false
            ? renderEditRunPanel(this._composerCtrl, run, L, payload.available_mothers ?? [])
            : nothing
        }
        ${renderComposer({
          composer: this._composerCtrl,
          payload,
          run,
          entityId: resolvedEntityId || undefined,
          mediaUrls: this._mediaUrls,
          isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
          labels: L,
        })}
        ${renderExportPanel({
          exportCtrl: this._exportCtrl,
          runsCount: runs.length,
          exportDisabled,
          zipAvailable,
          zipUrl,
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
          closingNotes
            ? html`<div class="jr-run-notes">
              <strong>${L.closing_notes}:</strong> ${closingNotes}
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
          selectedDateKey: activeDateKey,
          searchOpen: this._searchOpen,
          drawerFilterCount,
          newestFirst: this._newestFirst,
          labels: L,
          onSelectTab: (key) => this._selectTab(key),
          onTabKeyDown: (ev, key) => this._onTabKeyDown(ev, key),
          onToggleStarred: () => this._patchFilters({ starredOnly: !f.starredOnly }),
          onToggleCalendar: () => {
            this._calendarOpen = !this._calendarOpen;
          },
          onToggleSearch: () => {
            this._searchOpen = !this._searchOpen;
            if (this._searchOpen) {
              focusAfterUpdate(this, '[data-journal-search="true"]', () => this._searchOpen);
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
          selectedDateKey: activeDateKey,
          onToggleDay: (dateKey) =>
            this._patchFilters({ dateKey: activeDateKey === dateKey ? null : dateKey }),
          onShiftCalendarMonth: (delta) => this._shiftCalendarMonth(delta),
        })}

        ${renderSearchBar({
          open: this._searchOpen,
          searchQuery: f.searchQuery,
          showTagFilters: true,
          filterTags,
          selectedTagFilter: selectedTagRaw || null,
          showPhotosOnlyToggle: showPhotosOnlyInDrawer,
          photosOnly: f.photosOnly,
          labels: L,
          onQueryChange: (val) => this._patchFilters({ searchQuery: val }),
          onClearQuery: () => {
            this._patchFilters({ searchQuery: "" });
            focusAfterUpdate(this, '[data-journal-search="true"]', () => this._searchOpen);
          },
          onToggleTag: (tagId) => {
            const cleanTag = _trimStr(tagId);
            const tagKey = _normalizeTagKey(cleanTag);
            this._patchFilters({
              tag: selectedTagKey === tagKey ? null : cleanTag,
            });
          },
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
          onClearAll: this._clearAllFilters,
        })}

        <div id="jr-tabpanel" role="tabpanel" aria-labelledby=${`jr-tab-${this._filter}`}>
        ${
          this._filter === "photos"
            ? renderPhotoGallery({
                run,
                lang,
                cameras,
                selectedCameraId,
                timelapseEnabled,
                snapshots: visibleSnapshots,
                totalMatchingCount: orderedSnapshots.length,
                totalSnapshotCount: allSnapshots.length,
                hasActiveFilters: activeFilterCount > 0,
                mediaUrls: this._mediaUrls,
                isMediaFailed: (path) => this._mediaLoader.hasFailed(path),
                labels: L,
                onSelectCamera: (camId) =>
                  this._patchFilters({ cameraId: _trimStr(camId) || null }),
                onOpenTimelapse: (r) => this._lightboxCtrl.openTimelapse(r),
                onOpenCameraTimelapse: (r, cam) => this._lightboxCtrl.openCameraTimelapse(r, cam),
                onOpenSnapshot: (globalIndex) => {
                  const filteredList = indexedSnapshots.map((entry) => entry.snap);
                  const filteredIdx = indexedSnapshots.findIndex(
                    (entry) => entry.globalIndex === globalIndex,
                  );
                  this._lightboxCtrl.openSnapshotFromList(filteredList, filteredIdx);
                },
                onClearFilters: this._clearAllFilters,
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
                    this._hasExpandedPagination = true;
                    this._visibleTimelineCount += this._timelinePageSize();
                  },
                  onShowAll: () => {
                    this._hasExpandedPagination = true;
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
        onEditFullEntry: (id) => this._editFullEntryFromLightbox(payload, id),
        onImageError: (path) => this._mediaLoader.onImageError(path),
        onRetryMedia: (path) => this._mediaLoader.retry(path),
      })}
    `;
  }
}

defineElementOnce("kraut-control-journal-card", KrautControlJournalCard);
registerCustomCard(cardMeta("kraut-control-journal-card").card);
