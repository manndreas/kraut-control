/**
 * Header, expandable alert strip, controller status row, loading skeleton,
 * and dark-guard-safe camera preview renderers for
 * `custom:kraut-control-overview-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { resolveCameraPreviewUrl } from "../../shared/camera.ts";
import { splitTrailingWordForWrap } from "../../shared/format.ts";
import { lookupOwnState, optText } from "../../shared/guards.ts";
import { resolveAlertMeta } from "../../shared/status.ts";
import type { GrowboxOverviewPayload, HomeAssistant, OverviewAlertItem } from "../../types.ts";
import { type IconBadgeTone, iconBadgeToneClass } from "../chrome.ts";
import { navigateToLovelacePath } from "../shared.ts";
import {
  operatingModeIcon,
  resolveOverviewAlertNavPath,
  shouldPollCameraPreview,
} from "./helpers.ts";
import type { OverviewTranslate } from "./render_metrics.ts";

export interface RenderOverviewHeaderContext {
  growboxName: string;
  phase: string;
  phaseLabel: string;
  phaseDay: number;
  mode: string;
  modeLabel: string;
  isMother: boolean;
  effectiveTone: string;
  headerAction: "navigate" | "more-info" | "none";
  headerTitle: string | undefined;
  t: OverviewTranslate;
  onOpenGrowbox: () => void;
}

export interface RenderOverviewAlertStripContext {
  alerts: readonly OverviewAlertItem[];
  alertsExpanded: boolean;
  configNavPath: string | undefined;
  navigationPath: string | undefined;
  statusEntityId: string | null;
  growboxName: string | null;
  t: OverviewTranslate;
  onAlertClick: (alert: OverviewAlertItem) => void;
  onToggleExpanded: () => void;
}

export interface RenderOverviewStatusRowContext {
  statusTitle: string;
  subtitle: string;
  statusIcon: string;
  statusEid: string | null;
  prio: string | null;
  lang: string;
  fieldGuidePath: string | null | undefined;
  entryId: string | undefined;
  t: OverviewTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

export interface RenderOverviewCameraPreviewContext {
  data: GrowboxOverviewPayload;
  camEid: string;
  isDarkGuarded: boolean;
  hass: HomeAssistant | null | undefined;
  navigationPath: string | undefined;
  mediaUrls: Readonly<Record<string, string>>;
  darkSnapFailedPath: string | null;
  hasMediaFailed: (path: string) => boolean;
  camTick: number;
  camLoadedEntityId: string | null;
  camLoadedUrl: string | null;
  camErrorUrl: string | null;
  camStale: boolean;
  t: OverviewTranslate;
  onDarkSnapshotError: (snapshotPath: string) => void;
  onLiveCameraLoad: (failedCurrent: boolean, activeUrl: string, camEid: string) => void;
  onLiveCameraError: (
    failedCurrent: boolean,
    url: string | null,
    fallbackUrl: string | null,
  ) => void;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

function _hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function _hasUnsafeMediaChars(value: string): boolean {
  // Reject whitespace, backslashes, HTML-breaking quotes/angles, and C0/DEL/C1 control chars.
  return /[\s\\<>"'`]/.test(value) || _hasControlChars(value);
}

function _isSafeRootRelativeMediaPath(raw: string): boolean {
  if (!raw.startsWith("/") || raw.startsWith("//") || _hasUnsafeMediaChars(raw)) {
    return false;
  }
  const queryOrHashIdx = raw.search(/[?#]/);
  const rawPath = queryOrHashIdx === -1 ? raw : raw.slice(0, queryOrHashIdx);
  if (rawPath.length < 2) {
    return false;
  }
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (
      _hasControlChars(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Validate a hydrated snapshot `<img src>` URL (`blob:` Object URL or root-relative same-origin
 * signed API path) so untrusted or traversal URLs fail closed to the calm placeholder.
 */
export function isSafeOverviewMediaUrl(raw: unknown): raw is string {
  const trimmed = optText(raw);
  if (!trimmed || _hasUnsafeMediaChars(trimmed)) {
    return false;
  }
  if (trimmed.startsWith("/")) {
    return _isSafeRootRelativeMediaPath(trimmed);
  }
  return (
    trimmed.startsWith("blob:") &&
    trimmed.length > 5 &&
    !/^blob:(?:javascript|data|vbscript):/i.test(trimmed)
  );
}

/** Validate a protected snapshot path as a safe root-relative path without traversal. */
export function sanitizeOverviewSnapshotPath(raw: unknown): string | null {
  const trimmed = optText(raw);
  return trimmed && _isSafeRootRelativeMediaPath(trimmed) ? trimmed : null;
}

function _resolveSafeMediaEntry(
  mediaUrls: Readonly<Record<string, string>>,
  snapshotPath: string,
): { hasOwnEntry: boolean; url: string | undefined } {
  if (!Object.hasOwn(mediaUrls, snapshotPath)) {
    return { hasOwnEntry: false, url: undefined };
  }
  const rawUrl = mediaUrls[snapshotPath];
  return {
    hasOwnEntry: true,
    url: isSafeOverviewMediaUrl(rawUrl) ? rawUrl.trim() : undefined,
  };
}

function _headBadgeToneFor(tone: string): IconBadgeTone {
  if (tone === "green") return "ok";
  if (tone === "blue" || tone === "cyan") return "info";
  if (tone === "amber" || tone === "orange") return "warn";
  if (tone === "red") return "error";
  return "muted";
}

/** Render the loading skeleton sized to the configured overview card geometry. */
export function renderOverviewSkeleton(showCamera: boolean, loadingLabel: string): TemplateResult {
  return html`
    <ha-card class="is-chrome-state" aria-busy="true" aria-label=${loadingLabel}>
      <div class="kc-skeleton">
        <div class="kc-skel-row">
          <div class="kc-skel-box" style="width: 48%; height: 18px;"></div>
          <div class="kc-skel-box" style="width: 24%; height: 18px;"></div>
        </div>
        <div class="kc-skel-box" style="width: 72%; height: 22px;"></div>
        <div class="kc-skel-box" style="width: 100%; height: 42px;"></div>
        <div class="kc-kpi-grid ov-kpi-grid">
          <div class="kc-skel-box" style="height: 64px;"></div>
          <div class="kc-skel-box" style="height: 64px;"></div>
          <div class="kc-skel-box" style="height: 64px;"></div>
        </div>
        ${showCamera ? html`<div class="kc-skel-box ov-camera-skel"></div>` : nothing}
      </div>
    </ha-card>
  `;
}

/** Render the clickable growbox header with tinted status badge and phase/mode pills. */
export function renderOverviewHeader(ctx: RenderOverviewHeaderContext): TemplateResult {
  const {
    growboxName,
    phase,
    phaseLabel,
    phaseDay,
    mode,
    modeLabel,
    isMother,
    effectiveTone,
    headerAction,
    headerTitle,
    t,
    onOpenGrowbox,
  } = ctx;
  const headBadgeToneCls = iconBadgeToneClass(_headBadgeToneFor(effectiveTone));

  return html`
    <div class="ov-head-block">
      <h2 class="ov-head-heading">
        <button
          type="button"
          class="ov-head-btn"
          data-action="open-growbox"
          ?disabled=${headerAction === "none"}
          title=${headerTitle ?? nothing}
          @click=${onOpenGrowbox}
        >
          <span class="kc-icon-badge${headBadgeToneCls} ov-head-badge" aria-hidden="true">
            <ha-icon class="ov-tent-icon" icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
          </span>
          <span class="ov-head-main">
            <span class="ov-head-title-wrap">
              <span class="ov-title">${growboxName}</span>
            </span>
            <span class="ov-context-row">
              <span class="kc-chip is-compact ov-phase-pill" data-phase=${phase} title=${phaseLabel || nothing}>
                <span class="ov-phase-dot" aria-hidden="true"></span>
                <span class="ov-phase-text">${phaseLabel}</span>
                <span class="ov-phase-day kc-tabular"
                  >· ${t("day_short", { day: phaseDay })}</span
                >
              </span>
              <span class="kc-chip is-compact ov-mode-pill mode-${mode}" data-mode=${mode}>
                <ha-icon icon=${operatingModeIcon(mode)} aria-hidden="true"></ha-icon>
                <span>${modeLabel}</span>
              </span>
              ${
                isMother
                  ? html`<span class="kc-chip is-compact ov-mother-pill" data-mother-badge="true">
                      <ha-icon icon="mdi:sprout" aria-hidden="true"></ha-icon>
                      <span>${t("mother_badge")}</span>
                    </span>`
                  : nothing
              }
            </span>
          </span>
          ${
            headerAction !== "none"
              ? html`<ha-icon
                  class="ov-chevron ${headerAction === "more-info" ? "is-more-info" : ""}"
                  icon=${headerAction === "navigate" ? "mdi:chevron-right" : "mdi:open-in-new"}
                  aria-hidden="true"
                ></ha-icon>`
              : nothing
          }
        </button>
      </h2>
    </div>
  `;
}

function _alertActionTitle(
  alert: OverviewAlertItem,
  alertNavPath: string | undefined,
  effectiveNavPath: string | undefined,
  entityId: string | undefined,
  growboxName: string | null,
  t: OverviewTranslate,
): string | undefined {
  if (alertNavPath) {
    if (alert.kind === "lung_room_mold_risk") {
      return t("open_lung_rooms");
    }
    if (alert.kind === "carbon_filter_replace") {
      return t("open_run_journal");
    }
  }
  if (effectiveNavPath) {
    return growboxName ? t("open_growbox", { growbox: growboxName }) : t("open_details");
  }
  if (entityId) {
    return t("open_details");
  }
  return undefined;
}

function _renderAlertItem(
  ctx: RenderOverviewAlertStripContext,
  alert: OverviewAlertItem,
  isPrimary: boolean,
  extraAlerts: readonly OverviewAlertItem[],
): TemplateResult {
  const {
    alertsExpanded,
    configNavPath,
    navigationPath,
    statusEntityId,
    growboxName,
    t,
    onAlertClick,
    onToggleExpanded,
  } = ctx;
  const icon = resolveAlertMeta(alert.kind).icon;
  const alertNavPath = resolveOverviewAlertNavPath(alert, configNavPath);
  const effectiveNavPath = alertNavPath ?? (!alert.entity_id ? navigationPath : undefined);
  const effectiveEntityId = !effectiveNavPath
    ? (alert.entity_id ?? statusEntityId ?? undefined)
    : undefined;
  const hasAction = Boolean(effectiveNavPath || effectiveEntityId);
  const alertTitleAttr = _alertActionTitle(
    alert,
    alertNavPath,
    effectiveNavPath,
    effectiveEntityId,
    growboxName,
    t,
  );
  const routesToView = Boolean(effectiveNavPath);
  const extraCount = extraAlerts.length;
  let moreButton: TemplateResult | typeof nothing = nothing;
  if (isPrimary && extraCount > 0) {
    const hasHiddenError = extraAlerts.some((a) => a.severity === "error");
    const hiddenTitles = extraAlerts.map((a) => a.title).join(" · ");
    const toggleLabel = alertsExpanded ? t("alerts_less") : t("alerts_more", { count: extraCount });
    const toggleAriaLabel = alertsExpanded ? toggleLabel : `${toggleLabel}: ${hiddenTitles}`;
    moreButton = html`<button
      type="button"
      class="kc-chip is-filter ov-alert-more ${hasHiddenError ? "has-error" : ""} kc-tabular"
      data-alerts-more=${String(extraCount)}
      aria-expanded=${alertsExpanded ? "true" : "false"}
      aria-controls=${alertsExpanded ? "ov-alert-overflow" : nothing}
      aria-label=${toggleAriaLabel}
      title=${alertsExpanded ? toggleLabel : hiddenTitles}
      @click=${onToggleExpanded}
    >
      ${toggleLabel}
    </button>`;
  }

  return html`
    <div
      class="kc-alert-row ov-alert-wrap sev-${alert.severity}"
      data-alert-primary=${isPrimary ? alert.kind : nothing}
      data-alert-item=${alert.kind}
    >
      <button
        type="button"
        class="ov-alert-main"
        ?disabled=${!hasAction}
        title=${alertTitleAttr ?? nothing}
        @click=${() => onAlertClick(alert)}
      >
        <ha-icon class="kc-alert-row-icon" icon=${icon} aria-hidden="true"></ha-icon>
        <span class="kc-alert-row-text">
          <span class="kc-alert-row-title">${alert.title}</span>
          ${alert.detail ? html`<span class="kc-alert-row-detail ov-alert-detail">${alert.detail}</span>` : nothing}
        </span>
        ${
          hasAction && (!isPrimary || extraCount === 0)
            ? html`<ha-icon
                class="kc-alert-row-affordance ov-alert-affordance"
                icon=${routesToView ? "mdi:chevron-right" : "mdi:open-in-new"}
                aria-hidden="true"
              ></ha-icon>`
            : nothing
        }
      </button>
      ${moreButton}
    </div>
  `;
}

/** Render the polite live-region alert strip with expandable `+N more` overflow list. */
export function renderOverviewAlertStrip(ctx: RenderOverviewAlertStripContext): TemplateResult {
  const { alerts, alertsExpanded, t } = ctx;
  const hasAlerts = alerts.length > 0;
  const primary = hasAlerts ? alerts[0] : null;
  const extra = hasAlerts ? alerts.slice(1) : [];

  return html`
    <div
      class="kc-live-region ${hasAlerts ? "" : "is-empty"}"
      role="status"
      aria-live="polite"
      aria-label=${t("alerts_region_label")}
    >
      ${
        primary
          ? html`
            <div class="kc-alert-stack">
              ${_renderAlertItem(ctx, primary, true, extra)}
              ${
                alertsExpanded && extra.length > 0
                  ? html`<div id="ov-alert-overflow" class="kc-alert-stack ov-alert-overflow">
                      ${extra.map((item) => _renderAlertItem(ctx, item, false, []))}
                    </div>`
                  : nothing
              }
            </div>
          `
          : nothing
      }
    </div>
  `;
}

/** Render the tonal controller status row with truthful icon badge and P0–P4 priority chip. */
export function renderOverviewStatusRow(ctx: RenderOverviewStatusRowContext): TemplateResult {
  const {
    statusTitle,
    subtitle,
    statusIcon,
    statusEid,
    prio,
    lang,
    fieldGuidePath,
    entryId,
    t,
    onOpenMoreInfo,
  } = ctx;
  const { prefix: statusPrefix, tail: statusTail } = splitTrailingWordForWrap(statusTitle);
  return html`
    <div class="ov-status-row ${subtitle ? "" : "is-single-line"}">
      <button
        type="button"
        class="ov-status-btn"
        data-action="status-details"
        ?disabled=${!statusEid}
        title=${statusEid ? t("open_details") : nothing}
        @click=${() => onOpenMoreInfo(statusEid)}
      >
        <span class="ov-status-icon" aria-hidden="true">
          <ha-icon icon=${statusIcon}></ha-icon>
        </span>
        <span class="ov-status-text">
          <span class="ov-status-title-line">
            <span class="ov-status-title"
              >${statusPrefix}<span class="ov-title-tail"
                >${statusTail}${
                  statusEid
                    ? html`<ha-icon
                        class="kc-drill-icon ov-drill-icon"
                        icon="mdi:open-in-new"
                        aria-hidden="true"
                      ></ha-icon>`
                    : nothing
                }</span
              ></span
            >
          </span>
          ${subtitle ? html`<span class="ov-status-reason">${subtitle}</span>` : nothing}
        </span>
      </button>
      ${
        prio
          ? html`<kc-priority-badge
              .priority=${prio}
              .lang=${lang}
              .fieldGuidePath=${fieldGuidePath}
              .entryId=${entryId}
            ></kc-priority-badge>`
          : nothing
      }
    </div>
  `;
}

/** Render the integrated live or dark-guard-protected camera snapshot preview. */
export function renderOverviewCameraPreview(
  ctx: RenderOverviewCameraPreviewContext,
): TemplateResult {
  const {
    data,
    camEid,
    isDarkGuarded,
    hass,
    navigationPath,
    mediaUrls,
    darkSnapFailedPath,
    hasMediaFailed,
    camTick,
    camLoadedEntityId,
    camLoadedUrl,
    camErrorUrl,
    camStale,
    t,
    onDarkSnapshotError,
    onLiveCameraLoad,
    onLiveCameraError,
    onOpenMoreInfo,
  } = ctx;
  const growboxName = optText(data.growbox) ?? "";

  // Invariant #4: during guarded flowering dark periods, never load /api/camera_proxy/
  // or open live camera more-info; show only the latest stored snapshot or a calm placeholder.
  if (isDarkGuarded) {
    const snapshotPath = sanitizeOverviewSnapshotPath(data.last_snapshot_url);
    const mediaEntry = snapshotPath
      ? _resolveSafeMediaEntry(mediaUrls, snapshotPath)
      : { hasOwnEntry: false, url: undefined };
    const snapshotFailed =
      !snapshotPath ||
      hasMediaFailed(snapshotPath) ||
      darkSnapFailedPath === snapshotPath ||
      (mediaEntry.hasOwnEntry && !mediaEntry.url);
    const snapshotUrl = !snapshotFailed ? mediaEntry.url : undefined;
    const snapshotPending = !snapshotFailed && !snapshotUrl && Boolean(hass);
    const darkLabel = t("camera_dark_protected");
    const openGrowboxLabel = growboxName
      ? t("open_growbox", { growbox: growboxName })
      : t("open_details");
    const darkAriaLabel = navigationPath ? `${darkLabel} · ${openGrowboxLabel}` : darkLabel;

    if (snapshotPath && (snapshotUrl || snapshotPending)) {
      return html`
        <button
          type="button"
          class="ov-camera-btn is-dark-protected"
          data-camera-preview="dark-protected"
          ?disabled=${!navigationPath}
          aria-busy=${snapshotPending ? "true" : nothing}
          title=${navigationPath ? openGrowboxLabel : darkLabel}
          aria-label=${darkAriaLabel}
          @click=${navigationPath ? () => navigateToLovelacePath(navigationPath) : nothing}
        >
          ${
            snapshotUrl
              ? html`<img
                  class="ov-camera-img is-dark-snapshot"
                  src=${snapshotUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  @error=${() => onDarkSnapshotError(snapshotPath)}
                />`
              : html`<span class="kc-skel-box ov-camera-img" aria-hidden="true"></span>`
          }
          <span class="kc-chip is-compact ov-camera-pill" data-camera-dark="true" aria-hidden="true">
            <ha-icon icon="mdi:weather-night"></ha-icon>
            <span>${t("camera_dark_period")} · ${t("camera_last_snapshot")}</span>
          </span>
          ${
            navigationPath
              ? html`<span class="ov-camera-badge" aria-hidden="true">
                  <ha-icon icon="mdi:chevron-right"></ha-icon>
                </span>`
              : nothing
          }
        </button>
      `;
    }

    return html`
      <button
        type="button"
        class="ov-camera-unavail ov-camera-dark-placeholder"
        data-camera-preview="dark-protected"
        ?disabled=${!navigationPath}
        title=${navigationPath ? openGrowboxLabel : darkLabel}
        aria-label=${darkAriaLabel}
        @click=${navigationPath ? () => navigateToLovelacePath(navigationPath) : nothing}
      >
        <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
        <span data-camera-dark="true">${darkLabel}</span>
      </button>
    `;
  }

  const camState = lookupOwnState(hass?.states, camEid);
  const refreshTick = shouldPollCameraPreview(camEid, isDarkGuarded) ? camTick : 0;
  const url = resolveCameraPreviewUrl(camState, refreshTick);
  const fallbackUrl = camLoadedEntityId === camEid ? camLoadedUrl : null;
  const failedCurrent = Boolean(url) && url === camErrorUrl;
  const activeUrl = failedCurrent ? fallbackUrl : url;

  if (!activeUrl) {
    const unavailAria = growboxName
      ? `${t("camera_unavailable")} · ${growboxName}, ${t("open_details")}`
      : `${t("camera_unavailable")}, ${t("open_details")}`;
    return html`
      <button
        type="button"
        class="ov-camera-unavail"
        data-camera-preview="unavailable"
        title=${t("open_details")}
        aria-label=${unavailAria}
        @click=${() => onOpenMoreInfo(camEid)}
      >
        <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
        <span>${t("camera_unavailable")}</span>
      </button>
    `;
  }

  // Keep the last successfully loaded frame on transient refresh failure to avoid 128-180px CLS.
  const baseCameraLabel = growboxName
    ? t("open_camera_growbox", { growbox: growboxName })
    : t("open_camera");
  const cameraAriaLabel = camStale ? `${baseCameraLabel} (${t("camera_stale")})` : baseCameraLabel;

  return html`
    <button
      type="button"
      class="ov-camera-btn"
      data-camera-preview="live"
      title=${baseCameraLabel}
      aria-label=${cameraAriaLabel}
      @click=${() => onOpenMoreInfo(camEid)}
    >
      <img
        class="ov-camera-img"
        src=${activeUrl}
        alt=""
        loading="lazy"
        decoding="async"
        @load=${() => onLiveCameraLoad(failedCurrent, activeUrl, camEid)}
        @error=${() => onLiveCameraError(failedCurrent, url, fallbackUrl)}
      />
      ${
        camStale
          ? html`<span class="kc-chip is-compact ov-camera-pill" data-camera-stale="true" aria-hidden="true">
              <ha-icon icon="mdi:camera-timer"></ha-icon>
              <span>${t("camera_stale")}</span>
            </span>`
          : nothing
      }
      <span class="ov-camera-badge" aria-hidden="true">
        <ha-icon icon="mdi:video-outline"></ha-icon>
      </span>
    </button>
  `;
}
