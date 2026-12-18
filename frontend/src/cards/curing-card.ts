/**
 * Live Drying & Curing Card (`custom:kraut-control-curing-card`).
 *
 * Replaces the scattered drying equilibrium & per-jar HA tile stack with one
 * Home Assistant-native card featuring:
 * - Drying 60/60 equilibrium readiness block (drying day, 24h passive stability
 *   progress bar with engine status hint, and clickable live 60/60 Temp/RH
 *   target-band check chips),
 * - Multi-container curing jar list with focused 58–62% RH bullet gauges,
 *   burp-threshold tick markers, optional clickable jar temperature, and
 *   high-contrast WCAG AA `Burp needed` alert pills,
 * - 1-tap `Log burp` journal action writing a live RH snapshot via
 *   `kraut_control.add_journal_entry` with toast feedback,
 * - Real-time push updates via `kraut_control/subscribe_curing_overview`.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import {
  buildBurpJournalNote,
  type CuringCardConfig,
  type CuringTone,
  computeJarGauge,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatTemp,
  type JarGaugeGeometry,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
} from "../curing/helpers.ts";
import { CURING_CARD_STYLES } from "../curing/styles.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { CURING_CARD_I18N, type CuringCardI18nKey } from "../generated/card_i18n.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  CuringClimateCheck,
  CuringContainerPayload,
  CuringDryingPayload,
  CuringOverviewPayload,
  HomeAssistant,
} from "../types.ts";
import { dispatchMoreInfo, resolveCardLabels, resolveCardLang, tCard } from "./shared.ts";

export type { CuringCardConfig, CuringTone, JarGaugeGeometry };
export {
  buildBurpJournalNote,
  computeJarGauge,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatTemp,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
};

export class KrautControlCuringCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    CURING_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _loggingBurp: { state: true },
    _actionError: { state: true },
  };

  static getStubConfig(): CuringCardConfig {
    return {
      type: "custom:kraut-control-curing-card",
      show_header: true,
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastWatchKey = "";
  private _retryAfterMs = 0;
  private _wsSub: WsSubscriptionController<CuringOverviewPayload>;

  declare private _config: CuringCardConfig;
  declare private _data: CuringOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _loggingBurp: boolean;
  declare private _actionError: string | null;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._loggingBurp = false;
    this._actionError = null;
    this._wsSub = new WsSubscriptionController<CuringOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_curing_overview",
      fallbackType: "kraut_control/curing_overview",
      onData: (payload) => {
        this._data = payload;
        this._loading = false;
        this._error = null;
        this._retryAfterMs = 0;
        this._lastWatchKey = this._computeWatchKey();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30_000;
      },
    });
  }

  setConfig(config: CuringCardConfig): void {
    this._config = { ...(config || {}) };
    this._lastWatchKey = "";
    this._error = null;
    this._actionError = null;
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
    const hasDrying = this._data?.drying ? 2 : 0;
    const jars = this._data?.containers?.length ?? 0;
    return Math.max(2, Math.min(8, hasDrying + Math.max(1, jars) + 1));
  }

  getGridOptions(): Record<string, unknown> {
    return { columns: "full", rows: "auto" };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this._hass) {
      this._syncSubscription(false);
    }
  }

  private _lang(): string {
    return resolveCardLang(this._hass, this._config.language || this._data?.language);
  }

  private _labels(): Readonly<Record<CuringCardI18nKey, string>> {
    return resolveCardLabels(CURING_CARD_I18N, this._lang(), this._data?.labels);
  }

  private _t(key: CuringCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(CURING_CARD_I18N, this._lang(), key, this._data?.labels, params);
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
    if (states && this._data) {
      const watchIds: (string | null | undefined)[] = [
        this._data.status_entity_id,
        this._data.drying?.equilibrium_entity_id,
        this._data.drying?.temp_check?.entity_id,
        this._data.drying?.rh_check?.entity_id,
      ];
      for (const jar of this._data.containers || []) {
        watchIds.push(jar.entities.humidity, jar.entities.burp_needed, jar.entities.temperature);
      }
      for (const eid of watchIds) {
        if (!eid) continue;
        const st = states[eid];
        parts.push(`${eid}:${st?.state ?? ""}`);
      }
    }
    return parts.join("|");
  }

  private _handleRetry(): void {
    this._error = null;
    this._retryAfterMs = 0;
    this._wsSub.sync(null, "", {});
    this._syncSubscription(false);
  }

  private _openMoreInfo(entityId: string | null | undefined): void {
    if (entityId) {
      dispatchMoreInfo(this, entityId);
    }
  }

  private async _handleLogBurp(): Promise<void> {
    const data = this._data;
    const statusEid = data?.status_entity_id;
    if (!this._hass || !data || !statusEid || !data.containers.length || this._loggingBurp) {
      return;
    }
    const lang = this._lang();
    const labels = this._labels();
    const noteText = buildBurpJournalNote(data.containers, lang, labels);
    this._loggingBurp = true;
    this._actionError = null;
    try {
      const serviceData = { text: noteText, category: "note" };
      if (typeof this._hass.callService === "function") {
        await this._hass.callService("kraut_control", "add_journal_entry", serviceData, {
          entity_id: statusEid,
        });
      } else {
        await this._hass.callWS({
          type: "call_service",
          domain: "kraut_control",
          service: "add_journal_entry",
          target: { entity_id: statusEid },
          service_data: serviceData,
        });
      }
      showToast(this._t("log_burp_toast"), { host: this, kind: "success" });
    } catch (err) {
      this._actionError = `${this._t("log_burp_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      this._loggingBurp = false;
    }
  }

  private _renderEquilibriumStatusText(drying: CuringDryingPayload, lang: string): string {
    const [eqLow, eqHigh] = drying.equilibrium_rh_band;
    const lowStr = formatCompactNum(eqLow, lang);
    const highStr = formatCompactNum(eqHigh, lang);
    switch (drying.equilibrium_state) {
      case "ready":
        return this._t("eq_state_ready");
      case "holding":
        return this._t("eq_state_holding", { low: lowStr, high: highStr });
      case "paused_intervention":
        return this._t("eq_state_paused_intervention");
      case "waiting_rh": {
        const rhStr =
          drying.canopy_rh_pct !== null ? formatPercent(drying.canopy_rh_pct, 1, lang) : "—";
        return this._t("eq_state_waiting_rh", { low: lowStr, high: highStr, rh: rhStr });
      }
      default:
        return this._t("eq_state_unavailable");
    }
  }

  private _renderClimateCheckChip(
    kind: "temp" | "rh",
    check: CuringClimateCheck,
    lang: string,
  ): TemplateResult {
    const label = this._t(kind === "temp" ? "check_temp_label" : "check_rh_label");
    const valStr =
      check.value === null
        ? this._t("check_unavailable")
        : kind === "temp"
          ? formatTemp(check.value, lang)
          : formatPercent(check.value, 1, lang);
    const lowStr = formatCompactNum(check.band[0], lang);
    const highStr = formatCompactNum(check.band[1], lang);
    const unitDisplay = kind === "temp" ? " °C" : lang.startsWith("de") ? " %" : "%";
    const bandStr = `${lowStr}–${highStr}${unitDisplay}`;

    let icon = "mdi:help-circle-outline";
    let statusHint = "";
    if (check.status === "ok") {
      icon = "mdi:check-circle-outline";
    } else if (check.status === "low") {
      icon = "mdi:arrow-down-circle-outline";
      statusHint = ` · ${this._t("check_low")}`;
    } else if (check.status === "high") {
      icon = "mdi:arrow-up-circle-outline";
      statusHint = ` · ${this._t("check_high")}`;
    }
    const titleText = `${this._t("check_target_hint", {
      low: lowStr,
      high: highStr,
      unit: unitDisplay,
    })}${statusHint}`;

    return html`
      <button
        type="button"
        class="cur-check-chip is-${check.status}"
        data-climate-check=${kind}
        ?disabled=${!check.entity_id}
        title=${titleText}
        @click=${() => this._openMoreInfo(check.entity_id)}
      >
        <span class="cur-check-main">
          <span class="cur-check-top">
            <span class="cur-check-lbl">${label}</span>
            <span class="cur-check-val cur-tabular">${valStr}</span>
          </span>
          <span class="cur-check-band cur-tabular">${bandStr}</span>
        </span>
        <ha-icon class="cur-check-icon" icon=${icon} aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  private _renderDryingBlock(drying: CuringDryingPayload, lang: string): TemplateResult {
    const tone = equilibriumTone(drying.equilibrium_state);
    const icon = equilibriumIcon(drying.equilibrium_state);
    const statusText = this._renderEquilibriumStatusText(drying, lang);
    const pct = Math.max(0, Math.min(100, drying.equilibrium_pct));
    const hoursStr = formatCompactNum(drying.equilibrium_hours, lang);
    const targetStr = formatCompactNum(drying.equilibrium_target_hours, lang);
    const [minDays, maxDays] = drying.typical_days_band;
    const eqProgressText = drying.equilibrium_ready
      ? this._t("eq_ready_badge")
      : this._t("eq_hours_progress", { hours: hoursStr, target: targetStr });
    const ariaProgress = this._t("aria_eq_progress", {
      hours: hoursStr,
      target: targetStr,
      pct: Math.round(pct),
    });

    return html`
      <div class="cur-drying" data-drying-block="true">
        <div class="cur-drying-head">
          <button
            type="button"
            class="cur-drying-ident"
            data-drying-eq-btn="true"
            ?disabled=${!drying.equilibrium_entity_id}
            title=${drying.equilibrium_entity_id ? this._t("open_details") : ""}
            @click=${() => this._openMoreInfo(drying.equilibrium_entity_id)}
          >
            <span class="cur-badge-circle is-${tone}" aria-hidden="true">
              <ha-icon icon=${icon}></ha-icon>
            </span>
            <span class="cur-drying-titles">
              <span class="cur-drying-title">${this._t("drying_title")}</span>
              <span class="cur-drying-sub">${statusText}</span>
            </span>
          </button>
          <div class="cur-day-meta cur-tabular">
            <span class="cur-day-val">${this._t("drying_day", { day: drying.drying_day })}</span>
            <span class="cur-day-ref">
              ${this._t("drying_day_target", {
                min: Math.round(minDays),
                max: Math.round(maxDays),
              })}
            </span>
          </div>
        </div>

        <div class="cur-eq-progress">
          <div
            class="cur-eq-track"
            role="progressbar"
            aria-label=${ariaProgress}
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow=${Math.round(pct)}
          >
            <div
              class="cur-eq-fill is-${tone} ${pct > 0 ? "has-progress" : ""}"
              style="width: ${pct.toFixed(1)}%"
            ></div>
          </div>
          <span class="cur-eq-hours cur-tabular ${drying.equilibrium_ready ? "is-ok" : ""}">
            ${eqProgressText}
          </span>
        </div>

        <div class="cur-checks">
          ${this._renderClimateCheckChip("temp", drying.temp_check, lang)}
          ${this._renderClimateCheckChip("rh", drying.rh_check, lang)}
        </div>
      </div>
    `;
  }

  private _renderJarRow(jar: CuringContainerPayload, lang: string): TemplateResult {
    const tone = jarStatusTone(jar.rh_status);
    const statusIcon = jarStatusIcon(jar.rh_status);
    const statusLabel = this._t(jarStatusLabelKey(jar.rh_status));
    const gauge = computeJarGauge(
      jar.humidity_pct,
      jar.target_rh_band,
      jar.burp_alert_rh_pct,
      jar.rh_status,
    );

    const rhText = jar.humidity_pct !== null ? formatPercent(jar.humidity_pct, 1, lang) : "—";
    const lowStr = formatCompactNum(gauge.targetLow, lang);
    const highStr = formatCompactNum(gauge.targetHigh, lang);
    const burpStr = formatCompactNum(gauge.burpThreshold, lang);

    const showBurpCaption = jar.rh_status === "burp_needed" || jar.rh_status === "elevated";
    const rightCaption = showBurpCaption
      ? this._t("jar_burp_threshold", { threshold: burpStr })
      : this._t("jar_target_band", { low: lowStr, high: highStr });

    const pillEntity = jar.burp_needed
      ? jar.entities.burp_needed || jar.entities.humidity
      : jar.entities.humidity;

    const ariaGauge = this._t("aria_jar_gauge", {
      name: jar.name,
      value: rhText,
      status: statusLabel,
      low: lowStr,
      high: highStr,
      threshold: burpStr,
    });

    const rhValueClass =
      tone === "error"
        ? "is-error"
        : tone === "warn"
          ? "is-warn"
          : tone === "muted"
            ? "is-muted"
            : "";

    return html`
      <div class="cur-jar" data-jar-id=${jar.container_id} data-jar-status=${jar.rh_status}>
        <div class="cur-jar-head">
          <button
            type="button"
            class="cur-jar-name-btn"
            ?disabled=${!jar.entities.humidity}
            title=${jar.entities.humidity ? this._t("open_details") : ""}
            @click=${() => this._openMoreInfo(jar.entities.humidity)}
          >
            <ha-icon
              class="cur-jar-icon is-${tone}"
              icon="mdi:bottle-tonic-outline"
              aria-hidden="true"
            ></ha-icon>
            <span class="cur-jar-name">${jar.name}</span>
          </button>

          <button
            type="button"
            class="cur-status-pill is-${tone}"
            role=${jar.burp_needed ? "status" : "button"}
            data-jar-status-pill=${jar.container_id}
            ?disabled=${!pillEntity}
            title=${pillEntity ? this._t("open_details") : ""}
            @click=${() => this._openMoreInfo(pillEntity)}
          >
            <ha-icon icon=${statusIcon} aria-hidden="true"></ha-icon>
            <span>${statusLabel}</span>
          </button>
        </div>

        <div class="cur-jar-metrics">
          <div class="cur-jar-left">
            <button
              type="button"
              class="cur-jar-rh-btn cur-tabular ${rhValueClass}"
              ?disabled=${!jar.entities.humidity}
              title=${jar.entities.humidity ? this._t("open_details") : ""}
              @click=${() => this._openMoreInfo(jar.entities.humidity)}
            >
              ${rhText}
            </button>
            ${
              jar.has_temp_sensor && jar.temperature_c !== null
                ? html`
                    <button
                      type="button"
                      class="cur-jar-temp-btn cur-tabular"
                      data-jar-temp=${jar.container_id}
                      ?disabled=${!jar.entities.temperature}
                      title=${jar.entities.temperature ? this._t("open_details") : ""}
                      @click=${() => this._openMoreInfo(jar.entities.temperature)}
                    >
                      <ha-icon icon="mdi:thermometer" aria-hidden="true"></ha-icon>
                      <span>${formatTemp(jar.temperature_c, lang)}</span>
                    </button>
                  `
                : nothing
            }
          </div>
          <span class="cur-jar-target cur-tabular ${jar.burp_needed ? "is-alert" : ""}">
            ${rightCaption}
          </span>
        </div>

        <div class="cur-gauge" role="img" aria-label=${ariaGauge}>
          <div class="cur-gauge-track">
            <div
              class="cur-gauge-danger"
              style="left: ${gauge.burpPct.toFixed(1)}%"
            ></div>
            <div
              class="cur-gauge-band"
              style="left: ${gauge.lowPct.toFixed(1)}%; width: ${gauge.widthPct.toFixed(1)}%"
            ></div>
          </div>
          <div
            class="cur-gauge-burp-tick"
            style="left: ${gauge.burpPct.toFixed(1)}%"
            title=${this._t("jar_burp_threshold", { threshold: burpStr })}
          ></div>
          ${
            gauge.needlePct !== null
              ? html`
                  <div
                    class="cur-gauge-needle is-${tone}"
                    style="left: ${gauge.needlePct.toFixed(1)}%"
                  ></div>
                `
              : nothing
          }
        </div>

        ${
          jar.rh_status === "too_dry"
            ? html`
                <div class="cur-jar-hint">
                  <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                  <span>${this._t("jar_too_dry_hint")}</span>
                </div>
              `
            : nothing
        }
      </div>
    `;
  }

  private _renderHeader(growboxName?: string): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    return html`
      <div class="kc-card-header">
        <span class="kc-card-header-title">
          <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
          <span>${this._t("title")}</span>
        </span>
        ${growboxName ? html`<span class="kc-card-header-sub">${growboxName}</span>` : nothing}
      </div>
    `;
  }

  override render(): TemplateResult {
    const lang = this._lang();

    if (this._loading && !this._data) {
      return html`
        <ha-card aria-busy="true" aria-label=${this._t("loading")}>
          ${this._renderHeader(this._config.growbox)}
          <div class="cur-skeleton">
            <div class="cur-skel-row w-60"></div>
            <div class="cur-skel-row w-100"></div>
            <div class="cur-skel-row w-80"></div>
          </div>
        </ha-card>
      `;
    }

    if (this._error && !this._data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-alert is-error cur-error-box" role="alert">
            <span class="cur-error-msg">
              <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
              <span>${this._t("load_error")} ${this._error}</span>
            </span>
            <button
              type="button"
              class="kc-btn-secondary"
              data-retry="true"
              @click=${this._handleRetry}
            >
              ${this._t("retry")}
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
          <div class="cur-empty">
            <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
            <span>${data?.empty_message || this._t("not_found")}</span>
          </div>
        </ha-card>
      `;
    }

    const drying = data.drying ?? null;
    const containers = data.containers || [];
    const burpCount = data.burp_needed_count ?? containers.filter((c) => c.burp_needed).length;

    if (!drying && containers.length === 0) {
      const emptyMsg =
        data.phase === "curing"
          ? this._t("empty_curing_phase", { day: data.phase_day ?? 1 })
          : this._t("empty_no_data");
      return html`
        <ha-card>
          ${this._renderHeader(data.growbox)}
          <div class="cur-empty" data-empty-curing="true">
            <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
            <span>${emptyMsg}</span>
          </div>
        </ha-card>
      `;
    }

    const burpBtnLabel = this._loggingBurp
      ? this._t("log_burp_saving")
      : burpCount > 0
        ? this._t("log_burp_btn_due", { count: burpCount })
        : this._t("log_burp_btn");

    return html`
      <ha-card>
        ${this._renderHeader(data.growbox)}
        <div class="cur-stack">
          ${drying ? this._renderDryingBlock(drying, lang) : nothing}

          ${
            drying && containers.length > 0
              ? html`
                  <div class="cur-section-sep">
                    <span class="cur-section-label">${this._t("jars_heading")}</span>
                  </div>
                `
              : nothing
          }

          ${
            containers.length > 0
              ? html`
                  <div class="cur-jars" data-jar-list="true">
                    ${containers.map((jar) => this._renderJarRow(jar, lang))}
                  </div>
                `
              : nothing
          }

          ${
            this._actionError
              ? html`
                  <div class="kc-alert is-error cur-action-error" role="alert">
                    <span>${this._actionError}</span>
                  </div>
                `
              : nothing
          }

          ${
            containers.length > 0 && data.status_entity_id
              ? html`
                  <div class="cur-footer">
                    <button
                      type="button"
                      class="${burpCount > 0 ? "kc-btn-tonal" : "kc-btn-secondary"} cur-burp-log-btn"
                      data-log-burp="true"
                      ?disabled=${this._loggingBurp}
                      @click=${this._handleLogBurp}
                    >
                      <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                      <span>${burpBtnLabel}</span>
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

defineElementOnce("kraut-control-curing-card", KrautControlCuringCard);

registerCustomCard({
  type: "kraut-control-curing-card",
  name: "KrautControl Drying & Curing",
  description:
    "Drying 60/60 equilibrium readiness progress, live target-band checks, curing jar 58–62% RH gauges with burp-threshold alerts, and 1-tap Grow Journal burp logging.",
  preview: true,
});
