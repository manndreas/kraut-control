import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
  absHumidityGm3,
  bandClass,
  type ComputedCalculatorState,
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
  type PsychrometricMetrics,
  pctSuffix,
  type RoMixResult,
  type StatusTone,
  svpKpa,
  tentBandCompare,
  vpdStatus,
} from "../src/cards/field_guide/physics.ts";
import type { BadgeToneClass, CalculatorInputs } from "../src/cards/field_guide/types.ts";
import type { TentContext } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

const BASE_INPUTS: CalculatorInputs = {
  dliMode: "ppfd_to_dli",
  ppfd: 750,
  targetDli: 35,
  hours: 12,
  airTemp: 24.5,
  rh: 52,
  leafOffset: -1.5,
  nightTemp: 19.0,
  roomTemp: 21.0,
  roomRh: 48,
  ecVal: 1.4,
  tapEc: 0.75,
  baseEc: 0.35,
  mixLiters: 10,
};

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), "utf8");
}

function extractPythonFinalFloat(src: string, name: string): number {
  const match = new RegExp(`^${name}:\\s*Final\\s*=\\s*([\\d.]+)`, "m").exec(src);
  assert.ok(match, `Expected Python constant ${name}`);
  return Number(match[1]);
}

function extractTsConstFloat(src: string, name: string): number {
  const match = new RegExp(`^const ${name}\\s*=\\s*([\\d.]+);`, "m").exec(src);
  assert.ok(match, `Expected TS constant ${name}`);
  return Number(match[1]);
}

function assertFiniteNoNegZero(val: number, label: string): void {
  expect(Number.isFinite(val), `${label} must be finite (got ${val})`).toBe(true);
  expect(Object.is(val, -0), `${label} must not be -0`).toBe(false);
}

function assertCalculatorStateClean(st: ComputedCalculatorState, label: string): void {
  assertFiniteNoNegZero(st.dli, `${label}.dli`);
  assertFiniteNoNegZero(st.effPpfd, `${label}.effPpfd`);
  assertFiniteNoNegZero(st.luxEst, `${label}.luxEst`);
  assertFiniteNoNegZero(st.metrics.leafTempC, `${label}.metrics.leafTempC`);
  assertFiniteNoNegZero(st.metrics.leafVpd, `${label}.metrics.leafVpd`);
  assertFiniteNoNegZero(st.metrics.dewPointC, `${label}.metrics.dewPointC`);
  assertFiniteNoNegZero(st.metrics.spreadC, `${label}.metrics.spreadC`);
  assertFiniteNoNegZero(st.nightRh, `${label}.nightRh`);
  assertFiniteNoNegZero(st.tentAh, `${label}.tentAh`);
  assertFiniteNoNegZero(st.roomAh, `${label}.roomAh`);
  assertFiniteNoNegZero(st.deltaAh, `${label}.deltaAh`);
  assertFiniteNoNegZero(st.ppm500, `${label}.ppm500`);
  assertFiniteNoNegZero(st.ppm640, `${label}.ppm640`);
  assertFiniteNoNegZero(st.ppm700, `${label}.ppm700`);
  assertFiniteNoNegZero(st.mix.tapL, `${label}.mix.tapL`);
  assertFiniteNoNegZero(st.mix.roL, `${label}.mix.roL`);
  assertFiniteNoNegZero(st.mix.tapPct, `${label}.mix.tapPct`);
  assertFiniteNoNegZero(st.mix.roPct, `${label}.mix.roPct`);

  expect(st.dli).toBeGreaterThanOrEqual(0);
  expect(st.effPpfd).toBeGreaterThanOrEqual(0);
  expect(st.luxEst).toBeGreaterThanOrEqual(0);
  expect(st.metrics.leafVpd).toBeGreaterThanOrEqual(0);
  expect(st.nightRh).toBeGreaterThanOrEqual(1);
  expect(st.nightRh).toBeLessThanOrEqual(100);
  expect(st.tentAh).toBeGreaterThanOrEqual(0);
  expect(st.roomAh).toBeGreaterThanOrEqual(0);
  expect(st.ppm500).toBeGreaterThanOrEqual(0);
  expect(st.ppm640).toBeGreaterThanOrEqual(0);
  expect(st.ppm700).toBeGreaterThanOrEqual(0);
  expect(st.mix.tapPct + st.mix.roPct).toBe(100);

  for (const text of [
    st.luxStr,
    st.mixNote,
    st.dliState.text,
    st.vpdState.text,
    st.moldState.text,
    st.nightState.text,
    st.intakeState.text,
    st.dliTentBadge?.text ?? "",
    st.vpdTentBadge?.text ?? "",
  ]) {
    expect(text).not.toContain("NaN");
    expect(text).not.toContain("Infinity");
    expect(text).not.toContain("∞");
  }
}

describe("Backend psychrometrics constant and numerical parity", () => {
  it("matches all shared constants in engine/psychrometrics.py and const.py", () => {
    const pyPsychro = readRepoFile("custom_components/kraut_control/engine/psychrometrics.py");
    const pyConst = readRepoFile("custom_components/kraut_control/const.py");
    const tsPhysics = readRepoFile("frontend/src/cards/field_guide/physics.ts");

    expect(extractTsConstFloat(tsPhysics, "MAGNUS_A")).toBe(
      extractPythonFinalFloat(pyPsychro, "_MAGNUS_A_KPA"),
    );
    expect(extractTsConstFloat(tsPhysics, "MAGNUS_B")).toBe(
      extractPythonFinalFloat(pyPsychro, "_MAGNUS_B"),
    );
    expect(extractTsConstFloat(tsPhysics, "MAGNUS_C")).toBe(
      extractPythonFinalFloat(pyPsychro, "_MAGNUS_C"),
    );
    expect(extractTsConstFloat(tsPhysics, "WATER_VAPOR_DENSITY_FACTOR")).toBe(
      extractPythonFinalFloat(pyPsychro, "_WATER_VAPOR_DENSITY_FACTOR"),
    );
    expect(extractTsConstFloat(tsPhysics, "KELVIN_OFFSET")).toBe(
      extractPythonFinalFloat(pyPsychro, "_KELVIN_OFFSET"),
    );
    expect(extractTsConstFloat(tsPhysics, "MIN_VALID_RH_PCT")).toBe(
      extractPythonFinalFloat(pyConst, "MIN_VALID_RH_PCT"),
    );
    expect(extractTsConstFloat(tsPhysics, "MAX_VALID_RH_PCT")).toBe(
      extractPythonFinalFloat(pyConst, "MAX_VALID_RH_PCT"),
    );
    expect(extractTsConstFloat(tsPhysics, "DEFAULT_LUX_FACTOR")).toBe(
      extractPythonFinalFloat(pyConst, "DEFAULT_LUX_TO_PPFD_FACTOR"),
    );
  });

  it("matches engine/psychrometrics.py golden outputs to IEEE-754 double precision", () => {
    // Reference vectors generated directly from custom_components/kraut_control/engine/psychrometrics.py.
    const golden = [
      {
        t: -20,
        rh: 40,
        off: 0,
        nt: -10,
        svp: 0.12578382410875952,
        dp: -30.156658414292522,
        ah: 0.4306392937774657,
        nightRh: 18.237782332337318,
        leafVpd: 0.07547029446525572,
      },
      {
        t: 0,
        rh: 50,
        off: 0,
        nt: -5,
        svp: 0.61094,
        dp: -9.19648090512501,
        ah: 2.423115752516932,
        nightRh: 71.07668218068268,
        leafVpd: 0.30547,
      },
      {
        t: 18,
        rh: 58,
        off: -1.5,
        nt: 14,
        svp: 2.0597290797169547,
        dp: 9.613055382825335,
        ah: 8.890539185944807,
        nightRh: 73.84533239120951,
        leafVpd: 0.6787206744816845,
      },
      {
        t: 25,
        rh: 60,
        off: -1.5,
        nt: 19,
        svp: 3.161736035696691,
        dp: 16.69766352121289,
        ah: 13.786335612246415,
        nightRh: 84.76979154655052,
        leafVpd: 0.9927509437426678,
      },
      {
        t: 29.5,
        rh: 72,
        off: -2,
        nt: 20,
        svp: 4.116449262581348,
        dp: 23.920300596974123,
        ah: 21.21882768262999,
        nightRh: 100,
        leafVpd: 0.7010499458269637,
      },
      {
        t: 40,
        rh: 15,
        off: 1,
        nt: 25,
        svp: 7.3747167515200935,
        dp: 8.472127645139004,
        ah: 7.654044598844952,
        nightRh: 33.31143886579632,
        leafVpd: 6.672104717602224,
      },
      {
        t: -240,
        rh: 50,
        off: 0,
        nt: 25,
        svp: 0,
        dp: -240.00149469355406,
        ah: 0,
        nightRh: 1,
        leafVpd: 0,
      },
      {
        t: 25,
        rh: 50,
        off: 0,
        nt: -240,
        svp: 3.161736035696691,
        dp: 13.857612540147445,
        ah: 11.488613010205345,
        nightRh: 100,
        leafVpd: 1.5808680178483454,
      },
    ];

    for (const g of golden) {
      expect(svpKpa(g.t)).toBeCloseTo(g.svp, 12);
      expect(dewPointC(g.t, g.rh)).toBeCloseTo(g.dp, 12);
      expect(absHumidityGm3(g.t, g.rh)).toBeCloseTo(g.ah, 12);
      expect(estimateRhAtTemp(g.t, g.rh, g.nt)).toBeCloseTo(g.nightRh, 12);
      const m = calcMetrics(g.t, g.rh, g.off);
      expect(m.leafVpd).toBeCloseTo(g.leafVpd, 12);
      expect(m.dewPointC).toBeCloseTo(g.dp, 12);
      expect(m.spreadC).toBeCloseTo(g.t + g.off - g.dp, 12);
    }

    // Extreme finite float parity with sys.float_info.max in Python.
    expect(svpKpa(Number.MAX_VALUE)).toBeCloseTo(27570129.37790217, 6);
    expect(dewPointC(Number.MAX_VALUE, 50)).toBe(0);
    expect(absHumidityGm3(Number.MAX_VALUE, 50)).toBeCloseTo(1.6614988667921622e-298, 305);
    expect(estimateRhAtTemp(25, 50, Number.MAX_VALUE)).toBe(100);
  });
});

describe("Psychrometric domain boundaries, cancellation stability, and underflow/overflow guards", () => {
  it("guards Magnus pole, sub-pole, Kelvin singularities, and non-finite temperatures with NaN", () => {
    const invalidTemps = [
      -243.04,
      -243.5,
      -273.15,
      -999,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      undefined as unknown as number,
    ];
    for (const badTemp of invalidTemps) {
      expect(Number.isNaN(svpKpa(badTemp))).toBe(true);
      expect(Number.isNaN(dewPointC(badTemp, 55))).toBe(true);
      expect(Number.isNaN(absHumidityGm3(badTemp, 55))).toBe(true);
      const m = calcMetrics(badTemp, 55, -1.5);
      expect(Number.isNaN(m.leafTempC)).toBe(true);
      expect(Number.isNaN(m.leafVpd)).toBe(true);
      expect(Number.isNaN(m.dewPointC)).toBe(true);
      expect(Number.isNaN(m.spreadC)).toBe(true);
      // estimateRhAtTemp fails closed to MIN_VALID_RH_PCT matching backend _rh_pct_from_ah.
      expect(estimateRhAtTemp(badTemp, 55, 20)).toBe(1);
      expect(estimateRhAtTemp(25, 55, badTemp)).toBe(1);
    }
  });

  it("keeps dewPointC cancellation-free, exact at saturation, and free of -0 across the domain", () => {
    for (let tenths = -400; tenths <= 700; tenths += 7) {
      const tempC = tenths / 10;
      const dp100 = dewPointC(tempC, 100);
      expect(dp100).toBe(tempC);
      expect(Object.is(dp100, -0)).toBe(false);
      expect(dewPointC(tempC, 105)).toBe(tempC);

      for (const rh of [1, 25, 55, 85, 99.9]) {
        const dp = dewPointC(tempC, rh);
        assertFiniteNoNegZero(dp, `dewPointC(${tempC}, ${rh})`);
        expect(dp).toBeLessThanOrEqual(tempC);
        expect(dp).toBeGreaterThan(-243.04);
        // Vapor-pressure round-trip identity: e_s(T_d) == e_a(T, RH).
        const ea = svpKpa(tempC) * (rh / 100);
        const esDp = svpKpa(dp);
        expect(Math.abs(esDp - ea) / Math.max(ea, 1e-12)).toBeLessThan(1e-12);
      }
    }

    expect(Object.is(dewPointC(-0, 100), 0)).toBe(true);
    expect(Object.is(svpKpa(-0), 0.61094)).toBe(true);

    const nearPole = -243.03999999999996;
    for (const extremeT of [nearPole, 1e20, Number.MAX_VALUE]) {
      const svp = svpKpa(extremeT);
      assertFiniteNoNegZero(svp, `svpKpa(${extremeT})`);
      expect(svp).toBeGreaterThanOrEqual(0);
      for (const rh of [1, 50, 100]) {
        const dp = dewPointC(extremeT, rh);
        assertFiniteNoNegZero(dp, `dewPointC(${extremeT}, ${rh})`);
        expect(dp).toBeLessThanOrEqual(extremeT);
      }
    }
  });

  it("enforces clampRhPct parity for NaN, infinities, boundaries, -0, and non-numbers", () => {
    expect(clampRhPct(Number.NaN)).toBe(1);
    expect(clampRhPct(Number.NEGATIVE_INFINITY)).toBe(1);
    expect(clampRhPct(Number.POSITIVE_INFINITY)).toBe(100);
    expect(clampRhPct(-0)).toBe(1);
    expect(clampRhPct(0)).toBe(1);
    expect(clampRhPct(1)).toBe(1);
    expect(clampRhPct(55.5)).toBe(55.5);
    expect(clampRhPct(100)).toBe(100);
    expect(clampRhPct(125)).toBe(100);
    expect(clampRhPct(undefined as unknown as number)).toBe(1);
    expect(clampRhPct(null as unknown as number)).toBe(1);
    expect(clampRhPct("55" as unknown as number)).toBe(1);
  });

  it("handles calcMetrics invalid leaf offsets, saturation zero-spread, and -0 cleanly", () => {
    const zeroSat = calcMetrics(-0, 100, -0);
    assertFiniteNoNegZero(zeroSat.leafTempC, "zeroSat.leafTempC");
    assertFiniteNoNegZero(zeroSat.leafVpd, "zeroSat.leafVpd");
    assertFiniteNoNegZero(zeroSat.dewPointC, "zeroSat.dewPointC");
    assertFiniteNoNegZero(zeroSat.spreadC, "zeroSat.spreadC");
    expect(zeroSat).toEqual({ leafTempC: 0, leafVpd: 0, dewPointC: 0, spreadC: 0 });

    // Valid air temp with invalid or sub-pole leaf offset preserves air dewPointC while marking leaf metrics NaN.
    for (const badOffset of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -300,
    ]) {
      const m = calcMetrics(25, 55, badOffset);
      expect(Number.isFinite(m.dewPointC)).toBe(true);
      expect(Number.isNaN(m.leafTempC)).toBe(true);
      expect(Number.isNaN(m.leafVpd)).toBe(true);
      expect(Number.isNaN(m.spreadC)).toBe(true);
    }

    const overflowLeaf = calcMetrics(Number.MAX_VALUE, 50, Number.MAX_VALUE);
    expect(Number.isFinite(overflowLeaf.dewPointC)).toBe(true);
    expect(Number.isNaN(overflowLeaf.leafTempC)).toBe(true);
    expect(Number.isNaN(overflowLeaf.leafVpd)).toBe(true);
    expect(Number.isNaN(overflowLeaf.spreadC)).toBe(true);
  });

  it("handles calcRoMix non-finite totals, subnormal EC, boundaries, and -0 cleanly", () => {
    for (const badL of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, -5]) {
      const res = calcRoMix(0.8, 0.4, badL);
      assertFiniteNoNegZero(res.tapL, "tapL");
      assertFiniteNoNegZero(res.roL, "roL");
      expect(res).toEqual({ tapL: 0, roL: 0, tapPct: 50, roPct: 50, noRoNeeded: false });
    }

    expect(calcRoMix(Number.NaN, 0.4, 10)).toEqual({
      tapL: 10,
      roL: 0,
      tapPct: 100,
      roPct: 0,
      noRoNeeded: true,
    });
    expect(calcRoMix(0.8, Number.NaN, 10)).toEqual({
      tapL: 10,
      roL: 0,
      tapPct: 100,
      roPct: 0,
      noRoNeeded: true,
    });
    expect(calcRoMix(0.8, 0.8, 10)).toEqual({
      tapL: 10,
      roL: 0,
      tapPct: 100,
      roPct: 0,
      noRoNeeded: true,
    });
    expect(calcRoMix(0.8, -0, 10)).toEqual({
      tapL: 0,
      roL: 10,
      tapPct: 0,
      roPct: 100,
      noRoNeeded: false,
    });
    // Subnormal tapEc with negative targetEc yields -Infinity ratio, clamped cleanly to 0% tap / 100% RO.
    const subnormal = calcRoMix(1e-320, -1, 20);
    expect(subnormal).toEqual({ tapL: 0, roL: 20, tapPct: 0, roPct: 100, noRoNeeded: false });
  });
});

describe("Formatting, band evaluation, tone classification, and prototype/input safety", () => {
  it("guards fmtNum against null, whitespace, symbols, null-prototype objects, and throwing objects", () => {
    expect(fmtNum(null)).toBe("");
    expect(fmtNum(undefined)).toBe("");
    expect(fmtNum("")).toBe("");
    expect(fmtNum("   ")).toBe("");
    expect(fmtNum("12.34", ",", 1)).toBe("12,3");
    expect(fmtNum("-0", ".", 2)).toBe("0.00");
    expect(fmtNum(-0, ".", 1)).toBe("0.0");
    expect(fmtNum(-0.001, ",", 2)).toBe("0,00");
    expect(fmtNum(-1.5, ",", 1)).toBe("−1,5");
    expect(fmtNum(Symbol("s"))).toBe("");
    expect(fmtNum(Object.create(null))).toBe("");
    expect(fmtNum({})).toBe("");
    expect(fmtNum([])).toBe("");
    expect(fmtNum(true)).toBe("");
    expect(fmtNum(false)).toBe("");
    expect(
      fmtNum({
        valueOf() {
          throw new Error("boom");
        },
      }),
    ).toBe("");

    expect(pctSuffix()).toBe("%");
    expect(pctSuffix(".")).toBe("%");
    expect(pctSuffix(",")).toBe("\u00a0%");
    expect(pctSuffix(";")).toBe("%");
  });

  it("normalizes inverted bands, non-finite bounds, and hostile margins in bandClass and tentBandCompare", () => {
    expectTypeOf<StatusTone>().toEqualTypeOf<BadgeToneClass>();
    expectTypeOf(bandClass).returns.toEqualTypeOf<BadgeToneClass>();
    expectTypeOf(nightSpikeTone).returns.toEqualTypeOf<BadgeToneClass>();
    expectTypeOf(intakeTone).returns.toEqualTypeOf<BadgeToneClass>();

    // Non-finite band elements fail closed to badge-soft instead of badge-danger.
    expect(bandClass(1.2, [Number.NaN, 1.4], 0.2)).toBe("badge-soft");
    expect(bandClass(1.2, [1.0, Number.POSITIVE_INFINITY], 0.2)).toBe("badge-soft");
    // Inverted band [hi, lo] is normalized automatically.
    expect(bandClass(1.2, [1.4, 1.0], 0.2)).toBe("badge-ok");
    expect(bandClass(0.85, [1.4, 1.0], 0.2)).toBe("badge-warn");
    expect(bandClass(0.5, [1.4, 1.0], 0.2)).toBe("badge-danger");
    // Non-finite or negative margins clamp to 0 (never swallow danger into warn).
    expect(bandClass(0.95, [1.0, 1.4], Number.NaN)).toBe("badge-danger");
    expect(bandClass(0.95, [1.0, 1.4], Number.POSITIVE_INFINITY)).toBe("badge-danger");
    expect(bandClass(0.95, [1.0, 1.4], -0.5)).toBe("badge-danger");
    expect(bandClass(1.0, [1.0, 1.4], -0.5)).toBe("badge-ok");

    const ui = enLocale.ui;
    // Non-finite bounds and whitespace-only tent names return null instead of bogus badge-ok.
    expect(tentBandCompare(1.2, [Number.NaN, 1.4], "kPa", 2, ui, ".", "Tent")).toBeNull();
    expect(
      tentBandCompare(1.2, [1.0, Number.POSITIVE_INFINITY], "kPa", 2, ui, ".", "Tent"),
    ).toBeNull();
    expect(tentBandCompare(1.2, [1.0, 1.4], "kPa", 2, ui, ".", "   ")).toBeNull();
    expect(tentBandCompare(1.2, [1.4, 1.0], "", 2, ui, ".", "Tent")?.text).toContain("1.00–1.40");
    expect(
      tentBandCompare(1.2, [1.0, 1.4], undefined as unknown as string, 2, ui, ".", "Tent")?.text,
    ).not.toContain("undefined");

    // Replacement injection and prototype-key safety in placeholder interpolation.
    const trickyName = "Tent $& $$ {band}";
    const trickyUi = {
      ...ui,
      calc_tent_in: "{tent} [{band}] {toString} {unknown}",
    };
    const res = tentBandCompare(1.2, [1.0, 1.4], "kPa", 2, trickyUi, ".", trickyName);
    assert.ok(res);
    expect(res.cls).toBe("badge-ok");
    expect(res.text).toBe("Tent $& $$ {band} [1.00–1.40 kPa] {toString} {unknown}");
  });

  it("enforces exact classification boundaries for VPD, DLI, mold, night-spike, and intake tones", () => {
    const ui = enLocale.ui;

    // classifyVpdZone boundaries, dew-point spread override, and non-finite guards.
    expect(classifyVpdZone(Number.NaN)).toBe("low");
    expect(classifyVpdZone(Number.NEGATIVE_INFINITY)).toBe("low");
    expect(classifyVpdZone(Number.POSITIVE_INFINITY)).toBe("high");
    expect(classifyVpdZone(undefined as unknown as number)).toBe("low");
    expect(classifyVpdZone(1.0, 1.99)).toBe("low");
    expect(classifyVpdZone(1.0, 2.0)).toBe("veg");
    expect(classifyVpdZone(0.29)).toBe("low");
    expect(classifyVpdZone(0.3)).toBe("propagation");
    expect(classifyVpdZone(0.6)).toBe("propagation");
    expect(classifyVpdZone(0.61)).toBe("seedling");
    expect(classifyVpdZone(0.8)).toBe("seedling");
    expect(classifyVpdZone(0.81)).toBe("veg");
    expect(classifyVpdZone(1.2)).toBe("veg");
    expect(classifyVpdZone(1.21)).toBe("flower");
    expect(classifyVpdZone(1.6)).toBe("flower");
    expect(classifyVpdZone(1.61)).toBe("high");
    // Propagation min dew-point spread override (0.5 °C) avoids false low-VPD danger at 1.5 °C spread
    expect(classifyVpdZone(0.45, 1.5, 0.5)).toBe("propagation");
    expect(classifyVpdZone(0.45, 0.49, 0.5)).toBe("low");

    // DLI status exact tier edges.
    expect(dliStatus(5.99, ui).text).toBe(ui.dli_bands.low);
    expect(dliStatus(6, ui).text).toBe(ui.dli_bands.propagation);
    expect(dliStatus(11.99, ui).text).toBe(ui.dli_bands.propagation);
    expect(dliStatus(12, ui).text).toBe(ui.dli_bands.seedling);
    expect(dliStatus(18, ui).text).toBe(ui.dli_bands.seedling);
    expect(dliStatus(18.01, ui).text).toBe(ui.dli_bands.veg);
    expect(dliStatus(40, ui).text).toBe(ui.dli_bands.veg);
    expect(dliStatus(40.01, ui).text).toBe(ui.dli_bands.flower);
    expect(dliStatus(50, ui).text).toBe(ui.dli_bands.flower);
    expect(dliStatus(50.01, ui).text).toBe(ui.dli_bands.high);

    // VPD, mold, night-spike, and intake exact tier edges.
    expect(vpdStatus(0.4, ui).cls).toBe("badge-info");
    expect(vpdStatus(0.4, ui).text).toBe(ui.vpd_bands.propagation);
    expect(moldStatus(3.0, ui).cls).toBe("badge-ok");
    expect(moldStatus(2.99, ui).cls).toBe("badge-warn");
    expect(moldStatus(2.0, ui).cls).toBe("badge-warn");
    expect(moldStatus(1.99, ui).cls).toBe("badge-danger");
    expect(moldStatus(1.6, ui, 0.5)).toEqual({
      cls: "badge-ok",
      text: "Dew-point safe (≥ 1.5 °C)",
    });
    expect(moldStatus(1.0, ui, 0.5)).toEqual({
      cls: "badge-warn",
      text: "Tight margin (0.5–1.5 °C)",
    });
    expect(moldStatus(0.4, ui, 0.5)).toEqual({
      cls: "badge-danger",
      text: "Condensation / mold risk (< 0.5 °C)",
    });

    expect(nightSpikeTone(75)).toBe("badge-danger");
    expect(nightSpikeTone(74.99)).toBe("badge-warn");
    expect(nightSpikeTone(62)).toBe("badge-warn");
    expect(nightSpikeTone(61.99)).toBe("badge-ok");
    expect(nightSpikeStatus(Number.NaN, ui)).toEqual({ cls: "badge-soft", text: "—" });

    expect(intakeTone(1.0)).toBe("badge-ok");
    expect(intakeTone(0.99)).toBe("badge-warn");
    expect(intakeTone(0.21)).toBe("badge-warn");
    expect(intakeTone(0.2)).toBe("badge-danger");
    expect(intakeStatus(Number.NaN, ui)).toEqual({ cls: "badge-soft", text: "—" });
  });
});

describe("computeCalculatorState zero-NaN/Infinity UI guarantees and readonly contracts", () => {
  it("never leaks NaN, Infinity, or -0 across hostile or overflowing calculator inputs", () => {
    const ctx: TentContext = {
      name: "Tent $& {band}",
      targets: { dli: [35, 45], vpd_kpa: [1.1, 1.4] },
    };

    const badValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -0,
      -999,
      Number.MAX_VALUE,
      undefined as unknown as number,
    ];

    for (const dliMode of ["ppfd_to_dli", "dli_to_ppfd"] as const) {
      for (const bad of badValues) {
        const hostile: CalculatorInputs = {
          dliMode,
          ppfd: bad,
          targetDli: bad,
          hours: bad,
          airTemp: bad,
          rh: bad,
          leafOffset: bad,
          nightTemp: bad,
          roomTemp: bad,
          roomRh: bad,
          ecVal: bad,
          tapEc: bad,
          baseEc: bad,
          mixLiters: bad,
        };
        const st = computeCalculatorState(hostile, enLocale, ctx);
        assertCalculatorStateClean(st, `${dliMode}:${String(bad)}`);
      }
    }

    // Overflow in reverse PPFD and lux scaling falls back cleanly to 0 without Infinity.
    const revOverflow = computeCalculatorState(
      { ...BASE_INPUTS, dliMode: "dli_to_ppfd", targetDli: 1e308, hours: 12 },
      enLocale,
      ctx,
    );
    assertCalculatorStateClean(revOverflow, "revOverflow");
    expect(revOverflow.effPpfd).toBe(0);
    expect(revOverflow.luxEst).toBe(0);

    const luxOverflow = computeCalculatorState(
      { ...BASE_INPUTS, dliMode: "ppfd_to_dli", ppfd: Number.MAX_VALUE, hours: 24 },
      enLocale,
      ctx,
    );
    assertCalculatorStateClean(luxOverflow, "luxOverflow");
    expect(luxOverflow.luxEst).toBe(0);

    const ecOverflow = computeCalculatorState(
      { ...BASE_INPUTS, ecVal: Number.MAX_VALUE },
      enLocale,
      ctx,
    );
    assertCalculatorStateClean(ecOverflow, "ecOverflow");
    expect(ecOverflow.ppm500).toBe(0);
    expect(ecOverflow.ppm640).toBe(0);
    expect(ecOverflow.ppm700).toBe(0);
  });

  it("clamps hours, normalizes negative baseEc and deltaAh -0, handles malformed locales, and preserves readonly types", () => {
    const ctx: TentContext = {
      name: "Tent $& {band}",
      targets: { dli: [35, 45], vpd_kpa: [1.1, 1.4] },
    };

    const st = computeCalculatorState(
      {
        ...BASE_INPUTS,
        hours: 30,
        airTemp: 25,
        rh: 50,
        leafOffset: -300,
        roomTemp: 25,
        roomRh: 50,
        tapEc: 0.8,
        baseEc: -0.2,
        ecVal: -0,
      },
      { ...deLocale, number_locale: "invalid_locale_tag!!!" },
      ctx,
    );
    assertCalculatorStateClean(st, "clampedState");
    // Hours > 24 clamp to 24 h: 750 * 24 * 3600 / 1e6 = 64.8 mol/m²/d.
    expect(st.dli).toBeCloseTo(64.8, 10);
    // Out-of-domain leafOffset falls back to 0 °C (leafTempC === airTempC).
    expect(st.metrics.leafTempC).toBe(25);
    expect(Object.is(st.deltaAh, 0)).toBe(true);
    // Negative baseEc in RO mix note is clamped to 0,00 mS/cm.
    expect(st.mixNote).toContain("0,00");
    expect(st.mixNote).not.toContain("−0,20");
    // Tricky tent names with `$&` and `{band}` stay literal in both comparison badges.
    expect(st.dliTentBadge?.text).toContain("Tent $& {band}");
    expect(st.vpdTentBadge?.text).toContain("Tent $& {band}");
    // Valid German locale formatting of lux estimate.
    const deNormal = computeCalculatorState(BASE_INPUTS, deLocale, null);
    expect(deNormal.luxStr).toBe("40.541");

    // Compile-time immutability check on exported result interfaces.
    const checkReadonly = (
      mix: RoMixResult,
      metrics: PsychrometricMetrics,
      calc: ComputedCalculatorState,
    ): void => {
      // @ts-expect-error RoMixResult properties are readonly
      mix.tapL = 1;
      // @ts-expect-error PsychrometricMetrics properties are readonly
      metrics.leafVpd = 1;
      // @ts-expect-error ComputedCalculatorState properties are readonly
      calc.dli = 1;
    };
    expect(typeof checkReadonly).toBe("function");
  });
});
