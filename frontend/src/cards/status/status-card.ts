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
import { KC_STATUS_CHIPS_STYLES, renderStatusContextChips } from "../../components/status_chips.ts";
import "../../components/tooltip.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { NAV_CARD_I18N } from "../../generated/i18n/nav_card.ts";
import { OVERVIEW_CARD_I18N } from "../../generated/i18n/overview_card.ts";
import { STATUS_CARD_I18N } from "../../generated/i18n/status_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  acknowledgeFireShutdown,
  KC_FIRE_BANNER_STYLES,
  renderFireShutdownBanner,
} from "../../shared/fire_shutdown_banner.ts";
import {
  formatDashSep,
  formatInteger,
  formatPercent,
  isGermanLang,
  splitTrailingWordForWrap,
} from "../../shared/format.ts";
import {
  rememberActiveGrowbox,
  requestRunHandoff,
  requestSettingsHandoff,
} from "../../shared/nav_handoff.ts";
import {
  escalateStatusTone,
  formatPriorityBadge,
  type ResolvedActionHintChip,
  type ResolvedClimateConflict,
  type ResolvedLimitedSettingsChip,
  resolveActionHintChip,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  resolveStatusSubtitle,
  type StatusLocaleStrings,
  type StatusPresentation,
  type StatusTone,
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
  StatusActuatorChip,
  StatusDevicesNavSummary,
  StatusLungRoomContext,
  StatusTelemetryPayload,
} from "../../types.ts";
import { roleAccentColor } from "../actuators/helpers.ts";
import { KrautWidgetCard } from "../base_card.ts";
import { cardMeta } from "../meta.ts";
import {
  buildStandardWsParams,
  callHaService,
  dispatchMoreInfo,
  navigateToLovelacePath,
  normalizeCardLocale,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  resolveFieldGuidePath,
} from "../shared.ts";
import {
  collectActiveAlerts,
  collectActiveTimers,
  formatLungRoomSummary,
  groupActuatorChips,
  hasTelemetryContent,
  mergeTelemetryCarbonFilterAlert,
  normalizeContextLinks,
  type ResolvedStatusAlert,
  type ResolvedStatusTimer,
  resolveActionHintTarget,
  resolveActuatorChipStatusIcon,
  resolveActuatorChipStatusTag,
  resolveActuatorGroupLabel,
  resolveActuatorGroupTooltip,
  resolveAlertTooltip,
  resolveLungRoomFeasibilityHint,
  resolveMobileClimateEntityIds,
  resolveMobileClimateReadings,
  resolveStatusStabilityPresentation,
  resolveTelemetryAlerts,
  type StatusActuatorGroup,
  type StatusAlertConfig,
  type StatusContextLink,
  type StatusTimerConfig,
  shouldShowResumeAction,
} from "./helpers.ts";
import { STATUS_CARD_STYLES } from "./styles.ts";

interface DerivedStatusView {
  pres: StatusPresentation;
  activeAlerts: ResolvedStatusAlert[];
  effectiveTone: StatusTone;
  activeTimers: ResolvedStatusTimer[];
  excludedCount: number;
  hasExcluded: boolean;
  excludedNames: string[];
  conflictChip: ResolvedClimateConflict | null;
  limitedChip: ResolvedLimitedSettingsChip | null;
  actionHintChip: ResolvedActionHintChip | null;
  startupGraceActive: boolean;
  resumeEid: string | null;
  showResume: boolean;
  hasChips: boolean;
  showFooter: boolean;
}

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
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

function _isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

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

function _trimmedNonEmpty(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed || null;
}

function _hasUnsafeNavigationChars(value: string): boolean {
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

// Fail closed before rendering navigation affordances so unsafe paths never create dead buttons.
function _sanitizeNavPath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _URI_SCHEME_RE.test(trimmed) ||
    _hasUnsafeNavigationChars(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

function _lookupOwnState(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  entityId: string | null | undefined,
): HassEntityState | undefined {
  const cleanId = _trimmedNonEmpty(entityId);
  if (!cleanId || !states || !Object.hasOwn(states, cleanId)) return undefined;
  const entry = states[cleanId];
  return entry && typeof entry === "object" && typeof entry.state === "string" ? entry : undefined;
}

function _ownAttr(attrs: Readonly<Record<string, unknown>> | undefined, key: string): unknown {
  return attrs && Object.hasOwn(attrs, key) ? attrs[key] : undefined;
}

function _ownStringAttr(attrs: Readonly<Record<string, unknown>> | undefined, key: string): string {
  const val = _ownAttr(attrs, key);
  return typeof val === "string" ? val : "";
}

function _ownAttrSignature(
  attrs: Readonly<Record<string, unknown>> | undefined,
  key: string,
): string {
  const val = _ownAttr(attrs, key);
  return val === null || val === undefined ? "" : String(val);
}

function _ownTrimmedConfigString(
  rec: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  if (!Object.hasOwn(rec, key)) return undefined;
  return _trimmedNonEmpty(rec[key]) ?? undefined;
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
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { config: {}, contextLinks: [] };
  }
  const rec = raw as Readonly<Record<string, unknown>>;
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
    const val = _ownTrimmedConfigString(rec, key);
    if (val !== undefined) {
      config[key] = val;
    }
  }
  const pathKeys = ["field_guide_path", "lung_room_path", "devices_path", "journal_path"] as const;
  for (const key of pathKeys) {
    const parsed = _ownNullablePathConfig(rec, key);
    if (parsed.present) {
      config[key] = parsed.value;
    }
  }
  if (Object.hasOwn(rec, "show_telemetry") && typeof rec.show_telemetry === "boolean") {
    config.show_telemetry = rec.show_telemetry;
  }
  if (Object.hasOwn(rec, "alerts") && Array.isArray(rec.alerts)) {
    config.alerts = _filterAlertConfigs(rec.alerts);
  }
  const contextLinks = normalizeContextLinks(
    Object.hasOwn(rec, "context_links") ? rec.context_links : undefined,
  );
  return { config, contextLinks };
}

interface MetricChipOptions {
  telemetryKind: string;
  toneClass: string;
  entityId: string | null;
  icon: string;
  content: TemplateResult;
  buttonAriaLabel?: string;
  staticSrPrefix?: string;
  staticSrSuffix?: string;
  buttonTitle: string;
  staticTitle?: string;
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
    const entryId = payload.found ? _trimmedNonEmpty(payload.entry_id) : null;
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
    return _lookupOwnState(this._hass?.states, this._entityId());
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
    const sigs = watched.map((eid) => _lookupOwnState(states, eid)?.state ?? "");
    sigs.push(quantizePowerState(_lookupOwnState(states, tel?.live_power_entity_id)?.state));
    if (Array.isArray(tel?.actuators)) {
      for (const act of tel.actuators) {
        const st = _lookupOwnState(states, act?.entity_id);
        if (!st) {
          sigs.push("");
          continue;
        }
        const attrs = st.attributes;
        sigs.push(
          `${st.state}:${_ownAttrSignature(attrs, "percentage")}:${_ownAttrSignature(attrs, "temperature")}:${_ownAttrSignature(attrs, "humidity")}:${_ownAttrSignature(attrs, "current_position")}`,
        );
      }
    }
    if (Array.isArray(tel?.alerts)) {
      for (const alert of tel.alerts) {
        const alertEid = _trimmedNonEmpty(alert?.entity_id);
        if (alertEid && states) {
          sigs.push(`a:${alertEid}:${_lookupOwnState(states, alertEid)?.state ?? ""}`);
        }
      }
    }
    const alertsCfg = this._alertsConfig();
    if (alertsCfg && states) {
      for (const cfg of alertsCfg) {
        const cfgEid = _trimmedNonEmpty(cfg.entity);
        if (!cfgEid) continue;
        const st = _lookupOwnState(states, cfgEid);
        const detailAttr = _trimmedNonEmpty(cfg.detail_attribute);
        const detail = detailAttr ? _ownAttrSignature(st?.attributes, detailAttr) : "";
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
    const haLang =
      _trimmedNonEmpty(this._hass?.locale?.language) ??
      _trimmedNonEmpty(this._hass?.language) ??
      "";
    const eid = this._entityId();
    const states = this._hass?.states;
    const st = _lookupOwnState(states, eid);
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
      _ownAttrSignature(attrs, "status_reason"),
      _ownAttrSignature(attrs, "active_priority"),
      _ownAttrSignature(attrs, "climate_conflict"),
      _ownAttrSignature(attrs, "climate_conflict_label"),
      _ownAttrSignature(attrs, "climate_conflict_detail"),
      Array.isArray(rawLimited)
        ? rawLimited
            .map((item) => {
              if (!item || typeof item !== "object") return "";
              const r = item as Readonly<Record<string, unknown>>;
              return `${_ownAttrSignature(r, "role")}:${_ownAttrSignature(r, "role_label")}:${_ownAttrSignature(r, "kind")}:${_ownAttrSignature(r, "unconstrained_pct")}:${_ownAttrSignature(r, "applied_pct")}:${_ownAttrSignature(r, "relevant")}:${_ownAttrSignature(r, "safety_purge_capped")}`;
            })
            .join(",")
        : "",
      Array.isArray(rawHints)
        ? rawHints
            .map((item) => {
              if (!item || typeof item !== "object") return "";
              const r = item as Readonly<Record<string, unknown>>;
              return `${_ownAttrSignature(r, "code")}:${_ownAttrSignature(r, "severity")}:${_ownAttrSignature(r, "title")}:${_ownAttrSignature(r, "detail")}`;
            })
            .join(",")
        : "",
      _ownAttrSignature(attrs, "advisor_recommendation"),
      _ownAttrSignature(attrs, "startup_grace_active"),
      _ownAttrSignature(attrs, "excluded_actuators_count"),
      Array.isArray(rawExcludedNames) ? rawExcludedNames.join(",") : "",
      _ownAttrSignature(attrs, "maintenance_pause_active"),
      _ownAttrSignature(attrs, "inspection_light_active"),
      _ownAttrSignature(attrs, "inspection_light_ends_at"),
      _ownAttrSignature(attrs, "manual_override_active"),
      Array.isArray(rawOverrideNames) ? rawOverrideNames.join(",") : "",
    ];

    const alertsCfg = this._alertsConfig();
    if (alertsCfg) {
      for (const alert of alertsCfg) {
        const alertEid = _trimmedNonEmpty(alert.entity) ?? "";
        const aState = _lookupOwnState(states, alertEid);
        const detailAttr = _trimmedNonEmpty(alert.detail_attribute);
        const aDetail = detailAttr ? _ownAttrSignature(aState?.attributes, detailAttr) : "";
        parts.push(
          alertEid,
          aState?.state ?? "",
          _ownAttrSignature(aState?.attributes, "friendly_name"),
          aDetail,
        );
      }
    }

    const timerCfg = this._timerConfig();
    if (timerCfg.maintenance_pause_ends_entity) {
      parts.push(_lookupOwnState(states, timerCfg.maintenance_pause_ends_entity)?.state ?? "");
    }
    if (timerCfg.manual_hold_ends_entity) {
      parts.push(_lookupOwnState(states, timerCfg.manual_hold_ends_entity)?.state ?? "");
    }
    const resumeEid = this._resumeEntityId();
    if (resumeEid) {
      parts.push(_lookupOwnState(states, resumeEid)?.state ?? "");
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
        parts.push(`v:${climateIds.vpd}:${_lookupOwnState(states, climateIds.vpd)?.state ?? ""}`);
      }
      if (climateIds.temp) {
        parts.push(`t:${climateIds.temp}:${_lookupOwnState(states, climateIds.temp)?.state ?? ""}`);
      }
      if (climateIds.rh) {
        parts.push(`h:${climateIds.rh}:${_lookupOwnState(states, climateIds.rh)?.state ?? ""}`);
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
      const statusEid = res?.found ? _trimmedNonEmpty(res.status_entity_id) : null;
      if (statusEid) {
        this._resolvedEntity = statusEid;
        this._hydratedResumeEntity = _trimmedNonEmpty(res.resume_entity_id);
        this._hydratedMaintEndsEntity = _trimmedNonEmpty(res.maintenance_pause_ends_entity_id);
        this._hydratedHoldEndsEntity = _trimmedNonEmpty(res.manual_hold_ends_entity_id);
        const filteredAlerts = _filterAlertConfigs(res.status_alerts);
        this._hydratedAlerts = filteredAlerts.length > 0 ? filteredAlerts : undefined;
        this._hydratedFieldGuidePath = Object.hasOwn(res, "field_guide_path")
          ? (res.field_guide_path ?? null)
          : undefined;
        this._hydratedEntryId = _trimmedNonEmpty(res.entry_id);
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
    return _sanitizeNavPath(resolved) || null;
  }

  private _resolvedEntryId(): string | undefined {
    const tel = this._isTelemetryFeedEnabled() ? this._telemetry.data : null;
    const telEntryId = tel?.found ? _trimmedNonEmpty(tel.entry_id) : null;
    return telEntryId ?? this._hydratedEntryId ?? undefined;
  }

  private _openMoreInfo(entityId?: string | null): void {
    dispatchMoreInfo(this, entityId === undefined ? this._entityId() : entityId);
  }

  private _resolveAlertNavPath(alert: ResolvedStatusAlert): string {
    const direct = _sanitizeNavPath(alert.navigationPath);
    if (direct) return direct;
    if (alert.kind === "carbon_filter_replace" && this._config.show_telemetry === true) {
      const tel = this._telemetry.data;
      if (tel?.found) {
        return this._resolveJournalPath(tel);
      }
    }
    return "";
  }

  private _onAlertClick(
    alert: ResolvedStatusAlert,
    navPath: string,
    entityId: string | null,
  ): void {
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
  }

  private async _onResumeClick(ev: Event): Promise<void> {
    ev.stopPropagation();
    const resumeEid = this._resumeEntityId();
    if (!this._hass || !resumeEid || this._busy) return;
    if (_lookupOwnState(this._hass.states, resumeEid)?.state === "unavailable") return;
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
  }

  private async _onActionHintAction(ev: Event, code: string, dismiss: boolean): Promise<void> {
    ev.stopPropagation();
    const cleanCode = _trimmedNonEmpty(code);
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
  }

  private _formatStateTitle(stateObj: HassEntityState, t: StatusLocaleStrings): string {
    const haLang =
      _trimmedNonEmpty(this._hass?.locale?.language) ??
      _trimmedNonEmpty(this._hass?.language) ??
      "";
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
      _trimmedNonEmpty(tel?.advisor_recommendation) ??
      _ownStringAttr(attrs, "advisor_recommendation");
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

  private _renderAlerts(
    alerts: readonly ResolvedStatusAlert[],
    t: StatusLocaleStrings,
  ): TemplateResult {
    const hasAlerts = alerts.length > 0;
    return html`
      <div
        class="kc-live-region ${hasAlerts ? "" : "is-empty"}"
        role="status"
        aria-live="polite"
        aria-label=${t.alerts_region_label}
      >
        ${
          hasAlerts
            ? html`
              <div class="kc-alert-stack st-alerts-stack">
                ${alerts.map((alert) => {
                  const navPath = this._resolveAlertNavPath(alert);
                  const cleanEntity = _trimmedNonEmpty(alert.entity);
                  const hasAction = Boolean(navPath || cleanEntity);
                  const body = html`
                    <ha-icon
                      class="kc-alert-row-icon st-alert-icon"
                      icon=${alert.icon}
                      aria-hidden="true"
                    ></ha-icon>
                    <span class="kc-alert-row-text">
                      <span class="kc-alert-row-title">${alert.title}</span>
                      ${
                        alert.detail
                          ? html`<span class="kc-alert-row-detail">${alert.detail}</span>`
                          : nothing
                      }
                    </span>
                  `;
                  if (!hasAction) {
                    return html`
                      <div
                        class="kc-alert-row st-alert-item sev-${alert.severity} is-static"
                        data-alert-kind=${alert.kind ?? nothing}
                      >
                        ${body}
                      </div>
                    `;
                  }
                  const effectiveAlert =
                    navPath && navPath !== alert.navigationPath
                      ? { ...alert, navigationPath: navPath }
                      : alert;
                  return html`
                    <button
                      type="button"
                      class="kc-alert-row st-alert-item sev-${alert.severity}"
                      data-alert-entity=${cleanEntity ?? nothing}
                      data-alert-kind=${alert.kind ?? nothing}
                      title=${resolveAlertTooltip(effectiveAlert, t)}
                      @click=${() => this._onAlertClick(effectiveAlert, navPath, cleanEntity)}
                    >
                      ${body}
                      <ha-icon
                        class="kc-alert-row-affordance st-alert-affordance"
                        icon=${navPath ? "mdi:chevron-right" : "mdi:open-in-new"}
                        aria-hidden="true"
                      ></ha-icon>
                    </button>
                  `;
                })}
              </div>
            `
            : nothing
        }
      </div>
    `;
  }

  private _renderMissingState(t: StatusLocaleStrings): TemplateResult {
    if (this._hydrating) {
      return html`
        <ha-card class="tone-grey is-chrome-state" aria-busy="true" aria-label=${t.waiting}>
          <div class="st-skel-wrap">
            <div class="kc-skel-box kc-skel-circle"></div>
            <div class="kc-skel-lines">
              <div class="kc-skel-box" style="width: 44%; height: 15px;"></div>
              <div class="kc-skel-box" style="width: 78%; height: 13px;"></div>
            </div>
          </div>
        </ha-card>
      `;
    }
    if (this._hydrateError) {
      return html`
        <ha-card class="tone-grey is-chrome-state">
          ${renderCardErrorBox({
            message: `${t.hydrate_error} ${this._hydrateError}`,
            retryLabel: t.retry_btn,
            onRetry: this._onRetryHydrate,
            retryAction: "retry-hydrate",
          })}
        </ha-card>
      `;
    }
    return html`
      <ha-card class="tone-grey is-chrome-state">
        ${renderCardEmptyState({
          icon: "mdi:power-standby",
          message: this._notFound ? t.empty_growbox : t.waiting,
        })}
      </ha-card>
    `;
  }

  private _resolveConfigOrFallbackPath(
    configKey: "devices_path" | "journal_path" | "lung_room_path",
    fallbackPath: unknown,
  ): string {
    if (Object.hasOwn(this._config, configKey) && this._config[configKey] !== undefined) {
      return _sanitizeNavPath(this._config[configKey]);
    }
    return _sanitizeNavPath(fallbackPath);
  }

  private _resolveDevicesPath(tel: StatusTelemetryPayload | null): string {
    return this._resolveConfigOrFallbackPath("devices_path", tel?.devices_path);
  }

  private _resolveDevicesNavPath(tel: StatusTelemetryPayload | null): string {
    return this._resolveConfigOrFallbackPath("devices_path", tel?.devices_nav?.path);
  }

  private _onDevicesNavClick(navPath: string): void {
    const tel = this._telemetry.data;
    const entryId = tel?.found ? _trimmedNonEmpty(tel.entry_id) : null;
    if (entryId) {
      rememberActiveGrowbox(entryId, tel?.growbox);
    }
    navigateToLovelacePath(navPath);
  }

  private _renderMobileClimateStrip(
    lang: string,
    t: StatusLocaleStrings,
  ): TemplateResult | typeof nothing {
    if (this._config.show_telemetry !== true) return nothing;
    const tel = this._telemetry.data?.found ? this._telemetry.data : null;
    const readings = resolveMobileClimateReadings(
      this._hass?.states,
      {
        vpdEntity: this._config.vpd_entity,
        tempEntity: this._config.temp_entity,
        rhEntity: this._config.rh_entity,
        statusEntityId: this._entityId(),
        stabilityEntityId: tel?.stability_entity_id,
      },
      lang,
    );
    if (readings.length === 0) return nothing;
    const ovLabels = resolveCardLabels(OVERVIEW_CARD_I18N, lang);
    const labelFor = (kind: "vpd" | "temp" | "rh"): string =>
      kind === "vpd" ? ovLabels.kpi_vpd : kind === "temp" ? ovLabels.kpi_temp : ovLabels.kpi_rh;
    return html`
      <div
        class="st-mobile-climate"
        data-mobile-climate="true"
        role="group"
        aria-label=${t.telemetry_region_label}
      >
        ${readings.map((item) => {
          const lbl = labelFor(item.kind);
          return html`
            <button
              type="button"
              class="st-climate-tile kind-${item.kind}${item.unavailable ? " is-unavail" : ""}"
              data-climate-metric=${item.kind}
              title=${`${lbl} · ${t.open_details}`}
              aria-label=${`${lbl} ${item.valueText}`}
              @click=${() => this._openMoreInfo(item.entityId)}
            >
              <span class="st-climate-lbl">
                <ha-icon icon=${item.icon} aria-hidden="true"></ha-icon>
                <span>${lbl}</span>
              </span>
              <span class="st-climate-val kc-tabular">${item.valueText}</span>
            </button>
          `;
        })}
      </div>
    `;
  }

  private _renderDevicesNavRow(
    nav: StatusDevicesNavSummary,
    navPath: string,
    lang: string,
  ): TemplateResult {
    const navLabels = resolveCardLabels(NAV_CARD_I18N, lang);
    const total = _parseExcludedCount(nav.total_count);
    const active = Math.min(total, _parseExcludedCount(nav.active_count));
    const paused = _parseExcludedCount(nav.paused_count);
    const faults = _parseExcludedCount(nav.fault_count);
    const summaryText =
      total === 0
        ? navLabels.no_devices
        : navLabels.active_of_total
            .replace("{active}", String(active))
            .replace("{total}", String(total));
    const faultBadgeLabel =
      faults > 0
        ? (faults === 1 ? navLabels.fault_badge_singular : navLabels.fault_badge_plural).replace(
            "{count}",
            String(faults),
          )
        : "";
    const pausedBadgeLabel =
      paused > 0 ? navLabels.paused_badge.replace("{count}", String(paused)) : "";
    const iconToneCls = faults > 0 ? " is-error" : paused > 0 ? " is-warn" : "";

    return html`
      <button
        type="button"
        class="st-devices-nav-row"
        data-telemetry="devices-nav"
        @click=${() => this._onDevicesNavClick(navPath)}
      >
        <span class="st-devices-nav-main">
          <ha-icon
            class="st-devices-nav-icon${iconToneCls}"
            icon="mdi:devices"
            aria-hidden="true"
          ></ha-icon>
          <span class="st-devices-nav-title">${navLabels.devices_title}</span>
          <span class="st-devices-nav-sep" aria-hidden="true">·</span>
          <span class="st-devices-nav-meta kc-tabular">${summaryText}</span>
        </span>
        <span class="st-devices-nav-end">
          ${
            faults > 0
              ? html`
                  <span
                    class="kc-chip is-compact is-error st-devices-nav-badge"
                    data-devices-fault=${String(faults)}
                  >
                    <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${faultBadgeLabel}</span>
                  </span>
                `
              : nothing
          }
          ${
            paused > 0
              ? html`
                  <span
                    class="kc-chip is-compact is-warn st-devices-nav-badge"
                    data-devices-paused=${String(paused)}
                  >
                    <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${pausedBadgeLabel}</span>
                  </span>
                `
              : nothing
          }
          <ha-icon
            class="kc-drill-icon st-devices-nav-chevron"
            icon="mdi:chevron-right"
            aria-hidden="true"
          ></ha-icon>
        </span>
      </button>
    `;
  }

  private _resolveJournalPath(tel: StatusTelemetryPayload | null): string {
    return this._resolveConfigOrFallbackPath("journal_path", tel?.journal_path);
  }

  private _resolveLungRoomPath(room: StatusLungRoomContext | null | undefined): string {
    return this._resolveConfigOrFallbackPath("lung_room_path", room?.navigation_path);
  }

  private _renderLungRoomRow(
    room: StatusLungRoomContext,
    lang: string,
    t: StatusLocaleStrings,
    hasDivider: boolean,
  ): TemplateResult {
    const roomName = _trimmedNonEmpty(room.room_name) ?? "";
    const summary = formatLungRoomSummary(room, lang);
    const navPath = this._resolveLungRoomPath(room);
    const statusEid = _trimmedNonEmpty(room.status_entity_id);
    const feasHint = resolveLungRoomFeasibilityHint(room, t);
    const clickable = Boolean(navPath || statusEid);
    const tooltipParts = [feasHint, navPath ? t.open_lung_rooms : statusEid ? t.open_details : ""]
      .filter(Boolean)
      .join(" · ");
    const ariaLabel = [roomName, summary, feasHint].filter(Boolean).join(" · ");

    const inner = html`
      <span class="st-lung-main">
        <ha-icon
          class="st-lung-icon"
          icon="mdi:home-thermometer-outline"
          aria-hidden="true"
        ></ha-icon>
        <span class="st-lung-name">${roomName}</span>
        ${summary ? html`<span class="st-lung-vals kc-tabular">${summary}</span>` : nothing}
      </span>
      ${
        clickable && !feasHint
          ? html`
              <span class="st-lung-end">
                <ha-icon
                  class="st-lung-chevron"
                  icon=${navPath ? "mdi:chevron-right" : "mdi:open-in-new"}
                  aria-hidden="true"
                ></ha-icon>
              </span>
            `
          : nothing
      }
    `;

    const onLungClick = () =>
      navPath ? navigateToLovelacePath(navPath) : this._openMoreInfo(statusEid);

    const rowTpl = clickable
      ? html`
          <button
            type="button"
            class="st-lung-row"
            data-telemetry="lung-room"
            aria-label=${ariaLabel || nothing}
            title=${tooltipParts}
            @click=${onLungClick}
          >
            ${inner}
          </button>
        `
      : html`
          <div
            class="st-lung-row is-static"
            data-telemetry="lung-room"
            title=${tooltipParts || nothing}
          >
            ${inner}
          </div>
        `;

    return html`
      <div
        class="st-lung-wrap ${hasDivider ? "has-divider" : ""} ${feasHint ? "has-tip" : ""} ${clickable ? "is-interactive" : "is-static"}"
      >
        ${rowTpl}
        ${
          feasHint
            ? html`<kc-tooltip
                class="st-lung-tip"
                .text=${feasHint}
                .label=${roomName}
              ></kc-tooltip>`
            : nothing
        }
        ${
          clickable && feasHint
            ? html`
                <span
                  class="st-lung-end st-lung-end-btn"
                  aria-hidden="true"
                  @click=${onLungClick}
                >
                  <ha-icon
                    class="st-lung-chevron"
                    icon=${navPath ? "mdi:chevron-right" : "mdi:open-in-new"}
                    aria-hidden="true"
                  ></ha-icon>
                </span>
              `
            : nothing
        }
      </div>
    `;
  }

  private _renderActuatorGroupChip(
    group: StatusActuatorGroup,
    roleCounts: ReadonlyMap<string, number>,
    devicesPath: string,
    lang: string,
    t: StatusLocaleStrings,
  ): TemplateResult {
    const chip = group.representative;
    const tone = group.tone;
    const label = resolveActuatorGroupLabel(group, roleCounts);
    const tooltip = resolveActuatorGroupTooltip(group, t, lang);
    const statusTag = group.count === 1 ? resolveActuatorChipStatusTag(chip, t) : "";
    const statusIcon = group.count === 1 ? resolveActuatorChipStatusIcon(chip) : null;
    const accent = roleAccentColor(chip.role);
    const eid = _trimmedNonEmpty(chip.entity_id);
    const actualLabel = typeof chip.actual_label === "string" ? chip.actual_label.trim() : "";
    const visibleSummary = [label, actualLabel].filter(Boolean).join(" ");
    const ariaLabel = statusTag ? `${visibleSummary}${formatDashSep(lang)}${statusTag}` : undefined;
    const isMerged = group.count > 1;
    const onActivate =
      isMerged && devicesPath
        ? () => this._onDevicesNavClick(devicesPath)
        : eid
          ? () => this._openMoreInfo(eid)
          : null;

    const content = html`
      <span class="kc-chip-truncate st-act-lbl">${label}</span>
      ${actualLabel ? html`<span class="st-act-val kc-tabular">${actualLabel}</span>` : nothing}
      ${
        statusIcon
          ? html`<ha-icon
              class="st-act-status-icon"
              icon=${statusIcon}
              aria-hidden="true"
            ></ha-icon>`
          : nothing
      }
    `;

    if (onActivate) {
      return html`
        <button
          type="button"
          class="st-act-chip tone-${tone}"
          style="--st-act-accent: ${accent};"
          data-actuator-role=${chip.role}
          data-actuator-tone=${tone}
          data-actuator-count=${isMerged ? String(group.count) : nothing}
          aria-label=${ariaLabel ?? nothing}
          title=${tooltip || nothing}
          @click=${onActivate}
        >
          ${content}
        </button>
      `;
    }
    return html`
      <span
        class="st-act-chip tone-${tone}"
        style="--st-act-accent: ${accent};"
        data-actuator-role=${chip.role}
        data-actuator-tone=${tone}
        data-actuator-count=${isMerged ? String(group.count) : nothing}
        title=${tooltip || nothing}
      >
        ${content}
        ${statusTag ? html`<span class="kc-sr-only">${formatDashSep(lang)}${statusTag}</span>` : nothing}
      </span>
    `;
  }

  private _renderMetricChip(opts: MetricChipOptions): TemplateResult {
    const chipCls = opts.toneClass ? `st-metric-chip ${opts.toneClass}` : "st-metric-chip";
    const eid = opts.entityId;
    if (eid) {
      return html`
        <button
          type="button"
          class=${chipCls}
          data-telemetry=${opts.telemetryKind}
          aria-label=${opts.buttonAriaLabel ?? nothing}
          title=${opts.buttonTitle}
          @click=${() => this._openMoreInfo(eid)}
        >
          <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
          ${opts.content}
        </button>
      `;
    }
    return html`
      <span
        class=${chipCls}
        data-telemetry=${opts.telemetryKind}
        title=${opts.staticTitle || nothing}
      >
        <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
        ${opts.staticSrPrefix ? html`<span class="kc-sr-only">${opts.staticSrPrefix}</span>` : nothing}
        ${opts.content}
        ${opts.staticSrSuffix ? html`<span class="kc-sr-only">${opts.staticSrSuffix}</span>` : nothing}
      </span>
    `;
  }

  private _renderTelemetrySection(
    statusState: string,
    lang: string,
    t: StatusLocaleStrings,
  ): TemplateResult | typeof nothing {
    if (this._config.show_telemetry !== true) return nothing;
    const data = this._telemetry.data;
    if (!data) {
      if (this._telemetry.loading) {
        return html`
          <div
            class="st-telemetry-block"
            role="group"
            aria-busy="true"
            aria-label=${t.telemetry_region_label}
          >
            <div class="st-telemetry-skel">
              <span class="kc-skel-box st-telemetry-skel-pill" style="width: 118px;"></span>
              <span class="kc-skel-box st-telemetry-skel-pill" style="width: 74px;"></span>
              <span class="kc-skel-box st-telemetry-skel-pill" style="width: 96px;"></span>
            </div>
          </div>
        `;
      }
      if (this._telemetry.error) {
        return html`
          <div class="st-telemetry-block" data-telemetry-error="true">
            <div class="st-telemetry-error" role="status" aria-live="polite">
              <span class="st-telemetry-error-msg" title=${this._telemetry.error}>
                <ha-icon icon="mdi:sync-off" aria-hidden="true"></ha-icon>
                <span>${t.telemetry_error}</span>
              </span>
              <button
                type="button"
                class="kc-retry-btn"
                data-action="retry-telemetry"
                @click=${this._onRetryTelemetry}
              >
                <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                <span>${t.retry_btn}</span>
              </button>
            </div>
          </div>
        `;
      }
      return nothing;
    }
    if (!hasTelemetryContent(data, statusState)) return nothing;

    const sp = isGermanLang(lang) ? "\u00a0" : " ";
    const metricChips: TemplateResult[] = [];

    const stabilityPct = _isFiniteNumber(data.stability_current_pct)
      ? data.stability_current_pct
      : null;
    const stabilityOffline = data.limiting_factor === "sensor_unavailable";
    if (stabilityPct !== null || stabilityOffline) {
      const stabPres = resolveStatusStabilityPresentation(
        data.stability_level,
        data.limiting_factor,
        t,
      );
      const toneClass = stabPres.tone === "muted" ? "" : `is-${stabPres.tone}`;
      const stabilityAvgPct = _isFiniteNumber(data.stability_run_avg_pct)
        ? data.stability_run_avg_pct
        : null;
      const avgText =
        stabilityAvgPct !== null
          ? t.stability_avg_short.replace("{pct}", () => formatPercent(stabilityAvgPct, 1, lang))
          : "";
      const stabValText =
        stabilityPct !== null ? formatPercent(stabilityPct, 1, lang) : t.factor_sensor_unavailable;
      const stabVisibleSummary = avgText
        ? `${t.stability_label} ${stabValText} · ${avgText}`
        : `${t.stability_label} ${stabValText}`;
      const stabTipTitle = `${t.stability_label}: ${stabPres.tooltip}`;
      const stabTipSuffix = `${formatDashSep(lang)}${stabPres.tooltip}`;
      metricChips.push(
        this._renderMetricChip({
          telemetryKind: "stability",
          toneClass,
          entityId: _trimmedNonEmpty(data.stability_entity_id),
          icon: stabPres.icon,
          buttonAriaLabel: `${stabVisibleSummary}${stabTipSuffix}`,
          staticSrSuffix: stabTipSuffix,
          buttonTitle: stabTipTitle,
          staticTitle: stabTipTitle,
          content: html`
            <span class="st-metric-lbl">${t.stability_label}</span>
            <span class="st-metric-val kc-tabular">${stabValText}</span>
            ${avgText ? html`<span class="st-metric-sub kc-tabular">· ${avgText}</span>` : nothing}
          `,
        }),
      );
    }

    if (_isFiniteNumber(data.co2_ppm)) {
      const co2Val = `${formatInteger(data.co2_ppm, lang)}${sp}ppm`;
      metricChips.push(
        this._renderMetricChip({
          telemetryKind: "co2",
          toneClass: "is-info",
          entityId: _trimmedNonEmpty(data.co2_entity_id),
          icon: "mdi:molecule-co2",
          buttonAriaLabel: `${t.co2_label} ${co2Val}`,
          staticSrPrefix: `${t.co2_label} `,
          buttonTitle: `${t.co2_label} · ${t.open_details}`,
          content: html`<span class="st-metric-val kc-tabular">${co2Val}</span>`,
        }),
      );
    } else if (data.co2_unavailable) {
      metricChips.push(
        this._renderMetricChip({
          telemetryKind: "co2",
          toneClass: "is-error",
          entityId: _trimmedNonEmpty(data.co2_entity_id),
          icon: "mdi:molecule-co2",
          buttonTitle: t.open_details,
          content: html`<span>${t.co2_unavailable}</span>`,
        }),
      );
    }

    if (_isFiniteNumber(data.live_power_w)) {
      const pwrVal = `${formatInteger(data.live_power_w, lang)}${sp}W`;
      metricChips.push(
        this._renderMetricChip({
          telemetryKind: "power",
          toneClass: "is-info",
          entityId: _trimmedNonEmpty(data.live_power_entity_id),
          icon: "mdi:flash-outline",
          buttonAriaLabel: `${t.power_label} ${pwrVal}`,
          staticSrPrefix: `${t.power_label} `,
          buttonTitle: `${t.power_label} · ${t.open_details}`,
          content: html`<span class="st-metric-val kc-tabular">${pwrVal}</span>`,
        }),
      );
    } else if (data.live_power_unavailable) {
      metricChips.push(
        this._renderMetricChip({
          telemetryKind: "power",
          toneClass: "is-error",
          entityId: _trimmedNonEmpty(data.live_power_entity_id),
          icon: "mdi:flash-off",
          buttonTitle: t.open_details,
          content: html`<span>${t.power_unavailable}</span>`,
        }),
      );
    }

    if (data.quiet_hours_active) {
      metricChips.push(
        this._renderMetricChip({
          telemetryKind: "quiet-hours",
          toneClass: "is-quiet",
          entityId: _trimmedNonEmpty(data.quiet_hours_entity_id),
          icon: "mdi:weather-night",
          buttonTitle: t.open_details,
          content: html`<span>${t.quiet_hours_active}</span>`,
        }),
      );
    }

    // Avoid duplicating "Door open" directly below Tier 2's "Paused (door open)" status.
    if (data.door_open && statusState !== "paused_door_open") {
      metricChips.push(
        this._renderMetricChip({
          telemetryKind: "door-open",
          toneClass: "is-warn",
          entityId: _trimmedNonEmpty(data.door_entity_id),
          icon: "mdi:door-open",
          buttonTitle: t.open_details,
          content: html`<span>${t.door_open}</span>`,
        }),
      );
    }

    const actuators = Array.isArray(data.actuators)
      ? data.actuators.filter((item): item is StatusActuatorChip =>
          Boolean(item && typeof item === "object"),
        )
      : [];
    const roleCounts = new Map<string, number>();
    for (const act of actuators) {
      roleCounts.set(act.role, (roleCounts.get(act.role) ?? 0) + 1);
    }
    const actuatorGroups = groupActuatorChips(actuators);
    const devicesNavPath = data.devices_nav ? this._resolveDevicesNavPath(data) : "";
    const devicesPath = devicesNavPath || this._resolveDevicesPath(data);
    const hasTentRows = metricChips.length > 0 || actuatorGroups.length > 0;
    const hasDevicesNav = Boolean(data.devices_nav && devicesNavPath);
    if (!hasTentRows && !data.lung_room && !hasDevicesNav) return nothing;

    const renderActuatorRow = (embedded: boolean): TemplateResult => html`
      <div
        class="st-actuators-row${embedded ? " is-embedded" : ""}"
        role="group"
        aria-label=${t.actuators_region_label}
      >
        ${actuatorGroups.map(
          (group, idx) => html`
            ${idx > 0 ? html`<span class="st-act-sep" aria-hidden="true">·</span>` : nothing}
            ${this._renderActuatorGroupChip(group, roleCounts, devicesPath, lang, t)}
          `,
        )}
      </div>
    `;

    const hasNavStack = Boolean(data.lung_room || hasDevicesNav);

    return html`
      <div class="st-telemetry-block" data-telemetry-block="true">
        ${
          metricChips.length > 0
            ? html`
                <div class="st-telemetry-row" role="group" aria-label=${t.telemetry_region_label}>
                  ${metricChips}
                </div>
              `
            : nothing
        }
        ${!hasDevicesNav && actuatorGroups.length > 0 ? renderActuatorRow(false) : nothing}
        ${
          hasNavStack
            ? html`
                <div class="st-nav-stack${metricChips.length > 0 || (!hasDevicesNav && actuatorGroups.length > 0) ? " has-divider" : ""}">
                  ${data.lung_room ? this._renderLungRoomRow(data.lung_room, lang, t, false) : nothing}
                  ${
                    hasDevicesNav && data.devices_nav
                      ? html`
                          <div class="st-devices-block${actuatorGroups.length > 0 ? " has-actuators" : ""}">
                            ${this._renderDevicesNavRow(data.devices_nav, devicesNavPath, lang)}
                            ${actuatorGroups.length > 0 ? renderActuatorRow(true) : nothing}
                          </div>
                        `
                      : nothing
                  }
                </div>
              `
            : nothing
        }
      </div>
    `;
  }

  private _renderFooter(
    view: DerivedStatusView,
    resumeUnavailable: boolean,
    t: StatusLocaleStrings,
    omitConflict = false,
  ): TemplateResult {
    const entryId = this._resolvedEntryId();
    const tel =
      this._config.show_telemetry === true && this._telemetry.data?.found
        ? this._telemetry.data
        : null;
    const isAdmin = this._hass?.user?.is_admin !== false;
    const settingsPath = _sanitizeNavPath(tel?.settings_path);
    const devicesPath = this._resolveDevicesPath(tel);
    const journalPath = this._resolveJournalPath(tel);
    const lungRoomPath = this._resolveLungRoomPath(tel?.lung_room);
    const hintTarget = view.actionHintChip
      ? resolveActionHintTarget(
          view.actionHintChip.code,
          {
            journalPath,
            lungRoomPath,
            devicesPath,
            settingsPath: isAdmin ? settingsPath : undefined,
          },
          t,
        )
      : null;

    return html`
      <div class="kc-card-footer st-footer">
        ${renderStatusContextChips({
          variant: "status",
          conflictChip: omitConflict ? null : view.conflictChip,
          limitedChip: view.limitedChip,
          actionHintChip: view.actionHintChip,
          startupGraceActive: view.startupGraceActive,
          lang: this._resolvedLang(),
          timers: view.activeTimers.map((timer) => ({
            kind: timer.kind,
            icon: timer.icon,
            label: timer.label,
            remainingLabel: timer.remainingLabel,
            entityId: timer.entity,
          })),
          excludedCount: view.excludedCount,
          excludedNames: view.excludedNames,
          labels: t,
          openDetailsTitle: t.open_details,
          onOpenEntity: (entityId) => this._openMoreInfo(entityId),
          onOpenLimitedSettings:
            isAdmin && settingsPath
              ? () => {
                  requestSettingsHandoff({
                    ...(entryId ? { scopeId: entryId } : {}),
                    openLimits: true,
                  });
                  navigateToLovelacePath(settingsPath);
                }
              : undefined,
          onOpenPausedDevices: devicesPath ? () => navigateToLovelacePath(devicesPath) : undefined,
          actionHintNav: hintTarget
            ? {
                title: hintTarget.title,
                onNavigate: () => {
                  if (hintTarget.kind === "akf") {
                    requestRunHandoff({
                      ...(entryId ? { entryId } : {}),
                      tab: "overview",
                      scrollTo: "akf",
                    });
                  } else if (hintTarget.kind === "lights_on_shift") {
                    requestSettingsHandoff({
                      ...(entryId ? { scopeId: entryId } : {}),
                      groupKey: "light_photoperiod",
                      rowKey: "lights_on_time",
                    });
                  }
                  navigateToLovelacePath(hintTarget.path);
                },
              }
            : undefined,
          hintActions: {
            busy: this._hintBusy,
            onAction: (ev, code, permanent) => void this._onActionHintAction(ev, code, permanent),
          },
        })}
        ${
          view.showResume
            ? html`
              <div class="st-actions">
                <button
                  type="button"
                  class="kc-btn-tonal st-resume-btn"
                  data-action="resume-autopilot"
                  aria-busy=${this._busy ? "true" : nothing}
                  ?disabled=${this._busy || resumeUnavailable}
                  @click=${this._onResumeClick}
                >
                  <ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>
                  ${t.resume_btn}
                </button>
              </div>
            `
            : nothing
        }
      </div>
    `;
  }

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
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    const states = this._hass?.states;
    const stateObj = this._lookupStatusState();

    if (!stateObj) {
      this._lastHasActiveTimers = false;
      return this._renderMissingState(t);
    }

    const view = this._deriveStatusView(stateObj, states, t);
    const { pres, activeAlerts, effectiveTone, activeTimers, resumeEid, showFooter } = view;
    this._lastHasActiveTimers = activeTimers.length > 0;
    const titleText = this._formatStateTitle(stateObj, t);
    const { prefix: titlePrefix, tail: titleTail } = splitTrailingWordForWrap(titleText);
    const subtitle = this._buildSubtitle(stateObj, titleText, t);
    const prio = formatPriorityBadge(_ownAttr(stateObj.attributes, "active_priority"));
    const resumeUnavailable = Boolean(
      resumeEid && _lookupOwnState(states, resumeEid)?.state === "unavailable",
    );
    const primaryLabel = `${this._config.name || t.heading_fallback}: ${titleText}`;
    const contextLinks = this._contextLinksCache;
    const lang = this._resolvedLang();
    const fireBanner =
      this._isTelemetryFeedEnabled() &&
      this._telemetry.data?.found &&
      this._telemetry.data.fire_shutdown?.active === true
        ? this._telemetry.data.fire_shutdown
        : null;
    const visibleAlerts = fireBanner
      ? activeAlerts.filter((alert) => alert.kind !== "fire_shutdown")
      : activeAlerts;
    const cardCls = `tone-${effectiveTone} state-tone-${pres.tone}${
      this._config.show_telemetry === true ? " has-telemetry" : ""
    }`;
    const attachedConflict =
      this._config.show_telemetry === true && view.conflictChip !== null ? view.conflictChip : null;
    const renderFooter =
      showFooter &&
      (!attachedConflict ||
        view.showResume ||
        view.activeTimers.length > 0 ||
        view.hasExcluded ||
        view.limitedChip !== null ||
        view.actionHintChip !== null ||
        view.startupGraceActive);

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
                onOpenEntity: (eid) => this._openMoreInfo(eid),
              })
            : nothing
        }
        ${this._renderAlerts(visibleAlerts, t)}

        <div class="st-hero${attachedConflict ? " has-conflict" : ""}">
          <div class="st-main">
            <button
              type="button"
              class="st-primary-btn"
              aria-label=${primaryLabel}
              aria-describedby=${subtitle ? "st-reason" : nothing}
              title=${t.open_details}
              @click=${() => this._openMoreInfo()}
            >
              <span class="st-icon-wrap" aria-hidden="true">
                <ha-icon icon=${pres.icon} aria-hidden="true"></ha-icon>
              </span>
              <span class="st-text-col">
                <span class="st-title-line">
                  <span class="st-state-title"
                    >${titlePrefix}<span class="st-title-tail"
                      >${titleTail}<ha-icon
                        class="kc-drill-icon st-drill-icon"
                        icon="mdi:open-in-new"
                        aria-hidden="true"
                      ></ha-icon></span
                  ></span>
                </span>
                ${subtitle ? html`<span id="st-reason" class="st-reason">${subtitle}</span>` : nothing}
              </span>
            </button>

            ${
              prio
                ? html`
                  <span class="st-meta-badges">
                    <kc-priority-badge
                      .priority=${prio}
                      .lang=${lang}
                      .fieldGuidePath=${this._resolvedFieldGuidePath()}
                      .entryId=${this._resolvedEntryId()}
                    ></kc-priority-badge>
                  </span>
                `
                : nothing
            }
          </div>
          ${
            attachedConflict
              ? html`
                  <div
                    class="st-conflict-strip"
                    data-climate-conflict=${attachedConflict.kind}
                  >
                    <ha-icon
                      class="st-conflict-icon"
                      icon=${attachedConflict.icon || "mdi:scale-balance"}
                      aria-hidden="true"
                    ></ha-icon>
                    <span class="st-conflict-label">${attachedConflict.label}</span>
                    ${
                      attachedConflict.detail
                        ? html`<kc-tooltip
                            class="st-conflict-tip"
                            label=${attachedConflict.label}
                            text=${attachedConflict.detail}
                          ></kc-tooltip>`
                        : nothing
                    }
                  </div>
                `
              : nothing
          }
        </div>

        ${this._renderMobileClimateStrip(lang, t)}

        ${
          contextLinks.length > 0
            ? html`
                <div
                  class="st-context-links"
                  role="group"
                  aria-label=${t.context_links_label}
                  data-context-links="true"
                >
                  ${contextLinks.map((link) => {
                    const openLabel = t.open_growbox.replace("{name}", () => link.label);
                    return html`
                      <button
                        type="button"
                        class="kc-chip is-compact st-context-link-btn"
                        data-context-link-path=${link.path}
                        title=${openLabel}
                        @click=${() => navigateToLovelacePath(link.path)}
                      >
                        <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                        <span class="kc-chip-truncate">${link.label}</span>
                        <ha-icon
                          class="kc-drill-icon st-context-link-chev"
                          icon="mdi:chevron-right"
                          aria-hidden="true"
                        ></ha-icon>
                      </button>
                    `;
                  })}
                </div>
              `
            : nothing
        }

        ${renderFooter ? this._renderFooter(view, resumeUnavailable, t, Boolean(attachedConflict)) : nothing}

        ${this._renderTelemetrySection(stateObj.state, this._resolvedLang(), t)}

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
