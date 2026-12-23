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

import "../../components/priority_badge.ts";
import { KC_STATUS_CHIPS_STYLES, renderStatusContextChips } from "../../components/status_chips.ts";
import "../../components/tooltip.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { STATUS_CARD_I18N } from "../../generated/i18n/status_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_STATUS_TONE_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type { HassEntityState, HomeAssistant, PhaseTipPayload } from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import {
  callHaService,
  dispatchMoreInfo,
  navigateToLovelacePath,
  normalizeCardLocale,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveCardLang,
} from "../shared.ts";
import {
  collectActiveAlerts,
  collectActiveTimers,
  formatPriorityBadge,
  isRedundantSubtitle,
  type ResolvedActionHintChip,
  type ResolvedClimateConflict,
  type ResolvedLimitedSettingsChip,
  type ResolvedStatusAlert,
  resolveActionHintChip,
  resolveAlertTooltip,
  resolveClimateConflictChip,
  resolveEffectiveCardTone,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  type StatusAlertConfig,
  type StatusLocaleStrings,
  type StatusPresentation,
  type StatusTimerConfig,
  type StatusTone,
  shouldShowResumeAction,
  splitTrailingWordForWrap,
} from "./helpers.ts";
import { STATUS_CARD_STYLES } from "./styles.ts";

export {
  formatPriorityBadge,
  type ResolvedActionHintChip,
  type ResolvedClimateConflict,
  type ResolvedLimitedSettingsChip,
  resolveActionHintChip,
  resolveClimateConflictChip,
  resolveLimitedSettingsChip,
  resolveStatusPresentation,
  type StatusAlertConfig,
  type StatusPresentation,
  type StatusTone,
  shouldShowResumeAction,
};

export interface StatusCardConfig {
  type?: string;
  entity?: string;
  resume_entity?: string;
  growbox?: string;
  name?: string;
  context_subtitle?: string;
  language?: string;
  alerts?: StatusAlertConfig[];
  maintenance_pause_ends_entity?: string;
  manual_hold_ends_entity?: string;
  field_guide_path?: string | null;
}

const _TIMER_TICK_MS = 30_000;

export class KrautControlStatusCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_STATUS_TONE_STYLES,
    KC_ALERT_STYLES,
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
  private _lastHasActiveTimers = false;
  private readonly _countdown = new IntervalController(this);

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
    this._stopCountdownTimer();
  }

  protected override updated(): void {
    this._ensureCountdownTimer(this._lastHasActiveTimers);
  }

  setConfig(config: StatusCardConfig): void {
    this._config = config || {};
    this._resolvedEntity = this._config.entity || null;
    this._hydratedResumeEntity = null;
    this._hydratedMaintEndsEntity = null;
    this._hydratedHoldEndsEntity = null;
    this._hydratedAlerts = undefined;
    this._hydratedFieldGuidePath = undefined;
    this._hydrateSeq += 1;
    this._actionSeq += 1;
    this._hydrating = false;
    this._busy = false;
    this._hintBusy = false;
    this._hydrateError = null;
    this._notFound = false;
    this._hydrateAttemptedKey = "";
    this._hydrateRetryAfterMs = 0;
    this._error = null;
    this._nowMs = Date.now();
    this._syncStateSignature();
    if (!this._resolvedEntity && this._hass) {
      void this._hydrateEntity();
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    this._syncStateSignature();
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

  getCardSize(): number {
    const baseSize = cardMeta("kraut-control-status-card").cardSize;
    const eid = this._entityId();
    const states = this._hass?.states;
    const stateObj = eid && states ? states[eid] : undefined;
    if (!stateObj) return baseSize;
    const t = resolveCardLabels(STATUS_CARD_I18N, this._resolvedLang());
    const alerts = collectActiveAlerts(this._alertsConfig(), states, t);
    const attrs = stateObj.attributes ?? {};
    const excludedCount = Number(attrs.excluded_actuators_count ?? 0);
    const hasFooter =
      collectActiveTimers(this._timerConfig(), stateObj, states, this._nowMs, t).length > 0 ||
      (Number.isFinite(excludedCount) && excludedCount > 0) ||
      resolveClimateConflictChip(
        attrs.climate_conflict,
        t,
        attrs.climate_conflict_label,
        attrs.climate_conflict_detail,
      ) !== null ||
      resolveLimitedSettingsChip(attrs.limited_actuators, t) !== null ||
      resolveActionHintChip(attrs.action_hints, t) !== null ||
      shouldShowResumeAction(stateObj, this._resumeEntityId());
    return Math.min(6, baseSize + alerts.length + (hasFooter ? 1 : 0));
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-status-card").gridOptions };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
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
    if (active && !this._countdown.running) {
      const tick = (): void => {
        this._nowMs = Date.now();
      };
      this._countdown.ensure(tick, _TIMER_TICK_MS, {
        pauseWhenHidden: true,
        onVisible: tick,
      });
    } else if (!active && this._countdown.running) {
      this._stopCountdownTimer();
    }
  }

  private _stopCountdownTimer(): void {
    this._countdown.stop();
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
        this._hydrateRetryAfterMs = 0;
        this._notFound = false;
        this._syncStateSignature();
      } else {
        this._notFound = true;
        this._hydrateRetryAfterMs = Date.now() + 15000;
      }
    } catch (err) {
      if (seq !== this._hydrateSeq) return;
      this._hydrateError = extractHaErrorMessage(err);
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
    if ("field_guide_path" in this._config) {
      const raw = this._config.field_guide_path;
      return typeof raw === "string" && raw.trim() ? raw.trim() : null;
    }
    return this._hydratedFieldGuidePath;
  }

  private _openMoreInfo(entityId?: string | null): void {
    const eid = entityId ?? this._entityId();
    if (!eid) return;
    dispatchMoreInfo(this, eid);
  }

  private _onAlertClick(alert: ResolvedStatusAlert): void {
    if (alert.navigationPath) {
      navigateToLovelacePath(alert.navigationPath);
      return;
    }
    dispatchMoreInfo(this, alert.entity);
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
      this._error = `${t.resume_error} ${extractHaErrorMessage(err)}`;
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
      this._error = `${t.action_hint_error} ${extractHaErrorMessage(err)}`;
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
    const state = stateObj.state;
    const contextSub = (this._config.context_subtitle ?? "").trim();

    let primary = "";
    if (state === "advisor_observing") {
      primary = String(attrs.advisor_recommendation ?? "").trim();
    }
    if (!primary && state === "manual_override") {
      const overrideNames = Array.isArray(attrs.manual_override_names)
        ? attrs.manual_override_names.map((v) => String(v)).filter(Boolean)
        : [];
      if (overrideNames.length > 0) {
        primary = `${t.held_prefix} ${overrideNames.join(", ")}`;
      }
    }
    if (!primary) {
      const rawReason = String(attrs.status_reason ?? "").trim();
      primary = rawReason && !isRedundantSubtitle(titleText, rawReason) ? rawReason : "";
    }
    if (!primary && (state === "unavailable" || state === "unknown")) {
      primary = t.unavailable_detail;
    }

    if (primary && contextSub) return `${primary} · ${contextSub}`;
    return primary || contextSub;
  }

  private _renderAlerts(
    alerts: readonly ResolvedStatusAlert[],
    t: StatusLocaleStrings,
  ): TemplateResult | typeof nothing {
    if (alerts.length === 0) return nothing;
    return html`
      <div
        class="kc-alert-stack st-alerts-stack"
        role="status"
        aria-live="polite"
        aria-label=${t.alerts_region_label}
      >
        ${alerts.map(
          (alert) => html`
            <button
              type="button"
              class="kc-alert-row st-alert-item sev-${alert.severity}"
              data-alert-entity=${alert.entity}
              title=${resolveAlertTooltip(alert, t)}
              @click=${() => this._onAlertClick(alert)}
            >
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
              <ha-icon
                class="kc-alert-row-affordance st-alert-affordance"
                icon=${alert.navigationPath ? "mdi:arrow-right" : "mdi:open-in-new"}
                aria-hidden="true"
              ></ha-icon>
            </button>
          `,
        )}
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
    const pres = resolveStatusPresentation(stateObj.state);
    const activeAlerts = collectActiveAlerts(this._alertsConfig(), states, t);
    const effectiveTone = resolveEffectiveCardTone(pres.tone, activeAlerts);
    const titleText = this._formatStateTitle(stateObj, t);
    const { prefix: titlePrefix, tail: titleTail } = splitTrailingWordForWrap(titleText);
    const subtitle = this._buildSubtitle(stateObj, titleText, t);
    const prio = formatPriorityBadge(attrs.active_priority);
    const excludedCount = Number(attrs.excluded_actuators_count ?? 0);
    const hasExcluded = Number.isFinite(excludedCount) && excludedCount > 0;
    const excludedNames = Array.isArray(attrs.excluded_actuator_names)
      ? attrs.excluded_actuator_names.map((v) => String(v)).filter(Boolean)
      : [];
    const activeTimers = collectActiveTimers(this._timerConfig(), stateObj, states, this._nowMs, t);
    this._lastHasActiveTimers = activeTimers.length > 0;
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
    const resumeUnavailable = Boolean(resumeEid && states?.[resumeEid]?.state === "unavailable");
    const hasChips =
      activeTimers.length > 0 ||
      hasExcluded ||
      conflictChip !== null ||
      limitedChip !== null ||
      actionHintChip !== null;
    const showFooter = hasChips || showResume;
    const primaryLabel = `${this._config.name || t.heading_fallback}: ${titleText}`;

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
                  ></kc-priority-badge>
                </span>
              `
              : nothing
          }
        </div>

        ${
          showFooter
            ? html`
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
            `
            : nothing
        }

        ${
          this._error
            ? html`
              <div class="kc-alert is-error" role="alert">
                <span class="kc-alert-body">
                  <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                  <span>${this._error}</span>
                </span>
                <button
                  type="button"
                  class="kc-alert-dismiss"
                  aria-label=${t.dismiss}
                  @click=${() => {
                    this._error = null;
                  }}
                >
                  <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                </button>
              </div>
            `
            : nothing
        }
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-status-card", KrautControlStatusCard);

registerCustomCard(cardMeta("kraut-control-status-card").card);
