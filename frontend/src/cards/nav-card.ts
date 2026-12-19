/**
 * Reactive Subview Navigation Card (`custom:kraut-control-nav-card`).
 *
 * Compact Home Assistant-native navigation list for a growbox main tab linking
 * to the two detail subviews without F5 lag:
 * 1. Grow Journal & History  (`Day 9 · 8 photos · 2 notes`)
 * 2. Devices & Control       (`3 / 4 active`, with WCAG AA icon badges for pauses/faults)
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { NAV_CARD_I18N, type NavCardI18nKey } from "../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_CARD_CHROME_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import type { HomeAssistant, NavSummaryPayload } from "../types.ts";
import {
  navigateToLovelacePath,
  resolveCardLabels,
  resolveCardLang,
  resolveNavigationPath,
  tCard,
  unrefTimer,
} from "./shared.ts";

export { resolveNavigationPath };

export interface NavCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  language?: string;
  journal_path?: string;
  devices_path?: string;
  show_devices?: boolean;
}

// Fallback poll interval for photo/note counts (not HA entity states) when WS push is absent;
// becomes a no-op whenever `_wsSub` holds an active subscription.
const _BG_REFRESH_MS = 60_000;

/** Format the live subtitle for the Journal & History navigation row. */
export function formatJournalNavSubtitle(data: NavSummaryPayload, lang?: string): string {
  const labels = resolveCardLabels(NAV_CARD_I18N, lang ?? data.language, data.labels);
  const day = Math.max(1, Number(data.run_day ?? 1));
  const photos = Math.max(0, Number(data.snapshot_count ?? 0));
  const notes = Math.max(0, Number(data.journal_count ?? 0));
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
  const labels = resolveCardLabels(NAV_CARD_I18N, lang ?? data.language, data.labels);
  const total = Math.max(0, Number(data.devices_total ?? 0));
  const active = Math.max(0, Number(data.devices_active ?? 0));
  const paused = Math.max(0, Number(data.devices_paused ?? 0));
  const faults = Math.max(0, Number(data.devices_fault ?? 0));
  if (total === 0) {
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
  const safeCount = Math.max(1, Math.round(count));
  const labels = resolveCardLabels(NAV_CARD_I18N, lang ?? data?.language, data?.labels);
  const tpl = safeCount === 1 ? labels.fault_badge_singular : labels.fault_badge_plural;
  return tpl.replace("{count}", String(safeCount));
}

export class KrautControlNavCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    css`
      ha-card {
        display: block;
        container-type: inline-size;
        position: relative;
        overflow: hidden;
        padding: 0;
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
      }

      .nav-list {
        display: flex;
        flex-direction: column;
      }

      /* Exact native HA hui-tile-card baseline: 10px left + 36px icon + 10px gap = 56px text X-edge. */
      .nav-row {
        appearance: none;
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        min-height: 56px;
        padding: 10px 12px 10px 10px;
        margin: 0;
        border: none;
        border-bottom: 1px solid var(--kc-divider);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition: background-color 0.14s ease;
      }

      .nav-row:last-child {
        border-bottom: none;
      }

      .nav-row:hover {
        background: var(--kc-hover-bg);
      }

      .nav-row:active {
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
      }

      .nav-row:focus-visible {
        outline: none;
        box-shadow: inset var(--kc-focus-ring);
      }

      .nav-row:first-child:focus-visible {
        border-top-left-radius: var(--ha-card-border-radius, 12px);
        border-top-right-radius: var(--ha-card-border-radius, 12px);
      }

      .nav-row:last-child:focus-visible {
        border-bottom-left-radius: var(--ha-card-border-radius, 12px);
        border-bottom-right-radius: var(--ha-card-border-radius, 12px);
      }

      .nav-list.has-footer .nav-row:last-child:focus-visible {
        border-bottom-left-radius: 0;
        border-bottom-right-radius: 0;
      }

      .nav-icon-wrap {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: color-mix(
          in srgb,
          var(--primary-color, #03a9f4) 16%,
          transparent
        );
        color: var(--primary-color, #03a9f4);
      }

      .nav-icon-wrap.is-journal {
        background: color-mix(in srgb, #26a69a 16%, transparent);
        color: #26a69a;
      }

      .nav-icon-wrap.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #f59e0b) 18%,
          transparent
        );
        color: var(--warning-color, #f59e0b);
      }

      .nav-icon-wrap.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 18%,
          transparent
        );
        color: var(--error-color, #e53935);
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
        overflow-wrap: anywhere;
      }

      .nav-sub {
        font-size: var(--kc-font-xs, 0.75rem);
        font-weight: 400;
        line-height: 16px;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        overflow-wrap: anywhere;
      }

      /* Exact 16px vertical slot (12px bar + 2px top/bottom margin) for zero CLS on hydration. */
      .nav-sub-skel {
        display: block;
        height: 12px;
        width: 148px;
        max-width: 72%;
        margin: 2px 0;
        border-radius: 4px;
      }

      .nav-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      /* WCAG 2.1 AA pill badges: primary-text-color + colored semantic icon (Light & Dark safe). */
      .nav-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.25;
        font-variant-numeric: tabular-nums;
        color: var(--primary-text-color);
        white-space: nowrap;
      }

      .nav-badge ha-icon {
        --mdc-icon-size: 14px;
        flex-shrink: 0;
      }

      .nav-badge.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #f59e0b) 13%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #f59e0b) 42%, transparent);
      }

      .nav-badge.is-warn ha-icon {
        color: var(--warning-color, #f59e0b);
      }

      .nav-badge.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 13%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--error-color, #e53935) 42%, transparent);
      }

      .nav-badge.is-danger ha-icon {
        color: var(--error-color, #e53935);
      }

      .nav-chevron {
        --mdc-icon-size: 20px;
        color: var(--secondary-text-color);
        opacity: 0.58;
        transition: opacity 0.14s ease, transform 0.14s ease, color 0.14s ease;
      }

      .nav-row:hover .nav-chevron {
        opacity: 0.95;
        color: var(--primary-color, #03a9f4);
        transform: translateX(2px);
      }

      .nav-err-wrap {
        padding: 10px 12px;
      }

      .nav-counter-fallback {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        padding: 7px 12px 7px 14px;
        border-top: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
        font-size: var(--kc-font-xs);
        line-height: 1.3;
        color: var(--secondary-text-color);
      }

      .nav-counter-msg {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }

      .nav-counter-msg ha-icon {
        --mdc-icon-size: 15px;
        opacity: 0.78;
        flex-shrink: 0;
      }

      .nav-counter-fallback .kc-retry-btn {
        min-height: 26px;
        padding: 3px 9px;
      }

      .nav-empty-wrap {
        padding: 12px 14px;
      }

      @container (max-width: 340px) {
        .nav-badge {
          padding: 2px 7px;
          gap: 3px;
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
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
  };

  static getStubConfig(): NavCardConfig {
    return {
      type: "custom:kraut-control-nav-card",
      journal_path: "growbox-journal",
      devices_path: "growbox-devices",
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastFetchKey = "";
  private _fetchSeq = 0;
  private _retryAfterMs = 0;
  private _timerId: ReturnType<typeof setInterval> | null = null;
  private _wsSub: WsSubscriptionController<NavSummaryPayload>;

  declare private _config: NavCardConfig;
  declare private _data: NavSummaryPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._wsSub = new WsSubscriptionController<NavSummaryPayload>(this, {
      subscribeType: "kraut_control/subscribe_nav_summary",
      fallbackType: "kraut_control/nav_summary",
      onData: (payload) => {
        this._data = payload;
        this._loading = false;
        this._error = null;
        this._retryAfterMs = 0;
        this._lastFetchKey = this._computeWatchKey();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30_000;
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._timerId === null) {
      const id = setInterval(() => {
        if (this._wsSub.isSubscribed) return;
        if (typeof document !== "undefined" && document.visibilityState === "hidden") {
          return;
        }
        this._lastFetchKey = "";
        void this._maybeRefresh();
      }, _BG_REFRESH_MS);
      unrefTimer(id);
      this._timerId = id;
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._fetchSeq += 1;
    this._loading = false;
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
  }

  setConfig(config: NavCardConfig): void {
    this._config = config || {};
    this._lastFetchKey = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._maybeRefresh();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (hass) {
      void this._maybeRefresh();
    } else {
      this._fetchSeq += 1;
      this._loading = false;
      this._wsSub.sync(null, "", {});
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 2;
  }

  getGridOptions(): { columns: number | string; rows: string } {
    return { columns: "full", rows: "auto" };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  // Gates fallback `callWS` polling against unrelated HA state ticks when WS push is absent.
  private _computeWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const states = this._hass?.states;
    const statusEid = this._data?.status_entity_id || cfgEntity;
    const runDayEid = this._data?.run_day_entity_id || "";
    const phaseEid = this._data?.phase_entity_id || "";
    const akfEid = this._data?.carbon_filter_entity_id || "";
    const statusObj = statusEid && states ? states[statusEid] : undefined;
    const statusSig = statusObj
      ? `${statusObj.state}|${String(statusObj.attributes?.excluded_actuators_count ?? "")}|${String(statusObj.attributes?.manual_override_active ?? "")}|${statusObj.last_updated ?? ""}`
      : "";
    const runDayState = runDayEid && states ? (states[runDayEid]?.state ?? "") : "";
    const phaseState = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const akfState = akfEid && states ? (states[akfEid]?.state ?? "") : "";
    const actSigs = (this._data?.actuator_entity_ids ?? [])
      .map((eid) => (states ? (states[eid]?.state ?? "") : ""))
      .join(",");
    return `${lang}|${growbox}|${cfgEntity}|${statusSig}|${runDayState}|${phaseState}|${akfState}|${actSigs}`;
  }

  private _syncPushSubscription(force = false): boolean {
    if (!this._hass?.connection?.subscribeMessage) return false;
    const lang = this._resolvedLang();
    const params: Record<string, unknown> = { language: lang };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    const key = `${lang}|${this._config.growbox || ""}|${this._config.entity || ""}`;
    if (force && !this._wsSub.isSubscribed) {
      // Clear WsSubscriptionController's fallback cooldown so explicit Retry re-subscribes immediately.
      this._wsSub.sync(null, "", {});
    }
    this._wsSub.sync(this._hass, key, params);
    return true;
  }

  private _retry(): void {
    this._error = null;
    this._retryAfterMs = 0;
    this._lastFetchKey = "";
    void this._maybeRefresh(true);
  }

  private async _maybeRefresh(force = false): Promise<void> {
    if (this._syncPushSubscription(force)) return;
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextKey = this._computeWatchKey();
    if (
      !force &&
      nextKey === this._lastFetchKey &&
      (this._data !== null || this._loading || Date.now() < this._retryAfterMs)
    ) {
      return;
    }
    this._lastFetchKey = nextKey;
    const seq = ++this._fetchSeq;
    this._loading = true;
    this._error = null;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/nav_summary",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) {
        wsMsg.growbox = this._config.growbox;
      }
      if (this._config.entity) {
        wsMsg.entity_id = this._config.entity;
      }
      const payload = await this._hass.callWS<NavSummaryPayload>(wsMsg);
      if (seq !== this._fetchSeq) return;
      this._data = payload;
      this._retryAfterMs = 0;
      // Recompute after populating `_data` so newly discovered entity IDs do not trigger an
      // immediate duplicate fetch on the next `hass` tick.
      this._lastFetchKey = this._computeWatchKey();
    } catch (err) {
      if (seq !== this._fetchSeq) return;
      this._error = extractHaErrorMessage(err);
      this._retryAfterMs = Date.now() + 15_000;
    } finally {
      if (seq === this._fetchSeq) {
        this._loading = false;
      }
    }
  }

  private _lbl(key: NavCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(NAV_CARD_I18N, this._resolvedLang(), key, this._data?.labels, params);
  }

  // Trigger Home Assistant's client-side SPA router without a full page reload.
  private _navigate(targetPath: string | undefined): void {
    navigateToLovelacePath(targetPath);
  }

  private _renderSubtitle(text: string | null): TemplateResult | typeof nothing {
    if (text !== null) {
      return html`<span class="nav-sub">${text}</span>`;
    }
    if (this._error) {
      return nothing;
    }
    return html`
      <span
        class="nav-sub-skel kc-skel-box"
        aria-busy="true"
        aria-label=${this._lbl("loading")}
      ></span>
    `;
  }

  protected override render(): TemplateResult {
    if (this._data && !this._data.found && !this._error) {
      return html`
        <ha-card>
          <div class="nav-empty-wrap">
            <div class="kc-empty-state">
              <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
              <span>${this._data.empty_message || this._lbl("empty_growbox")}</span>
            </div>
          </div>
        </ha-card>
      `;
    }

    const d = this._data?.found ? this._data : null;
    const lang = this._resolvedLang();
    const journalPath = this._config.journal_path;
    const devicesPath = this._config.devices_path;
    const showDevices = this._config.show_devices !== false && Boolean(devicesPath);
    const hasRows = Boolean(journalPath) || showDevices;

    if (!hasRows && !this._error) {
      return html`
        <ha-card>
          <div class="nav-empty-wrap">
            <div class="kc-empty-state">
              <ha-icon icon="mdi:compass-off-outline" aria-hidden="true"></ha-icon>
              <span>${this._lbl("no_links")}</span>
            </div>
          </div>
        </ha-card>
      `;
    }

    const paused = Number(d?.devices_paused ?? 0);
    const faults = Number(d?.devices_fault ?? 0);
    const akfStatus = d?.carbon_filter_status ?? null;
    const akfWearPct =
      typeof d?.carbon_filter_wear_pct === "number" && Number.isFinite(d.carbon_filter_wear_pct)
        ? Math.round(Math.max(0, Math.min(100, d.carbon_filter_wear_pct)))
        : null;

    const journalSub = d ? formatJournalNavSubtitle(d, lang) : null;
    const devicesSub = d ? formatDevicesNavSubtitle(d, lang) : null;
    const journalIconCls = akfStatus === "replace" ? "is-danger" : "is-journal";
    const devicesIconCls = faults > 0 ? "is-danger" : paused > 0 ? "is-warn" : "";

    const hasFooter = Boolean(this._error && hasRows);

    return html`
      <ha-card>
        ${
          this._error && !hasRows
            ? html`
              <div class="nav-err-wrap">
                <div class="kc-error-box" role="alert">
                  <span class="kc-error-msg">
                    <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                    <span>${this._error}</span>
                  </span>
                  <button
                    type="button"
                    class="kc-retry-btn"
                    @click=${() => this._retry()}
                  >
                    <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                    <span>${this._lbl("retry")}</span>
                  </button>
                </div>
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
                  journalPath
                    ? html`
                      <button
                        type="button"
                        class="nav-row"
                        data-nav="journal"
                        @click=${() => this._navigate(journalPath)}
                      >
                        <span class="nav-icon-wrap ${journalIconCls}" aria-hidden="true">
                          <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                        </span>
                        <span class="nav-text">
                          <span class="nav-title">
                            ${this._lbl("journal_title")}
                          </span>
                          ${this._renderSubtitle(journalSub)}
                        </span>
                        <span class="nav-right">
                          ${
                            akfStatus === "replace"
                              ? html`
                                <span class="nav-badge is-danger" data-nav-akf="replace">
                                  <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
                                  <span>${this._lbl("akf_replace_badge")}</span>
                                </span>
                              `
                              : akfStatus === "warning" && akfWearPct !== null
                                ? html`
                                  <span class="nav-badge is-warn" data-nav-akf="warning">
                                    <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
                                    <span>${this._lbl("akf_warning_badge", { pct: akfWearPct })}</span>
                                  </span>
                                `
                                : nothing
                          }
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
                        @click=${() => this._navigate(devicesPath)}
                      >
                        <span
                          class="nav-icon-wrap ${devicesIconCls}"
                          aria-hidden="true"
                        >
                          <ha-icon icon="mdi:devices"></ha-icon>
                        </span>
                        <span class="nav-text">
                          <span class="nav-title">
                            ${this._lbl("devices_title")}
                          </span>
                          ${this._renderSubtitle(devicesSub)}
                        </span>
                        <span class="nav-right">
                          ${
                            faults > 0
                              ? html`
                                <span class="nav-badge is-danger">
                                  <ha-icon
                                    icon="mdi:alert-circle-outline"
                                    aria-hidden="true"
                                  ></ha-icon>
                                  <span>${formatFaultBadgeLabel(faults, d, lang)}</span>
                                </span>
                              `
                              : paused > 0
                                ? html`
                                  <span class="nav-badge is-warn">
                                    <ha-icon
                                      icon="mdi:pause-circle-outline"
                                      aria-hidden="true"
                                    ></ha-icon>
                                    <span>${this._lbl("paused_badge", { count: paused })}</span>
                                  </span>
                                `
                                : nothing
                          }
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
              <div class="nav-counter-fallback" role="status">
                <span class="nav-counter-msg" title=${this._error || ""}>
                  <ha-icon icon="mdi:sync-off" aria-hidden="true"></ha-icon>
                  <span>${this._lbl("counters_unavailable")}</span>
                </span>
                <button
                  type="button"
                  class="kc-retry-btn"
                  @click=${() => this._retry()}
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

registerCustomCard({
  type: "kraut-control-nav-card",
  name: "KrautControl Subview Navigation",
  description:
    "Reactive live navigation rows linking to a growbox's Run & Journal and Devices & Control subviews with live photo, note, filter wear, pause, and fault counters.",
  preview: true,
});
