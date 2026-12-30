/**
 * Pure Greenspan (1977) NIST equilibrium RH calculations, salt-test offset
 * evaluation, optional 2-point linearity check, and locale-aware formatting
 * shared by Settings Hub and Field Guide.
 */

import { formatDecimal, formatPercent, isGermanLang } from "./format.ts";

export type SaltReferenceStandard = "nacl" | "mgcl2" | "custom";
export type FixedSaltType = "nacl" | "mgcl2";

export const SALT_TEMP_MIN_C = 0;
export const SALT_TEMP_MAX_C = 50;
export const DEFAULT_SALT_AMBIENT_TEMP_C = 22;

export const TEMP_OFFSET_MIN_C = -5;
export const TEMP_OFFSET_MAX_C = 5;
export const RH_OFFSET_MIN_PCT = -15;
export const RH_OFFSET_MAX_PCT = 15;

export const CUSTOM_REF_MIN_RH_PCT = 10;
export const CUSTOM_REF_MAX_RH_PCT = 99;
export const LINEARITY_MAX_SPREAD_PCT = 3.0;

// Exact Greenspan (1977) NIST equilibrium RH polynomials over 0..50 °C (mirrors calibration.py).
const _NACL_COEFFS: readonly [number, number, number, number] = Object.freeze([
  75.5106293706291, 0.040050505050585015, -0.0026713286713325674, 2.874902874907814e-5,
]);

const _MGCL2_COEFFS: readonly [number, number, number] = Object.freeze([
  33.66251748251749, -0.007984149184149882, -0.001089044289044274,
]);

const _DECIMAL_TOKEN_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

function _normZero(val: number): number {
  return val === 0 ? 0 : val;
}

function _roundTo(val: number, decimals: number): number {
  const factor = 10 ** decimals;
  return _normZero(Math.round(val * factor) / factor);
}

/** Parse a user-entered decimal string accepting either `.` or `,` as decimal mark. */
export function parseLocaleNumber(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? _normZero(raw) : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replaceAll("\u2212", "-");
  if (!trimmed) return null;
  // Reject strings containing both comma and dot to avoid ambiguous thousands separators.
  if (trimmed.includes(",") && trimmed.includes(".")) return null;
  const canonical = trimmed.replace(",", ".");
  if (!_DECIMAL_TOKEN_RE.test(canonical)) return null;
  const parsed = Number(canonical);
  return Number.isFinite(parsed) ? _normZero(parsed) : null;
}

/**
 * Return Greenspan (1977) NIST equilibrium RH (%) for saturated NaCl or MgCl₂
 * at `tempC`, clamped to 0..50 °C and rounded to 2 decimal places.
 */
export function saltEquilibriumRhPct(salt: FixedSaltType, tempC: number): number {
  const safeT = Number.isFinite(tempC)
    ? Math.min(SALT_TEMP_MAX_C, Math.max(SALT_TEMP_MIN_C, tempC))
    : 20;
  if (salt === "nacl") {
    const [c0, c1, c2, c3] = _NACL_COEFFS;
    const rh = c0 + safeT * (c1 + safeT * (c2 + safeT * c3));
    return _roundTo(rh, 2);
  }
  const [c0, c1, c2] = _MGCL2_COEFFS;
  const rh = c0 + safeT * (c1 + safeT * c2);
  return _roundTo(rh, 2);
}

/** Resolve reference RH (%) for NaCl, MgCl₂, or a validated custom reference (10..99%). */
export function resolveSaltReferenceRh(
  standard: SaltReferenceStandard,
  tempC: number,
  customRefRh: number | null,
): number | null {
  if (standard === "nacl" || standard === "mgcl2") {
    return saltEquilibriumRhPct(standard, tempC);
  }
  if (
    customRefRh === null ||
    !Number.isFinite(customRefRh) ||
    customRefRh < CUSTOM_REF_MIN_RH_PCT ||
    customRefRh > CUSTOM_REF_MAX_RH_PCT
  ) {
    return null;
  }
  return _roundTo(customRefRh, 2);
}

export interface SaltTestPointInput {
  readonly standard: SaltReferenceStandard;
  readonly tempC: number;
  readonly customRefRh: number | null;
  readonly measuredRawRh: number | null;
}

export interface SaltTestPointResult {
  readonly referenceRh: number | null;
  readonly measuredRawRh: number | null;
  readonly offset: number | null;
  readonly correctedRh: number | null;
  readonly inBounds: boolean;
  readonly valid: boolean;
}

/** Evaluate a single salt-test point from pre-offset (raw) measured RH. */
export function evaluateSaltTestPoint(input: SaltTestPointInput): SaltTestPointResult {
  const referenceRh = resolveSaltReferenceRh(input.standard, input.tempC, input.customRefRh);
  const measured =
    input.measuredRawRh !== null &&
    Number.isFinite(input.measuredRawRh) &&
    input.measuredRawRh >= 0 &&
    input.measuredRawRh <= 100
      ? _normZero(input.measuredRawRh)
      : null;

  if (referenceRh === null || measured === null) {
    return {
      referenceRh,
      measuredRawRh: measured,
      offset: null,
      correctedRh: null,
      inBounds: false,
      valid: false,
    };
  }

  const offset = _roundTo(referenceRh - measured, 1);
  const inBounds = offset >= RH_OFFSET_MIN_PCT && offset <= RH_OFFSET_MAX_PCT;
  const correctedRh = _roundTo(Math.min(100, Math.max(0, measured + offset)), 1);

  return {
    referenceRh,
    measuredRawRh: measured,
    offset,
    correctedRh,
    inBounds,
    valid: true,
  };
}

export interface SaltLinearityResult {
  readonly spreadPct: number;
  readonly isLinear: boolean;
}

/** Compare primary and optional 2nd-point offsets to flag non-linear probe drift (> 3.0% RH). */
export function evaluateLinearityCheck(
  primaryOffset: number | null,
  secondOffset: number | null,
): SaltLinearityResult | null {
  if (
    primaryOffset === null ||
    secondOffset === null ||
    !Number.isFinite(primaryOffset) ||
    !Number.isFinite(secondOffset)
  ) {
    return null;
  }
  const spreadPct = _roundTo(Math.abs(primaryOffset - secondOffset), 1);
  return {
    spreadPct,
    isLinear: spreadPct <= LINEARITY_MAX_SPREAD_PCT,
  };
}

/** Format a signed calibration offset (`+1.5%`, `−3.5%`, `+0.4 °C` in EN; DIN 5008 in DE). */
export function formatSignedOffset(
  offset: number,
  unit: string,
  lang: string | null | undefined,
  decimals = 1,
): string {
  if (!Number.isFinite(offset)) return "—";
  const rounded = _roundTo(offset, decimals);
  const sign = rounded > 0 ? "+" : "";
  if (unit === "%") {
    return `${sign}${formatPercent(rounded, decimals, lang)}`;
  }
  const sep = isGermanLang(lang) ? "\u00a0" : " ";
  return `${sign}${formatDecimal(rounded, decimals, lang)}${unit ? `${sep}${unit}` : ""}`;
}

/** Format a sensor reading value (temperature or RH) in the active locale. */
export function formatSensorMetricValue(
  value: number | null | undefined,
  metric: "temp" | "rh",
  lang: string | null | undefined,
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  if (metric === "rh") {
    return formatPercent(value, 1, lang);
  }
  const sep = isGermanLang(lang) ? "\u00a0" : " ";
  return `${formatDecimal(value, 1, lang)}${sep}°C`;
}

export interface SaltTestLabels {
  readonly calc_cal_heading: string;
  readonly calc_cal_intro: string;
  readonly calc_cal_steps_title: string;
  readonly calc_cal_steps: readonly string[];
  readonly calc_cal_salt_label: string;
  readonly calc_cal_salt_nacl: string;
  readonly calc_cal_salt_mgcl2: string;
  readonly calc_cal_salt_custom: string;
  readonly calc_cal_temp_label: string;
  readonly calc_cal_custom_ref_label: string;
  readonly calc_cal_expected_rh: string;
  readonly calc_cal_sensor_label: string;
  readonly calc_cal_sensor_manual: string;
  readonly calc_cal_measured_label: string;
  readonly calc_cal_use_live_btn: string;
  readonly calc_cal_offset_out: string;
  readonly calc_cal_corrected_out: string;
  readonly calc_cal_out_of_bounds: string;
  readonly calc_cal_apply_btn: string;
  readonly calc_cal_applying: string;
  readonly calc_cal_applied_toast: string;
  readonly calc_cal_apply_error: string;
  readonly calc_cal_admin_hint: string;
  readonly calc_cal_second_point_toggle: string;
  readonly calc_cal_second_salt_label: string;
  readonly calc_cal_second_measured_label: string;
  readonly calc_cal_second_offset_out: string;
  readonly calc_cal_linearity_ok: string;
  readonly calc_cal_linearity_warn: string;
  readonly calc_cal_reminder_tip: string;
  readonly calc_cal_shared_room_note: string;
  readonly calc_cal_current_offset: string;
}

const _DEFAULT_LABELS_EN: SaltTestLabels = Object.freeze({
  calc_cal_heading: "Hygrometer salt-test assistant",
  calc_cal_intro:
    "Verify humidity sensors against a saturated salt slurry (Greenspan 1977 fixed points) and apply the offset directly to KrautControl.",
  calc_cal_steps_title: "How to run a salt test",
  calc_cal_steps: Object.freeze([
    "Mix 1–2 teaspoons of pure table salt (NaCl, no anti-caking additives) or MgCl₂ with a few drops of water in a bottle cap until it forms wet sand (not standing water).",
    "Place the cap and the hygrometer inside an airtight jar or zip-top bag at a stable room temperature (avoid direct sunlight or drafts).",
    "Wait 6–12 hours until both temperature and humidity stay completely steady.",
    "Enter the raw sensor reading below (or pick a bound sensor) and apply the calculated offset.",
  ]),
  calc_cal_salt_label: "Reference salt",
  calc_cal_salt_nacl: "Table salt (NaCl · ~75.3% RH)",
  calc_cal_salt_mgcl2: "Magnesium chloride (MgCl₂ · ~32.8% RH)",
  calc_cal_salt_custom: "Custom reference RH",
  calc_cal_temp_label: "Ambient temperature",
  calc_cal_custom_ref_label: "Custom reference RH",
  calc_cal_expected_rh: "Equilibrium reference RH",
  calc_cal_sensor_label: "Bound humidity sensor",
  calc_cal_sensor_manual: "Manual reading (no sensor selected)",
  calc_cal_measured_label: "Measured sensor reading",
  calc_cal_use_live_btn: "Use live raw reading",
  calc_cal_offset_out: "Calculated calibration offset",
  calc_cal_corrected_out: "Corrected reading",
  calc_cal_out_of_bounds:
    "Offset {offset} exceeds the safe ±15% limit — inspect or replace the sensor.",
  calc_cal_apply_btn: "Apply offset to sensor",
  calc_cal_applying: "Applying…",
  calc_cal_applied_toast: "Applied {offset} calibration offset to {name}.",
  calc_cal_apply_error: "Could not apply calibration offset:",
  calc_cal_admin_hint: "Admin permissions are required to save sensor calibration offsets.",
  calc_cal_second_point_toggle: "Optional 2nd reference check (linearity)",
  calc_cal_second_salt_label: "Second reference salt",
  calc_cal_second_measured_label: "Second measured reading",
  calc_cal_second_offset_out: "Second-point offset",
  calc_cal_linearity_ok: "Good linearity (difference {diff}% between both points).",
  calc_cal_linearity_warn:
    "Non-linear drift detected ({diff}% difference between points) — a single-point offset may be inaccurate across the full RH range; consider replacing the sensor.",
  calc_cal_reminder_tip:
    "Tip: capacitive RH sensors drift ~1–2% per year in high humidity. KrautControl reminds you to re-verify after 365 days.",
  calc_cal_shared_room_note: "Shared Lung Room ({tents}): applying updates all linked growboxes.",
  calc_cal_current_offset: "Current offset: {offset} (calibrated {date})",
});

const _DEFAULT_LABELS_DE: SaltTestLabels = Object.freeze({
  calc_cal_heading: "Hygrometer-Salztest-Assistent",
  calc_cal_intro:
    "Feuchtigkeitssensoren mit einer gesättigten Salzlösung prüfen (Greenspan-1977-Fixpunkte) und den Offset direkt in KrautControl übernehmen.",
  calc_cal_steps_title: "So funktioniert der Salztest",
  calc_cal_steps: Object.freeze([
    "1–2 Teelöffel reines Kochsalz (NaCl, ohne Rieselhilfe) oder MgCl₂ in einem Deckel mit wenigen Tropfen Wasser zu nassem Sand verrühren (kein stehendes Wasser).",
    "Deckel und Hygrometer gemeinsam in ein luftdichtes Glas oder einen Zip-Beutel bei stabiler Raumtemperatur legen (keine direkte Sonne oder Zugluft).",
    "6–12 Stunden warten, bis sich Temperatur und Luftfeuchte vollständig stabilisiert haben.",
    "Gemessenen Rohwert unten eintragen (oder verbundenen Sensor auswählen) und den berechneten Offset übernehmen.",
  ]),
  calc_cal_salt_label: "Referenzsalz",
  calc_cal_salt_nacl: "Kochsalz (NaCl · ~75,3\u00a0% rF)",
  calc_cal_salt_mgcl2: "Magnesiumchlorid (MgCl₂ · ~32,8\u00a0% rF)",
  calc_cal_salt_custom: "Eigene Referenz-rF",
  calc_cal_temp_label: "Umgebungstemperatur",
  calc_cal_custom_ref_label: "Eigene Referenz-rF",
  calc_cal_expected_rh: "Gleichgewichts-Referenz-rF",
  calc_cal_sensor_label: "Verbundener Feuchtigkeitssensor",
  calc_cal_sensor_manual: "Manuelle Eingabe (kein Sensor gewählt)",
  calc_cal_measured_label: "Gemessener Sensorwert",
  calc_cal_use_live_btn: "Rohwert übernehmen",
  calc_cal_offset_out: "Berechneter Kalibrierungs-Offset",
  calc_cal_corrected_out: "Korrigierter Messwert",
  calc_cal_out_of_bounds:
    "Offset {offset} überschreitet das sichere ±15\u00a0%-Limit – Sensor prüfen oder ersetzen.",
  calc_cal_apply_btn: "Offset auf Sensor anwenden",
  calc_cal_applying: "Wird angewendet…",
  calc_cal_applied_toast: "Kalibrierungs-Offset {offset} auf {name} angewendet.",
  calc_cal_apply_error: "Kalibrierungs-Offset konnte nicht angewendet werden:",
  calc_cal_admin_hint: "Zum Speichern von Sensor-Offsets sind Admin-Rechte erforderlich.",
  calc_cal_second_point_toggle: "Optionaler 2. Referenzpunkt (Linearitätsprüfung)",
  calc_cal_second_salt_label: "Zweites Referenzsalz",
  calc_cal_second_measured_label: "Zweiter gemessener Wert",
  calc_cal_second_offset_out: "Offset am 2. Punkt",
  calc_cal_linearity_ok: "Gute Linearität (Abweichung {diff}\u00a0% zwischen beiden Punkten).",
  calc_cal_linearity_warn:
    "Nichtlineare Drift erkannt ({diff}\u00a0% Abweichung zwischen den Punkten) – ein Einpunkt-Offset ist über den gesamten rF-Bereich ungenau; Sensor ggf. ersetzen.",
  calc_cal_reminder_tip:
    "Tipp: Kapazitive rF-Sensoren driften bei hoher Luftfeuchte ~1–2\u00a0% pro Jahr. KrautControl erinnert nach 365 Tagen an die Nachprüfung.",
  calc_cal_shared_room_note:
    "Geteilter Lungenraum ({tents}): Übernahme gilt für alle verknüpften Growboxen.",
  calc_cal_current_offset: "Aktueller Offset: {offset} (kalibriert {date})",
});

/** Resolve default bilingual Salt Test labels, overlaying optional Field Guide locale strings. */
export function resolveSaltTestLabels(
  lang: string | null | undefined,
  overrides?: Partial<SaltTestLabels> | null,
): SaltTestLabels {
  const base = isGermanLang(lang) ? _DEFAULT_LABELS_DE : _DEFAULT_LABELS_EN;
  if (!overrides) return base;
  return {
    ...base,
    ...overrides,
    calc_cal_steps:
      Array.isArray(overrides.calc_cal_steps) && overrides.calc_cal_steps.length > 0
        ? overrides.calc_cal_steps
        : base.calc_cal_steps,
  };
}
