import { describe, expect, test } from "vitest";
import {
  absHumidityGm3,
  bandClass,
  calcMetrics,
  calcRoMix,
  clampRhPct,
  classifyVpdZone,
  computeCalculatorState,
  dewPointC,
  dliStatus,
  estimateRhAtTemp,
  fmtNum,
  intakeStatus,
  intakeTone,
  moldStatus,
  nightSpikeStatus,
  nightSpikeTone,
  pctSuffix,
  svpKpa,
  tentBandCompare,
  vpdStatus,
} from "../src/cards/field_guide/physics.ts";
import type { CalculatorInputs } from "../src/cards/field_guide/types.ts";
import type { NumberBand, TentContext } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

const BASE_CALC_INPUTS: CalculatorInputs = {
  dliMode: "ppfd_to_dli",
  ppfd: 1000,
  targetDli: 35,
  hours: 12,
  airTemp: 25,
  rh: 52,
  leafOffset: -1.5,
  nightTemp: 19,
  roomTemp: 21,
  roomRh: 45,
  ecVal: 1.6,
  tapEc: 0.8,
  baseEc: 0.4,
  mixLiters: 10,
};

describe("psychrometric helpers", () => {
  test("svpKpa computes Alduchov-Eskridge saturation vapor pressure and guards invalid temperatures", () => {
    expect(svpKpa(0)).toBe(0.61094);
    expect(svpKpa(20)).toBeCloseTo(2.3334406231, 10);
    expect(svpKpa(25)).toBeCloseTo(3.1617360357, 10);
    expect(svpKpa(30)).toBeCloseTo(4.2366502513, 10);
    expect(svpKpa(20)).toBeLessThan(svpKpa(25));
    expect(svpKpa(25)).toBeLessThan(svpKpa(30));

    expect(svpKpa(Number.NaN)).toBeNaN();
    expect(svpKpa(Number.POSITIVE_INFINITY)).toBeNaN();
    expect(svpKpa(-243.04)).toBeNaN();
    expect(svpKpa(-300)).toBeNaN();
  });

  test("dewPointC, absHumidityGm3, and clampRhPct match exact formulas and clamp RH to [1, 100]", () => {
    expect(clampRhPct(Number.NaN)).toBe(1);
    expect(clampRhPct(-10)).toBe(1);
    expect(clampRhPct(55)).toBe(55);
    expect(clampRhPct(150)).toBe(100);

    expect(dewPointC(25, 100)).toBe(25);
    expect(dewPointC(25, 55)).toBeCloseTo(15.3344819453, 10);
    expect(dewPointC(24, 0)).toBe(dewPointC(24, 1));
    expect(dewPointC(-243.04, 50)).toBeNaN();

    expect(absHumidityGm3(25, 50)).toBeCloseTo(11.4886130102, 10);
    expect(absHumidityGm3(25, 0)).toBe(absHumidityGm3(25, 1));
    expect(absHumidityGm3(25, 120)).toBe(absHumidityGm3(25, 100));
    expect(absHumidityGm3(-243.04, 50)).toBeNaN();
  });

  test("estimateRhAtTemp projects constant-AH lights-off RH spikes and clamps saturation extremes", () => {
    const nightRh = estimateRhAtTemp(25, 55, 19);
    expect(nightRh).toBeCloseTo(77.705642251, 10);
    // Constant-AH projection is an identity at unchanged temp and reversible when unsaturated.
    expect(estimateRhAtTemp(25, 55, 25)).toBeCloseTo(55, 10);
    expect(estimateRhAtTemp(19, nightRh, 25)).toBeCloseTo(55, 10);

    expect(estimateRhAtTemp(28, 95, 10)).toBe(100);
    expect(estimateRhAtTemp(10, 1, 40)).toBe(1);
  });

  test("calcMetrics computes leaf VPD, dew point, spread, and RH/saturation clamps accurately", () => {
    const led = calcMetrics(25, 55, -1.5);
    expect(led.leafTempC).toBe(23.5);
    expect(led.dewPointC).toBeCloseTo(15.3344819453, 10);
    expect(led.leafVpd).toBeCloseTo(1.1508377455, 10);
    expect(led.spreadC).toBeCloseTo(8.1655180547, 10);

    const warmLeaf = calcMetrics(25, 55, 1.0);
    expect(warmLeaf.leafTempC).toBe(26);
    expect(warmLeaf.dewPointC).toBe(led.dewPointC);
    expect(warmLeaf.leafVpd).toBeCloseTo(1.6162801332, 10);
    expect(warmLeaf.spreadC).toBeCloseTo(10.6655180547, 10);

    // Non-positive RH clamps identically to 1% RH without NaN or Infinity.
    const dryZero = calcMetrics(24, 0, -1.5);
    const dryOne = calcMetrics(24, 1, -1.5);
    expect(dryZero).toEqual(dryOne);
    expect(dryZero.leafTempC).toBe(22.5);
    expect(dryZero.dewPointC).toBeCloseTo(-35.5639076187, 10);
    expect(dryZero.leafVpd).toBeCloseTo(2.6903027011, 10);
    expect(dryZero.spreadC).toBeCloseTo(58.0639076187, 10);

    // Leaf cooler than saturated air clamps leafVpd at 0 while reporting negative dew-point spread.
    const saturated = calcMetrics(24, 120, -2.0);
    expect(saturated).toEqual(calcMetrics(24, 100, -2.0));
    expect(saturated).toEqual({
      leafTempC: 22,
      leafVpd: 0,
      dewPointC: 24,
      spreadC: -2,
    });
  });
});

describe("calcRoMix", () => {
  test("computes exact tap/RO dilution volumes and rounded percentage splits", () => {
    expect(calcRoMix(0.8, 0.4, 10)).toEqual({
      tapL: 5,
      roL: 5,
      tapPct: 50,
      roPct: 50,
      noRoNeeded: false,
    });

    const fractional = calcRoMix(0.9, 0.35, 25);
    expect(fractional.noRoNeeded).toBe(false);
    expect(fractional.tapL).toBeCloseTo(9.7222222222, 10);
    expect(fractional.roL).toBeCloseTo(15.2777777778, 10);
    expect(fractional.tapL + fractional.roL).toBeCloseTo(25, 12);
    expect(fractional.tapPct).toBe(39);
    expect(fractional.roPct).toBe(61);
  });

  test("handles no-RO, zero/negative target EC, and non-positive batch volume boundaries", () => {
    const tapBelowTarget = { tapL: 10, roL: 0, tapPct: 100, roPct: 0, noRoNeeded: true };
    expect(calcRoMix(0.3, 0.4, 10)).toEqual(tapBelowTarget);
    expect(calcRoMix(0.4, 0.4, 10)).toEqual(tapBelowTarget);
    expect(calcRoMix(0, 0.4, 10)).toEqual(tapBelowTarget);

    const pureRo = { tapL: 0, roL: 10, tapPct: 0, roPct: 100, noRoNeeded: false };
    expect(calcRoMix(0.8, 0, 10)).toEqual(pureRo);
    expect(calcRoMix(0.8, -0.2, 10)).toEqual(pureRo);

    const emptyBatch = { tapL: 0, roL: 0, tapPct: 50, roPct: 50, noRoNeeded: false };
    expect(calcRoMix(0.8, 0.4, 0)).toEqual(emptyBatch);
    expect(calcRoMix(0.8, 0.4, -10)).toEqual(emptyBatch);
  });
});

describe("formatting and target-band comparisons", () => {
  test("fmtNum and pctSuffix format compact/fixed decimals across dot and comma locales", () => {
    expect(fmtNum(1.26)).toBe("1.3");
    expect(fmtNum(1.26, ",")).toBe("1,3");
    expect(fmtNum(1.25, ",", 2)).toBe("1,25");
    expect(fmtNum(1.25, "", 2)).toBe("1.25");
    expect(fmtNum(24.0, ",")).toBe("24");
    expect(fmtNum(24.04)).toBe("24");
    expect(fmtNum("18.5", ",", 2)).toBe("18,50");
    expect(fmtNum(Number.NaN)).toBe("NaN");
    expect(fmtNum(Number.POSITIVE_INFINITY)).toBe("Infinity");
    expect(fmtNum(undefined)).toBe("");
    expect(fmtNum(null)).toBe("");
    expect(fmtNum("abc")).toBe("abc");

    expect(pctSuffix()).toBe("%");
    expect(pctSuffix(".")).toBe("%");
    expect(pctSuffix(",")).toBe("\u00a0%");
  });

  test("bandClass classifies in-band, warn-margin, danger, and invalid inputs", () => {
    expect(bandClass(1.0, [1.0, 1.4], 0.2)).toBe("badge-ok");
    expect(bandClass(1.2, [1.0, 1.4], 0.2)).toBe("badge-ok");
    expect(bandClass(1.4, [1.0, 1.4], 0.2)).toBe("badge-ok");

    expect(bandClass(0.75, [1.0, 1.5], 0.25)).toBe("badge-warn");
    expect(bandClass(0.85, [1.0, 1.4], 0.2)).toBe("badge-warn");
    expect(bandClass(1.5, [1.0, 1.4], 0.2)).toBe("badge-warn");
    expect(bandClass(1.75, [1.0, 1.5], 0.25)).toBe("badge-warn");

    // Inclusive boundaries tolerate IEEE-754 binary float rounding (e.g. 1.4 + 0.2 === 1.5999999999999999)
    // while still classifying clearly out-of-band values as danger.
    expect(bandClass(0.1 + 0.2, [0.1, 0.3], 0.1)).toBe("badge-ok");
    expect(bandClass(1.6, [1.0, 1.4], 0.2)).toBe("badge-warn");
    expect(bandClass(0.8, [1.0, 1.4], 0.2)).toBe("badge-warn");
    expect(bandClass(0.9, [1.1, 1.5], 0.2)).toBe("badge-warn");
    expect(bandClass(0.3, [0.1, 0.2], 0.1)).toBe("badge-warn");
    expect(bandClass(5, [1.0, 1.4], 1e10)).toBe("badge-warn");

    expect(bandClass(0.5, [1.0, 1.4], 0.2)).toBe("badge-danger");
    expect(bandClass(0.7999, [1.0, 1.4], 0.2)).toBe("badge-danger");
    expect(bandClass(0.8999, [1.1, 1.5], 0.2)).toBe("badge-danger");
    expect(bandClass(1.6001, [1.0, 1.4], 0.2)).toBe("badge-danger");
    expect(bandClass(1.7, [1.0, 1.4], 0.2)).toBe("badge-danger");
    expect(bandClass(0.99, [1.0, 1.4], 0)).toBe("badge-danger");

    expect(bandClass(1.0, null, 0.2)).toBe("badge-soft");
    expect(bandClass(1.0, undefined, 0.2)).toBe("badge-soft");
    expect(bandClass(1.0, [] as unknown as NumberBand, 0.2)).toBe("badge-soft");
    expect(bandClass(Number.NaN, [1.0, 1.4], 0.2)).toBe("badge-soft");
  });

  test("tentBandCompare builds localized comparison badges and returns null for incomplete inputs", () => {
    const enUi = enLocale.ui;
    const deUi = deLocale.ui;

    expect(tentBandCompare(1.2, [1.0, 1.4], "kPa", 2, enUi, ".", undefined)).toBeNull();
    expect(tentBandCompare(1.2, null, "kPa", 2, enUi, ".", "Tent")).toBeNull();
    expect(
      tentBandCompare(1.2, [1.0] as unknown as NumberBand, "kPa", 2, enUi, ".", "Tent"),
    ).toBeNull();
    expect(tentBandCompare(Number.NaN, [1.0, 1.4], "kPa", 2, enUi, ".", "Tent")).toBeNull();

    expect(tentBandCompare(0.8, [1.0, 1.4], "kPa", 2, enUi, ".", "Tent A")).toEqual({
      cls: "badge-warn",
      text: "Below Tent A target (1.00–1.40 kPa)",
    });
    expect(tentBandCompare(1.0, [1.0, 1.4], "kPa", 2, enUi, ".", "Tent A")).toEqual({
      cls: "badge-ok",
      text: "Matches Tent A target (1.00–1.40 kPa)",
    });
    expect(tentBandCompare(1.4, [1.0, 1.4], "kPa", 2, enUi, ".", "Tent A")).toEqual({
      cls: "badge-ok",
      text: "Matches Tent A target (1.00–1.40 kPa)",
    });
    expect(tentBandCompare(1.6, [1.0, 1.4], "kPa", 2, enUi, ".", "Tent A")).toEqual({
      cls: "badge-warn",
      text: "Above Tent A target (1.00–1.40 kPa)",
    });

    expect(tentBandCompare(1.2, [1.0, 1.4], "kPa", 2, deUi, ",", "Blütezelt")).toEqual({
      cls: "badge-ok",
      text: "Im Zielband von Blütezelt (1,00–1,40 kPa)",
    });
    expect(tentBandCompare(45, [40, 50], "  ", 0, enUi, ".", "Tent A")).toEqual({
      cls: "badge-ok",
      text: "Matches Tent A target (40–50)",
    });
  });
});

describe("status badge and zone classifiers", () => {
  const ui = enLocale.ui;

  test("dliStatus maps every DLI tier to its exact tone and localized label", () => {
    expect(dliStatus(4, ui)).toEqual({ cls: "badge-info", text: ui.dli_bands.low });
    expect(dliStatus(8, ui)).toEqual({ cls: "badge-info", text: ui.dli_bands.propagation });
    expect(dliStatus(15, ui)).toEqual({ cls: "badge-info", text: ui.dli_bands.seedling });
    expect(dliStatus(30, ui)).toEqual({ cls: "badge-ok", text: ui.dli_bands.veg });
    expect(dliStatus(45, ui)).toEqual({ cls: "badge-ok", text: ui.dli_bands.flower });
    expect(dliStatus(55, ui)).toEqual({ cls: "badge-warn", text: ui.dli_bands.high });
  });

  test("classifyVpdZone and vpdStatus map every VPD tier and dew-point spread override", () => {
    expect(classifyVpdZone(0.25)).toBe("low");
    expect(classifyVpdZone(0.45)).toBe("propagation");
    expect(classifyVpdZone(0.7)).toBe("seedling");
    expect(classifyVpdZone(1.0)).toBe("veg");
    expect(classifyVpdZone(1.4)).toBe("flower");
    expect(classifyVpdZone(1.9)).toBe("high");
    expect(classifyVpdZone(1.1, 1.5)).toBe("low");

    expect(vpdStatus(0.25, ui)).toEqual({ cls: "badge-danger", text: ui.vpd_bands.low });
    expect(vpdStatus(0.45, ui)).toEqual({ cls: "badge-info", text: ui.vpd_bands.propagation });
    expect(vpdStatus(0.7, ui)).toEqual({ cls: "badge-info", text: ui.vpd_bands.seedling });
    expect(vpdStatus(1.0, ui)).toEqual({ cls: "badge-ok", text: ui.vpd_bands.veg });
    expect(vpdStatus(1.4, ui)).toEqual({ cls: "badge-ok", text: ui.vpd_bands.flower });
    expect(vpdStatus(1.9, ui)).toEqual({ cls: "badge-warn", text: ui.vpd_bands.high });
  });

  test("moldStatus, nightSpikeStatus, and intakeStatus return exact tones and labels", () => {
    expect(moldStatus(3.5, ui)).toEqual({ cls: "badge-ok", text: ui.mold_safe });
    expect(moldStatus(2.2, ui)).toEqual({ cls: "badge-warn", text: ui.mold_watch });
    expect(moldStatus(1.5, ui)).toEqual({ cls: "badge-danger", text: ui.mold_risk });

    expect(nightSpikeTone(55)).toBe("badge-ok");
    expect(nightSpikeTone(65)).toBe("badge-warn");
    expect(nightSpikeTone(78)).toBe("badge-danger");
    expect(nightSpikeStatus(55, ui)).toEqual({ cls: "badge-ok", text: ui.calc_night_safe });
    expect(nightSpikeStatus(65, ui)).toEqual({ cls: "badge-warn", text: ui.calc_night_watch });
    expect(nightSpikeStatus(78, ui)).toEqual({ cls: "badge-danger", text: ui.calc_night_risk });

    expect(intakeTone(1.5)).toBe("badge-ok");
    expect(intakeTone(0.5)).toBe("badge-warn");
    expect(intakeTone(0.1)).toBe("badge-danger");
    expect(intakeStatus(1.5, ui)).toEqual({ cls: "badge-ok", text: ui.calc_intake_dry });
    expect(intakeStatus(0.5, ui)).toEqual({ cls: "badge-warn", text: ui.calc_intake_marginal });
    expect(intakeStatus(0.1, ui)).toEqual({ cls: "badge-danger", text: ui.calc_intake_wet });
  });

  test("all status badge helpers return soft placeholder badge for NaN and Infinity", () => {
    const fallback = { cls: "badge-soft", text: "—" } as const;
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(dliStatus(bad, ui)).toEqual(fallback);
      expect(vpdStatus(bad, ui)).toEqual(fallback);
      expect(moldStatus(bad, ui)).toEqual(fallback);
      expect(nightSpikeStatus(bad, ui)).toEqual(fallback);
      expect(intakeStatus(bad, ui)).toEqual(fallback);
    }
  });
});

describe("computeCalculatorState", () => {
  const activeCtx: TentContext = {
    name: "Flower Tent",
    targets: { dli: [40, 50], vpd_kpa: [1.2, 1.4] },
  };

  test("computes complete forward ppfd_to_dli calculator state with German locale and active tent targets", () => {
    const st = computeCalculatorState(BASE_CALC_INPUTS, deLocale, activeCtx);

    expect(st.sep).toBe(",");
    expect(st.numLocale).toBe("de-DE");
    expect(st.isRev).toBe(false);
    expect(st.dli).toBeCloseTo(43.2, 12);
    expect(st.effPpfd).toBe(1000);
    expect(st.luxEst).toBe(54054);
    expect(st.luxStr).toBe("54.054");
    expect(st.dliState).toEqual({ cls: "badge-ok", text: deLocale.ui.dli_bands.flower });
    expect(st.dliTentBadge).toEqual({
      cls: "badge-ok",
      text: "Im Zielband von Flower Tent (40–50 mol/m²/d)",
    });

    expect(st.metrics.leafTempC).toBe(23.5);
    expect(st.metrics.dewPointC).toBeCloseTo(14.4633040389, 10);
    expect(st.metrics.leafVpd).toBeCloseTo(1.2456898266, 10);
    expect(st.metrics.spreadC).toBeCloseTo(9.0366959611, 10);
    expect(st.vpdState).toEqual({ cls: "badge-ok", text: deLocale.ui.vpd_bands.flower });
    expect(st.moldState).toEqual({ cls: "badge-ok", text: deLocale.ui.mold_safe });
    expect(st.vpdTentBadge).toEqual({
      cls: "badge-ok",
      text: "Im Zielband von Flower Tent (1,20–1,40 kPa)",
    });

    expect(st.nightRh).toBeCloseTo(73.4671526737, 10);
    expect(st.nightState).toEqual({ cls: "badge-warn", text: deLocale.ui.calc_night_watch });
    expect(st.tentAh).toBeCloseTo(11.9481575306, 10);
    expect(st.roomAh).toBeCloseTo(8.2268335596, 10);
    expect(st.deltaAh).toBeCloseTo(3.721323971, 10);
    expect(st.intakeState).toEqual({ cls: "badge-ok", text: deLocale.ui.calc_intake_dry });

    expect(st.ppm500).toBe(800);
    expect(st.ppm640).toBe(1024);
    expect(st.ppm700).toBe(1120);
    expect(st.mix).toEqual({ tapL: 5, roL: 5, tapPct: 50, roPct: 50, noRoNeeded: false });
    expect(st.mixNote).toBe(
      "Mischung 50\u00a0% Leitungswasser + 50\u00a0% RO für 0,40\u00a0mS/cm Basis-EC",
    );
  });

  test("computes reverse dli_to_ppfd mode with English formatting and rounded PPFD", () => {
    const rev = computeCalculatorState(
      { ...BASE_CALC_INPUTS, dliMode: "dli_to_ppfd", ppfd: 500, targetDli: 43.2, hours: 12 },
      enLocale,
      activeCtx,
    );
    expect(rev.isRev).toBe(true);
    expect(rev.dli).toBe(43.2);
    expect(rev.effPpfd).toBe(1000);
    expect(rev.luxEst).toBe(54054);
    expect(rev.luxStr).toBe("54,054");
    expect(rev.dliTentBadge).toEqual({
      cls: "badge-ok",
      text: "Matches Flower Tent target (40–50 mol/m²/d)",
    });
    expect(rev.vpdTentBadge).toEqual({
      cls: "badge-ok",
      text: "Matches Flower Tent target (1.20–1.40 kPa)",
    });
    expect(rev.mixNote).toBe("Mix 50% tap + 50% RO for 0.40 mS/cm base");

    // Non-exact reverse division rounds cleanly to integer PPFD (35 / (18 * 3600) * 1e6 ≈ 540.12).
    const rounded = computeCalculatorState(
      { ...BASE_CALC_INPUTS, dliMode: "dli_to_ppfd", targetDli: 35, hours: 18 },
      enLocale,
      null,
    );
    expect(rounded.effPpfd).toBe(540);
    expect(rounded.luxEst).toBe(Math.round(540 / 0.0185));
  });

  test("handles zero photoperiod without division-by-zero in both DLI directions", () => {
    const revZero = computeCalculatorState(
      { ...BASE_CALC_INPUTS, dliMode: "dli_to_ppfd", hours: 0, targetDli: 35 },
      enLocale,
      null,
    );
    expect(revZero.dli).toBe(35);
    expect(revZero.effPpfd).toBe(0);
    expect(revZero.luxEst).toBe(0);
    expect(revZero.luxStr).toBe("0");

    const fwdZero = computeCalculatorState(
      { ...BASE_CALC_INPUTS, dliMode: "ppfd_to_dli", hours: 0, ppfd: 600 },
      enLocale,
      null,
    );
    expect(fwdZero.dli).toBe(0);
    expect(fwdZero.effPpfd).toBe(600);
    expect(fwdZero.dliState).toEqual({ cls: "badge-info", text: enLocale.ui.dli_bands.low });
  });

  test("falls back to default locale separators, omits tent badges when inactive, and handles no-RO/wet-intake", () => {
    const state = computeCalculatorState(
      {
        dliMode: "ppfd_to_dli",
        ppfd: 600,
        targetDli: 30,
        hours: 18,
        airTemp: 24,
        rh: 55,
        leafOffset: -1.5,
        nightTemp: 21,
        roomTemp: 24,
        roomRh: 60,
        ecVal: 1.2,
        tapEc: 0.2,
        baseEc: 0.4,
        mixLiters: 10,
      },
      { ...enLocale, decimal_sep: undefined, number_locale: undefined },
      null,
    );

    expect(state.sep).toBe(".");
    expect(state.numLocale).toBe("en-US");
    expect(state.dli).toBeCloseTo(38.88, 12);
    expect(state.dliTentBadge).toBeNull();
    expect(state.vpdTentBadge).toBeNull();
    expect(state.mix).toEqual({ tapL: 10, roL: 0, tapPct: 100, roPct: 0, noRoNeeded: true });
    expect(state.mixNote).toBe(enLocale.ui.calc_ro_none);
    expect(state.deltaAh).toBeLessThan(0);
    expect(state.intakeState).toEqual({ cls: "badge-danger", text: enLocale.ui.calc_intake_wet });
  });
});
