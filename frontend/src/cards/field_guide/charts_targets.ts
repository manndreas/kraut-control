/**
 * Pure inline SVG chart renderers for the Field Guide Targets tab:
 * 1. Phase target progression bands (Leaf VPD, Day/Night Temp, RH + cap, DLI) with live markers
 * 2. Substrate VWC dryback corridor chart (Veg vs. Flower) with live zone markers
 *
 * Security: renderers return raw SVG/HTML strings for `unsafeHTML`, so all dynamic text and
 * attributes must pass through `escapeHtml()`, and all dynamic map lookups use `Object.hasOwn`.
 */

import { escapeHtml } from "../../markdown.ts";
import type {
  ActiveEntrySummary,
  NumberBand,
  PhaseReference,
  SubstrateReference,
} from "../../types.ts";
import { fmtNum, pctSuffix } from "./physics.ts";
import { type ChartLegendItem, clamp, renderChartLegendHtml, svgValueTag } from "./primitives.ts";
import type {
  FieldGuideUiStrings,
  LiveEntryChartPoint,
  LiveTentReading,
  LiveZoneReading,
  PhaseChartMetric,
} from "./types.ts";

// Base series palette: index 0 uses the AA-contrast primary token, and SVG live markers
// mix 74% with `--primary-text-color` (mirroring `--vwc-dot-ink` in `styles_targets.ts`)
// so every hue clears WCAG AA >= 3:1 across HA Light, Core Light, Dark, and unthemed cards.
const _SERIES_COLORS = [
  "var(--kc-primary-icon, #0d7db0)",
  "#9c27b0",
  "#e91e63",
  "#009688",
  "#ff5722",
  "#5c6bc0",
] as const;

const _BAND_STROKE_OK = "var(--fg-ok-accent, #2e7d32)";
const _BAND_STROKE_WARN = "var(--kc-warn-accent, #af760c)";
const _BAND_STROKE_INFO = "var(--kc-info-accent, #0d7db0)";
const _BAND_STROKE_ERR = "var(--error-color, #db4437)";
const _TEXT_MUTED = "var(--kc-text-muted, #5a5a5a)";
const _TEXT_PRIMARY = "var(--primary-text-color, #212121)";
const _SURFACE_CARD = "var(--ha-card-background, var(--card-background-color, #fff))";
const _GRID_STROKE = "var(--divider-color, rgba(127,127,127,0.22))";

interface PhaseMetricSpec {
  readonly min: number;
  readonly max: number;
  readonly ticks: readonly number[];
  readonly unit: string;
  readonly dec: number;
  readonly tickDec: number;
  readonly key: PhaseChartMetric;
}

// Null-prototype frozen lookup blocks Object.prototype key leaks (e.g. "toString"/"constructor").
const _SPEC_BY_METRIC: Readonly<Record<PhaseChartMetric, PhaseMetricSpec>> = Object.freeze(
  Object.assign(Object.create(null) as Record<PhaseChartMetric, PhaseMetricSpec>, {
    vpd: Object.freeze({
      min: 0.2,
      max: 1.8,
      ticks: Object.freeze([0.4, 0.8, 1.2, 1.6]),
      unit: "kPa",
      dec: 2,
      tickDec: 1,
      key: "vpd",
    }),
    temp: Object.freeze({
      min: 15,
      max: 28,
      ticks: Object.freeze([16, 20, 24, 28]),
      unit: "°C",
      dec: 1,
      tickDec: 0,
      key: "temp",
    }),
    rh: Object.freeze({
      min: 35,
      max: 75,
      ticks: Object.freeze([40, 50, 60, 70]),
      unit: "%",
      dec: 0,
      tickDec: 0,
      key: "rh",
    }),
    dli: Object.freeze({
      min: 0,
      max: 55,
      ticks: Object.freeze([0, 15, 30, 45]),
      unit: "mol/m²/d",
      dec: 0,
      tickDec: 0,
      key: "dli",
    }),
  }),
);

function _seriesColor(index: number): string {
  const len = _SERIES_COLORS.length;
  return _SERIES_COLORS[((index % len) + len) % len];
}

function _seriesInk(color: string): string {
  return `color-mix(in srgb, ${color} 74%, ${_TEXT_PRIMARY})`;
}

function _fmtCoord(value: number): string {
  // Round to 0.1 and add +0 so IEEE-754 negative zero never serializes as "-0.0".
  return (Math.round(value * 10) / 10 + 0).toFixed(1);
}

function _normalizeBand(band: NumberBand | null | undefined): readonly [number, number] | null {
  if (!Array.isArray(band) || band.length < 2) return null;
  const a = band[0];
  const b = band[1];
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return [Math.min(a, b) + 0, Math.max(a, b) + 0];
}

// Use Object.hasOwn so plain WS payloads and null-prototype fallback maps both stay prototype-safe.
function _pickLocalizedName(
  names: Readonly<Record<string, string>> | null | undefined,
  lang: string,
  fallback: string,
): string {
  if (names && typeof names === "object") {
    if (typeof lang === "string" && lang && Object.hasOwn(names, lang)) {
      const localized = names[lang];
      if (typeof localized === "string" && localized.trim()) return localized.trim();
    }
    if (Object.hasOwn(names, "en")) {
      const english = names.en;
      if (typeof english === "string" && english.trim()) return english.trim();
    }
  }
  return fallback.trim();
}

function _uiString(
  t: Partial<FieldGuideUiStrings> | null | undefined,
  key: keyof FieldGuideUiStrings,
  fallback: string,
): string {
  if (t && typeof t === "object" && Object.hasOwn(t, key)) {
    const val = t[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return fallback;
}

function _cleanLabel(raw: unknown, fallback: string): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) return trimmed;
  }
  return fallback;
}

function _resolveMetricSpec(metric: PhaseChartMetric): PhaseMetricSpec {
  return typeof metric === "string" && Object.hasOwn(_SPEC_BY_METRIC, metric)
    ? _SPEC_BY_METRIC[metric]
    : _SPEC_BY_METRIC.vpd;
}

function _formatMetricValue(val: number, spec: PhaseMetricSpec, sep: string, pct: string): string {
  return spec.unit === "%"
    ? `${fmtNum(val, sep, spec.dec)}${pct}`
    : `${fmtNum(val, sep, spec.dec)} ${spec.unit}`;
}

function _shortPhaseLabel(name: string): string {
  const trimmed = name.trim();
  const noParen = trimmed.split("(")[0].trim();
  const parts = noParen
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  let base = (parts[0] || trimmed).replace(/\s+/g, " ");
  // Preserve shared trailing noun for compound names like "Early / Mid Flower" -> "Early Flower".
  if (parts.length >= 2 && !base.includes(" ")) {
    const secondWords = parts[1].split(/\s+/);
    if (secondWords.length >= 2) {
      base = `${base} ${secondWords[secondWords.length - 1]}`;
    }
  }
  return base.length > 13 ? `${base.slice(0, 12)}…` : base;
}

interface LivePhasePoint {
  readonly name: string;
  readonly phaseIdx: number;
  readonly val: number;
  readonly color: string;
}

function _collectActivePhases(
  activeEntries: readonly ActiveEntrySummary[] | null,
  activePhase: string | null,
): Set<string> {
  const activeSet = new Set<string>();
  if (Array.isArray(activeEntries) && activeEntries.length > 0) {
    for (const e of activeEntries) {
      if (typeof e?.phase === "string" && e.phase) activeSet.add(e.phase);
    }
  } else if (typeof activePhase === "string" && activePhase) {
    activeSet.add(activePhase);
  }
  return activeSet;
}

function _collectLivePhasePoints(
  list: readonly PhaseReference[],
  specKey: PhaseChartMetric,
  activePhase: string | null,
  live: LiveTentReading | null,
  liveEntries: readonly LiveEntryChartPoint[] | null,
  liveFallback: string,
): LivePhasePoint[] {
  const livePoints: LivePhasePoint[] = [];
  if (Array.isArray(liveEntries) && liveEntries.length > 0) {
    liveEntries.forEach((entry, idx) => {
      if (!entry || typeof entry.phase !== "string" || !entry.phase || !entry.live) return;
      const phaseIdx = list.findIndex((p) => p.phase === entry.phase);
      const val = entry.live[specKey];
      if (phaseIdx >= 0 && typeof val === "number" && Number.isFinite(val)) {
        livePoints.push({
          name: _cleanLabel(entry.name, liveFallback),
          phaseIdx,
          val,
          color: _seriesColor(idx),
        });
      }
    });
  } else if (live && typeof activePhase === "string" && activePhase) {
    const livePhaseIdx = list.findIndex((p) => p.phase === activePhase);
    const singleVal = live[specKey];
    if (livePhaseIdx >= 0 && typeof singleVal === "number" && Number.isFinite(singleVal)) {
      livePoints.push({
        name: _cleanLabel(live.tentName, liveFallback),
        phaseIdx: livePhaseIdx,
        val: singleVal,
        color: _seriesColor(0),
      });
    }
  }
  return livePoints;
}

function _renderVwcBand(
  rawBand: NumberBand | null | undefined,
  y: number,
  label: string,
  fill: string,
  stroke: string,
  sep: string,
  pct: string,
): { readonly rectHtml: string; readonly rangeText: string } {
  const band = _normalizeBand(rawBand);
  if (!band) {
    return { rectHtml: "", rangeText: "—" };
  }
  const [lo, hi] = band;
  const x1 = clamp(lo, 0, 100);
  const x2 = clamp(hi, 0, 100);
  const w = Math.max(1.5, x2 - x1);
  const x = clamp(x1, 0, 100 - w);
  const rangeText = `${fmtNum(lo, sep)}–${fmtNum(hi, sep)}${pct}`;
  const rectHtml = `<rect x="${_fmtCoord(x)}" y="${y}" width="${_fmtCoord(w)}" height="8" rx="0.8" ry="2.5" fill="${fill}" stroke="${stroke}" stroke-width="1" vector-effect="non-scaling-stroke"><title>${escapeHtml(label)}: ${escapeHtml(rangeText)}</title></rect>`;
  return { rectHtml, rangeText };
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
  const list = Array.isArray(phases)
    ? phases.filter((p): p is PhaseReference => Boolean(p && typeof p === "object"))
    : [];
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

  const spec = _resolveMetricSpec(metric);
  const pct = pctSuffix(sep);
  const liveFallback = _uiString(t, "chart_live_marker", "Live");

  const xAt = (i: number): number => padL + stepX * (i + 0.5);
  const yAt = (v: number): number =>
    padT + plotH * (1 - (clamp(v, spec.min, spec.max) - spec.min) / (spec.max - spec.min));

  const gridLines = spec.ticks
    .map((tick) => {
      const yVal = yAt(tick);
      const y = _fmtCoord(yVal);
      return `
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${_GRID_STROKE}" stroke-width="1" />
        <text x="${padL - 6}" y="${_fmtCoord(yVal + 3.5)}" text-anchor="end" font-size="10.5" fill="${_TEXT_MUTED}">${escapeHtml(fmtNum(tick, sep, spec.tickDec))}</text>
      `;
    })
    .join("");

  const activeSet = _collectActivePhases(activeEntries, activePhase);

  const colHighlights = list
    .map((p, i) => {
      const phaseKey = typeof p.phase === "string" ? p.phase : "";
      if (!activeSet.has(phaseKey)) return "";
      const x = _fmtCoord(padL + stepX * i + 2);
      const w = _fmtCoord(Math.max(4, stepX - 4));
      const selAttr = phaseKey === activePhase ? ' data-selected-phase-col="true"' : "";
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
      const rng = _normalizeBand(getRange(list[i]));
      if (!rng) continue;
      const [lo, hi] = rng;
      const x = xAt(i) + barOffset;
      const yHi = yAt(hi);
      const yLo = yAt(lo);
      pts.push({ x, yHi, yLo });
      const rawH = yLo - yHi;
      const rectH = Math.max(3, rawH);
      const rectY = clamp(yHi - (rectH - rawH) / 2, padT, padT + plotH - rectH);
      const phaseKey = typeof list[i].phase === "string" ? list[i].phase : "";
      const name = _pickLocalizedName(list[i].names, lang, phaseKey);
      const unitTail = spec.unit === "%" ? pct : ` ${spec.unit}`;
      const rangeText = `${fmtNum(lo, sep, spec.dec)}–${fmtNum(hi, sep, spec.dec)}${unitTail}`;
      const tip = name ? `${name}: ${rangeText}` : rangeText;
      bars.push(
        `<rect x="${_fmtCoord(x - barW / 2)}" y="${_fmtCoord(rectY)}" width="${barW}" height="${_fmtCoord(rectH)}" rx="3" fill="${fill}" stroke="${stroke}" stroke-width="1.2"><title>${escapeHtml(tip)}</title></rect>`,
      );
    }
    let poly = "";
    if (pts.length >= 2) {
      const top = pts.map((p) => `${_fmtCoord(p.x)},${_fmtCoord(p.yHi)}`).join(" ");
      const bot = [...pts]
        .reverse()
        .map((p) => `${_fmtCoord(p.x)},${_fmtCoord(p.yLo)}`)
        .join(" ");
      poly = `<polygon points="${top} ${bot}" fill="${fill}" fill-opacity="0.28" />`;
    }
    return `${poly}${bars.join("")}`;
  };

  let seriesSvg = "";
  let legendItems: ChartLegendItem[] = [];

  if (spec.key === "temp") {
    seriesSvg += buildBandSvg(
      (p) => p.day_temp_c,
      "rgba(255, 152, 0, 0.45)",
      _BAND_STROKE_WARN,
      -6,
      9,
    );
    seriesSvg += buildBandSvg(
      (p) => p.night_temp_c,
      "rgba(33, 150, 243, 0.42)",
      _BAND_STROKE_INFO,
      6,
      9,
    );
    legendItems = [
      { color: _BAND_STROKE_WARN, label: _uiString(t, "chart_day_temp", "Day °C") },
      { color: _BAND_STROKE_INFO, label: _uiString(t, "chart_night_temp", "Night °C") },
    ];
  } else if (spec.key === "rh") {
    seriesSvg += buildBandSvg(
      (p) => p.target_rh_pct,
      "rgba(33, 150, 243, 0.42)",
      _BAND_STROKE_INFO,
      0,
      12,
    );
    const capPts: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const cap = list[i].hard_max_rh_pct;
      if (Number.isFinite(cap)) {
        capPts.push(`${_fmtCoord(xAt(i))},${_fmtCoord(yAt(cap))}`);
      }
    }
    if (capPts.length >= 2) {
      seriesSvg += `<polyline points="${capPts.join(" ")}" fill="none" stroke="${_BAND_STROKE_ERR}" stroke-width="1.5" stroke-dasharray="4 3" />`;
    }
    legendItems = [
      { color: _BAND_STROKE_INFO, label: _uiString(t, "chart_target_band", "Target band") },
      { color: _BAND_STROKE_ERR, label: _uiString(t, "chart_rh_cap", "Max RH cap"), dashed: true },
    ];
  } else if (spec.key === "dli") {
    seriesSvg += buildBandSvg(
      (p) => p.dli_mol_m2_d,
      "rgba(255, 193, 7, 0.48)",
      _BAND_STROKE_WARN,
      0,
      12,
    );
    legendItems = [
      { color: _BAND_STROKE_WARN, label: _uiString(t, "chart_target_band", "Target band") },
    ];
  } else {
    seriesSvg += buildBandSvg(
      (p) => p.leaf_vpd_kpa,
      "rgba(76, 175, 80, 0.42)",
      _BAND_STROKE_OK,
      0,
      12,
    );
    legendItems = [
      { color: _BAND_STROKE_OK, label: _uiString(t, "chart_target_band", "Target band") },
    ];
  }

  let liveMarkerSvg = "";
  const livePoints = _collectLivePhasePoints(
    list,
    spec.key,
    activePhase,
    live,
    liveEntries,
    liveFallback,
  );

  const byPhaseIdx = new Map<number, LivePhasePoint[]>();
  for (const pt of livePoints) {
    const grp = byPhaseIdx.get(pt.phaseIdx);
    if (grp) {
      grp.push(pt);
    } else {
      byPhaseIdx.set(pt.phaseIdx, [pt]);
    }
  }
  // Spread multi-tent markers horizontally within a shared phase column and stagger labels.
  for (const group of byPhaseIdx.values()) {
    const spread = Math.max(0, Math.min(16, (stepX - 10) / Math.max(1, group.length)));
    group.forEach((pt, pos) => {
      const dx = (pos - (group.length - 1) / 2) * spread;
      const cx = clamp(xAt(pt.phaseIdx) + dx, padL + 6, W - padR - 6);
      const cy = yAt(pt.val);
      const valStr = _formatMetricValue(pt.val, spec, sep, pct);
      const preferBelow = cy < padT + 22 || (group.length > 1 && pos % 2 === 1);
      const labelY = preferBelow
        ? Math.min(padT + plotH - 4, cy + 17)
        : Math.max(padT + 11, cy - 11);
      // Opaque card-bg halo behind value labels prevents dashed cap lines from striking through text.
      const tagW = Math.min(plotW + 4, Math.max(38, valStr.length * 6.2 + 8));
      const pillX = clamp(cx - tagW / 2, padL - 2, W - padR - tagW + 2);
      const cxStr = _fmtCoord(cx);
      const cyStr = _fmtCoord(cy);
      const ink = _seriesInk(pt.color);
      liveMarkerSvg += `
        <g>
          <title>${escapeHtml(pt.name)}: ${escapeHtml(valStr)}</title>
          <circle cx="${cxStr}" cy="${cyStr}" r="7.4" fill="${_SURFACE_CARD}" fill-opacity="0.92" />
          <circle cx="${cxStr}" cy="${cyStr}" r="5.6" fill="${_SURFACE_CARD}" stroke="${ink}" stroke-width="2.4" />
          <circle cx="${cxStr}" cy="${cyStr}" r="2.5" fill="${ink}" />
          ${svgValueTag({
            x: pillX,
            y: labelY - 10.5,
            width: tagW,
            height: 14,
            textY: labelY,
            label: valStr,
          })}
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
      const phaseKey = typeof p.phase === "string" ? p.phase : "";
      const fullName = _pickLocalizedName(p.names, lang, phaseKey);
      const shortName = _shortPhaseLabel(fullName);
      const isAct = activeSet.has(phaseKey);
      return `<text x="${_fmtCoord(xAt(i))}" y="${H - 12}" text-anchor="middle" font-size="10.5" font-weight="${isAct ? "700" : "500"}" fill="${isAct ? _TEXT_PRIMARY : _TEXT_MUTED}"><title>${escapeHtml(fullName)}</title>${escapeHtml(shortName)}</text>`;
    })
    .join("");

  const legendHtml = renderChartLegendHtml(legendItems);

  const chartTitle = _uiString(t, "chart_phase_title", "Phase targets");
  const scrollAriaLabel = `${chartTitle} (${spec.unit})`;
  const ariaParts = [scrollAriaLabel];
  for (const pt of livePoints) {
    ariaParts.push(`${pt.name}: ${_formatMetricValue(pt.val, spec, sep, pct)}`);
  }

  return `
    <div class="chart-box phase-chart-box">
      <div class="calc-chart-head phase-chart-head">
        <span class="calc-chart-title">${escapeHtml(spec.unit)}</span>
      </div>
      <div class="targets-chart-scroll" tabindex="0" role="region" aria-label="${escapeHtml(scrollAriaLabel)}">
        <svg class="guide-svg-chart" viewBox="0 0 ${W} ${H}" role="img" focusable="false" aria-label="${escapeHtml(ariaParts.join(" · "))}">
          ${gridLines}
          ${colHighlights}
          ${seriesSvg}
          ${liveMarkerSvg}
          ${xLabels}
        </svg>
      </div>
      ${legendHtml}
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
  const list = Array.isArray(substrates)
    ? substrates.filter((s): s is SubstrateReference => Boolean(s && typeof s === "object"))
    : [];
  if (list.length === 0) return "";

  const activeSet = new Set<string>();
  if (Array.isArray(activeEntries) && activeEntries.length > 0) {
    for (const e of activeEntries) {
      if (Array.isArray(e?.substrates)) {
        for (const s of e.substrates) {
          if (typeof s === "string" && s) activeSet.add(s);
        }
      }
    }
  } else if (typeof activeSub === "string" && activeSub) {
    activeSet.add(activeSub);
  }

  const zones = Array.isArray(liveZones) ? liveZones : [];
  const pct = pctSuffix(sep);
  const vwcTitle = _uiString(t, "chart_vwc_title", "Substrate VWC corridors");
  const vegLabel = _uiString(t, "chart_vwc_veg", "Veg VWC");
  const flwLabel = _uiString(t, "chart_vwc_flower", "Flower VWC");
  const liveFallback = _uiString(t, "chart_live_marker", "Live");
  const zoneLegendItems: ChartLegendItem[] = [];
  const ariaParts = [vwcTitle];
  let zoneColorIdx = 0;

  const rowsHtml = list
    .map((s) => {
      const subKey = typeof s.substrate === "string" ? s.substrate : "";
      const isAct = activeSet.has(subKey);
      const name = _pickLocalizedName(s.names, lang, subKey);
      const veg = _renderVwcBand(
        s.veg_vwc_pct,
        2,
        vegLabel,
        "rgba(76, 175, 80, 0.52)",
        _BAND_STROKE_OK,
        sep,
        pct,
      );
      const flw = _renderVwcBand(
        s.flower_vwc_pct,
        12,
        flwLabel,
        "rgba(255, 152, 0, 0.52)",
        _BAND_STROKE_WARN,
        sep,
        pct,
      );

      const matchingLive = subKey
        ? zones.filter(
            (z): z is LiveZoneReading & { vwc: number } =>
              Boolean(z) &&
              z.substrate === subKey &&
              typeof z.vwc === "number" &&
              Number.isFinite(z.vwc),
          )
        : [];
      const stepY = matchingLive.length > 1 ? Math.min(5, 12 / (matchingLive.length - 1)) : 0;
      const dotsHtml = matchingLive
        .map((z, pos) => {
          const color = _seriesColor(zoneColorIdx++);
          const label = _cleanLabel(z.label, _cleanLabel(z.name, liveFallback));
          const vwcStr = `${fmtNum(z.vwc, sep, 1)}${pct}`;
          zoneLegendItems.push({ color, label: `${label} (${vwcStr})`, dot: true });
          ariaParts.push(`${label}: ${vwcStr} VWC`);
          const leftPct = _fmtCoord(clamp(z.vwc, 0, 100));
          const dy = (pos - (matchingLive.length - 1) / 2) * stepY;
          const dyStr = dy === 0 ? "0px" : `${_fmtCoord(dy)}px`;
          return `<span class="vwc-live-dot" style="--dot-color: ${color}; left: ${leftPct}%; top: calc(50% + ${dyStr});" title="${escapeHtml(label)}: ${escapeHtml(vwcStr)} VWC"></span>`;
        })
        .join("");

      return `
        <div class="vwc-row ${isAct ? "is-active" : ""}">
          <div class="vwc-row-label">
            <span class="vwc-sub-name">${escapeHtml(name)}</span>
            <span class="vwc-sub-ranges">${escapeHtml(veg.rangeText)} / ${escapeHtml(flw.rangeText)}</span>
          </div>
          <div class="vwc-track-wrap">
            <svg class="vwc-track-svg" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true" focusable="false">
              <line x1="25" y1="0" x2="25" y2="22" stroke="${_GRID_STROKE}" stroke-width="1" vector-effect="non-scaling-stroke" />
              <line x1="50" y1="0" x2="50" y2="22" stroke="${_GRID_STROKE}" stroke-width="1" vector-effect="non-scaling-stroke" />
              <line x1="75" y1="0" x2="75" y2="22" stroke="${_GRID_STROKE}" stroke-width="1" vector-effect="non-scaling-stroke" />
              ${veg.rectHtml}
              ${flw.rectHtml}
            </svg>
            ${dotsHtml}
          </div>
        </div>
      `;
    })
    .join("");

  const legend: ChartLegendItem[] = [
    { color: _BAND_STROKE_OK, label: vegLabel },
    { color: _BAND_STROKE_WARN, label: flwLabel },
    ...zoneLegendItems,
  ];
  const legendHtml = renderChartLegendHtml(legend);

  return `
    <div class="chart-box vwc-chart-box" role="img" aria-label="${escapeHtml(ariaParts.join(" · "))}">
      <div class="calc-chart-head">
        <span class="calc-chart-title">${escapeHtml(vwcTitle)}</span>
        <span class="vwc-axis-unit">${escapeHtml(`0–100${pct} VWC`)}</span>
      </div>
      <div class="vwc-rows">${rowsHtml}</div>
      <div class="vwc-axis-row" aria-hidden="true">
        <span class="vwc-axis-spacer"></span>
        <div class="vwc-axis">
          <span class="vwc-tick is-start" style="left: 0%;">${escapeHtml(`0${pct}`)}</span>
          <span class="vwc-tick" style="left: 25%;">${escapeHtml(`25${pct}`)}</span>
          <span class="vwc-tick" style="left: 50%;">${escapeHtml(`50${pct}`)}</span>
          <span class="vwc-tick" style="left: 75%;">${escapeHtml(`75${pct}`)}</span>
          <span class="vwc-tick is-end" style="left: 100%;">${escapeHtml(`100${pct}`)}</span>
        </div>
      </div>
      ${legendHtml}
    </div>
  `;
}
