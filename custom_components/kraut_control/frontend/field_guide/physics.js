/**
 * Pure psychrometric, photometric, and EC/RO calculator helpers for the Field Guide card.
 *
 * Constants match custom_components/kraut_control/engine/psychrometrics.py
 * (Alduchov-Eskridge 1996 Magnus-Tetens formulation).
 */

export const MAGNUS_A = 0.61094;
export const MAGNUS_B = 17.625;
export const MAGNUS_C = 243.04;
export const WATER_VAPOR_DENSITY_FACTOR = 2166.74;
export const KELVIN_OFFSET = 273.15;
export const DEFAULT_LUX_FACTOR = 0.0185;

export function svpKpa(tempC) {
  return MAGNUS_A * Math.exp((MAGNUS_B * tempC) / (tempC + MAGNUS_C));
}

export function fmtNum(val, decimalSep = ".", decimals = null) {
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val ?? "");
  let text;
  if (decimals !== null) {
    text = num.toFixed(decimals);
  } else {
    const rounded = Math.round(num * 10) / 10;
    text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }
  return decimalSep && decimalSep !== "." ? text.replace(".", decimalSep) : text;
}

export function absHumidityGm3(tempC, rhPct) {
  const eaKpa = svpKpa(tempC) * (rhPct / 100);
  return (eaKpa * WATER_VAPOR_DENSITY_FACTOR) / (tempC + KELVIN_OFFSET);
}

export function estimateRhAtTemp(curTempC, curRhPct, targetTempC) {
  const ah = absHumidityGm3(curTempC, curRhPct);
  const eaTarget = (ah * (targetTempC + KELVIN_OFFSET)) / WATER_VAPOR_DENSITY_FACTOR;
  const esTarget = svpKpa(targetTempC);
  return Math.min(100, Math.max(1, (eaTarget / esTarget) * 100));
}

export function calcRoMix(tapEc, targetEc, totalL) {
  if (tapEc <= 0 || tapEc <= targetEc) {
    return { tapL: totalL, roL: 0, tapPct: 100, roPct: 0, noRoNeeded: true };
  }
  const ratio = Math.min(1, Math.max(0, targetEc / tapEc));
  const tapL = totalL * ratio;
  const roL = Math.max(0, totalL - tapL);
  const tapPct = Math.round(ratio * 100);
  return { tapL, roL, tapPct, roPct: 100 - tapPct, noRoNeeded: false };
}

export function calcMetrics(airTempC, rhPct, leafOffsetC) {
  const leafTempC = airTempC + leafOffsetC;
  const avp = svpKpa(airTempC) * (rhPct / 100);
  const leafVpd = Math.max(0, svpKpa(leafTempC) - avp);
  const gamma = Math.log(rhPct / 100) + (MAGNUS_B * airTempC) / (MAGNUS_C + airTempC);
  const dewPointC = (MAGNUS_C * gamma) / (MAGNUS_B - gamma);
  const spreadC = leafTempC - dewPointC;
  return { leafTempC, leafVpd, dewPointC, spreadC };
}

export function bandClass(val, band, margin) {
  if (!Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) {
    return "badge-soft";
  }
  if (val >= band[0] && val <= band[1]) return "badge-ok";
  if (val >= band[0] - margin && val <= band[1] + margin) return "badge-warn";
  return "badge-danger";
}

export function tentBandCompare(val, band, unit, decimals, t, decimalSep, tentName) {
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

export function dliStatus(dli, t) {
  if (dli < 12) return { cls: "badge-info", text: t.dli_bands.low };
  if (dli <= 18) return { cls: "badge-info", text: t.dli_bands.seedling };
  if (dli <= 40) return { cls: "badge-ok", text: t.dli_bands.veg };
  if (dli <= 50) return { cls: "badge-ok", text: t.dli_bands.flower };
  return { cls: "badge-warn", text: t.dli_bands.high };
}

export function vpdStatus(vpd, t) {
  if (vpd < 0.4) return { cls: "badge-danger", text: t.vpd_bands.low };
  if (vpd <= 0.8) return { cls: "badge-info", text: t.vpd_bands.seedling };
  if (vpd <= 1.2) return { cls: "badge-ok", text: t.vpd_bands.veg };
  if (vpd <= 1.6) return { cls: "badge-ok", text: t.vpd_bands.flower };
  return { cls: "badge-warn", text: t.vpd_bands.high };
}

export function moldStatus(spread, t) {
  if (spread >= 3.0) return { cls: "badge-ok", text: t.mold_safe };
  if (spread >= 2.0) return { cls: "badge-warn", text: t.mold_watch };
  return { cls: "badge-danger", text: t.mold_risk };
}

export function nightSpikeStatus(nightRh, t) {
  if (nightRh >= 75) return { text: t.calc_night_risk, cls: "badge-danger" };
  if (nightRh >= 62) return { text: t.calc_night_watch, cls: "badge-warn" };
  return { text: t.calc_night_safe, cls: "badge-ok" };
}

export function intakeStatus(deltaAh, t) {
  if (deltaAh >= 1.0) return { text: t.calc_intake_dry, cls: "badge-ok" };
  if (deltaAh > 0.2) return { text: t.calc_intake_marginal, cls: "badge-warn" };
  return { text: t.calc_intake_wet, cls: "badge-danger" };
}

/**
 * Single source of truth for all four interactive calculators (shared by initial
 * render and live slider DOM updates so formulas and badges can never drift).
 */
export function computeCalculatorState(inputs, loc, activeCtx) {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const numLocale = loc.number_locale || "en-US";
  const isRev = inputs.dliMode === "dli_to_ppfd";
  const dli = isRev
    ? inputs.targetDli
    : (inputs.ppfd * inputs.hours * 3600) / 1_000_000;
  const effPpfd = isRev
    ? Math.round((inputs.targetDli * 1_000_000) / (inputs.hours * 3600))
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
    ppm500: Math.round(inputs.ecVal * 500),
    ppm640: Math.round(inputs.ecVal * 640),
    ppm700: Math.round(inputs.ecVal * 700),
    mix,
    mixNote,
  };
}
