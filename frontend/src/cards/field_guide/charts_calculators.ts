/**
 * Pure Lit inline SVG chart renderers for the Field Guide Calculators tab:
 * 1. Interactive 2D Leaf-VPD heatmap (Air Temp x RH at selected leaf offset) with crosshair
 * 2. DLI target-zone bar & Night-Spike / Air-Exchange (g/m³) visualizers
 *
 * Rendered exclusively via Lit `html`/`svg` tagged templates (zero raw DOM sinks).
 */

import { html, nothing, type SVGTemplateResult, svg, type TemplateResult } from "lit";

import type { NumberBand } from "../../types.ts";
import { CALC_SLIDER_SPECS } from "./constants.ts";
import {
  calcMetrics,
  classifyVpdZone,
  fmtNum,
  intakeTone,
  nightSpikeTone,
  pctSuffix,
  type StatusTone,
  type VpdZoneKey,
} from "./physics.ts";
import {
  type ChartLegendItem,
  clamp,
  renderChartLegend,
  svgLiveRing,
  svgValueTag,
} from "./primitives.ts";
import type { FieldGuideUiStrings } from "./types.ts";

type UiStringKey = {
  [K in keyof FieldGuideUiStrings]: FieldGuideUiStrings[K] extends string ? K : never;
}[keyof FieldGuideUiStrings];

// Lower domain bound of the Alduchov-Eskridge Magnus-Tetens SVP formula (matches physics.ts).
const _MAGNUS_MIN_TEMP_C = -243.04;

// WCAG 2.1 AA contrast-safe tokens across HA Light, HA Dark, and unthemed Light cards.
const _COLOR_PRIMARY = "var(--kc-primary-icon, #0d7db0)";
const _COLOR_TEXT = "var(--primary-text-color, #212121)";
const _COLOR_MUTED = "var(--kc-text-muted, var(--secondary-text-color, #5a5a5a))";
const _COLOR_SURFACE =
  "var(--kc-surface-card, var(--ha-card-background, var(--card-background-color, #fff)))";
const _COLOR_DIVIDER = "var(--kc-divider, var(--divider-color, rgba(127, 127, 127, 0.24)))";
const _COLOR_BORDER = "var(--kc-border-strong, var(--divider-color, rgba(127, 127, 127, 0.36)))";
const _COLOR_ERR_TEXT = "var(--fg-err-text, #a62820)";
const _DAY_BAR_FILL = "rgba(33, 150, 243, 0.58)";

function _createFrozenMap<K extends string, V>(
  entries: Readonly<Record<K, V>>,
): Readonly<Record<K, V>> {
  return Object.freeze(Object.assign(Object.create(null) as Record<K, V>, entries));
}

const _VPD_ZONE_FILLS = _createFrozenMap<VpdZoneKey, string>({
  low: "rgba(244, 67, 54, 0.34)",
  propagation: "rgba(0, 188, 212, 0.32)",
  seedling: "rgba(33, 150, 243, 0.32)",
  veg: "rgba(76, 175, 80, 0.36)",
  flower: "rgba(0, 150, 136, 0.38)",
  high: "rgba(255, 152, 0, 0.36)",
});

const _BAR_TONE_FILLS = _createFrozenMap<StatusTone, string>({
  "badge-ok": "rgba(76, 175, 80, 0.72)",
  "badge-info": "rgba(33, 150, 243, 0.72)",
  "badge-warn": "rgba(255, 152, 0, 0.72)",
  "badge-danger": "rgba(244, 67, 54, 0.72)",
  "badge-soft": "rgba(127, 127, 127, 0.55)",
});

const _VPD_T_MIN = CALC_SLIDER_SPECS.airTemp.min;
const _VPD_T_MAX = CALC_SLIDER_SPECS.airTemp.max;
const _VPD_RH_MIN = CALC_SLIDER_SPECS.rh.min;
const _VPD_RH_MAX = CALC_SLIDER_SPECS.rh.max;
const _VPD_X_TICKS: readonly number[] = Object.freeze(
  Array.from({ length: 6 }, (_, idx) =>
    Math.round(_VPD_T_MIN + ((_VPD_T_MAX - _VPD_T_MIN) * idx) / 5),
  ),
);
const _VPD_Y_TICKS: readonly number[] = Object.freeze([_VPD_RH_MIN, 50, 70, _VPD_RH_MAX]);

const _DLI_MAX = CALC_SLIDER_SPECS.targetDli.max;
const _DLI_ZONES: readonly {
  readonly from: number;
  readonly to: number;
  readonly color: string;
  readonly label: string;
}[] = Object.freeze([
  Object.freeze({ from: 0, to: 6, color: "rgba(127, 127, 127, 0.24)", label: "<6" }),
  Object.freeze({ from: 6, to: 12, color: "rgba(0, 188, 212, 0.34)", label: "6–12" }),
  Object.freeze({ from: 12, to: 18, color: "rgba(33, 150, 243, 0.45)", label: "12–18" }),
  Object.freeze({ from: 18, to: 40, color: "rgba(76, 175, 80, 0.45)", label: "18–40" }),
  Object.freeze({ from: 40, to: 50, color: "rgba(0, 150, 136, 0.52)", label: "40–50" }),
  Object.freeze({ from: 50, to: _DLI_MAX, color: "rgba(255, 152, 0, 0.48)", label: "50+" }),
]);

function _isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function _cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _tText(
  t: Partial<FieldGuideUiStrings> | null | undefined,
  key: UiStringKey,
  fallback: string,
): string {
  if (!t || typeof t !== "object" || !Object.hasOwn(t, key)) {
    return fallback;
  }
  return _cleanText(t[key]) || fallback;
}

function _safeSep(sep: unknown): string {
  return sep === "," ? "," : ".";
}

export interface VpdHeatmapChartArgs {
  readonly airTemp: number;
  readonly rh: number;
  readonly leafOffset: number;
  readonly minDewSpreadC?: number;
  readonly sep?: string;
  readonly live?: { readonly temp: number | null; readonly rh: number | null } | null;
  readonly tentName?: string | null;
  readonly t?: Partial<FieldGuideUiStrings>;
}

/**
 * Interactive 2D Leaf-VPD Heatmap (Calculators tab -> VPD card)
 */
export function renderVpdHeatmapSvg({
  airTemp,
  rh,
  leafOffset,
  minDewSpreadC,
  sep = ".",
  live = null,
  tentName = null,
  t = {},
}: VpdHeatmapChartArgs): TemplateResult {
  const W = 360;
  const H = 180;
  const padL = 40;
  const padR = 12;
  const padT = 10;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const cols = 10;
  const rows = 11;
  const cellW = plotW / cols;
  const cellH = plotH / rows;
  const decimalSep = _safeSep(sep);
  const safeLeafOffset =
    _isFiniteNum(leafOffset) && _VPD_T_MIN + leafOffset > _MAGNUS_MIN_TEMP_C ? leafOffset : 0;

  const cells: SVGTemplateResult[] = [];
  const cellWStr = (cellW + 0.4).toFixed(1);
  const cellHStr = (cellH + 0.4).toFixed(1);
  for (let r = 0; r < rows; r++) {
    const cellRh = _VPD_RH_MAX - (r + 0.5) * ((_VPD_RH_MAX - _VPD_RH_MIN) / rows);
    for (let c = 0; c < cols; c++) {
      const cellT = _VPD_T_MIN + (c + 0.5) * ((_VPD_T_MAX - _VPD_T_MIN) / cols);
      const m = calcMetrics(cellT, cellRh, safeLeafOffset);
      const x = (padL + c * cellW).toFixed(1);
      const y = (padT + r * cellH).toFixed(1);
      // Overlap cells by 0.4 px to eliminate anti-aliased hairline seams at fractional DPI.
      cells.push(
        svg`<rect x=${x} y=${y} width=${cellWStr} height=${cellHStr} fill=${_VPD_ZONE_FILLS[classifyVpdZone(m.leafVpd, m.spreadC, minDewSpreadC)]} />`,
      );
    }
  }

  const xOfT = (val: number): number =>
    padL + ((clamp(val, _VPD_T_MIN, _VPD_T_MAX) - _VPD_T_MIN) / (_VPD_T_MAX - _VPD_T_MIN)) * plotW;
  const yOfRh = (val: number): number =>
    padT +
    (1 - (clamp(val, _VPD_RH_MIN, _VPD_RH_MAX) - _VPD_RH_MIN) / (_VPD_RH_MAX - _VPD_RH_MIN)) *
      plotH;

  const pct = pctSuffix(decimalSep);
  const xTicks = _VPD_X_TICKS.map(
    (tv) =>
      svg`<text x=${xOfT(tv).toFixed(1)} y=${H - 8} text-anchor="middle" font-size="10.5" fill=${_COLOR_MUTED}>${`${tv}\u00a0°C`}</text>`,
  );
  const yTicks = _VPD_Y_TICKS.map(
    (rv) =>
      svg`<text x=${padL - 6} y=${(yOfRh(rv) + 3.5).toFixed(1)} text-anchor="end" font-size="10.5" fill=${_COLOR_MUTED}>${`${rv}${pct}`}</text>`,
  );

  const liveLabel = _cleanText(tentName) || _tText(t, "chart_live_marker", "Live");
  const simLabel = _tText(t, "chart_sim_marker", "Simulation");
  let liveDot: SVGTemplateResult | typeof nothing = nothing;
  const liveTemp = live?.temp;
  const liveRh = live?.rh;
  const hasLivePoint = _isFiniteNum(liveTemp) && _isFiniteNum(liveRh);
  if (hasLivePoint) {
    const liveTip = `${liveLabel}: ${fmtNum(liveTemp, decimalSep, 1)} °C / ${fmtNum(liveRh, decimalSep, 0)}${pct}`;
    liveDot = svgLiveRing(xOfT(liveTemp), yOfRh(liveRh), 5.5, liveTip);
  }

  const hasSimPoint =
    _isFiniteNum(airTemp) &&
    _isFiniteNum(rh) &&
    airTemp > _MAGNUS_MIN_TEMP_C &&
    _isFiniteNum(airTemp + safeLeafOffset) &&
    airTemp + safeLeafOffset > _MAGNUS_MIN_TEMP_C;

  let tagText = "—";
  let simCrosshair: SVGTemplateResult | typeof nothing = nothing;
  let simMarker: SVGTemplateResult | typeof nothing = nothing;
  let simAria = "";
  if (hasSimPoint) {
    const displayRh = clamp(rh, 0, 100);
    const cx = xOfT(airTemp);
    const cy = yOfRh(rh);
    const cxStr = cx.toFixed(1);
    const cyStr = cy.toFixed(1);
    const cur = calcMetrics(airTemp, rh, safeLeafOffset);
    tagText = `${fmtNum(cur.leafVpd, decimalSep, 2)} kPa`;
    const pillW = Math.max(58, Math.min(plotW - 12, Math.ceil(tagText.length * 6.2 + 8)));
    const pillH = 18;
    const rawPillX = cx + 9 + pillW > W - padR ? cx - 9 - pillW : cx + 9;
    const pillX = clamp(rawPillX, padL + 2, W - padR - pillW - 2);
    const pillY = clamp(cy - pillH / 2, padT + 2, padT + plotH - pillH - 2);
    simAria = ` (${fmtNum(airTemp, decimalSep, 1)} °C, ${fmtNum(displayRh, decimalSep, 0)}${pct})`;
    simCrosshair = svg`
      <line x1=${cxStr} y1=${padT} x2=${cxStr} y2=${padT + plotH} stroke=${_COLOR_TEXT} stroke-opacity="0.55" stroke-width="1" stroke-dasharray="3 2" />
      <line x1=${padL} y1=${cyStr} x2=${padL + plotW} y2=${cyStr} stroke=${_COLOR_TEXT} stroke-opacity="0.55" stroke-width="1" stroke-dasharray="3 2" />
    `;
    simMarker = svg`
      <circle cx=${cxStr} cy=${cyStr} r="5.8" fill=${_COLOR_SURFACE} stroke=${_COLOR_PRIMARY} stroke-width="2.4" />
      <circle cx=${cxStr} cy=${cyStr} r="2.2" fill=${_COLOR_PRIMARY} />
      ${svgValueTag({
        x: pillX,
        y: pillY,
        width: pillW,
        height: pillH,
        textY: pillY + 12.5,
        label: tagText,
        rx: 4,
        fontSize: 10,
        fillOpacity: 0.94,
        stroke: true,
      })}
    `;
  }

  const zoneLegendItems: ChartLegendItem[] = [
    { color: "rgba(244, 67, 54, 0.62)", label: _tText(t, "chart_vpd_low", "<0.3") },
    { color: "rgba(0, 188, 212, 0.62)", label: _tText(t, "chart_vpd_propagation", "0.3–0.6") },
    { color: "rgba(33, 150, 243, 0.62)", label: _tText(t, "chart_vpd_seedling", "0.6–0.8") },
    { color: "rgba(76, 175, 80, 0.66)", label: _tText(t, "chart_vpd_veg", "0.8–1.2") },
    { color: "rgba(0, 150, 136, 0.68)", label: _tText(t, "chart_vpd_flower", "1.2–1.6") },
    { color: "rgba(255, 152, 0, 0.66)", label: _tText(t, "chart_vpd_high", ">1.6") },
  ];
  const markerLegendItems: ChartLegendItem[] = [
    ...(hasSimPoint ? [{ color: _COLOR_PRIMARY, label: simLabel, dot: true }] : []),
    ...(hasLivePoint ? [{ color: _COLOR_TEXT, label: liveLabel, ring: true }] : []),
  ];
  const legendTpl = renderChartLegend([...zoneLegendItems, ...markerLegendItems]);

  const title = _tText(t, "chart_vpd_map_title", "Leaf VPD map");
  const ariaParts = [`${title}: ${tagText}${simAria}`];
  if (hasLivePoint) {
    ariaParts.push(
      `${liveLabel}: ${fmtNum(liveTemp, decimalSep, 1)} °C, ${fmtNum(liveRh, decimalSep, 0)}${pct}`,
    );
  }

  return html`
    <div class="chart-box chart-box-compact">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${title}</span>
        <span class="calc-chart-val">${tagText}</span>
      </div>
      <svg
        class="guide-svg-chart"
        viewBox=${`0 0 ${W} ${H}`}
        role="img"
        aria-label=${ariaParts.join(" · ")}
        focusable="false"
      >
        ${svg`
          <rect x=${padL} y=${padT} width=${plotW} height=${plotH} rx="4" fill="none" stroke=${_COLOR_BORDER} />
          ${cells}
          ${simCrosshair}
          ${liveDot}
          ${simMarker}
          ${xTicks}
          ${yTicks}
        `}
      </svg>
      ${legendTpl}
    </div>
  `;
}

export interface DliChartArgs {
  readonly dli: number;
  readonly targetBand?: NumberBand | null;
  readonly liveDli?: number | null;
  readonly tentName?: string | null;
  readonly sep?: string;
  readonly t?: Partial<FieldGuideUiStrings>;
}

// Unique per-render clipPath IDs prevent SVG reference collisions across multiple card instances.
let _dliClipSeq = 0;

/**
 * DLI Target Band Bar (Calculators tab -> DLI card)
 */
export function renderDliChartSvg({
  dli,
  targetBand = null,
  liveDli = null,
  tentName = null,
  sep = ".",
  t = {},
}: DliChartArgs): TemplateResult {
  const W = 360;
  const H = 56;
  const padL = 10;
  const padR = 10;
  const barY = 12;
  const barH = 18;
  const plotW = W - padL - padR;
  const decimalSep = _safeSep(sep);
  const xAt = (v: number): number => padL + (clamp(v, 0, _DLI_MAX) / _DLI_MAX) * plotW;

  const rects = _DLI_ZONES.map((z) => {
    const x = xAt(z.from);
    const w = xAt(z.to) - x;
    return svg`<rect x=${x.toFixed(1)} y=${barY} width=${w.toFixed(1)} height=${barH} fill=${z.color} />`;
  });

  const hasTargetBand =
    Array.isArray(targetBand) &&
    targetBand.length >= 2 &&
    _isFiniteNum(targetBand[0]) &&
    _isFiniteNum(targetBand[1]);
  const targetBandLabel = _tText(t, "chart_target_band", "Target band");
  let tentHighlight: SVGTemplateResult | typeof nothing = nothing;
  let bandStr = "";
  if (hasTargetBand) {
    const bandLo = Math.max(0, Math.min(targetBand[0], targetBand[1]));
    const bandHi = Math.max(0, Math.max(targetBand[0], targetBand[1]));
    const tx1 = xAt(bandLo);
    const tx2 = xAt(bandHi);
    const bandW = Math.max(4, tx2 - tx1);
    const bandX = Math.min(tx1, padL + plotW - bandW);
    bandStr = `${fmtNum(bandLo, decimalSep, 0)}–${fmtNum(bandHi, decimalSep, 0)}`;
    tentHighlight = svg`<rect x=${bandX.toFixed(1)} y=${barY - 3} width=${bandW.toFixed(1)} height=${barH + 6} rx="4" fill="none" stroke=${_COLOR_PRIMARY} stroke-width="2" />`;
  }

  const liveLabel = _cleanText(tentName) || _tText(t, "chart_live_marker", "Live");
  const simLabel = _tText(t, "chart_sim_marker", "Simulation");
  let liveMark: SVGTemplateResult | typeof nothing = nothing;
  const hasLiveDli = _isFiniteNum(liveDli);
  const safeLiveDli = hasLiveDli ? Math.max(0, liveDli) : 0;
  if (hasLiveDli) {
    // Keep the dashed live ring comfortably inside the rounded bar ends even near 0 or _DLI_MAX.
    const lx = clamp(xAt(safeLiveDli), padL + 7, padL + plotW - 7);
    liveMark = svgLiveRing(
      lx,
      barY + barH / 2,
      5,
      `${liveLabel}: ${fmtNum(safeLiveDli, decimalSep, 1)} mol/m²/d`,
    );
  }

  const hasDli = _isFiniteNum(dli);
  const safeDli = hasDli ? Math.max(0, dli) : 0;
  const valStr = hasDli ? `${fmtNum(safeDli, decimalSep, 1)} mol/m²/d` : "—";
  let simMarker: SVGTemplateResult | typeof nothing = nothing;
  if (hasDli) {
    const mxStr = clamp(xAt(safeDli), padL + 6, padL + plotW - 6).toFixed(1);
    simMarker = svg`
      <line x1=${mxStr} y1=${barY - 3} x2=${mxStr} y2=${barY + barH + 3} stroke=${_COLOR_SURFACE} stroke-width="4" stroke-linecap="round" />
      <line x1=${mxStr} y1=${barY - 2} x2=${mxStr} y2=${barY + barH + 2} stroke=${_COLOR_TEXT} stroke-width="2" stroke-linecap="round" />
      <circle cx=${mxStr} cy=${barY + barH / 2} r="4.5" fill=${_COLOR_PRIMARY} stroke=${_COLOR_SURFACE} stroke-width="2" />
    `;
  }

  let dliLegend: TemplateResult | typeof nothing = nothing;
  if (hasTargetBand || hasLiveDli) {
    const items: ChartLegendItem[] = [];
    if (hasDli) {
      items.push({ color: _COLOR_PRIMARY, label: simLabel, dot: true });
    }
    if (hasTargetBand) {
      items.push({
        color: _COLOR_PRIMARY,
        label: `${targetBandLabel} (${bandStr})`,
        outline: true,
      });
    }
    if (hasLiveDli) {
      items.push({
        color: _COLOR_TEXT,
        label: `${liveLabel} (${fmtNum(safeLiveDli, decimalSep, 1)})`,
        ring: true,
      });
    }
    dliLegend = renderChartLegend(items);
  }

  const clipId = `dli-bar-clip-${++_dliClipSeq}`;
  const title = _tText(t, "chart_dli_band_title", "DLI target band");
  const ariaParts = [`${title}: ${valStr}`];
  if (hasTargetBand) ariaParts.push(`${targetBandLabel} ${bandStr}`);
  if (hasLiveDli) ariaParts.push(`${liveLabel} ${fmtNum(safeLiveDli, decimalSep, 1)} mol/m²/d`);

  return html`
    <div class="chart-box chart-box-compact">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${title}</span>
        <span class="calc-chart-val">${valStr}</span>
      </div>
      <svg
        class="guide-svg-chart"
        viewBox=${`0 0 ${W} ${H}`}
        role="img"
        aria-label=${ariaParts.join(" · ")}
        focusable="false"
      >
        ${svg`
          <defs>
            <clipPath id=${clipId}><rect x=${padL} y=${barY} width=${plotW} height=${barH} rx="6" /></clipPath>
          </defs>
          <g clip-path=${`url(#${clipId})`}>${rects}</g>
          ${_DLI_ZONES.map((z) => {
            const cx = (xAt(z.from) + xAt(z.to)) / 2;
            return svg`<text x=${cx.toFixed(1)} y=${barY + barH + 16} text-anchor="middle" font-size="10.5" fill=${_COLOR_MUTED}>${z.label}</text>`;
          })}
          ${tentHighlight}
          ${liveMark}
          ${simMarker}
        `}
      </svg>
      ${dliLegend}
    </div>
  `;
}

export interface NightSpikeChartArgs {
  readonly dayRh: number;
  readonly nightRh: number;
  readonly tentAh: number;
  readonly roomAh: number;
  readonly sep?: string;
  readonly t?: Partial<FieldGuideUiStrings>;
}

/**
 * Night-Spike & Air-Exchange Visualizer (Calculators tab -> Night-Spike card)
 */
export function renderNightSpikeChartSvg({
  dayRh,
  nightRh,
  tentAh,
  roomAh,
  sep = ".",
  t = {},
}: NightSpikeChartArgs): TemplateResult {
  const W = 360;
  const H = 116;
  const topY = 20;
  const baseY = 92;
  const barAreaH = baseY - topY;
  const decimalSep = _safeSep(sep);

  const hasDayRh = _isFiniteNum(dayRh);
  const hasNightRh = _isFiniteNum(nightRh);
  const hasTentAh = _isFiniteNum(tentAh);
  const hasRoomAh = _isFiniteNum(roomAh);

  const safeDayRh = hasDayRh ? clamp(dayRh, 0, 100) : 0;
  const safeNightRh = hasNightRh ? clamp(nightRh, 0, 100) : 0;
  const safeTentAh = hasTentAh ? Math.max(0, tentAh) : 0;
  const safeRoomAh = hasRoomAh ? Math.max(0, roomAh) : 0;

  const yRh = (v: number): number => baseY - (clamp(v, 0, 100) / 100) * barAreaH;
  const dayColor = hasDayRh ? _DAY_BAR_FILL : _BAR_TONE_FILLS["badge-soft"];
  const nightColor = _BAR_TONE_FILLS[hasNightRh ? nightSpikeTone(safeNightRh) : "badge-soft"];
  const y70 = yRh(70);

  const rawPeakAh = Math.max(safeTentAh, safeRoomAh);
  const scaledPeakAh = rawPeakAh * 1.15;
  const maxAh = Math.max(20, Number.isFinite(scaledPeakAh) ? scaledPeakAh : rawPeakAh);
  const yAh = (v: number): number => baseY - (clamp(v, 0, maxAh) / maxAh) * barAreaH;
  const tentColor = hasTentAh ? _DAY_BAR_FILL : _BAR_TONE_FILLS["badge-soft"];
  const deltaAh = hasTentAh && hasRoomAh ? safeTentAh - safeRoomAh : Number.NaN;
  const roomColor = _BAR_TONE_FILLS[intakeTone(deltaAh)];

  const dayH = Math.max(2, baseY - yRh(safeDayRh));
  const nightH = Math.max(2, baseY - yRh(safeNightRh));
  const tentH = Math.max(2, baseY - yAh(safeTentAh));
  const roomH = Math.max(2, baseY - yAh(safeRoomAh));
  const dayY = baseY - dayH;
  const nightY = baseY - nightH;
  const tentY = baseY - tentH;
  const roomY = baseY - roomH;

  const pct = pctSuffix(decimalSep);
  const dayStr = hasDayRh ? `${fmtNum(safeDayRh, decimalSep, 0)}${pct}` : "—";
  const nightStr = hasNightRh ? `${fmtNum(safeNightRh, decimalSep, 0)}${pct}` : "—";
  const tentStr = hasTentAh ? fmtNum(safeTentAh, decimalSep, 1) : "—";
  const roomStr = hasRoomAh ? fmtNum(safeRoomAh, decimalSep, 1) : "—";
  const rhPanelTitle = _tText(t, "chart_night_rh_panel", "RH Spike (%)");
  const ahPanelTitle = _tText(t, "chart_ah_panel", "Abs. Humidity (g/m³)");
  const dayLbl = _tText(t, "chart_day_short", "Day");
  const nightLbl = _tText(t, "chart_night_short", "Night");
  const tentLbl = _tText(t, "chart_tent_short", "Tent");
  const roomLbl = _tText(t, "chart_room_short", "Room");
  const nightTitle = _tText(t, "chart_night_title", "Night RH spike and absolute humidity");
  const tentAria = hasTentAh ? `${tentStr} g/m³` : "—";
  const roomAria = hasRoomAh ? `${roomStr} g/m³` : "—";
  const ariaLabel = `${nightTitle}: ${dayLbl} ${dayStr}, ${nightLbl} ${nightStr}, ${tentLbl} ${tentAria}, ${roomLbl} ${roomAria}`;

  // Opaque card-bg halo behind left-panel value labels prevents the dashed 70% reference
  // line from ever striking through the digits when a bar sits near 55–68% RH.
  const rhValueTag = (
    cx: number,
    barTop: number,
    label: string,
  ): SVGTemplateResult | typeof nothing => {
    const ty = Math.max(13, barTop - 5);
    return svgValueTag({
      x: cx - 20,
      y: ty - 10.5,
      width: 40,
      height: 13.5,
      textY: ty,
      label,
      rx: 3,
      fontSize: 10.5,
      fillOpacity: 0.92,
    });
  };

  return html`
    <div class="chart-box chart-box-compact">
      <div class="calc-night-chart-heads">
        <span class="calc-chart-title">${rhPanelTitle}</span>
        <span class="calc-chart-title">${ahPanelTitle}</span>
      </div>
      <svg
        class="guide-svg-chart"
        viewBox=${`0 0 ${W} ${H}`}
        role="img"
        aria-label=${ariaLabel}
        focusable="false"
      >
        ${svg`
          <line x1="180" y1="6" x2="180" y2="108" stroke=${_COLOR_DIVIDER} stroke-width="1" />
          <line x1="10" y1=${y70.toFixed(1)} x2="172" y2=${y70.toFixed(1)} stroke=${_COLOR_ERR_TEXT} stroke-opacity="0.85" stroke-width="1.3" stroke-dasharray="3 2" />
          <text x="172" y=${(y70 - 4).toFixed(1)} text-anchor="end" font-size="9.5" font-weight="600" fill=${_COLOR_ERR_TEXT}>${`70${pct}`}</text>

          <rect x="28" y=${dayY.toFixed(1)} width="38" height=${dayH.toFixed(1)} rx="4" fill=${dayColor} />
          ${rhValueTag(47, dayY, dayStr)}
          <text x="47" y="108" text-anchor="middle" font-size="10.5" fill=${_COLOR_MUTED}>${dayLbl}</text>

          <rect x="94" y=${nightY.toFixed(1)} width="38" height=${nightH.toFixed(1)} rx="4" fill=${nightColor} />
          ${rhValueTag(113, nightY, nightStr)}
          <text x="113" y="108" text-anchor="middle" font-size="10.5" fill=${_COLOR_MUTED}>${nightLbl}</text>

          <rect x="218" y=${tentY.toFixed(1)} width="38" height=${tentH.toFixed(1)} rx="4" fill=${tentColor} />
          <text x="237" y=${Math.max(13, tentY - 5).toFixed(1)} text-anchor="middle" font-size="10.5" font-weight="700" fill=${_COLOR_TEXT}>${tentStr}</text>
          <text x="237" y="108" text-anchor="middle" font-size="10.5" fill=${_COLOR_MUTED}>${tentLbl}</text>

          <rect x="284" y=${roomY.toFixed(1)} width="38" height=${roomH.toFixed(1)} rx="4" fill=${roomColor} />
          <text x="303" y=${Math.max(13, roomY - 5).toFixed(1)} text-anchor="middle" font-size="10.5" font-weight="700" fill=${_COLOR_TEXT}>${roomStr}</text>
          <text x="303" y="108" text-anchor="middle" font-size="10.5" fill=${_COLOR_MUTED}>${roomLbl}</text>
        `}
      </svg>
    </div>
  `;
}
