/**
 * Lightweight shared constants and helpers for the Field Guide card shell so
 * `field-guide-card.ts` can dynamically import each tab chunk without pulling
 * tab renderers or image-processing modules into the initial shell bundle.
 */

import type {
  CalculatorInputs,
  CalculatorKey,
  FieldGuideUiStrings,
  TriageSymptom,
} from "../../types.ts";

export type CalcSliderKey = keyof Omit<CalculatorInputs, "dliMode">;

export const VALID_CALC_KINDS: readonly CalculatorKey[] = ["dli", "vpd", "night", "ec"];

export const AI_MAX_PHOTOS = 3;
export const AI_MAX_TURNS = 6;

export function buildSymptomPromptText(symptom: TriageSymptom, t: FieldGuideUiStrings): string {
  const tpl = t.ai_prompts?.symptom_text;
  if (tpl) {
    return tpl.replace("{cause}", symptom.cause).replace("{symptom}", symptom.label);
  }
  return `${symptom.cause} (${symptom.label})`;
}
