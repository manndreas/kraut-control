/**
 * Live Irrigation & Root-Zone Card (`custom:kraut-control-irrigation-card`).
 *
 * Replaces the per-zone HA tile stack with one compact, Home Assistant-native
 * multi-zone card featuring:
 * - Per-zone status circle, substrate/mode context, and confirmation-guarded
 *   `Water now` button (inline confirmation bar, `Escape` cancels),
 * - Dynamically padded substrate-aware VWC target-band bullet gauge,
 * - Live 1-second pulse/soak countdowns (timer runs only while active) and
 *   daily runtime budget progress bar,
 * - Clickable EC, pH, and water-temperature reservoir chips with per-metric
 *   drift highlighting,
 * - Integrated safety lockout banner with inline-confirmed `Reset lockout`
 *   action and fail-safe offline leak-sensor warning,
 * - Real-time push updates via `kraut_control/subscribe_irrigation_overview`.
 */

import { html, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import {
  IRRIGATION_CARD_I18N,
  type IrrigationCardI18nKey,
} from "../../generated/i18n/irrigation_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BULLET_GAUGE_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_ICON_CIRCLE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  focusFirstAvailable,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  expiredActiveTimerKey,
  hasActiveIrrigationTimer,
  hasRelativeWateringTimestamp,
  type IrrigationCardConfig,
  zoneStatusTone,
} from "./helpers.ts";
import { type IrrigationConfirmAction, renderIrrigationZone } from "./render_zone.ts";
import { IRRIGATION_CARD_STYLES } from "./styles.ts";

const _ACTIVE_TICK_MS = 1000;
const _RELATIVE_TICK_MS = 60_000;
const _BOUNDARY_GRACE_MS = 2000;
const _BOUNDARY_COOLDOWN_MS = 60_000;

interface PendingConfirm {
  zoneId: string;
  action: IrrigationConfirmAction;
}

interface ZoneActionError {
  zoneId: string;
  message: string;
}

function _cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _optionalTrimmedString(value: unknown): string | undefined {
  const clean = _cleanText(value);
  return clean || undefined;
}

function _normalizeConfig(config: IrrigationCardConfig | null | undefined): IrrigationCardConfig {
  if (!config || typeof config !== "object") {
    return {};
  }
  return {
    ...config,
    growbox: _optionalTrimmedString(config.growbox),
    entity: _optionalTrimmedString(config.entity),
    language: _optionalTrimmedString(config.language),
  };
}

function _extractZones(
  data: IrrigationOverviewPayload | null | undefined,
): readonly IrrigationZonePayload[] {
  return Array.isArray(data?.zones) ? data.zones : [];
}

function _isZoneLocked(zone: IrrigationZonePayload): boolean {
  return Boolean(zone.is_locked) || _cleanText(zone.status).startsWith("locked_");
}

// Mirror render_zone.ts P0 fail-closed gates so stale/lagging WS booleans cannot keep or fire unsafe confirms.
function _canWaterNow(zone: IrrigationZonePayload, operatingMode: string | undefined): boolean {
  const status = _cleanText(zone.status);
  return Boolean(
    zone.can_water_now &&
      _cleanText(zone.entities?.water_now) &&
      operatingMode !== "advisor" &&
      !_isZoneLocked(zone) &&
      !zone.is_pulsing &&
      !zone.leak_detected &&
      !zone.leak_sensor_unavailable &&
      status !== "leak_sensor_unavailable" &&
      !zone.reservoir_empty &&
      !zone.actuator_unavailable &&
      !zone.actuator_excluded,
  );
}

function _canResetLockout(zone: IrrigationZonePayload): boolean {
  if (
    !_isZoneLocked(zone) ||
    !zone.can_reset_lockout ||
    !_cleanText(zone.entities?.reset_lockout)
  ) {
    return false;
  }
  const status = _cleanText(zone.status);
  if (zone.lockout_condition_active || zone.leak_detected) {
    return false;
  }
  if (status === "locked_leak" && zone.leak_sensor_unavailable) {
    return false;
  }
  if (status === "locked_empty_reservoir" && zone.reservoir_empty) {
    return false;
  }
  return true;
}

function _canExecuteZoneAction(
  zone: IrrigationZonePayload,
  action: IrrigationConfirmAction,
  operatingMode: string | undefined,
  isAdmin = true,
): boolean {
  return action === "water_now"
    ? _canWaterNow(zone, operatingMode)
    : isAdmin && _canResetLockout(zone);
}

function _resolveHeaderBadgeTone(zones: readonly IrrigationZonePayload[]): IconBadgeTone {
  let hasWarn = false;
  let hasInfo = false;
  for (const z of zones) {
    const tone = zoneStatusTone(z.severity, z.status, z.actuator_unavailable, z.actuator_excluded);
    if (tone === "error" || z.leak_detected) return "error";
    if (tone === "warn" || z.nutrient_drift || z.reservoir_empty) hasWarn = true;
    else if (tone === "active" || tone === "info") hasInfo = true;
  }
  if (hasWarn) return "warn";
  if (hasInfo) return "info";
  return "ok";
}

export class KrautControlIrrigationCard extends KrautWidgetCard<
  IrrigationCardConfig,
  IrrigationOverviewPayload
> {
  protected static override _meta = cardMeta("kraut-control-irrigation-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_BULLET_GAUGE_STYLES,
    KC_ICON_CIRCLE_STYLES,
    IRRIGATION_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _actionError: { state: true },
    _busyActions: { state: true },
    _nowMs: { state: true },
  };

  private _configGen = 0;
  private readonly _tickTimer = new IntervalController(this);
  private readonly _confirm = new ConfirmActionController<PendingConfirm>(this, {
    isEqual: (a, b) => a.zoneId === b.zoneId && a.action === b.action,
    restoreFocusOnToggle: true,
    isBusy: (pending) => this._busyActions.has(pending.zoneId),
  });

  declare private _actionError: ZoneActionError | null;
  // Map avoids Object.prototype collisions when zone_id matches keys like "constructor" or "__proto__".
  declare private _busyActions: ReadonlyMap<string, IrrigationConfirmAction>;
  declare private _nowMs: number;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_irrigation_overview",
      fallbackType: "kraut_control/irrigation_overview",
      initialConfig: {},
    });
    this._actionError = null;
    this._busyActions = new Map();
    this._nowMs = Date.now();
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): IrrigationCardConfig {
    return _normalizeConfig(rawInput as IrrigationCardConfig);
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: IrrigationOverviewPayload, receivedAtMs: number): void {
    this._nowMs = receivedAtMs;
    if (!payload.found || _extractZones(payload).length === 0) {
      this._actionError = null;
    }
    this._reconcilePendingConfirm();
    this._syncCountdownTimer();
  }

  protected override _onWatchChange(): void {
    this._nowMs = Date.now();
  }

  protected override _configResetAction(
    prevConfig: IrrigationCardConfig,
    nextConfig: IrrigationCardConfig,
  ): ConfigResetAction {
    if (nextConfig.growbox !== prevConfig.growbox || nextConfig.entity !== prevConfig.entity) {
      return "clear";
    }
    const langChanged =
      resolveCardLang(this._hass, nextConfig.language) !==
      resolveCardLang(this._hass, prevConfig.language);
    if (langChanged || !this._widget.data || this._widget.error) {
      return "refetch";
    }
    return "none";
  }

  protected override _onConfigChanged(
    prevConfig: IrrigationCardConfig,
    nextConfig: IrrigationCardConfig,
  ): void {
    const targetChanged =
      nextConfig.growbox !== prevConfig.growbox || nextConfig.entity !== prevConfig.entity;
    const langChanged =
      resolveCardLang(this._hass, nextConfig.language) !==
      resolveCardLang(this._hass, prevConfig.language);
    if (targetChanged) {
      this._resetTransientState();
    } else if (langChanged) {
      this._actionError = null;
    }
  }

  protected override _onHassChanged(
    prevHass: HomeAssistant | null | undefined,
    nextHass: HomeAssistant | null | undefined,
  ): void {
    if (!nextHass) {
      if (prevHass) {
        this._resetTransientState();
      }
      return;
    }
    if (!prevHass && this._widget.data) {
      this._nowMs = Date.now();
      this._maybeBoundaryRefresh();
      this._syncCountdownTimer();
    }
    this._reconcilePendingConfirm();
  }

  override getCardSize(): number {
    const data = this._widget.data;
    if (!data) return super.getCardSize();
    const count = _extractZones(data).length;
    return Math.max(2, Math.min(8, count * 2 + 1));
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    this._maybeBoundaryRefresh();
    this._syncCountdownTimer();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._configGen += 1;
    // Release in-flight busy state immediately on detach without closing _confirm across DOM moves.
    this._busyActions = new Map();
  }

  private _resetTransientState(): void {
    this._configGen += 1;
    this._busyActions = new Map();
    this._actionError = null;
    this._confirm.close(false);
    this._tickTimer.stop();
  }

  private _isActionCurrent(configGen: number): boolean {
    return this.isConnected && configGen === this._configGen;
  }

  protected override _lang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  private _serverNowMs(): number {
    return this._widget.serverNowMs(this._nowMs);
  }

  private _labels(): Readonly<Record<IrrigationCardI18nKey, string>> {
    return resolveCardLabels(IRRIGATION_CARD_I18N, this._lang());
  }

  private _t = (
    key: IrrigationCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(IRRIGATION_CARD_I18N, this._lang(), key, params);

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const parts: string[] = [this._lang(), this._config.growbox ?? "", this._config.entity ?? ""];
    if (!states || !data) {
      return parts.join("|");
    }
    const appendState = (rawEid: string | null | undefined): void => {
      const eid = _cleanText(rawEid);
      if (!eid) return;
      const stateVal = Object.hasOwn(states, eid) ? (states[eid]?.state ?? "") : "";
      parts.push(`${eid}=${stateVal}`);
    };
    appendState(data.operating_mode_entity_id);
    appendState(data.phase_entity_id);
    for (const zone of _extractZones(data)) {
      const e = zone.entities;
      appendState(e?.status);
      appendState(e?.soil_moisture);
      appendState(e?.daily_runtime);
      appendState(e?.lockout);
      appendState(e?.nutrient_drift);
      appendState(e?.actuator);
      appendState(e?.water_now);
      appendState(e?.reset_lockout);
      appendState(zone.ec?.entity_id);
      appendState(zone.ph?.entity_id);
      appendState(zone.water_temp?.entity_id);
    }
    return parts.join("|");
  }

  private _maybeBoundaryRefresh(): void {
    const data = this._widget.data;
    if (!data?.found) return;
    const expiredKey = expiredActiveTimerKey(
      _extractZones(data),
      this._serverNowMs(),
      _BOUNDARY_GRACE_MS,
    );
    this._widget.refreshIfBoundaryExpired(expiredKey, _BOUNDARY_COOLDOWN_MS, this._nowMs);
  }

  private readonly _onTimerTick = (): void => {
    this._nowMs = Date.now();
    this._maybeBoundaryRefresh();
    this._syncCountdownTimer();
  };

  private _syncCountdownTimer(): void {
    const data = this._widget.data;
    if (!this.isConnected || !this._widget.hass || !data?.found) {
      this._tickTimer.stop();
      return;
    }
    const zones = _extractZones(data);
    const serverNow = this._serverNowMs();
    const hasLiveActive = hasActiveIrrigationTimer(zones, serverNow);
    const expiredKey = expiredActiveTimerKey(zones, serverNow, _BOUNDARY_GRACE_MS);
    const pendingBoundaryGrace = !hasLiveActive && !expiredKey && hasActiveIrrigationTimer(zones);
    const desiredMs =
      hasLiveActive || pendingBoundaryGrace
        ? _ACTIVE_TICK_MS
        : hasRelativeWateringTimestamp(zones, serverNow, data.operating_mode)
          ? _RELATIVE_TICK_MS
          : 0;
    if (desiredMs === 0) {
      this._tickTimer.stop();
      return;
    }
    this._tickTimer.ensure(this._onTimerTick, desiredMs, {
      pauseWhenHidden: true,
      onVisible: this._onTimerTick,
    });
  }

  private _isAdmin(): boolean {
    return this._widget.hass?.user?.is_admin !== false;
  }

  private _reconcilePendingConfirm(): void {
    const data = this._widget.data;
    const isAdmin = this._isAdmin();
    this._confirm.reconcile((pending) => {
      if (!data?.found) return false;
      const zone = _extractZones(data).find((z) => z.zone_id === pending.zoneId);
      return Boolean(
        zone && _canExecuteZoneAction(zone, pending.action, data.operating_mode, isAdmin),
      );
    });
  }

  private _openMoreInfo = (entityId: string): void => {
    dispatchMoreInfo(this, entityId);
  };

  private _openConfirm = (zoneId: string, action: IrrigationConfirmAction): void => {
    if (!this.isConnected || this._busyActions.has(zoneId)) return;
    const data = this._widget.data;
    if (!data?.found) return;
    const zone = _extractZones(data).find((z) => z.zone_id === zoneId);
    if (!zone || !_canExecuteZoneAction(zone, action, data.operating_mode, this._isAdmin())) return;
    this._actionError = null;
    const escaped = escapeAttrValue(zoneId);
    this._confirm.open(
      { zoneId, action },
      {
        open: `[data-zone-id="${escaped}"] [data-confirm-cancel]`,
        returnPrimary:
          action === "water_now"
            ? `[data-water-now="${escaped}"]`
            : `[data-reset-lockout="${escaped}"]`,
        returnFallback: `[data-zone-ident="${escaped}"]`,
      },
    );
  };

  private _handleExecuteConfirmedAction = (
    zone: IrrigationZonePayload,
    action: IrrigationConfirmAction,
  ): void => {
    void this._executeConfirmedAction(zone, action);
  };

  private async _executeConfirmedAction(
    zone: IrrigationZonePayload,
    action: IrrigationConfirmAction,
  ): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    if (!this.isConnected || !hass || !data?.found) return;
    const zoneId = zone.zone_id;
    if (this._busyActions.has(zoneId)) return;
    const liveZone = _extractZones(data).find((z) => z.zone_id === zoneId);
    if (
      !liveZone ||
      !_canExecuteZoneAction(liveZone, action, data.operating_mode, this._isAdmin())
    ) {
      this._reconcilePendingConfirm();
      return;
    }
    const entityId = _cleanText(
      action === "water_now" ? liveZone.entities.water_now : liveZone.entities.reset_lockout,
    );

    const configGen = this._configGen;
    const nextBusy = new Map(this._busyActions);
    nextBusy.set(zoneId, action);
    this._busyActions = nextBusy;
    this._actionError = null;
    let succeeded = false;
    try {
      await callHaService(hass, "button", "press", { entity_id: entityId });
      if (!this._isActionCurrent(configGen)) return;
      succeeded = true;
      if (this._confirm.is({ zoneId, action })) {
        this._confirm.close(true);
      }
      const zoneLabel = _cleanText(liveZone.name) || _cleanText(liveZone.zone_id);
      showToast(
        this._t(action === "water_now" ? "water_now_started_toast" : "reset_lockout_done_toast", {
          zone: zoneLabel,
        }),
        { host: this, kind: "success" },
      );
    } catch (err) {
      if (!this._isActionCurrent(configGen)) return;
      const prefix = this._t(action === "water_now" ? "water_now_error" : "reset_lockout_error");
      this._actionError = {
        zoneId,
        message: `${prefix} ${extractHaErrorMessage(err, undefined, this._lang())}`,
      };
    } finally {
      if (this._isActionCurrent(configGen)) {
        const doneBusy = new Map(this._busyActions);
        doneBusy.delete(zoneId);
        this._busyActions = doneBusy;
      }
    }
    if (succeeded && this._isActionCurrent(configGen) && !this._widget.isSubscribed) {
      await this._widget.refresh();
    }
  }

  private _renderHeader(
    growbox: string | undefined,
    badgeTone: IconBadgeTone = "primary",
  ): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    const cleanGrowbox = _cleanText(growbox);
    return renderCardHeader({
      icon: "mdi:watering-can-outline",
      badgeTone,
      title: this._t("heading"),
      trailing: cleanGrowbox
        ? html`<div class="kc-card-header-badges"><span class="kc-badge">${cleanGrowbox}</span></div>`
        : nothing,
    });
  }

  private _renderErrorBox(message: string): TemplateResult {
    return renderCardErrorBox({
      message,
      retryLabel: this._t("retry_btn"),
      onRetry: this._widget.retry,
    });
  }

  private _renderEmptyCard(growbox: string | undefined, message: string): TemplateResult {
    return html`
      <ha-card>
        ${this._renderHeader(growbox)}
        ${renderCardEmptyState({
          icon: "mdi:watering-can-outline",
          message,
        })}
      </ha-card>
    `;
  }

  private _dismissActionError = (focusZoneId?: string): void => {
    this._actionError = null;
    const configGen = this._configGen;
    const guard = (): boolean => configGen === this._configGen;
    if (!focusZoneId) {
      focusFirstAvailable(
        this,
        ["[data-confirm-cancel]", "[data-water-now]", "[data-reset-lockout]", "[data-zone-ident]"],
        guard,
      );
      return;
    }
    const escaped = escapeAttrValue(focusZoneId);
    focusFirstAvailable(
      this,
      [
        `[data-zone-id="${escaped}"] [data-confirm-cancel]`,
        `[data-water-now="${escaped}"]`,
        `[data-reset-lockout="${escaped}"]`,
        `[data-zone-ident="${escaped}"]`,
      ],
      guard,
    );
  };

  private _renderCardAlerts(data: IrrigationOverviewPayload): TemplateResult | typeof nothing {
    const zones = _extractZones(data);
    const refreshError = this._widget.error;
    const hasLeakOffline =
      this._config.suppress_redundant_alerts !== true &&
      zones.some(
        (z) =>
          !_isZoneLocked(z) &&
          (Boolean(z.leak_sensor_unavailable) ||
            _cleanText(z.status) === "leak_sensor_unavailable"),
      );
    const isAdvisor = data.operating_mode === "advisor";
    if (!refreshError && !hasLeakOffline && !isAdvisor) return nothing;
    return html`
      <div class="irr-card-alerts">
        ${refreshError ? this._renderErrorBox(refreshError) : nothing}
        ${
          hasLeakOffline
            ? html`
              <div class="kc-alert is-warn irr-banner" role="alert" data-leak-offline="true">
                <span class="kc-alert-body irr-banner-body">
                  <ha-icon icon="mdi:water-alert-outline" aria-hidden="true"></ha-icon>
                  <span>${this._t("leak_unavailable_banner")}</span>
                </span>
              </div>
            `
            : nothing
        }
        ${
          isAdvisor
            ? html`
              <div class="irr-advisor-note" role="status" data-advisor-banner="true">
                <ha-icon icon="mdi:eye-outline" aria-hidden="true"></ha-icon>
                <span>${this._t("advisor_banner")}</span>
              </div>
            `
            : nothing
        }
      </div>
    `;
  }

  override render(): TemplateResult {
    const data = this._widget.data;
    if (!this._widget.hass) {
      return this._renderEmptyCard(this._config.growbox, this._t("waiting"));
    }

    if (this._widget.loading && !data) {
      return html`
        <ha-card role="status" aria-busy="true" aria-label=${this._t("loading")}>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-skeleton" aria-hidden="true">
            <div class="kc-skel-row">
              <span class="kc-skel-box" style="width:48%;height:20px"></span>
              <span class="kc-skel-box" style="width:96px;height:34px;border-radius:999px"></span>
            </div>
            <span class="kc-skel-box" style="width:100%;height:10px;border-radius:999px"></span>
            <div class="kc-skel-row">
              <span class="kc-skel-box" style="width:42%;height:14px"></span>
              <span class="kc-skel-box" style="width:32%;height:14px"></span>
            </div>
          </div>
        </ha-card>
      `;
    }

    if (this._widget.error && !data?.found) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox, "error")}
          ${this._renderErrorBox(this._widget.error)}
        </ha-card>
      `;
    }

    if (!data) {
      return this._renderEmptyCard(this._config.growbox, this._t("waiting"));
    }

    if (!data.found) {
      return this._renderEmptyCard(
        this._config.growbox,
        _cleanText(data.empty_message) || this._t("empty_growbox"),
      );
    }

    const zones = _extractZones(data);
    if (zones.length === 0) {
      return html`
        <ha-card>
          ${this._renderHeader(data.growbox)}
          ${
            this._widget.error
              ? html`<div class="irr-card-alerts">${this._renderErrorBox(this._widget.error)}</div>`
              : nothing
          }
          ${renderCardEmptyState({
            icon: "mdi:watering-can-outline",
            message: this._t("empty_zones"),
          })}
        </ha-card>
      `;
    }

    const actionError = this._actionError;
    const orphanError =
      actionError && !zones.some((z) => z.zone_id === actionError.zoneId)
        ? actionError.message
        : null;
    const lang = this._lang();
    const labels = this._labels();
    const serverNowMs = this._serverNowMs();

    const headerBadgeTone = _resolveHeaderBadgeTone(zones);

    return html`
      <ha-card @keydown=${this._confirm.handleKeydown}>
        ${this._renderHeader(data.growbox, headerBadgeTone)}
        ${this._renderCardAlerts(data)}
        ${
          orphanError
            ? renderDismissibleAlert({
                message: orphanError,
                dismissLabel: this._t("dismiss_btn"),
                onDismiss: () => this._dismissActionError(),
                extraClass: "irr-orphan-error",
                dataActionError: true,
              })
            : nothing
        }
        <div class="irr-zones">
          ${zones.map((z) =>
            renderIrrigationZone(z.entities ? z : { ...z, entities: {} }, {
              data,
              lang,
              labels,
              serverNowMs,
              isAdmin: this._isAdmin(),
              busyAction: this._busyActions.get(z.zone_id),
              isConfirmingWater: this._confirm.is({ zoneId: z.zone_id, action: "water_now" }),
              isConfirmingReset: this._confirm.is({ zoneId: z.zone_id, action: "reset_lockout" }),
              zoneActionError: actionError?.zoneId === z.zone_id ? actionError.message : null,
              t: this._t,
              onOpenMoreInfo: this._openMoreInfo,
              onOpenConfirm: this._openConfirm,
              onCancelConfirm: this._confirm.cancel,
              onExecuteConfirm: this._handleExecuteConfirmedAction,
              onDismissError: this._dismissActionError,
            }),
          )}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-irrigation-card", KrautControlIrrigationCard);
registerCustomCard(cardMeta("kraut-control-irrigation-card").card);
