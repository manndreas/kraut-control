/**
 * Sleek Multi-Line Controller Status Card (`custom:kraut-control-status-card`).
 *
 * Replaces the single-line truncated HA tile in the Cockpit and Overview with:
 * - Multi-line wrapping `status_reason` (never cuts off German or English text)
 * - Colored left status accent bar + semantic MDI icon matching every ControllerStatus
 * - P0–P4 active priority badge with accessible `<kc-tooltip>` explanation
 * - Direct "Resume Autopilot" action button whenever a pause, manual hold,
 *   inspection light, or per-device exclusion is active
 * - Zero extra WebSocket traffic when `entity` is configured (pure reactive
 *   reads from `hass.states[entity]`)
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { KC_ALERT_STYLES, KC_TOKENS } from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type { HassEntityState, HomeAssistant, PhaseTipPayload } from "../types.ts";
import { dispatchMoreInfo, isGermanLang, resolveCardLang } from "./shared.ts";

export interface StatusCardConfig {
  type?: string;
  entity?: string;
  resume_entity?: string;
  growbox?: string;
  name?: string;
  language?: string;
}

export type StatusTone = "green" | "blue" | "amber" | "orange" | "red" | "cyan" | "grey";

export interface StatusPresentation {
  tone: StatusTone;
  icon: string;
}

interface StatusLocaleStrings {
  headingFallback: string;
  resumeBtn: string;
  resumedToast: string;
  resumeError: string;
  dismiss: string;
  waiting: string;
  unavailable: string;
  heldPrefix: string;
  pausedDevices: string;
  states: Record<string, string>;
  priorities: Record<string, string>;
}

const _STATUS_I18N: Readonly<Record<"en" | "de", StatusLocaleStrings>> = {
  en: {
    headingFallback: "Controller status",
    resumeBtn: "Resume Autopilot",
    resumedToast: "Autopilot resumed",
    resumeError: "Could not resume Autopilot:",
    dismiss: "Dismiss",
    waiting: "Waiting for KrautControl status…",
    unavailable: "Status unavailable",
    heldPrefix: "Manual hold:",
    pausedDevices: "{count} paused",
    states: {
      optimal: "Optimal",
      out_of_range: "Out of target",
      cooling_passive: "Cooling (passive exhaust)",
      cooling_active: "Cooling (active)",
      heating: "Heating",
      humidifying: "Humidifying",
      dehumidifying: "Dehumidifying",
      pre_dark_purge: "Pre-Dark Purge",
      paused_door_open: "Paused (door open)",
      paused_window_open: "Paused (room window open)",
      paused_maintenance: "Maintenance pause",
      inspection_light: "Inspection light active",
      manual_override: "Manual override hold",
      advisor_observing: "Advisor observing",
      standby: "Standby",
      fault_empty_tank: "Check appliance water tank",
      emergency_thermal_cutoff: "Emergency thermal light cutoff",
      emergency_leak_lockout: "Emergency water-leak lockout",
      unknown: "Unknown",
      unavailable: "Unavailable",
    },
    priorities: {
      P0: "P0 Safety: Emergency cutoffs (over-temperature, water leak, flowering dark guard) — highest priority.",
      P1: "P1 Mold Guard: Botrytis dew-point & high-RH ceiling protection.",
      P2: "P2 Climate: Active temperature, humidity, and Leaf-VPD regulation.",
      P3: "P3 Optimization: Passive exhaust, baseline airflow, and CO2 enrichment.",
      P4: "P4 Convenience: Quiet hours and comfort limits.",
    },
  },
  de: {
    headingFallback: "Regler-Status",
    resumeBtn: "Autopilot fortsetzen",
    resumedToast: "Autopilot fortgesetzt",
    resumeError: "Autopilot konnte nicht fortgesetzt werden:",
    dismiss: "Schließen",
    waiting: "Warte auf KrautControl-Status…",
    unavailable: "Status nicht verfügbar",
    heldPrefix: "Manuelle Haltezeit:",
    pausedDevices: "{count} pausiert",
    states: {
      optimal: "Optimal",
      out_of_range: "Außerhalb Zielband",
      cooling_passive: "Kühlung (Passive Abluft)",
      cooling_active: "Kühlung (Aktiv)",
      heating: "Heizen",
      humidifying: "Befeuchten",
      dehumidifying: "Entfeuchten",
      pre_dark_purge: "Pre-Dark Purge",
      paused_door_open: "Pausiert (Zelttür offen)",
      paused_window_open: "Pausiert (Raumfenster offen)",
      paused_maintenance: "Wartungspause",
      inspection_light: "Inspektionslicht aktiv",
      manual_override: "Manuelle Übersteuerung",
      advisor_observing: "Advisor beobachtet",
      standby: "Standby",
      fault_empty_tank: "Wassertank prüfen",
      emergency_thermal_cutoff: "Thermische Licht-Notabschaltung",
      emergency_leak_lockout: "Not-Aus Wasserleck",
      unknown: "Unbekannt",
      unavailable: "Nicht verfügbar",
    },
    priorities: {
      P0: "P0 Sicherheit: Notabschaltungen (Übertemperatur, Wasserleck, Blüte-Nachtschutz) — höchste Priorität.",
      P1: "P1 Schimmelschutz: Schutz vor Kondensation, Taupunkt-Unterschreitung und Schimmel-Feuchtegrenze.",
      P2: "P2 Klima: Aktive Temperatur-, Luftfeuchte- und Blatt-VPD-Regelung.",
      P3: "P3 Optimierung: Passive Abluft, Grundumluft und CO2-Anreicherung.",
      P4: "P4 Komfort: Nachtruhe und Komfort-Begrenzungen.",
    },
  },
};

const _RESUMABLE_STATES = new Set([
  "paused_maintenance",
  "paused_door_open",
  "paused_window_open",
  "manual_override",
  "inspection_light",
]);

/** Map every `ControllerStatus` state value to its semantic accent tone and MDI icon. */
export function resolveStatusPresentation(state: string | null | undefined): StatusPresentation {
  switch (state) {
    case "optimal":
      return { tone: "green", icon: "mdi:check-circle-outline" };
    case "cooling_passive":
      return { tone: "blue", icon: "mdi:fan" };
    case "cooling_active":
      return { tone: "blue", icon: "mdi:snowflake" };
    case "heating":
      return { tone: "blue", icon: "mdi:fire" };
    case "humidifying":
      return { tone: "blue", icon: "mdi:water-plus" };
    case "dehumidifying":
      return { tone: "blue", icon: "mdi:water-minus" };
    case "pre_dark_purge":
      return { tone: "blue", icon: "mdi:weather-sunset-down" };
    case "out_of_range":
      return { tone: "amber", icon: "mdi:alert-outline" };
    case "paused_door_open":
      return { tone: "amber", icon: "mdi:door-open" };
    case "paused_window_open":
      return { tone: "amber", icon: "mdi:window-open-variant" };
    case "paused_maintenance":
      return { tone: "amber", icon: "mdi:pause-circle-outline" };
    case "inspection_light":
      return { tone: "amber", icon: "mdi:flashlight" };
    case "manual_override":
      return { tone: "orange", icon: "mdi:hand-back-left-outline" };
    case "emergency_leak_lockout":
      return { tone: "red", icon: "mdi:water-alert" };
    case "emergency_thermal_cutoff":
      return { tone: "red", icon: "mdi:thermometer-alert" };
    case "fault_empty_tank":
      return { tone: "red", icon: "mdi:cup-off-outline" };
    case "advisor_observing":
      return { tone: "cyan", icon: "mdi:eye-outline" };
    // standby, unknown, unavailable, and any future fallback status
    default:
      return { tone: "grey", icon: "mdi:power-standby" };
  }
}

/** Normalize raw `active_priority` attribute (e.g. `P2_CLIMATE` or `P2`) to `P0`..`P4`. */
export function formatPriorityBadge(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const match = /^P([0-4])/i.exec(raw.trim());
  return match ? `P${match[1]}` : null;
}

/** Return true when the status card should offer a direct "Resume Autopilot" action. */
export function shouldShowResumeAction(
  stateObj: HassEntityState | undefined,
  resumeEntity: string | null | undefined,
): boolean {
  if (!resumeEntity || !stateObj) return false;
  if (_RESUMABLE_STATES.has(stateObj.state)) return true;
  const attrs = stateObj.attributes ?? {};
  if (
    attrs.maintenance_pause_active === true ||
    attrs.inspection_light_active === true ||
    attrs.manual_override_active === true
  ) {
    return true;
  }
  const excludedCount = Number(attrs.excluded_actuators_count ?? 0);
  return Number.isFinite(excludedCount) && excludedCount > 0;
}

function _langKey(raw: string | null | undefined): "en" | "de" {
  return isGermanLang(raw) ? "de" : "en";
}

export class KrautControlStatusCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_ALERT_STYLES,
    css`
      ha-card {
        position: relative;
        overflow: visible;
        padding: 12px 14px 12px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
        border-left: 4px solid var(--kc-status-accent, var(--kc-divider));
      }

      ha-card.tone-green {
        --kc-status-accent: var(--success-color, #4caf50);
      }
      ha-card.tone-blue {
        --kc-status-accent: var(--info-color, #2196f3);
      }
      ha-card.tone-amber {
        --kc-status-accent: var(--warning-color, #ff9800);
      }
      ha-card.tone-orange {
        --kc-status-accent: #fb8c00;
      }
      ha-card.tone-red {
        --kc-status-accent: var(--error-color, #e53935);
      }
      ha-card.tone-cyan {
        --kc-status-accent: #00acc1;
      }
      ha-card.tone-grey {
        --kc-status-accent: var(--disabled-text-color, #9e9e9e);
      }

      .st-main {
        display: flex;
        align-items: flex-start;
        gap: 12px;
      }

      .st-icon-wrap {
        flex: 0 0 38px;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--kc-status-accent);
        background: color-mix(in srgb, var(--kc-status-accent) 14%, transparent);
        --mdc-icon-size: 22px;
        cursor: pointer;
        border: none;
        padding: 0;
      }

      .st-content {
        flex: 1 1 auto;
        min-width: 0;
      }

      .st-body {
        flex: 1 1 auto;
        min-width: 0;
        cursor: pointer;
        border-radius: var(--kc-radius-s, 6px);
      }

      .st-top-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }

      .st-state-title {
        font-size: var(--kc-font-l, 1rem);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
        color: var(--primary-text-color);
        word-break: break-word;
      }

      .st-meta-badges {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }

      .st-prio {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 700;
        line-height: 1.25;
        letter-spacing: 0.02em;
      }
      .st-prio.prio-p0 {
        background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
        color: var(--error-color, #e53935);
      }
      .st-prio.prio-p1 {
        background: color-mix(in srgb, #f4511e 18%, transparent);
        color: #f4511e;
      }
      .st-prio.prio-p2 {
        background: color-mix(in srgb, var(--warning-color, #ff9800) 18%, transparent);
        color: color-mix(in srgb, var(--warning-color, #e65100) 75%, var(--primary-text-color));
      }
      .st-prio.prio-p3 {
        background: color-mix(in srgb, #26a69a 18%, transparent);
        color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
      }
      .st-prio.prio-p4 {
        background: color-mix(in srgb, #5c6bc0 18%, transparent);
        color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
      }

      .st-paused-chip {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: color-mix(in srgb, var(--warning-color, #ff9800) 16%, transparent);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
        color: var(--primary-text-color);
      }

      .st-reason {
        margin-top: 3px;
        font-size: var(--kc-font-m, 0.875rem);
        line-height: var(--kc-lh-normal);
        color: var(--secondary-text-color);
        white-space: normal;
        overflow-wrap: anywhere;
        cursor: pointer;
      }

      .st-actions {
        margin-top: 10px;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .st-resume-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 36px;
        padding: 6px 14px;
        border-radius: var(--kc-radius-pill);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 60%, transparent);
        background: color-mix(in srgb, var(--warning-color, #ff9800) 16%, transparent);
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-s);
        font-weight: 600;
        cursor: pointer;
        --mdc-icon-size: 18px;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }

      .st-resume-btn:hover:not(:disabled) {
        background: color-mix(in srgb, var(--warning-color, #ff9800) 26%, transparent);
        border-color: var(--warning-color, #ff9800);
      }

      .st-resume-btn:disabled {
        opacity: 0.55;
        cursor: wait;
      }

      .st-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _resolvedEntity: { state: true },
    _busy: { state: true },
    _error: { state: true },
    _stateSig: { state: true },
  };

  static getStubConfig(): StatusCardConfig {
    return {
      type: "custom:kraut-control-status-card",
    };
  }

  private _hass: HomeAssistant | null = null;
  private _hydrating = false;
  private _hydrateSeq = 0;
  private _hydrateAttemptedKey = "";
  private _hydrateRetryAfterMs = 0;

  declare private _config: StatusCardConfig;
  declare private _resolvedEntity: string | null;
  declare private _busy: boolean;
  declare private _error: string | null;
  declare private _stateSig: string;

  constructor() {
    super();
    this._config = {};
    this._resolvedEntity = null;
    this._busy = false;
    this._error = null;
    this._stateSig = "";
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._hydrateSeq += 1;
    this._hydrating = false;
  }

  setConfig(config: StatusCardConfig): void {
    this._config = config || {};
    this._resolvedEntity = this._config.entity || null;
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._hydrateAttemptedKey = "";
    this._hydrateRetryAfterMs = 0;
    this._error = null;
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
    return 2;
  }

  getGridOptions(): { columns: string; rows: string } {
    return { columns: "full", rows: "auto" };
  }

  private _resolvedLang(): string {
    return resolveCardLang(this._hass, this._config.language);
  }

  private _entityId(): string | null {
    return this._config.entity || this._resolvedEntity || null;
  }

  private _syncStateSignature(): void {
    const lang = this._resolvedLang();
    const eid = this._entityId();
    const st = eid && this._hass?.states ? this._hass.states[eid] : undefined;
    const attrs = st?.attributes ?? {};
    const sig = [
      lang,
      eid || "",
      st?.state ?? "",
      String(attrs.status_reason ?? ""),
      String(attrs.active_priority ?? ""),
      String(attrs.advisor_recommendation ?? ""),
      String(attrs.excluded_actuators_count ?? ""),
      Array.isArray(attrs.excluded_actuator_names) ? attrs.excluded_actuator_names.join(",") : "",
      String(attrs.maintenance_pause_active ?? ""),
      String(attrs.inspection_light_active ?? ""),
      String(attrs.manual_override_active ?? ""),
      Array.isArray(attrs.manual_override_names) ? attrs.manual_override_names.join(",") : "",
    ].join("|");
    if (sig !== this._stateSig) {
      this._stateSig = sig;
    }
  }

  private async _hydrateEntity(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function" || this._hydrating) {
      return;
    }
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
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
        this._hydrateRetryAfterMs = 0;
        this._syncStateSignature();
      } else {
        this._hydrateRetryAfterMs = Date.now() + 15000;
      }
    } catch {
      if (seq !== this._hydrateSeq) return;
      this._hydrateRetryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._hydrateSeq) {
        this._hydrating = false;
      }
    }
  }

  private _openMoreInfo(): void {
    const eid = this._entityId();
    if (!eid) return;
    dispatchMoreInfo(this, eid);
  }

  private _onBodyKeyDown(ev: KeyboardEvent): void {
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      this._openMoreInfo();
    }
  }

  private async _onResumeClick(ev: Event): Promise<void> {
    ev.stopPropagation();
    const resumeEid = this._config.resume_entity;
    if (!this._hass || !resumeEid || this._busy) return;
    const t = _STATUS_I18N[_langKey(this._resolvedLang())];
    this._busy = true;
    this._error = null;
    try {
      if (typeof this._hass.callService === "function") {
        await this._hass.callService("button", "press", {
          entity_id: resumeEid,
        });
      } else if (typeof this._hass.callWS === "function") {
        await this._hass.callWS({
          type: "call_service",
          domain: "button",
          service: "press",
          service_data: { entity_id: resumeEid },
        });
      }
      showToast(t.resumedToast, { host: this, kind: "success" });
    } catch (err) {
      this._error = `${t.resumeError} ${extractHaErrorMessage(err)}`;
    } finally {
      this._busy = false;
    }
  }

  private _formatStateTitle(stateObj: HassEntityState, t: StatusLocaleStrings): string {
    if (typeof this._hass?.formatEntityState === "function") {
      try {
        const formatted = this._hass.formatEntityState(stateObj);
        if (formatted && formatted !== stateObj.state) {
          return formatted;
        }
      } catch {
        // Fall through to local bilingual map
      }
    }
    return t.states[stateObj.state] || stateObj.state;
  }

  private _buildSubtitle(stateObj: HassEntityState, t: StatusLocaleStrings): string {
    const attrs = stateObj.attributes ?? {};
    const state = stateObj.state;

    if (state === "advisor_observing") {
      const rec = String(attrs.advisor_recommendation ?? "").trim();
      if (rec) return rec;
    }

    const overrideNames = Array.isArray(attrs.manual_override_names)
      ? attrs.manual_override_names.map((v) => String(v)).filter(Boolean)
      : [];
    if (state === "manual_override" && overrideNames.length > 0) {
      return `${t.heldPrefix} ${overrideNames.join(", ")}`;
    }

    const reason = String(attrs.status_reason ?? "").trim();
    if (reason) return reason;

    if (state === "unavailable" || state === "unknown") {
      return t.unavailable;
    }
    return "";
  }

  protected override render(): TemplateResult {
    const t = _STATUS_I18N[_langKey(this._resolvedLang())];
    const eid = this._entityId();
    const stateObj = eid && this._hass?.states ? this._hass.states[eid] : undefined;

    if (!stateObj) {
      return html`
        <ha-card class="tone-grey">
          <div class="st-hint">${t.waiting}</div>
        </ha-card>
      `;
    }

    const attrs = stateObj.attributes ?? {};
    const pres = resolveStatusPresentation(stateObj.state);
    const titleText = this._formatStateTitle(stateObj, t);
    const subtitle = this._buildSubtitle(stateObj, t);
    const prio = formatPriorityBadge(attrs.active_priority);
    const prioTip = prio ? t.priorities[prio] || "" : "";
    const excludedCount = Number(attrs.excluded_actuators_count ?? 0);
    const excludedNames = Array.isArray(attrs.excluded_actuator_names)
      ? attrs.excluded_actuator_names.map((v) => String(v)).filter(Boolean)
      : [];
    const showResume = shouldShowResumeAction(stateObj, this._config.resume_entity);

    return html`
      <ha-card class="tone-${pres.tone}">
        <div class="st-main">
          <button
            type="button"
            class="st-icon-wrap"
            aria-label=${this._config.name || t.headingFallback}
            @click=${this._openMoreInfo}
          >
            <ha-icon icon=${pres.icon}></ha-icon>
          </button>

          <div class="st-content">
            <div class="st-top-row">
              <div
                class="st-body"
                role="button"
                tabindex="0"
                @click=${this._openMoreInfo}
                @keydown=${this._onBodyKeyDown}
              >
                <span class="st-state-title">${titleText}</span>
              </div>
              <span class="st-meta-badges">
                ${
                  Number.isFinite(excludedCount) && excludedCount > 0
                    ? html`
                      <span
                        class="st-paused-chip"
                        title=${excludedNames.join(", ")}
                      >
                        ${t.pausedDevices.replace("{count}", String(excludedCount))}
                      </span>
                    `
                    : nothing
                }
                ${
                  prio
                    ? html`
                      <span class="st-prio prio-${prio.toLowerCase()}">
                        ${prio}
                        ${
                          prioTip
                            ? html`<kc-tooltip
                              label=${prio}
                              text=${prioTip}
                            ></kc-tooltip>`
                            : nothing
                        }
                      </span>
                    `
                    : nothing
                }
              </span>
            </div>

            ${
              subtitle
                ? html`<div class="st-reason" @click=${this._openMoreInfo}>${subtitle}</div>`
                : nothing
            }
          </div>
        </div>

        ${
          showResume
            ? html`
              <div class="st-actions">
                <button
                  type="button"
                  class="st-resume-btn"
                  data-action="resume-autopilot"
                  ?disabled=${this._busy}
                  @click=${this._onResumeClick}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                  ${t.resumeBtn}
                </button>
              </div>
            `
            : nothing
        }

        ${
          this._error
            ? html`
              <div class="kc-alert is-error" role="alert">
                <span>${this._error}</span>
                <button
                  type="button"
                  class="kc-alert-dismiss"
                  aria-label=${t.dismiss}
                  @click=${() => {
                    this._error = null;
                  }}
                >
                  ✕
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

registerCustomCard({
  type: "kraut-control-status-card",
  name: "KrautControl Controller Status",
  description:
    "Multi-line growbox controller status card with semantic accent bar, P0–P4 priority context, and direct Resume Autopilot action.",
  preview: true,
});
