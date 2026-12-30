/**
 * Dedicated KrautControl Camera Card (`custom:kraut-control-camera-card`).
 *
 * Orchestrates live/periodic camera polling, flowering dark-period protection
 * (Invariant #4), snapshot capture with cooldown, multi-camera tabs, Today vs.
 * Earlier compare toggle, recent 6-photo strip, and shared top-layer `<dialog>`
 * lightbox, delegating stage/strip rendering to `render_stage.ts` and `render_strip.ts`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { KC_MEDIA_LIGHTBOX_STYLES } from "../../components/media_lightbox.ts";
import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { MediaLightboxController } from "../../controllers/media_lightbox.ts";
import { MediaLoaderController } from "../../controllers/media_loader.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { CAMERA_CARD_I18N, type CameraCardI18nKey } from "../../generated/i18n/camera_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatDashSep, isGermanLang } from "../../shared/format.ts";
import {
  rememberActiveGrowbox,
  requestFieldGuideDeepLink,
  requestJournalHandoff,
} from "../../shared/nav_handoff.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_SEGMENTED_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
  CameraCaptureBlockReason,
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  HassEntityState,
  HomeAssistant,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader, renderLiveRegion } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  focusAfterUpdate,
  focusFirstAvailable,
  handleRovingTabKeydown,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveFieldGuidePath,
  tCard,
} from "../shared.ts";
import {
  type CameraCardConfig,
  type CameraLightboxState,
  canLiveViewNow,
  formatJournalTimestamp,
  formatSnapshotClimate,
  isCameraAvailable,
  resolveActiveCamera,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
} from "./helpers.ts";
import {
  isNativeCameraStreamSupported,
  renderCameraCompareStage,
  renderCameraLiveStage,
} from "./render_stage.ts";
import { renderCameraLightbox, renderCameraRecentStrip } from "./render_strip.ts";
import { CAMERA_CARD_STYLES } from "./styles.ts";

const _LIVE_POLL_MS = 15_000;
const _COOLDOWN_TICK_MS = 1_000;
const _DEFAULT_MAX_SNAPSHOTS = 500;
const _DEFAULT_COMPARE_DAYS_APART = 7;

// Match ASCII HA `camera.<object_id>` without `/u` so non-ASCII case folds cannot pass.
const _CAMERA_ENTITY_RE = /^camera\.[a-z0-9_]+$/i;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

interface EffectiveBlockState {
  readonly rawForGuard: CameraCaptureBlockReason | null | undefined;
  readonly normalized: string;
  readonly isFlowering: boolean;
}

interface CompareLightboxEntry {
  readonly side: "earlier" | "latest";
  readonly snap: CameraCardSnapshotItem;
  readonly caption: string;
  readonly path: string;
}

function _isObject(raw: unknown): boolean {
  return Boolean(raw) && typeof raw === "object" && !Array.isArray(raw);
}

function _trimmedStr(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function _rawMediaPath(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw : null;
}

function _normalizePositiveInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 1 ? rounded : null;
}

function _normalizeNonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function _hasUnsafeNavChars(value: string): boolean {
  if (/\s/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0/DEL/C1 control chars and backslashes (`/\` protocol-relative open redirect).
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return true;
    }
  }
  return false;
}

/**
 * Validate and trim an in-app Lovelace path, returning `""` for unsafe or blank inputs.
 * Mirrors `navigateToLovelacePath` guards so unsafe paths fail closed before rendering buttons
 * or queueing `sessionStorage` deep-link handoffs.
 */
function _sanitizeNavPath(raw: unknown): string {
  const trimmed = _trimmedStr(raw);
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavChars(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

function _normalizeCameraConfig(raw: unknown): CameraCardConfig {
  if (!_isObject(raw)) {
    return {};
  }
  const rec = raw as Readonly<Record<string, unknown>>;
  const next: CameraCardConfig = {};
  if (Object.hasOwn(rec, "type")) {
    const type = _trimmedStr(rec.type);
    if (type) next.type = type;
  }
  if (Object.hasOwn(rec, "growbox")) {
    const growbox = _trimmedStr(rec.growbox);
    if (growbox) next.growbox = growbox;
  }
  if (Object.hasOwn(rec, "entity")) {
    const entity = _trimmedStr(rec.entity);
    if (entity) next.entity = entity;
  }
  if (Object.hasOwn(rec, "language")) {
    const language = _trimmedStr(rec.language);
    if (language) next.language = language;
  }
  if (Object.hasOwn(rec, "show_header") && typeof rec.show_header === "boolean") {
    next.show_header = rec.show_header;
  }
  if (Object.hasOwn(rec, "journal_path") && rec.journal_path !== undefined) {
    next.journal_path = typeof rec.journal_path === "string" ? rec.journal_path.trim() : null;
  }
  if (Object.hasOwn(rec, "field_guide_path") && rec.field_guide_path !== undefined) {
    next.field_guide_path =
      typeof rec.field_guide_path === "string" ? rec.field_guide_path.trim() : null;
  }
  return next;
}

function _lookupEntityState(
  states: HomeAssistant["states"] | null | undefined,
  entityId: string,
): HassEntityState | undefined {
  if (!states || typeof states !== "object") return undefined;
  // Own-property lookups prevent prototype keys (e.g. "toString", "constructor") from resolving.
  if (Object.hasOwn(states, entityId)) {
    const direct = states[entityId];
    if (direct != null) return direct;
  }
  const normalized = entityId.trim().toLowerCase();
  if (normalized !== entityId && Object.hasOwn(states, normalized)) {
    return states[normalized];
  }
  return undefined;
}

function _ownAttr(
  attrs: Readonly<Record<string, unknown>> | null | undefined,
  key: string,
): unknown {
  return attrs && typeof attrs === "object" && Object.hasOwn(attrs, key) ? attrs[key] : undefined;
}

function _collectSnapshots(
  snapshots: readonly CameraCardSnapshotItem[] | null | undefined,
): CameraCardSnapshotItem[] {
  if (!Array.isArray(snapshots)) return [];
  const items: CameraCardSnapshotItem[] = [];
  for (let i = 0; i < snapshots.length; i += 1) {
    const snap = snapshots[i];
    if (_isObject(snap)) {
      items.push(snap);
    }
  }
  return items;
}

function _collectCameras(
  cameras: readonly CameraCardCameraItem[] | null | undefined,
): CameraCardCameraItem[] {
  if (!Array.isArray(cameras)) return [];
  const items: CameraCardCameraItem[] = [];
  for (let i = 0; i < cameras.length; i += 1) {
    const cam = cameras[i];
    if (_isObject(cam) && _trimmedStr(cam.entity_id)) {
      items.push(cam);
    }
  }
  return items;
}

function _resolveTimelapseUrl(cam: CameraCardCameraItem): string | null {
  return _rawMediaPath(cam.timelapse_url) ?? _rawMediaPath(cam.timelapse_generate_url);
}

/**
 * Resolve effective dark-period protection aligned strictly with `render_stage.ts` & `helpers.ts`.
 *
 * Invariant #4: fails closed on unknown/non-string block reasons and whenever
 * `dark_period_light_leak_guard && is_lights_on === false`, preventing live opt-in,
 * proxy polling, snapshot capture, or native fullscreen `more-info` streams.
 */
function _resolveEffectiveBlockReason(
  data: Pick<
    CameraOverviewPayload,
    "capture_block_reason" | "dark_period_light_leak_guard" | "is_lights_on"
  >,
): EffectiveBlockState {
  const raw = data.capture_block_reason;
  const guardActive = data.dark_period_light_leak_guard === true;
  const floweringDarkActive = guardActive && data.is_lights_on === false;

  if (raw != null && typeof raw !== "string") {
    return {
      rawForGuard: raw,
      normalized: floweringDarkActive ? "dark_period_flowering" : "",
      isFlowering: guardActive,
    };
  }

  const trimmed = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!trimmed) {
    return floweringDarkActive
      ? {
          rawForGuard: "dark_period_flowering",
          normalized: "dark_period_flowering",
          isFlowering: true,
        }
      : { rawForGuard: null, normalized: "", isFlowering: false };
  }

  // Invariant #4: never permit dark-period opt-in while the flowering light-leak guard is active.
  if (trimmed === "dark_period_flowering" || (guardActive && trimmed === "dark_period")) {
    return {
      rawForGuard: "dark_period_flowering",
      normalized: "dark_period_flowering",
      isFlowering: true,
    };
  }

  return {
    rawForGuard: trimmed as CameraCaptureBlockReason,
    normalized: trimmed,
    isFlowering: guardActive,
  };
}

function _isPageHidden(): boolean {
  return Boolean(document.hidden) || document.visibilityState === "hidden";
}

export class KrautControlCameraCard extends KrautWidgetCard<
  CameraCardConfig,
  CameraOverviewPayload
> {
  protected static override _meta = cardMeta("kraut-control-camera-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_ALERT_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_SEGMENTED_STYLES,
    KC_MEDIA_LIGHTBOX_STYLES,
    CAMERA_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _selectedCameraId: { state: true },
    _allowDarkLiveOptIn: { state: true },
    _compareMode: { state: true },
    _camTick: { state: true },
    _camLoadedUrl: { state: true },
    _camLoadedEntityId: { state: true },
    _camErrorUrl: { state: true },
    _camStale: { state: true },
    _nativeStreamFailed: { state: true },
    _pageHidden: { state: true },
    _capturing: { state: true },
    _cooldownSec: { state: true },
    _updatingStar: { state: true },
    _toast: { state: true },
    _mediaUrls: { state: true },
    _lightboxError: { state: true },
  };

  declare private _selectedCameraId: string | null;
  declare private _allowDarkLiveOptIn: boolean;
  declare private _compareMode: boolean;
  declare private _camTick: number;
  declare private _camLoadedUrl: string | null;
  declare private _camLoadedEntityId: string | null;
  declare private _camErrorUrl: string | null;
  declare private _camStale: boolean;
  declare private _nativeStreamFailed: boolean;
  declare private _pageHidden: boolean;
  declare private _capturing: boolean;
  declare private _cooldownSec: number;
  declare private _updatingStar: boolean;
  declare private _toast: { kind: "ok" | "error"; text: string; showJournalLink?: boolean } | null;
  declare private _mediaUrls: Record<string, string>;
  declare private _lightboxError: string | null;

  private readonly _media: MediaLoaderController;
  private readonly _lightbox: MediaLightboxController<CameraLightboxState>;
  private readonly _pollInterval = new IntervalController(this);
  private readonly _cooldownInterval = new IntervalController(this);
  private _cooldownUntilMs = 0;
  private _lastCameraEntityId: string | null = null;
  private _lastCamWatchKey = "";
  private _actionGen = 0;
  private _visibilityAttached = false;
  private _restoreFocusAfterRetry = false;

  private readonly _onVisibilityChange = (): void => {
    const wasHidden = this._pageHidden;
    this._pageHidden = _isPageHidden();
    if (wasHidden && !this._pageHidden && this.isConnected) {
      this._camTick += 1;
      this._syncCooldownTimer();
    }
    this._syncPollTimer();
  };

  private readonly _handleRetry = (): void => {
    this._restoreFocusAfterRetry = true;
    this._widget.retry();
  };

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_camera_overview",
      fallbackType: "kraut_control/camera_overview",
      initialConfig: {},
    });
    this._selectedCameraId = null;
    this._allowDarkLiveOptIn = false;
    this._compareMode = false;
    this._camTick = 0;
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camErrorUrl = null;
    this._camStale = false;
    this._nativeStreamFailed = false;
    this._pageHidden = _isPageHidden();
    this._capturing = false;
    this._cooldownSec = 0;
    this._updatingStar = false;
    this._toast = null;
    this._mediaUrls = {};
    this._lightboxError = null;

    this._lightbox = new MediaLightboxController<CameraLightboxState>(this, {
      dialogSelector: ".cam-lightbox",
      returnFallbackSelector:
        '[data-action="open-compare-lightbox"]:not([disabled]), [data-strip-index="0"], [data-action="capture-snapshot"]:not([disabled]), [data-action="open-more-info"]:not([disabled])',
      canStep: (lb) => lb.kind === "snapshot",
      onStep: (delta) => this._stepLightbox(delta),
      onClose: () => {
        this._lightboxError = null;
      },
    });

    this._media = new MediaLoaderController(this, {
      getHass: () => this._widget.hass,
      getProtectedPath: () => this._lightbox.media?.path ?? null,
      getMediaUrls: () => this._mediaUrls,
      setMediaUrls: (urls) => {
        this._mediaUrls = urls;
      },
    });
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): CameraCardConfig {
    return _normalizeCameraConfig(rawInput as CameraCardConfig);
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: CameraOverviewPayload): void {
    if (payload.found) {
      rememberActiveGrowbox(payload.entry_id, payload.growbox);
    }
    const block = payload.found ? _resolveEffectiveBlockReason(payload) : null;
    // Reset non-flowering dark live opt-in whenever lighting resumes, flowering guard engages,
    // or an unrecognized block reason arrives (Invariant #4).
    if (block?.normalized !== "dark_period") {
      this._allowDarkLiveOptIn = false;
    }
    const activeCam = payload.found
      ? resolveActiveCamera(_collectCameras(payload.cameras), this._selectedCameraId)
      : null;
    if (activeCam) {
      this._selectedCameraId = activeCam.entity_id;
      if (!_isObject(activeCam.compare_snapshot) && this._compareMode) {
        this._compareMode = false;
      }
      // Track camera identity separately from _camLoadedEntityId so persistent camera errors
      // are not cleared on every 30 s coordinator push.
      if (activeCam.entity_id !== this._lastCameraEntityId) {
        this._lastCameraEntityId = activeCam.entity_id;
        this._resetLiveFrameState();
      }
      this._hydrateCameraMedia(activeCam);
    } else {
      this._compareMode = false;
      this._lastCameraEntityId = null;
      this._resetLiveFrameState();
    }
    this._syncLightbox(activeCam, payload);
    this._lastCamWatchKey = this._computeCameraWatchKey();
    this._syncPollTimer();
  }

  protected override _onSubscribedHass(): void {
    this._handleLocalCameraWatch();
  }

  protected override _onFallbackHass(): boolean {
    // Re-render locally on camera token/availability changes without spamming backend callWS;
    // return false so WidgetDataController still checks status/lights/phase watch keys.
    this._handleLocalCameraWatch();
    return false;
  }

  private _resetLiveFrameState(): void {
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camErrorUrl = null;
    this._camStale = false;
    this._nativeStreamFailed = false;
  }

  protected override _configResetAction(
    prevConfig: CameraCardConfig,
    nextConfig: CameraCardConfig,
  ): ConfigResetAction {
    if (nextConfig.growbox !== prevConfig.growbox || nextConfig.entity !== prevConfig.entity) {
      return "clear";
    }
    return nextConfig.language !== prevConfig.language ? "refetch" : "none";
  }

  protected override _onConfigChanged(
    prevConfig: CameraCardConfig,
    nextConfig: CameraCardConfig,
  ): void {
    const targetChanged =
      nextConfig.growbox !== prevConfig.growbox || nextConfig.entity !== prevConfig.entity;
    const langChanged = nextConfig.language !== prevConfig.language;
    if (targetChanged) {
      this._actionGen += 1;
      this._selectedCameraId = null;
      this._allowDarkLiveOptIn = false;
      this._compareMode = false;
      this._lastCameraEntityId = null;
      this._resetLiveFrameState();
      this._capturing = false;
      this._updatingStar = false;
      this._restoreFocusAfterRetry = false;
      this._lightbox.reset();
      this._lightboxError = null;
      this._toast = null;
      this._cooldownUntilMs = 0;
      this._cooldownSec = 0;
      this._cooldownInterval.stop();
      this._media.teardown();
    }
    if (targetChanged || langChanged) {
      this._lastCamWatchKey = "";
    }
    this._syncPollTimer();
  }

  protected override _onHassChanged(
    prevHass: HomeAssistant | null | undefined,
    nextHass: HomeAssistant | null | undefined,
  ): void {
    if (!nextHass) {
      this._actionGen += 1;
      this._capturing = false;
      this._updatingStar = false;
      this._pollInterval.stop();
      this._media.teardown();
      this._lastCamWatchKey = "";
    } else if (!prevHass && this.isConnected && this._widget.data) {
      this._hydrateActiveMedia();
      this._syncPollTimer();
    }
  }

  override getCardSize(): number {
    const data = this._widget.data;
    if (!data) return super.getCardSize();
    const activeCam = this._activeCamera();
    if (!activeCam) return 2;
    return _collectSnapshots(activeCam.recent_snapshots).length > 0 ? 6 : 5;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._pageHidden = _isPageHidden();
    if (!this._visibilityAttached) {
      document.addEventListener("visibilitychange", this._onVisibilityChange);
      this._visibilityAttached = true;
    }
    this._syncPollTimer();
    this._syncCooldownTimer();
    this._hydrateActiveMedia();
  }

  private _hydrateActiveMedia(): void {
    const activeCam = this._activeCamera();
    if (activeCam) {
      this._hydrateCameraMedia(activeCam);
    }
    const lbPath = _rawMediaPath(this._lightbox.media?.path);
    if (lbPath) {
      this._media.enqueue(lbPath, { priority: true });
    }
  }

  protected override updated(): void {
    if (this._restoreFocusAfterRetry && !this._widget.loading && !this._widget.isInFlight) {
      this._restoreFocusAfterRetry = false;
      if (!this.shadowRoot?.activeElement) {
        const selectors = this._widget.error
          ? [".kc-retry-btn"]
          : [
              '[data-action="capture-snapshot"]:not([disabled])',
              '[data-action="toggle-compare"]:not([disabled])',
              '[data-action="play-timelapse"]:not([disabled])',
              '[data-action="open-journal"]:not([disabled])',
              '[data-action="open-more-info"]:not([disabled])',
            ];
        for (const sel of selectors) {
          const btn = this.shadowRoot?.querySelector<HTMLButtonElement>(sel);
          if (btn) {
            btn.focus();
            break;
          }
        }
      }
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._actionGen += 1;
    this._capturing = false;
    this._updatingStar = false;
    this._restoreFocusAfterRetry = false;
    this._lastCamWatchKey = "";
    if (this._visibilityAttached) {
      document.removeEventListener("visibilitychange", this._onVisibilityChange);
      this._visibilityAttached = false;
    }
  }

  private _t = (
    key: CameraCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(CAMERA_CARD_I18N, this._lang(), key, params);

  private _activeCamera(): CameraCardCameraItem | null {
    const data = this._widget.data;
    if (!data?.found) return null;
    return resolveActiveCamera(_collectCameras(data.cameras), this._selectedCameraId);
  }

  private _computeCameraWatchKey(): string {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const activeCam = this._activeCamera();
    if (!hass?.states || !data?.found || !activeCam) return "";
    const parts: string[] = [];
    for (const cam of _collectCameras(data.cameras)) {
      const st = _lookupEntityState(hass.states, cam.entity_id);
      const stateText = typeof st?.state === "string" ? st.state : "";
      const rawPic =
        cam.entity_id === activeCam.entity_id ? _ownAttr(st?.attributes, "entity_picture") : null;
      const pic = typeof rawPic === "string" ? rawPic : "";
      parts.push(`${cam.entity_id}:${stateText}:${pic}`);
    }
    return parts.join("|");
  }

  private _handleLocalCameraWatch(): void {
    const camWatchKey = this._computeCameraWatchKey();
    if (camWatchKey !== this._lastCamWatchKey) {
      this._lastCamWatchKey = camWatchKey;
      this._syncPollTimer();
      this.requestUpdate();
    }
  }

  private _computeWatchKey(): string {
    const hass = this._widget.hass;
    const data = this._widget.data;
    if (!hass?.states || !data?.found) return this._lang();
    const parts = [this._lang()];
    const statusId = _trimmedStr(data.status_entity_id);
    if (statusId) {
      const st = _lookupEntityState(hass.states, statusId);
      const stateText = typeof st?.state === "string" ? st.state : "";
      parts.push(
        stateText,
        String(_ownAttr(st?.attributes, "is_lights_on") ?? ""),
        String(_ownAttr(st?.attributes, "operating_mode") ?? ""),
      );
    }
    const phaseId = _trimmedStr(data.phase_entity_id);
    if (phaseId) {
      const st = _lookupEntityState(hass.states, phaseId);
      parts.push(typeof st?.state === "string" ? st.state : "");
    }
    return parts.join("|");
  }

  private _useNativeCameraStream(cam: CameraCardCameraItem | null): boolean {
    const data = this._widget.data;
    if (!data?.found || !cam || this._nativeStreamFailed) return false;
    if (data.camera_view !== "live") return false;
    if (!_CAMERA_ENTITY_RE.test(cam.entity_id.trim())) return false;
    return isNativeCameraStreamSupported();
  }

  private _syncPollTimer(): void {
    const data = this._widget.data;
    const cam = this._activeCamera();
    const block = data?.found ? _resolveEffectiveBlockReason(data) : null;
    const canLive =
      block !== null &&
      cam !== null &&
      isCameraAvailable(cam, this._widget.hass) &&
      canLiveViewNow(block.rawForGuard, this._allowDarkLiveOptIn) &&
      !this._compareMode;
    const useNative = this._useNativeCameraStream(cam);
    if (
      this._widget.hass &&
      this.isConnected &&
      shouldPollCameraCard(cam?.entity_id, canLive, this._pageHidden, useNative)
    ) {
      this._pollInterval.ensure(
        () => {
          this._camTick += 1;
        },
        _LIVE_POLL_MS,
        { pauseWhenHidden: true },
      );
    } else {
      this._pollInterval.stop();
    }
  }

  private _hydrateCameraMedia(cam: CameraCardCameraItem): void {
    for (const snap of _collectSnapshots(cam.recent_snapshots)) {
      const imgUrl = _rawMediaPath(snap.image_url);
      if (imgUrl) {
        this._media.enqueue(imgUrl);
      }
    }
    const compareUrl = _rawMediaPath(cam.compare_snapshot?.image_url);
    if (compareUrl) {
      this._media.enqueue(compareUrl);
    }
  }

  private _formatSnapshotTitle(snap: CameraCardSnapshotItem): string {
    const phaseText = _trimmedStr(snap.phase_label) || _trimmedStr(snap.phase);
    const runDay = _normalizePositiveInt(snap.run_day);
    if (runDay !== null) {
      return phaseText
        ? this._t("day_phase", { day: runDay, phase: phaseText })
        : this._t("day_short", { day: runDay });
    }
    return phaseText || this._t("heading");
  }

  private _formatSnapshotSubtitle(snap: CameraCardSnapshotItem): string {
    const lang = this._lang();
    const climate = formatSnapshotClimate(snap, lang);
    const capturedAt = _trimmedStr(snap.captured_at);
    const ts = capturedAt ? formatJournalTimestamp(capturedAt, lang) : "";
    return [ts, climate].filter(Boolean).join(" · ");
  }

  private _buildTimelapseMeta(
    cam: CameraCardCameraItem,
    maxSnapshots: number | undefined,
  ): { title: string; subtitle: string; cameraLabel: string | null } {
    const camLabel = _trimmedStr(cam.label);
    const max = _normalizePositiveInt(maxSnapshots) ?? _DEFAULT_MAX_SNAPSHOTS;
    return {
      title: camLabel ? `${this._t("timelapse_title")} · ${camLabel}` : this._t("timelapse_title"),
      subtitle: this._t("photo_count", { count: _normalizeNonNegInt(cam.snapshot_count), max }),
      cameraLabel: camLabel || null,
    };
  }

  private _syncLightbox(cam: CameraCardCameraItem | null, payload: CameraOverviewPayload): void {
    const lb = this._lightbox.media;
    if (!lb) return;
    if (!payload.found || !cam) {
      this._lightbox.close();
      return;
    }
    if (lb.kind === "timelapse") {
      const url = _resolveTimelapseUrl(cam);
      if (!url) {
        this._lightbox.close();
        return;
      }
      const prevPath = lb.path;
      this._lightbox.update({
        ...lb,
        path: url,
        ...this._buildTimelapseMeta(cam, payload.max_snapshots_per_camera),
      });
      if (url !== prevPath) {
        this._media.enqueue(url, { priority: true, forceRefresh: true });
      }
      return;
    }
    if (lb.source === "compare") {
      if (!_isObject(cam.compare_snapshot)) {
        this._lightbox.close();
        return;
      }
      const entries = this._collectCompareEntries(cam);
      if (entries.length === 0) {
        this._lightbox.close();
        return;
      }
      const lbFilePath = _trimmedStr(lb.filePath);
      let idx = lb.compareSide ? entries.findIndex((entry) => entry.side === lb.compareSide) : -1;
      if (idx === -1 && lbFilePath) {
        idx = entries.findIndex((entry) => _trimmedStr(entry.snap.file_path) === lbFilePath);
      }
      if (idx === -1) {
        idx = entries.findIndex((entry) => _trimmedStr(entry.path) === _trimmedStr(lb.path));
      }
      if (idx === -1) {
        idx = 0;
      }
      const activeEntry = entries[idx];
      const prevPath = lb.path;
      this._lightbox.update({
        ...lb,
        source: "compare",
        compareSide: activeEntry.side,
        path: activeEntry.path,
        entryId: _trimmedStr(activeEntry.snap.entry_id) || null,
        filePath: _trimmedStr(activeEntry.snap.file_path) || null,
        title: activeEntry.caption,
        subtitle: this._formatSnapshotSubtitle(activeEntry.snap),
        snapshotIndex: idx,
        starred: activeEntry.snap.starred === true,
        note: _trimmedStr(activeEntry.snap.note) || null,
        cameraLabel: _trimmedStr(activeEntry.snap.camera_label) || null,
      });
      if (activeEntry.path !== prevPath) {
        this._media.enqueue(activeEntry.path, { priority: true });
      }
      return;
    }
    const snaps = _collectSnapshots(cam.recent_snapshots);
    const lbFilePath = _trimmedStr(lb.filePath);
    const idx = lbFilePath
      ? snaps.findIndex((s) => _trimmedStr(s.file_path) === lbFilePath)
      : snaps.findIndex((s) => _trimmedStr(s.image_url) === _trimmedStr(lb.path));
    if (idx === -1) {
      this._lightbox.close();
      return;
    }
    const snap = snaps[idx];
    const snapUrl = _rawMediaPath(snap.image_url);
    if (!snapUrl) {
      this._lightbox.close();
      return;
    }
    const prevPath = lb.path;
    this._lightbox.update({
      ...lb,
      path: snapUrl,
      entryId: _trimmedStr(snap.entry_id) || null,
      filePath: _trimmedStr(snap.file_path) || null,
      title: this._formatSnapshotTitle(snap),
      subtitle: this._formatSnapshotSubtitle(snap),
      snapshotIndex: idx,
      starred: snap.starred === true,
      note: _trimmedStr(snap.note) || null,
      cameraLabel: _trimmedStr(snap.camera_label) || null,
    });
    if (snapUrl !== prevPath) {
      this._media.enqueue(snapUrl, { priority: true });
    }
  }

  private _selectCamera(entityId: string): void {
    if (this._selectedCameraId === entityId) return;
    const data = this._widget.data;
    const cam = data?.found ? resolveActiveCamera(_collectCameras(data.cameras), entityId) : null;
    if (!cam) return;
    this._selectedCameraId = cam.entity_id;
    this._lastCameraEntityId = cam.entity_id;
    this._resetLiveFrameState();
    this._lightbox.reset();
    if (!_isObject(cam.compare_snapshot)) {
      this._compareMode = false;
    }
    this._hydrateCameraMedia(cam);
    this._lastCamWatchKey = this._computeCameraWatchKey();
    this._syncPollTimer();
  }

  private _isRtlHost(): boolean | undefined {
    const dirAttr = (this.closest("[dir]")?.getAttribute("dir") ?? "").trim().toLowerCase();
    if (dirAttr === "rtl") return true;
    if (dirAttr === "ltr") return false;
    return undefined;
  }

  private _handleTabKeyDown(
    ev: KeyboardEvent,
    cameras: readonly CameraCardCameraItem[],
    currentEntityId: string,
  ): void {
    if (ev.defaultPrevented || ev.isComposing || ev.shiftKey) return;
    const keys = cameras.map((cam) => cam.entity_id);
    handleRovingTabKeydown(
      ev,
      keys,
      currentEntityId,
      (nextEntityId) => {
        this._selectCamera(nextEntityId);
        focusAfterUpdate(this, `[data-camera-tab="${escapeAttrValue(nextEntityId)}"]`);
      },
      "horizontal",
      this._isRtlHost(),
    );
  }

  private _startCooldown(): void {
    this._cooldownUntilMs = Date.now() + SNAPSHOT_COOLDOWN_SECONDS * 1000;
    this._syncCooldownTimer();
  }

  private _syncCooldownTimer(): void {
    const remainingMs = this._cooldownUntilMs - Date.now();
    if (remainingMs <= 0) {
      this._cooldownUntilMs = 0;
      this._cooldownSec = 0;
      this._cooldownInterval.stop();
      return;
    }
    this._cooldownSec = Math.ceil(remainingMs / 1000);
    this._cooldownInterval.ensure(() => {
      this._syncCooldownTimer();
    }, _COOLDOWN_TICK_MS);
  }

  private _serviceTarget(): Record<string, unknown> | undefined {
    const data = this._widget.data;
    const targetEid =
      _trimmedStr(data?.status_entity_id) ||
      _trimmedStr(data?.phase_entity_id) ||
      _trimmedStr(this._config.entity);
    return targetEid ? { entity_id: targetEid } : undefined;
  }

  private async _handleCaptureSnapshot(): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const cam = this._activeCamera();
    const target = this._serviceTarget();
    const canInvoke = typeof hass?.callService === "function" || typeof hass?.callWS === "function";
    if (
      !hass ||
      !canInvoke ||
      !data?.found ||
      !cam ||
      !target ||
      data.can_capture_snapshot_now !== true ||
      _resolveEffectiveBlockReason(data).rawForGuard !== null ||
      !isCameraAvailable(cam, hass) ||
      this._capturing ||
      this._cooldownSec > 0 ||
      this._cooldownUntilMs > Date.now()
    ) {
      return;
    }
    const gen = this._actionGen;
    this._capturing = true;
    this._toast = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "capture_snapshot",
        {
          allow_dark: false,
          camera_entity_id: cam.entity_id,
        },
        target,
      );
      if (!this.isConnected || gen !== this._actionGen) return;
      this._startCooldown();
      this._toast = {
        kind: "ok",
        text: this._t("snapshot_saved_toast"),
        showJournalLink: Boolean(this._resolvedJournalPath()),
      };
      void this._widget.refresh();
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._toast = {
        kind: "error",
        text: `${this._t("snapshot_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`,
      };
    } finally {
      if (gen === this._actionGen) {
        this._capturing = false;
      }
    }
  }

  private _handleToggleStar = async (): Promise<void> => {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const lb = this._lightbox.media;
    const target = this._serviceTarget();
    const canInvoke = typeof hass?.callService === "function" || typeof hass?.callWS === "function";
    const entryId = lb?.kind === "snapshot" ? _trimmedStr(lb.entryId) : "";
    if (!hass || !canInvoke || !target || !lb || !entryId || this._updatingStar) {
      return;
    }
    const gen = this._actionGen;
    const nextStar = !lb.starred;
    this._updatingStar = true;
    this._lightboxError = null;
    try {
      const serviceData: Record<string, unknown> = {
        entry_id: entryId,
        starred: nextStar,
      };
      const runId = _trimmedStr(data?.run_id);
      if (runId) {
        serviceData.run_id = runId;
      }
      await callHaService(hass, "kraut_control", "update_journal_entry", serviceData, target);
      if (!this.isConnected || gen !== this._actionGen) return;
      // Only update the open lightbox when it still points to the same entry.
      const current = this._lightbox.media;
      if (current?.kind === "snapshot" && _trimmedStr(current.entryId) === entryId) {
        this._lightbox.update({ ...current, starred: nextStar });
      }
      void this._widget.refresh();
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      const errMsg = `${this._t("star_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
      if (this._lightbox.isOpen) {
        this._lightboxError = errMsg;
      } else {
        this._toast = {
          kind: "error",
          text: errMsg,
        };
      }
    } finally {
      if (gen === this._actionGen) {
        this._updatingStar = false;
      }
    }
  };

  private _dismissToast = (): void => {
    this._toast = null;
    focusFirstAvailable(this, [
      '[data-action="capture-snapshot"]',
      '[data-action="toggle-compare"]',
      '[data-action="play-timelapse"]',
      '[data-action="open-journal"]',
      '[data-action="open-more-info"]',
    ]);
  };

  private _dismissLightboxError = (): void => {
    this._lightboxError = null;
    focusFirstAvailable(
      this,
      ['[data-lightbox-star="true"]', '[data-close-lightbox="true"]'],
      () => this._lightbox.isOpen,
    );
  };

  private _collectCompareEntries(cam: CameraCardCameraItem): CompareLightboxEntry[] {
    const daysApart = _normalizePositiveInt(cam.compare_days_apart) ?? _DEFAULT_COMPARE_DAYS_APART;
    const entries: CompareLightboxEntry[] = [];
    const earlier = _isObject(cam.compare_snapshot) ? cam.compare_snapshot : null;
    const earlierPath = _rawMediaPath(earlier?.image_url);
    if (earlier && earlierPath) {
      const earlierDay = _normalizePositiveInt(earlier.run_day) ?? 1;
      entries.push({
        side: "earlier",
        snap: earlier,
        caption: this._t("compare_earlier", { days: daysApart, day: earlierDay }),
        path: earlierPath,
      });
    }
    const latest = _collectSnapshots(cam.recent_snapshots)[0] ?? null;
    const latestPath = _rawMediaPath(latest?.image_url);
    if (latest && latestPath) {
      const latestDay = _normalizePositiveInt(latest.run_day) ?? 1;
      entries.push({
        side: "latest",
        snap: latest,
        caption: this._t("compare_latest", { day: latestDay }),
        path: latestPath,
      });
    }
    return entries;
  }

  private _openSnapshotLightbox = (snap: CameraCardSnapshotItem, index: number): void => {
    const imgUrl = _rawMediaPath(snap.image_url);
    if (!imgUrl) return;
    this._lightboxError = null;
    this._lightbox.open({
      kind: "snapshot",
      source: "strip",
      compareSide: null,
      path: imgUrl,
      entryId: _trimmedStr(snap.entry_id) || null,
      filePath: _trimmedStr(snap.file_path) || null,
      title: this._formatSnapshotTitle(snap),
      subtitle: this._formatSnapshotSubtitle(snap),
      snapshotIndex: index,
      starred: snap.starred === true,
      note: _trimmedStr(snap.note) || null,
      cameraLabel: _trimmedStr(snap.camera_label) || null,
    });
    this._media.enqueue(imgUrl, { priority: true });
  };

  private _openCompareLightbox = (
    cam: CameraCardCameraItem,
    preferredSide?: "earlier" | "latest",
  ): void => {
    const entries = this._collectCompareEntries(cam);
    if (entries.length === 0) return;
    const matchedIdx = preferredSide
      ? entries.findIndex((entry) => entry.side === preferredSide)
      : 0;
    const index = Math.max(matchedIdx, 0);
    const entry = entries[index];
    this._lightboxError = null;
    this._lightbox.open({
      kind: "snapshot",
      source: "compare",
      compareSide: entry.side,
      path: entry.path,
      entryId: _trimmedStr(entry.snap.entry_id) || null,
      filePath: _trimmedStr(entry.snap.file_path) || null,
      title: entry.caption,
      subtitle: this._formatSnapshotSubtitle(entry.snap),
      snapshotIndex: index,
      starred: entry.snap.starred === true,
      note: _trimmedStr(entry.snap.note) || null,
      cameraLabel: _trimmedStr(entry.snap.camera_label) || null,
    });
    this._media.enqueue(entry.path, { priority: true });
    for (const sibling of entries) {
      if (sibling.path !== entry.path) {
        this._media.enqueue(sibling.path);
      }
    }
  };

  private _openTimelapseLightbox(cam: CameraCardCameraItem): void {
    const url = _resolveTimelapseUrl(cam);
    if (!url) return;
    this._lightboxError = null;
    this._lightbox.open({
      kind: "timelapse",
      source: undefined,
      compareSide: null,
      path: url,
      entryId: null,
      filePath: null,
      ...this._buildTimelapseMeta(cam, this._widget.data?.max_snapshots_per_camera),
      snapshotIndex: null,
      starred: false,
      note: null,
    });
    // Always revalidate timelapse so newly captured snapshots trigger on-demand GIF refresh.
    this._media.enqueue(url, { priority: true, forceRefresh: true });
  }

  private _stepLightbox = (delta: -1 | 1): void => {
    const lb = this._lightbox.media;
    const cam = this._activeCamera();
    if (lb?.kind !== "snapshot" || !cam) return;
    if (lb.source === "compare") {
      const entries = this._collectCompareEntries(cam);
      if (entries.length < 2) return;
      const rawIdx =
        typeof lb.snapshotIndex === "number" && Number.isFinite(lb.snapshotIndex)
          ? Math.trunc(lb.snapshotIndex)
          : lb.compareSide === "latest"
            ? entries.length - 1
            : 0;
      const baseIdx = ((rawIdx % entries.length) + entries.length) % entries.length;
      const nextIdx = (((baseIdx + delta) % entries.length) + entries.length) % entries.length;
      this._openCompareLightbox(cam, entries[nextIdx].side);
      return;
    }
    const list = _collectSnapshots(cam.recent_snapshots);
    if (list.length < 2) return;
    const rawIdx =
      typeof lb.snapshotIndex === "number" && Number.isFinite(lb.snapshotIndex)
        ? Math.trunc(lb.snapshotIndex)
        : 0;
    const baseIdx = ((rawIdx % list.length) + list.length) % list.length;
    for (let step = 1; step < list.length; step += 1) {
      const nextIdx = (((baseIdx + delta * step) % list.length) + list.length) % list.length;
      const candidate = list[nextIdx];
      if (_rawMediaPath(candidate.image_url)) {
        this._openSnapshotLightbox(candidate, nextIdx);
        return;
      }
    }
  };

  private _closeLightbox = (): void => {
    this._lightbox.close();
  };

  private _resolvedJournalPath(): string {
    if (Object.hasOwn(this._config, "journal_path") && this._config.journal_path !== undefined) {
      return _sanitizeNavPath(this._config.journal_path);
    }
    return _sanitizeNavPath(this._widget.data?.journal_path);
  }

  private _resolvedFieldGuidePath(): string {
    return _sanitizeNavPath(resolveFieldGuidePath(this._config, this._widget.data));
  }

  private _handleOpenDiagnostics = (): void => {
    const path = this._resolvedFieldGuidePath();
    if (!path) return;
    const data = this._widget.data;
    requestFieldGuideDeepLink({
      tab: "diagnostics",
      entryId: data?.entry_id,
      growbox: data?.growbox,
    });
    this._lightbox.reset();
    navigateToLovelacePath(path);
  };

  private _handleOpenJournal = (): void => {
    const path = this._resolvedJournalPath();
    if (!path) return;
    const data = this._widget.data;
    const activeCam = this._activeCamera();
    requestJournalHandoff({
      entryId: data?.entry_id,
      tab: "photos",
      cameraId: activeCam?.entity_id,
    });
    this._lightbox.reset();
    navigateToLovelacePath(path);
  };

  private _handleOpenJournalFromToast = (): void => {
    const path = this._resolvedJournalPath();
    if (!path) return;
    requestJournalHandoff({
      entryId: this._widget.data?.entry_id,
      tab: "all",
    });
    this._lightbox.reset();
    navigateToLovelacePath(path);
  };

  private _handleToggleCompare(): void {
    const cam = this._activeCamera();
    if (!cam || !_isObject(cam.compare_snapshot)) return;
    this._compareMode = !this._compareMode;
    if (this._compareMode) {
      this._hydrateCameraMedia(cam);
    }
    this._syncPollTimer();
  }

  private _handleOptInDarkLive = (): void => {
    const data = this._widget.data;
    if (!data?.found) return;
    const block = _resolveEffectiveBlockReason(data);
    // Invariant #4: opt-in is permitted solely for explicit non-flowering dark periods.
    if (block.normalized === "dark_period") {
      this._allowDarkLiveOptIn = true;
      this._camTick += 1;
      this._syncPollTimer();
    }
  };

  private _handleHideDarkLive = (): void => {
    this._allowDarkLiveOptIn = false;
    this._syncPollTimer();
  };

  private _handleOpenMoreInfo(entityId: string): void {
    const data = this._widget.data;
    if (!data?.found) return;
    const block = _resolveEffectiveBlockReason(data);
    // Invariant #4: never open native live camera dialog while live viewing is dark-blocked.
    if (!canLiveViewNow(block.rawForGuard, this._allowDarkLiveOptIn)) return;
    dispatchMoreInfo(this, entityId);
  }

  private _handleLiveImgLoad = (
    activeUrl: string,
    entityId: string,
    failedCurrent: boolean,
  ): void => {
    if (failedCurrent || entityId !== this._lastCameraEntityId) return;
    this._camLoadedUrl = activeUrl;
    this._camLoadedEntityId = entityId;
    this._camErrorUrl = null;
    this._camStale = false;
  };

  private _handleLiveImgError = (
    entityId: string,
    liveUrl: string | null,
    failedCurrent: boolean,
    hasFallback: boolean,
  ): void => {
    if (entityId !== this._lastCameraEntityId) return;
    if (failedCurrent) {
      this._camLoadedUrl = null;
      this._camLoadedEntityId = null;
      this._camStale = false;
      return;
    }
    this._camErrorUrl = liveUrl;
    if (hasFallback) {
      this._camStale = true;
    }
  };

  private _handleNativeStreamError = (entityId: string): void => {
    if (entityId !== this._lastCameraEntityId || this._nativeStreamFailed) return;
    this._nativeStreamFailed = true;
    this._syncPollTimer();
  };

  private _renderSkeleton(): TemplateResult {
    return html`
      <ha-card class="is-chrome-state">
        <div class="cam-wrap" role="status" aria-busy="true" aria-label=${this._t("loading")}>
          <div class="kc-skel-row">
            <div class="kc-skel-box kc-skel-circle"></div>
            <div class="kc-skel-box cam-skel-row"></div>
          </div>
          <div class="kc-skel-box cam-skel-stage"></div>
        </div>
      </ha-card>
    `;
  }

  private _renderDiagnosticsButton(): TemplateResult | typeof nothing {
    if (!this._resolvedFieldGuidePath()) return nothing;
    return html`
      <button
        type="button"
        class="kc-chip is-ok cam-diag-link"
        data-action="open-diagnostics"
        @click=${this._handleOpenDiagnostics}
      >
        <ha-icon icon="mdi:stethoscope" aria-hidden="true"></ha-icon>
        <span>${this._t("diagnostics_btn")}</span>
        <ha-icon
          class="kc-drill-icon"
          icon="mdi:chevron-right"
          aria-hidden="true"
        ></ha-icon>
      </button>
    `;
  }

  private _renderMetaRow(
    lastPhotoLabel: string,
    count: number,
    maxPhotos: number,
    includeDiagnostics: boolean,
  ): TemplateResult {
    return html`
      <div class="cam-meta-row kc-tabular" data-camera-meta="true">
        <span class="cam-meta-info">
          <span>${lastPhotoLabel}</span>
          <span class="cam-meta-sep" aria-hidden="true">·</span>
          <span data-camera-photo-count="true">
            ${this._t("photo_count", { count, max: maxPhotos })}
          </span>
        </span>
        ${includeDiagnostics ? this._renderDiagnosticsButton() : nothing}
      </div>
    `;
  }

  private _renderHeader(
    data: CameraOverviewPayload,
    activeCam: CameraCardCameraItem,
  ): TemplateResult {
    const phaseText = _trimmedStr(data.phase_label) || _trimmedStr(data.phase);
    const runDay = _normalizePositiveInt(data.run_day);
    const headingText = _trimmedStr(activeCam.label) || this._t("heading");
    const block = _resolveEffectiveBlockReason(data);
    const camAvailable = isCameraAvailable(activeCam, this._widget.hass);
    const darkProtected = !canLiveViewNow(block.rawForGuard, this._allowDarkLiveOptIn);
    const badgeTone: IconBadgeTone = !camAvailable ? "warn" : darkProtected ? "info" : "ok";
    const headerIcon = camAvailable ? "mdi:camera-outline" : "mdi:camera-off-outline";

    return renderCardHeader({
      icon: headerIcon,
      badgeTone,
      title: headingText,
      titleSuffix:
        runDay !== null
          ? html`<span
              class="kc-chip is-compact kc-chip-truncate cam-phase-chip kc-tabular"
              data-camera-phase-chip="true"
            >
              ${
                phaseText
                  ? this._t("day_phase", { day: runDay, phase: phaseText })
                  : this._t("day_short", { day: runDay })
              }
            </span>`
          : nothing,
      trailing: this._renderDiagnosticsButton(),
    });
  }

  private _renderCameraTabs(
    cameras: readonly CameraCardCameraItem[],
    activeCam: CameraCardCameraItem,
  ): TemplateResult | typeof nothing {
    if (cameras.length < 2) return nothing;
    return html`
      <div
        class="kc-segmented cam-tabs"
        role="tablist"
        aria-label=${this._t("camera_tabs_label")}
        data-camera-tabs="true"
      >
        ${cameras.map((cam) => {
          const active = cam.entity_id === activeCam.entity_id;
          const tabAvailable = isCameraAvailable(cam, this._widget.hass);
          const tabLabel = _trimmedStr(cam.label) || cam.entity_id;
          const tabCount = _normalizeNonNegInt(cam.snapshot_count);
          return html`<button
            type="button"
            role="tab"
            tabindex=${active ? "0" : "-1"}
            class="kc-seg-btn cam-tab ${active ? "is-active" : ""} ${tabAvailable ? "" : "is-unavail"}"
            aria-selected=${active ? "true" : "false"}
            aria-label=${
              tabAvailable
                ? nothing
                : `${tabLabel} (${tabCount})${formatDashSep(this._lang())}${this._t("camera_unavailable")}`
            }
            data-camera-tab=${cam.entity_id}
            @click=${() => this._selectCamera(cam.entity_id)}
            @keydown=${(ev: KeyboardEvent) => this._handleTabKeyDown(ev, cameras, cam.entity_id)}
          >
            <ha-icon
              icon=${tabAvailable ? "mdi:video-outline" : "mdi:camera-off-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span class="cam-tab-label">${tabLabel}</span>
            <span class="cam-tab-count kc-tabular">${tabCount}</span>
          </button>`;
        })}
      </div>
    `;
  }

  private _renderActions(
    data: CameraOverviewPayload,
    activeCam: CameraCardCameraItem,
    snapshotCount: number,
    hasServiceTarget: boolean,
    hasCompare: boolean,
    hasJournal: boolean,
  ): TemplateResult {
    const block = _resolveEffectiveBlockReason(data);
    const camAvailable = isCameraAvailable(activeCam, this._widget.hass);
    const canCapture = data.can_capture_snapshot_now === true && block.rawForGuard === null;
    const captureBlockedTip = !canCapture
      ? block.isFlowering
        ? this._t("snapshot_blocked_flowering")
        : this._t("snapshot_blocked_dark")
      : !camAvailable
        ? this._t("camera_unavailable")
        : null;
    const snapshotLabel = this._capturing
      ? this._t("snapshot_capturing")
      : this._cooldownSec > 0
        ? this._t("snapshot_cooldown", { sec: this._cooldownSec })
        : this._t("snapshot_btn");
    const hasTimelapseAction = Boolean(_resolveTimelapseUrl(activeCam));
    const showTimelapseHint =
      !hasTimelapseAction && data.timelapse_enabled === true && snapshotCount >= 1;
    const compareDays =
      _normalizePositiveInt(activeCam.compare_days_apart) ?? _DEFAULT_COMPARE_DAYS_APART;

    return html`
      <div class="cam-actions">
        <span class="cam-action-group">
          <button
            type="button"
            class="kc-btn-tonal"
            data-action="capture-snapshot"
            ?disabled=${
              !canCapture ||
              !camAvailable ||
              !hasServiceTarget ||
              this._capturing ||
              this._cooldownSec > 0
            }
            @click=${this._handleCaptureSnapshot}
          >
            <ha-icon
              class=${this._capturing ? "cam-spin" : ""}
              icon=${this._capturing ? "mdi:loading" : "mdi:camera-plus-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span class="kc-tabular">${snapshotLabel}</span>
          </button>
          ${
            captureBlockedTip
              ? html`<kc-tooltip
                  label=${this._t("snapshot_btn")}
                  text=${captureBlockedTip}
                ></kc-tooltip>`
              : nothing
          }
        </span>

        ${
          hasCompare
            ? html`<button
                type="button"
                class="kc-btn-secondary"
                data-action="toggle-compare"
                aria-pressed=${this._compareMode ? "true" : "false"}
                @click=${this._handleToggleCompare}
              >
                <ha-icon
                  icon=${this._compareMode ? "mdi:video-outline" : "mdi:compare-horizontal"}
                  aria-hidden="true"
                ></ha-icon>
                <span>
                  ${
                    this._compareMode
                      ? this._t("compare_exit_btn")
                      : this._t("compare_btn", { days: compareDays })
                  }
                </span>
              </button>`
            : nothing
        }

        ${
          hasTimelapseAction
            ? html`<button
                type="button"
                class="kc-btn-secondary"
                data-action="play-timelapse"
                @click=${() => this._openTimelapseLightbox(activeCam)}
              >
                <ha-icon icon="mdi:movie-play-outline" aria-hidden="true"></ha-icon>
                <span>${this._t("timelapse_btn")}</span>
              </button>`
            : showTimelapseHint
              ? html`<span class="cam-action-group">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-action="play-timelapse"
                    disabled
                  >
                    <ha-icon icon="mdi:movie-play-outline" aria-hidden="true"></ha-icon>
                    <span>${this._t("timelapse_btn")}</span>
                  </button>
                  <kc-tooltip
                    label=${this._t("timelapse_btn")}
                    text=${this._t("timelapse_min_photos")}
                  ></kc-tooltip>
                </span>`
              : nothing
        }

        ${
          hasJournal
            ? html`<button
                type="button"
                class="kc-btn-secondary"
                data-action="open-journal"
                @click=${this._handleOpenJournal}
              >
                <ha-icon icon="mdi:notebook-outline" aria-hidden="true"></ha-icon>
                <span>${this._t("journal_btn")}</span>
                <ha-icon
                  class="kc-drill-icon cam-journal-chev"
                  icon="mdi:chevron-right"
                  aria-hidden="true"
                ></ha-icon>
              </button>`
            : nothing
        }
      </div>
    `;
  }

  private _renderStageFullscreenBtn(
    data: CameraOverviewPayload,
    activeCam: CameraCardCameraItem,
    inCompareMode: boolean,
    compareEntriesCount: number,
  ): TemplateResult {
    if (inCompareMode) {
      const compareEnlargeLabel = isGermanLang(this._lang())
        ? "Vergleichs-Snapshots vergrößern"
        : "Enlarge comparison snapshots";
      return html`
        <button
          type="button"
          class="kc-icon-btn cam-fullscreen-btn is-compare"
          data-action="open-compare-lightbox"
          aria-label=${compareEnlargeLabel}
          title=${compareEnlargeLabel}
          ?disabled=${compareEntriesCount === 0}
          @click=${() => this._openCompareLightbox(activeCam)}
        >
          <ha-icon icon="mdi:fullscreen" aria-hidden="true"></ha-icon>
        </button>
      `;
    }
    const block = _resolveEffectiveBlockReason(data);
    const fullscreenBlocked = !canLiveViewNow(block.rawForGuard, this._allowDarkLiveOptIn);
    return html`
      <button
        type="button"
        class="kc-icon-btn cam-fullscreen-btn"
        data-action="open-more-info"
        aria-label=${
          fullscreenBlocked
            ? `${this._t("fullscreen_btn")}${formatDashSep(this._lang())}${this._t("dark_period_title")}`
            : this._t("fullscreen_btn")
        }
        title=${fullscreenBlocked ? this._t("dark_period_title") : this._t("fullscreen_btn")}
        ?disabled=${fullscreenBlocked}
        @click=${() => this._handleOpenMoreInfo(activeCam.entity_id)}
      >
        <ha-icon icon="mdi:fullscreen" aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  private _renderToast(hasJournal: boolean): TemplateResult | typeof nothing {
    if (!this._toast) return nothing;
    return renderDismissibleAlert({
      message: this._toast.text,
      dismissLabel: this._t("dismiss"),
      onDismiss: this._dismissToast,
      tone: this._toast.kind,
      icon: this._toast.kind === "ok" ? "mdi:check-circle-outline" : "mdi:alert-outline",
      extraClass: "cam-toast",
      dataCameraToast: this._toast.kind,
      actionsClass: "cam-toast-actions",
      extraActions:
        this._toast.showJournalLink && hasJournal
          ? html`<button
              type="button"
              class="cam-toast-link"
              data-toast-open-journal="true"
              @click=${this._handleOpenJournalFromToast}
            >
              ${this._t("open_journal")}
            </button>`
          : nothing,
    });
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

    if (!data) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({
            icon: "mdi:camera-outline",
            message: this._t("waiting"),
          })}
        </ha-card>
      `;
    }

    if (!data.found) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({
            icon: "mdi:camera-outline",
            message: _trimmedStr(data.empty_message) || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const cameras = _collectCameras(data.cameras);
    const activeCam = resolveActiveCamera(cameras, this._selectedCameraId);
    if (!activeCam) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({
            icon: "mdi:camera-off-outline",
            message: this._t("no_camera"),
          })}
        </ha-card>
      `;
    }

    const lang = this._lang();
    const showHeader = this._config.show_header !== false;
    const maxPhotos =
      _normalizePositiveInt(data.max_snapshots_per_camera) ?? _DEFAULT_MAX_SNAPSHOTS;
    const snapshotCount = _normalizeNonNegInt(activeCam.snapshot_count);
    const lastCapturedAt = _trimmedStr(activeCam.last_captured_at);
    const lastPhotoLabel = lastCapturedAt
      ? this._t("last_photo", { time: formatJournalTimestamp(lastCapturedAt, lang) })
      : this._t("no_photos_yet");
    const hasServiceTarget = Boolean(this._serviceTarget());
    const hasCompare = _isObject(activeCam.compare_snapshot);
    const inCompareMode = this._compareMode && hasCompare;
    const compareEntriesCount = inCompareMode ? this._collectCompareEntries(activeCam).length : 0;
    const hasJournal = Boolean(this._resolvedJournalPath());
    const isMediaFailed = (p: string | null | undefined) => this._media.hasFailed(p);
    const lbMedia = this._lightbox.media;
    const activeStripIndex =
      lbMedia?.kind === "snapshot" && lbMedia.source !== "compare" ? lbMedia.snapshotIndex : null;

    return html`
      <ha-card>
        <div class="cam-wrap">
          ${renderLiveRegion({
            content: this._widget.error
              ? renderCardErrorBox({
                  message: `${this._t("load_error")} ${this._widget.error}`,
                  retryLabel: this._t("retry"),
                  onRetry: this._handleRetry,
                  retryAction: "retry",
                })
              : nothing,
            role: null,
            politeness: "assertive",
          })}
          ${showHeader ? this._renderHeader(data, activeCam) : nothing}
          ${this._renderCameraTabs(cameras, activeCam)}
          ${renderLiveRegion({
            content: this._renderToast(hasJournal),
            role: null,
            politeness: this._toast?.kind === "error" ? "assertive" : "polite",
          })}

          <div class="cam-stage-wrap">
            ${
              inCompareMode
                ? renderCameraCompareStage({
                    cam: activeCam,
                    lang,
                    mediaUrls: this._mediaUrls,
                    isMediaFailed,
                    t: this._t,
                    onImageError: (p) => this._media.onImageError(p),
                    onOpenCompare: (side) => this._openCompareLightbox(activeCam, side),
                  })
                : renderCameraLiveStage({
                    data,
                    cam: activeCam,
                    hass: this._widget.hass,
                    allowDarkLiveOptIn: this._allowDarkLiveOptIn,
                    pageHidden: this._pageHidden,
                    useNativeStream: this._useNativeCameraStream(activeCam),
                    camTick: this._camTick,
                    camLoadedUrl: this._camLoadedUrl,
                    camLoadedEntityId: this._camLoadedEntityId,
                    camErrorUrl: this._camErrorUrl,
                    camStale: this._camStale,
                    mediaUrls: this._mediaUrls,
                    isMediaFailed,
                    t: this._t,
                    onOptInDarkLive: this._handleOptInDarkLive,
                    onHideDarkLive: this._handleHideDarkLive,
                    onMediaError: (p) => this._media.onImageError(p),
                    onLiveImgLoad: this._handleLiveImgLoad,
                    onLiveImgError: (liveUrl, failedCurrent, hasFallback) =>
                      this._handleLiveImgError(
                        activeCam.entity_id,
                        liveUrl,
                        failedCurrent,
                        hasFallback,
                      ),
                    onNativeStreamError: () => this._handleNativeStreamError(activeCam.entity_id),
                  })
            }
            ${this._renderStageFullscreenBtn(data, activeCam, inCompareMode, compareEntriesCount)}
          </div>

          ${this._renderMetaRow(lastPhotoLabel, snapshotCount, maxPhotos, !showHeader)}

          ${this._renderActions(
            data,
            activeCam,
            snapshotCount,
            hasServiceTarget,
            hasCompare,
            hasJournal,
          )}

          ${renderCameraRecentStrip({
            cam: activeCam,
            lang,
            mediaUrls: this._mediaUrls,
            activeIndex: activeStripIndex,
            isMediaFailed,
            t: this._t,
            onOpenSnapshot: this._openSnapshotLightbox,
            onMediaError: (p) => this._media.onImageError(p),
          })}
        </div>

        ${renderCameraLightbox({
          cam: activeCam,
          lightbox: lbMedia,
          mediaUrls: this._mediaUrls,
          mediaFailed: Boolean(lbMedia && this._media.hasFailed(lbMedia.path)),
          updatingStar: this._updatingStar,
          starDisabled: !hasServiceTarget,
          errorText: this._lightboxError,
          hasJournal,
          t: this._t,
          onToggleStar: this._handleToggleStar,
          onDismissError: this._dismissLightboxError,
          onOpenJournal: this._handleOpenJournal,
          onClose: this._closeLightbox,
          onImageError: (p) => this._media.onImageError(p),
          onRetryMedia: (p) => this._media.retry(p),
          onStep: this._stepLightbox,
        })}
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-camera-card", KrautControlCameraCard);

registerCustomCard(cardMeta("kraut-control-camera-card").card);
