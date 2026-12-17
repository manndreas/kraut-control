/**
 * Live Regulated Devices & Per-Device Exclusion Card
 * (`custom:kraut-control-actuators-card`).
 *
 * Features (P4 redesign):
 * - Responsive container-query (`@container`) layout: 6-column table on desktop
 *   (`>= 680px`) and clean 2-line divider list on mobile (`< 680px`), no box-in-box.
 * - Role-colored icons when active, muted when off, amber when paused/hold, red on
 *   fault, plus subtle active status dot (respecting `prefers-reduced-motion`).
 * - Capability-honest Actual / Target display: single clean value when converged,
 *   highlighted `Actual → Target` arrow only on real divergence, no fake percentages
 *   for binary smart plugs.
 * - Composite Meltem KWL ventilation display (`In 20% · Out 20%`) with one pause control.
 * - Scope headings (`scope: "all"`) & visual grouping for `>= 2` same-role devices.
 * - Compact `36×36px` icon-only Pause / Resume / Extend (`+`) buttons and scope-isolated
 *   "Resume all" button (never calls global `resume_autopilot`).
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import {
  type ActuatorsCardConfig,
  type DeviceStatusDisplay,
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  type GroupedDeviceItem,
  groupActuatorDevices,
  priorityClass,
  type RoleGroupItem,
  roleAccentColor,
  type ScopeSection,
  type SingleDeviceItem,
} from "../actuators/helpers.ts";
import { ACTUATORS_CARD_STYLES } from "../actuators/styles.ts";
import "../components/tooltip.ts";
import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_DIVIDER_LIST_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type { ActuatorOverviewDevice, ActuatorOverviewPayload, HomeAssistant } from "../types.ts";
import {
  dispatchMoreInfo,
  quantizePowerState,
  resolveCardLang,
  resolveCardLangKey,
  unrefTimer,
} from "./shared.ts";

export type {
  ActuatorsCardConfig,
  DeviceStatusDisplay,
  GroupedDeviceItem,
  RoleGroupItem,
  ScopeSection,
  SingleDeviceItem,
};
export {
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  groupActuatorDevices,
  quantizePowerState,
  roleAccentColor,
};

const _POWER_REFRESH_THROTTLE_MS = 2500;
const _PERIODIC_REFRESH_MS = 30000;

export class KrautControlActuatorsCard extends LitElement {
  static override styles = [KC_TOKENS, KC_DIVIDER_LIST_STYLES, ACTUATORS_CARD_STYLES];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _actionError: { state: true },
    _openMenuId: { state: true },
    _openMenuMode: { state: true },
    _busyIds: { state: true },
    _resumingAll: { state: true },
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
  private _wsSub: WsSubscriptionController<ActuatorOverviewPayload>;

  declare private _config: ActuatorsCardConfig;
  declare private _data: ActuatorOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _actionError: string | null;
  declare private _openMenuId: string | null;
  declare private _openMenuMode: "pause" | "extend";
  declare private _busyIds: Set<string>;
  declare private _resumingAll: boolean;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._actionError = null;
    this._openMenuId = null;
    this._openMenuMode = "pause";
    this._busyIds = new Set();
    this._resumingAll = false;
    this._nowMs = Date.now();
    this._wsSub = new WsSubscriptionController<ActuatorOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_actuator_overview",
      fallbackType: "kraut_control/actuator_overview",
      onData: (payload) => {
        this._data = payload;
        this._loading = false;
        this._error = null;
        this._retryAfterMs = 0;
        this._nowMs = Date.now();
        this._reconcileOpenMenu();
        this._lastCoreWatchKey = this._computeCoreWatchKey();
        this._lastPowerWatchKey = this._computePowerWatchKey();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30_000;
      },
    });
  }

  private _hasExpiringTimers(): boolean {
    return Boolean(
      this._data?.devices?.some((d) => Boolean(d.excluded_until || d.manual_hold_until)),
    );
  }

  private _reconcileOpenMenu(): void {
    if (!this._openMenuId) return;
    const dev = this._data?.devices?.find((d) => d.actuator_id === this._openMenuId);
    if (!dev) {
      this._openMenuId = null;
      return;
    }
    const isPausedOrHold = dev.excluded || dev.control_state === "manual_hold";
    if (
      (this._openMenuMode === "extend" && !isPausedOrHold) ||
      (this._openMenuMode === "pause" && isPausedOrHold)
    ) {
      this._openMenuId = null;
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._timerId === null) {
      this._timerId = setInterval(() => {
        if (this._hasExpiringTimers()) {
          this._nowMs = Date.now();
        }
        if (this._wsSub.isSubscribed) return;
        if (
          this._hass &&
          !this._loading &&
          Date.now() >= this._retryAfterMs &&
          (typeof document === "undefined" || !document.hidden)
        ) {
          if (this._hass.connection?.subscribeMessage) {
            void this._syncPushSubscription(false);
          } else {
            void this._maybeRefresh(true);
          }
        }
      }, _PERIODIC_REFRESH_MS);
      unrefTimer(this._timerId);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._fetchSeq += 1;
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
    } else {
      this._wsSub.sync(null, "", {});
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    const count = this._data?.devices?.length ?? 3;
    return Math.max(3, Math.min(8, 1 + Math.ceil(count * 0.7)));
  }

  getGridOptions(): { columns: number | string; rows: string } {
    return { columns: 12, rows: "auto" };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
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
    if (statusEid && states?.[statusEid]) {
      const s = states[statusEid];
      parts.push(
        s?.state ?? "",
        String(s?.last_updated ?? ""),
        String(s?.attributes?.reason_key ?? ""),
        String(s?.attributes?.excluded_actuators_count ?? ""),
        String(s?.attributes?.manual_override_active ?? ""),
      );
    }
    if (roomEid && states?.[roomEid]) {
      const rs = states[roomEid];
      parts.push(rs?.state ?? "", String(rs?.last_updated ?? ""));
    }
    if (this._data?.devices && states) {
      for (const dev of this._data.devices) {
        const ds = states[dev.actuator_id];
        if (ds) {
          parts.push(
            `${dev.actuator_id}=${ds.state}:${String(ds.attributes?.percentage ?? ds.attributes?.brightness ?? ds.attributes?.humidity ?? ds.attributes?.current_position ?? "")}:${String(ds.attributes?.hvac_action ?? ds.attributes?.preset_mode ?? "")}:${String(ds.attributes?.temperature ?? "")}`,
          );
        }
        if (dev.extract_entity_id) {
          const es = states[dev.extract_entity_id];
          if (es) {
            parts.push(
              `${dev.extract_entity_id}=${es.state}:${String(es.attributes?.percentage ?? "")}`,
            );
          }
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

  private _syncPushSubscription(force: boolean): Promise<void> | null {
    if (!this._hass?.connection?.subscribeMessage) return null;
    const lang = this._resolvedLang();
    const params: Record<string, unknown> = { language: lang };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    if (this._config.scope) params.scope = this._config.scope;
    const key = `${lang}|${this._config.growbox || ""}|${this._config.entity || ""}|${this._config.scope || ""}`;
    this._wsSub.sync(this._hass, key, params);
    if (force) {
      return this._wsSub.refresh();
    }
    return Promise.resolve();
  }

  private async _maybeRefresh(force = false): Promise<void> {
    const pushHandled = this._syncPushSubscription(force);
    if (pushHandled !== null) {
      await pushHandled;
      return;
    }
    if (!this._hass || typeof this._hass.callWS !== "function") return;
    const nextCoreKey = this._computeCoreWatchKey();
    const nextPowerKey = this._computePowerWatchKey();
    const coreChanged = nextCoreKey !== this._lastCoreWatchKey;
    const powerChanged = nextPowerKey !== this._lastPowerWatchKey;

    if (!force && !coreChanged && !powerChanged) {
      if (this._data !== null || this._loading || Date.now() < this._retryAfterMs) {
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
          unrefTimer(this._powerDebounceTimer);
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
      this._reconcileOpenMenu();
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
    dispatchMoreInfo(this, entityId);
  }

  private async _callExclusionService(
    statusEid: string,
    serviceData: Record<string, unknown>,
  ): Promise<void> {
    if (!this._hass) return;
    if (typeof this._hass.callService === "function") {
      await this._hass.callService("kraut_control", "set_actuator_exclusion", serviceData, {
        entity_id: statusEid,
      });
    } else {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "set_actuator_exclusion",
        service_data: serviceData,
        target: { entity_id: statusEid },
      });
    }
  }

  private async _setExclusion(
    actuatorId: string,
    excluded: boolean,
    durationMinutes?: number,
    extend = false,
  ): Promise<void> {
    const statusEid = this._data?.status_entity_id || this._config.entity;
    if (!this._hass || !statusEid || this._resumingAll || this._busyIds.has(actuatorId)) return;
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
      if (extend) {
        serviceData.extend = true;
      }
    }
    try {
      await this._callExclusionService(statusEid, serviceData);
      if (excluded && extend) {
        showToast(this._lbl("extended_toast", "Pause extended."), {
          host: this,
          kind: "success",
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

  /** Scope-isolated Resume All: resumes ONLY paused/held actuators in this card's scope. */
  private async _resumeAllInScope(): Promise<void> {
    const statusEid = this._data?.status_entity_id || this._config.entity;
    const devices = this._data?.devices ?? [];
    if (!this._hass || !statusEid || this._resumingAll || this._busyIds.size > 0) return;
    const pausedIds = devices
      .filter((d) => d.excluded || d.control_state === "manual_hold")
      .map((d) => d.actuator_id);
    if (pausedIds.length === 0) return;

    this._resumingAll = true;
    this._actionError = null;
    this._openMenuId = null;
    const nextBusy = new Set(this._busyIds);
    for (const id of pausedIds) nextBusy.add(id);
    this._busyIds = nextBusy;

    let resumed = 0;
    try {
      for (const actId of pausedIds) {
        await this._callExclusionService(statusEid, {
          actuator_entity_id: actId,
          excluded: false,
        });
        resumed += 1;
      }
      if (resumed > 0) {
        showToast(
          this._lbl("resumed_all_toast", "Resumed {count} paused device(s).").replace(
            "{count}",
            String(resumed),
          ),
          { host: this, kind: "success" },
        );
      }
      await this._maybeRefresh(true);
    } catch (err) {
      this._actionError = extractHaErrorMessage(err);
      if (resumed > 0) {
        await this._maybeRefresh(true);
      }
    } finally {
      const doneBusy = new Set(this._busyIds);
      for (const id of pausedIds) doneBusy.delete(id);
      this._busyIds = doneBusy;
      this._resumingAll = false;
    }
  }

  private _toggleMenu(actuatorId: string, mode: "pause" | "extend"): void {
    if (this._openMenuId === actuatorId && this._openMenuMode === mode) {
      this._openMenuId = null;
      return;
    }
    this._openMenuId = actuatorId;
    this._openMenuMode = mode;
  }

  private _renderDurationMenu(dev: ActuatorOverviewDevice, busy: boolean): TemplateResult {
    const isExtend = this._openMenuMode === "extend";
    return html`
      <div class="ac-menu" data-menu-mode="${this._openMenuMode}">
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() => this._setExclusion(dev.actuator_id, true, 30, isExtend)}
        >
          ${isExtend ? this._lbl("opt_plus_30m", "+30 min") : this._lbl("opt_30m", "30 min")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() => this._setExclusion(dev.actuator_id, true, 120, isExtend)}
        >
          ${isExtend ? this._lbl("opt_plus_2h", "+2 h") : this._lbl("opt_2h", "2 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() => this._setExclusion(dev.actuator_id, true, 1440, isExtend)}
        >
          ${isExtend ? this._lbl("opt_plus_24h", "+24 h") : this._lbl("opt_24h", "24 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${busy}
          @click=${() => this._setExclusion(dev.actuator_id, true, undefined, false)}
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
    `;
  }

  private _renderDeviceRow(
    dev: ActuatorOverviewDevice,
    opts?: {
      isSubrow?: boolean;
      hideSharedReason?: boolean;
      hideSharedPrio?: boolean;
    },
  ): TemplateResult {
    const isSubrow = Boolean(opts?.isSubrow);
    const isExcluded = dev.excluded;
    const isHold = dev.control_state === "manual_hold";
    const isFault = dev.control_state === "unavailable" || dev.control_state === "mode_conflict";
    const isPausedOrHold = isExcluded || isHold;

    const rowClasses = ["ac-row"];
    if (isSubrow) rowClasses.push("is-subrow");
    if (isExcluded) rowClasses.push("is-excluded");
    else if (isHold) rowClasses.push("is-hold");
    else if (isFault) rowClasses.push("is-fault");

    const busy = this._busyIds.has(dev.actuator_id) || this._resumingAll;
    const menuOpen = this._openMenuId === dev.actuator_id;
    const pauseMenuOpen = menuOpen && this._openMenuMode === "pause";
    const extendMenuOpen = menuOpen && this._openMenuMode === "extend";

    // Icon class & role accent color
    const iconClasses = ["ac-icon"];
    if (isFault) iconClasses.push("is-fault");
    else if (isPausedOrHold) iconClasses.push("is-paused");
    else if (!dev.actual_is_on) iconClasses.push("is-off");

    const dotClasses = ["ac-dot"];
    if (isFault) dotClasses.push("is-fault");
    else if (isPausedOrHold) dotClasses.push("is-paused");
    else if (dev.actual_is_on) {
      dotClasses.push("is-on");
      if (dev.control_state === "active") {
        dotClasses.push("is-pulse");
      }
    }

    let ctrlPill: TemplateResult | typeof nothing = nothing;
    if (isExcluded) {
      const rem = formatRemainingUntil(dev.excluded_until, this._nowMs);
      const text = rem
        ? this._lbl("paused_remaining", "Paused · {duration}").replace("{duration}", rem)
        : this._lbl("paused_indefinite", "Paused · Manual");
      ctrlPill = html`<span class="ac-ctrl-pill">⏸ ${text}</span>`;
    } else if (isHold) {
      const rem = formatRemainingUntil(dev.manual_hold_until, this._nowMs);
      const text = rem
        ? this._lbl("hold_remaining", "Hold · {duration}").replace("{duration}", rem)
        : dev.control_state_label;
      ctrlPill = html`<span class="ac-ctrl-pill">✋ ${text}</span>`;
    }

    const status = formatDeviceStatusDisplay(dev);
    const hasPower = typeof dev.power_w === "number";
    const showReason = !opts?.hideSharedReason || isPausedOrHold || isFault;
    const showPrio = Boolean(dev.priority && (!opts?.hideSharedPrio || isFault));

    const pauseLabel = this._lbl("pause_btn", "Pause");
    const resumeLabel = this._lbl("resume_btn", "Resume");
    const extendLabel = this._lbl("extend_btn", "Extend pause");

    return html`
      <div
        class="${rowClasses.join(" ")}"
        data-actuator-id="${dev.actuator_id}"
        style="--ac-icon-color: ${roleAccentColor(dev.role)};"
        @keydown=${(e: KeyboardEvent) => {
          if (e.key === "Escape" && menuOpen) {
            e.stopPropagation();
            this._openMenuId = null;
          }
        }}
      >
        <button
          type="button"
          class="ac-ident"
          @click=${() => this._openMoreInfo(dev.actuator_id)}
          title="${dev.actuator_id}"
        >
          ${
            !isSubrow
              ? html`<ha-icon
                class="${iconClasses.join(" ")}"
                icon="${dev.icon}"
              ></ha-icon>`
              : nothing
          }
          <span class="ac-ident-text">
            <span class="ac-name">${dev.name}</span>
            ${!isSubrow ? html`<span class="ac-sub">${dev.role_label}</span>` : nothing}
          </span>
        </button>

        <div class="ac-meta">
          <div class="ac-status-cell">
            <span class="${dotClasses.join(" ")}" aria-hidden="true"></span>
            <span class="ac-val-actual">${status.primary}</span>
            ${
              status.diverging && status.target
                ? html`
                  <span class="ac-arrow" aria-hidden="true">→</span>
                  <span class="ac-val-target">${status.target}</span>
                `
                : nothing
            }
            ${status.hint ? html`<span class="ac-val-hint">${status.hint}</span>` : nothing}
          </div>

          <div class="ac-power-cell ${hasPower ? "" : "is-empty"}">
            ${hasPower ? `${dev.power_w} W` : "—"}
          </div>

          <div class="ac-reason-cell">
            ${ctrlPill}
            ${showReason ? html`<span>${dev.reason_label}</span>` : nothing}
          </div>

          <div class="ac-prio-cell">
            ${
              showPrio
                ? html`
                  <span class="ac-prio ${priorityClass(dev.priority)}">
                    ${dev.priority}
                  </span>
                `
                : nothing
            }
          </div>
        </div>

        <div class="ac-actions">
          ${
            isPausedOrHold
              ? html`
                <button
                  type="button"
                  class="ac-icon-btn ac-extend-btn"
                  ?disabled=${busy}
                  aria-label="${extendLabel}"
                  title="${extendLabel}"
                  aria-expanded=${extendMenuOpen ? "true" : "false"}
                  @click=${() => this._toggleMenu(dev.actuator_id, "extend")}
                >
                  <ha-icon icon="mdi:plus"></ha-icon>
                </button>
                <button
                  type="button"
                  class="ac-icon-btn is-resume ac-resume-btn"
                  ?disabled=${busy}
                  aria-label="${resumeLabel}"
                  title="${resumeLabel}"
                  @click=${() => this._setExclusion(dev.actuator_id, false)}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                </button>
              `
              : html`
                <button
                  type="button"
                  class="ac-icon-btn ac-pause-btn"
                  ?disabled=${busy}
                  aria-label="${pauseLabel}"
                  title="${pauseLabel}"
                  aria-expanded=${pauseMenuOpen ? "true" : "false"}
                  @click=${() => this._toggleMenu(dev.actuator_id, "pause")}
                >
                  <ha-icon icon="mdi:pause"></ha-icon>
                </button>
              `
          }
        </div>

        ${menuOpen ? this._renderDurationMenu(dev, busy) : nothing}
      </div>
    `;
  }

  private _renderRoleGroup(group: RoleGroupItem): TemplateResult {
    const anyOn = group.devices.some((d) => d.actual_is_on);
    const anyFault = group.devices.some(
      (d) => d.control_state === "unavailable" || d.control_state === "mode_conflict",
    );
    const allPaused = group.devices.every((d) => d.excluded || d.control_state === "manual_hold");
    const iconClasses = ["ac-icon"];
    if (anyFault) iconClasses.push("is-fault");
    else if (allPaused) iconClasses.push("is-paused");
    else if (!anyOn) iconClasses.push("is-off");

    return html`
      <div class="ac-group" data-role-group="${group.role}">
        <div
          class="ac-group-head"
          style="--ac-icon-color: ${roleAccentColor(group.role)};"
        >
          <div class="ac-group-ident">
            <ha-icon
              class="${iconClasses.join(" ")}"
              icon="${group.icon}"
            ></ha-icon>
            <span class="ac-group-title">${group.roleLabel}</span>
            <span class="ac-group-count">${group.devices.length}</span>
          </div>
          ${
            group.sharedReason
              ? html`<div class="ac-group-reason">${group.sharedReason}</div>`
              : nothing
          }
          ${
            group.sharedPriority
              ? html`
                <div class="ac-group-prio">
                  <span class="ac-prio ${priorityClass(group.sharedPriority)}">
                    ${group.sharedPriority}
                  </span>
                </div>
              `
              : nothing
          }
        </div>
        ${group.devices.map((dev) =>
          this._renderDeviceRow(dev, {
            isSubrow: true,
            hideSharedReason: Boolean(group.sharedReason),
            hideSharedPrio: Boolean(group.sharedPriority),
          }),
        )}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const isDe = resolveCardLangKey(this._hass, this._config.language) === "de";
    if (this._error) {
      return html`
        <ha-card>
          <div class="ac-error" role="alert">${this._error}</div>
        </ha-card>
      `;
    }
    if (!this._data) {
      return html`
        <ha-card>
          <div class="ac-hint">
            ${
              this._loading
                ? isDe
                  ? "Lade geregelte Geräte…"
                  : "Loading regulated devices…"
                : isDe
                  ? "Warte auf KrautControl…"
                  : "Waiting for KrautControl…"
            }
          </div>
        </ha-card>
      `;
    }
    if (!this._data.found) {
      return html`
        <ha-card>
          <div class="ac-hint">
            ${
              this._data.empty_message ||
              (isDe
                ? "Keine aktive KrautControl-Growbox gefunden."
                : "No active KrautControl growbox found.")
            }
          </div>
        </ha-card>
      `;
    }

    const d = this._data;
    const showHeader = this._config.show_header !== false;
    const devices = Array.isArray(d.devices) ? d.devices : [];
    const excludedCount = d.excluded_count ?? 0;
    const holdCount = d.manual_hold_count ?? 0;
    const pausedOrHeldCount = excludedCount + holdCount;
    const sections = groupActuatorDevices(devices);

    return html`
      <ha-card>
        <div class="ac-wrap">
          ${
            showHeader
              ? html`
                <div class="ac-header">
                  <div class="ac-title">
                    ⚙️ ${this._lbl("heading", "Regulated Devices")}
                  </div>
                  ${d.growbox ? html`<span class="ac-badge">${d.growbox}</span>` : nothing}
                </div>
              `
              : nothing
          }

          ${
            pausedOrHeldCount > 0
              ? html`
                <div class="ac-summary-bar">
                  ${
                    excludedCount > 0
                      ? html`
                        <span class="ac-badge is-amber">
                          ⏸
                          ${this._lbl("summary_excluded", "{count} paused").replace(
                            "{count}",
                            String(excludedCount),
                          )}
                        </span>
                      `
                      : nothing
                  }
                  ${
                    holdCount > 0
                      ? html`
                        <span class="ac-badge is-amber">
                          ✋
                          ${this._lbl("summary_holds", "{count} manual hold").replace(
                            "{count}",
                            String(holdCount),
                          )}
                        </span>
                      `
                      : nothing
                  }
                  <button
                    type="button"
                    class="ac-resume-all-btn"
                    ?disabled=${this._resumingAll || this._busyIds.size > 0}
                    @click=${() => this._resumeAllInScope()}
                  >
                    <ha-icon icon="mdi:play"></ha-icon>
                    ${this._lbl("resume_all_btn", "Resume all")}
                  </button>
                </div>
              `
              : nothing
          }

          ${
            excludedCount > 0
              ? html`
                <div class="ac-safety-note">
                  🛡️
                  ${this._lbl(
                    "p0_safety_note",
                    "P0 emergency cutoffs (water leak, ≥ 43 °C over-temp) remain active even while paused.",
                  )}
                </div>
              `
              : nothing
          }

          ${
            this._actionError
              ? html`<div class="ac-error" role="alert">
                ${this._actionError}
              </div>`
              : nothing
          }

          ${
            devices.length === 0
              ? html`
                <div class="ac-hint">
                  ${this._lbl("empty", "No actuators configured for this growbox yet.")}
                </div>
              `
              : html`
                <div class="ac-table-head">
                  <div>${this._lbl("col_device", "Device & Role")}</div>
                  <div>
                    ${this._lbl("col_status", "Actual / Target")}
                    <kc-tooltip
                      .text=${this._lbl(
                        "col_status_tip",
                        "Current measured state → Autopilot target (arrow shown only when adjusting).",
                      )}
                      .label=${this._lbl("col_status", "Actual / Target")}
                      position="bottom"
                    ></kc-tooltip>
                  </div>
                  <div class="ac-th-power">
                    ${this._lbl("col_power", "Power")}
                  </div>
                  <div>${this._lbl("col_reason", "Reason")}</div>
                  <div class="ac-th-prio">
                    ${this._lbl("col_priority", "Prio")}
                  </div>
                  <div class="ac-th-action">
                    ${this._lbl("col_action", "Action")}
                  </div>
                </div>

                ${sections.map(
                  (sec) => html`
                    <div
                      class="ac-scope-section"
                      data-scope="${sec.scope}"
                    >
                      ${
                        sec.showHeading
                          ? html`<div class="ac-scope-heading">
                            ${sec.scopeLabel}
                          </div>`
                          : nothing
                      }
                      <div class="ac-list">
                        ${sec.items.map((item) =>
                          item.kind === "group"
                            ? this._renderRoleGroup(item)
                            : this._renderDeviceRow(item.device),
                        )}
                      </div>
                    </div>
                  `,
                )}
              `
          }
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-actuators-card", KrautControlActuatorsCard);

registerCustomCard({
  type: "kraut-control-actuators-card",
  name: "KrautControl Regulated Devices",
  description:
    "Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0–P4 priority, role grouping, and 1-click pause/extend controls.",
  preview: true,
});
