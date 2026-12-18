/**
 * Reactive Subview Navigation Card (`custom:kraut-control-nav-card`).
 *
 * Compact divider-list navigation tile for a growbox main tab linking to the
 * two detail subviews without F5 lag:
 * 1. Grow Journal & History  (`Day 9 · 8 photos · 2 notes`)
 * 2. Devices & Control       (`4 active · 0 paused`, with live amber/red badges)
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { NAV_CARD_I18N, type NavCardI18nKey } from "../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_ALERT_STYLES, KC_DIVIDER_LIST_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import type { HomeAssistant, NavSummaryPayload } from "../types.ts";
import { resolveCardLabels, resolveCardLang, tCard, unrefTimer } from "./shared.ts";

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

/**
 * Resolve a relative Lovelace view path (e.g. `growbox-andi-journal`) against
 * the active dashboard URL (`/kraut-control/growbox-andi` -> `/kraut-control/growbox-andi-journal`).
 */
export function resolveNavigationPath(currentPathname: string, targetPath: string): string {
  const cleanTarget = targetPath.trim();
  if (!cleanTarget) return currentPathname || "/";
  if (cleanTarget.startsWith("/")) {
    // Collapse leading `//...` so protocol-relative paths never trigger pushState SecurityError
    return `/${cleanTarget.replace(/^\/+/, "")}`;
  }
  const trimmed = (currentPathname || "").replace(/\/+$/, "");
  const segments = trimmed.split("/").filter(Boolean);
  // Lovelace view URLs are `/<dashboard>/<view>` (replace view) or `/<dashboard>` (append view).
  if (segments.length >= 2) {
    return `/${segments.slice(0, -1).join("/")}/${cleanTarget}`;
  }
  if (segments.length === 1) {
    return `/${segments[0]}/${cleanTarget}`;
  }
  return `/${cleanTarget}`;
}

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

/** Format the live subtitle for the Devices & Control navigation row. */
export function formatDevicesNavSubtitle(data: NavSummaryPayload, lang?: string): string {
  const labels = resolveCardLabels(NAV_CARD_I18N, lang ?? data.language, data.labels);
  const total = Math.max(0, Number(data.devices_total ?? 0));
  const active = Math.max(0, Number(data.devices_active ?? 0));
  const paused = Math.max(0, Number(data.devices_paused ?? 0));
  if (total === 0) {
    return labels.no_devices;
  }
  const activeText = labels.active_count.replace("{count}", String(active));
  const pausedText = labels.paused_count.replace("{count}", String(paused));
  return `${activeText} · ${pausedText}`;
}

export class KrautControlNavCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_DIVIDER_LIST_STYLES,
    KC_ALERT_STYLES,
    css`
      ha-card {
        overflow: hidden;
        padding: 4px 0;
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
      }

      .nav-list {
        display: flex;
        flex-direction: column;
      }

      .nav-row {
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        min-height: 56px;
        padding: 10px 14px;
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

      .nav-row:focus-visible {
        outline: none;
        box-shadow: inset var(--kc-focus-ring);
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
          var(--primary-color, #03a9f4) 14%,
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
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #ff9800);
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
        --mdc-icon-size: 20px;
      }

      .nav-text {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .nav-title {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: 1.25;
        color: var(--primary-text-color);
      }

      .nav-sub {
        font-size: var(--kc-font-s);
        line-height: 1.3;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }

      .nav-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      .nav-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.3;
        font-variant-numeric: tabular-nums;
      }

      .nav-badge.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #f57c00);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
      }

      .nav-badge.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 16%,
          transparent
        );
        color: var(--error-color, #e53935);
        border: 1px solid
          color-mix(in srgb, var(--error-color, #e53935) 45%, transparent);
      }

      .nav-chevron {
        --mdc-icon-size: 20px;
        color: var(--secondary-text-color);
        opacity: 0.72;
      }

      .nav-empty {
        padding: 12px 14px;
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }

      .nav-err-wrap {
        padding: 10px 14px;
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
    const statusObj = statusEid && states ? states[statusEid] : undefined;
    const statusSig = statusObj
      ? `${statusObj.state}|${String(statusObj.attributes?.excluded_actuators_count ?? "")}|${String(statusObj.attributes?.manual_override_active ?? "")}|${statusObj.last_updated ?? ""}`
      : "";
    const runDayState = runDayEid && states ? (states[runDayEid]?.state ?? "") : "";
    const phaseState = phaseEid && states ? (states[phaseEid]?.state ?? "") : "";
    const actSigs = (this._data?.actuator_entity_ids ?? [])
      .map((eid) => (states ? (states[eid]?.state ?? "") : ""))
      .join(",");
    return `${lang}|${growbox}|${cfgEntity}|${statusSig}|${runDayState}|${phaseState}|${actSigs}`;
  }

  private _syncPushSubscription(): boolean {
    if (!this._hass?.connection?.subscribeMessage) return false;
    const lang = this._resolvedLang();
    const params: Record<string, unknown> = { language: lang };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    const key = `${lang}|${this._config.growbox || ""}|${this._config.entity || ""}`;
    this._wsSub.sync(this._hass, key, params);
    return true;
  }

  private async _maybeRefresh(): Promise<void> {
    if (this._syncPushSubscription()) return;
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextKey = this._computeWatchKey();
    if (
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
    if (!targetPath) return;
    if (typeof window === "undefined") return;
    const resolved = resolveNavigationPath(window.location?.pathname ?? "", targetPath);
    if (window.history && typeof window.history.pushState === "function") {
      window.history.pushState(null, "", resolved);
    }
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }

  protected override render(): TemplateResult {
    if (this._error) {
      return html`
        <ha-card>
          <div class="nav-err-wrap">
            <div class="kc-alert is-error" role="alert">
              <span class="kc-alert-msg">${this._error}</span>
            </div>
          </div>
        </ha-card>
      `;
    }

    if (this._data && !this._data.found) {
      return html`
        <ha-card>
          <div class="nav-empty">
            ${this._data.empty_message || this._lbl("empty_growbox")}
          </div>
        </ha-card>
      `;
    }

    const d = this._data;
    const lang = this._resolvedLang();
    const journalPath = this._config.journal_path;
    const devicesPath = this._config.devices_path;
    const showDevices = this._config.show_devices !== false && Boolean(devicesPath);
    const paused = Number(d?.devices_paused ?? 0);
    const faults = Number(d?.devices_fault ?? 0);

    const journalSub = d ? formatJournalNavSubtitle(d, lang) : this._lbl("loading");
    const devicesSub = d ? formatDevicesNavSubtitle(d, lang) : this._lbl("loading");

    const devicesIconCls = faults > 0 ? "is-danger" : paused > 0 ? "is-warn" : "";

    return html`
      <ha-card>
        <div class="nav-list">
          ${
            journalPath
              ? html`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="journal"
                  @click=${() => this._navigate(journalPath)}
                >
                  <span class="nav-icon-wrap is-journal" aria-hidden="true">
                    <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("journal_title")}
                    </span>
                    <span class="nav-sub">${journalSub}</span>
                  </span>
                  <span class="nav-right" aria-hidden="true">
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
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
                    <span class="nav-sub">${devicesSub}</span>
                  </span>
                  <span class="nav-right">
                    ${
                      faults > 0
                        ? html`
                          <span class="nav-badge is-danger">
                            ${this._lbl("fault_badge", { count: faults })}
                          </span>
                        `
                        : paused > 0
                          ? html`
                            <span class="nav-badge is-warn">
                              ${this._lbl("paused_badge", { count: paused })}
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
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-nav-card", KrautControlNavCard);

registerCustomCard({
  type: "kraut-control-nav-card",
  name: "KrautControl Subview Navigation",
  description:
    "Reactive live navigation rows linking to a growbox's Journal & History and Devices & Control subviews with live photo, note, and pause counters.",
  preview: true,
});
