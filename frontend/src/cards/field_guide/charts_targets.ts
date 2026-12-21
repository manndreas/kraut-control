/**
 * Pure inline SVG chart renderers for the Field Guide Targets tab:
 * 1. Phase target progression bands (Leaf VPD, Day/Night Temp, RH + cap, DLI) with live markers
 * 2. Substrate VWC dryback corridor chart (Veg vs. Flower) with live zone markers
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
} from "../../types.ts";
import { esc } from "./live.ts";
import { fmtNum } from "./physics.ts";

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
  const noParen = String(name || "")
    .split("(")[0]
    .trim();
  const parts = noParen
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  let base = parts[0] || "";
  // Preserve shared trailing noun for compound names like "Early / Mid Flower" -> "Early Flower".
  if (parts.length >= 2 && !base.includes(" ")) {
    const secondWords = parts[1].split(/\s+/);
    if (secondWords.length >= 2) {
      base = `${base} ${secondWords[secondWords.length - 1]}`;
    }
  }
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
 * Phase Progression Chart (Targets tab)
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
  const H = 190;
  const padL = 42;
  const padR = 16;
  const padT = 16;
  const padB = 30;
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
        <text x="${padL - 6}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--secondary-text-color, #888)">${esc(fmtNum(tick, sep, metric === "vpd" ? 1 : 0))}</text>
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
      const selAttr = p.phase === activePhase ? ' data-selected-phase-col="true"' : "";
      return `<rect x="${x}" y="${padT}" width="${w}" height="${plotH}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" data-active-phase-col="true"${selAttr} />`;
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
      const valStr =
        spec.unit === "%"
          ? `${fmtNum(pt.val, sep, spec.dec)}%`
          : `${fmtNum(pt.val, sep, spec.dec)} ${spec.unit}`;
      const preferBelow = cy < padT + 22 || (group.length > 1 && pos % 2 === 1);
      const labelY = preferBelow
        ? Math.min(padT + plotH - 4, cy + 17)
        : Math.max(padT + 11, cy - 11);
      // Opaque card-bg halo behind value labels prevents dashed cap lines from striking through text.
      const tagW = Math.max(38, valStr.length * 6.2 + 8);
      const tagH = 14;
      const pillX = _clamp(cx - tagW / 2, padL - 2, W - padR - tagW + 2);
      const pillY = labelY - 10.5;
      liveMarkerSvg += `
        <g>
          <title>${esc(pt.name)}: ${esc(valStr)}</title>
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" />
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${pt.color}" stroke-width="2.4" />
          <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.5" fill="${pt.color}" />
          <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${tagW.toFixed(1)}" height="${tagH}" rx="3.5" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.93" />
          <text x="${(pillX + tagW / 2).toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${esc(valStr)}</text>
        </g>
      `;
      legendItems.push({
        color: pt.color,
        label: `${pt.name} (${valStr})`,
        dot: true,
      });
    });
  }

  const xLabels = list
    .map((p, i) => {
      const fullName = p.names?.[lang] || p.names?.en || p.phase;
      const shortName = _shortPhaseLabel(fullName);
      const isAct = activeSet.has(p.phase);
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="10.5" font-weight="${isAct ? "700" : "500"}" fill="${isAct ? "var(--primary-text-color, #222)" : "var(--secondary-text-color, #888)"}"><title>${esc(fullName)}</title>${esc(shortName)}</text>`;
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

  const ariaParts = [`${t.chart_phase_title || "Phase targets"} (${spec.unit})`];
  for (const pt of livePoints) {
    const valStr =
      spec.unit === "%"
        ? `${fmtNum(pt.val, sep, spec.dec)}%`
        : `${fmtNum(pt.val, sep, spec.dec)} ${spec.unit}`;
    ariaParts.push(`${pt.name}: ${valStr}`);
  }

  return `
    <div class="chart-box phase-chart-box">
      <div class="calc-chart-head phase-chart-head">
        <span class="calc-chart-title">${esc(spec.unit)}</span>
      </div>
      <div class="targets-chart-scroll">
        <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(ariaParts.join(" · "))}">
          ${gridLines}
          ${colHighlights}
          ${seriesSvg}
          ${liveMarkerSvg}
          ${xLabels}
        </svg>
      </div>
      <div class="chart-legend">${legendHtml}</div>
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
 * Substrate VWC Dryback Corridor Chart (Targets tab -> above substrate table)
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
  const vegLabel = t.chart_vwc_veg || "Veg VWC";
  const flwLabel = t.chart_vwc_flower || "Flower VWC";
  const zoneLegendItems: LegendItem[] = [];
  const ariaParts = [t.chart_vwc_title || "Substrate VWC corridors"];
  let zoneColorIdx = 0;

  const rowsHtml = list
    .map((s) => {
      const isAct = activeSet.has(s.substrate);
      const name = s.names?.[lang] || s.names?.en || s.substrate;
      const veg = Array.isArray(s.veg_vwc_pct) ? s.veg_vwc_pct : ([0, 0] as const);
      const flw = Array.isArray(s.flower_vwc_pct) ? s.flower_vwc_pct : ([0, 0] as const);
      const vegX1 = _clamp(veg[0], 0, 100);
      const vegW = Math.max(1.5, _clamp(veg[1], 0, 100) - vegX1);
      const flwX1 = _clamp(flw[0], 0, 100);
      const flwW = Math.max(1.5, _clamp(flw[1], 0, 100) - flwX1);
      const vegStr = `${fmtNum(veg[0], sep)}–${fmtNum(veg[1], sep)}%`;
      const flwStr = `${fmtNum(flw[0], sep)}–${fmtNum(flw[1], sep)}%`;

      const matchingLive = zones.filter(
        (z): z is LiveZoneReading & { vwc: number } =>
          z.substrate === s.substrate && typeof z.vwc === "number" && Number.isFinite(z.vwc),
      );
      const dotsHtml = matchingLive
        .map((z, pos) => {
          const color = _seriesColor(zoneColorIdx++);
          const label = z.label || z.name || t.chart_live_marker || "Live";
          const vwcStr = `${fmtNum(z.vwc, sep, 1)}%`;
          zoneLegendItems.push({ color, label: `${label} (${vwcStr})`, dot: true });
          ariaParts.push(`${label}: ${vwcStr} VWC`);
          const leftPct = _clamp(z.vwc, 0, 100).toFixed(1);
          const dy = matchingLive.length > 1 ? (pos - (matchingLive.length - 1) / 2) * 5 : 0;
          return `<span class="vwc-live-dot" style="--dot-color: ${color}; left: ${leftPct}%; top: calc(50% + ${dy}px);" title="${esc(label)}: ${esc(vwcStr)} VWC"></span>`;
        })
        .join("");

      return `
        <div class="vwc-row ${isAct ? "is-active" : ""}">
          <div class="vwc-row-label">
            <span class="vwc-sub-name">${esc(name)}</span>
            <span class="vwc-sub-ranges">${esc(vegStr)} / ${esc(flwStr)}</span>
          </div>
          <div class="vwc-track-wrap">
            <svg class="vwc-track-svg" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true">
              <line x1="25" y1="0" x2="25" y2="22" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" vector-effect="non-scaling-stroke" />
              <line x1="50" y1="0" x2="50" y2="22" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" vector-effect="non-scaling-stroke" />
              <line x1="75" y1="0" x2="75" y2="22" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" vector-effect="non-scaling-stroke" />
              <rect x="${vegX1.toFixed(1)}" y="2" width="${vegW.toFixed(1)}" height="8" rx="0.8" ry="2.5" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1" vector-effect="non-scaling-stroke"><title>${esc(vegLabel)}: ${esc(vegStr)}</title></rect>
              <rect x="${flwX1.toFixed(1)}" y="12" width="${flwW.toFixed(1)}" height="8" rx="0.8" ry="2.5" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1" vector-effect="non-scaling-stroke"><title>${esc(flwLabel)}: ${esc(flwStr)}</title></rect>
            </svg>
            ${dotsHtml}
          </div>
        </div>
      `;
    })
    .join("");

  const legend: LegendItem[] = [
    { color: "rgba(76, 175, 80, 0.72)", label: vegLabel },
    { color: "rgba(255, 152, 0, 0.72)", label: flwLabel },
    ...zoneLegendItems,
  ];
  const legendHtml = legend
    .map(
      (item) =>
        `<span class="chart-legend-item"><span class="chart-swatch ${item.dot ? "chart-swatch-dot" : ""}" style="--swatch: ${item.color};"></span>${esc(item.label)}</span>`,
    )
    .join("");

  return `
    <div class="chart-box vwc-chart-box" role="img" aria-label="${esc(ariaParts.join(" · "))}">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${esc(t.chart_vwc_title || "Substrate VWC corridors")}</span>
        <span class="vwc-axis-unit">0–100% VWC</span>
      </div>
      <div class="vwc-rows">${rowsHtml}</div>
      <div class="vwc-axis-row" aria-hidden="true">
        <span class="vwc-axis-spacer"></span>
        <div class="vwc-axis">
          <span class="vwc-tick is-start" style="left: 0%;">0%</span>
          <span class="vwc-tick" style="left: 25%;">25%</span>
          <span class="vwc-tick" style="left: 50%;">50%</span>
          <span class="vwc-tick" style="left: 75%;">75%</span>
          <span class="vwc-tick is-end" style="left: 100%;">100%</span>
        </div>
      </div>
      <div class="chart-legend">${legendHtml}</div>
    </div>
  `;
}
