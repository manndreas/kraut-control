/**
 * Lit template renderer for the Field Guide switchable Calculators tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

export { CALCULATORS_TAB_STYLES as TAB_STYLES } from "./styles_calculators.ts";

import { formatInteger, isGermanLang } from "../../../shared/format.ts";
import type { TentContext } from "../../../types.ts";
import type { FieldGuideCalcController } from "../calc_controller.ts";
import {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderVpdHeatmapSvg,
} from "../charts_calculators.ts";
import { CALC_SLIDER_SPECS, type CalcSliderKey, VALID_CALC_KINDS } from "../constants.ts";
import { computeCalculatorState, fmtNum, pctSuffix } from "../physics.ts";
import type { BadgeState, CalculatorKey, FieldGuideLocale, LiveTentReading } from "../types.ts";

const _CALC_ICONS: Record<CalculatorKey, string> = {
  dli: "mdi:white-balance-sunny",
  vpd: "mdi:thermometer-water",
  night: "mdi:weather-night",
  ec: "mdi:water-outline",
};

function _statusIcon(cls: string): string {
  if (cls.includes("badge-ok")) return "mdi:check-circle-outline";
  if (cls.includes("badge-warn")) return "mdi:alert-outline";
  if (cls.includes("badge-danger")) return "mdi:alert-circle-outline";
  return "mdi:information-outline";
}

function _renderStatusPill(id: string, state: BadgeState): TemplateResult {
  return html`
    <span id=${id} class="badge fg-tone-pill calc-status-pill ${state.cls}">
      <ha-icon icon=${_statusIcon(state.cls)} aria-hidden="true"></ha-icon>
      <span>${state.text}</span>
    </span>
  `;
}

function _renderSliderGroup(opts: {
  sliderKey: CalcSliderKey;
  id: string;
  outId: string;
  label: string;
  valueText: string;
  value: number;
  onInput: (ev: Event) => void;
  tooltip?: string;
  extra?: TemplateResult;
}): TemplateResult {
  const spec = CALC_SLIDER_SPECS[opts.sliderKey];
  return html`
    <div class="calc-slider-group">
      ${
        opts.tooltip
          ? html`
              <div class="slider-row has-tooltip">
                <span class="slider-label calc-tip-label">
                  <label for=${opts.id}>${opts.label}</label>
                  <kc-tooltip label=${opts.label} text=${opts.tooltip}></kc-tooltip>
                </span>
                <strong class="slider-val" id=${opts.outId}>${opts.valueText}</strong>
              </div>
            `
          : html`
              <label class="slider-row" for=${opts.id}>
                <span class="slider-label">${opts.label}</span>
                <strong class="slider-val" id=${opts.outId}>${opts.valueText}</strong>
              </label>
            `
      }
      <input
        class="calc-range"
        id=${opts.id}
        type="range"
        min=${spec.min}
        max=${spec.max}
        step=${spec.step}
        .value=${String(opts.value)}
        @input=${opts.onInput}
      />
      ${opts.extra ?? nothing}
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
}

export function renderCalculatorsTab({
  loc,
  calcCtrl,
  activeCtx,
  hasLive,
  live,
  onFocusId,
}: CalculatorsTabArgs): TemplateResult {
  const t = loc.ui;
  const inputs = calcCtrl.inputs();
  const calcDirty = calcCtrl.dirty;
  const st = computeCalculatorState(inputs, loc, activeCtx);
  const { sep, isRev, metrics: m, mix } = st;
  const pct = pctSuffix(sep);
  const tentName = activeCtx?.name || null;
  const activeCalc: CalculatorKey = VALID_CALC_KINDS.includes(calcCtrl.calcKind)
    ? calcCtrl.calcKind
    : "dli";

  const onNumInput = (key: CalcSliderKey) => (ev: Event) => {
    const el = ev.target as HTMLInputElement | null;
    if (!el || el.value.trim() === "") return;
    const val = Number(el.value);
    if (Number.isFinite(val)) calcCtrl.setSliderValue(key, val);
  };

  const calcTabs: ReadonlyArray<{ key: CalculatorKey; icon: string; label: string }> = [
    { key: "dli", icon: _CALC_ICONS.dli, label: t.calc_tabs.dli },
    { key: "vpd", icon: _CALC_ICONS.vpd, label: t.calc_tabs.vpd },
    { key: "night", icon: _CALC_ICONS.night, label: t.calc_tabs.night },
    { key: "ec", icon: _CALC_ICONS.ec, label: t.calc_tabs.ec },
  ];

  const resetTitle = tentName ? `${t.calc_reset_live} (${tentName})` : t.calc_reset_live;

  const liveBarTpl = hasLive
    ? html`
        <div class="calc-live-bar" data-calc-live-bar>
          <span class="calc-live-state ${calcDirty ? "is-sim" : "is-synced"}">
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
      `
    : nothing;

  let activePanelTpl: TemplateResult;
  if (activeCalc === "dli") {
    const dliChartSvg = renderDliChartSvg({
      dli: st.dli,
      targetBand: activeCtx?.targets?.dli,
      liveDli: live?.dli,
      tentName,
      sep,
      t,
    });
    activePanelTpl = html`
      <div class="calc-workspace" data-calc-panel="dli">
        <div class="calc-split">
          <div class="calc-controls">
            <div class="calc-mode-row">
              <span class="calc-mode-label">${t.calc_dli_mode_label}</span>
              <div
                class="kc-segmented calc-mode-seg"
                role="group"
                aria-label=${t.calc_dli_mode_label}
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
                    valueText: `${fmtNum(inputs.targetDli, sep, 0)} mol/m²/d`,
                    value: inputs.targetDli,
                    onInput: onNumInput("targetDli"),
                  })
                : _renderSliderGroup({
                    sliderKey: "ppfd",
                    id: "in-ppfd",
                    outId: "out-ppfd",
                    label: t.calc_ppfd,
                    valueText: `${formatInteger(inputs.ppfd, loc.number_locale)}\u00a0µmol/m²/s`,
                    value: inputs.ppfd,
                    onInput: onNumInput("ppfd"),
                  })
            }

            ${_renderSliderGroup({
              sliderKey: "hours",
              id: "in-hours",
              outId: "out-hours",
              label: t.calc_hours,
              valueText: `${fmtNum(inputs.hours, sep)}${isGermanLang(loc.number_locale) ? "\u00a0Std." : " h"}`,
              value: inputs.hours,
              onInput: onNumInput("hours"),
              extra: html`
                <div class="calc-preset-row">
                  ${([12, 18, 20] as const).map((hrs) => {
                    const label =
                      hrs === 12
                        ? t.calc_preset_12
                        : hrs === 18
                          ? t.calc_preset_18
                          : t.calc_preset_20;
                    return html`
                      <button
                        type="button"
                        class="kc-chip is-filter calc-preset-chip ${inputs.hours === hrs ? "is-active" : ""}"
                        aria-pressed=${inputs.hours === hrs ? "true" : "false"}
                        data-hours=${hrs}
                        @click=${() => calcCtrl.setHoursPreset(hrs)}
                      >
                        ${label}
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
                      ? html`${st.effPpfd} <small>µmol/m²/s</small>`
                      : html`${fmtNum(st.dli, sep, 1)} <small>mol/m²/d</small>`
                  }
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label calc-tip-label">
                  <span>${t.calc_lux_est}</span>
                  ${
                    t.calc_lux_tip
                      ? html`<kc-tooltip
                          label=${t.calc_lux_est}
                          text=${t.calc_lux_tip}
                        ></kc-tooltip>`
                      : nothing
                  }
                </div>
                <div class="metric-value" id="out-lux">${st.luxStr} <small>lx</small></div>
              </div>
            </div>

            <div class="status-row">
              ${
                st.dliTentBadge?.cls === "badge-ok" && st.dliState.cls !== "badge-warn"
                  ? nothing
                  : _renderStatusPill("out-dli-badge", st.dliState)
              }
              ${
                st.dliTentBadge ? _renderStatusPill("out-dli-tent-badge", st.dliTentBadge) : nothing
              }
            </div>
          </div>
          <div class="calc-visual" data-chart-slot="dli">${unsafeHTML(dliChartSvg)}</div>
        </div>
      </div>
    `;
  } else if (activeCalc === "vpd") {
    const vpdChartSvg = renderVpdHeatmapSvg({
      airTemp: inputs.airTemp,
      rh: inputs.rh,
      leafOffset: inputs.leafOffset,
      sep,
      live,
      tentName,
      t,
    });
    activePanelTpl = html`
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
              valueText: `${inputs.rh}${pct}`,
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
              tooltip: t.calc_leaf_offset_tip || undefined,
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
              ${
                st.vpdTentBadge ? _renderStatusPill("out-vpd-tent-badge", st.vpdTentBadge) : nothing
              }
            </div>
          </div>
          <div class="calc-visual" data-chart-slot="vpd">${unsafeHTML(vpdChartSvg)}</div>
        </div>
      </div>
    `;
  } else if (activeCalc === "night") {
    const nightChartSvg = renderNightSpikeChartSvg({
      dayRh: inputs.rh,
      nightRh: st.nightRh,
      tentAh: st.tentAh,
      roomAh: st.roomAh,
      sep,
      t,
    });
    activePanelTpl = html`
      <div class="calc-workspace" data-calc-panel="night">
        <div class="calc-split">
          <div class="calc-controls">
            <div class="calc-basis-banner" data-night-basis>
              <span class="calc-basis-text">
                <ha-icon icon="mdi:white-balance-sunny" aria-hidden="true"></ha-icon>
                <span>${t.calc_night_basis_label}</span>
                <strong class="calc-basis-vals">
                  ${fmtNum(inputs.airTemp, sep, 1)} °C · ${inputs.rh}${pct}
                </strong>
              </span>
              <button
                type="button"
                class="calc-basis-edit"
                data-calc-jump="vpd"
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
              valueText: `${inputs.roomRh}${pct}`,
              value: inputs.roomRh,
              onInput: onNumInput("roomRh"),
            })}

            <div class="metric-grid">
              <div class="metric-tile is-primary">
                <div class="metric-label">${t.calc_night_rh_out}</div>
                <div class="metric-value" id="out-night-rh">
                  ${fmtNum(st.nightRh, sep, 1)}${sep === "," ? html` <small>%</small>` : html`<small>%</small>`}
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
          <div class="calc-visual" data-chart-slot="night">${unsafeHTML(nightChartSvg)}</div>
        </div>
      </div>
    `;
  } else {
    const tapPct = Math.max(0, Math.min(100, Math.round(mix.tapPct)));
    const roPct = Math.max(0, 100 - tapPct);
    activePanelTpl = html`
      <div class="calc-workspace" data-calc-panel="ec">
        <div class="calc-split calc-split-ec">
          <div class="calc-controls">
            <div class="calc-section-head">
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
                <div class="metric-value" id="out-ppm-500">${formatInteger(st.ppm500, loc.number_locale)}</div>
                <div class="metric-sub">${t.calc_ppm_500_sub}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">PPM 640</div>
                <div class="metric-value" id="out-ppm-640">${formatInteger(st.ppm640, loc.number_locale)}</div>
                <div class="metric-sub">${t.calc_ppm_640_sub}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">PPM 700</div>
                <div class="metric-value" id="out-ppm-700">${formatInteger(st.ppm700, loc.number_locale)}</div>
                <div class="metric-sub">${t.calc_ppm_700_sub}</div>
              </div>
            </div>
          </div>

          <div class="calc-visual calc-ec-mix-col">
            <div class="calc-section-head">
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
              valueText: `${inputs.mixLiters} L`,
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
                    style="--swatch: color-mix(in srgb, #f59e0b 75%, transparent);"
                  ></span>
                  ${t.calc_mix_legend_tap} ${tapPct}${pct}
                </span>
                <span class="chart-legend-item">
                  <span
                    class="chart-swatch"
                    style="--swatch: color-mix(in srgb, #0ea5e9 75%, transparent);"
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

  return html`
    <div class="calc-toolbar" data-calc-toolbar>
      <div
        class="kc-segmented calc-subnav"
        role="group"
        aria-label=${t.tabs.calculators || "Calculators"}
      >
        ${calcTabs.map(
          (item) => html`
            <button
              type="button"
              class="kc-seg-btn calc-subnav-btn ${activeCalc === item.key ? "is-active" : ""}"
              aria-pressed=${activeCalc === item.key ? "true" : "false"}
              data-calc=${item.key}
              @click=${() => calcCtrl.setKind(item.key)}
            >
              <ha-icon icon=${item.icon} aria-hidden="true"></ha-icon>
              <span>${item.label}</span>
            </button>
          `,
        )}
      </div>
      ${liveBarTpl}
    </div>
    ${activePanelTpl}
  `;
}
