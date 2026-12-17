/**
 * Live Regulated Devices & Per-Device Exclusion Card
 * (`custom:kraut-control-actuators-card`).
 *
 * Shows every managed growbox, irrigation, and linked Lung-Room actuator with
 * live actual → target state, localized controller reason, P0–P4 priority
 * badge, active manual holds, and 1-click temporary or indefinite exclusion
 * (backed by ``kraut_control.set_actuator_exclusion`` while keeping P0 safety
 * cutoffs active).
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_DIVIDER_LIST_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import type {
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  HomeAssistant,
} from "../types.ts";

export interface ActuatorsCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  scope?: "all" | "tent" | "lung_room";
  show_header?: boolean;
  language?: string;
}

/** Format remaining duration until an ISO UTC timestamp cleanly (e.g. ``18 min``, ``1 h 42 min``, ``1 d 2 h``). */
export function formatRemainingUntil(
  isoUntil: string | null,
  nowMs: number,
): string | null {
  if (!isoUntil) return null;
  const targetMs = Date.parse(isoUntil);
  if (!Number.isFinite(targetMs)) return null;
  const diffMin = Math.max(1, Math.ceil((targetMs - nowMs) / 60000));
  if (diffMin < 60) {
    return `${diffMin} min`;
  }
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours < 24) {
    return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  }
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days} d ${remH} h` : `${days} d`;
}

function priorityClass(priority: string | null): string {
  switch (priority) {
    case "P0":
      return "prio-p0";
    case "P1":
      return "prio-p1";
    case "P2":
      return "prio-p2";
    case "P3":
      return "prio-p3";
    case "P4":
      return "prio-p4";
    default:
      return "prio-none";
  }
}

const _POWER_REFRESH_THROTTLE_MS = 2500;
const _PERIODIC_REFRESH_MS = 30000;

/** Quantize numeric power sensor readings to 0.5 W buckets so sub-0.5 W jitter does not spam WS calls. */
export function quantizePowerState(rawState: string | undefined): string {
  if (rawState === undefined) return "";
  const num = Number(rawState);
  if (Number.isFinite(num)) {
    return String(Math.round(num * 2) / 2);
  }
  return rawState;
}

export class KrautControlActuatorsCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_DIVIDER_LIST_STYLES,
    css`
    ha-card {
      padding: 14px 16px;
      color: var(--primary-text-color);
      background: var(--kc-surface-card);
    }
    .ac-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 8px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .ac-title {
      font-size: var(--kc-card-title-size, 1rem);
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .ac-summary-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-bottom: 8px;
    }
    .ac-badge {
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
    .ac-badge.is-amber {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 16%,
        transparent
      );
      border-color: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 55%,
        transparent
      );
      color: var(--primary-text-color);
    }
    .ac-safety-note {
      font-size: var(--kc-font-xs);
      line-height: var(--kc-lh-normal);
      color: var(--secondary-text-color);
      padding: 7px 10px;
      border-radius: var(--kc-radius-s);
      margin-bottom: 8px;
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 10%,
        transparent
      );
      border: 1px solid
        color-mix(in srgb, var(--warning-color, #ff9800) 38%, transparent);
    }
    .ac-list {
      display: flex;
      flex-direction: column;
      gap: 0;
    }
    .ac-row {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 10px 6px;
      border-top: 1px solid var(--kc-divider);
      background: transparent;
      transition: background-color 0.15s ease;
    }
    .ac-row:first-child {
      border-top: none;
    }
    .ac-row:hover {
      background: var(--kc-hover-bg);
      border-radius: var(--kc-radius-s);
    }
    .ac-row.is-excluded {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 10%,
        transparent
      );
      border-radius: var(--kc-radius-s);
    }
    .ac-row.is-hold {
      background: color-mix(in srgb, #fb8c00 8%, transparent);
      border-radius: var(--kc-radius-s);
    }
    .ac-row.is-fault {
      background: color-mix(
        in srgb,
        var(--error-color, #e53935) 8%,
        transparent
      );
      border-radius: var(--kc-radius-s);
    }
    .ac-row-main {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .ac-ident {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      min-width: 0;
      flex: 1 1 160px;
      background: none;
      border: none;
      padding: 0;
      margin: 0;
      text-align: left;
      color: inherit;
      cursor: pointer;
      font: inherit;
    }
    .ac-ident:hover .ac-name {
      text-decoration: underline;
    }
    .ac-icon {
      --mdc-icon-size: 20px;
      color: var(--primary-color, #03a9f4);
      margin-top: 1px;
      flex: 0 0 auto;
    }
    .ac-row.is-excluded .ac-icon,
    .ac-row.is-hold .ac-icon {
      color: var(--warning-color, #ff9800);
    }
    .ac-row.is-fault .ac-icon {
      color: var(--error-color, #e53935);
    }
    .ac-ident-text {
      min-width: 0;
    }
    .ac-name {
      font-size: var(--kc-font-m);
      font-weight: 600;
      line-height: var(--kc-lh-tight);
      word-break: break-word;
    }
    .ac-sub {
      font-size: var(--kc-font-xs);
      color: var(--secondary-text-color);
      margin-top: 2px;
    }
    .ac-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 0 0 auto;
    }
    .ac-btn {
      appearance: none;
      border: 1px solid var(--kc-border-strong);
      background: var(--kc-surface-card);
      color: var(--primary-text-color);
      border-radius: var(--kc-radius-pill);
      padding: 5px 11px;
      font-size: var(--kc-font-xs);
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      font-family: inherit;
    }
    .ac-btn:hover:not(:disabled) {
      border-color: var(--primary-color, #03a9f4);
    }
    .ac-btn:disabled {
      opacity: 0.55;
      cursor: default;
    }
    .ac-btn.is-resume {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 20%,
        transparent
      );
      border-color: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 65%,
        transparent
      );
    }
    .ac-details {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: var(--kc-font-s);
      line-height: 1.38;
    }
    .ac-state-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: var(--kc-radius-s);
      font-family: var(--code-font-family, monospace);
      font-size: var(--kc-font-xs);
      background: var(--kc-surface-subtle);
      border: 1px solid var(--kc-divider);
    }
    .ac-prio {
      display: inline-block;
      padding: 2px 7px;
      border-radius: var(--kc-radius-s);
      font-size: var(--kc-font-xs);
      font-weight: 700;
      letter-spacing: 0.02em;
    }
    .prio-p0 {
      background: color-mix(
        in srgb,
        var(--error-color, #e53935) 20%,
        transparent
      );
      color: var(--error-color, #e53935);
    }
    .prio-p1 {
      background: color-mix(in srgb, #f4511e 18%, transparent);
      color: #f4511e;
    }
    .prio-p2 {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 18%,
        transparent
      );
      color: var(--warning-color, #e65100);
    }
    .prio-p3 {
      background: color-mix(in srgb, #26a69a 18%, transparent);
      color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
    }
    .prio-p4 {
      background: color-mix(in srgb, #5c6bc0 18%, transparent);
      color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
    }
    button:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }
    .prio-none {
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color);
    }
    .ac-reason {
      color: var(--secondary-text-color);
    }
    .ac-menu {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      padding-top: 4px;
      border-top: 1px dashed var(--divider-color, rgba(127, 127, 127, 0.25));
    }
    .ac-menu-btn {
      appearance: none;
      border: 1px solid
        color-mix(in srgb, var(--warning-color, #ff9800) 50%, transparent);
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 12%,
        transparent
      );
      color: var(--primary-text-color);
      border-radius: var(--kc-radius-s);
      padding: 5px 10px;
      font-size: var(--kc-font-xs);
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
    }
    .ac-menu-btn:hover:not(:disabled) {
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 24%,
        transparent
      );
    }
    .ac-menu-btn.is-cancel {
      border-color: var(--kc-border-strong);
      background: transparent;
      color: var(--secondary-text-color);
    }
    .ac-hint {
      font-size: var(--kc-font-m);
      color: var(--secondary-text-color);
    }
    .ac-error {
      font-size: var(--kc-font-s);
      color: var(--error-color, #d9534f);
      margin-bottom: 6px;
    }
  `,
  ];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _actionError: { state: true },
    _openMenuId: { state: true },
    _busyIds: { state: true },
    _nowMs: { state: true },
  };

  static getStubConfig(): ActuatorsCardConfig {
    return {
      type: "custom:kraut-control-actuators-card",
      show_header: true,
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastCoreWatchKey = "";
  private _lastPowerWatchKey = "";
  private _lastPowerRefreshMs = 0;
  private _powerDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _fetchSeq = 0;
  private _retryAfterMs = 0;
  private _timerId: ReturnType<typeof setInterval> | null = null;

  declare private _config: ActuatorsCardConfig;
  declare private _data: ActuatorOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _actionError: string | null;
  declare private _openMenuId: string | null;
  declare private _busyIds: Set<string>;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._actionError = null;
    this._openMenuId = null;
    this._busyIds = new Set();
    this._nowMs = Date.now();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._timerId === null) {
      this._timerId = setInterval(() => {
        this._nowMs = Date.now();
        if (
          this._hass &&
          !this._loading &&
          Date.now() >= this._retryAfterMs &&
          (typeof document === "undefined" || !document.hidden)
        ) {
          void this._maybeRefresh(true);
        }
      }, _PERIODIC_REFRESH_MS);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
    if (this._powerDebounceTimer !== null) {
      clearTimeout(this._powerDebounceTimer);
      this._powerDebounceTimer = null;
    }
  }

  setConfig(config: ActuatorsCardConfig): void {
    this._config = config || {};
    this._lastCoreWatchKey = "";
    this._lastPowerWatchKey = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._maybeRefresh();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (hass) {
      void this._maybeRefresh();
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    const count = this._data?.devices?.length ?? 3;
    return Math.max(3, Math.min(10, 1 + count));
  }

  getGridOptions(): { columns: number | string; rows: string } {
    return { columns: 12, rows: "auto" };
  }

  private _resolvedLang(): string {
    return (
      this._config.language ||
      this._hass?.locale?.language ||
      this._hass?.language ||
      "en"
    );
  }

  private _computeCoreWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const scope = this._config.scope || "all";
    const states = this._hass?.states;
    const statusEid = this._data?.status_entity_id || cfgEntity;
    const roomEid = this._data?.lung_room_status_entity_id || "";
    const parts: string[] = [lang, growbox, cfgEntity, scope];
    if (statusEid && states && states[statusEid]) {
      const s = states[statusEid];
      parts.push(
        s?.state ?? "",
        String(s?.last_updated ?? ""),
        String(s?.attributes?.reason_key ?? ""),
        String(s?.attributes?.excluded_actuators_count ?? ""),
        String(s?.attributes?.manual_override_active ?? ""),
      );
    }
    if (roomEid && states && states[roomEid]) {
      const rs = states[roomEid];
      parts.push(rs?.state ?? "", String(rs?.last_updated ?? ""));
    }
    if (this._data?.devices && states) {
      for (const dev of this._data.devices) {
        const ds = states[dev.actuator_id];
        if (ds) {
          parts.push(
            `${dev.actuator_id}=${ds.state}:${String(ds.attributes?.percentage ?? ds.attributes?.brightness ?? "")}:${String(ds.attributes?.hvac_action ?? "")}:${String(ds.attributes?.temperature ?? "")}`,
          );
        }
      }
    }
    return parts.join("|");
  }

  private _computePowerWatchKey(): string {
    const states = this._hass?.states;
    if (!this._data?.devices || !states) return "";
    const parts: string[] = [];
    const seen = new Set<string>();
    for (const dev of this._data.devices) {
      const pid = dev.power_sensor_entity_id;
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      const ps = states[pid];
      if (ps) {
        parts.push(`${pid}=${quantizePowerState(ps.state)}`);
      }
    }
    return parts.join("|");
  }

  private async _maybeRefresh(force = false): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextCoreKey = this._computeCoreWatchKey();
    const nextPowerKey = this._computePowerWatchKey();
    const coreChanged = nextCoreKey !== this._lastCoreWatchKey;
    const powerChanged = nextPowerKey !== this._lastPowerWatchKey;

    if (!force && !coreChanged && !powerChanged) {
      if (
        this._data !== null ||
        this._loading ||
        Date.now() < this._retryAfterMs
      ) {
        return;
      }
    }

    if (!force && !coreChanged && powerChanged && this._data !== null) {
      const now = Date.now();
      const elapsed = now - this._lastPowerRefreshMs;
      if (elapsed < _POWER_REFRESH_THROTTLE_MS) {
        if (this._powerDebounceTimer === null) {
          this._powerDebounceTimer = setTimeout(() => {
            this._powerDebounceTimer = null;
            this._lastPowerRefreshMs = Date.now();
            void this._maybeRefresh(true);
          }, _POWER_REFRESH_THROTTLE_MS - elapsed);
        }
        return;
      }
      this._lastPowerRefreshMs = now;
    }

    if (this._powerDebounceTimer !== null) {
      clearTimeout(this._powerDebounceTimer);
      this._powerDebounceTimer = null;
    }
    this._lastCoreWatchKey = nextCoreKey;
    this._lastPowerWatchKey = nextPowerKey;

    const seq = ++this._fetchSeq;
    this._loading = true;
    this._error = null;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/actuator_overview",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) {
        wsMsg.growbox = this._config.growbox;
      }
      if (this._config.entity) {
        wsMsg.entity_id = this._config.entity;
      }
      if (this._config.scope) {
        wsMsg.scope = this._config.scope;
      }
      const payload = await this._hass.callWS<ActuatorOverviewPayload>(wsMsg);
      if (seq !== this._fetchSeq) return;
      this._data = payload;
      this._nowMs = Date.now();
      this._retryAfterMs = 0;
      this._lastCoreWatchKey = this._computeCoreWatchKey();
      this._lastPowerWatchKey = this._computePowerWatchKey();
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

  private _lbl(key: string, fallback: string): string {
    return this._data?.labels?.[key] ?? fallback;
  }

  private _openMoreInfo(entityId: string): void {
    this.dispatchEvent(
      new CustomEvent("hass-more-info", {
        bubbles: true,
        composed: true,
        detail: { entityId },
      }),
    );
  }

  private async _setExclusion(
    actuatorId: string,
    excluded: boolean,
    durationMinutes?: number,
  ): Promise<void> {
    const statusEid = this._data?.status_entity_id || this._config.entity;
    if (!this._hass || !statusEid || this._busyIds.has(actuatorId)) return;
    const nextBusy = new Set(this._busyIds);
    nextBusy.add(actuatorId);
    this._busyIds = nextBusy;
    this._actionError = null;
    this._openMenuId = null;
    const serviceData: Record<string, unknown> = {
      actuator_entity_id: actuatorId,
      excluded,
    };
    if (excluded && typeof durationMinutes === "number") {
      serviceData.duration_minutes = durationMinutes;
    }
    try {
      if (typeof this._hass.callService === "function") {
        await this._hass.callService(
          "kraut_control",
          "set_actuator_exclusion",
          serviceData,
          { entity_id: statusEid },
        );
      } else {
        await this._hass.callWS({
          type: "call_service",
          domain: "kraut_control",
          service: "set_actuator_exclusion",
          service_data: serviceData,
          target: { entity_id: statusEid },
        });
      }
      await this._maybeRefresh(true);
    } catch (err) {
      this._actionError = extractHaErrorMessage(err);
    } finally {
      const doneBusy = new Set(this._busyIds);
      doneBusy.delete(actuatorId);
      this._busyIds = doneBusy;
    }
  }

  private _renderDeviceRow(dev: ActuatorOverviewDevice): TemplateResult {
    const isExcluded = dev.excluded;
    const isHold = dev.control_state === "manual_hold";
    const isFault =
      dev.control_state === "unavailable" ||
      dev.control_state === "mode_conflict";
    const rowCls = isExcluded
      ? "ac-row is-excluded"
      : isHold
        ? "ac-row is-hold"
        : isFault
          ? "ac-row is-fault"
          : "ac-row";
    const busy = this._busyIds.has(dev.actuator_id);
    const menuOpen = this._openMenuId === dev.actuator_id;

    let ctrlBadge: TemplateResult | typeof nothing = nothing;
    if (isExcluded) {
      const rem = formatRemainingUntil(dev.excluded_until, this._nowMs);
      const text = rem
        ? this._lbl("paused_remaining", "Paused · {duration}").replace(
            "{duration}",
            rem,
          )
        : this._lbl("paused_indefinite", "Paused · Manual");
      ctrlBadge = html`<span class="ac-badge is-amber">⏸ ${text}</span>`;
    } else if (isHold) {
      const rem = formatRemainingUntil(dev.manual_hold_until, this._nowMs);
      const text = rem
        ? this._lbl("hold_remaining", "Hold · {duration}").replace(
            "{duration}",
            rem,
          )
        : dev.control_state_label;
      ctrlBadge = html`<span class="ac-badge is-amber">✋ ${text}</span>`;
    }

    const showTarget =
      dev.has_command && dev.target_label && dev.target_label !== "—";

    return html`
      <div class="${rowCls}" data-actuator-id="${dev.actuator_id}">
        <div class="ac-row-main">
          <button
            type="button"
            class="ac-ident"
            @click=${() => this._openMoreInfo(dev.actuator_id)}
            title="${dev.actuator_id}"
          >
            <ha-icon class="ac-icon" icon="${dev.icon}"></ha-icon>
            <div class="ac-ident-text">
              <div class="ac-name">${dev.name}</div>
              <div class="ac-sub">${dev.role_label} · ${dev.scope_label}</div>
            </div>
          </button>

          <div class="ac-actions">
            ${ctrlBadge}
            ${isExcluded || isHold
              ? html`
                  <button
                    type="button"
                    class="ac-btn is-resume"
                    ?disabled=${busy}
                    @click=${() => this._setExclusion(dev.actuator_id, false)}
                  >
                    ▶ ${this._lbl("resume_btn", "Resume")}
                  </button>
                `
              : html`
                  <button
                    type="button"
                    class="ac-btn"
                    ?disabled=${busy}
                    aria-expanded=${menuOpen ? "true" : "false"}
                    @click=${() => {
                      this._openMenuId = menuOpen ? null : dev.actuator_id;
                    }}
                  >
                    ⏸ ${this._lbl("pause_btn", "Pause")}
                  </button>
                `}
          </div>
        </div>

        <div class="ac-details">
          <span class="ac-state-pill">
            ${dev.actual_label}${showTarget ? ` → ${dev.target_label}` : ""}
          </span>
          ${typeof dev.power_w === "number"
            ? html`<span class="ac-badge">${dev.power_w} W</span>`
            : nothing}
          ${dev.priority
            ? html`
                <span class="ac-prio ${priorityClass(dev.priority)}">
                  ${dev.priority}
                </span>
              `
            : nothing}
          <span class="ac-reason">${dev.reason_label}</span>
        </div>

        ${menuOpen
          ? html`
              <div class="ac-menu">
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${busy}
                  @click=${() => this._setExclusion(dev.actuator_id, true, 30)}
                >
                  ${this._lbl("opt_30m", "30 min")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${busy}
                  @click=${() => this._setExclusion(dev.actuator_id, true, 120)}
                >
                  ${this._lbl("opt_2h", "2 h")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${busy}
                  @click=${() =>
                    this._setExclusion(dev.actuator_id, true, 1440)}
                >
                  ${this._lbl("opt_24h", "24 h")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn"
                  ?disabled=${busy}
                  @click=${() => this._setExclusion(dev.actuator_id, true)}
                >
                  ${this._lbl("opt_indefinite", "Until resumed")}
                </button>
                <button
                  type="button"
                  class="ac-menu-btn is-cancel"
                  @click=${() => {
                    this._openMenuId = null;
                  }}
                >
                  ${this._lbl("cancel_btn", "Cancel")}
                </button>
              </div>
            `
          : nothing}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    if (this._error) {
      return html`
        <ha-card>
          <div class="ac-error">${this._error}</div>
        </ha-card>
      `;
    }
    if (!this._data) {
      return html`
        <ha-card>
          <div class="ac-hint">
            ${this._loading
              ? "Loading regulated devices…"
              : "Waiting for KrautControl…"}
          </div>
        </ha-card>
      `;
    }
    if (!this._data.found) {
      return html`
        <ha-card>
          <div class="ac-hint">
            ${this._data.empty_message ||
            "No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;
    }

    const d = this._data;
    const showHeader = this._config.show_header !== false;
    const devices = Array.isArray(d.devices) ? d.devices : [];
    const excludedCount = d.excluded_count ?? 0;
    const holdCount = d.manual_hold_count ?? 0;

    return html`
      <ha-card>
        ${showHeader
          ? html`
              <div class="ac-header">
                <div class="ac-title">
                  ⚙️ ${this._lbl("heading", "Regulated Devices")}
                </div>
                ${d.growbox
                  ? html`<span class="ac-badge">${d.growbox}</span>`
                  : nothing}
              </div>
            `
          : nothing}

        ${excludedCount > 0 || holdCount > 0
          ? html`
              <div class="ac-summary-bar">
                ${excludedCount > 0
                  ? html`
                      <span class="ac-badge is-amber">
                        ⏸
                        ${this._lbl(
                          "summary_excluded",
                          "{count} paused",
                        ).replace("{count}", String(excludedCount))}
                      </span>
                    `
                  : nothing}
                ${holdCount > 0
                  ? html`
                      <span class="ac-badge is-amber">
                        ✋
                        ${this._lbl(
                          "summary_holds",
                          "{count} manual hold",
                        ).replace("{count}", String(holdCount))}
                      </span>
                    `
                  : nothing}
              </div>
            `
          : nothing}

        ${excludedCount > 0
          ? html`
              <div class="ac-safety-note">
                🛡️
                ${this._lbl(
                  "p0_safety_note",
                  "P0 emergency cutoffs (water leak, ≥ 43 °C over-temp) remain active even while paused.",
                )}
              </div>
            `
          : nothing}

        ${this._actionError
          ? html`<div class="ac-error" role="alert">${this._actionError}</div>`
          : nothing}

        ${devices.length === 0
          ? html`
              <div class="ac-hint">
                ${this._lbl(
                  "empty",
                  "No actuators configured for this growbox yet.",
                )}
              </div>
            `
          : html`
              <div class="ac-list">
                ${devices.map((dev) => this._renderDeviceRow(dev))}
              </div>
            `}
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-actuators-card", KrautControlActuatorsCard);

registerCustomCard({
  type: "kraut-control-actuators-card",
  name: "KrautControl Regulated Devices",
  description:
    "Live overview of all regulated growbox, irrigation, and Lung-Room actuators with actual/target state, reason, P0–P4 priority, and 1-click temporary exclusion.",
  preview: true,
});
