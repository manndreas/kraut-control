import assert from "node:assert/strict";
import { test } from "vitest";

import { esc } from "../src/cards/field_guide/live.ts";
import {
  absHumidityGm3,
  bandClass,
  calcMetrics,
  calcRoMix,
  clampRhPct,
  computeCalculatorState,
  dliStatus,
  estimateRhAtTemp,
  fmtNum,
  intakeStatus,
  moldStatus,
  nightSpikeStatus,
  svpKpa,
  tentBandCompare,
  vpdStatus,
} from "../src/cards/field_guide/physics.ts";
import type { TentContext } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const enLocale = loadFieldGuideLocale("en");
const deLocale = loadFieldGuideLocale("de");

test("physics helpers match psychrometric, RO-mix, and calculator expectations", () => {
  assert.ok(Math.abs(svpKpa(25) - 3.168) < 0.01);
  assert.ok(Math.abs(absHumidityGm3(25, 50) - 11.53) < 0.15);

  const nightRh = estimateRhAtTemp(25, 55, 19);
  assert.ok(nightRh > 75 && nightRh < 82);

  const mix = calcRoMix(0.8, 0.4, 10);
  assert.equal(mix.noRoNeeded, false);
  assert.equal(mix.tapPct, 50);
  assert.equal(mix.roPct, 50);
  assert.equal(mix.tapL, 5);
  assert.equal(mix.roL, 5);

  const noMix = calcRoMix(0.3, 0.4, 10);
  assert.equal(noMix.noRoNeeded, true);
  assert.equal(noMix.roL, 0);

  const m = calcMetrics(25, 55, -1.5);
  assert.equal(m.leafTempC, 23.5);
  assert.ok(m.leafVpd > 1.0 && m.leafVpd < 1.3);
  assert.ok(m.spreadC > 6.0);

  assert.equal(fmtNum(1.25, ",", 2), "1,25");
  assert.equal(fmtNum(24.0, ","), "24");
  assert.equal(bandClass(1.2, [1.0, 1.4], 0.2), "badge-ok");
  assert.equal(bandClass(0.85, [1.0, 1.4], 0.2), "badge-warn");
  assert.equal(bandClass(0.5, [1.0, 1.4], 0.2), "badge-danger");

  const activeCtx: TentContext = {
    name: "Flower Tent",
    targets: { dli: [40, 50], vpd_kpa: [1.2, 1.4] },
  };
  const fwd = computeCalculatorState(
    {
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
    },
    deLocale,
    activeCtx,
  );
  assert.ok(Math.abs(fwd.dli - 43.2) < 0.01);
  assert.equal(fwd.dliTentBadge?.cls, "badge-ok");
  assert.equal(fwd.ppm500, 800);
  assert.equal(fwd.ppm700, 1120);
  assert.ok(fwd.mixNote.includes("0,40"));

  const rev = computeCalculatorState(
    {
      dliMode: "dli_to_ppfd",
      ppfd: 500,
      targetDli: 43.2,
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
    },
    enLocale,
    activeCtx,
  );
  assert.equal(rev.effPpfd, 1000);
});

test("esc escapes all five HTML metacharacters including single quotes", () => {
  assert.equal(
    esc(`<tag attr="a" single='b'>&`),
    "&lt;tag attr=&quot;a&quot; single=&#39;b&#39;&gt;&amp;",
  );
  assert.equal(esc(null), "");
});

test("calcMetrics clamps non-positive RH cleanly without NaN or Infinity", () => {
  const m = calcMetrics(24, 0, -1.5);
  assert.ok(Number.isFinite(m.dewPointC));
  assert.ok(Number.isFinite(m.leafVpd));
  assert.ok(Number.isFinite(m.spreadC));

  const saturated = calcMetrics(24, 120, -2.0);
  assert.equal(saturated.leafVpd, 0);
});

test("fmtNum, estimateRhAtTemp, calcRoMix, bandClass, and tentBandCompare cover edge cases and boundaries", () => {
  assert.equal(fmtNum(1.26), "1.3");
  assert.equal(fmtNum(1.26, ","), "1,3");
  assert.equal(fmtNum(24.04), "24");
  assert.equal(fmtNum(1.25, "", 2), "1.25");
  assert.equal(fmtNum(Number.NaN), "NaN");
  assert.equal(fmtNum(Number.POSITIVE_INFINITY), "Infinity");
  assert.equal(fmtNum(undefined), "");
  assert.equal(fmtNum("abc"), "abc");

  assert.equal(estimateRhAtTemp(28, 95, 10), 100);
  assert.equal(estimateRhAtTemp(10, 1, 40), 1);

  const zeroTap = calcRoMix(0, 0.4, 10);
  assert.equal(zeroTap.noRoNeeded, true);
  assert.equal(zeroTap.tapL, 10);
  assert.equal(zeroTap.roL, 0);

  const negTarget = calcRoMix(0.8, -0.2, 10);
  assert.equal(negTarget.noRoNeeded, false);
  assert.equal(negTarget.tapL, 0);
  assert.equal(negTarget.roL, 10);
  assert.equal(negTarget.tapPct, 0);
  assert.equal(negTarget.roPct, 100);

  assert.equal(bandClass(1.0, null, 0.2), "badge-soft");
  assert.equal(bandClass(1.0, undefined, 0.2), "badge-soft");
  assert.equal(bandClass(1.0, [] as unknown as [number, number], 0.2), "badge-soft");
  assert.equal(bandClass(Number.NaN, [1.0, 1.4], 0.2), "badge-soft");
  assert.equal(bandClass(1.5, [1.0, 1.4], 0.2), "badge-warn");
  assert.equal(bandClass(1.7, [1.0, 1.4], 0.2), "badge-danger");

  const ui = enLocale.ui;
  assert.equal(tentBandCompare(1.2, [1.0, 1.4], "kPa", 2, ui, ".", undefined), null);
  assert.equal(tentBandCompare(1.2, null, "kPa", 2, ui, ".", "Tent"), null);
  assert.equal(
    tentBandCompare(1.2, [1.0] as unknown as [number, number], "kPa", 2, ui, ".", "Tent"),
    null,
  );
  assert.equal(tentBandCompare(Number.NaN, [1.0, 1.4], "kPa", 2, ui, ".", "Tent"), null);

  const lowCmp = tentBandCompare(0.8, [1.0, 1.4], "kPa", 2, ui, ".", "Tent A");
  assert.equal(lowCmp?.cls, "badge-warn");
  assert.ok(lowCmp?.text.includes("Tent A"));

  const highCmp = tentBandCompare(1.6, [1.0, 1.4], "kPa", 2, ui, ".", "Tent A");
  assert.equal(highCmp?.cls, "badge-warn");
  assert.ok(highCmp?.text.includes("Tent A"));

  const inCmp = tentBandCompare(1.2, [1.0, 1.4], "kPa", 2, ui, ".", "Tent A");
  assert.equal(inCmp?.cls, "badge-ok");
});

test("status badge helpers cover every threshold tier and computeCalculatorState handles fallback locale and no-RO", () => {
  const ui = enLocale.ui;

  assert.equal(dliStatus(8, ui).cls, "badge-info");
  assert.equal(dliStatus(15, ui).text, ui.dli_bands.seedling);
  assert.equal(dliStatus(30, ui).text, ui.dli_bands.veg);
  assert.equal(dliStatus(45, ui).text, ui.dli_bands.flower);
  assert.equal(dliStatus(55, ui).cls, "badge-warn");

  assert.equal(vpdStatus(0.3, ui).cls, "badge-danger");
  assert.equal(vpdStatus(0.6, ui).text, ui.vpd_bands.seedling);
  assert.equal(vpdStatus(1.0, ui).text, ui.vpd_bands.veg);
  assert.equal(vpdStatus(1.4, ui).text, ui.vpd_bands.flower);
  assert.equal(vpdStatus(1.9, ui).cls, "badge-warn");

  assert.equal(moldStatus(3.5, ui).cls, "badge-ok");
  assert.equal(moldStatus(2.2, ui).cls, "badge-warn");
  assert.equal(moldStatus(1.5, ui).cls, "badge-danger");

  assert.equal(nightSpikeStatus(78, ui).cls, "badge-danger");
  assert.equal(nightSpikeStatus(65, ui).cls, "badge-warn");
  assert.equal(nightSpikeStatus(55, ui).cls, "badge-ok");

  assert.equal(intakeStatus(1.5, ui).cls, "badge-ok");
  assert.equal(intakeStatus(0.5, ui).cls, "badge-warn");
  assert.equal(intakeStatus(0.1, ui).cls, "badge-danger");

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
      roomTemp: 21,
      roomRh: 55,
      ecVal: 1.2,
      tapEc: 0.2,
      baseEc: 0.4,
      mixLiters: 10,
    },
    { ...enLocale, decimal_sep: undefined, number_locale: undefined },
    null,
  );
  assert.equal(state.sep, ".");
  assert.equal(state.numLocale, "en-US");
  assert.equal(state.dliTentBadge, null);
  assert.equal(state.vpdTentBadge, null);
  assert.equal(state.mixNote, ui.calc_ro_none);

  // R14-04: RH clamping parity with psychrometrics.py & div-by-0/negative guards
  assert.equal(clampRhPct(Number.NaN), 1.0);
  assert.equal(clampRhPct(-10), 1.0);
  assert.equal(clampRhPct(150), 100.0);
  assert.equal(absHumidityGm3(25, 0), absHumidityGm3(25, 1));
  assert.equal(absHumidityGm3(25, 120), absHumidityGm3(25, 100));
  assert.deepEqual(calcRoMix(0.8, 0.4, -10), {
    tapL: 0,
    roL: 0,
    tapPct: 50,
    roPct: 50,
    noRoNeeded: false,
  });
  const zeroHrs = computeCalculatorState(
    {
      dliMode: "dli_to_ppfd",
      ppfd: 600,
      targetDli: 35,
      hours: 0,
      airTemp: 24,
      rh: 55,
      leafOffset: -1.5,
      nightTemp: 20,
      roomTemp: 21,
      roomRh: 50,
      ecVal: 1.2,
      tapEc: 0.4,
      baseEc: 0.4,
      mixLiters: 10,
    },
    enLocale,
    null,
  );
  assert.equal(zeroHrs.effPpfd, 0);
  assert.equal(zeroHrs.luxEst, 0);
});

test("svpKpa and status badge helpers guard against NaN, Infinity, and <= -MAGNUS_C inputs", () => {
  const ui = enLocale.ui;
  assert.ok(Number.isNaN(svpKpa(Number.NaN)));
  assert.ok(Number.isNaN(svpKpa(Number.POSITIVE_INFINITY)));
  assert.ok(Number.isNaN(svpKpa(-243.04)));
  assert.ok(Number.isNaN(svpKpa(-300)));

  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(dliStatus(bad, ui).cls, "badge-soft");
    assert.equal(vpdStatus(bad, ui).cls, "badge-soft");
    assert.equal(moldStatus(bad, ui).cls, "badge-soft");
    assert.equal(nightSpikeStatus(bad, ui).cls, "badge-soft");
    assert.equal(intakeStatus(bad, ui).cls, "badge-soft");
  }
});
