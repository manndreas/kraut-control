/**
 * Pure Lit chrome template helpers for `custom:kraut-control-camera-card`:
 * loading skeleton, header, multi-camera tabs, metadata row, action bar,
 * stage fullscreen trigger, and dismissible status toast.
 */

import { html, nothing, type TemplateResult } from "lit";

import { formatDashSep, isGermanLang } from "../../shared/format.ts";
import { cleanString } from "../../shared/guards.ts";
import type { CameraCardCameraItem, CameraOverviewPayload, HomeAssistant } from "../../types.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { renderDismissibleAlert } from "../shared.ts";
import { canLiveViewNow, isCameraAvailable } from "./helpers.ts";
import {
  type CameraCardTranslator,
  DEFAULT_COMPARE_DAYS_APART,
  normalizeNonNegInt,
  normalizePositiveInt,
  resolveEffectiveBlockReason,
  resolveTimelapseUrl,
} from "./state.ts";

export interface CameraToastState {
  readonly kind: "ok" | "error";
  readonly text: string;
  readonly showJournalLink?: boolean;
}

/** Render the loading skeleton card for the camera overview. */
export function renderCameraSkeleton(t: CameraCardTranslator): TemplateResult {
  return html`
    <ha-card class="is-chrome-state">
      <div class="cam-wrap" role="status" aria-busy="true" aria-label=${t("loading")}>
        <div class="kc-skel-row">
          <div class="kc-skel-box kc-skel-circle"></div>
          <div class="kc-skel-box cam-skel-row"></div>
        </div>
        <div class="kc-skel-box cam-skel-stage"></div>
      </div>
    </ha-card>
  `;
}

/** Render the optional Field Guide diagnostics drill-down chip. */
export function renderCameraDiagnosticsButton(
  hasFieldGuidePath: boolean,
  t: CameraCardTranslator,
  onOpenDiagnostics: () => void,
): TemplateResult | typeof nothing {
  if (!hasFieldGuidePath) return nothing;
  return html`
    <button
      type="button"
      class="kc-chip is-ok cam-diag-link"
      data-action="open-diagnostics"
      @click=${onOpenDiagnostics}
    >
      <ha-icon icon="mdi:stethoscope" aria-hidden="true"></ha-icon>
      <span>${t("diagnostics_btn")}</span>
      <ha-icon
        class="kc-drill-icon"
        icon="mdi:chevron-right"
        aria-hidden="true"
      ></ha-icon>
    </button>
  `;
}

/** Render the photo timestamp/counter metadata row beneath the camera stage. */
export function renderCameraMetaRow(opts: {
  lastPhotoLabel: string;
  count: number;
  maxPhotos: number;
  includeDiagnostics: boolean;
  hasFieldGuidePath: boolean;
  t: CameraCardTranslator;
  onOpenDiagnostics: () => void;
}): TemplateResult {
  return html`
    <div class="cam-meta-row kc-tabular" data-camera-meta="true">
      <span class="cam-meta-info">
        <span>${opts.lastPhotoLabel}</span>
        <span class="cam-meta-sep" aria-hidden="true">·</span>
        <span data-camera-photo-count="true">
          ${opts.t("photo_count", { count: opts.count, max: opts.maxPhotos })}
        </span>
      </span>
      ${
        opts.includeDiagnostics
          ? renderCameraDiagnosticsButton(opts.hasFieldGuidePath, opts.t, opts.onOpenDiagnostics)
          : nothing
      }
    </div>
  `;
}

/** Render the camera card Material 3 header with availability/dark-guard tone and phase chip. */
export function renderCameraHeader(opts: {
  data: CameraOverviewPayload;
  activeCam: CameraCardCameraItem;
  hass: HomeAssistant | null | undefined;
  allowDarkLiveOptIn: boolean;
  hasFieldGuidePath: boolean;
  t: CameraCardTranslator;
  onOpenDiagnostics: () => void;
}): TemplateResult {
  const { data, activeCam, hass, allowDarkLiveOptIn, hasFieldGuidePath, t, onOpenDiagnostics } =
    opts;
  const phaseText = cleanString(data.phase_label) || cleanString(data.phase);
  const runDay = normalizePositiveInt(data.run_day);
  const headingText = cleanString(activeCam.label) || t("heading");
  const block = resolveEffectiveBlockReason(data);
  const camAvailable = isCameraAvailable(activeCam, hass);
  const darkProtected = !canLiveViewNow(block.rawForGuard, allowDarkLiveOptIn);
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
                ? t("day_phase", { day: runDay, phase: phaseText })
                : t("day_short", { day: runDay })
            }
          </span>`
        : nothing,
    trailing: renderCameraDiagnosticsButton(hasFieldGuidePath, t, onOpenDiagnostics),
  });
}

/** Render the multi-camera segmented tablist when 2+ cameras are configured. */
export function renderCameraTabs(opts: {
  cameras: readonly CameraCardCameraItem[];
  activeCam: CameraCardCameraItem;
  hass: HomeAssistant | null | undefined;
  lang: string;
  t: CameraCardTranslator;
  onSelectCamera: (entityId: string) => void;
  onTabKeyDown: (
    ev: KeyboardEvent,
    cameras: readonly CameraCardCameraItem[],
    entityId: string,
  ) => void;
}): TemplateResult | typeof nothing {
  const { cameras, activeCam, hass, lang, t, onSelectCamera, onTabKeyDown } = opts;
  if (cameras.length < 2) return nothing;
  return html`
    <div
      class="kc-segmented cam-tabs"
      role="tablist"
      aria-label=${t("camera_tabs_label")}
      data-camera-tabs="true"
    >
      ${cameras.map((cam) => {
        const active = cam.entity_id === activeCam.entity_id;
        const tabAvailable = isCameraAvailable(cam, hass);
        const tabLabel = cleanString(cam.label) || cam.entity_id;
        const tabCount = normalizeNonNegInt(cam.snapshot_count);
        return html`<button
          type="button"
          role="tab"
          tabindex=${active ? "0" : "-1"}
          class="kc-seg-btn cam-tab ${active ? "is-active" : ""} ${tabAvailable ? "" : "is-unavail"}"
          aria-selected=${active ? "true" : "false"}
          aria-label=${
            tabAvailable
              ? nothing
              : `${tabLabel} (${tabCount})${formatDashSep(lang)}${t("camera_unavailable")}`
          }
          data-camera-tab=${cam.entity_id}
          @click=${() => onSelectCamera(cam.entity_id)}
          @keydown=${(ev: KeyboardEvent) => onTabKeyDown(ev, cameras, cam.entity_id)}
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

/** Render the camera action bar (capture snapshot, compare toggle, timelapse, journal). */
export function renderCameraActions(opts: {
  data: CameraOverviewPayload;
  activeCam: CameraCardCameraItem;
  hass: HomeAssistant | null | undefined;
  snapshotCount: number;
  hasServiceTarget: boolean;
  hasCompare: boolean;
  compareMode: boolean;
  hasJournal: boolean;
  capturing: boolean;
  cooldownSec: number;
  t: CameraCardTranslator;
  onCaptureSnapshot: () => void;
  onToggleCompare: () => void;
  onOpenTimelapse: (cam: CameraCardCameraItem) => void;
  onOpenJournal: () => void;
}): TemplateResult {
  const {
    data,
    activeCam,
    hass,
    snapshotCount,
    hasServiceTarget,
    hasCompare,
    compareMode,
    hasJournal,
    capturing,
    cooldownSec,
    t,
    onCaptureSnapshot,
    onToggleCompare,
    onOpenTimelapse,
    onOpenJournal,
  } = opts;
  const block = resolveEffectiveBlockReason(data);
  const camAvailable = isCameraAvailable(activeCam, hass);
  const canCapture = data.can_capture_snapshot_now === true && block.rawForGuard === null;
  const captureBlockedTip = !canCapture
    ? block.isFlowering
      ? t("snapshot_blocked_flowering")
      : t("snapshot_blocked_dark")
    : !camAvailable
      ? t("camera_unavailable")
      : null;
  const snapshotLabel = capturing
    ? t("snapshot_capturing")
    : cooldownSec > 0
      ? t("snapshot_cooldown", { sec: cooldownSec })
      : t("snapshot_btn");
  const hasTimelapseAction = Boolean(resolveTimelapseUrl(activeCam));
  const showTimelapseHint =
    !hasTimelapseAction && data.timelapse_enabled === true && snapshotCount >= 1;
  const compareDays =
    normalizePositiveInt(activeCam.compare_days_apart) ?? DEFAULT_COMPARE_DAYS_APART;

  return html`
    <div class="cam-actions">
      <span class="cam-action-group">
        <button
          type="button"
          class="kc-btn-tonal"
          data-action="capture-snapshot"
          ?disabled=${
            !canCapture || !camAvailable || !hasServiceTarget || capturing || cooldownSec > 0
          }
          @click=${onCaptureSnapshot}
        >
          <ha-icon
            class=${capturing ? "cam-spin" : ""}
            icon=${capturing ? "mdi:loading" : "mdi:camera-plus-outline"}
            aria-hidden="true"
          ></ha-icon>
          <span class="kc-tabular">${snapshotLabel}</span>
        </button>
        ${
          captureBlockedTip
            ? html`<kc-tooltip label=${t("snapshot_btn")} text=${captureBlockedTip}></kc-tooltip>`
            : nothing
        }
      </span>

      ${
        hasCompare
          ? html`<button
              type="button"
              class="kc-btn-secondary"
              data-action="toggle-compare"
              aria-pressed=${compareMode ? "true" : "false"}
              @click=${onToggleCompare}
            >
              <ha-icon
                icon=${compareMode ? "mdi:video-outline" : "mdi:compare-horizontal"}
                aria-hidden="true"
              ></ha-icon>
              <span>
                ${compareMode ? t("compare_exit_btn") : t("compare_btn", { days: compareDays })}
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
              @click=${() => onOpenTimelapse(activeCam)}
            >
              <ha-icon icon="mdi:movie-play-outline" aria-hidden="true"></ha-icon>
              <span>${t("timelapse_btn")}</span>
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
                  <span>${t("timelapse_btn")}</span>
                </button>
                <kc-tooltip
                  label=${t("timelapse_btn")}
                  text=${t("timelapse_min_photos")}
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
              @click=${onOpenJournal}
            >
              <ha-icon icon="mdi:notebook-outline" aria-hidden="true"></ha-icon>
              <span>${t("journal_btn")}</span>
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

/** Render the floating fullscreen button on the camera stage (compare lightbox or HA more-info). */
export function renderCameraStageFullscreenBtn(opts: {
  data: CameraOverviewPayload;
  activeCam: CameraCardCameraItem;
  inCompareMode: boolean;
  compareEntriesCount: number;
  allowDarkLiveOptIn: boolean;
  lang: string;
  t: CameraCardTranslator;
  onOpenCompareLightbox: (cam: CameraCardCameraItem) => void;
  onOpenMoreInfo: (entityId: string) => void;
}): TemplateResult {
  const {
    data,
    activeCam,
    inCompareMode,
    compareEntriesCount,
    allowDarkLiveOptIn,
    lang,
    t,
    onOpenCompareLightbox,
    onOpenMoreInfo,
  } = opts;
  if (inCompareMode) {
    const compareEnlargeLabel = isGermanLang(lang)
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
        @click=${() => onOpenCompareLightbox(activeCam)}
      >
        <ha-icon icon="mdi:fullscreen" aria-hidden="true"></ha-icon>
      </button>
    `;
  }
  const block = resolveEffectiveBlockReason(data);
  const fullscreenBlocked = !canLiveViewNow(block.rawForGuard, allowDarkLiveOptIn);
  return html`
    <button
      type="button"
      class="kc-icon-btn cam-fullscreen-btn"
      data-action="open-more-info"
      aria-label=${
        fullscreenBlocked
          ? `${t("fullscreen_btn")}${formatDashSep(lang)}${t("dark_period_title")}`
          : t("fullscreen_btn")
      }
      title=${fullscreenBlocked ? t("dark_period_title") : t("fullscreen_btn")}
      ?disabled=${fullscreenBlocked}
      @click=${() => onOpenMoreInfo(activeCam.entity_id)}
    >
      <ha-icon icon="mdi:fullscreen" aria-hidden="true"></ha-icon>
    </button>
  `;
}

/** Render the dismissible snapshot capture / error toast banner. */
export function renderCameraToast(opts: {
  toast: CameraToastState | null;
  hasJournal: boolean;
  t: CameraCardTranslator;
  onDismiss: () => void;
  onOpenJournalFromToast: () => void;
}): TemplateResult | typeof nothing {
  const { toast, hasJournal, t, onDismiss, onOpenJournalFromToast } = opts;
  if (!toast) return nothing;
  return renderDismissibleAlert({
    message: toast.text,
    dismissLabel: t("dismiss"),
    onDismiss,
    tone: toast.kind,
    icon: toast.kind === "ok" ? "mdi:check-circle-outline" : "mdi:alert-outline",
    extraClass: "cam-toast",
    dataCameraToast: toast.kind,
    actionsClass: "cam-toast-actions",
    extraActions:
      toast.showJournalLink && hasJournal
        ? html`<button
            type="button"
            class="cam-toast-link"
            data-toast-open-journal="true"
            @click=${onOpenJournalFromToast}
          >
            ${t("open_journal")}
          </button>`
        : nothing,
  });
}
