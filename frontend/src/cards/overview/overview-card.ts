/**
 * Mission-Control Growbox Overview Card (`custom:kraut-control-overview-card`).
 *
 * Replaces 6–7 stacked per-tent cards on the Multi-Tent Overview (`All Growboxes`)
 * with one compact, scannable Home Assistant-native card:
 * - Clickable growbox header with 1-tap SPA navigation into the tent view
 * - Read-only phase + phase-day and operating-mode context pills (zero misclick risk)
 * - Top-first integrated P0/P1 problem alert strip with `+N more` overflow counter
 * - Compact controller status row with truthful state icon, P0–P4 badge + tooltip,
 *   and live pause/hold/inspection countdown chips
 * - 3 target-band colored climate KPI buttons (Temp, Humidity, Leaf VPD) with
 *   accessible shape+color indicators and `more-info` drill-down
 * - Contextual 1-line meta footer (Light state or 60/60 Equilibrium + Stability %)
 * - Optional compact camera snapshot preview (`entity_picture`) opening native live view
 */

import { html, nothing, type TemplateResult } from "lit";

import "../../components/priority_badge.ts";
import { KC_STATUS_CHIPS_STYLES, renderStatusContextChips } from "../../components/status_chips.ts";
import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { MediaLoaderController } from "../../controllers/media_loader.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import {
  OVERVIEW_CARD_I18N,
  type OverviewCardI18nKey,
} from "../../generated/i18n/overview_card.ts";
import { STATUS_CARD_I18N } from "../../generated/i18n/status_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { resolveCameraPreviewUrl } from "../../shared/camera.ts";
import {
  acknowledgeFireShutdown,
  KC_FIRE_BANNER_STYLES,
  renderFireShutdownBanner,
} from "../../shared/fire_shutdown_banner.ts";
import {
  formatCompactDecimal,
  formatDashSep,
  splitTrailingWordForWrap,
} from "../../shared/format.ts";
import { requestRunHandoff, requestSettingsHandoff } from "../../shared/nav_handoff.ts";
import { phaseAccentColor, stabilityTone } from "../../shared/phases.ts";
import {
  escalateStatusTone,
  formatPriorityBadge,
  resolveActionHintChip,
  resolveAlertMeta,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  resolveStatusSubtitle,
} from "../../shared/status.ts";
import {
  KC_ALERT_ROW_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_KPI_TILE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  GrowboxOverviewPayload,
  HassEntityState,
  HomeAssistant,
  OverviewAlertItem,
  OverviewAlertKind,
  OverviewAlertSeverity,
  OverviewMetricPayload,
  OverviewMetricStatus,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, iconBadgeToneClass } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  dispatchMoreInfo,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveFieldGuidePath,
  tCard,
} from "../shared.ts";
import {
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewStabilityPct,
  formatOverviewTargetBandParts,
  type OverviewCardConfig,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewTimers,
  shouldPollCameraPreview,
} from "./helpers.ts";
import { OVERVIEW_CARD_STYLES } from "./styles.ts";

const _TIMER_TICK_MS = 30_000;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

const _METRIC_STATUS_I18N_KEYS: Readonly<Record<OverviewMetricStatus, OverviewCardI18nKey>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<OverviewMetricStatus, OverviewCardI18nKey>, {
      in_range: "status_in_range",
      below: "status_below",
      above: "status_above",
      above_ceiling: "status_above_ceiling",
      unavailable: "status_unavailable",
      neutral: "status_neutral",
    } as const satisfies Readonly<Record<OverviewMetricStatus, OverviewCardI18nKey>>),
  );

const _ALERT_SEVERITIES: ReadonlySet<OverviewAlertSeverity> = new Set(["error", "warning", "info"]);

const _OPERATING_MODE_CLASSES: ReadonlySet<string> = new Set([
  "autopilot",
  "manual",
  "advisor",
  "standby",
]);

function _isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function _safeNonNegInt(value: unknown, fallback = 0): number {
  return _isFiniteNumber(value) ? Math.max(0, Math.floor(value)) : fallback;
}

function _trimmedNonEmpty(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

function _hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function _hasUnsafeNavigationChars(value: string): boolean {
  // Reject whitespace, backslashes (`/\` open redirect), and C0/DEL/C1 control chars.
  return /[\s\\]/.test(value) || _hasControlChars(value);
}

function _hasUnsafeMediaChars(value: string): boolean {
  // Reject whitespace, backslashes, HTML-breaking quotes/angles, and C0/DEL/C1 control chars.
  return /[\s\\<>"'`]/.test(value) || _hasControlChars(value);
}

function _isSafeRootRelativeMediaPath(raw: string): boolean {
  if (!raw.startsWith("/") || raw.startsWith("//") || _hasUnsafeMediaChars(raw)) {
    return false;
  }
  const queryOrHashIdx = raw.search(/[?#]/);
  const rawPath = queryOrHashIdx === -1 ? raw : raw.slice(0, queryOrHashIdx);
  if (rawPath.length < 2) {
    return false;
  }
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (
      _hasControlChars(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Validate and trim a Lovelace navigation path, returning `undefined` for unsafe or blank inputs.
 * Mirrors `navigateToLovelacePath` guards so unsafe paths fail closed before rendering buttons.
 */
export function sanitizeOverviewNavPath(raw: unknown): string | undefined {
  const trimmed = _trimmedNonEmpty(raw);
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavigationChars(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

/**
 * Validate a hydrated snapshot `<img src>` URL (`blob:` Object URL or root-relative same-origin
 * signed API path) so untrusted or traversal URLs fail closed to the calm placeholder.
 */
export function isSafeOverviewMediaUrl(raw: unknown): raw is string {
  const trimmed = _trimmedNonEmpty(raw);
  if (!trimmed || _hasUnsafeMediaChars(trimmed)) {
    return false;
  }
  if (trimmed.startsWith("/")) {
    return _isSafeRootRelativeMediaPath(trimmed);
  }
  return (
    trimmed.startsWith("blob:") &&
    trimmed.length > 5 &&
    !/^blob:(?:javascript|data|vbscript):/i.test(trimmed)
  );
}

function _sanitizeSnapshotPath(raw: unknown): string | null {
  const trimmed = _trimmedNonEmpty(raw);
  return trimmed && _isSafeRootRelativeMediaPath(trimmed) ? trimmed : null;
}

function _resolveSafeMediaEntry(
  mediaUrls: Readonly<Record<string, string>>,
  snapshotPath: string,
): { hasOwnEntry: boolean; url: string | undefined } {
  if (!Object.hasOwn(mediaUrls, snapshotPath)) {
    return { hasOwnEntry: false, url: undefined };
  }
  const rawUrl = mediaUrls[snapshotPath];
  return {
    hasOwnEntry: true,
    url: isSafeOverviewMediaUrl(rawUrl) ? rawUrl.trim() : undefined,
  };
}

function _ownTrimmedString(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  return _trimmedNonEmpty(rec[key]) ?? undefined;
}

function _normalizeOverviewConfig(raw: unknown): OverviewCardConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const rec = raw as Readonly<Record<string, unknown>>;
  const normalized: OverviewCardConfig = {};
  const type = _ownTrimmedString(rec, "type");
  if (type !== undefined) normalized.type = type;
  const growbox = _ownTrimmedString(rec, "growbox");
  if (growbox !== undefined) normalized.growbox = growbox;
  const entity = _ownTrimmedString(rec, "entity");
  if (entity !== undefined) normalized.entity = entity;
  const navigationPath = _ownTrimmedString(rec, "navigation_path");
  if (navigationPath !== undefined) normalized.navigation_path = navigationPath;
  if (Object.hasOwn(rec, "field_guide_path")) {
    const fg = rec.field_guide_path;
    if (fg === null) {
      normalized.field_guide_path = null;
    } else if (typeof fg === "string") {
      normalized.field_guide_path = fg.trim() || null;
    }
  }
  if (Object.hasOwn(rec, "show_camera") && typeof rec.show_camera === "boolean") {
    normalized.show_camera = rec.show_camera;
  }
  const language = _ownTrimmedString(rec, "language");
  if (language !== undefined) normalized.language = language;
  return normalized;
}

function _lookupOwnState(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  entityId: string,
): HassEntityState | undefined {
  return states && Object.hasOwn(states, entityId) ? states[entityId] : undefined;
}

function _ownAttrString(attrs: Readonly<Record<string, unknown>> | undefined, key: string): string {
  if (!attrs || !Object.hasOwn(attrs, key)) return "";
  const val = attrs[key];
  return val === null || val === undefined ? "" : String(val);
}

function _ownAttrArrayLength(
  attrs: Readonly<Record<string, unknown>> | undefined,
  key: string,
): number {
  if (!attrs || !Object.hasOwn(attrs, key)) return 0;
  return Array.isArray(attrs[key]) ? attrs[key].length : 0;
}

function _isDarkGuarded(payload: GrowboxOverviewPayload | null | undefined): boolean {
  return Boolean(payload?.is_dark_period && payload?.dark_period_light_leak_guard);
}

function _normalizeMetricStatus(rawStatus: unknown, value: unknown): OverviewMetricStatus {
  if (typeof rawStatus === "string") {
    const normalized = rawStatus.trim().toLowerCase();
    if (Object.hasOwn(_METRIC_STATUS_I18N_KEYS, normalized)) {
      return normalized as OverviewMetricStatus;
    }
  }
  return _isFiniteNumber(value) ? "neutral" : "unavailable";
}

function _normalizeOperatingMode(raw: unknown): string {
  if (typeof raw !== "string") return "standby";
  const normalized = raw.trim().toLowerCase();
  return _OPERATING_MODE_CLASSES.has(normalized) ? normalized : "standby";
}

function _headBadgeToneFor(tone: string): IconBadgeTone {
  if (tone === "green") return "ok";
  if (tone === "blue" || tone === "cyan") return "info";
  if (tone === "amber" || tone === "orange") return "warn";
  if (tone === "red") return "error";
  return "muted";
}

function _normalizeAlerts(rawAlerts: unknown): OverviewAlertItem[] {
  if (!Array.isArray(rawAlerts) || rawAlerts.length === 0) return [];
  const out: OverviewAlertItem[] = [];
  for (const raw of rawAlerts) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<OverviewAlertItem>;
    const kind = _trimmedNonEmpty(item.kind) as OverviewAlertKind | null;
    const title = _trimmedNonEmpty(item.title);
    if (!kind || !title) continue;
    const severity: OverviewAlertSeverity =
      typeof item.severity === "string" &&
      _ALERT_SEVERITIES.has(item.severity as OverviewAlertSeverity)
        ? (item.severity as OverviewAlertSeverity)
        : resolveAlertMeta(kind).severity;
    const detail = _trimmedNonEmpty(item.detail) ?? "";
    const entityId = _trimmedNonEmpty(item.entity_id);
    const navPath = _trimmedNonEmpty(item.navigation_path);
    out.push({
      kind,
      severity,
      title,
      detail,
      ...(entityId ? { entity_id: entityId } : {}),
      ...(navPath ? { navigation_path: navPath } : {}),
    });
  }
  return out;
}

export class KrautControlOverviewCard extends KrautWidgetCard<
  OverviewCardConfig,
  GrowboxOverviewPayload
> {
  protected static override _meta = cardMeta("kraut-control-overview-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_ALERT_ROW_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_STATUS_CHIPS_STYLES,
    KC_KPI_TILE_STYLES,
    KC_FIRE_BANNER_STYLES,
    OVERVIEW_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _nowMs: { state: true },
    _camTick: { state: true },
    _camErrorUrl: { state: true },
    _camLoadedUrl: { state: true },
    _camLoadedEntityId: { state: true },
    _camStale: { state: true },
    _mediaUrls: { state: true },
    _darkSnapFailedPath: { state: true },
    _alertsExpanded: { state: true },
    _fireAckBusy: { state: true },
    _fireAckError: { state: true },
  };

  private _lastCamWatchKey = "";
  private _lastCameraEntityId: string | null = null;
  private _darkSnapRetriedPath: string | null = null;
  private _restoreFocusAfterRetry = false;
  private _fireAckSeq = 0;
  private readonly _tickInterval = new IntervalController(this);
  private readonly _fireConfirm = new ConfirmActionController<"fire_ack">(this, {
    isBusy: () => this._fireAckBusy,
  });
  private readonly _media: MediaLoaderController;

  declare private _nowMs: number;
  declare private _camTick: number;
  declare private _camErrorUrl: string | null;
  declare private _camLoadedUrl: string | null;
  declare private _camLoadedEntityId: string | null;
  declare private _camStale: boolean;
  declare private _mediaUrls: Record<string, string>;
  declare private _darkSnapFailedPath: string | null;
  declare private _alertsExpanded: boolean;
  declare private _fireAckBusy: boolean;
  declare private _fireAckError: string | null;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_growbox_overview",
      fallbackType: "kraut_control/growbox_overview",
      initialConfig: {},
    });
    this._nowMs = Date.now();
    this._camTick = 0;
    this._camErrorUrl = null;
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camStale = false;
    this._mediaUrls = {};
    this._darkSnapFailedPath = null;
    this._alertsExpanded = false;
    this._fireAckBusy = false;
    this._fireAckError = null;
    this._media = new MediaLoaderController(this, {
      getHass: () => this._widget.hass,
      getProtectedPath: () => _sanitizeSnapshotPath(this._widget.data?.last_snapshot_url),
      getMediaUrls: () => this._mediaUrls,
      setMediaUrls: (urls) => {
        this._mediaUrls = urls;
      },
    });
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): OverviewCardConfig {
    return _normalizeOverviewConfig(rawInput as OverviewCardConfig);
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: GrowboxOverviewPayload, receivedAtMs: number): void {
    this._nowMs = receivedAtMs;
    if (_normalizeAlerts(payload.alerts).length <= 1) {
      this._alertsExpanded = false;
    }
    const fire = payload.found ? payload.fire_shutdown : null;
    this._fireConfirm.reconcile(() => Boolean(fire?.active && fire.can_acknowledge));
    if (!fire?.active) {
      this._fireAckError = null;
    }
    const nextCamEid = payload.found ? _trimmedNonEmpty(payload.camera_entity_id) : null;
    const isDarkGuarded = _isDarkGuarded(payload);
    const camChanged = nextCamEid !== this._lastCameraEntityId;
    this._lastCameraEntityId = nextCamEid;
    // Track configured camera_entity_id separately from _camLoadedEntityId so a failing
    // initial load does not reset _camErrorUrl on every 30s push and cause 110px CLS flicker.
    if (camChanged || isDarkGuarded) {
      this._resetLiveCameraState(camChanged);
    }
    if (isDarkGuarded) {
      const snapUrl = _sanitizeSnapshotPath(payload.last_snapshot_url);
      if (this._darkSnapFailedPath !== snapUrl) {
        this._darkSnapFailedPath = null;
      }
      if (this._darkSnapRetriedPath !== snapUrl) {
        this._darkSnapRetriedPath = null;
      }
      this._hydrateDarkSnapshot(payload);
    } else {
      this._resetDarkSnapshotState(true);
    }
    this._lastCamWatchKey = this._computeCameraWatchKey();
    this._syncTickTimer();
  }

  protected override _onSubscribedHass(): void {
    // Subscribed mode receives live data pushes; only live camera state/picture needs re-render.
    this._syncCameraWatchKey();
  }

  protected override _onFallbackHass(): boolean {
    // Handle camera token/state changes locally without triggering redundant backend WS fetches.
    this._syncCameraWatchKey();
    return false;
  }

  private _resetLiveCameraState(resetTick: boolean): void {
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camErrorUrl = null;
    this._camStale = false;
    if (resetTick) {
      this._camTick = 0;
    }
  }

  private _resetDarkSnapshotState(teardownMedia: boolean): void {
    this._darkSnapRetriedPath = null;
    this._darkSnapFailedPath = null;
    if (teardownMedia) {
      this._media.teardown();
    }
  }

  private _syncCameraWatchKey(): void {
    const camWatchKey = this._computeCameraWatchKey();
    if (camWatchKey !== this._lastCamWatchKey) {
      this._lastCamWatchKey = camWatchKey;
      this.requestUpdate();
    }
  }

  private readonly _handleRetry = (): void => {
    this._restoreFocusAfterRetry = true;
    this._widget.retry();
  };

  protected override _configResetAction(
    prevConfig: OverviewCardConfig,
    nextConfig: OverviewCardConfig,
  ): ConfigResetAction {
    if (nextConfig.growbox !== prevConfig.growbox || nextConfig.entity !== prevConfig.entity) {
      return "clear";
    }
    return nextConfig.language !== prevConfig.language ? "refetch" : "none";
  }

  protected override _onConfigChanged(
    prevConfig: OverviewCardConfig,
    nextConfig: OverviewCardConfig,
  ): void {
    const targetChanged =
      nextConfig.growbox !== prevConfig.growbox || nextConfig.entity !== prevConfig.entity;
    const prevShowCamera = prevConfig.show_camera !== false;
    const nextShowCamera = nextConfig.show_camera !== false;
    if (targetChanged) {
      this._alertsExpanded = false;
      this._restoreFocusAfterRetry = false;
      this._fireAckSeq += 1;
      this._fireAckBusy = false;
      this._fireAckError = null;
      this._fireConfirm.reset();
      this._lastCameraEntityId = null;
      this._resetLiveCameraState(true);
      this._resetDarkSnapshotState(true);
    } else if (prevShowCamera && !nextShowCamera) {
      this._resetLiveCameraState(true);
      this._resetDarkSnapshotState(true);
    } else if (!prevShowCamera && nextShowCamera) {
      this._camErrorUrl = null;
      this._resetDarkSnapshotState(false);
      this._hydrateDarkSnapshot(this._widget.data);
    }
    this._lastCamWatchKey = this._computeCameraWatchKey();
    this._syncTickTimer();
  }

  protected override _onHassChanged(
    prevHass: HomeAssistant | null | undefined,
    nextHass: HomeAssistant | null | undefined,
  ): void {
    if (!nextHass) {
      this._tickInterval.stop();
      this._fireAckSeq += 1;
      this._fireAckBusy = false;
      this._fireAckError = null;
      this._fireConfirm.reset();
      this._resetDarkSnapshotState(true);
      this._lastCamWatchKey = "";
    } else if (!prevHass && this.isConnected && this._widget.data) {
      this._hydrateDarkSnapshot(this._widget.data);
      this._syncTickTimer();
    }
  }

  override getCardSize(): number {
    if (!this._widget.data) {
      return this._config.show_camera === false ? 4 : super.getCardSize();
    }
    const fireRows = this._widget.data.fire_shutdown?.active === true ? 2 : 0;
    return (this._showsCamera() ? 6 : 4) + fireRows;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    this._hydrateDarkSnapshot(this._widget.data);
    this._syncTickTimer();
  }

  protected override updated(): void {
    if (this._restoreFocusAfterRetry && !this._widget.loading && !this._widget.isInFlight) {
      this._restoreFocusAfterRetry = false;
      if (!this.shadowRoot?.activeElement) {
        const selector = this._widget.error
          ? ".kc-retry-btn"
          : ".ov-head-btn:not(:disabled), .ov-status-btn:not(:disabled), .ov-kpi:not(:disabled)";
        this.shadowRoot?.querySelector<HTMLButtonElement>(selector)?.focus();
      }
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._restoreFocusAfterRetry = false;
    this._fireAckSeq += 1;
    this._fireAckBusy = false;
    this._fireConfirm.reset();
    this._lastCamWatchKey = "";
    this._resetLiveCameraState(false);
    this._resetDarkSnapshotState(false);
  }

  private _serverNowMs(): number {
    return this._widget.serverNowMs(this._nowMs);
  }

  private _t(key: OverviewCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(OVERVIEW_CARD_I18N, this._lang(), key, params);
  }

  private _activeCameraEntityId(): string | null {
    if (this._config.show_camera === false || !this._widget.data?.found) return null;
    return _trimmedNonEmpty(this._widget.data.camera_entity_id);
  }

  private _showsCamera(): boolean {
    return this._activeCameraEntityId() !== null;
  }

  private _shouldPollCamera(): boolean {
    const camEid = this._activeCameraEntityId();
    if (!camEid) return false;
    return shouldPollCameraPreview(camEid, _isDarkGuarded(this._widget.data));
  }

  private _hasActiveTimers(): boolean {
    const data = this._widget.data;
    const timers = data?.found ? data.status?.timers : undefined;
    if (!Array.isArray(timers) || timers.length === 0) return false;
    const nowMs = this._serverNowMs();
    return timers.some((timer) => {
      if (!timer || typeof timer.ends_at_utc !== "string") return false;
      const endsAtMs = Date.parse(timer.ends_at_utc);
      return Number.isFinite(endsAtMs) && endsAtMs > nowMs;
    });
  }

  private _syncTickTimer(): void {
    const needsTick =
      this.isConnected &&
      Boolean(this._widget.hass) &&
      (this._hasActiveTimers() || this._shouldPollCamera());
    if (needsTick) {
      const tick = (): void => {
        this._nowMs = Date.now();
        if (this._shouldPollCamera()) {
          this._camTick += 1;
        }
        if (!this._hasActiveTimers() && !this._shouldPollCamera()) {
          this._tickInterval.stop();
        }
      };
      this._tickInterval.ensure(tick, _TIMER_TICK_MS, {
        pauseWhenHidden: true,
        onVisible: tick,
      });
    } else {
      this._tickInterval.stop();
    }
  }

  private _hydrateDarkSnapshot(payload: GrowboxOverviewPayload | null): void {
    if (this._config.show_camera === false || !payload?.found || !_isDarkGuarded(payload)) return;
    const snapPath = _sanitizeSnapshotPath(payload.last_snapshot_url);
    if (snapPath) {
      this._media.enqueue(snapPath, { priority: true });
    }
  }

  private _computeCameraWatchKey(): string {
    const camEid = this._activeCameraEntityId();
    if (!camEid) return "";
    // Never watch live camera entity_picture tokens during guarded flowering nights so HA's
    // periodic token rotation cannot trigger re-renders or live /api/camera_proxy fetches.
    if (_isDarkGuarded(this._widget.data)) {
      return "dark-guarded";
    }
    const camSt = _lookupOwnState(this._widget.hass?.states, camEid);
    return `${camEid}:${camSt?.state ?? ""}:${_ownAttrString(camSt?.attributes, "entity_picture")}`;
  }

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    if (!states || !data?.found) return this._lang();
    const parts: string[] = [this._lang()];
    const e = data.entities;
    const watchIds = [
      e?.status,
      e?.temp,
      e?.rh,
      e?.vpd,
      e?.operating_mode,
      e?.growth_phase,
      e?.stability_score,
      data.light?.entity_id,
      data.drying?.entity_id,
      data.curing?.entity_id,
      data.fire_shutdown?.entity_id,
    ];
    for (const rawEid of watchIds) {
      const eid = _trimmedNonEmpty(rawEid);
      if (eid) {
        parts.push(`${eid}:${_lookupOwnState(states, eid)?.state ?? ""}`);
      }
    }
    const statusEid = _trimmedNonEmpty(e?.status);
    if (statusEid) {
      const attrs = _lookupOwnState(states, statusEid)?.attributes;
      if (attrs) {
        parts.push(
          `st:${_ownAttrString(attrs, "status_reason")}:${_ownAttrString(attrs, "active_priority")}:${_ownAttrString(attrs, "climate_conflict")}:${_ownAttrString(attrs, "excluded_actuators_count")}:${_ownAttrString(attrs, "maintenance_pause_active")}:${_ownAttrString(attrs, "manual_override_active")}:${_ownAttrString(attrs, "inspection_light_active")}:${_ownAttrArrayLength(attrs, "limited_actuators")}:${_ownAttrArrayLength(attrs, "action_hints")}`,
        );
      }
    }
    const lightEid = _trimmedNonEmpty(data.light?.entity_id);
    if (lightEid) {
      const brightness = _ownAttrString(
        _lookupOwnState(states, lightEid)?.attributes,
        "brightness",
      );
      if (brightness) {
        parts.push(`ltb:${brightness}`);
      }
    }
    if (Array.isArray(data.alerts)) {
      for (const alert of data.alerts) {
        const eid = _trimmedNonEmpty(alert?.entity_id);
        if (eid) {
          parts.push(`a:${eid}:${_lookupOwnState(states, eid)?.state ?? ""}`);
        }
      }
    }
    if (Array.isArray(data.status?.timers)) {
      for (const timer of data.status.timers) {
        const eid = _trimmedNonEmpty(timer?.entity_id);
        if (eid) {
          parts.push(`t:${eid}:${_lookupOwnState(states, eid)?.state ?? ""}`);
        }
      }
    }
    return parts.join("|");
  }

  private _navigationPath(): string | undefined {
    if (this._config.navigation_path !== undefined) {
      // Explicit non-blank config paths fail closed when unsafe rather than silently redirecting.
      return sanitizeOverviewNavPath(this._config.navigation_path);
    }
    return sanitizeOverviewNavPath(this._widget.data?.navigation_path);
  }

  private _resolveSafeFieldGuidePath(data: GrowboxOverviewPayload): string | null | undefined {
    const raw = resolveFieldGuidePath(this._config, data);
    if (typeof raw !== "string") return raw;
    return sanitizeOverviewNavPath(raw);
  }

  private _handleOpenGrowbox(): void {
    const target = this._navigationPath();
    if (target) {
      navigateToLovelacePath(target);
      return;
    }
    dispatchMoreInfo(this, _trimmedNonEmpty(this._widget.data?.entities?.status));
  }

  private _handleAlertClick(alert: OverviewAlertItem): void {
    const navPath = resolveOverviewAlertNavPath(alert, this._config.navigation_path);
    if (navPath) {
      if (alert.kind === "carbon_filter_replace") {
        const entryId = _trimmedNonEmpty(this._widget.data?.entry_id);
        requestRunHandoff({
          ...(entryId ? { entryId } : {}),
          tab: "overview",
          scrollTo: "akf",
        });
      }
      navigateToLovelacePath(navPath);
      return;
    }
    if (alert.entity_id) {
      dispatchMoreInfo(this, alert.entity_id);
      return;
    }
    this._handleOpenGrowbox();
  }

  private _renderSkeleton(): TemplateResult {
    return html`
      <ha-card class="is-chrome-state" aria-busy="true" aria-label=${this._t("loading")}>
        <div class="kc-skeleton">
          <div class="kc-skel-row">
            <div class="kc-skel-box" style="width: 48%; height: 18px;"></div>
            <div class="kc-skel-box" style="width: 24%; height: 18px;"></div>
          </div>
          <div class="kc-skel-box" style="width: 72%; height: 22px;"></div>
          <div class="kc-skel-box" style="width: 100%; height: 42px;"></div>
          <div class="kc-kpi-grid ov-kpi-grid">
            <div class="kc-skel-box" style="height: 64px;"></div>
            <div class="kc-skel-box" style="height: 64px;"></div>
            <div class="kc-skel-box" style="height: 64px;"></div>
          </div>
          ${
            this._config.show_camera !== false
              ? html`<div class="kc-skel-box ov-camera-skel"></div>`
              : nothing
          }
        </div>
      </ha-card>
    `;
  }

  private _toggleAlertsExpanded(): void {
    this._alertsExpanded = !this._alertsExpanded;
  }

  private _headerActionKind(data: GrowboxOverviewPayload): "navigate" | "more-info" | "none" {
    if (this._navigationPath()) return "navigate";
    if (_trimmedNonEmpty(data.entities?.status)) return "more-info";
    return "none";
  }

  private _alertActionTitle(
    alert: OverviewAlertItem,
    alertNavPath: string | undefined,
    effectiveNavPath: string | undefined,
    entityId: string | undefined,
  ): string | undefined {
    if (alertNavPath) {
      if (alert.kind === "lung_room_mold_risk") {
        return this._t("open_lung_rooms");
      }
      if (alert.kind === "carbon_filter_replace") {
        return this._t("open_run_journal");
      }
    }
    if (effectiveNavPath) {
      const growboxName = _trimmedNonEmpty(this._widget.data?.growbox);
      return growboxName
        ? this._t("open_growbox", { growbox: growboxName })
        : this._t("open_details");
    }
    if (entityId) {
      return this._t("open_details");
    }
    return undefined;
  }

  private _renderAlertItem(
    alert: OverviewAlertItem,
    isPrimary: boolean,
    extraAlerts: readonly OverviewAlertItem[],
  ): TemplateResult {
    const icon = resolveAlertMeta(alert.kind).icon;
    const alertNavPath = resolveOverviewAlertNavPath(alert, this._config.navigation_path);
    const effectiveNavPath =
      alertNavPath ?? (!alert.entity_id ? this._navigationPath() : undefined);
    const effectiveEntityId = !effectiveNavPath
      ? (alert.entity_id ?? _trimmedNonEmpty(this._widget.data?.entities?.status) ?? undefined)
      : undefined;
    const hasAction = Boolean(effectiveNavPath || effectiveEntityId);
    const alertTitleAttr = this._alertActionTitle(
      alert,
      alertNavPath,
      effectiveNavPath,
      effectiveEntityId,
    );
    const routesToView = Boolean(effectiveNavPath);
    const extraCount = extraAlerts.length;
    let moreButton: TemplateResult | typeof nothing = nothing;
    if (isPrimary && extraCount > 0) {
      const hasHiddenError = extraAlerts.some((a) => a.severity === "error");
      const hiddenTitles = extraAlerts.map((a) => a.title).join(" · ");
      const toggleLabel = this._alertsExpanded
        ? this._t("alerts_less")
        : this._t("alerts_more", { count: extraCount });
      const toggleAriaLabel = this._alertsExpanded
        ? toggleLabel
        : `${toggleLabel}: ${hiddenTitles}`;
      moreButton = html`<button
        type="button"
        class="kc-chip is-filter ov-alert-more ${hasHiddenError ? "has-error" : ""} kc-tabular"
        data-alerts-more=${String(extraCount)}
        aria-expanded=${this._alertsExpanded ? "true" : "false"}
        aria-controls=${this._alertsExpanded ? "ov-alert-overflow" : nothing}
        aria-label=${toggleAriaLabel}
        title=${this._alertsExpanded ? toggleLabel : hiddenTitles}
        @click=${this._toggleAlertsExpanded}
      >
        ${toggleLabel}
      </button>`;
    }

    return html`
      <div
        class="kc-alert-row ov-alert-wrap sev-${alert.severity}"
        data-alert-primary=${isPrimary ? alert.kind : nothing}
        data-alert-item=${alert.kind}
      >
        <button
          type="button"
          class="ov-alert-main"
          ?disabled=${!hasAction}
          title=${alertTitleAttr ?? nothing}
          @click=${() => this._handleAlertClick(alert)}
        >
          <ha-icon class="kc-alert-row-icon" icon=${icon} aria-hidden="true"></ha-icon>
          <span class="kc-alert-row-text">
            <span class="kc-alert-row-title">${alert.title}</span>
            ${alert.detail ? html`<span class="kc-alert-row-detail ov-alert-detail">${alert.detail}</span>` : nothing}
          </span>
          ${
            hasAction && (!isPrimary || extraCount === 0)
              ? html`<ha-icon
                  class="kc-alert-row-affordance ov-alert-affordance"
                  icon=${routesToView ? "mdi:chevron-right" : "mdi:open-in-new"}
                  aria-hidden="true"
                ></ha-icon>`
              : nothing
          }
        </button>
        ${moreButton}
      </div>
    `;
  }

  private _renderAlertStrip(alerts: readonly OverviewAlertItem[]): TemplateResult {
    const hasAlerts = alerts.length > 0;
    const primary = hasAlerts ? alerts[0] : null;
    const extra = hasAlerts ? alerts.slice(1) : [];

    return html`
      <div
        class="kc-live-region ${hasAlerts ? "" : "is-empty"}"
        role="status"
        aria-live="polite"
        aria-label=${this._t("alerts_region_label")}
      >
        ${
          primary
            ? html`
              <div class="kc-alert-stack">
                ${this._renderAlertItem(primary, true, extra)}
                ${
                  this._alertsExpanded && extra.length > 0
                    ? html`<div id="ov-alert-overflow" class="kc-alert-stack ov-alert-overflow">
                        ${extra.map((item) => this._renderAlertItem(item, false, []))}
                      </div>`
                    : nothing
                }
              </div>
            `
            : nothing
        }
      </div>
    `;
  }

  private _renderMetricTile(
    metric: "temp" | "rh" | "vpd",
    item: OverviewMetricPayload,
    lang: string,
  ): TemplateResult {
    const labelKey: OverviewCardI18nKey =
      metric === "temp" ? "kpi_temp" : metric === "rh" ? "kpi_rh" : "kpi_vpd";
    const status = _normalizeMetricStatus(item.status, item.value);
    const statusKey = _METRIC_STATUS_I18N_KEYS[status];
    const statusIcon = overviewMetricStatusIcon(status);
    const valStr =
      status === "unavailable" ? "—" : formatOverviewMetricValue(metric, item.value, lang);
    const bandParts = formatOverviewTargetBandParts(metric, item.target_band, lang);
    const entityId = _trimmedNonEmpty(item.entity_id);

    let targetContent: TemplateResult | string;
    let targetAria: string;
    if (status === "above_ceiling" && _isFiniteNumber(item.hard_max)) {
      const maxStr = this._t("target_max", {
        max: formatCompactDecimal(item.hard_max, 1, lang),
      });
      if (bandParts) {
        targetContent = html`<span class="ov-kpi-ceil-band"
            >${bandParts.range}<span class="ov-kpi-target-unit">${bandParts.unit}</span></span
          ><span class="ov-kpi-ceil-sep"> · </span><span class="ov-kpi-ceil-max">${maxStr}</span>`;
        targetAria = `${bandParts.range}${bandParts.unit}, ${maxStr}`;
      } else {
        targetContent = maxStr;
        targetAria = maxStr;
      }
    } else if (bandParts) {
      targetContent = html`${bandParts.range}<span class="ov-kpi-target-unit">${bandParts.unit}</span>`;
      targetAria = `${bandParts.range}${bandParts.unit}`;
    } else if (status === "unavailable") {
      targetContent = this._t("status_unavailable");
      targetAria = targetContent;
    } else {
      targetContent = this._t("status_neutral");
      targetAria = targetContent;
    }

    const metricLabel = this._t(labelKey);
    const statusLabel = this._t(statusKey);
    // Keep visible metric, value, and target band contiguous at the start (WCAG 2.5.3 Label in Name).
    const kpiAriaLabel =
      targetAria !== statusLabel
        ? `${metricLabel} ${valStr}, ${targetAria}, ${statusLabel}`
        : `${metricLabel} ${valStr}, ${statusLabel}`;

    return html`
      <button
        type="button"
        class="kc-kpi-tile ov-kpi is-${status}"
        data-kpi=${metric}
        data-kpi-status=${status}
        ?disabled=${!entityId}
        title=${entityId ? `${metricLabel}: ${statusLabel}${formatDashSep(lang)}${this._t("open_details")}` : `${metricLabel}: ${statusLabel}`}
        aria-label=${kpiAriaLabel}
        @click=${() => dispatchMoreInfo(this, entityId)}
      >
        <span class="kc-kpi-top ov-kpi-top">
          <span class="ov-kpi-label">${metricLabel}</span>
          ${
            statusIcon
              ? html`<ha-icon
                  class="ov-kpi-status-icon is-${status}"
                  icon=${statusIcon}
                  aria-hidden="true"
                ></ha-icon>`
              : nothing
          }
        </span>
        <span class="kc-kpi-val ov-kpi-val">${valStr}</span>
        <span class="ov-kpi-target kc-tabular">${targetContent}</span>
      </button>
    `;
  }

  private _renderCuringFooterBtn(
    cur: NonNullable<GrowboxOverviewPayload["curing"]>,
    lang: string,
  ): TemplateResult {
    const containerCount = _safeNonNegInt(cur.container_count);
    const burpCount = _safeNonNegInt(cur.burp_needed_count);
    const curEid = _trimmedNonEmpty(cur.entity_id);
    const jarLabel =
      containerCount === 1
        ? this._t("curing_jar_singular")
        : this._t("curing_jar_plural", { count: containerCount });
    const rhRange = formatOverviewCuringRange(cur.min_rh_pct, cur.max_rh_pct, lang);
    const curingText = rhRange ? `${jarLabel} · ${rhRange}` : jarLabel;
    // Derive availability directly from rhRange so null/non-finite min_rh_pct never renders green.
    const toneCls = burpCount > 0 ? "is-burp" : rhRange !== null ? "is-ok" : "is-unavail";
    return html`
      <button
        type="button"
        class="ov-meta-btn ov-meta-curing ${toneCls} kc-tabular"
        data-meta="curing"
        ?disabled=${!curEid}
        title=${curEid ? this._t("open_details") : nothing}
        @click=${() => dispatchMoreInfo(this, curEid)}
      >
        <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
        <span>${curingText}</span>
        ${
          curEid
            ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
            : nothing
        }
      </button>
    `;
  }

  private _renderMetaFooter(data: GrowboxOverviewPayload, lang: string): TemplateResult {
    let leftSlot: TemplateResult | typeof nothing = nothing;
    const activeCuring =
      data.curing && _safeNonNegInt(data.curing.container_count) > 0 ? data.curing : null;
    // During Curing, prefer curing jars over the locked-off grow light unless the lamp is unexpectedly ON.
    const preferCuringOverLight =
      data.phase === "curing" && !(data.light && !data.light.unavailable && data.light.is_on);

    if (data.drying) {
      const dry = data.drying;
      const isReady = Boolean(dry.equilibrium_ready);
      const dryEid = _trimmedNonEmpty(dry.entity_id);
      const dryText = isReady
        ? this._t("drying_ready")
        : this._t("drying_eq", {
            hours: formatOverviewHours(dry.equilibrium_hours, lang),
            target: formatOverviewHours(dry.equilibrium_target_hours, lang),
          });
      leftSlot = html`
        <button
          type="button"
          class="ov-meta-btn ov-meta-drying ${isReady ? "is-ready" : "is-holding"} kc-tabular"
          data-meta="drying"
          ?disabled=${!dryEid}
          title=${dryEid ? this._t("open_details") : nothing}
          @click=${() => dispatchMoreInfo(this, dryEid)}
        >
          <ha-icon
            icon=${isReady ? "mdi:check-decagram-outline" : "mdi:scale-balance"}
            aria-hidden="true"
          ></ha-icon>
          <span>${dryText}</span>
          ${
            dryEid
              ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      `;
    } else if (activeCuring && preferCuringOverLight) {
      leftSlot = this._renderCuringFooterBtn(activeCuring, lang);
    } else if (data.light) {
      const lt = data.light;
      const lightEid = _trimmedNonEmpty(lt.entity_id);
      const isOffDuringDay = !lt.unavailable && !lt.is_on && lt.scheduled_is_on === true;
      const stateCls = lt.unavailable
        ? "is-unavail"
        : lt.is_on
          ? "is-on"
          : isOffDuringDay
            ? "is-off"
            : "is-dark";
      const icon = lt.unavailable
        ? "mdi:lightbulb-alert-outline"
        : lt.is_on
          ? "mdi:white-balance-sunny"
          : isOffDuringDay
            ? "mdi:lightbulb-off-outline"
            : "mdi:weather-night";
      const lightPct =
        lt.is_dimmable && _isFiniteNumber(lt.level_pct)
          ? Math.min(100, Math.max(0, Math.round(lt.level_pct)))
          : null;
      const text = lt.unavailable
        ? this._t("light_unavailable")
        : lt.is_on
          ? lightPct !== null
            ? this._t("light_on_pct", { pct: lightPct })
            : this._t("light_on")
          : isOffDuringDay
            ? this._t("light_off")
            : this._t("light_dark");
      leftSlot = html`
        <button
          type="button"
          class="ov-meta-btn ov-meta-light ${stateCls} kc-tabular"
          data-meta="light"
          ?disabled=${!lightEid}
          title=${lightEid ? this._t("open_details") : nothing}
          @click=${() => dispatchMoreInfo(this, lightEid)}
        >
          <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
          <span>${text}</span>
          ${
            lightEid
              ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      `;
    } else if (activeCuring) {
      leftSlot = this._renderCuringFooterBtn(activeCuring, lang);
    }

    const hasStability = _isFiniteNumber(data.stability_current_pct);
    const stabTone = hasStability ? stabilityTone(data.stability_level ?? undefined) : "muted";
    const stabIcon = overviewStabilityIcon(stabTone);
    const stabPct = formatOverviewStabilityPct(data.stability_current_pct, lang);
    const stabEid = _trimmedNonEmpty(data.entities?.stability_score);

    return html`
      <div class="ov-meta-row">
        ${leftSlot}
        <button
          type="button"
          class="ov-meta-btn ov-meta-stability kc-tabular"
          data-meta="stability"
          ?disabled=${!stabEid}
          title=${stabEid ? this._t("open_details") : nothing}
          @click=${() => dispatchMoreInfo(this, stabEid)}
        >
          <ha-icon class="ov-stab-icon is-${stabTone}" icon=${stabIcon} aria-hidden="true"></ha-icon>
          <span>${this._t("stability_label", { pct: stabPct })}</span>
          ${
            stabEid
              ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      </div>
    `;
  }

  private _onDarkSnapshotError(snapshotPath: string): void {
    if (this._darkSnapRetriedPath === snapshotPath) {
      // Retry also failed (e.g. deleted file or broken signed URL) -> fall back to placeholder.
      this._darkSnapFailedPath = snapshotPath;
      return;
    }
    this._darkSnapRetriedPath = snapshotPath;
    this._media.onImageError(snapshotPath);
  }

  private _renderCameraPreview(data: GrowboxOverviewPayload): TemplateResult | typeof nothing {
    const camEid = this._activeCameraEntityId();
    if (!camEid) return nothing;
    const isDarkGuarded = _isDarkGuarded(data);
    const growboxName = _trimmedNonEmpty(data.growbox) ?? "";

    // Invariant #4: during guarded flowering dark periods, never load /api/camera_proxy/
    // or open live camera more-info; show only the latest stored snapshot or a calm placeholder.
    if (isDarkGuarded) {
      const snapshotPath = _sanitizeSnapshotPath(data.last_snapshot_url);
      const mediaEntry = snapshotPath
        ? _resolveSafeMediaEntry(this._mediaUrls, snapshotPath)
        : { hasOwnEntry: false, url: undefined };
      const snapshotFailed =
        !snapshotPath ||
        this._media.hasFailed(snapshotPath) ||
        this._darkSnapFailedPath === snapshotPath ||
        (mediaEntry.hasOwnEntry && !mediaEntry.url);
      const snapshotUrl = !snapshotFailed ? mediaEntry.url : undefined;
      const snapshotPending = !snapshotFailed && !snapshotUrl && Boolean(this._widget.hass);
      const navPath = this._navigationPath();
      const darkLabel = this._t("camera_dark_protected");
      const openGrowboxLabel = growboxName
        ? this._t("open_growbox", { growbox: growboxName })
        : this._t("open_details");
      const darkAriaLabel = navPath ? `${darkLabel} · ${openGrowboxLabel}` : darkLabel;

      if (snapshotPath && (snapshotUrl || snapshotPending)) {
        return html`
          <button
            type="button"
            class="ov-camera-btn is-dark-protected"
            data-camera-preview="dark-protected"
            ?disabled=${!navPath}
            aria-busy=${snapshotPending ? "true" : nothing}
            title=${navPath ? openGrowboxLabel : darkLabel}
            aria-label=${darkAriaLabel}
            @click=${navPath ? () => navigateToLovelacePath(navPath) : nothing}
          >
            ${
              snapshotUrl
                ? html`<img
                    class="ov-camera-img is-dark-snapshot"
                    src=${snapshotUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    @error=${() => this._onDarkSnapshotError(snapshotPath)}
                  />`
                : html`<span class="kc-skel-box ov-camera-img" aria-hidden="true"></span>`
            }
            <span class="kc-chip is-compact ov-camera-pill" data-camera-dark="true" aria-hidden="true">
              <ha-icon icon="mdi:weather-night"></ha-icon>
              <span>${this._t("camera_dark_period")} · ${this._t("camera_last_snapshot")}</span>
            </span>
            ${
              navPath
                ? html`<span class="ov-camera-badge" aria-hidden="true">
                    <ha-icon icon="mdi:chevron-right"></ha-icon>
                  </span>`
                : nothing
            }
          </button>
        `;
      }

      return html`
        <button
          type="button"
          class="ov-camera-unavail ov-camera-dark-placeholder"
          data-camera-preview="dark-protected"
          ?disabled=${!navPath}
          title=${navPath ? openGrowboxLabel : darkLabel}
          aria-label=${darkAriaLabel}
          @click=${navPath ? () => navigateToLovelacePath(navPath) : nothing}
        >
          <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
          <span data-camera-dark="true">${darkLabel}</span>
        </button>
      `;
    }

    const camState = _lookupOwnState(this._widget.hass?.states, camEid);
    const refreshTick = shouldPollCameraPreview(camEid, isDarkGuarded) ? this._camTick : 0;
    const url = resolveCameraPreviewUrl(camState, refreshTick);
    const fallbackUrl = this._camLoadedEntityId === camEid ? this._camLoadedUrl : null;
    const failedCurrent = Boolean(url) && url === this._camErrorUrl;
    const activeUrl = failedCurrent ? fallbackUrl : url;

    if (!activeUrl) {
      const unavailAria = growboxName
        ? `${this._t("camera_unavailable")} · ${growboxName}, ${this._t("open_details")}`
        : `${this._t("camera_unavailable")}, ${this._t("open_details")}`;
      return html`
        <button
          type="button"
          class="ov-camera-unavail"
          data-camera-preview="unavailable"
          title=${this._t("open_details")}
          aria-label=${unavailAria}
          @click=${() => dispatchMoreInfo(this, camEid)}
        >
          <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
          <span>${this._t("camera_unavailable")}</span>
        </button>
      `;
    }

    // Keep the last successfully loaded frame on transient refresh failure to avoid 128-180px CLS.
    const baseCameraLabel = growboxName
      ? this._t("open_camera_growbox", { growbox: growboxName })
      : this._t("open_camera");
    const cameraAriaLabel = this._camStale
      ? `${baseCameraLabel} (${this._t("camera_stale")})`
      : baseCameraLabel;

    return html`
      <button
        type="button"
        class="ov-camera-btn"
        data-camera-preview="live"
        title=${baseCameraLabel}
        aria-label=${cameraAriaLabel}
        @click=${() => dispatchMoreInfo(this, camEid)}
      >
        <img
          class="ov-camera-img"
          src=${activeUrl}
          alt=""
          loading="lazy"
          decoding="async"
          @load=${() => {
            // Only clear stale state when the live target URL itself loaded (not the cached fallback).
            if (!failedCurrent) {
              this._camLoadedUrl = activeUrl;
              this._camLoadedEntityId = camEid;
              this._camStale = false;
            }
          }}
          @error=${() => {
            if (failedCurrent) {
              // Fallback frame itself failed (e.g. expired HA camera token) -> degrade honestly.
              this._camLoadedUrl = null;
              this._camLoadedEntityId = null;
              this._camStale = false;
              return;
            }
            this._camErrorUrl = url;
            if (fallbackUrl) {
              this._camStale = true;
            }
          }}
        />
        ${
          this._camStale
            ? html`<span class="kc-chip is-compact ov-camera-pill" data-camera-stale="true" aria-hidden="true">
                <ha-icon icon="mdi:camera-timer"></ha-icon>
                <span>${this._t("camera_stale")}</span>
              </span>`
            : nothing
        }
        <span class="ov-camera-badge" aria-hidden="true">
          <ha-icon icon="mdi:video-outline"></ha-icon>
        </span>
      </button>
    `;
  }

  private readonly _onOpenFireAckConfirm = (): void => {
    this._fireAckError = null;
    this._fireConfirm.open("fire_ack", {
      open: '[data-action="fire-ack-cancel"]',
      returnPrimary: '[data-action="fire-ack-open"]',
      returnFallback: ".ov-head-btn",
    });
  };

  private readonly _onCancelFireAckConfirm = (): void => {
    this._fireConfirm.cancel();
  };

  private readonly _onConfirmFireAck = (): void => {
    void this._executeFireAck();
  };

  private async _executeFireAck(): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const fire = data?.found ? data.fire_shutdown : null;
    if (!hass || this._fireAckBusy || !fire?.active || !fire.can_acknowledge) return;
    const lang = this._lang();
    const statusLabels = resolveCardLabels(STATUS_CARD_I18N, lang);
    const seq = ++this._fireAckSeq;
    this._fireAckBusy = true;
    this._fireAckError = null;
    try {
      await acknowledgeFireShutdown(hass, {
        entryId: _trimmedNonEmpty(data?.entry_id),
        growbox: this._config.growbox ?? _trimmedNonEmpty(data?.growbox),
        entityId: this._config.entity,
        allowUnavailable: fire.requires_unavailable_confirm === true,
        lang,
      });
      if (seq !== this._fireAckSeq || !this.isConnected) return;
      this._fireConfirm.close(false);
      showToast(statusLabels.fire_banner_ack_done_toast, { host: this, kind: "success", lang });
      void this._widget.refresh();
    } catch (err) {
      if (seq !== this._fireAckSeq || !this.isConnected) return;
      const msg = extractHaErrorMessage(err, statusLabels.fire_banner_ack_error, lang);
      this._fireAckError = `${statusLabels.fire_banner_ack_error} ${msg}`;
      showToast(this._fireAckError, { host: this, kind: "error", lang });
    } finally {
      if (seq === this._fireAckSeq) {
        this._fireAckBusy = false;
      }
    }
  }

  protected override render(): TemplateResult {
    const data = this._widget.data;
    if (this._widget.loading && !data) {
      return this._renderSkeleton();
    }

    if (this._widget.error && !data) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardErrorBox({
            message: `${this._t("load_error")} ${this._widget.error}`,
            retryLabel: this._t("retry"),
            onRetry: this._handleRetry,
            retryAction: "retry",
          })}
        </ha-card>
      `;
    }

    if (
      !data?.found ||
      !data.status ||
      !data.metrics?.temp ||
      !data.metrics.rh ||
      !data.metrics.vpd
    ) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({
            icon: "mdi:greenhouse",
            message: _trimmedNonEmpty(data?.empty_message) ?? this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const lang = this._lang();
    const statusLabels = resolveCardLabels(STATUS_CARD_I18N, lang);
    const pres = resolveStatusPresentation(data.status.state);
    const alerts = _normalizeAlerts(data.alerts);
    const effectiveTone = escalateStatusTone(pres.tone, alerts);
    const prio = formatPriorityBadge(data.status.priority);
    const statusTitle =
      _trimmedNonEmpty(data.status.label) ?? _trimmedNonEmpty(data.status.state) ?? "";

    const subtitle = resolveStatusSubtitle({
      state: data.status.state,
      title: statusTitle,
      reason: data.status.reason,
      advisorRecommendation: data.status.advisor_recommendation,
      manualOverrideNames: data.status.manual_override_names,
      labels: statusLabels,
    });

    const timers = resolveOverviewTimers(data.status.timers, this._serverNowMs(), statusLabels);
    const excludedCount = _safeNonNegInt(data.status.excluded_actuators_count);
    const excludedNames = Array.isArray(data.status.excluded_actuator_names)
      ? data.status.excluded_actuator_names.filter(
          (name): name is string => typeof name === "string",
        )
      : [];
    const conflictChip = resolveClimateConflictChip(data.status.climate_conflict, statusLabels);
    const limitedChip = resolveLimitedSettingsChip(data.status.limited_actuators, statusLabels);
    const actionHintChip = resolveActionHintChip(data.status.action_hints, statusLabels);
    const phase = _trimmedNonEmpty(data.phase) ?? "";
    const phaseColor = phaseAccentColor(phase);
    const growboxName = _trimmedNonEmpty(data.growbox) ?? "";
    const phaseLabel = _trimmedNonEmpty(data.phase_label) ?? phase;
    const phaseDay = Math.max(1, _safeNonNegInt(data.phase_day, 1));
    const entryId = _trimmedNonEmpty(data.entry_id) ?? undefined;
    const statusEid = _trimmedNonEmpty(data.entities?.status);
    const mode = _normalizeOperatingMode(data.operating_mode);
    const modeLabel = _trimmedNonEmpty(data.operating_mode_label) ?? mode;
    const headerAction = this._headerActionKind(data);
    const headerTitle =
      headerAction === "navigate"
        ? growboxName
          ? this._t("open_growbox", { growbox: growboxName })
          : this._t("open_details")
        : headerAction === "more-info"
          ? this._t("open_details")
          : undefined;
    const { prefix: statusPrefix, tail: statusTail } = splitTrailingWordForWrap(statusTitle);
    const settingsPath = sanitizeOverviewNavPath(data.settings_path);
    const headBadgeToneCls = iconBadgeToneClass(_headBadgeToneFor(effectiveTone));

    const fireBanner = data.fire_shutdown?.active === true ? data.fire_shutdown : null;
    const visibleAlerts = fireBanner
      ? alerts.filter((alert) => alert.kind !== "fire_shutdown")
      : alerts;

    const isAdmin = this._widget.hass?.user?.is_admin !== false;

    return html`
      <ha-card
        class="tone-${effectiveTone} state-tone-${pres.tone}"
        style="--ov-phase-color: ${phaseColor};"
        @keydown=${this._fireConfirm.handleKeydown}
      >
        <div class="kc-stack ov-stack">
          <div class="ov-head-block">
            <h2 class="ov-head-heading">
              <button
                type="button"
                class="ov-head-btn"
                data-action="open-growbox"
                ?disabled=${headerAction === "none"}
                title=${headerTitle ?? nothing}
                @click=${this._handleOpenGrowbox}
              >
                <span class="kc-icon-badge${headBadgeToneCls} ov-head-badge" aria-hidden="true">
                  <ha-icon class="ov-tent-icon" icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                </span>
                <span class="ov-head-main">
                  <span class="ov-head-title-wrap">
                    <span class="ov-title">${growboxName}</span>
                  </span>
                  <span class="ov-context-row">
                    <span class="kc-chip is-compact ov-phase-pill" data-phase=${phase} title=${phaseLabel || nothing}>
                      <span class="ov-phase-dot" aria-hidden="true"></span>
                      <span class="ov-phase-text">${phaseLabel}</span>
                      <span class="ov-phase-day kc-tabular"
                        >· ${this._t("day_short", { day: phaseDay })}</span
                      >
                    </span>
                    <span class="kc-chip is-compact ov-mode-pill mode-${mode}" data-mode=${mode}>
                      <ha-icon icon=${operatingModeIcon(mode)} aria-hidden="true"></ha-icon>
                      <span>${modeLabel}</span>
                    </span>
                    ${
                      data.run_type === "mother"
                        ? html`<span class="kc-chip is-compact ov-mother-pill" data-mother-badge="true">
                            <ha-icon icon="mdi:sprout" aria-hidden="true"></ha-icon>
                            <span>${this._t("mother_badge")}</span>
                          </span>`
                        : nothing
                    }
                  </span>
                </span>
                ${
                  headerAction !== "none"
                    ? html`<ha-icon
                        class="ov-chevron ${headerAction === "more-info" ? "is-more-info" : ""}"
                        icon=${headerAction === "navigate" ? "mdi:chevron-right" : "mdi:open-in-new"}
                        aria-hidden="true"
                      ></ha-icon>`
                    : nothing
                }
              </button>
            </h2>
          </div>

          ${
            fireBanner
              ? renderFireShutdownBanner({
                  fire: fireBanner,
                  hass: this._widget.hass,
                  lang,
                  labels: statusLabels,
                  confirmOpen: this._fireConfirm.is("fire_ack"),
                  busy: this._fireAckBusy,
                  error: this._fireAckError,
                  onOpenConfirm: this._onOpenFireAckConfirm,
                  onCancelConfirm: this._onCancelFireAckConfirm,
                  onConfirmAck: this._onConfirmFireAck,
                  onOpenEntity: (eid) => dispatchMoreInfo(this, eid),
                })
              : nothing
          }

          ${this._renderAlertStrip(visibleAlerts)}

          <div class="ov-status-row ${subtitle ? "" : "is-single-line"}">
            <button
              type="button"
              class="ov-status-btn"
              data-action="status-details"
              ?disabled=${!statusEid}
              title=${statusEid ? this._t("open_details") : nothing}
              @click=${() => dispatchMoreInfo(this, statusEid)}
            >
              <span class="ov-status-icon" aria-hidden="true">
                <ha-icon icon=${pres.icon}></ha-icon>
              </span>
              <span class="ov-status-text">
                <span class="ov-status-title-line">
                  <span class="ov-status-title"
                    >${statusPrefix}<span class="ov-title-tail"
                      >${statusTail}${
                        statusEid
                          ? html`<ha-icon
                              class="kc-drill-icon ov-drill-icon"
                              icon="mdi:open-in-new"
                              aria-hidden="true"
                            ></ha-icon>`
                          : nothing
                      }</span
                    ></span
                  >
                </span>
                ${subtitle ? html`<span class="ov-status-reason">${subtitle}</span>` : nothing}
              </span>
            </button>
            ${
              prio
                ? html`<kc-priority-badge
                    .priority=${prio}
                    .lang=${lang}
                    .fieldGuidePath=${this._resolveSafeFieldGuidePath(data)}
                    .entryId=${entryId}
                  ></kc-priority-badge>`
                : nothing
            }
          </div>

          ${renderStatusContextChips({
            variant: "overview",
            conflictChip,
            limitedChip,
            actionHintChip,
            timers,
            excludedCount,
            excludedNames,
            startupGraceActive: data.status.startup_grace_active === true,
            lang,
            labels: statusLabels,
            openDetailsTitle: this._t("open_details"),
            onOpenEntity: (entityId) => dispatchMoreInfo(this, entityId),
            onOpenLimitedSettings:
              isAdmin && settingsPath
                ? () => {
                    requestSettingsHandoff({
                      ...(entryId ? { scopeId: entryId } : {}),
                      openLimits: true,
                    });
                    navigateToLovelacePath(settingsPath);
                  }
                : undefined,
            actionHintNav:
              actionHintChip?.code === "prepare_heat_wave" && isAdmin && settingsPath
                ? {
                    title: statusLabels.open_settings,
                    onNavigate: () => {
                      requestSettingsHandoff({
                        ...(entryId ? { scopeId: entryId } : {}),
                        groupKey: "light_photoperiod",
                        rowKey: "lights_on_time",
                      });
                      navigateToLovelacePath(settingsPath);
                    },
                  }
                : undefined,
          })}

          <div class="kc-kpi-grid ov-kpi-grid">
            ${this._renderMetricTile("temp", data.metrics.temp, lang)}
            ${this._renderMetricTile("rh", data.metrics.rh, lang)}
            ${this._renderMetricTile("vpd", data.metrics.vpd, lang)}
          </div>

          ${this._renderMetaFooter(data, lang)}
          ${this._renderCameraPreview(data)}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-overview-card", KrautControlOverviewCard);

registerCustomCard(cardMeta("kraut-control-overview-card").card);
