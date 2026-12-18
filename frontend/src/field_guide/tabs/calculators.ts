/**
 * Lit template renderer for the Field Guide switchable Calculators tab.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import type {
  CalculatorInputs,
  CalculatorKey,
  DliCalcMode,
  FieldGuideLocale,
  LiveTentReading,
  TentContext,
} from "../../types.ts";
import { renderDliChartSvg, renderNightSpikeChartSvg, renderVpdHeatmapSvg } from "../charts.ts";
import { computeCalculatorState, fmtNum } from "../physics.ts";

export type CalcSliderKey = keyof Omit<CalculatorInputs, "dliMode">;

export const VALID_CALC_KINDS: readonly CalculatorKey[] = ["dli", "vpd", "night", "ec"];

export interface CalculatorsTabCallbacks {
  onSelectCalcKind: (kind: CalculatorKey) => void;
  onSliderInput: (key: CalcSliderKey, value: number) => void;
  onSelectDliMode: (mode: DliCalcMode) => void;
  onSelectHoursPreset: (hours: number) => void;
  onResetLive: () => void;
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
  const tentName = activeCtx?.name || null;
  const activeCalc: CalculatorKey = VALID_CALC_KINDS.includes(calcKind) ? calcKind : "dli";

  const onNumInput = (key: CalcSliderKey) => (ev: Event) => {
    const el = ev.target as HTMLInputElement | null;
    if (!el) return;
    const val = Number(el.value);
    if (Number.isFinite(val)) callbacks.onSliderInput(key, val);
  };

  const tentSuffix = activeCtx?.name ? ` (${activeCtx.name})` : "";

  const calcTabs: ReadonlyArray<{ key: CalculatorKey; label: string }> = [
    { key: "dli", label: t.calc_tabs?.dli || "☀️ PPFD ↔ DLI" },
    { key: "vpd", label: t.calc_tabs?.vpd || "🌡️ Leaf VPD & Dew Point" },
    { key: "night", label: t.calc_tabs?.night || "🌙 Night-Spike & Intake" },
    { key: "ec", label: t.calc_tabs?.ec || "💧 EC / PPM & RO Mix" },
  ];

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
      <div class="panel-card calc-single-panel" data-calc-panel="dli">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${t.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${!isRev ? "active" : ""}"
              aria-pressed=${!isRev ? "true" : "false"}
              data-dlimode="ppfd_to_dli"
              @click=${() => callbacks.onSelectDliMode("ppfd_to_dli")}
            >
              ${t.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${isRev ? "active" : ""}"
              aria-pressed=${isRev ? "true" : "false"}
              data-dlimode="dli_to_ppfd"
              @click=${() => callbacks.onSelectDliMode("dli_to_ppfd")}
            >
              ${t.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="preset-row">
              ${([12, 18, 20] as const).map((hrs) => {
                const label =
                  hrs === 12 ? t.calc_preset_12 : hrs === 18 ? t.calc_preset_18 : t.calc_preset_20;
                return html`
                  <button
                    type="button"
                    class="mini-btn ${inputs.hours === hrs ? "active" : ""}"
                    aria-pressed=${inputs.hours === hrs ? "true" : "false"}
                    data-hours=${hrs}
                    @click=${() => callbacks.onSelectHoursPreset(hrs)}
                  >
                    ${label}
                  </button>
                `;
              })}
            </div>
            ${
              isRev
                ? html`
                  <label class="slider-row" for="in-target-dli">
                    <span>${t.calc_target_dli}</span>
                    <strong id="out-target-dli">
                      ${fmtNum(inputs.targetDli, sep, 0)} mol/m²/d
                    </strong>
                  </label>
                  <input
                    id="in-target-dli"
                    type="range"
                    min="10"
                    max="60"
                    step="1"
                    .value=${String(inputs.targetDli)}
                    @input=${onNumInput("targetDli")}
                  />
                `
                : html`
                  <label class="slider-row" for="in-ppfd">
                    <span>${t.calc_ppfd}</span>
                    <strong id="out-ppfd">${inputs.ppfd}</strong>
                  </label>
                  <input
                    id="in-ppfd"
                    type="range"
                    min="100"
                    max="1400"
                    step="10"
                    .value=${String(inputs.ppfd)}
                    @input=${onNumInput("ppfd")}
                  />
                `
            }
            <label class="slider-row" for="in-hours">
              <span>${t.calc_hours}</span>
              <strong id="out-hours">${fmtNum(inputs.hours, sep)} h</strong>
            </label>
            <input
              id="in-hours"
              type="range"
              min="6"
              max="24"
              step="1"
              .value=${String(inputs.hours)}
              @input=${onNumInput("hours")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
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
                <div class="metric-label">${t.calc_lux_est}</div>
                <div class="metric-value" id="out-lux">${st.luxStr} <small>lx</small></div>
              </div>
            </div>
            <div class="status-row">
              <span id="out-dli-badge" class="badge ${st.dliState.cls}">
                ${st.dliState.text}
              </span>
              ${
                st.dliTentBadge
                  ? html`<span id="out-dli-tent-badge" class="badge ${st.dliTentBadge.cls}">
                    ${st.dliTentBadge.text}
                  </span>`
                  : nothing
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
      <div class="panel-card calc-single-panel" data-calc-panel="vpd">
        <div class="panel-title">${t.calc_vpd_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-air-temp">
              <span>${t.calc_air_temp}</span>
              <strong id="out-air-temp">${fmtNum(inputs.airTemp, sep, 1)} °C</strong>
            </label>
            <input
              id="in-air-temp"
              type="range"
              min="14"
              max="34"
              step="0.5"
              .value=${String(inputs.airTemp)}
              @input=${onNumInput("airTemp")}
            />
            <label class="slider-row" for="in-rh">
              <span>${t.calc_rh}</span>
              <strong id="out-rh">${inputs.rh}%</strong>
            </label>
            <input
              id="in-rh"
              type="range"
              min="30"
              max="85"
              step="1"
              .value=${String(inputs.rh)}
              @input=${onNumInput("rh")}
            />
            <label class="slider-row" for="in-leaf-offset">
              <span>${t.calc_leaf_offset}</span>
              <strong id="out-leaf-offset">
                ${inputs.leafOffset > 0 ? "+" : ""}${fmtNum(inputs.leafOffset, sep, 1)} °C
              </strong>
            </label>
            <input
              id="in-leaf-offset"
              type="range"
              min="-3"
              max="1"
              step="0.5"
              .value=${String(inputs.leafOffset)}
              @input=${onNumInput("leafOffset")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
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
              <span id="out-vpd-badge" class="badge ${st.vpdState.cls}">
                ${st.vpdState.text}
              </span>
              <span id="out-mold-badge" class="badge ${st.moldState.cls}">
                ${st.moldState.text}
              </span>
              ${
                st.vpdTentBadge
                  ? html`<span id="out-vpd-tent-badge" class="badge ${st.vpdTentBadge.cls}">
                    ${st.vpdTentBadge.text}
                  </span>`
                  : nothing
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
      <div class="panel-card calc-single-panel" data-calc-panel="night">
        <div class="panel-title">${t.calc_night_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-night-temp">
              <span>${t.calc_night_temp}</span>
              <strong id="out-night-temp">${fmtNum(inputs.nightTemp, sep, 1)} °C</strong>
            </label>
            <input
              id="in-night-temp"
              type="range"
              min="14"
              max="26"
              step="0.5"
              .value=${String(inputs.nightTemp)}
              @input=${onNumInput("nightTemp")}
            />
            <label class="slider-row" for="in-room-temp">
              <span>${t.calc_room_temp}</span>
              <strong id="out-room-temp">${fmtNum(inputs.roomTemp, sep, 1)} °C</strong>
            </label>
            <input
              id="in-room-temp"
              type="range"
              min="12"
              max="30"
              step="0.5"
              .value=${String(inputs.roomTemp)}
              @input=${onNumInput("roomTemp")}
            />
            <label class="slider-row" for="in-room-rh">
              <span>${t.calc_room_rh}</span>
              <strong id="out-room-rh">${inputs.roomRh}%</strong>
            </label>
            <input
              id="in-room-rh"
              type="range"
              min="25"
              max="85"
              step="1"
              .value=${String(inputs.roomRh)}
              @input=${onNumInput("roomRh")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${t.calc_night_rh_out}</div>
                <div class="metric-value" id="out-night-rh">
                  ${fmtNum(st.nightRh, sep, 1)} <small>%</small>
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
              <span id="out-night-badge" class="badge ${st.nightState.cls}">
                ${st.nightState.text}
              </span>
              <span id="out-intake-badge" class="badge ${st.intakeState.cls}">
                ${st.intakeState.text}
              </span>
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
      <div class="panel-card calc-single-panel" data-calc-panel="ec">
        <div class="panel-title">${t.calc_ec_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="result-subhead" style="margin-top: 0;">
              ${t.calc_ec_ppm_heading || "EC ↔ PPM Converter"}
            </div>
            <label class="slider-row" for="in-ec">
              <span>${t.calc_ec_in}</span>
              <strong id="out-ec">${fmtNum(inputs.ecVal, sep, 2)} mS/cm</strong>
            </label>
            <input
              id="in-ec"
              type="range"
              min="0"
              max="3.2"
              step="0.05"
              .value=${String(inputs.ecVal)}
              @input=${onNumInput("ecVal")}
            />
            <div
              class="metric-grid"
              style="grid-template-columns: repeat(3, minmax(0, 1fr));"
            >
              <div class="metric-tile">
                <div class="metric-label">PPM 500</div>
                <div class="metric-value" id="out-ppm-500">${st.ppm500}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">PPM 640</div>
                <div class="metric-value" id="out-ppm-640">${st.ppm640}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">PPM 700</div>
                <div class="metric-value" id="out-ppm-700">${st.ppm700}</div>
              </div>
            </div>
          </div>
          <div class="calc-visual">
            <div class="result-subhead" style="margin-top: 0;">
              ${t.calc_ec_mix_heading || "Tap / RO Water Mix"}
            </div>
            <label class="slider-row" for="in-tap-ec">
              <span>${t.calc_tap_ec}</span>
              <strong id="out-tap-ec">${fmtNum(inputs.tapEc, sep, 2)} mS/cm</strong>
            </label>
            <input
              id="in-tap-ec"
              type="range"
              min="0.1"
              max="1.5"
              step="0.05"
              .value=${String(inputs.tapEc)}
              @input=${onNumInput("tapEc")}
            />
            <label class="slider-row" for="in-base-ec">
              <span>${t.calc_base_ec}</span>
              <strong id="out-base-ec">${fmtNum(inputs.baseEc, sep, 2)} mS/cm</strong>
            </label>
            <input
              id="in-base-ec"
              type="range"
              min="0.05"
              max="0.8"
              step="0.05"
              .value=${String(inputs.baseEc)}
              @input=${onNumInput("baseEc")}
            />
            <label class="slider-row" for="in-mix-l">
              <span>${t.calc_volume_l}</span>
              <strong id="out-mix-l">${inputs.mixLiters} L</strong>
            </label>
            <input
              id="in-mix-l"
              type="range"
              min="1"
              max="100"
              step="1"
              .value=${String(inputs.mixLiters)}
              @input=${onNumInput("mixLiters")}
            />
            <div class="mix-ratio-bar" aria-hidden="true">
              <div class="mix-seg-tap" style=${`width: ${tapPct}%`}>
                ${tapPct >= 18 ? `${tapPct}%` : ""}
              </div>
              <div class="mix-seg-ro" style=${`width: ${roPct}%`}>
                ${roPct >= 18 ? `${roPct}%` : ""}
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
              <span id="out-mix-badge" class="badge badge-ok">${st.mixNote}</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  return html`
    <div class="calc-toolbar" data-calc-toolbar>
      <div class="calc-subnav" role="group" aria-label=${t.tabs.calculators || "Calculators"}>
        ${calcTabs.map(
          (item) => html`
            <button
              type="button"
              class="pill ${activeCalc === item.key ? "active" : ""}"
              aria-pressed=${activeCalc === item.key ? "true" : "false"}
              data-calc=${item.key}
              @click=${() => callbacks.onSelectCalcKind(item.key)}
            >
              ${item.label}
            </button>
          `,
        )}
      </div>
      ${
        hasLive && calcDirty
          ? html`
            <button
              type="button"
              class="mini-btn"
              id="btn-reset-live"
              @click=${() => callbacks.onResetLive()}
            >
              ↺ ${t.calc_reset_live || "Reset to live values"}${tentSuffix}
            </button>
          `
          : nothing
      }
    </div>
    ${activePanelTpl}
  `;
}
