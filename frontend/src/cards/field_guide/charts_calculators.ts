/**
 * Pure inline SVG chart renderers for the Field Guide Calculators tab:
 * 1. Interactive 2D Leaf-VPD heatmap (Air Temp x RH at selected leaf offset) with crosshair
 * 2. DLI target-zone bar & Night-Spike / Air-Exchange (g/m³) visualizers
 *
 * Security: renderers return raw SVG/HTML strings for `unsafeHTML`, so all dynamic text and
 * attributes must pass through `esc()`.
 */

import type { FieldGuideUiStrings, NumberBand } from "../../types.ts";
import { esc } from "./live.ts";
import { calcMetrics, fmtNum } from "./physics.ts";

function _clamp(val: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, val));
}

interface LegendItem {
  color: string;
  label: string;
  dot?: boolean;
  dashed?: boolean;
  ring?: boolean;
  outline?: boolean;
}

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

  // Thresholds match vpdStatus()/moldStatus() in physics.ts; spread < 2 °C forces red mold zone.
  const zoneFill = (vpd: number, spread: number): string => {
    if (vpd < 0.4 || spread < 2.0) return "rgba(244, 67, 54, 0.34)";
    if (vpd <= 0.8) return "rgba(33, 150, 243, 0.32)";
    if (vpd <= 1.2) return "rgba(76, 175, 80, 0.36)";
    if (vpd <= 1.6) return "rgba(0, 150, 136, 0.38)";
    return "rgba(255, 152, 0, 0.36)";
  };

  let cells = "";
  for (let r = 0; r < rows; r++) {
    const cellRh = rhMax - (r + 0.5) * ((rhMax - rhMin) / rows);
    for (let c = 0; c < cols; c++) {
      const cellT = tMin + (c + 0.5) * ((tMax - tMin) / cols);
      const m = calcMetrics(cellT, cellRh, leafOffset);
      const x = (padL + c * cellW).toFixed(1);
      const y = (padT + r * cellH).toFixed(1);
      // Overlap cells by 0.4 px to eliminate anti-aliased hairline seams at fractional DPI.
      cells += `<rect x="${x}" y="${y}" width="${(cellW + 0.4).toFixed(1)}" height="${(cellH + 0.4).toFixed(1)}" fill="${zoneFill(m.leafVpd, m.spreadC)}" />`;
    }
  }

  const xOfT = (val: number): number =>
    padL + ((_clamp(val, tMin, tMax) - tMin) / (tMax - tMin)) * plotW;
  const yOfRh = (val: number): number =>
    padT + (1 - (_clamp(val, rhMin, rhMax) - rhMin) / (rhMax - rhMin)) * plotH;

  const xTicks = [14, 18, 22, 26, 30, 34]
    .map(
      (tv) =>
        `<text x="${xOfT(tv).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${tv}°</text>`,
    )
    .join("");
  const yTicks = [30, 50, 70, 85]
    .map(
      (rv) =>
        `<text x="${padL - 6}" y="${(yOfRh(rv) + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--secondary-text-color, #888)">${rv}%</text>`,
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
    const lx = xOfT(liveTemp).toFixed(1);
    const ly = yOfRh(liveRh).toFixed(1);
    const liveTip = `${liveLabel}: ${fmtNum(liveTemp, sep, 1)} °C / ${fmtNum(liveRh, sep, 0)}%`;
    liveDot = `
      <g>
        <title>${esc(liveTip)}</title>
        <circle cx="${lx}" cy="${ly}" r="5.5" fill="none" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="3.6" />
        <circle cx="${lx}" cy="${ly}" r="5.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.9" stroke-dasharray="2 1.5" />
      </g>
    `;
  }

  const cx = xOfT(airTemp);
  const cy = yOfRh(rh);
  const cur = calcMetrics(airTemp, rh, leafOffset);
  const tagText = `${fmtNum(cur.leafVpd, sep, 2)} kPa`;
  const pillW = 58;
  const pillH = 18;
  const pillX = cx + 9 + pillW > W - padR ? cx - 9 - pillW : cx + 9;
  const pillY = _clamp(cy - pillH / 2, padT + 2, padT + plotH - pillH - 2);

  const zoneLegendItems: LegendItem[] = [
    { color: "rgba(244, 67, 54, 0.62)", label: t.chart_vpd_low || "<0.4" },
    { color: "rgba(33, 150, 243, 0.62)", label: t.chart_vpd_seedling || "0.4–0.8" },
    { color: "rgba(76, 175, 80, 0.66)", label: t.chart_vpd_veg || "0.8–1.2" },
    { color: "rgba(0, 150, 136, 0.68)", label: t.chart_vpd_flower || "1.2–1.6" },
    { color: "rgba(255, 152, 0, 0.66)", label: t.chart_vpd_high || ">1.6" },
  ];
  const markerLegendItems: LegendItem[] = [
    { color: "var(--primary-color, #03a9f4)", label: simLabel, dot: true },
    ...(hasLivePoint
      ? [{ color: "var(--primary-text-color, #222)", label: liveLabel, ring: true }]
      : []),
  ];
  const renderSwatch = (item: LegendItem): string => {
    const cls = item.ring
      ? "chart-swatch chart-swatch-ring"
      : item.outline
        ? "chart-swatch chart-swatch-outline"
        : item.dot
          ? "chart-swatch chart-swatch-dot"
          : "chart-swatch";
    return `<span class="chart-legend-item"><span class="${cls}" style="--swatch: ${item.color};"></span>${esc(item.label)}</span>`;
  };
  const legend = [...zoneLegendItems, ...markerLegendItems].map(renderSwatch).join("");

  const title = t.chart_vpd_map_title || "Leaf VPD map";
  const ariaParts = [
    `${title}: ${tagText} (${fmtNum(airTemp, sep, 1)} °C, ${fmtNum(rh, sep, 0)}%)`,
  ];
  if (hasLivePoint) {
    ariaParts.push(`${liveLabel}: ${fmtNum(liveTemp, sep, 1)} °C, ${fmtNum(liveRh, sep, 0)}%`);
  }

  return `
    <div class="chart-box chart-box-compact">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${esc(title)}</span>
        <span class="calc-chart-val">${esc(tagText)}</span>
      </div>
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaParts.join(" · "))}">
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${cells}
        <line x1="${cx.toFixed(1)}" y1="${padT}" x2="${cx.toFixed(1)}" y2="${padT + plotH}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="${padL}" y1="${cy.toFixed(1)}" x2="${padL + plotW}" y2="${cy.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.5" stroke-width="1" stroke-dasharray="3 2" />
        ${liveDot}
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.8" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.2" fill="var(--primary-color, #03a9f4)" />
        <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="${pillH}" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.94" stroke="var(--divider-color, rgba(127,127,127,0.4))" stroke-width="0.9" />
        <text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 12.5).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${esc(tagText)}</text>
        ${xTicks}
        ${yTicks}
      </svg>
      <div class="chart-legend">${legend}</div>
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
  const xAt = (v: number): number => padL + (_clamp(v, 0, maxDli) / maxDli) * plotW;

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
    const lx = _clamp(xAt(liveDli), padL + 7, padL + plotW - 7).toFixed(1);
    const ly = (barY + barH / 2).toFixed(1);
    liveMark = `
      <g>
        <title>${esc(liveLabel)}: ${esc(fmtNum(liveDli, sep, 1))} mol/m²/d</title>
        <circle cx="${lx}" cy="${ly}" r="5" fill="none" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="3.6" />
        <circle cx="${lx}" cy="${ly}" r="5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.9" stroke-dasharray="2 1.5" />
      </g>
    `;
  }

  const mx = _clamp(xAt(dli), padL + 6, padL + plotW - 6);
  const valStr = `${fmtNum(dli, sep, 1)} mol/m²/d`;

  let dliLegend = "";
  if (hasTargetBand || hasLiveDli) {
    const items: LegendItem[] = [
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
    dliLegend = `<div class="chart-legend">${items
      .map((item) => {
        const cls = item.ring
          ? "chart-swatch chart-swatch-ring"
          : item.outline
            ? "chart-swatch chart-swatch-outline"
            : "chart-swatch chart-swatch-dot";
        return `<span class="chart-legend-item"><span class="${cls}" style="--swatch: ${item.color};"></span>${esc(item.label)}</span>`;
      })
      .join("")}</div>`;
  }

  const clipId = `dli-bar-clip-${++_dliClipSeq}`;
  const title = t.chart_dli_band_title || "DLI target band";
  const ariaParts = [`${title}: ${valStr}`];
  if (hasTargetBand) ariaParts.push(`${t.chart_target_band || "Target band"} ${bandStr}`);
  if (hasLiveDli) ariaParts.push(`${liveLabel} ${fmtNum(liveDli, sep, 1)} mol/m²/d`);

  return `
    <div class="chart-box chart-box-compact">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${esc(title)}</span>
        <span class="calc-chart-val">${esc(valStr)}</span>
      </div>
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaParts.join(" · "))}">
        <clipPath id="${clipId}"><rect x="${padL}" y="${barY}" width="${plotW}" height="${barH}" rx="6" /></clipPath>
        <g clip-path="url(#${clipId})">${rects}</g>
        ${zones
          .map((z) => {
            const cx = (xAt(z.from) + xAt(z.to)) / 2;
            return `<text x="${cx.toFixed(1)}" y="${barY + barH + 16}" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${esc(z.label)}</text>`;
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

  const yRh = (v: number): number => baseY - (_clamp(v, 0, 100) / 100) * barAreaH;
  // Thresholds match nightSpikeStatus() and intakeStatus() in physics.ts; floor AH axis at 20.
  const nightColor =
    nightRh >= 75
      ? "rgba(244, 67, 54, 0.72)"
      : nightRh >= 62
        ? "rgba(255, 152, 0, 0.72)"
        : "rgba(76, 175, 80, 0.72)";
  const y70 = yRh(70);

  const maxAh = Math.max(20, tentAh * 1.15, roomAh * 1.15);
  const yAh = (v: number): number => baseY - (_clamp(v, 0, maxAh) / maxAh) * barAreaH;
  const deltaAh = tentAh - roomAh;
  const roomColor =
    deltaAh >= 1.0
      ? "rgba(76, 175, 80, 0.72)"
      : deltaAh > 0.2
        ? "rgba(255, 152, 0, 0.72)"
        : "rgba(244, 67, 54, 0.72)";

  const dayY = yRh(dayRh);
  const nightY = yRh(nightRh);
  const tentY = yAh(tentAh);
  const roomY = yAh(roomAh);
  const dayH = Math.max(2, baseY - dayY);
  const nightH = Math.max(2, baseY - nightY);
  const tentH = Math.max(2, baseY - tentY);
  const roomH = Math.max(2, baseY - roomY);

  const dayStr = `${fmtNum(dayRh, sep, 0)}%`;
  const nightStr = `${fmtNum(nightRh, sep, 0)}%`;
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
    return `
      <rect x="${(cx - 18).toFixed(1)}" y="${(ty - 10.5).toFixed(1)}" width="36" height="13.5" rx="3" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" />
      <text x="${cx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(label)}</text>
    `;
  };

  return `
    <div class="chart-box chart-box-compact">
      <div class="calc-night-chart-heads">
        <span class="calc-chart-title">${esc(rhPanelTitle)}</span>
        <span class="calc-chart-title">${esc(ahPanelTitle)}</span>
      </div>
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaLabel)}">
        <line x1="180" y1="6" x2="180" y2="108" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <line x1="10" y1="${y70.toFixed(1)}" x2="172" y2="${y70.toFixed(1)}" stroke="rgba(244, 67, 54, 0.72)" stroke-width="1.3" stroke-dasharray="3 2" />
        <text x="172" y="${(y70 - 4).toFixed(1)}" text-anchor="end" font-size="9.5" font-weight="600" fill="rgba(244, 67, 54, 0.9)">70%</text>

        <rect x="28" y="${dayY.toFixed(1)}" width="38" height="${dayH.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.58)" />
        ${rhValueTag(47, dayY, dayStr)}
        <text x="47" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${esc(dayLbl)}</text>

        <rect x="94" y="${nightY.toFixed(1)}" width="38" height="${nightH.toFixed(1)}" rx="4" fill="${nightColor}" />
        ${rhValueTag(113, nightY, nightStr)}
        <text x="113" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${esc(nightLbl)}</text>

        <rect x="218" y="${tentY.toFixed(1)}" width="38" height="${tentH.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.58)" />
        <text x="237" y="${Math.max(13, tentY - 5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(tentStr)}</text>
        <text x="237" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${esc(tentLbl)}</text>

        <rect x="284" y="${roomY.toFixed(1)}" width="38" height="${roomH.toFixed(1)}" rx="4" fill="${roomColor}" />
        <text x="303" y="${Math.max(13, roomY - 5).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(roomStr)}</text>
        <text x="303" y="108" text-anchor="middle" font-size="10.5" fill="var(--secondary-text-color, #888)">${esc(roomLbl)}</text>
      </svg>
    </div>
  `;
}
