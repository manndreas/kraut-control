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
import {
  acknowledgeFireShutdown,
  KC_FIRE_BANNER_STYLES,
  renderFireShutdownBanner,
} from "../../shared/fire_shutdown_banner.ts";
import {
  isPlainRecord,
  lookupOwnState,
  optText,
  ownAttrString,
  safeNonNegativeInt,
} from "../../shared/guards.ts";
import { requestRunHandoff, requestSettingsHandoff } from "../../shared/nav_handoff.ts";
import { phaseAccentColor } from "../../shared/phases.ts";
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
  HomeAssistant,
  OverviewAlertItem,
  OverviewAlertKind,
  OverviewAlertSeverity,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { cardMeta } from "../meta.ts";
import {
  dispatchMoreInfo,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveFieldGuidePath,
  sanitizeNavigationPath,
  tCard,
} from "../shared.ts";
import {
  type OverviewCardConfig,
  resolveOverviewAlertNavPath,
  resolveOverviewTimers,
  shouldPollCameraPreview,
} from "./helpers.ts";
import { renderOverviewMetaFooter, renderOverviewMetricTile } from "./render_metrics.ts";
import {
  isSafeOverviewMediaUrl,
  renderOverviewAlertStrip,
  renderOverviewCameraPreview,
  renderOverviewHeader,
  renderOverviewSkeleton,
  renderOverviewStatusRow,
  sanitizeOverviewSnapshotPath,
} from "./render_sections.ts";
import { OVERVIEW_CARD_STYLES } from "./styles.ts";

export { isSafeOverviewMediaUrl };

const _TIMER_TICK_MS = 30_000;

const _ALERT_SEVERITIES: ReadonlySet<OverviewAlertSeverity> = new Set(["error", "warning", "info"]);

const _OPERATING_MODE_CLASSES: ReadonlySet<string> = new Set([
  "autopilot",
  "manual",
  "advisor",
  "standby",
]);

/**
 * Validate and trim a Lovelace navigation path, returning `undefined` for unsafe or blank inputs.
 * Mirrors `navigateToLovelacePath` guards so unsafe paths fail closed before rendering buttons.
 */
export function sanitizeOverviewNavPath(raw: unknown): string | undefined {
  return sanitizeNavigationPath(raw) || undefined;
}

function _ownTrimmedString(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  return optText(rec[key]) ?? undefined;
}

function _normalizeOverviewConfig(raw: unknown): OverviewCardConfig {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const normalized: OverviewCardConfig = {};
  const type = _ownTrimmedString(raw, "type");
  if (type !== undefined) normalized.type = type;
  const growbox = _ownTrimmedString(raw, "growbox");
  if (growbox !== undefined) normalized.growbox = growbox;
  const entity = _ownTrimmedString(raw, "entity");
  if (entity !== undefined) normalized.entity = entity;
  const navigationPath = _ownTrimmedString(raw, "navigation_path");
  if (navigationPath !== undefined) normalized.navigation_path = navigationPath;
  if (Object.hasOwn(raw, "field_guide_path")) {
    const fg = raw.field_guide_path;
    if (fg === null) {
      normalized.field_guide_path = null;
    } else if (typeof fg === "string") {
      normalized.field_guide_path = fg.trim() || null;
    }
  }
  if (Object.hasOwn(raw, "show_camera") && typeof raw.show_camera === "boolean") {
    normalized.show_camera = raw.show_camera;
  }
  const language = _ownTrimmedString(raw, "language");
  if (language !== undefined) normalized.language = language;
  return normalized;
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

function _normalizeOperatingMode(raw: unknown): string {
  if (typeof raw !== "string") return "standby";
  const normalized = raw.trim().toLowerCase();
  return _OPERATING_MODE_CLASSES.has(normalized) ? normalized : "standby";
}

function _normalizeAlerts(rawAlerts: unknown): OverviewAlertItem[] {
  if (!Array.isArray(rawAlerts) || rawAlerts.length === 0) return [];
  const out: OverviewAlertItem[] = [];
  for (const raw of rawAlerts) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<OverviewAlertItem>;
    const kind = optText(item.kind) as OverviewAlertKind | null;
    const title = optText(item.title);
    if (!kind || !title) continue;
    const severity: OverviewAlertSeverity =
      typeof item.severity === "string" &&
      _ALERT_SEVERITIES.has(item.severity as OverviewAlertSeverity)
        ? (item.severity as OverviewAlertSeverity)
        : resolveAlertMeta(kind).severity;
    const detail = optText(item.detail) ?? "";
    const entityId = optText(item.entity_id);
    const navPath = optText(item.navigation_path);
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
      getProtectedPath: () => sanitizeOverviewSnapshotPath(this._widget.data?.last_snapshot_url),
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
    const nextCamEid = payload.found ? optText(payload.camera_entity_id) : null;
    const isDarkGuarded = _isDarkGuarded(payload);
    const camChanged = nextCamEid !== this._lastCameraEntityId;
    this._lastCameraEntityId = nextCamEid;
    // Track configured camera_entity_id separately from _camLoadedEntityId so a failing
    // initial load does not reset _camErrorUrl on every 30s push and cause 110px CLS flicker.
    if (camChanged || isDarkGuarded) {
      this._resetLiveCameraState(camChanged);
    }
    if (isDarkGuarded) {
      const snapUrl = sanitizeOverviewSnapshotPath(payload.last_snapshot_url);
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

  private readonly _t = (
    key: OverviewCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(OVERVIEW_CARD_I18N, this._lang(), key, params);

  private readonly _onOpenMoreInfo = (entityId: string | null | undefined): void => {
    dispatchMoreInfo(this, entityId);
  };

  private _activeCameraEntityId(): string | null {
    if (this._config.show_camera === false || !this._widget.data?.found) return null;
    return optText(this._widget.data.camera_entity_id);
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
    const snapPath = sanitizeOverviewSnapshotPath(payload.last_snapshot_url);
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
    const camSt = lookupOwnState(this._widget.hass?.states, camEid);
    return `${camEid}:${camSt?.state ?? ""}:${ownAttrString(camSt?.attributes, "entity_picture")}`;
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
      const eid = optText(rawEid);
      if (eid) {
        parts.push(`${eid}:${lookupOwnState(states, eid)?.state ?? ""}`);
      }
    }
    const statusEid = optText(e?.status);
    if (statusEid) {
      const attrs = lookupOwnState(states, statusEid)?.attributes;
      if (attrs) {
        parts.push(
          `st:${ownAttrString(attrs, "status_reason")}:${ownAttrString(attrs, "active_priority")}:${ownAttrString(attrs, "climate_conflict")}:${ownAttrString(attrs, "excluded_actuators_count")}:${ownAttrString(attrs, "maintenance_pause_active")}:${ownAttrString(attrs, "manual_override_active")}:${ownAttrString(attrs, "inspection_light_active")}:${_ownAttrArrayLength(attrs, "limited_actuators")}:${_ownAttrArrayLength(attrs, "action_hints")}`,
        );
      }
    }
    const lightEid = optText(data.light?.entity_id);
    if (lightEid) {
      const brightness = ownAttrString(lookupOwnState(states, lightEid)?.attributes, "brightness");
      if (brightness) {
        parts.push(`ltb:${brightness}`);
      }
    }
    if (Array.isArray(data.alerts)) {
      for (const alert of data.alerts) {
        const eid = optText(alert?.entity_id);
        if (eid) {
          parts.push(`a:${eid}:${lookupOwnState(states, eid)?.state ?? ""}`);
        }
      }
    }
    if (Array.isArray(data.status?.timers)) {
      for (const timer of data.status.timers) {
        const eid = optText(timer?.entity_id);
        if (eid) {
          parts.push(`t:${eid}:${lookupOwnState(states, eid)?.state ?? ""}`);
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

  private readonly _handleOpenGrowbox = (): void => {
    const target = this._navigationPath();
    if (target) {
      navigateToLovelacePath(target);
      return;
    }
    dispatchMoreInfo(this, optText(this._widget.data?.entities?.status));
  };

  private readonly _handleAlertClick = (alert: OverviewAlertItem): void => {
    const navPath = resolveOverviewAlertNavPath(alert, this._config.navigation_path);
    if (navPath) {
      if (alert.kind === "carbon_filter_replace") {
        const entryId = optText(this._widget.data?.entry_id);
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
  };

  private readonly _toggleAlertsExpanded = (): void => {
    this._alertsExpanded = !this._alertsExpanded;
  };

  private _headerActionKind(data: GrowboxOverviewPayload): "navigate" | "more-info" | "none" {
    if (this._navigationPath()) return "navigate";
    if (optText(data.entities?.status)) return "more-info";
    return "none";
  }

  private readonly _onDarkSnapshotError = (snapshotPath: string): void => {
    if (this._darkSnapRetriedPath === snapshotPath) {
      // Retry also failed (e.g. deleted file or broken signed URL) -> fall back to placeholder.
      this._darkSnapFailedPath = snapshotPath;
      return;
    }
    this._darkSnapRetriedPath = snapshotPath;
    this._media.onImageError(snapshotPath);
  };

  private readonly _onLiveCameraLoad = (
    failedCurrent: boolean,
    activeUrl: string,
    camEid: string,
  ): void => {
    // Only clear stale state when the live target URL itself loaded (not the cached fallback).
    if (!failedCurrent) {
      this._camLoadedUrl = activeUrl;
      this._camLoadedEntityId = camEid;
      this._camStale = false;
    }
  };

  private readonly _onLiveCameraError = (
    failedCurrent: boolean,
    url: string | null,
    fallbackUrl: string | null,
  ): void => {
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
  };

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
        entryId: optText(data?.entry_id),
        growbox: this._config.growbox ?? optText(data?.growbox),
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
      return renderOverviewSkeleton(this._config.show_camera !== false, this._t("loading"));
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
            message: optText(data?.empty_message) ?? this._t("not_found"),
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
    const statusTitle = optText(data.status.label) ?? optText(data.status.state) ?? "";

    const subtitle = resolveStatusSubtitle({
      state: data.status.state,
      title: statusTitle,
      reason: data.status.reason,
      advisorRecommendation: data.status.advisor_recommendation,
      manualOverrideNames: data.status.manual_override_names,
      labels: statusLabels,
    });

    const timers = resolveOverviewTimers(data.status.timers, this._serverNowMs(), statusLabels);
    const excludedCount = safeNonNegativeInt(data.status.excluded_actuators_count);
    const excludedNames = Array.isArray(data.status.excluded_actuator_names)
      ? data.status.excluded_actuator_names.filter(
          (name): name is string => typeof name === "string",
        )
      : [];
    const conflictChip = resolveClimateConflictChip(data.status.climate_conflict, statusLabels);
    const limitedChip = resolveLimitedSettingsChip(data.status.limited_actuators, statusLabels);
    const actionHintChip = resolveActionHintChip(data.status.action_hints, statusLabels);
    const phase = optText(data.phase) ?? "";
    const phaseColor = phaseAccentColor(phase);
    const growboxName = optText(data.growbox) ?? "";
    const phaseLabel = optText(data.phase_label) ?? phase;
    const phaseDay = Math.max(1, safeNonNegativeInt(data.phase_day));
    const entryId = optText(data.entry_id) ?? undefined;
    const statusEid = optText(data.entities?.status);
    const mode = _normalizeOperatingMode(data.operating_mode);
    const modeLabel = optText(data.operating_mode_label) ?? mode;
    const headerAction = this._headerActionKind(data);
    const headerTitle =
      headerAction === "navigate"
        ? growboxName
          ? this._t("open_growbox", { growbox: growboxName })
          : this._t("open_details")
        : headerAction === "more-info"
          ? this._t("open_details")
          : undefined;
    const settingsPath = sanitizeOverviewNavPath(data.settings_path);
    const navPath = this._navigationPath();

    const fireBanner = data.fire_shutdown?.active === true ? data.fire_shutdown : null;
    const visibleAlerts = fireBanner
      ? alerts.filter((alert) => alert.kind !== "fire_shutdown")
      : alerts;

    const isAdmin = this._widget.hass?.user?.is_admin !== false;
    const camEid = this._activeCameraEntityId();

    return html`
      <ha-card
        class="tone-${effectiveTone} state-tone-${pres.tone}"
        style="--ov-phase-color: ${phaseColor};"
        @keydown=${this._fireConfirm.handleKeydown}
      >
        <div class="kc-stack ov-stack">
          ${renderOverviewHeader({
            growboxName,
            phase,
            phaseLabel,
            phaseDay,
            mode,
            modeLabel,
            isMother: data.run_type === "mother",
            effectiveTone,
            headerAction,
            headerTitle,
            t: this._t,
            onOpenGrowbox: this._handleOpenGrowbox,
          })}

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
                  onOpenEntity: this._onOpenMoreInfo,
                })
              : nothing
          }

          ${renderOverviewAlertStrip({
            alerts: visibleAlerts,
            alertsExpanded: this._alertsExpanded,
            configNavPath: this._config.navigation_path,
            navigationPath: navPath,
            statusEntityId: statusEid,
            growboxName: growboxName || null,
            t: this._t,
            onAlertClick: this._handleAlertClick,
            onToggleExpanded: this._toggleAlertsExpanded,
          })}

          ${renderOverviewStatusRow({
            statusTitle,
            subtitle,
            statusIcon: pres.icon,
            statusEid,
            prio,
            lang,
            fieldGuidePath: this._resolveSafeFieldGuidePath(data),
            entryId,
            t: this._t,
            onOpenMoreInfo: this._onOpenMoreInfo,
          })}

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
            onOpenEntity: this._onOpenMoreInfo,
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
            ${renderOverviewMetricTile({
              metric: "temp",
              item: data.metrics.temp,
              lang,
              t: this._t,
              onOpenMoreInfo: this._onOpenMoreInfo,
            })}
            ${renderOverviewMetricTile({
              metric: "rh",
              item: data.metrics.rh,
              lang,
              t: this._t,
              onOpenMoreInfo: this._onOpenMoreInfo,
            })}
            ${renderOverviewMetricTile({
              metric: "vpd",
              item: data.metrics.vpd,
              lang,
              t: this._t,
              onOpenMoreInfo: this._onOpenMoreInfo,
            })}
          </div>

          ${renderOverviewMetaFooter({
            data,
            lang,
            t: this._t,
            onOpenMoreInfo: this._onOpenMoreInfo,
          })}
          ${
            camEid
              ? renderOverviewCameraPreview({
                  data,
                  camEid,
                  isDarkGuarded: _isDarkGuarded(data),
                  hass: this._widget.hass,
                  navigationPath: navPath,
                  mediaUrls: this._mediaUrls,
                  darkSnapFailedPath: this._darkSnapFailedPath,
                  hasMediaFailed: (path) => this._media.hasFailed(path),
                  camTick: this._camTick,
                  camLoadedEntityId: this._camLoadedEntityId,
                  camLoadedUrl: this._camLoadedUrl,
                  camErrorUrl: this._camErrorUrl,
                  camStale: this._camStale,
                  t: this._t,
                  onDarkSnapshotError: this._onDarkSnapshotError,
                  onLiveCameraLoad: this._onLiveCameraLoad,
                  onLiveCameraError: this._onLiveCameraError,
                  onOpenMoreInfo: this._onOpenMoreInfo,
                })
              : nothing
          }
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-overview-card", KrautControlOverviewCard);

registerCustomCard(cardMeta("kraut-control-overview-card").card);
