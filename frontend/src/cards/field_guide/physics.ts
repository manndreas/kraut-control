/**
 * Pure psychrometric, photometric, and EC/RO calculator helpers for the Field Guide card.
 *
 * Constants match custom_components/kraut_control/engine/psychrometrics.py
 * (Alduchov-Eskridge 1996 Magnus-Tetens formulation).
 */

import { formatCompactDecimal, formatDecimal } from "../../shared/format.ts";
import type { NumberBand, TentContext } from "../../types.ts";
import type {
  BadgeState,
  CalculatorInputs,
  FieldGuideLocale,
  FieldGuideUiStrings,
} from "./types.ts";

const MAGNUS_A = 0.61094;
const MAGNUS_B = 17.625;
const MAGNUS_C = 243.04;
// 1000 / R_v (g·K/(m³·kPa)) from the ideal gas law for water vapor (R_v = 0.46152 kJ/(kg·K)).
const WATER_VAPOR_DENSITY_FACTOR = 2166.74;
const KELVIN_OFFSET = 273.15;
// Typical µmol/m²/s per lux conversion for full-spectrum 3500K–4000K white grow LEDs.
const DEFAULT_LUX_FACTOR = 0.0185;

export interface RoMixResult {
  tapL: number;
  roL: number;
  tapPct: number;
  roPct: number;
  noRoNeeded: boolean;
}

export interface PsychrometricMetrics {
  leafTempC: number;
  leafVpd: number;
  dewPointC: number;
  spreadC: number;
}

export interface ComputedCalculatorState {
  sep: string;
  numLocale: string;
  isRev: boolean;
  dli: number;
  effPpfd: number;
  luxEst: number;
  luxStr: string;
  dliState: BadgeState;
  dliTentBadge: BadgeState | null;
  metrics: PsychrometricMetrics;
  vpdState: BadgeState;
  moldState: BadgeState;
  vpdTentBadge: BadgeState | null;
  nightRh: number;
  tentAh: number;
  roomAh: number;
  deltaAh: number;
  nightState: BadgeState;
  intakeState: BadgeState;
  ppm500: number;
  ppm640: number;
  ppm700: number;
  mix: RoMixResult;
  mixNote: string;
}

export function svpKpa(tempC: number): number {
  if (!Number.isFinite(tempC) || tempC <= -MAGNUS_C) return Number.NaN;
  return MAGNUS_A * Math.exp((MAGNUS_B * tempC) / (tempC + MAGNUS_C));
}

export function fmtNum(val: unknown, decimalSep = ".", decimals: number | null = null): string {
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val ?? "");
  const lang = decimalSep === "," ? "de" : "en";
  if (decimals !== null) {
    return formatDecimal(num, decimals, lang);
  }
  return formatCompactDecimal(num, 1, lang);
}

/** Return locale-appropriate percent suffix (`"\u00a0%"` for DIN 5008 comma-decimal locales, `"%"` otherwise). */
export function pctSuffix(decimalSep = "."): string {
  return decimalSep === "," ? "\u00a0%" : "%";
}

// Floor at 1% (not 0%) so Math.log(rh / 100) in calcMetrics never yields -Infinity / NaN.
export function clampRhPct(rhPct: number): number {
  if (!Number.isFinite(rhPct)) return 1.0;
  return Math.min(100.0, Math.max(1.0, rhPct));
}

export function absHumidityGm3(tempC: number, rhPct: number): number {
  const safeRh = clampRhPct(rhPct);
  const eaKpa = svpKpa(tempC) * (safeRh / 100);
  return (eaKpa * WATER_VAPOR_DENSITY_FACTOR) / (tempC + KELVIN_OFFSET);
}

// Assumes constant absolute humidity (sealed tent cooldown) to project lights-off RH spikes.
export function estimateRhAtTemp(curTempC: number, curRhPct: number, targetTempC: number): number {
  const ah = absHumidityGm3(curTempC, curRhPct);
  const eaTarget = (ah * (targetTempC + KELVIN_OFFSET)) / WATER_VAPOR_DENSITY_FACTOR;
  const esTarget = svpKpa(targetTempC);
  return clampRhPct((eaTarget / esTarget) * 100);
}

export function calcRoMix(tapEc: number, targetEc: number, totalL: number): RoMixResult {
  const safeTotalL = Number.isFinite(totalL) ? Math.max(0, totalL) : 0;
  if (!Number.isFinite(tapEc) || tapEc <= 0 || !Number.isFinite(targetEc) || tapEc <= targetEc) {
    return { tapL: safeTotalL, roL: 0, tapPct: 100, roPct: 0, noRoNeeded: true };
  }
  const ratio = Math.min(1, Math.max(0, targetEc / tapEc));
  const tapL = safeTotalL * ratio;
  const roL = Math.max(0, safeTotalL - tapL);
  const tapPct = Math.round(ratio * 100);
  return { tapL, roL, tapPct, roPct: 100 - tapPct, noRoNeeded: false };
}

export function calcMetrics(
  airTempC: number,
  rhPct: number,
  leafOffsetC: number,
): PsychrometricMetrics {
  const safeRh = clampRhPct(rhPct);
  const leafTempC = airTempC + leafOffsetC;
  const avp = svpKpa(airTempC) * (safeRh / 100);
  const leafVpd = Math.max(0, svpKpa(leafTempC) - avp);
  const gamma = Math.log(safeRh / 100) + (MAGNUS_B * airTempC) / (MAGNUS_C + airTempC);
  const dewPointC = (MAGNUS_C * gamma) / (MAGNUS_B - gamma);
  const spreadC = leafTempC - dewPointC;
  return { leafTempC, leafVpd, dewPointC, spreadC };
}

export function bandClass(
  val: number,
  band: NumberBand | null | undefined,
  margin: number,
): string {
  if (!Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) {
    return "badge-soft";
  }
  if (val >= band[0] && val <= band[1]) return "badge-ok";
  if (val >= band[0] - margin && val <= band[1] + margin) return "badge-warn";
  return "badge-danger";
}

export function tentBandCompare(
  val: number,
  band: NumberBand | null | undefined,
  unit: string,
  decimals: number,
  t: FieldGuideUiStrings,
  decimalSep: string,
  tentName: string | undefined,
): BadgeState | null {
  if (!tentName || !Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) {
    return null;
  }
  const bandStr =
    `${fmtNum(band[0], decimalSep, decimals)}–${fmtNum(band[1], decimalSep, decimals)} ${unit}`.trim();
  if (val < band[0]) {
    return {
      text: t.calc_tent_low.replace("{tent}", tentName).replace("{band}", bandStr),
      cls: "badge-warn",
    };
  }
  if (val > band[1]) {
    return {
      text: t.calc_tent_high.replace("{tent}", tentName).replace("{band}", bandStr),
      cls: "badge-warn",
    };
  }
  return {
    text: t.calc_tent_in.replace("{tent}", tentName).replace("{band}", bandStr),
    cls: "badge-ok",
  };
}

export type VpdZoneKey = keyof FieldGuideUiStrings["vpd_bands"];
export type StatusTone = "badge-ok" | "badge-info" | "badge-warn" | "badge-danger" | "badge-soft";

const _VPD_ZONE_TONES: Readonly<Record<VpdZoneKey, StatusTone>> = {
  low: "badge-danger",
  seedling: "badge-info",
  veg: "badge-ok",
  flower: "badge-ok",
  high: "badge-warn",
};

/** Classify Leaf VPD (and optional dew-point spread) into its canonical zone key (SSOT for status pills and heatmap). */
export function classifyVpdZone(vpd: number, spreadC?: number): VpdZoneKey {
  if ((spreadC !== undefined && spreadC < 2.0) || vpd < 0.4) return "low";
  if (vpd <= 0.8) return "seedling";
  if (vpd <= 1.2) return "veg";
  if (vpd <= 1.6) return "flower";
  return "high";
}

/** Classify predicted lights-off night RH into its semantic status tone (SSOT for status pill and chart bar). */
export function nightSpikeTone(nightRh: number): StatusTone {
  if (!Number.isFinite(nightRh)) return "badge-soft";
  if (nightRh >= 75) return "badge-danger";
  if (nightRh >= 62) return "badge-warn";
  return "badge-ok";
}

/** Classify Tent − Room absolute humidity delta (g/m³) into its semantic status tone (SSOT for status pill and chart bar). */
export function intakeTone(deltaAh: number): StatusTone {
  if (!Number.isFinite(deltaAh)) return "badge-soft";
  if (deltaAh >= 1.0) return "badge-ok";
  if (deltaAh > 0.2) return "badge-warn";
  return "badge-danger";
}

export function dliStatus(dli: number, t: FieldGuideUiStrings): BadgeState {
  if (!Number.isFinite(dli)) return { cls: "badge-soft", text: "—" };
  if (dli < 12) return { cls: "badge-info", text: t.dli_bands.low };
  if (dli <= 18) return { cls: "badge-info", text: t.dli_bands.seedling };
  if (dli <= 40) return { cls: "badge-ok", text: t.dli_bands.veg };
  if (dli <= 50) return { cls: "badge-ok", text: t.dli_bands.flower };
  return { cls: "badge-warn", text: t.dli_bands.high };
}

export function vpdStatus(vpd: number, t: FieldGuideUiStrings): BadgeState {
  if (!Number.isFinite(vpd)) return { cls: "badge-soft", text: "—" };
  const zone = classifyVpdZone(vpd);
  return { cls: _VPD_ZONE_TONES[zone], text: t.vpd_bands[zone] };
}

export function moldStatus(spread: number, t: FieldGuideUiStrings): BadgeState {
  if (!Number.isFinite(spread)) return { cls: "badge-soft", text: "—" };
  if (spread >= 3.0) return { cls: "badge-ok", text: t.mold_safe };
  if (spread >= 2.0) return { cls: "badge-warn", text: t.mold_watch };
  return { cls: "badge-danger", text: t.mold_risk };
}

export function nightSpikeStatus(nightRh: number, t: FieldGuideUiStrings): BadgeState {
  const cls = nightSpikeTone(nightRh);
  if (cls === "badge-danger") return { text: t.calc_night_risk, cls };
  if (cls === "badge-warn") return { text: t.calc_night_watch, cls };
  if (cls === "badge-ok") return { text: t.calc_night_safe, cls };
  return { cls, text: "—" };
}

export function intakeStatus(deltaAh: number, t: FieldGuideUiStrings): BadgeState {
  const cls = intakeTone(deltaAh);
  if (cls === "badge-ok") return { text: t.calc_intake_dry, cls };
  if (cls === "badge-warn") return { text: t.calc_intake_marginal, cls };
  if (cls === "badge-danger") return { text: t.calc_intake_wet, cls };
  return { cls, text: "—" };
}

/**
 * Single source of truth for all four interactive calculators.
 */
export function computeCalculatorState(
  inputs: CalculatorInputs,
  loc: FieldGuideLocale,
  activeCtx: TentContext | null,
): ComputedCalculatorState {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const numLocale = loc.number_locale || "en-US";
  const isRev = inputs.dliMode === "dli_to_ppfd";
  const safeHours =
    Number.isFinite(inputs.hours) && inputs.hours > 0 ? Math.min(24, inputs.hours) : 0;
  const dli = isRev ? inputs.targetDli : (inputs.ppfd * safeHours * 3600) / 1_000_000;
  const effPpfd = isRev
    ? safeHours > 0
      ? Math.round((inputs.targetDli * 1_000_000) / (safeHours * 3600))
      : 0
    : inputs.ppfd;
  const luxEst = Math.round(effPpfd / DEFAULT_LUX_FACTOR);
  const m = calcMetrics(inputs.airTemp, inputs.rh, inputs.leafOffset);
  const nightRh = estimateRhAtTemp(inputs.airTemp, inputs.rh, inputs.nightTemp);
  const tentAh = absHumidityGm3(inputs.airTemp, inputs.rh);
  const roomAh = absHumidityGm3(inputs.roomTemp, inputs.roomRh);
  const deltaAh = tentAh - roomAh;
  const mix = calcRoMix(inputs.tapEc, inputs.baseEc, inputs.mixLiters);
  const mixNote = mix.noRoNeeded
    ? t.calc_ro_none
    : t.calc_ro_ratio
        .replace("{tap}", String(mix.tapPct))
        .replace("{ro}", String(mix.roPct))
        .replace("{ec}", fmtNum(inputs.baseEc, sep, 2));

  return {
    sep,
    numLocale,
    isRev,
    dli,
    effPpfd,
    luxEst,
    luxStr: luxEst.toLocaleString(numLocale),
    dliState: dliStatus(dli, t),
    dliTentBadge: tentBandCompare(
      dli,
      activeCtx?.targets?.dli,
      "mol/m²/d",
      0,
      t,
      sep,
      activeCtx?.name,
    ),
    metrics: m,
    vpdState: vpdStatus(m.leafVpd, t),
    moldState: moldStatus(m.spreadC, t),
    vpdTentBadge: tentBandCompare(
      m.leafVpd,
      activeCtx?.targets?.vpd_kpa,
      "kPa",
      2,
      t,
      sep,
      activeCtx?.name,
    ),
    nightRh,
    tentAh,
    roomAh,
    deltaAh,
    nightState: nightSpikeStatus(nightRh, t),
    intakeState: intakeStatus(deltaAh, t),
    // Standard EC-to-PPM scales: 500 (US/Hanna NaCl), 640 (EU/Eutech), 700 (AU/Truncheon KCl).
    ppm500: Math.round(inputs.ecVal * 500),
    ppm640: Math.round(inputs.ecVal * 640),
    ppm700: Math.round(inputs.ecVal * 700),
    mix,
    mixNote,
  };
}
