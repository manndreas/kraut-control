/**
 * Admin-only Searchable Settings Hub Card (`custom:kraut-control-settings-card`).
 *
 * Presents a calm Master-Detail workspace on desktop (sticky category rail +
 * focused detail pane) and a compact category switcher on mobile (`360px`+),
 * with a unified scope selector (growboxes, deduplicated shared Lung Rooms,
 * Global), global cross-scope search, opt-in Expert toggle, collapsed inactive
 * blocks, paired Min/Max & Start/End range controls, Tier-1 Active Limits
 * banner, inline editing with mid-run/reload confirmation, per-row default
 * resets, and per-growbox scalar JSON export / dry-run validated import.
 */

import { html, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { EscapeKeyController } from "../../controllers/escape.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../../generated/i18n/settings_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { isGermanLang } from "../../shared/format.ts";
import {
  consumeSettingsHandoff,
  readLastActiveGrowbox,
  readSettingsViewState,
  saveSettingsViewState,
} from "../../shared/nav_handoff.ts";
import { formatSignedOffset } from "../../shared/salt_test.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_MENU_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  CalibrationSensorInfo,
  HassEntityState,
  HomeAssistant,
  IssueReportPayload,
  SensorCalibrationUpdatePayload,
  SettingsCatalogPayload,
  SettingsGroupPayload,
  SettingsGrowboxPayload,
  SettingsOptionControl,
  SettingsRowItem,
  SettingsUpdateResultPayload,
} from "../../types.ts";
import { KrautWidgetCard } from "../base_card.ts";
import { cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  focusAfterUpdate,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveCardLang,
  tCard,
  unrefTimer,
} from "../shared.ts";
import {
  type ActiveLimitJumpItem,
  buildScopeOptions,
  collectActiveLimitRows,
  countHiddenExpertRows,
  DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
  extractSharedLungRooms,
  filterRowsByExpertVisibility,
  findCatalogRow,
  findSharedLungRoomForGroup,
  formatOptionCandidateDisplay,
  isAdminAccessBlocked,
  isHiddenByExpertMode,
  isRowActiveLimit,
  iterScopeGroups,
  resolveDefaultGrowboxCategory,
  rowNeedsConfirmation,
  type SettingsCardConfig,
  type SharedLungRoomScope,
  searchCatalogAcrossScopes,
} from "./helpers.ts";
import { SettingsPortabilityController } from "./portability_controller.ts";
import {
  matchCalibrationSensorsForQuery,
  renderSensorCalibrationSection,
} from "./render_calibration.ts";
import type {
  PendingOptionConfirm,
  SettingsLightsOnShiftContext,
  SettingsRowRenderContext,
} from "./render_controls.ts";
import {
  collectRailData,
  navTabDomId,
  renderActiveLimitsBanner,
  renderCategoryRail,
  renderMobileCategoryBar,
  renderSearchAndExpertBar,
  renderTopChrome,
} from "./render_navigation.ts";
import { renderPortabilityDrawer } from "./render_portability.ts";
import { renderSettingsGroup, renderUnconfiguredGroups } from "./render_sections.ts";
import { renderHardwareWiringOverview } from "./render_wiring.ts";
import { SETTINGS_CARD_STYLES } from "./styles.ts";

export type { SettingsCardConfig };

/** Bounded client-side timeout for `kraut_control/update_setting` WS mutations. */
export const UPDATE_SETTING_TIMEOUT_MS = 25_000;

// Match backend `settings_catalog/validation.py` float equality tolerance.
const _FLOAT_EQUALITY_TOLERANCE = 1e-6;
const _DECIMAL_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const _HHMM_OPT_SECONDS_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;
const _HORIZONTAL_TRIM_RE = /^[ \t]+|[ \t]+$/g;

function _callWsWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): { promise: Promise<T>; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const raced = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      timer = null;
      reject({ code: "timeout" });
    }, timeoutMs);
    unrefTimer(timer);
    promise.then(
      (value) => {
        cancel();
        resolve(value);
      },
      (err) => {
        cancel();
        reject(err);
      },
    );
  });
  return { promise: raced, cancel };
}

type ResolvedGrowboxNav =
  | { readonly navId: "limits"; readonly kind: "limits" }
  | { readonly navId: "changed"; readonly kind: "changed" }
  | { readonly navId: string; readonly kind: "group"; readonly group: SettingsGroupPayload };

function _trimmedStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _normalizeConfig(raw: unknown): SettingsCardConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return { ...(raw as SettingsCardConfig) };
}

function _isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function _ownState(
  states: Readonly<Record<string, HassEntityState | undefined>>,
  entityId: string,
): HassEntityState | undefined {
  return Object.hasOwn(states, entityId) ? states[entityId] : undefined;
}

function _ownAttrString(attrs: Readonly<Record<string, unknown>>, key: string): string {
  if (!Object.hasOwn(attrs, key)) return "";
  const val = attrs[key];
  return val === null || val === undefined ? "" : String(val);
}

function _safeGitHubIssueUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") {
      return null;
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length !== 4 || segments[2] !== "issues" || segments[3] !== "new") {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

function _safeRootRelativePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  // Fail closed to root-relative HA paths (`/...`), blocking schemes, protocol-relative `//`,
  // whitespace, backslashes (`/\`), and C0/DEL/C1 control characters.
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || /\s/.test(trimmed)) {
    return null;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return null;
    }
  }
  return trimmed;
}

function _parseStrictFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !_DECIMAL_NUMBER_RE.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? (parsed === 0 ? 0 : parsed) : null;
  }
  return null;
}

function _normalizeTimeHHMM(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Strip horizontal spaces/tabs only so trailing newlines fail validation like validation.py.
  const match = _HHMM_OPT_SECONDS_RE.exec(raw.replace(_HORIZONTAL_TRIM_RE, ""));
  return match ? `${match[1]}:${match[2]}` : null;
}

function _stringifySelectValue(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value === 0 ? 0 : value);
  }
  return null;
}

function _optionValuesEqual(ctrl: SettingsOptionControl, a: unknown, b: unknown): boolean {
  if (ctrl.value_type === "bool") {
    return typeof a === "boolean" && typeof b === "boolean" && a === b;
  }
  if (ctrl.value_type === "time") {
    const normA = _normalizeTimeHHMM(a);
    const normB = _normalizeTimeHHMM(b);
    return normA !== null && normA === normB;
  }
  if (ctrl.value_type === "select") {
    const strA = _stringifySelectValue(a);
    const strB = _stringifySelectValue(b);
    return strA !== null && strA === strB;
  }
  const numA = _parseStrictFiniteNumber(a);
  const numB = _parseStrictFiniteNumber(b);
  return numA !== null && numB !== null && Math.abs(numA - numB) <= _FLOAT_EQUALITY_TOLERANCE;
}

export class KrautControlSettingsCard extends KrautWidgetCard<
  SettingsCardConfig,
  SettingsCatalogPayload
> {
  protected static override _meta = cardMeta("kraut-control-settings-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_MENU_STYLES,
    KC_INPUT_STYLES,
    KC_SELECT_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_DIVIDER_LIST_STYLES,
    SETTINGS_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _query: { state: true },
    _selectedScope: { state: true },
    _selectedNav: { state: true },
    _showExpert: { state: true },
    _overflowOpen: { state: true },
    _busyIds: { state: true },
    _reportingIssue: { state: true },
    _actionError: { state: true },
    _highlightedRowKey: { state: true },
    _shiftOpen: { state: true },
    _shiftEntryId: { state: true },
    _shiftTargetTime: { state: true },
    _shiftStepMinutes: { state: true },
    _shiftBusy: { state: true },
    _calSaltTestOpen: { state: true },
    _calDrafts: { state: true },
    _calBusyIds: { state: true },
  };

  private get _rawHass(): HomeAssistant | null {
    return this._hass;
  }
  private readonly _confirm: ConfirmActionController<PendingOptionConfirm>;
  private readonly _shiftConfirm: ConfirmActionController<{
    kind: "schedule" | "cancel";
    entryId: string;
  }>;
  private readonly _overflowEscape: EscapeKeyController;
  private readonly _portability: SettingsPortabilityController;
  private readonly _pendingTimeouts = new Set<() => void>();
  private _overflowOutsideDoc: Document | null = null;
  private _lastLiveWatchKey = "";
  private _actionGen = 0;
  private _shiftActionGen = 0;
  private _scrollSeq = 0;
  private _hydratedViewState = false;
  private _forcedLimitsNav = false;
  private _adminBlocked = false;
  private _lastBlockedLang = "";
  private _renderedScopeId = "";
  private _renderedNavId = "";
  private _highlightTimer: ReturnType<typeof setTimeout> | null = null;

  declare private _query: string;
  declare private _selectedScope: string | null;
  declare private _selectedNav: string | null;
  declare private _showExpert: boolean;
  declare private _overflowOpen: boolean;
  declare private _busyIds: Set<string>;
  declare private _reportingIssue: boolean;
  declare private _actionError: string | null;
  declare private _highlightedRowKey: string | null;
  declare private _shiftOpen: boolean;
  declare private _shiftEntryId: string | null;
  declare private _shiftTargetTime: string;
  declare private _shiftStepMinutes: string;
  declare private _shiftBusy: boolean;
  declare private _calSaltTestOpen: boolean;
  declare private _calDrafts: Map<string, string>;
  declare private _calBusyIds: Set<string>;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_settings_catalog",
      fallbackType: "kraut_control/settings_catalog",
      initialConfig: {},
      retryCooldownMs: 15_000,
    });
    this._query = "";
    this._selectedScope = null;
    this._selectedNav = null;
    this._showExpert = false;
    this._overflowOpen = false;
    this._busyIds = new Set();
    this._reportingIssue = false;
    this._actionError = null;
    this._highlightedRowKey = null;
    this._shiftOpen = false;
    this._shiftEntryId = null;
    this._shiftTargetTime = "";
    this._shiftStepMinutes = String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES);
    this._shiftBusy = false;
    this._calSaltTestOpen = false;
    this._calDrafts = new Map();
    this._calBusyIds = new Set();
    this._portability = new SettingsPortabilityController(this, {
      getHass: () => this._rawHass,
      getLang: () => this._lang(),
      t: this._t,
      onError: (msg) => {
        this._actionError = msg;
      },
      onAfterImportApplied: () => {
        if (!this._widget.isSubscribed) {
          void this._widget.refresh();
        }
      },
    });
    this._confirm = new ConfirmActionController<PendingOptionConfirm>(this, {
      requireConnected: false,
      isBusy: (pending) => this._busyIds.has(pending.rowId),
    });
    this._shiftConfirm = new ConfirmActionController<{
      kind: "schedule" | "cancel";
      entryId: string;
    }>(this, {
      requireConnected: false,
      isEqual: (a, b) => a.kind === b.kind && a.entryId === b.entryId,
      isBusy: () => this._shiftBusy,
    });
    this._overflowEscape = new EscapeKeyController(this);
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): SettingsCardConfig {
    return _normalizeConfig(rawInput as SettingsCardConfig);
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: SettingsCatalogPayload): void {
    this._lastLiveWatchKey = this._computeWatchKey();
    this._reconcilePendingConfirm();
    this._reconcileShiftConfirm(payload);
    this._portability.reconcileWithCatalog(payload.found ? payload.growboxes : []);
    if (payload.found) {
      this._applyHandoffOrRestoreState(payload);
    }
  }

  protected override _onSubscribedHass(): void {
    // Re-render only when tracked live entity states actually changed.
    const nextKey = this._computeWatchKey();
    if (nextKey !== this._lastLiveWatchKey) {
      this._lastLiveWatchKey = nextKey;
      this.requestUpdate();
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (!isAdminAccessBlocked(this._rawHass, null) && this._widget.data?.found) {
      this._applyHandoffOrRestoreState(this._widget.data);
    }
  }

  override disconnectedCallback(): void {
    this._closeOverflow(false);
    this._clearHighlightTimer();
    this._confirm.close(false);
    this._invalidateInFlightActions();
    super.disconnectedCallback();
  }

  protected override updated(): void {
    // Re-sync native <select>.value after Lit's in-place <option> patching when options shrink/reorder.
    if (this._renderedScopeId) {
      const scopeSel = this.renderRoot.querySelector<HTMLSelectElement>("[data-scope-select]");
      if (scopeSel && scopeSel.value !== this._renderedScopeId) {
        scopeSel.value = this._renderedScopeId;
      }
    }
    if (this._renderedNavId) {
      const mobileSel = this.renderRoot.querySelector<HTMLSelectElement>(
        "[data-mobile-category-select]",
      );
      if (mobileSel && mobileSel.value !== this._renderedNavId) {
        mobileSel.value = this._renderedNavId;
      }
    }
  }

  private _invalidateInFlightActions(): void {
    this._actionGen += 1;
    for (const cancel of this._pendingTimeouts) {
      cancel();
    }
    this._pendingTimeouts.clear();
    if (this._busyIds.size > 0) {
      this._busyIds = new Set();
    }
    if (this._calBusyIds.size > 0) {
      this._calBusyIds = new Set();
    }
    this._resetLightsOnShiftState();
  }

  private _clearTransientSessionState(): void {
    this._closeOverflow(false);
    this._invalidateInFlightActions();
    this._clearHighlightTimer();
    this._reportingIssue = false;
    this._actionError = null;
    this._confirm.close(false);
    this._calSaltTestOpen = false;
    this._calDrafts = new Map();
    this._portability.reset();
    this._lastLiveWatchKey = "";
  }

  private readonly _handleOverflowOutsideClick = (ev: Event): void => {
    if (!this._overflowOpen) return;
    const anchor = this.renderRoot.querySelector(".sh-overflow-anchor");
    const path = typeof ev.composedPath === "function" ? ev.composedPath() : [];
    if (anchor && path.includes(anchor)) {
      return;
    }
    this._closeOverflow(false);
  };

  private _detachOverflowOutsideClick(): void {
    const doc = this._overflowOutsideDoc;
    if (!doc) return;
    this._overflowOutsideDoc = null;
    doc.removeEventListener("click", this._handleOverflowOutsideClick);
  }

  private _syncOverflowListeners(open: boolean): void {
    if (!open || !this.isConnected) {
      this._detachOverflowOutsideClick();
      this._overflowEscape.stop();
      return;
    }
    const doc = this.ownerDocument ?? (typeof document !== "undefined" ? document : null);
    if (doc && this._overflowOutsideDoc !== doc) {
      this._detachOverflowOutsideClick();
      doc.addEventListener("click", this._handleOverflowOutsideClick);
      this._overflowOutsideDoc = doc;
    }
    this._overflowEscape.sync(true, (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this._closeOverflow(true);
    });
  }

  private _getOverflowTrigger = (): HTMLElement | null =>
    this.renderRoot.querySelector<HTMLElement>("[data-overflow-menu-toggle]");

  private _closeOverflow = (restoreFocus = false): void => {
    const wasOpen = this._overflowOpen;
    this._overflowOpen = false;
    this._syncOverflowListeners(false);
    if (wasOpen && restoreFocus) {
      this._getOverflowTrigger()?.focus?.();
    }
  };

  private _toggleOverflow = (focusFirstItem = false): void => {
    const next = !this._overflowOpen;
    this._overflowOpen = next;
    this._syncOverflowListeners(next);
    if (next && focusFirstItem) {
      focusAfterUpdate(
        this,
        ".sh-overflow-menu .kc-menu-item:not(:disabled)",
        () => this._overflowOpen,
      );
    }
  };

  private _resetFilters = (): void => {
    this._query = "";
    this._showExpert = false;
    this._persistViewState();
    this._focusSearchInput();
  };

  private _clearHighlightTimer(): void {
    this._scrollSeq += 1;
    if (this._highlightTimer !== null) {
      clearTimeout(this._highlightTimer);
      this._highlightTimer = null;
    }
    if (this._highlightedRowKey !== null) {
      this._highlightedRowKey = null;
    }
  }

  private _persistViewState(): void {
    if (this._widget.data?.scope !== "all") return;
    saveSettingsViewState({
      scopeId: this._selectedScope,
      navKey: this._selectedNav,
      showExpert: this._showExpert,
    });
  }

  private _highlightAndScrollToRow(rowKey: string, focusControl = false): void {
    this._clearHighlightTimer();
    this._highlightedRowKey = rowKey;
    const seq = ++this._scrollSeq;
    this._highlightTimer = setTimeout(() => {
      this._highlightTimer = null;
      this._highlightedRowKey = null;
    }, 2_200);
    unrefTimer(this._highlightTimer);
    void this.updateComplete.then(
      () => {
        if (!this.isConnected || seq !== this._scrollSeq) return;
        const safeKey = escapeAttrValue(rowKey);
        const rowEl = this.renderRoot.querySelector<HTMLElement>(`[data-row-key="${safeKey}"]`);
        if (!rowEl) return;
        const parentDetails = rowEl.closest<HTMLDetailsElement>("details");
        if (parentDetails) parentDetails.open = true;
        const reduced = Boolean(
          globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
        );
        rowEl.scrollIntoView?.({ block: "center", behavior: reduced ? "auto" : "smooth" });
        if (focusControl) {
          rowEl
            .querySelector<HTMLElement>(
              "input:not(:disabled), select:not(:disabled), button:not(:disabled), a[href]",
            )
            ?.focus();
        }
      },
      () => {
        // Ignore rejected Lit update cycles so post-render scroll/focus never leaks rejections.
      },
    );
  }

  private _findRowLocation(
    payload: SettingsCatalogPayload,
    sharedLungRooms: readonly SharedLungRoomScope[],
    rowKey: string,
    preferredScopeId: string | null,
  ): { scopeId: string; groupKey: string | null; row: SettingsRowItem } | null {
    const checkGrowbox = (box: SettingsGrowboxPayload) => {
      for (const grp of box.groups) {
        if (!grp.configured) continue;
        const hit = grp.rows.find((r) => r.key === rowKey);
        if (hit) {
          const sharedLr = findSharedLungRoomForGroup(grp, sharedLungRooms);
          return sharedLr
            ? { scopeId: sharedLr.scopeId, groupKey: null, row: hit }
            : { scopeId: box.entry_id, groupKey: grp.key, row: hit };
        }
      }
      return null;
    };

    if (preferredScopeId) {
      if (preferredScopeId === "global" && payload.global_group) {
        const hit = payload.global_group.rows.find((r) => r.key === rowKey);
        if (hit) return { scopeId: "global", groupKey: null, row: hit };
      }
      const prefBox = payload.growboxes.find((b) => b.entry_id === preferredScopeId);
      if (prefBox) {
        const hit = checkGrowbox(prefBox);
        if (hit) return hit;
      }
      const prefLr = sharedLungRooms.find((lr) => lr.scopeId === preferredScopeId);
      if (prefLr) {
        const hit = prefLr.group.rows.find((r) => r.key === rowKey);
        if (hit) return { scopeId: prefLr.scopeId, groupKey: null, row: hit };
      }
    }

    for (const box of payload.growboxes) {
      const hit = checkGrowbox(box);
      if (hit) return hit;
    }
    if (payload.global_group) {
      const hit = payload.global_group.rows.find((r) => r.key === rowKey);
      if (hit) return { scopeId: "global", groupKey: null, row: hit };
    }
    return null;
  }

  private _applyHandoffOrRestoreState(payload: SettingsCatalogPayload): void {
    if (payload.scope !== "all") {
      this._hydratedViewState = true;
      return;
    }

    const sharedLungRooms = extractSharedLungRooms(payload.growboxes);
    const validScopeIds = new Set<string>();
    for (const b of payload.growboxes) validScopeIds.add(b.entry_id);
    for (const lr of sharedLungRooms) validScopeIds.add(lr.scopeId);
    if (payload.global_group) validScopeIds.add("global");

    const saved = !this._hydratedViewState ? readSettingsViewState() : null;
    const handoff = consumeSettingsHandoff();
    if (handoff) {
      const firstHydration = !this._hydratedViewState;
      const prevScope = this._selectedScope;
      this._hydratedViewState = true;
      this._forcedLimitsNav = false;
      this._confirm.close(false);
      this._portability.reset();
      this._resetLightsOnShiftState();
      if (firstHydration && typeof saved?.showExpert === "boolean") {
        this._showExpert = saved.showExpert;
      }

      if (handoff.scopeId && validScopeIds.has(handoff.scopeId)) {
        this._selectedScope = handoff.scopeId;
      }

      const handoffGroupKey = handoff.groupKey?.startsWith("group:")
        ? handoff.groupKey.slice(6)
        : handoff.groupKey;

      if (handoffGroupKey === "lung_room") {
        const targetBox =
          payload.growboxes.find((b) => b.entry_id === this._selectedScope) ?? payload.growboxes[0];
        const lrGroup = targetBox?.groups.find((g) => g.key === "lung_room");
        const sharedLr = lrGroup ? findSharedLungRoomForGroup(lrGroup, sharedLungRooms) : null;
        if (sharedLr) {
          this._selectedScope = sharedLr.scopeId;
          this._selectedNav = null;
        } else if (targetBox && lrGroup?.configured) {
          this._selectedScope = targetBox.entry_id;
          this._selectedNav = "group:lung_room";
        } else if (sharedLungRooms.length > 0) {
          this._selectedScope = sharedLungRooms[0].scopeId;
          this._selectedNav = null;
        } else {
          this._selectedNav = "group:lung_room";
        }
      } else if (handoff.openLimits) {
        this._selectedNav = "limits";
        this._forcedLimitsNav = true;
      } else if (handoffGroupKey) {
        this._selectedNav = `group:${handoffGroupKey}`;
      } else if (this._selectedScope !== prevScope) {
        this._selectedNav = null;
      }

      this._query = handoff.openLimits ? "" : (handoff.query ?? "");

      if (handoff.rowKey) {
        const loc = this._findRowLocation(
          payload,
          sharedLungRooms,
          handoff.rowKey,
          this._selectedScope,
        );
        if (loc) {
          this._selectedScope = loc.scopeId;
          if (!handoff.openLimits) {
            this._selectedNav = loc.groupKey ? `group:${loc.groupKey}` : null;
          }
          if (isHiddenByExpertMode(loc.row)) {
            this._showExpert = true;
          }
          this._highlightAndScrollToRow(handoff.rowKey);
        }
      }

      this._persistViewState();
      return;
    }

    if (this._hydratedViewState) return;
    this._hydratedViewState = true;

    const prevScope = this._selectedScope;
    const prevNav = this._selectedNav;

    if (saved) {
      if (saved.scopeId && validScopeIds.has(saved.scopeId)) {
        this._selectedScope = saved.scopeId;
      }
      if (saved.navKey) {
        this._selectedNav = saved.navKey;
      }
      if (typeof saved.showExpert === "boolean") {
        this._showExpert = saved.showExpert;
      }
      if (this._selectedScope !== prevScope || this._selectedNav !== prevNav) {
        this._resetLightsOnShiftState();
      }
      return;
    }

    const lastActive = readLastActiveGrowbox();
    if (lastActive) {
      const byId = payload.growboxes.find((b) => b.entry_id === lastActive.entryId);
      const lastGrowboxName = _trimmedStr(lastActive.growbox).toLowerCase();
      const byName =
        !byId && lastGrowboxName
          ? payload.growboxes.find((b) => b.name.trim().toLowerCase() === lastGrowboxName)
          : undefined;
      const match = byId ?? byName;
      if (match) {
        this._selectedScope = match.entry_id;
        this._resetLightsOnShiftState();
      }
    }
  }

  override setConfig(config: SettingsCardConfig): void {
    const prevScope = _trimmedStr(this._config.scope) || "all";
    const prevBox = _trimmedStr(this._config.growbox);
    const prevLang = this._lang();
    this._config = _normalizeConfig(config);
    this._hasConfig = true;
    const nextScope = _trimmedStr(this._config.scope) || "all";
    const nextBox = _trimmedStr(this._config.growbox);
    const targetChanged = prevScope !== nextScope || prevBox !== nextBox;
    const langChanged = this._lang() !== prevLang;
    if (targetChanged) {
      this._selectedScope = null;
      this._selectedNav = null;
      this._hydratedViewState = false;
      this._forcedLimitsNav = false;
      this._clearTransientSessionState();
    } else if (langChanged) {
      this._actionError = null;
    }
    const adminBlocked = isAdminAccessBlocked(this._rawHass, null);
    if (adminBlocked && langChanged) {
      this._lastBlockedLang = this._lang();
    }
    this._widget.resetForConfig(targetChanged, false, {
      resync: !adminBlocked && (targetChanged || langChanged),
    });
  }

  override set hass(value: HomeAssistant | null | undefined) {
    const prevHass = this._hass;
    this._hass = value ?? null;
    if (!this._hass) {
      this._adminBlocked = false;
      this._lastBlockedLang = "";
      if (prevHass !== null) {
        this._clearTransientSessionState();
      }
      this._widget.setHass(null);
      return;
    }
    if (isAdminAccessBlocked(this._hass, null)) {
      const lang = this._lang();
      const transitioned = !this._adminBlocked;
      const langChanged = lang !== this._lastBlockedLang;
      this._adminBlocked = true;
      this._lastBlockedLang = lang;
      if (transitioned) {
        this._clearTransientSessionState();
        this._widget.setHass(null);
        this.requestUpdate();
      } else if (langChanged) {
        this.requestUpdate();
      }
      return;
    }
    const wasBlocked = this._adminBlocked;
    this._adminBlocked = false;
    this._lastBlockedLang = "";
    this._widget.setHass(this._hass);
    if (wasBlocked) {
      this.requestUpdate();
    }
  }

  override get hass(): HomeAssistant | undefined {
    return this._hass ?? undefined;
  }

  override getCardSize(): number {
    if (isAdminAccessBlocked(this._rawHass, this._widget.error)) {
      return 2;
    }
    const data = this._widget.data;
    if (!data) {
      return this._widget.error ? 2 : super.getCardSize();
    }
    if (!data.found) {
      return 2;
    }
    // Master-detail shows one focused category at a time rather than stacking every group.
    return data.scope === "global" ? 4 : 8;
  }

  protected override _lang(): string {
    return resolveCardLang(this._rawHass, this._config.language);
  }

  private _t = (
    key: SettingsCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(SETTINGS_CARD_I18N, this._lang(), key, params);

  protected override _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = {
      language: this._lang(),
      scope: _trimmedStr(this._config.scope) || "all",
    };
    const growbox = _trimmedStr(this._config.growbox);
    if (growbox) {
      params.growbox = growbox;
    }
    return params;
  }

  private _computeWatchKey(): string {
    const states = this._rawHass?.states;
    const data = this._widget.data;
    if (!states || !data?.found) return "";
    const parts: string[] = [];
    const appendRowEntities = (rows: readonly SettingsRowItem[]): void => {
      for (const row of rows) {
        const eid = _trimmedStr(row.entity_control?.entity_id);
        if (eid) {
          parts.push(`${eid}=${_ownState(states, eid)?.state ?? ""}`);
        }
      }
    };
    if (data.global_group) {
      appendRowEntities(data.global_group.rows);
    }
    for (const box of data.growboxes) {
      const statusEid = _trimmedStr(box.status_entity_id);
      if (statusEid) {
        const statusObj = _ownState(states, statusEid);
        const attrs = statusObj?.attributes;
        const rawShift =
          _isPlainObject(attrs) && Object.hasOwn(attrs, "lights_on_shift")
            ? attrs.lights_on_shift
            : null;
        const shiftSig = _isPlainObject(rawShift)
          ? [
              _ownAttrString(rawShift, "current_time"),
              _ownAttrString(rawShift, "target_time"),
              _ownAttrString(rawShift, "completed_steps"),
              _ownAttrString(rawShift, "max_minutes_per_day"),
              _ownAttrString(rawShift, "total_steps"),
            ].join(":")
          : "";
        parts.push(`${statusEid}=${statusObj?.state ?? ""}:${shiftSig}`);
      }
      for (const grp of box.groups) {
        appendRowEntities(grp.rows);
      }
    }
    return parts.join("|");
  }

  private _reconcilePendingConfirm(): void {
    this._confirm.reconcile((pending) => {
      const row = findCatalogRow(this._widget.data, pending.rowId);
      if (!row?.option_control) return false;
      // Close stale confirm bar if another client already mutated the underlying setting.
      return _optionValuesEqual(
        row.option_control,
        row.option_control.raw_value,
        pending.currentRawValue,
      );
    });
  }

  private _reconcileShiftConfirm(payload: SettingsCatalogPayload): void {
    if (this._shiftOpen && this._shiftEntryId) {
      const openBox = payload.found
        ? payload.growboxes.find((b) => b.entry_id === this._shiftEntryId)
        : undefined;
      if (!_trimmedStr(openBox?.status_entity_id)) {
        this._resetLightsOnShiftState();
        return;
      }
    }
    this._shiftConfirm.reconcile((pending) => {
      if (!payload.found) return false;
      const box = payload.growboxes.find((b) => b.entry_id === pending.entryId);
      if (!box || !_trimmedStr(box.status_entity_id)) return false;
      if (pending.kind === "cancel") {
        return Boolean(box.active_lights_on_shift);
      }
      return this._shiftOpen && this._shiftEntryId === pending.entryId;
    });
  }

  private _setRowBusy(rowId: string, busy: boolean): void {
    const next = new Set(this._busyIds);
    if (busy) {
      next.add(rowId);
    } else {
      next.delete(rowId);
    }
    this._busyIds = next;
  }

  private async _callEntityControl(
    row: SettingsRowItem,
    domain: string,
    service: string,
    serviceData: Record<string, unknown>,
    isReset = false,
  ): Promise<void> {
    const hass = this._rawHass;
    const ctrl = row.entity_control;
    const entityId = _trimmedStr(ctrl?.entity_id);
    if (
      !hass ||
      !this.isConnected ||
      !ctrl ||
      ctrl.disabled_in_registry ||
      !entityId ||
      isAdminAccessBlocked(hass, null) ||
      this._busyIds.has(row.id)
    ) {
      return;
    }
    const gen = this._actionGen;
    this._actionError = null;
    this._setRowBusy(row.id, true);
    try {
      await callHaService(hass, domain, service, {
        entity_id: entityId,
        ...serviceData,
      });
      if (!this.isConnected || gen !== this._actionGen) return;
      showToast(
        isReset
          ? this._t("reset_done_toast", { label: row.label })
          : this._t("saved_toast", { label: row.label }),
        { host: this, kind: "success" },
      );
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (gen === this._actionGen) {
        this._setRowBusy(row.id, false);
      }
    }
  }

  private _commitNumber = (row: SettingsRowItem, value: number): void => {
    if (!Number.isFinite(value)) return;
    void this._callEntityControl(row, "number", "set_value", { value: value === 0 ? 0 : value });
  };

  private _resetEntityRow = (row: SettingsRowItem): void => {
    const ctrl = row.entity_control;
    if (!ctrl || ctrl.default_value === undefined || ctrl.default_value === null) return;
    if (ctrl.domain === "switch") {
      // Require strict boolean true so truthy non-booleans (e.g. "false") never energize a switch.
      const targetOn = ctrl.default_value === true;
      void this._callEntityControl(row, "switch", targetOn ? "turn_on" : "turn_off", {}, true);
      return;
    }
    if (ctrl.domain === "select") {
      const optionVal = _stringifySelectValue(ctrl.default_value);
      if (!optionVal) return;
      if (
        ctrl.options &&
        ctrl.options.length > 0 &&
        !ctrl.options.some((opt) => opt.value === optionVal)
      ) {
        return;
      }
      void this._callEntityControl(row, "select", "select_option", { option: optionVal }, true);
      return;
    }
    if (ctrl.domain !== "number") return;
    const numVal = _parseStrictFiniteNumber(ctrl.default_value);
    if (numVal !== null) {
      void this._callEntityControl(row, "number", "set_value", { value: numVal }, true);
    }
  };

  private _requestOptionChange = (
    row: SettingsRowItem,
    ctrl: SettingsOptionControl,
    nextValue: number | boolean | string,
    reset = false,
  ): void => {
    if (this._busyIds.has(row.id)) return;
    let normalizedNext: number | boolean | string = nextValue;
    if (!reset) {
      if (ctrl.value_type === "bool") {
        if (typeof nextValue !== "boolean") return;
      } else if (ctrl.value_type === "time") {
        const normTime = _normalizeTimeHHMM(nextValue);
        if (normTime === null) return;
        normalizedNext = normTime;
      } else if (ctrl.value_type === "number" || ctrl.value_type === "int") {
        const numVal = _parseStrictFiniteNumber(nextValue);
        if (numVal === null) return;
        normalizedNext = numVal;
      }
    }
    const entryId = row.entry_id || (ctrl.scope === "global" ? "global" : "");
    const matchesCurrent = !reset && _optionValuesEqual(ctrl, normalizedNext, ctrl.raw_value);
    if (rowNeedsConfirmation(row)) {
      const sameRowOpen = this._confirm.pending?.rowId === row.id;
      // Toggling or stepping a pending edit back to the persisted value cancels cleanly.
      if (matchesCurrent) {
        if (sameRowOpen) {
          this._confirm.close(false);
        }
        return;
      }
      const onLabel = this._t("state_on");
      const offLabel = this._t("state_off");
      const lang = this._lang();
      const nextDisplay = reset
        ? row.default_display ||
          formatOptionCandidateDisplay(ctrl, ctrl.default_value, onLabel, offLabel, lang)
        : formatOptionCandidateDisplay(ctrl, normalizedNext, onLabel, offLabel, lang);
      const safeKey = escapeAttrValue(row.key);
      const controlSel =
        ctrl.value_type === "bool"
          ? `[data-option-switch="${safeKey}"]`
          : ctrl.value_type === "select"
            ? `[data-option-select="${safeKey}"]`
            : ctrl.value_type === "time"
              ? `[data-option-time="${safeKey}"]`
              : `[data-option-number="${safeKey}"]`;
      const returnPrimary = reset ? `[data-row-key="${safeKey}"] [data-reset-row]` : controlSel;
      this._shiftConfirm.close(false);
      this._confirm.open(
        {
          rowId: row.id,
          entryId,
          key: row.key,
          label: row.label,
          currentDisplay: row.value_display,
          currentRawValue: ctrl.raw_value,
          nextDisplay,
          nextValue: normalizedNext,
          reset,
          midRunRisky: ctrl.mid_run_risky,
          requiresReload: row.requires_reload,
        },
        {
          // Only steal focus to Cancel on initial open, not while stepping +/- repeatedly.
          open: sameRowOpen && !reset ? null : "[data-confirm-cancel]",
          returnPrimary,
          returnFallback: controlSel,
        },
      );
      return;
    }
    if (matchesCurrent) {
      return;
    }
    void this._applyOptionUpdate({
      rowId: row.id,
      entryId,
      key: row.key,
      label: row.label,
      value: normalizedNext,
      reset,
    });
  };

  private async _applyOptionUpdate(params: {
    rowId: string;
    entryId: string;
    key: string;
    label: string;
    value: number | boolean | string;
    reset: boolean;
  }): Promise<void> {
    const hass = this._rawHass;
    if (
      !hass ||
      !this.isConnected ||
      isAdminAccessBlocked(hass, null) ||
      this._busyIds.has(params.rowId)
    ) {
      return;
    }
    const gen = this._actionGen;
    this._actionError = null;
    this._confirm.close(true);
    this._setRowBusy(params.rowId, true);
    const msg: Record<string, unknown> = {
      type: "kraut_control/update_setting",
      key: params.key,
      reset: params.reset,
    };
    if (params.entryId && params.entryId !== "global") {
      msg.entry_id = params.entryId;
    }
    if (!params.reset) {
      msg.value = params.value;
    }
    const timed = _callWsWithTimeout(
      hass.callWS<SettingsUpdateResultPayload>(msg),
      UPDATE_SETTING_TIMEOUT_MS,
    );
    this._pendingTimeouts.add(timed.cancel);
    try {
      const res = await timed.promise;
      if (!this.isConnected || gen !== this._actionGen) return;
      const toastMsg =
        res?.reloaded === true
          ? this._t("saved_reload_toast", { label: params.label })
          : params.reset
            ? this._t("reset_done_toast", { label: params.label })
            : this._t("saved_toast", { label: params.label });
      showToast(toastMsg, { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("save_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      timed.cancel();
      this._pendingTimeouts.delete(timed.cancel);
      if (gen === this._actionGen) {
        this._setRowBusy(params.rowId, false);
      }
    }
  }

  private _resetLightsOnShiftState(): void {
    this._shiftActionGen += 1;
    this._shiftOpen = false;
    this._shiftEntryId = null;
    this._shiftTargetTime = "";
    this._shiftStepMinutes = String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES);
    this._shiftConfirm.close(false);
    this._shiftBusy = false;
  }

  private _shiftToggleSelector(entryId: string | null): string {
    if (!entryId) return '[data-settings-shift-toggle="true"]';
    return `[data-shift-entry="${escapeAttrValue(entryId)}"] [data-settings-shift-toggle="true"]`;
  }

  private async _executeLightsOnShift(
    box: SettingsGrowboxPayload,
    targetTime: string,
    stepMinutes: number,
    currentTime: string,
  ): Promise<void> {
    const hass = this._rawHass;
    const statusEid = _trimmedStr(box.status_entity_id);
    if (
      !hass ||
      !this.isConnected ||
      !statusEid ||
      isAdminAccessBlocked(hass, null) ||
      this._shiftBusy
    ) {
      return;
    }
    const gen = this._actionGen;
    const shiftGen = this._shiftActionGen;
    this._shiftBusy = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        {
          target_time: targetTime,
          max_minutes_per_day: stepMinutes,
          cancel: false,
        },
        { entity_id: statusEid },
      );
      if (!this.isConnected || gen !== this._actionGen || shiftGen !== this._shiftActionGen) return;
      this._shiftConfirm.close(false);
      this._shiftOpen = false;
      this._shiftEntryId = null;
      showToast(
        this._t("lights_on_shift_started_toast", {
          current: currentTime,
          target: targetTime,
        }),
        { host: this, kind: "success" },
      );
      focusAfterUpdate(this, this._shiftToggleSelector(box.entry_id));
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen || shiftGen !== this._shiftActionGen) return;
      this._actionError = `${this._t("lights_on_shift_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (gen === this._actionGen && shiftGen === this._shiftActionGen) {
        this._shiftBusy = false;
      }
    }
  }

  private async _cancelLightsOnShift(box: SettingsGrowboxPayload): Promise<void> {
    const hass = this._rawHass;
    const statusEid = _trimmedStr(box.status_entity_id);
    if (
      !hass ||
      !this.isConnected ||
      !statusEid ||
      isAdminAccessBlocked(hass, null) ||
      this._shiftBusy
    ) {
      return;
    }
    const gen = this._actionGen;
    const shiftGen = this._shiftActionGen;
    this._shiftBusy = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "shift_lights_on_time",
        { cancel: true },
        { entity_id: statusEid },
      );
      if (!this.isConnected || gen !== this._actionGen || shiftGen !== this._shiftActionGen) return;
      this._shiftConfirm.close(false);
      showToast(this._t("lights_on_shift_cancelled_toast"), { host: this, kind: "success" });
      focusAfterUpdate(this, this._shiftToggleSelector(box.entry_id));
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen || shiftGen !== this._shiftActionGen) return;
      this._actionError = `${this._t("lights_on_shift_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (gen === this._actionGen && shiftGen === this._shiftActionGen) {
        this._shiftBusy = false;
      }
    }
  }

  private _buildLightsOnShiftContext(
    box: SettingsGrowboxPayload | null,
  ): SettingsLightsOnShiftContext | null {
    const statusEid = _trimmedStr(box?.status_entity_id);
    if (!box || !statusEid || isAdminAccessBlocked(this._rawHass, null)) {
      return null;
    }
    const isPanelForBox = this._shiftOpen && this._shiftEntryId === box.entry_id;
    const isScheduleConfirm = this._shiftConfirm.is({ kind: "schedule", entryId: box.entry_id });
    const isCancelConfirm = this._shiftConfirm.is({ kind: "cancel", entryId: box.entry_id });
    const safeEntry = escapeAttrValue(box.entry_id);
    return {
      entryId: box.entry_id,
      statusEntityId: statusEid,
      activeShift: box.active_lights_on_shift ?? null,
      open: isPanelForBox,
      targetTime: isPanelForBox ? this._shiftTargetTime : "",
      stepMinutes: isPanelForBox
        ? this._shiftStepMinutes
        : String(DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES),
      confirming: isPanelForBox && isScheduleConfirm,
      cancelConfirming: isCancelConfirm,
      busy: this._shiftBusy,
      onToggleOpen: (defaultTargetTime, defaultStepMinutes) => {
        if (this._shiftBusy) return;
        this._actionError = null;
        if (this._shiftOpen && this._shiftEntryId === box.entry_id) {
          this._shiftOpen = false;
          this._shiftEntryId = null;
          if (this._shiftConfirm.pending?.kind === "schedule") {
            this._shiftConfirm.close(false);
          }
          return;
        }
        this._shiftEntryId = box.entry_id;
        this._shiftTargetTime = defaultTargetTime;
        this._shiftStepMinutes = String(defaultStepMinutes);
        this._shiftConfirm.close(false);
        this._shiftOpen = true;
        focusAfterUpdate(this, `[data-shift-entry="${safeEntry}"] [data-shift-target-time="true"]`);
      },
      onTargetTimeChange: (value) => {
        if (this._shiftBusy) return;
        this._shiftEntryId = box.entry_id;
        this._shiftTargetTime = value;
        if (this._shiftConfirm.pending?.kind === "schedule") {
          this._shiftConfirm.close(false);
        }
      },
      onStepMinutesChange: (value) => {
        if (this._shiftBusy) return;
        this._shiftEntryId = box.entry_id;
        this._shiftStepMinutes = value;
        if (this._shiftConfirm.pending?.kind === "schedule") {
          this._shiftConfirm.close(false);
        }
      },
      onRequestConfirm: () => {
        if (this._shiftBusy) return;
        this._actionError = null;
        this._confirm.close(false);
        this._shiftConfirm.open(
          { kind: "schedule", entryId: box.entry_id },
          {
            open: '[data-shift-confirm-cancel="true"]',
            returnPrimary: `[data-shift-entry="${safeEntry}"] [data-shift-schedule-btn="true"]`,
            returnFallback: this._shiftToggleSelector(box.entry_id),
          },
        );
      },
      onCancelConfirm: () => {
        this._shiftConfirm.cancel();
      },
      onConfirmShift: (targetTime, stepMinutes, currentTime) =>
        void this._executeLightsOnShift(box, targetTime, stepMinutes, currentTime),
      onRequestCancelActiveShift: () => {
        if (this._shiftBusy) return;
        this._actionError = null;
        this._confirm.close(false);
        this._shiftConfirm.open(
          { kind: "cancel", entryId: box.entry_id },
          {
            open: '[data-shift-cancel-confirm-cancel="true"]',
            returnPrimary: `[data-shift-entry="${safeEntry}"] [data-settings-cancel-shift="true"]`,
            returnFallback: this._shiftToggleSelector(box.entry_id),
          },
        );
      },
      onDismissCancelConfirm: () => {
        this._shiftConfirm.cancel();
      },
      onConfirmCancelActiveShift: () => void this._cancelLightsOnShift(box),
    };
  }

  private _handleCardKeydown = (ev: KeyboardEvent): void => {
    if (this._portability.handleKeydown(ev)) return;
    if (this._confirm.isOpen) {
      this._confirm.handleKeydown(ev);
      return;
    }
    if (this._shiftConfirm.isOpen) {
      this._shiftConfirm.handleKeydown(ev);
      return;
    }
    if (
      ev.key === "Escape" &&
      !ev.defaultPrevented &&
      !ev.isComposing &&
      !ev.altKey &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      this._shiftOpen &&
      !this._shiftBusy
    ) {
      if (this.renderRoot.querySelector('[data-settings-shift-panel="true"]')) {
        ev.preventDefault();
        ev.stopPropagation();
        const toggleSel = this._shiftToggleSelector(this._shiftEntryId);
        this._shiftOpen = false;
        this._shiftEntryId = null;
        focusAfterUpdate(this, toggleSel);
      }
    }
  };

  private _focusSearchInput(): void {
    focusAfterUpdate(this, "[data-settings-search]");
  }

  private _dismissActionError = (): void => {
    this._actionError = null;
    this._focusSearchInput();
  };

  private _handleDeepLinkClick = (ev: MouseEvent, path: string): void => {
    const safePath = _safeRootRelativePath(path);
    if (!safePath) {
      ev.preventDefault();
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) {
      return;
    }
    ev.preventDefault();
    navigateToLovelacePath(safePath);
  };

  private _selectScope = (scopeId: string): void => {
    this._closeOverflow(false);
    this._forcedLimitsNav = false;
    this._selectedScope = scopeId;
    this._selectedNav = null;
    this._confirm.close(false);
    this._resetLightsOnShiftState();
    this._portability.reset();
    this._persistViewState();
  };

  private _selectNav = (navId: string): void => {
    this._closeOverflow(false);
    this._forcedLimitsNav = false;
    this._selectedNav = navId;
    this._confirm.close(false);
    this._resetLightsOnShiftState();
    this._persistViewState();
  };

  private _togglePortability = (box: SettingsGrowboxPayload): void => {
    void this._portability.toggleDrawer(box);
  };

  private _enableExpert = (): void => {
    this._showExpert = true;
    this._persistViewState();
  };

  private _handleJumpToLimit = (item: ActiveLimitJumpItem): void => {
    const scopeChanged = this._selectedScope !== item.scopeId;
    this._query = "";
    this._forcedLimitsNav = false;
    this._selectedScope = item.scopeId;
    this._selectedNav =
      item.scopeId === "global" || item.scopeId.startsWith("lung_room:")
        ? null
        : `group:${item.groupKey}`;
    this._confirm.close(false);
    this._resetLightsOnShiftState();
    if (scopeChanged) {
      this._portability.reset();
    }
    this._persistViewState();
    this._highlightAndScrollToRow(item.row.key, true);
  };

  private _rowRenderContext(
    data: SettingsCatalogPayload,
    activeGrowbox: SettingsGrowboxPayload | null,
  ): SettingsRowRenderContext {
    return {
      hass: this._rawHass,
      lang: this._lang(),
      busyIds: this._busyIds,
      pendingConfirm: this._confirm.pending,
      showExpert: this._showExpert,
      highlightedRowKey: this._highlightedRowKey,
      lightsOnShift: this._buildLightsOnShiftContext(activeGrowbox),
      getLightsOnShift: (entryId) =>
        this._buildLightsOnShiftContext(data.growboxes.find((b) => b.entry_id === entryId) ?? null),
      t: this._t,
      onOpenMoreInfo: (entityId) => dispatchMoreInfo(this, entityId),
      onCallEntityControl: (row, domain, service, serviceData) =>
        void this._callEntityControl(row, domain, service, serviceData),
      onCommitNumber: this._commitNumber,
      onResetEntityRow: this._resetEntityRow,
      onRequestOptionChange: this._requestOptionChange,
      onApplyConfirmed: (pending) =>
        void this._applyOptionUpdate({
          rowId: pending.rowId,
          entryId: pending.entryId,
          key: pending.key,
          label: pending.label,
          value: pending.nextValue,
          reset: pending.reset,
        }),
      onCancelConfirm: this._confirm.cancel,
      onDeepLinkClick: this._handleDeepLinkClick,
    };
  }

  private _handleReportIssue = (): void => {
    void this._openIssueReport();
  };

  private async _openIssueReport(): Promise<void> {
    const hass = this._widget.hass;
    if (!this.isConnected || !hass || isAdminAccessBlocked(hass, null) || this._reportingIssue) {
      return;
    }
    const gen = this._actionGen;
    this._reportingIssue = true;
    this._actionError = null;
    try {
      const resp = await hass.callWS<IssueReportPayload>({
        type: "kraut_control/issue_report",
        language: this._lang(),
      });
      if (!this.isConnected || gen !== this._actionGen) return;
      const safeUrl = _safeGitHubIssueUrl(resp?.url);
      if (!safeUrl) {
        const invalidUrlMsg = isGermanLang(this._lang()) ? "Ungültige URL." : "Invalid URL.";
        this._actionError = `${this._t("report_issue_error")} ${invalidUrlMsg}`;
        return;
      }
      if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open(safeUrl, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("report_issue_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (this.isConnected && gen === this._actionGen) {
        this._reportingIssue = false;
      }
    }
  }

  private _renderSimpleHeader(integrationUrl?: string): TemplateResult | typeof nothing {
    return renderTopChrome({
      showHeader: this._config.show_header !== false,
      lang: this._lang(),
      integrationUrl,
      scopeOptions: [],
      activeScopeId: "",
      activeGrowbox: null,
      drawerOpen: false,
      overflowOpen: this._overflowOpen,
      t: this._t,
      onSelectScope: this._selectScope,
      onTogglePortability: this._togglePortability,
      onDeepLinkClick: this._handleDeepLinkClick,
      onToggleOverflow: this._toggleOverflow,
      onCloseOverflow: () => this._closeOverflow(false),
      getOverflowTrigger: this._getOverflowTrigger,
    });
  }

  private _renderAdminNotice(): TemplateResult {
    return html`
      <ha-card>
        <div class="sh-wrap">
          ${this._renderSimpleHeader()}
          <div class="sh-admin-notice" role="status" data-admin-blocked>
            <ha-icon icon="mdi:shield-account-outline" aria-hidden="true"></ha-icon>
            <div>
              <div class="sh-admin-title">${this._t("admin_only_title")}</div>
              <div class="sh-admin-body">${this._t("admin_only_body")}</div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  private _resolveActiveScopeId(
    data: SettingsCatalogPayload,
    sharedLungRooms: readonly SharedLungRoomScope[],
  ): string {
    if (data.scope === "global") return "global";
    if (data.scope !== "all") {
      return data.growboxes[0]?.entry_id ?? "global";
    }
    const validIds = new Set<string>();
    for (const b of data.growboxes) validIds.add(b.entry_id);
    for (const lr of sharedLungRooms) validIds.add(lr.scopeId);
    if (data.global_group) validIds.add("global");

    if (this._selectedScope && validIds.has(this._selectedScope)) {
      return this._selectedScope;
    }
    return data.growboxes[0]?.entry_id ?? (data.global_group ? "global" : "");
  }

  private _resolveActiveGrowboxNav(
    box: SettingsGrowboxPayload,
    ownGroups: readonly SettingsGroupPayload[],
    sharedLungRooms: readonly SharedLungRoomScope[],
    hasActiveLimits: boolean,
  ): ResolvedGrowboxNav {
    if (this._selectedNav === "limits" && (hasActiveLimits || this._forcedLimitsNav)) {
      return { navId: "limits", kind: "limits" };
    }
    if (this._selectedNav === "changed") {
      return { navId: "changed", kind: "changed" };
    }
    if (this._selectedNav) {
      const selected = ownGroups.find((grp) => `group:${grp.key}` === this._selectedNav);
      if (selected) {
        return { navId: this._selectedNav, kind: "group", group: selected };
      }
    }
    const defaultNav = resolveDefaultGrowboxCategory(box, sharedLungRooms);
    const defaultGroup = ownGroups.find((grp) => `group:${grp.key}` === defaultNav);
    return defaultGroup
      ? { navId: defaultNav, kind: "group", group: defaultGroup }
      : { navId: "changed", kind: "changed" };
  }

  private _setCalBusy(entityId: string, busy: boolean): void {
    const next = new Set(this._calBusyIds);
    if (busy) {
      next.add(entityId);
    } else {
      next.delete(entityId);
    }
    this._calBusyIds = next;
  }

  private _handleCalDraftInput = (entityId: string, raw: string): void => {
    const next = new Map(this._calDrafts);
    next.set(entityId, raw);
    this._calDrafts = next;
  };

  private _handleCalSaltTestApplied = (): void => {
    if (!this._widget.isSubscribed) {
      void this._widget.refresh();
    }
  };

  private async _saveSensorCalibration(
    entryId: string,
    sensor: CalibrationSensorInfo,
    offset: number | null,
    clear: boolean,
  ): Promise<void> {
    const hass = this._rawHass;
    if (
      !hass ||
      !this.isConnected ||
      isAdminAccessBlocked(hass, null) ||
      this._calBusyIds.has(sensor.entity_id)
    ) {
      return;
    }
    const gen = this._actionGen;
    this._actionError = null;
    this._setCalBusy(sensor.entity_id, true);

    const msg: Record<string, unknown> = {
      type: "kraut_control/set_sensor_calibration",
      entry_id: entryId,
      entity_id: sensor.entity_id,
      clear,
      language: this._lang(),
    };
    if (!clear && offset !== null) {
      msg.offset = offset;
    }

    const timed = _callWsWithTimeout(
      hass.callWS<SensorCalibrationUpdatePayload>(msg),
      UPDATE_SETTING_TIMEOUT_MS,
    );
    this._pendingTimeouts.add(timed.cancel);
    try {
      const res = await timed.promise;
      if (!this.isConnected || gen !== this._actionGen) return;
      const nextDrafts = new Map(this._calDrafts);
      nextDrafts.delete(sensor.entity_id);
      this._calDrafts = nextDrafts;

      let toastMsg = clear
        ? this._t("cal_cleared_toast", { name: sensor.name })
        : this._t("cal_saved_toast", {
            name: sensor.name,
            offset: formatSignedOffset(offset ?? 0, sensor.unit, this._lang(), 1),
          });
      if (res && typeof res.synced_entries === "number" && res.synced_entries > 1) {
        const tents = sensor.shared_tents?.join(", ") || String(res.synced_entries);
        toastMsg = `${toastMsg} ${this._t("cal_shared_room_note", { tents })}`;
      }
      showToast(toastMsg, { host: this, kind: "success", lang: this._lang() });
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = `${this._t("cal_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      timed.cancel();
      this._pendingTimeouts.delete(timed.cancel);
      if (gen === this._actionGen) {
        this._setCalBusy(sensor.entity_id, false);
      }
    }
  }

  private _renderCalibrationSection(
    entryId: string,
    sensors: readonly CalibrationSensorInfo[],
  ): TemplateResult | typeof nothing {
    if (!entryId || !Array.isArray(sensors) || sensors.length === 0) return nothing;
    return renderSensorCalibrationSection({
      hass: this._rawHass,
      lang: this._lang(),
      entryId,
      sensors,
      drafts: this._calDrafts,
      busyEntityIds: this._calBusyIds,
      saltTestOpen: this._calSaltTestOpen,
      t: this._t,
      onToggleSaltTest: () => {
        this._calSaltTestOpen = !this._calSaltTestOpen;
      },
      onDraftInput: this._handleCalDraftInput,
      onSave: (sensor, offset) => void this._saveSensorCalibration(entryId, sensor, offset, false),
      onClear: (sensor) => void this._saveSensorCalibration(entryId, sensor, null, true),
      onSaltTestApplied: this._handleCalSaltTestApplied,
      onOpenMoreInfo: (entityId) => dispatchMoreInfo(this, entityId),
    });
  }

  private _renderCalibrationForGroup(
    box: SettingsGrowboxPayload | null,
    groupKey: string,
  ): TemplateResult | typeof nothing {
    if (!box || groupKey !== "sensors_placement") return nothing;
    const sensors = box.sensor_calibrations;
    if (!Array.isArray(sensors) || sensors.length === 0) return nothing;
    return this._renderCalibrationSection(box.entry_id, sensors);
  }

  private _renderGrowboxDetailContent(
    box: SettingsGrowboxPayload,
    ownGroups: readonly SettingsGroupPayload[],
    resolvedNav: ResolvedGrowboxNav,
    rowCtx: SettingsRowRenderContext,
  ): { content: TemplateResult; shownCount: number } {
    if (resolvedNav.kind === "limits") {
      const limitGroups = ownGroups
        .map((grp) => ({
          group: grp,
          rows: grp.rows.filter((r) => isRowActiveLimit(r)),
        }))
        .filter((entry) => entry.rows.length > 0);
      const count = limitGroups.reduce((acc, g) => acc + g.rows.length, 0);
      if (count === 0) {
        return {
          shownCount: 0,
          content: html`
            <div class="sh-empty-wrap" data-empty-smart-view="limits">
              ${renderCardEmptyState({
                icon: "mdi:check-circle-outline",
                message: this._t("nav_no_active_limits"),
              })}
            </div>
          `,
        };
      }
      return {
        shownCount: count,
        content: html`
          <div class="sh-detail-groups" data-smart-view="limits">
            ${limitGroups.map(({ group, rows }) =>
              renderSettingsGroup(group, rows, rowCtx, { forceOpenInactive: true }),
            )}
          </div>
        `,
      };
    }

    if (resolvedNav.kind === "changed") {
      const changedGroups = ownGroups
        .map((grp) => ({
          group: grp,
          rows: grp.rows.filter((r) => r.is_modified),
        }))
        .filter((entry) => entry.rows.length > 0);
      const count = changedGroups.reduce((acc, g) => acc + g.rows.length, 0);
      if (count === 0) {
        return {
          shownCount: 0,
          content: html`
            <div class="sh-empty-wrap" data-empty-smart-view="changed">
              ${renderCardEmptyState({
                icon: "mdi:check-circle-outline",
                message: this._t("nav_no_changed"),
              })}
            </div>
          `,
        };
      }
      return {
        shownCount: count,
        content: html`
          <div class="sh-detail-groups" data-smart-view="changed">
            ${changedGroups.map(({ group, rows }) =>
              renderSettingsGroup(group, rows, rowCtx, { forceOpenInactive: true }),
            )}
          </div>
        `,
      };
    }

    const selectedGroup = resolvedNav.group;
    const visibleRows = filterRowsByExpertVisibility(selectedGroup.rows, this._showExpert);
    const hiddenExpert = countHiddenExpertRows(selectedGroup.rows);
    const calibrationTpl = this._renderCalibrationForGroup(box, selectedGroup.key);
    return {
      shownCount: visibleRows.length,
      content: html`
        ${renderSettingsGroup(selectedGroup, visibleRows, rowCtx, {
          hiddenExpertCount: this._showExpert ? 0 : hiddenExpert,
          onEnableExpert: this._enableExpert,
        })}
        ${calibrationTpl}
      `,
    };
  }

  override render(): TemplateResult {
    this._renderedScopeId = "";
    this._renderedNavId = "";

    if (isAdminAccessBlocked(this._rawHass, this._widget.error)) {
      return this._renderAdminNotice();
    }

    if (this._widget.loading && !this._widget.data) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader()}
            <div class="sh-skel-rows" role="status" aria-busy="true" aria-label=${this._t("loading")}>
              <div class="sh-skel-toolbar">
                <div class="kc-skel-box sh-skel-h-lg"></div>
                <div class="kc-skel-box sh-skel-h-md"></div>
              </div>
              ${[0, 1, 2, 3].map(
                () => html`
                  <div class="sh-skel-row">
                    <div class="sh-skel-row-left">
                      <div class="kc-skel-box sh-skel-h-md"></div>
                      <div class="kc-skel-box sh-skel-h-sm"></div>
                    </div>
                    <div class="kc-skel-box sh-skel-ctrl"></div>
                  </div>
                `,
              )}
            </div>
          </div>
        </ha-card>
      `;
    }

    if (this._widget.error && !this._widget.data) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader()}
            ${renderCardErrorBox({
              message: `${this._t("load_error")} ${this._widget.error}`,
              retryLabel: this._t("retry"),
              onRetry: this._widget.retry,
            })}
          </div>
        </ha-card>
      `;
    }

    const data = this._widget.data;
    if (!data) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader()}
            ${renderCardEmptyState({
              icon: "mdi:cog-outline",
              message: this._t("waiting"),
            })}
          </div>
        </ha-card>
      `;
    }

    if (!data.found) {
      return html`
        <ha-card>
          <div class="sh-wrap">
            ${this._renderSimpleHeader(data.integration_url)}
            ${renderCardEmptyState({
              icon: "mdi:cog-outline",
              message: data.empty_message || this._t("empty_growbox"),
            })}
          </div>
        </ha-card>
      `;
    }

    const sharedLungRooms = data.scope === "all" ? extractSharedLungRooms(data.growboxes) : [];
    const globalLabel = this._t("scope_global");
    const lungRoomLabel = (name: string) => this._t("scope_lung_room_prefix", { name });
    const scopeOptions =
      data.scope === "all"
        ? buildScopeOptions(data, sharedLungRooms, globalLabel, lungRoomLabel)
        : [];
    const activeScopeId = this._resolveActiveScopeId(data, sharedLungRooms);
    this._renderedScopeId = data.scope === "all" ? activeScopeId : "";
    const activeGrowbox =
      data.scope === "global"
        ? null
        : (data.growboxes.find((b) => b.entry_id === activeScopeId) ?? null);
    const activeSharedLungRoom = sharedLungRooms.find((lr) => lr.scopeId === activeScopeId) ?? null;

    const isSearching = Boolean(this._query.trim());
    const rowCtx = this._rowRenderContext(data, activeGrowbox);

    // Compute total catalog rows & hidden-expert counts for the active scope (or full catalog during search).
    const scopeAllRows = iterScopeGroups(
      data,
      sharedLungRooms,
      isSearching ? null : activeScopeId,
      globalLabel,
      lungRoomLabel,
    ).flatMap((entry) => entry.group.rows);

    const hiddenExpertCount = countHiddenExpertRows(scopeAllRows);
    const activeLimitItems = collectActiveLimitRows(
      data,
      sharedLungRooms,
      isSearching ? null : activeScopeId,
      globalLabel,
      lungRoomLabel,
    );

    // Determine whether to render Master-Detail (growbox with multiple configured groups) or focused single-group pane.
    const isSingleTopicScope =
      data.scope !== "all" && data.scope !== "global" && data.scope !== "growbox";
    const useMasterDetail =
      !isSearching &&
      !isSingleTopicScope &&
      Boolean(activeGrowbox?.groups.some((g) => g.configured));

    let mainBody: TemplateResult;
    let shownCount = 0;

    if (isSearching) {
      const searchMatches = searchCatalogAcrossScopes(
        data,
        sharedLungRooms,
        this._query,
        this._t("tier_global"),
        lungRoomLabel,
      );
      const calibrationMatches = matchCalibrationSensorsForQuery(data.growboxes, this._query);
      shownCount =
        searchMatches.reduce((acc, m) => acc + m.rows.length, 0) +
        calibrationMatches.reduce((acc, m) => acc + m.sensors.length, 0);
      mainBody =
        shownCount === 0
          ? html`
              <div class="sh-empty-wrap" data-no-matches>
                ${renderCardEmptyState({
                  icon: "mdi:text-box-search-outline",
                  message: this._t("no_matches"),
                })}
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-reset-filters
                  @click=${() => {
                    this._query = "";
                    this._focusSearchInput();
                  }}
                >
                  <ha-icon icon="mdi:filter-remove-outline" aria-hidden="true"></ha-icon>
                  <span>${this._t("reset_filters")}</span>
                </button>
              </div>
            `
          : html`
              <div class="sh-search-results" data-search-results>
                ${searchMatches.map((m) =>
                  renderSettingsGroup(m.group, m.rows, rowCtx, {
                    breadcrumb: m.breadcrumb,
                    forceOpenInactive: true,
                  }),
                )}
                ${calibrationMatches.map(
                  (cm) => html`
                    <div class="sh-cal-search-block" data-cal-search-entry=${cm.box.entry_id}>
                      ${
                        data.growboxes.length > 1
                          ? html`<div class="sh-group-breadcrumb">${cm.box.name}</div>`
                          : nothing
                      }
                      ${this._renderCalibrationSection(cm.box.entry_id, cm.sensors)}
                    </div>
                  `,
                )}
              </div>
            `;
    } else if (activeScopeId === "global" && data.global_group) {
      const rows = filterRowsByExpertVisibility(data.global_group.rows, this._showExpert);
      shownCount = rows.length;
      mainBody = html`
        <div class="sh-single-pane" data-tier-section="global">
          ${renderSettingsGroup(data.global_group, rows, rowCtx, {
            hiddenExpertCount: this._showExpert ? 0 : countHiddenExpertRows(data.global_group.rows),
            onEnableExpert: this._enableExpert,
          })}
        </div>
      `;
    } else if (activeSharedLungRoom) {
      const rows = filterRowsByExpertVisibility(activeSharedLungRoom.group.rows, this._showExpert);
      shownCount = rows.length;
      const lungRoomsPath = _safeRootRelativePath(data.lung_rooms_path);
      const lrBox =
        data.growboxes.find((b) => b.entry_id === activeSharedLungRoom.primaryEntryId) ??
        data.growboxes.find((b) =>
          (b.sensor_calibrations ?? []).some((s) => s.scope === "lung_room"),
        ) ??
        null;
      const lrCalSensors = (lrBox?.sensor_calibrations ?? []).filter(
        (s) => s.scope === "lung_room",
      );
      mainBody = html`
        <div class="sh-single-pane" data-tier-section=${activeSharedLungRoom.scopeId}>
          ${
            lungRoomsPath
              ? html`
                <div class="sh-context-bar" data-settings-context-bar="true">
                  <button
                    type="button"
                    class="kc-btn-secondary sh-context-nav-btn"
                    data-open-operational="lung_rooms"
                    @click=${() => navigateToLovelacePath(lungRoomsPath)}
                  >
                    <span>${this._t("open_lung_rooms_view")}</span>
                    <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                  </button>
                </div>
              `
              : nothing
          }
          ${renderSettingsGroup(activeSharedLungRoom.group, rows, rowCtx, {
            sharedTents: activeSharedLungRoom.sharedTents,
            hiddenExpertCount: this._showExpert
              ? 0
              : countHiddenExpertRows(activeSharedLungRoom.group.rows),
            onEnableExpert: this._enableExpert,
          })}
          ${lrBox ? this._renderCalibrationSection(lrBox.entry_id, lrCalSensors) : nothing}
        </div>
      `;
    } else if (useMasterDetail && activeGrowbox) {
      const ownGroups = activeGrowbox.groups.filter(
        (g) => g.configured && !findSharedLungRoomForGroup(g, sharedLungRooms),
      );
      const scopeModifiedCount = scopeAllRows.filter((r) => r.is_modified).length;
      const scopeActiveLimitCount = scopeAllRows.filter((r) => isRowActiveLimit(r)).length;
      const resolvedNav = this._resolveActiveGrowboxNav(
        activeGrowbox,
        ownGroups,
        sharedLungRooms,
        scopeActiveLimitCount > 0,
      );
      const activeNavId = resolvedNav.navId;
      this._renderedNavId = activeNavId;
      const unconfiguredGroups = activeGrowbox.groups.filter((g) => !g.configured);
      const railData = collectRailData(
        activeGrowbox,
        sharedLungRooms,
        scopeActiveLimitCount,
        this._forcedLimitsNav,
      );
      const railCtx = {
        railData,
        activeNavId,
        scopeModifiedCount,
        scopeActiveLimitCount,
        forceShowLimitsTab: this._forcedLimitsNav,
        unconfiguredGroups,
        t: this._t,
        onSelectNav: this._selectNav,
        onSelectScope: this._selectScope,
        onDeepLinkClick: this._handleDeepLinkClick,
      };
      const detail = this._renderGrowboxDetailContent(
        activeGrowbox,
        ownGroups,
        resolvedNav,
        rowCtx,
      );
      shownCount = detail.shownCount;
      const activeTabDomId = navTabDomId(activeNavId);
      const hideLimitsBanner = activeNavId === "limits";
      const growboxViewPath = _safeRootRelativePath(activeGrowbox.view_path);
      mainBody = html`
        ${renderMobileCategoryBar(railCtx)}
        <div class="sh-workspace" data-tier-section=${activeGrowbox.entry_id}>
          ${renderCategoryRail(railCtx)}
          <div
            id="sh-detail-panel"
            class="sh-detail"
            role="tabpanel"
            aria-labelledby=${activeTabDomId}
          >
            <div class="sh-context-bar" data-settings-context-bar="true">
              <div class="sh-context-chips">
                ${
                  scopeOptions.length < 2
                    ? html`
                        <span class="sh-context-scope">
                          <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                          <span>${activeGrowbox.name}</span>
                        </span>
                      `
                    : nothing
                }
                <span class="kc-chip is-compact is-muted">${activeGrowbox.phase_label}</span>
                <span class="kc-chip is-compact is-muted">${activeGrowbox.operating_mode_label}</span>
              </div>
              ${
                growboxViewPath
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-secondary sh-context-nav-btn"
                      data-open-operational="growbox"
                      @click=${() => navigateToLovelacePath(growboxViewPath)}
                    >
                      <span>${this._t("open_growbox_view", { growbox: activeGrowbox.name })}</span>
                      <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                    </button>
                  `
                  : nothing
              }
            </div>
            ${
              hideLimitsBanner
                ? nothing
                : renderActiveLimitsBanner(activeLimitItems, this._t, this._handleJumpToLimit)
            }
            ${renderPortabilityDrawer(activeGrowbox, this._portability, this._t)}
            ${detail.content}
            ${renderHardwareWiringOverview(activeGrowbox.hardware_wiring, {
              lang: this._lang(),
              t: this._t,
              onDeepLinkClick: this._handleDeepLinkClick,
            })}
            <div class="sh-mobile-unconfigured">
              ${renderUnconfiguredGroups(unconfiguredGroups, this._t, this._handleDeepLinkClick)}
            </div>
          </div>
        </div>
      `;
    } else if (activeGrowbox) {
      // Standalone single topic-group scope (e.g. `scope: "exhaust"`).
      const configuredGroups = activeGrowbox.groups.filter((g) => g.configured);
      const unconfiguredGroups = activeGrowbox.groups.filter((g) => !g.configured);
      const renderedGroups = configuredGroups.map((grp) => {
        const rows = filterRowsByExpertVisibility(grp.rows, this._showExpert);
        shownCount += rows.length;
        return { grp, rows };
      });
      mainBody = html`
        <div class="sh-single-pane" data-tier-section=${activeGrowbox.entry_id}>
          ${renderPortabilityDrawer(activeGrowbox, this._portability, this._t)}
          ${renderedGroups.map(
            ({ grp, rows }) => html`
              ${renderSettingsGroup(grp, rows, rowCtx, {
                hiddenExpertCount: this._showExpert ? 0 : countHiddenExpertRows(grp.rows),
                onEnableExpert: this._enableExpert,
              })}
              ${this._renderCalibrationForGroup(activeGrowbox, grp.key)}
            `,
          )}
          ${renderHardwareWiringOverview(activeGrowbox.hardware_wiring, {
            lang: this._lang(),
            t: this._t,
            onDeepLinkClick: this._handleDeepLinkClick,
          })}
          ${renderUnconfiguredGroups(unconfiguredGroups, this._t, this._handleDeepLinkClick)}
        </div>
      `;
    } else {
      mainBody = renderCardEmptyState({
        icon: "mdi:cog-outline",
        message: this._t("empty_growbox"),
      });
    }

    return html`
      <ha-card @keydown=${this._handleCardKeydown}>
        <div class="sh-wrap">
          ${renderTopChrome({
            showHeader: this._config.show_header !== false,
            lang: this._lang(),
            integrationUrl: data.integration_url,
            scopeOptions,
            activeScopeId,
            activeGrowbox,
            drawerOpen: Boolean(
              activeGrowbox && this._portability.openDrawerEntryId === activeGrowbox.entry_id,
            ),
            reportingIssue: this._reportingIssue,
            overflowOpen: this._overflowOpen,
            hasResettableFilters: Boolean(this._query.trim() || this._showExpert),
            t: this._t,
            onSelectScope: this._selectScope,
            onTogglePortability: this._togglePortability,
            onDeepLinkClick: this._handleDeepLinkClick,
            onReportIssue: this._handleReportIssue,
            onToggleOverflow: this._toggleOverflow,
            onCloseOverflow: () => this._closeOverflow(false),
            onResetFilters: this._resetFilters,
            getOverflowTrigger: this._getOverflowTrigger,
          })}

          ${
            this._actionError
              ? renderDismissibleAlert({
                  message: this._actionError,
                  dismissLabel: this._t("dismiss"),
                  onDismiss: this._dismissActionError,
                })
              : nothing
          }

          ${renderSearchAndExpertBar({
            query: this._query,
            showExpert: this._showExpert,
            hiddenExpertCount,
            shownCount,
            totalCount: scopeAllRows.length,
            t: this._t,
            onQueryChange: (query) => {
              this._query = query;
            },
            onClearSearch: () => {
              this._query = "";
              this._focusSearchInput();
            },
            onToggleExpert: () => {
              this._showExpert = !this._showExpert;
              this._persistViewState();
            },
          })}

          ${
            !useMasterDetail
              ? renderActiveLimitsBanner(activeLimitItems, this._t, this._handleJumpToLimit)
              : nothing
          }

          ${mainBody}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-settings-card", KrautControlSettingsCard);
registerCustomCard(cardMeta("kraut-control-settings-card").card);
