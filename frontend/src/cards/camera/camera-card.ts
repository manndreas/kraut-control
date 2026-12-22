/**
 * Dedicated KrautControl Camera Card (`custom:kraut-control-camera-card`).
 *
 * Replaces Home Assistant's plain `picture-entity` in Cockpit with:
 * - Live / periodic camera view (with native `<ha-camera-stream>` in live mode when available)
 * - Automatic live polling pause when the browser tab is hidden (Page Visibility API)
 * - Strict flowering dark-period protection (Invariant #4): pauses live view and shows
 *   the latest saved snapshot with a protected overlay (non-flowering nights offer an
 *   explicit opt-in; flowering dark periods never allow bypassing the guard)
 * - Guard-aware Snapshot button (`capture_snapshot`, 5 s cooldown, toast + Journal link)
 * - Multi-camera tabs (only shown when >= 2 cameras are configured)
 * - Side-by-side Today vs. ~7d-ago compare toggle (only shown when >= 5d history exists)
 * - Lazy-loaded recent 6-photo strip with authenticated Lightbox, Star toggle, and Timelapse
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { CAMERA_CARD_I18N, type CameraCardI18nKey } from "../../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  HomeAssistant,
} from "../../types.ts";
import { JournalMediaLoader } from "../journal/media_loader.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  dispatchMoreInfo,
  navigateToLovelacePath,
  resolveCardLabels,
  resolveCardLang,
} from "../shared.ts";
import {
  type CameraCardConfig,
  type CameraLightboxState,
  canLiveViewNow,
  formatJournalTimestamp,
  formatSnapshotClimate,
  isCameraStateAvailable,
  resolveActiveCamera,
  resolveCameraPreviewUrl,
  SNAPSHOT_COOLDOWN_SECONDS,
  shouldPollCameraCard,
} from "./helpers.ts";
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
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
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
    return cardMeta("kraut-control-camera-card").stubConfig() as unknown as CameraCardConfig;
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
      const dialog = this.shadowRoot?.querySelector(".cam-lightbox");
      if (!dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>("button:not(:disabled), [tabindex='0']"),
      );
      if (focusables.length < 2) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = this.shadowRoot?.activeElement as HTMLElement | null;
      if (ev.shiftKey && active === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && active === last) {
        ev.preventDefault();
        first.focus();
      }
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
      window.addEventListener("keydown", this._onKeyDown);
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
      window.removeEventListener("keydown", this._onKeyDown);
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
    return resolveCardLabels(CAMERA_CARD_I18N, this._lang(), this._widget.data?.labels);
  }

  private _t(key: CameraCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    let text = this._labels()[key];
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  }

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

  private async _handleToggleStar(): Promise<void> {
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
  }

  private _openSnapshotLightbox(snap: CameraCardSnapshotItem, index: number): void {
    if (!snap.image_url) return;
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
    void this.updateComplete.then(() => {
      const closeBtn = this.shadowRoot?.querySelector<HTMLElement>("[data-close-lightbox='true']");
      closeBtn?.focus();
    });
  }

  private _openTimelapseLightbox(cam: CameraCardCameraItem): void {
    const url = cam.timelapse_url || cam.timelapse_generate_url;
    if (!url) return;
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
    void this.updateComplete.then(() => {
      const closeBtn = this.shadowRoot?.querySelector<HTMLElement>("[data-close-lightbox='true']");
      closeBtn?.focus();
    });
  }

  private _stepLightbox(delta: -1 | 1): void {
    const lb = this._lightbox;
    const cam = this._activeCamera();
    if (lb?.kind !== "snapshot" || lb.snapshotIndex === null || !cam) return;
    const list = cam.recent_snapshots;
    if (list.length < 2) return;
    const nextIdx = (lb.snapshotIndex + delta + list.length) % list.length;
    this._openSnapshotLightbox(list[nextIdx], nextIdx);
  }

  private _closeLightbox(): void {
    this._lightbox = null;
  }

  private _handleOpenJournal(): void {
    const path = this._config.journal_path?.trim();
    if (!path) return;
    this._lightbox = null;
    navigateToLovelacePath(path);
  }

  private _handleToggleCompare(): void {
    const cam = this._activeCamera();
    if (!cam?.compare_snapshot) return;
    this._compareMode = !this._compareMode;
    if (this._compareMode) {
      this._hydrateCameraMedia(cam);
    }
    this._syncPollTimer();
  }

  private _handleOptInDarkLive(): void {
    if (this._widget.data?.capture_block_reason === "dark_period") {
      this._allowDarkLiveOptIn = true;
      this._camTick += 1;
      this._syncPollTimer();
    }
  }

  private _handleHideDarkLive(): void {
    this._allowDarkLiveOptIn = false;
    this._syncPollTimer();
  }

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

  private _renderCompareStage(cam: CameraCardCameraItem): TemplateResult {
    const lang = this._lang();
    const latest = cam.recent_snapshots[0];
    const earlier = cam.compare_snapshot;
    const daysApart = cam.compare_days_apart ?? 7;
    const latestUrl = latest?.image_url ? this._mediaUrls[latest.image_url] : undefined;
    const earlierUrl = earlier?.image_url ? this._mediaUrls[earlier.image_url] : undefined;
    return html`
      <div class="cam-compare-grid" data-camera-compare="true">
        <div class="cam-compare-pane" data-compare-side="earlier">
          ${
            earlierUrl
              ? html`<img
                  src=${earlierUrl}
                  alt=${this._t("compare_earlier", { days: daysApart, day: earlier?.run_day ?? 1 })}
                  @error=${() => this._media.onImageError(earlier?.image_url)}
                />`
              : html`<div class="cam-thumb-placeholder">
                  <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
                </div>`
          }
          <div class="cam-compare-caption">
            <strong>
              ${this._t("compare_earlier", { days: daysApart, day: earlier?.run_day ?? 1 })}
            </strong>
            ${
              earlier
                ? html`<span class="cam-compare-climate"
                    >${formatSnapshotClimate(earlier, lang)}</span
                  >`
                : nothing
            }
          </div>
        </div>
        <div class="cam-compare-pane" data-compare-side="latest">
          ${
            latestUrl
              ? html`<img
                  src=${latestUrl}
                  alt=${this._t("compare_latest", { day: latest?.run_day ?? 1 })}
                  @error=${() => this._media.onImageError(latest?.image_url)}
                />`
              : html`<div class="cam-thumb-placeholder">
                  <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
                </div>`
          }
          <div class="cam-compare-caption">
            <strong>${this._t("compare_latest", { day: latest?.run_day ?? 1 })}</strong>
            ${
              latest
                ? html`<span class="cam-compare-climate"
                    >${formatSnapshotClimate(latest, lang)}</span
                  >`
                : nothing
            }
          </div>
        </div>
      </div>
    `;
  }

  private _renderLiveStage(data: CameraOverviewPayload, cam: CameraCardCameraItem): TemplateResult {
    const hass = this._widget.hass;
    const blockReason = data.capture_block_reason ?? null;
    const canLive = canLiveViewNow(blockReason, this._allowDarkLiveOptIn);

    if (!canLive) {
      const latestSnap = cam.recent_snapshots[0] ?? null;
      const latestUrl = latestSnap?.image_url ? this._mediaUrls[latestSnap.image_url] : undefined;
      const isFlowering = blockReason === "dark_period_flowering";
      return html`
        <div class="cam-stage" data-camera-stage="dark-protected" data-block-reason=${blockReason || ""}>
          ${
            latestUrl
              ? html`<img
                  class="cam-stage-img is-dimmed"
                  src=${latestUrl}
                  alt=${this._t("dark_last_snapshot_label")}
                  @error=${() => this._media.onImageError(latestSnap?.image_url)}
                />`
              : nothing
          }
          <div class="cam-dark-overlay">
            <span class="cam-dark-badge">
              <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
              <span>${this._t("dark_period_title")}</span>
            </span>
            <p class="cam-dark-desc">
              ${isFlowering ? this._t("dark_period_flowering_desc") : this._t("dark_period_desc")}
            </p>
            ${
              latestSnap
                ? html`<span class="cam-dark-sub">${this._t("dark_last_snapshot_label")}</span>`
                : nothing
            }
            ${
              !isFlowering && blockReason === "dark_period"
                ? html`<button
                    type="button"
                    class="cam-dark-optin-btn"
                    data-action="opt-in-dark-live"
                    @click=${this._handleOptInDarkLive}
                  >
                    <ha-icon icon="mdi:eye-outline" aria-hidden="true"></ha-icon>
                    <span>${this._t("show_live_anyway")}</span>
                  </button>`
                : nothing
            }
          </div>
        </div>
      `;
    }

    const stateObj = hass?.states?.[cam.entity_id];
    const available = stateObj ? isCameraStateAvailable(stateObj) : cam.is_available;
    if (!available) {
      return html`
        <div class="cam-stage" data-camera-stage="unavailable">
          <div class="cam-stage-placeholder">
            <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
            <span class="cam-stage-placeholder-title">${this._t("camera_unavailable")}</span>
          </div>
        </div>
      `;
    }

    const optInPill =
      this._allowDarkLiveOptIn && blockReason === "dark_period"
        ? html`<button
            type="button"
            class="cam-overlay-pill"
            data-action="hide-dark-live"
            @click=${this._handleHideDarkLive}
          >
            <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
            <span>${this._t("hide_live_view")}</span>
          </button>`
        : nothing;

    if (this._pageHidden) {
      return html`
        <div class="cam-stage" data-camera-stage="paused-hidden">
          <div class="cam-stage-placeholder">
            <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
            <span class="cam-stage-placeholder-title">${this._t("camera_stream_paused")}</span>
          </div>
        </div>
      `;
    }

    if (this._useNativeCameraStream(cam) && hass && stateObj) {
      return html`
        <div class="cam-stage" data-camera-stage="native-stream">
          <ha-camera-stream
            .hass=${hass}
            .stateObj=${stateObj}
            controls
            muted
          ></ha-camera-stream>
          ${
            optInPill !== nothing
              ? html`<div class="cam-overlay-top-right">${optInPill}</div>`
              : nothing
          }
        </div>
      `;
    }

    const liveUrl = resolveCameraPreviewUrl(stateObj, this._camTick);
    const failedCurrent = Boolean(liveUrl && this._camErrorUrl === liveUrl);
    const hasFallback = Boolean(this._camLoadedUrl && this._camLoadedEntityId === cam.entity_id);
    const activeUrl = failedCurrent && hasFallback ? this._camLoadedUrl : liveUrl;

    if (!activeUrl || (failedCurrent && !hasFallback)) {
      return html`
        <div class="cam-stage" data-camera-stage="unavailable">
          <div class="cam-stage-placeholder">
            <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
            <span class="cam-stage-placeholder-title">${this._t("camera_unavailable")}</span>
          </div>
        </div>
      `;
    }

    return html`
      <div class="cam-stage" data-camera-stage="live-preview">
        <img
          class="cam-stage-img"
          src=${activeUrl}
          alt=${cam.label}
          @load=${() => {
            if (!failedCurrent) {
              this._camLoadedUrl = activeUrl;
              this._camLoadedEntityId = cam.entity_id;
              this._camStale = false;
            }
          }}
          @error=${() => {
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
          }}
        />
        <div class="cam-overlay-top-right">
          ${
            this._camStale
              ? html`<span class="cam-overlay-pill" data-camera-stale="true">
                  <ha-icon icon="mdi:camera-timer" aria-hidden="true"></ha-icon>
                  <span>${this._t("camera_stale")}</span>
                </span>`
              : nothing
          }
          ${optInPill}
        </div>
      </div>
    `;
  }

  private _renderRecentStrip(cam: CameraCardCameraItem): TemplateResult | typeof nothing {
    const snaps = cam.recent_snapshots || [];
    if (snaps.length === 0) return nothing;
    return html`
      <div
        class="cam-strip"
        role="list"
        aria-label=${this._t("recent_strip_label")}
        data-camera-strip="true"
      >
        ${snaps.map((snap, idx) => {
          const resolvedUrl = snap.image_url ? this._mediaUrls[snap.image_url] : undefined;
          return html`
            <button
              type="button"
              class="cam-thumb-btn"
              role="listitem"
              data-strip-index=${String(idx)}
              aria-label=${this._t("day_phase", {
                day: snap.run_day,
                phase: snap.phase_label || snap.phase,
              })}
              @click=${() => this._openSnapshotLightbox(snap, idx)}
            >
              ${
                resolvedUrl
                  ? html`<img
                      src=${resolvedUrl}
                      alt=""
                      loading="lazy"
                      @error=${() => this._media.onImageError(snap.image_url)}
                    />`
                  : html`<span class="cam-thumb-placeholder">
                      <ha-icon icon="mdi:image-outline" aria-hidden="true"></ha-icon>
                    </span>`
              }
              <span class="cam-thumb-day">${this._t("day_badge", { day: snap.run_day })}</span>
              ${
                snap.starred
                  ? html`<span class="cam-thumb-star" aria-hidden="true">
                      <ha-icon icon="mdi:star"></ha-icon>
                    </span>`
                  : nothing
              }
            </button>
          `;
        })}
      </div>
    `;
  }

  private _renderLightbox(cam: CameraCardCameraItem): TemplateResult | typeof nothing {
    const lb = this._lightbox;
    if (!lb) return nothing;
    const mediaSrc = this._mediaUrls[lb.path];
    const canNav = lb.kind === "snapshot" && cam.recent_snapshots.length > 1;
    const hasJournal = Boolean(this._config.journal_path?.trim());

    return html`
      <div
        class="cam-lightbox-backdrop"
        data-camera-lightbox="true"
        @click=${(ev: Event) => {
          if (ev.target === ev.currentTarget) this._closeLightbox();
        }}
      >
        <div class="cam-lightbox" role="dialog" aria-modal="true" aria-label=${lb.title}>
          <div class="cam-lb-head">
            <div class="cam-lb-titles">
              <span class="cam-lb-title">${lb.title}</span>
              ${lb.subtitle ? html`<span class="cam-lb-sub">${lb.subtitle}</span>` : nothing}
            </div>
            <div class="cam-lb-actions">
              ${
                lb.kind === "snapshot" && lb.filePath
                  ? html`<button
                      type="button"
                      class="kc-icon-btn cam-lb-star ${lb.starred ? "is-starred" : ""}"
                      data-lightbox-star="true"
                      aria-pressed=${lb.starred ? "true" : "false"}
                      aria-label=${lb.starred ? this._t("unstar_photo") : this._t("star_photo")}
                      title=${lb.starred ? this._t("unstar_photo") : this._t("star_photo")}
                      ?disabled=${this._updatingStar}
                      @click=${this._handleToggleStar}
                    >
                      <ha-icon
                        icon=${lb.starred ? "mdi:star" : "mdi:star-outline"}
                        aria-hidden="true"
                      ></ha-icon>
                    </button>`
                  : nothing
              }
              ${
                hasJournal
                  ? html`<button
                      type="button"
                      class="kc-btn-secondary"
                      data-lightbox-open-journal="true"
                      @click=${this._handleOpenJournal}
                    >
                      <ha-icon icon="mdi:notebook-outline" aria-hidden="true"></ha-icon>
                      <span>${this._t("open_journal")}</span>
                    </button>`
                  : nothing
              }
              <button
                type="button"
                class="kc-btn-secondary"
                data-close-lightbox="true"
                @click=${this._closeLightbox}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                <span>${this._t("close")}</span>
              </button>
            </div>
          </div>

          <div class="cam-lb-stage">
            ${
              this._media.hasFailed(lb.path)
                ? html`<div class="cam-stage-placeholder" role="alert" data-lightbox-error="true">
                    <ha-icon icon="mdi:image-broken-variant" aria-hidden="true"></ha-icon>
                    <span class="cam-stage-placeholder-title">${this._t("media_load_error")}</span>
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      data-lightbox-retry="true"
                      @click=${() => this._media.retry(lb.path)}
                    >
                      <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                      <span>${this._t("retry")}</span>
                    </button>
                  </div>`
                : mediaSrc
                  ? html`<img
                      src=${mediaSrc}
                      alt=${lb.title}
                      @error=${() => this._media.onImageError(lb.path)}
                    />`
                  : html`<div class="cam-stage-placeholder">
                      <ha-icon
                        class=${lb.kind === "timelapse" ? "cam-spin" : ""}
                        icon=${lb.kind === "timelapse" ? "mdi:loading" : "mdi:camera-outline"}
                        aria-hidden="true"
                      ></ha-icon>
                      ${
                        lb.kind === "timelapse"
                          ? html`<span>${this._t("timelapse_generating")}</span>`
                          : nothing
                      }
                    </div>`
            }
          </div>

          ${lb.note ? html`<p class="cam-lb-note">${lb.note}</p>` : nothing}

          ${
            canNav
              ? html`<div class="cam-lb-nav">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-lightbox-prev="true"
                    @click=${() => this._stepLightbox(-1)}
                  >
                    <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
                    <span>${this._t("prev")}</span>
                  </button>
                  <span class="cam-lb-sub kc-tabular">
                    ${(lb.snapshotIndex ?? 0) + 1} / ${cam.recent_snapshots.length}
                  </span>
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-lightbox-next="true"
                    @click=${() => this._stepLightbox(1)}
                  >
                    <span>${this._t("next")}</span>
                    <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                  </button>
                </div>`
              : nothing
          }
        </div>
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
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${this._t("load_error")} ${this._widget.error}</span>
            </span>
            <button
              type="button"
              class="kc-retry-btn"
              data-action="retry"
              @click=${this._widget.retry}
            >
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              ${this._t("retry")}
            </button>
          </div>
        </ha-card>
      `;
    }

    if (!data?.found) {
      return html`
        <ha-card class="is-chrome-state">
          <div class="kc-empty-state">
            <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
            <span>${data?.empty_message || this._t("not_found")}</span>
          </div>
        </ha-card>
      `;
    }

    const cameras = data.cameras || [];
    const activeCam = resolveActiveCamera(cameras, this._selectedCameraId);
    if (!activeCam) {
      return html`
        <ha-card class="is-chrome-state">
          <div class="kc-empty-state">
            <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("no_camera")}</span>
          </div>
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
                    <div class="cam-meta-row kc-tabular">
                      <span>${lastPhotoLabel}</span>
                      <span class="cam-meta-sep" aria-hidden="true">·</span>
                      <span data-camera-photo-count="true">
                        ${this._t("photo_count", { count: activeCam.snapshot_count, max: maxPhotos })}
                      </span>
                    </div>
                  </div>
                </div>`
              : nothing
          }

          ${
            cameras.length >= 2
              ? html`<div class="cam-tabs" role="tablist" data-camera-tabs="true">
                  ${cameras.map((cam) => {
                    const active = cam.entity_id === activeCam.entity_id;
                    return html`<button
                      type="button"
                      role="tab"
                      class="cam-tab ${active ? "is-active" : ""} ${cam.is_available ? "" : "is-unavail"}"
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
              ? this._renderCompareStage(activeCam)
              : this._renderLiveStage(data, activeCam)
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
                  class="cam-toast ${this._toast.kind === "ok" ? "is-ok" : "is-error"}"
                  role=${this._toast.kind === "error" ? "alert" : "status"}
                  data-camera-toast=${this._toast.kind}
                >
                  <span class="cam-toast-main">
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
                      class="kc-icon-btn"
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

          ${this._renderRecentStrip(activeCam)}
        </div>
        ${this._renderLightbox(activeCam)}
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-camera-card", KrautControlCameraCard);

registerCustomCard(cardMeta("kraut-control-camera-card").card);
