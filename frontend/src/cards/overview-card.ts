/**
 * Mission-Control Growbox Overview Card (`custom:kraut-control-overview-card`).
 *
 * Replaces 6–7 stacked per-tent cards on the Multi-Tent Overview (`All Growboxes`)
 * with one compact, scannable Home Assistant-native card:
 * - Clickable growbox header with 1-tap SPA navigation into the tent view
 * - Read-only phase + phase-day and operating-mode context pills (zero misclick risk)
 * - Top-first integrated P0/P1 problem alert strip with `+N more` overflow counter
 * - Compact controller status row with truthful state icon, P0–P4 badge + tooltip,
 *   and live pause/hold/inspection countdown chips
 * - 3 target-band colored climate KPI buttons (Temp, Humidity, Leaf VPD) with
 *   accessible shape+color indicators and `more-info` drill-down
 * - Contextual 1-line meta footer (Light state or 60/60 Equilibrium + Stability %)
 * - Optional compact camera snapshot preview (`entity_picture`) opening native live view
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { WsSubscriptionController } from "../controllers/ws_subscription.ts";
import { extractHaErrorMessage } from "../errors.ts";
import {
  OVERVIEW_CARD_I18N,
  type OverviewCardI18nKey,
  STATUS_CARD_I18N,
} from "../generated/card_i18n.ts";
import {
  formatCompactBound,
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewTargetBand,
  formatOverviewTargetBandParts,
  formatOverviewWholePct,
  formatPriorityBadge,
  isRedundantSubtitle,
  type OverviewCardConfig,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  phaseAccentColor,
  type ResolvedOverviewTimer,
  resolveCameraPreviewUrl,
  resolveConfigFormLang,
  resolveOverviewAlertIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewCardTone,
  resolveOverviewTimers,
  resolveStatusPresentation,
  shouldPollCameraPreview,
  stabilityTone,
} from "../overview/helpers.ts";
import { OVERVIEW_CARD_STYLES } from "../overview/styles.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_CARD_CHROME_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import type {
  GrowboxOverviewPayload,
  HomeAssistant,
  OverviewAlertItem,
  OverviewMetricPayload,
} from "../types.ts";
import {
  dispatchMoreInfo,
  isGermanLang,
  navigateToLovelacePath,
  resolveCardLabels,
  resolveCardLang,
  tCard,
  unrefTimer,
} from "./shared.ts";

export type { OverviewCardConfig, ResolvedOverviewTimer };
export {
  formatCompactBound,
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewTargetBand,
  formatOverviewTargetBandParts,
  formatOverviewWholePct,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  resolveCameraPreviewUrl,
  resolveConfigFormLang,
  resolveOverviewAlertIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewCardTone,
  resolveOverviewTimers,
  shouldPollCameraPreview,
};

const _TIMER_TICK_MS = 30_000;

export class KrautControlOverviewCard extends LitElement {
  static override styles = [KC_TOKENS, KC_CARD_CHROME_STYLES, OVERVIEW_CARD_STYLES];

  static override properties = {
    _config: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _nowMs: { state: true },
    _camTick: { state: true },
    _camErrorUrl: { state: true },
    _camLoadedUrl: { state: true },
    _camLoadedEntityId: { state: true },
    _camStale: { state: true },
    _alertsExpanded: { state: true },
  };

  static getStubConfig(): OverviewCardConfig {
    return {
      type: "custom:kraut-control-overview-card",
      show_camera: true,
    };
  }

  static getConfigForm(): Record<string, unknown> {
    return {
      schema: [
        { name: "growbox", selector: { text: {} } },
        { name: "show_camera", selector: { boolean: {} } },
        { name: "navigation_path", selector: { text: {} } },
        { name: "entity", selector: { entity: { integration: "kraut_control" } } },
      ],
      computeLabel: (schema: { name: string }) => {
        const keyMap: Readonly<Record<string, OverviewCardI18nKey>> = {
          growbox: "config_growbox",
          show_camera: "config_show_camera",
          navigation_path: "config_navigation_path",
          entity: "config_entity",
        };
        const key = keyMap[schema.name];
        const locale = isGermanLang(resolveConfigFormLang()) ? "de" : "en";
        return key ? OVERVIEW_CARD_I18N[locale][key] : schema.name;
      },
    };
  }

  private _hass: HomeAssistant | null = null;
  private _lastWatchKey = "";
  private _lastCamWatchKey = "";
  private _lastSubKey = "";
  private _retryAfterMs = 0;
  private _clockOffsetMs = 0;
  private _tickInterval: ReturnType<typeof setInterval> | null = null;
  private _visibilityAttached = false;
  private _wsSub: WsSubscriptionController<GrowboxOverviewPayload>;

  private readonly _onVisibilityChange = (): void => {
    if (typeof document === "undefined" || document.hidden || !this.isConnected) return;
    this._nowMs = Date.now();
    if (this._shouldPollCamera()) {
      this._camTick += 1;
    }
  };

  declare private _config: OverviewCardConfig;
  declare private _data: GrowboxOverviewPayload | null;
  declare private _loading: boolean;
  declare private _error: string | null;
  declare private _nowMs: number;
  declare private _camTick: number;
  declare private _camErrorUrl: string | null;
  declare private _camLoadedUrl: string | null;
  declare private _camLoadedEntityId: string | null;
  declare private _camStale: boolean;
  declare private _alertsExpanded: boolean;

  constructor() {
    super();
    this._config = {};
    this._data = null;
    this._loading = false;
    this._error = null;
    this._nowMs = Date.now();
    this._camTick = 0;
    this._camErrorUrl = null;
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camStale = false;
    this._alertsExpanded = false;
    this._wsSub = new WsSubscriptionController<GrowboxOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_growbox_overview",
      fallbackType: "kraut_control/growbox_overview",
      onData: (payload) => {
        const nowClient = Date.now();
        const serverMs = payload.server_now_utc ? Date.parse(payload.server_now_utc) : Number.NaN;
        this._clockOffsetMs = Number.isFinite(serverMs) ? serverMs - nowClient : 0;
        this._data = payload;
        this._loading = false;
        this._error = null;
        this._retryAfterMs = 0;
        this._nowMs = nowClient;
        if ((payload.alerts?.length ?? 0) <= 1) {
          this._alertsExpanded = false;
        }
        if (payload.camera_entity_id !== this._camLoadedEntityId) {
          this._camLoadedUrl = null;
          this._camLoadedEntityId = null;
          this._camErrorUrl = null;
          this._camStale = false;
        }
        this._lastWatchKey = this._computeWatchKey();
        this._lastCamWatchKey = this._computeCameraWatchKey();
        this._syncTickTimer();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Date.now() + 30_000;
      },
    });
  }

  setConfig(config: OverviewCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    this._config = { ...(config || {}) };
    if (this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity) {
      this._data = null;
      this._clockOffsetMs = 0;
      this._alertsExpanded = false;
      this._camLoadedUrl = null;
      this._camLoadedEntityId = null;
      this._camStale = false;
    }
    this._lastWatchKey = "";
    this._lastCamWatchKey = "";
    this._error = null;
    this._retryAfterMs = 0;
    this._camErrorUrl = null;
    if (this._hass) {
      this._syncSubscription(true);
    }
    this._syncTickTimer();
  }

  set hass(hass: HomeAssistant | undefined) {
    this._hass = hass || null;
    if (!this._hass) {
      this._lastSubKey = "";
      this._wsSub.sync(null, "", {});
      return;
    }
    if (!this._data && !this._loading) {
      if (Date.now() < this._retryAfterMs) {
        return;
      }
      this._syncSubscription(false);
      return;
    }
    const syncStarted = this._syncSubscription(false);
    if (syncStarted) {
      return;
    }
    if (this._wsSub.isSubscribed) {
      // Subscribed mode receives live data pushes; only camera state/picture needs local re-render.
      const camWatchKey = this._computeCameraWatchKey();
      if (camWatchKey !== this._lastCamWatchKey) {
        this._lastCamWatchKey = camWatchKey;
        this.requestUpdate();
      }
      return;
    }
    const watchKey = this._computeWatchKey();
    if (watchKey !== this._lastWatchKey) {
      this._lastWatchKey = watchKey;
      void this._wsSub.refresh();
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return this._showsCamera() ? 6 : 4;
  }

  getGridOptions(): Record<string, unknown> {
    return { columns: "full", rows: "auto" };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    if (this._hass) {
      this._syncSubscription(false);
    }
    this._syncTickTimer();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._stopTickTimer();
  }

  private _lang(): string {
    if (this._config.language || this._hass?.locale?.language || this._hass?.language) {
      return resolveCardLang(this._hass, this._config.language);
    }
    return this._data?.language || "en";
  }

  private _serverNowMs(): number {
    return this._nowMs + this._clockOffsetMs;
  }

  private _t(key: OverviewCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(OVERVIEW_CARD_I18N, this._lang(), key, this._data?.labels, params);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._lang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
  }

  private _syncSubscription(forceRefresh: boolean): boolean {
    if (!this._hass) return false;
    const params = this._wsParams();
    const key = JSON.stringify(params);
    const keyChanged = key !== this._lastSubKey;
    this._lastSubKey = key;
    if (!this._data) {
      this._loading = true;
    }
    this._wsSub.sync(this._hass, key, params);
    // Avoid double-fetching when sync() just initiated a new subscription/fallback for keyChanged.
    if (forceRefresh && !keyChanged && !this._wsSub.isSubscribed) {
      void this._wsSub.refresh();
    }
    return keyChanged;
  }

  private _showsCamera(): boolean {
    return this._config.show_camera !== false && Boolean(this._data?.camera_entity_id);
  }

  private _shouldPollCamera(): boolean {
    if (!this._showsCamera()) return false;
    const isDarkGuarded = Boolean(
      this._data?.is_dark_period && this._data?.dark_period_light_leak_guard,
    );
    return shouldPollCameraPreview(this._data?.camera_entity_id, isDarkGuarded);
  }

  private _syncTickTimer(): void {
    const hasTimers = Boolean(this._data?.status?.timers?.length);
    const needsTick = this.isConnected && (hasTimers || this._shouldPollCamera());
    if (needsTick && this._tickInterval === null) {
      this._tickInterval = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        this._nowMs = Date.now();
        if (this._shouldPollCamera()) {
          this._camTick += 1;
        }
      }, _TIMER_TICK_MS);
      unrefTimer(this._tickInterval);
      if (typeof document !== "undefined" && !this._visibilityAttached) {
        document.addEventListener("visibilitychange", this._onVisibilityChange);
        this._visibilityAttached = true;
      }
    } else if (!needsTick && this._tickInterval !== null) {
      this._stopTickTimer();
    }
  }

  private _stopTickTimer(): void {
    if (this._tickInterval !== null) {
      clearInterval(this._tickInterval);
      this._tickInterval = null;
    }
    if (typeof document !== "undefined" && this._visibilityAttached) {
      document.removeEventListener("visibilitychange", this._onVisibilityChange);
      this._visibilityAttached = false;
    }
  }

  private _computeCameraWatchKey(): string {
    if (!this._showsCamera()) return "";
    const camEid = this._data?.camera_entity_id;
    const camSt = camEid ? this._hass?.states?.[camEid] : undefined;
    return `${camEid ?? ""}:${camSt?.state ?? ""}:${String(camSt?.attributes?.entity_picture ?? "")}`;
  }

  private _computeWatchKey(): string {
    const states = this._hass?.states;
    if (!states || !this._data?.found) return this._lang();
    const parts: string[] = [this._lang()];
    const e = this._data.entities;
    const watchIds = [
      e?.status,
      e?.temp,
      e?.rh,
      e?.vpd,
      e?.operating_mode,
      e?.growth_phase,
      e?.stability_score,
      this._data.light?.entity_id,
      this._data.drying?.entity_id,
      this._data.curing?.entity_id,
    ];
    for (const eid of watchIds) {
      if (eid) parts.push(`${eid}:${states[eid]?.state ?? ""}`);
    }
    if (this._data.alerts) {
      for (const alert of this._data.alerts) {
        if (alert.entity_id) {
          parts.push(`a:${alert.entity_id}:${states[alert.entity_id]?.state ?? ""}`);
        }
      }
    }
    if (this._data.status?.timers) {
      for (const timer of this._data.status.timers) {
        if (timer.entity_id) {
          parts.push(`t:${timer.entity_id}:${states[timer.entity_id]?.state ?? ""}`);
        }
      }
    }
    if (this._showsCamera()) {
      parts.push(`cam:${this._computeCameraWatchKey()}`);
    }
    return parts.join("|");
  }

  private _navigationPath(): string | undefined {
    const cfgPath = this._config.navigation_path?.trim();
    if (cfgPath) return cfgPath;
    const dataPath = this._data?.navigation_path?.trim();
    return dataPath || undefined;
  }

  private _handleOpenGrowbox(): void {
    const target = this._navigationPath();
    if (target) {
      navigateToLovelacePath(target);
      return;
    }
    const statusEid = this._data?.entities?.status;
    if (statusEid) {
      dispatchMoreInfo(this, statusEid);
    }
  }

  private _handleMoreInfo(entityId: string | null | undefined): void {
    if (!entityId) return;
    dispatchMoreInfo(this, entityId);
  }

  private _handleAlertClick(alert: OverviewAlertItem): void {
    const navPath = resolveOverviewAlertNavPath(alert, this._config.navigation_path);
    if (navPath) {
      navigateToLovelacePath(navPath);
      return;
    }
    if (alert.entity_id) {
      dispatchMoreInfo(this, alert.entity_id);
      return;
    }
    this._handleOpenGrowbox();
  }

  private _handleRetry(): void {
    this._error = null;
    this._retryAfterMs = 0;
    this._lastSubKey = "";
    this._loading = true;
    this._wsSub.sync(null, "", {});
    this._syncSubscription(false);
  }

  private _renderSkeleton(): TemplateResult {
    return html`
      <ha-card class="is-chrome-state" aria-busy="true" aria-label=${this._t("loading")}>
        <div class="kc-skeleton">
          <div class="kc-skel-row">
            <div class="kc-skel-box" style="width: 48%; height: 18px;"></div>
            <div class="kc-skel-box" style="width: 24%; height: 18px;"></div>
          </div>
          <div class="kc-skel-box" style="width: 72%; height: 22px;"></div>
          <div class="kc-skel-box" style="width: 100%; height: 42px;"></div>
          <div class="ov-kpi-grid">
            <div class="kc-skel-box" style="height: 64px;"></div>
            <div class="kc-skel-box" style="height: 64px;"></div>
            <div class="kc-skel-box" style="height: 64px;"></div>
          </div>
        </div>
      </ha-card>
    `;
  }

  private _toggleAlertsExpanded(): void {
    this._alertsExpanded = !this._alertsExpanded;
  }

  private _alertActionTitle(alert: OverviewAlertItem, navPath: string | undefined): string {
    if (alert.kind === "lung_room_mold_risk" && navPath) {
      return this._t("open_lung_rooms");
    }
    if (alert.kind === "carbon_filter_replace" && navPath) {
      return this._t("open_run_journal");
    }
    if (navPath) {
      return this._t("open_growbox", { growbox: this._data?.growbox || "" });
    }
    if (alert.entity_id) {
      return this._t("open_details");
    }
    return this._t("open_growbox", { growbox: this._data?.growbox || "" });
  }

  private _renderAlertItem(
    alert: OverviewAlertItem,
    isPrimary: boolean,
    extraAlerts: readonly OverviewAlertItem[],
  ): TemplateResult {
    const icon = resolveOverviewAlertIcon(alert.kind);
    const navPath = resolveOverviewAlertNavPath(alert, this._config.navigation_path);
    const alertTitleAttr = this._alertActionTitle(alert, navPath);
    const routesToView = Boolean(navPath || !alert.entity_id);
    const extraCount = extraAlerts.length;
    const hasHiddenError = extraAlerts.some((a) => a.severity === "error");
    const hiddenTitles = extraAlerts.map((a) => a.title).join(" · ");
    const toggleLabel = this._alertsExpanded
      ? this._t("alerts_less")
      : this._t("alerts_more", { count: extraCount });
    const toggleAriaLabel =
      !this._alertsExpanded && hiddenTitles ? `${toggleLabel}: ${hiddenTitles}` : toggleLabel;

    return html`
      <div
        class="ov-alert-wrap sev-${alert.severity}"
        data-alert-primary=${isPrimary ? alert.kind : nothing}
        data-alert-item=${alert.kind}
      >
        <button
          type="button"
          class="ov-alert-main"
          title=${alertTitleAttr}
          @click=${() => this._handleAlertClick(alert)}
        >
          <ha-icon class="ov-alert-icon" icon=${icon} aria-hidden="true"></ha-icon>
          <span class="ov-alert-text">
            <span class="ov-alert-title">${alert.title}</span>
            ${alert.detail ? html`<span class="ov-alert-detail">${alert.detail}</span>` : nothing}
          </span>
          ${
            !isPrimary || extraCount === 0
              ? html`<ha-icon
                  class="ov-alert-affordance"
                  icon=${routesToView ? "mdi:arrow-right" : "mdi:open-in-new"}
                  aria-hidden="true"
                ></ha-icon>`
              : nothing
          }
        </button>
        ${
          isPrimary && extraCount > 0
            ? html`<button
                type="button"
                class="ov-alert-more ${hasHiddenError ? "has-error" : ""} ov-tabular"
                data-alerts-more=${String(extraCount)}
                aria-expanded=${this._alertsExpanded ? "true" : "false"}
                aria-controls="ov-alert-overflow"
                aria-label=${toggleAriaLabel}
                title=${this._alertsExpanded ? toggleLabel : hiddenTitles || toggleLabel}
                @click=${this._toggleAlertsExpanded}
              >
                ${toggleLabel}
              </button>`
            : nothing
        }
      </div>
    `;
  }

  private _renderAlertStrip(alerts: readonly OverviewAlertItem[]): TemplateResult | typeof nothing {
    if (alerts.length === 0) return nothing;
    const primary = alerts[0];
    const extra = alerts.slice(1);

    return html`
      <div
        class="ov-alert-stack"
        role="status"
        aria-live="polite"
        aria-label=${this._t("alerts_region_label")}
      >
        ${this._renderAlertItem(primary, true, extra)}
        ${
          this._alertsExpanded && extra.length > 0
            ? html`<div id="ov-alert-overflow" class="ov-alert-overflow">
                ${extra.map((item) => this._renderAlertItem(item, false, []))}
              </div>`
            : nothing
        }
      </div>
    `;
  }

  private _renderMetricTile(
    metric: "temp" | "rh" | "vpd",
    item: OverviewMetricPayload,
    lang: string,
  ): TemplateResult {
    const labelKey: OverviewCardI18nKey =
      metric === "temp" ? "kpi_temp" : metric === "rh" ? "kpi_rh" : "kpi_vpd";
    const statusKey = `status_${item.status}` as OverviewCardI18nKey;
    const statusIcon = overviewMetricStatusIcon(item.status);
    const valStr =
      item.status === "unavailable" ? "—" : formatOverviewMetricValue(metric, item.value, lang);
    const bandParts = formatOverviewTargetBandParts(metric, item.target_band, lang);
    const bandStr = bandParts ? `${bandParts.range}${bandParts.unit}` : null;

    let targetContent: TemplateResult | string;
    let targetAria: string;
    if (item.status === "above_ceiling" && item.hard_max != null) {
      const maxStr = this._t("target_max", { max: formatCompactBound(item.hard_max, 1, lang) });
      if (bandParts && bandStr) {
        targetContent = html`<span class="ov-kpi-ceil-band"
            >${bandParts.range}<span class="ov-kpi-target-unit">${bandParts.unit}</span></span
          ><span class="ov-kpi-ceil-sep"> · </span><span class="ov-kpi-ceil-max">${maxStr}</span>`;
        targetAria = `${bandStr}, ${maxStr}`;
      } else {
        targetContent = maxStr;
        targetAria = maxStr;
      }
    } else if (bandParts && bandStr) {
      targetContent = html`${bandParts.range}<span class="ov-kpi-target-unit">${bandParts.unit}</span>`;
      targetAria = bandStr;
    } else if (item.status === "unavailable") {
      targetContent = this._t("status_unavailable");
      targetAria = targetContent;
    } else {
      targetContent = this._t("status_neutral");
      targetAria = targetContent;
    }

    const metricLabel = this._t(labelKey);
    const statusLabel = this._t(statusKey);

    return html`
      <button
        type="button"
        class="ov-kpi is-${item.status}"
        data-kpi=${metric}
        data-kpi-status=${item.status}
        ?disabled=${!item.entity_id}
        title=${item.entity_id ? `${metricLabel}: ${statusLabel} — ${this._t("open_details")}` : `${metricLabel}: ${statusLabel}`}
        aria-label=${`${metricLabel} ${valStr}, ${statusLabel}, ${targetAria}`}
        @click=${() => this._handleMoreInfo(item.entity_id)}
      >
        <span class="ov-kpi-top">
          <span class="ov-kpi-label">${metricLabel}</span>
          ${
            statusIcon
              ? html`<ha-icon
                  class="ov-kpi-status-icon is-${item.status}"
                  icon=${statusIcon}
                  aria-hidden="true"
                ></ha-icon>`
              : nothing
          }
        </span>
        <span class="ov-kpi-val ov-tabular">${valStr}</span>
        <span class="ov-kpi-target ov-tabular">${targetContent}</span>
      </button>
    `;
  }

  private _renderCuringFooterBtn(
    cur: NonNullable<GrowboxOverviewPayload["curing"]>,
    lang: string,
  ): TemplateResult {
    const jarLabel =
      cur.container_count === 1
        ? this._t("curing_jar_singular")
        : this._t("curing_jar_plural", { count: cur.container_count });
    const rhRange = formatOverviewCuringRange(cur.min_rh_pct, cur.max_rh_pct, lang);
    const curingText = rhRange ? `${jarLabel} · ${rhRange}` : jarLabel;
    const hasReadings = cur.min_rh_pct != null || cur.max_rh_pct != null;
    const toneCls = cur.burp_needed_count > 0 ? "is-burp" : hasReadings ? "is-ok" : "is-unavail";
    return html`
      <button
        type="button"
        class="ov-meta-btn ov-meta-curing ${toneCls} ov-tabular"
        data-meta="curing"
        ?disabled=${!cur.entity_id}
        title=${cur.entity_id ? this._t("open_details") : ""}
        @click=${() => this._handleMoreInfo(cur.entity_id)}
      >
        <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
        <span>${curingText}</span>
        ${
          cur.entity_id
            ? html`<ha-icon class="ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
            : nothing
        }
      </button>
    `;
  }

  private _renderMetaFooter(data: GrowboxOverviewPayload, lang: string): TemplateResult {
    let leftSlot: TemplateResult | typeof nothing = nothing;
    // During Curing, prefer curing jars over the locked-off grow light unless the lamp is unexpectedly ON.
    const preferCuringOverLight =
      data.phase === "curing" &&
      Boolean(data.curing && data.curing.container_count > 0) &&
      !(data.light && !data.light.unavailable && data.light.is_on);

    if (data.drying) {
      const dry = data.drying;
      const isReady = dry.equilibrium_ready;
      const dryText = isReady
        ? this._t("drying_ready")
        : this._t("drying_eq", {
            hours: formatOverviewHours(dry.equilibrium_hours, lang),
            target: formatOverviewHours(dry.equilibrium_target_hours, lang),
          });
      leftSlot = html`
        <button
          type="button"
          class="ov-meta-btn ov-meta-drying ${isReady ? "is-ready" : "is-holding"} ov-tabular"
          data-meta="drying"
          ?disabled=${!dry.entity_id}
          title=${dry.entity_id ? this._t("open_details") : ""}
          @click=${() => this._handleMoreInfo(dry.entity_id)}
        >
          <ha-icon
            icon=${isReady ? "mdi:check-decagram-outline" : "mdi:scale-balance"}
            aria-hidden="true"
          ></ha-icon>
          <span>${dryText}</span>
          ${
            dry.entity_id
              ? html`<ha-icon class="ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      `;
    } else if (preferCuringOverLight && data.curing) {
      leftSlot = this._renderCuringFooterBtn(data.curing, lang);
    } else if (data.light) {
      const lt = data.light;
      const isOffDuringDay = !lt.unavailable && !lt.is_on && lt.scheduled_is_on === true;
      const stateCls = lt.unavailable
        ? "is-unavail"
        : lt.is_on
          ? "is-on"
          : isOffDuringDay
            ? "is-off"
            : "is-dark";
      const icon = lt.unavailable
        ? "mdi:lightbulb-alert-outline"
        : lt.is_on
          ? "mdi:white-balance-sunny"
          : isOffDuringDay
            ? "mdi:lightbulb-off-outline"
            : "mdi:weather-night";
      const text = lt.unavailable
        ? this._t("light_unavailable")
        : lt.is_on
          ? lt.is_dimmable && lt.level_pct != null
            ? this._t("light_on_pct", { pct: Math.round(lt.level_pct) })
            : this._t("light_on")
          : isOffDuringDay
            ? this._t("light_off")
            : this._t("light_dark");
      leftSlot = html`
        <button
          type="button"
          class="ov-meta-btn ov-meta-light ${stateCls} ov-tabular"
          data-meta="light"
          ?disabled=${!lt.entity_id}
          title=${lt.entity_id ? this._t("open_details") : ""}
          @click=${() => this._handleMoreInfo(lt.entity_id)}
        >
          <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
          <span>${text}</span>
          ${
            lt.entity_id
              ? html`<ha-icon class="ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      `;
    } else if (data.curing && data.curing.container_count > 0) {
      leftSlot = this._renderCuringFooterBtn(data.curing, lang);
    }

    const stabTone = stabilityTone(data.stability_level ?? undefined);
    const stabIcon = overviewStabilityIcon(stabTone);
    const stabPct = formatOverviewWholePct(data.stability_current_pct, lang);
    const stabEid = data.entities?.stability_score;

    return html`
      <div class="ov-meta-row">
        ${leftSlot}
        <button
          type="button"
          class="ov-meta-btn ov-meta-stability ov-tabular"
          data-meta="stability"
          ?disabled=${!stabEid}
          title=${stabEid ? this._t("open_details") : ""}
          @click=${() => this._handleMoreInfo(stabEid)}
        >
          <ha-icon class="ov-stab-icon is-${stabTone}" icon=${stabIcon} aria-hidden="true"></ha-icon>
          <span>${this._t("stability_label", { pct: stabPct })}</span>
          ${
            stabEid
              ? html`<ha-icon class="ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      </div>
    `;
  }

  private _renderCameraPreview(data: GrowboxOverviewPayload): TemplateResult | typeof nothing {
    if (this._config.show_camera === false) return nothing;
    const camEid = data.camera_entity_id;
    if (!camEid) return nothing;
    const camState = this._hass?.states?.[camEid];
    const isDarkGuarded = Boolean(data.is_dark_period && data.dark_period_light_leak_guard);
    const refreshTick = shouldPollCameraPreview(camEid, isDarkGuarded) ? this._camTick : 0;
    const url = resolveCameraPreviewUrl(camState, refreshTick);
    const hasFallbackFrame = Boolean(this._camLoadedUrl) && this._camLoadedEntityId === camEid;
    const failedCurrent = Boolean(url) && url === this._camErrorUrl;
    const growboxName = data.growbox || "";

    if (!url || (failedCurrent && !hasFallbackFrame)) {
      const unavailAria = growboxName
        ? `${this._t("camera_unavailable")} · ${growboxName}, ${this._t("open_details")}`
        : `${this._t("camera_unavailable")}, ${this._t("open_details")}`;
      return html`
        <button
          type="button"
          class="ov-camera-unavail"
          data-camera-preview="unavailable"
          title=${this._t("open_details")}
          aria-label=${unavailAria}
          @click=${() => this._handleMoreInfo(camEid)}
        >
          <ha-icon icon="mdi:camera-off-outline" aria-hidden="true"></ha-icon>
          <span>${this._t("camera_unavailable")}</span>
        </button>
      `;
    }

    // Keep the last successfully loaded frame on transient refresh failure to avoid 128-180px CLS.
    const activeUrl = failedCurrent && this._camLoadedUrl ? this._camLoadedUrl : url;
    const baseCameraLabel = growboxName
      ? this._t("open_camera_growbox", { growbox: growboxName })
      : this._t("open_camera");
    const pillStates: string[] = [];
    if (this._camStale) pillStates.push(this._t("camera_stale"));
    if (isDarkGuarded) pillStates.push(this._t("camera_dark_period"));
    const cameraAriaLabel =
      pillStates.length > 0 ? `${baseCameraLabel} (${pillStates.join(" · ")})` : baseCameraLabel;

    return html`
      <button
        type="button"
        class="ov-camera-btn"
        data-camera-preview="live"
        title=${baseCameraLabel}
        aria-label=${cameraAriaLabel}
        @click=${() => this._handleMoreInfo(camEid)}
      >
        <img
          class="ov-camera-img"
          src=${activeUrl}
          alt=""
          loading="lazy"
          @load=${() => {
            // Only clear stale state when the live target URL itself loaded (not the cached fallback).
            if (!failedCurrent) {
              this._camLoadedUrl = activeUrl;
              this._camLoadedEntityId = camEid;
              this._camStale = false;
            }
          }}
          @error=${() => {
            if (failedCurrent) {
              // Fallback frame itself failed (e.g. expired HA camera token) -> degrade honestly.
              this._camLoadedUrl = null;
              this._camLoadedEntityId = null;
              this._camStale = false;
              return;
            }
            this._camErrorUrl = url;
            if (hasFallbackFrame) {
              this._camStale = true;
            }
          }}
        />
        ${
          this._camStale
            ? html`<span class="ov-camera-pill" data-camera-stale="true" aria-hidden="true">
                <ha-icon icon="mdi:camera-timer"></ha-icon>
                <span>${this._t("camera_stale")}</span>
              </span>`
            : isDarkGuarded
              ? html`<span class="ov-camera-pill" data-camera-dark="true" aria-hidden="true">
                  <ha-icon icon="mdi:weather-night"></ha-icon>
                  <span>${this._t("camera_dark_period")}</span>
                </span>`
              : nothing
        }
        <span class="ov-camera-badge" aria-hidden="true">
          <ha-icon icon="mdi:video-outline"></ha-icon>
        </span>
      </button>
    `;
  }

  protected override render(): TemplateResult {
    if (this._loading && !this._data) {
      return this._renderSkeleton();
    }

    if (this._error && !this._data) {
      return html`
        <ha-card class="is-chrome-state">
          <div class="kc-error-box" role="alert">
            <span class="kc-error-msg">
              <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
              <span>${this._t("load_error")} ${this._error}</span>
            </span>
            <button
              type="button"
              class="kc-retry-btn"
              data-action="retry"
              @click=${this._handleRetry}
            >
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              ${this._t("retry")}
            </button>
          </div>
        </ha-card>
      `;
    }

    const data = this._data;
    if (!data?.found || !data.status || !data.metrics) {
      return html`
        <ha-card class="is-chrome-state">
          <div class="kc-empty-state">
            <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
            <span>${data?.empty_message || this._t("not_found")}</span>
          </div>
        </ha-card>
      `;
    }

    const lang = this._lang();
    const statusLabels = resolveCardLabels(STATUS_CARD_I18N, lang);
    const pres = resolveStatusPresentation(data.status.state);
    const alerts = data.alerts ?? [];
    const effectiveTone = resolveOverviewCardTone(pres.tone, alerts);
    const prio = formatPriorityBadge(data.status.priority);
    const prioTip = prio
      ? (statusLabels as Readonly<Record<string, string>>)[`prio_${prio.toLowerCase()}`] || ""
      : "";

    const manualOverrideNames = data.status.manual_override_names ?? [];
    const rawSubtitle =
      data.status.state === "advisor_observing" && data.status.advisor_recommendation
        ? data.status.advisor_recommendation
        : data.status.state === "manual_override" && manualOverrideNames.length > 0
          ? `${statusLabels.held_prefix} ${manualOverrideNames.join(", ")}`
          : data.status.reason;
    const subtitle =
      rawSubtitle && !isRedundantSubtitle(data.status.label, rawSubtitle) ? rawSubtitle : "";

    const timers = resolveOverviewTimers(
      data.status.timers ?? [],
      this._serverNowMs(),
      statusLabels,
    );
    const excludedCount = data.status.excluded_actuators_count ?? 0;
    const excludedNames = data.status.excluded_actuator_names ?? [];
    const phaseColor = phaseAccentColor(data.phase);
    const growboxName = data.growbox || "";
    const phaseLabel = data.phase_label || data.phase || "";
    const statusEid = data.entities?.status;
    const mode = data.operating_mode || "standby";

    return html`
      <ha-card
        class="tone-${effectiveTone} state-tone-${pres.tone}"
        style="--ov-phase-color: ${phaseColor};"
      >
        <div class="ov-stack">
          <div class="ov-head-block">
            <button
              type="button"
              class="ov-head-btn"
              data-action="open-growbox"
              title=${this._t("open_growbox", { growbox: growboxName })}
              @click=${this._handleOpenGrowbox}
            >
              <span class="ov-head-main">
                <span class="ov-head-title-wrap">
                  <ha-icon class="ov-tent-icon" icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                  <span class="ov-title" role="heading" aria-level="2">${growboxName}</span>
                </span>
                <span class="ov-context-row">
                  <span class="ov-phase-pill" data-phase=${data.phase || ""} title=${phaseLabel}>
                    <span class="ov-phase-dot" aria-hidden="true"></span>
                    <span class="ov-phase-text">${phaseLabel}</span>
                    <span class="ov-phase-day ov-tabular"
                      >· ${this._t("day_short", { day: data.phase_day ?? 1 })}</span
                    >
                  </span>
                  <span class="ov-mode-pill mode-${mode}" data-mode=${mode}>
                    <ha-icon icon=${operatingModeIcon(mode)} aria-hidden="true"></ha-icon>
                    <span>${data.operating_mode_label || mode}</span>
                  </span>
                </span>
              </span>
              <ha-icon class="ov-chevron" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
            </button>
          </div>

          ${this._renderAlertStrip(alerts)}

          <div class="ov-status-row ${subtitle ? "" : "is-single-line"}">
            <button
              type="button"
              class="ov-status-btn"
              data-action="status-details"
              ?disabled=${!statusEid}
              title=${statusEid ? this._t("open_details") : ""}
              @click=${() => this._handleMoreInfo(statusEid)}
            >
              <span class="ov-status-icon" aria-hidden="true">
                <ha-icon icon=${pres.icon}></ha-icon>
              </span>
              <span class="ov-status-text">
                <span class="ov-status-title-line">
                  <span class="ov-status-title">${data.status.label}</span>
                  ${
                    statusEid
                      ? html`<ha-icon
                          class="ov-drill-icon"
                          icon="mdi:open-in-new"
                          aria-hidden="true"
                        ></ha-icon>`
                      : nothing
                  }
                </span>
                ${subtitle ? html`<span class="ov-status-reason">${subtitle}</span>` : nothing}
              </span>
            </button>
            ${
              prio
                ? html`<span class="ov-prio prio-${prio.toLowerCase()} ov-tabular">
                    <span class="ov-prio-dot" aria-hidden="true"></span>
                    <span>${prio}</span>
                    ${
                      prioTip
                        ? html`<kc-tooltip label=${prio} text=${prioTip}></kc-tooltip>`
                        : nothing
                    }
                  </span>`
                : nothing
            }
          </div>

          ${
            timers.length > 0 || excludedCount > 0
              ? html`<div class="ov-override-chips">
                  ${timers.map((timer) =>
                    timer.entityId
                      ? html`<button
                          type="button"
                          class="ov-chip kind-${timer.kind} ov-tabular"
                          data-timer-kind=${timer.kind}
                          title=${this._t("open_details")}
                          @click=${() => this._handleMoreInfo(timer.entityId)}
                        >
                          <ha-icon icon=${timer.icon} aria-hidden="true"></ha-icon>
                          <span>${timer.label} · ${timer.remainingLabel}</span>
                          <ha-icon
                            class="ov-drill-icon"
                            icon="mdi:open-in-new"
                            aria-hidden="true"
                          ></ha-icon>
                        </button>`
                      : html`<span
                          class="ov-chip kind-${timer.kind} ov-tabular"
                          data-timer-kind=${timer.kind}
                        >
                          <ha-icon icon=${timer.icon} aria-hidden="true"></ha-icon>
                          <span>${timer.label} · ${timer.remainingLabel}</span>
                        </span>`,
                  )}
                  ${
                    excludedCount > 0
                      ? html`<span class="ov-chip ov-tabular" data-paused-count=${String(excludedCount)}>
                          <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
                          <span
                            >${statusLabels.paused_devices.replace(
                              "{count}",
                              String(excludedCount),
                            )}</span
                          >
                          ${
                            excludedNames.length > 0
                              ? html`<kc-tooltip
                                  label=${statusLabels.paused_devices_label}
                                  text=${excludedNames.join(", ")}
                                ></kc-tooltip>`
                              : nothing
                          }
                        </span>`
                      : nothing
                  }
                </div>`
              : nothing
          }

          <div class="ov-kpi-grid">
            ${this._renderMetricTile("temp", data.metrics.temp, lang)}
            ${this._renderMetricTile("rh", data.metrics.rh, lang)}
            ${this._renderMetricTile("vpd", data.metrics.vpd, lang)}
          </div>

          ${this._renderMetaFooter(data, lang)}
          ${this._renderCameraPreview(data)}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-overview-card", KrautControlOverviewCard);

registerCustomCard({
  type: "kraut-control-overview-card",
  name: "KrautControl Growbox Overview",
  description:
    "Mission-Control growbox summary with 1-tap navigation, read-only phase & mode context, integrated P0/P1 alerts, target-band colored climate KPIs, light/stability footer, and optional camera preview.",
  preview: true,
});
