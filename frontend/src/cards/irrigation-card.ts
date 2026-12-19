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

import "../components/tooltip.ts";
import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { IRRIGATION_CARD_I18N, type IrrigationCardI18nKey } from "../generated/card_i18n.ts";
import {
  computeVwcGauge,
  dailyBudgetTone,
  effectivePulseSeconds,
  formatDecimal,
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
} from "../irrigation/helpers.ts";
import { IRRIGATION_CARD_STYLES } from "../irrigation/styles.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  HomeAssistant,
  IrrigationMetricReading,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
} from "../types.ts";
import {
  dispatchMoreInfo,
  isGermanLang,
  resolveCardLabels,
  resolveCardLang,
  tCard,
  unrefTimer,
} from "./shared.ts";

export type { IrrigationCardConfig, VwcGaugeGeometry, ZoneTone };
export {
  computeVwcGauge,
  dailyBudgetTone,
  effectivePulseSeconds,
  formatDecimal,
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
  action: "water_now" | "reset_lockout";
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
    IRRIGATION_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _actionError: { state: true },
    _pendingConfirm: { state: true },
    _busyAction: { state: true },
    _nowMs: { state: true },
  };

  static getStubConfig(): IrrigationCardConfig {
    return {
      type: "custom:kraut-control-irrigation-card",
      show_header: true,
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastWatchKey = "";
  private _retryAfterMs = 0;
  private _tickTimer: ReturnType<typeof setInterval> | null = null;
  private _tickIntervalMs = 0;
  private _escapeAttached = false;
  private _returnFocusSelector: string | null = null;
  private _wsSub: WsSubscriptionController<IrrigationOverviewPayload>;

  declare private _config: IrrigationCardConfig;
  declare private _data: IrrigationOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _actionError: ZoneActionError | null;
  declare private _pendingConfirm: PendingConfirm | null;
  declare private _busyAction: PendingConfirm | null;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._actionError = null;
    this._pendingConfirm = null;
    this._busyAction = null;
    this._nowMs = Date.now();
    this._wsSub = new WsSubscriptionController<IrrigationOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_irrigation_overview",
      fallbackType: "kraut_control/irrigation_overview",
      onData: (payload) => {
        this._data = payload;
        this._loading = false;
        this._error = null;
        this._retryAfterMs = 0;
        this._nowMs = Date.now();
        this._reconcilePendingConfirm();
        this._syncCountdownTimer();
        this._lastWatchKey = this._computeWatchKey();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30_000;
      },
    });
  }

  setConfig(config: IrrigationCardConfig): void {
    this._config = { ...(config || {}) };
    this._lastWatchKey = "";
    this._error = null;
    this._actionError = null;
    this._closeConfirm(false);
    this._retryAfterMs = 0;
    if (this._hass) {
      this._syncSubscription(true);
    }
  }

  set hass(hass: HomeAssistant | undefined) {
    this._hass = hass || null;
    if (!this._hass) return;
    if (!this._data && !this._loading && Date.now() >= this._retryAfterMs) {
      this._syncSubscription(false);
      return;
    }
    const watchKey = this._computeWatchKey();
    if (watchKey !== this._lastWatchKey) {
      this._lastWatchKey = watchKey;
      this._nowMs = Date.now();
      if (!this._wsSub.isSubscribed) {
        void this._wsSub.refresh();
      } else {
        this.requestUpdate();
      }
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    const count = this._data?.zones?.length ?? 1;
    return Math.max(2, Math.min(8, count * 2 + 1));
  }

  getGridOptions(): Record<string, unknown> {
    return { columns: "full", rows: "auto" };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._hass) {
      this._syncSubscription(false);
    }
    this._syncCountdownTimer();
    this._syncEscapeListener();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._stopCountdownTimer();
    this._detachEscapeListener();
  }

  private _lang(): string {
    return resolveCardLang(this._hass, this._config.language || this._data?.language);
  }

  private _labels(): Readonly<Record<IrrigationCardI18nKey, string>> {
    return resolveCardLabels(IRRIGATION_CARD_I18N, this._lang(), this._data?.labels);
  }

  private _t(
    key: IrrigationCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return tCard(IRRIGATION_CARD_I18N, this._lang(), key, this._data?.labels, params);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._lang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
  }

  private _syncSubscription(forceRefresh: boolean): void {
    if (!this._hass) return;
    const params = this._wsParams();
    const key = JSON.stringify(params);
    if (!this._data) {
      this._loading = true;
    }
    this._wsSub.sync(this._hass, key, params);
    if (forceRefresh) {
      void this._wsSub.refresh();
    }
  }

  private _computeWatchKey(): string {
    const states = this._hass?.states;
    const parts: string[] = [this._lang(), this._config.growbox || "", this._config.entity || ""];
    if (states && this._data?.zones) {
      for (const zone of this._data.zones) {
        const e = zone.entities;
        for (const eid of [
          e.status,
          e.soil_moisture,
          e.daily_runtime,
          e.lockout,
          e.nutrient_drift,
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

  private _syncCountdownTimer(): void {
    const zones = this._data?.zones ?? [];
    const desiredMs = hasActiveIrrigationTimer(zones)
      ? 1000
      : hasRelativeWateringTimestamp(zones, this._nowMs)
        ? 60_000
        : 0;
    if (desiredMs === 0) {
      this._stopCountdownTimer();
      return;
    }
    if (this._tickTimer && this._tickIntervalMs === desiredMs) {
      return;
    }
    this._stopCountdownTimer();
    this._tickIntervalMs = desiredMs;
    this._tickTimer = setInterval(() => {
      this._nowMs = Date.now();
      this._syncCountdownTimer();
    }, desiredMs);
    unrefTimer(this._tickTimer);
  }

  private _stopCountdownTimer(): void {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
    this._tickIntervalMs = 0;
  }

  private _syncEscapeListener(): void {
    if (typeof document === "undefined") return;
    const shouldAttach = this._pendingConfirm !== null;
    if (shouldAttach && !this._escapeAttached) {
      document.addEventListener("keydown", this._handleDocumentKeydown);
      this._escapeAttached = true;
    } else if (!shouldAttach && this._escapeAttached) {
      this._detachEscapeListener();
    }
  }

  private _detachEscapeListener(): void {
    if (this._escapeAttached && typeof document !== "undefined") {
      document.removeEventListener("keydown", this._handleDocumentKeydown);
    }
    this._escapeAttached = false;
  }

  private _handleDocumentKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._pendingConfirm) {
      ev.stopPropagation();
      this._closeConfirm(true);
    }
  };

  private _reconcilePendingConfirm(): void {
    if (!this._pendingConfirm) return;
    const zone = this._data?.zones?.find((z) => z.zone_id === this._pendingConfirm?.zoneId);
    if (!zone) {
      this._closeConfirm(false);
      return;
    }
    if (this._pendingConfirm.action === "water_now" && !zone.can_water_now) {
      this._closeConfirm(false);
    } else if (this._pendingConfirm.action === "reset_lockout" && !zone.can_reset_lockout) {
      this._closeConfirm(false);
    }
  }

  private _handleKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._pendingConfirm) {
      ev.stopPropagation();
      this._closeConfirm(true);
    }
  };

  private _openConfirm(zoneId: string, action: "water_now" | "reset_lockout"): void {
    this._actionError = null;
    if (this._pendingConfirm?.zoneId === zoneId && this._pendingConfirm.action === action) {
      this._closeConfirm(true);
      return;
    }
    this._pendingConfirm = { zoneId, action };
    this._returnFocusSelector =
      action === "water_now" ? `[data-water-now="${zoneId}"]` : `[data-reset-lockout="${zoneId}"]`;
    this._syncEscapeListener();
    void this.updateComplete.then(() => {
      this.shadowRoot?.querySelector<HTMLElement>("[data-confirm-cancel]")?.focus();
    });
  }

  private _closeConfirm(restoreFocus: boolean): void {
    const selector = this._returnFocusSelector;
    this._pendingConfirm = null;
    this._returnFocusSelector = null;
    this._syncEscapeListener();
    if (restoreFocus && selector) {
      void this.updateComplete.then(() => {
        this.shadowRoot?.querySelector<HTMLElement>(selector)?.focus();
      });
    }
  }

  private _cancelConfirm = (): void => {
    this._closeConfirm(true);
  };

  private async _executeConfirmedAction(
    zone: IrrigationZonePayload,
    action: "water_now" | "reset_lockout",
  ): Promise<void> {
    if (!this._hass || typeof this._hass.callService !== "function") return;
    const entityId = action === "water_now" ? zone.entities.water_now : zone.entities.reset_lockout;
    if (!entityId) return;

    this._busyAction = { zoneId: zone.zone_id, action };
    this._actionError = null;
    try {
      await this._hass.callService("button", "press", { entity_id: entityId });
      this._closeConfirm(false);
      showToast(
        this._t(action === "water_now" ? "water_now_started_toast" : "reset_lockout_done_toast", {
          zone: zone.name,
        }),
        { host: this, kind: "success" },
      );
      if (!this._wsSub.isSubscribed) {
        await this._wsSub.refresh();
      }
    } catch (err) {
      const prefix = this._t(action === "water_now" ? "water_now_error" : "reset_lockout_error");
      this._actionError = {
        zoneId: zone.zone_id,
        message: `${prefix} ${extractHaErrorMessage(err)}`,
      };
    } finally {
      this._busyAction = null;
    }
  }

  private _handleRetry = (): void => {
    this._error = null;
    this._retryAfterMs = 0;
    // Reset controller state so Retry re-attempts live subscribeMessage instead of staying in fallback.
    this._wsSub.sync(null, "", {});
    this._syncSubscription(false);
  };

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

    const pctSuffix = isGermanLang(lang) ? " %" : "%";
    const liveText =
      zone.vwc_unavailable || zone.vwc_pct === null
        ? "—"
        : `${formatDecimal(zone.vwc_pct, lang, 1)}${pctSuffix}`;
    const lowStr = formatDecimal(gauge.targetLow, lang, 0);
    const highStr = formatDecimal(gauge.targetHigh, lang, 0);
    const targetText = this._t("vwc_target", { low: lowStr, high: highStr });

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
    const vwcTooltip = this._t("vwc_tooltip", { low: lowStr, high: highStr });
    const isUnavail = pillKey === "unavailable";

    return html`
      <div class="irr-vwc-block" data-vwc-zone=${zone.zone_id}>
        <div class="irr-vwc-head">
          <div class="irr-vwc-left">
            <button
              type="button"
              class="irr-vwc-btn"
              ?disabled=${!soilEid}
              title=${soilEid ? this._t("open_details") : ""}
              @click=${() => soilEid && dispatchMoreInfo(this, soilEid)}
            >
              <span class="irr-vwc-lbl">${this._t("vwc_label")}</span>
              <span class="irr-vwc-val irr-tabular">${liveText}</span>
              ${
                soilEid
                  ? html`<ha-icon class="irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                  : nothing
              }
            </button>
            <span class="irr-vwc-pill is-${pillKey}">
              <ha-icon icon=${pill.icon} aria-hidden="true"></ha-icon>
              <span>${pill.label}</span>
            </span>
          </div>
          <span class="irr-vwc-target-wrap">
            <span class="irr-vwc-target irr-tabular">${targetText}</span>
            <kc-tooltip .text=${vwcTooltip}></kc-tooltip>
          </span>
        </div>

        <div
          class="irr-gauge ${soilEid ? "is-clickable" : ""} ${isUnavail ? "is-unavailable" : ""}"
          role="img"
          aria-label=${ariaLabel}
          title=${soilEid ? this._t("open_details") : ""}
          @click=${() => soilEid && dispatchMoreInfo(this, soilEid)}
        >
          <div class="irr-gauge-track">
            ${
              gauge.lowPct > 0
                ? html`<span class="irr-gauge-zone is-dry" style="left:0%;width:${gauge.lowPct.toFixed(2)}%"></span>`
                : nothing
            }
            <span
              class="irr-gauge-zone is-target"
              style="left:${gauge.lowPct.toFixed(2)}%;width:${gauge.widthPct.toFixed(2)}%"
            ></span>
            ${
              gauge.highPct < 100
                ? html`<span class="irr-gauge-zone is-wet" style="left:${gauge.highPct.toFixed(2)}%;width:${(100 - gauge.highPct).toFixed(2)}%"></span>`
                : nothing
            }
          </div>
          ${
            gauge.needlePct !== null
              ? html`<span class="irr-gauge-needle is-${pillKey}" style="left:clamp(6px, ${gauge.needlePct.toFixed(2)}%, calc(100% - 6px))"></span>`
              : nothing
          }
        </div>
      </div>
    `;
  }

  private _renderChip(
    kind: "ec" | "ph" | "water_temp",
    reading: IrrigationMetricReading | null | undefined,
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
      : `${formatDecimal(reading.value as number, lang, meta.decimals)}${unitSuffix}`;

    const minStr = formatDecimal(reading.min, lang, meta.decimals);
    const maxStr = formatDecimal(reading.max, lang, meta.decimals);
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
        class="irr-chip ${isDrift ? "is-drift" : ""} ${isUnavail ? "is-unavailable" : ""}"
        data-chip=${kind}
        ?disabled=${!chipEid}
        title="${rangeHint}${driftLabel}"
        aria-label="${meta.label} ${valStr} (${rangeHint}${driftLabel})"
        @click=${() => chipEid && dispatchMoreInfo(this, chipEid)}
      >
        <ha-icon icon=${isDrift ? "mdi:alert-outline" : meta.icon} aria-hidden="true"></ha-icon>
        <span class="irr-chip-lbl">${meta.label}</span>
        <span class="irr-chip-val irr-tabular">${valStr}</span>
        ${arrow ? html`<span class="irr-chip-arrow" aria-hidden="true">${arrow}</span>` : nothing}
        ${
          isDrift
            ? html`<span class="irr-chip-range irr-tabular">(${minStr}–${maxStr})</span>`
            : nothing
        }
        ${
          chipEid
            ? html`<ha-icon class="irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
            : nothing
        }
      </button>
    `;
  }

  private _renderActionErrorAlert(message: string, extraClass = ""): TemplateResult {
    return html`
      <div class="kc-alert is-error ${extraClass}" role="alert" data-action-error>
        <span>${message}</span>
        <button
          type="button"
          class="kc-alert-dismiss"
          aria-label=${this._t("dismiss_btn")}
          @click=${() => {
            this._actionError = null;
          }}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>
    `;
  }

  private _renderZone(zone: IrrigationZonePayload): TemplateResult {
    const lang = this._lang();
    const labels = this._labels();
    const tone = zoneStatusTone(zone.severity, zone.status);
    const icon = zoneStatusIcon(zone.status);
    const busy = this._busyAction?.zoneId === zone.zone_id;
    const busyWater = busy && this._busyAction?.action === "water_now";
    const busyReset = busy && this._busyAction?.action === "reset_lockout";
    const isConfirmingWater =
      this._pendingConfirm?.zoneId === zone.zone_id && this._pendingConfirm.action === "water_now";
    const isConfirmingReset =
      this._pendingConfirm?.zoneId === zone.zone_id &&
      this._pendingConfirm.action === "reset_lockout";

    const statusEid = zone.entities.status || "";
    const dailyEid = zone.entities.daily_runtime || "";
    const actuatorEid = zone.entities.actuator || "";
    const disabledReason = waterNowDisabledReason(zone, this._data?.operating_mode, labels);

    const activeDeadline = zone.is_pulsing
      ? zone.pulse_ends_at_iso
      : zone.is_soaking
        ? zone.soak_until_iso
        : null;
    const countdown = formatRemainingCountdown(activeDeadline, this._nowMs, lang);
    const lastAgo = formatRelativePast(zone.last_watered_iso, this._nowMs, labels);
    const nextIntervalIso = nextIntervalTargetIso(zone);
    const nextIntervalIn = nextIntervalIso
      ? formatRemainingCountdown(nextIntervalIso, this._nowMs, lang)
      : null;

    const usedStr = formatSecondsShort(zone.daily_runtime_s, lang);
    const maxStr = formatSecondsShort(zone.daily_max_s, lang);
    const budgetPct = Math.max(0, Math.min(100, zone.daily_budget_pct));
    const budgetTone = dailyBudgetTone(zone.daily_budget_pct);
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
      this._data?.phase === "drying" || this._data?.phase === "curing"
        ? this._data.phase_label || this._data.phase
        : this._data?.operating_mode === "standby"
          ? this._t("status_standby")
          : null;
    const waterConfirmText = standbyContext
      ? this._t("water_now_confirm_standby", {
          context: standbyContext,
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

    const showDisabledHint = Boolean(
      !zone.can_water_now &&
        !zone.is_pulsing &&
        !zone.is_locked &&
        disabledReason &&
        !zone.advisor_recommendation,
    );

    const metaStatusLabel = zone.is_locked
      ? this._t("status_locked_short")
      : zone.status === "leak_sensor_unavailable"
        ? this._t("status_paused_short")
        : zone.status_label;
    const lockoutReasonText = formatLockoutReason(zone.lockout_reason || zone.status_label, lang);
    const zoneActionError =
      this._actionError?.zoneId === zone.zone_id ? this._actionError.message : null;

    return html`
      <div class="irr-zone" data-zone-id=${zone.zone_id}>
        <div class="irr-zone-head">
          <button
            type="button"
            class="irr-zone-ident"
            ?disabled=${!statusEid}
            title=${statusEid ? `${zone.name} — ${this._t("open_details")}` : zone.name}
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
                    ? html`<ha-icon class="irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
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
            aria-label=${!zone.can_water_now && !zone.is_pulsing && disabledReason ? `${waterBtnLabel} — ${disabledReason}` : waterBtnTitle}
            @click=${() =>
              zone.is_pulsing
                ? actuatorEid && dispatchMoreInfo(this, actuatorEid)
                : this._openConfirm(zone.zone_id, "water_now")}
          >
            <ha-icon
              icon=${zone.is_pulsing ? "mdi:water" : "mdi:water-plus-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span class="irr-tabular">${waterBtnLabel}</span>
            ${
              isRunningClickable
                ? html`<ha-icon class="irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                : nothing
            }
          </button>
        </div>

        ${
          isConfirmingWater
            ? html`
              <div
                class="irr-confirm-bar"
                role="region"
                aria-label=${waterConfirmText}
                data-confirm-water=${zone.zone_id}
              >
                <span class="irr-confirm-text">
                  <ha-icon icon="mdi:water-plus-outline" aria-hidden="true"></ha-icon>
                  <span>${waterConfirmText}</span>
                </span>
                <span class="irr-confirm-actions">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-confirm-cancel
                    ?disabled=${busy}
                    @click=${this._cancelConfirm}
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
                <span class="irr-banner-body">
                  <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                  <span>
                    <strong>${this._t("lockout_banner_prefix")}:</strong>
                    ${lockoutReasonText}
                  </span>
                </span>
                ${
                  zone.can_reset_lockout
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary irr-banner-reset"
                        data-reset-lockout=${zone.zone_id}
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
                class="irr-confirm-bar is-warn"
                role="region"
                aria-label=${resetConfirmText}
                data-confirm-reset=${zone.zone_id}
              >
                <span class="irr-confirm-text">
                  <ha-icon icon="mdi:shield-alert-outline" aria-hidden="true"></ha-icon>
                  <span>${resetConfirmText}</span>
                </span>
                <span class="irr-confirm-actions">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-confirm-cancel
                    ?disabled=${busy}
                    @click=${this._cancelConfirm}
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

        ${zoneActionError ? this._renderActionErrorAlert(zoneActionError, "irr-zone-error") : nothing}

        ${
          !zone.is_locked && zone.leak_sensor_unavailable
            ? html`
              <div class="kc-alert is-warn irr-banner" role="status" data-leak-offline=${zone.zone_id}>
                <span class="irr-banner-body">
                  <ha-icon icon="mdi:water-alert-outline" aria-hidden="true"></ha-icon>
                  <span>${this._t("leak_unavailable_banner")}</span>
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
                ? html`<kc-tooltip .text=${this._t("dark_window_tooltip")}></kc-tooltip>`
                : nothing
            }
            ${
              countdown
                ? html`<span class="irr-countdown irr-tabular">· ${this._t("remaining_suffix", { time: countdown })}</span>`
                : nothing
            }
            ${
              zone.pulses_in_cycle > 0 && (zone.is_pulsing || zone.is_soaking)
                ? html`<span class="irr-tabular">· ${this._t("cycle_pulse_count", { count: zone.pulses_in_cycle })}</span>`
                : nothing
            }
            ${
              !zone.is_pulsing && !zone.is_soaking
                ? html`
                  <span class="irr-tabular">· ${lastWateredText}</span>
                `
                : nothing
            }
            ${
              nextIntervalIn
                ? html`<span class="irr-tabular" data-next-interval=${zone.zone_id}>· ${this._t("next_interval_in", { time: nextIntervalIn })}</span>`
                : nextIntervalIso && zone.status !== "dark_window_blocked"
                  ? html`<span class="irr-tabular" data-next-interval=${zone.zone_id}>· ${this._t("next_interval_due")}</span>`
                  : nothing
            }
          </span>

          <button
            type="button"
            class="irr-budget-btn"
            ?disabled=${!dailyEid}
            title=${budgetTip}
            @click=${() => dailyEid && dispatchMoreInfo(this, dailyEid)}
          >
            <span class="irr-budget-text irr-tabular">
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
                ? html`<ha-icon class="irr-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                : nothing
            }
          </button>
        </div>

        ${
          zone.ec || zone.ph || zone.water_temp
            ? html`
              <div class="irr-chips">
                ${this._renderChip("ec", zone.ec)}
                ${this._renderChip("ph", zone.ph)}
                ${this._renderChip("water_temp", zone.water_temp)}
              </div>
            `
            : nothing
        }
      </div>
    `;
  }

  override render(): TemplateResult {
    if (!this._hass) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-empty-state">
            <ha-icon icon="mdi:watering-can-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("waiting")}</span>
          </div>
        </ha-card>
      `;
    }

    if (this._loading && !this._data) {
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

    if (this._error && !this._data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
              <span>${this._error}</span>
            </span>
            <button type="button" class="kc-retry-btn" @click=${this._handleRetry}>
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              <span>${this._t("retry_btn")}</span>
            </button>
          </div>
        </ha-card>
      `;
    }

    const data = this._data;
    if (!data?.found) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-empty-state">
            <ha-icon icon="mdi:watering-can-outline" aria-hidden="true"></ha-icon>
            <span>${data?.empty_message || this._t("empty_growbox")}</span>
          </div>
        </ha-card>
      `;
    }

    if (!data.zones || data.zones.length === 0) {
      return html`
        <ha-card>
          ${this._renderHeader(data.growbox)}
          <div class="kc-empty-state">
            <ha-icon icon="mdi:watering-can-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("empty_zones")}</span>
          </div>
        </ha-card>
      `;
    }

    const orphanError =
      this._actionError && !data.zones.some((z) => z.zone_id === this._actionError?.zoneId)
        ? this._actionError.message
        : null;

    return html`
      <ha-card @keydown=${this._handleKeydown}>
        ${this._renderHeader(data.growbox)}
        ${orphanError ? this._renderActionErrorAlert(orphanError, "irr-orphan-error") : nothing}
        <div class="irr-zones">${data.zones.map((z) => this._renderZone(z))}</div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-irrigation-card", KrautControlIrrigationCard);
registerCustomCard({
  type: "kraut-control-irrigation-card",
  name: "KrautControl Irrigation & Root-Zone",
  description:
    "Multi-zone irrigation card with substrate-aware VWC target-band gauge, live pulse/soak countdowns, daily budget progress, EC/pH/water-temperature drift chips, and inline-confirmed Water Now & lockout reset.",
  preview: true,
});
