/**
 * Shared growth-phase accent palette and stability-tone mapping used across
 * Overview, Status, Run, and Grow Journal cards.
 */

import type { RunStabilityLevel } from "../types.ts";

export type GrowthPhaseKey =
  | "propagation"
  | "seedling"
  | "early_veg"
  | "late_veg"
  | "stretch"
  | "early_flower"
  | "late_flower"
  | "drying"
  | "curing";

export type RunTone = "ok" | "warn" | "error" | "muted";

const _DEFAULT_PHASE_COLOR = "#64748b";

// Keep keys and lifecycle order aligned with Python GrowthPhase / PHASE_PROFILES.
// Null-prototype frozen map blocks Object.prototype leaks and runtime mutation.
export const PHASE_COLORS: Readonly<Record<GrowthPhaseKey, string>> = Object.freeze(
  Object.assign(Object.create(null) as Record<GrowthPhaseKey, string>, {
    propagation: "#14b8a6",
    seedling: "#84cc16",
    early_veg: "#22c55e",
    late_veg: "#10b981",
    stretch: "#0ea5e9",
    early_flower: "#f59e0b",
    late_flower: "#ec4899",
    drying: "#8b5cf6",
    curing: "#6366f1",
  } as const satisfies Readonly<Record<GrowthPhaseKey, string>>),
);

/** Return the semantic accent color for a growth phase (`#64748b` fallback). */
export function phaseAccentColor(phase: string | null | undefined): string {
  return typeof phase === "string" && Object.hasOwn(PHASE_COLORS, phase)
    ? PHASE_COLORS[phase as GrowthPhaseKey]
    : _DEFAULT_PHASE_COLOR;
}

/** Map stability level to a semantic visual tone. */
export function stabilityTone(level: RunStabilityLevel | null | undefined): RunTone {
  switch (level) {
    case "good":
      return "ok";
    case "warn":
      return "warn";
    case "poor":
      return "error";
    default:
      return "muted";
  }
}
