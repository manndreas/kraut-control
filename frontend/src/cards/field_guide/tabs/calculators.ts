/**
 * Lit template renderer for the Field Guide switchable Calculators tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

export { CALCULATORS_TAB_STYLES as TAB_STYLES } from "./styles_calculators.ts";

import { formatInteger } from "../../../shared/format.ts";
import type { TentContext } from "../../../types.ts";
import {
  renderDliChartSvg,
  renderNightSpikeChartSvg,
  renderVpdHeatmapSvg,
} from "../charts_calculators.ts";
import { type CalcSliderKey, VALID_CALC_KINDS } from "../constants.ts";
import { computeCalculatorState, fmtNum, pctSuffix } from "../physics.ts";
import type {
  BadgeState,
  CalculatorInputs,
  CalculatorKey,
  DliCalcMode,
  FieldGuideLocale,
  LiveTentReading,
} from "../types.ts";

export { type CalcSliderKey, VALID_CALC_KINDS };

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
    <span id=${id} class="badge calc-status-pill ${state.cls}">
      <ha-icon icon=${_statusIcon(state.cls)} aria-hidden="true"></ha-icon>
      <span>${state.text}</span>
    </span>
  `;
}

export interface CalculatorsTabCallbacks {
  onSelectCalcKind: (kind: CalculatorKey) => void;
  onSliderInput: (key: CalcSliderKey, value: number) => void;
  onSelectDliMode: (mode: DliCalcMode) => void;
  onSelectHoursPreset: (hours: number) => void;
  onResetLive: () => void;
  onEditDayBasis: () => void;
}

export interface CalculatorsTabArgs {
  loc: FieldGuideLocale;
  calcKind: CalculatorKey;
  inputs: CalculatorInputs;
  activeCtx: TentContext | null;
  hasLive: boolean;
  calcDirty: boolean;
  live: LiveTentReading | null;
  callbacks: CalculatorsTabCallbacks;
}

export function renderCalculatorsTab({
  loc,
  calcKind,
  inputs,
  activeCtx,
  hasLive,
  calcDirty,
  live,
  callbacks,
}: CalculatorsTabArgs): TemplateResult {
  const t = loc.ui;
  const st = computeCalculatorState(inputs, loc, activeCtx);
  const { sep, isRev, metrics: m, mix } = st;
  const pct = pctSuffix(sep);
  const tentName = activeCtx?.name || null;
  const activeCalc: CalculatorKey = VALID_CALC_KINDS.includes(calcKind) ? calcKind : "dli";

  const onNumInput = (key: CalcSliderKey) => (ev: Event) => {
    const el = ev.target as HTMLInputElement | null;
    if (!el || el.value.trim() === "") return;
    const val = Number(el.value);
    if (Number.isFinite(val)) callbacks.onSliderInput(key, val);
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
                    @click=${() => callbacks.onResetLive()}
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
                  @click=${() => callbacks.onSelectDliMode("ppfd_to_dli")}
                >
                  ${t.calc_mode_ppfd}
                </button>
                <button
                  type="button"
                  class="kc-seg-btn ${isRev ? "is-active" : ""}"
                  aria-pressed=${isRev ? "true" : "false"}
                  data-dlimode="dli_to_ppfd"
                  @click=${() => callbacks.onSelectDliMode("dli_to_ppfd")}
                >
                  ${t.calc_mode_dli}
                </button>
              </div>
            </div>

            ${
              isRev
                ? html`
                    <div class="calc-slider-group">
                      <label class="slider-row" for="in-target-dli">
                        <span class="slider-label">${t.calc_target_dli}</span>
                        <strong class="slider-val" id="out-target-dli">
                          ${fmtNum(inputs.targetDli, sep, 0)} mol/m²/d
                        </strong>
                      </label>
                      <input
                        class="calc-range"
                        id="in-target-dli"
                        type="range"
                        min="10"
                        max="60"
                        step="1"
                        .value=${String(inputs.targetDli)}
                        @input=${onNumInput("targetDli")}
                      />
                    </div>
                  `
                : html`
                    <div class="calc-slider-group">
                      <label class="slider-row" for="in-ppfd">
                        <span class="slider-label">${t.calc_ppfd}</span>
                        <strong class="slider-val" id="out-ppfd">
                          ${formatInteger(inputs.ppfd, loc.number_locale)}\u00a0µmol/m²/s
                        </strong>
                      </label>
                      <input
                        class="calc-range"
                        id="in-ppfd"
                        type="range"
                        min="100"
                        max="1400"
                        step="10"
                        .value=${String(inputs.ppfd)}
                        @input=${onNumInput("ppfd")}
                      />
                    </div>
                  `
            }

            <div class="calc-slider-group">
              <label class="slider-row" for="in-hours">
                <span class="slider-label">${t.calc_hours}</span>
                <strong class="slider-val" id="out-hours">${fmtNum(inputs.hours, sep)} h</strong>
              </label>
              <input
                class="calc-range"
                id="in-hours"
                type="range"
                min="6"
                max="24"
                step="1"
                .value=${String(inputs.hours)}
                @input=${onNumInput("hours")}
              />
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
                      @click=${() => callbacks.onSelectHoursPreset(hrs)}
                    >
                      ${label}
                    </button>
                  `;
                })}
              </div>
            </div>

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
              ${_renderStatusPill("out-dli-badge", st.dliState)}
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
            <div class="calc-slider-group">
              <label class="slider-row" for="in-air-temp">
                <span class="slider-label">${t.calc_air_temp}</span>
                <strong class="slider-val" id="out-air-temp">
                  ${fmtNum(inputs.airTemp, sep, 1)} °C
                </strong>
              </label>
              <input
                class="calc-range"
                id="in-air-temp"
                type="range"
                min="14"
                max="34"
                step="0.5"
                .value=${String(inputs.airTemp)}
                @input=${onNumInput("airTemp")}
              />
            </div>

            <div class="calc-slider-group">
              <label class="slider-row" for="in-rh">
                <span class="slider-label">${t.calc_rh}</span>
                <strong class="slider-val" id="out-rh">${inputs.rh}${pct}</strong>
              </label>
              <input
                class="calc-range"
                id="in-rh"
                type="range"
                min="30"
                max="85"
                step="1"
                .value=${String(inputs.rh)}
                @input=${onNumInput("rh")}
              />
            </div>

            <div class="calc-slider-group">
              <div class="slider-row ${t.calc_leaf_offset_tip ? "has-tooltip" : ""}">
                <span class="slider-label calc-tip-label">
                  <label for="in-leaf-offset">${t.calc_leaf_offset}</label>
                  ${
                    t.calc_leaf_offset_tip
                      ? html`<kc-tooltip
                          label=${t.calc_leaf_offset}
                          text=${t.calc_leaf_offset_tip}
                        ></kc-tooltip>`
                      : nothing
                  }
                </span>
                <strong class="slider-val" id="out-leaf-offset">
                  ${inputs.leafOffset > 0 ? "+" : ""}${fmtNum(inputs.leafOffset, sep, 1)} °C
                </strong>
              </div>
              <input
                class="calc-range"
                id="in-leaf-offset"
                type="range"
                min="-3"
                max="1"
                step="0.5"
                .value=${String(inputs.leafOffset)}
                @input=${onNumInput("leafOffset")}
              />
            </div>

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
                @click=${() => callbacks.onEditDayBasis()}
              >
                <span>${t.calc_night_basis_edit}</span>
                <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
              </button>
            </div>

            <div class="calc-slider-group">
              <label class="slider-row" for="in-night-temp">
                <span class="slider-label">${t.calc_night_temp}</span>
                <strong class="slider-val" id="out-night-temp">
                  ${fmtNum(inputs.nightTemp, sep, 1)} °C
                </strong>
              </label>
              <input
                class="calc-range"
                id="in-night-temp"
                type="range"
                min="14"
                max="26"
                step="0.5"
                .value=${String(inputs.nightTemp)}
                @input=${onNumInput("nightTemp")}
              />
            </div>

            <div class="calc-slider-group">
              <label class="slider-row" for="in-room-temp">
                <span class="slider-label">${t.calc_room_temp}</span>
                <strong class="slider-val" id="out-room-temp">
                  ${fmtNum(inputs.roomTemp, sep, 1)} °C
                </strong>
              </label>
              <input
                class="calc-range"
                id="in-room-temp"
                type="range"
                min="12"
                max="30"
                step="0.5"
                .value=${String(inputs.roomTemp)}
                @input=${onNumInput("roomTemp")}
              />
            </div>

            <div class="calc-slider-group">
              <label class="slider-row" for="in-room-rh">
                <span class="slider-label">${t.calc_room_rh}</span>
                <strong class="slider-val" id="out-room-rh">${inputs.roomRh}${pct}</strong>
              </label>
              <input
                class="calc-range"
                id="in-room-rh"
                type="range"
                min="25"
                max="85"
                step="1"
                .value=${String(inputs.roomRh)}
                @input=${onNumInput("roomRh")}
              />
            </div>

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

            <div class="calc-slider-group">
              <label class="slider-row" for="in-ec">
                <span class="slider-label">${t.calc_ec_in}</span>
                <strong class="slider-val" id="out-ec">${fmtNum(inputs.ecVal, sep, 2)} mS/cm</strong>
              </label>
              <input
                class="calc-range"
                id="in-ec"
                type="range"
                min="0"
                max="3.2"
                step="0.05"
                .value=${String(inputs.ecVal)}
                @input=${onNumInput("ecVal")}
              />
            </div>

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

            <div class="calc-slider-group">
              <label class="slider-row" for="in-tap-ec">
                <span class="slider-label">${t.calc_tap_ec}</span>
                <strong class="slider-val" id="out-tap-ec">
                  ${fmtNum(inputs.tapEc, sep, 2)} mS/cm
                </strong>
              </label>
              <input
                class="calc-range"
                id="in-tap-ec"
                type="range"
                min="0.1"
                max="1.5"
                step="0.05"
                .value=${String(inputs.tapEc)}
                @input=${onNumInput("tapEc")}
              />
            </div>

            <div class="calc-slider-group">
              <label class="slider-row" for="in-base-ec">
                <span class="slider-label">${t.calc_base_ec}</span>
                <strong class="slider-val" id="out-base-ec">
                  ${fmtNum(inputs.baseEc, sep, 2)} mS/cm
                </strong>
              </label>
              <input
                class="calc-range"
                id="in-base-ec"
                type="range"
                min="0.05"
                max="0.8"
                step="0.05"
                .value=${String(inputs.baseEc)}
                @input=${onNumInput("baseEc")}
              />
            </div>

            <div class="calc-slider-group">
              <label class="slider-row" for="in-mix-l">
                <span class="slider-label">${t.calc_volume_l}</span>
                <strong class="slider-val" id="out-mix-l">${inputs.mixLiters} L</strong>
              </label>
              <input
                class="calc-range"
                id="in-mix-l"
                type="range"
                min="1"
                max="100"
                step="1"
                .value=${String(inputs.mixLiters)}
                @input=${onNumInput("mixLiters")}
              />
            </div>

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
              @click=${() => callbacks.onSelectCalcKind(item.key)}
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
