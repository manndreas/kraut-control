/**
 * Pure Lit renderers for the recent 6-photo thumbnail strip and top-layer
 * native `<dialog>` lightbox in `custom:kraut-control-camera-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { renderMediaLightbox } from "../../components/media_lightbox.ts";
import type { CameraCardCameraItem, CameraCardSnapshotItem } from "../../types.ts";
import { type CameraLightboxState, formatJournalTimestamp } from "./helpers.ts";
import type { CameraTranslateFn } from "./render_stage.ts";

export interface RecentStripRenderArgs {
  cam: CameraCardCameraItem;
  lang: string;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  t: CameraTranslateFn;
  onOpenSnapshot: (snap: CameraCardSnapshotItem, index: number) => void;
  onMediaError: (path: string | null | undefined) => void;
}

/** Render the 6-photo recent snapshot thumbnail strip. */
export function renderCameraRecentStrip(
  args: RecentStripRenderArgs,
): TemplateResult | typeof nothing {
  const { cam, lang, mediaUrls, isMediaFailed, t, onOpenSnapshot, onMediaError } = args;
  const snaps = cam.recent_snapshots || [];
  if (snaps.length === 0) return nothing;
  return html`
    <ul
      class="cam-strip"
      aria-label=${t("recent_strip_label")}
      data-camera-strip="true"
    >
      ${snaps.map((snap, idx) => {
        const failed = Boolean(snap.image_url && isMediaFailed?.(snap.image_url));
        const resolvedUrl = !failed && snap.image_url ? mediaUrls[snap.image_url] : undefined;
        const phaseText = snap.phase_label || snap.phase;
        const baseTitle = phaseText
          ? t("day_phase", { day: snap.run_day, phase: phaseText })
          : t("day_short", { day: snap.run_day });
        const ts = formatJournalTimestamp(snap.captured_at, lang);
        const labelParts = [baseTitle];
        if (ts) labelParts.push(ts);
        if (snap.starred) labelParts.push(t("starred_label"));
        return html`
          <li class="cam-strip-item">
            <button
              type="button"
              class="cam-thumb-btn"
              data-strip-index=${String(idx)}
              aria-label=${labelParts.join(" · ")}
              @click=${() => onOpenSnapshot(snap, idx)}
            >
              ${
                resolvedUrl
                  ? html`<img
                      src=${resolvedUrl}
                      alt=""
                      loading="lazy"
                      @error=${() => onMediaError(snap.image_url)}
                    />`
                  : html`<span
                      class="cam-thumb-placeholder"
                      data-media-failed=${failed ? "true" : nothing}
                    >
                      <ha-icon
                        icon=${failed ? "mdi:image-broken-variant" : "mdi:image-outline"}
                        aria-hidden="true"
                      ></ha-icon>
                    </span>`
              }
              <span class="cam-thumb-day">${t("day_badge", { day: snap.run_day })}</span>
              ${
                snap.starred
                  ? html`<span class="cam-thumb-star" aria-hidden="true">
                      <ha-icon icon="mdi:star"></ha-icon>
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
  const canNav = lb.kind === "snapshot" && cam.recent_snapshots.length > 1;

  return renderMediaLightbox({
    dialogClass: "cam-lightbox",
    cameraLightboxAttr: true,
    titleId: "cam-lb-title",
    title: lb.title,
    subtitle: lb.subtitle || null,
    closeLabel: t("close"),
    onClose,
    topSlot: errorText
      ? html`<div
          class="kc-alert is-error cam-lb-alert"
          role="alert"
          data-lightbox-action-error="true"
        >
          <span class="kc-alert-body">
            <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
            <span>${errorText}</span>
          </span>
          <button
            type="button"
            class="kc-alert-dismiss"
            aria-label=${t("dismiss")}
            @click=${() => onDismissError?.()}
          >
            <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
          </button>
        </div>`
      : nothing,
    headerActions: html`
      ${
        lb.kind === "snapshot" && lb.filePath
          ? html`<button
              type="button"
              class="kc-icon-btn cam-lb-star ${lb.starred ? "is-starred" : ""}"
              data-lightbox-star="true"
              aria-pressed=${lb.starred ? "true" : "false"}
              aria-label=${lb.starred ? t("unstar_photo") : t("star_photo")}
              title=${lb.starred ? t("unstar_photo") : t("star_photo")}
              ?disabled=${updatingStar || Boolean(starDisabled)}
              @click=${onToggleStar}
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
              @click=${onOpenJournal}
            >
              <ha-icon icon="mdi:notebook-outline" aria-hidden="true"></ha-icon>
              <span>${t("open_journal")}</span>
            </button>`
          : nothing
      }
    `,
    mediaPath: lb.path,
    mediaSrc: mediaUrls[lb.path],
    mediaFailed,
    mediaErrorLabel: t("media_load_error"),
    retryLabel: t("retry"),
    stageClass: "cam-lb-stage",
    placeholderIcon: lb.kind === "timelapse" ? "mdi:loading" : "mdi:camera-outline",
    placeholderSpin: lb.kind === "timelapse",
    placeholderText: lb.kind === "timelapse" ? t("timelapse_generating") : null,
    onImageError,
    onRetryMedia,
    bottomSlot: lb.note ? html`<p class="kc-lb-note">${lb.note}</p>` : nothing,
    nav: canNav
      ? {
          currentIndex: lb.snapshotIndex ?? 0,
          totalCount: cam.recent_snapshots.length,
          prevLabel: t("prev"),
          nextLabel: t("next"),
          onStep: (delta) => onStep(delta < 0 ? -1 : 1),
        }
      : null,
  });
}
