/**
 * Dedicated KrautControl Camera Card (`custom:kraut-control-camera-card`).
 *
 * Orchestrates live/periodic camera polling, flowering dark-period protection
 * (Invariant #4), snapshot capture with cooldown, multi-camera tabs, Today vs.
 * Earlier compare toggle, recent 6-photo strip, and shared top-layer `<dialog>`
 * lightbox, delegating state/payload helpers to `state.ts` and templates to
 * `render_chrome.ts`, `render_stage.ts`, and `render_strip.ts`.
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
import { cleanString, isPlainRecord } from "../../shared/guards.ts";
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
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  HomeAssistant,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { renderLiveRegion } from "../chrome.ts";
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
  resolveFieldGuidePath,
  sanitizeNavigationPath,
  tCard,
} from "../shared.ts";
import {
  type CameraCardConfig,
  type CameraLightboxState,
  canLiveViewNow,
  formatJournalTimestamp,
  isCameraAvailable,
  resolveActiveCamera,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
} from "./helpers.ts";
import {
  type CameraToastState,
  renderCameraActions,
  renderCameraHeader,
  renderCameraMetaRow,
  renderCameraSkeleton,
  renderCameraStageFullscreenBtn,
  renderCameraTabs,
  renderCameraToast,
} from "./render_chrome.ts";
import {
  isNativeCameraStreamSupported,
  renderCameraCompareStage,
  renderCameraLiveStage,
} from "./render_stage.ts";
import { renderCameraLightbox, renderCameraRecentStrip } from "./render_strip.ts";
import {
  buildCompareLightboxSelection,
  buildSnapshotLightboxState,
  buildTimelapseLightboxState,
  CAMERA_ENTITY_RE,
  collectCameras,
  collectCompareEntries,
  collectSnapshots,
  computeCameraWatchKey,
  computeCardWatchKey,
  DEFAULT_MAX_SNAPSHOTS,
  normalizeCameraConfig,
  normalizeNonNegInt,
  normalizePositiveInt,
  rawMediaPath,
  resolveEffectiveBlockReason,
  resolveSyncedLightboxState,
} from "./state.ts";
import { CAMERA_CARD_STYLES } from "./styles.ts";

const _LIVE_POLL_MS = 15_000;
const _COOLDOWN_TICK_MS = 1_000;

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
  declare private _toast: CameraToastState | null;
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
    return normalizeCameraConfig(rawInput as CameraCardConfig);
  }

  protected override _watchKey(): string {
    return computeCardWatchKey(this._widget.hass, this._widget.data, this._lang());
  }

  protected override _onPayload(payload: CameraOverviewPayload): void {
    if (payload.found) {
      rememberActiveGrowbox(payload.entry_id, payload.growbox);
    }
    const block = payload.found ? resolveEffectiveBlockReason(payload) : null;
    // Reset non-flowering dark live opt-in whenever lighting resumes, flowering guard engages,
    // or an unrecognized block reason arrives (Invariant #4).
    if (block?.normalized !== "dark_period") {
      this._allowDarkLiveOptIn = false;
    }
    const activeCam = payload.found
      ? resolveActiveCamera(collectCameras(payload.cameras), this._selectedCameraId)
      : null;
    if (activeCam) {
      this._selectedCameraId = activeCam.entity_id;
      if (!isPlainRecord(activeCam.compare_snapshot) && this._compareMode) {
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
    this._lastCamWatchKey = computeCameraWatchKey(this._widget.hass, this._widget.data, activeCam);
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
    return collectSnapshots(activeCam.recent_snapshots).length > 0 ? 6 : 5;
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
    const lbPath = rawMediaPath(this._lightbox.media?.path);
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
    return resolveActiveCamera(collectCameras(data.cameras), this._selectedCameraId);
  }

  private _handleLocalCameraWatch(): void {
    const camWatchKey = computeCameraWatchKey(
      this._widget.hass,
      this._widget.data,
      this._activeCamera(),
    );
    if (camWatchKey !== this._lastCamWatchKey) {
      this._lastCamWatchKey = camWatchKey;
      this._syncPollTimer();
      this.requestUpdate();
    }
  }

  private _useNativeCameraStream(cam: CameraCardCameraItem | null): boolean {
    const data = this._widget.data;
    if (!data?.found || !cam || this._nativeStreamFailed) return false;
    if (data.camera_view !== "live") return false;
    if (!CAMERA_ENTITY_RE.test(cam.entity_id.trim())) return false;
    return isNativeCameraStreamSupported();
  }

  private _syncPollTimer(): void {
    const data = this._widget.data;
    const cam = this._activeCamera();
    const block = data?.found ? resolveEffectiveBlockReason(data) : null;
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
    for (const snap of collectSnapshots(cam.recent_snapshots)) {
      const imgUrl = rawMediaPath(snap.image_url);
      if (imgUrl) {
        this._media.enqueue(imgUrl);
      }
    }
    const compareUrl = rawMediaPath(cam.compare_snapshot?.image_url);
    if (compareUrl) {
      this._media.enqueue(compareUrl);
    }
  }

  private _syncLightbox(cam: CameraCardCameraItem | null, payload: CameraOverviewPayload): void {
    const lb = this._lightbox.media;
    if (!lb) return;
    const outcome = resolveSyncedLightboxState(lb, cam, payload, this._lang(), this._t);
    if (outcome.action === "close") {
      this._lightbox.close();
      return;
    }
    this._lightbox.update(outcome.next);
    if (outcome.enqueuePath) {
      this._media.enqueue(outcome.enqueuePath, {
        priority: true,
        forceRefresh: outcome.forceRefresh,
      });
    }
  }

  private _selectCamera = (entityId: string): void => {
    if (this._selectedCameraId === entityId) return;
    const data = this._widget.data;
    const cam = data?.found ? resolveActiveCamera(collectCameras(data.cameras), entityId) : null;
    if (!cam) return;
    this._selectedCameraId = cam.entity_id;
    this._lastCameraEntityId = cam.entity_id;
    this._resetLiveFrameState();
    this._lightbox.reset();
    if (!isPlainRecord(cam.compare_snapshot)) {
      this._compareMode = false;
    }
    this._hydrateCameraMedia(cam);
    this._lastCamWatchKey = computeCameraWatchKey(this._widget.hass, this._widget.data, cam);
    this._syncPollTimer();
  };

  private _isRtlHost(): boolean | undefined {
    const dirAttr = (this.closest("[dir]")?.getAttribute("dir") ?? "").trim().toLowerCase();
    if (dirAttr === "rtl") return true;
    if (dirAttr === "ltr") return false;
    return undefined;
  }

  private _handleTabKeyDown = (
    ev: KeyboardEvent,
    cameras: readonly CameraCardCameraItem[],
    currentEntityId: string,
  ): void => {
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
  };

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
      cleanString(data?.status_entity_id) ||
      cleanString(data?.phase_entity_id) ||
      cleanString(this._config.entity);
    return targetEid ? { entity_id: targetEid } : undefined;
  }

  private _handleCaptureSnapshot = async (): Promise<void> => {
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
      resolveEffectiveBlockReason(data).rawForGuard !== null ||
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
  };

  private _handleToggleStar = async (): Promise<void> => {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const lb = this._lightbox.media;
    const target = this._serviceTarget();
    const canInvoke = typeof hass?.callService === "function" || typeof hass?.callWS === "function";
    const entryId = lb?.kind === "snapshot" ? cleanString(lb.entryId) : "";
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
      const runId = cleanString(data?.run_id);
      if (runId) {
        serviceData.run_id = runId;
      }
      await callHaService(hass, "kraut_control", "update_journal_entry", serviceData, target);
      if (!this.isConnected || gen !== this._actionGen) return;
      // Only update the open lightbox when it still points to the same entry.
      const current = this._lightbox.media;
      if (current?.kind === "snapshot" && cleanString(current.entryId) === entryId) {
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

  private _openSnapshotLightbox = (snap: CameraCardSnapshotItem, index: number): void => {
    const nextState = buildSnapshotLightboxState(snap, index, this._lang(), this._t);
    if (!nextState) return;
    this._lightboxError = null;
    this._lightbox.open(nextState);
    this._media.enqueue(nextState.path, { priority: true });
  };

  private _openCompareLightbox = (
    cam: CameraCardCameraItem,
    preferredSide?: "earlier" | "latest",
  ): void => {
    const selection = buildCompareLightboxSelection(cam, preferredSide, this._lang(), this._t);
    if (!selection) return;
    this._lightboxError = null;
    this._lightbox.open(selection.state);
    this._media.enqueue(selection.state.path, { priority: true });
    for (const siblingPath of selection.siblingPaths) {
      this._media.enqueue(siblingPath);
    }
  };

  private _openTimelapseLightbox = (cam: CameraCardCameraItem): void => {
    const nextState = buildTimelapseLightboxState(cam, this._t);
    if (!nextState) return;
    this._lightboxError = null;
    this._lightbox.open(nextState);
    // Always revalidate timelapse so newly captured snapshots trigger on-demand GIF refresh.
    this._media.enqueue(nextState.path, { priority: true, forceRefresh: true });
  };

  private _stepLightbox = (delta: -1 | 1): void => {
    const lb = this._lightbox.media;
    const cam = this._activeCamera();
    if (lb?.kind !== "snapshot" || !cam) return;
    if (lb.source === "compare") {
      const entries = collectCompareEntries(cam, this._t);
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
    const list = collectSnapshots(cam.recent_snapshots);
    if (list.length < 2) return;
    const rawIdx =
      typeof lb.snapshotIndex === "number" && Number.isFinite(lb.snapshotIndex)
        ? Math.trunc(lb.snapshotIndex)
        : 0;
    const baseIdx = ((rawIdx % list.length) + list.length) % list.length;
    for (let step = 1; step < list.length; step += 1) {
      const nextIdx = (((baseIdx + delta * step) % list.length) + list.length) % list.length;
      const candidate = list[nextIdx];
      if (rawMediaPath(candidate.image_url)) {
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
      return sanitizeNavigationPath(this._config.journal_path);
    }
    return sanitizeNavigationPath(this._widget.data?.journal_path);
  }

  private _resolvedFieldGuidePath(): string {
    return sanitizeNavigationPath(resolveFieldGuidePath(this._config, this._widget.data));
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

  private _handleToggleCompare = (): void => {
    const cam = this._activeCamera();
    if (!cam || !isPlainRecord(cam.compare_snapshot)) return;
    this._compareMode = !this._compareMode;
    if (this._compareMode) {
      this._hydrateCameraMedia(cam);
    }
    this._syncPollTimer();
  };

  private _handleOptInDarkLive = (): void => {
    const data = this._widget.data;
    if (!data?.found) return;
    const block = resolveEffectiveBlockReason(data);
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

  private _handleOpenMoreInfo = (entityId: string): void => {
    const data = this._widget.data;
    if (!data?.found) return;
    const block = resolveEffectiveBlockReason(data);
    // Invariant #4: never open native live camera dialog while live viewing is dark-blocked.
    if (!canLiveViewNow(block.rawForGuard, this._allowDarkLiveOptIn)) return;
    dispatchMoreInfo(this, entityId);
  };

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

  protected override render(): TemplateResult {
    const data = this._widget.data;
    if (this._widget.loading && !data) {
      return renderCameraSkeleton(this._t);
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
            message: cleanString(data.empty_message) || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const cameras = collectCameras(data.cameras);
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
    const maxPhotos = normalizePositiveInt(data.max_snapshots_per_camera) ?? DEFAULT_MAX_SNAPSHOTS;
    const snapshotCount = normalizeNonNegInt(activeCam.snapshot_count);
    const lastCapturedAt = cleanString(activeCam.last_captured_at);
    const lastPhotoLabel = lastCapturedAt
      ? this._t("last_photo", { time: formatJournalTimestamp(lastCapturedAt, lang) })
      : this._t("no_photos_yet");
    const hasServiceTarget = Boolean(this._serviceTarget());
    const hasCompare = isPlainRecord(activeCam.compare_snapshot);
    const inCompareMode = this._compareMode && hasCompare;
    const compareEntriesCount = inCompareMode
      ? collectCompareEntries(activeCam, this._t).length
      : 0;
    const hasJournal = Boolean(this._resolvedJournalPath());
    const hasFieldGuidePath = Boolean(this._resolvedFieldGuidePath());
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
          ${
            showHeader
              ? renderCameraHeader({
                  data,
                  activeCam,
                  hass: this._widget.hass,
                  allowDarkLiveOptIn: this._allowDarkLiveOptIn,
                  hasFieldGuidePath,
                  t: this._t,
                  onOpenDiagnostics: this._handleOpenDiagnostics,
                })
              : nothing
          }
          ${renderCameraTabs({
            cameras,
            activeCam,
            hass: this._widget.hass,
            lang,
            t: this._t,
            onSelectCamera: this._selectCamera,
            onTabKeyDown: this._handleTabKeyDown,
          })}
          ${renderLiveRegion({
            content: renderCameraToast({
              toast: this._toast,
              hasJournal,
              t: this._t,
              onDismiss: this._dismissToast,
              onOpenJournalFromToast: this._handleOpenJournalFromToast,
            }),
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
            ${renderCameraStageFullscreenBtn({
              data,
              activeCam,
              inCompareMode,
              compareEntriesCount,
              allowDarkLiveOptIn: this._allowDarkLiveOptIn,
              lang,
              t: this._t,
              onOpenCompareLightbox: this._openCompareLightbox,
              onOpenMoreInfo: this._handleOpenMoreInfo,
            })}
          </div>

          ${renderCameraMetaRow({
            lastPhotoLabel,
            count: snapshotCount,
            maxPhotos,
            includeDiagnostics: !showHeader,
            hasFieldGuidePath,
            t: this._t,
            onOpenDiagnostics: this._handleOpenDiagnostics,
          })}

          ${renderCameraActions({
            data,
            activeCam,
            hass: this._widget.hass,
            snapshotCount,
            hasServiceTarget,
            hasCompare,
            compareMode: this._compareMode,
            hasJournal,
            capturing: this._capturing,
            cooldownSec: this._cooldownSec,
            t: this._t,
            onCaptureSnapshot: this._handleCaptureSnapshot,
            onToggleCompare: this._handleToggleCompare,
            onOpenTimelapse: this._openTimelapseLightbox,
            onOpenJournal: this._handleOpenJournal,
          })}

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
