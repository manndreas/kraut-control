import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, type TemplateResult } from "lit";
import { describe, expect, it } from "vitest";

import {
  renderPhaseProfileChartSvg,
  renderSubstrateVwcChartSvg,
} from "../src/cards/field_guide/charts_targets.ts";
import {
  FALLBACK_PHASES,
  FALLBACK_SUBSTRATES,
  type FallbackPhaseReference,
  type FallbackSubstrateKey,
  type FallbackSubstrateReference,
  SYMPTOM_LIVE_GROUPS,
  type SymptomLiveGroup,
} from "../src/cards/field_guide/fallbacks.ts";
import { FieldGuideHydrationController } from "../src/cards/field_guide/hydration_controller.ts";
import { renderDiagLiveTemplate } from "../src/cards/field_guide/live.ts";
import { calcMetrics } from "../src/cards/field_guide/physics.ts";
import type { LiveTentReading } from "../src/cards/field_guide/types.ts";
import { type GrowthPhaseKey, PHASE_COLORS } from "../src/shared/phases.ts";
import type { NumberBand, PhaseReference, SubstrateReference, TentContext } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const DISALLOWED_BOTANICAL_TERM = ["ca", "nna", "bi", "s"].join("");

const EXPECTED_PHASE_ORDER: readonly GrowthPhaseKey[] = [
  "propagation",
  "seedling",
  "early_veg",
  "late_veg",
  "stretch",
  "early_flower",
  "late_flower",
  "drying",
  "curing",
];

const EXPECTED_SUBSTRATE_ORDER: readonly FallbackSubstrateKey[] = [
  "standard_soil",
  "living_soil",
  "coco_rockwool",
];

const VALID_SYMPTOM_LIVE_GROUPS: ReadonlySet<SymptomLiveGroup> = new Set([
  "light_heat",
  "nutrients_vpd",
  "mold",
  "roots",
  "pests",
]);

const OBJECT_PROTOTYPE_KEYS: readonly string[] = [
  "toString",
  "constructor",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "__proto__",
];

const DEFAULT_AKF_MAX_RH_PCT = 68;
const DEFAULT_AUTOFLOWER_HOURS_ON = 18;

function pythonRoundedPpfd(dli: number, hoursOn: number): number {
  // Mirror Python round(ppfd_from_dli(dli, hours_on)) where ppfd_from_dli rounds to 1 decimal.
  const ppfd1dp = Number(((dli * 1_000_000) / (hoursOn * 3600)).toFixed(1));
  return Math.round(ppfd1dp);
}

function assertValidBand(
  band: NumberBand,
  label: string,
  minBound: number,
  maxBound: number,
  allowEqual = false,
): void {
  expect(Array.isArray(band), `${label} must be an array`).toBe(true);
  expect(band.length, `${label} must be a 2-tuple`).toBe(2);
  const [low, high] = band;
  expect(Number.isFinite(low), `${label}[0] finite`).toBe(true);
  expect(Number.isFinite(high), `${label}[1] finite`).toBe(true);
  if (allowEqual) {
    expect(low, `${label} low <= high`).toBeLessThanOrEqual(high);
  } else {
    expect(low, `${label} low < high`).toBeLessThan(high);
  }
  expect(low, `${label} >= ${minBound}`).toBeGreaterThanOrEqual(minBound);
  expect(high, `${label} <= ${maxBound}`).toBeLessThanOrEqual(maxBound);
}

function parseLocalizedBand(raw: string, decimalSep: "." | ","): [number, number] {
  const normalized = decimalSep === "," ? raw.replaceAll(",", ".") : raw;
  const parts = normalized.split("–").map((part) => Number(part.trim()));
  expect(parts.length, `Expected en-dash band in ${raw}`).toBe(2);
  expect(Number.isFinite(parts[0]), `Invalid low bound in ${raw}`).toBe(true);
  expect(Number.isFinite(parts[1]), `Invalid high bound in ${raw}`).toBe(true);
  return [parts[0], parts[1]];
}

function assertDeepFrozen(value: unknown, pathLabel: string): void {
  if (value === null || typeof value !== "object") return;
  expect(Object.isFrozen(value), `${pathLabel} must be frozen`).toBe(true);
  for (const [key, child] of Object.entries(value)) {
    assertDeepFrozen(child, `${pathLabel}.${key}`);
  }
}

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), "utf8");
}

function extractEnumValues(pythonSrc: string, className: string): string[] {
  const block = new RegExp(
    `class ${className}\\(StrEnum\\):([\\s\\S]*?)(?=\\nclass |\\n\\n\\n|$)`,
  ).exec(pythonSrc);
  assert.ok(block, `Expected StrEnum ${className} in engine/models.py`);
  return [...block[1].matchAll(/^\s+[A-Z0-9_]+\s*=\s*"([a-z0-9_]+)"/gm)].map((m) => m[1]);
}

function extractRangeBand(block: string, fieldName: string): [number, number] | null {
  const nullMatch = new RegExp(`${fieldName}=None\\b`).exec(block);
  if (nullMatch) return null;
  const match = new RegExp(`${fieldName}=RangeBand\\(([\\d.]+),\\s*([\\d.]+)\\)`).exec(block);
  assert.ok(match, `Expected RangeBand for ${fieldName}`);
  return [Number(match[1]), Number(match[2])];
}

function extractFloatField(block: string, fieldName: string): number {
  const match = new RegExp(`${fieldName}=([\\d.]+)`).exec(block);
  assert.ok(match, `Expected numeric field ${fieldName}`);
  return Number(match[1]);
}

function extractConstFloat(constSrc: string, constName: string): number {
  const match = new RegExp(`^${constName}:\\s*Final\\s*=\\s*([\\d.]+)`, "m").exec(constSrc);
  assert.ok(match, `Expected constant ${constName} in const.py`);
  return Number(match[1]);
}

function parseStaticJsonArray(tsSource: string, constName: string): unknown[] {
  // Mirror tests/components/kraut_control/test_field_guide.py::_parse_js_fallback_array.
  const match = new RegExp(
    `^(?:export )?const ${constName}(?::[^\\n=]+)? = (\\[[\\s\\S]*?^\\]);`,
    "m",
  ).exec(tsSource);
  assert.ok(match, `${constName} must remain parseable by test_field_guide.py`);
  const literal = match[1]
    .replace(/^(\s*)([A-Za-z_]\w*):/gm, '$1"$2":')
    .replace(/,(\s*[\]}])/g, "$1");
  const parsed: unknown = JSON.parse(literal);
  assert.ok(Array.isArray(parsed), `${constName} must parse to a JSON array`);
  return parsed;
}

describe("FALLBACK_PHASES invariants and psychrometric consistency", () => {
  it("contains all 8 growth phases in canonical lifecycle order with valid bilingual labels", () => {
    const keys = FALLBACK_PHASES.map((p) => p.phase);
    expect(keys).toEqual(EXPECTED_PHASE_ORDER);
    expect(keys).toEqual(Object.keys(PHASE_COLORS));
    expect(new Set(keys).size).toBe(EXPECTED_PHASE_ORDER.length);

    for (const phase of FALLBACK_PHASES) {
      expect(Object.keys(phase.names).sort()).toEqual(["de", "en"]);
      for (const locale of ["en", "de"] as const) {
        const label = phase.names[locale];
        expect(label.length).toBeGreaterThan(0);
        expect(label).toBe(label.trim());
        expect(label.toLowerCase()).not.toContain(DISALLOWED_BOTANICAL_TERM);
      }
    }
  });

  it("enforces temperature, RH/AKF ceiling, VPD, DLI/PPFD, and dew-point spread invariants", () => {
    for (const p of FALLBACK_PHASES) {
      assertValidBand(p.day_temp_c, `${p.phase}.day_temp_c`, 15, 30);
      assertValidBand(p.night_temp_c, `${p.phase}.night_temp_c`, 15, 30);
      expect(p.night_temp_c[0]).toBeLessThanOrEqual(p.day_temp_c[0]);
      expect(p.night_temp_c[1]).toBeLessThanOrEqual(p.day_temp_c[1]);

      assertValidBand(p.target_rh_pct, `${p.phase}.target_rh_pct`, 30, 80, p.akf_rh_cap_active);
      assertValidBand(p.unclipped_rh_pct, `${p.phase}.unclipped_rh_pct`, 30, 90);
      expect(p.target_rh_pct[0]).toBeLessThanOrEqual(p.unclipped_rh_pct[0]);
      expect(p.target_rh_pct[1]).toBeLessThanOrEqual(p.unclipped_rh_pct[1]);
      expect(p.target_rh_pct[1]).toBeLessThanOrEqual(p.hard_max_rh_pct);
      expect(p.hard_max_rh_pct).toBeLessThanOrEqual(DEFAULT_AKF_MAX_RH_PCT);

      const shouldCap = p.unclipped_rh_pct[1] > DEFAULT_AKF_MAX_RH_PCT;
      expect(p.akf_rh_cap_active).toBe(shouldCap);
      if (shouldCap) {
        expect(["propagation", "seedling"]).toContain(p.phase);
        if (p.unclipped_rh_pct[0] >= DEFAULT_AKF_MAX_RH_PCT - 1) {
          expect(p.target_rh_pct).toEqual([DEFAULT_AKF_MAX_RH_PCT - 5, DEFAULT_AKF_MAX_RH_PCT - 2]);
        } else {
          expect(p.target_rh_pct[1]).toBe(DEFAULT_AKF_MAX_RH_PCT);
        }
        expect(p.hard_max_rh_pct).toBe(DEFAULT_AKF_MAX_RH_PCT);
      } else {
        expect(p.target_rh_pct).toEqual(p.unclipped_rh_pct);
      }

      expect(p.dew_point_spread_c).toBeGreaterThanOrEqual(p.phase === "propagation" ? 0.5 : 2.5);
      expect(p.dew_point_spread_c).toBeLessThanOrEqual(5.0);
      expect(p.default_light_pct).toBeGreaterThanOrEqual(0);
      expect(p.default_light_pct).toBeLessThanOrEqual(100);

      if (p.phase === "drying" || p.phase === "curing") {
        expect(p.photoperiod_h).toBe(0);
        expect(p.autoflower_h).toBe(0);
        expect(p.default_light_pct).toBe(0);
        expect(p.dli_mol_m2_d).toBeNull();
        expect(p.ppfd_18h).toBeNull();
        expect(p.ppfd_auto).toBeNull();
        expect(p.ppfd_12h).toBeNull();
        expect(p.day_temp_c).toEqual(p.night_temp_c);
      } else {
        expect([12, 18]).toContain(p.photoperiod_h);
        expect(p.autoflower_h).toBe(DEFAULT_AUTOFLOWER_HOURS_ON);
        expect(p.default_light_pct).toBeGreaterThan(0);
        assert.ok(p.dli_mol_m2_d !== null);
        assert.ok(p.ppfd_18h !== null);
        assert.ok(p.ppfd_auto !== null);
        assertValidBand(p.dli_mol_m2_d, `${p.phase}.dli_mol_m2_d`, 5, 60);
        assertValidBand(p.ppfd_18h, `${p.phase}.ppfd_18h`, 80, 1200);

        const expected18: NumberBand = [
          pythonRoundedPpfd(p.dli_mol_m2_d[0], DEFAULT_AUTOFLOWER_HOURS_ON),
          pythonRoundedPpfd(p.dli_mol_m2_d[1], DEFAULT_AUTOFLOWER_HOURS_ON),
        ];
        expect(p.ppfd_18h).toEqual(expected18);
        expect(p.ppfd_auto).toEqual(expected18);

        if (p.photoperiod_h === 12) {
          assert.ok(p.ppfd_12h !== null);
          assertValidBand(p.ppfd_12h, `${p.phase}.ppfd_12h`, 500, 1500);
          expect(p.ppfd_12h).toEqual([
            pythonRoundedPpfd(p.dli_mol_m2_d[0], 12),
            pythonRoundedPpfd(p.dli_mol_m2_d[1], 12),
          ]);
        } else {
          expect(p.ppfd_12h).toBeNull();
        }
      }

      if (p.phase === "curing") {
        expect(p.leaf_vpd_kpa).toBeNull();
      } else {
        assert.ok(p.leaf_vpd_kpa !== null);
        assertValidBand(p.leaf_vpd_kpa, `${p.phase}.leaf_vpd_kpa`, 0.3, 2.0);
        // Check physical consistency between day temp, unclipped RH, and Leaf VPD band.
        const midTemp = (p.day_temp_c[0] + p.day_temp_c[1]) / 2;
        const midRh = (p.unclipped_rh_pct[0] + p.unclipped_rh_pct[1]) / 2;
        const leafOffset = p.photoperiod_h > 0 ? -1.5 : 0;
        const computedVpd = calcMetrics(midTemp, midRh, leafOffset).leafVpd;
        expect(computedVpd).toBeGreaterThanOrEqual(p.leaf_vpd_kpa[0] - 0.1);
        expect(computedVpd).toBeLessThanOrEqual(p.leaf_vpd_kpa[1] + 0.1);
      }
    }
  });
});

describe("FALLBACK_SUBSTRATES invariants", () => {
  it("contains all 3 substrates with valid VWC corridors, timings, and EN/DE pH/EC windows", () => {
    const keys = FALLBACK_SUBSTRATES.map((s) => s.substrate);
    expect(keys).toEqual(EXPECTED_SUBSTRATE_ORDER);
    expect(new Set(keys).size).toBe(EXPECTED_SUBSTRATE_ORDER.length);

    for (const sub of FALLBACK_SUBSTRATES) {
      expect(Object.keys(sub.names).sort()).toEqual(["de", "en"]);
      expect(Object.keys(sub.i18n).sort()).toEqual(["de", "en"]);
      for (const locale of ["en", "de"] as const) {
        const label = sub.names[locale];
        expect(label.length).toBeGreaterThan(0);
        expect(label).toBe(label.trim());
        expect(label.toLowerCase()).not.toContain(DISALLOWED_BOTANICAL_TERM);
      }

      assertValidBand(sub.veg_vwc_pct, `${sub.substrate}.veg_vwc_pct`, 10, 90);
      assertValidBand(sub.flower_vwc_pct, `${sub.substrate}.flower_vwc_pct`, 10, 90);
      expect(sub.flower_vwc_pct[0]).toBeLessThanOrEqual(sub.veg_vwc_pct[0]);
      expect(sub.flower_vwc_pct[1]).toBeLessThanOrEqual(sub.veg_vwc_pct[1]);

      expect(Number.isInteger(sub.pulse_seconds) && sub.pulse_seconds > 0).toBe(true);
      expect(Number.isInteger(sub.soak_minutes) && sub.soak_minutes > 0).toBe(true);
      expect(Number.isInteger(sub.lights_on_delay_min) && sub.lights_on_delay_min >= 0).toBe(true);
      expect(Number.isInteger(sub.lights_off_cutoff_min) && sub.lights_off_cutoff_min >= 0).toBe(
        true,
      );
      // Delay + cutoff must leave an active irrigation window even during a 12h flowering day.
      expect(sub.lights_on_delay_min + sub.lights_off_cutoff_min).toBeLessThan(12 * 60);

      const enPh = parseLocalizedBand(sub.i18n.en.ph_range, ".");
      const dePh = parseLocalizedBand(sub.i18n.de.ph_range, ",");
      expect(enPh).toEqual(dePh);
      assertValidBand(enPh, `${sub.substrate}.ph_range`, 5.0, 7.5);

      if (sub.substrate === "living_soil") {
        expect(sub.i18n.en.ec_veg).toBe(sub.i18n.en.ec_flower);
        expect(sub.i18n.de.ec_veg).toBe(sub.i18n.de.ec_flower);
        expect(sub.i18n.en.ec_veg.trim().length).toBeGreaterThan(0);
        expect(sub.i18n.de.ec_veg.trim().length).toBeGreaterThan(0);
      } else {
        const enVegEc = parseLocalizedBand(sub.i18n.en.ec_veg, ".");
        const deVegEc = parseLocalizedBand(sub.i18n.de.ec_veg, ",");
        const enFlwEc = parseLocalizedBand(sub.i18n.en.ec_flower, ".");
        const deFlwEc = parseLocalizedBand(sub.i18n.de.ec_flower, ",");
        expect(enVegEc).toEqual(deVegEc);
        expect(enFlwEc).toEqual(deFlwEc);
        assertValidBand(enVegEc, `${sub.substrate}.ec_veg`, 0.2, 4.0);
        assertValidBand(enFlwEc, `${sub.substrate}.ec_flower`, 0.2, 4.0);
        expect(enFlwEc[0]).toBeGreaterThan(enVegEc[0]);
        expect(enFlwEc[1]).toBeGreaterThan(enVegEc[1]);
      }
    }
  });
});

describe("SYMPTOM_LIVE_GROUPS invariants and locale parity", () => {
  it("maps every EN/DE triage symptom ID to a valid group and exercises all 5 groups", () => {
    const enLocale = loadFieldGuideLocale("en");
    const deLocale = loadFieldGuideLocale("de");
    const enIds = enLocale.triage_zones.flatMap((z) => z.symptoms.map((s) => s.id));
    const deIds = deLocale.triage_zones.flatMap((z) => z.symptoms.map((s) => s.id));
    const mapKeys = Object.keys(SYMPTOM_LIVE_GROUPS);

    expect(enIds).toEqual(deIds);
    expect(new Set(enIds).size).toBe(enIds.length);
    expect(new Set(mapKeys)).toEqual(new Set(enIds));
    expect(mapKeys.length).toBe(27);

    const usedGroups = new Set<SymptomLiveGroup>();
    for (const key of mapKeys) {
      expect(key).toMatch(/^[a-z0-9_]+$/);
      const group = SYMPTOM_LIVE_GROUPS[key];
      assert.ok(group !== undefined);
      expect(VALID_SYMPTOM_LIVE_GROUPS.has(group), `Unexpected group ${group} for ${key}`).toBe(
        true,
      );
      usedGroups.add(group);
    }
    expect(usedGroups).toEqual(VALID_SYMPTOM_LIVE_GROUPS);
  });
});

describe("Deep immutability and prototype-safety hardening", () => {
  it("deeply freezes FALLBACK_PHASES, FALLBACK_SUBSTRATES, and SYMPTOM_LIVE_GROUPS", () => {
    assertDeepFrozen(FALLBACK_PHASES, "FALLBACK_PHASES");
    assertDeepFrozen(FALLBACK_SUBSTRATES, "FALLBACK_SUBSTRATES");
    assertDeepFrozen(SYMPTOM_LIVE_GROUPS, "SYMPTOM_LIVE_GROUPS");

    expect(() => {
      (FALLBACK_PHASES as unknown as PhaseReference[]).push(FALLBACK_PHASES[0]);
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_PHASES[0] as unknown as Record<string, unknown>).phase = "mutated";
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_PHASES[0].names as unknown as Record<string, string>).en = "mutated";
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_PHASES[0].day_temp_c as unknown as number[])[0] = 99;
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_PHASES[3].ppfd_12h as unknown as number[])[1] = 9999;
    }).toThrow(TypeError);

    expect(() => {
      (FALLBACK_SUBSTRATES as unknown as SubstrateReference[]).pop();
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_SUBSTRATES[0] as unknown as Record<string, unknown>).pulse_seconds = 999;
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_SUBSTRATES[0].names as unknown as Record<string, string>).de = "mutated";
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_SUBSTRATES[0].veg_vwc_pct as unknown as number[])[0] = 1;
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_SUBSTRATES[0].i18n as unknown as Record<string, unknown>).fr = {};
    }).toThrow(TypeError);
    expect(() => {
      (FALLBACK_SUBSTRATES[0].i18n.en as unknown as Record<string, string>).ph_range = "0.0";
    }).toThrow(TypeError);

    expect(() => {
      (SYMPTOM_LIVE_GROUPS as Record<string, SymptomLiveGroup>).botrytis = "pests";
    }).toThrow(TypeError);
    expect(() => {
      (SYMPTOM_LIVE_GROUPS as Record<string, SymptomLiveGroup>).injected = "mold";
    }).toThrow(TypeError);
    expect(() => {
      delete (SYMPTOM_LIVE_GROUPS as Record<string, unknown>).botrytis;
    }).toThrow(TypeError);
  });

  it("strips Object.prototype from all dynamic lookup records and locks their prototypes", () => {
    const dynamicRecords: Array<{ label: string; record: Record<string, unknown> }> = [
      { label: "SYMPTOM_LIVE_GROUPS", record: SYMPTOM_LIVE_GROUPS as Record<string, unknown> },
      ...FALLBACK_PHASES.map((p) => ({
        label: `FALLBACK_PHASES[${p.phase}].names`,
        record: p.names as Record<string, unknown>,
      })),
      ...FALLBACK_SUBSTRATES.flatMap((s) => [
        {
          label: `FALLBACK_SUBSTRATES[${s.substrate}].names`,
          record: s.names as Record<string, unknown>,
        },
        {
          label: `FALLBACK_SUBSTRATES[${s.substrate}].i18n`,
          record: s.i18n as Record<string, unknown>,
        },
      ]),
    ];

    for (const { label, record } of dynamicRecords) {
      expect(Object.getPrototypeOf(record), `${label} must be null-prototype`).toBeNull();
      for (const protoKey of OBJECT_PROTOTYPE_KEYS) {
        expect(record[protoKey], `${label}[${protoKey}] must be undefined`).toBeUndefined();
      }
      expect(() => {
        Object.setPrototypeOf(record, Object.prototype);
      }, `${label} prototype must be locked`).toThrow(TypeError);
    }
  });

  it("keeps live diagnostics and chart renderers safe when indexed with Object.prototype keys", () => {
    const enUi = loadFieldGuideLocale("en").ui;
    const ctx: TentContext = {
      name: "Proto Guard Tent",
      targets: {
        day_temp_c: [24, 25],
        vpd_kpa: [1.1, 1.4],
        ppfd: [700, 900],
      },
    };
    const live: LiveTentReading = {
      temp: 24.6,
      rh: 52,
      vpd: 1.25,
      dpSpread: 4.0,
      condRisk: false,
      dli: 40,
      ppfd: 820,
      dryingEq: null,
      roomTemp: null,
      roomRh: null,
      isLightsOn: true,
      leafOffset: -1.5,
      hoursOn: 12,
      zones: [],
      jars: [],
      tentName: "Proto Guard Tent",
    };

    for (const protoKey of ["toString", "constructor", "valueOf", "hasOwnProperty", "__proto__"]) {
      const container = document.createElement("div");
      const tpl = renderDiagLiveTemplate(ctx, live, protoKey, enUi, ".");
      render(tpl as TemplateResult, container);
      // Null-prototype SYMPTOM_LIVE_GROUPS ensures fallback to "light_heat" (Temp, VPD, PPFD).
      expect(container.textContent).toContain("24.6 °C");
      expect(container.textContent).toContain("1.25 kPa");
      expect(container.textContent).toContain("820 µmol");
    }

    const phaseHost = document.createElement("div");
    render(
      renderPhaseProfileChartSvg({
        phases: FALLBACK_PHASES,
        metric: "vpd",
        lang: "constructor",
        t: enUi,
      }),
      phaseHost,
    );
    expect(phaseHost.textContent).toContain("Seedling");
    expect(phaseHost.innerHTML).not.toContain("native code");

    const subHost = document.createElement("div");
    render(
      renderSubstrateVwcChartSvg({
        substrates: FALLBACK_SUBSTRATES,
        lang: "toString",
        t: enUi,
      }),
      subHost,
    );
    expect(subHost.textContent).toContain("Standard soil");
    expect(subHost.innerHTML).not.toContain("native code");
  });

  it("serves the frozen fallback singletons from FieldGuideHydrationController when offline", () => {
    const host = {
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
    const ctrl = new FieldGuideHydrationController(host, {
      onScopeChanged() {},
      onConfigApplied() {},
      onLanguageChanged: () => false,
      onLiveChanged() {},
    });
    expect(ctrl.phases()).toBe(FALLBACK_PHASES);
    expect(ctrl.substrates()).toBe(FALLBACK_SUBSTRATES);
    // Compile-time check: FallbackPhaseReference/FallbackSubstrateReference remain assignable to WS types.
    const phasesCopy: PhaseReference[] = [...FALLBACK_PHASES];
    const substratesCopy: SubstrateReference[] = [...FALLBACK_SUBSTRATES];
    const firstPhase: FallbackPhaseReference = FALLBACK_PHASES[0];
    const firstSub: FallbackSubstrateReference = FALLBACK_SUBSTRATES[0];
    expect(phasesCopy[0].phase).toBe(firstPhase.phase);
    expect(substratesCopy[0].substrate).toBe(firstSub.substrate);
  });
});

describe("Canonical backend and static-parser contract parity", () => {
  it("matches Python GrowthPhase, SubstrateType, PHASE_PROFILES, SUBSTRATE_PROFILES, and locale JSONs", () => {
    const modelsPy = readRepoFile("custom_components/kraut_control/engine/models.py");
    const profilesPy = readRepoFile("custom_components/kraut_control/engine/profiles.py");
    const constPy = readRepoFile("custom_components/kraut_control/const.py");
    const enLocale = JSON.parse(readRepoFile("custom_components/kraut_control/locale/en.json")) as {
      phases: Record<string, string>;
      guide: {
        substrates: Record<
          string,
          { name: string; ph_range: string; ec_veg: string; ec_flower: string }
        >;
      };
    };
    const deLocale = JSON.parse(
      readRepoFile("custom_components/kraut_control/locale/de.json"),
    ) as typeof enLocale;

    expect(FALLBACK_PHASES.map((p) => p.phase)).toEqual(extractEnumValues(modelsPy, "GrowthPhase"));
    expect(FALLBACK_SUBSTRATES.map((s) => s.substrate)).toEqual(
      extractEnumValues(modelsPy, "SubstrateType"),
    );

    const akfMaxRh = extractConstFloat(constPy, "DEFAULT_CARBON_FILTER_MAX_RH_PCT");
    expect(akfMaxRh).toBe(DEFAULT_AKF_MAX_RH_PCT);
    const dewPointConsts: Record<string, number> = {
      PROPAGATION_MIN_DEW_POINT_SPREAD_C: extractConstFloat(
        constPy,
        "PROPAGATION_MIN_DEW_POINT_SPREAD_C",
      ),
      DEFAULT_MIN_DEW_POINT_SPREAD_C: extractConstFloat(constPy, "DEFAULT_MIN_DEW_POINT_SPREAD_C"),
      FLOWER_MIN_DEW_POINT_SPREAD_C: extractConstFloat(constPy, "FLOWER_MIN_DEW_POINT_SPREAD_C"),
      LATE_FLOWER_MIN_DEW_POINT_SPREAD_C: extractConstFloat(
        constPy,
        "LATE_FLOWER_MIN_DEW_POINT_SPREAD_C",
      ),
    };

    for (const phase of FALLBACK_PHASES) {
      expect(phase.names.en).toBe(enLocale.phases[phase.phase]);
      expect(phase.names.de).toBe(deLocale.phases[phase.phase]);

      const enumMember = phase.phase.toUpperCase();
      const blockMatch = new RegExp(
        `GrowthPhase\\.${enumMember}:\\s*PhaseProfile\\(([\\s\\S]*?)\\n\\s*\\),`,
      ).exec(profilesPy);
      assert.ok(blockMatch, `Missing PHASE_PROFILES entry for ${phase.phase}`);
      const block = blockMatch[1];

      expect(phase.photoperiod_h).toBe(extractFloatField(block, "photoperiod_hours_on"));
      expect(phase.day_temp_c).toEqual(extractRangeBand(block, "day_temp_c"));
      expect(phase.night_temp_c).toEqual(extractRangeBand(block, "night_temp_c"));
      const rawRh = extractRangeBand(block, "target_rh_pct");
      assert.ok(rawRh !== null);
      expect(phase.unclipped_rh_pct).toEqual(rawRh);
      const rawHardMax = extractFloatField(block, "hard_max_rh_pct");
      const expectedHardMax = Math.min(rawHardMax, akfMaxRh);
      const akfCapActive = rawHardMax > akfMaxRh;
      expect(phase.hard_max_rh_pct).toBe(expectedHardMax);
      const expectedTargetRh: NumberBand =
        akfCapActive && rawRh[0] >= expectedHardMax - 1
          ? [Math.max(1, expectedHardMax - 5), Math.max(1, expectedHardMax - 2)]
          : [Math.min(rawRh[0], expectedHardMax), Math.min(rawRh[1], expectedHardMax)];
      expect(phase.target_rh_pct).toEqual(expectedTargetRh);
      expect(phase.akf_rh_cap_active).toBe(akfCapActive);
      expect(phase.leaf_vpd_kpa).toEqual(extractRangeBand(block, "target_leaf_vpd_kpa"));
      expect(phase.dli_mol_m2_d).toEqual(extractRangeBand(block, "target_dli_mol_m2_d"));
      expect(phase.default_light_pct).toBe(extractFloatField(block, "default_light_intensity_pct"));

      const dpConstMatch = /min_dew_point_spread_c=([A-Z_]+)/.exec(block);
      assert.ok(dpConstMatch, `Expected dew-point constant for ${phase.phase}`);
      expect(phase.dew_point_spread_c).toBe(dewPointConsts[dpConstMatch[1]]);
    }

    for (const sub of FALLBACK_SUBSTRATES) {
      expect(sub.names.en).toBe(enLocale.guide.substrates[sub.substrate].name);
      expect(sub.names.de).toBe(deLocale.guide.substrates[sub.substrate].name);
      expect(sub.i18n.en).toEqual({
        ph_range: enLocale.guide.substrates[sub.substrate].ph_range,
        ec_veg: enLocale.guide.substrates[sub.substrate].ec_veg,
        ec_flower: enLocale.guide.substrates[sub.substrate].ec_flower,
      });
      expect(sub.i18n.de).toEqual({
        ph_range: deLocale.guide.substrates[sub.substrate].ph_range,
        ec_veg: deLocale.guide.substrates[sub.substrate].ec_veg,
        ec_flower: deLocale.guide.substrates[sub.substrate].ec_flower,
      });

      const enumMember = sub.substrate.toUpperCase();
      const blockMatch = new RegExp(
        `SubstrateType\\.${enumMember}:\\s*SubstrateProfile\\(([\\s\\S]*?)\\n\\s*\\),`,
      ).exec(profilesPy);
      assert.ok(blockMatch, `Missing SUBSTRATE_PROFILES entry for ${sub.substrate}`);
      const block = blockMatch[1];

      expect(sub.veg_vwc_pct).toEqual(extractRangeBand(block, "veg_vwc_pct"));
      expect(sub.flower_vwc_pct).toEqual(extractRangeBand(block, "flower_vwc_pct"));
      expect(sub.pulse_seconds).toBe(extractFloatField(block, "pulse_seconds"));
      expect(sub.soak_minutes).toBe(extractFloatField(block, "soak_minutes"));
      expect(sub.lights_on_delay_min).toBe(
        extractFloatField(block, "post_lights_on_delay_minutes"),
      );
      expect(sub.lights_off_cutoff_min).toBe(
        extractFloatField(block, "pre_lights_off_cutoff_minutes"),
      );
    }
  });

  it("preserves the static literal syntax expected by Python field-guide sync tests", () => {
    const fallbacksSrc = readRepoFile("frontend/src/cards/field_guide/fallbacks.ts");

    const parsedPhases = parseStaticJsonArray(fallbacksSrc, "FALLBACK_PHASES");
    const parsedSubstrates = parseStaticJsonArray(fallbacksSrc, "FALLBACK_SUBSTRATES");
    // Normalize null-prototype records via JSON round-trip for structural value equality.
    expect(parsedPhases).toEqual(JSON.parse(JSON.stringify(FALLBACK_PHASES)));
    expect(parsedSubstrates).toEqual(JSON.parse(JSON.stringify(FALLBACK_SUBSTRATES)));

    const symMatch = /export const SYMPTOM_LIVE_GROUPS[^=]*=\s*\{([\s\S]*?)\};/.exec(fallbacksSrc);
    assert.ok(symMatch, "SYMPTOM_LIVE_GROUPS must match test_field_guide_locale_audit.py regex");
    const parsedSymKeys = [...symMatch[1].matchAll(/^\s*([a-z0-9_]+):/gm)].map((m) => m[1]);
    expect(parsedSymKeys).toEqual(Object.keys(SYMPTOM_LIVE_GROUPS));
  });
});
