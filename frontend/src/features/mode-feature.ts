/**
 * Native Home Assistant Tile Card Feature: Operating Mode & Safe Tending Actions
 * (`custom:kraut-control-mode-feature`).
 *
 * Provides a compact, accessible `role="toolbar"` inside standard Home Assistant
 * Tile Cards for switching `select.<growbox>_operating_mode` and triggering
 * `maintenance_pause` / `resume_autopilot` / `inspection_light`, while strictly
 * enforcing `P0` fire-shutdown, Advisor, and flowering dark-period lockouts.
 */

import { html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce, registerCustomCardFeature } from "../registry.ts";
import { detectLang, isGermanLang } from "../shared/format.ts";
import type { CustomCardFeatureContext, HassEntityState, HomeAssistant } from "../types.ts";
import {
  featureMeta,
  MODE_FEATURE_CONFIG_FORM,
  MODE_FEATURE_STUB_CONFIG,
  type ModeFeatureConfig,
} from "./meta.ts";
import {
  type GrowboxTileSnapshot,
  OPERATING_MODES,
  type OperatingMode,
  resolveGrowboxTileSnapshot,
  resolveTargetEntityId,
} from "./resolve.ts";
import { attachRovingToolbar, type RovingToolbarHandle } from "./roving_toolbar.ts";
import { TILE_FEATURE_STYLES } from "./styles.ts";

interface _ModeLabels {
  readonly toolbarLabel: string;
  readonly modesGroupLabel: string;
  readonly actionsGroupLabel: string;
  readonly fireAlert: string;
  readonly pauseLabel: string;
  readonly pauseAriaLabel: string;
  readonly resumeLabel: string;
  readonly resumeAriaLabel: string;
  readonly lightLabel: string;
  readonly lightAriaLabel: string;
  readonly blockedFireTitle: string;
  readonly blockedEmergencyTitle: string;
  readonly blockedDarkTitle: string;
  readonly blockedAdvisorTitle: string;
  readonly blockedStandbyTitle: string;
  readonly modeNames: Readonly<Record<OperatingMode, string>>;
  readonly modeSetAnnouncement: (modeLabel: string) => string;
  readonly pauseAnnouncement: string;
  readonly resumeAnnouncement: string;
  readonly lightAnnouncement: string;
  readonly serviceUnavailableError: string;
}

const _EN_LABELS: _ModeLabels = Object.freeze({
  toolbarLabel: "KrautControl operating mode and tending controls",
  modesGroupLabel: "Operating mode",
  actionsGroupLabel: "Tending actions",
  fireAlert: "Fire shutdown active — controls locked",
  pauseLabel: "Pause 30m",
  pauseAriaLabel: "Pause 30m (Maintenance)",
  resumeLabel: "Resume",
  resumeAriaLabel: "Resume Autopilot",
  lightLabel: "Light",
  lightAriaLabel: "Inspection light",
  blockedFireTitle: "Blocked during P0 emergency fire shutdown",
  blockedEmergencyTitle: "Blocked during P0 emergency lockout",
  blockedDarkTitle: "Blocked during flowering dark period",
  blockedAdvisorTitle: "Unavailable in read-only Advisor mode",
  blockedStandbyTitle: "Unavailable in Standby mode",
  modeNames: Object.freeze({
    autopilot: "Autopilot",
    manual: "Manual",
    advisor: "Advisor",
    standby: "Standby",
  }),
  modeSetAnnouncement: (modeLabel: string) => `Operating mode set to ${modeLabel}`,
  pauseAnnouncement: "Maintenance pause started",
  resumeAnnouncement: "Autopilot resumed",
  lightAnnouncement: "Inspection light turned on",
  serviceUnavailableError: "Home Assistant service call unavailable",
});

const _DE_LABELS: _ModeLabels = Object.freeze({
  toolbarLabel: "KrautControl Betriebsmodus und Pflege-Aktionen",
  modesGroupLabel: "Betriebsmodus",
  actionsGroupLabel: "Pflege-Aktionen",
  fireAlert: "Brand-Notabschaltung aktiv – Steuerung gesperrt",
  pauseLabel: "Pause 30 Min.",
  pauseAriaLabel: "Pause 30 Min. (Wartung)",
  resumeLabel: "Fortsetzen",
  resumeAriaLabel: "Autopilot fortsetzen",
  lightLabel: "Licht",
  lightAriaLabel: "Inspektionslicht",
  blockedFireTitle: "Gesperrt während P0 Brand-Notabschaltung",
  blockedEmergencyTitle: "Gesperrt während P0 Notfall-Sperre",
  blockedDarkTitle: "Gesperrt während Blüte-Dunkelphase",
  blockedAdvisorTitle: "Nicht verfügbar im reinen Berater-Modus",
  blockedStandbyTitle: "Im Standby-Modus nicht verfügbar",
  modeNames: Object.freeze({
    autopilot: "Autopilot",
    manual: "Manuell",
    advisor: "Berater",
    standby: "Standby",
  }),
  modeSetAnnouncement: (modeLabel: string) => `Betriebsmodus auf ${modeLabel} gesetzt`,
  pauseAnnouncement: "Wartungspause gestartet",
  resumeAnnouncement: "Autopilot fortgesetzt",
  lightAnnouncement: "Inspektionslicht eingeschaltet",
  serviceUnavailableError: "Home-Assistant-Dienstaufruf nicht verfügbar",
});

export class KrautControlModeFeature extends LitElement {
  static override properties = {
    hass: { attribute: false },
    context: { attribute: false },
    stateObj: { attribute: false },
    _config: { state: true },
    _busy: { state: true },
    _statusAnnouncement: { state: true },
  };

  static override styles = [TILE_FEATURE_STYLES];

  hass?: HomeAssistant | null;
  context?: CustomCardFeatureContext | null;
  stateObj?: HassEntityState | null;

  private _config: { readonly show_modes: boolean; readonly show_actions: boolean } = {
    show_modes: true,
    show_actions: true,
  };
  private _busy = false;
  private _statusAnnouncement = "";
  private _toolbarEl: HTMLElement | null = null;
  private _rovingHandle: RovingToolbarHandle | null = null;

  static getStubConfig(): Record<string, unknown> {
    return MODE_FEATURE_STUB_CONFIG();
  }

  static getConfigForm(): Record<string, unknown> {
    return MODE_FEATURE_CONFIG_FORM();
  }

  setConfig(config: ModeFeatureConfig | null | undefined): void {
    this._config = {
      show_modes: config?.show_modes !== false,
      show_actions: config?.show_actions !== false,
    };
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this._detachRovingToolbar();
  }

  protected override updated(_changed: PropertyValues): void {
    const toolbar = this.renderRoot.querySelector<HTMLElement>('[role="toolbar"]');
    if (toolbar !== this._toolbarEl) {
      this._detachRovingToolbar();
      this._toolbarEl = toolbar;
      if (toolbar) {
        this._rovingHandle = attachRovingToolbar(toolbar);
      }
    } else {
      this._rovingHandle?.sync();
    }
  }

  private _detachRovingToolbar(): void {
    this._rovingHandle?.destroy();
    this._rovingHandle = null;
    this._toolbarEl = null;
  }

  private _resolvedLang(): string {
    return detectLang(this.hass, undefined, undefined, { includeBrowser: true });
  }

  private _labels(lang: string): _ModeLabels {
    return isGermanLang(lang) ? _DE_LABELS : _EN_LABELS;
  }

  private _notifyFeedback(message: string): void {
    const clean = message.trim();
    if (!clean) return;
    this._statusAnnouncement = clean;
    this.dispatchEvent(
      new CustomEvent("hass-notification", {
        bubbles: true,
        composed: true,
        detail: { message: clean },
      }),
    );
  }

  private async _runAction(
    blockedReason: string | null,
    missingEntity: boolean,
    call: (callService: NonNullable<HomeAssistant["callService"]>) => Promise<unknown>,
    successAnnouncement: string,
  ): Promise<void> {
    if (this._busy) return;
    if (blockedReason !== null) {
      this._notifyFeedback(blockedReason);
      return;
    }
    if (missingEntity) return;
    const lang = this._resolvedLang();
    const labels = this._labels(lang);
    const callService = this.hass?.callService;
    if (typeof callService !== "function") {
      this._notifyFeedback(labels.serviceUnavailableError);
      return;
    }
    this._busy = true;
    try {
      await call(callService);
      this._statusAnnouncement = successAnnouncement;
    } catch (err) {
      this._notifyFeedback(extractHaErrorMessage(err, undefined, lang));
    } finally {
      this._busy = false;
    }
  }

  private _modeBlockedReason(snapshot: GrowboxTileSnapshot, labels: _ModeLabels): string | null {
    if (snapshot.isFireShutdown) return labels.blockedFireTitle;
    return null;
  }

  private _pauseOrResumeBlockedReason(
    snapshot: GrowboxTileSnapshot,
    isResume: boolean,
    labels: _ModeLabels,
  ): string | null {
    if (snapshot.isFireShutdown) return labels.blockedFireTitle;
    if (snapshot.isEmergencyLockout) return labels.blockedEmergencyTitle;
    if (!isResume && snapshot.isStandbyMode) return labels.blockedStandbyTitle;
    if (snapshot.isAdvisorMode) return labels.blockedAdvisorTitle;
    return null;
  }

  private _inspectionBlockedReason(
    snapshot: GrowboxTileSnapshot,
    labels: _ModeLabels,
  ): string | null {
    if (snapshot.isFireShutdown) return labels.blockedFireTitle;
    if (snapshot.isEmergencyLockout) return labels.blockedEmergencyTitle;
    if (snapshot.isAdvisorMode) return labels.blockedAdvisorTitle;
    if (snapshot.isFloweringDarkGuard) return labels.blockedDarkTitle;
    return null;
  }

  private _handleModeClick(
    mode: OperatingMode,
    snapshot: GrowboxTileSnapshot,
    labels: _ModeLabels,
  ): void {
    const entityId = snapshot.operatingModeEntityId;
    const blockedReason = this._modeBlockedReason(snapshot, labels);
    void this._runAction(
      blockedReason,
      !entityId,
      (callService) =>
        callService("select", "select_option", {
          entity_id: entityId,
          option: mode,
        }),
      labels.modeSetAnnouncement(labels.modeNames[mode]),
    );
  }

  private _handlePauseOrResumeClick(snapshot: GrowboxTileSnapshot, labels: _ModeLabels): void {
    const isResume = snapshot.hasResumableState && snapshot.resumeAutopilotEntityId !== null;
    const entityId = isResume
      ? snapshot.resumeAutopilotEntityId
      : snapshot.maintenancePauseEntityId;
    const blockedReason = this._pauseOrResumeBlockedReason(snapshot, isResume, labels);
    void this._runAction(
      blockedReason,
      !entityId,
      (callService) =>
        callService("button", "press", {
          entity_id: entityId,
        }),
      isResume ? labels.resumeAnnouncement : labels.pauseAnnouncement,
    );
  }

  private _handleInspectionLightClick(snapshot: GrowboxTileSnapshot, labels: _ModeLabels): void {
    const entityId = snapshot.inspectionLightEntityId;
    const blockedReason = this._inspectionBlockedReason(snapshot, labels);
    void this._runAction(
      blockedReason,
      !entityId,
      (callService) =>
        callService("button", "press", {
          entity_id: entityId,
        }),
      labels.lightAnnouncement,
    );
  }

  protected override render(): TemplateResult {
    const lang = this._resolvedLang();
    const labels = this._labels(lang);
    const targetEntityId = resolveTargetEntityId(this.context, this.stateObj);
    const snapshot = resolveGrowboxTileSnapshot(this.hass, targetEntityId);

    const showModes = this._config.show_modes && snapshot.operatingModeEntityId !== null;
    const isResume = snapshot.hasResumableState && snapshot.resumeAutopilotEntityId !== null;
    const hasPauseOrResume = isResume || snapshot.maintenancePauseEntityId !== null;
    const hasInspection = snapshot.hasInspectionLight && snapshot.inspectionLightEntityId !== null;
    const showActions = this._config.show_actions && (hasPauseOrResume || hasInspection);

    const modeBlockedReason = this._modeBlockedReason(snapshot, labels);
    const modesDisabled = modeBlockedReason !== null || this._busy;
    const pauseOrResumeBlockedReason = this._pauseOrResumeBlockedReason(snapshot, isResume, labels);
    const pauseDisabled = pauseOrResumeBlockedReason !== null || this._busy;
    const lightBlockedReason = this._inspectionBlockedReason(snapshot, labels);
    const lightDisabled = lightBlockedReason !== null || this._busy;

    return html`
      <div class="kcf-stack">
        ${
          snapshot.isFireShutdown
            ? html`
                <div class="kcf-fire-alert" role="alert">
                  <span class="kcf-fire-badge">P0</span>
                  <span class="kcf-fire-text">${labels.fireAlert}</span>
                </div>
              `
            : nothing
        }
        ${
          showModes || showActions
            ? html`
                <div
                  class="kcf-toolbar"
                  role="toolbar"
                  focusgroup="toolbar wrap"
                  aria-label=${labels.toolbarLabel}
                >
                  ${
                    showModes
                      ? html`
                          <div
                            class="kcf-group kcf-group--modes"
                            role="group"
                            aria-label=${labels.modesGroupLabel}
                          >
                            ${OPERATING_MODES.map((mode) => {
                              const pressed = snapshot.operatingMode === mode;
                              return html`
                                <button
                                  type="button"
                                  class="kcf-btn"
                                  data-mode=${mode}
                                  aria-pressed=${pressed ? "true" : "false"}
                                  aria-disabled=${modesDisabled ? "true" : nothing}
                                  title=${modeBlockedReason ?? nothing}
                                  @click=${() => this._handleModeClick(mode, snapshot, labels)}
                                >
                                  ${labels.modeNames[mode]}
                                </button>
                              `;
                            })}
                          </div>
                        `
                      : nothing
                  }
                  ${
                    showModes && showActions
                      ? html`<span class="kcf-sep" role="separator" aria-orientation="vertical"></span>`
                      : nothing
                  }
                  ${
                    showActions
                      ? html`
                          <div
                            class="kcf-group kcf-group--actions"
                            role="group"
                            aria-label=${labels.actionsGroupLabel}
                          >
                            ${
                              hasPauseOrResume
                                ? html`
                                    <button
                                      type="button"
                                      class="kcf-btn"
                                      data-action=${isResume ? "resume" : "pause"}
                                      aria-label=${
                                        isResume ? labels.resumeAriaLabel : labels.pauseAriaLabel
                                      }
                                      aria-disabled=${pauseDisabled ? "true" : nothing}
                                      title=${pauseOrResumeBlockedReason ?? nothing}
                                      @click=${() => this._handlePauseOrResumeClick(snapshot, labels)}
                                    >
                                      ${isResume ? labels.resumeLabel : labels.pauseLabel}
                                    </button>
                                  `
                                : nothing
                            }
                            ${
                              hasInspection
                                ? html`
                                    <button
                                      type="button"
                                      class="kcf-btn"
                                      data-action="inspection-light"
                                      aria-label=${labels.lightAriaLabel}
                                      aria-pressed=${
                                        snapshot.isInspectionLightActive ? "true" : nothing
                                      }
                                      aria-disabled=${lightDisabled ? "true" : nothing}
                                      title=${lightBlockedReason ?? nothing}
                                      @click=${() => this._handleInspectionLightClick(snapshot, labels)}
                                    >
                                      ${labels.lightLabel}
                                    </button>
                                  `
                                : nothing
                            }
                          </div>
                        `
                      : nothing
                  }
                </div>
              `
            : nothing
        }
        <span class="kc-sr-only" role="status" aria-live="polite">${this._statusAnnouncement}</span>
      </div>
    `;
  }
}

defineElementOnce("kraut-control-mode-feature", KrautControlModeFeature);
registerCustomCardFeature(featureMeta("kraut-control-mode-feature").feature);
