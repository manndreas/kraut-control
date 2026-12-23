/**
 * Pure Lit renderers for the 16:9 live/dark-protected camera stage and
 * side-by-side Today-vs-Earlier comparison stage in `custom:kraut-control-camera-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { CameraCardI18nKey } from "../../generated/i18n/camera_card.ts";
import type { CameraCardCameraItem, CameraOverviewPayload, HomeAssistant } from "../../types.ts";
import {
  canLiveViewNow,
  formatSnapshotClimate,
  isCameraAvailable,
  resolveCameraPreviewUrl,
} from "./helpers.ts";

export type CameraTranslateFn = (
  key: CameraCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface CompareStageRenderArgs {
  cam: CameraCardCameraItem;
  lang: string;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  t: CameraTranslateFn;
  onImageError: (path: string | null | undefined) => void;
}

/** Render the side-by-side Today vs. Earlier comparison panes. */
export function renderCameraCompareStage(args: CompareStageRenderArgs): TemplateResult {
  const { cam, lang, mediaUrls, isMediaFailed, t, onImageError } = args;
  const latest = cam.recent_snapshots[0];
  const earlier = cam.compare_snapshot;
  const daysApart = cam.compare_days_apart ?? 7;
  const latestFailed = Boolean(latest?.image_url && isMediaFailed?.(latest.image_url));
  const earlierFailed = Boolean(earlier?.image_url && isMediaFailed?.(earlier.image_url));
  const latestUrl = !latestFailed && latest?.image_url ? mediaUrls[latest.image_url] : undefined;
  const earlierUrl =
    !earlierFailed && earlier?.image_url ? mediaUrls[earlier.image_url] : undefined;
  const earlierClimate = earlier ? formatSnapshotClimate(earlier, lang) : "";
  const latestClimate = latest ? formatSnapshotClimate(latest, lang) : "";
  return html`
    <div class="cam-compare-grid" data-camera-compare="true">
      <div class="cam-compare-pane" data-compare-side="earlier">
        ${
          earlierUrl
            ? html`<img
                src=${earlierUrl}
                alt=${t("compare_earlier", { days: daysApart, day: earlier?.run_day ?? 1 })}
                @error=${() => onImageError(earlier?.image_url)}
              />`
            : html`<div
                class="cam-thumb-placeholder"
                data-media-failed=${earlierFailed ? "true" : nothing}
              >
                <ha-icon
                  icon=${earlierFailed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                  aria-hidden="true"
                ></ha-icon>
              </div>`
        }
        <div class="cam-compare-caption">
          <strong>${t("compare_earlier", { days: daysApart, day: earlier?.run_day ?? 1 })}</strong>
          ${
            earlierClimate
              ? html`<span class="cam-compare-climate">${earlierClimate}</span>`
              : nothing
          }
        </div>
      </div>
      <div class="cam-compare-pane" data-compare-side="latest">
        ${
          latestUrl
            ? html`<img
                src=${latestUrl}
                alt=${t("compare_latest", { day: latest?.run_day ?? 1 })}
                @error=${() => onImageError(latest?.image_url)}
              />`
            : html`<div
                class="cam-thumb-placeholder"
                data-media-failed=${latestFailed ? "true" : nothing}
              >
                <ha-icon
                  icon=${latestFailed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                  aria-hidden="true"
                ></ha-icon>
              </div>`
        }
        <div class="cam-compare-caption">
          <strong>${t("compare_latest", { day: latest?.run_day ?? 1 })}</strong>
          ${
            latestClimate
              ? html`<span class="cam-compare-climate">${latestClimate}</span>`
              : nothing
          }
        </div>
      </div>
    </div>
  `;
}

export interface LiveStageRenderArgs {
  data: CameraOverviewPayload;
  cam: CameraCardCameraItem;
  hass: HomeAssistant | null;
  allowDarkLiveOptIn: boolean;
  pageHidden: boolean;
  useNativeStream: boolean;
  camTick: number;
  camLoadedUrl: string | null;
  camLoadedEntityId: string | null;
  camErrorUrl: string | null;
  camStale: boolean;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  t: CameraTranslateFn;
  onOptInDarkLive: () => void;
  onHideDarkLive: () => void;
  onMediaError: (path: string | null | undefined) => void;
  onLiveImgLoad: (activeUrl: string, entityId: string, failedCurrent: boolean) => void;
  onLiveImgError: (liveUrl: string | null, failedCurrent: boolean, hasFallback: boolean) => void;
}

/** Render the 16:9 live, native-stream, dark-period-guarded, or unavailable stage. */
export function renderCameraLiveStage(args: LiveStageRenderArgs): TemplateResult {
  const {
    data,
    cam,
    hass,
    allowDarkLiveOptIn,
    pageHidden,
    useNativeStream,
    camTick,
    camLoadedUrl,
    camLoadedEntityId,
    camErrorUrl,
    camStale,
    mediaUrls,
    isMediaFailed,
    t,
    onOptInDarkLive,
    onHideDarkLive,
    onMediaError,
    onLiveImgLoad,
    onLiveImgError,
  } = args;

  const blockReason = data.capture_block_reason ?? null;
  const canLive = canLiveViewNow(blockReason, allowDarkLiveOptIn);

  if (!canLive) {
    const latestSnap = cam.recent_snapshots[0] ?? null;
    const latestFailed = Boolean(latestSnap?.image_url && isMediaFailed?.(latestSnap.image_url));
    const latestUrl =
      !latestFailed && latestSnap?.image_url ? mediaUrls[latestSnap.image_url] : undefined;
    const isFlowering = blockReason === "dark_period_flowering";
    return html`
      <div class="cam-stage" data-camera-stage="dark-protected" data-block-reason=${blockReason || ""}>
        ${
          latestUrl
            ? html`<img
                class="cam-stage-img is-dimmed"
                src=${latestUrl}
                alt=""
                @error=${() => onMediaError(latestSnap?.image_url)}
              />`
            : nothing
        }
        <div class="cam-dark-overlay">
          <span class="kc-chip cam-dark-badge">
            <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
            <span>${t("dark_period_title")}</span>
          </span>
          <p class="cam-dark-desc">
            ${isFlowering ? t("dark_period_flowering_desc") : t("dark_period_desc")}
          </p>
          ${
            latestSnap && !latestFailed
              ? html`<span class="cam-dark-sub">${t("dark_last_snapshot_label")}</span>`
              : nothing
          }
          ${
            !isFlowering && blockReason === "dark_period"
              ? html`<button
                  type="button"
                  class="kc-btn-secondary cam-dark-optin-btn"
                  data-action="opt-in-dark-live"
                  @click=${onOptInDarkLive}
                >
                  <ha-icon icon="mdi:eye-outline" aria-hidden="true"></ha-icon>
                  <span>${t("show_live_anyway")}</span>
                </button>`
              : nothing
          }
        </div>
      </div>
    `;
  }

  const stateObj = hass?.states?.[cam.entity_id];
  if (!isCameraAvailable(cam, hass)) {
    return html`
      <div class="cam-stage" data-camera-stage="unavailable">
        <div class="cam-stage-placeholder">
          <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
          <span class="cam-stage-placeholder-title">${t("camera_unavailable")}</span>
        </div>
      </div>
    `;
  }

  const optInPill =
    allowDarkLiveOptIn && blockReason === "dark_period"
      ? html`<button
          type="button"
          class="kc-chip cam-overlay-pill"
          data-action="hide-dark-live"
          @click=${onHideDarkLive}
        >
          <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
          <span>${t("hide_live_view")}</span>
        </button>`
      : nothing;

  if (pageHidden) {
    return html`
      <div class="cam-stage" data-camera-stage="paused-hidden">
        <div class="cam-stage-placeholder">
          <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
          <span class="cam-stage-placeholder-title">${t("camera_stream_paused")}</span>
        </div>
      </div>
    `;
  }

  if (useNativeStream && hass && stateObj) {
    return html`
      <div class="cam-stage" data-camera-stage="native-stream">
        <ha-camera-stream .hass=${hass} .stateObj=${stateObj} controls muted></ha-camera-stream>
        ${
          optInPill !== nothing
            ? html`<div class="cam-overlay-top-right">${optInPill}</div>`
            : nothing
        }
      </div>
    `;
  }

  const liveUrl = resolveCameraPreviewUrl(stateObj, camTick);
  const failedCurrent = Boolean(liveUrl && camErrorUrl === liveUrl);
  const hasFallback = Boolean(camLoadedUrl && camLoadedEntityId === cam.entity_id);
  const activeUrl = failedCurrent && hasFallback ? camLoadedUrl : liveUrl;

  if (!activeUrl || (failedCurrent && !hasFallback)) {
    return html`
      <div class="cam-stage" data-camera-stage="unavailable">
        <div class="cam-stage-placeholder">
          <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
          <span class="cam-stage-placeholder-title">${t("camera_unavailable")}</span>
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
        @load=${() => onLiveImgLoad(activeUrl, cam.entity_id, failedCurrent)}
        @error=${() => onLiveImgError(liveUrl, failedCurrent, hasFallback)}
      />
      ${
        camStale || optInPill !== nothing
          ? html`<div class="cam-overlay-top-right">
              ${
                camStale
                  ? html`<span class="kc-chip is-compact cam-overlay-pill" data-camera-stale="true">
                      <ha-icon icon="mdi:camera-timer" aria-hidden="true"></ha-icon>
                      <span>${t("camera_stale")}</span>
                    </span>`
                  : nothing
              }
              ${optInPill}
            </div>`
          : nothing
      }
    </div>
  `;
}
