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
  groupActuatorDevices,
  isFaultDevice,
  quantizeSensorState,
  resolveDeviceEntityId,
  stripActuatorRolePrefix,
} from "./helpers.ts";
import {
  type ActuatorRowRenderContext,
  type PendingActuatorMenu,
  renderActuatorDeviceRow,
  renderActuatorRoleGroup,
  renderActuatorSensorsSection,
  renderActuatorsSkeleton,
} from "./renderers.ts";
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
import {
  rememberActiveGrowbox,
  requestFieldGuideDeepLink,
  requestSettingsHandoff,
} from "../../shared/nav_handoff.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_ICON_CIRCLE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  HomeAssistant,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  focusFirstAvailable,
  navigateToLovelacePath,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  renderDismissibleAlert,
  resolveCardLang,
  resolveFieldGuidePath,
  tCard,
  unrefTimer,
} from "../shared.ts";

// Throttle power-only fallback refetches; core state changes still refresh immediately.
const _POWER_REFRESH_THROTTLE_MS = 2500;
const _PERIODIC_REFRESH_MS = 30000;

export class KrautControlActuatorsCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_ICON_CIRCLE_STYLES,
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

  private _actionGen = 0;
  private _lastCoreWatchKey = "";
  private _lastPowerWatchKey = "";
  private _lastPowerRefreshMs = 0;
  private _powerDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly _poll = new IntervalController(this);
  private readonly _menu: ConfirmActionController<PendingActuatorMenu>;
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
      onData: (payload, receivedAtMs) => {
        if (payload.found && payload.entry_id && this._config.scope !== "lung_room") {
          rememberActiveGrowbox(payload.entry_id, payload.growbox);
        }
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
          this._widget.refreshIfBoundaryExpired(expKey, 60_000, now);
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
    if (this._busyIds.size > 0) {
      this._busyIds = new Set();
    }
    if (this._resumingAll) {
      this._resumingAll = false;
    }
    this._syncPoll();
  }

  protected override updated(): void {
    this._syncPoll();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._actionGen += 1;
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
    const prevLang = this._config.language;
    this._config = config || {};
    const targetChanged =
      this._config.growbox !== prevGrowbox ||
      this._config.entity !== prevEntity ||
      this._config.scope !== prevScope;
    const langChanged = this._config.language !== prevLang;
    if (targetChanged || langChanged) {
      this._lastCoreWatchKey = "";
      this._lastPowerWatchKey = "";
      this._clearPowerDebounce();
    }
    if (targetChanged) {
      this._actionGen += 1;
      this._actionError = null;
      this._busyIds = new Set();
      this._resumingAll = false;
      this._menu.close(false);
    }
    this._widget.resetForConfig(targetChanged, false, { resync: targetChanged || langChanged });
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
    const params = buildStandardWsParams(this._resolvedLang(), this._config);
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

  private _lbl = (
    key: ActuatorsCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(ACTUATORS_CARD_I18N, this._resolvedLang(), key, params);

  private _openMoreInfo = (entityId: string): void => {
    dispatchMoreInfo(this, entityId);
  };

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
    const gen = this._actionGen;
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
      if (!this.isConnected || gen !== this._actionGen) return;
      if (excluded && (extend || opts?.showExtendedToast)) {
        showToast(this._lbl("extended_toast"), {
          host: this,
          kind: "success",
        });
      }
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
        if (!this.isConnected || gen !== this._actionGen) return;
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = extractHaErrorMessage(err, undefined, this._resolvedLang());
    } finally {
      if (this.isConnected && gen === this._actionGen) {
        const doneBusy = new Set(this._busyIds);
        doneBusy.delete(entityId);
        this._busyIds = doneBusy;
        if (opts?.restoreFocusRowId) {
          const escaped = escapeAttrValue(opts.restoreFocusRowId);
          focusFirstAvailable(
            this,
            [
              `[data-actuator-id="${escaped}"] .ac-resume-btn`,
              `[data-actuator-id="${escaped}"] .ac-pause-btn`,
            ],
            () => !this._menu.isOpen && !this.shadowRoot?.activeElement,
          );
        }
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

    const gen = this._actionGen;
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
        if (!this.isConnected || gen !== this._actionGen) return;
        try {
          await this._callExclusionService(statusEid, {
            actuator_entity_id: actEntityId,
            excluded: false,
          });
          if (!this.isConnected || gen !== this._actionGen) return;
          resumed += 1;
        } catch (err) {
          if (!this.isConnected || gen !== this._actionGen) return;
          firstErr ??= err;
        }
      }
      if (!this.isConnected || gen !== this._actionGen) return;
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
        this._actionError = extractHaErrorMessage(firstErr, undefined, this._resolvedLang());
      }
      if (resumed > 0 && !this._widget.isSubscribed) {
        await this._widget.refresh();
        if (!this.isConnected || gen !== this._actionGen) return;
      }
    } finally {
      if (this.isConnected && gen === this._actionGen) {
        const doneBusy = new Set(this._busyIds);
        for (const id of pausedEntityIds) doneBusy.delete(id);
        this._busyIds = doneBusy;
        this._resumingAll = false;
      }
    }
  }

  private _toggleMenu = (actuatorId: string, mode: "pause" | "extend"): void => {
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
  };

  private _handleSetExclusion = (
    dev: ActuatorOverviewDevice,
    excluded: boolean,
    durationMinutes?: number,
    extend = false,
    opts?: { showExtendedToast?: boolean; restoreFocusRowId?: string },
  ): void => {
    void this._setExclusion(dev, excluded, durationMinutes, extend, opts);
  };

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
        const showHeader = this._config.show_header !== false;
        return renderActuatorsSkeleton(this._lbl("loading"), {
          showHeader,
          header: showHeader
            ? renderCardHeader({
                icon: "mdi:devices",
                title: this._lbl("heading"),
              })
            : nothing,
        });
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
    const isAdmin = this._widget.hass?.user?.is_admin !== false;
    const settingsPath = (d.settings_path ?? "").trim();
    const canOpenSettings = isAdmin && Boolean(settingsPath);
    const fieldGuidePath = resolveFieldGuidePath(this._config, d);
    const rowCtx: ActuatorRowRenderContext = {
      lang: this._resolvedLang(),
      serverNowMs: this._widget.serverNowMs(this._nowMs),
      canControl,
      resumingAll: this._resumingAll,
      busyIds: this._busyIds,
      pendingMenu: this._menu.pending,
      entryId: d.entry_id,
      fieldGuidePath,
      lbl: this._lbl,
      onOpenMoreInfo: this._openMoreInfo,
      onOpenLimitedSettings: canOpenSettings
        ? () => {
            requestSettingsHandoff(
              this._config.scope === "lung_room"
                ? {
                    ...(d.entry_id ? { scopeId: d.entry_id } : {}),
                    groupKey: "lung_room",
                  }
                : {
                    ...(d.entry_id ? { scopeId: d.entry_id } : {}),
                    openLimits: true,
                  },
            );
            navigateToLovelacePath(settingsPath);
          }
        : undefined,
      onOpenSetupGuide: fieldGuidePath
        ? () => {
            requestFieldGuideDeepLink({
              tab: "setup",
              ...(d.entry_id ? { entryId: d.entry_id } : {}),
            });
            navigateToLovelacePath(fieldGuidePath);
          }
        : undefined,
      onSetExclusion: this._handleSetExclusion,
      onToggleMenu: this._toggleMenu,
      onCancelMenu: this._menu.cancel,
    };

    return html`
      <ha-card class=${showHeader ? "" : "no-header"} @keydown=${this._menu.handleKeydown}>
        <div class="ac-wrap">
          ${
            showHeader
              ? renderCardHeader({
                  icon: "mdi:devices",
                  title: this._lbl("heading"),
                  growboxBadge: d.growbox,
                })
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

          <div
            class="kc-live-region ${showTier1 ? "" : "is-empty"}"
            role="status"
            aria-live="polite"
          >
            ${
              showTier1
                ? html`
                  <div class="ac-tier1">
                    <div class="ac-summary-bar">
                      <div class="ac-summary-chips">
                        ${
                          faultCount > 0
                            ? html`
                              <span class="kc-chip is-error ac-status-chip is-fault">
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
                              <span class="kc-chip is-warn ac-status-chip is-amber">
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
                                class="kc-chip is-info ac-status-chip is-mode"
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
                              <span class="kc-chip is-warn ac-status-chip is-amber">
                                <ha-icon icon="mdi:hand-back-left-outline" aria-hidden="true"></ha-icon>
                                <span>
                                  ${this._lbl(
                                    holdCount === 1
                                      ? "summary_hold_singular"
                                      : "summary_hold_plural",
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
          </div>

          ${
            this._actionError
              ? renderDismissibleAlert({
                  message: this._actionError,
                  dismissLabel: this._lbl("dismiss_btn"),
                  dismissTitle: this._lbl("dismiss_btn"),
                  extraClass: "ac-action-alert",
                  onDismiss: () => {
                    this._actionError = null;
                  },
                })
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
                              ? renderActuatorRoleGroup(item, rowCtx)
                              : renderActuatorDeviceRow(item.device, rowCtx),
                          )}
                        </div>
                      </div>
                    `,
                  )}
                `
                : nothing
          }
          ${
            sensors.length > 0
              ? renderActuatorSensorsSection(
                  sensors,
                  devices.length === 0,
                  this._lbl,
                  this._openMoreInfo,
                )
              : nothing
          }
          ${
            canOpenSettings
              ? html`
                <div class="kc-card-footer ac-footer">
                  <button
                    type="button"
                    class="kc-btn-secondary ac-settings-btn"
                    data-action="open-settings"
                    title=${this._lbl("open_settings_title")}
                    @click=${() => {
                      requestSettingsHandoff(
                        this._config.scope === "lung_room"
                          ? {
                              ...(d.entry_id ? { scopeId: d.entry_id } : {}),
                              groupKey: "lung_room",
                            }
                          : {
                              ...(d.entry_id ? { scopeId: d.entry_id } : {}),
                            },
                      );
                      navigateToLovelacePath(settingsPath);
                    }}
                  >
                    <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
                    <span>${this._lbl("open_settings")}</span>
                    <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                  </button>
                </div>
              `
              : nothing
          }
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-actuators-card", KrautControlActuatorsCard);

registerCustomCard(cardMeta("kraut-control-actuators-card").card);
