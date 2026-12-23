/**
 * Shared growth-phase accent palette and stability-tone mapping used across
 * Overview, Run, and Grow Journal cards.
 */

import type { RunStabilityLevel } from "../types.ts";

export type RunTone = "ok" | "warn" | "error" | "muted";

export const PHASE_COLORS: Readonly<Record<string, string>> = {
  seedling: "#84cc16",
  early_veg: "#22c55e",
  late_veg: "#10b981",
  stretch: "#0ea5e9",
  early_flower: "#f59e0b",
  late_flower: "#ec4899",
  drying: "#8b5cf6",
  curing: "#6366f1",
};

/** Return the semantic accent color for a growth phase (`#64748b` fallback). */
export function phaseAccentColor(phase: string | null | undefined): string {
  return (phase && PHASE_COLORS[phase]) || "#64748b";
}

/** Map stability level to a semantic visual tone. */
export function stabilityTone(level: RunStabilityLevel | undefined): RunTone {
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
