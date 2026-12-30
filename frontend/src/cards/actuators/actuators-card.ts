/**
 * Live Regulated Devices & Per-Device Exclusion Card
 * (`custom:kraut-control-actuators-card`).
 *
 * Home Assistant-native Material 3 4-tier layout following `docs/dev/UI_STYLE_GUIDE.md`:
 * - Tier 0: Optional `.kc-card-header` (`show_header !== false`) with 36px tinted icon badge & `<h2>` landmark.
 * - Tier 1: Unified fault / pause / manual-hold strip + scope-isolated "Resume all" button
 *   and compact P0 safety reminder (0 px when healthy).
 * - Tier 2/3: `@container`-responsive borderless Material 3 tonal tiles — full-width single-column
 *   stack on narrow/Lung Room containers (`< 680px`) and balanced 2-column tile grid on wide
 *   desktop views (`>= 680px`), with 36px circular tinted role icon badges, hybrid `P0`–`P4`
 *   badges, state-aware `Actual → Target` pills, circular tonal pause controls, role grouping,
 *   and inline duration drawer.
 * - Resilient states: zero-CLS `.kc-skeleton`, `.kc-empty-state`, `.kc-error-box` with Retry,
 *   and dismissible `.kc-alert.is-error` for service errors.
 */

import { html, nothing, type TemplateResult } from "lit";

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
  ActuatorOverviewSensor,
  HassEntityState,
  HomeAssistant,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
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
  renderDismissibleAlert,
  resolveCardLang,
  resolveFieldGuidePath,
  tCard,
  unrefTimer,
} from "../shared.ts";

// Throttle power-only fallback refetches; core state changes still refresh immediately.
const _POWER_REFRESH_THROTTLE_MS = 2500;
const _PERIODIC_REFRESH_MS = 30000;
const _TIMER_EXPIRY_GRACE_MS = 2000;
const _BOUNDARY_REFRESH_COOLDOWN_MS = 60_000;
// Matches backend `services/climate.py` duration_minutes bounds (1 min to 30 days).
const _MIN_EXCLUSION_DURATION_MIN = 1;
const _MAX_EXCLUSION_DURATION_MIN = 43_200;

// Require ISO-8601 date+time because V8 Date.parse accepts bare numbers ("42", "3000") as years.
const _ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;

const _PRIMARY_LEVEL_ATTRS: readonly string[] = Object.freeze([
  "percentage",
  "brightness",
  "humidity",
  "current_position",
]);
const _MODE_ACTION_ATTRS: readonly string[] = Object.freeze(["hvac_action", "preset_mode"]);
const _TEMPERATURE_ATTRS: readonly string[] = Object.freeze(["temperature"]);
const _PERCENTAGE_ATTRS: readonly string[] = Object.freeze(["percentage"]);

function _trimOrEmpty(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _nonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function _parseValidTimestampMs(raw: unknown): number | null {
  const trimmed = _trimOrEmpty(raw);
  const match = _ISO_TIMESTAMP_RE.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // Reject calendar rollovers (e.g. Feb 30 -> Mar 2) and 2-digit year coercion.
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1) {
    return null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

function _normalizeDurationMinutes(durationMinutes: number | undefined): number | null | undefined {
  if (durationMinutes === undefined) return undefined;
  if (
    typeof durationMinutes !== "number" ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0
  ) {
    return null;
  }
  return Math.min(
    _MAX_EXCLUSION_DURATION_MIN,
    Math.max(_MIN_EXCLUSION_DURATION_MIN, durationMinutes),
  );
}

function _isExcludedDevice(dev: ActuatorOverviewDevice): boolean {
  return dev.excluded === true || dev.control_state === "excluded";
}

function _isHeldDevice(dev: ActuatorOverviewDevice): boolean {
  return dev.control_state === "manual_hold";
}

function _isPausedOrHeldDevice(dev: ActuatorOverviewDevice): boolean {
  return _isExcludedDevice(dev) || _isHeldDevice(dev);
}

function _activeTimerUntil(dev: ActuatorOverviewDevice): string {
  if (_isExcludedDevice(dev)) return _trimOrEmpty(dev.excluded_until);
  if (_isHeldDevice(dev)) return _trimOrEmpty(dev.manual_hold_until);
  return "";
}

function _resolveRowId(dev: ActuatorOverviewDevice): string {
  return _trimOrEmpty(dev.actuator_id) || resolveDeviceEntityId(dev);
}

function _lookupEntityState(
  states: HomeAssistant["states"],
  entityId: string,
): HassEntityState | undefined {
  if (!states || !entityId || !Object.hasOwn(states, entityId)) {
    return undefined;
  }
  return states[entityId];
}

function _watchAttrValue(
  attrs: Readonly<Record<string, unknown>> | undefined,
  keys: readonly string[],
): string {
  if (!attrs) return "";
  for (const key of keys) {
    if (Object.hasOwn(attrs, key)) {
      const val = attrs[key];
      if (val !== undefined && val !== null) {
        return String(val);
      }
    }
  }
  return "";
}

function _menuTriggerSelector(escapedId: string, mode: PendingActuatorMenu["mode"]): string {
  return mode === "extend"
    ? `[data-actuator-id="${escapedId}"] .ac-extend-btn`
    : `[data-actuator-id="${escapedId}"] .ac-pause-btn`;
}

function _resolveHeaderBadgeTone(
  faultCount: number,
  pausedOrHeldCount: number,
  isAdvisorOrStandby: boolean,
  hasActiveDevice: boolean,
): IconBadgeTone {
  if (faultCount > 0) return "error";
  if (pausedOrHeldCount > 0) return "warn";
  if (isAdvisorOrStandby) return "info";
  return hasActiveDevice ? "ok" : "primary";
}

export class KrautControlActuatorsCard extends KrautWidgetCard<
  ActuatorsCardConfig,
  ActuatorOverviewPayload
> {
  protected static override _meta = cardMeta("kraut-control-actuators-card");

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

  private _actionGen = 0;
  private _lastCoreWatchKey = "";
  private _lastPowerWatchKey = "";
  private _lastPowerRefreshMs = 0;
  private _powerDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _outsideClickDoc: Document | null = null;
  private readonly _poll = new IntervalController(this);
  private readonly _menu: ConfirmActionController<PendingActuatorMenu>;

  declare private _actionError: string | null;
  declare private _busyIds: Set<string>;
  declare private _resumingAll: boolean;
  declare private _nowMs: number;

  private readonly _onDocClick = (ev: MouseEvent): void => {
    const pending = this._menu.pending;
    if (!pending || this._isRowBusy(pending.id)) {
      return;
    }
    const path = ev.composedPath();
    const escaped = escapeAttrValue(pending.id);
    const menuEl = this.renderRoot.querySelector(`[data-actuator-id="${escaped}"] .ac-menu`);
    const triggerEl = this.renderRoot.querySelector(_menuTriggerSelector(escaped, pending.mode));
    if ((menuEl && path.includes(menuEl)) || (triggerEl && path.includes(triggerEl))) {
      return;
    }
    this._menu.close(false);
  };

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_actuator_overview",
      fallbackType: "kraut_control/actuator_overview",
      initialConfig: {},
      retryCooldownMs: 15_000,
    });
    this._actionError = null;
    this._busyIds = new Set();
    this._resumingAll = false;
    this._nowMs = Date.now();
    this._menu = new ConfirmActionController<PendingActuatorMenu>(this, {
      isEqual: (a, b) => a.id === b.id && a.mode === b.mode,
      restoreFocusOnToggle: true,
      isBusy: (m) => this._isRowBusy(m.id),
      onClose: () => {
        this._syncOutsideClickListener();
      },
    });
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): ActuatorsCardConfig {
    return rawInput && typeof rawInput === "object" ? { ...(rawInput as ActuatorsCardConfig) } : {};
  }

  protected override _watchKey(): string {
    return this._computeCoreWatchKey();
  }

  protected override _onPayload(payload: ActuatorOverviewPayload, receivedAtMs: number): void {
    const entryId = _trimOrEmpty(payload.entry_id);
    if (payload.found && entryId && _trimOrEmpty(this._config.scope) !== "lung_room") {
      rememberActiveGrowbox(entryId, payload.growbox);
    }
    this._nowMs = receivedAtMs;
    this._reconcileOpenMenu();
    this._lastCoreWatchKey = this._computeCoreWatchKey();
    this._lastPowerWatchKey = this._computePowerWatchKey();
    this._syncPoll();
  }

  protected override _onFallbackHass(): boolean {
    const nextCoreKey = this._computeCoreWatchKey();
    const nextPowerKey = this._computePowerWatchKey();
    const coreChanged = nextCoreKey !== this._lastCoreWatchKey;
    const powerChanged = nextPowerKey !== this._lastPowerWatchKey;
    if (!coreChanged && !powerChanged) {
      return true;
    }
    if (!coreChanged && powerChanged) {
      const now = Date.now();
      // Snapshot immediately so a failed refresh cannot spin on unrelated hass ticks.
      this._lastPowerWatchKey = nextPowerKey;
      if (this._widget.error !== null && now < this._widget.retryAfterMs) {
        return true;
      }
      const elapsed = now - this._lastPowerRefreshMs;
      if (elapsed >= 0 && elapsed < _POWER_REFRESH_THROTTLE_MS) {
        if (this._powerDebounceTimer === null) {
          this._powerDebounceTimer = setTimeout(() => {
            this._powerDebounceTimer = null;
            const firedAt = Date.now();
            this._lastPowerWatchKey = this._computePowerWatchKey();
            if (this._widget.error !== null && firedAt < this._widget.retryAfterMs) {
              return;
            }
            this._lastPowerRefreshMs = firedAt;
            void this._widget.refresh();
          }, _POWER_REFRESH_THROTTLE_MS - elapsed);
          unrefTimer(this._powerDebounceTimer);
        }
        return true;
      }
      this._lastPowerRefreshMs = now;
    }
    this._clearPowerDebounce();
    this._lastCoreWatchKey = nextCoreKey;
    this._lastPowerWatchKey = nextPowerKey;
    void this._widget.refresh();
    return true;
  }

  private _devices(): readonly ActuatorOverviewDevice[] {
    const devices = this._widget.data?.devices;
    return Array.isArray(devices) ? devices : [];
  }

  private _sensors(): readonly ActuatorOverviewSensor[] {
    const sensors = this._widget.data?.sensors;
    return Array.isArray(sensors) ? sensors : [];
  }

  private _statusEntityId(): string {
    return _trimOrEmpty(this._widget.data?.status_entity_id) || _trimOrEmpty(this._config.entity);
  }

  private _findDeviceByRowId(cleanId: string): ActuatorOverviewDevice | undefined {
    return this._devices().find((d) => _resolveRowId(d) === cleanId);
  }

  private _isRowBusy(rowId: string): boolean {
    if (this._resumingAll) return true;
    const cleanId = _trimOrEmpty(rowId);
    if (!cleanId) return false;
    const dev = this._findDeviceByRowId(cleanId);
    const entityId = dev ? resolveDeviceEntityId(dev) : stripActuatorRolePrefix(cleanId);
    return Boolean(entityId) && this._busyIds.has(entityId);
  }

  private _canRestoreFocus(): boolean {
    if (this._menu.isOpen || this.shadowRoot?.activeElement) {
      return false;
    }
    const doc = this.ownerDocument;
    const active = doc.activeElement;
    return !active || active === doc.body || active === doc.documentElement;
  }

  private _syncOutsideClickListener(): void {
    const shouldAttach = this.isConnected && this._menu.isOpen;
    if (shouldAttach && this._outsideClickDoc === null) {
      const doc = this.ownerDocument;
      // Capture phase catches outside clicks even when inner controls stop propagation,
      // and runs after pointerup so closing the inline menu cannot shift click targets.
      doc.addEventListener("click", this._onDocClick, true);
      this._outsideClickDoc = doc;
    } else if (!shouldAttach && this._outsideClickDoc !== null) {
      this._detachOutsideClickListener();
    }
  }

  private _detachOutsideClickListener(): void {
    if (this._outsideClickDoc !== null) {
      this._outsideClickDoc.removeEventListener("click", this._onDocClick, true);
      this._outsideClickDoc = null;
    }
  }

  private _hasExpiringTimers(): boolean {
    return this._devices().some((dev) => _parseValidTimestampMs(_activeTimerUntil(dev)) !== null);
  }

  private _expiredTimerKey(serverNowMs: number): string | null {
    if (!Number.isFinite(serverNowMs)) return null;
    const expired: string[] = [];
    for (const dev of this._devices()) {
      const until = _activeTimerUntil(dev);
      const targetMs = _parseValidTimestampMs(until);
      if (targetMs !== null && serverNowMs >= targetMs + _TIMER_EXPIRY_GRACE_MS) {
        const rowId = _resolveRowId(dev);
        if (rowId) {
          expired.push(`${rowId}@${until}`);
        }
      }
    }
    return expired.length > 0 ? expired.join(",") : null;
  }

  // Close the duration menu if an external update flipped the row's pause/hold or control state.
  private _reconcileOpenMenu(): void {
    this._menu.reconcile((pending) => {
      if (!this._isAdmin() || !this._statusEntityId()) return false;
      const dev = this._findDeviceByRowId(pending.id);
      if (!dev || !resolveDeviceEntityId(dev)) return false;
      const isExcluded = _isExcludedDevice(dev);
      const isPausedOrHold = isExcluded || _isHeldDevice(dev);
      if (pending.mode === "extend") {
        const hasValidExcludedUntil = _parseValidTimestampMs(dev.excluded_until) !== null;
        return isPausedOrHold && (!isExcluded || hasValidExcludedUntil);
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
        if (this._widget.loading || now < this._widget.retryAfterMs) {
          return;
        }
        if (this._widget.isSubscribed) {
          // Trigger one boundary refresh once a timed pause/hold expires (+2s backend grace).
          const expKey = this._expiredTimerKey(this._widget.serverNowMs(now));
          this._widget.refreshIfBoundaryExpired(expKey, _BOUNDARY_REFRESH_COOLDOWN_MS, now);
          return;
        }
        if (typeof this._widget.hass?.connection?.subscribeMessage === "function") {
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
    this._nowMs = Date.now();
    this._syncPoll();
    this._syncOutsideClickListener();
  }

  protected override updated(): void {
    this._syncPoll();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._actionGen += 1;
    this._clearPowerDebounce();
    this._menu.close(false);
    this._detachOutsideClickListener();
  }

  private _clearPowerDebounce(): void {
    if (this._powerDebounceTimer !== null) {
      clearTimeout(this._powerDebounceTimer);
      this._powerDebounceTimer = null;
    }
  }

  protected override _configResetAction(
    prevConfig: ActuatorsCardConfig,
    nextConfig: ActuatorsCardConfig,
  ): ConfigResetAction {
    if (
      _trimOrEmpty(nextConfig.growbox) !== _trimOrEmpty(prevConfig.growbox) ||
      _trimOrEmpty(nextConfig.entity) !== _trimOrEmpty(prevConfig.entity) ||
      _trimOrEmpty(nextConfig.scope) !== _trimOrEmpty(prevConfig.scope)
    ) {
      return "clear";
    }
    return _trimOrEmpty(nextConfig.language) !== _trimOrEmpty(prevConfig.language)
      ? "refetch"
      : "none";
  }

  protected override _onConfigChanged(
    prevConfig: ActuatorsCardConfig,
    nextConfig: ActuatorsCardConfig,
  ): void {
    const targetChanged =
      _trimOrEmpty(nextConfig.growbox) !== _trimOrEmpty(prevConfig.growbox) ||
      _trimOrEmpty(nextConfig.entity) !== _trimOrEmpty(prevConfig.entity) ||
      _trimOrEmpty(nextConfig.scope) !== _trimOrEmpty(prevConfig.scope);
    const langChanged = _trimOrEmpty(nextConfig.language) !== _trimOrEmpty(prevConfig.language);
    if (targetChanged || langChanged) {
      this._lastCoreWatchKey = "";
      this._lastPowerWatchKey = "";
      this._clearPowerDebounce();
      this._actionError = null;
    }
    if (targetChanged) {
      this._actionGen += 1;
      this._busyIds = new Set();
      this._resumingAll = false;
      this._menu.close(false);
    }
  }

  protected override _onHassChanged(
    _prevHass: HomeAssistant | null | undefined,
    nextHass: HomeAssistant | null | undefined,
  ): void {
    if (!nextHass) {
      this._actionGen += 1;
      this._clearPowerDebounce();
      this._poll.stop();
      if (this._busyIds.size > 0) {
        this._busyIds = new Set();
      }
      if (this._resumingAll) {
        this._resumingAll = false;
      }
      this._menu.close(false);
    } else if (nextHass.user?.is_admin === false) {
      this._menu.close(false);
    }
  }

  override getCardSize(): number {
    const data = this._widget.data;
    const devCount = Array.isArray(data?.devices) ? data.devices.length : 2;
    const sensorCount = Array.isArray(data?.sensors) ? data.sensors.length : 0;
    const effective = devCount + Math.ceil(sensorCount * 0.6);
    return Math.max(3, Math.min(8, 1 + Math.ceil(effective * 0.7)));
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
  }

  protected override _wsParams(): Record<string, unknown> {
    const params = buildStandardWsParams(this._resolvedLang(), this._config);
    const scope = _trimOrEmpty(this._config.scope);
    if (scope) params.scope = scope;
    return params;
  }

  private _computeCoreWatchKey(): string {
    const lang = this._resolvedLang();
    const growbox = _trimOrEmpty(this._config.growbox);
    const cfgEntity = _trimOrEmpty(this._config.entity);
    const scope = _trimOrEmpty(this._config.scope) || "all";
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const statusEid = this._statusEntityId();
    const roomEid = _trimOrEmpty(data?.lung_room_status_entity_id);
    const parts: string[] = [lang, growbox, cfgEntity, scope];
    const statusState = _lookupEntityState(states, statusEid);
    if (statusState) {
      parts.push(
        statusState.state,
        String(statusState.last_updated ?? ""),
        _watchAttrValue(statusState.attributes, ["reason_key"]),
        _watchAttrValue(statusState.attributes, ["excluded_actuators_count"]),
        _watchAttrValue(statusState.attributes, ["manual_override_active"]),
      );
    }
    const roomState = _lookupEntityState(states, roomEid);
    if (roomState) {
      parts.push(roomState.state, String(roomState.last_updated ?? ""));
    }
    const devices = this._devices();
    if (devices.length > 0 && states) {
      const seenEntityIds = new Set<string>();
      const seenExtractIds = new Set<string>();
      const seenAuxIds = new Set<string>();
      for (const dev of devices) {
        const entityId = resolveDeviceEntityId(dev);
        if (entityId && !seenEntityIds.has(entityId)) {
          seenEntityIds.add(entityId);
          const ds = _lookupEntityState(states, entityId);
          if (ds) {
            parts.push(
              `${entityId}=${ds.state}:${_watchAttrValue(ds.attributes, _PRIMARY_LEVEL_ATTRS)}:${_watchAttrValue(ds.attributes, _MODE_ACTION_ATTRS)}:${_watchAttrValue(ds.attributes, _TEMPERATURE_ATTRS)}`,
            );
          }
        }
        const extractEid = _trimOrEmpty(dev.extract_entity_id);
        if (extractEid && !seenExtractIds.has(extractEid)) {
          seenExtractIds.add(extractEid);
          const es = _lookupEntityState(states, extractEid);
          if (es) {
            parts.push(
              `${extractEid}=${es.state}:${_watchAttrValue(es.attributes, _PERCENTAGE_ATTRS)}`,
            );
          }
        }
        for (const auxEid of [
          _trimOrEmpty(dev.mode_select_entity_id),
          _trimOrEmpty(dev.power_switch_entity_id),
        ]) {
          if (auxEid && !seenAuxIds.has(auxEid)) {
            seenAuxIds.add(auxEid);
            const auxState = _lookupEntityState(states, auxEid);
            if (auxState) {
              parts.push(`${auxEid}=${auxState.state}`);
            }
          }
        }
      }
    }
    const sensors = this._sensors();
    if (sensors.length > 0 && states) {
      const seenSensorIds = new Set<string>();
      for (const s of sensors) {
        const sensorEid = _trimOrEmpty(s.entity_id);
        if (!sensorEid || seenSensorIds.has(sensorEid)) continue;
        seenSensorIds.add(sensorEid);
        const ss = _lookupEntityState(states, sensorEid);
        if (ss) {
          parts.push(`${sensorEid}=${quantizeSensorState(ss.state, s.metric)}`);
        }
      }
    }
    return parts.join("|");
  }

  private _computePowerWatchKey(): string {
    const states = this._widget.hass?.states;
    const devices = this._devices();
    if (devices.length === 0 || !states) return "";
    const parts: string[] = [];
    const seen = new Set<string>();
    for (const dev of devices) {
      const pid = _trimOrEmpty(dev.power_sensor_entity_id);
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      const ps = _lookupEntityState(states, pid);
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

  private _openSettings(entryId: string, settingsPath: string, openLimits: boolean): void {
    const isLungRoom = _trimOrEmpty(this._config.scope) === "lung_room";
    requestSettingsHandoff({
      ...(entryId ? { scopeId: entryId } : {}),
      ...(isLungRoom ? { groupKey: "lung_room" } : openLimits ? { openLimits: true } : {}),
    });
    navigateToLovelacePath(settingsPath);
  }

  private _openCalibrationSettings(entryId: string, settingsPath: string): void {
    requestSettingsHandoff({
      scopeId: entryId,
      groupKey: "sensors_placement",
    });
    navigateToLovelacePath(settingsPath);
  }

  private _dismissActionError = (): void => {
    this._actionError = null;
    focusFirstAvailable(this, [".ac-resume-all-btn", ".ac-ident", "button"], () =>
      this._canRestoreFocus(),
    );
  };

  private async _callExclusionService(
    hass: HomeAssistant,
    statusEid: string,
    serviceData: Record<string, unknown>,
  ): Promise<void> {
    await callHaService(hass, "kraut_control", "set_actuator_exclusion", serviceData, {
      entity_id: statusEid,
    });
  }

  private _isAdmin(): boolean {
    return this._widget.hass?.user?.is_admin !== false;
  }

  private async _setExclusion(
    dev: ActuatorOverviewDevice,
    excluded: boolean,
    durationMinutes?: number,
    extend = false,
    opts?: { showExtendedToast?: boolean; restoreFocusRowId?: string },
  ): Promise<void> {
    const hass = this._widget.hass;
    const statusEid = this._statusEntityId();
    const entityId = resolveDeviceEntityId(dev);
    if (
      !this.isConnected ||
      !hass ||
      !this._isAdmin() ||
      !statusEid ||
      !entityId ||
      this._resumingAll ||
      this._busyIds.has(entityId)
    ) {
      return;
    }
    const normalizedDuration = excluded ? _normalizeDurationMinutes(durationMinutes) : undefined;
    if (normalizedDuration === null) {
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
    if (normalizedDuration !== undefined) {
      serviceData.duration_minutes = normalizedDuration;
      if (extend) {
        serviceData.extend = true;
      }
    }
    const restoreFocusRowId = _trimOrEmpty(opts?.restoreFocusRowId);
    try {
      await this._callExclusionService(hass, statusEid, serviceData);
      if (!this.isConnected || gen !== this._actionGen) return;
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
      if (!this.isConnected || gen !== this._actionGen) return;
      this._actionError = extractHaErrorMessage(err, undefined, this._resolvedLang());
    } finally {
      if (this.isConnected && gen === this._actionGen) {
        const doneBusy = new Set(this._busyIds);
        doneBusy.delete(entityId);
        this._busyIds = doneBusy;
        if (restoreFocusRowId) {
          const escaped = escapeAttrValue(restoreFocusRowId);
          focusFirstAvailable(
            this,
            [
              `[data-actuator-id="${escaped}"] .ac-resume-btn`,
              `[data-actuator-id="${escaped}"] .ac-pause-btn`,
            ],
            () => this._canRestoreFocus(),
          );
        }
      }
    }
  }

  /** Scope-isolated Resume All: resumes ONLY paused/held actuators in this card's scope. */
  private async _resumeAllInScope(): Promise<void> {
    const hass = this._widget.hass;
    const statusEid = this._statusEntityId();
    const devices = this._devices();
    if (
      !this.isConnected ||
      !hass ||
      !this._isAdmin() ||
      !statusEid ||
      this._resumingAll ||
      this._busyIds.size > 0
    ) {
      return;
    }
    const seen = new Set<string>();
    const pausedEntityIds: string[] = [];
    for (const dev of devices) {
      if (!_isPausedOrHeldDevice(dev)) continue;
      const eid = resolveDeviceEntityId(dev);
      if (!eid || seen.has(eid)) continue;
      seen.add(eid);
      pausedEntityIds.push(eid);
    }
    if (pausedEntityIds.length === 0) return;

    const gen = this._actionGen;
    const hadFocus = Boolean(this.shadowRoot?.activeElement);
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
          await this._callExclusionService(hass, statusEid, {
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
      }
    } finally {
      if (this.isConnected && gen === this._actionGen) {
        const doneBusy = new Set(this._busyIds);
        for (const id of pausedEntityIds) doneBusy.delete(id);
        this._busyIds = doneBusy;
        this._resumingAll = false;
        if (hadFocus && resumed > 0) {
          focusFirstAvailable(this, [".ac-resume-all-btn", ".ac-ident", "button"], () =>
            this._canRestoreFocus(),
          );
        }
      }
    }
  }

  private _handleResumeAll = (): void => {
    void this._resumeAllInScope();
  };

  private _toggleMenu = (actuatorId: string, mode: PendingActuatorMenu["mode"]): void => {
    const cleanId = _trimOrEmpty(actuatorId);
    if (!this._isAdmin() || !cleanId || !this._statusEntityId() || this._isRowBusy(cleanId)) {
      return;
    }
    const escaped = escapeAttrValue(cleanId);
    this._menu.open(
      { id: cleanId, mode },
      {
        open: `[data-actuator-id="${escaped}"] .ac-menu .ac-menu-btn`,
        returnPrimary: _menuTriggerSelector(escaped, mode),
        returnFallback: `[data-actuator-id="${escaped}"] .ac-resume-btn`,
      },
    );
    this._syncOutsideClickListener();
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

  private _renderTier1(params: {
    faultCount: number;
    excludedCount: number;
    holdCount: number;
    pausedOrHeldCount: number;
    operatingMode: string;
    isAdvisorMode: boolean;
    isStandbyMode: boolean;
    canControl: boolean;
  }): TemplateResult {
    const {
      faultCount,
      excludedCount,
      holdCount,
      pausedOrHeldCount,
      operatingMode,
      isAdvisorMode,
      isStandbyMode,
      canControl,
    } = params;
    const showTier1 = faultCount > 0 || pausedOrHeldCount > 0 || isAdvisorMode || isStandbyMode;
    const resumeAllBusy = this._resumingAll || this._busyIds.size > 0;

    return html`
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
                            data-operating-mode=${operatingMode}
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
                          ?disabled=${resumeAllBusy || !canControl}
                          aria-busy=${resumeAllBusy ? "true" : nothing}
                          @click=${this._handleResumeAll}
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
    `;
  }

  private _renderHeader(
    growbox?: string | null,
    badgeTone: IconBadgeTone = "primary",
  ): TemplateResult {
    const cleanGrowbox = _trimOrEmpty(growbox);
    return renderCardHeader({
      icon: "mdi:devices",
      badgeTone,
      title: this._lbl("heading"),
      trailing: cleanGrowbox
        ? html`<div class="kc-card-header-badges"><span class="kc-badge">${cleanGrowbox}</span></div>`
        : nothing,
    });
  }

  private _renderDevicesSection(
    devices: readonly ActuatorOverviewDevice[],
    sensors: readonly ActuatorOverviewSensor[],
    rowCtx: ActuatorRowRenderContext,
  ): TemplateResult | typeof nothing {
    if (devices.length === 0 && sensors.length === 0) {
      return renderCardEmptyState({ icon: "mdi:devices", message: this._lbl("empty") });
    }
    if (devices.length === 0) {
      return nothing;
    }
    const sections = groupActuatorDevices(devices);
    return html`
      ${sections.map(
        (sec) => html`
          <div class="ac-scope-section" data-scope="${sec.scope}">
            ${
              sec.showHeading
                ? html`<div class="ac-scope-heading">${sec.scopeLabel}</div>`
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
        const showHeader = this._config.show_header !== false;
        return renderActuatorsSkeleton(this._lbl("loading"), {
          showHeader,
          header: showHeader ? this._renderHeader(this._config.growbox) : nothing,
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
            message: _trimOrEmpty(data.empty_message) || this._lbl("empty_growbox"),
          })}
        </ha-card>
      `;
    }

    const d = data;
    const showHeader = this._config.show_header !== false;
    const devices = this._devices();
    const sensors = this._sensors();
    const excludedCount = _nonNegativeInt(d.excluded_count);
    const holdCount = _nonNegativeInt(d.manual_hold_count);
    const pausedOrHeldCount = excludedCount + holdCount;
    const faultCount = devices.filter(isFaultDevice).length;
    const operatingMode = _trimOrEmpty(d.operating_mode);
    const isAdvisorMode = operatingMode === "advisor";
    const isStandbyMode = operatingMode === "standby";
    const headerBadgeTone = _resolveHeaderBadgeTone(
      faultCount,
      pausedOrHeldCount,
      isAdvisorMode || isStandbyMode,
      devices.some((dev) => dev.actual_is_on === true),
    );
    const isAdmin = this._isAdmin();
    const canControl = isAdmin && Boolean(this._statusEntityId());
    const entryId = _trimOrEmpty(d.entry_id);
    const settingsPath = _trimOrEmpty(d.settings_path);
    const canOpenSettings = isAdmin && Boolean(settingsPath);
    const fieldGuidePath = resolveFieldGuidePath(this._config, d);
    const rowCtx: ActuatorRowRenderContext = {
      lang: this._resolvedLang(),
      serverNowMs: this._widget.serverNowMs(this._nowMs),
      canControl,
      resumingAll: this._resumingAll,
      busyIds: this._busyIds,
      pendingMenu: this._menu.pending,
      entryId: entryId || undefined,
      fieldGuidePath,
      lbl: this._lbl,
      onOpenMoreInfo: this._openMoreInfo,
      onOpenLimitedSettings: canOpenSettings
        ? () => this._openSettings(entryId, settingsPath, true)
        : undefined,
      onOpenSetupGuide: fieldGuidePath
        ? () => {
            requestFieldGuideDeepLink({
              tab: "setup",
              ...(entryId ? { entryId } : {}),
            });
            navigateToLovelacePath(fieldGuidePath);
          }
        : undefined,
      onSetExclusion: this._handleSetExclusion,
      onToggleMenu: this._toggleMenu,
      onCancelMenu: this._menu.cancel,
    };

    return html`
      <ha-card class=${showHeader ? nothing : "no-header"} @keydown=${this._menu.handleKeydown}>
        <div class="ac-wrap">
          ${showHeader ? this._renderHeader(d.growbox, headerBadgeTone) : nothing}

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

          ${this._renderTier1({
            faultCount,
            excludedCount,
            holdCount,
            pausedOrHeldCount,
            operatingMode,
            isAdvisorMode,
            isStandbyMode,
            canControl,
          })}

          ${
            this._actionError
              ? renderDismissibleAlert({
                  message: this._actionError,
                  dismissLabel: this._lbl("dismiss_btn"),
                  dismissTitle: this._lbl("dismiss_btn"),
                  extraClass: "ac-action-alert",
                  onDismiss: this._dismissActionError,
                })
              : nothing
          }

          ${this._renderDevicesSection(devices, sensors, rowCtx)}

          ${
            sensors.length > 0
              ? renderActuatorSensorsSection(
                  sensors,
                  devices.length === 0,
                  this._lbl,
                  this._openMoreInfo,
                  canOpenSettings && entryId
                    ? () => this._openCalibrationSettings(entryId, settingsPath)
                    : undefined,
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
                    @click=${() => this._openSettings(entryId, settingsPath, false)}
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
