/**
 * Pure psychrometric, photometric, and EC/RO calculator helpers for the Field Guide card.
 *
 * Constants and formulas match custom_components/kraut_control/engine/psychrometrics.py
 * (Alduchov-Eskridge 1996 Magnus-Tetens formulation).
 */

import { formatCompactDecimal, formatDecimal, formatInteger } from "../../shared/format.ts";
import type { NumberBand, TentContext } from "../../types.ts";
import { CALC_SLIDER_SPECS } from "./constants.ts";
import type {
  BadgeState,
  BadgeToneClass,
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
const MIN_VALID_RH_PCT = 1.0;
const MAX_VALID_RH_PCT = 100.0;
// Full-spectrum white + 660 nm red grow LED approximation (µmol/m²/s per lux; pure 3500K–4000K white ≈ 0.015).
const DEFAULT_LUX_FACTOR = 0.0185;
// Tolerance for IEEE-754 binary float rounding at inclusive band boundaries (e.g. 1.4 + 0.2 < 1.6).
const BAND_BOUNDARY_EPS = 1e-9;

function _normalizeZero(val: number): number {
  return val === 0 ? 0 : val;
}

function _isValidTemp(tempC: number): boolean {
  // -MAGNUS_C (-243.04 °C) > -KELVIN_OFFSET (-273.15 °C), so valid temps also guarantee T_K > 30 K.
  return Number.isFinite(tempC) && tempC > -MAGNUS_C;
}

function _nonNegFinite(val: number): number {
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function _sanitizeTemp(val: number, fallback: number): number {
  return _isValidTemp(val) ? _normalizeZero(val) : fallback;
}

function _interpolate(template: string, values: Readonly<Record<string, string>>): string {
  // Single-pass own-property lookup avoids `$`-pattern expansion and cross-placeholder injection.
  return template.replace(/\{([a-z0-9_]+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}

export interface RoMixResult {
  readonly tapL: number;
  readonly roL: number;
  readonly tapPct: number;
  readonly roPct: number;
  readonly noRoNeeded: boolean;
}

export interface PsychrometricMetrics {
  readonly leafTempC: number;
  readonly leafVpd: number;
  readonly dewPointC: number;
  readonly spreadC: number;
}

export interface ComputedCalculatorState {
  readonly sep: string;
  readonly numLocale: string;
  readonly isRev: boolean;
  readonly dli: number;
  readonly effPpfd: number;
  readonly luxEst: number;
  readonly luxStr: string;
  readonly dliState: BadgeState;
  readonly dliTentBadge: BadgeState | null;
  readonly metrics: PsychrometricMetrics;
  readonly vpdState: BadgeState;
  readonly moldState: BadgeState;
  readonly vpdTentBadge: BadgeState | null;
  readonly nightRh: number;
  readonly tentAh: number;
  readonly roomAh: number;
  readonly deltaAh: number;
  readonly nightState: BadgeState;
  readonly intakeState: BadgeState;
  readonly ppm500: number;
  readonly ppm640: number;
  readonly ppm700: number;
  readonly mix: RoMixResult;
  readonly mixNote: string;
}

export function svpKpa(tempC: number): number {
  if (!_isValidTemp(tempC)) return Number.NaN;
  // Divide before multiplying by MAGNUS_B so extreme finite temps never overflow the numerator.
  return MAGNUS_A * Math.exp(MAGNUS_B * (tempC / (tempC + MAGNUS_C)));
}

export function fmtNum(val: unknown, decimalSep = ".", decimals: number | null = null): string {
  if (val === null || val === undefined) return "";
  let num: number;
  if (typeof val === "number") {
    num = val;
  } else if (typeof val === "string") {
    if (val.trim() === "") return "";
    num = Number(val);
  } else {
    return "";
  }
  if (!Number.isFinite(num)) return String(val);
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

// Floor at 1% (not 0%) so Math.log(rh / 100) in dewPointC never yields -Infinity / NaN;
// matches engine/psychrometrics.py clamp_rh_pct (NaN -> 1%, +Infinity -> 100%, -Infinity -> 1%).
export function clampRhPct(rhPct: number): number {
  if (typeof rhPct !== "number" || Number.isNaN(rhPct)) return MIN_VALID_RH_PCT;
  return Math.min(MAX_VALID_RH_PCT, Math.max(MIN_VALID_RH_PCT, rhPct));
}

export function dewPointC(tempC: number, rhPct: number): number {
  if (!_isValidTemp(tempC)) return Number.NaN;
  const safeRh = clampRhPct(rhPct);
  const negLnRh = -Math.log(safeRh / 100);
  if (negLnRh <= 0) return _normalizeZero(tempC);
  // Cancellation-free form of (c * gamma) / (b - gamma): strictly <= tempC and
  // avoids subtracting nearly-equal terms across the full Magnus domain.
  const u = MAGNUS_C + tempC;
  return _normalizeZero(tempC - u / (1 + (MAGNUS_B * MAGNUS_C) / (negLnRh * u)));
}

export function absHumidityGm3(tempC: number, rhPct: number): number {
  if (!_isValidTemp(tempC)) return Number.NaN;
  const safeRh = clampRhPct(rhPct);
  const eaKpa = svpKpa(tempC) * (safeRh / 100);
  return (eaKpa * WATER_VAPOR_DENSITY_FACTOR) / (tempC + KELVIN_OFFSET);
}

// Assumes constant absolute humidity (sealed tent cooldown) to project lights-off RH spikes.
export function estimateRhAtTemp(curTempC: number, curRhPct: number, targetTempC: number): number {
  const ah = absHumidityGm3(curTempC, curRhPct);
  if (!Number.isFinite(ah) || !_isValidTemp(targetTempC) || ah <= 0) {
    return MIN_VALID_RH_PCT;
  }
  const esTarget = svpKpa(targetTempC);
  if (esTarget <= 0) {
    // Below ~-237 °C Magnus SVP underflows to 0; any positive moisture is fully saturated.
    return MAX_VALID_RH_PCT;
  }
  const eaTarget = (ah * (targetTempC + KELVIN_OFFSET)) / WATER_VAPOR_DENSITY_FACTOR;
  return clampRhPct((eaTarget / esTarget) * 100);
}

export function calcRoMix(tapEc: number, targetEc: number, totalL: number): RoMixResult {
  const safeTotalL = _nonNegFinite(totalL);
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
  if (!_isValidTemp(airTempC)) {
    return {
      leafTempC: Number.NaN,
      leafVpd: Number.NaN,
      dewPointC: Number.NaN,
      spreadC: Number.NaN,
    };
  }
  const safeRh = clampRhPct(rhPct);
  const dp = dewPointC(airTempC, safeRh);
  const rawLeafTemp = airTempC + leafOffsetC;
  if (!_isValidTemp(rawLeafTemp)) {
    return {
      leafTempC: Number.NaN,
      leafVpd: Number.NaN,
      dewPointC: dp,
      spreadC: Number.NaN,
    };
  }
  const leafTempC = _normalizeZero(rawLeafTemp);
  const avp = svpKpa(airTempC) * (safeRh / 100);
  const leafVpd = _normalizeZero(Math.max(0, svpKpa(leafTempC) - avp));
  const spreadC = _normalizeZero(leafTempC - dp);
  return { leafTempC, leafVpd, dewPointC: dp, spreadC };
}

export function bandClass(
  val: number,
  band: NumberBand | null | undefined,
  margin: number,
): BadgeToneClass {
  if (
    !Array.isArray(band) ||
    band.length < 2 ||
    !Number.isFinite(val) ||
    !Number.isFinite(band[0]) ||
    !Number.isFinite(band[1])
  ) {
    return "badge-soft";
  }
  const lo = Math.min(band[0], band[1]);
  const hi = Math.max(band[0], band[1]);
  const bandEps = BAND_BOUNDARY_EPS * Math.max(1, Math.abs(lo), Math.abs(hi));
  if (val >= lo - bandEps && val <= hi + bandEps) return "badge-ok";
  const safeMargin = _nonNegFinite(margin);
  const warnEps = BAND_BOUNDARY_EPS * Math.max(1, Math.abs(lo), Math.abs(hi), safeMargin);
  if (val >= lo - safeMargin - warnEps && val <= hi + safeMargin + warnEps) return "badge-warn";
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
  const cleanName = typeof tentName === "string" ? tentName.trim() : "";
  if (
    !cleanName ||
    !Array.isArray(band) ||
    band.length < 2 ||
    !Number.isFinite(val) ||
    !Number.isFinite(band[0]) ||
    !Number.isFinite(band[1])
  ) {
    return null;
  }
  const lo = Math.min(band[0], band[1]);
  const hi = Math.max(band[0], band[1]);
  const cleanUnit = typeof unit === "string" ? unit.trim() : "";
  const bandRange = `${fmtNum(lo, decimalSep, decimals)}–${fmtNum(hi, decimalSep, decimals)}`;
  const bandStr = cleanUnit ? `${bandRange} ${cleanUnit}` : bandRange;
  if (val < lo) {
    return {
      text: _interpolate(t.calc_tent_low, { tent: cleanName, band: bandStr }),
      cls: "badge-warn",
    };
  }
  if (val > hi) {
    return {
      text: _interpolate(t.calc_tent_high, { tent: cleanName, band: bandStr }),
      cls: "badge-warn",
    };
  }
  return {
    text: _interpolate(t.calc_tent_in, { tent: cleanName, band: bandStr }),
    cls: "badge-ok",
  };
}

export type VpdZoneKey = keyof FieldGuideUiStrings["vpd_bands"];
export type StatusTone = BadgeToneClass;

const _VPD_ZONE_TONES: Readonly<Record<VpdZoneKey, BadgeToneClass>> = Object.freeze(
  Object.assign(Object.create(null) as Record<VpdZoneKey, BadgeToneClass>, {
    low: "badge-danger",
    propagation: "badge-info",
    seedling: "badge-info",
    veg: "badge-ok",
    flower: "badge-ok",
    high: "badge-warn",
  }),
);

/** Classify Leaf VPD (and optional dew-point spread) into its canonical zone key (SSOT for status pills and heatmap). */
export function classifyVpdZone(vpd: number, spreadC?: number, minDewSpreadC?: number): VpdZoneKey {
  if (!Number.isFinite(vpd)) return vpd === Number.POSITIVE_INFINITY ? "high" : "low";
  const spreadDanger =
    typeof minDewSpreadC === "number" && Number.isFinite(minDewSpreadC) && minDewSpreadC > 0
      ? Math.min(2.0, minDewSpreadC)
      : 2.0;
  if ((spreadC !== undefined && spreadC < spreadDanger) || vpd < 0.3) return "low";
  if (vpd <= 0.6) return "propagation";
  if (vpd <= 0.8) return "seedling";
  if (vpd <= 1.2) return "veg";
  if (vpd <= 1.6) return "flower";
  return "high";
}

/** Classify predicted lights-off night RH into its semantic status tone (SSOT for status pill and chart bar). */
export function nightSpikeTone(nightRh: number): BadgeToneClass {
  if (!Number.isFinite(nightRh)) return "badge-soft";
  if (nightRh >= 75) return "badge-danger";
  if (nightRh >= 62) return "badge-warn";
  return "badge-ok";
}

/** Classify Tent − Room absolute humidity delta (g/m³) into its semantic status tone (SSOT for status pill and chart bar). */
export function intakeTone(deltaAh: number): BadgeToneClass {
  if (!Number.isFinite(deltaAh)) return "badge-soft";
  if (deltaAh >= 1.0) return "badge-ok";
  if (deltaAh > 0.2) return "badge-warn";
  return "badge-danger";
}

export function dliStatus(dli: number, t: FieldGuideUiStrings): BadgeState {
  if (!Number.isFinite(dli)) return { cls: "badge-soft", text: "—" };
  if (dli < 6) return { cls: "badge-info", text: t.dli_bands.low };
  if (dli < 12) return { cls: "badge-info", text: t.dli_bands.propagation };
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

export function moldStatus(
  spread: number,
  t: FieldGuideUiStrings,
  minDewSpreadC?: number,
  sep = ".",
): BadgeState {
  if (!Number.isFinite(spread)) return { cls: "badge-soft", text: "—" };
  if (
    typeof minDewSpreadC === "number" &&
    Number.isFinite(minDewSpreadC) &&
    minDewSpreadC > 0 &&
    minDewSpreadC < 2.0
  ) {
    const riskFloor = minDewSpreadC;
    const safeFloor = riskFloor + 1.0;
    const riskStr = fmtNum(riskFloor, sep, 1);
    const safeStr = fmtNum(safeFloor, sep, 1);
    if (spread >= safeFloor) {
      return {
        cls: "badge-ok",
        text: _interpolate(t.mold_safe_threshold, { safe: safeStr }),
      };
    }
    if (spread >= riskFloor) {
      return {
        cls: "badge-warn",
        text: _interpolate(t.mold_watch_threshold, { risk: riskStr, safe: safeStr }),
      };
    }
    return {
      cls: "badge-danger",
      text: _interpolate(t.mold_risk_threshold, { risk: riskStr }),
    };
  }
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

function _scalePpm(ecVal: number, factor: number): number {
  const raw = Math.round(ecVal * factor);
  return Number.isFinite(raw) ? raw : 0;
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
  const safeHours = Math.min(24, _nonNegFinite(inputs.hours));
  const safePpfd = _nonNegFinite(inputs.ppfd);
  const safeTargetDli = _nonNegFinite(inputs.targetDli);
  // Multiply by (safeHours * 3600) / 1e6 (<= 0.0864) so extreme finite PPFD cannot overflow.
  const dli = isRev ? safeTargetDli : safePpfd * ((safeHours * 3600) / 1_000_000);
  const rawPpfd = isRev
    ? safeHours > 0
      ? Math.round((safeTargetDli / (safeHours * 3600)) * 1_000_000)
      : 0
    : safePpfd;
  const effPpfd = Number.isFinite(rawPpfd) ? rawPpfd : 0;
  const rawLux = Math.round(effPpfd / DEFAULT_LUX_FACTOR);
  const luxEst = Number.isFinite(rawLux) ? rawLux : 0;

  const safeAirTemp = _sanitizeTemp(inputs.airTemp, CALC_SLIDER_SPECS.airTemp.defaultVal);
  const safeRh = clampRhPct(inputs.rh);
  const safeLeafOffset =
    Number.isFinite(inputs.leafOffset) && _isValidTemp(safeAirTemp + inputs.leafOffset)
      ? _normalizeZero(inputs.leafOffset)
      : 0;
  const safeNightTemp = _sanitizeTemp(inputs.nightTemp, safeAirTemp);
  const safeRoomTemp = _sanitizeTemp(inputs.roomTemp, CALC_SLIDER_SPECS.roomTemp.defaultVal);
  const safeRoomRh = clampRhPct(inputs.roomRh);

  const m = calcMetrics(safeAirTemp, safeRh, safeLeafOffset);
  const nightRh = estimateRhAtTemp(safeAirTemp, safeRh, safeNightTemp);
  const tentAh = absHumidityGm3(safeAirTemp, safeRh);
  const roomAh = absHumidityGm3(safeRoomTemp, safeRoomRh);
  const deltaAh = _normalizeZero(tentAh - roomAh);
  const mix = calcRoMix(inputs.tapEc, inputs.baseEc, inputs.mixLiters);
  const mixNote = mix.noRoNeeded
    ? t.calc_ro_none
    : _interpolate(t.calc_ro_ratio, {
        tap: String(mix.tapPct),
        ro: String(mix.roPct),
        ec: fmtNum(Math.max(0, inputs.baseEc), sep, 2),
      });
  const safeEc = _nonNegFinite(inputs.ecVal);

  const activeMinDewSpreadC =
    activeCtx?.phase === "propagation"
      ? (activeCtx.targets?.dp_spread_c ?? 0.5)
      : activeCtx?.targets?.dp_spread_c;

  return {
    sep,
    numLocale,
    isRev,
    dli,
    effPpfd,
    luxEst,
    luxStr: formatInteger(luxEst, numLocale),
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
    moldState: moldStatus(m.spreadC, t, activeMinDewSpreadC, sep),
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
    ppm500: _scalePpm(safeEc, 500),
    ppm640: _scalePpm(safeEc, 640),
    ppm700: _scalePpm(safeEc, 700),
    mix,
    mixNote,
  };
}
