/**
 * Reusable Guided Hygrometer Salt-Test Assistant (`<kc-salt-test-assistant>`).
 *
 * Shared by Settings Hub (Sensors & Placement inline panel) and
 * Field Guide → Calculators → Calibration tab. Implements temperature-compensated
 * Greenspan (1977) NaCl / MgCl₂ equilibrium RH, raw-value live sensor selection,
 * optional 2nd-point linearity verification, and admin 1-click WS apply.
 */

import { css, html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit";
import { live as liveValue } from "lit/directives/live.js";

import { extractHaErrorMessage } from "../errors.ts";
import { defineElementOnce } from "../registry.ts";
import { formatDecimal, formatPercent, isGermanLang } from "../shared/format.ts";
import {
  CUSTOM_REF_MAX_RH_PCT,
  CUSTOM_REF_MIN_RH_PCT,
  DEFAULT_SALT_AMBIENT_TEMP_C,
  evaluateLinearityCheck,
  evaluateSaltTestPoint,
  formatSignedOffset,
  parseLocaleNumber,
  resolveSaltTestLabels,
  SALT_TEMP_MAX_C,
  SALT_TEMP_MIN_C,
  type SaltReferenceStandard,
  type SaltTestLabels,
} from "../shared/salt_test.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CHIP_STYLES,
  KC_INPUT_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  CalibrationSensorInfo,
  HomeAssistant,
  SensorCalibrationUpdatePayload,
} from "../types.ts";

let _instanceCounter = 0;

function _interpolate(template: string, params: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-z0-9_]+)\}/gi, (match, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : match,
  );
}

const SALT_TEST_ASSISTANT_STYLES = css`
  :host {
    display: block;
    min-width: 0;
  }

  .kc-salt-wrap {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .kc-salt-head {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .kc-salt-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: 1.3;
    color: var(--primary-text-color);
    --mdc-icon-size: 18px;
  }

  .kc-salt-title ha-icon {
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .kc-salt-intro {
    margin: 0;
    font-size: var(--kc-font-s);
    line-height: 1.45;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  /* Native accessible <details> disclosures (steps & 2nd linearity point) */
  .kc-salt-details {
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    min-width: 0;
  }

  .kc-salt-summary {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 40px;
    padding: 8px 12px;
    border-radius: var(--kc-radius-m);
    cursor: pointer;
    list-style: none;
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    transition: background-color var(--kc-dur-fast, 120ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-salt-summary::-webkit-details-marker {
    display: none;
  }

  .kc-salt-summary:hover {
    background: var(--kc-state-hover);
  }

  .kc-salt-summary:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: -2px;
  }

  .kc-salt-summary-left {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    --mdc-icon-size: 17px;
  }

  .kc-salt-summary-left ha-icon {
    color: var(--kc-primary-accent);
    flex-shrink: 0;
  }

  .kc-salt-chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
    transition: transform var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .kc-salt-details[open] > .kc-salt-summary .kc-salt-chevron {
    transform: rotate(90deg);
  }

  .kc-salt-details-body {
    padding: 2px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .kc-salt-steps {
    margin: 0;
    padding-inline-start: 20px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--kc-font-s);
    line-height: 1.45;
    color: var(--primary-text-color);
  }

  /* Responsive form grid */
  .kc-salt-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 12px;
    min-width: 0;
  }

  .kc-salt-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .kc-salt-field.is-full {
    grid-column: 1 / -1;
  }

  .kc-salt-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    line-height: 1.3;
    color: var(--kc-subtle-muted);
  }

  .kc-salt-input-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .kc-salt-control {
    width: 100%;
    min-width: 0;
    min-height: 36px;
    height: 36px;
    box-sizing: border-box;
    font-variant-numeric: tabular-nums;
  }

  .kc-salt-control[aria-invalid="true"] {
    border-color: var(--kc-error-accent);
  }

  .kc-salt-unit {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .kc-salt-live-btn {
    min-height: 36px;
    padding-inline: 10px;
    flex-shrink: 0;
    white-space: nowrap;
  }

  .kc-salt-sensor-note {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
  }

  /* Result tiles */
  .kc-salt-results {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    min-width: 0;
  }

  .kc-salt-tile {
    box-sizing: border-box;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .kc-salt-tile.is-primary {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-salt-tile.is-error {
    background: var(--kc-tint-error);
    box-shadow: inset 0 0 0 1.5px var(--kc-error-accent);
  }

  .kc-salt-tile-label {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: 1.3;
    overflow-wrap: anywhere;
  }

  .kc-salt-tile-val {
    font-size: var(--kc-font-l);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    line-height: 1.25;
  }

  .kc-salt-status-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .kc-salt-pill {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    padding: 6px 10px;
    border-radius: var(--kc-radius-m);
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.38;
    color: var(--primary-text-color);
    max-width: 100%;
    overflow-wrap: anywhere;
    --mdc-icon-size: 15px;
  }

  .kc-salt-pill ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-salt-pill.is-ok {
    background: var(--kc-tint-ok);
  }

  .kc-salt-pill.is-ok ha-icon {
    color: var(--kc-ok-accent);
  }

  .kc-salt-pill.is-warn {
    background: var(--kc-tint-warn);
  }

  .kc-salt-pill.is-warn ha-icon {
    color: var(--kc-warn-accent);
  }

  .kc-salt-pill.is-error {
    background: var(--kc-tint-error);
  }

  .kc-salt-pill.is-error ha-icon {
    color: var(--kc-error-accent);
  }

  .kc-salt-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    min-width: 0;
  }

  .kc-salt-apply-btn {
    min-height: 36px;
  }

  .kc-salt-admin-hint {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: 1.4;
  }

  .kc-salt-tip {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 15px;
  }

  .kc-salt-tip ha-icon {
    color: var(--kc-info-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  .kc-salt-alert {
    margin-top: 0;
  }

  @container (max-width: 560px) {
    .kc-salt-grid {
      grid-template-columns: minmax(0, 1fr);
    }

    .kc-salt-results {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-salt-summary,
    .kc-salt-chevron {
      transition: none;
    }
  }

  @media (forced-colors: active) {
    .kc-salt-details,
    .kc-salt-tile,
    .kc-salt-pill {
      border: 1px solid CanvasText;
    }

    .kc-salt-tile.is-primary {
      border: 2px solid Highlight;
    }
  }
`;

export class KrautSaltTestAssistant extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_BUTTON_STYLES,
    KC_INPUT_STYLES,
    KC_SELECT_STYLES,
    KC_CHIP_STYLES,
    KC_ALERT_STYLES,
    SALT_TEST_ASSISTANT_STYLES,
  ];

  static override properties = {
    hass: { attribute: false },
    lang: { type: String },
    entryId: { type: String },
    sensors: { attribute: false },
    isAdmin: { type: Boolean },
    ambientTempC: { type: Number },
    labels: { attribute: false },
    compactHeader: { type: Boolean },
    _standard: { state: true },
    _tempInput: { state: true },
    _customRefInput: { state: true },
    _selectedEntityId: { state: true },
    _measuredInput: { state: true },
    _secondStandard: { state: true },
    _secondCustomRefInput: { state: true },
    _secondMeasuredInput: { state: true },
    _applying: { state: true },
    _applyError: { state: true },
  };

  declare public hass: HomeAssistant | null;
  declare public lang: string;
  declare public entryId: string;
  declare public sensors: readonly CalibrationSensorInfo[];
  declare public isAdmin: boolean;
  declare public ambientTempC: number | null;
  declare public labels: Partial<SaltTestLabels> | null;
  declare public compactHeader: boolean;

  declare private _standard: SaltReferenceStandard;
  declare private _tempInput: string;
  declare private _customRefInput: string;
  declare private _selectedEntityId: string;
  declare private _measuredInput: string;
  declare private _secondStandard: SaltReferenceStandard;
  declare private _secondCustomRefInput: string;
  declare private _secondMeasuredInput: string;
  declare private _applying: boolean;
  declare private _applyError: string | null;

  private readonly _uid: string;
  private _tempTouched = false;
  private _sensorUserChanged = false;
  private _lastAutoFilledMeasured: string | null = null;
  private _applySeq = 0;

  constructor() {
    super();
    this._uid = `kc-salt-${++_instanceCounter}`;
    this.hass = null;
    this.lang = "en";
    this.entryId = "";
    this.sensors = [];
    this.isAdmin = false;
    this.ambientTempC = null;
    this.labels = null;
    this.compactHeader = false;

    this._standard = "nacl";
    this._tempInput = String(DEFAULT_SALT_AMBIENT_TEMP_C);
    this._customRefInput = "62";
    this._selectedEntityId = "";
    this._measuredInput = "";
    this._secondStandard = "mgcl2";
    this._secondCustomRefInput = "62";
    this._secondMeasuredInput = "";
    this._applying = false;
    this._applyError = null;
  }

  protected override willUpdate(changed: PropertyValues): void {
    if (changed.has("ambientTempC") && !this._tempTouched) {
      if (
        typeof this.ambientTempC === "number" &&
        Number.isFinite(this.ambientTempC) &&
        this.ambientTempC >= SALT_TEMP_MIN_C &&
        this.ambientTempC <= SALT_TEMP_MAX_C
      ) {
        this._tempInput = String(Math.round(this.ambientTempC * 10) / 10);
      }
    }
    if (changed.has("sensors")) {
      const rhSensors = this._rhSensors();
      if (
        this._selectedEntityId &&
        !rhSensors.some((s) => s.entity_id === this._selectedEntityId)
      ) {
        this._selectedEntityId = "";
      }
      if (!this._sensorUserChanged && !this._selectedEntityId && rhSensors.length === 1) {
        this._selectedEntityId = rhSensors[0].entity_id;
        this._populateFromRaw(rhSensors[0], false);
      }
    }
  }

  override disconnectedCallback(): void {
    this._applySeq += 1;
    this._applying = false;
    super.disconnectedCallback();
  }

  private _rhSensors(): CalibrationSensorInfo[] {
    if (!Array.isArray(this.sensors)) return [];
    return this.sensors.filter((s) => s && s.metric === "rh");
  }

  private _selectedSensor(): CalibrationSensorInfo | null {
    if (!this._selectedEntityId) return null;
    return this._rhSensors().find((s) => s.entity_id === this._selectedEntityId) ?? null;
  }

  private _populateFromRaw(sensor: CalibrationSensorInfo | null, force = true): void {
    if (
      !sensor ||
      sensor.is_unavailable ||
      sensor.raw_value === null ||
      !Number.isFinite(sensor.raw_value)
    ) {
      return;
    }
    if (!force) {
      const cur = this._measuredInput.trim();
      if (cur !== "" && cur !== this._lastAutoFilledMeasured) {
        return;
      }
    }
    const nextVal = String(Math.round(sensor.raw_value * 10) / 10);
    this._measuredInput = nextVal;
    this._lastAutoFilledMeasured = nextVal;
  }

  private _onSensorChange = (ev: Event): void => {
    const val = (ev.currentTarget as HTMLSelectElement).value;
    this._sensorUserChanged = true;
    this._selectedEntityId = val;
    this._applyError = null;
    const sensor = this._rhSensors().find((s) => s.entity_id === val) ?? null;
    if (sensor) {
      this._populateFromRaw(sensor, false);
    }
  };

  private _onStandardChange = (ev: Event): void => {
    const val = (ev.currentTarget as HTMLSelectElement).value as SaltReferenceStandard;
    this._standard = val;
    if (val === "mgcl2" && this._secondStandard === "mgcl2") {
      this._secondStandard = "nacl";
    } else if (val === "nacl" && this._secondStandard === "nacl") {
      this._secondStandard = "mgcl2";
    }
  };

  private _onSecondStandardChange = (ev: Event): void => {
    this._secondStandard = (ev.currentTarget as HTMLSelectElement).value as SaltReferenceStandard;
  };

  private async _applyOffset(
    sensor: CalibrationSensorInfo,
    offset: number,
    t: SaltTestLabels,
  ): Promise<void> {
    if (!this.hass?.callWS || !this.isAdmin || this._applying) return;
    const seq = ++this._applySeq;
    this._applying = true;
    this._applyError = null;

    const msg: Record<string, unknown> = {
      type: "kraut_control/set_sensor_calibration",
      entity_id: sensor.entity_id,
      offset,
      language: this.lang,
    };
    const cleanEntryId = (this.entryId || "").trim();
    if (cleanEntryId) {
      msg.entry_id = cleanEntryId;
    }

    try {
      const res = await this.hass.callWS<SensorCalibrationUpdatePayload>(msg);
      if (!this.isConnected || seq !== this._applySeq) return;
      const offsetStr = formatSignedOffset(offset, "%", this.lang, 1);
      let toastMsg = _interpolate(t.calc_cal_applied_toast, {
        offset: offsetStr,
        name: sensor.name,
      });
      if (res && typeof res.synced_entries === "number" && res.synced_entries > 1) {
        const sharedTents = sensor.shared_tents?.join(", ") || String(res.synced_entries);
        toastMsg = `${toastMsg} ${_interpolate(t.calc_cal_shared_room_note, { tents: sharedTents })}`;
      }
      showToast(toastMsg, { host: this, kind: "success", lang: this.lang });
      this.dispatchEvent(
        new CustomEvent("kc-calibration-applied", {
          detail: { result: res, sensor },
          bubbles: true,
          composed: true,
        }),
      );
    } catch (err) {
      if (!this.isConnected || seq !== this._applySeq) return;
      this._applyError = `${t.calc_cal_apply_error} ${extractHaErrorMessage(err, undefined, this.lang)}`;
    } finally {
      if (seq === this._applySeq) {
        this._applying = false;
      }
    }
  }

  override render(): TemplateResult {
    const lang = this.lang || "en";
    const t = resolveSaltTestLabels(lang, this.labels);
    const rhSensors = this._rhSensors();
    const selectedSensor = this._selectedSensor();

    const parsedTemp = parseLocaleNumber(this._tempInput);
    const effectiveTemp = parsedTemp ?? DEFAULT_SALT_AMBIENT_TEMP_C;
    const parsedCustomRef = parseLocaleNumber(this._customRefInput);
    const parsedMeasured = parseLocaleNumber(this._measuredInput);

    const primary = evaluateSaltTestPoint({
      standard: this._standard,
      tempC: effectiveTemp,
      customRefRh: parsedCustomRef,
      measuredRawRh: parsedMeasured,
    });

    const second = evaluateSaltTestPoint({
      standard: this._secondStandard,
      tempC: effectiveTemp,
      customRefRh: parseLocaleNumber(this._secondCustomRefInput),
      measuredRawRh: parseLocaleNumber(this._secondMeasuredInput),
    });

    const linearity = evaluateLinearityCheck(primary.offset, second.offset);

    const refText =
      primary.referenceRh !== null ? formatPercent(primary.referenceRh, 2, lang) : "—";
    const offsetText =
      primary.offset !== null ? formatSignedOffset(primary.offset, "%", lang, 1) : "—";
    const correctedText =
      primary.correctedRh !== null ? formatPercent(primary.correctedRh, 1, lang) : "—";
    const rawPreviewText =
      primary.measuredRawRh !== null ? formatPercent(primary.measuredRawRh, 1, lang) : null;

    const outOfBounds = primary.valid && !primary.inBounds && primary.offset !== null;
    const canApply =
      this.isAdmin &&
      Boolean(this.hass?.callWS) &&
      selectedSensor !== null &&
      primary.valid &&
      primary.inBounds &&
      primary.offset !== null;

    const idPrefix = this._uid;
    const outOfBoundsId = `${idPrefix}-oob`;
    const isDe = isGermanLang(lang);
    const rawHintSuffix = isDe ? "Rohwert" : "raw";

    const currentOffsetNote =
      selectedSensor && selectedSensor.offset !== null
        ? _interpolate(t.calc_cal_current_offset, {
            offset: formatSignedOffset(selectedSensor.offset, "%", lang, 1),
            date: selectedSensor.calibrated_at || "—",
          })
        : null;

    const sharedTentsNote =
      selectedSensor?.shared_tents && selectedSensor.shared_tents.length > 1
        ? _interpolate(t.calc_cal_shared_room_note, {
            tents: selectedSensor.shared_tents.join(", "),
          })
        : null;

    const canUseLiveRaw = Boolean(
      selectedSensor &&
        !selectedSensor.is_unavailable &&
        selectedSensor.raw_value !== null &&
        Number.isFinite(selectedSensor.raw_value),
    );

    return html`
      <div class="kc-salt-wrap" data-salt-test-assistant>
        ${
          !this.compactHeader
            ? html`
                <div class="kc-salt-head">
                  <div class="kc-salt-title" role="heading" aria-level="3">
                    <ha-icon icon="mdi:scale-balance" aria-hidden="true"></ha-icon>
                    <span>${t.calc_cal_heading}</span>
                  </div>
                  <p class="kc-salt-intro">${t.calc_cal_intro}</p>
                </div>
              `
            : nothing
        }

        <details class="kc-salt-details" data-salt-steps>
          <summary class="kc-salt-summary">
            <span class="kc-salt-summary-left">
              <ha-icon icon="mdi:format-list-numbered" aria-hidden="true"></ha-icon>
              <span>${t.calc_cal_steps_title}</span>
            </span>
            <ha-icon class="kc-salt-chevron" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
          </summary>
          <div class="kc-salt-details-body">
            <ol class="kc-salt-steps">
              ${t.calc_cal_steps.map((step) => html`<li>${step}</li>`)}
            </ol>
          </div>
        </details>

        <div class="kc-salt-grid">
          <div class="kc-salt-field is-full">
            <label class="kc-salt-label" for=${`${idPrefix}-sensor`}>
              ${t.calc_cal_sensor_label}
            </label>
            <select
              id=${`${idPrefix}-sensor`}
              class="kc-select kc-salt-control"
              data-salt-sensor-select
              .value=${liveValue(this._selectedEntityId)}
              @change=${this._onSensorChange}
            >
              <option value="">${t.calc_cal_sensor_manual}</option>
              ${rhSensors.map((s) => {
                const rawDisplay =
                  !s.is_unavailable && s.raw_value !== null && Number.isFinite(s.raw_value)
                    ? ` · ${rawHintSuffix} ${formatPercent(s.raw_value, 1, lang)}`
                    : "";
                return html`
                  <option value=${s.entity_id} ?selected=${s.entity_id === this._selectedEntityId}>
                    ${s.name} (${s.scope_label})${rawDisplay}
                  </option>
                `;
              })}
            </select>
            ${
              currentOffsetNote || sharedTentsNote
                ? html`
                    <div class="kc-salt-sensor-note" data-salt-sensor-note>
                      ${currentOffsetNote ? html`<span class="kc-chip is-compact is-info">${currentOffsetNote}</span>` : nothing}
                      ${sharedTentsNote ? html`<span class="kc-chip is-compact is-warn">${sharedTentsNote}</span>` : nothing}
                    </div>
                  `
                : nothing
            }
          </div>

          <div class="kc-salt-field">
            <label class="kc-salt-label" for=${`${idPrefix}-standard`}>
              ${t.calc_cal_salt_label}
            </label>
            <select
              id=${`${idPrefix}-standard`}
              class="kc-select kc-salt-control"
              data-salt-standard
              .value=${liveValue(this._standard)}
              @change=${this._onStandardChange}
            >
              <option value="nacl" ?selected=${this._standard === "nacl"}>${t.calc_cal_salt_nacl}</option>
              <option value="mgcl2" ?selected=${this._standard === "mgcl2"}>${t.calc_cal_salt_mgcl2}</option>
              <option value="custom" ?selected=${this._standard === "custom"}>${t.calc_cal_salt_custom}</option>
            </select>
          </div>

          ${
            this._standard === "custom"
              ? html`
                  <div class="kc-salt-field">
                    <label class="kc-salt-label" for=${`${idPrefix}-custom-ref`}>
                      ${t.calc_cal_custom_ref_label}
                    </label>
                    <div class="kc-salt-input-row">
                      <input
                        id=${`${idPrefix}-custom-ref`}
                        class="kc-input kc-salt-control"
                        type="number"
                        inputmode="decimal"
                        min=${CUSTOM_REF_MIN_RH_PCT}
                        max=${CUSTOM_REF_MAX_RH_PCT}
                        step="0.1"
                        data-salt-custom-ref
                        .value=${liveValue(this._customRefInput)}
                        aria-invalid=${this._customRefInput.trim() !== "" && primary.referenceRh === null ? "true" : "false"}
                        @input=${(ev: Event) => {
                          this._customRefInput = (ev.currentTarget as HTMLInputElement).value;
                        }}
                      />
                      <span class="kc-salt-unit">%</span>
                    </div>
                  </div>
                `
              : html`
                  <div class="kc-salt-field">
                    <label class="kc-salt-label" for=${`${idPrefix}-temp`}>
                      ${t.calc_cal_temp_label}
                    </label>
                    <div class="kc-salt-input-row">
                      <input
                        id=${`${idPrefix}-temp`}
                        class="kc-input kc-salt-control"
                        type="number"
                        inputmode="decimal"
                        min=${SALT_TEMP_MIN_C}
                        max=${SALT_TEMP_MAX_C}
                        step="0.5"
                        data-salt-temp
                        .value=${liveValue(this._tempInput)}
                        aria-invalid=${
                          this._tempInput.trim() !== "" &&
                          (
                            parsedTemp === null ||
                              parsedTemp < SALT_TEMP_MIN_C ||
                              parsedTemp > SALT_TEMP_MAX_C
                          )
                            ? "true"
                            : "false"
                        }
                        @input=${(ev: Event) => {
                          this._tempTouched = true;
                          this._tempInput = (ev.currentTarget as HTMLInputElement).value;
                        }}
                      />
                      <span class="kc-salt-unit">°C</span>
                    </div>
                  </div>
                `
          }

          <div class="kc-salt-field is-full">
            <label class="kc-salt-label" for=${`${idPrefix}-measured`}>
              ${t.calc_cal_measured_label}
            </label>
            <div class="kc-salt-input-row">
              <input
                id=${`${idPrefix}-measured`}
                class="kc-input kc-salt-control"
                type="number"
                inputmode="decimal"
                min="0"
                max="100"
                step="0.1"
                placeholder=${isDe ? "75,3" : "75.3"}
                data-salt-measured
                .value=${liveValue(this._measuredInput)}
                aria-invalid=${outOfBounds ? "true" : "false"}
                aria-describedby=${outOfBounds ? outOfBoundsId : nothing}
                @input=${(ev: Event) => {
                  this._measuredInput = (ev.currentTarget as HTMLInputElement).value;
                  this._applyError = null;
                }}
              />
              <span class="kc-salt-unit">%</span>
              ${
                selectedSensor
                  ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary kc-salt-live-btn"
                        data-salt-use-live
                        ?disabled=${!canUseLiveRaw}
                        @click=${() => this._populateFromRaw(selectedSensor)}
                      >
                        <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                        <span>${t.calc_cal_use_live_btn}</span>
                      </button>
                    `
                  : nothing
              }
            </div>
          </div>
        </div>

        <div class="kc-salt-results" role="status" aria-live="polite" data-salt-results>
          <div class="kc-salt-tile">
            <span class="kc-salt-tile-label">${t.calc_cal_expected_rh}</span>
            <span class="kc-salt-tile-val" data-salt-ref-out>${refText}</span>
          </div>
          <div
            class="kc-salt-tile ${outOfBounds ? "is-error" : primary.valid ? "is-primary" : ""}"
          >
            <span class="kc-salt-tile-label">${t.calc_cal_offset_out}</span>
            <span class="kc-salt-tile-val" data-salt-offset-out>${offsetText}</span>
          </div>
          <div class="kc-salt-tile">
            <span class="kc-salt-tile-label">${t.calc_cal_corrected_out}</span>
            <span class="kc-salt-tile-val" data-salt-corrected-out>
              ${rawPreviewText && primary.valid ? `${rawPreviewText} → ${correctedText}` : correctedText}
            </span>
          </div>
        </div>

        ${
          outOfBounds && primary.offset !== null
            ? html`
                <div class="kc-salt-status-bar" role="status" aria-live="polite">
                  <span id=${outOfBoundsId} class="kc-salt-pill is-error" data-salt-oob-warning>
                    <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${_interpolate(t.calc_cal_out_of_bounds, { offset: offsetText })}</span>
                  </span>
                </div>
              `
            : nothing
        }

        ${
          this._applyError
            ? html`
                <div class="kc-alert is-error kc-salt-alert" role="alert" data-salt-apply-error>
                  <span class="kc-alert-body">
                    <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${this._applyError}</span>
                  </span>
                </div>
              `
            : nothing
        }

        ${
          selectedSensor
            ? html`
                <div class="kc-salt-actions">
                  ${
                    this.isAdmin
                      ? html`
                          <button
                            type="button"
                            class="kc-btn-tonal kc-salt-apply-btn"
                            data-salt-apply-btn
                            aria-busy=${this._applying ? "true" : nothing}
                            ?disabled=${!canApply || this._applying}
                            @click=${() => {
                              void this._applyOffset(selectedSensor, primary.offset as number, t);
                            }}
                          >
                            <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                            <span>${this._applying ? t.calc_cal_applying : t.calc_cal_apply_btn}</span>
                          </button>
                        `
                      : html`
                          <span class="kc-salt-admin-hint" data-salt-admin-hint>
                            ${t.calc_cal_admin_hint}
                          </span>
                        `
                  }
                </div>
              `
            : nothing
        }

        <details class="kc-salt-details" data-salt-second-point>
          <summary class="kc-salt-summary">
            <span class="kc-salt-summary-left">
              <ha-icon icon="mdi:chart-line-variant" aria-hidden="true"></ha-icon>
              <span>${t.calc_cal_second_point_toggle}</span>
            </span>
            <ha-icon class="kc-salt-chevron" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
          </summary>
          <div class="kc-salt-details-body">
            <div class="kc-salt-grid">
              <div class="kc-salt-field">
                <label class="kc-salt-label" for=${`${idPrefix}-std2`}>
                  ${t.calc_cal_second_salt_label}
                </label>
                <select
                  id=${`${idPrefix}-std2`}
                  class="kc-select kc-salt-control"
                  data-salt-second-standard
                  .value=${liveValue(this._secondStandard)}
                  @change=${this._onSecondStandardChange}
                >
                  <option value="mgcl2" ?selected=${this._secondStandard === "mgcl2"}>${t.calc_cal_salt_mgcl2}</option>
                  <option value="nacl" ?selected=${this._secondStandard === "nacl"}>${t.calc_cal_salt_nacl}</option>
                  <option value="custom" ?selected=${this._secondStandard === "custom"}>${t.calc_cal_salt_custom}</option>
                </select>
              </div>

              ${
                this._secondStandard === "custom"
                  ? html`
                      <div class="kc-salt-field">
                        <label class="kc-salt-label" for=${`${idPrefix}-custom-ref2`}>
                          ${t.calc_cal_custom_ref_label}
                        </label>
                        <div class="kc-salt-input-row">
                          <input
                            id=${`${idPrefix}-custom-ref2`}
                            class="kc-input kc-salt-control"
                            type="number"
                            inputmode="decimal"
                            min=${CUSTOM_REF_MIN_RH_PCT}
                            max=${CUSTOM_REF_MAX_RH_PCT}
                            step="0.1"
                            data-salt-second-custom-ref
                            .value=${liveValue(this._secondCustomRefInput)}
                            @input=${(ev: Event) => {
                              this._secondCustomRefInput = (
                                ev.currentTarget as HTMLInputElement
                              ).value;
                            }}
                          />
                          <span class="kc-salt-unit">%</span>
                        </div>
                      </div>
                    `
                  : nothing
              }

              <div class="kc-salt-field">
                <label class="kc-salt-label" for=${`${idPrefix}-measured2`}>
                  ${t.calc_cal_second_measured_label}
                </label>
                <div class="kc-salt-input-row">
                  <input
                    id=${`${idPrefix}-measured2`}
                    class="kc-input kc-salt-control"
                    type="number"
                    inputmode="decimal"
                    min="0"
                    max="100"
                    step="0.1"
                    placeholder=${isDe ? "32,8" : "32.8"}
                    data-salt-second-measured
                    .value=${liveValue(this._secondMeasuredInput)}
                    @input=${(ev: Event) => {
                      this._secondMeasuredInput = (ev.currentTarget as HTMLInputElement).value;
                    }}
                  />
                  <span class="kc-salt-unit">%</span>
                </div>
              </div>
            </div>

            ${
              second.offset !== null
                ? html`
                    <div class="kc-salt-status-bar" role="status" aria-live="polite">
                      <span class="kc-chip is-compact is-info" data-salt-second-offset>
                        ${t.calc_cal_second_offset_out}: ${formatSignedOffset(second.offset, "%", lang, 1)}
                      </span>
                      ${
                        linearity
                          ? html`
                              <span
                                class="kc-salt-pill ${linearity.isLinear ? "is-ok" : "is-warn"}"
                                data-salt-linearity=${linearity.isLinear ? "ok" : "warn"}
                              >
                                <ha-icon
                                  icon=${linearity.isLinear ? "mdi:check-circle-outline" : "mdi:alert-outline"}
                                  aria-hidden="true"
                                ></ha-icon>
                                <span>
                                  ${_interpolate(
                                    linearity.isLinear
                                      ? t.calc_cal_linearity_ok
                                      : t.calc_cal_linearity_warn,
                                    { diff: formatDecimal(linearity.spreadPct, 1, lang) },
                                  )}
                                </span>
                              </span>
                            `
                          : nothing
                      }
                    </div>
                  `
                : nothing
            }
          </div>
        </details>

        <div class="kc-salt-tip" data-salt-reminder-tip>
          <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
          <span>${t.calc_cal_reminder_tip}</span>
        </div>
      </div>
    `;
  }
}

defineElementOnce("kc-salt-test-assistant", KrautSaltTestAssistant);
