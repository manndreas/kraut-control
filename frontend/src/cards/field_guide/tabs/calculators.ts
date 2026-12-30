/**
 * Lit template renderer for the Field Guide switchable Calculators tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live as liveValue } from "lit/directives/live.js";

import "../../../components/salt_test_assistant.ts";

export { CALCULATORS_TAB_STYLES as TAB_STYLES } from "./styles_calculators.ts";

import { formatInteger, isGermanLang } from "../../../shared/format.ts";
import type { HomeAssistant, TentContext } from "../../../types.ts";
import {
  type CalcHoursPreset,
  type FieldGuideCalcController,
  VALID_HOURS_PRESETS,
} from "../calc_controller.ts";
import {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderVpdHeatmapSvg,
} from "../charts_calculators.ts";
import { CALC_SLIDER_SPECS, type CalcSliderKey, VALID_CALC_KINDS } from "../constants.ts";
import {
  type ComputedCalculatorState,
  computeCalculatorState,
  fmtNum,
  pctSuffix,
} from "../physics.ts";
import type {
  BadgeState,
  BadgeToneClass,
  CalculatorInputs,
  CalculatorKey,
  FieldGuideLocale,
  FieldGuideUiStrings,
  LiveTentReading,
} from "../types.ts";

type HoursPresetUiKey = "calc_preset_12" | "calc_preset_18" | "calc_preset_20";

const _DECIMAL_INPUT_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
// Exact sRGB equivalents of 75% amber/sky mix; avoids transparent swatches in WebViews lacking color-mix().
const _EC_TAP_SWATCH_STYLE = "--swatch: rgba(245, 158, 11, 0.75);";
const _EC_RO_SWATCH_STYLE = "--swatch: rgba(14, 165, 233, 0.75);";

function _createFrozenMap<K extends string | number, V>(
  entries: Readonly<Record<K, V>>,
): Readonly<Record<K, V>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<K, V>, entries));
}

const _CALC_ICONS = _createFrozenMap<CalculatorKey, string>({
  dli: "mdi:white-balance-sunny",
  vpd: "mdi:thermometer-water",
  night: "mdi:weather-night",
  ec: "mdi:water-outline",
  calibration: "mdi:scale-balance",
});

const _CALC_TAB_FALLBACKS = _createFrozenMap<CalculatorKey, string>({
  dli: "PPFD ↔ DLI",
  vpd: "VPD",
  night: "Night",
  ec: "EC & RO",
  calibration: "Calibration",
});

const _HOURS_PRESET_UI_KEYS = _createFrozenMap<CalcHoursPreset, HoursPresetUiKey>({
  12: "calc_preset_12",
  18: "calc_preset_18",
  20: "calc_preset_20",
});

const _STATUS_ICONS = _createFrozenMap<BadgeToneClass, string>({
  "badge-ok": "mdi:check-circle-outline",
  "badge-info": "mdi:information-outline",
  "badge-warn": "mdi:alert-outline",
  "badge-danger": "mdi:alert-circle-outline",
  "badge-soft": "mdi:information-outline",
});

function _cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _calcTabLabel(t: FieldGuideUiStrings, key: CalculatorKey): string {
  const tabs = t.calc_tabs;
  const raw = tabs && Object.hasOwn(tabs, key) ? tabs[key] : undefined;
  return _cleanText(raw) || _CALC_TAB_FALLBACKS[key];
}

function _clampSlider(key: CalcSliderKey, raw: unknown): number {
  const spec = CALC_SLIDER_SPECS[key];
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return spec.defaultVal;
  }
  const clamped = Math.min(spec.max, Math.max(spec.min, raw));
  return clamped === 0 ? 0 : clamped;
}

function _sanitizeInputs(raw: CalculatorInputs): CalculatorInputs {
  return {
    dliMode: raw.dliMode === "dli_to_ppfd" ? "dli_to_ppfd" : "ppfd_to_dli",
    ppfd: _clampSlider("ppfd", raw.ppfd),
    targetDli: _clampSlider("targetDli", raw.targetDli),
    hours: _clampSlider("hours", raw.hours),
    airTemp: _clampSlider("airTemp", raw.airTemp),
    rh: _clampSlider("rh", raw.rh),
    leafOffset: _clampSlider("leafOffset", raw.leafOffset),
    nightTemp: _clampSlider("nightTemp", raw.nightTemp),
    roomTemp: _clampSlider("roomTemp", raw.roomTemp),
    roomRh: _clampSlider("roomRh", raw.roomRh),
    ecVal: _clampSlider("ecVal", raw.ecVal),
    tapEc: _clampSlider("tapEc", raw.tapEc),
    baseEc: _clampSlider("baseEc", raw.baseEc),
    mixLiters: _clampSlider("mixLiters", raw.mixLiters),
  };
}

function _renderStatusPill(id: string, state: BadgeState): TemplateResult {
  return html`
    <span id=${id} class="badge fg-tone-pill calc-status-pill ${state.cls}">
      <ha-icon icon=${_STATUS_ICONS[state.cls]} aria-hidden="true"></ha-icon>
      <span>${state.text}</span>
    </span>
  `;
}

interface SliderGroupOptions {
  readonly sliderKey: CalcSliderKey;
  readonly id: string;
  readonly outId: string;
  readonly label: string;
  readonly valueText: string;
  readonly value: number;
  readonly onInput: (ev: Event) => void;
  readonly tooltip?: string;
  readonly extra?: TemplateResult;
}

function _renderSliderGroup(opts: SliderGroupOptions): TemplateResult {
  const spec = CALC_SLIDER_SPECS[opts.sliderKey];
  const tooltip = _cleanText(opts.tooltip);
  // Keep <label> scoped to the label text (excluding .slider-val) so aria-valuetext is not read twice.
  return html`
    <div class="calc-slider-group">
      <div class="slider-row ${tooltip ? "has-tooltip" : ""}">
        <span class="slider-label ${tooltip ? "calc-tip-label" : ""}">
          <label for=${opts.id}>${opts.label}</label>
          ${tooltip ? html`<kc-tooltip label=${opts.label} text=${tooltip}></kc-tooltip>` : nothing}
        </span>
        <strong class="slider-val" id=${opts.outId}>${opts.valueText}</strong>
      </div>
      <input
        class="calc-range"
        id=${opts.id}
        type="range"
        min=${spec.min}
        max=${spec.max}
        step=${spec.step}
        .value=${liveValue(String(opts.value))}
        aria-valuetext=${opts.valueText}
        @input=${opts.onInput}
      />
      ${opts.extra ?? nothing}
    </div>
  `;
}

interface CalcPanelContext {
  readonly t: FieldGuideUiStrings;
  readonly calcCtrl: FieldGuideCalcController;
  readonly activeCtx: TentContext | null;
  readonly live: LiveTentReading | null;
  readonly onFocusId: (id: string) => void;
  readonly inputs: CalculatorInputs;
  readonly st: ComputedCalculatorState;
  readonly sep: string;
  readonly numLocale: string;
  readonly pct: string;
  readonly tentName: string | null;
  readonly onNumInput: (key: CalcSliderKey) => (ev: Event) => void;
}

function _renderLiveBar(
  t: FieldGuideUiStrings,
  calcCtrl: FieldGuideCalcController,
  calcDirty: boolean,
  tentName: string | null,
): TemplateResult {
  const resetTitle = tentName ? `${t.calc_reset_live} (${tentName})` : t.calc_reset_live;
  return html`
    <div class="calc-live-bar" data-calc-live-bar>
      <span class="calc-live-state ${calcDirty ? "is-sim" : "is-synced"}" role="status">
        <span class="calc-live-dot" aria-hidden="true"></span>
        <span>
          ${calcDirty ? t.calc_sim_active : t.calc_live_synced}${
            tentName ? html`<span class="calc-live-tent"> · ${tentName}</span>` : nothing
          }
        </span>
      </span>
      ${
        calcDirty
          ? html`
              <button
                type="button"
                class="kc-btn-secondary calc-reset-btn"
                id="btn-reset-live"
                title=${resetTitle}
                @click=${() => calcCtrl.resetToLive()}
              >
                <ha-icon icon="mdi:restore" aria-hidden="true"></ha-icon>
                <span>${t.calc_reset_live}</span>
              </button>
            `
          : nothing
      }
    </div>
  `;
}

function _renderDliPanel(ctx: CalcPanelContext): TemplateResult {
  const { t, calcCtrl, activeCtx, live, inputs, st, sep, numLocale, tentName, onNumInput } = ctx;
  const { isRev } = st;
  const luxTip = _cleanText(t.calc_lux_tip);
  const dliChartSvg = renderDliChartSvg({
    dli: st.dli,
    targetBand: activeCtx?.targets?.dli,
    liveDli: live?.dli,
    tentName,
    sep,
    t,
  });

  return html`
    <div class="calc-workspace" data-calc-panel="dli">
      <div class="calc-split">
        <div class="calc-controls">
          <div class="calc-mode-row">
            <span class="calc-mode-label" id="calc-dli-mode-label">${t.calc_dli_mode_label}</span>
            <div
              class="kc-segmented calc-mode-seg"
              role="group"
              aria-labelledby="calc-dli-mode-label"
            >
              <button
                type="button"
                class="kc-seg-btn ${!isRev ? "is-active" : ""}"
                aria-pressed=${!isRev ? "true" : "false"}
                data-dlimode="ppfd_to_dli"
                @click=${() => calcCtrl.setDliMode("ppfd_to_dli")}
              >
                ${t.calc_mode_ppfd}
              </button>
              <button
                type="button"
                class="kc-seg-btn ${isRev ? "is-active" : ""}"
                aria-pressed=${isRev ? "true" : "false"}
                data-dlimode="dli_to_ppfd"
                @click=${() => calcCtrl.setDliMode("dli_to_ppfd")}
              >
                ${t.calc_mode_dli}
              </button>
            </div>
          </div>

          ${
            isRev
              ? _renderSliderGroup({
                  sliderKey: "targetDli",
                  id: "in-target-dli",
                  outId: "out-target-dli",
                  label: t.calc_target_dli,
                  valueText: `${fmtNum(inputs.targetDli, sep)} mol/m²/d`,
                  value: inputs.targetDli,
                  onInput: onNumInput("targetDli"),
                })
              : _renderSliderGroup({
                  sliderKey: "ppfd",
                  id: "in-ppfd",
                  outId: "out-ppfd",
                  label: t.calc_ppfd,
                  valueText: `${formatInteger(inputs.ppfd, numLocale)}\u00a0µmol/m²/s`,
                  value: inputs.ppfd,
                  onInput: onNumInput("ppfd"),
                })
          }

          ${_renderSliderGroup({
            sliderKey: "hours",
            id: "in-hours",
            outId: "out-hours",
            label: t.calc_hours,
            valueText: `${fmtNum(inputs.hours, sep)}${isGermanLang(numLocale) ? "\u00a0Std." : " h"}`,
            value: inputs.hours,
            onInput: onNumInput("hours"),
            extra: html`
              <div class="calc-preset-row" role="group" aria-label=${t.calc_hours}>
                ${VALID_HOURS_PRESETS.map((hrs) => {
                  const active = inputs.hours === hrs;
                  return html`
                    <button
                      type="button"
                      class="kc-chip is-filter calc-preset-chip ${active ? "is-active" : ""}"
                      aria-pressed=${active ? "true" : "false"}
                      data-hours=${hrs}
                      @click=${() => calcCtrl.setHoursPreset(hrs)}
                    >
                      ${t[_HOURS_PRESET_UI_KEYS[hrs]]}
                    </button>
                  `;
                })}
              </div>
            `,
          })}

          <div class="metric-grid">
            <div class="metric-tile is-primary">
              <div class="metric-label">${isRev ? t.calc_req_ppfd : t.calc_dli_out}</div>
              <div class="metric-value" id="out-dli">
                ${
                  isRev
                    ? html`${formatInteger(st.effPpfd, numLocale)} <small>µmol/m²/s</small>`
                    : html`${fmtNum(st.dli, sep, 1)} <small>mol/m²/d</small>`
                }
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label calc-tip-label">
                <span>${t.calc_lux_est}</span>
                ${
                  luxTip
                    ? html`<kc-tooltip label=${t.calc_lux_est} text=${luxTip}></kc-tooltip>`
                    : nothing
                }
              </div>
              <div class="metric-value" id="out-lux">
                ${formatInteger(st.luxEst, numLocale)} <small>lx</small>
              </div>
            </div>
          </div>

          <div class="status-row">
            ${
              st.dliTentBadge?.cls === "badge-ok" && st.dliState.cls !== "badge-warn"
                ? nothing
                : _renderStatusPill("out-dli-badge", st.dliState)
            }
            ${st.dliTentBadge ? _renderStatusPill("out-dli-tent-badge", st.dliTentBadge) : nothing}
          </div>
        </div>
        <div class="calc-visual" data-chart-slot="dli">${dliChartSvg}</div>
      </div>
    </div>
  `;
}

function _renderVpdPanel(ctx: CalcPanelContext): TemplateResult {
  const { t, activeCtx, live, inputs, st, sep, pct, tentName, onNumInput } = ctx;
  const m = st.metrics;
  const minDewSpreadC =
    activeCtx?.phase === "propagation"
      ? (activeCtx.targets?.dp_spread_c ?? 0.5)
      : activeCtx?.targets?.dp_spread_c;
  const vpdChartSvg = renderVpdHeatmapSvg({
    airTemp: inputs.airTemp,
    rh: inputs.rh,
    leafOffset: inputs.leafOffset,
    minDewSpreadC,
    sep,
    live,
    tentName,
    t,
  });

  return html`
    <div class="calc-workspace" data-calc-panel="vpd">
      <div class="calc-split">
        <div class="calc-controls">
          ${_renderSliderGroup({
            sliderKey: "airTemp",
            id: "in-air-temp",
            outId: "out-air-temp",
            label: t.calc_air_temp,
            valueText: `${fmtNum(inputs.airTemp, sep, 1)} °C`,
            value: inputs.airTemp,
            onInput: onNumInput("airTemp"),
          })}
          ${_renderSliderGroup({
            sliderKey: "rh",
            id: "in-rh",
            outId: "out-rh",
            label: t.calc_rh,
            valueText: `${fmtNum(inputs.rh, sep)}${pct}`,
            value: inputs.rh,
            onInput: onNumInput("rh"),
          })}
          ${_renderSliderGroup({
            sliderKey: "leafOffset",
            id: "in-leaf-offset",
            outId: "out-leaf-offset",
            label: t.calc_leaf_offset,
            valueText: `${inputs.leafOffset > 0 ? "+" : ""}${fmtNum(inputs.leafOffset, sep, 1)} °C`,
            value: inputs.leafOffset,
            onInput: onNumInput("leafOffset"),
            tooltip: t.calc_leaf_offset_tip,
          })}

          <div class="metric-grid">
            <div class="metric-tile is-primary">
              <div class="metric-label">${t.calc_leaf_vpd}</div>
              <div class="metric-value" id="out-vpd">
                ${fmtNum(m.leafVpd, sep, 2)} <small>kPa</small>
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${t.calc_leaf_temp}</div>
              <div class="metric-value" id="out-leaf-temp">
                ${fmtNum(m.leafTempC, sep, 1)} <small>°C</small>
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${t.calc_dew_point}</div>
              <div class="metric-value" id="out-dp">
                ${fmtNum(m.dewPointC, sep, 1)} <small>°C</small>
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${t.calc_dp_spread}</div>
              <div class="metric-value" id="out-spread">
                ${fmtNum(m.spreadC, sep, 1)} <small>°C</small>
              </div>
            </div>
          </div>

          <div class="status-row">
            ${_renderStatusPill("out-vpd-badge", st.vpdState)}
            ${_renderStatusPill("out-mold-badge", st.moldState)}
            ${st.vpdTentBadge ? _renderStatusPill("out-vpd-tent-badge", st.vpdTentBadge) : nothing}
          </div>
        </div>
        <div class="calc-visual" data-chart-slot="vpd">${vpdChartSvg}</div>
      </div>
    </div>
  `;
}

function _renderNightPanel(ctx: CalcPanelContext): TemplateResult {
  const { t, calcCtrl, onFocusId, inputs, st, sep, pct, onNumInput } = ctx;
  const nightChartSvg = renderNightSpikeChartSvg({
    dayRh: inputs.rh,
    nightRh: st.nightRh,
    tentAh: st.tentAh,
    roomAh: st.roomAh,
    sep,
    t,
  });

  return html`
    <div class="calc-workspace" data-calc-panel="night">
      <div class="calc-split">
        <div class="calc-controls">
          <div class="calc-basis-banner" data-night-basis>
            <span class="calc-basis-text" id="calc-night-basis-text">
              <ha-icon icon="mdi:white-balance-sunny" aria-hidden="true"></ha-icon>
              <span>${t.calc_night_basis_label}</span>
              <strong class="calc-basis-vals">
                ${fmtNum(inputs.airTemp, sep, 1)} °C · ${fmtNum(inputs.rh, sep)}${pct}
              </strong>
            </span>
            <button
              type="button"
              class="calc-basis-edit"
              data-calc-jump="vpd"
              aria-describedby="calc-night-basis-text"
              @click=${() => {
                calcCtrl.setKind("vpd");
                onFocusId("in-air-temp");
              }}
            >
              <span>${t.calc_night_basis_edit}</span>
              <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
            </button>
          </div>

          ${_renderSliderGroup({
            sliderKey: "nightTemp",
            id: "in-night-temp",
            outId: "out-night-temp",
            label: t.calc_night_temp,
            valueText: `${fmtNum(inputs.nightTemp, sep, 1)} °C`,
            value: inputs.nightTemp,
            onInput: onNumInput("nightTemp"),
          })}
          ${_renderSliderGroup({
            sliderKey: "roomTemp",
            id: "in-room-temp",
            outId: "out-room-temp",
            label: t.calc_room_temp,
            valueText: `${fmtNum(inputs.roomTemp, sep, 1)} °C`,
            value: inputs.roomTemp,
            onInput: onNumInput("roomTemp"),
          })}
          ${_renderSliderGroup({
            sliderKey: "roomRh",
            id: "in-room-rh",
            outId: "out-room-rh",
            label: t.calc_room_rh,
            valueText: `${fmtNum(inputs.roomRh, sep)}${pct}`,
            value: inputs.roomRh,
            onInput: onNumInput("roomRh"),
          })}

          <div class="metric-grid">
            <div class="metric-tile is-primary">
              <div class="metric-label">${t.calc_night_rh_out}</div>
              <div class="metric-value" id="out-night-rh">
                ${fmtNum(st.nightRh, sep, 1)}${sep === "," ? "\u00a0" : nothing}<small>%</small>
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${t.calc_delta_ah}</div>
              <div class="metric-value" id="out-delta-ah">
                ${st.deltaAh >= 0 ? "+" : ""}${fmtNum(st.deltaAh, sep, 1)}
                <small>g/m³</small>
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${t.calc_tent_ah}</div>
              <div class="metric-value" id="out-tent-ah">
                ${fmtNum(st.tentAh, sep, 1)} <small>g/m³</small>
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${t.calc_room_ah}</div>
              <div class="metric-value" id="out-room-ah">
                ${fmtNum(st.roomAh, sep, 1)} <small>g/m³</small>
              </div>
            </div>
          </div>

          <div class="status-row">
            ${_renderStatusPill("out-night-badge", st.nightState)}
            ${_renderStatusPill("out-intake-badge", st.intakeState)}
          </div>
        </div>
        <div class="calc-visual" data-chart-slot="night">${nightChartSvg}</div>
      </div>
    </div>
  `;
}

function _renderEcPanel(ctx: CalcPanelContext): TemplateResult {
  const { t, inputs, st, sep, numLocale, pct, onNumInput } = ctx;
  const { mix } = st;
  const tapPct = Math.max(0, Math.min(100, Math.round(mix.tapPct)));
  const roPct = 100 - tapPct;

  // `role="heading"` avoids native heading UA margins incompatible with `styles_calculators.ts`.
  return html`
    <div class="calc-workspace" data-calc-panel="ec">
      <div class="calc-split calc-split-ec">
        <div class="calc-controls">
          <div class="calc-section-head" role="heading" aria-level="3">
            <ha-icon icon="mdi:flash-outline" aria-hidden="true"></ha-icon>
            <span>${t.calc_ec_ppm_heading}</span>
          </div>

          ${_renderSliderGroup({
            sliderKey: "ecVal",
            id: "in-ec",
            outId: "out-ec",
            label: t.calc_ec_in,
            valueText: `${fmtNum(inputs.ecVal, sep, 2)} mS/cm`,
            value: inputs.ecVal,
            onInput: onNumInput("ecVal"),
          })}

          <div class="metric-grid calc-ppm-grid">
            <div class="metric-tile">
              <div class="metric-label">PPM 500</div>
              <div class="metric-value" id="out-ppm-500">
                ${formatInteger(st.ppm500, numLocale)}
              </div>
              <div class="metric-sub">${t.calc_ppm_500_sub}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">PPM 640</div>
              <div class="metric-value" id="out-ppm-640">
                ${formatInteger(st.ppm640, numLocale)}
              </div>
              <div class="metric-sub">${t.calc_ppm_640_sub}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">PPM 700</div>
              <div class="metric-value" id="out-ppm-700">
                ${formatInteger(st.ppm700, numLocale)}
              </div>
              <div class="metric-sub">${t.calc_ppm_700_sub}</div>
            </div>
          </div>
        </div>

        <div class="calc-visual calc-ec-mix-col">
          <div class="calc-section-head" role="heading" aria-level="3">
            <ha-icon icon="mdi:water-percent" aria-hidden="true"></ha-icon>
            <span>${t.calc_ec_mix_heading}</span>
          </div>

          ${_renderSliderGroup({
            sliderKey: "tapEc",
            id: "in-tap-ec",
            outId: "out-tap-ec",
            label: t.calc_tap_ec,
            valueText: `${fmtNum(inputs.tapEc, sep, 2)} mS/cm`,
            value: inputs.tapEc,
            onInput: onNumInput("tapEc"),
          })}
          ${_renderSliderGroup({
            sliderKey: "baseEc",
            id: "in-base-ec",
            outId: "out-base-ec",
            label: t.calc_base_ec,
            valueText: `${fmtNum(inputs.baseEc, sep, 2)} mS/cm`,
            value: inputs.baseEc,
            onInput: onNumInput("baseEc"),
          })}
          ${_renderSliderGroup({
            sliderKey: "mixLiters",
            id: "in-mix-l",
            outId: "out-mix-l",
            label: t.calc_volume_l,
            valueText: `${fmtNum(inputs.mixLiters, sep)} L`,
            value: inputs.mixLiters,
            onInput: onNumInput("mixLiters"),
          })}

          <div class="mix-ratio-wrap">
            <div class="mix-ratio-bar" aria-hidden="true">
              <div class="mix-seg-tap" style=${`width: ${tapPct}%`}>
                ${tapPct >= 18 ? `${tapPct}${pct}` : ""}
              </div>
              <div class="mix-seg-ro" style=${`width: ${roPct}%`}>
                ${roPct >= 18 ? `${roPct}${pct}` : ""}
              </div>
            </div>
            <div class="mix-ratio-legend">
              <span class="chart-legend-item">
                <span
                  class="chart-swatch"
                  style=${_EC_TAP_SWATCH_STYLE}
                  aria-hidden="true"
                ></span>
                ${t.calc_mix_legend_tap} ${tapPct}${pct}
              </span>
              <span class="chart-legend-item">
                <span
                  class="chart-swatch"
                  style=${_EC_RO_SWATCH_STYLE}
                  aria-hidden="true"
                ></span>
                ${t.calc_mix_legend_ro} ${roPct}${pct}
              </span>
            </div>
          </div>

          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${t.calc_tap_out}</div>
              <div class="metric-value" id="out-tap-l">
                ${fmtNum(mix.tapL, sep, 1)} <small>L</small>
              </div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${t.calc_ro_out}</div>
              <div class="metric-value" id="out-ro-l">
                ${fmtNum(mix.roL, sep, 1)} <small>L</small>
              </div>
            </div>
          </div>

          <div class="status-row">
            ${_renderStatusPill("out-mix-badge", { cls: "badge-ok", text: st.mixNote })}
          </div>
        </div>
      </div>
    </div>
  `;
}

export interface CalculatorsTabArgs {
  loc: FieldGuideLocale;
  calcCtrl: FieldGuideCalcController;
  activeCtx: TentContext | null;
  hasLive: boolean;
  live: LiveTentReading | null;
  onFocusId: (id: string) => void;
  hass?: HomeAssistant | null;
  isAdmin?: boolean;
  lang?: string;
  onCalibrationApplied?: () => void;
}

function _renderCalibrationPanel(args: {
  t: FieldGuideUiStrings;
  hass: HomeAssistant | null;
  isAdmin: boolean;
  lang: string;
  activeCtx: TentContext | null;
  ambientTempC: number | null;
  onCalibrationApplied?: () => void;
}): TemplateResult {
  const sensors = Array.isArray(args.activeCtx?.calibration_sensors)
    ? args.activeCtx.calibration_sensors
    : [];
  const entryId = _cleanText(args.activeCtx?.entry_id);
  return html`
    <div class="calc-workspace" data-calc-panel="calibration">
      <kc-salt-test-assistant
        .hass=${args.hass}
        .lang=${args.lang}
        .entryId=${entryId}
        .sensors=${sensors}
        .isAdmin=${args.isAdmin}
        .ambientTempC=${args.ambientTempC}
        .labels=${args.t}
        @kc-calibration-applied=${() => args.onCalibrationApplied?.()}
      ></kc-salt-test-assistant>
    </div>
  `;
}

export function renderCalculatorsTab({
  loc,
  calcCtrl,
  activeCtx,
  hasLive,
  live,
  onFocusId,
  hass = null,
  isAdmin = false,
  lang,
  onCalibrationApplied,
}: CalculatorsTabArgs): TemplateResult {
  const t = loc.ui;
  const inputs = _sanitizeInputs(calcCtrl.inputs());
  const calcDirty = calcCtrl.dirty === true;
  const st = computeCalculatorState(inputs, loc, activeCtx);
  const { sep } = st;
  const numLocale = _cleanText(loc.number_locale) || (sep === "," ? "de-DE" : "en-GB");
  const pct = pctSuffix(sep);
  const tentName = _cleanText(activeCtx?.name) || null;
  const activeCalc: CalculatorKey = VALID_CALC_KINDS.includes(calcCtrl.calcKind)
    ? calcCtrl.calcKind
    : "dli";

  const onNumInput = (key: CalcSliderKey) => (ev: Event) => {
    if (!(ev.target instanceof HTMLInputElement)) return;
    const raw = ev.target.value.trim();
    if (!_DECIMAL_INPUT_RE.test(raw)) return;
    const val = Number(raw);
    if (Number.isFinite(val)) {
      calcCtrl.setSliderValue(key, val === 0 ? 0 : val);
    }
  };

  const panelCtx: CalcPanelContext = {
    t,
    calcCtrl,
    activeCtx,
    live,
    onFocusId,
    inputs,
    st,
    sep,
    numLocale,
    pct,
    tentName,
    onNumInput,
  };

  const effectiveLang = _cleanText(lang) || (sep === "," ? "de" : "en");
  const activePanelTpl =
    activeCalc === "dli"
      ? _renderDliPanel(panelCtx)
      : activeCalc === "vpd"
        ? _renderVpdPanel(panelCtx)
        : activeCalc === "night"
          ? _renderNightPanel(panelCtx)
          : activeCalc === "calibration"
            ? _renderCalibrationPanel({
                t,
                hass,
                isAdmin,
                lang: effectiveLang,
                activeCtx,
                ambientTempC: live?.temp ?? inputs.airTemp,
                onCalibrationApplied,
              })
            : _renderEcPanel(panelCtx);

  const subnavLabel = _cleanText(t.tabs?.calculators) || "Calculators";

  return html`
    <div class="calc-toolbar" data-calc-toolbar>
      <div class="kc-segmented calc-subnav" role="group" aria-label=${subnavLabel}>
        ${VALID_CALC_KINDS.map((key) => {
          const active = activeCalc === key;
          return html`
            <button
              type="button"
              class="kc-seg-btn calc-subnav-btn ${active ? "is-active" : ""}"
              aria-pressed=${active ? "true" : "false"}
              data-calc=${key}
              @click=${() => calcCtrl.setKind(key)}
            >
              <ha-icon icon=${_CALC_ICONS[key]} aria-hidden="true"></ha-icon>
              <span>${_calcTabLabel(t, key)}</span>
            </button>
          `;
        })}
      </div>
      ${hasLive && activeCalc !== "calibration" ? _renderLiveBar(t, calcCtrl, calcDirty, tentName) : nothing}
    </div>
    ${activePanelTpl}
  `;
}
