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

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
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
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  focusFirstAvailable,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  activeZoneDeadlineIso,
  computeVwcGauge,
  dailyBudgetTone,
  effectivePulseSeconds,
  expiredActiveTimerKey,
  formatDecimal,
  formatIntervalRemaining,
  formatLockoutReason,
  formatRelativePast,
  formatRemainingCountdown,
  formatSecondsShort,
  hasActiveIrrigationTimer,
  hasRelativeWateringTimestamp,
  type IrrigationCardConfig,
  nextIntervalTargetIso,
  type VwcGaugeGeometry,
  waterNowDisabledReason,
  type ZoneTone,
  zoneStatusIcon,
  zoneStatusTone,
} from "./helpers.ts";
import { type IrrigationConfirmAction, renderIrrigationZone } from "./render_zone.ts";
import { IRRIGATION_CARD_STYLES } from "./styles.ts";

export type { IrrigationCardConfig, VwcGaugeGeometry, ZoneTone };
export {
  activeZoneDeadlineIso,
  computeVwcGauge,
  dailyBudgetTone,
  effectivePulseSeconds,
  expiredActiveTimerKey,
  formatDecimal,
  formatIntervalRemaining,
  formatLockoutReason,
  formatRelativePast,
  formatRemainingCountdown,
  formatSecondsShort,
  hasActiveIrrigationTimer,
  hasRelativeWateringTimestamp,
  nextIntervalTargetIso,
  waterNowDisabledReason,
  zoneStatusIcon,
  zoneStatusTone,
};

interface PendingConfirm {
  zoneId: string;
  action: IrrigationConfirmAction;
}

interface ZoneActionError {
  zoneId: string;
  message: string;
}

export class KrautControlIrrigationCard extends LitElement {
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

  static getStubConfig(): IrrigationCardConfig {
    return cardMeta("kraut-control-irrigation-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-irrigation-card");
  }

  private _configGen = 0;
  private readonly _tickTimer = new IntervalController(this);
  private readonly _confirm = new ConfirmActionController<PendingConfirm>(this, {
    isEqual: (a, b) => a.zoneId === b.zoneId && a.action === b.action,
    restoreFocusOnToggle: true,
    requireConnected: false,
    isBusy: (pending) => this._busyActions[pending.zoneId] === pending.action,
  });
  private readonly _widget: WidgetDataController<IrrigationOverviewPayload>;

  declare private _config: IrrigationCardConfig;
  declare private _actionError: ZoneActionError | null;
  declare private _busyActions: Readonly<Record<string, IrrigationConfirmAction>>;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._actionError = null;
    this._busyActions = {};
    this._nowMs = Date.now();
    this._widget = new WidgetDataController<IrrigationOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_irrigation_overview",
      fallbackType: "kraut_control/irrigation_overview",
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (_payload, receivedAtMs) => {
        this._nowMs = receivedAtMs;
        this._reconcilePendingConfirm();
        this._syncCountdownTimer();
      },
      onWatchChange: () => {
        this._nowMs = Date.now();
      },
    });
  }

  setConfig(config: IrrigationCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevLang = this._lang();
    this._config = { ...(config || {}) };
    const targetChanged =
      this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity;
    const langChanged = this._lang() !== prevLang;
    if (targetChanged) {
      this._configGen += 1;
      this._busyActions = {};
      this._actionError = null;
      this._confirm.close(false);
      this._tickTimer.stop();
    } else if (langChanged) {
      this._actionError = null;
    }
    const needsResync =
      targetChanged || langChanged || !this._widget.data || Boolean(this._widget.error);
    this._widget.resetForConfig(targetChanged, false, { resync: needsResync });
  }

  set hass(hass: HomeAssistant | undefined) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    const count = this._widget.data?.zones?.length ?? 1;
    return Math.max(2, Math.min(8, count * 2 + 1));
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-irrigation-card").gridOptions };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    this._maybeBoundaryRefresh();
    this._syncCountdownTimer();
  }

  private _lang(): string {
    return resolveCardLang(this._widget.hass, this._config.language);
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

  private _wsParams(): Record<string, unknown> {
    return buildStandardWsParams(this._lang(), this._config);
  }

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const parts: string[] = [this._lang(), this._config.growbox || "", this._config.entity || ""];
    if (states && data) {
      for (const topEid of [data.operating_mode_entity_id, data.phase_entity_id]) {
        if (topEid) {
          parts.push(`${topEid}=${states[topEid]?.state ?? ""}`);
        }
      }
      for (const zone of data.zones ?? []) {
        const e = zone.entities;
        for (const eid of [
          e.status,
          e.soil_moisture,
          e.daily_runtime,
          e.lockout,
          e.nutrient_drift,
          e.actuator,
          e.water_now,
          e.reset_lockout,
          zone.ec?.entity_id,
          zone.ph?.entity_id,
          zone.water_temp?.entity_id,
        ]) {
          if (eid) {
            parts.push(`${eid}=${states[eid]?.state ?? ""}`);
          }
        }
      }
    }
    return parts.join("|");
  }

  private _maybeBoundaryRefresh(): void {
    const data = this._widget.data;
    if (!data) return;
    const expiredKey = expiredActiveTimerKey(data.zones ?? [], this._serverNowMs(), 2000);
    this._widget.refreshIfBoundaryExpired(expiredKey, 60_000, this._nowMs);
  }

  private _syncCountdownTimer(): void {
    if (!this.isConnected) {
      this._tickTimer.stop();
      return;
    }
    const data = this._widget.data;
    const zones = data?.zones ?? [];
    const serverNow = this._serverNowMs();
    const hasLiveActive = hasActiveIrrigationTimer(zones, serverNow);
    const expiredKey = expiredActiveTimerKey(zones, serverNow, 2000);
    const pendingBoundaryGrace = !hasLiveActive && !expiredKey && hasActiveIrrigationTimer(zones);
    const desiredMs =
      hasLiveActive || pendingBoundaryGrace
        ? 1000
        : hasRelativeWateringTimestamp(zones, serverNow, data?.operating_mode)
          ? 60_000
          : 0;
    if (desiredMs === 0) {
      this._tickTimer.stop();
      return;
    }
    const tick = (): void => {
      this._nowMs = Date.now();
      this._maybeBoundaryRefresh();
      this._syncCountdownTimer();
    };
    this._tickTimer.ensure(tick, desiredMs, {
      pauseWhenHidden: true,
      onVisible: tick,
    });
  }

  private _reconcilePendingConfirm(): void {
    this._confirm.reconcile((pending) => {
      const zone = this._widget.data?.zones?.find((z) => z.zone_id === pending.zoneId);
      if (!zone) return false;
      if (pending.action === "water_now") return zone.can_water_now;
      return zone.can_reset_lockout;
    });
  }

  private _openMoreInfo = (entityId: string): void => {
    dispatchMoreInfo(this, entityId);
  };

  private _openConfirm = (zoneId: string, action: IrrigationConfirmAction): void => {
    this._actionError = null;
    const escaped = escapeAttrValue(zoneId);
    this._confirm.open(
      { zoneId, action },
      {
        open: "[data-confirm-cancel]",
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
    if (!hass) return;
    const entityId = action === "water_now" ? zone.entities.water_now : zone.entities.reset_lockout;
    if (!entityId) return;

    const configGen = this._configGen;
    this._busyActions = { ...this._busyActions, [zone.zone_id]: action };
    this._actionError = null;
    let succeeded = false;
    try {
      await callHaService(hass, "button", "press", { entity_id: entityId });
      if (configGen !== this._configGen) return;
      succeeded = true;
      if (this._confirm.is({ zoneId: zone.zone_id, action })) {
        this._confirm.close(true);
      }
      if (this.isConnected) {
        showToast(
          this._t(action === "water_now" ? "water_now_started_toast" : "reset_lockout_done_toast", {
            zone: zone.name,
          }),
          { host: this, kind: "success" },
        );
      }
    } catch (err) {
      if (configGen !== this._configGen) return;
      const prefix = this._t(action === "water_now" ? "water_now_error" : "reset_lockout_error");
      this._actionError = {
        zoneId: zone.zone_id,
        message: `${prefix} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      if (configGen === this._configGen && this._busyActions[zone.zone_id] === action) {
        const nextBusy = { ...this._busyActions };
        delete nextBusy[zone.zone_id];
        this._busyActions = nextBusy;
      }
    }
    if (configGen === this._configGen && succeeded && !this._widget.isSubscribed) {
      await this._widget.refresh();
    }
  }

  private _renderHeader(growbox: string | undefined): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    return renderCardHeader({
      icon: "mdi:watering-can-outline",
      title: this._t("heading"),
      growboxBadge: growbox,
    });
  }

  private _dismissActionError = (focusZoneId?: string): void => {
    this._actionError = null;
    if (!focusZoneId) return;
    const escaped = escapeAttrValue(focusZoneId);
    focusFirstAvailable(this, [
      `[data-zone-id="${escaped}"] [data-confirm-cancel]`,
      `[data-water-now="${escaped}"]`,
      `[data-reset-lockout="${escaped}"]`,
      `[data-zone-ident="${escaped}"]`,
    ]);
  };

  private _renderCardAlerts(data: IrrigationOverviewPayload): TemplateResult | typeof nothing {
    const zones = data.zones ?? [];
    const hasLeakOffline = zones.some((z) => !z.is_locked && z.leak_sensor_unavailable);
    const isAdvisor = data.operating_mode === "advisor";
    if (!hasLeakOffline && !isAdvisor) return nothing;
    return html`
      <div class="irr-card-alerts">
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
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:watering-can-outline",
            message: this._t("waiting"),
          })}
        </ha-card>
      `;
    }

    if (this._widget.loading && !data) {
      return html`
        <ha-card aria-busy="true" aria-label=${this._t("loading")}>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-skeleton">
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

    if (this._widget.error && !data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardErrorBox({
            message: this._widget.error,
            retryLabel: this._t("retry_btn"),
            onRetry: this._widget.retry,
          })}
        </ha-card>
      `;
    }

    if (!data?.found) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:watering-can-outline",
            message: data?.empty_message || this._t("empty_growbox"),
          })}
        </ha-card>
      `;
    }

    if (!data.zones || data.zones.length === 0) {
      return html`
        <ha-card>
          ${this._renderHeader(data.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:watering-can-outline",
            message: this._t("empty_zones"),
          })}
        </ha-card>
      `;
    }

    const orphanError =
      this._actionError && !data.zones.some((z) => z.zone_id === this._actionError?.zoneId)
        ? this._actionError.message
        : null;
    const lang = this._lang();
    const labels = this._labels();
    const serverNowMs = this._serverNowMs();

    return html`
      <ha-card @keydown=${this._confirm.handleKeydown}>
        ${this._renderHeader(data.growbox)}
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
          ${data.zones.map((z) =>
            renderIrrigationZone(z, {
              data,
              lang,
              labels,
              serverNowMs,
              busyAction: this._busyActions[z.zone_id],
              isConfirmingWater: this._confirm.is({ zoneId: z.zone_id, action: "water_now" }),
              isConfirmingReset: this._confirm.is({ zoneId: z.zone_id, action: "reset_lockout" }),
              zoneActionError:
                this._actionError?.zoneId === z.zone_id ? this._actionError.message : null,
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
