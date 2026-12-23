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
import { formatCompactDecimal, formatDashSep, formatPercent } from "../../shared/format.ts";
import {
  KC_ALERT_STYLES,
  KC_BULLET_GAUGE_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  IrrigationMetricReading,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  renderCardEmptyState,
  renderCardErrorBox,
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

type ConfirmAction = "water_now" | "reset_lockout";

interface PendingConfirm {
  zoneId: string;
  action: ConfirmAction;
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
  private _lastBoundaryRefreshKey = "";
  private _lastBoundaryRefreshAtMs = 0;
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
  declare private _busyActions: Readonly<Record<string, ConfirmAction>>;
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
      this._lastBoundaryRefreshKey = "";
      this._lastBoundaryRefreshAtMs = 0;
      this._busyActions = {};
      this._actionError = null;
      this._confirm.close(false);
      this._stopCountdownTimer();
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

  private readonly _onVisibilityChange = (): void => {
    if (typeof document !== "undefined" && !document.hidden && this.isConnected) {
      this._nowMs = Date.now();
      this._maybeBoundaryRefresh();
      this._syncCountdownTimer();
    }
  };

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this._onVisibilityChange);
    }
    this._maybeBoundaryRefresh();
    this._syncCountdownTimer();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._onVisibilityChange);
    }
    this._stopCountdownTimer();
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

  private _t(
    key: IrrigationCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return tCard(IRRIGATION_CARD_I18N, this._lang(), key, params);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._lang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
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
    if (!data || this._nowMs < this._widget.retryAfterMs) return;
    const expiredKey = expiredActiveTimerKey(data.zones ?? [], this._serverNowMs(), 2000);
    if (!expiredKey) return;
    const sameKeyCooldown =
      expiredKey === this._lastBoundaryRefreshKey &&
      this._nowMs - this._lastBoundaryRefreshAtMs < 60_000;
    if (sameKeyCooldown) return;
    this._lastBoundaryRefreshKey = expiredKey;
    this._lastBoundaryRefreshAtMs = this._nowMs;
    void this._widget.refresh();
  }

  private _syncCountdownTimer(): void {
    if (!this.isConnected) {
      this._stopCountdownTimer();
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
      this._stopCountdownTimer();
      return;
    }
    this._tickTimer.ensure(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      this._nowMs = Date.now();
      this._maybeBoundaryRefresh();
      this._syncCountdownTimer();
    }, desiredMs);
  }

  private _stopCountdownTimer(): void {
    this._tickTimer.stop();
  }

  private _reconcilePendingConfirm(): void {
    this._confirm.reconcile((pending) => {
      const zone = this._widget.data?.zones?.find((z) => z.zone_id === pending.zoneId);
      if (!zone) return false;
      if (pending.action === "water_now") return zone.can_water_now;
      return zone.can_reset_lockout;
    });
  }

  private _openConfirm(zoneId: string, action: ConfirmAction): void {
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
  }

  private async _executeConfirmedAction(
    zone: IrrigationZonePayload,
    action: ConfirmAction,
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
    return html`
      <div class="kc-card-header">
        <span class="kc-card-title">
          <ha-icon icon="mdi:watering-can-outline" aria-hidden="true"></ha-icon>
          <span>${this._t("heading")}</span>
        </span>
        ${
          growbox
            ? html`<div class="kc-card-header-badges"><span class="kc-badge">${growbox}</span></div>`
            : nothing
        }
      </div>
    `;
  }

  private _renderVwcGauge(zone: IrrigationZonePayload): TemplateResult | typeof nothing {
    if (!zone.has_vwc_sensor) return nothing;
    const lang = this._lang();
    const gauge = computeVwcGauge(zone.vwc_pct, zone.target_vwc_band, zone.vwc_unavailable);
    if (!gauge) return nothing;

    const liveText =
      zone.vwc_unavailable || zone.vwc_pct === null ? "—" : formatPercent(zone.vwc_pct, 1, lang);
    const lowStr = formatCompactDecimal(gauge.targetLow, 1, lang);
    const highStr = formatCompactDecimal(gauge.targetHigh, 1, lang);
    const isCustomBand = Boolean(zone.custom_vwc_override);
    const targetText = this._t(isCustomBand ? "vwc_target_custom" : "vwc_target", {
      low: lowStr,
      high: highStr,
    });

    const pillMeta: Record<
      "in_band" | "dry" | "wet" | "unavailable",
      { label: string; icon: string }
    > = {
      in_band: { label: this._t("vwc_in_band"), icon: "mdi:check-circle" },
      dry: { label: this._t("vwc_dry"), icon: "mdi:arrow-down-bold-circle" },
      wet: { label: this._t("vwc_wet"), icon: "mdi:arrow-up-bold-circle" },
      unavailable: { label: this._t("vwc_unavailable"), icon: "mdi:minus-circle-outline" },
    };
    const pillKey = gauge.status === "none" ? "unavailable" : gauge.status;
    const pill = pillMeta[pillKey];
    const ariaLabel = this._t("aria_vwc_gauge", {
      zone: zone.name,
      value: liveText,
      status: pill.label,
      low: lowStr,
      high: highStr,
    });
    const soilEid = zone.entities.soil_moisture || "";
    const tooltipKey =
      zone.mode === "interval"
        ? isCustomBand
          ? "vwc_tooltip_interval_custom"
          : "vwc_tooltip_interval"
        : isCustomBand
          ? "vwc_tooltip_custom"
          : "vwc_tooltip";
    const vwcTooltip = this._t(tooltipKey, {
      low: lowStr,
      high: highStr,
    });
    const isUnavail = pillKey === "unavailable";
    const vwcBtnVisible = `${this._t("vwc_label")} ${liveText}`;
    const vwcBtnAria = soilEid
      ? `${vwcBtnVisible} (${zone.name})${formatDashSep(this._lang())}${this._t("open_details")}`
      : `${vwcBtnVisible} (${zone.name})`;
    const trackContent = html`
      <span class="kc-gauge-track irr-gauge-track">
        ${
          gauge.lowPct > 0
            ? html`<span class="irr-gauge-zone is-dry" style="left:0%;width:${gauge.lowPct.toFixed(2)}%"></span>`
            : nothing
        }
        <span
          class="kc-gauge-band irr-gauge-zone is-target"
          style="left:${gauge.lowPct.toFixed(2)}%;width:${gauge.widthPct.toFixed(2)}%"
        ></span>
        ${
          gauge.highPct < 100
            ? html`<span class="irr-gauge-zone is-wet" style="left:${gauge.highPct.toFixed(2)}%;width:${(100 - gauge.highPct).toFixed(2)}%"></span>`
            : nothing
        }
      </span>
      ${
        gauge.needlePct !== null
          ? html`<span class="kc-gauge-needle irr-gauge-needle is-${pillKey}" style="left:clamp(6px, ${gauge.needlePct.toFixed(2)}%, calc(100% - 6px))"></span>`
          : nothing
      }
    `;

    return html`
      <div class="irr-vwc-block" data-vwc-zone=${zone.zone_id}>
        <div class="irr-vwc-head">
          <div class="irr-vwc-left">
            <button
              type="button"
              class="irr-vwc-btn"
              ?disabled=${!soilEid}
              title=${soilEid ? this._t("open_details") : nothing}
              aria-label=${vwcBtnAria}
              @click=${() => soilEid && dispatchMoreInfo(this, soilEid)}
            >
              <span class="irr-vwc-lbl">${this._t("vwc_label")}</span>
              <span class="irr-vwc-val kc-tabular">${liveText}</span>
              ${
                soilEid
                  ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                  : nothing
              }
            </button>
            <span class="kc-chip is-compact irr-vwc-pill is-${pillKey}">
              <ha-icon icon=${pill.icon} aria-hidden="true"></ha-icon>
              <span>${pill.label}</span>
            </span>
          </div>
          <span class="irr-vwc-target-wrap">
            <span class="irr-vwc-target kc-tabular">${targetText}</span>
            <kc-tooltip
              .label=${this._t("vwc_tooltip_label")}
              .text=${vwcTooltip}
            ></kc-tooltip>
          </span>
        </div>

        ${
          soilEid
            ? html`
              <button
                type="button"
                class="irr-gauge ${isUnavail ? "is-unavailable" : ""}"
                aria-label="${ariaLabel}${formatDashSep(this._lang())}${this._t("open_details")}"
                title=${this._t("open_details")}
                @click=${() => dispatchMoreInfo(this, soilEid)}
              >
                ${trackContent}
              </button>
            `
            : html`
              <div
                class="irr-gauge ${isUnavail ? "is-unavailable" : ""}"
                role="img"
                aria-label=${ariaLabel}
              >
                ${trackContent}
              </div>
            `
        }
      </div>
    `;
  }

  private _renderChip(
    kind: "ec" | "ph" | "water_temp",
    reading: IrrigationMetricReading | null | undefined,
    zoneName: string,
  ): TemplateResult | typeof nothing {
    if (!reading) return nothing;
    const lang = this._lang();
    const meta =
      kind === "ec"
        ? { label: this._t("chip_ec"), icon: "mdi:flash-outline", decimals: 2 }
        : kind === "ph"
          ? { label: this._t("chip_ph"), icon: "mdi:flask-outline", decimals: 2 }
          : { label: this._t("chip_water_temp"), icon: "mdi:thermometer-water", decimals: 1 };

    const isDrift = reading.status === "low" || reading.status === "high";
    const isUnavail = reading.status === "unavailable" || reading.value === null;
    const unitSuffix = reading.unit ? ` ${reading.unit}` : "";
    const valStr = isUnavail
      ? "—"
      : `${formatDecimal(reading.value as number, meta.decimals, lang)}${unitSuffix}`;

    const minStr = formatDecimal(reading.min, meta.decimals, lang);
    const maxStr = formatDecimal(reading.max, meta.decimals, lang);
    const rangeHint = this._t("chip_range_hint", {
      min: minStr,
      max: maxStr,
      unit: unitSuffix,
    });
    const driftLabel =
      reading.status === "low"
        ? ` · ${this._t("drift_low")}`
        : reading.status === "high"
          ? ` · ${this._t("drift_high")}`
          : isUnavail
            ? ` · ${this._t("chip_unavailable")}`
            : "";
    const arrow = reading.status === "low" ? "↓" : reading.status === "high" ? "↑" : "";
    const chipEid = reading.entity_id || "";

    return html`
      <button
        type="button"
        class="kc-chip irr-chip ${isDrift ? "is-drift" : ""} ${isUnavail ? "is-unavailable" : ""}"
        data-chip=${kind}
        ?disabled=${!chipEid}
        title="${rangeHint}${driftLabel}"
        aria-label="${meta.label} ${valStr} (${zoneName}, ${rangeHint}${driftLabel})"
        @click=${() => chipEid && dispatchMoreInfo(this, chipEid)}
      >
        <ha-icon icon=${isDrift ? "mdi:alert-outline" : meta.icon} aria-hidden="true"></ha-icon>
        <span class="irr-chip-lbl">${meta.label}</span>
        <span class="irr-chip-val kc-tabular">${valStr}</span>
        ${arrow ? html`<span class="irr-chip-arrow" aria-hidden="true">${arrow}</span>` : nothing}
        ${
          isDrift
            ? html`<span class="irr-chip-range kc-tabular">(${minStr}–${maxStr})</span>`
            : nothing
        }
        ${
          chipEid
            ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
            : nothing
        }
      </button>
    `;
  }

  private _dismissActionError(focusZoneId?: string): void {
    this._actionError = null;
    if (!focusZoneId) return;
    const escaped = escapeAttrValue(focusZoneId);
    void this.updateComplete.then(() => {
      if (!this.isConnected) return;
      const root = this.shadowRoot;
      if (!root) return;
      const candidates = [
        `[data-zone-id="${escaped}"] [data-confirm-cancel]`,
        `[data-water-now="${escaped}"]`,
        `[data-reset-lockout="${escaped}"]`,
        `[data-zone-ident="${escaped}"]`,
      ];
      for (const sel of candidates) {
        const btn = root.querySelector<HTMLButtonElement>(sel);
        if (btn && !btn.disabled) {
          btn.focus();
          return;
        }
      }
    });
  }

  private _renderActionErrorAlert(
    message: string,
    extraClass = "",
    focusZoneId?: string,
  ): TemplateResult {
    return html`
      <div class="kc-alert is-error ${extraClass}" role="alert" data-action-error>
        <span>${message}</span>
        <button
          type="button"
          class="kc-alert-dismiss"
          aria-label=${this._t("dismiss_btn")}
          @click=${() => this._dismissActionError(focusZoneId)}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>
    `;
  }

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

  private _renderZone(zone: IrrigationZonePayload): TemplateResult {
    const lang = this._lang();
    const labels = this._labels();
    const serverNow = this._serverNowMs();
    const data = this._widget.data;
    const operatingMode = data?.operating_mode;
    const actuatorUnavailable = Boolean(zone.actuator_unavailable);
    const actuatorExcluded = Boolean(zone.actuator_excluded);
    const tone = zoneStatusTone(zone.severity, zone.status, actuatorUnavailable, actuatorExcluded);
    const icon = zoneStatusIcon(zone.status, actuatorUnavailable, actuatorExcluded);
    const zoneBusyAction = this._busyActions[zone.zone_id];
    const busy = Boolean(zoneBusyAction);
    const busyWater = zoneBusyAction === "water_now";
    const busyReset = zoneBusyAction === "reset_lockout";
    const isConfirmingWater = this._confirm.is({ zoneId: zone.zone_id, action: "water_now" });
    const isConfirmingReset = this._confirm.is({ zoneId: zone.zone_id, action: "reset_lockout" });

    const statusEid = zone.entities.status || "";
    const dailyEid = zone.entities.daily_runtime || "";
    const actuatorEid = zone.entities.actuator || "";
    const disabledReason = waterNowDisabledReason(zone, operatingMode, labels);

    const activeDeadline = activeZoneDeadlineIso(zone);
    const countdown = formatRemainingCountdown(activeDeadline, serverNow, lang);
    const lastAgo = formatRelativePast(zone.last_watered_iso, serverNow, labels);
    const nextIntervalIso = nextIntervalTargetIso(zone, operatingMode);
    const nextIntervalRemaining = nextIntervalIso
      ? formatIntervalRemaining(nextIntervalIso, serverNow, lang)
      : null;

    const usedStr = formatSecondsShort(zone.daily_runtime_s, lang);
    const maxStr = formatSecondsShort(zone.daily_max_s, lang);
    const budgetPct = Math.max(0, Math.min(100, zone.daily_budget_pct));
    const budgetTone = dailyBudgetTone(zone.daily_budget_pct, zone.daily_max_s);
    const budgetVisible = `${this._t("daily_budget_label")}: ${usedStr} / ${maxStr}`;
    const budgetAria = dailyEid
      ? `${budgetVisible} (${zone.name})${formatDashSep(this._lang())}${this._t("open_details")}`
      : `${budgetVisible} (${zone.name})`;
    const budgetTip = this._t("daily_budget_tooltip", {
      used: Math.round(zone.daily_runtime_s),
      max: Math.round(zone.daily_max_s),
    });

    const lastWateredText = !lastAgo
      ? this._t("last_watered_never")
      : lastAgo === labels.ago_just_now
        ? this._t("last_watered_just_now")
        : this._t("last_watered", { ago: lastAgo });

    const rawEffective = effectivePulseSeconds(zone);
    const configuredSec = Math.round(zone.pulse_seconds);
    const effectiveSec = rawEffective > 0 ? Math.max(1, Math.round(rawEffective)) : configuredSec;
    const isCapped = rawEffective > 0 && effectiveSec < configuredSec;
    const standbyContext =
      data?.phase === "drying" || data?.phase === "curing"
        ? data.phase_label || data.phase
        : operatingMode === "standby"
          ? this._t("status_standby")
          : null;
    const waterConfirmText = standbyContext
      ? this._t("water_now_confirm_standby", {
          context: standbyContext,
          seconds: effectiveSec,
          zone: zone.name,
        })
      : zone.pulse_cap_reason === "watchdog"
        ? this._t("water_now_confirm_watchdog", {
            seconds: effectiveSec,
            zone: zone.name,
          })
        : isCapped
          ? this._t("water_now_confirm_capped", {
              seconds: effectiveSec,
              zone: zone.name,
            })
          : this._t("water_now_confirm", {
              seconds: effectiveSec,
              zone: zone.name,
            });
    const resetConfirmText = this._t("reset_lockout_confirm", { zone: zone.name });

    const isRunningClickable = zone.is_pulsing && Boolean(actuatorEid);
    const waterBtnLabel = zone.is_pulsing
      ? countdown
        ? this._t("water_now_running_time", { time: countdown })
        : this._t("water_now_running")
      : this._t("water_now_btn");
    const waterBtnDisabled = zone.is_pulsing ? !actuatorEid : !zone.can_water_now || busy;
    const waterBtnTitle = zone.is_pulsing
      ? actuatorEid
        ? this._t("open_actuator_details")
        : this._t("water_now_running")
      : disabledReason || this._t("water_now_btn");
    // Preserve WCAG 2.5.3 Label-in-Name while scoping multi-zone actions by zone name.
    const dashSep = formatDashSep(this._lang());
    const waterBtnAriaLabel = zone.is_pulsing
      ? actuatorEid
        ? `${waterBtnLabel} (${zone.name})${dashSep}${this._t("open_actuator_details")}`
        : `${waterBtnLabel} (${zone.name})`
      : !zone.can_water_now && disabledReason
        ? `${waterBtnLabel} (${zone.name})${dashSep}${disabledReason}`
        : `${waterBtnLabel}${dashSep}${zone.name}`;

    const hasActuatorBanner = !zone.is_locked && (actuatorUnavailable || actuatorExcluded);
    const showDisabledHint = Boolean(
      !zone.can_water_now &&
        !zone.is_pulsing &&
        !zone.is_locked &&
        !zone.leak_sensor_unavailable &&
        !hasActuatorBanner &&
        operatingMode !== "advisor" &&
        disabledReason,
    );

    const metaStatusLabel = zone.is_locked
      ? this._t("status_locked_short")
      : zone.status === "leak_sensor_unavailable"
        ? this._t("status_paused_short")
        : zone.status_label;
    const lockoutReasonText = formatLockoutReason(zone.lockout_reason || zone.status_label, lang);
    const lockoutActiveHint = zone.lockout_condition_active
      ? zone.status === "locked_empty_reservoir"
        ? this._t("lockout_condition_reservoir_active")
        : this._t("lockout_condition_leak_active")
      : null;
    const zoneActionError =
      this._actionError?.zoneId === zone.zone_id ? this._actionError.message : null;
    // Engine counts completed pulses in cycle: active automatic pulse is pulses_in_cycle + 1.
    const cyclePulseNum =
      zone.status === "pulsing"
        ? zone.pulses_in_cycle + 1
        : zone.status === "soaking" && zone.pulses_in_cycle > 0
          ? zone.pulses_in_cycle
          : 0;
    const waterConfirmTextId = `irr-confirm-water-text-${zone.zone_id}`;
    const resetConfirmTextId = `irr-confirm-reset-text-${zone.zone_id}`;

    return html`
      <div class="irr-zone" data-zone-id=${zone.zone_id}>
        <div class="irr-zone-head ${zone.is_pulsing ? "is-pulsing" : ""}">
          <button
            type="button"
            class="irr-zone-ident"
            data-zone-ident=${zone.zone_id}
            ?disabled=${!statusEid}
            title=${statusEid ? `${zone.name}${formatDashSep(this._lang())}${this._t("open_details")}` : zone.name}
            @click=${() => statusEid && dispatchMoreInfo(this, statusEid)}
          >
            <span class="irr-status-badge is-${tone}" aria-hidden="true">
              <ha-icon icon=${icon}></ha-icon>
            </span>
            <span class="irr-zone-titles">
              <span class="irr-zone-name-row">
                <span class="irr-zone-name">${zone.name}</span>
                ${
                  statusEid
                    ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                    : nothing
                }
              </span>
              <span class="irr-zone-sub">${zone.substrate_label} · ${zone.mode_label}</span>
            </span>
          </button>

          <button
            type="button"
            class="kc-btn-tonal irr-water-btn ${zone.is_pulsing ? "is-running" : ""}"
            data-water-now=${zone.zone_id}
            ?disabled=${waterBtnDisabled}
            title=${waterBtnTitle}
            aria-label=${waterBtnAriaLabel}
            aria-expanded=${zone.is_pulsing ? nothing : isConfirmingWater ? "true" : "false"}
            @click=${() =>
              zone.is_pulsing
                ? actuatorEid && dispatchMoreInfo(this, actuatorEid)
                : this._openConfirm(zone.zone_id, "water_now")}
          >
            <ha-icon
              icon=${zone.is_pulsing ? "mdi:water" : "mdi:water-plus-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span class="kc-tabular">${waterBtnLabel}</span>
            ${
              isRunningClickable
                ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                : nothing
            }
          </button>
        </div>

        ${
          isConfirmingWater
            ? html`
              <div
                class="kc-confirm-bar irr-confirm-bar"
                role="region"
                aria-labelledby=${waterConfirmTextId}
                data-confirm-water=${zone.zone_id}
              >
                <span class="kc-confirm-text irr-confirm-text">
                  <ha-icon icon="mdi:water-plus-outline" aria-hidden="true"></ha-icon>
                  <span id=${waterConfirmTextId}>${waterConfirmText}</span>
                </span>
                <span class="kc-confirm-actions irr-confirm-actions">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-confirm-cancel
                    ?disabled=${busy}
                    @click=${this._confirm.cancel}
                  >
                    ${this._t("cancel_btn")}
                  </button>
                  <button
                    type="button"
                    class="kc-btn-tonal"
                    data-confirm-water-yes=${zone.zone_id}
                    ?disabled=${busy}
                    @click=${() => void this._executeConfirmedAction(zone, "water_now")}
                  >
                    ${busyWater ? this._t("water_now_starting") : this._t("water_now_confirm_yes")}
                  </button>
                </span>
              </div>
            `
            : nothing
        }

        ${
          zone.is_locked
            ? html`
              <div class="kc-alert is-error irr-banner" role="alert" data-lockout-banner=${zone.zone_id}>
                <span class="kc-alert-body irr-banner-body">
                  <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                  <span>
                    <strong>${this._t("lockout_banner_prefix")}:</strong>
                    ${lockoutReasonText}
                    ${
                      lockoutActiveHint
                        ? html`<span class="irr-lockout-active-hint" data-lockout-active-hint=${zone.zone_id}>${lockoutActiveHint}</span>`
                        : nothing
                    }
                  </span>
                </span>
                ${
                  zone.can_reset_lockout
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary irr-banner-reset"
                        data-reset-lockout=${zone.zone_id}
                        aria-label="${this._t("reset_lockout_btn")}${formatDashSep(this._lang())}${zone.name}"
                        aria-expanded=${isConfirmingReset ? "true" : "false"}
                        ?disabled=${busy}
                        @click=${() => this._openConfirm(zone.zone_id, "reset_lockout")}
                      >
                        <ha-icon icon="mdi:lock-open-variant-outline" aria-hidden="true"></ha-icon>
                        <span>${this._t("reset_lockout_btn")}</span>
                      </button>
                    `
                    : nothing
                }
              </div>
            `
            : nothing
        }

        ${
          isConfirmingReset
            ? html`
              <div
                class="kc-confirm-bar irr-confirm-bar is-warn"
                role="region"
                aria-labelledby=${resetConfirmTextId}
                data-confirm-reset=${zone.zone_id}
              >
                <span class="kc-confirm-text irr-confirm-text">
                  <ha-icon icon="mdi:shield-alert-outline" aria-hidden="true"></ha-icon>
                  <span id=${resetConfirmTextId}>${resetConfirmText}</span>
                </span>
                <span class="kc-confirm-actions irr-confirm-actions">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-confirm-cancel
                    ?disabled=${busy}
                    @click=${this._confirm.cancel}
                  >
                    ${this._t("cancel_btn")}
                  </button>
                  <button
                    type="button"
                    class="kc-btn-secondary is-danger"
                    data-confirm-reset-yes=${zone.zone_id}
                    ?disabled=${busy}
                    @click=${() => void this._executeConfirmedAction(zone, "reset_lockout")}
                  >
                    ${busyReset ? this._t("reset_lockout_resetting") : this._t("reset_lockout_confirm_yes")}
                  </button>
                </span>
              </div>
            `
            : nothing
        }

        ${zoneActionError ? this._renderActionErrorAlert(zoneActionError, "irr-zone-error", zone.zone_id) : nothing}

        ${
          hasActuatorBanner
            ? html`
              <div class="kc-alert is-warn irr-banner" role="status" data-actuator-issue=${zone.zone_id}>
                <span class="kc-alert-body irr-banner-body">
                  <ha-icon icon=${actuatorUnavailable ? "mdi:pump-off" : "mdi:pause-circle-outline"} aria-hidden="true"></ha-icon>
                  <span>${this._t(actuatorUnavailable ? "actuator_unavailable_banner" : "actuator_excluded_banner")}</span>
                </span>
              </div>
            `
            : nothing
        }

        ${
          zone.advisor_recommendation
            ? html`
              <div class="irr-advisor-note" data-advisor-note=${zone.zone_id}>
                <ha-icon icon="mdi:lightbulb-outline" aria-hidden="true"></ha-icon>
                <span><strong>${this._t("advisor_prefix")}:</strong> ${zone.advisor_recommendation}</span>
              </div>
            `
            : nothing
        }

        ${
          showDisabledHint
            ? html`
              <div class="irr-disabled-hint" data-disabled-hint=${zone.zone_id}>
                <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                <span>${disabledReason}</span>
              </div>
            `
            : nothing
        }

        ${this._renderVwcGauge(zone)}

        <div class="irr-meta-row">
          <span class="irr-state-line">
            <span class="irr-state-dot is-${tone}" aria-hidden="true"></span>
            <span class="irr-state-label">${metaStatusLabel}</span>
            ${
              zone.status === "dark_window_blocked"
                ? html`
                  <kc-tooltip
                    .label=${this._t("dark_window_tooltip_label")}
                    .text=${this._t("dark_window_tooltip")}
                  ></kc-tooltip>
                `
                : nothing
            }
            ${
              !zone.is_pulsing && countdown
                ? html`<span class="irr-countdown kc-tabular">· ${this._t("remaining_suffix", { time: countdown })}</span>`
                : nothing
            }
            ${
              cyclePulseNum > 0
                ? html`<span class="kc-tabular" data-cycle-pulse=${zone.zone_id}>· ${this._t("cycle_pulse_count", { count: cyclePulseNum })}</span>`
                : nothing
            }
            ${
              !zone.is_pulsing && !zone.is_soaking
                ? html`
                  <span class="kc-tabular">· ${lastWateredText}</span>
                `
                : nothing
            }
            ${
              nextIntervalRemaining === "soon"
                ? html`<span class="kc-tabular" data-next-interval=${zone.zone_id}>· ${this._t("next_interval_soon")}</span>`
                : nextIntervalRemaining
                  ? html`<span class="kc-tabular" data-next-interval=${zone.zone_id}>· ${this._t("next_interval_in", { time: nextIntervalRemaining })}</span>`
                  : nextIntervalIso && zone.status !== "dark_window_blocked"
                    ? html`<span class="kc-tabular" data-next-interval=${zone.zone_id}>· ${this._t("next_interval_due")}</span>`
                    : nothing
            }
          </span>

          <button
            type="button"
            class="irr-budget-btn"
            ?disabled=${!dailyEid}
            title=${budgetTip}
            aria-label=${budgetAria}
            @click=${() => dailyEid && dispatchMoreInfo(this, dailyEid)}
          >
            <span class="irr-budget-text kc-tabular">
              ${this._t("daily_budget_label")}: <strong>${usedStr}</strong> / ${maxStr}
            </span>
            <span class="irr-budget-bar" aria-hidden="true">
              <span
                class="irr-budget-fill is-${budgetTone} ${budgetPct > 0 ? "has-usage" : ""}"
                style="width:${budgetPct.toFixed(1)}%"
              ></span>
            </span>
            ${
              dailyEid
                ? html`<ha-icon class="kc-drill-icon irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                : nothing
            }
          </button>
        </div>

        ${
          zone.ec || zone.ph || zone.water_temp
            ? html`
              <div class="irr-chips">
                ${this._renderChip("ec", zone.ec, zone.name)}
                ${this._renderChip("ph", zone.ph, zone.name)}
                ${this._renderChip("water_temp", zone.water_temp, zone.name)}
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
          <div class="kc-skeleton irr-skel-zone">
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

    return html`
      <ha-card @keydown=${this._confirm.handleKeydown}>
        ${this._renderHeader(data.growbox)}
        ${this._renderCardAlerts(data)}
        ${orphanError ? this._renderActionErrorAlert(orphanError, "irr-orphan-error") : nothing}
        <div class="irr-zones">${data.zones.map((z) => this._renderZone(z))}</div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-irrigation-card", KrautControlIrrigationCard);
registerCustomCard(cardMeta("kraut-control-irrigation-card").card);
