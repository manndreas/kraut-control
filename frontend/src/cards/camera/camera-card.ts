/**
 * Dedicated KrautControl Camera Card (`custom:kraut-control-camera-card`).
 *
 * Orchestrates live/periodic camera polling, flowering dark-period protection
 * (Invariant #4), snapshot capture with cooldown, multi-camera tabs, Today vs.
 * Earlier compare toggle, recent 6-photo strip, and shared top-layer `<dialog>`
 * lightbox, delegating stage/strip rendering to `render_stage.ts` and `render_strip.ts`.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import { KC_MEDIA_LIGHTBOX_STYLES, trapDialogFocus } from "../../components/media_lightbox.ts";
import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { JournalMediaLoader } from "../../controllers/media_loader.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { CAMERA_CARD_I18N, type CameraCardI18nKey } from "../../generated/i18n/camera_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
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
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  dispatchMoreInfo,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveCardLang,
} from "../shared.ts";
import {
  type CameraCardConfig,
  type CameraLightboxState,
  canLiveViewNow,
  formatJournalTimestamp,
  formatSnapshotClimate,
  resolveActiveCamera,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
} from "./helpers.ts";
import { renderCameraCompareStage, renderCameraLiveStage } from "./render_stage.ts";
import { renderCameraLightbox, renderCameraRecentStrip } from "./render_strip.ts";
import { CAMERA_CARD_STYLES } from "./styles.ts";

export type { CameraCardConfig, CameraLightboxState };
export {
  canLiveViewNow,
  formatSnapshotClimate,
  resolveActiveCamera,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
};

const _LIVE_POLL_MS = 15_000;
const _COOLDOWN_TICK_MS = 1_000;

export class KrautControlCameraCard extends LitElement {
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
    _pageHidden: { state: true },
    _capturing: { state: true },
    _cooldownSec: { state: true },
    _updatingStar: { state: true },
    _toast: { state: true },
    _mediaUrls: { state: true },
    _lightbox: { state: true },
  };

  static getStubConfig(): CameraCardConfig {
    return cardMeta("kraut-control-camera-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-camera-card");
  }

  declare private _config: CameraCardConfig;
  declare private _selectedCameraId: string | null;
  declare private _allowDarkLiveOptIn: boolean;
  declare private _compareMode: boolean;
  declare private _camTick: number;
  declare private _camLoadedUrl: string | null;
  declare private _camLoadedEntityId: string | null;
  declare private _camErrorUrl: string | null;
  declare private _camStale: boolean;
  declare private _pageHidden: boolean;
  declare private _capturing: boolean;
  declare private _cooldownSec: number;
  declare private _updatingStar: boolean;
  declare private _toast: { kind: "ok" | "error"; text: string; showJournalLink?: boolean } | null;
  declare private _mediaUrls: Record<string, string>;
  declare private _lightbox: CameraLightboxState | null;

  private readonly _widget: WidgetDataController<CameraOverviewPayload>;
  private readonly _media: JournalMediaLoader;
  private readonly _pollInterval = new IntervalController(this);
  private readonly _cooldownInterval = new IntervalController(this);
  private _cooldownUntilMs = 0;
  private _lastCamWatchKey = "";
  private _visibilityAttached = false;
  private _keydownAttached = false;
  private _lightboxTrigger: HTMLElement | null = null;
  private _lightboxFocusSeq = 0;

  private readonly _onVisibilityChange = (): void => {
    if (typeof document === "undefined") return;
    this._pageHidden = Boolean(document.hidden);
    if (!this._pageHidden && this.isConnected) {
      this._camTick += 1;
    }
    this._syncPollTimer();
  };

  private readonly _onKeyDown = (ev: KeyboardEvent): void => {
    if (!this._lightbox) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      // Capture-phase handler keeps Escape from dismissing enclosing HA dialogs or sibling bars.
      ev.stopPropagation();
      this._closeLightbox();
      return;
    }
    if (ev.key === "ArrowLeft" && this._lightbox.kind === "snapshot") {
      ev.preventDefault();
      this._stepLightbox(-1);
      return;
    }
    if (ev.key === "ArrowRight" && this._lightbox.kind === "snapshot") {
      ev.preventDefault();
      this._stepLightbox(1);
      return;
    }
    if (ev.key === "Tab") {
      const dialog = this.shadowRoot?.querySelector<HTMLElement>(".cam-lightbox") ?? null;
      trapDialogFocus(this.shadowRoot, dialog, ev);
    }
  };

  constructor() {
    super();
    this._config = {};
    this._selectedCameraId = null;
    this._allowDarkLiveOptIn = false;
    this._compareMode = false;
    this._camTick = 0;
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camErrorUrl = null;
    this._camStale = false;
    this._pageHidden = typeof document !== "undefined" ? Boolean(document.hidden) : false;
    this._capturing = false;
    this._cooldownSec = 0;
    this._updatingStar = false;
    this._toast = null;
    this._mediaUrls = {};
    this._lightbox = null;

    this._media = new JournalMediaLoader({
      getHass: () => this._widget.hass,
      isConnected: () => this.isConnected,
      getShadowRoot: () => this.shadowRoot,
      getProtectedPath: () => this._lightbox?.path || null,
      getMediaUrls: () => this._mediaUrls,
      setMediaUrls: (urls) => {
        this._mediaUrls = urls;
      },
      onMediaFailedChange: () => {
        this.requestUpdate();
      },
    });

    this._widget = new WidgetDataController<CameraOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_camera_overview",
      fallbackType: "kraut_control/camera_overview",
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload) => {
        // Reset non-flowering dark live opt-in whenever lighting resumes or flowering guard engages.
        if (
          !payload.capture_block_reason ||
          payload.capture_block_reason === "dark_period_flowering"
        ) {
          this._allowDarkLiveOptIn = false;
        }
        const activeCam = resolveActiveCamera(payload.cameras || [], this._selectedCameraId);
        if (activeCam) {
          this._selectedCameraId = activeCam.entity_id;
          if (!activeCam.compare_snapshot && this._compareMode) {
            this._compareMode = false;
          }
          if (activeCam.entity_id !== this._camLoadedEntityId) {
            this._camLoadedUrl = null;
            this._camLoadedEntityId = null;
            this._camErrorUrl = null;
            this._camStale = false;
          }
          this._hydrateCameraMedia(activeCam);
        }
        this._syncLightboxSnapshot(activeCam);
        this._lastCamWatchKey = this._computeCameraWatchKey();
        this._syncPollTimer();
      },
      onSubscribedHass: () => {
        const camWatchKey = this._computeCameraWatchKey();
        if (camWatchKey !== this._lastCamWatchKey) {
          this._lastCamWatchKey = camWatchKey;
          this.requestUpdate();
        }
      },
    });
  }

  setConfig(config: CameraCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    this._config = { ...(config || {}) };
    const targetChanged =
      this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity;
    if (targetChanged) {
      this._selectedCameraId = null;
      this._allowDarkLiveOptIn = false;
      this._compareMode = false;
      this._camLoadedUrl = null;
      this._camLoadedEntityId = null;
      this._camErrorUrl = null;
      this._camStale = false;
      this._lightbox = null;
      this._lightboxTrigger = null;
      this._toast = null;
      this._cooldownUntilMs = 0;
      this._cooldownSec = 0;
      this._cooldownInterval.stop();
      this._media.teardown();
    }
    this._lastCamWatchKey = "";
    this._widget.resetForConfig(targetChanged, true);
    this._syncPollTimer();
  }

  set hass(hass: HomeAssistant | undefined) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    return 5;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-camera-card").gridOptions };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof document !== "undefined") {
      this._pageHidden = Boolean(document.hidden);
      if (!this._visibilityAttached) {
        document.addEventListener("visibilitychange", this._onVisibilityChange);
        this._visibilityAttached = true;
      }
    }
    if (typeof window !== "undefined" && !this._keydownAttached) {
      window.addEventListener("keydown", this._onKeyDown, true);
      this._keydownAttached = true;
    }
    this._syncPollTimer();
    this._syncCooldownTimer();
    const activeCam = this._activeCamera();
    if (activeCam) {
      this._hydrateCameraMedia(activeCam);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._pollInterval.stop();
    this._cooldownInterval.stop();
    if (typeof document !== "undefined" && this._visibilityAttached) {
      document.removeEventListener("visibilitychange", this._onVisibilityChange);
      this._visibilityAttached = false;
    }
    if (typeof window !== "undefined" && this._keydownAttached) {
      window.removeEventListener("keydown", this._onKeyDown, true);
      this._keydownAttached = false;
    }
    this._media.teardown();
  }

  private _lang(): string {
    const hass = this._widget.hass;
    if (this._config.language || hass?.locale?.language || hass?.language) {
      return resolveCardLang(hass, this._config.language);
    }
    return this._widget.data?.language || "en";
  }

  private _labels(): Readonly<Record<CameraCardI18nKey, string>> {
    return resolveCardLabels(CAMERA_CARD_I18N, this._lang());
  }

  private _t = (
    key: CameraCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => {
    let text = this._labels()[key];
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  };

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._lang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
  }

  private _activeCamera(): CameraCardCameraItem | null {
    const data = this._widget.data;
    if (!data?.found) return null;
    return resolveActiveCamera(data.cameras || [], this._selectedCameraId);
  }

  private _computeCameraWatchKey(): string {
    const hass = this._widget.hass;
    const cam = this._activeCamera();
    if (!hass?.states || !cam) return "";
    const st = hass.states[cam.entity_id];
    const pic =
      typeof st?.attributes?.entity_picture === "string" ? st.attributes.entity_picture : "";
    return `${cam.entity_id}:${st?.state || ""}:${pic}`;
  }

  private _computeWatchKey(): string {
    const hass = this._widget.hass;
    const data = this._widget.data;
    if (!hass?.states || !data?.found) return this._lang();
    const parts = [this._lang(), this._computeCameraWatchKey()];
    if (data.status_entity_id) {
      parts.push(hass.states[data.status_entity_id]?.state || "");
    }
    if (data.phase_entity_id) {
      parts.push(hass.states[data.phase_entity_id]?.state || "");
    }
    return parts.join("|");
  }

  private _useNativeCameraStream(cam: CameraCardCameraItem | null): boolean {
    const data = this._widget.data;
    if (!data?.found || !cam) return false;
    if (data.camera_view !== "live") return false;
    if (!cam.entity_id.startsWith("camera.")) return false;
    return typeof customElements !== "undefined" && Boolean(customElements.get("ha-camera-stream"));
  }

  private _syncPollTimer(): void {
    const data = this._widget.data;
    const cam = this._activeCamera();
    const canLive =
      Boolean(data?.found) &&
      canLiveViewNow(data?.capture_block_reason, this._allowDarkLiveOptIn) &&
      !this._compareMode;
    const useNative = this._useNativeCameraStream(cam);
    if (
      shouldPollCameraCard(cam?.entity_id, canLive, this._pageHidden, useNative) &&
      this.isConnected
    ) {
      this._pollInterval.ensure(() => {
        if (!this._pageHidden && this.isConnected) {
          this._camTick += 1;
        }
      }, _LIVE_POLL_MS);
    } else {
      this._pollInterval.stop();
    }
  }

  private _hydrateCameraMedia(cam: CameraCardCameraItem): void {
    for (const snap of cam.recent_snapshots || []) {
      if (snap.image_url) {
        this._media.enqueue(snap.image_url);
      }
    }
    if (cam.compare_snapshot?.image_url) {
      this._media.enqueue(cam.compare_snapshot.image_url);
    }
  }

  private _syncLightboxSnapshot(cam: CameraCardCameraItem | null): void {
    const lb = this._lightbox;
    if (lb?.kind !== "snapshot" || !lb.filePath || !cam) return;
    const idx = cam.recent_snapshots.findIndex((s) => s.file_path === lb.filePath);
    if (idx === -1) {
      this._closeLightbox();
      return;
    }
    const snap = cam.recent_snapshots[idx];
    this._lightbox = {
      ...lb,
      snapshotIndex: idx,
      starred: Boolean(snap.starred),
      note: snap.note ?? null,
    };
  }

  private _selectCamera(entityId: string): void {
    if (this._selectedCameraId === entityId) return;
    this._selectedCameraId = entityId;
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camErrorUrl = null;
    this._camStale = false;
    const cam = this._activeCamera();
    if (cam) {
      if (!cam.compare_snapshot) {
        this._compareMode = false;
      }
      this._hydrateCameraMedia(cam);
    }
    this._syncPollTimer();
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
    if (!this.isConnected) {
      this._cooldownInterval.stop();
      return;
    }
    this._cooldownInterval.ensure(() => {
      const leftMs = this._cooldownUntilMs - Date.now();
      if (leftMs <= 0) {
        this._cooldownUntilMs = 0;
        this._cooldownSec = 0;
        this._cooldownInterval.stop();
      } else {
        this._cooldownSec = Math.ceil(leftMs / 1000);
      }
    }, _COOLDOWN_TICK_MS);
  }

  private _serviceTarget(): Record<string, unknown> | undefined {
    const data = this._widget.data;
    const targetEid = data?.status_entity_id || data?.phase_entity_id || this._config.entity;
    return targetEid ? { entity_id: targetEid } : undefined;
  }

  private async _handleCaptureSnapshot(): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const cam = this._activeCamera();
    if (
      !hass?.callService ||
      !data?.found ||
      !cam ||
      !data.can_capture_snapshot_now ||
      this._capturing ||
      this._cooldownSec > 0
    ) {
      return;
    }
    this._capturing = true;
    this._toast = null;
    try {
      await hass.callService(
        "kraut_control",
        "capture_snapshot",
        {
          allow_dark: false,
          camera_entity_id: cam.entity_id,
        },
        this._serviceTarget(),
      );
      if (!this.isConnected) return;
      this._startCooldown();
      this._toast = {
        kind: "ok",
        text: this._t("snapshot_saved_toast"),
        showJournalLink: Boolean(this._config.journal_path),
      };
      void this._widget.refresh();
    } catch (err) {
      if (!this.isConnected) return;
      this._toast = {
        kind: "error",
        text: `${this._t("snapshot_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._capturing = false;
    }
  }

  private _handleToggleStar = async (): Promise<void> => {
    const hass = this._widget.hass;
    const lb = this._lightbox;
    if (!hass?.callService || !lb || lb.kind !== "snapshot" || !lb.filePath || this._updatingStar) {
      return;
    }
    const nextStar = !lb.starred;
    this._updatingStar = true;
    try {
      await hass.callService(
        "kraut_control",
        "update_snapshot",
        {
          file_path: lb.filePath,
          starred: nextStar,
        },
        this._serviceTarget(),
      );
      if (!this.isConnected) return;
      // Only update the open lightbox when it still points to the same snapshot.
      if (this._lightbox?.kind === "snapshot" && this._lightbox.filePath === lb.filePath) {
        this._lightbox = { ...this._lightbox, starred: nextStar };
      }
      void this._widget.refresh();
    } catch (err) {
      if (!this.isConnected) return;
      this._toast = {
        kind: "error",
        text: `${this._t("star_error")} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._updatingStar = false;
    }
  };

  private _captureLightboxTrigger(): void {
    if (this._lightbox) return;
    let active: HTMLElement | null = null;
    try {
      active = (this.shadowRoot?.activeElement as HTMLElement | null) ?? null;
    } catch {
      active = null;
    }
    this._lightboxTrigger =
      active ||
      (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null);
  }

  private _focusLightboxClose(): void {
    const seq = ++this._lightboxFocusSeq;
    void this.updateComplete.then(() => {
      if (!this.isConnected || seq !== this._lightboxFocusSeq || !this._lightbox) return;
      this.shadowRoot?.querySelector<HTMLElement>("[data-close-lightbox='true']")?.focus?.();
    });
  }

  private _openSnapshotLightbox = (snap: CameraCardSnapshotItem, index: number): void => {
    if (!snap.image_url) return;
    this._captureLightboxTrigger();
    const lang = this._lang();
    const climate = formatSnapshotClimate(snap, lang);
    const ts = formatJournalTimestamp(snap.captured_at, lang);
    const subParts = [ts, climate].filter(Boolean);
    this._lightbox = {
      kind: "snapshot",
      path: snap.image_url,
      filePath: snap.file_path,
      title: this._t("day_phase", {
        day: snap.run_day,
        phase: snap.phase_label || snap.phase,
      }),
      subtitle: subParts.join(" · "),
      snapshotIndex: index,
      starred: Boolean(snap.starred),
      note: snap.note ?? null,
      cameraLabel: snap.camera_label ?? null,
    };
    this._media.enqueue(snap.image_url, { priority: true });
    this._focusLightboxClose();
  };

  private _openTimelapseLightbox(cam: CameraCardCameraItem): void {
    const url = cam.timelapse_url || cam.timelapse_generate_url;
    if (!url) return;
    this._captureLightboxTrigger();
    this._lightbox = {
      kind: "timelapse",
      path: url,
      filePath: null,
      title: `${this._t("timelapse_title")} · ${cam.label}`,
      subtitle: this._t("photo_count", {
        count: cam.snapshot_count,
        max: this._widget.data?.max_snapshots_per_camera ?? 500,
      }),
      snapshotIndex: null,
      starred: false,
      note: null,
      cameraLabel: cam.label,
    };
    this._media.enqueue(url, { priority: true, forceRefresh: !cam.has_timelapse });
    this._focusLightboxClose();
  }

  private _stepLightbox = (delta: -1 | 1): void => {
    const lb = this._lightbox;
    const cam = this._activeCamera();
    if (lb?.kind !== "snapshot" || lb.snapshotIndex === null || !cam) return;
    const list = cam.recent_snapshots;
    if (list.length < 2) return;
    const nextIdx = (lb.snapshotIndex + delta + list.length) % list.length;
    this._openSnapshotLightbox(list[nextIdx], nextIdx);
  };

  private _closeLightbox = (): void => {
    this._lightbox = null;
    const trigger = this._lightboxTrigger;
    this._lightboxTrigger = null;
    const seq = ++this._lightboxFocusSeq;
    void this.updateComplete.then(() => {
      if (!this.isConnected || seq !== this._lightboxFocusSeq || this._lightbox) return;
      if (trigger?.isConnected && typeof trigger.focus === "function") {
        trigger.focus();
      }
    });
  };

  private _handleOpenJournal = (): void => {
    const path = this._config.journal_path?.trim();
    if (!path) return;
    this._lightbox = null;
    this._lightboxTrigger = null;
    navigateToLovelacePath(path);
  };

  private _handleToggleCompare(): void {
    const cam = this._activeCamera();
    if (!cam?.compare_snapshot) return;
    this._compareMode = !this._compareMode;
    if (this._compareMode) {
      this._hydrateCameraMedia(cam);
    }
    this._syncPollTimer();
  }

  private _handleOptInDarkLive = (): void => {
    if (this._widget.data?.capture_block_reason === "dark_period") {
      this._allowDarkLiveOptIn = true;
      this._camTick += 1;
      this._syncPollTimer();
    }
  };

  private _handleHideDarkLive = (): void => {
    this._allowDarkLiveOptIn = false;
    this._syncPollTimer();
  };

  private _renderSkeleton(): TemplateResult {
    return html`
      <ha-card class="is-chrome-state">
        <div class="cam-wrap" aria-busy="true" aria-label=${this._t("loading")}>
          <div class="kc-skel-box cam-skel-row"></div>
          <div class="kc-skel-box cam-skel-stage"></div>
        </div>
      </ha-card>
    `;
  }

  private _renderMetaRow(lastPhotoLabel: string, count: number, maxPhotos: number): TemplateResult {
    return html`
      <div class="cam-meta-row kc-tabular" data-camera-meta="true">
        <span>${lastPhotoLabel}</span>
        <span class="cam-meta-sep" aria-hidden="true">·</span>
        <span data-camera-photo-count="true">
          ${this._t("photo_count", { count, max: maxPhotos })}
        </span>
      </div>
    `;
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
            onRetry: this._widget.retry,
            retryAction: "retry",
          })}
        </ha-card>
      `;
    }

    if (!data?.found) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({
            icon: "mdi:camera-outline",
            message: data?.empty_message || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const cameras = data.cameras || [];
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
    const maxPhotos = data.max_snapshots_per_camera ?? 500;
    const lastPhotoLabel = activeCam.last_captured_at
      ? this._t("last_photo", { time: formatJournalTimestamp(activeCam.last_captured_at, lang) })
      : this._t("no_photos_yet");

    const canCapture = Boolean(data.can_capture_snapshot_now);
    const captureBlockedTip =
      data.capture_block_reason === "dark_period_flowering"
        ? this._t("snapshot_blocked_flowering")
        : this._t("snapshot_blocked_dark");
    const snapshotLabel = this._capturing
      ? this._t("snapshot_capturing")
      : this._cooldownSec > 0
        ? this._t("snapshot_cooldown", { sec: this._cooldownSec })
        : this._t("snapshot_btn");

    const hasTimelapseAction = Boolean(activeCam.timelapse_url || activeCam.timelapse_generate_url);
    const showTimelapseHint =
      !hasTimelapseAction && Boolean(data.timelapse_enabled) && activeCam.snapshot_count === 1;
    const hasCompare = Boolean(activeCam.compare_snapshot);
    const hasJournal = Boolean(this._config.journal_path?.trim());

    return html`
      <ha-card>
        <div class="cam-wrap">
          ${
            showHeader
              ? html`<div class="cam-header">
                  <div class="cam-head-left">
                    <div class="cam-title-row">
                      <ha-icon
                        class="cam-title-icon"
                        icon="mdi:camera-outline"
                        aria-hidden="true"
                      ></ha-icon>
                      <h2 class="cam-title">${activeCam.label || this._t("heading")}</h2>
                      ${
                        data.run_day !== undefined
                          ? html`<span class="cam-phase-chip kc-tabular" data-camera-phase-chip="true">
                              ${this._t("day_phase", {
                                day: data.run_day,
                                phase: data.phase_label || data.phase || "",
                              })}
                            </span>`
                          : nothing
                      }
                    </div>
                    ${this._renderMetaRow(lastPhotoLabel, activeCam.snapshot_count, maxPhotos)}
                  </div>
                </div>`
              : nothing
          }

          ${
            cameras.length >= 2
              ? html`<div class="kc-segmented cam-tabs" role="tablist" data-camera-tabs="true">
                  ${cameras.map((cam) => {
                    const active = cam.entity_id === activeCam.entity_id;
                    return html`<button
                      type="button"
                      role="tab"
                      class="kc-seg-btn cam-tab ${active ? "is-active" : ""} ${cam.is_available ? "" : "is-unavail"}"
                      aria-selected=${active ? "true" : "false"}
                      data-camera-tab=${cam.entity_id}
                      @click=${() => this._selectCamera(cam.entity_id)}
                    >
                      <ha-icon
                        icon=${cam.is_available ? "mdi:video-outline" : "mdi:camera-off-outline"}
                        aria-hidden="true"
                      ></ha-icon>
                      <span class="cam-tab-label">${cam.label}</span>
                      <span class="cam-tab-count kc-tabular">${cam.snapshot_count}</span>
                    </button>`;
                  })}
                </div>`
              : nothing
          }

          ${
            this._compareMode && hasCompare
              ? renderCameraCompareStage({
                  cam: activeCam,
                  lang,
                  mediaUrls: this._mediaUrls,
                  t: this._t,
                  onImageError: (p) => this._media.onImageError(p),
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
                  t: this._t,
                  onOptInDarkLive: this._handleOptInDarkLive,
                  onHideDarkLive: this._handleHideDarkLive,
                  onMediaError: (p) => this._media.onImageError(p),
                  onLiveImgLoad: (activeUrl, entityId, failedCurrent) => {
                    if (!failedCurrent) {
                      this._camLoadedUrl = activeUrl;
                      this._camLoadedEntityId = entityId;
                      this._camStale = false;
                    }
                  },
                  onLiveImgError: (liveUrl, failedCurrent, hasFallback) => {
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
                  },
                })
          }

          ${
            !showHeader
              ? this._renderMetaRow(lastPhotoLabel, activeCam.snapshot_count, maxPhotos)
              : nothing
          }

          <div class="cam-actions">
            <span class="cam-action-group">
              <button
                type="button"
                class="kc-btn-tonal"
                data-action="capture-snapshot"
                ?disabled=${!canCapture || this._capturing || this._cooldownSec > 0}
                @click=${this._handleCaptureSnapshot}
              >
                <ha-icon
                  class=${this._capturing ? "cam-spin" : ""}
                  icon=${this._capturing ? "mdi:loading" : "mdi:camera-plus-outline"}
                  aria-hidden="true"
                ></ha-icon>
                <span>${snapshotLabel}</span>
              </button>
              ${
                !canCapture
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
                          : this._t("compare_btn", { days: activeCam.compare_days_apart ?? 7 })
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
                  </button>`
                : nothing
            }

            <span class="cam-spacer"></span>

            <button
              type="button"
              class="kc-icon-btn"
              data-action="open-more-info"
              aria-label=${this._t("fullscreen_btn")}
              title=${
                data.capture_block_reason === "dark_period_flowering"
                  ? this._t("dark_period_title")
                  : this._t("fullscreen_btn")
              }
              ?disabled=${data.capture_block_reason === "dark_period_flowering"}
              @click=${() => {
                // Invariant #4: never open native live camera dialog during guarded flowering nights.
                if (data.capture_block_reason === "dark_period_flowering") return;
                dispatchMoreInfo(this, activeCam.entity_id);
              }}
            >
              <ha-icon icon="mdi:fullscreen" aria-hidden="true"></ha-icon>
            </button>
          </div>

          ${
            this._toast
              ? html`<div
                  class="kc-alert cam-toast ${this._toast.kind === "ok" ? "is-ok" : "is-error"}"
                  role=${this._toast.kind === "error" ? "alert" : "status"}
                  data-camera-toast=${this._toast.kind}
                >
                  <span class="kc-alert-body">
                    <ha-icon
                      icon=${this._toast.kind === "ok" ? "mdi:check-circle-outline" : "mdi:alert-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                    <span>${this._toast.text}</span>
                  </span>
                  <span class="cam-toast-actions">
                    ${
                      this._toast.showJournalLink && hasJournal
                        ? html`<button
                            type="button"
                            class="cam-toast-link"
                            data-toast-open-journal="true"
                            @click=${this._handleOpenJournal}
                          >
                            ${this._t("open_journal")}
                          </button>`
                        : nothing
                    }
                    <button
                      type="button"
                      class="kc-alert-dismiss"
                      aria-label=${this._t("dismiss")}
                      @click=${() => {
                        this._toast = null;
                      }}
                    >
                      <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                    </button>
                  </span>
                </div>`
              : nothing
          }

          ${renderCameraRecentStrip({
            cam: activeCam,
            mediaUrls: this._mediaUrls,
            t: this._t,
            onOpenSnapshot: this._openSnapshotLightbox,
            onMediaError: (p) => this._media.onImageError(p),
          })}
        </div>

        ${renderCameraLightbox({
          cam: activeCam,
          lightbox: this._lightbox,
          mediaUrls: this._mediaUrls,
          mediaFailed: Boolean(this._lightbox && this._media.hasFailed(this._lightbox.path)),
          updatingStar: this._updatingStar,
          hasJournal,
          t: this._t,
          onToggleStar: this._handleToggleStar,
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
