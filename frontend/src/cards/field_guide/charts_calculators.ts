/**
 * Pure inline SVG chart renderers for the Field Guide Calculators tab:
 * 1. Interactive 2D Leaf-VPD heatmap (Air Temp x RH at selected leaf offset) with crosshair
 * 2. DLI target-zone bar & Night-Spike / Air-Exchange (g/m³) visualizers
 *
 * Security: renderers return raw SVG/HTML strings for `unsafeHTML`, so all dynamic text and
 * attributes must pass through `escapeHtml()`.
 */

import { escapeHtml } from "../../markdown.ts";
import type { NumberBand } from "../../types.ts";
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
  renderChartLegendHtml,
  svgLiveRing,
  svgValueTag,
} from "./primitives.ts";
import type { FieldGuideUiStrings } from "./types.ts";

const _VPD_ZONE_FILLS: Readonly<Record<VpdZoneKey, string>> = {
  low: "rgba(244, 67, 54, 0.34)",
  seedling: "rgba(33, 150, 243, 0.32)",
  veg: "rgba(76, 175, 80, 0.36)",
  flower: "rgba(0, 150, 136, 0.38)",
  high: "rgba(255, 152, 0, 0.36)",
};

const _BAR_TONE_FILLS: Readonly<Record<StatusTone, string>> = {
  "badge-ok": "rgba(76, 175, 80, 0.72)",
  "badge-info": "rgba(33, 150, 243, 0.72)",
  "badge-warn": "rgba(255, 152, 0, 0.72)",
  "badge-danger": "rgba(244, 67, 54, 0.72)",
  "badge-soft": "rgba(127, 127, 127, 0.55)",
};

export interface VpdHeatmapChartArgs {
  airTemp: number;
  rh: number;
  leafOffset: number;
  sep?: string;
  live?: { temp: number | null; rh: number | null } | null;
  tentName?: string | null;
  t?: Partial<FieldGuideUiStrings>;
}

/**
 * Interactive 2D Leaf-VPD Heatmap (Calculators tab -> VPD card)
 */
export function renderVpdHeatmapSvg({
  airTemp,
  rh,
  leafOffset,
  sep = ".",
  live = null,
  tentName = null,
  t = {},
}: VpdHeatmapChartArgs): string {
  const W = 360;
  const H = 180;
  const padL = 40;
  const padR = 12;
  const padT = 10;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const tMin = 14;
  const tMax = 34;
  const rhMin = 30;
  const rhMax = 85;
  const cols = 10;
  const rows = 11;
  const cellW = plotW / cols;
  const cellH = plotH / rows;

  let cells = "";
  for (let r = 0; r < rows; r++) {
    const cellRh = rhMax - (r + 0.5) * ((rhMax - rhMin) / rows);
    for (let c = 0; c < cols; c++) {
      const cellT = tMin + (c + 0.5) * ((tMax - tMin) / cols);
      const m = calcMetrics(cellT, cellRh, leafOffset);
      const x = (padL + c * cellW).toFixed(1);
      const y = (padT + r * cellH).toFixed(1);
      // Overlap cells by 0.4 px to eliminate anti-aliased hairline seams at fractional DPI.
      cells += `<rect x="${x}" y="${y}" width="${(cellW + 0.4).toFixed(1)}" height="${(cellH + 0.4).toFixed(1)}" fill="${_VPD_ZONE_FILLS[classifyVpdZone(m.leafVpd, m.spreadC)]}" />`;
    }
  }

  const xOfT = (val: number): number =>
    padL + ((clamp(val, tMin, tMax) - tMin) / (tMax - tMin)) * plotW;
  const yOfRh = (val: number): number =>
    padT + (1 - (clamp(val, rhMin, rhMax) - rhMin) / (rhMax - rhMin)) * plotH;

  const pct = pctSuffix(sep);
  const xTicks = [14, 18, 22, 26, 30, 34]
    .map(
      (tv) =>
        `<text x="${xOfT(tv).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${tv}\u00a0°C</text>`,
    )
    .join("");
  const yTicks = [30, 50, 70, 85]
    .map(
      (rv) =>
        `<text x="${padL - 6}" y="${(yOfRh(rv) + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--secondary-text-color, #888)">${rv}${pct}</text>`,
    )
    .join("");

  const liveLabel = tentName || t.chart_live_marker || "Live";
  const simLabel = t.chart_sim_marker || "Simulation";
  let liveDot = "";
  const liveTemp = live?.temp;
  const liveRh = live?.rh;
  const hasLivePoint =
    typeof liveTemp === "number" &&
    Number.isFinite(liveTemp) &&
    typeof liveRh === "number" &&
    Number.isFinite(liveRh);
  if (hasLivePoint) {
    const liveTip = `${liveLabel}: ${fmtNum(liveTemp, sep, 1)} °C / ${fmtNum(liveRh, sep, 0)}${pct}`;
    liveDot = svgLiveRing(xOfT(liveTemp), yOfRh(liveRh), 5.5, liveTip);
  }

  const cx = xOfT(airTemp);
  const cy = yOfRh(rh);
  const cur = calcMetrics(airTemp, rh, leafOffset);
  const tagText = `${fmtNum(cur.leafVpd, sep, 2)} kPa`;
  const pillW = 58;
  const pillH = 18;
  const pillX = cx + 9 + pillW > W - padR ? cx - 9 - pillW : cx + 9;
  const pillY = clamp(cy - pillH / 2, padT + 2, padT + plotH - pillH - 2);

  const zoneLegendItems: ChartLegendItem[] = [
    { color: "rgba(244, 67, 54, 0.62)", label: t.chart_vpd_low || "<0.4" },
    { color: "rgba(33, 150, 243, 0.62)", label: t.chart_vpd_seedling || "0.4–0.8" },
    { color: "rgba(76, 175, 80, 0.66)", label: t.chart_vpd_veg || "0.8–1.2" },
    { color: "rgba(0, 150, 136, 0.68)", label: t.chart_vpd_flower || "1.2–1.6" },
    { color: "rgba(255, 152, 0, 0.66)", label: t.chart_vpd_high || ">1.6" },
  ];
  const markerLegendItems: ChartLegendItem[] = [
    { color: "var(--primary-color, #03a9f4)", label: simLabel, dot: true },
    ...(hasLivePoint
      ? [{ color: "var(--primary-text-color, #222)", label: liveLabel, ring: true }]
      : []),
  ];
  const legendHtml = renderChartLegendHtml([...zoneLegendItems, ...markerLegendItems]);

  const title = t.chart_vpd_map_title || "Leaf VPD map";
  const ariaParts = [
    `${title}: ${tagText} (${fmtNum(airTemp, sep, 1)} °C, ${fmtNum(rh, sep, 0)}${pct})`,
  ];
  if (hasLivePoint) {
    ariaParts.push(`${liveLabel}: ${fmtNum(liveTemp, sep, 1)} °C, ${fmtNum(liveRh, sep, 0)}${pct}`);
  }

  return `
    <div class="chart-box chart-box-compact">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${escapeHtml(title)}</span>
        <span class="calc-chart-val">${escapeHtml(tagText)}</span>
      </div>
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(ariaParts.join(" · "))}">
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${cells}
        <line x1="${cx.toFixed(1)}" y1="${padT}" x2="${cx.toFixed(1)}" y2="${padT + plotH}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="${padL}" y1="${cy.toFixed(1)}" x2="${padL + plotW}" y2="${cy.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 2" />
        ${liveDot}
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.8" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.2" fill="var(--primary-color, #03a9f4)" />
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
        ${xTicks}
        ${yTicks}
      </svg>
      ${legendHtml}
    </div>
  `;
}

export interface DliChartArgs {
  dli: number;
  targetBand?: NumberBand | null;
  liveDli?: number | null;
  tentName?: string | null;
  sep?: string;
  t?: Partial<FieldGuideUiStrings>;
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
}: DliChartArgs): string {
  const W = 360;
  const H = 56;
  const padL = 10;
  const padR = 10;
  const barY = 12;
  const barH = 18;
  const plotW = W - padL - padR;
  const maxDli = 60;
  const xAt = (v: number): number => padL + (clamp(v, 0, maxDli) / maxDli) * plotW;

  const zones = [
    { from: 0, to: 12, color: "rgba(33, 150, 243, 0.28)", label: "<12" },
    { from: 12, to: 18, color: "rgba(33, 150, 243, 0.45)", label: "12–18" },
    { from: 18, to: 40, color: "rgba(76, 175, 80, 0.45)", label: "18–40" },
    { from: 40, to: 50, color: "rgba(0, 150, 136, 0.52)", label: "40–50" },
    { from: 50, to: 60, color: "rgba(255, 152, 0, 0.48)", label: "50+" },
  ];

  const rects = zones
    .map((z) => {
      const x = xAt(z.from);
      const w = xAt(z.to) - x;
      return `<rect x="${x.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="${barH}" fill="${z.color}" />`;
    })
    .join("");

  const hasTargetBand = Array.isArray(targetBand) && targetBand.length >= 2;
  let tentHighlight = "";
  let bandStr = "";
  if (hasTargetBand) {
    const tx1 = xAt(targetBand[0]);
    const tx2 = xAt(targetBand[1]);
    bandStr = `${fmtNum(targetBand[0], sep, 0)}–${fmtNum(targetBand[1], sep, 0)}`;
    tentHighlight = `<rect x="${tx1.toFixed(1)}" y="${barY - 3}" width="${Math.max(4, tx2 - tx1).toFixed(1)}" height="${barH + 6}" rx="4" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`;
  }

  const liveLabel = tentName || t.chart_live_marker || "Live";
  const simLabel = t.chart_sim_marker || "Simulation";
  let liveMark = "";
  const hasLiveDli = typeof liveDli === "number" && Number.isFinite(liveDli);
  if (hasLiveDli) {
    // Keep the dashed live ring comfortably inside the rounded bar ends even near 0 or maxDli.
    const lx = clamp(xAt(liveDli), padL + 7, padL + plotW - 7);
    liveMark = svgLiveRing(
      lx,
      barY + barH / 2,
      5,
      `${liveLabel}: ${fmtNum(liveDli, sep, 1)} mol/m²/d`,
    );
  }

  const mx = clamp(xAt(dli), padL + 6, padL + plotW - 6);
  const valStr = `${fmtNum(dli, sep, 1)} mol/m²/d`;

  let dliLegend = "";
  if (hasTargetBand || hasLiveDli) {
    const items: ChartLegendItem[] = [
      { color: "var(--primary-color, #03a9f4)", label: simLabel, dot: true },
    ];
    if (hasTargetBand) {
      items.push({
        color: "var(--primary-color, #03a9f4)",
        label: `${t.chart_target_band || "Target band"} (${bandStr})`,
        outline: true,
      });
    }
    if (hasLiveDli) {
      items.push({
        color: "var(--primary-text-color, #222)",
        label: `${liveLabel} (${fmtNum(liveDli, sep, 1)})`,
        ring: true,
      });
    }
    dliLegend = renderChartLegendHtml(items);
  }

  const clipId = `dli-bar-clip-${++_dliClipSeq}`;
  const title = t.chart_dli_band_title || "DLI target band";
  const ariaParts = [`${title}: ${valStr}`];
  if (hasTargetBand) ariaParts.push(`${t.chart_target_band || "Target band"} ${bandStr}`);
  if (hasLiveDli) ariaParts.push(`${liveLabel} ${fmtNum(liveDli, sep, 1)} mol/m²/d`);

  return `
    <div class="chart-box chart-box-compact">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${escapeHtml(title)}</span>
        <span class="calc-chart-val">${escapeHtml(valStr)}</span>
      </div>
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(ariaParts.join(" · "))}">
        <clipPath id="${clipId}"><rect x="${padL}" y="${barY}" width="${plotW}" height="${barH}" rx="6" /></clipPath>
        <g clip-path="url(#${clipId})">${rects}</g>
        ${zones
          .map((z) => {
            const cx = (xAt(z.from) + xAt(z.to)) / 2;
            return `<text x="${cx.toFixed(1)}" y="${barY + barH + 16}" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${escapeHtml(z.label)}</text>`;
          })
          .join("")}
        ${tentHighlight}
        ${liveMark}
        <line x1="${mx.toFixed(1)}" y1="${barY - 3}" x2="${mx.toFixed(1)}" y2="${barY + barH + 3}" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="4" stroke-linecap="round" />
        <line x1="${mx.toFixed(1)}" y1="${barY - 2}" x2="${mx.toFixed(1)}" y2="${barY + barH + 2}" stroke="var(--primary-text-color, #222)" stroke-width="2" stroke-linecap="round" />
        <circle cx="${mx.toFixed(1)}" cy="${barY + barH / 2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="2" />
      </svg>
      ${dliLegend}
    </div>
  `;
}

export interface NightSpikeChartArgs {
  dayRh: number;
  nightRh: number;
  tentAh: number;
  roomAh: number;
  sep?: string;
  t?: Partial<FieldGuideUiStrings>;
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
}: NightSpikeChartArgs): string {
  const W = 360;
  const H = 116;
  const topY = 20;
  const baseY = 92;
  const barAreaH = baseY - topY;

  const yRh = (v: number): number => baseY - (clamp(v, 0, 100) / 100) * barAreaH;
  const nightColor = _BAR_TONE_FILLS[nightSpikeTone(nightRh)];
  const y70 = yRh(70);

  const maxAh = Math.max(20, tentAh * 1.15, roomAh * 1.15);
  const yAh = (v: number): number => baseY - (clamp(v, 0, maxAh) / maxAh) * barAreaH;
  const roomColor = _BAR_TONE_FILLS[intakeTone(tentAh - roomAh)];

  const dayY = yRh(dayRh);
  const nightY = yRh(nightRh);
  const tentY = yAh(tentAh);
  const roomY = yAh(roomAh);
  const dayH = Math.max(2, baseY - dayY);
  const nightH = Math.max(2, baseY - nightY);
  const tentH = Math.max(2, baseY - tentY);
  const roomH = Math.max(2, baseY - roomY);

  const pct = pctSuffix(sep);
  const dayStr = `${fmtNum(dayRh, sep, 0)}${pct}`;
  const nightStr = `${fmtNum(nightRh, sep, 0)}${pct}`;
  const tentStr = fmtNum(tentAh, sep, 1);
  const roomStr = fmtNum(roomAh, sep, 1);
  const rhPanelTitle = t.chart_night_rh_panel || "RH Spike (%)";
  const ahPanelTitle = t.chart_ah_panel || "Abs. Humidity (g/m³)";
  const dayLbl = t.chart_day_short || "Day";
  const nightLbl = t.chart_night_short || "Night";
  const tentLbl = t.chart_tent_short || "Tent";
  const roomLbl = t.chart_room_short || "Room";
  const ariaLabel = `${t.chart_night_title || "Night RH spike and absolute humidity"}: ${dayLbl} ${dayStr}, ${nightLbl} ${nightStr}, ${tentLbl} ${tentStr} g/m³, ${roomLbl} ${roomStr} g/m³`;

  // Opaque card-bg halo behind left-panel value labels prevents the dashed 70% reference
  // line from ever striking through the digits when a bar sits near 55–68% RH.
  const rhValueTag = (cx: number, barTop: number, label: string): string => {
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

  return `
    <div class="chart-box chart-box-compact">
      <div class="calc-night-chart-heads">
        <span class="calc-chart-title">${escapeHtml(rhPanelTitle)}</span>
        <span class="calc-chart-title">${escapeHtml(ahPanelTitle)}</span>
      </div>
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(ariaLabel)}">
        <line x1="180" y1="6" x2="180" y2="108" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <line x1="10" y1="${y70.toFixed(1)}" x2="172" y2="${y70.toFixed(1)}" stroke="rgba(244, 67, 54, 0.72)" stroke-width="1.3" stroke-dasharray="3 2" />
        <text x="172" y="${(y70 - 4).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="var(--fg-err-text, #a62820)">${escapeHtml(`70${pct}`)}</text>

        <rect x="28" y="${dayY.toFixed(1)}" width="38" height="${dayH.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.58)" />
        ${rhValueTag(47, dayY, dayStr)}
        <text x="47" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${escapeHtml(dayLbl)}</text>

        <rect x="94" y="${nightY.toFixed(1)}" width="38" height="${nightH.toFixed(1)}" rx="4" fill="${nightColor}" />
        ${rhValueTag(113, nightY, nightStr)}
        <text x="113" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${escapeHtml(nightLbl)}</text>

        <rect x="218" y="${tentY.toFixed(1)}" width="38" height="${tentH.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.58)" />
        <text x="237" y="${Math.max(13, tentY - 5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--primary-text-color, #222)">${escapeHtml(tentStr)}</text>
        <text x="237" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${escapeHtml(tentLbl)}</text>

        <rect x="284" y="${roomY.toFixed(1)}" width="38" height="${roomH.toFixed(1)}" rx="4" fill="${roomColor}" />
        <text x="303" y="${Math.max(13, roomY - 5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--primary-text-color, #222)">${escapeHtml(roomStr)}</text>
        <text x="303" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${escapeHtml(roomLbl)}</text>
      </svg>
    </div>
  `;
}
