/**
 * Lightweight shared constants and helpers for the Field Guide card shell so
 * `field-guide-card.ts` can dynamically import each tab chunk without pulling
 * tab renderers or image-processing modules into the initial shell bundle.
 */

import type { TentContext } from "../../types.ts";
import type {
  CalculatorInputs,
  CalculatorKey,
  FieldGuideUiStrings,
  TriageSymptom,
} from "./types.ts";

export type CalcSliderKey = keyof Omit<CalculatorInputs, "dliMode">;

export interface CalcSliderSpec<K extends CalcSliderKey = CalcSliderKey> {
  readonly key: K;
  readonly sessionKey: `_${K}`;
  readonly defaultVal: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

/** Single Source of Truth for all 13 calculator slider defaults, bounds, steps, and session keys. */
export const CALC_SLIDER_SPECS = {
  ppfd: { key: "ppfd", sessionKey: "_ppfd", defaultVal: 750, min: 100, max: 1400, step: 10 },
  targetDli: {
    key: "targetDli",
    sessionKey: "_targetDli",
    defaultVal: 35,
    min: 10,
    max: 60,
    step: 1,
  },
  hours: { key: "hours", sessionKey: "_hours", defaultVal: 12, min: 6, max: 24, step: 1 },
  airTemp: {
    key: "airTemp",
    sessionKey: "_airTemp",
    defaultVal: 24.5,
    min: 14,
    max: 34,
    step: 0.5,
  },
  rh: { key: "rh", sessionKey: "_rh", defaultVal: 52, min: 30, max: 85, step: 1 },
  leafOffset: {
    key: "leafOffset",
    sessionKey: "_leafOffset",
    defaultVal: -1.5,
    min: -3,
    max: 1,
    step: 0.5,
  },
  nightTemp: {
    key: "nightTemp",
    sessionKey: "_nightTemp",
    defaultVal: 19.0,
    min: 14,
    max: 26,
    step: 0.5,
  },
  roomTemp: {
    key: "roomTemp",
    sessionKey: "_roomTemp",
    defaultVal: 21.0,
    min: 12,
    max: 30,
    step: 0.5,
  },
  roomRh: { key: "roomRh", sessionKey: "_roomRh", defaultVal: 48, min: 25, max: 85, step: 1 },
  ecVal: { key: "ecVal", sessionKey: "_ecVal", defaultVal: 1.4, min: 0, max: 3.2, step: 0.05 },
  tapEc: { key: "tapEc", sessionKey: "_tapEc", defaultVal: 0.75, min: 0.1, max: 1.5, step: 0.05 },
  baseEc: {
    key: "baseEc",
    sessionKey: "_baseEc",
    defaultVal: 0.35,
    min: 0.05,
    max: 0.8,
    step: 0.05,
  },
  mixLiters: {
    key: "mixLiters",
    sessionKey: "_mixLiters",
    defaultVal: 10,
    min: 1,
    max: 100,
    step: 1,
  },
} as const satisfies { [K in CalcSliderKey]: CalcSliderSpec<K> };

export const CALC_SLIDER_LIST: readonly CalcSliderSpec[] = Object.values(CALC_SLIDER_SPECS);

export const VALID_CALC_KINDS: readonly CalculatorKey[] = ["dli", "vpd", "night", "ec"];

export const DEFAULT_AI_SECTIONS = ["live_climate", "statistics", "hardware"] as const;

export const AI_MAX_PHOTOS = 3;
export const AI_MAX_TURNS = 6;

export function resolveAvailableAiSections(ctx: TentContext): string[] {
  return Array.isArray(ctx.ai_sections) && ctx.ai_sections.length > 0
    ? ctx.ai_sections
    : [...DEFAULT_AI_SECTIONS];
}

export function buildSymptomPromptText(symptom: TriageSymptom, t: FieldGuideUiStrings): string {
  const tpl = t.ai_prompts?.symptom_text;
  if (tpl) {
    return tpl.replace("{cause}", symptom.cause).replace("{symptom}", symptom.label);
  }
  return `${symptom.cause} (${symptom.label})`;
}
