import assert from "node:assert/strict";
import { test } from "vitest";

import { esc } from "../src/field_guide/live.ts";
import {
  absHumidityGm3,
  bandClass,
  calcMetrics,
  calcRoMix,
  computeCalculatorState,
  estimateRhAtTemp,
  fmtNum,
  svpKpa,
} from "../src/field_guide/physics.ts";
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
});
