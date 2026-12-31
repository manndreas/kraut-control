/**
 * Home Assistant-native Controller Status & Active Health Card
 * (`custom:kraut-control-status-card`).
 *
 * 3-tier layout following `docs/dev/UI_STYLE_GUIDE.md`:
 * - Tier 1: Integrated active P0/P1 problem stack (0 px when healthy) with
 *   multi-line fault details, `hass-more-info` drill-down, and SPA navigation
 * - Tier 2: Single accessible primary status surface with semantic accent bar,
 *   multi-line wrapping reason, and WCAG AA `P0`–`P4` badge + `<kc-tooltip>`
 * - Tier 3: Active pause/hold/inspection countdown chips, paused-device tooltip,
 *   and direct "Resume Autopilot" action button
 * - Zero extra WebSocket traffic when `entity` is configured (pure reactive
 *   reads from `hass.states`)
 */

import { html, nothing, type TemplateResult } from "lit";

import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { IntervalController } from "../../controllers/interval.ts";
import type { WidgetDataController } from "../../controllers/widget_data.ts";

import "../../components/priority_badge.ts";
import { KC_STATUS_CHIPS_STYLES } from "../../components/status_chips.ts";
import "../../components/tooltip.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { STATUS_CARD_I18N } from "../../generated/i18n/status_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  acknowledgeFireShutdown,
  KC_FIRE_BANNER_STYLES,
  renderFireShutdownBanner,
} from "../../shared/fire_shutdown_banner.ts";
import { isPlainRecord, lookupOwnState, optText, ownAttrString } from "../../shared/guards.ts";
import { rememberActiveGrowbox, requestRunHandoff } from "../../shared/nav_handoff.ts";
import {
  escalateStatusTone,
  formatPriorityBadge,
  resolveActionHintChip,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  resolveStatusSubtitle,
  type StatusLocaleStrings,
} from "../../shared/status.ts";
import {
  KC_ALERT_ROW_STYLES,
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HassEntityState,
  HomeAssistant,
  PhaseTipPayload,
  StatusLungRoomContext,
  StatusTelemetryPayload,
} from "../../types.ts";
import { KrautWidgetCard } from "../base_card.ts";
import { cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  callHaService,
  dispatchMoreInfo,
  navigateToLovelacePath,
  normalizeCardLocale,
  quantizePowerState,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  resolveFieldGuidePath,
  sanitizeNavigationPath,
} from "../shared.ts";
import {
  collectActiveAlerts,
  collectActiveTimers,
  hasTelemetryContent,
  mergeTelemetryCarbonFilterAlert,
  normalizeContextLinks,
  type ResolvedStatusAlert,
  resolveMobileClimateEntityIds,
  resolveTelemetryAlerts,
  type StatusAlertConfig,
  type StatusContextLink,
  type StatusTimerConfig,
  shouldShowResumeAction,
} from "./helpers.ts";
import {
  type DerivedStatusView,
  renderStatusAlerts,
  renderStatusContextLinks,
  renderStatusFooter,
  renderStatusHero,
  renderStatusMissingState,
} from "./render_alerts.ts";
import { renderMobileClimateStrip, renderStatusTelemetrySection } from "./render_telemetry.ts";
import { STATUS_CARD_STYLES } from "./styles.ts";

export interface StatusCardConfig {
  type?: string;
  entity?: string;
  resume_entity?: string;
  growbox?: string;
  name?: string;
  context_subtitle?: string;
  context_links?: StatusContextLink[];
  language?: string;
  alerts?: StatusAlertConfig[];
  maintenance_pause_ends_entity?: string;
  manual_hold_ends_entity?: string;
  field_guide_path?: string | null;
  show_telemetry?: boolean;
  lung_room_path?: string | null;
  devices_path?: string | null;
  journal_path?: string | null;
  vpd_entity?: string;
  temp_entity?: string;
  rh_entity?: string;
}

const _TIMER_TICK_MS = 30_000;
const _HYDRATE_RETRY_COOLDOWN_MS = 15_000;

// Reject null, booleans, and blank strings that JS Number() silently coerces to 0 or 1.
function _parseExcludedCount(raw: unknown): number {
  let num: number;
  if (typeof raw === "number") {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return 0;
    num = Number(trimmed);
  } else {
    return 0;
  }
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.floor(num));
}

function _lookupValidOwnState(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  entityId: string | null | undefined,
): HassEntityState | undefined {
  const entry = lookupOwnState(states, entityId);
  return entry && typeof entry === "object" && typeof entry.state === "string" ? entry : undefined;
}

function _ownAttr(attrs: Readonly<Record<string, unknown>> | undefined, key: string): unknown {
  return attrs && Object.hasOwn(attrs, key) ? attrs[key] : undefined;
}

function _ownStringAttr(attrs: Readonly<Record<string, unknown>> | undefined, key: string): string {
  const val = _ownAttr(attrs, key);
  return typeof val === "string" ? val : "";
}

function _ownTrimmedConfigString(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  return optText(rec[key]) ?? undefined;
}

function _ownNullablePathConfig(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): { present: boolean; value: string | null } {
  if (!Object.hasOwn(rec, key) || rec[key] === undefined) {
    return { present: false, value: null };
  }
  const raw = rec[key];
  return { present: true, value: typeof raw === "string" ? raw.trim() : null };
}

function _filterAlertConfigs(raw: unknown): StatusAlertConfig[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is StatusAlertConfig => Boolean(item && typeof item === "object"));
}

function _normalizeStatusConfig(raw: unknown): {
  config: StatusCardConfig;
  contextLinks: StatusContextLink[];
} {
  if (!isPlainRecord(raw)) {
    return { config: {}, contextLinks: [] };
  }
  const config: StatusCardConfig = {};
  const strKeys = [
    "type",
    "entity",
    "resume_entity",
    "growbox",
    "name",
    "context_subtitle",
    "language",
    "maintenance_pause_ends_entity",
    "manual_hold_ends_entity",
    "vpd_entity",
    "temp_entity",
    "rh_entity",
  ] as const;
  for (const key of strKeys) {
    const val = _ownTrimmedConfigString(raw, key);
    if (val !== undefined) {
      config[key] = val;
    }
  }
  const pathKeys = ["field_guide_path", "lung_room_path", "devices_path", "journal_path"] as const;
  for (const key of pathKeys) {
    const parsed = _ownNullablePathConfig(raw, key);
    if (parsed.present) {
      config[key] = parsed.value;
    }
  }
  if (Object.hasOwn(raw, "show_telemetry") && typeof raw.show_telemetry === "boolean") {
    config.show_telemetry = raw.show_telemetry;
  }
  if (Object.hasOwn(raw, "alerts") && Array.isArray(raw.alerts)) {
    config.alerts = _filterAlertConfigs(raw.alerts);
  }
  const contextLinks = normalizeContextLinks(
    Object.hasOwn(raw, "context_links") ? raw.context_links : undefined,
  );
  return { config, contextLinks };
}

export class KrautControlStatusCard extends KrautWidgetCard<
  StatusCardConfig,
  StatusTelemetryPayload
> {
  protected static override _meta = cardMeta("kraut-control-status-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_ALERT_STYLES,
    KC_ALERT_ROW_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_STATUS_CHIPS_STYLES,
    KC_FIRE_BANNER_STYLES,
    STATUS_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _resolvedEntity: { state: true },
    _hydrating: { state: true },
    _hydrateError: { state: true },
    _notFound: { state: true },
    _busy: { state: true },
    _hintBusy: { state: true },
    _fireAckBusy: { state: true },
    _fireAckError: { state: true },
    _error: { state: true },
    _stateSig: { state: true },
    _nowMs: { state: true },
  };

  private _hydrateSeq = 0;
  private _resumeSeq = 0;
  private _hintSeq = 0;
  private _fireAckSeq = 0;
  private _hydrateAttemptedKey = "";
  private _hydrateRetryAfterMs = 0;
  private _hydratedResumeEntity: string | null = null;
  private _hydratedMaintEndsEntity: string | null = null;
  private _hydratedHoldEndsEntity: string | null = null;
  private _hydratedAlerts: readonly StatusAlertConfig[] | undefined = undefined;
  private _hydratedFieldGuidePath: string | null | undefined = undefined;
  private _hydratedEntryId: string | null = null;
  private _contextLinksCache: StatusContextLink[] = [];
  private _lastHasActiveTimers = false;
  private _restoreFocusAfterHydrateRetry = false;
  private _restoreFocusAfterTelemetryRetry = false;
  private readonly _countdown = new IntervalController(this);
  private readonly _fireConfirm = new ConfirmActionController<"fire_ack">(this, {
    isBusy: () => this._fireAckBusy,
  });
  private get _telemetry(): WidgetDataController<StatusTelemetryPayload> {
    return this._widget;
  }

  private readonly _onCountdownTick = (): void => {
    this._nowMs = Date.now();
  };

  private readonly _onRetryHydrate = (): void => {
    this._restoreFocusAfterHydrateRetry = true;
    this._hydrateRetryAfterMs = 0;
    this._hydrateAttemptedKey = "";
    this._hydrateError = null;
    this._notFound = false;
    void this._hydrateEntity();
  };

  private readonly _onRetryTelemetry = (): void => {
    this._restoreFocusAfterTelemetryRetry = true;
    this._telemetry.retry();
  };

  declare private _resolvedEntity: string | null;
  declare private _hydrating: boolean;
  declare private _hydrateError: string | null;
  declare private _notFound: boolean;
  declare private _busy: boolean;
  declare private _hintBusy: boolean;
  declare private _fireAckBusy: boolean;
  declare private _fireAckError: string | null;
  declare private _error: string | null;
  declare private _stateSig: string;
  declare private _nowMs: number;

  constructor() {
    // Stays dormant (`hass = null`) unless `show_telemetry: true`, preserving zero WS traffic
    // for compact Lung-Room and legacy entity-only status cards.
    super({
      subscribeType: "kraut_control/subscribe_status_telemetry",
      fallbackType: "kraut_control/status_telemetry",
      initialConfig: {},
      retryCooldownMs: 30_000,
    });
    this._resolvedEntity = null;
    this._hydrating = false;
    this._hydrateError = null;
    this._notFound = false;
    this._busy = false;
    this._hintBusy = false;
    this._fireAckBusy = false;
    this._fireAckError = null;
    this._error = null;
    this._stateSig = "";
    this._nowMs = Date.now();
  }

  protected override _normalizeConfig(
    _raw: Record<string, unknown>,
    rawInput?: unknown,
  ): StatusCardConfig {
    return _normalizeStatusConfig(rawInput as StatusCardConfig).config;
  }

  protected override _wsParams(): Record<string, unknown> {
    return this._telemetryWsParams();
  }

  protected override _watchKey(): string {
    return this._computeTelemetryWatchKey();
  }

  protected override _onPayload(payload: StatusTelemetryPayload): void {
    const entryId = payload.found ? optText(payload.entry_id) : null;
    if (entryId) {
      rememberActiveGrowbox(entryId, payload.growbox);
    }
    const fire = payload.found ? payload.fire_shutdown : null;
    this._fireConfirm.reconcile(() => Boolean(fire?.active && fire.can_acknowledge));
    if (!fire?.active) {
      this._fireAckError = null;
    }
  }

  private _needsFireTelemetry(): boolean {
    return this._lookupStatusState()?.state === "emergency_fire_shutdown";
  }

  private _isTelemetryFeedEnabled(): boolean {
    return this._config.show_telemetry === true || this._needsFireTelemetry();
  }

  protected override _shouldFeedWidget(): boolean {
    return this._isTelemetryFeedEnabled();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    this._ensureCountdownTimer(this._hasActiveTimers());
    if (
      !this._resolvedEntity &&
      this._hass &&
      !this._hydrating &&
      ((!this._notFound && !this._hydrateError) || Date.now() >= this._hydrateRetryAfterMs)
    ) {
      void this._hydrateEntity();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._hydrateSeq += 1;
    this._resumeSeq += 1;
    this._hintSeq += 1;
    this._fireAckSeq += 1;
    this._hydrating = false;
    this._busy = false;
    this._hintBusy = false;
    this._fireAckBusy = false;
    this._fireConfirm.reset();
    this._restoreFocusAfterHydrateRetry = false;
    this._restoreFocusAfterTelemetryRetry = false;
  }

  private _hasFocusWithinHost(): boolean {
    const root = this.getRootNode() as Document | ShadowRoot;
    // Checking the enclosing root's activeElement avoids cross-shadow focus leaks and DOM-shim quirks.
    return root.activeElement === this;
  }

  protected override updated(): void {
    this._ensureCountdownTimer(this._lastHasActiveTimers);
    if (this._restoreFocusAfterHydrateRetry && !this._hydrating) {
      this._restoreFocusAfterHydrateRetry = false;
      if (!this._hasFocusWithinHost()) {
        const target = this._hydrateError
          ? this.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry-hydrate"]')
          : this.shadowRoot?.querySelector<HTMLButtonElement>(".st-primary-btn");
        target?.focus();
      }
    }
    if (
      this._restoreFocusAfterTelemetryRetry &&
      !this._telemetry.loading &&
      !this._telemetry.isInFlight
    ) {
      this._restoreFocusAfterTelemetryRetry = false;
      if (!this._hasFocusWithinHost()) {
        const target = this._telemetry.error
          ? this.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="retry-telemetry"]')
          : (this.shadowRoot?.querySelector<HTMLButtonElement>("[data-telemetry-block] button") ??
            this.shadowRoot?.querySelector<HTMLButtonElement>(".st-primary-btn"));
        target?.focus();
      }
    }
  }

  override setConfig(config: StatusCardConfig): void {
    const prev = this._config;
    const { config: next, contextLinks } = _normalizeStatusConfig(config);
    const targetChanged =
      (prev.growbox ?? "") !== (next.growbox ?? "") || (prev.entity ?? "") !== (next.entity ?? "");
    const langChanged = (prev.language ?? "") !== (next.language ?? "");
    const resumeChanged = (prev.resume_entity ?? "") !== (next.resume_entity ?? "");
    this._config = next;
    this._hasConfig = true;
    // Display-only Lung Room growbox links (never triggers WS subscriptions or hydration).
    this._contextLinksCache = contextLinks;
    if (next.entity) {
      this._resolvedEntity = next.entity;
    } else if (targetChanged || langChanged) {
      this._resolvedEntity = null;
    }
    if (targetChanged || langChanged) {
      this._hydratedResumeEntity = null;
      this._hydratedMaintEndsEntity = null;
      this._hydratedHoldEndsEntity = null;
      this._hydratedAlerts = undefined;
      this._hydratedFieldGuidePath = undefined;
      this._hydratedEntryId = null;
      this._hydrateSeq += 1;
      this._hydrating = false;
      this._hydrateError = null;
      this._notFound = false;
      this._hydrateAttemptedKey = "";
      this._hydrateRetryAfterMs = 0;
      this._restoreFocusAfterHydrateRetry = false;
    }
    if (targetChanged || resumeChanged) {
      this._resumeSeq += 1;
      this._busy = false;
    }
    if (targetChanged) {
      this._hintSeq += 1;
      this._hintBusy = false;
      this._fireAckSeq += 1;
      this._fireAckBusy = false;
      this._fireAckError = null;
      this._fireConfirm.reset();
      this._error = null;
      this._restoreFocusAfterTelemetryRetry = false;
    }
    this._nowMs = Date.now();
    this._syncStateSignature();
    const feedTelemetry = this._isTelemetryFeedEnabled();
    if (!feedTelemetry) {
      this._restoreFocusAfterTelemetryRetry = false;
      this._telemetry.setHass(null);
      this._telemetry.resetForConfig(true, false, { resync: false });
    } else {
      this._telemetry.resetForConfig(targetChanged, false, {
        resync: targetChanged || langChanged || prev.show_telemetry !== true,
      });
      if (this._hass) {
        this._telemetry.setHass(this._hass);
      }
    }
    if (!this._resolvedEntity && this._hass && !this._hydrating) {
      void this._hydrateEntity();
    }
  }

  override set hass(hass: HomeAssistant | null | undefined) {
    this._hass = hass ?? null;
    if (!this._hass) {
      this._hydrateSeq += 1;
      this._resumeSeq += 1;
      this._hintSeq += 1;
      this._fireAckSeq += 1;
      this._hydrating = false;
      this._busy = false;
      this._hintBusy = false;
      this._fireAckBusy = false;
      this._fireAckError = null;
      this._fireConfirm.reset();
      this._restoreFocusAfterHydrateRetry = false;
      this._restoreFocusAfterTelemetryRetry = false;
      this._countdown.stop();
    }
    this._syncStateSignature();
    if (this._isTelemetryFeedEnabled()) {
      this._telemetry.setHass(this._hass);
    } else {
      this._telemetry.setHass(null);
    }
    if (!this._resolvedEntity && this._hass && !this._hydrating) {
      const attemptKey = `${this._config.growbox ?? ""}|${this._resolvedLang()}`;
      if (attemptKey !== this._hydrateAttemptedKey || Date.now() >= this._hydrateRetryAfterMs) {
        void this._hydrateEntity();
      }
    }
  }

  override get hass(): HomeAssistant | null {
    return this._hass;
  }

  private _lookupStatusState(): HassEntityState | undefined {
    return _lookupValidOwnState(this._hass?.states, this._entityId());
  }

  private _deriveStatusView(
    stateObj: HassEntityState,
    states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
    t: StatusLocaleStrings,
  ): DerivedStatusView {
    const attrs = stateObj.attributes;
    const pres = resolveStatusPresentation(stateObj.state);
    const tel = this._config.show_telemetry === true ? this._telemetry.data : null;
    const alertPathOpts = {
      ...(Object.hasOwn(this._config, "lung_room_path")
        ? { lungRoomPathOverride: this._config.lung_room_path }
        : {}),
      ...(Object.hasOwn(this._config, "devices_path")
        ? { devicesPathOverride: this._config.devices_path }
        : {}),
      ...(Object.hasOwn(this._config, "journal_path")
        ? { journalPathOverride: this._config.journal_path }
        : {}),
    };
    const journalOverrideOpt = Object.hasOwn(this._config, "journal_path")
      ? { journalPathOverride: this._config.journal_path }
      : undefined;
    let activeAlerts: ResolvedStatusAlert[];
    if (tel?.found && Array.isArray(tel.alerts)) {
      const resolvedTelAlerts = resolveTelemetryAlerts(tel.alerts, alertPathOpts);
      const hasTelemetryAkf = resolvedTelAlerts.some((a) => a.kind === "carbon_filter_replace");
      activeAlerts = mergeTelemetryCarbonFilterAlert(
        resolvedTelAlerts,
        hasTelemetryAkf ? null : tel.carbon_filter_replace,
        t,
        tel.journal_path,
        journalOverrideOpt,
      );
    } else {
      activeAlerts = mergeTelemetryCarbonFilterAlert(
        collectActiveAlerts(this._alertsConfig(), states, t),
        tel?.found ? tel.carbon_filter_replace : null,
        t,
        tel?.found ? tel.journal_path : null,
        journalOverrideOpt,
      );
    }
    const effectiveTone = escalateStatusTone(pres.tone, activeAlerts);
    const activeTimers = collectActiveTimers(this._timerConfig(), stateObj, states, this._nowMs, t);
    const excludedCount = _parseExcludedCount(_ownAttr(attrs, "excluded_actuators_count"));
    const hasExcluded = excludedCount > 0;
    const rawExcludedNames = _ownAttr(attrs, "excluded_actuator_names");
    const excludedNames = Array.isArray(rawExcludedNames)
      ? rawExcludedNames.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean)
      : [];
    const conflictChip = resolveClimateConflictChip(
      _ownAttr(attrs, "climate_conflict"),
      t,
      _ownAttr(attrs, "climate_conflict_label"),
      _ownAttr(attrs, "climate_conflict_detail"),
    );
    const limitedChip = resolveLimitedSettingsChip(_ownAttr(attrs, "limited_actuators"), t);
    const actionHintChip = resolveActionHintChip(_ownAttr(attrs, "action_hints"), t);
    const startupGraceActive = Boolean(
      (tel?.found && tel.startup_grace_active === true) ||
        _ownAttr(attrs, "startup_grace_active") === true,
    );
    const resumeEid = this._resumeEntityId();
    const showResume = shouldShowResumeAction(stateObj, resumeEid);
    const hasChips =
      activeTimers.length > 0 ||
      hasExcluded ||
      conflictChip !== null ||
      limitedChip !== null ||
      actionHintChip !== null ||
      startupGraceActive;
    return {
      pres,
      activeAlerts,
      effectiveTone,
      activeTimers,
      excludedCount,
      hasExcluded,
      excludedNames,
      conflictChip,
      limitedChip,
      actionHintChip,
      startupGraceActive,
      resumeEid,
      showResume,
      hasChips,
      showFooter: hasChips || showResume,
    };
  }

  override getCardSize(): number {
    const baseSize = super.getCardSize();
    const stateObj = this._lookupStatusState();
    if (!stateObj) return baseSize;
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    const view = this._deriveStatusView(stateObj, this._hass?.states, t);
    let telemetryRows = 0;
    if (this._config.show_telemetry === true) {
      const tel = this._telemetry.data;
      if (tel?.found) {
        if (hasTelemetryContent(tel, stateObj.state)) telemetryRows += 1;
        if (tel.lung_room && Array.isArray(tel.actuators) && tel.actuators.length > 0) {
          telemetryRows += 1;
        }
      } else if (this._telemetry.loading || this._telemetry.error) {
        telemetryRows += 1;
      }
    }
    const fireBannerActive =
      this._isTelemetryFeedEnabled() &&
      this._telemetry.data?.found === true &&
      this._telemetry.data.fire_shutdown?.active === true;
    const contextLinksRow = this._contextLinksCache.length > 0 ? 1 : 0;
    return Math.min(
      8,
      baseSize +
        view.activeAlerts.length +
        (view.showFooter ? 1 : 0) +
        contextLinksRow +
        telemetryRows +
        (fireBannerActive ? 2 : 0),
    );
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  private _telemetryWsParams(): Record<string, unknown> {
    // Use only explicit config targeting so post-mount entity hydration never mutates
    // active subscription params and tears down / double-subscribes the WS stream.
    return buildStandardWsParams(this._resolvedLang(), this._config);
  }

  private _computeTelemetryWatchKey(): string {
    const lang = this._resolvedLang();
    const states = this._hass?.states;
    const tel = this._telemetry.data;
    const watched = [
      this._entityId(),
      tel?.stability_entity_id,
      tel?.co2_entity_id,
      tel?.quiet_hours_entity_id,
      tel?.door_entity_id,
      tel?.lung_room?.status_entity_id,
      tel?.carbon_filter_replace?.entity_id,
      tel?.fire_shutdown?.entity_id,
    ];
    const sigs = watched.map((eid) => _lookupValidOwnState(states, eid)?.state ?? "");
    sigs.push(quantizePowerState(_lookupValidOwnState(states, tel?.live_power_entity_id)?.state));
    if (Array.isArray(tel?.actuators)) {
      for (const act of tel.actuators) {
        const st = _lookupValidOwnState(states, act?.entity_id);
        if (!st) {
          sigs.push("");
          continue;
        }
        const attrs = st.attributes;
        sigs.push(
          `${st.state}:${ownAttrString(attrs, "percentage")}:${ownAttrString(attrs, "temperature")}:${ownAttrString(attrs, "humidity")}:${ownAttrString(attrs, "current_position")}`,
        );
      }
    }
    if (Array.isArray(tel?.alerts)) {
      for (const alert of tel.alerts) {
        const alertEid = optText(alert?.entity_id);
        if (alertEid && states) {
          sigs.push(`a:${alertEid}:${_lookupValidOwnState(states, alertEid)?.state ?? ""}`);
        }
      }
    }
    const alertsCfg = this._alertsConfig();
    if (alertsCfg && states) {
      for (const cfg of alertsCfg) {
        const cfgEid = optText(cfg.entity);
        if (!cfgEid) continue;
        const st = _lookupValidOwnState(states, cfgEid);
        const detailAttr = optText(cfg.detail_attribute);
        const detail = detailAttr ? ownAttrString(st?.attributes, detailAttr) : "";
        sigs.push(`c:${cfgEid}:${st?.state ?? ""}:${detail}`);
      }
    }
    return `${lang}|${this._config.growbox ?? ""}|${sigs.join("|")}`;
  }

  private _entityId(): string | null {
    return this._config.entity || this._resolvedEntity || null;
  }

  private _resumeEntityId(): string | null {
    return this._config.resume_entity || this._hydratedResumeEntity || null;
  }

  private _timerConfig(): StatusTimerConfig {
    return {
      maintenance_pause_ends_entity:
        this._config.maintenance_pause_ends_entity || this._hydratedMaintEndsEntity || undefined,
      manual_hold_ends_entity:
        this._config.manual_hold_ends_entity || this._hydratedHoldEndsEntity || undefined,
    };
  }

  private _alertsConfig(): readonly StatusAlertConfig[] | undefined {
    return this._config.alerts ?? this._hydratedAlerts;
  }

  private _hasActiveTimers(): boolean {
    const stateObj = this._lookupStatusState();
    if (!stateObj) return false;
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    return (
      collectActiveTimers(this._timerConfig(), stateObj, this._hass?.states, this._nowMs, t)
        .length > 0
    );
  }

  private _ensureCountdownTimer(active: boolean): void {
    if (active) {
      this._countdown.ensure(this._onCountdownTick, _TIMER_TICK_MS, {
        pauseWhenHidden: true,
        onVisible: this._onCountdownTick,
      });
    } else {
      this._countdown.stop();
    }
  }

  // `_hass` is intentionally non-reactive; derive `_stateSig` from only the watched status,
  // alert, and timer entities so unrelated HA state ticks do not trigger re-renders.
  private _syncStateSignature(): void {
    const lang = this._resolvedLang();
    const haLang = optText(this._hass?.locale?.language) ?? optText(this._hass?.language) ?? "";
    const eid = this._entityId();
    const states = this._hass?.states;
    const st = _lookupValidOwnState(states, eid);
    const attrs = st?.attributes;
    const rawLimited = _ownAttr(attrs, "limited_actuators");
    const rawHints = _ownAttr(attrs, "action_hints");
    const rawExcludedNames = _ownAttr(attrs, "excluded_actuator_names");
    const rawOverrideNames = _ownAttr(attrs, "manual_override_names");
    const parts: string[] = [
      lang,
      normalizeCardLocale(haLang),
      String(this._hass?.user?.is_admin !== false),
      eid ?? "",
      st?.state ?? "",
      ownAttrString(attrs, "status_reason"),
      ownAttrString(attrs, "active_priority"),
      ownAttrString(attrs, "climate_conflict"),
      ownAttrString(attrs, "climate_conflict_label"),
      ownAttrString(attrs, "climate_conflict_detail"),
      Array.isArray(rawLimited)
        ? rawLimited
            .map((item) => {
              if (!item || typeof item !== "object") return "";
              const r = item as Readonly<Record<string, unknown>>;
              return `${ownAttrString(r, "role")}:${ownAttrString(r, "role_label")}:${ownAttrString(r, "kind")}:${ownAttrString(r, "unconstrained_pct")}:${ownAttrString(r, "applied_pct")}:${ownAttrString(r, "relevant")}:${ownAttrString(r, "safety_purge_capped")}`;
            })
            .join(",")
        : "",
      Array.isArray(rawHints)
        ? rawHints
            .map((item) => {
              if (!item || typeof item !== "object") return "";
              const r = item as Readonly<Record<string, unknown>>;
              return `${ownAttrString(r, "code")}:${ownAttrString(r, "severity")}:${ownAttrString(r, "title")}:${ownAttrString(r, "detail")}`;
            })
            .join(",")
        : "",
      ownAttrString(attrs, "advisor_recommendation"),
      ownAttrString(attrs, "startup_grace_active"),
      ownAttrString(attrs, "excluded_actuators_count"),
      Array.isArray(rawExcludedNames) ? rawExcludedNames.join(",") : "",
      ownAttrString(attrs, "maintenance_pause_active"),
      ownAttrString(attrs, "inspection_light_active"),
      ownAttrString(attrs, "inspection_light_ends_at"),
      ownAttrString(attrs, "manual_override_active"),
      Array.isArray(rawOverrideNames) ? rawOverrideNames.join(",") : "",
    ];

    const alertsCfg = this._alertsConfig();
    if (alertsCfg) {
      for (const alert of alertsCfg) {
        const alertEid = optText(alert.entity) ?? "";
        const aState = _lookupValidOwnState(states, alertEid);
        const detailAttr = optText(alert.detail_attribute);
        const aDetail = detailAttr ? ownAttrString(aState?.attributes, detailAttr) : "";
        parts.push(
          alertEid,
          aState?.state ?? "",
          ownAttrString(aState?.attributes, "friendly_name"),
          aDetail,
        );
      }
    }

    const timerCfg = this._timerConfig();
    if (timerCfg.maintenance_pause_ends_entity) {
      parts.push(_lookupValidOwnState(states, timerCfg.maintenance_pause_ends_entity)?.state ?? "");
    }
    if (timerCfg.manual_hold_ends_entity) {
      parts.push(_lookupValidOwnState(states, timerCfg.manual_hold_ends_entity)?.state ?? "");
    }
    const resumeEid = this._resumeEntityId();
    if (resumeEid) {
      parts.push(_lookupValidOwnState(states, resumeEid)?.state ?? "");
    }

    if (this._config.show_telemetry === true && states) {
      const tel = this._telemetry.data?.found ? this._telemetry.data : null;
      const climateIds = resolveMobileClimateEntityIds(states, {
        vpdEntity: this._config.vpd_entity,
        tempEntity: this._config.temp_entity,
        rhEntity: this._config.rh_entity,
        statusEntityId: eid,
        stabilityEntityId: tel?.stability_entity_id,
      });
      if (climateIds.vpd) {
        parts.push(
          `v:${climateIds.vpd}:${_lookupValidOwnState(states, climateIds.vpd)?.state ?? ""}`,
        );
      }
      if (climateIds.temp) {
        parts.push(
          `t:${climateIds.temp}:${_lookupValidOwnState(states, climateIds.temp)?.state ?? ""}`,
        );
      }
      if (climateIds.rh) {
        parts.push(
          `h:${climateIds.rh}:${_lookupValidOwnState(states, climateIds.rh)?.state ?? ""}`,
        );
      }
    }

    const sig = parts.join("\u0000");
    if (sig !== this._stateSig) {
      this._nowMs = Date.now();
      this._stateSig = sig;
    }
  }

  // Auto-discover `status_entity_id` when `entity` is omitted from config; backs off 15 s on
  // miss/error so rapid `hass` ticks do not spam WebSocket calls.
  private async _hydrateEntity(): Promise<void> {
    if (
      !this.isConnected ||
      !this._hass ||
      typeof this._hass.callWS !== "function" ||
      this._hydrating
    ) {
      return;
    }
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
    this._hydrateError = null;
    this._notFound = false;
    const lang = this._resolvedLang();
    this._hydrateAttemptedKey = `${this._config.growbox ?? ""}|${lang}`;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/phase_tip",
        language: lang,
      };
      if (this._config.growbox) {
        msg.growbox = this._config.growbox;
      }
      const res = await this._hass.callWS<PhaseTipPayload>(msg);
      if (seq !== this._hydrateSeq || !this.isConnected) return;
      const statusEid = res?.found ? optText(res.status_entity_id) : null;
      if (statusEid) {
        this._resolvedEntity = statusEid;
        this._hydratedResumeEntity = optText(res.resume_entity_id);
        this._hydratedMaintEndsEntity = optText(res.maintenance_pause_ends_entity_id);
        this._hydratedHoldEndsEntity = optText(res.manual_hold_ends_entity_id);
        const filteredAlerts = _filterAlertConfigs(res.status_alerts);
        this._hydratedAlerts = filteredAlerts.length > 0 ? filteredAlerts : undefined;
        this._hydratedFieldGuidePath = Object.hasOwn(res, "field_guide_path")
          ? (res.field_guide_path ?? null)
          : undefined;
        this._hydratedEntryId = optText(res.entry_id);
        if (this._hydratedEntryId) {
          rememberActiveGrowbox(this._hydratedEntryId, res.growbox);
        }
        this._hydrateRetryAfterMs = 0;
        this._notFound = false;
        this._syncStateSignature();
        if (this._isTelemetryFeedEnabled() && this._hass) {
          this._telemetry.setHass(this._hass);
        }
      } else {
        this._notFound = true;
        this._hydrateRetryAfterMs = Date.now() + _HYDRATE_RETRY_COOLDOWN_MS;
      }
    } catch (err) {
      if (seq !== this._hydrateSeq || !this.isConnected) return;
      this._hydrateError = extractHaErrorMessage(err, undefined, this._resolvedLang());
      this._hydrateRetryAfterMs = Date.now() + _HYDRATE_RETRY_COOLDOWN_MS;
    } finally {
      if (seq === this._hydrateSeq) {
        this._hydrating = false;
      }
    }
  }

  private _resolvedFieldGuidePath(): string | null | undefined {
    const resolved = resolveFieldGuidePath(this._config, this._hydratedFieldGuidePath);
    if (typeof resolved !== "string") return resolved;
    return sanitizeNavigationPath(resolved) || null;
  }

  private _resolvedEntryId(): string | undefined {
    const tel = this._isTelemetryFeedEnabled() ? this._telemetry.data : null;
    const telEntryId = tel?.found ? optText(tel.entry_id) : null;
    return telEntryId ?? this._hydratedEntryId ?? undefined;
  }

  private readonly _openMoreInfo = (entityId?: string | null): void => {
    dispatchMoreInfo(this, entityId === undefined ? this._entityId() : entityId);
  };

  private readonly _openPrimaryMoreInfo = (): void => {
    this._openMoreInfo();
  };

  private readonly _resolveAlertNavPath = (alert: ResolvedStatusAlert): string => {
    const direct = sanitizeNavigationPath(alert.navigationPath);
    if (direct) return direct;
    if (alert.kind === "carbon_filter_replace" && this._config.show_telemetry === true) {
      const tel = this._telemetry.data;
      if (tel?.found) {
        return this._resolveJournalPath(tel);
      }
    }
    return "";
  };

  private readonly _onAlertClick = (
    alert: ResolvedStatusAlert,
    navPath: string,
    entityId: string | null,
  ): void => {
    if (navPath) {
      if (alert.kind === "carbon_filter_replace") {
        const entryId = this._resolvedEntryId();
        requestRunHandoff({
          ...(entryId ? { entryId } : {}),
          tab: "overview",
          scrollTo: "akf",
        });
      }
      navigateToLovelacePath(navPath);
      return;
    }
    dispatchMoreInfo(this, entityId);
  };

  private readonly _onResumeClick = async (ev: Event): Promise<void> => {
    ev.stopPropagation();
    const resumeEid = this._resumeEntityId();
    if (!this._hass || !resumeEid || this._busy) return;
    if (_lookupValidOwnState(this._hass.states, resumeEid)?.state === "unavailable") return;
    const seq = ++this._resumeSeq;
    this._busy = true;
    this._error = null;
    try {
      await callHaService(this._hass, "button", "press", { entity_id: resumeEid });
      if (seq !== this._resumeSeq || !this.isConnected) return;
      const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
      showToast(t.resumed_toast, { host: this, kind: "success" });
    } catch (err) {
      if (seq !== this._resumeSeq || !this.isConnected) return;
      const lang = this._resolvedLang();
      const t = resolveCardLabels(STATUS_CARD_I18N, lang);
      this._error = `${t.resume_error} ${extractHaErrorMessage(err, undefined, lang)}`;
    } finally {
      if (seq === this._resumeSeq) {
        this._busy = false;
      }
    }
  };

  private readonly _onActionHintAction = async (
    ev: Event,
    code: string,
    dismiss: boolean,
  ): Promise<void> => {
    ev.stopPropagation();
    const cleanCode = optText(code);
    if (!this._hass || typeof this._hass.callWS !== "function" || !cleanCode || this._hintBusy) {
      return;
    }
    const seq = ++this._hintSeq;
    this._hintBusy = true;
    this._error = null;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/snooze_action_hint",
        code: cleanCode,
        dismiss,
      };
      const eid = this._entityId();
      if (eid) msg.entity_id = eid;
      if (this._config.growbox) msg.growbox = this._config.growbox;
      await this._hass.callWS(msg);
      if (seq !== this._hintSeq || !this.isConnected) return;
      const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
      showToast(dismiss ? t.action_hint_dismissed_toast : t.action_hint_snoozed_toast, {
        host: this,
        kind: "success",
      });
    } catch (err) {
      if (seq !== this._hintSeq || !this.isConnected) return;
      const lang = this._resolvedLang();
      const t = resolveCardLabels(STATUS_CARD_I18N, lang);
      this._error = `${t.action_hint_error} ${extractHaErrorMessage(err, undefined, lang)}`;
    } finally {
      if (seq === this._hintSeq) {
        this._hintBusy = false;
      }
    }
  };

  private _formatStateTitle(stateObj: HassEntityState, t: StatusLocaleStrings): string {
    const haLang = optText(this._hass?.locale?.language) ?? optText(this._hass?.language) ?? "";
    const langOverridden = Boolean(
      this._config.language &&
        haLang &&
        normalizeCardLocale(this._config.language) !== normalizeCardLocale(haLang),
    );
    if (!langOverridden && typeof this._hass?.formatEntityState === "function") {
      try {
        const formatted = this._hass.formatEntityState(stateObj);
        // HA returns the raw state key when translations are unavailable; fall back locally.
        if (typeof formatted === "string" && formatted.trim() && formatted !== stateObj.state) {
          return formatted.trim();
        }
      } catch {
        // Fall through to local bilingual map
      }
    }
    const stateKey = `state_${stateObj.state}`;
    const dict = t as Readonly<Record<string, string>>;
    return Object.hasOwn(dict, stateKey) ? dict[stateKey] : stateObj.state;
  }

  private _buildSubtitle(
    stateObj: HassEntityState,
    titleText: string,
    t: StatusLocaleStrings,
  ): string {
    const attrs = stateObj.attributes;
    const rawOverrides = _ownAttr(attrs, "manual_override_names");
    const tel =
      this._config.show_telemetry === true && this._telemetry.data?.found
        ? this._telemetry.data
        : null;
    // Prefer localized backend telemetry recommendation over HA state attributes when present.
    const advisorRec =
      optText(tel?.advisor_recommendation) ?? _ownStringAttr(attrs, "advisor_recommendation");
    const primary = resolveStatusSubtitle({
      state: stateObj.state,
      title: titleText,
      reason: _ownStringAttr(attrs, "status_reason"),
      advisorRecommendation: advisorRec,
      manualOverrideNames: Array.isArray(rawOverrides)
        ? rawOverrides.filter((v): v is string => typeof v === "string")
        : [],
      labels: t,
      fallbackUnavailable: true,
    });
    const contextSub =
      this._contextLinksCache.length > 0 ? "" : (this._config.context_subtitle ?? "");
    return primary && contextSub ? `${primary} · ${contextSub}` : primary || contextSub;
  }

  private _resolveConfigOrFallbackPath(
    configKey: "devices_path" | "journal_path" | "lung_room_path",
    fallbackPath: unknown,
  ): string {
    if (Object.hasOwn(this._config, configKey) && this._config[configKey] !== undefined) {
      return sanitizeNavigationPath(this._config[configKey]);
    }
    return sanitizeNavigationPath(fallbackPath);
  }

  private readonly _resolveDevicesPath = (tel: StatusTelemetryPayload | null): string =>
    this._resolveConfigOrFallbackPath("devices_path", tel?.devices_path);

  private readonly _resolveDevicesNavPath = (tel: StatusTelemetryPayload | null): string =>
    this._resolveConfigOrFallbackPath("devices_path", tel?.devices_nav?.path);

  private _resolveJournalPath(tel: StatusTelemetryPayload | null): string {
    return this._resolveConfigOrFallbackPath("journal_path", tel?.journal_path);
  }

  private readonly _resolveLungRoomPath = (
    room: StatusLungRoomContext | null | undefined,
  ): string => this._resolveConfigOrFallbackPath("lung_room_path", room?.navigation_path);

  private readonly _onDevicesNavClick = (navPath: string): void => {
    const tel = this._telemetry.data;
    const entryId = tel?.found ? optText(tel.entry_id) : null;
    if (entryId) {
      rememberActiveGrowbox(entryId, tel?.growbox);
    }
    navigateToLovelacePath(navPath);
  };

  private readonly _onOpenFireAckConfirm = (): void => {
    this._fireAckError = null;
    this._fireConfirm.open("fire_ack", {
      open: '[data-action="fire-ack-cancel"]',
      returnPrimary: '[data-action="fire-ack-open"]',
      returnFallback: ".st-primary-btn",
    });
  };

  private readonly _onCancelFireAckConfirm = (): void => {
    this._fireConfirm.cancel();
  };

  private readonly _onConfirmFireAck = (): void => {
    void this._executeFireAck();
  };

  private async _executeFireAck(): Promise<void> {
    const hass = this._hass;
    const fire =
      this._isTelemetryFeedEnabled() && this._telemetry.data?.found
        ? this._telemetry.data.fire_shutdown
        : null;
    if (!hass || this._fireAckBusy || !fire?.active || !fire.can_acknowledge) return;
    const lang = this._resolvedLang();
    const t = resolveCardLabels(STATUS_CARD_I18N, lang);
    const seq = ++this._fireAckSeq;
    this._fireAckBusy = true;
    this._fireAckError = null;
    try {
      await acknowledgeFireShutdown(hass, {
        entryId: this._resolvedEntryId(),
        growbox: this._config.growbox,
        entityId: this._entityId(),
        allowUnavailable: fire.requires_unavailable_confirm === true,
        lang,
      });
      if (seq !== this._fireAckSeq || !this.isConnected) return;
      this._fireConfirm.close(false);
      showToast(t.fire_banner_ack_done_toast, { host: this, kind: "success", lang });
      void this._telemetry.refresh();
    } catch (err) {
      if (seq !== this._fireAckSeq || !this.isConnected) return;
      const msg = extractHaErrorMessage(err, t.fire_banner_ack_error, lang);
      this._fireAckError = `${t.fire_banner_ack_error} ${msg}`;
      showToast(this._fireAckError, { host: this, kind: "error", lang });
    } finally {
      if (seq === this._fireAckSeq) {
        this._fireAckBusy = false;
      }
    }
  }

  protected override render(): TemplateResult {
    const lang = this._resolvedLang();
    const t = resolveCardLabels(STATUS_CARD_I18N, lang);
    const states = this._hass?.states;
    const stateObj = this._lookupStatusState();

    if (!stateObj) {
      this._lastHasActiveTimers = false;
      return renderStatusMissingState({
        hydrating: this._hydrating,
        hydrateError: this._hydrateError,
        notFound: this._notFound,
        t,
        onRetryHydrate: this._onRetryHydrate,
      });
    }

    const view = this._deriveStatusView(stateObj, states, t);
    const { pres, activeAlerts, effectiveTone, activeTimers, resumeEid, showFooter } = view;
    this._lastHasActiveTimers = activeTimers.length > 0;
    const titleText = this._formatStateTitle(stateObj, t);
    const subtitle = this._buildSubtitle(stateObj, titleText, t);
    const prio = formatPriorityBadge(_ownAttr(stateObj.attributes, "active_priority"));
    const resumeUnavailable = Boolean(
      resumeEid && _lookupValidOwnState(states, resumeEid)?.state === "unavailable",
    );
    const primaryLabel = `${this._config.name || t.heading_fallback}: ${titleText}`;
    const contextLinks = this._contextLinksCache;
    const fireBanner =
      this._isTelemetryFeedEnabled() &&
      this._telemetry.data?.found &&
      this._telemetry.data.fire_shutdown?.active === true
        ? this._telemetry.data.fire_shutdown
        : null;
    const visibleAlerts = fireBanner
      ? activeAlerts.filter((alert) => alert.kind !== "fire_shutdown")
      : activeAlerts;
    const showTelemetry = this._config.show_telemetry === true;
    const cardCls = `tone-${effectiveTone} state-tone-${pres.tone}${
      showTelemetry ? " has-telemetry" : ""
    }`;
    const attachedConflict = showTelemetry && view.conflictChip !== null ? view.conflictChip : null;
    const renderFooter =
      showFooter &&
      (!attachedConflict ||
        view.showResume ||
        view.activeTimers.length > 0 ||
        view.hasExcluded ||
        view.limitedChip !== null ||
        view.actionHintChip !== null ||
        view.startupGraceActive);
    const tel = showTelemetry && this._telemetry.data?.found ? this._telemetry.data : null;
    const entryId = this._resolvedEntryId();

    return html`
      <ha-card class=${cardCls} @keydown=${this._fireConfirm.handleKeydown}>
        ${
          fireBanner
            ? renderFireShutdownBanner({
                fire: fireBanner,
                hass: this._hass,
                lang,
                labels: t,
                confirmOpen: this._fireConfirm.is("fire_ack"),
                busy: this._fireAckBusy,
                error: this._fireAckError,
                onOpenConfirm: this._onOpenFireAckConfirm,
                onCancelConfirm: this._onCancelFireAckConfirm,
                onConfirmAck: this._onConfirmFireAck,
                onOpenEntity: this._openMoreInfo,
              })
            : nothing
        }
        ${renderStatusAlerts({
          alerts: visibleAlerts,
          t,
          resolveAlertNavPath: this._resolveAlertNavPath,
          onAlertClick: this._onAlertClick,
        })}

        ${renderStatusHero({
          pres,
          titleText,
          subtitle,
          primaryLabel,
          prio,
          lang,
          fieldGuidePath: this._resolvedFieldGuidePath(),
          entryId,
          attachedConflict,
          t,
          onOpenPrimary: this._openPrimaryMoreInfo,
        })}

        ${
          showTelemetry
            ? renderMobileClimateStrip({
                states,
                overrides: {
                  vpdEntity: this._config.vpd_entity,
                  tempEntity: this._config.temp_entity,
                  rhEntity: this._config.rh_entity,
                  statusEntityId: this._entityId(),
                  stabilityEntityId: tel?.stability_entity_id,
                },
                lang,
                t,
                onOpenMoreInfo: this._openMoreInfo,
              })
            : nothing
        }

        ${renderStatusContextLinks(contextLinks, t)}

        ${
          renderFooter
            ? renderStatusFooter({
                view,
                resumeUnavailable,
                omitConflict: Boolean(attachedConflict),
                entryId,
                lang,
                isAdmin: this._hass?.user?.is_admin !== false,
                busy: this._busy,
                hintBusy: this._hintBusy,
                settingsPath: sanitizeNavigationPath(tel?.settings_path),
                devicesPath: this._resolveDevicesPath(tel),
                journalPath: this._resolveJournalPath(tel),
                lungRoomPath: this._resolveLungRoomPath(tel?.lung_room),
                t,
                onOpenEntity: this._openMoreInfo,
                onResumeClick: (ev) => void this._onResumeClick(ev),
                onActionHintAction: (ev, code, permanent) =>
                  void this._onActionHintAction(ev, code, permanent),
              })
            : nothing
        }

        ${
          showTelemetry
            ? renderStatusTelemetrySection({
                data: this._telemetry.data,
                loading: this._telemetry.loading,
                error: this._telemetry.error,
                statusState: stateObj.state,
                lang,
                t,
                resolveDevicesPath: this._resolveDevicesPath,
                resolveDevicesNavPath: this._resolveDevicesNavPath,
                resolveLungRoomPath: this._resolveLungRoomPath,
                onRetryTelemetry: this._onRetryTelemetry,
                onOpenMoreInfo: this._openMoreInfo,
                onDevicesNavClick: this._onDevicesNavClick,
              })
            : nothing
        }

        ${
          this._error
            ? renderDismissibleAlert({
                message: this._error,
                dismissLabel: t.dismiss,
                icon: "mdi:alert-outline",
                onDismiss: () => {
                  this._error = null;
                },
              })
            : nothing
        }
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-status-card", KrautControlStatusCard);

registerCustomCard(cardMeta("kraut-control-status-card").card);
