/**
 * Live Regulated Devices & Per-Device Exclusion Card
 * (`custom:kraut-control-actuators-card`).
 *
 * Home Assistant-native 4-tier layout following `docs/dev/UI_STYLE_GUIDE.md`:
 * - Tier 0: Optional `.kc-card-header` (`show_header !== false`) with MDI icon & growbox badge.
 * - Tier 1: Unified fault / pause / manual-hold strip + scope-isolated "Resume all" button
 *   and compact P0 safety reminder (0 px when healthy).
 * - Tier 2/3: `@container`-responsive layout — 6-column desktop table (`>= 680px`) and clean
 *   2-level mobile/narrow list (`< 680px`) with 34px circular HA icon badges, WCAG 2.1 AA
 *   `P0`–`P4` pills and `Actual → Target` divergence pills, role grouping, and inline
 *   duration drawer.
 * - Resilient states: zero-CLS `.kc-skeleton`, `.kc-empty-state`, `.kc-error-box` with Retry,
 *   and dismissible `.kc-alert.is-error` for service errors.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import {
  type ActuatorsCardConfig,
  type DeviceStatusDisplay,
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  type GroupedDeviceItem,
  groupActuatorDevices,
  isFaultDevice,
  quantizeSensorState,
  type RoleGroupItem,
  resolveDeviceEntityId,
  roleAccentColor,
  type ScopeSection,
  type SingleDeviceItem,
  shouldShowPriorityBadge,
  stripActuatorRolePrefix,
} from "./helpers.ts";
import { ACTUATORS_CARD_STYLES } from "./styles.ts";
import "../../components/priority_badge.ts";
import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import {
  ACTUATORS_CARD_I18N,
  type ActuatorsCardI18nKey,
} from "../../generated/i18n/actuators_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatCompactDecimal } from "../../shared/format.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  ActuatorLimitKind,
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  ActuatorOverviewSensor,
  HomeAssistant,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLang,
  tCard,
  unrefTimer,
} from "../shared.ts";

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
  isFaultDevice,
  quantizePowerState,
  quantizeSensorState,
  resolveDeviceEntityId,
  roleAccentColor,
  stripActuatorRolePrefix,
};

// Throttle power-only fallback refetches; core state changes still refresh immediately.
const _POWER_REFRESH_THROTTLE_MS = 2500;
const _PERIODIC_REFRESH_MS = 30000;

const _LIMIT_LABEL_KEYS: Readonly<Record<ActuatorLimitKind, ActuatorsCardI18nKey>> = {
  user_max: "limit_user_max",
  user_min: "limit_user_min",
  quiet_hours: "limit_quiet_hours",
  drying_cap: "limit_drying_cap",
  lung_room_cap: "limit_lung_room_cap",
  light_max: "limit_light_max",
  light_min_dim: "limit_light_min_dim",
};

export class KrautControlActuatorsCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    ACTUATORS_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _actionError: { state: true },
    _busyIds: { state: true },
    _resumingAll: { state: true },
    _nowMs: { state: true },
  };

  static getStubConfig(): ActuatorsCardConfig {
    return cardMeta("kraut-control-actuators-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-actuators-card");
  }

  private _lastCoreWatchKey = "";
  private _lastPowerWatchKey = "";
  private _lastPowerRefreshMs = 0;
  private _powerDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _lastExpiryRefreshKey = "";
  private _lastExpiryRefreshAtMs = 0;
  private readonly _poll = new IntervalController(this);
  private readonly _menu: ConfirmActionController<{ id: string; mode: "pause" | "extend" }>;
  private readonly _widget: WidgetDataController<ActuatorOverviewPayload>;

  declare private _config: ActuatorsCardConfig;
  declare private _actionError: string | null;
  declare private _busyIds: Set<string>;
  declare private _resumingAll: boolean;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._actionError = null;
    this._busyIds = new Set();
    this._resumingAll = false;
    this._nowMs = Date.now();
    this._menu = new ConfirmActionController<{ id: string; mode: "pause" | "extend" }>(this, {
      isEqual: (a, b) => a.id === b.id && a.mode === b.mode,
      isBusy: (m) => {
        if (this._resumingAll) return true;
        const dev = this._widget.data?.devices?.find((d) => d.actuator_id === m.id);
        const entityId = dev ? resolveDeviceEntityId(dev) : stripActuatorRolePrefix(m.id);
        return this._busyIds.has(entityId);
      },
    });
    this._widget = new WidgetDataController<ActuatorOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_actuator_overview",
      fallbackType: "kraut_control/actuator_overview",
      retryCooldownMs: 15_000,
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeCoreWatchKey(),
      onData: (_payload, receivedAtMs) => {
        this._nowMs = receivedAtMs;
        this._reconcileOpenMenu();
        this._lastCoreWatchKey = this._computeCoreWatchKey();
        this._lastPowerWatchKey = this._computePowerWatchKey();
        this._syncPoll();
      },
      onFallbackHass: () => {
        const nextCoreKey = this._computeCoreWatchKey();
        const nextPowerKey = this._computePowerWatchKey();
        const coreChanged = nextCoreKey !== this._lastCoreWatchKey;
        const powerChanged = nextPowerKey !== this._lastPowerWatchKey;
        if (!coreChanged && !powerChanged) {
          return true;
        }
        if (!coreChanged && powerChanged && this._widget.data !== null) {
          const now = Date.now();
          // Snapshot immediately so a failed refresh cannot spin on unrelated hass ticks.
          this._lastPowerWatchKey = nextPowerKey;
          if (this._widget.error !== null && now < this._widget.retryAfterMs) {
            return true;
          }
          const elapsed = now - this._lastPowerRefreshMs;
          if (elapsed < _POWER_REFRESH_THROTTLE_MS) {
            if (this._powerDebounceTimer === null) {
              this._powerDebounceTimer = setTimeout(() => {
                this._powerDebounceTimer = null;
                this._lastPowerRefreshMs = Date.now();
                this._lastPowerWatchKey = this._computePowerWatchKey();
                void this._widget.refresh();
              }, _POWER_REFRESH_THROTTLE_MS - elapsed);
              unrefTimer(this._powerDebounceTimer);
            }
            return true;
          }
          this._lastPowerRefreshMs = now;
        }
        if (this._powerDebounceTimer !== null) {
          clearTimeout(this._powerDebounceTimer);
          this._powerDebounceTimer = null;
        }
        this._lastCoreWatchKey = nextCoreKey;
        this._lastPowerWatchKey = nextPowerKey;
        void this._widget.refresh();
        return true;
      },
    });
  }

  private _hasExpiringTimers(): boolean {
    return Boolean(
      this._widget.data?.devices?.some((d) => Boolean(d.excluded_until || d.manual_hold_until)),
    );
  }

  private _expiredTimerKey(serverNowMs: number): string | null {
    const devices = this._widget.data?.devices;
    if (!devices) return null;
    const expired: string[] = [];
    for (const dev of devices) {
      const until = dev.excluded ? dev.excluded_until : dev.manual_hold_until;
      if (!until) continue;
      const targetMs = Date.parse(until);
      if (Number.isFinite(targetMs) && serverNowMs >= targetMs + 2000) {
        expired.push(`${dev.actuator_id}@${until}`);
      }
    }
    return expired.length > 0 ? expired.join(",") : null;
  }

  // Close the duration menu if an external update flipped the row's pause/hold state.
  private _reconcileOpenMenu(): void {
    this._menu.reconcile((pending) => {
      const dev = this._widget.data?.devices?.find((d) => d.actuator_id === pending.id);
      if (!dev) return false;
      const isPausedOrHold = dev.excluded || dev.control_state === "manual_hold";
      if (pending.mode === "extend") {
        return isPausedOrHold && !(dev.excluded && !dev.excluded_until);
      }
      return !isPausedOrHold;
    });
  }

  private _syncPoll(): void {
    const needsPoll =
      this.isConnected &&
      Boolean(this._widget.hass) &&
      (!this._widget.isSubscribed || this._hasExpiringTimers());
    if (!needsPoll) {
      this._poll.stop();
      return;
    }
    if (!this._poll.running) {
      const tick = (): void => {
        const now = Date.now();
        if (this._hasExpiringTimers()) {
          this._nowMs = now;
        }
        const hass = this._widget.hass;
        if (
          !hass ||
          this._widget.loading ||
          now < this._widget.retryAfterMs ||
          (typeof document !== "undefined" && document.hidden)
        ) {
          return;
        }
        if (this._widget.isSubscribed) {
          // Trigger one boundary refresh once a timed pause/hold expires (+2s backend grace).
          const expKey = this._expiredTimerKey(this._widget.serverNowMs(now));
          if (
            expKey &&
            !(expKey === this._lastExpiryRefreshKey && now - this._lastExpiryRefreshAtMs < 60_000)
          ) {
            this._lastExpiryRefreshKey = expKey;
            this._lastExpiryRefreshAtMs = now;
            void this._widget.refresh();
          }
          return;
        }
        if (hass.connection?.subscribeMessage) {
          this._widget.sync(false);
        } else {
          void this._widget.refresh();
        }
      };
      this._poll.ensure(tick, _PERIODIC_REFRESH_MS, {
        pauseWhenHidden: true,
        onVisible: tick,
      });
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._syncPoll();
  }

  protected override updated(): void {
    this._syncPoll();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._poll.stop();
    this._clearPowerDebounce();
  }

  private _clearPowerDebounce(): void {
    if (this._powerDebounceTimer !== null) {
      clearTimeout(this._powerDebounceTimer);
      this._powerDebounceTimer = null;
    }
  }

  setConfig(config: ActuatorsCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevScope = this._config.scope;
    this._config = config || {};
    this._lastCoreWatchKey = "";
    this._lastPowerWatchKey = "";
    this._clearPowerDebounce();
    const targetChanged =
      this._config.growbox !== prevGrowbox ||
      this._config.entity !== prevEntity ||
      this._config.scope !== prevScope;
    if (targetChanged) {
      this._actionError = null;
      this._menu.close(false);
      this._lastExpiryRefreshKey = "";
      this._lastExpiryRefreshAtMs = 0;
    }
    this._widget.resetForConfig(targetChanged, true);
  }

  set hass(hass: HomeAssistant | null) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    const devCount = this._widget.data?.devices?.length ?? 2;
    const sensorCount = this._widget.data?.sensors?.length ?? 0;
    const effective = devCount + Math.ceil(sensorCount * 0.6);
    return Math.max(3, Math.min(8, 1 + Math.ceil(effective * 0.7)));
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-actuators-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._resolvedLang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    if (this._config.scope) params.scope = this._config.scope;
    return params;
  }

  private _computeCoreWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = this._config.growbox || "";
    const cfgEntity = this._config.entity || "";
    const scope = this._config.scope || "all";
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const statusEid = data?.status_entity_id || cfgEntity;
    const roomEid = data?.lung_room_status_entity_id || "";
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
    if (data?.devices && states) {
      const seenEntityIds = new Set<string>();
      for (const dev of data.devices) {
        const entityId = resolveDeviceEntityId(dev);
        if (entityId && !seenEntityIds.has(entityId)) {
          seenEntityIds.add(entityId);
          const ds = states[entityId];
          if (ds) {
            parts.push(
              `${entityId}=${ds.state}:${String(ds.attributes?.percentage ?? ds.attributes?.brightness ?? ds.attributes?.humidity ?? ds.attributes?.current_position ?? "")}:${String(ds.attributes?.hvac_action ?? ds.attributes?.preset_mode ?? "")}:${String(ds.attributes?.temperature ?? "")}`,
            );
          }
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
    if (data?.sensors && states) {
      for (const s of data.sensors) {
        const ss = states[s.entity_id];
        if (ss) {
          parts.push(`${s.entity_id}=${quantizeSensorState(ss.state, s.metric)}`);
        }
      }
    }
    return parts.join("|");
  }

  private _computePowerWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    if (!data?.devices || !states) return "";
    const parts: string[] = [];
    const seen = new Set<string>();
    for (const dev of data.devices) {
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

  private _lbl(
    key: ActuatorsCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return tCard(ACTUATORS_CARD_I18N, this._resolvedLang(), key, params);
  }

  private _openMoreInfo(entityId: string): void {
    dispatchMoreInfo(this, entityId);
  }

  private async _callExclusionService(
    statusEid: string,
    serviceData: Record<string, unknown>,
  ): Promise<void> {
    const hass = this._widget.hass;
    if (!hass) return;
    await callHaService(hass, "kraut_control", "set_actuator_exclusion", serviceData, {
      entity_id: statusEid,
    });
  }

  private async _setExclusion(
    dev: ActuatorOverviewDevice,
    excluded: boolean,
    durationMinutes?: number,
    extend = false,
    opts?: { showExtendedToast?: boolean; restoreFocusRowId?: string },
  ): Promise<void> {
    const hass = this._widget.hass;
    const statusEid = this._widget.data?.status_entity_id || this._config.entity;
    const entityId = resolveDeviceEntityId(dev);
    if (!hass || !statusEid || !entityId || this._resumingAll || this._busyIds.has(entityId)) {
      return;
    }
    // Clone Set so Lit's reference equality check detects the state change.
    const nextBusy = new Set(this._busyIds);
    nextBusy.add(entityId);
    this._busyIds = nextBusy;
    this._actionError = null;
    this._menu.close(false);
    const serviceData: Record<string, unknown> = {
      actuator_entity_id: entityId,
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
      if (excluded && (extend || opts?.showExtendedToast)) {
        showToast(this._lbl("extended_toast"), {
          host: this,
          kind: "success",
        });
      }
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      this._actionError = extractHaErrorMessage(err);
    } finally {
      const doneBusy = new Set(this._busyIds);
      doneBusy.delete(entityId);
      this._busyIds = doneBusy;
      if (opts?.restoreFocusRowId) {
        const rowId = opts.restoreFocusRowId;
        void this.updateComplete.then(() => {
          if (!this.isConnected || this._menu.isOpen || this.shadowRoot?.activeElement) {
            return;
          }
          const escaped = escapeAttrValue(rowId);
          const resumeBtn = this.shadowRoot?.querySelector<HTMLButtonElement>(
            `[data-actuator-id="${escaped}"] .ac-resume-btn`,
          );
          if (resumeBtn && !resumeBtn.disabled) {
            resumeBtn.focus();
            return;
          }
          const pauseBtn = this.shadowRoot?.querySelector<HTMLButtonElement>(
            `[data-actuator-id="${escaped}"] .ac-pause-btn`,
          );
          if (pauseBtn && !pauseBtn.disabled) {
            pauseBtn.focus();
          }
        });
      }
    }
  }

  /** Scope-isolated Resume All: resumes ONLY paused/held actuators in this card's scope. */
  private async _resumeAllInScope(): Promise<void> {
    const hass = this._widget.hass;
    const statusEid = this._widget.data?.status_entity_id || this._config.entity;
    const devices = this._widget.data?.devices ?? [];
    if (!hass || !statusEid || this._resumingAll || this._busyIds.size > 0) return;
    const seen = new Set<string>();
    const pausedEntityIds: string[] = [];
    for (const dev of devices) {
      if (!dev.excluded && dev.control_state !== "manual_hold") continue;
      const eid = resolveDeviceEntityId(dev);
      if (!eid || seen.has(eid)) continue;
      seen.add(eid);
      pausedEntityIds.push(eid);
    }
    if (pausedEntityIds.length === 0) return;

    this._resumingAll = true;
    this._actionError = null;
    this._menu.close(false);
    const nextBusy = new Set(this._busyIds);
    for (const id of pausedEntityIds) nextBusy.add(id);
    this._busyIds = nextBusy;

    let resumed = 0;
    let firstErr: unknown = null;
    try {
      for (const actEntityId of pausedEntityIds) {
        try {
          await this._callExclusionService(statusEid, {
            actuator_entity_id: actEntityId,
            excluded: false,
          });
          resumed += 1;
        } catch (err) {
          firstErr ??= err;
        }
      }
      if (resumed > 0) {
        showToast(
          this._lbl(resumed === 1 ? "resumed_all_singular" : "resumed_all_plural", {
            count: resumed,
          }),
          {
            host: this,
            kind: "success",
          },
        );
      }
      if (firstErr !== null) {
        this._actionError = extractHaErrorMessage(firstErr);
      }
      if (resumed > 0 && !this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } finally {
      const doneBusy = new Set(this._busyIds);
      for (const id of pausedEntityIds) doneBusy.delete(id);
      this._busyIds = doneBusy;
      this._resumingAll = false;
    }
  }

  private _toggleMenu(actuatorId: string, mode: "pause" | "extend"): void {
    const escaped = escapeAttrValue(actuatorId);
    const triggerSel =
      mode === "extend"
        ? `[data-actuator-id="${escaped}"] .ac-extend-btn`
        : `[data-actuator-id="${escaped}"] .ac-pause-btn`;
    this._menu.open(
      { id: actuatorId, mode },
      {
        open: `[data-actuator-id="${escaped}"] .ac-menu .ac-menu-btn`,
        returnPrimary: triggerSel,
        returnFallback: `[data-actuator-id="${escaped}"] .ac-resume-btn`,
      },
    );
  }

  private _resolvedFieldGuidePath(): string | null | undefined {
    if ("field_guide_path" in this._config) {
      const raw = this._config.field_guide_path;
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    }
    const data = this._widget.data;
    if (data && "field_guide_path" in data) {
      const raw = data.field_guide_path;
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    }
    return undefined;
  }

  private _renderPriorityBadge(priority: string): TemplateResult {
    return html`
      <kc-priority-badge
        .priority=${priority}
        .lang=${this._resolvedLang()}
        .fieldGuidePath=${this._resolvedFieldGuidePath()}
      ></kc-priority-badge>
    `;
  }

  private _divergenceSummary(status: DeviceStatusDisplay): string {
    if (!status.diverging || !status.target) return "";
    const params = { actual: status.primary, target: status.target };
    if (status.divergenceKind === "held") {
      return this._lbl("status_held_tip", params);
    }
    if (status.divergenceKind === "advisory") {
      return this._lbl("status_advisory_tip", params);
    }
    if (status.divergenceKind === "fault") {
      return this._lbl("status_fault_tip", params);
    }
    return this._lbl("status_ramping_tip", params);
  }

  private _renderLimitChip(dev: ActuatorOverviewDevice): TemplateResult | typeof nothing {
    const lim = dev.limit;
    if (!lim) return nothing;
    const isWarn = lim.safety_purge_capped === true;
    const applied = Math.round(lim.applied_pct);
    const target = Math.round(lim.unconstrained_pct);
    const labelKey = _LIMIT_LABEL_KEYS[lim.kind] ?? "limit_user_max";
    const chipLabel = this._lbl(labelKey, { pct: applied });
    const tipText = this._lbl(isWarn ? "limit_safety_purge_tooltip" : "limit_tooltip", {
      target,
      applied,
    });
    const icon = isWarn ? "mdi:alert-circle-outline" : "mdi:tune-variant";
    const settingEid = lim.setting_entity_id ?? null;

    return html`
      <span
        class="ac-limit-wrap ${isWarn ? "is-warning" : ""}"
        data-limit-kind=${lim.kind}
        data-limit-warning=${isWarn ? "true" : "false"}
      >
        ${
          settingEid
            ? html`
              <button
                type="button"
                class="kc-chip ac-limit-chip is-interactive ${isWarn ? "is-warning" : ""}"
                title="${this._lbl("limit_open_setting")} · ${settingEid}"
                @click=${() => this._openMoreInfo(settingEid)}
              >
                <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                <span>${chipLabel}</span>
                <ha-icon
                  class="kc-drill-icon ac-limit-drill"
                  icon="mdi:open-in-new"
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
            : html`
              <span class="kc-chip ac-limit-chip ${isWarn ? "is-warning" : ""}">
                <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                <span>${chipLabel}</span>
              </span>
            `
        }
        <kc-tooltip class="ac-val-tip" .text=${tipText} .label=${chipLabel}></kc-tooltip>
      </span>
    `;
  }

  private _renderCapacityChip(dev: ActuatorOverviewDevice): TemplateResult | typeof nothing {
    const cap = dev.capacity_state;
    // Skip "ok" and avoid duplicating "user_limited" when dev.limit already renders its limit chip.
    if (cap !== "at_capacity" && cap !== "idle_overshoot") return nothing;
    const isWarn = cap === "at_capacity";
    const chipLabel = this._lbl(isWarn ? "capacity_at_capacity" : "capacity_idle_overshoot");
    const tipText = this._lbl(
      isWarn ? "capacity_at_capacity_tooltip" : "capacity_idle_overshoot_tooltip",
    );
    const icon = isWarn ? "mdi:gauge-full" : "mdi:chart-bell-curve";

    return html`
      <span
        class="ac-limit-wrap ac-capacity-wrap ${isWarn ? "is-warning" : ""}"
        data-capacity-state=${cap}
      >
        <span class="kc-chip ac-limit-chip ${isWarn ? "is-warning" : ""}">
          <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
          <span>${chipLabel}</span>
        </span>
        <kc-tooltip class="ac-val-tip" .text=${tipText} .label=${chipLabel}></kc-tooltip>
      </span>
    `;
  }

  private _renderDurationMenu(
    dev: ActuatorOverviewDevice,
    mode: "pause" | "extend",
    disabled: boolean,
    menuId: string,
  ): TemplateResult {
    const isExtend = mode === "extend";
    const menuTitle = `${isExtend ? this._lbl("extend_btn") : this._lbl("pause_btn")}: ${dev.name}`;
    const actionOpts = { showExtendedToast: isExtend, restoreFocusRowId: dev.actuator_id };
    return html`
      <div
        id=${menuId}
        class="ac-menu"
        role="region"
        aria-label=${menuTitle}
        data-menu-mode="${mode}"
      >
        <span class="ac-menu-label">
          ${isExtend ? this._lbl("extend_by_label") : this._lbl("pause_for_label")}
        </span>
        <button
          type="button"
          class="kc-btn-secondary ac-menu-btn"
          ?disabled=${disabled}
          @click=${() => this._setExclusion(dev, true, 30, isExtend, actionOpts)}
        >
          ${isExtend ? this._lbl("opt_plus_30m") : this._lbl("opt_30m")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary ac-menu-btn"
          ?disabled=${disabled}
          @click=${() => this._setExclusion(dev, true, 120, isExtend, actionOpts)}
        >
          ${isExtend ? this._lbl("opt_plus_2h") : this._lbl("opt_2h")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary ac-menu-btn"
          ?disabled=${disabled}
          @click=${() => this._setExclusion(dev, true, 1440, isExtend, actionOpts)}
        >
          ${isExtend ? this._lbl("opt_plus_24h") : this._lbl("opt_24h")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary ac-menu-btn"
          ?disabled=${disabled}
          @click=${() => this._setExclusion(dev, true, undefined, false, actionOpts)}
        >
          ${this._lbl("opt_indefinite")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary ac-menu-btn is-cancel"
          @click=${this._menu.cancel}
        >
          ${this._lbl("cancel_btn")}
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
    const isFault = isFaultDevice(dev);
    const isPausedOrHold = isExcluded || isHold;
    const canExtend = isPausedOrHold && !(isExcluded && !dev.excluded_until);
    const entityId = resolveDeviceEntityId(dev);
    const canControl = Boolean(this._widget.data?.status_entity_id || this._config.entity);

    const rowClasses = ["ac-row"];
    if (isSubrow) rowClasses.push("is-subrow");
    if (isFault) rowClasses.push("is-fault");
    else if (isExcluded) rowClasses.push("is-excluded");
    else if (isHold) rowClasses.push("is-hold");

    const busy = this._busyIds.has(entityId) || this._resumingAll;
    const actionDisabled = busy || !canControl;
    const pendingMenu = this._menu.pending;
    const menuOpen = pendingMenu?.id === dev.actuator_id;
    const pauseMenuOpen = menuOpen && pendingMenu?.mode === "pause";
    const extendMenuOpen = menuOpen && pendingMenu?.mode === "extend";
    const menuId = `ac-menu-${dev.actuator_id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

    const iconStateClass = isFault
      ? "is-fault"
      : isPausedOrHold
        ? "is-paused"
        : !dev.actual_is_on
          ? "is-off"
          : "";

    const dotClasses = ["ac-dot"];
    if (isFault) dotClasses.push("is-fault");
    else if (isPausedOrHold) dotClasses.push("is-paused");
    else if (dev.actual_is_on) {
      dotClasses.push("is-on");
      if (dev.control_state === "active") {
        dotClasses.push("is-pulse");
      }
    }

    const lang = this._resolvedLang();
    const serverNow = this._widget.serverNowMs(this._nowMs);
    const lessThanMin = this._lbl("less_than_minute");
    let ctrlPill: TemplateResult | typeof nothing = nothing;
    if (isExcluded) {
      const hasValidUntil = Boolean(
        dev.excluded_until && Number.isFinite(Date.parse(dev.excluded_until)),
      );
      const rem = hasValidUntil
        ? formatRemainingUntil(dev.excluded_until, serverNow, lang, lessThanMin)
        : null;
      // Keep timed pauses labeled as expiring (< 1 min) rather than misreporting as indefinite.
      const text = hasValidUntil
        ? this._lbl("paused_remaining", { duration: rem ?? lessThanMin })
        : this._lbl("paused_indefinite");
      ctrlPill = html`
        <span class="kc-chip is-compact is-warn ac-ctrl-pill">
          <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
          <span>${text}</span>
        </span>
      `;
    } else if (isHold) {
      const hasValidUntil = Boolean(
        dev.manual_hold_until && Number.isFinite(Date.parse(dev.manual_hold_until)),
      );
      const rem = hasValidUntil
        ? formatRemainingUntil(dev.manual_hold_until, serverNow, lang, lessThanMin)
        : null;
      const text = hasValidUntil
        ? this._lbl("hold_remaining", { duration: rem ?? lessThanMin })
        : dev.control_state_label;
      ctrlPill = html`
        <span class="kc-chip is-compact is-warn ac-ctrl-pill">
          <ha-icon icon="mdi:hand-back-left-outline" aria-hidden="true"></ha-icon>
          <span>${text}</span>
        </span>
      `;
    }

    const status = formatDeviceStatusDisplay(dev);
    const divergenceTip = this._divergenceSummary(status);
    const hasPower = typeof dev.power_w === "number";
    // Group headers hoist shared reason/priority, but paused/faulted subrows still show theirs.
    const showReason = !opts?.hideSharedReason || isPausedOrHold || isFault;
    const showPrio = shouldShowPriorityBadge(dev) && (!opts?.hideSharedPrio || isFault);
    const hidePrioPlaceholder = Boolean(opts?.hideSharedPrio && !isFault);

    const pauseLabel = this._lbl("pause_btn");
    const resumeLabel = this._lbl("resume_btn");
    const extendLabel = this._lbl("extend_btn");
    const openDetailsLabel = this._lbl("open_details");

    return html`
      <div
        class="${rowClasses.join(" ")}"
        data-actuator-id="${dev.actuator_id}"
        style="--ac-icon-color: ${roleAccentColor(dev.role)};"
      >
        <button
          type="button"
          class="ac-ident"
          @click=${() => this._openMoreInfo(entityId)}
          title="${openDetailsLabel} · ${entityId}"
        >
          ${
            !isSubrow
              ? html`
                <span class="ac-icon-wrap ${iconStateClass}" aria-hidden="true">
                  <ha-icon
                    class="ac-icon ${iconStateClass}"
                    icon="${dev.icon}"
                    aria-hidden="true"
                  ></ha-icon>
                </span>
              `
              : nothing
          }
          <span class="ac-ident-text">
            <span class="ac-name-line">
              <span class="ac-name">${dev.name}</span>
              <ha-icon class="kc-drill-icon ac-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
            </span>
            ${!isSubrow ? html`<span class="ac-sub">${dev.role_label}</span>` : nothing}
          </span>
        </button>

        <div class="ac-meta">
          <div class="ac-telemetry">
            <div class="ac-status-cell">
              <span class="${dotClasses.join(" ")}" aria-hidden="true"></span>
              ${
                status.diverging && status.target
                  ? html`
                    <span
                      class="ac-status-pair is-${status.divergenceKind}"
                      role="group"
                      aria-label=${divergenceTip}
                      data-divergence=${status.divergenceKind}
                    >
                      <span class="ac-val-actual">${status.primary}</span>
                      <span class="ac-arrow" aria-hidden="true">→</span>
                      <span class="ac-val-target is-${status.divergenceKind}">
                        ${
                          status.divergenceKind === "held"
                            ? html`<ha-icon
                                class="ac-target-icon"
                                icon="mdi:hand-back-left-outline"
                                aria-hidden="true"
                              ></ha-icon>`
                            : status.divergenceKind === "advisory"
                              ? html`<ha-icon
                                  class="ac-target-icon"
                                  icon="mdi:eye-outline"
                                  aria-hidden="true"
                                ></ha-icon>`
                              : status.divergenceKind === "fault"
                                ? html`<ha-icon
                                    class="ac-target-icon"
                                    icon="mdi:alert-outline"
                                    aria-hidden="true"
                                  ></ha-icon>`
                                : nothing
                        }
                        <span class="ac-target-prefix">
                          ${
                            status.divergenceKind === "held"
                              ? this._lbl("status_held_prefix")
                              : status.divergenceKind === "advisory"
                                ? this._lbl("status_advisory_prefix")
                                : this._lbl("status_target_prefix")
                          }
                        </span>
                        <span>${status.target}</span>
                      </span>
                      <kc-tooltip
                        class="ac-val-tip"
                        .text=${divergenceTip}
                        .label=${this._lbl("status_value_tip_label")}
                      ></kc-tooltip>
                    </span>
                  `
                  : html`<span class="ac-val-actual">${status.primary}</span>`
              }
              ${status.hint ? html`<span class="ac-val-hint">${status.hint}</span>` : nothing}
            </div>

            <div class="ac-telemetry-right">
              <div class="ac-power-cell ${hasPower ? "" : "is-empty"}">
                ${hasPower ? `${formatCompactDecimal(dev.power_w!, 1, lang)} W` : "—"}
              </div>

              <div class="ac-prio-cell ${showPrio ? "" : "is-empty"}">
                ${
                  showPrio && dev.priority
                    ? this._renderPriorityBadge(dev.priority)
                    : hidePrioPlaceholder
                      ? nothing
                      : "—"
                }
              </div>
            </div>
          </div>

          <div class="ac-reason-cell">
            ${ctrlPill}${this._renderLimitChip(dev)}${this._renderCapacityChip(dev)}${showReason ? html`<span>${dev.reason_label}</span>` : nothing}
          </div>
        </div>

        <div class="ac-actions">
          ${
            isPausedOrHold
              ? html`
                ${
                  canExtend
                    ? html`
                      <button
                        type="button"
                        class="kc-icon-btn ac-icon-btn ac-extend-btn"
                        ?disabled=${actionDisabled}
                        aria-label="${extendLabel}: ${dev.name}"
                        title="${extendLabel}"
                        aria-expanded=${extendMenuOpen ? "true" : "false"}
                        aria-controls=${extendMenuOpen ? menuId : nothing}
                        @click=${() => this._toggleMenu(dev.actuator_id, "extend")}
                      >
                        <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
                      </button>
                    `
                    : nothing
                }
                <button
                  type="button"
                  class="kc-icon-btn ac-icon-btn is-resume ac-resume-btn"
                  ?disabled=${actionDisabled}
                  aria-label="${resumeLabel}: ${dev.name}"
                  title="${resumeLabel}"
                  @click=${() => this._setExclusion(dev, false)}
                >
                  <ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>
                </button>
              `
              : html`
                <button
                  type="button"
                  class="kc-icon-btn ac-icon-btn ac-pause-btn"
                  ?disabled=${actionDisabled}
                  aria-label="${pauseLabel}: ${dev.name}"
                  title="${pauseLabel}"
                  aria-expanded=${pauseMenuOpen ? "true" : "false"}
                  aria-controls=${pauseMenuOpen ? menuId : nothing}
                  @click=${() => this._toggleMenu(dev.actuator_id, "pause")}
                >
                  <ha-icon icon="mdi:pause" aria-hidden="true"></ha-icon>
                </button>
              `
          }
        </div>

        ${
          menuOpen && pendingMenu
            ? this._renderDurationMenu(dev, pendingMenu.mode, actionDisabled, menuId)
            : nothing
        }
      </div>
    `;
  }

  private _renderRoleGroup(group: RoleGroupItem): TemplateResult {
    const anyOn = group.devices.some((d) => d.actual_is_on);
    const anyFault = group.devices.some((d) => isFaultDevice(d));
    const allPaused = group.devices.every((d) => d.excluded || d.control_state === "manual_hold");
    const iconStateClass = anyFault ? "is-fault" : allPaused ? "is-paused" : !anyOn ? "is-off" : "";

    return html`
      <div class="ac-group" data-role-group="${group.role}">
        <div
          class="ac-group-head"
          style="--ac-icon-color: ${roleAccentColor(group.role)};"
        >
          <div class="ac-group-ident">
            <span class="ac-icon-wrap ${iconStateClass}" aria-hidden="true">
              <ha-icon
                class="ac-icon ${iconStateClass}"
                icon="${group.icon}"
                aria-hidden="true"
              ></ha-icon>
            </span>
            <span class="ac-group-title">${group.roleLabel}</span>
            <span class="kc-chip is-compact is-muted">${group.devices.length}</span>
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
                  ${this._renderPriorityBadge(group.sharedPriority)}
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

  private _renderLoadingSkeleton(): TemplateResult {
    return html`
      <ha-card>
        <div class="kc-skeleton" aria-busy="true" aria-label="${this._lbl("loading")}">
          ${[0, 1, 2].map(
            (i) => html`
              <div class="ac-skel-row">
                <div class="kc-skel-box kc-skel-circle ac-skel-circle"></div>
                <div class="kc-skel-lines">
                  <div class="kc-skel-box" style="width: ${i === 1 ? "46%" : "58%"}; height: 14px;"></div>
                  <div class="kc-skel-box" style="width: ${i === 2 ? "62%" : "38%"}; height: 12px;"></div>
                </div>
                <div class="kc-skel-box ac-skel-action"></div>
              </div>
            `,
          )}
        </div>
      </ha-card>
    `;
  }

  private _renderSensorsSection(
    sensors: readonly ActuatorOverviewSensor[],
    sensorsOnly: boolean,
  ): TemplateResult {
    const openDetailsLabel = this._lbl("open_details");
    return html`
      <div
        class="ac-scope-section ac-sensors-section ${sensorsOnly ? "is-sensors-only" : ""}"
        data-scope="sensors"
      >
        <div class="ac-scope-heading">${this._lbl("sensors_heading")}</div>
        <div class="ac-sensor-list">
          ${sensors.map((sensor) => {
            const icon = sensor.metric === "temp" ? "mdi:thermometer" : "mdi:water-percent";
            const accent = sensor.metric === "temp" ? "#f59e0b" : "#3b82f6";
            const isSensorFault = Boolean(sensor.is_unavailable || sensor.is_stale);
            const stateCls = isSensorFault ? "is-fault" : !sensor.is_control ? "is-off" : "";
            return html`
              <div
                class="ac-sensor-row ${sensor.is_control ? "" : "is-monitor"}"
                data-sensor-id=${sensor.entity_id}
                data-placement=${sensor.placement}
                style="--ac-icon-color:${accent};"
              >
                <div class="ac-sensor-ident">
                  <button
                    type="button"
                    class="ac-name-btn"
                    title="${openDetailsLabel} · ${sensor.entity_id}"
                    @click=${() => this._openMoreInfo(sensor.entity_id)}
                  >
                    <span class="ac-icon-wrap ${stateCls}" aria-hidden="true">
                      <ha-icon class="ac-icon ${stateCls}" icon=${icon} aria-hidden="true"></ha-icon>
                    </span>
                    <span class="ac-name-line">
                      <span class="ac-name">${sensor.name}</span>
                      <ha-icon
                        class="kc-drill-icon ac-drill-icon"
                        icon="mdi:open-in-new"
                        aria-hidden="true"
                      ></ha-icon>
                    </span>
                  </button>
                </div>
                <div class="ac-sensor-meta">
                  <span class="kc-chip ac-placement-chip is-${sensor.placement}">
                    ${sensor.placement_label}
                  </span>
                  ${
                    !sensor.is_control
                      ? html`<span class="ac-sensor-ui-note">${this._lbl("sensor_monitor_only_note")}</span>`
                      : nothing
                  }
                  <span class="ac-sensor-val ${isSensorFault ? "kc-chip is-compact is-error is-fault" : ""}">
                    ${
                      isSensorFault
                        ? html`<ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>`
                        : nothing
                    }
                    <span>${sensor.value_label}</span>
                  </span>
                </div>
              </div>
            `;
          })}
        </div>
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const data = this._widget.data;
    const error = this._widget.error;
    if (error && !data?.found) {
      return html`
        <ha-card>
          ${renderCardErrorBox({
            message: error,
            retryLabel: this._lbl("retry_btn"),
            onRetry: this._widget.retry,
          })}
        </ha-card>
      `;
    }
    if (!data) {
      if (this._widget.loading) {
        return this._renderLoadingSkeleton();
      }
      return html`
        <ha-card>
          ${renderCardEmptyState({ icon: "mdi:devices", message: this._lbl("waiting") })}
        </ha-card>
      `;
    }
    if (!data.found) {
      return html`
        <ha-card>
          ${renderCardEmptyState({
            icon: "mdi:devices",
            message: data.empty_message || this._lbl("empty_growbox"),
          })}
        </ha-card>
      `;
    }

    const d = data;
    const showHeader = this._config.show_header !== false;
    const devices = Array.isArray(d.devices) ? d.devices : [];
    const sensors = Array.isArray(d.sensors) ? d.sensors : [];
    const excludedCount = d.excluded_count ?? 0;
    const holdCount = d.manual_hold_count ?? 0;
    const pausedOrHeldCount = excludedCount + holdCount;
    const faultCount = devices.filter(isFaultDevice).length;
    const isAdvisorMode = d.operating_mode === "advisor";
    const isStandbyMode = d.operating_mode === "standby";
    const showTier1 = faultCount > 0 || pausedOrHeldCount > 0 || isAdvisorMode || isStandbyMode;
    const canControl = Boolean(d.status_entity_id || this._config.entity);
    const sections = groupActuatorDevices(devices);

    return html`
      <ha-card class=${showHeader ? "" : "no-header"} @keydown=${this._menu.handleKeydown}>
        <div class="ac-wrap">
          ${
            showHeader
              ? html`
                <div class="kc-card-header">
                  <div class="kc-card-title">
                    <ha-icon icon="mdi:devices" aria-hidden="true"></ha-icon>
                    <span>${this._lbl("heading")}</span>
                  </div>
                  ${
                    d.growbox
                      ? html`
                        <div class="kc-card-header-badges">
                          <span class="kc-badge">${d.growbox}</span>
                        </div>
                      `
                      : nothing
                  }
                </div>
              `
              : nothing
          }

          ${
            error
              ? renderCardErrorBox({
                  message: error,
                  retryLabel: this._lbl("retry_btn"),
                  onRetry: this._widget.retry,
                  extraClass: "ac-refresh-error",
                })
              : nothing
          }

          ${
            showTier1
              ? html`
                <div class="ac-tier1" role="status" aria-live="polite">
                  <div class="ac-summary-bar">
                    <div class="ac-summary-chips">
                      ${
                        faultCount > 0
                          ? html`
                            <span class="kc-chip ac-status-chip is-fault">
                              <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                              <span>
                                ${this._lbl(
                                  faultCount === 1
                                    ? "summary_fault_singular"
                                    : "summary_fault_plural",
                                  { count: faultCount },
                                )}
                              </span>
                            </span>
                          `
                          : nothing
                      }
                      ${
                        excludedCount > 0
                          ? html`
                            <span class="kc-chip ac-status-chip is-amber">
                              <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
                              <span>${this._lbl("summary_excluded", { count: excludedCount })}</span>
                            </span>
                          `
                          : nothing
                      }
                      ${
                        isAdvisorMode || isStandbyMode
                          ? html`
                            <span
                              class="kc-chip ac-status-chip is-mode"
                              data-operating-mode=${d.operating_mode ?? ""}
                            >
                              <ha-icon
                                icon=${isAdvisorMode ? "mdi:eye-outline" : "mdi:power-standby"}
                                aria-hidden="true"
                              ></ha-icon>
                              <span>
                                ${this._lbl(isAdvisorMode ? "mode_advisor" : "mode_standby")}
                              </span>
                            </span>
                          `
                          : nothing
                      }
                      ${
                        holdCount > 0
                          ? html`
                            <span class="kc-chip ac-status-chip is-amber">
                              <ha-icon icon="mdi:hand-back-left-outline" aria-hidden="true"></ha-icon>
                              <span>
                                ${this._lbl(
                                  holdCount === 1 ? "summary_hold_singular" : "summary_hold_plural",
                                  { count: holdCount },
                                )}
                              </span>
                            </span>
                          `
                          : nothing
                      }
                    </div>
                    ${
                      pausedOrHeldCount > 0
                        ? html`
                          <button
                            type="button"
                            class="kc-btn-secondary ac-resume-all-btn"
                            ?disabled=${this._resumingAll || this._busyIds.size > 0 || !canControl}
                            @click=${() => this._resumeAllInScope()}
                          >
                            <ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>
                            <span>${this._lbl("resume_all_btn")}</span>
                          </button>
                        `
                        : nothing
                    }
                  </div>
                  ${
                    excludedCount > 0
                      ? html`
                        <div class="ac-safety-note">
                          <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
                          <span>${this._lbl("p0_safety_note")}</span>
                        </div>
                      `
                      : nothing
                  }
                </div>
              `
              : nothing
          }

          ${
            this._actionError
              ? html`
                <div class="kc-alert is-error ac-action-alert" role="alert">
                  <span class="kc-alert-body">
                    <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${this._actionError}</span>
                  </span>
                  <button
                    type="button"
                    class="kc-alert-dismiss"
                    aria-label="${this._lbl("dismiss_btn")}"
                    title="${this._lbl("dismiss_btn")}"
                    @click=${() => {
                      this._actionError = null;
                    }}
                  >
                    <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  </button>
                </div>
              `
              : nothing
          }

          ${
            devices.length === 0 && sensors.length === 0
              ? renderCardEmptyState({ icon: "mdi:devices", message: this._lbl("empty") })
              : devices.length > 0
                ? html`
                  <div class="ac-table-head">
                    <div>${this._lbl("col_device")}</div>
                    <div class="ac-th-status">
                      <span>${this._lbl("col_status")}</span>
                      <kc-tooltip
                        .text=${this._lbl("col_status_tip")}
                        .label=${this._lbl("col_status")}
                        position="bottom"
                      ></kc-tooltip>
                    </div>
                    <div class="ac-th-power">
                      ${this._lbl("col_power")}
                    </div>
                    <div>${this._lbl("col_reason")}</div>
                    <div class="ac-th-prio">
                      ${this._lbl("col_priority")}
                    </div>
                    <div class="ac-th-action">
                      ${this._lbl("col_action")}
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
                : nothing
          }
          ${sensors.length > 0 ? this._renderSensorsSection(sensors, devices.length === 0) : nothing}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-actuators-card", KrautControlActuatorsCard);

registerCustomCard(cardMeta("kraut-control-actuators-card").card);
