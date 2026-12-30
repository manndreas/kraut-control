/**
 * Pure Lit renderers for the 16:9 live/dark-protected camera stage and
 * side-by-side Today-vs-Earlier comparison stage in `custom:kraut-control-camera-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { CameraCardI18nKey } from "../../generated/i18n/camera_card.ts";
import type {
  CameraCaptureBlockReason,
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  HassEntityState,
  HomeAssistant,
} from "../../types.ts";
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
  onOpenCompare?: (side: "earlier" | "latest") => void;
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
  onNativeStreamError?: () => void;
}

const _DEFAULT_COMPARE_DAYS_APART = 7;

// Match ASCII HA `camera.<object_id>` without `/u` so non-ASCII case folds cannot pass.
const _CAMERA_ENTITY_RE = /^camera\.[a-z0-9_]+$/i;

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// WHATWG URL stripping (\t/\n/\r) or slash normalization (\) cannot forge an external host or scheme.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_MEDIA_SRC_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject percent-encoded ASCII control chars after path decoding
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
// Require http(s):// with a non-empty, userinfo-free authority to block credential URLs.
const _ABSOLUTE_HTTP_URL_RE = /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i;
// Allow raster data URLs only; exclude image/svg+xml and text/html active content.
const _SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;
const _UNSAFE_BLOB_SCHEME_RE = /^blob:(?:javascript|data|vbscript):/i;

interface ResolvedSnapshotMedia {
  path: string | null;
  url: string | null;
  failed: boolean;
}

interface EffectiveBlockState {
  rawForGuard: CameraCaptureBlockReason | null | undefined;
  normalized: string;
  isFlowering: boolean;
}

function _normalizeEntityId(raw: string | null | undefined): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

function _isReadOnlyOnPrototype(proto: object | null, prop: string): boolean {
  let current = proto;
  while (current !== null && current !== HTMLElement.prototype) {
    const desc = Object.getOwnPropertyDescriptor(current, prop);
    if (desc !== undefined) {
      // Strict-mode property assignment throws on getter-only accessors or non-writable fields.
      return desc.set === undefined && (desc.get !== undefined || desc.writable === false);
    }
    current = Object.getPrototypeOf(current) as object | null;
  }
  return false;
}

/**
 * Return true when Home Assistant's `<ha-camera-stream>` element is registered
 * and still accepts `.hass` and `.stateObj` property assignments.
 */
export function isNativeCameraStreamSupported(): boolean {
  if (typeof customElements === "undefined" || typeof customElements.get !== "function") {
    return false;
  }
  const ctor = customElements.get("ha-camera-stream");
  if (typeof ctor !== "function") {
    return false;
  }
  const proto: object | null =
    typeof ctor.prototype === "object" && ctor.prototype !== null ? ctor.prototype : null;
  return !_isReadOnlyOnPrototype(proto, "hass") && !_isReadOnlyOnPrototype(proto, "stateObj");
}

function _lookupEntityState(
  states: HomeAssistant["states"] | null | undefined,
  entityId: string,
  normalizedId: string,
): HassEntityState | undefined {
  if (!states || typeof states !== "object") return undefined;
  // Own-property lookups prevent prototype keys (e.g. "toString", "constructor") from resolving.
  const direct = Object.hasOwn(states, entityId) ? states[entityId] : undefined;
  if (direct != null) return direct;
  if (normalizedId !== entityId && Object.hasOwn(states, normalizedId)) {
    return states[normalizedId];
  }
  return undefined;
}

function _hasUnsafePath(rawPath: string): boolean {
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return true;
    }
    if (
      _CONTROL_CHARS_RE.test(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return true;
    }
  }
  return false;
}

function _resolveSafeMediaSrc(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || _UNSAFE_MEDIA_SRC_RE.test(trimmed)) return null;

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return null;
    const qIdx = trimmed.search(/[?#]/);
    const rawPath = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
    return rawPath.length >= 2 && !_hasUnsafePath(rawPath) ? trimmed : null;
  }

  if (/^blob:/i.test(trimmed)) {
    return trimmed.length > 5 && !_UNSAFE_BLOB_SCHEME_RE.test(trimmed) ? trimmed : null;
  }

  if (_ABSOLUTE_HTTP_URL_RE.test(trimmed)) {
    const qIdx = trimmed.search(/[?#]/);
    const beforeQuery = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
    const pathStart = beforeQuery.indexOf("/", beforeQuery.indexOf("://") + 3);
    const rawPath = pathStart === -1 ? "" : beforeQuery.slice(pathStart);
    if (_hasUnsafePath(rawPath)) return null;
    try {
      new URL(trimmed);
      return trimmed;
    } catch {
      return null;
    }
  }

  if (_SAFE_RASTER_DATA_URL_RE.test(trimmed)) {
    return trimmed;
  }

  return null;
}

function _resolveSnapshotMedia(
  snap: CameraCardSnapshotItem | null | undefined,
  mediaUrls: Readonly<Record<string, string>> | null | undefined,
  isMediaFailed?: (path: string | null | undefined) => boolean,
): ResolvedSnapshotMedia {
  const rawPath =
    typeof snap?.image_url === "string" && snap.image_url.trim() ? snap.image_url : null;
  if (!rawPath) {
    return { path: null, url: null, failed: false };
  }
  if (isMediaFailed?.(rawPath)) {
    return { path: rawPath, url: null, failed: true };
  }
  // Own-property check prevents prototype keys (e.g. "toString") from leaking into <img src>.
  if (!mediaUrls || typeof mediaUrls !== "object" || !Object.hasOwn(mediaUrls, rawPath)) {
    return { path: rawPath, url: null, failed: false };
  }
  const rawUrl = mediaUrls[rawPath];
  const trimmedUrl = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmedUrl) {
    return { path: rawPath, url: null, failed: false };
  }
  const safeUrl = _resolveSafeMediaSrc(trimmedUrl);
  if (!safeUrl) {
    return { path: rawPath, url: null, failed: true };
  }
  return { path: rawPath, url: safeUrl, failed: false };
}

function _latestSnapshot(
  snapshots: readonly CameraCardSnapshotItem[] | null | undefined,
): CameraCardSnapshotItem | null {
  if (!Array.isArray(snapshots)) return null;
  return snapshots.find((snap): snap is CameraCardSnapshotItem => snap != null) ?? null;
}

function _normalizePositiveInt(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const rounded = Math.round(value);
  return rounded >= 1 ? rounded : fallback;
}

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
    // Non-string reasons fail closed via canLiveViewNow(); escalate copy when flowering guard is active.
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

function _renderComparePane(args: {
  side: "earlier" | "latest";
  snap: CameraCardSnapshotItem | null;
  caption: string;
  fallbackAlt: string;
  mediaErrorLabel: string;
  lang: string;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  onImageError: (path: string | null | undefined) => void;
  onOpenCompare?: (side: "earlier" | "latest") => void;
}): TemplateResult {
  const {
    side,
    snap,
    caption,
    fallbackAlt,
    mediaErrorLabel,
    lang,
    mediaUrls,
    isMediaFailed,
    onImageError,
    onOpenCompare,
  } = args;
  const media = _resolveSnapshotMedia(snap, mediaUrls, isMediaFailed);
  const climate = snap ? formatSnapshotClimate(snap, lang) : "";
  const cleanCaption = caption.trim();
  const imgAlt = cleanCaption || fallbackAlt;
  const failedLabel = media.failed ? mediaErrorLabel : "";

  if (onOpenCompare && media.path) {
    const fallbackBtnLabel = !cleanCaption
      ? [fallbackAlt, failedLabel].filter(Boolean).join(" · ")
      : "";
    return html`
      <button
        type="button"
        class="cam-compare-pane"
        data-compare-side=${side}
        aria-label=${fallbackBtnLabel || nothing}
        @click=${() => onOpenCompare(side)}
      >
        ${
          media.url
            ? html`<img
                src=${media.url}
                alt=""
                decoding="async"
                @error=${() => onImageError(media.path)}
              />`
            : html`<span
                class="cam-thumb-placeholder"
                data-media-failed=${media.failed ? "true" : nothing}
              >
                <ha-icon
                  icon=${media.failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                  aria-hidden="true"
                ></ha-icon>
                ${
                  cleanCaption && failedLabel
                    ? html`<span class="kc-sr-only">${failedLabel}</span>`
                    : nothing
                }
              </span>`
        }
        <span class="cam-compare-caption">
          <strong>${caption}</strong>
          ${climate ? html`<span class="cam-compare-climate">${climate}</span>` : nothing}
        </span>
      </button>
    `;
  }

  return html`
    <div class="cam-compare-pane" data-compare-side=${side}>
      ${
        media.url
          ? html`<img
              src=${media.url}
              alt=${imgAlt}
              decoding="async"
              @error=${() => onImageError(media.path)}
            />`
          : html`<div
              class="cam-thumb-placeholder"
              role=${failedLabel ? "img" : nothing}
              aria-label=${failedLabel || nothing}
              data-media-failed=${media.failed ? "true" : nothing}
            >
              <ha-icon
                icon=${media.failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                aria-hidden="true"
              ></ha-icon>
            </div>`
      }
      <div class="cam-compare-caption">
        <strong>${caption}</strong>
        ${climate ? html`<span class="cam-compare-climate">${climate}</span>` : nothing}
      </div>
    </div>
  `;
}

/** Render the side-by-side Today vs. Earlier comparison panes. */
export function renderCameraCompareStage(args: CompareStageRenderArgs): TemplateResult {
  const { cam, lang, mediaUrls, isMediaFailed, t, onImageError, onOpenCompare } = args;
  const latest = _latestSnapshot(cam.recent_snapshots);
  const earlier = cam.compare_snapshot ?? null;
  const daysApart = _normalizePositiveInt(cam.compare_days_apart, _DEFAULT_COMPARE_DAYS_APART);
  const earlierDay = _normalizePositiveInt(earlier?.run_day, 1);
  const latestDay = _normalizePositiveInt(latest?.run_day, 1);
  const mediaErrorLabel = t("media_load_error").trim();
  const fallbackAlt = t("heading");

  return html`
    <div class="cam-compare-grid" data-camera-compare="true">
      ${_renderComparePane({
        side: "earlier",
        snap: earlier,
        caption: t("compare_earlier", { days: daysApart, day: earlierDay }),
        fallbackAlt,
        mediaErrorLabel,
        lang,
        mediaUrls,
        isMediaFailed,
        onImageError,
        onOpenCompare,
      })}
      ${_renderComparePane({
        side: "latest",
        snap: latest,
        caption: t("compare_latest", { day: latestDay }),
        fallbackAlt,
        mediaErrorLabel,
        lang,
        mediaUrls,
        isMediaFailed,
        onImageError,
        onOpenCompare,
      })}
    </div>
  `;
}

function _renderStagePlaceholder(
  stage: "unavailable" | "paused-hidden",
  icon: string,
  title: string,
  optInPill: TemplateResult | typeof nothing = nothing,
): TemplateResult {
  return html`
    <div class="cam-stage" data-camera-stage=${stage}>
      <div class="cam-stage-placeholder">
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span class="cam-stage-placeholder-title">${title}</span>
      </div>
      ${
        optInPill !== nothing
          ? html`<div class="cam-overlay-top-right">${optInPill}</div>`
          : nothing
      }
    </div>
  `;
}

function _renderDarkProtectedStage(args: {
  block: EffectiveBlockState;
  latestMedia: ResolvedSnapshotMedia;
  t: CameraTranslateFn;
  onOptInDarkLive: () => void;
  onMediaError: (path: string | null | undefined) => void;
}): TemplateResult {
  const { block, latestMedia, t, onOptInDarkLive, onMediaError } = args;
  return html`
    <div
      class="cam-stage"
      data-camera-stage="dark-protected"
      data-block-reason=${block.normalized || nothing}
    >
      ${
        latestMedia.url
          ? html`<img
              class="cam-stage-img is-dimmed"
              src=${latestMedia.url}
              alt=""
              decoding="async"
              @error=${() => onMediaError(latestMedia.path)}
            />`
          : nothing
      }
      <div class="cam-dark-overlay">
        <span class="kc-chip cam-dark-badge">
          <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
          <span>${t("dark_period_title")}</span>
        </span>
        <p class="cam-dark-desc">
          ${block.isFlowering ? t("dark_period_flowering_desc") : t("dark_period_desc")}
        </p>
        ${
          latestMedia.url
            ? html`<span class="cam-dark-sub">${t("dark_last_snapshot_label")}</span>`
            : nothing
        }
        ${
          // Flowering and guarded dark periods already escalate to "dark_period_flowering" above.
          block.normalized === "dark_period"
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
    onNativeStreamError,
  } = args;

  const block = _resolveEffectiveBlockReason(data);
  if (!canLiveViewNow(block.rawForGuard, allowDarkLiveOptIn)) {
    const latestSnap = _latestSnapshot(cam.recent_snapshots);
    const latestMedia = _resolveSnapshotMedia(latestSnap, mediaUrls, isMediaFailed);
    return _renderDarkProtectedStage({
      block,
      latestMedia,
      t,
      onOptInDarkLive,
      onMediaError,
    });
  }

  const optInPill =
    allowDarkLiveOptIn === true && block.normalized === "dark_period"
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

  if (!isCameraAvailable(cam, hass)) {
    return _renderStagePlaceholder(
      "unavailable",
      "mdi:camera-off-outline",
      t("camera_unavailable"),
      optInPill,
    );
  }

  if (pageHidden) {
    return _renderStagePlaceholder(
      "paused-hidden",
      "mdi:pause-circle-outline",
      t("camera_stream_paused"),
    );
  }

  const trimmedCamId = cam.entity_id.trim();
  const normalizedCamId = trimmedCamId.toLowerCase();
  const stateObj = _lookupEntityState(hass?.states, cam.entity_id, normalizedCamId);

  if (
    useNativeStream === true &&
    hass &&
    stateObj &&
    _CAMERA_ENTITY_RE.test(trimmedCamId) &&
    isNativeCameraStreamSupported()
  ) {
    return html`
      <div class="cam-stage" data-camera-stage="native-stream">
        <ha-camera-stream
          .hass=${hass}
          .stateObj=${stateObj}
          controls
          muted
          @error=${() => onNativeStreamError?.()}
        ></ha-camera-stream>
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
  const safeFallbackUrl = _resolveSafeMediaSrc(camLoadedUrl);
  const hasFallback = Boolean(
    safeFallbackUrl && _normalizeEntityId(camLoadedEntityId) === normalizedCamId,
  );
  const activeUrl = failedCurrent ? (hasFallback ? safeFallbackUrl : null) : liveUrl;

  if (!activeUrl) {
    return _renderStagePlaceholder(
      "unavailable",
      "mdi:camera-off-outline",
      t("camera_unavailable"),
      optInPill,
    );
  }

  const isStale = camStale === true;
  const liveAlt = (typeof cam.label === "string" ? cam.label.trim() : "") || t("heading");

  return html`
    <div class="cam-stage" data-camera-stage="live-preview">
      <img
        class="cam-stage-img"
        src=${activeUrl}
        alt=${liveAlt}
        decoding="async"
        @load=${() => onLiveImgLoad(activeUrl, cam.entity_id, failedCurrent)}
        @error=${() => onLiveImgError(liveUrl, failedCurrent, hasFallback)}
      />
      ${
        isStale || optInPill !== nothing
          ? html`<div class="cam-overlay-top-right">
              ${
                isStale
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
