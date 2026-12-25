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

import { html, LitElement, nothing, type TemplateResult } from "lit";

import { IntervalController } from "../../controllers/interval.ts";
import { WidgetDataController } from "../../controllers/widget_data.ts";

import "../../components/priority_badge.ts";
import { KC_STATUS_CHIPS_STYLES, renderStatusContextChips } from "../../components/status_chips.ts";
import "../../components/tooltip.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { STATUS_CARD_I18N } from "../../generated/i18n/status_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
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
  KC_STATUS_TONE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  HassEntityState,
  HomeAssistant,
  PhaseTipPayload,
  StatusActuatorChip,
  StatusLungRoomContext,
  StatusTelemetryPayload,
} from "../../types.ts";
import { roleAccentColor } from "../actuators/helpers.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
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
  hasTelemetryContent,
  mergeTelemetryCarbonFilterAlert,
  normalizeContextLinks,
  type ResolvedStatusAlert,
  type ResolvedStatusTimer,
  resolveActionHintTarget,
  resolveActuatorChipLabel,
  resolveActuatorChipStatusIcon,
  resolveActuatorChipStatusTag,
  resolveActuatorChipTone,
  resolveActuatorChipTooltip,
  resolveAlertTooltip,
  resolveLungRoomFeasibilityHint,
  resolveStatusStabilityPresentation,
  resolveTelemetryAlerts,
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
}

const _TIMER_TICK_MS = 30_000;

export class KrautControlStatusCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_STATUS_TONE_STYLES,
    KC_ALERT_STYLES,
    KC_ALERT_ROW_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_STATUS_CHIPS_STYLES,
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
    _error: { state: true },
    _stateSig: { state: true },
    _nowMs: { state: true },
  };

  static getStubConfig(): StatusCardConfig {
    return cardMeta("kraut-control-status-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-status-card");
  }

  private _hass: HomeAssistant | null = null;
  private _hydrateSeq = 0;
  private _actionSeq = 0;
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
  private readonly _countdown = new IntervalController(this);
  private readonly _telemetry: WidgetDataController<StatusTelemetryPayload>;

  declare private _config: StatusCardConfig;
  declare private _resolvedEntity: string | null;
  declare private _hydrating: boolean;
  declare private _hydrateError: string | null;
  declare private _notFound: boolean;
  declare private _busy: boolean;
  declare private _hintBusy: boolean;
  declare private _error: string | null;
  declare private _stateSig: string;
  declare private _nowMs: number;

  constructor() {
    super();
    this._config = {};
    this._resolvedEntity = null;
    this._hydrating = false;
    this._hydrateError = null;
    this._notFound = false;
    this._busy = false;
    this._hintBusy = false;
    this._error = null;
    this._stateSig = "";
    this._nowMs = Date.now();
    // Stays dormant (`hass = null`) unless `show_telemetry: true`, preserving zero WS traffic
    // for compact Lung-Room and legacy entity-only status cards.
    this._telemetry = new WidgetDataController<StatusTelemetryPayload>(this, {
      subscribeType: "kraut_control/subscribe_status_telemetry",
      fallbackType: "kraut_control/status_telemetry",
      retryCooldownMs: 30_000,
      getParams: () => this._telemetryWsParams(),
      getWatchKey: () => this._computeTelemetryWatchKey(),
      onData: (payload) => {
        if (payload.found && payload.entry_id) {
          rememberActiveGrowbox(payload.entry_id, payload.growbox);
        }
      },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._nowMs = Date.now();
    this._ensureCountdownTimer(this._hasActiveTimers());
    if (
      !this._resolvedEntity &&
      this._hass &&
      !this._hydrating &&
      !this._notFound &&
      !this._hydrateError
    ) {
      void this._hydrateEntity();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._hydrateSeq += 1;
    this._actionSeq += 1;
    this._hydrating = false;
    this._busy = false;
    this._hintBusy = false;
  }

  protected override updated(): void {
    this._ensureCountdownTimer(this._lastHasActiveTimers);
  }

  setConfig(config: StatusCardConfig): void {
    const prev = this._config;
    const next = config || {};
    const telemetryEnabled = next.show_telemetry === true;
    const targetChanged =
      (prev.growbox || "") !== (next.growbox || "") || (prev.entity || "") !== (next.entity || "");
    const langChanged = (prev.language || "") !== (next.language || "");
    this._config = next;
    // Display-only Lung Room growbox links (never triggers WS subscriptions or hydration).
    this._contextLinksCache = normalizeContextLinks(next.context_links);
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
    }
    if (targetChanged) {
      this._actionSeq += 1;
      this._busy = false;
      this._hintBusy = false;
      this._error = null;
    }
    this._nowMs = Date.now();
    this._syncStateSignature();
    if (!telemetryEnabled) {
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

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    this._syncStateSignature();
    if (this._config.show_telemetry === true) {
      this._telemetry.setHass(hass);
    }
    if (!this._resolvedEntity && hass && !this._hydrating) {
      const attemptKey = `${this._config.growbox || ""}|${this._resolvedLang()}`;
      if (attemptKey !== this._hydrateAttemptedKey || Date.now() >= this._hydrateRetryAfterMs) {
        void this._hydrateEntity();
      }
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  private _deriveStatusView(
    stateObj: HassEntityState,
    states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
    t: StatusLocaleStrings,
  ): DerivedStatusView {
    const attrs = stateObj.attributes ?? {};
    const pres = resolveStatusPresentation(stateObj.state);
    const tel = this._config.show_telemetry === true ? this._telemetry.data : null;
    const alertPathOpts = {
      ...("lung_room_path" in this._config
        ? { lungRoomPathOverride: this._config.lung_room_path }
        : {}),
      ...("devices_path" in this._config ? { devicesPathOverride: this._config.devices_path } : {}),
      ...("journal_path" in this._config ? { journalPathOverride: this._config.journal_path } : {}),
    };
    const journalOverrideOpt =
      "journal_path" in this._config
        ? { journalPathOverride: this._config.journal_path }
        : undefined;
    const activeAlerts =
      tel?.found && Array.isArray(tel.alerts)
        ? mergeTelemetryCarbonFilterAlert(
            resolveTelemetryAlerts(tel.alerts, alertPathOpts),
            tel.alerts.some((a) => a.kind === "carbon_filter_replace")
              ? null
              : tel.carbon_filter_replace,
            t,
            tel.journal_path,
            journalOverrideOpt,
          )
        : mergeTelemetryCarbonFilterAlert(
            collectActiveAlerts(this._alertsConfig(), states, t),
            tel?.found ? tel.carbon_filter_replace : null,
            t,
            tel?.found ? tel.journal_path : null,
            journalOverrideOpt,
          );
    const effectiveTone = escalateStatusTone(pres.tone, activeAlerts);
    const activeTimers = collectActiveTimers(this._timerConfig(), stateObj, states, this._nowMs, t);
    const excludedCount = Number(attrs.excluded_actuators_count ?? 0);
    const hasExcluded = Number.isFinite(excludedCount) && excludedCount > 0;
    const excludedNames = Array.isArray(attrs.excluded_actuator_names)
      ? attrs.excluded_actuator_names.map((v) => String(v)).filter(Boolean)
      : [];
    const conflictChip = resolveClimateConflictChip(
      attrs.climate_conflict,
      t,
      attrs.climate_conflict_label,
      attrs.climate_conflict_detail,
    );
    const limitedChip = resolveLimitedSettingsChip(attrs.limited_actuators, t);
    const actionHintChip = resolveActionHintChip(attrs.action_hints, t);
    const resumeEid = this._resumeEntityId();
    const showResume = shouldShowResumeAction(stateObj, resumeEid);
    const hasChips =
      activeTimers.length > 0 ||
      hasExcluded ||
      conflictChip !== null ||
      limitedChip !== null ||
      actionHintChip !== null;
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
      resumeEid,
      showResume,
      hasChips,
      showFooter: hasChips || showResume,
    };
  }

  getCardSize(): number {
    const baseSize = cardMeta("kraut-control-status-card").cardSize;
    const eid = this._entityId();
    const states = this._hass?.states;
    const stateObj = eid && states ? states[eid] : undefined;
    if (!stateObj) return baseSize;
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    const view = this._deriveStatusView(stateObj, states, t);
    let telemetryRows = 0;
    if (this._config.show_telemetry === true) {
      const tel = this._telemetry.data;
      if (tel?.found) {
        if (hasTelemetryContent(tel)) telemetryRows += 1;
        if (tel.lung_room && (tel.actuators?.length ?? 0) > 0) telemetryRows += 1;
      } else if (this._telemetry.loading) {
        telemetryRows += 1;
      }
    }
    const contextLinksRow = this._contextLinksCache.length > 0 ? 1 : 0;
    return Math.min(
      8,
      baseSize +
        view.activeAlerts.length +
        (view.showFooter ? 1 : 0) +
        contextLinksRow +
        telemetryRows,
    );
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-status-card").gridOptions };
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
    ];
    const sigs = watched.map((eid) => (eid && states ? (states[eid]?.state ?? "") : ""));
    sigs.push(
      tel?.live_power_entity_id && states
        ? quantizePowerState(states[tel.live_power_entity_id]?.state)
        : "",
    );
    for (const act of tel?.actuators ?? []) {
      const st = act.entity_id && states ? states[act.entity_id] : undefined;
      if (!st) {
        sigs.push("");
        continue;
      }
      const attrs = st.attributes ?? {};
      sigs.push(
        `${st.state}:${String(attrs.percentage ?? "")}:${String(attrs.temperature ?? "")}:${String(attrs.humidity ?? "")}:${String(attrs.current_position ?? "")}`,
      );
    }
    for (const alert of tel?.alerts ?? []) {
      if (alert.entity_id && states) {
        sigs.push(`a:${alert.entity_id}:${states[alert.entity_id]?.state ?? ""}`);
      }
    }
    const alertsCfg = this._alertsConfig();
    if (alertsCfg && states) {
      for (const cfg of alertsCfg) {
        if (cfg?.entity) {
          const st = states[cfg.entity];
          const detail =
            cfg.detail_attribute && st?.attributes
              ? String(st.attributes[cfg.detail_attribute] ?? "")
              : "";
          sigs.push(`c:${cfg.entity}:${st?.state ?? ""}:${detail}`);
        }
      }
    }
    return `${lang}|${this._config.growbox || ""}|${sigs.join("|")}`;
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
    const eid = this._entityId();
    const states = this._hass?.states;
    const stateObj = eid && states ? states[eid] : undefined;
    if (!stateObj) return false;
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    return collectActiveTimers(this._timerConfig(), stateObj, states, this._nowMs, t).length > 0;
  }

  private _ensureCountdownTimer(active: boolean): void {
    if (active) {
      const tick = (): void => {
        this._nowMs = Date.now();
      };
      this._countdown.ensure(tick, _TIMER_TICK_MS, {
        pauseWhenHidden: true,
        onVisible: tick,
      });
    } else {
      this._countdown.stop();
    }
  }

  // `_hass` is intentionally non-reactive; derive `_stateSig` from only the watched status,
  // alert, and timer entities so unrelated HA state ticks do not trigger re-renders.
  private _syncStateSignature(): void {
    const lang = this._resolvedLang();
    const eid = this._entityId();
    const states = this._hass?.states;
    const st = eid && states ? states[eid] : undefined;
    const attrs = st?.attributes ?? {};
    const parts: string[] = [
      lang,
      String(this._hass?.user?.is_admin !== false),
      eid || "",
      st?.state ?? "",
      String(attrs.status_reason ?? ""),
      String(attrs.active_priority ?? ""),
      String(attrs.climate_conflict ?? ""),
      String(attrs.climate_conflict_label ?? ""),
      String(attrs.climate_conflict_detail ?? ""),
      Array.isArray(attrs.limited_actuators)
        ? attrs.limited_actuators
            .map((item) => {
              if (!item || typeof item !== "object") return "";
              const r = item as Record<string, unknown>;
              return `${String(r.role ?? "")}:${String(r.role_label ?? "")}:${String(r.kind ?? "")}:${String(r.unconstrained_pct ?? "")}:${String(r.applied_pct ?? "")}:${String(r.relevant ?? "")}:${String(r.safety_purge_capped ?? "")}`;
            })
            .join(",")
        : "",
      Array.isArray(attrs.action_hints)
        ? attrs.action_hints
            .map((item) => {
              if (!item || typeof item !== "object") return "";
              const r = item as Record<string, unknown>;
              return `${String(r.code ?? "")}:${String(r.severity ?? "")}:${String(r.title ?? "")}:${String(r.detail ?? "")}`;
            })
            .join(",")
        : "",
      String(attrs.advisor_recommendation ?? ""),
      String(attrs.excluded_actuators_count ?? ""),
      Array.isArray(attrs.excluded_actuator_names) ? attrs.excluded_actuator_names.join(",") : "",
      String(attrs.maintenance_pause_active ?? ""),
      String(attrs.inspection_light_active ?? ""),
      String(attrs.inspection_light_ends_at ?? ""),
      String(attrs.manual_override_active ?? ""),
      Array.isArray(attrs.manual_override_names) ? attrs.manual_override_names.join(",") : "",
    ];

    const alertsCfg = this._alertsConfig();
    if (alertsCfg) {
      for (const alert of alertsCfg) {
        const aState = alert?.entity && states ? states[alert.entity] : undefined;
        const aDetail =
          alert?.detail_attribute && aState?.attributes
            ? String(aState.attributes[alert.detail_attribute] ?? "")
            : "";
        parts.push(
          alert?.entity || "",
          aState?.state ?? "",
          String(aState?.attributes?.friendly_name ?? ""),
          aDetail,
        );
      }
    }

    const timerCfg = this._timerConfig();
    if (timerCfg.maintenance_pause_ends_entity) {
      parts.push(states?.[timerCfg.maintenance_pause_ends_entity]?.state ?? "");
    }
    if (timerCfg.manual_hold_ends_entity) {
      parts.push(states?.[timerCfg.manual_hold_ends_entity]?.state ?? "");
    }
    const resumeEid = this._resumeEntityId();
    if (resumeEid) {
      parts.push(states?.[resumeEid]?.state ?? "");
    }

    const sig = parts.join("|");
    if (sig !== this._stateSig) {
      this._nowMs = Date.now();
      this._stateSig = sig;
    }
  }

  // Auto-discover `status_entity_id` when `entity` is omitted from config; backs off 15 s on
  // miss/error so rapid `hass` ticks do not spam WebSocket calls.
  private async _hydrateEntity(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function" || this._hydrating) {
      return;
    }
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
    this._hydrateError = null;
    this._notFound = false;
    this._hydrateAttemptedKey = `${this._config.growbox || ""}|${this._resolvedLang()}`;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/phase_tip",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) {
        msg.growbox = this._config.growbox;
      }
      const res = await this._hass.callWS<PhaseTipPayload>(msg);
      if (seq !== this._hydrateSeq) return;
      if (res?.found && res.status_entity_id) {
        this._resolvedEntity = res.status_entity_id;
        this._hydratedResumeEntity = res.resume_entity_id || null;
        this._hydratedMaintEndsEntity = res.maintenance_pause_ends_entity_id || null;
        this._hydratedHoldEndsEntity = res.manual_hold_ends_entity_id || null;
        this._hydratedAlerts =
          Array.isArray(res.status_alerts) && res.status_alerts.length > 0
            ? (res.status_alerts as StatusAlertConfig[])
            : undefined;
        this._hydratedFieldGuidePath =
          "field_guide_path" in res ? (res.field_guide_path ?? null) : undefined;
        this._hydratedEntryId = res.entry_id || null;
        if (res.entry_id) {
          rememberActiveGrowbox(res.entry_id, res.growbox);
        }
        this._hydrateRetryAfterMs = 0;
        this._notFound = false;
        this._syncStateSignature();
      } else {
        this._notFound = true;
        this._hydrateRetryAfterMs = Date.now() + 15000;
      }
    } catch (err) {
      if (seq !== this._hydrateSeq) return;
      this._hydrateError = extractHaErrorMessage(err, undefined, this._resolvedLang());
      this._hydrateRetryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._hydrateSeq) {
        this._hydrating = false;
      }
    }
  }

  private _onRetryHydrate(): void {
    this._hydrateRetryAfterMs = 0;
    this._hydrateAttemptedKey = "";
    this._hydrateError = null;
    this._notFound = false;
    void this._hydrateEntity();
  }

  private _resolvedFieldGuidePath(): string | null | undefined {
    return resolveFieldGuidePath(this._config, this._hydratedFieldGuidePath);
  }

  private _resolvedEntryId(): string | undefined {
    const tel = this._config.show_telemetry === true ? this._telemetry.data : null;
    return (tel?.found && tel.entry_id) || this._hydratedEntryId || undefined;
  }

  private _openMoreInfo(entityId?: string | null): void {
    const eid = entityId ?? this._entityId();
    if (!eid) return;
    dispatchMoreInfo(this, eid);
  }

  private _onAlertClick(alert: ResolvedStatusAlert): void {
    const entryId = this._resolvedEntryId();
    if (alert.kind === "carbon_filter_replace") {
      const tel = this._config.show_telemetry === true ? this._telemetry.data : null;
      const navPath =
        alert.navigationPath || (tel?.found ? this._resolveJournalPath(tel) : "") || undefined;
      if (navPath) {
        requestRunHandoff({
          ...(entryId ? { entryId } : {}),
          tab: "overview",
          scrollTo: "akf",
        });
        navigateToLovelacePath(navPath);
        return;
      }
    }
    if (alert.navigationPath) {
      navigateToLovelacePath(alert.navigationPath);
      return;
    }
    if (alert.entity) {
      dispatchMoreInfo(this, alert.entity);
    }
  }

  private async _onResumeClick(ev: Event): Promise<void> {
    ev.stopPropagation();
    const resumeEid = this._resumeEntityId();
    if (!this._hass || !resumeEid || this._busy) return;
    if (this._hass.states?.[resumeEid]?.state === "unavailable") return;
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    const seq = this._actionSeq;
    this._busy = true;
    this._error = null;
    try {
      await callHaService(this._hass, "button", "press", { entity_id: resumeEid });
      if (seq !== this._actionSeq) return;
      showToast(t.resumed_toast, { host: this, kind: "success" });
    } catch (err) {
      if (seq !== this._actionSeq) return;
      this._error = `${t.resume_error} ${extractHaErrorMessage(err, undefined, this._resolvedLang())}`;
    } finally {
      if (seq === this._actionSeq) {
        this._busy = false;
      }
    }
  }

  private async _onActionHintAction(ev: Event, code: string, dismiss: boolean): Promise<void> {
    ev.stopPropagation();
    if (!this._hass || typeof this._hass.callWS !== "function" || this._hintBusy) return;
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    const seq = this._actionSeq;
    this._hintBusy = true;
    this._error = null;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/snooze_action_hint",
        code,
        dismiss,
      };
      const eid = this._entityId();
      if (eid) msg.entity_id = eid;
      if (this._config.growbox) msg.growbox = this._config.growbox;
      await this._hass.callWS(msg);
      if (seq !== this._actionSeq) return;
      showToast(dismiss ? t.action_hint_dismissed_toast : t.action_hint_snoozed_toast, {
        host: this,
        kind: "success",
      });
    } catch (err) {
      if (seq !== this._actionSeq) return;
      this._error = `${t.action_hint_error} ${extractHaErrorMessage(err, undefined, this._resolvedLang())}`;
    } finally {
      if (seq === this._actionSeq) {
        this._hintBusy = false;
      }
    }
  }

  private _formatStateTitle(stateObj: HassEntityState, t: StatusLocaleStrings): string {
    const haLang = this._hass?.locale?.language || this._hass?.language || "";
    const langOverridden = Boolean(
      this._config.language &&
        haLang &&
        normalizeCardLocale(this._config.language) !== normalizeCardLocale(haLang),
    );
    if (!langOverridden && typeof this._hass?.formatEntityState === "function") {
      try {
        const formatted = this._hass.formatEntityState(stateObj);
        // HA returns the raw state key when translations are unavailable; fall back locally.
        if (formatted && formatted !== stateObj.state) {
          return formatted;
        }
      } catch {
        // Fall through to local bilingual map
      }
    }
    return (t as Readonly<Record<string, string>>)[`state_${stateObj.state}`] || stateObj.state;
  }

  private _buildSubtitle(
    stateObj: HassEntityState,
    titleText: string,
    t: StatusLocaleStrings,
  ): string {
    const attrs = stateObj.attributes ?? {};
    const primary = resolveStatusSubtitle({
      state: stateObj.state,
      title: titleText,
      reason: String(attrs.status_reason ?? ""),
      advisorRecommendation: String(attrs.advisor_recommendation ?? ""),
      manualOverrideNames: Array.isArray(attrs.manual_override_names)
        ? attrs.manual_override_names.map((v) => String(v))
        : [],
      labels: t,
      fallbackUnavailable: true,
    });
    const contextSub =
      this._contextLinksCache.length > 0 ? "" : (this._config.context_subtitle ?? "").trim();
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
                  const hasAction = Boolean(alert.navigationPath || alert.entity);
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
                  return html`
                    <button
                      type="button"
                      class="kc-alert-row st-alert-item sev-${alert.severity}"
                      data-alert-entity=${alert.entity || nothing}
                      data-alert-kind=${alert.kind ?? nothing}
                      title=${resolveAlertTooltip(alert, t)}
                      @click=${() => this._onAlertClick(alert)}
                    >
                      ${body}
                      <ha-icon
                        class="kc-alert-row-affordance st-alert-affordance"
                        icon=${alert.navigationPath ? "mdi:chevron-right" : "mdi:open-in-new"}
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

  private _resolveDevicesPath(tel: StatusTelemetryPayload | null): string {
    if ("devices_path" in this._config && this._config.devices_path !== undefined) {
      const raw = this._config.devices_path;
      return typeof raw === "string" ? raw.trim() : "";
    }
    return (tel?.devices_path ?? "").trim();
  }

  private _resolveJournalPath(tel: StatusTelemetryPayload | null): string {
    if ("journal_path" in this._config && this._config.journal_path !== undefined) {
      const raw = this._config.journal_path;
      return typeof raw === "string" ? raw.trim() : "";
    }
    return (tel?.journal_path ?? "").trim();
  }

  private _resolveLungRoomPath(room: StatusLungRoomContext): string {
    if ("lung_room_path" in this._config && this._config.lung_room_path !== undefined) {
      const raw = this._config.lung_room_path;
      return typeof raw === "string" ? raw.trim() : "";
    }
    return (room.navigation_path ?? "").trim();
  }

  private _renderLungRoomRow(
    room: StatusLungRoomContext,
    lang: string,
    t: StatusLocaleStrings,
    hasDivider: boolean,
  ): TemplateResult {
    const summary = formatLungRoomSummary(room, lang);
    const navPath = this._resolveLungRoomPath(room);
    const statusEid = room.status_entity_id ?? null;
    const feasHint = resolveLungRoomFeasibilityHint(room, t);
    const clickable = Boolean(navPath || statusEid);
    const tooltipParts = [feasHint, navPath ? t.open_lung_rooms : statusEid ? t.open_details : ""]
      .filter(Boolean)
      .join(" · ");
    const ariaLabel = [room.room_name, summary, feasHint].filter(Boolean).join(" · ");

    const inner = html`
      <span class="st-lung-main">
        <ha-icon
          class="st-lung-icon"
          icon="mdi:home-thermometer-outline"
          aria-hidden="true"
        ></ha-icon>
        <span class="st-lung-name">${room.room_name}</span>
        ${summary ? html`<span class="st-lung-vals kc-tabular">${summary}</span>` : nothing}
      </span>
      ${
        clickable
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

    const rowTpl = navPath
      ? html`
          <button
            type="button"
            class="st-lung-row"
            data-telemetry="lung-room"
            aria-label=${ariaLabel}
            title=${tooltipParts || nothing}
            @click=${() => navigateToLovelacePath(navPath)}
          >
            ${inner}
          </button>
        `
      : statusEid
        ? html`
            <button
              type="button"
              class="st-lung-row"
              data-telemetry="lung-room"
              aria-label=${ariaLabel}
              title=${tooltipParts || nothing}
              @click=${() => this._openMoreInfo(statusEid)}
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
      <div class="st-lung-wrap ${hasDivider ? "has-divider" : ""} ${feasHint ? "has-tip" : ""}">
        ${rowTpl}
        ${
          feasHint
            ? html`<kc-tooltip
                class="st-lung-tip"
                .text=${feasHint}
                .label=${room.room_name}
              ></kc-tooltip>`
            : nothing
        }
      </div>
    `;
  }

  private _renderActuatorChip(
    chip: StatusActuatorChip,
    roleCounts: ReadonlyMap<string, number>,
    lang: string,
    t: StatusLocaleStrings,
  ): TemplateResult {
    const tone = resolveActuatorChipTone(chip);
    const label = resolveActuatorChipLabel(chip, roleCounts);
    const tooltip = resolveActuatorChipTooltip(chip, t, lang);
    const statusTag = resolveActuatorChipStatusTag(chip, t);
    const statusIcon = resolveActuatorChipStatusIcon(chip);
    const accent = roleAccentColor(chip.role);
    const eid = chip.entity_id ?? null;
    const ariaLabel = statusTag
      ? `${label} ${chip.actual_label}${formatDashSep(lang)}${statusTag}`
      : undefined;

    const content = html`
      <ha-icon icon=${chip.icon} aria-hidden="true"></ha-icon>
      <span class="kc-chip-truncate">${label}</span>
      <span class="st-act-val kc-tabular">${chip.actual_label}</span>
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

    if (eid) {
      return html`
        <button
          type="button"
          class="kc-chip st-act-chip tone-${tone}"
          style="--st-act-accent: ${accent};"
          data-actuator-role=${chip.role}
          data-actuator-tone=${tone}
          aria-label=${ariaLabel ?? nothing}
          title=${tooltip}
          @click=${() => this._openMoreInfo(eid)}
        >
          ${content}
        </button>
      `;
    }
    return html`
      <span
        class="kc-chip st-act-chip tone-${tone}"
        style="--st-act-accent: ${accent};"
        data-actuator-role=${chip.role}
        data-actuator-tone=${tone}
        aria-label=${ariaLabel ?? nothing}
        title=${tooltip}
      >
        ${content}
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
          <div class="st-telemetry-block" aria-busy="true" aria-label=${t.telemetry_region_label}>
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
                @click=${this._telemetry.retry}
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
    if (!hasTelemetryContent(data)) return nothing;

    const sp = isGermanLang(lang) ? "\u00a0" : " ";
    const metricChips: TemplateResult[] = [];

    const hasStabilityVal =
      data.stability_current_pct != null && Number.isFinite(data.stability_current_pct);
    const stabilityOffline = data.limiting_factor === "sensor_unavailable";
    if (hasStabilityVal || stabilityOffline) {
      const stabPres = resolveStatusStabilityPresentation(
        data.stability_level,
        data.limiting_factor,
        t,
      );
      const toneCls = stabPres.tone === "muted" ? "" : `is-${stabPres.tone}`;
      const avgText =
        data.stability_run_avg_pct != null && Number.isFinite(data.stability_run_avg_pct)
          ? t.stability_avg_short.replace(
              "{pct}",
              formatPercent(data.stability_run_avg_pct, 1, lang),
            )
          : "";
      const stabValText = hasStabilityVal
        ? formatPercent(data.stability_current_pct!, 1, lang)
        : t.factor_sensor_unavailable;
      const stabVisibleSummary = avgText
        ? `${t.stability_label} ${stabValText} · ${avgText}`
        : `${t.stability_label} ${stabValText}`;
      const stabAria = `${stabVisibleSummary}${formatDashSep(lang)}${stabPres.tooltip}`;
      const stabEid = data.stability_entity_id ?? null;
      const stabInner = html`
        <ha-icon icon=${stabPres.icon} aria-hidden="true"></ha-icon>
        <span class="st-metric-lbl">${t.stability_label}</span>
        <span class="st-metric-val kc-tabular">${stabValText}</span>
        ${avgText ? html`<span class="st-metric-sub kc-tabular">· ${avgText}</span>` : nothing}
      `;
      metricChips.push(
        stabEid
          ? html`
              <button
                type="button"
                class="kc-chip st-metric-chip ${toneCls}"
                data-telemetry="stability"
                aria-label=${stabAria}
                title=${`${t.stability_label}: ${stabPres.tooltip}`}
                @click=${() => this._openMoreInfo(stabEid)}
              >
                ${stabInner}
              </button>
            `
          : html`
              <span
                class="kc-chip st-metric-chip ${toneCls}"
                data-telemetry="stability"
                aria-label=${stabAria}
                title=${`${t.stability_label}: ${stabPres.tooltip}`}
              >
                ${stabInner}
              </span>
            `,
      );
    }

    if (data.co2_ppm != null && Number.isFinite(data.co2_ppm)) {
      const co2Eid = data.co2_entity_id ?? null;
      const co2Val = `${formatInteger(data.co2_ppm, lang)}${sp}ppm`;
      const co2Inner = html`
        <ha-icon icon="mdi:molecule-co2" aria-hidden="true"></ha-icon>
        <span class="st-metric-val kc-tabular">${co2Val}</span>
      `;
      metricChips.push(
        co2Eid
          ? html`
              <button
                type="button"
                class="kc-chip st-metric-chip is-info"
                data-telemetry="co2"
                aria-label=${`${t.co2_label} ${co2Val}`}
                title=${`${t.co2_label} · ${t.open_details}`}
                @click=${() => this._openMoreInfo(co2Eid)}
              >
                ${co2Inner}
              </button>
            `
          : html`
              <span
                class="kc-chip st-metric-chip is-info"
                data-telemetry="co2"
                aria-label=${`${t.co2_label} ${co2Val}`}
              >
                ${co2Inner}
              </span>
            `,
      );
    } else if (data.co2_unavailable) {
      const co2Eid = data.co2_entity_id ?? null;
      metricChips.push(
        co2Eid
          ? html`
              <button
                type="button"
                class="kc-chip st-metric-chip is-error"
                data-telemetry="co2"
                title=${t.open_details}
                @click=${() => this._openMoreInfo(co2Eid)}
              >
                <ha-icon icon="mdi:molecule-co2" aria-hidden="true"></ha-icon>
                <span>${t.co2_unavailable}</span>
              </button>
            `
          : html`
              <span class="kc-chip st-metric-chip is-error" data-telemetry="co2">
                <ha-icon icon="mdi:molecule-co2" aria-hidden="true"></ha-icon>
                <span>${t.co2_unavailable}</span>
              </span>
            `,
      );
    }

    if (data.live_power_w != null && Number.isFinite(data.live_power_w)) {
      const pwrEid = data.live_power_entity_id ?? null;
      const pwrVal = `${formatInteger(data.live_power_w, lang)}${sp}W`;
      const pwrInner = html`
        <ha-icon icon="mdi:flash-outline" aria-hidden="true"></ha-icon>
        <span class="st-metric-val kc-tabular">${pwrVal}</span>
      `;
      metricChips.push(
        pwrEid
          ? html`
              <button
                type="button"
                class="kc-chip st-metric-chip is-info"
                data-telemetry="power"
                aria-label=${`${t.power_label} ${pwrVal}`}
                title=${`${t.power_label} · ${t.open_details}`}
                @click=${() => this._openMoreInfo(pwrEid)}
              >
                ${pwrInner}
              </button>
            `
          : html`
              <span
                class="kc-chip st-metric-chip is-info"
                data-telemetry="power"
                aria-label=${`${t.power_label} ${pwrVal}`}
              >
                ${pwrInner}
              </span>
            `,
      );
    } else if (data.live_power_unavailable) {
      const pwrEid = data.live_power_entity_id ?? null;
      metricChips.push(
        pwrEid
          ? html`
              <button
                type="button"
                class="kc-chip st-metric-chip is-error"
                data-telemetry="power"
                title=${t.open_details}
                @click=${() => this._openMoreInfo(pwrEid)}
              >
                <ha-icon icon="mdi:flash-off" aria-hidden="true"></ha-icon>
                <span>${t.power_unavailable}</span>
              </button>
            `
          : html`
              <span class="kc-chip st-metric-chip is-error" data-telemetry="power">
                <ha-icon icon="mdi:flash-off" aria-hidden="true"></ha-icon>
                <span>${t.power_unavailable}</span>
              </span>
            `,
      );
    }

    if (data.quiet_hours_active) {
      const qhEid = data.quiet_hours_entity_id ?? null;
      metricChips.push(
        qhEid
          ? html`
              <button
                type="button"
                class="kc-chip st-metric-chip is-quiet"
                data-telemetry="quiet-hours"
                title=${t.open_details}
                @click=${() => this._openMoreInfo(qhEid)}
              >
                <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
                <span>${t.quiet_hours_active}</span>
              </button>
            `
          : html`
              <span class="kc-chip st-metric-chip is-quiet" data-telemetry="quiet-hours">
                <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
                <span>${t.quiet_hours_active}</span>
              </span>
            `,
      );
    }

    // Avoid duplicating "Door open" directly below Tier 2's "Paused (door open)" status.
    if (data.door_open && statusState !== "paused_door_open") {
      const doorEid = data.door_entity_id ?? null;
      metricChips.push(
        doorEid
          ? html`
              <button
                type="button"
                class="kc-chip st-metric-chip is-warn"
                data-telemetry="door-open"
                title=${t.open_details}
                @click=${() => this._openMoreInfo(doorEid)}
              >
                <ha-icon icon="mdi:door-open" aria-hidden="true"></ha-icon>
                <span>${t.door_open}</span>
              </button>
            `
          : html`
              <span class="kc-chip st-metric-chip is-warn" data-telemetry="door-open">
                <ha-icon icon="mdi:door-open" aria-hidden="true"></ha-icon>
                <span>${t.door_open}</span>
              </span>
            `,
      );
    }

    const actuators = Array.isArray(data.actuators) ? data.actuators : [];
    const roleCounts = new Map<string, number>();
    for (const act of actuators) {
      roleCounts.set(act.role, (roleCounts.get(act.role) ?? 0) + 1);
    }
    const hasTentRows = metricChips.length > 0 || actuators.length > 0;
    if (!hasTentRows && !data.lung_room) return nothing;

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
        ${
          actuators.length > 0
            ? html`
                <div class="st-actuators-row" role="group" aria-label=${t.actuators_region_label}>
                  ${actuators.map((chip) => this._renderActuatorChip(chip, roleCounts, lang, t))}
                </div>
              `
            : nothing
        }
        ${data.lung_room ? this._renderLungRoomRow(data.lung_room, lang, t, hasTentRows) : nothing}
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    const eid = this._entityId();
    const states = this._hass?.states;
    const stateObj = eid && states ? states[eid] : undefined;

    if (!stateObj) {
      this._lastHasActiveTimers = false;
      return this._renderMissingState(t);
    }

    const attrs = stateObj.attributes ?? {};
    const view = this._deriveStatusView(stateObj, states, t);
    const {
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
      resumeEid,
      showResume,
      showFooter,
    } = view;
    this._lastHasActiveTimers = activeTimers.length > 0;
    const titleText = this._formatStateTitle(stateObj, t);
    const { prefix: titlePrefix, tail: titleTail } = splitTrailingWordForWrap(titleText);
    const subtitle = this._buildSubtitle(stateObj, titleText, t);
    const prio = formatPriorityBadge(attrs.active_priority);
    const resumeUnavailable = Boolean(resumeEid && states?.[resumeEid]?.state === "unavailable");
    const primaryLabel = `${this._config.name || t.heading_fallback}: ${titleText}`;
    const contextLinks = this._contextLinksCache;

    return html`
      <ha-card class="tone-${effectiveTone} state-tone-${pres.tone}">
        ${this._renderAlerts(activeAlerts, t)}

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
                    .lang=${this._resolvedLang()}
                    .fieldGuidePath=${this._resolvedFieldGuidePath()}
                    .entryId=${this._resolvedEntryId()}
                  ></kc-priority-badge>
                </span>
              `
              : nothing
          }
        </div>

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

        ${
          showFooter
            ? (
                () => {
                  const entryId = this._resolvedEntryId();
                  const tel =
                    this._config.show_telemetry === true && this._telemetry.data?.found
                      ? this._telemetry.data
                      : null;
                  const isAdmin = this._hass?.user?.is_admin !== false;
                  const settingsPath = (tel?.settings_path ?? "").trim();
                  const devicesPath = this._resolveDevicesPath(tel);
                  const journalPath = this._resolveJournalPath(tel);
                  const lungRoomPath = tel?.lung_room
                    ? this._resolveLungRoomPath(tel.lung_room)
                    : typeof this._config.lung_room_path === "string"
                      ? this._config.lung_room_path.trim()
                      : "";
                  const hintTarget = actionHintChip
                    ? resolveActionHintTarget(
                        actionHintChip.code,
                        { journalPath, lungRoomPath, devicesPath },
                        t,
                      )
                    : null;
                  return html`
                  <div class="kc-card-footer st-footer">
                    ${renderStatusContextChips({
                      variant: "status",
                      conflictChip,
                      limitedChip,
                      actionHintChip,
                      timers: activeTimers.map((timer) => ({
                        kind: timer.kind,
                        icon: timer.icon,
                        label: timer.label,
                        remainingLabel: timer.remainingLabel,
                        entityId: timer.entity,
                      })),
                      excludedCount: hasExcluded ? excludedCount : 0,
                      excludedNames,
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
                      onOpenPausedDevices: devicesPath
                        ? () => navigateToLovelacePath(devicesPath)
                        : undefined,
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
                              }
                              navigateToLovelacePath(hintTarget.path);
                            },
                          }
                        : undefined,
                      hintActions: {
                        busy: this._hintBusy,
                        onAction: (ev, code, permanent) =>
                          void this._onActionHintAction(ev, code, permanent),
                      },
                    })}
                    ${
                      showResume
                        ? html`
                          <div class="st-actions">
                            <button
                              type="button"
                              class="kc-btn-tonal st-resume-btn"
                              data-action="resume-autopilot"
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
              )()
            : nothing
        }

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
