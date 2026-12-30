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

import { html, nothing, type TemplateResult } from "lit";

import { renderBulletGauge } from "../../components/bullet_gauge.ts";
import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { CURING_CARD_I18N, type CuringCardI18nKey } from "../../generated/i18n/curing_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { formatDashSep } from "../../shared/format.ts";
import {
  rememberActiveGrowbox,
  requestRunHandoff,
  requestSettingsHandoff,
} from "../../shared/nav_handoff.ts";
import { formatSignedOffset } from "../../shared/salt_test.ts";
import {
  KC_ALERT_STYLES,
  KC_BULLET_GAUGE_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_ICON_CIRCLE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  CuringClimateCheck,
  CuringContainerPayload,
  CuringDryingPayload,
  CuringOverviewPayload,
  HassEntityState,
  NumberBand,
} from "../../types.ts";
import { type ConfigResetAction, KrautWidgetCard } from "../base_card.ts";
import { type IconBadgeTone, renderCardHeader } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  focusFirstAvailable,
  isGermanLang,
  navigateToLovelacePath,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  tCard,
} from "../shared.ts";
import {
  buildBurpJournalNote,
  type CuringCardConfig,
  computeCuringWeek,
  computeJarGauge,
  computeSharedJarScale,
  defaultBurpSelectionIds,
  EQUILIBRIUM_RESET_RH_MARGIN_PCT,
  equilibriumIcon,
  equilibriumTone,
  formatCompactNum,
  formatPercent,
  formatRelativeBurpAge,
  formatTemp,
  hasRelativeBurpTimestamp,
  type JarGaugeScale,
  jarStatusIcon,
  jarStatusLabelKey,
  jarStatusTone,
} from "./helpers.ts";
import { CURING_CARD_STYLES } from "./styles.ts";

const _AGE_TICK_MS = 60_000;
const _OPTIMISTIC_SERVER_SYNC_GRACE_MS = 5_000;
const _INTEGRATION_SETTINGS_PATH = "/config/integrations/integration/kraut_control";
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const _DEFAULT_DRYING_TEMP_BAND: readonly [number, number] = [18, 20];
const _DEFAULT_DRYING_RH_BAND: readonly [number, number] = [55, 60];
const _DEFAULT_EQUILIBRIUM_RH_BAND: readonly [number, number] = [58, 62];
const _DEFAULT_TYPICAL_DRYING_DAYS_BAND: readonly [number, number] = [10, 14];
const _DEFAULT_EQUILIBRIUM_TARGET_HOURS = 24;

function _trimmedStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _emptyBurpMap(): Record<string, string> {
  return Object.create(null) as Record<string, string>;
}

function _cloneBurpMap(src: Readonly<Record<string, string>>): Record<string, string> {
  return Object.assign(_emptyBurpMap(), src);
}

function _ownState(
  states: Readonly<Record<string, HassEntityState | undefined>>,
  entityId: string,
): HassEntityState | undefined {
  return Object.hasOwn(states, entityId) ? states[entityId] : undefined;
}

function _hasUnsafeNavChars(value: string): boolean {
  if (/\s/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    // Reject C0/DEL/C1 control chars and backslashes (`/\` protocol-relative open redirect).
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return true;
    }
  }
  return false;
}

function _sanitizeNavPath(raw: unknown): string {
  const trimmed = _trimmedStr(raw);
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavChars(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

function _normalizeConfig(raw: unknown): CuringCardConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  return { ...(raw as CuringCardConfig) };
}

function _clampPercent(value: number): number {
  if (value <= 0) return 0;
  if (value >= 100) return 100;
  return value;
}

function _normalizeBand(
  band: NumberBand | null | undefined,
  fallback: readonly [number, number],
  clampPct = false,
): [number, number] {
  if (
    Array.isArray(band) &&
    typeof band[0] === "number" &&
    typeof band[1] === "number" &&
    Number.isFinite(band[0]) &&
    Number.isFinite(band[1])
  ) {
    const a = clampPct ? _clampPercent(band[0]) : band[0];
    const b = clampPct ? _clampPercent(band[1]) : band[1];
    return a <= b ? [a, b] : [b, a];
  }
  return [fallback[0], fallback[1]];
}

function _safePositiveDay(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : 1;
}

function _hasLiveJarRh(
  jar: CuringContainerPayload,
): jar is CuringContainerPayload & { humidity_pct: number } {
  return (
    jar.rh_status !== "unavailable" &&
    typeof jar.humidity_pct === "number" &&
    Number.isFinite(jar.humidity_pct)
  );
}

function _isJarBurpDue(jar: CuringContainerPayload): boolean {
  return Boolean(jar.burp_needed) && _hasLiveJarRh(jar);
}

function _displayJarName(jar: CuringContainerPayload): string {
  return _trimmedStr(jar.name) || _trimmedStr(jar.container_id);
}

function _foundContainers(
  payload: CuringOverviewPayload | null | undefined,
): readonly CuringContainerPayload[] {
  return payload?.found && Array.isArray(payload.containers) ? payload.containers : [];
}

function _resolveHeaderBadgeTone(
  drying: CuringDryingPayload | null,
  containers: readonly CuringContainerPayload[],
  burpCount: number,
): IconBadgeTone {
  if (
    burpCount > 0 ||
    containers.some((jar) => jarStatusTone(jar.rh_status) === "warn") ||
    (drying !== null && equilibriumTone(drying.equilibrium_state) === "warn")
  ) {
    return "warn";
  }
  if (drying?.equilibrium_state === "holding") return "info";
  if (drying?.equilibrium_ready || containers.length > 0) return "ok";
  return "primary";
}

export class KrautControlCuringCard extends KrautWidgetCard<
  CuringCardConfig,
  CuringOverviewPayload
> {
  protected static override _meta = cardMeta("kraut-control-curing-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_ALERT_STYLES,
    KC_CHIP_STYLES,
    KC_BULLET_GAUGE_STYLES,
    KC_ICON_CIRCLE_STYLES,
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

  private readonly _ageTimer = new IntervalController(this);
  private readonly _burpConfirm = new ConfirmActionController<"burp">(this, {
    restoreFocusOnToggle: true,
    isBusy: () => this._loggingBurp,
  });
  private _configGen = 0;

  declare private _loggingBurp: boolean;
  declare private _actionError: string | null;
  declare private _selectedBurpIds: string[];
  declare private _recentBurpedAt: Record<string, string>;
  declare private _lastLoggedAt: string | null;
  declare private _nowMs: number;

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_curing_overview",
      fallbackType: "kraut_control/curing_overview",
      initialConfig: {},
    });
    this._loggingBurp = false;
    this._actionError = null;
    this._selectedBurpIds = [];
    this._recentBurpedAt = _emptyBurpMap();
    this._lastLoggedAt = null;
    this._nowMs = Date.now();
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): CuringCardConfig {
    return _normalizeConfig(rawInput as CuringCardConfig);
  }

  protected override _watchKey(): string {
    return this._computeWatchKey();
  }

  protected override _onPayload(payload: CuringOverviewPayload): void {
    if (payload.found) {
      rememberActiveGrowbox(payload.entry_id, payload.growbox);
    }
    this._nowMs = this._widget.serverNowMs();
    this._reconcileOptimisticBurps(_foundContainers(payload));
    this._reconcileBurpSelection(payload);
    this._syncAgeTimer();
  }

  protected override _configResetAction(
    prevConfig: CuringCardConfig,
    nextConfig: CuringCardConfig,
  ): ConfigResetAction {
    if (
      _trimmedStr(nextConfig.growbox) !== _trimmedStr(prevConfig.growbox) ||
      _trimmedStr(nextConfig.entity) !== _trimmedStr(prevConfig.entity)
    ) {
      return "clear";
    }
    return resolveCardLang(this._hass, nextConfig.language) !==
      resolveCardLang(this._hass, prevConfig.language)
      ? "refetch"
      : "none";
  }

  protected override _onConfigChanged(
    prevConfig: CuringCardConfig,
    nextConfig: CuringCardConfig,
  ): void {
    const targetChanged =
      _trimmedStr(nextConfig.growbox) !== _trimmedStr(prevConfig.growbox) ||
      _trimmedStr(nextConfig.entity) !== _trimmedStr(prevConfig.entity);
    const langChanged =
      resolveCardLang(this._hass, nextConfig.language) !==
      resolveCardLang(this._hass, prevConfig.language);
    if (targetChanged) {
      this._configGen += 1;
      this._loggingBurp = false;
      this._actionError = null;
      this._burpConfirm.close(false);
      this._selectedBurpIds = [];
      this._recentBurpedAt = _emptyBurpMap();
      this._lastLoggedAt = null;
      this._ageTimer.stop();
    } else if (langChanged) {
      this._actionError = null;
    }
  }

  protected override _onHassChanged(): void {
    this._syncAgeTimer();
  }

  override getCardSize(): number {
    const data = this._widget.data;
    if (!data) return super.getCardSize();
    const hasDrying = data.found && data.drying ? 2 : 0;
    const jars = _foundContainers(data).length;
    return Math.max(2, Math.min(8, hasDrying + Math.max(1, jars) + 1));
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._loggingBurp = false;
    this._nowMs = this._widget.serverNowMs();
    this._syncAgeTimer();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._configGen += 1;
    this._loggingBurp = false;
  }

  private _labels(): Readonly<Record<CuringCardI18nKey, string>> {
    return resolveCardLabels(CURING_CARD_I18N, this._lang());
  }

  private _t(key: CuringCardI18nKey, params?: Readonly<Record<string, string | number>>): string {
    return tCard(CURING_CARD_I18N, this._lang(), key, params);
  }

  private _computeWatchKey(): string {
    const states = this._widget.hass?.states;
    const data = this._widget.data;
    const parts: string[] = [
      this._lang(),
      _trimmedStr(this._config.growbox),
      _trimmedStr(this._config.entity),
    ];
    if (states && data?.found) {
      const watchIds: (string | null | undefined)[] = [
        data.status_entity_id,
        data.drying?.equilibrium_entity_id,
        data.drying?.temp_check.entity_id,
        data.drying?.rh_check.entity_id,
      ];
      for (const jar of _foundContainers(data)) {
        watchIds.push(jar.entities?.humidity, jar.entities?.burp_needed, jar.entities?.temperature);
      }
      for (const eid of watchIds) {
        const cleanEid = _trimmedStr(eid);
        if (!cleanEid) continue;
        const st = _ownState(states, cleanEid);
        parts.push(`${cleanEid}:${st?.state ?? ""}`);
      }
    }
    return parts.join("|");
  }

  private _syncAgeTimer(): void {
    const data = this._widget.data;
    const containers = _foundContainers(data);
    const visibleLastLoggedAt =
      containers.length > 0 && _trimmedStr(data?.status_entity_id) ? this._lastLoggedAt : null;
    const needsTick =
      this.isConnected &&
      Boolean(this._widget.hass) &&
      containers.length > 0 &&
      hasRelativeBurpTimestamp(containers, this._recentBurpedAt, visibleLastLoggedAt);
    if (needsTick && !this._ageTimer.running) {
      const tick = (): void => {
        this._nowMs = this._widget.serverNowMs();
      };
      this._ageTimer.ensure(tick, _AGE_TICK_MS, {
        pauseWhenHidden: true,
        onVisible: tick,
      });
    } else if (!needsTick && this._ageTimer.running) {
      this._ageTimer.stop();
    }
  }

  private _reconcileOptimisticBurps(containers: readonly CuringContainerPayload[]): void {
    const keys = Object.keys(this._recentBurpedAt);
    if (keys.length === 0) return;
    const byId = new Map(containers.map((c) => [c.container_id, c]));
    let changed = false;
    const next = _cloneBurpMap(this._recentBurpedAt);
    for (const cid of keys) {
      const jar = byId.get(cid);
      if (!jar) {
        delete next[cid];
        changed = true;
        continue;
      }
      const localTs = Date.parse(next[cid]);
      const serverIso = _trimmedStr(jar.last_burped_at);
      const serverTs = serverIso ? Date.parse(serverIso) : Number.NaN;
      // Drop optimistic entry once the server confirms this burp so later journal deletes clear it.
      if (Number.isFinite(serverTs) && serverTs >= localTs - _OPTIMISTIC_SERVER_SYNC_GRACE_MS) {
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
    const containers = _foundContainers(payload);
    if (containers.length === 0 || !_trimmedStr(payload.status_entity_id)) {
      this._burpConfirm.close(false);
      this._selectedBurpIds = [];
      return;
    }
    const validIds = new Set(containers.map((c) => c.container_id));
    this._selectedBurpIds = this._selectedBurpIds.filter((id) => validIds.has(id));
  }

  private _toggleBurpPanel(): void {
    const data = this._widget.data;
    const containers = _foundContainers(data);
    if (!containers.length || !_trimmedStr(data?.status_entity_id) || this._loggingBurp) return;
    this._actionError = null;
    if (!this._burpConfirm.isOpen) {
      // Clear stale `burp_needed` flags on offline jars so default selection never pre-selects them.
      const sanitized = containers.map((jar) =>
        jar.burp_needed && !_hasLiveJarRh(jar) ? { ...jar, burp_needed: false } : jar,
      );
      this._selectedBurpIds = defaultBurpSelectionIds(sanitized);
    }
    this._burpConfirm.open("burp", {
      open: "[data-burp-pick]",
      returnPrimary: '[data-log-burp="true"]',
    });
  }

  private _toggleBurpContainer(containerId: string): void {
    if (this._loggingBurp) return;
    if (this._selectedBurpIds.includes(containerId)) {
      this._selectedBurpIds = this._selectedBurpIds.filter((id) => id !== containerId);
    } else {
      this._selectedBurpIds = [...this._selectedBurpIds, containerId];
    }
  }

  private _dismissActionError = (): void => {
    this._actionError = null;
    focusFirstAvailable(this, ['[data-log-burp="true"]', "button"]);
  };

  private async _confirmLogBurp(): Promise<void> {
    const hass = this._widget.hass;
    const data = this._widget.data;
    const statusEid = _trimmedStr(data?.status_entity_id);
    const containers = _foundContainers(data);
    const validIds = new Set(containers.map((c) => c.container_id));
    const selectedIds = [...new Set(this._selectedBurpIds)].filter((id) => validIds.has(id));
    if (!hass || !statusEid || selectedIds.length === 0 || this._loggingBurp) {
      return;
    }
    const gen = this._configGen;
    const lang = this._lang();
    const labels = this._labels();
    const noteText = buildBurpJournalNote(containers, lang, labels, selectedIds);
    this._loggingBurp = true;
    this._actionError = null;
    try {
      await callHaService(
        hass,
        "kraut_control",
        "add_journal_entry",
        {
          content: noteText,
          tags: ["note"],
          curing_container_ids: selectedIds,
        },
        { entity_id: statusEid },
      );
      if (!this.isConnected || gen !== this._configGen) return;
      const serverNowMs = this._widget.serverNowMs();
      const nowIso = new Date(serverNowMs).toISOString();
      const updatedRecent = _cloneBurpMap(this._recentBurpedAt);
      for (const cid of selectedIds) {
        updatedRecent[cid] = nowIso;
      }
      this._recentBurpedAt = updatedRecent;
      this._reconcileOptimisticBurps(_foundContainers(this._widget.data));
      this._lastLoggedAt = nowIso;
      this._nowMs = serverNowMs;
      // Clear busy before closing so focus restoration onto the trigger button is not blocked by `disabled`.
      this._loggingBurp = false;
      this._burpConfirm.close(true);
      this._syncAgeTimer();
      showToast(this._t("log_burp_toast"), { host: this, kind: "success" });
      if (!this._widget.isSubscribed) {
        void this._widget.refresh();
      }
    } catch (err) {
      if (!this.isConnected || gen !== this._configGen) return;
      this._actionError = `${this._t("log_burp_error")} ${extractHaErrorMessage(err, undefined, this._lang())}`;
    } finally {
      if (this.isConnected && gen === this._configGen) {
        this._loggingBurp = false;
      }
    }
  }

  private _effectiveLastBurpedAt(jar: CuringContainerPayload): string | null {
    // Surviving `_recentBurpedAt` entries are always newer than `jar.last_burped_at`
    // because `_reconcileOptimisticBurps` prunes server-confirmed timestamps on every push/save.
    if (Object.hasOwn(this._recentBurpedAt, jar.container_id)) {
      return this._recentBurpedAt[jar.container_id];
    }
    return _trimmedStr(jar.last_burped_at) || null;
  }

  private _renderEquilibriumStatusText(drying: CuringDryingPayload, lang: string): string {
    const [eqLow, eqHigh] = _normalizeBand(
      drying.equilibrium_rh_band,
      _DEFAULT_EQUILIBRIUM_RH_BAND,
      true,
    );
    const lowStr = formatCompactNum(eqLow, lang);
    const highStr = formatCompactNum(eqHigh, lang);
    const limitStr = formatCompactNum(eqHigh + EQUILIBRIUM_RESET_RH_MARGIN_PCT, lang);
    switch (drying.equilibrium_state) {
      case "ready":
        return this._t("eq_state_ready");
      case "holding":
        return this._t("eq_state_holding", { low: lowStr, high: highStr });
      case "paused_intervention":
        return typeof drying.equilibrium_hours === "number" &&
          Number.isFinite(drying.equilibrium_hours) &&
          drying.equilibrium_hours > 0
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
    const validStatus =
      check.status === "ok" || check.status === "low" || check.status === "high"
        ? check.status
        : "unavailable";
    const liveVal =
      validStatus !== "unavailable" &&
      typeof check.value === "number" &&
      Number.isFinite(check.value)
        ? check.value
        : null;
    const effectiveStatus = liveVal !== null ? validStatus : "unavailable";
    const valStr =
      liveVal === null
        ? this._t("check_unavailable")
        : kind === "temp"
          ? formatTemp(liveVal, lang)
          : formatPercent(liveVal, 1, lang);
    const [bandLow, bandHigh] = _normalizeBand(
      check.band,
      kind === "temp" ? _DEFAULT_DRYING_TEMP_BAND : _DEFAULT_DRYING_RH_BAND,
      kind === "rh",
    );
    const lowStr = formatCompactNum(bandLow, lang);
    const highStr = formatCompactNum(bandHigh, lang);
    const rawUnit = _trimmedStr(check.unit) || (kind === "temp" ? "°C" : "%");
    const unitDisplay = rawUnit === "%" ? (isGermanLang(lang) ? "\u00a0%" : "%") : ` ${rawUnit}`;
    const targetText = this._t("check_target_hint", {
      low: lowStr,
      high: highStr,
      unit: unitDisplay,
    });

    let icon = "mdi:help-circle-outline";
    let statusWord: string | null = null;
    if (effectiveStatus === "ok") {
      icon = "mdi:check-circle-outline";
      statusWord = this._t("check_ok");
    } else if (effectiveStatus === "low") {
      icon = "mdi:arrow-down-circle-outline";
      statusWord = this._t("check_low");
    } else if (effectiveStatus === "high") {
      icon = "mdi:arrow-up-circle-outline";
      statusWord = this._t("check_high");
    }
    const entityId = _trimmedStr(check.entity_id);
    const titleText = statusWord ? `${targetText} · ${statusWord}` : targetText;
    const ariaLabel = entityId
      ? `${label} ${valStr} (${titleText})${formatDashSep(lang)}${this._t("open_details")}`
      : `${label} ${valStr} (${titleText})`;

    return html`
      <button
        type="button"
        class="cur-check-chip is-${effectiveStatus}"
        data-climate-check=${kind}
        ?disabled=${!entityId}
        title=${titleText}
        aria-label=${ariaLabel}
        @click=${() => dispatchMoreInfo(this, entityId)}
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
    journalPath: string,
    lang: string,
    entryId?: string,
  ): TemplateResult {
    const tone = equilibriumTone(drying.equilibrium_state);
    const icon = equilibriumIcon(drying.equilibrium_state);
    const statusText = this._renderEquilibriumStatusText(drying, lang);
    const pct =
      typeof drying.equilibrium_pct === "number" && Number.isFinite(drying.equilibrium_pct)
        ? _clampPercent(drying.equilibrium_pct)
        : 0;
    const eqHours =
      typeof drying.equilibrium_hours === "number" && Number.isFinite(drying.equilibrium_hours)
        ? Math.max(0, drying.equilibrium_hours)
        : Number.NaN;
    const eqTargetHours =
      typeof drying.equilibrium_target_hours === "number" &&
      Number.isFinite(drying.equilibrium_target_hours) &&
      drying.equilibrium_target_hours > 0
        ? drying.equilibrium_target_hours
        : _DEFAULT_EQUILIBRIUM_TARGET_HOURS;
    const hoursStr = formatCompactNum(eqHours, lang);
    const targetStr = formatCompactNum(eqTargetHours, lang);
    const [minDays, maxDays] = _normalizeBand(
      drying.typical_days_band,
      _DEFAULT_TYPICAL_DRYING_DAYS_BAND,
    );
    const plannedDays =
      drying.planned_drying_is_custom &&
      typeof drying.planned_drying_days === "number" &&
      Number.isFinite(drying.planned_drying_days) &&
      drying.planned_drying_days > 0
        ? Math.round(drying.planned_drying_days)
        : null;
    const dryingDayRef = plannedDays
      ? this._t("drying_day_planned", { days: plannedDays })
      : this._t("drying_day_target", {
          min: Math.round(minDays),
          max: Math.round(maxDays),
        });
    const [eqLow, eqHigh] = _normalizeBand(
      drying.equilibrium_rh_band,
      _DEFAULT_EQUILIBRIUM_RH_BAND,
      true,
    );
    const [rhLow, rhHigh] = _normalizeBand(drying.rh_check.band, _DEFAULT_DRYING_RH_BAND, true);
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
    const dryingDay = _safePositiveDay(drying.drying_day);
    const eqEntityId = _trimmedStr(drying.equilibrium_entity_id);
    const cleanEntryId = _trimmedStr(entryId);
    const eqBtnAria = eqEntityId
      ? `${dryingTitle}${formatDashSep(lang)}${this._t("open_details")}`
      : dryingTitle;

    return html`
      <div class="cur-drying" data-drying-block="true">
        <div class="cur-drying-head">
          <div class="cur-drying-left">
            <span class="kc-icon-circle is-${tone}" aria-hidden="true">
              <ha-icon icon=${icon}></ha-icon>
            </span>
            <div class="cur-drying-titles">
              <div class="cur-title-row">
                <button
                  type="button"
                  class="cur-drying-ident"
                  data-drying-eq-btn="true"
                  ?disabled=${!eqEntityId}
                  title=${eqEntityId ? this._t("open_details") : nothing}
                  aria-label=${eqBtnAria}
                  @click=${() => dispatchMoreInfo(this, eqEntityId)}
                >
                  <span class="cur-drying-title">${dryingTitle}</span>
                  ${
                    eqEntityId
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
            <span class="cur-day-val">${this._t("drying_day", { day: dryingDay })}</span>
            <span class="cur-day-ref">${dryingDayRef}</span>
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
            aria-valuetext=${eqProgressText}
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
                    @click=${() => {
                      requestRunHandoff({
                        ...(cleanEntryId ? { entryId: cleanEntryId } : {}),
                        tab: "overview",
                        scrollTo: "lifecycle",
                      });
                      navigateToLovelacePath(journalPath);
                    }}
                  >
                    <span>${this._t("eq_next_step_btn")}</span>
                    <ha-icon
                      class="kc-drill-icon cur-next-chev"
                      icon="mdi:chevron-right"
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                </div>
              `
            : nothing
        }
      </div>
    `;
  }

  private _renderCuringContextBlock(
    phaseDay: number | undefined,
    containers: readonly CuringContainerPayload[],
    lang: string,
  ): TemplateResult {
    const safeDay = _safePositiveDay(phaseDay);
    const week = computeCuringWeek(safeDay);
    const cadence = week <= 2 ? this._t("curing_cadence_early") : this._t("curing_cadence_late");
    const [lowRh, highRh] = _normalizeBand(
      containers[0]?.target_rh_band,
      _DEFAULT_EQUILIBRIUM_RH_BAND,
      true,
    );
    const lowStr = formatCompactNum(lowRh, lang);
    const highStr = formatCompactNum(highRh, lang);
    return html`
      <div class="cur-drying" data-curing-context="true">
        <div class="cur-drying-head">
          <div class="cur-drying-left">
            <span class="kc-icon-circle is-ok" aria-hidden="true">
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
            <span class="cur-day-val">${this._t("drying_day", { day: safeDay })}</span>
            <span class="cur-day-ref">${this._t("curing_week", { week })}</span>
          </div>
        </div>
      </div>
    `;
  }

  private _renderBurpBanner(dueContainers: readonly CuringContainerPayload[]): TemplateResult {
    const names = dueContainers.map((c) => _displayJarName(c)).join(", ");
    const text =
      dueContainers.length === 1
        ? this._t("burp_banner_single", { names })
        : this._t("burp_banner_multi", { count: dueContainers.length, names });
    return html`
      <div
        class="kc-alert is-warn cur-burp-banner"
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
    calHandoff?: { entryId: string; settingsPath: string } | null,
  ): TemplateResult {
    const labels = this._labels();
    const jarName = _displayJarName(jar);
    const tone = jarStatusTone(jar.rh_status);
    const statusIcon = jarStatusIcon(jar.rh_status);
    const statusLabel = this._t(jarStatusLabelKey(jar.rh_status));
    const burpDue = _isJarBurpDue(jar);
    const gauge = computeJarGauge(
      jar.humidity_pct,
      jar.target_rh_band,
      jar.burp_alert_rh_pct,
      jar.rh_status,
      sharedScale,
    );

    const rhText = _hasLiveJarRh(jar) ? formatPercent(jar.humidity_pct, 1, lang) : "—";
    const lowStr = formatCompactNum(gauge.targetLow, lang);
    const highStr = formatCompactNum(gauge.targetHigh, lang);
    const burpStr = formatCompactNum(gauge.burpThreshold, lang);
    const targetBandText = this._t("jar_target_band", { low: lowStr, high: highStr });
    const burpThresholdText = this._t("jar_burp_threshold", { threshold: burpStr });
    const openDetails = this._t("open_details");

    const burpEntity = _trimmedStr(jar.entities?.burp_needed);
    const humidityEntity = _trimmedStr(jar.entities?.humidity);
    const tempEntity = _trimmedStr(jar.entities?.temperature);

    const ariaGauge = this._t("aria_jar_gauge", {
      name: jarName,
      value: rhText,
      status: statusLabel,
      low: lowStr,
      high: highStr,
      threshold: burpStr,
    });
    const ariaRhBtn = humidityEntity
      ? this._t("aria_jar_rh_btn", {
          name: jarName,
          value: rhText,
          status: statusLabel,
          details: openDetails,
        })
      : this._t("aria_jar_rh_readonly", {
          name: jarName,
          value: rhText,
          status: statusLabel,
        });
    const ariaStatusBtn = this._t("aria_jar_status_btn", {
      name: jarName,
      status: statusLabel,
      details: openDetails,
    });

    const rhValueClass = tone === "muted" ? "is-muted" : "";
    const lastBurpedAge = formatRelativeBurpAge(this._effectiveLastBurpedAt(jar), nowMs, labels);

    const liveTemp =
      typeof jar.temperature_c === "number" && Number.isFinite(jar.temperature_c)
        ? jar.temperature_c
        : null;
    const tempValText = liveTemp !== null ? formatTemp(liveTemp, lang) : "—";
    const ariaTempBtn =
      liveTemp !== null
        ? tempEntity
          ? this._t("aria_jar_temp_btn", {
              name: jarName,
              value: tempValText,
              details: openDetails,
            })
          : this._t("aria_jar_temp_readonly", {
              name: jarName,
              value: tempValText,
            })
        : `${jarName}: ${this._t("jar_temp_unavailable")}${tempEntity ? `${formatDashSep(lang)}${openDetails}` : ""}`;

    const rhCalOffset =
      typeof jar.rh_calibration_offset === "number" &&
      Number.isFinite(jar.rh_calibration_offset) &&
      jar.rh_calibration_offset !== 0
        ? jar.rh_calibration_offset
        : null;
    const tempCalOffset =
      typeof jar.temp_calibration_offset === "number" &&
      Number.isFinite(jar.temp_calibration_offset) &&
      jar.temp_calibration_offset !== 0
        ? jar.temp_calibration_offset
        : null;
    const calDue = jar.calibration_due === true;
    const hasCalInfo = rhCalOffset !== null || tempCalOffset !== null || calDue;
    const calBadgeParts: string[] = [];
    const calTipParts: string[] = [];
    if (rhCalOffset !== null) {
      const rhOffStr = formatSignedOffset(rhCalOffset, "%", lang, 1);
      calBadgeParts.push(rhOffStr);
      if (typeof jar.rh_raw_pct === "number" && Number.isFinite(jar.rh_raw_pct)) {
        calTipParts.push(
          this._t("jar_cal_tooltip", {
            raw: formatPercent(jar.rh_raw_pct, 1, lang),
            corrected: rhText,
            offset: rhOffStr,
          }),
        );
      } else {
        calTipParts.push(this._t("jar_cal_offset_badge", { offset: rhOffStr }));
      }
    }
    if (tempCalOffset !== null) {
      const tempOffStr = formatSignedOffset(tempCalOffset, "°C", lang, 1);
      calBadgeParts.push(tempOffStr);
      if (typeof jar.temp_raw_c === "number" && Number.isFinite(jar.temp_raw_c)) {
        calTipParts.push(
          this._t("jar_cal_tooltip", {
            raw: formatTemp(jar.temp_raw_c, lang),
            corrected: tempValText,
            offset: tempOffStr,
          }),
        );
      } else {
        calTipParts.push(this._t("jar_cal_offset_badge", { offset: tempOffStr }));
      }
    }
    const calBadgeLabel =
      calBadgeParts.length > 0
        ? this._t("jar_cal_offset_badge", { offset: calBadgeParts.join(" · ") })
        : "";
    const calTooltipText = calTipParts.join(" · ");
    const calDueTooltip = isGermanLang(lang)
      ? "Sensorkalibrierung ist über 12 Monate alt – im Einstellungs-Hub → Sensoren & Positionierung neu kalibrieren."
      : "Sensor calibration is over 12 months old — recalibrate in Settings Hub → Sensors & Placement.";
    const calDueBadgeText = this._t("jar_cal_due_badge");

    return html`
      <div
        class="cur-jar ${burpDue ? "is-burp-needed" : ""}"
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
            <span class="cur-jar-name" title=${jarName}>${jarName}</span>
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
                    @click=${() => dispatchMoreInfo(this, burpEntity)}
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
              @click=${() => dispatchMoreInfo(this, humidityEntity)}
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
                      class="cur-jar-temp-btn kc-tabular ${liveTemp === null ? "is-unavailable" : ""}"
                      data-jar-temp=${jar.container_id}
                      ?disabled=${!tempEntity}
                      aria-label=${ariaTempBtn}
                      title=${liveTemp === null ? this._t("jar_temp_unavailable") : tempEntity ? openDetails : nothing}
                      @click=${() => dispatchMoreInfo(this, tempEntity)}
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
            <span class="cur-jar-target-burp ${burpDue ? "is-alert" : ""}">
              ${burpThresholdText}
            </span>
          </span>
        </div>

        ${renderBulletGauge({
          wrapperClass: humidityEntity ? "cur-gauge is-clickable" : "cur-gauge",
          ariaLabel: ariaGauge,
          title: ariaGauge,
          onClick: humidityEntity ? () => dispatchMoreInfo(this, humidityEntity) : undefined,
          zones: [
            { widthPct: gauge.tooDryPct, className: "cur-gauge-too-dry" },
            { leftPct: gauge.burpPct, className: "cur-gauge-danger" },
          ],
          band: gauge.widthPct > 0 ? { leftPct: gauge.lowPct, widthPct: gauge.widthPct } : null,
          ticks: [{ leftPct: gauge.burpPct, className: "cur-gauge-burp-tick" }],
          needlePct: gauge.needlePct,
          needleClass: `cur-gauge-needle is-${tone}`,
          decimals: 1,
        })}

        ${
          lastBurpedAge
            ? html`
                <div class="cur-jar-meta kc-tabular" data-jar-last-burped=${jar.container_id}>
                  <ha-icon icon="mdi:history" aria-hidden="true"></ha-icon>
                  <span>${this._t("jar_last_burped", { age: lastBurpedAge })}</span>
                </div>
              `
            : nothing
        }

        ${
          hasCalInfo
            ? html`
                <div class="cur-jar-cal-row" data-jar-cal=${jar.container_id}>
                  ${
                    calBadgeLabel
                      ? html`
                          <span
                            class="kc-chip is-compact is-info has-tip cur-cal-chip"
                            data-jar-cal-offset=${jar.container_id}
                          >
                            <span>${calBadgeLabel}</span>
                            <kc-tooltip
                              class="kc-chip-tip"
                              .text=${calTooltipText}
                              .label=${`${jarName}: ${calBadgeLabel}`}
                            ></kc-tooltip>
                          </span>
                        `
                      : nothing
                  }
                  ${
                    calDue
                      ? html`
                          ${
                            calHandoff
                              ? html`
                                  <span
                                    class="kc-chip is-compact is-warn has-tip is-interactive cur-cal-due-chip"
                                    data-jar-cal-due=${jar.container_id}
                                  >
                                    <button
                                      type="button"
                                      class="kc-chip-main"
                                      data-action="open-calibration-settings"
                                      aria-label=${`${calDueBadgeText}: ${jarName}`}
                                      title=${calDueTooltip}
                                      @click=${() => {
                                        requestSettingsHandoff({
                                          ...(calHandoff.entryId
                                            ? { scopeId: calHandoff.entryId }
                                            : {}),
                                          groupKey: "sensors_placement",
                                        });
                                        navigateToLovelacePath(calHandoff.settingsPath);
                                      }}
                                    >
                                      <ha-icon icon="mdi:calendar-alert" aria-hidden="true"></ha-icon>
                                      <span>${calDueBadgeText}</span>
                                      <ha-icon
                                        class="kc-drill-icon"
                                        icon="mdi:chevron-right"
                                        aria-hidden="true"
                                      ></ha-icon>
                                    </button>
                                    <kc-tooltip
                                      class="kc-chip-tip"
                                      .text=${calDueTooltip}
                                      .label=${`${jarName}: ${calDueBadgeText}`}
                                    ></kc-tooltip>
                                  </span>
                                `
                              : html`
                                  <span
                                    class="kc-chip is-compact is-warn has-tip cur-cal-due-chip"
                                    data-jar-cal-due=${jar.container_id}
                                    title=${calDueTooltip}
                                  >
                                    <ha-icon icon="mdi:calendar-alert" aria-hidden="true"></ha-icon>
                                    <span>${calDueBadgeText}</span>
                                    <kc-tooltip
                                      class="kc-chip-tip"
                                      .text=${calDueTooltip}
                                      .label=${`${jarName}: ${calDueBadgeText}`}
                                    ></kc-tooltip>
                                  </span>
                                `
                          }
                        `
                      : nothing
                  }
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
    const [lowRh, highRh] = _normalizeBand(
      containers[0]?.target_rh_band,
      _DEFAULT_EQUILIBRIUM_RH_BAND,
      true,
    );
    const lowStr = formatCompactNum(lowRh, lang);
    const highStr = formatCompactNum(highRh, lang);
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
    const selectedSet = new Set(this._selectedBurpIds);
    const previewNote = buildBurpJournalNote(containers, lang, labels, selectedSet);
    const hasSelection = containers.some((jar) => selectedSet.has(jar.container_id));
    const hasTooDrySelected = containers.some(
      (jar) => selectedSet.has(jar.container_id) && jar.rh_status === "too_dry",
    );
    return html`
      <div
        id="cur-burp-panel"
        class="cur-burp-panel"
        role="region"
        aria-labelledby="cur-burp-panel-title"
        aria-busy=${this._loggingBurp ? "true" : nothing}
        data-burp-panel="true"
      >
        <span id="cur-burp-panel-title" class="cur-burp-panel-title">
          ${this._t("log_burp_picker_title")}
        </span>
        <div
          class="cur-burp-picks"
          role="group"
          aria-labelledby="cur-burp-panel-title"
        >
          ${containers.map((jar) => {
            const selected = selectedSet.has(jar.container_id);
            return html`
              <button
                type="button"
                class="kc-chip is-filter cur-burp-pick-chip"
                data-burp-pick=${jar.container_id}
                aria-pressed=${selected ? "true" : "false"}
                ?disabled=${this._loggingBurp}
                @click=${() => this._toggleBurpContainer(jar.container_id)}
              >
                <ha-icon
                  icon=${selected ? "mdi:check-circle" : "mdi:circle-outline"}
                  aria-hidden="true"
                ></ha-icon>
                <span>${_displayJarName(jar)}</span>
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
            <span>${this._t("log_burp_cancel")}</span>
          </button>
          <button
            type="button"
            class="kc-btn-tonal"
            data-burp-confirm="true"
            aria-busy=${this._loggingBurp ? "true" : nothing}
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

  private _isAdminUser(): boolean {
    return this._widget.hass?.user?.is_admin !== false;
  }

  private _openIntegrationSettings = (): void => {
    navigateToLovelacePath(_INTEGRATION_SETTINGS_PATH);
  };

  private _renderAddContainerButton(): TemplateResult | typeof nothing {
    if (!this._isAdminUser()) return nothing;
    return html`
      <button
        type="button"
        class="kc-btn-secondary cur-add-jar-btn"
        data-add-curing-container="true"
        @click=${this._openIntegrationSettings}
      >
        <ha-icon icon="mdi:plus-circle-outline" aria-hidden="true"></ha-icon>
        <span>${this._t("add_container_btn")}</span>
        <ha-icon class="kc-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
      </button>
    `;
  }

  private _renderHeader(
    growboxName?: string,
    badgeTone: IconBadgeTone = "primary",
  ): TemplateResult | typeof nothing {
    if (this._config.show_header === false) return nothing;
    const cleanGrowbox = _trimmedStr(growboxName);
    return renderCardHeader({
      icon: "mdi:bottle-tonic-outline",
      badgeTone,
      title: this._t("title"),
      trailing: cleanGrowbox
        ? html`<div class="kc-card-header-badges"><span class="kc-badge">${cleanGrowbox}</span></div>`
        : nothing,
    });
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
          ${this._renderHeader(this._config.growbox, "error")}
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
          <div class="kc-skeleton" role="status" aria-busy="true" aria-label=${this._t("loading")}>
            <div class="kc-skel-row" aria-hidden="true">
              <span class="kc-skel-box" style="width:58%;height:20px"></span>
              <span class="kc-skel-box" style="width:54px;height:18px"></span>
            </div>
            <span class="kc-skel-box" style="width:100%;height:8px;border-radius:999px" aria-hidden="true"></span>
            <div class="kc-skel-row" aria-hidden="true">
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
            message: _trimmedStr(data?.empty_message) || this._t("not_found"),
          })}
        </ha-card>
      `;
    }

    const drying = data.drying ?? null;
    const containers = _foundContainers(data);
    const dueContainers = containers.filter(_isJarBurpDue);
    const burpCount = dueContainers.length;
    const showBurpBanner =
      dueContainers.length > 0 && this._config.suppress_redundant_alerts !== true;

    if (!drying && containers.length === 0) {
      if (data.phase === "curing") {
        const day = _safePositiveDay(data.phase_day);
        const addBtn = this._renderAddContainerButton();
        return html`
          <ha-card>
            ${this._renderHeader(data.growbox, "ok")}
            <div class="kc-stack">
              ${this._renderCuringContextBlock(day, containers, lang)}
              ${renderCardEmptyState({
                icon: "mdi:bottle-tonic-outline",
                message: this._t("empty_curing_phase", { day }),
                extraClass: "cur-empty-inline",
                dataState: "empty-curing",
              })}
              ${addBtn !== nothing ? html`<div class="cur-empty-actions">${addBtn}</div>` : nothing}
            </div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          ${this._renderHeader(data.growbox)}
          ${renderCardEmptyState({
            icon: "mdi:bottle-tonic-outline",
            message: this._t("empty_no_data"),
            dataState: "empty-curing",
          })}
        </ha-card>
      `;
    }

    const nowMs = this._nowMs;
    const labels = this._labels();
    const sharedScale = computeSharedJarScale(containers);
    const showCuringContext = !drying && data.phase === "curing";
    const effectiveJournalPath =
      Object.hasOwn(this._config, "journal_path") && this._config.journal_path !== undefined
        ? _sanitizeNavPath(this._config.journal_path)
        : _sanitizeNavPath(data.journal_path);
    const effectiveSettingsPath =
      Object.hasOwn(this._config, "settings_path") && this._config.settings_path !== undefined
        ? _sanitizeNavPath(this._config.settings_path)
        : _sanitizeNavPath((data as { settings_path?: string | null }).settings_path);
    const calHandoff =
      this._isAdminUser() && effectiveSettingsPath
        ? { entryId: _trimmedStr(data.entry_id), settingsPath: effectiveSettingsPath }
        : null;
    const canLogBurp = containers.length > 0 && Boolean(_trimmedStr(data.status_entity_id));
    const lastLoggedAge = formatRelativeBurpAge(this._lastLoggedAt, nowMs, labels);
    const burpBtnLabel = this._loggingBurp
      ? this._t("log_burp_saving")
      : burpCount > 0
        ? this._t("log_burp_btn_due", { count: burpCount })
        : this._t("log_burp_btn");

    const headerBadgeTone = _resolveHeaderBadgeTone(drying, containers, burpCount);

    return html`
      <ha-card @keydown=${this._burpConfirm.handleKeydown}>
        ${this._renderHeader(data.growbox, headerBadgeTone)}
        <div class="kc-stack">
          <div
            class="kc-live-region ${showBurpBanner ? "" : "is-empty"}"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            ${showBurpBanner ? this._renderBurpBanner(dueContainers) : nothing}
          </div>

          ${drying ? this._renderDryingBlock(drying, effectiveJournalPath, lang, data.entry_id) : nothing}

          ${showCuringContext ? this._renderCuringContextBlock(data.phase_day, containers, lang) : nothing}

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
                    ${containers.map((jar) => this._renderJarRow(jar, sharedScale, nowMs, lang, calHandoff))}
                  </div>
                  ${this._renderGaugeLegend(containers, lang)}
                `
              : (data.phase === "drying" || data.phase === "curing") && this._isAdminUser()
                ? html`
                    <div class="cur-empty-jars-row" data-empty-drying-containers="true">
                      <span class="cur-empty-jars-hint">
                        ${this._t("empty_drying_containers_hint")}
                      </span>
                      ${this._renderAddContainerButton()}
                    </div>
                  `
                : nothing
          }

          ${
            this._actionError
              ? renderDismissibleAlert({
                  message: this._actionError,
                  dismissLabel: this._t("dismiss"),
                  onDismiss: this._dismissActionError,
                  extraClass: "cur-action-error",
                  dismissActionError: true,
                })
              : nothing
          }

          ${
            canLogBurp
              ? html`
                  <div class="kc-card-footer cur-footer">
                    ${
                      lastLoggedAge
                        ? html`
                            <span class="cur-footer-hint kc-tabular" data-last-logged-hint="true">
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
                      aria-controls=${this._burpConfirm.isOpen ? "cur-burp-panel" : nothing}
                      aria-busy=${this._loggingBurp ? "true" : nothing}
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

          ${this._burpConfirm.isOpen && canLogBurp ? this._renderBurpPickerPanel(containers, lang) : nothing}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-curing-card", KrautControlCuringCard);

registerCustomCard(cardMeta("kraut-control-curing-card").card);
