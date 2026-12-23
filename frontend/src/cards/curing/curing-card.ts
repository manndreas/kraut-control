/**
 * Live Drying & Curing Card (`custom:kraut-control-curing-card`).
 *
 * Replaces the scattered drying equilibrium & per-jar HA tile stack with one
 * Home Assistant-native card featuring:
 * - Top-first burp alert banner (`role="status" aria-live="polite"`) whenever
 *   any curing jar reaches its burp threshold,
 * - Drying 60/60 equilibrium readiness block (drying day, 24h passive stability
 *   progress bar with honest reset/waiting status, explanatory `<kc-tooltip>`,
 *   clickable 60/60 Temp/RH target-band chips, and next-step link when ready),
 * - Curing phase day/week context header with burping cadence guidance,
 * - Multi-container curing jar list with shared-scale 55%/58–62%/burp RH bullet
 *   gauges + legend, honest offline temperature chips, last-burped age, and
 *   WCAG AA pills,
 * - Focus-managed inline burp-container picker & preview bar (`Escape` cancels)
 *   writing via `kraut_control.add_journal_entry` (with `curing_container_ids`)
 *   and toast + optimistic card feedback,
 * - Real-time push updates via `kraut_control/subscribe_curing_overview`.
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { CURING_CARD_I18N, type CuringCardI18nKey } from "../../generated/i18n/curing_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatDashSep } from "../../shared/format.ts";
import {
  KC_ALERT_STYLES,
  KC_BULLET_GAUGE_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  CuringClimateCheck,
  CuringContainerPayload,
  CuringDryingPayload,
  CuringOverviewPayload,
  HomeAssistant,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  isGermanLang,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  buildBurpJournalNote,
  type CuringCardConfig,
  type CuringTone,
  computeCuringWeek,
  computeJarGauge,
  computeSharedJarScale,
  defaultBurpSelectionIds,
  EQUILIBRIUM_RESET_RH_MARGIN_PCT,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatRelativeBurpAge,
  formatTemp,
  hasRelativeBurpTimestamp,
  type JarGaugeGeometry,
  type JarGaugeScale,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
} from "./helpers.ts";
import { CURING_CARD_STYLES } from "./styles.ts";

export type { CuringCardConfig, CuringTone, JarGaugeGeometry, JarGaugeScale };
export {
  buildBurpJournalNote,
  computeCuringWeek,
  computeJarGauge,
  computeSharedJarScale,
  defaultBurpSelectionIds,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatDecimal,
  formatPercent,
  formatRelativeBurpAge,
  formatTemp,
  hasRelativeBurpTimestamp,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
};

const _AGE_TICK_MS = 60_000;
const _OPTIMISTIC_SERVER_SYNC_GRACE_MS = 5_000;

export class KrautControlCuringCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_BULLET_GAUGE_STYLES,
    CURING_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _loggingBurp: { state: true },
    _actionError: { state: true },
    _selectedBurpIds: { state: true },
    _recentBurpedAt: { state: true },
    _lastLoggedAt: { state: true },
    _nowMs: { state: true },
  };

  static getStubConfig(): CuringCardConfig {
    return cardMeta("kraut-control-curing-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-curing-card");
  }

  private readonly _ageTimer = new IntervalController(this);
  private readonly _burpConfirm = new ConfirmActionController<"burp">(this, {
    restoreFocusOnToggle: true,
    isBusy: () => this._loggingBurp,
  });
  private readonly _widget: WidgetDataController<CuringOverviewPayload>;
  private _configGen = 0;

  private readonly _onVisibilityChange = (): void => {
    if (typeof document !== "undefined" && !document.hidden) {
      this._nowMs = this._widget.serverNowMs();
    }
  };

  declare private _config: CuringCardConfig;
  declare private _loggingBurp: boolean;
  declare private _actionError: string | null;
  declare private _selectedBurpIds: string[];
  declare private _recentBurpedAt: Record<string, string>;
  declare private _lastLoggedAt: string | null;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._loggingBurp = false;
    this._actionError = null;
    this._selectedBurpIds = [];
    this._recentBurpedAt = {};
    this._lastLoggedAt = null;
    this._nowMs = Date.now();
    this._widget = new WidgetDataController<CuringOverviewPayload>(this, {
      subscribeType: "kraut_control/subscribe_curing_overview",
      fallbackType: "kraut_control/curing_overview",
      getParams: () => this._wsParams(),
      getWatchKey: () => this._computeWatchKey(),
      onData: (payload) => {
        this._nowMs = this._widget.serverNowMs();
        this._reconcileOptimisticBurps(payload.containers || []);
        this._reconcileBurpSelection(payload);
        this._syncAgeTimer();
      },
    });
  }

  setConfig(config: CuringCardConfig): void {
    const nextConfig: CuringCardConfig = { ...(config || {}) };
    const targetChanged =
      (nextConfig.growbox || "") !== (this._config.growbox || "") ||
      (nextConfig.entity || "") !== (this._config.entity || "");
    const langChanged = (nextConfig.language || "") !== (this._config.language || "");
    this._config = nextConfig;
    if (targetChanged) {
      this._configGen += 1;
      this._loggingBurp = false;
      this._actionError = null;
      this._burpConfirm.close(false);
      this._selectedBurpIds = [];
      this._recentBurpedAt = {};
      this._lastLoggedAt = null;
      this._stopAgeTimer();
    }
    this._widget.resetForConfig(targetChanged, false, { resync: targetChanged || langChanged });
  }

  set hass(hass: HomeAssistant | undefined) {
    this._widget.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._widget.hass;
  }

  getCardSize(): number {
    const data = this._widget.data;
    if (!data) return cardMeta("kraut-control-curing-card").cardSize;
    const hasDrying = data.drying ? 2 : 0;
    const jars = data.containers?.length ?? 0;
    return Math.max(2, Math.min(8, hasDrying + Math.max(1, jars) + 1));
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-curing-card").gridOptions };
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = this._widget.serverNowMs();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this._onVisibilityChange);
    }
    this._syncAgeTimer();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._onVisibilityChange);
    }
    this._stopAgeTimer();
  }

  private _lang(): string {
    if (this._config.language) return this._config.language;
    const hass = this._widget.hass;
    if (hass?.locale?.language || hass?.language) {
      return resolveCardLang(hass);
    }
    return this._widget.data?.language || "en";
  }

  private _labels(): Readonly<Record<CuringCardI18nKey, string>> {
    return resolveCardLabels(CURING_CARD_I18N, this._lang());
  }

  private _t(key: CuringCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(CURING_CARD_I18N, this._lang(), key, params);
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
      const watchIds: (string | null | undefined)[] = [
        data.status_entity_id,
        data.drying?.equilibrium_entity_id,
        data.drying?.temp_check?.entity_id,
        data.drying?.rh_check?.entity_id,
      ];
      for (const jar of data.containers || []) {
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

  private _syncAgeTimer(): void {
    const containers = this._widget.data?.containers ?? [];
    const needsTick =
      this.isConnected &&
      hasRelativeBurpTimestamp(containers, this._recentBurpedAt, this._lastLoggedAt);
    if (needsTick && !this._ageTimer.running) {
      this._ageTimer.ensure(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        this._nowMs = this._widget.serverNowMs();
      }, _AGE_TICK_MS);
    } else if (!needsTick && this._ageTimer.running) {
      this._stopAgeTimer();
    }
  }

  private _stopAgeTimer(): void {
    this._ageTimer.stop();
  }

  private _reconcileOptimisticBurps(containers: readonly CuringContainerPayload[]): void {
    const keys = Object.keys(this._recentBurpedAt);
    if (keys.length === 0) return;
    const byId = new Map(containers.map((c) => [c.container_id, c]));
    let changed = false;
    const next: Record<string, string> = { ...this._recentBurpedAt };
    for (const cid of keys) {
      const jar = byId.get(cid);
      if (!jar) {
        delete next[cid];
        changed = true;
        continue;
      }
      const localTs = Date.parse(next[cid]);
      const serverIso = jar.last_burped_at;
      const serverTs = serverIso ? Date.parse(serverIso) : Number.NaN;
      // Drop optimistic entry once the server confirms this burp so later journal deletes clear it.
      if (
        !Number.isFinite(localTs) ||
        (Number.isFinite(serverTs) && serverTs >= localTs - _OPTIMISTIC_SERVER_SYNC_GRACE_MS)
      ) {
        delete next[cid];
        changed = true;
      }
    }
    if (changed) {
      this._recentBurpedAt = next;
    }
  }

  private _reconcileBurpSelection(payload: CuringOverviewPayload): void {
    if (!this._burpConfirm.isOpen) return;
    const containers = payload.containers || [];
    if (containers.length === 0 || !payload.status_entity_id) {
      this._burpConfirm.close(false);
      this._selectedBurpIds = [];
      return;
    }
    const validIds = new Set(containers.map((c) => c.container_id));
    this._selectedBurpIds = this._selectedBurpIds.filter((id) => validIds.has(id));
  }

  private _openMoreInfo(entityId: string | null | undefined): void {
    if (entityId) {
      dispatchMoreInfo(this, entityId);
    }
  }

  private _toggleBurpPanel(): void {
    const containers = this._widget.data?.containers || [];
    if (!containers.length || this._loggingBurp) return;
    this._actionError = null;
    if (!this._burpConfirm.isOpen) {
      this._selectedBurpIds = defaultBurpSelectionIds(containers);
    }
    this._burpConfirm.open("burp", {
      open: "[data-burp-pick]",
      returnPrimary: '[data-log-burp="true"]',
    });
  }

  private _toggleBurpContainer(containerId: string): void {
    if (this._selectedBurpIds.includes(containerId)) {
      this._selectedBurpIds = this._selectedBurpIds.filter((id) => id !== containerId);
    } else {
      this._selectedBurpIds = [...this._selectedBurpIds, containerId];
    }
  }

  private _dismissActionError = (): void => {
    this._actionError = null;
    void this.updateComplete.then(() => {
      if (!this.isConnected) return;
      const target =
        this.shadowRoot?.querySelector<HTMLButtonElement>(
          '[data-log-burp="true"]:not(:disabled)',
        ) ?? this.shadowRoot?.querySelector<HTMLButtonElement>("button:not(:disabled)");
      target?.focus();
    });
  };

  private async _confirmLogBurp(): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const statusEid = data?.status_entity_id;
    const selectedIds = this._selectedBurpIds;
    if (
      !hass ||
      !data ||
      !statusEid ||
      !data.containers.length ||
      !selectedIds.length ||
      this._loggingBurp
    ) {
      return;
    }
    const gen = this._configGen;
    const lang = this._lang();
    const labels = this._labels();
    const noteText = buildBurpJournalNote(data.containers, lang, labels, selectedIds);
    this._loggingBurp = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "add_journal_entry",
        {
          text: noteText,
          category: "note",
          curing_container_ids: [...selectedIds],
        },
        { entity_id: statusEid },
      );
      if (gen !== this._configGen) return;
      const serverNowMs = this._widget.serverNowMs();
      const nowIso = new Date(serverNowMs).toISOString();
      const updatedRecent = { ...this._recentBurpedAt };
      for (const cid of selectedIds) {
        updatedRecent[cid] = nowIso;
      }
      this._recentBurpedAt = updatedRecent;
      this._lastLoggedAt = nowIso;
      this._nowMs = serverNowMs;
      this._burpConfirm.close(true);
      this._syncAgeTimer();
      if (this.isConnected) {
        showToast(this._t("log_burp_toast"), { host: this, kind: "success" });
      }
      if (!this._widget.isSubscribed) {
        await this._widget.refresh();
      }
    } catch (err) {
      if (gen !== this._configGen) return;
      this._actionError = `${this._t("log_burp_error")} ${extractHaErrorMessage(err)}`;
    } finally {
      if (gen === this._configGen) {
        this._loggingBurp = false;
      }
    }
  }

  private _effectiveLastBurpedAt(jar: CuringContainerPayload): string | null {
    const serverIso = jar.last_burped_at ?? null;
    const localIso = this._recentBurpedAt[jar.container_id] ?? null;
    if (!serverIso) return localIso;
    if (!localIso) return serverIso;
    const serverTs = Date.parse(serverIso);
    const localTs = Date.parse(localIso);
    return Number.isFinite(localTs) && (!Number.isFinite(serverTs) || localTs >= serverTs)
      ? localIso
      : serverIso;
  }

  private _renderEquilibriumStatusText(drying: CuringDryingPayload, lang: string): string {
    const [eqLow, eqHigh] = drying.equilibrium_rh_band;
    const lowStr = formatCompactNum(eqLow, lang);
    const highStr = formatCompactNum(eqHigh, lang);
    const limitStr = formatCompactNum(eqHigh + EQUILIBRIUM_RESET_RH_MARGIN_PCT, lang);
    switch (drying.equilibrium_state) {
      case "ready":
        return this._t("eq_state_ready");
      case "holding":
        return this._t("eq_state_holding", { low: lowStr, high: highStr });
      case "paused_intervention":
        return drying.equilibrium_hours > 0
          ? this._t("eq_state_paused_intervention")
          : this._t("eq_state_paused_intervention_zero");
      case "reset_high_rh":
        return this._t("eq_state_reset_high_rh", {
          limit: limitStr,
          low: lowStr,
          high: highStr,
        });
      case "waiting_rh":
        return this._t("eq_state_waiting_rh", { low: lowStr, high: highStr });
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
    const rawUnit = check.unit || (kind === "temp" ? "°C" : "%");
    const unitDisplay =
      rawUnit === "%" ? (isGermanLang(lang) ? "\u00a0%" : "%") : ` ${rawUnit.trim()}`;
    const targetText = this._t("check_target_hint", {
      low: lowStr,
      high: highStr,
      unit: unitDisplay,
    });

    let icon = "mdi:help-circle-outline";
    let statusWord: string | null = null;
    if (check.status === "ok") {
      icon = "mdi:check-circle-outline";
      statusWord = this._t("check_ok");
    } else if (check.status === "low") {
      icon = "mdi:arrow-down-circle-outline";
      statusWord = this._t("check_low");
    } else if (check.status === "high") {
      icon = "mdi:arrow-up-circle-outline";
      statusWord = this._t("check_high");
    }
    const titleText = statusWord ? `${targetText} · ${statusWord}` : targetText;
    const ariaLabel = check.entity_id
      ? `${label} ${valStr} (${titleText})${formatDashSep(this._lang())}${this._t("open_details")}`
      : `${label} ${valStr} (${titleText})`;

    return html`
      <button
        type="button"
        class="cur-check-chip is-${check.status}"
        data-climate-check=${kind}
        ?disabled=${!check.entity_id}
        title=${titleText}
        aria-label=${ariaLabel}
        @click=${() => this._openMoreInfo(check.entity_id)}
      >
        <span class="cur-check-main">
          <span class="cur-check-top">
            <span class="cur-check-lbl">${label}</span>
            <span class="cur-check-val kc-tabular">${valStr}</span>
          </span>
          <span class="cur-check-band kc-tabular">${targetText}</span>
        </span>
        <ha-icon class="cur-check-icon" icon=${icon} aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  private _renderDryingBlock(
    drying: CuringDryingPayload,
    journalPath: string | null | undefined,
    lang: string,
  ): TemplateResult {
    const tone = equilibriumTone(drying.equilibrium_state);
    const icon = equilibriumIcon(drying.equilibrium_state);
    const statusText = this._renderEquilibriumStatusText(drying, lang);
    const pct = Math.max(0, Math.min(100, drying.equilibrium_pct));
    const hoursStr = formatCompactNum(drying.equilibrium_hours, lang);
    const targetStr = formatCompactNum(drying.equilibrium_target_hours, lang);
    const [minDays, maxDays] = drying.typical_days_band;
    const [eqLow, eqHigh] = drying.equilibrium_rh_band;
    const [rhLow, rhHigh] = drying.rh_check.band;
    const dryingTooltip = this._t("drying_tooltip", {
      low: formatCompactNum(eqLow, lang),
      high: formatCompactNum(eqHigh, lang),
      limit: formatCompactNum(eqHigh + EQUILIBRIUM_RESET_RH_MARGIN_PCT, lang),
      rh_low: formatCompactNum(rhLow, lang),
      rh_high: formatCompactNum(rhHigh, lang),
    });
    const eqProgressText = drying.equilibrium_ready
      ? this._t("eq_ready_badge")
      : this._t("eq_hours_progress", { hours: hoursStr, target: targetStr });
    const ariaProgress = this._t("aria_eq_progress", {
      hours: hoursStr,
      target: targetStr,
      pct: Math.round(pct),
    });
    const dryingTitle = this._t("drying_title");
    const eqBtnAria = drying.equilibrium_entity_id
      ? `${dryingTitle}${formatDashSep(this._lang())}${this._t("open_details")}`
      : dryingTitle;

    return html`
      <div class="cur-drying" data-drying-block="true">
        <div class="cur-drying-head">
          <div class="cur-drying-left">
            <span class="cur-badge-circle is-${tone}" aria-hidden="true">
              <ha-icon icon=${icon}></ha-icon>
            </span>
            <div class="cur-drying-titles">
              <div class="cur-title-row">
                <button
                  type="button"
                  class="cur-drying-ident"
                  data-drying-eq-btn="true"
                  ?disabled=${!drying.equilibrium_entity_id}
                  title=${drying.equilibrium_entity_id ? this._t("open_details") : nothing}
                  aria-label=${eqBtnAria}
                  @click=${() => this._openMoreInfo(drying.equilibrium_entity_id)}
                >
                  <span class="cur-drying-title">${dryingTitle}</span>
                  ${
                    drying.equilibrium_entity_id
                      ? html`<ha-icon class="kc-drill-icon cur-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                      : nothing
                  }
                </button>
                <kc-tooltip
                  .text=${dryingTooltip}
                  .label=${this._t("drying_tooltip_label")}
                ></kc-tooltip>
              </div>
              <span class="cur-drying-sub">${statusText}</span>
            </div>
          </div>
          <div class="cur-day-meta kc-tabular">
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
          <span class="cur-eq-hours kc-tabular ${drying.equilibrium_ready ? "is-ok" : ""}">
            ${
              drying.equilibrium_ready
                ? html`<ha-icon icon="mdi:check-circle" aria-hidden="true"></ha-icon>`
                : nothing
            }
            <span>${eqProgressText}</span>
          </span>
        </div>

        <div class="cur-checks">
          ${this._renderClimateCheckChip("temp", drying.temp_check, lang)}
          ${this._renderClimateCheckChip("rh", drying.rh_check, lang)}
        </div>

        ${
          drying.equilibrium_ready && journalPath
            ? html`
                <div class="cur-next-step">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-open-run="true"
                    @click=${() => navigateToLovelacePath(journalPath)}
                  >
                    <span>${this._t("eq_next_step_btn")}</span>
                    <ha-icon icon="mdi:arrow-right" aria-hidden="true"></ha-icon>
                  </button>
                </div>
              `
            : nothing
        }
      </div>
    `;
  }

  private _renderCuringContextBlock(
    phaseDay: number,
    containers: readonly CuringContainerPayload[],
    lang: string,
  ): TemplateResult {
    const week = computeCuringWeek(phaseDay);
    const cadence = week <= 2 ? this._t("curing_cadence_early") : this._t("curing_cadence_late");
    const firstBand = containers[0]?.target_rh_band;
    const lowStr = formatCompactNum(firstBand ? firstBand[0] : 58, lang);
    const highStr = formatCompactNum(firstBand ? firstBand[1] : 62, lang);
    return html`
      <div class="cur-drying" data-curing-context="true">
        <div class="cur-drying-head">
          <div class="cur-drying-left">
            <span class="cur-badge-circle is-ok" aria-hidden="true">
              <ha-icon icon="mdi:bottle-tonic-outline"></ha-icon>
            </span>
            <div class="cur-drying-titles">
              <div class="cur-title-row">
                <span class="cur-drying-title">${this._t("curing_title")}</span>
                <kc-tooltip
                  .text=${this._t("curing_tooltip", { low: lowStr, high: highStr })}
                  .label=${this._t("curing_tooltip_label")}
                ></kc-tooltip>
              </div>
              <span class="cur-drying-sub">${cadence}</span>
            </div>
          </div>
          <div class="cur-day-meta kc-tabular">
            <span class="cur-day-val">${this._t("drying_day", { day: phaseDay })}</span>
            <span class="cur-day-ref">${this._t("curing_week", { week })}</span>
          </div>
        </div>
      </div>
    `;
  }

  private _renderBurpBanner(dueContainers: readonly CuringContainerPayload[]): TemplateResult {
    const names = dueContainers.map((c) => c.name).join(", ");
    const text =
      dueContainers.length === 1
        ? this._t("burp_banner_single", { names })
        : this._t("burp_banner_multi", { count: dueContainers.length, names });
    return html`
      <div
        class="kc-alert is-error cur-burp-banner"
        role="status"
        aria-live="polite"
        data-burp-banner="true"
      >
        <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
        <span class="cur-burp-banner-text">${text}</span>
      </div>
    `;
  }

  private _renderJarRow(
    jar: CuringContainerPayload,
    sharedScale: JarGaugeScale,
    nowMs: number,
    lang: string,
  ): TemplateResult {
    const labels = this._labels();
    const tone = jarStatusTone(jar.rh_status);
    const statusIcon = jarStatusIcon(jar.rh_status);
    const statusLabel = this._t(jarStatusLabelKey(jar.rh_status));
    const gauge = computeJarGauge(
      jar.humidity_pct,
      jar.target_rh_band,
      jar.burp_alert_rh_pct,
      jar.rh_status,
      sharedScale,
    );

    const rhText = jar.humidity_pct !== null ? formatPercent(jar.humidity_pct, 1, lang) : "—";
    const lowStr = formatCompactNum(gauge.targetLow, lang);
    const highStr = formatCompactNum(gauge.targetHigh, lang);
    const burpStr = formatCompactNum(gauge.burpThreshold, lang);
    const targetBandText = this._t("jar_target_band", { low: lowStr, high: highStr });
    const burpThresholdText = this._t("jar_burp_threshold", { threshold: burpStr });
    const openDetails = this._t("open_details");

    const burpEntity = jar.entities.burp_needed || null;
    const humidityEntity = jar.entities.humidity || null;
    const tempEntity = jar.entities.temperature || null;

    const ariaGauge = this._t("aria_jar_gauge", {
      name: jar.name,
      value: rhText,
      status: statusLabel,
      low: lowStr,
      high: highStr,
      threshold: burpStr,
    });
    const ariaRhBtn = humidityEntity
      ? this._t("aria_jar_rh_btn", {
          name: jar.name,
          value: rhText,
          status: statusLabel,
          details: openDetails,
        })
      : this._t("aria_jar_rh_readonly", {
          name: jar.name,
          value: rhText,
          status: statusLabel,
        });
    const ariaStatusBtn = this._t("aria_jar_status_btn", {
      name: jar.name,
      status: statusLabel,
      details: openDetails,
    });

    const rhValueClass = tone === "error" ? "is-error" : tone === "muted" ? "is-muted" : "";
    const lastBurpedAge = formatRelativeBurpAge(this._effectiveLastBurpedAt(jar), nowMs, labels);

    const tempValText = jar.temperature_c !== null ? formatTemp(jar.temperature_c, lang) : "—";
    const ariaTempBtn =
      jar.temperature_c !== null
        ? tempEntity
          ? this._t("aria_jar_temp_btn", {
              name: jar.name,
              value: tempValText,
              details: openDetails,
            })
          : this._t("aria_jar_temp_readonly", {
              name: jar.name,
              value: tempValText,
            })
        : `${jar.name}: ${this._t("jar_temp_unavailable")}${tempEntity ? `${formatDashSep(this._lang())}${openDetails}` : ""}`;

    return html`
      <div
        class="cur-jar ${jar.burp_needed ? "is-burp-needed" : ""}"
        data-jar-id=${jar.container_id}
        data-jar-status=${jar.rh_status}
      >
        <div class="cur-jar-head">
          <div class="cur-jar-ident">
            <ha-icon
              class="cur-jar-icon is-${tone}"
              icon="mdi:bottle-tonic-outline"
              aria-hidden="true"
            ></ha-icon>
            <span class="cur-jar-name" title=${jar.name}>${jar.name}</span>
          </div>

          ${
            burpEntity
              ? html`
                  <button
                    type="button"
                    class="kc-chip cur-status-pill is-${tone}"
                    data-jar-status-pill=${jar.container_id}
                    aria-label=${ariaStatusBtn}
                    title=${openDetails}
                    @click=${() => this._openMoreInfo(burpEntity)}
                  >
                    <ha-icon icon=${statusIcon} aria-hidden="true"></ha-icon>
                    <span>${statusLabel}</span>
                    <ha-icon
                      class="kc-drill-icon cur-drill-icon"
                      icon="mdi:open-in-new"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                `
              : html`
                  <span
                    class="kc-chip cur-status-pill is-${tone}"
                    data-jar-status-pill=${jar.container_id}
                  >
                    <ha-icon icon=${statusIcon} aria-hidden="true"></ha-icon>
                    <span>${statusLabel}</span>
                  </span>
                `
          }
        </div>

        <div class="cur-jar-metrics">
          <div class="cur-jar-left">
            <button
              type="button"
              class="cur-jar-rh-btn kc-tabular ${rhValueClass}"
              data-jar-rh=${jar.container_id}
              ?disabled=${!humidityEntity}
              aria-label=${ariaRhBtn}
              title=${humidityEntity ? openDetails : nothing}
              @click=${() => this._openMoreInfo(humidityEntity)}
            >
              <span>${rhText}</span>
              ${
                humidityEntity
                  ? html`<ha-icon class="kc-drill-icon cur-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                  : nothing
              }
            </button>
            ${
              jar.has_temp_sensor
                ? html`
                    <button
                      type="button"
                      class="cur-jar-temp-btn kc-tabular ${jar.temperature_c === null ? "is-unavailable" : ""}"
                      data-jar-temp=${jar.container_id}
                      ?disabled=${!tempEntity}
                      aria-label=${ariaTempBtn}
                      title=${jar.temperature_c === null ? this._t("jar_temp_unavailable") : tempEntity ? openDetails : nothing}
                      @click=${() => this._openMoreInfo(tempEntity)}
                    >
                      <ha-icon icon="mdi:thermometer" aria-hidden="true"></ha-icon>
                      <span>${tempValText}</span>
                      ${
                        tempEntity
                          ? html`<ha-icon class="kc-drill-icon cur-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>`
                          : nothing
                      }
                    </button>
                  `
                : nothing
            }
          </div>
          <span class="cur-jar-target kc-tabular">
            <span>${targetBandText}</span>
            <span class="cur-jar-target-sep" aria-hidden="true">·</span>
            <span class="cur-jar-target-burp ${jar.burp_needed ? "is-alert" : ""}">
              ${burpThresholdText}
            </span>
          </span>
        </div>

        ${(() => {
          const gaugeInner = html`
            <span class="kc-gauge-track cur-gauge-track">
              ${
                gauge.tooDryPct > 0
                  ? html`
                      <span
                        class="cur-gauge-too-dry"
                        style="width: ${gauge.tooDryPct.toFixed(1)}%"
                      ></span>
                    `
                  : nothing
              }
              <span
                class="cur-gauge-danger"
                style="left: ${gauge.burpPct.toFixed(1)}%"
              ></span>
              ${
                gauge.widthPct > 0
                  ? html`
                      <span
                        class="kc-gauge-band"
                        style="left: ${gauge.lowPct.toFixed(1)}%; width: ${gauge.widthPct.toFixed(1)}%"
                      ></span>
                    `
                  : nothing
              }
            </span>
            <span
              class="cur-gauge-burp-tick"
              style="left: ${gauge.burpPct.toFixed(1)}%"
            ></span>
            ${
              gauge.needlePct !== null
                ? html`
                    <span
                      class="kc-gauge-needle cur-gauge-needle is-${tone}"
                      style="left: clamp(6px, ${gauge.needlePct.toFixed(1)}%, calc(100% - 6px))"
                    ></span>
                  `
                : nothing
            }
          `;
          return humidityEntity
            ? html`
                <button
                  type="button"
                  class="cur-gauge is-clickable"
                  aria-label=${ariaGauge}
                  title=${ariaGauge}
                  @click=${() => this._openMoreInfo(humidityEntity)}
                >
                  ${gaugeInner}
                </button>
              `
            : html`
                <div class="cur-gauge" role="img" aria-label=${ariaGauge} title=${ariaGauge}>
                  ${gaugeInner}
                </div>
              `;
        })()}

        ${
          lastBurpedAge
            ? html`
                <div class="cur-jar-meta" data-jar-last-burped=${jar.container_id}>
                  <ha-icon icon="mdi:history" aria-hidden="true"></ha-icon>
                  <span>${this._t("jar_last_burped", { age: lastBurpedAge })}</span>
                </div>
              `
            : nothing
        }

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

  private _renderGaugeLegend(
    containers: readonly CuringContainerPayload[],
    lang: string,
  ): TemplateResult {
    const firstBand = containers[0]?.target_rh_band;
    const lowStr = formatCompactNum(firstBand ? firstBand[0] : 58, lang);
    const highStr = formatCompactNum(firstBand ? firstBand[1] : 62, lang);
    return html`
      <div class="cur-gauge-legend kc-tabular" data-gauge-legend="true">
        <span class="cur-legend-item">
          <span class="cur-legend-swatch is-too-dry" aria-hidden="true"></span>
          <span>${this._t("gauge_legend_too_dry")}</span>
        </span>
        <span class="cur-legend-item">
          <span class="cur-legend-swatch is-optimal" aria-hidden="true"></span>
          <span>${this._t("gauge_legend_optimal", { low: lowStr, high: highStr })}</span>
        </span>
        <span class="cur-legend-item">
          <span class="cur-legend-swatch is-burp" aria-hidden="true"></span>
          <span>${this._t("gauge_legend_burp")}</span>
        </span>
      </div>
    `;
  }

  private _renderBurpPickerPanel(
    containers: readonly CuringContainerPayload[],
    lang: string,
  ): TemplateResult {
    const labels = this._labels();
    const previewNote = buildBurpJournalNote(containers, lang, labels, this._selectedBurpIds);
    const hasSelection = this._selectedBurpIds.length > 0;
    const hasTooDrySelected = containers.some(
      (jar) => this._selectedBurpIds.includes(jar.container_id) && jar.rh_status === "too_dry",
    );
    return html`
      <div
        class="cur-burp-panel"
        role="region"
        aria-label=${this._t("log_burp_picker_title")}
        data-burp-panel="true"
      >
        <span class="cur-burp-panel-title">${this._t("log_burp_picker_title")}</span>
        <div class="cur-burp-picks">
          ${containers.map((jar) => {
            const selected = this._selectedBurpIds.includes(jar.container_id);
            return html`
              <button
                type="button"
                class="kc-chip cur-burp-pick-chip ${selected ? "is-selected" : ""}"
                data-burp-pick=${jar.container_id}
                aria-pressed=${selected ? "true" : "false"}
                ?disabled=${this._loggingBurp}
                @click=${() => this._toggleBurpContainer(jar.container_id)}
              >
                <ha-icon
                  icon=${selected ? "mdi:check-circle" : "mdi:circle-outline"}
                  aria-hidden="true"
                ></ha-icon>
                <span>${jar.name}</span>
              </button>
            `;
          })}
        </div>
        ${
          hasTooDrySelected
            ? html`
                <div class="kc-alert is-warn cur-burp-warn" role="status" data-burp-too-dry-warn="true">
                  <span class="kc-alert-body">
                    <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                    <span>${this._t("log_burp_too_dry_warn")}</span>
                  </span>
                </div>
              `
            : nothing
        }
        ${
          hasSelection
            ? html`<span class="cur-burp-preview" data-burp-preview="true">${previewNote}</span>`
            : nothing
        }
        <div class="cur-burp-panel-actions">
          <button
            type="button"
            class="kc-btn-secondary"
            data-burp-cancel="true"
            ?disabled=${this._loggingBurp}
            @click=${this._burpConfirm.cancel}
          >
            ${this._t("log_burp_cancel")}
          </button>
          <button
            type="button"
            class="kc-btn-tonal"
            data-burp-confirm="true"
            ?disabled=${!hasSelection || this._loggingBurp}
            @click=${this._confirmLogBurp}
          >
            <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
            <span>${this._loggingBurp ? this._t("log_burp_saving") : this._t("log_burp_confirm")}</span>
          </button>
        </div>
      </div>
    `;
  }

  private _renderHeader(growboxName?: string): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    return html`
      <div class="kc-card-header">
        <span class="kc-card-title">
          <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
          <span>${this._t("title")}</span>
        </span>
        ${
          growboxName
            ? html`
                <span class="kc-card-header-badges">
                  <span class="kc-badge">${growboxName}</span>
                </span>
              `
            : nothing
        }
      </div>
    `;
  }

  override render(): TemplateResult {
    const lang = this._lang();
    const data = this._widget.data;

    if (!this._widget.hass) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:bottle-tonic-outline",
            message: this._t("loading"),
          })}
        </ha-card>
      `;
    }

    // Check error before loading so background 30s retries do not flicker the error alert to a skeleton.
    if (this._widget.error && !data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardErrorBox({
            message: `${this._t("load_error")} ${this._widget.error}`,
            retryLabel: this._t("retry"),
            onRetry: this._widget.retry,
          })}
        </ha-card>
      `;
    }

    if (this._widget.loading && !data) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          <div class="kc-skeleton" aria-busy="true" aria-label=${this._t("loading")}>
            <div class="kc-skel-row">
              <span class="kc-skel-box" style="width:58%;height:20px"></span>
              <span class="kc-skel-box" style="width:54px;height:18px"></span>
            </div>
            <span class="kc-skel-box" style="width:100%;height:8px;border-radius:999px"></span>
            <div class="kc-skel-row">
              <span class="kc-skel-box" style="width:48%;height:42px"></span>
              <span class="kc-skel-box" style="width:48%;height:42px"></span>
            </div>
          </div>
        </ha-card>
      `;
    }

    if (!data?.found) {
      return html`
        <ha-card>
          ${this._renderHeader(this._config.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:bottle-tonic-outline",
            message: data?.empty_message || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const drying = data.drying ?? null;
    const containers = data.containers || [];
    const dueContainers = containers.filter((c) => c.burp_needed);
    const burpCount = dueContainers.length;

    if (!drying && containers.length === 0) {
      if (data.phase === "curing") {
        const day = data.phase_day ?? 1;
        return html`
          <ha-card>
            ${this._renderHeader(data.growbox)}
            <div class="kc-stack">
              ${this._renderCuringContextBlock(day, containers, lang)}
              <div class="kc-empty-state cur-empty-inline" data-empty-curing="true">
                <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
                <span>${this._t("empty_curing_phase", { day })}</span>
              </div>
            </div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          ${this._renderHeader(data.growbox)}
          <div class="kc-empty-state" data-empty-curing="true">
            <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
            <span>${this._t("empty_no_data")}</span>
          </div>
        </ha-card>
      `;
    }

    const nowMs = this._nowMs;
    const labels = this._labels();
    const sharedScale = computeSharedJarScale(containers);
    const showCuringContext = !drying && data.phase === "curing" && containers.length > 0;
    const effectiveJournalPath = this._config.journal_path || data.journal_path;
    const lastLoggedAge = formatRelativeBurpAge(this._lastLoggedAt, nowMs, labels);
    const burpBtnLabel = this._loggingBurp
      ? this._t("log_burp_saving")
      : burpCount > 0
        ? this._t("log_burp_btn_due", { count: burpCount })
        : this._t("log_burp_btn");

    return html`
      <ha-card @keydown=${this._burpConfirm.handleKeydown}>
        ${this._renderHeader(data.growbox)}
        <div class="kc-stack">
          ${dueContainers.length > 0 ? this._renderBurpBanner(dueContainers) : nothing}

          ${drying ? this._renderDryingBlock(drying, effectiveJournalPath, lang) : nothing}

          ${showCuringContext ? this._renderCuringContextBlock(data.phase_day ?? 1, containers, lang) : nothing}

          ${
            (drying || showCuringContext) && containers.length > 0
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
                    ${containers.map((jar) => this._renderJarRow(jar, sharedScale, nowMs, lang))}
                  </div>
                  ${this._renderGaugeLegend(containers, lang)}
                `
              : nothing
          }

          ${
            this._actionError
              ? html`
                  <div class="kc-alert is-error cur-action-error" role="alert">
                    <span>${this._actionError}</span>
                    <button
                      type="button"
                      class="kc-alert-dismiss"
                      data-dismiss-action-error="true"
                      aria-label=${this._t("dismiss")}
                      @click=${this._dismissActionError}
                    >
                      <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                    </button>
                  </div>
                `
              : nothing
          }

          ${
            containers.length > 0 && data.status_entity_id
              ? html`
                  <div class="kc-card-footer cur-footer">
                    ${
                      lastLoggedAge
                        ? html`
                            <span class="cur-footer-hint" data-last-logged-hint="true">
                              <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                              <span>${this._t("log_burp_logged_hint", { age: lastLoggedAge })}</span>
                            </span>
                          `
                        : nothing
                    }
                    <button
                      type="button"
                      class="${burpCount > 0 ? "kc-btn-tonal" : "kc-btn-secondary"} cur-burp-log-btn"
                      data-log-burp="true"
                      aria-expanded=${this._burpConfirm.isOpen ? "true" : "false"}
                      ?disabled=${this._loggingBurp}
                      @click=${this._toggleBurpPanel}
                    >
                      <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                      <span>${burpBtnLabel}</span>
                    </button>
                  </div>
                `
              : nothing
          }

          ${this._burpConfirm.isOpen && containers.length > 0 && data.status_entity_id ? this._renderBurpPickerPanel(containers, lang) : nothing}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-curing-card", KrautControlCuringCard);

registerCustomCard(cardMeta("kraut-control-curing-card").card);
