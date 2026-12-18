/**
 * Pure inline SVG chart renderers for the KrautControl Field Guide card:
 * 1. Phase target progression bands (Leaf VPD, Day/Night Temp, RH + cap, DLI) with live markers
 * 2. Interactive 2D Leaf-VPD heatmap (Air Temp x RH at selected leaf offset) with crosshair
 * 3. DLI target-zone bar & Night-Spike / Air-Exchange (g/m³) visualizers
 * 4. Substrate VWC dryback corridor chart (Veg vs. Flower) with live zone markers
 *
 * Security: renderers return raw SVG/HTML strings for `unsafeHTML`, so all dynamic text and
 * attributes must pass through `esc()`.
 */

import type {
  ActiveEntrySummary,
  FieldGuideUiStrings,
  LiveEntryChartPoint,
  LiveTentReading,
  LiveZoneReading,
  NumberBand,
  PhaseChartMetric,
  PhaseReference,
  SubstrateReference,
} from "../types.ts";
import { esc } from "./live.ts";
import { calcMetrics, fmtNum } from "./physics.ts";

const _SERIES_COLORS = [
  "var(--primary-color, #03a9f4)",
  "#9c27b0",
  "#e91e63",
  "#009688",
  "#ff5722",
  "#3f51b5",
] as const;

function _seriesColor(index: number): string {
  return _SERIES_COLORS[index % _SERIES_COLORS.length];
}

function _clamp(val: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, val));
}

function _shortPhaseLabel(name: string): string {
  const base = String(name || "")
    .split("/")[0]
    .split("(")[0]
    .trim();
  return base.length > 13 ? `${base.slice(0, 12)}…` : base;
}

interface LegendItem {
  color: string;
  label: string;
  dot?: boolean;
  dashed?: boolean;
}

export interface PhaseProfileChartArgs {
  phases: readonly PhaseReference[];
  metric?: PhaseChartMetric;
  lang?: string;
  sep?: string;
  activePhase?: string | null;
  activeEntries?: readonly ActiveEntrySummary[] | null;
  live?: LiveTentReading | null;
  liveEntries?: readonly LiveEntryChartPoint[] | null;
  t?: Partial<FieldGuideUiStrings>;
}

/**
 * 1. Phase Progression Chart (Targets tab)
 */
export function renderPhaseProfileChartSvg({
  phases,
  metric = "vpd",
  lang = "en",
  sep = ".",
  activePhase = null,
  activeEntries = null,
  live = null,
  liveEntries = null,
  t = {},
}: PhaseProfileChartArgs): string {
  const list = Array.isArray(phases) ? phases : [];
  if (list.length === 0) return "";

  const W = 640;
  const H = 204;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 40;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const stepX = plotW / list.length;

  const specByMetric: Record<
    PhaseChartMetric,
    {
      min: number;
      max: number;
      ticks: number[];
      unit: string;
      dec: number;
      key: "vpd" | "temp" | "rh" | "dli";
    }
  > = {
    vpd: { min: 0.2, max: 1.8, ticks: [0.4, 0.8, 1.2, 1.6], unit: "kPa", dec: 2, key: "vpd" },
    temp: { min: 15, max: 28, ticks: [16, 20, 24, 28], unit: "°C", dec: 1, key: "temp" },
    rh: { min: 35, max: 75, ticks: [40, 50, 60, 70], unit: "%", dec: 0, key: "rh" },
    dli: { min: 0, max: 55, ticks: [0, 15, 30, 45], unit: "mol/m²/d", dec: 0, key: "dli" },
  };
  const spec = specByMetric[metric] || specByMetric.vpd;

  const xAt = (i: number): number => padL + stepX * (i + 0.5);
  const yAt = (v: number): number =>
    padT + plotH * (1 - (_clamp(v, spec.min, spec.max) - spec.min) / (spec.max - spec.min));

  const gridLines = spec.ticks
    .map((tick) => {
      const y = yAt(tick).toFixed(1);
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${padL - 6}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${esc(fmtNum(tick, sep, metric === "vpd" ? 1 : 0))}</text>
      `;
    })
    .join("");

  const activeSet = new Set<string>();
  if (Array.isArray(activeEntries) && activeEntries.length > 0) {
    for (const e of activeEntries) {
      if (e?.phase) activeSet.add(e.phase);
    }
  } else if (activePhase) {
    activeSet.add(activePhase);
  }

  const colHighlights = list
    .map((p, i) => {
      if (!activeSet.has(p.phase)) return "";
      const x = (padL + stepX * i + 2).toFixed(1);
      const w = Math.max(4, stepX - 4).toFixed(1);
      return `<rect x="${x}" y="${padT}" width="${w}" height="${plotH}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`;
    })
    .join("");

  const buildBandSvg = (
    getRange: (p: PhaseReference) => NumberBand | null | undefined,
    fill: string,
    stroke: string,
    barOffset = 0,
    barW = 10,
  ): string => {
    const pts: Array<{ x: number; yHi: number; yLo: number }> = [];
    const bars: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const rng = getRange(list[i]);
      if (!Array.isArray(rng) || rng.length < 2) continue;
      const x = xAt(i) + barOffset;
      const yHi = yAt(rng[1]);
      const yLo = yAt(rng[0]);
      pts.push({ x, yHi, yLo });
      const rectH = Math.max(3, yLo - yHi);
      const name = list[i].names?.[lang] || list[i].names?.en || list[i].phase;
      const tip = `${name}: ${fmtNum(rng[0], sep, spec.dec)}–${fmtNum(rng[1], sep, spec.dec)} ${spec.unit}`;
      bars.push(
        `<rect x="${(x - barW / 2).toFixed(1)}" y="${yHi.toFixed(1)}" width="${barW}" height="${rectH.toFixed(1)}" rx="3" fill="${fill}" stroke="${stroke}" stroke-width="1.2"><title>${esc(tip)}</title></rect>`,
      );
    }
    let poly = "";
    if (pts.length >= 2) {
      const top = pts.map((p) => `${p.x.toFixed(1)},${p.yHi.toFixed(1)}`).join(" ");
      const bot = [...pts]
        .reverse()
        .map((p) => `${p.x.toFixed(1)},${p.yLo.toFixed(1)}`)
        .join(" ");
      poly = `<polygon points="${top} ${bot}" fill="${fill}" fill-opacity="0.28" />`;
    }
    return `${poly}${bars.join("")}`;
  };

  let seriesSvg = "";
  let legendItems: LegendItem[] = [];

  if (metric === "temp") {
    seriesSvg += buildBandSvg(
      (p) => p.day_temp_c,
      "rgba(255, 152, 0, 0.45)",
      "rgba(230, 126, 0, 0.9)",
      -6,
      9,
    );
    seriesSvg += buildBandSvg(
      (p) => p.night_temp_c,
      "rgba(33, 150, 243, 0.42)",
      "rgba(30, 136, 229, 0.9)",
      6,
      9,
    );
    legendItems = [
      { color: "rgba(255, 152, 0, 0.85)", label: t.chart_day_temp || "Day °C" },
      { color: "rgba(33, 150, 243, 0.85)", label: t.chart_night_temp || "Night °C" },
    ];
  } else if (metric === "rh") {
    seriesSvg += buildBandSvg(
      (p) => p.target_rh_pct,
      "rgba(33, 150, 243, 0.42)",
      "rgba(30, 136, 229, 0.9)",
      0,
      12,
    );
    const capPts = list
      .map((p, i) =>
        Number.isFinite(p.hard_max_rh_pct)
          ? `${xAt(i).toFixed(1)},${yAt(p.hard_max_rh_pct).toFixed(1)}`
          : null,
      )
      .filter((v): v is string => Boolean(v));
    if (capPts.length >= 2) {
      seriesSvg += `<polyline points="${capPts.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`;
    }
    legendItems = [
      { color: "rgba(33, 150, 243, 0.85)", label: t.chart_target_band || "Target band" },
      { color: "rgba(244, 67, 54, 0.85)", label: t.chart_rh_cap || "Max RH cap", dashed: true },
    ];
  } else if (metric === "dli") {
    seriesSvg += buildBandSvg(
      (p) => p.dli_mol_m2_d,
      "rgba(255, 193, 7, 0.48)",
      "rgba(230, 162, 0, 0.92)",
      0,
      12,
    );
    legendItems = [
      { color: "rgba(230, 162, 0, 0.92)", label: t.chart_target_band || "Target band" },
    ];
  } else {
    seriesSvg += buildBandSvg(
      (p) => p.leaf_vpd_kpa,
      "rgba(76, 175, 80, 0.42)",
      "rgba(56, 142, 60, 0.92)",
      0,
      12,
    );
    legendItems = [
      { color: "rgba(76, 175, 80, 0.88)", label: t.chart_target_band || "Target band" },
    ];
  }

  let liveMarkerSvg = "";
  const livePoints: Array<{ name: string; phaseIdx: number; val: number; color: string }> = [];
  if (Array.isArray(liveEntries) && liveEntries.length > 0) {
    liveEntries.forEach((entry, idx) => {
      const phaseIdx = entry?.phase ? list.findIndex((p) => p.phase === entry.phase) : -1;
      const val = entry?.live?.[spec.key];
      if (phaseIdx >= 0 && typeof val === "number" && Number.isFinite(val)) {
        livePoints.push({
          name: entry.name || t.chart_live_marker || "Live",
          phaseIdx,
          val,
          color: _seriesColor(idx),
        });
      }
    });
  } else {
    const livePhaseIdx = activePhase ? list.findIndex((p) => p.phase === activePhase) : -1;
    const singleVal = live?.[spec.key];
    if (livePhaseIdx >= 0 && typeof singleVal === "number" && Number.isFinite(singleVal)) {
      livePoints.push({
        name: live?.tentName || t.chart_live_marker || "Live",
        phaseIdx: livePhaseIdx,
        val: singleVal,
        color: _seriesColor(0),
      });
    }
  }

  const byPhaseIdx = new Map<number, typeof livePoints>();
  for (const pt of livePoints) {
    const grp = byPhaseIdx.get(pt.phaseIdx) || [];
    grp.push(pt);
    byPhaseIdx.set(pt.phaseIdx, grp);
  }
  // Spread multi-tent markers horizontally within a shared phase column and stagger labels.
  for (const group of byPhaseIdx.values()) {
    const spread = Math.min(16, (stepX - 10) / Math.max(1, group.length));
    group.forEach((pt, pos) => {
      const dx = (pos - (group.length - 1) / 2) * spread;
      const cx = xAt(pt.phaseIdx) + dx;
      const cy = yAt(pt.val);
      const valStr = `${fmtNum(pt.val, sep, spec.dec)} ${spec.unit}`;
      const preferBelow = cy < padT + 22 || (group.length > 1 && pos % 2 === 1);
      const labelY = preferBelow
        ? Math.min(padT + plotH - 4, cy + 16)
        : Math.max(padT + 10, cy - 10);
      liveMarkerSvg += `
        <g>
          <title>${esc(pt.name)}: ${esc(valStr)}</title>
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${pt.color}" stroke-width="2.5" />
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.6" fill="${pt.color}" />
          <text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(valStr)}</text>
        </g>
      `;
      legendItems.push({
        color: pt.color,
        label: pt.name,
        dot: true,
      });
    });
  }

  const xLabels = list
    .map((p, i) => {
      const fullName = p.names?.[lang] || p.names?.en || p.phase;
      const shortName = _shortPhaseLabel(fullName);
      const isAct = activeSet.has(p.phase);
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 22}" text-anchor="middle" font-size="10" font-weight="${isAct ? "700" : "500"}" fill="${isAct ? "var(--primary-text-color, #222)" : "var(--secondary-text-color, #888)"}"><title>${esc(fullName)}</title>${esc(shortName)}</text>`;
    })
    .join("");

  const legendHtml = legendItems
    .map(
      (item) => `
        <span class="chart-legend-item">
          <span class="chart-swatch ${item.dot ? "chart-swatch-dot" : ""} ${item.dashed ? "chart-swatch-dashed" : ""}" style="--swatch: ${item.color};"></span>
          ${esc(item.label)}
        </span>
      `,
    )
    .join("");

  const ariaTitle = `${t.chart_phase_title || "Phase targets"} (${spec.unit})`;

  return `
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaTitle)}">
        ${gridLines}
        ${colHighlights}
        ${seriesSvg}
        ${liveMarkerSvg}
        ${xLabels}
        <text x="${padL}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${esc(spec.unit)}</text>
      </svg>
      <div class="chart-legend">${legendHtml}</div>
    </div>
  `;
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
 * 2. Interactive 2D Leaf-VPD Heatmap (Calculators tab -> VPD card)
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
  const H = 176;
  const padL = 36;
  const padR = 10;
  const padT = 12;
  const padB = 28;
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
        `<text x="${xOfT(tv).toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${tv}°</text>`,
    )
    .join("");
  const yTicks = [30, 50, 70, 85]
    .map(
      (rv) =>
        `<text x="${padL - 5}" y="${(yOfRh(rv) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${rv}%</text>`,
    )
    .join("");

  const liveLabel = tentName || t.chart_live_marker || "Live";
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
    liveDot = `<circle cx="${lx}" cy="${ly}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${esc(liveLabel)}: ${esc(fmtNum(liveTemp, sep, 1))} °C / ${esc(fmtNum(liveRh, sep, 0))}%</title></circle>`;
  }

  const cx = xOfT(airTemp);
  const cy = yOfRh(rh);
  const cur = calcMetrics(airTemp, rh, leafOffset);
  const tagText = `${fmtNum(cur.leafVpd, sep, 2)} kPa`;
  const pillW = 54;
  const pillX = cx + 8 + pillW > W - padR ? cx - 8 - pillW : cx + 8;
  const pillY = _clamp(cy - 9, padT + 2, padT + plotH - 18);

  const legendItems: LegendItem[] = [
    { color: "rgba(244, 67, 54, 0.55)", label: t.chart_vpd_low || "<0.4" },
    { color: "rgba(33, 150, 243, 0.55)", label: t.chart_vpd_seedling || "0.4–0.8" },
    { color: "rgba(76, 175, 80, 0.6)", label: t.chart_vpd_veg || "0.8–1.2" },
    { color: "rgba(0, 150, 136, 0.62)", label: t.chart_vpd_flower || "1.2–1.6" },
    { color: "rgba(255, 152, 0, 0.6)", label: t.chart_vpd_high || ">1.6" },
    ...(hasLivePoint
      ? [{ color: "var(--primary-color, #03a9f4)", label: liveLabel, dot: true }]
      : []),
  ];
  const legend = legendItems
    .map(
      (item) =>
        `<span class="chart-legend-item"><span class="chart-swatch ${item.dot ? "chart-swatch-dot" : ""}" style="--swatch: ${item.color};"></span>${esc(item.label)}</span>`,
    )
    .join("");

  return `
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t.chart_vpd_map_title || "Leaf VPD map")}">
        <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${cells}
        <line x1="${cx.toFixed(1)}" y1="${padT}" x2="${cx.toFixed(1)}" y2="${padT + plotH}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="${padL}" y1="${cy.toFixed(1)}" x2="${padL + plotW}" y2="${cy.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${liveDot}
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(pillX + pillW / 2).toFixed(1)}" y="${(pillY + 11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(tagText)}</text>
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
 * 3a. DLI Target Band Bar (Calculators tab -> DLI card)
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
  const H = 68;
  const padL = 10;
  const padR = 10;
  const barY = 24;
  const barH = 16;
  const plotW = W - padL - padR;
  const maxDli = 60;
  const xAt = (v: number): number => padL + (_clamp(v, 0, maxDli) / maxDli) * plotW;

  const zones = [
    { from: 0, to: 12, color: "rgba(33, 150, 243, 0.25)", label: "<12" },
    { from: 12, to: 18, color: "rgba(33, 150, 243, 0.42)", label: "12–18" },
    { from: 18, to: 40, color: "rgba(76, 175, 80, 0.42)", label: "18–40" },
    { from: 40, to: 50, color: "rgba(0, 150, 136, 0.48)", label: "40–50" },
    { from: 50, to: 60, color: "rgba(255, 152, 0, 0.45)", label: "50+" },
  ];

  const rects = zones
    .map((z) => {
      const x = xAt(z.from);
      const w = xAt(z.to) - x;
      return `<rect x="${x.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="${barH}" fill="${z.color}" />`;
    })
    .join("");

  let tentHighlight = "";
  if (Array.isArray(targetBand) && targetBand.length >= 2) {
    const tx1 = xAt(targetBand[0]);
    const tx2 = xAt(targetBand[1]);
    tentHighlight = `<rect x="${tx1.toFixed(1)}" y="${barY - 2}" width="${Math.max(4, tx2 - tx1).toFixed(1)}" height="${barH + 4}" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`;
  }

  const liveLabel = tentName || t.chart_live_marker || "Live";
  let liveMark = "";
  const hasLiveDli = typeof liveDli === "number" && Number.isFinite(liveDli);
  if (hasLiveDli) {
    const lx = xAt(liveDli);
    liveMark = `<circle cx="${lx.toFixed(1)}" cy="${barY + barH / 2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${esc(liveLabel)}: ${esc(fmtNum(liveDli, sep, 1))} mol/m²/d</title></circle>`;
  }

  const mx = xAt(dli);
  const valStr = `${fmtNum(dli, sep, 1)} mol/m²/d`;
  const dliLegend = hasLiveDli
    ? `<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${esc(liveLabel)}</span></div>`
    : "";

  const clipId = `dli-bar-clip-${++_dliClipSeq}`;

  return `
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t.chart_dli_band_title || "DLI target band")}">
        <clipPath id="${clipId}"><rect x="${padL}" y="${barY}" width="${plotW}" height="${barH}" rx="6" /></clipPath>
        <g clip-path="url(#${clipId})">${rects}</g>
        ${zones
          .map((z) => {
            const cx = (xAt(z.from) + xAt(z.to)) / 2;
            return `<text x="${cx.toFixed(1)}" y="${barY + barH + 14}" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${esc(z.label)}</text>`;
          })
          .join("")}
        ${tentHighlight}
        ${liveMark}
        <line x1="${mx.toFixed(1)}" y1="${barY - 5}" x2="${mx.toFixed(1)}" y2="${barY + barH + 2}" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${mx.toFixed(1)}" cy="${barY + barH / 2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${_clamp(mx, padL + 38, W - padR - 38).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${esc(valStr)}</text>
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
 * 3b. Night-Spike & Air-Exchange Visualizer (Calculators tab -> Night-Spike card)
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
  const H = 104;
  const topY = 18;
  const baseY = 82;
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

  const dayH = Math.max(2, baseY - yRh(dayRh));
  const nightH = Math.max(2, baseY - yRh(nightRh));
  const tentH = Math.max(2, baseY - yAh(tentAh));
  const roomH = Math.max(2, baseY - yAh(roomAh));

  return `
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t.chart_night_title || "Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${esc(t.chart_night_rh_panel || "RH Spike (%)")}</text>
        <line x1="18" y1="${y70.toFixed(1)}" x2="164" y2="${y70.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(y70 - 3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${yRh(dayRh).toFixed(1)}" width="36" height="${dayH.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(yRh(dayRh) - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(fmtNum(dayRh, sep, 0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${esc(t.chart_day_short || "Day")}</text>
        <rect x="98" y="${yRh(nightRh).toFixed(1)}" width="36" height="${nightH.toFixed(1)}" rx="4" fill="${nightColor}" />
        <text x="116" y="${(yRh(nightRh) - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(fmtNum(nightRh, sep, 0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${esc(t.chart_night_short || "Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${esc(t.chart_ah_panel || "Abs. Humidity (g/m³)")}</text>
        <rect x="214" y="${yAh(tentAh).toFixed(1)}" width="36" height="${tentH.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(yAh(tentAh) - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(fmtNum(tentAh, sep, 1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${esc(t.chart_tent_short || "Tent")}</text>
        <rect x="278" y="${yAh(roomAh).toFixed(1)}" width="36" height="${roomH.toFixed(1)}" rx="4" fill="${roomColor}" />
        <text x="296" y="${(yAh(roomAh) - 4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${esc(fmtNum(roomAh, sep, 1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${esc(t.chart_room_short || "Room")}</text>
      </svg>
    </div>
  `;
}

export interface SubstrateVwcChartArgs {
  substrates: readonly SubstrateReference[];
  lang?: string;
  sep?: string;
  activeSub?: string | null;
  activeEntries?: readonly ActiveEntrySummary[] | null;
  liveZones?: readonly LiveZoneReading[] | null;
  t?: Partial<FieldGuideUiStrings>;
}

/**
 * 4. Substrate VWC Dryback Corridor Chart (Targets tab -> above substrate table)
 */
export function renderSubstrateVwcChartSvg({
  substrates,
  lang = "en",
  sep = ".",
  activeSub = null,
  activeEntries = null,
  liveZones = null,
  t = {},
}: SubstrateVwcChartArgs): string {
  const list = Array.isArray(substrates) ? substrates : [];
  if (list.length === 0) return "";

  const W = 640;
  const rowH = 30;
  const padL = 152;
  const padR = 20;
  const padT = 14;
  const padB = 24;
  const H = padT + list.length * rowH + padB;
  const plotW = W - padL - padR;
  const xAt = (v: number): number => padL + (_clamp(v, 0, 100) / 100) * plotW;

  const activeSet = new Set<string>();
  if (Array.isArray(activeEntries) && activeEntries.length > 0) {
    for (const e of activeEntries) {
      if (Array.isArray(e?.substrates)) {
        for (const s of e.substrates) activeSet.add(s);
      }
    }
  } else if (activeSub) {
    activeSet.add(activeSub);
  }

  const zones = Array.isArray(liveZones) ? liveZones : [];
  const gridTicks = [0, 25, 50, 75, 100]
    .map((tick) => {
      const x = xAt(tick).toFixed(1);
      return `
        <line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${x}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${tick}%</text>
      `;
    })
    .join("");

  const zoneLegendItems: LegendItem[] = [];
  let zoneColorIdx = 0;
  const rowsSvg = list
    .map((s, idx) => {
      const y = padT + idx * rowH;
      const isAct = activeSet.has(s.substrate);
      const name = s.names?.[lang] || s.names?.en || s.substrate;
      const veg = Array.isArray(s.veg_vwc_pct) ? s.veg_vwc_pct : ([0, 0] as const);
      const flw = Array.isArray(s.flower_vwc_pct) ? s.flower_vwc_pct : ([0, 0] as const);
      const vegX1 = xAt(veg[0]);
      const vegW = Math.max(4, xAt(veg[1]) - vegX1);
      const flwX1 = xAt(flw[0]);
      const flwW = Math.max(4, xAt(flw[1]) - flwX1);

      const matchingLive = zones.filter(
        (z): z is LiveZoneReading & { vwc: number } =>
          z.substrate === s.substrate && typeof z.vwc === "number" && Number.isFinite(z.vwc),
      );
      const dots = matchingLive
        .map((z, pos) => {
          const color = _seriesColor(zoneColorIdx++);
          const label = z.label || z.name || t.chart_live_marker || "Live";
          zoneLegendItems.push({ color, label, dot: true });
          const cx = xAt(z.vwc).toFixed(1);
          const dy = matchingLive.length > 1 ? (pos - (matchingLive.length - 1) / 2) * 5 : 0;
          const cy = (y + rowH / 2 + dy).toFixed(1);
          return `<circle cx="${cx}" cy="${cy}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${color}" stroke-width="2.2"><title>${esc(label)}: ${esc(fmtNum(z.vwc, sep, 1))}% VWC</title></circle>`;
        })
        .join("");

      return `
        ${isAct ? `<rect x="2" y="${y + 2}" width="${W - 4}" height="${rowH - 4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />` : ""}
        <text x="${padL - 8}" y="${y + 18}" text-anchor="end" font-size="10.5" font-weight="${isAct ? "700" : "500"}" fill="${isAct ? "var(--primary-text-color, #222)" : "var(--secondary-text-color, #666)"}">${esc(name)}</text>
        <rect x="${vegX1.toFixed(1)}" y="${y + 6}" width="${vegW.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${esc(t.chart_vwc_veg || "Veg VWC")}: ${esc(fmtNum(veg[0], sep))}–${esc(fmtNum(veg[1], sep))}%</title></rect>
        <rect x="${flwX1.toFixed(1)}" y="${y + 16}" width="${flwW.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${esc(t.chart_vwc_flower || "Flower VWC")}: ${esc(fmtNum(flw[0], sep))}–${esc(fmtNum(flw[1], sep))}%</title></rect>
        ${dots}
      `;
    })
    .join("");

  const legend: LegendItem[] = [
    { color: "rgba(76, 175, 80, 0.72)", label: t.chart_vwc_veg || "Veg VWC" },
    { color: "rgba(255, 152, 0, 0.72)", label: t.chart_vwc_flower || "Flower VWC" },
    ...zoneLegendItems,
  ];
  const legendHtml = legend
    .map(
      (item) =>
        `<span class="chart-legend-item"><span class="chart-swatch ${item.dot ? "chart-swatch-dot" : ""}" style="--swatch: ${item.color};"></span>${esc(item.label)}</span>`,
    )
    .join("");

  return `
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t.chart_vwc_title || "Substrate VWC corridors")}">
        ${gridTicks}
        ${rowsSvg}
      </svg>
      <div class="chart-legend">${legendHtml}</div>
    </div>
  `;
}
