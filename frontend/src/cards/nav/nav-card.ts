/**
 * Reactive Subview Navigation Card (`custom:kraut-control-nav-card`).
 *
 * Compact Home Assistant-native navigation list for a growbox main tab linking
 * to the two detail subviews without F5 lag:
 * 1. Grow Journal & History  (`Day 9 · 8 photos · 2 notes`)
 * 2. Devices & Control       (`3 / 4 active`, with WCAG AA icon badges for pauses/faults)
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { NAV_CARD_I18N, type NavCardI18nKey } from "../../generated/i18n/nav_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { akfDisplayPercent } from "../../shared/format.ts";
import { rememberActiveGrowbox } from "../../shared/nav_handoff.ts";
import { KC_CARD_CHROME_STYLES, KC_CHIP_STYLES, KC_TOKENS } from "../../styles/tokens.ts";
import type { HassEntityState, HomeAssistant, NavSummaryPayload } from "../../types.ts";
import { cardConfigForm, cardMeta, resolveCardSize, resolveGridOptions } from "../meta.ts";
import {
  buildStandardWsParams,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveCardLang,
  resolveNavigationPath,
  tCard,
} from "../shared.ts";

export interface NavCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  language?: string;
  journal_path?: string;
  devices_path?: string;
  show_journal?: boolean;
  show_devices?: boolean;
}

interface CurrentLocationSnapshot {
  readonly pathname: string;
  readonly search: string;
}

// Fallback poll interval for photo/note counts (not HA entity states) when WS push is absent;
// becomes a no-op whenever `_widget.isSubscribed` holds an active subscription.
const _BG_REFRESH_MS = 60_000;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

function _safeNonNegInt(raw: unknown, fallback = 0): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : fallback;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    const num = Number(trimmed);
    return Number.isFinite(num) ? Math.max(0, Math.floor(num)) : fallback;
  }
  return fallback;
}

function _resolvePreferredLang(lang?: string, fallback?: string): string | undefined {
  const explicit = typeof lang === "string" ? lang.trim() : "";
  if (explicit) return explicit;
  return typeof fallback === "string" && fallback.trim() ? fallback.trim() : undefined;
}

function _hasUnsafeNavigationChars(value: string): boolean {
  if (/\s/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0/DEL/C1 control chars and backslashes (`/\` protocol-relative open redirect).
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return true;
    }
  }
  return false;
}

/**
 * Validate and trim a Lovelace navigation path, returning `""` for unsafe or blank inputs.
 * Mirrors `navigateToLovelacePath` guards so unsafe paths fail closed before rendering buttons.
 */
export function sanitizeNavPath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavigationChars(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

function _normalizeRoutePathname(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed) return "/";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  const stripped = withLead.replace(/\/+$/, "");
  return stripped || "/";
}

/** Return true when `targetPath` resolves to the active browser route (`aria-current="page"`). */
export function isCurrentNavigationPath(
  currentPathname: string,
  targetPath: string,
  currentSearch = "",
): boolean {
  const safeTarget = sanitizeNavPath(targetPath);
  if (!safeTarget) return false;
  const resolved = resolveNavigationPath(currentPathname, safeTarget);
  const hashIdx = resolved.indexOf("#");
  const withoutHash = hashIdx >= 0 ? resolved.slice(0, hashIdx) : resolved;
  const queryIdx = withoutHash.indexOf("?");
  const targetPathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const targetSearch = queryIdx >= 0 ? withoutHash.slice(queryIdx) : "";
  if (_normalizeRoutePathname(targetPathname) !== _normalizeRoutePathname(currentPathname)) {
    return false;
  }
  return !targetSearch || targetSearch === currentSearch;
}

function _readCurrentLocation(): CurrentLocationSnapshot {
  if (typeof window === "undefined" || !window.location) {
    return { pathname: "/", search: "" };
  }
  return {
    pathname: typeof window.location.pathname === "string" ? window.location.pathname : "/",
    search: typeof window.location.search === "string" ? window.location.search : "",
  };
}

function _ownTrimmedString(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  const val = rec[key];
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed || undefined;
}

function _ownBoolean(rec: Readonly<Record<string, unknown>>, key: string): boolean | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  const val = rec[key];
  return typeof val === "boolean" ? val : undefined;
}

function _normalizeNavConfig(raw: unknown): NavCardConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const rec = raw as Readonly<Record<string, unknown>>;
  const normalized: NavCardConfig = {};
  const type = _ownTrimmedString(rec, "type");
  if (type !== undefined) normalized.type = type;
  const growbox = _ownTrimmedString(rec, "growbox");
  if (growbox !== undefined) normalized.growbox = growbox;
  const entity = _ownTrimmedString(rec, "entity");
  if (entity !== undefined) normalized.entity = entity;
  const language = _ownTrimmedString(rec, "language");
  if (language !== undefined) normalized.language = language;
  const journalPath = _ownTrimmedString(rec, "journal_path");
  if (journalPath !== undefined) normalized.journal_path = journalPath;
  const devicesPath = _ownTrimmedString(rec, "devices_path");
  if (devicesPath !== undefined) normalized.devices_path = devicesPath;
  const showJournal = _ownBoolean(rec, "show_journal");
  if (showJournal !== undefined) normalized.show_journal = showJournal;
  const showDevices = _ownBoolean(rec, "show_devices");
  if (showDevices !== undefined) normalized.show_devices = showDevices;
  return normalized;
}

function _lookupOwnState(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  entityId: string,
): HassEntityState | undefined {
  return entityId && states && Object.hasOwn(states, entityId) ? states[entityId] : undefined;
}

function _ownAttrString(attrs: Readonly<Record<string, unknown>> | undefined, key: string): string {
  if (!attrs || !Object.hasOwn(attrs, key)) return "";
  const val = attrs[key];
  return val === null || val === undefined ? "" : String(val);
}

function _resolveRowPath(
  allowed: boolean,
  configPath: string | undefined,
  payloadPath: unknown,
): { path: string; canHydrate: boolean } {
  if (!allowed) {
    return { path: "", canHydrate: false };
  }
  if (configPath) {
    // Explicit non-blank config paths fail closed when unsafe rather than silently redirecting.
    return { path: sanitizeNavPath(configPath), canHydrate: false };
  }
  return { path: sanitizeNavPath(payloadPath), canHydrate: true };
}

/** Format the live subtitle for the Journal & History navigation row. */
export function formatJournalNavSubtitle(data: NavSummaryPayload, lang?: string): string {
  const labels = resolveCardLabels(NAV_CARD_I18N, _resolvePreferredLang(lang, data.language));
  const day = Math.max(1, _safeNonNegInt(data.run_day, 1));
  const photos = _safeNonNegInt(data.snapshot_count, 0);
  const notes = _safeNonNegInt(data.journal_count, 0);
  const parts: string[] = [labels.day_count.replace("{count}", String(day))];
  if (data.has_camera || photos > 0) {
    const photoTpl = photos === 1 ? labels.photo_singular : labels.photo_plural;
    parts.push(photoTpl.replace("{count}", String(photos)));
  }
  const noteTpl = notes === 1 ? labels.note_singular : labels.note_plural;
  parts.push(noteTpl.replace("{count}", String(notes)));
  return parts.join(" · ");
}

/**
 * Format the live subtitle for the Devices & Control navigation row.
 *
 * Shows calm `active / total` ratios without repeating `0 paused` or
 * duplicating the right-hand pause badge. When both faults and paused devices
 * exist simultaneously, the fault badge occupies the right slot so the pause
 * count is preserved cleanly in the subtitle.
 */
export function formatDevicesNavSubtitle(data: NavSummaryPayload, lang?: string): string {
  const labels = resolveCardLabels(NAV_CARD_I18N, _resolvePreferredLang(lang, data.language));
  const total = _safeNonNegInt(data.devices_total, 0);
  const active = Math.min(total, _safeNonNegInt(data.devices_active, 0));
  const paused = _safeNonNegInt(data.devices_paused, 0);
  const faults = _safeNonNegInt(data.devices_fault, 0);
  if (total === 0) {
    if (
      typeof data.sensors_total === "number" &&
      Number.isFinite(data.sensors_total) &&
      Math.floor(data.sensors_total) <= 0
    ) {
      return labels.no_devices_or_sensors;
    }
    return labels.no_devices;
  }
  const activeText = labels.active_of_total
    .replace("{active}", String(active))
    .replace("{total}", String(total));
  if (faults > 0 && paused > 0) {
    const pausedText = labels.paused_count.replace("{count}", String(paused));
    return `${activeText} · ${pausedText}`;
  }
  return activeText;
}

/** Format the fault badge with proper singular/plural grammar. */
export function formatFaultBadgeLabel(
  count: number,
  data: NavSummaryPayload | null,
  lang?: string,
): string {
  const safeCount =
    typeof count === "number" && Number.isFinite(count) ? Math.max(1, Math.round(count)) : 1;
  const labels = resolveCardLabels(NAV_CARD_I18N, _resolvePreferredLang(lang, data?.language));
  const tpl = safeCount === 1 ? labels.fault_badge_singular : labels.fault_badge_plural;
  return tpl.replace("{count}", String(safeCount));
}

export class KrautControlNavCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_CHIP_STYLES,
    css`
      :host {
        /* Fallback clears >= 3:1 against tinted journal circles in both Light & Dark themes. */
        --nav-journal-accent: #288b81;
      }

      @supports (color: color-mix(in srgb, red 50%, blue)) {
        :host {
          --nav-journal-accent: color-mix(
            in srgb,
            #26a69a 72%,
            var(--primary-text-color, #212121)
          );
        }
      }

      ha-card {
        overflow: hidden;
        padding: 0;
      }

      .nav-list {
        display: flex;
        flex-direction: column;
      }

      /* Exact native HA hui-tile-card baseline: 10px start + 36px icon + 10px gap = 56px text edge. */
      .nav-row {
        appearance: none;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        min-height: 56px;
        padding-block: 10px;
        padding-inline: 10px 12px;
        margin: 0;
        border: none;
        border-block-end: 1px solid var(--kc-divider);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: start;
        cursor: pointer;
        transition: background-color var(--kc-dur-normal, 160ms)
          var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
      }

      .nav-row:last-child {
        border-block-end: none;
      }

      .nav-row[aria-current="page"] {
        background: rgba(3, 169, 244, 0.08);
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 9%, var(--kc-surface-card, #fff));
      }

      .nav-row[aria-current="page"] .nav-title {
        font-weight: 600;
      }

      .nav-row:hover {
        background: var(--kc-state-hover);
      }

      .nav-row:active {
        background: rgba(3, 169, 244, 0.12);
        background: var(--kc-state-pressed);
      }

      .nav-row[aria-current="page"] .nav-sub,
      .nav-row:hover .nav-sub,
      .nav-row:active .nav-sub {
        color: var(--kc-subtle-muted);
      }

      /* Use valid inset box-shadow inside overflow:hidden ha-card so the AA ring never clips. */
      .nav-row:focus-visible {
        outline: none;
        box-shadow: inset 0 0 0 2px var(--kc-primary-accent, #0d7db0);
      }

      .nav-row:first-child:focus-visible {
        border-start-start-radius: var(--kc-radius-card, 12px);
        border-start-end-radius: var(--kc-radius-card, 12px);
      }

      .nav-row:last-child:focus-visible {
        border-end-start-radius: var(--kc-radius-card, 12px);
        border-end-end-radius: var(--kc-radius-card, 12px);
      }

      .nav-list.has-footer .nav-row:last-child:focus-visible {
        border-end-start-radius: 0;
        border-end-end-radius: 0;
      }

      .nav-icon-wrap {
        width: var(--kc-badge-size, 36px);
        height: var(--kc-badge-size, 36px);
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: rgba(3, 169, 244, 0.15);
        background: var(--kc-active-fill);
        color: var(--kc-primary-accent, #0d7db0);
      }

      .nav-icon-wrap.is-journal {
        background: rgba(38, 166, 154, 0.14);
        background: color-mix(in srgb, #26a69a 14%, var(--kc-surface-card, #fff));
        color: var(--nav-journal-accent);
      }

      .nav-icon-wrap.is-warn {
        background: rgba(245, 158, 11, 0.14);
        background: var(--kc-tint-warn);
        color: var(--kc-warn-accent);
      }

      .nav-icon-wrap.is-danger {
        background: rgba(229, 57, 53, 0.14);
        background: var(--kc-tint-error);
        color: var(--kc-error-accent);
      }

      .nav-icon-wrap ha-icon {
        --mdc-icon-size: 22px;
      }

      .nav-text {
        flex: 1 1 auto;
        min-width: 0;
        min-height: 36px;
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 0;
      }

      .nav-title {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: var(--ha-font-weight-medium, 500);
        line-height: 20px;
        letter-spacing: 0.1px;
        color: var(--primary-text-color);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .nav-sub {
        font-size: var(--kc-font-xs, 0.75rem);
        font-weight: 400;
        line-height: 16px;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      /* Exact 56px standalone skeleton rows (10+10 pad + 20px title + 16px subtitle = 56px). */
      .nav-skel-row {
        box-sizing: border-box;
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 56px;
        padding-block: 10px;
        padding-inline: 10px 12px;
        border-block-end: 1px solid var(--kc-divider);
      }

      .nav-skel-row:last-child {
        border-block-end: none;
      }

      .nav-skel-title {
        display: block;
        height: 14px;
        width: 124px;
        max-width: 58%;
        margin-block: 3px;
        border-radius: 4px;
      }

      /* Exact 16px vertical slot (12px bar + 2px top/bottom margin) for zero CLS on hydration. */
      .nav-sub-skel {
        display: block;
        height: 12px;
        width: 148px;
        max-width: 72%;
        margin-block: 2px;
        border-radius: 4px;
      }

      .nav-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      /* WCAG 2.2 AA borderless tonal pill badges layered on KC_CHIP_STYLES (.kc-chip.is-compact). */
      .nav-badge {
        --mdc-icon-size: 14px;
        white-space: nowrap;
      }

      .nav-chevron {
        --mdc-icon-size: 20px;
        color: var(--kc-subtle-muted);
        opacity: 0.85;
        transition:
          opacity var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
          transform var(--kc-dur-normal, 160ms)
            var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
          color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
      }

      .nav-chevron:dir(rtl),
      :host(:dir(rtl)) .nav-chevron {
        transform: scaleX(-1);
      }

      .nav-row:hover .nav-chevron {
        opacity: 1;
        color: var(--kc-primary-accent, #0d7db0);
        transform: translateX(2px);
      }

      .nav-row:hover .nav-chevron:dir(rtl),
      :host(:dir(rtl)) .nav-row:hover .nav-chevron {
        transform: translateX(-2px) scaleX(-1);
      }

      .nav-err-wrap {
        padding-block: 10px;
        padding-inline: 12px;
      }

      .nav-counter-fallback {
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        padding-block: 7px;
        padding-inline: 14px 12px;
        border-block-start: 1px solid var(--kc-divider);
        background: var(--kc-surface-tonal);
        font-size: var(--kc-font-xs);
        line-height: 1.3;
        color: var(--kc-subtle-muted);
      }

      .nav-counter-msg {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }

      .nav-counter-msg ha-icon {
        --mdc-icon-size: 15px;
        flex-shrink: 0;
      }

      .nav-counter-fallback .kc-retry-btn {
        min-height: 28px;
        padding-block: 4px;
        padding-inline: 10px;
      }

      .nav-empty-wrap {
        padding-block: 12px;
        padding-inline: 14px;
      }

      @container (max-width: 340px) {
        .nav-badge {
          padding-inline: 7px;
          gap: 3px;
        }
      }

      @media (forced-colors: active) {
        .nav-icon-wrap {
          border: 1px solid CanvasText;
        }

        .nav-row[aria-current="page"] {
          outline: 1px solid Highlight;
          outline-offset: -1px;
        }

        /* Forced Colors strips box-shadow, so provide an inset system outline fallback. */
        .nav-row:focus-visible {
          outline: 2px solid Highlight;
          outline-offset: -2px;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .nav-row,
        .nav-chevron {
          transition: none;
        }
        .nav-row:hover .nav-chevron {
          transform: none;
        }
        .nav-row:hover .nav-chevron:dir(rtl),
        :host(:dir(rtl)) .nav-row:hover .nav-chevron {
          transform: scaleX(-1);
        }
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _currentLocation: { state: true },
  };

  static getStubConfig(): NavCardConfig {
    return cardMeta("kraut-control-nav-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-nav-card");
  }

  private readonly _poll = new IntervalController(this);
  private readonly _widget: WidgetDataController<NavSummaryPayload>;
  private _hasConfig = false;
  private _restoreFocusAfterRetry = false;
  private _locationListenersAttached = false;

  declare private _config: NavCardConfig;
  declare private _currentLocation: CurrentLocationSnapshot;

  constructor() {
    super();
    this._config = {};
    this._currentLocation = _readCurrentLocation();
    this._widget = new WidgetDataController<NavSummaryPayload>(this, {
      subscribeType: "kraut_control/subscribe_nav_summary",
      fallbackType: "kraut_control/nav_summary",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
    });
  }

  private readonly _handleLocationChange = (): void => {
    const next = _readCurrentLocation();
    if (
      next.pathname !== this._currentLocation.pathname ||
      next.search !== this._currentLocation.search
    ) {
      this._currentLocation = next;
    }
  };

  private _attachLocationListeners(): void {
    if (
      this._locationListenersAttached ||
      typeof window === "undefined" ||
      typeof window.addEventListener !== "function"
    ) {
      return;
    }
    window.addEventListener("location-changed", this._handleLocationChange);
    window.addEventListener("popstate", this._handleLocationChange);
    this._locationListenersAttached = true;
  }

  private _detachLocationListeners(): void {
    if (!this._locationListenersAttached) return;
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("location-changed", this._handleLocationChange);
      window.removeEventListener("popstate", this._handleLocationChange);
    }
    this._locationListenersAttached = false;
  }

  private readonly _triggerBackgroundRefresh = (): void => {
    if (this._widget.isSubscribed || this._widget.isInFlight) return;
    this._widget.invalidateWatchKey();
    if (this._widget.hass && Date.now() >= this._widget.retryAfterMs) {
      void this._widget.refresh();
    }
  };

  private _syncPoll(): void {
    const canPoll = typeof this._widget.hass?.callWS === "function";
    const needsPoll = this.isConnected && canPoll && !this._widget.isSubscribed;
    if (!needsPoll) {
      this._poll.stop();
      return;
    }
    this._poll.ensure(this._triggerBackgroundRefresh, _BG_REFRESH_MS, {
      pauseWhenHidden: true,
      onVisible: this._triggerBackgroundRefresh,
    });
  }

  private readonly _handleRetry = (): void => {
    this._restoreFocusAfterRetry = true;
    this._widget.retry();
  };

  private _navigateTo(path: string): void {
    const data = this._widget.data;
    if (data?.found && data.entry_id) {
      rememberActiveGrowbox(data.entry_id, data.growbox);
    }
    navigateToLovelacePath(path);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._currentLocation = _readCurrentLocation();
    this._attachLocationListeners();
    this._syncPoll();
  }

  protected override updated(): void {
    this._syncPoll();
    if (this._restoreFocusAfterRetry && !this._widget.loading && !this._widget.isInFlight) {
      this._restoreFocusAfterRetry = false;
      if (!this.shadowRoot?.activeElement) {
        const selector = this._widget.error ? ".kc-retry-btn" : "button.nav-row";
        this.shadowRoot?.querySelector<HTMLButtonElement>(selector)?.focus();
      }
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._detachLocationListeners();
    this._restoreFocusAfterRetry = false;
  }

  setConfig(config: NavCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevLang = this._config.language;
    this._hasConfig = true;
    this._config = _normalizeNavConfig(config);
    const targetChanged =
      this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity;
    const langChanged = this._config.language !== prevLang;
    if (targetChanged) {
      this._restoreFocusAfterRetry = false;
    }
    this._widget.resetForConfig(targetChanged, false, {
      resync: targetChanged || langChanged,
    });
  }

  set hass(hass: HomeAssistant | null) {
    this._widget.setHass(hass);
    if (!hass) {
      this._poll.stop();
    }
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  private _resolveEffectiveRows(data: NavSummaryPayload | null): {
    journalPath: string;
    devicesPath: string;
    showJournal: boolean;
    showDevices: boolean;
    journalCanHydrate: boolean;
    devicesCanHydrate: boolean;
    showInitialSkeleton: boolean;
  } {
    const d = data?.found ? data : null;
    const journal = _resolveRowPath(
      this._config.show_journal !== false,
      this._config.journal_path,
      d?.journal_path,
    );
    const devices = _resolveRowPath(
      this._config.show_devices !== false,
      this._config.devices_path,
      d?.devices_path,
    );
    const showJournal = Boolean(journal.path);
    const showDevices = Boolean(devices.path);
    const showInitialSkeleton =
      !showJournal &&
      !showDevices &&
      !data &&
      !this._widget.error &&
      this._widget.loading &&
      (journal.canHydrate || devices.canHydrate);
    return {
      journalPath: journal.path,
      devicesPath: devices.path,
      showJournal,
      showDevices,
      journalCanHydrate: journal.canHydrate,
      devicesCanHydrate: devices.canHydrate,
      showInitialSkeleton,
    };
  }

  getCardSize(): number {
    if (!this._hasConfig) {
      return resolveCardSize(cardMeta("kraut-control-nav-card"), this._config);
    }
    const data = this._widget.data;
    const error = this._widget.error?.trim() || null;
    if (data && !data.found && !error) {
      return 1;
    }
    const { showJournal, showDevices, journalCanHydrate, devicesCanHydrate } =
      this._resolveEffectiveRows(data);
    const rowCount = (showJournal ? 1 : 0) + (showDevices ? 1 : 0);
    if (!data && !error && rowCount === 0) {
      const pendingRows = (journalCanHydrate ? 1 : 0) + (devicesCanHydrate ? 1 : 0);
      return pendingRows === 2
        ? resolveCardSize(cardMeta("kraut-control-nav-card"), this._config)
        : Math.max(1, pendingRows);
    }
    if (rowCount === 0) {
      return 1;
    }
    return rowCount + (error ? 1 : 0);
  }

  getGridOptions(): Record<string, unknown> {
    return resolveGridOptions(cardMeta("kraut-control-nav-card"), this._config);
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _wsParams(): Record<string, unknown> {
    return buildStandardWsParams(this._resolvedLang(), this._config);
  }

  // Gates fallback `callWS` polling against unrelated HA state ticks when WS push is absent.
  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox ?? "";
    const cfgEntity = this._config.entity ?? "";
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const statusEid = data?.status_entity_id || cfgEntity;
    const runDayEid = data?.run_day_entity_id || "";
    const phaseEid = data?.phase_entity_id || "";
    const akfEid = data?.carbon_filter_entity_id || "";
    const statusObj = _lookupOwnState(states, statusEid);
    const statusSig = statusObj
      ? `${statusObj.state}|${_ownAttrString(statusObj.attributes, "excluded_actuators_count")}|${_ownAttrString(statusObj.attributes, "manual_override_active")}|${statusObj.last_updated ?? ""}`
      : "";
    const runDayState = _lookupOwnState(states, runDayEid)?.state ?? "";
    const phaseState = _lookupOwnState(states, phaseEid)?.state ?? "";
    const akfState = _lookupOwnState(states, akfEid)?.state ?? "";
    const actIds = Array.isArray(data?.actuator_entity_ids) ? data.actuator_entity_ids : [];
    const actSigs = actIds
      .map((eid) => (typeof eid === "string" ? (_lookupOwnState(states, eid)?.state ?? "") : ""))
      .join(",");
    return `${lang}|${growbox}|${cfgEntity}|${statusSig}|${runDayState}|${phaseState}|${akfState}|${actSigs}`;
  }

  private _lbl(key: NavCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(NAV_CARD_I18N, this._resolvedLang(), key, params);
  }

  private _renderSubtitle(text: string | null): TemplateResult | typeof nothing {
    if (text !== null) {
      return html`<span class="nav-sub">${text}</span>`;
    }
    if (this._widget.error) {
      return nothing;
    }
    return html`<span class="nav-sub-skel kc-skel-box" aria-busy="true"></span>`;
  }

  private _renderStandaloneSkeleton(count: number): TemplateResult {
    const rows = Array.from({ length: Math.max(1, count) });
    return html`
      <ha-card>
        <div
          class="nav-list"
          role="status"
          aria-busy="true"
          aria-label=${this._lbl("loading")}
        >
          ${rows.map(
            () => html`
              <div class="nav-skel-row">
                <span class="kc-skel-box kc-skel-circle" aria-hidden="true"></span>
                <span class="nav-text">
                  <span class="nav-skel-title kc-skel-box" aria-hidden="true"></span>
                  <span class="nav-sub-skel kc-skel-box" aria-hidden="true"></span>
                </span>
              </div>
            `,
          )}
        </div>
      </ha-card>
    `;
  }

  private _renderAkfBadge(
    akfStatus: NavSummaryPayload["carbon_filter_status"] | null,
    akfWearPct: number | null,
  ): TemplateResult | typeof nothing {
    if (akfStatus === "replace") {
      return html`
        <span class="kc-chip is-compact is-error nav-badge is-danger" data-nav-akf="replace">
          <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
          <span>${this._lbl("akf_replace_badge")}</span>
        </span>
      `;
    }
    if (akfStatus === "warning" && akfWearPct !== null) {
      return html`
        <span class="kc-chip is-compact is-warn nav-badge" data-nav-akf="warning">
          <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
          <span>${this._lbl("akf_warning_badge", { pct: akfWearPct })}</span>
        </span>
      `;
    }
    return nothing;
  }

  private _renderDevicesBadge(
    faults: number,
    paused: number,
    data: NavSummaryPayload | null,
    lang: string,
  ): TemplateResult | typeof nothing {
    if (faults > 0) {
      return html`
        <span class="kc-chip is-compact is-error nav-badge is-danger">
          <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
          <span>${formatFaultBadgeLabel(faults, data, lang)}</span>
        </span>
      `;
    }
    if (paused > 0) {
      return html`
        <span class="kc-chip is-compact is-warn nav-badge">
          <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
          <span>${this._lbl("paused_badge", { count: paused })}</span>
        </span>
      `;
    }
    return nothing;
  }

  protected override render(): TemplateResult {
    const data = this._widget.data;
    const error = this._widget.error?.trim() || null;
    if (data && !data.found && !error) {
      const emptyMsg =
        typeof data.empty_message === "string" && data.empty_message.trim()
          ? data.empty_message.trim()
          : this._lbl("empty_growbox");
      return html`
        <ha-card>
          <div class="nav-empty-wrap">
            ${renderCardEmptyState({
              icon: "mdi:sprout-outline",
              message: emptyMsg,
            })}
          </div>
        </ha-card>
      `;
    }

    const d = data?.found ? data : null;
    const lang = this._resolvedLang();
    const {
      journalPath,
      devicesPath,
      showJournal,
      showDevices,
      journalCanHydrate,
      devicesCanHydrate,
      showInitialSkeleton,
    } = this._resolveEffectiveRows(data);

    if (showInitialSkeleton) {
      return this._renderStandaloneSkeleton(
        (journalCanHydrate ? 1 : 0) + (devicesCanHydrate ? 1 : 0),
      );
    }

    const hasRows = showJournal || showDevices;

    if (!hasRows && !error) {
      return html`
        <ha-card>
          <div class="nav-empty-wrap">
            ${renderCardEmptyState({
              icon: "mdi:compass-off-outline",
              message: this._lbl("no_links"),
            })}
          </div>
        </ha-card>
      `;
    }

    const paused = _safeNonNegInt(d?.devices_paused, 0);
    const faults = _safeNonNegInt(d?.devices_fault, 0);
    const akfStatus = d?.carbon_filter_status ?? null;
    const akfWearPct =
      typeof d?.carbon_filter_wear_pct === "number" && Number.isFinite(d.carbon_filter_wear_pct)
        ? akfDisplayPercent(d.carbon_filter_wear_pct)
        : null;

    const journalSub = d ? formatJournalNavSubtitle(d, lang) : null;
    const devicesSub = d ? formatDevicesNavSubtitle(d, lang) : null;
    const journalIconCls = akfStatus === "replace" ? "is-danger" : "is-journal";
    const devicesIconCls = faults > 0 ? "is-danger" : paused > 0 ? "is-warn" : "";

    const { pathname, search } = this._currentLocation;
    const isJournalCurrent = showJournal && isCurrentNavigationPath(pathname, journalPath, search);
    const isDevicesCurrent = showDevices && isCurrentNavigationPath(pathname, devicesPath, search);

    const hasFooter = Boolean(error && hasRows);

    return html`
      <ha-card>
        ${
          error && !hasRows
            ? html`
              <div class="nav-err-wrap">
                ${renderCardErrorBox({
                  message: error,
                  retryLabel: this._lbl("retry"),
                  onRetry: this._handleRetry,
                })}
              </div>
            `
            : nothing
        }
        ${
          hasRows
            ? html`
              <nav
                class="nav-list ${hasFooter ? "has-footer" : ""}"
                aria-label=${this._lbl("nav_aria_label")}
              >
                ${
                  showJournal
                    ? html`
                      <button
                        type="button"
                        class="nav-row"
                        data-nav="journal"
                        aria-current=${isJournalCurrent ? "page" : nothing}
                        aria-busy=${journalSub === null && !error ? "true" : nothing}
                        @click=${() => this._navigateTo(journalPath)}
                      >
                        <span class="nav-icon-wrap ${journalIconCls}" aria-hidden="true">
                          <ha-icon icon="mdi:notebook-edit-outline" aria-hidden="true"></ha-icon>
                        </span>
                        <span class="nav-text">
                          <span class="nav-title">
                            ${this._lbl("journal_title")}
                          </span>
                          ${this._renderSubtitle(journalSub)}
                        </span>
                        <span class="nav-right">
                          ${this._renderAkfBadge(akfStatus, akfWearPct)}
                          <ha-icon
                            class="nav-chevron"
                            icon="mdi:chevron-right"
                            aria-hidden="true"
                          ></ha-icon>
                        </span>
                      </button>
                    `
                    : nothing
                }
                ${
                  showDevices
                    ? html`
                      <button
                        type="button"
                        class="nav-row"
                        data-nav="devices"
                        aria-current=${isDevicesCurrent ? "page" : nothing}
                        aria-busy=${devicesSub === null && !error ? "true" : nothing}
                        @click=${() => this._navigateTo(devicesPath)}
                      >
                        <span
                          class="nav-icon-wrap ${devicesIconCls}"
                          aria-hidden="true"
                        >
                          <ha-icon icon="mdi:devices" aria-hidden="true"></ha-icon>
                        </span>
                        <span class="nav-text">
                          <span class="nav-title">
                            ${this._lbl("devices_title")}
                          </span>
                          ${this._renderSubtitle(devicesSub)}
                        </span>
                        <span class="nav-right">
                          ${this._renderDevicesBadge(faults, paused, d, lang)}
                          <ha-icon
                            class="nav-chevron"
                            icon="mdi:chevron-right"
                            aria-hidden="true"
                          ></ha-icon>
                        </span>
                      </button>
                    `
                    : nothing
                }
              </nav>
            `
            : nothing
        }
        ${
          hasFooter
            ? html`
              <div class="nav-counter-fallback">
                <span
                  class="nav-counter-msg"
                  role="status"
                  aria-live="polite"
                  title=${error}
                >
                  <ha-icon icon="mdi:sync-off" aria-hidden="true"></ha-icon>
                  <span>${this._lbl("counters_unavailable")}</span>
                </span>
                <button
                  type="button"
                  class="kc-retry-btn"
                  data-retry="true"
                  @click=${this._handleRetry}
                >
                  <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                  <span>${this._lbl("refresh")}</span>
                </button>
              </div>
            `
            : nothing
        }
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-nav-card", KrautControlNavCard);

registerCustomCard(cardMeta("kraut-control-nav-card").card);
