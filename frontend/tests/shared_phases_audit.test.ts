import { describe, expect, it } from "vitest";
import {
  type GrowthPhaseKey,
  PHASE_COLORS,
  phaseAccentColor,
  stabilityTone,
} from "../src/shared/phases.ts";
import type { RunStabilityLevel } from "../src/types.ts";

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

const FALLBACK_COLOR = "#64748b";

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

describe("shared/phases", () => {
  it("keeps all 9 GrowthPhase keys in lifecycle order with unique valid hex colors", () => {
    expect(Object.keys(PHASE_COLORS)).toEqual(EXPECTED_PHASE_ORDER);

    const seen = new Set<string>();
    for (const phase of EXPECTED_PHASE_ORDER) {
      const color = PHASE_COLORS[phase];
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
      expect(color).not.toBe(FALLBACK_COLOR);
      expect(phaseAccentColor(phase)).toBe(color);
      seen.add(color);
    }
    expect(seen.size).toBe(EXPECTED_PHASE_ORDER.length);
  });

  it("exposes PHASE_COLORS as a null-prototype frozen map immune to mutation and prototype leaks", () => {
    expect(Object.getPrototypeOf(PHASE_COLORS)).toBeNull();
    expect(Object.isFrozen(PHASE_COLORS)).toBe(true);

    const record = PHASE_COLORS as Record<string, unknown>;
    for (const key of OBJECT_PROTOTYPE_KEYS) {
      expect(record[key]).toBeUndefined();
      expect(phaseAccentColor(key)).toBe(FALLBACK_COLOR);
    }

    expect(() => {
      (PHASE_COLORS as Record<string, string>).seedling = "#000000";
    }).toThrow(TypeError);
    expect(() => {
      (PHASE_COLORS as Record<string, string>).injected = "#123456";
    }).toThrow(TypeError);
    expect(PHASE_COLORS.seedling).toBe("#84cc16");
  });

  it("falls back cleanly for custom recipe tokens, unknown strings, nullish, and non-string inputs", () => {
    for (const phase of [
      "recipe:subentry_123",
      "custom:late_bloom_boost",
      "unknown_phase",
      "",
      "   ",
      "SEEDLING",
      " seedling ",
      null,
      undefined,
    ]) {
      expect(phaseAccentColor(phase)).toBe(FALLBACK_COLOR);
    }

    const malformedInputs: readonly unknown[] = [
      42,
      true,
      {},
      ["seedling"],
      Object.create(null),
      Symbol("seedling"),
    ];
    for (const bad of malformedInputs) {
      expect(phaseAccentColor(bad as string)).toBe(FALLBACK_COLOR);
    }
  });

  it("maps every RunStabilityLevel plus nullish and unexpected runtime values to RunTone", () => {
    expect(stabilityTone("good")).toBe("ok");
    expect(stabilityTone("warn")).toBe("warn");
    expect(stabilityTone("poor")).toBe("error");
    expect(stabilityTone("unknown")).toBe("muted");
    expect(stabilityTone(null)).toBe("muted");
    expect(stabilityTone(undefined)).toBe("muted");

    for (const unexpected of ["", "toString", "constructor", "unexpected"] as const) {
      expect(stabilityTone(unexpected as RunStabilityLevel)).toBe("muted");
    }
  });
});
