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

import "../../components/priority_badge.ts";
import { KC_STATUS_CHIPS_STYLES, renderStatusContextChips } from "../../components/status_chips.ts";
import "../../components/tooltip.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { JournalMediaLoader } from "../../controllers/media_loader.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import {
  OVERVIEW_CARD_I18N,
  type OverviewCardI18nKey,
} from "../../generated/i18n/overview_card.ts";
import { STATUS_CARD_I18N } from "../../generated/i18n/status_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatDashSep } from "../../shared/format.ts";
import {
  KC_ALERT_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_KPI_TILE_STYLES,
  KC_STATUS_TONE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
  GrowboxOverviewPayload,
  HomeAssistant,
  OverviewAlertItem,
  OverviewMetricPayload,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  dispatchMoreInfo,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  formatCompactBound,
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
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
  resolveActionHintChip,
  resolveCameraPreviewUrl,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveOverviewAlertIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewCardTone,
  resolveOverviewTimers,
  resolveStatusPresentation,
  shouldPollCameraPreview,
  splitTrailingWordForWrap,
  stabilityTone,
} from "./helpers.ts";
import { OVERVIEW_CARD_STYLES } from "./styles.ts";

export type { OverviewCardConfig, ResolvedOverviewTimer };
export {
  formatCompactBound,
  formatOverviewCuringRange,
  formatOverviewHours,
  formatOverviewMetricValue,
  formatOverviewTargetBandParts,
  formatOverviewWholePct,
  operatingModeIcon,
  overviewMetricStatusIcon,
  overviewStabilityIcon,
  resolveCameraPreviewUrl,
  resolveOverviewAlertIcon,
  resolveOverviewAlertNavPath,
  resolveOverviewCardTone,
  resolveOverviewTimers,
  shouldPollCameraPreview,
};

const _TIMER_TICK_MS = 30_000;

export class KrautControlOverviewCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_STATUS_TONE_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_STATUS_CHIPS_STYLES,
    KC_KPI_TILE_STYLES,
    OVERVIEW_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _nowMs: { state: true },
    _camTick: { state: true },
    _camErrorUrl: { state: true },
    _camLoadedUrl: { state: true },
    _camLoadedEntityId: { state: true },
    _camStale: { state: true },
    _mediaUrls: { state: true },
    _darkSnapFailedPath: { state: true },
    _alertsExpanded: { state: true },
  };

  static getStubConfig(): OverviewCardConfig {
    return cardMeta("kraut-control-overview-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-overview-card");
  }

  private _lastCamWatchKey = "";
  private _lastCameraEntityId: string | null = null;
  private _darkSnapRetriedPath: string | null = null;
  private readonly _tickInterval = new IntervalController(this);
  private readonly _media: JournalMediaLoader;
  private readonly _widget: WidgetDataController<GrowboxOverviewPayload>;

  declare private _config: OverviewCardConfig;
  declare private _nowMs: number;
  declare private _camTick: number;
  declare private _camErrorUrl: string | null;
  declare private _camLoadedUrl: string | null;
  declare private _camLoadedEntityId: string | null;
  declare private _camStale: boolean;
  declare private _mediaUrls: Record<string, string>;
  declare private _darkSnapFailedPath: string | null;
  declare private _alertsExpanded: boolean;

  constructor() {
    super();
    this._config = {};
    this._nowMs = Date.now();
    this._camTick = 0;
    this._camErrorUrl = null;
    this._camLoadedUrl = null;
    this._camLoadedEntityId = null;
    this._camStale = false;
    this._mediaUrls = {};
    this._darkSnapFailedPath = null;
    this._alertsExpanded = false;
    this._media = new JournalMediaLoader({
      getHass: () => this._widget.hass,
      isConnected: () => this.isConnected,
      getShadowRoot: () => this.shadowRoot,
      getProtectedPath: () => this._widget.data?.last_snapshot_url || null,
      getMediaUrls: () => this._mediaUrls,
      setMediaUrls: (urls) => {
        this._mediaUrls = urls;
      },
      onMediaFailedChange: () => {
        this.requestUpdate();
      },
    });
    this._widget = new WidgetDataController<GrowboxOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_growbox_overview",
      fallbackType: "kraut_control/growbox_overview",
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload, receivedAtMs) => {
        this._nowMs = receivedAtMs;
        if ((payload.alerts?.length ?? 0) <= 1) {
          this._alertsExpanded = false;
        }
        const nextCamEid = payload.camera_entity_id ?? null;
        const isDarkGuarded = Boolean(
          payload.is_dark_period && payload.dark_period_light_leak_guard,
        );
        const camChanged = nextCamEid !== this._lastCameraEntityId;
        this._lastCameraEntityId = nextCamEid;
        // Track configured camera_entity_id separately from _camLoadedEntityId so a failing
        // initial load does not reset _camErrorUrl on every 30s push and cause 110px CLS flicker.
        if (camChanged || isDarkGuarded) {
          this._camLoadedUrl = null;
          this._camLoadedEntityId = null;
          this._camErrorUrl = null;
          this._camStale = false;
        }
        if (isDarkGuarded) {
          const snapUrl = payload.last_snapshot_url || null;
          if (this._darkSnapFailedPath && this._darkSnapFailedPath !== snapUrl) {
            this._darkSnapFailedPath = null;
            this._darkSnapRetriedPath = null;
          }
          this._hydrateDarkSnapshot(payload);
        } else {
          this._darkSnapFailedPath = null;
          this._darkSnapRetriedPath = null;
          this._media.teardown();
        }
        this._lastCamWatchKey = this._computeCameraWatchKey();
        this._syncTickTimer();
      },
      onSubscribedHass: () => {
        // Subscribed mode receives live data pushes; only live camera state/picture needs re-render.
        const camWatchKey = this._computeCameraWatchKey();
        if (camWatchKey !== this._lastCamWatchKey) {
          this._lastCamWatchKey = camWatchKey;
          this.requestUpdate();
        }
      },
      onFallbackHass: () => {
        // Handle camera token/state changes locally without triggering redundant backend WS fetches.
        const camWatchKey = this._computeCameraWatchKey();
        if (camWatchKey !== this._lastCamWatchKey) {
          this._lastCamWatchKey = camWatchKey;
          this.requestUpdate();
        }
        return false;
      },
    });
  }

  setConfig(config: OverviewCardConfig): void {
    const prevGrowbox = this._config.growbox;
    const prevEntity = this._config.entity;
    const prevLanguage = this._config.language;
    const prevShowCamera = this._config.show_camera !== false;
    this._config = { ...(config || {}) };
    const targetChanged =
      this._config.growbox !== prevGrowbox || this._config.entity !== prevEntity;
    const langChanged = this._config.language !== prevLanguage;
    const nextShowCamera = this._config.show_camera !== false;
    if (targetChanged) {
      this._alertsExpanded = false;
      this._lastCameraEntityId = null;
      this._camLoadedUrl = null;
      this._camLoadedEntityId = null;
      this._camStale = false;
      this._camErrorUrl = null;
      this._darkSnapRetriedPath = null;
      this._darkSnapFailedPath = null;
      this._media.teardown();
    } else if (prevShowCamera && !nextShowCamera) {
      this._camErrorUrl = null;
      this._darkSnapRetriedPath = null;
      this._darkSnapFailedPath = null;
      this._media.teardown();
    } else if (!prevShowCamera && nextShowCamera) {
      this._camErrorUrl = null;
      this._darkSnapRetriedPath = null;
      this._darkSnapFailedPath = null;
      this._hydrateDarkSnapshot(this._widget.data);
    }
    this._lastCamWatchKey = "";
    this._widget.resetForConfig(targetChanged, false, {
      resync: targetChanged || langChanged,
    });
    this._syncTickTimer();
  }

  set hass(hass: HomeAssistant | undefined) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    if (!this._widget.data) {
      return this._config.show_camera === false
        ? 4
        : cardMeta("kraut-control-overview-card").cardSize;
    }
    return this._showsCamera() ? 6 : 4;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-overview-card").gridOptions };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    this._hydrateDarkSnapshot(this._widget.data);
    this._syncTickTimer();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._tickInterval.stop();
    this._media.teardown();
  }

  private _lang(): string {
    const hass = this._widget.hass;
    if (this._config.language || hass?.locale?.language || hass?.language) {
      return resolveCardLang(hass, this._config.language);
    }
    return this._widget.data?.language || "en";
  }

  private _serverNowMs(): number {
    return this._widget.serverNowMs(this._nowMs);
  }

  private _t(key: OverviewCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(OVERVIEW_CARD_I18N, this._lang(), key, params);
  }

  private _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = { language: this._lang() };
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.entity) params.entity_id = this._config.entity;
    return params;
  }

  private _showsCamera(): boolean {
    return this._config.show_camera !== false && Boolean(this._widget.data?.camera_entity_id);
  }

  private _shouldPollCamera(): boolean {
    if (!this._showsCamera()) return false;
    const data = this._widget.data;
    const isDarkGuarded = Boolean(data?.is_dark_period && data?.dark_period_light_leak_guard);
    return shouldPollCameraPreview(data?.camera_entity_id, isDarkGuarded);
  }

  private _hasActiveTimers(): boolean {
    const timers = this._widget.data?.status?.timers;
    if (!timers || timers.length === 0) return false;
    const nowMs = this._serverNowMs();
    return timers.some((timer) => {
      const endsAtMs = Date.parse(timer.ends_at_utc);
      return Number.isFinite(endsAtMs) && endsAtMs > nowMs;
    });
  }

  private _syncTickTimer(): void {
    const needsTick = this.isConnected && (this._hasActiveTimers() || this._shouldPollCamera());
    if (needsTick && !this._tickInterval.running) {
      const tick = (): void => {
        if (!this.isConnected) return;
        this._nowMs = Date.now();
        if (this._shouldPollCamera()) {
          this._camTick += 1;
        }
        if (!this._hasActiveTimers() && !this._shouldPollCamera()) {
          this._tickInterval.stop();
        }
      };
      this._tickInterval.ensure(tick, _TIMER_TICK_MS, {
        pauseWhenHidden: true,
        onVisible: tick,
      });
    } else if (!needsTick && this._tickInterval.running) {
      this._tickInterval.stop();
    }
  }

  private _hydrateDarkSnapshot(payload: GrowboxOverviewPayload | null): void {
    if (this._config.show_camera === false || !payload?.found) return;
    if (!payload.is_dark_period || !payload.dark_period_light_leak_guard) return;
    if (payload.last_snapshot_url) {
      this._media.enqueue(payload.last_snapshot_url, { priority: true });
    }
  }

  private _computeCameraWatchKey(): string {
    if (!this._showsCamera()) return "";
    const data = this._widget.data;
    // Never watch live camera entity_picture tokens during guarded flowering nights so HA's
    // periodic token rotation cannot trigger re-renders or live /api/camera_proxy fetches.
    if (data?.is_dark_period && data?.dark_period_light_leak_guard) {
      return "dark-guarded";
    }
    const camEid = data?.camera_entity_id;
    const camSt = camEid ? this._widget.hass?.states?.[camEid] : undefined;
    return `${camEid ?? ""}:${camSt?.state ?? ""}:${String(camSt?.attributes?.entity_picture ?? "")}`;
  }

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    if (!states || !data?.found) return this._lang();
    const parts: string[] = [this._lang()];
    const e = data.entities;
    const watchIds = [
      e?.status,
      e?.temp,
      e?.rh,
      e?.vpd,
      e?.operating_mode,
      e?.growth_phase,
      e?.stability_score,
      data.light?.entity_id,
      data.drying?.entity_id,
      data.curing?.entity_id,
    ];
    for (const eid of watchIds) {
      if (eid) parts.push(`${eid}:${states[eid]?.state ?? ""}`);
    }
    if (e?.status) {
      const attrs = states[e.status]?.attributes;
      if (attrs) {
        parts.push(
          `st:${String(attrs.status_reason ?? "")}:${String(attrs.active_priority ?? "")}:${String(attrs.climate_conflict ?? "")}:${String(attrs.excluded_actuators_count ?? "")}:${String(attrs.maintenance_pause_active ?? "")}:${String(attrs.manual_override_active ?? "")}:${String(attrs.inspection_light_active ?? "")}:${Array.isArray(attrs.limited_actuators) ? attrs.limited_actuators.length : 0}:${Array.isArray(attrs.action_hints) ? attrs.action_hints.length : 0}`,
        );
      }
    }
    if (data.light?.entity_id) {
      const brightness = states[data.light.entity_id]?.attributes?.brightness;
      if (brightness != null) {
        parts.push(`ltb:${String(brightness)}`);
      }
    }
    if (data.alerts) {
      for (const alert of data.alerts) {
        if (alert.entity_id) {
          parts.push(`a:${alert.entity_id}:${states[alert.entity_id]?.state ?? ""}`);
        }
      }
    }
    if (data.status?.timers) {
      for (const timer of data.status.timers) {
        if (timer.entity_id) {
          parts.push(`t:${timer.entity_id}:${states[timer.entity_id]?.state ?? ""}`);
        }
      }
    }
    return parts.join("|");
  }

  private _resolvedFieldGuidePath(data: GrowboxOverviewPayload): string | null | undefined {
    if ("field_guide_path" in this._config) {
      const raw = this._config.field_guide_path;
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    }
    if ("field_guide_path" in data) {
      const raw = data.field_guide_path;
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    }
    return undefined;
  }

  private _navigationPath(): string | undefined {
    const cfgPath = this._config.navigation_path?.trim();
    if (cfgPath) return cfgPath;
    const dataPath = this._widget.data?.navigation_path?.trim();
    return dataPath || undefined;
  }

  private _handleOpenGrowbox(): void {
    const target = this._navigationPath();
    if (target) {
      navigateToLovelacePath(target);
      return;
    }
    const statusEid = this._widget.data?.entities?.status;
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
          <div class="kc-kpi-grid ov-kpi-grid">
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

  private _headerActionKind(data: GrowboxOverviewPayload): "navigate" | "more-info" | "none" {
    if (this._navigationPath()) return "navigate";
    if (data.entities?.status) return "more-info";
    return "none";
  }

  private _alertActionTitle(
    alert: OverviewAlertItem,
    navPath: string | undefined,
    entityId: string | undefined,
  ): string | undefined {
    if (alert.kind === "lung_room_mold_risk" && navPath) {
      return this._t("open_lung_rooms");
    }
    if (alert.kind === "carbon_filter_replace" && navPath) {
      return this._t("open_run_journal");
    }
    if (navPath) {
      return this._t("open_growbox", { growbox: this._widget.data?.growbox || "" });
    }
    if (entityId) {
      return this._t("open_details");
    }
    return undefined;
  }

  private _renderAlertItem(
    alert: OverviewAlertItem,
    isPrimary: boolean,
    extraAlerts: readonly OverviewAlertItem[],
  ): TemplateResult {
    const icon = resolveOverviewAlertIcon(alert.kind);
    const alertNavPath = resolveOverviewAlertNavPath(alert, this._config.navigation_path);
    const effectiveNavPath =
      alertNavPath ?? (!alert.entity_id ? this._navigationPath() : undefined);
    const effectiveEntityId = !effectiveNavPath
      ? alert.entity_id || this._widget.data?.entities?.status || undefined
      : undefined;
    const hasAction = Boolean(effectiveNavPath || effectiveEntityId);
    const alertTitleAttr = this._alertActionTitle(alert, effectiveNavPath, effectiveEntityId);
    const routesToView = Boolean(effectiveNavPath);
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
        class="kc-alert-row ov-alert-wrap sev-${alert.severity}"
        data-alert-primary=${isPrimary ? alert.kind : nothing}
        data-alert-item=${alert.kind}
      >
        <button
          type="button"
          class="ov-alert-main"
          ?disabled=${!hasAction}
          title=${alertTitleAttr ?? nothing}
          @click=${() => this._handleAlertClick(alert)}
        >
          <ha-icon class="kc-alert-row-icon" icon=${icon} aria-hidden="true"></ha-icon>
          <span class="kc-alert-row-text">
            <span class="kc-alert-row-title">${alert.title}</span>
            ${alert.detail ? html`<span class="kc-alert-row-detail ov-alert-detail">${alert.detail}</span>` : nothing}
          </span>
          ${
            hasAction && (!isPrimary || extraCount === 0)
              ? html`<ha-icon
                  class="kc-alert-row-affordance ov-alert-affordance"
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
                class="kc-chip is-filter ov-alert-more ${hasHiddenError ? "has-error" : ""} kc-tabular"
                data-alerts-more=${String(extraCount)}
                aria-expanded=${this._alertsExpanded ? "true" : "false"}
                aria-controls=${this._alertsExpanded ? "ov-alert-overflow" : nothing}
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
        class="kc-alert-stack"
        role="status"
        aria-live="polite"
        aria-label=${this._t("alerts_region_label")}
      >
        ${this._renderAlertItem(primary, true, extra)}
        ${
          this._alertsExpanded && extra.length > 0
            ? html`<div id="ov-alert-overflow" class="kc-alert-stack ov-alert-overflow">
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
    const kpiAriaLabel =
      targetAria && targetAria !== statusLabel
        ? `${metricLabel} ${valStr}, ${statusLabel}, ${targetAria}`
        : `${metricLabel} ${valStr}, ${statusLabel}`;

    return html`
      <button
        type="button"
        class="kc-kpi-tile ov-kpi is-${item.status}"
        data-kpi=${metric}
        data-kpi-status=${item.status}
        ?disabled=${!item.entity_id}
        title=${item.entity_id ? `${metricLabel}: ${statusLabel}${formatDashSep(this._lang())}${this._t("open_details")}` : `${metricLabel}: ${statusLabel}`}
        aria-label=${kpiAriaLabel}
        @click=${() => this._handleMoreInfo(item.entity_id)}
      >
        <span class="kc-kpi-top ov-kpi-top">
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
        <span class="kc-kpi-val ov-kpi-val">${valStr}</span>
        <span class="ov-kpi-target kc-tabular">${targetContent}</span>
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
        class="ov-meta-btn ov-meta-curing ${toneCls} kc-tabular"
        data-meta="curing"
        ?disabled=${!cur.entity_id}
        title=${cur.entity_id ? this._t("open_details") : nothing}
        @click=${() => this._handleMoreInfo(cur.entity_id)}
      >
        <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
        <span>${curingText}</span>
        ${
          cur.entity_id
            ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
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
          class="ov-meta-btn ov-meta-drying ${isReady ? "is-ready" : "is-holding"} kc-tabular"
          data-meta="drying"
          ?disabled=${!dry.entity_id}
          title=${dry.entity_id ? this._t("open_details") : nothing}
          @click=${() => this._handleMoreInfo(dry.entity_id)}
        >
          <ha-icon
            icon=${isReady ? "mdi:check-decagram-outline" : "mdi:scale-balance"}
            aria-hidden="true"
          ></ha-icon>
          <span>${dryText}</span>
          ${
            dry.entity_id
              ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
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
          class="ov-meta-btn ov-meta-light ${stateCls} kc-tabular"
          data-meta="light"
          ?disabled=${!lt.entity_id}
          title=${lt.entity_id ? this._t("open_details") : nothing}
          @click=${() => this._handleMoreInfo(lt.entity_id)}
        >
          <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
          <span>${text}</span>
          ${
            lt.entity_id
              ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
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
          class="ov-meta-btn ov-meta-stability kc-tabular"
          data-meta="stability"
          ?disabled=${!stabEid}
          title=${stabEid ? this._t("open_details") : nothing}
          @click=${() => this._handleMoreInfo(stabEid)}
        >
          <ha-icon class="ov-stab-icon is-${stabTone}" icon=${stabIcon} aria-hidden="true"></ha-icon>
          <span>${this._t("stability_label", { pct: stabPct })}</span>
          ${
            stabEid
              ? html`<ha-icon class="kc-drill-icon ov-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </button>
      </div>
    `;
  }

  private _onDarkSnapshotError(snapshotPath: string): void {
    if (this._darkSnapRetriedPath === snapshotPath) {
      // Retry also failed (e.g. deleted file or broken signed URL) -> fall back to placeholder.
      this._darkSnapFailedPath = snapshotPath;
      return;
    }
    this._darkSnapRetriedPath = snapshotPath;
    this._media.onImageError(snapshotPath);
  }

  private _renderCameraPreview(data: GrowboxOverviewPayload): TemplateResult | typeof nothing {
    if (this._config.show_camera === false) return nothing;
    const camEid = data.camera_entity_id;
    if (!camEid) return nothing;
    const isDarkGuarded = Boolean(data.is_dark_period && data.dark_period_light_leak_guard);
    const growboxName = data.growbox || "";

    // Invariant #4: during guarded flowering dark periods, never load /api/camera_proxy/
    // or open live camera more-info; show only the latest stored snapshot or a calm placeholder.
    if (isDarkGuarded) {
      const snapshotPath = data.last_snapshot_url || null;
      const snapshotUrl =
        snapshotPath &&
        !this._media.hasFailed(snapshotPath) &&
        this._darkSnapFailedPath !== snapshotPath
          ? this._mediaUrls[snapshotPath]
          : undefined;
      const navPath = this._navigationPath();
      const canNavigate = Boolean(navPath);
      const darkLabel = this._t("camera_dark_protected");
      const openGrowboxLabel = growboxName
        ? this._t("open_growbox", { growbox: growboxName })
        : this._t("open_details");
      const darkAriaLabel = canNavigate ? `${darkLabel} · ${openGrowboxLabel}` : darkLabel;

      if (snapshotUrl && snapshotPath) {
        return html`
          <button
            type="button"
            class="ov-camera-btn is-dark-protected"
            data-camera-preview="dark-protected"
            ?disabled=${!canNavigate}
            title=${canNavigate ? openGrowboxLabel : darkLabel}
            aria-label=${darkAriaLabel}
            @click=${() => {
              if (canNavigate) this._handleOpenGrowbox();
            }}
          >
            <img
              class="ov-camera-img is-dark-snapshot"
              src=${snapshotUrl}
              alt=""
              loading="lazy"
              @error=${() => this._onDarkSnapshotError(snapshotPath)}
            />
            <span class="kc-chip is-compact ov-camera-pill" data-camera-dark="true" aria-hidden="true">
              <ha-icon icon="mdi:weather-night"></ha-icon>
              <span>${this._t("camera_dark_period")} · ${this._t("camera_last_snapshot")}</span>
            </span>
            ${
              canNavigate
                ? html`<span class="ov-camera-badge" aria-hidden="true">
                    <ha-icon icon="mdi:chevron-right"></ha-icon>
                  </span>`
                : nothing
            }
          </button>
        `;
      }

      return html`
        <button
          type="button"
          class="ov-camera-unavail ov-camera-dark-placeholder"
          data-camera-preview="dark-protected"
          ?disabled=${!canNavigate}
          title=${canNavigate ? openGrowboxLabel : darkLabel}
          aria-label=${darkAriaLabel}
          @click=${() => {
            if (canNavigate) this._handleOpenGrowbox();
          }}
        >
          <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
          <span data-camera-dark="true">${darkLabel}</span>
        </button>
      `;
    }

    const camState = this._widget.hass?.states?.[camEid];
    const refreshTick = shouldPollCameraPreview(camEid, false) ? this._camTick : 0;
    const url = resolveCameraPreviewUrl(camState, refreshTick);
    const hasFallbackFrame = Boolean(this._camLoadedUrl) && this._camLoadedEntityId === camEid;
    const failedCurrent = Boolean(url) && url === this._camErrorUrl;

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
    const cameraAriaLabel = this._camStale
      ? `${baseCameraLabel} (${this._t("camera_stale")})`
      : baseCameraLabel;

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
            ? html`<span class="kc-chip is-compact ov-camera-pill" data-camera-stale="true" aria-hidden="true">
                <ha-icon icon="mdi:camera-timer"></ha-icon>
                <span>${this._t("camera_stale")}</span>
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
    const data = this._widget.data;
    if (this._widget.loading && !data) {
      return this._renderSkeleton();
    }

    if (this._widget.error && !data) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardErrorBox({
            message: `${this._t("load_error")} ${this._widget.error}`,
            retryLabel: this._t("retry"),
            onRetry: this._widget.retry,
            retryAction: "retry",
          })}
        </ha-card>
      `;
    }

    if (!data?.found || !data.status || !data.metrics) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({
            icon: "mdi:greenhouse",
            message: data?.empty_message || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const lang = this._lang();
    const statusLabels = resolveCardLabels(STATUS_CARD_I18N, lang);
    const pres = resolveStatusPresentation(data.status.state);
    const alerts = data.alerts ?? [];
    const effectiveTone = resolveOverviewCardTone(pres.tone, alerts);
    const prio = formatPriorityBadge(data.status.priority);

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
    const conflictChip = resolveClimateConflictChip(data.status.climate_conflict, statusLabels);
    const limitedChip = resolveLimitedSettingsChip(data.status.limited_actuators, statusLabels);
    const actionHintChip = resolveActionHintChip(data.status.action_hints, statusLabels);
    const phaseColor = phaseAccentColor(data.phase);
    const growboxName = data.growbox || "";
    const phaseLabel = data.phase_label || data.phase || "";
    const statusEid = data.entities?.status;
    const mode = data.operating_mode || "standby";
    const headerAction = this._headerActionKind(data);
    const headerTitle =
      headerAction === "navigate"
        ? this._t("open_growbox", { growbox: growboxName })
        : headerAction === "more-info"
          ? this._t("open_details")
          : undefined;
    const { prefix: statusPrefix, tail: statusTail } = splitTrailingWordForWrap(data.status.label);

    return html`
      <ha-card
        class="tone-${effectiveTone} state-tone-${pres.tone}"
        style="--ov-phase-color: ${phaseColor};"
      >
        <div class="kc-stack ov-stack">
          <div class="ov-head-block">
            <h2 class="ov-head-heading">
              <button
                type="button"
                class="ov-head-btn"
                data-action="open-growbox"
                ?disabled=${headerAction === "none"}
                title=${headerTitle ?? nothing}
                @click=${this._handleOpenGrowbox}
              >
                <span class="ov-head-main">
                  <span class="ov-head-title-wrap">
                    <ha-icon class="ov-tent-icon" icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                    <span class="ov-title">${growboxName}</span>
                  </span>
                  <span class="ov-context-row">
                    <span class="kc-chip is-compact ov-phase-pill" data-phase=${data.phase || ""} title=${phaseLabel}>
                      <span class="ov-phase-dot" aria-hidden="true"></span>
                      <span class="ov-phase-text">${phaseLabel}</span>
                      <span class="ov-phase-day kc-tabular"
                        >· ${this._t("day_short", { day: data.phase_day ?? 1 })}</span
                      >
                    </span>
                    <span class="kc-chip is-compact ov-mode-pill mode-${mode}" data-mode=${mode}>
                      <ha-icon icon=${operatingModeIcon(mode)} aria-hidden="true"></ha-icon>
                      <span>${data.operating_mode_label || mode}</span>
                    </span>
                  </span>
                </span>
                ${
                  headerAction !== "none"
                    ? html`<ha-icon
                        class="ov-chevron ${headerAction === "more-info" ? "is-more-info" : ""}"
                        icon=${headerAction === "navigate" ? "mdi:chevron-right" : "mdi:open-in-new"}
                        aria-hidden="true"
                      ></ha-icon>`
                    : nothing
                }
              </button>
            </h2>
          </div>

          ${this._renderAlertStrip(alerts)}

          <div class="ov-status-row ${subtitle ? "" : "is-single-line"}">
            <button
              type="button"
              class="ov-status-btn"
              data-action="status-details"
              ?disabled=${!statusEid}
              title=${statusEid ? this._t("open_details") : nothing}
              @click=${() => this._handleMoreInfo(statusEid)}
            >
              <span class="ov-status-icon" aria-hidden="true">
                <ha-icon icon=${pres.icon}></ha-icon>
              </span>
              <span class="ov-status-text">
                <span class="ov-status-title-line">
                  <span class="ov-status-title"
                    >${statusPrefix}<span class="ov-title-tail"
                      >${statusTail}${
                        statusEid
                          ? html`<ha-icon
                              class="kc-drill-icon ov-drill-icon"
                              icon="mdi:open-in-new"
                              aria-hidden="true"
                            ></ha-icon>`
                          : nothing
                      }</span
                    ></span
                  >
                </span>
                ${subtitle ? html`<span class="ov-status-reason">${subtitle}</span>` : nothing}
              </span>
            </button>
            ${
              prio
                ? html`<kc-priority-badge
                    .priority=${prio}
                    .lang=${lang}
                    .fieldGuidePath=${this._resolvedFieldGuidePath(data)}
                  ></kc-priority-badge>`
                : nothing
            }
          </div>

          ${renderStatusContextChips({
            variant: "overview",
            conflictChip,
            limitedChip,
            actionHintChip,
            timers,
            excludedCount,
            excludedNames,
            labels: statusLabels,
            openDetailsTitle: this._t("open_details"),
            onOpenEntity: (entityId) => this._handleMoreInfo(entityId),
          })}

          <div class="kc-kpi-grid ov-kpi-grid">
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

registerCustomCard(cardMeta("kraut-control-overview-card").card);
