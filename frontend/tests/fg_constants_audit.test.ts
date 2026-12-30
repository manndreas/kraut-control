import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, expectTypeOf, it } from "vitest";

import {
  AI_MAX_PHOTOS,
  AI_MAX_TURNS,
  buildSymptomPromptText,
  CALC_SLIDER_LIST,
  CALC_SLIDER_SPECS,
  type CalcSliderKey,
  type CalcSliderSpec,
  resolveAvailableAiSections,
  VALID_CALC_KINDS,
} from "../src/cards/field_guide/constants.ts";
import { computeCalculatorState } from "../src/cards/field_guide/physics.ts";
import type { CalcSessionFields } from "../src/cards/field_guide/session_state.ts";
import type {
  CalculatorInputs,
  CalculatorKey,
  FieldGuideUiStrings,
  TriageSymptom,
} from "../src/cards/field_guide/types.ts";
import type { TentContext } from "../src/types.ts";
import { loadFieldGuideLocale } from "./dom_helper.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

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

function isGridAligned(value: number, min: number, step: number): boolean {
  const steps = (value - min) / step;
  return Number.isFinite(steps) && Math.abs(steps - Math.round(steps)) < 1e-9;
}

function buildInputsFromSpecs(
  pick: (spec: CalcSliderSpec) => number,
  dliMode: CalculatorInputs["dliMode"] = "ppfd_to_dli",
): CalculatorInputs {
  const values = Object.fromEntries(CALC_SLIDER_LIST.map((spec) => [spec.key, pick(spec)])) as Omit<
    CalculatorInputs,
    "dliMode"
  >;
  return { dliMode, ...values };
}

describe("field_guide/constants immutability and lookup safety", () => {
  it("freezes CALC_SLIDER_SPECS with a null prototype and deep-freezes every slider spec", () => {
    expect(Object.getPrototypeOf(CALC_SLIDER_SPECS)).toBeNull();
    expect(Object.isFrozen(CALC_SLIDER_SPECS)).toBe(true);

    const dynamicLookup = CALC_SLIDER_SPECS as unknown as Record<string, unknown>;
    for (const protoKey of OBJECT_PROTOTYPE_KEYS) {
      expect(dynamicLookup[protoKey]).toBeUndefined();
    }

    expect(() => {
      dynamicLookup.injected = {};
    }).toThrow(TypeError);

    for (const key of Object.keys(CALC_SLIDER_SPECS) as CalcSliderKey[]) {
      const spec = CALC_SLIDER_SPECS[key];
      expect(Object.isFrozen(spec)).toBe(true);
      expect(() => {
        (spec as { defaultVal: number }).defaultVal = 999;
      }).toThrow(TypeError);
    }
  });

  it("freezes CALC_SLIDER_LIST and VALID_CALC_KINDS and preserves spec object identity", () => {
    expect(Object.isFrozen(CALC_SLIDER_LIST)).toBe(true);
    expect(Object.isFrozen(VALID_CALC_KINDS)).toBe(true);

    expect(() => {
      (CALC_SLIDER_LIST as CalcSliderSpec[]).push(CALC_SLIDER_SPECS.ppfd);
    }).toThrow(TypeError);
    expect(() => {
      (VALID_CALC_KINDS as CalculatorKey[]).push("dli");
    }).toThrow(TypeError);

    const specKeys = Object.keys(CALC_SLIDER_SPECS) as CalcSliderKey[];
    expect(CALC_SLIDER_LIST).toHaveLength(13);
    expect(specKeys).toHaveLength(13);
    for (const [idx, spec] of CALC_SLIDER_LIST.entries()) {
      expect(spec.key).toBe(specKeys[idx]);
      expect(CALC_SLIDER_SPECS[spec.key]).toBe(spec);
    }
  });
});

describe("field_guide/constants type, locale, and backend parity", () => {
  it("keeps slider keys, session keys, and calculator kinds aligned with types and EN/DE locales", () => {
    expectTypeOf<CalcSliderKey>().toEqualTypeOf<keyof Omit<CalculatorInputs, "dliMode">>();
    expectTypeOf<keyof typeof CALC_SLIDER_SPECS>().toEqualTypeOf<CalcSliderKey>();
    expectTypeOf<CalcSliderSpec["sessionKey"]>().toEqualTypeOf<keyof CalcSessionFields>();
    expectTypeOf<(typeof VALID_CALC_KINDS)[number]>().toEqualTypeOf<CalculatorKey>();
    expectTypeOf<CalculatorKey>().toEqualTypeOf<keyof FieldGuideUiStrings["calc_tabs"]>();

    expect(VALID_CALC_KINDS).toEqual(["dli", "vpd", "night", "ec", "calibration"]);
    expect(new Set(VALID_CALC_KINDS).size).toBe(VALID_CALC_KINDS.length);

    for (const lang of ["en", "de"] as const) {
      const loc = loadFieldGuideLocale(lang);
      expect([...VALID_CALC_KINDS]).toEqual(Object.keys(loc.ui.calc_tabs));
      expect(loc.ui.ai_photo_btn_title).toContain(String(AI_MAX_PHOTOS));

      const aiSourceKeys = new Set(Object.keys(loc.ui.ai_sources));
      for (const sec of resolveAvailableAiSections(null)) {
        expect(aiSourceKeys.has(sec)).toBe(true);
      }
    }
  });

  it("matches backend Python AI limits and horticulture defaults", () => {
    const constPy = readFileSync(
      path.join(REPO_ROOT, "custom_components/kraut_control/const.py"),
      "utf8",
    );
    const historyPy = readFileSync(
      path.join(REPO_ROOT, "custom_components/kraut_control/advisors/ai/history.py"),
      "utf8",
    );
    const contextPy = readFileSync(
      path.join(REPO_ROOT, "custom_components/kraut_control/advisors/ai/context.py"),
      "utf8",
    );

    const maxTurnsMatch = /^AI_CONVERSATION_MAX_TURNS:\s*Final\s*=\s*(\d+)/m.exec(constPy);
    const maxPhotosMatch = /^AI_UPLOAD_MAX_PHOTOS:\s*Final\s*=\s*(\d+)/m.exec(historyPy);
    const nominalPpfdMatch = /^DEFAULT_NOMINAL_PPFD_UMOL:\s*Final\s*=\s*([\d.]+)/m.exec(constPy);
    const dayLeafOffsetMatch = /^DEFAULT_DAY_LEAF_TEMP_OFFSET_C:\s*Final\s*=\s*(-?[\d.]+)/m.exec(
      constPy,
    );

    assert.ok(maxTurnsMatch, "AI_CONVERSATION_MAX_TURNS found in const.py");
    assert.ok(maxPhotosMatch, "AI_UPLOAD_MAX_PHOTOS found in advisors/ai/history.py");
    assert.ok(nominalPpfdMatch, "DEFAULT_NOMINAL_PPFD_UMOL found in const.py");
    assert.ok(dayLeafOffsetMatch, "DEFAULT_DAY_LEAF_TEMP_OFFSET_C found in const.py");

    expect(AI_MAX_TURNS).toBe(Number(maxTurnsMatch[1]));
    expect(AI_MAX_PHOTOS).toBe(Number(maxPhotosMatch[1]));
    expect(CALC_SLIDER_SPECS.ppfd.defaultVal).toBe(Number(nominalPpfdMatch[1]));
    expect(CALC_SLIDER_SPECS.leafOffset.defaultVal).toBe(Number(dayLeafOffsetMatch[1]));

    // Default fallback sections must mirror the always-present base sections in available_ai_sections().
    expect(contextPy).toContain("AI_SECTION_LIVE_CLIMATE");
    expect(contextPy).toContain("AI_SECTION_STATISTICS");
    expect(contextPy).toContain("AI_SECTION_HARDWARE");
    expect(resolveAvailableAiSections(null)).toEqual(["live_climate", "statistics", "hardware"]);
  });
});

describe("CALC_SLIDER_SPECS bounds, step grid, and physics compatibility", () => {
  it("enforces finite bounds, unique session keys, grid alignment, and 2-decimal snap precision", () => {
    const seenSessionKeys = new Set<string>();
    for (const [mapKey, spec] of Object.entries(CALC_SLIDER_SPECS)) {
      expect(spec.key).toBe(mapKey);
      expect(spec.sessionKey).toBe(`_${mapKey}`);
      expect(seenSessionKeys.has(spec.sessionKey)).toBe(false);
      seenSessionKeys.add(spec.sessionKey);

      expect(Number.isFinite(spec.min)).toBe(true);
      expect(Number.isFinite(spec.max)).toBe(true);
      expect(Number.isFinite(spec.step)).toBe(true);
      expect(Number.isFinite(spec.defaultVal)).toBe(true);

      expect(spec.min).toBeLessThan(spec.max);
      expect(spec.step).toBeGreaterThan(0);
      expect(spec.defaultVal).toBeGreaterThanOrEqual(spec.min);
      expect(spec.defaultVal).toBeLessThanOrEqual(spec.max);

      expect(isGridAligned(spec.max, spec.min, spec.step)).toBe(true);
      expect(isGridAligned(spec.defaultVal, spec.min, spec.step)).toBe(true);
      // Matches FieldGuideCalcController.syncLive() 2-decimal rounding.
      expect(Number(spec.step.toFixed(2))).toBe(spec.step);
    }
  });

  it("aligns slider ranges with hour presets, chart axes, and positive divisor invariants", () => {
    // Hour quick-presets rendered by tabs/calculators.ts.
    for (const presetHours of [12, 18, 20]) {
      expect(presetHours).toBeGreaterThanOrEqual(CALC_SLIDER_SPECS.hours.min);
      expect(presetHours).toBeLessThanOrEqual(CALC_SLIDER_SPECS.hours.max);
      expect(
        isGridAligned(presetHours, CALC_SLIDER_SPECS.hours.min, CALC_SLIDER_SPECS.hours.step),
      ).toBe(true);
    }
    expect(CALC_SLIDER_SPECS.hours.min).toBeGreaterThan(0);
    expect(CALC_SLIDER_SPECS.tapEc.min).toBeGreaterThan(0);
    expect(CALC_SLIDER_SPECS.baseEc.defaultVal).toBeLessThan(CALC_SLIDER_SPECS.tapEc.defaultVal);

    // Matches VPD heatmap (14..34 °C, 30..85 % RH) and DLI target bar (max 60) in charts_calculators.ts.
    expect([CALC_SLIDER_SPECS.airTemp.min, CALC_SLIDER_SPECS.airTemp.max]).toEqual([14, 34]);
    expect([CALC_SLIDER_SPECS.rh.min, CALC_SLIDER_SPECS.rh.max]).toEqual([30, 85]);
    expect(CALC_SLIDER_SPECS.targetDli.max).toBe(60);
  });

  it("yields finite calculator physics outputs at defaults and both slider extremes", () => {
    const loc = loadFieldGuideLocale("en");
    const scenarios: readonly CalculatorInputs[] = [
      buildInputsFromSpecs((s) => s.defaultVal, "ppfd_to_dli"),
      buildInputsFromSpecs((s) => s.defaultVal, "dli_to_ppfd"),
      buildInputsFromSpecs((s) => s.min, "ppfd_to_dli"),
      buildInputsFromSpecs((s) => s.min, "dli_to_ppfd"),
      buildInputsFromSpecs((s) => s.max, "ppfd_to_dli"),
      buildInputsFromSpecs((s) => s.max, "dli_to_ppfd"),
    ];

    for (const inputs of scenarios) {
      const state = computeCalculatorState(inputs, loc, null);
      for (const metric of [
        state.dli,
        state.effPpfd,
        state.luxEst,
        state.metrics.leafTempC,
        state.metrics.leafVpd,
        state.metrics.dewPointC,
        state.metrics.spreadC,
        state.nightRh,
        state.tentAh,
        state.roomAh,
        state.deltaAh,
        state.ppm500,
        state.ppm640,
        state.ppm700,
        state.mix.tapL,
        state.mix.roL,
        state.mix.tapPct,
        state.mix.roPct,
      ]) {
        expect(Number.isFinite(metric)).toBe(true);
      }
      expect(state.mix.tapPct + state.mix.roPct).toBe(100);
    }

    // Default tapEc (0.75) > baseEc (0.35) should produce a non-trivial RO blend out of the box.
    const defaultState = computeCalculatorState(scenarios[0], loc, null);
    expect(defaultState.mix.noRoNeeded).toBe(false);
    expect(defaultState.mix.roL).toBeGreaterThan(0);
    expect(defaultState.mix.tapL).toBeGreaterThan(0);
  });
});

describe("resolveAvailableAiSections", () => {
  it("falls back to a fresh copy of base sections when context or ai_sections is missing or empty", () => {
    const expected = ["live_climate", "statistics", "hardware"];

    expect(resolveAvailableAiSections(null)).toEqual(expected);
    expect(resolveAvailableAiSections(undefined)).toEqual(expected);
    expect(resolveAvailableAiSections({})).toEqual(expected);
    expect(resolveAvailableAiSections({ ai_sections: [] })).toEqual(expected);
    expect(
      resolveAvailableAiSections({
        ai_sections: "live_climate" as unknown as string[],
      }),
    ).toEqual(expected);

    const first = resolveAvailableAiSections(null);
    first.push("mutated_section");
    expect(resolveAvailableAiSections(null)).toEqual(expected);
  });

  it("returns a fresh normalized, deduplicated list without aliasing ctx.ai_sections", () => {
    const rawSections = ["  Live_Climate ", "camera", "CAMERA", "energy", "live_climate"];
    const ctx: TentContext = {
      entry_id: "e1",
      name: "Tent 1",
      ai_sections: rawSections,
      entities: {},
    };

    const resolved = resolveAvailableAiSections(ctx);
    expect(resolved).toEqual(["live_climate", "camera", "energy"]);
    expect(resolved).not.toBe(rawSections);

    resolved.push("journal");
    expect(ctx.ai_sections).toEqual(rawSections);
  });

  it("drops non-strings, blanks, and Object.prototype keys while preserving valid custom tokens", () => {
    const poisoned = [
      "",
      "   \t\n ",
      null,
      undefined,
      42,
      {},
      "toString",
      "valueOf",
      "hasOwnProperty",
      "__proto__",
      "constructor",
      "CONSTRUCTOR",
      "__PROTO__",
      "  co2  ",
      "camera",
    ] as unknown as string[];

    expect(resolveAvailableAiSections({ ai_sections: poisoned })).toEqual(["co2", "camera"]);

    // When all entries are filtered out, fall back to base sections.
    expect(
      resolveAvailableAiSections({
        ai_sections: ["", "   ", "toString", "CONSTRUCTOR", null as unknown as string],
      }),
    ).toEqual(["live_climate", "statistics", "hardware"]);
  });
});

describe("buildSymptomPromptText", () => {
  it("renders every EN and DE triage symptom cleanly with zero leftover placeholders", () => {
    for (const lang of ["en", "de"] as const) {
      const loc = loadFieldGuideLocale(lang);
      const symptoms = loc.triage_zones.flatMap((z) => z.symptoms);
      expect(symptoms.length).toBeGreaterThan(0);

      for (const symptom of symptoms) {
        const text = buildSymptomPromptText(symptom, loc.ui);
        expect(text).toContain(symptom.cause);
        expect(text).toContain(symptom.label);
        expect(text).not.toContain("{cause}");
        expect(text).not.toContain("{symptom}");
      }
    }
  });

  it("prevents $-pattern expansion and cross-placeholder substitution in single pass", () => {
    const tpl = {
      ai_prompts: {
        symptom_text: "Investigate {cause} [{symptom}] — recheck {cause} and {symptom}.",
      },
    } as Pick<FieldGuideUiStrings, "ai_prompts">;

    const tricky: Pick<TriageSymptom, "cause" | "label"> = {
      cause: "Cost $$ & $& with {symptom} literal",
      label: "Leaf $' and $` with {cause} literal",
    };

    expect(buildSymptomPromptText(tricky, tpl)).toBe(
      "Investigate Cost $$ & $& with {symptom} literal [Leaf $' and $` with {cause} literal]" +
        " — recheck Cost $$ & $& with {symptom} literal and Leaf $' and $` with {cause} literal.",
    );
  });

  it("handles missing, blank, or non-string templates and partial symptom fields gracefully", () => {
    const symptom: Pick<TriageSymptom, "cause" | "label"> = {
      cause: "  Nitrogen deficiency  ",
      label: "  Lower leaf yellowing  ",
    };

    expect(buildSymptomPromptText(symptom)).toBe("Nitrogen deficiency (Lower leaf yellowing)");
    expect(buildSymptomPromptText(symptom, null)).toBe(
      "Nitrogen deficiency (Lower leaf yellowing)",
    );
    expect(buildSymptomPromptText(symptom, {} as Pick<FieldGuideUiStrings, "ai_prompts">)).toBe(
      "Nitrogen deficiency (Lower leaf yellowing)",
    );
    expect(
      buildSymptomPromptText(symptom, {
        ai_prompts: { symptom_text: "   " },
      } as Pick<FieldGuideUiStrings, "ai_prompts">),
    ).toBe("Nitrogen deficiency (Lower leaf yellowing)");
    expect(
      buildSymptomPromptText(symptom, {
        ai_prompts: { symptom_text: 123 as unknown as string },
      } as Pick<FieldGuideUiStrings, "ai_prompts">),
    ).toBe("Nitrogen deficiency (Lower leaf yellowing)");

    expect(buildSymptomPromptText({ cause: "Heat stress", label: "   " }, null)).toBe(
      "Heat stress",
    );
    expect(buildSymptomPromptText({ cause: "", label: "Curling leaf edges" }, null)).toBe(
      "Curling leaf edges",
    );
    expect(
      buildSymptomPromptText(
        { cause: undefined as unknown as string, label: null as unknown as string },
        null,
      ),
    ).toBe("");
  });
});
