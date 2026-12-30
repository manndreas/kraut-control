/**
 * Pure Lit renderers for the recent 6-photo thumbnail strip and top-layer
 * native `<dialog>` lightbox in `custom:kraut-control-camera-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { renderMediaLightbox } from "../../components/media_lightbox.ts";
import type { CameraCardCameraItem, CameraCardSnapshotItem } from "../../types.ts";
import { renderDismissibleAlert } from "../shared.ts";
import { type CameraLightboxState, formatJournalTimestamp } from "./helpers.ts";
import type { CameraTranslateFn } from "./render_stage.ts";

export interface RecentStripRenderArgs {
  cam: CameraCardCameraItem;
  lang: string;
  mediaUrls: Readonly<Record<string, string>>;
  activeIndex?: number | null;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  t: CameraTranslateFn;
  onOpenSnapshot: (snap: CameraCardSnapshotItem, index: number) => void;
  onMediaError: (path: string | null | undefined) => void;
}

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// WHATWG URL stripping (\t/\n/\r) or slash normalization (\) cannot forge an external host or scheme.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_MEDIA_SRC_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject percent-encoded ASCII control chars after path decoding
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const _UNSAFE_BLOB_SCHEME_RE = /^blob:(?:javascript|data|vbscript|file):/i;

interface ResolvedMediaEntry {
  path: string | null;
  url: string | null;
  failed: boolean;
}

interface CollectedSnapshots {
  items: CameraCardSnapshotItem[];
  compacted: boolean;
}

function _cleanText(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

function _normalizeRunDay(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 1 ? rounded : null;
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

function _resolveSafeMediaSrc(trimmed: string): string | null {
  if (_UNSAFE_MEDIA_SRC_RE.test(trimmed)) return null;

  // Strip and lightbox media comes exclusively from MediaLoaderController (blob: or same-origin / paths),
  // so external origins, data:, javascript:, and dot-segment traversals are rejected outright.
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return null;
    const qIdx = trimmed.search(/[?#]/);
    const rawPath = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
    return rawPath.length >= 2 && !_hasUnsafePath(rawPath) ? trimmed : null;
  }

  if (/^blob:/i.test(trimmed)) {
    return trimmed.length > 5 && !_UNSAFE_BLOB_SCHEME_RE.test(trimmed) ? trimmed : null;
  }

  return null;
}

function _resolveMediaEntry(
  rawPathInput: unknown,
  mediaUrls: Readonly<Record<string, string>> | null | undefined,
  failedOrCheck: boolean | ((path: string | null | undefined) => boolean) | undefined,
): ResolvedMediaEntry {
  const rawPath = typeof rawPathInput === "string" && rawPathInput.trim() ? rawPathInput : null;
  if (!rawPath) {
    return { path: null, url: null, failed: failedOrCheck === true };
  }
  const explicitFailed =
    typeof failedOrCheck === "function" ? failedOrCheck(rawPath) === true : failedOrCheck === true;
  if (explicitFailed) {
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

function _collectSnapshots(
  snapshots: readonly CameraCardSnapshotItem[] | null | undefined,
): CollectedSnapshots {
  if (!Array.isArray(snapshots)) return { items: [], compacted: false };
  const items: CameraCardSnapshotItem[] = [];
  for (let i = 0; i < snapshots.length; i += 1) {
    const snap = snapshots[i];
    if (snap && typeof snap === "object" && !Array.isArray(snap)) {
      items.push(snap);
    }
  }
  return { items, compacted: items.length < snapshots.length };
}

function _buildStripThumbLabel(
  snap: CameraCardSnapshotItem,
  runDay: number | null,
  lang: string,
  mediaFailed: boolean,
  mediaErrorLabel: string,
  t: CameraTranslateFn,
): string {
  const phaseText = _cleanText(snap.phase_label) || _cleanText(snap.phase);
  const rawTitle =
    runDay !== null
      ? phaseText
        ? t("day_phase", { day: runDay, phase: phaseText })
        : t("day_short", { day: runDay })
      : phaseText || t("heading");
  const baseTitle = _cleanText(rawTitle) || _cleanText(t("heading"));
  const capturedAt = _cleanText(snap.captured_at);
  const ts = capturedAt ? formatJournalTimestamp(capturedAt, lang) : "";
  const labelParts: string[] = [];
  if (baseTitle) labelParts.push(baseTitle);
  if (ts) labelParts.push(ts);
  if (snap.starred === true) {
    const starredLabel = _cleanText(t("starred_label"));
    if (starredLabel) labelParts.push(starredLabel);
  }
  if (mediaFailed && mediaErrorLabel) {
    labelParts.push(mediaErrorLabel);
  }
  return labelParts.join(" · ");
}

function _collectCompareSnapshots(
  cam: CameraCardCameraItem | null | undefined,
): CameraCardSnapshotItem[] {
  const items: CameraCardSnapshotItem[] = [];
  const earlier =
    cam?.compare_snapshot &&
    typeof cam.compare_snapshot === "object" &&
    !Array.isArray(cam.compare_snapshot)
      ? cam.compare_snapshot
      : null;
  if (earlier && _cleanText(earlier.image_url)) {
    items.push(earlier);
  }
  const { items: recent } = _collectSnapshots(cam?.recent_snapshots);
  const latest = recent[0] ?? null;
  if (latest && _cleanText(latest.image_url)) {
    items.push(latest);
  }
  return items;
}

function _resolveCompareNavIndex(
  lb: CameraLightboxState,
  compareSnaps: readonly CameraCardSnapshotItem[],
): number {
  if (typeof lb.snapshotIndex === "number" && Number.isFinite(lb.snapshotIndex)) {
    return Math.trunc(lb.snapshotIndex);
  }
  if (lb.compareSide === "latest") {
    return Math.max(0, compareSnaps.length - 1);
  }
  return 0;
}

function _resolveLightboxNavIndex(
  lb: CameraLightboxState,
  validSnaps: readonly CameraCardSnapshotItem[],
  compacted: boolean,
): number {
  // When nullish/sparse entries were compacted out, re-locate the active snapshot by identity so
  // the "N / M" counter stays aligned with the compacted total rather than raw array indices.
  if (compacted) {
    const lbFilePath = _cleanText(lb.filePath);
    if (lbFilePath) {
      const byFile = validSnaps.findIndex((snap) => _cleanText(snap.file_path) === lbFilePath);
      if (byFile !== -1) return byFile;
    }
    const lbPath = _cleanText(lb.path);
    if (lbPath) {
      const byUrl = validSnaps.findIndex((snap) => _cleanText(snap.image_url) === lbPath);
      if (byUrl !== -1) return byUrl;
    }
  }
  if (typeof lb.snapshotIndex === "number" && Number.isFinite(lb.snapshotIndex)) {
    return Math.trunc(lb.snapshotIndex);
  }
  return 0;
}

function _renderStarButton(
  isStarred: boolean,
  disabled: boolean,
  t: CameraTranslateFn,
  onToggleStar: () => void,
): TemplateResult {
  const label = _cleanText(isStarred ? t("unstar_photo") : t("star_photo"));
  return html`<button
    type="button"
    class="kc-icon-btn cam-lb-star ${isStarred ? "is-starred" : ""}"
    data-lightbox-star="true"
    aria-pressed=${isStarred ? "true" : "false"}
    aria-label=${label || nothing}
    title=${label || nothing}
    ?disabled=${disabled}
    @click=${onToggleStar}
  >
    <ha-icon
      icon=${isStarred ? "mdi:star" : "mdi:star-outline"}
      aria-hidden="true"
    ></ha-icon>
  </button>`;
}

/** Render the 6-photo recent snapshot thumbnail strip. */
export function renderCameraRecentStrip(
  args: RecentStripRenderArgs,
): TemplateResult | typeof nothing {
  const { cam, lang, mediaUrls, activeIndex, isMediaFailed, t, onOpenSnapshot, onMediaError } =
    args;
  const { items: snaps } = _collectSnapshots(cam?.recent_snapshots);
  if (snaps.length === 0) return nothing;
  const stripLabel = _cleanText(t("recent_strip_label"));
  const mediaErrorLabel = _cleanText(t("media_load_error"));
  return html`
    <ul
      class="cam-strip"
      role="list"
      aria-label=${stripLabel || nothing}
      data-camera-strip="true"
    >
      ${snaps.map((snap, idx) => {
        const media = _resolveMediaEntry(snap.image_url, mediaUrls, isMediaFailed);
        const runDay = _normalizeRunDay(snap.run_day);
        const isStarred = snap.starred === true;
        const thumbLabel = _buildStripThumbLabel(
          snap,
          runDay,
          lang,
          media.failed,
          mediaErrorLabel,
          t,
        );
        return html`
          <li class="cam-strip-item">
            <button
              type="button"
              class="cam-thumb-btn"
              data-strip-index=${String(idx)}
              aria-current=${activeIndex === idx ? "true" : nothing}
              aria-label=${thumbLabel || nothing}
              @click=${() => onOpenSnapshot(snap, idx)}
            >
              ${
                media.url
                  ? html`<img
                      src=${media.url}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      @error=${() => onMediaError(media.path)}
                    />`
                  : html`<span
                      class="cam-thumb-placeholder"
                      data-media-failed=${media.failed ? "true" : nothing}
                    >
                      <ha-icon
                        icon=${media.failed ? "mdi:image-broken-variant" : "mdi:image-outline"}
                        aria-hidden="true"
                      ></ha-icon>
                    </span>`
              }
              ${
                runDay !== null
                  ? html`<span class="cam-thumb-day" aria-hidden="true">${t("day_badge", { day: runDay })}</span>`
                  : nothing
              }
              ${
                isStarred
                  ? html`<span class="cam-thumb-star" aria-hidden="true">
                      <ha-icon icon="mdi:star" aria-hidden="true"></ha-icon>
                    </span>`
                  : nothing
              }
            </button>
          </li>
        `;
      })}
    </ul>
  `;
}

export interface CameraLightboxRenderArgs {
  cam: CameraCardCameraItem;
  lightbox: CameraLightboxState | null;
  mediaUrls: Readonly<Record<string, string>>;
  mediaFailed: boolean;
  updatingStar: boolean;
  starDisabled?: boolean;
  errorText?: string | null;
  hasJournal: boolean;
  t: CameraTranslateFn;
  onToggleStar: () => void;
  onDismissError?: () => void;
  onOpenJournal: () => void;
  onClose: () => void;
  onImageError: (path: string) => void;
  onRetryMedia: (path: string) => void;
  onStep: (delta: -1 | 1) => void;
}

/** Render the camera snapshot/timelapse top-layer `<dialog>` lightbox. */
export function renderCameraLightbox(
  args: CameraLightboxRenderArgs,
): TemplateResult | typeof nothing {
  const {
    cam,
    lightbox: lb,
    mediaUrls,
    mediaFailed,
    updatingStar,
    starDisabled,
    errorText,
    hasJournal,
    t,
    onToggleStar,
    onDismissError,
    onOpenJournal,
    onClose,
    onImageError,
    onRetryMedia,
    onStep,
  } = args;
  if (!lb) return nothing;

  const isSnapshot = lb.kind === "snapshot";
  const isTimelapse = lb.kind === "timelapse";
  const isCompare = isSnapshot && lb.source === "compare";
  const compareSnaps = isCompare ? _collectCompareSnapshots(cam) : [];
  const { items: validSnaps, compacted } = isCompare
    ? { items: [] as CameraCardSnapshotItem[], compacted: false }
    : _collectSnapshots(cam?.recent_snapshots);
  const navTotalCount = isCompare ? compareSnaps.length : validSnaps.length;
  const canNav = isSnapshot && navTotalCount > 1;
  const media = _resolveMediaEntry(lb.path, mediaUrls, mediaFailed === true);
  const title =
    _cleanText(lb.title) ||
    (isTimelapse ? _cleanText(t("timelapse_title")) : _cleanText(t("heading")));
  const subtitle = _cleanText(lb.subtitle) || null;
  const cleanError = _cleanText(errorText);
  const note = _cleanText(lb.note);
  const showStar = isSnapshot && Boolean(_cleanText(lb.entryId));
  const showJournal = hasJournal === true;
  const isStarred = lb.starred === true;

  return renderMediaLightbox({
    dialogClass: "cam-lightbox",
    cameraLightboxAttr: true,
    titleId: "cam-lb-title",
    title,
    subtitle,
    closeLabel: t("close"),
    onClose,
    topSlot: cleanError
      ? renderDismissibleAlert({
          message: cleanError,
          dismissLabel: t("dismiss"),
          onDismiss: () => onDismissError?.(),
          icon: "mdi:alert-outline",
          extraClass: "cam-lb-alert",
          dataLightboxError: true,
          dismissLightboxError: true,
        })
      : nothing,
    headerActions:
      showStar || showJournal
        ? html`
          ${
            showStar
              ? _renderStarButton(
                  isStarred,
                  updatingStar === true || starDisabled === true,
                  t,
                  onToggleStar,
                )
              : nothing
          }
          ${
            showJournal
              ? html`<button
                  type="button"
                  class="kc-btn-secondary"
                  data-lightbox-open-journal="true"
                  @click=${onOpenJournal}
                >
                  <ha-icon icon="mdi:notebook-outline" aria-hidden="true"></ha-icon>
                  <span>${t("open_journal")}</span>
                </button>`
              : nothing
          }
        `
        : nothing,
    mediaPath: media.path ?? "",
    mediaSrc: media.url ?? undefined,
    mediaFailed: media.failed,
    mediaErrorLabel: t("media_load_error"),
    retryLabel: t("retry"),
    stageClass: "cam-lb-stage",
    placeholderIcon: isTimelapse ? "mdi:loading" : "mdi:camera-outline",
    placeholderSpin: isTimelapse,
    placeholderText: isTimelapse ? t("timelapse_generating") : null,
    onImageError,
    onRetryMedia: media.path ? onRetryMedia : undefined,
    bottomSlot: note ? html`<p class="kc-lb-note">${note}</p>` : nothing,
    nav: canNav
      ? {
          currentIndex: isCompare
            ? _resolveCompareNavIndex(lb, compareSnaps)
            : _resolveLightboxNavIndex(lb, validSnaps, compacted),
          totalCount: navTotalCount,
          prevLabel: t("prev"),
          nextLabel: t("next"),
          onStep: (delta) => onStep(delta < 0 ? -1 : 1),
        }
      : null,
  });
}
