/**
 * Grow Journal & Photo Timeline Card (`custom:kraut-control-journal-card`).
 *
 * Provides a compact, HA-native run journal with:
 * - Run switcher across the active run and up to 25 archived runs
 * - Quick-add note form (category pill, note text, lights-on camera snapshot
 *   respecting Invariant #4 flowering dark-period guard, or link to latest snapshot)
 * - Authenticated photo strip, animated timelapse viewer, and inline lightbox
 * - Chronological timeline combining phase milestones, notes with climate context,
 *   and camera snapshots + 1-click Markdown/JSON/CSV report download
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { downloadGrowReport } from "../report_download.ts";
import {
  KC_ALERT_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  ReportFormat,
} from "../types.ts";

export interface JournalCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export type TimelineFilter = "all" | "journal" | "phase" | "snapshot";
export type PhotoAttachMode = "none" | "capture" | "latest";

interface LightboxMedia {
  path: string;
  title: string;
  subtitle: string;
  snapshotIndex: number | null;
}

export const MAX_CONCURRENT_MEDIA_FETCHES = 4;
export const MAX_CACHED_OBJECT_URLS = 64;

const _SIGNED_URL_TTL_SECONDS = 300;
const _SIGNED_URL_REFRESH_BUFFER_MS = 20_000;

const _CAT_COLORS: Readonly<Record<string, string>> = {
  note: "#607d8b",
  watering_feeding: "#039be5",
  training: "#8e24aa",
  defoliation: "#43a047",
  transplant: "#8d6e63",
  ipm: "#fb8c00",
  milestone: "#fbc02d",
};

/** Format an ISO timestamp concisely in the user's locale (e.g. ``14.12., 18:30``). */
export function formatJournalTimestamp(
  iso: string | null | undefined,
  lang: string,
): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 16).replace("T", " ");
  try {
    return new Intl.DateTimeFormat(lang || "en", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

/** Build a compact climate-context summary string (``24.5 °C · 62% RH · 1.05 kPa``). */
export function formatClimateContext(item: {
  canopy_temp_c?: number | null;
  canopy_rh_pct?: number | null;
  leaf_vpd_kpa?: number | null;
}): string {
  const parts: string[] = [];
  if (typeof item.canopy_temp_c === "number" && Number.isFinite(item.canopy_temp_c)) {
    parts.push(`${item.canopy_temp_c.toFixed(1)} °C`);
  }
  if (typeof item.canopy_rh_pct === "number" && Number.isFinite(item.canopy_rh_pct)) {
    parts.push(`${Math.round(item.canopy_rh_pct)}% RH`);
  }
  if (typeof item.leaf_vpd_kpa === "number" && Number.isFinite(item.leaf_vpd_kpa)) {
    parts.push(`${item.leaf_vpd_kpa.toFixed(2)} kPa`);
  }
  return parts.join(" · ");
}

export class KrautControlJournalCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_SELECT_STYLES,
    KC_DIVIDER_LIST_STYLES,
    KC_ALERT_STYLES,
    css`
    ha-card {
      padding: 14px 16px;
      color: var(--primary-text-color);
      background: var(--kc-surface-card);
    }
    .jr-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .jr-title {
      font-size: var(--kc-card-title-size, 1rem);
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .jr-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 10px;
    }
    .jr-select {
      flex: 1 1 210px;
      font-weight: 600;
    }
    .jr-dl-group {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }
    .jr-chip-btn {
      border: 1px solid var(--kc-border-strong);
      background: var(--kc-surface-subtle);
      color: var(--primary-text-color);
      border-radius: var(--kc-radius-pill);
      padding: 5px 11px;
      min-height: 32px;
      font-family: inherit;
      font-size: var(--kc-font-xs);
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .jr-chip-btn:hover:not(:disabled) {
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
    }
    .jr-chip-btn.is-active {
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
    }
    .jr-chip-btn:disabled {
      opacity: 0.52;
      cursor: not-allowed;
    }
    .jr-kpis {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 10px;
    }
    .jr-kpi {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 9px;
      border-radius: var(--kc-radius-pill);
      font-size: var(--kc-font-xs);
      font-weight: 600;
      background: var(--kc-surface-subtle);
      color: var(--secondary-text-color);
      border: 1px solid var(--kc-divider);
    }
    .jr-kpi.is-active-run {
      color: var(--success-color, #2e7d32);
      border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);
      background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent);
    }
    .jr-composer {
      padding: 10px;
      border-radius: var(--kc-radius-m);
      border: 1px solid var(--kc-divider);
      background: var(--kc-surface-subtle);
      margin-bottom: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .jr-cat-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
    }
    .jr-cat-pill {
      border: 1px solid var(--kc-border-strong);
      background: var(--kc-surface-card);
      color: var(--secondary-text-color);
      border-radius: var(--kc-radius-pill);
      padding: 4px 10px;
      font-family: inherit;
      font-size: var(--kc-font-xs);
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .jr-cat-pill.is-selected {
      color: var(--primary-text-color);
      border-color: var(--cat-color, var(--primary-color, #03a9f4));
      background: color-mix(
        in srgb,
        var(--cat-color, var(--primary-color, #03a9f4)) 16%,
        transparent
      );
    }
    .jr-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--cat-color, var(--primary-color, #03a9f4));
      display: inline-block;
      flex-shrink: 0;
    }
    .jr-textarea {
      width: 100%;
      box-sizing: border-box;
      min-height: 58px;
      max-height: 160px;
      resize: vertical;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--ha-card-background, var(--card-background-color, #fff));
      color: var(--primary-text-color);
      font-family: inherit;
      font-size: 0.84rem;
      line-height: 1.4;
    }
    .jr-composer-foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .jr-photo-opts {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .jr-guard-note {
      font-size: 0.72rem;
      color: var(--secondary-text-color);
      padding: 3px 8px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--warning-color, #ff9800) 12%, transparent);
      border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 40%, transparent);
    }
    .jr-submit-btn {
      border: none;
      background: var(--primary-color, #03a9f4);
      color: var(--text-primary-color, #fff);
      border-radius: 999px;
      padding: 7px 14px;
      min-height: 34px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
    }
    .jr-submit-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .jr-feedback {
      font-size: 0.76rem;
      padding: 5px 8px;
      border-radius: 8px;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.1));
      color: var(--secondary-text-color);
    }
    .jr-feedback.is-ok {
      color: var(--success-color, #2e7d32);
    }
    .jr-feedback.is-warn {
      color: var(--warning-color, #e65100);
    }
    .jr-feedback.is-error {
      color: var(--error-color, #d9534f);
    }
    .jr-gallery-wrap {
      margin-bottom: 12px;
    }
    .jr-subhead {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 6px;
      font-size: 0.8rem;
      font-weight: 600;
      color: var(--secondary-text-color);
    }
    .jr-strip {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding-bottom: 4px;
      scrollbar-width: thin;
    }
    .jr-thumb-card {
      flex: 0 0 112px;
      border-radius: 9px;
      overflow: hidden;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      cursor: pointer;
      padding: 0;
      text-align: left;
      color: var(--primary-text-color);
    }
    .jr-thumb-card:hover {
      border-color: var(--primary-color, #03a9f4);
    }
    .jr-thumb-img {
      width: 112px;
      height: 76px;
      object-fit: cover;
      display: block;
      background: rgba(127, 127, 127, 0.15);
    }
    .jr-thumb-placeholder {
      width: 112px;
      height: 76px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 0.7rem;
      color: var(--secondary-text-color);
      background: rgba(127, 127, 127, 0.12);
    }
    .jr-thumb-meta {
      padding: 4px 6px;
      font-size: 0.68rem;
      line-height: 1.25;
      color: var(--secondary-text-color);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .jr-run-notes {
      padding: 8px 10px;
      border-radius: 8px;
      border-left: 3px solid var(--primary-color, #03a9f4);
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      font-size: 0.8rem;
      margin-bottom: 10px;
      white-space: pre-wrap;
    }
    .jr-filters {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 8px;
    }
    .jr-filter-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    .jr-timeline {
      display: flex;
      flex-direction: column;
      gap: 0;
      position: relative;
    }
    .jr-item {
      display: flex;
      gap: 10px;
      padding: 10px 8px 10px 11px;
      border-top: 1px solid var(--kc-divider);
      background: transparent;
      transition: background-color 0.15s ease;
    }
    .jr-item:first-child {
      border-top: none;
    }
    .jr-item:hover {
      background: var(--kc-hover-bg);
    }
    .jr-item.is-phase {
      border-left: 3px solid var(--success-color, #43a047);
    }
    .jr-item.is-journal {
      border-left: 3px solid var(--cat-color, var(--primary-color, #03a9f4));
    }
    .jr-item.is-snapshot {
      border-left: 3px solid #26a69a;
    }
    .jr-item-body {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .jr-item-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: var(--kc-font-xs);
      color: var(--secondary-text-color);
    }
    .jr-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: var(--kc-radius-pill);
      font-size: var(--kc-font-xs);
      font-weight: 600;
      background: var(--kc-surface-subtle);
      border: 1px solid var(--kc-divider);
      color: var(--primary-text-color);
    }
    .jr-item-text {
      font-size: var(--kc-font-m);
      line-height: var(--kc-lh-normal);
      color: var(--primary-text-color);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .jr-climate-line {
      font-size: var(--kc-font-xs);
      color: var(--secondary-text-color);
    }
    .jr-inline-photo {
      flex: 0 0 72px;
      width: 72px;
      height: 54px;
      border-radius: 7px;
      overflow: hidden;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
      padding: 0;
      cursor: pointer;
      background: rgba(127, 127, 127, 0.14);
      align-self: center;
    }
    .jr-inline-photo img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .jr-empty {
      padding: 14px 10px;
      text-align: center;
      font-size: 0.82rem;
      color: var(--secondary-text-color);
    }
    .jr-lightbox-backdrop {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(0, 0, 0, 0.82);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .jr-lightbox-dialog {
      max-width: min(920px, 96vw);
      max-height: 92vh;
      background: var(--ha-card-background, #1e1e1e);
      color: var(--primary-text-color, #fff);
      border-radius: 12px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
    }
    .jr-lightbox-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
    }
    .jr-lightbox-title {
      font-size: 0.88rem;
      font-weight: 600;
    }
    .jr-lightbox-sub {
      font-size: 0.75rem;
      color: var(--secondary-text-color);
    }
    .jr-lightbox-stage {
      background: #000;
      display: flex;
      align-items: center;
      justify-content: center;
      max-height: 74vh;
      overflow: hidden;
    }
    .jr-lightbox-stage img {
      max-width: 100%;
      max-height: 74vh;
      object-fit: contain;
      display: block;
    }
    .jr-lightbox-nav {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 14px;
      gap: 8px;
    }
    button:focus-visible,
    select:focus-visible,
    textarea:focus-visible {
      outline: var(--kc-focus-ring);
      outline-offset: 2px;
    }
  `,
  ];

  static override properties = {
    _config: { state: true },
    _payload: { state: true },
    _selectedRunId: { state: true },
    _category: { state: true },
    _noteText: { state: true },
    _photoMode: { state: true },
    _filter: { state: true },
    _newestFirst: { state: true },
    _submitting: { state: true },
    _downloading: { state: true },
    _feedbackText: { state: true },
    _feedbackKind: { state: true },
    _error: { state: true },
    _mediaUrls: { state: true },
    _lightbox: { state: true },
  };

  static getStubConfig(): JournalCardConfig {
    return { type: "custom:kraut-control-journal-card" };
  }

  private _hass: HomeAssistant | null = null;
  private _loading = false;
  private _fetchSeq = 0;
  private _lastSignature = "";
  private _retryAfterMs = 0;
  private _objectUrls = new Map<string, string>();
  private _mediaExpiry = new Map<string, number>();
  private _retriedPaths = new Set<string>();
  private _fetchQueue: string[] = [];
  private _queuedPaths = new Set<string>();
  private _inFlightPaths = new Set<string>();
  private _mediaGeneration = 0;
  private _visiblePaths = new Set<string>();
  private _intersectionObserver: IntersectionObserver | null = null;
  private _observedElementPaths = new WeakMap<Element, string>();
  private _lightboxTrigger: HTMLElement | null = null;
  private _onKeyDownBound = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._lightbox) {
      ev.preventDefault();
      this._closeLightbox();
    } else if (ev.key === "ArrowLeft" && this._lightbox?.snapshotIndex != null) {
      ev.preventDefault();
      this._stepLightbox(-1);
    } else if (ev.key === "ArrowRight" && this._lightbox?.snapshotIndex != null) {
      ev.preventDefault();
      this._stepLightbox(1);
    }
  };

  declare private _config: JournalCardConfig;
  declare private _payload: JournalPayload | null;
  declare private _selectedRunId: string | null;
  declare private _category: string;
  declare private _noteText: string;
  declare private _photoMode: PhotoAttachMode;
  declare private _filter: TimelineFilter;
  declare private _newestFirst: boolean;
  declare private _submitting: boolean;
  declare private _downloading: boolean;
  declare private _feedbackText: string;
  declare private _feedbackKind: "" | "is-ok" | "is-warn" | "is-error";
  declare private _error: string | null;
  declare private _mediaUrls: Record<string, string>;
  declare private _lightbox: LightboxMedia | null;

  constructor() {
    super();
    this._config = {};
    this._payload = null;
    this._selectedRunId = null;
    this._category = "note";
    this._noteText = "";
    this._photoMode = "none";
    this._filter = "all";
    this._newestFirst = true;
    this._submitting = false;
    this._downloading = false;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._error = null;
    this._mediaUrls = {};
    this._lightbox = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this._onKeyDownBound);
    }
    if (this._payload?.found) {
      void this.updateComplete.then(() => {
        if (this.isConnected) {
          this._observeOrHydrateMedia();
        }
      });
    }
  }

  protected override updated(): void {
    if (this.isConnected && this._payload?.found) {
      this._observeOrHydrateMedia();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this._onKeyDownBound);
    }
    this._teardownMediaLoader();
  }

  private _teardownMediaLoader(): void {
    this._mediaGeneration += 1;
    this._fetchQueue.length = 0;
    this._queuedPaths.clear();
    this._inFlightPaths.clear();
    this._retriedPaths.clear();
    this._visiblePaths.clear();
    if (this._intersectionObserver) {
      this._intersectionObserver.disconnect();
      this._intersectionObserver = null;
    }
    this._observedElementPaths = new WeakMap<Element, string>();
    this._revokeObjectUrls();
  }

  private _revokeObjectUrls(): void {
    if (this._objectUrls.size === 0) return;
    const nextMedia = { ...this._mediaUrls };
    for (const [path, blobUrl] of this._objectUrls.entries()) {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(blobUrl);
      }
      if (nextMedia[path] === blobUrl) {
        delete nextMedia[path];
      }
      this._mediaExpiry.delete(path);
    }
    this._objectUrls.clear();
    this._mediaUrls = nextMedia;
  }

  setConfig(config: JournalCardConfig): void {
    this._config = config || {};
    this._lastSignature = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._loadJournal(undefined, true);
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (!hass) return;
    const sig = this._stateSignature(hass);
    if (
      sig !== this._lastSignature ||
      (!this._payload && !this._loading && Date.now() >= this._retryAfterMs)
    ) {
      this._lastSignature = sig;
      void this._loadJournal();
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 6;
  }

  getGridOptions(): { columns: string; rows: string; min_columns: number } {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  private _resolvedLang(): string {
    return (
      this._config.language ||
      this._hass?.locale?.language ||
      this._hass?.language ||
      "en"
    );
  }

  private _stateSignature(hass: HomeAssistant): string {
    const lang = this._resolvedLang();
    const statusEid = this._payload?.status_entity_id || this._config.entity || "";
    const phaseEid = this._payload?.phase_entity_id || "";
    const st = statusEid ? hass.states?.[statusEid]?.state || "" : "";
    const ph = phaseEid ? hass.states?.[phaseEid]?.state || "" : "";
    return `${lang}|${this._selectedRunId || ""}|${st}|${ph}`;
  }

  private async _loadJournal(
    runIdOverride?: string | null,
    force = false,
  ): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") {
      return;
    }
    if (!force && this._loading && runIdOverride === undefined) {
      return;
    }
    const seq = ++this._fetchSeq;
    this._loading = true;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/journal",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) msg.growbox = this._config.growbox;
      if (this._config.entity) msg.entity_id = this._config.entity;
      const targetRunId =
        runIdOverride !== undefined ? runIdOverride : this._selectedRunId;
      if (targetRunId) msg.run_id = targetRunId;

      const payload = await this._hass.callWS<JournalPayload>(msg);
      if (seq !== this._fetchSeq) return;
      const prevRunId = this._payload?.selected_run?.run_id || null;
      const nextRunId = payload.selected_run?.run_id || null;
      if (prevRunId && nextRunId && prevRunId !== nextRunId) {
        this._teardownMediaLoader();
      }
      this._payload = payload;
      this._error = null;
      this._retryAfterMs = 0;
      if (payload.found && payload.selected_run) {
        this._selectedRunId = payload.selected_run.run_id;
        if (!payload.can_capture_snapshot_now && this._photoMode === "capture") {
          this._photoMode = "none";
        }
        if (!payload.has_latest_snapshot && this._photoMode === "latest") {
          this._photoMode = "none";
        }
        if (typeof IntersectionObserver !== "function") {
          this._hydrateMediaUrls(payload);
        }
      }
      if (this._hass) {
        this._lastSignature = this._stateSignature(this._hass);
      }
    } catch (err) {
      if (seq !== this._fetchSeq) return;
      this._error = extractHaErrorMessage(err);
      this._retryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._fetchSeq) {
        this._loading = false;
      }
    }
  }

  private _isMediaFresh(path: string): boolean {
    if (!this._mediaUrls[path]) return false;
    const exp = this._mediaExpiry.get(path);
    return exp === undefined || Date.now() < exp - _SIGNED_URL_REFRESH_BUFFER_MS;
  }

  private _touchObjectUrl(path: string): void {
    const existing = this._objectUrls.get(path);
    if (existing !== undefined) {
      this._objectUrls.delete(path);
      this._objectUrls.set(path, existing);
    }
  }

  private _storeObjectUrl(path: string, objUrl: string): void {
    const prevBlob = this._objectUrls.get(path);
    if (prevBlob) {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(prevBlob);
      }
      this._objectUrls.delete(path);
    }
    this._objectUrls.set(path, objUrl);
    const nextMedia: Record<string, string> = { ...this._mediaUrls, [path]: objUrl };
    const activeLightboxPath = this._lightbox?.path ?? null;

    while (this._objectUrls.size > MAX_CACHED_OBJECT_URLS) {
      let evictKey: string | null = null;
      for (const candidate of this._objectUrls.keys()) {
        if (
          candidate !== path &&
          candidate !== activeLightboxPath &&
          !this._visiblePaths.has(candidate)
        ) {
          evictKey = candidate;
          break;
        }
      }
      if (evictKey === null) {
        for (const candidate of this._objectUrls.keys()) {
          if (candidate !== path && candidate !== activeLightboxPath) {
            evictKey = candidate;
            break;
          }
        }
      }
      if (evictKey === null) break;
      const evictedUrl = this._objectUrls.get(evictKey);
      this._objectUrls.delete(evictKey);
      if (
        evictedUrl &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(evictedUrl);
      }
      if (nextMedia[evictKey] === evictedUrl) {
        delete nextMedia[evictKey];
      }
      this._mediaExpiry.delete(evictKey);
    }

    this._mediaExpiry.delete(path);
    this._retriedPaths.delete(path);
    this._mediaUrls = nextMedia;
  }

  private _ensureIntersectionObserver(): IntersectionObserver | null {
    if (typeof IntersectionObserver !== "function") {
      return null;
    }
    if (!this._intersectionObserver) {
      this._intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const path = entry.target.getAttribute("data-media-path");
            if (!path) continue;
            if (entry.isIntersecting) {
              this._visiblePaths.add(path);
              this._enqueueMediaFetch(path);
            } else {
              this._visiblePaths.delete(path);
            }
          }
        },
        { root: null, rootMargin: "200px 0px" },
      );
    }
    return this._intersectionObserver;
  }

  private _observeOrHydrateMedia(): void {
    if (!this.isConnected || !this._payload?.found) return;
    const observer = this._ensureIntersectionObserver();
    if (!observer) {
      this._hydrateMediaUrls(this._payload);
      return;
    }
    const nodes = this.shadowRoot?.querySelectorAll("[data-media-path]");
    if (!nodes) return;
    for (const el of nodes) {
      const path = el.getAttribute("data-media-path");
      if (!path) continue;
      const prevPath = this._observedElementPaths.get(el);
      if (prevPath !== path) {
        if (prevPath !== undefined) {
          observer.unobserve(el);
        }
        this._observedElementPaths.set(el, path);
        observer.observe(el);
      }
    }
  }

  private _hydrateMediaUrls(payload: JournalPayload): void {
    const paths = new Set<string>();
    for (const snap of payload.snapshots || []) {
      if (snap.image_url) paths.add(snap.image_url);
    }
    for (const item of payload.timeline || []) {
      if (item.image_url) paths.add(item.image_url);
    }
    for (const path of paths) {
      this._enqueueMediaFetch(path);
    }
  }

  private _enqueueMediaFetch(
    path: string,
    opts?: { priority?: boolean; forceRefresh?: boolean },
  ): void {
    if (!this._hass || !this.isConnected || !path) return;
    const priority = Boolean(opts?.priority);
    const forceRefresh = Boolean(opts?.forceRefresh);
    if (!forceRefresh && this._isMediaFresh(path)) {
      this._touchObjectUrl(path);
      return;
    }
    if (this._inFlightPaths.has(path)) return;
    if (this._queuedPaths.has(path)) {
      if (priority) {
        const idx = this._fetchQueue.indexOf(path);
        if (idx > 0) {
          this._fetchQueue.splice(idx, 1);
          this._fetchQueue.unshift(path);
        }
      }
      return;
    }
    this._queuedPaths.add(path);
    if (priority) {
      this._fetchQueue.unshift(path);
    } else {
      this._fetchQueue.push(path);
    }
    this._drainFetchQueue();
  }

  private _drainFetchQueue(): void {
    if (!this._hass || !this.isConnected) return;
    while (
      this._inFlightPaths.size < MAX_CONCURRENT_MEDIA_FETCHES &&
      this._fetchQueue.length > 0
    ) {
      const path = this._fetchQueue.shift()!;
      this._queuedPaths.delete(path);
      if (this._inFlightPaths.has(path)) continue;
      this._inFlightPaths.add(path);
      const gen = this._mediaGeneration;
      void this._fetchMediaPath(path, gen).finally(() => {
        this._inFlightPaths.delete(path);
        if (gen === this._mediaGeneration && this.isConnected) {
          this._drainFetchQueue();
        }
      });
    }
  }

  private async _fetchMediaPath(
    path: string,
    gen: number,
  ): Promise<string | null> {
    if (!this._hass || gen !== this._mediaGeneration || !this.isConnected) {
      return null;
    }
    try {
      // Primary path: fetch with Home Assistant's auto-refreshed Bearer token
      // into a local Blob ObjectURL — immune to expiring ?authSig= 401s & http.ban.
      if (typeof this._hass.fetchWithAuth === "function") {
        const resp = await this._hass.fetchWithAuth(path);
        if (!resp.ok || gen !== this._mediaGeneration || !this.isConnected) {
          return null;
        }
        if (
          typeof URL === "undefined" ||
          typeof URL.createObjectURL !== "function"
        ) {
          return null;
        }
        const blob = await resp.blob();
        if (gen !== this._mediaGeneration || !this.isConnected) {
          return null;
        }
        const objUrl = URL.createObjectURL(blob);
        if (gen !== this._mediaGeneration || !this.isConnected) {
          if (typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objUrl);
          }
          return null;
        }
        this._storeObjectUrl(path, objUrl);
        return objUrl;
      }

      // Last-resort fallback only for environments without hass.fetchWithAuth.
      if (typeof this._hass.callWS === "function") {
        const signed = await this._hass.callWS<{ path?: string }>({
          type: "auth/sign_path",
          path,
          expires: _SIGNED_URL_TTL_SECONDS,
        });
        if (
          gen === this._mediaGeneration &&
          this.isConnected &&
          signed &&
          typeof signed.path === "string" &&
          signed.path
        ) {
          this._mediaExpiry.set(path, Date.now() + _SIGNED_URL_TTL_SECONDS * 1000);
          this._retriedPaths.delete(path);
          this._mediaUrls = { ...this._mediaUrls, [path]: signed.path };
          return signed.path;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  private _onImageError(path: string | null | undefined): void {
    if (!path || this._retriedPaths.has(path)) return;
    this._retriedPaths.add(path);
    this._enqueueMediaFetch(path, { priority: true, forceRefresh: true });
  }

  private _onRunSwitch(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    const nextRun = sel?.value || null;
    this._selectedRunId = nextRun;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._teardownMediaLoader();
    void this._loadJournal(nextRun, true);
  }

  private async _onSubmitEntry(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const entityId = payload?.status_entity_id || this._config.entity;
    const text = this._noteText.trim();
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !text || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const resp = (await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "add_journal_entry",
        target: { entity_id: entityId },
        service_data: {
          text,
          category: this._category,
          attach_snapshot: this._photoMode === "capture",
          use_latest_snapshot: this._photoMode === "latest",
        },
        return_response: true,
      })) as Record<string, unknown> | undefined;

      const inner = (resp?.response ?? resp ?? {}) as Record<string, unknown>;
      const entryObj = (inner.entry ?? {}) as Record<string, unknown>;
      const snapStatus = String(entryObj.snapshot_status || "");

      this._noteText = "";
      this._photoMode = "none";

      if (snapStatus === "dark_period_flowering_guard") {
        const warnMsg =
          L.saved_photo_blocked_flower ||
          "Entry saved — live photo blocked during flowering dark period.";
        this._feedbackText = warnMsg;
        this._feedbackKind = "is-warn";
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "dark_period_guard") {
        const warnMsg =
          L.saved_photo_blocked_dark ||
          "Entry saved — live photo skipped during lights-off.";
        this._feedbackText = warnMsg;
        this._feedbackKind = "is-warn";
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "captured") {
        const okMsg = L.saved_with_photo || "Entry & photo saved.";
        this._feedbackText = "";
        this._feedbackKind = "";
        showToast(okMsg, { host: this, kind: "success" });
      } else {
        const okMsg = L.saved_ok || "Entry saved.";
        this._feedbackText = "";
        this._feedbackKind = "";
        showToast(okMsg, { host: this, kind: "success" });
      }

      await this._loadJournal(payload?.runs?.[0]?.run_id || null, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error || "Could not save entry:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onDownloadReport(format: ReportFormat): Promise<void> {
    const payload = this._payload;
    const entityId = payload?.status_entity_id || this._config.entity;
    const run = payload?.selected_run;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || this._downloading) return;

    this._downloading = true;
    this._feedbackText = L.downloading || "Preparing report…";
    this._feedbackKind = "";
    try {
      const scope = run.status === "active" ? "current" : run.run_id;
      const res = await downloadGrowReport(this._hass, {
        entityId,
        growboxName: payload.growbox || "Growbox",
        runSelection: scope,
        format,
      });
      const doneMsg = (L.downloaded || "Downloaded {filename}").replace(
        "{filename}",
        res.filename,
      );
      this._feedbackText = "";
      this._feedbackKind = "";
      showToast(doneMsg, { host: this, kind: "success" });
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.download_error || "Download failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._downloading = false;
    }
  }

  private _setLightbox(media: LightboxMedia): void {
    if (!this._lightbox) {
      const active =
        (this.shadowRoot?.activeElement as HTMLElement | null) ||
        (typeof document !== "undefined"
          ? (document.activeElement as HTMLElement | null)
          : null);
      this._lightboxTrigger = active;
    }
    this._lightbox = media;
    void this.updateComplete.then(() => {
      const closeBtn = this.shadowRoot?.querySelector(
        '[data-close-lightbox="true"]',
      ) as HTMLElement | null;
      closeBtn?.focus?.();
    });
  }

  private _closeLightbox(): void {
    this._lightbox = null;
    const prev = this._lightboxTrigger;
    this._lightboxTrigger = null;
    if (prev && typeof prev.focus === "function") {
      void this.updateComplete.then(() => prev.focus());
    }
  }

  private _openSnapshotLightbox(index: number): void {
    const snaps = this._payload?.snapshots || [];
    const snap = snaps[index];
    if (!snap || !snap.image_url) return;
    this._enqueueMediaFetch(snap.image_url, { priority: true });
    const L = this._payload?.labels || {};
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(snap);
    const ts = formatJournalTimestamp(snap.captured_at, this._resolvedLang());
    this._setLightbox({
      path: snap.image_url,
      title: `${dayPrefix} ${snap.run_day} · ${snap.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: index,
    });
  }

  private _openPhotoUrlLightbox(item: JournalTimelineItem): void {
    if (!item.image_url) return;
    const snaps = this._payload?.snapshots || [];
    const matchIdx = snaps.findIndex((s) => s.image_url === item.image_url);
    if (matchIdx >= 0) {
      this._openSnapshotLightbox(matchIdx);
      return;
    }
    this._enqueueMediaFetch(item.image_url, { priority: true });
    const L = this._payload?.labels || {};
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(item);
    const ts = formatJournalTimestamp(item.timestamp_utc, this._resolvedLang());
    this._setLightbox({
      path: item.image_url,
      title: `${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: null,
    });
  }

  private _openTimelapseLightbox(run: JournalRunSummary): void {
    if (!run.timelapse_url) return;
    this._enqueueMediaFetch(run.timelapse_url, { priority: true });
    const L = this._payload?.labels || {};
    this._setLightbox({
      path: run.timelapse_url,
      title: `${L.timelapse_title || "Run Timelapse"} · ${run.run_id}`,
      subtitle: `${run.snapshot_count} ${L.photos_unit || "photos"}`,
      snapshotIndex: null,
    });
  }

  private _stepLightbox(delta: number): void {
    const cur = this._lightbox;
    const snaps = this._payload?.snapshots || [];
    if (!cur || cur.snapshotIndex == null || snaps.length < 2) return;
    const nextIdx = (cur.snapshotIndex + delta + snaps.length) % snaps.length;
    this._openSnapshotLightbox(nextIdx);
  }

  private _runOptionLabel(run: JournalRunSummary, L: Record<string, string>): string {
    const statusText =
      run.status === "active"
        ? L.status_active || "Active"
        : L.status_completed || "Archived";
    const namePart = run.run_name ? ` — ${run.run_name}` : "";
    return `${run.run_id}${namePart} (${statusText} · ${run.total_days} d)`;
  }

  private _renderComposer(payload: JournalPayload, L: Record<string, string>): TemplateResult {
    const categories = payload.categories || [];
    const canCapture = Boolean(payload.can_capture_snapshot_now);
    const hasCamera = Boolean(payload.has_camera);
    const hasLatest = Boolean(payload.has_latest_snapshot);
    const entityId = payload.status_entity_id || this._config.entity;
    const submitDisabled = this._submitting || !this._noteText.trim() || !entityId;

    return html`
      <form class="jr-composer" @submit=${this._onSubmitEntry}>
        <div class="jr-cat-pills" role="group" aria-label=${L.category_label || "Category"}>
          ${categories.map((cat) => {
            const color = _CAT_COLORS[cat.id] || "#607d8b";
            const selected = this._category === cat.id;
            return html`
              <button
                type="button"
                class="jr-cat-pill ${selected ? "is-selected" : ""}"
                style="--cat-color: ${color}"
                data-journal-cat=${cat.id}
                aria-pressed=${selected ? "true" : "false"}
                @click=${() => {
                  this._category = cat.id;
                }}
              >
                <span class="jr-dot"></span>
                ${cat.label}
              </button>
            `;
          })}
        </div>

        <textarea
          class="jr-textarea"
          id="jr-note-input"
          aria-label=${L.note_placeholder || "Grow journal note"}
          maxlength="1000"
          placeholder=${L.note_placeholder || "Add a quick grow note (feeding, training, observation)…"}
          .value=${this._noteText}
          @input=${(ev: Event) => {
            this._noteText = (ev.target as HTMLTextAreaElement)?.value || "";
          }}
        ></textarea>

        <div class="jr-composer-foot">
          <div class="jr-photo-opts">
            ${canCapture
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode === "capture" ? "is-active" : ""}"
                    data-photo-mode="capture"
                    aria-pressed=${this._photoMode === "capture" ? "true" : "false"}
                    @click=${() => {
                      this._photoMode = this._photoMode === "capture" ? "none" : "capture";
                    }}
                  >
                    📷 ${L.attach_live_photo || "Attach live photo"}
                  </button>
                `
              : hasCamera
                ? html`
                    <span class="jr-guard-note" data-dark-guard="true">
                      🌙
                      ${payload.dark_period_light_leak_guard
                        ? L.dark_guard_flowering ||
                          "Flowering dark period — live camera photo blocked"
                        : L.dark_guard_night || "Lights off — live photo disabled"}
                    </span>
                  `
                : nothing}
            ${hasLatest
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode === "latest" ? "is-active" : ""}"
                    data-photo-mode="latest"
                    aria-pressed=${this._photoMode === "latest" ? "true" : "false"}
                    @click=${() => {
                      this._photoMode = this._photoMode === "latest" ? "none" : "latest";
                    }}
                  >
                    🖼 ${L.link_latest_photo || "Link latest snapshot"}
                  </button>
                `
              : nothing}
          </div>

          <button type="submit" class="jr-submit-btn" ?disabled=${submitDisabled}>
            ${this._submitting ? L.saving || "Saving…" : L.add_btn || "Add entry"}
          </button>
        </div>
      </form>
    `;
  }

  private _renderGallery(
    run: JournalRunSummary,
    snapshots: JournalSnapshotItem[],
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    if (!snapshots.length && !run.timelapse_url) return nothing;
    const dayPrefix = L.day_prefix || "Day";
    return html`
      <div class="jr-gallery-wrap">
        <div class="jr-subhead">
          <span>📷 ${L.photos_heading || "Photo Timeline"} (${snapshots.length})</span>
          ${run.timelapse_url
            ? html`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-open-timelapse="true"
                  @click=${() => this._openTimelapseLightbox(run)}
                >
                  ▶ ${L.play_timelapse || "Play Timelapse GIF"}
                </button>
              `
            : nothing}
        </div>
        ${snapshots.length
          ? html`
              <div class="jr-strip">
                ${snapshots.map((snap, idx) => {
                  const src = snap.image_url ? this._mediaUrls[snap.image_url] : null;
                  const climate = formatClimateContext(snap);
                  return html`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-snap-idx=${String(idx)}
                      data-media-path=${snap.image_url || nothing}
                      @click=${() => this._openSnapshotLightbox(idx)}
                    >
                      ${src
                        ? html`<img
                            class="jr-thumb-img"
                            src=${src}
                            alt=${`${dayPrefix} ${snap.run_day} ${snap.phase_label}`}
                            @error=${() => this._onImageError(snap.image_url)}
                          />`
                        : html`<div class="jr-thumb-placeholder">📷 …</div>`}
                      <div class="jr-thumb-meta">
                        <strong>${dayPrefix} ${snap.run_day}</strong> · ${snap.phase_label}
                      </div>
                      ${climate ? html`<div class="jr-thumb-meta">${climate}</div>` : nothing}
                    </button>
                  `;
                })}
              </div>
            `
          : nothing}
      </div>
    `;
  }

  private _renderTimelineItem(
    item: JournalTimelineItem,
    L: Record<string, string>,
  ): TemplateResult {
    const lang = this._resolvedLang();
    const ts = formatJournalTimestamp(item.timestamp_utc, lang);
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(item);
    const thumbSrc = item.image_url ? this._mediaUrls[item.image_url] : null;

    if (item.kind === "phase") {
      const durText =
        item.duration_days != null
          ? `${item.duration_days} ${L.days_unit || "d"}`
          : L.phase_ongoing || "ongoing";
      return html`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">🌱 ${item.phase_label} · ${durText}</span>
              <span>${ts}</span>
            </div>
            ${item.custom_recipe_name
              ? html`<div class="jr-climate-line">
                  ${L.recipe_label || "Recipe"}: ${item.custom_recipe_name}
                </div>`
              : nothing}
          </div>
        </div>
      `;
    }

    if (item.kind === "snapshot") {
      return html`
        <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                📷 ${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}
              </span>
              <span>${ts}</span>
            </div>
            ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}
          </div>
          ${item.image_url
            ? html`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${item.image_url}
                  aria-label=${L.open_photo || "Open photo"}
                  @click=${() => this._openPhotoUrlLightbox(item)}
                >
                  ${thumbSrc
                    ? html`<img
                        src=${thumbSrc}
                        alt=${item.phase_label}
                        @error=${() => this._onImageError(item.image_url)}
                      />`
                    : html`<span>📷</span>`}
                </button>
              `
            : nothing}
        </div>
      `;
    }

    const catColor = _CAT_COLORS[item.category || "note"] || "#607d8b";
    return html`
      <div
        class="jr-item is-journal"
        style="--cat-color: ${catColor}"
        data-timeline-kind="journal"
      >
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <span class="jr-dot" style="--cat-color: ${catColor}"></span>
              ${item.category_label || item.category} · ${dayPrefix} ${item.run_day ?? 1} ·
              ${item.phase_label}
            </span>
            <span>${ts}</span>
          </div>
          <div class="jr-item-text">${item.text}</div>
          ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}
        </div>
        ${item.image_url
          ? html`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${item.image_url}
                aria-label=${L.open_photo || "Open photo"}
                @click=${() => this._openPhotoUrlLightbox(item)}
              >
                ${thumbSrc
                  ? html`<img
                      src=${thumbSrc}
                      alt=${item.phase_label}
                      @error=${() => this._onImageError(item.image_url)}
                    />`
                  : html`<span>📷</span>`}
              </button>
            `
          : nothing}
      </div>
    `;
  }

  private _renderLightbox(L: Record<string, string>): TemplateResult | typeof nothing {
    const lb = this._lightbox;
    if (!lb) return nothing;
    const snaps = this._payload?.snapshots || [];
    const canNav = lb.snapshotIndex != null && snaps.length > 1;
    return html`
      <div
        class="jr-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="jr-lb-title"
        @click=${(ev: Event) => {
          if (ev.target === ev.currentTarget) this._closeLightbox();
        }}
      >
        <div class="jr-lightbox-dialog">
          <div class="jr-lightbox-head">
            <div>
              <div class="jr-lightbox-title" id="jr-lb-title">${lb.title}</div>
              ${lb.subtitle ? html`<div class="jr-lightbox-sub">${lb.subtitle}</div>` : nothing}
            </div>
            <button
              type="button"
              class="jr-chip-btn"
              data-close-lightbox="true"
              @click=${() => {
                this._closeLightbox();
              }}
            >
              ✕ ${L.close || "Close"}
            </button>
          </div>
          <div class="jr-lightbox-stage">
            ${this._mediaUrls[lb.path]
              ? html`<img
                  src=${this._mediaUrls[lb.path]}
                  alt=${lb.title}
                  @error=${() => this._onImageError(lb.path)}
                />`
              : html`<div class="jr-thumb-placeholder">📷 …</div>`}
          </div>
          ${canNav
            ? html`
                <div class="jr-lightbox-nav">
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${() => this._stepLightbox(-1)}
                  >
                    ← ${L.prev || "Previous"}
                  </button>
                  <span class="jr-lightbox-sub">
                    ${(lb.snapshotIndex ?? 0) + 1} / ${snaps.length}
                  </span>
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${() => this._stepLightbox(1)}
                  >
                    ${L.next || "Next"} →
                  </button>
                </div>
              `
            : nothing}
        </div>
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const payload = this._payload;
    const L = payload?.labels || {};
    const showHeader = this._config.show_header !== false;

    if (this._error) {
      return html`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;
    }
    if (!payload) {
      return html`<ha-card><div class="jr-empty">${L.loading || "Loading journal…"}</div></ha-card>`;
    }
    if (!payload.found || !payload.selected_run) {
      return html`
        <ha-card>
          <div class="jr-empty">
            ${payload.empty_message || L.empty_no_growbox || "No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;
    }

    const run = payload.selected_run;
    const runs = payload.runs || [run];
    const allItems = payload.timeline || [];
    const filtered =
      this._filter === "all"
        ? allItems
        : allItems.filter((item) => item.kind === this._filter);
    const ordered = this._newestFirst ? filtered : [...filtered].reverse();

    const exportDisabled = this._downloading || !(payload.status_entity_id || this._config.entity);

    return html`
      <ha-card>
        ${showHeader
          ? html`
              <div class="jr-header">
                <div class="jr-title">
                  📓 ${L.title || "Grow Journal & Timeline"} · ${payload.growbox}
                </div>
              </div>
            `
          : nothing}

        <div class="jr-toolbar">
          <select
            class="jr-select kc-select"
            id="jr-run-select"
            aria-label=${L.run_switcher_label || "Select grow run"}
            .value=${run.run_id}
            @change=${this._onRunSwitch}
          >
            ${runs.map(
              (item) => html`
                <option value=${item.run_id} ?selected=${item.run_id === run.run_id}>
                  ${this._runOptionLabel(item, L)}
                </option>
              `,
            )}
          </select>

          <div class="jr-dl-group">
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="markdown"
              ?disabled=${exportDisabled}
              @click=${() => this._onDownloadReport("markdown")}
            >
              ⬇ MD
            </button>
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="json"
              ?disabled=${exportDisabled}
              @click=${() => this._onDownloadReport("json")}
            >
              ⬇ JSON
            </button>
            <button
              type="button"
              class="jr-chip-btn"
              data-journal-export="csv"
              ?disabled=${exportDisabled}
              @click=${() => this._onDownloadReport("csv")}
            >
              ⬇ CSV
            </button>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${run.status === "active" ? "is-active-run" : ""}">
            ${run.status === "active"
              ? `● ${run.active_phase_label || L.status_active || "Active"}`
              : `✓ ${L.status_completed || "Archived"}`}
          </span>
          <span class="jr-kpi">${L.day_prefix || "Day"} ${run.total_days}</span>
          ${run.flower_days > 0
            ? html`<span class="jr-kpi">🌸 ${run.flower_days} ${L.days_unit || "d"}</span>`
            : nothing}
          <span class="jr-kpi">⚡ ${run.total_energy_kwh} kWh</span>
          ${run.average_stability_score != null
            ? html`<span class="jr-kpi">🛡 ${run.average_stability_score}%</span>`
            : nothing}
          <span class="jr-kpi">📝 ${run.journal_count}</span>
          <span class="jr-kpi">📷 ${run.snapshot_count}</span>
        </div>

        ${run.status === "active" ? this._renderComposer(payload, L) : nothing}

        ${this._feedbackText &&
        (this._feedbackKind === "is-error" || this._feedbackKind === "is-warn")
          ? html`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind === "is-error" ? "alert" : "status"}
            >
              <span>${this._feedbackText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${() => {
                  this._feedbackText = "";
                  this._feedbackKind = "";
                }}
              >
                ✕
              </button>
            </div>`
          : this._feedbackText
            ? html`<div class="jr-feedback ${this._feedbackKind}" role="status">
                ${this._feedbackText}
              </div>`
            : nothing}

        ${run.notes
          ? html`<div class="jr-run-notes">
              <strong>${L.closing_notes || "Closing notes"}:</strong> ${run.notes}
            </div>`
          : nothing}

        ${this._renderGallery(run, payload.snapshots || [], L)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${(
              [
                ["all", L.filter_all || "All"],
                ["journal", L.filter_notes || "Notes"],
                ["phase", L.filter_phases || "Phases"],
                ["snapshot", L.filter_photos || "Photos"],
              ] as const
            ).map(
              ([key, label]) => html`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter === key ? "is-active" : ""}"
                  data-filter=${key}
                  aria-pressed=${this._filter === key ? "true" : "false"}
                  @click=${() => {
                    this._filter = key;
                  }}
                >
                  ${label}
                </button>
              `,
            )}
          </div>
          <button
            type="button"
            class="jr-chip-btn"
            data-toggle-sort="true"
            aria-pressed=${this._newestFirst ? "true" : "false"}
            @click=${() => {
              this._newestFirst = !this._newestFirst;
            }}
          >
            ${this._newestFirst ? `↓ ${L.sort_newest || "Newest"}` : `↑ ${L.sort_oldest || "Oldest"}`}
          </button>
        </div>

        ${ordered.length
          ? html`
              <div class="jr-timeline">
                ${ordered.map((item) => this._renderTimelineItem(item, L))}
              </div>
            `
          : html`<div class="jr-empty">${L.empty_timeline || "No journal entries or milestones yet."}</div>`}
      </ha-card>
      ${this._renderLightbox(L)}
    `;
  }
}

defineElementOnce("kraut-control-journal-card", KrautControlJournalCard);

registerCustomCard({
  type: "kraut-control-journal-card",
  name: "KrautControl Grow Journal & Photo Timeline",
  description:
    "Run switcher, quick-add grow notes with automatic climate context, authenticated camera snapshot gallery, timelapse viewer, and 1-click report downloads.",
  preview: true,
});
